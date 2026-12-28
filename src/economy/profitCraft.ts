import { findFluxByName } from "../crafting/flux.js";
import { computeCraftPlan, type CraftPlanExtendedInput, type CraftPlanResultExtended, type CraftPlanStepExtended } from "../crafting/mdp.js";
import { resolveCatalystSpec } from "../crafting/odds.js";
import { DEFAULT_EX_PER_DIV } from "./divineRate.js";
import { DEFAULT_CRAFT_PRICES, type CraftPricesWithExtras, type ExtendedCraftPrices } from "../crafting/ssp.js";
import { matchesTargetMod } from "../crafting/targetMatch.js";
import { resolveBundledModPool } from "../data/pools.js";
import { fetchPoe2ScoutPrices, type FetcherOptions, type Poe2ScoutPriceItem } from "../meta/fetchers.js";
import type { ModPoolSpec, ModTierSpec } from "../types.js";
import { getTrade2RateLimitCooldownMs, Trade2RequestError, type Trade2SearchOptions } from "../trade/search.js";
import { buildTrade2SearchUrl, DEFAULT_POE2_LEAGUE } from "../trade/url.js";
import { priceItemWithComps } from "./compPricing.js";
import { createPhaseTimer, type PhaseTimingDebug } from "../util/phaseTiming.js";

export type ProfitCraftDifficulty = "beginner" | "intermediate" | "advanced";
export type ProfitCraftVerdict = "STRONG" | "VIABLE" | "MARGINAL" | "NEGATIVE" | "NEEDS_RESALE_PRICE";
export type ResalePriceSource = "override" | "live_trade2_comps" | "unpriced";

export interface ProfitCraftArchetype {
  id: string;
  name: string;
  baseType: string;
  base_ilvl: number;
  targets: string[];
  partial_hit_targets: string[];
  default_base_cost_ex: number;
  build_tags: string[];
  difficulty: ProfitCraftDifficulty;
  notes?: string;
}

export interface ProfitCraftResaleOverride {
  jackpot_div: number;
  partial_div?: number;
  brick_ex?: number;
  base_ex?: number;
}

export interface ScanProfitCraftsParams {
  league?: string;
  archetypes?: string[];
  max_bankroll_div?: number;
  ex_per_div?: number;
  execute?: boolean;
  price_comps?: boolean;
  resale_overrides?: Record<string, ProfitCraftResaleOverride>;
  currency_prices_override?: Record<string, number>;
  sims?: number;
  limit?: number;
  dataPath?: string;
}

export interface ScanProfitCraftsOptions extends FetcherOptions {
  trade?: Trade2SearchOptions;
  chaos_per_divine?: number;
}

export interface ProfitCraftOpportunity {
  id: string;
  name: string;
  base_type: string;
  item_class: string;
  ilvl: number;
  targets: string[];
  partial_hit_targets: string[];
  build_tags: string[];
  difficulty: ProfitCraftDifficulty;
  reachable: boolean;
  solver: "ssp_mdp" | "heuristic";
  mechanics_used: string[];
  recommended_strategy: string;
  steps: CraftPlanStepExtended[];
  trade_base_url: string;
  base_cost_ex: number;
  craft_ev_ex: number;
  craft_ev_div: number;
  p50_bankroll_ex: number;
  p50_bankroll_div: number;
  p80_bankroll_ex: number;
  p80_bankroll_div: number;
  p90_bankroll_div: number;
  exceeds_p90_bankroll: boolean;
  jackpot_resale_div: number | null;
  partial_resale_div: number | null;
  partial_hit_rate: number;
  partial_recovery_div: number;
  brick_recovery_div: number;
  total_expected_revenue_div: number | null;
  net_ev_div: number | null;
  roi_pct: number | null;
  break_even_resale_div: number;
  resale_price_source: ResalePriceSource;
  jackpot_comp_url: string | null;
  partial_comp_url: string | null;
  verdict: ProfitCraftVerdict;
  warnings: string[];
}

export interface ScanProfitCraftsResult {
  patch: "1.0.1";
  league: string;
  ex_per_div: number;
  price_source: "live" | "override" | "offline_fallback";
  executed: boolean;
  archetypes_evaluated: number;
  archetypes_filtered_out: number;
  opportunities: ProfitCraftOpportunity[];
  warnings: string[];
  /** Per-phase timings (price_fetch_ms / solver_ms / comps_ms) and total_ms. */
  debug: PhaseTimingDebug;
}

