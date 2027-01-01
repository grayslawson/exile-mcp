import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { KeyringOptions } from "./keyring.js";

const mockLoadPoesessid = vi.fn<(opts?: KeyringOptions) => string | null>(() => null);

vi.mock("./keyring.js", () => ({
  loadPoesessid: (opts?: KeyringOptions) => mockLoadPoesessid(opts),
}));
import { createExileMcpMcpHandler, EXILE_MCP_VERSION } from "../mcp/server.js";
import { checkPoe2Copy } from "../knowledge/glossary.js";
import {
  clearTrade2SearchCache,
  clearTrade2StatsCache,
  collapseMultiDomainStatGroups,
  DEFAULT_SOFT_TIMEOUT_MS,
  DEFAULT_TOOL_MAX_WAIT_MS,
  ensureTrade2StatsLoaded,
  fetchTrade2Items,
  fetchTrade2WithRateLimit,
  getTrade2GatewayCircuitUntilMs,
  getTrade2SessionCookie,
  getTradeRateLimitStats,
  invalidateTrade2SessionCache,
  isTrade2ComplexityError,
  isTrade2SessionMarkedInvalid,
  normalizeTrade2Item,
  parseRateLimitHeaders,
  relaxTrade2QueryStatRanges,
  relaxTrade2QueryStatRangesSoft,
  resetTrade2RateLimitState,
  resetTradeRateLimitState,
  sanitizeDirectAccountForUrl,
  scoreItemLocally,
  searchTrade2,
  TRADE2_STATS_NEGATIVE_TTL_MS,
  TRADE2_STATS_TTL_MS,
  Trade2RequestError,
  Trade2SoftTimeoutError,
  Trade2StatsUnavailableError,
  Trade2UnresolvedStatsError,
  clampTrade2MaxWaitMs,
} from "./search.js";
import { buildTrade2SearchUrl, clearTrade2AllocateStatsRegistry, resolveTrade2Sort, resolveTrade2StatId } from "./url.js";

afterEach(() => {
  clearTrade2SearchCache();
  clearTrade2StatsCache();
  clearTrade2AllocateStatsRegistry();
  resetTrade2RateLimitState();
  vi.unstubAllGlobals();
});

