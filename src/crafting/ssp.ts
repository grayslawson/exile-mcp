import type { AffixSide, CraftPrices, ForgemarkConfig, ModPoolSpec } from "../types.js";
import { computeCraftOdds, findBestCatalystForTarget, type CatalystSpec } from "./odds.js";

export type { CraftPrices, ForgemarkConfig };

export interface ExtendedCraftPrices extends Required<CraftPrices> {
  perfectChaosEx: number;
  catalysingEx: number;
  sinistralAnnulEx: number;
  dextralAnnulEx: number;
}

export const DEFAULT_CRAFT_PRICES: Required<CraftPrices> = {
  baseEx: 15,
  alchemyEx: 1,
  exaltEx: 1,
  greaterExaltEx: 20,
  perfectExaltEx: 85,
  sinistralExaltEx: 20,
  dextralExaltEx: 20,
  greaterExaltOmenEx: 25,
  whittlingEx: 150,
  chaosEx: 8,
  greaterChaosEx: 18,
  perfectChaosEx: 65,
  catalysingEx: 45,
  sinistralAnnulEx: 95,
  dextralAnnulEx: 95,
  annulEx: 35,
  greaterEssenceEx: 45,
  perfectEssenceEx: 180,
  forgemarkEx: 260,
  bloodvialEx: 110,
};

const EXTRA_DEFAULT_CRAFT_PRICES = {
  perfectChaosEx: 65,
  catalysingEx: 45,
  sinistralAnnulEx: 95,
  dextralAnnulEx: 95,
};

const PRICE_ALIASES: Record<string, keyof ExtendedCraftPrices> = {
  base: "baseEx",
  baseEx: "baseEx",
  alchemy: "alchemyEx",
  alchemyEx: "alchemyEx",
  exalt: "exaltEx",
  exalted: "exaltEx",
  exaltEx: "exaltEx",
  greater_exalt: "greaterExaltEx",
  greater_exalted: "greaterExaltEx",
  greaterExaltEx: "greaterExaltEx",
  perfect_exalt: "perfectExaltEx",
  perfect_exalted: "perfectExaltEx",
  perfectExaltEx: "perfectExaltEx",
  sinistral_exaltation: "sinistralExaltEx",
  omen_sinistral_exaltation: "sinistralExaltEx",
  sinistralExaltEx: "sinistralExaltEx",
  dextral_exaltation: "dextralExaltEx",
  omen_dextral_exaltation: "dextralExaltEx",
  dextralExaltEx: "dextralExaltEx",
  greater_exaltation: "greaterExaltOmenEx",
  omen_greater_exaltation: "greaterExaltOmenEx",
  greaterExaltOmenEx: "greaterExaltOmenEx",
  catalysing_exaltation: "catalysingEx",
  omen_catalysing_exaltation: "catalysingEx",
  catalysing: "catalysingEx",
  catalysingEx: "catalysingEx",
  whittling: "whittlingEx",
  omen_whittling: "whittlingEx",
  whittlingEx: "whittlingEx",
  chaos: "chaosEx",
  chaosEx: "chaosEx",
  greater_chaos: "greaterChaosEx",
  greaterChaosEx: "greaterChaosEx",
  perfect_chaos: "perfectChaosEx",
  perfectChaosEx: "perfectChaosEx",
  annul: "annulEx",
  annulEx: "annulEx",
  sinistral_annulment: "sinistralAnnulEx",
  omen_sinistral_annulment: "sinistralAnnulEx",
  sinistralAnnulEx: "sinistralAnnulEx",
  dextral_annulment: "dextralAnnulEx",
  omen_dextral_annulment: "dextralAnnulEx",
  dextralAnnulEx: "dextralAnnulEx",
  greater_essence: "greaterEssenceEx",
  essence: "greaterEssenceEx",
  essence_greater: "greaterEssenceEx",
  greaterEssenceEx: "greaterEssenceEx",
  perfect_essence: "perfectEssenceEx",
  essence_perfect: "perfectEssenceEx",
  perfectEssenceEx: "perfectEssenceEx",
  forgemark: "forgemarkEx",
  forgemark_lock: "forgemarkEx",
  forgemarkEx: "forgemarkEx",
  bloodvial: "bloodvialEx",
  bloodvial_imprint: "bloodvialEx",
  bloodvialEx: "bloodvialEx",
};

export function mergeCraftPrices(raw?: CraftPrices | Record<string, number>): {
  resolved: ExtendedCraftPrices;
  pricesUsed: Record<string, number>;
} {
  const resolved: ExtendedCraftPrices = { ...DEFAULT_CRAFT_PRICES, ...EXTRA_DEFAULT_CRAFT_PRICES };
  const pricesUsed: Record<string, number> = { ...DEFAULT_CRAFT_PRICES, ...EXTRA_DEFAULT_CRAFT_PRICES };
  if (!raw) return { resolved, pricesUsed };

  for (const [key, val] of Object.entries(raw)) {
    if (typeof val !== "number" || !Number.isFinite(val) || val < 0) continue;
    const mapped = PRICE_ALIASES[key];
    if (mapped) {
      resolved[mapped] = val;
      pricesUsed[mapped] = val;
    } else {
      pricesUsed[key] = val;
    }
  }
  return { resolved, pricesUsed };
}

export interface SspSolveOptions {
  includeEssences?: boolean;
  includeForgemarks?: boolean;
  forgemarkConfig?: ForgemarkConfig;
  /** Optional subset of target indices that have a deterministic Essence mod; defaults to all targets when includeEssences is true. */
  essenceTargetIndices?: number[];
}

export type SspActionId =
  | "exalt"
  | "exalt_greater"
  | "exalt_perfect"
  | "sinistral_exaltation"
  | "dextral_exaltation"
  | "catalysing_exaltation"
  | "greater_exaltation"
  | "whittling_chaos"
  | "annul"
  | "essence_greater"
  | "essence_perfect"
  | "forgemark_bloodvial"
  | "restart";

export interface SspState {
  hitMask: number;
  junkP: number;
  junkS: number;
}

export interface SspTransition {
  hitMask: number;
  junkP: number;
  junkS: number;
  prob: number;
}

export interface SspPolicyEntry {
  state: SspState;
  actionId: SspActionId;
  action: string;
  costEx: number;
  expectedRemainingEx: number;
  bestContinueEx: number;
  hitProb: number;
  shouldRestart: boolean;
  transitions: SspTransition[];
  prematureLockWarning?: string;
}

export interface SspPrincipalStep {
  step: number;
  state: SspState;
  actionId: SspActionId;
  action: string;
  targetLabels: string[];
  costEx: number;
  hitProb: number;
  expectedRemainingEx: number;
  onHitState: SspState;
  onMissState: SspState | null;
  onMissAction: string;
}

