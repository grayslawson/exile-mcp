import { describe, expect, it, vi } from "vitest";
import {
  computeLiquidWealth,
  normalizeModLines,
  parseStashRateLimitDelayMs,
  stashItemToPoe2Text,
  StashWatcher,
  type OfficialStashItem,
} from "./stashWatcher.js";

const SAMPLE_DIV: OfficialStashItem = { id: "c1", typeLine: "Divine Orb", frameType: 5, stackSize: 4 };
const SAMPLE_EX: OfficialStashItem = { id: "c2", typeLine: "Exalted Orb", frameType: 5, stackSize: 180 };
const SAMPLE_CHAOS: OfficialStashItem = { id: "c3", typeLine: "Chaos Orb", frameType: 5, stackSize: 60 };
const SAMPLE_BOOTS: OfficialStashItem = {
  id: "i1",
  name: "Wind Stride",
  typeLine: "Sekhema Sandals",
  baseType: "Sekhema Sandals",
  frameType: 2,
  ilvl: 82,
  explicitMods: ["35% increased Movement Speed", "+90 to maximum Life"],
};

describe("stashWatcher helpers", () => {
  it("parses GGG X-Rate-Limit-* and Retry-After headers", () => {
    const h1 = new Headers({
      "X-Rate-Limit-Account": "10:60:30",
      "X-Rate-Limit-Account-State": "10:60:0",
    });
    expect(parseStashRateLimitDelayMs(h1).delayMs).toBe(30_000);

    const h2 = new Headers({
      "X-Rate-Limit-Account": "10:60:30",
      "X-Rate-Limit-Account-State": "2:60:15",
    });
    expect(parseStashRateLimitDelayMs(h2).delayMs).toBe(15_000);

    const h3 = new Headers({ "Retry-After": "42" });
    expect(parseStashRateLimitDelayMs(h3).delayMs).toBe(42_000);
  });

  it("converts official stash item JSON into PoE 2 text and tallies liquid wealth", () => {
    const text = stashItemToPoe2Text(SAMPLE_BOOTS);
    expect(text).toContain("Rarity: Rare");
    expect(text).toContain("Wind Stride");
    expect(text).toContain("Item Level: 82");
    expect(text).toContain("35% increased Movement Speed");

    const wealth = computeLiquidWealth([SAMPLE_DIV, SAMPLE_EX, SAMPLE_CHAOS], {
      exaltedPerDivine: 180,
      chaosPerDivine: 60,
    });
    expect(wealth).toEqual({
      exalted: 180,
      chaos: 60,
      divine: 4,
      totalLiquidDiv: 6,
    });
  });

  it("normalizes plain string[] and PoE 2 1.0 mod objects with bracket markup and embedded newlines", () => {
    expect(
      normalizeModLines([
        "35% increased Movement Speed",
        { description: "Adds [ContainsIrradiated|Irradiated] to a Map \n10 uses remaining" },
        { text: "  [ItemRarity|Rarity] of Items found is increased by 15%\r\n\r\n   " },
        { description: "   \n  " },
        { description: "<augmented>{+20 to Strength} and [Life|Maximum Life]" },
        {},
      ]),
    ).toEqual([
      "35% increased Movement Speed",
      "Adds Irradiated to a Map",
      "10 uses remaining",
      "Rarity of Items found is increased by 15%",
      "+20 to Strength and Maximum Life",
    ]);

    expect(normalizeModLines(undefined)).toEqual([]);
    expect(normalizeModLines([])).toEqual([]);
    expect(normalizeModLines([null as unknown as string, 123 as unknown as string])).toEqual([]);

    const tablet: OfficialStashItem = {
      id: "tab-item-1",
      name: "Irradiated Precursor",
      baseType: "Precursor Tablet",
      frameType: 1,
      ilvl: 80,
      enchantMods: [{ description: "Grants [Ritual|Ritual] Altars" }],
      implicitMods: [{ description: "Adds [ContainsIrradiated|Irradiated] to a Map \n10 uses remaining" }],
      fracturedMods: [{ text: "25% increased Quantity of Items found" }],
      explicitMods: ["12% increased Pack Size", { description: "Maps have [Breach|Breach] and [Delirium|Delirium]" }],
      desecratedMods: [{ description: "+15% chance to contain [Essence|Essences]" }],
      craftedMods: [{ text: "+30 to maximum Life" }],
      corrupted: true,
    };

    const text = stashItemToPoe2Text(tablet);
    expect(text).not.toContain("[object Object]");
    expect(text).not.toContain("ContainsIrradiated|");
    expect(text).toContain("Grants Ritual Altars (enchant)");
    expect(text).toContain("Adds Irradiated to a Map (implicit)");
    expect(text).toContain("10 uses remaining (implicit)");
    expect(text).toContain("25% increased Quantity of Items found (fractured)");
    expect(text).toContain("12% increased Pack Size");
    expect(text).toContain("Maps have Breach and Delirium");
    expect(text).toContain("+15% chance to contain Essences (desecrated)");
    expect(text).toContain("+30 to maximum Life (crafted)");
    expect(text).toContain("Corrupted");
  });

  it("omits empty mod sections when mod entries contain only whitespace", () => {
    const item: OfficialStashItem = {
      id: "empty-mods-1",
      baseType: "Ruby Ring",
      frameType: 0,
      enchantMods: [{ description: "   " }],
      implicitMods: [{ description: "\n\t" }],
    };

    const text = stashItemToPoe2Text(item);
    expect(text).not.toContain("(enchant)");
    expect(text).not.toContain("(implicit)");
    expect(text.split("--------")).toHaveLength(2);
  });
});