describe("trade/search live Trade2 search execution", () => {
  it("maps all supported sort options and max_level_req cleanly via the shared query builder", () => {
    expect(resolveTrade2Sort(undefined).sortObj).toEqual({ price: "asc" });
    expect(resolveTrade2Sort("price_asc").sortObj).toEqual({ price: "asc" });
    expect(resolveTrade2Sort("price_desc").sortObj).toEqual({ price: "desc" });
    expect(resolveTrade2Sort("dps_desc").sortObj).toEqual({ dps: "desc" });
    expect(resolveTrade2Sort("pdps_desc").sortObj).toEqual({ pdps: "desc" });
    expect(resolveTrade2Sort("edps_desc").sortObj).toEqual({ edps: "desc" });
    expect(resolveTrade2Sort("es_desc").sortObj).toEqual({ es: "desc" });
    expect(resolveTrade2Sort("evasion_desc").sortObj).toEqual({ ev: "desc" });
    expect(resolveTrade2Sort("armour_desc").sortObj).toEqual({ ar: "desc" });

    const invalid = resolveTrade2Sort("unknown_sort");
    expect(invalid.option).toBe("price_asc");
    expect(invalid.sortObj).toEqual({ price: "asc" });
    expect(invalid.warning).toContain("Unrecognized sort");

    const built = buildTrade2SearchUrl({
      category: "armour.chest",
      min_es: 500,
      max_level_req: 72,
      sort: "es_desc",
      stats: [{ text: "+# to Spirit", min: 40 }],
    });
    const payload = built.query as {
      query: {
        filters: {
          req_filters?: { filters?: { lvl?: { max?: number } } };
          equipment_filters?: { filters?: { es?: { min?: number } } };
        };
        stats: Array<{ filters: Array<{ id: string; value?: { min?: number } }> }>;
      };
      sort: Record<string, string>;
    };
    expect(payload.query.filters.req_filters?.filters?.lvl).toEqual({ max: 72 });
    expect(payload.query.filters.equipment_filters?.filters?.es).toEqual({ min: 500 });
    expect(payload.query.stats[0]?.filters[0]).toEqual({ id: "explicit.stat_3981240776", value: { min: 40 } });
    expect(payload.sort).toEqual({ es: "desc" });
  });

  it("executes two-step search + fetch, reuses query builder, respects limit, and normalizes PoE2 object & string mods", async () => {
    const calls: Array<{ url: string; method: string; userAgent: string | null; body?: unknown }> = [];

    const mockFetch: typeof fetch = async (input, init) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
      const headers = new Headers(init?.headers);
      calls.push({
        url,
        method: init?.method ?? "GET",
        userAgent: headers.get("user-agent"),
        body: typeof init?.body === "string" ? JSON.parse(init.body) : undefined,
      });

      if (url.includes("/api/trade2/search/poe2/")) {
        return new Response(
          JSON.stringify({
            id: "Q123abc",
            total: 42,
            result: ["id1", "id2", "id3", "id4", "id5", "id6", "id7", "id8", "id9", "id10", "id11", "id12"],
          }),
          {
            status: 200,
            headers: {
              "content-type": "application/json",
              "x-rate-limit-policy": "trade-search-request-limit",
              "x-rate-limit-ip": "5:10:60",
              "x-rate-limit-ip-state": "1:10:0",
            },
          },
        );
      }

      if (url.includes("/api/trade2/fetch/")) {
        return new Response(
          JSON.stringify({
            result: [
              {
                id: "id1",
                listing: {
                  indexed: "2026-12-13T12:00:00Z",
                  price: { type: "~b/o", amount: 5, currency: "divine" },
                  account: { name: "ExileSeller#1234" },
                },
                item: {
                  name: "Doom Stinger",
                  baseType: "Warmonger Bow",
                  ilvl: 82,
                  corrupted: false,
                  sockets: [{ group: 0 }, { group: 1 }],
                  properties: [{ name: "[Quality]", values: [["+20%", 1]], type: 6 }],
                  requirements: [{ name: "Level", values: [["78", 0]], type: 62 }],
                  implicitMods: [{ description: "[Repeat|Repeatable] [Attack|Attacks] fire an arrow", domain: "implicit" }],
                  fracturedMods: ["+140% increased Physical Damage"],
                  explicitMods: [
                    { description: "Adds 20 to 35 [Fire|Fire] Damage", domain: "explicit" },
                    { description: "Adds 15 to 28 [Physical|Physical] Damage", domain: "desecrated", flags: { desecrated: true } },
                    "+26% to [Chaos|Chaos] Resistance",
                  ],
                  desecratedMods: ["12% increased Attack Speed"],
                  extended: { dps: 612.4, pdps: 498.1, edps: 114.3 },
                },
              },
              {
                id: "id2",
                listing: {
                  indexed: "2026-12-13T11:30:00Z",
                  price: { type: "~price", amount: 180, currency: "exalted" },
                  account: { name: "ArmourCraft#9999" },
                },
                item: {
                  name: "",
                  typeLine: "Vile Robe",
                  baseType: "Vile Robe",
                  ilvl: 84,
                  corrupted: true,
                  sockets: [],
                  properties: [
                    { name: "Quality", values: [["+15%", 1]], type: 6 },
                    { name: "Energy Shield", values: [["640", 1]], type: 18 },
                  ],
                  requirements: [{ name: "Level", values: [["70", 0]], type: 62 }],
                  implicitMods: [],
                  fracturedMods: [{ description: "+110 to maximum [EnergyShield|Energy Shield]", domain: "fractured" }],
                  explicitMods: ["+45% to Fire Resistance"],
                },
              },
            ],
          }),
          {
            status: 200,
            headers: {
              "content-type": "application/json",
              "x-rate-limit-policy": "trade-fetch-request-limit",
              "x-rate-limit-ip": "12:4:10",
              "x-rate-limit-ip-state": "1:4:0",
            },
          },
        );
      }

      return new Response("Not Found", { status: 404 });
    };

    const res = await searchTrade2(
      {
        league: "conquerors",
        category: "weapon.bow",
        min_dps: 500,
        max_level_req: 80,
        max_price: "10 div",
        status: "available",
        sort: "dps_desc",
        limit: 25, // should clamp to 10 with warning
        stats: [{ text: "#% increased Attack Speed", min: 15 }],
      },
      { fetchImpl: mockFetch },
    );

    expect(calls).toHaveLength(2);
    expect(calls[0]!.url).toBe("https://www.pathofexile.com/api/trade2/search/poe2/Conquerors%20of%20Wraeclast");
    expect(calls[0]!.method).toBe("POST");
    expect(calls[0]!.userAgent).toMatch(/^exile-mcp\//);

    const sentBody = calls[0]!.body as {
      query: {
        status: { option: string };
        stats: Array<{ filters: Array<{ id: string; value?: { min?: number } }> }>;
        filters: {
          req_filters?: { filters?: { lvl?: { max?: number } } };
          equipment_filters?: { filters?: { dps?: { min?: number } } };
          trade_filters?: { filters?: { price?: { max?: number; option?: string } } };
        };
      };
      sort: Record<string, string>;
    };
    expect(sentBody.query.status.option).toBe("available");
    expect(sentBody.query.stats[0]?.filters[0]).toEqual({ id: "explicit.stat_210067635", value: { min: 15 } });
    expect(sentBody.query.filters.req_filters?.filters?.lvl?.max).toBe(80);
    expect(sentBody.query.filters.equipment_filters?.filters?.dps?.min).toBe(500);
    expect(sentBody.query.filters.trade_filters?.filters?.price).toEqual({ max: 10, option: "divine" });
    expect(sentBody.sort).toEqual({ dps: "desc" });

    // Fetch batch capped at 10 IDs
    expect(calls[1]!.url).toBe(
      "https://www.pathofexile.com/api/trade2/fetch/id1,id2,id3,id4,id5,id6,id7,id8,id9,id10?query=Q123abc",
    );
    expect(calls[1]!.method).toBe("GET");

    expect(res.total).toBe(42);
    expect(res.league).toBe("Conquerors of Wraeclast");
    expect(res.sort).toBe("dps_desc");
    expect(res.trade_url).toBe("https://www.pathofexile.com/trade2/search/poe2/Conquerors%20of%20Wraeclast/Q123abc");
    expect(res.live_url).toBe("https://www.pathofexile.com/trade2/search/poe2/Conquerors%20of%20Wraeclast/Q123abc/live");
    expect(res.resolved_stats).toHaveLength(1);
    expect(res.unresolved_stats).toEqual([]);
    expect(res.warnings.some((w) => /capped at 10/i.test(w))).toBe(true);
    expect(res.provenance).toMatchObject({
      engine: "exile-mcp",
      source: "pathofexile.com/api/trade2",
      league: "Conquerors of Wraeclast",
      cached: false,
    });

    expect(res.items).toHaveLength(2);
    expect(res.items[0]).toMatchObject({
      id: "id1",
      price: { amount: 5, currency: "divine", type: "~b/o", formatted: "5 div" },
      name: "Doom Stinger",
      baseType: "Warmonger Bow",
      ilvl: 82,
      levelReq: 78,
      dps: 612.4,
      pdps: 498.1,
      edps: 114.3,
      clean_q20_pdps: 498.1,
      clean_q20_dps: 612.4,
      es: null,
      evasion: null,
      armour: null,
      sockets: 2,
      freeSockets: 2,
      lockedSockets: 0,
      quality: 20,
      corrupted: false,
      implicits: ["Repeatable Attacks fire an arrow"],
      fracturedMods: ["+140% increased Physical Damage"],
      explicitMods: ["Adds 20 to 35 Fire Damage", "+26% to Chaos Resistance"],
      desecratedMods: ["12% increased Attack Speed", "Adds 15 to 28 Physical Damage"],
      indexed: "2026-12-13T12:00:00Z",
      account: "ExileSeller#1234",
    });
    expect(res.items[0]!.direct_url).toContain("ExileSeller%231234");
    expect(res.items[0]!.direct_url).toContain("Warmonger%20Bow");

    expect(res.items[1]).toMatchObject({
      name: "Vile Robe",
      baseType: "Vile Robe",
      es: 640,
      quality: 15,
      corrupted: true,
      price: { amount: 180, currency: "exalted", type: "~price", formatted: "180 ex" },
      fracturedMods: ["+110 to maximum Energy Shield"],
      explicitMods: ["+45% to Fire Resistance"],
    });
  });

  it("returns empty items immediately without calling /fetch when search yields 0 results", async () => {
    const urls: string[] = [];
    const mockFetch: typeof fetch = async (input) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
      urls.push(url);
      return new Response(JSON.stringify({ id: "EMPTY99", total: 0, result: [] }), { status: 200 });
    };

    const res = await searchTrade2({ base_type: "Gold Ring" }, { fetchImpl: mockFetch });
    expect(urls).toHaveLength(1);
    expect(res.total).toBe(0);
    expect(res.items).toEqual([]);
    expect(res.trade_url).toBe("https://www.pathofexile.com/trade2/search/poe2/Conquerors%20of%20Wraeclast/EMPTY99");
  });

  it("handles HTTP 429 rate limits with bounded Retry-After sleep and fails cleanly if exhausted or over cap", async () => {
    const slept: number[] = [];
    let attempt = 0;

    const retrySucceedFetch: typeof fetch = async (input) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
      if (url.includes("/api/trade2/search/")) {
        attempt++;
        if (attempt === 1) {
          return new Response(JSON.stringify({ error: { code: 3, message: "Rate limit exceeded" } }), {
            status: 429,
            headers: {
              "retry-after": "2",
              "x-rate-limit-policy": "trade-search-request-limit",
              "x-rate-limit-ip": "5:10:60",
              "x-rate-limit-ip-state": "5:10:2",
            },
          });
        }
        return new Response(JSON.stringify({ id: "OK429", total: 1, result: ["x1"] }), { status: 200 });
      }
      return new Response(
        JSON.stringify({
          result: [{ id: "x1", listing: { price: { amount: 10, currency: "exalted" } }, item: { baseType: "Gold Ring" } }],
        }),
        { status: 200 },
      );
    };

    const okRes = await searchTrade2(
      { base_type: "Gold Ring" },
      {
        fetchImpl: retrySucceedFetch,
        sleepImpl: async (ms) => {
          slept.push(ms);
        },
      },
    );
    expect(attempt).toBe(2);
    expect(slept).toEqual([2000]);
    expect(okRes.items).toHaveLength(1);

    // Huge Retry-After (> maxWaitMs) fails immediately without sleeping or hanging
    clearTrade2SearchCache();
    resetTrade2RateLimitState();
    const hugeSlept: number[] = [];
    const huge429Fetch: typeof fetch = async () =>
      new Response(JSON.stringify({ error: { message: "Rate limit" } }), {
        status: 429,
        headers: { "retry-after": "120" },
      });

    await expect(
      searchTrade2(
        { base_type: "Gold Ring" },
        {
          fetchImpl: huge429Fetch,
          maxWaitMs: 10_000,
          sleepImpl: async (ms) => {
            hugeSlept.push(ms);
          },
        },
      ),
    ).rejects.toThrow(/rate limit exceeded.*120s/i);
    expect(hugeSlept).toEqual([]);
  });

  it("retries transient HTTP 502/504 gateway failures and still surfaces a persistent 502", async () => {
    const slept: number[] = [];
    let attempts = 0;
    const transientFetch: typeof fetch = async (input) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
      attempts++;
      if (attempts === 1) {
        return new Response("Bad Gateway", { status: 502 });
      }
      if (url.includes("/api/trade2/search/")) {
        return new Response(JSON.stringify({ id: "OK502", total: 1, result: ["i502"] }), { status: 200 });
      }
      return new Response(
        JSON.stringify({
          result: [
            {
              id: "i502",
              listing: { price: { amount: 5, currency: "exalted" } },
              item: { baseType: "Gold Ring" },
            },
          ],
        }),
        { status: 200 },
      );
    };

    const res = await searchTrade2(
      { base_type: "Gold Ring" },
      {
        fetchImpl: transientFetch,
        sleepImpl: async (ms) => {
          slept.push(ms);
        },
      },
    );
    expect(attempts).toBe(3); // 502 + search + fetch
    expect(slept).toHaveLength(1);
    expect(slept[0]!).toBeGreaterThanOrEqual(1000);
    expect(slept[0]!).toBeLessThanOrEqual(2000);
    expect(res.items).toHaveLength(1);

    clearTrade2SearchCache();
    resetTrade2RateLimitState();
    const persistentSlept: number[] = [];
    const persistentFetch: typeof fetch = async () => new Response("Bad Gateway", { status: 502 });
    await expect(
      searchTrade2(
        { base_type: "Gold Ring" },
        {
          fetchImpl: persistentFetch,
          maxRetries: 1,
          sleepImpl: async (ms) => {
            persistentSlept.push(ms);
          },
        },
      ),
    ).rejects.toThrow(/upstream gateway error \(HTTP 502 after 2 attempts/);
    expect(persistentSlept).toHaveLength(1);
    expect(persistentSlept[0]!).toBeGreaterThanOrEqual(1000);
    expect(persistentSlept[0]!).toBeLessThanOrEqual(2000);
  });

  it("paces politely when X-Rate-Limit-Ip-State reaches bucket ceiling and uses 60s TTL cache", async () => {
    let fetchCount = 0;
    let fakeNow = 1_700_000_000_000;
    const slept: number[] = [];

    const mockFetch: typeof fetch = async (input) => {
      fetchCount++;
      const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
      if (url.includes("/api/trade2/search/")) {
        return new Response(JSON.stringify({ id: `S${fetchCount}`, total: 0, result: [] }), {
          status: 200,
          headers: {
            "x-rate-limit-policy": "trade-search-request-limit",
            "x-rate-limit-ip": "5:10:60",
            "x-rate-limit-ip-state": "5:10:0", // at ceiling
          },
        });
      }
      return new Response(JSON.stringify({ result: [] }), { status: 200 });
    };

    const first = await searchTrade2(
      { base_type: "Sapphire Ring" },
      {
        fetchImpl: mockFetch,
        nowImpl: () => fakeNow,
        sleepImpl: async (ms) => {
          slept.push(ms);
          fakeNow += ms;
        },
      },
    );
    expect(fetchCount).toBe(1);
    expect(first.provenance.cached).toBe(false);

    // Same query within 60s hits cache (0 extra fetch, 0 sleep)
    fakeNow += 1_000;
    const cached = await searchTrade2(
      { base_type: "Sapphire Ring" },
      {
        fetchImpl: mockFetch,
        nowImpl: () => fakeNow,
        sleepImpl: async (ms) => {
          slept.push(ms);
          fakeNow += ms;
        },
      },
    );
    expect(fetchCount).toBe(1);
    expect(cached.provenance.cached).toBe(true);

    // Different query immediately after ceiling sees polite wait from X-Rate-Limit-Ip-State
    // (1 local + 4 external hits in 10s window, effective ceiling 4 -> 2 external hits unlock by +5s -> 4s wait at +1s)
    const secondQuery = await searchTrade2(
      { base_type: "Ruby Ring" },
      {
        fetchImpl: mockFetch,
        nowImpl: () => fakeNow,
        sleepImpl: async (ms) => {
          slept.push(ms);
          fakeNow += ms;
        },
      },
    );
    expect(fetchCount).toBe(2);
    expect(slept).toEqual([4000]);
    expect(secondQuery.provenance.cached).toBe(false);

    // After >60s cache expires and refetches
    fakeNow += 65_000;
    await searchTrade2(
      { base_type: "Sapphire Ring" },
      {
        fetchImpl: mockFetch,
        nowImpl: () => fakeNow,
        sleepImpl: async (ms) => {
          slept.push(ms);
          fakeNow += ms;
        },
      },
    );
    expect(fetchCount).toBe(3);
  });

  it("handles malformed or string-only mod arrays safely in normalizeTrade2Item", () => {
    const normalized = normalizeTrade2Item({
      id: "abc",
      listing: {},
      item: {
        name: "Test",
        baseType: "Ruby Ring",
        implicitMods: ["+25% to Fire Resistance"],
        fracturedMods: ["+85 to maximum Life"],
        explicitMods: ["+40% to Cold Resistance"],
        desecratedMods: ["+18% to Chaos Resistance"],
      },
    });
    expect(normalized).toMatchObject({
      id: "abc",
      price: null,
      implicits: ["+25% to Fire Resistance"],
      fracturedMods: ["+85 to maximum Life"],
      explicitMods: ["+40% to Cold Resistance"],
      desecratedMods: ["+18% to Chaos Resistance"],
      sockets: 0,
      quality: 0,
      corrupted: false,
    });
  });

  it("executes poe2_trade_search through the MCP JSON-RPC handler with provenance", async () => {
    vi.stubGlobal("fetch", (async (input: RequestInfo | URL) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
      if (url.includes("/api/trade2/search/")) {
        return new Response(JSON.stringify({ id: "MCP1", total: 1, result: ["itemA"] }), { status: 200 });
      }
      return new Response(
        JSON.stringify({
          result: [
            {
              id: "itemA",
              listing: { indexed: "2026-12-13T10:00:00Z", price: { amount: 2, currency: "divine" }, account: { name: "Mcp#1" } },
              item: {
                name: "Soul Band",
                baseType: "Breach Ring",
                ilvl: 82,
                explicitMods: ["+88 to maximum Life"],
              },
            },
          ],
        }),
        { status: 200 },
      );
    }) as typeof fetch);

    const handle = createExileMcpMcpHandler();
    const res = await handle({
      jsonrpc: "2.0",
      id: 77,
      method: "tools/call",
      params: {
        name: "poe2_trade_search",
        arguments: {
          base_type: "Breach Ring",
          min_ilvl: 82,
          sort: "price_asc",
          limit: 5,
        },
      },
    });

    expect(res?.error).toBeUndefined();
    const sc = (res?.result as { structuredContent: Record<string, unknown> }).structuredContent;
    expect(sc.total).toBe(1);
    expect(sc.trade_url).toBe("https://www.pathofexile.com/trade2/search/poe2/Conquerors%20of%20Wraeclast/MCP1");
    expect((sc.items as Array<{ baseType: string }>)[0]?.baseType).toBe("Breach Ring");
    expect(sc.provenance).toMatchObject({
      engine: "exile-mcp",
      version: EXILE_MCP_VERSION,
      patch: "1.0.1",
      verifiedByRulesEngine: false,
      confidence: "live_market",
    });

    // Ensure tool description passes player-natural glossary check
    const list = await handle({ jsonrpc: "2.0", id: 78, method: "tools/list" });
    const tool = (list?.result as { tools: Array<{ name: string; description: string }> }).tools.find(
      (t) => t.name === "poe2_trade_search",
    );
    expect(tool).toBeDefined();
    expect(checkPoe2Copy(tool!.description)).toEqual({ ok: true, issues: [] });
  });

  it("handles unauthenticated weighted_stats via count>=1 fallback, local scoring/re-ranking, and full_weighted_trade_url", async () => {
    const sentBodies: Array<{ query: { stats: Array<{ type: string; filters: unknown[] }> }; sort: Record<string, string> }> = [];

    const mockFetch: typeof fetch = async (input, init) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
      if (url.includes("/api/trade2/search/")) {
        sentBodies.push(JSON.parse(String(init?.body)));
        return new Response(JSON.stringify({ id: "W999", total: 2, result: ["lowItem", "highItem"] }), { status: 200 });
      }
      return new Response(
        JSON.stringify({
          result: [
            {
              id: "lowItem",
              listing: { price: { amount: 1, currency: "divine" }, account: { name: "SellerLow#1" } },
              item: {
                name: "Weak Ring",
                baseType: "Gold Ring",
                ilvl: 80,
                explicitMods: ["+50 to maximum Life", "+20% to Fire Resistance"],
              },
            },
            {
              id: "highItem",
              listing: { price: { amount: 2, currency: "divine" }, account: { name: "SellerHigh#2" } },
              item: {
                name: "Strong Ring",
                baseType: "Gold Ring",
                ilvl: 84,
                explicitMods: ["+110 to maximum Life", "+44% to Fire Resistance", "+25% to Chaos Resistance"],
              },
            },
          ],
        }),
        { status: 200 },
      );
    };

    const res = await searchTrade2(
      {
        category: "accessory.ring",
        weighted_stats: [
          { text: "+# to maximum Life", weight: 0.7 },
          { text: "+#% to Fire Resistance", weight: 1.0 },
          { text: "+#% to Chaos Resistance", weight: 2.0 },
        ],
        sort: "weight_desc",
      },
      { fetchImpl: mockFetch },
    );

    expect(sentBodies).toHaveLength(1);
    // Must NEVER POST type: "weight" without auth
    expect(sentBodies[0]!.query.stats.some((g) => g.type === "weight" || g.type === "weight2")).toBe(false);
    expect(sentBodies[0]!.query.stats.some((g) => g.type === "count")).toBe(true);
    expect(sentBodies[0]!.sort).toEqual({ price: "asc" });

    // Items re-ranked by local weighted_score descending
    expect(res.items[0]!.id).toBe("highItem");
    expect(res.items[0]!.weighted_score).toBeGreaterThan(res.items[1]!.weighted_score!);
    expect(res.items[0]!.score_per_exalted).toBeGreaterThan(0);
    expect(res.full_weighted_trade_url).toContain("statgroup.0");
    expect(res.trade_url).toBe(res.full_weighted_trade_url);
    expect(res.live_url).toBeNull();
    expect(res.warnings.some((w) => /live_url omitted/i.test(w))).toBe(true);
    expect(res.warnings.some((w) => /Query is too complex/i.test(w))).toBe(true);
  });

  it("captures ward, spirit, runeMods, sanctified, desecrated, and mirrored in normalizeTrade2Item and detects complexity errors", () => {
    const item = normalizeTrade2Item({
      id: "ext1",
      listing: { price: { amount: 40, currency: "exalted" } },
      item: {
        name: "Runic Ward Chest",
        baseType: "Vile Robe",
        ilvl: 82,
        sanctified: true,
        desecrated: true,
        mirrored: true,
        runeMods: ["+12% to Fire Resistance"],
        extended: { ward: 320, spirit: 52, es: 410 },
        explicitMods: ["+40% to Cold Resistance"],
      },
    });
    expect(item).toMatchObject({
      ward: 320,
      spirit: 52,
      sanctified: true,
      desecrated: true,
      mirrored: true,
      runeMods: ["+12% to Fire Resistance"],
    });
    expect(isTrade2ComplexityError(new Error("HTTP 400: Query is too complex."))).toBe(true);
    expect(isTrade2ComplexityError(new Error("HTTP 429: Rate limit"))).toBe(false);
  });

  it("preserves apiTradeUrl for non-fallback non-default sorts while keeping live_url as /{queryId}/live", async () => {
    for (const sortOpt of ["es_desc", "pdps_desc"] as const) {
      clearTrade2SearchCache();
      resetTrade2RateLimitState();
      const mockFetch: typeof fetch = async (input) => {
        const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
        if (url.includes("/api/trade2/search/")) {
          return new Response(JSON.stringify({ id: `Q_${sortOpt}`, total: 0, result: [] }), { status: 200 });
        }
        return new Response(JSON.stringify({ result: [] }), { status: 200 });
      };
      const res = await searchTrade2({ category: "armour.helmet", sort: sortOpt }, { fetchImpl: mockFetch });
      expect(res.trade_url).toBe(`https://www.pathofexile.com/trade2/search/poe2/Conquerors%20of%20Wraeclast/Q_${sortOpt}`);
      expect(res.live_url).toBe(`https://www.pathofexile.com/trade2/search/poe2/Conquerors%20of%20Wraeclast/Q_${sortOpt}/live`);
    }
  });

  it("coalesces identical concurrent searches so Trade2 API is called only once", async () => {
    let searchCalls = 0;
    let fetchCalls = 0;
    const mockFetch: typeof fetch = async (input) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
      await new Promise((r) => setTimeout(r, 15));
      if (url.includes("/api/trade2/search/")) {
        searchCalls++;
        return new Response(JSON.stringify({ id: "QCOALESCE", total: 1, result: ["i1"] }), { status: 200 });
      }
      if (url.includes("/api/trade2/fetch/")) {
        fetchCalls++;
        return new Response(
          JSON.stringify({
            result: [
              {
                id: "i1",
                listing: { price: { amount: 2, currency: "divine" }, account: { name: "Coalesce#1" } },
                item: {
                  name: "Headhunter",
                  baseType: "Heavy Belt",
                  frameType: 3,
                  ilvl: 82,
                  explicitMods: ["+50 to Strength", "+45 to Dexterity"],
                  fracturedMods: ["+35% to Fire Resistance"],
                },
              },
            ],
          }),
          { status: 200 },
        );
      }
      return new Response("Not Found", { status: 404 });
    };

    const [a, b] = await Promise.all([
      searchTrade2({ unique_name: "Headhunter", status: "online" }, { fetchImpl: mockFetch }),
      searchTrade2({ unique_name: "Headhunter", status: "online" }, { fetchImpl: mockFetch }),
    ]);

    expect(searchCalls).toBe(1);
    expect(fetchCalls).toBe(1);
    expect(a.items).toHaveLength(1);
    expect(b.items).toHaveLength(1);
    expect(b.provenance.cached).toBe(true);
    const directQ = JSON.parse(decodeURIComponent(a.items[0]!.direct_url!.split("?q=")[1]!)) as {
      query: Record<string, any>;
    };
    expect(directQ.query.name).toBe("Headhunter");
    expect(directQ.query.type).toBe("Heavy Belt");
    expect(directQ.query.status).toEqual({ option: "online" });
    expect(directQ.query.stats[0].filters.some((f: { id: string }) => f.id.startsWith("fractured."))).toBe(true);
  });

  it("extracts enchantMods (string & object) and dynamically caches /api/trade2/data/stats for Allocates <Notable>", async () => {
    const strItem = normalizeTrade2Item({
      id: "enc1",
      listing: { price: { amount: 2, currency: "divine" } },
      item: {
        name: "Doom Collar",
        baseType: "Distorted Amulet",
        ilvl: 82,
        enchantMods: ["Allocates Sundering"],
        explicitMods: ["+85 to maximum Life"],
      },
    });
    expect(strItem?.enchantMods).toEqual(["Allocates Sundering"]);

    const objItem = normalizeTrade2Item({
      id: "enc2",
      listing: { price: { amount: 3, currency: "divine" } },
      item: {
        name: "Storm Collar",
        baseType: "Distorted Amulet",
        ilvl: 84,
        enchantMods: [
          {
            description: "Allocates [criticals51_|Sundering]",
            domain: "enchant",
            hash: "stat.enchant.stat_2954116742|2511",
          },
        ],
        explicitMods: [],
      },
    });
    expect(objItem?.enchantMods).toEqual(["Allocates Sundering"]);

    let statsFetches = 0;
    const sentQueries: Array<{ query: { stats: Array<{ filters: Array<{ id: string }> }> } }> = [];
    const mockFetch: typeof fetch = async (input, init) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
      if (url.includes("/api/trade2/data/stats")) {
        statsFetches++;
        return new Response(
          JSON.stringify({
            result: [
              {
                id: "enchant",
                entries: [
                  {
                    id: "enchant.stat_2954116742",
                    text: "Allocates #",
                    option: { options: [{ id: 2511, text: "Sundering" }] },
                  },
                ],
              },
            ],
          }),
          { status: 200 },
        );
      }
      if (url.includes("/api/trade2/search/")) {
        sentQueries.push(JSON.parse(String(init?.body)));
        return new Response(JSON.stringify({ id: "DIST1", total: 1, result: ["enc1"] }), { status: 200 });
      }
      return new Response(
        JSON.stringify({
          result: [
            {
              id: "enc1",
              listing: { price: { amount: 2, currency: "divine" }, account: { name: "Seller#1" } },
              item: {
                name: "Doom Collar",
                baseType: "Distorted Amulet",
                ilvl: 82,
                enchantMods: ["Allocates Sundering"],
                explicitMods: [],
              },
            },
          ],
        }),
        { status: 200 },
      );
    };

    // Real catalogued Allocates <Notable> resolves offline from data/trade2-stats-1.0.json.gz with 0 /data/stats fetches.
    const offlineAlloc = await searchTrade2(
      { base_type: "Distorted Amulet", stats: ["Allocates Sundering"] },
      { fetchImpl: mockFetch, bypassCache: true },
    );
    expect(statsFetches).toBe(0);
    expect(offlineAlloc.unresolved_stats).toEqual([]);
    expect(offlineAlloc.resolved_stats[0]?.id).toBe("enchant.stat_2954116742|2511");

    // Uncatalogued notable exercises live /api/trade2/data/stats fetch and caching (statsFetches === 1).
    let dynamicStatsFetches = 0;
    const dynamicSentQueries: Array<{ query: { stats: Array<{ filters: Array<{ id: string }> }> } }> = [];
    const dynamicMockFetch: typeof fetch = async (input, init) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
      if (url.includes("/api/trade2/data/stats")) {
        dynamicStatsFetches++;
        return new Response(
          JSON.stringify({
            result: [
              {
                id: "enchant",
                entries: [
                  {
                    id: "enchant.stat_2954116742",
                    text: "Allocates #",
                    option: { options: [{ id: 999991, text: "Astral Testward" }] },
                  },
                ],
              },
            ],
          }),
          { status: 200 },
        );
      }
      if (url.includes("/api/trade2/search/")) {
        dynamicSentQueries.push(JSON.parse(String(init?.body)));
        return new Response(JSON.stringify({ id: "DIST2", total: 1, result: ["enc2"] }), { status: 200 });
      }
      return new Response(
        JSON.stringify({
          result: [
            {
              id: "enc2",
              listing: { price: { amount: 2, currency: "divine" }, account: { name: "Seller#2" } },
              item: {
                name: "Star Collar",
                baseType: "Distorted Amulet",
                ilvl: 82,
                enchantMods: ["Allocates Astral Testward"],
                explicitMods: [],
              },
            },
          ],
        }),
        { status: 200 },
      );
    };

    const first = await searchTrade2(
      { base_type: "Distorted Amulet", stats: ["Allocates Astral Testward"] },
      { fetchImpl: dynamicMockFetch, bypassCache: true },
    );
    const second = await searchTrade2(
      { base_type: "Distorted Amulet", stats: ["Allocates Astral Testward"] },
      { fetchImpl: dynamicMockFetch, bypassCache: true },
    );

    expect(dynamicStatsFetches).toBe(1);
    expect(first.unresolved_stats).toEqual([]);
    expect(first.resolved_stats[0]?.id).toBe("enchant.stat_2954116742|999991");
    expect(dynamicSentQueries[0]!.query.stats[0]!.filters[0]!.id).toBe("enchant.stat_2954116742|999991");
    expect(second.resolved_stats[0]?.id).toBe("enchant.stat_2954116742|999991");
    void sentQueries;
  });

  it("dynamically registers all non-Allocates stats from /api/trade2/data/stats (e.g. Heart of the Well Desecrated mods)", async () => {
    clearTrade2StatsCache();
    let statsFetches = 0;
    const sentQueries: Array<{ query: { stats: Array<{ filters: Array<{ id: string; value?: { min?: number } }> }> } }> = [];

    const mockFetch: typeof fetch = async (input, init) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
      if (url.includes("/api/trade2/data/stats")) {
        statsFetches++;
        return new Response(
          JSON.stringify({
            result: [
              {
                id: "desecrated",
                label: "Desecrated",
                entries: [
                  {
                    id: "desecrated.stat_999000111",
                    text: "#% chance for Starlight Damage with Hits to be Lucky",
                  },
                  {
                    id: "desecrated.stat_999000222",
                    text: "Gain # Astral Surge when Hit by an Enemy",
                  },
                ],
              },
              {
                id: "explicit",
                label: "Explicit",
                entries: [
                  {
                    id: "explicit.stat_999000222",
                    text: "Gain # Astral Surge when Hit by an Enemy",
                  },
                ],
              },
            ],
          }),
          { status: 200 },
        );
      }
      if (url.includes("/api/trade2/search/")) {
        sentQueries.push(JSON.parse(String(init?.body)));
        return new Response(JSON.stringify({ id: "HOTW1", total: 0, result: [] }), { status: 200 });
      }
      return new Response(JSON.stringify({ result: [] }), { status: 200 });
    };

    const res = await searchTrade2(
      {
        unique_name: "Heart of the Well",
        stats: [
          { text: "#% chance for Starlight Damage with Hits to be Lucky", min: 15, desecrated: true },
          { text: "Gain # Astral Surge when Hit by an Enemy", min: 2, desecrated: true },
        ],
      },
      { fetchImpl: mockFetch, bypassCache: true, zeroResultRecovery: false },
    );

    expect(statsFetches).toBe(1);
    expect(res.unresolved_stats).toEqual([]);
    expect(res.resolved_stats.map((s) => s.id)).toEqual([
      "desecrated.stat_999000111",
      "desecrated.stat_999000222",
    ]);
    expect(sentQueries[0]!.query.stats[0]!.filters).toEqual([
      { id: "desecrated.stat_999000111", value: { min: 15 } },
      { id: "desecrated.stat_999000222", value: { min: 2 } },
    ]);

    // Second search reuses the cached dynamic stats without refetching /data/stats
    const res2 = await searchTrade2(
      {
        unique_name: "Heart of the Well",
        stats: [{ text: "Gain # Astral Surge when Hit by an Enemy", min: 1 }],
      },
      { fetchImpl: mockFetch, bypassCache: true, zeroResultRecovery: false },
    );
    expect(statsFetches).toBe(1);
    expect(res2.resolved_stats[0]?.id).toBe("explicit.stat_999000222");
    clearTrade2StatsCache();
  });

  it("rejects raw stat IDs missing from the live /data/stats list instead of silently loosening the search", async () => {
    clearTrade2StatsCache();
    let searches = 0;
    const mockFetch: typeof fetch = async (input) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
      if (url.includes("/api/trade2/data/stats")) {
        return new Response(
          JSON.stringify({
            result: [{ id: "explicit", entries: [{ id: "explicit.stat_681332047", text: "#% increased Attack Speed" }] }],
          }),
          { status: 200 },
        );
      }
      searches++;
      return new Response(JSON.stringify({ id: "X", total: 0, result: [] }), { status: 200 });
    };
    await expect(
      searchTrade2(
        { base_type: "Ruby", stats: ["explicit.stat_3293699237", "explicit.stat_681332047"] },
        { fetchImpl: mockFetch, bypassCache: true, noCache: true },
      ),
    ).rejects.toThrow(/"explicit\.stat_3293699237".*not in the live Trade2 stats list/);
    expect(searches).toBe(0);

    // Known raw IDs still resolve, with their real text.
    const ok = await searchTrade2(
      { base_type: "Ruby", stats: ["explicit.stat_681332047"] },
      { fetchImpl: mockFetch, bypassCache: true, noCache: true },
    );
    expect(ok.resolved_stats[0]).toMatchObject({ id: "explicit.stat_681332047", text: "#% increased Attack Speed" });
    clearTrade2StatsCache();
  });

  it("caches /api/trade2/data/stats on disk for 24h across clearTrade2StatsCache() restarts and skips HTTP fetch on hit", async () => {
    const tempDir = mkdtempSync(join(tmpdir(), "exile-mcp-data-stats-"));
    try {
      let now = 1_700_000_000_000;
      let statsFetches = 0;

      const mockFetch: typeof fetch = async (input) => {
        const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
        if (url.includes("/api/trade2/data/stats")) {
          statsFetches++;
          return new Response(
            JSON.stringify({
              result: [
                {
                  id: "enchant",
                  entries: [
                    {
                      id: "enchant.stat_2954116742",
                      text: "Allocates #",
                      option: { options: [{ id: 4242, text: "Disk Cached Notable" }] },
                    },
                  ],
                },
                {
                  id: "explicit",
                  entries: [
                    {
                      id: "explicit.stat_888111222",
                      text: "+# to Disk Cached Stat",
                    },
                  ],
                },
              ],
            }),
            { status: 200 },
          );
        }
        return new Response(JSON.stringify({ id: "DISK1", total: 0, result: [] }), { status: 200 });
      };

      await ensureTrade2StatsLoaded({
        cacheDir: tempDir,
        fetchImpl: mockFetch,
        nowImpl: () => now,
      });
      expect(statsFetches).toBe(1);

      const beforeClear = buildTrade2SearchUrl({
        stats: ["Allocates Disk Cached Notable", "+10 to Disk Cached Stat"],
      });
      expect(beforeClear.unresolved_stats ?? []).toEqual([]);
      expect(beforeClear.resolved_stats?.map((s) => s.id)).toEqual([
        "enchant.stat_2954116742|4242",
        "explicit.stat_888111222",
      ]);

      // Simulate cold MCP restart: clear in-memory stats cache and registries
      clearTrade2StatsCache();
      const cleared = buildTrade2SearchUrl({
        stats: ["Allocates Disk Cached Notable", "+10 to Disk Cached Stat"],
      });
      expect(cleared.unresolved_stats).toEqual([
        "Allocates Disk Cached Notable",
        "+10 to Disk Cached Stat",
      ]);

      // Within 24h TTL, reloading with cacheDir hits disk cache and skips HTTP fetch
      now += 60 * 60 * 1000;
      const resAfterRestart = await searchTrade2(
        {
          base_type: "Distorted Amulet",
          stats: ["Allocates Disk Cached Notable", "+10 to Disk Cached Stat"],
        },
        {
          cacheDir: tempDir,
          fetchImpl: mockFetch,
          nowImpl: () => now,
          bypassCache: true,
        },
      );
      expect(statsFetches).toBe(1);
      expect(resAfterRestart.unresolved_stats).toEqual([]);
      expect(resAfterRestart.resolved_stats.map((s) => s.id)).toEqual([
        "enchant.stat_2954116742|4242",
        "explicit.stat_888111222",
      ]);

      // noCache: true ignores the disk cache and forces an HTTP fetch
      await ensureTrade2StatsLoaded({
        cacheDir: tempDir,
        fetchImpl: mockFetch,
        nowImpl: () => now,
        noCache: true,
      });
      expect(statsFetches).toBe(2);

      // Advancing past 24h TTL + cold restart expires the disk entry and refetches
      clearTrade2StatsCache();
      now += TRADE2_STATS_TTL_MS + 1;
      await ensureTrade2StatsLoaded({
        cacheDir: tempDir,
        fetchImpl: mockFetch,
        nowImpl: () => now,
      });
      expect(statsFetches).toBe(3);
    } finally {
      rmSync(tempDir, { recursive: true, force: true });
    }
  });

  it("samples near max_price ceiling (price:desc + stratified 10-ID fetch) for unauth weighted_stats + max_price", async () => {
    const sentBodies: Array<{ sort: Record<string, string> }> = [];
    const fetchedUrls: string[] = [];
    const allIds = Array.from({ length: 20 }, (_, i) => `id${i + 1}`);

    const mockFetch: typeof fetch = async (input, init) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
      if (url.includes("/api/trade2/search/")) {
        sentBodies.push(JSON.parse(String(init?.body)));
        return new Response(JSON.stringify({ id: "BUDGET1", total: 20, result: allIds }), { status: 200 });
      }
      fetchedUrls.push(url);
      const idsPart = url.split("/fetch/")[1]!.split("?")[0]!.split(",");
      return new Response(
        JSON.stringify({
          result: idsPart.map((id, idx) => ({
            id,
            listing: { price: { amount: 5 - idx * 0.2, currency: "divine" } },
            item: {
              name: `Ring ${id}`,
              baseType: "Gold Ring",
              ilvl: 82,
              explicitMods: idx === 7 ? ["+120 to maximum Life", "+45% to Chaos Resistance"] : ["+40 to maximum Life"],
            },
          })),
        }),
        { status: 200 },
      );
    };

    const res = await searchTrade2(
      {
        category: "accessory.ring",
        weighted_stats: [
          { text: "+# to maximum Life", weight: 1.0 },
          { text: "+#% to Chaos Resistance", weight: 3.0 },
        ],
        max_price: "5 div",
        sort: "weight_desc",
        limit: 5,
      },
      { fetchImpl: mockFetch },
    );

    expect(sentBodies[0]!.sort).toEqual({ price: "desc" });
    expect(fetchedUrls).toHaveLength(1);
    const fetchedIds = fetchedUrls[0]!.split("/fetch/")[1]!.split("?")[0]!.split(",");
    expect(fetchedIds).toHaveLength(10);
    // First 6 near max_price ceiling + 4 stratified across the tail
    expect(fetchedIds.slice(0, 6)).toEqual(["id1", "id2", "id3", "id4", "id5", "id6"]);
    expect(res.items).toHaveLength(5);
    expect(res.items[0]!.weighted_score).toBeGreaterThan(res.items[1]!.weighted_score!);
  });

  it("computes q20_pdps / q20_dps on uncorrupted <20% quality weapons and ranks steals under dps_desc", async () => {
    const q0 = normalizeTrade2Item({
      id: "q0",
      listing: { price: { amount: 1, currency: "divine" } },
      item: {
        name: "Zero Q Bow",
        baseType: "Warmonger Bow",
        ilvl: 82,
        corrupted: false,
        properties: [{ name: "Quality", type: 6, values: [["+0%", 0]] }],
        extended: { pdps: 500, edps: 100, dps: 600 },
      },
    });
    expect(q0?.q20_pdps).toBe(600);
    expect(q0?.q20_dps).toBe(700);

    const q10 = normalizeTrade2Item({
      id: "q10",
      listing: { price: { amount: 1, currency: "divine" } },
      item: {
        name: "Ten Q Bow",
        baseType: "Warmonger Bow",
        ilvl: 82,
        properties: [{ name: "Quality", type: 6, values: [["+10%", 0]] }],
        extended: { pdps: 550, edps: 50, dps: 600 },
      },
    });
    expect(q10?.q20_pdps).toBe(600);
    expect(q10?.q20_dps).toBe(650);

    const q20 = normalizeTrade2Item({
      id: "q20",
      listing: { price: { amount: 2, currency: "divine" } },
      item: {
        name: "Full Q Bow",
        baseType: "Warmonger Bow",
        properties: [{ name: "Quality", type: 6, values: [["+20%", 0]] }],
        extended: { pdps: 550, edps: 100, dps: 650 },
      },
    });
    expect(q20?.q20_pdps).toBeUndefined();
    expect(q20?.q20_dps).toBeUndefined();

    const corruptedLowQ = normalizeTrade2Item({
      id: "corr",
      listing: { price: { amount: 1, currency: "divine" } },
      item: {
        name: "Corrupted Bow",
        baseType: "Warmonger Bow",
        corrupted: true,
        extended: { pdps: 500, dps: 500 },
      },
    });
    expect(corruptedLowQ?.q20_pdps).toBeUndefined();

    const mockFetch: typeof fetch = async (input) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
      if (url.includes("/api/trade2/search/")) {
        return new Response(JSON.stringify({ id: "Q20SORT", total: 2, result: ["q20", "q0"] }), { status: 200 });
      }
      return new Response(
        JSON.stringify({
          result: [
            {
              id: "q20",
              listing: { price: { amount: 3, currency: "divine" } },
              item: {
                name: "Full Q Bow",
                baseType: "Warmonger Bow",
                properties: [{ name: "Quality", type: 6, values: [["+20%", 0]] }],
                extended: { pdps: 550, edps: 100, dps: 650 },
              },
            },
            {
              id: "q0",
              listing: { price: { amount: 1, currency: "divine" } },
              item: {
                name: "Zero Q Steal",
                baseType: "Warmonger Bow",
                properties: [{ name: "Quality", type: 6, values: [["+0%", 0]] }],
                extended: { pdps: 500, edps: 100, dps: 600 },
              },
            },
          ],
        }),
        { status: 200 },
      );
    };

    const res = await searchTrade2({ category: "weapon.bow", sort: "dps_desc" }, { fetchImpl: mockFetch });
    expect(res.items[0]!.id).toBe("q0");
    expect(res.warnings.some((w) => /Low-quality weapon steal.*700 effective DPS/i.test(w))).toBe(true);
  });

  it("strips Iron Runes into clean_q20_pdps/clean_q20_dps, parses socketedItems/lockedSockets, and applies Trade2 1.0 filters", async () => {
    const built = buildTrade2SearchUrl({
      category: "weapon.bow",
      exclude_locked_sockets: true,
      exclude_base_types: ["Crude Bow"],
      max_price: "1 Sovereign Iron Forgemark",
    });
    const decoded = JSON.parse(decodeURIComponent(built.url.split("?q=")[1]!)) as {
      query: {
        stats: Array<{ type: string; filters: Array<{ id: string }> }>;
        filters: { trade_filters?: { filters?: { price?: { option?: string } } } };
      };
    };
    const notGroup = decoded.query.stats.find((s) => s.type === "not");
    expect(notGroup?.filters.map((f) => f.id)).toEqual(
      expect.arrayContaining(["rune.stat_1963398329", "rune.stat_718638445"]),
    );
    expect(decoded.query.filters.trade_filters?.filters?.price?.option).toBe("sovereign-iron-forgemark");

    const normalizedIron = normalizeTrade2Item({
      id: "ironbow",
      listing: { price: { amount: 4, currency: "divine" } },
      item: {
        name: "Iron Inflated Bow",
        baseType: "Warmonger Bow",
        properties: [
          { name: "[Quality]", type: 6, values: [["+0%", 0]] },
          { name: "Attacks per Second", type: 13, values: [["1.50", 0]] },
          { name: "Elemental Damage", type: 10, values: [["40-60", 5], ["20-40", 6]] },
        ],
        sockets: [{ group: 0 }, { group: 0 }],
        socketedItems: [{ typeLine: "Serle's Triumph" }, { typeLine: "Perfect Iron Rune" }],
        runeMods: ["20% increased Physical Damage", "+1 Suffix Modifier allowed"],
        fracturedMods: ["100% increased Physical Damage"],
        craftedMods: ["+30% to Fire Resistance", "+25% to Cold Resistance"],
        extended: { pdps: 440, edps: 120, dps: 560, aps: 1.5 },
      },
    });
    expect(normalizedIron?.aps).toBe(1.5);
    expect(normalizedIron?.cold_dps).toBe(75);
    expect(normalizedIron?.lightning_dps).toBe(45);
    expect(normalizedIron?.lockedSockets).toBe(1);
    expect(normalizedIron?.freeSockets).toBe(1);
    expect(normalizedIron?.lockedRuneNames).toEqual(
      expect.arrayContaining(["Serle's Triumph", "Astrid's Creativity (2 crafted mods)"]),
    );
    // 100% local + 20% iron rune => factor 2.0 / 2.2 = 0.90909 -> stripped pDPS 400 -> Q20 480
    expect(normalizedIron?.clean_q20_pdps).toBe(480);
    expect(normalizedIron?.clean_q20_dps).toBe(600);

    const mockFetch: typeof fetch = async (input) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
      if (url.includes("/api/trade2/search/")) {
        return new Response(JSON.stringify({ id: "EXCL1", total: 2, result: ["keep1", "drop1"] }), { status: 200 });
      }
      return new Response(
        JSON.stringify({
          result: [
            {
              id: "drop1",
              listing: { price: { amount: 1, currency: "divine" } },
              item: { baseType: "Crude Bow", extended: { pdps: 300, dps: 300 } },
            },
            {
              id: "keep1",
              listing: { price: { amount: 2, currency: "divine" } },
              item: { baseType: "Warmonger Bow", extended: { pdps: 500, dps: 500 } },
            },
          ],
        }),
        { status: 200 },
      );
    };

    const excluded = await searchTrade2(
      { category: "weapon.bow", exclude_base_types: ["Crude Bow"] },
      { fetchImpl: mockFetch },
    );
    expect(excluded.items.map((i) => i.baseType)).toEqual(["Warmonger Bow"]);
  });

  it("parses multi-tier Ip and Account rate-limit headers and isolates search vs fetch policies", async () => {
    const now = 1_700_000_000_000;
    const headers = new Headers({
      "x-rate-limit-policy": "trade-search-request-limit",
      "x-rate-limit-rules": "Ip,Account",
      "x-rate-limit-ip": "5:10:60,15:60:120,30:300:1800",
      "x-rate-limit-ip-state": "3:10:0,10:60:0,12:300:0",
      "x-rate-limit-account": "8:10:60",
      "x-rate-limit-account-state": "4:10:0",
    });

    const parsed = parseRateLimitHeaders(headers, now);
    expect(parsed.policy).toBe("trade-search-request-limit");
    expect(parsed.rules).toEqual(["Ip", "Account"]);
    expect(parsed.buckets).toEqual([
      { rule: "Ip", max: 5, windowSec: 10, penaltySec: 60, current: 3, activePenaltySec: 0 },
      { rule: "Ip", max: 15, windowSec: 60, penaltySec: 120, current: 10, activePenaltySec: 0 },
      { rule: "Ip", max: 30, windowSec: 300, penaltySec: 1800, current: 12, activePenaltySec: 0 },
      { rule: "Account", max: 8, windowSec: 10, penaltySec: 60, current: 4, activePenaltySec: 0 },
    ]);
    expect(parsed.blockedUntilMs).toBe(0);

    // Search policy hits active Account penalty, while fetch policy remains unblocked (0 wait)
    let fakeNow = now;
    const searchSlept: number[] = [];
    const fetchSlept: number[] = [];
    const mockFetch: typeof fetch = async (input) => {
      const url = String(input);
      if (url.includes("/api/trade2/search/")) {
        return new Response(JSON.stringify({ id: "QPOL", total: 0, result: [] }), {
          status: 200,
          headers: {
            "x-rate-limit-policy": "trade-search-request-limit",
            "x-rate-limit-rules": "Ip,Account",
            "x-rate-limit-ip": "5:10:60",
            "x-rate-limit-ip-state": "1:10:0",
            "x-rate-limit-account": "8:10:60",
            "x-rate-limit-account-state": "8:10:12", // 12s active Account penalty
          },
        });
      }
      return new Response(JSON.stringify({ result: [] }), {
        status: 200,
        headers: {
          "x-rate-limit-policy": "trade-fetch-request-limit",
          "x-rate-limit-rules": "Ip",
          "x-rate-limit-ip": "12:4:10",
          "x-rate-limit-ip-state": "1:4:0",
        },
      });
    };

    await fetchTrade2WithRateLimit(
      "https://www.pathofexile.com/api/trade2/search/poe2/Standard",
      { method: "POST", body: "{}" },
      "trade-search",
      "https://www.pathofexile.com/trade2/search/poe2/Standard",
      {
        fetchImpl: mockFetch,
        nowImpl: () => fakeNow,
        sleepImpl: async (ms) => {
          searchSlept.push(ms);
          fakeNow += ms;
        },
        maxRetries: 1,
        maxWaitMs: 25_000,
      },
    );
    expect(searchSlept).toEqual([]);

    // Fetch call immediately after must NOT stall behind search policy's 12s Account penalty
    await fetchTrade2WithRateLimit(
      "https://www.pathofexile.com/api/trade2/fetch/item1?query=QPOL",
      { method: "GET" },
      "trade-fetch",
      "https://www.pathofexile.com/trade2/search/poe2/Standard/QPOL",
      {
        fetchImpl: mockFetch,
        nowImpl: () => fakeNow,
        sleepImpl: async (ms) => {
          fetchSlept.push(ms);
          fakeNow += ms;
        },
        maxRetries: 1,
        maxWaitMs: 25_000,
      },
    );
    expect(fetchSlept).toEqual([]);
  });

  it("proactively paces sliding-window tiers until earliest slot expires without issuing 429s", async () => {
    let fakeNow = 1_700_000_000_000;
    const slept: number[] = [];
    const dispatchTimes: number[] = [];

    const mockFetch: typeof fetch = async () => {
      dispatchTimes.push(fakeNow);
      return new Response(JSON.stringify({ ok: true }), {
        status: 200,
        headers: {
          "x-rate-limit-policy": "trade-search-request-limit",
          "x-rate-limit-rules": "Ip",
          "x-rate-limit-ip": "4:10:60,6:60:120",
          "x-rate-limit-ip-state": `${Math.min(4, dispatchTimes.filter((t) => fakeNow - t < 10_000).length)}:10:0,${dispatchTimes.filter((t) => fakeNow - t < 60_000).length}:60:0`,
        },
      });
    };

    const runCall = () =>
      fetchTrade2WithRateLimit(
        "https://www.pathofexile.com/api/trade2/search/poe2/Standard",
        { method: "POST", body: "{}" },
        "trade-search",
        "https://www.pathofexile.com/trade2/search/poe2/Standard",
        {
          fetchImpl: mockFetch,
          nowImpl: () => fakeNow,
          sleepImpl: async (ms) => {
            slept.push(ms);
            fakeNow += ms;
          },
          maxRetries: 1,
          maxWaitMs: 60_000,
        },
      );

    // 3 hits at t=0, t=1000, t=2000 (fills 3:10 tier)
    await runCall();
    fakeNow += 1_000;
    await runCall();
    fakeNow += 1_000;
    await runCall();
    expect(slept).toEqual([]);

    // 4th hit at t=3000: earliest slot (t=0) expires at t=10_000 -> sleeps ONLY 7000ms!
    fakeNow += 1_000;
    await runCall();
    expect(slept).toEqual([7_000]);
    expect(dispatchTimes[3]).toBe(1_700_000_010_000);

    // 5th hit at t=10_500: 10s tier has [1000, 2000, 10000] -> wait? Wait: 1000 expired at 11_000!
    // At t=10_500, 1000 and 2000 and 10000 are in (500, 10500] -> sleeps 500ms until t=11_000.
    fakeNow += 500;
    await runCall();
    expect(slept).toEqual([7_000, 500]);

    // 6th hit at t=25_000: 10s tier is clear (0 hits), BUT 5:60 tier has 5 hits starting at t=0 -> sleeps 35_000ms until t=60_000!
    fakeNow = 1_700_000_025_000;
    await runCall();
    expect(slept).toEqual([7_000, 500, 35_000]);

    const stats = getTradeRateLimitStats(fakeNow);
    expect(stats.requestsSent).toBe(6);
    expect(stats.retries429).toBe(0);
    expect(stats.proactiveWaitMs).toBe(42_500);
    expect(stats.policies["trade-search-request-limit"]?.requestsSent).toBe(6);
  });

  it("applies conservative cold-start bucket (4/10s) and deduplicates concurrent search & fetch requests with stats", async () => {
    let searchCalls = 0;
    let fetchCalls = 0;
    const mockFetch: typeof fetch = async (input) => {
      const url = String(input);
      await new Promise((r) => setTimeout(r, 10));
      if (url.includes("/api/trade2/search/")) {
        searchCalls++;
        return new Response(JSON.stringify({ id: "QDEDUP", total: 1, result: ["item-d1"] }), { status: 200 });
      }
      if (url.includes("/api/trade2/fetch/")) {
        fetchCalls++;
        const ids = url.split("/fetch/")[1]!.split("?")[0]!.split(",");
        return new Response(
          JSON.stringify({
            result: ids.map((id) => ({
              id,
              listing: { price: { amount: 1, currency: "divine" } },
              item: { name: `Item ${id}`, baseType: "Gold Ring", ilvl: 82 },
            })),
          }),
          { status: 200 },
        );
      }
      return new Response("Not Found", { status: 404 });
    };

    const [s1, s2] = await Promise.all([
      searchTrade2({ base_type: "Gold Ring", min_ilvl: 82 }, { fetchImpl: mockFetch }),
      searchTrade2({ base_type: "Gold Ring", min_ilvl: 82 }, { fetchImpl: mockFetch }),
    ]);
    expect(searchCalls).toBe(1);
    expect(fetchCalls).toBe(1);
    expect(s1.provenance.cached).toBe(false);
    expect(s2.provenance.cached).toBe(true);

    // Also deduplicate overlapping concurrent fetchTrade2Items calls
    const [f1, f2] = await Promise.all([
      fetchTrade2Items(["ov1", "ov2"], { fetchImpl: mockFetch }),
      fetchTrade2Items(["ov2", "ov3"], { fetchImpl: mockFetch }),
    ]);
    expect(f1.map((i) => i.id)).toEqual(["ov1", "ov2"]);
    expect(f2.map((i) => i.id)).toEqual(["ov2", "ov3"]);
    // ov2 was deduped in-flight across the 2 concurrent fetch calls
    const stats = getTradeRateLimitStats();
    expect(stats.deduped).toBeGreaterThanOrEqual(2);
    expect(stats.requestsSent).toBe(4); // 1 search + 1 search-fetch + 2 item-fetch batches

    // Cold-start conservative search limit (4 per 10s before any headers): 5th sequential search sleeps 10_000ms
    resetTradeRateLimitState();
    clearTrade2SearchCache();
    let coldNow = 1_700_000_000_000;
    const coldSlept: number[] = [];
    for (let i = 0; i < 5; i++) {
      await fetchTrade2WithRateLimit(
        "https://www.pathofexile.com/api/trade2/search/poe2/Standard",
        { method: "POST", body: "{}" },
        "trade-search",
        "https://www.pathofexile.com/trade2/search/poe2/Standard",
        {
          fetchImpl: async () => new Response(JSON.stringify({ id: `C${i}`, total: 0, result: [] }), { status: 200 }),
          nowImpl: () => coldNow,
          sleepImpl: async (ms) => {
            coldSlept.push(ms);
            coldNow += ms;
          },
          maxRetries: 0,
          maxWaitMs: 15_000,
        },
      );
    }
    expect(coldSlept).toEqual([10_000]);
  });

  it("batches /fetch in chunks of 10, resolves partial disk-cache hits first, and honors noCache & TTL envs", async () => {
    const tempDir = mkdtempSync(join(tmpdir(), "exile-mcp-fetch-batch-"));
    const prevSearchTtl = process.env.EXILE_MCP_TRADE_SEARCH_CACHE_TTL_MS;
    const prevFetchTtl = process.env.EXILE_MCP_TRADE_FETCH_CACHE_TTL_MS;
    try {
      let now = 1_700_000_000_000;
      const fetchedBatches: string[][] = [];

      const mockFetch: typeof fetch = async (input) => {
        const url = String(input);
        const ids = url.split("/fetch/")[1]!.split("?")[0]!.split(",");
        fetchedBatches.push(ids);
        return new Response(
          JSON.stringify({
            result: ids.map((id) => ({
              id,
              listing: { price: { amount: 5, currency: "exalted" } },
              item: { name: `Item ${id}`, baseType: "Breach Ring", ilvl: 82 },
            })),
          }),
          { status: 200 },
        );
      };

      // Pre-populate 4 IDs into disk cache
      await fetchTrade2Items(["id2", "id5", "id8", "id11"], {
        cacheDir: tempDir,
        fetchImpl: mockFetch,
        nowImpl: () => now,
      });
      expect(fetchedBatches).toEqual([["id2", "id5", "id8", "id11"]]);

      // Simulate fresh process by clearing in-memory caches and stats
      clearTrade2SearchCache();
      resetTradeRateLimitState();
      fetchedBatches.length = 0;

      // Request 12 IDs where 4 are already cached on disk -> ONLY 1 fetch batch of the 8 missing IDs!
      const twelveIds = Array.from({ length: 12 }, (_, i) => `id${i + 1}`);
      const items = await fetchTrade2Items(twelveIds, {
        cacheDir: tempDir,
        fetchImpl: mockFetch,
        nowImpl: () => now,
      });

      expect(fetchedBatches).toEqual([["id1", "id3", "id4", "id6", "id7", "id9", "id10", "id12"]]);
      expect(items.map((x) => x.id)).toEqual(twelveIds);
      const stats = getTradeRateLimitStats(now);
      expect(stats.cacheHits).toBe(4);
      expect(stats.cacheMisses).toBe(8);
      expect(stats.requestsSent).toBe(1);

      // 0 cached of 12 IDs -> packed into 2 batches of 10 + 2
      clearTrade2SearchCache();
      resetTradeRateLimitState();
      fetchedBatches.length = 0;
      const twelveFreshIds = Array.from({ length: 12 }, (_, i) => `fresh${i + 1}`);
      const freshItems = await fetchTrade2Items(twelveFreshIds, {
        cacheDir: tempDir,
        fetchImpl: mockFetch,
        nowImpl: () => now,
      });
      expect(fetchedBatches.map((b) => b.length)).toEqual([10, 2]);
      expect(freshItems).toHaveLength(12);

      // noCache: true neither reads nor writes cache
      fetchedBatches.length = 0;
      await fetchTrade2Items(["id1", "uncached99"], {
        cacheDir: tempDir,
        fetchImpl: mockFetch,
        nowImpl: () => now,
        noCache: true,
      });
      expect(fetchedBatches).toEqual([["id1", "uncached99"]]);
      clearTrade2SearchCache();
      fetchedBatches.length = 0;
      await fetchTrade2Items(["uncached99"], {
        cacheDir: tempDir,
        fetchImpl: mockFetch,
        nowImpl: () => now,
      });
      // uncached99 was NOT written during noCache:true, so it still misses
      expect(fetchedBatches).toEqual([["uncached99"]]);

      // EXILE_MCP_TRADE_FETCH_CACHE_TTL_MS override expires item early
      process.env.EXILE_MCP_TRADE_FETCH_CACHE_TTL_MS = "1000";
      process.env.EXILE_MCP_TRADE_SEARCH_CACHE_TTL_MS = "1000";
      now += 10_000;
      clearTrade2SearchCache();
      fetchedBatches.length = 0;
      await fetchTrade2Items(["env1"], { cacheDir: tempDir, fetchImpl: mockFetch, nowImpl: () => now });
      clearTrade2SearchCache();
      now += 1_500;
      await fetchTrade2Items(["env1"], { cacheDir: tempDir, fetchImpl: mockFetch, nowImpl: () => now });
      expect(fetchedBatches).toEqual([["env1"], ["env1"]]);
    } finally {
      if (prevSearchTtl !== undefined) process.env.EXILE_MCP_TRADE_SEARCH_CACHE_TTL_MS = prevSearchTtl;
      else delete process.env.EXILE_MCP_TRADE_SEARCH_CACHE_TTL_MS;
      if (prevFetchTtl !== undefined) process.env.EXILE_MCP_TRADE_FETCH_CACHE_TTL_MS = prevFetchTtl;
      else delete process.env.EXILE_MCP_TRADE_FETCH_CACHE_TTL_MS;
      rmSync(tempDir, { recursive: true, force: true });
    }
  });

  it("shares rate-limit budget across processes via atomic JSON state and honors EXILE_MCP_TRADE_NO_DISK_CACHE=1", async () => {
    const tempDir = mkdtempSync(join(tmpdir(), "exile-mcp-rl-shared-"));
    const prevNoDisk = process.env.EXILE_MCP_TRADE_NO_DISK_CACHE;
    try {
      let now = 1_700_000_000_000;
      const stateFile = join(tempDir, "rate-limit-state.json");

      // Process A hits search endpoint twice and writes shared rate-limit-state.json
      await fetchTrade2WithRateLimit(
        "https://www.pathofexile.com/api/trade2/search/poe2/Standard",
        { method: "POST", body: "{}" },
        "trade-search",
        "https://www.pathofexile.com/trade2/search/poe2/Standard",
        {
          cacheDir: tempDir,
          fetchImpl: async () =>
            new Response(JSON.stringify({ id: "P1", total: 0, result: [] }), {
              status: 200,
              headers: {
                "x-rate-limit-policy": "trade-search-request-limit",
                "x-rate-limit-ip": "2:10:60",
                "x-rate-limit-ip-state": "2:10:0",
              },
            }),
          nowImpl: () => now,
          sleepImpl: async () => {},
          maxRetries: 0,
          maxWaitMs: 25_000,
        },
      );

      const persisted = JSON.parse(readFileSync(stateFile, "utf8")) as {
        v: number;
        policies: Record<string, { hitRecords: Array<{ ts: number }>; tiers: Array<{ maxHits: number }> }>;
      };
      expect(persisted.v).toBe(1);
      expect(persisted.policies["trade-search-request-limit"]?.tiers[0]?.maxHits).toBe(2);

      // Simulate Process B reading pre-populated shared state (without wiping stateFile via resetTradeRateLimitState)
      const sharedFile2 = join(tempDir, "proc-b-state.json");
      writeFileSync(
        sharedFile2,
        JSON.stringify({
          v: 1,
          policies: {
            "trade-search-request-limit": {
              blockedUntilMs: now + 6_000,
              hitRecords: [{ ts: now, nonce: "procA" }],
              tiers: [{ rule: "Ip", maxHits: 2, periodSec: 10, penaltySec: 60, externalHits: 1, observedAtMs: now, activePenaltySec: 6 }],
              hasObservedHeaders: true,
              updatedAtMs: now,
            },
          },
        }),
        "utf8",
      );

      const sleptB: number[] = [];
      await fetchTrade2WithRateLimit(
        "https://www.pathofexile.com/api/trade2/search/poe2/Standard",
        { method: "POST", body: "{}" },
        "trade-search",
        "https://www.pathofexile.com/trade2/search/poe2/Standard",
        {
          rateLimitStateFile: sharedFile2,
          fetchImpl: async () => new Response("{}", { status: 200 }),
          nowImpl: () => now,
          sleepImpl: async (ms) => {
            sleptB.push(ms);
            now += ms;
          },
          maxRetries: 0,
          maxWaitMs: 25_000,
        },
      );
      expect(sleptB[0]).toBeGreaterThanOrEqual(6_000);

      // EXILE_MCP_TRADE_NO_DISK_CACHE=1 disables writing rate-limit state file
      process.env.EXILE_MCP_TRADE_NO_DISK_CACHE = "1";
      const disabledFile = join(tempDir, "should-not-exist.json");
      await fetchTrade2WithRateLimit(
        "https://www.pathofexile.com/api/trade2/search/poe2/Standard",
        { method: "POST", body: "{}" },
        "trade-search",
        "https://www.pathofexile.com/trade2/search/poe2/Standard",
        {
          rateLimitStateFile: disabledFile,
          fetchImpl: async () => new Response("{}", { status: 200 }),
          nowImpl: () => now,
          sleepImpl: async () => {},
          maxRetries: 0,
          maxWaitMs: 25_000,
        },
      );
      expect(() => readFileSync(disabledFile, "utf8")).toThrow();
    } finally {
      if (prevNoDisk !== undefined) process.env.EXILE_MCP_TRADE_NO_DISK_CACHE = prevNoDisk;
      else delete process.env.EXILE_MCP_TRADE_NO_DISK_CACHE;
      rmSync(tempDir, { recursive: true, force: true });
    }
  });

  it("preserves Retry-After 429 retry tracking and immediate cloudflare_blocked errors in observability stats", async () => {
    let calls = 0;
    const slept: number[] = [];
    const retryRes = await fetchTrade2WithRateLimit(
      "https://www.pathofexile.com/api/trade2/search/poe2/Standard",
      { method: "POST", body: "{}" },
      "trade-search",
      "https://www.pathofexile.com/trade2/search/poe2/Standard",
      {
        fetchImpl: async () => {
          calls++;
          if (calls === 1) {
            return new Response(JSON.stringify({ error: { message: "Rate limit" } }), {
              status: 429,
              headers: { "retry-after": "3" },
            });
          }
          return new Response(JSON.stringify({ ok: true }), { status: 200 });
        },
        nowImpl: () => 1_700_000_000_000,
        sleepImpl: async (ms) => {
          slept.push(ms);
        },
        maxRetries: 1,
        maxWaitMs: 10_000,
      },
    );
    expect(retryRes.status).toBe(200);
    expect(slept).toEqual([3_000]);
    expect(getTradeRateLimitStats().retries429).toBe(1);

    await expect(
      fetchTrade2WithRateLimit(
        "https://www.pathofexile.com/api/trade2/search/poe2/Standard",
        { method: "POST", body: "{}" },
        "trade-search",
        "https://www.pathofexile.com/trade2/search/poe2/Standard",
        {
          fetchImpl: async () =>
            new Response("<html><title>Just a moment...</title></html>", {
              status: 403,
              headers: { "cf-mitigated": "challenge", "content-type": "text/html" },
            }),
          nowImpl: () => 1_700_000_000_000,
          sleepImpl: async () => {},
          maxRetries: 2,
          maxWaitMs: 10_000,
        },
      ),
    ).rejects.toThrow(/cloudflare_blocked/i);
    expect(getTradeRateLimitStats().cloudflareBlocks).toBe(1);
  });
});

