import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import type { Character, CharacterItem } from "../character/model.js";
import type { IndexedBuildEntry } from "../data/builds.js";
import { normalizeLeagueKey } from "../trade/url.js";
import type { MetaTopBuildEntry } from "./fetchers.js";
import type { SnapshotPeer, SnapshotSlotItem } from "./snapshot.js";

export type PeerSource =
  | "poe.ninja-json"
  | "poe.ninja-live"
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

export function peerCacheDir(cacheDir?: string): string {
  return join(cacheDir ?? process.env.EXILE_MCP_CACHE_DIR ?? join(homedir(), ".exile-mcp", "cache"), "meta-peers");
}

function peerCacheFile(cacheDir?: string): string {
  return join(peerCacheDir(cacheDir), "peers.json");
}

const slug = (s: string): string =>
  s
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");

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
  return slotCount * 10 + statCount * 3 + (typeof p.dps === "number" ? 5 : 0);
}

export function readPeerCache(opts: { cacheDir?: string; now?: Date; includeStale?: boolean } = {}): CachedPeer[] {
  const file = peerCacheFile(opts.cacheDir);
  if (!existsSync(file)) return [];
  try {
    const raw = JSON.parse(readFileSync(file, "utf8")) as { peers?: CachedPeer[] } | CachedPeer[];
    const list = Array.isArray(raw) ? raw : Array.isArray(raw?.peers) ? raw.peers : [];
    const now = opts.now ?? new Date();
    return opts.includeStale ? list : list.filter((p) => isFresh(p, now));
  } catch {
    return [];
  }
}

export type UpsertPeerInput = Omit<CachedPeer, "id" | "cachedAt" | "ttl_hours"> &
  Partial<Pick<CachedPeer, "id" | "cachedAt" | "ttl_hours">>;

