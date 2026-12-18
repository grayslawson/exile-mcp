export type RecombinatorProvenance = "community_estimate" | "in_game_ui_override";

export interface RecombinatorSelectedMod {
  label: string;
  weight: number;
  totalPoolWeight: number;
  side: "prefix" | "suffix";
  tier?: number;
  /** Optional exclusive mod group identifier (mods sharing a group cannot coexist). */
  group?: string;
  /** Optional exclusive mod family identifier (e.g. "increasesocketedgemlevel"). */
  family?: string;
}

export interface EstimateRecombinatorSuccessProbOptions {
  useOmenOfRecombination?: boolean;
  /** Exact combined probability (0..1) read from the in-game Recombinator UI. */
  overrideProb?: number;
}

export interface RecombinatorPerModFactor {
  label: string;
  side: "prefix" | "suffix";
  tier?: number;
  weightShare: number;
  estimatedRetentionFactor: number;
}

export interface RecombinatorSuccessProbResult {
  baseProb: number;
  effectiveProb: number;
  isCommunityEstimate: boolean;
  provenance: RecombinatorProvenance;
  formulaNote: string;
  perModFactors: RecombinatorPerModFactor[];
  warnings: string[];
}

export interface ComputeRecombinatorEvInput {
  donorACostEx: number;
  donorBCostEx: number;
  artifactCostEx?: number;
  omenOfRecombinationEx?: number;
  /** Base combined recombination success probability (0..1). */
  successProb: number;
  compareBothOmen?: boolean;
  singleBaseEvEx?: number;
  useOmenOfRecombination?: boolean;
  /** Set false only when `successProb` was copied verbatim from the in-game Recombinator UI. */
  isCommunityEstimate?: boolean;
}

export interface RecombinatorModeBreakdown {
  mode: "plain" | "omen";
  prob: number;
  expectedTries: number | null;
  costPerAttemptEx: number;
  totalEvEx: number | null;
}

export interface RecombinatorEvResult {
  mode: "plain" | "omen";
  baseProb: number;
  effectiveProb: number;
  expectedTries: number | null;
  costPerAttemptEx: number;
  totalEvEx: number | null;
  isCommunityEstimate: boolean;
  provenance: RecombinatorProvenance;
  plain: RecombinatorModeBreakdown;
  withOmen: RecombinatorModeBreakdown | null;
  omenBeatsPlain: boolean;
  recommendedMode: "plain" | "omen" | "impossible";
  /** Maximum Omen of Recombination price (in ex) at which using the omen lowers total EV. */
  omenBreakEvenMaxEx: number;
  beatsSingleBase: boolean | null;
  savingsVsSingleBaseEx: number | null;
  recommendation: "recombine_plain" | "recombine_with_omen" | "single_base_craft" | "impossible";
  lossNote: string;
  warnings: string[];
}

export interface RecombinatorTargetMod {
  label: string;
  side: "prefix" | "suffix";
  group?: string;
  family?: string;
  weight?: number;
  totalPoolWeight?: number;
  tier?: number;
  /** Optional known cost in ex to acquire a 1-mod donor carrying this modifier. */
  singleModDonorCostEx?: number;
  donorBaseType?: string;
}

export interface DonorSplitPrices {
  baseCostEx?: number;
  donorACostEx?: number;
  donorBCostEx?: number;
  modDonorCostsEx?: Record<string, number>;
  twoModDonorCostsEx?: Record<string, number>;
  artifactCostEx?: number;
  omenOfRecombinationEx?: number;
  singleBaseEvEx?: number;
  donorABaseType?: string;
  donorBBaseType?: string;
  desiredBaseType?: string;
  maxPrefixes?: number;
  maxSuffixes?: number;
  overrideProb?: number;
  useOmenOfRecombination?: boolean;
}

export interface DonorSplitCandidate {
  splitPattern: "1+1" | "2+1";
  donorAMods: RecombinatorTargetMod[];
  donorBMods: RecombinatorTargetMod[];
  donorACostEx: number;
  donorBCostEx: number;
  modSuccessProb: number;
  effectiveProbAfterBaseSelection: number;
  ev: RecombinatorEvResult;
  scoreNote: string;
}

export interface BaseMismatchAnalysis {
  isMismatched: boolean;
  donorABaseType: string | null;
  donorBBaseType: string | null;
  desiredBaseType: string | null;
  baseSelectionProb: number;
  note: string;
}

