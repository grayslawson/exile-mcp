import type { ParsedPobBuild } from "../pob/parser.js";
import {
  auditLootFilter,
  RENAMED_BASETYPES_1_0,
  REMOVED_BASETYPES_1_0,
  VALUABLE_ITEMS_CHECKLIST,
  type AuditLootFilterResult,
} from "./audit.js";
import {
  buildGfnInfo,
  extractBuildPriorityBases,
  sanitizeFilterForGfn,
  type GfnInfo,
  FILTER_THEMES,
  sanitizeBaseTypeName,
  type FilterTheme,
  type StyleTier,
} from "./generator.js";

export interface HealAndRestyleOptions {
  theme?: FilterTheme;
  build?: ParsedPobBuild;
  healDeprecated?: boolean;
  fixGrammar?: boolean;
  injectBuildBases?: boolean;
  extraHideBelowEx?: number;
  livePricesEx?: Record<string, number>;
  gfnSafe?: boolean;
  compact?: boolean;
  gfnSoundMode?: "optional" | "builtin";
}

export interface FilterRestyleChange {
  type: "renamed" | "removed" | "restyle" | "injected" | "poe1_trap" | "grammar";
  detail: string;
  line?: number;
}

export interface HealAndRestyleResult {
  filterText: string;
  changes: FilterRestyleChange[];
  auditBefore: AuditLootFilterResult;
  auditAfter: AuditLootFilterResult;
  gfn?: GfnInfo;
}

const RENAMED_MAP = new Map<string, { from: string; to: string }>(
  Object.entries(RENAMED_BASETYPES_1_0).map(([from, to]) => [from.toLowerCase(), { from, to }]),
);

const REMOVED_MAP = new Map<string, string>(
  REMOVED_BASETYPES_1_0.map((name) => [name.toLowerCase(), name]),
);

const POE1_TRAP_KEYWORDS = new Set<string>([
  "linkedsockets",
  "socketgroup",
  "rgb",
  "shaperitem",
  "elderitem",
  "synthesiseditem",
]);
const NON_NEGATIVE_CONDITION_KEYWORDS = new Set<string>([
  "itemlevel",
  "arealevel",
  "quality",
  "sockets",
  "gemlevel",
  "waystonetier",
  "stacksize",
]);
const COLOR_KEYWORDS = new Set<string>([
  "settextcolor",
  "setbordercolor",
  "setbackgroundcolor",
]);
const SOUND_VOLUME_KEYWORDS = new Set<string>([
  "playalertsound",
  "playalertsoundpositional",
  "customalertsound",
  "customalertsoundoptional",
]);
const SOUND_FALLBACK_KEYWORDS = new Set<string>([
  "playalertsound",
  "playalertsoundpositional",
]);
const OPERATORS = new Set<string>(["==", "!=", "<=", ">=", "=", "!", "<", ">"]);
const VALUABLE_BASE_SET = new Set<string>(
  VALUABLE_ITEMS_CHECKLIST.map((v) => v.item.baseType.toLowerCase()),
);

const CHASE_KEYWORDS = [
  "mirror of kalandra",
  "hinekora's lock",
  "divine orb",
  "fracturing orb",
  "perfect jeweller's orb",
  "omen of light",
  "omen of whittling",
];

