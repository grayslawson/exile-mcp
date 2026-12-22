import {
  auditLootFilter,
  evaluateItemAgainstFilter,
  MAX_FILTER_TEXT_BYTES,
  parseLootFilter,
  type AuditLootFilterResult,
  type ComparisonOp,
  type ItemRarity,
  type SimulatedItem,
} from "./audit.js";

export interface UnidentifiedTierRule {
  rarity: "Magic" | "Rare";
  min_tier: number;
  base_tier?: "a" | "b" | "j" | "all";
}

export interface RescueCraftingBasesInput {
  min_ilvl?: number;
  max_rarity?: "Normal" | "Magic" | "Rare";
  base_types: string[];
}

export interface PatchLootFilterInput {
  filter_text: string;
  unhide_basetypes?: string[];
  unhide_unidentified_tiers?: UnidentifiedTierRule[];
  rescue_crafting_bases?: RescueCraftingBasesInput;
  show_splinters?: string[];
  run_audit?: boolean;
}

export interface PatchLootFilterResult {
  patched_text: string;
  changes: string[];
  audit?: AuditLootFilterResult;
}

const OPERATORS = new Set<string>(["==", "!=", "<=", ">=", "=", "!", "<", ">"]);
const NEGATION_OPS = new Set<string>(["!=", "!"]);
const EXACT_OR_EQ_OPS = new Set<string>(["==", "="]);
const ALL_RARITIES: readonly ItemRarity[] = ["Normal", "Magic", "Rare", "Unique"];

const CRAFTING_RESCUE_MARKER = "EXILE-MCP RESCUE: Crafting Bases";
const UNHIDDEN_RESCUE_MARKER = "EXILE-MCP RESCUE: Unhidden BaseTypes";

const LOUD_STYLE_KEYWORDS = new Set<string>([
  "PlayAlertSound",
  "PlayAlertSoundPositional",
  "CustomAlertSound",
  "CustomAlertSoundOptional",
  "MinimapIcon",
  "PlayEffect",
  "EnableDropSound",
  "EnableDropSoundIfAlertSound",
  "DisableDropSoundIfAlertSound",
]);

const COLOR_KEYWORDS = new Set<string>([
  "SetTextColor",
  "SetBorderColor",
  "SetBackgroundColor",
]);

const QUIET_COLOR_LINES: Record<string, string> = {
  SetTextColor: "SetTextColor 210 210 210 255",
  SetBorderColor: "SetBorderColor 160 160 160 220",
  SetBackgroundColor: "SetBackgroundColor 20 20 20 210",
};

interface SplitLine {
  indent: string;
  code: string;
  comment: string | null;
}

interface RawBlock {
  startIdx: number; // 0-based inclusive
  endIdx: number; // 0-based inclusive
  action: "Show" | "Hide" | "Minimal";
  commented: boolean;
  headerComment: string | null;
}

function splitLinePreservingIndent(line: string): SplitLine {
  const indentMatch = line.match(/^(\s*)/);
  const indent = indentMatch ? indentMatch[1]! : "";
  const rest = line.slice(indent.length);
  let inQuotes = false;
  for (let i = 0; i < rest.length; i++) {
    const ch = rest[i];
    if (ch === '"' && rest[i - 1] !== "\\") {
      inQuotes = !inQuotes;
    } else if (ch === "#" && !inQuotes) {
      return {
        indent,
        code: rest.slice(0, i).trim(),
        comment: rest.slice(i).trim(),
      };
    }
  }
  return { indent, code: rest.trim(), comment: null };
}

function tokenizeCode(code: string): string[] {
  const tokens: string[] = [];
  let i = 0;
  const n = code.length;
  while (i < n) {
    while (i < n && /\s/.test(code[i]!)) i++;
    if (i >= n) break;
    if (code[i] === '"') {
      i++;
      let val = "";
      while (i < n && code[i] !== '"') {
        if (code[i] === "\\" && i + 1 < n) {
          val += code[i + 1];
          i += 2;
        } else {
          val += code[i];
          i++;
        }
      }
      if (i < n && code[i] === '"') i++;
      tokens.push(val);
    } else {
      let val = "";
      while (i < n && !/\s/.test(code[i]!) && code[i] !== '"') {
        val += code[i];
        i++;
      }
      if (val.length > 0) tokens.push(val);
    }
  }
  return tokens;
}