export const PROFIT_CRAFT_ARCHETYPES_1_0: readonly ProfitCraftArchetype[] = [
  {
    id: "es_ms_boots",
    name: "i82 ES Movement Speed Boots",
    baseType: "Sekhema Sandals",
    base_ilvl: 82,
    targets: ["T1 MS", "T2 flat ES", "T2 % ES", "T2 Chaos Res"],
    partial_hit_targets: ["T1 MS", "T2 flat ES", "T2 % ES"],
    default_base_cost_ex: 25,
    build_tags: ["ci", "energy-shield", "stormweaver", "spark", "chronomancer"],
    difficulty: "advanced",
    notes: "35% Movement Speed + double ES prefixes with Chaos Res suffix on top INT boots.",
  },
  {
    id: "armour_life_boots",
    name: "i83 Armour/Life/MS Boots",
    baseType: "Ornate Greaves",
    base_ilvl: 83,
    targets: ["T1 MS", "T2 flat Life", "T2 Chaos Res"],
    partial_hit_targets: ["T1 MS", "T2 flat Life"],
    default_base_cost_ex: 12,
    build_tags: ["armour", "life", "titan", "warbringer", "smith"],
    difficulty: "beginner",
    notes: "35% Movement Speed + high Life + Chaos Resistance on pure STR greaves.",
  },
  {
    id: "caster_staff",
    name: "i82 Endgame Caster Staff",
    baseType: "Chiming Staff",
    base_ilvl: 82,
    targets: ["+4 spell skills", "T2 #% more Spell Damage", "T2 Cast Speed"],
    partial_hit_targets: ["+4 spell skills", "T2 #% more Spell Damage"],
    default_base_cost_ex: 20,
    build_tags: ["spell", "caster", "stormweaver", "blood-mage", "chronomancer"],
    difficulty: "intermediate",
    notes: "2H caster staff hitting +4 Spell Skills with more Spell Damage and Cast Speed.",
  },
  {
    id: "breach_ring",
    name: "i79 Breach Ring",
    baseType: "Breach Ring",
    base_ilvl: 79,
    targets: ["T2 flat Life", "T2 Fire Res", "T2 All Ele Res"],
    partial_hit_targets: ["T2 flat Life", "T2 Fire Res"],
    default_base_cost_ex: 35,
    build_tags: ["breach", "life", "resistances", "all-builds"],
    difficulty: "intermediate",
    notes: "50% Breach Catalyst-capable ring targeting Life and high elemental resistances.",
  },
  {
    id: "phys_bow",
    name: "i82 Endgame Phys Bow",
    baseType: "Warmonger Bow",
    base_ilvl: 82,
    targets: ["T1 % phys", "T2 flat phys", "T2 Attack Speed"],
    partial_hit_targets: ["T1 % phys", "T2 Attack Speed"],
    default_base_cost_ex: 30,
    build_tags: ["bow", "phys", "deadeye", "lightning-arrow", "amazon"],
    difficulty: "advanced",
    notes: "High-pDPS Warmonger Bow with T1 % Physical Damage, flat Phys, and Attack Speed.",
  },
  {
    id: "minion_sceptre",
    name: "i81 Minion Sceptre",
    baseType: "Rattling Sceptre",
    base_ilvl: 81,
    targets: ["+3 minion skills", "T2 #% increased Spirit", "T2 Allies in your Presence deal #% increased Damage"],
    partial_hit_targets: ["+3 minion skills", "T2 #% increased Spirit"],
    default_base_cost_ex: 18,
    build_tags: ["minion", "spirit", "infernalist", "lich"],
    difficulty: "intermediate",
    notes: "Triple-prefix minion Sceptre with +3+ Minion Skills, high Spirit, and Ally Damage.",
  },
  {
    id: "es_body_armour",
    name: "i82 ES Body Armour",
    baseType: "Vile Robe",
    base_ilvl: 82,
    targets: ["T2 flat ES", "T2 % ES", "T2 Fire Res", "T2 Cold Res"],
    partial_hit_targets: ["T2 flat ES", "T2 % ES", "T2 Fire Res"],
    default_base_cost_ex: 22,
    build_tags: ["ci", "energy-shield", "invoker", "stormweaver", "witch"],
    difficulty: "intermediate",
    notes: "High-ES Vile Robe with dual T2+ elemental resistances.",
  },
  {
    id: "es_helmet",
    name: "i82 ES Helmet",
    baseType: "Ancestral Tiara",
    base_ilvl: 82,
    targets: ["T2 flat ES", "T2 % ES", "T2 #% increased Rarity of Items found"],
    partial_hit_targets: ["T2 flat ES", "T2 % ES"],
    default_base_cost_ex: 16,
    build_tags: ["ci", "energy-shield", "rarity", "mf", "caster"],
    difficulty: "beginner",
    notes: "Top INT ES helmet base (Ancestral Tiara) with double ES prefixes and Rarity.",
  },
  {
    id: "attack_gloves",
    name: "i80 Attack Gloves",
    baseType: "Sirenscale Gloves",
    base_ilvl: 80,
    targets: ["T2 flat Life", "T2 Attack Speed", "T2 flat cold"],
    partial_hit_targets: ["T2 flat Life", "T2 Attack Speed"],
    default_base_cost_ex: 14,
    build_tags: ["attack", "cold", "monk", "ranger", "huntress"],
    difficulty: "beginner",
    notes: "Attack gloves targeting Life, Attack Speed, and flat Cold damage to Attacks.",
  },
  {
    id: "crit_spell_wand",
    name: "i81 Crit Spell Wand",
    baseType: "Siphoning Wand",
    base_ilvl: 81,
    targets: ["T2 #% more Spell Damage", "T2 Cast Speed", "T2 #% increased Critical Hit Chance for Spells"],
    partial_hit_targets: ["T2 #% more Spell Damage", "T2 Cast Speed"],
    default_base_cost_ex: 18,
    build_tags: ["spell", "crit", "stormweaver", "blood-mage", "oracle"],
    difficulty: "intermediate",
    notes: "Crit caster wand with more Spell Damage, Cast Speed, and Spell Crit Chance.",
  },
  {
    id: "cyclone_sword",
    name: "i82 2H Cyclone Sword",
    baseType: "Ancestral Sword",
    base_ilvl: 82,
    targets: ["T2 % phys", "T2 Attack Speed", "+3 melee skills"],
    partial_hit_targets: ["T2 % phys", "T2 Attack Speed"],
    default_base_cost_ex: 20,
    build_tags: ["melee", "cyclone", "two-hand", "titan", "warrior"],
    difficulty: "intermediate",
    notes: "Two-Hand Sword targeting high % Physical Damage, Attack Speed, and +3+ Melee Skills.",
  },
  {
    id: "ele_damage_ring",
    name: "i82 Elemental Damage Ring",
    baseType: "Prismatic Ring",
    base_ilvl: 82,
    targets: ["T2 flat fire", "T2 flat cold", "T2 All Ele Res"],
    partial_hit_targets: ["T2 flat fire", "T2 All Ele Res"],
    default_base_cost_ex: 20,
    build_tags: ["elemental", "attack", "ring", "deadeye", "amazon"],
    difficulty: "beginner",
    notes: "Elemental attack Prismatic Ring with dual flat elemental prefixes and All Ele Res.",
  },
];

const UNPRICED_RESALE_WARNING =
  "Run with execute: true (live Trade2 comps) or supply resale_overrides to compute net profit/ROI — showing exact break-even resale price instead.";

