import { computeCraftOdds } from "../crafting/odds.js";
import { findEssenceByName, findMatchingEssences, type EssenceSpec } from "../data/essences-1.0.js";
import { resolveBundledModPool } from "../data/pools.js";
import { fetchPoe2ScoutPrices, type FetcherOptions } from "../meta/fetchers.js";
import type { Trade2SearchOptions } from "../trade/search.js";
import { findCraftingBases } from "../trade/toolkit.js";

export interface BulkCraftParams {
  base_type: string;
  target_mods: string[];
  ilvl?: number;
  essence_name?: string;
  batch_size?: number;
  league?: string;
  ex_per_div?: number;
  base_price_ex?: number;
  essence_price_ex?: number;
  currency_prices_override?: Record<string, number>;
  hit_resale_div?: number;
  miss_resale_ex?: number;
  execute?: boolean;
  dataPath?: string;
}

export interface BulkCraftStrategyEvaluation {
  strategy_id: "blue_roll_then_essence" | "essence_then_exalt" | "transmute_aug_regal";
  label: string;
  essence_used: string | null;
  hit_probability_per_base: number;
  expected_bases_per_hit: number | null;
  cost_per_base_ex: number;
  expected_cost_per_hit_ex: number | null;
  expected_cost_per_hit_div: number | null;
  batch_size: number;
  expected_hits_in_batch: number;
  batch_total_cost_ex: number;
  batch_total_cost_div: number;
  batch_miss_recovery_ex: number;
  batch_gross_revenue_ex: number;
  batch_net_profit_ex: number;
  batch_net_profit_div: number;
  roi_pct: number;
  break_even_hit_resale_div: number | null;
  steps: string[];
}

export interface BulkCraftPlanResult {
  base_type: string;
  item_class: string;
  ilvl: number;
  league: string;
  white_base_trade_url: string;
  target_mods: string[];
  price_source: "live" | "override" | "offline_fallback";
  assumptions: {
    batch_size: number;
    ex_per_div: number;
    base_price_ex: number;
    essence_price_ex: number;
    hit_resale_div: number;
    miss_resale_ex: number;
    poe2_no_scour_note: string;
  };
  best_strategy: BulkCraftStrategyEvaluation | null;
  strategies: BulkCraftStrategyEvaluation[];
  warnings: string[];
}

function defaultCurrencyPrices(): Record<string, number> {
  return {
    transmute: 0.1,
    augment: 0.15,
    transmute_perfect: 6,
    augment_perfect: 8,
    regal: 0.5,
    regal_perfect: 12,
    exalt: 1,
    exalt_greater: 10,
    exalt_perfect: 45,
  };
}

/**
 * White-base (`rarity: "normal"`) bulk crafting & miss-resale EV planner using `ESSENCE_CATALOG_1_0`
 * and live/fallback `poe2scout` / Trade2 prices.
 */
