import { computeCraftPlan } from "../crafting/mdp.js";
import { DEFAULT_EX_PER_DIV } from "../economy/divineRate.js";
import { adviseMidCraft } from "../crafting/midcraft.js";
import { parsePoe2Item } from "../crafting/parser.js";
import {
  formatMissingModPoolError,
  refineBasePoolForTargets,
  resolveBundledModPool,
} from "../data/pools.js";
import type { ItemRarity, ModPoolSpec } from "../types.js";

export interface FinishedListingInput {
  id: string;
  label: string;
  priceEx: number;
  url?: string;
}

export interface SemiFinishedListingInput {
  id: string;
  label: string;
  priceEx: number;
  rawText: string;
  url?: string;
}

export interface CompareSemiFinishedInput {
  finishedListings: FinishedListingInput[];
  semiFinishedListings: SemiFinishedListingInput[];
  targets: string[];
  exPerDiv?: number;
  prices?: Record<string, number>;
  maxResults?: number;
}

export interface RankedFinishedEntry {
  kind: "finished";
  id: string;
  label: string;
  priceEx: number;
  priceDiv: number;
  finishEvEx: 0;
  totalExpectedEx: number;
  totalExpectedDiv: number;
  url?: string;
}

export interface RankedSemiFinishedEntry {
  kind: "semi_finished";
  id: string;
  label: string;
  priceEx: number;
  priceDiv: number;
  finishEvEx: number;
  totalExpectedEx: number;
  totalExpectedDiv: number;
  url?: string;
  baseType: string;
  itemClass: string | null;
  ilvl: number;
  rarity: ItemRarity;
  matchedTargets: string[];
  missingTargets: string[];
  recommendedNextStep: string;
  hitProb: number;
  risk: string;
  openPrefixes: number;
  openSuffixes: number;
  caveats: string[];
}

export type RankedComparisonEntry = RankedFinishedEntry | RankedSemiFinishedEntry;

export interface SkippedSemiFinishedEntry {
  id: string;
  label: string;
  reason: string;
}

export type SemiFinishedVerdict = "buy_finished" | "buy_and_finish" | "tie";

export interface CompareSemiFinishedResult {
  ranked: RankedComparisonEntry[];
  verdict: SemiFinishedVerdict;
  savingsEx: number;
  savingsPct: number;
  bestFinished: RankedFinishedEntry | null;
  bestSemiFinished: RankedSemiFinishedEntry | null;
  skipped: SkippedSemiFinishedEntry[];
  caveats: string[];
  exPerDiv: number;
}

export const HONEST_CRAFT_EV_CAVEAT =
  "Community-estimated mod weights; single-step/EV estimate, not guaranteed cost";

function round(n: number, decimals = 2): number {
  const factor = Math.pow(10, decimals);
  return Math.round(n * factor) / factor;
}

function resolvePoolForItem(
  baseType: string,
  itemClass: string | null,
  name: string,
  targets: readonly string[],
): ModPoolSpec | null {
  const rawPool =
    (baseType ? resolveBundledModPool(baseType) : null) ??
    (itemClass ? resolveBundledModPool(itemClass) : null) ??
    (name ? resolveBundledModPool(name) : null);
  return refineBasePoolForTargets(rawPool, targets);
}

/**
 * Compares finished Trade2 listings side-by-side against semi-finished craft bases
 * by estimating expected finishing cost via `adviseMidCraft` / `computeCraftPlan`
 * and ranking both by `totalExpectedEx = listing.priceEx + finishEvEx`.
 */
