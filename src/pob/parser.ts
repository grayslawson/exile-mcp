import { deflateSync, inflateSync } from "node:zlib";
import { applyCampaignQuestRewards } from "./quests.js";

export interface PobSkillGroup {
  label: string;
  enabled: boolean;
  slot?: string;
  source?: string;
  /** Weapon sets (1, 2, 3) this skill group is enabled for when explicitly specified in PoB2 XML. */
  weaponSets?: Array<1 | 2 | 3>;
  /** True when PoB2 XML explicitly declares overlapping set flags (e.g. set1="true" set2="true"). */
  staleSetFlagOverlap?: boolean;
  gems: Array<{ name: string; level: number; quality: number; enabled: boolean; isSupport: boolean }>;
}

export interface PobRemovedSkillGroup {
  label: string;
  slot?: string;
  source?: string;
  gems: string[];
}

/** Base active skill gem slots in PoE2 before Unset Ring implicit bonuses. */
export const POE2_BASE_SKILL_SLOTS = 9;

const GRANTED_SKILL_SOURCE_RE = /^(?:Tree:|Item:|Default Attack$)/i;
const EXTRA_SKILL_SLOT_MOD_RE = /\+\s*(\d+)\s+to\s+Skill\s+Slots?\b|\bGrants\s+(\d+)\s+(?:additional|extra)\s+Skill\s+Slots?\b|\bHas\s+(\d+)\s+extra\s+Skill\s+Slots?\b/i;

/** Returns how many extra skill slots an item grants (e.g. Unset Ring implicit = +1). */
export function itemExtraSkillSlots(item: Pick<PobItemSlot, "base" | "implicits" | "explicits">): number {
  const mods = [...(item.implicits ?? []), ...(item.explicits ?? [])];
  for (const mod of mods) {
    const m = mod.match(EXTRA_SKILL_SLOT_MOD_RE);
    if (m) {
      const n = Number(m[1] ?? m[2] ?? m[3] ?? 1);
      if (Number.isFinite(n) && n > 0) return n;
    }
  }
  if (/\bunset\s+ring\b/i.test(item.base)) return 1;
  return 0;
}

/** True when an item is an Unset Ring (or otherwise grants an extra skill slot). */
export function isUnsetRing(item: Pick<PobItemSlot, "slot" | "base" | "implicits" | "explicits">): boolean {
  return /^Ring\s+[12]$/i.test(item.slot) && itemExtraSkillSlots(item) > 0;
}

export interface SkillSlotCapacityInfo {
  base_slots: number;
  extra_slots: number;
  capacity: number;
  used: number;
  unset_rings: string[];
  over_capacity: boolean;
}

/** Counts non-granted skill gem slots used vs PoE2's base 9 + Unset Ring extra slots. */
export function computeSkillSlotCapacity(build: Pick<ParsedPobBuild, "items" | "skillGroups">): SkillSlotCapacityInfo {
  const unset_rings: string[] = [];
  let extra_slots = 0;
  for (const item of build.items) {
    if (item.isSwap) continue;
    const bonus = itemExtraSkillSlots(item);
    if (bonus > 0) {
      extra_slots += bonus;
      if (/^Ring\s+[12]$/i.test(item.slot)) {
        unset_rings.push(`${item.slot}: ${item.name} (${item.base})`);
      }
    }
  }
  const used = build.skillGroups.filter((g) => {
    if (!g.enabled) return false;
    if (GRANTED_SKILL_SOURCE_RE.test((g.source ?? "").trim())) return false;
    return g.gems.some((gm) => gm.enabled && !gm.isSupport);
  }).length;
  const capacity = POE2_BASE_SKILL_SLOTS + extra_slots;
  return {
    base_slots: POE2_BASE_SKILL_SLOTS,
    extra_slots,
    capacity,
    used,
    unset_rings,
    over_capacity: used > capacity,
  };
}

export interface PobItemSlot {
  slot: string;
  name: string;
  base: string;
  rarity: string;
  raw: string;
  itemId?: string;
  ilvl?: number;
  quality?: number;
  sockets?: number;
  corrupted?: boolean;
  twiceCorrupted?: boolean;
  runes?: string[];
  implicits?: string[];
  explicits?: string[];
  isSwap?: boolean;
}

export interface PobJewelSlot {
  nodeId: number;
  itemId: string;
  name: string;
  base: string;
  rarity: string;
  ilvl: number;
  corrupted: boolean;
  implicits: string[];
  explicits: string[];
  raw: string;
}

export type DominantDamageProfile =
  | "bleed_dot"
  | "ignite_dot"
  | "poison_dot"
  | "dot"
  | "hit"
  | "hybrid"
  | "unknown";

export interface PobDamageBreakdown {
  primary_dps: number;
  source_stat: string;
  hit_dps: number;
  bleed_dps: number;
  ignite_dps: number;
  poison_dps: number;
  total_dot_dps: number;
  dot_share_pct: number;
  bleed_share_pct: number;
  dominant_profile: DominantDamageProfile;
}

