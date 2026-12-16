import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { getUserDataDir } from "./pools.js";

export type IndexedBuildSource =
  | "orbweaver_curated"
  | "mobalytics"
  | "maxroll"
  | "youtube_pob"
  | "poe_ninja"
  | "community";

export interface IndexedBuildStage {
  label: string;
  minLevel: number | null;
  maxLevel: number | null;
  passiveCount: number;
  skills: Array<{ name: string; supports: string[] }>;
  gear: Array<{ slot: string; item: string }>;
}

export interface IndexedBuildEntry {
  id: string;
  title: string;
  creator: string | null;
  source: IndexedBuildSource;
  /** Canonical link back to the creator's guide (never republished prose). */
  url: string | null;
  pobUrl: string | null;
  videoUrl: string | null;
  patch: string;
  provenance: "confirmed_1_0" | "provisional_pre_launch";
  className: string | null;
  ascendancy: string | null;
  mainSkill: string | null;
  tier: string | null;
  rank: number | null;
  tags: string[];
  /** Factual base types & item classes sought by this build. */
  keyBases: string[];
  /** Enabling unique names sought by this build. */
  keyUniques: string[];
  /** Factual mod/stat priorities sought by this build. */
  desiredMods: string[];
  /** Concise 1-sentence factual summary (<= 240 chars). */
  why: string | null;
  /** Optional multi-stage leveling/endgame progression imported from official PoE2 `.build` files. */
  stages?: IndexedBuildStage[];
  updatedAt: string;
}

export interface BundledBuildsPack {
  schemaVersion: 1;
  patch: string;
  generatedAt: string;
  source: string;
  builds: IndexedBuildEntry[];
}

export interface IndexedBuildSearchOptions {
  query?: string;
  ascendancy?: string;
  source?: string;
  tag?: string;
  requirePob?: boolean;
  limit?: number;
  dataPath?: string;
}

export interface BuildItemDemandMatch {
  build: IndexedBuildEntry;
  score: number;
  matchedSlots: string[];
  matchedMods: string[];
}

let cachedPack: BundledBuildsPack | null = null;
let cachedPackPath: string | null = null;
let cachedDefaultBuildsFile: string | null | undefined = undefined;
const customBuildsCache = new Map<string, IndexedBuildEntry[]>();

function defaultBundledDataDir(): string {
  const here = dirname(fileURLToPath(import.meta.url));
  const candidates = [
    resolve(here, "../../data"),
    resolve(here, "../../../data"),
    resolve(process.cwd(), "data"),
    resolve(process.cwd(), "packages/exile-mcp/data"),
  ];
  for (const dir of candidates) {
    if (existsSync(join(dir, "builds-1.0.json"))) return dir;
  }
  return candidates[0]!;
}

export function clearBundledBuildsCache(): void {
  cachedPack = null;
  cachedPackPath = null;
  cachedDefaultBuildsFile = undefined;
  customBuildsCache.clear();
}

function resolveBuildsFile(dataPath?: string): string | null {
  const explicit = dataPath?.trim() || process.env.EXILE_MCP_DATA_PATH?.trim();
  if (!explicit && cachedDefaultBuildsFile !== undefined) {
    return cachedDefaultBuildsFile;
  }
  const candidates: string[] = [];
  if (explicit) {
    candidates.push(explicit.endsWith(".json") ? explicit : join(explicit, "builds-1.0.json"));
  }
  candidates.push(join(getUserDataDir(), "builds-1.0.json"));
  candidates.push(join(defaultBundledDataDir(), "builds-1.0.json"));

  for (const file of candidates) {
    if (existsSync(file)) {
      if (!explicit) cachedDefaultBuildsFile = file;
      return file;
    }
  }
  if (!explicit) cachedDefaultBuildsFile = null;
  return null;
}

export function getCustomBuildsPath(overridePath?: string): string {
  if (overridePath?.trim()) return overridePath.trim();
  const envPath = process.env.EXILE_MCP_CUSTOM_BUILDS_PATH?.trim();
  if (envPath) return envPath;
  return join(homedir(), ".exile-mcp", "builds-custom.json");
}

