import type { AffixSide, CraftPlanInput, CraftPlanResult, CraftPlanStep, ForgemarkConfig, ModPoolSpec } from "../types.js";
import { STRUCTURAL_CRAFTING_RUNES, inferRequiredRuneInfluencesForTargets } from "./craftingRunes.js";
import { guardPlan } from "./guard.js";
import { findMatchingBloodvials, matchBloodforgedKnownMod } from "../data/conquerors-1.0.js";
import { findMatchingEssences, type MatchedEssenceResult } from "../data/essences-1.0.js";
import { evaluateAlloysForTarget, type AlloyPriceInput } from "./alloys.js";
import {
  computeAuxiliaryFinisherSteps,
  computeChanceOrbEv,
  type AuxiliaryFinisherResult,
  type ChanceOrbEvResult,
} from "./chance.js";
import {
  computeDivineRollEv,
  computeHinekoraLockEv,
  computeSanctificationSummary,
  computeVaalCorruptionSummary,
  type DivineModTarget,
  type DivineRollEvResult,
  type HinekoraLockEvResult,
  type SanctificationSummary,
  type VaalCorruptionSummary,
} from "./finishers.js";
import {
  ABYSSAL_LINEAGE_OMEN_SPECS,
  computeCraftOdds,
  EXCLUSIVE_MOD_FAMILIES,
  findBestCatalystForTarget,
  isAbyssalLineageOmenEligibleClass,
  resolveInfiniteEssenceHitProb,
  resolveLeverMinLevel,
  resolveTierAbyssalLineage,
  type AbyssalLineageOmenSpec,
} from "./odds.js";
import { describeRestart3To1Recovery, effectiveBailoutCostEx } from "./recovery.js";
import { DEFAULT_FLUX_PRICES_EX } from "./flux.js";
import {
  CRAFT_PRICE_METADATA,
  computeAldurStrategyNotes,
  getBoneName,
  getBonePriceEx,
  getCatalystUnitPriceEx,
  getCraftingRunePriceEx,
  getEssencePriceEx,
  mergeCraftPrices,
  resolveCatalystQualityForPlan,
  resolveFracturedMods,
  resolvePlannerRuneInfluences,
  shouldAutoEnableSerleTriumph,
  solveCraftSspMdp,
  type CraftPrices,
  type CraftPricesWithExtras,
  type FracturedModResolution,
  type SspFracturingComparison,
  type SspMdpResult,
  type SspOpeningComparison,
  type SspRestartRecoverySummary,
} from "./ssp.js";

export type { CraftPlanInput, CraftPrices, CraftPricesWithExtras, ForgemarkConfig };

export interface CraftPlanFinisherConfig {
  /** Optional Divine Orb roll targets (`min`, `max`, `targetMin`) for post-craft roll EV. */
  divineTargets?: DivineModTarget[];
  /** Use Omen of the Blessed + Divine Orb (implicits only). */
  useOmenOfTheBlessed?: boolean;
  /** Optional item value override in ex for finisher analysis (defaults to optimal craft EV). */
  itemValueEx?: number;
  /** Optional Hinekora's Lock peek analysis config. */
  lockConfig?: {
    successProb: number;
    hitValueEx: number;
    failLossEx: number;
    actionCostEx?: number;
    resetCostEx?: number;
  };
  /** Optional socket/quality/Liquid Emotion auxiliary finisher settings. */
  currentSockets?: number;
  maxSockets?: number;
  currentQuality?: number;
  targetQuality?: number;
  liquidEmotionName?: string;
  liquidEmotionEx?: number;
  /** Optional Orb of Chance unique evaluation parameters. */
  chanceUniqueConfig?: {
    uniqueName: string;
    hitProb: number;
    uniqueMarketEx?: number;
  };
}

export interface CraftPlanFinisherSummary {
  auxiliary: AuxiliaryFinisherResult;
  divine?: DivineRollEvResult;
  hinekora_lock?: HinekoraLockEvResult;
  vaal: VaalCorruptionSummary;
  sanctification: SanctificationSummary;
  chance_orb?: ChanceOrbEvResult;
  notes: string[];
}

export interface CraftPlanExtendedInput extends CraftPlanInput {
  /** Optional 1..4 pre-existing fractured modifier lines on the starting base. */
  fracturedMods?: string[];
  /** Snake-case alias accepted from MCP callers. */
  fractured_mods?: string[];
  /** Optional catalyst quality (0..50; Breach Ring defaults to 50 when Catalysing Exaltation is active). */
  quality?: number;
  /** Optional base item name (e.g. "Breach Ring") used for base-specific caps such as 50% quality. */
  baseName?: string;
  /** Optional endgame finisher configuration (`Divine Orb`, `Hinekora's Lock`, `Vaal Orb`, `Omen of Sanctification`, `Artificer's Orb`, `Liquid Emotions`). */
  finisherConfig?: CraftPlanFinisherConfig;
  /** Optional Runeforged rune influences (e.g. ["Chronomancy"]) to activate on top of Base tiers. */
  activeInfluences?: readonly string[];
  /** Snake-case alias accepted from MCP callers. */
  active_influences?: readonly string[];
}

export interface CraftPlanStepRejectedAlt {
  action: string;
  cost_exalted: number;
  hit_prob: number;
  expected_remaining_ex: number;
  reason: string;
}

export interface CraftPlanStepExtended extends CraftPlanStep {
  is_union_step?: boolean;
  primary_target_hit_prob?: number;
  per_target_hit_probs?: Record<string, number>;
  matching_weight?: number;
  total_pool_weight?: number;
  price_breakdown?: Record<string, number>;
  rejected_alternatives?: CraftPlanStepRejectedAlt[];
  expected_attempts?: number;
  expected_step_cost_ex?: number;
  target?: string;
}

export interface CraftPlanAlternative {
  label: "optimal" | "budget" | "deterministic";
  summary: string;
  expected_cost_exalted: number | null;
  max_step_cost_ex?: number;
  note?: string;
  steps: CraftPlanStepExtended[];
}

export interface CraftPlanSlotCapacity {
  max_prefixes: number;
  max_suffixes: number;
  max_affixes: number;
  max_crafted_mods: number;
  pre_locked_prefixes: number;
  pre_locked_suffixes: number;
  remaining_open_prefixes: number;
  remaining_open_suffixes: number;
  available_crafted_mod_slots: number;
}

export interface BuyVsCraftVerdict {
  verdict: "buy_instead_of_craft" | "craft" | "borderline" | "unpriced";
  recommendation: "buy" | "craft" | "borderline" | "unpriced";
  shouldBuy: boolean;
  craft_ev_exalted: number | null;
  buy_exalted: number | null;
  savings_exalted: number | null;
  cost_ratio: number | null;
  note: string;
}

export interface CraftPlanResultExtended extends CraftPlanResult {
  reachable?: boolean;
  unreachable_targets?: Array<{ target: string; reason: string }>;
  starting_rarity?: "normal" | "magic" | "rare";
  fractured_mods_applied?: Array<{ line: string; side: AffixSide; group: string; satisfiedTargets: string[] }>;
  slot_capacity?: CraftPlanSlotCapacity;
  catalyst_quality?: number;
  alternatives?: CraftPlanAlternative[];
  opening_comparison?: SspOpeningComparison;
  fracturing_comparison?: SspFracturingComparison;
  restart_recovery?: SspRestartRecoverySummary;
  finisher_summary?: CraftPlanFinisherSummary;
  validation?: { verdict: string; blocked: number; unrecognized: number; reasons?: string[] };
  /** Clear buy-vs-craft recommendation when a market buy price (`buy_exalted`) is supplied. */
  recommendation?: "buy" | "craft" | "borderline" | "unpriced";
  /** True when buying finished on Trade2 is cheaper than crafting (or the target is unreachable). */
  shouldBuy?: boolean;
  /** Structured buy-vs-craft verdict comparing expected crafting EV against the supplied market buy price. */
  buy_instead_of_craft?: BuyVsCraftVerdict;
  /** True when the SSP solver hit its 1,500 ms CPU time budget and truncated state expansion. */
  solver_budget_hit?: boolean;
  /** Provisional placeholder price inputs still at default values because the caller did not override them. */
  prices_unverified?: Array<{ key: string; value_ex: number; note: string }>;
  /** Machine-readable flags for assumptions that are not verified live data (provisional prices, unconfirmed Forgemark lock odds). */
  unverified?: string[];
  /** Active Runeforged rune influences (Base + listed influences). */
  active_influences?: string[];
  /** Required socket-bound crafting-modifying runes included in setup cost and steps. */
  required_crafting_runes?: Array<{
    runeName: string;
    reason: string;
    costExalted: number;
    socketBound: boolean;
    limit: 1 | null;
  }>;
  /** Aldur element-transform strategy notes for single-element Weapon/Caster crafts. */
  aldur_strategy_notes?: string[];
}

function maxStepCostEx(steps: readonly CraftPlanStepExtended[]): number {
  if (!steps.length) return 0;
  return Math.round(Math.max(0, ...steps.map((s) => s.cost_exalted)) * 10) / 10;
}

function applyNormalToRareSetupPrefix(
  action: string,
  totalStepsAfterSetup: number,
  hasDesecrateFinisher: boolean,
  budgetOnly?: boolean,
  maxTotalMods = 6,
): { action: string; setupNote: string | null } {
  if (/^(?:Orb of Transmutation|Orb of Alchemy)\b/i.test(action)) {
    return { action, setupNote: null };
  }
  const maxAlchSteps = maxTotalMods - 4;
  const maxAugRegalSteps = maxTotalMods - 3;
  const maxTransmuteRegalSteps = maxTotalMods - 2;
  if (maxAlchSteps >= 1 && totalStepsAfterSetup <= maxAlchSteps && !budgetOnly) {
    return {
      action: `Orb of Alchemy -> ${action}`,
      setupNote: "Orb of Alchemy upgrades Normal -> Rare before rolling",
    };
  }
  if (budgetOnly && maxAugRegalSteps >= 1 && totalStepsAfterSetup <= maxAugRegalSteps) {
    return {
      action: `Orb of Transmutation -> Orb of Augmentation -> Regal Orb -> ${action}`,
      setupNote: "Orb of Transmutation -> Orb of Augmentation -> Regal Orb upgrades Normal -> Magic -> Rare before rolling",
    };
  }
  // totalStepsAfterSetup counts every mod-adding step (including the Desecrate finisher when present);
  // the setup leaves 1 modifier, so 1 + totalStepsAfterSetup must fit within maxTotalMods.
  if (totalStepsAfterSetup <= maxTransmuteRegalSteps) {
    return {
      action: `Orb of Transmutation -> Regal Orb -> ${action}`,
      setupNote: "Orb of Transmutation -> Regal Orb upgrades Normal -> Magic -> Rare before rolling",
    };
  }
  if (totalStepsAfterSetup <= maxTotalMods - 1) {
    return {
      action: `Orb of Transmutation -> Regal Orb -> Orb of Annulment -> ${action}`,
      setupNote: "Orb of Transmutation -> Regal Orb -> Orb of Annulment prepares a Rare base with open affix capacity before rolling",
    };
  }
  return {
    action: `Orb of Transmutation -> Regal Orb -> Orb of Annulment -> Orb of Annulment -> ${action}`,
    setupNote: "Orb of Transmutation -> Regal Orb -> 2x Orb of Annulment clears setup affixes so all slots are open for target rolling",
  };
}

/** Fast deterministic PRNG (Mulberry32) so Monte Carlo quantiles are reproducible. */
function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function quantile(sorted: number[], q: number): number {
  if (!sorted.length) return 0;
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.floor(q * (sorted.length - 1))));
  return Math.round(sorted[idx]! * 10) / 10;
}

function diagnoseUnreachableTarget(input: {
  pool: ModPoolSpec;
  ilvl: number;
  target: string;
  blockedGroups: string[];
  isFracturedStart: boolean;
  includeEssences: boolean | undefined;
  availP: number;
  availS: number;
}): string {
  const { pool, ilvl, target, blockedGroups, isFracturedStart, includeEssences, availP, availS } = input;

  if (availP <= 0 && availS <= 0) {
    return "No open affix slots remain after pre-locked fractured modifiers.";
  }

  // Check if blocked specifically by a fractured mod group or filled side
  if (blockedGroups.length > 0 || availP < (pool.maxPrefixes ?? 3) || availS < (pool.maxSuffixes ?? 3)) {
    const unrestricted = computeCraftOdds({
      pool,
      ilvl,
      target,
      lever: "exalt",
      skipWarnings: true,
    });
    if (unrestricted.hitProbability > 0) {
      const hasOpenSide = unrestricted.matchedTiers.some(
        (t) => (t.side === "prefix" && availP > 0) || (t.side === "suffix" && availS > 0),
      );
      if (!hasOpenSide) {
        return `No open ${unrestricted.matchedTiers[0]?.side ?? "affix"} slots remain (${availP}P/${availS}S open after fractured modifiers).`;
      }
      return "Mod group is already occupied by a pre-locked fractured modifier that does not satisfy this target.";
    }
  }

  const baseOdds = computeCraftOdds({ pool, ilvl, target, lever: "exalt" });

  // Check if a higher ilvl unlocks the target
  const highIlvlOdds = computeCraftOdds({ pool, ilvl: 100, target, lever: "exalt", skipWarnings: true });
  if (highIlvlOdds.hitProbability > 0 && highIlvlOdds.matchedTiers.length > 0) {
    const minReqIlvl = Math.min(...highIlvlOdds.matchedTiers.map((t) => t.ilvl));
    return `Requires ilvl ${minReqIlvl}+ (item is ilvl ${ilvl}).`;
  }

  // Check Desecrated-only pool
  const desecrateOdds = computeCraftOdds({ pool, ilvl, target, lever: "desecrate", skipWarnings: true });
  if (desecrateOdds.hitProbability > 0) {
    return "Desecrated-only modifier (requires Well of Souls / Preserved or Ancient Bone; cannot roll with standard Exalted/Chaos orbs).";
  }

  // Check Essence catalog
  const anyEss = findMatchingEssences({ itemClass: pool.itemClass, target, pool });
  if (anyEss.exactMatches.length > 0) {
    const ex = anyEss.exactMatches[0]!;
    if (isFracturedStart && ex.essence.mechanism === "magic_to_rare") {
      return `Only guaranteed by Magic-only ${ex.essence.name} ("${ex.rule.modText}"), which cannot be applied to a fractured Rare item.`;
    }
    if (includeEssences === false) {
      const runeAlt = inferRequiredRuneInfluencesForTargets(pool, [target], ilvl);
      const runeHint =
        runeAlt.requiredRunes.length > 0
          ? ` Alternatively, socket ${runeAlt.requiredRunes[0]!.runeName} (active_influences: ["${runeAlt.requiredRunes[0]!.influence}"]).`
          : "";
      return `Essence-only modifier (${ex.essence.name} guarantees "${ex.rule.modText}"); enable include_essences: true to use it.${runeHint}`;
    }
  }

  // Check ilvl-blocked Runeforged influence tiers
  const runeAnalysis = inferRequiredRuneInfluencesForTargets(pool, [target], ilvl);
  if (runeAnalysis.notes.length > 0) {
    return runeAnalysis.notes[0]!;
  }

  if (baseOdds.warnings && baseOdds.warnings.length > 0) {
    return baseOdds.warnings[0]!;
  }

  const matchedBf = matchBloodforgedKnownMod(target);
  if (matchedBf) {
    if (ilvl < 65) {
      return `Bloodforged exclusive suffix ("${matchedBf}") requires ilvl 65+ Bloodvial Reforge (item is ilvl ${ilvl}).`;
    }
    if (findMatchingBloodvials(pool.itemClass, ilvl).length > 0) {
      return `Bloodforged exclusive suffix ("${matchedBf}"); enable include_forgemarks: true to plan a Bloodvial Reforge.`;
    }
  }

  return `Not present in ${pool.itemClass} mod pool at ilvl ${ilvl} (0 matching tiers).`;
}

function estimatePrefixWeightShare(
  pool: ModPoolSpec,
  ilvl: number,
  lever: string,
  blockedGroups: readonly string[],
): number {
  const { minModLevel } = resolveLeverMinLevel(lever);
  const blocked = new Set(blockedGroups.map((g) => g.toLowerCase()));
  let pW = 0;
  let sW = 0;
  for (const t of pool.tiers) {
    if (t.weight <= 0 || t.ilvl > ilvl || t.ilvl < minModLevel) continue;
    if (t.influence && t.influence !== "Base") continue;
    if (blocked.has(t.group.toLowerCase())) continue;
    if (t.side === "prefix") pW += t.weight;
    else sW += t.weight;
  }
  const total = pW + sW;
  return total > 0 ? pW / total : 0.5;
}

function buildSlotCapacity(input: {
  maxP: number;
  maxS: number;
  maxCraftedMods: number;
  fracP: number;
  fracS: number;
  targetP: number;
  targetS: number;
}): CraftPlanSlotCapacity {
  const remP = Math.max(0, input.maxP - input.fracP - input.targetP);
  const remS = Math.max(0, input.maxS - input.fracS - input.targetS);
  const remTotal = remP + remS;
  return {
    max_prefixes: input.maxP,
    max_suffixes: input.maxS,
    max_affixes: input.maxP + input.maxS,
    max_crafted_mods: input.maxCraftedMods,
    pre_locked_prefixes: input.fracP,
    pre_locked_suffixes: input.fracS,
    remaining_open_prefixes: remP,
    remaining_open_suffixes: remS,
    available_crafted_mod_slots: Math.min(input.maxCraftedMods, remTotal),
  };
}

function formatFracturedApplied(
  resolved: readonly FracturedModResolution[],
  targets: readonly string[],
): Array<{ line: string; side: AffixSide; group: string; satisfiedTargets: string[] }> {
  return resolved.map((r) => ({
    line: r.line,
    side: r.side,
    group: r.group,
    satisfiedTargets: r.satisfiedTargetIndices.map((idx) => targets[idx]!),
  }));
}

/** Maximum number of active targets solved via exact SSP MDP before falling back to heuristic planning. */
export const MAX_SSP_MDP_TARGETS = 6;

/**
 * Stochastic Shortest-Path (SSP) MDP & Monte Carlo crafting planner.
 * For 1..6 (`MAX_SSP_MDP_TARGETS`) resolvable targets, solves exact Bellman value iteration over `(hitMask, junkP, junkS)`
 * including Exalt / Greater / Perfect / Side-Targeted Omens / Greater Exaltation / Whittling / Annul / Restart,
 * and simulates `sims` complete finished items following the optimal policy for exact per-finished-item quantiles.
 * Falls back cleanly to the Annul-recovery sequential heuristic planner when >6 targets remain.
 */
export const MAX_CRAFT_PLAN_SIMS = 10_000;

function isBudget35MsBootsTarget(pool: ModPoolSpec, ilvl: number, target: string): boolean {
  if (ilvl > 35 || !/\bboots\b/i.test(pool.itemClass)) return false;
  if (!/movement\s*speed/i.test(target)) return false;
  const highOdds = computeCraftOdds({ pool, ilvl: 82, target, lever: "exalt", skipWarnings: true });
  return highOdds.hitProbability > 0 && highOdds.matchedTiers.some((t) => t.id === "MovementVelocity6" || t.tier === 1);
}

function resolveBudgetResistanceGreaterEssence(target: string): string | null {
  if (/fire\s+resistance/i.test(target)) return "Greater Essence of Insulation";
  if (/cold\s+resistance/i.test(target)) return "Greater Essence of Thawing";
  if (/lightning\s+resistance/i.test(target)) return "Greater Essence of Grounding";
  return null;
}