export interface SuggestDonorSplitResult {
  valid: boolean;
  validationErrors: string[];
  warnings: string[];
  isCommunityEstimate: boolean;
  provenance: RecombinatorProvenance;
  baseMismatch: BaseMismatchAnalysis;
  recommendedSplit: DonorSplitCandidate | null;
  candidates: DonorSplitCandidate[];
  costEstimateNote: string;
}

const DEFAULT_MAX_PREFIXES = 3;
const DEFAULT_MAX_SUFFIXES = 3;
const PLACEHOLDER_MOD_WEIGHT = 500;
const PLACEHOLDER_POOL_WEIGHT = 10000;

function clamp(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min;
  return Math.max(min, Math.min(max, value));
}

function roundTo(value: number, decimals = 6): number {
  const factor = 10 ** decimals;
  return Math.round(value * factor) / factor;
}

function nonNegativeFinite(value: number | undefined, fallback = 0): number {
  if (value === undefined || !Number.isFinite(value) || value < 0) return fallback;
  return value;
}

/**
 * Lucky reroll probability for Omen of Recombination:
 * rerolls the recombination outcome once -> `1 - (1 - p)^2`.
 */
export function applyLuckyRecombination(baseProb: number): number {
  const p = clamp(baseProb, 0, 1);
  return 1 - (1 - p) ** 2;
}

function computeTierModifier(tier?: number): number {
  if (tier === undefined || !Number.isFinite(tier)) return 1;
  // T1 is the best/rarest tier in PoE 2; higher tier numbers (T2, T3, ...) are easier to recombine.
  if (tier <= 1) return 0.92;
  if (tier === 2) return 0.98;
  return Math.min(1.12, 1 + (tier - 2) * 0.04);
}

/**
 * Estimates PoE 2 Expedition Recombinator success probability from selected modifiers
 * (or passes through an exact in-game Recombinator UI `overrideProb`).
 *
 * When `overrideProb` is omitted, uses a transparent community-estimate inverse-rarity curve
 * (`isCommunityEstimate: true`, `provenance: "community_estimate"`), since GGG does not
 * publish the internal Recombinator formula.
 */
