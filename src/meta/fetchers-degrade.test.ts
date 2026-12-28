import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  clearPoe2ScoutCache,
  fetchPoe2ScoutCurrencyByApiId,
  fetchPoe2ScoutPrices,
  fetchPoeNinjaMeta,
  getPoe2ScoutMinIntervalMs,
  parseScoutPriceItems,
  POE2SCOUT_DEFAULT_MIN_INTERVAL_MS,
} from "./fetchers.js";
import { createNinjaClient } from "./ninjaClient.js";

const okJson = (body: unknown) =>
  new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } });

const INDEX_OK = {
  leagueBuilds: [
    {
      leagueName: "Conquerors of Wraeclast",
      leagueUrl: "conquerors",
      total: 1000,
      version: "0.3.0",
      snapshotName: "Rise of the Abyssal",
      statistics: [{ class: "Ranger", ascendancy: "Deadeye", count: 420, percentage: 42 }],
    },
  ],
};

const CHARS_OK = {
  characters: [
    { name: "ExileOne", class: "Ranger", ascendancy: "Deadeye", level: 92, mainSkill: "Lightning Arrow" },
  ],
};

const SCOUT_OK = {
  items: [{ Text: "Exalted Orb", CurrentPrice: 1, CurrentQuantity: 12_000, ApiId: "exalted" }],
};

describe("fetchPoeNinjaMeta provenance and last-good degradation", () => {
  afterEach(() => vi.restoreAllMocks());

  it("stamps live results with source and age, then degrades to last-good with explicit notes", async () => {
    let clock = Date.parse("2026-12-22T12:00:00Z");
    const nowSpy = vi.spyOn(Date, "now").mockReturnValue(clock);
    let fail = false;
    // No custom `now` on the client: it reads the same spied Date.now() as the fetcher.
    const client = createNinjaClient({
      rateLimitPerSec: 0,
      maxRetries: 0,
      lastGoodDir: null,
      fetchImpl: async (input) => {
        const url = String(input);
        if (fail) return new Response("Forbidden", { status: 403 });
        return okJson(url.includes("build-index-state") ? INDEX_OK : CHARS_OK);
      },
    });

    const live = await fetchPoeNinjaMeta({
      league: "Conquerors of Wraeclast",
      include_top_builds: true,
      ninjaClient: client,
      cachePeers: false,
    });
    expect(live.source).toBe("poe.ninja");
    expect(live.fetched_at).toBe("2026-12-22T12:00:00.000Z");
    expect(live.age).toBe("just now");
    expect(live.age_seconds).toBe(0);
    expect(live.stale).toBe(false);
    expect(live.degraded).toBe(false);
    expect(live.degraded_note).toBeUndefined();
    expect(live.buildsSource).toBe("poe.ninja");
    expect(live.top_builds_fetched_at).toBe("2026-12-22T12:00:00.000Z");
    expect(live.top_builds_age_seconds).toBe(0);
    expect(live.topBuilds?.[0]?.title).toBe("ExileOne");

    fail = true;
    clock += 20 * 60_000; // past the 15m index cache TTL
    nowSpy.mockReturnValue(clock);
    const degraded = await fetchPoeNinjaMeta({
      league: "Conquerors of Wraeclast",
      include_top_builds: true,
      ninjaClient: client,
      cachePeers: false,
    });
    expect(degraded.source).toBe("poe.ninja_last_good_cache");
    expect(degraded.stale).toBe(true);
    expect(degraded.degraded).toBe(true);
    expect(degraded.age_seconds).toBe(1200);
    expect(degraded.age).toBe("20m");
    expect(degraded.degraded_note).toMatch(/poe\.ninja build-index-state refresh failed/);
    expect(degraded.degraded_note).toMatch(/poe\.ninja getcharacteroverview refresh failed/);
    expect(degraded.degraded_note).toMatch(/last-good cached/);
    expect(degraded.warning).toMatch(/last-good cached ladder statistics/);
    expect(degraded.warning).toMatch(/last-good cached top builds/);
    expect(degraded.buildsSource).toBe("poe.ninja_last_good_cache");
    expect(degraded.topBuilds?.[0]?.title).toBe("ExileOne");
    expect(degraded.top_builds_age_seconds).toBe(1200);
    expect(degraded.ascendancies[0]?.ascendancy).toBe("Deadeye");
    expect(degraded.totalCharacters).toBe(1000);
  });

  it("still reports source/age on the empty-league early return", async () => {
    const client = createNinjaClient({
      rateLimitPerSec: 0,
      maxRetries: 0,
      lastGoodDir: null,
      fetchImpl: async () => okJson({ leagueBuilds: [{ leagueName: "Standard", total: 5, statistics: [] }] }),
    });
    const res = await fetchPoeNinjaMeta({
      league: "Conquerors of Wraeclast",
      ninjaClient: client,
      cachePeers: false,
    });
    expect(res.source).toBe("poe.ninja");
    expect(res.stale).toBe(false);
    expect(res.age).toBe("just now");
    expect(typeof res.fetched_at).toBe("string");
    expect(res.resolvedLeague).toBeNull();
  });
});

