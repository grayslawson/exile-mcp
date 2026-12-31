import { deflateSync, inflateSync } from "node:zlib";
import { isElementNode, parse as txmlParse, stringify as txmlStringify, type TNode } from "txml/txml";
import { applyCampaignQuestRewards } from "./quests.js";

export type PobXmlNode = TNode;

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
  prefixCount?: number;
  suffixCount?: number;
  fracturedMods?: string[];
  craftedMods?: string[];
  desecratedMods?: string[];
  customMods?: string[];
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

export function unwrapBuildInput(raw: string): string {
  let s = raw.replace(/^\uFEFF+/, "").trim();
  for (let i = 0; i < 6; i++) {
    const prev = s;
    const fence = s.match(/^(?:```|~~~)[^\r\n]*\r?\n([\s\S]*?)\r?\n?(?:```|~~~)$/);
    if (fence) {
      s = fence[1]!.trim();
    } else if (
      (s.startsWith("```") && s.endsWith("```") && s.length > 6) ||
      (s.startsWith("~~~") && s.endsWith("~~~") && s.length > 6)
    ) {
      s = s.slice(3, -3).trim();
    } else if (s.startsWith("`") && s.endsWith("`") && s.length > 2) {
      s = s.slice(1, -1).trim();
    } else if (
      (s.startsWith('"') && s.endsWith('"') && s.length > 2) ||
      (s.startsWith("'") && s.endsWith("'") && s.length > 2) ||
      (s.startsWith("\u201c") && s.endsWith("\u201d") && s.length > 2) ||
      (s.startsWith("\u2018") && s.endsWith("\u2019") && s.length > 2)
    ) {
      s = s.slice(1, -1).trim();
    }
    s = s.replace(/^\uFEFF+/, "").trim();
    if (s === prev) break;
  }
  return s;
}