interface SplitLine {
  indent: string;
  code: string;
  comment: string | null;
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
        if (code[i] === "\\" && i + 1 < n && (code[i + 1] === '"' || code[i + 1] === "\\")) {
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

function quoteBaseValues(values: string[]): string {
  return values.map((v) => `"${v.replace(/"/g, '\\"')}"`).join(" ");
}

interface RawLineEntry {
  lineNum: number;
  text: string;
}

interface RawBlock {
  action: "Show" | "Hide" | "Minimal";
  lines: RawLineEntry[];
  disabled?: boolean;
}

function splitIntoBlocks(filterText: string): {
  preamble: RawLineEntry[];
  blocks: RawBlock[];
} {
  const rawLines = filterText.split(/\r?\n/);
  const preamble: RawLineEntry[] = [];
  const blocks: RawBlock[] = [];
  let current: RawBlock | null = null;

  for (let i = 0; i < rawLines.length; i++) {
    const lineNum = i + 1;
    const text = rawLines[i]!;
    const { code } = splitLinePreservingIndent(text);
    const tokens = code ? tokenizeCode(code) : [];
    const first = tokens[0];

    if (first === "Show" || first === "Hide" || first === "Minimal") {
      if (current) blocks.push(current);
      current = { action: first, lines: [{ lineNum, text }] };
      continue;
    }

    if (!current) {
      preamble.push({ lineNum, text });
    } else {
      current.lines.push({ lineNum, text });
    }
  }

  if (current) blocks.push(current);
  return { preamble, blocks };
}

function commentOutLine(raw: string, tag: string): string {
  const trimmed = raw.trimStart();
  if (!trimmed) return raw;
  if (trimmed.startsWith("#")) return raw;
  const indent = raw.slice(0, raw.length - trimmed.length);
  return `${indent}# [${tag}] ${trimmed}`;
}

function detectBlockTier(block: RawBlock): StyleTier {
  let fontSize = 0;
  let hasAlertSound = false;
  let isHighAlert = false;
  let hasMinimapIcon = false;
  let allText = "";

  for (const entry of block.lines) {
    const { code } = splitLinePreservingIndent(entry.text);
    if (!code) continue;
    allText += ` ${code.toLowerCase()}`;
    const tokens = tokenizeCode(code);
    const kw = tokens[0]?.toLowerCase();
    if (kw === "setfontsize") {
      const n = Number.parseInt(tokens[1] ?? "", 10);
      if (Number.isFinite(n)) fontSize = n;
    } else if (
      kw === "playalertsound" ||
      kw === "playalertsoundpositional" ||
      kw === "customalertsound"
    ) {
      hasAlertSound = true;
      if (tokens[1] === "6") isHighAlert = true;
    } else if (kw === "minimapicon") {
      hasMinimapIcon = true;
    }
  }

  if (CHASE_KEYWORDS.some((k) => allText.includes(k)) || fontSize >= 44 || isHighAlert) {
    return "chase";
  }
  if (allText.includes("pinnacle keys")) return "pinnacle";
  if (allText.includes('"omen"') || allText.includes("class omen")) return "omen";
  if (allText.includes("uncut") || allText.includes("gemlevel")) return "gem";
  if (allText.includes("waystones") || allText.includes("waystonetier")) return "waystone";
  if (allText.includes("rarity == unique") || allText.includes("rarity unique")) return "unique";
  if (allText.includes("quality >= 21") || allText.includes("sockets >= 3")) return "exceptional";
  if (allText.includes("itemlevel >= 81") || allText.includes("itemlevel >= 82")) return "base";
  if (fontSize >= 40 || hasAlertSound || hasMinimapIcon) return "high";
  return "mid";
}

function appendHealTag(comment: string | null): string {
  if (!comment) return "# [exile-mcp healed]";
  if (comment.includes("[exile-mcp healed]")) return comment;
  return `${comment} [exile-mcp healed]`;
}

function parseStrictIntToken(raw: string): number | null {
  if (!/^-?\d+$/.test(raw.trim())) return null;
  const n = Number.parseInt(raw.trim(), 10);
  return Number.isSafeInteger(n) ? n : null;
}

function clampInt(n: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, n));
}

function formatTokenIfNeeded(tok: string): string {
  if (tok === "" || /\s/.test(tok) || tok.includes('"')) {
    return `"${tok.replace(/"/g, '\\"')}"`;
  }
  return tok;
}

interface HealBlockOptions {
  healDeprecated: boolean;
  fixGrammar: boolean;
  gfnSafe: boolean;
}

