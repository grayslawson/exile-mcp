import { RE2JS } from "re2js";
import {
  loadBundledModPools,
  resolveBundledModPool,
  type BundledModPoolPack,
} from "../data/pools.js";
import {
  POE2_RELIC_MODS,
  POE2_TABLET_MODS,
  type Poe2ReSimpleMod,
} from "../data/poe2re-tables.js";
import {
  WAYSTONE_BUILD_PRESETS,
  WAYSTONE_HEADER_AND_PROPERTY_LINES,
  WAYSTONE_MODS,
  WAYSTONE_OPTIMIZATION_TABLE,
  WAYSTONE_PRESET_ALIASES,
  type WaystoneBuildPreset,
  type WaystoneMod,
} from "../data/waystone-mods.js";
import type { CompiledRegexResult, ModTierSpec, RegexClauseResult } from "../types.js";

export interface CompileRegexInput {
  domain?: string;
  must_match?: string | string[];
  include?: string | string[];
  any_match?: string | string[];
  wanted_mods?: string | string[];
  want?: string | string[];
  want_mods?: string | string[];
  wanted_mods_match?: "any" | "all";
  exclude?: string | string[];
  avoid?: string | string[];
  avoid_mods?: string | string[];
  avoid_hazards?: boolean;
  archetypes?: string | string[];
  build_preset?: string;
  poe2_re_compatible?: boolean;
  round10?: boolean;
  optimize_tokens?: boolean;
  max_chars?: number;
  min_tier?: number;
  max_tier?: number;
  min_revives?: number;
  max_revives?: number;
  rarity?: string | string[];
  corrupted?: boolean;
  uncorrupted?: boolean;
  min_pack_size?: number;
  min_item_quantity?: number;
  min_item_rarity?: number;
  min_rarity?: number;
  min_waystone_drop?: number;
  min_waystone_drop_chance?: number;
  min_monster_rarity?: number;
  min_monster_effectiveness?: number;
  delirious?: boolean;
  tablet_types?: string | string[];
  min_uses?: number;
  min_ilvl?: number;
  max_ilvl?: number;
  min_clvl?: number;
  max_clvl?: number;
  quality?: boolean;
  sockets?: boolean;
  min_value?: number;
  base?: string;
  custom_pool?: readonly WaystoneMod[];
}

export interface RegexDiagnosticClause {
  raw: string;
  pattern: string;
  negated: boolean;
  negation_style: "none" | "bare" | "inside_quotes" | "outside_quotes";
  passed: boolean;
  matched_lines: string[];
  error?: string;
}

export interface RegexDiagnosticResult {
  matched: boolean;
  syntax_errors: string[];
  warnings: string[];
  clauses: RegexDiagnosticClause[];
}

export const POE2_DEFAULT_COMPACT_LIMIT = 50;
export const POE2_CLIENT_MAX_CHARS = 250;
const MAX_REGEX_INPUT_TERMS = 100;
const MAX_REGEX_TERM_CHARS = 200;

const ARCHETYPE_TO_PRESET: Record<string, WaystoneBuildPreset> = {
  ...WAYSTONE_PRESET_ALIASES,
};

function normalizeKey(raw: string): string {
  return raw.trim().toLowerCase().replace(/[-\s]+/g, "_");
}

function resolvePreset(raw: string): WaystoneBuildPreset | undefined {
  return ARCHETYPE_TO_PRESET[normalizeKey(raw)];
}

function asList(v?: string | string[]): string[] {
  if (!v) return [];
  return (Array.isArray(v) ? v : [v])
    .slice(0, MAX_REGEX_INPUT_TERMS)
    .map((s) => String(s).trim().slice(0, MAX_REGEX_TERM_CHARS))
    .filter(Boolean);
}