export function compareSemiFinishedVsFinished(
  input: CompareSemiFinishedInput,
): CompareSemiFinishedResult {
  const exPerDiv = Math.max(1, Number.isFinite(input.exPerDiv) ? (input.exPerDiv ?? DEFAULT_EX_PER_DIV) : DEFAULT_EX_PER_DIV);
  const maxResults = Math.max(1, Math.min(100, Math.floor(input.maxResults ?? 20)));
  const targets = (input.targets ?? []).map((t) => t.trim()).filter(Boolean);

  const finishedEntries: RankedFinishedEntry[] = [];
  const semiEntries: RankedSemiFinishedEntry[] = [];
  const skipped: SkippedSemiFinishedEntry[] = [];
  const caveats: string[] = [HONEST_CRAFT_EV_CAVEAT];

  if (targets.length === 0) {
    caveats.push("No crafting targets provided; semi-finished items incur 0 ex estimated finishing cost.");
  }

  for (const fin of input.finishedListings ?? []) {
    if (!Number.isFinite(fin.priceEx) || fin.priceEx < 0) {
      skipped.push({
        id: fin.id,
        label: fin.label,
        reason: `Invalid finished listing priceEx (${String(fin.priceEx)})`,
      });
      continue;
    }
    const priceEx = round(fin.priceEx, 2);
    finishedEntries.push({
      kind: "finished",
      id: fin.id,
      label: fin.label,
      priceEx,
      priceDiv: round(priceEx / exPerDiv, 2),
      finishEvEx: 0,
      totalExpectedEx: priceEx,
      totalExpectedDiv: round(priceEx / exPerDiv, 2),
      ...(fin.url ? { url: fin.url } : {}),
    });
  }

  for (const semi of input.semiFinishedListings ?? []) {
    if (!Number.isFinite(semi.priceEx) || semi.priceEx < 0) {
      skipped.push({
        id: semi.id,
        label: semi.label,
        reason: `Invalid listing priceEx (${String(semi.priceEx)})`,
      });
      continue;
    }
    if (typeof semi.rawText !== "string" || !semi.rawText.trim()) {
      skipped.push({
        id: semi.id,
        label: semi.label,
        reason: "Empty or missing item text",
      });
      continue;
    }

    let parsed: ReturnType<typeof parsePoe2Item>;
    try {
      parsed = parsePoe2Item(semi.rawText);
    } catch (err) {
      skipped.push({
        id: semi.id,
        label: semi.label,
        reason: `Unparseable item text: ${err instanceof Error ? err.message : String(err)}`,
      });
      continue;
    }

    if (parsed.mirrored) {
      skipped.push({
        id: semi.id,
        label: semi.label,
        reason: "Item is Mirrored and cannot be modified with crafting orbs or essences",
      });
      continue;
    }
    if (parsed.corrupted || parsed.sanctified) {
      skipped.push({
        id: semi.id,
        label: semi.label,
        reason: "Item is Corrupted/Sanctified and cannot be finished with standard crafting",
      });
      continue;
    }
    if (parsed.rarity === "unique") {
      skipped.push({
        id: semi.id,
        label: semi.label,
        reason: "Unique items cannot be crafted into target rare modifiers",
      });
      continue;
    }

    const pool = resolvePoolForItem(parsed.baseType, parsed.itemClass, parsed.name, targets);
    if (!pool) {
      const hint = parsed.baseType || parsed.itemClass || semi.label;
      skipped.push({
        id: semi.id,
        label: semi.label,
        reason: formatMissingModPoolError(hint),
      });
      continue;
    }

    const priceEx = round(semi.priceEx, 2);
    const effectivePrices = { ...input.prices, baseEx: input.prices?.baseEx ?? priceEx };
    const itemCaveats: string[] = [HONEST_CRAFT_EV_CAVEAT];

    const isBlankNormalBase =
      parsed.rarity === "normal" && parsed.explicits.length === 0 && parsed.desecrated.length === 0;

    if (isBlankNormalBase && targets.length > 0) {
      try {
        const plan = computeCraftPlan({
          pool,
          ilvl: parsed.ilvl,
          targets,
          prices: effectivePrices,
          sims: 400,
          seed: 1337,
          includeEssences: true,
          baseName: parsed.baseType,
        });
        if (plan.reachable === false || !Number.isFinite(plan.expected_cost_exalted)) {
          skipped.push({
            id: semi.id,
            label: semi.label,
            reason: `Target mods unreachable on ${parsed.baseType} at ilvl ${parsed.ilvl}`,
          });
          continue;
        }
        const baseIncluded = effectivePrices.baseEx;
        const finishEvEx = round(Math.max(0, plan.expected_cost_exalted - baseIncluded), 2);
        const totalExpectedEx = round(priceEx + finishEvEx, 2);
        const firstStep = plan.steps[0];
        itemCaveats.push(
          `Full-craft EV estimate (p50 ${round(plan.p50_exalted, 1)} ex, p80 ${round(plan.p80_exalted, 1)} ex total incl. base).`,
        );

        semiEntries.push({
          kind: "semi_finished",
          id: semi.id,
          label: semi.label,
          priceEx,
          priceDiv: round(priceEx / exPerDiv, 2),
          finishEvEx,
          totalExpectedEx,
          totalExpectedDiv: round(totalExpectedEx / exPerDiv, 2),
          ...(semi.url ? { url: semi.url } : {}),
          baseType: parsed.baseType,
          itemClass: parsed.itemClass,
          ilvl: parsed.ilvl,
          rarity: parsed.rarity,
          matchedTargets: [],
          missingTargets: [...targets],
          recommendedNextStep: firstStep?.action ?? plan.recommended_strategy,
          hitProb: round(firstStep?.hit_prob ?? 0, 4),
          risk: `Multi-step craft variance (p80 ${round(plan.p80_exalted, 1)} ex total)`,
          openPrefixes: pool.maxPrefixes ?? 3,
          openSuffixes: pool.maxSuffixes ?? 3,
          caveats: itemCaveats,
        });
        continue;
      } catch (err) {
        skipped.push({
          id: semi.id,
          label: semi.label,
          reason: `Crafting planner failed: ${err instanceof Error ? err.message : String(err)}`,
        });
        continue;
      }
    }

    let advice: ReturnType<typeof adviseMidCraft>;
    try {
      advice = adviseMidCraft({
        item_text: semi.rawText,
        pool,
        targets,
        prices: effectivePrices,
      });
    } catch (err) {
      skipped.push({
        id: semi.id,
        label: semi.label,
        reason: `Mid-craft evaluation failed: ${err instanceof Error ? err.message : String(err)}`,
      });
      continue;
    }

    if (advice.missing_targets.length > 0 && advice.next_step_hit_prob <= 0) {
      skipped.push({
        id: semi.id,
        label: semi.label,
        reason: advice.recommended_action,
      });
      continue;
    }

    let finishEvEx =
      advice.missing_targets.length === 0 ? 0 : Math.max(0, advice.expected_remaining_exalted);

    if (advice.missing_targets.length > 1) {
      let unreachableTarget: { target: string; reason: string } | null = null;
      for (const extraTarget of advice.missing_targets.slice(1)) {
        try {
          const extraAdvice = adviseMidCraft({
            item_text: semi.rawText,
            pool,
            targets: [...advice.matched_targets, extraTarget],
            prices: effectivePrices,
          });
          if (extraAdvice.missing_targets.length > 0 && extraAdvice.next_step_hit_prob <= 0) {
            unreachableTarget = { target: extraTarget, reason: extraAdvice.recommended_action };
            break;
          }
          if (extraAdvice.missing_targets.length > 0) {
            finishEvEx += Math.max(0, extraAdvice.expected_remaining_exalted);
          }
        } catch (err) {
          unreachableTarget = {
            target: extraTarget,
            reason: `Mid-craft evaluation failed for "${extraTarget}": ${err instanceof Error ? err.message : String(err)}`,
          };
          break;
        }
      }
      if (unreachableTarget) {
        skipped.push({
          id: semi.id,
          label: semi.label,
          reason: unreachableTarget.reason,
        });
        continue;
      }
      itemCaveats.push(
        `Item is missing ${advice.missing_targets.length} target mods (${advice.missing_targets.join(", ")}); finishing EV sums independent per-target step estimates as a lower bound and does not model joint slot-fill or brick interactions.`,
      );
    }

    finishEvEx = round(finishEvEx, 2);
    const totalExpectedEx = round(priceEx + finishEvEx, 2);

    semiEntries.push({
      kind: "semi_finished",
      id: semi.id,
      label: semi.label,
      priceEx,
      priceDiv: round(priceEx / exPerDiv, 2),
      finishEvEx,
      totalExpectedEx,
      totalExpectedDiv: round(totalExpectedEx / exPerDiv, 2),
      ...(semi.url ? { url: semi.url } : {}),
      baseType: parsed.baseType,
      itemClass: parsed.itemClass,
      ilvl: parsed.ilvl,
      rarity: parsed.rarity,
      matchedTargets: advice.matched_targets,
      missingTargets: advice.missing_targets,
      recommendedNextStep: advice.recommended_action,
      hitProb: round(advice.next_step_hit_prob, 4),
      risk: advice.collateral_risk,
      openPrefixes: advice.open_prefixes,
      openSuffixes: advice.open_suffixes,
      caveats: itemCaveats,
    });
  }

  const allRanked: RankedComparisonEntry[] = [...finishedEntries, ...semiEntries].sort((a, b) => {
    if (Math.abs(a.totalExpectedEx - b.totalExpectedEx) > 1e-6) {
      return a.totalExpectedEx - b.totalExpectedEx;
    }
    // Prefer finished on exact price tie (zero crafting variance)
    if (a.kind !== b.kind) return a.kind === "finished" ? -1 : 1;
    return a.priceEx - b.priceEx;
  });

  const bestFinished =
    finishedEntries.length > 0
      ? [...finishedEntries].sort((a, b) => a.totalExpectedEx - b.totalExpectedEx)[0]!
      : null;
  const bestSemiFinished =
    semiEntries.length > 0
      ? [...semiEntries].sort((a, b) => a.totalExpectedEx - b.totalExpectedEx)[0]!
      : null;

  let verdict: SemiFinishedVerdict = "tie";
  let savingsEx = 0;
  let savingsPct = 0;

  if (bestFinished && bestSemiFinished) {
    const diff = Math.abs(bestFinished.totalExpectedEx - bestSemiFinished.totalExpectedEx);
    const minCost = Math.min(bestFinished.totalExpectedEx, bestSemiFinished.totalExpectedEx);
    const tieBand = Math.min(1, Math.max(0.25, minCost * 0.01));
    if (diff <= tieBand) {
      verdict = "tie";
      savingsEx = 0;
      savingsPct = 0;
    } else if (bestSemiFinished.totalExpectedEx < bestFinished.totalExpectedEx) {
      verdict = "buy_and_finish";
      savingsEx = round(bestFinished.totalExpectedEx - bestSemiFinished.totalExpectedEx, 2);
      savingsPct =
        bestFinished.totalExpectedEx > 0
          ? round((savingsEx / bestFinished.totalExpectedEx) * 100, 1)
          : 0;
    } else {
      verdict = "buy_finished";
      savingsEx = round(bestSemiFinished.totalExpectedEx - bestFinished.totalExpectedEx, 2);
      savingsPct =
        bestSemiFinished.totalExpectedEx > 0
          ? round((savingsEx / bestSemiFinished.totalExpectedEx) * 100, 1)
          : 0;
    }
  } else if (bestSemiFinished) {
    verdict = "buy_and_finish";
  } else if (bestFinished) {
    verdict = "buy_finished";
  }

  return {
    ranked: allRanked.slice(0, maxResults),
    verdict,
    savingsEx,
    savingsPct,
    bestFinished,
    bestSemiFinished,
    skipped,
    caveats,
    exPerDiv,
  };
}