const SCOUT_DIRECT_PRICE_MAP: ReadonlyArray<{
  pattern: RegExp;
  key: Exclude<keyof ExtendedCraftPrices, "catalystPrices" | "essencePrices" | "fluxPrices" | "alloyPrices">;
}> = [
  { pattern: /^orb of transmutation$/i, key: "transmuteEx" },
  { pattern: /^greater orb of transmutation$/i, key: "greaterTransmuteEx" },
  { pattern: /^perfect orb of transmutation$/i, key: "perfectTransmuteEx" },
  { pattern: /^orb of augmentation$/i, key: "augmentEx" },
  { pattern: /^greater orb of augmentation$/i, key: "greaterAugmentEx" },
  { pattern: /^perfect orb of augmentation$/i, key: "perfectAugmentEx" },
  { pattern: /^regal orb$/i, key: "regalEx" },
  { pattern: /^greater regal orb$/i, key: "greaterRegalEx" },
  { pattern: /^perfect regal orb$/i, key: "perfectRegalEx" },
  { pattern: /^exalted orb$/i, key: "exaltEx" },
  { pattern: /^greater exalted orb$/i, key: "greaterExaltEx" },
  { pattern: /^perfect exalted orb$/i, key: "perfectExaltEx" },
  { pattern: /^orb of alchemy$/i, key: "alchemyEx" },
  { pattern: /^chaos orb$/i, key: "chaosEx" },
  { pattern: /^greater chaos orb$/i, key: "greaterChaosEx" },
  { pattern: /^perfect chaos orb$/i, key: "perfectChaosEx" },
  { pattern: /^orb of annulment$/i, key: "annulEx" },
  { pattern: /^fracturing orb$/i, key: "fracturingOrbEx" },
  { pattern: /^hinekora's lock$/i, key: "hinekoraLockEx" },
  { pattern: /^vaal orb$/i, key: "vaalEx" },
  { pattern: /^artificer's orb$/i, key: "artificerOrbEx" },
  { pattern: /^orb of chance$/i, key: "chanceOrbEx" },
  { pattern: /^omen of chance$/i, key: "omenOfChanceEx" },
  { pattern: /^omen of sanctification$/i, key: "sanctificationEx" },
  { pattern: /^omen of whittling$/i, key: "whittlingEx" },
  { pattern: /^omen of sinistral exaltation$/i, key: "sinistralExaltEx" },
  { pattern: /^omen of dextral exaltation$/i, key: "dextralExaltEx" },
  { pattern: /^omen of greater exaltation$/i, key: "greaterExaltOmenEx" },
  { pattern: /^omen of catalysing exaltation$/i, key: "catalysingEx" },
  { pattern: /^omen of sinistral annulment$/i, key: "sinistralAnnulEx" },
  { pattern: /^omen of dextral annulment$/i, key: "dextralAnnulEx" },
  { pattern: /^omen of sinistral erasure$/i, key: "sinistralErasureEx" },
  { pattern: /^omen of dextral erasure$/i, key: "dextralErasureEx" },
  { pattern: /^omen of light$/i, key: "omenOfLightEx" },
  { pattern: /^omen of abyssal echoes$/i, key: "abyssalEchoesEx" },
  { pattern: /^omen of sinistral necromancy$/i, key: "sinistralNecromancyEx" },
  { pattern: /^omen of dextral necromancy$/i, key: "dextralNecromancyEx" },
  { pattern: /^omen of sinistral crystallisation$/i, key: "sinistralCrystallisationEx" },
  { pattern: /^omen of dextral crystallisation$/i, key: "dextralCrystallisationEx" },
  { pattern: /^omen of the sovereign$/i, key: "sovereignOmenEx" },
  { pattern: /^omen of the liege$/i, key: "liegeOmenEx" },
  { pattern: /^omen of the blackblooded$/i, key: "blackbloodedOmenEx" },
  { pattern: /^omen of putrefaction$/i, key: "putrefactionEx" },
  { pattern: /^preserved collarbone$/i, key: "preservedCollarboneEx" },
  { pattern: /^preserved rib$/i, key: "preservedRibEx" },
  { pattern: /^preserved jawbone$/i, key: "preservedJawboneEx" },
  { pattern: /^ancient collarbone$/i, key: "ancientCollarboneEx" },
  { pattern: /^ancient rib$/i, key: "ancientRibEx" },
  { pattern: /^ancient jawbone$/i, key: "ancientJawboneEx" },
];

function round1(n: number): number {
  return Math.round(n * 10) / 10;
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

function round4(n: number): number {
  return Math.round(n * 10000) / 10000;
}

function median(values: number[]): number | null {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)]!;
}

function stripClassVariant(itemClass: string): string {
  return itemClass.replace(/\s*\([^)]*\)\s*$/, "").trim();
}

