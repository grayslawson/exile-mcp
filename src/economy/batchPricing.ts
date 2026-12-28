import { fetchPoe2ScoutPrices } from "../meta/fetchers.js";
import { fetchExchangeRates, type ExchangeRates } from "../trade/exchange.js";
import { getTrade2RateLimitCooldownMs, Trade2RequestError, type Trade2SearchOptions } from "../trade/search.js";
import { resolveTradeLeague } from "../trade/url.js";
import { priceItemWithComps, type CompPriceInput, type CompPriceResult } from "./compPricing.js";

export const DEFAULT_BATCH_MAX_ITEMS = 20;
export const HARD_BATCH_MAX_ITEMS = 25;
export const DEFAULT_HIGHLIGHT_MIN_DIV = 1;

export interface BatchPriceInput {
  /** Array of PoE2 Ctrl+C item texts from a dump tab. */
  items: string[];
  league?: string;
  league_stage?: CompPriceInput["league_stage"];
  divine_in_exalted?: number;
  chaos_per_divine?: number;
  meta_context?: CompPriceInput["meta_context"];
  dataPath?: string;
  /** Whether to query live Trade2 comps (default true unless EXILE_MCP_LIVE_COMPS=0). */
  live_comps?: boolean;
  /** Default false: return null ranges instead of heuristic guesses when live comps are missing or thin. */
  allow_heuristic_guess?: boolean;
  /** Minimum `estimatedMaxDiv` threshold for `highlights` (default 1). */
  highlight_min_div?: number;
  /** Maximum number of items to price (default 20, hard-capped at 25). */
  max_items?: number;
  /** Trade2 search/fetch/cache options forwarded to exchange + comp lookups. */
  trade?: Trade2SearchOptions;
  /** Minimum usable comps forwarded to `priceItemWithComps`. */
  minComps?: number;
}

export interface BatchPricedItem {
  /** Original 0-based index in the input `items` array. */
  index: number;
  name: string;
  baseType: string;
  itemClass: string | null;
  rarity: CompPriceResult["item"]["rarity"];
  pricingMethod: CompPriceResult["pricingMethod"];
  priceStatus: CompPriceResult["priceStatus"];
  emptyReason?: CompPriceResult["emptyReason"];
  confidence: CompPriceResult["confidence"];
  tierBand: CompPriceResult["tierBand"];
  estimatedMinEx: number | null;
  estimatedMaxEx: number | null;
  estimatedMinDiv: number | null;
  estimatedMaxDiv: number | null;
  estimatedMinChaos: number | null;
  estimatedMaxChaos: number | null;
  recommendedListCurrency: CompPriceResult["recommendedListCurrency"];
  recommendedStartPrice: string | null;
  tradeSearchUrl: string;
  compSearchUrl: string | null;
  /** True when live Trade2 comps were skipped or aborted due to a 429 rate-limit cooldown. */
  rate_limited_skipped: boolean;
  /** Optional explanation when live comps were skipped/degraded. */
  note?: string;
  /** Full underlying `priceItemWithComps` result. */
  result: CompPriceResult;
}

type BatchExchangeRateSource = ExchangeRates["source"] | "poe2scout";
type BatchExchangeRates = Omit<ExchangeRates, "source"> & { source: BatchExchangeRateSource };

export interface BatchPriceResult {
  league: string;
  total_items: number;
  priced_live: number;
  rate_limited_count: number;
  highlight_min_div: number;
  highlights: BatchPricedItem[];
  items: BatchPricedItem[];
  truncated_count: number;
  rates: Pick<BatchExchangeRates, "chaosPerDivine" | "chaosPerExalted" | "exaltedPerDivine" | "source"> | null;
  warnings: string[];
}

function clampMaxItems(raw?: number): number {
  if (raw === undefined || raw === null || !Number.isFinite(raw)) {
    return DEFAULT_BATCH_MAX_ITEMS;
  }
  return Math.max(1, Math.min(HARD_BATCH_MAX_ITEMS, Math.trunc(raw)));
}

function normalizeHighlightMinDiv(raw?: number): number {
  if (raw === undefined || raw === null || !Number.isFinite(raw) || raw < 0) {
    return DEFAULT_HIGHLIGHT_MIN_DIV;
  }
  return raw;
}

