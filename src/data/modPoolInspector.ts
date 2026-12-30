import type { AffixSide, ModTierSpec } from "../types.js";
import { getRuneForInfluence } from "../crafting/craftingRunes.js";
import { resolveTierAbyssalLineage, type AbyssalLineage } from "../crafting/odds.js";
import { formatMissingModPoolError, resolveBundledModPool } from "./pools.js";

export type ModPoolInfluenceFilter =
  | "all"
  | "base"
  | "desecrated"
  | "kurgal"
  | "amanamu"
  | "ulaman"
  | "chronomancy"
  | "soul"
  | "berserking"
  | "marksman"
  | "decay"
  | "destruction";

export interface InspectModPoolInput {
  base_type: string;
  side?: AffixSide | "all";
  ilvl?: number;
  min_mod_level?: number;
  influence?: ModPoolInfluenceFilter;
  query?: string;
  limit?: number;
}

export interface InspectedModTier {
  id: string;
  group: string;
  side: AffixSide;
  tier: number;
  ilvl: number;
  weight: number;
  influence: string;
  lineage: AbyssalLineage | null;
  required_rune?: string;
  text: string;
}

export interface InspectModPoolResult {
  resolved_class: string;
  total_matching: number;
  total_eligible_weight: number;
  mods: InspectedModTier[];
  provenance: string;
}

const DEFAULT_ILVL = 100;
const DEFAULT_MIN_MOD_LEVEL = 0;
const DEFAULT_LIMIT = 50;
const MAX_LIMIT = 200;

function matchesInfluence(
  tier: ModTierSpec,
  lineage: AbyssalLineage | undefined,
  filter: ModPoolInfluenceFilter,
): boolean {
  if (filter === "all") return true;
  const rawInfluence = tier.influence?.toLowerCase();
  if (filter === "base") {
    return !rawInfluence || rawInfluence === "base";
  }
  if (filter === "desecrated") {
    return rawInfluence === "desecrated";
  }
  const runeSpec = getRuneForInfluence(filter);
  if (runeSpec) {
    return rawInfluence === runeSpec.influence.toLowerCase();
  }
  return rawInfluence === "desecrated" && lineage === filter;
}

function matchesQuery(tier: ModTierSpec, normalizedQuery: string, queryTokens: readonly string[]): boolean {
  if (!normalizedQuery) return true;
  const haystack = `${tier.text} ${tier.id} ${tier.group}`.toLowerCase();
  if (haystack.includes(normalizedQuery)) return true;
  return queryTokens.every((token) => haystack.includes(token));
}

function clampLimit(rawLimit: number | undefined): number {
  if (rawLimit === undefined || !Number.isFinite(rawLimit)) return DEFAULT_LIMIT;
  return Math.max(1, Math.min(MAX_LIMIT, Math.floor(rawLimit)));
}

/**
 * Deterministically inspects the bundled PoE2 1.0 mod-pool pack for a given base type or item class.
 */
export function inspectModPool(input: InspectModPoolInput): InspectModPoolResult {
  const pool = resolveBundledModPool(input.base_type);
  if (!pool) {
    throw new Error(formatMissingModPoolError(input.base_type));
  }

  const sideFilter = input.side ?? "all";
  const maxIlvl = input.ilvl ?? DEFAULT_ILVL;
  const minModLevel = input.min_mod_level ?? DEFAULT_MIN_MOD_LEVEL;
  const influenceFilter = (
    typeof input.influence === "string"
      ? input.influence.trim().toLowerCase()
      : "all"
  ) as ModPoolInfluenceFilter;
  const normalizedQuery = input.query?.trim().toLowerCase() ?? "";
  const queryTokens = normalizedQuery ? normalizedQuery.split(/\s+/).filter(Boolean) : [];
  const limit = clampLimit(input.limit);

  const matching: InspectedModTier[] = [];
  let totalEligibleWeight = 0;

  for (const tier of pool.tiers) {
    if (sideFilter !== "all" && tier.side !== sideFilter) continue;
    if (tier.ilvl > maxIlvl || tier.ilvl < minModLevel) continue;

    const lineage = resolveTierAbyssalLineage(tier);
    if (!matchesInfluence(tier, lineage, influenceFilter)) continue;
    if (!matchesQuery(tier, normalizedQuery, queryTokens)) continue;

    totalEligibleWeight += tier.weight;
    const requiredRune = tier.influence ? getRuneForInfluence(tier.influence)?.runeName : undefined;
    const inspected: InspectedModTier = {
      id: tier.id,
      group: tier.group,
      side: tier.side,
      tier: tier.tier,
      ilvl: tier.ilvl,
      weight: tier.weight,
      influence: tier.influence ?? "Base",
      lineage: lineage ?? null,
      text: tier.text,
    };
    if (requiredRune) {
      inspected.required_rune = requiredRune;
    }
    matching.push(inspected);
  }

  matching.sort(
    (a, b) =>
      a.side.localeCompare(b.side) ||
      a.tier - b.tier ||
      b.ilvl - a.ilvl ||
      a.id.localeCompare(b.id),
  );

  return {
    resolved_class: pool.itemClass,
    total_matching: matching.length,
    total_eligible_weight: totalEligibleWeight,
    mods: matching.slice(0, limit),
    provenance:
      "Bundled PoE2 1.0 mod-pool pack (data/mod-pools-1.0.json.gz). Mod weights are community estimates; verify exact spawn rates against in-game crafting outcomes.",
  };
}
