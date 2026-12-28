import { beforeEach, describe, expect, it } from "vitest";
import { clearExchangeRateCache } from "../trade/exchange.js";
import { clearTrade2SearchCache, resetTrade2RateLimitState } from "../trade/search.js";
import { DEFAULT_BATCH_MAX_ITEMS, HARD_BATCH_MAX_ITEMS, priceItemBatch } from "./batchPricing.js";

const CHEAP_RING = `Item Class: Rings
Rarity: Rare
Bramble Loop
Gold Ring
--------
Item Level: 75
--------
+24 to maximum Life
+18% to Fire Resistance
+14% to Cold Resistance`;

const GOOD_RING = `Item Class: Rings
Rarity: Rare
Storm Band
Breach Ring
--------
Item Level: 82
--------
+68 to maximum Life
+42% to Fire Resistance
+40% to Cold Resistance
+38% to Lightning Resistance
+26% to Chaos Resistance`;

const GREAT_AMULET = `Item Class: Amulets
Rarity: Rare
Solar Torc
Stellar Amulet
--------
Item Level: 84
--------
+3 to Level of all Spell Skills
+55 to Spirit
+85 to maximum Life
+35% to all Elemental Resistances`;

function makeExchangeResponse(want: string, chaosAmount: number): Response {
  return new Response(
    JSON.stringify({
      result: {
        r1: {
          listing: {
            offers: [{ exchange: { currency: "chaos", amount: chaosAmount }, item: { currency: want, amount: 1 } }],
          },
        },
      },
    }),
    { status: 200 },
  );
}

function makeCompListings(count: number, amount: number, currency: string, baseType: string): Response {
  return new Response(
    JSON.stringify({
      result: Array.from({ length: count }, (_, i) => ({
        id: `comp-${i}`,
        listing: { price: { amount: amount + i * 0.1, currency, type: "~b/o" } },
        item: { name: `Comp ${i}`, baseType, explicitMods: ["+30% to Fire Resistance"] },
      })),
    }),
    { status: 200 },
  );
}

beforeEach(() => {
  clearTrade2SearchCache();
  clearExchangeRateCache();
  resetTrade2RateLimitState();
});

