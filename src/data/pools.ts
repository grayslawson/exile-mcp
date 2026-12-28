import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { gunzipSync } from "node:zlib";
import { lruGet, lruSet } from "../net/httpLimits.js";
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
const resolveMemoCache = new Map<string, ModPoolSpec | null>();
const MAX_RESOLVE_MEMO_ENTRIES = 512;
let resolvedDefaultPackPath: string | null = null;

const BUNDLED_PACK_PATH = fileURLToPath(new URL("../../data/mod-pools-1.0.json.gz", import.meta.url));

/** Returns the user-level ExileMcp data directory (`~/.exile-mcp/data`) used by `exile-mcp update-data`. */
export function getUserDataDir(): string {
  return join(homedir(), ".exile-mcp", "data");
}

/** Clears the in-memory mod-pool cache (e.g. after `exile-mcp update-data` writes a hotfix pack). */
export function clearModPoolCache(): void {
  packCache.clear();
  resolveMemoCache.clear();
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
    .filter(([baseName]) => baseName.length >= 6 && baseName.includes(" "))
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

function isWordChar(code: number): boolean {
  return (
    (code >= 48 && code <= 57) || // 0-9
    (code >= 65 && code <= 90) || // A-Z
    (code >= 97 && code <= 122) // a-z
  );
}

/** Fast allocation-free word-boundary substring check (both inputs already lowercased). */
function hasWord(hay: string, word: string): boolean {
  const wLen = word.length;
  if (wLen === 0 || hay.length < wLen) return false;
  let from = 0;
  while (from <= hay.length - wLen) {
    const idx = hay.indexOf(word, from);
    if (idx === -1) return false;
    const beforeOk = idx === 0 || !isWordChar(hay.charCodeAt(idx - 1));
    const afterIdx = idx + wLen;
    const afterOk = afterIdx === hay.length || !isWordChar(hay.charCodeAt(afterIdx));
    if (beforeOk && afterOk) return true;
    from = idx + 1;
  }
  return false;
}

const DEFENSE_TOKEN_STRIP_RE =
  /(?:^|[\s/,-]+)(?:ar|arm|armour|armor|str|ev|eva|evasion|dex|es|energy\s+shield|int)(?=$|[\s/,-]+)/gi;

/**
 * Extracts PoE2 armor defense variant tag from player shorthand such as:
 * "ES Helmet" -> "(int)", "EV/ES Boots" -> "(dex/int)", "AR/ES Body Armour" -> "(str/int)".
 * Also returns the remaining class text with leading/trailing defense tokens stripped so
 * arbitrary unknown names like "Voidforged ES Ring" fail closed.
 */
function parseDefenseVariantQuery(q: string): { variant: string; remainder: string } | null {
  // Strip "body armour"/"body armor" so "ES Body Armour" does not falsely trigger STR ("armour")
  const bodyMarker = "\u0000body_slot\u0000";
  const masked = q.replace(/\bbody\s*armou?r(?:s)?\b/gi, bodyMarker);
  const hasStr = hasWord(masked, "ar") || hasWord(masked, "arm") || hasWord(masked, "armour") || hasWord(masked, "armor") || hasWord(masked, "str");
  const hasDex = hasWord(masked, "ev") || hasWord(masked, "eva") || hasWord(masked, "evasion") || hasWord(masked, "dex");
  const hasInt = hasWord(masked, "es") || hasWord(masked, "int") || masked.includes("energy shield");
  const parts: string[] = [];
  if (hasStr) parts.push("str");
  if (hasDex) parts.push("dex");
  if (hasInt) parts.push("int");
  if (parts.length === 0) return null;
  const remainder = masked
    .replace(DEFENSE_TOKEN_STRIP_RE, " ")
    .replaceAll(bodyMarker, "body armour")
    .replace(/\s+/g, " ")
    .trim();
  return { variant: `(${parts.join("/")})`, remainder };
}

/** Pre-1.0 base names -> 1.0 names, so old items still resolve (PoB2 0.26.0 Data/RenamedBases_1_0.lua). */
const RENAMED_BASE_ALIASES: Record<string, string> = {
  "armoured vest": "adorned coat",
  "intrepid gloves": "gloves (base)",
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

/** Exact canonical class/shorthand aliases for PoE2 base item classes (anchored — never matches arbitrary invented names). */
const EXACT_PLAYER_CLASS_ALIASES: Record<string, string> = {
  tiara: "helmets (int)",
  circlet: "helmets (int)",
  crown: "helmets (int)",
  focus: "foci",
  foci: "foci",
  quarterstaff: "quarterstaves",
  quarterstaves: "quarterstaves",
  qstaff: "quarterstaves",
  crossbow: "crossbows",
  crossbows: "crossbows",
  xbow: "crossbows",
  "body armour": "body armours",
  "body armours": "body armours",
  "body armor": "body armours",
  "body armors": "body armours",
  chest: "body armours",
  chestpiece: "body armours",
  "chest piece": "body armours",
  helmet: "helmets",
  helmets: "helmets",
  helm: "helmets",
  helms: "helmets",
  glove: "gloves",
  gloves: "gloves",
  boot: "boots",
  boots: "boots",
  "tower shield": "shields (str)",
  "tower shields": "shields (str)",
  "crest shield": "shields (str/int)",
  "crest shields": "shields (str/int)",
  targe: "shields (str/dex)",
  targes: "shields (str/dex)",
  buckler: "bucklers",
  bucklers: "bucklers",
  shield: "shields (str)",
  shields: "shields (str)",
  sceptre: "sceptres",
  sceptres: "sceptres",
  scepter: "sceptres",
  scepters: "sceptres",
  wand: "wands",
  wands: "wands",
  staff: "staves",
  staves: "staves",
  bow: "bows",
  bows: "bows",
  quiver: "quivers",
  quivers: "quivers",
  amulet: "amulets",
  amulets: "amulets",
  ring: "rings",
  rings: "rings",
  belt: "belts",
  belts: "belts",
  dagger: "daggers",
  daggers: "daggers",
  spear: "spears",
  spears: "spears",
  "two hand sword": "two hand swords",
  "two hand swords": "two hand swords",
  "two-hand sword": "two hand swords",
  "two-hand swords": "two hand swords",
  "2h sword": "two hand swords",
  "2h swords": "two hand swords",
  "one hand sword": "one hand swords",
  "one hand swords": "one hand swords",
  "one-hand sword": "one hand swords",
  "one-hand swords": "one hand swords",
  "1h sword": "one hand swords",
  "1h swords": "one hand swords",
  sword: "one hand swords",
  swords: "one hand swords",
  "two hand axe": "two hand axes",
  "two hand axes": "two hand axes",
  "one hand axe": "one hand axes",
  "one hand axes": "one hand axes",
  axe: "one hand axes",
  axes: "one hand axes",
  "two hand mace": "two hand maces",
  "two hand maces": "two hand maces",
  "one hand mace": "one hand maces",
  "one hand maces": "one hand maces",
  mace: "one hand maces",
  maces: "one hand maces",
  claw: "claws",
  claws: "claws",
  flail: "flails",
  flails: "flails",
  talisman: "talismans",
  talismans: "talismans",
  trap: "traps",
  traps: "traps",
  "trap tool": "traps",
  "trap tools": "traps",
  "abyss precursor tablet": "abyss tablet",
  "abyss tablet": "abyss tablet",
  "abyss tablets": "abyss tablet",
  "breach precursor tablet": "breach tablet",
  "breach tablet": "breach tablet",
  "breach tablets": "breach tablet",
  "delirium precursor tablet": "delirium tablet",
  "delirium tablet": "delirium tablet",
  "delirium tablets": "delirium tablet",
  "expedition precursor tablet": "expedition tablet",
  "expedition tablet": "expedition tablet",
  "expedition tablets": "expedition tablet",
  "irradiated precursor tablet": "irradiated tablet",
  "irradiated tablet": "irradiated tablet",
  "irradiated tablets": "irradiated tablet",
  "overseer precursor tablet": "overseer tablet",
  "overseer tablet": "overseer tablet",
  "overseer tablets": "overseer tablet",
  "ritual precursor tablet": "ritual tablet",
  "ritual tablet": "ritual tablet",
  "ritual tablets": "ritual tablet",
  "temple precursor tablet": "temple tablet",
  "temple tablet": "temple tablet",
  "temple tablets": "temple tablet",
  waystone: "waystones (high)",
  waystones: "waystones (high)",
};

const RENAMED_TABLET_ALIASES = Object.entries(RENAMED_BASE_ALIASES)
  .filter(([alias]) => alias.endsWith(" precursor tablet"))
  .sort((a, b) => b[0].length - a[0].length);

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

function resolveExactAliasTarget(pack: IndexedPack, target: string, variant?: string): ModPoolSpec | null {
  if (variant && !target.includes("(")) {
    const withVariant = lookupClassWithShieldAlias(pack, `${target} ${variant}`);
    if (withVariant) return withVariant;
  }
  const direct = lookupClassWithShieldAlias(pack, target);
  if (direct) return direct;
  const baseVariant = pack.classByLower.get(`${target} (base)`);
  if (baseVariant) return pack.raw.classes[baseVariant] ?? null;
  const firstPrefix = pack.classKeys.find((k) => stripVariantSuffix(k) === target);
  if (firstPrefix) return pack.raw.classes[firstPrefix] ?? null;
  return null;
}

function resolveBundledModPoolUncached(rawQ: string, pack: IndexedPack): ModPoolSpec | null {
  // 1. Exact case-insensitive class match (including bidirectional Shield 3-way split aliases)
  const exactPool = lookupClassWithShieldAlias(pack, rawQ);
  if (exactPool) return exactPool;

  // 2. Exact case-insensitive base item name match
  const exactBase = pack.baseByLower.get(rawQ);
  if (exactBase) {
    return pack.raw.classes[exactBase] ?? null;
  }

  // 2b. Strip deprecated EA / magic quality prefixes (e.g. "Expert Dualstring Bow", "Superior Breach Ring")
  // and magic "of ..." suffixes (e.g. "Swift Intrepid Gloves of the Lynx")
  const cleaned = rawQ
    .replace(/^(?:expert|advanced|exceptional|superior|corrupted|sanctified)\s+/i, "")
    .replace(/\s+of\s+.+$/i, "")
    .trim();
  const lookupKey = cleaned || rawQ;
  if (cleaned && cleaned !== rawQ) {
    const cleanPool = lookupClassWithShieldAlias(pack, cleaned);
    if (cleanPool) return cleanPool;
    const cleanBase = pack.baseByLower.get(cleaned);
    if (cleanBase) {
      return pack.raw.classes[cleanBase] ?? null;
    }
  }

  // 2b2. PoE2 1.0.0 base item renames (e.g. "Bladed Spear" <- "Sword Spear")
  const renamedTarget = RENAMED_BASE_ALIASES[lookupKey];
  if (renamedTarget) {
    const renamedCls = pack.baseByLower.get(renamedTarget) ?? pack.classByLower.get(renamedTarget);
    if (renamedCls) return pack.raw.classes[renamedCls] ?? null;
  }

  // 2b3. Multi-word legacy precursor tablet names inside magic tablet titles (e.g. "rich ritual precursor tablet of the omen")
  for (const [legacyAlias, canonical] of RENAMED_TABLET_ALIASES) {
    if (hasWord(lookupKey, legacyAlias)) {
      const targetCls = pack.baseByLower.get(canonical) ?? pack.classByLower.get(canonical);
      if (targetCls) return pack.raw.classes[targetCls] ?? null;
    }
  }
  if (hasWord(lookupKey, "intrepid gloves")) {
    const targetCls = pack.classByLower.get("gloves (base)");
    if (targetCls) return pack.raw.classes[targetCls] ?? null;
  }

  // 2c. Exact MULTI-WORD base item name contained as whole words inside magic item name (e.g. "Swift Intrepid Gloves of the Lynx").
  // Restricting to multi-word bases prevents invented two-word names like "Zephyrite Greatsword" from matching 1-word "Greatsword".
  for (const [baseName, cls] of pack.basesByLen) {
    if (hasWord(rawQ, baseName)) {
      return pack.raw.classes[cls] ?? null;
    }
  }

  // 3. Defense-variant + exact armour class shorthand (e.g. "ES Helmet" -> "Helmets (INT)", "EV/ES Boots" -> "Boots (DEX/INT)")
  const defParsed = parseDefenseVariantQuery(lookupKey);
  if (defParsed && defParsed.remainder) {
    const remSing = singularize(defParsed.remainder);
    for (const cls of pack.classKeys) {
      const bare = stripVariantSuffix(cls);
      const bareSing = singularize(bare);
      if ((bare === defParsed.remainder || bareSing === remSing) && cls.toLowerCase().endsWith(defParsed.variant)) {
        return pack.raw.classes[cls] ?? null;
      }
    }
    if (defParsed.remainder === "shield" || defParsed.remainder === "shields") {
      const shieldPool = lookupClassWithShieldAlias(pack, `shields ${defParsed.variant}`);
      if (shieldPool) return shieldPool;
    }
    const defAliasTarget = EXACT_PLAYER_CLASS_ALIASES[defParsed.remainder];
    if (defAliasTarget) {
      const pool = resolveExactAliasTarget(pack, defAliasTarget, defParsed.variant);
      if (pool) return pool;
    }
  }

  // 4. Exact match ignoring plural/variant suffix (fail-closed: never substring-matches invented multi-word names)
  const qSing = singularize(lookupKey);
  for (const cls of pack.classKeys) {
    const bare = stripVariantSuffix(cls);
    const bareSing = singularize(bare);
    if ((bare === lookupKey || bareSing === qSing) && cls.toLowerCase().includes("(base)")) {
      return pack.raw.classes[cls] ?? null;
    }
  }
  for (const cls of pack.classKeys) {
    const bare = stripVariantSuffix(cls);
    const bareSing = singularize(bare);
    if (bare === lookupKey || bareSing === qSing) {
      return pack.raw.classes[cls] ?? null;
    }
  }

  // 5. Exact player class alias table (e.g. "Focus" -> "Foci", "Tiara" -> "Helmets (INT)", "Ring" -> "Rings")
  const aliasTarget = EXACT_PLAYER_CLASS_ALIASES[lookupKey];
  if (aliasTarget) {
    return resolveExactAliasTarget(pack, aliasTarget);
  }

  // Fail closed: unknown / invented base names return null instead of fabricating odds from a substring class match.
  return null;
}

export function resolveBundledModPool(baseOrClass: string, dataPath?: string): ModPoolSpec | null {
  const rawQ = localizeItemClass(baseOrClass).trim().toLowerCase();
  if (!rawQ) return null;

  const filePath = resolveDataFile(dataPath);
  const memoKey = `${filePath}\0${rawQ}`;
  const cached = lruGet(resolveMemoCache, memoKey);
  if (cached !== undefined) return cached;

  const pack = loadPack(dataPath);
  const resolved = resolveBundledModPoolUncached(rawQ, pack);
  lruSet(resolveMemoCache, memoKey, resolved, MAX_RESOLVE_MEMO_ENTRIES);
  return resolved;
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
