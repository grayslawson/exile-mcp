import { describe, expect, it, vi } from "vitest";
import { MAX_ITEM_TEXT_BYTES, parsePoe2Item } from "../crafting/parser.js";
import type { CompPriceInput, CompPriceResult } from "../economy/compPricing.js";
import {
  formatWatchPriceSummary,
  isPoe2ItemClipboardText,
  MIN_WATCH_INTERVAL_MS,
  readSystemClipboard,
  runClipboardWatch,
} from "./watch.js";

const SAMPLE_RARE_RING = `Item Class: Rings
Rarity: Rare
Morbid Coil
Gold Ring
--------
Requirements:
Level: 60
--------
Item Level: 82
--------
11% increased Rarity of Items found (implicit)
--------
+72 to maximum Life
+38% to Fire Resistance
+18% to Chaos Resistance`;

const SAMPLE_UNIQUE_AMULET = `Item Class: Amulets
Rarity: Unique
Astramentis
Stellar Amulet
--------
Requirements:
Level: 20
--------
Item Level: 80
--------
+7 to all Attributes (implicit)
--------
+95 to all Attributes
Corrupted`;

const SAMPLE_MAGIC_RING = `Item Class: Rings
Rarity: Magic
Razor-sharp Gold Ring of the Ice
--------
Item Level: 82
--------
11(6-15)% increased Rarity of Items found (implicit)
--------
{ Prefix Modifier "Razor-sharp" (Tier: 3) }
Adds 15(12-18) to 28(24-34) Physical Damage
{ Suffix Modifier "of the Ice" (Tier: 1) }
+40(36-40)% to Cold Resistance`;

function makeLiveCompResult(itemText: string, overrides: Partial<CompPriceResult> = {}): CompPriceResult {
  const parsed = parsePoe2Item(itemText);
  return {
    item: parsed,
    resolvedPool: "Rings",
    league: "Fate of the Vaal",
    leagueStage: "week1_2",
    divineInExalted: 100,
    chaosPerDivine: 20,
    rateSource: "live_exchange",
    estimatedMinEx: 60,
    estimatedMaxEx: 95,
    estimatedMinDiv: 0.6,
    estimatedMaxDiv: 0.95,
    estimatedMinChaos: 12,
    estimatedMaxChaos: 19,
    recommendedListCurrency: "chaos",
    recommendedStartPrice: "~15 chaos (~75 ex, ~0.75 div at 1 div = 20 chaos = 100 ex); comp range 12-19 chaos",
    tierBand: "mid",
    totalResistance: 56,
    openPrefixes: 2,
    openSuffixes: 1,
    modBreakdown: [],
    pricingMethod: "live_comps",
    confidence: "high",
    tradeSearchUrl: "https://www.pathofexile.com/trade2/search/poe2/Fate%20of%20the%20Vaal/Q12345",
    compSearchUrl: "https://www.pathofexile.com/trade2/search/poe2/Fate%20of%20the%20Vaal/Q12345",
    caveat: "Priced from 8 live Trade2 comps.",
    comps: {
      levels: [{ level: 0, stats: ["56% total resistance"], total: 24, priced: 10, usable: 8 }],
      usedLevel: 0,
      count: 8,
      outliersRemoved: 1,
      chaos: { q1: 12, median: 15, q3: 19, min: 10, max: 22 },
      rates: { chaosPerDivine: 20, chaosPerExalted: 0.2, exaltedPerDivine: 100, source: "trade2_exchange" },
    },
    ...overrides,
  };
}

function makeHeuristicResult(itemText: string, overrides: Partial<CompPriceResult> = {}): CompPriceResult {
  return makeLiveCompResult(itemText, {
    pricingMethod: "heuristic_fallback",
    confidence: "low",
    estimatedMinEx: 35,
    estimatedMaxEx: 70,
    estimatedMinDiv: 0.35,
    estimatedMaxDiv: 0.7,
    estimatedMinChaos: null,
    estimatedMaxChaos: null,
    compSearchUrl: null,
    tradeSearchUrl: "https://www.pathofexile.com/trade2/search/poe2/Fate%20of%20the%20Vaal?q=fallback",
    comps: {
      levels: [{ level: 0, stats: [], total: 0, priced: 0, usable: 0 }],
      usedLevel: null,
      count: 0,
      outliersRemoved: 0,
      chaos: null,
      rates: null,
      fallbackReason: "only 0 usable comps (need 3+)",
    },
    ...overrides,
  });
}

