import { lruGet, lruSet } from "../net/httpLimits.js";
import type { ModTierSpec } from "../types.js";

export type TargetNumericKind = "flat" | "percent" | "any";

export interface NormalizedTargetQuery {
  query: string;
  minNumericValue?: number;
  isSkillLevel?: boolean;
  numericKind?: TargetNumericKind;
  mustExclude?: RegExp[];
}

export interface MatchTargetOptions {
  clampMaxRoll?: number;
  ignoreMinNumeric?: boolean;
}

const wordTokenReCache = new Map<string, RegExp>();
const normalizeQueryCache = new Map<string, NormalizedTargetQuery>();
const stripTierCache = new Map<string, { rest: string; minTier?: number; maxTier?: number }>();
const MAX_CACHE_SIZE = 4096;

/**
 * Extracts clean stat template lines from a tier.
 * Pool tiers store `id + groupName + statText` in `tier.text` while `tier.ranges[].text`
 * holds the exact stat template(s); synthetic tiers without `ranges` fall back to `tier.text`.
 */
export function getTierStatLines(tier: ModTierSpec): string[] {
  if (tier.ranges?.length) {
    const texts = tier.ranges.map((r) => r.text?.trim()).filter((t): t is string => Boolean(t));
    if (texts.length > 0) return texts;
  }
  return [tier.text];
}

// Secondary / conditional stat qualifiers that change the mod family and must not
// match unless the user query explicitly asks for them.
const STAT_QUALIFIER_GUARDS: ReadonlyArray<readonly [linePattern: RegExp, queryAllowedPattern: RegExp]> = [
  [/\brecharge\b/i, /\brecharge\b/i],
  [/\bregenerat/i, /\bregen/i],
  [/\brecover/i, /\brecover/i],
  [/\brecoup/i, /\brecoup/i],
  [/\bequipped\b/i, /\bequipped\b/i],
  [/\bapplies\b/i, /\b(?:applies|apply)\b/i],
  [/\balso\s+(?:grants?|applies)\b/i, /\b(?:also|grants?|applies|apply)\b/i],
  [/\bdamage\s+reduction\b/i, /\breduction\b/i],
  [/\bdeflection\b/i, /\bdeflection\b/i],
  [/\b(?:break|broken)\b/i, /\b(?:break|broken)\b/i],
  [/\bthreshold\b/i, /\bthreshold\b/i],
  [/\b(?:on kill|per enemy killed)\b/i, /\bkill/i],
  [/\bleech/i, /\bleech/i],
  [/\befficiency\b/i, /\befficiency\b/i],
  [/\bconverted\b/i, /\bconvert/i],
  [/\btaken from mana before life\b/i, /\bbefore\b/i],
  [/\bhindered\b/i, /\bhindered\b/i],
  [/\bagainst\b/i, /\bagainst\b/i],
  [/\b(?:monsters?|players?)\b/i, /\b(?:monsters?|players?)\b/i],
  [/\bminions?\b/i, /\bminions?\b/i],
  [/\b(?:allies|ally)\b/i, /\b(?:allies|ally|presence)\b/i],
  [/\binvocated\b/i, /\binvocated\b/i],
  [/\bwhile\b/i, /\bwhile\b/i],
  [/\brecently\b/i, /\brecently\b/i],
  [/\bcost life\b/i, /\bcost\b/i],
  [/\bpenetrat/i, /\bpenetrat/i],
  [/\bgain(?:ed)?\b/i, /\b(?:gain|gained|extra)\b/i],
];

const DEFENCE_TYPES = ["armour", "evasion", "energy shield"] as const;
const RESIST_ELEMENTS = ["fire", "cold", "lightning", "chaos"] as const;
const SKILL_ELEMENTS = ["cold", "fire", "lightning", "chaos", "physical"] as const;
const SKILL_ARCHETYPES = ["spell", "minion", "melee", "projectile", "trap", "attack"] as const;

