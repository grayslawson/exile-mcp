import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, statSync, unlinkSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import type { Character } from "../character/model.js";
import { isSkillGem, isSocketableAugment } from "../character/ninja.js";
import type { IndexedBuildEntry } from "../data/builds.js";
import { extractBuildDps } from "../pob/parser.js";
import { resolveTreePack } from "../pob/tree.js";
import { normalizeLeagueKey } from "../trade/url.js";
import type { MetaTopBuildEntry } from "./fetchers.js";
import type {
  PeerJewel,
  PeerPassives,
  PeerSkill,
  SnapshotPeer,
  SnapshotPeerStats,
  SnapshotSlotItem,
} from "./snapshot.js";

export type PeerSource =
  | "poe.ninja-json"
  | "poe.ninja-live"
  | "poe.ninja-last-good"
  | "pob"
  | "bundled_builds_1_0_fallback"
  | "manual";

export interface CachedPeer extends SnapshotPeer {
  id: string;
  league?: string;
  className?: string;
  skill?: string;
  source: PeerSource;
  sourceRef?: string;
  cachedAt: string;
  ttl_hours: number;
}

export interface PeerCacheQuery {
  league?: string;
  class?: string;
  ascendancy?: string;
  skill?: string;
  level_min?: number;
  level_max?: number;
  excluded_items?: string[];
  includeStale?: boolean;
  cacheDir?: string;
  now?: Date;
}

const DEFAULT_PEER_TTL_HOURS = 24;
export const MAX_PEERS_PER_LEAGUE = 500;
export const MAX_PEER_SHARD_FILES = 50;
const STALE_TMP_MS = 10 * 60_000;
const LEGACY_FILE_NAME = "peers.json";
const UNSCOPED_SHARD_SLUG = "_unscoped";

export function peerCacheDir(cacheDir?: string): string {
  return join(cacheDir ?? process.env.EXILE_MCP_CACHE_DIR ?? join(homedir(), ".exile-mcp", "cache"), "meta-peers");
}

const slug = (s: string): string =>
  s
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");

export function leagueShardSlug(league?: string): string {
  const trimmed = league?.trim();
  if (!trimmed) return UNSCOPED_SHARD_SLUG;
  return slug(normalizeLeagueKey(trimmed)) || slug(trimmed) || UNSCOPED_SHARD_SLUG;
}

export function peerShardFile(league: string | undefined, cacheDir?: string): string {
  return join(peerCacheDir(cacheDir), `${leagueShardSlug(league)}.json`);
}

function legacyPeerCacheFile(cacheDir?: string): string {
  return join(peerCacheDir(cacheDir), LEGACY_FILE_NAME);
}

export function peerCacheId(name: string, league?: string): string {
  const l = league?.trim() ? normalizeLeagueKey(league) : "any";
  return `${l}:${slug(name) || "unnamed"}`;
}

function isFresh(peer: CachedPeer, now: Date): boolean {
  const ttl = Number.isFinite(peer.ttl_hours) && peer.ttl_hours > 0 ? peer.ttl_hours : DEFAULT_PEER_TTL_HOURS;
  const ageHours = (now.getTime() - new Date(peer.cachedAt).getTime()) / 3_600_000;
  return Number.isFinite(ageHours) && ageHours <= ttl;
}

function peerRichness(p: SnapshotPeer): number {
  const slotCount = Object.keys(p.slots ?? {}).length;
  const statCount = Object.keys(p.stats ?? {}).length;
  const skillCount = p.skills?.length ?? 0;
  const jewelCount = p.jewels?.length ?? 0;
  const passiveCount = p.passives?.nodeIds?.length ?? 0;
  return (
    slotCount * 10 +
    statCount * 3 +
    skillCount * 4 +
    jewelCount * 4 +
    (passiveCount > 0 ? 15 : 0) +
    (typeof p.dps === "number" ? 5 : 0)
  );
}

function readPeerFile(file: string): CachedPeer[] {
  if (!existsSync(file)) return [];
  try {
    const raw = JSON.parse(readFileSync(file, "utf8")) as { peers?: CachedPeer[] } | CachedPeer[];
    return Array.isArray(raw) ? raw : Array.isArray(raw?.peers) ? raw.peers : [];
  } catch {
    return [];
  }
}

function safeUnlink(filePath: string): void {
  try {
    unlinkSync(filePath);
  } catch {
    // best-effort cleanup
  }
}

function writeJsonAtomic(file: string, data: unknown): void {
  mkdirSync(dirname(file), { recursive: true });
  const tmpFile = `${file}.tmp.${process.pid}.${Date.now()}.${Math.random().toString(36).slice(2, 8)}`;
  try {
    writeFileSync(tmpFile, JSON.stringify(data, null, 2), "utf8");
    renameSync(tmpFile, file);
  } catch (err) {
    safeUnlink(tmpFile);
    throw err;
  }
}

function prunePeerCacheDir(dir: string, nowMs: number): void {
  try {
    if (!existsSync(dir)) return;
    const allNames = readdirSync(dir);
    const shards: Array<{ path: string; mtimeMs: number }> = [];
    for (const name of allNames) {
      const full = join(dir, name);
      if (name.includes(".tmp.")) {
        try {
          if (nowMs - statSync(full).mtimeMs > STALE_TMP_MS) safeUnlink(full);
        } catch { /* ignore */ }
        continue;
      }
      if (!name.endsWith(".json") || name === LEGACY_FILE_NAME) continue;
      try {
        shards.push({ path: full, mtimeMs: statSync(full).mtimeMs });
      } catch { /* ignore */ }
    }
    if (shards.length > MAX_PEER_SHARD_FILES) {
      shards.sort((a, b) => a.mtimeMs - b.mtimeMs);
      const excess = shards.length - MAX_PEER_SHARD_FILES;
      for (let i = 0; i < excess; i++) {
        safeUnlink(shards[i]!.path);
      }
    }
  } catch {
    // best-effort pruning
  }
}

