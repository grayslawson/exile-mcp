import type { ModTierSpec } from "../types.js";

export interface NormalizedTargetQuery {
  query: string;
  minNumericValue?: number;
  isSkillLevel?: boolean;
  mustExclude?: RegExp[];
}

export interface MatchTargetOptions {
  clampMaxRoll?: number;
  ignoreMinNumeric?: boolean;
}

export function escapeRe(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

export function hasWordToken(hay: string, tok: string): boolean {
  if (tok.length <= 4) {
    return new RegExp(`(?:^|[^a-z0-9])${escapeRe(tok)}(?:$|[^a-z0-9])`, "i").test(hay);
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
  let q = raw.trim().toLowerCase();
  const mustExclude: RegExp[] = [];
  let minNumericValue: number | undefined;
  let isSkillLevel = false;

  // "+3 spell skills", "+5 cold skills", "+2 melee skills", "+3 to Level of all Projectile Skills"
  const skillPlus = q.match(/^\+(\d+)\s+(?:to\s+)?(?:level\s+of\s+)?(?:all\s+)?(.+?)\s+skills?$/i);
  if (skillPlus) {
    minNumericValue = Number(skillPlus[1]);
    isSkillLevel = true;
    const kind = skillPlus[2]!.trim();
    q = `level ${kind} skills`;
  }

  // "Adds 25 to 50 Physical Damage to Attacks", "Adds 35 to 62 Physical Damage"
  const addsRange = !skillPlus ? q.match(/^adds\s+(\d+(?:\.\d+)?)\s+to\s+(\d+(?:\.\d+)?)\s+(.+)$/i) : null;
  if (addsRange) {
    minNumericValue = Math.max(Number(addsRange[1]), Number(addsRange[2]));
    q = `adds ${addsRange[3]!.trim()}`;
  }

  // Leading rolled explicit numbers: "+114 to maximum Life", "+44% to Fire Resistance",
  // "140% increased Physical Damage", "38% increased Critical Hit Chance", "+48 to Spirit", "12% increased Attack Speed"
  const leadingNum = !skillPlus && !addsRange ? q.match(/^[+-]?(\d+(?:\.\d+)?)(%?)\s+(.+)$/i) : null;
  if (leadingNum) {
    minNumericValue = Number(leadingNum[1]);
    q = leadingNum[3]!.trim();
  }

  // Strip template numeric placeholders like "#%" or "+#" (e.g. "#% increased Critical Hit Chance", "+# to maximum Life")
  q = q.replace(/^[+-]?#%?\s+/i, "").trim();

  // Inline percentage rolls after verbs: "Leeches 9.5% of Physical Damage as Life", "Recover 3% of maximum Life on Kill"
  const inlinePct =
    !skillPlus && !addsRange && !leadingNum
      ? q.match(/\b(leeches|recover|gain|grants?|deals?|regenerates?)\s+(\d+(?:\.\d+)?)%\b(.*)$/i)
      : null;
  if (inlinePct) {
    minNumericValue = Number(inlinePct[2]);
    q = q.replace(inlinePct[0], `${inlinePct[1]}${inlinePct[3] ?? ""}`);
  }

  // Flat vs % Physical Damage disambiguation
  if (/\bflat\s+phys(?:ical)?(?:\s+damage)?\b/i.test(q)) {
    q = q.replace(/\bflat\s+phys(?:ical)?(?:\s+damage)?\b/gi, "adds physical damage");
    mustExclude.push(/%.*increased.*physical/i);
  } else if (/(?:%|increased|inc)\s*phys(?:ical)?(?:\s+damage)?\b/i.test(q)) {
    q = q.replace(/(?:%|increased|inc)\s*phys(?:ical)?(?:\s+damage)?\b/gi, "increased physical damage");
    mustExclude.push(/\badds\b.*\bphysical\s+damage\b/i);
  }

  // Flat elemental shorthand ("flat cold", "flat fire", "flat lightning")
  const flatEle = q.match(/\bflat\s+(fire|cold|lightning)(?:\s+damage)?\b/i);
  if (flatEle) {
    const ele = flatEle[1]!.toLowerCase();
    q = q.replace(/\bflat\s+(?:fire|cold|lightning)(?:\s+damage)?\b/gi, `adds ${ele} damage`);
    mustExclude.push(new RegExp(`%.*increased.*${ele}`, "i"));
  }

  // Single elemental resistance ("Fire Resistance" / "Cold Res") should not accidentally match "all Elemental Resistances" via tags
  if (/\b(?:fire|cold|lightning)\s+res(?:istance)?\b/i.test(q) && !/\ball\s+elemental\b/i.test(q)) {
    mustExclude.push(/\ball\s+elemental\s+resistances?\b/i);
  }

  // Shorthand expansions
  q = q
    .replace(/\b(?:movespeed|move\s+speed|ms)\b/gi, "movement speed")
    .replace(/\bes\b/gi, "energy shield")
    .replace(/\b(?:ias|as)\b/gi, "attack speed")
    .replace(/\bcs\b/gi, "cast speed")
    .replace(/\bcrit(?:ical)?\s+(?:hit\s+)?chance\b/gi, "critical hit chance")
    .replace(/\bcrit(?:ical)?\s+(?:dmg|damage|multi|bonus)\b/gi, "critical damage bonus")
    .replace(/\b(fire|cold|lightning|chaos|all|elemental)\s+res\b/gi, "$1 resistance")
    .replace(/\bele\s+res\b/gi, "elemental resistance")
    .replace(/\bphys\b/gi, "physical")
    .replace(/\bmax\s+life\b/gi, "maximum life")
    .replace(/\bmax\s+mana\b/gi, "maximum mana")
    .replace(/\bmax\s+energy\s+shield\b/gi, "maximum energy shield");

  // PoE2 1.0.0 converted Martial Weapon local Crit Chance from flat `+#%` to `#% increased Critical Hit Chance`.
  // Allow "increased Critical Hit Chance" to match pre-1.0 `+#% to Critical Hit Chance` weapon tiers without false-matching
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

  return { query: q.replace(/\s+/g, " ").trim(), minNumericValue, isSkillLevel, mustExclude };
}

export function stripTierQualifier(target: string): { rest: string; minTier?: number; maxTier?: number } {
  const q = target.trim().toLowerCase().replace(/_/g, " ").replace(/\s+/g, " ").trim();
  const leadingTier = q.match(/^(?:tier\s*|t)(\d+)(?:\s*[-–to]+\s*(?:tier\s*|t)?(\d+))?\s+(.+)$/i);
  const trailingTier = !leadingTier
    ? q.match(/^(.+?)\s*\(?\b(?:tier\s*|t)(\d+)(?:\s*[-–to]+\s*(?:tier\s*|t)?(\d+))?\)?$/i)
    : null;
  if (leadingTier || trailingTier) {
    const a = Number(leadingTier ? leadingTier[1] : trailingTier![2]);
    const bRaw = leadingTier ? leadingTier[2] : trailingTier![3];
    const b = bRaw ? Number(bRaw) : null;
    return {
      rest: (leadingTier ? leadingTier[3]! : trailingTier![1]!).trim(),
      minTier: b != null ? Math.min(a, b) : 1,
      maxTier: b != null ? Math.max(a, b) : a,
    };
  }
  return { rest: q };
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

function matchesCasterMorePrefixKind(tier: ModTierSpec, kind: string): boolean {
  if (tier.side !== "prefix") return false;
  switch (kind) {
    case "spell":
      return /^SpellDamageOn(?:TwoHand)?Weapon\d/i.test(tier.id) || tier.group === "721";
    case "fire":
      return /^FireDamagePrefixOn(?:TwoHand)?Weapon\d/i.test(tier.id) || tier.group === "762";
    case "cold":
      return /^ColdDamagePrefixOn(?:TwoHand)?Weapon\d/i.test(tier.id) || tier.group === "763";
    case "lightning":
      return /^LightningDamagePrefixOn(?:TwoHand)?Weapon\d/i.test(tier.id) || tier.group === "764";
    case "chaos":
      return /^ChaosDamagePrefixOn(?:TwoHand)?Weapon\d/i.test(tier.id) || tier.group === "723";
    case "physical":
    case "spell physical":
      return /^PhysicalDamagePrefixOn(?:TwoHand)?Weapon\d/i.test(tier.id) || tier.group === "760";
    default:
      return false;
  }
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

  const { query, minNumericValue, mustExclude } = normalizeTargetQuery(rest);
  const textLower = tier.text.toLowerCase();
  if (mustExclude?.some((re) => re.test(textLower))) return false;

  const hay = `${tier.text} ${tier.name} ${(tier.tags ?? []).join(" ")}`.toLowerCase();
  let tokens = getQueryTokens(query);
  let textMatches = !tokens.length ? hay.includes(query) : tokens.every((tok) => hasWordToken(hay, tok));

  // PoE2 1.0.0 converted Wand/Staff/Focus Spell & Elemental/Chaos/Physical Damage prefixes from `increased` to `more`.
  const moreCasterM = !textMatches
    ? query.match(/\bmore\s+(spell|fire|cold|lightning|chaos|(?:spell\s+)?physical)\s+damage\b/i)
    : null;
  if (moreCasterM && matchesCasterMorePrefixKind(tier, moreCasterM[1]!.toLowerCase().replace(/\s+/g, " "))) {
    const pre10Query = query.replace(/\bmore\b/gi, "increased");
    tokens = getQueryTokens(pre10Query);
    textMatches = !tokens.length ? hay.includes(pre10Query) : tokens.every((tok) => hasWordToken(hay, tok));
  }

  if (!textMatches) return false;

  if (!options?.ignoreMinNumeric && minNumericValue != null && tier.ranges?.length) {
    const maxRoll = getTierMaxRollForTokens(tier, tokens);
    const requiredMin = options?.clampMaxRoll != null ? Math.min(minNumericValue, options.clampMaxRoll) : minNumericValue;
    if (maxRoll < requiredMin) return false;
  }

  return true;
}
