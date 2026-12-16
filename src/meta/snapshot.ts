import { mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { importCharacter } from "../character/import.js";
import { searchIndexedBuilds } from "../data/builds.js";
import { resolveTreePack } from "../pob/tree.js";
import { DEFAULT_POE2_LEAGUE } from "../trade/url.js";
import {
  computeMetaOverview,
  computeModComboLift,
  computePassiveHeatmap,
  computeTopBases,
  diffCharacters,
  type LadderChar,
} from "./analytics.js";
import { fetchPoeNinjaMeta } from "./fetchers.js";
import {
  characterToPeer,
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
  name?: string;
  base_type?: string;
  rarity?: string;
  corrupted?: boolean;
  armour?: number;
  evasion?: number;
  es?: number;
  life?: number;
  ms?: number;
  spirit?: number;
  block?: number;
  weapon_dps?: number;
  pdps?: number;
  edps?: number;
  iir?: number;
  anoint?: string;
  fire_res?: number;
  cold_res?: number;
  light_res?: number;
  chaos_res?: number;
  runes?: string[];
  mods?: string[];
}

export interface PeerJewel {
  nodeId?: number;
  name?: string;
  base_type?: string;
  rarity?: string;
  corrupted?: boolean;
  mods?: string[];
}

export interface PeerSkill {
  name: string;
  level?: number;
  quality?: number;
  supports?: string[];
  main?: boolean;
}

export interface PeerPassives {
  nodeIds: number[];
  keystones?: string[];
  notables?: string[];
  weaponSet1NodeIds?: number[];
  weaponSet2NodeIds?: number[];
  weaponSet3NodeIds?: number[];
}

export interface SnapshotPeerStats {
  ehp?: number;
  spirit?: number;
  item_rarity?: number;
  dps_source?: string;
  [key: string]: number | string | undefined;
}

export interface SnapshotPeer {
  name: string;
  level: number;
  dps?: number;
  ascendancy?: string[];
  slots?: Record<string, SnapshotSlotItem>;
  jewels?: PeerJewel[];
  skills?: PeerSkill[];
  passives?: PeerPassives;
  stats?: SnapshotPeerStats;
}

export type PeerCharacter = SnapshotPeer;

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
  mine?: Partial<SnapshotPeer>;
  /** compare (metaSnapshotAsync): raw PoB2 code, XML, share URL, file path, or poe.ninja JSON imported via importCharacter(). */
  code_or_xml?: string;
  now?: Date;
  fetchImpl?: typeof fetch;
  dataPath?: string;
}

const SLUG_RE = /^[a-z0-9][a-z0-9_-]{0,79}$/;
const NUMERIC_KEYS = [
  "armour", "evasion", "es", "life", "ms", "spirit", "block",
  "weapon_dps", "pdps", "edps", "iir",
  "fire_res", "cold_res", "light_res", "chaos_res",
] as const;
const LABELS: Record<string, string> = {
  armour: "Armour", evasion: "EV", es: "ES", life: "Life", ms: "MS", spirit: "Spirit", block: "Block%",
  weapon_dps: "Weapon DPS", pdps: "pDPS", edps: "eDPS", iir: "IIR%",
  fire_res: "fire res", cold_res: "cold res", light_res: "lightning res", chaos_res: "chaos res", dps: "DPS",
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
    if (typeof v !== "number" || !Number.isFinite(v)) continue;
    const peerVals = snap.peers
      .map((p) => p.stats?.[key])
      .filter((x): x is number => typeof x === "number" && Number.isFinite(x));
    line("build", key, v, peerVals);
  }
  return lines;
}

export interface StatPercentileEntry {
  scope: "build" | string;
  stat: string;
  label: string;
  value: number;
  peer_median: number;
  delta: number;
  percentile: number;
  sample_size: number;
  dps_source?: string;
}