export function readPeerCache(
  opts: { cacheDir?: string; league?: string; now?: Date; includeStale?: boolean } = {},
): CachedPeer[] {
  const dir = peerCacheDir(opts.cacheDir);
  if (!existsSync(dir)) return [];
  const now = opts.now ?? new Date();
  const byId = new Map<string, CachedPeer>();

  if (opts.league?.trim()) {
    const wantKey = normalizeLeagueKey(opts.league);
    // Seamless read fallback for legacy peers.json
    const legacy = readPeerFile(legacyPeerCacheFile(opts.cacheDir));
    for (const p of legacy) {
      if (p.league && normalizeLeagueKey(p.league) === wantKey) {
        byId.set(p.id, p);
      }
    }
    // League shard takes precedence over legacy entries
    const shard = readPeerFile(peerShardFile(opts.league, opts.cacheDir));
    for (const p of shard) {
      byId.set(p.id, p);
    }
  } else {
    let files: string[] = [];
    try {
      files = readdirSync(dir).filter((f) => f.endsWith(".json"));
    } catch {
      return [];
    }
    // Read legacy peers.json first so sharded files win on duplicate id
    const ordered = [
      ...files.filter((f) => f === LEGACY_FILE_NAME),
      ...files.filter((f) => f !== LEGACY_FILE_NAME).sort(),
    ];
    for (const f of ordered) {
      for (const p of readPeerFile(join(dir, f))) {
        byId.set(p.id, p);
      }
    }
  }

  const list = [...byId.values()];
  return opts.includeStale ? list : list.filter((p) => isFresh(p, now));
}

export type UpsertPeerInput = Omit<CachedPeer, "id" | "cachedAt" | "ttl_hours"> &
  Partial<Pick<CachedPeer, "id" | "cachedAt" | "ttl_hours">>;

export function upsertCachedPeers(
  incoming: readonly UpsertPeerInput[],
  opts: { cacheDir?: string; now?: Date; maxPerLeague?: number } = {},
): { added: number; updated: number; total: number; path: string; peers: CachedPeer[] } {
  const now = opts.now ?? new Date();
  const maxPerLeague = Math.max(1, opts.maxPerLeague ?? MAX_PEERS_PER_LEAGUE);
  const dir = peerCacheDir(opts.cacheDir);

  const grouped = new Map<string, { league?: string; items: UpsertPeerInput[] }>();
  for (const raw of incoming) {
    if (!raw.name?.trim()) continue;
    const shard = leagueShardSlug(raw.league);
    const bucket = grouped.get(shard);
    if (bucket) {
      bucket.items.push(raw);
    } else {
      grouped.set(shard, { league: raw.league?.trim() || undefined, items: [raw] });
    }
  }

  let added = 0;
  let updated = 0;
  const touched: CachedPeer[] = [];
  const writtenPaths: string[] = [];

  for (const [shardKey, { league: shardLeague, items }] of grouped.entries()) {
    const file = join(dir, `${shardKey}.json`);
    // Load existing entries from this shard (and fallback from legacy peers.json if shard doesn't exist yet)
    const existingRaw = existsSync(file)
      ? readPeerFile(file)
      : readPeerFile(legacyPeerCacheFile(opts.cacheDir)).filter((p) => leagueShardSlug(p.league) === shardKey);

    // Prune expired peers on upsert
    const freshExisting = existingRaw.filter((p) => isFresh(p, now));
    const byId = new Map<string, CachedPeer>(freshExisting.map((p) => [p.id, p]));

    for (const raw of items) {
      const name = raw.name.trim();
      const id = raw.id ?? peerCacheId(name, raw.league);
      const prev = byId.get(id);
      const next: CachedPeer = {
        ...raw,
        id,
        name,
        level: Number.isFinite(raw.level) ? raw.level : (prev?.level ?? 1),
        cachedAt: raw.cachedAt ?? now.toISOString(),
        ttl_hours: raw.ttl_hours ?? prev?.ttl_hours ?? DEFAULT_PEER_TTL_HOURS,
      };

      if (prev) {
        const prevRich = peerRichness(prev);
        const nextRich = peerRichness(next);
        const merged: CachedPeer =
          prevRich > nextRich
            ? {
                ...prev,
                level: Math.max(prev.level, next.level),
                skill: next.skill ?? prev.skill,
                league: next.league ?? prev.league,
                className: next.className ?? prev.className,
                ascendancy: next.ascendancy?.length ? next.ascendancy : prev.ascendancy,
                cachedAt: next.cachedAt,
              }
            : next;
        byId.set(id, merged);
        touched.push(merged);
        updated++;
      } else {
        byId.set(id, next);
        touched.push(next);
        added++;
      }
    }

    // Enforce per-league LRU cap (most recently cached first, then richest)
    const allInShard = [...byId.values()];
    allInShard.sort((a, b) => {
      const timeDiff = new Date(b.cachedAt).getTime() - new Date(a.cachedAt).getTime();
      if (timeDiff !== 0 && Number.isFinite(timeDiff)) return timeDiff;
      return peerRichness(b) - peerRichness(a);
    });
    const capped = allInShard.slice(0, maxPerLeague);

    writeJsonAtomic(file, {
      schemaVersion: 2,
      ...(shardLeague ? { league: shardLeague } : {}),
      updatedAt: now.toISOString(),
      peers: capped,
    });
    writtenPaths.push(file);
  }

  prunePeerCacheDir(dir, now.getTime());

  const total = readPeerCache({ cacheDir: opts.cacheDir, now, includeStale: false }).length;
  const path = writtenPaths.length === 1 ? writtenPaths[0]! : dir;
  return { added, updated, total, path, peers: touched };
}