function healBlock(
  block: RawBlock,
  changes: FilterRestyleChange[],
  opts: HealBlockOptions = { healDeprecated: true, fixGrammar: true, gfnSafe: false },
): void {
  let emptyBaseTypeRemoved = false;
  let remainingConditions = 0;
  let hadConditions = false;
  let removedPoe1Trap = false;
  let sawContinue = false;
  let hasBuiltInSoundFallback = false;
  let optionalSoundInsertIdx: number | null = null;
  let blockIndent = "    ";

  const updatedLines: RawLineEntry[] = [];

  for (let idx = 0; idx < block.lines.length; idx++) {
    const entry = block.lines[idx]!;
    const { indent, code, comment } = splitLinePreservingIndent(entry.text);
    if (!code) {
      updatedLines.push(entry);
      continue;
    }
    if (idx > 0 && indent.length > 0) blockIndent = indent;

    if (opts.fixGrammar && sawContinue) {
      changes.push({
        type: "grammar",
        detail: `Commented out unreachable directive "${code}" after Continue`,
        line: entry.lineNum,
      });
      updatedLines.push({
        lineNum: entry.lineNum,
        text: commentOutLine(entry.text, "exile-mcp healed: unreachable after Continue"),
      });
      continue;
    }

    const tokens = tokenizeCode(code);
    const first = tokens[0] ?? "";
    const firstLower = first.toLowerCase();
    const commentSuffix = comment ? ` ${comment}` : "";

    if (first === "Show" || first === "Hide" || first === "Minimal") {
      updatedLines.push(entry);
      continue;
    }

    if (first === "Continue") {
      sawContinue = true;
      updatedLines.push(entry);
      continue;
    }

    if (
      firstLower === "setfontsize" ||
      COLOR_KEYWORDS.has(firstLower) ||
      SOUND_VOLUME_KEYWORDS.has(firstLower) ||
      firstLower === "disabledropsound" ||
      firstLower === "enabledropsound" ||
      firstLower === "disabledropsoundifalertsound" ||
      firstLower === "enabledropsoundifalertsound" ||
      firstLower === "minimapicon" ||
      firstLower === "playeffect"
    ) {
      if (SOUND_FALLBACK_KEYWORDS.has(firstLower)) {
        hasBuiltInSoundFallback = true;
      }

      if (opts.fixGrammar && firstLower === "setfontsize" && tokens.length >= 2) {
        const size = parseStrictIntToken(tokens[1]!);
        if (size !== null && (size < 18 || size > 45)) {
          const clamped = clampInt(size, 18, 45);
          changes.push({
            type: "grammar",
            detail: `Clamped SetFontSize ${size} -> ${clamped}`,
            line: entry.lineNum,
          });
          updatedLines.push({
            lineNum: entry.lineNum,
            text: `${indent}${first} ${clamped}${commentSuffix}`,
          });
          continue;
        }
      }

      if (opts.fixGrammar && COLOR_KEYWORDS.has(firstLower) && tokens.length >= 2) {
        const channels = tokens.slice(1, 5);
        const rest = tokens.slice(5);
        let changed = false;
        const clampedChannels = channels.map((tok) => {
          const v = parseStrictIntToken(tok);
          if (v !== null && (v < 0 || v > 255)) {
            changed = true;
            return String(clampInt(v, 0, 255));
          }
          return tok;
        });
        if (changed) {
          changes.push({
            type: "grammar",
            detail: `Clamped ${first} RGBA channels (${channels.join(" ")} -> ${clampedChannels.join(" ")})`,
            line: entry.lineNum,
          });
          const rebuiltTokens = [...clampedChannels, ...rest].join(" ");
          updatedLines.push({
            lineNum: entry.lineNum,
            text: `${indent}${first} ${rebuiltTokens}${commentSuffix}`,
          });
          continue;
        }
      }

      if (opts.fixGrammar && SOUND_VOLUME_KEYWORDS.has(firstLower)) {
        const isCustom = firstLower === "customalertsound" || firstLower === "customalertsoundoptional";
        const hasPositional = isCustom && tokens[1]?.toLowerCase() === "positional";
        const fileIdx = hasPositional ? 2 : 1;
        const volIdx = fileIdx + 1;
        if (tokens.length > volIdx) {
          const vol = parseStrictIntToken(tokens[volIdx]!);
          if (vol !== null && (vol < 0 || vol > 300)) {
            const clamped = clampInt(vol, 0, 300);
            changes.push({
              type: "grammar",
              detail: `Clamped ${first} volume ${vol} -> ${clamped}`,
              line: entry.lineNum,
            });
            const posArg = hasPositional ? [tokens[1]!] : [];
            const soundArg = isCustom
              ? `"${tokens[fileIdx]!.replace(/"/g, '\\"')}"`
              : formatTokenIfNeeded(tokens[fileIdx]!);
            const trailing = tokens.slice(volIdx + 1).map(formatTokenIfNeeded);
            const rebuilt = [first, ...posArg, soundArg, String(clamped), ...trailing].join(" ");
            updatedLines.push({
              lineNum: entry.lineNum,
              text: `${indent}${rebuilt}${commentSuffix}`,
            });
            if (firstLower === "customalertsoundoptional" && optionalSoundInsertIdx === null) {
              optionalSoundInsertIdx = updatedLines.length;
            }
            continue;
          }
        }
      }

      updatedLines.push(entry);
      if (firstLower === "customalertsoundoptional" && optionalSoundInsertIdx === null) {
        optionalSoundInsertIdx = updatedLines.length;
      }
      continue;
    }

    hadConditions = true;

    if (opts.healDeprecated && POE1_TRAP_KEYWORDS.has(firstLower)) {
      removedPoe1Trap = true;
      changes.push({
        type: "poe1_trap",
        detail: `Removed PoE1-only directive "${code}"`,
        line: entry.lineNum,
      });
      updatedLines.push({
        lineNum: entry.lineNum,
        text: commentOutLine(entry.text, "exile-mcp healed"),
      });
      continue;
    }

    if (opts.fixGrammar) {
      // Fix HasExplicitMod missing whitespace:
      // e.g. `HasExplicitMod>=2 "Foo"` or `HasExplicitMod >=2 "Foo"` -> `HasExplicitMod >= 2 "Foo"`
      const gluedKwMatch = first.match(/^(HasExplicitMod)(>=|<=|==|!=|>|<|=)(\d*)$/i);
      if (gluedKwMatch) {
        const op = gluedKwMatch[2]!;
        const count = gluedKwMatch[3]!;
        const rebuiltArgs = count
          ? [op, count, ...tokens.slice(1).map((t) => `"${t.replace(/"/g, '\\"')}"`)]
          : [op, tokens[1] ?? "", ...tokens.slice(2).map((t) => `"${t.replace(/"/g, '\\"')}"`)].filter(Boolean);
        const rebuilt = `${indent}HasExplicitMod ${rebuiltArgs.join(" ")}${commentSuffix}`;
        changes.push({
          type: "grammar",
          detail: `Inserted missing whitespace in HasExplicitMod ("${code}" -> "HasExplicitMod ${rebuiltArgs.join(" ")}")`,
          line: entry.lineNum,
        });
        remainingConditions++;
        updatedLines.push({ lineNum: entry.lineNum, text: rebuilt });
        continue;
      }

      if (firstLower === "hasexplicitmod" && tokens.length >= 2) {
        const gluedOpCount = tokens[1]!.match(/^(>=|<=|==|!=|>|<|=)(\d+)$/);
        if (gluedOpCount) {
          const op = gluedOpCount[1]!;
          const count = gluedOpCount[2]!;
          const modArgs = tokens.slice(2).map((t) => `"${t.replace(/"/g, '\\"')}"`);
          const rebuiltBody = ["HasExplicitMod", op, count, ...modArgs].join(" ");
          changes.push({
            type: "grammar",
            detail: `Inserted missing whitespace in HasExplicitMod ("${code}" -> "${rebuiltBody}")`,
            line: entry.lineNum,
          });
          remainingConditions++;
          updatedLines.push({ lineNum: entry.lineNum, text: `${indent}${rebuiltBody}${commentSuffix}` });
          continue;
        }
      }

      if (NON_NEGATIVE_CONDITION_KEYWORDS.has(firstLower)) {
        const hasOp = tokens.length >= 2 && OPERATORS.has(tokens[1]!);
        const op = hasOp ? tokens[1]! : null;
        const rawValues = hasOp ? tokens.slice(2) : tokens.slice(1);
        let clampedAny = false;
        const clampedValues = rawValues.map((val) => {
          const n = parseStrictIntToken(val);
          if (n !== null && n < 0) {
            clampedAny = true;
            changes.push({
              type: "grammar",
              detail: `Clamped negative ${first} ${n} -> 0`,
              line: entry.lineNum,
            });
            return "0";
          }
          return val;
        });
        if (clampedAny) {
          const opPart = op ? ` ${op}` : "";
          remainingConditions++;
          updatedLines.push({
            lineNum: entry.lineNum,
            text: `${indent}${first}${opPart} ${clampedValues.join(" ")}${commentSuffix}`,
          });
          continue;
        }
      }
    }

    if (opts.healDeprecated && firstLower === "basetype") {
      const hasOp = tokens.length >= 2 && OPERATORS.has(tokens[1]!);
      const op = hasOp ? tokens[1]! : null;
      const rawValues = hasOp ? tokens.slice(2) : tokens.slice(1);
      const keptValues: string[] = [];
      let lineChanged = false;

      for (const val of rawValues) {
        const key = val.trim().toLowerCase();
        if (!key) continue;

        const removed = REMOVED_MAP.get(key);
        if (removed) {
          lineChanged = true;
          changes.push({
            type: "removed",
            detail: `Removed deprecated PoE 2 1.0.0 BaseType "${removed}"`,
            line: entry.lineNum,
          });
          continue;
        }

        const renamed = RENAMED_MAP.get(key);
        if (renamed) {
          lineChanged = true;
          keptValues.push(renamed.to);
          changes.push({
            type: "renamed",
            detail: `Replaced "${renamed.from}" -> "${renamed.to}"`,
            line: entry.lineNum,
          });
          continue;
        }

        keptValues.push(val);
      }

      if (rawValues.length > 0 && keptValues.length === 0) {
        emptyBaseTypeRemoved = true;
        updatedLines.push({
          lineNum: entry.lineNum,
          text: commentOutLine(entry.text, "exile-mcp healed: all BaseTypes removed"),
        });
        continue;
      }

      remainingConditions++;
      if (lineChanged) {
        const opPart = op ? ` ${op}` : "";
        const rebuilt = `${indent}${first}${opPart} ${quoteBaseValues(keptValues)} ${appendHealTag(comment)}`;
        updatedLines.push({ lineNum: entry.lineNum, text: rebuilt });
      } else {
        updatedLines.push(entry);
      }
      continue;
    }

    remainingConditions++;
    updatedLines.push(entry);
  }

  // Comment out the whole block if all BaseTypes on a BaseType line were removed,
  // or if removing PoE1 directives left the block completely unconditional.
  if (emptyBaseTypeRemoved || (removedPoe1Trap && hadConditions && remainingConditions === 0)) {
    block.disabled = true;
    const reason = emptyBaseTypeRemoved
      ? "exile-mcp healed: block disabled (all BaseTypes removed)"
      : "exile-mcp healed: block disabled (no valid PoE 2 conditions left)";
    block.lines = updatedLines.map((entry, idx) => {
      const trimmed = entry.text.trimStart();
      if (!trimmed || trimmed.startsWith("#")) return entry;
      return {
        lineNum: entry.lineNum,
        text: commentOutLine(entry.text, idx === 0 ? reason : "exile-mcp healed"),
      };
    });
  } else {
    if (
      opts.fixGrammar &&
      !opts.gfnSafe &&
      optionalSoundInsertIdx !== null &&
      !hasBuiltInSoundFallback
    ) {
      updatedLines.splice(optionalSoundInsertIdx, 0, {
        lineNum: 0,
        text: `${blockIndent}PlayAlertSound 1 200 # [exile-mcp healed: fallback for CustomAlertSoundOptional]`,
      });
      changes.push({
        type: "grammar",
        detail: "Appended PlayAlertSound 1 200 fallback for CustomAlertSoundOptional",
        line: block.lines[0]?.lineNum,
      });
    }
    block.lines = updatedLines;
  }
}