export interface SspMdpResult {
  targets: string[];
  targetGroups: string[];
  targetSides: AffixSide[];
  goalMask: number;
  maxPrefixes: number;
  maxSuffixes: number;
  restartCostEx: number;
  optimalEvEx: number;
  initialRemainingEx: number;
  policy: Record<string, SspPolicyEntry>;
  restartStatesCount: number;
  principalPath: SspPrincipalStep[];
  iterations: number;
  converged: boolean;
  maxDelta: number;
  mechanicsUsed: string[];
  provisionalNotes: string[];
  prematureLockWarning?: string;
}

export function sspStateKey(hitMask: number, junkP: number, junkS: number): string {
  return `${hitMask}:${junkP}:${junkS}`;
}

interface DrawOutcome {
  /** Index of target bit hit, or -1 for junk prefix, or -2 for junk suffix. */
  kind: number;
  prob: number;
}

interface ActionSpec {
  actionId: SspActionId;
  action: string;
  costEx: number;
  hitProb: number;
  transitions: Array<{ toIdx: number; hitMask: number; junkP: number; junkS: number; prob: number }>;
}

/**
 * Solves (I - P) V = c via Gaussian elimination with partial pivoting.
 * Returns null if the policy matrix is singular (improper / zero-escape cycle).
 */
function solveLinearSystem(A: Float64Array[], b: Float64Array): Float64Array | null {
  const n = b.length;
  const M = A.map((row, i) => {
    const copy = new Float64Array(n + 1);
    copy.set(row);
    copy[n] = b[i]!;
    return copy;
  });

  for (let col = 0; col < n; col++) {
    let pivot = col;
    let maxVal = Math.abs(M[col]![col]!);
    for (let row = col + 1; row < n; row++) {
      const v = Math.abs(M[row]![col]!);
      if (v > maxVal) {
        maxVal = v;
        pivot = row;
      }
    }
    if (maxVal < 1e-12) return null;
    if (pivot !== col) {
      const tmp = M[col]!;
      M[col] = M[pivot]!;
      M[pivot] = tmp;
    }

    const pRow = M[col]!;
    const inv = 1 / pRow[col]!;
    for (let j = col; j <= n; j++) pRow[j] = pRow[j]! * inv;

    for (let row = 0; row < n; row++) {
      if (row === col) continue;
      const rRow = M[row]!;
      const factor = rRow[col]!;
      if (factor === 0) continue;
      for (let j = col; j <= n; j++) {
        rRow[j] = rRow[j]! - factor * pRow[j]!;
      }
    }
  }

  const x = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    const val = M[i]![n]!;
    if (!Number.isFinite(val) || val < -1e-6) return null;
    x[i] = Math.max(0, val);
  }
  return x;
}

function popcount(x: number): number {
  let c = 0;
  let v = x;
  while (v > 0) {
    c += v & 1;
    v >>>= 1;
  }
  return c;
}

/**
 * Finite-state Stochastic Shortest-Path (SSP) MDP solver over `(hitMask, junkP, junkS)`
 * for 1..4 target mods on PoE2 items. Computes exact Bellman optimal values `V*(s)`,
 * optimal action & sunk-cost restart policy, and principal hit path with exact on-miss recovery.
 */