export function queryCachedPeers(filter: PeerCacheQuery = {}): CachedPeer[] {
  const all = readPeerCache({
    cacheDir: filter.cacheDir,
    league: filter.league,
    now: filter.now,
    includeStale: filter.includeStale,
  });

  const wantLeague = filter.league?.trim() ? normalizeLeagueKey(filter.league) : "";
  const wantClass = filter.class?.trim().toLowerCase() ?? "";
  const wantAsc = filter.ascendancy?.trim().toLowerCase() ?? "";
  const wantSkill = filter.skill?.trim().toLowerCase() ?? "";
  const excluded = (filter.excluded_items ?? []).map((x) => x.trim().toLowerCase()).filter(Boolean);

  return all
    .filter((p) => {
      // Fix cross-league leak: when a specific league is requested, peers with missing league MUST NOT match.
      if (wantLeague && (!p.league || normalizeLeagueKey(p.league) !== wantLeague)) return false;
      if (wantAsc) {
        const ascText = `${p.className ?? ""} ${(p.ascendancy ?? []).join(" ")}`.toLowerCase();
        if (!ascText.includes(wantAsc)) return false;
      } else if (wantClass) {
        const clsText = `${p.className ?? ""} ${(p.ascendancy ?? []).join(" ")}`.toLowerCase();
        if (!clsText.includes(wantClass)) return false;
      }
      if (wantSkill) {
        const skillNames = [p.skill ?? "", ...(p.skills ?? []).map((s) => s.name)].join(" ").toLowerCase();
        if (!skillNames.includes(wantSkill)) return false;
      }
      if (filter.level_min != null && p.level < filter.level_min) return false;
      if (filter.level_max != null && p.level > filter.level_max) return false;
      if (excluded.length) {
        const itemText = [
          ...Object.values(p.slots ?? {}).flatMap((s) => [s.name ?? "", s.base_type ?? "", ...(s.runes ?? [])]),
          ...(p.jewels ?? []).flatMap((j) => [j.name ?? "", j.base_type ?? ""]),
        ]
          .join(" ")
          .toLowerCase();
        if (excluded.some((ex) => itemText.includes(ex))) return false;
      }
      return true;
    })
    .sort((a, b) => {
      const richDiff = peerRichness(b) - peerRichness(a);
      if (richDiff !== 0) return richDiff;
      return b.level - a.level;
    });
}

type J = Record<string, unknown>;
const asObj = (v: unknown): J | undefined => (v && typeof v === "object" && !Array.isArray(v) ? (v as J) : undefined);
const asArr = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
const asStr = (v: unknown): string | undefined => (typeof v === "string" ? v : undefined);
const asNum = (v: unknown): number | undefined => (typeof v === "number" && Number.isFinite(v) ? v : undefined);

const SLOT_KEY_MAP: Record<string, string> = {
  weapon: "weapon1",
  weapon1: "weapon1",
  offhand: "weapon2",
  offhand1: "weapon2",
  weapon2: "weapon1_swap",
  offhand2: "weapon2_swap",
  weapon1swap: "weapon1_swap",
  weapon2swap: "weapon2_swap",
  helm: "helmet",
  helmet: "helmet",
  bodyarmour: "body_armour",
  body: "body_armour",
  gloves: "gloves",
  boots: "boots",
  amulet: "amulet",
  ring: "ring1",
  ring1: "ring1",
  ring2: "ring2",
  belt: "belt",
};

const FRAME_TYPE_RARITY: Record<number, string> = {
  0: "Normal",
  1: "Magic",
  2: "Rare",
  3: "Unique",
};

type NumericSlotKey =
  | "armour"
  | "evasion"
  | "es"
  | "life"
  | "ms"
  | "spirit"
  | "block"
  | "weapon_dps"
  | "pdps"
  | "edps"
  | "iir"
  | "fire_res"
  | "cold_res"
  | "light_res"
  | "chaos_res";

function addNum(target: SnapshotSlotItem, key: NumericSlotKey, delta: number) {
  if (!Number.isFinite(delta) || delta === 0) return;
  target[key] = (target[key] ?? 0) + delta;
}

const round1 = (n: number): number => Math.round(n * 10) / 10;

function parseDamageRangesAvg(values: unknown[]): number {
  let totalAvg = 0;
  for (const v of values) {
    const raw = String(asArr(v)[0] ?? "").trim();
    const m = raw.match(/(\d+(?:\.\d+)?)\s*[-–]\s*(\d+(?:\.\d+)?)/);
    if (m) {
      const lo = Number(m[1]);
      const hi = Number(m[2]);
      if (Number.isFinite(lo) && Number.isFinite(hi)) totalAvg += (lo + hi) / 2;
    }
  }
  return totalAvg;
}

function normalizeRarity(raw: unknown, frameType?: number): string | undefined {
  const s = asStr(raw)?.trim();
  if (s) {
    const low = s.toLowerCase();
    if (low === "unique") return "Unique";
    if (low === "rare") return "Rare";
    if (low === "magic") return "Magic";
    if (low === "normal") return "Normal";
    return s;
  }
  if (typeof frameType === "number" && FRAME_TYPE_RARITY[frameType]) {
    return FRAME_TYPE_RARITY[frameType];
  }
  return undefined;
}