describe("isPoe2ItemClipboardText", () => {
  it("detects valid PoE 2 Ctrl+C and Ctrl+Alt+C tooltips", () => {
    expect(isPoe2ItemClipboardText(SAMPLE_RARE_RING)).toBe(true);
    expect(isPoe2ItemClipboardText(SAMPLE_UNIQUE_AMULET)).toBe(true);
    expect(isPoe2ItemClipboardText(SAMPLE_MAGIC_RING)).toBe(true);
    expect(isPoe2ItemClipboardText(`\uFEFF\r\n${SAMPLE_RARE_RING.replace(/\n/g, "\r\n")}`)).toBe(true);
  });

  it("rejects non-item clipboard text, missing headers, or missing separators", () => {
    expect(isPoe2ItemClipboardText("")).toBe(false);
    expect(isPoe2ItemClipboardText("   \n\t  ")).toBe(false);
    expect(isPoe2ItemClipboardText("https://www.pathofexile.com/trade2")).toBe(false);
    expect(isPoe2ItemClipboardText("Hello world, this is normal text")).toBe(false);
    expect(isPoe2ItemClipboardText('{"Item Class": "Rings", "Rarity": "Rare"}')).toBe(false);

    // Missing Item Class
    expect(
      isPoe2ItemClipboardText("Rarity: Rare\nMorbid Coil\nGold Ring\n--------\nItem Level: 82"),
    ).toBe(false);

    // Missing Rarity
    expect(
      isPoe2ItemClipboardText("Item Class: Rings\nMorbid Coil\nGold Ring\n--------\nItem Level: 82"),
    ).toBe(false);

    // Missing separator
    expect(
      isPoe2ItemClipboardText("Item Class: Rings\nRarity: Rare\nMorbid Coil\nGold Ring"),
    ).toBe(false);

    // Buried inside prose (not starting with Item Class:)
    expect(
      isPoe2ItemClipboardText(`Check out this item:\n${SAMPLE_RARE_RING}`),
    ).toBe(false);
  });

  it("rejects payloads exceeding 64 KiB", () => {
    const oversized = `${SAMPLE_RARE_RING}\n${"x".repeat(MAX_ITEM_TEXT_BYTES + 100)}`;
    expect(isPoe2ItemClipboardText(oversized)).toBe(false);
  });
});

describe("formatWatchPriceSummary", () => {
  it("formats a crisp live-comp card with name, base, price range, comp count, and Trade2 URL", () => {
    const card = formatWatchPriceSummary(SAMPLE_RARE_RING, makeLiveCompResult(SAMPLE_RARE_RING));
    expect(card).toContain("Morbid Coil — Gold Ring");
    expect(card).toContain("Rare");
    expect(card).toContain("ilvl 82");
    expect(card).toContain("Live Comps · high");
    expect(card).toContain("60-95 ex");
    expect(card).toContain("0.6-0.95 div");
    expect(card).toContain("8 comps");
    expect(card).toContain("1 outlier removed");
    expect(card).toContain("https://www.pathofexile.com/trade2/search/poe2/Fate%20of%20the%20Vaal/Q12345");
  });

  it("formats heuristic fallback results clearly", () => {
    const card = formatWatchPriceSummary(SAMPLE_RARE_RING, makeHeuristicResult(SAMPLE_RARE_RING));
    expect(card).toContain("Morbid Coil — Gold Ring");
    expect(card).toContain("Heuristic Fallback · low");
    expect(card).toContain("35-70 ex");
    expect(card).toContain("0 comps");
    expect(card).toContain("only 0 usable comps");
    expect(card).toContain("https://www.pathofexile.com/trade2/search/poe2/Fate%20of%20the%20Vaal?q=fallback");
  });

  it("avoids duplicating title when name equals baseType and shows Corrupted tag", () => {
    const magicCard = formatWatchPriceSummary(SAMPLE_MAGIC_RING, makeLiveCompResult(SAMPLE_MAGIC_RING));
    expect(magicCard).toContain("Razor-sharp Gold Ring of the Ice");
    expect(magicCard).not.toContain("Razor-sharp Gold Ring of the Ice — Razor-sharp Gold Ring of the Ice");

    const uniqueCard = formatWatchPriceSummary(SAMPLE_UNIQUE_AMULET, makeLiveCompResult(SAMPLE_UNIQUE_AMULET));
    expect(uniqueCard).toContain("Astramentis — Stellar Amulet");
    expect(uniqueCard).toContain("Corrupted");
  });
});

