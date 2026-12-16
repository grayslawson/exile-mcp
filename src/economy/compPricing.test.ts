import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { parsePoe2Item } from "../crafting/parser.js";
import { createExileMcpMcpHandler } from "../mcp/server.js";
import { conversionConsistent, loadRealQuestionPack, recordedTrade2Fetch, runRealQuestionEval } from "../eval/real.js";
import { clearExchangeRateCache } from "../trade/exchange.js";
import { clearTrade2SearchCache, resetTrade2RateLimitState } from "../trade/search.js";
import { priceItemWithComps, summarizeCompPrices } from "./compPricing.js";
import { pricePoe2Item, summarizeResistances } from "./pricing.js";

const pack = loadRealQuestionPack();
const RING = pack.fixtures.goldRing;
const trade = (fetchImpl: typeof fetch) => ({ fetchImpl, bypassCache: true, sleepImpl: async () => {} });

beforeEach(() => {
  clearTrade2SearchCache();
  clearExchangeRateCache();
  resetTrade2RateLimitState();
});
afterEach(() => {
  delete process.env.EXILE_MCP_POESESSID;
});

describe("Gold Ring regression (Morbid Coil)", () => {
  it("parses implicit, desecrated and crafted mods into the right buckets", () => {
    const item = parsePoe2Item(RING);
    expect(item.implicits).toEqual(["11% increased Rarity of Items found"]);
    expect(item.explicits).not.toContain("11% increased Rarity of Items found");
    expect(item.desecrated).toEqual(["+13% to all Elemental Resistances"]);
    expect(item.craftedMods).toEqual(["+18% to Chaos Resistance"]);
  });

  it("totals resistances with all-elemental counted x3 and chaos separate", () => {
    const r = summarizeResistances(["+36(36-40)% to Fire Resistance", "+13(12-14)% to all Elemental Resistances", "+18(16-19)% to Chaos Resistance"]);
    expect(r).toMatchObject({ fire: 49, cold: 13, lightning: 13, elemental: 75, chaos: 18, total: 93 });
    expect(summarizeResistances(["+20% to Fire and Cold Resistances"])).toMatchObject({ fire: 20, cold: 20, elemental: 40 });
    expect(pricePoe2Item({ item_text: RING }).totalResistance).toBe(93);
  });

  it("never prints a chaos 'equivalent' that contradicts the rate", () => {
    const withRate = pricePoe2Item({ item_text: RING, divine_in_exalted: 100, chaos_per_divine: 20 });
    expect(withRate.recommendedStartPrice).toMatch(/chaos \(~\d+ ex, ~[\d.]+ div at 1 div = 20 chaos = 100 ex\)/);
    expect(conversionConsistent(withRate.recommendedStartPrice)).toBe(true);
    const noRate = pricePoe2Item({ item_text: RING });
    expect(noRate.recommendedStartPrice).not.toMatch(/chaos|equivalent/);
    expect(noRate.estimatedMinChaos).toBeNull();
  });

  it("prices from live comps with quartiles, outlier removal, comp link and consistent conversion", async () => {
    const out = await priceItemWithComps({ item_text: RING, liveComps: true, trade: trade(recordedTrade2Fetch(pack)) });
    expect(out.pricingMethod).toBe("live_comps");
    expect(out.totalResistance).toBe(93);
    expect(out.comps.outliersRemoved).toBe(1); // the 2 div listing
    expect(out.comps.chaos!.median).toBeGreaterThanOrEqual(10);
    expect(out.comps.chaos!.median).toBeLessThanOrEqual(20);
    expect(out.compSearchUrl).toContain("QRECORDEDGOLDRING");
    expect(out.tradeSearchUrl).toBe(out.compSearchUrl);
    expect(out.comps.levels[0]!.stats.join("|")).toContain("total elemental resistance");
    expect(out.estimatedMaxEx).toBeLessThan(130);
    expect(conversionConsistent(out.recommendedStartPrice)).toBe(true);
    expect(out.recommendedStartPrice).toContain("1 div = 20 chaos = 100 ex");
  });

  it("relaxes the query progressively when comps are few", async () => {
    const base = recordedTrade2Fetch(pack);
    const bodies: any[] = [];
    const f = (async (input: string | URL | Request, init?: RequestInit) => {
      const url = String(input);
      if (url.includes("/search/")) {
        bodies.push(JSON.parse(String(init?.body)));
        if (bodies.length < 3) return new Response(JSON.stringify({ id: "Q0", total: 0, result: [] }), { status: 200 });
      }
      return base(input, init);
    }) as typeof fetch;
    const out = await priceItemWithComps({ item_text: RING, liveComps: true, trade: trade(f) });
    expect(out.pricingMethod).toBe("live_comps");
    expect(out.comps.usedLevel).toBe(2);
    const minOf = (b: any) => b.query.stats[0].filters.find((x: any) => x.id === "pseudo.pseudo_total_elemental_resistance").value.min;
    expect(minOf(bodies[0])).toBeGreaterThan(minOf(bodies[1]));
    expect(minOf(bodies[1])).toBeGreaterThan(minOf(bodies[2]));
  });

  it("falls back honestly (low confidence, no contradicting equivalent) when comps are insufficient", async () => {
    const base = recordedTrade2Fetch(pack);
    const f = (async (input: string | URL | Request, init?: RequestInit) =>
      String(input).includes("/search/") ? new Response(JSON.stringify({ id: "Q0", total: 0, result: [] }), { status: 200 }) : base(input, init)) as typeof fetch;
    const out = await priceItemWithComps({ item_text: RING, liveComps: true, trade: trade(f) });
    expect(out.pricingMethod).toBe("heuristic_fallback");
    expect(out.confidence).toBe("low");
    expect(out.totalResistance).toBeGreaterThan(0);
    expect(out.compSearchUrl).toBeNull();
    expect(conversionConsistent(out.recommendedStartPrice)).toBe(true);
  });

  it("falls back without chaos figures when the exchange is unavailable", async () => {
    const f = (async () => new Response("down", { status: 500 })) as typeof fetch;
    const out = await priceItemWithComps({ item_text: RING, liveComps: true, trade: trade(f) });
    expect(out.pricingMethod).toBe("heuristic_fallback");
    expect(out.comps.fallbackReason).toMatch(/rates unavailable/);
    expect(out.recommendedStartPrice).not.toMatch(/chaos/);
  });

  it("honours liveComps:false without touching the network", async () => {
    const f = (async () => {
      throw new Error("network used");
    }) as typeof fetch;
    const out = await priceItemWithComps({ item_text: RING, liveComps: false, trade: trade(f) });
    expect(out.pricingMethod).toBe("heuristic_fallback");
  });

  it("summarizes quartiles and drops Tukey outliers", () => {
    const s = summarizeCompPrices([8, 10, 11, 12, 13, 15, 16, 18, 400]);
    expect(s.removed).toBe(1);
    expect(s.median).toBe(12.5);
  });
});

