import { computeCraftPlan } from "../crafting/mdp.js";
import { DEFAULT_EX_PER_DIV, type ExPerDivSource } from "../economy/divineRate.js";
import { resolveLiveExPerDiv } from "../trade/exchange.js";
import { computeCraftOdds } from "../crafting/odds.js";
import { DEFAULT_CRAFT_PRICES } from "../crafting/ssp.js";
import { findEssenceByName, findMatchingEssences, type EssenceSpec } from "../data/essences-1.0.js";
import { resolveBundledModPool } from "../data/pools.js";
import { fetchPoe2ScoutPrices, type FetcherOptions } from "../meta/fetchers.js";
import type { Trade2SearchOptions } from "../trade/search.js";
import { findCraftingBases } from "../trade/toolkit.js";
import { createPhaseTimer, type PhaseTimingDebug } from "../util/phaseTiming.js";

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
  partial_hit_resale_div?: number;
  partial_hit_rate?: number;
  miss_resale_ex?: number;
  use_mdp?: boolean;
  execute?: boolean;
  /** Optional queue priority lane forwarded to live Trade2 calls. */
  priority?: Trade2SearchOptions["priority"];
  /** Optional max ms to block on rate-limit cooldowns forwarded to live Trade2 calls. */
  maxWaitMs?: number;
  dataPath?: string;
}

export interface BulkCraftStrategyEvaluation {
  strategy_id: "blue_roll_then_essence" | "essence_then_exalt" | "transmute_aug_regal" | "mdp_optimal";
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
  batch_partial_recovery_ex: number;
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
  /** Where ex_per_div came from: caller override, live Currency Exchange, live poe2scout Divine Orb, or the shared 266 fallback. */
  ex_per_div_source: ExPerDivSource;
  /** Machine-readable flags for unverified assumptions (placeholder prices, hit_resale_div). */
  unverified: string[];
  /** Provisional price values used without caller overrides. */
  prices_unverified: Array<{ key: string; value_ex: number; note: string }>;
  assumptions: {
    batch_size: number;
    ex_per_div: number;
    base_price_ex: number;
    essence_price_ex: number;
    hit_resale_div: number;
    hit_resale_is_placeholder: boolean;
    partial_hit_resale_div: number;
    partial_hit_rate: number;
    miss_resale_ex: number;
    poe2_no_scour_note: string;
  };
  best_strategy: BulkCraftStrategyEvaluation | null;
  strategies: BulkCraftStrategyEvaluation[];
  warnings: string[];
  /** Per-phase timings (search_ms / price_fetch_ms / solver_ms) and total_ms. */
  debug: PhaseTimingDebug;
}

function defaultCurrencyPrices(): Record<string, number> {
  return {
    transmute: 0.1,
    augment: 0.15,
    transmute_perfect: 6,
    augment_perfect: 8,
    regal: 0.5,
    regal_perfect: 12,
    alchemy: DEFAULT_CRAFT_PRICES.alchemyEx,
    exalt: DEFAULT_CRAFT_PRICES.exaltEx,
    exalt_greater: DEFAULT_CRAFT_PRICES.greaterExaltEx,
    exalt_perfect: DEFAULT_CRAFT_PRICES.perfectExaltEx,
    chaos: DEFAULT_CRAFT_PRICES.chaosEx,
    annul: DEFAULT_CRAFT_PRICES.annulEx,
    whittling: DEFAULT_CRAFT_PRICES.whittlingEx,
    greater_essence: DEFAULT_CRAFT_PRICES.greaterEssenceEx,
  };
}