export async function planBulkCraft(
  params: BulkCraftParams,
  opts: FetcherOptions & Trade2SearchOptions = {},
): Promise<BulkCraftPlanResult> {
  if (!params.base_type?.trim()) {
    throw new Error("poe2_bulk_craft requires a `base_type`.");
  }
  if (!params.target_mods?.length) {
    throw new Error("poe2_bulk_craft requires at least one entry in `target_mods`.");
  }

  const pool = resolveBundledModPool(params.base_type, params.dataPath);
  if (!pool) {
    throw new Error(`Could not resolve PoE2 mod pool for base "${params.base_type}".`);
  }

  const ilvl = params.ilvl ?? 82;
  const batchSize = Math.max(1, Math.min(500, params.batch_size ?? 20));
  const league = params.league?.trim() || "Conquerors of Wraeclast";
  const warnings: string[] = [];

  const currPrices = { ...defaultCurrencyPrices(), ...(params.currency_prices_override ?? {}) };
  let exPerDiv = Math.max(1, params.ex_per_div ?? 120);
  let basePriceEx = params.base_price_ex ?? 8;
  let essencePriceEx = params.essence_price_ex ?? 14;
  let priceSource: BulkCraftPlanResult["price_source"] =
    params.base_price_ex !== undefined || params.essence_price_ex !== undefined ? "override" : "offline_fallback";

  // Build white-base Trade2 query (always rarity: "normal")
  const whiteBaseQuery = await findCraftingBases(
    {
      base_type: params.base_type,
      white_only: true,
      min_ilvl: ilvl,
      league,
      limit: 8,
      execute: params.execute !== false && params.base_price_ex === undefined,
    },
    opts,
  );

  if (whiteBaseQuery.executed && whiteBaseQuery.items.length > 0 && params.base_price_ex === undefined) {
    const pricesEx: number[] = [];
    for (const it of whiteBaseQuery.items) {
      if (!it.price || it.price.amount <= 0) continue;
      const cur = it.price.currency.toLowerCase();
      pricesEx.push(cur === "divine" ? it.price.amount * exPerDiv : it.price.amount);
    }
    if (pricesEx.length > 0) {
      pricesEx.sort((a, b) => a - b);
      basePriceEx = Math.round(pricesEx[Math.floor(pricesEx.length / 2)]! * 100) / 100;
      priceSource = "live";
    }
  }

  // Pick matching Essence
  let selectedEssence: EssenceSpec | null = null;
  if (params.essence_name?.trim()) {
    selectedEssence = findEssenceByName(params.essence_name);
    if (!selectedEssence) {
      warnings.push(`Essence "${params.essence_name}" was not found in ESSENCE_CATALOG_1_0; auto-selecting instead.`);
    }
  }
  if (!selectedEssence) {
    for (const t of params.target_mods) {
      const m = findMatchingEssences({
        itemClass: pool.itemClass,
        target: t,
        pool,
        mechanisms: ["magic_to_rare", "rare_replace"],
      });
      if (m.exactMatches.length > 0) {
        selectedEssence = m.exactMatches[0]!.essence;
        break;
      }
      if (!selectedEssence && m.budgetDowngrades.length > 0) {
        selectedEssence = m.budgetDowngrades[0]!.essence;
      }
    }
  }

  if (params.execute !== false && params.essence_price_ex === undefined) {
    try {
      const [scoutEss, scoutCurr] = await Promise.all([
        fetchPoe2ScoutPrices({ league, category: "essences", fetchImpl: opts.fetchImpl, userAgent: opts.userAgent }).catch(() => null),
        fetchPoe2ScoutPrices({ league, category: "currency", fetchImpl: opts.fetchImpl, userAgent: opts.userAgent }).catch(() => null),
      ]);
      const rows = [...(scoutEss?.items ?? []), ...(scoutCurr?.items ?? [])];
      for (const r of rows) {
        if (r.priceEx == null) continue;
        const lower = r.name.toLowerCase();
        if (lower === "divine orb" && !params.ex_per_div) {
          exPerDiv = Math.max(1, r.priceEx);
        }
        if (selectedEssence && lower === selectedEssence.name.toLowerCase()) {
          essencePriceEx = Math.round(r.priceEx * 100) / 100;
          priceSource = "live";
        }
      }
    } catch {
      warnings.push("Could not reach poe2scout for live Essence prices; using offline fallback estimates.");
    }
  }

  const hitResaleDiv = params.hit_resale_div ?? 4;
  const hitResaleEx = hitResaleDiv * exPerDiv;
  const missResaleEx = params.miss_resale_ex ?? Math.round(basePriceEx * 0.25 * 100) / 100;

  const targetA = params.target_mods[0]!;
  const targetB = params.target_mods[1] ?? null;

  const strategies: BulkCraftStrategyEvaluation[] = [];

  const finalizeStrategy = (s: {
    strategy_id: BulkCraftStrategyEvaluation["strategy_id"];
    label: string;
    essence_used: string | null;
    hitProb: number;
    costPerBaseEx: number;
    steps: string[];
  }): BulkCraftStrategyEvaluation => {
    const p = Math.max(0, Math.min(1, s.hitProb));
    const expectedBasesPerHit = p > 0 ? Math.round((1 / p) * 10) / 10 : null;
    const expectedCostPerHitEx = p > 0 ? Math.round((s.costPerBaseEx / p) * 10) / 10 : null;
    const expectedCostPerHitDiv =
      expectedCostPerHitEx !== null ? Math.round((expectedCostPerHitEx / exPerDiv) * 100) / 100 : null;
    const expectedHits = Math.round(batchSize * p * 100) / 100;
    const expectedMisses = Math.max(0, batchSize - expectedHits);
    const batchCostEx = Math.round(batchSize * s.costPerBaseEx * 10) / 10;
    const batchMissRecEx = Math.round(expectedMisses * missResaleEx * 10) / 10;
    const batchGrossEx = Math.round((expectedHits * hitResaleEx + batchMissRecEx) * 10) / 10;
    const batchNetEx = Math.round((batchGrossEx - batchCostEx) * 10) / 10;
    const roiPct = batchCostEx > 0 ? Math.round((batchNetEx / batchCostEx) * 1000) / 10 : 0;
    const breakEvenDiv =
      p > 0
        ? Math.round((((s.costPerBaseEx - (1 - p) * missResaleEx) / p) / exPerDiv) * 100) / 100
        : null;

    return {
      strategy_id: s.strategy_id,
      label: s.label,
      essence_used: s.essence_used,
      hit_probability_per_base: Math.round(p * 10000) / 10000,
      expected_bases_per_hit: expectedBasesPerHit,
      cost_per_base_ex: Math.round(s.costPerBaseEx * 100) / 100,
      expected_cost_per_hit_ex: expectedCostPerHitEx,
      expected_cost_per_hit_div: expectedCostPerHitDiv,
      batch_size: batchSize,
      expected_hits_in_batch: expectedHits,
      batch_total_cost_ex: batchCostEx,
      batch_total_cost_div: Math.round((batchCostEx / exPerDiv) * 100) / 100,
      batch_miss_recovery_ex: batchMissRecEx,
      batch_gross_revenue_ex: batchGrossEx,
      batch_net_profit_ex: batchNetEx,
      batch_net_profit_div: Math.round((batchNetEx / exPerDiv) * 100) / 100,
      roi_pct: roiPct,
      break_even_hit_resale_div: breakEvenDiv,
      steps: s.steps,
    };
  };

  // Strategy 1: Transmute -> Augment -> Greater/Perfect Exalt or Essence (blue roll then Essence)
  const transmuteOddsA = computeCraftOdds({ pool, ilvl, target: targetA, lever: "transmute" });
  const augOddsA = computeCraftOdds({ pool, ilvl, target: targetA, lever: "augment" });
  const blueHitA = 1 - (1 - transmuteOddsA.hitProbability) * (1 - augOddsA.hitProbability);

  if (selectedEssence && selectedEssence.mechanism === "magic_to_rare") {
    // Check which target the Essence guarantees so the other is rolled on magic base
    const matchesA = findMatchingEssences({ itemClass: pool.itemClass, target: targetA, pool }).exactMatches.some(
      (m) => m.essence.name === selectedEssence!.name,
    );
    const blueTarget = matchesA ? (targetB ?? targetA) : targetA;
    const tr = computeCraftOdds({ pool, ilvl, target: blueTarget, lever: "transmute" });
    const aug = computeCraftOdds({ pool, ilvl, target: blueTarget, lever: "augment" });
    const blueProb = 1 - (1 - tr.hitProbability) * (1 - aug.hitProbability);
    const essCostOnlyOnHit = blueProb * essencePriceEx;
    const costPerBase = basePriceEx + currPrices.transmute + currPrices.augment + essCostOnlyOnHit;

    strategies.push(
      finalizeStrategy({
        strategy_id: "blue_roll_then_essence",
        label: `Transmute + Augment white bases for "${blueTarget}", finish winners with ${selectedEssence.name}`,
        essence_used: selectedEssence.name,
        hitProb: targetB ? blueProb : Math.max(blueProb, 1),
        costPerBaseEx: costPerBase,
        steps: [
          `1. Buy ${batchSize} white (${ilvl}+) ${params.base_type} bases at ~${basePriceEx} ex each (no Orb of Scouring in PoE2 — misses are salvaged/resold).`,
          `2. Use Orb of Transmutation + Orb of Augmentation on each white base to hit "${blueTarget}" (~${(blueProb * 100).toFixed(2)}% per base).`,
          `3. Apply ${selectedEssence.name} (~${essencePriceEx} ex) only on blue hits to deterministically lock the second target mod as Rare.`,
          `4. Resell failed bases / salvageable bricks at ~${missResaleEx} ex; sell hits at ~${hitResaleDiv} div.`,
        ],
      }),
    );

    // Strategy 2: Upgrade every base to magic and slam Essence -> Exalt for second mod
    if (targetB) {
      const exaltOddsB = computeCraftOdds({ pool, ilvl, target: targetB, lever: "exalt_greater" });
      const costPerEssBase = basePriceEx + currPrices.transmute + essencePriceEx + currPrices.exalt_greater;
      strategies.push(
        finalizeStrategy({
          strategy_id: "essence_then_exalt",
          label: `Transmute + ${selectedEssence.name} -> Greater Exalted Orb for "${targetB}"`,
          essence_used: selectedEssence.name,
          hitProb: exaltOddsB.hitProbability,
          costPerBaseEx: costPerEssBase,
          steps: [
            `1. Orb of Transmutation on white ${params.base_type} (~${basePriceEx} ex base).`,
            `2. Apply ${selectedEssence.name} (~${essencePriceEx} ex) to guarantee first target mod.`,
            `3. Slam Greater Exalted Orb (~${currPrices.exalt_greater} ex) to hit "${targetB}" (~${(exaltOddsB.hitProbability * 100).toFixed(2)}%).`,
          ],
        }),
      );
    }
  }

  // Strategy 3: Pure Transmute -> Augment -> Regal baseline
  const secondProb = targetB
    ? computeCraftOdds({ pool, ilvl, target: targetB, lever: "regal_greater" }).hitProbability
    : 1;
  strategies.push(
    finalizeStrategy({
      strategy_id: "transmute_aug_regal",
      label: targetB
        ? `Transmute + Augment "${targetA}" -> Greater Regal Orb "${targetB}"`
        : `Transmute + Augment white bases for "${targetA}"`,
      essence_used: null,
      hitProb: blueHitA * secondProb,
      costPerBaseEx:
        basePriceEx +
        currPrices.transmute +
        currPrices.augment +
        (targetB ? blueHitA * currPrices.regal : 0),
      steps: [
        `1. Orb of Transmutation + Orb of Augmentation on white ${params.base_type} bases (~${basePriceEx} ex) aiming for "${targetA}" (~${(blueHitA * 100).toFixed(2)}%).`,
        ...(targetB
          ? [`2. On hits, apply Regal Orb / Greater Regal Orb to roll "${targetB}" (~${(secondProb * 100).toFixed(2)}%).`]
          : []),
      ],
    }),
  );

  strategies.sort((a, b) => b.batch_net_profit_ex - a.batch_net_profit_ex);

  return {
    base_type: params.base_type,
    item_class: pool.itemClass,
    ilvl,
    league,
    white_base_trade_url: whiteBaseQuery.trade_url,
    target_mods: params.target_mods,
    price_source: priceSource,
    assumptions: {
      batch_size: batchSize,
      ex_per_div: exPerDiv,
      base_price_ex: basePriceEx,
      essence_price_ex: essencePriceEx,
      hit_resale_div: hitResaleDiv,
      miss_resale_ex: missResaleEx,
      poe2_no_scour_note: "PoE2 has no Orb of Scouring — each failed white-base attempt consumes the base unless resold as salvage.",
    },
    best_strategy: strategies[0] ?? null,
    strategies,
    warnings,
  };
}