describe("EXILE_MCP_POESESSID", () => {
  const SECRET = "0123456789abcdef0123456789abcdef";

  it("sends the cookie on Trade2 search, fetch and exchange only, and never leaks it", async () => {
    process.env.EXILE_MCP_POESESSID = SECRET;
    const base = recordedTrade2Fetch(pack);
    const seen: Array<{ url: string; cookie: string | null }> = [];
    const f = (async (input: string | URL | Request, init?: RequestInit) => {
      seen.push({ url: String(input), cookie: new Headers(init?.headers).get("cookie") });
      return base(input, init);
    }) as typeof fetch;
    const out = await priceItemWithComps({ item_text: RING, liveComps: true, trade: trade(f) });
    expect(seen.some((s) => s.url.includes("/exchange/"))).toBe(true);
    expect(seen.some((s) => s.url.includes("/search/"))).toBe(true);
    expect(seen.some((s) => s.url.includes("/fetch/"))).toBe(true);
    for (const s of seen) expect(s.cookie).toBe(`POESESSID=${SECRET}`);
    expect(JSON.stringify(out)).not.toContain(SECRET);
  });

  it("stays anonymous without the env var or with a malformed value", async () => {
    for (const v of [undefined, "bad value;x=1"]) {
      if (v) process.env.EXILE_MCP_POESESSID = v;
      const base = recordedTrade2Fetch(pack);
      const cookies: Array<string | null> = [];
      const f = (async (input: string | URL | Request, init?: RequestInit) => {
        cookies.push(new Headers(init?.headers).get("cookie"));
        return base(input, init);
      }) as typeof fetch;
      await priceItemWithComps({ item_text: RING, liveComps: true, trade: trade(f) });
      expect(cookies.length).toBeGreaterThan(0);
      expect(cookies.every((c) => c === null)).toBe(true);
    }
  });
});

describe("real-question evals", () => {
  it("passes every active case with zero pending cases", async () => {
    const r = await runRealQuestionEval();
    expect(r.failed).toBe(0);
    expect(r.passed).toBe(12);
    expect(r.pending).toBe(0);
    expect(r.total).toBe(12);
    expect(r.results.find((x) => x.id === "helmet-subterfuge-mask")?.status).toBe("pass");
    for (const id of [
      "craft-crimson-copper-ilvl82",
      "craft-weapon-essence-on-ring",
      "craft-plan-no-impossible-annul",
      "mechanics-quiver-flat-ele",
      "boss-readiness-xesht",
      "meta-snapshot-auto-peers",
    ]) {
      expect(r.results.find((x) => x.id === id)?.status, id).toBe("pass");
    }
  });
});

describe("poe2_price_item MCP tool", () => {
  it("uses live comps through the handler and honours live_comps:false", async () => {
    const handle = createExileMcpMcpHandler({ liveComps: true, tradeFetchImpl: recordedTrade2Fetch(pack) });
    const call = async (args: Record<string, unknown>) => {
      const res = await handle({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "poe2_price_item", arguments: { item_text: RING, ...args } } });
      return JSON.parse((res!.result as { content: Array<{ text: string }> }).content[0]!.text);
    };
    expect((await call({})).pricingMethod).toBe("live_comps");
    expect((await call({ live_comps: false })).pricingMethod).toBe("heuristic_fallback");
  });
});