export interface ParsedPobBuild {
  className: string;
  ascendancy: string;
  level: number;
  mainSkill: string | null;
  /** Index into skillGroups of the main skill's group (from PoB mainSocketGroup), if known. */
  mainSkillGroup?: number | null;
  /** Passive tree version from the active <Spec treeVersion="..."/> (e.g. "1_0" or "0_1"). */
  treeVersion?: string;
  /** Numeric classId / classInternalId from active <Spec>. */
  specClassId?: number;
  /** Numeric ascendClassId from active <Spec>. */
  specAscendClassId?: number;
  /** Node variant overrides from <Spec><Overrides><VariantOverride nodeId="..." effectId="..."/></Overrides>. */
  variantOverrides?: Record<number, number>;
  stats: Record<string, number>;
  config: Record<string, string | boolean | number>;
  /** Default/placeholder config values from PoB's <Placeholder> elements (e.g. enemyLevel, enemyFireResist). */
  configPlaceholders?: Record<string, string | boolean | number>;
  items: PobItemSlot[];
  /** Slots present in the active ItemSet with itemId="0" (empty). */
  emptySlots?: string[];
  /** Socketed passive-tree jewels from the active <Spec><Sockets>. */
  jewels?: PobJewelSlot[];
  /** Whether the active <Items>/<ItemSet> uses Weapon Set 2 (legacy useSecondWeaponSet="true" or weaponSet="2"). */
  useSecondWeaponSet?: boolean;
  /** Active weapon set (`1` = primary Weapon 1/2, `2` = Weapon 1/2 Swap, `3` = Weapon 1/2 Set 3 added in PoB2 v0.25.0). */
  activeWeaponSet?: 1 | 2 | 3;
  /** Non-comment lines from PoB's <Input name="customMods" string="..."/> config, decoded for XML entities. */
  customMods?: string[];
  /** Numeric config overrides from active <ConfigSet><Input number="..."/> entries. */
  configNumbers?: Record<string, number>;
  /** Quest reward config entries from active <ConfigSet><Input name="quest..." .../> entries. */
  questConfig?: Record<string, string | boolean | number>;
  /** Set when quest rewards are unticked in the file: what `stats` assumes about them. */
  questRewardNote?: string;
  skillGroups: PobSkillGroup[];
  /** Stale `<Skill removed="true">` ghost groups present in the active SkillSet XML (omitted from `skillGroups`). */
  removedSkillGroups?: PobRemovedSkillGroup[];
  passiveNodeIds: number[];
  /** Node IDs allocated exclusively for Weapon Set 1 (<WeaponSet1 nodes="..."/>). */
  weaponSet1NodeIds?: number[];
  /** Node IDs allocated exclusively for Weapon Set 2 (<WeaponSet2 nodes="..."/>). */
  weaponSet2NodeIds?: number[];
  /** Node IDs allocated exclusively for Weapon Set 3 (<WeaponSet3 nodes="..."/>, PoB2 v0.25.0). */
  weaponSet3NodeIds?: number[];
}

function unwrapBuildInput(raw: string): string {
  let s = raw.trim();
  for (let i = 0; i < 4; i++) {
    const prev = s;
    const fence = s.match(/^```[^\r\n]*\r?\n([\s\S]*?)\r?\n?```$/);
    if (fence) {
      s = fence[1]!.trim();
    } else if (s.startsWith("```") && s.endsWith("```") && s.length > 6) {
      s = s.slice(3, -3).trim();
    } else if (s.startsWith("`") && s.endsWith("`") && s.length > 2) {
      s = s.slice(1, -1).trim();
    } else if (
      (s.startsWith('"') && s.endsWith('"') && s.length > 2) ||
      (s.startsWith("'") && s.endsWith("'") && s.length > 2)
    ) {
      s = s.slice(1, -1).trim();
    }
    if (s === prev) break;
  }
  return s;
}

export function decodePobCodeToXml(codeOrXml: string): string {
  const s = unwrapBuildInput(codeOrXml);
  if (s.startsWith("<")) return s;
  const b64 = s.replace(/\s+/g, "").replace(/-/g, "+").replace(/_/g, "/");
  return inflateSync(Buffer.from(b64, "base64"), { maxOutputLength: 10 * 1024 * 1024 }).toString("utf8");
}

/**
 * O(n) scanner that escapes bare `>` characters inside quoted XML tag attribute values to `&gt;`,
 * skipping XML comments (`<!--...-->`), CDATA sections (`<![CDATA[...]]>`), and `<Notes>...</Notes>`.
 * Prevents PoB2 XML parsers (and regex tag scanners) from prematurely closing tags that contain `>`
 * inside attributes (e.g. search filters or custom labels like `label="DPS > 100k"`).
 */
export function escapeQuotedGtInXmlTags(xml: string): string {
  const len = xml.length;
  if (len === 0 || xml.indexOf(">") === -1) return xml;

  const out: string[] = [];
  let segStart = 0;
  let i = 0;

  while (i < len) {
    const lt = xml.indexOf("<", i);
    if (lt === -1) break;

    // Skip XML comments <!-- ... -->
    if (xml.startsWith("<!--", lt)) {
      const end = xml.indexOf("-->", lt + 4);
      if (end === -1) {
        i = len;
        break;
      }
      i = end + 3;
      continue;
    }

    // Skip CDATA sections <![CDATA[ ... ]]>
    if (xml.startsWith("<![CDATA[", lt)) {
      const end = xml.indexOf("]]>", lt + 9);
      if (end === -1) {
        i = len;
        break;
      }
      i = end + 3;
      continue;
    }

    // Detect <Notes ...> opening tag (case-insensitive)
    let isNotesOpen = false;
    if (lt + 6 <= len) {
      const tagPrefix = xml.slice(lt + 1, lt + 6);
      if (tagPrefix.toLowerCase() === "notes") {
        const nextCh = xml.charCodeAt(lt + 6);
        if (
          nextCh === 62 /* > */ ||
          nextCh === 47 /* / */ ||
          nextCh === 32 /* space */ ||
          nextCh === 9 /* \t */ ||
          nextCh === 10 /* \n */ ||
          nextCh === 13 /* \r */ ||
          Number.isNaN(nextCh)
        ) {
          isNotesOpen = true;
        }
      }
    }

    // Scan the tag body, escaping bare `>` inside quoted attribute values
    let j = lt + 1;
    let quote = 0; // 0 | 34 (") | 39 (')
    let selfClosing = false;
    while (j < len) {
      const ch = xml.charCodeAt(j);
      if (quote !== 0) {
        if (ch === 62 /* > */) {
          out.push(xml.slice(segStart, j), "&gt;");
          segStart = j + 1;
        } else if (ch === quote) {
          quote = 0;
        }
      } else {
        if (ch === 34 /* " */ || ch === 39 /* ' */) {
          quote = ch;
        } else if (ch === 62 /* > */) {
          if (j > lt + 1 && xml.charCodeAt(j - 1) === 47 /* / */) {
            selfClosing = true;
          }
          j++;
          break;
        }
      }
      j++;
    }

    // Skip raw body inside non-self-closing <Notes>...</Notes>
    if (isNotesOpen && !selfClosing && j < len) {
      const lower = xml.slice(j).toLowerCase();
      const closeRel = lower.indexOf("</notes>");
      if (closeRel === -1) {
        i = len;
        break;
      }
      i = j + closeRel + 8;
      continue;
    }

    i = j;
  }

  if (out.length === 0) return xml;
  if (segStart < len) out.push(xml.slice(segStart));
  return out.join("");
}