describe("StashWatcher", () => {
  it("computes snapshot diffs, auto-batches dump tab items, calculates div/hr, and respects 429 cooldown without leaking tokens", async () => {
    let now = 1_000_000;
    const priceBatchFn = vi.fn(async () => ({
      league: "Standard",
      total_items: 1,
      priced_live: 0,
      rate_limited_count: 0,
      highlight_min_div: 1,
      highlights: [],
      truncated_count: 0,
      rates: null,
      warnings: [],
      items: [
        {
          index: 0,
          name: "Wind Stride",
          baseType: "Sekhema Sandals",
          itemClass: "Boots",
          rarity: "rare" as const,
          pricingMethod: "heuristic_fallback" as const,
          priceStatus: "no_live_comps" as const,
          confidence: "low" as const,
          tierBand: "great" as const,
          estimatedMinEx: 180,
          estimatedMaxEx: 360,
          estimatedMinDiv: 1,
          estimatedMaxDiv: 2,
          estimatedMinChaos: 60,
          estimatedMaxChaos: 120,
          recommendedListCurrency: "divine" as const,
          recommendedStartPrice: "2 div",
          tradeSearchUrl: "https://www.pathofexile.com/trade2",
          compSearchUrl: null,
          rate_limited_skipped: false,
          result: {} as never,
        },
      ],
    }));

    const watcher = new StashWatcher({
      league: "Standard",
      tabId: "tab-123",
      accessToken: "super-secret-oauth-token",
      divineInExalted: 180,
      chaosPerDivine: 60,
      minPollGapMs: 0,
      nowImpl: () => now,
      priceBatchFn,
    });

    // Public status must never expose accessToken
    const initialStatus = watcher.getStatus();
    expect(initialStatus.configured).toBe(true);
    expect(initialStatus.hasAccessToken).toBe(true);
    expect(JSON.stringify(initialStatus)).not.toContain("super-secret-oauth-token");

    // Baseline snapshot
    await watcher.applySnapshot([SAMPLE_DIV]);
    expect(priceBatchFn).not.toHaveBeenCalled();

    // 30 minutes later: gained 180 ex + 60 chaos + boots worth 1.5 div mid
    now += 30 * 60_000;
    const after = await watcher.applySnapshot([SAMPLE_DIV, SAMPLE_EX, SAMPLE_CHAOS, SAMPLE_BOOTS]);
    expect(after.addedCount).toBe(3);
    expect(after.removedCount).toBe(0);
    expect(priceBatchFn).toHaveBeenCalledTimes(1);
    expect(after.liquidWealth.totalLiquidDiv).toBe(6);
    expect(after.dumpHighlights).toHaveLength(1);
    // Gained 2 div liquid + 1.5 div dump = 3.5 div over 0.5 hr = 7 div/hr
    expect(after.divPerHour).toBe(7);
  });

  it("honors HTTP 429 rate-limit response and redacts bearer tokens from errors", async () => {
    let now = 2_000_000;
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        new Response("rate limited", {
          status: 429,
          headers: { "Retry-After": "30" },
        }),
      )
      .mockRejectedValueOnce(new Error("boom Bearer super-secret-token failed"));

    const watcher = new StashWatcher({
      league: "Standard",
      tabId: "tab-1",
      accessToken: "super-secret-token",
      minPollGapMs: 0,
      nowImpl: () => now,
      fetchImpl: fetchMock as unknown as typeof fetch,
    });

    const first = await watcher.sync();
    expect(first.ok).toBe(false);
    expect(first.skippedReason).toBe("rate_limited");
    expect(first.status.rateLimitedUntil).not.toBeNull();

    // Still rate-limited: must not hit network again
    const second = await watcher.sync();
    expect(second.skippedReason).toBe("rate_limited");
    expect(fetchMock).toHaveBeenCalledTimes(1);

    // After cooldown expires, error message redacts secret token
    now += 31_000;
    const third = await watcher.sync();
    expect(third.ok).toBe(false);
    expect(third.status.lastError).not.toContain("super-secret-token");
    expect(third.status.lastError).toContain("[REDACTED]");
  });

  it("skips null unpriced estimates in cumulativeDumpDiv", async () => {
    let now = 3_000_000;
    const priceBatchFn = vi.fn(async () => ({
      league: "Standard",
      total_items: 1,
      priced_live: 0,
      rate_limited_count: 0,
      highlight_min_div: 1,
      highlights: [],
      truncated_count: 0,
      rates: null,
      warnings: [],
      items: [
        {
          index: 0,
          name: "Mystery Boots",
          baseType: "Sekhema Sandals",
          itemClass: "Boots",
          rarity: "rare" as const,
          pricingMethod: "heuristic_fallback" as const,
          priceStatus: "no_live_comps" as const,
          confidence: "low" as const,
          tierBand: null,
          estimatedMinEx: null,
          estimatedMaxEx: null,
          estimatedMinDiv: null,
          estimatedMaxDiv: null,
          estimatedMinChaos: null,
          estimatedMaxChaos: null,
          recommendedListCurrency: "exalted" as const,
          recommendedStartPrice: null,
          tradeSearchUrl: "https://www.pathofexile.com/trade2",
          compSearchUrl: "https://www.pathofexile.com/trade2",
          rate_limited_skipped: false,
          result: {} as never,
        },
      ],
    }));

    const watcher = new StashWatcher({
      league: "Standard",
      tabId: "tab-null",
      accessToken: "tok",
      divineInExalted: 180,
      chaosPerDivine: 60,
      minPollGapMs: 0,
      nowImpl: () => now,
      priceBatchFn,
    });
    await watcher.applySnapshot([SAMPLE_DIV]);
    now += 60 * 60_000;
    const status = await watcher.applySnapshot([SAMPLE_DIV, SAMPLE_BOOTS]);
    expect(status.divPerHour).toBe(0);
    expect(status.dumpHighlights[0]!.estimatedMaxDiv).toBeNull();
  });

  it("uses DEFAULT_EX_PER_DIV (266) as default exalted-to-divine fallback in computeLiquidWealth", () => {
    const wealth = computeLiquidWealth([{ id: "e1", typeLine: "Exalted Orb", frameType: 5, stackSize: 266 }]);
    expect(wealth.totalLiquidDiv).toBe(1);
  });
});