function parseSlotItemFromMods(
  baseType: string | undefined,
  modLines: string[],
  runes: string[],
  props?: Array<{ name?: string; values?: unknown[] }>,
  meta?: { name?: string; rarity?: string; corrupted?: boolean },
): SnapshotSlotItem {
  const cleanName = meta?.name?.trim();
  const cleanBase = baseType?.trim();
  const out: SnapshotSlotItem = {
    ...(cleanName && cleanName !== cleanBase ? { name: cleanName } : {}),
    ...(cleanBase ? { base_type: cleanBase } : {}),
    ...(meta?.rarity ? { rarity: meta.rarity } : {}),
    ...(meta?.corrupted ? { corrupted: true } : {}),
    ...(runes.length ? { runes } : {}),
  };

  let physAvg = 0;
  let eleAvg = 0;
  let chaosAvg = 0;
  let aps = 0;

  for (const p of props ?? []) {
    const pname = (p.name ?? "").toLowerCase();
    const vals = p.values ?? [];
    const rawVal = String(asArr(vals[0])[0] ?? "");
    const n = Number(rawVal.replace(/[^\d.-]/g, ""));
    if (pname.includes("physical damage")) {
      physAvg += parseDamageRangesAvg(vals);
      continue;
    }
    if (pname.includes("elemental damage")) {
      eleAvg += parseDamageRangesAvg(vals);
      continue;
    }
    if (pname.includes("chaos damage")) {
      chaosAvg += parseDamageRangesAvg(vals);
      continue;
    }
    if (pname.includes("attacks per second") && Number.isFinite(n) && n > 0) {
      aps = n;
      continue;
    }
    if (!Number.isFinite(n) || n <= 0) continue;
    if (pname.includes("armour")) out.armour = n;
    else if (pname.includes("evasion")) out.evasion = n;
    else if (pname.includes("energy shield")) out.es = n;
    else if (pname === "spirit" || pname.includes("spirit")) out.spirit = n;
    else if (pname.includes("block")) out.block = n;
  }

  if (aps > 0 && (physAvg > 0 || eleAvg > 0 || chaosAvg > 0)) {
    if (physAvg > 0) out.pdps = round1(physAvg * aps);
    if (eleAvg > 0) out.edps = round1(eleAvg * aps);
    out.weapon_dps = round1((physAvg + eleAvg + chaosAvg) * aps);
  }

  const keptMods: string[] = [];
  for (const raw of modLines) {
    const line = raw.trim();
    if (!line) continue;
    keptMods.push(line);

    const anoint = line.match(/^Allocates\s+(.+?)\.?$/i);
    if (anoint && !out.anoint) {
      out.anoint = anoint[1]!.trim();
      continue;
    }

    const life = line.match(/^\+?(\d+)\s+to\s+maximum\s+Life$/i);
    if (life) addNum(out, "life", Number(life[1]));
    const ms = line.match(/^(\d+)%\s+increased\s+Movement\s+Speed$/i);
    if (ms) addNum(out, "ms", Number(ms[1]));
    const iir = line.match(/^(\d+)%\s+increased\s+Rarity\s+of\s+Items\s+found$/i);
    if (iir) addNum(out, "iir", Number(iir[1]));
    if (out.spirit == null) {
      const sp = line.match(/^\+?(\d+)\s+to\s+Spirit$/i);
      if (sp) addNum(out, "spirit", Number(sp[1]));
    }
    if (out.armour == null) {
      const ar = line.match(/^\+?(\d+)\s+to\s+Armour$/i);
      if (ar) addNum(out, "armour", Number(ar[1]));
    }
    if (out.block == null) {
      const blk = line.match(/^\+?(\d+)%\s+Chance\s+to\s+Block$/i);
      if (blk) addNum(out, "block", Number(blk[1]));
    }
    if (out.es == null) {
      const es = line.match(/^\+?(\d+)\s+to\s+maximum\s+Energy\s+Shield$/i);
      if (es) addNum(out, "es", Number(es[1]));
    }
    if (out.evasion == null) {
      const ev = line.match(/^\+?(\d+)\s+to\s+Evasion\s+Rating$/i);
      if (ev) addNum(out, "evasion", Number(ev[1]));
    }
    const allEle = line.match(/^\+?(\d+)%\s+to\s+all\s+Elemental\s+Resistances$/i);
    if (allEle) {
      const v = Number(allEle[1]);
      addNum(out, "fire_res", v);
      addNum(out, "cold_res", v);
      addNum(out, "light_res", v);
      continue;
    }
    const twoRes = line.match(
      /^\+?(\d+)%\s+to\s+(Fire|Cold|Lightning|Chaos)\s+and\s+(Fire|Cold|Lightning|Chaos)\s+Resistances$/i,
    );
    if (twoRes) {
      const v = Number(twoRes[1]);
      for (const r of [twoRes[2]!.toLowerCase(), twoRes[3]!.toLowerCase()]) {
        if (r === "fire") addNum(out, "fire_res", v);
        else if (r === "cold") addNum(out, "cold_res", v);
        else if (r === "lightning") addNum(out, "light_res", v);
        else if (r === "chaos") addNum(out, "chaos_res", v);
      }
      continue;
    }
    const singleRes = line.match(/^\+?(\d+)%\s+to\s+(Fire|Cold|Lightning|Chaos)\s+Resistance$/i);
    if (singleRes) {
      const v = Number(singleRes[1]);
      const r = singleRes[2]!.toLowerCase();
      if (r === "fire") addNum(out, "fire_res", v);
      else if (r === "cold") addNum(out, "cold_res", v);
      else if (r === "lightning") addNum(out, "light_res", v);
      else if (r === "chaos") addNum(out, "chaos_res", v);
    }
  }

  if (keptMods.length) out.mods = keptMods;
  return out;
}

