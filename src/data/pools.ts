import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { gunzipSync } from "node:zlib";
import type { ModPoolSpec } from "../types.js";

export interface BundledModPoolPack {
  patch: string;
  sourceVersion?: string;
  classes: Record<string, ModPoolSpec>;
  baseClassByName: Record<string, string>;
}

interface IndexedPack {
  raw: BundledModPoolPack;
  classKeys: string[];
  classByLower: Map<string, string>;
  baseByLower: Map<string, string>;
}

const packCache = new Map<string, IndexedPack>();

/** Returns the user-level ExileMcp data directory (`~/.exile-mcp/data`) used by `exile-mcp update-data`. */
export function getUserDataDir(): string {
  return join(homedir(), ".exile-mcp", "data");
}

/** Clears the in-memory mod-pool cache (e.g. after `exile-mcp update-data` writes a hotfix pack). */
export function clearModPoolCache(): void {
  packCache.clear();
}

function resolveDataFile(dataPath?: string): string {
  const userPack = join(getUserDataDir(), "mod-pools-1.0.json.gz");
  const candidates = [
    dataPath?.trim(),
    process.env.EXILE_MCP_DATA_PATH?.trim(),
    existsSync(userPack) ? userPack : undefined,
    fileURLToPath(new URL("../../data/mod-pools-1.0.json.gz", import.meta.url)),
    resolve(process.cwd(), "data/mod-pools-1.0.json.gz"),
    resolve(process.cwd(), "packages/exile-mcp/data/mod-pools-1.0.json.gz"),
  ].filter((p): p is string => Boolean(p));

  for (const p of candidates) {
    if (existsSync(p)) return p;
  }
  throw new Error(
    `Bundled PoE2 mod-pool pack not found. Checked: ${candidates.join(", ")}. Set EXILE_MCP_DATA_PATH or pass dataPath.`,
  );
}

function loadPack(dataPath?: string): IndexedPack {
  const filePath = resolveDataFile(dataPath);
  const cached = packCache.get(filePath);
  if (cached) return cached;

  const buf = readFileSync(/*turbopackIgnore: true*/ filePath);
  const jsonStr = filePath.endsWith(".gz") ? gunzipSync(buf).toString("utf8") : buf.toString("utf8");
  const raw = JSON.parse(jsonStr) as BundledModPoolPack;
  const classKeys = Object.keys(raw.classes ?? {}).sort();
  const classByLower = new Map<string, string>();
  for (const cls of classKeys) {
    classByLower.set(cls.toLowerCase(), cls);
  }
  const baseByLower = new Map<string, string>();
  for (const [baseName, cls] of Object.entries(raw.baseClassByName ?? {})) {
    baseByLower.set(baseName.toLowerCase(), cls);
  }

  const indexed: IndexedPack = { raw, classKeys, classByLower, baseByLower };
  packCache.set(filePath, indexed);
  return indexed;
}

const IRREGULAR_SINGULAR: Record<string, string> = {
  foci: "focus",
  staves: "staff",
  quarterstaves: "quarterstaff",
  gloves: "glove",
  boots: "boot",
};

function singularize(s: string): string {
  const lower = s.trim().toLowerCase();
  if (IRREGULAR_SINGULAR[lower]) return IRREGULAR_SINGULAR[lower]!;
  if (lower.endsWith("staves")) return `${lower.slice(0, -6)}staff`;
  if (lower.endsWith("ves") && !lower.endsWith("gloves")) return `${lower.slice(0, -3)}f`;
  if (lower.endsWith("ies")) return `${lower.slice(0, -3)}y`;
  return lower.replace(/s$/, "");
}

function stripVariantSuffix(cls: string): string {
  return cls.replace(/\s*\([^)]*\)\s*$/, "").trim().toLowerCase();
}

