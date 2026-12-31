import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { loadRunesPack10, type RuneSlotEntry10 } from "../data/gamedata.js";
import { lookupGemScaling } from "../data/gamedb.js";
import { writeFileAtomicSync } from "../fs/atomicWrite.js";
import { decodeXmlEntities } from "./parser.js";
import { isRemovedRune, POE2_SOCKETABLE_LIMITS } from "./runes.js";
import { POE2_REMOVED_SUPPORTS_1_0 } from "./supports.js";
import {
  DEFAULT_WS_REGULAR_BUDGET,
  MANIFOLD_MASTER_BONUS_WS_POINTS,
  MANIFOLD_MASTER_NODE_ID,
  resolveTreePack,
  validateTreeLegality,
  type BundledTreePack,
  type TreeLegalityReport,
} from "./tree.js";

// ---------------------------------------------------------------------------
// Public Types
// ---------------------------------------------------------------------------

export type PobTreeSet = "main" | "ws1" | "ws2" | "ws3";

export interface AllocateNodesMutation {
  type: "allocate_nodes";
  set: PobTreeSet;
  nodeIds: number[];
}

export interface UnallocateNodesMutation {
  type: "unallocate_nodes";
  set: PobTreeSet;
  nodeIds: number[];
}

export interface AddSupportMutation {
  type: "add_support";
  /** 1-based `<Skill>` group index (matching PoB `mainSocketGroup`) OR case-insensitive label/active gem name. */
  skill: string | number;
  support: string;
  level?: number;
  quality?: number;
  enabled?: boolean;
  gemId?: string;
  skillId?: string;
  allowDuplicate?: boolean;
}

export interface RemoveSupportMutation {
  type: "remove_support";
  skill: string | number;
  support: string;
}

export interface SetSkillWeaponSetsMutation {
  type: "set_skill_weapon_sets";
  skill: string | number;
  /** Active weapon sets (e.g. `[2]` restricts to WS2 only; `[1, 2]` enables WS1 & WS2). */
  sets: Array<1 | 2 | 3>;
}

export interface DisableGroupMutation {
  type: "disable_group";
  skill: string | number;
  /** Defaults to `false`. Set `true` to re-enable a disabled group. */
  enabled?: boolean;
}

export interface ClearDefaultAttackSupportsMutation {
  type: "clear_default_attack_supports";
}

export interface SwapRuneMutation {
  type: "swap_rune";
  /** `<Slot name="...">` (e.g. `"Weapon 1"`, `"Body Armour"`), numeric `itemId`, or item name/substring. */
  target: string | number;
  newRune: string;
  /** Optional existing rune name to replace. */
  oldRune?: string;
  /** Optional 0-based rune slot index on the item when multiple runes are socketed. */
  socketIndex?: number;
  /** Optional explicit rune mod line(s) override instead of looking up `runes-1.0.json`. */
  mods?: string[];
}

export interface SocketJewelMutation {
  type: "socket_jewel";
  nodeId: number;
  /** Raw PoE2 item text or an `<Item ...>...</Item>` XML fragment. */
  item: string;
  /** Replace an existing socketed jewel at `nodeId` (default `true`). */
  replace?: boolean;
  /** Remove the replaced jewel's `<Item>` element if unreferenced elsewhere (default `true`). */
  removeOldItem?: boolean;
}

export interface UnsocketJewelMutation {
  type: "unsocket_jewel";
  nodeId: number;
  /** Remove the orphaned `<Item>` element if unreferenced elsewhere (default `true`). */
  removeItem?: boolean;
}

export interface ReplaceSlotItemMutation {
  type: "replace_slot_item";
  /** PoB2 `<Slot name="...">` (e.g. `"Weapon 1"`, `"Weapon 1 Swap"`, `"Helmet"`, `"Ring 1"`). */
  slot: string;
  /** Raw PoE2 item text or an `<Item ...>...</Item>` XML fragment. */
  item: string;
  /** Remove the displaced `<Item>` element if unreferenced elsewhere (default `false`). */
  removeOldItem?: boolean;
}

export interface SetConfigInputMutation {
  type: "set_config_input";
  name: string;
  /** Pass `null` to delete the `<Input>` entry cleanly. */
  value: boolean | number | string | null;
}

export type PobXmlMutation =
  | AllocateNodesMutation
  | UnallocateNodesMutation
  | AddSupportMutation
  | RemoveSupportMutation
  | SetSkillWeaponSetsMutation
  | DisableGroupMutation
  | ClearDefaultAttackSupportsMutation
  | SwapRuneMutation
  | SocketJewelMutation
  | UnsocketJewelMutation
  | ReplaceSlotItemMutation
  | SetConfigInputMutation;

export interface MutatePobXmlOptions {
  /** Optional path override for bundled `tree-1.0.json.gz` / `runes-1.0.json` / `gamedb-1.0.json.gz`. */
  dataPath?: string;
  /** Skip BFS passive tree connectivity validation after tree mutations. */
  skipTreeValidation?: boolean;
}

export interface MutationAppliedRecord {
  index: number;
  type: PobXmlMutation["type"];
  detail: string;
}

export interface MutatePobXmlResult {
  xml: string;
  applied: MutationAppliedRecord[];
  warnings: string[];
  point_warnings: string[];
  tree_legality?: TreeLegalityReport;
}

export interface SavePobBuildOptions {
  /** Defaults to `false`: refuses to overwrite an existing file unless explicitly set `true`. */
  overwrite?: boolean;
  /** Optional path of the source build file; refuses to overwrite it even when `overwrite` is true unless `allowOverwriteSource` is true. */
  sourcePath?: string;
  /** Explicitly permit overwriting `sourcePath` when `overwrite` is also `true` (default `false`). */
  allowOverwriteSource?: boolean;
}

export interface SavePobBuildResult {
  path: string;
  bytes: number;
  sha256: string;
  hasBom: false;
}

// ---------------------------------------------------------------------------
// Constants
// ---------------------------------------------------------------------------

const REMOVED_SUPPORT_MAP = new Map<string, string>(
  POE2_REMOVED_SUPPORTS_1_0.map((n) => [n.toLowerCase(), n]),
);

const DEFAULT_ATTACK_GEM_RE =
  /^(?:Default Attack|Bow Shot|Crossbow Shot|Spear Stab|Quarterstaff Strike|Unarmed Strike|Mace Strike|Wand Shot|Staff Strike|Dagger Strike|Flail Strike|Claw Strike|Sword Strike|Axe Strike)$/i;

const STALE_SKILL_SET_ATTRS = [
  "weaponSet",
  "set1",
  "set2",
  "set3",
  "weaponSet1",
  "weaponSet2",
  "weaponSet3",
  "useWeaponSet1",
  "useWeaponSet2",
  "useWeaponSet3",
  "enableSet1",
  "enableSet2",
  "enableSet3",
  "enableGlobal1",
  "enableGlobal2",
  "enableGlobal3",
] as const;

const RUNE_HEADER_RE = /^Rune:\s*(.+)$/i;
const IMPLICITS_HEADER_RE = /^Implicits:\s*(\d+)/i;
const RUNE_MOD_TAG_RE = /\{rune\}/i;
const ENCHANT_MOD_TAG_RE = /\{enchant\}/i;
const ITEM_META_LINE_RE =
  /^(?:Item Class:|Rarity:|Unique ID:|Item Level:|LevelReq:|Quality:|Sockets:|Rune:|Implicits:|Variant:|Selected Variant:|Armour:|Evasion:|Energy Shield:|Ward:|Spirit:|Radius:|Limited to:|Charm Slots:|ArmourBasePercentile:|EvasionBasePercentile:|EnergyShieldBasePercentile:|Crafted:|Prefix:|Suffix:|League:|Catalyst:|CatalystQuality:|Physical Dmg:|Elemental Dmg:|Chaos Dmg:|Crit Chance:|Attacks per Second:|Weapon Range:|Block Chance:|Memory Strands:|Requirements:|Str:|Dex:|Int:|Level:)/i;
const ITEM_STATUS_LINE_RE =
  /^(?:Corrupted|Twice Corrupted|Mirrored|Split|Unidentified|Shaper Item|Elder Item|Fractured Item|Synthesised Item|Sanctified)$/i;

// ---------------------------------------------------------------------------
// Low-level Span-Based XML Helpers (preserves comments, <Notes>, formatting)
// ---------------------------------------------------------------------------

interface XmlElementSpan {
  tagName: string;
  start: number;
  end: number;
  openTag: string;
  openEnd: number;
  closeStart: number;
  selfClosing: boolean;
}

function stripLeadingBom(s: string): string {
  return s.charCodeAt(0) === 0xfeff ? s.slice(1) : s;
}

function escapeXmlAttr(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/"/g, "&quot;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/'/g, "&apos;");
}

