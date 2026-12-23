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
  basesByLen: Array<[string, string]>;
  classesByLen: Array<{ cls: string; bare: string; bareSing: string; lower: string }>;
}

const packCache = new Map<string, IndexedPack>();
let resolvedDefaultPackPath: string | null = null;

const BUNDLED_PACK_PATH = fileURLToPath(new URL("../../data/mod-pools-1.0.json.gz", import.meta.url));

/** Returns the user-level ExileMcp data directory (`~/.exile-mcp/data`) used by `exile-mcp update-data`. */
export function getUserDataDir(): string {
  return join(homedir(), ".exile-mcp", "data");
}

/** Clears the in-memory mod-pool cache (e.g. after `exile-mcp update-data` writes a hotfix pack). */
export function clearModPoolCache(): void {
  packCache.clear();
  resolvedDefaultPackPath = null;
}

function resolveDataFile(dataPath?: string): string {
  const explicit = dataPath?.trim();
  const envPath = process.env.EXILE_MCP_DATA_PATH?.trim();
  if (!explicit && !envPath && resolvedDefaultPackPath) {
    return resolvedDefaultPackPath;
  }

  const userPack = join(getUserDataDir(), "mod-pools-1.0.json.gz");
  const candidates = [
    explicit,
    envPath,
    existsSync(userPack) ? userPack : undefined,
    BUNDLED_PACK_PATH,
    resolve(process.cwd(), "data/mod-pools-1.0.json.gz"),
    resolve(process.cwd(), "packages/exile-mcp/data/mod-pools-1.0.json.gz"),
  ].filter((p): p is string => Boolean(p));

  for (const p of candidates) {
    if (existsSync(p)) {
      if (!explicit && !envPath) resolvedDefaultPackPath = p;
      return p;
    }
  }
  throw new Error(
    `Bundled PoE2 mod-pool pack not found. Checked: ${candidates.join(", ")}. Set EXILE_MCP_DATA_PATH or pass dataPath.`,
  );
}

function readPack(filePath: string): BundledModPoolPack {
  const buf = readFileSync(/*turbopackIgnore: true*/ filePath);
  const jsonStr = filePath.endsWith(".gz") ? gunzipSync(buf).toString("utf8") : buf.toString("utf8");
  return JSON.parse(jsonStr) as BundledModPoolPack;
}

function loadPack(dataPath?: string): IndexedPack {
  const filePath = resolveDataFile(dataPath);
  const cached = packCache.get(filePath);
  if (cached) return cached;

  let raw = readPack(filePath);
  // A pre-1.0 pack left behind by an old `update-data` must not shadow the bundled 1.0 data.
  if (filePath === join(getUserDataDir(), "mod-pools-1.0.json.gz") && !raw.sourceVersion?.startsWith("1.")) {
    raw = readPack(BUNDLED_PACK_PATH);
  }
  const classKeys = Object.keys(raw.classes ?? {}).sort();
  const classByLower = new Map<string, string>();
  for (const cls of classKeys) {
    classByLower.set(cls.toLowerCase(), cls);
  }
  const baseByLower = new Map<string, string>();
  for (const [baseName, cls] of Object.entries(raw.baseClassByName ?? {})) {
    baseByLower.set(baseName.toLowerCase(), cls);
  }
  const basesByLen = [...baseByLower.entries()]
    .filter(([baseName]) => baseName.length >= 6)
    .sort((a, b) => b[0].length - a[0].length);
  const classesByLen = classKeys
    .map((cls) => {
      const bare = stripVariantSuffix(cls);
      return { cls, bare, bareSing: singularize(bare), lower: cls.toLowerCase() };
    })
    .sort((a, b) => b.bare.length - a.bare.length);

  const indexed: IndexedPack = { raw, classKeys, classByLower, baseByLower, basesByLen, classesByLen };
  packCache.set(filePath, indexed);
  return indexed;
}