function restyleShowBlock(
  block: RawBlock,
  theme: FilterTheme,
  changes: FilterRestyleChange[],
): void {
  if (block.disabled || block.action !== "Show") return;
  const tier = detectBlockTier(block);
  const spec = FILTER_THEMES[theme][tier];

  let hasTextColor = false;
  let hasBorderColor = false;
  let hasBackgroundColor = false;
  let blockIndent = "    ";
  let lastNonEmptyIdx = 0;
  let continueIdx = -1;

  for (let i = 0; i < block.lines.length; i++) {
    const entry = block.lines[i]!;
    const { indent, code, comment } = splitLinePreservingIndent(entry.text);
    if (!code) continue;
    lastNonEmptyIdx = i;
    if (i > 0 && indent.length > 0) blockIndent = indent;
    const tokens = tokenizeCode(code);
    const kw = tokens[0]?.toLowerCase();
    if (kw === "continue" && continueIdx === -1) continueIdx = i;
    const commentSuffix = comment ? ` ${comment}` : "";

    if (kw === "settextcolor") {
      hasTextColor = true;
      const next = `${indent}SetTextColor ${spec.textColor}${commentSuffix}`;
      if (next !== entry.text) {
        entry.text = next;
        changes.push({
          type: "restyle",
          detail: `Restyled SetTextColor to ${theme}/${tier} (${spec.textColor})`,
          line: entry.lineNum,
        });
      }
    } else if (kw === "setbordercolor") {
      hasBorderColor = true;
      const next = `${indent}SetBorderColor ${spec.borderColor}${commentSuffix}`;
      if (next !== entry.text) {
        entry.text = next;
        changes.push({
          type: "restyle",
          detail: `Restyled SetBorderColor to ${theme}/${tier} (${spec.borderColor})`,
          line: entry.lineNum,
        });
      }
    } else if (kw === "setbackgroundcolor") {
      hasBackgroundColor = true;
      const next = `${indent}SetBackgroundColor ${spec.backgroundColor}${commentSuffix}`;
      if (next !== entry.text) {
        entry.text = next;
        changes.push({
          type: "restyle",
          detail: `Restyled SetBackgroundColor to ${theme}/${tier} (${spec.backgroundColor})`,
          line: entry.lineNum,
        });
      }
    }
  }

  const additions: RawLineEntry[] = [];
  if (!hasTextColor) {
    additions.push({ lineNum: 0, text: `${blockIndent}SetTextColor ${spec.textColor}` });
  }
  if (!hasBorderColor) {
    additions.push({ lineNum: 0, text: `${blockIndent}SetBorderColor ${spec.borderColor}` });
  }
  if (!hasBackgroundColor) {
    additions.push({ lineNum: 0, text: `${blockIndent}SetBackgroundColor ${spec.backgroundColor}` });
  }
  if (additions.length > 0) {
    block.lines.splice(continueIdx >= 0 ? continueIdx : lastNonEmptyIdx + 1, 0, ...additions);
    changes.push({
      type: "restyle",
      detail: `Applied ${theme}/${tier} color palette to Show block`,
      line: block.lines[0]?.lineNum,
    });
  }
}

