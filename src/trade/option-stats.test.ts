import { afterEach, describe, expect, it, vi } from "vitest";
import { clearTrade2SearchCache, clearTrade2StatsCache, resetTrade2RateLimitState, searchTrade2 } from "./search.js";
import { buildTrade2SearchUrl, clearTrade2AllocateStatsRegistry, resolveTrade2StatId } from "./url.js";

afterEach(() => {
  clearTrade2SearchCache();
  clearTrade2StatsCache();
  clearTrade2AllocateStatsRegistry();
  resetTrade2RateLimitState();
  vi.unstubAllGlobals();
});

type Filter = { id: string; value?: { min?: number } };
const firstGroupFilters = (query: unknown): Filter[] =>
  (query as { query: { stats: Array<{ filters: Filter[] }> } }).query.stats[0]?.filters ?? [];

describe("option-style Trade2 stats (skill names, affinities)", () => {
  it("resolves '+# to Level of all Ice Shot Skills' to its base stat with option id 61", () => {
    expect(resolveTrade2StatId("+# to Level of all Ice Shot Skills")?.id).toBe("explicit.stat_448592698|61");
  });

  it("resolves 'Grants Greater Glacial Affinity' (Pale Sovereign's Demand) to its option id", () => {
    expect(resolveTrade2StatId("Grants Greater Glacial Affinity")?.id).toBe("explicit.stat_2541588780|2");
    expect(resolveTrade2StatId("Grants Lesser Glacial Affinity")?.id).toBe("explicit.stat_1867001943|2");
  });

  it("uses a number typed into the slot as the min roll", () => {
    const res = buildTrade2SearchUrl({ category: "jewel", stats: ["+2 to Level of all Ice Shot Skills"] });
    expect(firstGroupFilters(res.query)).toEqual([{ id: "explicit.stat_448592698|61", value: { min: 2 } }]);
  });

  it("does not read digits inside a raw Trade2 option ID as a min roll", () => {
    const res = buildTrade2SearchUrl({ category: "jewel", stats: ["explicit.stat_448592698|61"] });
    expect(firstGroupFilters(res.query)).toEqual([{ id: "explicit.stat_448592698|61" }]);
  });

  it("reports an unknown option skill as unresolved instead of guessing a filter", () => {
    const res = buildTrade2SearchUrl({ category: "jewel", stats: ["+# to Level of all Fake Cosmic Skills"] });
    expect(firstGroupFilters(res.query)).toEqual([]);
    expect(res.unresolved_stats).toEqual(["+# to Level of all Fake Cosmic Skills"]);
  });
});

describe("searchTrade2 never runs without an unresolved stat filter", () => {
  it("fails before any request instead of returning unrelated listings", async () => {
    const calls: string[] = [];
    const fetchImpl: typeof fetch = async (input) => {
      calls.push(String(input));
      throw new Error("no network expected");
    };

    await expect(
      searchTrade2({ category: "jewel", stats: ["+# to Level of all Fake Cosmic Skills"] }, { fetchImpl }),
    ).rejects.toThrow(/could not resolve stat filter\(s\) "\+# to Level of all Fake Cosmic Skills"/);
    // May attempt a single /data/stats catalog lookup, but must NEVER run a /search/ or /fetch/ request.
    expect(calls.filter((u) => !u.includes("/api/trade2/data/stats"))).toEqual([]);
  });

  it("sends the resolved option id with its min roll to Trade2", async () => {
    const bodies: Array<{ query: { stats: Array<{ filters: Filter[] }> } }> = [];
    const fetchImpl: typeof fetch = async (input, init) => {
      const url = String(input);
      if (url.includes("/search/poe2/")) {
        bodies.push(JSON.parse(String(init?.body)));
        return new Response(JSON.stringify({ id: "Q1", total: 0, result: [] }), {
          status: 200,
          headers: { "content-type": "application/json" },
        });
      }
      throw new Error(`unexpected request ${url}`);
    };

    const res = await searchTrade2(
      { category: "jewel", stats: ["+2 to Level of all Ice Shot Skills"] },
      { fetchImpl, bypassCache: true },
    );

    expect(res.unresolved_stats).toEqual([]);
    expect(bodies[0]!.query.stats[0]!.filters).toEqual([{ id: "explicit.stat_448592698|61", value: { min: 2 } }]);
  });
});