export function resolvePassivesFromTree(
  nodeIds: readonly number[],
  weaponSets?: { ws1?: number[]; ws2?: number[]; ws3?: number[] },
): PeerPassives | undefined {
  const uniqueIds = [...new Set(nodeIds.filter((n) => typeof n === "number" && Number.isFinite(n) && n > 0))];
  const ws1 = weaponSets?.ws1?.length ? [...new Set(weaponSets.ws1)] : undefined;
  const ws2 = weaponSets?.ws2?.length ? [...new Set(weaponSets.ws2)] : undefined;
  const ws3 = weaponSets?.ws3?.length ? [...new Set(weaponSets.ws3)] : undefined;
  if (!uniqueIds.length && !ws1?.length && !ws2?.length && !ws3?.length) return undefined;

  const keystones: string[] = [];
  const notables: string[] = [];
  try {
    const pack = resolveTreePack();
    const seenKs = new Set<string>();
    const seenNot = new Set<string>();
    for (const id of uniqueIds) {
      const node = pack.raw.nodes[String(id)];
      if (!node?.n) continue;
      if (node.k === "keystone" && !seenKs.has(node.n)) {
        seenKs.add(node.n);
        keystones.push(node.n);
      } else if ((node.k === "notable" || node.k === "ascendancy") && !seenNot.has(node.n)) {
        seenNot.add(node.n);
        notables.push(node.n);
      }
    }
  } catch {
    // Tree pack unavailable; keep raw nodeIds only.
  }

  return {
    nodeIds: uniqueIds,
    ...(keystones.length ? { keystones } : {}),
    ...(notables.length ? { notables } : {}),
    ...(ws1 ? { weaponSet1NodeIds: ws1 } : {}),
    ...(ws2 ? { weaponSet2NodeIds: ws2 } : {}),
    ...(ws3 ? { weaponSet3NodeIds: ws3 } : {}),
  };
}

function extractItemModLines(item: J): string[] {
  return [
    ...asArr(item.implicitMods),
    ...asArr(item.explicitMods),
    ...asArr(item.fracturedMods),
    ...asArr(item.desecratedMods),
    ...asArr(item.craftedMods),
    ...asArr(item.enchantMods),
    ...asArr(item.runeMods),
  ].filter((m): m is string => typeof m === "string" && m.trim().length > 0);
}

function extractGemLevelQuality(g: J): { level?: number; quality?: number } {
  let level = asNum(g.level);
  let quality = asNum(g.quality);
  for (const p of asArr(g.properties).map(asObj)) {
    if (!p) continue;
    const pname = (asStr(p.name) ?? "").toLowerCase();
    const raw = String(asArr(asArr(p.values)[0])[0] ?? "");
    const n = Number(raw.replace(/[^\d.]/g, ""));
    if (!Number.isFinite(n)) continue;
    if (pname === "level" && level === undefined) level = n;
    if (pname === "quality" && quality === undefined) quality = n;
  }
  return { ...(level !== undefined ? { level } : {}), ...(quality !== undefined ? { quality } : {}) };
}

