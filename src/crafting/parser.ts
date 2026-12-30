import { loadBundledModPools, type BundledModPoolPack } from "../data/pools.js";
import { lruGet, lruSet } from "../net/httpLimits.js";
import type { AffixSide, ItemRarity, ModTierSpec, ParsedPoe2Item, TabletMeta, TabletType, WaystoneMeta } from "../types.js";
import { detectCraftingRunesOnItem, type RuneInfluenceName } from "./craftingRunes.js";
import { isFlavourProseLine, isKnownModWording, normalizeModWording } from "./mod-wordings.js";

const LOCALIZED_RARITY_LABELS = new Set(["rarity", "稀有度", "レアリティ", "희귀도", "редкость", "ความหายาก", "raridade", "seltenheit", "rareté", "rareza", "rzadkość"]);
const LOCALIZED_ITEM_CLASS_LABELS = new Set(["item class", "物品类别", "物品種類", "アイテムクラス", "아이템 종류", "класс предмета", "ประเภทไอเทม", "ประเภทไอเท็ม", "คลาสไอเทม", "classe do item", "gegenstandsklasse", "classe d'objet", "clase de objeto"]);
const LOCALIZED_RARITY_VALUES: Record<string, ItemRarity> = {
  // zh-CN / zh-TW
  "普通": "normal", "魔法": "magic", "稀有": "rare", "传奇": "unique", "傳奇": "unique",
  // ja
  "ノーマル": "normal", "マジック": "magic", "レア": "rare", "ユニーク": "unique",
  // ko
  "일반": "normal", "마법": "magic", "희귀": "rare", "고유": "unique",
  // ru
  "обычный": "normal", "магический": "magic", "редкий": "rare", "уникальный": "unique",
  // th (observed in telemetry)
  "เมจิก": "magic",
};

function parseLocalizedHeaderLine(line: string): { rarity?: ItemRarity; itemClass?: string } | null {
  const m = line.match(/^\s*([^:：]{1,48}?)\s*[:：]\s*(.+?)\s*$/);
  if (!m) return null;
  const label = m[1]!.replace(/\s+/g, " ").toLowerCase();
  const value = m[2]!.trim();
  if (LOCALIZED_RARITY_LABELS.has(label)) {
    const rarity = LOCALIZED_RARITY_VALUES[value.toLowerCase()];
    if (rarity) return { rarity };
  }
  if (LOCALIZED_ITEM_CLASS_LABELS.has(label)) return { itemClass: value };
  return null;
}

let cachedKnownDigitlessModTexts: Set<string> | null = null;

function getKnownDigitlessModTexts(): Set<string> {
  getKnownBaseNames();
  return cachedKnownDigitlessModTexts ?? new Set<string>();
}

function isFlavourTextLine(line: string): boolean {
  const trimmed = line.trim();
  if (/^(?:Flavour Text|Flavor Text)\b/i.test(trimmed)) return true;
  if (!isFlavourProseLine(trimmed)) return false;
  if (isKnownModWording(trimmed)) return false;
  const norm = normalizeModWording(trimmed);
  if (getKnownDigitlessModTexts().has(norm)) return false;
  return true;
}

let cachedPackRef: BundledModPoolPack | null = null;
let cachedKnownBaseNames: Map<string, string> | null = null;