function loadCustomBuilds(customPath?: string): IndexedBuildEntry[] {
  const file = getCustomBuildsPath(customPath);
  const cached = customBuildsCache.get(file);
  if (cached) return cached;
  if (!existsSync(file)) {
    customBuildsCache.set(file, []);
    return [];
  }
  try {
    const raw = JSON.parse(readFileSync(file, "utf8")) as { builds?: IndexedBuildEntry[] };
    const builds = Array.isArray(raw.builds) ? raw.builds : [];
    customBuildsCache.set(file, builds);
    return builds;
  } catch {
    customBuildsCache.set(file, []);
    return [];
  }
}

export function saveCustomIndexedBuild(
  entry: IndexedBuildEntry,
  opts: { customPath?: string } = {},
): { saved: boolean; updated: boolean; customPath: string; totalCustomBuilds: number; entry: IndexedBuildEntry } {
  const customPath = getCustomBuildsPath(opts.customPath);
  const existing = [...loadCustomBuilds(customPath)];
  const idx = existing.findIndex((b) => b.id === entry.id || (entry.url && b.url === entry.url));
  let updated = false;
  if (idx >= 0) {
    existing[idx] = entry;
    updated = true;
  } else {
    existing.push(entry);
  }
  mkdirSync(dirname(customPath), { recursive: true });
  const tmp = `${customPath}.tmp-${process.pid}-${Date.now()}`;
  writeFileSync(tmp, `${JSON.stringify({ schemaVersion: 1, updatedAt: new Date().toISOString(), builds: existing }, null, 2)}\n`, "utf8");
  renameSync(tmp, customPath);
  customBuildsCache.delete(customPath);
  clearBundledBuildsCache();
  return { saved: true, updated, customPath, totalCustomBuilds: existing.length, entry };
}

export function removeCustomIndexedBuild(
  idOrTitle: string,
  opts: { customPath?: string } = {},
): { removed: boolean; removedTitle?: string; customPath: string } {
  const customPath = getCustomBuildsPath(opts.customPath);
  const existing = [...loadCustomBuilds(customPath)];
  const q = idOrTitle.trim().toLowerCase();
  const idx = existing.findIndex((b) => b.id.toLowerCase() === q || b.title.toLowerCase() === q);
  if (idx < 0) return { removed: false, customPath };
  const [removed] = existing.splice(idx, 1);
  mkdirSync(dirname(customPath), { recursive: true });
  const tmp = `${customPath}.tmp-${process.pid}-${Date.now()}`;
  writeFileSync(tmp, `${JSON.stringify({ schemaVersion: 1, updatedAt: new Date().toISOString(), builds: existing }, null, 2)}\n`, "utf8");
  renameSync(tmp, customPath);
  customBuildsCache.delete(customPath);
  clearBundledBuildsCache();
  return { removed: true, removedTitle: removed?.title, customPath };
}

export function loadBundledBuildsPack(dataPath?: string, customPath?: string): BundledBuildsPack {
  const file = resolveBuildsFile(dataPath);
  let basePack: BundledBuildsPack;
  if (!file) {
    basePack = {
      schemaVersion: 1,
      patch: "1.0.0",
      generatedAt: new Date(0).toISOString(),
      source: "empty",
      builds: [],
    };
  } else if (cachedPack && cachedPackPath === file) {
    basePack = cachedPack;
  } else {
    try {
      const raw = JSON.parse(readFileSync(file, "utf8")) as Partial<BundledBuildsPack>;
      basePack = {
        schemaVersion: 1,
        patch: typeof raw.patch === "string" ? raw.patch : "1.0.0",
        generatedAt: typeof raw.generatedAt === "string" ? raw.generatedAt : new Date().toISOString(),
        source: typeof raw.source === "string" ? raw.source : file,
        builds: Array.isArray(raw.builds) ? raw.builds : [],
      };
      cachedPack = basePack;
      cachedPackPath = file;
    } catch {
      basePack = {
        schemaVersion: 1,
        patch: "1.0.0",
        generatedAt: new Date(0).toISOString(),
        source: "invalid",
        builds: [],
      };
    }
  }

  const customBuilds = loadCustomBuilds(customPath);
  if (customBuilds.length === 0) return basePack;

  const byId = new Map<string, IndexedBuildEntry>();
  for (const b of basePack.builds) byId.set(b.id, b);
  for (const b of customBuilds) byId.set(b.id, b);
  return { ...basePack, builds: [...byId.values()] };
}