function isRateLimitErrorMessage(msg: string | undefined): boolean {
  return typeof msg === "string" && /rate_limited|rate limit|\b429\b/i.test(msg);
}

async function resolveBatchExchangeRatesOnce(
  league: string,
  trade?: Trade2SearchOptions,
): Promise<BatchExchangeRates> {
  const rates = await fetchExchangeRates(league, trade);
  const suspiciousExRate =
    rates.chaosPerExalted != null &&
    rates.chaosPerExalted >= 0.99 &&
    (rates.chaosPerDivine == null || rates.chaosPerDivine > 5);

  if (rates.chaosPerDivine && rates.exaltedPerDivine && !suspiciousExRate) {
    return rates;
  }

  try {
    const scout = await fetchPoe2ScoutPrices({ league, category: "currency", fetchImpl: trade?.fetchImpl });
    const divEx = scout.items.find((i) => /^divine orb$/i.test(i.name))?.priceEx ?? null;
    const chaosEx = scout.items.find((i) => /^chaos orb$/i.test(i.name))?.priceEx ?? null;
    if (divEx && divEx > 0 && chaosEx && chaosEx > 0) {
      const chaosPerDivine = rates.chaosPerDivine ?? divEx / chaosEx;
      const exaltedPerDivine = divEx;
      return {
        chaosPerDivine,
        chaosPerExalted: chaosPerDivine / exaltedPerDivine,
        exaltedPerDivine,
        source: "poe2scout",
        fetchedAt: new Date((trade?.nowImpl ?? Date.now)()).toISOString(),
      };
    }
  } catch {
    // poe2scout unavailable; return whatever Trade2 exchange produced
  }

  return rates;
}

function toBatchPricedItem(
  index: number,
  res: CompPriceResult,
  rateLimitedSkipped: boolean,
  note?: string,
): BatchPricedItem {
  const finalResult: CompPriceResult = note
    ? { ...res, caveat: `${note} ${res.caveat}` }
    : res;

  return {
    index,
    name: finalResult.item.name || finalResult.item.baseType || `Item #${index + 1}`,
    baseType: finalResult.item.baseType,
    itemClass: finalResult.item.itemClass,
    rarity: finalResult.item.rarity,
    pricingMethod: finalResult.pricingMethod,
    priceStatus: finalResult.priceStatus,
    ...(finalResult.emptyReason ? { emptyReason: finalResult.emptyReason } : {}),
    confidence: finalResult.confidence,
    tierBand: finalResult.tierBand,
    estimatedMinEx: finalResult.estimatedMinEx,
    estimatedMaxEx: finalResult.estimatedMaxEx,
    estimatedMinDiv: finalResult.estimatedMinDiv,
    estimatedMaxDiv: finalResult.estimatedMaxDiv,
    estimatedMinChaos: finalResult.estimatedMinChaos,
    estimatedMaxChaos: finalResult.estimatedMaxChaos,
    recommendedListCurrency: finalResult.recommendedListCurrency,
    recommendedStartPrice: finalResult.recommendedStartPrice,
    tradeSearchUrl: finalResult.tradeSearchUrl,
    compSearchUrl: finalResult.compSearchUrl,
    rate_limited_skipped: rateLimitedSkipped,
    ...(note ? { note } : {}),
    result: finalResult,
  };
}

/**
 * Bulk dump-tab price checker (`poe2_price_batch`).
 * - Caps batch size at 25 (default 20).
 * - Resolves Currency Exchange rates ONCE for the entire batch.
 * - Runs `priceItemWithComps` sequentially; if a 429 cooldown triggers mid-batch,
 *   switches all remaining items to `liveComps: false` with `rate_limited_skipped: true`.
 * - Sorts results highest `estimatedMaxDiv` first and extracts `highlights >= highlight_min_div`.
 */