describe("runClipboardWatch", () => {
  it("prices a PoE 2 item in once mode and passes league and liveComps options", async () => {
    const outputs: string[] = [];
    const priceMock = vi.fn(async (input: CompPriceInput) => makeLiveCompResult(input.item_text));

    const summary = await runClipboardWatch({
      league: "Fate of the Vaal",
      liveComps: true,
      once: true,
      readClipboard: async () => SAMPLE_RARE_RING,
      priceItem: priceMock,
      onOutput: (text) => outputs.push(text),
    });

    expect(summary).toEqual({
      polls: 1,
      pricedCount: 1,
      skippedCount: 0,
      rateLimitedCount: 0,
      errorCount: 0,
    });
    expect(priceMock).toHaveBeenCalledTimes(1);
    expect(priceMock).toHaveBeenCalledWith(
      expect.objectContaining({
        league: "Fate of the Vaal",
        liveComps: true,
      }),
    );
    expect(outputs).toHaveLength(1);
    expect(outputs[0]).toContain("Morbid Coil — Gold Ring");
    expect(outputs[0]).toContain("Live Comps");
  });

  it("ignores non-PoE2 clipboard text and empty reads", async () => {
    const controller = new AbortController();
    const clips: Array<string | null> = [null, "   ", "just copying a chat message", "https://example.com"];
    let idx = 0;
    const outputs: string[] = [];
    const priceMock = vi.fn(async (input: CompPriceInput) => makeLiveCompResult(input.item_text));

    const summary = await runClipboardWatch({
      signal: controller.signal,
      readClipboard: async () => {
        const val = clips[idx++] ?? null;
        if (idx >= clips.length) controller.abort();
        return val;
      },
      priceItem: priceMock,
      onOutput: (text) => outputs.push(text),
      sleepImpl: async () => {},
    });

    expect(priceMock).not.toHaveBeenCalled();
    expect(outputs).toHaveLength(0);
    expect(summary.pricedCount).toBe(0);
    expect(summary.polls).toBe(4);
  });

  it("deduplicates repeated clipboard reads by SHA-256 hash and prices new items", async () => {
    const controller = new AbortController();
    const clips = [
      SAMPLE_RARE_RING,
      SAMPLE_RARE_RING, // exact duplicate
      SAMPLE_RARE_RING.replace(/\n/g, "\r\n") + "\r\n", // CRLF duplicate
      "unrelated clipboard text", // non-item text
      SAMPLE_RARE_RING, // same item again after non-item text
      SAMPLE_UNIQUE_AMULET, // new item -> should price
    ];
    let idx = 0;
    const outputs: string[] = [];
    const priceMock = vi.fn(async (input: CompPriceInput) => makeLiveCompResult(input.item_text));

    const summary = await runClipboardWatch({
      signal: controller.signal,
      readClipboard: async () => {
        const val = clips[idx++]!;
        return val;
      },
      priceItem: priceMock,
      onOutput: (text) => outputs.push(text),
      sleepImpl: async () => {
        if (idx >= clips.length) controller.abort();
      },
    });

    expect(priceMock).toHaveBeenCalledTimes(2);
    expect(summary.pricedCount).toBe(2);
    expect(summary.skippedCount).toBe(4);
    expect(outputs).toHaveLength(2);
    expect(outputs[0]).toContain("Morbid Coil — Gold Ring");
    expect(outputs[1]).toContain("Astramentis — Stellar Amulet");
  });

  it("clamps intervalMs below 300ms to MIN_WATCH_INTERVAL_MS", async () => {
    const controller = new AbortController();
    const delays: number[] = [];

    await runClipboardWatch({
      intervalMs: 50,
      signal: controller.signal,
      readClipboard: async () => null,
      sleepImpl: async (ms) => {
        delays.push(ms);
        controller.abort();
      },
    });

    expect(delays).toEqual([MIN_WATCH_INTERVAL_MS]);
  });

  it("respects AbortSignal immediately when already aborted or aborted mid-sleep", async () => {
    const preAborted = new AbortController();
    preAborted.abort();
    const readMock = vi.fn(async () => SAMPLE_RARE_RING);

    const preSummary = await runClipboardWatch({
      signal: preAborted.signal,
      readClipboard: readMock,
    });
    expect(preSummary.polls).toBe(0);
    expect(readMock).not.toHaveBeenCalled();

    // Mid-sleep abort should resolve quickly without waiting the full intervalMs
    const midController = new AbortController();
    const start = Date.now();
    const watchPromise = runClipboardWatch({
      intervalMs: 10_000,
      signal: midController.signal,
      readClipboard: async () => {
        setTimeout(() => midController.abort(), 25);
        return null;
      },
    });

    const midSummary = await watchPromise;
    expect(midSummary.polls).toBe(1);
    expect(Date.now() - start).toBeLessThan(1_000);
  });

  it("gracefully handles Trade2 429 rate-limit errors with backoff and retries cleanly", async () => {
    const controller = new AbortController();
    const outputs: string[] = [];
    const delays: number[] = [];
    let attempt = 0;

    const priceMock = vi.fn(async (input: CompPriceInput) => {
      attempt++;
      if (attempt === 1) {
        const err = Object.assign(new Error("Trade2 API HTTP 429: Too Many Requests"), { status: 429 });
        throw err;
      }
      return makeLiveCompResult(input.item_text);
    });

    const summary = await runClipboardWatch({
      intervalMs: 800,
      signal: controller.signal,
      readClipboard: async () => SAMPLE_RARE_RING,
      priceItem: priceMock,
      onOutput: (text) => outputs.push(text),
      sleepImpl: async (ms) => {
        delays.push(ms);
        if (attempt >= 2) controller.abort();
      },
    });

    expect(priceMock).toHaveBeenCalledTimes(2);
    expect(summary.rateLimitedCount).toBe(1);
    expect(summary.pricedCount).toBe(1);
    expect(summary.errorCount).toBe(0);
    expect(delays[0]).toBeGreaterThanOrEqual(5_000);
    expect(outputs[0]).toContain("429");
    expect(outputs[1]).toContain("Morbid Coil — Gold Ring");
  });

  it("surfaces rate-limit backoff when priceItem falls back due to a level 429 error", async () => {
    const outputs: string[] = [];
    const fallbackWith429 = makeHeuristicResult(SAMPLE_RARE_RING, {
      comps: {
        levels: [{ level: 0, stats: [], total: 0, priced: 0, usable: 0, error: "Trade2 rate limit (429)" }],
        usedLevel: null,
        count: 0,
        outliersRemoved: 0,
        chaos: null,
        rates: null,
        fallbackReason: "only 0 usable comps (need 3+)",
      },
    });

    const summary = await runClipboardWatch({
      once: true,
      readClipboard: async () => SAMPLE_RARE_RING,
      priceItem: async () => fallbackWith429,
      onOutput: (text) => outputs.push(text),
    });

    expect(summary.rateLimitedCount).toBe(1);
    expect(summary.pricedCount).toBe(1);
    expect(outputs[0]).toContain("Heuristic Fallback");
    expect(outputs[0]).toContain("rate limit (429)");
  });

  it("retries the same clipboard item after backoff when levelRateLimited is true", async () => {
    const controller = new AbortController();
    const outputs: string[] = [];
    const delays: number[] = [];
    let attempt = 0;

    const priceMock = vi.fn(async (input: CompPriceInput) => {
      attempt++;
      if (attempt === 1) {
        return makeHeuristicResult(input.item_text, {
          comps: {
            levels: [{ level: 0, stats: [], total: 0, priced: 0, usable: 0, error: "Trade2 rate limit (429)" }],
            usedLevel: null,
            count: 0,
            outliersRemoved: 0,
            chaos: null,
            rates: null,
            fallbackReason: "only 0 usable comps (need 3+)",
          },
        });
      }
      return makeLiveCompResult(input.item_text);
    });

    const summary = await runClipboardWatch({
      intervalMs: 800,
      signal: controller.signal,
      readClipboard: async () => SAMPLE_RARE_RING,
      priceItem: priceMock,
      onOutput: (text) => outputs.push(text),
      sleepImpl: async (ms) => {
        delays.push(ms);
        if (attempt >= 2) controller.abort();
      },
    });

    expect(priceMock).toHaveBeenCalledTimes(2);
    expect(summary.rateLimitedCount).toBe(1);
    expect(summary.pricedCount).toBe(2);
    expect(delays[0]).toBeGreaterThanOrEqual(5_000);
    expect(outputs[0]).toContain("rate limit (429)");
    expect(outputs[1]).toContain("Live Comps");
  });

  it("handles non-429 pricing errors without crashing the watch loop", async () => {
    const outputs: string[] = [];
    const errors: unknown[] = [];

    const summary = await runClipboardWatch({
      once: true,
      readClipboard: async () => SAMPLE_RARE_RING,
      priceItem: async () => {
        throw new Error("network unreachable");
      },
      onOutput: (text) => outputs.push(text),
      onError: (err) => errors.push(err),
    });

    expect(summary.errorCount).toBe(1);
    expect(summary.pricedCount).toBe(0);
    expect(errors).toHaveLength(1);
    expect(outputs[0]).toContain("Failed to price item: network unreachable");
  });
});

describe("readSystemClipboard", () => {
  it("never throws and returns string or null", async () => {
    const result = await readSystemClipboard({ timeoutMs: 1_000 });
    expect(result === null || typeof result === "string").toBe(true);
  });
});