const FENCED_BLOCK_RE = /(?:```|~~~)[^\r\n]*\r?\n([\s\S]*?)\r?\n?(?:```|~~~)/g;
const EMBEDDED_POB_XML_RE = /(?:<\?xml\b[^>]*>\s*)?<PathOfBuilding2?\b[\s\S]*?<\/PathOfBuilding2?>/i;
const EMBEDDED_POB_CODE_RE = /(?:^|[\s:(["'`\u201c\u2018])(e[AFJN][A-Za-z0-9+/_-]{16,}=*)(?=$|[\s.,;:!?)\]"'`\u201d\u2019])/g;
const BASE64_LINE_RE = /^[A-Za-z0-9+/_=-]+$/;

function tryInflatePobBase64(candidate: string): string | null {
  const b64 = candidate.replace(/\s+/g, "").replace(/-/g, "+").replace(/_/g, "/");
  if (!b64) return null;
  try {
    const xml = inflateSync(Buffer.from(b64, "base64"), { maxOutputLength: 10 * 1024 * 1024 }).toString("utf8");
    return /<PathOfBuilding2?\b/i.test(xml) ? xml : null;
  } catch {
    return null;
  }
}

export function decodePobCodeToXml(codeOrXml: string): string {
  const s = unwrapBuildInput(codeOrXml);
  if (s.startsWith("<")) return s;
  const b64 = s.replace(/\s+/g, "").replace(/-/g, "+").replace(/_/g, "/");
  let directErr: unknown;
  try {
    return inflateSync(Buffer.from(b64, "base64"), { maxOutputLength: 10 * 1024 * 1024 }).toString("utf8");
  } catch (err) {
    directErr = err;
  }

  // Fallback 1: fenced code block embedded inside surrounding prose
  for (const m of s.matchAll(FENCED_BLOCK_RE)) {
    const inner = unwrapBuildInput(m[1]!);
    if (inner.startsWith("<") && /<PathOfBuilding2?\b/i.test(inner)) return inner;
    const inflated = tryInflatePobBase64(inner);
    if (inflated) return inflated;
  }

  // Fallback 2: raw <PathOfBuilding2> XML embedded inside prose
  const xmlMatch = s.match(EMBEDDED_POB_XML_RE);
  if (xmlMatch) return xmlMatch[0]!;

  // Fallback 3: single-token PoB2 export code (zlib-deflated base64 starting with "eN") inside prose
  for (const m of s.matchAll(EMBEDDED_POB_CODE_RE)) {
    const inflated = tryInflatePobBase64(m[1]!);
    if (inflated) return inflated;
  }

  // Fallback 4: line-wrapped PoB2 export code block embedded inside prose
  const lines = s.split(/\r?\n/).map((l) => l.trim());
  for (let i = 0; i < lines.length; i++) {
    if (!/^e[AFJN][A-Za-z0-9+/_-]{12,}$/.test(lines[i]!)) continue;
    const chunks = [lines[i]!];
    for (let j = i + 1; j < lines.length; j++) {
      if (!BASE64_LINE_RE.test(lines[j]!)) break;
      chunks.push(lines[j]!);
    }
    const inflated = tryInflatePobBase64(chunks.join(""));
    if (inflated) return inflated;
  }

  throw directErr;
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

/**
 * Preprocesses PoB2 XML (`escapeQuotedGtInXmlTags` then `stripXmlCommentsAndNotes`)
 * and parses it into a `txml` element AST with strict XML self-closing semantics
 * (`selfClosingTags: []` so PoB2 `<Input>` tags are not treated as HTML void elements).
 */
export function parsePobXml(codeOrXml: string): PobXmlNode[] {
  const preprocessed = stripXmlCommentsAndNotes(escapeQuotedGtInXmlTags(decodePobCodeToXml(codeOrXml)));
  if (!preprocessed.trim()) return [];
  return txmlParse(preprocessed, {
    selfClosingTags: [],
    decodeEntities: true,
    skipXmlDeclaration: true,
    keepWhitespace: true,
  }).filter(isElementNode);
}

/** Returns direct element children of a node (or root node list), optionally filtered by case-insensitive tag name. */
export function getXmlChildren(parent: PobXmlNode | ReadonlyArray<PobXmlNode>, tagName?: string): PobXmlNode[] {
  const list = Array.isArray(parent) ? parent : (parent as PobXmlNode).children.filter(isElementNode);
  if (!tagName) return list;
  const target = tagName.toLowerCase();
  return list.filter((child) => child.tagName.toLowerCase() === target);
}

/** Walks all element nodes in document order (depth-first). */
function forEachXmlElement(root: PobXmlNode | ReadonlyArray<PobXmlNode>, visit: (node: PobXmlNode) => void): void {
  const stack: PobXmlNode[] = Array.isArray(root) ? [...root].reverse() : [root as PobXmlNode];
  while (stack.length > 0) {
    const cur = stack.pop()!;
    visit(cur);
    for (let i = cur.children.length - 1; i >= 0; i--) {
      const child = cur.children[i];
      if (child !== undefined && isElementNode(child)) {
        stack.push(child);
      }
    }
  }
}

/** Finds the first element (depth-first) matching a case-insensitive tag name. */
export function findXmlElement(root: PobXmlNode | ReadonlyArray<PobXmlNode>, tagName: string): PobXmlNode | undefined {
  const target = tagName.toLowerCase();
  const stack: PobXmlNode[] = Array.isArray(root) ? [...root].reverse() : [root as PobXmlNode];
  while (stack.length > 0) {
    const cur = stack.pop()!;
    if (cur.tagName.toLowerCase() === target) return cur;
    for (let i = cur.children.length - 1; i >= 0; i--) {
      const child = cur.children[i];
      if (child !== undefined && isElementNode(child)) {
        stack.push(child);
      }
    }
  }
  return undefined;
}

/** Finds all elements (depth-first, document order) matching a case-insensitive tag name. */
export function findAllXmlElements(root: PobXmlNode | ReadonlyArray<PobXmlNode>, tagName: string): PobXmlNode[] {
  const target = tagName.toLowerCase();
  const out: PobXmlNode[] = [];
  forEachXmlElement(root, (node) => {
    if (node.tagName.toLowerCase() === target) out.push(node);
  });
  return out;
}

/** Reads an attribute value (case-insensitive, already entity-decoded by `txml`) from a parsed element node. */
export function getXmlAttr(node: PobXmlNode | undefined, name: string): string | null {
  if (!node) return null;
  if (Object.prototype.hasOwnProperty.call(node.attributes, name)) {
    const exact = node.attributes[name];
    return exact ?? null;
  }
  const target = name.toLowerCase();
  for (const [k, v] of Object.entries(node.attributes)) {
    if (k.toLowerCase() === target) return v ?? null;
  }
  return null;
}

/** Serializes an element's children back to raw XML text (preserving nested tags such as `<ModRange/>` and XML entities). */
export function getXmlInnerRaw(node: PobXmlNode): string {
  return txmlStringify(node.children, { keepWhitespace: true, encodeEntities: true }).trim();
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
  prefixCount?: number;
  suffixCount?: number;
  fracturedMods: string[];
  craftedMods: string[];
  desecratedMods: string[];
  customMods: string[];
}

function stripAllPobTags(line: string): string {
  return line.replace(/\{[^}]*\}/g, "").replace(/\s+/g, " ").trim();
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
  let sawPrefixHeader = false;
  let sawSuffixHeader = false;
  let headerPrefixCount = 0;
  let headerSuffixCount = 0;
  let headerPrefixNoneCount = 0;
  let headerSuffixNoneCount = 0;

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
    if (/^Prefix:/i.test(line)) {
      sawPrefixHeader = true;
      const val = line.replace(/^Prefix:\s*/i, "").trim();
      if (/^none$/i.test(val)) headerPrefixNoneCount++;
      else if (val) headerPrefixCount++;
      seenMetaAfterRarity = true;
      continue;
    }
    if (/^Suffix:/i.test(line)) {
      sawSuffixHeader = true;
      const val = line.replace(/^Suffix:\s*/i, "").trim();
      if (/^none$/i.test(val)) headerSuffixNoneCount++;
      else if (val) headerSuffixCount++;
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
  const fracturedMods: string[] = [];
  const craftedMods: string[] = [];
  const desecratedMods: string[] = [];
  const customMods: string[] = [];
  let modPrefixCount = 0;
  let modSuffixCount = 0;
  let customPrefixCount = 0;
  let customSuffixCount = 0;

  if (implicitsLineIdx >= 0) {
    const modEntries: Array<{ raw: string; cleaned: string }> = [];
    for (let i = implicitsLineIdx + 1; i < lines.length; i++) {
      const line = lines[i]!;
      if (ITEM_STATUS_LINE_RE.test(line) || ITEM_META_LINE_RE.test(line)) continue;
      const cleaned = cleanPobModLine(line);
      if (cleaned) modEntries.push({ raw: line, cleaned });
    }
    const impN = Math.max(0, Math.min(implicitsCount, modEntries.length));
    for (const entry of modEntries.slice(0, impN)) {
      implicits.push(entry.cleaned);
    }
    for (const entry of modEntries.slice(impN)) {
      explicits.push(entry.cleaned);
      const hasPrefix = /\{prefix\}/i.test(entry.raw);
      const hasSuffix = /\{suffix\}/i.test(entry.raw);
      const hasCustom = /\{custom\}/i.test(entry.raw);
      if (hasPrefix) {
        modPrefixCount++;
        if (hasCustom) customPrefixCount++;
      }
      if (hasSuffix) {
        modSuffixCount++;
        if (hasCustom) customSuffixCount++;
      }
      const plain = stripAllPobTags(entry.raw);
      if (plain) {
        if (/\{fractured\}/i.test(entry.raw)) fracturedMods.push(plain);
        if (/\{crafted\}/i.test(entry.raw)) craftedMods.push(plain);
        if (/\{desecrated\}/i.test(entry.raw)) desecratedMods.push(plain);
        if (hasCustom) customMods.push(plain);
      }
    }
  }

  // PoB2 emits dummy `Prefix: None` / `Suffix: None` when an explicit affix is serialized with `{custom}`
  // (e.g. Essence of the Breach `{prefix}{fractured}{custom}20% to Maximum Quality`). Fill those slots using
  // `{prefix}{custom}` / `{suffix}{custom}` counts rather than raw `{prefix}` line counts so 2-line hybrid
  // affixes (e.g. % Phys + Accuracy) are never double-counted.
  const prefixCount = sawPrefixHeader
    ? headerPrefixCount + Math.min(headerPrefixNoneCount, customPrefixCount)
    : modPrefixCount > 0
      ? modPrefixCount
      : undefined;
  const suffixCount = sawSuffixHeader
    ? headerSuffixCount + Math.min(headerSuffixNoneCount, customSuffixCount)
    : modSuffixCount > 0
      ? modSuffixCount
      : undefined;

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
    ...(prefixCount !== undefined ? { prefixCount } : {}),
    ...(suffixCount !== undefined ? { suffixCount } : {}),
    fracturedMods,
    craftedMods,
    desecratedMods,
    customMods,
  };
}

function parseConfigEntries(
  scope: PobXmlNode | ReadonlyArray<PobXmlNode>,
  tagName: "Input" | "Placeholder",
): Record<string, string | boolean | number> {
  const out: Record<string, string | boolean | number> = {};
  for (const el of findAllXmlElements(scope, tagName)) {
    const k = getXmlAttr(el, "name");
    if (!k) continue;
    const boolVal = getXmlAttr(el, "boolean");
    const numVal = getXmlAttr(el, "number");
    const strVal = getXmlAttr(el, "string");
    if (boolVal !== null) out[k] = boolVal === "true";
    else if (numVal !== null) out[k] = Number(numVal);
    else if (strVal !== null) out[k] = strVal;
  }
  return out;
}

function parseSkillWeaponSets(skillEl: PobXmlNode): { weaponSets?: Array<1 | 2 | 3>; staleSetFlagOverlap?: boolean } {
  const sets = new Set<1 | 2 | 3>();
  const wsAttr = getXmlAttr(skillEl, "weaponSet");
  if (wsAttr) {
    for (const part of wsAttr.split(/[,\s]+/)) {
      const n = Number(part.trim());
      if (n === 1 || n === 2 || n === 3) sets.add(n);
    }
  }
  const explicitSet1True = getXmlAttr(skillEl, "set1") === "true";
  const explicitSet2True = getXmlAttr(skillEl, "set2") === "true";
  const explicitWeaponSet1True = getXmlAttr(skillEl, "weaponSet1") === "true";
  const explicitWeaponSet2True = getXmlAttr(skillEl, "weaponSet2") === "true";
  const staleSetFlagOverlap =
    (explicitSet1True && explicitSet2True) ||
    (explicitWeaponSet1True && explicitWeaponSet2True);
  for (const n of [1, 2, 3] as const) {
    if (
      getXmlAttr(skillEl, `set${n}`) === "true" ||
      getXmlAttr(skillEl, `weaponSet${n}`) === "true" ||
      getXmlAttr(skillEl, `useWeaponSet${n}`) === "true" ||
      getXmlAttr(skillEl, `enableSet${n}`) === "true" ||
      getXmlAttr(skillEl, `enableGlobal${n}`) === "true"
    ) {
      sets.add(n);
    }
  }
  // If any explicit false flag appears without true flags, infer the enabled complement.
  if (sets.size === 0) {
    const falseFlags = ([1, 2, 3] as const).filter(
      (n) =>
        getXmlAttr(skillEl, `set${n}`) === "false" ||
        getXmlAttr(skillEl, `weaponSet${n}`) === "false" ||
        getXmlAttr(skillEl, `useWeaponSet${n}`) === "false" ||
        getXmlAttr(skillEl, `enableSet${n}`) === "false" ||
        getXmlAttr(skillEl, `enableGlobal${n}`) === "false",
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
  const ast = parsePobXml(codeOrXml);
  const buildEl = findXmlElement(ast, "Build");
  const className = getXmlAttr(buildEl, "className") ?? "Unknown";
  const ascendancy = getXmlAttr(buildEl, "ascendClassName") ?? "None";
  const level = Number(getXmlAttr(buildEl, "level") ?? 1) || 1;

  const stats: Record<string, number> = {};
  forEachXmlElement(ast, (el) => {
    const tag = el.tagName.toLowerCase();
    if (tag !== "playerstat" && tag !== "minionstat") return;
    const key = getXmlAttr(el, "stat");
    const rawVal = getXmlAttr(el, "value");
    if (!key || rawVal === null) return;
    const val = Number(rawVal);
    if (!Number.isFinite(val)) return;
    // Prefer non-zero stat values if both PlayerStat and MinionStat emit the same key
    if (stats[key] === undefined || (stats[key] === 0 && val !== 0)) {
      stats[key] = val;
    }
  });

  // Respect activeConfigSet when <ConfigSet> elements exist; otherwise fall back to <Config> body or full AST.
  const configEl = findXmlElement(ast, "Config");
  const activeConfigSet = getXmlAttr(configEl, "activeConfigSet");
  const configSets = configEl ? getXmlChildren(configEl, "ConfigSet") : [];
  const configScope: PobXmlNode | ReadonlyArray<PobXmlNode> = configSets.length
    ? (configSets.find((cs) => activeConfigSet && getXmlAttr(cs, "id") === activeConfigSet) ?? configSets[0]!)
    : (configEl ?? ast);

  const config = parseConfigEntries(configScope, "Input");
  const configPlaceholders = parseConfigEntries(configScope, "Placeholder");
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
  const mainSocketGroup = Number(getXmlAttr(buildEl, "mainSocketGroup") ?? 0) || 0;
  const skillsEl = findXmlElement(ast, "Skills");
  const activeSkillSet = getXmlAttr(skillsEl, "activeSkillSet");
  const skillSets = skillsEl ? getXmlChildren(skillsEl, "SkillSet") : [];
  const skillScope: PobXmlNode | ReadonlyArray<PobXmlNode> = skillSets.length
    ? (skillSets.find((ss) => activeSkillSet && getXmlAttr(ss, "id") === activeSkillSet) ?? skillSets[0]!)
    : (skillsEl ?? ast);

  const skillGroups: PobSkillGroup[] = [];
  const removedSkillGroups: PobRemovedSkillGroup[] = [];
  let mainSkill: string | null = null;
  let mainSkillGroup: number | null = null;
  let socketIndex = 0;
  for (const skillEl of findAllXmlElements(skillScope, "Skill")) {
    socketIndex++;
    if (getXmlAttr(skillEl, "removed") === "true") {
      const removedLabel = getXmlAttr(skillEl, "label") ?? "";
      const removedSlot = getXmlAttr(skillEl, "slot") ?? undefined;
      const removedSource = getXmlAttr(skillEl, "source") ?? undefined;
      const removedGems: string[] = [];
      for (const gemEl of findAllXmlElements(skillEl, "Gem")) {
        const name = getXmlAttr(gemEl, "nameSpec") ?? getXmlAttr(gemEl, "skillId") ?? "";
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
    const enabled = getXmlAttr(skillEl, "enabled") !== "false";
    const label = getXmlAttr(skillEl, "label") ?? "";
    const slot = getXmlAttr(skillEl, "slot") ?? undefined;
    const source = getXmlAttr(skillEl, "source") ?? undefined;
    const { weaponSets, staleSetFlagOverlap } = parseSkillWeaponSets(skillEl);
    const mainActiveSkillIdx = Math.max(0, Number(getXmlAttr(skillEl, "mainActiveSkill") ?? 0) || 0);
    const gems: PobSkillGroup["gems"] = [];
    for (const gemEl of findAllXmlElements(skillEl, "Gem")) {
      const name = getXmlAttr(gemEl, "nameSpec") ?? getXmlAttr(gemEl, "skillId") ?? "";
      if (!name) continue;
      const isSupport =
        /Support/i.test(getXmlAttr(gemEl, "gemId") ?? "") ||
        /Support/i.test(getXmlAttr(gemEl, "skillId") ?? "") ||
        /Support$/i.test(name);
      gems.push({
        name,
        level: Number(getXmlAttr(gemEl, "level") ?? 20) || 20,
        quality: Number(getXmlAttr(gemEl, "quality") ?? 0) || 0,
        enabled: getXmlAttr(gemEl, "enabled") !== "false",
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
  const itemsEl = findXmlElement(ast, "Items");
  const activeItemSet = getXmlAttr(itemsEl, "activeItemSet");
  const itemsScope: PobXmlNode | ReadonlyArray<PobXmlNode> = itemsEl ?? ast;
  const itemById = new Map<string, string>();
  for (const itemEl of findAllXmlElements(itemsScope, "Item")) {
    const id = getXmlAttr(itemEl, "id");
    if (id) {
      itemById.set(id, getXmlInnerRaw(itemEl));
    }
  }
  const itemSets = getXmlChildren(itemsScope, "ItemSet");
  const chosenItemSet = itemSets.length
    ? (itemSets.find((s) => activeItemSet && getXmlAttr(s, "id") === activeItemSet) ?? itemSets[0]!)
    : undefined;
  const slotScope: PobXmlNode | ReadonlyArray<PobXmlNode> = chosenItemSet ?? itemsScope;
  const rawWeaponSet = Number(
    getXmlAttr(chosenItemSet, "weaponSet") ?? getXmlAttr(itemsEl, "weaponSet") ?? "",
  );
  const useSecondWeaponSet =
    rawWeaponSet === 2 ||
    getXmlAttr(chosenItemSet, "useSecondWeaponSet") === "true" ||
    getXmlAttr(itemsEl, "useSecondWeaponSet") === "true";
  const activeWeaponSet: 1 | 2 | 3 =
    rawWeaponSet === 3 ? 3 : rawWeaponSet === 2 || useSecondWeaponSet ? 2 : 1;

  const rawSlots: Array<{ slot: string; itemId: string | null }> = [];
  for (const slotEl of findAllXmlElements(slotScope, "Slot")) {
    const slot = getXmlAttr(slotEl, "name");
    const itemId = getXmlAttr(slotEl, "itemId");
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
      ...(parsed.prefixCount !== undefined ? { prefixCount: parsed.prefixCount } : {}),
      ...(parsed.suffixCount !== undefined ? { suffixCount: parsed.suffixCount } : {}),
      ...(parsed.fracturedMods.length > 0 ? { fracturedMods: parsed.fracturedMods } : {}),
      ...(parsed.craftedMods.length > 0 ? { craftedMods: parsed.craftedMods } : {}),
      ...(parsed.desecratedMods.length > 0 ? { desecratedMods: parsed.desecratedMods } : {}),
      ...(parsed.customMods.length > 0 ? { customMods: parsed.customMods } : {}),
      isSwap,
    });
  }

  // Parse passive tree + socketed tree jewels (respecting 1-indexed activeSpec on <Tree activeSpec="...">)
  const passiveNodeIds: number[] = [];
  const jewels: PobJewelSlot[] = [];
  const treeEl = findXmlElement(ast, "Tree");
  const activeSpecIdx = Math.max(1, Number(getXmlAttr(treeEl, "activeSpec") ?? 1) || 1);
  const treeScope: PobXmlNode | ReadonlyArray<PobXmlNode> = treeEl ?? ast;
  const specs = findAllXmlElements(treeScope, "Spec");
  const chosenSpec = specs[activeSpecIdx - 1] ?? specs[0];
  const treeVersion = getXmlAttr(chosenSpec, "treeVersion") ?? undefined;
  const rawSpecClassId = getXmlAttr(chosenSpec, "classId") ?? getXmlAttr(chosenSpec, "classInternalId");
  const specClassId = rawSpecClassId !== null && Number.isFinite(Number(rawSpecClassId)) ? Number(rawSpecClassId) : undefined;
  const rawSpecAscendClassId = getXmlAttr(chosenSpec, "ascendClassId");
  const specAscendClassId =
    rawSpecAscendClassId !== null && Number.isFinite(Number(rawSpecAscendClassId))
      ? Number(rawSpecAscendClassId)
      : undefined;
  const nodesAttr = getXmlAttr(chosenSpec, "nodes");
  if (nodesAttr) {
    for (const part of nodesAttr.split(",")) {
      const n = Number(part);
      if (Number.isFinite(n) && n > 0) passiveNodeIds.push(n);
    }
  }
  const variantOverrides: Record<number, number> = {};
  const weaponSet1NodeIds: number[] = [];
  const weaponSet2NodeIds: number[] = [];
  const weaponSet3NodeIds: number[] = [];
  if (chosenSpec) {
    const parseNodeIdList = (rawNodes: string | null): number[] => {
      if (!rawNodes) return [];
      const ids: number[] = [];
      for (const part of rawNodes.split(",")) {
        const n = Number(part.trim());
        if (Number.isFinite(n) && n > 0) ids.push(n);
      }
      return ids;
    };
    for (const ws1 of findAllXmlElements(chosenSpec, "WeaponSet1")) {
      weaponSet1NodeIds.push(...parseNodeIdList(getXmlAttr(ws1, "nodes")));
    }
    for (const ws2 of findAllXmlElements(chosenSpec, "WeaponSet2")) {
      weaponSet2NodeIds.push(...parseNodeIdList(getXmlAttr(ws2, "nodes")));
    }
    for (const ws3 of findAllXmlElements(chosenSpec, "WeaponSet3")) {
      weaponSet3NodeIds.push(...parseNodeIdList(getXmlAttr(ws3, "nodes")));
    }

    const overridesEl = findXmlElement(chosenSpec, "Overrides");
    for (const vo of findAllXmlElements(overridesEl ?? chosenSpec, "VariantOverride")) {
      const nodeId = Number(getXmlAttr(vo, "nodeId") ?? 0);
      const effectId = Number(getXmlAttr(vo, "effectId") ?? 0);
      if (Number.isFinite(nodeId) && nodeId > 0 && Number.isFinite(effectId) && effectId > 0) {
        variantOverrides[nodeId] = effectId;
      }
    }

    const socketsEl = findXmlElement(chosenSpec, "Sockets");
    if (socketsEl) {
      const socketByNodeId = new Map<number, PobJewelSlot>();
      for (const sk of findAllXmlElements(socketsEl, "Socket")) {
        const itemId = getXmlAttr(sk, "itemId");
        const nodeId = Number(getXmlAttr(sk, "nodeId") ?? 0);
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