const QUERY_TOKEN_SYNONYMS: Record<string, readonly string[]> = {
  mapper: ["mapper", "mapping", "clear", "speed"],
  fast: ["fast", "speed"],
  bosser: ["bosser", "boss", "bosses", "bossing", "pinnacle", "single target"],
  tanky: ["tanky", "tank", "armour", "shield", "block", "safe"],
  ssf: ["ssf", "solo self found", "cheap", "blue gear"],
  starter: ["starter", "start", "leveling"],
};

function normalizeBuildSearchText(text: string): string {
  return text
    .toLowerCase()
    .replace(/[-_/]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function tokenMatchesHaystack(token: string, haystackNorm: string): boolean {
  const candidates = QUERY_TOKEN_SYNONYMS[token] ?? [token];
  return candidates.some((alt) => haystackNorm.includes(alt));
}

export function searchIndexedBuilds(opts: IndexedBuildSearchOptions = {}): {
  patch: string;
  generatedAt: string;
  totalIndexed: number;
  count: number;
  builds: IndexedBuildEntry[];
} {
  const pack = loadBundledBuildsPack(opts.dataPath);
  const qRaw = opts.query?.trim().toLowerCase() ?? "";
  const qNorm = normalizeBuildSearchText(qRaw);
  const qTokens = qNorm ? qNorm.split(" ").filter(Boolean) : [];
  const asc = opts.ascendancy?.trim().toLowerCase() ?? "";
  const ascNorm = normalizeBuildSearchText(asc);
  const src = opts.source?.trim().toLowerCase() ?? "";
  const tag = opts.tag?.trim().toLowerCase() ?? "";
  const tagNorm = normalizeBuildSearchText(tag);
  const limit = Math.max(1, Math.min(50, opts.limit ?? 20));

  const filtered = pack.builds.filter((b) => {
    if (opts.requirePob && !b.pobUrl) return false;
    if (src && b.source.toLowerCase() !== src) return false;
    if (
      asc &&
      !(b.ascendancy ?? "").toLowerCase().includes(asc) &&
      !(b.className ?? "").toLowerCase().includes(asc) &&
      !normalizeBuildSearchText(b.ascendancy ?? "").includes(ascNorm) &&
      !normalizeBuildSearchText(b.className ?? "").includes(ascNorm)
    ) {
      return false;
    }
    if (tag && !b.tags.some((t) => t.toLowerCase().includes(tag) || normalizeBuildSearchText(t).includes(tagNorm))) {
      return false;
    }
    if (!qNorm) return true;
    const haystack = [
      b.title,
      b.creator ?? "",
      b.ascendancy ?? "",
      b.className ?? "",
      b.mainSkill ?? "",
      b.why ?? "",
      ...b.tags,
      ...b.keyBases,
      ...b.keyUniques,
      ...b.desiredMods,
    ].join(" ");
    const haystackNorm = normalizeBuildSearchText(haystack);
    if (haystackNorm.includes(qNorm)) return true;
    return qTokens.length > 0 && qTokens.every((tok) => tokenMatchesHaystack(tok, haystackNorm));
  });

  filtered.sort((a, b) => {
    const aConf = a.provenance === "confirmed_1_0" ? 0 : 1;
    const bConf = b.provenance === "confirmed_1_0" ? 0 : 1;
    if (aConf !== bConf) return aConf - bConf;
    const ra = a.rank ?? 999;
    const rb = b.rank ?? 999;
    if (ra !== rb) return ra - rb;
    return b.updatedAt.localeCompare(a.updatedAt);
  });

  return {
    patch: pack.patch,
    generatedAt: pack.generatedAt,
    totalIndexed: pack.builds.length,
    count: filtered.length,
    builds: filtered.slice(0, limit),
  };
}

const MOD_MATCH_TOKENS: Array<{ label: string; re: RegExp }> = [
  { label: "+Projectile Skills", re: /level of all projectile skills/i },
  { label: "+Spell Skills", re: /level of all spell skills/i },
  { label: "+Minion Skills", re: /level of all minion skills/i },
  { label: "+Melee Skills", re: /level of all melee skills/i },
  { label: "+Attack Skills", re: /level of all attack skills/i },
  { label: "Spirit", re: /\bto spirit\b|increased spirit\b/i },
  { label: "Movement Speed", re: /movement speed/i },
  { label: "Attack Speed", re: /attack speed/i },
  { label: "Cast Speed", re: /cast speed/i },
  { label: "Physical Damage", re: /physical damage/i },
  { label: "Lightning Damage", re: /lightning damage/i },
  { label: "Cold Damage", re: /cold damage/i },
  { label: "Fire Damage", re: /fire damage/i },
  { label: "Critical", re: /critical/i },
  { label: "Energy Shield", re: /energy shield/i },
  { label: "Evasion", re: /evasion/i },
  { label: "Armour", re: /armour/i },
  { label: "All Attributes", re: /all attributes|strength|dexterity|intelligence/i },
  { label: "Trap / Mine", re: /trap/i },
  { label: "Block", re: /\bblock\b/i },
  { label: "Bleeding", re: /\bbleed(?:ing|s)?\b/i },
  { label: "Poison", re: /\bpoison(?:ing|s|ed)?\b/i },
  { label: "Dagger", re: /\bdaggers?\b/i },
  { label: "Sword", re: /\bswords?\b/i },
];

/**
 * Matches a parsed PoE2 item against indexed 1.0 builds' `keyBases` and `desiredMods`.
 */
export function findBuildsWantingItem(input: {
  baseType: string;
  itemClass: string;
  lines: string[];
  dataPath?: string;
}): BuildItemDemandMatch[] {
  const pack = loadBundledBuildsPack(input.dataPath);
  if (pack.builds.length === 0) return [];

  const baseLower = input.baseType.toLowerCase();
  const classLower = input.itemClass.toLowerCase();
  const linesText = input.lines.join("\n");

  const itemTokens = MOD_MATCH_TOKENS.filter((t) => t.re.test(linesText)).map((t) => t.label);
  if (itemTokens.length === 0) return [];

  const matches: BuildItemDemandMatch[] = [];
  for (const build of pack.builds) {
    const matchedSlots = build.keyBases.filter((kb) => {
      const k = kb.toLowerCase();
      return (
        (baseLower && (baseLower.includes(k) || k.includes(baseLower))) ||
        (classLower && (classLower.includes(k) || k.includes(classLower.replace(/\s*\([^)]*\)/, ""))))
      );
    });
    if (matchedSlots.length === 0) continue;

    const buildModsText = build.desiredMods.join("\n");
    const matchedMods = itemTokens.filter((label) => {
      const def = MOD_MATCH_TOKENS.find((t) => t.label === label);
      return def ? def.re.test(buildModsText) : false;
    });
    if (matchedMods.length < 2) continue;

    matches.push({
      build,
      score: matchedMods.length * 2 + matchedSlots.length,
      matchedSlots: [...new Set(matchedSlots)],
      matchedMods: [...new Set(matchedMods)],
    });
  }

  return matches.sort((a, b) => b.score - a.score || (a.build.rank ?? 99) - (b.build.rank ?? 99)).slice(0, 6);
}