function instantiateModLineFromTier(tier: ModTierSpec): string {
  if (tier.ranges?.length) {
    return tier.ranges
      .map((r) => {
        const text = (r.text ?? tier.text).trim();
        const lo = r.min ?? r.max ?? 1;
        const hi = r.max ?? r.min ?? lo;
        const val = Math.round(lo + (hi - lo) * 0.15);
        return text.replace(/#/g, String(val));
      })
      .join("\n");
  }
  return tier.text;
}

function buildSampleItemText(
  archetype: ProfitCraftArchetype,
  pool: ModPoolSpec,
  targets: readonly string[],
): string {
  const usedGroups = new Set<string>();
  const modLines: string[] = [];

  for (const target of targets) {
    const matching = pool.tiers
      .filter((t) => {
        if (t.weight <= 0 || t.ilvl > archetype.base_ilvl) return false;
        if (t.influence && t.influence !== "Base") return false;
        if (usedGroups.has(t.group.toLowerCase())) return false;
        return matchesTargetMod(t, target);
      })
      .sort((a, b) => b.tier - a.tier || a.ilvl - b.ilvl);

    const chosen = matching[0];
    if (chosen) {
      usedGroups.add(chosen.group.toLowerCase());
      modLines.push(instantiateModLineFromTier(chosen));
    }
  }

  return [
    `Item Class: ${stripClassVariant(pool.itemClass)}`,
    "Rarity: Rare",
    "Profit Craft Sample",
    archetype.baseType,
    "--------",
    `Item Level: ${archetype.base_ilvl}`,
    "--------",
    ...modLines,
  ].join("\n");
}

function computePartialHitRate(plan: CraftPlanResultExtended, hasPartialTargets: boolean): number {
  if (!hasPartialTargets || plan.steps.length === 0) return 0;
  const lastStep = plan.steps[plan.steps.length - 1]!;
  const pLast = Math.max(0.01, Math.min(0.99, lastStep.hit_prob));
  const usesRecovery = lastStep.recovery?.onMiss
    ? /annul|whittl|erasure|omen of light/i.test(lastStep.recovery.onMiss) && !/restart/i.test(lastStep.recovery.onMiss)
    : false;
  // Conservative rate of sellable (N-1)-mod near-misses produced per completed jackpot craft
  const raw = (1 - pLast) * (usesRecovery ? 0.35 : 0.85);
  return round4(Math.max(0.05, Math.min(0.75, raw)));
}

function computeExpectedBricksPerHit(plan: CraftPlanResultExtended): number {
  if (plan.steps.length === 0) return 0;
  let survProb = 1;
  for (const st of plan.steps) {
    const usesRecovery = st.recovery?.onMiss
      ? /annul|whittl|erasure|omen of light/i.test(st.recovery.onMiss) && !/restart/i.test(st.recovery.onMiss)
      : false;
    if (!usesRecovery) {
      survProb *= Math.max(0.02, Math.min(1, st.hit_prob));
    }
  }
  return round2(Math.min(20, Math.max(0, (1 - survProb) / survProb)));
}

function findOverride(
  overrides: Record<string, ProfitCraftResaleOverride> | undefined,
  archetype: ProfitCraftArchetype,
): ProfitCraftResaleOverride | undefined {
  if (!overrides) return undefined;
  if (overrides[archetype.id]) return overrides[archetype.id];
  const idLc = archetype.id.toLowerCase();
  const baseLc = archetype.baseType.toLowerCase();
  for (const [key, val] of Object.entries(overrides)) {
    const klc = key.trim().toLowerCase();
    if (klc === idLc || klc === baseLc) return val;
  }
  return undefined;
}

function classifyVerdict(
  netEvDiv: number | null,
  roiPct: number | null,
): ProfitCraftVerdict {
  if (netEvDiv === null || roiPct === null) return "NEEDS_RESALE_PRICE";
  if (roiPct >= 35 && netEvDiv >= 1.0) return "STRONG";
  if (roiPct >= 10 && netEvDiv > 0) return "VIABLE";
  if (netEvDiv >= 0) return "MARGINAL";
  return "NEGATIVE";
}

function normalizeArchetypeFilter(tokens: readonly string[] | undefined): string[] {
  return (tokens ?? []).map((t) => t.trim().toLowerCase()).filter(Boolean);
}

function matchesArchetypeFilter(archetype: ProfitCraftArchetype, filters: readonly string[]): boolean {
  if (filters.length === 0) return true;
  const idLc = archetype.id.toLowerCase();
  const nameLc = archetype.name.toLowerCase();
  const baseLc = archetype.baseType.toLowerCase();
  return filters.some((f) => idLc === f || baseLc === f || nameLc.includes(f) || idLc.includes(f));
}

async function fetchLiveScoutCraftPrices(
  league: string,
  explicitExPerDiv: number | undefined,
  opts: ScanProfitCraftsOptions,
): Promise<{
  prices: Partial<ExtendedCraftPrices> & CraftPricesWithExtras;
  exPerDiv: number;
  sawLive: boolean;
  warnings: string[];
}> {
  const warnings: string[] = [];
  const prices: Partial<ExtendedCraftPrices> & CraftPricesWithExtras = {};
  const essencePrices: Record<string, number> = {};
  const catalystPrices: Record<string, number> = {};
  const fluxPrices: Record<string, number> = {};
  let exPerDiv = Math.max(1, explicitExPerDiv ?? DEFAULT_EX_PER_DIV);
  let sawLive = false;

  const categories = ["currency", "essences", "ritual", "abyss", "breach", "expedition"] as const;
  const settled = await Promise.allSettled(
    categories.map((category) =>
      fetchPoe2ScoutPrices({
        league,
        category,
        fetchImpl: opts.fetchImpl,
        userAgent: opts.userAgent,
      }),
    ),
  );

  const allItems: Poe2ScoutPriceItem[] = [];
  let anySuccess = false;
  let reportedScoutWarning = false;

  for (let i = 0; i < categories.length; i++) {
    const res = settled[i]!;
    if (res.status === "fulfilled") {
      anySuccess = true;
      allItems.push(...res.value.items);
      if (res.value.warning && !reportedScoutWarning) {
        warnings.push(res.value.warning);
        reportedScoutWarning = true;
      }
    }
  }

  if (!anySuccess) {
    warnings.push("Could not reach poe2scout for live currency/essence/omen/bone prices; using offline 1.0.1 fallback estimates.");
    return { prices, exPerDiv, sawLive: false, warnings };
  }

  const greaterEssenceVals: number[] = [];
  const perfectEssenceVals: number[] = [];
  const lesserEssenceVals: number[] = [];
  const normalEssenceVals: number[] = [];

  for (const item of allItems) {
    if (item.priceEx == null || !Number.isFinite(item.priceEx) || item.priceEx <= 0) continue;
    const priceEx = round2(item.priceEx);
    const lower = item.name.trim().toLowerCase();

    if (lower === "divine orb") {
      if (explicitExPerDiv === undefined) {
        exPerDiv = Math.max(1, priceEx);
      }
      prices.divineEx = priceEx;
      sawLive = true;
      continue;
    }

    let matchedDirect = false;
    for (const entry of SCOUT_DIRECT_PRICE_MAP) {
      if (entry.pattern.test(item.name)) {
        (prices as Record<string, number>)[entry.key] = priceEx;
        if (entry.key === "fracturingOrbEx") {
          prices.fractureOrbEx = priceEx;
        }
        sawLive = true;
        matchedDirect = true;
        break;
      }
    }
    if (matchedDirect) continue;

    if (/\bcatalyst\b/i.test(item.name) && !/^refined\s+/i.test(lower)) {
      const catSpec = resolveCatalystSpec(item.name);
      if (catSpec?.isRealCatalyst) {
        catalystPrices[catSpec.id] = priceEx;
        sawLive = true;
        continue;
      }
    }

    if (/\bflux\b/i.test(item.name)) {
      const fluxSpec = findFluxByName(item.name);
      if (fluxSpec) {
        fluxPrices[fluxSpec.id] = priceEx;
        sawLive = true;
        continue;
      }
    }

    if (/\bessence\b/i.test(item.name)) {
      essencePrices[item.name] = priceEx;
      sawLive = true;
      if (/^greater\s+essence\b/i.test(lower)) greaterEssenceVals.push(priceEx);
      else if (/^perfect\s+essence\b/i.test(lower)) perfectEssenceVals.push(priceEx);
      else if (/^lesser\s+essence\b/i.test(lower)) lesserEssenceVals.push(priceEx);
      else if (/^essence\b/i.test(lower)) normalEssenceVals.push(priceEx);
    }
  }

  if (Object.keys(catalystPrices).length > 0) {
    prices.catalystPrices = catalystPrices;
  }
  if (Object.keys(fluxPrices).length > 0) {
    prices.fluxPrices = fluxPrices;
  }
  if (Object.keys(essencePrices).length > 0) {
    prices.essencePrices = essencePrices;
  }
  const medGreater = median(greaterEssenceVals);
  if (medGreater !== null) prices.greaterEssenceEx = round2(medGreater);
  const medPerfect = median(perfectEssenceVals);
  if (medPerfect !== null) prices.perfectEssenceEx = round2(medPerfect);
  const medLesser = median(lesserEssenceVals);
  if (medLesser !== null) prices.lesserEssenceEx = round2(medLesser);
  const medNormal = median(normalEssenceVals);
  if (medNormal !== null) prices.normalEssenceEx = round2(medNormal);

  return { prices, exPerDiv, sawLive, warnings };
}

async function queryLiveCompDiv(
  archetype: ProfitCraftArchetype,
  pool: ModPoolSpec,
  targets: readonly string[],
  league: string,
  exPerDiv: number,
  opts: ScanProfitCraftsOptions,
  signal?: AbortSignal,
): Promise<{ div: number | null; url: string | null; rateLimited: boolean; cloudflareBlocked?: boolean; reason?: string }> {
  const itemText = buildSampleItemText(archetype, pool, targets);
  const tradeOpts: Trade2SearchOptions = {
    ...opts.trade,
    priority: opts.trade?.priority ?? "P3",
    ...(signal ? { signal } : {}),
  };
  let res: Awaited<ReturnType<typeof priceItemWithComps>>;
  try {
    res = await priceItemWithComps({
      item_text: itemText,
      league,
      divine_in_exalted: exPerDiv,
      chaos_per_divine: opts.chaos_per_divine,
      liveComps: true,
      trade: tradeOpts,
    });
  } catch (err) {
    if (err instanceof Trade2RequestError && err.code === "rate_limited") {
      return { div: null, url: null, rateLimited: true, reason: err.message };
    }
    if (err instanceof Trade2RequestError && err.code === "cloudflare_blocked") {
      return { div: null, url: null, rateLimited: false, cloudflareBlocked: true, reason: err.message };
    }
    if (signal?.aborted) {
      return { div: null, url: null, rateLimited: false, reason: "aborted" };
    }
    throw err;
  }

  if (res.pricingMethod === "live_comps" && res.comps.chaos && res.comps.rates?.chaosPerDivine) {
    const medDiv = round2(res.comps.chaos.median / res.comps.rates.chaosPerDivine);
    return {
      div: medDiv > 0 ? medDiv : null,
      url: res.compSearchUrl,
      rateLimited: false,
    };
  }

  const maxWaitMs = tradeOpts.maxWaitMs ?? 7_000;
  const now = (tradeOpts.nowImpl ?? Date.now)();
  const cooldownActive =
    getTrade2RateLimitCooldownMs("trade-search", now) > maxWaitMs ||
    getTrade2RateLimitCooldownMs("trade-fetch", now) > maxWaitMs;
  const cloudflareBlocked =
    res.emptyReason === "cloudflare_blocked" ||
    res.comps.levels.some(
      (l) => l.errorCode === "cloudflare_blocked" || Boolean(l.error && /cloudflare/i.test(l.error)),
    );
  const rateLimited =
    cooldownActive ||
    res.emptyReason === "rate_limited" ||
    res.comps.levels.some(
      (l) => l.errorCode === "rate_limited" || Boolean(l.error && /rate_limited|rate limit|\b429\b/i.test(l.error)),
    );
  return {
    div: null,
    url: null,
    rateLimited,
    ...(cloudflareBlocked ? { cloudflareBlocked: true } : {}),
    reason: res.comps.fallbackReason,
  };
}

/**
 * Scans PoE 2 1.0.0c crafting archetypes using `computeCraftPlan`, optional live `poe2scout` input prices,
 * optional live Trade2 comp resale pricing, and tiered partial-hit recovery math.
 */
export async function scanProfitCrafts(
  params: ScanProfitCraftsParams = {},
  opts: ScanProfitCraftsOptions = {},
): Promise<ScanProfitCraftsResult> {
  const league = params.league?.trim() || DEFAULT_POE2_LEAGUE;
  const execute = params.execute === true;
  const shouldPriceComps = execute && params.price_comps !== false;
  const sims = Math.max(200, Math.min(2000, Math.trunc(params.sims ?? 400)));
  const maxBankrollDiv =
    typeof params.max_bankroll_div === "number" && Number.isFinite(params.max_bankroll_div) && params.max_bankroll_div > 0
      ? params.max_bankroll_div
      : undefined;

  const warnings: string[] = [];
  const timer = createPhaseTimer();
  let exPerDiv = Math.max(1, params.ex_per_div ?? DEFAULT_EX_PER_DIV);
  let baseCraftPrices: Partial<ExtendedCraftPrices> & CraftPricesWithExtras = {};
  let priceSource: ScanProfitCraftsResult["price_source"] =
    params.currency_prices_override && Object.keys(params.currency_prices_override).length > 0
      ? "override"
      : "offline_fallback";

  if (execute) {
    const scout = await fetchLiveScoutCraftPrices(league, params.ex_per_div, opts);
    baseCraftPrices = scout.prices;
    exPerDiv = scout.exPerDiv;
    warnings.push(...scout.warnings);
    if (scout.sawLive) {
      priceSource = "live";
    }
  }

  if (params.currency_prices_override) {
    baseCraftPrices = {
      ...baseCraftPrices,
      ...(params.currency_prices_override as Record<string, number>),
    };
  }

  const filters = normalizeArchetypeFilter(params.archetypes);
  timer.lap("price_fetch_ms");
  const selectedArchetypes = PROFIT_CRAFT_ARCHETYPES_1_0.filter((a) => matchesArchetypeFilter(a, filters));

  interface PendingOpportunity {
    archetype: (typeof selectedArchetypes)[number];
    pool: ModPoolSpec;
    override: ProfitCraftResaleOverride | undefined;
    baseCostEx: number;
    plan: CraftPlanResultExtended;
    reachable: boolean;
    itemWarnings: string[];
    craftEvEx: number;
    craftEvDiv: number;
    p50Ex: number;
    p50Div: number;
    p80Ex: number;
    p80Div: number;
    p90Div: number;
    exceedsP90: boolean;
    partialHitRate: number;
    expectedBricks: number;
    jackpotResaleDiv: number | null;
    partialResaleDiv: number | null;
    resaleSource: ResalePriceSource;
    jackpotCompUrl: string | null;
    partialCompUrl: string | null;
    needsComp: boolean;
  }

  const pending: PendingOpportunity[] = [];
  let filteredOut = 0;
  let anyUnpriced = false;

  // Phase 1 (sync CPU): solve every selected archetype's craft plan.
  for (const archetype of selectedArchetypes) {
    const pool = resolveBundledModPool(archetype.baseType, params.dataPath);
    if (!pool) {
      warnings.push(`Could not resolve mod pool for base "${archetype.baseType}" (${archetype.id}).`);
      continue;
    }

    const override = findOverride(params.resale_overrides, archetype);
    const baseCostEx =
      override?.base_ex !== undefined && Number.isFinite(override.base_ex) && override.base_ex >= 0
        ? override.base_ex
        : archetype.default_base_cost_ex;

    const planInput: CraftPlanExtendedInput = {
      pool,
      ilvl: archetype.base_ilvl,
      targets: archetype.targets,
      baseName: archetype.baseType,
      prices: {
        ...baseCraftPrices,
        baseEx: baseCostEx,
      },
      includeEssences: true,
      sims,
      seed: 42,
    };

    const plan = computeCraftPlan(planInput);
    const reachable = plan.reachable !== false && Number.isFinite(plan.expected_cost_exalted) && plan.expected_cost_exalted > 0;
    const itemWarnings: string[] = [];

    if (!reachable) {
      const reason =
        plan.unreachable_targets?.map((u) => `${u.target}: ${u.reason}`).join("; ") ||
        "Target combination is unreachable in the current mod pool.";
      itemWarnings.push(`Unreachable craft (${archetype.id}): ${reason}`);
    }

    const craftEvEx = reachable ? round1(plan.expected_cost_exalted) : 0;
    const craftEvDiv = round2(craftEvEx / exPerDiv);
    const p50Ex = reachable ? round1(plan.p50_exalted) : 0;
    const p50Div = round2(p50Ex / exPerDiv);
    const p80Ex = reachable ? round1(plan.p80_exalted) : 0;
    const p80Div = round2(p80Ex / exPerDiv);
    const p90Ex = reachable
      ? round1(plan.p95_exalted && plan.p95_exalted > 0 ? plan.p95_exalted : plan.p80_exalted * 1.15)
      : 0;
    const p90Div = round2(p90Ex / exPerDiv);

    if (maxBankrollDiv !== undefined && p50Div > maxBankrollDiv) {
      filteredOut++;
      continue;
    }

    const exceedsP90 = maxBankrollDiv !== undefined && p90Div > maxBankrollDiv;
    if (exceedsP90) {
      itemWarnings.push(
        `p90 bankroll (${p90Div} div) exceeds max_bankroll_div (${maxBankrollDiv} div) — high variance craft.`,
      );
    }

    const partialHitRate = reachable ? computePartialHitRate(plan, archetype.partial_hit_targets.length > 0) : 0;
    const expectedBricks = reachable ? computeExpectedBricksPerHit(plan) : 0;

    let jackpotResaleDiv: number | null = null;
    let partialResaleDiv: number | null = null;
    let resaleSource: ResalePriceSource = "unpriced";
    let jackpotCompUrl: string | null = null;
    let partialCompUrl: string | null = null;
    let needsComp = false;

    if (override && Number.isFinite(override.jackpot_div) && override.jackpot_div >= 0) {
      jackpotResaleDiv = round2(override.jackpot_div);
      partialResaleDiv =
        override.partial_div !== undefined && Number.isFinite(override.partial_div) && override.partial_div >= 0
          ? round2(override.partial_div)
          : null;
      resaleSource = "override";
    } else if (shouldPriceComps && reachable) {
      needsComp = true;
    }

    pending.push({
      archetype,
      pool,
      override,
      baseCostEx,
      plan,
      reachable,
      itemWarnings,
      craftEvEx,
      craftEvDiv,
      p50Ex,
      p50Div,
      p80Ex,
      p80Div,
      p90Div,
      exceedsP90,
      partialHitRate,
      expectedBricks,
      jackpotResaleDiv,
      partialResaleDiv,
      resaleSource,
      jackpotCompUrl,
      partialCompUrl,
      needsComp,
    });
  }
  timer.lap("solver_ms");

  // Phase 2 (I/O): price resale comps serially (POOL_SIZE = 1) for P3 background scans while
  // respecting the shared Trade2 rate limiter and aborting remaining work immediately on 429 / Cloudflare block.
  let tradeRateLimited = false;
  if (shouldPriceComps) {
    const jobs = pending.filter((p) => p.needsComp);
    const POOL_SIZE = jobs.length > 0 ? 1 : 0;
    const maxWaitMs = opts.trade?.maxWaitMs ?? 7_000;
    const nowImpl = opts.trade?.nowImpl ?? Date.now;
    const batchController = new AbortController();
    const callerSignal = opts.trade?.signal;
    const onCallerAbort = () => batchController.abort(callerSignal?.reason);
    if (callerSignal) {
      if (callerSignal.aborted) {
        batchController.abort(callerSignal.reason);
      } else {
        callerSignal.addEventListener("abort", onCallerAbort, { once: true });
      }
    }
    const isCooldownBlocking = (): boolean => {
      const now = nowImpl();
      return (
        getTrade2RateLimitCooldownMs("trade-search", now) > maxWaitMs ||
        getTrade2RateLimitCooldownMs("trade-fetch", now) > maxWaitMs
      );
    };

    let cursor = 0;
    let stop = batchController.signal.aborted;
    const worker = async (): Promise<void> => {
      while (!stop) {
        if (batchController.signal.aborted) {
          stop = true;
          return;
        }
        const idx = cursor;
        cursor += 1;
        if (idx >= jobs.length) return;
        const job = jobs[idx]!;
        if (stop || batchController.signal.aborted) return;

        if (isCooldownBlocking()) {
          stop = true;
          tradeRateLimited = true;
          batchController.abort();
          job.itemWarnings.push("Trade2 comp search skipped due to active rate-limit cooldown; remaining archetypes left unpriced.");
          return;
        }

        const jackpotComp = await queryLiveCompDiv(
          job.archetype,
          job.pool,
          job.archetype.targets,
          league,
          exPerDiv,
          opts,
          batchController.signal,
        );
        if (jackpotComp.rateLimited || jackpotComp.cloudflareBlocked) {
          stop = true;
          if (jackpotComp.rateLimited) tradeRateLimited = true;
          batchController.abort();
          job.itemWarnings.push(
            jackpotComp.cloudflareBlocked
              ? "Trade2 comp search blocked by Cloudflare; remaining archetypes left unpriced."
              : "Trade2 comp search hit rate limit; remaining archetypes left unpriced.",
          );
          continue;
        }
        if (stop || batchController.signal.aborted) continue;

        if (jackpotComp.div !== null) {
          job.jackpotResaleDiv = jackpotComp.div;
          job.jackpotCompUrl = jackpotComp.url;
          job.resaleSource = "live_trade2_comps";

          if (job.archetype.partial_hit_targets.length > 0) {
            if (stop || batchController.signal.aborted || isCooldownBlocking()) {
              stop = true;
              tradeRateLimited = tradeRateLimited || isCooldownBlocking();
              batchController.abort();
              continue;
            }
            const partialComp = await queryLiveCompDiv(
              job.archetype,
              job.pool,
              job.archetype.partial_hit_targets,
              league,
              exPerDiv,
              opts,
              batchController.signal,
            );
            if (partialComp.rateLimited || partialComp.cloudflareBlocked) {
              stop = true;
              if (partialComp.rateLimited) tradeRateLimited = true;
              batchController.abort();
            } else if (partialComp.div !== null) {
              job.partialResaleDiv = partialComp.div;
              job.partialCompUrl = partialComp.url;
            }
          }
        } else if (jackpotComp.reason) {
          job.itemWarnings.push(`Live Trade2 comps unavailable (${jackpotComp.reason}).`);
        }
      }
    };
    try {
      await Promise.all(Array.from({ length: POOL_SIZE }, () => worker()));
    } finally {
      if (callerSignal) callerSignal.removeEventListener("abort", onCallerAbort);
    }
    tradeRateLimited = tradeRateLimited || stop;
  }
  timer.lap("comps_ms");

  // Phase 3 (cheap): derive EV/ROI/verdict and assemble opportunities in original order.
  const opportunities: ProfitCraftOpportunity[] = [];
  for (const p of pending) {
    const {
      archetype,
      pool,
      override,
      baseCostEx,
      plan,
      reachable,
      itemWarnings,
      craftEvEx,
      craftEvDiv,
      p50Ex,
      p50Div,
      p80Ex,
      p80Div,
      p90Div,
      exceedsP90,
      partialHitRate,
      expectedBricks,
      jackpotResaleDiv,
      partialResaleDiv,
      resaleSource,
      jackpotCompUrl,
      partialCompUrl,
    } = p;

    if (resaleSource === "unpriced") {
      anyUnpriced = true;
      itemWarnings.push(UNPRICED_RESALE_WARNING);
    }

    const partialRecoveryDiv =
      partialResaleDiv !== null && partialHitRate > 0 ? round2(partialHitRate * partialResaleDiv) : 0;
    const brickRecoveryDiv =
      override?.brick_ex !== undefined && Number.isFinite(override.brick_ex) && override.brick_ex > 0
        ? round2((expectedBricks * override.brick_ex) / exPerDiv)
        : 0;

    const breakEvenResaleDiv = Math.max(0, round2(craftEvDiv - partialRecoveryDiv - brickRecoveryDiv));

    const totalRevenueDiv =
      jackpotResaleDiv !== null ? round2(jackpotResaleDiv + partialRecoveryDiv + brickRecoveryDiv) : null;
    const netEvDiv = totalRevenueDiv !== null ? round2(totalRevenueDiv - craftEvDiv) : null;
    const roiPct = netEvDiv !== null && craftEvDiv > 0 ? round1((netEvDiv / craftEvDiv) * 100) : null;
    const verdict = classifyVerdict(netEvDiv, roiPct);

    const tradeBaseUrl = buildTrade2SearchUrl({
      league,
      base_type: archetype.baseType,
      rarity: "normal",
      min_ilvl: archetype.base_ilvl,
      corrupted: false,
      non_mirrored: true,
      sort: "price_asc",
    }).url;

    opportunities.push({
      id: archetype.id,
      name: archetype.name,
      base_type: archetype.baseType,
      item_class: pool.itemClass,
      ilvl: archetype.base_ilvl,
      targets: [...archetype.targets],
      partial_hit_targets: [...archetype.partial_hit_targets],
      build_tags: [...archetype.build_tags],
      difficulty: archetype.difficulty,
      reachable,
      solver: plan.solver ?? "ssp_mdp",
      mechanics_used: [...(plan.mechanics_used ?? [])],
      recommended_strategy: plan.recommended_strategy,
      steps: plan.steps,
      trade_base_url: tradeBaseUrl,
      base_cost_ex: round2(baseCostEx ?? DEFAULT_CRAFT_PRICES.baseEx),
      craft_ev_ex: craftEvEx,
      craft_ev_div: craftEvDiv,
      p50_bankroll_ex: p50Ex,
      p50_bankroll_div: p50Div,
      p80_bankroll_ex: p80Ex,
      p80_bankroll_div: p80Div,
      p90_bankroll_div: p90Div,
      exceeds_p90_bankroll: exceedsP90,
      jackpot_resale_div: jackpotResaleDiv,
      partial_resale_div: partialResaleDiv,
      partial_hit_rate: partialHitRate,
      partial_recovery_div: partialRecoveryDiv,
      brick_recovery_div: brickRecoveryDiv,
      total_expected_revenue_div: totalRevenueDiv,
      net_ev_div: netEvDiv,
      roi_pct: roiPct,
      break_even_resale_div: breakEvenResaleDiv,
      resale_price_source: resaleSource,
      jackpot_comp_url: jackpotCompUrl,
      partial_comp_url: partialCompUrl,
      verdict,
      warnings: itemWarnings,
    });
  }
  if (anyUnpriced) {
    warnings.push(UNPRICED_RESALE_WARNING);
  }
  if (tradeRateLimited) {
    warnings.push("Trade2 comp rate limit encountered; some archetypes were left unpriced.");
  }
  if (priceSource === "live") {
    const missingLive = new Set<string>();
    const liveCats = baseCraftPrices.catalystPrices ?? {};
    const liveFlux = baseCraftPrices.fluxPrices ?? {};
    const liveEss = baseCraftPrices.essencePrices ?? {};
    const hasPriceKey = (k: string): boolean => {
      const v = (baseCraftPrices as Record<string, unknown>)[k];
      return typeof v === "number" && Number.isFinite(v) && v > 0;
    };
    const referencedLabelChecks: ReadonlyArray<{ re: RegExp; keys: readonly string[]; label: string }> = [
      { re: /\bgreater\s+exalted\s+orb\b/i, keys: ["greaterExaltEx"], label: "Greater Exalted Orb" },
      { re: /\bperfect\s+exalted\s+orb\b/i, keys: ["perfectExaltEx"], label: "Perfect Exalted Orb" },
      { re: /\bexalted\s+orb\b/i, keys: ["exaltEx"], label: "Exalted Orb" },
      { re: /\bperfect\s+chaos\s+orb\b/i, keys: ["perfectChaosEx"], label: "Perfect Chaos Orb" },
      { re: /\bgreater\s+chaos\s+orb\b/i, keys: ["greaterChaosEx"], label: "Greater Chaos Orb" },
      { re: /\bchaos\s+orb\b/i, keys: ["chaosEx"], label: "Chaos Orb" },
      { re: /\borb\s+of\s+alchemy\b/i, keys: ["alchemyEx"], label: "Orb of Alchemy" },
      { re: /\borb\s+of\s+annulment\b/i, keys: ["annulEx"], label: "Orb of Annulment" },
      { re: /\bfracturing\s+orb\b/i, keys: ["fracturingOrbEx", "fractureOrbEx"], label: "Fracturing Orb" },
      { re: /\bomen\s+of\s+whittling\b/i, keys: ["whittlingEx"], label: "Omen of Whittling" },
      { re: /\bomen\s+of\s+sinistral\s+exaltation\b/i, keys: ["sinistralExaltEx"], label: "Omen of Sinistral Exaltation" },
      { re: /\bomen\s+of\s+dextral\s+exaltation\b/i, keys: ["dextralExaltEx"], label: "Omen of Dextral Exaltation" },
      { re: /\bomen\s+of\s+greater\s+exaltation\b/i, keys: ["greaterExaltOmenEx"], label: "Omen of Greater Exaltation" },
      { re: /\bomen\s+of\s+catalysing\s+exaltation\b/i, keys: ["catalysingEx"], label: "Omen of Catalysing Exaltation" },
      { re: /\bomen\s+of\s+sinistral\s+annulment\b/i, keys: ["sinistralAnnulEx"], label: "Omen of Sinistral Annulment" },
      { re: /\bomen\s+of\s+dextral\s+annulment\b/i, keys: ["dextralAnnulEx"], label: "Omen of Dextral Annulment" },
      { re: /\bomen\s+of\s+sinistral\s+erasure\b/i, keys: ["sinistralErasureEx"], label: "Omen of Sinistral Erasure" },
      { re: /\bomen\s+of\s+dextral\s+erasure\b/i, keys: ["dextralErasureEx"], label: "Omen of Dextral Erasure" },
      { re: /\bomen\s+of\s+light\b/i, keys: ["omenOfLightEx"], label: "Omen of Light" },
      { re: /\bomen\s+of\s+abyssal\s+echoes\b/i, keys: ["abyssalEchoesEx"], label: "Omen of Abyssal Echoes" },
      { re: /\bomen\s+of\s+sinistral\s+necromancy\b/i, keys: ["sinistralNecromancyEx"], label: "Omen of Sinistral Necromancy" },
      { re: /\bomen\s+of\s+dextral\s+necromancy\b/i, keys: ["dextralNecromancyEx"], label: "Omen of Dextral Necromancy" },
      { re: /\bomen\s+of\s+the\s+sovereign\b/i, keys: ["sovereignOmenEx", "sovereignEx"], label: "Omen of the Sovereign" },
      { re: /\bomen\s+of\s+the\s+liege\b/i, keys: ["liegeOmenEx", "liegeEx"], label: "Omen of the Liege" },
      { re: /\bomen\s+of\s+the\s+blackblooded\b/i, keys: ["blackbloodedOmenEx", "blackbloodedEx"], label: "Omen of the Blackblooded" },
      { re: /\bpreserved\s+collarbone\b/i, keys: ["preservedCollarboneEx"], label: "Preserved Collarbone" },
      { re: /\bpreserved\s+rib\b/i, keys: ["preservedRibEx"], label: "Preserved Rib" },
      { re: /\bpreserved\s+jawbone\b/i, keys: ["preservedJawboneEx"], label: "Preserved Jawbone" },
      { re: /\bancient\s+collarbone\b/i, keys: ["ancientCollarboneEx"], label: "Ancient Collarbone" },
      { re: /\bancient\s+rib\b/i, keys: ["ancientRibEx"], label: "Ancient Rib" },
      { re: /\bancient\s+jawbone\b/i, keys: ["ancientJawboneEx"], label: "Ancient Jawbone" },
    ];
    for (const opp of opportunities) {
      for (const step of opp.steps) {
        const action = step.action;
        for (const check of referencedLabelChecks) {
          if (check.re.test(action) && !check.keys.some(hasPriceKey)) {
            missingLive.add(check.label);
          }
        }
        const catMatches = action.match(/(?:Refined\s+)?(?:Uul-Netol's|Xoph's|Tul's|Esh's|Chayula's|Flesh|Neural|Carapace|Reaver|Sibilant|Skittering|Adaptive)\s+Catalyst/gi);
        if (catMatches) {
          for (const cm of catMatches) {
            const spec = resolveCatalystSpec(cm);
            if (spec?.isRealCatalyst && !(spec.id in liveCats)) {
              missingLive.add(spec.name);
            }
          }
        }
        const fluxMatches = action.match(/(?:Blazing|Chilling|Crackling|Void|Perfect)\s+Flux/gi);
        if (fluxMatches) {
          for (const fm of fluxMatches) {
            const spec = findFluxByName(fm);
            if (spec && !(spec.id in liveFlux)) {
              missingLive.add(spec.name);
            }
          }
        }
        const essMatches = action.match(/\b(?:(?:Lesser|Greater|Perfect)\s+)?Essence\s+of\s+(?:the\s+)?[A-Z][a-z]+(?:\s+[A-Z][a-z]+)?/g);
        if (essMatches) {
          for (const em of essMatches) {
            const trimmed = em.trim();
            if (!(trimmed in liveEss) && !hasPriceKey("greaterEssenceEx") && !hasPriceKey("perfectEssenceEx")) {
              missingLive.add(trimmed);
            }
          }
        }
      }
    }
    if (missingLive.size > 0) {
      const list = [...missingLive].sort();
      const preview = list.slice(0, 8).join(", ");
      const more = list.length > 8 ? ` (+${list.length - 8} more)` : "";
      warnings.push(`Some live prices were unavailable and fell back to defaults: ${preview}${more}.`);
    }
  }

  opportunities.sort((a, b) => {
    const aPriced = a.roi_pct !== null;
    const bPriced = b.roi_pct !== null;
    if (aPriced !== bPriced) return aPriced ? -1 : 1;
    if (aPriced && bPriced) {
      const roiDiff = (b.roi_pct ?? 0) - (a.roi_pct ?? 0);
      if (roiDiff !== 0) return roiDiff;
      return (b.net_ev_div ?? 0) - (a.net_ev_div ?? 0);
    }
    const beDiff = a.break_even_resale_div - b.break_even_resale_div;
    if (beDiff !== 0) return beDiff;
    return a.craft_ev_div - b.craft_ev_div;
  });

  const limited =
    typeof params.limit === "number" && Number.isFinite(params.limit) && params.limit > 0
      ? opportunities.slice(0, Math.trunc(params.limit))
      : opportunities;

  return {
    patch: "1.0.1",
    league,
    ex_per_div: exPerDiv,
    price_source: priceSource,
    executed: execute,
    archetypes_evaluated: opportunities.length,
    archetypes_filtered_out: filteredOut,
    opportunities: limited,
    warnings,
    debug: timer.finish(),
  };
}
