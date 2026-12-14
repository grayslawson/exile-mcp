import { mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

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
}

export interface MetaSnapshotParams {
  action: "save" | "get" | "compare" | "list";
  slug?: string;
  cache_dir?: string;
  league?: string;
  class?: string;
  skill?: string;
  level_min?: number;
  level_max?: number;
  excluded_items?: string[];
  peers?: SnapshotPeer[];
  ttl_hours?: number;
  /** compare: the user's gear/stats in the same shape as a peer. */
  mine?: Pick<SnapshotPeer, "slots" | "stats" | "ascendancy" | "dps">;
  now?: Date;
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

export function metaSnapshot(params: MetaSnapshotParams): Record<string, unknown> {
  const dir = metaSnapshotDir(params.cache_dir);
  const now = params.now ?? new Date();

  if (params.action === "list") {
    let files: string[] = [];
    try {
      files = readdirSync(dir).filter((f) => f.endsWith(".json"));
    } catch {
      // no snapshots saved yet
    }
    const snapshots = files.map((f) => {
      const snap = readSnapshot(dir, f.slice(0, -5));
      return { slug: snap.slug, league: snap.league, class: snap.class, skill: snap.skill, peers: snap.peers.length, savedAt: snap.savedAt, ...freshness(snap, now) };
    });
    return { dir, snapshots };
  }

  if (params.action === "save") {
    if (!params.league || !params.class || !params.skill || !Array.isArray(params.peers)) {
      throw new Error("save requires league, class, skill and peers[].");
    }
    const slug = params.slug ?? slugify(`${params.league}-${params.class}-${params.skill}`);
    const snap: MetaSnapshot = {
      slug,
      league: params.league,
      class: params.class,
      skill: params.skill,
      level_min: params.level_min,
      level_max: params.level_max,
      excluded_items: params.excluded_items ?? [],
      peers: params.peers,
      savedAt: now.toISOString(),
      ttl_hours: params.ttl_hours ?? 24,
    };
    const path = snapshotPath(dir, slug);
    mkdirSync(dir, { recursive: true });
    writeFileSync(path, JSON.stringify(snap, null, 2), "utf8");
    return { saved: true, path, slug, peers: snap.peers.length, savedAt: snap.savedAt, ttl_hours: snap.ttl_hours };
  }

  if (!params.slug) throw new Error(`${params.action} requires slug.`);
  const snap = readSnapshot(dir, params.slug);
  const { fresh, age_hours } = freshness(snap, now);
  if (params.action === "get") {
    const { peers: _peers, ...meta } = snap;
    return { ...meta, fresh, age_hours, consensus: computeConsensus(snap) };
  }
  if (params.action === "compare") {
    if (!params.mine) throw new Error("compare requires mine (slots/stats/dps).");
    return { slug: snap.slug, fresh, age_hours, peers: snap.peers.length, lines: compareToSnapshot(snap, params.mine) };
  }
  throw new Error(`Unknown action "${String(params.action)}" (save | get | compare | list).`);
}
