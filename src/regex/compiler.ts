import { WAYSTONE_MODS, type WaystoneMod } from "../data/waystone-mods.js";
import type { CompiledRegexResult, RegexClauseResult } from "../types.js";

export interface CompileRegexInput {
  domain?: string;
  must_match?: string | string[];
  any_match?: string | string[];
  exclude?: string | string[];
  avoid_hazards?: boolean;
  archetypes?: string | string[];
  max_chars?: number;
  min_pack_size?: number;
  min_item_rarity?: number;
  min_waystone_drop?: number;
  delirious?: boolean;
  custom_pool?: readonly WaystoneMod[];
}

const ARCHETYPE_ALIASES: Record<string, string> = {
  es: "es_ci",
  ci: "es_ci",
  energy_shield: "es_ci",
  chaos_inoculation: "es_ci",
  es_ci: "es_ci",
  mana: "mana_heavy",
  mom: "mana_heavy",
  archmage: "mana_heavy",
  mana_heavy: "mana_heavy",
  eva: "evasion",
  evasion: "evasion",
  minion: "minion",
  minions: "minion",
  summoner: "minion",
  bleed: "bleed",
  bleeding: "bleed",
  melee: "melee",
  slam: "melee",
  armour: "melee",
  armor: "melee",
  leech: "leech",
  crit: "crit",
  critical: "crit",
};

function normalizeArchetype(raw: string): string {
  const key = raw.trim().toLowerCase().replace(/[-\s]+/g, "_");
  return ARCHETYPE_ALIASES[key] ?? key;
}

function asList(v?: string | string[]): string[] {
  if (!v) return [];
  return (Array.isArray(v) ? v : [v]).map((s) => s.trim()).filter(Boolean);
}

/**
 * Finds the shortest case-insensitive substring (length >= 3) inside `target` that matches
 * `target` and NEVER matches any string in `forbidden` (0 false positives).
 */