export function upsertCachedPeers(
  incoming: readonly UpsertPeerInput[],
  opts: { cacheDir?: string; now?: Date } = {},
): { added: number; updated: number; total: number; path: string; peers: CachedPeer[] } {
  const now = opts.now ?? new Date();
  const dir = peerCacheDir(opts.cacheDir);
  const file = peerCacheFile(opts.cacheDir);
  const existing = readPeerCache({ cacheDir: opts.cacheDir, now, includeStale: true });
  const byId = new Map<string, CachedPeer>(existing.map((p) => [p.id, p]));

  let added = 0;
  let updated = 0;
  const touched: CachedPeer[] = [];

  for (const raw of incoming) {
    const name = raw.name?.trim();
    if (!name) continue;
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
      // Preserve richer gear/stats if a summary-only row updates a detailed character entry.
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

  const all = [...byId.values()];
  mkdirSync(dir, { recursive: true });
  writeFileSync(file, JSON.stringify({ schemaVersion: 1, updatedAt: now.toISOString(), peers: all }, null, 2), "utf8");
  return { added, updated, total: all.length, path: file, peers: touched };
}

export function queryCachedPeers(filter: PeerCacheQuery = {}): CachedPeer[] {
  const all = readPeerCache({
    cacheDir: filter.cacheDir,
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
      if (wantLeague && p.league && normalizeLeagueKey(p.league) !== wantLeague) return false;
      if (wantAsc) {
        const ascText = `${p.className ?? ""} ${(p.ascendancy ?? []).join(" ")}`.toLowerCase();
        if (!ascText.includes(wantAsc)) return false;
      } else if (wantClass) {
        const clsText = `${p.className ?? ""} ${(p.ascendancy ?? []).join(" ")}`.toLowerCase();
        if (!clsText.includes(wantClass)) return false;
      }
      if (wantSkill) {
        const skillText = (p.skill ?? "").toLowerCase();
        if (!skillText.includes(wantSkill)) return false;
      }
      if (filter.level_min != null && p.level < filter.level_min) return false;
      if (filter.level_max != null && p.level > filter.level_max) return false;
      if (excluded.length) {
        const itemText = Object.values(p.slots ?? {})
          .flatMap((s) => [s.base_type ?? "", ...(s.runes ?? [])])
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

function addNum(target: SnapshotSlotItem, key: keyof Omit<SnapshotSlotItem, "base_type" | "runes">, delta: number) {
  if (!Number.isFinite(delta) || delta === 0) return;
  target[key] = (target[key] ?? 0) + delta;
}

function parseSlotItemFromMods(baseType: string | undefined, modLines: string[], runes: string[], props?: Array<{ name?: string; values?: unknown[] }>): SnapshotSlotItem {
  const out: SnapshotSlotItem = {
    ...(baseType ? { base_type: baseType } : {}),
    ...(runes.length ? { runes } : {}),
  };

  for (const p of props ?? []) {
    const pname = (p.name ?? "").toLowerCase();
    const rawVal = String(asArr(asArr(p.values)[0])[0] ?? "");
    const n = Number(rawVal.replace(/[^\d.-]/g, ""));
    if (!Number.isFinite(n) || n <= 0) continue;
    if (pname.includes("evasion")) out.evasion = n;
    else if (pname.includes("energy shield")) out.es = n;
  }

  for (const raw of modLines) {
    const line = raw.trim();
    const life = line.match(/^\+?(\d+)\s+to\s+maximum\s+Life$/i);
    if (life) addNum(out, "life", Number(life[1]));
    const ms = line.match(/^(\d+)%\s+increased\s+Movement\s+Speed$/i);
    if (ms) addNum(out, "ms", Number(ms[1]));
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
    const twoRes = line.match(/^\+?(\d+)%\s+to\s+(Fire|Cold|Lightning|Chaos)\s+and\s+(Fire|Cold|Lightning|Chaos)\s+Resistances$/i);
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

  return out;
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
  let detectedSkill: string | undefined = asStr(c.mainSkill);

  for (const entry of eq) {
    const rawSlot = (asStr(entry.inventoryId) ?? asStr(entry.slot) ?? "").toLowerCase().replace(/[^a-z0-9]/g, "");
    const slotKey = SLOT_KEY_MAP[rawSlot];
    const item = asObj(entry.itemData) ?? entry;

    const socketed = asArr(item.socketedItems).map(asObj).filter((g): g is J => Boolean(g));
    if (!detectedSkill) {
      const activeGem = socketed.find((g) => g.support !== true && (asStr(g.typeLine) ?? asStr(g.baseType)));
      if (activeGem) detectedSkill = asStr(activeGem.typeLine) ?? asStr(activeGem.baseType);
    }

    if (!slotKey) continue;
    const baseType = asStr(item.typeLine) ?? asStr(item.baseType) ?? asStr(item.name);
    const runes = asArr(item.runeMods).filter((r): r is string => typeof r === "string");
    const modLines = [
      ...asArr(item.implicitMods),
      ...asArr(item.explicitMods),
      ...asArr(item.fracturedMods),
      ...asArr(item.desecratedMods),
      ...asArr(item.craftedMods),
      ...asArr(item.enchantMods),
      ...runes,
    ].filter((m): m is string => typeof m === "string");
    const props = asArr(item.properties)
      .map(asObj)
      .map((p) => ({ name: asStr(p?.name), values: asArr(p?.values) }));

    slots[slotKey] = parseSlotItemFromMods(baseType, modLines, runes, props);
  }

  if (!detectedSkill) {
    const firstSkill = asArr(c.skills).map(asObj).find((s) => s && (asStr(s.name) ?? asStr(s.typeLine)));
    if (firstSkill) detectedSkill = asStr(firstSkill.name) ?? asStr(firstSkill.typeLine);
  }

  const rawStats = asObj(c.stats);
  const stats: Record<string, number> = {};
  if (rawStats) {
    for (const [k, v] of Object.entries(rawStats)) {
      if (typeof v === "number" && Number.isFinite(v)) stats[k] = v;
    }
  }
  const dps = asNum(c.dps) ?? asNum(rawStats?.CombinedDPS) ?? asNum(rawStats?.dps);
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
  for (const item of char.items) {
    const key = SLOT_KEY_MAP[item.slot.toLowerCase().replace(/[^a-z0-9]/g, "")];
    if (!key) continue;
    const modLines = [
      ...item.mods.implicit,
      ...item.mods.explicit,
      ...item.mods.fractured,
      ...item.mods.desecrated,
      ...item.mods.crafted,
      ...item.mods.enchant,
      ...item.mods.rune,
    ];
    slots[key] = parseSlotItemFromMods(item.base || item.name, modLines, item.runes);
  }

  const stats: Record<string, number> = {};
  if (char.computed?.stats) {
    for (const [k, v] of Object.entries(char.computed.stats)) {
      if (typeof v === "number" && Number.isFinite(v)) stats[k] = v;
    }
  }
  const dps = char.computed?.stats.CombinedDPS ?? char.computed?.stats.TotalDPS ?? char.computed?.stats.FullDPS;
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
    ...(Object.keys(stats).length ? { stats } : {}),
    source: char.source.kind === "poe.ninja-json" ? "poe.ninja-json" : "pob",
    ...(opts.sourceRef ?? char.source.ref ? { sourceRef: opts.sourceRef ?? char.source.ref } : {}),
    cachedAt: now.toISOString(),
    ttl_hours: DEFAULT_PEER_TTL_HOURS,
  };
}

export function topBuildToPeer(
  b: MetaTopBuildEntry,
  opts: { league?: string; buildsSource?: "poe.ninja" | "bundled_builds_1_0_fallback"; now?: Date } = {},
): CachedPeer {
  const now = opts.now ?? new Date();
  const source: PeerSource =
    opts.buildsSource === "poe.ninja" || b.source === "poe.ninja" ? "poe.ninja-live" : "bundled_builds_1_0_fallback";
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
  } else if (Array.isArray(parsed) && parsed.every((p) => asObj(p) && typeof asObj(p)!.level === "number" && !asObj(p)!.equipment && !asObj(p)!.items)) {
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