export function estimateRecombinatorSuccessProb(
  selectedMods: ReadonlyArray<RecombinatorSelectedMod>,
  opts?: EstimateRecombinatorSuccessProbOptions,
): RecombinatorSuccessProbResult {
  const warnings: string[] = [];
  const useOmen = Boolean(opts?.useOmenOfRecombination);

  let prefixCount = 0;
  let suffixCount = 0;
  for (const mod of selectedMods) {
    if (mod.side === "prefix") prefixCount++;
    else suffixCount++;
  }

  if (prefixCount > DEFAULT_MAX_PREFIXES || suffixCount > DEFAULT_MAX_SUFFIXES) {
    warnings.push(
      `Selected modifiers exceed standard 3P/3S limits (${prefixCount} prefixes, ${suffixCount} suffixes).`,
    );
    return {
      baseProb: 0,
      effectiveProb: 0,
      isCommunityEstimate: opts?.overrideProb === undefined,
      provenance: opts?.overrideProb === undefined ? "community_estimate" : "in_game_ui_override",
      formulaNote:
        "Invalid selection: standard rare items cannot hold more than 3 prefixes and 3 suffixes.",
      perModFactors: [],
      warnings,
    };
  }

  if (opts?.overrideProb !== undefined) {
    const raw = opts.overrideProb;
    if (!Number.isFinite(raw) || raw < 0 || raw > 1) {
      warnings.push("overrideProb was outside [0, 1] and was clamped to [0, 1].");
    }
    const baseProb = clamp(raw, 0, 1);
    const effectiveProb = useOmen ? applyLuckyRecombination(baseProb) : baseProb;
    const perModFactors: RecombinatorPerModFactor[] = selectedMods.map((mod) => ({
      label: mod.label,
      side: mod.side,
      tier: mod.tier,
      weightShare: mod.totalPoolWeight > 0 ? clamp(mod.weight / mod.totalPoolWeight, 0, 1) : 0,
      estimatedRetentionFactor: 1,
    }));

    return {
      baseProb,
      effectiveProb,
      isCommunityEstimate: false,
      provenance: "in_game_ui_override",
      formulaNote: useOmen
        ? `Using exact in-game Recombinator UI probability (${(baseProb * 100).toFixed(2)}%) with Omen of Recombination lucky reroll 1 - (1 - p)^2 = ${(effectiveProb * 100).toFixed(2)}%.`
        : `Using exact in-game Recombinator UI probability (${(baseProb * 100).toFixed(2)}%).`,
      perModFactors,
      warnings,
    };
  }

  if (selectedMods.length === 0) {
    warnings.push("No modifiers selected for recombination.");
    return {
      baseProb: 0,
      effectiveProb: 0,
      isCommunityEstimate: true,
      provenance: "community_estimate",
      formulaNote:
        "Community estimate: 0 modifiers selected (0% success probability). Verify exact chance in the in-game Recombinator UI.",
      perModFactors: [],
      warnings,
    };
  }

  const perModFactors: RecombinatorPerModFactor[] = [];
  let combined = 1;

  for (const mod of selectedMods) {
    if (!Number.isFinite(mod.weight) || !Number.isFinite(mod.totalPoolWeight) || mod.weight <= 0 || mod.totalPoolWeight <= 0) {
      warnings.push(`Modifier "${mod.label}" has non-positive weight or totalPoolWeight.`);
      return {
        baseProb: 0,
        effectiveProb: 0,
        isCommunityEstimate: true,
        provenance: "community_estimate",
        formulaNote:
          `Community estimate: modifier "${mod.label}" cannot be recombined with non-positive weight/pool weight.`,
        perModFactors,
        warnings,
      };
    }

    const weightShare = clamp(mod.weight / mod.totalPoolWeight, 1e-5, 1);
    const tierFactor = computeTierModifier(mod.tier);
    // Community-estimate power-law mapping: rarer (smaller weight/totalPoolWeight) and T1 mods yield sharper penalties.
    const rawFactor = 1.45 * weightShare ** 0.28 * tierFactor;
    const estimatedRetentionFactor = roundTo(clamp(rawFactor, 0.02, 0.92), 6);
    combined *= estimatedRetentionFactor;
    perModFactors.push({
      label: mod.label,
      side: mod.side,
      tier: mod.tier,
      weightShare: roundTo(weightShare, 6),
      estimatedRetentionFactor,
    });
  }

  const baseProb = roundTo(clamp(combined, 0.001, 0.95), 6);
  const effectiveProb = roundTo(useOmen ? applyLuckyRecombination(baseProb) : baseProb, 6);

  const formulaNote = useOmen
    ? `Community estimate (GGG internal Recombinator formula is undocumented; verify exact % in the in-game UI): combined base ~${(baseProb * 100).toFixed(2)}% from ${selectedMods.length} mod rarity/tier factors, raised via Omen of Recombination lucky reroll 1 - (1 - p)^2 to ~${(effectiveProb * 100).toFixed(2)}%.`
    : `Community estimate (GGG internal Recombinator formula is undocumented; verify exact % in the in-game UI): combined ~${(baseProb * 100).toFixed(2)}% from ${selectedMods.length} mod rarity/tier factors.`;

  return {
    baseProb,
    effectiveProb,
    isCommunityEstimate: true,
    provenance: "community_estimate",
    formulaNote,
    perModFactors,
    warnings,
  };
}

function buildModeBreakdown(mode: "plain" | "omen", prob: number, costPerAttemptEx: number): RecombinatorModeBreakdown {
  const safeProb = clamp(prob, 0, 1);
  if (safeProb <= 0) {
    return {
      mode,
      prob: 0,
      expectedTries: null,
      costPerAttemptEx,
      totalEvEx: null,
    };
  }
  const expectedTries = 1 / safeProb;
  return {
    mode,
    prob: safeProb,
    expectedTries,
    costPerAttemptEx,
    totalEvEx: expectedTries * costPerAttemptEx,
  };
}

/**
 * Computes Expedition Recombinator expected attempts, attempt cost, and total EV in ex,
 * comparing plain recombination vs Omen of Recombination (and optionally vs single-base crafting EV).
 */