export function ninjaJsonToPeer(
  json: unknown,
  opts: { league?: string; sourceRef?: string; now?: Date } = {},
): CachedPeer {
  const root = asObj(json) ?? {};
  const c = asObj(root.character) ?? root;
  const name = asStr(c.name)?.trim() || asStr(c.account)?.trim() || "Unknown";
  const level = asNum(c.level) ?? 1;
  const cls = asStr(c.class) ?? asStr(c.className);
  const asc = asStr(c.ascendancyClass) ?? asStr(c.ascendancy);
  const league = asStr(c.league) ?? asStr(root.league) ?? opts.league;

  const eq = [...asArr(c.equipment), ...asArr(c.items)]
    .map(asObj)
    .filter((x): x is J => Boolean(x));

  const slots: Record<string, SnapshotSlotItem> = {};
  const jewels: PeerJewel[] = [];
  const skills: PeerSkill[] = [];
  let detectedSkill: string | undefined = asStr(c.mainSkill);

  for (const entry of eq) {
    const rawSlot = (asStr(entry.inventoryId) ?? asStr(entry.slot) ?? "").toLowerCase().replace(/[^a-z0-9]/g, "");
    const item = asObj(entry.itemData) ?? entry;

    const socketed = asArr(item.socketedItems).map(asObj).filter((g): g is J => Boolean(g));
    const socketedAugments = socketed.filter(isSocketableAugment);
    const socketedGems = socketed.filter(isSkillGem);

    // Extract active + support gems (NEVER runes/soul cores!)
    if (socketedGems.length > 0) {
      const actives = socketedGems.filter((g) => g.support !== true);
      const supports = socketedGems
        .filter((g) => g.support === true)
        .map((g) => asStr(g.typeLine) ?? asStr(g.baseType) ?? asStr(g.name) ?? "")
        .filter(Boolean);
      for (const ag of actives) {
        const gName = asStr(ag.typeLine) ?? asStr(ag.baseType) ?? asStr(ag.name);
        if (!gName) continue;
        if (!detectedSkill) detectedSkill = gName;
        const lq = extractGemLevelQuality(ag);
        skills.push({
          name: gName,
          ...lq,
          ...(supports.length ? { supports } : {}),
          ...(detectedSkill === gName && skills.length === 0 ? { main: true } : {}),
        });
      }
    }

    // Jewel entries inside equipment/items
    if (rawSlot === "passivejewels" || rawSlot.startsWith("jewel")) {
      const jName = asStr(item.name)?.trim();
      const jBase = asStr(item.baseType)?.trim() ?? asStr(item.typeLine)?.trim();
      const jRarity = normalizeRarity(item.rarity, asNum(item.frameType));
      const jMods = extractItemModLines(item);
      const nodeId = asNum(entry.nodeId) ?? asNum(entry.socketNodeId);
      jewels.push({
        ...(nodeId ? { nodeId } : {}),
        ...(jName && jName !== jBase ? { name: jName } : {}),
        ...(jBase ? { base_type: jBase } : {}),
        ...(jRarity ? { rarity: jRarity } : {}),
        ...(item.corrupted === true ? { corrupted: true } : {}),
        ...(jMods.length ? { mods: jMods } : {}),
      });
      continue;
    }

    const slotKey = SLOT_KEY_MAP[rawSlot];
    if (!slotKey) continue;

    const baseType = asStr(item.baseType)?.trim() || asStr(item.typeLine)?.trim() || asStr(item.name)?.trim();
    const itemName = asStr(item.name)?.trim();
    const rarity = normalizeRarity(item.rarity, asNum(item.frameType));
    const corrupted = item.corrupted === true || item.doubleCorrupted === true;

    const runeNames = socketedAugments
      .map((r) => asStr(r.typeLine) ?? asStr(r.baseType) ?? asStr(r.name) ?? "")
      .filter(Boolean);
    const runeModLines = asArr(item.runeMods).filter((r): r is string => typeof r === "string");
    const socketedAugmentMods = socketedAugments.flatMap((r) => extractItemModLines(r));
    const runes = runeNames.length ? [...new Set(runeNames)] : runeModLines;

    const modLines = [
      ...asArr(item.implicitMods),
      ...asArr(item.explicitMods),
      ...asArr(item.fracturedMods),
      ...asArr(item.desecratedMods),
      ...asArr(item.craftedMods),
      ...asArr(item.enchantMods),
      ...runeModLines,
      ...socketedAugmentMods.filter((m) => !runeModLines.includes(m)),
    ].filter((m): m is string => typeof m === "string");

    const props = asArr(item.properties)
      .map(asObj)
      .map((p) => ({ name: asStr(p?.name), values: asArr(p?.values) }));

    slots[slotKey] = parseSlotItemFromMods(baseType, modLines, runes, props, {
      name: itemName,
      rarity,
      corrupted,
    });
  }

  // Standalone c.jewels[]
  for (const j of asArr(c.jewels).map(asObj).filter((x): x is J => Boolean(x))) {
    const item = asObj(j.itemData) ?? asObj(j.item) ?? j;
    const jName = asStr(item.name)?.trim();
    const jBase = asStr(item.baseType)?.trim() ?? asStr(item.typeLine)?.trim();
    const jRarity = normalizeRarity(item.rarity, asNum(item.frameType));
    const jMods = extractItemModLines(item);
    const nodeId = asNum(j.nodeId) ?? asNum(j.socketNodeId);
    jewels.push({
      ...(nodeId ? { nodeId } : {}),
      ...(jName && jName !== jBase ? { name: jName } : {}),
      ...(jBase ? { base_type: jBase } : {}),
      ...(jRarity ? { rarity: jRarity } : {}),
      ...(item.corrupted === true ? { corrupted: true } : {}),
      ...(jMods.length ? { mods: jMods } : {}),
    });
  }

  // Flat c.skills[]
  for (const s of asArr(c.skills).map(asObj).filter((x): x is J => Boolean(x))) {
    const sName = asStr(s.name) ?? asStr(s.typeLine);
    if (!sName) continue;
    if (!detectedSkill) detectedSkill = sName;
    const supports = asArr(s.supports)
      .map((x) => (typeof x === "string" ? x : asStr(asObj(x)?.name) ?? asStr(asObj(x)?.typeLine) ?? ""))
      .filter(Boolean);
    const lq = extractGemLevelQuality(s);
    if (!skills.some((sk) => sk.name === sName)) {
      skills.push({
        name: sName,
        ...lq,
        ...(supports.length ? { supports } : {}),
        ...(sName === detectedSkill ? { main: true } : {}),
      });
    }
  }

  // Passives + tree keystone/notable resolution
  const rawPassives = asObj(c.passives);
  const wsObj = asObj(rawPassives?.weapon_set_hashes) ?? asObj(rawPassives?.weaponSetHashes);
  const nodeIds = [...asArr(rawPassives?.hashes), ...asArr(c.passiveSelection), ...asArr(c.hashes)].filter(
    (n): n is number => typeof n === "number" && Number.isFinite(n) && n > 0,
  );
  const extractWs = (...sources: unknown[]) =>
    sources.flatMap((src) => asArr(src).filter((n): n is number => typeof n === "number" && Number.isFinite(n) && n > 0));
  const passives = resolvePassivesFromTree(nodeIds, {
    ws1: extractWs(rawPassives?.weaponSet1, rawPassives?.weaponSet1Hashes, rawPassives?.weaponSet1NodeIds, c.weaponSet1NodeIds, wsObj?.["1"]),
    ws2: extractWs(rawPassives?.weaponSet2, rawPassives?.weaponSet2Hashes, rawPassives?.weaponSet2NodeIds, c.weaponSet2NodeIds, wsObj?.["2"]),
    ws3: extractWs(rawPassives?.weaponSet3, rawPassives?.weaponSet3Hashes, rawPassives?.weaponSet3NodeIds, c.weaponSet3NodeIds, wsObj?.["3"]),
  });

  // Stats
  const rawStats = asObj(c.stats);
  const stats: SnapshotPeerStats = {};
  if (rawStats) {
    for (const [k, v] of Object.entries(rawStats)) {
      if (typeof v === "number" && Number.isFinite(v)) stats[k] = v;
      else if (k === "dps_source" && typeof v === "string") stats.dps_source = v;
    }
  }
  const ehp = asNum(c.ehp) ?? asNum(rawStats?.ehp) ?? asNum(rawStats?.TotalEHP);
  const spirit = asNum(c.spirit) ?? asNum(rawStats?.spirit) ?? asNum(rawStats?.Spirit);
  const slotIir = Object.values(slots).reduce((acc, s) => acc + (s.iir ?? 0), 0);
  const itemRarity =
    asNum(c.itemRarity) ?? asNum(rawStats?.item_rarity) ?? asNum(rawStats?.ItemRarity) ?? asNum(rawStats?.iir) ?? (slotIir > 0 ? slotIir : undefined);
  if (ehp !== undefined) stats.ehp = ehp;
  if (spirit !== undefined) stats.spirit = spirit;
  if (itemRarity !== undefined) stats.item_rarity = itemRarity;

  const dps = asNum(c.dps) ?? asNum(rawStats?.CombinedDPS) ?? asNum(rawStats?.FullDPS) ?? asNum(rawStats?.TotalDPS) ?? asNum(rawStats?.dps);
  if (dps !== undefined && !stats.dps_source) {
    stats.dps_source =
      asNum(rawStats?.CombinedDPS) !== undefined
        ? "CombinedDPS"
        : asNum(rawStats?.FullDPS) !== undefined
          ? "FullDPS"
          : asNum(rawStats?.TotalDPS) !== undefined
            ? "TotalDPS"
            : "poe.ninja";
  }

  const now = opts.now ?? new Date();

  return {
    id: peerCacheId(name, league),
    name,
    level,
    ...(dps !== undefined ? { dps } : {}),
    ...(league ? { league } : {}),
    ...(cls ? { className: cls } : {}),
    ...(asc || cls ? { ascendancy: [asc ?? cls!] } : {}),
    ...(detectedSkill ? { skill: detectedSkill } : {}),
    ...(Object.keys(slots).length ? { slots } : {}),
    ...(jewels.length ? { jewels } : {}),
    ...(skills.length ? { skills } : {}),
    ...(passives ? { passives } : {}),
    ...(Object.keys(stats).length ? { stats } : {}),
    source: "poe.ninja-json",
    ...(opts.sourceRef ? { sourceRef: opts.sourceRef } : {}),
    cachedAt: now.toISOString(),
    ttl_hours: DEFAULT_PEER_TTL_HOURS,
  };
}