export interface PeerComparisonReport {
  lines: string[];
  dps_source: {
    mine: string;
    peers: Record<string, number>;
  };
  stat_percentiles: StatPercentileEntry[];
  unique_gaps: Array<{ name: string; count: number; adoption_pct: number; slot?: string }>;
  rare_base_consensus: Array<{
    slot: string;
    mine_base: string | null;
    top_bases: Array<{ base: string; count: number; adoption_pct: number }>;
  }>;
  mod_combos: Record<string, Array<{ modA: string; modB: string; count: number; share: number; lift: number }>>;
  support_gem_gaps: Array<{ name: string; count: number; adoption_pct: number }>;
  anoint_consensus: {
    mine_anoint: string | null;
    top_anoints: Array<{ anoint: string; count: number; adoption_pct: number }>;
  };
  rune_consensus: Record<
    string,
    { mine_runes: string[]; top_runes: Array<{ rune: string; count: number; adoption_pct: number }> }
  >;
  jewel_adoption: {
    mine_jewels: string[];
    top_jewels: Array<{ name: string; count: number; adoption_pct: number; rarity?: string }>;
  };
  passive_heatmap: {
    sampled_peers: number;
    high_adoption_skipped: Array<{ nodeId: number; name: string; kind: string; count: number; adoption_pct: number }>;
    low_adoption_spent: Array<{ nodeId: number; name: string; kind: string; count: number; adoption_pct: number }>;
  };
  overview: ReturnType<typeof computeMetaOverview>;
  top_peer_diffs: Array<ReturnType<typeof diffCharacters>>;
}

function readNumStat(stats: SnapshotPeerStats | undefined, ...keys: string[]): number | null {
  if (!stats) return null;
  for (const k of keys) {
    const v = stats[k];
    if (typeof v === "number" && Number.isFinite(v)) return v;
  }
  return null;
}

function peerToLadderChar(p: Partial<SnapshotPeer>, league: string, defaultSkill: string): LadderChar {
  const uniques: string[] = [];
  const rareBases: Array<{ slot: string; base: string }> = [];
  const modsBySlot: Record<string, string[]> = {};

  for (const [slot, item] of Object.entries(p.slots ?? {})) {
    const isUnique = item.rarity?.toLowerCase() === "unique";
    if (isUnique) {
      const uName = item.name?.trim() || item.base_type?.trim();
      if (uName) uniques.push(uName);
    } else if (item.base_type?.trim()) {
      rareBases.push({ slot, base: item.base_type.trim() });
    }
    if (item.mods?.length) {
      modsBySlot[slot] = item.mods;
    }
  }
  for (const j of p.jewels ?? []) {
    if (j.rarity?.toLowerCase() === "unique") {
      const uName = j.name?.trim() || j.base_type?.trim();
      if (uName) uniques.push(uName);
    }
  }

  const mainSkillObj = p.skills?.find((s) => s.main) ?? p.skills?.[0];
  const mainSkill = mainSkillObj?.name ?? (defaultSkill !== "All" ? defaultSkill : null);
  const supports = mainSkillObj?.supports?.length
    ? [...mainSkillObj.supports]
    : [...new Set((p.skills ?? []).flatMap((s) => s.supports ?? []))];

  const moveSpeed = p.slots?.boots?.ms ?? null;
  return {
    league,
    account: p.name ?? "Player",
    name: p.name ?? "Player",
    ascendancy: p.ascendancy?.[0] ?? "Unknown",
    level: p.level ?? 1,
    mainSkill,
    supports,
    keystones: p.passives?.keystones ?? [],
    dps: typeof p.dps === "number" ? p.dps : null,
    ehp: readNumStat(p.stats, "ehp", "TotalEHP"),
    life: readNumStat(p.stats, "Life", "life"),
    es: readNumStat(p.stats, "EnergyShield", "es"),
    moveSpeed,
    spirit: readNumStat(p.stats, "spirit", "Spirit"),
    uniques: [...new Set(uniques)],
    rareBases,
    modsBySlot,
    passiveNodes: p.passives?.nodeIds ?? [],
  };
}

/**
 * Structured comparison of a user's build against snapshot peers, wired through `src/meta/analytics.ts`.
 */