function tryBuildSanguarBudget35MsBootsPlan(params: {
  input: CraftPlanExtendedInput;
  unreachableTargets: Array<{ target: string; reason: string }>;
  activeTargets: string[];
  fracInfo: {
    resolved: FracturedModResolution[];
    blockedGroups: string[];
    fracP: number;
    fracS: number;
  };
  maxP: number;
  maxS: number;
  maxCraftedMods: number;
  availP: number;
  availS: number;
  countActiveP: number;
  countActiveS: number;
  craftedOnlyCount: number;
  prices: ReturnType<typeof mergeCraftPrices>["resolved"];
  pricesUsed: Record<string, number>;
  essencePrices: ReturnType<typeof mergeCraftPrices>["essencePrices"];
  buy: number | null;
  sims: number;
}): CraftPlanResultExtended | null {
  const {
    input,
    unreachableTargets,
    activeTargets,
    fracInfo,
    maxP,
    maxS,
    maxCraftedMods,
    availP,
    availS,
    countActiveP,
    countActiveS,
    craftedOnlyCount,
    prices,
    pricesUsed,
    essencePrices,
    buy,
    sims,
  } = params;

  if (unreachableTargets.length !== 1) return null;
  const msTarget = unreachableTargets[0]!.target;
  if (!isBudget35MsBootsTarget(input.pool, input.ilvl, msTarget)) return null;
  if (input.includeForgemarks === false || input.includeEssences === false) return null;
  if (availP <= 0 || countActiveP + 1 > availP) return null;
  if (craftedOnlyCount >= maxCraftedMods) return null;

  const isFracturedStart = fracInfo.fracP + fracInfo.fracS > 0;
  const otherTargets = activeTargets.filter((t) => t !== msTarget);
  const hysteriaPrice = getEssencePriceEx("Essence of Hysteria", "corrupted", prices, essencePrices);
  const upgradingCost = prices.upgradingForgemarkEx;
  const otherTargetSides: AffixSide[] = [];
  for (const ot of otherTargets) {
    const o = computeCraftOdds({
      pool: input.pool,
      ilvl: input.ilvl,
      target: ot,
      lever: "exalt",
      existingGroups: fracInfo.blockedGroups,
      openPrefixes: availP,
      openSuffixes: availS,
      skipWarnings: true,
    });
    if (o.matchedTiers[0]) otherTargetSides.push(o.matchedTiers[0].side);
  }
  const allOtherSuffix = otherTargetSides.length > 0 && otherTargetSides.every((s) => s === "suffix");
  const allOtherPrefix = otherTargetSides.length > 0 && otherTargetSides.every((s) => s === "prefix");
  const useDextral = allOtherPrefix
    ? true
    : allOtherSuffix
      ? false
      : prices.dextralCrystallisationEx <= prices.sinistralCrystallisationEx;
  const crystalCost = useDextral ? prices.dextralCrystallisationEx : prices.sinistralCrystallisationEx;
  const crystalOmenName = useDextral ? "Omen of Dextral Crystallisation" : "Omen of Sinistral Crystallisation";

  const steps: CraftPlanStepExtended[] = [];
  let rollingCost = prices.baseEx;
  let stepNum = 1;
  let cumulativeProb = 1;

  if (otherTargets.length > 0) {
    let baseHitProb = 1;
    for (const ot of otherTargets) {
      const o = computeCraftOdds({
        pool: input.pool,
        ilvl: input.ilvl,
        target: ot,
        lever: "exalt",
        existingGroups: fracInfo.blockedGroups,
        openPrefixes: availP,
        openSuffixes: availS,
        skipWarnings: true,
      });
      if (o.hitProbability <= 0) return null;
      baseHitProb *= o.hitProbability;
    }
    const clampedBaseProb = Math.max(1e-6, Math.min(1, baseHitProb));
    const tryCost = isFracturedStart
      ? prices.exaltEx
      : prices.transmuteEx + prices.regalEx + Math.max(0, otherTargets.length - 1) * prices.exaltEx;
    const expectedBaseRoll = tryCost / clampedBaseProb;
    rollingCost += expectedBaseRoll;
    cumulativeProb *= clampedBaseProb;
    const baseAction = isFracturedStart
      ? "Exalted Orb"
      : "Orb of Transmutation -> Regal Orb";
    const matchedResEss = otherTargets.map(resolveBudgetResistanceGreaterEssence).find(Boolean) ?? null;
    steps.push({
      step: stepNum++,
      action: baseAction,
      hit_prob: Math.round(clampedBaseProb * 10000) / 10000,
      expected_attempts: Math.round((1 / clampedBaseProb) * 10) / 10,
      cost_exalted: Math.round(tryCost * 10) / 10,
      expected_step_cost_ex: Math.round(expectedBaseRoll * 10) / 10,
      target: otherTargets.join(" + "),
      notes: matchedResEss
        ? `Roll ${otherTargets.join(" + ")} on ilvl ${input.ilvl} boots (community budget rc-15 alternative: apply ${matchedResEss} to guarantee the resistance, noting reports that Sanguar Thread overwrites the Greater Essence level requirement on ilvl <= 35 bases).`
        : `Roll ${otherTargets.join(" + ")} on ilvl ${input.ilvl} boots before applying Essence of Hysteria + Sanguar Thread.`,
      recovery: {
        onHit: `Proceed to step ${stepNum} with ${otherTargets.join(" + ")} on a Rare ilvl ${input.ilvl} base`,
        onMiss: `Pick up another cheap ilvl <= 35 boots base (e.g. Act 3 vendor) and re-roll (default prices.baseEx=${Math.round(prices.baseEx)} ex is counted once; override prices.baseEx for vendor bases)`,
        bailoutNote: "Keep base cost low (Act 3 vendor / leveling ilvl 33-35 boots).",
      },
    });
  } else if (!isFracturedStart) {
    const setupCost = prices.transmuteEx + prices.regalEx;
    rollingCost += setupCost;
    steps.push({
      step: stepNum++,
      action: "Orb of Transmutation -> Regal Orb",
      hit_prob: 1,
      expected_attempts: 1,
      cost_exalted: Math.round(setupCost * 10) / 10,
      expected_step_cost_ex: Math.round(setupCost * 10) / 10,
      notes: `Prepare a Rare ilvl ${input.ilvl} boots base with at least 2 modifiers before Essence of Hysteria.`,
      recovery: {
        onHit: `Proceed to step ${stepNum}`,
        onMiss: "Deterministic rarity upgrade.",
        bailoutNote: "Low-cost setup step.",
      },
    });
  }

  const hysteriaStepCost = hysteriaPrice + crystalCost;
  rollingCost += hysteriaStepCost;
  steps.push({
    step: stepNum++,
    action: `${crystalOmenName} + Essence of Hysteria`,
    hit_prob: 1,
    expected_attempts: 1,
    cost_exalted: Math.round(hysteriaStepCost * 10) / 10,
    expected_step_cost_ex: Math.round(hysteriaStepCost * 10) / 10,
    target: "30% increased Movement Speed",
    notes: `Guarantees 30% increased Movement Speed (prefix, T2) on Rare Boots; pair with Omen of Sinistral Crystallisation (removes unwanted prefix) or Omen of Dextral Crystallisation (removes unwanted suffix) so your resistance stays safe.`,
    price_breakdown: {
      essence_of_hysteria_ex: Math.round(hysteriaPrice * 10) / 10,
      crystallisation_omen_ex: Math.round(crystalCost * 10) / 10,
    },
    recovery: {
      onHit: `Proceed to step ${stepNum} to upgrade 30% increased Movement Speed -> 35% increased Movement Speed with Sanguar Thread`,
      onMiss: "Deterministic mod replacement (verify the unwanted mod side matches your Crystallisation omen).",
      bailoutNote: "Ensure at least one unwanted modifier exists on the omen-targeted side.",
    },
  });

  rollingCost += upgradingCost;
  steps.push({
    step: stepNum++,
    action: "Sanguar Thread",
    hit_prob: 1,
    expected_attempts: 1,
    cost_exalted: Math.round(upgradingCost * 10) / 10,
    expected_step_cost_ex: Math.round(upgradingCost * 10) / 10,
    target: msTarget,
    notes: `At Varric's Reforging Bench (ilvl <= 35 Armour/Belts only; renamed from Crimson Leather in PoE 2 1.0.0c), apply Sanguar Thread to upgrade 30% increased Movement Speed (T2) by +1 tier to 35% increased Movement Speed (T1) without randomizing mods, fracturing, or changing rarity.`,
    price_breakdown: {
      sanguar_thread_ex: Math.round(upgradingCost * 10) / 10,
    },
    recovery: {
      onHit: "35% increased Movement Speed achieved on ilvl <= 35 boots — optionally finish quality or fracture before endgame crafting.",
      onMiss: "Deterministic +1 tier upgrade on the chosen non-fractured, non-Desecrated modifier.",
      bailoutNote: "Confirm item level is 35 or lower (Sanguar Thread is blocked above ilvl 35).",
    },
  });

  const expected = Math.round(rollingCost * 10) / 10;
  const spread = Math.max(5, Math.round((expected - (hysteriaStepCost + upgradingCost)) * 10) / 10);
  const p10 = Math.round(Math.max(hysteriaStepCost + upgradingCost, expected - spread * 0.6) * 10) / 10;
  const p50 = expected;
  const p80 = Math.round((expected + spread * 0.7) * 10) / 10;
  const p95 = Math.round((expected + spread * 1.6) * 10) / 10;
  const bailout = buy !== null ? Math.round(Math.min(p80, buy * 0.85) * 10) / 10 : p80;
  const verdict: CraftPlanResult["trade_vs_craft"] =
    buy === null
      ? "UNPRICED"
      : expected <= buy * 0.85
        ? "CRAFT"
        : expected >= buy * 1.15
          ? "BUY"
          : "BORDERLINE";

  const slotCapacity = buildSlotCapacity({
    maxP,
    maxS,
    maxCraftedMods,
    fracP: fracInfo.fracP,
    fracS: fracInfo.fracS,
    targetP: countActiveP + 1,
    targetS: countActiveS,
  });

  const resistanceNotes = otherTargets
    .map((ot) => ({ ot, ess: resolveBudgetResistanceGreaterEssence(ot) }))
    .filter((x): x is { ot: string; ess: string } => Boolean(x.ess));

  const resEssNote = resistanceNotes.length > 0
    ? ` Community rc-15 variant: start with an Act 3 vendor ilvl 33-35 boots base, apply ${resistanceNotes[0]!.ess} for "${resistanceNotes[0]!.ot}", then Sanguar Thread — players report Sanguar Thread overwrites Greater Essence level requirements on ilvl <= 35 bases (unverified exact patch edge cases; confirm in-game).`
    : "";

  return {
    base: input.pool.itemClass,
    ilvl: input.ilvl,
    targets: input.targets,
    reachable: true,
    starting_rarity: isFracturedStart ? "rare" : "normal",
    recommended_strategy: steps.map((s) => s.action).join(" -> "),
    steps,
    expected_cost_exalted: expected,
    p10_exalted: p10,
    p50_exalted: p50,
    p80_exalted: p80,
    p95_exalted: p95,
    buy_exalted: buy,
    bailout_exalted: bailout,
    trade_vs_craft: verdict,
    sims,
    provenance: "exile-mcp Sanguar Thread ilvl <= 35 deterministic path (community-estimate weights & provisional prices)",
    prices_used: {
      ...pricesUsed,
      upgradingForgemarkEx: prices.upgradingForgemarkEx,
    },
    solver: "heuristic",
    mechanics_used: ["sanguar_upgrade", "essence_rare_replace", "omen_crystallisation"],
    ...(fracInfo.resolved.length > 0
      ? { fractured_mods_applied: formatFracturedApplied(fracInfo.resolved, input.targets) }
      : {}),
    slot_capacity: slotCapacity,
    provisional_notes: [
      `Budget ilvl <= 35 Sanguar Thread path: 35% increased Movement Speed normally requires ilvl 82+ to roll naturally, but Sanguar Thread (Upgrading Forgemark for Armour/Belts, ilvl <= 35; renamed from Crimson Leather in PoE 2 1.0.0c) upgrades Essence of Hysteria's 30% increased Movement Speed (T2) by +1 tier to 35% at Varric's Reforging Bench.${resEssNote}`,
      `Sanguar Thread cost (${Math.round(upgradingCost)} ex) and Essence of Hysteria cost (${Math.round(hysteriaPrice)} ex) use bundled/caller estimates unless overridden via prices.upgradingForgemarkEx / prices.essencePrices.`,
      `Note: cumulative base-rolling probability for non-MS target(s) is ~${(cumulativeProb * 100).toFixed(2)}% per try.`,
    ],
    validation: { verdict: "valid", blocked: 0, unrecognized: 0 },
  };
}

function applyBuyVsCraftVerdict(result: CraftPlanResultExtended, buy: number | null): CraftPlanResultExtended {
  if (buy === null || !Number.isFinite(buy) || buy <= 0) return result;
  const roundedBuy = Math.round(buy * 10) / 10;

  if (result.reachable === false) {
    const note = `Buy instead of craft: target combination is unreachable on this base/ilvl — buy a finished item for ${roundedBuy} ex on Trade2.`;
    return {
      ...result,
      trade_vs_craft: "BUY",
      recommendation: "buy",
      shouldBuy: true,
      buy_instead_of_craft: {
        verdict: "buy_instead_of_craft",
        recommendation: "buy",
        shouldBuy: true,
        craft_ev_exalted: null,
        buy_exalted: roundedBuy,
        savings_exalted: null,
        cost_ratio: null,
        note,
      },
      provisional_notes: [note, ...(result.provisional_notes ?? [])],
    };
  }

  const expected = result.expected_cost_exalted;
  if (typeof expected !== "number" || !Number.isFinite(expected)) return result;

  if (expected >= roundedBuy * 1.15) {
    const costRatio = Math.round((expected / roundedBuy) * 10) / 10;
    const savings = Math.round((expected - roundedBuy) * 10) / 10;
    const note = `Buy instead of craft: finished market price (${roundedBuy} ex) is ${costRatio}x cheaper than expected crafting EV (${expected} ex, saving ~${savings} ex). Mid-tier items are usually cheaper to buy outright on Trade2 than to craft from scratch.`;
    const alreadyPrefixed = /^BUY INSTEAD OF CRAFT/i.test(result.recommended_strategy);
    return {
      ...result,
      trade_vs_craft: "BUY",
      recommendation: "buy",
      shouldBuy: true,
      buy_instead_of_craft: {
        verdict: "buy_instead_of_craft",
        recommendation: "buy",
        shouldBuy: true,
        craft_ev_exalted: expected,
        buy_exalted: roundedBuy,
        savings_exalted: savings,
        cost_ratio: costRatio,
        note,
      },
      recommended_strategy: alreadyPrefixed
        ? result.recommended_strategy
        : `BUY INSTEAD OF CRAFT (${roundedBuy} ex market vs ~${expected} ex craft EV, ${costRatio}x cheaper to buy). If self-crafting anyway: ${result.recommended_strategy}`,
      provisional_notes: [note, ...(result.provisional_notes ?? [])],
    };
  }

  if (expected <= roundedBuy * 0.85) {
    const costRatio = Math.round((expected / roundedBuy) * 100) / 100;
    const savings = Math.round((roundedBuy - expected) * 10) / 10;
    const note = `Craft beats buying: expected crafting EV (${expected} ex) is cheaper than market buy price (${roundedBuy} ex, saving ~${savings} ex). Stop and reassess if spend crosses bailout (${result.bailout_exalted} ex).`;
    return {
      ...result,
      trade_vs_craft: "CRAFT",
      recommendation: "craft",
      shouldBuy: false,
      buy_instead_of_craft: {
        verdict: "craft",
        recommendation: "craft",
        shouldBuy: false,
        craft_ev_exalted: expected,
        buy_exalted: roundedBuy,
        savings_exalted: savings,
        cost_ratio: costRatio,
        note,
      },
    };
  }

  const costRatio = Math.round((expected / roundedBuy) * 100) / 100;
  const note = `Borderline buy vs craft: expected crafting EV (${expected} ex) is within 15% of market buy price (${roundedBuy} ex). Buying avoids crafting variance (p80 = ${result.p80_exalted} ex).`;
  return {
    ...result,
    trade_vs_craft: "BORDERLINE",
    recommendation: "borderline",
    shouldBuy: false,
    buy_instead_of_craft: {
      verdict: "borderline",
      recommendation: "borderline",
      shouldBuy: false,
      craft_ev_exalted: expected,
      buy_exalted: roundedBuy,
      savings_exalted: Math.round((roundedBuy - expected) * 10) / 10,
      cost_ratio: costRatio,
      note,
    },
  };
}