function lineMatchesStatQuery(
  statLine: string,
  norm: NormalizedTargetQuery,
  tokens: string[],
): boolean {
  const lineLower = statLine.toLowerCase();
  if (norm.mustExclude?.some((re) => re.test(lineLower))) return false;

  const lineIsPercent = /#%|\d%/.test(lineLower);
  const lineIsFlat = !lineIsPercent && /(?:^|\s)[+-]?(?:#|\d+(?:\.\d+)?)(?:\s|$)/.test(lineLower);
  if (norm.numericKind === "flat" && !lineIsFlat) return false;
  if (norm.numericKind === "percent" && !lineIsPercent) return false;

  const textMatches = !tokens.length
    ? lineLower.includes(norm.query)
    : tokens.every((tok) => hasWordToken(lineLower, tok));
  if (!textMatches) return false;

  const q = norm.query;
  for (const [linePat, queryPat] of STAT_QUALIFIER_GUARDS) {
    if (linePat.test(lineLower) && !queryPat.test(q)) return false;
  }

  // Reject conditional "with <weapon/skill/hits>" mods unless the query asks for "with" or that noun
  const withClause = lineLower.match(/\bwith\s+([a-z]+)/);
  if (withClause) {
    const noun = withClause[1]!;
    if (!/\bwith\b/i.test(q) && !hasWordToken(q, noun)) return false;
  }

  // Combined multi-defence lines (e.g. "Armour and Energy Shield") require all present defences in query
  const lineDefences = DEFENCE_TYPES.filter((d) => lineLower.includes(d));
  if (lineDefences.length >= 2 && lineDefences.some((d) => !q.includes(d))) {
    return false;
  }

  // Combined elemental+chaos resistances (e.g. "Fire and Chaos Resistances") require all present elements
  if (/\bresistances?\b/i.test(lineLower)) {
    const lineElems = RESIST_ELEMENTS.filter((e) => hasWordToken(lineLower, e));
    if (lineElems.length >= 2 && lineElems.some((e) => !hasWordToken(q, e))) {
      return false;
    }
    if (/\bmaximum\b/i.test(lineLower) && !/\b(?:maximum|max)\b/i.test(q)) {
      return false;
    }
  }

  // Skill level disambiguation: "+# to Level of all Spell Skills" must not match Cold/Fire/... Spell Skills
  // unless that element is requested; generic "+# to Level of all Skills" must not match typed skill mods.
  if (norm.isSkillLevel || /\bskills?\b/i.test(q)) {
    const elemSkill = lineLower.match(/\+\#\s+to\s+level\s+of\s+all\s+(cold|fire|lightning|chaos|physical)\s+spell\s+skills?\b/i);
    if (elemSkill && !hasWordToken(q, elemSkill[1]!)) {
      return false;
    }
    if (SKILL_ELEMENTS.every((e) => !hasWordToken(q, e)) && SKILL_ARCHETYPES.every((a) => !hasWordToken(q, a))) {
      if (SKILL_ARCHETYPES.some((a) => hasWordToken(lineLower, a)) || SKILL_ELEMENTS.some((e) => hasWordToken(lineLower, e))) {
        return false;
      }
    }
  }

  return true;
}

export function escapeRe(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

export function hasWordToken(hay: string, tok: string): boolean {
  if (tok.length <= 4) {
    let re = lruGet(wordTokenReCache, tok);
    if (!re) {
      re = new RegExp(`(?:^|[^a-z0-9])${escapeRe(tok)}(?:$|[^a-z0-9])`, "i");
      lruSet(wordTokenReCache, tok, re, MAX_CACHE_SIZE);
    }
    return re.test(hay);
  }
  return hay.includes(tok);
}

/**
 * Expands common PoE2 player shorthand into canonical mod-text tokens so queries like
 * `"T1 MS"`, `"T1 ES"`, `"T1 flat phys"`, `"T1 % phys"`, `"T1 Chaos Res"`, `"+3 spell skills"`,
 * or concrete rolled explicit lines like `"+114 to maximum Life"` and `"140% increased Physical Damage"`
 * resolve to the exact mod group & qualifying tiers instead of false-positive substrings or 0-hit misses.
 */
export function normalizeTargetQuery(raw: string): NormalizedTargetQuery {
  const cached = lruGet(normalizeQueryCache, raw);
  if (cached) return cached;
  let q = raw.trim().toLowerCase();
  const mustExclude: RegExp[] = [];
  let minNumericValue: number | undefined;
  let isSkillLevel = false;
  let numericKind: TargetNumericKind = "any";

  // "+3 spell skills", "+5 cold skills", "+2 melee skills", "+3 to Level of all Projectile Skills"
  const skillPlus = q.match(/^\+(\d+)\s+(?:to\s+)?(?:level\s+of\s+)?(?:all\s+)?(.+?)\s+skills?$/i);
  if (skillPlus) {
    minNumericValue = Number(skillPlus[1]);
    isSkillLevel = true;
    numericKind = "flat";
    const kind = skillPlus[2]!.trim();
    q = `level ${kind} skills`;
  }

  // "Adds 25 to 50 Physical Damage to Attacks", "Adds 35 to 62 Physical Damage"
  const addsRange = !skillPlus ? q.match(/^adds\s+(\d+(?:\.\d+)?)\s+to\s+(\d+(?:\.\d+)?)\s+(.+)$/i) : null;
  if (addsRange) {
    minNumericValue = Math.max(Number(addsRange[1]), Number(addsRange[2]));
    numericKind = "flat";
    q = `adds ${addsRange[3]!.trim()}`;
  }

  // Leading rolled explicit numbers: "+114 to maximum Life", "+44% to Fire Resistance",
  // "140% increased Physical Damage", "38% increased Critical Hit Chance", "+48 to Spirit", "12% increased Attack Speed"
  const leadingNum = !skillPlus && !addsRange ? q.match(/^([+-]?)(\d+(?:\.\d+)?)(%?)\s+(.+)$/i) : null;
  if (leadingNum) {
    minNumericValue = Number(leadingNum[2]);
    const restAfterNum = leadingNum[4]!.trim();
    if (leadingNum[3] === "%") {
      numericKind = "percent";
    } else if (leadingNum[1] === "+" || /^to\b/i.test(restAfterNum)) {
      numericKind = "flat";
    }
    q = restAfterNum;
  }

  // Detect template numeric shape before stripping leading placeholders ("+#", "#%", "+#%", "% ...")
  if (numericKind === "any") {
    if (/^[+-]?#%/.test(q) || /^[+-]?%\s*/.test(q) || /#%/.test(q)) {
      numericKind = "percent";
    } else if (/^[+-]?#(?:\s|$)/.test(q)) {
      numericKind = "flat";
    } else if (
      /^(?:increased|inc)\s+(?:armour|energy\s+shield|es|evasion|maximum\s+(?:energy\s+shield|life|mana)|physical\s+damage|elemental\s+damage|spell\s+damage|spirit)\b/i.test(
        q,
      )
    ) {
      numericKind = "percent";
    }
  }

  // Strip template numeric placeholders like "#%" or "+#" (e.g. "#% increased Critical Hit Chance", "+# to maximum Life")
  q = q.replace(/^[+-]?#%?\s+/i, "").trim();

  // Inline percentage rolls after verbs: "Leeches 9.5% of Physical Damage as Life", "Recover 3% of maximum Life on Kill"
  const inlinePct =
    !skillPlus && !addsRange && !leadingNum
      ? q.match(/\b(leeches?|recover|gain|grants?|deals?|regenerates?)\s+(\d+(?:\.\d+)?)%(?=\s|$)(.*)$/i)
      : null;
  if (inlinePct) {
    minNumericValue = Number(inlinePct[2]);
    numericKind = "percent";
    q = q.replace(inlinePct[0], `${inlinePct[1]}${inlinePct[3] ?? ""}`);
  }

  // Flat vs % Physical Damage disambiguation
  if (/\bflat\s+phys(?:ical)?(?:\s+damage)?\b/i.test(q)) {
    q = q.replace(/\bflat\s+phys(?:ical)?(?:\s+damage)?\b/gi, "adds physical damage");
    numericKind = "flat";
    mustExclude.push(/%.*increased.*physical/i);
  } else if (/(?:%|increased|inc)\s*phys(?:ical)?(?:\s+damage)?\b/i.test(q)) {
    q = q.replace(/(?:%|increased|inc)\s*phys(?:ical)?(?:\s+damage)?\b/gi, "increased physical damage");
    numericKind = "percent";
    mustExclude.push(/\badds\b.*\bphysical\s+damage\b/i);
  }

  // Flat / % defence & pool shorthand ("flat armour", "flat ES", "% armour", "% ES")
  if (/\bflat\s+(armour|evasion|es|energy\s+shield|life|mana)\b/i.test(q)) {
    q = q.replace(/\bflat\s+(armour|evasion|es|energy\s+shield|life|mana)\b/gi, "$1");
    numericKind = "flat";
  } else if (/^[+-]?%\s*(armour|evasion|es|energy\s+shield|maximum\s+life|life|maximum\s+mana|mana|increased\b.*)$/i.test(q)) {
    q = q.replace(/^[+-]?%\s*/i, "");
    numericKind = "percent";
  }

  // Flat elemental shorthand ("flat cold", "flat fire", "flat lightning")
  const flatEle = q.match(/\bflat\s+(fire|cold|lightning)(?:\s+damage)?\b/i);
  if (flatEle) {
    const ele = flatEle[1]!.toLowerCase();
    q = q.replace(/\bflat\s+(?:fire|cold|lightning)(?:\s+damage)?\b/gi, `adds ${ele} damage`);
    numericKind = "flat";
    mustExclude.push(new RegExp(`%.*increased.*${ele}`, "i"));
  }
  const addedDmg = q.match(/\badded\s+(fire|cold|lightning|phys(?:ical)?|chaos)(?:\s+damage)?\b/i);
  if (addedDmg) {
    const rawEle = addedDmg[1]!.toLowerCase();
    const ele = rawEle.startsWith("phys") ? "physical" : rawEle;
    q = q.replace(/\badded\s+(?:fire|cold|lightning|phys(?:ical)?|chaos)(?:\s+damage)?\b/gi, `adds ${ele} damage`);
    numericKind = "flat";
  }

  // Single elemental resistance ("Fire Resistance" / "Cold Res") should not accidentally match "all Elemental Resistances"
  if (/\b(?:fire|cold|lightning)\s+res(?:istance)?\b/i.test(q) && !/\ball\s+elemental\b/i.test(q)) {
    mustExclude.push(/\ball\s+elemental\s+resistances?\b/i);
  }

  // Flat / % Evasion Rating must not match conversion/mitigation suffixes ("also grants Elemental Damage reduction",
  // "also applies to", "Deflection Rating") unless the query explicitly asks for them.
  if (/\bevasion(?:\s+rating)?\b/i.test(q) && !/\b(?:also|grants?|applies|apply|reduction|deflection)\b/i.test(q)) {
    mustExclude.push(/\balso\s+grants\b/i, /\balso\s+applies\s+to\b/i, /\bdamage\s+reduction\b/i, /\bdeflection\b/i);
  }

  // Shorthand expansions (never expand preposition "as" in phrases like "Physical Damage as Life" or "as Extra")
  q = q
    .replace(/\b(?:movespeed|move\s+speed|ms)\b/gi, "movement speed")
    .replace(/\bes\b/gi, "energy shield")
    .replace(/\bias\b/gi, "attack speed")
    .replace(
      /(?<!\b(?:damage|dealt|taken|recouped|converted|gained|leech|leeches|mana|life|energy|shield|armour|evasion|monsters|half|twice|such)\s+)\bas\b(?!\s+(?:life|mana|extra|energy|armour|evasion|fire|cold|lightning|chaos|physical|elemental|damage|a|an|the|at|least|likely|much|many|well|if|long|far|soon|to)\b)/gi,
      "attack speed",
    )
    .replace(/\bcs\b/gi, "cast speed")
    .replace(/\bcrit(?:ical)?\s+(?:hit\s+)?chance\b/gi, "critical hit chance")
    .replace(/\bcrit(?:ical)?\s+(?:dmg|damage|multi|bonus)\b/gi, "critical damage bonus")
    .replace(/\b(fire|cold|lightning|chaos|all|elemental)\s+res\b/gi, "$1 resistance")
    .replace(/\bele\s+res\b/gi, "elemental resistance")
    .replace(/\bmax\s+(fire|cold|lightning|chaos|all|elemental)\b/gi, "maximum $1")
    .replace(/\bphys\b/gi, "physical")
    .replace(/\bmax\s+life\b/gi, "maximum life")
    .replace(/\bmax\s+mana\b/gi, "maximum mana")
    .replace(/\bmax\s+energy\s+shield\b/gi, "maximum energy shield");

  // PoE2 1.0.0 converted Martial Weapon local Crit Chance from flat `+#%` to `#% increased Critical Hit Chance`.
  // Allow "increased Critical Hit Chance" to match any wording of the weapon crit tiers without false-matching
  // spell/minion/ally/projectile-conditional crit mods.
  if (
    /\b(?:increased|inc)\s+critical\s+hit\s+chance\b/i.test(q) &&
    !/\b(?:spell|spells|minion|minions|allies|presence|projectiles?|enem(?:y|ies))\b/i.test(q)
  ) {
    q = q.replace(/\b(?:increased|inc)\s+critical\s+hit\s+chance\b/gi, "critical hit chance");
    mustExclude.push(/for\s+spells/i, /against\s+enemies/i, /minions\s+have/i, /allies\s+in\s+your\s+presence/i);
  }

  // Unqualified "life" -> "maximum life" (avoid matching "life regeneration" or "life on kill")
  if (/^(?:to\s+)?life$/i.test(q)) {
    q = "maximum life";
  }

  const result: NormalizedTargetQuery = {
    query: q.replace(/\s+/g, " ").trim(),
    minNumericValue,
    isSkillLevel,
    numericKind,
    mustExclude,
  };
  lruSet(normalizeQueryCache, raw, result, MAX_CACHE_SIZE);
  return result;
}

export function stripTierQualifier(target: string): { rest: string; minTier?: number; maxTier?: number } {
  const cached = lruGet(stripTierCache, target);
  if (cached) return cached;
  const q = target.trim().toLowerCase().replace(/_/g, " ").replace(/\s+/g, " ").trim();
  const leadingTier = q.match(/^(?:tier\s*|t)(\d+)(?:\s*[-–to]+\s*(?:tier\s*|t)?(\d+))?\s+(.+)$/i);
  const trailingTier = !leadingTier
    ? q.match(/^(.+?)\s*\(?\b(?:tier\s*|t)(\d+)(?:\s*[-–to]+\s*(?:tier\s*|t)?(\d+))?\)?$/i)
    : null;
  let result: { rest: string; minTier?: number; maxTier?: number };
  if (leadingTier || trailingTier) {
    const a = Number(leadingTier ? leadingTier[1] : trailingTier![2]);
    const bRaw = leadingTier ? leadingTier[2] : trailingTier![3];
    const b = bRaw ? Number(bRaw) : null;
    result = {
      rest: (leadingTier ? leadingTier[3]! : trailingTier![1]!).trim(),
      minTier: b != null ? Math.min(a, b) : 1,
      maxTier: b != null ? Math.max(a, b) : a,
    };
  } else {
    result = { rest: q };
  }
  lruSet(stripTierCache, target, result, MAX_CACHE_SIZE);
  return result;
}

export function getQueryTokens(query: string): string[] {
  return query
    .split(/\s+/)
    .filter((t) => t.length >= 2 && !/^(to|of|all|the|and|with|any|for)$/.test(t));
}

export function getTierMaxRollForTokens(tier: ModTierSpec, tokens: string[]): number {
  if (!tier.ranges?.length) return 0;
  const relevantRanges =
    tokens.length > 0
      ? tier.ranges.filter((r) => {
          if (!r.text) return false;
          const rt = r.text.toLowerCase();
          return tokens.every((tok) => hasWordToken(rt, tok));
        })
      : [];
  const targetRanges = relevantRanges.length > 0 ? relevantRanges : tier.ranges;
  return Math.max(...targetRanges.map((r) => r.max ?? r.min ?? 0));
}

export function matchesTargetMod(tier: ModTierSpec, target: string, options?: MatchTargetOptions): boolean {
  const qRaw = target.trim().toLowerCase();
  if (!qRaw) return false;
  if (tier.group.toLowerCase() === qRaw || tier.id.toLowerCase() === qRaw) return true;

  const { rest, minTier, maxTier } = stripTierQualifier(qRaw);
  if (minTier != null && maxTier != null) {
    if (tier.tier < minTier || tier.tier > maxTier) return false;
    return matchesTargetMod(tier, rest, options);
  }

  const norm = normalizeTargetQuery(rest);
  const tokens = getQueryTokens(norm.query);

  if (tier.ranges?.length && tier.ranges.some((r) => r.text)) {
    const matchingRanges = tier.ranges.filter((r) => r.text && lineMatchesStatQuery(r.text, norm, tokens));
    if (matchingRanges.length > 0) {
      if (!options?.ignoreMinNumeric && norm.minNumericValue != null) {
        const maxRoll = Math.max(...matchingRanges.map((r) => r.max ?? r.min ?? 0));
        const requiredMin = options?.clampMaxRoll != null ? Math.min(norm.minNumericValue, options.clampMaxRoll) : norm.minNumericValue;
        if (maxRoll < requiredMin) return false;
      }
      return true;
    }

    // Combined multi-line hybrid target query (e.g. "+# to Armour, +# to Evasion Rating" or "+# to Armour / +# to Evasion Rating")
    const rangeTexts = tier.ranges.filter((r) => r.text);
    if (rangeTexts.length >= 2 && /[,/]/.test(rest)) {
      const parts = rest.split(/\s*[,/]\s*/).map((p) => p.trim()).filter(Boolean);
      if (parts.length >= 2 && parts.length <= rangeTexts.length) {
        const usedIdx = new Set<number>();
        const allMatched = parts.every((part) => {
          const pNorm = normalizeTargetQuery(part);
          const pTokens = getQueryTokens(pNorm.query);
          const idx = rangeTexts.findIndex((r, i) => {
            if (usedIdx.has(i) || !r.text || !lineMatchesStatQuery(r.text, pNorm, pTokens)) return false;
            if (!options?.ignoreMinNumeric && pNorm.minNumericValue != null) {
              const maxRoll = r.max ?? r.min ?? 0;
              const requiredMin = options?.clampMaxRoll != null ? Math.min(pNorm.minNumericValue, options.clampMaxRoll) : pNorm.minNumericValue;
              if (maxRoll < requiredMin) return false;
            }
            return true;
          });
          if (idx === -1) return false;
          usedIdx.add(idx);
          return true;
        });
        if (allMatched) return true;
      }
    }
    return false;
  }

  return getTierStatLines(tier).some((line) => lineMatchesStatQuery(line, norm, tokens));
}