export function compareBuildToPeers(
  snap: MetaSnapshot,
  mine: Partial<SnapshotPeer>,
): PeerComparisonReport {
  const lines = compareToSnapshot(snap, mine);
  const peers = snap.peers;
  const nPeers = peers.length;
  const pct = (count: number, denom = nPeers) => (denom > 0 ? round1((count / denom) * 100) : 0);

  // Explicit DPS source provenance
  const mineDpsSource =
    typeof mine.stats?.dps_source === "string" && mine.stats.dps_source.trim()
      ? mine.stats.dps_source.trim()
      : typeof mine.dps === "number"
        ? "manual"
        : "none";
  const peerDpsSources = countBy(
    peers
      .filter((p) => typeof p.dps === "number")
      .map((p) => (typeof p.stats?.dps_source === "string" && p.stats.dps_source.trim() ? p.stats.dps_source.trim() : "unspecified")),
  );

  // Structured stat percentiles
  const stat_percentiles: StatPercentileEntry[] = [];
  const pushStat = (scope: string, stat: string, label: string, value: number, peerVals: number[], dpsSource?: string) => {
    if (!peerVals.length) return;
    const beat = round1((peerVals.filter((v) => v < value).length / peerVals.length) * 100);
    const med = round1(median(peerVals));
    stat_percentiles.push({
      scope,
      stat,
      label,
      value,
      peer_median: med,
      delta: round1(value - med),
      percentile: beat,
      sample_size: peerVals.length,
      ...(dpsSource ? { dps_source: dpsSource } : {}),
    });
  };

  if (typeof mine.dps === "number") {
    pushStat(
      "build",
      "dps",
      "DPS",
      mine.dps,
      peers.map((p) => p.dps).filter((v): v is number => typeof v === "number"),
      mineDpsSource,
    );
  }
  for (const [key, v] of Object.entries(mine.stats ?? {})) {
    if (typeof v !== "number" || !Number.isFinite(v)) continue;
    const peerVals = peers
      .map((p) => p.stats?.[key])
      .filter((x): x is number => typeof x === "number" && Number.isFinite(x));
    pushStat("build", key, key, v, peerVals);
  }
  for (const [slot, item] of Object.entries(mine.slots ?? {})) {
    for (const key of NUMERIC_KEYS) {
      const v = item[key];
      if (typeof v !== "number") continue;
      const peerVals = peers
        .map((p) => p.slots?.[slot]?.[key])
        .filter((x): x is number => typeof x === "number");
      pushStat(slot, key, LABELS[key] ?? key, v, peerVals);
    }
  }

  // Convert peers & mine to LadderChar and invoke src/meta/analytics.ts
  const peerLadders = peers.map((p) => peerToLadderChar(p, snap.league, snap.skill));
  const mineLadder = peerToLadderChar(mine, snap.league, snap.skill);
  const overview = computeMetaOverview(peerLadders, [], 20);

  // Unique adoption gaps (>= 25% peer pick rate)
  const mineUniqueSet = new Set(mineLadder.uniques.map((u) => u.toLowerCase()));
  const uniqueSlotHints = new Map<string, string>();
  for (const p of peers) {
    for (const [slot, item] of Object.entries(p.slots ?? {})) {
      if (item.rarity?.toLowerCase() === "unique") {
        const uName = item.name?.trim() || item.base_type?.trim();
        if (uName && !uniqueSlotHints.has(uName)) uniqueSlotHints.set(uName, slot);
      }
    }
  }
  const unique_gaps = overview.uniques
    .filter((u) => u.share >= 0.25 && !mineUniqueSet.has(u.name.toLowerCase()))
    .map((u) => ({
      name: u.name,
      count: u.count,
      adoption_pct: round1(u.share * 100),
      ...(uniqueSlotHints.has(u.name) ? { slot: uniqueSlotHints.get(u.name) } : {}),
    }));

  // Rare base consensus + mod combo lift per slot
  const allSlots = [...new Set([...peers.flatMap((p) => Object.keys(p.slots ?? {})), ...Object.keys(mine.slots ?? {})])];
  const rare_base_consensus: PeerComparisonReport["rare_base_consensus"] = [];
  const mod_combos: PeerComparisonReport["mod_combos"] = {};
  for (const slot of allSlots) {
    const topBases = computeTopBases(peerLadders, slot, 5);
    if (topBases.bases.length) {
      rare_base_consensus.push({
        slot,
        mine_base: mine.slots?.[slot]?.base_type ?? null,
        top_bases: topBases.bases.map((b) => ({
          base: b.name,
          count: b.count,
          adoption_pct: round1(b.share * 100),
        })),
      });
    }
    const combos = computeModComboLift(peerLadders, slot, { minCount: 2, limit: 5 });
    if (combos.combos.length) {
      mod_combos[slot] = combos.combos;
    }
  }

  // Main-skill support gem adoption gaps
  const mineSupportSet = new Set(mineLadder.supports.map((s) => s.toLowerCase()));
  const peersWithSupports = peerLadders.filter((p) => p.supports.length > 0).length;
  const support_gem_gaps = overview.supports
    .filter((s) => !mineSupportSet.has(s.name.toLowerCase()))
    .map((s) => ({
      name: s.name,
      count: s.count,
      adoption_pct: peersWithSupports > 0 ? pct(s.count, peersWithSupports) : round1(s.share * 100),
    }))
    .slice(0, 10);

  // Top peer amulet anoints
  const peerAnoints = peers.map((p) => p.slots?.amulet?.anoint).filter((a): a is string => Boolean(a?.trim()));
  const anointCounts = Object.entries(countBy(peerAnoints))
    .sort((a, b) => b[1] - a[1])
    .slice(0, 8)
    .map(([anoint, count]) => ({ anoint, count, adoption_pct: pct(count, peerAnoints.length) }));
  const anoint_consensus = {
    mine_anoint: mine.slots?.amulet?.anoint ?? null,
    top_anoints: anointCounts,
  };

  // Per-slot rune / soul core consensus
  const rune_consensus: PeerComparisonReport["rune_consensus"] = {};
  for (const slot of allSlots) {
    const slotItems = peers.map((p) => p.slots?.[slot]).filter((s): s is SnapshotSlotItem => Boolean(s));
    const slotRunes = slotItems.flatMap((s) => [...new Set(s.runes ?? [])]);
    if (!slotRunes.length) continue;
    const topRunes = Object.entries(countBy(slotRunes))
      .sort((a, b) => b[1] - a[1])
      .slice(0, 5)
      .map(([rune, count]) => ({ rune, count, adoption_pct: pct(count, slotItems.length) }));
    rune_consensus[slot] = {
      mine_runes: mine.slots?.[slot]?.runes ?? [],
      top_runes: topRunes,
    };
  }

  // Jewel adoption
  const jewelLabel = (j: PeerJewel): string => (j.name && j.rarity?.toLowerCase() === "unique" ? j.name : j.base_type || j.name || "");
  const mine_jewels = (mine.jewels ?? []).map(jewelLabel).filter(Boolean);
  const peersWithJewels = peers.filter((p) => (p.jewels?.length ?? 0) > 0);
  const jewelRarityMap = new Map<string, string>();
  const jewelCounts = new Map<string, number>();
  for (const p of peersWithJewels) {
    const seen = new Set<string>();
    for (const j of p.jewels ?? []) {
      const lbl = jewelLabel(j);
      if (!lbl || seen.has(lbl)) continue;
      seen.add(lbl);
      jewelCounts.set(lbl, (jewelCounts.get(lbl) ?? 0) + 1);
      if (j.rarity && !jewelRarityMap.has(lbl)) jewelRarityMap.set(lbl, j.rarity);
    }
  }
  const top_jewels = [...jewelCounts.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, 10)
    .map(([name, count]) => ({
      name,
      count,
      adoption_pct: pct(count, peersWithJewels.length),
      ...(jewelRarityMap.has(name) ? { rarity: jewelRarityMap.get(name) } : {}),
    }));
  const jewel_adoption = { mine_jewels, top_jewels };

  // Passive tree heatmap (notables/keystones high-adoption skipped vs low-adoption spent)
  const peersWithPassives = peerLadders.filter((p) => p.passiveNodes.length > 0);
  const heatmap = computePassiveHeatmap(peersWithPassives, 300);
  const peerShareByNode = new Map<number, { count: number; share: number }>(
    heatmap.nodes.map((n) => [n.nodeId, { count: n.count, share: n.share }]),
  );
  const mineNodeSet = new Set(mineLadder.passiveNodes);
  let treeNodes: Record<string, { n: string; k: string }> | null = null;
  try {
    treeNodes = resolveTreePack().raw.nodes;
  } catch {
    treeNodes = null;
  }

  const high_adoption_skipped: PeerComparisonReport["passive_heatmap"]["high_adoption_skipped"] = [];
  const low_adoption_spent: PeerComparisonReport["passive_heatmap"]["low_adoption_spent"] = [];

  if (peersWithPassives.length > 0) {
    for (const row of heatmap.nodes) {
      if (mineNodeSet.has(row.nodeId)) continue;
      const meta = treeNodes?.[String(row.nodeId)];
      const kind = meta?.k ?? "node";
      if (treeNodes && kind !== "notable" && kind !== "keystone" && kind !== "ascendancy") continue;
      if (row.share >= 0.3) {
        high_adoption_skipped.push({
          nodeId: row.nodeId,
          name: meta?.n ?? `Node ${row.nodeId}`,
          kind,
          count: row.count,
          adoption_pct: round1(row.share * 100),
        });
      }
    }
    for (const nodeId of mineNodeSet) {
      const meta = treeNodes?.[String(nodeId)];
      const kind = meta?.k ?? "node";
      if (treeNodes && kind !== "notable" && kind !== "keystone" && kind !== "ascendancy") continue;
      const stat = peerShareByNode.get(nodeId);
      const share = stat?.share ?? 0;
      if (share < 0.15) {
        low_adoption_spent.push({
          nodeId,
          name: meta?.n ?? `Node ${nodeId}`,
          kind,
          count: stat?.count ?? 0,
          adoption_pct: round1(share * 100),
        });
      }
    }
  }

  // Top matching peer diffs via diffCharacters
  const topPeers = [...peerLadders]
    .sort((a, b) => (b.dps ?? 0) - (a.dps ?? 0) || b.level - a.level)
    .slice(0, 3);
  const top_peer_diffs = topPeers.map((p) => diffCharacters(mineLadder, p));

  return {
    lines,
    dps_source: {
      mine: mineDpsSource,
      peers: peerDpsSources,
    },
    stat_percentiles,
    unique_gaps,
    rare_base_consensus,
    mod_combos,
    support_gem_gaps,
    anoint_consensus,
    rune_consensus,
    jewel_adoption,
    passive_heatmap: {
      sampled_peers: peersWithPassives.length,
      high_adoption_skipped: high_adoption_skipped.slice(0, 15),
      low_adoption_spent: low_adoption_spent.slice(0, 15),
    },
    overview,
    top_peer_diffs,
  };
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
    ...(p.jewels?.length ? { jewels: p.jewels } : {}),
    ...(p.skills?.length ? { skills: p.skills } : {}),
    ...(p.passives ? { passives: p.passives } : {}),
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
      const comparison = compareBuildToPeers(snap, params.mine);
      return {
        slug: snap.slug,
        fresh,
        age_hours,
        peers: snap.peers.length,
        ...(snap.provenance ? { provenance: snap.provenance } : {}),
        lines: comparison.lines,
        comparison,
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
    const comparison = compareBuildToPeers(ephemeral, params.mine);
    return {
      slug: null,
      fresh: true,
      age_hours: 0,
      peers: ephemeral.peers.length,
      provenance,
      lines: comparison.lines,
      comparison,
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
    if (!params.mine && !params.code_or_xml?.trim()) {
      throw new Error("compare requires mine (slots/stats/dps) or code_or_xml.");
    }

    let effectiveMine: Partial<SnapshotPeer> = params.mine ?? {};
    let effectiveParams: MetaSnapshotParams = params;
    let importedBuildSummary: Record<string, unknown> | undefined;

    if (params.code_or_xml?.trim()) {
      const { character } = await importCharacter(params.code_or_xml, {
        fetchImpl: params.fetchImpl,
        cacheDir: params.cache_dir,
      });
      const asPeer = toSnapshotPeer(characterToPeer(character, { league: params.league, now }));
      effectiveMine = params.mine
        ? {
            ...asPeer,
            ...params.mine,
            slots: { ...(asPeer.slots ?? {}), ...(params.mine.slots ?? {}) },
            stats: { ...(asPeer.stats ?? {}), ...(params.mine.stats ?? {}) },
          }
        : asPeer;
      effectiveParams = {
        ...params,
        class: params.class ?? character.className,
        ascendancy: params.ascendancy ?? (character.ascendancy !== "None" ? character.ascendancy : undefined),
        skill: params.skill ?? character.mainSkill ?? undefined,
      };
      importedBuildSummary = {
        className: character.className,
        ascendancy: character.ascendancy,
        level: character.level,
        mainSkill: character.mainSkill,
        source: character.source.kind,
      };
    }

    if (effectiveParams.slug) {
      const snap = readSnapshot(dir, effectiveParams.slug);
      const { fresh, age_hours } = freshness(snap, now);
      const comparison = compareBuildToPeers(snap, effectiveMine);
      return {
        slug: snap.slug,
        fresh,
        age_hours,
        peers: snap.peers.length,
        ...(snap.provenance ? { provenance: snap.provenance } : {}),
        ...(importedBuildSummary ? { imported_character: importedBuildSummary } : {}),
        lines: comparison.lines,
        comparison,
      };
    }
    const { peers, provenance } = await resolveCachedLiveAndBundledAsync(effectiveParams, now);
    const ephemeral: MetaSnapshot = {
      slug: "ephemeral",
      league: effectiveParams.league?.trim() || DEFAULT_POE2_LEAGUE,
      class: effectiveParams.class?.trim() || effectiveParams.ascendancy?.trim() || "All",
      skill: effectiveParams.skill?.trim() || "All",
      peers,
      savedAt: now.toISOString(),
      ttl_hours: effectiveParams.ttl_hours ?? 24,
      provenance,
    };
    const comparison = compareBuildToPeers(ephemeral, effectiveMine);
    return {
      slug: null,
      fresh: true,
      age_hours: 0,
      peers: ephemeral.peers.length,
      provenance,
      ...(importedBuildSummary ? { imported_character: importedBuildSummary } : {}),
      lines: comparison.lines,
      comparison,
    };
  }

  throw new Error(`Unknown action "${String(params.action)}" (save | get | compare | list | ingest | peers).`);
}