function computeCraftPlanCore(input: CraftPlanExtendedInput): CraftPlanResultExtended {
  const { resolved: prices, pricesUsed, catalystPrices, essencePrices } = mergeCraftPrices(input.prices);
  const rawSims = typeof input.sims === "number" && Number.isFinite(input.sims) ? Math.trunc(input.sims) : 2000;
  const sims = Math.max(200, Math.min(MAX_CRAFT_PLAN_SIMS, rawSims));
  const buy = input.buy_exalted ?? null;

  const explicitInfluences = [...(input.activeInfluences ?? []), ...(input.active_influences ?? [])];
  const runeSetup = resolvePlannerRuneInfluences(input.pool, input.targets, input.ilvl, explicitInfluences);
  const effectivePool = runeSetup.effectivePool;

  const maxP = effectivePool.maxPrefixes ?? 3;
  const rawFractured = input.fracturedMods ?? input.fractured_mods;
  const fracInfo = resolveFracturedMods(effectivePool, input.ilvl, rawFractured, input.targets, maxP);
  const fracP = fracInfo.fracP;
  const fracS = fracInfo.fracS;

  const serleSpec = STRUCTURAL_CRAFTING_RUNES.find((r) => r.runeName === "Serle's Triumph")!;
  const serleTriumphAutoEnabled =
    !input.serleTriumph &&
    shouldAutoEnableSerleTriumph(effectivePool, input.ilvl, input.targets, input.serleTriumph, fracS);
  const effectiveSerleTriumph = Boolean(input.serleTriumph) || serleTriumphAutoEnabled;

  const maxS = (effectivePool.maxSuffixes ?? 3) + (effectiveSerleTriumph ? 1 : 0);
  const maxCraftedMods = input.astridCreativityEnabled ? 2 : 1;

  // Build socket-bound crafting rune setup steps & honest total setup cost (counted once across SSP/MC/buy_vs_craft).
  const requiredCraftingRunes: Array<{
    runeName: string;
    reason: string;
    costExalted: number;
    socketBound: boolean;
    limit: 1 | null;
  }> = [];
  const runeSetupSteps: CraftPlanStepExtended[] = [];
  const runeSetupNotes: string[] = [];
  let runeSetupCostEx = 0;

  for (const spec of runeSetup.requiredRunes) {
    const rCost = Math.round(getCraftingRunePriceEx(spec.runeName, spec.fallbackPriceEx, input.prices) * 10) / 10;
    runeSetupCostEx += rCost;
    const reason = `unlocks ${spec.influence} modifiers`;
    const action = `Socket ${spec.runeName} (Socket-bound, Limited to: 1 — ${reason}; consumes 1 augment socket)`;
    requiredCraftingRunes.push({
      runeName: spec.runeName,
      reason,
      costExalted: rCost,
      socketBound: spec.socketBound,
      limit: spec.limit,
    });
    runeSetupSteps.push({
      step: 1,
      action,
      hit_prob: 1,
      expected_attempts: 1,
      cost_exalted: rCost,
      expected_step_cost_ex: rCost,
      price_breakdown: { rune_ex: rCost },
      notes: `${spec.runeName} (${spec.modText}) is permanently socket-bound (Limited to: 1) and consumes 1 augment socket.`,
      recovery: {
        onHit: `${spec.influence} modifier pool unlocked — proceed to rolling steps`,
        onMiss: "Deterministic socket setup (permanently socket-bound once applied).",
        bailoutNote: `Budget ${rCost} ex for ${spec.runeName} before rolling on this base.`,
      },
    });
    runeSetupNotes.push(action);
  }

  if (serleTriumphAutoEnabled) {
    const sCost = Math.round(getCraftingRunePriceEx(serleSpec.runeName, serleSpec.fallbackPriceEx, input.prices) * 10) / 10;
    runeSetupCostEx += sCost;
    const reason = "+1 Suffix Modifier allowed";
    const action = `Socket ${serleSpec.runeName} (Socket-bound, Limited to: 1 — ${reason}; consumes 1 augment socket)`;
    requiredCraftingRunes.push({
      runeName: serleSpec.runeName,
      reason,
      costExalted: sCost,
      socketBound: serleSpec.socketBound,
      limit: serleSpec.limit,
    });
    runeSetupSteps.push({
      step: 1,
      action,
      hit_prob: 1,
      expected_attempts: 1,
      cost_exalted: sCost,
      expected_step_cost_ex: sCost,
      price_breakdown: { rune_ex: sCost },
      notes: `Auto-enabled because >${effectivePool.maxSuffixes ?? 3} suffix-only targets were requested on ${effectivePool.itemClass}. ${serleSpec.runeName} is permanently socket-bound (Limited to: 1) and consumes 1 augment socket.`,
      recovery: {
        onHit: "Suffix cap raised to 4 — proceed to rolling steps",
        onMiss: "Deterministic socket setup (permanently socket-bound once applied).",
        bailoutNote: `Budget ${sCost} ex for ${serleSpec.runeName} before rolling on this base.`,
      },
    });
    runeSetupNotes.push(action);
  }

  const aldurStrategyNotes = computeAldurStrategyNotes(effectivePool, input.ilvl, input.targets, input.prices);
  const runeConflictNotes = [...runeSetup.analysis.conflicts];
  const runeMechanics = runeSetup.activeInfluences.map((inf) => `rune_influence:${inf}`);
  if (effectiveSerleTriumph) runeMechanics.push("serle_triumph");

  const cloneRuneSetupSteps = (): CraftPlanStepExtended[] =>
    runeSetupSteps.map((s) => ({
      ...s,
      ...(s.price_breakdown ? { price_breakdown: { ...s.price_breakdown } } : {}),
      ...(s.recovery ? { recovery: { ...s.recovery } } : {}),
    }));

  const appendUniqueNotes = (targetNotes: string[], additions: readonly string[]) => {
    for (const n of additions) {
      if (n && !targetNotes.includes(n)) targetNotes.push(n);
    }
  };

  // Rebind local input to the activated pool view & effective Serle's flag so every solver path uses exact weights.
  input = {
    ...input,
    pool: effectivePool,
    serleTriumph: effectiveSerleTriumph,
    activeInfluences: runeSetup.activeInfluences,
  };

  const availP = Math.max(0, maxP - fracP);
  const availS = Math.max(0, maxS - fracS);
  const isFracturedStart = fracP + fracS > 0;

  const isJewelry = /ring|amulet|belt/i.test(input.pool.itemClass);
  const catalystQuality = isJewelry
    ? resolveCatalystQualityForPlan({
        pool: input.pool,
        baseName: input.baseName,
        quality: input.quality,
        fracturedLines: fracInfo.resolved.map((f) => f.line),
      })
    : undefined;

  const makeUnreachable = (
    unreachableTargets: Array<{ target: string; reason: string }>,
    extraNotes: string[] = [],
    mechanicsUsed: string[] = [],
  ): CraftPlanResultExtended => {
    const reasons = unreachableTargets.map((u) => `${u.target}: ${u.reason}`);
    const unreachableStats = {
      expected_cost_exalted: null as number | null,
      p10_exalted: null as number | null,
      p50_exalted: null as number | null,
      p80_exalted: null as number | null,
      p95_exalted: null as number | null,
      bailout_exalted: null as number | null,
    } as Pick<
      CraftPlanResult,
      "expected_cost_exalted" | "p10_exalted" | "p50_exalted" | "p80_exalted" | "p95_exalted" | "bailout_exalted"
    >;
    return {
      base: input.pool.itemClass,
      ilvl: input.ilvl,
      targets: input.targets,
      reachable: false,
      unreachable_targets: unreachableTargets,
      recommended_strategy: `Unreachable target(s): ${unreachableTargets.map((u) => `${u.target} (${u.reason})`).join("; ")}`,
      steps: [],
      ...unreachableStats,
      buy_exalted: buy,
      trade_vs_craft: buy !== null ? "BUY" : "UNPRICED",
      sims,
      provenance: "exile-mcp MDP + Monte Carlo solver (community-estimate weights)",
      prices_used: pricesUsed,
      solver: "heuristic",
      mechanics_used: mechanicsUsed,
      ...(fracInfo.resolved.length > 0
        ? { fractured_mods_applied: formatFracturedApplied(fracInfo.resolved, input.targets) }
        : {}),
      ...(catalystQuality !== undefined ? { catalyst_quality: catalystQuality } : {}),
      provisional_notes: [...unreachableTargets.map((u) => `Unreachable target "${u.target}": ${u.reason}`), ...extraNotes],
      validation: {
        verdict: "invalid",
        blocked: unreachableTargets.length,
        unrecognized: 0,
        reasons,
      },
    };
  };

  if (fracP > maxP || fracS > maxS) {
    return makeUnreachable([
      {
        target: rawFractured?.join(", ") || "fractured_mods",
        reason: `Pre-locked fractured modifiers (${fracP}P/${fracS}S) exceed base capacity (${maxP}P/${maxS}S).`,
      },
    ]);
  }

  // Partition targets into fractured-satisfied vs remaining active targets
  const activeOrigIndices: number[] = [];
  const activeTargets: string[] = [];
  for (let i = 0; i < input.targets.length; i++) {
    if (!fracInfo.satisfiedTargetIndices.has(i)) {
      activeOrigIndices.push(i);
      activeTargets.push(input.targets[i]!);
    }
  }

  // Pre-flight reachability check on every active target (0 pool/Essence/Desecrate candidates, ilvl cap, or 0 open slots on side)
  const unreachableTargets: Array<{ target: string; reason: string }> = [];
  const usedGroupsCheck = new Set<string>(fracInfo.blockedGroups.map((g) => g.toLowerCase()));
  const usedFamiliesCheck = new Set<string>(fracInfo.blockedFamilies.map((f) => f.toLowerCase()));
  let slotOverflowTargets: Array<{ target: string; reason: string }> = [];
  let countActiveP = 0;
  let countActiveS = 0;
  let craftedOnlyCount = 0;
  let hasBloodvialTarget = false;
  const desecrateOnlyIndices: number[] = [];
  const allowBloodforged =
    Boolean(input.includeForgemarks || input.forgemarkConfig?.enabled) &&
    input.ilvl >= 65 &&
    findMatchingBloodvials(input.pool.itemClass, input.ilvl).length > 0;
  const getTierExclusiveFamily = (tierId: string): string | null => {
    const full = input.pool.tiers.find((pt) => pt.id === tierId);
    return full?.families?.find((f) => EXCLUSIVE_MOD_FAMILIES.has(f.toLowerCase()))?.toLowerCase() ?? null;
  };

  // Determine Essence eligibility per active target (honoring explicit false vs true vs auto-for-Essence-exclusive)
  const essenceAllowedByActiveIdx = new Map<number, boolean>();
  const explicitEssIndices = input.essenceTargetIndices ? new Set(input.essenceTargetIndices) : null;

  for (let k = 0; k < activeTargets.length; k++) {
    const origIdx = activeOrigIndices[k]!;
    const target = activeTargets[k]!;
    const allowEssThisTarget =
      input.includeEssences === false
        ? false
        : input.includeEssences === true
          ? !explicitEssIndices || explicitEssIndices.has(origIdx)
          : undefined;

    const odds = computeCraftOdds({
      pool: input.pool,
      ilvl: input.ilvl,
      target,
      lever: "exalt",
      existingGroups: fracInfo.blockedGroups,
      openPrefixes: availP,
      openSuffixes: availS,
      skipWarnings: true,
    });

    const chosenPoolTier =
      odds.hitProbability > 0
        ? odds.matchedTiers.find((t) => {
            if (usedGroupsCheck.has(t.group.toLowerCase())) return false;
            const fam = getTierExclusiveFamily(t.id);
            return !fam || !usedFamiliesCheck.has(fam);
          })
        : undefined;

    if (chosenPoolTier) {
      usedGroupsCheck.add(chosenPoolTier.group.toLowerCase());
      const exclFam = getTierExclusiveFamily(chosenPoolTier.id);
      if (exclFam) usedFamiliesCheck.add(exclFam);
      if (chosenPoolTier.side === "prefix") {
        countActiveP++;
        if (countActiveP > availP) {
          slotOverflowTargets.push({
            target,
            reason: `Exceeds open prefix slots (${availP}P open after ${fracP} fractured prefix(es)).`,
          });
        }
      } else {
        countActiveS++;
        if (countActiveS > availS) {
          slotOverflowTargets.push({
            target,
            reason: `Exceeds open suffix slots (${availS}S open after ${fracS} fractured suffix(es)).`,
          });
        }
      }
      essenceAllowedByActiveIdx.set(k, allowEssThisTarget === true);
      continue;
    }

    // If the target matched base-pool tiers but ALL matched tiers were blocked by an exclusive mod family or duplicate group,
    // fail reachability immediately rather than falling through to Desecrate/Essence!
    if (odds.hitProbability > 0 && odds.matchedTiers.length > 0) {
      const famBlockedTier = odds.matchedTiers.find((t) => {
        if (usedGroupsCheck.has(t.group.toLowerCase())) return false;
        const fam = getTierExclusiveFamily(t.id);
        return fam != null && usedFamiliesCheck.has(fam);
      });
      const reason = famBlockedTier
        ? `Blocked by exclusive modifier family (${getTierExclusiveFamily(famBlockedTier.id)}): only one modifier from this family can exist per item.`
        : "Conflicts with another target sharing the same modifier group.";
      unreachableTargets.push({ target, reason });
      continue;
    }

    // Pool had 0 reachable (or non-duplicate) tiers -> check Essences if enabled or default (not explicitly false)
    const canTryEssence = allowEssThisTarget !== false;
    const essRes = canTryEssence
      ? findMatchingEssences({
          itemClass: input.pool.itemClass,
          target,
          pool: input.pool,
          mechanisms: isFracturedStart ? ["rare_replace", "rare_replace_fractured"] : undefined,
        })
      : { exactMatches: [] as MatchedEssenceResult[] };

    const chosenEss = essRes.exactMatches.find((m) => {
      if (usedGroupsCheck.has(`essence:${m.essence.family.toLowerCase()}`)) return false;
      if (m.essence.family === "Infinite") {
        return resolveInfiniteEssenceHitProb(input.pool, target, m.essence.name).hitProb > 0;
      }
      return true;
    });
    if (chosenEss) {
      const essSide: AffixSide = chosenEss.rule.side === "both" ? (availP - countActiveP > 0 ? "prefix" : "suffix") : chosenEss.rule.side;
      if ((essSide === "prefix" && availP <= 0) || (essSide === "suffix" && availS <= 0)) {
        unreachableTargets.push({
          target,
          reason: `No open ${essSide} slot available for ${chosenEss.essence.name} (${availP}P/${availS}S open).`,
        });
        continue;
      }
      if (craftedOnlyCount >= maxCraftedMods) {
        unreachableTargets.push({
          target,
          reason:
            maxCraftedMods < 2
              ? "Requires 2 crafted modifiers; PoE 2 1.0 limits items to 1 crafted modifier unless Astrid's Creativity (Socket-bound) is socketed"
              : `Exceeds max ${maxCraftedMods} crafted modifiers allowed per item (even with Astrid's Creativity).`,
        });
        continue;
      }
      craftedOnlyCount++;
      usedGroupsCheck.add(`essence:${chosenEss.essence.family.toLowerCase()}`);
      if (essSide === "prefix") {
        countActiveP++;
        if (countActiveP > availP) {
          slotOverflowTargets.push({
            target,
            reason: `Exceeds open prefix slots (${availP}P open after ${fracP} fractured prefix(es)).`,
          });
        }
      } else {
        countActiveS++;
        if (countActiveS > availS) {
          slotOverflowTargets.push({
            target,
            reason: `Exceeds open suffix slots (${availS}S open after ${fracS} fractured suffix(es)).`,
          });
        }
      }
      essenceAllowedByActiveIdx.set(k, true);
      continue;
    }

    // Check all 13 Verisium Remnant Alloys when target isn't in base pool (e.g. Alloy-exclusive mod or direct alloy query)
    const alloyMatches = canTryEssence
      ? evaluateAlloysForTarget(input.pool.itemClass, target, {
          astridCreativity: input.astridCreativityEnabled,
          maxCraftedMods,
          prices: input.prices as AlloyPriceInput | undefined,
        })
      : [];
    const chosenAlloyDetail = alloyMatches[0] ?? null;
    if (chosenAlloyDetail && !usedGroupsCheck.has(`alloy:${chosenAlloyDetail.alloy.id}`)) {
      const alloySide: AffixSide =
        chosenAlloyDetail.side === "unknown"
          ? (chosenAlloyDetail.alloy.verifiedSide ?? "suffix")
          : chosenAlloyDetail.side;
      if ((alloySide === "prefix" && availP <= 0) || (alloySide === "suffix" && availS <= 0)) {
        unreachableTargets.push({
          target,
          reason: `No open ${alloySide} slot available for ${chosenAlloyDetail.alloy.name} (${availP}P/${availS}S open).`,
        });
        continue;
      }
      if (craftedOnlyCount >= maxCraftedMods) {
        unreachableTargets.push({
          target,
          reason:
            maxCraftedMods < 2
              ? "Requires 2 crafted modifiers; PoE 2 1.0 limits items to 1 crafted modifier unless Astrid's Creativity (Socket-bound) is socketed"
              : `Exceeds max ${maxCraftedMods} crafted modifiers allowed per item (even with Astrid's Creativity).`,
        });
        continue;
      }
      craftedOnlyCount++;
      usedGroupsCheck.add(`alloy:${chosenAlloyDetail.alloy.id}`);
      if (alloySide === "prefix") {
        countActiveP++;
        if (countActiveP > availP) {
          slotOverflowTargets.push({
            target,
            reason: `Exceeds open prefix slots (${availP}P open after ${fracP} fractured prefix(es)).`,
          });
        }
      } else {
        countActiveS++;
        if (countActiveS > availS) {
          slotOverflowTargets.push({
            target,
            reason: `Exceeds open suffix slots (${availS}S open after ${fracS} fractured suffix(es)).`,
          });
        }
      }
      essenceAllowedByActiveIdx.set(k, true);
      continue;
    }

    // Check Desecrated-only pool (at most 1 Desecrated modifier per item; can be finished via Preserved/Ancient Bone)
    const desOdds = computeCraftOdds({
      pool: input.pool,
      ilvl: input.ilvl,
      target,
      lever: "desecrate",
      existingGroups: fracInfo.blockedGroups,
      openPrefixes: availP,
      openSuffixes: availS,
      skipWarnings: true,
    });
    const chosenDesTier =
      desOdds.hitProbability > 0
        ? desOdds.matchedTiers.find((t) => {
            if (usedGroupsCheck.has(t.group.toLowerCase())) return false;
            const fam = getTierExclusiveFamily(t.id);
            return !fam || !usedFamiliesCheck.has(fam);
          })
        : undefined;
    if (desOdds.hitProbability > 0 && !chosenDesTier) {
      const famBlockedDes = desOdds.matchedTiers.find((t) => {
        if (usedGroupsCheck.has(t.group.toLowerCase())) return false;
        const fam = getTierExclusiveFamily(t.id);
        return fam != null && usedFamiliesCheck.has(fam);
      });
      unreachableTargets.push({
        target,
        reason: famBlockedDes
          ? `Blocked by exclusive modifier family (${getTierExclusiveFamily(famBlockedDes.id)}): only one modifier from this family can exist per item.`
          : "Conflicts with another target sharing the same modifier group.",
      });
      continue;
    }
    if (chosenDesTier && activeTargets.length <= MAX_SSP_MDP_TARGETS) {
      if (desecrateOnlyIndices.length >= 1) {
        unreachableTargets.push({
          target,
          reason: "An item can only hold 1 Desecrated modifier at a time (multiple Desecrated-only targets requested).",
        });
        continue;
      }
      usedGroupsCheck.add(chosenDesTier.group.toLowerCase());
      const desExclFam = getTierExclusiveFamily(chosenDesTier.id);
      if (desExclFam) usedFamiliesCheck.add(desExclFam);
      if (chosenDesTier.side === "prefix") {
        countActiveP++;
        if (countActiveP > availP) {
          slotOverflowTargets.push({
            target,
            reason: `Exceeds open prefix slots (${availP}P open after ${fracP} fractured prefix(es)).`,
          });
        }
      } else {
        countActiveS++;
        if (countActiveS > availS) {
          slotOverflowTargets.push({
            target,
            reason: `Exceeds open suffix slots (${availS}S open after ${fracS} fractured suffix(es)).`,
          });
        }
      }
      desecrateOnlyIndices.push(k);
      essenceAllowedByActiveIdx.set(k, false);
      continue;
    }

    // Check Bloodforged exclusive suffix pool when Bloodvial Reforge is enabled
    const matchedBf = allowBloodforged ? matchBloodforgedKnownMod(target) : null;
    if (matchedBf) {
      const bfGroup = `bloodforged:${matchedBf.toLowerCase().replace(/[^a-z0-9]+/g, "_")}`;
      if (hasBloodvialTarget) {
        unreachableTargets.push({
          target,
          reason: "At most 1 Bloodvial / Bloodforged modifier can be applied per item (max 1 Bloodvial per Reforge).",
        });
        continue;
      }
      if (usedGroupsCheck.has(bfGroup)) {
        unreachableTargets.push({
          target,
          reason: "Conflicts with another target sharing the same Bloodforged modifier.",
        });
        continue;
      }
      if (availS <= 0) {
        unreachableTargets.push({
          target,
          reason: `No open suffix slot available for Bloodvial Reforge (${availP}P/${availS}S open).`,
        });
        continue;
      }
      hasBloodvialTarget = true;
      usedGroupsCheck.add(bfGroup);
      countActiveS++;
      if (countActiveS > availS) {
        slotOverflowTargets.push({
          target,
          reason: `Exceeds open suffix slots (${availS}S open after ${fracS} fractured suffix(es)).`,
        });
      }
      essenceAllowedByActiveIdx.set(k, false);
      continue;
    }

    // Unreachable target!
    const reason =
      odds.hitProbability > 0 && !chosenPoolTier
        ? "Conflicts with another target sharing the same modifier group."
        : diagnoseUnreachableTarget({
            pool: input.pool,
            ilvl: input.ilvl,
            target,
            blockedGroups: fracInfo.blockedGroups,
            isFracturedStart,
            includeEssences: input.includeEssences,
            availP,
            availS,
          });
    unreachableTargets.push({ target, reason });
  }

  if (unreachableTargets.length > 0) {
    const sanguarPlan =
      slotOverflowTargets.length === 0
        ? tryBuildSanguarBudget35MsBootsPlan({
            input,
            unreachableTargets,
            activeTargets,
            fracInfo,
            maxP,
            maxS,
            maxCraftedMods,
            availP,
            availS,
            countActiveP,
            countActiveS,
            craftedOnlyCount,
            prices,
            pricesUsed,
            essencePrices,
            buy,
            sims,
          })
        : null;
    if (sanguarPlan) return sanguarPlan;

    if (
      unreachableTargets.length === 1 &&
      isBudget35MsBootsTarget(input.pool, input.ilvl, unreachableTargets[0]!.target) &&
      (input.includeForgemarks === false || input.includeEssences === false)
    ) {
      const enriched = [
        {
          target: unreachableTargets[0]!.target,
          reason: `${unreachableTargets[0]!.reason} Budget alternative: enable include_forgemarks: true and include_essences: true to use Sanguar Thread (renamed from Crimson Leather in PoE 2 1.0.0c, ilvl <= 35) to upgrade Essence of Hysteria's 30% increased Movement Speed to 35% at Varric's Reforging Bench.`,
        },
      ];
      return makeUnreachable(enriched);
    }

    return makeUnreachable(unreachableTargets);
  }
  if (slotOverflowTargets.length > 0) {
    return makeUnreachable(slotOverflowTargets);
  }

  // All targets already satisfied by pre-locked fractured mods!
  if (activeTargets.length === 0) {
    const slotCapacity = buildSlotCapacity({
      maxP,
      maxS,
      maxCraftedMods,
      fracP,
      fracS,
      targetP: 0,
      targetS: 0,
    });

    return {
      base: input.pool.itemClass,
      ilvl: input.ilvl,
      targets: input.targets,
      reachable: true,
      starting_rarity: "rare",
      recommended_strategy: "All target modifiers are already satisfied by fractured modifiers.",
      steps: [],
      expected_cost_exalted: 0,
      p10_exalted: 0,
      p50_exalted: 0,
      p80_exalted: 0,
      p95_exalted: 0,
      buy_exalted: buy,
      bailout_exalted: 0,
      trade_vs_craft: buy !== null && buy > 0 ? "CRAFT" : "UNPRICED",
      sims,
      provenance: "exile-mcp SSP MDP + Monte Carlo solver (community-estimate weights)",
      prices_used: pricesUsed,
      solver: "ssp_mdp",
      sunk_cost_restart_ex: 0,
      mechanics_used: [],
      fractured_mods_applied: formatFracturedApplied(fracInfo.resolved, input.targets),
      slot_capacity: slotCapacity,
      ...(catalystQuality !== undefined ? { catalyst_quality: catalystQuality } : {}),
      provisional_notes: [
        `All ${input.targets.length} target(s) are already present on the ${fracInfo.resolved.length} pre-locked fractured mod(s).`,
      ],
      validation: { verdict: "valid", blocked: 0, unrecognized: 0 },
    };
  }

  // Build effective essenceTargetIndices (mapping back to original indices for solveCraftSspMdp)
  const autoEssOrigIndices: number[] = [];
  let effectiveIncludeEssences = input.includeEssences;
  for (let k = 0; k < activeTargets.length; k++) {
    if (essenceAllowedByActiveIdx.get(k)) {
      autoEssOrigIndices.push(activeOrigIndices[k]!);
    }
  }
  if (input.includeEssences === undefined && autoEssOrigIndices.length > 0) {
    effectiveIncludeEssences = true;
  }

  const buildSspPlanParts = (
    ssp: SspMdpResult,
    simCount: number,
    seedOffset: number,
    desecrateFinisher?: {
      target: string;
      side: AffixSide;
      boneName: string;
      boneCost: number;
      necroOmen: string | null;
      necroCost: number;
      lichOmenName: string | null;
      lichCost: number;
      useEchoes: boolean;
      echoesCost: number;
      hitProb: number;
      useLightRetry: boolean;
      lightAnnulCost: number;
      estimatedWeights: boolean;
      totalEvEx: number;
    },
    budgetOnly?: boolean,
  ): CraftPlanResultExtended => {
    const rand = mulberry32((input.seed ?? 42) + seedOffset);
    const runCosts: number[] = [];
    const maxActionsPerSim = 100_000;
    const policyByIdx = ssp.policyByIdx;

    if (!desecrateFinisher) {
      for (let s = 0; s < simCount; s++) {
        let stateIdx = 0;
        let spent = ssp.restartCostEx;
        let actions = 0;

        while (stateIdx >= 0 && actions < maxActionsPerSim) {
          actions++;
          const entry = policyByIdx[stateIdx];
          if (!entry || entry.transitions.length === 0) break;
          spent += entry.costEx;

          const u = rand();
          let cum = 0;
          const trs = entry.transitions;
          let nextIdx = trs[trs.length - 1]!.toIdx;
          for (let t = 0; t < trs.length; t++) {
            const tr = trs[t]!;
            cum += tr.prob;
            if (u <= cum) {
              nextIdx = tr.toIdx;
              break;
            }
          }
          stateIdx = nextIdx;
        }

        if (stateIdx === -1) {
          runCosts.push(spent);
        }
      }
    } else {
      const clickCost =
        desecrateFinisher.boneCost + desecrateFinisher.necroCost + desecrateFinisher.lichCost + desecrateFinisher.echoesCost;
      for (let s = 0; s < simCount; s++) {
        let stateIdx = 0;
        let spent = ssp.restartCostEx;
        let actions = 0;
        let finished = false;

        while (!finished && actions < maxActionsPerSim) {
          while (stateIdx >= 0 && actions < maxActionsPerSim) {
            actions++;
            const entry = policyByIdx[stateIdx];
            if (!entry || entry.transitions.length === 0) break;
            spent += entry.costEx;

            const u = rand();
            let cum = 0;
            const trs = entry.transitions;
            let nextIdx = trs[trs.length - 1]!.toIdx;
            for (let t = 0; t < trs.length; t++) {
              const tr = trs[t]!;
              cum += tr.prob;
              if (u <= cum) {
                nextIdx = tr.toIdx;
                break;
              }
            }
            stateIdx = nextIdx;
          }
          if (stateIdx !== -1) break;

          // Attempt Desecrate finisher
          while (actions < maxActionsPerSim) {
            actions++;
            spent += clickCost;
            if (rand() < desecrateFinisher.hitProb) {
              finished = true;
              break;
            }
            if (desecrateFinisher.useLightRetry) {
              spent += desecrateFinisher.lightAnnulCost;
            } else {
              // Cheaper to restart the base craft (incorporating 3-to-1 + resale) than pay Omen of Light
              stateIdx = 0;
              spent += ssp.restartRecovery?.netRestartCostEx ?? ssp.restartCostEx;
              break;
            }
          }
        }

        if (finished) {
          runCosts.push(spent);
        }
      }
    }

    runCosts.sort((a, b) => a - b);
    const expectedRaw = (desecrateFinisher ? desecrateFinisher.totalEvEx : ssp.optimalEvEx) + runeSetupCostEx;
    const expected = Math.round(expectedRaw * 10) / 10;
    const p10 = Math.round((quantile(runCosts, 0.1) + runeSetupCostEx) * 10) / 10;
    const p50 = Math.round((quantile(runCosts, 0.5) + runeSetupCostEx) * 10) / 10;
    const p80 = Math.round((quantile(runCosts, 0.8) + runeSetupCostEx) * 10) / 10;
    const p95 = Math.round((quantile(runCosts, 0.95) + runeSetupCostEx) * 10) / 10;
    const mcStandardError =
      runCosts.length > 1
        ? (() => {
            const mean = runCosts.reduce((a, b) => a + b, 0) / runCosts.length;
            const sumSq = runCosts.reduce((a, c) => a + (c - mean) ** 2, 0);
            return Math.round(Math.sqrt(sumSq / (runCosts.length * (runCosts.length - 1))) * 10) / 10;
          })()
        : undefined;
    const bailout = buy !== null ? Math.round((runCosts.length ? Math.min(p80, buy * 0.85) : buy * 0.85) * 10) / 10 : p80;
    const verdict: CraftPlanResult["trade_vs_craft"] =
      buy === null
        ? "UNPRICED"
        : expected <= buy * 0.85
          ? "CRAFT"
          : expected >= buy * 1.15
            ? "BUY"
            : "BORDERLINE";

    const totalTargetP =
      ssp.targetSides.filter((s) => s === "prefix").length + (desecrateFinisher?.side === "prefix" ? 1 : 0);
    const totalTargetS =
      ssp.targetSides.filter((s) => s === "suffix").length + (desecrateFinisher?.side === "suffix" ? 1 : 0);
    const slotCapacity = buildSlotCapacity({
      maxP: ssp.maxPrefixes,
      maxS: ssp.maxSuffixes,
      maxCraftedMods: ssp.maxCraftedMods,
      fracP,
      fracS,
      targetP: totalTargetP,
      targetS: totalTargetS,
    });

    let startingRarity: "normal" | "magic" | "rare" = isFracturedStart ? "rare" : "normal";
    const totalAdditiveSteps = ssp.principalPath.length + (desecrateFinisher ? 1 : 0);
    const steps: CraftPlanStepExtended[] = ssp.principalPath.map((pStep, idx) => {
      let hitP = 0;
      let hitS = 0;
      for (let k = 0; k < ssp.targetSides.length; k++) {
        if ((pStep.onHitState.hitMask & (1 << k)) !== 0) {
          if (ssp.targetSides[k] === "prefix") hitP++;
          else hitS++;
        }
      }
      const openP = Math.max(0, ssp.maxPrefixes - fracP - hitP - pStep.onHitState.junkP);
      const openS = Math.max(0, ssp.maxSuffixes - fracS - hitS - pStep.onHitState.junkS);
      const isLast = !desecrateFinisher && (pStep.onHitState.hitMask === ssp.goalMask || idx === ssp.principalPath.length - 1);

      const needsTransmuteSetup =
        idx === 0 && pStep.actionId === "essence_greater" && !isFracturedStart && !/^Orb of Transmutation\b/i.test(pStep.action);
      if (needsTransmuteSetup) {
        startingRarity = "normal";
      }
      let stepAction = needsTransmuteSetup ? `Orb of Transmutation -> ${pStep.action}` : pStep.action;
      let normalSetupNote: string | null = null;
      let usedAlchemyOpening = false;
      const stepPriceBreakdown: Record<string, number> = { ...(pStep.priceBreakdown ?? {}) };
      if (idx === 0 && !isFracturedStart) {
        if (prices.baseEx > 0) stepPriceBreakdown.base_ex = Math.round(prices.baseEx * 100) / 100;
      }
      if (idx === 0 && !needsTransmuteSetup && !isFracturedStart) {
        const maxTotalMods = ssp.maxPrefixes + ssp.maxSuffixes;
        const canApplyWinningMagicOpening = (() => {
          if (ssp.openingComparison?.bestOpening !== "normal_magic_rare" || budgetOnly) return false;
          const setupMods = ssp.openingComparison.recommendedAugment ? 3 : 2;
          return totalAdditiveSteps + setupMods <= maxTotalMods;
        })();
        if (canApplyWinningMagicOpening && ssp.openingComparison) {
          const openingParts = [
            ssp.openingComparison.recommendedTransmute,
            ssp.openingComparison.recommendedAugment,
            ssp.openingComparison.recommendedRegal,
          ].filter((x): x is string => Boolean(x));
          const openingPrefix = openingParts.join(" -> ");
          if (!/^(?:(?:Greater|Perfect)\s+)?Orb of Transmutation\b|^Orb of Alchemy\b/i.test(stepAction)) {
            stepAction = `${openingPrefix} -> ${stepAction}`;
          }
          normalSetupNote = `Winning opening (${ssp.openingComparison.summary})`;
          if (ssp.openingComparison.recommendedTransmute.includes("Perfect")) {
            stepPriceBreakdown.transmute_ex = prices.perfectTransmuteEx;
          } else if (ssp.openingComparison.recommendedTransmute.includes("Greater")) {
            stepPriceBreakdown.transmute_ex = prices.greaterTransmuteEx;
          } else {
            stepPriceBreakdown.transmute_ex = prices.transmuteEx;
          }
          if (ssp.openingComparison.recommendedAugment) {
            if (ssp.openingComparison.recommendedAugment.includes("Perfect")) {
              stepPriceBreakdown.augment_ex = prices.perfectAugmentEx;
            } else if (ssp.openingComparison.recommendedAugment.includes("Greater")) {
              stepPriceBreakdown.augment_ex = prices.greaterAugmentEx;
            } else {
              stepPriceBreakdown.augment_ex = prices.augmentEx;
            }
          }
          if (ssp.openingComparison.recommendedRegal.includes("Perfect")) {
            stepPriceBreakdown.regal_ex = prices.perfectRegalEx;
          } else if (ssp.openingComparison.recommendedRegal.includes("Greater")) {
            stepPriceBreakdown.regal_ex = prices.greaterRegalEx;
          } else {
            stepPriceBreakdown.regal_ex = prices.regalEx;
          }
        } else {
          const setup = applyNormalToRareSetupPrefix(
            stepAction,
            totalAdditiveSteps,
            Boolean(desecrateFinisher),
            budgetOnly,
            maxTotalMods,
          );
          stepAction = setup.action;
          normalSetupNote = setup.setupNote;
          if (/^Orb of Alchemy\b/i.test(stepAction)) {
            usedAlchemyOpening = true;
            stepPriceBreakdown.alchemy_ex = prices.alchemyEx;
          } else if (/Orb of Transmutation\b/i.test(stepAction)) {
            stepPriceBreakdown.transmute_ex = prices.transmuteEx;
            if (/Orb of Augmentation\b/i.test(stepAction)) stepPriceBreakdown.augment_ex = prices.augmentEx;
            if (/Regal Orb\b/i.test(stepAction)) stepPriceBreakdown.regal_ex = prices.regalEx;
          }
          if (ssp.openingComparison?.bestOpening === "normal_magic_rare") {
            normalSetupNote = `${normalSetupNote ? `${normalSetupNote}; ` : ""}${ssp.openingComparison.summary}`;
          }
        }
      }

      const setupOrbCost = idx === 0 && !isFracturedStart
        ? (usedAlchemyOpening ? prices.alchemyEx : (stepPriceBreakdown.transmute_ex ?? 0) + (stepPriceBreakdown.augment_ex ?? 0) + (stepPriceBreakdown.regal_ex ?? 0))
        : 0;
      const step1TotalSetupEx = Math.round((prices.baseEx + setupOrbCost) * 100) / 100;
      const onHit = isLast
        ? input.astridCreativityEnabled && slotCapacity.available_crafted_mod_slots > 0
          ? `Item complete — ${slotCapacity.available_crafted_mod_slots} crafted modifier slot(s) usable via Astrid's Creativity (Socket-bound, Limited to: 1; cannot be overwritten while 2 crafted mods exist)`
          : "Item complete — divine/quality & sell"
        : usedAlchemyOpening
          ? `Proceed to step ${idx + 2} (${hitP + fracP}P/${hitS + fracS}S target locked; after Alchemy adds 4 random mods, up to ${Math.max(0, ssp.maxPrefixes + ssp.maxSuffixes - 4)} slot(s) remain open)`
          : `Proceed to step ${idx + 2} (${hitP + fracP}P/${hitS + fracS}S locked, ${openP}P/${openS}S open)`;
      const bailoutNote =
        buy !== null && buy > 0
          ? pStep.expectedRemainingEx > buy * 0.85
            ? `Remaining EV (~${Math.round(pStep.expectedRemainingEx)} ex) exceeds 85% of buy price (${Math.round(buy)} ex) — buy finished item instead.`
            : `Remaining EV ~${Math.round(pStep.expectedRemainingEx)} ex vs ${Math.round(bailout)} ex bailout cap (85% of ${Math.round(buy)} ex buy) — stop if cumulative spend crosses ${Math.round(bailout)} ex.`
          : `Remaining EV ~${Math.round(pStep.expectedRemainingEx)} ex; stop and re-evaluate if spend exceeds p80 (${Math.round(p80)} ex).`;

      const restartsFreshBase = /Restart on fresh base/i.test(pStep.onMissAction);
      let stepNotes: string;
      if (pStep.actionId === "forgemark_reforge" || pStep.actionId === "bloodvial_reforge") {
        stepNotes = `1-time Reforge hit prob ${(pStep.hitProb * 100).toFixed(1)}% (remaining EV ${Math.round(pStep.expectedRemainingEx)} ex)`;
      } else if (needsTransmuteSetup) {
        stepNotes =
          pStep.hitProb < 1 && pStep.hitProb > 0
            ? `~${(1 / pStep.hitProb).toFixed(1)} expected attempts on fresh bases — Orb of Transmutation upgrades Normal -> Magic before Magic-only Essence (skip Transmute if starting on a Magic base; remaining EV ${Math.round(pStep.expectedRemainingEx)} ex)`
            : `Orb of Transmutation upgrades Normal -> Magic before Magic-only Essence (skip Transmute if starting on a Magic base; remaining EV ${Math.round(pStep.expectedRemainingEx)} ex)`;
      } else if (pStep.isUnionStep && pStep.primaryTargetHitProb != null) {
        stepNotes = `~${(1 / pStep.hitProb).toFixed(1)} ${restartsFreshBase ? "expected attempts on fresh bases (not slams on one item)" : "attempts"} for any remaining target (union); principal "${pStep.targetLabels.join(" + ")}" single-target prob ${(pStep.primaryTargetHitProb * 100).toFixed(3)}% (remaining EV ${Math.round(pStep.expectedRemainingEx)} ex)`;
      } else if (pStep.hitProb > 0) {
        stepNotes = restartsFreshBase && pStep.hitProb < 1
          ? `~${(1 / pStep.hitProb).toFixed(1)} expected attempts on fresh bases (not slams on one item; each miss restarts on a fresh base; remaining EV ${Math.round(pStep.expectedRemainingEx)} ex)`
          : `~${(1 / pStep.hitProb).toFixed(1)} attempts on this step (remaining EV ${Math.round(pStep.expectedRemainingEx)} ex)`;
      } else {
        stepNotes = `Target not reachable at this ilvl (remaining EV ${Math.round(pStep.expectedRemainingEx)} ex)`;
      }
      if (idx === 0 && !isFracturedStart) {
        stepNotes = `Setup cost: ${step1TotalSetupEx} ex (${Math.round(prices.baseEx * 100) / 100} ex base + ${Math.round(setupOrbCost * 100) / 100} ex setup orb(s)); ${stepNotes}`;
      }
      if (normalSetupNote) {
        stepNotes = `${normalSetupNote}; ${stepNotes}`;
      }
      if (pStep.notesHint) {
        stepNotes = `${stepNotes} ${pStep.notesHint}`;
      }

      const mappedRejected = pStep.rejectedAlternatives?.map((r) => ({
        action: r.action,
        cost_exalted: r.costEx,
        hit_prob: r.hitProb,
        expected_remaining_ex: r.expectedRemainingEx,
        reason: r.reason,
      }));

      return {
        step: idx + 1,
        action: stepAction,
        cost_exalted: Math.round(pStep.costEx * 10) / 10,
        hit_prob: Math.round(pStep.hitProb * 10000) / 10000,
        ...(pStep.isUnionStep ? { is_union_step: true } : {}),
        ...(pStep.primaryTargetHitProb !== undefined ? { primary_target_hit_prob: pStep.primaryTargetHitProb } : {}),
        ...(pStep.perTargetHitProbs ? { per_target_hit_probs: pStep.perTargetHitProbs } : {}),
        ...(pStep.matchingWeight !== undefined ? { matching_weight: pStep.matchingWeight } : {}),
        ...(pStep.totalPoolWeight !== undefined ? { total_pool_weight: pStep.totalPoolWeight } : {}),
        ...(Object.keys(stepPriceBreakdown).length > 0 ? { price_breakdown: stepPriceBreakdown } : {}),
        ...(mappedRejected && mappedRejected.length > 0 ? { rejected_alternatives: mappedRejected } : {}),
        notes: stepNotes,
        recovery: {
          onHit,
          onMiss: pStep.onMissAction,
          bailoutNote,
        },
      };
    });

    const mechanicsUsed = [...ssp.mechanicsUsed];
    for (const rm of runeMechanics) {
      if (!mechanicsUsed.includes(rm)) mechanicsUsed.push(rm);
    }
    const sspNotes = [...ssp.provisionalNotes];
    appendUniqueNotes(sspNotes, runeSetupNotes);
    appendUniqueNotes(sspNotes, runeConflictNotes);
    appendUniqueNotes(sspNotes, aldurStrategyNotes);

    // Ensure an explicit Fracturing Orb step appears when recommended on the principal path
    // AND the item actually reaches >= 4 non-Desecrated modifiers before the step (PoE2 1.0 rule).
    const recommendsFractureOrb = Boolean(ssp.fracturingComparison?.recommended);
    if (recommendsFractureOrb && !steps.some((s) => /Fracturing Orb/i.test(s.action))) {
      const bf = ssp.fracturingComparison?.bestFractureState;
      const nonDesCount = bf?.nonDesecratedMods ?? 4;
      const keeperCount = bf?.keeperCount ?? 1;
      const lockProb = bf?.lockProb ?? keeperCount / Math.max(1, nonDesCount);
      const fracCost = Math.round((ssp.fracturingComparison?.fractureCostEx ?? prices.fractureOrbEx) * 10) / 10;
      // Count non-Desecrated mods guaranteed along the principal hit path before inserting.
      const insertAt = (() => {
        let nonDesSoFar = fracP + fracS;
        for (let i = 0; i < steps.length; i++) {
          const act = steps[i]!.action;
          const adds = act.split(/\s*->\s*/).filter((part) =>
            /Transmutation|Augmentation|Regal|Exalt|Essence/i.test(part),
          ).length - act.split(/\s*->\s*/).filter((part) => /Annulment/i.test(part)).length;
          nonDesSoFar += Math.max(0, adds + (/Alchemy/i.test(act) ? 3 : 0));
          if (nonDesSoFar >= 4 && i < steps.length - 1) return i + 1;
        }
        return -1;
      })();
      if (insertAt >= 1) {
        steps.splice(insertAt, 0, {
          step: insertAt + 1,
          action: `Fracturing Orb (requires >= ${nonDesCount} fracturable modifiers; locks 1 random mod)`,
          cost_exalted: fracCost,
          hit_prob: Math.round(lockProb * 10000) / 10000,
          price_breakdown: { fracturing_orb_ex: fracCost },
          notes: `PoE2 1.0 Fracturing Orb trigger: requires at least 4 non-Desecrated modifiers (Desecrated mods do NOT count toward the 4-mod minimum and cannot be fractured). Locks 1 random non-Desecrated modifier permanently (${keeperCount}-in-${nonDesCount} / ${(lockProb * 100).toFixed(1)}% keeper lock chance).`,
          recovery: {
            onHit: "Keeper modifier permanently Fractured — proceed to remaining steps without risk of losing it",
            onMiss: "Non-keeper modifier Fractured (cannot be undone) — restart on a fresh base",
            bailoutNote:
              buy !== null && buy > 0
                ? `Fracturing Orb cost ${fracCost} ex vs ${Math.round(bailout)} ex bailout cap.`
                : `Fracturing Orb cost ${fracCost} ex; verify item has >= 4 non-Desecrated modifiers before clicking.`,
          },
        });
        steps.forEach((s, i) => {
          s.step = i + 1;
        });
      } else {
        sspNotes.push(
          `Fracturing Orb Trigger (PoE2 1.0): Optimal policy uses Fracturing Orb on miss branches once >= ${nonDesCount} non-Desecrated modifiers exist (Desecrated mods do NOT count toward the 4-mod minimum; ${keeperCount}-in-${nonDesCount} / ${(lockProb * 100).toFixed(1)}% keeper lock chance; ${fracCost} ex per orb).`,
        );
      }
    }

    if (desecrateFinisher) {
      const baseTargetCount = ssp.targets.length;
      const clickCost =
        desecrateFinisher.boneCost + desecrateFinisher.necroCost + desecrateFinisher.lichCost + desecrateFinisher.echoesCost;
      const lichPrefix = desecrateFinisher.lichOmenName ? `${desecrateFinisher.lichOmenName} + ` : "";
      const necroLabel =
        desecrateFinisher.necroOmen === "sinistral_necromancy"
          ? " + Omen of Sinistral Necromancy"
          : desecrateFinisher.necroOmen === "dextral_necromancy"
            ? " + Omen of Dextral Necromancy"
            : "";
      const useEchoesSafe = desecrateFinisher.useEchoes && desecrateFinisher.hitProb < 1;
      const echoesLabel = useEchoesSafe ? " + Omen of Abyssal Echoes" : "";
      const desStepNum = steps.length + 1;
      const onHitText =
        input.astridCreativityEnabled && slotCapacity.available_crafted_mod_slots > 0
          ? `Item complete — ${slotCapacity.available_crafted_mod_slots} crafted modifier slot(s) usable via Astrid's Creativity (Socket-bound, Limited to: 1; cannot be overwritten while 2 crafted mods exist)`
          : "Item complete — divine/quality & sell";
      const onMissText = desecrateFinisher.useLightRetry
        ? `Omen of Light + Orb of Annulment (~${Math.round(desecrateFinisher.lightAnnulCost)} ex) to remove failed Desecrated modifier and retry Desecrate`
        : `Restart on fresh base (~${Math.round(ssp.optimalEvEx)} ex to rebuild ${baseTargetCount} base target${baseTargetCount === 1 ? "" : "s"} — cheaper than Omen of Light ${Math.round(desecrateFinisher.lightAnnulCost)} ex)`;
      const remEvDes = Math.max(0, expectedRaw - ssp.optimalEvEx);
      const bailoutNoteDes =
        buy !== null && buy > 0
          ? remEvDes > buy * 0.85
            ? `Remaining EV (~${Math.round(remEvDes)} ex) exceeds 85% of buy price (${Math.round(buy)} ex) — buy finished item instead.`
            : `Remaining EV ~${Math.round(remEvDes)} ex vs ${Math.round(bailout)} ex bailout cap — stop if cumulative spend crosses ${Math.round(bailout)} ex.`
          : `Remaining EV ~${Math.round(remEvDes)} ex; stop and re-evaluate if spend exceeds p80 (${Math.round(p80)} ex).`;

      const desBreakdown: Record<string, number> = { bone_ex: Math.round(desecrateFinisher.boneCost * 100) / 100 };
      if (desecrateFinisher.necroCost > 0) desBreakdown.necromancy_omen_ex = Math.round(desecrateFinisher.necroCost * 100) / 100;
      if (desecrateFinisher.lichCost > 0) desBreakdown.lich_omen_ex = Math.round(desecrateFinisher.lichCost * 100) / 100;
      if (useEchoesSafe && desecrateFinisher.echoesCost > 0) {
        desBreakdown.abyssal_echoes_ex = Math.round(desecrateFinisher.echoesCost * 100) / 100;
      }

      steps.push({
        step: desStepNum,
        action: `Desecrate (${lichPrefix}${desecrateFinisher.boneName}${necroLabel}${echoesLabel}) for "${desecrateFinisher.target}"`,
        cost_exalted: Math.round(clickCost * 10) / 10,
        hit_prob: Math.round(desecrateFinisher.hitProb * 10000) / 10000,
        price_breakdown: desBreakdown,
        notes: `~${(1 / desecrateFinisher.hitProb).toFixed(1)} attempts — Well of Souls 3-choice unveil without replacement${desecrateFinisher.lichOmenName ? ` + ${desecrateFinisher.lichOmenName}` : ""}${useEchoesSafe ? " + Abyssal Echoes reroll" : ""}${desecrateFinisher.estimatedWeights ? " (Desecrated weights estimated)" : ""}`,
        recovery: {
          onHit: onHitText,
          onMiss: onMissText,
          bailoutNote: bailoutNoteDes,
        },
      });
      if (!mechanicsUsed.includes("desecrate")) mechanicsUsed.push("desecrate");
      if (desecrateFinisher.lichOmenName && !mechanicsUsed.includes("desecrate_lich")) {
        mechanicsUsed.push("desecrate_lich");
      }
      if (desecrateFinisher.useLightRetry && !mechanicsUsed.includes("omen_of_light_annul")) {
        mechanicsUsed.push("omen_of_light_annul");
      }
      if (desecrateFinisher.estimatedWeights) {
        sspNotes.push(
          "Estimated Desecrated Odds: Bundled PoE2 1.0.0 data uses placeholder w=1 weights for Desecrated-only modifiers, so Desecrate unveil odds are estimated uniformly across eligible Desecrated-only modifiers on that side.",
        );
      }
    }

    const hasInfiniteStep = steps.some((s) => /Essence of the Infinite/i.test(s.action));
    if (hasInfiniteStep) {
      for (let k = 0; k < ssp.targets.length; k++) {
        const targetStr = ssp.targets[k]!;
        if (/\b(?:strength|dexterity|intelligence|str|dex|int)\b/i.test(targetStr)) {
          const inf = resolveInfiniteEssenceHitProb(input.pool, targetStr, "Greater Essence of the Infinite");
          if (inf.note && !sspNotes.includes(inf.note)) sspNotes.push(inf.note);
        }
      }
    }

    if (ssp.budgetGuardHit) {
      const budgetNote =
        "Solver hit the 1,500 ms CPU time budget while expanding crafting states; the returned route may be suboptimal or miss cheaper branches on a loaded machine.";
      if (!sspNotes.includes(budgetNote)) sspNotes.push(budgetNote);
    }

    if (steps.length === 0 && activeTargets.length > 0) {
      const reason = ssp.budgetGuardHit
        ? "Solver hit the 1,500 ms CPU time budget before constructing a complete step sequence; retry with fewer targets or less system load."
        : "Planner could not construct a valid crafting step sequence for this target combination.";
      const unreach = makeUnreachable(
        activeTargets.map((t) => ({
          target: t,
          reason,
        })),
      );
      return ssp.budgetGuardHit ? { ...unreach, solver_budget_hit: true } : unreach;
    }

    if (runeSetupSteps.length > 0 && steps.length > 0) {
      steps.unshift(...cloneRuneSetupSteps());
      steps.forEach((s, i) => {
        s.step = i + 1;
      });
    }

    return {
      base: input.pool.itemClass,
      ilvl: input.ilvl,
      targets: input.targets,
      reachable: true,
      starting_rarity: startingRarity,
      recommended_strategy: steps.map((s) => s.action).join(" -> "),
      steps,
      expected_cost_exalted: expected,
      p10_exalted: p10,
      p50_exalted: p50,
      p80_exalted: p80,
      p95_exalted: p95,
      ...(mcStandardError !== undefined ? { monte_carlo_standard_error_ex: mcStandardError } : {}),
      buy_exalted: buy,
      bailout_exalted: bailout,
      trade_vs_craft: verdict,
      sims: simCount,
      provenance: desecrateFinisher
        ? "exile-mcp SSP MDP + Well of Souls Desecrate hybrid solver (community-estimate weights)"
        : "exile-mcp SSP MDP + Monte Carlo solver (community-estimate weights)",
      prices_used: pricesUsed,
      solver: "ssp_mdp",
      sunk_cost_restart_ex: expected,
      mechanics_used: mechanicsUsed,
      ...(runeSetup.activeInfluences.length > 0 ? { active_influences: [...runeSetup.activeInfluences] } : {}),
      ...(requiredCraftingRunes.length > 0 ? { required_crafting_runes: requiredCraftingRunes } : {}),
      ...(aldurStrategyNotes.length > 0 ? { aldur_strategy_notes: aldurStrategyNotes } : {}),
      ...(fracInfo.resolved.length > 0
        ? { fractured_mods_applied: formatFracturedApplied(fracInfo.resolved, input.targets) }
        : {}),
      slot_capacity: slotCapacity,
      ...(ssp.catalystQuality !== undefined ? { catalyst_quality: ssp.catalystQuality } : {}),
      ...(ssp.openingComparison ? { opening_comparison: ssp.openingComparison } : {}),
      ...(ssp.fracturingComparison
        ? {
            fracturing_comparison:
              desecrateFinisher && ssp.fracturingComparison.recommended
                ? (() => {
                    const withoutEv = Math.round((expected + ssp.fracturingComparison.savingsEx) * 10) / 10;
                    const lockPct = ssp.fracturingComparison.bestFractureState
                      ? (ssp.fracturingComparison.bestFractureState.lockProb * 100).toFixed(1)
                      : "25.0";
                    const modCount = ssp.fracturingComparison.bestFractureState?.nonDesecratedMods ?? 4;
                    return {
                      ...ssp.fracturingComparison,
                      withFracturingEvEx: expected,
                      withoutFracturingEvEx: withoutEv,
                      summary: `Mid-craft Fracturing Orb at ${modCount} non-Desecrated modifiers (${lockPct}% lock chance) cuts EV from ${withoutEv} ex to ${expected} ex (saves ${ssp.fracturingComparison.savingsEx} ex; ${ssp.fracturingComparison.fractureCostEx} ex per orb).`,
                    };
                  })()
                : ssp.fracturingComparison,
          }
        : {}),
      ...(ssp.restartRecovery ? { restart_recovery: ssp.restartRecovery } : {}),
      ...(ssp.budgetGuardHit ? { solver_budget_hit: true } : {}),
      provisional_notes: sspNotes,
    };
  };

  const solveHybridBasePlusDesecrate = (opts: {
    budgetOnly?: boolean;
    preferEchoes?: boolean;
    simCount?: number;
    seedOffset?: number;
  }): CraftPlanResultExtended | null => {
    if (activeTargets.length < 2 || activeTargets.length > MAX_SSP_MDP_TARGETS) return null;
    let candidateIndices =
      desecrateOnlyIndices.length === 1
        ? [desecrateOnlyIndices[0]!]
        : activeTargets.map((_, idx) => idx);
    // Keep 4..6-target Desecrate hybrid sweep fast by picking the 2 rarest targets as Desecrate finisher candidates.
    if (activeTargets.length >= 4 && candidateIndices.length > 2) {
      candidateIndices = candidateIndices
        .map((idx) => {
          const o = computeCraftOdds({
            pool: input.pool,
            ilvl: input.ilvl,
            target: activeTargets[idx]!,
            lever: "exalt",
            existingGroups: fracInfo.blockedGroups,
            openPrefixes: availP,
            openSuffixes: availS,
            skipWarnings: true,
          });
          return { idx, p: o.hitProbability };
        })
        .sort((a, b) => a.p - b.p)
        .slice(0, 2)
        .map((x) => x.idx);
    }

    const satisfiedOrigTargets = input.targets.filter((_, idx) => fracInfo.satisfiedTargetIndices.has(idx));
    const essOrigSet = new Set(
      input.includeEssences === undefined && autoEssOrigIndices.length > 0
        ? autoEssOrigIndices
        : input.essenceTargetIndices ?? [],
    );
    const hasExplicitEssSubset =
      (input.includeEssences === undefined && autoEssOrigIndices.length > 0) ||
      (input.includeEssences === true && input.essenceTargetIndices != null);

    let bestHybrid: {
      totalEv: number;
      ssp: SspMdpResult;
      finisher: {
        target: string;
        side: AffixSide;
        boneName: string;
        boneCost: number;
        necroOmen: string | null;
        necroCost: number;
        lichOmenName: string | null;
        lichCost: number;
        useEchoes: boolean;
        echoesCost: number;
        hitProb: number;
        useLightRetry: boolean;
        lightAnnulCost: number;
        estimatedWeights: boolean;
        totalEvEx: number;
      };
    } | null = null;

    for (const d of candidateIndices) {
      const desTarget = activeTargets[d]!;
      const restTargets = activeTargets.filter((_, idx) => idx !== d);
      const restOrigIndices = activeOrigIndices.filter((_, idx) => idx !== d);

      const desProbe = computeCraftOdds({
        pool: input.pool,
        ilvl: input.ilvl,
        target: desTarget,
        lever: "preserved_bone",
        existingGroups: fracInfo.blockedGroups,
        openPrefixes: availP,
        openSuffixes: availS,
        skipWarnings: true,
      });
      const desAncientProbe =
        desProbe.hitProbability > 0
          ? desProbe
          : computeCraftOdds({
              pool: input.pool,
              ilvl: input.ilvl,
              target: desTarget,
              lever: "ancient_bone",
              existingGroups: fracInfo.blockedGroups,
              openPrefixes: availP,
              openSuffixes: availS,
              skipWarnings: true,
            });
      const desEligibleTiers = desAncientProbe.matchedTiers.filter((t) => {
        const fam = getTierExclusiveFamily(t.id);
        return !fam || !fracInfo.blockedFamilies.includes(fam);
      });
      if (desAncientProbe.hitProbability <= 0 || desEligibleTiers.length === 0) continue;

      const possibleSides = [...new Set(desEligibleTiers.map((t) => t.side))];
      const hybridTargets = [...satisfiedOrigTargets, ...restTargets];
      const remappedEssIndices: number[] = [];
      if (hasExplicitEssSubset) {
        restOrigIndices.forEach((origIdx, rIdx) => {
          if (essOrigSet.has(origIdx)) remappedEssIndices.push(satisfiedOrigTargets.length + rIdx);
        });
      }

      for (const sideD of possibleSides) {
        const resP = sideD === "prefix" ? 1 : 0;
        const resS = sideD === "suffix" ? 1 : 0;
        const baseSsp = solveCraftSspMdp({
          pool: input.pool,
          ilvl: input.ilvl,
          targets: hybridTargets,
          prices,
          includeEssences: effectiveIncludeEssences,
          includeForgemarks: input.includeForgemarks,
          forgemarkConfig: input.forgemarkConfig,
          serleTriumph: input.serleTriumph,
          astridCreativityEnabled: input.astridCreativityEnabled,
          essenceTargetIndices: hasExplicitEssSubset ? remappedEssIndices : undefined,
          fracturedMods: rawFractured,
          quality: input.quality,
          baseName: input.baseName,
          reserveOpenPrefixes: resP,
          reserveOpenSuffixes: resS,
          budgetOnly: opts.budgetOnly,
          catalystPrices,
          essencePrices,
          partialHitResaleEx: input.partialHitResaleEx,
          restart3To1: input.restart3To1,
          includeFlux: input.includeFlux,
          includeVoidFlux: input.includeVoidFlux,
          includeFracturingOrb: input.includeFracturingOrb,
          includeDesecrate: input.includeDesecrate,
          activeInfluences: runeSetup.activeInfluences,
          skipRuneSetupCost: true,
        });
        if (!baseSsp) continue;

        const baseTargetP = baseSsp.targetSides.filter((s) => s === "prefix").length;
        const baseTargetS = baseSsp.targetSides.filter((s) => s === "suffix").length;
        const needsNecro = sideD === "prefix" ? availS - baseTargetS > 0 : availP - baseTargetP > 0;
        const necroOmen = needsNecro
          ? sideD === "prefix"
            ? "sinistral_necromancy"
            : "dextral_necromancy"
          : null;
        const necroCost = needsNecro
          ? sideD === "prefix"
            ? prices.sinistralNecromancyEx
            : prices.dextralNecromancyEx
          : 0;
        const boneTiers: Array<"preserved" | "ancient"> = opts.budgetOnly ? ["preserved"] : ["preserved", "ancient"];
        const echoOpts: boolean[] = opts.budgetOnly
          ? [false]
          : opts.preferEchoes
            ? [true, false]
            : [false, true];
        const lichCandidates: Array<AbyssalLineageOmenSpec | null> = [null];
        if (!opts.budgetOnly && isAbyssalLineageOmenEligibleClass(input.pool.itemClass)) {
          const matchedLineages = new Set<string>();
          for (const dt of desEligibleTiers) {
            if (dt.side !== sideD) continue;
            const fullTier = input.pool.tiers.find((pt) => pt.id === dt.id);
            const lin = resolveTierAbyssalLineage(fullTier ?? dt);
            if (lin) matchedLineages.add(lin);
          }
          for (const spec of ABYSSAL_LINEAGE_OMEN_SPECS) {
            if (matchedLineages.has(spec.lineage)) {
              lichCandidates.push(spec);
            }
          }
        }

        for (const boneTier of boneTiers) {
          const boneName = getBoneName(input.pool.itemClass, boneTier);
          const boneCost = getBonePriceEx(input.pool.itemClass, boneTier, prices);
          const boneLever = boneTier === "ancient" ? "ancient_bone" : "preserved_bone";

          for (const lichSpec of lichCandidates) {
            const lichCost = lichSpec
              ? lichSpec.lineage === "ulaman"
                ? prices.sovereignOmenEx
                : lichSpec.lineage === "amanamu"
                  ? prices.liegeOmenEx
                  : prices.blackbloodedOmenEx
              : 0;
            const lichOmenName = lichSpec?.omenName ?? null;
            let baseNoEchoHitProb = 0;
            const orderedEchoOpts = echoOpts.includes(false) ? [false, ...echoOpts.filter((x) => x)] : echoOpts;
            for (const useEchoes of orderedEchoOpts) {
              if (useEchoes && baseNoEchoHitProb >= 1) continue;
              const echoesCost = useEchoes ? prices.abyssalEchoesEx : 0;
              const desOmens = [
                ...(necroOmen ? [necroOmen] : []),
                ...(lichSpec ? [lichSpec.omenKey] : []),
                ...(useEchoes ? ["abyssal_echoes"] : []),
              ];
              const desOdds = computeCraftOdds({
                pool: input.pool,
                ilvl: input.ilvl,
                target: desTarget,
                lever: boneLever,
                omens: desOmens,
                existingGroups: [...fracInfo.blockedGroups, ...baseSsp.targetGroups],
                openPrefixes: sideD === "prefix" ? 1 : 0,
                openSuffixes: sideD === "suffix" ? 1 : 0,
                skipWarnings: true,
              });
              if (!useEchoes) baseNoEchoHitProb = desOdds.hitProbability;
              const desHasUnblockedFamily = desOdds.matchedTiers.some((t) => {
                const fam = getTierExclusiveFamily(t.id);
                return !fam || !fracInfo.blockedFamilies.includes(fam);
              });
              if (desOdds.hitProbability <= 0 || !desHasUnblockedFamily) continue;

              const pDes = desOdds.hitProbability;
              const effectiveUseEchoes = useEchoes && pDes < 1;
              const clickCost = boneCost + necroCost + lichCost + (effectiveUseEchoes ? echoesCost : 0);
              const lightAnnulCost = prices.omenOfLightEx + prices.annulEx;
              const baseRetryEvEx =
                baseSsp.initialRemainingEx + (baseSsp.restartRecovery?.netRestartCostEx ?? baseSsp.restartCostEx);
              const useLightRetry = !opts.budgetOnly && lightAnnulCost < baseRetryEvEx;
              const retryCost = useLightRetry ? lightAnnulCost : baseRetryEvEx;
              const totalEv = baseSsp.optimalEvEx + (clickCost + (1 - pDes) * retryCost) / pDes;

              const shouldSelect = opts.preferEchoes
                ? !bestHybrid ||
                  (effectiveUseEchoes && !bestHybrid.finisher.useEchoes) ||
                  (effectiveUseEchoes === bestHybrid.finisher.useEchoes && totalEv < bestHybrid.totalEv)
                : !bestHybrid || totalEv < bestHybrid.totalEv;

              if (shouldSelect) {
                bestHybrid = {
                  totalEv,
                  ssp: baseSsp,
                  finisher: {
                    target: desTarget,
                    side: sideD,
                    boneName,
                    boneCost,
                    necroOmen,
                    necroCost,
                    lichOmenName,
                    lichCost,
                    useEchoes: effectiveUseEchoes,
                    echoesCost: effectiveUseEchoes ? echoesCost : 0,
                    hitProb: pDes,
                    useLightRetry,
                    lightAnnulCost,
                    estimatedWeights: Boolean(desOdds.desecratedWeightsEstimated),
                    totalEvEx: totalEv,
                  },
                };
              }
            }
          }
        }
      }
    }

    if (!bestHybrid) return null;
    return buildSspPlanParts(bestHybrid.ssp, opts.simCount ?? sims, opts.seedOffset ?? 0, bestHybrid.finisher, opts.budgetOnly);
  };

  const NON_BUDGET_ACTION_RE =
    /Perfect (?:Exalted|Chaos) Orb|Omen of Greater Exaltation|Omen of (?:Sinistral|Dextral) (?:Exaltation|Annulment|Erasure)|Omen of Whittling|Omen of Abyssal Echoes|Omen of Light|Catalysing Exaltation/i;

  const attachAlternatives = (
    primary: CraftPlanResultExtended,
    existingHybrid: CraftPlanResultExtended | null = null,
  ): CraftPlanResultExtended => {
    const altSims = Math.min(sims, 400);
    // Avoid duplicate or discarded hybrid solves: skip when Desecrate is disabled, and reuse an
    // already-computed hybrid plan when available (especially for Desecrated-only target sets).
    const detHybrid =
      input.includeDesecrate === false
        ? null
        : existingHybrid && existingHybrid.reachable !== false && existingHybrid.steps.length > 0
          ? existingHybrid
          : activeTargets.length >= 2 && activeTargets.length <= MAX_SSP_MDP_TARGETS
            ? solveHybridBasePlusDesecrate({ preferEchoes: true, simCount: altSims, seedOffset: 202 })
            : null;
    // The reported optimal route must never be costlier than an alternative we report alongside it,
    // but only adopt the hybrid when the guarded step sequence is actually valid.
    if (
      input.includeDesecrate !== false &&
      detHybrid &&
      detHybrid !== primary &&
      detHybrid.reachable !== false &&
      detHybrid.steps.length > 0 &&
      detHybrid.expected_cost_exalted < (primary.expected_cost_exalted ?? Infinity) &&
      guardPlan(input.pool, input.ilvl, detHybrid).validation.blocked === 0
    ) {
      primary = detHybrid;
    }
    const optEv = primary.expected_cost_exalted ?? 0;
    const optMaxStep = maxStepCostEx(primary.steps);
    const alts: CraftPlanAlternative[] = [
      {
        label: "optimal",
        summary: primary.recommended_strategy,
        expected_cost_exalted: primary.expected_cost_exalted,
        max_step_cost_ex: optMaxStep,
        steps: primary.steps,
      },
    ];

    // Skip redundant budget SSP solve when the primary SSP policy already uses only budget-legal actions.
    const primaryUsesNonBudgetStep = primary.steps.some((s) => NON_BUDGET_ACTION_RE.test(s.action));

    // Budget alternative: avoid Perfect Exalt/Chaos, Greater Exaltation, Sinistral/Dextral Exaltation, Whittling, Erasure, side-targeted Annul, Abyssal Echoes, Omen of Light, and costly catalysts (>50 ex per slam)
    let budgetCandidate: CraftPlanResultExtended | null = null;
    if (primary.solver === "ssp_mdp" && !primaryUsesNonBudgetStep && desecrateOnlyIndices.length === 0) {
      budgetCandidate = primary;
    } else if (activeTargets.length <= MAX_SSP_MDP_TARGETS && desecrateOnlyIndices.length === 0) {
      const budgetSsp = solveCraftSspMdp({
        pool: input.pool,
        ilvl: input.ilvl,
        targets: input.targets,
        prices,
        includeEssences: effectiveIncludeEssences ?? true,
        includeForgemarks: input.includeForgemarks,
        forgemarkConfig: input.forgemarkConfig,
        serleTriumph: input.serleTriumph,
        astridCreativityEnabled: input.astridCreativityEnabled,
        essenceTargetIndices:
          input.includeEssences === undefined && autoEssOrigIndices.length > 0
            ? autoEssOrigIndices
            : input.essenceTargetIndices,
        fracturedMods: rawFractured,
        quality: input.quality,
        baseName: input.baseName,
        budgetOnly: true,
        catalystPrices,
        essencePrices,
        partialHitResaleEx: input.partialHitResaleEx,
        restart3To1: input.restart3To1,
        includeFlux: input.includeFlux,
        includeVoidFlux: input.includeVoidFlux,
        includeFracturingOrb: input.includeFracturingOrb,
        includeDesecrate: input.includeDesecrate,
        activeInfluences: runeSetup.activeInfluences,
        skipRuneSetupCost: true,
      });
      if (budgetSsp) {
        budgetCandidate = buildSspPlanParts(budgetSsp, altSims, 101, undefined, true);
      }
    } else if (activeTargets.length >= 2 && activeTargets.length <= MAX_SSP_MDP_TARGETS && desecrateOnlyIndices.length === 1) {
      budgetCandidate = solveHybridBasePlusDesecrate({ budgetOnly: true, simCount: altSims, seedOffset: 101 });
    }

    const optimalIsCheapestNote = "Optimal route is already the lowest-EV full route; to spend less, drop the rarest target mod.";
    if (budgetCandidate && budgetCandidate.reachable !== false && budgetCandidate.steps.length > 0) {
      const bEv = budgetCandidate.expected_cost_exalted ?? 0;
      const bMaxStep = maxStepCostEx(budgetCandidate.steps);
      if (bEv > optEv + 0.05) {
        if (bMaxStep < optMaxStep - 0.5) {
          const settledCount = Math.max(1, input.targets.length - 1);
          alts.push({
            label: "budget",
            summary: `Low per-click cost (no expensive omens) — higher total restart EV than optimal for all ${input.targets.length} targets; recommended to settle at ${settledCount} mods on a tight budget`,
            expected_cost_exalted: bEv,
            max_step_cost_ex: bMaxStep,
            note: `Lower per-click spend (max ${bMaxStep} ex vs ${optMaxStep} ex optimal), but higher total restart EV (${bEv} ex vs ${optEv} ex) for all ${input.targets.length} targets; drop the rarest target mod on a tight budget.`,
            steps: budgetCandidate.steps,
          });
        } else {
          alts.push({
            label: "budget",
            summary: `${primary.recommended_strategy} — ${optimalIsCheapestNote}`,
            expected_cost_exalted: optEv,
            max_step_cost_ex: optMaxStep,
            note: optimalIsCheapestNote,
            steps: primary.steps,
          });
        }
      } else if (budgetCandidate.recommended_strategy === primary.recommended_strategy) {
        alts.push({
          label: "budget",
          summary: `${budgetCandidate.recommended_strategy} — ${optimalIsCheapestNote}`,
          expected_cost_exalted: bEv,
          max_step_cost_ex: bMaxStep,
          note: optimalIsCheapestNote,
          steps: budgetCandidate.steps,
        });
      } else {
        alts.push({
          label: "budget",
          summary: budgetCandidate.recommended_strategy,
          expected_cost_exalted: bEv,
          max_step_cost_ex: bMaxStep,
          note:
            bMaxStep < optMaxStep - 0.5
              ? `Low per-click cost (no expensive omens, max ${bMaxStep} ex vs ${optMaxStep} ex optimal) with <= optimal total EV.`
              : "Budget route without expensive omens.",
          steps: budgetCandidate.steps,
        });
      }
    } else {
      alts.push({
        label: "budget",
        summary: `${primary.recommended_strategy} — ${optimalIsCheapestNote}`,
        expected_cost_exalted: primary.expected_cost_exalted,
        max_step_cost_ex: optMaxStep,
        note: optimalIsCheapestNote,
        steps: primary.steps,
      });
    }

    // Deterministic / low-variance alternative: Essences + Abyssal Echoes Desecrate finisher
    let detAdded = false;
    if (detHybrid && detHybrid.reachable !== false && detHybrid.steps.length > 0) {
      alts.push({
        label: "deterministic",
        summary: detHybrid.recommended_strategy,
        expected_cost_exalted: detHybrid.expected_cost_exalted,
        max_step_cost_ex: maxStepCostEx(detHybrid.steps),
        steps: detHybrid.steps,
      });
      detAdded = true;
    }
    if (!detAdded) {
      alts.push({
        label: "deterministic",
        summary: primary.recommended_strategy,
        expected_cost_exalted: primary.expected_cost_exalted,
        max_step_cost_ex: optMaxStep,
        steps: primary.steps,
      });
    }

    // Endgame finisher summary (`finishers.ts` & `chance.ts`): Artificer's Orb, Quality, Liquid Emotion, Divine Orb, Hinekora's Lock, Vaal Orb, Omen of Sanctification, Orb of Chance.
    const fc = input.finisherConfig;
    const itemValEx = Math.max(0, fc?.itemValueEx ?? (primary.expected_cost_exalted || prices.baseEx));
    const auxiliary = computeAuxiliaryFinisherSteps({
      itemClass: input.pool.itemClass,
      currentSockets: fc?.currentSockets,
      maxSockets: fc?.maxSockets,
      currentQuality: fc?.currentQuality,
      targetQuality: fc?.targetQuality ?? catalystQuality,
      artificerOrbEx: prices.artificerOrbEx,
      liquidEmotionName: fc?.liquidEmotionName,
      liquidEmotionEx: fc?.liquidEmotionEx,
    });
    const divineSummary =
      fc?.divineTargets && fc.divineTargets.length > 0
        ? computeDivineRollEv(fc.divineTargets, prices.divineEx, {
            useOmenOfTheBlessed: fc.useOmenOfTheBlessed,
          })
        : undefined;
    const lockSummary = fc?.lockConfig
      ? computeHinekoraLockEv({
          itemValueEx: itemValEx,
          lockCostEx: prices.hinekoraLockEx,
          actionCostEx: fc.lockConfig.actionCostEx ?? prices.vaalEx,
          resetCostEx: fc.lockConfig.resetCostEx ?? prices.divineEx,
          failLossEx: fc.lockConfig.failLossEx,
          hitValueEx: fc.lockConfig.hitValueEx,
          successProb: fc.lockConfig.successProb,
        })
      : undefined;
    const vaalPlain = computeVaalCorruptionSummary({
      itemClass: input.pool.itemClass,
      itemValueEx: itemValEx,
      vaalEx: prices.vaalEx,
    });
    const sanctification = computeSanctificationSummary({
      itemValueEx: itemValEx,
      omenEx: prices.sanctificationEx,
      divineEx: prices.divineEx,
    });
    const wantsChance =
      Boolean(fc?.chanceUniqueConfig) ||
      input.targets.some((t) => /\bchance\s+orb\b|\borb\s+of\s+chance\b|\bchance\s+to\s+unique\b/i.test(t));
    const chanceOrbSummary = wantsChance
      ? computeChanceOrbEv({
          baseCostEx: prices.baseEx,
          chanceOrbEx: prices.chanceOrbEx,
          omenOfChanceEx: prices.omenOfChanceEx,
          hitProb: fc?.chanceUniqueConfig?.hitProb ?? 0.01,
          uniqueName: fc?.chanceUniqueConfig?.uniqueName,
          uniqueMarketEx: fc?.chanceUniqueConfig?.uniqueMarketEx,
        })
      : undefined;

    const finisherNotes: string[] = [
      "Complete Artificer's Orb sockets, Quality, and any Divine Orb roll optimization before Vaal Orb corruption or Omen of Sanctification.",
    ];
    if (divineSummary?.expectedCostEx != null) {
      finisherNotes.push(
        `Divine Orb target roll probability ${(divineSummary.singleRollProb * 100).toFixed(2)}% (~${divineSummary.expectedDivines?.toFixed(1) ?? "?"} attempts, ~${Math.round(divineSummary.expectedCostEx)} ex).`,
      );
    }
    if (lockSummary) {
      finisherNotes.push(
        lockSummary.shouldUseLock
          ? `Hinekora's Lock beats blind slamming (saves ${Math.round(lockSummary.evAdvantageEx ?? 0)} ex).`
          : "Blind slam beats Hinekora's Lock at the supplied item value.",
      );
    }
    if (chanceOrbSummary) {
      finisherNotes.push(chanceOrbSummary.mechanicsNote);
    }

    const finisherSummary: CraftPlanFinisherSummary = {
      auxiliary,
      ...(divineSummary ? { divine: divineSummary } : {}),
      ...(lockSummary ? { hinekora_lock: lockSummary } : {}),
      vaal: vaalPlain,
      sanctification,
      ...(chanceOrbSummary ? { chance_orb: chanceOrbSummary } : {}),
      notes: finisherNotes,
    };

    return {
      ...primary,
      alternatives: alts,
      finisher_summary: finisherSummary,
    };
  };

  const ssp =
    desecrateOnlyIndices.length <= 1 && activeTargets.length <= MAX_SSP_MDP_TARGETS
      ? solveCraftSspMdp({
          pool: input.pool,
          ilvl: input.ilvl,
          targets: input.targets,
          prices,
          includeEssences: effectiveIncludeEssences,
          includeForgemarks: input.includeForgemarks,
          forgemarkConfig: input.forgemarkConfig,
          serleTriumph: input.serleTriumph,
          astridCreativityEnabled: input.astridCreativityEnabled,
          essenceTargetIndices:
            input.includeEssences === undefined && autoEssOrigIndices.length > 0
              ? autoEssOrigIndices
              : input.essenceTargetIndices,
          fracturedMods: rawFractured,
          quality: input.quality,
          baseName: input.baseName,
          catalystPrices,
          essencePrices,
          partialHitResaleEx: input.partialHitResaleEx,
          restart3To1: input.restart3To1,
          includeFlux: input.includeFlux,
          includeVoidFlux: input.includeVoidFlux,
          includeFracturingOrb: input.includeFracturingOrb,
          includeDesecrate: input.includeDesecrate,
          activeInfluences: runeSetup.activeInfluences,
          skipRuneSetupCost: true,
        })
      : null;

  // Evaluate SSP MDP + Desecrate finisher hybrid when Desecrated-only target or as fallback
  const hybridDesecratePlan =
    desecrateOnlyIndices.length === 1 || (!ssp && activeTargets.length >= 2 && activeTargets.length <= MAX_SSP_MDP_TARGETS)
      ? solveHybridBasePlusDesecrate({ simCount: sims, seedOffset: 0 })
      : null;

  if (ssp) {
    const built = buildSspPlanParts(ssp, sims, 0);
    if (built.reachable !== false) {
      if (
        desecrateOnlyIndices.length === 1 &&
        hybridDesecratePlan &&
        hybridDesecratePlan.reachable !== false &&
        hybridDesecratePlan.expected_cost_exalted < built.expected_cost_exalted
      ) {
        return attachAlternatives(hybridDesecratePlan, hybridDesecratePlan);
      }
      return attachAlternatives(built, hybridDesecratePlan);
    }
    return built;
  }

  if (desecrateOnlyIndices.length === 1) {
    if (hybridDesecratePlan && hybridDesecratePlan.reachable !== false) {
      return attachAlternatives(hybridDesecratePlan, hybridDesecratePlan);
    }
    return makeUnreachable([
      {
        target: activeTargets[desecrateOnlyIndices[0]!]!,
        reason: "Desecrated-only modifier cannot fit alongside the remaining base targets.",
      },
    ]);
  }

  // Fallback heuristic sequential planner + Annul-recovery Monte Carlo (for 5..6 remaining targets)
  const heuristicMechanics = new Set<string>();
  const usedGroups: string[] = [...fracInfo.blockedGroups];
  const resolvedCatQuality = catalystQuality ?? 20;

  interface HeuristicTargetOption {
    origIdx: number;
    target: string;
    side: AffixSide;
    group: string;
    magicEssence: MatchedEssenceResult | null;
    magicEssProb: number;
    magicEssCost: number;
    magicEssEv: number;
    rareEssence: MatchedEssenceResult | null;
    bestExaltEv: number;
    bestExaltProb: number;
  }

  const probeOptions: HeuristicTargetOption[] = [];
  for (let k = 0; k < activeTargets.length; k++) {
    const target = activeTargets[k]!;
    const allowEss = essenceAllowedByActiveIdx.get(k) === true;

    const odds = computeCraftOdds({
      pool: input.pool,
      ilvl: input.ilvl,
      target,
      lever: "exalt",
      existingGroups: fracInfo.blockedGroups,
      openPrefixes: availP,
      openSuffixes: availS,
      skipWarnings: true,
    });
    const bestGreater = computeCraftOdds({
      pool: input.pool,
      ilvl: input.ilvl,
      target,
      lever: "exalt_greater",
      existingGroups: fracInfo.blockedGroups,
      openPrefixes: availP,
      openSuffixes: availS,
      skipWarnings: true,
    });
    const bestPerf = computeCraftOdds({
      pool: input.pool,
      ilvl: input.ilvl,
      target,
      lever: "exalt_perfect",
      existingGroups: fracInfo.blockedGroups,
      openPrefixes: availP,
      openSuffixes: availS,
      skipWarnings: true,
    });

    let magicEss =
      allowEss && !isFracturedStart
        ? findMatchingEssences({
            itemClass: input.pool.itemClass,
            target,
            pool: input.pool,
            mechanisms: ["magic_to_rare"],
          }).exactMatches[0] ?? null
        : null;
    let magicEssProb = 1;
    if (magicEss && magicEss.essence.family === "Infinite") {
      const inf = resolveInfiniteEssenceHitProb(input.pool, target, magicEss.essence.name);
      if (inf.hitProb <= 0) magicEss = null;
      else magicEssProb = inf.hitProb;
    }
    let rareEss = allowEss
      ? findMatchingEssences({
          itemClass: input.pool.itemClass,
          target,
          pool: input.pool,
          mechanisms: ["rare_replace", "rare_replace_fractured"],
        }).exactMatches[0] ?? null
      : null;
    if (rareEss && rareEss.essence.family === "Infinite") {
      const inf = resolveInfiniteEssenceHitProb(input.pool, target, rareEss.essence.name);
      if (inf.hitProb <= 0) rareEss = null;
    }

    const tier = odds.matchedTiers[0] ?? bestPerf.matchedTiers[0];
    const side: AffixSide = tier
      ? tier.side
      : magicEss
        ? magicEss.rule.side === "both"
          ? "prefix"
          : magicEss.rule.side
        : rareEss
          ? rareEss.rule.side === "both"
            ? "suffix"
            : rareEss.rule.side
          : "prefix";
    const group = tier
      ? tier.group
      : magicEss
        ? `essence:${magicEss.essence.family.toLowerCase()}`
        : rareEss
          ? `essence:${rareEss.essence.family.toLowerCase()}`
          : "";

    const bestProb = Math.max(odds.hitProbability, bestGreater.hitProbability, bestPerf.hitProbability);
    const step1Pen = prices.baseEx + prices.alchemyEx;
    const step1Ev = (p: number, orbCost: number): number => (p > 0 ? (orbCost + (1 - p) * step1Pen) / p : Infinity);
    const bestExaltEv = Math.min(
      step1Ev(odds.hitProbability, prices.exaltEx),
      step1Ev(bestGreater.hitProbability, prices.greaterExaltEx),
      step1Ev(bestPerf.hitProbability, prices.perfectExaltEx),
    );

    const magicEssCost = magicEss
      ? getEssencePriceEx(magicEss.essence.name, magicEss.essence.tier, prices, essencePrices)
      : Infinity;
    const magicEssEv =
      magicEss && magicEssProb > 0
        ? (magicEssCost + (1 - magicEssProb) * (prices.baseEx + prices.alchemyEx)) / magicEssProb
        : Infinity;

    probeOptions.push({
      origIdx: activeOrigIndices[k]!,
      target,
      side,
      group,
      magicEssence: magicEss,
      magicEssProb,
      magicEssCost,
      magicEssEv,
      rareEssence: rareEss,
      bestExaltEv: bestExaltEv,
      bestExaltProb: bestProb,
    });
  }

  // Order targets smartly:
  // 1) Best Magic-to-Rare Essence (if non-fractured start and it's cheaper than Exalting or target is Essence-exclusive).
  //    If any target is Essence-exclusive (bestExaltProb <= 0), reserve the single Essence slot for it rather than burning it on a pool-rollable mod!
  // 2) Non-Essence-exclusive targets sorted hardest (lowest hit probability) first
  // 3) Rare-replace Essence targets placed after at least 1 mod exists on the item
  const hasAnyEssenceExclusive = probeOptions.some((o) => o.bestExaltProb <= 0);
  let chosenMagicFirstIdx = -1;
  if (!isFracturedStart) {
    let bestEssScore = Infinity;
    let bestEssExaltProb = Infinity;
    for (let i = 0; i < probeOptions.length; i++) {
      const opt = probeOptions[i]!;
      if (!opt.magicEssence) continue;
      if (hasAnyEssenceExclusive && opt.bestExaltProb > 0) continue;
      if (opt.bestExaltProb <= 0 || opt.magicEssEv < opt.bestExaltEv) {
        if (
          opt.magicEssEv < bestEssScore - 1e-6 ||
          (Math.abs(opt.magicEssEv - bestEssScore) <= 1e-6 && opt.bestExaltProb < bestEssExaltProb)
        ) {
          bestEssScore = opt.magicEssEv;
          bestEssExaltProb = opt.bestExaltProb;
          chosenMagicFirstIdx = i;
        }
      }
    }
  }

  const orderedOptions: HeuristicTargetOption[] = [];
  if (chosenMagicFirstIdx >= 0) {
    orderedOptions.push(probeOptions[chosenMagicFirstIdx]!);
  }
  const rareEssDeferred: HeuristicTargetOption[] = [];
  const normalPoolOpts: HeuristicTargetOption[] = [];
  for (let i = 0; i < probeOptions.length; i++) {
    if (i === chosenMagicFirstIdx) continue;
    const opt = probeOptions[i]!;
    if (opt.rareEssence && (opt.bestExaltProb <= 0 || prices.perfectEssenceEx + prices.dextralCrystallisationEx < opt.bestExaltEv)) {
      rareEssDeferred.push(opt);
    } else {
      normalPoolOpts.push(opt);
    }
  }
  // Hunt highest Step-1 EV (hardest/most expensive mod to roll from scratch) first on a cheap fresh base
  normalPoolOpts.sort((a, b) => b.bestExaltEv - a.bestExaltEv || a.bestExaltProb - b.bestExaltProb || a.origIdx - b.origIdx);
  orderedOptions.push(...normalPoolOpts);
  // Insert rare-replace Essence targets right after the first mod (or at the end if all others are rare-replace)
  if (rareEssDeferred.length > 0) {
    const insertAt = Math.min(orderedOptions.length, Math.max(1, orderedOptions.length - 1));
    orderedOptions.splice(insertAt, 0, ...rareEssDeferred);
  }

  interface PlannedStepSpec {
    target: string;
    side: AffixSide;
    kind: "exalt" | "magic_essence" | "rare_essence";
    p: number;
    cost: number;
    stepEv: number;
    missJunkPProb: number;
    /** Better orb/omen choice when re-rolling this target with existing keepers (missPenalty = recoveryCost). */
    recoveryP?: number;
    recoveryCost?: number;
    recoveryMissJunkPProb?: number;
    essenceName?: string;
    essenceModText?: string;
    rareNeedsPad?: boolean;
  }

  const steps: CraftPlanStepExtended[] = [];
  const stepMeta: Array<{
    stepEv: number;
    openAfter: number;
    openP: number;
    openS: number;
    lockedP: number;
    lockedS: number;
    side: AffixSide;
    isLast: boolean;
  }> = [];
  const plannedSpecs: PlannedStepSpec[] = [];

  let openP = availP;
  let openS = availS;
  let lockedP = fracP;
  let lockedS = fracS;
  let usedEssence = false;
  let guaranteedNonFracP = 0;
  let guaranteedNonFracS = 0;
  let guaranteedUnknown = 0;
  let startingRarity: "normal" | "magic" | "rare" = isFracturedStart ? "rare" : "rare";

  const recoveryCost = Math.min(
    prices.whittlingEx + prices.chaosEx,
    prices.sinistralErasureEx + prices.chaosEx,
    prices.dextralErasureEx + prices.chaosEx,
    Math.min(prices.sinistralAnnulEx, prices.dextralAnnulEx) + prices.annulEx,
  );

  for (let i = 0; i < orderedOptions.length; i++) {
    const opt = orderedOptions[i]!;
    const target = opt.target;

    // 1) Magic-to-Rare Essence at Step 1 (only when selected by chosenMagicFirstIdx so Essence-exclusive targets are never starved)
    if (i === 0 && chosenMagicFirstIdx >= 0 && !isFracturedStart && !usedEssence && opt.magicEssence) {
      const essSide: AffixSide = opt.magicEssence.rule.side === "both" ? opt.side : opt.magicEssence.rule.side;
      const slotAvail = essSide === "prefix" ? openP > 0 : openS > 0;
      if (slotAvail && (opt.bestExaltProb <= 0 || opt.magicEssEv < opt.bestExaltEv)) {
        usedEssence = true;
        startingRarity = "normal";
        heuristicMechanics.add("essence_greater");
        if (opt.group) usedGroups.push(opt.group);
        if (essSide === "prefix") {
          openP = Math.max(0, openP - 1);
          lockedP++;
          guaranteedNonFracP++;
        } else {
          openS = Math.max(0, openS - 1);
          lockedS++;
          guaranteedNonFracS++;
        }
        // Orb of Transmutation adds 1 unknown-side mod before Greater Essence upgrades Magic -> Rare
        guaranteedUnknown++;

        const actionName = `Orb of Transmutation -> ${opt.magicEssence.essence.name} ("${opt.magicEssence.rule.modText}")`;
        plannedSpecs.push({
          target,
          side: essSide,
          kind: "magic_essence",
          p: opt.magicEssProb,
          cost: opt.magicEssCost,
          stepEv: opt.magicEssEv,
          missJunkPProb: 0.5,
          essenceName: opt.magicEssence.essence.name,
          essenceModText: opt.magicEssence.rule.modText,
        });
        stepMeta.push({
          stepEv: opt.magicEssEv,
          openAfter: openP + openS,
          openP,
          openS,
          lockedP,
          lockedS,
          side: essSide,
          isLast: false,
        });
        steps.push({
          step: steps.length + 1,
          action: actionName,
          cost_exalted: opt.magicEssCost,
          hit_prob: Math.round(opt.magicEssProb * 10000) / 10000,
          notes:
            opt.magicEssProb < 1
              ? `~${(1 / opt.magicEssProb).toFixed(1)} attempts — Orb of Transmutation upgrades Normal -> Magic before Magic-only Essence (skip Transmute if starting on a Magic base)`
              : "Orb of Transmutation upgrades Normal -> Magic before Magic-only Essence (skip Transmute if starting on a Magic base)",
        });

        // If all open affix slots are required by the target list (e.g. 6-target craft),
        // Transmute -> Greater Essence creates 2 mods (1 target + 1 random Magic mod), leaving only 4 slots.
        // Emit an explicit Orb of Annulment step to remove the random Magic mod before filling remaining slots.
        if (activeTargets.length >= availP + availS && guaranteedUnknown > 0) {
          guaranteedUnknown--;
          heuristicMechanics.add("annul");
          stepMeta.push({
            stepEv: prices.annulEx * 2 + prices.baseEx,
            openAfter: openP + openS,
            openP,
            openS,
            lockedP,
            lockedS,
            side: essSide,
            isLast: false,
          });
          steps.push({
            step: steps.length + 1,
            action: "Orb of Annulment",
            cost_exalted: prices.annulEx,
            hit_prob: 0.5,
            notes:
              "2.0 attempts — removes the random Magic mod created by Orb of Transmutation while keeping the Essence mod so all remaining slots fit (restart on miss)",
          });
        }
        continue;
      }
    }

    // 2) Rare-replace Essence (Perfect / Corrupted Essence + Crystallisation Omen)
    if (!usedEssence && opt.rareEssence && (opt.bestExaltProb <= 0 || prices.perfectEssenceEx + prices.dextralCrystallisationEx < opt.bestExaltEv)) {
      const essSide: AffixSide = opt.rareEssence.rule.side === "both" ? opt.side : opt.rareEssence.rule.side;
      const slotAvail = essSide === "prefix" ? openP > 0 : openS > 0;
      if (slotAvail) {
        usedEssence = true;
        heuristicMechanics.add("essence_perfect");
        if (opt.group) usedGroups.push(opt.group);

        const isPrefixEss = essSide === "prefix";
        const crystOmen = isPrefixEss ? "Omen of Sinistral Crystallisation" : "Omen of Dextral Crystallisation";
        const crystCost = isPrefixEss ? prices.sinistralCrystallisationEx : prices.dextralCrystallisationEx;
        const hasRemovableOnSide = (isPrefixEss ? guaranteedNonFracP : guaranteedNonFracS) + guaranteedUnknown > 0;
        const padSideOmen = isPrefixEss ? "Omen of Sinistral Exaltation" : "Omen of Dextral Exaltation";
        const padSideCost = isPrefixEss ? prices.sinistralExaltEx : prices.dextralExaltEx;
        const needsPadOrb = !hasRemovableOnSide;
        const stepEssCost = getEssencePriceEx(opt.rareEssence.essence.name, opt.rareEssence.essence.tier, prices, essencePrices);
        const stepCost = stepEssCost + crystCost + (needsPadOrb ? padSideCost + prices.exaltEx : 0);

        const actionName = needsPadOrb
          ? `${padSideOmen} + Exalted Orb -> ${crystOmen} + ${opt.rareEssence.essence.name} ("${opt.rareEssence.rule.modText}")`
          : `${crystOmen} + ${opt.rareEssence.essence.name} ("${opt.rareEssence.rule.modText}")`;

        if (isPrefixEss) {
          openP = Math.max(0, openP - 1);
          lockedP++;
          guaranteedNonFracP++;
        } else {
          openS = Math.max(0, openS - 1);
          lockedS++;
          guaranteedNonFracS++;
        }

        plannedSpecs.push({
          target,
          side: essSide,
          kind: "rare_essence",
          p: 1,
          cost: stepCost,
          stepEv: stepCost,
          missJunkPProb: isPrefixEss ? 1 : 0,
          essenceName: opt.rareEssence.essence.name,
          essenceModText: opt.rareEssence.rule.modText,
          rareNeedsPad: needsPadOrb,
        });
        stepMeta.push({
          stepEv: stepCost,
          openAfter: openP + openS,
          openP,
          openS,
          lockedP,
          lockedS,
          side: essSide,
          isLast: false,
        });
        steps.push({
          step: steps.length + 1,
          action: actionName,
          cost_exalted: stepCost,
          hit_prob: 1,
          notes: needsPadOrb
            ? `Pads a disposable ${essSide} then safely replaces it with ${opt.rareEssence.essence.name} (100% deterministic)`
            : `Guaranteed replacement via ${crystOmen} + ${opt.rareEssence.essence.name} (1.0 attempts)`,
        });
        continue;
      }
    }

    // 3) Standard Exalt / Side-Targeted Omen / Catalysing Exaltation candidates
    const candidates: Array<{
      name: string;
      mech: string;
      lever: string;
      omens?: string[];
      catalyst?: string;
      cost: number;
    }> = [
      { name: "Exalted Orb", mech: "exalt", lever: "exalt", cost: prices.exaltEx },
      { name: "Greater Exalted Orb (lvl >= 35)", mech: "exalt_greater", lever: "exalt_greater", cost: prices.greaterExaltEx },
      { name: "Perfect Exalted Orb (lvl >= 50)", mech: "exalt_perfect", lever: "exalt_perfect", cost: prices.perfectExaltEx },
      { name: "Omen of Sinistral Exaltation + Exalted Orb", mech: "sinistral_exaltation", lever: "exalt", omens: ["sinistral_exaltation"], cost: prices.sinistralExaltEx + prices.exaltEx },
      { name: "Omen of Sinistral Exaltation + Greater Exalted Orb (lvl >= 35)", mech: "sinistral_exaltation", lever: "exalt_greater", omens: ["sinistral_exaltation"], cost: prices.sinistralExaltEx + prices.greaterExaltEx },
      { name: "Omen of Sinistral Exaltation + Perfect Exalted Orb (lvl >= 50)", mech: "sinistral_exaltation", lever: "exalt_perfect", omens: ["sinistral_exaltation"], cost: prices.sinistralExaltEx + prices.perfectExaltEx },
      { name: "Omen of Dextral Exaltation + Exalted Orb", mech: "dextral_exaltation", lever: "exalt", omens: ["dextral_exaltation"], cost: prices.dextralExaltEx + prices.exaltEx },
      { name: "Omen of Dextral Exaltation + Greater Exalted Orb (lvl >= 35)", mech: "dextral_exaltation", lever: "exalt_greater", omens: ["dextral_exaltation"], cost: prices.dextralExaltEx + prices.greaterExaltEx },
      { name: "Omen of Dextral Exaltation + Perfect Exalted Orb (lvl >= 50)", mech: "dextral_exaltation", lever: "exalt_perfect", omens: ["dextral_exaltation"], cost: prices.dextralExaltEx + prices.perfectExaltEx },
    ];

    if (isJewelry && resolvedCatQuality > 0) {
      const probe = computeCraftOdds({
        pool: input.pool,
        ilvl: input.ilvl,
        target,
        lever: "exalt_perfect",
        existingGroups: usedGroups,
        openPrefixes: openP,
        openSuffixes: openS,
        skipWarnings: true,
      });
      const targetSide = probe.matchedTiers[0]?.side;
      const sideOmen =
        targetSide === "prefix" && openP > 0 && openS > 0
          ? "sinistral_exaltation"
          : targetSide === "suffix" && openS > 0 && openP > 0
            ? "dextral_exaltation"
            : null;
      const bestCat = findBestCatalystForTarget({
        pool: input.pool,
        ilvl: input.ilvl,
        target,
        lever: "exalt_perfect",
        sideOmen,
        quality: resolvedCatQuality,
        existingGroups: usedGroups,
        openPrefixes: openP,
        openSuffixes: openS,
        skipWarnings: true,
      });
      if (bestCat) {
        const sideLabel =
          sideOmen === "sinistral_exaltation"
            ? "Omen of Sinistral Exaltation + "
            : sideOmen === "dextral_exaltation"
              ? "Omen of Dextral Exaltation + "
              : "";
        const sideCost = sideOmen ? (sideOmen === "sinistral_exaltation" ? prices.sinistralExaltEx : prices.dextralExaltEx) : 0;
        const omens = sideOmen ? [sideOmen, "catalysing_exaltation"] : ["catalysing_exaltation"];
        const catConsumeCost = resolvedCatQuality * getCatalystUnitPriceEx(bestCat.catalyst.id, catalystPrices);
        const catBaseCost = prices.catalysingEx + sideCost + catConsumeCost;
        candidates.push(
          {
            name: `Omen of Catalysing Exaltation (${bestCat.catalyst.name}, ${resolvedCatQuality}% quality) + ${sideLabel}Exalted Orb`,
            mech: "catalysing_exaltation",
            lever: "exalt",
            omens,
            catalyst: bestCat.catalyst.id,
            cost: catBaseCost + prices.exaltEx,
          },
          {
            name: `Omen of Catalysing Exaltation (${bestCat.catalyst.name}, ${resolvedCatQuality}% quality) + ${sideLabel}Greater Exalted Orb (lvl >= 35)`,
            mech: "catalysing_exaltation",
            lever: "exalt_greater",
            omens,
            catalyst: bestCat.catalyst.id,
            cost: catBaseCost + prices.greaterExaltEx,
          },
          {
            name: `Omen of Catalysing Exaltation (${bestCat.catalyst.name}, ${resolvedCatQuality}% quality) + ${sideLabel}Perfect Exalted Orb (lvl >= 50)`,
            mech: "catalysing_exaltation",
            lever: "exalt_perfect",
            omens,
            catalyst: bestCat.catalyst.id,
            cost: catBaseCost + prices.perfectExaltEx,
          },
        );
      }
    }

    let best: {
      name: string;
      mech: string;
      lever: string;
      omens?: string[];
      p: number;
      cost: number;
      ev: number;
      group: string;
      side: AffixSide;
    } = {
      name: "Exalted Orb",
      mech: "exalt",
      lever: "exalt",
      p: 0,
      cost: prices.exaltEx,
      ev: Infinity,
      group: opt.group,
      side: opt.side,
    };

    const missPenalty = i === 0 && !isFracturedStart ? prices.baseEx + prices.alchemyEx : recoveryCost;
    let bestRecovery: {
      p: number;
      cost: number;
      ev: number;
      missJunkPProb: number;
    } | null = null;
    for (const c of candidates) {
      const r = computeCraftOdds({
        pool: input.pool,
        ilvl: input.ilvl,
        target,
        lever: c.lever,
        omens: c.omens,
        catalyst: c.catalyst,
        quality: c.catalyst ? resolvedCatQuality : undefined,
        existingGroups: usedGroups,
        openPrefixes: openP,
        openSuffixes: openS,
        skipWarnings: true,
      });
      if (r.hitProbability <= 0) continue;
      const usedSin = Boolean(c.omens?.includes("sinistral_exaltation"));
      const usedDex = Boolean(c.omens?.includes("dextral_exaltation"));
      const mJunkP =
        usedSin || openS <= 0
          ? 1
          : usedDex || openP <= 0
            ? 0
            : estimatePrefixWeightShare(input.pool, input.ilvl, c.lever, usedGroups);

      const ev = (c.cost + (1 - r.hitProbability) * missPenalty) / r.hitProbability;
      if (ev < best.ev) {
        best = {
          name: c.name,
          mech: c.mech,
          lever: c.lever,
          omens: c.omens,
          p: r.hitProbability,
          cost: c.cost,
          ev,
          group: r.matchedTiers[0]?.group ?? opt.group,
          side: r.matchedTiers[0]?.side ?? opt.side,
        };
      }
      const recEv = (c.cost + (1 - r.hitProbability) * recoveryCost) / r.hitProbability;
      if (!bestRecovery || recEv < bestRecovery.ev) {
        bestRecovery = { p: r.hitProbability, cost: c.cost, ev: recEv, missJunkPProb: mJunkP };
      }
    }

    if (best.p <= 0) {
      return makeUnreachable(
        slotOverflowTargets.length > 0
          ? slotOverflowTargets
          : [
              {
                target,
                reason: `No reachable candidates in step ${i + 1} (${openP}P/${openS}S open after prior targets/fractured mods).`,
              },
            ],
        [],
        [...heuristicMechanics],
      );
    }

    heuristicMechanics.add(best.mech);
    if (best.group) usedGroups.push(best.group);
    const usedSinistral = Boolean(best.omens?.includes("sinistral_exaltation"));
    const usedDextral = Boolean(best.omens?.includes("dextral_exaltation"));
    const missJunkPProb =
      usedSinistral || openS <= 0
        ? 1
        : usedDextral || openP <= 0
          ? 0
          : estimatePrefixWeightShare(input.pool, input.ilvl, best.lever, usedGroups);

    if (best.side === "prefix") {
      openP = Math.max(0, openP - 1);
      lockedP++;
      guaranteedNonFracP++;
    } else {
      openS = Math.max(0, openS - 1);
      lockedS++;
      guaranteedNonFracS++;
    }

    const stepEv = best.ev;
    plannedSpecs.push({
      target,
      side: best.side,
      kind: "exalt",
      p: best.p,
      cost: best.cost,
      stepEv,
      missJunkPProb,
      ...(bestRecovery
        ? {
            recoveryP: bestRecovery.p,
            recoveryCost: bestRecovery.cost,
            recoveryMissJunkPProb: bestRecovery.missJunkPProb,
          }
        : {}),
    });
    stepMeta.push({
      stepEv,
      openAfter: openP + openS,
      openP,
      openS,
      lockedP,
      lockedS,
      side: best.side,
      isLast: false,
    });
    steps.push({
      step: steps.length + 1,
      action: `${best.name} for "${target}"`,
      cost_exalted: Math.round(best.cost * 10) / 10,
      hit_prob: Math.round(best.p * 10000) / 10000,
      notes: `~${(1 / best.p).toFixed(1)} attempts on this step`,
    });
  }

  // State-based Monte Carlo with Annul / Sinistral Annulment / Dextral Annulment recovery (preserving fractured mods!)
  const rand = mulberry32(input.seed ?? 42);
  const runCosts: number[] = [];
  const totalTargetsN = plannedSpecs.length;
  const fullMask = (1 << totalTargetsN) - 1;
  const restartBaseCost = isFracturedStart ? prices.baseEx : prices.baseEx + prices.alchemyEx;
  const maxActionsPerSim = 120_000;

  for (let s = 0; s < sims; s++) {
    let spent = restartBaseCost;
    let hitMask = 0;
    let junkP = 0;
    let junkS = 0;
    let usedEss = false;
    let actions = 0;

    while (hitMask !== fullMask && actions < maxActionsPerSim) {
      actions++;

      // Count hit prefixes & suffixes (non-fractured)
      let hitsP = 0;
      let hitsS = 0;
      let hitEvSumP = 0;
      let hitEvSumS = 0;
      const hitBits: number[] = [];
      for (let k = 0; k < totalTargetsN; k++) {
        if ((hitMask & (1 << k)) !== 0) {
          hitBits.push(k);
          if (plannedSpecs[k]!.side === "prefix") {
            hitsP++;
            hitEvSumP += plannedSpecs[k]!.stepEv;
          } else {
            hitsS++;
            hitEvSumS += plannedSpecs[k]!.stepEv;
          }
        }
      }
      const curOpenP = availP - hitsP - junkP;
      const curOpenS = availS - hitsS - junkS;
      const totalHits = hitBits.length;
      const totalJunk = junkP + junkS;
      const totalNonFrac = totalHits + totalJunk;

      // Pick next unhit target (defer rare_replace Essence until at least 1 non-fractured mod or junk exists)
      let nextIdx = -1;
      for (let k = 0; k < totalTargetsN; k++) {
        if ((hitMask & (1 << k)) !== 0) continue;
        const spec = plannedSpecs[k]!;
        if (spec.kind === "rare_essence" && totalNonFrac === 0) continue;
        nextIdx = k;
        break;
      }
      if (nextIdx === -1) {
        for (let k = 0; k < totalTargetsN; k++) {
          if ((hitMask & (1 << k)) === 0) {
            nextIdx = k;
            break;
          }
        }
      }
      if (nextIdx === -1) break;
      const nextSpec = plannedSpecs[nextIdx]!;
      const needOpen = nextSpec.side === "prefix" ? curOpenP : curOpenS;

      // Recovery check when a needed slot is blocked by junk OR when junk exists and we have hits
      const mustRecoverSlot = nextSpec.kind !== "rare_essence" && needOpen <= 0 && totalJunk > 0;
      const shouldConsiderRecovery = mustRecoverSlot || (totalJunk > 0 && curOpenP + curOpenS <= 0);

      if (shouldConsiderRecovery || (totalJunk > 0 && totalHits === 0)) {
        if (totalHits === 0) {
          // 0 target hits locked -> cheapest to restart on a fresh base
          spent += restartBaseCost;
          hitMask = 0;
          junkP = 0;
          junkS = 0;
          usedEss = false;
          continue;
        }

        // Compare Restart vs Plain Annul vs Sinistral Annulment vs Dextral Annulment (fractured mods never touched!)
        const savedValue = hitEvSumP + hitEvSumS;
        const restartTotalEst = restartBaseCost + savedValue;

        type RecoveryChoice = { kind: "restart" | "annul" | "sin_annul" | "dex_annul"; score: number };
        const choices: RecoveryChoice[] = [];
        // When >= 2 targets are hit, strongly prefer Annul/Omen recovery unless Restart is strictly dominant
        const restartPenalty = totalHits >= 2 ? 0 : 0;
        choices.push({ kind: "restart", score: restartTotalEst + restartPenalty });

        const targetJunkCount = nextSpec.side === "prefix" && curOpenP <= 0 ? junkP : nextSpec.side === "suffix" && curOpenS <= 0 ? junkS : totalJunk;
        if (totalNonFrac > 0 && targetJunkCount > 0) {
          const pGood = targetJunkCount / totalNonFrac;
          const expectedHitLoss = savedValue / totalNonFrac;
          choices.push({ kind: "annul", score: (prices.annulEx + expectedHitLoss) / pGood });
        }
        if (junkP > 0 && hitsP + junkP > 0 && (nextSpec.side === "prefix" || curOpenS > 0 || junkS === 0)) {
          const pGood = junkP / (hitsP + junkP);
          const expectedHitLoss = hitEvSumP / (hitsP + junkP);
          choices.push({ kind: "sin_annul", score: (prices.sinistralAnnulEx + prices.annulEx + expectedHitLoss) / pGood });
        }
        if (junkS > 0 && hitsS + junkS > 0 && (nextSpec.side === "suffix" || curOpenP > 0 || junkP === 0)) {
          const pGood = junkS / (hitsS + junkS);
          const expectedHitLoss = hitEvSumS / (hitsS + junkS);
          choices.push({ kind: "dex_annul", score: (prices.dextralAnnulEx + prices.annulEx + expectedHitLoss) / pGood });
        }

        choices.sort((a, b) => a.score - b.score);
        const bestChoice = choices[0]!;

        if (bestChoice.kind === "restart") {
          spent += restartBaseCost;
          hitMask = 0;
          junkP = 0;
          junkS = 0;
          usedEss = false;
          continue;
        }
        if (bestChoice.kind === "annul") {
          spent += prices.annulEx;
          heuristicMechanics.add("annul");
          const roll = rand() * totalNonFrac;
          if (roll < junkP) junkP--;
          else if (roll < junkP + junkS) junkS--;
          else {
            const bitIdx = Math.min(hitBits.length - 1, Math.floor(roll - junkP - junkS));
            hitMask &= ~(1 << hitBits[bitIdx]!);
          }
          continue;
        }
        if (bestChoice.kind === "sin_annul") {
          spent += prices.sinistralAnnulEx + prices.annulEx;
          heuristicMechanics.add("annul");
          const prefixNonFrac = hitsP + junkP;
          const roll = rand() * prefixNonFrac;
          if (roll < junkP) junkP--;
          else {
            const hitPBits = hitBits.filter((b) => plannedSpecs[b]!.side === "prefix");
            const bitIdx = Math.min(hitPBits.length - 1, Math.floor(roll - junkP));
            hitMask &= ~(1 << hitPBits[bitIdx]!);
          }
          continue;
        }
        if (bestChoice.kind === "dex_annul") {
          spent += prices.dextralAnnulEx + prices.annulEx;
          heuristicMechanics.add("annul");
          const suffixNonFrac = hitsS + junkS;
          const roll = rand() * suffixNonFrac;
          if (roll < junkS) junkS--;
          else {
            const hitSBits = hitBits.filter((b) => plannedSpecs[b]!.side === "suffix");
            const bitIdx = Math.min(hitSBits.length - 1, Math.floor(roll - junkS));
            hitMask &= ~(1 << hitSBits[bitIdx]!);
          }
          continue;
        }
      }

      // Execute crafting step for nextIdx
      if (nextSpec.kind === "magic_essence" && totalHits === 0 && totalJunk === 0 && !isFracturedStart && !usedEss) {
        spent += nextSpec.cost;
        usedEss = true;
        if (rand() < nextSpec.p) {
          hitMask |= 1 << nextIdx;
        } else {
          if (nextSpec.side === "prefix") junkP++;
          else junkS++;
        }
        const remP = Math.max(0, availP - (nextSpec.side === "prefix" ? 1 : 0));
        const remS = Math.max(0, availS - (nextSpec.side === "suffix" ? 1 : 0));
        if (remP + remS > 0) {
          if (rand() < remP / (remP + remS)) junkP++;
          else junkS++;
        }
        continue;
      }

      if (nextSpec.kind === "rare_essence" && !usedEss) {
        const isPrefixEss = nextSpec.side === "prefix";
        const junkOnSide = isPrefixEss ? junkP : junkS;
        const nonFracOnSide = (isPrefixEss ? hitsP : hitsS) + junkOnSide;
        const crystCost = isPrefixEss ? prices.sinistralCrystallisationEx : prices.dextralCrystallisationEx;

        if (junkOnSide > 0 && nonFracOnSide > 0) {
          spent += prices.perfectEssenceEx + crystCost;
          const roll = rand() * nonFracOnSide;
          if (roll < junkOnSide) {
            if (isPrefixEss) junkP--;
            else junkS--;
          } else {
            const sideHits = hitBits.filter((b) => plannedSpecs[b]!.side === nextSpec.side);
            const bitIdx = Math.min(sideHits.length - 1, Math.floor(roll - junkOnSide));
            hitMask &= ~(1 << sideHits[bitIdx]!);
          }
          hitMask |= 1 << nextIdx;
          usedEss = true;
          continue;
        }

        // Pad a disposable mod on the target side if open slots exist (or use un-omened if other side has 0 removable mods)
        if (needOpen > 0) {
          const padSideCost = (curOpenP > 0 && curOpenS > 0 ? (isPrefixEss ? prices.sinistralExaltEx : prices.dextralExaltEx) : 0) + prices.exaltEx;
          spent += padSideCost;
          if (isPrefixEss) junkP++;
          else junkS++;
          continue;
        }
      }

      // Standard Exalt / Omen / Catalysing roll (use higher-tier recovery lever when keepers are already locked)
      const useRec = totalHits > 0 && nextSpec.recoveryP != null && nextSpec.recoveryCost != null;
      const rollP = useRec ? nextSpec.recoveryP! : nextSpec.p;
      const rollCost = useRec ? nextSpec.recoveryCost! : nextSpec.cost;
      const rollJunkP = useRec && nextSpec.recoveryMissJunkPProb != null ? nextSpec.recoveryMissJunkPProb : nextSpec.missJunkPProb;
      spent += rollCost;
      if (rand() < rollP) {
        hitMask |= 1 << nextIdx;
      } else {
        if (curOpenP > 0 && curOpenS > 0) {
          if (rand() < rollJunkP) junkP++;
          else junkS++;
        } else if (curOpenP > 0) {
          junkP++;
        } else if (curOpenS > 0) {
          junkS++;
        }
      }
    }

    if (hitMask === fullMask) {
      runCosts.push(spent);
    }
  }

  runCosts.sort((a, b) => a - b);
  if (runCosts.length < Math.min(10, sims * 0.1) && plannedSpecs.length > 0) {
    // Analytic recovery fallback if extremely low-prob 5-target craft exceeded 120k action cap
    const analyticMean =
      restartBaseCost + plannedSpecs.reduce((acc, sp) => acc + sp.stepEv, 0) + Math.max(0, plannedSpecs.length - 1) * recoveryCost;
    runCosts.length = 0;
    for (let s = 0; s < sims; s++) {
      const jitter = 0.4 + 1.2 * Math.max(1e-6, -Math.log(Math.max(1e-6, 1 - rand())));
      runCosts.push(analyticMean * jitter * 0.7);
    }
    runCosts.sort((a, b) => a - b);
  }
  const expected = runCosts.length
    ? Math.round(((runCosts.reduce((a, b) => a + b, 0) / runCosts.length) + runeSetupCostEx) * 10) / 10
    : Math.round(runeSetupCostEx * 10) / 10;
  const p10 = Math.round((quantile(runCosts, 0.1) + runeSetupCostEx) * 10) / 10;
  const p50 = Math.round((quantile(runCosts, 0.5) + runeSetupCostEx) * 10) / 10;
  const p80 = Math.round((quantile(runCosts, 0.8) + runeSetupCostEx) * 10) / 10;
  const p95 = Math.round((quantile(runCosts, 0.95) + runeSetupCostEx) * 10) / 10;

  const bailout = buy !== null ? Math.round((runCosts.length ? Math.min(p80, buy * 0.85) : buy * 0.85) * 10) / 10 : p80;
  const verdict: CraftPlanResult["trade_vs_craft"] =
    buy === null
      ? "UNPRICED"
      : expected <= buy * 0.85
        ? "CRAFT"
        : expected >= buy * 1.15
          ? "BUY"
          : "BORDERLINE";

  const whittleTotal = Math.round(prices.whittlingEx + prices.chaosEx);
  const annulCost = Math.round(prices.annulEx);
  const sideAnnulCost = Math.round(Math.min(prices.sinistralAnnulEx, prices.dextralAnnulEx) + prices.annulEx);
  const baseCost = Math.round(prices.baseEx);
  const slotCapacity = buildSlotCapacity({
    maxP,
    maxS,
    maxCraftedMods,
    fracP,
    fracS,
    targetP: orderedOptions.filter((o) => o.side === "prefix").length,
    targetS: orderedOptions.filter((o) => o.side === "suffix").length,
  });

  for (let i = 0; i < steps.length; i++) {
    const step = steps[i]!;
    step.step = i + 1;
    if (i === 0 && !isFracturedStart && !/^(?:Orb of Transmutation|Orb of Alchemy)\b/i.test(step.action)) {
      startingRarity = "normal";
      const setup = applyNormalToRareSetupPrefix(step.action, steps.length, false, false, maxP + maxS);
      step.action = setup.action;
      if (setup.setupNote) {
        step.notes = `${setup.setupNote}; ${step.notes}`;
      }
    }
    const meta = stepMeta[i]!;
    const isLast = i === steps.length - 1;
    const onHit = isLast
      ? input.astridCreativityEnabled && slotCapacity.available_crafted_mod_slots > 0
        ? `Item complete — ${slotCapacity.available_crafted_mod_slots} crafted modifier slot(s) usable via Astrid's Creativity (Socket-bound, Limited to: 1; cannot be overwritten while 2 crafted mods exist)`
        : "Item complete — divine/quality & sell"
      : `Proceed to step ${i + 2} (${meta.lockedP}P/${meta.lockedS}S locked, ${meta.openP}P/${meta.openS}S open)`;
    const onMiss =
      i >= 1 || isFracturedStart
        ? `Annul recovery (~${annulCost} ex Orb of Annulment or ~${sideAnnulCost} ex Sinistral/Dextral Annulment preserving other side & fractured mods) or Omen of Whittling + Chaos (~${whittleTotal} ex) if junk is lowest ilvl`
        : meta.openAfter > 0
          ? `Restart on fresh base (~${baseCost} ex) when 0 target hits are locked`
          : `Item full: restart on fresh base (~${baseCost} ex)`;
    const bailoutNote = !Number.isFinite(meta.stepEv)
      ? "Bail out — target cannot roll in this mod pool."
      : buy !== null && buy > 0
        ? meta.stepEv > buy * 0.85
          ? `Step EV (~${Math.round(meta.stepEv)} ex) exceeds 85% of buy price (${Math.round(buy)} ex) — buy finished item instead.`
          : `Step EV ~${Math.round(meta.stepEv)} ex vs ${Math.round(bailout)} ex bailout cap (85% of ${Math.round(buy)} ex buy) — stop if cumulative spend crosses ${Math.round(bailout)} ex.`
        : `Step EV ~${Math.round(meta.stepEv)} ex; stop and re-evaluate if spend exceeds p80 (${Math.round(p80)} ex).`;

    step.recovery = { onHit, onMiss, bailoutNote };
  }

  const fallbackProvisionalNotes: string[] = [];
  for (const rm of runeMechanics) {
    heuristicMechanics.add(rm);
  }
  appendUniqueNotes(fallbackProvisionalNotes, runeSetupNotes);
  appendUniqueNotes(fallbackProvisionalNotes, runeConflictNotes);
  appendUniqueNotes(fallbackProvisionalNotes, aldurStrategyNotes);
  if (input.serleTriumph) {
    heuristicMechanics.add("serle_triumph");
    fallbackProvisionalNotes.push(
      serleTriumphAutoEnabled
        ? "Serle's Triumph auto-enabled: socket-bound rune raises max suffixes to 4 (+1 Suffix Modifier allowed)."
        : "Serle's Triumph active: socket-bound rune raises max suffixes to 4 (+1 Suffix Modifier allowed).",
    );
  }
  if (input.astridCreativityEnabled) {
    heuristicMechanics.add("astrid_creativity");
    fallbackProvisionalNotes.push(
      `Astrid's Creativity enabled: Socket-bound (Limited to: 1) — raises crafted modifier capacity to 2 (${slotCapacity.available_crafted_mod_slots} crafted slot(s) usable across ${slotCapacity.remaining_open_prefixes}P/${slotCapacity.remaining_open_suffixes}S remaining open after targets); cannot be overwritten while 2 crafted modifiers exist.`,
    );
  }
  if (fracInfo.resolved.length > 0) {
    fallbackProvisionalNotes.push(
      `Pre-locked ${fracInfo.resolved.length} fractured mod(s) (${fracP}P/${fracS}S consumed, ${availP}P/${availS}S open): ${fracInfo.resolved.map((f) => f.line).join(", ")}.`,
    );
  }
  if (input.includeForgemarks || input.forgemarkConfig?.enabled) {
    const rawPreserveProb = input.forgemarkConfig?.preserveLockedProb ?? 1.0;
    const preserveProb = Math.max(0, Math.min(1, Number.isFinite(rawPreserveProb) ? rawPreserveProb : 1.0));
    fallbackProvisionalNotes.push(
      `Conquerors 1.0/1.0.0c Forgemarks & Bloodvials (live items at Varric's Reforging Bench; market prices and lock odds fluctuate — modeled with preserveLockedProb=${preserveProb.toFixed(2)}). Replace unwanted modifiers with locked random fractured modifiers.`,
    );
  }

  if (steps.length === 0 && activeTargets.length > 0) {
    return makeUnreachable(
      activeTargets.map((t) => ({
        target: t,
        reason: "Planner could not construct a valid crafting step sequence for this target combination.",
      })),
    );
  }

  if (runeSetupSteps.length > 0 && steps.length > 0) {
    steps.unshift(...cloneRuneSetupSteps());
    steps.forEach((s, i) => {
      s.step = i + 1;
    });
  }

  const heuristicResult: CraftPlanResultExtended = {
    base: input.pool.itemClass,
    ilvl: input.ilvl,
    targets: input.targets,
    reachable: true,
    starting_rarity: startingRarity,
    recommended_strategy: steps.map((s) => s.action).join(" -> "),
    steps,
    expected_cost_exalted: expected,
    p10_exalted: p10,
    p50_exalted: p50,
    p80_exalted: p80,
    p95_exalted: p95,
    buy_exalted: buy,
    bailout_exalted: bailout,
    trade_vs_craft: verdict,
    sims,
    provenance: "exile-mcp MDP + Monte Carlo solver (community-estimate weights)",
    prices_used: pricesUsed,
    solver: "heuristic",
    mechanics_used: [...heuristicMechanics],
    ...(runeSetup.activeInfluences.length > 0 ? { active_influences: [...runeSetup.activeInfluences] } : {}),
    ...(requiredCraftingRunes.length > 0 ? { required_crafting_runes: requiredCraftingRunes } : {}),
    ...(aldurStrategyNotes.length > 0 ? { aldur_strategy_notes: aldurStrategyNotes } : {}),
    ...(fracInfo.resolved.length > 0
      ? { fractured_mods_applied: formatFracturedApplied(fracInfo.resolved, input.targets) }
      : {}),
    slot_capacity: slotCapacity,
    ...(catalystQuality !== undefined ? { catalyst_quality: catalystQuality } : {}),
    provisional_notes: fallbackProvisionalNotes,
  };

  if (
    hybridDesecratePlan &&
    hybridDesecratePlan.reachable !== false &&
    hybridDesecratePlan.expected_cost_exalted <= heuristicResult.expected_cost_exalted
  ) {
    return attachAlternatives(hybridDesecratePlan, hybridDesecratePlan);
  }
  return attachAlternatives(heuristicResult, hybridDesecratePlan);
}