/**
 * Encodes Path of Building XML into a PoB2 import/export code (zlib deflate + URL-safe Base64 with `=` padding preserved),
 * matching PoB2's `common.base64.encode(Deflate(build:SaveDB("code"))):gsub("+","-"):gsub("/","_")`.
 */
export function encodeXmlToPobCode(xml: string): string {
  if (!xml.trim().startsWith("<")) {
    throw new Error("encodeXmlToPobCode expected XML starting with '<'.");
  }
  return deflateSync(Buffer.from(xml, "utf8"), { level: 9 })
    .toString("base64")
    .replace(/\+/g, "-")
    .replace(/\//g, "_");
}

/** Decodes common XML character entities (`&apos;`, `&#39;`, `&quot;`, `&lt;`, `&gt;`, `&amp;`). */
export function decodeXmlEntities(s: string): string {
  return s
    .replace(/&apos;|&#39;/gi, "'")
    .replace(/&quot;/gi, '"')
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&amp;/gi, "&");
}

/** Strips XML comments and `<Notes>...</Notes>` blocks before regex tag scanning. */
export function stripXmlCommentsAndNotes(xml: string): string {
  return xml
    .replace(/<!--[\s\S]*?-->/g, "")
    .replace(/<Notes\b(?![^>]*\/>)[^>]*>[\s\S]*?<\/Notes>/gi, "");
}

/** Extracts and entity-decodes an XML attribute value (double- or single-quoted). */
export function xmlAttr(tag: string, name: string): string | null {
  const m = tag.match(new RegExp(`\\b${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`, "i"));
  return m ? decodeXmlEntities(m[1] ?? m[2] ?? "") : null;
}

/** Returns the first finite stat value for any of `keys` (including 0 or negative resistances). */
export function pickStat(s: Record<string, number>, ...keys: string[]): number {
  for (const k of keys) {
    if (typeof s[k] === "number" && Number.isFinite(s[k])) return s[k]!;
  }
  return 0;
}

/** Picks the first strictly positive stat value (so FullDPS="0" never masks real CombinedDPS/TotalDPS). */
export function pickPositiveStat(s: Record<string, number>, ...keys: string[]): number {
  for (const k of keys) {
    if (typeof s[k] === "number" && Number.isFinite(s[k]) && s[k]! > 0) return s[k]!;
  }
  return pickStat(s, ...keys);
}

const PRIMARY_DPS_KEYS = [
  "FullDPS",
  "CombinedDPS",
  "TotalDPS",
  "WithBleedDPS",
  "WithIgniteDPS",
  "WithPoisonDPS",
  "TotalDotDPS",
  "FullDotDPS",
  "MinionTotalDPS",
  "MinionCombinedDPS",
  "AverageDamage",
] as const;

/**
 * Extracts primary DPS (skipping 0-valued FullDPS) plus hit vs Bleed/Ignite/Poison DoT breakdown.
 */
export function extractBuildDps(s: Record<string, number>): PobDamageBreakdown {
  let primaryRaw = 0;
  let sourceStat = "none";
  for (const k of PRIMARY_DPS_KEYS) {
    const v = s[k];
    if (typeof v === "number" && Number.isFinite(v) && v > 0) {
      primaryRaw = v;
      sourceStat = k;
      break;
    }
  }
  if (sourceStat === "none") {
    for (const k of PRIMARY_DPS_KEYS) {
      const v = s[k];
      if (typeof v === "number" && Number.isFinite(v)) {
        primaryRaw = v;
        sourceStat = k;
        break;
      }
    }
  }

  const totalDpsRaw = typeof s.TotalDPS === "number" && Number.isFinite(s.TotalDPS) ? Math.max(0, s.TotalDPS) : 0;
  const bleedRaw =
    typeof s.BleedDPS === "number" && Number.isFinite(s.BleedDPS) && s.BleedDPS > 0
      ? s.BleedDPS
      : typeof s.WithBleedDPS === "number" && Number.isFinite(s.WithBleedDPS) && s.WithBleedDPS > totalDpsRaw
        ? s.WithBleedDPS - totalDpsRaw
        : 0;
  const igniteRaw =
    typeof s.IgniteDPS === "number" && Number.isFinite(s.IgniteDPS) && s.IgniteDPS > 0
      ? s.IgniteDPS
      : typeof s.WithIgniteDPS === "number" && Number.isFinite(s.WithIgniteDPS) && s.WithIgniteDPS > totalDpsRaw
        ? s.WithIgniteDPS - totalDpsRaw
        : 0;
  const poisonRaw =
    typeof s.PoisonDPS === "number" && Number.isFinite(s.PoisonDPS) && s.PoisonDPS > 0
      ? s.PoisonDPS
      : typeof s.WithPoisonDPS === "number" && Number.isFinite(s.WithPoisonDPS) && s.WithPoisonDPS > totalDpsRaw
        ? s.WithPoisonDPS - totalDpsRaw
        : 0;

  const dotStatRaw = pickPositiveStat(s, "TotalDotDPS", "FullDotDPS", "TotalDot");
  const totalDotRaw = Math.max(dotStatRaw, bleedRaw + igniteRaw + poisonRaw);

  const primary_dps = Math.round(primaryRaw);
  const hit_dps = Math.round(totalDpsRaw);
  const bleed_dps = Math.round(bleedRaw);
  const ignite_dps = Math.round(igniteRaw);
  const poison_dps = Math.round(poisonRaw);
  const total_dot_dps = Math.round(totalDotRaw);

  const dot_share_pct = primaryRaw > 0 ? Math.min(100, Math.round((totalDotRaw / primaryRaw) * 1000) / 10) : 0;
  const bleed_share_pct = primaryRaw > 0 ? Math.min(100, Math.round((bleedRaw / primaryRaw) * 1000) / 10) : 0;

  let dominant_profile: DominantDamageProfile = "unknown";
  if (primaryRaw > 0) {
    if (bleedRaw / primaryRaw >= 0.55) dominant_profile = "bleed_dot";
    else if (igniteRaw / primaryRaw >= 0.55) dominant_profile = "ignite_dot";
    else if (poisonRaw / primaryRaw >= 0.55) dominant_profile = "poison_dot";
    else if (totalDotRaw / primaryRaw >= 0.55) dominant_profile = "dot";
    else if (totalDotRaw / primaryRaw >= 0.25 && totalDpsRaw > 0) dominant_profile = "hybrid";
    else if (totalDpsRaw > 0) dominant_profile = "hit";
  }

  return {
    primary_dps,
    source_stat: sourceStat,
    hit_dps,
    bleed_dps,
    ignite_dps,
    poison_dps,
    total_dot_dps,
    dot_share_pct,
    bleed_share_pct,
    dominant_profile,
  };
}

const ITEM_META_LINE_RE =
  /^(Item Class:|Rarity:|Unique ID:|Item Level:|LevelReq:|Quality:|Sockets:|Rune:|Implicits:|Variant:|Selected Variant:|Armour:|Evasion:|Energy Shield:|Ward:|Spirit:|Radius:|Limited to:|Charm Slots:|ArmourBasePercentile:|EvasionBasePercentile:|EnergyShieldBasePercentile:|Crafted:|Prefix:|Suffix:|League:|Catalyst:|CatalystQuality:|Physical Dmg:|Elemental Dmg:|Chaos Dmg:|Crit Chance:|Attacks per Second:|Weapon Range:|Block Chance:|Memory Strands:)/i;

const ITEM_STATUS_LINE_RE =
  /^(Corrupted|Twice Corrupted|Mirrored|Split|Unidentified|Shaper Item|Elder Item|Fractured Item|Synthesised Item)$/i;

function cleanPobModLine(line: string): string {
  return line
    .replace(/\{(?:enchant|rune|crafted|fractured|scourge|mutated|custom|tags:[^}]*|range:[^}]*|variant:[^}]*)\}/gi, "")
    .trim();
}