describe("economy/batchPricing (poe2_price_batch)", () => {
  it("resolves exchange rates once, prices sequentially, sorts highest estimatedMaxDiv first, and extracts highlights", async () => {
    let exchangeCalls = 0;
    let searchCalls = 0;

    const mockFetch: typeof fetch = async (input, init) => {
      const url = String(input);
      if (url.includes("/api/trade2/exchange/")) {
        exchangeCalls++;
        const body = JSON.parse(String(init?.body)) as { query?: { want?: string[] } };
        const want = body.query?.want?.[0] ?? "divine";
        return makeExchangeResponse(want, want === "divine" ? 20 : 0.2);
      }
      if (url.includes("/api/trade2/search/")) {
        searchCalls++;
        const body = JSON.parse(String(init?.body)) as { query?: { type?: string } };
        const base = body.query?.type ?? "";
        const qid = base.includes("Stellar") ? "Q_AMU" : base.includes("Breach") ? "Q_GOOD" : "Q_CHEAP";
        return new Response(
          JSON.stringify({ id: qid, total: 6, result: ["c1", "c2", "c3", "c4", "c5", "c6"] }),
          { status: 200 },
        );
      }
      if (url.includes("/api/trade2/fetch/")) {
        if (url.includes("query=Q_AMU")) return makeCompListings(6, 5, "divine", "Stellar Amulet");
        if (url.includes("query=Q_GOOD")) return makeCompListings(6, 1.5, "divine", "Breach Ring");
        return makeCompListings(6, 5, "chaos", "Gold Ring");
      }
      return new Response("not found", { status: 404 });
    };

    const out = await priceItemBatch({
      items: [CHEAP_RING, GREAT_AMULET, GOOD_RING],
      live_comps: true,
      highlight_min_div: 1,
      trade: { fetchImpl: mockFetch, bypassCache: true, sleepImpl: async () => {} },
    });

    // Exchange fetched ONCE (2 pairs: chaos/divine + chaos/exalted), not 3x2 = 6 times
    expect(exchangeCalls).toBe(2);
    expect(searchCalls).toBe(3);

    expect(out.total_items).toBe(3);
    expect(out.priced_live).toBe(3);
    expect(out.rate_limited_count).toBe(0);
    expect(out.highlight_min_div).toBe(1);

    // Sorted highest estimatedMaxDiv first: Stellar Amulet (~5 div) > Breach Ring (~1.5 div) > Gold Ring (~0.25 div)
    expect(out.items.map((i) => i.baseType)).toEqual(["Stellar Amulet", "Breach Ring", "Gold Ring"]);
    expect(out.items[0]!.estimatedMaxDiv).toBeGreaterThan(out.items[1]!.estimatedMaxDiv);
    expect(out.items[1]!.estimatedMaxDiv).toBeGreaterThan(out.items[2]!.estimatedMaxDiv);

    // Highlights >= 1 div: only Stellar Amulet and Breach Ring
    expect(out.highlights.map((i) => i.baseType)).toEqual(["Stellar Amulet", "Breach Ring"]);
    expect(out.items.every((i) => i.rate_limited_skipped === false)).toBe(true);
  });

  it("switches remaining items to heuristic fallback with rate_limited_skipped:true when a 429 cooldown triggers mid-batch", async () => {
    let searchCalls = 0;

    const mockFetch: typeof fetch = async (input, init) => {
      const url = String(input);
      if (url.includes("/api/trade2/exchange/")) {
        const body = JSON.parse(String(init?.body)) as { query?: { want?: string[] } };
        const want = body.query?.want?.[0] ?? "divine";
        return makeExchangeResponse(want, want === "divine" ? 20 : 0.2);
      }
      if (url.includes("/api/trade2/search/")) {
        searchCalls++;
        if (searchCalls === 1) {
          return new Response(
            JSON.stringify({ id: "Q_FIRST", total: 6, result: ["c1", "c2", "c3", "c4", "c5", "c6"] }),
            { status: 200 },
          );
        }
        // Second item triggers a 60s 429 cooldown (> maxWaitMs)
        return new Response(JSON.stringify({ error: { message: "Rate limit exceeded" } }), {
          status: 429,
          headers: {
            "retry-after": "60",
            "x-rate-limit-policy": "trade-search-request-limit",
            "x-rate-limit-ip": "5:10:60",
            "x-rate-limit-ip-state": "6:10:60",
          },
        });
      }
      if (url.includes("/api/trade2/fetch/")) {
        return makeCompListings(6, 2, "divine", "Breach Ring");
      }
      return new Response("not found", { status: 404 });
    };

    const out = await priceItemBatch({
      items: [GOOD_RING, CHEAP_RING, GREAT_AMULET, CHEAP_RING],
      live_comps: true,
      trade: { fetchImpl: mockFetch, bypassCache: true, sleepImpl: async () => {}, maxWaitMs: 5_000 },
    });

    // Only 2 search calls total: item 1 succeeded, item 2 hit 429, items 3 & 4 never touched Trade2!
    expect(searchCalls).toBe(2);
    expect(out.total_items).toBe(4);
    expect(out.priced_live).toBe(1);
    expect(out.rate_limited_count).toBe(3);

    const byIndex = new Map(out.items.map((item) => [item.index, item]));
    expect(byIndex.get(0)!.pricingMethod).toBe("live_comps");
    expect(byIndex.get(0)!.rate_limited_skipped).toBe(false);

    for (const idx of [1, 2, 3]) {
      const entry = byIndex.get(idx)!;
      expect(entry.pricingMethod).toBe("heuristic_fallback");
      expect(entry.rate_limited_skipped).toBe(true);
      expect(entry.note).toMatch(/429|rate-limit/i);
    }
  });

  it("defaults max_items to 20 and hard-caps max_items at 25", async () => {
    const thirtyItems = Array.from({ length: 30 }, () => CHEAP_RING);

    const defaultBatch = await priceItemBatch({
      items: thirtyItems,
      live_comps: false,
    });
    expect(defaultBatch.total_items).toBe(DEFAULT_BATCH_MAX_ITEMS);
    expect(defaultBatch.truncated_count).toBe(10);

    const cappedBatch = await priceItemBatch({
      items: thirtyItems,
      max_items: 99,
      live_comps: false,
    });
    expect(cappedBatch.total_items).toBe(HARD_BATCH_MAX_ITEMS);
    expect(cappedBatch.truncated_count).toBe(5);
    expect(cappedBatch.warnings.some((w) => w.includes("hard cap 25"))).toBe(true);
  });

  it("supports live_comps:false without touching the network (returns no_live_comps with null ranges and zero highlights)", async () => {
    const throwingFetch: typeof fetch = async () => {
      throw new Error("network should not be called");
    };

    const out = await priceItemBatch({
      items: [CHEAP_RING, GREAT_AMULET],
      live_comps: false,
      trade: { fetchImpl: throwingFetch },
    });

    expect(out.total_items).toBe(2);
    expect(out.priced_live).toBe(0);
    expect(out.rate_limited_count).toBe(0);
    expect(out.highlights).toHaveLength(0);
    expect(out.items.every((i) => i.priceStatus === "no_live_comps" && i.estimatedMaxDiv === null)).toBe(true);

    // Explicit allow_heuristic_guess:true still sorts heuristic ranges while refusing to promote non-verified into highlights.
    const guess = await priceItemBatch({
      items: [CHEAP_RING, GREAT_AMULET],
      live_comps: false,
      allow_heuristic_guess: true,
      trade: { fetchImpl: throwingFetch },
    });
    expect(guess.highlights).toHaveLength(0);
    expect(guess.items[0]!.estimatedMaxDiv!).toBeGreaterThanOrEqual(guess.items[1]!.estimatedMaxDiv!);
  });

  it("sorts live_verified before thin_market/no_live_comps and never promotes non-verified items into highlights", async () => {
    const mockFetch: typeof fetch = async (input, init) => {
      const url = String(input);
      if (url.includes("/api/trade2/exchange/")) {
        const body = JSON.parse(String(init?.body)) as { query?: { want?: string[] } };
        const want = body.query?.want?.[0] ?? "divine";
        return makeExchangeResponse(want, want === "divine" ? 20 : 0.2);
      }
      if (url.includes("/api/trade2/search/")) {
        const body = JSON.parse(String(init?.body)) as { query?: { type?: string; filters?: { type_filters?: { filters?: { category?: { option?: string } } } } } };
        const base = body.query?.type ?? "";
        const cat = body.query?.filters?.type_filters?.filters?.category?.option ?? "";
        if (base.includes("Stellar") || cat.includes("amulet")) {
          return new Response(JSON.stringify({ id: "Q_EMPTY", total: 0, result: [] }), { status: 200 });
        }
        return new Response(JSON.stringify({ id: "Q_LIVE", total: 5, result: ["c1", "c2", "c3", "c4", "c5"] }), { status: 200 });
      }
      if (url.includes("/api/trade2/fetch/")) {
        return makeCompListings(5, 0.5, "divine", "Gold Ring");
      }
      return new Response("not found", { status: 404 });
    };

    const out = await priceItemBatch({
      items: [GREAT_AMULET, CHEAP_RING],
      live_comps: true,
      allow_heuristic_guess: true,
      highlight_min_div: 1,
      trade: { fetchImpl: mockFetch, bypassCache: true, sleepImpl: async () => {}, maxWaitMs: 60_000 },
    });

    // Live verified item comes FIRST even though Stellar Amulet heuristic guess > 1 div
    expect(out.items[0]!.baseType).toBe("Gold Ring");
    expect(out.items[0]!.priceStatus).toBe("live_verified");
    expect(out.items[1]!.baseType).toBe("Stellar Amulet");
    expect(out.items[1]!.priceStatus).toBe("no_live_comps");
    // Unverified Stellar Amulet must NEVER enter highlights even when allow_heuristic_guess: true
    expect(out.highlights).toHaveLength(0);
  });

  it("labels poe2scout fallback rates honestly as source: 'poe2scout'", async () => {
    const mockFetch: typeof fetch = async (input) => {
      const url = String(input);
      if (url.includes("/api/trade2/exchange/")) {
        return new Response("down", { status: 500 });
      }
      if (url.includes("api.poe2scout.com")) {
        return new Response(
          JSON.stringify({
            items: [
              { text: "Divine Orb", currentPrice: 266 },
              { text: "Chaos Orb", currentPrice: 12 },
            ],
          }),
          { status: 200 },
        );
      }
      if (url.includes("/api/trade2/search/")) {
        return new Response(JSON.stringify({ id: "Q_SCOUT", total: 5, result: ["c1", "c2", "c3", "c4", "c5"] }), { status: 200 });
      }
      if (url.includes("/api/trade2/fetch/")) {
        return makeCompListings(5, 1, "divine", "Gold Ring");
      }
      return new Response("not found", { status: 404 });
    };

    const out = await priceItemBatch({
      items: [CHEAP_RING],
      live_comps: true,
      trade: { fetchImpl: mockFetch, bypassCache: true, sleepImpl: async () => {} },
    });
    expect(out.rates?.source).toBe("poe2scout");
  });
});
