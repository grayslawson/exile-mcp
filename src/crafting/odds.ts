import type { AffixSide, CraftOddsResult, ModPoolSpec, ModTierSpec } from "../types.js";

export const LEVER_MIN_LEVEL: Record<string, number> = {
  transmute: 0,
  transmute_greater: 44,
  greater_transmutation: 44,
  transmute_perfect: 70,
  perfect_transmutation: 70,
  augment: 0,
  augment_greater: 44,
  greater_augmentation: 44,
  augment_perfect: 70,
  perfect_augmentation: 70,
  regal: 0,
  regal_greater: 35,
  greater_regal: 35,
  regal_perfect: 50,
  perfect_regal: 50,
  alchemy: 0,
  chaos: 0,
  chaos_greater: 35,
  greater_chaos: 35,
  chaos_perfect: 50,
  perfect_chaos: 50,
  exalt: 0,
  exalted: 0,
  exalt_greater: 35,
  greater_exalt: 35,
  greater_exalted: 35,
  exalt_perfect: 50,
  perfect_exalt: 50,
  perfect_exalted: 50,
};

export interface ComputeOddsInput {
  pool: ModPoolSpec;
  ilvl: number;
  target: string;
  lever?: string;
  omen?: string | null;
  existingGroups?: string[];
  openPrefixes?: number;
  openSuffixes?: number;
  minTier?: number; // e.g. 1 means T1 only; 2 means T1 or T2
  provenance?: string;
}