interface ParsedRawItem {
  name: string;
  base: string;
  rarity: string;
  ilvl: number;
  quality: number;
  sockets: number;
  corrupted: boolean;
  twiceCorrupted: boolean;
  runes: string[];
  implicits: string[];
  explicits: string[];
}

function parseRawPobItem(rawXmlText: string, fallbackName: string): ParsedRawItem {
  // Strip nested PoB <ModRange .../> XML tags and decode entities before splitting lines.
  const stripped = decodeXmlEntities(rawXmlText.replace(/<ModRange\b[^>]*\/?>/gi, ""));
  const lines = stripped
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);

  let rarity = "rare";
  let ilvl = 0;
  let quality = 0;
  let sockets = 0;
  let corrupted = false;
  let twiceCorrupted = false;
  const runes: string[] = [];
  let implicitsCount = -1;
  let implicitsLineIdx = -1;

  const titleLines: string[] = [];
  let seenMetaAfterRarity = false;

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!;
    if (/^Item Class:/i.test(line)) {
      continue;
    }
    if (/^Rarity:/i.test(line)) {
      rarity = line.replace(/^Rarity:\s*/i, "").trim().toLowerCase() || "rare";
      continue;
    }
    if (/^Item Level:/i.test(line)) {
      ilvl = Number(line.replace(/^Item Level:\s*/i, "").trim()) || 0;
      seenMetaAfterRarity = true;
      continue;
    }
    if (/^Quality:/i.test(line)) {
      quality = Number(line.replace(/^Quality:\s*\+?/i, "").replace(/%.*$/, "").trim()) || 0;
      seenMetaAfterRarity = true;
      continue;
    }
    if (/^Sockets:/i.test(line)) {
      const sockStr = line.replace(/^Sockets:\s*/i, "").trim();
      const tokens = sockStr.match(/[SRGBWA]/gi);
      sockets = tokens ? tokens.length : 0;
      seenMetaAfterRarity = true;
      continue;
    }
    if (/^Rune:/i.test(line)) {
      const r = line.replace(/^Rune:\s*/i, "").trim();
      if (r) runes.push(r);
      seenMetaAfterRarity = true;
      continue;
    }
    if (/^Implicits:/i.test(line)) {
      implicitsCount = Number(line.replace(/^Implicits:\s*/i, "").trim());
      if (!Number.isFinite(implicitsCount) || implicitsCount < 0) implicitsCount = 0;
      implicitsLineIdx = i;
      seenMetaAfterRarity = true;
      continue;
    }
    if (/^Twice Corrupted$/i.test(line)) {
      corrupted = true;
      twiceCorrupted = true;
      continue;
    }
    if (/^Corrupted$/i.test(line)) {
      corrupted = true;
      continue;
    }
    if (ITEM_META_LINE_RE.test(line)) {
      seenMetaAfterRarity = true;
      continue;
    }
    if (!seenMetaAfterRarity && !ITEM_STATUS_LINE_RE.test(line)) {
      titleLines.push(line);
    }
  }

  const name = titleLines[0] ?? fallbackName;
  const base = rarity === "magic" || rarity === "normal" ? (titleLines[1] ?? name) : (titleLines[1] ?? name);

  const implicits: string[] = [];
  const explicits: string[] = [];
  if (implicitsLineIdx >= 0) {
    const modLines: string[] = [];
    for (let i = implicitsLineIdx + 1; i < lines.length; i++) {
      const line = lines[i]!;
      if (ITEM_STATUS_LINE_RE.test(line) || ITEM_META_LINE_RE.test(line)) continue;
      const cleaned = cleanPobModLine(line);
      if (cleaned) modLines.push(cleaned);
    }
    const impN = Math.max(0, Math.min(implicitsCount, modLines.length));
    implicits.push(...modLines.slice(0, impN));
    explicits.push(...modLines.slice(impN));
  }

  return {
    name,
    base,
    rarity,
    ilvl,
    quality,
    sockets,
    corrupted,
    twiceCorrupted,
    runes,
    implicits,
    explicits,
  };
}