interface ParsedConditionLine {
  keyword: string;
  operator: ComparisonOp | null;
  values: string[];
}

function parseConditionCode(code: string): ParsedConditionLine | null {
  const tokens = tokenizeCode(code);
  if (tokens.length === 0) return null;
  const keyword = tokens[0]!;
  if (tokens.length >= 2 && OPERATORS.has(tokens[1]!)) {
    return {
      keyword,
      operator: tokens[1] as ComparisonOp,
      values: tokens.slice(2),
    };
  }
  return {
    keyword,
    operator: null,
    values: tokens.slice(1),
  };
}

function quoteFilterValue(val: string): string {
  const escaped = val.replace(/\\/g, "\\\\").replace(/"/g, '\\"');
  return `"${escaped}"`;
}

function parseHeaderLine(line: string): {
  action: "Show" | "Hide" | "Minimal";
  commented: boolean;
  headerComment: string | null;
} | null {
  const activeMatch = line.match(/^\s*(Show|Hide|Minimal)\b(.*)$/);
  if (activeMatch) {
    const rest = activeMatch[2] ?? "";
    const { code, comment } = splitLinePreservingIndent(rest);
    if (code.length === 0) {
      return {
        action: activeMatch[1] as "Show" | "Hide" | "Minimal",
        commented: false,
        headerComment: comment,
      };
    }
  }

  const commentedMatch = line.match(/^\s*#\s*(Show|Hide|Minimal)\b(.*)$/);
  if (commentedMatch) {
    const rest = commentedMatch[2] ?? "";
    const { code, comment } = splitLinePreservingIndent(rest);
    if (code.length === 0) {
      return {
        action: commentedMatch[1] as "Show" | "Hide" | "Minimal",
        commented: true,
        headerComment: comment,
      };
    }
  }

  return null;
}

function isSectionDividerComment(line: string): boolean {
  const trimmed = line.trim();
  if (!trimmed.startsWith("#")) return false;
  return /^#\s*(?:={3,}|-{3,}|\[\[|!)/.test(trimmed);
}

/**
 * Strip a single leading comment marker from a line inside a commented-out block,
 * preserving tabs or spaces used for indentation.
 */
function uncommentLine(line: string): string {
  const m = line.match(/^(\s*)#(.*)$/);
  if (!m) return line;
  const leading = m[1]!;
  let rest = m[2]!;
  // If header line is `# Show`, remove the single space before `Show` so it becomes `Show`.
  // If body line starts with `#\t`, preserve the tab.
  // If body line starts with `#    ` (spaces), remove a single space if followed by more spaces or text.
  if (rest.startsWith(" ")) {
    rest = rest.slice(1);
  }
  return leading + rest;
}

function commentOutLine(line: string): string {
  if (line.trim().length === 0) return line;
  if (line.trimStart().startsWith("#")) return line;
  return `#${line}`;
}

function segmentRawBlocks(lines: string[]): RawBlock[] {
  const blocks: RawBlock[] = [];
  let i = 0;

  while (i < lines.length) {
    const header = parseHeaderLine(lines[i]!);
    if (!header) {
      i++;
      continue;
    }

    let endIdx = i;
    let j = i + 1;

    while (j < lines.length) {
      const next = lines[j]!;
      if (next.trim().length === 0) break;
      if (parseHeaderLine(next) !== null) break;
      if (isSectionDividerComment(next)) break;
      if (header.commented && !next.trimStart().startsWith("#")) break;
      endIdx = j;
      j++;
    }

    blocks.push({
      startIdx: i,
      endIdx,
      action: header.action,
      commented: header.commented,
      headerComment: header.headerComment,
    });

    i = endIdx + 1;
  }

  return blocks;
}

function deduplicateStrings(values: readonly string[] | undefined): string[] {
  if (!values || values.length === 0) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of values) {
    const trimmed = raw.trim();
    if (!trimmed) continue;
    const key = trimmed.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(trimmed);
  }
  return out;
}

function detectBlockIndent(lines: string[], block: RawBlock): string {
  for (let i = block.startIdx + 1; i <= block.endIdx; i++) {
    const { indent, code } = splitLinePreservingIndent(lines[i]!);
    if (code.length > 0 && indent.length > 0) return indent;
  }
  return "    ";
}

function detectLineEnding(text: string): "\r\n" | "\n" {
  return text.includes("\r\n") ? "\r\n" : "\n";
}

function parseLeadingInt(raw: string): number | null {
  const m = raw.match(/^-?\d+/);
  if (!m) return null;
  const n = Number.parseInt(m[0], 10);
  return Number.isFinite(n) ? n : null;
}

function matchesBaseTierTag(headerComment: string | null, baseTier: "a" | "b" | "j"): boolean {
  if (!headerComment) return false;
  const re = /\$tier->([^\s,;]+)/gi;
  const suffixRe = new RegExp(`(?:^|[\\d_\\-])${baseTier}(?:$|[\\d_\\-])`, "i");
  let match: RegExpExecArray | null;
  while ((match = re.exec(headerComment)) !== null) {
    const tag = match[1]!;
    if (suffixRe.test(tag)) return true;
  }
  return false;
}

function matchesUnidTierCondition(cond: ParsedConditionLine, minTier: number): boolean {
  if (cond.keyword !== "UnidentifiedItemTier" || cond.values.length === 0) return false;
  const val = parseLeadingInt(cond.values[0]!);
  if (val === null) return false;
  const op = cond.operator ?? "=";
  switch (op) {
    case ">=":
      return val >= minTier;
    case ">":
      return val + 1 >= minTier;
    case "==":
    case "=":
      return val >= minTier;
    default:
      return false;
  }
}

function matchesRarityExactCondition(cond: ParsedConditionLine, rarity: "Magic" | "Rare"): boolean {
  if (cond.keyword !== "Rarity" || cond.values.length === 0) return false;
  if (cond.operator !== null && !EXACT_OR_EQ_OPS.has(cond.operator)) return false;
  return cond.values.some((v) => v.toLowerCase() === rarity.toLowerCase());
}

/**
 * Step 1: Uncomment NeverSink `#Show` blocks matching `UnidentifiedItemTier >= min_tier`,
 * `Rarity <rarity>`, and optional `$tier->...` base_tier suffix.
 */
function applyUnhideUnidentifiedTiers(
  lines: string[],
  rules: readonly UnidentifiedTierRule[],
  changes: string[],
): string[] {
  if (rules.length === 0) return lines;

  const blocks = segmentRawBlocks(lines);
  const out = [...lines];

  for (const block of blocks) {
    if (!block.commented || block.action !== "Show") continue;

    // Parse conditions from uncommented view of the block
    const conditions: ParsedConditionLine[] = [];
    for (let i = block.startIdx + 1; i <= block.endIdx; i++) {
      const uncommented = uncommentLine(out[i]!);
      const { code } = splitLinePreservingIndent(uncommented);
      if (!code) continue;
      const cond = parseConditionCode(code);
      if (cond) conditions.push(cond);
    }

    const matchedRule = rules.find((rule) => {
      const hasRarity = conditions.some((c) => matchesRarityExactCondition(c, rule.rarity));
      if (!hasRarity) return false;
      const hasTier = conditions.some((c) => matchesUnidTierCondition(c, rule.min_tier));
      if (!hasTier) return false;
      if (rule.base_tier && rule.base_tier !== "all") {
        if (!matchesBaseTierTag(block.headerComment, rule.base_tier)) return false;
      }
      return true;
    });

    if (!matchedRule) continue;

    for (let i = block.startIdx; i <= block.endIdx; i++) {
      out[i] = uncommentLine(out[i]!);
    }

    const tierSuffix =
      matchedRule.base_tier && matchedRule.base_tier !== "all"
        ? `, base_tier=${matchedRule.base_tier}`
        : "";
    changes.push(
      `Uncommented Show block at line ${block.startIdx + 1} (Rarity ${matchedRule.rarity}, UnidentifiedItemTier >= ${matchedRule.min_tier}${tierSuffix})`,
    );
  }

  return out;
}

function isInvisibleColor(args: string[]): boolean {
  if (args.length >= 4) {
    const alpha = parseLeadingInt(args[3]!);
    if (alpha !== null && alpha < 100) return true;
  }
  return false;
}

function buildQuietShowBlockLines(
  headerComment: string | null,
  bodyLines: string[],
  indent: string,
  overrideBaseTypes?: string[],
): string[] {
  const header = headerComment ? `Show ${headerComment}` : "Show";
  const resultBody: string[] = [];

  let hasFontSize = false;
  let hasDisableDropSound = false;
  const seenColors = new Set<string>();
  let wroteBaseType = false;

  for (const rawLine of bodyLines) {
    const { indent: lineIndent, code, comment } = splitLinePreservingIndent(rawLine);
    if (!code) {
      resultBody.push(rawLine);
      continue;
    }

    const tokens = tokenizeCode(code);
    const keyword = tokens[0]!;

    if (overrideBaseTypes && keyword.toLowerCase() === "basetype") {
      if (!wroteBaseType) {
        const quoted = overrideBaseTypes.map(quoteFilterValue).join(" ");
        const suffix = comment ? ` ${comment}` : "";
        resultBody.push(`${lineIndent || indent}BaseType == ${quoted}${suffix}`);
        wroteBaseType = true;
      }
      continue;
    }

    if (LOUD_STYLE_KEYWORDS.has(keyword)) {
      continue;
    }

    if (keyword === "DisableDropSound") {
      hasDisableDropSound = true;
      resultBody.push(rawLine);
      continue;
    }

    if (keyword === "SetFontSize") {
      hasFontSize = true;
      const size = parseLeadingInt(tokens[1] ?? "");
      if (size !== null && size < 30) {
        const suffix = comment ? ` ${comment}` : "";
        resultBody.push(`${lineIndent || indent}SetFontSize 32${suffix}`);
      } else {
        resultBody.push(rawLine);
      }
      continue;
    }

    if (COLOR_KEYWORDS.has(keyword)) {
      seenColors.add(keyword);
      if (isInvisibleColor(tokens.slice(1))) {
        const suffix = comment ? ` ${comment}` : "";
        resultBody.push(`${lineIndent || indent}${QUIET_COLOR_LINES[keyword]!}${suffix}`);
      } else {
        resultBody.push(rawLine);
      }
      continue;
    }

    resultBody.push(rawLine);
  }

  if (overrideBaseTypes && !wroteBaseType) {
    const quoted = overrideBaseTypes.map(quoteFilterValue).join(" ");
    resultBody.unshift(`${indent}BaseType == ${quoted}`);
  }

  if (!hasFontSize) {
    resultBody.push(`${indent}SetFontSize 32`);
  }
  for (const colorKey of ["SetTextColor", "SetBorderColor", "SetBackgroundColor"] as const) {
    if (!seenColors.has(colorKey)) {
      resultBody.push(`${indent}${QUIET_COLOR_LINES[colorKey]!}`);
    }
  }
  if (!hasDisableDropSound) {
    resultBody.push(`${indent}DisableDropSound`);
  }

  return [header, ...resultBody];
}

interface BaseTypeLineInspection {
  lineIdx: number;
  indent: string;
  operator: ComparisonOp | null;
  values: string[];
  comment: string | null;
}

function inspectBaseTypeLines(lines: string[], block: RawBlock): BaseTypeLineInspection[] {
  const inspections: BaseTypeLineInspection[] = [];
  for (let i = block.startIdx + 1; i <= block.endIdx; i++) {
    const { indent, code, comment } = splitLinePreservingIndent(lines[i]!);
    if (!code) continue;
    const cond = parseConditionCode(code);
    if (!cond || cond.keyword.toLowerCase() !== "basetype") continue;
    inspections.push({
      lineIdx: i,
      indent,
      operator: cond.operator,
      values: cond.values,
      comment,
    });
  }
  return inspections;
}

/**
 * Step 2: Convert `Hide` blocks targeting requested splinter `BaseType`s into quiet `Show` blocks.
 * If a `Hide` block targets both requested splinters and other BaseTypes, split out the splinters
 * into a quiet `Show` block directly above the remaining `Hide` block.
 */
function applyShowSplinters(
  lines: string[],
  splintersInput: readonly string[],
  changes: string[],
): string[] {
  const splinters = deduplicateStrings(splintersInput);
  if (splinters.length === 0) return lines;

  const splinterSet = new Set(splinters.map((s) => s.toLowerCase()));
  const blocks = segmentRawBlocks(lines);
  if (blocks.length === 0) return lines;

  // Build output applying replacements per block in reverse order so indices stay valid
  const out = [...lines];

  for (let bIdx = blocks.length - 1; bIdx >= 0; bIdx--) {
    const block = blocks[bIdx]!;
    if (block.commented || block.action !== "Hide") continue;

    const baseLines = inspectBaseTypeLines(out, block).filter(
      (bl) => bl.operator === null || !NEGATION_OPS.has(bl.operator),
    );
    if (baseLines.length === 0) continue;

    const matchedSplinters: string[] = [];
    const remainingByLine = new Map<number, string[]>();
    let totalRemaining = 0;

    for (const bl of baseLines) {
      const remaining: string[] = [];
      for (const val of bl.values) {
        if (splinterSet.has(val.toLowerCase())) {
          if (!matchedSplinters.some((m) => m.toLowerCase() === val.toLowerCase())) {
            matchedSplinters.push(val);
          }
        } else {
          remaining.push(val);
        }
      }
      remainingByLine.set(bl.lineIdx, remaining);
      totalRemaining += remaining.length;
    }

    if (matchedSplinters.length === 0) continue;

    const indent = detectBlockIndent(out, block);
    const bodyLines = out.slice(block.startIdx + 1, block.endIdx + 1);
    const label = matchedSplinters.map(quoteFilterValue).join(", ");

    if (totalRemaining === 0) {
      const quietBlock = buildQuietShowBlockLines(block.headerComment, bodyLines, indent);
      out.splice(block.startIdx, block.endIdx - block.startIdx + 1, ...quietBlock);
      changes.push(
        `Converted Hide block at line ${block.startIdx + 1} to quiet Show for splinter(s): ${label}`,
      );
    } else {
      // Split: insert quiet Show block for matched splinters before the Hide block,
      // and remove matched splinters from the Hide block.
      const quietBlock = buildQuietShowBlockLines(
        block.headerComment,
        bodyLines,
        indent,
        matchedSplinters,
      );

      const updatedHideLines: string[] = [out[block.startIdx]!];
      for (let i = block.startIdx + 1; i <= block.endIdx; i++) {
        const remaining = remainingByLine.get(i);
        if (remaining === undefined) {
          updatedHideLines.push(out[i]!);
          continue;
        }
        if (remaining.length === 0) {
          // Drop emptied BaseType line when other BaseType lines in the same block still have items
          continue;
        }
        const bl = baseLines.find((item) => item.lineIdx === i)!;
        const opStr = bl.operator ? ` ${bl.operator}` : "";
        const quoted = remaining.map(quoteFilterValue).join(" ");
        const suffix = bl.comment ? ` ${bl.comment}` : "";
        updatedHideLines.push(`${bl.indent || indent}BaseType${opStr} ${quoted}${suffix}`);
      }

      out.splice(
        block.startIdx,
        block.endIdx - block.startIdx + 1,
        ...quietBlock,
        "",
        ...updatedHideLines,
      );
      changes.push(
        `Split splinter(s) ${label} out of Hide block at line ${block.startIdx + 1} into quiet Show block`,
      );
    }
  }

  return out;
}

function extractBlockRarities(lines: string[], block: RawBlock): ItemRarity[] | null {
  const rarities: ItemRarity[] = [];
  for (let i = block.startIdx + 1; i <= block.endIdx; i++) {
    const { code } = splitLinePreservingIndent(lines[i]!);
    if (!code) continue;
    const cond = parseConditionCode(code);
    if (!cond || cond.keyword !== "Rarity" || cond.values.length === 0) continue;
    if (cond.operator !== null && !EXACT_OR_EQ_OPS.has(cond.operator)) return null;
    for (const v of cond.values) {
      const normalized = (v.charAt(0).toUpperCase() + v.slice(1).toLowerCase()) as ItemRarity;
      if (ALL_RARITIES.includes(normalized) && !rarities.includes(normalized)) {
        rarities.push(normalized);
      }
    }
  }
  return rarities.length > 0 ? rarities : null;
}

function makeSyntheticBaseItem(baseType: string, rarity: ItemRarity): SimulatedItem {
  return {
    name: baseType,
    itemClass: "",
    baseType,
    rarity,
    itemLevel: 82,
    areaLevel: 82,
    corrupted: false,
    mirrored: false,
    identified: false,
  };
}

function findInsertionIndex(lines: string[]): number {
  const blocks = segmentRawBlocks(lines);
  if (blocks.length > 0) {
    return blocks[0]!.startIdx;
  }
  return lines.length;
}

function insertBlocksAtIndex(lines: string[], index: number, blockLines: string[]): string[] {
  const before = lines.slice(0, index);
  const after = lines.slice(index);

  // Trim trailing empty lines right before insertion only if inserting at EOF
  const result = [...before];
  if (result.length > 0 && result[result.length - 1]!.trim().length > 0) {
    result.push("");
  }
  result.push(...blockLines);
  if (after.length > 0 && after[0]!.trim().length > 0) {
    result.push("");
  }
  result.push(...after);
  return result;
}

function buildUnhiddenRescueBlock(bases: string[], rarity: ItemRarity | null): string[] {
  const quoted = bases.map(quoteFilterValue).join(" ");
  if (rarity === "Unique") {
    return [
      `Show # ${UNHIDDEN_RESCUE_MARKER} (Unique)`,
      `    Rarity == Unique`,
      `    BaseType == ${quoted}`,
      `    SetFontSize 40`,
      `    SetTextColor 175 96 37 255`,
      `    SetBorderColor 175 96 37 255`,
      `    SetBackgroundColor 30 30 30 240`,
      `    PlayAlertSound 3 250`,
      `    MinimapIcon 1 Brown Diamond`,
      `    PlayEffect Brown`,
    ];
  }
  const lines = [`Show # ${UNHIDDEN_RESCUE_MARKER}`];
  if (rarity) {
    lines.push(`    Rarity == ${rarity}`);
  }
  lines.push(
    `    BaseType == ${quoted}`,
    `    SetFontSize 40`,
    `    SetTextColor 255 207 132 255`,
    `    SetBorderColor 255 207 132 255`,
    `    SetBackgroundColor 30 30 30 240`,
    `    PlayAlertSound 2 200`,
    `    MinimapIcon 1 Yellow Diamond`,
    `    PlayEffect Yellow`,
  );
  return lines;
}

/**
 * Step 3: Unhide requested BaseTypes by removing them from active `Hide` block `BaseType` lists
 * (commenting out the `Hide` block if no BaseTypes remain), and injecting a top-of-file `Show`
 * rescue block if any requested BaseType would still evaluate as `Hide`.
 */
function applyUnhideBaseTypes(
  lines: string[],
  baseTypesInput: readonly string[],
  eol: "\r\n" | "\n",
  changes: string[],
): string[] {
  const baseTypes = deduplicateStrings(baseTypesInput);
  if (baseTypes.length === 0) return lines;

  const targetMap = new Map<string, string>(baseTypes.map((b) => [b.toLowerCase(), b]));
  // Track rarities associated with Hide blocks each baseType was removed from
  const removedScopes = new Map<string, { unscoped: boolean; rarities: Set<ItemRarity> }>();

  const blocks = segmentRawBlocks(lines);
  let out = [...lines];

  for (let bIdx = blocks.length - 1; bIdx >= 0; bIdx--) {
    const block = blocks[bIdx]!;
    if (block.commented || block.action !== "Hide") continue;

    const baseLines = inspectBaseTypeLines(out, block).filter(
      (bl) => bl.operator === null || !NEGATION_OPS.has(bl.operator),
    );
    if (baseLines.length === 0) continue;

    const removedInBlock: string[] = [];
    const remainingByLine = new Map<number, string[]>();
    let totalRemaining = 0;

    for (const bl of baseLines) {
      const remaining: string[] = [];
      for (const val of bl.values) {
        const key = val.toLowerCase();
        if (targetMap.has(key)) {
          removedInBlock.push(val);
        } else {
          remaining.push(val);
        }
      }
      remainingByLine.set(bl.lineIdx, remaining);
      totalRemaining += remaining.length;
    }

    if (removedInBlock.length === 0) continue;

    const blockRarities = extractBlockRarities(out, block);
    for (const val of removedInBlock) {
      const key = val.toLowerCase();
      let scope = removedScopes.get(key);
      if (!scope) {
        scope = { unscoped: false, rarities: new Set() };
        removedScopes.set(key, scope);
      }
      if (!blockRarities) {
        scope.unscoped = true;
      } else {
        for (const r of blockRarities) scope.rarities.add(r);
      }
    }

    if (totalRemaining === 0) {
      for (let i = block.startIdx; i <= block.endIdx; i++) {
        out[i] = commentOutLine(out[i]!);
      }
      const uniqueRemoved = deduplicateStrings(removedInBlock).map(quoteFilterValue).join(", ");
      changes.push(
        `Commented out Hide block at line ${block.startIdx + 1} (no BaseTypes left after removing ${uniqueRemoved})`,
      );
    } else {
      const indent = detectBlockIndent(out, block);
      const lineIndicesToDrop: number[] = [];

      for (const bl of baseLines) {
        const remaining = remainingByLine.get(bl.lineIdx)!;
        if (remaining.length === bl.values.length) continue;

        if (remaining.length === 0) {
          lineIndicesToDrop.push(bl.lineIdx);
        } else {
          const opStr = bl.operator ? ` ${bl.operator}` : "";
          const quoted = remaining.map(quoteFilterValue).join(" ");
          const suffix = bl.comment ? ` ${bl.comment}` : "";
          out[bl.lineIdx] = `${bl.indent || indent}BaseType${opStr} ${quoted}${suffix}`;
        }
      }

      for (let d = lineIndicesToDrop.length - 1; d >= 0; d--) {
        out.splice(lineIndicesToDrop[d]!, 1);
      }

      for (const val of deduplicateStrings(removedInBlock)) {
        changes.push(`Removed "${val}" from Hide block at line ${block.startIdx + 1}`);
      }
    }
  }

  // Check if any requested baseType is still hidden after Hide-block edits
  const parsedAfter = parseLootFilter(out.join(eol));
  const rescueUnscoped: string[] = [];
  const rescueByRarity = new Map<ItemRarity, string[]>();

  for (const base of baseTypes) {
    const scope = removedScopes.get(base.toLowerCase());
    if (scope && !scope.unscoped && scope.rarities.size > 0) {
      for (const r of scope.rarities) {
        const evalRes = evaluateItemAgainstFilter(parsedAfter, makeSyntheticBaseItem(base, r));
        if (evalRes.action === "Hide") {
          const list = rescueByRarity.get(r) ?? [];
          list.push(base);
          rescueByRarity.set(r, list);
        }
      }
      continue;
    }

    const hiddenRarities = ALL_RARITIES.filter(
      (r) =>
        evaluateItemAgainstFilter(parsedAfter, makeSyntheticBaseItem(base, r)).action === "Hide",
    );
    if (hiddenRarities.length === 0) continue;

    if (scope?.unscoped || hiddenRarities.length === ALL_RARITIES.length) {
      rescueUnscoped.push(base);
    } else if (hiddenRarities.includes("Unique") && hiddenRarities.length === 1) {
      const list = rescueByRarity.get("Unique") ?? [];
      list.push(base);
      rescueByRarity.set("Unique", list);
    } else {
      rescueUnscoped.push(base);
    }
  }

  const rescueBlocks: string[] = [];
  if (rescueUnscoped.length > 0) {
    if (rescueBlocks.length > 0) rescueBlocks.push("");
    rescueBlocks.push(...buildUnhiddenRescueBlock(rescueUnscoped, null));
    changes.push(
      `Injected top-of-file Show rescue block for BaseType(s): ${rescueUnscoped.map(quoteFilterValue).join(", ")}`,
    );
  }
  for (const [rarity, bases] of rescueByRarity.entries()) {
    if (rescueBlocks.length > 0) rescueBlocks.push("");
    rescueBlocks.push(...buildUnhiddenRescueBlock(bases, rarity));
    changes.push(
      `Injected top-of-file Show rescue block for ${rarity} BaseType(s): ${bases.map(quoteFilterValue).join(", ")}`,
    );
  }

  if (rescueBlocks.length > 0) {
    const insertIdx = findInsertionIndex(out);
    out = insertBlocksAtIndex(out, insertIdx, rescueBlocks);
  }

  return out;
}

function buildCraftingBaseRescueBlock(
  minIlvl: number,
  maxRarity: "Normal" | "Magic" | "Rare",
  bases: string[],
): string[] {
  const quoted = bases.map(quoteFilterValue).join(" ");
  return [
    `Show # ${CRAFTING_RESCUE_MARKER}`,
    `    Mirrored False`,
    `    Corrupted False`,
    `    ItemLevel >= ${minIlvl}`,
    `    Rarity <= ${maxRarity}`,
    `    BaseType == ${quoted}`,
    `    SetFontSize 40`,
    `    SetTextColor 255 207 132 255`,
    `    SetBorderColor 255 207 132 255`,
    `    SetBackgroundColor 30 30 30 240`,
    `    PlayAlertSound 2 200`,
    `    MinimapIcon 1 Yellow Diamond`,
    `    PlayEffect Yellow`,
  ];
}

/**
 * Step 4: Inject (or update existing) top-of-file `Show` rescue block for crafting bases.
 */
function applyRescueCraftingBases(
  lines: string[],
  input: RescueCraftingBasesInput,
  changes: string[],
): string[] {
  const bases = deduplicateStrings(input.base_types);
  if (bases.length === 0) return lines;

  const minIlvl = input.min_ilvl ?? 82;
  const maxRarity = input.max_rarity ?? "Rare";
  const newBlock = buildCraftingBaseRescueBlock(minIlvl, maxRarity, bases);

  const blocks = segmentRawBlocks(lines);
  const existing = blocks.find(
    (b) => !b.commented && b.action === "Show" && b.headerComment?.includes(CRAFTING_RESCUE_MARKER),
  );

  if (existing) {
    const out = [...lines];
    out.splice(existing.startIdx, existing.endIdx - existing.startIdx + 1, ...newBlock);
    changes.push(
      `Updated crafting-base rescue Show block at line ${existing.startIdx + 1} (ItemLevel >= ${minIlvl}, Rarity <= ${maxRarity}, ${bases.length} base type(s))`,
    );
    return out;
  }

  const insertIdx = findInsertionIndex(lines);
  const out = insertBlocksAtIndex(lines, insertIdx, newBlock);
  changes.push(
    `Injected top-of-file crafting-base rescue Show block (ItemLevel >= ${minIlvl}, Rarity <= ${maxRarity}, ${bases.length} base type(s))`,
  );
  return out;
}

/**
 * Deterministically patch a PoE 2 `.filter` file (including 6,000-line NeverSink filters)
 * without hand-editing blocks.
 */
export function patchLootFilter(input: PatchLootFilterInput): PatchLootFilterResult {
  if (typeof input.filter_text !== "string") {
    throw new Error("Loot filter text must be a string");
  }
  if (Buffer.byteLength(input.filter_text, "utf8") > MAX_FILTER_TEXT_BYTES) {
    throw new Error(`Loot filter text exceeds ${MAX_FILTER_TEXT_BYTES} byte safety limit`);
  }

  const eol = detectLineEnding(input.filter_text);
  let lines = input.filter_text.length === 0 ? [] : input.filter_text.split(/\r?\n/);
  const changes: string[] = [];

  if (input.unhide_unidentified_tiers && input.unhide_unidentified_tiers.length > 0) {
    lines = applyUnhideUnidentifiedTiers(lines, input.unhide_unidentified_tiers, changes);
  }

  if (input.show_splinters && input.show_splinters.length > 0) {
    lines = applyShowSplinters(lines, input.show_splinters, changes);
  }

  if (input.unhide_basetypes && input.unhide_basetypes.length > 0) {
    lines = applyUnhideBaseTypes(lines, input.unhide_basetypes, eol, changes);
  }

  if (input.rescue_crafting_bases) {
    lines = applyRescueCraftingBases(lines, input.rescue_crafting_bases, changes);
  }

  const patched_text = lines.join(eol);
  const runAudit = input.run_audit ?? true;

  if (runAudit) {
    const audit = auditLootFilter({ filter_text: patched_text });
    return { patched_text, changes, audit };
  }

  return { patched_text, changes };
}