export function computeRecombinatorEv(input: ComputeRecombinatorEvInput): RecombinatorEvResult {
  const warnings: string[] = [];
  const donorACostEx = nonNegativeFinite(input.donorACostEx);
  const donorBCostEx = nonNegativeFinite(input.donorBCostEx);
  const artifactCostEx = nonNegativeFinite(input.artifactCostEx);
  const hasOmenPrice = input.omenOfRecombinationEx !== undefined && Number.isFinite(input.omenOfRecombinationEx);
  const omenEx = nonNegativeFinite(input.omenOfRecombinationEx);

  if (!Number.isFinite(input.successProb) || input.successProb < 0 || input.successProb > 1) {
    warnings.push("successProb was outside [0, 1] and was clamped.");
  }
  const baseProb = clamp(input.successProb, 0, 1);
  const baseAttemptCostEx = donorACostEx + donorBCostEx + artifactCostEx;

  const plain = buildModeBreakdown("plain", baseProb, baseAttemptCostEx);
  const shouldEvaluateOmen = Boolean(input.compareBothOmen || input.useOmenOfRecombination || hasOmenPrice);
  const omenProb = applyLuckyRecombination(baseProb);
  const withOmen = shouldEvaluateOmen
    ? buildModeBreakdown("omen", omenProb, baseAttemptCostEx + omenEx)
    : null;

  const omenBreakEvenMaxEx = baseAttemptCostEx * (1 - baseProb);
  const omenBeatsPlain = Boolean(
    withOmen &&
      withOmen.totalEvEx !== null &&
      plain.totalEvEx !== null &&
      withOmen.totalEvEx < plain.totalEvEx,
  );

  const selectedMode: "plain" | "omen" = input.useOmenOfRecombination ? "omen" : "plain";
  const activeBreakdown =
    selectedMode === "omen" && withOmen
      ? withOmen
      : selectedMode === "omen"
        ? buildModeBreakdown("omen", omenProb, baseAttemptCostEx + omenEx)
        : plain;

  let recommendedMode: "plain" | "omen" | "impossible";
  if (plain.totalEvEx === null) {
    recommendedMode = "impossible";
  } else if (withOmen && withOmen.totalEvEx !== null && hasOmenPrice && omenBeatsPlain) {
    recommendedMode = "omen";
  } else {
    recommendedMode = "plain";
  }

  const bestRecombEvEx =
    recommendedMode === "omen" && withOmen?.totalEvEx !== null
      ? withOmen!.totalEvEx!
      : plain.totalEvEx;

  let beatsSingleBase: boolean | null = null;
  let savingsVsSingleBaseEx: number | null = null;
  let recommendation: RecombinatorEvResult["recommendation"] =
    recommendedMode === "impossible"
      ? "impossible"
      : recommendedMode === "omen"
        ? "recombine_with_omen"
        : "recombine_plain";

  if (input.singleBaseEvEx !== undefined && Number.isFinite(input.singleBaseEvEx)) {
    if (bestRecombEvEx === null) {
      beatsSingleBase = false;
      savingsVsSingleBaseEx = null;
      recommendation = "single_base_craft";
    } else {
      beatsSingleBase = bestRecombEvEx < input.singleBaseEvEx;
      savingsVsSingleBaseEx = input.singleBaseEvEx - bestRecombEvEx;
      if (!beatsSingleBase) {
        recommendation = "single_base_craft";
      }
    }
  }

  const isCommunityEstimate = input.isCommunityEstimate ?? true;
  if (hasOmenPrice && omenEx === 0 && input.useOmenOfRecombination) {
    warnings.push("omenOfRecombinationEx is 0 ex; pass market omen price for realistic Omen EV.");
  }

  return {
    mode: selectedMode,
    baseProb: activeBreakdown.mode === "omen" ? baseProb : plain.prob,
    effectiveProb: activeBreakdown.prob,
    expectedTries: activeBreakdown.expectedTries,
    costPerAttemptEx: activeBreakdown.costPerAttemptEx,
    totalEvEx: activeBreakdown.totalEvEx,
    isCommunityEstimate,
    provenance: isCommunityEstimate ? "community_estimate" : "in_game_ui_override",
    plain,
    withOmen,
    omenBeatsPlain,
    recommendedMode,
    omenBreakEvenMaxEx,
    beatsSingleBase,
    savingsVsSingleBaseEx,
    recommendation,
    lossNote:
      "Failed PoE 2 recombination destroys BOTH Donor A and Donor B (and consumes Expedition artifacts). " +
      "Omen of Recombination applies a lucky reroll 1 - (1 - p)^2; charging omen cost per attempt gives a conservative upper bound if the omen is only consumed on reroll.",
    warnings,
  };
}