function parseConfigEntries(source: string, tagName: "Input" | "Placeholder"): Record<string, string | boolean | number> {
  const out: Record<string, string | boolean | number> = {};
  const re = new RegExp(`<${tagName}\\b([^>]*)\\/?>`, "gi");
  for (const m of source.matchAll(re)) {
    const attrs = m[1] ?? "";
    const k = xmlAttr(attrs, "name");
    if (!k) continue;
    const boolVal = xmlAttr(attrs, "boolean");
    const numVal = xmlAttr(attrs, "number");
    const strVal = xmlAttr(attrs, "string");
    if (boolVal !== null) out[k] = boolVal === "true";
    else if (numVal !== null) out[k] = Number(numVal);
    else if (strVal !== null) out[k] = strVal;
  }
  return out;
}

function parseSkillWeaponSets(attrs: string): { weaponSets?: Array<1 | 2 | 3>; staleSetFlagOverlap?: boolean } {
  const sets = new Set<1 | 2 | 3>();
  const wsAttr = xmlAttr(attrs, "weaponSet");
  if (wsAttr) {
    for (const part of wsAttr.split(/[,\s]+/)) {
      const n = Number(part.trim());
      if (n === 1 || n === 2 || n === 3) sets.add(n);
    }
  }
  const explicitSet1True = xmlAttr(attrs, "set1") === "true";
  const explicitSet2True = xmlAttr(attrs, "set2") === "true";
  const explicitWeaponSet1True = xmlAttr(attrs, "weaponSet1") === "true";
  const explicitWeaponSet2True = xmlAttr(attrs, "weaponSet2") === "true";
  const staleSetFlagOverlap =
    (explicitSet1True && explicitSet2True) ||
    (explicitWeaponSet1True && explicitWeaponSet2True);
  for (const n of [1, 2, 3] as const) {
    if (
      xmlAttr(attrs, `set${n}`) === "true" ||
      xmlAttr(attrs, `weaponSet${n}`) === "true" ||
      xmlAttr(attrs, `useWeaponSet${n}`) === "true" ||
      xmlAttr(attrs, `enableSet${n}`) === "true" ||
      xmlAttr(attrs, `enableGlobal${n}`) === "true"
    ) {
      sets.add(n);
    }
  }
  // If any explicit false flag appears without true flags, infer the enabled complement.
  if (sets.size === 0) {
    const falseFlags = ([1, 2, 3] as const).filter(
      (n) =>
        xmlAttr(attrs, `set${n}`) === "false" ||
        xmlAttr(attrs, `weaponSet${n}`) === "false" ||
        xmlAttr(attrs, `useWeaponSet${n}`) === "false" ||
        xmlAttr(attrs, `enableSet${n}`) === "false" ||
        xmlAttr(attrs, `enableGlobal${n}`) === "false",
    );
    if (falseFlags.length > 0 && falseFlags.length < 3) {
      for (const n of [1, 2, 3] as const) {
        if (!falseFlags.includes(n)) sets.add(n);
      }
    }
  }
  if (sets.size === 0) return staleSetFlagOverlap ? { staleSetFlagOverlap: true } : {};
  return {
    weaponSets: [...sets].sort((a, b) => a - b),
    ...(staleSetFlagOverlap ? { staleSetFlagOverlap: true } : {}),
  };
}

/**
 * Parses a Path of Building 2 export code (base64+zlib) or raw XML into a structured build object.
 */
