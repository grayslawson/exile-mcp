import type { AffixSide, CraftPrices, ForgemarkConfig, ModPoolSpec } from "../types.js";
import { findBloodvialByName, findMatchingBloodvials, findMatchingForgemarks } from "../data/conquerors-1.0.js";
import { findMatchingEssences, type MatchedEssenceResult } from "../data/essences-1.0.js";
import {
  CATALYST_QUALITY_MULTIPLIER_PER_PCT,
  computeCraftOdds,
  findBestCatalystForTarget,
  resolveCatalystSpec,
  resolveLeverMinLevel,
  type CatalystSpec,
} from "./odds.js";

export type { CraftPrices, ForgemarkConfig };

export interface ExtendedCraftPrices extends Required<CraftPrices> {
  perfectChaosEx: number;
  catalysingEx: number;
  sinistralAnnulEx: number;
  dextralAnnulEx: number;
  sinistralCrystallisationEx: number;
  dextralCrystallisationEx: number;
  lesserEssenceEx: number;
  normalEssenceEx: number;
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
  sinistralCrystallisationEx: 30,
  dextralCrystallisationEx: 95,
  forgemarkEx: 260,
  bloodvialEx: 110,
};

const EXTRA_DEFAULT_CRAFT_PRICES = {
  perfectChaosEx: 65,
  catalysingEx: 45,
  sinistralAnnulEx: 95,
  dextralAnnulEx: 95,
  sinistralCrystallisationEx: 30,
  dextralCrystallisationEx: 95,
  lesserEssenceEx: 2,
  normalEssenceEx: 8,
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
  lesser_essence: "lesserEssenceEx",
  essence_lesser: "lesserEssenceEx",
  lesserEssenceEx: "lesserEssenceEx",
  normal_essence: "normalEssenceEx",
  essence_normal: "normalEssenceEx",
  normalEssenceEx: "normalEssenceEx",
  greater_essence: "greaterEssenceEx",
  essence: "greaterEssenceEx",
  essence_greater: "greaterEssenceEx",
  greaterEssenceEx: "greaterEssenceEx",
  perfect_essence: "perfectEssenceEx",
  essence_perfect: "perfectEssenceEx",
  perfectEssenceEx: "perfectEssenceEx",
  sinistral_crystallisation: "sinistralCrystallisationEx",
  omen_sinistral_crystallisation: "sinistralCrystallisationEx",
  sinistralCrystallisationEx: "sinistralCrystallisationEx",
  dextral_crystallisation: "dextralCrystallisationEx",
  omen_dextral_crystallisation: "dextralCrystallisationEx",
  dextralCrystallisationEx: "dextralCrystallisationEx",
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
  /** Socket Serle's Triumph (+1 Suffix Modifier allowed, raising max suffixes to 4). */
  serleTriumph?: boolean;
  /** Account for Astrid's Creativity (+1 Crafted Modifier, not socket-bound). */
  astridCreativityEnabled?: boolean;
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
  | "forgemark_reforge"
  | "bloodvial_reforge"
  | "restart";

export interface SspState {
  hitMask: number;
  junkP: number;
  junkS: number;
  usedEssence?: 0 | 1;
  reforged?: 0 | 1;
}

export interface SspTransition {
  hitMask: number;
  junkP: number;
  junkS: number;
  usedEssence?: 0 | 1;
  reforged?: 0 | 1;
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

export interface SspPolicyByIdxEntry {
  costEx: number;
  transitions: Array<{ toIdx: number; prob: number }>;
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
  policyByIdx: SspPolicyByIdxEntry[];
  restartStatesCount: number;
  principalPath: SspPrincipalStep[];
  iterations: number;
  converged: boolean;
  maxDelta: number;
  mechanicsUsed: string[];
  provisionalNotes: string[];
  prematureLockWarning?: string;
}

export function sspStateKey(
  hitMask: number,
  junkP: number,
  junkS: number,
  usedEssence?: 0 | 1,
  reforged?: 0 | 1,
): string {
  const base = `${hitMask}:${junkP}:${junkS}`;
  if (usedEssence === 1 && reforged === 1) return `${base}:ess:ref`;
  if (usedEssence === 1) return `${base}:ess`;
  if (reforged === 1) return `${base}:ref`;
  return base;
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
  transitions: Array<{
    toIdx: number;
    hitMask: number;
    junkP: number;
    junkS: number;
    usedEssence?: 0 | 1;
    reforged?: 0 | 1;
    prob: number;
  }>;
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
  const maxS = (input.pool.maxSuffixes ?? 3) + (input.serleTriumph ? 1 : 0);
  if (maxP <= 0 && maxS <= 0) return null;

  const { resolved: prices } = mergeCraftPrices(input.prices);
  const restartCostEx = prices.baseEx + prices.alchemyEx;
  const tolerance = input.tolerance ?? 1e-3;
  const maxIterations = input.maxIterations ?? 200;

  const includeEssences = input.includeEssences === true;
  const essenceAllowedIndices = new Set<number>();
  if (includeEssences) {
    if (input.essenceTargetIndices) {
      for (const idx of input.essenceTargetIndices) {
        if (Number.isInteger(idx) && idx >= 0 && idx < n) essenceAllowedIndices.add(idx);
      }
    } else {
      for (let k = 0; k < n; k++) essenceAllowedIndices.add(k);
    }
  }

  const magicEssenceByTarget: Array<MatchedEssenceResult | null> = new Array(n).fill(null);
  const rareEssenceByTarget: Array<MatchedEssenceResult | null> = new Array(n).fill(null);
  const essenceEligible = new Set<number>();
  if (includeEssences && essenceAllowedIndices.size > 0) {
    for (const k of essenceAllowedIndices) {
      const targetStr = input.targets[k]!;
      const magicRes = findMatchingEssences({
        itemClass: input.pool.itemClass,
        target: targetStr,
        pool: input.pool,
        mechanisms: ["magic_to_rare"],
      });
      const rareRes = findMatchingEssences({
        itemClass: input.pool.itemClass,
        target: targetStr,
        pool: input.pool,
        mechanisms: ["rare_replace", "rare_replace_fractured"],
      });
      magicEssenceByTarget[k] = magicRes.exactMatches[0] ?? null;
      rareEssenceByTarget[k] = rareRes.exactMatches[0] ?? null;
      if (magicEssenceByTarget[k] || rareEssenceByTarget[k]) {
        essenceEligible.add(k);
      }
    }
  }

  const includeForgemarks = input.includeForgemarks === true || input.forgemarkConfig?.enabled === true;
  const rawPreserveProb = input.forgemarkConfig?.preserveLockedProb ?? 1.0;
  const preserveLockedProb = Math.max(0, Math.min(1, Number.isFinite(rawPreserveProb) ? rawPreserveProb : 1.0));
  const minTargetsBeforeLock = Math.max(1, Math.floor(input.forgemarkConfig?.minTargetsBeforeLock ?? 2));
  const matchingForgemarks = includeForgemarks ? findMatchingForgemarks(input.pool.itemClass, input.ilvl) : [];
  const chosenForgemark = matchingForgemarks[0] ?? null;
  const matchingBloodvials =
    includeForgemarks && input.ilvl >= 65 ? findMatchingBloodvials(input.pool.itemClass, input.ilvl) : [];
  const chosenBloodvial = matchingBloodvials[0] ?? null;

  // Resolve each target to a distinct mod group and side, and record matched tier IDs for O(1) pool indexing.
  const targetGroups: string[] = [];
  const targetSides: AffixSide[] = [];
  const matchedTierIdsByTarget: Array<Set<string>> = [];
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
    if (res.hitProbability > 0 && res.matchedTiers.length > 0) {
      const chosenTier = res.matchedTiers.find((t) => !usedGroups.has(t.group.toLowerCase()));
      if (!chosenTier) return null; // Duplicate/overlapping mod group cannot coexist on one item
      usedGroups.add(chosenTier.group.toLowerCase());
      targetGroups.push(chosenTier.group);
      targetSides.push(chosenTier.side);
      matchedTierIdsByTarget.push(new Set(res.matchedTiers.map((t) => t.id)));
    } else {
      const essFallback = magicEssenceByTarget[k] ?? rareEssenceByTarget[k];
      if (!essFallback) return null;
      const essGroup = `essence:${essFallback.essence.family.toLowerCase()}`;
      if (usedGroups.has(essGroup)) return null;
      usedGroups.add(essGroup);
      targetGroups.push(essGroup);
      targetSides.push(essFallback.rule.side === "both" ? "prefix" : essFallback.rule.side);
      matchedTierIdsByTarget.push(new Set());
    }
  }

  const totalTargetP = targetSides.filter((s) => s === "prefix").length;
  const totalTargetS = targetSides.filter((s) => s === "suffix").length;
  if (totalTargetP > maxP || totalTargetS > maxS) return null;

  const goalMask = (1 << n) - 1;
  const hasAnyEssence = essenceEligible.size > 0;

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
        const isEmptyState = hitMask === 0 && junkP === 0 && junkS === 0;
        const maxEss = hasAnyEssence && !isEmptyState ? 1 : 0;
        const maxRef = includeForgemarks && !isEmptyState ? 1 : 0;
        for (let ue = 0; ue <= maxEss; ue++) {
          for (let rf = 0; rf <= maxRef; rf++) {
            const usedEss = ue as 0 | 1;
            const reforged = rf as 0 | 1;
            const idx = states.length;
            states.push({
              hitMask,
              junkP,
              junkS,
              ...(usedEss === 1 ? { usedEssence: 1 } : {}),
              ...(reforged === 1 ? { reforged: 1 } : {}),
            });
            stateIndex.set(sspStateKey(hitMask, junkP, junkS, usedEss, reforged), idx);
          }
        }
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

  // Pre-index pool.tiers once for fast single-pass draw computation (zero regexes / computeCraftOdds in hot loop).
  const catIndexById = new Map<string, number>();
  const catTagSets: Array<Set<string>> = [];
  for (const spec of targetCatalysts) {
    if (spec && spec.isRealCatalyst && !catIndexById.has(spec.id)) {
      catIndexById.set(spec.id, catTagSets.length);
      catTagSets.push(new Set(spec.tags.map((t) => t.toLowerCase())));
    }
  }
  const targetGroupToBit = new Map<string, number>();
  for (let k = 0; k < n; k++) {
    targetGroupToBit.set(targetGroups[k]!.toLowerCase(), 1 << k);
  }

  interface IndexedTier {
    side: 0 | 1; // 0 = prefix, 1 = suffix
    ilvl: number;
    weight: number;
    groupMask: number;
    hitMask: number;
    catMask: number;
  }
  const indexedTiers: IndexedTier[] = [];
  for (const t of input.pool.tiers) {
    if (t.weight <= 0 || t.ilvl > input.ilvl) continue;
    if (t.influence && t.influence !== "Base") continue;
    const groupMask = targetGroupToBit.get(t.group.toLowerCase()) ?? 0;
    let tierHitMask = 0;
    for (let k = 0; k < n; k++) {
      if (matchedTierIdsByTarget[k]!.has(t.id)) {
        tierHitMask |= 1 << k;
      }
    }
    let catMask = 0;
    if (catTagSets.length > 0 && t.tags?.length) {
      for (let c = 0; c < catTagSets.length; c++) {
        const tagSet = catTagSets[c]!;
        for (const tag of t.tags) {
          if (tagSet.has(tag.toLowerCase())) {
            catMask |= 1 << c;
            break;
          }
        }
      }
    }
    indexedTiers.push({
      side: t.side === "prefix" ? 0 : 1,
      ilvl: t.ilvl,
      weight: t.weight,
      groupMask,
      hitMask: tierHitMask,
      catMask,
    });
  }

  const leverMetaCache = new Map<string, { minModLevel: number; isBloodvial: boolean }>();
  const getLeverMeta = (rawLever: string) => {
    let meta = leverMetaCache.get(rawLever);
    if (!meta) {
      const resolved = resolveLeverMinLevel(rawLever);
      const isBloodvial = Boolean(findBloodvialByName(rawLever) || resolved.lever.includes("bloodvial"));
      meta = { minModLevel: resolved.minModLevel, isBloodvial };
      leverMetaCache.set(rawLever, meta);
    }
    return meta;
  };
  const catMult20 = 1 + CATALYST_QUALITY_MULTIPLIER_PER_PCT * 20;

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

    const { minModLevel, isBloodvial } = getLeverMeta(lever);
    const allowPrefix = !isBloodvial && openP > 0 && !hasDextral;
    const allowSuffix = openS > 0 && !hasSinistral;
    if (!allowPrefix && !allowSuffix) {
      drawCache.set(cacheKey, []);
      return [];
    }

    let catBit = 0;
    if (catalyst) {
      let cIdx = catIndexById.get(catalyst);
      if (cIdx === undefined) {
        const spec = resolveCatalystSpec(catalyst);
        if (spec?.isRealCatalyst) cIdx = catIndexById.get(spec.id);
      }
      if (cIdx !== undefined) catBit = 1 << cIdx;
    }

    let prefixPoolW = 0;
    let suffixPoolW = 0;
    const targetW = new Float64Array(n);
    const invHitMask = ~hitMask;

    for (let idx = 0; idx < indexedTiers.length; idx++) {
      const t = indexedTiers[idx]!;
      if (t.ilvl < minModLevel) continue;
      if (t.side === 0 ? !allowPrefix : !allowSuffix) continue;
      if ((t.groupMask & hitMask) !== 0) continue;

      const w = catBit !== 0 && (t.catMask & catBit) !== 0 ? Math.round(t.weight * catMult20 * 100) / 100 : t.weight;
      if (t.side === 0) prefixPoolW += w;
      else suffixPoolW += w;

      const unhit = t.hitMask & invHitMask;
      if (unhit !== 0) {
        for (let k = 0; k < n; k++) {
          if ((unhit & (1 << k)) !== 0) targetW[k] = targetW[k]! + w;
        }
      }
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

    for (let k = 0; k < n; k++) {
      if ((hitMask & (1 << k)) !== 0) continue;
      if (targetSides[k] === "prefix" && !allowPrefix) continue;
      if (targetSides[k] === "suffix" && !allowSuffix) continue;
      const tw = targetW[k]!;
      if (tw <= 0) continue;
      const p = tw / totalPoolW;
      outcomes.push({ kind: k, prob: p });
      sumHitProb += p;
      if (targetSides[k] === "prefix") hitPrefixW += tw;
      else hitSuffixW += tw;
    }

    if (sumHitProb > 1) {
      for (const o of outcomes) o.prob /= sumHitProb;
      drawCache.set(cacheKey, outcomes);
      return outcomes;
    }

    const junkPrefixW = allowPrefix ? Math.max(0, prefixPoolW - hitPrefixW) : 0;
    const junkSuffixW = allowSuffix ? Math.max(0, suffixPoolW - hitSuffixW) : 0;
    const junkTotalW = junkPrefixW + junkSuffixW;
    const remainingProb = Math.max(0, 1 - sumHitProb);

    if (remainingProb > 1e-12 && junkTotalW > 0) {
      if (junkPrefixW > 0) outcomes.push({ kind: -1, prob: remainingProb * (junkPrefixW / junkTotalW) });
      if (junkSuffixW > 0) outcomes.push({ kind: -2, prob: remainingProb * (junkSuffixW / junkTotalW) });
    } else if (remainingProb > 1e-12) {
      if (allowPrefix) outcomes.push({ kind: -1, prob: remainingProb });
      else if (allowSuffix) outcomes.push({ kind: -2, prob: remainingProb });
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

  type TransitionAcc = {
    hitMask: number;
    junkP: number;
    junkS: number;
    usedEssence?: 0 | 1;
    reforged?: 0 | 1;
    prob: number;
  };

  const toTransitionArray = (map: Map<string, TransitionAcc>) => {
    const out: ActionSpec["transitions"] = [];
    for (const v of map.values()) {
      if (v.prob <= 1e-15) continue;
      const isEmpty = v.hitMask === 0 && v.junkP === 0 && v.junkS === 0;
      const ue: 0 | 1 = v.hitMask === goalMask || isEmpty ? 0 : (v.usedEssence ?? 0);
      const rf: 0 | 1 = v.hitMask === goalMask || isEmpty ? 0 : (v.reforged ?? 0);
      const toIdx = v.hitMask === goalMask ? -1 : stateIndex.get(sspStateKey(v.hitMask, v.junkP, v.junkS, ue, rf));
      if (v.hitMask !== goalMask && toIdx == null) {
        throw new Error(`Missing SSP state ${sspStateKey(v.hitMask, v.junkP, v.junkS, ue, rf)}`);
      }
      out.push({
        toIdx: toIdx ?? -1,
        hitMask: v.hitMask,
        junkP: v.junkP,
        junkS: v.junkS,
        ...(ue === 1 ? { usedEssence: 1 } : {}),
        ...(rf === 1 ? { reforged: 1 } : {}),
        prob: v.prob,
      });
    }
    return out;
  };

  const addTransition = (
    map: Map<string, TransitionAcc>,
    hitMask: number,
    junkP: number,
    junkS: number,
    prob: number,
    usedEssence: 0 | 1 = 0,
    reforged: 0 | 1 = 0,
  ) => {
    const isEmpty = hitMask === 0 && junkP === 0 && junkS === 0;
    const ue: 0 | 1 = hitMask === goalMask || isEmpty ? 0 : usedEssence;
    const rf: 0 | 1 = hitMask === goalMask || isEmpty ? 0 : reforged;
    const k = sspStateKey(hitMask, junkP, junkS, ue, rf);
    const prev = map.get(k);
    if (prev) prev.prob += prob;
    else {
      map.set(k, {
        hitMask,
        junkP,
        junkS,
        ...(ue === 1 ? { usedEssence: 1 } : {}),
        ...(rf === 1 ? { reforged: 1 } : {}),
        prob,
      });
    }
  };

  // Precompute candidate actions for every non-terminal state.
  const actionsByState: ActionSpec[][] = new Array(M);
  for (let i = 0; i < M; i++) {
    const st = states[i]!;
    const { hitMask, junkP, junkS } = st;
    const curUsedEss: 0 | 1 = st.usedEssence === 1 ? 1 : 0;
    const curReforged: 0 | 1 = st.reforged === 1 ? 1 : 0;
    const { hitP, hitS } = hitCountsForMask(hitMask);
    const openP = maxP - hitP - junkP;
    const openS = maxS - hitS - junkS;

    let hasUnmetPrefix = false;
    let hasUnmetSuffix = false;
    let hasUnmetRareEssence = false;
    for (let k = 0; k < n; k++) {
      if ((hitMask & (1 << k)) === 0) {
        if (targetSides[k] === "prefix") hasUnmetPrefix = true;
        else hasUnmetSuffix = true;
        if (rareEssenceByTarget[k] != null) hasUnmetRareEssence = true;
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
      const allowJunkPad = curUsedEss === 0 && hasUnmetRareEssence && lever === "exalt" && !omen && !catalyst;
      if (hitProb <= 0 && !allowJunkPad) return;
      const map = new Map<string, TransitionAcc>();
      for (const o of outcomes) {
        const next = applyOutcome(hitMask, junkP, junkS, o.kind);
        addTransition(map, next.hitMask, next.junkP, next.junkS, o.prob, curUsedEss, curReforged);
      }
      if (map.size === 0) return;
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
        const map = new Map<string, TransitionAcc>();
        let hitProb = 0;
        for (const o1 of firstOutcomes) {
          const s1 = applyOutcome(hitMask, junkP, junkS, o1.kind);
          if (s1.hitMask === goalMask) {
            addTransition(map, s1.hitMask, s1.junkP, s1.junkS, o1.prob, curUsedEss, curReforged);
            hitProb += o1.prob;
            continue;
          }
          const c1 = hitCountsForMask(s1.hitMask);
          const op1 = maxP - c1.hitP - s1.junkP;
          const os1 = maxS - c1.hitS - s1.junkS;
          const secondOutcomes = getSingleDraw(s1.hitMask, op1, os1, variant.lever, null);
          if (secondOutcomes.length === 0) {
            addTransition(map, s1.hitMask, s1.junkP, s1.junkS, o1.prob, curUsedEss, curReforged);
            if (s1.hitMask !== hitMask) hitProb += o1.prob;
            continue;
          }
          for (const o2 of secondOutcomes) {
            const s2 = applyOutcome(s1.hitMask, s1.junkP, s1.junkS, o2.kind);
            const p = o1.prob * o2.prob;
            addTransition(map, s2.hitMask, s2.junkP, s2.junkS, p, curUsedEss, curReforged);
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
        { lever: "chaos", label: "Omen of Whittling + Chaos Orb (requires junk mod to have strictly lowest mod ilvl)", orbCost: prices.chaosEx },
        { lever: "chaos_greater", label: "Omen of Whittling + Greater Chaos Orb (lvl >= 35; requires junk mod to have strictly lowest mod ilvl)", orbCost: prices.greaterChaosEx },
        { lever: "chaos_perfect", label: "Omen of Whittling + Perfect Chaos Orb (lvl >= 50; requires junk mod to have strictly lowest mod ilvl)", orbCost: prices.perfectChaosEx },
      ];
      for (const wv of whittleVariants) {
        const map = new Map<string, TransitionAcc>();
        let hitProb = 0;

        if (junkP > 0) {
          const w = junkP / totalJunk;
          const outcomes = getSingleDraw(hitMask, openP + 1, openS, wv.lever, null);
          for (const o of outcomes) {
            const next = applyOutcome(hitMask, junkP - 1, junkS, o.kind);
            const p = w * o.prob;
            addTransition(map, next.hitMask, next.junkP, next.junkS, p, curUsedEss, curReforged);
            if (o.kind >= 0) hitProb += p;
          }
        }
        if (junkS > 0) {
          const w = junkS / totalJunk;
          const outcomes = getSingleDraw(hitMask, openP, openS + 1, wv.lever, null);
          for (const o of outcomes) {
            const next = applyOutcome(hitMask, junkP, junkS - 1, o.kind);
            const p = w * o.prob;
            addTransition(map, next.hitMask, next.junkP, next.junkS, p, curUsedEss, curReforged);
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
        const annulMap = new Map<string, TransitionAcc>();
        if (junkP > 0) addTransition(annulMap, hitMask, junkP - 1, junkS, junkP / totalMods, curUsedEss, curReforged);
        if (junkS > 0) addTransition(annulMap, hitMask, junkP, junkS - 1, junkS / totalMods, curUsedEss, curReforged);
        for (const k of hitBits) {
          addTransition(annulMap, hitMask & ~(1 << k), junkP, junkS, 1 / totalMods, curUsedEss, curReforged);
        }
        actions.push({
          actionId: "annul",
          action: "Orb of Annulment",
          costEx: prices.annulEx,
          hitProb: totalJunk / totalMods,
          transitions: toTransitionArray(annulMap),
        });

        // Omen of Sinistral Annulment (removes a prefix only — zero risk to suffix hits!)
        const prefixMods = hitP + junkP;
        if (junkP > 0 && prefixMods > 0 && hitS > 0) {
          const sinAnnulMap = new Map<string, TransitionAcc>();
          addTransition(sinAnnulMap, hitMask, junkP - 1, junkS, junkP / prefixMods, curUsedEss, curReforged);
          for (const k of hitBits) {
            if (targetSides[k] === "prefix") {
              addTransition(sinAnnulMap, hitMask & ~(1 << k), junkP, junkS, 1 / prefixMods, curUsedEss, curReforged);
            }
          }
          actions.push({
            actionId: "annul",
            action: "Omen of Sinistral Annulment + Orb of Annulment",
            costEx: prices.sinistralAnnulEx + prices.annulEx,
            hitProb: junkP / prefixMods,
            transitions: toTransitionArray(sinAnnulMap),
          });
        }

        // Omen of Dextral Annulment (removes a suffix only — zero risk to prefix hits!)
        const suffixMods = hitS + junkS;
        if (junkS > 0 && suffixMods > 0 && hitP > 0) {
          const dexAnnulMap = new Map<string, TransitionAcc>();
          addTransition(dexAnnulMap, hitMask, junkP, junkS - 1, junkS / suffixMods, curUsedEss, curReforged);
          for (const k of hitBits) {
            if (targetSides[k] === "suffix") {
              addTransition(dexAnnulMap, hitMask & ~(1 << k), junkP, junkS, 1 / suffixMods, curUsedEss, curReforged);
            }
          }
          actions.push({
            actionId: "annul",
            action: "Omen of Dextral Annulment + Orb of Annulment",
            costEx: prices.dextralAnnulEx + prices.annulEx,
            hitProb: junkS / suffixMods,
            transitions: toTransitionArray(dexAnnulMap),
          });
        }
      }
    }

    // Verified PoE2 1.0.0 Magic-to-Rare Essence (from fresh base) and Rare-replace Essence (+ Crystallisation Omens)
    // Enforces single-Essence-per-item semantics (only available when curUsedEss === 0).
    if (includeEssences && essenceEligible.size > 0 && curUsedEss === 0) {
      if (hitMask === 0 && junkP === 0 && junkS === 0) {
        for (const k of essenceEligible) {
          const magicMatch = magicEssenceByTarget[k];
          if (!magicMatch) continue;
          const sideK = targetSides[k]!;
          const hasSlot = sideK === "prefix" ? openP > 0 : openS > 0;
          if (!hasSlot) continue;

          const nextMask = 1 << k;
          const remOpenP = maxP - (sideK === "prefix" ? 1 : 0);
          const remOpenS = maxS - (sideK === "suffix" ? 1 : 0);
          const remTotal = remOpenP + remOpenS;
          const essMap = new Map<string, TransitionAcc>();
          if (remTotal <= 0) {
            addTransition(essMap, nextMask, 0, 0, 1, 1, curReforged);
          } else {
            if (remOpenP > 0) addTransition(essMap, nextMask, 1, 0, remOpenP / remTotal, 1, curReforged);
            if (remOpenS > 0) addTransition(essMap, nextMask, 0, 1, remOpenS / remTotal, 1, curReforged);
          }
          const magicEssCost =
            magicMatch.essence.tier === "lesser"
              ? prices.lesserEssenceEx
              : magicMatch.essence.tier === "normal"
                ? prices.normalEssenceEx
                : prices.greaterEssenceEx;
          actions.push({
            actionId: "essence_greater",
            action: `${magicMatch.essence.name} ("${magicMatch.rule.modText}")`,
            costEx: magicEssCost,
            hitProb: 1,
            transitions: toTransitionArray(essMap),
          });
        }
      } else if (totalMods > 0) {
        for (const k of essenceEligible) {
          if ((hitMask & (1 << k)) !== 0) continue;
          const rareMatch = rareEssenceByTarget[k];
          if (!rareMatch) continue;
          const essSide = rareMatch.rule.side;
          const sideK = targetSides[k]!;
          const canPlaceUnomened =
            essSide === "both" ||
            (sideK === "prefix"
              ? openP > 0 || (hitS === 0 && junkS === 0)
              : openS > 0 || (hitP === 0 && junkP === 0));

          if (canPlaceUnomened) {
            const perfMap = new Map<string, TransitionAcc>();
            if (junkP > 0) {
              addTransition(perfMap, hitMask | (1 << k), junkP - 1, junkS, junkP / totalMods, 1, curReforged);
            }
            if (junkS > 0) {
              addTransition(perfMap, hitMask | (1 << k), junkP, junkS - 1, junkS / totalMods, 1, curReforged);
            }
            for (const b of hitBits) {
              addTransition(perfMap, (hitMask & ~(1 << b)) | (1 << k), junkP, junkS, 1 / totalMods, 1, curReforged);
            }
            actions.push({
              actionId: "essence_perfect",
              action: `${rareMatch.essence.name} ("${rareMatch.rule.modText}")`,
              costEx: prices.perfectEssenceEx,
              hitProb: totalJunk / totalMods,
              transitions: toTransitionArray(perfMap),
            });
          }

          // Omen of Sinistral Crystallisation (removes a prefix only)
          const prefixModsCount = hitP + junkP;
          if (junkP > 0 && prefixModsCount > 0 && (essSide !== "suffix" || openS > 0)) {
            const sinMap = new Map<string, TransitionAcc>();
            addTransition(sinMap, hitMask | (1 << k), junkP - 1, junkS, junkP / prefixModsCount, 1, curReforged);
            for (const b of hitBits) {
              if (targetSides[b] === "prefix") {
                addTransition(sinMap, (hitMask & ~(1 << b)) | (1 << k), junkP, junkS, 1 / prefixModsCount, 1, curReforged);
              }
            }
            actions.push({
              actionId: "essence_perfect",
              action: `Omen of Sinistral Crystallisation + ${rareMatch.essence.name} ("${rareMatch.rule.modText}")`,
              costEx: prices.perfectEssenceEx + prices.sinistralCrystallisationEx,
              hitProb: junkP / prefixModsCount,
              transitions: toTransitionArray(sinMap),
            });
          }

          // Omen of Dextral Crystallisation (removes a suffix only)
          const suffixModsCount = hitS + junkS;
          if (junkS > 0 && suffixModsCount > 0 && (essSide !== "prefix" || openP > 0)) {
            const dexMap = new Map<string, TransitionAcc>();
            addTransition(dexMap, hitMask | (1 << k), junkP, junkS - 1, junkS / suffixModsCount, 1, curReforged);
            for (const b of hitBits) {
              if (targetSides[b] === "suffix") {
                addTransition(dexMap, (hitMask & ~(1 << b)) | (1 << k), junkP, junkS, 1 / suffixModsCount, 1, curReforged);
              }
            }
            actions.push({
              actionId: "essence_perfect",
              action: `Omen of Dextral Crystallisation + ${rareMatch.essence.name} ("${rareMatch.rule.modText}")`,
              costEx: prices.perfectEssenceEx + prices.dextralCrystallisationEx,
              hitProb: junkS / suffixModsCount,
              transitions: toTransitionArray(dexMap),
            });
          }
        }
      }
    }

    // Conquerors 1.0 Varric's Reforging Bench: 1-time Reforge (reforged: 0 -> 1)
    // Replaces junk prefixes/suffixes with fresh rolls at the Forgemark's minModLevel (or Bloodvial suffix-only at minModLevel 65).
    if (includeForgemarks && curReforged === 0 && totalJunk > 0) {
      if (hitBits.length >= 1) {
        const fmLever =
          chosenForgemark?.name ??
          (input.ilvl >= 50 ? "forgemark_perfect" : input.ilvl >= 35 ? "forgemark_greater" : "forgemark_standard");
        const fmLabel = chosenForgemark?.name ?? (input.ilvl >= 50 ? "Perfect Forgemark" : input.ilvl >= 35 ? "Greater Forgemark" : "Standard Forgemark");

        let dist = new Map<string, { hitMask: number; junkP: number; junkS: number; prob: number }>();
        const pushDist = (
          m: Map<string, { hitMask: number; junkP: number; junkS: number; prob: number }>,
          hm: number,
          jp: number,
          js: number,
          prob: number,
        ) => {
          if (prob <= 1e-15) return;
          const k = `${hm}:${jp}:${js}`;
          const prev = m.get(k);
          if (prev) prev.prob += prob;
          else m.set(k, { hitMask: hm, junkP: jp, junkS: js, prob });
        };

        if (preserveLockedProb > 1e-12) {
          pushDist(dist, hitMask, 0, 0, preserveLockedProb);
        }
        const failProb = 1 - preserveLockedProb;
        if (failProb > 1e-12) {
          const perHitFail = failProb / hitBits.length;
          for (const b of hitBits) {
            pushDist(dist, hitMask & ~(1 << b), 0, 0, perHitFail);
          }
        }

        for (let pIdx = 0; pIdx < junkP; pIdx++) {
          const nextDist = new Map<string, { hitMask: number; junkP: number; junkS: number; prob: number }>();
          for (const curSt of dist.values()) {
            if (curSt.hitMask === goalMask) {
              pushDist(nextDist, curSt.hitMask, curSt.junkP, curSt.junkS, curSt.prob);
              continue;
            }
            const outcomes = getSingleDraw(curSt.hitMask, 1, 0, fmLever, null);
            if (outcomes.length === 0) {
              pushDist(nextDist, curSt.hitMask, curSt.junkP + 1, curSt.junkS, curSt.prob);
              continue;
            }
            for (const o of outcomes) {
              const step = applyOutcome(curSt.hitMask, curSt.junkP, curSt.junkS, o.kind);
              pushDist(nextDist, step.hitMask, step.junkP, step.junkS, curSt.prob * o.prob);
            }
          }
          dist = nextDist;
        }

        for (let sIdx = 0; sIdx < junkS; sIdx++) {
          const nextDist = new Map<string, { hitMask: number; junkP: number; junkS: number; prob: number }>();
          for (const curSt of dist.values()) {
            if (curSt.hitMask === goalMask) {
              pushDist(nextDist, curSt.hitMask, curSt.junkP, curSt.junkS, curSt.prob);
              continue;
            }
            const outcomes = getSingleDraw(curSt.hitMask, 0, 1, fmLever, null);
            if (outcomes.length === 0) {
              pushDist(nextDist, curSt.hitMask, curSt.junkP, curSt.junkS + 1, curSt.prob);
              continue;
            }
            for (const o of outcomes) {
              const step = applyOutcome(curSt.hitMask, curSt.junkP, curSt.junkS, o.kind);
              pushDist(nextDist, step.hitMask, step.junkP, step.junkS, curSt.prob * o.prob);
            }
          }
          dist = nextDist;
        }

        const fmMap = new Map<string, TransitionAcc>();
        let gainedHitProb = 0;
        for (const finalSt of dist.values()) {
          addTransition(fmMap, finalSt.hitMask, finalSt.junkP, finalSt.junkS, finalSt.prob, curUsedEss, 1);
          if ((finalSt.hitMask & ~hitMask) !== 0) {
            gainedHitProb += finalSt.prob;
          }
        }
        if (fmMap.size > 0) {
          actions.push({
            actionId: "forgemark_reforge",
            action: `${fmLabel} Reforge at Varric's Reforging Bench (1-time reforge; replaces ${totalJunk} junk mod(s) with Fractured mod(s))`,
            costEx: prices.forgemarkEx,
            hitProb: gainedHitProb,
            transitions: toTransitionArray(fmMap),
          });
        }
      }

      if (input.ilvl >= 65 && junkS > 0 && hasUnmetSuffix) {
        const bvLever = chosenBloodvial?.name ?? "bloodvial";
        const bvLabel = chosenBloodvial?.name ?? "Bloodvial";
        const outcomes = getSingleDraw(hitMask, 0, 1, bvLever, null);
        if (outcomes.length > 0) {
          const bvMap = new Map<string, TransitionAcc>();
          let bvHitProb = 0;
          for (const o of outcomes) {
            const next = applyOutcome(hitMask, junkP, junkS - 1, o.kind);
            addTransition(bvMap, next.hitMask, next.junkP, next.junkS, o.prob, curUsedEss, 1);
            if (o.kind >= 0) bvHitProb += o.prob;
          }
          if (bvHitProb > 0) {
            actions.push({
              actionId: "bloodvial_reforge",
              action: `${bvLabel} (suffix-only, minModLevel 65, max 1 per item; replaces junk suffix)`,
              costEx: prices.bloodvialEx,
              hitProb: bvHitProb,
              transitions: toTransitionArray(bvMap),
            });
          }
        }
      }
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
        act.actionId === "forgemark_reforge" ||
        act.actionId === "bloodvial_reforge"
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
      let fallbackScore = Infinity;
      for (let a = 0; a < actions.length; a++) {
        const act = actions[a]!;
        if ((act.actionId === "essence_perfect" || act.actionId === "whittling_chaos") && act.hitProb > 0) {
          const score = act.costEx / act.hitProb;
          if (score < fallbackScore) {
            fallbackScore = score;
            chosen = a;
          }
        }
      }
    }
    if (chosen === -1) {
      chosen = actions.findIndex((a) => a.actionId === "restart");
    }
    if (chosen === -1) chosen = 0;
    policyIdx[i] = chosen;
  }

  // Reverse topological sweep order for VI fallback
  const sweepOrder = Array.from({ length: M }, (_, i) => i).sort((a, b) => {
    const sa = states[a]!;
    const sb = states[b]!;
    const depthA = popcount(sa.hitMask) + sa.junkP + sa.junkS;
    const depthB = popcount(sb.hitMask) + sb.junkP + sb.junkS;
    return depthB - depthA;
  });

  // Upper-triangular elimination ordering: states 1..M-1 sorted by depth ascending, state 0 last.
  // Exalt, Essence, Forgemark, AND Restart transitions all map to higher column indices (strictly upper-triangular),
  // leaving almost zero sub-diagonal entries so sparse-skipping Gaussian elimination runs in <1ms with exact precision.
  const elimOrder = new Int32Array(M);
  const nonZeroStates = Array.from({ length: M - 1 }, (_, k) => k + 1).sort((a, b) => {
    const sa = states[a]!;
    const sb = states[b]!;
    const depthA = popcount(sa.hitMask) + sa.junkP + sa.junkS;
    const depthB = popcount(sb.hitMask) + sb.junkP + sb.junkS;
    return depthA - depthB;
  });
  for (let k = 0; k < nonZeroStates.length; k++) elimOrder[k] = nonZeroStates[k]!;
  elimOrder[M - 1] = 0;
  const stateToElimPos = new Int32Array(M);
  for (let pos = 0; pos < M; pos++) stateToElimPos[elimOrder[pos]!] = pos;

  const nzCols = new Int32Array(M + 1);
  const xElim = new Float64Array(M);

  const evaluatePolicyExact = (pi: Int32Array): Float64Array | null => {
    const mat: Float64Array[] = new Array(M);
    for (let r = 0; r < M; r++) {
      const i = elimOrder[r]!;
      const row = new Float64Array(M + 1);
      row[r] = 1;
      const act = actionsByState[i]![pi[i]!]!;
      row[M] = act.costEx;
      const trs = act.transitions;
      for (let t = 0; t < trs.length; t++) {
        const tr = trs[t]!;
        if (tr.toIdx >= 0) {
          const c = stateToElimPos[tr.toIdx]!;
          row[c] = row[c]! - tr.prob;
        }
      }
      mat[r] = row;
    }

    for (let col = 0; col < M; col++) {
      let pivot = col;
      let maxVal = Math.abs(mat[col]![col]!);
      for (let row = col + 1; row < M; row++) {
        const v = Math.abs(mat[row]![col]!);
        if (v > maxVal) {
          maxVal = v;
          pivot = row;
        }
      }
      if (maxVal < 1e-12) return null;
      if (pivot !== col) {
        const tmp = mat[col]!;
        mat[col] = mat[pivot]!;
        mat[pivot] = tmp;
      }

      const pRow = mat[col]!;
      const inv = 1 / pRow[col]!;
      pRow[col] = 1;
      let nzCount = 0;
      for (let j = col + 1; j <= M; j++) {
        const val = pRow[j]!;
        if (val !== 0) {
          pRow[j] = val * inv;
          nzCols[nzCount++] = j;
        }
      }

      for (let row = col + 1; row < M; row++) {
        const rRow = mat[row]!;
        const factor = rRow[col]!;
        if (factor === 0) continue;
        rRow[col] = 0;
        for (let k = 0; k < nzCount; k++) {
          const j = nzCols[k]!;
          rRow[j] = rRow[j]! - factor * pRow[j]!;
        }
      }
    }

    for (let row = M - 1; row >= 0; row--) {
      const rRow = mat[row]!;
      let sum = rRow[M]!;
      for (let j = row + 1; j < M; j++) {
        const v = rRow[j]!;
        if (v !== 0) sum -= v * xElim[j]!;
      }
      if (!Number.isFinite(sum) || sum < -1e-6) return null;
      xElim[row] = Math.max(0, sum);
    }

    const outV = new Float64Array(M);
    for (let pos = 0; pos < M; pos++) {
      outV[elimOrder[pos]!] = xElim[pos]!;
    }
    return outV;
  };

  let V = evaluatePolicyExact(policyIdx);
  let piConverged = false;
  let piIterations = 0;
  if (!V) {
    // Fallback upper-bound initialization if initial policy matrix was singular
    const upperBound = Math.max(100, restartCostEx * 20);
    V = new Float64Array(M).fill(restartCostEx + upperBound);
  } else {
    // Howard Policy Iteration (converges to exact V* in ~3-6 steps even for tiny hit probabilities)
    for (let piIter = 0; piIter < 30; piIter++) {
      piIterations = piIter + 1;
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
      if (!changed) {
        piConverged = true;
        break;
      }
      const nextV = evaluatePolicyExact(policyIdx);
      if (!nextV) break;
      V = nextV;
    }
  }

  // Skip redundant Value Iteration when Howard PI exited with !changed (V is already exact V*).
  let iterations = piIterations;
  let maxDelta = piConverged ? 0 : Infinity;
  if (!piConverged) {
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
  }

  const initialRemainingEx = V[0]!;
  const optimalEvEx = initialRemainingEx + restartCostEx;

  // Build final policy map + flat numeric policyByIdx for zero-allocation Monte Carlo
  const policy: Record<string, SspPolicyEntry> = {};
  const policyByIdx: SspPolicyByIdxEntry[] = new Array(M);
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
      chosen.actionId === "forgemark_reforge" && hitCount < minTargetsBeforeLock
        ? `Premature lock warning: reforging with only ${hitCount} target(s) below recommended minimum (${minTargetsBeforeLock}) uses the item's single Varric's Reforging Bench slot early.`
        : undefined;

    policyByIdx[i] = {
      costEx: chosen.costEx,
      transitions: chosen.transitions.map((t) => ({ toIdx: t.toIdx, prob: t.prob })),
    };

    policy[sspStateKey(st.hitMask, st.junkP, st.junkS, st.usedEssence, st.reforged)] = {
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
        ...(t.usedEssence === 1 ? { usedEssence: 1 } : {}),
        ...(t.reforged === 1 ? { reforged: 1 } : {}),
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
    const curKey = sspStateKey(cur.hitMask, cur.junkP, cur.junkS, cur.usedEssence, cur.reforged);
    if (visitedPrincipal.has(curKey)) break;
    visitedPrincipal.add(curKey);

    const entry = policy[curKey];
    if (!entry) break;

    const destRemainingEv = (tr: SspTransition): number =>
      tr.hitMask === goalMask
        ? 0
        : (policy[sspStateKey(tr.hitMask, tr.junkP, tr.junkS, tr.usedEssence, tr.reforged)]?.expectedRemainingEx ?? Infinity);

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
    let isSetupStep = false;
    if (!bestHit) {
      const curJunk = cur.junkP + cur.junkS;
      const cleanupTransitions = entry.transitions
        .filter((tr) => tr.hitMask === cur.hitMask && tr.junkP + tr.junkS < curJunk)
        .sort((a, b) => b.prob - a.prob);
      bestHit = cleanupTransitions[0];
      if (bestHit) {
        isCleanupStep = true;
      } else {
        const setupTransitions = entry.transitions
          .filter((tr) => tr.hitMask === cur.hitMask && destRemainingEv(tr) < entry.expectedRemainingEx - 1e-6)
          .sort((a, b) => destRemainingEv(a) - destRemainingEv(b) || b.prob - a.prob);
        bestHit = setupTransitions[0];
        if (!bestHit) break;
        isSetupStep = true;
      }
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
      onMissState = {
        hitMask: bestMiss.hitMask,
        junkP: bestMiss.junkP,
        junkS: bestMiss.junkS,
        ...(bestMiss.usedEssence === 1 ? { usedEssence: 1 } : {}),
        ...(bestMiss.reforged === 1 ? { reforged: 1 } : {}),
      };
      const missPolicy = policy[
        sspStateKey(bestMiss.hitMask, bestMiss.junkP, bestMiss.junkS, bestMiss.usedEssence, bestMiss.reforged)
      ];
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

    const onHitState: SspState = {
      hitMask: bestHit.hitMask,
      junkP: bestHit.junkP,
      junkS: bestHit.junkS,
      ...(bestHit.usedEssence === 1 ? { usedEssence: 1 } : {}),
      ...(bestHit.reforged === 1 ? { reforged: 1 } : {}),
    };
    const stepAction = isSetupStep
      ? `${entry.action} (pad mod for Crystallisation)`
      : isCleanupStep ||
          entry.actionId === "essence_greater" ||
          entry.actionId === "essence_perfect" ||
          entry.actionId === "forgemark_reforge" ||
          entry.actionId === "bloodvial_reforge"
        ? entry.action
        : `${entry.action} for "${targetLabels.join(" + ")}"`;

    const stepHitProb = (isCleanupStep || isSetupStep) && entry.hitProb <= 0 ? bestHit.prob : entry.hitProb;
    principalPath.push({
      step: stepNum,
      state: cur,
      actionId: entry.actionId,
      action: stepAction,
      targetLabels,
      costEx: entry.costEx,
      hitProb: stepHitProb,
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
      const nextKey = sspStateKey(tr.hitMask, tr.junkP, tr.junkS, tr.usedEssence, tr.reforged);
      if (!bfsVisited.has(nextKey)) {
        bfsVisited.add(nextKey);
        bfsQueue.push(nextKey);
      }
    }
  }

  if (input.serleTriumph) {
    mechanicsSet.add("serle_triumph");
  }
  if (input.astridCreativityEnabled) {
    mechanicsSet.add("astrid_creativity");
  }

  const mechanicsUsed = [...mechanicsSet];
  const provisionalNotes: string[] = [];
  if (includeForgemarks) {
    provisionalNotes.push(
      `Conquerors 1.0 Varric's Reforging Bench: 1-time Reforge per item using Forgemarks (replacement mods become Fractured; Desecrated mods cannot be fractured) and suffix-only Bloodvials (minModLevel 65, max 1 per item); market currency prices remain provisional (preserveLockedProb=${preserveLockedProb.toFixed(2)}).`,
    );
  }
  if (input.serleTriumph) {
    provisionalNotes.push(
      "Serle's Triumph active: socket-bound rune raises max suffixes to 4 (+1 Suffix Modifier allowed).",
    );
  }
  if (input.astridCreativityEnabled) {
    provisionalNotes.push(
      "Astrid's Creativity enabled: not socket-bound — allows a 2nd crafted modifier and can be overwritten with a combat rune afterward.",
    );
  }
  if (mechanicsSet.has("whittling_chaos")) {
    provisionalNotes.push(
      "Omen of Whittling prerequisite: Whittling always removes the lowest required-ilvl non-fractured modifier — verify your junk mod has strictly lower required mod ilvl than all keeper mods before using Whittling.",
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
    policyByIdx,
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
