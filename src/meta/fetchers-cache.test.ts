import { describe, expect, it, vi } from "vitest";
import { clearPoe2ScoutCache, fetchPoe2ScoutPrices } from "./fetchers.js";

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
});