function escapeRe(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function hasWord(hay: string, word: string): boolean {
  return new RegExp(`(?:^|[^a-z0-9])${escapeRe(word)}(?:$|[^a-z0-9])`, "i").test(hay);
}

/**
 * Extracts PoE2 armor defense variant tag from player shorthand such as:
 * "ES Helmet" -> "(int)", "EV/ES Boots" -> "(dex/int)", "AR/ES Body Armour" -> "(str/int)".
 */
function detectDefenseVariant(q: string): string | null {
  // Strip "body armour"/"body armor" so "ES Body Armour" does not falsely trigger STR ("armour")
  const stripped = q.replace(/\bbody\s*armou?r(?:s)?\b/gi, " ");
  const hasStr = /(?:^|[^a-z])(?:ar|arm|armour|armor|str)(?:$|[^a-z])/i.test(stripped);
  const hasDex = /(?:^|[^a-z])(?:ev|eva|evasion|dex)(?:$|[^a-z])/i.test(stripped);
  const hasInt = /(?:^|[^a-z])(?:es|energy\s+shield|int)(?:$|[^a-z])/i.test(stripped);
  const parts: string[] = [];
  if (hasStr) parts.push("str");
  if (hasDex) parts.push("dex");
  if (hasInt) parts.push("int");
  if (parts.length === 0) return null;
  return `(${parts.join("/")})`;
}

/** Common player shorthand aliases for PoE2 base item classes. */
const PLAYER_CLASS_ALIASES: Array<[RegExp, string]> = [
  [/\b(?:tiara|circlet|crown)\b/i, "helmets (int)"],
  [/\bfocus\b|\bfoci\b/i, "foci"],
  [/\bquarterstaff\b|\bquarterstaves\b|\bqstaff\b/i, "quarterstaves"],
  [/\bcrossbow(?:s)?\b|\bxbow\b/i, "crossbows"],
  [/\bbody\s*armou?r(?:s)?\b|\bchest(?:\s*piece)?\b|\bvestment\b|\brobe\b|\bregalia\b|\bjacket\b|\bcoat\b|\bplate\b/i, "body armours"],
  [/\bhelmet(?:s)?\b|\bhelm(?:s)?\b|\bmask\b|\bhood\b|\bgreathelm\b/i, "helmets"],
  [/\bglove(?:s)?\b|\bgauntlet(?:s)?\b|\bbracer(?:s)?\b|\bwrap(?:s)?\b|\bmitt(?:s)?\b/i, "gloves"],
  [/\bboot(?:s)?\b|\bgreave(?:s)?\b|\bsandal(?:s)?\b|\bslipper(?:s)?\b|\bsabaton(?:s)?\b/i, "boots"],
  [/\bshield(?:s)?\b|\btower\s+shield\b|\bcrest\s+shield\b/i, "shields (str)"],
  [/\bbuckler(?:s)?\b/i, "bucklers"],
  [/\bsceptre(?:s)?\b|\bscepter(?:s)?\b/i, "sceptres"],
  [/\bwand(?:s)?\b/i, "wands"],
  [/\bstaff\b|\bstaves\b/i, "staves"],
  [/\bbow(?:s)?\b/i, "bows"],
  [/\bquiver(?:s)?\b/i, "quivers"],
  [/\bamulet(?:s)?\b/i, "amulets"],
  [/\bring(?:s)?\b/i, "rings"],
  [/\bbelt(?:s)?\b|\bsash\b/i, "belts"],
  [/\bdagger(?:s)?\b/i, "daggers"],
  [/\bspear(?:s)?\b/i, "spears"],
  [/\bclaw(?:s)?\b/i, "claws"],
  [/\bflail(?:s)?\b/i, "flails"],
  [/\bwaystone(?:s)?\b/i, "waystones (high)"],
];

/**
 * Resolves a bundled PoE2 1.0 mod pool by item class, base name, or player shorthand
 * (e.g. `"Breach Ring"`, `"Siphoning Wand"`, `"Warmonger Bow"`, `"ES Helmet"`, `"EV/ES Boots"`, `"Focus"`).
 */
export function resolveBundledModPool(baseOrClass: string, dataPath?: string): ModPoolSpec | null {
  const rawQ = baseOrClass.trim().toLowerCase();
  if (!rawQ) return null;

  const pack = loadPack(dataPath);

  // 1. Exact case-insensitive class match
  const exactCls = pack.classByLower.get(rawQ);
  if (exactCls) return pack.raw.classes[exactCls] ?? null;

  // 2. Exact case-insensitive base item name match
  const exactBase = pack.baseByLower.get(rawQ);
  if (exactBase) return pack.raw.classes[exactBase] ?? null;

  // 2b. Strip deprecated EA / magic quality prefixes (e.g. "Expert Dualstring Bow", "Superior Breach Ring")
  const cleaned = rawQ
    .replace(/^(?:expert|advanced|exceptional|superior|corrupted|sanctified)\s+/i, "")
    .replace(/\s+of\s+.+$/i, "")
    .trim();
  if (cleaned && cleaned !== rawQ) {
    const cleanCls = pack.classByLower.get(cleaned);
    if (cleanCls) return pack.raw.classes[cleanCls] ?? null;
    const cleanBase = pack.baseByLower.get(cleaned);
    if (cleanBase) return pack.raw.classes[cleanBase] ?? null;
  }

  // 2c. Exact base item name contained as whole words inside magic item name (e.g. "Swift Intrepid Gloves of the Lynx")
  const basesByLen = [...pack.baseByLower.entries()].sort((a, b) => b[0].length - a[0].length);
  for (const [baseName, cls] of basesByLen) {
    if (baseName.length >= 6 && hasWord(rawQ, baseName)) {
      return pack.raw.classes[cls] ?? null;
    }
  }

  // 3. Defense-variant + armour class shorthand (e.g. "ES Helmet" -> "Helmets (INT)", "EV/ES Boots" -> "Boots (DEX/INT)")
  const defVariant = detectDefenseVariant(rawQ);

  // 4. Exact match ignoring plural/variant suffix
  const qSing = singularize(cleaned || rawQ);
  if (defVariant) {
    for (const cls of pack.classKeys) {
      const bare = stripVariantSuffix(cls);
      const bareSing = singularize(bare);
      if ((hasWord(rawQ, bare) || hasWord(rawQ, bareSing) || bareSing === qSing) && cls.toLowerCase().endsWith(defVariant)) {
        return pack.raw.classes[cls] ?? null;
      }
    }
  }
  for (const cls of pack.classKeys) {
    const bare = stripVariantSuffix(cls);
    const bareSing = singularize(bare);
    if ((bare === rawQ || bareSing === qSing) && cls.toLowerCase().includes("(base)")) {
      return pack.raw.classes[cls] ?? null;
    }
  }
  for (const cls of pack.classKeys) {
    const bare = stripVariantSuffix(cls);
    const bareSing = singularize(bare);
    if (bare === rawQ || bareSing === qSing) {
      return pack.raw.classes[cls] ?? null;
    }
  }

  // 5. Player alias table (e.g. "Focus" -> "Foci", "Tiara" -> "Helmets (INT)", "ES Body Armour" -> "Body Armours (INT)")
  for (const [re, target] of PLAYER_CLASS_ALIASES) {
    if (!re.test(rawQ)) continue;
    if (defVariant && !target.includes("(")) {
      const withVariant = pack.classByLower.get(`${target} ${defVariant}`);
      if (withVariant) return pack.raw.classes[withVariant] ?? null;
    }
    const direct = pack.classByLower.get(target);
    if (direct) return pack.raw.classes[direct] ?? null;
    const baseVariant = pack.classByLower.get(`${target} (base)`);
    if (baseVariant) return pack.raw.classes[baseVariant] ?? null;
    const firstPrefix = pack.classKeys.find((k) => stripVariantSuffix(k) === target);
    if (firstPrefix) return pack.raw.classes[firstPrefix] ?? null;
  }

  // 6. Longest WORD-BOUNDARY match (prevents "Dualstring Bow" from matching "Rings"!)
  const byLenDesc = [...pack.classKeys].sort((a, b) => stripVariantSuffix(b).length - stripVariantSuffix(a).length);
  for (const cls of byLenDesc) {
    const bare = stripVariantSuffix(cls);
    const bareSing = singularize(bare);
    if (bareSing.length < 3) continue;
    if (hasWord(rawQ, bare) || hasWord(rawQ, bareSing)) {
      if (defVariant && cls.toLowerCase().endsWith(defVariant)) {
        return pack.raw.classes[cls] ?? null;
      }
      if (cls.toLowerCase().includes("(base)") || !pack.classByLower.has(`${bare} (base)`)) {
        return pack.raw.classes[cls] ?? null;
      }
    }
  }

  return null;
}

/**
 * Lists all item class keys available in the bundled PoE2 1.0 mod-pool pack.
 */
export function listBundledModPoolClasses(dataPath?: string): string[] {
  return [...loadPack(dataPath).classKeys];
}