/**
 * Heal PoE 2 1.0.0c deprecated/removed BaseTypes and PoE1 traps in an existing `.filter`
 * (such as NeverSink), optionally restyle with a FilterTheme and inject PoB2 build-priority bases.
 */
export function healAndRestyleFilter(
  filterText: string,
  opts: HealAndRestyleOptions = {},
): HealAndRestyleResult {
  const auditBefore = auditLootFilter({ filter_text: filterText });
  const healDeprecated = opts.gfnSafe ? true : (opts.healDeprecated ?? true);
  const fixGrammar = healDeprecated ? (opts.fixGrammar ?? true) : (opts.fixGrammar ?? false);
  const injectBuildBases = opts.injectBuildBases ?? Boolean(opts.build);
  const theme = opts.theme;
  const palette = FILTER_THEMES[theme ?? "obsidian_gold"];
  const changes: FilterRestyleChange[] = [];

  const { preamble, blocks } = splitIntoBlocks(filterText);

  if (healDeprecated || fixGrammar) {
    for (const block of blocks) {
      healBlock(block, changes, {
        healDeprecated,
        fixGrammar,
        gfnSafe: Boolean(opts.gfnSafe),
      });
    }
  }

  if (theme) {
    for (const block of blocks) {
      restyleShowBlock(block, theme, changes);
    }
  }

  const prependedBlocks: string[] = [];
  const protectedBaseKeys = new Set<string>();

  if (injectBuildBases && opts.build) {
    const warnings: string[] = [];
    const buildBases = extractBuildPriorityBases(opts.build, warnings);
    for (const w of warnings) {
      changes.push({ type: "renamed", detail: w });
    }

    if (buildBases.length > 0) {
      const baseNames = buildBases.map((b) => b.baseType);
      for (const name of baseNames) protectedBaseKeys.add(name.toLowerCase());
      const style = palette.build_base;
      prependedBlocks.push(
        [
          `# [exile-mcp build-priority bases] (${opts.build.ascendancy || opts.build.className} lvl ${opts.build.level})`,
          `Show # [exile-mcp build-priority bases] Equipped Endgame Bases (ilvl 81+)`,
          `    ItemLevel >= 81`,
          `    Rarity <= Rare`,
          `    BaseType == ${quoteBaseValues(baseNames)}`,
          `    SetFontSize ${style.fontSize}`,
          `    SetTextColor ${style.textColor}`,
          `    SetBorderColor ${style.borderColor}`,
          `    SetBackgroundColor ${style.backgroundColor}`,
          ...(style.alertSound ? [`    ${style.alertSound}`] : []),
          ...(style.minimapIcon ? [`    MinimapIcon ${style.minimapIcon}`] : []),
          ...(style.playEffect ? [`    PlayEffect ${style.playEffect}`] : []),
        ].join("\n"),
      );
      changes.push({
        type: "injected",
        detail: `Injected # [exile-mcp build-priority bases] block for ${baseNames.length} equipped base(s): ${baseNames.join(", ")}`,
      });
    }
  }

  if (opts.livePricesEx) {
    const warnings: string[] = [];
    const highValue: string[] = [];
    const hideCheap: string[] = [];
    const threshold = opts.extraHideBelowEx;

    for (const [rawName, price] of Object.entries(opts.livePricesEx)) {
      if (!Number.isFinite(price)) continue;
      const clean = sanitizeBaseTypeName(rawName, warnings, "livePricesEx");
      if (!clean) continue;
      const key = clean.toLowerCase();
      if (price >= 5) {
        highValue.push(clean);
      } else if (
        threshold !== undefined &&
        price < threshold &&
        !VALUABLE_BASE_SET.has(key) &&
        !protectedBaseKeys.has(key)
      ) {
        hideCheap.push(clean);
      }
    }

    if (highValue.length > 0) {
      const style = palette.chase;
      prependedBlocks.push(
        [
          `Show # [exile-mcp live-price highlights] >= 5 ex`,
          `    BaseType == ${quoteBaseValues(highValue)}`,
          `    SetFontSize ${style.fontSize}`,
          `    SetTextColor ${style.textColor}`,
          `    SetBorderColor ${style.borderColor}`,
          `    SetBackgroundColor ${style.backgroundColor}`,
          ...(style.alertSound ? [`    ${style.alertSound}`] : []),
          ...(style.minimapIcon ? [`    MinimapIcon ${style.minimapIcon}`] : []),
          ...(style.playEffect ? [`    PlayEffect ${style.playEffect}`] : []),
        ].join("\n"),
      );
      changes.push({
        type: "injected",
        detail: `Injected live-price highlight block for ${highValue.length} item(s)`,
      });
    }

    if (hideCheap.length > 0) {
      prependedBlocks.push(
        [
          `Hide # [exile-mcp live-price hide] < ${threshold} ex`,
          `    BaseType == ${quoteBaseValues(hideCheap)}`,
        ].join("\n"),
      );
      changes.push({
        type: "injected",
        detail: `Injected live-price hide block for ${hideCheap.length} item(s) below ${threshold} ex`,
      });
    }
  }

  const preambleText = preamble.map((l) => l.text).join("\n").trimEnd();
  const blocksText = blocks.map((b) => b.lines.map((l) => l.text).join("\n")).join("\n");

  const parts: string[] = [];
  if (preambleText) parts.push(preambleText);
  if (prependedBlocks.length > 0) parts.push(prependedBlocks.join("\n\n"));
  if (blocksText) parts.push(blocksText);

  let outText = `${parts.join("\n\n")}\n`;
  let gfnSanitized: ReturnType<typeof sanitizeFilterForGfn> | undefined;
  if (opts.gfnSafe || opts.compact) {
    gfnSanitized = sanitizeFilterForGfn(outText, { soundMode: opts.gfnSoundMode, compact: opts.compact });
    outText = gfnSanitized.filterText;
  }
  const auditAfter = auditLootFilter({ filter_text: outText });

  return {
    filterText: outText,
    changes,
    auditBefore,
    auditAfter,
    ...(opts.gfnSafe && gfnSanitized
      ? { gfn: buildGfnInfo(gfnSanitized, auditAfter.deprecated_basetypes.length) }
      : {}),
  };
}