function normalizeGroupKey(raw?: string): string {
  return (raw ?? "").trim().toLowerCase();
}

function lookupSingleModDonorCost(mod: RecombinatorTargetMod, prices?: DonorSplitPrices): number {
  if (mod.singleModDonorCostEx !== undefined && Number.isFinite(mod.singleModDonorCostEx)) {
    return Math.max(0, mod.singleModDonorCostEx);
  }
  const mapVal = prices?.modDonorCostsEx?.[mod.label];
  if (mapVal !== undefined && Number.isFinite(mapVal)) {
    return Math.max(0, mapVal);
  }
  return nonNegativeFinite(prices?.baseCostEx, 1);
}

function lookupTwoModDonorCost(
  m1: RecombinatorTargetMod,
  m2: RecombinatorTargetMod,
  prices?: DonorSplitPrices,
): number {
  const k1 = `${m1.label}+${m2.label}`;
  const k2 = `${m2.label}+${m1.label}`;
  const direct = prices?.twoModDonorCostsEx?.[k1] ?? prices?.twoModDonorCostsEx?.[k2];
  if (direct !== undefined && Number.isFinite(direct)) {
    return Math.max(0, direct);
  }
  const c1 = lookupSingleModDonorCost(m1, prices);
  const c2 = lookupSingleModDonorCost(m2, prices);
  // Heuristic when 2-mod market price is omitted: keeping two mods together costs more than two 1-mod bases,
  // and risking a chase mod inside a 2-mod donor carries a higher replacement premium.
  return Math.max(c1, c2) * 1.5 + Math.min(c1, c2);
}

function toSelectedMod(mod: RecombinatorTargetMod, warnings: string[]): RecombinatorSelectedMod {
  const hasWeights =
    mod.weight !== undefined &&
    mod.totalPoolWeight !== undefined &&
    Number.isFinite(mod.weight) &&
    Number.isFinite(mod.totalPoolWeight) &&
    mod.weight > 0 &&
    mod.totalPoolWeight > 0;

  if (!hasWeights) {
    warnings.push(
      `Target "${mod.label}" omitted weight/totalPoolWeight; using placeholder community-estimate weights (${PLACEHOLDER_MOD_WEIGHT}/${PLACEHOLDER_POOL_WEIGHT}).`,
    );
  }

  return {
    label: mod.label,
    side: mod.side,
    tier: mod.tier,
    group: mod.group,
    family: mod.family,
    weight: hasWeights ? mod.weight! : PLACEHOLDER_MOD_WEIGHT,
    totalPoolWeight: hasWeights ? mod.totalPoolWeight! : PLACEHOLDER_POOL_WEIGHT,
  };
}

function analyzeBaseMismatch(
  targets: ReadonlyArray<RecombinatorTargetMod>,
  prices?: DonorSplitPrices,
): BaseMismatchAnalysis {
  const targetBases = Array.from(
    new Set(targets.map((t) => t.donorBaseType?.trim()).filter((b): b is string => Boolean(b))),
  );
  const donorABaseType = prices?.donorABaseType?.trim() || targetBases[0] || null;
  const donorBBaseType =
    prices?.donorBBaseType?.trim() || (targetBases.length > 1 ? targetBases[1]! : donorABaseType);
  const desiredBaseType = prices?.desiredBaseType?.trim() || null;

  const isMismatched = Boolean(
    donorABaseType &&
      donorBBaseType &&
      donorABaseType.toLowerCase() !== donorBBaseType.toLowerCase(),
  );

  if (!isMismatched) {
    return {
      isMismatched: false,
      donorABaseType,
      donorBBaseType,
      desiredBaseType,
      baseSelectionProb: 1,
      note: "Matching donor base types (100% deterministic output base).",
    };
  }

  const desiredMatchesNeither = Boolean(
    desiredBaseType &&
      desiredBaseType.toLowerCase() !== donorABaseType!.toLowerCase() &&
      desiredBaseType.toLowerCase() !== donorBBaseType!.toLowerCase(),
  );

  const baseSelectionProb = desiredMatchesNeither ? 0 : 0.5;
  const note = desiredMatchesNeither
    ? `Mismatched donor bases (${donorABaseType} vs ${donorBBaseType}): desired base "${desiredBaseType}" matches neither donor (0% chance to output ${desiredBaseType}).`
    : `Mismatched donor bases (${donorABaseType} vs ${donorBBaseType}): PoE 2 Recombinator picks the output base 50/50 (50% chance for ${desiredBaseType ?? "each base"}), halving effective odds of landing on a specific base.`;

  return {
    isMismatched: true,
    donorABaseType,
    donorBBaseType,
    desiredBaseType,
    baseSelectionProb,
    note,
  };
}