function escapeRe(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function hasWordToken(hay: string, tok: string): boolean {
  if (tok.length <= 4) {
    return new RegExp(`(?:^|[^a-z0-9])${escapeRe(tok)}(?:$|[^a-z0-9])`, "i").test(hay);
  }
  return hay.includes(tok);
}

/**
 * Expands common PoE2 player shorthand into canonical mod-text tokens so queries like
 * `"T1 MS"`, `"T1 ES"`, `"T1 flat phys"`, `"T1 % phys"`, `"T1 Chaos Res"`, or `"+3 spell skills"`
 * resolve to the exact mod group instead of false-positive substrings.
 */
function normalizeTargetQuery(raw: string): { query: string; minNumericValue?: number; mustExclude?: RegExp[] } {
  let q = raw.trim().toLowerCase();
  const mustExclude: RegExp[] = [];
  let minNumericValue: number | undefined;

  // "+3 spell skills", "+5 cold skills", "+2 melee skills"
  const skillPlus = q.match(/^\+(\d+)\s+(?:to\s+)?(?:level\s+of\s+)?(?:all\s+)?(.+?)\s+skills?$/i);
  if (skillPlus) {
    minNumericValue = Number(skillPlus[1]);
    const kind = skillPlus[2]!.trim();
    q = `level ${kind} skills`;
  }

  // Flat vs % Physical Damage disambiguation
  if (/\bflat\s+phys(?:ical)?(?:\s+damage)?\b/i.test(q)) {
    q = q.replace(/\bflat\s+phys(?:ical)?(?:\s+damage)?\b/gi, "adds physical damage");
    mustExclude.push(/%.*increased.*physical/i);
  } else if (/(?:%|increased|inc)\s*phys(?:ical)?(?:\s+damage)?\b/i.test(q)) {
    q = q.replace(/(?:%|increased|inc)\s*phys(?:ical)?(?:\s+damage)?\b/gi, "increased physical damage");
    mustExclude.push(/\badds\b.*\bphysical\s+damage\b/i);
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

  // Unqualified "life" -> "maximum life" (avoid matching "life regeneration" or "life on kill")
  if (q === "life") {
    q = "maximum life";
  }

  return { query: q.replace(/\s+/g, " ").trim(), minNumericValue, mustExclude };
}

export function matchesTargetMod(tier: ModTierSpec, target: string): boolean {
  const q = target.trim().toLowerCase();
  if (!q) return false;
  if (tier.group.toLowerCase() === q || tier.id.toLowerCase() === q) return true;
  // Support "T1 <mod>" or "T1-T2 <mod>" prefix
  const tMatch = q.match(/^t(\d+)(?:-t?(\d+))?\s+(.+)$/i);
  if (tMatch) {
    const a = Number(tMatch[1]);
    const b = tMatch[2] ? Number(tMatch[2]) : null;
    const minTier = b != null ? Math.min(a, b) : 1;
    const maxTier = b != null ? Math.max(a, b) : a;
    const rest = tMatch[3]!.trim();
    if (tier.tier < minTier || tier.tier > maxTier) return false;
    return matchesTargetMod(tier, rest);
  }
  const { query, minNumericValue, mustExclude } = normalizeTargetQuery(q);
  const textLower = tier.text.toLowerCase();
  if (mustExclude?.some((re) => re.test(textLower))) return false;
  if (minNumericValue != null && tier.ranges?.length) {
    const maxRoll = Math.max(...tier.ranges.map((r) => r.max ?? r.min ?? 0));
    if (maxRoll < minNumericValue) return false;
  }

  const hay = `${tier.text} ${tier.name} ${(tier.tags ?? []).join(" ")}`.toLowerCase();
  const tokens = query
    .split(/\s+/)
    .filter((t) => t.length >= 2 && !/^(to|of|all|the|and|with|any|for)$/.test(t));
  if (!tokens.length) return hay.includes(query);
  // Require substantive mod-text tokens to appear in tier.text (or group/name) with word boundaries for short tokens
  return tokens.every((tok) => hasWordToken(hay, tok));
}

/**
 * Exact conditional mod-pool hit odds for a single PoE2 orb/omen draw.
 * Enforces ilvl caps, Greater/Perfect minimum mod level floors, existing mod-group blocking,
 * and Sinistral/Dextral side restrictions.
 */
export function computeCraftOdds(input: ComputeOddsInput): CraftOddsResult {
  const lever = (input.lever || "exalt").toLowerCase().replace(/\s+/g, "_");
  const minModLevel = LEVER_MIN_LEVEL[lever] ?? 0;
  const omen = input.omen?.toLowerCase().replace(/\s+/g, "_") ?? null;
  const blocked = new Set((input.existingGroups ?? []).map((g) => g.toLowerCase()));

  const openP = input.openPrefixes ?? (input.pool.maxPrefixes ?? 3);
  const openS = input.openSuffixes ?? (input.pool.maxSuffixes ?? 3);

  const allowedSides = new Set<AffixSide>();
  if (omen?.includes("sinistral")) {
    if (openP > 0) allowedSides.add("prefix");
  } else if (omen?.includes("dextral")) {
    if (openS > 0) allowedSides.add("suffix");
  } else {
    if (openP > 0) allowedSides.add("prefix");
    if (openS > 0) allowedSides.add("suffix");
  }

  const wantInfluence = lever === "desecrate" ? "Desecrated" : "Base";
  const eligible = input.pool.tiers.filter((t) =>
    allowedSides.has(t.side) &&
    (!t.influence || t.influence === wantInfluence) &&
    t.weight > 0 &&
    t.ilvl <= input.ilvl &&
    t.ilvl >= minModLevel &&
    !blocked.has(t.group.toLowerCase()),
  );

  const totalPoolWeight = eligible.reduce((s, t) => s + t.weight, 0);
  const matched = eligible.filter((t) =>
    matchesTargetMod(t, input.target) && (input.minTier == null || t.tier <= input.minTier),
  );
  const targetWeight = matched.reduce((s, t) => s + t.weight, 0);

  let hitProb = totalPoolWeight > 0 ? targetWeight / totalPoolWeight : 0;

  // Omen of Greater Exaltation performs 2 sequential draws without replacement on the same group
  if (omen === "greater_exaltation" && hitProb > 0 && hitProb < 1 && openP + openS >= 2) {
    const matchedIds = new Set(matched.map((t) => t.id));
    const groupTotals = new Map<string, { side: AffixSide; total: number; target: number }>();
    let prefixPoolW = 0;
    let suffixPoolW = 0;
    let prefixTargetW = 0;
    let suffixTargetW = 0;
    for (const t of eligible) {
      const gk = t.group.toLowerCase();
      const entry = groupTotals.get(gk) ?? { side: t.side, total: 0, target: 0 };
      entry.total += t.weight;
      if (matchedIds.has(t.id)) entry.target += t.weight;
      groupTotals.set(gk, entry);
      if (t.side === "prefix") {
        prefixPoolW += t.weight;
        if (matchedIds.has(t.id)) prefixTargetW += t.weight;
      } else {
        suffixPoolW += t.weight;
        if (matchedIds.has(t.id)) suffixTargetW += t.weight;
      }
    }

    let pMiss1Hit2 = 0;
    for (const g of groupTotals.values()) {
      const nonTargetW = g.total - g.target;
      if (nonTargetW <= 0) continue;
      const pPickG = nonTargetW / totalPoolWeight;
      const sideFilled = (g.side === "prefix" && openP <= 1) || (g.side === "suffix" && openS <= 1);
      const remPool = sideFilled
        ? totalPoolWeight - (g.side === "prefix" ? prefixPoolW : suffixPoolW)
        : totalPoolWeight - g.total;
      const remTarget = sideFilled
        ? targetWeight - (g.side === "prefix" ? prefixTargetW : suffixTargetW)
        : targetWeight - g.target;
      if (remPool > 0 && remTarget > 0) {
        pMiss1Hit2 += pPickG * Math.min(1, remTarget / remPool);
      }
    }
    hitProb = Math.min(1, hitProb + pMiss1Hit2);
  }

  return {
    base: input.pool.itemClass,
    ilvl: input.ilvl,
    lever,
    minModLevel,
    omen,
    hitProbability: hitProb,
    expectedAttempts: hitProb > 0 ? Math.round((1 / hitProb) * 100) / 100 : null,
    targetWeight,
    totalPoolWeight,
    eligibleTierCount: eligible.length,
    matchedTiers: matched.map((t) => ({
      id: t.id,
      group: t.group,
      text: t.text,
      tier: t.tier,
      ilvl: t.ilvl,
      weight: t.weight,
      side: t.side,
    })),
    provenance: input.provenance ?? "exile-mcp exact mod-pool odds (community-estimate weights)",
  };
}