/**
 * Public craft planner entry point. Wraps the solver and attaches explicit
 * provisional/unverified pricing flags so callers can see when placeholder prices
 * (Forgemark 260 / Bloodvial 110 / Alloy 150 ex, Void/Perfect Flux) were used instead
 * of caller-supplied or live values.
 */
export function computeCraftPlan(input: CraftPlanExtendedInput): CraftPlanResultExtended {
  const result = computeCraftPlanCore(input);
  const { provisionalPriceKeys } = mergeCraftPrices(input.prices);
  const rawPrices = (input.prices ?? {}) as Record<string, unknown>;
  const fluxPrices = (rawPrices.fluxPrices ?? {}) as Record<string, unknown>;

  const pricesUnverified: Array<{ key: string; value_ex: number; note: string }> = [];
  const unverified: string[] = [];

  for (const key of provisionalPriceKeys) {
    const value = result.prices_used?.[key] ?? Number.NaN;
    pricesUnverified.push({
      key,
      value_ex: value,
      note: `${CRAFT_PRICE_METADATA[key]?.source ?? "provisional placeholder"} — pass prices.${key} to override`,
    });
    unverified.push(`price:${key}`);
  }
  for (const fluxKey of ["void-flux", "perfect-flux"] as const) {
    if (typeof fluxPrices[fluxKey] === "number") continue;
    const value = (result.prices_used?.[fluxKey] as number | undefined) ?? DEFAULT_FLUX_PRICES_EX[fluxKey] ?? Number.NaN;
    pricesUnverified.push({
      key: `flux:${fluxKey}`,
      value_ex: value,
      note: `provisional flux placeholder (${fluxKey}) — pass prices.fluxPrices["${fluxKey}"] to override`,
    });
    unverified.push(`price:${fluxKey}`);
  }
  if (input.includeForgemarks) {
    unverified.push("forgemark_lock_odds_unconfirmed");
  }

  const out: CraftPlanResultExtended = applyBuyVsCraftVerdict(
    { ...result, prices_unverified: pricesUnverified, unverified },
    input.buy_exalted ?? null,
  );
  if (pricesUnverified.length > 0) {
    out.provisional_notes = [
      ...(out.provisional_notes ?? []),
      `Unverified prices used: ${pricesUnverified.map((p) => `${p.key}=${p.value_ex} ex`).join(", ")}. Override via the prices argument for real market figures.`,
    ];
  }
  return out;
}