/** Returns the cached bundled PoE2 1.0 mod-pool pack, avoiding duplicate gunzip/JSON parses across callers. */
export function loadBundledModPools(dataPath?: string): BundledModPoolPack {
  return loadPack(dataPath).raw;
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
  if (!hay.includes(word)) return false;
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

/** Pre-1.0 base names -> 1.0 names, so old items still resolve (PoB2 0.26.0 Data/RenamedBases_1_0.lua). */
const RENAMED_BASE_ALIASES: Record<string, string> = {
  "armoured vest": "adorned coat",
  "devout garb": "umbral garb",
  "mail coat": "belted coat",
  "plated raiment": "scholar's raiment",
  "runeforged armoured vest": "runeforged adorned coat",
  "runeforged devout garb": "runeforged umbral garb",
  "runeforged mail coat": "runeforged belted coat",
  "runeforged plated raiment": "runeforged scholar's raiment",
  "runeforged slayer armour": "runeforged overclad armour",
  "runeforged torment jacket": "runeforged reckoner jacket",
  "runemastered armoured vest": "runemastered adorned coat",
  "runemastered enlightened robe": "runemastered arcane raiment",
  "runemastered plated raiment": "runemastered scholar's raiment",
  "slayer armour": "overclad armour",
  "torment jacket": "reckoner jacket",
  "runeforged steeltoe boots": "runeforged studded boots",
  "runemastered steeltoe boots": "runemastered studded boots",
  "steeltoe boots": "studded boots",
  "elegant focus": "attuned focus",
  "magus focus": "oracular focus",
  "grand mitts": "destroyer mitts",
  "runeforged grand mitts": "runeforged destroyer mitts",
  "armoured cap": "plumed cap",
  "runeforged armoured cap": "runeforged plumed cap",
  "runemastered armoured cap": "runemastered plumed cap",
  "pious sceptre": "chronal sceptre",
  "sword spear": "bladed spear",
  "spriggan staff": "druidic staff",
  "wyrm quarterstaff": "aeonic quarterstaff",
  // PoE2 1.0.0 Precursor Tablet renames
  "abyss precursor tablet": "abyss tablet",
  "breach precursor tablet": "breach tablet",
  "delirium precursor tablet": "delirium tablet",
  "expedition precursor tablet": "expedition tablet",
  "irradiated precursor tablet": "irradiated tablet",
  "overseer precursor tablet": "overseer tablet",
  "ritual precursor tablet": "ritual tablet",
  "temple precursor tablet": "temple tablet",
};

/**
 * Bidirectional Shield 3-way split aliases between pre-1.0 (`Shields (STR)`, `Shields (STR/INT)`, `Shields (STR/DEX)`)
 * and PoE2 1.0.0 (`Tower Shields`, `Crest Shields`, `Targes`).
 */
const SHIELD_SPLIT_ALIASES: Record<string, string> = {
  "tower shields": "shields (str)",
  "tower shield": "shields (str)",
  "shields (str)": "tower shields",
  "crest shields": "shields (str/int)",
  "crest shield": "shields (str/int)",
  "shields (str/int)": "crest shields",
  targes: "shields (str/dex)",
  targe: "shields (str/dex)",
  "shields (str/dex)": "targes",
  "shields (str/dex/int)": "shield (str/dex/int)",
};

function lookupClassWithShieldAlias(pack: IndexedPack, keyLower: string): ModPoolSpec | null {
  const exact = pack.classByLower.get(keyLower);
  if (exact) return pack.raw.classes[exact] ?? null;
  const alias = SHIELD_SPLIT_ALIASES[keyLower];
  if (alias) {
    const aliasCls = pack.classByLower.get(alias);
    if (aliasCls) return pack.raw.classes[aliasCls] ?? null;
  }
  return null;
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
  [/\btower\s+shield(?:s)?\b/i, "shields (str)"],
  [/\bcrest\s+shield(?:s)?\b/i, "shields (str/int)"],
  [/\btarge(?:s)?\b/i, "shields (str/dex)"],
  [/\bbuckler(?:s)?\b/i, "bucklers"],
  [/\bshield(?:s)?\b/i, "shields (str)"],
  [/\bsceptre(?:s)?\b|\bscepter(?:s)?\b/i, "sceptres"],
  [/\bwand(?:s)?\b/i, "wands"],
  [/\bstaff\b|\bstaves\b/i, "staves"],
  [/\bbow(?:s)?\b/i, "bows"],
  [/\bquiver(?:s)?\b/i, "quivers"],
  [/\bamulet(?:s)?\b/i, "amulets"],
  [/\bring(?:s)?\b/i, "rings"],
  [/\bbelt(?:s)?\b|\bsash\b/i, "belts"],
  [/\b(?:dagger(?:s)?|knife|knives|dirk|kris|cinquedea)\b/i, "daggers"],
  [/\bspear(?:s)?\b/i, "spears"],
  [/\b(?:two[\s-]?hand\s+sword(?:s)?|2h\s+sword(?:s)?|greatsword(?:s)?|greatblade(?:s)?|claymore(?:s)?|longsword(?:s)?)\b/i, "two hand swords"],
  [/\b(?:one[\s-]?hand\s+sword(?:s)?|1h\s+sword(?:s)?|shortsword(?:s)?|broadsword(?:s)?|cutlass(?:es)?|falchion(?:s)?|sword(?:s)?)\b/i, "one hand swords"],
  [/\bclaw(?:s)?\b/i, "claws"],
  [/\bflail(?:s)?\b/i, "flails"],
  [/\btrap(?:s)?\b/i, "traps"],
  [/\babyss(?:\s+precursor)?\s+tablet(?:s)?\b/i, "abyss tablet"],
  [/\bbreach(?:\s+precursor)?\s+tablet(?:s)?\b/i, "breach tablet"],
  [/\bdelirium(?:\s+precursor)?\s+tablet(?:s)?\b/i, "delirium tablet"],
  [/\bexpedition(?:\s+precursor)?\s+tablet(?:s)?\b/i, "expedition tablet"],
  [/\birradiated(?:\s+precursor)?\s+tablet(?:s)?\b/i, "irradiated tablet"],
  [/\boverseer(?:\s+precursor)?\s+tablet(?:s)?\b/i, "overseer tablet"],
  [/\britual(?:\s+precursor)?\s+tablet(?:s)?\b/i, "ritual tablet"],
  [/\btemple(?:\s+precursor)?\s+tablet(?:s)?\b/i, "temple tablet"],
  [/\bwaystone(?:s)?\b/i, "waystones (high)"],
];

/**
 * Resolves a bundled PoE2 1.0 mod pool by item class, base name, or player shorthand
 * (e.g. `"Breach Ring"`, `"Siphoning Wand"`, `"Warmonger Bow"`, `"ES Helmet"`, `"EV/ES Boots"`, `"Focus"`).
 */
const LOCALIZED_ITEM_CLASS_LABELS = new Set(["item class", "物品类别", "物品種類", "アイテムクラス", "아이템 종류", "класс предмета", "ประเภทไอเทม", "ประเภทไอเท็ม", "คลาสไอเทม", "classe do item", "gegenstandsklasse", "classe d'objet", "clase de objeto"]);
const LOCALIZED_ITEM_CLASS_ALIASES: Record<string, string> = {
  // zh-CN
  "头盔": "helmets", "手套": "gloves", "长靴": "boots", "鞋子": "boots", "胸甲": "body armours",
  "身体护甲": "body armours", "盾牌": "shields", "戒指": "rings", "项链": "amulets", "腰带": "belts",
  "魔杖": "wands", "法杖": "staves", "弓": "bows", "十字弓": "crossbows", "长矛": "spears",
  "长棍": "quarterstaves", "权杖": "sceptres", "箭袋": "quivers", "珠宝": "jewels", "药剂": "flasks", "引路石": "waystones",
  // zh-TW
  "頭盔": "helmets", "長靴": "boots", "身體護甲": "body armours", "項鍊": "amulets",
  "腰帶": "belts", "長矛": "spears", "長棍": "quarterstaves", "權杖": "sceptres", "珠寶": "jewels", "藥劑": "flasks",
  // ja
  "ヘルメット": "helmets", "グローブ": "gloves", "ブーツ": "boots", "ボディアーマー": "body armours",
  "シールド": "shields", "リング": "rings", "アミュレット": "amulets", "ベルト": "belts", "ワンド": "wands",
  "スタッフ": "staves", "ボウ": "bows", "クロスボウ": "crossbows", "スピア": "spears",
  "クォータースタッフ": "quarterstaves", "セプター": "sceptres", "クイバー": "quivers", "ジュエル": "jewels",
  "フラスコ": "flasks", "ウェイストーン": "waystones",
  // ko
  "투구": "helmets", "헬멧": "helmets", "장갑": "gloves", "장화": "boots", "부츠": "boots",
  "갑옷": "body armours", "방패": "shields", "반지": "rings", "목걸이": "amulets", "허리띠": "belts",
  "벨트": "belts", "완드": "wands", "스태프": "staves", "활": "bows", "석궁": "crossbows", "창": "spears",
  "쿼터스태프": "quarterstaves", "셉터": "sceptres", "화살통": "quivers", "주얼": "jewels", "플라스크": "flasks", "웨이스톤": "waystones",
  // ru
  "шлемы": "helmets", "перчатки": "gloves", "сапоги": "boots", "кольца": "rings", "амулеты": "amulets",
  "пояса": "belts", "жезлы": "wands", "посохи": "staves", "луки": "bows", "арбалеты": "crossbows",
  "копья": "spears",
  // th
  "หมวก": "helmets", "ถุงมือ": "gloves", "รองเท้า": "boots", "เสื้อเกราะ": "body armours", "โล่": "shields",
  "แหวน": "rings", "สร้อยคอ": "amulets", "เข็มขัด": "belts", "ไม้กายสิทธิ์": "wands", "ธนู": "bows",
};

/**
 * Normalize a localized item-class label/value (or "Item Class: ..." line) to the
 * canonical English class name used by the bundled mod pools. Unknown values are
 * returned trimmed so the existing English alias lookup can still handle them.
 */
export function localizeItemClass(raw: string): string {
  let trimmed = raw.trim();
  if (!trimmed) return trimmed;
  const labelled = trimmed.match(/^([^:：]{1,48}?)\s*[:：]\s*(.+)$/);
  if (labelled) {
    const label = labelled[1]!.replace(/\s+/g, " ").toLowerCase();
    if (LOCALIZED_ITEM_CLASS_LABELS.has(label)) trimmed = labelled[2]!.trim();
  }
  const lowered = trimmed.toLowerCase();
  return LOCALIZED_ITEM_CLASS_ALIASES[lowered] ?? LOCALIZED_ITEM_CLASS_ALIASES[trimmed] ?? trimmed;
}

export function resolveBundledModPool(baseOrClass: string, dataPath?: string): ModPoolSpec | null {
  const rawQ = localizeItemClass(baseOrClass).trim().toLowerCase();
  if (!rawQ) return null;

  const pack = loadPack(dataPath);

  // 1. Exact case-insensitive class match (including bidirectional Shield 3-way split aliases)
  const exactPool = lookupClassWithShieldAlias(pack, rawQ);
  if (exactPool) return exactPool;

  // 2. Exact case-insensitive base item name match
  const exactBase = pack.baseByLower.get(rawQ);
  if (exactBase) {
    return pack.raw.classes[exactBase] ?? null;
  }

  // 2b. Strip deprecated EA / magic quality prefixes (e.g. "Expert Dualstring Bow", "Superior Breach Ring")
  const cleaned = rawQ
    .replace(/^(?:expert|advanced|exceptional|superior|corrupted|sanctified)\s+/i, "")
    .replace(/\s+of\s+.+$/i, "")
    .trim();
  if (cleaned && cleaned !== rawQ) {
    const cleanPool = lookupClassWithShieldAlias(pack, cleaned);
    if (cleanPool) return cleanPool;
    const cleanBase = pack.baseByLower.get(cleaned);
    if (cleanBase) {
      return pack.raw.classes[cleanBase] ?? null;
    }
  }

  // 2b2. PoE2 1.0.0 base item renames (e.g. "Bladed Spear" <- "Sword Spear")
  const renamedTarget = RENAMED_BASE_ALIASES[cleaned || rawQ];
  if (renamedTarget) {
    const renamedCls = pack.baseByLower.get(renamedTarget);
    if (renamedCls) return pack.raw.classes[renamedCls] ?? null;
  }

  // 2c. Exact base item name contained as whole words inside magic item name (e.g. "Swift Intrepid Gloves of the Lynx")
  for (const [baseName, cls] of pack.basesByLen) {
    if (hasWord(rawQ, baseName)) {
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
    if (hasWord(rawQ, "shield") || hasWord(rawQ, "shields")) {
      const shieldPool = lookupClassWithShieldAlias(pack, `shields ${defVariant}`);
      if (shieldPool) return shieldPool;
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
      const withVariant = lookupClassWithShieldAlias(pack, `${target} ${defVariant}`);
      if (withVariant) return withVariant;
    }
    const direct = lookupClassWithShieldAlias(pack, target);
    if (direct) return direct;
    const baseVariant = pack.classByLower.get(`${target} (base)`);
    if (baseVariant) return pack.raw.classes[baseVariant] ?? null;
    const firstPrefix = pack.classKeys.find((k) => stripVariantSuffix(k) === target);
    if (firstPrefix) return pack.raw.classes[firstPrefix] ?? null;
  }

  // 6. Longest WORD-BOUNDARY match (prevents "Dualstring Bow" from matching "Rings"!)
  for (const { cls, bare, bareSing, lower } of pack.classesByLen) {
    if (bareSing.length < 3) continue;
    if (hasWord(rawQ, bare) || hasWord(rawQ, bareSing)) {
      if (defVariant && lower.endsWith(defVariant)) {
        return pack.raw.classes[cls] ?? null;
      }
      if (lower.includes("(base)") || !pack.classByLower.has(`${bare} (base)`)) {
        return pack.raw.classes[cls] ?? null;
      }
    }
  }

  return null;
}

/**
 * When a caller passes a generic armour class (e.g. `"Helmets"` -> `"Helmets (BASE)"`) whose `(BASE)` pool
 * contains zero Armour/Evasion/Energy Shield mods, automatically refines it to the matching defence sub-pool
 * (`(STR)`, `(DEX)`, `(INT)`, `(STR/DEX)`, `(DEX/INT)`, `(STR/INT)`, `(STR/DEX/INT)`) whenever the target
 * mod list explicitly asks for defence stats.
 */
export function refineBasePoolForTargets(
  pool: ModPoolSpec | null,
  targets: readonly string[],
  dataPath?: string,
): ModPoolSpec | null {
  if (!pool || !/\(base\)$/i.test(pool.itemClass) || !targets.length) return pool;
  const joined = targets.join(" ").toLowerCase();
  const wantStr = /\barmour\b|\barmor\b/.test(joined);
  const wantDex = /\bevasion\b|\bev\b/.test(joined);
  const wantInt = /\benergy\s+shield\b|\bes\b/.test(joined);
  if (!wantStr && !wantDex && !wantInt) return pool;
  const attrs: string[] = [];
  if (wantStr) attrs.push("STR");
  if (wantDex) attrs.push("DEX");
  if (wantInt) attrs.push("INT");
  const bare = pool.itemClass.replace(/\s*\(base\)$/i, "").trim();
  const pack = loadPack(dataPath);
  const candidate = pack.classByLower.get(`${bare.toLowerCase()} (${attrs.join("/").toLowerCase()})`);
  return candidate ? (pack.raw.classes[candidate] ?? pool) : pool;
}

/**
 * Lists all item class keys available in the bundled PoE2 1.0 mod-pool pack.
 */
export function listBundledModPoolClasses(dataPath?: string): string[] {
  return [...loadPack(dataPath).classKeys];
}

/**
 * Formats a helpful error message when a base/class cannot be resolved to a mod pool,
 * including specific guidance for generic "Jewel" queries.
 */
export function formatMissingModPoolError(base: string, dataPath?: string): string {
  const trimmed = base.trim();
  if (/^jewels?$/i.test(trimmed)) {
    return `No generic "${trimmed}" mod pool exists because PoE2 jewels have separate mod pools by attribute type. Specify one of: "Ruby", "Emerald", "Sapphire" (or "Time-Lost Ruby", "Time-Lost Emerald", "Time-Lost Sapphire").`;
  }
  const available = listBundledModPoolClasses(dataPath).join(", ");
  return `No mod pool loaded for "${base}". Available bundled pools: ${available || "none"}.`;
}