export function findMinimalUniqueToken(target: string, forbidden: readonly string[]): string {
  const t = target.toLowerCase();
  const f = forbidden.map((x) => x.toLowerCase());
  const maxLen = Math.min(24, t.length);

  for (let len = 3; len <= maxLen; len++) {
    for (let i = 0; i <= t.length - len; i++) {
      const sub = t.slice(i, i + len);
      // Avoid leading/trailing whitespace or regex metacharacters
      if (/^\s|\s$/.test(sub) || /[\\^$*+?.()|[\]{}"!]/.test(sub)) continue;
      // Avoid pure digits (rolls vary!)
      if (/^\d+%?$/.test(sub) || /\d/.test(sub)) continue;
      if (f.every((bad) => !bad.includes(sub))) {
        return sub;
      }
    }
  }
  // Fallback: sanitized alpha phrase
  return t.replace(/[^a-z\s]/g, "").replace(/\s+/g, " ").trim().slice(0, 24);
}

/** Greedy set cover: picks minimal tokens covering all `targets` with 0 matches in `forbidden`. */
function minimalExcludeTokens(targets: readonly string[], forbidden: readonly string[]): string[] {
  if (!targets.length) return [];
  const uncovered = new Set(targets);
  const chosen: string[] = [];

  while (uncovered.size > 0) {
    let bestToken = "";
    let bestCovered: string[] = [];
    let bestScore = -1;

    for (const target of uncovered) {
      const token = findMinimalUniqueToken(target, forbidden);
      const covered = [...uncovered].filter((u) => u.toLowerCase().includes(token));
      // Prefer tokens that cover more targets per character
      const score = covered.length / Math.max(1, token.length);
      if (score > bestScore) {
        bestScore = score;
        bestToken = token;
        bestCovered = covered;
      }
    }

    if (!bestToken || !bestCovered.length) break;
    chosen.push(bestToken);
    for (const c of bestCovered) uncovered.delete(c);
  }
  return chosen;
}

/**
 * Builds an exact digit-range regex matching any integer >= `minVal` (positive integer).
 * Examples: 25 -> `2[5-9]|[3-9]\d|\d{3,}`, 150 -> `1[5-9]\d|[2-9]\d\d|\d{4,}`.
 */
function buildMinIntRegex(minVal: number): string {
  const n = Math.max(1, Math.ceil(minVal));
  const s = String(n);
  const len = s.length;
  const digits = s.split("").map((ch) => Number(ch));
  let lastNonZero = len - 1;
  while (lastNonZero > 0 && digits[lastNonZero] === 0) {
    lastNonZero--;
  }

  const parts: string[] = [];
  for (let i = lastNonZero; i >= 0; i--) {
    const prefix = s.slice(0, i);
    const minDigit = i === lastNonZero ? digits[i]! : digits[i]! + 1;
    if (minDigit > 9) continue;
    const digitExpr = minDigit === 9 ? "9" : `[${minDigit}-9]`;
    const tail = "\\d".repeat(len - 1 - i);
    parts.push(`${prefix}${digitExpr}${tail}`);
  }
  parts.push(`\\d{${len + 1},}`);
  return parts.join("|");
}

function numericThresholdRegex(explicitPhrase: string, minVal: number, headerPhrase?: string): string {
  const threshold = buildMinIntRegex(minVal);
  const explicit = `(${threshold})%.*${explicitPhrase}`;
  if (headerPhrase) {
    return `"${explicit}|${headerPhrase}.*(${threshold})%"`;
  }
  return `"${explicit}"`;
}

/**
 * Compiles a verified PoE2 stash/vendor/waystone search regex using valid PoE2 syntax:
 * - Negation is ALWAYS `!"term1|term2"` (NEVER `"!term"`).
 * - Guarantees 0 false positives against benign Waystone mods and respects `max_chars` (50 compact / 250 client cap).
 */
export function compilePoe2Regex(input: CompileRegexInput = {}): CompiledRegexResult {
  const domain = (input.domain || "waystone").toLowerCase();
  const maxChars = Math.max(20, Math.min(250, input.max_chars ?? 250));
  const pool = input.custom_pool ?? WAYSTONE_MODS;

  const archetypes = asList(input.archetypes).map(normalizeArchetype);
  const excludeTerms = asList(input.exclude);
  const mustTerms = asList(input.must_match);
  const anyTerms = asList(input.any_match);

  const clauses: RegexClauseResult[] = [];
  const omitted: string[] = [];
  const warnings: string[] = [];

  // 1. Resolve excluded Waystone mods from archetypes + explicit exclude terms
  const excludedMods = new Map<string, WaystoneMod>();
  if (input.avoid_hazards || archetypes.length > 0) {
    const archSet = new Set(archetypes.length ? archetypes : ["es_ci"]);
    for (const m of pool) {
      if (m.archetypes.some((a) => archSet.has(a))) {
        excludedMods.set(m.id, m);
      }
    }
  }
  const unmatchedExcludeTerms: string[] = [];
  for (const term of excludeTerms) {
    const lc = term.toLowerCase();
    const hits = pool.filter((m) => m.text.toLowerCase().includes(lc) || m.id.toLowerCase().includes(lc));
    if (hits.length) {
      for (const h of hits) excludedMods.set(h.id, h);
    } else {
      unmatchedExcludeTerms.push(term.replace(/["!|]/g, "").trim().toLowerCase());
    }
  }

  const targetList = [...excludedMods.values()];
  const benignList = pool.filter((m) => !excludedMods.has(m.id)).map((m) => m.text);

  let excludeClauseStr = "";
  let keptTokens: string[] = [];
  let matchedExcludedTexts: string[] = [];

  if (targetList.length > 0 || unmatchedExcludeTerms.length > 0) {
    const tokens = [
      ...minimalExcludeTokens(targetList.map((m) => m.text), benignList),
      ...unmatchedExcludeTerms.filter(Boolean),
    ];

    // Fit within maxChars budget
    const budget = maxChars - 3; // for !""
    let usedLen = 0;
    for (const tok of tokens) {
      const addLen = keptTokens.length === 0 ? tok.length : tok.length + 1;
      if (usedLen + addLen <= budget) {
        keptTokens.push(tok);
        usedLen += addLen;
      } else {
        omitted.push(`exclude:${tok}`);
      }
    }
    if (keptTokens.length > 0) {
      const pat = keptTokens.join("|");
      excludeClauseStr = `!"${pat}"`;
      matchedExcludedTexts = targetList
        .filter((m) => keptTokens.some((tok) => m.text.toLowerCase().includes(tok)))
        .map((m) => m.text);
      clauses.push({
        kind: "exclude",
        label: `Exclude (${matchedExcludedTexts.length || keptTokens.length} hazards)`,
        pattern: pat,
        formatted: excludeClauseStr,
        negated: true,
        matched_mods: matchedExcludedTexts,
      });
    }
  }

  // 2. Include / numeric juice clauses
  const parts: string[] = excludeClauseStr ? [excludeClauseStr] : [];
  const tryAdd = (formatted: string, clause: RegexClauseResult) => {
    const candidate = parts.length ? `${parts.join(" ")} ${formatted}` : formatted;
    if (candidate.length <= maxChars) {
      parts.push(formatted);
      clauses.push(clause);
    } else {
      omitted.push(clause.label);
    }
  };

  if (input.delirious) {
    tryAdd("delirio", { kind: "include", label: "Delirious", pattern: "delirio", formatted: "delirio", negated: false, matched_mods: ["Players in Area are Delirious"] });
  }
  if (input.min_pack_size && input.min_pack_size > 0) {
    const f = numericThresholdRegex("pack size", input.min_pack_size, "pack size");
    tryAdd(f, { kind: "numeric", label: `Pack Size >= ${input.min_pack_size}%`, pattern: f, formatted: f, negated: false, matched_mods: [] });
  }
  if (input.min_item_rarity && input.min_item_rarity > 0) {
    const f = numericThresholdRegex("rarity of items", input.min_item_rarity, "item rarity");
    tryAdd(f, { kind: "numeric", label: `Item Rarity >= ${input.min_item_rarity}%`, pattern: f, formatted: f, negated: false, matched_mods: [] });
  }
  if (input.min_waystone_drop && input.min_waystone_drop > 0) {
    const f = numericThresholdRegex("waystones found", input.min_waystone_drop, "waystone drop");
    tryAdd(f, { kind: "numeric", label: `Waystone Drop >= ${input.min_waystone_drop}%`, pattern: f, formatted: f, negated: false, matched_mods: [] });
  }
  for (const m of mustTerms) {
    const clean = m.replace(/["!]/g, "").trim();
    if (!clean) continue;
    const f = /\s/.test(clean) ? `"${clean}"` : clean;
    tryAdd(f, { kind: "include", label: `Must: ${clean}`, pattern: clean, formatted: f, negated: false, matched_mods: [] });
  }
  if (anyTerms.length > 0) {
    const clean = anyTerms.map((t) => t.replace(/["!|]/g, "").trim()).filter(Boolean);
    if (clean.length) {
      const f = `"${clean.join("|")}"`;
      tryAdd(f, { kind: "include", label: `Any: ${clean.join(" | ")}`, pattern: clean.join("|"), formatted: f, negated: false, matched_mods: [] });
    }
  }

  // 3. Verify 0 false positives & count false negatives on the compiled exclude clause
  let falsePositives = 0;
  let falseNegatives = 0;
  if (keptTokens.length > 0) {
    const re = new RegExp(keptTokens.join("|"), "i");
    for (const b of benignList) {
      if (re.test(b)) falsePositives++;
    }
    for (const t of targetList) {
      if (!re.test(t.text)) falseNegatives++;
    }
  }
  if (omitted.length > 0) {
    warnings.push(`Omitted ${omitted.length} clause(s) to stay within ${maxChars}-char cap.`);
  }

  const regex = parts.join(" ");
  return {
    patch: "1.0.0",
    domain,
    regex,
    char_length: regex.length,
    max_chars: maxChars,
    within_client_limit: regex.length <= 250,
    clauses,
    false_positives: falsePositives,
    false_negatives: falseNegatives,
    omitted_clauses: omitted,
    warnings,
  };
}
