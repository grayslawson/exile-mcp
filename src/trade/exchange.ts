import { fetchTrade2WithRateLimit, TRADE2_API_BASE, type Trade2SearchOptions } from "./search.js";

/** Live Currency Exchange rates for one league, all expressed as "units per 1 divine" or "chaos per 1 exalted". */
export interface ExchangeRates {
  chaosPerDivine: number | null;
  chaosPerExalted: number | null;
  exaltedPerDivine: number | null;
  source: "trade2_exchange" | "partial" | "unavailable";
  fetchedAt: string;
}

const RATE_TTL_MS = 5 * 60_000;
const rateCache = new Map<string, { expiresAt: number; rates: ExchangeRates }>();

export function clearExchangeRateCache(): void {
  rateCache.clear();
}

function median(xs: number[]): number | null {
  if (xs.length === 0) return null;
  const s = [...xs].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m]! : (s[m - 1]! + s[m]!) / 2;
}

/** Median `have` per 1 `want` across the first offers of a Trade2 exchange response. */
export function exchangeRateFromResponse(json: unknown, have: string, want: string): number | null {
  const result = (json as { result?: Record<string, unknown> } | null)?.result;
  if (!result || typeof result !== "object") return null;
  const ratios: number[] = [];
  for (const entry of Object.values(result).slice(0, 10)) {
    const offers = (entry as { listing?: { offers?: Array<{ exchange?: { currency?: string; amount?: number }; item?: { currency?: string; amount?: number } }> } })?.listing?.offers;
    for (const o of offers ?? []) {
      if (o.exchange?.currency === have && o.item?.currency === want && o.exchange.amount! > 0 && o.item.amount! > 0) {
        ratios.push(o.exchange.amount! / o.item.amount!);
      }
    }
  }
  return median(ratios);
}

async function fetchPair(league: string, have: string, want: string, opts: Trade2SearchOptions): Promise<number | null> {
  const fetchImpl = opts.fetchImpl ?? fetch;
  const url = `${TRADE2_API_BASE}/exchange/poe2/${encodeURIComponent(league)}`;
  const res = await fetchTrade2WithRateLimit(
    url,
    {
      method: "POST",
      headers: {
        "content-type": "application/json",
        accept: "application/json",
        "user-agent": opts.userAgent?.trim() || "exile-mcp",
      },
      body: JSON.stringify({ query: { status: { option: "online" }, have: [have], want: [want] }, sort: { have: "asc" }, engine: "new" }),
    },
    "trade-exchange",
    `https://www.pathofexile.com/trade2/exchange/poe2/${encodeURIComponent(league)}`,
    {
      fetchImpl,
      sleepImpl: opts.sleepImpl ?? ((ms) => new Promise((r) => setTimeout(r, ms))),
      nowImpl: opts.nowImpl ?? Date.now,
      maxRetries: opts.maxRetries ?? 1,
      maxWaitMs: opts.maxWaitMs ?? 10_000,
    },
  );
  return res.ok ? exchangeRateFromResponse(await res.json(), have, want) : null;
}

/** Fetches chaos/exalted/divine rates from the Trade2 Currency Exchange; never throws (returns "unavailable"). */
export async function fetchExchangeRates(league: string, opts: Trade2SearchOptions = {}): Promise<ExchangeRates> {
  const now = (opts.nowImpl ?? Date.now)();
  const hit = rateCache.get(league);
  if (hit && hit.expiresAt > now && !opts.bypassCache) return hit.rates;

  let chaosPerDivine: number | null = null;
  let chaosPerExalted: number | null = null;
  try {
    chaosPerDivine = await fetchPair(league, "chaos", "divine", opts);
    chaosPerExalted = await fetchPair(league, "chaos", "exalted", opts);
  } catch {
    // rate limit / network: fall through with whatever we have
  }
  const rates: ExchangeRates = {
    chaosPerDivine,
    chaosPerExalted,
    exaltedPerDivine: chaosPerDivine && chaosPerExalted ? chaosPerDivine / chaosPerExalted : null,
    source: chaosPerDivine && chaosPerExalted ? "trade2_exchange" : chaosPerDivine || chaosPerExalted ? "partial" : "unavailable",
    fetchedAt: new Date(now).toISOString(),
  };
  if (rates.source !== "unavailable") rateCache.set(league, { expiresAt: now + RATE_TTL_MS, rates });
  return rates;
}