export function ninjaJsonToPeers(
  input: unknown,
  opts: { league?: string; sourceRef?: string; now?: Date } = {},
): CachedPeer[] {
  const parsed = typeof input === "string" ? (JSON.parse(input) as unknown) : input;
  if (Array.isArray(parsed)) {
    return parsed.map((entry) => ninjaJsonToPeer(entry, opts));
  }
  const obj = asObj(parsed);
  if (obj && Array.isArray(obj.characters)) {
    const league = asStr(obj.league) ?? opts.league;
    return obj.characters.map((entry) => ninjaJsonToPeer(entry, { ...opts, league }));
  }
  return [ninjaJsonToPeer(parsed, opts)];
}

export function characterToPeer(
  char: Character,
  opts: { name?: string; league?: string; sourceRef?: string; now?: Date } = {},
): CachedPeer {
  const name = opts.name?.trim() || char.source.ref || `${char.ascendancy || char.className}-lv${char.level}`;
  const slots: Record<string, SnapshotSlotItem> = {};
  const jewels: PeerJewel[] = [];

  for (const item of char.items) {
    const normSlot = item.slot.toLowerCase().replace(/[^a-z0-9]/g, "");
    const modLines = [
      ...item.mods.implicit,
      ...item.mods.explicit,
      ...item.mods.fractured,
      ...item.mods.desecrated,
      ...item.mods.crafted,
      ...item.mods.enchant,
      ...item.mods.rune,
    ];
    if (normSlot.startsWith("jewel")) {
      jewels.push({
        ...(item.name && item.name !== item.base ? { name: item.name } : {}),
        ...(item.base ? { base_type: item.base } : {}),
        ...(item.rarity ? { rarity: normalizeRarity(item.rarity) } : {}),
        ...(item.corrupted ? { corrupted: true } : {}),
        ...(modLines.length ? { mods: modLines } : {}),
      });
      continue;
    }
    const key = SLOT_KEY_MAP[normSlot];
    if (!key) continue;
    slots[key] = parseSlotItemFromMods(item.base || item.name, modLines, item.runes, undefined, {
      name: item.name,
      rarity: normalizeRarity(item.rarity),
      corrupted: item.corrupted,
    });
  }

  for (const j of char.jewels ?? []) {
    const modLines = [
      ...j.item.mods.implicit,
      ...j.item.mods.explicit,
      ...j.item.mods.fractured,
      ...j.item.mods.desecrated,
      ...j.item.mods.crafted,
      ...j.item.mods.enchant,
    ];
    jewels.push({
      ...(j.nodeId > 0 ? { nodeId: j.nodeId } : {}),
      ...(j.item.name && j.item.name !== j.item.base ? { name: j.item.name } : {}),
      ...(j.item.base ? { base_type: j.item.base } : {}),
      ...(j.item.rarity ? { rarity: normalizeRarity(j.item.rarity) } : {}),
      ...(j.item.corrupted ? { corrupted: true } : {}),
      ...(modLines.length ? { mods: modLines } : {}),
    });
  }

  const skills: PeerSkill[] = [];
  for (const sg of char.skills ?? []) {
    if (!sg.enabled) continue;
    const active = sg.gems.find((g) => g.enabled && !g.support);
    if (!active) continue;
    const supports = sg.gems.filter((g) => g.enabled && g.support).map((g) => g.name);
    skills.push({
      name: active.name,
      level: active.level,
      quality: active.quality,
      ...(supports.length ? { supports } : {}),
      ...(sg.main ? { main: true } : {}),
    });
  }

  const passives = resolvePassivesFromTree(char.passives.nodeIds, {
    ws1: char.passives.weaponSet1NodeIds,
    ws2: char.passives.weaponSet2NodeIds,
  });

  const stats: SnapshotPeerStats = {};
  const numericStats: Record<string, number> = {};
  if (char.computed?.stats) {
    for (const [k, v] of Object.entries(char.computed.stats)) {
      if (typeof v === "number" && Number.isFinite(v)) {
        stats[k] = v;
        numericStats[k] = v;
      }
    }
  }
  if (typeof numericStats.TotalEHP === "number") stats.ehp = numericStats.TotalEHP;
  if (typeof numericStats.Spirit === "number") stats.spirit = numericStats.Spirit;
  const slotIir = Object.values(slots).reduce((acc, s) => acc + (s.iir ?? 0), 0);
  if (slotIir > 0) stats.item_rarity = slotIir;

  const dpsBreakdown = extractBuildDps(numericStats);
  const dps = dpsBreakdown.source_stat !== "none" ? dpsBreakdown.primary_dps : undefined;
  if (dps !== undefined) {
    stats.dps_source = `${char.computed?.source ?? "pob"}:${dpsBreakdown.source_stat}`;
  }

  const now = opts.now ?? new Date();

  return {
    id: peerCacheId(name, opts.league),
    name,
    level: char.level,
    ...(dps !== undefined ? { dps } : {}),
    ...(opts.league ? { league: opts.league } : {}),
    className: char.className,
    ascendancy: [char.ascendancy || char.className],
    ...(char.mainSkill ? { skill: char.mainSkill } : {}),
    ...(Object.keys(slots).length ? { slots } : {}),
    ...(jewels.length ? { jewels } : {}),
    ...(skills.length ? { skills } : {}),
    ...(passives ? { passives } : {}),
    ...(Object.keys(stats).length ? { stats } : {}),
    source: char.source.kind === "poe.ninja-json" ? "poe.ninja-json" : "pob",
    ...(opts.sourceRef ?? char.source.ref ? { sourceRef: opts.sourceRef ?? char.source.ref } : {}),
    cachedAt: now.toISOString(),
    ttl_hours: DEFAULT_PEER_TTL_HOURS,
  };
}