function validateRecombinatorTargets(
  targets: ReadonlyArray<RecombinatorTargetMod>,
  maxPrefixes: number,
  maxSuffixes: number,
): string[] {
  const errors: string[] = [];
  if (targets.length < 2 || targets.length > 3) {
    errors.push(`suggestDonorSplit supports 2 or 3 targets (received ${targets.length}).`);
  }

  let prefixCount = 0;
  let suffixCount = 0;
  const seenGroups = new Map<string, string>();
  const seenFamilies = new Map<string, string>();

  for (const t of targets) {
    if (t.side === "prefix") prefixCount++;
    else suffixCount++;

    const groupKey = normalizeGroupKey(t.group);
    if (groupKey) {
      const prev = seenGroups.get(groupKey);
      if (prev) {
        errors.push(
          `Cannot combine "${prev}" and "${t.label}" because both share exclusive mod group "${t.group}".`,
        );
      } else {
        seenGroups.set(groupKey, t.label);
      }
    }

    const familyKey = normalizeGroupKey(t.family);
    if (familyKey) {
      const prev = seenFamilies.get(familyKey);
      if (prev) {
        errors.push(
          `Cannot combine "${prev}" and "${t.label}" because both belong to exclusive mod family "${t.family}".`,
        );
      } else {
        seenFamilies.set(familyKey, t.label);
      }
    }
  }

  if (prefixCount > maxPrefixes) {
    errors.push(`Target count exceeds max prefixes (${prefixCount} > ${maxPrefixes}).`);
  }
  if (suffixCount > maxSuffixes) {
    errors.push(`Target count exceeds max suffixes (${suffixCount} > ${maxSuffixes}).`);
  }

  return errors;
}

/**
 * Evaluates the cleanest `1+1` (for 2 targets) or `2+1` (for 3 targets) Expedition Recombinator
 * donor split, validating exclusive mod groups/families, affix slot limits, and PoE 2's 50/50
 * mismatched-base selection penalty.
 */