export function parsePobBuild(codeOrXml: string, opts: { assumeQuestRewards?: boolean } = {}): ParsedPobBuild {
  const xml = stripXmlCommentsAndNotes(escapeQuotedGtInXmlTags(decodePobCodeToXml(codeOrXml)));
  const buildTag = xml.match(/<Build\b[^>]*>/i)?.[0] ?? "";
  const className = xmlAttr(buildTag, "className") ?? "Unknown";
  const ascendancy = xmlAttr(buildTag, "ascendClassName") ?? "None";
  const level = Number(xmlAttr(buildTag, "level") ?? 1) || 1;

  const stats: Record<string, number> = {};
  for (const m of xml.matchAll(/<(?:PlayerStat|MinionStat)\b([^>]*)\/?>/gi)) {
    const attrs = m[1] ?? "";
    const key = xmlAttr(attrs, "stat");
    const rawVal = xmlAttr(attrs, "value");
    if (!key || rawVal === null) continue;
    const val = Number(rawVal);
    if (!Number.isFinite(val)) continue;
    // Prefer non-zero stat values if both PlayerStat and MinionStat emit the same key
    if (stats[key] === undefined || (stats[key] === 0 && val !== 0)) {
      stats[key] = val;
    }
  }

  // Respect activeConfigSet when <ConfigSet> elements exist; otherwise fall back to <Config> body or full XML.
  const configBlock = xml.match(/<Config\b([^>]*)>([\s\S]*?)<\/Config>/i);
  const activeConfigSet = configBlock ? xmlAttr(configBlock[1] ?? "", "activeConfigSet") : null;
  const configSets = configBlock
    ? [...configBlock[2]!.matchAll(/<ConfigSet\b([^>]*)>([\s\S]*?)<\/ConfigSet>/gi)]
    : [];
  const configSource = configSets.length
    ? (configSets.find((m) => activeConfigSet && xmlAttr(m[1] ?? "", "id") === activeConfigSet)?.[2] ??
        configSets[0]![2]!)
    : (configBlock?.[2] ?? xml);

  const config = parseConfigEntries(configSource, "Input");
  const configPlaceholders = parseConfigEntries(configSource, "Placeholder");
  const configNumbers: Record<string, number> = {};
  const questConfig: Record<string, string | boolean | number> = {};
  for (const [k, v] of Object.entries(config)) {
    if (typeof v === "number" && Number.isFinite(v)) {
      configNumbers[k] = v;
    }
    if (/^quest/i.test(k)) {
      questConfig[k] = v;
    }
  }
  const questRewardNote = opts.assumeQuestRewards === false ? undefined : applyCampaignQuestRewards(stats, questConfig, level);

  const rawCustomMods = typeof config.customMods === "string" ? config.customMods : "";
  const customMods = rawCustomMods
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0 && !line.startsWith("#") && !line.startsWith("//") && !/^-+$/.test(line));

  // PoB's Build mainSocketGroup is a 1-based index over every <Skill> in the active SkillSet.
  const mainSocketGroup = Number(xmlAttr(buildTag, "mainSocketGroup") ?? 0) || 0;
  const skillsBlock = xml.match(/<Skills\b([^>]*)>([\s\S]*?)<\/Skills>/i);
  const activeSkillSet = skillsBlock ? xmlAttr(skillsBlock[1] ?? "", "activeSkillSet") : null;
  const skillSets = skillsBlock ? [...skillsBlock[2]!.matchAll(/<SkillSet\b([^>]*)>([\s\S]*?)<\/SkillSet>/gi)] : [];
  const skillSource = skillSets.length
    ? (skillSets.find((m) => activeSkillSet && xmlAttr(m[1] ?? "", "id") === activeSkillSet)?.[2] ?? skillSets[0]![2]!)
    : xml;

  const skillGroups: PobSkillGroup[] = [];
  const removedSkillGroups: PobRemovedSkillGroup[] = [];
  let mainSkill: string | null = null;
  let mainSkillGroup: number | null = null;
  let socketIndex = 0;
  for (const sm of skillSource.matchAll(/<Skill\b([^>]*?)(?:\/>|>([\s\S]*?)<\/Skill>)/gi)) {
    socketIndex++;
    const attrs = sm[1] ?? "";
    if (xmlAttr(attrs, "removed") === "true") {
      const removedLabel = xmlAttr(attrs, "label") ?? "";
      const removedSlot = xmlAttr(attrs, "slot") ?? undefined;
      const removedSource = xmlAttr(attrs, "source") ?? undefined;
      const removedGems: string[] = [];
      for (const gm of (sm[2] ?? "").matchAll(/<Gem\b([^>]*)\/?>/gi)) {
        const ga = gm[1] ?? "";
        const name = xmlAttr(ga, "nameSpec") ?? xmlAttr(ga, "skillId") ?? "";
        if (name) removedGems.push(name);
      }
      removedSkillGroups.push({
        label: removedLabel || removedGems[0] || removedSource || removedSlot || "Removed Skill",
        ...(removedSlot ? { slot: removedSlot } : {}),
        ...(removedSource ? { source: removedSource } : {}),
        gems: removedGems,
      });
      continue;
    }
    const body = sm[2] ?? "";
    const enabled = xmlAttr(attrs, "enabled") !== "false";
    const label = xmlAttr(attrs, "label") ?? "";
    const slot = xmlAttr(attrs, "slot") ?? undefined;
    const source = xmlAttr(attrs, "source") ?? undefined;
    const { weaponSets, staleSetFlagOverlap } = parseSkillWeaponSets(attrs);
    const mainActiveSkillIdx = Math.max(0, Number(xmlAttr(attrs, "mainActiveSkill") ?? 0) || 0);
    const gems: PobSkillGroup["gems"] = [];
    for (const gm of body.matchAll(/<Gem\b([^>]*)\/?>/gi)) {
      const ga = gm[1] ?? "";
      const name = xmlAttr(ga, "nameSpec") ?? xmlAttr(ga, "skillId") ?? "";
      if (!name) continue;
      const isSupport = /Support/i.test(xmlAttr(ga, "gemId") ?? "") || /Support/i.test(xmlAttr(ga, "skillId") ?? "") || /Support$/i.test(name);
      gems.push({
        name,
        level: Number(xmlAttr(ga, "level") ?? 20) || 20,
        quality: Number(xmlAttr(ga, "quality") ?? 0) || 0,
        enabled: xmlAttr(ga, "enabled") !== "false",
        isSupport,
      });
    }
    if (gems.length) {
      skillGroups.push({
        label: label || gems[0]!.name,
        enabled,
        ...(slot ? { slot } : {}),
        ...(source ? { source } : {}),
        ...(weaponSets ? { weaponSets } : {}),
        ...(staleSetFlagOverlap ? { staleSetFlagOverlap: true } : {}),
        gems,
      });
      const activeGems = gems.filter((g) => g.enabled && !g.isSupport);
      const active =
        (mainActiveSkillIdx >= 1 ? activeGems[mainActiveSkillIdx - 1] : undefined) ??
        activeGems[0];
      if (active && socketIndex === mainSocketGroup) {
        mainSkill = active.name;
        mainSkillGroup = skillGroups.length - 1;
      }
    }
  }
  // Fallback when mainSocketGroup is missing or points at an empty group: first enabled active skill.
  if (mainSkillGroup === null) {
    const idx = skillGroups.findIndex((g) => g.enabled && g.gems.some((gm) => gm.enabled && !gm.isSupport));
    if (idx >= 0) {
      mainSkillGroup = idx;
      mainSkill = skillGroups[idx]!.gems.find((gm) => gm.enabled && !gm.isSupport)!.name;
    }
  }

  // Parse items + slot assignments (respecting activeItemSet when present)
  const itemsBlockMatch = xml.match(/<Items\b([^>]*)>([\s\S]*?)<\/Items>/i);
  const itemsAttrs = itemsBlockMatch?.[1] ?? "";
  const activeItemSet = itemsBlockMatch ? xmlAttr(itemsAttrs, "activeItemSet") : null;
  const itemsSection = itemsBlockMatch?.[2] ?? xml;
  const itemById = new Map<string, string>();
  for (const im of itemsSection.matchAll(/<Item\b([^>]*)>([\s\S]*?)<\/Item>/gi)) {
    const id = xmlAttr(im[1] ?? "", "id");
    if (id) {
      itemById.set(id, im[2]!.trim());
    }
  }
  const itemSets = [...itemsSection.matchAll(/<ItemSet\b([^>]*)>([\s\S]*?)<\/ItemSet>/gi)];
  const chosenItemSet = itemSets.length
    ? (itemSets.find((m) => activeItemSet && xmlAttr(m[1] ?? "", "id") === activeItemSet) ?? itemSets[0]!)
    : null;
  const slotSource = chosenItemSet ? chosenItemSet[2]! : itemsSection;
  const rawWeaponSet = Number(
    xmlAttr(chosenItemSet?.[1] ?? "", "weaponSet") ?? xmlAttr(itemsAttrs, "weaponSet") ?? "",
  );
  const useSecondWeaponSet =
    rawWeaponSet === 2 ||
    xmlAttr(chosenItemSet?.[1] ?? "", "useSecondWeaponSet") === "true" ||
    xmlAttr(itemsAttrs, "useSecondWeaponSet") === "true";
  const activeWeaponSet: 1 | 2 | 3 =
    rawWeaponSet === 3 ? 3 : rawWeaponSet === 2 || useSecondWeaponSet ? 2 : 1;

  const rawSlots: Array<{ slot: string; itemId: string | null }> = [];
  for (const sl of slotSource.matchAll(/<Slot\b([^>]*)\/?>/gi)) {
    const attrs = sl[1] ?? "";
    const slot = xmlAttr(attrs, "name");
    const itemId = xmlAttr(attrs, "itemId");
    if (!slot) continue;
    rawSlots.push({ slot, itemId });
  }

  const hasEquippedSlot = (slotName: string) =>
    rawSlots.some((s) => s.slot === slotName && s.itemId && s.itemId !== "0" && itemById.has(s.itemId));
  const hasSet1Weapon = hasEquippedSlot("Weapon 1") || hasEquippedSlot("Weapon 2");
  const activeAltSuffix = activeWeaponSet === 3 ? " Set 3" : activeWeaponSet === 2 ? " Swap" : null;
  const activeAltW1 = activeAltSuffix ? `Weapon 1${activeAltSuffix}` : null;
  const activeAltW2 = activeAltSuffix ? `Weapon 2${activeAltSuffix}` : null;
  const hasActiveAltWeapon = Boolean(
    activeAltW1 && activeAltW2 && (hasEquippedSlot(activeAltW1) || hasEquippedSlot(activeAltW2)),
  );
  // When Weapon Set 2 or 3 is active and Weapon Set 1 has no equipped weapons (e.g., crossbow in Weapon 1 Swap),
  // that active set's weapon slots are the primary active weapon slots rather than swap slots.
  const swapSetIsPrimary = activeWeaponSet !== 1 && !hasSet1Weapon && hasActiveAltWeapon;

  const items: PobItemSlot[] = [];
  const emptySlots: string[] = [];
  for (const { slot, itemId } of rawSlots) {
    const isSwapSlotName = /\b(?:Swap|Set 3)$/i.test(slot);
    const isSwap = swapSetIsPrimary
      ? slot !== activeAltW1 && slot !== activeAltW2 && (slot === "Weapon 1" || slot === "Weapon 2" || isSwapSlotName)
      : isSwapSlotName;
    if (!itemId || itemId === "0") {
      emptySlots.push(slot);
      continue;
    }
    const raw = itemById.get(itemId);
    if (!raw) continue;
    const parsed = parseRawPobItem(raw, slot);
    items.push({
      slot,
      name: parsed.name,
      base: parsed.base,
      rarity: parsed.rarity,
      raw,
      itemId,
      ilvl: parsed.ilvl,
      quality: parsed.quality,
      sockets: parsed.sockets,
      corrupted: parsed.corrupted,
      twiceCorrupted: parsed.twiceCorrupted,
      runes: parsed.runes,
      implicits: parsed.implicits,
      explicits: parsed.explicits,
      isSwap,
    });
  }

  // Parse passive tree + socketed tree jewels (respecting 1-indexed activeSpec on <Tree activeSpec="...">)
  const passiveNodeIds: number[] = [];
  const jewels: PobJewelSlot[] = [];
  const treeMatch = xml.match(/<Tree\b([^>]*)>([\s\S]*?)<\/Tree>/i);
  const activeSpecIdx = Math.max(1, Number(treeMatch ? (xmlAttr(treeMatch[1] ?? "", "activeSpec") ?? 1) : 1) || 1);
  const treeSection = treeMatch?.[2] ?? xml;
  const specs = [...treeSection.matchAll(/<Spec\b([^>]*?)(?:\/>|>([\s\S]*?)<\/Spec>)/gi)];
  const chosenSpec = specs[activeSpecIdx - 1] ?? specs[0];
  const chosenSpecAttrs = chosenSpec?.[1] ?? "";
  const treeVersion = xmlAttr(chosenSpecAttrs, "treeVersion") ?? undefined;
  const rawSpecClassId = xmlAttr(chosenSpecAttrs, "classId") ?? xmlAttr(chosenSpecAttrs, "classInternalId");
  const specClassId = rawSpecClassId !== null && Number.isFinite(Number(rawSpecClassId)) ? Number(rawSpecClassId) : undefined;
  const rawSpecAscendClassId = xmlAttr(chosenSpecAttrs, "ascendClassId");
  const specAscendClassId =
    rawSpecAscendClassId !== null && Number.isFinite(Number(rawSpecAscendClassId))
      ? Number(rawSpecAscendClassId)
      : undefined;
  const nodesAttr = chosenSpec ? xmlAttr(chosenSpecAttrs, "nodes") : null;
  if (nodesAttr) {
    for (const part of nodesAttr.split(",")) {
      const n = Number(part);
      if (Number.isFinite(n) && n > 0) passiveNodeIds.push(n);
    }
  }
  const specBody = chosenSpec?.[2] ?? "";
  const variantOverrides: Record<number, number> = {};
  const weaponSet1NodeIds: number[] = [];
  const weaponSet2NodeIds: number[] = [];
  const weaponSet3NodeIds: number[] = [];
  if (specBody) {
    const parseNodeIdList = (rawNodes: string | null): number[] => {
      if (!rawNodes) return [];
      const ids: number[] = [];
      for (const part of rawNodes.split(",")) {
        const n = Number(part.trim());
        if (Number.isFinite(n) && n > 0) ids.push(n);
      }
      return ids;
    };
    for (const ws1 of specBody.matchAll(/<WeaponSet1\b([^>]*)\/?>/gi)) {
      weaponSet1NodeIds.push(...parseNodeIdList(xmlAttr(ws1[1] ?? "", "nodes")));
    }
    for (const ws2 of specBody.matchAll(/<WeaponSet2\b([^>]*)\/?>/gi)) {
      weaponSet2NodeIds.push(...parseNodeIdList(xmlAttr(ws2[1] ?? "", "nodes")));
    }
    for (const ws3 of specBody.matchAll(/<WeaponSet3\b([^>]*)\/?>/gi)) {
      weaponSet3NodeIds.push(...parseNodeIdList(xmlAttr(ws3[1] ?? "", "nodes")));
    }

    const overridesBlock = specBody.match(/<Overrides\b[^>]*>([\s\S]*?)<\/Overrides>/i)?.[1] ?? "";
    for (const vo of overridesBlock.matchAll(/<VariantOverride\b([^>]*)\/?>/gi)) {
      const va = vo[1] ?? "";
      const nodeId = Number(xmlAttr(va, "nodeId") ?? 0);
      const effectId = Number(xmlAttr(va, "effectId") ?? 0);
      if (Number.isFinite(nodeId) && nodeId > 0 && Number.isFinite(effectId) && effectId > 0) {
        variantOverrides[nodeId] = effectId;
      }
    }

    const socketsBlock = specBody.match(/<Sockets\b[^>]*>([\s\S]*?)<\/Sockets>/i)?.[1] ?? "";
    const socketByNodeId = new Map<number, PobJewelSlot>();
    for (const sk of socketsBlock.matchAll(/<Socket\b([^>]*)\/?>/gi)) {
      const sa = sk[1] ?? "";
      const itemId = xmlAttr(sa, "itemId");
      const nodeId = Number(xmlAttr(sa, "nodeId") ?? 0);
      if (!itemId || itemId === "0" || !Number.isFinite(nodeId) || nodeId <= 0) continue;
      const raw = itemById.get(itemId);
      if (!raw) continue;
      const parsed = parseRawPobItem(raw, `Jewel #${itemId}`);
      socketByNodeId.set(nodeId, {
        nodeId,
        itemId,
        name: parsed.name,
        base: parsed.base,
        rarity: parsed.rarity,
        ilvl: parsed.ilvl,
        corrupted: parsed.corrupted,
        implicits: parsed.implicits,
        explicits: parsed.explicits,
        raw,
      });
    }
    jewels.push(...socketByNodeId.values());
  }

  return {
    className,
    ascendancy,
    level,
    mainSkill,
    mainSkillGroup,
    ...(treeVersion ? { treeVersion } : {}),
    ...(specClassId !== undefined ? { specClassId } : {}),
    ...(specAscendClassId !== undefined ? { specAscendClassId } : {}),
    ...(Object.keys(variantOverrides).length > 0 ? { variantOverrides } : {}),
    stats,
    config,
    configPlaceholders,
    configNumbers,
    ...(Object.keys(questConfig).length > 0 ? { questConfig } : {}),
    ...(questRewardNote ? { questRewardNote } : {}),
    customMods,
    items,
    emptySlots,
    jewels,
    useSecondWeaponSet,
    activeWeaponSet,
    skillGroups,
    ...(removedSkillGroups.length > 0 ? { removedSkillGroups } : {}),
    passiveNodeIds,
    ...(weaponSet1NodeIds.length > 0 ? { weaponSet1NodeIds: [...new Set(weaponSet1NodeIds)] } : {}),
    ...(weaponSet2NodeIds.length > 0 ? { weaponSet2NodeIds: [...new Set(weaponSet2NodeIds)] } : {}),
    ...(weaponSet3NodeIds.length > 0 ? { weaponSet3NodeIds: [...new Set(weaponSet3NodeIds)] } : {}),
  };
}