describe("normalizeTrade2Item duplicate mod lines", () => {
  it("keeps repeated lines and does not double-count a fractured line listed twice", () => {
    const item = normalizeTrade2Item({
      item: {
        name: "Mageblood", baseType: "Utility Belt",
        fracturedMods: ["+5 to Strength"],
        explicitMods: ["Legacy of Silver", "Legacy of Silver", { description: "+5 to Strength", flags: { fractured: true } }],
      },
    })!;
    expect(item.explicitMods.filter((m) => m === "Legacy of Silver")).toHaveLength(2);
    expect(item.fracturedMods).toEqual(["+5 to Strength"]);
  });
});

describe("trade2 search resilience: stats failure, raw IDs, candidates, wait cap, zero-result ladder", () => {
  const urlOf = (input: RequestInfo | URL): string =>
    typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;

  const statsResponse = (entries: Array<{ id: string; text: string }>): Response =>
    new Response(JSON.stringify({ result: [{ id: "explicit", entries }] }), { status: 200 });

  it("fails closed with a typed stats_unavailable error and a ~60s negative cache when /data/stats fails", async () => {
    clearTrade2StatsCache();
    let statsFetches = 0;
    let searchPosts = 0;
    let now = 1_800_000_000_000;
    const mockFetch: typeof fetch = async (input) => {
      const url = urlOf(input);
      if (url.includes("/api/trade2/data/stats")) {
        statsFetches++;
        return new Response(JSON.stringify({ error: { message: "upstream down" } }), { status: 500 });
      }
      searchPosts++;
      return new Response(JSON.stringify({ id: "NEVER", total: 0, result: [] }), { status: 200 });
    };
    const params = { base_type: "Gold Ring", stats: [{ text: "Grants the completely novel modifier #%" }] };

    const first = await searchTrade2(params, {
      fetchImpl: mockFetch,
      bypassCache: true,
      nowImpl: () => now,
      sleepImpl: async () => {},
    }).catch((e: unknown) => e);
    expect(first).toBeInstanceOf(Trade2StatsUnavailableError);
    const err = first as Trade2StatsUnavailableError;
    expect(err.code).toBe("stats_unavailable");
    expect(err.statsFailure).toMatch(/upstream failed \(HTTP 500: upstream down\)/);
    expect(err.message).toContain("Grants the completely novel modifier #%");
    expect(err.message).toMatch(/\/api\/trade2\/data\/stats could not be loaded/);
    expect(err.details).toMatchObject({
      error_code: "stats_unavailable",
      unresolved_stats: ["Grants the completely novel modifier #%"],
    });
    expect(err.fallbackUrl).toContain("pathofexile.com/trade2/search");
    expect(searchPosts).toBe(0);
    expect(statsFetches).toBe(1);

    // Within the negative-cache window the failed stats fetch is not retried.
    now += 30_000;
    const second = await searchTrade2(params, {
      fetchImpl: mockFetch,
      bypassCache: true,
      nowImpl: () => now,
      sleepImpl: async () => {},
    }).catch((e: unknown) => e);
    expect(second).toBeInstanceOf(Trade2StatsUnavailableError);
    expect((second as Trade2StatsUnavailableError).statsFailure).toMatch(/negative-cached/);
    expect(statsFetches).toBe(1);
    expect(searchPosts).toBe(0);

    // After the negative TTL expires the loader tries again.
    clearTrade2SearchCache();
    now += TRADE2_STATS_NEGATIVE_TTL_MS + 1;
    await searchTrade2(params, {
      fetchImpl: mockFetch,
      bypassCache: true,
      nowImpl: () => now,
      sleepImpl: async () => {},
    }).catch(() => {});
    expect(statsFetches).toBe(2);
  });

  it("reports top-3 fuzzy candidates on unresolved stat text and never POSTs the loosened query", async () => {
    clearTrade2StatsCache();
    let statsFetches = 0;
    let searchPosts = 0;
    const mockFetch: typeof fetch = async (input) => {
      const url = urlOf(input);
      if (url.includes("/api/trade2/data/stats")) {
        statsFetches++;
        return statsResponse([{ id: "explicit.stat_681332047", text: "#% increased Attack Speed" }]);
      }
      searchPosts++;
      return new Response(JSON.stringify({ id: "X", total: 0, result: [] }), { status: 200 });
    };
    const raw = "increased attack spee d while waffling on tuesdays";
    const err = (await searchTrade2(
      { base_type: "Ruby", stats: [{ text: raw, min: 10 }] },
      { fetchImpl: mockFetch, bypassCache: true, noCache: true, sleepImpl: async () => {} },
    ).catch((e: unknown) => e)) as Trade2UnresolvedStatsError;

    expect(err).toBeInstanceOf(Trade2UnresolvedStatsError);
    expect(err.code).toBe("unresolved_stats");
    expect(statsFetches).toBe(1);
    expect(searchPosts).toBe(0);
    expect(err.unresolvedStats).toEqual([raw]);
    const candidates = err.candidates[raw] ?? [];
    expect(candidates.length).toBeGreaterThan(0);
    expect(candidates.length).toBeLessThanOrEqual(3);
    for (const c of candidates) {
      expect(typeof c.text).toBe("string");
      expect(c.id).toMatch(/^[a-z]+\.stat_\d+/);
      expect(c.score).toBeGreaterThan(0);
      expect(c.score).toBeLessThanOrEqual(1);
    }
    expect(err.message).toContain("Closest Trade2 stats:");
    expect(err.details.candidates).toEqual(err.candidates);
    expect(err.details.error_code).toBe("unresolved_stats");
  });

  it("notes that raw stat IDs are missing from the live list, and drops them only with drop_unresolved=true", async () => {
    clearTrade2StatsCache();
    const sentQueries: Array<{ query: { stats: Array<{ filters: Array<{ id: string }> }> } }> = [];
    const mockFetch: typeof fetch = async (input, init) => {
      const url = urlOf(input);
      if (url.includes("/api/trade2/data/stats")) {
        return statsResponse([{ id: "explicit.stat_681332047", text: "#% increased Attack Speed" }]);
      }
      if (url.includes("/api/trade2/search/")) {
        sentQueries.push(JSON.parse(String(init?.body)));
        return new Response(JSON.stringify({ id: "D1", total: 0, result: [] }), { status: 200 });
      }
      return new Response(JSON.stringify({ result: [] }), { status: 200 });
    };

    // Default is fail-closed.
    const fail = await searchTrade2(
      { base_type: "Ruby", stats: ["explicit.stat_1111111111", { text: "#% increased Attack Speed", min: 5 }] },
      { fetchImpl: mockFetch, bypassCache: true, noCache: true, sleepImpl: async () => {} },
    ).catch((e: unknown) => e);
    expect(fail).toBeInstanceOf(Trade2UnresolvedStatsError);
    expect((fail as Trade2UnresolvedStatsError).message).toContain("not in the live Trade2 stats list");
    expect((fail as Trade2UnresolvedStatsError).candidates).toEqual({});
    expect(sentQueries).toHaveLength(0);

    // Explicit opt-in drops the unresolved id and reports it in warnings.
    const ok = await searchTrade2(
      {
        base_type: "Ruby",
        drop_unresolved: true,
        stats: ["explicit.stat_1111111111", { text: "#% increased Attack Speed", min: 5 }],
      },
      { fetchImpl: mockFetch, bypassCache: true, noCache: true, sleepImpl: async () => {} },
    );
    expect(ok.unresolved_stats).toEqual([]);
    expect(ok.resolved_stats.map((s) => s.id)).toEqual(["explicit.stat_681332047"]);
    expect(ok.warnings.some((w) => /Dropped unresolved stat filter\(s\) because drop_unresolved=true.*explicit\.stat_1111111111/.test(w))).toBe(true);
    expect(sentQueries).toHaveLength(1);
    expect(sentQueries[0]!.query.stats.flatMap((g) => g.filters.map((f) => f.id))).toEqual(["explicit.stat_681332047"]);
  });

  it("resolves the telemetry-failing 1.0 stat wordings (regression fixtures)", () => {
    const cases: Array<[string, string]> = [
      ["+# to Stun Threshold", "explicit.stat_915769802"],
      ["+#% of Armour also applies to Elemental Damage", "explicit.stat_3362812763"],
      ["#% of Armour also applies to Elemental Damage", "explicit.stat_3362812763"],
      ["#% more Spell Damage while wielding a Melee Weapon", "explicit.stat_1471804875"],
      ["Offering Skills have #% increased Buff Effect", "explicit.stat_3191479793"],
      ["+# to maximum number of Elemental Infusions", "explicit.stat_4097212302"],
      ["Triggered Spells deal #% increased Spell Damage", "explicit.stat_3067892458"],
      ["+# to all Elemental Resistances", "explicit.stat_2901986750"],
    ];
    for (const [wording, expectedId] of cases) {
      const r = resolveTrade2StatId(wording);
      expect(r, wording).not.toBeNull();
      expect(r!.id, wording).toBe(expectedId);
      expect(r!.matchType).not.toBe("id");
      expect(resolveTrade2StatId(expectedId)?.id).toBe(expectedId);
    }
  });

  it("caps blocking rate-limit waits at max_wait_ms (default 7000) and returns a structured rate_limited result", async () => {
    expect(DEFAULT_TOOL_MAX_WAIT_MS).toBe(7_000);
    expect(clampTrade2MaxWaitMs(undefined)).toBeUndefined();
    expect(clampTrade2MaxWaitMs("bogus")).toBeUndefined();
    expect(clampTrade2MaxWaitMs(1500)).toBe(1500);
    expect(clampTrade2MaxWaitMs(99_999)).toBe(25_000);
    expect(clampTrade2MaxWaitMs(-5)).toBe(0);

    const slept: number[] = [];
    const huge429Fetch: typeof fetch = async (input) => {
      if (urlOf(input).includes("/api/trade2/data/stats")) return statsResponse([]);
      return new Response(JSON.stringify({ error: { message: "Rate limit exceeded" } }), {
        status: 429,
        headers: { "retry-after": "30", "x-rate-limit-policy": "trade-search-request-limit" },
      });
    };
    const err = (await searchTrade2(
      { base_type: "Gold Ring", max_wait_ms: 5_000 },
      { fetchImpl: huge429Fetch, sleepImpl: async (ms) => { slept.push(ms); }, bypassCache: true, noCache: true },
    ).catch((e: unknown) => e)) as Trade2RequestError;
    expect(err).toBeInstanceOf(Trade2RequestError);
    expect(err.code).toBe("rate_limited");
    expect(err.retryAfterSec).toBe(30);
    expect(err.policy).toBe("trade-search-request-limit");
    expect(err.details).toMatchObject({
      error_code: "rate_limited",
      status: 429,
      retry_after_sec: 30,
      policy: "trade-search-request-limit",
    });
    expect(err.details.fallback_url).toContain("pathofexile.com/trade2/search");
    expect(slept).toEqual([]);

    // Through the MCP handler it becomes a structured, non-error payload.
    vi.stubGlobal("fetch", huge429Fetch as typeof fetch);
    const handle = createExileMcpMcpHandler();
    const res = await handle({
      jsonrpc: "2.0",
      id: 901,
      method: "tools/call",
      params: { name: "poe2_trade_search", arguments: { base_type: "Breach Ring", max_wait_ms: 5000 } },
    });
    expect(res?.error).toBeUndefined();
    const payload = res!.result as { isError?: boolean; structuredContent: Record<string, unknown> };
    expect(payload.isError).toBeUndefined();
    expect(payload.structuredContent).toMatchObject({
      rate_limited: true,
      error_code: "rate_limited",
      retry_after_sec: 30,
      policy: "trade-search-request-limit",
    });
    expect(String(payload.structuredContent.fallback_url)).toContain("pathofexile.com/trade2/search");
  });

  it("breaks the gateway circuit per policy after two jittered 502 retries so later calls fail fast", async () => {
    resetTrade2RateLimitState();
    let attempts = 0;
    const slept: number[] = [];
    const now = 1_800_000_000_000;
    const gatewayFetch: typeof fetch = async (input) => {
      if (urlOf(input).includes("/api/trade2/data/stats")) return statsResponse([]);
      attempts++;
      return new Response("Bad Gateway", { status: 502 });
    };
    const first = (await searchTrade2(
      { base_type: "Gold Ring" },
      {
        fetchImpl: gatewayFetch,
        sleepImpl: async (ms) => { slept.push(ms); },
        nowImpl: () => now,
        bypassCache: true,
        noCache: true,
      },
    ).catch((e: unknown) => e)) as Trade2RequestError;
    expect(first).toBeInstanceOf(Trade2RequestError);
    expect(first.status).toBe(502);
    expect(first.retryAfterSec).toBe(60);
    expect(attempts).toBe(3); // 1 try + 2 jittered retries
    expect(slept).toHaveLength(2);
    expect(slept[0]).toBeGreaterThanOrEqual(1000);
    expect(slept[0]).toBeLessThanOrEqual(2000);
    expect(slept[1]).toBeGreaterThanOrEqual(2000);
    expect(slept[1]).toBeLessThanOrEqual(4000);
    expect(getTrade2GatewayCircuitUntilMs("trade-search-request-limit", now)).toBe(now + slept[0] + slept[1] + 60_000);

    // Second search within the cooldown fails fast without touching the network.
    await expect(
      searchTrade2(
        { base_type: "Gold Ring", sort: "es_desc" },
        { fetchImpl: gatewayFetch, sleepImpl: async () => {}, nowImpl: () => now, bypassCache: true, noCache: true },
      ),
    ).rejects.toThrow(/gateway circuit open/i);
    expect(attempts).toBe(3);
  });

  it("retries an empty search through the relaxation ladder and returns the relaxed query", async () => {
    clearTrade2StatsCache();
    const sent: Array<{ query: { filters: { type_filters?: Record<string, unknown> }; stats?: Array<{ filters: Array<{ id: string; value?: { min?: number } }> }> } }> = [];
    const mockFetch: typeof fetch = async (input, init) => {
      const url = urlOf(input);
      if (url.includes("/api/trade2/data/stats")) {
        return statsResponse([{ id: "explicit.stat_681332047", text: "#% increased Attack Speed" }]);
      }
      if (url.includes("/api/trade2/search/")) {
        const body = JSON.parse(String(init?.body));
        sent.push(body);
        const hasMin = JSON.stringify(body).includes("\"min\"");
        if (sent.length === 1) {
          return new Response(JSON.stringify({ id: "EMPTY1", total: 0, result: [] }), { status: 200 });
        }
        // Step 1 (stat_ranges_soft) scales min: 10 down by ~20% to min: 8 before stripping mins.
        expect(body.query.stats?.[0]?.filters[0]?.value?.min).toBe(8);
        return new Response(JSON.stringify({ id: "RLX1", total: 2, result: ["r1", "r2"] }), { status: 200 });
      }
      return new Response(
        JSON.stringify({
          result: [
            { id: "r1", listing: { price: { amount: 1, currency: "exalted" } }, item: { baseType: "Ruby", explicitMods: ["+5 to Strength"] } },
            { id: "r2", listing: { price: { amount: 2, currency: "exalted" } }, item: { baseType: "Ruby", explicitMods: ["+6 to Strength"] } },
          ],
        }),
        { status: 200 },
      );
    };

    const res = await searchTrade2(
      { base_type: "Ruby", stats: [{ text: "#% increased Attack Speed", min: 10 }] },
      { fetchImpl: mockFetch, bypassCache: true, noCache: true, zeroResultRecovery: true, sleepImpl: async () => {} },
    );
    expect(sent).toHaveLength(2);
    expect(res.total).toBe(2);
    expect(res.items).toHaveLength(2);
    expect(res.recovery?.applied).toBe("stat_ranges_soft");
    expect(res.recovery?.attempts).toEqual([{ step: "stat_ranges_soft", total: 2 }]);
    expect(res.recovery?.relaxed_total).toBe(2);
    expect(res.recovery?.relaxed_query).toBeDefined();
    expect(
      (res.recovery?.relaxed_query as { query: { stats: Array<{ filters: Array<{ value?: { min?: number } }> }> } }).query.stats[0]?.filters[0]?.value?.min,
    ).toBe(8);
    expect(res.recovery?.relaxed_trade_url).toContain("pathofexile.com/trade2/search/poe2/");
    expect(res.relaxed_query).toEqual(res.recovery?.relaxed_query);
    expect(res.relaxed_total).toBe(2);
    expect(res.warnings.some((w) => /relaxed it at step "stat_ranges_soft"/i.test(w))).toBe(true);

    // zero_result_recovery: false skips the ladder entirely.
    clearTrade2SearchCache();
    sent.length = 0;
    const offFetch: typeof fetch = async (input, init) => {
      const url = urlOf(input);
      if (url.includes("/api/trade2/data/stats")) {
        return statsResponse([{ id: "explicit.stat_681332047", text: "#% increased Attack Speed" }]);
      }
      if (url.includes("/api/trade2/search/")) {
        sent.push(JSON.parse(String(init?.body)));
        return new Response(JSON.stringify({ id: "EMPTY2", total: 0, result: [] }), { status: 200 });
      }
      return new Response(JSON.stringify({ result: [] }), { status: 200 });
    };
    const off = await searchTrade2(
      { base_type: "Ruby", stats: [{ text: "#% increased Attack Speed", min: 10 }] },
      { fetchImpl: offFetch, bypassCache: true, noCache: true, sleepImpl: async () => {} },
    );
    expect(sent).toHaveLength(1);
    expect(off.total).toBe(0);
    expect(off.recovery).toBeUndefined();
  });

  it("returns closest base types and the browser URL when every relaxation step is empty", async () => {
    clearTrade2StatsCache();
    let posts = 0;
    const mockFetch: typeof fetch = async (input) => {
      const url = urlOf(input);
      if (url.includes("/api/trade2/data/stats")) {
        return statsResponse([{ id: "explicit.stat_681332047", text: "#% increased Attack Speed" }]);
      }
      if (url.includes("/api/trade2/search/")) {
        posts++;
        return new Response(JSON.stringify({ id: `E${posts}`, total: 0, result: [] }), {
          status: 200,
          headers: {
            "x-rate-limit-policy": "trade-search-request-limit",
            "x-rate-limit-rules": "Ip",
            "x-rate-limit-ip": "10:10:60",
            "x-rate-limit-ip-state": `${posts}:10:0`,
          },
        });
      }
      return new Response(JSON.stringify({ result: [] }), { status: 200 });
    };
    const res = await searchTrade2(
      { base_type: "Breach Ring", stats: [{ text: "#% increased Attack Speed", min: 10 }] },
      { fetchImpl: mockFetch, bypassCache: true, noCache: true, zeroResultRecovery: true, sleepImpl: async () => {} },
    );
    expect(posts).toBe(5); // original + stat_ranges_soft + stat_ranges + stat_set + base_type
    expect(res.total).toBe(0);
    expect(res.recovery?.applied).toBeUndefined();
    expect(res.recovery?.attempts.map((a) => a.step)).toEqual([
      "stat_ranges_soft",
      "stat_ranges",
      "stat_set",
      "base_type",
    ]);
    expect(res.recovery?.attempts.every((a) => a.total === 0)).toBe(true);
    expect(res.recovery?.closest_base_types?.length).toBeGreaterThan(0);
    expect(res.recovery?.closest_base_types).not.toContain("Breach Ring");
    expect(res.recovery?.browser_url).toContain("pathofexile.com/trade2/search/poe2/");
    expect(res.recovery?.note).toMatch(/No listings after every relaxation step/);
    expect(res.warnings.some((w) => /closest_base_types/.test(w))).toBe(true);
  });

  it("returns a cached partial result when the live search exceeds soft_timeout_ms", async () => {
    const tempDir = mkdtempSync(join(tmpdir(), "exile-mcp-soft-timeout-"));
    try {
      clearTrade2StatsCache();
      let now = 1_800_000_000_000;
      const okFetch: typeof fetch = async (input) => {
        const url = urlOf(input);
        if (url.includes("/api/trade2/data/stats")) return statsResponse([]);
        if (url.includes("/api/trade2/search/")) {
          return new Response(JSON.stringify({ id: "ST1", total: 1, result: ["s1"] }), { status: 200 });
        }
        return new Response(
          JSON.stringify({
            result: [{ id: "s1", listing: { price: { amount: 3, currency: "exalted" } }, item: { baseType: "Gold Ring" } }],
          }),
          { status: 200 },
        );
      };
      const first = await searchTrade2(
        { base_type: "Gold Ring" },
        { fetchImpl: okFetch, cacheDir: tempDir, nowImpl: () => now, sleepImpl: async () => {} },
      );
      expect(first.partial).toBeUndefined();
      expect(first.items).toHaveLength(1);

      // Past the 60s search-cache TTL but inside the 30min stale disk TTL, a hanging live POST yields partial data.
      now += 5 * 60_000;
      const hangFetch: typeof fetch = () => new Promise<Response>(() => {});
      const partial = await searchTrade2(
        { base_type: "Gold Ring" },
        { fetchImpl: hangFetch, cacheDir: tempDir, nowImpl: () => now, softTimeoutMs: 40, sleepImpl: async () => {} },
      );
      expect(partial.partial).toBe(true);
      expect(partial.provenance.cached).toBe(true);
      expect(partial.items).toHaveLength(1);
      expect(partial.items[0]?.id).toBe("s1");
      expect(partial.warnings.some((w) => /timed out after 40ms; returned cached results \(partial/.test(w))).toBe(true);
    } finally {
      rmSync(tempDir, { recursive: true, force: true });
    }
  });

  it("uses a 15s default soft timeout budget to accommodate pacing/retries + GGG round-trips (#382)", () => {
    expect(DEFAULT_SOFT_TIMEOUT_MS).toBe(15_000);
    expect(DEFAULT_SOFT_TIMEOUT_MS).toBeGreaterThan(DEFAULT_TOOL_MAX_WAIT_MS);
  });

  it("falls back to expired in-memory cache across repeated timeouts even without disk cache (#382)", async () => {
    let now = 1_800_000_000_000;
    const okFetch: typeof fetch = async (input) => {
      const url = urlOf(input);
      if (url.includes("/api/trade2/search/")) {
        return new Response(JSON.stringify({ id: "MEMST1", total: 1, result: ["m1"] }), { status: 200 });
      }
      return new Response(
        JSON.stringify({
          result: [{ id: "m1", listing: { price: { amount: 4, currency: "exalted" } }, item: { baseType: "Gold Ring" } }],
        }),
        { status: 200 },
      );
    };

    const first = await searchTrade2(
      { base_type: "Gold Ring" },
      { fetchImpl: okFetch, nowImpl: () => now, sleepImpl: async () => {} },
    );
    expect(first.partial).toBeUndefined();
    expect(first.items[0]?.id).toBe("m1");

    // Advance past the 60s fresh TTL (no cacheDir, so disk cache is disabled in vitest).
    now += 2 * 60_000;
    const hangFetch: typeof fetch = () => new Promise<Response>(() => {});
    const partial1 = await searchTrade2(
      { base_type: "Gold Ring" },
      { fetchImpl: hangFetch, nowImpl: () => now, softTimeoutMs: 40, sleepImpl: async () => {} },
    );
    expect(partial1.partial).toBe(true);
    expect(partial1.provenance.cached).toBe(true);
    expect(partial1.items[0]?.id).toBe("m1");
    expect(partial1.warnings.some((w) => /timed out after 40ms; returned cached results \(partial/.test(w))).toBe(true);

    // A second timeout still returns the stale in-memory entry (it was not discarded on the first expiry).
    now += 60_000;
    const partial2 = await searchTrade2(
      { base_type: "Gold Ring" },
      { fetchImpl: hangFetch, nowImpl: () => now, softTimeoutMs: 40, sleepImpl: async () => {} },
    );
    expect(partial2.partial).toBe(true);
    expect(partial2.items[0]?.id).toBe("m1");

    // Past the 30min stale window, timeout throws Trade2SoftTimeoutError with fallbackUrl.
    now += 31 * 60_000;
    const err = await searchTrade2(
      { base_type: "Gold Ring" },
      { fetchImpl: hangFetch, nowImpl: () => now, softTimeoutMs: 40, sleepImpl: async () => {} },
    ).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(Trade2SoftTimeoutError);
    expect((err as Trade2SoftTimeoutError).softTimeoutMs).toBe(40);
    expect((err as Trade2SoftTimeoutError).fallbackUrl).toContain("pathofexile.com/trade2/search/poe2/");
  });

  it("handles underlying fetch TimeoutError via stale cache fallback and Trade2SoftTimeoutError wrapping (#382)", async () => {
    let now = 1_800_000_000_000;
    const okFetch: typeof fetch = async (input) => {
      const url = urlOf(input);
      if (url.includes("/api/trade2/search/")) {
        return new Response(JSON.stringify({ id: "TO1", total: 1, result: ["t1"] }), { status: 200 });
      }
      return new Response(
        JSON.stringify({
          result: [{ id: "t1", listing: { price: { amount: 2, currency: "exalted" } }, item: { baseType: "Gold Ring" } }],
        }),
        { status: 200 },
      );
    };

    await searchTrade2({ base_type: "Gold Ring" }, { fetchImpl: okFetch, nowImpl: () => now, sleepImpl: async () => {} });

    const timeoutErrorFetch: typeof fetch = async () => {
      const err = new Error("Trade2 request timed out after 15000ms");
      err.name = "TimeoutError";
      throw err;
    };

    now += 2 * 60_000;
    const partial = await searchTrade2(
      { base_type: "Gold Ring" },
      { fetchImpl: timeoutErrorFetch, nowImpl: () => now, softTimeoutMs: 20_000, sleepImpl: async () => {} },
    );
    expect(partial.partial).toBe(true);
    expect(partial.items[0]?.id).toBe("t1");
    expect(partial.warnings.some((w) => /timed out after 15000ms; returned cached results \(partial/.test(w))).toBe(true);

    const err = await searchTrade2(
      { base_type: "Gold Ring" },
      {
        fetchImpl: timeoutErrorFetch,
        nowImpl: () => now,
        softTimeoutMs: 20_000,
        noCache: true,
        sleepImpl: async () => {},
      },
    ).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(Trade2SoftTimeoutError);
    expect((err as Trade2SoftTimeoutError).softTimeoutMs).toBe(15_000);
    expect((err as Trade2SoftTimeoutError).message).toContain("timed out after 15000ms and no cached result was available");
  });

  it("rejects an unknown base_type with did-you-mean suggestions before any POST", async () => {
    let fetches = 0;
    const mockFetch: typeof fetch = async () => {
      fetches++;
      return new Response(JSON.stringify({ result: [] }), { status: 200 });
    };
    await expect(
      searchTrade2({ base_type: "Breach Rng" }, { fetchImpl: mockFetch, bypassCache: true, noCache: true }),
    ).rejects.toThrow(/Unknown PoE2 item base type "Breach Rng".*Did you mean .*"Breach Ring"/);
    expect(fetches).toBe(0);
  });
});

describe("trade2 search error hardening (#146, #147, #148, #149, #154)", () => {
  const urlOf = (input: RequestInfo | URL): string =>
    typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;

  it("#149: gives actionable hints for magic/affixed base_type, unique passed as base_type, and canonicalizes spacing/casing", async () => {
    let fetches = 0;
    const sentBodies: Array<{ query: { type?: string } }> = [];
    const mockFetch: typeof fetch = async (input, init) => {
      fetches++;
      const url = urlOf(input);
      if (url.includes("/api/trade2/search/")) {
        sentBodies.push(JSON.parse(String(init?.body)));
        return new Response(JSON.stringify({ id: "CANON1", total: 0, result: [] }), { status: 200 });
      }
      return new Response(JSON.stringify({ result: [] }), { status: 200 });
    };

    // Magic flask name passed as base_type -> suggests exact base + category
    await expect(
      searchTrade2({ base_type: "Seething Ultimate Life Flask" }, { fetchImpl: mockFetch, bypassCache: true, noCache: true }),
    ).rejects.toThrow(/Drop magic\/rare affixes.*Ultimate Life Flask.*category/i);
    expect(fetches).toBe(0);

    // Prefix + suffix around known weapon base
    await expect(
      searchTrade2({ base_type: "Brutal Warmonger Bow of the Fox" }, { fetchImpl: mockFetch, bypassCache: true, noCache: true }),
    ).rejects.toThrow(/Drop magic\/rare affixes.*Warmonger Bow/i);
    expect(fetches).toBe(0);

    // Unique name passed as base_type -> suggests unique_name + base_type
    await expect(
      searchTrade2({ base_type: "Headhunter" }, { fetchImpl: mockFetch, bypassCache: true, noCache: true }),
    ).rejects.toThrow(/unique item name.*unique_name: "Headhunter".*base_type: "Heavy Belt"/i);
    expect(fetches).toBe(0);

    // Whitespace / casing mismatch canonicalizes cleanly and POSTs canonical base type
    await searchTrade2({ base_type: "  breach   ring  " }, { fetchImpl: mockFetch, bypassCache: true, noCache: true });
    expect(fetches).toBe(1);
    expect(sentBodies[0]!.query.type).toBe("Breach Ring");
  });

  it("accepts Expedition Logbook as a canonical base_type and gives actionable hints for Lineage Support Gems and currency", async () => {
    let fetches = 0;
    const sentBodies: Array<{ query: { type?: string } }> = [];
    const mockFetch: typeof fetch = async (input, init) => {
      fetches++;
      const url = urlOf(input);
      if (url.includes("/api/trade2/search/")) {
        sentBodies.push(JSON.parse(String(init?.body)));
        return new Response(JSON.stringify({ id: "LOG1", total: 0, result: [] }), { status: 200 });
      }
      return new Response(JSON.stringify({ result: [] }), { status: 200 });
    };

    // Lineage Support Gem passed as base_type -> accurate Lineage Support Gem hint, no misleading gear suggestions
    await expect(
      searchTrade2({ base_type: "Uul-Netol's Embrace" }, { fetchImpl: mockFetch, bypassCache: true, noCache: true }),
    ).rejects.toThrow(/Lineage Support Gem.*poe2_prices_live.*poe2_trade_exchange/i);
    await expect(
      searchTrade2({ base_type: "Uul-Netol's Embrace" }, { fetchImpl: mockFetch, bypassCache: true, noCache: true }),
    ).rejects.not.toThrow(/Did you mean /);
    expect(fetches).toBe(0);

    // Currency item passed as base_type -> accurate currency hint
    await expect(
      searchTrade2({ base_type: "Divine Orb" }, { fetchImpl: mockFetch, bypassCache: true, noCache: true }),
    ).rejects.toThrow(/currency item.*poe2_prices_live.*poe2_trade_exchange/i);
    expect(fetches).toBe(0);

    // Expedition Logbook is a valid PoE2 tradeable item base
    await searchTrade2({ base_type: "expedition logbook" }, { fetchImpl: mockFetch, bypassCache: true, noCache: true });
    expect(fetches).toBe(1);
    expect(sentBodies[0]!.query.type).toBe("Expedition Logbook");
  });

  it("#149: attaches closest base types and category hint when upstream returns HTTP 400 Unknown item base type", async () => {
    const errFetch: typeof fetch = async () =>
      new Response(JSON.stringify({ error: { code: 2, message: "Unknown item base type" } }), {
        status: 400,
        headers: { "content-type": "application/json" },
      });

    const err = (await searchTrade2(
      { base_type: "Golden Obi" },
      { fetchImpl: errFetch, bypassCache: true, noCache: true },
    ).catch((e: unknown) => e)) as Trade2RequestError;

    expect(err).toBeInstanceOf(Trade2RequestError);
    expect(err.code).toBe("http_error");
    expect(err.status).toBe(400);
    expect(err.message).toContain("HTTP 400: Unknown item base type");
    expect(err.message).toMatch(/Did you mean /);
    expect(err.message).not.toMatch(/Did you mean [^?]*\bGolden Obi\b/);
    expect(err.message).toMatch(/category/i);
  });

  it("#148: canonicalizes unique_name, rejects base_type passed as unique_name, and hints on HTTP 400 Unknown item name", async () => {
    const sentBodies: Array<{ query: { name?: string } }> = [];
    const okFetch: typeof fetch = async (input, init) => {
      const url = urlOf(input);
      if (url.includes("/api/trade2/search/")) {
        sentBodies.push(JSON.parse(String(init?.body)));
        return new Response(JSON.stringify({ id: "UNIQ1", total: 0, result: [] }), { status: 200 });
      }
      return new Response(JSON.stringify({ result: [] }), { status: 200 });
    };

    // Case + curly apostrophe + extra spaces canonicalization
    await searchTrade2({ unique_name: "  adonia\u2019s   ego  " }, { fetchImpl: okFetch, bypassCache: true, noCache: true });
    expect(sentBodies[0]!.query.name).toBe("Adonia's Ego");

    // Diacritic folding canonicalization
    await searchTrade2({ unique_name: "mjolner" }, { fetchImpl: okFetch, bypassCache: true, noCache: true });
    expect(sentBodies[1]!.query.name).toBe("Mj\u00f6lner");

    // Base type passed as unique_name fails before POST with actionable hint
    let baseCalls = 0;
    await expect(
      searchTrade2(
        { unique_name: "Breach Ring" },
        {
          fetchImpl: async () => {
            baseCalls++;
            return new Response("{}", { status: 200 });
          },
          bypassCache: true,
          noCache: true,
        },
      ),
    ).rejects.toThrow(/item base type, not a unique name.*base_type: "Breach Ring"/i);
    expect(baseCalls).toBe(0);

    // Unknown unique name (not in bundled pack) proceeds to upstream; HTTP 400 Unknown item name gets fuzzy hints
    const unknownNameFetch: typeof fetch = async () =>
      new Response(JSON.stringify({ error: { code: 2, message: "Unknown item name" } }), {
        status: 400,
        headers: { "content-type": "application/json" },
      });

    const err = (await searchTrade2(
      { unique_name: "Headhuntr" },
      { fetchImpl: unknownNameFetch, bypassCache: true, noCache: true },
    ).catch((e: unknown) => e)) as Trade2RequestError;

    expect(err).toBeInstanceOf(Trade2RequestError);
    expect(err.code).toBe("http_error");
    expect(err.status).toBe(400);
    expect(err.message).toContain("HTTP 400: Unknown item name");
    expect(err.message).toMatch(/Did you mean .*"Headhunter"/);
    expect(err.message).toMatch(/Verify the exact PoE2 unique name/i);

    // Through MCP handler, surfaces structuredContent cleanly without leaking raw unhinted errors
    vi.stubGlobal("fetch", unknownNameFetch as typeof fetch);
    const handle = createExileMcpMcpHandler();
    const res = await handle({
      jsonrpc: "2.0",
      id: 148,
      method: "tools/call",
      params: { name: "poe2_trade_search", arguments: { unique_name: "Headhuntr" } },
    });
    const payload = res!.result as { isError?: boolean; structuredContent: Record<string, unknown> };
    expect(payload.isError).toBe(true);
    expect(payload.structuredContent).toMatchObject({
      error_code: "http_error",
      status: 400,
    });
    expect(String(payload.structuredContent.error)).toMatch(/Did you mean .*"Headhunter"/);
  });

  it("#147 & #154: falls back to stale cache (partial: true) on 600s 429 and active ~502s cooldowns, and throws actionable error when uncached", async () => {
    const tempDir = mkdtempSync(join(tmpdir(), "exile-mcp-rl-stale-"));
    try {
      let now = 1_850_000_000_000;
      const seedFetch: typeof fetch = async (input) => {
        if (urlOf(input).includes("/api/trade2/search/")) {
          return new Response(JSON.stringify({ id: "SEED1", total: 1, result: ["rl1"] }), { status: 200 });
        }
        return new Response(
          JSON.stringify({
            result: [{ id: "rl1", listing: { price: { amount: 2, currency: "divine" } }, item: { baseType: "Gold Ring" } }],
          }),
          { status: 200 },
        );
      };

      const seeded = await searchTrade2(
        { base_type: "Gold Ring" },
        { fetchImpl: seedFetch, cacheDir: tempDir, nowImpl: () => now, sleepImpl: async () => {} },
      );
      expect(seeded.items).toHaveLength(1);

      // Advance past normal 5min disk search-cache TTL, inside 30min stale TTL
      now += 6 * 60_000;
      let calls = 0;
      const rateLimited600Fetch: typeof fetch = async () => {
        calls++;
        return new Response(JSON.stringify({ error: { message: "Rate limit exceeded" } }), {
          status: 429,
          headers: {
            "retry-after": "600",
            "x-rate-limit-policy": "trade-search-request-limit",
            "x-rate-limit-rules": "Ip",
            "x-rate-limit-ip": "5:10:600",
            "x-rate-limit-ip-state": "5:10:600",
          },
        });
      };

      // #147: HTTP 429 with Retry-After 600 returns stale cached result (partial: true)
      const partial429 = await searchTrade2(
        { base_type: "Gold Ring" },
        { fetchImpl: rateLimited600Fetch, cacheDir: tempDir, nowImpl: () => now, sleepImpl: async () => {} },
      );
      expect(calls).toBe(1);
      expect(partial429.partial).toBe(true);
      expect(partial429.provenance.cached).toBe(true);
      expect(partial429.items[0]?.id).toBe("rl1");
      expect(partial429.warnings.some((w) => /rate limited.*600s/i.test(w))).toBe(true);

      // #154: Active cooldown ~502s later returns stale cached result WITHOUT touching the network
      now += 98_000;
      const partialCooldown = await searchTrade2(
        { base_type: "Gold Ring" },
        { fetchImpl: rateLimited600Fetch, cacheDir: tempDir, nowImpl: () => now, sleepImpl: async () => {} },
      );
      expect(calls).toBe(1);
      expect(partialCooldown.partial).toBe(true);
      expect(partialCooldown.warnings.some((w) => /rate limited.*502s/i.test(w))).toBe(true);

      // Uncached query during active ~502s cooldown throws clean, actionable rate_limited error
      const uncachedErr = (await searchTrade2(
        { base_type: "Sapphire Ring" },
        { fetchImpl: rateLimited600Fetch, cacheDir: tempDir, nowImpl: () => now, sleepImpl: async () => {} },
      ).catch((e: unknown) => e)) as Trade2RequestError;
      expect(calls).toBe(1);
      expect(uncachedErr).toBeInstanceOf(Trade2RequestError);
      expect(uncachedErr.code).toBe("rate_limited");
      expect(uncachedErr.retryAfterSec).toBe(502);
      expect(uncachedErr.message).toMatch(/rate limit cooldown active; retry after ~502s/i);
      expect(uncachedErr.message).toMatch(/reduce concurrent searches|wait for the cooldown/i);
    } finally {
      rmSync(tempDir, { recursive: true, force: true });
    }
  });

  it("#146: retries transient HTTP 522, extracts HTML/plain/JSON error details, and falls back to stale cache", async () => {
    const tempDir = mkdtempSync(join(tmpdir(), "exile-mcp-522-"));
    try {
      let now = 1_860_000_000_000;
      let attempts = 0;
      const slept: number[] = [];

      // Transient 522 retries and succeeds cleanly
      const transient522Fetch: typeof fetch = async (input) => {
        attempts++;
        if (attempts === 1) {
          return new Response("<html><head><title>522: Connection timed out</title></head></html>", {
            status: 522,
            headers: { "content-type": "text/html" },
          });
        }
        if (urlOf(input).includes("/api/trade2/search/")) {
          return new Response(JSON.stringify({ id: "OK522", total: 1, result: ["f522"] }), { status: 200 });
        }
        return new Response(
          JSON.stringify({
            result: [{ id: "f522", listing: { price: { amount: 4, currency: "exalted" } }, item: { baseType: "Ruby Ring" } }],
          }),
          { status: 200 },
        );
      };

      const recovered = await searchTrade2(
        { base_type: "Ruby Ring" },
        {
          fetchImpl: transient522Fetch,
          cacheDir: tempDir,
          nowImpl: () => now,
          sleepImpl: async (ms) => {
            slept.push(ms);
          },
        },
      );
      expect(attempts).toBe(3); // 522 + search + fetch
      expect(slept).toHaveLength(1);
      expect(recovered.items[0]?.id).toBe("f522");

      // Persistent 522 with stale cache (past 5min disk search-cache TTL) -> returns partial cached result
      now += 6 * 60_000;
      const persistent522Fetch: typeof fetch = async () =>
        new Response("<html><head><title>522: Connection timed out</title></head></html>", {
          status: 522,
          headers: { "content-type": "text/html" },
        });
      const partial522 = await searchTrade2(
        { base_type: "Ruby Ring" },
        {
          fetchImpl: persistent522Fetch,
          cacheDir: tempDir,
          nowImpl: () => now,
          maxRetries: 1,
          sleepImpl: async () => {},
        },
      );
      expect(partial522.partial).toBe(true);
      expect(partial522.items[0]?.id).toBe("f522");
      expect(partial522.warnings.some((w) => /HTTP 522/.test(w))).toBe(true);

      // Persistent 522 with NO cache extracts HTML <title> detail instead of bare HTTP 522
      resetTrade2RateLimitState();
      const err522 = (await searchTrade2(
        { base_type: "Gold Ring" },
        {
          fetchImpl: persistent522Fetch,
          cacheDir: tempDir,
          nowImpl: () => now,
          maxRetries: 1,
          sleepImpl: async () => {},
        },
      ).catch((e: unknown) => e)) as Trade2RequestError;
      expect(err522).toBeInstanceOf(Trade2RequestError);
      expect(err522.status).toBe(522);
      expect(err522.message).toContain("522: Connection timed out");

      // Non-JSON plain text, JSON string error, and empty body + statusText all surface detail
      resetTrade2RateLimitState();
      const cases: Array<{ res: () => Response; expected: RegExp }> = [
        { res: () => new Response("Upstream exploded", { status: 500 }), expected: /HTTP 500: Upstream exploded/ },
        {
          res: () => new Response(JSON.stringify({ error: "Invalid filter combo" }), { status: 400 }),
          expected: /HTTP 400: Invalid filter combo/,
        },
        {
          res: () => new Response(JSON.stringify({ errors: [{ message: "Bad field A" }, { message: "Bad field B" }] }), { status: 400 }),
          expected: /HTTP 400: Bad field A; Bad field B/,
        },
        {
          res: () => new Response("", { status: 418, statusText: "I'm a teapot" }),
          expected: /HTTP 418: I'm a teapot/,
        },
      ];
      for (const c of cases) {
        const e = (await searchTrade2(
          { base_type: "Sapphire Ring" },
          { fetchImpl: async () => c.res(), bypassCache: true, noCache: true, maxRetries: 0, sleepImpl: async () => {} },
        ).catch((err: unknown) => err)) as Trade2RequestError;
        expect(e).toBeInstanceOf(Trade2RequestError);
        expect(e.message).toMatch(c.expected);
      }
    } finally {
      rmSync(tempDir, { recursive: true, force: true });
    }
  });

  it("hardens direct_url for non-ASCII seller accounts and prioritizes trade_url with warnings", async () => {
    const nfdKorean = "김철수#1234".normalize("NFD");
    expect(sanitizeDirectAccountForUrl(nfdKorean)).toEqual({
      normalized: "김철수#1234",
      hasNonAscii: true,
    });
    expect(sanitizeDirectAccountForUrl("Игрок\u200B#5678\uD800")).toEqual({
      normalized: "Игрок#5678",
      hasNonAscii: true,
    });
    expect(sanitizeDirectAccountForUrl("玩家#9999")).toEqual({
      normalized: "玩家#9999",
      hasNonAscii: true,
    });
    expect(sanitizeDirectAccountForUrl("AsciiSeller#1234")).toEqual({
      normalized: "AsciiSeller#1234",
      hasNonAscii: false,
    });

    const mockFetch: typeof fetch = async (input) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
      if (url.includes("/api/trade2/search/")) {
        return new Response(JSON.stringify({ id: "NONASCII1", total: 3, result: ["k1", "r1", "c1"] }), { status: 200 });
      }
      return new Response(
        JSON.stringify({
          result: [
            {
              id: "k1",
              listing: { price: { amount: 2, currency: "divine" }, account: { name: nfdKorean } },
              item: { baseType: "Gold Ring", ilvl: 82, explicitMods: ["+85 to maximum Life"] },
            },
            {
              id: "r1",
              listing: { price: { amount: 3, currency: "divine" }, account: { name: "Игрок\u200B#5678\uD800" } },
              item: { baseType: "Gold Ring", ilvl: 82, explicitMods: ["+80 to maximum Life"] },
            },
            {
              id: "c1",
              listing: { price: { amount: 4, currency: "divine" }, account: { name: "玩家#9999" } },
              item: { baseType: "Gold Ring", ilvl: 82, explicitMods: ["+75 to maximum Life"] },
            },
          ],
        }),
        { status: 200 },
      );
    };

    const res = await searchTrade2({ base_type: "Gold Ring", limit: 3 }, { fetchImpl: mockFetch });
    expect(res.primary_url).toBe(res.trade_url);
    expect(res.trade_url).toBe("https://www.pathofexile.com/trade2/search/poe2/Conquerors%20of%20Wraeclast/NONASCII1");
    expect(res.warnings.some((w) => /Prefer trade_url over per-item direct_url.*3 listing\(s\).*non-ASCII/i.test(w))).toBe(true);

    const expectedAccounts = ["김철수#1234", "Игрок#5678", "玩家#9999"];
    for (let i = 0; i < expectedAccounts.length; i++) {
      const item = res.items[i]!;
      expect(item.direct_url).toMatch(/^[\x00-\x7F]+$/);
      const qRaw = decodeURIComponent(item.direct_url!.split("?q=")[1]!);
      const parsed = JSON.parse(qRaw) as {
        query: { filters?: { trade_filters?: { filters?: { account?: { input?: string } } } } };
      };
      expect(parsed.query.filters?.trade_filters?.filters?.account?.input).toBe(expectedAccounts[i]);
      expect(item.direct_url_warning).toMatch(/non-ASCII.*Open trade_url first/i);
      expect(checkPoe2Copy(item.direct_url_warning!).ok).toBe(true);
    }

    for (const w of res.warnings) {
      expect(checkPoe2Copy(w).ok).toBe(true);
    }
  });

  it("detects Astrid's Creativity and Serle's Triumph locked non-damage sockets and prevents Iron Rune phys-DPS traps", async () => {
    // 1. Armageddon Impaler style: 2 sockets, Astrid's Creativity + Perfect Iron Rune
    const armageddon = normalizeTrade2Item({
      id: "armageddon",
      listing: { price: { amount: 10, currency: "divine" } },
      item: {
        name: "Armageddon Impaler",
        baseType: "Warmonger Bow",
        properties: [{ name: "[Quality]", type: 6, values: [["+20%", 1]] }],
        sockets: [{ group: 0 }, { group: 0 }],
        socketedItems: [{ typeLine: "Astrid's Creativity" }, { typeLine: "Perfect Iron Rune" }],
        runeMods: ["Can have 1 additional Crafted Modifier", "20% increased Physical Damage"],
        explicitMods: ["100% increased Physical Damage"],
        extended: { pdps: 440, edps: 0, dps: 440 },
      },
    })!;
    expect(armageddon.sockets).toBe(2);
    expect(armageddon.lockedSockets).toBe(1);
    expect(armageddon.freeSockets).toBe(1);
    expect(armageddon.nonDamageLockedRunes).toEqual(["Astrid's Creativity"]);
    expect(armageddon.maxIronRuneSockets).toBe(1);
    expect(armageddon.clean_q20_pdps).toBe(400);
    // 1 free socket (20%) on 100% local phys => 400 * (2.2 / 2.0) = 440 (NOT 2x = 480)
    expect(armageddon.max_iron_rune_q20_pdps).toBe(440);
    expect(armageddon.lockedRuneWarning).toMatch(/1\/2 socket\(s\) locked by Astrid's Creativity.*0% Physical Damage.*NOT 2x/i);
    expect(checkPoe2Copy(armageddon.lockedRuneWarning!).ok).toBe(true);

    // 2. Vengeance Needle style: socketedItems omitted, only runeMods present
    const vengeance = normalizeTrade2Item({
      id: "vengeance",
      listing: { price: { amount: 8, currency: "divine" } },
      item: {
        name: "Vengeance Needle",
        baseType: "Warmonger Bow",
        properties: [{ name: "[Quality]", type: 6, values: [["+20%", 1]] }],
        sockets: [{ group: 0 }, { group: 0 }],
        runeMods: ["Can have 1 additional Crafted Modifier"],
        explicitMods: ["100% increased Physical Damage"],
        extended: { pdps: 500, edps: 0, dps: 500 },
      },
    })!;
    expect(vengeance.lockedSockets).toBe(1);
    expect(vengeance.freeSockets).toBe(1);
    expect(vengeance.lockedRuneNames).toEqual(["Astrid's Creativity"]);
    expect(vengeance.maxIronRuneSockets).toBe(1);
    expect(vengeance.max_iron_rune_q20_pdps).toBe(550);

    // 3. Inferred from 2 crafted mods when socketedItems is omitted
    const inferred = normalizeTrade2Item({
      id: "inferred",
      listing: { price: { amount: 5, currency: "divine" } },
      item: {
        name: "Double Craft Bow",
        baseType: "Warmonger Bow",
        properties: [{ name: "[Quality]", type: 6, values: [["+20%", 1]] }],
        sockets: [{ group: 0 }, { group: 0 }],
        craftedMods: ["+30% to Fire Resistance", "+25% to Cold Resistance"],
        explicitMods: ["100% increased Physical Damage"],
        extended: { pdps: 400, dps: 400 },
      },
    })!;
    expect(inferred.lockedSockets).toBe(1);
    expect(inferred.freeSockets).toBe(1);
    expect(inferred.nonDamageLockedRunes).toEqual(["Astrid's Creativity (2 crafted mods)"]);
    expect(inferred.max_iron_rune_q20_pdps).toBe(440);

    // 4. Both Serle's Triumph (socketedItems) and Astrid's Creativity (runeMods) => 2/2 locked, 0 free
    const doubleLocked = normalizeTrade2Item({
      id: "double",
      listing: { price: { amount: 12, currency: "divine" } },
      item: {
        name: "Double Locked Bow",
        baseType: "Warmonger Bow",
        properties: [{ name: "[Quality]", type: 6, values: [["+20%", 1]] }],
        sockets: [{ group: 0 }, { group: 0 }],
        socketedItems: [{ typeLine: "Serle's Triumph" }],
        runeMods: ["+1 Suffix Modifier allowed", "Can have 1 additional Crafted Modifier"],
        explicitMods: ["100% increased Physical Damage"],
        extended: { pdps: 400, dps: 400 },
      },
    })!;
    expect(doubleLocked.lockedSockets).toBe(2);
    expect(doubleLocked.freeSockets).toBe(0);
    expect(doubleLocked.maxIronRuneSockets).toBe(0);
    expect(doubleLocked.max_iron_rune_q20_pdps).toBe(400);
    expect(doubleLocked.nonDamageLockedRunes).toEqual(
      expect.arrayContaining(["Serle's Triumph", "Astrid's Creativity"]),
    );

    // 5. searchTrade2 surfaces locked socket warning in result.warnings
    const mockFetch: typeof fetch = async (input) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
      if (url.includes("/api/trade2/search/")) {
        return new Response(JSON.stringify({ id: "LOCKED1", total: 1, result: ["arm1"] }), { status: 200 });
      }
      return new Response(
        JSON.stringify({
          result: [
            {
              id: "arm1",
              listing: { price: { amount: 10, currency: "divine" }, account: { name: "Seller#1" } },
              item: {
                name: "Armageddon Impaler",
                baseType: "Warmonger Bow",
                properties: [{ name: "[Quality]", type: 6, values: [["+20%", 1]] }],
                sockets: [{ group: 0 }, { group: 0 }],
                socketedItems: [{ typeLine: "Astrid's Creativity" }, { typeLine: "Perfect Iron Rune" }],
                runeMods: ["Can have 1 additional Crafted Modifier", "20% increased Physical Damage"],
                explicitMods: ["100% increased Physical Damage"],
                extended: { pdps: 440, dps: 440 },
              },
            },
          ],
        }),
        { status: 200 },
      );
    };

    const res = await searchTrade2({ category: "weapon.bow", limit: 1 }, { fetchImpl: mockFetch });
    expect(res.warnings.some((w) => /Armageddon Impaler: Locked socket trap.*Astrid's Creativity/i.test(w))).toBe(true);
    expect(res.warnings.some((w) => /Prefer trade_url over per-item direct_url/i.test(w))).toBe(true);
    for (const w of res.warnings) {
      expect(checkPoe2Copy(w).ok).toBe(true);
    }
  });

  it("uses the authoritative socket-bound rune registry across armour and weapons plus literal Socket-bound runeMods", () => {
    // 1. Boots with Uhtred's Sidereus (1 socket -> 1 locked, 0 free)
    const bootsUhtred = normalizeTrade2Item({
      id: "boots-uhtred",
      listing: { price: { amount: 5, currency: "divine" } },
      item: {
        name: "Gale Steps",
        baseType: "Velour Boots",
        sockets: [{ group: 0 }],
        socketedItems: [{ typeLine: "Uhtred's Sidereus", explicitMods: ["Can roll Chronomancy modifiers"] }],
        runeMods: ["Can roll Chronomancy modifiers"],
      },
    });
    expect(bootsUhtred.lockedSockets).toBe(1);
    expect(bootsUhtred.freeSockets).toBe(0);
    expect(bootsUhtred.lockedRuneNames).toEqual(["Uhtred's Sidereus"]);

    // 2. Gloves with Atziri's Soul Core of Alacrity (2 sockets -> 1 locked, 1 free)
    const glovesAtziri = normalizeTrade2Item({
      id: "gloves-atziri",
      listing: { price: { amount: 12, currency: "divine" } },
      item: {
        name: "Viper Grip",
        baseType: "Sirenscale Gloves",
        sockets: [{ group: 0 }, { group: 0 }],
        socketedItems: [
          {
            typeLine: "Atziri's Soul Core of Alacrity",
            explicitMods: [
              "1% increased Skill Speed for each Corrupted Item Equipped",
              "Corrupting will always result in change",
            ],
          },
          { typeLine: "Iron Rune" },
        ],
        runeMods: [
          "1% increased Skill Speed for each Corrupted Item Equipped",
          "Corrupting will always result in change",
        ],
      },
    });
    expect(glovesAtziri.lockedSockets).toBe(1);
    expect(glovesAtziri.freeSockets).toBe(1);
    expect(glovesAtziri.lockedRuneNames).toEqual(["Atziri's Soul Core of Alacrity"]);

    // 3. Mod-only detection (no socketedItems) for Kolr's Hunt, Cadigan's Epiphany, Uhtred, Atziri, Legacy
    const modOnlyCases: Array<{ baseType: string; sockets: number; runeMods: string[]; expectedName: string }> = [
      { baseType: "Velour Boots", sockets: 1, runeMods: ["Can roll Chronomancy modifiers"], expectedName: "Uhtred's Sidereus" },
      { baseType: "Sirenscale Gloves", sockets: 2, runeMods: ["Can roll Marksman modifiers"], expectedName: "Kolr's Hunt" },
      { baseType: "Sirenscale Gloves", sockets: 2, runeMods: ["Can roll Decay modifiers"], expectedName: "Katla's Gloom" },
      { baseType: "Ancestral Tiara", sockets: 2, runeMods: ["Can roll Berserking modifiers"], expectedName: "Vorana's Carnage" },
      { baseType: "Vile Robe", sockets: 2, runeMods: ["Can roll Soul modifiers"], expectedName: "Medved's Tending" },
      { baseType: "Warmonger Bow", sockets: 2, runeMods: ["Can roll Destruction modifiers"], expectedName: "Thrud's Might" },
      { baseType: "Sirenscale Gloves", sockets: 1, runeMods: ["Destroys all Augment Sockets on the item to create a Jewel Socket"], expectedName: "Cadigan's Epiphany" },
      { baseType: "Sirenscale Gloves", sockets: 2, runeMods: ["1% increased Skill Speed for each Corrupted Item Equipped"], expectedName: "Atziri's Soul Core of Alacrity" },
      { baseType: "Ancestral Tiara", sockets: 2, runeMods: ["1% increased Spirit for each Corrupted Item Equipped"], expectedName: "Atziri's Soul Core of Devotion" },
      { baseType: "Vile Robe", sockets: 2, runeMods: ["1% increased Maximum Life for each Corrupted Item Equipped"], expectedName: "Atziri's Soul Core of Vitality" },
      { baseType: "Velour Boots", sockets: 2, runeMods: ["+2% to Chaos Resistance for each Corrupted Item Equipped"], expectedName: "Atziri's Soul Core of Inoculation" },
      { baseType: "Warmonger Bow", sockets: 2, runeMods: ["Transforms all Cold and Lightning modifiers on the item into equivalent Fire modifiers"], expectedName: "Passion of Aldur" },
      { baseType: "Warmonger Bow", sockets: 2, runeMods: ["When socketed, transforms all Fire and Lightning modifiers to equivalent Cold modifiers"], expectedName: "Breath of Aldur" },
      { baseType: "Warmonger Bow", sockets: 2, runeMods: ["Transforms all Fire and Cold modifiers on the item into equivalent Lightning modifiers"], expectedName: "Ire of Aldur" },
      { baseType: "Warmonger Bow", sockets: 2, runeMods: ["Transforms all Fire, Cold and Lightning modifiers on the item into equivalent Chaos modifiers"], expectedName: "Betrayal of Aldur" },
      { baseType: "Ancestral Tiara", sockets: 2, runeMods: ["+50 to all Attributes"], expectedName: "Legacy of Greymake" },
      { baseType: "Brigand Mace", sockets: 2, runeMods: ["Maximum Quality is 40%"], expectedName: "Legacy of Serle's Grit" },
    ];
    for (const c of modOnlyCases) {
      const normalized = normalizeTrade2Item({
        id: `mod-only-${c.expectedName}`,
        listing: { price: { amount: 1, currency: "divine" } },
        item: {
          name: "Test Item",
          baseType: c.baseType,
          sockets: Array.from({ length: c.sockets }, () => ({ group: 0 })),
          runeMods: c.runeMods,
        },
      });
      expect(normalized.lockedSockets, c.expectedName).toBe(1);
      expect(normalized.freeSockets, c.expectedName).toBe(c.sockets - 1);
      expect(normalized.lockedRuneNames, c.expectedName).toEqual([c.expectedName]);
    }

    // 4. Name-only detection across armour & weapons (including Aldur & Legacy variants)
    for (const runeName of [
      "Kolr's Hunt",
      "Vorana's Carnage",
      "Thrud's Might",
      "Medved's Tending",
      "Katla's Gloom",
      "Serle's Triumph",
      "Astrid's Creativity",
      "Cadigan's Epiphany",
      "Passion of Aldur",
      "Breath of Aldur",
      "Ire of Aldur",
      "Betrayal of Aldur",
      "Legacy of Greymake",
      "Legacy of Eyes of the Runefather",
    ]) {
      const normalized = normalizeTrade2Item({
        id: `name-only-${runeName}`,
        listing: { price: { amount: 1, currency: "divine" } },
        item: {
          name: "Named Rune Item",
          baseType: "Sirenscale Gloves",
          sockets: [{ group: 0 }, { group: 0 }],
          socketedItems: [{ typeLine: runeName }],
        },
      });
      expect(normalized.lockedSockets, runeName).toBe(1);
      expect(normalized.freeSockets, runeName).toBe(1);
      expect(normalized.lockedRuneNames, runeName).toEqual([runeName]);
    }

    // 5. Literal "Socket-bound" in runeMods marks 1 socket locked with first socketed rune name or fallback label
    const literalWithName = normalizeTrade2Item({
      id: "literal-bound-named",
      listing: { price: { amount: 3, currency: "divine" } },
      item: {
        name: "Bound Gloves",
        baseType: "Sirenscale Gloves",
        sockets: [{ group: 0 }, { group: 0 }],
        socketedItems: [{ typeLine: "Unlisted Bound Augment" }],
        runeMods: ["Socket-bound"],
      },
    });
    expect(literalWithName.lockedSockets).toBe(1);
    expect(literalWithName.freeSockets).toBe(1);
    expect(literalWithName.lockedRuneNames).toEqual(["Unlisted Bound Augment"]);

    const literalAnonymous = normalizeTrade2Item({
      id: "literal-bound-anon",
      listing: { price: { amount: 3, currency: "divine" } },
      item: {
        name: "Bound Boots",
        baseType: "Velour Boots",
        sockets: [{ group: 0 }],
        runeMods: ["Socket-bound"],
      },
    });
    expect(literalAnonymous.lockedSockets).toBe(1);
    expect(literalAnonymous.freeSockets).toBe(0);
    expect(literalAnonymous.lockedRuneNames).toEqual(["Socket-bound rune"]);

    // 6. Does NOT double-count when both named bound rune and literal "Socket-bound" are present
    const literalNoDouble = normalizeTrade2Item({
      id: "literal-bound-no-double",
      listing: { price: { amount: 3, currency: "divine" } },
      item: {
        name: "Uhtred Boots",
        baseType: "Velour Boots",
        sockets: [{ group: 0 }, { group: 0 }],
        socketedItems: [{ typeLine: "Uhtred's Sidereus" }],
        runeMods: ["Can roll Chronomancy modifiers", "Socket-bound"],
      },
    });
    expect(literalNoDouble.lockedSockets).toBe(1);
    expect(literalNoDouble.freeSockets).toBe(1);
    expect(literalNoDouble.lockedRuneNames).toEqual(["Uhtred's Sidereus"]);
  });

  it("relaxTrade2QueryStatRanges preserves small integer floors (< 10) while relaxing integers >= 10 and floats", () => {
    const payload = {
      query: {
        stats: [
          {
            type: "and",
            filters: [
              { id: "explicit.stat_124131830", value: { min: 4 } }, // +4 to Level of all Spell Skills (preserve!)
              { id: "explicit.stat_681332047", value: { min: 10, max: 25 } }, // integer >= 10 (relax!)
              { id: "explicit.stat_731781020", value: { min: 1.5 } }, // float (relax!)
              { id: "explicit.stat_2923486259", value: { min: 20, weight: 2 } }, // weight preserved, min relaxed
            ],
          },
        ],
        filters: {
          equipment_filters: {
            filters: {
              ar: { min: 1 }, // sentinel integer < 10 (preserve!)
              dps: { min: 450 }, // integer >= 10 (relax!)
            },
          },
        },
      },
    };

    const relaxed = relaxTrade2QueryStatRanges(payload) as {
      query: {
        stats: Array<{ filters: Array<{ id: string; value?: Record<string, number> }> }>;
        filters: { equipment_filters: { filters: Record<string, Record<string, number>> } };
      };
    };
    const statFilters = relaxed.query.stats[0]!.filters;
    expect(statFilters[0]).toEqual({ id: "explicit.stat_124131830", value: { min: 4 } });
    expect(statFilters[1]).toEqual({ id: "explicit.stat_681332047" });
    expect(statFilters[2]).toEqual({ id: "explicit.stat_731781020" });
    expect(statFilters[3]).toEqual({ id: "explicit.stat_2923486259", value: { weight: 2 } });
    expect(relaxed.query.filters.equipment_filters.filters.ar).toEqual({ min: 1 });
    expect(relaxed.query.filters.equipment_filters.filters.dps).toEqual({});
  });

  it("consolidates unbounded elemental res/attributes before dropping weighted stats and scores pseudo_total_attributes", async () => {
    const sentBodies: Array<Record<string, unknown>> = [];
    const mockFetch: typeof fetch = async (input, init) => {
      const url = String(input);
      if (url.includes("/api/trade2/search/")) {
        sentBodies.push(JSON.parse(String(init?.body ?? "{}")));
        return new Response(JSON.stringify({ id: "Q_CONSOL", total: 1, result: ["id_c1"] }), { status: 200 });
      }
      if (url.includes("/api/trade2/fetch/")) {
        return new Response(
          JSON.stringify({
            result: [
              {
                id: "id_c1",
                listing: { price: { amount: 20, currency: "exalted", type: "~price" } },
                item: {
                  name: "Test Ring",
                  typeLine: "Gold Ring",
                  ilvl: 82,
                  explicitMods: ["+30% to Fire Resistance", "+25 to Strength", "+20 to Dexterity"],
                },
              },
            ],
          }),
          { status: 200 },
        );
      }
      return new Response("not found", { status: 404 });
    };

    const res = await searchTrade2(
      {
        league: "conquerors",
        category: "accessory.ring",
        weighted_stats: [
          { id: "explicit.stat_3372524247", weight: 1 },
          { id: "explicit.stat_4220027924", weight: 1 },
          { id: "explicit.stat_1671376347", weight: 1 },
          { id: "explicit.stat_4080418644", weight: 1 },
          { id: "explicit.stat_3261801346", weight: 1 },
          { id: "explicit.stat_3299347043", weight: 2 },
          { id: "explicit.stat_2923486259", weight: 1.5 },
          { id: "explicit.stat_3917489142", weight: 1.2 },
        ],
      },
      { fetchImpl: mockFetch, noCache: true, sleepImpl: async () => {} },
    );
    expect(res.total).toBe(1);
    const sentStats = (sentBodies[0] as { query: { stats: Array<{ type: string; filters: Array<{ id: string }> }> } }).query.stats;
    const countGroup = sentStats.find((g) => g.type === "count")!;
    expect(countGroup.filters.some((f) => f.id === "pseudo.pseudo_total_elemental_resistance")).toBe(true);
    expect(countGroup.filters.some((f) => f.id === "pseudo.pseudo_total_attributes")).toBe(true);
    expect(countGroup.filters.some((f) => f.id === "explicit.stat_3299347043")).toBe(true);

    const scored = scoreItemLocally(res.items[0]!, [{ id: "pseudo.pseudo_total_attributes", weight: 1 }]);
    expect(scored.weighted_score).toBe(45);
  });

  it("retries consolidated weighted query before dropping weights on signed-in complexity rejection", async () => {
    process.env.EXILE_MCP_POESESSID = "valid-session-token-for-consolidation-test";
    const sentBodies: Array<Record<string, unknown>> = [];
    const mockFetch: typeof fetch = async (input, init) => {
      const url = String(input);
      if (url.includes("/api/trade2/search/")) {
        const body = JSON.parse(String(init?.body ?? "{}"));
        sentBodies.push(body);
        if (sentBodies.length === 1) {
          return new Response(JSON.stringify({ error: { message: "Query is too complex" } }), { status: 400 });
        }
        return new Response(JSON.stringify({ id: "Q_CONSOL_OK", total: 0, result: [] }), { status: 200 });
      }
      return new Response("not found", { status: 404 });
    };

    try {
      const res = await searchTrade2(
        {
          league: "conquerors",
          category: "accessory.ring",
          weighted_stats: [
            { id: "explicit.stat_3372524247", weight: 1 },
            { id: "explicit.stat_4220027924", weight: 1 },
            { id: "explicit.stat_4080418644", weight: 1 },
            { id: "explicit.stat_3261801346", weight: 1 },
          ],
        },
        { fetchImpl: mockFetch, noCache: true, sleepImpl: async () => {} },
      );
      expect(sentBodies).toHaveLength(2);
      const retryStats = (sentBodies[1] as { query: { stats: Array<{ type: string; filters: Array<{ id: string }> }> } }).query.stats;
      expect(retryStats[0]?.type).toBe("weight");
      expect(retryStats[0]?.filters.map((f) => f.id)).toEqual([
        "pseudo.pseudo_total_elemental_resistance",
        "pseudo.pseudo_total_attributes",
      ]);
      expect(res.warnings.some((w) => /Consolidated unbounded elemental resistance\/attribute/i.test(w))).toBe(true);
    } finally {
      delete process.env.EXILE_MCP_POESESSID;
    }
  });

  it("scores dual-element resistance mods for both elements in local pseudo scoring", () => {
    const item = {
      name: "Dual Res Band",
      baseType: "Gold Ring",
      rarity: "Rare",
      price: { amount: 1, currency: "exalted" },
      implicits: [],
      fracturedMods: [],
      explicitMods: ["+15% to Fire and Cold Resistances"],
      desecratedMods: [],
      runeMods: [],
      ilvl: 82,
      corrupted: false,
      verified: true,
    } as Parameters<typeof scoreItemLocally>[0];
    const scored = scoreItemLocally(item, [{ id: "pseudo.pseudo_total_elemental_resistance", weight: 1 }]);
    expect(scored.weighted_score).toBe(30);
  });

  it("relaxTrade2QueryStatRangesSoft scales numeric min bounds down ~20% floored (min >= 1) and preserves max, weight, trade_filters, and small integers", () => {
    const payload = {
      query: {
        stats: [
          {
            type: "and",
            filters: [
              { id: "explicit.stat_124131830", value: { min: 4 } }, // small integer floor (< 10) preserved
              { id: "explicit.stat_681332047", value: { min: 15, max: 25 } }, // 15 * 0.8 = 12, max kept
              { id: "explicit.stat_731781020", value: { min: 1.5 } }, // floor(1.2) = 1
              { id: "explicit.stat_2923486259", value: { min: 23, weight: 2 } }, // floor(18.4) = 18, weight kept
              { id: "explicit.stat_3299347043", value: { max: 100 } }, // max-only untouched
            ],
          },
        ],
        filters: {
          equipment_filters: {
            filters: {
              ar: { min: 1 },
              dps: { min: 450, max: 600 },
            },
          },
          trade_filters: {
            filters: {
              price: { min: 10, max: 50 },
            },
          },
        },
      },
    };

    const soft = relaxTrade2QueryStatRangesSoft(payload) as {
      query: {
        stats: Array<{ filters: Array<{ id: string; value?: Record<string, number> }> }>;
        filters: {
          equipment_filters: { filters: Record<string, Record<string, number>> };
          trade_filters: { filters: Record<string, Record<string, number>> };
        };
      };
    };
    const statFilters = soft.query.stats[0]!.filters;
    expect(statFilters[0]).toEqual({ id: "explicit.stat_124131830", value: { min: 4 } });
    expect(statFilters[1]).toEqual({ id: "explicit.stat_681332047", value: { min: 12, max: 25 } });
    expect(statFilters[2]).toEqual({ id: "explicit.stat_731781020", value: { min: 1 } });
    expect(statFilters[3]).toEqual({ id: "explicit.stat_2923486259", value: { min: 18, weight: 2 } });
    expect(statFilters[4]).toEqual({ id: "explicit.stat_3299347043", value: { max: 100 } });
    expect(soft.query.filters.equipment_filters.filters.ar).toEqual({ min: 1 });
    expect(soft.query.filters.equipment_filters.filters.dps).toEqual({ min: 360, max: 600 });
    expect(soft.query.filters.trade_filters.filters.price).toEqual({ min: 10, max: 50 });
  });

  it("falls through from stat_ranges_soft to stat_ranges when softened bounds still return 0 listings", async () => {
    clearTrade2StatsCache();
    const sent: Array<{ query: { stats?: Array<{ filters: Array<{ value?: { min?: number } }> }> } }> = [];
    const mockFetch: typeof fetch = async (input, init) => {
      const url = urlOf(input);
      if (url.includes("/api/trade2/search/")) {
        const body = JSON.parse(String(init?.body));
        sent.push(body);
        if (sent.length <= 2) {
          return new Response(JSON.stringify({ id: `E${sent.length}`, total: 0, result: [] }), { status: 200 });
        }
        return new Response(JSON.stringify({ id: "RLX2", total: 1, result: ["r1"] }), { status: 200 });
      }
      return new Response(
        JSON.stringify({
          result: [{ id: "r1", listing: { price: { amount: 5, currency: "exalted" } }, item: { baseType: "Gold Ring" } }],
        }),
        { status: 200 },
      );
    };

    const res = await searchTrade2(
      { base_type: "Gold Ring", stats: [{ text: "#% increased Attack Speed", min: 20 }] },
      { fetchImpl: mockFetch, bypassCache: true, noCache: true, zeroResultRecovery: true, sleepImpl: async () => {} },
    );
    expect(sent).toHaveLength(3);
    expect(sent[0]?.query.stats?.[0]?.filters[0]?.value?.min).toBe(20);
    expect(sent[1]?.query.stats?.[0]?.filters[0]?.value?.min).toBe(16);
    expect(sent[2]?.query.stats?.[0]?.filters[0]?.value?.min).toBeUndefined();
    expect(res.recovery?.applied).toBe("stat_ranges");
    expect(res.recovery?.attempts).toEqual([
      { step: "stat_ranges_soft", total: 0 },
      { step: "stat_ranges", total: 1 },
    ]);
  });

  it("emits broad-search precision warnings above 500 listings and at the 10,000 cap", async () => {
    const makeFetch = (total: number): typeof fetch => async (input) => {
      const url = urlOf(input);
      if (url.includes("/api/trade2/search/")) {
        return new Response(JSON.stringify({ id: `B${total}`, total, result: ["id1"] }), { status: 200 });
      }
      return new Response(
        JSON.stringify({
          result: [{ id: "id1", listing: { price: { amount: 1, currency: "exalted" } }, item: { baseType: "Gold Ring" } }],
        }),
        { status: 200 },
      );
    };

    const ok = await searchTrade2(
      { category: "accessory.ring", limit: 1 },
      { fetchImpl: makeFetch(500), bypassCache: true, noCache: true, sleepImpl: async () => {} },
    );
    expect(ok.warnings.some((w) => /broad search/i.test(w))).toBe(false);

    const broad = await searchTrade2(
      { category: "accessory.ring", limit: 1 },
      { fetchImpl: makeFetch(1234), bypassCache: true, noCache: true, sleepImpl: async () => {} },
    );
    expect(broad.warnings.some((w) => /broad search returned 1,234 listings \(>500\)/i.test(w))).toBe(true);
    for (const w of broad.warnings) expect(checkPoe2Copy(w).ok).toBe(true);

    const capped = await searchTrade2(
      { category: "accessory.ring", limit: 1 },
      { fetchImpl: makeFetch(10_000), bypassCache: true, noCache: true, sleepImpl: async () => {} },
    );
    expect(capped.warnings.some((w) => /hit the 10,000\+ Trade2 listing cap/i.test(w))).toBe(true);
    for (const w of capped.warnings) expect(checkPoe2Copy(w).ok).toBe(true);
  });

  it("warns on rare Ruby/Sapphire/Emerald jewel searches requiring >=3 prefixes when <=2 results return", async () => {
    const makeJewelFetch = (total: number, baseType: string, recoverTo?: number): typeof fetch => {
      let calls = 0;
      return async (input) => {
        const url = urlOf(input);
        if (url.includes("/api/trade2/search/")) {
          calls++;
          if (calls === 1) {
            return new Response(
              JSON.stringify({ id: "JW1", total, result: total > 0 ? ["j1"] : [] }),
              { status: 200 },
            );
          }
          const nextTotal = recoverTo ?? 0;
          return new Response(
            JSON.stringify({ id: "JW2", total: nextTotal, result: nextTotal > 0 ? ["j1"] : [] }),
            { status: 200 },
          );
        }
        return new Response(
          JSON.stringify({
            result: [{ id: "j1", listing: { price: { amount: 2, currency: "divine" } }, item: { baseType } }],
          }),
          { status: 200 },
        );
      };
    };

    const ruby3Pre = await searchTrade2(
      {
        base_type: "Ruby",
        rarity: "rare",
        stats: [
          { text: "#% increased Fire Damage" },
          { text: "#% increased Area of Effect" },
          { text: "#% increased Armour" },
        ],
        limit: 1,
      },
      { fetchImpl: makeJewelFetch(1, "Ruby"), bypassCache: true, noCache: true, sleepImpl: async () => {} },
    );
    expect(
      ruby3Pre.warnings.some((w) => /rare Ruby jewels only roll 2 Prefixes \+ 2 Suffixes.*3 prefix modifiers.*\+1 Prefix Modifier allowed/i.test(w)),
    ).toBe(true);
    for (const w of ruby3Pre.warnings) expect(checkPoe2Copy(w).ok).toBe(true);

    // Still warns even when zero_result_recovery relaxes the 0-hit original query to many listings.
    resetTrade2RateLimitState();
    const sapphireRecovered = await searchTrade2(
      {
        base_type: "Sapphire",
        rarity: "rare",
        stats: [
          { text: "#% increased Cold Damage" },
          { text: "#% increased maximum Energy Shield" },
          { text: "#% increased Chaos Damage" },
        ],
        limit: 1,
      },
      {
        fetchImpl: makeJewelFetch(0, "Sapphire", 45),
        bypassCache: true,
        noCache: true,
        zeroResultRecovery: true,
        sleepImpl: async () => {},
      },
    );
    expect(
      sapphireRecovered.warnings.some((w) => /rare Sapphire jewels only roll 2 Prefixes \+ 2 Suffixes/i.test(w)),
    ).toBe(true);

    // Does NOT warn on 2 prefixes + 1 suffix (legal rare Emerald jewel).
    resetTrade2RateLimitState();
    const emeraldLegal = await searchTrade2(
      {
        base_type: "Emerald",
        rarity: "rare",
        stats: [
          { text: "#% increased Attack Damage" },
          { text: "#% increased Lightning Damage" },
          { text: "#% increased Attack Speed" },
        ],
        limit: 1,
      },
      { fetchImpl: makeJewelFetch(0, "Emerald"), bypassCache: true, noCache: true, sleepImpl: async () => {} },
    );
    expect(emeraldLegal.warnings.some((w) => /only roll 2 Prefixes \+ 2 Suffixes/i.test(w))).toBe(false);

    // Does NOT warn on unique jewels.
    resetTrade2RateLimitState();
    const uniqueRuby = await searchTrade2(
      {
        base_type: "Ruby",
        rarity: "unique",
        stats: [
          { text: "#% increased Fire Damage" },
          { text: "#% increased Area of Effect" },
          { text: "#% increased Armour" },
        ],
        limit: 1,
      },
      { fetchImpl: makeJewelFetch(1, "Ruby"), bypassCache: true, noCache: true, sleepImpl: async () => {} },
    );
    expect(uniqueRuby.warnings.some((w) => /only roll 2 Prefixes \+ 2 Suffixes/i.test(w))).toBe(false);
  });

  it("forwards equipment_filters and req_filters, preserves es.max=0/req_filters on relaxation, and excludes ES > 0 items post-fetch", async () => {
    const sentBodies: Array<Record<string, unknown>> = [];
    const fetchUrls: string[] = [];
    const listings: Record<string, unknown> = {
      id_siren: {
        id: "id_siren",
        listing: {
          price: { amount: 1, currency: "divine", type: "~price" },
          account: { name: "sellerA" },
        },
        item: {
          name: "Spirit Veil",
          baseType: "Sirenscale Gloves",
          rarity: "Rare",
          ilvl: 82,
          extended: { es: 112, ev: 0, ar: 0 },
          properties: [{ name: "Energy Shield", values: [["112", 1]], type: 18 }],
          requirements: [{ name: "Level", values: [["75", 0]], type: 62 }],
        },
      },
      id_cuffs: {
        id: "id_cuffs",
        listing: {
          price: { amount: 2, currency: "divine", type: "~price" },
          account: { name: "sellerB" },
        },
        item: {
          name: "Glyph Hand",
          baseType: "Runeforged Bound Cuffs",
          rarity: "Rare",
          ilvl: 81,
          extended: { ar: 160, es: 48, ev: 0 },
          properties: [
            { name: "Armour", values: [["160", 1]], type: 16 },
            { name: "Energy Shield", values: [["48", 1]], type: 18 },
          ],
          requirements: [{ name: "Level", values: [["72", 0]], type: 62 }],
        },
      },
      id_clean: {
        id: "id_clean",
        listing: {
          price: { amount: 3, currency: "divine", type: "~price" },
          account: { name: "sellerC" },
        },
        item: {
          name: "Iron Grip",
          baseType: "Titan Mitts",
          rarity: "Rare",
          ilvl: 82,
          extended: { ar: 210, es: 0, ev: 0 },
          properties: [{ name: "Armour", values: [["210", 1]], type: 16 }],
          requirements: [{ name: "Level", values: [["75", 0]], type: 62 }],
        },
      },
    };

    const mockFetch: typeof fetch = async (input, init) => {
      const url = String(input);
      if (url.includes("/api/trade2/search/")) {
        const body = JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>;
        sentBodies.push(body);
        // Simulate 0 results on the first strict query, then return mixed ES/clean listings on relaxation.
        if (sentBodies.length === 1) {
          return new Response(JSON.stringify({ id: "Q_EMPTY", total: 0, result: [] }), { status: 200 });
        }
        return new Response(
          JSON.stringify({ id: "Q_RELAXED", total: 3, result: ["id_siren", "id_cuffs", "id_clean"] }),
          { status: 200 },
        );
      }
      if (url.includes("/api/trade2/fetch/")) {
        fetchUrls.push(url);
        const idsPart = url.split("/api/trade2/fetch/")[1]?.split("?")[0] ?? "";
        const ids = decodeURIComponent(idsPart).split(",").filter(Boolean);
        return new Response(JSON.stringify({ result: ids.map((id) => listings[id]).filter(Boolean) }), {
          status: 200,
        });
      }
      throw new Error(`Unexpected URL: ${url}`);
    };

    resetTrade2RateLimitState();
    const res = await searchTrade2(
      {
        category: "armour.gloves",
        limit: 1,
        zero_result_recovery: true,
        // MCP-flattened shape from mergeTradeMapFiltersArg(args)
        equipment_filters: {
          filters: { ar: { min: 150 }, es: { max: 0 }, ev: { max: 0 } },
        },
        req_filters: {
          filters: { int: { max: 79 } },
        },
      },
      { fetchImpl: mockFetch, bypassCache: true, noCache: true, sleepImpl: async () => {} },
    );

    expect(sentBodies.length).toBeGreaterThanOrEqual(2);
    const initialFilters = (sentBodies[0]!.query as { filters: Record<string, { filters: Record<string, unknown> }> }).filters;
    expect(initialFilters.equipment_filters?.filters).toEqual({
      ar: { min: 150 },
      es: { max: 0 },
      ev: { max: 0 },
    });
    expect(initialFilters.req_filters?.filters).toEqual({ int: { max: 79 } });

    const relaxedFilters = (sentBodies[1]!.query as { filters: Record<string, { filters: Record<string, unknown> }> }).filters;
    expect(relaxedFilters.equipment_filters?.filters).toEqual({
      ar: { min: 120 },
      es: { max: 0 },
      ev: { max: 0 },
    });
    expect(relaxedFilters.req_filters?.filters).toEqual({ int: { max: 79 } });

    // Oversampled beyond limit=1 so excluding ES > 0 items still returns the clean item.
    expect(fetchUrls[0]).toContain("id_siren,id_cuffs,id_clean");
    expect(res.items.map((item) => item.baseType)).toEqual(["Titan Mitts"]);
    expect(
      res.warnings.some(
        (w) =>
          /Excluded 2 listing\(s\) with ES > 0 despite equipment_filters\.es\.max = 0/i.test(w) &&
          w.includes("Spirit Veil (112 ES)") &&
          w.includes("Glyph Hand (48 ES)"),
      ),
    ).toBe(true);
  });

  it("excludes ES > 0 items when flat max_es: 0 or nested filters.equipment_filters.filters.es.max = 0 is passed", async () => {
    const sentBodies: Array<Record<string, unknown>> = [];
    const mockFetch: typeof fetch = async (input, init) => {
      const url = String(input);
      if (url.includes("/api/trade2/search/")) {
        sentBodies.push(JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>);
        return new Response(JSON.stringify({ id: "Q_ES0", total: 2, result: ["id_es", "id_ok"] }), { status: 200 });
      }
      if (url.includes("/api/trade2/fetch/")) {
        return new Response(
          JSON.stringify({
            result: [
              {
                id: "id_es",
                listing: { price: { amount: 1, currency: "exalted" }, account: { name: "a" } },
                item: {
                  name: "",
                  baseType: "Sirenscale Gloves",
                  ilvl: 80,
                  properties: [{ name: "Energy Shield", values: [["95", 0]], type: 18 }],
                },
              },
              {
                id: "id_ok",
                listing: { price: { amount: 2, currency: "exalted" }, account: { name: "b" } },
                item: {
                  name: "",
                  baseType: "Steel Plate Gauntlets",
                  ilvl: 80,
                  extended: { ar: 180 },
                },
              },
            ],
          }),
          { status: 200 },
        );
      }
      throw new Error(`Unexpected URL: ${url}`);
    };

    resetTrade2RateLimitState();
    const nested = await searchTrade2(
      {
        category: "armour.gloves",
        limit: 5,
        filters: {
          equipment_filters: { filters: { ar: { min: 150 }, es: { max: 0 }, ev: { max: 0 } } },
          req_filters: { filters: { int: { max: 79 } } },
        },
      },
      { fetchImpl: mockFetch, bypassCache: true, noCache: true, sleepImpl: async () => {} },
    );
    expect(
      (sentBodies[0]!.query as { filters: Record<string, { filters: Record<string, unknown> }> }).filters
        .equipment_filters?.filters,
    ).toEqual({ ar: { min: 150 }, es: { max: 0 }, ev: { max: 0 } });
    expect(
      (sentBodies[0]!.query as { filters: Record<string, { filters: Record<string, unknown> }> }).filters
        .req_filters?.filters,
    ).toEqual({ int: { max: 79 } });
    expect(nested.items.map((item) => item.baseType)).toEqual(["Steel Plate Gauntlets"]);
    expect(nested.warnings.some((w) => w.includes("Sirenscale Gloves (95 ES)"))).toBe(true);

    resetTrade2RateLimitState();
    const flat = await searchTrade2(
      { category: "armour.gloves", max_es: 0, limit: 5 },
      { fetchImpl: mockFetch, bypassCache: true, noCache: true, sleepImpl: async () => {} },
    );
    expect(flat.items.map((item) => item.baseType)).toEqual(["Steel Plate Gauntlets"]);
  });

  it("filters granted skills and gems out of socketedRunes/runeMods while keeping real augments (Bug #3)", async () => {
    // (a) 0-socket Empyrean Needle Khanda with minimal granted skill "Blood Pool"
    const khandaMinimal = normalizeTrade2Item({
      id: "khanda0",
      listing: { price: { amount: 25, currency: "divine" } },
      item: {
        name: "Empyrean Needle",
        baseType: "Khanda",
        sockets: [],
        fracturedMods: ["Trigger Blood Pool when your Sand Disks expire"],
        socketedItems: [
          {
            typeLine: "Blood Pool",
            baseType: "",
            explicitMods: ["Creates a pool of blood dealing chaos damage"],
          },
        ],
      },
    })!;
    expect(khandaMinimal.sockets).toBe(0);
    expect(khandaMinimal.socketedRunes).toBeUndefined();
    expect(khandaMinimal.runeMods).toBeUndefined();
    expect(khandaMinimal.grantedSkills).toEqual(["Blood Pool"]);

    // (b) 2-socket weapon mixing granted skills/gems with real Runes, Soul Cores, Idols, Talismans, and named socket-bound augments
    const mixed = normalizeTrade2Item({
      id: "mixed2",
      listing: { price: { amount: 12, currency: "divine" } },
      item: {
        name: "Mixed Augment Blade",
        baseType: "Khanda",
        sockets: [{ group: 0 }, { group: 0 }],
        socketedItems: [
          {
            name: "Blood Pool",
            typeLine: "Blood Pool",
            frameType: 4,
            properties: [{ name: "Level", values: [["18", 0]] }, { name: "Cast Time", values: [["0.50 sec", 0]] }],
            explicitMods: ["Should not leak into runeMods"],
          },
          {
            typeLine: "Blood Pool",
            support: false,
            colour: "S",
            gemEffects: [{ id: "blood_pool" }],
          },
          {
            typeLine: "Pierce II",
            support: true,
            explicitMods: ["Pierces 2 additional targets"],
          },
          {
            typeLine: "Rune Blast",
            secDescrText: "Unleashes runic energy in an area.",
            explicitMods: ["Deals spell damage"],
          },
          {
            typeLine: "Idol of Wrath",
            frameType: 4,
            properties: [{ name: "Mana Cost", values: [["25", 0]] }],
          },
          {
            typeLine: "Perfect Iron Rune",
            frameType: 5,
            secDescrText: "Place into an empty Rune Socket in a Weapon.",
            explicitMods: ["20% increased Physical Damage"],
          },
          {
            typeLine: "Soul Core of Jiquani",
            explicitMods: ["+10% to Chaos Resistance"],
          },
          {
            typeLine: "Bat Idol",
            explicitMods: ["+20% to Fire Resistance"],
          },
          {
            typeLine: "Fox Talisman",
            explicitMods: ["+15 to Dexterity"],
          },
          {
            typeLine: "Aldur's Legacy",
            explicitMods: ["+1 to Level of all Skill Gems"],
          },
        ],
      },
    })!;
    expect(mixed.socketedRunes).toEqual([
      "Perfect Iron Rune",
      "Soul Core of Jiquani",
      "Bat Idol",
      "Fox Talisman",
      "Aldur's Legacy",
    ]);
    expect(mixed.runeMods).toEqual([
      "20% increased Physical Damage",
      "+10% to Chaos Resistance",
      "+20% to Fire Resistance",
      "+15 to Dexterity",
      "+1 to Level of all Skill Gems",
    ]);
    expect(mixed.grantedSkills).toEqual(["Blood Pool", "Pierce II", "Rune Blast", "Idol of Wrath"]);

    // (c) 0-socket item with a known augment name still preserves the augment
    const zeroSocketIdol = normalizeTrade2Item({
      id: "zeroIdol",
      listing: { price: { amount: 1, currency: "divine" } },
      item: {
        baseType: "Khanda",
        sockets: [],
        socketedItems: [
          { typeLine: "Soul Core of Jiquani", explicitMods: ["+10% to Chaos Resistance"] },
          { typeLine: "Astrid's Creativity", explicitMods: ["Can have 1 additional Crafted Modifier"] },
        ],
      },
    })!;
    expect(zeroSocketIdol.socketedRunes).toEqual(["Soul Core of Jiquani", "Astrid's Creativity"]);
    expect(zeroSocketIdol.grantedSkills).toBeUndefined();

    // (d) searchTrade2 returns clean socketedRunes/grantedSkills and omits grantedSkills when absent
    const mockFetch: typeof fetch = async (input) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
      if (url.includes("/api/trade2/search/")) {
        return new Response(JSON.stringify({ id: "KHANDA1", total: 2, result: ["k1", "k2"] }), { status: 200 });
      }
      return new Response(
        JSON.stringify({
          result: [
            {
              id: "k1",
              listing: { price: { amount: 25, currency: "divine" }, account: { name: "Seller#1" } },
              item: {
                name: "Empyrean Needle",
                baseType: "Khanda",
                sockets: [],
                fracturedMods: ["Trigger Blood Pool when your Sand Disks expire"],
                socketedItems: [{ typeLine: "Blood Pool" }],
              },
            },
            {
              id: "k2",
              listing: { price: { amount: 10, currency: "divine" }, account: { name: "Seller#2" } },
              item: {
                name: "Clean Khanda",
                baseType: "Khanda",
                sockets: [{ group: 0 }],
                socketedItems: [{ typeLine: "Perfect Iron Rune", explicitMods: ["20% increased Physical Damage"] }],
              },
            },
          ],
        }),
        { status: 200 },
      );
    };

    const res = await searchTrade2(
      { base_type: "Khanda", limit: 2 },
      { fetchImpl: mockFetch, bypassCache: true, noCache: true, sleepImpl: async () => {} },
    );
    expect(res.items[0]!.socketedRunes).toBeUndefined();
    expect(res.items[0]!.grantedSkills).toEqual(["Blood Pool"]);
    expect(res.items[1]!.socketedRunes).toEqual(["Perfect Iron Rune"]);
    expect(res.items[1]!.runeMods).toEqual(["20% increased Physical Damage"]);
    expect("grantedSkills" in res.items[1]!).toBe(false);
  });

  it("sends multi-domain count(min: 1) OR-groups offline without hitting /data/stats and softens bounds consistently", async () => {
    const sentBodies: Array<{ query: { stats: Array<{ type: string; value?: { min?: number }; filters: Array<{ id: string; value?: { min?: number } }> }> } }> = [];
    const calledUrls: string[] = [];

    const mockFetch: typeof fetch = async (input, init) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
      calledUrls.push(url);
      if (url.includes("/api/trade2/search/")) {
        sentBodies.push(JSON.parse(String(init?.body ?? "{}")));
        return new Response(JSON.stringify({ id: "MD1", total: 0, result: [] }), { status: 200 });
      }
      return new Response(JSON.stringify({ result: [] }), { status: 200 });
    };

    // 1. Flag mod auto-expands across explicit + fractured with zero /data/stats fetch
    await searchTrade2(
      { category: "weapon.onesword", stats: ["Your Sand Disks are Vampiric"] },
      { fetchImpl: mockFetch, noCache: true, bypassCache: true, zeroResultRecovery: false },
    );
    expect(calledUrls.some((u) => u.includes("/data/stats"))).toBe(false);
    expect(sentBodies[0]?.query.stats).toEqual([
      {
        type: "count",
        value: { min: 1 },
        filters: [
          { id: "explicit.stat_2092597503" },
          { id: "fractured.stat_2092597503" },
        ],
      },
    ]);

    // 2. Numeric mod with any_mod_source: true expands across explicit/fractured/crafted/desecrated
    await searchTrade2(
      {
        category: "armour.boots",
        any_mod_source: true,
        stats: [{ text: "#% increased Skill Effect Duration", min: 30 }],
      },
      { fetchImpl: mockFetch, noCache: true, bypassCache: true, zeroResultRecovery: false },
    );
    expect(calledUrls.some((u) => u.includes("/data/stats"))).toBe(false);
    expect(sentBodies[1]?.query.stats).toEqual([
      {
        type: "count",
        value: { min: 1 },
        filters: [
          { id: "explicit.stat_3377888098", value: { min: 30 } },
          { id: "fractured.stat_3377888098", value: { min: 30 } },
          { id: "crafted.stat_3377888098", value: { min: 30 } },
          { id: "desecrated.stat_3377888098", value: { min: 30 } },
        ],
      },
    ]);

    // Soft relaxation keeps all 4 domains aligned at floor(30 * 0.8) = 24
    const softened = relaxTrade2QueryStatRangesSoft(sentBodies[1] as unknown as Record<string, unknown>) as {
      query: { stats: Array<{ type: string; value?: { min?: number }; filters: Array<{ id: string; value?: { min?: number } }> }> };
    };
    expect(softened.query.stats).toEqual([
      {
        type: "count",
        value: { min: 1 },
        filters: [
          { id: "explicit.stat_3377888098", value: { min: 24 } },
          { id: "fractured.stat_3377888098", value: { min: 24 } },
          { id: "crafted.stat_3377888098", value: { min: 24 } },
          { id: "desecrated.stat_3377888098", value: { min: 24 } },
        ],
      },
    ]);

    // 3. Explicit domain prefix stays pinned in live POST body
    await searchTrade2(
      { any_mod_source: true, stats: ["fractured.stat_2092597503"] },
      { fetchImpl: mockFetch, noCache: true, bypassCache: true, zeroResultRecovery: false },
    );
    expect(sentBodies[2]?.query.stats).toEqual([
      { type: "and", filters: [{ id: "fractured.stat_2092597503" }] },
    ]);
  });

  it("auto-collapses multi-domain OR-groups on HTTP 400 complexity limit and detects expired POESESSID without leaking it", async () => {
    const fakeToken = "expired_session_secret_9876543210";
    const prevSess = process.env.EXILE_MCP_POESESSID;
    process.env.EXILE_MCP_POESESSID = fakeToken;
    invalidateTrade2SessionCache();

    const sentBodies: Array<Record<string, unknown>> = [];
    const sentCookies: Array<string | null> = [];
    const mockFetch: typeof fetch = async (input, init) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
      const headers = new Headers(init?.headers);
      if (url.includes("/api/trade2/search/")) {
        sentCookies.push(headers.get("cookie"));
        const body = JSON.parse(String(init?.body ?? "{}"));
        sentBodies.push(body);
        if (sentBodies.length === 1) {
          return new Response(
            JSON.stringify({
              error: {
                code: 2,
                message:
                  "Query is too complex. Please reduce the amount of filters used. Logging in will increase this limit.",
              },
            }),
            { status: 400, headers: { "content-type": "application/json" } },
          );
        }
        return new Response(
          JSON.stringify({ id: "BOOTS_COLLAPSED_1", total: 1, result: ["boot1"] }),
          { status: 200, headers: { "content-type": "application/json" } },
        );
      }
      if (url.includes("/api/trade2/fetch/")) {
        sentCookies.push(headers.get("cookie"));
        return new Response(
          JSON.stringify({
            result: [
              {
                id: "boot1",
                listing: { price: { amount: 2, currency: "divine" }, account: { name: "BootSeller#1" } },
                item: {
                  name: "Swift Treads",
                  baseType: "Velour Boots",
                  ilvl: 82,
                  explicitMods: ["30% increased Movement Speed", "30% increased Skill Effect Duration"],
                },
              },
            ],
          }),
          { status: 200, headers: { "content-type": "application/json" } },
        );
      }
      return new Response("Not Found", { status: 404 });
    };

    try {
      const res = await searchTrade2(
        {
          category: "armour.boots",
          rarity: "rare",
          corrupted: false,
          max_price: "5 div",
          any_mod_source: true,
          stats: [
            { text: "#% increased Movement Speed", min: 30 },
            { text: "#% increased Skill Effect Duration", min: 30 },
          ],
        },
        { fetchImpl: mockFetch, noCache: true, bypassCache: true, sleepImpl: async () => {}, zeroResultRecovery: false },
      );

      // Retried once with collapsed explicit-only filters inside a single `and` group, preserving non-stat filters
      expect(sentBodies).toHaveLength(2);
      const firstStats = (sentBodies[0]!.query as { stats: Array<{ type: string; filters: Array<{ id: string }> }> }).stats;
      expect(firstStats.every((g) => g.type === "count" && g.filters.length >= 2)).toBe(true);

      const retryQuery = sentBodies[1]!.query as {
        stats: Array<{ type: string; filters: Array<{ id: string; value?: { min?: number } }> }>;
        filters: Record<string, unknown>;
      };
      expect(retryQuery.stats).toHaveLength(1);
      expect(retryQuery.stats[0]!.type).toBe("and");
      expect(retryQuery.stats[0]!.filters.every((f) => f.id.startsWith("explicit."))).toBe(true);
      expect(retryQuery.stats[0]!.filters).toHaveLength(2);
      expect(retryQuery.filters).toEqual((sentBodies[0]!.query as { filters: Record<string, unknown> }).filters);

      // Dead cookie was sent on attempt 1, NOT sent on retry or /fetch, and marked invalid
      expect(sentCookies[0]).toBe(`POESESSID=${fakeToken}`);
      expect(sentCookies[1]).toBeNull();
      expect(sentCookies[2]).toBeNull();
      expect(isTrade2SessionMarkedInvalid(`POESESSID=${fakeToken}`)).toBe(true);
      expect(getTrade2SessionCookie()).toBeNull();

      // Returns listings, accurate retried trade_url, and both warnings without leaking any cookie bytes
      expect(res.total).toBe(1);
      expect(res.items).toHaveLength(1);
      expect(res.trade_url).toContain("BOOTS_COLLAPSED_1");
      expect(res.warnings.some((w) => /multi-domain OR-groups/i.test(w) && /compact explicit filters/i.test(w))).toBe(true);
      expect(res.warnings.some((w) => /EXILE_MCP_POESESSID was rejected\/expired by GGG/i.test(w))).toBe(true);
      expect(JSON.stringify(res)).not.toContain(fakeToken);
    } finally {
      if (prevSess !== undefined) process.env.EXILE_MCP_POESESSID = prevSess;
      else delete process.env.EXILE_MCP_POESESSID;
      invalidateTrade2SessionCache();
    }
  });

  it("collapses multi-domain OR-groups anonymously without emitting expired-session warning and keeps any_stats OR semantics", async () => {
    invalidateTrade2SessionCache();
    const prevSess = process.env.EXILE_MCP_POESESSID;
    delete process.env.EXILE_MCP_POESESSID;

    // Unit check: any_stats keeps type:"count" OR semantics while collapsing domains
    const anyPayload = {
      query: {
        stats: [
          {
            type: "count",
            value: { min: 1 },
            filters: [
              { id: "explicit.stat_111", value: { min: 10 } },
              { id: "fractured.stat_111", value: { min: 10 } },
              { id: "explicit.stat_222", value: { min: 20 } },
              { id: "desecrated.stat_222", value: { min: 20 } },
            ],
          },
        ],
      },
    };
    expect(collapseMultiDomainStatGroups(anyPayload)).toEqual({
      query: {
        stats: [
          {
            type: "count",
            value: { min: 1 },
            filters: [
              { id: "explicit.stat_111", value: { min: 10 } },
              { id: "explicit.stat_222", value: { min: 20 } },
            ],
          },
        ],
      },
    });
    // Unit check: same-domain count groups (e.g. timeless seeds) return null (untouched)
    expect(
      collapseMultiDomainStatGroups({
        query: {
          stats: [
            {
              type: "count",
              value: { min: 1 },
              filters: [
                { id: "explicit.stat_999", value: { min: 100, max: 100 } },
                { id: "explicit.stat_999", value: { min: 200, max: 200 } },
              ],
            },
          ],
        },
      }),
    ).toBeNull();
    // Unit check: complexity matcher catches "reduce the amount of filters"
    expect(
      isTrade2ComplexityError(new Error("Please reduce the amount of filters used.")),
    ).toBe(true);

    let attempts = 0;
    const mockFetch: typeof fetch = async (input) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
      if (url.includes("/api/trade2/search/")) {
        attempts++;
        if (attempts === 1) {
          return new Response(
            JSON.stringify({
              error: { message: "Query is too complex. Please reduce the amount of filters used. Logging in will increase this limit." },
            }),
            { status: 400 },
          );
        }
        return new Response(JSON.stringify({ id: "ANON_OK", total: 0, result: [] }), { status: 200 });
      }
      return new Response(JSON.stringify({ result: [] }), { status: 200 });
    };

    try {
      const res = await searchTrade2(
        {
          category: "armour.boots",
          any_mod_source: true,
          stats: [
            { text: "#% increased Movement Speed", min: 30 },
            { text: "#% increased Skill Effect Duration", min: 30 },
          ],
        },
        { fetchImpl: mockFetch, noCache: true, bypassCache: true, sleepImpl: async () => {}, zeroResultRecovery: false },
      );
      expect(attempts).toBe(2);
      expect(res.warnings.some((w) => /compact explicit filters/i.test(w))).toBe(true);
      expect(res.warnings.some((w) => /rejected\/expired/i.test(w))).toBe(false);
    } finally {
      if (prevSess !== undefined) process.env.EXILE_MCP_POESESSID = prevSess;
    }
  });

  it("retries HTTP 401 in-request with a fresh OS keyring POESESSID before falling back to anonymous", async () => {
    const expiredEnvToken = "expired_env_cookie_1234567890";
    const freshKeyringToken = "fresh_keyring_cookie_0987654321";
    const prevSess = process.env.EXILE_MCP_POESESSID;
    process.env.EXILE_MCP_POESESSID = expiredEnvToken;
    mockLoadPoesessid.mockReset();
    mockLoadPoesessid.mockReturnValue(freshKeyringToken);
    invalidateTrade2SessionCache();

    const sentCookies: Array<string | null> = [];
    const sentBodies: Array<{ query?: { stats?: Array<{ type?: string }> } }> = [];
    const mockFetch: typeof fetch = async (input, init) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
      const headers = new Headers(init?.headers);
      if (url.includes("/api/trade2/search/")) {
        const cookie = headers.get("cookie");
        sentCookies.push(cookie);
        sentBodies.push(JSON.parse(String(init?.body ?? "{}")));
        if (cookie === `POESESSID=${expiredEnvToken}`) {
          return new Response(JSON.stringify({ error: { code: 8, message: "Unauthorized" } }), { status: 401 });
        }
        return new Response(JSON.stringify({ id: "KEYRING_RETRY_OK", total: 1, result: ["item1"] }), { status: 200 });
      }
      if (url.includes("/api/trade2/fetch/")) {
        sentCookies.push(headers.get("cookie"));
        return new Response(
          JSON.stringify({
            result: [
              {
                id: "item1",
                listing: { price: { amount: 4, currency: "divine" }, account: { name: "Seller#9" } },
                item: { name: "Krangled Treads", baseType: "Velour Boots", ilvl: 82 },
              },
            ],
          }),
          { status: 200 },
        );
      }
      return new Response("Not Found", { status: 404 });
    };

    try {
      const res = await searchTrade2(
        {
          category: "armour.boots",
          weighted_stats: [
            { text: "#% increased Movement Speed", weight: 2 },
            { text: "#% increased Skill Effect Duration", weight: 1 },
          ],
        },
        { fetchImpl: mockFetch, noCache: true, bypassCache: true, sleepImpl: async () => {}, zeroResultRecovery: false },
      );

      // Attempt 1 uses expired env cookie; attempt 2 switches to fresh keyring cookie and keeps full weighted query; /fetch also uses keyring cookie
      expect(sentCookies).toEqual([
        `POESESSID=${expiredEnvToken}`,
        `POESESSID=${freshKeyringToken}`,
        `POESESSID=${freshKeyringToken}`,
      ]);
      expect(sentBodies[1]?.query?.stats?.some((g) => g.type === "weight")).toBe(true);
      expect(isTrade2SessionMarkedInvalid(`POESESSID=${expiredEnvToken}`)).toBe(true);
      expect(isTrade2SessionMarkedInvalid(`POESESSID=${freshKeyringToken}`)).toBe(false);
      expect(getTrade2SessionCookie()).toBe(`POESESSID=${freshKeyringToken}`);
      expect(res.total).toBe(1);
      expect(res.trade_url).toContain("KEYRING_RETRY_OK");
      expect(res.warnings.some((w) => /retried using fallback OS keyring session/i.test(w))).toBe(true);
      expect(JSON.stringify(res)).not.toContain(expiredEnvToken);
      expect(JSON.stringify(res)).not.toContain(freshKeyringToken);
    } finally {
      mockLoadPoesessid.mockReset();
      mockLoadPoesessid.mockReturnValue(null);
      if (prevSess !== undefined) process.env.EXILE_MCP_POESESSID = prevSess;
      else delete process.env.EXILE_MCP_POESESSID;
      invalidateTrade2SessionCache();
    }
  });

  it("marks both env and fallback keyring cookies invalid when both return 401/403 and falls back anonymously", async () => {
    const expiredEnvToken = "expired_env_both_1234567890";
    const expiredKeyringToken = "expired_ring_both_0987654321";
    const prevSess = process.env.EXILE_MCP_POESESSID;
    process.env.EXILE_MCP_POESESSID = expiredEnvToken;
    mockLoadPoesessid.mockReset();
    mockLoadPoesessid.mockReturnValue(expiredKeyringToken);
    invalidateTrade2SessionCache();

    const sentCookies: Array<string | null> = [];
    const mockFetch: typeof fetch = async (input, init) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
      const headers = new Headers(init?.headers);
      if (url.includes("/api/trade2/search/")) {
        const cookie = headers.get("cookie");
        sentCookies.push(cookie);
        if (cookie === `POESESSID=${expiredEnvToken}`) {
          return new Response(JSON.stringify({ error: { code: 8, message: "Unauthorized" } }), { status: 401 });
        }
        if (cookie === `POESESSID=${expiredKeyringToken}`) {
          return new Response(JSON.stringify({ error: { code: 8, message: "Forbidden" } }), { status: 403 });
        }
        return new Response(JSON.stringify({ id: "ANON_FALLBACK_OK", total: 1, result: ["anon1"] }), { status: 200 });
      }
      if (url.includes("/api/trade2/fetch/")) {
        sentCookies.push(headers.get("cookie"));
        return new Response(
          JSON.stringify({
            result: [
              {
                id: "anon1",
                listing: { price: { amount: 2, currency: "divine" }, account: { name: "Anon#1" } },
                item: { name: "Fallback Boots", baseType: "Velour Boots", ilvl: 80 },
              },
            ],
          }),
          { status: 200 },
        );
      }
      return new Response("Not Found", { status: 404 });
    };

    try {
      const res = await searchTrade2(
        { category: "armour.boots", limit: 1 },
        { fetchImpl: mockFetch, noCache: true, bypassCache: true, sleepImpl: async () => {}, zeroResultRecovery: false },
      );

      expect(sentCookies).toEqual([
        `POESESSID=${expiredEnvToken}`,
        `POESESSID=${expiredKeyringToken}`,
        null,
        null,
      ]);
      expect(isTrade2SessionMarkedInvalid(`POESESSID=${expiredEnvToken}`)).toBe(true);
      expect(isTrade2SessionMarkedInvalid(`POESESSID=${expiredKeyringToken}`)).toBe(true);
      expect(getTrade2SessionCookie()).toBeNull();
      expect(res.total).toBe(1);
      expect(res.trade_url).toContain("ANON_FALLBACK_OK");
      expect(res.warnings.some((w) => /fallback OS keyring POESESSID session.*searched anonymously/i.test(w))).toBe(true);
      expect(JSON.stringify(res)).not.toContain(expiredEnvToken);
      expect(JSON.stringify(res)).not.toContain(expiredKeyringToken);
    } finally {
      mockLoadPoesessid.mockReset();
      mockLoadPoesessid.mockReturnValue(null);
      if (prevSess !== undefined) process.env.EXILE_MCP_POESESSID = prevSess;
      else delete process.env.EXILE_MCP_POESESSID;
      invalidateTrade2SessionCache();
    }
  });

  it("expands nested option.options on explicit.stat_448592698 from live /api/trade2/data/stats", async () => {
    clearTrade2StatsCache();
    clearTrade2SearchCache();
    const sentBodies: Array<{ query: { stats: Array<{ filters: Array<{ id: string; value?: { min?: number } }> }> } }> = [];
    const mockFetch: typeof fetch = async (input, init) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
      if (url.includes("/api/trade2/data/stats")) {
        return new Response(
          JSON.stringify({
            result: [
              {
                id: "explicit",
                label: "Explicit",
                entries: [
                  {
                    id: "explicit.stat_448592698",
                    text: "+# to Level of all # Skills",
                    option: {
                      options: [
                        { id: 9991, text: "Test Comet Surge" },
                      ],
                    },
                  },
                ],
              },
            ],
          }),
          { status: 200, headers: { "content-type": "application/json" } },
        );
      }
      if (url.includes("/api/trade2/search/")) {
        sentBodies.push(JSON.parse(String(init?.body ?? "{}")));
        return new Response(JSON.stringify({ id: "POB_NESTED_OK", total: 0, result: [] }), { status: 200 });
      }
      return new Response("Not Found", { status: 404 });
    };

    try {
      const res = await searchTrade2(
        {
          unique_name: "Prism of Belief",
          stats: [{ text: "+# to Level of all Test Comet Surge Skills", min: 2 }],
        },
        { fetchImpl: mockFetch, noCache: true, bypassCache: true, zeroResultRecovery: false },
      );
      expect(res.unresolved_stats).toEqual([]);
      expect(sentBodies[0]?.query.stats[0]?.filters).toEqual([
        { id: "explicit.stat_448592698|9991", value: { min: 2 } },
      ]);
    } finally {
      clearTrade2StatsCache();
      clearTrade2SearchCache();
    }
  });

  it("explains explicit.stat_448592698 option-table miss and suggests real skill options when searching Prism of Belief for Sand of the Dunes", async () => {
    clearTrade2StatsCache();
    clearTrade2SearchCache();
    const mockFetch: typeof fetch = async (input) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
      if (url.includes("/api/trade2/data/stats")) {
        return new Response(JSON.stringify({ result: [] }), { status: 200 });
      }
      throw new Error(`Unexpected search request: ${url}`);
    };

    try {
      await expect(
        searchTrade2(
          {
            unique_name: "Prism of Belief",
            stats: [{ text: "+# to Level of all Sand of the Dunes Skills", min: 1 }],
          },
          { fetchImpl: mockFetch, noCache: true, bypassCache: true, zeroResultRecovery: false },
        ),
      ).rejects.toThrow(/explicit\.stat_448592698[\s\S]*Sand(?:\s+Scour|blast)/i);
    } finally {
      clearTrade2StatsCache();
      clearTrade2SearchCache();
    }
  });

  it("surfaces rare jewel impossible explicit flat elemental resistance warning even on total: 0", async () => {
    const mockFetch: typeof fetch = async (input) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
      if (url.includes("/api/trade2/search/")) {
        return new Response(JSON.stringify({ id: "RUBY_ZERO", total: 0, result: [] }), { status: 200 });
      }
      return new Response("Not Found", { status: 404 });
    };

    const res = await searchTrade2(
      {
        base_type: "Ruby",
        rarity: "rare",
        stats: [{ text: "+#% to all Elemental Resistances", min: 10 }],
      },
      { fetchImpl: mockFetch, noCache: true, bypassCache: true, zeroResultRecovery: false },
    );
    expect(res.total).toBe(0);
    expect(
      res.warnings.some(
        (w) =>
          /rare Ruby jewel/i.test(w) &&
          /corrupted-enchant-only/i.test(w) &&
          /enchant\.stat_2901986750/.test(w) &&
          /explicit\.stat_4095671657/.test(w),
      ),
    ).toBe(true);
    for (const w of res.warnings) expect(checkPoe2Copy(w).ok).toBe(true);
  });

  it("forwards trade_filters.account.input and req_filters.lvl.max on signed-in searches and preserves them across zero-result recovery (#397)", async () => {
    const prevSess = process.env.EXILE_MCP_POESESSID;
    process.env.EXILE_MCP_POESESSID = "valid_session_token_for_397_test";
    invalidateTrade2SessionCache();
    resetTrade2RateLimitState();

    const sentHeaders: Array<Headers> = [];
    const sentBodies: Array<Record<string, unknown>> = [];
    const mockFetch: typeof fetch = async (input, init) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
      if (url.includes("/api/trade2/search/")) {
        sentHeaders.push(new Headers(init?.headers));
        sentBodies.push(JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>);
        if (sentBodies.length === 1) {
          return new Response(JSON.stringify({ id: "ACC_ZERO", total: 0, result: [] }), { status: 200 });
        }
        return new Response(JSON.stringify({ id: "ACC_HIT", total: 1, result: ["item_1"] }), { status: 200 });
      }
      if (url.includes("/api/trade2/fetch/")) {
        return new Response(
          JSON.stringify({
            result: [
              {
                id: "item_1",
                listing: {
                  price: { amount: 15, currency: "exalted" },
                  account: { name: "SellerOne#1234" },
                },
                item: {
                  name: "",
                  baseType: "Dualstring Bow",
                  ilvl: 52,
                  requirements: [{ name: "Level", values: [["44", 0]] }],
                },
              },
            ],
          }),
          { status: 200 },
        );
      }
      throw new Error(`Unexpected URL: ${url}`);
    };

    try {
      const res = await searchTrade2(
        {
          category: "weapon.bow",
          min_dps: 300,
          filters: {
            trade_filters: {
              filters: {
                account: { input: "SellerOne#1234" },
              },
            },
            req_filters: {
              filters: {
                lvl: { min: 10, max: 50 },
              },
            },
          },
          zero_result_recovery: true,
        },
        { fetchImpl: mockFetch, noCache: true, bypassCache: true, sleepImpl: async () => {} },
      );

      expect(sentHeaders[0]?.get("cookie")).toBe("POESESSID=valid_session_token_for_397_test");
      expect(sentBodies.length).toBeGreaterThanOrEqual(2);
      for (const body of sentBodies) {
        const filters = (body.query as { filters: Record<string, { filters: Record<string, unknown> }> }).filters;
        expect(filters.trade_filters?.filters.account).toEqual({ input: "SellerOne#1234" });
        expect(filters.req_filters?.filters.lvl).toEqual({ min: 10, max: 50 });
      }
      expect(res.items[0]?.account).toBe("SellerOne#1234");
      expect(res.trade_url).toContain("/ACC_HIT");
      const relaxedFilters = (
        res.recovery?.relaxed_query?.query as { filters?: Record<string, { filters?: Record<string, unknown> }> } | undefined
      )?.filters;
      expect(relaxedFilters?.trade_filters?.filters?.account).toEqual({ input: "SellerOne#1234" });
      expect(relaxedFilters?.req_filters?.filters?.lvl).toEqual({ min: 10, max: 50 });
    } finally {
      if (prevSess === undefined) delete process.env.EXILE_MCP_POESESSID;
      else process.env.EXILE_MCP_POESESSID = prevSess;
      invalidateTrade2SessionCache();
    }
  });

  it("emits clear POESESSID guidance when an anonymous account-filtered search hits code 2 complexity limit (#397)", async () => {
    const prevSess = process.env.EXILE_MCP_POESESSID;
    delete process.env.EXILE_MCP_POESESSID;
    invalidateTrade2SessionCache();
    resetTrade2RateLimitState();

    const mockFetch: typeof fetch = async (input) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
      if (url.includes("/api/trade2/search/")) {
        return new Response(
          JSON.stringify({
            error: {
              code: 2,
              message:
                "Query is too complex. Please reduce the amount of filters you have applied. Logging in will increase this limit.",
            },
          }),
          { status: 400, headers: { "content-type": "application/json" } },
        );
      }
      throw new Error(`Unexpected URL: ${url}`);
    };

    try {
      let caught: Error | null = null;
      try {
        await searchTrade2(
          { filters: { account: "SellerOne#1234" } },
          { fetchImpl: mockFetch, noCache: true, bypassCache: true, sleepImpl: async () => {} },
        );
      } catch (err) {
        caught = err instanceof Error ? err : new Error(String(err));
      }
      expect(caught).toBeInstanceOf(Trade2RequestError);
      expect(caught?.message).toContain("SellerOne#1234");
      expect(caught?.message).toContain("exile-mcp auth login");
      expect(caught?.message).toContain("EXILE_MCP_POESESSID");
      expect(caught?.message).toContain("https://www.pathofexile.com/trade2/search/poe2/");
      expect((caught as Trade2RequestError).fallbackUrl).toContain("SellerOne%231234");
      expect(checkPoe2Copy(caught?.message ?? "").ok).toBe(true);
    } finally {
      if (prevSess === undefined) delete process.env.EXILE_MCP_POESESSID;
      else process.env.EXILE_MCP_POESESSID = prevSess;
      invalidateTrade2SessionCache();
    }
  });
});
