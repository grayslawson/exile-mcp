import { describe, expect, it, vi } from "vitest";
import {
  clearPoe2ScoutCache,
  fetchPoe2ScoutCurrencyByApiId,
  fetchPoe2ScoutPrices,
  toPoe2ScoutApiId,
} from "./fetchers.js";

const mk = () =>
  vi.fn(async () => new Response(JSON.stringify({ items: [] }), { status: 200, headers: { "content-type": "application/json" } }));

describe("fetchPoe2ScoutPrices cache", () => {
  it("bypasses cache with custom fetchImpl", async () => {
    clearPoe2ScoutCache();
    const f = mk();
    await fetchPoe2ScoutPrices({ league: "Standard", category: "currency", fetchImpl: f as never });
    await fetchPoe2ScoutPrices({ league: "Standard", category: "currency", fetchImpl: f as never });
    expect(f).toHaveBeenCalledTimes(2);
  });

  it("caches and dedups when useCache is true", async () => {
    clearPoe2ScoutCache();
    const f = mk();
    const o = { league: "Standard", category: "currency", fetchImpl: f as never, useCache: true };
    await Promise.all([fetchPoe2ScoutPrices(o), fetchPoe2ScoutPrices(o)]);
    await fetchPoe2ScoutPrices(o);
    expect(f).toHaveBeenCalledTimes(1);
    clearPoe2ScoutCache();
    await fetchPoe2ScoutPrices(o);
    expect(f).toHaveBeenCalledTimes(2);
  });

  it("evicts least-recently-used entries when exceeding the 128-entry LRU cap", async () => {
    clearPoe2ScoutCache();
    const f = mk();
    for (let i = 0; i < 128; i++) {
      await fetchPoe2ScoutPrices({
        league: `League-${i}`,
        category: "currency",
        fetchImpl: f as never,
        useCache: true,
      });
    }
    expect(f).toHaveBeenCalledTimes(128);

    // Touch League-0 so it becomes most-recently-used; League-1 becomes oldest.
    await fetchPoe2ScoutPrices({
      league: "League-0",
      category: "currency",
      fetchImpl: f as never,
      useCache: true,
    });
    expect(f).toHaveBeenCalledTimes(128);

    // Adding a 129th unique entry should evict League-1 while preserving League-0.
    await fetchPoe2ScoutPrices({
      league: "League-128",
      category: "currency",
      fetchImpl: f as never,
      useCache: true,
    });
    expect(f).toHaveBeenCalledTimes(129);

    await fetchPoe2ScoutPrices({
      league: "League-0",
      category: "currency",
      fetchImpl: f as never,
      useCache: true,
    });
    expect(f).toHaveBeenCalledTimes(129);

    await fetchPoe2ScoutPrices({
      league: "League-1",
      category: "currency",
      fetchImpl: f as never,
      useCache: true,
    });
    expect(f).toHaveBeenCalledTimes(130);
    clearPoe2ScoutCache();
  });
});

describe("fetchPoe2Scout soul core aliases, pagination, and direct lookup", () => {
  it("normalizes display names to poe2scout apiId slugs", () => {
    expect(toPoe2ScoutApiId("Jiquani's Soul Core of Severing")).toBe("jiquanis-soul-core-of-severing");
    expect(toPoe2ScoutApiId("Farrul's Rune of the Hunt")).toBe("farruls-rune-of-the-hunt");
    expect(toPoe2ScoutApiId("Greater Rune of Alacrity")).toBe("greater-rune-of-alacrity");
  });

  it("aliases soul core categories to ultimatum and merges multi-page responses without duplicates", async () => {
    const urls: string[] = [];
    const f = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      urls.push(url);
      if (url.includes("page=2")) {
        return new Response(
          JSON.stringify({
            CurrentPage: 2,
            Pages: 2,
            Total: 2,
            Items: [
              { Text: "Soul Core of Jiquani", ApiId: "soul-core-of-jiquani", CurrentPrice: 284.7 },
              { Text: "Soul Core of Tacati", ApiId: "soul-core-of-tacati", CurrentPrice: 103.6 },
            ],
          }),
          { status: 200, headers: { "content-type": "application/json" } },
        );
      }
      return new Response(
        JSON.stringify({
          CurrentPage: 1,
          Pages: 2,
          Total: 2,
          Items: [{ Text: "Soul Core of Jiquani", ApiId: "soul-core-of-jiquani", CurrentPrice: 284.7 }],
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      );
    });

    const res = await fetchPoe2ScoutPrices({
      league: "Conquerors of Wraeclast",
      category: "soul cores",
      fetchImpl: f as never,
    });
    expect(res.category).toBe("ultimatum");
    expect(urls.some((u) => u.includes("category=ultimatum") && u.includes("page=1"))).toBe(true);
    expect(urls.some((u) => u.includes("category=ultimatum") && u.includes("page=2"))).toBe(true);
    expect(res.items.map((i) => i.name)).toEqual(["Soul Core of Jiquani", "Soul Core of Tacati"]);
  });

  it("looks up unpriced vaal-category soul cores directly and returns null on 404", async () => {
    const f = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes("/Currencies/jiquanis-soul-core-of-severing")) {
        return new Response(
          JSON.stringify({
            ApiId: "jiquanis-soul-core-of-severing",
            Text: "Jiquani's Soul Core of Severing",
            CategoryApiId: "vaal",
            CurrentPrice: null,
          }),
          { status: 200, headers: { "content-type": "application/json" } },
        );
      }
      return new Response("Not found", { status: 404 });
    });

    const hit = await fetchPoe2ScoutCurrencyByApiId("Jiquani's Soul Core of Severing", {
      league: "Conquerors of Wraeclast",
      fetchImpl: f as never,
    });
    expect(hit).toMatchObject({
      name: "Jiquani's Soul Core of Severing",
      apiId: "jiquanis-soul-core-of-severing",
      category: "vaal",
      priceEx: null,
      hasLivePrice: false,
    });

    const miss = await fetchPoe2ScoutCurrencyByApiId("Nonexistent Socketable", {
      league: "Conquerors of Wraeclast",
      fetchImpl: f as never,
    });
    expect(miss).toBeNull();
  });
});