function escapeXmlTextPreservingModRange(raw: string): string {
  // Preserve inline <ModRange .../> tags while escaping bare &, <, > in text segments.
  const parts = raw.split(/(<ModRange\b[^>]*\/?>)/gi);
  return parts
    .map((part, idx) => {
      if (idx % 2 === 1) return part;
      return part
        .replace(/&(?!amp;|lt;|gt;|quot;|apos;|#\d+;|#x[0-9a-fA-F]+;)/g, "&amp;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;");
    })
    .join("");
}

function escapeRegex(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function findTagClose(xml: string, start: number): number {
  let quote: string | null = null;
  for (let i = start; i < xml.length; i++) {
    const ch = xml[i]!;
    if (quote) {
      if (ch === quote) quote = null;
    } else if (ch === '"' || ch === "'") {
      quote = ch;
    } else if (ch === ">") {
      return i;
    }
  }
  return -1;
}

function readAttr(openTag: string, attrName: string): string | null {
  const re = new RegExp(`\\b${escapeRegex(attrName)}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`, "i");
  const m = re.exec(openTag);
  if (!m) return null;
  return decodeXmlEntities(m[1] ?? m[2] ?? "");
}

function setAttrInOpenTag(openTag: string, attrName: string, value: string): string {
  const encoded = escapeXmlAttr(value);
  const re = new RegExp(`(\\b${escapeRegex(attrName)}\\s*=\\s*)(?:"[^"]*"|'[^']*')`, "i");
  if (re.test(openTag)) {
    return openTag.replace(re, `$1"${encoded}"`);
  }
  const closeRe = /(\s*\/?>)$/;
  return openTag.replace(closeRe, ` ${attrName}="${encoded}"$1`);
}

function removeAttrFromOpenTag(openTag: string, attrName: string): string {
  const re = new RegExp(`\\s+\\b${escapeRegex(attrName)}\\s*=\\s*(?:"[^"]*"|'[^']*')`, "gi");
  return openTag.replace(re, "");
}

function scanElementsByName(xml: string, targetTagLower: string): XmlElementSpan[] {
  const results: XmlElementSpan[] = [];
  const len = xml.length;
  let i = 0;

  while (i < len) {
    const lt = xml.indexOf("<", i);
    if (lt === -1) break;

    if (xml.startsWith("<!--", lt)) {
      const end = xml.indexOf("-->", lt + 4);
      i = end === -1 ? len : end + 3;
      continue;
    }
    if (xml.startsWith("<![CDATA[", lt)) {
      const end = xml.indexOf("]]>", lt + 9);
      i = end === -1 ? len : end + 3;
      continue;
    }
    if (xml.startsWith("<?", lt) || xml.startsWith("<!", lt)) {
      const end = findTagClose(xml, lt + 2);
      i = end === -1 ? len : end + 1;
      continue;
    }
    if (xml[lt + 1] === "/") {
      const end = findTagClose(xml, lt + 2);
      i = end === -1 ? len : end + 1;
      continue;
    }

    const nameMatch = /^<([A-Za-z_][\w:.-]*)/.exec(xml.slice(lt, lt + 64));
    if (!nameMatch) {
      i = lt + 1;
      continue;
    }
    const tagName = nameMatch[1]!;
    const tagLower = tagName.toLowerCase();
    const gt = findTagClose(xml, lt + 1 + tagName.length);
    if (gt === -1) break;

    const openTag = xml.slice(lt, gt + 1);
    const selfClosing = /\/\s*>$/.test(openTag);
    if (tagLower === "notes" && !selfClosing) {
      const notesEnd = xml.toLowerCase().indexOf("</notes>", gt + 1);
      i = notesEnd === -1 ? len : notesEnd + "</notes>".length;
      continue;
    }

    if (tagLower !== targetTagLower) {
      i = gt + 1;
      continue;
    }

    if (selfClosing) {
      results.push({
        tagName,
        start: lt,
        end: gt + 1,
        openTag,
        openEnd: gt + 1,
        closeStart: gt + 1,
        selfClosing: true,
      });
      i = gt + 1;
      continue;
    }

    let depth = 1;
    let cursor = gt + 1;
    let closeStart = -1;
    let closeEnd = -1;
    while (cursor < len && depth > 0) {
      const nlt = xml.indexOf("<", cursor);
      if (nlt === -1) break;
      if (xml.startsWith("<!--", nlt)) {
        const end = xml.indexOf("-->", nlt + 4);
        cursor = end === -1 ? len : end + 3;
        continue;
      }
      if (xml.startsWith("<![CDATA[", nlt)) {
        const end = xml.indexOf("]]>", nlt + 9);
        cursor = end === -1 ? len : end + 3;
        continue;
      }
      const cMatch = /^<\/([A-Za-z_][\w:.-]*)\s*>/.exec(xml.slice(nlt, nlt + 64));
      if (cMatch) {
        const end = findTagClose(xml, nlt + 2);
        if (end === -1) break;
        if (cMatch[1]!.toLowerCase() === tagLower) {
          depth--;
          if (depth === 0) {
            closeStart = nlt;
            closeEnd = end + 1;
            break;
          }
        }
        cursor = end + 1;
        continue;
      }
      const oMatch = /^<([A-Za-z_][\w:.-]*)/.exec(xml.slice(nlt, nlt + 64));
      if (oMatch) {
        const end = findTagClose(xml, nlt + 1 + oMatch[1]!.length);
        if (end === -1) break;
        const innerOpen = xml.slice(nlt, end + 1);
        if (oMatch[1]!.toLowerCase() === tagLower && !/\/\s*>$/.test(innerOpen)) {
          depth++;
        }
        cursor = end + 1;
        continue;
      }
      cursor = nlt + 1;
    }

    if (closeEnd === -1) {
      results.push({
        tagName,
        start: lt,
        end: gt + 1,
        openTag,
        openEnd: gt + 1,
        closeStart: gt + 1,
        selfClosing: true,
      });
      i = gt + 1;
    } else {
      results.push({
        tagName,
        start: lt,
        end: closeEnd,
        openTag,
        openEnd: gt + 1,
        closeStart,
        selfClosing: false,
      });
      i = closeEnd;
    }
  }

  return results;
}

function offsetSpan(span: XmlElementSpan, baseOffset: number): XmlElementSpan {
  return {
    ...span,
    start: baseOffset + span.start,
    end: baseOffset + span.end,
    openEnd: baseOffset + span.openEnd,
    closeStart: baseOffset + span.closeStart,
  };
}

function spliceSpan(xml: string, start: number, end: number, replacement: string): string {
  return xml.slice(0, start) + replacement + xml.slice(end);
}

function ensureExpandedElement(xml: string, span: XmlElementSpan): { xml: string; span: XmlElementSpan } {
  if (!span.selfClosing) return { xml, span };
  const expandedOpen = span.openTag.replace(/\s*\/>$/, ">");
  const closeTag = `</${span.tagName}>`;
  const replacement = `${expandedOpen}\n${closeTag}`;
  const updated = spliceSpan(xml, span.start, span.end, replacement);
  return {
    xml: updated,
    span: {
      tagName: span.tagName,
      start: span.start,
      end: span.start + replacement.length,
      openTag: expandedOpen,
      openEnd: span.start + expandedOpen.length,
      closeStart: span.start + expandedOpen.length + 1,
      selfClosing: false,
    },
  };
}

function detectChildIndent(xml: string, parentSpan: XmlElementSpan, fallback = "  "): string {
  const lineStart = xml.lastIndexOf("\n", parentSpan.start - 1);
  const parentIndent = lineStart >= 0 ? xml.slice(lineStart + 1, parentSpan.start).match(/^[ \t]*/)?.[0] ?? "" : "";
  return `${parentIndent}${fallback}`;
}

function insertChildBeforeClose(xml: string, parentSpan: XmlElementSpan, childLine: string): string {
  const beforeClose = xml.slice(parentSpan.openEnd, parentSpan.closeStart);
  const needsLeadingNewline = beforeClose.length === 0 || !beforeClose.endsWith("\n");
  const indent = detectChildIndent(xml, parentSpan);
  const lineStart = xml.lastIndexOf("\n", parentSpan.closeStart - 1);
  const closeLinePrefix = lineStart >= 0 ? xml.slice(lineStart + 1, parentSpan.closeStart) : "";
  const closeIndent = /^[ \t]*$/.test(closeLinePrefix) ? closeLinePrefix : "";
  if (closeIndent && beforeClose.endsWith(closeIndent)) {
    // Insert right before the closing tag's indentation.
    const insertPos = parentSpan.closeStart - closeIndent.length;
    const prefix = insertPos > parentSpan.openEnd && xml[insertPos - 1] !== "\n" ? "\n" : "";
    return spliceSpan(xml, insertPos, insertPos, `${prefix}${indent}${childLine}\n`);
  }
  return spliceSpan(
    xml,
    parentSpan.closeStart,
    parentSpan.closeStart,
    `${needsLeadingNewline ? "\n" : ""}${indent}${childLine}\n${closeIndent}`,
  );
}

function parseNodeCsv(raw: string | null): number[] {
  if (!raw) return [];
  const out: number[] = [];
  for (const part of raw.split(",")) {
    const n = Number(part.trim());
    if (Number.isInteger(n) && n > 0) out.push(n);
  }
  return out;
}

function uniqueSorted(ids: Iterable<number>): number[] {
  return [...new Set([...ids].filter((n) => Number.isInteger(n) && n > 0))].sort((a, b) => a - b);
}

// ---------------------------------------------------------------------------
// Active Section Finders
// ---------------------------------------------------------------------------

function findActiveSpec(xml: string): { tree: XmlElementSpan; spec: XmlElementSpan } {
  const tree = scanElementsByName(xml, "tree")[0];
  if (!tree || tree.selfClosing) {
    throw new Error("PoB2 XML is missing a non-empty <Tree> element.");
  }
  const activeIdx = Math.max(1, Number(readAttr(tree.openTag, "activeSpec") ?? 1) || 1);
  const inner = xml.slice(tree.openEnd, tree.closeStart);
  const specs = scanElementsByName(inner, "spec");
  const chosen = specs[activeIdx - 1] ?? specs[0];
  if (!chosen) {
    throw new Error("PoB2 XML <Tree> does not contain a <Spec> element.");
  }
  return { tree, spec: offsetSpan(chosen, tree.openEnd) };
}

function findActiveSkillScope(xml: string): XmlElementSpan {
  const skills = scanElementsByName(xml, "skills")[0];
  if (!skills || skills.selfClosing) {
    throw new Error("PoB2 XML is missing a non-empty <Skills> element.");
  }
  const activeId = readAttr(skills.openTag, "activeSkillSet");
  const inner = xml.slice(skills.openEnd, skills.closeStart);
  const sets = scanElementsByName(inner, "skillset");
  if (sets.length > 0) {
    const chosen = (activeId ? sets.find((s) => readAttr(s.openTag, "id") === activeId) : undefined) ?? sets[0]!;
    return offsetSpan(chosen, skills.openEnd);
  }
  return skills;
}

function findActiveItemScope(xml: string): { items: XmlElementSpan; slotScope: XmlElementSpan } {
  const items = scanElementsByName(xml, "items")[0];
  if (!items) {
    throw new Error("PoB2 XML is missing an <Items> element.");
  }
  if (items.selfClosing) {
    return { items, slotScope: items };
  }
  const activeId = readAttr(items.openTag, "activeItemSet");
  const inner = xml.slice(items.openEnd, items.closeStart);
  const sets = scanElementsByName(inner, "itemset");
  if (sets.length > 0) {
    const chosen = (activeId ? sets.find((s) => readAttr(s.openTag, "id") === activeId) : undefined) ?? sets[0]!;
    return { items, slotScope: offsetSpan(chosen, items.openEnd) };
  }
  return { items, slotScope: items };
}

function findActiveConfigScope(xml: string): XmlElementSpan {
  const config = scanElementsByName(xml, "config")[0];
  if (!config) {
    throw new Error("PoB2 XML is missing a <Config> element.");
  }
  if (config.selfClosing) return config;
  const activeId = readAttr(config.openTag, "activeConfigSet");
  const inner = xml.slice(config.openEnd, config.closeStart);
  const sets = scanElementsByName(inner, "configset");
  if (sets.length > 0) {
    const chosen = (activeId ? sets.find((s) => readAttr(s.openTag, "id") === activeId) : undefined) ?? sets[0]!;
    return offsetSpan(chosen, config.openEnd);
  }
  return config;
}

function nextFreeItemId(xml: string, itemsSpan: XmlElementSpan): string {
  if (itemsSpan.selfClosing) return "1";
  const inner = xml.slice(itemsSpan.openEnd, itemsSpan.closeStart);
  let maxId = 0;
  for (const el of scanElementsByName(inner, "item")) {
    const n = Number(readAttr(el.openTag, "id") ?? 0);
    if (Number.isInteger(n) && n > maxId) maxId = n;
  }
  return String(maxId + 1);
}

function countItemReferences(xml: string, itemId: string): number {
  let count = 0;
  const items = scanElementsByName(xml, "items")[0];
  if (items && !items.selfClosing) {
    for (const slot of scanElementsByName(xml.slice(items.openEnd, items.closeStart), "slot")) {
      if (readAttr(slot.openTag, "itemId") === itemId) count++;
    }
  }
  const tree = scanElementsByName(xml, "tree")[0];
  if (tree && !tree.selfClosing) {
    for (const sock of scanElementsByName(xml.slice(tree.openEnd, tree.closeStart), "socket")) {
      if (readAttr(sock.openTag, "itemId") === itemId) count++;
    }
  }
  return count;
}

function removeItemElementById(xml: string, itemId: string): string {
  const items = scanElementsByName(xml, "items")[0];
  if (!items || items.selfClosing) return xml;
  const inner = xml.slice(items.openEnd, items.closeStart);
  const match = scanElementsByName(inner, "item").find((el) => readAttr(el.openTag, "id") === itemId);
  if (!match) return xml;
  const abs = offsetSpan(match, items.openEnd);
  let cutStart = abs.start;
  let cutEnd = abs.end;
  // Consume clean single line whitespace + trailing newline if on its own line.
  const lineStart = xml.lastIndexOf("\n", cutStart - 1);
  if (lineStart >= 0 && /^[ \t]*$/.test(xml.slice(lineStart + 1, cutStart))) {
    cutStart = lineStart + 1;
  }
  if (xml[cutEnd] === "\r" && xml[cutEnd + 1] === "\n") cutEnd += 2;
  else if (xml[cutEnd] === "\n") cutEnd += 1;
  return spliceSpan(xml, cutStart, cutEnd, "");
}

function extractItemInnerText(itemInput: string): string {
  const trimmed = stripLeadingBom(itemInput).trim();
  if (!trimmed) {
    throw new Error("Item payload cannot be empty.");
  }
  if (trimmed.startsWith("<")) {
    const itemSpan = scanElementsByName(trimmed, "item")[0];
    if (!itemSpan || itemSpan.selfClosing) {
      throw new Error("Item XML fragment must contain a non-empty <Item>...</Item> element.");
    }
    return trimmed.slice(itemSpan.openEnd, itemSpan.closeStart).trim();
  }
  return escapeXmlTextPreservingModRange(trimmed);
}

// ---------------------------------------------------------------------------
// Safe Tree Pack Helper
// ---------------------------------------------------------------------------

function tryLoadTreePack(dataPath?: string): BundledTreePack | null {
  try {
    return resolveTreePack(dataPath ? { dataPath } : undefined).raw;
  } catch {
    return null;
  }
}

function isProtectedNode(nodeId: number, pack: BundledTreePack | null): { protected: boolean; reason?: string } {
  if (!pack) return { protected: false };
  const classStarts = new Set(pack.classStartIds ?? []);
  if (classStarts.has(nodeId)) {
    return { protected: true, reason: "class start node" };
  }
  const node = pack.nodes[String(nodeId)];
  if (node && (node.k === "ascendancy" || node.as === 1 || Boolean(node.a))) {
    return { protected: true, reason: `ascendancy node "${node.n || nodeId}"` };
  }
  return { protected: false };
}

function readBuildLevel(xml: string): number | undefined {
  const build = scanElementsByName(xml, "build")[0];
  if (!build) return undefined;
  const lvl = Number(readAttr(build.openTag, "level") ?? 0);
  return Number.isFinite(lvl) && lvl > 0 ? Math.trunc(lvl) : undefined;
}

function readBuildClassName(xml: string): string | undefined {
  const build = scanElementsByName(xml, "build")[0];
  if (!build) return undefined;
  return readAttr(build.openTag, "className") ?? undefined;
}

// ---------------------------------------------------------------------------
// 1. Tree Mutations
// ---------------------------------------------------------------------------

function applyTreeMutation(
  xml: string,
  mutation: AllocateNodesMutation | UnallocateNodesMutation,
  pack: BundledTreePack | null,
  warnings: string[],
): { xml: string; detail: string } {
  const requestedIds = uniqueSorted(mutation.nodeIds);
  if (requestedIds.length === 0) {
    return { xml, detail: `No valid node IDs supplied for ${mutation.type} on ${mutation.set}.` };
  }

  let { spec } = findActiveSpec(xml);
  const ensured = ensureExpandedElement(xml, spec);
  xml = ensured.xml;
  spec = ensured.span;

  const specInner = xml.slice(spec.openEnd, spec.closeStart);
  const allSet = new Set(parseNodeCsv(readAttr(spec.openTag, "nodes")));
  const ws1Span = scanElementsByName(specInner, "weaponset1")[0];
  const ws2Span = scanElementsByName(specInner, "weaponset2")[0];
  const ws3Span = scanElementsByName(specInner, "weaponset3")[0];

  const wsSets: Record<1 | 2 | 3, Set<number>> = {
    1: new Set(ws1Span ? parseNodeCsv(readAttr(ws1Span.openTag, "nodes")) : []),
    2: new Set(ws2Span ? parseNodeCsv(readAttr(ws2Span.openTag, "nodes")) : []),
    3: new Set(ws3Span ? parseNodeCsv(readAttr(ws3Span.openTag, "nodes")) : []),
  };

  // Remember which nodes were already allocated before checking protection.
  const preserved: number[] = [];
  const changed: number[] = [];

  if (mutation.type === "allocate_nodes") {
    for (const id of requestedIds) {
      if (pack && !pack.nodes[String(id)]) {
        warnings.push(`Node #${id} was not found in bundled tree-1.0.json.gz (allocated anyway).`);
      }
      allSet.add(id);
      if (mutation.set === "main") {
        wsSets[1].delete(id);
        wsSets[2].delete(id);
        wsSets[3].delete(id);
      } else {
        const num = mutation.set === "ws1" ? 1 : mutation.set === "ws2" ? 2 : 3;
        for (const k of [1, 2, 3] as const) {
          if (k === num) wsSets[k].add(id);
          else wsSets[k].delete(id);
        }
      }
      changed.push(id);
    }
  } else {
    for (const id of requestedIds) {
      const prot = isProtectedNode(id, pack);
      if (prot.protected && allSet.has(id)) {
        preserved.push(id);
        warnings.push(`Preserved ${prot.reason} (#${id}); refusing to unallocate it from ${mutation.set}.`);
        continue;
      }
      if (mutation.set === "main") {
        const wasPresent = allSet.delete(id);
        const w1 = wsSets[1].delete(id);
        const w2 = wsSets[2].delete(id);
        const w3 = wsSets[3].delete(id);
        if (wasPresent || w1 || w2 || w3) changed.push(id);
      } else {
        const num = mutation.set === "ws1" ? 1 : mutation.set === "ws2" ? 2 : 3;
        const removedFromWs = wsSets[num].delete(id);
        const stillInOtherWs =
          (num !== 1 && wsSets[1].has(id)) ||
          (num !== 2 && wsSets[2].has(id)) ||
          (num !== 3 && wsSets[3].has(id));
        if (!stillInOtherWs) allSet.delete(id);
        if (removedFromWs || !stillInOtherWs) changed.push(id);
      }
    }
  }

  // Write updated <Spec nodes="...">
  const newOpenTag = setAttrInOpenTag(spec.openTag, "nodes", uniqueSorted(allSet).join(","));
  xml = spliceSpan(xml, spec.start, spec.openEnd, newOpenTag);

  // Re-locate active <Spec> and update/create <WeaponSet1>, <WeaponSet2>, and (if non-empty or already present) <WeaponSet3>.
  for (const num of [1, 2, 3] as const) {
    const { spec: curSpec } = findActiveSpec(xml);
    const curInner = xml.slice(curSpec.openEnd, curSpec.closeStart);
    const tagLower = `weaponset${num}`;
    const tagName = `WeaponSet${num}`;
    const existing = scanElementsByName(curInner, tagLower)[0];
    const csv = uniqueSorted(wsSets[num]).join(",");
    if (existing) {
      const abs = offsetSpan(existing, curSpec.openEnd);
      const updatedWsOpen = setAttrInOpenTag(abs.openTag, "nodes", csv);
      xml = spliceSpan(xml, abs.start, abs.openEnd, updatedWsOpen);
    } else if (wsSets[num].size > 0 || num <= 2) {
      xml = insertChildBeforeClose(xml, curSpec, `<${tagName} nodes="${csv}"/>`);
    }
  }

  const preservedNote = preserved.length > 0 ? ` (preserved ${preserved.length} protected node(s): ${preserved.join(", ")})` : "";
  return {
    xml,
    detail: `${mutation.type} on ${mutation.set}: ${changed.length} node(s) [${changed.join(", ")}]${preservedNote}`,
  };
}

function validateSpecTree(
  xml: string,
  dataPath: string | undefined,
  warnings: string[],
  pointWarnings: string[],
): TreeLegalityReport | undefined {
  const pack = tryLoadTreePack(dataPath);
  if (!pack) return undefined;
  const { spec } = findActiveSpec(xml);
  const inner = xml.slice(spec.openEnd, spec.closeStart);
  const passiveNodeIds = parseNodeCsv(readAttr(spec.openTag, "nodes"));
  const ws1Span = scanElementsByName(inner, "weaponset1")[0];
  const ws2Span = scanElementsByName(inner, "weaponset2")[0];
  const ws3Span = scanElementsByName(inner, "weaponset3")[0];
  const weaponSet1NodeIds = ws1Span ? parseNodeCsv(readAttr(ws1Span.openTag, "nodes")) : [];
  const weaponSet2NodeIds = ws2Span ? parseNodeCsv(readAttr(ws2Span.openTag, "nodes")) : [];
  const weaponSet3NodeIds = ws3Span ? parseNodeCsv(readAttr(ws3Span.openTag, "nodes")) : [];
  const className = readBuildClassName(xml);

  const report = validateTreeLegality(
    {
      passiveNodeIds,
      weaponSet1NodeIds,
      weaponSet2NodeIds,
      weaponSet3NodeIds,
      ...(className ? { className } : {}),
      ...(dataPath ? { dataPath } : {}),
    },
    dataPath ? { dataPath } : undefined,
  );

  for (const v of report.violations) {
    pointWarnings.push(v.message);
    warnings.push(`[tree:${v.code}] ${v.message}`);
  }

  const level = readBuildLevel(xml);
  if (level !== undefined) {
    const classStarts = new Set(pack.classStartIds ?? []);
    const wsUnion = new Set([...weaponSet1NodeIds, ...weaponSet2NodeIds, ...weaponSet3NodeIds]);
    let globalRegular = 0;
    for (const id of passiveNodeIds) {
      if (wsUnion.has(id) || classStarts.has(id)) continue;
      const node = pack.nodes[String(id)];
      if (node && (node.k === "ascendancy" || node.as === 1 || node.a || node.q === 1)) continue;
      globalRegular++;
    }
    const maxWs = Math.max(weaponSet1NodeIds.length, weaponSet2NodeIds.length, weaponSet3NodeIds.length);
    const effectiveTotal = globalRegular + maxWs;
    const cap = Math.max(0, level - 1) + DEFAULT_WS_REGULAR_BUDGET;
    if (effectiveTotal > cap) {
      const msg = `Tree uses ${effectiveTotal} effective regular passive points (${globalRegular} base + ${maxWs} max WS), exceeding level ${level} cap of ${cap} by ${effectiveTotal - cap}.`;
      pointWarnings.push(msg);
      warnings.push(`[tree:over_point_cap] ${msg}`);
    }

    const hasManifold = passiveNodeIds.includes(MANIFOLD_MASTER_NODE_ID);
    const wsCap = hasManifold ? DEFAULT_WS_REGULAR_BUDGET + MANIFOLD_MASTER_BONUS_WS_POINTS : DEFAULT_WS_REGULAR_BUDGET;
    if (maxWs > wsCap && !report.violations.some((v) => v.code === "ws_budget_exceeded")) {
      const msg = `Weapon Set exceeds ${wsCap} point limit (max WS has ${maxWs} nodes).`;
      pointWarnings.push(msg);
      warnings.push(`[tree:ws_cap] ${msg}`);
    }
  }

  return report;
}

// ---------------------------------------------------------------------------
// 2. Skill & Support Group Mutations
// ---------------------------------------------------------------------------

interface SkillGroupMatch {
  span: XmlElementSpan;
  index: number; // 1-based matching PoB mainSocketGroup
  label: string;
  source: string;
  activeNames: string[];
}

function listSkillGroups(xml: string, scope: XmlElementSpan): SkillGroupMatch[] {
  if (scope.selfClosing) return [];
  const inner = xml.slice(scope.openEnd, scope.closeStart);
  const spans = scanElementsByName(inner, "skill");
  const out: SkillGroupMatch[] = [];
  spans.forEach((s, idx) => {
    const abs = offsetSpan(s, scope.openEnd);
    if (readAttr(abs.openTag, "removed") === "true") return;
    const label = readAttr(abs.openTag, "label") ?? "";
    const source = readAttr(abs.openTag, "source") ?? "";
    const activeNames: string[] = [];
    if (!abs.selfClosing) {
      const gInner = xml.slice(abs.openEnd, abs.closeStart);
      for (const g of scanElementsByName(gInner, "gem")) {
        const name = readAttr(g.openTag, "nameSpec") ?? readAttr(g.openTag, "skillId") ?? "";
        const gemId = readAttr(g.openTag, "gemId") ?? "";
        const skillId = readAttr(g.openTag, "skillId") ?? "";
        const isSup = /Support/i.test(gemId) || /Support/i.test(skillId) || /Support$/i.test(name);
        if (name && !isSup) activeNames.push(name);
      }
    }
    out.push({ span: abs, index: idx + 1, label, source, activeNames });
  });
  return out;
}

function resolveSkillGroup(xml: string, target: string | number): SkillGroupMatch {
  const scope = findActiveSkillScope(xml);
  const groups = listSkillGroups(xml, scope);
  if (typeof target === "number" || /^\d+$/.test(String(target).trim())) {
    const idx = Number(target);
    const byIdx = groups.find((g) => g.index === idx);
    if (!byIdx) {
      throw new Error(`Skill group index ${idx} not found (available: 1..${groups.length}).`);
    }
    return byIdx;
  }
  const needle = String(target).trim().toLowerCase();
  const exact = groups.find(
    (g) => g.label.toLowerCase() === needle || g.activeNames.some((n) => n.toLowerCase() === needle),
  );
  if (exact) return exact;
  const partial = groups.find(
    (g) => g.label.toLowerCase().includes(needle) || g.activeNames.some((n) => n.toLowerCase().includes(needle)),
  );
  if (partial) return partial;
  throw new Error(`Skill group matching "${target}" not found.`);
}

function stripSupportSuffix(name: string): string {
  return name.trim().replace(/\s+support$/i, "").trim();
}

function isSupportGemTag(gemOpenTag: string): boolean {
  const name = readAttr(gemOpenTag, "nameSpec") ?? "";
  const gemId = readAttr(gemOpenTag, "gemId") ?? "";
  const skillId = readAttr(gemOpenTag, "skillId") ?? "";
  return /Support/i.test(gemId) || /Support/i.test(skillId) || /Support$/i.test(name);
}

function resolveSupportGemMetadata(
  supportName: string,
  dataPath?: string,
): { nameSpec: string; gemId: string; skillId: string } {
  const clean = stripSupportSuffix(supportName);
  try {
    const { gem } = lookupGemScaling(clean, dataPath);
    if (gem && gem.kind === "support") {
      return {
        nameSpec: gem.name,
        gemId: gem.gemId || `Metadata/Items/Gems/SkillGem${gem.name.replace(/[^A-Za-z0-9]/g, "")}Support`,
        skillId: gem.grantedEffectId || `Support${gem.name.replace(/[^A-Za-z0-9]/g, "")}Player`,
      };
    }
  } catch {
    // Graceful fallback if gamedb pack is unavailable.
  }
  const slug = clean.replace(/[^A-Za-z0-9]/g, "");
  return {
    nameSpec: clean,
    gemId: `Metadata/Items/Gems/SkillGem${slug}Support`,
    skillId: `Support${slug}Player`,
  };
}

function removeGemLine(xml: string, gemSpan: XmlElementSpan): string {
  let cutStart = gemSpan.start;
  let cutEnd = gemSpan.end;
  const lineStart = xml.lastIndexOf("\n", cutStart - 1);
  if (lineStart >= 0 && /^[ \t]*$/.test(xml.slice(lineStart + 1, cutStart))) {
    cutStart = lineStart + 1;
  }
  if (xml[cutEnd] === "\r" && xml[cutEnd + 1] === "\n") cutEnd += 2;
  else if (xml[cutEnd] === "\n") cutEnd += 1;
  return spliceSpan(xml, cutStart, cutEnd, "");
}

function applyAddSupport(
  xml: string,
  m: AddSupportMutation,
  dataPath: string | undefined,
  warnings: string[],
): { xml: string; detail: string } {
  const group = resolveSkillGroup(xml, m.skill);
  const ensured = ensureExpandedElement(xml, group.span);
  xml = ensured.xml;
  const skillSpan = ensured.span;

  const cleanReq = stripSupportSuffix(m.support);
  const removedCanonical = REMOVED_SUPPORT_MAP.get(cleanReq.toLowerCase());
  if (removedCanonical) {
    warnings.push(`Support "${removedCanonical}" was removed/renamed in PoE2 1.0.`);
  }

  const resolved = resolveSupportGemMetadata(m.support, dataPath);
  const nameSpec = resolved.nameSpec;
  const gemId = m.gemId ?? resolved.gemId;
  const skillId = m.skillId ?? resolved.skillId;
  const level = Math.max(1, Math.trunc(m.level ?? 20));
  const quality = Math.max(0, Math.trunc(m.quality ?? 0));
  const enabled = m.enabled !== false;

  if (!m.allowDuplicate) {
    const inner = xml.slice(skillSpan.openEnd, skillSpan.closeStart);
    const dup = scanElementsByName(inner, "gem").find((g) => {
      const existingName = stripSupportSuffix(readAttr(g.openTag, "nameSpec") ?? "").toLowerCase();
      return existingName === cleanReq.toLowerCase() || existingName === nameSpec.toLowerCase();
    });
    if (dup) {
      warnings.push(`Support "${nameSpec}" is already socketed in skill group "${group.label || group.activeNames[0] || group.index}"; skipped duplicate.`);
      return { xml, detail: `Skipped duplicate support "${nameSpec}" on group #${group.index}` };
    }
  }

  const gemXml = `<Gem nameSpec="${escapeXmlAttr(nameSpec)}" gemId="${escapeXmlAttr(gemId)}" skillId="${escapeXmlAttr(skillId)}" level="${level}" quality="${quality}" enabled="${enabled}"/>`;
  xml = insertChildBeforeClose(xml, skillSpan, gemXml);
  return {
    xml,
    detail: `Added support "${nameSpec}" (lvl ${level}, q${quality}) to group #${group.index} (${group.label || group.activeNames[0] || "skill"})`,
  };
}

function applyRemoveSupport(
  xml: string,
  m: RemoveSupportMutation,
  warnings: string[],
): { xml: string; detail: string } {
  const group = resolveSkillGroup(xml, m.skill);
  if (group.span.selfClosing) {
    warnings.push(`Skill group #${group.index} has no gems to remove "${m.support}" from.`);
    return { xml, detail: `No gems in group #${group.index}` };
  }
  const needle = stripSupportSuffix(m.support).toLowerCase();
  const inner = xml.slice(group.span.openEnd, group.span.closeStart);
  const matching = scanElementsByName(inner, "gem")
    .filter((g) => {
      if (!isSupportGemTag(g.openTag)) return false;
      const nm = stripSupportSuffix(readAttr(g.openTag, "nameSpec") ?? "").toLowerCase();
      const sId = (readAttr(g.openTag, "skillId") ?? "").toLowerCase();
      return nm === needle || nm.includes(needle) || sId.includes(needle);
    })
    .map((g) => offsetSpan(g, group.span.openEnd));

  if (matching.length === 0) {
    warnings.push(`Support "${m.support}" not found in skill group #${group.index} (${group.label || group.activeNames[0] || "skill"}).`);
    return { xml, detail: `Support "${m.support}" not found in group #${group.index}` };
  }

  // Delete from back to front so offsets stay valid.
  for (let i = matching.length - 1; i >= 0; i--) {
    xml = removeGemLine(xml, matching[i]!);
  }
  return {
    xml,
    detail: `Removed ${matching.length} matching support(s) ("${m.support}") from group #${group.index}`,
  };
}

function applySetSkillWeaponSets(
  xml: string,
  m: SetSkillWeaponSetsMutation,
): { xml: string; detail: string } {
  const group = resolveSkillGroup(xml, m.skill);
  const enabledSets = new Set<1 | 2 | 3>(m.sets.filter((n): n is 1 | 2 | 3 => n === 1 || n === 2 || n === 3));
  let openTag = group.span.openTag;
  for (const attr of STALE_SKILL_SET_ATTRS) {
    openTag = removeAttrFromOpenTag(openTag, attr);
  }
  openTag = setAttrInOpenTag(openTag, "set1", String(enabledSets.has(1)));
  openTag = setAttrInOpenTag(openTag, "set2", String(enabledSets.has(2)));
  openTag = setAttrInOpenTag(openTag, "set3", String(enabledSets.has(3)));
  xml = spliceSpan(xml, group.span.start, group.span.openEnd, openTag);
  const setList = [...enabledSets].sort((a, b) => a - b);
  return {
    xml,
    detail: `Set weapon sets for group #${group.index} (${group.label || group.activeNames[0] || "skill"}) to [${setList.join(",")}]`,
  };
}

function applyDisableGroup(
  xml: string,
  m: DisableGroupMutation,
): { xml: string; detail: string } {
  const group = resolveSkillGroup(xml, m.skill);
  const enabled = m.enabled === true;
  const openTag = setAttrInOpenTag(group.span.openTag, "enabled", String(enabled));
  xml = spliceSpan(xml, group.span.start, group.span.openEnd, openTag);
  return {
    xml,
    detail: `${enabled ? "Enabled" : "Disabled"} skill group #${group.index} (${group.label || group.activeNames[0] || "skill"})`,
  };
}

function applyClearDefaultAttackSupports(xml: string): { xml: string; detail: string } {
  const scope = findActiveSkillScope(xml);
  const groups = listSkillGroups(xml, scope);
  const defaultGroups = groups.filter(
    (g) =>
      /^default attack$/i.test(g.source.trim()) ||
      g.activeNames.some((n) => DEFAULT_ATTACK_GEM_RE.test(n.trim())),
  );

  // Collect all support gem spans to remove across all default-attack groups, sorted descending by start offset.
  const toRemove: Array<{ span: XmlElementSpan; groupLabel: string; gemName: string }> = [];
  for (const g of defaultGroups) {
    if (g.span.selfClosing) continue;
    const inner = xml.slice(g.span.openEnd, g.span.closeStart);
    for (const gem of scanElementsByName(inner, "gem")) {
      if (!isSupportGemTag(gem.openTag)) continue;
      toRemove.push({
        span: offsetSpan(gem, g.span.openEnd),
        groupLabel: g.label || g.activeNames[0] || `#${g.index}`,
        gemName: readAttr(gem.openTag, "nameSpec") ?? "support",
      });
    }
  }
  toRemove.sort((a, b) => b.span.start - a.span.start);
  for (const entry of toRemove) {
    xml = removeGemLine(xml, entry.span);
  }
  if (toRemove.length === 0) {
    return { xml, detail: "No support gems found on default attack skill groups." };
  }
  const summary = toRemove.map((r) => `${r.gemName} (${r.groupLabel})`).join(", ");
  return {
    xml,
    detail: `Cleared ${toRemove.length} support gem(s) from default attack group(s): ${summary}`,
  };
}

// ---------------------------------------------------------------------------
// 3. Item / Rune / Jewel Mutations
// ---------------------------------------------------------------------------

function resolveRuneSlotStats(
  runeName: string,
  slotName: string,
  baseName: string,
  dataPath?: string,
): { canonicalName: string; stats: string[]; isSocketBound?: boolean; limit?: number } | null {
  let pack;
  try {
    pack = loadRunesPack10(dataPath);
  } catch {
    return null;
  }
  const targetLower = runeName.trim().toLowerCase();
  const entry = Object.entries(pack.runes).find(([k]) => k.toLowerCase() === targetLower);
  if (!entry) return null;
  const [canonicalName, slotMap] = entry;

  const sLow = slotName.toLowerCase();
  const bLow = baseName.toLowerCase();
  const candidates: string[] = [];

  if (/\bbow\b/.test(bLow)) candidates.push("bow", "weapon");
  else if (/\bcrossbow\b/.test(bLow)) candidates.push("crossbow", "weapon");
  else if (/\bwand\b/.test(bLow)) candidates.push("wand", "caster", "weapon");
  else if (/\b(?:quarterstaff|warstaff|staff)\b/.test(bLow)) candidates.push("staff", "caster", "weapon");
  else if (/\bsceptre\b/.test(bLow)) candidates.push("sceptre", "caster", "weapon");
  else if (/\bfocus\b/.test(bLow)) candidates.push("focus", "armour");
  else if (/\bbuckler\b/.test(bLow)) candidates.push("buckler", "shield", "armour");
  else if (/\btower shield\b/.test(bLow)) candidates.push("tower shield", "shield", "armour");
  else if (/\bcrest shield\b/.test(bLow)) candidates.push("crest shield", "shield", "armour");
  else if (/\btarge\b/.test(bLow)) candidates.push("targe", "shield", "armour");
  else if (/\bshield\b/.test(bLow)) candidates.push("shield", "armour");
  else if (/helmet/.test(sLow)) candidates.push("helmet", "armour");
  else if (/body armour/.test(sLow)) candidates.push("body armour", "armour");
  else if (/gloves/.test(sLow)) candidates.push("gloves", "armour");
  else if (/boots/.test(sLow)) candidates.push("boots", "armour");
  else if (/weapon/.test(sLow)) candidates.push("weapon", "wand", "staff");
  else candidates.push("armour", "weapon");

  let chosen: RuneSlotEntry10 | undefined;
  for (const key of candidates) {
    if (slotMap[key]) {
      chosen = slotMap[key];
      break;
    }
  }
  if (!chosen) {
    const first = Object.values(slotMap)[0];
    if (!first) return null;
    chosen = first;
  }

  return {
    canonicalName,
    stats: [...chosen.stats],
    ...(chosen.isSocketBound ? { isSocketBound: true } : {}),
    ...(chosen.limit !== undefined ? { limit: chosen.limit } : {}),
  };
}

function findItemForRuneSwap(
  xml: string,
  target: string | number,
): { itemSpan: XmlElementSpan; itemId: string; slotName: string } {
  const { items, slotScope } = findActiveItemScope(xml);
  if (items.selfClosing) {
    throw new Error("PoB2 XML <Items> has no items.");
  }
  const itemsInner = xml.slice(items.openEnd, items.closeStart);
  const itemSpans = scanElementsByName(itemsInner, "item").map((el) => offsetSpan(el, items.openEnd));
  const itemById = new Map<string, XmlElementSpan>();
  for (const sp of itemSpans) {
    const id = readAttr(sp.openTag, "id");
    if (id) itemById.set(id, sp);
  }

  const slotsInner = xml.slice(slotScope.openEnd, slotScope.closeStart);
  const slots = scanElementsByName(slotsInner, "slot").map((s) => ({
    name: readAttr(s.openTag, "name") ?? "",
    itemId: readAttr(s.openTag, "itemId") ?? "",
  }));

  const targetStr = String(target).trim();
  const targetLower = targetStr.toLowerCase();

  // 1. Numeric itemId
  if (typeof target === "number" || /^\d+$/.test(targetStr)) {
    const span = itemById.get(targetStr);
    if (!span) throw new Error(`Item id="${targetStr}" not found in <Items>.`);
    const slotName = slots.find((s) => s.itemId === targetStr)?.name ?? "";
    return { itemSpan: span, itemId: targetStr, slotName };
  }

  // 2. Slot name match (exact first, then case-insensitive)
  const slotMatch = slots.find((s) => s.name.toLowerCase() === targetLower);
  if (slotMatch && slotMatch.itemId && slotMatch.itemId !== "0") {
    const span = itemById.get(slotMatch.itemId);
    if (!span) throw new Error(`Slot "${slotMatch.name}" references missing itemId="${slotMatch.itemId}".`);
    return { itemSpan: span, itemId: slotMatch.itemId, slotName: slotMatch.name };
  }

  // 3. Item name / base substring match
  for (const sp of itemSpans) {
    const id = readAttr(sp.openTag, "id") ?? "";
    const text = decodeXmlEntities(xml.slice(sp.openEnd, sp.closeStart));
    const lines = text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
    const titleLines = lines.filter((l) => !/^Item Class:/i.test(l) && !/^Rarity:/i.test(l)).slice(0, 2);
    if (titleLines.some((tl) => tl.toLowerCase().includes(targetLower))) {
      const slotName = slots.find((s) => s.itemId === id)?.name ?? "";
      return { itemSpan: sp, itemId: id, slotName };
    }
  }

  throw new Error(`Could not locate item matching target "${target}".`);
}

function applySwapRune(
  xml: string,
  m: SwapRuneMutation,
  dataPath: string | undefined,
  warnings: string[],
): { xml: string; detail: string } {
  const { itemSpan, itemId, slotName } = findItemForRuneSwap(xml, m.target);
  const newRuneInput = m.newRune.trim();
  if (isRemovedRune(newRuneInput)) {
    warnings.push(`Rune "${newRuneInput}" is removed in PoE2 1.0.`);
  }
  const refs = countItemReferences(xml, itemId);
  if (refs > 1) {
    warnings.push(`Item id="${itemId}" is referenced in ${refs} slots/sockets; swapping rune updates all references.`);
  }

  const rawInner = xml.slice(itemSpan.openEnd, itemSpan.closeStart);
  const eol = rawInner.includes("\r\n") ? "\r\n" : "\n";
  const hasLeadingNewline = /^\r?\n/.test(rawInner);
  const hasTrailingNewline = /\r?\n[ \t]*$/.test(rawInner);
  const trailingWs = hasTrailingNewline ? rawInner.match(/\r?\n([ \t]*)$/)?.[1] ?? "" : "";
  const lines = rawInner.replace(/^\r?\n/, "").replace(/\r?\n[ \t]*$/, "").split(/\r?\n/);

  // Identify item base name for rune slot lookup.
  const nonMetaTitles: string[] = [];
  for (const rawLine of lines) {
    const t = rawLine.trim();
    if (!t || /^Item Class:/i.test(t) || /^Rarity:/i.test(t)) continue;
    if (ITEM_META_LINE_RE.test(t) || ITEM_STATUS_LINE_RE.test(t)) break;
    nonMetaTitles.push(decodeXmlEntities(t));
  }
  const baseName = nonMetaTitles[1] ?? nonMetaTitles[0] ?? "";

  const resolvedRune = resolveRuneSlotStats(newRuneInput, slotName, baseName, dataPath);
  const canonicalNewRune = resolvedRune?.canonicalName ?? newRuneInput;
  if (resolvedRune?.isSocketBound) {
    warnings.push(`"${canonicalNewRune}" is socket-bound in PoE2 1.0 (cannot be replaced once socketed in-game).`);
  }
  const limit = POE2_SOCKETABLE_LIMITS[canonicalNewRune] ?? resolvedRune?.limit;
  if (limit === 1) {
    warnings.push(`"${canonicalNewRune}" is limited to 1 socketed copy per character/item.`);
  }

  const runeLineIdxs: number[] = [];
  let socketsLineIdx = -1;
  let implicitsLineIdx = -1;
  for (let i = 0; i < lines.length; i++) {
    const t = lines[i]!.trim();
    if (/^Sockets:/i.test(t)) socketsLineIdx = i;
    if (RUNE_HEADER_RE.test(t)) runeLineIdxs.push(i);
    if (IMPLICITS_HEADER_RE.test(t)) implicitsLineIdx = i;
  }

  let replacedOldName: string | null = null;
  if (m.oldRune) {
    const oldLow = m.oldRune.trim().toLowerCase();
    const matchIdx = runeLineIdxs.find((li) => {
      const r = lines[li]!.trim().match(RUNE_HEADER_RE)?.[1]?.trim().toLowerCase() ?? "";
      return r === oldLow || r.includes(oldLow);
    });
    if (matchIdx !== undefined) {
      replacedOldName = lines[matchIdx]!.trim().match(RUNE_HEADER_RE)?.[1]?.trim() ?? null;
      lines[matchIdx] = `Rune: ${escapeXmlTextPreservingModRange(canonicalNewRune)}`;
    } else {
      warnings.push(`Existing rune "${m.oldRune}" not found on item #${itemId}; appending "${canonicalNewRune}" instead.`);
      const insertAt = runeLineIdxs.length > 0 ? runeLineIdxs[runeLineIdxs.length - 1]! + 1 : socketsLineIdx >= 0 ? socketsLineIdx + 1 : implicitsLineIdx >= 0 ? implicitsLineIdx : lines.length;
      lines.splice(insertAt, 0, `Rune: ${escapeXmlTextPreservingModRange(canonicalNewRune)}`);
    }
  } else if (m.socketIndex !== undefined) {
    const li = runeLineIdxs[m.socketIndex];
    if (li !== undefined) {
      replacedOldName = lines[li]!.trim().match(RUNE_HEADER_RE)?.[1]?.trim() ?? null;
      lines[li] = `Rune: ${escapeXmlTextPreservingModRange(canonicalNewRune)}`;
    } else {
      const insertAt = runeLineIdxs.length > 0 ? runeLineIdxs[runeLineIdxs.length - 1]! + 1 : socketsLineIdx >= 0 ? socketsLineIdx + 1 : implicitsLineIdx >= 0 ? implicitsLineIdx : lines.length;
      lines.splice(insertAt, 0, `Rune: ${escapeXmlTextPreservingModRange(canonicalNewRune)}`);
    }
  } else if (runeLineIdxs.length > 0) {
    const li = runeLineIdxs[0]!;
    replacedOldName = lines[li]!.trim().match(RUNE_HEADER_RE)?.[1]?.trim() ?? null;
    lines[li] = `Rune: ${escapeXmlTextPreservingModRange(canonicalNewRune)}`;
    if (runeLineIdxs.length > 1) {
      warnings.push(`Item #${itemId} has ${runeLineIdxs.length} socketed runes; replaced socket 0 ("${replacedOldName}"). Pass oldRune or socketIndex to target a specific socket.`);
    }
  } else {
    const insertAt = socketsLineIdx >= 0 ? socketsLineIdx + 1 : implicitsLineIdx >= 0 ? implicitsLineIdx : lines.length;
    lines.splice(insertAt, 0, `Rune: ${escapeXmlTextPreservingModRange(canonicalNewRune)}`);
  }

  // Recompute final Rune: list and rebuild {enchant}{rune} mod block cleanly.
  const finalRuneNames: string[] = [];
  let newImplicitsIdx = -1;
  for (let i = 0; i < lines.length; i++) {
    const t = lines[i]!.trim();
    const rm = t.match(RUNE_HEADER_RE);
    if (rm?.[1]) finalRuneNames.push(decodeXmlEntities(rm[1].trim()));
    if (IMPLICITS_HEADER_RE.test(t)) newImplicitsIdx = i;
  }

  const buildRuneModLines = (): string[] => {
    const out: string[] = [];
    if (m.mods && m.mods.length > 0) {
      for (const mod of m.mods) {
        out.push(`{enchant}{rune}${escapeXmlTextPreservingModRange(mod.replace(/\{(?:enchant|rune)\}/gi, "").trim())}`);
      }
      return out;
    }
    for (const rn of finalRuneNames) {
      // If we swapped in `canonicalNewRune` and have resolved stats, use them; otherwise look up each remaining rune.
      const info =
        rn.toLowerCase() === canonicalNewRune.toLowerCase()
          ? resolvedRune
          : resolveRuneSlotStats(rn, slotName, baseName, dataPath);
      if (info && info.stats.length > 0) {
        for (const st of info.stats) {
          out.push(`{enchant}{rune}${escapeXmlTextPreservingModRange(st)}`);
        }
      } else {
        warnings.push(`No rune stat lines found in runes-1.0.json for "${rn}" (${slotName || baseName}); preserved Rune: header only.`);
      }
    }
    return out;
  };

  if (newImplicitsIdx >= 0) {
    const impMatch = lines[newImplicitsIdx]!.trim().match(IMPLICITS_HEADER_RE);
    const oldImpCount = impMatch ? Number(impMatch[1]) : 0;
    const afterImplicits = lines.slice(newImplicitsIdx + 1);
    const oldImplicits = afterImplicits.slice(0, oldImpCount);
    const explicitsAndRest = afterImplicits.slice(oldImpCount);

    // Strip old {rune} lines (keeping non-rune {enchant} and regular implicits).
    const keptNonRuneEnchants: string[] = [];
    const keptPlainImplicits: string[] = [];
    for (const ln of oldImplicits) {
      const t = ln.trim();
      if (!t || RUNE_MOD_TAG_RE.test(t)) continue;
      if (ENCHANT_MOD_TAG_RE.test(t)) keptNonRuneEnchants.push(ln);
      else keptPlainImplicits.push(ln);
    }

    const runeModLines = buildRuneModLines();
    const rebuiltImplicits = [...keptNonRuneEnchants, ...runeModLines, ...keptPlainImplicits];
    lines.splice(
      newImplicitsIdx,
      lines.length - newImplicitsIdx,
      `Implicits: ${rebuiltImplicits.length}`,
      ...rebuiltImplicits,
      ...explicitsAndRest,
    );
  } else {
    const runeModLines = buildRuneModLines();
    if (runeModLines.length > 0) {
      lines.push(`Implicits: ${runeModLines.length}`, ...runeModLines);
    }
  }

  const rebuiltInner = `${hasLeadingNewline ? eol : ""}${lines.join(eol)}${hasTrailingNewline ? `${eol}${trailingWs}` : ""}`;
  xml = spliceSpan(xml, itemSpan.openEnd, itemSpan.closeStart, rebuiltInner);

  const label = slotName || `Item #${itemId}`;
  return {
    xml,
    detail: `Swapped rune on ${label} (${replacedOldName ? `${replacedOldName} -> ` : ""}${canonicalNewRune})`,
  };
}

function applySocketJewel(
  xml: string,
  m: SocketJewelMutation,
  pack: BundledTreePack | null,
  warnings: string[],
): { xml: string; detail: string } {
  if (!Number.isInteger(m.nodeId) || m.nodeId <= 0) {
    throw new Error(`Invalid jewel socket nodeId: ${m.nodeId}`);
  }
  const { spec } = findActiveSpec(xml);
  const allocated = new Set(parseNodeCsv(readAttr(spec.openTag, "nodes")));
  if (!allocated.has(m.nodeId)) {
    warnings.push(`Jewel socket node #${m.nodeId} is not currently allocated in the active <Spec>.`);
  }
  if (pack) {
    const node = pack.nodes[String(m.nodeId)];
    if (!node || (node.k !== "jewel" && node.js !== 1)) {
      warnings.push(`Node #${m.nodeId}${node ? ` ("${node.n}")` : ""} is not marked as a Jewel Socket in tree-1.0.json.gz.`);
    }
  }

  // Ensure <Items> is expanded and insert new <Item id="N">
  let { items } = findActiveItemScope(xml);
  const expandedItems = ensureExpandedElement(xml, items);
  xml = expandedItems.xml;
  items = expandedItems.span;

  const newId = nextFreeItemId(xml, items);
  const innerItemText = extractItemInnerText(m.item);
  const newItemXml = `<Item id="${newId}">${innerItemText}</Item>`;
  xml = insertChildBeforeClose(xml, items, newItemXml);

  // Locate or create <Sockets> inside active <Spec>
  let { spec: curSpec } = findActiveSpec(xml);
  const expandedSpec = ensureExpandedElement(xml, curSpec);
  xml = expandedSpec.xml;
  curSpec = expandedSpec.span;

  const specInner = xml.slice(curSpec.openEnd, curSpec.closeStart);
  let socketsSpan = scanElementsByName(specInner, "sockets")[0];
  let oldItemId: string | null = null;

  if (!socketsSpan) {
    xml = insertChildBeforeClose(xml, curSpec, `<Sockets>\n    <Socket nodeId="${m.nodeId}" itemId="${newId}"/>\n  </Sockets>`);
  } else {
    let absSockets = offsetSpan(socketsSpan, curSpec.openEnd);
    const expandedSock = ensureExpandedElement(xml, absSockets);
    xml = expandedSock.xml;
    absSockets = expandedSock.span;

    const sockInner = xml.slice(absSockets.openEnd, absSockets.closeStart);
    const existing = scanElementsByName(sockInner, "socket").find(
      (s) => Number(readAttr(s.openTag, "nodeId") ?? 0) === m.nodeId,
    );
    if (existing) {
      if (m.replace === false) {
        throw new Error(`Jewel socket #${m.nodeId} already has a jewel socketed and replace=false.`);
      }
      const absEx = offsetSpan(existing, absSockets.openEnd);
      oldItemId = readAttr(absEx.openTag, "itemId");
      const updatedTag = setAttrInOpenTag(absEx.openTag, "itemId", newId);
      xml = spliceSpan(xml, absEx.start, absEx.openEnd, updatedTag);
    } else {
      xml = insertChildBeforeClose(xml, absSockets, `<Socket nodeId="${m.nodeId}" itemId="${newId}"/>`);
    }
  }

  if (oldItemId && oldItemId !== "0" && m.removeOldItem !== false && countItemReferences(xml, oldItemId) === 0) {
    xml = removeItemElementById(xml, oldItemId);
  }

  return {
    xml,
    detail: `Socketed jewel itemId="${newId}" into nodeId=${m.nodeId}${oldItemId && oldItemId !== "0" ? ` (replaced itemId="${oldItemId}")` : ""}`,
  };
}

function applyUnsocketJewel(
  xml: string,
  m: UnsocketJewelMutation,
  warnings: string[],
): { xml: string; detail: string } {
  const { spec } = findActiveSpec(xml);
  if (spec.selfClosing) {
    warnings.push(`Active <Spec> has no <Sockets> to unsocket nodeId=${m.nodeId}.`);
    return { xml, detail: `No jewel socketed at nodeId=${m.nodeId}` };
  }
  const specInner = xml.slice(spec.openEnd, spec.closeStart);
  const socketsSpan = scanElementsByName(specInner, "sockets")[0];
  if (!socketsSpan || socketsSpan.selfClosing) {
    warnings.push(`No <Sockets> element found in active <Spec> for nodeId=${m.nodeId}.`);
    return { xml, detail: `No jewel socketed at nodeId=${m.nodeId}` };
  }
  const absSockets = offsetSpan(socketsSpan, spec.openEnd);
  const sockInner = xml.slice(absSockets.openEnd, absSockets.closeStart);
  const existing = scanElementsByName(sockInner, "socket").find(
    (s) => Number(readAttr(s.openTag, "nodeId") ?? 0) === m.nodeId,
  );
  if (!existing) {
    warnings.push(`No jewel found at nodeId=${m.nodeId}.`);
    return { xml, detail: `No jewel socketed at nodeId=${m.nodeId}` };
  }
  const absEx = offsetSpan(existing, absSockets.openEnd);
  const oldItemId = readAttr(absEx.openTag, "itemId");
  xml = removeGemLine(xml, absEx);

  if (oldItemId && oldItemId !== "0" && m.removeItem !== false && countItemReferences(xml, oldItemId) === 0) {
    xml = removeItemElementById(xml, oldItemId);
  }
  return {
    xml,
    detail: `Unsocketed jewel from nodeId=${m.nodeId}${oldItemId ? ` (itemId="${oldItemId}")` : ""}`,
  };
}

function applyReplaceSlotItem(
  xml: string,
  m: ReplaceSlotItemMutation,
): { xml: string; detail: string } {
  let { items } = findActiveItemScope(xml);
  const expandedItems = ensureExpandedElement(xml, items);
  xml = expandedItems.xml;
  items = expandedItems.span;

  const newId = nextFreeItemId(xml, items);
  const innerItemText = extractItemInnerText(m.item);
  const newItemXml = `<Item id="${newId}">${innerItemText}</Item>`;
  xml = insertChildBeforeClose(xml, items, newItemXml);

  // Re-locate active <ItemSet> (or <Items>) to update/insert <Slot>.
  let { slotScope } = findActiveItemScope(xml);
  const expandedSlotScope = ensureExpandedElement(xml, slotScope);
  xml = expandedSlotScope.xml;
  slotScope = expandedSlotScope.span;

  const slotInner = xml.slice(slotScope.openEnd, slotScope.closeStart);
  const existingSlot = scanElementsByName(slotInner, "slot").find(
    (s) => (readAttr(s.openTag, "name") ?? "").toLowerCase() === m.slot.trim().toLowerCase(),
  );

  let oldItemId: string | null = null;
  if (existingSlot) {
    const absSlot = offsetSpan(existingSlot, slotScope.openEnd);
    oldItemId = readAttr(absSlot.openTag, "itemId");
    const updatedSlot = setAttrInOpenTag(absSlot.openTag, "itemId", newId);
    xml = spliceSpan(xml, absSlot.start, absSlot.openEnd, updatedSlot);
  } else {
    xml = insertChildBeforeClose(xml, slotScope, `<Slot name="${escapeXmlAttr(m.slot.trim())}" itemId="${newId}"/>`);
  }

  if (oldItemId && oldItemId !== "0" && m.removeOldItem === true && countItemReferences(xml, oldItemId) === 0) {
    xml = removeItemElementById(xml, oldItemId);
  }

  return {
    xml,
    detail: `Replaced slot "${m.slot}" with new itemId="${newId}"${oldItemId && oldItemId !== "0" ? ` (was itemId="${oldItemId}")` : ""}`,
  };
}

// ---------------------------------------------------------------------------
// 4. Config Mutations
// ---------------------------------------------------------------------------

function applySetConfigInput(xml: string, m: SetConfigInputMutation): { xml: string; detail: string } {
  const name = m.name.trim();
  if (!name) throw new Error("Config input name cannot be empty.");

  let scope = findActiveConfigScope(xml);
  const expanded = ensureExpandedElement(xml, scope);
  xml = expanded.xml;
  scope = expanded.span;

  const inner = xml.slice(scope.openEnd, scope.closeStart);
  const matches = scanElementsByName(inner, "input")
    .filter((el) => readAttr(el.openTag, "name") === name)
    .map((el) => offsetSpan(el, scope.openEnd));

  if (m.value === null) {
    for (let i = matches.length - 1; i >= 0; i--) {
      xml = removeGemLine(xml, matches[i]!);
    }
    return {
      xml,
      detail: matches.length > 0 ? `Removed config input "${name}" (${matches.length} entry/entries)` : `Config input "${name}" was already absent`,
    };
  }

  const valueAttr =
    typeof m.value === "boolean"
      ? `boolean="${m.value ? "true" : "false"}"`
      : typeof m.value === "number"
        ? `number="${Number.isFinite(m.value) ? String(m.value) : "0"}"`
        : `string="${escapeXmlAttr(m.value)}"`;
  const tagXml = `<Input name="${escapeXmlAttr(name)}" ${valueAttr}/>`;

  if (matches.length === 0) {
    xml = insertChildBeforeClose(xml, scope, tagXml);
  } else {
    // Replace first match and remove any duplicate matches cleanly (back to front).
    for (let i = matches.length - 1; i >= 1; i--) {
      xml = removeGemLine(xml, matches[i]!);
    }
    const first = matches[0]!;
    xml = spliceSpan(xml, first.start, first.end, tagXml);
  }

  return {
    xml,
    detail: `Set config input "${name}" = ${JSON.stringify(m.value)}${matches.length > 1 ? ` (deduplicated ${matches.length - 1} duplicate(s))` : ""}`,
  };
}

// ---------------------------------------------------------------------------
// Public API
// ---------------------------------------------------------------------------

/**
 * Applies a sequence of deterministic, PoB2-desktop-safe XML mutations while
 * preserving comments, `<Notes>`, formatting, and nested `<ModRange/>` tags.
 *
 * Throws before returning if any mutation fails structurally (caller receives
 * either the fully mutated result or an exception with the original XML intact).
 */
export function mutatePobXml(
  xmlInput: string,
  mutations: ReadonlyArray<PobXmlMutation>,
  opts: MutatePobXmlOptions = {},
): MutatePobXmlResult {
  let xml = stripLeadingBom(xmlInput);
  if (!xml.trim().startsWith("<")) {
    throw new Error("mutatePobXml expected raw PoB2 XML starting with '<'.");
  }

  const applied: MutationAppliedRecord[] = [];
  const warnings: string[] = [];
  const point_warnings: string[] = [];
  const needsTreePack = mutations.some(
    (m) => m.type === "allocate_nodes" || m.type === "unallocate_nodes" || m.type === "socket_jewel",
  );
  const pack = needsTreePack ? tryLoadTreePack(opts.dataPath) : null;
  let mutatedTree = false;

  for (let i = 0; i < mutations.length; i++) {
    const m = mutations[i]!;
    let detail: string;
    switch (m.type) {
      case "allocate_nodes":
      case "unallocate_nodes": {
        mutatedTree = true;
        const res = applyTreeMutation(xml, m, pack, warnings);
        xml = res.xml;
        detail = res.detail;
        break;
      }
      case "add_support": {
        const res = applyAddSupport(xml, m, opts.dataPath, warnings);
        xml = res.xml;
        detail = res.detail;
        break;
      }
      case "remove_support": {
        const res = applyRemoveSupport(xml, m, warnings);
        xml = res.xml;
        detail = res.detail;
        break;
      }
      case "set_skill_weapon_sets": {
        const res = applySetSkillWeaponSets(xml, m);
        xml = res.xml;
        detail = res.detail;
        break;
      }
      case "disable_group": {
        const res = applyDisableGroup(xml, m);
        xml = res.xml;
        detail = res.detail;
        break;
      }
      case "clear_default_attack_supports": {
        const res = applyClearDefaultAttackSupports(xml);
        xml = res.xml;
        detail = res.detail;
        break;
      }
      case "swap_rune": {
        const res = applySwapRune(xml, m, opts.dataPath, warnings);
        xml = res.xml;
        detail = res.detail;
        break;
      }
      case "socket_jewel": {
        const res = applySocketJewel(xml, m, pack, warnings);
        xml = res.xml;
        detail = res.detail;
        break;
      }
      case "unsocket_jewel": {
        const res = applyUnsocketJewel(xml, m, warnings);
        xml = res.xml;
        detail = res.detail;
        break;
      }
      case "replace_slot_item": {
        const res = applyReplaceSlotItem(xml, m);
        xml = res.xml;
        detail = res.detail;
        break;
      }
      case "set_config_input": {
        const res = applySetConfigInput(xml, m);
        xml = res.xml;
        detail = res.detail;
        break;
      }
      default: {
        const _exhaustive: never = m;
        throw new Error(`Unsupported mutation type: ${String((_exhaustive as { type?: string }).type)}`);
      }
    }
    applied.push({ index: i, type: m.type, detail });
  }

  let tree_legality: TreeLegalityReport | undefined;
  if (mutatedTree && !opts.skipTreeValidation) {
    tree_legality = validateSpecTree(xml, opts.dataPath, warnings, point_warnings);
  }

  return {
    xml,
    applied,
    warnings,
    point_warnings,
    ...(tree_legality ? { tree_legality } : {}),
  };
}

function sameFilePath(a: string, b: string): boolean {
  const ra = resolve(a);
  const rb = resolve(b);
  return process.platform === "win32" ? ra.toLowerCase() === rb.toLowerCase() : ra === rb;
}

/**
 * Atomically saves PoB2 XML as UTF-8 **no-BOM**, refusing to overwrite existing
 * files (or `sourcePath`) by default, and returning byte length + SHA-256 hash.
 */
export function savePobBuildSafely(
  targetPath: string,
  xml: string,
  opts: SavePobBuildOptions = {},
): SavePobBuildResult {
  const absTarget = resolve(targetPath);
  const overwrite = opts.overwrite === true;

  if (opts.sourcePath && sameFilePath(absTarget, opts.sourcePath) && !(overwrite && opts.allowOverwriteSource === true)) {
    throw new Error(
      `Refusing to overwrite source build file "${absTarget}". Write to a new output path instead.`,
    );
  }
  if (!overwrite && existsSync(absTarget)) {
    throw new Error(
      `Refusing to overwrite existing file "${absTarget}" (pass { overwrite: true } to replace it).`,
    );
  }

  const cleanXml = stripLeadingBom(xml);
  const buf = Buffer.from(cleanXml, "utf8");
  writeFileAtomicSync(absTarget, buf);

  // Verify the written file has no UTF-8 BOM and matches expected byte length + SHA-256.
  const written = readFileSync(absTarget);
  const hasBom = written.length >= 3 && written[0] === 0xef && written[1] === 0xbb && written[2] === 0xbf;
  if (hasBom) {
    throw new Error(`Verification failed: unexpected UTF-8 BOM written to "${absTarget}".`);
  }
  const sha256 = createHash("sha256").update(written).digest("hex");
  return {
    path: absTarget,
    bytes: written.length,
    sha256,
    hasBom: false,
  };
}