function escapeRegExpLiteral(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

const expandedModLinesCache = new WeakMap<WaystoneMod, readonly string[]>();
const normalizedModLinesCache = new WeakMap<WaystoneMod, readonly string[]>();

function normalizeModTemplate(raw: string): string {
  return raw
    .toLowerCase()
    .replace(/\(\s*\d+\s*[–-]\s*\d+\s*\)/g, "#")
    .replace(/[+-]?\d+(?:\.\d+)?/g, "#")
    .replace(/[,;:]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function getNormalizedModLines(mod: WaystoneMod): readonly string[] {
  const cached = normalizedModLinesCache.get(mod);
  if (cached) return cached;
  const rawLines = mod.rawText
    ? mod.rawText.split("|").map(normalizeModTemplate).filter(Boolean)
    : [];
  const textLines = mod.text.split(/\r?\n/).map(normalizeModTemplate).filter(Boolean);
  const res = [...new Set([...textLines, ...rawLines])];
  normalizedModLinesCache.set(mod, res);
  return res;
}

function expandModLines(mod: WaystoneMod): readonly string[] {
  const cached = expandedModLinesCache.get(mod);
  if (cached) return cached;
  const rawLines = mod.rawText
    ? mod.rawText
        .replace(/\(\d+-\d+\)/g, "25")
        .split("|")
        .map((s) => s.trim())
        .filter(Boolean)
    : [];
  const textLines = mod.text
    .split(/\r?\n/)
    .map((s) => s.trim())
    .filter(Boolean);
  const res = [...new Set([...textLines, ...rawLines])];
  expandedModLinesCache.set(mod, res);
  return res;
}

const EDGE_WS_OR_META_RE = /^\s|\s$|[\\^$*+?.()|[\]{}"!]/;
const DIGIT_RE = /\d/;
const NON_ALPHA_SPACE_RE = /[^a-z\s]/g;
const MULTI_SPACE_RE = /\s+/g;

/**
 * Lowercased helper for `findMinimalUniqueToken`: finds the shortest substring (length >= 3)
 * inside `targetLower` that NEVER matches any string in `forbiddenLower`.
 */
export function findMinimalUniqueTokenLower(
  targetLower: string,
  forbiddenLower: readonly string[],
  forbiddenBlob?: string,
): string {
  const maxLen = Math.min(24, targetLower.length);

  for (let len = 3; len <= maxLen; len++) {
    for (let i = 0; i <= targetLower.length - len; i++) {
      const sub = targetLower.slice(i, i + len);
      // Avoid leading/trailing whitespace or regex metacharacters
      if (EDGE_WS_OR_META_RE.test(sub)) continue;
      // Avoid digits (rolls vary!)
      if (DIGIT_RE.test(sub)) continue;
      if (forbiddenBlob !== undefined && !sub.includes("\u0000")) {
        if (!forbiddenBlob.includes(sub)) return sub;
      } else if (forbiddenLower.every((bad) => !bad.includes(sub))) {
        return sub;
      }
    }
  }
  // Fallback: sanitized alpha phrase
  return targetLower.replace(NON_ALPHA_SPACE_RE, "").replace(MULTI_SPACE_RE, " ").trim().slice(0, 24);
}

/**
 * Finds the shortest case-insensitive substring (length >= 3) inside `target` that matches
 * `target` and NEVER matches any string in `forbidden` (0 false positives).
 */
export function findMinimalUniqueToken(target: string, forbidden: readonly string[]): string {
  const fLower = forbidden.map((x) => x.toLowerCase());
  return findMinimalUniqueTokenLower(target.toLowerCase(), fLower, fLower.join("\u0000"));
}

/** Greedy set cover: picks minimal tokens covering all `targets` with 0 matches in `forbidden`. */
function minimalExcludeTokens(targets: readonly string[], forbidden: readonly string[]): string[] {
  if (!targets.length) return [];
  const forbiddenLower = forbidden.map((x) => x.toLowerCase());
  const forbiddenBlob = forbiddenLower.join("\u0000");

  // Precompute lowercased targets and minimal unique tokens once per unique target
  // to avoid O(T^2 * L^2 * F) recomputation across greedy set-cover iterations.
  const uniqueTargets = [...new Set(targets)];
  let remaining = uniqueTargets.map((target) => {
    const lower = target.toLowerCase();
    return {
      lower,
      token: findMinimalUniqueTokenLower(lower, forbiddenLower, forbiddenBlob),
    };
  });
  const chosen: string[] = [];

  while (remaining.length > 0) {
    let bestToken = "";
    let bestCoveredCount = 0;
    let bestScore = -1;
    const testedTokens = new Set<string>();

    for (let i = 0; i < remaining.length; i++) {
      const token = remaining[i]!.token;
      if (testedTokens.has(token)) continue;
      testedTokens.add(token);

      let coveredCount = 0;
      for (let j = 0; j < remaining.length; j++) {
        if (remaining[j]!.lower.includes(token)) {
          coveredCount++;
        }
      }
      const score = coveredCount / Math.max(1, token.length);
      if (score > bestScore) {
        bestScore = score;
        bestToken = token;
        bestCoveredCount = coveredCount;
      }
    }

    if (!bestToken || bestCoveredCount === 0) break;
    chosen.push(bestToken);
    remaining = remaining.filter((entry) => !entry.lower.includes(bestToken));
  }
  return chosen;
}

/**
 * Exact port of `poe2.re`'s `generateNumberRegex` (`shared/core/regex/GenerateNumberRegex.ts`).
 * Generates a compact PoE2 search regex matching integers >= `minVal` (supports `round10`).
 * When `includeFourPlusDigits` is true (default), 1..999 also match 4+-digit rolls (e.g. `1000%+`).
 */
export function generatePoe2NumberRegex(
  minVal: number | string,
  round10 = false,
  includeFourPlusDigits = true,
): string {
  const raw = String(minVal);
  const digits = raw.match(/\d/g);
  if (!digits) return "";

  const quant = round10
    ? Math.floor(Number(digits.join("")) / 10) * 10
    : Number(digits.join(""));

  if (Number.isNaN(quant) || quant === 0) {
    if (round10 && digits.length === 1) return ".";
    return "";
  }
  if (quant >= 1000) {
    const len = quant.toString().length;
    const maxSameWidth = "9".repeat(len);
    const branches = partitionFixedWidthRange(quant.toString(), maxSameWidth);
    branches.push(`\\d{${len + 1},}`);
    return joinAlternation(branches);
  }
  if (quant >= 100) {
    const core = threeDigitMin(quant);
    if (!includeFourPlusDigits) return core;
    return core.startsWith("(") && core.endsWith(")")
      ? `${core.slice(0, -1)}|\\d{4,})`
      : `(${core}|\\d{4,})`;
  }
  if (quant > 9) {
    const str = quant.toString();
    const d0 = str[0]!;
    const d1 = str[1]!;
    const tail = includeFourPlusDigits ? "\\d{3,}" : "\\d..";
    if (d1 === "0") return `([${d0}-9].|${tail})`;
    if (d0 === "9") return `(${d0}[${d1}-9]|${tail})`;
    return `(${d0}[${d1}-9]|[${Number(d0) + 1}-9].|${tail})`;
  }
  return `([${quant}-9]|${includeFourPlusDigits ? "\\d{2,}" : "\\d..?"})`;
}

function threeDigitMin(n: number): string {
  const str = n.toString();
  const d0 = str[0]!;
  const d1 = str[1]!;
  const d2 = str[2]!;
  const D0 = Number(d0);
  const D1 = Number(d1);
  if (d1 === "0" && d2 === "0") {
    return D0 === 9 ? `${d0}..` : `[${d0}-9]..`;
  }
  let head: string;
  if (d2 === "0") {
    head = d1 === "9" ? `${d0}9.` : `${d0}[${d1}-9].`;
  } else if (d1 === "0") {
    head = `${d0}(0[${d2}-9]|[1-9].)`;
  } else if (d1 === "9" && d2 === "9") {
    head = `${d0}99`;
  } else if (d1 === "9") {
    head = `${d0}9[${d2}-9]`;
  } else {
    head = `${d0}(${d1}[${d2}-9]|[${D1 + 1}-9].)`;
  }
  return D0 === 9 ? head : `(${head}|[${D0 + 1}-9]..)`;
}

function intRange(start: number, endExclusive: number): number[] {
  if (endExclusive - start <= 0) return [];
  return [...Array(endExclusive - start).keys()].map((i) => i + start);
}

/** Exact port of `poe2.re`'s `generateTierRegex` (`WaystoneResult.ts`). */
function generateWaystoneTierRegex(minTier?: number, maxTier?: number): string | null {
  const min = minTier ?? (maxTier ? 1 : 0);
  const max = maxTier ?? 0;
  if (max === 0 && min === 0) return null;
  if (max !== 0 && min > max) return null;
  if (min < 1 || (max !== 0 && max < 1)) return null;
  const effectiveMax = max === 0 ? 16 : Math.min(16, max);
  if (min <= 1 && effectiveMax === 16) return null;

  const under10Nums = intRange(min, Math.min(10, effectiveMax + 1));
  const over10Nums = intRange(Math.max(10, min), effectiveMax + 1);

  const regexUnder10 =
    under10Nums.length <= 1
      ? `${under10Nums.join("")}`
      : under10Nums.length > 2
        ? `[${under10Nums[0]}-${under10Nums[under10Nums.length - 1]}]`
        : `[${under10Nums.join("")}]`;

  const regexOver10 =
    over10Nums.length <= 1
      ? `${over10Nums.join("")}`
      : `1[${over10Nums.map((e) => e.toString()[1]).join("")}]`;

  const under10 = regexUnder10 === "" ? "" : `${regexUnder10}`;
  const over10 = regexOver10 === "" ? "" : `${regexOver10}`;
  const branches = [under10, over10].filter(Boolean);
  if (branches.length === 0) return null;
  const inner = branches.length === 1 ? branches[0]! : `(${branches.join("|")})`;
  return `"er ${inner}\\)"`;
}

/** Exact port of `poe2.re`'s `generateReviveRegex` (`WaystoneResult.ts`). */
function generateWaystoneReviveRegex(minRevives?: number, maxRevives?: number): string | null {
  if (minRevives === undefined && maxRevives === undefined) return null;
  const min = Math.max(0, minRevives ?? 0);
  const max = Math.min(6, maxRevives ?? 6);
  if (min > max) return null;
  if (min <= 0 && max === 6) return null;

  const numbers = intRange(min, max + 1);
  const regex =
    numbers.length <= 1
      ? `${numbers.join("")}`
      : numbers.length > 2
        ? `[${numbers[0]}-${numbers[numbers.length - 1]}]`
        : `[${numbers.join("")}]`;

  return regex === "" ? null : `"le: ${regex}"`;
}

/** Exact port of `poe2.re`'s `generateRarityRegex` (`GenerateRarityRegex.ts`). */
function generateRarityRegex(rarityInput?: string | string[]): string | null {
  const items = asList(rarityInput).map((s) => s.toLowerCase());
  if (!items.length) return null;
  const normal = items.some((r) => r === "normal" || r === "n" || r === "white");
  const magic = items.some((r) => r === "magic" || r === "m" || r === "blue");
  const rare = items.some((r) => r === "rare" || r === "r" || r === "yellow");
  if ((normal && magic && rare) || (!normal && !magic && !rare)) return null;

  const result = [normal ? "n" : "", magic ? "m" : "", rare ? "r" : ""].filter(Boolean).join("|");
  if (!result) return null;
  return result.length === 1 ? `"y: ${result}"` : `"y: (${result})"`;
}

/** Exact port of `poe2.re`'s `createLevelRangeRegex` (`VendorResult.ts`). */
function generateVendorLevelRangeRegex(
  minRaw: number | undefined,
  maxRaw: number | undefined,
  prefix: string,
): string | null {
  const min = Math.max(0, Math.floor(minRaw ?? 0));
  const max = Math.max(0, Math.floor(maxRaw ?? 0));
  if (min === 0 && max === 0) return null;
  if (max > 0 && min > max) return null;
  const effectiveMax = max === 0 ? 99 : Math.min(99, max);
  if (min === 0 && effectiveMax === 99) return `${prefix}(\\d{1,2})\\b`;
  if (min > 0 && min === effectiveMax) return `${prefix}(${min})\\b`;

  const rangePat = (s: number, e: number): string => {
    if (s > e) return "";
    if (s === e) return String(s);
    if (s === 0 && e === 9) return "\\d";
    return `[${s}-${e}]`;
  };

  const singleDigits = min <= 9 ? rangePat(min, Math.min(9, effectiveMax)) : "";
  const tens = Math.floor(Math.min(Math.max(min, 10), effectiveMax) / 10);
  const maxTens = Math.floor(effectiveMax / 10);
  const patterns: string[] = [];
  if (singleDigits) patterns.push(singleDigits);

  if (tens <= maxTens) {
    if (tens === maxTens) {
      const minOnes = min > 9 ? min % 10 : 0;
      const maxOnes = effectiveMax % 10;
      patterns.push(`${tens}[${minOnes}-${maxOnes}]`);
    } else {
      if (min <= tens * 10 + 9 && min > tens * 10) {
        patterns.push(`${tens}[${min % 10}-9]`);
      } else if (min <= tens * 10) {
        patterns.push(`${tens}\\d`);
      }
      if (maxTens > tens + 1) {
        patterns.push(`[${tens + 1}-${maxTens - 1}]\\d`);
      }
      if (effectiveMax % 10 > 0) {
        patterns.push(`${maxTens}[0-${effectiveMax % 10}]`);
      } else {
        patterns.push(`${maxTens}0`);
      }
    }
  }
  return `${prefix}(${patterns.join("|")})\\b`;
}

const VENDOR_TOKEN_RULES: ReadonlyArray<{ patterns: readonly RegExp[]; token: string }> = [
  { patterns: [/^quality$/i, /\bquality\b/i], token: "y: \\+" },
  { patterns: [/^sockets?$/i, /\bsockets?\b/i], token: "ts: S" },
  { patterns: [/\b35%?\s*move(?:ment)?\s*speed\b/i], token: "35% i.+mov" },
  { patterns: [/\b30%?\s*move(?:ment)?\s*speed\b/i], token: "30% i.+mov" },
  { patterns: [/\b25%?\s*move(?:ment)?\s*speed\b/i], token: "25% i.+mov" },
  { patterns: [/\b20%?\s*move(?:ment)?\s*speed\b/i], token: "20% i.+mov" },
  { patterns: [/\b15%?\s*move(?:ment)?\s*speed\b/i], token: "15% i.+mov" },
  { patterns: [/\b10%?\s*move(?:ment)?\s*speed\b/i], token: "10% i.+mov" },
  { patterns: [/^move(?:ment)?\s*speed$/i, /\bmove(?:ment)?\s*speed\b/i], token: "\\d+% i.+mov" },
  { patterns: [/\bfire\s*res(?:istance)?\b/i], token: "re res" },
  { patterns: [/\bcold\s*res(?:istance)?\b/i], token: "ld res" },
  { patterns: [/\blightning\s*res(?:istance)?\b/i], token: "ng res" },
  { patterns: [/\bchaos\s*res(?:istance)?\b/i], token: "os res" },
  { patterns: [/\ball\s*(?:ele(?:mental)?\s*)?res(?:istance)?s?\b/i], token: "al res" },
  { patterns: [/\bres(?:istance)?s?\b/i], token: "resis" },
  { patterns: [/\b(?:max(?:imum)?\s*)?energy\s*shield\b/i], token: "m ener" },
  { patterns: [/\bphys(?:ical)?\s*damage\b/i], token: "ysical damage($| to)" },
  { patterns: [/\bspell\s*damage\b/i], token: "ell.*ge$" },
  { patterns: [/\belemental\s*damage\b/i], token: "\\d [cfl].+da" },
  { patterns: [/\bcold\s*damage\b/i], token: "\\d co.+da" },
  { patterns: [/\bfire\s*damage\b/i], token: "\\d f.+da" },
  { patterns: [/\blightning\s*damage\b/i], token: "\\d l.+da" },
  { patterns: [/\bchaos\s*damage\b/i], token: "\\d ch.+da" },
  { patterns: [/\bminion\s*skills?\b/i], token: "^\\+.*ion skills$" },
  { patterns: [/\bmelee\s*skills?\b/i], token: "^\\+.*ee skills$" },
  { patterns: [/\bprojectile\s*skills?\b/i], token: "^\\+.*ile skills$" },
  { patterns: [/\bfire\s*spell\s*skills?\b/i], token: "^\\+.*re sp.*ls$" },
  { patterns: [/\bcold\s*spell\s*skills?\b/i], token: "^\\+.*ld sp.*ls$" },
  { patterns: [/\blightning\s*spell\s*skills?\b/i], token: "^\\+.*ng sp.*ls$" },
  { patterns: [/\bchaos\s*spell\s*skills?\b/i], token: "^\\+.*os sp.*ls$" },
  { patterns: [/\bphysical\s*spell\s*skills?\b/i], token: "^\\+.*al sp.*ls$" },
  { patterns: [/\b(?:all\s*)?spell\s*skills?\b/i], token: "^\\+.*all sp.*ls$" },
  { patterns: [/\+\s*\d*\s*to\s*level/i, /\blevel\s*of\s*(?:all\s*)?skills\b/i, /\bskill\s*level\b/i], token: "^\\+.*ills$" },
  { patterns: [/^spirit$/i, /\bspirit\b/i], token: "o sp" },
  { patterns: [/^rarity$/i, /\bincreased\s*rarity\b/i, /\bitem\s*rarity\b/i], token: "d rari" },
  { patterns: [/\battack\s*speed\b/i], token: "ck spe" },
  { patterns: [/\bcast\s*speed\b/i], token: "st spe" },
  { patterns: [/\b(?:max(?:imum)?\s*)?life\b/i], token: "\\d.+m life" },
  { patterns: [/\b(?:max(?:imum)?\s*)?mana\b/i], token: "\\d.+mana" },
  { patterns: [/\bstrength\b/i], token: "o (all a|str)" },
  { patterns: [/\bdexterity\b/i], token: "o (all a|d)" },
  { patterns: [/\bintelligence\b/i], token: "o (all a|int)" },
  { patterns: [/^amulets?$/i], token: "s: am" },
  { patterns: [/^rings?$/i], token: "s: ri" },
  { patterns: [/^belts?$/i], token: "s: be" },
  { patterns: [/^daggers?$/i], token: "s: da" },
  { patterns: [/^wands?$/i], token: "s: wan" },
  { patterns: [/^one\s*hand\s*maces?$/i], token: "s: on.{7}m" },
  { patterns: [/^one\s*hand\s*swords?$/i], token: "s: on.{7}s" },
  { patterns: [/^one\s*hand\s*axes?$/i], token: "s: on.{7}a" },
  { patterns: [/^claws?$/i], token: "s: cl" },
  { patterns: [/^flails?$/i], token: "s: fl" },
  { patterns: [/^sceptres?$/i], token: "s: sc" },
  { patterns: [/^bows?$/i], token: "s: bow" },
  { patterns: [/^staves$|^staff$/i], token: "s: stav" },
  { patterns: [/^two\s*hand\s*maces?$/i], token: "s: tw.{7}m" },
  { patterns: [/^two\s*hand\s*swords?$/i], token: "s: tw.{7}s" },
  { patterns: [/^two\s*hand\s*axes?$/i], token: "s: tw.{7}a" },
  { patterns: [/^quarterstaves$|^quarterstaff$/i], token: "s: qua" },
  { patterns: [/^spears?$/i], token: "s: spe" },
  { patterns: [/^crossbows?$/i], token: "s: cro" },
  { patterns: [/^traps?$/i], token: "s: trap" },
  { patterns: [/^talismans?$/i], token: "s: tali" },
  { patterns: [/^gloves?$/i], token: "s: gl" },
  { patterns: [/^boots?$/i], token: "s: boo" },
  { patterns: [/^body\s*armours?$/i], token: "s: bod" },
  { patterns: [/^helmets?$/i], token: "s: hel" },
  { patterns: [/^quivers?$/i], token: "s: qui" },
  { patterns: [/^foci$|^focus$/i], token: "s: fo" },
  { patterns: [/^shields?$/i], token: "s: (to|tar|cre)" },
  { patterns: [/^bucklers?$/i], token: "s: bu" },
];

/**
 * Common benign PoE 2 mod / header / area / item words and phrases that compressed
 * hazard tokens must NEVER falsely match (in addition to `WAYSTONE_HEADER_AND_PROPERTY_LINES`
 * and non-excluded Waystone mods).
 */
const BENIGN_WAYSTONE_COLLISION_WORDS: readonly string[] = [
  "Notes of the Vaal",
  "Notes of Chaos",
  "Area contains built-in shrines",
  "25% increased Monster Pack Size",
  "40% increased Quantity of Items found",
  "60% increased Rarity of Items found",
  "20% increased Monster Rarity",
  "Area contains additional Strongboxes",
  "Area contains additional Shrines",
  "Area contains additional Essences",
  "Area contains additional Breaches",
  "notes",
  "built",
  "lightning",
  "ignite",
  "energy",
  "shield",
  "shrines",
  "chaos",
  "physical",
  "elemental",
  "quantity",
  "rarity",
  "pack",
  "size",
  "monsters",
  "players",
  "area",
  "contains",
  "increased",
  "more",
  "damage",
  "life",
  "mana",
  "speed",
  "crit",
  "stun",
];

/**
 * Collision-free replacements for short `WAYSTONE_MODS` tokens that otherwise match
 * `BENIGN_WAYSTONE_COLLISION_WORDS` (e.g. `tes` -> `notes`, `bui` -> `built`,
 * `hr` -> `shrines`, `gn` -> `ignite`). Every entry is still verified against the full
 * `forbiddenLines` list before use.
 */
const SAFE_WAYSTONE_TOKEN_OVERRIDES: Readonly<Record<string, string>> = {
  ele_pen: "ates",
  stun_buildup: "ldu",
  ailment_threshold: "hre",
  ignited_ground: "nited",
  monster_damage: "d monster d",
  monster_life: "r li",
  extra_lightning: "a li",
};

const VENDOR_PRESET_DEFAULT_MODS: Readonly<Record<string, readonly string[]>> = {
  es_ci: ["maximum Energy Shield", "Resistance", "Movement Speed"],
  es_evasion: ["maximum Energy Shield", "Movement Speed", "Resistance"],
  mana_stacker: ["maximum Mana", "Spirit", "Cast Speed"],
  minion: ["Minion Skills", "Spirit", "maximum Life"],
  crit: ["Movement Speed", "maximum Life", "Resistance"],
  melee: ["Physical Damage", "Attack Speed", "maximum Life"],
  bleed: ["Physical Damage", "Attack Speed", "maximum Life"],
  cold_freeze: ["Cold Damage", "Movement Speed", "maximum Life"],
  chaos_low: ["Chaos Resistance", "maximum Life", "Movement Speed"],
  evasion: ["Movement Speed", "maximum Life", "Resistance"],
  leech: ["Physical Damage", "Attack Speed", "maximum Life"],
};

const TABLET_TYPE_TOKENS: Record<string, string> = {
  irradiated: "rra",
  ritual: "tual",
  delirium: "liri",
  breach: "reac",
  abyss: "byss",
  temple: "empl",
  overseer: "eer",
  expedition: "xped",
};

function sanitizeUserTerm(term: string): string {
  return term.replace(/["!|]/g, "").trim();
}

const TABLET_TERM_ALIASES: Readonly<Record<string, readonly string[]>> = {
  "monster effectiveness": ["Monsters have (10-15)% increased Effectiveness"],
};

function resolveSimpleCatalogMatches(
  term: string,
  catalog: readonly Poe2ReSimpleMod[],
): { tokens: string[]; matched: boolean; matchedMods: string[] } {
  const clean = sanitizeUserTerm(term);
  const lc = clean.toLowerCase();
  if (!lc) return { tokens: [], matched: false, matchedMods: [] };

  const exact = catalog.find((m) => m.text.toLowerCase() === lc);
  if (exact) return { tokens: [exact.token], matched: true, matchedMods: [exact.text] };

  const normLc = normalizeModTemplate(clean);
  if (catalog === POE2_TABLET_MODS) {
    const aliasTargets = TABLET_TERM_ALIASES[normLc] ?? TABLET_TERM_ALIASES[lc];
    if (aliasTargets && aliasTargets.length > 0) {
      const aliasSet = new Set(aliasTargets.map((t) => t.toLowerCase()));
      const aliasHits = catalog.filter((m) => aliasSet.has(m.text.toLowerCase()));
      if (aliasHits.length > 0) {
        return {
          tokens: [...new Set(aliasHits.map((m) => m.token))],
          matched: true,
          matchedMods: aliasHits.map((m) => m.text),
        };
      }
    }
  }

  const hasAlpha = /[a-z]/.test(normLc);
  const hits = catalog.filter(
    (m) =>
      m.text.toLowerCase().includes(lc) ||
      (hasAlpha && normalizeModTemplate(m.text).includes(normLc)),
  );
  if (hits.length > 0) {
    // Tablet queries intentionally match all matching variants (e.g. "Verisium Remnant",
    // "Quantity of Waystones"); relic queries keep single-match poe2.re compatibility
    // (e.g. "Honour Resistance" -> "o ho" rather than also pulling "Maximum Honour Resistance").
    const selected = catalog === POE2_TABLET_MODS ? hits : [hits[0]!];
    return {
      tokens: [...new Set(selected.map((m) => m.token))],
      matched: true,
      matchedMods: selected.map((m) => m.text),
    };
  }
  return { tokens: [escapeRegExpLiteral(clean)], matched: false, matchedMods: [] };
}

function resolveSimpleCatalogToken(term: string, catalog: readonly Poe2ReSimpleMod[]): string {
  return resolveSimpleCatalogMatches(term, catalog).tokens.join("|");
}

function resolveVendorToken(term: string): string {
  const clean = sanitizeUserTerm(term);
  if (!clean) return "";
  for (const rule of VENDOR_TOKEN_RULES) {
    if (rule.patterns.some((re) => re.test(clean))) {
      return rule.token;
    }
  }
  return escapeRegExpLiteral(clean);
}

function resolveWaystoneTermToMods(term: string, pool: readonly WaystoneMod[]): WaystoneMod[] {
  const lc = term.trim().toLowerCase();
  const snake = normalizeKey(term);
  if (!lc) return [];

  // 1. Exact id or affixName match
  const exact = pool.filter(
    (m) => m.id.toLowerCase() === snake || (m.affixName && m.affixName.toLowerCase() === lc),
  );
  if (exact.length) return exact;

  // 2. Exact alias match
  const exactAlias = pool.filter((m) => m.aliases?.some((a) => a.toLowerCase() === lc));
  if (exactAlias.length) return exactAlias;

  // 3. Partial alias match
  const partialAlias = pool.filter((m) =>
    m.aliases?.some((a) => a.toLowerCase().includes(lc) || lc.includes(a.toLowerCase())),
  );
  if (partialAlias.length) return partialAlias;

  // 4. Substring match in mod text / rawText (including normalized multiline/template matching for #% and (min-max))
  const normLc = normalizeModTemplate(term);
  const hasAlpha = /[a-z]/.test(normLc);
  return pool.filter(
    (m) =>
      m.text.toLowerCase().includes(lc) ||
      (m.rawText?.toLowerCase().includes(lc) ?? false) ||
      (hasAlpha && getNormalizedModLines(m).some((line) => line.includes(normLc))),
  );
}

const OPTIMIZATION_CANDIDATES = [...WAYSTONE_OPTIMIZATION_TABLE]
  .sort((a, b) => {
    const gainA = a.count * 3 - a.regex.length;
    const gainB = b.count * 3 - b.regex.length;
    return gainB - gainA || a.regex.length - b.regex.length;
  })
  .flatMap((entry) => {
    try {
      return [{ entry, re: RE2JS.compile(entry.regex, RE2JS.CASE_INSENSITIVE) }];
    } catch {
      return [];
    }
  });

/**
 * Applies `poe2.re`'s `optimizationTable` entries safely: only merges subsets of excluded
 * mods when the merged token produces 0 false positives against `forbiddenLines`.
 */
function compressWaystoneTokens(
  mods: readonly WaystoneMod[],
  forbiddenLines: readonly string[],
): string[] {
  const idToMod = new Map<number, WaystoneMod>();
  const directFallback: string[] = [];
  for (const m of mods) {
    if (m.poe2reId !== undefined && m.token) {
      idToMod.set(m.poe2reId, m);
    } else if (m.token) {
      directFallback.push(m.token);
    }
  }

  let remainingIds = new Set(idToMod.keys());
  const chosen: string[] = [];

  for (const { entry, re } of OPTIMIZATION_CANDIDATES) {
    if (!entry.ids.every((id) => remainingIds.has(id))) continue;
    if (forbiddenLines.some((line) => re.matcher(line).find())) continue;
    chosen.push(entry.regex);
    for (const id of entry.ids) remainingIds.delete(id);
  }

  for (const id of remainingIds) {
    const mod = idToMod.get(id);
    const safeToken = mod ? (SAFE_WAYSTONE_TOKEN_OVERRIDES[mod.id] ?? mod.token) : undefined;
    if (safeToken) chosen.push(safeToken);
  }
  chosen.push(...directFallback);

  return [...new Set(chosen)];
}

function formatIncludeClause(tokenOrTerm: string): string {
  if (/[\s|^$*+?.()[\]{}\\]/.test(tokenOrTerm)) {
    return `"${tokenOrTerm}"`;
  }
  return tokenOrTerm;
}

function formatNegatedGroup(tokens: readonly string[]): string {
  return `"!${tokens.join("|")}"`;
}

function digitClass(loDigit: number, hiDigit: number): string {
  if (loDigit === hiDigit) return String(loDigit);
  if (loDigit === 0 && hiDigit === 9) return "\\d";
  if (hiDigit === loDigit + 1) return `[${loDigit}${hiDigit}]`;
  return `[${loDigit}-${hiDigit}]`;
}

function wildcardDigits(count: number): string {
  if (count <= 0) return "";
  if (count <= 3) return "\\d".repeat(count);
  return `\\d{${count}}`;
}

function partitionFixedWidthRange(a: string, b: string): string[] {
  if (a === b) return [a];
  const n = a.length;

  let firstDiff = 0;
  while (firstDiff < n && a[firstDiff] === b[firstDiff]) firstDiff++;
  const prefix = a.slice(0, firstDiff);
  const rem = n - firstDiff - 1;

  const isAllZero = (s: string) => /^0*$/.test(s);
  const isAllNine = (s: string) => /^9*$/.test(s);

  const aRem = a.slice(firstDiff + 1);
  const bRem = b.slice(firstDiff + 1);
  const dLo = Number(a[firstDiff]!);
  const dHi = Number(b[firstDiff]!);

  if (rem === 0) {
    return [`${prefix}${digitClass(dLo, dHi)}`];
  }

  if (isAllZero(aRem) && isAllNine(bRem)) {
    return [`${prefix}${digitClass(dLo, dHi)}${wildcardDigits(rem)}`];
  }

  const out: string[] = [];
  let midLo = dLo;
  let midHi = dHi;

  if (!isAllZero(aRem)) {
    const lowEnd = `${prefix}${a[firstDiff]}${"9".repeat(rem)}`;
    out.push(...partitionFixedWidthRange(a, lowEnd));
    midLo = dLo + 1;
  }

  if (!isAllNine(bRem)) {
    midHi = dHi - 1;
  }

  if (midLo <= midHi) {
    out.push(`${prefix}${digitClass(midLo, midHi)}${wildcardDigits(rem)}`);
  }

  if (!isAllNine(bRem)) {
    const highStart = `${prefix}${b[firstDiff]}${"0".repeat(rem)}`;
    out.push(...partitionFixedWidthRange(highStart, b));
  }

  return out;
}

function joinAlternation(branches: readonly string[]): string {
  const unique = [...new Set(branches.filter(Boolean))];
  if (unique.length === 0) return "";
  if (unique.length === 1) return unique[0]!;
  return `(${unique.join("|")})`;
}

/**
 * Compiles a compact digit-prefix partitioned regex matching integers in `[lo, hi]`
 * (supports non-negative and negative integer ranges).
 */
export function compileIntegerRangeRegex(lo: number, hi: number): string {
  if (!Number.isFinite(lo) || !Number.isFinite(hi)) return "";
  const start = Math.ceil(Math.min(lo, hi));
  const end = Math.floor(Math.max(lo, hi));
  if (start > end) return "";

  if (start < 0 && end >= 0) {
    const negPart = `-${compileIntegerRangeRegex(1, -start)}`;
    const posPart = compileIntegerRangeRegex(0, end);
    return joinAlternation([negPart, posPart]);
  }
  if (start < 0 && end < 0) {
    return `-${compileIntegerRangeRegex(-end, -start)}`;
  }

  const branches: string[] = [];
  const startLen = String(start).length;
  const endLen = String(end).length;

  for (let len = startLen; len <= endLen; len++) {
    const segLo = len === startLen ? start : 10 ** (len - 1);
    const segHi = len === endLen ? end : 10 ** len - 1;
    branches.push(...partitionFixedWidthRange(String(segLo).padStart(len, "0"), String(segHi).padStart(len, "0")));
  }

  return joinAlternation(branches);
}

function countDecimalPlaces(n: number): number {
  const s = n.toString();
  if (s.includes("e") || s.includes("E")) {
    const fixed = n.toFixed(6).replace(/0+$/, "");
    const dot = fixed.indexOf(".");
    return dot === -1 ? 0 : fixed.length - dot - 1;
  }
  const dot = s.indexOf(".");
  return dot === -1 ? 0 : s.length - dot - 1;
}

function compileNonNegativeDecimalRange(lo: number, hi: number, forcedScale?: number): string {
  const scale = forcedScale ?? Math.min(4, Math.max(countDecimalPlaces(lo), countDecimalPlaces(hi)));
  if (scale === 0) {
    return compileIntegerRangeRegex(lo, hi);
  }

  const factor = 10 ** scale;
  const scaledLo = Math.round(lo * factor);
  const scaledHi = Math.round(hi * factor);
  if (scaledLo > scaledHi) return "";

  const intLo = Math.floor(scaledLo / factor);
  const fracLo = scaledLo % factor;
  const intHi = Math.floor(scaledHi / factor);
  const fracHi = scaledHi % factor;
  const maxFrac = factor - 1;

  const padFrac = (v: number) => String(v).padStart(scale, "0");

  if (intLo === intHi) {
    if (fracLo === 0 && fracHi === 0) {
      return `${intLo}(?:\\.0+)?`;
    }
    const fracPat = joinAlternation(partitionFixedWidthRange(padFrac(fracLo), padFrac(fracHi)));
    if (fracLo === 0) {
      return `${intLo}(?:\\.${fracPat})?`;
    }
    return `${intLo}\\.${fracPat}`;
  }

  const branches: string[] = [];
  let fullLo = intLo;
  let fullHi = intHi;

  if (fracLo > 0) {
    const fracPat = joinAlternation(partitionFixedWidthRange(padFrac(fracLo), padFrac(maxFrac)));
    branches.push(`${intLo}\\.${fracPat}`);
    fullLo = intLo + 1;
  }

  if (fracHi < maxFrac) {
    if (fracHi === 0) {
      branches.push(`${intHi}(?:\\.0+)?`);
    } else {
      const fracPat = joinAlternation(partitionFixedWidthRange(padFrac(0), padFrac(fracHi)));
      branches.push(`${intHi}(?:\\.${fracPat})?`);
    }
    fullHi = intHi - 1;
  }

  if (fullLo <= fullHi) {
    const midInt = compileIntegerRangeRegex(fullLo, fullHi);
    branches.splice(fracLo > 0 ? 1 : 0, 0, `${midInt}(?:\\.\\d+)?`);
  }

  return joinAlternation(branches);
}

/**
 * Compiles a compact digit-prefix partitioned regex matching decimal numbers in `[lo, hi]`.
 */
export function compileDecimalRangeRegex(lo: number, hi: number): string {
  if (!Number.isFinite(lo) || !Number.isFinite(hi)) return "";
  const start = Math.min(lo, hi);
  const end = Math.max(lo, hi);

  if (start < 0 && end >= 0) {
    const scale = Math.min(4, Math.max(countDecimalPlaces(start), countDecimalPlaces(end)));
    const minPos = scale > 0 ? 10 ** -scale : 1;
    const negInner = compileNonNegativeDecimalRange(minPos, -start, scale);
    const negPart = negInner ? `-${negInner}` : "";
    const posPart = compileNonNegativeDecimalRange(0, end, scale);
    return joinAlternation([negPart, posPart]);
  }
  if (start < 0 && end < 0) {
    const negInner = compileNonNegativeDecimalRange(-end, -start);
    return negInner ? `-${negInner}` : "";
  }

  return compileNonNegativeDecimalRange(start, end);
}

function hasUnescapedLookaround(pattern: string): boolean {
  for (let i = 0; i < pattern.length; i++) {
    const ch = pattern[i];
    if (ch === "\\") {
      i++;
      continue;
    }
    if (ch === "(" && pattern[i + 1] === "?") {
      const next = pattern[i + 2];
      const next2 = pattern[i + 3];
      if (next === "=" || next === "!") return true;
      if (next === "<" && (next2 === "=" || next2 === "!")) return true;
    }
  }
  return false;
}

function preprocessItemLines(itemText: string): string[] {
  return itemText
    .replace(/\r\n?/g, "\n")
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line.length > 0 && !/^\{.*\}$/.test(line))
    .map((line) =>
      line.replace(
        /([+-]?\d+(?:\.\d+)?)\s*\([+-]?\d+(?:\.\d+)?\s*[–-]\s*[+-]?\d+(?:\.\d+)?\)/g,
        "$1",
      ),
    );
}

/**
 * Tokenizes, validates, and evaluates a PoE 2 search regex against one or more item tooltips.
 * Strips `Ctrl+Alt+C` `{ ... }` brace headers and inline roll ranges (`42(35-48)` -> `42`),
 * supports `!word`, `"!pat"` (`inside_quotes`), and `!"pat"` (`outside_quotes`).
 */
export function diagnosePoe2Regex(regex: string, itemTexts: string[]): RegexDiagnosticResult {
  const syntax_errors: string[] = [];
  const warnings: string[] = [];
  const clauses: RegexDiagnosticClause[] = [];

  if (regex.length > POE2_CLIENT_MAX_CHARS) {
    syntax_errors.push(
      `Regex length (${regex.length}) exceeds PoE 2's ${POE2_CLIENT_MAX_CHARS}-character client limit.`,
    );
  } else if (regex.length > POE2_DEFAULT_COMPACT_LIMIT) {
    warnings.push(
      `Regex length (${regex.length}) exceeds PoE 2's safe ${POE2_DEFAULT_COMPACT_LIMIT}-character compact limit.`,
    );
  }

  let unescapedQuotes = 0;
  for (let i = 0; i < regex.length; i++) {
    if (regex[i] === "\\" && i + 1 < regex.length) {
      i++;
      continue;
    }
    if (regex[i] === '"') unescapedQuotes++;
  }
  if (unescapedQuotes % 2 !== 0) {
    syntax_errors.push("Unbalanced double quotes in regex.");
  }

  const parsedTokens: Array<{
    raw: string;
    pattern: string;
    negated: boolean;
    negation_style: RegexDiagnosticClause["negation_style"];
    error?: string;
    compiled: RE2JS | null;
  }> = [];

  let i = 0;
  const n = regex.length;
  while (i < n) {
    while (i < n && /\s/.test(regex[i]!)) i++;
    if (i >= n) break;

    const start = i;
    let negated = false;
    let negation_style: RegexDiagnosticClause["negation_style"] = "none";
    let pattern = "";
    let error: string | undefined;

    if (regex[i] === "!" && regex[i + 1] === '"') {
      negated = true;
      negation_style = "outside_quotes";
      warnings.push(
        'Outside-quotes negation (!"...") is discouraged in PoE 2; use inside-quotes negation ("!...") instead.',
      );
      i += 2;
      let inner = "";
      while (i < n) {
        if (regex[i] === "\\" && i + 1 < n) {
          inner += regex[i]! + regex[i + 1]!;
          i += 2;
          continue;
        }
        if (regex[i] === '"') {
          i++;
          break;
        }
        inner += regex[i]!;
        i++;
      }
      pattern = inner;
    } else if (regex[i] === '"') {
      i++;
      let inner = "";
      while (i < n) {
        if (regex[i] === "\\" && i + 1 < n) {
          inner += regex[i]! + regex[i + 1]!;
          i += 2;
          continue;
        }
        if (regex[i] === '"') {
          i++;
          break;
        }
        inner += regex[i]!;
        i++;
      }
      if (inner.startsWith("!")) {
        negated = true;
        negation_style = "inside_quotes";
        pattern = inner.slice(1);
      } else {
        pattern = inner;
      }
    } else {
      let word = "";
      while (i < n && !/\s/.test(regex[i]!)) {
        if (regex[i] === "\\" && i + 1 < n) {
          word += regex[i]! + regex[i + 1]!;
          i += 2;
          continue;
        }
        word += regex[i]!;
        i++;
      }
      if (word.startsWith("!")) {
        negated = true;
        negation_style = "bare";
        pattern = word.slice(1);
      } else {
        pattern = word;
      }
    }

    const raw = regex.slice(start, i);
    if (negated && pattern.length === 0) {
      error = `Dangling negation "!" in clause "${raw}".`;
      syntax_errors.push(error);
    } else if (hasUnescapedLookaround(pattern)) {
      error = `Lookaround assertions are not supported in PoE 2 regexes ("${raw}").`;
      syntax_errors.push(error);
    }

    let compiled: RE2JS | null = null;
    if (!error) {
      try {
        compiled = RE2JS.compile(pattern, RE2JS.CASE_INSENSITIVE);
      } catch (err) {
        error = `Invalid regular expression in clause "${raw}": ${err instanceof Error ? err.message : String(err)}`;
        syntax_errors.push(error);
      }
    }

    parsedTokens.push({ raw, pattern, negated, negation_style, error, compiled });
  }

  const preprocessedItems = itemTexts.map(preprocessItemLines);
  const allLines = preprocessedItems.flat();

  for (const tok of parsedTokens) {
    if (!tok.compiled || tok.error) {
      clauses.push({
        raw: tok.raw,
        pattern: tok.pattern,
        negated: tok.negated,
        negation_style: tok.negation_style,
        passed: false,
        matched_lines: [],
        ...(tok.error ? { error: tok.error } : {}),
      });
      continue;
    }

    const matchedLines: string[] = [];
    for (const line of allLines) {
      if (tok.compiled.matcher(line).find()) {
        matchedLines.push(line);
      }
    }

    const passed = tok.negated ? matchedLines.length === 0 : matchedLines.length > 0;
    clauses.push({
      raw: tok.raw,
      pattern: tok.pattern,
      negated: tok.negated,
      negation_style: tok.negation_style,
      passed,
      matched_lines: matchedLines,
    });
  }

  const matched =
    syntax_errors.length === 0 &&
    parsedTokens.length > 0 &&
    preprocessedItems.some((itemLines) =>
      parsedTokens.every((tok) => {
        if (!tok.compiled || tok.error) return false;
        const hits = itemLines.some((line) => tok.compiled!.matcher(line).find());
        return tok.negated ? !hits : hits;
      }),
    );

  return {
    matched,
    syntax_errors,
    warnings,
    clauses,
  };
}

interface GearModEntry {
  text: string;
  normalized: string;
  maxRoll: number | null;
}

const gearPoolCache = new WeakMap<BundledModPoolPack, GearModEntry[]>();

function extractGearModsFromTiers(tiers: readonly ModTierSpec[]): GearModEntry[] {
  const byText = new Map<string, GearModEntry>();
  for (const tier of tiers) {
    const rangeTexts = (tier.ranges ?? [])
      .map((r) => r.text?.trim())
      .filter((t): t is string => Boolean(t));
    const templates = rangeTexts.length > 0 ? rangeTexts : tier.text?.trim() ? [tier.text.trim()] : [];
    const rangeMaxes = (tier.ranges ?? [])
      .map((r) => (typeof r.max === "number" && Number.isFinite(r.max) ? r.max : null))
      .filter((x): x is number => x !== null);
    const maxRoll = rangeMaxes.length > 0 ? Math.max(...rangeMaxes) : null;
    for (const template of templates) {
      const existing = byText.get(template);
      if (existing) {
        if (maxRoll !== null && (existing.maxRoll === null || maxRoll > existing.maxRoll)) {
          existing.maxRoll = maxRoll;
        }
        continue;
      }
      byText.set(template, {
        text: template,
        normalized: template.replace(/#/g, "25").toLowerCase(),
        maxRoll,
      });
    }
  }
  return [...byText.values()];
}

function getAllBundledGearMods(): GearModEntry[] {
  const pack = loadBundledModPools();
  const cached = gearPoolCache.get(pack);
  if (cached) return cached;
  const allTiers: ModTierSpec[] = [];
  for (const spec of Object.values(pack.classes)) {
    allTiers.push(...(spec.tiers ?? []));
  }
  const entries = extractGearModsFromTiers(allTiers);
  gearPoolCache.set(pack, entries);
  return entries;
}

function getGearPoolForBase(base?: string): GearModEntry[] {
  if (base?.trim()) {
    const pool = resolveBundledModPool(base);
    if (pool) return extractGearModsFromTiers(pool.tiers ?? []);
  }
  return getAllBundledGearMods();
}

function buildGearThresholdPattern(
  entry: GearModEntry,
  token: string,
  minValue: number,
  maxRollAcrossHits: number | null,
): string {
  const isDecimal = !Number.isInteger(minValue);
  const candidateMax = maxRollAcrossHits ?? entry.maxRoll;
  const maxVal =
    candidateMax !== null && candidateMax >= minValue
      ? candidateMax
      : Math.max(minValue + 100, minValue * 2);
  const numPat = isDecimal
    ? compileDecimalRangeRegex(minValue, maxVal)
    : compileIntegerRangeRegex(minValue, maxVal);
  if (!numPat) return token;

  const hashIdx = entry.text.indexOf("#");
  const tokIdx = entry.text.toLowerCase().indexOf(token.toLowerCase());
  if (hashIdx !== -1 && tokIdx !== -1 && hashIdx > tokIdx) {
    return `${token}.*${numPat}`;
  }
  return `${numPat}.*${token}`;
}

/**
 * Compiles a verified PoE2 stash, vendor, waystone, tablet, or relic search regex
 * matching `https://poe2.re` client rules:
 * - Multi-term / quoted negation is ALWAYS `"!term1|term2"` (`!` INSIDE quotes, NEVER `!"..."`).
 * - Single-word state negation uses `!corr` (per `WaystoneResult.ts`).
 * - Defaults `max_chars` to `50` (PoE2's universal safe search-bar limit; supports up to `250`).
 * - Guarantees 0 false positives against unselected mods and Waystone header/property lines.
 */
export function compilePoe2Regex(input: CompileRegexInput = {}): CompiledRegexResult {
  const domain = (input.domain || "waystone").toLowerCase();
  const poe2ReCompatible = input.poe2_re_compatible !== false;
  const round10 = Boolean(input.round10);
  const maxChars = Math.max(20, Math.min(POE2_CLIENT_MAX_CHARS, input.max_chars ?? POE2_DEFAULT_COMPACT_LIMIT));
  const pool = input.custom_pool ?? WAYSTONE_MODS;
  const usingDefaultPool = !input.custom_pool;

  const clauses: RegexClauseResult[] = [];
  const omitted: string[] = [];
  const warnings: string[] = [];

  const dedupeList = (items: string[]): string[] => {
    const seen = new Set<string>();
    const out: string[] = [];
    for (const item of items) {
      const key = item.toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      out.push(item);
    }
    return out;
  };

  const excludeTerms = dedupeList([
    ...asList(input.exclude),
    ...asList(input.avoid),
    ...asList(input.avoid_mods),
  ]);
  const mustTerms = dedupeList([...asList(input.must_match), ...asList(input.include)]);
  const anyTerms = dedupeList(asList(input.any_match));
  const wantedMods = dedupeList([
    ...asList(input.wanted_mods),
    ...asList(input.want),
    ...asList(input.want_mods),
  ]);
  const minItemRarity = input.min_item_rarity ?? input.min_rarity;
  const minWaystoneDrop = input.min_waystone_drop ?? input.min_waystone_drop_chance;

  if (domain !== "waystone") {
    const waystoneOnlyHeaders: Array<[string, number | undefined]> = [
      ["min_item_quantity", input.min_item_quantity],
      ["min_item_rarity / min_rarity", minItemRarity],
      ["min_monster_rarity", input.min_monster_rarity],
      ["min_pack_size", input.min_pack_size],
      ["min_waystone_drop / min_waystone_drop_chance", minWaystoneDrop],
      ["min_monster_effectiveness", input.min_monster_effectiveness],
    ];
    for (const [label, val] of waystoneOnlyHeaders) {
      if (val !== undefined && val > 0) {
        warnings.push(
          `Unsupported clause for domain "${domain}": ${label} (${val}%) is only emitted in the waystone domain.`,
        );
      }
    }
  }

  let falsePositives = 0;
  let falseNegatives = 0;

  const parts: string[] = [];
  const tryAdd = (formatted: string, clause: RegexClauseResult) => {
    if (!formatted) return;
    const candidate = parts.length ? `${parts.join(" ")} ${formatted}` : formatted;
    if (candidate.length <= maxChars) {
      parts.push(formatted);
      clauses.push(clause);
    } else {
      omitted.push(clause.label);
    }
  };

  if (domain === "waystone") {
    // 1. Resolve excluded Waystone mods from build_preset + archetypes + avoid_hazards + exclude
    const excludedMods = new Map<string, WaystoneMod>();
    const addModById = (id: string) => {
      const m = pool.find((x) => x.id === id);
      if (m) excludedMods.set(m.id, m);
    };

    if (input.build_preset) {
      const preset = resolvePreset(input.build_preset);
      if (preset) {
        for (const id of WAYSTONE_BUILD_PRESETS[preset]) {
          addModById(id);
        }
      } else {
        warnings.push(`Unknown build_preset "${input.build_preset}"; falling back to requested archetypes/exclusions.`);
      }
    }

    const archetypes = asList(input.archetypes);
    if (input.avoid_hazards || archetypes.length > 0) {
      const targetList = archetypes.length ? archetypes : ["es_ci"];
      for (const rawArch of targetList) {
        const key = normalizeKey(rawArch);
        const preset = resolvePreset(rawArch);
        if (preset && usingDefaultPool) {
          for (const id of WAYSTONE_BUILD_PRESETS[preset]) {
            addModById(id);
          }
        }
        for (const m of pool) {
          if (m.archetypes.some((a) => a === key || a === preset)) {
            excludedMods.set(m.id, m);
          }
        }
      }
    }

    const unmatchedExcludeTerms: string[] = [];
    for (const term of excludeTerms) {
      const hits = resolveWaystoneTermToMods(term, pool);
      if (hits.length) {
        for (const h of hits) excludedMods.set(h.id, h);
      } else {
        const clean = sanitizeUserTerm(term).toLowerCase();
        if (clean) {
          unmatchedExcludeTerms.push(escapeRegExpLiteral(clean));
          warnings.push(
            `Unrecognized waystone exclude term "${term}"; emitted escaped literal fallback (not covered by 0-FP guarantee).`,
          );
        } else {
          omitted.push(`exclude:${term}`);
          warnings.push(`Ignored empty/invalid waystone exclude term "${term}" after sanitization.`);
        }
      }
    }

    const targetList = [...excludedMods.values()];
    const benignMods = pool.filter((m) => !excludedMods.has(m.id));
    const forbiddenLines: string[] = [
      ...benignMods.flatMap(expandModLines),
      ...(usingDefaultPool ? WAYSTONE_HEADER_AND_PROPERTY_LINES : []),
      ...(usingDefaultPool ? BENIGN_WAYSTONE_COLLISION_WORDS : []),
    ];

    // 2. Priority 1: Explicitly requested numeric juice clauses + tier BEFORE hazard exclusions
    // so tight 50-char limits never silently drop Rarity / Quantity / Pack Size / Tier filters.
    const quantifierSpecs: Array<{
      val: number | undefined;
      fullPrefix: string;
      compactPrefix: string;
      label: string;
    }> = [
      { val: input.min_item_quantity, fullPrefix: "quan.*", compactPrefix: "m q.*", label: "Item Quantity" },
      { val: minItemRarity, fullPrefix: "m rar.*", compactPrefix: "m r.*", label: "Item Rarity" },
      { val: input.min_monster_rarity, fullPrefix: "r rar.*", compactPrefix: "r r.*", label: "Monster Rarity" },
      { val: input.min_pack_size, fullPrefix: "k s.*", compactPrefix: "k s.*", label: "Pack Size" },
      { val: minWaystoneDrop, fullPrefix: "p c.*", compactPrefix: "p c.*", label: "Waystone Drop" },
      { val: input.min_monster_effectiveness, fullPrefix: "r ef.*", compactPrefix: "r ef.*", label: "Monster Effectiveness" },
    ];

    const buildQuantifierClauses = (
      compact: boolean,
      includeFourPlusDigits = true,
    ): Array<{ formatted: string; clause: RegexClauseResult }> => {
      const out: Array<{ formatted: string; clause: RegexClauseResult }> = [];
      for (const q of quantifierSpecs) {
        if (q.val && q.val > 0) {
          const numRe = generatePoe2NumberRegex(q.val, round10, includeFourPlusDigits);
          if (numRe) {
            const prefix = compact ? q.compactPrefix : q.fullPrefix;
            const pat = `${prefix}${numRe}%`;
            const formatted = `"${pat}"`;
            out.push({
              formatted,
              clause: {
                kind: "numeric",
                label: `${q.label} >= ${q.val}%`,
                pattern: pat,
                formatted,
                negated: false,
                matched_mods: [],
              },
            });
          }
        }
      }
      return out;
    };

    const fullQuantClauses = buildQuantifierClauses(false, true);
    const compactQuantClauses = buildQuantifierClauses(true, true);
    const ultraCompactQuantClauses = buildQuantifierClauses(true, false);
    const tierClause = generateWaystoneTierRegex(input.min_tier, input.max_tier);

    const countFitting = (items: ReadonlyArray<{ formatted: string }>): { count: number; totalLen: number } => {
      let len = 0;
      let count = 0;
      for (const item of items) {
        const add = count === 0 ? item.formatted.length : item.formatted.length + 1;
        if (len + add <= maxChars) {
          len += add;
          count++;
        }
      }
      if (tierClause) {
        const add = count === 0 ? tierClause.length : tierClause.length + 1;
        if (len + add <= maxChars) {
          len += add;
          count++;
        }
      }
      return { count, totalLen: len };
    };

    const fullFit = countFitting(fullQuantClauses);
    const compactFit = countFitting(compactQuantClauses);
    const ultraCompactFit = countFitting(ultraCompactQuantClauses);
    const totalPriority1 = fullQuantClauses.length + (tierClause ? 1 : 0);
    let chosenQuantClauses = fullQuantClauses;
    if (
      compactFit.count > fullFit.count ||
      (totalPriority1 > 0 && fullFit.count < totalPriority1 && compactFit.totalLen < fullFit.totalLen)
    ) {
      chosenQuantClauses = compactQuantClauses;
    }
    const chosenFit = countFitting(chosenQuantClauses);
    if (ultraCompactFit.count > chosenFit.count) {
      chosenQuantClauses = ultraCompactQuantClauses;
    }

    for (const q of chosenQuantClauses) {
      tryAdd(q.formatted, q.clause);
    }

    if (tierClause) {
      tryAdd(tierClause, {
        kind: "numeric",
        label: `Tier ${input.min_tier ?? 1}-${input.max_tier ?? 16}`,
        pattern: tierClause.slice(1, -1),
        formatted: tierClause,
        negated: false,
        matched_mods: [],
      });
    }

    // 3. Priority 2: Rarity, Revives, State, Wanted Mods
    const rarityClause = generateRarityRegex(input.rarity);
    if (rarityClause) {
      tryAdd(rarityClause, {
        kind: "include",
        label: `Rarity (${asList(input.rarity).join("/")})`,
        pattern: rarityClause.slice(1, -1),
        formatted: rarityClause,
        negated: false,
        matched_mods: [],
      });
    }

    const revivesClause = generateWaystoneReviveRegex(input.min_revives, input.max_revives);
    if (revivesClause) {
      tryAdd(revivesClause, {
        kind: "numeric",
        label: `Revives ${input.min_revives ?? 0}-${input.max_revives ?? 6}`,
        pattern: revivesClause.slice(1, -1),
        formatted: revivesClause,
        negated: false,
        matched_mods: [],
      });
    }

    if (input.delirious) {
      tryAdd("delir", {
        kind: "include",
        label: "Delirious",
        pattern: "delir",
        formatted: "delir",
        negated: false,
        matched_mods: ["Players in Area are #% Delirious"],
      });
    }

    if (input.corrupted && !input.uncorrupted) {
      tryAdd("corr", {
        kind: "include",
        label: "Corrupted",
        pattern: "corr",
        formatted: "corr",
        negated: false,
        matched_mods: [],
      });
    } else if (!input.corrupted && input.uncorrupted) {
      tryAdd("!corr", {
        kind: "exclude",
        label: "Uncorrupted",
        pattern: "corr",
        formatted: "!corr",
        negated: true,
        matched_mods: [],
      });
    }

    // Wanted mods
    if (wantedMods.length > 0) {
      const resolvedWanted: Array<{ raw: string; token: string }> = [];
      for (const w of wantedMods) {
        const hits = resolveWaystoneTermToMods(w, pool);
        if (hits.length > 0) {
          const hit = hits[0]!;
          const safeToken =
            usingDefaultPool && SAFE_WAYSTONE_TOKEN_OVERRIDES[hit.id]
              ? SAFE_WAYSTONE_TOKEN_OVERRIDES[hit.id]!
              : hit.token;
          if (safeToken) {
            resolvedWanted.push({ raw: w, token: safeToken });
            continue;
          }
          // Mod has no token (e.g. custom_pool); derive unique token from its text
          const benign = pool.filter((m) => m.id !== hit.id).flatMap(expandModLines);
          const derived = findMinimalUniqueToken(expandModLines(hit)[0] ?? hit.text, benign);
          if (derived) {
            resolvedWanted.push({ raw: w, token: derived });
            continue;
          }
        }
        const clean = sanitizeUserTerm(w);
        if (clean) {
          resolvedWanted.push({ raw: w, token: escapeRegExpLiteral(clean) });
          warnings.push(
            `Unrecognized waystone want term "${w}"; emitted escaped literal fallback (not covered by 0-FP guarantee).`,
          );
        } else {
          omitted.push(`Want: ${w}`);
          warnings.push(`Ignored empty/invalid waystone want term "${w}" after sanitization.`);
        }
      }

      if (resolvedWanted.length > 0) {
        if (input.wanted_mods_match === "all") {
          for (const entry of resolvedWanted) {
            const f = formatIncludeClause(entry.token);
            tryAdd(f, {
              kind: "include",
              label: `Want: ${entry.raw}`,
              pattern: entry.token,
              formatted: f,
              negated: false,
              matched_mods: [],
            });
          }
        } else {
          const uniqueTokens = [...new Set(resolvedWanted.map((e) => e.token))];
          const pat = uniqueTokens.join("|");
          const f = uniqueTokens.length === 1 ? formatIncludeClause(pat) : `"${pat}"`;
          tryAdd(f, {
            kind: "include",
            label: `Want any (${resolvedWanted.map((e) => e.raw).join(" | ")})`,
            pattern: pat,
            formatted: f,
            negated: false,
            matched_mods: [],
          });
        }
      }
    }

    // 4. Priority 3: Hazard exclusions fitted into the remaining char budget
    let keptTokens: string[] = [];
    if (targetList.length > 0 || unmatchedExcludeTerms.length > 0) {
      // Collect per-mod tokens: prefer verified collision-free tokens (checking safe overrides
      // first so short tokens never collide with benign PoE 2 area/mod/header words).
      const directTokens: string[] = [];
      const fallbackMods: WaystoneMod[] = [];
      const tokenToModId = new Map<string, string>();

      for (const m of targetList) {
        const preferredToken =
          usingDefaultPool && SAFE_WAYSTONE_TOKEN_OVERRIDES[m.id]
            ? SAFE_WAYSTONE_TOKEN_OVERRIDES[m.id]!
            : m.token;
        if (poe2ReCompatible && preferredToken) {
          let safe = false;
          try {
            const re = RE2JS.compile(preferredToken, RE2JS.CASE_INSENSITIVE);
            safe = forbiddenLines.every((line) => !re.matcher(line).find());
          } catch {
            safe = false;
          }
          if (safe) {
            directTokens.push(preferredToken);
            tokenToModId.set(preferredToken, m.id);
            continue;
          }
        }
        fallbackMods.push(m);
      }

      if (fallbackMods.length > 0) {
        directTokens.push(
          ...minimalExcludeTokens(
            fallbackMods.map((m) => m.text),
            forbiddenLines,
          ),
        );
      }

      let candidateTokens = [
        ...new Set([...directTokens, ...unmatchedExcludeTerms]),
      ];

      const currentLen = parts.length ? parts.join(" ").length : 0;
      const overhead = parts.length ? 4 : 3; // `"!..."` plus optional leading space
      const budget = maxChars - currentLen - overhead;
      const directJoinedLen = candidateTokens.join("|").length;

      // Apply safe optimizationTable compression when requested or needed to fit remaining budget
      if (
        poe2ReCompatible &&
        usingDefaultPool &&
        fallbackMods.length === 0 &&
        budget > 0 &&
        (input.optimize_tokens || directJoinedLen > budget)
      ) {
        const compressed = compressWaystoneTokens(targetList, forbiddenLines);
        const compressedWithExtra = [...new Set([...compressed, ...unmatchedExcludeTerms])];
        if (compressedWithExtra.join("|").length <= directJoinedLen) {
          candidateTokens = compressedWithExtra;
        }
      }

      let usedLen = 0;
      for (const tok of candidateTokens) {
        const addLen = keptTokens.length === 0 ? tok.length : tok.length + 1;
        if (budget > 0 && usedLen + addLen <= budget) {
          keptTokens.push(tok);
          usedLen += addLen;
        } else {
          const modId = tokenToModId.get(tok);
          omitted.push(modId ? `exclude:${tok} (${modId})` : `exclude:${tok}`);
        }
      }

      if (keptTokens.length > 0) {
        const pat = keptTokens.join("|");
        const formatted = formatNegatedGroup(keptTokens);
        // Unmatched user terms are already escaped via escapeRegExpLiteral() above so the
        // emitted regex and verification RE2JS matcher stay identical and safe from SyntaxError/ReDoS.
        let re: RE2JS | null = null;
        try {
          re = RE2JS.compile(pat, RE2JS.CASE_INSENSITIVE);
        } catch {
          re = null;
        }
        const matchedExcludedTexts = re
          ? targetList
              .filter((m) => expandModLines(m).some((line) => re!.matcher(line).find()))
              .map((m) => m.text)
          : [];
        parts.push(formatted);
        clauses.push({
          kind: "exclude",
          label: `Exclude (${matchedExcludedTexts.length || keptTokens.length} hazards)`,
          pattern: pat,
          formatted,
          negated: true,
          matched_mods: matchedExcludedTexts,
        });

        if (re) {
          for (const line of forbiddenLines) {
            if (re.matcher(line).find()) falsePositives++;
          }
          for (const m of targetList) {
            if (!expandModLines(m).some((line) => re!.matcher(line).find())) falseNegatives++;
          }
        }
      }
    }
  } else if (domain === "vendor") {
    const rarityClause = generateRarityRegex(input.rarity);
    if (rarityClause) {
      tryAdd(rarityClause, { kind: "include", label: "Rarity", pattern: rarityClause.slice(1, -1), formatted: rarityClause, negated: false, matched_mods: [] });
    }
    if (input.quality) {
      tryAdd(`"y: \\+"`, { kind: "include", label: "Quality", pattern: "y: \\+", formatted: `"y: \\+"`, negated: false, matched_mods: [] });
    }
    if (input.sockets) {
      tryAdd(`"ts: S"`, { kind: "include", label: "Sockets", pattern: "ts: S", formatted: `"ts: S"`, negated: false, matched_mods: [] });
    }
    const ilvlPat = generateVendorLevelRangeRegex(input.min_ilvl, input.max_ilvl, "m level: ");
    if (ilvlPat) {
      tryAdd(`"${ilvlPat}"`, { kind: "numeric", label: "Item Level", pattern: ilvlPat, formatted: `"${ilvlPat}"`, negated: false, matched_mods: [] });
    }
    const clvlPat = generateVendorLevelRangeRegex(input.min_clvl, input.max_clvl, "s: level ");
    if (clvlPat) {
      tryAdd(`"${clvlPat}"`, { kind: "numeric", label: "Character Level", pattern: clvlPat, formatted: `"${clvlPat}"`, negated: false, matched_mods: [] });
    }
    if (excludeTerms.length > 0) {
      const tokens = excludeTerms.map(resolveVendorToken).filter(Boolean);
      if (tokens.length > 0) {
        const formatted = formatNegatedGroup(tokens);
        tryAdd(formatted, { kind: "exclude", label: `Exclude (${tokens.length})`, pattern: tokens.join("|"), formatted, negated: true, matched_mods: [] });
      }
    }

    let vendorWanted = wantedMods;
    if (
      vendorWanted.length === 0 &&
      mustTerms.length === 0 &&
      anyTerms.length === 0 &&
      parts.length === 0 &&
      input.build_preset
    ) {
      const presetKey = resolvePreset(input.build_preset);
      vendorWanted = [...(presetKey ? VENDOR_PRESET_DEFAULT_MODS[presetKey] ?? [] : ["Movement Speed", "maximum Life", "Resistance"])];
    }

    if (vendorWanted.length > 0) {
      const resolvedEntries: Array<{ raw: string; token: string }> = [];
      const seenTokens = new Set<string>();
      for (const w of vendorWanted) {
        const token = resolveVendorToken(w);
        if (!token || seenTokens.has(token)) continue;
        seenTokens.add(token);
        resolvedEntries.push({ raw: sanitizeUserTerm(w), token });
      }

      if (resolvedEntries.length > 0) {
        if (input.wanted_mods_match === "all") {
          for (const entry of resolvedEntries) {
            const f = formatIncludeClause(entry.token);
            tryAdd(f, {
              kind: "include",
              label: `Want: ${entry.raw}`,
              pattern: entry.token,
              formatted: f,
              negated: false,
              matched_mods: [],
            });
          }
        } else {
          const currentLen = parts.length ? parts.join(" ").length : 0;
          const overhead = parts.length ? 3 : 2; // quotes plus optional leading space
          const budget = maxChars - currentLen - overhead;
          const kept: Array<{ raw: string; token: string }> = [];
          let usedLen = 0;

          for (const entry of resolvedEntries) {
            const addLen = kept.length === 0 ? entry.token.length : entry.token.length + 1;
            if (budget > 0 && usedLen + addLen <= budget) {
              kept.push(entry);
              usedLen += addLen;
            } else {
              omitted.push(`Want: ${entry.raw}`);
            }
          }

          if (kept.length > 0) {
            const pat = kept.map((e) => e.token).join("|");
            const f = `"${pat}"`;
            tryAdd(f, {
              kind: "include",
              label: `Want any (${kept.map((e) => e.raw).join(" | ")})`,
              pattern: pat,
              formatted: f,
              negated: false,
              matched_mods: [],
            });
          }
        }
      }
    }
  } else if (domain === "tablet") {
    const rarityClause = generateRarityRegex(input.rarity);
    if (rarityClause) {
      tryAdd(rarityClause, { kind: "include", label: "Rarity", pattern: rarityClause.slice(1, -1), formatted: rarityClause, negated: false, matched_mods: [] });
    }
    const tabletTypes = asList(input.tablet_types)
      .map((t) => TABLET_TYPE_TOKENS[t.toLowerCase()])
      .filter((t): t is string => Boolean(t));
    if (tabletTypes.length > 0) {
      const f = tabletTypes.length === 1 ? `"${tabletTypes[0]}"` : `"(${tabletTypes.join("|")})"`;
      tryAdd(f, { kind: "include", label: "Tablet Type", pattern: tabletTypes.join("|"), formatted: f, negated: false, matched_mods: [] });
    }
    if (input.min_uses !== undefined && input.min_uses >= 1 && input.min_uses <= 20) {
      const n = Math.floor(input.min_uses);
      const numRe =
        n < 10
          ? `(${n === 9 ? "9" : `[${n}-9]`}|1\\d|20)`
          : n === 20
            ? "20"
            : `(${n === 19 ? "19" : `1[${n % 10}-9]`}|20)`;
      const f = `"${numRe} us"`;
      tryAdd(f, { kind: "numeric", label: `Min Uses >= ${n}`, pattern: `${numRe} us`, formatted: f, negated: false, matched_mods: [] });
    }
    if (excludeTerms.length > 0) {
      const tokens: string[] = [];
      for (const t of excludeTerms) {
        const resolved = resolveSimpleCatalogMatches(t, POE2_TABLET_MODS);
        if (resolved.tokens.length === 0) {
          omitted.push(`exclude:${t}`);
          warnings.push(`Ignored empty/invalid tablet exclude term "${t}" after sanitization.`);
          continue;
        }
        if (!resolved.matched) {
          warnings.push(
            `Unrecognized tablet exclude term "${t}"; emitted escaped literal fallback (not covered by 0-FP guarantee).`,
          );
        }
        tokens.push(...resolved.tokens);
      }
      const deduped = [...new Set(tokens)];
      if (deduped.length > 0) {
        const formatted = formatNegatedGroup(deduped);
        tryAdd(formatted, { kind: "exclude", label: `Exclude (${deduped.length})`, pattern: deduped.join("|"), formatted, negated: true, matched_mods: [] });
      }
    }
    if (wantedMods.length > 0) {
      const resolvedWanted: Array<{ raw: string; tokens: string[]; matchedMods: string[] }> = [];
      for (const w of wantedMods) {
        const resolved = resolveSimpleCatalogMatches(w, POE2_TABLET_MODS);
        if (resolved.tokens.length === 0) {
          omitted.push(`Want: ${w}`);
          warnings.push(`Ignored empty/invalid tablet want term "${w}" after sanitization.`);
          continue;
        }
        if (!resolved.matched) {
          warnings.push(
            `Unrecognized tablet want term "${w}"; emitted escaped literal fallback (not covered by 0-FP guarantee).`,
          );
        }
        resolvedWanted.push({ raw: w, tokens: resolved.tokens, matchedMods: resolved.matchedMods });
      }
      if (resolvedWanted.length > 0) {
        if (input.wanted_mods_match === "all") {
          for (const entry of resolvedWanted) {
            const pat = entry.tokens.join("|");
            const f = formatIncludeClause(pat);
            tryAdd(f, {
              kind: "include",
              label: `Want: ${entry.raw}`,
              pattern: pat,
              formatted: f,
              negated: false,
              matched_mods: entry.matchedMods,
            });
          }
        } else {
          const allTokens = [...new Set(resolvedWanted.flatMap((e) => e.tokens))];
          const pat = allTokens.join("|");
          const f = formatIncludeClause(pat);
          tryAdd(f, {
            kind: "include",
            label: `Want any (${resolvedWanted.map((e) => e.raw).join(" | ")})`,
            pattern: pat,
            formatted: f,
            negated: false,
            matched_mods: [...new Set(resolvedWanted.flatMap((e) => e.matchedMods))],
          });
        }
      }
    }
  } else if (domain === "relic") {
    if (excludeTerms.length > 0) {
      const tokens: string[] = [];
      for (const t of excludeTerms) {
        const resolved = resolveSimpleCatalogMatches(t, POE2_RELIC_MODS);
        if (resolved.tokens.length === 0) {
          omitted.push(`exclude:${t}`);
          warnings.push(`Ignored empty/invalid relic exclude term "${t}" after sanitization.`);
          continue;
        }
        if (!resolved.matched) {
          warnings.push(
            `Unrecognized relic exclude term "${t}"; emitted escaped literal fallback (not covered by 0-FP guarantee).`,
          );
        }
        tokens.push(...resolved.tokens);
      }
      const deduped = [...new Set(tokens)];
      if (deduped.length > 0) {
        const formatted = formatNegatedGroup(deduped);
        tryAdd(formatted, { kind: "exclude", label: `Exclude (${deduped.length})`, pattern: deduped.join("|"), formatted, negated: true, matched_mods: [] });
      }
    }
    if (wantedMods.length > 0) {
      const resolvedWanted: Array<{ raw: string; tokens: string[]; matchedMods: string[] }> = [];
      for (const w of wantedMods) {
        const resolved = resolveSimpleCatalogMatches(w, POE2_RELIC_MODS);
        if (resolved.tokens.length === 0) {
          omitted.push(`Want: ${w}`);
          warnings.push(`Ignored empty/invalid relic want term "${w}" after sanitization.`);
          continue;
        }
        if (!resolved.matched) {
          warnings.push(
            `Unrecognized relic want term "${w}"; emitted escaped literal fallback (not covered by 0-FP guarantee).`,
          );
        }
        resolvedWanted.push({ raw: w, tokens: resolved.tokens, matchedMods: resolved.matchedMods });
      }
      if (resolvedWanted.length > 0) {
        if (input.wanted_mods_match === "all") {
          for (const entry of resolvedWanted) {
            const pat = entry.tokens.join("|");
            const f = formatIncludeClause(pat);
            tryAdd(f, {
              kind: "include",
              label: `Want: ${entry.raw}`,
              pattern: pat,
              formatted: f,
              negated: false,
              matched_mods: entry.matchedMods,
            });
          }
        } else {
          const allTokens = [...new Set(resolvedWanted.flatMap((e) => e.tokens))];
          const pat = allTokens.join("|");
          const f = formatIncludeClause(pat);
          tryAdd(f, {
            kind: "include",
            label: `Want any (${resolvedWanted.map((e) => e.raw).join(" | ")})`,
            pattern: pat,
            formatted: f,
            negated: false,
            matched_mods: [...new Set(resolvedWanted.flatMap((e) => e.matchedMods))],
          });
        }
      }
    }
  } else if (domain === "item" || domain === "gear") {
    const requestedRarity = asList(input.rarity);
    if (requestedRarity.length > 0) {
      warnings.push(
        `Unsupported clause for domain "${domain}": rarity (${requestedRarity.join(", ")}) is not emitted; only waystone, vendor and tablet searches filter by rarity.`,
      );
    }
    const hasIlvl = input.min_ilvl !== undefined || input.max_ilvl !== undefined;
    if (hasIlvl) {
      warnings.push(
        `Unsupported clause for domain "${domain}": item level (${input.min_ilvl ?? "*"}-${input.max_ilvl ?? "*"}) is not emitted; only the vendor domain emits "m level:" clauses.`,
      );
    }
    if (input.quality) {
      warnings.push(`Unsupported clause for domain "${domain}": quality is not emitted by the generic item search compiler.`);
    }
    if (input.sockets) {
      warnings.push(`Unsupported clause for domain "${domain}": sockets is not emitted by the generic item search compiler.`);
    }
    if (input.min_clvl !== undefined || input.max_clvl !== undefined) {
      warnings.push(
        `Unsupported clause for domain "${domain}": character level (${input.min_clvl ?? "*"}-${input.max_clvl ?? "*"}) is not emitted; only the vendor domain emits "s: level" clauses.`,
      );
    }

    let gearMods: GearModEntry[] = [];
    try {
      gearMods = getGearPoolForBase(input.base);
    } catch {
      gearMods = [];
    }

    const resolveGearTerm = (raw: string, applyMinValue: boolean): { pattern: string; matchedMods: string[]; isLiteral: boolean } => {
      const clean = sanitizeUserTerm(raw);
      const lc = clean.toLowerCase();
      if (!lc || gearMods.length === 0) {
        return { pattern: escapeRegExpLiteral(clean), matchedMods: [], isLiteral: true };
      }
      const hits = gearMods.filter((m) => m.normalized.includes(lc) || m.text.toLowerCase().includes(lc));
      if (hits.length === 0) {
        return { pattern: escapeRegExpLiteral(clean), matchedMods: [], isLiteral: true };
      }
      const hitSet = new Set(hits.map((h) => h.text));
      const forbidden = gearMods.filter((m) => !hitSet.has(m.text)).map((m) => m.normalized);
      const forbiddenBlob = forbidden.join("\u0000");

      const firstHit = hits[0]!;
      const token = findMinimalUniqueTokenLower(firstHit.normalized, forbidden, forbiddenBlob);
      const verifiedFp = forbidden.some((line) => line.includes(token));
      if (verifiedFp) falsePositives++;

      const hitMaxes = hits
        .map((h) => h.maxRoll)
        .filter((x): x is number => x !== null && Number.isFinite(x));
      const maxRollAcrossHits = hitMaxes.length > 0 ? Math.max(...hitMaxes) : null;

      const pattern =
        applyMinValue && input.min_value !== undefined && Number.isFinite(input.min_value)
          ? buildGearThresholdPattern(firstHit, token, input.min_value, maxRollAcrossHits)
          : token;
      return { pattern, matchedMods: hits.slice(0, 5).map((h) => h.text), isLiteral: false };
    };

    let sawLiteral = false;
    if (excludeTerms.length > 0) {
      const resolvedExclude: string[] = [];
      for (const t of excludeTerms) {
        const res = resolveGearTerm(t, false);
        if (res.isLiteral) sawLiteral = true;
        if (res.pattern) resolvedExclude.push(res.pattern.toLowerCase());
      }
      if (resolvedExclude.length > 0) {
        const deduped = [...new Set(resolvedExclude)];
        const formatted = formatNegatedGroup(deduped);
        tryAdd(formatted, {
          kind: "exclude",
          label: `Exclude (${deduped.length})`,
          pattern: deduped.join("|"),
          formatted,
          negated: true,
          matched_mods: [],
        });
      }
    }

    for (const w of wantedMods) {
      const res = resolveGearTerm(w, true);
      if (res.isLiteral) sawLiteral = true;
      if (!res.pattern) continue;
      const f = formatIncludeClause(res.pattern);
      tryAdd(f, {
        kind: input.min_value !== undefined ? "numeric" : "include",
        label: input.min_value !== undefined ? `Gear: ${sanitizeUserTerm(w)} >= ${input.min_value}` : `Gear: ${sanitizeUserTerm(w)}`,
        pattern: res.pattern,
        formatted: f,
        negated: false,
        matched_mods: res.matchedMods,
      });
    }

    for (const m of mustTerms) {
      const res = resolveGearTerm(m, true);
      if (res.isLiteral) sawLiteral = true;
      if (!res.pattern) continue;
      const f = formatIncludeClause(res.pattern);
      tryAdd(f, {
        kind: input.min_value !== undefined ? "numeric" : "include",
        label: `Must: ${sanitizeUserTerm(m)}`,
        pattern: res.pattern,
        formatted: f,
        negated: false,
        matched_mods: res.matchedMods,
      });
    }

    if (anyTerms.length > 0) {
      const patterns: string[] = [];
      const matchedMods: string[] = [];
      for (const a of anyTerms) {
        const res = resolveGearTerm(a, true);
        if (res.isLiteral) sawLiteral = true;
        if (res.pattern) patterns.push(res.pattern);
        matchedMods.push(...res.matchedMods);
      }
      if (patterns.length > 0) {
        const pat = [...new Set(patterns)].join("|");
        const f = `"${pat}"`;
        tryAdd(f, {
          kind: input.min_value !== undefined ? "numeric" : "include",
          label: `Any: ${anyTerms.map(sanitizeUserTerm).join(" | ")}`,
          pattern: pat,
          formatted: f,
          negated: false,
          matched_mods: [...new Set(matchedMods)].slice(0, 8),
        });
      }
    }

    if (sawLiteral) {
      warnings.push(
        'Item-name literals are passed through verbatim and are not covered by the 0-false-positive guarantee (e.g. "Gaze" also matches "The Everlasting Gaze").',
      );
    }

    if (omitted.length > 0) {
      warnings.push(
        `Omitted ${omitted.length} clause(s) to stay within ${maxChars}-char cap: ${omitted.join(", ")}.`,
      );
    }

    const regex = parts.join(" ");
    if (regex.length > POE2_DEFAULT_COMPACT_LIMIT) {
      warnings.push(
        `Regex is ${regex.length} chars (>${POE2_DEFAULT_COMPACT_LIMIT}): PoE 2's ${POE2_DEFAULT_COMPACT_LIMIT}-char search boxes (e.g. Controller UI / vendor) truncate past ${POE2_DEFAULT_COMPACT_LIMIT} chars; pass max_chars: ${POE2_DEFAULT_COMPACT_LIMIT} for a compact filter.`,
      );
    }
    return {
      patch: "1.0.0",
      domain,
      regex,
      char_length: regex.length,
      max_chars: maxChars,
      within_client_limit: regex.length <= maxChars && regex.length <= POE2_CLIENT_MAX_CHARS,
      clauses,
      false_positives: falsePositives,
      false_negatives: falseNegatives,
      omitted_clauses: omitted,
      warnings,
    };
  } else {
    // Stash generic PoE2 search
    const requestedRarity = asList(input.rarity);
    if (requestedRarity.length > 0) {
      warnings.push(
        `Unsupported clause for domain "${domain}": rarity (${requestedRarity.join(", ")}) is not emitted; only waystone, vendor and tablet searches filter by rarity.`,
      );
    }
    const hasIlvl = input.min_ilvl !== undefined || input.max_ilvl !== undefined;
    if (hasIlvl) {
      warnings.push(
        `Unsupported clause for domain "${domain}": item level (${input.min_ilvl ?? "*"}-${input.max_ilvl ?? "*"}) is not emitted; only the vendor domain emits "m level:" clauses.`,
      );
    }
    if (input.quality) {
      warnings.push(`Unsupported clause for domain "${domain}": quality is not emitted by the generic item search compiler.`);
    }
    if (input.sockets) {
      warnings.push(`Unsupported clause for domain "${domain}": sockets is not emitted by the generic item search compiler.`);
    }
    if (input.min_clvl !== undefined || input.max_clvl !== undefined) {
      warnings.push(
        `Unsupported clause for domain "${domain}": character level (${input.min_clvl ?? "*"}-${input.max_clvl ?? "*"}) is not emitted; only the vendor domain emits "s: level" clauses.`,
      );
    }
    if (excludeTerms.length > 0) {
      const tokens = excludeTerms
        .map((t) => sanitizeUserTerm(t).toLowerCase())
        .filter(Boolean)
        .map(escapeRegExpLiteral);
      if (tokens.length > 0) {
        const formatted = formatNegatedGroup(tokens);
        tryAdd(formatted, { kind: "exclude", label: `Exclude (${tokens.length})`, pattern: tokens.join("|"), formatted, negated: true, matched_mods: [] });
      }
    }
    if (mustTerms.length > 0 || anyTerms.length > 0 || excludeTerms.length > 0 || wantedMods.length > 0) {
      warnings.push(
        'Item-name literals are passed through verbatim and are not covered by the 0-false-positive guarantee (e.g. "Gaze" also matches "The Everlasting Gaze").',
      );
    }
    if (wantedMods.length > 0) {
      const tokens = wantedMods
        .map((t) => sanitizeUserTerm(t))
        .filter(Boolean)
        .map(escapeRegExpLiteral);
      if (tokens.length > 0) {
        if (input.wanted_mods_match === "all") {
          for (const tok of tokens) {
            const f = formatIncludeClause(tok);
            tryAdd(f, { kind: "include", label: `Want: ${tok}`, pattern: tok, formatted: f, negated: false, matched_mods: [] });
          }
        } else {
          const pat = [...new Set(tokens)].join("|");
          const f = formatIncludeClause(pat);
          tryAdd(f, { kind: "include", label: `Want any (${wantedMods.join(" | ")})`, pattern: pat, formatted: f, negated: false, matched_mods: [] });
        }
      }
    }
  }

  // Generic must_match & any_match across all domains
  const resolveDomainTerm = (raw: string): string => {
    if (domain === "waystone") {
      const hits = resolveWaystoneTermToMods(raw, pool);
      const hit = hits[0];
      if (hit) {
        return (usingDefaultPool && SAFE_WAYSTONE_TOKEN_OVERRIDES[hit.id]) || hit.token || escapeRegExpLiteral(sanitizeUserTerm(raw));
      }
      return escapeRegExpLiteral(sanitizeUserTerm(raw));
    }
    if (domain === "vendor") return resolveVendorToken(raw);
    if (domain === "tablet") return resolveSimpleCatalogToken(raw, POE2_TABLET_MODS);
    if (domain === "relic") return resolveSimpleCatalogToken(raw, POE2_RELIC_MODS);
    return escapeRegExpLiteral(sanitizeUserTerm(raw));
  };

  for (const m of mustTerms) {
    const resolved = resolveDomainTerm(m);
    if (!resolved) continue;
    const f = formatIncludeClause(resolved);
    tryAdd(f, {
      kind: "include",
      label: `Must: ${sanitizeUserTerm(m)}`,
      pattern: resolved,
      formatted: f,
      negated: false,
      matched_mods: [],
    });
  }

  if (anyTerms.length > 0) {
    const resolved = anyTerms.map(resolveDomainTerm).filter(Boolean);
    if (resolved.length > 0) {
      const pat = resolved.join("|");
      const f = `"${pat}"`;
      tryAdd(f, {
        kind: "include",
        label: `Any: ${anyTerms.map(sanitizeUserTerm).join(" | ")}`,
        pattern: pat,
        formatted: f,
        negated: false,
        matched_mods: [],
      });
    }
  }

  if (omitted.length > 0) {
    warnings.push(
      `Omitted ${omitted.length} clause(s) to stay within ${maxChars}-char cap: ${omitted.join(", ")}.`,
    );
  }

  const regex = parts.join(" ");
  if (regex.length > POE2_DEFAULT_COMPACT_LIMIT) {
    warnings.push(
      `Regex is ${regex.length} chars (>${POE2_DEFAULT_COMPACT_LIMIT}): PoE 2's ${POE2_DEFAULT_COMPACT_LIMIT}-char search boxes (e.g. Controller UI / vendor) truncate past ${POE2_DEFAULT_COMPACT_LIMIT} chars; pass max_chars: ${POE2_DEFAULT_COMPACT_LIMIT} for a compact filter.`,
    );
  }
  return {
    patch: "1.0.0",
    domain,
    regex,
    char_length: regex.length,
    max_chars: maxChars,
    within_client_limit: regex.length <= maxChars && regex.length <= POE2_CLIENT_MAX_CHARS,
    clauses,
    false_positives: falsePositives,
    false_negatives: falseNegatives,
    omitted_clauses: omitted,
    warnings,
  };
}