export function topBuildToPeer(
  b: MetaTopBuildEntry,
  opts: {
    league?: string;
    buildsSource?: "poe.ninja" | "poe.ninja_last_good_cache" | "cached_peers_fallback" | "bundled_builds_1_0_fallback";
    now?: Date;
  } = {},
): CachedPeer {
  const now = opts.now ?? new Date();
  const source: PeerSource =
    opts.buildsSource === "poe.ninja_last_good_cache"
      ? "poe.ninja-last-good"
      : opts.buildsSource === "poe.ninja" || b.source === "poe.ninja"
      ? "poe.ninja-live"
      : b.source === "poe.ninja-json"
        ? "poe.ninja-json"
        : b.source === "pob"
          ? "pob"
          : "bundled_builds_1_0_fallback";
  return {
    id: peerCacheId(b.title, opts.league),
    name: b.title,
    level: b.level ?? 90,
    ...(opts.league ? { league: opts.league } : {}),
    ...(b.className ? { className: b.className } : {}),
    ...(b.ascendancy || b.className ? { ascendancy: [b.ascendancy ?? b.className!] } : {}),
    ...(b.mainSkill ? { skill: b.mainSkill } : {}),
    source,
    ...(b.url || b.pobUrl ? { sourceRef: b.url ?? b.pobUrl } : {}),
    cachedAt: now.toISOString(),
    ttl_hours: DEFAULT_PEER_TTL_HOURS,
  };
}

export function indexedBuildToPeer(
  b: IndexedBuildEntry,
  opts: { league?: string; now?: Date } = {},
): CachedPeer {
  const now = opts.now ?? new Date();
  const slots: Record<string, SnapshotSlotItem> = {};
  const lastStage = b.stages?.[b.stages.length - 1];
  for (const g of lastStage?.gear ?? []) {
    const key = SLOT_KEY_MAP[g.slot.toLowerCase().replace(/[^a-z0-9]/g, "")];
    if (key && g.item) slots[key] = { base_type: g.item };
  }
  return {
    id: peerCacheId(b.title, opts.league),
    name: b.title,
    level: lastStage?.maxLevel ?? 90,
    ...(opts.league ? { league: opts.league } : {}),
    ...(b.className ? { className: b.className } : {}),
    ...(b.ascendancy || b.className ? { ascendancy: [b.ascendancy ?? b.className!] } : {}),
    ...(b.mainSkill ? { skill: b.mainSkill } : {}),
    ...(Object.keys(slots).length ? { slots } : {}),
    source: "bundled_builds_1_0_fallback",
    ...(b.url || b.pobUrl ? { sourceRef: b.url ?? b.pobUrl ?? undefined } : {}),
    cachedAt: now.toISOString(),
    ttl_hours: DEFAULT_PEER_TTL_HOURS,
  };
}

export function ingestPeersToCache(
  input: unknown,
  opts: { cacheDir?: string; league?: string; sourceRef?: string; now?: Date } = {},
) {
  const parsed = typeof input === "string" ? (JSON.parse(input) as unknown) : input;
  let peers: UpsertPeerInput[];

  if (asObj(parsed)?.schema === 1 && Array.isArray(asObj(parsed)?.items)) {
    peers = [characterToPeer(parsed as Character, opts)];
  } else if (
    Array.isArray(parsed) &&
    parsed.every((p) => asObj(p) && typeof asObj(p)!.level === "number" && !asObj(p)!.equipment && !asObj(p)!.items)
  ) {
    peers = (parsed as SnapshotPeer[]).map((p) => ({
      ...p,
      ...(opts.league ? { league: opts.league } : {}),
      source: "manual" as const,
      ...(opts.sourceRef ? { sourceRef: opts.sourceRef } : {}),
    }));
  } else {
    peers = ninjaJsonToPeers(parsed, opts);
  }

  const res = upsertCachedPeers(peers, { cacheDir: opts.cacheDir, now: opts.now });
  return {
    ingested: peers.length,
    ...res,
  };
}
