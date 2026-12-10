import { existsSync, readFileSync } from "node:fs";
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
}

function resolveBuildsFile(dataPath?: string): string | null {
  const explicit = dataPath?.trim() || process.env.EXILE_MCP_DATA_PATH?.trim();
  const candidates: string[] = [];
  if (explicit) {
    candidates.push(explicit.endsWith(".json") ? explicit : join(explicit, "builds-1.0.json"));
  }
  candidates.push(join(getUserDataDir(), "builds-1.0.json"));
  candidates.push(join(defaultBundledDataDir(), "builds-1.0.json"));

  for (const file of candidates) {
    if (existsSync(file)) return file;
  }
  return null;
}

export function loadBundledBuildsPack(dataPath?: string): BundledBuildsPack {
  const file = resolveBuildsFile(dataPath);
  if (!file) {
    return {
      schemaVersion: 1,
      patch: "1.0.0",
      generatedAt: new Date(0).toISOString(),
      source: "empty",
      builds: [],
    };
  }
  if (cachedPack && cachedPackPath === file) {
    return cachedPack;
  }
  try {
    const raw = JSON.parse(readFileSync(file, "utf8")) as Partial<BundledBuildsPack>;
    const pack: BundledBuildsPack = {
      schemaVersion: 1,
      patch: typeof raw.patch === "string" ? raw.patch : "1.0.0",
      generatedAt: typeof raw.generatedAt === "string" ? raw.generatedAt : new Date().toISOString(),
      source: typeof raw.source === "string" ? raw.source : file,
      builds: Array.isArray(raw.builds) ? raw.builds : [],
    };
    cachedPack = pack;
    cachedPackPath = file;
    return pack;
  } catch {
    return {
      schemaVersion: 1,
      patch: "1.0.0",
      generatedAt: new Date(0).toISOString(),
      source: "invalid",
      builds: [],
    };
  }
}

export function searchIndexedBuilds(opts: IndexedBuildSearchOptions = {}): {
  patch: string;
  generatedAt: string;
  totalIndexed: number;
  count: number;
  builds: IndexedBuildEntry[];
} {
  const pack = loadBundledBuildsPack(opts.dataPath);
  const q = opts.query?.trim().toLowerCase() ?? "";
  const asc = opts.ascendancy?.trim().toLowerCase() ?? "";
  const src = opts.source?.trim().toLowerCase() ?? "";
  const tag = opts.tag?.trim().toLowerCase() ?? "";
  const limit = Math.max(1, Math.min(50, opts.limit ?? 20));

  const filtered = pack.builds.filter((b) => {
    if (opts.requirePob && !b.pobUrl) return false;
    if (src && b.source.toLowerCase() !== src) return false;
    if (asc && !(b.ascendancy ?? "").toLowerCase().includes(asc) && !(b.className ?? "").toLowerCase().includes(asc)) {
      return false;
    }
    if (tag && !b.tags.some((t) => t.toLowerCase().includes(tag))) return false;
    if (!q) return true;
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
    ]
      .join(" ")
      .toLowerCase();
    return haystack.includes(q);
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
