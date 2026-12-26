import { describe, expect, it } from "vitest";
import { scanCurrencyArbitrage } from "./arbitrage.js";

describe("scanCurrencyArbitrage", () => {
  it("ranks valid spreads by profit_ex_per_10k_gold and computes roundtrip gold fees", () => {
    const out = scanCurrencyArbitrage([
      {
        pair: "Divine/Exalt",
        base: "Divine Orb",
        quote: "Exalted Orb",
        bidEx: 280,
        askEx: 295,
        volume24h: 400,
        goldFeePerUnit: 300,
      },
      {
        pair: "Chaos/Exalt",
        base: "Chaos Orb",
        quote: "Exalted Orb",
        bidEx: 10,
        askEx: 11.5,
        volume24h: 200,
        goldFeePerUnit: 100,
      },
    ]);

    expect(out.scanned).toBe(2);
    expect(out.opportunities).toHaveLength(2);
    expect(out.opportunities[0]!.pair).toBe("Chaos/Exalt");
    expect(out.opportunities[0]!.verdict).toBe("STRONG");
    expect(out.opportunities[1]!.gold_fee_roundtrip).toBe(300 + Math.round(295 * 120));
    expect(out.opportunities[1]!.verdict).toBe("VIABLE");
  });

  it("downgrades explicit zero-volume illiquid traps to THIN and filters non-finite quotes", () => {
    const out = scanCurrencyArbitrage([
      {
        pair: "Trap/Exalt",
        base: "Trap Orb",
        quote: "Exalted Orb",
        bidEx: 10,
        askEx: 20,
        volume24h: 0,
        goldFeePerUnit: 100,
      },
      {
        pair: "NaN/Exalt",
        base: "Bad Orb",
        quote: "Exalted Orb",
        bidEx: Number.NaN,
        askEx: 20,
        volume24h: 100,
      },
      {
        pair: "Inf/Exalt",
        base: "Inf Orb",
        quote: "Exalted Orb",
        bidEx: 10,
        askEx: Number.POSITIVE_INFINITY,
        volume24h: 100,
      },
      {
        pair: "Inverted/Exalt",
        base: "Inv Orb",
        quote: "Exalted Orb",
        bidEx: 20,
        askEx: 15,
        volume24h: 100,
      },
    ]);

    expect(out.scanned).toBe(4);
    expect(out.opportunities).toHaveLength(1);
    expect(out.opportunities[0]!.pair).toBe("Trap/Exalt");
    expect(out.opportunities[0]!.verdict).toBe("THIN");
  });

  it("handles negative/NaN gold fees, limit clamping, and minSpreadPct safely", () => {
    const quotes = [
      {
        pair: "A/Ex",
        base: "A",
        quote: "Ex",
        bidEx: 10,
        askEx: 12,
        volume24h: 100,
        goldFeePerUnit: -500,
      },
      {
        pair: "B/Ex",
        base: "B",
        quote: "Ex",
        bidEx: 100,
        askEx: 101,
        volume24h: 100,
        goldFeePerUnit: Number.NaN,
      },
    ];

    const clampedNeg = scanCurrencyArbitrage(quotes, { limit: -1 });
    expect(clampedNeg.opportunities).toHaveLength(0);

    const out = scanCurrencyArbitrage(quotes, { minSpreadPct: 1.5, defaultGoldFee: 250 });
    expect(out.opportunities).toHaveLength(1);
    expect(out.opportunities[0]!.pair).toBe("A/Ex");
    expect(out.opportunities[0]!.gold_fee_roundtrip).toBe(250 + Math.round(12 * 120));
    expect(Number.isFinite(out.opportunities[0]!.profit_ex_per_10k_gold)).toBe(true);
  });
});