function getKnownBaseNames(): Map<string, string> {
  let raw: BundledModPoolPack | null = null;
  try {
    raw = loadBundledModPools();
  } catch {
    if (cachedKnownBaseNames) return cachedKnownBaseNames;
    cachedKnownBaseNames = new Map<string, string>();
    cachedKnownDigitlessModTexts = new Set<string>();
    return cachedKnownBaseNames;
  }
  if (cachedKnownBaseNames && cachedPackRef === raw) return cachedKnownBaseNames;

  const map = new Map<string, string>();
  const digitless = new Set<string>();
  for (const baseName of Object.keys(raw.baseClassByName ?? {})) {
    map.set(baseName.toLowerCase(), baseName);
  }
  for (const pool of Object.values(raw.classes ?? {})) {
    for (const tier of pool.tiers ?? []) {
      for (const range of tier.ranges ?? []) {
        const text = range.text?.trim();
        if (text && !/\d|#/.test(text)) digitless.add(normalizeModWording(text));
      }
    }
  }
  cachedPackRef = raw;
  cachedKnownBaseNames = map;
  cachedKnownDigitlessModTexts = digitless;
  return map;
}

/** Resolves a Magic item's title line (e.g. "Heavy Warden Bow of the Fox") to its canonical base type without stripping real base adjectives like "Heavy Belt". */
function resolveMagicBaseType(rawLine: string): string {
  const trimmed = rawLine.trim();
  if (!trimmed) return trimmed;
  const bases = getKnownBaseNames();
  if (!bases.size) return trimmed;

  const exact = bases.get(trimmed.toLowerCase());
  if (exact) return exact;

  const suffixVariants: string[] = [trimmed];
  const ofIndices: number[] = [];
  for (const m of trimmed.matchAll(/\s+of\s+/gi)) {
    if (m.index != null) ofIndices.push(m.index);
  }
  for (let i = ofIndices.length - 1; i >= 0; i--) {
    const sub = trimmed.slice(0, ofIndices[i]!).trim();
    if (sub) suffixVariants.push(sub);
  }

  for (let prefixStrip = 0; prefixStrip <= 2; prefixStrip++) {
    for (const variant of suffixVariants) {
      const words = variant.split(/\s+/);
      if (words.length <= prefixStrip) continue;
      const candidate = words.slice(prefixStrip).join(" ");
      const matched = bases.get(candidate.toLowerCase());
      if (matched) return matched;
    }
  }
  return trimmed;
}

/** Maximum accepted item tooltip length (64 KiB) to prevent CPU/memory DoS on giant pastes. */
export const MAX_ITEM_TEXT_BYTES = 64 * 1024;

export type ParsedItemRarity = ItemRarity | "currency";

export interface ParsedPoe2ItemWithCatalyst extends ParsedPoe2Item {
  catalystType?: string;
  stackSize?: number;
  activeInfluences?: RuneInfluenceName[];
  serleTriumph?: boolean;
  astridCreativity?: boolean;
  aldurRune?: string;
  cadiganEpiphany?: boolean;
  detectedCraftingRunes?: string[];
}

export type ParsedCraftItem = ParsedPoe2ItemWithCatalyst;

type CtrlAltSection = "explicit" | "implicit" | "enchant" | "rune" | "desecrated";

const BRACE_PREFIX_SUFFIX_RE = /^\{\s*(?:[^{}]*\b)?(Prefix|Suffix)\s+Modifier\b/i;
const BRACE_TIER_RE = /\(Tier:\s*(\d+)\)/i;
const BRACE_DESECRATED_WORD_RE = /\bdesecrated\b/i;
const BRACE_FRACTURED_WORD_RE = /\bfractured\b/i;
const BRACE_CRAFTED_WORD_RE = /\bcrafted\b/i;
const BRACE_IMPLICIT_RE = /^\{\s*(?:(?:Corruption|Vaal|Sanctified)\s+)?Implicit(?:\s+Modifier)?\b/i;
const BRACE_ENCHANT_RE = /^\{\s*(?:Enhancement|Enchant(?:ment)?(?:\s+Modifier)?)\b/i;
const BRACE_RUNE_RE = /^\{\s*(?:Rune\s+Modifier|Soul\s+Core\s+Modifier|Augmentation(?:\s+Modifier)?|Socketed(?:\s+Modifier)?|Bonded(?:\s+(?:Rune|Modifier))?)\b/i;
const BRACE_DESECRATED_RE = /^\{\s*(?:[^{}]*\b)?Desecrated\s+Modifier\b/i;
const BRACE_CRAFTED_RE = /^\{\s*(?:[^{}]*\b)?Crafted\s+Modifier\b/i;
const BRACE_FRACTURED_RE = /^\{\s*Fractured\s+Modifier\b/i;
const BRACE_UNIQUE_RE = /^\{\s*Unique\s+Modifier\b/i;

const TABLET_TYPE_RE = /\b(abyss|breach|delirium|expedition|irradiated|overseer|ritual|temple)(?:\s+precursor)?\s+tablet\b/i;
const WAYSTONE_TITLE_TIER_RE = /\bwaystone\s*\(\s*tier\s+(\d+)\s*\)/i;
const WAYSTONE_TIER_LINE_RE = /^Waystone\s+Tier:\s*(\d+)/i;
const REVIVES_LINE_RE = /^Revives\s+Available:\s*(\d+)/i;
const PACK_SIZE_LINE_RE = /^Pack\s+Size:\s*\+?(-?\d+(?:\.\d+)?)%/i;
const MONSTER_EFF_LINE_RE = /^Monster\s+Effectiveness:\s*\+?(-?\d+(?:\.\d+)?)%/i;
const ITEM_RARITY_LINE_RE = /^Item\s+Rarity:\s*\+?(-?\d+(?:\.\d+)?)%/i;
const MONSTER_RARITY_LINE_RE = /^Monster\s+Rarity:\s*\+?(-?\d+(?:\.\d+)?)%/i;
const MAGIC_MONSTERS_LINE_RE = /^Magic\s+Monsters:\s*\+?(-?\d+(?:\.\d+)?)%/i;
const RARE_MONSTERS_LINE_RE = /^Rare\s+Monsters:\s*\+?(-?\d+(?:\.\d+)?)%/i;
const WAYSTONE_DROP_LINE_RE = /^Waystone\s+Drop\s+Chance:\s*\+?(-?\d+(?:\.\d+)?)%/i;
const EXP_GAINED_LINE_RE = /^Experience\s+Gained:\s*\+?(-?\d+(?:\.\d+)?)%/i;
const USES_LINE_RE = /^Uses(?:\s+Remaining)?:\s*(\d+)/i;
const USES_REMAINING_LEADING_RE = /^(\d+)\s+uses?\s+remaining\b/i;
const RADIUS_LINE_RE = /^Radius:\s*(.+)$/i;
const DELIRIOUS_LINE_RE = /^Players\s+are\s+(\d+)%\s+Delirious\b/i;
const ENDGAME_INSTRUCTION_LINE_RE = /^(?:Can be used in a (?:personal )?Map Device\b|Waystones can only be used once\.|Place into a (?:personal )?Map Device\b|Can be placed into a (?:Tower|Map Device)\b)/i;

const CANONICAL_TABLET_BASE_NAMES: Record<Exclude<TabletType, "unique">, string> = {
  abyss: "Abyss Tablet",
  breach: "Breach Tablet",
  delirium: "Delirium Tablet",
  expedition: "Expedition Tablet",
  irradiated: "Irradiated Tablet",
  overseer: "Overseer Tablet",
  ritual: "Ritual Tablet",
  temple: "Temple Tablet",
};

function detectTabletTypeFromText(text: string): Exclude<TabletType, "unique"> | null {
  const m = text.match(TABLET_TYPE_RE);
  if (!m) return null;
  return m[1]!.toLowerCase() as Exclude<TabletType, "unique">;
}

function tryConsumeEndgameMetaLine(
  line: string,
  waystoneDraft: WaystoneMeta,
  tabletDraft: Partial<TabletMeta>,
): { consumed: boolean; isWaystoneProp: boolean; isTabletProp: boolean; preservePending?: boolean } {
  let m: RegExpMatchArray | null;
  if ((m = line.match(WAYSTONE_TIER_LINE_RE))) {
    waystoneDraft.tier = Number(m[1]);
    return { consumed: true, isWaystoneProp: true, isTabletProp: false };
  }
  if ((m = line.match(REVIVES_LINE_RE))) {
    waystoneDraft.revivesAvailable = Number(m[1]);
    return { consumed: true, isWaystoneProp: true, isTabletProp: false };
  }
  if ((m = line.match(PACK_SIZE_LINE_RE))) {
    waystoneDraft.packSizePct = Number(m[1]);
    return { consumed: true, isWaystoneProp: true, isTabletProp: false };
  }
  if ((m = line.match(MONSTER_EFF_LINE_RE))) {
    waystoneDraft.monsterEffectivenessPct = Number(m[1]);
    return { consumed: true, isWaystoneProp: true, isTabletProp: false };
  }
  if ((m = line.match(ITEM_RARITY_LINE_RE))) {
    waystoneDraft.itemRarityPct = Number(m[1]);
    return { consumed: true, isWaystoneProp: true, isTabletProp: false };
  }
  if ((m = line.match(MONSTER_RARITY_LINE_RE))) {
    waystoneDraft.monsterRarityPct = Number(m[1]);
    return { consumed: true, isWaystoneProp: true, isTabletProp: false };
  }
  if ((m = line.match(MAGIC_MONSTERS_LINE_RE))) {
    waystoneDraft.magicMonstersPct = Number(m[1]);
    return { consumed: true, isWaystoneProp: true, isTabletProp: false };
  }
  if ((m = line.match(RARE_MONSTERS_LINE_RE))) {
    waystoneDraft.rareMonstersPct = Number(m[1]);
    return { consumed: true, isWaystoneProp: true, isTabletProp: false };
  }
  if ((m = line.match(WAYSTONE_DROP_LINE_RE))) {
    waystoneDraft.waystoneDropPct = Number(m[1]);
    return { consumed: true, isWaystoneProp: true, isTabletProp: false };
  }
  if ((m = line.match(EXP_GAINED_LINE_RE))) {
    waystoneDraft.experiencePct = Number(m[1]);
    return { consumed: true, isWaystoneProp: true, isTabletProp: false };
  }
  if ((m = line.match(USES_LINE_RE))) {
    tabletDraft.usesRemaining = Number(m[1]);
    return { consumed: true, isWaystoneProp: false, isTabletProp: true };
  }
  if ((m = line.match(USES_REMAINING_LEADING_RE))) {
    tabletDraft.usesRemaining = Number(m[1]);
    return { consumed: true, isWaystoneProp: false, isTabletProp: true, preservePending: true };
  }
  if ((m = line.match(RADIUS_LINE_RE))) {
    tabletDraft.radius = m[1]!.replace(/\s*\(augmented\)\s*$/i, "").trim();
    return { consumed: true, isWaystoneProp: false, isTabletProp: true };
  }
  if ((m = line.match(DELIRIOUS_LINE_RE))) {
    waystoneDraft.deliriousPct = Number(m[1]);
    return { consumed: true, isWaystoneProp: true, isTabletProp: false };
  }
  if (ENDGAME_INSTRUCTION_LINE_RE.test(line)) {
    return { consumed: true, isWaystoneProp: false, isTabletProp: false };
  }
  return { consumed: false, isWaystoneProp: false, isTabletProp: false };
}

const META_LINE_RE =
  /^(?:Item Class:|Rarity:|Quality(?:\s*\([^)]+\))?:|Catalyst:|CatalystQuality:|Physical Damage:|Physical Dmg:|Elemental Damage:|Elemental Dmg:|Fire Damage:|Cold Damage:|Lightning Damage:|Chaos Damage:|Chaos Dmg:|Critical Hit Chance:|Crit Chance:|Base Critical Hit Chance:|Critical Strike Chance:|Attacks per Second:|Weapon Range:|Reload Time:|Trap Throwing Time:|Trap Cooldown:|Trap Trigger Radius:|Mine Throwing Time:|Armour:|Evasion(?:\s+Rating)?:|Energy Shield:|Ward:|Block [Cc]hance:|Spirit:|Charm Slots:|Charges:|Duration:|Lasts\b|Consumes\b|Currently has\b|Requires(?:\s*:|\s+Level\b)|Requirements:|Level:|LevelReq:|Str:|Dex:|Int:|Strength:|Dexterity:|Intelligence:|Unique ID:|Sockets:|Rune:|Implicits:|Item Level:|Area Level:|Waystone Tier:|Revives Available:|Pack Size:|Monster Effectiveness:|Item Rarity:|Monster Rarity:|Magic Monsters:|Rare Monsters:|Waystone Drop Chance:|Experience Gained:|Uses(?:\s+Remaining)?:|Monster Level:|Note:|Unidentified$|Can be used in a\b|Place into\b|Right click\b|Shift click\b|Stack Size:|Radius:|Limited to:|Variant:|Selected Variant:|League:|Crafted:|Prefix:|Suffix:|ArmourBasePercentile:|EvasionBasePercentile:|EnergyShieldBasePercentile:|Memory Strands:|-{3,}$)/i;

const POB_DETECT_RE = /^(?:Implicits:\s*\d+|Item Level:|Quality:|Sockets:|LevelReq:|Unique ID:|Rune:)/i;
const CLEAN_ROLL_RANGE_RE = /(?<=\d)\([+-]?\d+(?:\.\d+)?(?:-[+-]?\d+(?:\.\d+)?)?\)/g;
const CLEAN_BRACE_TAG_RE = /\{[^}]+\}/g;
const CLEAN_PAREN_TAG_RE = /\s*\((?:fractured|desecrated|implicit|crafted|enchant|rune|unscalable|augmented|local)\)/gi;
const CLEAN_UNSCALABLE_VALUE_RE = /\s*[—–-]\s*Unscalable\s+Value\s*$/i;
const MULTI_WS_RE = /\s+/g;
const DECIMAL_COMMA_RE = /(?<=\d),(?=\d{1,2}(?!\d))/g;
const THOUSANDS_COMMA_RE = /(?<=\d),(?=\d{3}(?!\d))/g;

/** Normalizes thousands separators (`1,234` -> `1234`) and decimal commas (`1,29` -> `1.29`) on item property values only (never mod lines). */
export function normalisePropertyNumber(text: string): string {
  return text.replace(THOUSANDS_COMMA_RE, "").replace(DECIMAL_COMMA_RE, ".");
}

function parseBraceHeaderLine(line: string): {
  section: CtrlAltSection | null;
  hint: { side: AffixSide; tier?: number } | null;
  needsGroupId: boolean;
  fractured: boolean;
  crafted: boolean;
} {
  const advM = line.match(BRACE_PREFIX_SUFFIX_RE);
  if (advM) {
    const tierM = line.match(BRACE_TIER_RE);
    return {
      section: BRACE_DESECRATED_WORD_RE.test(line) ? "desecrated" : "explicit",
      hint: {
        side: advM[1]!.toLowerCase() as AffixSide,
        tier: tierM ? Number(tierM[1]) : undefined,
      },
      needsGroupId: true,
      fractured: BRACE_FRACTURED_WORD_RE.test(line),
      crafted: BRACE_CRAFTED_WORD_RE.test(line),
    };
  }
  if (BRACE_IMPLICIT_RE.test(line)) {
    return { section: "implicit", hint: null, needsGroupId: false, fractured: false, crafted: false };
  }
  if (BRACE_ENCHANT_RE.test(line)) {
    return { section: "enchant", hint: null, needsGroupId: false, fractured: false, crafted: false };
  }
  if (BRACE_RUNE_RE.test(line)) {
    return { section: "rune", hint: null, needsGroupId: false, fractured: false, crafted: false };
  }
  if (BRACE_DESECRATED_RE.test(line)) {
    return {
      section: "desecrated",
      hint: null,
      needsGroupId: true,
      fractured: BRACE_FRACTURED_WORD_RE.test(line),
      crafted: BRACE_CRAFTED_WORD_RE.test(line),
    };
  }
  if (BRACE_CRAFTED_RE.test(line)) {
    return {
      section: "explicit",
      hint: null,
      needsGroupId: true,
      fractured: BRACE_FRACTURED_WORD_RE.test(line),
      crafted: true,
    };
  }
  if (BRACE_UNIQUE_RE.test(line)) {
    return {
      section: "explicit",
      hint: null,
      needsGroupId: true,
      fractured: BRACE_FRACTURED_WORD_RE.test(line),
      crafted: BRACE_CRAFTED_WORD_RE.test(line),
    };
  }
  if (BRACE_FRACTURED_RE.test(line)) {
    return { section: "explicit", hint: null, needsGroupId: true, fractured: true, crafted: false };
  }
  return { section: null, hint: null, needsGroupId: false, fractured: false, crafted: false };
}

/**
 * Parses a raw Path of Exile 2 `Ctrl+C` or `Ctrl+Alt+C` item tooltip into structured fields.
 * Tracks per-mod `(fractured)`, `(desecrated)`, unrevealed Desecrated slots, `Sanctified` / `Twice Corrupted`,
 * Catalyst quality annotations (`Quality (Fire Modifiers): +20%`, up to 50% hard cap in 1.0.0 with Essence of the Breach),
 * and `Ctrl+Alt+C` `{ Prefix/Suffix Modifier ... (Tier: N) }` headers.
 */
export function parsePoe2Item(raw: string): ParsedPoe2ItemWithCatalyst {
  if (typeof raw !== "string") {
    throw new Error("Item text must be a string");
  }
  if (raw.trim().length === 0) {
    throw new Error("Empty item text — paste a PoE 2 Ctrl+C item block");
  }
  if (Buffer.byteLength(raw, "utf8") > MAX_ITEM_TEXT_BYTES) {
    throw new Error(`Item text exceeds ${MAX_ITEM_TEXT_BYTES} byte safety limit`);
  }
  const sanitizedRaw = raw.replace(/\u200B/g, "");
  const sections = sanitizedRaw
    .replace(/\r\n?/g, "\n")
    .split(/\r?\n-{5,}[ \t]*\r?\n/)
    .map((s) => s.split("\n").map((l) => l.trim()).filter(Boolean))
    .filter((lines) => lines.length > 0);

  let itemClass: string | null = null;
  let rarity: ParsedItemRarity = "rare";
  let name = "";
  let baseType = "";
  let ilvl: number | null = null;
  let quality = 0;
  let stackSize: number | undefined;
  let catalystType: string | undefined;
  let sockets = 0;
  let corrupted = false;
  let twiceCorrupted = false;
  let sanctified = false;
  let fractured = false;
  let mirrored = false;
  let unidentified = false;
  let unrevealedDesecrated = false;
  let sawWaystoneProp = false;
  let sawTabletProp = false;
  const waystoneDraft: WaystoneMeta = {};
  const tabletDraft: Partial<TabletMeta> = {};
  const implicits: string[] = [];
  const enchants: string[] = [];
  const runes: string[] = [];
  const runeHeaders: string[] = [];
  const explicits: string[] = [];
  const craftedMods: string[] = [];
  const desecrated: string[] = [];
  const fracturedMods: string[] = [];
  const defences: { armour?: number; evasion?: number; energyShield?: number; ward?: number } = {};
  const affixHints: Record<string, { side: AffixSide; tier?: number }> = {};
  const affixGroupIds: Record<string, number> = {};
  let nextGroupId = 1;

  const parseBraceHeader = (line: string) => {
    const hdr = parseBraceHeaderLine(line);
    return {
      section: hdr.section,
      hint: hdr.hint,
      groupId: hdr.needsGroupId ? nextGroupId++ : null,
      fractured: hdr.fractured,
      crafted: hdr.crafted,
    };
  };

  const isPobBlock =
    sections.length === 1 &&
    sections[0]!.some((line) => POB_DETECT_RE.test(line));

  if (!isPobBlock && sections[0]) {
    const header = sections[0];
    const rest: string[] = [];
    for (const line of header) {
      const cls = line.match(/^Item Class:\s*(.+)$/i);
      if (cls) { itemClass = cls[1]!.trim(); continue; }
      const rar = line.match(/^Rarity:\s*(.+)$/i);
      if (rar) {
        const val = rar[1]!.trim().toLowerCase();
        rarity = val === "normal" || val === "magic" || val === "rare" || val === "unique" || val === "currency" ? val : "normal";
        continue;
      }
      const locHeader = parseLocalizedHeaderLine(line);
      if (locHeader) {
        if (locHeader.itemClass) itemClass = locHeader.itemClass;
        if (locHeader.rarity) rarity = locHeader.rarity;
        continue;
      }
      rest.push(line);
    }
    if (rest.length >= 2 && (rarity === "rare" || rarity === "unique")) {
      name = rest[0]!;
      baseType = rest[1]!;
    } else if (rest.length >= 1) {
      name = rest[0]!;
      baseType = rarity === "magic" ? resolveMagicBaseType(rest[0]!) : rest[0]!;
    }
  }

  if (isPobBlock && sections[0]) {
    const lines = sections[0];
    let inHeader = true;
    const headerTitleLines: string[] = [];
    let implicitsRemaining = 0;
    let pendingSection: CtrlAltSection | null = null;
    let pendingHint: { side: AffixSide; tier?: number } | null = null;
    let pendingGroupId: number | null = null;
    let pendingFractured = false;
    let pendingCrafted = false;

    const resetPending = () => {
      pendingSection = null;
      pendingHint = null;
      pendingGroupId = null;
      pendingFractured = false;
      pendingCrafted = false;
    };

    for (const rawLine of lines) {
      const line = rawLine.replace(/<ModRange\b[^>]*\/?>/gi, "").trim();
      if (!line) continue;

      const cls = line.match(/^Item Class:\s*(.+)$/i);
      if (cls) { itemClass = cls[1]!.trim(); resetPending(); continue; }
      const rar = line.match(/^Rarity:\s*(.+)$/i);
      if (rar) {
        const val = rar[1]!.trim().toLowerCase();
        rarity = val === "normal" || val === "magic" || val === "rare" || val === "unique" || val === "currency" ? val : "normal";
        resetPending();
        continue;
      }
      const locHeader = parseLocalizedHeaderLine(line);
      if (locHeader) {
        if (locHeader.itemClass) itemClass = locHeader.itemClass;
        if (locHeader.rarity) rarity = locHeader.rarity;
        resetPending();
        continue;
      }

      const isStatus = /^(?:Corrupted|Twice Corrupted|Sanctified|Mirrored|Split|Fractured(?:\s+Item)?|Synthesised\s+Item|Unidentified)$/i.test(line);
      const isBraceMod = /^\{[^}]+\}/.test(line);
      const isSocketedLine = /^Socketed:/i.test(line);
      const isLocalizedMeta = /^[^\x00-\x7F][^:：]{0,48}[:：]/.test(line);
      if (inHeader && !META_LINE_RE.test(line) && !isLocalizedMeta && !isStatus && !isBraceMod && !isSocketedLine && headerTitleLines.length < 2) {
        headerTitleLines.push(line);
        continue;
      }
      inHeader = false;

      const ilvlM = line.match(/^Item Level:\s*(\d+)/i);
      if (ilvlM) { ilvl = Number(ilvlM[1]); resetPending(); continue; }

      const catQM = line.match(/^Quality\s*\(([^)]+)\)\s*:\s*\+?(\d+)%?/i);
      if (catQM) {
        catalystType = catQM[1]!.trim();
        quality = Number(catQM[2]);
        resetPending();
        continue;
      }

      const qM = line.match(/^Quality:\s*\+?(\d+)%?/i);
      if (qM) { quality = Number(qM[1]); resetPending(); continue; }

      const stackM = line.match(/^Stack Size:\s*([\d,]+)/i);
      if (stackM) {
        const n = Number.parseInt(stackM[1]!.replace(/,/g, ""), 10);
        if (Number.isFinite(n) && n > 0) stackSize = n;
        resetPending();
        continue;
      }

      const catM = line.match(/^Catalyst:\s*(.+)$/i);
      if (catM) { catalystType = catM[1]!.trim(); resetPending(); continue; }

      const catQualM = line.match(/^CatalystQuality:\s*(\d+)/i);
      if (catQualM) { quality = Number(catQualM[1]); resetPending(); continue; }

      const sockM = line.match(/^Sockets:\s*(.+)$/i);
      if (sockM) { sockets = (sockM[1]!.match(/[SRGBW]/gi) ?? []).length; resetPending(); continue; }

      const runeHdrM = line.match(/^Rune:\s*(.+)$/i);
      if (runeHdrM) {
        const val = runeHdrM[1]!.replace(/&apos;|&#39;/gi, "'").trim();
        if (val) runeHeaders.push(val);
        resetPending();
        continue;
      }

      const socketedM = line.match(/^Socketed:\s*(.+)$/i);
      if (socketedM) {
        const sockVal = cleanModLine(socketedM[1]!);
        if (sockVal) runes.push(sockVal);
        resetPending();
        continue;
      }

      const armM = line.match(/^Armour:\s*([\d,.]+)/i);
      if (armM) {
        const val = Number(normalisePropertyNumber(armM[1]!));
        if (Number.isFinite(val)) defences.armour = val;
        resetPending();
        continue;
      }

      const evaM = line.match(/^Evasion(?:\s+Rating)?:\s*([\d,.]+)/i);
      if (evaM) {
        const val = Number(normalisePropertyNumber(evaM[1]!));
        if (Number.isFinite(val)) defences.evasion = val;
        resetPending();
        continue;
      }

      const esM = line.match(/^Energy Shield:\s*([\d,.]+)/i);
      if (esM) {
        const val = Number(normalisePropertyNumber(esM[1]!));
        if (Number.isFinite(val)) defences.energyShield = val;
        resetPending();
        continue;
      }

      const wardM = line.match(/^Ward:\s*([\d,.]+)/i);
      if (wardM) {
        const val = Number(normalisePropertyNumber(wardM[1]!));
        if (Number.isFinite(val)) defences.ward = val;
        resetPending();
        continue;
      }

      if (/^Twice Corrupted$/i.test(line)) { corrupted = true; twiceCorrupted = true; resetPending(); continue; }
      if (/^Corrupted$/i.test(line)) { corrupted = true; resetPending(); continue; }
      if (/^Sanctified$/i.test(line)) { sanctified = true; corrupted = true; resetPending(); continue; }
      if (/^Mirrored$/i.test(line)) { mirrored = true; resetPending(); continue; }
      if (/^Fractured(?:\s+Item)?$/i.test(line)) { fractured = true; resetPending(); continue; }
      if (/^Unidentified$/i.test(line)) { unidentified = true; resetPending(); continue; }
      if (/^(?:Split|Synthesised\s+Item|Shaper\s+Item|Elder\s+Item)$/i.test(line)) { resetPending(); continue; }

      const endgameMeta = tryConsumeEndgameMetaLine(line, waystoneDraft, tabletDraft);
      if (endgameMeta.consumed) {
        if (endgameMeta.isWaystoneProp) sawWaystoneProp = true;
        if (endgameMeta.isTabletProp) sawTabletProp = true;
        if (!endgameMeta.preservePending) resetPending();
        continue;
      }

      const impCountM = line.match(/^Implicits:\s*(\d+)/i);
      if (impCountM) {
        implicitsRemaining = Math.max(0, Number(impCountM[1]) || 0);
        resetPending();
        continue;
      }

      if (META_LINE_RE.test(line)) { resetPending(); continue; }
      if (/^\{.*\}$/.test(line)) {
        const hdr = parseBraceHeader(line);
        pendingSection = hdr.section;
        pendingHint = hdr.hint;
        pendingGroupId = hdr.groupId;
        pendingFractured = hdr.fractured;
        pendingCrafted = hdr.crafted;
        if (hdr.fractured) fractured = true;
        continue;
      }

      if (/^Desecrated Modifier$/i.test(line) || /^Unrevealed Desecrated/i.test(line)) {
        unrevealedDesecrated = true;
        desecrated.push("Unrevealed Desecrated Modifier");
        if (pendingHint) affixHints["Unrevealed Desecrated Modifier"] = pendingHint;
        if (pendingGroupId != null) affixGroupIds["Unrevealed Desecrated Modifier"] = pendingGroupId;
        resetPending();
        if (implicitsRemaining > 0) implicitsRemaining--;
        continue;
      }

      const hasFractured = /\{fractured\}|\(fractured\)/i.test(line) || pendingFractured;
      const hasCrafted = /\{crafted\}|\(crafted\)/i.test(line) || pendingCrafted;
      const hasDesecrated = /\{desecrated\}|\(desecrated\)/i.test(line);
      const hasEnchant = /\{enchant\}|\(enchant\)/i.test(line);
      const hasRune = /\{rune\}|\(rune\)/i.test(line);
      const inlineSide: AffixSide | null = /\{prefix\}/i.test(line)
        ? "prefix"
        : /\{suffix\}/i.test(line)
          ? "suffix"
          : null;
      const effectiveHint = pendingHint ?? (inlineSide ? { side: inlineSide } : null);
      const cleaned = cleanModLine(line);
      if (!cleaned || /^"/.test(cleaned)) continue;

      if (implicitsRemaining > 0) {
        implicitsRemaining--;
        implicits.push(cleaned);
        continue;
      }

      if (/\(implicit\)/i.test(line) || pendingSection === "implicit") {
        implicits.push(cleaned);
      } else if (hasEnchant || pendingSection === "enchant") {
        enchants.push(cleaned);
      } else if (hasRune || pendingSection === "rune") {
        runes.push(cleaned);
      } else if (hasDesecrated || pendingSection === "desecrated") {
        desecrated.push(cleaned);
        if (hasFractured) {
          fractured = true;
          fracturedMods.push(cleaned);
        }
        if (hasCrafted) {
          craftedMods.push(cleaned);
        }
        if (effectiveHint) affixHints[cleaned] = effectiveHint;
        if (pendingGroupId != null) affixGroupIds[cleaned] = pendingGroupId;
      } else {
        explicits.push(cleaned);
        if (hasFractured) {
          fractured = true;
          fracturedMods.push(cleaned);
        }
        if (hasCrafted) {
          craftedMods.push(cleaned);
        }
        if (effectiveHint) affixHints[cleaned] = effectiveHint;
        if (pendingGroupId != null) affixGroupIds[cleaned] = pendingGroupId;
      }
    }

    if (headerTitleLines.length >= 2 && (rarity === "rare" || rarity === "unique")) {
      name = headerTitleLines[0]!;
      baseType = headerTitleLines[1]!;
    } else if (headerTitleLines.length >= 1) {
      name = headerTitleLines[0]!;
      baseType = rarity === "magic" ? resolveMagicBaseType(headerTitleLines[0]!) : headerTitleLines[0]!;
    }
  } else {
    for (const lines of sections.slice(1)) {
      let pendingSection: CtrlAltSection | null = null;
      let pendingHint: { side: AffixSide; tier?: number } | null = null;
      let pendingGroupId: number | null = null;
      let pendingFractured = false;
      let pendingCrafted = false;

      const resetPending = () => {
        pendingSection = null;
        pendingHint = null;
        pendingGroupId = null;
        pendingFractured = false;
        pendingCrafted = false;
      };

      for (const line of lines) {
        const ilvlM = line.match(/^Item Level:\s*(\d+)/i);
        if (ilvlM) { ilvl = Number(ilvlM[1]); resetPending(); continue; }

        const catQM = line.match(/^Quality\s*\(([^)]+)\)\s*:\s*\+?(\d+)%?/i);
        if (catQM) {
          catalystType = catQM[1]!.trim();
          quality = Number(catQM[2]);
          resetPending();
          continue;
        }

        const qM = line.match(/^Quality:\s*\+?(\d+)%?/i);
        if (qM) { quality = Number(qM[1]); resetPending(); continue; }

        const stackM = line.match(/^Stack Size:\s*([\d,]+)/i);
        if (stackM) {
          const n = Number.parseInt(stackM[1]!.replace(/,/g, ""), 10);
          if (Number.isFinite(n) && n > 0) stackSize = n;
          resetPending();
          continue;
        }

        const sockM = line.match(/^Sockets:\s*(.+)$/i);
        if (sockM) { sockets = (sockM[1]!.match(/[SRGBW]/gi) ?? []).length; resetPending(); continue; }

        const socketedM = line.match(/^Socketed:\s*(.+)$/i);
        if (socketedM) {
          const sockVal = cleanModLine(socketedM[1]!);
          if (sockVal) runes.push(sockVal);
          resetPending();
          continue;
        }

        const armM = line.match(/^Armour:\s*([\d,.]+)/i);
        if (armM) {
          const val = Number(normalisePropertyNumber(armM[1]!));
          if (Number.isFinite(val)) defences.armour = val;
          resetPending();
          continue;
        }

        const evaM = line.match(/^Evasion(?:\s+Rating)?:\s*([\d,.]+)/i);
        if (evaM) {
          const val = Number(normalisePropertyNumber(evaM[1]!));
          if (Number.isFinite(val)) defences.evasion = val;
          resetPending();
          continue;
        }

        const esM = line.match(/^Energy Shield:\s*([\d,.]+)/i);
        if (esM) {
          const val = Number(normalisePropertyNumber(esM[1]!));
          if (Number.isFinite(val)) defences.energyShield = val;
          resetPending();
          continue;
        }

        const wardM = line.match(/^Ward:\s*([\d,.]+)/i);
        if (wardM) {
          const val = Number(normalisePropertyNumber(wardM[1]!));
          if (Number.isFinite(val)) defences.ward = val;
          resetPending();
          continue;
        }

        if (/^Twice Corrupted$/i.test(line)) { corrupted = true; twiceCorrupted = true; resetPending(); continue; }
        if (/^Corrupted$/i.test(line)) { corrupted = true; resetPending(); continue; }
        if (/^Sanctified$/i.test(line)) { sanctified = true; corrupted = true; resetPending(); continue; }
        if (/^Mirrored$/i.test(line)) { mirrored = true; resetPending(); continue; }
        if (/^Fractured(?:\s+Item)?$/i.test(line)) { fractured = true; resetPending(); continue; }
        if (/^Unidentified$/i.test(line)) { unidentified = true; resetPending(); continue; }
        if (/^(?:Split|Synthesised\s+Item|Shaper\s+Item|Elder\s+Item)$/i.test(line)) { resetPending(); continue; }

        const endgameMeta = tryConsumeEndgameMetaLine(line, waystoneDraft, tabletDraft);
        if (endgameMeta.consumed) {
          if (endgameMeta.isWaystoneProp) sawWaystoneProp = true;
          if (endgameMeta.isTabletProp) sawTabletProp = true;
          if (!endgameMeta.preservePending) resetPending();
          continue;
        }

        if (META_LINE_RE.test(line)) {
          resetPending();
          continue;
        }

        // Ctrl+Alt+C standalone header line: { Prefix/Suffix Modifier ... }, { Implicit Modifier }, { Enhancement }, { Rune Modifier }, etc.
        if (/^\{.*\}$/.test(line)) {
          const hdr = parseBraceHeader(line);
          pendingSection = hdr.section;
          pendingHint = hdr.hint;
          pendingGroupId = hdr.groupId;
          pendingFractured = hdr.fractured;
          pendingCrafted = hdr.crafted;
          if (hdr.fractured) fractured = true;
          continue;
        }
        if (/^Desecrated Modifier$/i.test(line) || /^Unrevealed Desecrated/i.test(line)) {
          unrevealedDesecrated = true;
          desecrated.push("Unrevealed Desecrated Modifier");
          if (pendingHint) affixHints["Unrevealed Desecrated Modifier"] = pendingHint;
          if (pendingGroupId != null) affixGroupIds["Unrevealed Desecrated Modifier"] = pendingGroupId;
          resetPending();
          continue;
        }

        const isFracturedLine = /\{fractured\}|\(fractured\)/i.test(line) || pendingFractured;
        if (isFracturedLine) fractured = true;
        const isCraftedLine = /\{crafted\}|\(crafted\)/i.test(line) || pendingCrafted;
        const isDesecratedLine = /\{desecrated\}|\(desecrated\)/i.test(line);
        const isImplicitLine = /\(implicit\)/i.test(line);
        const isEnchantLine = /\{enchant\}|\(enchant\)/i.test(line);
        const isRuneLine = /\{rune\}|\(rune\)/i.test(line);
        const inlineSide: AffixSide | null = /\{prefix\}/i.test(line)
          ? "prefix"
          : /\{suffix\}/i.test(line)
            ? "suffix"
            : null;
        const effectiveHint = pendingHint ?? (inlineSide ? { side: inlineSide } : null);

        if (/^"/.test(line)) continue;
        const underBraceHeader =
          pendingSection != null || pendingHint != null || pendingFractured || pendingCrafted;
        if (!underBraceHeader && isFlavourTextLine(line)) {
          resetPending();
          continue;
        }
        const cleaned = cleanModLine(line);
        if (!cleaned) continue;

        if (isImplicitLine || pendingSection === "implicit") {
          implicits.push(cleaned);
        } else if (isEnchantLine || pendingSection === "enchant") {
          enchants.push(cleaned);
        } else if (isRuneLine || pendingSection === "rune") {
          runes.push(cleaned);
        } else if (isDesecratedLine || pendingSection === "desecrated") {
          desecrated.push(cleaned);
          if (isFracturedLine) fracturedMods.push(cleaned);
          if (isCraftedLine) craftedMods.push(cleaned);
          if (effectiveHint) affixHints[cleaned] = effectiveHint;
          if (pendingGroupId != null) affixGroupIds[cleaned] = pendingGroupId;
        } else {
          explicits.push(cleaned);
          if (isFracturedLine) fracturedMods.push(cleaned);
          if (isCraftedLine) craftedMods.push(cleaned);
          if (effectiveHint) affixHints[cleaned] = effectiveHint;
          if (pendingGroupId != null) affixGroupIds[cleaned] = pendingGroupId;
        }
      }
    }
  }

  // Extract Waystone tier from title line (e.g. "Waystone (Tier 15)") if not present as header property
  const titleTierM = `${baseType} ${name}`.match(WAYSTONE_TITLE_TIER_RE);
  if (titleTierM && waystoneDraft.tier == null) {
    waystoneDraft.tier = Number(titleTierM[1]);
    sawWaystoneProp = true;
  }

  // Resolve Magic Precursor Tablet base names cleanly (e.g. "Rich Ritual Precursor Tablet of the Omen" -> "Ritual Tablet")
  const combinedClsBase = `${itemClass ?? ""} ${baseType} ${name}`;
  const isWaystone = /\bwaystone/i.test(combinedClsBase) || sawWaystoneProp;
  const detectedTabletKind = detectTabletTypeFromText(`${baseType} ${name}`);
  const isTablet = /\btablet/i.test(combinedClsBase) || sawTabletProp || detectedTabletKind !== null;

  if (rarity === "magic" && detectedTabletKind && !/\b(?:abyss|breach|delirium|expedition|irradiated|overseer|ritual|temple)\s+tablet$/i.test(baseType)) {
    baseType = CANONICAL_TABLET_BASE_NAMES[detectedTabletKind];
  } else if (detectedTabletKind && /\bprecursor\s+tablet\b/i.test(baseType)) {
    baseType = CANONICAL_TABLET_BASE_NAMES[detectedTabletKind];
  }

  let waystoneMeta: WaystoneMeta | undefined;
  if (isWaystone && (sawWaystoneProp || unidentified || Object.keys(waystoneDraft).length > 0)) {
    waystoneMeta = {
      ...waystoneDraft,
      ...(unidentified ? { unidentified: true } : {}),
    };
  }

  let tabletMeta: TabletMeta | undefined;
  if (isTablet && (rarity === "unique" || detectedTabletKind !== null)) {
    const tabletType: TabletType = rarity === "unique" ? "unique" : detectedTabletKind!;
    tabletMeta = {
      tabletType,
      ...(tabletDraft.usesRemaining != null ? { usesRemaining: tabletDraft.usesRemaining } : {}),
      ...(tabletDraft.radius ? { radius: tabletDraft.radius } : {}),
    };
  }

  const detectedRunes = detectCraftingRunesOnItem([
    ...runeHeaders,
    ...runes,
    ...enchants,
    ...implicits,
    ...explicits,
  ]);
  const aldurRune = detectedRunes.aldurRunes[0]?.runeName;

  return {
    itemClass,
    // Runtime emits "currency" for Rarity: Currency and null for missing ilvl (never fabricating 82);
    // cast preserves compatibility with ItemRarity / ParsedPoe2Item in src/types.ts.
    rarity: rarity as ItemRarity,
    name,
    baseType,
    ilvl: ilvl as unknown as number,
    quality,
    ...(stackSize !== undefined ? { stackSize } : {}),
    ...(catalystType ? { catalystType } : {}),
    sockets,
    corrupted,
    ...(twiceCorrupted ? { twiceCorrupted } : {}),
    ...(sanctified ? { sanctified } : {}),
    fractured,
    ...(fracturedMods.length > 0 ? { fracturedMods } : {}),
    mirrored,
    ...(unrevealedDesecrated ? { unrevealedDesecrated } : {}),
    implicits,
    ...(enchants.length > 0 ? { enchants } : {}),
    ...(runes.length > 0 ? { runes } : {}),
    explicits,
    ...(craftedMods.length > 0 ? { craftedMods } : {}),
    desecrated,
    ...(Object.keys(defences).length > 0 ? { defences } : {}),
    ...(Object.keys(affixHints).length > 0 ? { affixHints } : {}),
    ...(Object.keys(affixGroupIds).length > 0 ? { affixGroupIds } : {}),
    ...(waystoneMeta ? { waystoneMeta } : {}),
    ...(tabletMeta ? { tabletMeta } : {}),
    ...(detectedRunes.influences.length > 0 ? { activeInfluences: detectedRunes.influences } : {}),
    ...(detectedRunes.serleTriumph ? { serleTriumph: true } : {}),
    ...(detectedRunes.astridCreativity ? { astridCreativity: true } : {}),
    ...(aldurRune ? { aldurRune } : {}),
    ...(detectedRunes.cadiganEpiphany ? { cadiganEpiphany: true } : {}),
    ...(detectedRunes.matchedRuneNames.length > 0 ? { detectedCraftingRunes: detectedRunes.matchedRuneNames } : {}),
    raw,
  };
}

function cleanModLine(line: string): string {
  return line
    .replace(CLEAN_ROLL_RANGE_RE, "")
    .replace(CLEAN_BRACE_TAG_RE, "")
    .replace(CLEAN_PAREN_TAG_RE, "")
    .replace(CLEAN_UNSCALABLE_VALUE_RE, "")
    .replace(MULTI_WS_RE, " ")
    .trim();
}

const templateRegexCache = new Map<string, RegExp | null>();
const MAX_TEMPLATE_REGEX_CACHE = 4096;
const REGEXP_ESCAPE_RE = /[.*+?^${}()|[\]\\]/g;

function buildTemplateRegex(template: string): RegExp | null {
  const cached = lruGet(templateRegexCache, template);
  if (cached !== undefined) return cached;
  const clean = template.replace(MULTI_WS_RE, " ").trim();
  if (!clean) {
    lruSet(templateRegexCache, template, null, MAX_TEMPLATE_REGEX_CACHE);
    return null;
  }
  const NUM_MARK = "\u0000NUM\u0000";
  const PLUS_NUM_MARK = "\u0000PNUM\u0000";
  const marked = clean.replace(/\+#/g, PLUS_NUM_MARK).replace(/#/g, NUM_MARK);
  const escaped = marked.replace(REGEXP_ESCAPE_RE, "\\$&");
  const pattern = escaped
    .replaceAll(PLUS_NUM_MARK, "([+-]?\\d+(?:\\.\\d+)?)")
    .replaceAll(NUM_MARK, "([+-]?\\d+(?:\\.\\d+)?)")
    .replace(MULTI_WS_RE, "\\s+");
  const re = new RegExp(`^${pattern}$`, "i");
  lruSet(templateRegexCache, template, re, MAX_TEMPLATE_REGEX_CACHE);
  return re;
}

function matchCleanedToRegexNumbers(clean: string, re: RegExp): number[] | null {
  const m = clean.match(re);
  if (!m) return null;
  const nums = m.slice(1).map(Number);
  return nums.every(Number.isFinite) ? nums : null;
}

function matchLineToTemplateNumbers(line: string, template: string): number[] | null {
  const clean = cleanModLine(line);
  if (!clean) return null;
  const re = buildTemplateRegex(template);
  if (!re) return null;
  return matchCleanedToRegexNumbers(clean, re);
}

/** Returns true if `line` structurally matches the `#`-placeholder template (ignoring range bounds). */
export function matchesModTemplate(line: string, template: string): boolean {
  return matchLineToTemplateNumbers(line, template) !== null;
}

function checkRangeList(
  ranges: ReadonlyArray<{ min?: number | null; max?: number | null }>,
  values: number[],
): boolean {
  if (!ranges.length || !values.length) return true;
  let checked = 0;
  for (let i = 0; i < values.length && i < ranges.length; i++) {
    const r = ranges[i]!;
    if (r.min == null && r.max == null) continue;
    checked++;
    const v = values[i]!;
    if (r.min != null && v < r.min) return false;
    if (r.max != null && v > r.max) return false;
  }
  return checked > 0 || true;
}

interface CompiledTierTemplate {
  re: RegExp;
  ranges: ReadonlyArray<{ min?: number | null; max?: number | null }>;
}

const tierTemplatesCache = new WeakMap<ModTierSpec, readonly CompiledTierTemplate[]>();

function getCompiledTierTemplates(tier: ModTierSpec): readonly CompiledTierTemplate[] {
  const cached = tierTemplatesCache.get(tier);
  if (cached) return cached;

  const templates = new Set<string>();
  if (tier.ranges?.length) {
    for (const r of tier.ranges) {
      if (typeof r.text === "string" && r.text.trim()) templates.add(r.text);
    }
  }
  if (tier.text?.trim()) templates.add(tier.text);

  const compiled: CompiledTierTemplate[] = [];
  for (const tmpl of templates) {
    const re = buildTemplateRegex(tmpl);
    if (!re) continue;
    let ranges: ReadonlyArray<{ min?: number | null; max?: number | null }> = tier.ranges ?? [];
    if (tier.ranges?.length) {
      const normTmpl = tmpl.replace(MULTI_WS_RE, " ").trim().toLowerCase();
      const matchingRanges = tier.ranges.filter(
        (r) => typeof r.text === "string" && r.text.replace(MULTI_WS_RE, " ").trim().toLowerCase() === normTmpl,
      );
      if (matchingRanges.length > 0) {
        ranges = matchingRanges;
      }
    }
    compiled.push({ re, ranges });
  }

  tierTemplatesCache.set(tier, compiled);
  return compiled;
}

/**
 * Matches a pasted mod line (e.g. `"+87 to maximum Life"`) against `ModTierSpec` templates,
 * normalizing `#` placeholders to numeric captures and verifying `tier.ranges` when present.
 */
export function matchModLineToTier(line: string, tiers: readonly ModTierSpec[]): ModTierSpec | undefined {
  const clean = cleanModLine(line);
  if (!clean) return undefined;

  let templateFallback: ModTierSpec | undefined;

  for (const tier of tiers) {
    const compiled = getCompiledTierTemplates(tier);
    for (const entry of compiled) {
      const nums = matchCleanedToRegexNumbers(clean, entry.re);
      if (!nums) continue;
      if (checkRangeList(entry.ranges, nums)) return tier;
      if (!templateFallback) templateFallback = tier;
    }
  }

  return templateFallback;
}

interface HybridTemplateGroup {
  text: string;
  ranges: Array<{ min?: number | null; max?: number | null }>;
}

const hybridGroupsCache = new WeakMap<ModTierSpec, readonly HybridTemplateGroup[] | null>();

function getHybridTemplateGroups(tier: ModTierSpec): readonly HybridTemplateGroup[] | null {
  const cached = hybridGroupsCache.get(tier);
  if (cached !== undefined) return cached;
  if (!tier.ranges || tier.ranges.length < 2) {
    hybridGroupsCache.set(tier, null);
    return null;
  }
  const groups = new Map<string, HybridTemplateGroup>();
  for (const r of tier.ranges) {
    if (typeof r.text !== "string") continue;
    const norm = r.text.replace(MULTI_WS_RE, " ").trim();
    if (!norm) continue;
    const key = norm.toLowerCase();
    const existing = groups.get(key);
    if (existing) {
      existing.ranges.push({ min: r.min, max: r.max });
    } else {
      groups.set(key, { text: norm, ranges: [{ min: r.min, max: r.max }] });
    }
  }
  const res = groups.size < 2 ? null : [...groups.values()];
  hybridGroupsCache.set(tier, res);
  return res;
}

function matchEntriesToHybridTier(
  entries: ReadonlyArray<{ line: string; sideHint?: AffixSide; tierHint?: number }>,
  tier: ModTierSpec,
  groups: readonly HybridTemplateGroup[],
  usedIndices: ReadonlySet<number>,
  ignoreRanges: boolean,
): number[] | null {
  const picked: number[] = [];
  const localUsed = new Set<number>(usedIndices);

  for (const grp of groups) {
    let foundIdx = -1;
    for (let i = 0; i < entries.length; i++) {
      if (localUsed.has(i)) continue;
      const entry = entries[i]!;
      if (entry.sideHint && entry.sideHint !== tier.side) continue;
      const nums = matchLineToTemplateNumbers(entry.line, grp.text);
      if (!nums) continue;
      if (!ignoreRanges && !checkRangeList(grp.ranges, nums)) continue;
      foundIdx = i;
      break;
    }
    if (foundIdx === -1) return null;
    localUsed.add(foundIdx);
    picked.push(foundIdx);
  }
  return picked;
}

/**
 * Matches an explicit multi-line group (such as lines under a single `Ctrl+Alt+C` header)
 * to a multi-line hybrid `ModTierSpec` (e.g. `LocalIncreasedPhysicalDamagePercentAndAccuracyRating`).
 */
export function matchHybridModLinesToTier(
  lines: readonly string[],
  tiers: readonly ModTierSpec[],
  options?: { ignoreRanges?: boolean; side?: AffixSide; tierNum?: number },
): ModTierSpec | undefined {
  if (lines.length < 2) return undefined;
  const entries = lines.map((line) => ({ line }));
  const candidates: Array<{ tier: ModTierSpec; groups: readonly HybridTemplateGroup[] }> = [];
  for (const tier of tiers) {
    if (options?.side && tier.side !== options.side) continue;
    const groups = getHybridTemplateGroups(tier);
    if (!groups || groups.length !== lines.length) continue;
    candidates.push({ tier, groups });
  }
  candidates.sort((a, b) => {
    const aHint = options?.tierNum != null && a.tier.tier === options.tierNum ? 0 : 1;
    const bHint = options?.tierNum != null && b.tier.tier === options.tierNum ? 0 : 1;
    if (aHint !== bHint) return aHint - bHint;
    return a.tier.tier - b.tier.tier;
  });
  const emptyUsed = new Set<number>();
  for (const { tier, groups } of candidates) {
    if (matchEntriesToHybridTier(entries, tier, groups, emptyUsed, Boolean(options?.ignoreRanges))) {
      return tier;
    }
  }
  return undefined;
}

/**
 * Detects multi-line hybrid affixes among ungrouped explicit/desecrated lines in a single
 * fracture/desecration bucket by requiring every template of a hybrid `ModTierSpec` to match
 * distinct lines within that tier's numeric ranges.
 */
export function findHybridModMatches(
  entries: ReadonlyArray<{ line: string; sideHint?: AffixSide; tierHint?: number }>,
  tiers: readonly ModTierSpec[],
): Array<{ tier: ModTierSpec; indices: number[] }> {
  if (entries.length < 2) return [];
  const candidates: Array<{ tier: ModTierSpec; groups: readonly HybridTemplateGroup[] }> = [];
  for (const tier of tiers) {
    const groups = getHybridTemplateGroups(tier);
    if (!groups || groups.length > entries.length) continue;
    candidates.push({ tier, groups });
  }
  candidates.sort((a, b) => {
    if (b.groups.length !== a.groups.length) return b.groups.length - a.groups.length;
    return a.tier.tier - b.tier.tier;
  });

  const used = new Set<number>();
  const matches: Array<{ tier: ModTierSpec; indices: number[] }> = [];
  for (const { tier, groups } of candidates) {
    const picked = matchEntriesToHybridTier(entries, tier, groups, used, false);
    if (!picked) continue;
    for (const idx of picked) used.add(idx);
    matches.push({ tier, indices: picked });
  }
  return matches;
}
