import { mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { searchIndexedBuilds } from "../data/builds.js";
import { DEFAULT_POE2_LEAGUE } from "../trade/url.js";
import { fetchPoeNinjaMeta } from "./fetchers.js";
import {
  indexedBuildToPeer,
  ingestPeersToCache,
  peerCacheDir,
  peerCacheId,
  queryCachedPeers,
  topBuildToPeer,
  upsertCachedPeers,
  type CachedPeer,
} from "./peerCache.js";

/** One equipped item in a peer's gear. Any numeric field present is aggregated; absent ones are skipped. */
export interface SnapshotSlotItem {
  base_type?: string;
  evasion?: number;
  es?: number;
  life?: number;
  ms?: number;
  fire_res?: number;
  cold_res?: number;
  light_res?: number;
  chaos_res?: number;
  runes?: string[];
}

export interface SnapshotPeer {
  name: string;
  level: number;
  dps?: number;
  ascendancy?: string[];
  slots?: Record<string, SnapshotSlotItem>;
  stats?: Record<string, number>;
}

export interface SnapshotProvenance {
  auto_populated: boolean;
  sources: Record<string, number>;
  cache_hits?: number;
  live_fetched?: number;
  bundled_fallback?: number;
  warning?: string;
}

export interface MetaSnapshot {
  slug: string;
  league: string;
  class: string;
  skill: string;
  level_min?: number;
  level_max?: number;
  excluded_items?: string[];
  peers: SnapshotPeer[];
  savedAt: string;
  ttl_hours: number;
  provenance?: SnapshotProvenance;
}

export interface MetaSnapshotParams {
  action: "save" | "get" | "compare" | "list" | "ingest" | "peers";
  slug?: string;
  cache_dir?: string;
  league?: string;
  class?: string;
  ascendancy?: string;
  skill?: string;
  level_min?: number;
  level_max?: number;
  excluded_items?: string[];
  peers?: SnapshotPeer[];
  /** ingest: raw poe.ninja character JSON (string, object, or array) or canonical Character. */
  ninja_characters?: unknown;
  /** save/compare when peers omitted: whether to query poe2_meta_live before falling back to bundled builds-1.0.json (default true in metaSnapshotAsync). */
  fetch_live?: boolean;
  /** save/compare when peers omitted: ignore fresh cached peers and re-query live first (default false). */
  refresh?: boolean;
  /** Minimum peers before topping up from live/bundled sources (default 5). */
  min_peers?: number;
  /** Max peers to include when auto-populating (default 15). */
  limit?: number;
  ttl_hours?: number;
  /** compare: the user's gear/stats in the same shape as a peer. */
  mine?: Pick<SnapshotPeer, "slots" | "stats" | "ascendancy" | "dps">;
  now?: Date;
  fetchImpl?: typeof fetch;
  dataPath?: string;
}

const SLUG_RE = /^[a-z0-9][a-z0-9_-]{0,79}$/;
const NUMERIC_KEYS = ["evasion", "es", "life", "ms", "fire_res", "cold_res", "light_res", "chaos_res"] as const;
const LABELS: Record<string, string> = {
  evasion: "EV", es: "ES", life: "Life", ms: "MS", fire_res: "fire res", cold_res: "cold res",
  light_res: "lightning res", chaos_res: "chaos res", dps: "DPS",
};

const slugify = (s: string): string => s.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");

export function metaSnapshotDir(cacheDir?: string): string {
  return join(cacheDir ?? process.env.EXILE_MCP_CACHE_DIR ?? join(homedir(), ".exile-mcp", "cache"), "meta-snapshots");
}

function snapshotPath(dir: string, slug: string): string {
  if (!SLUG_RE.test(slug)) throw new Error(`Invalid snapshot slug "${slug}" (use lowercase letters, digits, "-" or "_").`);
  return join(dir, `${slug}.json`);
}

const median = (xs: number[]): number => {
  const s = [...xs].sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 ? s[m]! : (s[m - 1]! + s[m]!) / 2;
};
const avg = (xs: number[]): number => xs.reduce((a, b) => a + b, 0) / xs.length;
const round1 = (n: number): number => Math.round(n * 10) / 10;
const countBy = (xs: string[]): Record<string, number> => {
  const out: Record<string, number> = {};
  for (const x of xs) out[x] = (out[x] ?? 0) + 1;
  return out;
};

function freshness(snap: MetaSnapshot, now: Date): { fresh: boolean; age_hours: number } {
  const age = (now.getTime() - new Date(snap.savedAt).getTime()) / 3_600_000;
  return { fresh: age <= snap.ttl_hours, age_hours: round1(age) };
}

/** Slot consensus: ascendancy pick rates, base-type distribution, median/avg stats, common runes. */
export function computeConsensus(snap: MetaSnapshot) {
  const peers = snap.peers;
  const pct = (n: number) => round1((n / Math.max(1, peers.length)) * 100);
  const ascendancy = Object.fromEntries(
    Object.entries(countBy(peers.flatMap((p) => p.ascendancy ?? []))).map(([k, n]) => [k, pct(n)]),
  );
  const slotNames = [...new Set(peers.flatMap((p) => Object.keys(p.slots ?? {})))];
  const slots: Record<string, unknown> = {};
  for (const slot of slotNames) {
    const items = peers.flatMap((p) => (p.slots?.[slot] ? [p.slots[slot]!] : []));
    const stats: Record<string, { median: number; avg: number; n: number }> = {};
    for (const key of NUMERIC_KEYS) {
      const xs = items.map((i) => i[key]).filter((v): v is number => typeof v === "number");
      if (xs.length) stats[key] = { median: round1(median(xs)), avg: round1(avg(xs)), n: xs.length };
    }
    const runes = Object.entries(countBy(items.flatMap((i) => i.runes ?? [])))
      .sort((a, b) => b[1] - a[1])
      .slice(0, 5)
      .map(([rune, count]) => ({ rune, count }));
    slots[slot] = { items: items.length, base_types: countBy(items.flatMap((i) => (i.base_type ? [i.base_type] : []))), stats, common_runes: runes };
  }
  return { peers: peers.length, ascendancy_pick_rate_pct: ascendancy, slots };
}

/** Per-slot percentile/delta lines, e.g. "Your boots 723 EV beat 100% of peers; median 482 EV". */
export function compareToSnapshot(snap: MetaSnapshot, mine: NonNullable<MetaSnapshotParams["mine"]>): string[] {
  const lines: string[] = [];
  const line = (what: string, label: string, value: number, peerVals: number[]) => {
    if (!peerVals.length) return;
    const beat = Math.round((peerVals.filter((v) => v < value).length / peerVals.length) * 100);
    const med = round1(median(peerVals));
    lines.push(`Your ${what} ${value} ${label} beat ${beat}% of peers; median ${med} ${label} (${value >= med ? "+" : ""}${round1(value - med)})`);
  };
  for (const [slot, item] of Object.entries(mine.slots ?? {})) {
    for (const key of NUMERIC_KEYS) {
      const v = item[key];
      if (typeof v !== "number") continue;
      line(slot, LABELS[key]!, v, snap.peers.flatMap((p) => p.slots?.[slot]?.[key] ?? []));
    }
  }
  if (typeof mine.dps === "number") line("build", LABELS.dps!, mine.dps, snap.peers.flatMap((p) => p.dps ?? []));
  for (const [key, v] of Object.entries(mine.stats ?? {})) {
    line("build", key, v, snap.peers.flatMap((p) => p.stats?.[key] ?? []));
  }
  return lines;
}

function readSnapshot(dir: string, slug: string): MetaSnapshot {
  try {
    return JSON.parse(readFileSync(snapshotPath(dir, slug), "utf8")) as MetaSnapshot;
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") throw new Error(`No meta snapshot "${slug}" (run action "save" first).`);
    throw err;
  }
}

function toSnapshotPeer(p: CachedPeer): SnapshotPeer {
  return {
    name: p.name,
    level: p.level,
    ...(p.dps !== undefined ? { dps: p.dps } : {}),
    ...(p.ascendancy?.length ? { ascendancy: p.ascendancy } : {}),
    ...(p.slots && Object.keys(p.slots).length ? { slots: p.slots } : {}),
    ...(p.stats && Object.keys(p.stats).length ? { stats: p.stats } : {}),
  };
}

function resolveCachedAndBundledSync(params: MetaSnapshotParams, now: Date): { peers: SnapshotPeer[]; provenance: SnapshotProvenance } {
  const league = params.league?.trim() || DEFAULT_POE2_LEAGUE;
  const limit = Math.max(1, params.limit ?? 15);
  const minPeers = Math.max(1, params.min_peers ?? 5);

  const cached = params.refresh
    ? []
    : queryCachedPeers({
        league: params.league,
        class: params.class,
        ascendancy: params.ascendancy,
        skill: params.skill,
        level_min: params.level_min,
        level_max: params.level_max,
        excluded_items: params.excluded_items,
        cacheDir: params.cache_dir,
        now,
      });

  const byId = new Map<string, CachedPeer>();
  for (const p of cached) byId.set(p.id, p);

  let bundledCount = 0;
  if (byId.size < minPeers) {
    const bundled = searchIndexedBuilds({
      ascendancy: params.ascendancy ?? params.class,
      query: params.skill,
      limit,
      dataPath: params.dataPath,
    });
    for (const b of bundled.builds) {
      if (byId.size >= limit) break;
      const peer = indexedBuildToPeer(b, { league, now });
      if (params.level_min != null && peer.level < params.level_min) continue;
      if (params.level_max != null && peer.level > params.level_max) continue;
      if (!byId.has(peer.id)) {
        byId.set(peer.id, peer);
        bundledCount++;
      }
    }
  }

  const chosen = [...byId.values()].slice(0, limit);
  const sources = countBy(chosen.map((p) => p.source));
  return {
    peers: chosen.map(toSnapshotPeer),
    provenance: {
      auto_populated: true,
      sources,
      cache_hits: cached.length,
      ...(bundledCount > 0 ? { bundled_fallback: bundledCount } : {}),
    },
  };
}

async function resolveCachedLiveAndBundledAsync(params: MetaSnapshotParams, now: Date): Promise<{ peers: SnapshotPeer[]; provenance: SnapshotProvenance }> {
  const league = params.league?.trim() || DEFAULT_POE2_LEAGUE;
  const limit = Math.max(1, params.limit ?? 15);
  const minPeers = Math.max(1, params.min_peers ?? 5);

  const cached = params.refresh
    ? []
    : queryCachedPeers({
        league: params.league,
        class: params.class,
        ascendancy: params.ascendancy,
        skill: params.skill,
        level_min: params.level_min,
        level_max: params.level_max,
        excluded_items: params.excluded_items,
        cacheDir: params.cache_dir,
        now,
      });

  const byId = new Map<string, CachedPeer>();
  for (const p of cached) byId.set(p.id, p);

  let liveFetched = 0;
  let bundledCount = 0;
  let warning: string | undefined;

  if (params.fetch_live !== false && (byId.size < minPeers || params.refresh)) {
    try {
      const live = await fetchPoeNinjaMeta({
        league: params.league,
        ascendancy: params.ascendancy ?? params.class,
        skill: params.skill,
        min_level: params.level_min,
        max_level: params.level_max,
        include_top_builds: true,
        fetchImpl: params.fetchImpl,
        dataPath: params.dataPath,
        cacheDir: params.cache_dir,
      });
      if (live.warning) warning = live.warning;
      for (const b of live.topBuilds ?? []) {
        if (byId.size >= limit) break;
        const peer = topBuildToPeer(b, { league: live.league || league, buildsSource: live.buildsSource, now });
        if (!byId.has(peer.id)) {
          byId.set(peer.id, peer);
          if (peer.source === "poe.ninja-live") liveFetched++;
          else bundledCount++;
        }
      }
    } catch (err) {
      warning = `Live poe.ninja lookup failed (${err instanceof Error ? err.message : String(err)}); used local cache / bundled builds-1.0.json.`;
    }
  }

  if (byId.size === 0) {
    const sync = resolveCachedAndBundledSync(params, now);
    if (warning) sync.provenance.warning = warning;
    return sync;
  }

  const chosen = [...byId.values()].slice(0, limit);
  const sources = countBy(chosen.map((p) => p.source));
  return {
    peers: chosen.map(toSnapshotPeer),
    provenance: {
      auto_populated: true,
      sources,
      cache_hits: cached.length,
      ...(liveFetched > 0 ? { live_fetched: liveFetched } : {}),
      ...(bundledCount > 0 ? { bundled_fallback: bundledCount } : {}),
      ...(warning ? { warning } : {}),
    },
  };
}

function buildAndSaveSnapshot(
  params: MetaSnapshotParams,
  peers: SnapshotPeer[],
  provenance: SnapshotProvenance,
  now: Date,
): Record<string, unknown> {
  const dir = metaSnapshotDir(params.cache_dir);
  const league = params.league?.trim() || DEFAULT_POE2_LEAGUE;
  const cls = params.class?.trim() || params.ascendancy?.trim() || "All";
  const skill = params.skill?.trim() || "All";
  const slug = params.slug ?? slugify(`${league}-${cls}-${skill}`);
  const snap: MetaSnapshot = {
    slug,
    league,
    class: cls,
    skill,
    level_min: params.level_min,
    level_max: params.level_max,
    excluded_items: params.excluded_items ?? [],
    peers,
    savedAt: now.toISOString(),
    ttl_hours: params.ttl_hours ?? 24,
    provenance,
  };
  const path = snapshotPath(dir, slug);
  mkdirSync(dir, { recursive: true });
  writeFileSync(path, JSON.stringify(snap, null, 2), "utf8");
  return {
    saved: true,
    path,
    slug,
    peers: snap.peers.length,
    savedAt: snap.savedAt,
    ttl_hours: snap.ttl_hours,
    provenance,
  };
}

function cacheExplicitPeers(params: MetaSnapshotParams, peers: SnapshotPeer[], now: Date): SnapshotProvenance {
  try {
    upsertCachedPeers(
      peers.map((p) => ({
        ...p,
        id: peerCacheId(p.name, params.league),
        ...(params.league ? { league: params.league } : {}),
        ...(params.class ? { className: params.class } : {}),
        ...(params.skill ? { skill: params.skill } : {}),
        source: "manual" as const,
      })),
      { cacheDir: params.cache_dir, now },
    );
  } catch {
    // peer cache is best-effort
  }
  return { auto_populated: false, sources: { caller: peers.length } };
}

function handleCommonActions(params: MetaSnapshotParams, now: Date): Record<string, unknown> | null {
  const dir = metaSnapshotDir(params.cache_dir);

  if (params.action === "list") {
    let files: string[] = [];
    try {
      files = readdirSync(dir).filter((f) => f.endsWith(".json"));
    } catch {
      // no snapshots saved yet
    }
    const snapshots = files.map((f) => {
      const snap = readSnapshot(dir, f.slice(0, -5));
      return {
        slug: snap.slug,
        league: snap.league,
        class: snap.class,
        skill: snap.skill,
        peers: snap.peers.length,
        savedAt: snap.savedAt,
        ...freshness(snap, now),
        ...(snap.provenance ? { provenance: snap.provenance } : {}),
      };
    });
    return { dir, snapshots };
  }

  if (params.action === "ingest") {
    const payload = params.ninja_characters ?? params.peers;
    if (!payload) throw new Error("ingest requires ninja_characters (raw poe.ninja character JSON) or peers[].");
    const res = ingestPeersToCache(payload, { cacheDir: params.cache_dir, league: params.league, now });
    return {
      ingested: res.ingested,
      added: res.added,
      updated: res.updated,
      total_cached: res.total,
      path: res.path,
      peers: res.peers.map((p) => ({
        id: p.id,
        name: p.name,
        level: p.level,
        ascendancy: p.ascendancy,
        skill: p.skill,
        slots: Object.keys(p.slots ?? {}),
        source: p.source,
      })),
    };
  }

  if (params.action === "peers") {
    const peers = queryCachedPeers({
      league: params.league,
      class: params.class,
      ascendancy: params.ascendancy,
      skill: params.skill,
      level_min: params.level_min,
      level_max: params.level_max,
      excluded_items: params.excluded_items,
      cacheDir: params.cache_dir,
      now,
    });
    return { dir: peerCacheDir(params.cache_dir), count: peers.length, peers };
  }

  if (params.action === "get") {
    if (!params.slug) throw new Error("get requires slug.");
    const snap = readSnapshot(dir, params.slug);
    const { fresh, age_hours } = freshness(snap, now);
    const { peers: _peers, ...meta } = snap;
    return { ...meta, fresh, age_hours, consensus: computeConsensus(snap) };
  }

  return null;
}

export function metaSnapshot(params: MetaSnapshotParams): Record<string, unknown> {
  const dir = metaSnapshotDir(params.cache_dir);
  const now = params.now ?? new Date();

  const common = handleCommonActions(params, now);
  if (common) return common;

  if (params.action === "save") {
    if (Array.isArray(params.peers)) {
      const provenance = cacheExplicitPeers(params, params.peers, now);
      return buildAndSaveSnapshot(params, params.peers, provenance, now);
    }
    const { peers, provenance } = resolveCachedAndBundledSync(params, now);
    return buildAndSaveSnapshot(params, peers, provenance, now);
  }

  if (params.action === "compare") {
    if (!params.mine) throw new Error("compare requires mine (slots/stats/dps).");
    if (params.slug) {
      const snap = readSnapshot(dir, params.slug);
      const { fresh, age_hours } = freshness(snap, now);
      return {
        slug: snap.slug,
        fresh,
        age_hours,
        peers: snap.peers.length,
        ...(snap.provenance ? { provenance: snap.provenance } : {}),
        lines: compareToSnapshot(snap, params.mine),
      };
    }
    const { peers, provenance } = resolveCachedAndBundledSync(params, now);
    const ephemeral: MetaSnapshot = {
      slug: "ephemeral",
      league: params.league?.trim() || DEFAULT_POE2_LEAGUE,
      class: params.class?.trim() || params.ascendancy?.trim() || "All",
      skill: params.skill?.trim() || "All",
      peers,
      savedAt: now.toISOString(),
      ttl_hours: params.ttl_hours ?? 24,
      provenance,
    };
    return {
      slug: null,
      fresh: true,
      age_hours: 0,
      peers: ephemeral.peers.length,
      provenance,
      lines: compareToSnapshot(ephemeral, params.mine),
    };
  }

  throw new Error(`Unknown action "${String(params.action)}" (save | get | compare | list | ingest | peers).`);
}

export async function metaSnapshotAsync(params: MetaSnapshotParams): Promise<Record<string, unknown>> {
  const dir = metaSnapshotDir(params.cache_dir);
  const now = params.now ?? new Date();

  const common = handleCommonActions(params, now);
  if (common) return common;

  if (params.action === "save") {
    if (Array.isArray(params.peers)) {
      const provenance = cacheExplicitPeers(params, params.peers, now);
      return buildAndSaveSnapshot(params, params.peers, provenance, now);
    }
    const { peers, provenance } = await resolveCachedLiveAndBundledAsync(params, now);
    return buildAndSaveSnapshot(params, peers, provenance, now);
  }

  if (params.action === "compare") {
    if (!params.mine) throw new Error("compare requires mine (slots/stats/dps).");
    if (params.slug) {
      const snap = readSnapshot(dir, params.slug);
      const { fresh, age_hours } = freshness(snap, now);
      return {
        slug: snap.slug,
        fresh,
        age_hours,
        peers: snap.peers.length,
        ...(snap.provenance ? { provenance: snap.provenance } : {}),
        lines: compareToSnapshot(snap, params.mine),
      };
    }
    const { peers, provenance } = await resolveCachedLiveAndBundledAsync(params, now);
    const ephemeral: MetaSnapshot = {
      slug: "ephemeral",
      league: params.league?.trim() || DEFAULT_POE2_LEAGUE,
      class: params.class?.trim() || params.ascendancy?.trim() || "All",
      skill: params.skill?.trim() || "All",
      peers,
      savedAt: now.toISOString(),
      ttl_hours: params.ttl_hours ?? 24,
      provenance,
    };
    return {
      slug: null,
      fresh: true,
      age_hours: 0,
      peers: ephemeral.peers.length,
      provenance,
      lines: compareToSnapshot(ephemeral, params.mine),
    };
  }

  throw new Error(`Unknown action "${String(params.action)}" (save | get | compare | list | ingest | peers).`);
}