const SCOUT_CURRENCY_KEY_PATTERNS: ReadonlyArray<{ pattern: RegExp; key: string }> = [
  { pattern: /^greater exalted orb$/i, key: "exalt_greater" },
  { pattern: /^perfect exalted orb$/i, key: "exalt_perfect" },
  { pattern: /^exalted orb$/i, key: "exalt" },
  { pattern: /^regal orb$/i, key: "regal" },
  { pattern: /^greater regal orb$/i, key: "regal_greater" },
  { pattern: /^perfect regal orb$/i, key: "regal_perfect" },
  { pattern: /^orb of alchemy$/i, key: "alchemy" },
  { pattern: /^orb of transmutation$/i, key: "transmute" },
  { pattern: /^orb of augmentation$/i, key: "augment" },
  { pattern: /^chaos orb$/i, key: "chaos" },
  { pattern: /^greater chaos orb$/i, key: "chaos_greater" },
  { pattern: /^perfect chaos orb$/i, key: "chaos_perfect" },
  { pattern: /^orb of annulment$/i, key: "annul" },
  { pattern: /^omen of whittling$/i, key: "whittling" },
  { pattern: /^omen of sinistral exaltation$/i, key: "sinistral_exaltation" },
  { pattern: /^omen of dextral exaltation$/i, key: "dextral_exaltation" },
  { pattern: /^omen of greater exaltation$/i, key: "greater_exaltation" },
  { pattern: /^omen of catalysing exaltation$/i, key: "catalysing_exaltation" },
  { pattern: /^omen of sinistral annulment$/i, key: "sinistral_annulment" },
  { pattern: /^omen of dextral annulment$/i, key: "dextral_annulment" },
  { pattern: /^omen of sinistral erasure$/i, key: "sinistral_erasure" },
  { pattern: /^omen of dextral erasure$/i, key: "dextral_erasure" },
  { pattern: /^omen of light$/i, key: "omen_of_light" },
  { pattern: /^omen of abyssal echoes$/i, key: "abyssal_echoes" },
  { pattern: /^omen of sinistral necromancy$/i, key: "sinistral_necromancy" },
  { pattern: /^omen of dextral necromancy$/i, key: "dextral_necromancy" },
  { pattern: /^greater essence$/i, key: "greater_essence" },
];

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

  const timer = createPhaseTimer();

  const ilvl = params.ilvl ?? 82;
  const batchSize = Math.max(1, Math.min(500, params.batch_size ?? 20));
  const league = params.league?.trim() || "Conquerors of Wraeclast";
  const warnings: string[] = [];

  const currPrices = { ...defaultCurrencyPrices(), ...(params.currency_prices_override ?? {}) };
  let exPerDiv = Math.max(1, params.ex_per_div ?? DEFAULT_EX_PER_DIV);
  let exPerDivSource: ExPerDivSource = params.ex_per_div !== undefined ? "caller" : "fallback";
  let basePriceEx = params.base_price_ex ?? 8;
  let essencePriceEx = params.essence_price_ex ?? DEFAULT_CRAFT_PRICES.greaterEssenceEx;
  let priceSource: BulkCraftPlanResult["price_source"] =
    params.base_price_ex !== undefined ||
    params.essence_price_ex !== undefined ||
    (params.currency_prices_override && Object.keys(params.currency_prices_override).length > 0)
      ? "override"
      : "offline_fallback";

  const resolvedPriority = opts.priority ?? params.priority;
  const resolvedMaxWaitMs = opts.maxWaitMs ?? params.maxWaitMs;
  const tradeOpts: FetcherOptions & Trade2SearchOptions = {
    ...opts,
    ...(resolvedPriority !== undefined ? { priority: resolvedPriority } : {}),
    ...(resolvedMaxWaitMs !== undefined ? { maxWaitMs: resolvedMaxWaitMs } : {}),
  };

  // Build white-base Trade2 query (always rarity: "normal")
  const whiteBaseQuery = await findCraftingBases(
    {
      base_type: params.base_type,
      white_only: true,
      min_ilvl: ilvl,
      league,
      limit: 8,
      ...(resolvedMaxWaitMs !== undefined ? { max_wait_ms: resolvedMaxWaitMs } : {}),
      execute: params.execute !== false && params.base_price_ex === undefined,
    },
    tradeOpts,
  );
  timer.lap("search_ms");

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

  if (params.execute !== false) {
    const [essRes, currRes, ritualRes] = await Promise.allSettled([
      fetchPoe2ScoutPrices({ league, category: "essences", fetchImpl: opts.fetchImpl, userAgent: opts.userAgent }),
      fetchPoe2ScoutPrices({ league, category: "currency", fetchImpl: opts.fetchImpl, userAgent: opts.userAgent }),
      fetchPoe2ScoutPrices({ league, category: "ritual", fetchImpl: opts.fetchImpl, userAgent: opts.userAgent }),
    ]);
    if (essRes.status === "rejected" && currRes.status === "rejected") {
      warnings.push("Could not reach poe2scout for live Essence/currency prices; using offline fallback estimates.");
    } else {
      const essItems = essRes.status === "fulfilled" ? essRes.value.items : [];
      const currItems = currRes.status === "fulfilled" ? currRes.value.items : [];
      const ritualItems = ritualRes.status === "fulfilled" ? ritualRes.value.items : [];
      const rows = [...essItems, ...currItems, ...ritualItems];
      const greaterEssencePrices: number[] = [];
      let matchedSelectedEssence = false;
      let sawLiveScoutPrice = false;
      const overrides = params.currency_prices_override ?? {};

      for (const r of rows) {
        if (r.priceEx == null || r.priceEx <= 0) continue;
        const lower = r.name.toLowerCase();
        if (lower === "divine orb" && !params.ex_per_div) {
          exPerDiv = Math.max(1, r.priceEx);
          exPerDivSource = "live_scout";
          sawLiveScoutPrice = true;
        }
        if (/^greater essence of /i.test(lower)) {
          greaterEssencePrices.push(r.priceEx);
        }
        if (selectedEssence && lower === selectedEssence.name.toLowerCase() && params.essence_price_ex === undefined) {
          essencePriceEx = Math.round(r.priceEx * 100) / 100;
          matchedSelectedEssence = true;
          sawLiveScoutPrice = true;
        }
        for (const entry of SCOUT_CURRENCY_KEY_PATTERNS) {
          if (entry.pattern.test(r.name) && overrides[entry.key] === undefined) {
            currPrices[entry.key] = Math.round(r.priceEx * 100) / 100;
            sawLiveScoutPrice = true;
            break;
          }
        }
      }

      if (greaterEssencePrices.length > 0) {
        greaterEssencePrices.sort((a, b) => a - b);
        const medianGreater = Math.round(greaterEssencePrices[Math.floor(greaterEssencePrices.length / 2)]! * 100) / 100;
        if (overrides.greater_essence === undefined) {
          currPrices.greater_essence = medianGreater;
          sawLiveScoutPrice = true;
        }
        if (
          !matchedSelectedEssence &&
          params.essence_price_ex === undefined &&
          (!selectedEssence || selectedEssence.tier === "greater")
        ) {
          essencePriceEx = medianGreater;
        }
      }

      if (sawLiveScoutPrice) {
        priceSource = "live";
      }
    }
  }

  // Prefer the live Trade2 Currency Exchange when poe2scout gave no usable Divine Orb rate.
  if (exPerDivSource === "fallback" && params.execute !== false) {
    const liveRate = await resolveLiveExPerDiv(league, tradeOpts);
    if (liveRate.exPerDivSource === "live_exchange") {
      exPerDiv = Math.max(1, liveRate.exPerDiv);
      exPerDivSource = "live_exchange";
    }
  }
  timer.lap("price_fetch_ms");

  const hitResaleIsPlaceholder = params.hit_resale_div === undefined;
  const hitResaleDiv = params.hit_resale_div ?? 4;
  if (hitResaleIsPlaceholder) {
    warnings.push(
      `UNVERIFIED PLACEHOLDER hit_resale_div = ${hitResaleDiv} div: caller did not supply hit_resale_div. Gross revenue, net profit, and ROI are NOT live market profit — pass hit_resale_div from live comps for real EV.`,
    );
  }
  const hitResaleEx = hitResaleDiv * exPerDiv;
  const partialHitResaleDiv = Math.max(0, params.partial_hit_resale_div ?? 0);
  const partialHitRate = Math.max(0, Math.min(1, params.partial_hit_rate ?? 0));
  const partialHitResaleEx = partialHitResaleDiv * exPerDiv;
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
    const effectivePartialRate = Math.min(1 - p, partialHitRate);
    const expectedBasesPerHit = p > 0 ? Math.round((1 / p) * 10) / 10 : null;
    const expectedCostPerHitEx = p > 0 ? Math.round((s.costPerBaseEx / p) * 10) / 10 : null;
    const expectedCostPerHitDiv =
      expectedCostPerHitEx !== null ? Math.round((expectedCostPerHitEx / exPerDiv) * 100) / 100 : null;
    const expectedHits = Math.round(batchSize * p * 100) / 100;
    const expectedPartialHits = Math.round(batchSize * effectivePartialRate * 100) / 100;
    const expectedMisses = Math.max(0, batchSize - expectedHits - expectedPartialHits);
    const batchCostEx = Math.round(batchSize * s.costPerBaseEx * 10) / 10;
    const batchPartialRecEx = Math.round(expectedPartialHits * partialHitResaleEx * 10) / 10;
    const batchMissRecEx = Math.round(expectedMisses * missResaleEx * 10) / 10;
    const batchGrossEx = Math.round((expectedHits * hitResaleEx + batchPartialRecEx + batchMissRecEx) * 10) / 10;
    const batchNetEx = Math.round((batchGrossEx - batchCostEx) * 10) / 10;
    const roiPct = batchCostEx > 0 ? Math.round((batchNetEx / batchCostEx) * 1000) / 10 : 0;
    const perBaseNonHitRecoveryEx =
      effectivePartialRate * partialHitResaleEx + (1 - p - effectivePartialRate) * missResaleEx;
    const breakEvenDiv =
      p > 0
        ? Math.round((((s.costPerBaseEx - perBaseNonHitRecoveryEx) / p) / exPerDiv) * 100) / 100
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
      batch_partial_recovery_ex: batchPartialRecEx,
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
        hitProb: Math.min(1, Math.max(0, blueProb)),
        costPerBaseEx: costPerBase,
        steps: [
          `1. Buy ${batchSize} white (${ilvl}+) ${params.base_type} bases at ~${basePriceEx} ex each (no Orb of Scouring in PoE2 — misses are salvaged/resold).`,
          `2. Use Orb of Transmutation + Orb of Augmentation on each white base to hit "${blueTarget}" (~${(blueProb * 100).toFixed(2)}% per base).`,
          `3. Apply ${selectedEssence.name} (~${essencePriceEx} ex) only on blue hits to deterministically lock the second target mod as Rare.`,
          `4. Resell failed bases / salvageable bricks at ~${missResaleEx} ex; sell hits at ~${hitResaleDiv} div${hitResaleIsPlaceholder ? " (unverified placeholder — supply hit_resale_div)" : ""}.`,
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

  const useMdp = params.use_mdp ?? params.target_mods.length <= 5;
  if (useMdp) {
    const mdpPrices: Record<string, number> = {
      ...(params.currency_prices_override ?? {}),
      baseEx: basePriceEx,
      alchemyEx: currPrices.alchemy!,
      exaltEx: currPrices.exalt!,
      greaterExaltEx: currPrices.exalt_greater!,
      perfectExaltEx: currPrices.exalt_perfect!,
      chaosEx: currPrices.chaos!,
      annulEx: currPrices.annul!,
      whittlingEx: currPrices.whittling!,
      greaterEssenceEx: essencePriceEx,
      ...(currPrices.sinistral_exaltation !== undefined ? { sinistralExaltEx: currPrices.sinistral_exaltation } : {}),
      ...(currPrices.dextral_exaltation !== undefined ? { dextralExaltEx: currPrices.dextral_exaltation } : {}),
      ...(currPrices.greater_exaltation !== undefined ? { greaterExaltOmenEx: currPrices.greater_exaltation } : {}),
      ...(currPrices.catalysing_exaltation !== undefined ? { catalysingEx: currPrices.catalysing_exaltation } : {}),
      ...(currPrices.sinistral_annulment !== undefined ? { sinistralAnnulEx: currPrices.sinistral_annulment } : {}),
      ...(currPrices.dextral_annulment !== undefined ? { dextralAnnulEx: currPrices.dextral_annulment } : {}),
      ...(currPrices.sinistral_erasure !== undefined ? { sinistralErasureEx: currPrices.sinistral_erasure } : {}),
      ...(currPrices.dextral_erasure !== undefined ? { dextralErasureEx: currPrices.dextral_erasure } : {}),
      ...(currPrices.omen_of_light !== undefined ? { omenOfLightEx: currPrices.omen_of_light } : {}),
      ...(currPrices.abyssal_echoes !== undefined ? { abyssalEchoesEx: currPrices.abyssal_echoes } : {}),
      ...(currPrices.sinistral_necromancy !== undefined ? { sinistralNecromancyEx: currPrices.sinistral_necromancy } : {}),
      ...(currPrices.dextral_necromancy !== undefined ? { dextralNecromancyEx: currPrices.dextral_necromancy } : {}),
    };
    const mdpPlan = computeCraftPlan({
      pool,
      ilvl,
      targets: params.target_mods,
      baseName: params.base_type,
      prices: mdpPrices,
      includeEssences: true,
      sims: 600,
      seed: 1,
    });
    if (
      mdpPlan.reachable !== false &&
      Number.isFinite(mdpPlan.expected_cost_exalted) &&
      mdpPlan.expected_cost_exalted > 0 &&
      mdpPlan.steps.length > 0
    ) {
      const expectedHitCostEx = Math.max(basePriceEx, mdpPlan.expected_cost_exalted);
      let survProb = 1;
      let seqCostPerBase = basePriceEx;
      for (const st of mdpPlan.steps) {
        const stepProb = Math.max(0, Math.min(1, st.hit_prob));
        seqCostPerBase += survProb * Math.max(0, st.cost_exalted);
        const usesRecovery = st.recovery?.onMiss
          ? /annul|whittl|erasure|omen of light/i.test(st.recovery.onMiss) && !/restart/i.test(st.recovery.onMiss)
          : false;
        if (!usesRecovery) {
          survProb *= stepProb;
        }
      }
      const costPerBase = Math.min(expectedHitCostEx, Math.max(basePriceEx, seqCostPerBase));
      const hitProbPerBase = Math.min(1, Math.max(1e-4, costPerBase / expectedHitCostEx));
      const mdpEssenceMatch =
        mdpPlan.steps
          .map((s) => s.action.match(/((?:Lesser|Greater|Perfect)?\s*Essence of [^(\->,]+)/i)?.[1]?.trim())
          .find(Boolean) ?? null;
      const mechanicsLabel = mdpPlan.mechanics_used?.length ? ` [${mdpPlan.mechanics_used.join(", ")}]` : "";
      strategies.push(
        finalizeStrategy({
          strategy_id: "mdp_optimal",
          label: `MDP optimal (${mdpPlan.solver ?? "ssp_mdp"}${mechanicsLabel}): ${mdpPlan.recommended_strategy}`,
          essence_used: mdpEssenceMatch,
          hitProb: hitProbPerBase,
          costPerBaseEx: costPerBase,
          steps: [
            `MDP (${mdpPlan.solver ?? "ssp_mdp"}, ${mdpPlan.sims} sims): expected ${Math.round(expectedHitCostEx * 10) / 10} ex (${Math.round((expectedHitCostEx / exPerDiv) * 100) / 100} div) per hit.`,
            ...mdpPlan.steps.map((step, idx) => {
              const missPart = step.recovery?.onMiss ? ` — miss: ${step.recovery.onMiss}` : "";
              return `${idx + 1}. ${step.action} (~${step.cost_exalted} ex, ~${(step.hit_prob * 100).toFixed(2)}% hit)${missPart}`;
            }),
          ],
        }),
      );
    } else if (mdpPlan.unreachable_targets?.length) {
      warnings.push(
        `MDP optimal strategy could not reach target(s): ${mdpPlan.unreachable_targets.map((u) => `${u.target} (${u.reason})`).join("; ")}`,
      );
    }
  }

  strategies.sort((a, b) => b.batch_net_profit_ex - a.batch_net_profit_ex);
  timer.lap("solver_ms");

  return {
    base_type: params.base_type,
    item_class: pool.itemClass,
    ilvl,
    league,
    white_base_trade_url: whiteBaseQuery.trade_url,
    target_mods: params.target_mods,
    price_source: priceSource,
    ex_per_div_source: exPerDivSource,
    unverified: [
      ...(hitResaleIsPlaceholder ? ["hit_resale_div_placeholder"] : []),
      ...(exPerDivSource === "fallback" ? ["ex_per_div_fallback_266"] : []),
      ...(params.base_price_ex === undefined && priceSource === "offline_fallback" ? ["base_price_offline_fallback"] : []),
      ...((params.currency_prices_override?.greater_essence === undefined && priceSource === "offline_fallback") ? ["greater_essence_offline_fallback"] : []),
    ],
    prices_unverified: [
      ...(hitResaleIsPlaceholder
        ? [{ key: "hit_resale_div", value_ex: hitResaleDiv, note: "UNVERIFIED PLACEHOLDER — supply hit_resale_div from live comps" }]
        : []),
      ...(exPerDivSource === "fallback"
        ? [{ key: "ex_per_div", value_ex: exPerDiv, note: "shared fallback 266 ex/div (live exchange/scout unavailable)" }]
        : []),
    ],
    assumptions: {
      batch_size: batchSize,
      ex_per_div: exPerDiv,
      base_price_ex: basePriceEx,
      essence_price_ex: essencePriceEx,
      hit_resale_div: hitResaleDiv,
      hit_resale_is_placeholder: hitResaleIsPlaceholder,
      partial_hit_resale_div: partialHitResaleDiv,
      partial_hit_rate: partialHitRate,
      miss_resale_ex: missResaleEx,
      poe2_no_scour_note: "PoE2 has no Orb of Scouring — each failed white-base attempt consumes the base unless resold as salvage.",
    },
    best_strategy: strategies[0] ?? null,
    strategies,
    warnings,
    debug: timer.finish(),
  };
}