export function solveCraftSspMdp(
  input: SspSolveOptions & {
    pool: ModPoolSpec;
    ilvl: number;
    targets: string[];
    prices?: CraftPrices | Record<string, number>;
    tolerance?: number;
    maxIterations?: number;
  },
): SspMdpResult | null {
  const n = input.targets.length;
  if (n < 1 || n > 4) return null;

  const maxP = input.pool.maxPrefixes ?? 3;
  const maxS = input.pool.maxSuffixes ?? 3;
  if (maxP <= 0 && maxS <= 0) return null;

  const { resolved: prices } = mergeCraftPrices(input.prices);
  const restartCostEx = prices.baseEx + prices.alchemyEx;
  const tolerance = input.tolerance ?? 1e-3;
  const maxIterations = input.maxIterations ?? 200;

  const includeEssences = input.includeEssences === true;
  const essenceEligible = new Set<number>();
  if (includeEssences) {
    if (input.essenceTargetIndices) {
      for (const idx of input.essenceTargetIndices) {
        if (Number.isInteger(idx) && idx >= 0 && idx < n) essenceEligible.add(idx);
      }
    } else {
      for (let k = 0; k < n; k++) essenceEligible.add(k);
    }
  }

  const includeForgemarks = input.includeForgemarks === true || input.forgemarkConfig?.enabled === true;
  const rawPreserveProb = input.forgemarkConfig?.preserveLockedProb ?? 1.0;
  const preserveLockedProb = Math.max(0, Math.min(1, Number.isFinite(rawPreserveProb) ? rawPreserveProb : 1.0));
  const minTargetsBeforeLock = Math.max(1, Math.floor(input.forgemarkConfig?.minTargetsBeforeLock ?? 2));

  // Resolve each target to a distinct mod group and side.
  const targetGroups: string[] = [];
  const targetSides: AffixSide[] = [];
  const usedGroups = new Set<string>();

  for (let k = 0; k < n; k++) {
    const res = computeCraftOdds({
      pool: input.pool,
      ilvl: input.ilvl,
      target: input.targets[k]!,
      lever: "exalt",
      existingGroups: [],
      openPrefixes: maxP,
      openSuffixes: maxS,
    });
    if (res.hitProbability <= 0 || res.matchedTiers.length === 0) return null;

    const chosenTier = res.matchedTiers.find((t) => !usedGroups.has(t.group.toLowerCase()));
    if (!chosenTier) return null; // Duplicate/overlapping mod group cannot coexist on one item
    usedGroups.add(chosenTier.group.toLowerCase());
    targetGroups.push(chosenTier.group);
    targetSides.push(chosenTier.side);
  }

  const totalTargetP = targetSides.filter((s) => s === "prefix").length;
  const totalTargetS = targetSides.filter((s) => s === "suffix").length;
  if (totalTargetP > maxP || totalTargetS > maxS) return null;

  const goalMask = (1 << n) - 1;

  // Enumerate all valid non-terminal states.
  const states: SspState[] = [];
  const stateIndex = new Map<string, number>();

  const hitCountsForMask = (mask: number): { hitP: number; hitS: number } => {
    let hitP = 0;
    let hitS = 0;
    for (let k = 0; k < n; k++) {
      if ((mask & (1 << k)) !== 0) {
        if (targetSides[k] === "prefix") hitP++;
        else hitS++;
      }
    }
    return { hitP, hitS };
  };

  for (let hitMask = 0; hitMask < goalMask; hitMask++) {
    const { hitP, hitS } = hitCountsForMask(hitMask);
    if (hitP > maxP || hitS > maxS) continue;
    for (let junkP = 0; junkP <= maxP - hitP; junkP++) {
      for (let junkS = 0; junkS <= maxS - hitS; junkS++) {
        const idx = states.length;
        states.push({ hitMask, junkP, junkS });
        stateIndex.set(sspStateKey(hitMask, junkP, junkS), idx);
      }
    }
  }

  const M = states.length;
  if (M === 0) return null;

  // Precompute best PoE2 Breach Catalyst per target on jewelry (only when mod pool tiers carry tags)
  const isJewelry = /ring|amulet|belt/i.test(input.pool.itemClass);
  const targetCatalysts: Array<CatalystSpec | null> = new Array(n).fill(null);
  if (isJewelry) {
    for (let k = 0; k < n; k++) {
      const sideOmen = targetSides[k] === "prefix" ? "sinistral_exaltation" : "dextral_exaltation";
      const bestCat = findBestCatalystForTarget({
        pool: input.pool,
        ilvl: input.ilvl,
        target: input.targets[k]!,
        lever: "exalt_perfect",
        sideOmen,
        quality: 20,
        openPrefixes: maxP,
        openSuffixes: maxS,
      });
      if (bestCat) {
        targetCatalysts[k] = bestCat.catalyst;
      }
    }
  }

  // Cache single-draw distributions by (hitMask, openP, openS, lever, omen, catalyst).
  const drawCache = new Map<string, DrawOutcome[]>();

  const getSingleDraw = (
    hitMask: number,
    openP: number,
    openS: number,
    lever: string,
    omen: string | null,
    catalyst: string | null = null,
  ): DrawOutcome[] => {
    const cacheKey = `${hitMask}:${openP}:${openS}:${lever}:${omen ?? "none"}:${catalyst ?? "none"}`;
    const cached = drawCache.get(cacheKey);
    if (cached) return cached;

    const hasSinistral = Boolean(omen?.includes("sinistral"));
    const hasDextral = Boolean(omen?.includes("dextral"));
    const catQuality = catalyst ? 20 : undefined;

    if (openP + openS <= 0) {
      drawCache.set(cacheKey, []);
      return [];
    }
    if (hasSinistral && !hasDextral && openP <= 0) {
      drawCache.set(cacheKey, []);
      return [];
    }
    if (hasDextral && !hasSinistral && openS <= 0) {
      drawCache.set(cacheKey, []);
      return [];
    }

    const existingGroups: string[] = [];
    for (let k = 0; k < n; k++) {
      if ((hitMask & (1 << k)) !== 0) existingGroups.push(targetGroups[k]!);
    }

    const unmetIndices: number[] = [];
    for (let k = 0; k < n; k++) {
      if ((hitMask & (1 << k)) === 0) unmetIndices.push(k);
    }

    const effectiveOmens = (sideOverride?: "sinistral_exaltation" | "dextral_exaltation"): string[] | undefined => {
      const list: string[] = [];
      if (sideOverride) {
        list.push(sideOverride);
      } else {
        if (hasSinistral) list.push("sinistral_exaltation");
        if (hasDextral) list.push("dextral_exaltation");
      }
      if (catalyst) list.push("catalysing_exaltation");
      return list.length > 0 ? list : undefined;
    };

    // Determine prefix vs suffix pool weights using computeCraftOdds
    let prefixPoolW = 0;
    let suffixPoolW = 0;
    const probeTarget = input.targets[unmetIndices[0] ?? 0]!;

    if ((hasSinistral && !hasDextral) || (!hasDextral && openS === 0)) {
      const r = computeCraftOdds({
        pool: input.pool,
        ilvl: input.ilvl,
        target: probeTarget,
        lever,
        omens: effectiveOmens(),
        catalyst,
        quality: catQuality,
        existingGroups,
        openPrefixes: openP,
        openSuffixes: openS,
      });
      prefixPoolW = r.totalPoolWeight;
    } else if ((hasDextral && !hasSinistral) || (!hasSinistral && openP === 0)) {
      const r = computeCraftOdds({
        pool: input.pool,
        ilvl: input.ilvl,
        target: probeTarget,
        lever,
        omens: effectiveOmens(),
        catalyst,
        quality: catQuality,
        existingGroups,
        openPrefixes: openP,
        openSuffixes: openS,
      });
      suffixPoolW = r.totalPoolWeight;
    } else {
      const rp = computeCraftOdds({
        pool: input.pool,
        ilvl: input.ilvl,
        target: probeTarget,
        lever,
        omens: effectiveOmens("sinistral_exaltation"),
        catalyst,
        quality: catQuality,
        existingGroups,
        openPrefixes: openP,
        openSuffixes: openS,
      });
      const rs = computeCraftOdds({
        pool: input.pool,
        ilvl: input.ilvl,
        target: probeTarget,
        lever,
        omens: effectiveOmens("dextral_exaltation"),
        catalyst,
        quality: catQuality,
        existingGroups,
        openPrefixes: openP,
        openSuffixes: openS,
      });
      prefixPoolW = rp.totalPoolWeight;
      suffixPoolW = rs.totalPoolWeight;
    }

    const totalPoolW = prefixPoolW + suffixPoolW;
    if (totalPoolW <= 0) {
      drawCache.set(cacheKey, []);
      return [];
    }

    const outcomes: DrawOutcome[] = [];
    let hitPrefixW = 0;
    let hitSuffixW = 0;
    let sumHitProb = 0;

    for (const k of unmetIndices) {
      const r = computeCraftOdds({
        pool: input.pool,
        ilvl: input.ilvl,
        target: input.targets[k]!,
        lever,
        omens: effectiveOmens(),
        catalyst,
        quality: catQuality,
        existingGroups,
        openPrefixes: openP,
        openSuffixes: openS,
      });
      if (r.hitProbability <= 0) continue;
      // Ensure matched weight on target's resolved side aligns with state transitions
      const p = r.hitProbability;
      outcomes.push({ kind: k, prob: p });
      sumHitProb += p;
      if (targetSides[k] === "prefix") hitPrefixW += r.targetWeight;
      else hitSuffixW += r.targetWeight;
    }

    if (sumHitProb > 1) {
      for (const o of outcomes) o.prob /= sumHitProb;
      drawCache.set(cacheKey, outcomes);
      return outcomes;
    }

    const junkPrefixW = openP > 0 && !hasDextral ? Math.max(0, prefixPoolW - hitPrefixW) : 0;
    const junkSuffixW = openS > 0 && !hasSinistral ? Math.max(0, suffixPoolW - hitSuffixW) : 0;
    const junkTotalW = junkPrefixW + junkSuffixW;
    const remainingProb = Math.max(0, 1 - sumHitProb);

    if (remainingProb > 1e-12 && junkTotalW > 0) {
      if (junkPrefixW > 0) outcomes.push({ kind: -1, prob: remainingProb * (junkPrefixW / junkTotalW) });
      if (junkSuffixW > 0) outcomes.push({ kind: -2, prob: remainingProb * (junkSuffixW / junkTotalW) });
    } else if (remainingProb > 1e-12) {
      if (openP > 0 && !hasDextral) outcomes.push({ kind: -1, prob: remainingProb });
      else if (openS > 0 && !hasSinistral) outcomes.push({ kind: -2, prob: remainingProb });
    }

    drawCache.set(cacheKey, outcomes);
    return outcomes;
  };

  const applyOutcome = (
    hitMask: number,
    junkP: number,
    junkS: number,
    kind: number,
  ): { hitMask: number; junkP: number; junkS: number } => {
    if (kind >= 0) return { hitMask: hitMask | (1 << kind), junkP, junkS };
    if (kind === -1) return { hitMask, junkP: junkP + 1, junkS };
    return { hitMask, junkP, junkS: junkS + 1 };
  };

  const toTransitionArray = (map: Map<string, { hitMask: number; junkP: number; junkS: number; prob: number }>) => {
    const out: ActionSpec["transitions"] = [];
    for (const v of map.values()) {
      if (v.prob <= 1e-15) continue;
      const toIdx = v.hitMask === goalMask ? -1 : (stateIndex.get(sspStateKey(v.hitMask, v.junkP, v.junkS)) ?? -1);
      out.push({ toIdx, hitMask: v.hitMask, junkP: v.junkP, junkS: v.junkS, prob: v.prob });
    }
    return out;
  };

  const addTransition = (
    map: Map<string, { hitMask: number; junkP: number; junkS: number; prob: number }>,
    hitMask: number,
    junkP: number,
    junkS: number,
    prob: number,
  ) => {
    const k = sspStateKey(hitMask, junkP, junkS);
    const prev = map.get(k);
    if (prev) prev.prob += prob;
    else map.set(k, { hitMask, junkP, junkS, prob });
  };

  // Precompute candidate actions for every non-terminal state.
  const actionsByState: ActionSpec[][] = new Array(M);
  for (let i = 0; i < M; i++) {
    const st = states[i]!;
    const { hitMask, junkP, junkS } = st;
    const { hitP, hitS } = hitCountsForMask(hitMask);
    const openP = maxP - hitP - junkP;
    const openS = maxS - hitS - junkS;

    let hasUnmetPrefix = false;
    let hasUnmetSuffix = false;
    for (let k = 0; k < n; k++) {
      if ((hitMask & (1 << k)) === 0) {
        if (targetSides[k] === "prefix") hasUnmetPrefix = true;
        else hasUnmetSuffix = true;
      }
    }

    const actions: ActionSpec[] = [];

    const tryAddSingleExalt = (
      actionId: SspActionId,
      action: string,
      costEx: number,
      lever: string,
      omen: string | null,
      catalyst: string | null = null,
    ) => {
      const outcomes = getSingleDraw(hitMask, openP, openS, lever, omen, catalyst);
      if (outcomes.length === 0) return;
      const hitProb = outcomes.filter((o) => o.kind >= 0).reduce((s, o) => s + o.prob, 0);
      if (hitProb <= 0) return;
      const map = new Map<string, { hitMask: number; junkP: number; junkS: number; prob: number }>();
      for (const o of outcomes) {
        const next = applyOutcome(hitMask, junkP, junkS, o.kind);
        addTransition(map, next.hitMask, next.junkP, next.junkS, o.prob);
      }
      actions.push({ actionId, action, costEx, hitProb, transitions: toTransitionArray(map) });
    };

    if (openP + openS > 0) {
      tryAddSingleExalt("exalt", "Exalted Orb", prices.exaltEx, "exalt", null);
      tryAddSingleExalt("exalt_greater", "Greater Exalted Orb (lvl >= 35)", prices.greaterExaltEx, "exalt_greater", null);
      tryAddSingleExalt("exalt_perfect", "Perfect Exalted Orb (lvl >= 50)", prices.perfectExaltEx, "exalt_perfect", null);

      if (openP > 0 && hasUnmetPrefix && openS > 0) {
        tryAddSingleExalt(
          "sinistral_exaltation",
          "Omen of Sinistral Exaltation + Exalted Orb",
          prices.sinistralExaltEx + prices.exaltEx,
          "exalt",
          "sinistral_exaltation",
        );
        tryAddSingleExalt(
          "sinistral_exaltation",
          "Omen of Sinistral Exaltation + Greater Exalted Orb (lvl >= 35)",
          prices.sinistralExaltEx + prices.greaterExaltEx,
          "exalt_greater",
          "sinistral_exaltation",
        );
        tryAddSingleExalt(
          "sinistral_exaltation",
          "Omen of Sinistral Exaltation + Perfect Exalted Orb (lvl >= 50)",
          prices.sinistralExaltEx + prices.perfectExaltEx,
          "exalt_perfect",
          "sinistral_exaltation",
        );
      }
      if (openS > 0 && hasUnmetSuffix && openP > 0) {
        tryAddSingleExalt(
          "dextral_exaltation",
          "Omen of Dextral Exaltation + Exalted Orb",
          prices.dextralExaltEx + prices.exaltEx,
          "exalt",
          "dextral_exaltation",
        );
        tryAddSingleExalt(
          "dextral_exaltation",
          "Omen of Dextral Exaltation + Greater Exalted Orb (lvl >= 35)",
          prices.dextralExaltEx + prices.greaterExaltEx,
          "exalt_greater",
          "dextral_exaltation",
        );
        tryAddSingleExalt(
          "dextral_exaltation",
          "Omen of Dextral Exaltation + Perfect Exalted Orb (lvl >= 50)",
          prices.dextralExaltEx + prices.perfectExaltEx,
          "exalt_perfect",
          "dextral_exaltation",
        );
      }

      // Omen of Catalysing Exaltation combos on Jewelry (deduped by catalyst + side)
      if (isJewelry) {
        const seenCatCombos = new Set<string>();
        for (let k = 0; k < n; k++) {
          if ((hitMask & (1 << k)) !== 0) continue;
          const catSpec = targetCatalysts[k];
          if (!catSpec) continue;
          const sideK = targetSides[k]!;
          if (sideK === "prefix" && openP <= 0) continue;
          if (sideK === "suffix" && openS <= 0) continue;

          const needsSideOmen = (sideK === "prefix" && openS > 0) || (sideK === "suffix" && openP > 0);
          const sideOmen = needsSideOmen ? (sideK === "prefix" ? "sinistral_exaltation" : "dextral_exaltation") : null;
          const comboKey = `${catSpec.id}:${sideOmen ?? "direct"}`;
          if (seenCatCombos.has(comboKey)) continue;
          seenCatCombos.add(comboKey);

          const sideCost = sideOmen ? (sideK === "prefix" ? prices.sinistralExaltEx : prices.dextralExaltEx) : 0;
          const sideLabel =
            sideOmen === "sinistral_exaltation"
              ? "Omen of Sinistral Exaltation + "
              : sideOmen === "dextral_exaltation"
                ? "Omen of Dextral Exaltation + "
                : "";
          const catBaseCost = prices.catalysingEx + sideCost;

          tryAddSingleExalt(
            "catalysing_exaltation",
            `Omen of Catalysing Exaltation (${catSpec.name}) + ${sideLabel}Greater Exalted Orb (lvl >= 35)`,
            catBaseCost + prices.greaterExaltEx,
            "exalt_greater",
            sideOmen,
            catSpec.id,
          );
          tryAddSingleExalt(
            "catalysing_exaltation",
            `Omen of Catalysing Exaltation (${catSpec.name}) + ${sideLabel}Perfect Exalted Orb (lvl >= 50)`,
            catBaseCost + prices.perfectExaltEx,
            "exalt_perfect",
            sideOmen,
            catSpec.id,
          );
        }
      }
    }

    // Omen of Greater Exaltation (2 sequential exalt draws) when >= 2 open slots
    if (openP + openS >= 2) {
      const greaterExaltVariants: Array<{ lever: string; label: string; orbCost: number }> = [
        { lever: "exalt", label: "Omen of Greater Exaltation + Exalted Orb", orbCost: prices.exaltEx },
        { lever: "exalt_greater", label: "Omen of Greater Exaltation + Greater Exalted Orb (lvl >= 35)", orbCost: prices.greaterExaltEx },
        { lever: "exalt_perfect", label: "Omen of Greater Exaltation + Perfect Exalted Orb (lvl >= 50)", orbCost: prices.perfectExaltEx },
      ];
      for (const variant of greaterExaltVariants) {
        const firstOutcomes = getSingleDraw(hitMask, openP, openS, variant.lever, null);
        if (firstOutcomes.length === 0) continue;
        const map = new Map<string, { hitMask: number; junkP: number; junkS: number; prob: number }>();
        let hitProb = 0;
        for (const o1 of firstOutcomes) {
          const s1 = applyOutcome(hitMask, junkP, junkS, o1.kind);
          if (s1.hitMask === goalMask) {
            addTransition(map, s1.hitMask, s1.junkP, s1.junkS, o1.prob);
            hitProb += o1.prob;
            continue;
          }
          const c1 = hitCountsForMask(s1.hitMask);
          const op1 = maxP - c1.hitP - s1.junkP;
          const os1 = maxS - c1.hitS - s1.junkS;
          const secondOutcomes = getSingleDraw(s1.hitMask, op1, os1, variant.lever, null);
          if (secondOutcomes.length === 0) {
            addTransition(map, s1.hitMask, s1.junkP, s1.junkS, o1.prob);
            if (s1.hitMask !== hitMask) hitProb += o1.prob;
            continue;
          }
          for (const o2 of secondOutcomes) {
            const s2 = applyOutcome(s1.hitMask, s1.junkP, s1.junkS, o2.kind);
            const p = o1.prob * o2.prob;
            addTransition(map, s2.hitMask, s2.junkP, s2.junkS, p);
            if (s2.hitMask !== hitMask) hitProb += p;
          }
        }
        if (hitProb > 0) {
          actions.push({
            actionId: "greater_exaltation",
            action: variant.label,
            costEx: prices.greaterExaltOmenEx + variant.orbCost,
            hitProb: Math.min(1, hitProb),
            transitions: toTransitionArray(map),
          });
        }
      }
    }

    // Omen of Whittling + Chaos / Greater Chaos / Perfect Chaos (removes 1 junk mod and redraws from resulting open slots)
    const totalJunk = junkP + junkS;
    const hitBits: number[] = [];
    for (let k = 0; k < n; k++) {
      if ((hitMask & (1 << k)) !== 0) hitBits.push(k);
    }
    const totalMods = hitBits.length + totalJunk;

    if (totalJunk > 0) {
      const whittleVariants: Array<{ lever: string; label: string; orbCost: number }> = [
        { lever: "chaos", label: "Omen of Whittling + Chaos Orb", orbCost: prices.chaosEx },
        { lever: "chaos_greater", label: "Omen of Whittling + Greater Chaos Orb (lvl >= 35)", orbCost: prices.greaterChaosEx },
        { lever: "chaos_perfect", label: "Omen of Whittling + Perfect Chaos Orb (lvl >= 50)", orbCost: prices.perfectChaosEx },
      ];
      for (const wv of whittleVariants) {
        const map = new Map<string, { hitMask: number; junkP: number; junkS: number; prob: number }>();
        let hitProb = 0;

        if (junkP > 0) {
          const w = junkP / totalJunk;
          const outcomes = getSingleDraw(hitMask, openP + 1, openS, wv.lever, null);
          for (const o of outcomes) {
            const next = applyOutcome(hitMask, junkP - 1, junkS, o.kind);
            const p = w * o.prob;
            addTransition(map, next.hitMask, next.junkP, next.junkS, p);
            if (o.kind >= 0) hitProb += p;
          }
        }
        if (junkS > 0) {
          const w = junkS / totalJunk;
          const outcomes = getSingleDraw(hitMask, openP, openS + 1, wv.lever, null);
          for (const o of outcomes) {
            const next = applyOutcome(hitMask, junkP, junkS - 1, o.kind);
            const p = w * o.prob;
            addTransition(map, next.hitMask, next.junkP, next.junkS, p);
            if (o.kind >= 0) hitProb += p;
          }
        }

        if (hitProb > 0) {
          actions.push({
            actionId: "whittling_chaos",
            action: wv.label,
            costEx: prices.whittlingEx + wv.orbCost,
            hitProb,
            transitions: toTransitionArray(map),
          });
        }
      }

      // Orb of Annulment (removes random mod) + Sinistral/Dextral Annulment (side-targeted!)
      if (totalMods > 0) {
        const annulMap = new Map<string, { hitMask: number; junkP: number; junkS: number; prob: number }>();
        if (junkP > 0) addTransition(annulMap, hitMask, junkP - 1, junkS, junkP / totalMods);
        if (junkS > 0) addTransition(annulMap, hitMask, junkP, junkS - 1, junkS / totalMods);
        for (const k of hitBits) {
          addTransition(annulMap, hitMask & ~(1 << k), junkP, junkS, 1 / totalMods);
        }
        actions.push({
          actionId: "annul",
          action: "Orb of Annulment",
          costEx: prices.annulEx,
          hitProb: 0,
          transitions: toTransitionArray(annulMap),
        });

        // Omen of Sinistral Annulment (removes a prefix only — zero risk to suffix hits!)
        const prefixMods = hitP + junkP;
        if (junkP > 0 && prefixMods > 0 && hitS > 0) {
          const sinAnnulMap = new Map<string, { hitMask: number; junkP: number; junkS: number; prob: number }>();
          addTransition(sinAnnulMap, hitMask, junkP - 1, junkS, junkP / prefixMods);
          for (const k of hitBits) {
            if (targetSides[k] === "prefix") {
              addTransition(sinAnnulMap, hitMask & ~(1 << k), junkP, junkS, 1 / prefixMods);
            }
          }
          actions.push({
            actionId: "annul",
            action: "Omen of Sinistral Annulment + Orb of Annulment",
            costEx: prices.sinistralAnnulEx + prices.annulEx,
            hitProb: 0,
            transitions: toTransitionArray(sinAnnulMap),
          });
        }

        // Omen of Dextral Annulment (removes a suffix only — zero risk to prefix hits!)
        const suffixMods = hitS + junkS;
        if (junkS > 0 && suffixMods > 0 && hitP > 0) {
          const dexAnnulMap = new Map<string, { hitMask: number; junkP: number; junkS: number; prob: number }>();
          addTransition(dexAnnulMap, hitMask, junkP, junkS - 1, junkS / suffixMods);
          for (const k of hitBits) {
            if (targetSides[k] === "suffix") {
              addTransition(dexAnnulMap, hitMask & ~(1 << k), junkP, junkS, 1 / suffixMods);
            }
          }
          actions.push({
            actionId: "annul",
            action: "Omen of Dextral Annulment + Orb of Annulment",
            costEx: prices.dextralAnnulEx + prices.annulEx,
            hitProb: 0,
            transitions: toTransitionArray(dexAnnulMap),
          });
        }
      }
    }

    // Specific Greater Essence (fresh base magic -> rare) and Perfect Essence (Crystallisation on rare)
    if (includeEssences && essenceEligible.size > 0) {
      if (hitMask === 0 && junkP === 0 && junkS === 0) {
        for (const k of essenceEligible) {
          const sideK = targetSides[k]!;
          const hasSlot = sideK === "prefix" ? openP > 0 : openS > 0;
          if (!hasSlot) continue;

          const nextMask = 1 << k;
          const remOpenP = maxP - (sideK === "prefix" ? 1 : 0);
          const remOpenS = maxS - (sideK === "suffix" ? 1 : 0);
          const remTotal = remOpenP + remOpenS;
          const essMap = new Map<string, { hitMask: number; junkP: number; junkS: number; prob: number }>();
          if (remTotal <= 0) {
            addTransition(essMap, nextMask, 0, 0, 1);
          } else {
            if (remOpenP > 0) addTransition(essMap, nextMask, 1, 0, remOpenP / remTotal);
            if (remOpenS > 0) addTransition(essMap, nextMask, 0, 1, remOpenS / remTotal);
          }
          actions.push({
            actionId: "essence_greater",
            action: `Greater Essence for "${input.targets[k]!}"`,
            costEx: prices.greaterEssenceEx,
            hitProb: 1,
            transitions: toTransitionArray(essMap),
          });
        }
      } else if (totalMods > 0) {
        for (const k of essenceEligible) {
          if ((hitMask & (1 << k)) !== 0) continue;
          const sideK = targetSides[k]!;
          const canPlace =
            sideK === "prefix"
              ? openP > 0 || (hitS === 0 && junkS === 0)
              : openS > 0 || (hitP === 0 && junkP === 0);
          if (!canPlace) continue;

          const perfMap = new Map<string, { hitMask: number; junkP: number; junkS: number; prob: number }>();
          if (junkP > 0) {
            addTransition(perfMap, hitMask | (1 << k), junkP - 1, junkS, junkP / totalMods);
          }
          if (junkS > 0) {
            addTransition(perfMap, hitMask | (1 << k), junkP, junkS - 1, junkS / totalMods);
          }
          for (const b of hitBits) {
            addTransition(perfMap, (hitMask & ~(1 << b)) | (1 << k), junkP, junkS, 1 / totalMods);
          }
          actions.push({
            actionId: "essence_perfect",
            action: `Perfect Essence for "${input.targets[k]!}"`,
            costEx: prices.perfectEssenceEx,
            hitProb: totalJunk / totalMods,
            transitions: toTransitionArray(perfMap),
          });
        }
      }
    }

    // Conquerors 1.0 Treasury Reforging (provisional pre-launch placeholders: Forgemark + Bloodvial)
    if (includeForgemarks && hitBits.length >= 1 && totalJunk > 0) {
      const fmMap = new Map<string, { hitMask: number; junkP: number; junkS: number; prob: number }>();
      if (preserveLockedProb > 1e-12) {
        addTransition(fmMap, hitMask, 0, 0, preserveLockedProb);
      }
      const failProb = 1 - preserveLockedProb;
      if (failProb > 1e-12) {
        const perHitFail = failProb / hitBits.length;
        for (const b of hitBits) {
          addTransition(fmMap, hitMask & ~(1 << b), 0, 0, perHitFail);
        }
      }
      actions.push({
        actionId: "forgemark_bloodvial",
        action: "Forgemark + Bloodvial [provisional Conquerors Reforging placeholder] (lock hits, strip junk)",
        costEx: prices.forgemarkEx + prices.bloodvialEx,
        hitProb: preserveLockedProb,
        transitions: toTransitionArray(fmMap),
      });
    }

    // Restart on fresh base (available for every state != (0, 0, 0))
    if (i !== 0) {
      actions.push({
        actionId: "restart",
        action: "Restart on fresh base",
        costEx: restartCostEx,
        hitProb: 0,
        transitions: [{ toIdx: 0, hitMask: 0, junkP: 0, junkS: 0, prob: 1 }],
      });
    }

    actionsByState[i] = actions;
  }

  // Ensure initial state (0,0,0) has at least one hit-capable action
  if (!actionsByState[0] || actionsByState[0].length === 0) return null;

  // Helper: evaluate Q(i, a) given V with self-loop elimination
  const evalQ = (i: number, a: ActionSpec, V: Float64Array): number => {
    let pSelf = 0;
    let expectedFuture = 0;
    for (const tr of a.transitions) {
      if (tr.toIdx === i) pSelf += tr.prob;
      else if (tr.toIdx >= 0) expectedFuture += tr.prob * V[tr.toIdx]!;
    }
    const denom = 1 - pSelf;
    if (denom <= 1e-12) return Infinity;
    return (a.costEx + expectedFuture) / denom;
  };

  // Build an initial proper policy: pick minimum costEx/hitProb exalt-like action, else restart
  const policyIdx = new Int32Array(M);
  for (let i = 0; i < M; i++) {
    const actions = actionsByState[i]!;
    let chosen = -1;
    let bestScore = Infinity;
    for (let a = 0; a < actions.length; a++) {
      const act = actions[a]!;
      if (
        act.actionId === "restart" ||
        act.actionId === "annul" ||
        act.actionId === "whittling_chaos" ||
        act.actionId === "essence_perfect" ||
        act.actionId === "forgemark_bloodvial"
      ) {
        continue;
      }
      if (act.hitProb <= 0) continue;
      const score = act.costEx / act.hitProb;
      if (score < bestScore) {
        bestScore = score;
        chosen = a;
      }
    }
    if (chosen === -1) {
      chosen = actions.findIndex((a) => a.actionId === "restart");
    }
    if (chosen === -1) chosen = 0;
    policyIdx[i] = chosen;
  }

  const evaluatePolicyLinear = (pi: Int32Array): Float64Array | null => {
    const A: Float64Array[] = new Array(M);
    const b = new Float64Array(M);
    for (let i = 0; i < M; i++) {
      const row = new Float64Array(M);
      row[i] = 1;
      const act = actionsByState[i]![pi[i]!]!;
      b[i] = act.costEx;
      for (const tr of act.transitions) {
        if (tr.toIdx >= 0) row[tr.toIdx] = row[tr.toIdx]! - tr.prob;
      }
      A[i] = row;
    }
    return solveLinearSystem(A, b);
  };

  let V = evaluatePolicyLinear(policyIdx);
  if (!V) {
    // Fallback upper-bound initialization if initial policy matrix was singular
    const upperBound = Math.max(100, restartCostEx * 20);
    V = new Float64Array(M).fill(restartCostEx + upperBound);
  } else {
    // Howard Policy Iteration (converges to exact V* in ~3-6 steps even for tiny hit probabilities)
    for (let piIter = 0; piIter < 30; piIter++) {
      let changed = false;
      for (let i = 0; i < M; i++) {
        const actions = actionsByState[i]!;
        const curA = policyIdx[i]!;
        let bestA = curA;
        let bestQ = evalQ(i, actions[curA]!, V);
        for (let a = 0; a < actions.length; a++) {
          if (a === curA) continue;
          const q = evalQ(i, actions[a]!, V);
          if (q < bestQ - 1e-9) {
            bestQ = q;
            bestA = a;
          }
        }
        if (bestA !== curA) {
          policyIdx[i] = bestA;
          changed = true;
        }
      }
      if (!changed) break;
      const nextV = evaluatePolicyLinear(policyIdx);
      if (!nextV) break;
      V = nextV;
    }
  }

  // Gauss-Seidel Bellman value iteration in reverse topological order until maxDelta < tolerance
  const sweepOrder = Array.from({ length: M }, (_, i) => i).sort((a, b) => {
    const sa = states[a]!;
    const sb = states[b]!;
    const depthA = popcount(sa.hitMask) + sa.junkP + sa.junkS;
    const depthB = popcount(sb.hitMask) + sb.junkP + sb.junkS;
    return depthB - depthA;
  });

  let iterations = 0;
  let maxDelta = Infinity;
  for (let iter = 1; iter <= maxIterations; iter++) {
    iterations = iter;
    maxDelta = 0;
    for (const i of sweepOrder) {
      const actions = actionsByState[i]!;
      let bestQ = Infinity;
      let bestA = 0;
      for (let a = 0; a < actions.length; a++) {
        const q = evalQ(i, actions[a]!, V);
        if (q < bestQ) {
          bestQ = q;
          bestA = a;
        }
      }
      const delta = Math.abs(bestQ - V[i]!);
      if (delta > maxDelta) maxDelta = delta;
      V[i] = bestQ;
      policyIdx[i] = bestA;
    }
    if (maxDelta < tolerance) break;
  }

  const initialRemainingEx = V[0]!;
  const optimalEvEx = initialRemainingEx + restartCostEx;

  // Build final policy map
  const policy: Record<string, SspPolicyEntry> = {};
  let restartStatesCount = 0;

  for (let i = 0; i < M; i++) {
    const st = states[i]!;
    const actions = actionsByState[i]!;
    let bestNonRestartIdx = -1;
    let bestNonRestartQ = Infinity;
    let restartActionIdx = -1;
    let restartQ = Infinity;

    for (let a = 0; a < actions.length; a++) {
      const act = actions[a]!;
      const q = evalQ(i, act, V);
      if (act.actionId === "restart") {
        restartActionIdx = a;
        restartQ = q;
      } else if (q < bestNonRestartQ) {
        bestNonRestartQ = q;
        bestNonRestartIdx = a;
      }
    }

    const { hitP, hitS } = hitCountsForMask(st.hitMask);
    const openSlots = maxP - hitP - st.junkP + (maxS - hitS - st.junkS);

    let chosenIdx: number;
    let chosenQ: number;
    if (bestNonRestartIdx === -1) {
      chosenIdx = restartActionIdx;
      chosenQ = restartQ;
    } else if (restartActionIdx !== -1 && (restartQ < bestNonRestartQ - 1e-9 || (openSlots === 0 && restartQ <= bestNonRestartQ + 1e-9))) {
      chosenIdx = restartActionIdx;
      chosenQ = restartQ;
    } else {
      chosenIdx = bestNonRestartIdx;
      chosenQ = bestNonRestartQ;
    }

    const chosen = actions[chosenIdx]!;
    const shouldRestart = chosen.actionId === "restart";
    if (shouldRestart) restartStatesCount++;

    const hitCount = popcount(st.hitMask);
    const entryPrematureLockWarning =
      chosen.actionId === "forgemark_bloodvial" && hitCount < minTargetsBeforeLock
        ? `Premature lock warning: locking ${hitCount} target(s) below recommended minimum (${minTargetsBeforeLock}) before Forgemark + Bloodvial (provisional Conquerors Reforging placeholder).`
        : undefined;

    policy[sspStateKey(st.hitMask, st.junkP, st.junkS)] = {
      state: st,
      actionId: chosen.actionId,
      action: chosen.action,
      costEx: chosen.costEx,
      expectedRemainingEx: chosenQ,
      bestContinueEx: bestNonRestartQ,
      hitProb: chosen.hitProb,
      shouldRestart,
      transitions: chosen.transitions.map((t) => ({
        hitMask: t.hitMask,
        junkP: t.junkP,
        junkS: t.junkS,
        prob: t.prob,
      })),
      ...(entryPrematureLockWarning ? { prematureLockWarning: entryPrematureLockWarning } : {}),
    };
  }

  // Extract principal hit path starting from (0, 0, 0)
  const principalPath: SspPrincipalStep[] = [];
  let cur: SspState = { hitMask: 0, junkP: 0, junkS: 0 };
  const visitedPrincipal = new Set<string>();
  const maxPrincipalSteps = n + 6;
  for (let stepNum = 1; stepNum <= maxPrincipalSteps && cur.hitMask !== goalMask; stepNum++) {
    const curKey = sspStateKey(cur.hitMask, cur.junkP, cur.junkS);
    if (visitedPrincipal.has(curKey)) break;
    visitedPrincipal.add(curKey);

    const entry = policy[curKey];
    if (!entry) break;

    const destRemainingEv = (tr: SspTransition): number =>
      tr.hitMask === goalMask
        ? 0
        : (policy[sspStateKey(tr.hitMask, tr.junkP, tr.junkS)]?.expectedRemainingEx ?? Infinity);

    let hitTransitions = entry.transitions
      .filter((tr) => (tr.hitMask & cur.hitMask) === cur.hitMask && (tr.hitMask & ~cur.hitMask) !== 0)
      .sort((a, b) => destRemainingEv(a) - destRemainingEv(b) || b.prob - a.prob || a.hitMask - b.hitMask);
    if (hitTransitions.length === 0) {
      hitTransitions = entry.transitions
        .filter((tr) => (tr.hitMask & ~cur.hitMask) !== 0)
        .sort((a, b) => destRemainingEv(a) - destRemainingEv(b) || b.prob - a.prob || a.hitMask - b.hitMask);
    }

    let bestHit = hitTransitions[0];
    let isCleanupStep = false;
    if (!bestHit) {
      const curJunk = cur.junkP + cur.junkS;
      const cleanupTransitions = entry.transitions
        .filter((tr) => tr.hitMask === cur.hitMask && tr.junkP + tr.junkS < curJunk)
        .sort((a, b) => b.prob - a.prob);
      bestHit = cleanupTransitions[0];
      if (!bestHit) break;
      isCleanupStep = true;
    }

    const gainedMask = bestHit.hitMask & ~cur.hitMask;
    const targetLabels: string[] = [];
    for (let k = 0; k < n; k++) {
      if ((gainedMask & (1 << k)) !== 0) targetLabels.push(input.targets[k]!);
    }

    const missTransitions = isCleanupStep
      ? entry.transitions
          .filter((tr) => tr.hitMask !== cur.hitMask || tr.junkP + tr.junkS >= cur.junkP + cur.junkS)
          .sort((a, b) => b.prob - a.prob)
      : entry.transitions
          .filter((tr) => tr.hitMask === cur.hitMask || (tr.hitMask & cur.hitMask) !== cur.hitMask)
          .sort((a, b) => b.prob - a.prob);
    const bestMiss = missTransitions[0] ?? null;

    let onMissAction = isCleanupStep
      ? "Guaranteed lock preservation — all junk stripped"
      : "Guaranteed hit — no miss branch";
    let onMissState: SspState | null = null;
    if (bestMiss) {
      onMissState = { hitMask: bestMiss.hitMask, junkP: bestMiss.junkP, junkS: bestMiss.junkS };
      const missPolicy = policy[sspStateKey(bestMiss.hitMask, bestMiss.junkP, bestMiss.junkS)];
      if (missPolicy) {
        if (missPolicy.shouldRestart) {
          onMissAction = Number.isFinite(missPolicy.bestContinueEx)
            ? `Restart on fresh base (remaining EV ${Math.round(missPolicy.bestContinueEx)} ex > ${Math.round(optimalEvEx)} ex fresh start)`
            : `Restart on fresh base (slots full — ${Math.round(optimalEvEx)} ex fresh start)`;
        } else {
          onMissAction = `${missPolicy.action} (remaining EV ${Math.round(missPolicy.expectedRemainingEx)} ex vs ${Math.round(optimalEvEx)} ex restart)`;
        }
      }
    }

    const onHitState: SspState = { hitMask: bestHit.hitMask, junkP: bestHit.junkP, junkS: bestHit.junkS };
    const stepAction =
      isCleanupStep || entry.actionId === "essence_greater" || entry.actionId === "essence_perfect"
        ? entry.action
        : `${entry.action} for "${targetLabels.join(" + ")}"`;

    principalPath.push({
      step: stepNum,
      state: cur,
      actionId: entry.actionId,
      action: stepAction,
      targetLabels,
      costEx: entry.costEx,
      hitProb: entry.hitProb,
      expectedRemainingEx: entry.expectedRemainingEx,
      onHitState,
      onMissState,
      onMissAction,
    });

    cur = onHitState;
  }

  // Collect reachable optimal-policy mechanics (principal path first, then BFS over reachable states)
  const mechanicsSet = new Set<string>();
  for (const step of principalPath) {
    if (step.actionId !== "restart") mechanicsSet.add(step.actionId);
  }

  let prematureLockWarning: string | undefined;
  const bfsVisited = new Set<string>();
  const bfsQueue: string[] = [sspStateKey(0, 0, 0)];
  bfsVisited.add(sspStateKey(0, 0, 0));

  while (bfsQueue.length > 0) {
    const key = bfsQueue.shift()!;
    const entry = policy[key];
    if (!entry) continue;
    if (entry.actionId !== "restart") {
      mechanicsSet.add(entry.actionId);
    }
    if (entry.prematureLockWarning && !prematureLockWarning) {
      prematureLockWarning = entry.prematureLockWarning;
    }
    for (const tr of entry.transitions) {
      if (tr.hitMask === goalMask || tr.prob <= 1e-12) continue;
      const nextKey = sspStateKey(tr.hitMask, tr.junkP, tr.junkS);
      if (!bfsVisited.has(nextKey)) {
        bfsVisited.add(nextKey);
        bfsQueue.push(nextKey);
      }
    }
  }

  const mechanicsUsed = [...mechanicsSet];
  const provisionalNotes: string[] = [];
  if (includeForgemarks) {
    provisionalNotes.push(
      `Provisional pre-launch placeholder: Conquerors 1.0 Forgemark + Bloodvial labels, costs, and lock probabilities (preserveLockedProb=${preserveLockedProb.toFixed(2)}) model the Conquerors of Wraeclast Reforging treasury mechanic (which replaces unwanted modifiers with locked random fractured modifiers); official 1.0.0 patch notes do not confirm those exact item names or drop/hit rates yet (pending Dec 11 patch-day game-data confirmation).`,
    );
  }
  if (prematureLockWarning) {
    provisionalNotes.push(prematureLockWarning);
  }

  return {
    targets: [...input.targets],
    targetGroups,
    targetSides,
    goalMask,
    maxPrefixes: maxP,
    maxSuffixes: maxS,
    restartCostEx,
    optimalEvEx,
    initialRemainingEx,
    policy,
    restartStatesCount,
    principalPath,
    iterations,
    converged: maxDelta < tolerance,
    maxDelta,
    mechanicsUsed,
    provisionalNotes,
    ...(prematureLockWarning ? { prematureLockWarning } : {}),
  };
}