describe("poe2scout provenance, pacing and last-good degradation", () => {
  beforeEach(() => clearPoe2ScoutCache());
  afterEach(() => {
    clearPoe2ScoutCache();
    vi.restoreAllMocks();
    delete process.env.EXILE_MCP_POE2SCOUT_MIN_INTERVAL_MS;
  });

  it("computes a source stamp on fresh results and degrades to 24h last-good on failure", async () => {
    const t0 = Date.parse("2026-12-22T12:00:00Z");
    const nowSpy = vi.spyOn(Date, "now").mockReturnValue(t0);
    let fail = false;
    const f = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (fail) return new Response("boom", { status: 503 });
      if (url.endsWith("/poe2/Leagues")) {
        return okJson([{ Value: "Standard", IsCurrent: true }]);
      }
      return okJson(SCOUT_OK);
    });

    const opts = {
      league: "Standard",
      category: "currency",
      fetchImpl: f as never,
      useCache: true,
    };
    const first = await fetchPoe2ScoutPrices(opts);
    expect(first.source).toBe("poe2scout");
    expect(first.fetched_at).toBe("2026-12-22T12:00:00.000Z");
    expect(first.age).toBe("just now");
    expect(first.age_seconds).toBe(0);
    expect(first.stale).toBe(false);
    expect(first.degraded).toBe(false);
    expect(first.items).toHaveLength(1);

    fail = true;
    nowSpy.mockReturnValue(t0 + 6 * 60_000); // past the 5m cache TTL
    const degraded = await fetchPoe2ScoutPrices(opts);
    expect(degraded.source).toBe("poe2scout_last_good_cache");
    expect(degraded.stale).toBe(true);
    expect(degraded.degraded).toBe(true);
    expect(degraded.age_seconds).toBe(360);
    expect(degraded.age).toBe("6m");
    expect(degraded.items[0]?.name).toBe("Exalted Orb");
    expect(degraded.warning).toMatch(/last-good cached prices/);
    expect(degraded.degraded_note).toMatch(/HTTP 503/);
  });

  it("restamps the age on cache hits instead of reporting 'just now'", async () => {
    const t0 = Date.parse("2026-12-22T12:00:00Z");
    const nowSpy = vi.spyOn(Date, "now").mockReturnValue(t0);
    const f = vi.fn(async (input: RequestInfo | URL) =>
      String(input).endsWith("/poe2/Leagues")
        ? okJson([{ Value: "Standard", IsCurrent: true }])
        : okJson(SCOUT_OK),
    );
    const opts = { league: "Standard", category: "currency", fetchImpl: f as never, useCache: true };
    await fetchPoe2ScoutPrices(opts);
    nowSpy.mockReturnValue(t0 + 2 * 60_000);
    const cached = await fetchPoe2ScoutPrices(opts);
    expect(cached.source).toBe("poe2scout");
    expect(cached.age_seconds).toBe(120);
    expect(cached.age).toBe("2m");
    expect(f).toHaveBeenCalledTimes(1); // second call served from the 5m TTL cache
  });

  it("honors HTTP 429 Retry-After once and then succeeds", async () => {
    let itemCalls = 0;
    const f = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.endsWith("/poe2/Leagues")) {
        return okJson([{ Value: "Standard", IsCurrent: true }]);
      }
      itemCalls++;
      if (itemCalls === 1) {
        return new Response("slow down", { status: 429, headers: { "Retry-After": "0" } });
      }
      return okJson(SCOUT_OK);
    });
    const res = await fetchPoe2ScoutPrices({
      league: "Standard",
      category: "currency",
      fetchImpl: f as never,
      useCache: false,
    });
    expect(itemCalls).toBe(2);
    expect(res.items[0]?.name).toBe("Exalted Orb");
    expect(res.source).toBe("poe2scout");
  });

  it("resolves the conservative pacing interval from env", () => {
    expect(POE2SCOUT_DEFAULT_MIN_INTERVAL_MS).toBe(500);
    expect(getPoe2ScoutMinIntervalMs()).toBe(500);
    process.env.EXILE_MCP_POE2SCOUT_MIN_INTERVAL_MS = "250";
    expect(getPoe2ScoutMinIntervalMs()).toBe(250);
    process.env.EXILE_MCP_POE2SCOUT_MIN_INTERVAL_MS = "0";
    expect(getPoe2ScoutMinIntervalMs()).toBe(0);
    process.env.EXILE_MCP_POE2SCOUT_MIN_INTERVAL_MS = "bogus";
    expect(getPoe2ScoutMinIntervalMs()).toBe(500);
  });

  it("handles null and primitive JSON payloads safely in parseScoutPriceItems and poe2scout lookups", async () => {
    expect(parseScoutPriceItems(null as unknown as Record<string, unknown>, "currency")).toEqual([]);
    expect(parseScoutPriceItems(undefined as unknown as Record<string, unknown>, "currency")).toEqual([]);
    expect(parseScoutPriceItems("bad" as unknown as Record<string, unknown>, "currency")).toEqual([]);
    expect(parseScoutPriceItems([null, 42] as unknown as Record<string, unknown>, "currency")).toEqual([]);

    const nullFetch = vi.fn(async () => okJson(null));
    const pricesRes = await fetchPoe2ScoutPrices({
      league: "Standard",
      category: "currency",
      fetchImpl: nullFetch as never,
      useCache: false,
    });
    expect(pricesRes.items).toEqual([]);

    const lookupRes = await fetchPoe2ScoutCurrencyByApiId("divine", {
      league: "Standard",
      fetchImpl: nullFetch as never,
    });
    expect(lookupRes).toBeNull();
  });
});
