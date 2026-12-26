export interface CurrencyPairQuote {
  pair: string;
  base: string;
  quote: string;
  bidEx: number;
  askEx: number;
  volume24h?: number;
  goldFeePerUnit?: number;
}

export interface ArbitrageOpportunity {
  pair: string;
  bid_ex: number;
  ask_ex: number;
  spread_ex: number;
  spread_pct: number;
  gold_fee_roundtrip: number;
  profit_ex_per_10k_gold: number;
  volume_24h: number;
  verdict: "STRONG" | "VIABLE" | "THIN";
}

/**
 * Scans Currency Exchange / Alva bid-ask spreads and ranks opportunities by `profit_ex_per_10k_gold`,
 * filtering out illiquid traps.
 */
export function scanCurrencyArbitrage(
  quotes: readonly CurrencyPairQuote[],
  opts: { minSpreadPct?: number; defaultGoldFee?: number; limit?: number } = {},
): { opportunities: ArbitrageOpportunity[]; scanned: number } {
  const minSpread =
    typeof opts.minSpreadPct === "number" && Number.isFinite(opts.minSpreadPct)
      ? Math.max(0, opts.minSpreadPct)
      : 1.5;
  const defaultGold =
    typeof opts.defaultGoldFee === "number" && Number.isFinite(opts.defaultGoldFee) && opts.defaultGoldFee >= 0
      ? opts.defaultGoldFee
      : 250;
  const limit =
    typeof opts.limit === "number" && Number.isFinite(opts.limit)
      ? Math.max(0, Math.floor(opts.limit))
      : 15;

  const opportunities: ArbitrageOpportunity[] = [];
  for (const q of quotes) {
    if (
      !Number.isFinite(q.bidEx) ||
      !Number.isFinite(q.askEx) ||
      q.bidEx <= 0 ||
      q.askEx <= q.bidEx
    ) {
      continue;
    }
    const spread = q.askEx - q.bidEx;
    const spreadPct = (spread / q.bidEx) * 100;
    if (spreadPct < minSpread) continue;
    const unitGold =
      typeof q.goldFeePerUnit === "number" && Number.isFinite(q.goldFeePerUnit) && q.goldFeePerUnit >= 0
        ? q.goldFeePerUnit
        : defaultGold;
    const goldRoundtrip = Math.max(100, unitGold + Math.round(q.askEx * 120));
    const profitPer10k = Math.round(((spread / goldRoundtrip) * 10_000) * 100) / 100;
    const hasExplicitVolume = q.volume24h !== undefined;
    const vol =
      typeof q.volume24h === "number" && Number.isFinite(q.volume24h) && q.volume24h > 0
        ? q.volume24h
        : 0;
    const verdict: ArbitrageOpportunity["verdict"] =
      hasExplicitVolume && vol <= 0
        ? "THIN"
        : profitPer10k >= 8 && vol >= 50
          ? "STRONG"
          : profitPer10k >= 3
            ? "VIABLE"
            : "THIN";

    opportunities.push({
      pair: q.pair,
      bid_ex: Math.round(q.bidEx * 100) / 100,
      ask_ex: Math.round(q.askEx * 100) / 100,
      spread_ex: Math.round(spread * 100) / 100,
      spread_pct: Math.round(spreadPct * 10) / 10,
      gold_fee_roundtrip: goldRoundtrip,
      profit_ex_per_10k_gold: profitPer10k,
      volume_24h: vol,
      verdict,
    });
  }

  opportunities.sort((a, b) => b.profit_ex_per_10k_gold - a.profit_ex_per_10k_gold);
  return { opportunities: opportunities.slice(0, limit), scanned: quotes.length };
}