export function suggestDonorSplit(
  targets: ReadonlyArray<RecombinatorTargetMod>,
  prices?: DonorSplitPrices,
): SuggestDonorSplitResult {
  const maxPrefixes = prices?.maxPrefixes ?? DEFAULT_MAX_PREFIXES;
  const maxSuffixes = prices?.maxSuffixes ?? DEFAULT_MAX_SUFFIXES;
  const validationErrors = validateRecombinatorTargets(targets, maxPrefixes, maxSuffixes);
  const baseMismatch = analyzeBaseMismatch(targets, prices);
  const warnings: string[] = [];

  if (baseMismatch.isMismatched) {
    warnings.push(baseMismatch.note);
  }

  const isCommunityEstimate = prices?.overrideProb === undefined;
  const provenance: RecombinatorProvenance = isCommunityEstimate
    ? "community_estimate"
    : "in_game_ui_override";

  if (validationErrors.length > 0) {
    return {
      valid: false,
      validationErrors,
      warnings,
      isCommunityEstimate,
      provenance,
      baseMismatch,
      recommendedSplit: null,
      candidates: [],
      costEstimateNote: "Split rejected due to modifier or affix-slot constraint violations.",
    };
  }

  const selectedMods = targets.map((t) => toSelectedMod(t, warnings));
  const probEstimate = estimateRecombinatorSuccessProb(selectedMods, {
    overrideProb: prices?.overrideProb,
    useOmenOfRecombination: false,
  });
  warnings.push(...probEstimate.warnings);
  const uniqueWarnings = Array.from(new Set(warnings));

  const modSuccessProb = probEstimate.baseProb;
  const baseSelectionFactor =
    baseMismatch.isMismatched && baseMismatch.desiredBaseType
      ? baseMismatch.baseSelectionProb
      : 1;
  const effectiveProbAfterBaseSelection = modSuccessProb * baseSelectionFactor;

  const rawPartitions: Array<{
    splitPattern: "1+1" | "2+1";
    donorAMods: RecombinatorTargetMod[];
    donorBMods: RecombinatorTargetMod[];
  }> = [];

  if (targets.length === 2) {
    rawPartitions.push({
      splitPattern: "1+1",
      donorAMods: [targets[0]!],
      donorBMods: [targets[1]!],
    });
  } else {
    const pairs: Array<[number, number, number]> = [
      [0, 1, 2],
      [0, 2, 1],
      [1, 2, 0],
    ];
    for (const [i, j, k] of pairs) {
      rawPartitions.push({
        splitPattern: "2+1",
        donorAMods: [targets[i]!, targets[j]!],
        donorBMods: [targets[k]!],
      });
    }
  }

  const candidates: DonorSplitCandidate[] = rawPartitions.map((part) => {
    let donorACostEx: number;
    let donorBCostEx: number;

    if (
      part.splitPattern === "1+1" &&
      prices?.donorACostEx !== undefined &&
      prices?.donorBCostEx !== undefined
    ) {
      donorACostEx = nonNegativeFinite(prices.donorACostEx);
      donorBCostEx = nonNegativeFinite(prices.donorBCostEx);
    } else {
      donorACostEx =
        part.donorAMods.length === 2
          ? lookupTwoModDonorCost(part.donorAMods[0]!, part.donorAMods[1]!, prices)
          : lookupSingleModDonorCost(part.donorAMods[0]!, prices);
      donorBCostEx =
        part.donorBMods.length === 2
          ? lookupTwoModDonorCost(part.donorBMods[0]!, part.donorBMods[1]!, prices)
          : lookupSingleModDonorCost(part.donorBMods[0]!, prices);
    }

    const ev = computeRecombinatorEv({
      donorACostEx,
      donorBCostEx,
      artifactCostEx: prices?.artifactCostEx,
      omenOfRecombinationEx: prices?.omenOfRecombinationEx,
      successProb: effectiveProbAfterBaseSelection,
      compareBothOmen: true,
      useOmenOfRecombination: prices?.useOmenOfRecombination,
      singleBaseEvEx: prices?.singleBaseEvEx,
      isCommunityEstimate,
    });

    const donorALabel = part.donorAMods.map((m) => m.label).join(" + ");
    const donorBLabel = part.donorBMods.map((m) => m.label).join(" + ");
    const sameSidePair =
      part.donorAMods.length === 2 && part.donorAMods[0]!.side === part.donorAMods[1]!.side;
    const scoreNote =
      part.splitPattern === "1+1"
        ? `1+1 split isolates "${donorALabel}" on Donor A and "${donorBLabel}" on Donor B.`
        : `2+1 split pairs [${donorALabel}] on Donor A (${sameSidePair ? "same-side pair" : "cross-side pair"}) and isolates "${donorBLabel}" on Donor B.`;

    return {
      splitPattern: part.splitPattern,
      donorAMods: part.donorAMods,
      donorBMods: part.donorBMods,
      donorACostEx,
      donorBCostEx,
      modSuccessProb,
      effectiveProbAfterBaseSelection,
      ev,
      scoreNote,
    };
  });

  candidates.sort((a, b) => {
    const evA = a.ev.totalEvEx ?? Number.POSITIVE_INFINITY;
    const evB = b.ev.totalEvEx ?? Number.POSITIVE_INFINITY;
    if (evA !== evB) return evA - evB;
    const costA = a.donorACostEx + a.donorBCostEx;
    const costB = b.donorACostEx + b.donorBCostEx;
    return costA - costB;
  });

  const recommendedSplit = candidates[0] ?? null;

  return {
    valid: true,
    validationErrors: [],
    warnings: uniqueWarnings,
    isCommunityEstimate,
    provenance,
    baseMismatch,
    recommendedSplit,
    candidates,
    costEstimateNote:
      "2-mod donor costs use explicit twoModDonorCostsEx entries when supplied, or a conservative 1.5x max + min single-mod heuristic that favors keeping the rarest chase mod isolated as the 1-mod donor.",
  };
}