export async function priceItemBatch(input: BatchPriceInput): Promise<BatchPriceResult> {
  const league = resolveTradeLeague(input.league, input.trade?.defaultLeague);
  const maxItems = clampMaxItems(input.max_items);
  const highlightMinDiv = normalizeHighlightMinDiv(input.highlight_min_div);
  const warnings: string[] = [];

  const nonEmptyEntries: Array<{ index: number; text: string }> = [];
  for (let i = 0; i < (input.items?.length ?? 0); i++) {
    const text = input.items[i];
    if (typeof text === "string" && text.trim().length > 0) {
      nonEmptyEntries.push({ index: i, text });
    }
  }

  const truncatedCount = Math.max(0, nonEmptyEntries.length - maxItems);
  if (truncatedCount > 0) {
    warnings.push(
      `Batch input had ${nonEmptyEntries.length} items; capped at ${maxItems} (hard cap ${HARD_BATCH_MAX_ITEMS}). ${truncatedCount} item(s) omitted.`,
    );
  }
  const batchEntries = nonEmptyEntries.slice(0, maxItems);

  const wantLiveComps = input.live_comps ?? process.env.EXILE_MCP_LIVE_COMPS !== "0";
  const hasSuppliedRates =
    typeof input.divine_in_exalted === "number" &&
    input.divine_in_exalted > 0 &&
    typeof input.chaos_per_divine === "number" &&
    input.chaos_per_divine > 0;

  let resolvedRates: BatchExchangeRates | null = null;
  let divineInExalted = input.divine_in_exalted;
  let chaosPerDivine = input.chaos_per_divine;
  let effectiveLiveComps = wantLiveComps;

  const nowImpl = input.trade?.nowImpl ?? Date.now;
  // Cap blocking on rate-limit cooldowns at 7 s (same as headless tools): past that, fall back to heuristic
  // immediately instead of stalling the batch. Tag batch traffic as P3 background priority.
  const maxWaitMs = input.trade?.maxWaitMs ?? 7_000;
  const batchTradeOpts: Trade2SearchOptions = {
    ...input.trade,
    priority: input.trade?.priority ?? "P3",
    maxWaitMs,
  };

  if (wantLiveComps && batchEntries.length > 0) {
    if (hasSuppliedRates) {
      resolvedRates = {
        chaosPerDivine: chaosPerDivine!,
        chaosPerExalted: chaosPerDivine! / divineInExalted!,
        exaltedPerDivine: divineInExalted!,
        source: "trade2_exchange",
        fetchedAt: new Date(nowImpl()).toISOString(),
      };
    } else {
      resolvedRates = await resolveBatchExchangeRatesOnce(league, batchTradeOpts);
      if (resolvedRates.chaosPerDivine && resolvedRates.exaltedPerDivine) {
        chaosPerDivine = resolvedRates.chaosPerDivine;
        divineInExalted = resolvedRates.exaltedPerDivine;
      } else {
        effectiveLiveComps = false;
        warnings.push(
          "Live Currency Exchange rates unavailable for batch; switched all items to heuristic fallback without hammering Trade2.",
        );
      }
    }
  }

  let rateLimitTriggered = false;
  const pricedItems: BatchPricedItem[] = [];

  for (const entry of batchEntries) {
    if (!rateLimitTriggered && effectiveLiveComps) {
      const preNow = nowImpl();
      if (
        getTrade2RateLimitCooldownMs("trade-search", preNow) > maxWaitMs ||
        getTrade2RateLimitCooldownMs("trade-fetch", preNow) > maxWaitMs
      ) {
        rateLimitTriggered = true;
      }
    }
    if (rateLimitTriggered) {
      const res = await priceItemWithComps({
        item_text: entry.text,
        league,
        league_stage: input.league_stage,
        divine_in_exalted: divineInExalted,
        chaos_per_divine: chaosPerDivine,
        meta_context: input.meta_context,
        dataPath: input.dataPath,
        liveComps: false,
        allowHeuristicGuess: input.allow_heuristic_guess,
        minComps: input.minComps,
      });
      pricedItems.push(
        toBatchPricedItem(
          entry.index,
          res,
          true,
          "Live comps skipped due to Trade2 429 rate-limit cooldown earlier in batch.",
        ),
      );
      continue;
    }

    let res: CompPriceResult;
    let caughtRateLimitError = false;
    try {
      res = await priceItemWithComps({
        item_text: entry.text,
        league,
        league_stage: input.league_stage,
        divine_in_exalted: divineInExalted,
        chaos_per_divine: chaosPerDivine,
        meta_context: input.meta_context,
        dataPath: input.dataPath,
        liveComps: effectiveLiveComps,
        allowHeuristicGuess: input.allow_heuristic_guess,
        trade: batchTradeOpts,
        minComps: input.minComps,
      });
    } catch (err) {
      if (err instanceof Trade2RequestError && err.code === "rate_limited") {
        caughtRateLimitError = true;
        res = await priceItemWithComps({
          item_text: entry.text,
          league,
          league_stage: input.league_stage,
          divine_in_exalted: divineInExalted,
          chaos_per_divine: chaosPerDivine,
          meta_context: input.meta_context,
          dataPath: input.dataPath,
          liveComps: false,
          allowHeuristicGuess: input.allow_heuristic_guess,
          minComps: input.minComps,
        });
      } else {
        throw err;
      }
    }

    const hitRateLimitInLevels =
      caughtRateLimitError || res.comps.levels.some((l) => isRateLimitErrorMessage(l.error));
    const now = nowImpl();
    const cooldownActive =
      effectiveLiveComps &&
      (getTrade2RateLimitCooldownMs("trade-search", now) > maxWaitMs ||
        getTrade2RateLimitCooldownMs("trade-fetch", now) > maxWaitMs);

    if (hitRateLimitInLevels || cooldownActive) {
      rateLimitTriggered = true;
    }

    const abortedByRateLimit = hitRateLimitInLevels && res.priceStatus !== "live_verified";
    pricedItems.push(
      toBatchPricedItem(
        entry.index,
        res,
        abortedByRateLimit,
        abortedByRateLimit
          ? input.allow_heuristic_guess
            ? "Trade2 429 rate-limit cooldown triggered during live comp lookup; fell back to heuristic estimate and skipped live comps for remaining items."
            : "Trade2 429 rate-limit cooldown triggered during live comp lookup; no live comps returned and skipped live comps for remaining items."
          : undefined,
      ),
    );
  }

  if (rateLimitTriggered) {
    warnings.push(
      input.allow_heuristic_guess
        ? "Trade2 429 rate-limit cooldown triggered mid-batch; remaining items were priced with heuristic fallback (rate_limited_skipped: true)."
        : "Trade2 429 rate-limit cooldown triggered mid-batch; remaining items returned no live comps (rate_limited_skipped: true).",
    );
  }

  // Sort verified live items first, then thin market, then unpriced/no_live_comps, then rate-limited skipped.
  const statusRank = (item: BatchPricedItem): number => {
    if (item.rate_limited_skipped) return 3;
    if (item.priceStatus === "live_verified") return 0;
    if (item.priceStatus === "thin_market") return 1;
    return 2;
  };
  pricedItems.sort(
    (a, b) =>
      statusRank(a) - statusRank(b) ||
      (b.estimatedMaxDiv ?? -1) - (a.estimatedMaxDiv ?? -1) ||
      (b.estimatedMinDiv ?? -1) - (a.estimatedMinDiv ?? -1) ||
      (b.estimatedMaxEx ?? -1) - (a.estimatedMaxEx ?? -1) ||
      a.index - b.index,
  );

  const pricedLive = pricedItems.filter((item) => item.priceStatus === "live_verified").length;
  const rateLimitedCount = pricedItems.filter((item) => item.rate_limited_skipped).length;
  const highlights = pricedItems.filter(
    (item) =>
      item.priceStatus === "live_verified" &&
      item.estimatedMaxDiv !== null &&
      item.estimatedMaxDiv >= highlightMinDiv,
  );

  return {
    league,
    total_items: pricedItems.length,
    priced_live: pricedLive,
    rate_limited_count: rateLimitedCount,
    highlight_min_div: highlightMinDiv,
    highlights,
    items: pricedItems,
    truncated_count: truncatedCount,
    rates: resolvedRates
      ? {
          chaosPerDivine: resolvedRates.chaosPerDivine,
          chaosPerExalted: resolvedRates.chaosPerExalted,
          exaltedPerDivine: resolvedRates.exaltedPerDivine,
          source: resolvedRates.source,
        }
      : null,
    warnings,
  };
}
