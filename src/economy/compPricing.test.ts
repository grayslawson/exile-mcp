import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { parsePoe2Item } from "../crafting/parser.js";
import { checkPoe2Copy } from "../knowledge/glossary.js";
import { createExileMcpMcpHandler } from "../mcp/server.js";
import { conversionConsistent, loadRealQuestionPack, recordedTrade2Fetch, runRealQuestionEval } from "../eval/real.js";
import { clearExchangeRateCache, fetchExchangeRates } from "../trade/exchange.js";
import { clearTrade2SearchCache, resetTrade2RateLimitState } from "../trade/search.js";
import {
  buildCompStats,
  clearCompPriceCache,
  combineDuplicateModLines,
  priceItemWithComps,
  robustCompFloor,
  summarizeCompPrices,
} from "./compPricing.js";
import {
  assessCleanCraftingBase,
  extractItemHeaderMetrics,
  formatWholeDivineOrChaosPrice,
  isExceptionalSocketsForClass,
  normalizeValueAt20Quality,
  pricePoe2Item,
  summarizeResistances,
} from "./pricing.js";
import {
  clearTrade2DynamicStatsRegistry,
  registerTrade2DynamicStats,
  resolveTrade2StatId,
} from "../trade/url.js";

const pack = loadRealQuestionPack();
const RING = pack.fixtures.goldRing;
const trade = (fetchImpl: typeof fetch) => ({ fetchImpl, bypassCache: true, sleepImpl: async () => {} });

beforeEach(() => {
  clearTrade2SearchCache();
  clearExchangeRateCache();
  clearCompPriceCache();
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
    expect(conversionConsistent(out.recommendedStartPrice!)).toBe(true);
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

  it("returns no_live_comps with null ranges, compSearchUrl, and emptyReason when comps are zero (default strict mode)", async () => {
    const base = recordedTrade2Fetch(pack);
    const f = (async (input: string | URL | Request, init?: RequestInit) =>
      String(input).includes("/search/") ? new Response(JSON.stringify({ id: "Q0", total: 0, result: [] }), { status: 200 }) : base(input, init)) as typeof fetch;
    const out = await priceItemWithComps({ item_text: RING, liveComps: true, trade: trade(f) });
    expect(out.pricingMethod).toBe("heuristic_fallback");
    expect(out.priceStatus).toBe("no_live_comps");
    expect(out.priceSource).toBe("none");
    expect(out.emptyReason).toBe("zero_listings");
    expect(out.confidence).toBe("low");
    expect(out.totalResistance).toBeGreaterThan(0);
    expect(out.estimatedMinEx).toBeNull();
    expect(out.estimatedMaxEx).toBeNull();
    expect(out.estimatedMinDiv).toBeNull();
    expect(out.estimatedMaxDiv).toBeNull();
    expect(out.estimatedMinChaos).toBeNull();
    expect(out.estimatedMaxChaos).toBeNull();
    expect(out.recommendedStartPrice).toBeNull();
    expect(out.tierBand).toBeNull();
    expect(out.compSearchUrl).toBeTruthy();
    expect(out.comps.listings).toEqual([]);
    expect(out.keyMods.length).toBeGreaterThan(0);
    expect(out.heuristicEstimate).toBeUndefined();

    // Explicit opt-in heuristic guess still works and is tagged heuristic / low confidence.
    const guess = await priceItemWithComps({ item_text: RING, liveComps: true, allowHeuristicGuess: true, trade: trade(f) });
    expect(guess.priceStatus).toBe("no_live_comps");
    expect(guess.priceSource).toBe("heuristic");
    expect(guess.confidence).toBe("low");
    expect(guess.estimatedMaxEx).not.toBeNull();
    expect(conversionConsistent(guess.recommendedStartPrice!)).toBe(true);
  });

  it("returns no_live_comps with exchange_unavailable when the exchange is down", async () => {
    const f = (async () => new Response("down", { status: 500 })) as typeof fetch;
    const out = await priceItemWithComps({ item_text: RING, liveComps: true, trade: trade(f) });
    expect(out.pricingMethod).toBe("heuristic_fallback");
    expect(out.priceStatus).toBe("no_live_comps");
    expect(out.priceSource).toBe("none");
    expect(out.emptyReason).toBe("exchange_unavailable");
    expect(out.estimatedMinChaos).toBeNull();
    expect(out.estimatedMaxChaos).toBeNull();
    expect(out.recommendedStartPrice).toBeNull();
    expect(out.compSearchUrl).toBeTruthy();
    expect(out.comps.fallbackReason).toMatch(/rates unavailable/);
  });

  it("honours liveComps:false without touching the network", async () => {
    const f = (async () => {
      throw new Error("network used");
    }) as typeof fetch;
    const out = await priceItemWithComps({ item_text: RING, liveComps: false, trade: trade(f) });
    expect(out.pricingMethod).toBe("heuristic_fallback");
    expect(out.priceStatus).toBe("no_live_comps");
    expect(out.priceSource).toBe("none");
    expect(out.emptyReason).toBe("live_disabled");
    expect(out.estimatedMaxDiv).toBeNull();
    expect(out.compSearchUrl).toBeTruthy();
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

describe("live-item comp pricing regressions", () => {
  const TEMPEST_VEIL = [
    "Item Class: Helmets",
    "Rarity: Rare",
    "Tempest Veil",
    "Twilight Tiara",
    "--------",
    "Quality: +20% (augmented)",
    "Energy Shield: 448 (augmented)",
    "--------",
    "Item Level: 82",
    "--------",
    "+45 to maximum Energy Shield",
    "110% increased Energy Shield",
    "+32% to Fire Resistance",
    "16% reduced Attribute Requirements",
    "--------",
    "Corrupted",
  ].join("\n");

  const GRIM_PALM = [
    "Item Class: Gloves",
    "Rarity: Rare",
    "Grim Palm",
    "Polished Bracers",
    "--------",
    "Quality: +20% (augmented)",
    "Armour: 185 (augmented)",
    "Evasion Rating: 185 (augmented)",
    "--------",
    "Item Level: 82",
    "--------",
    "Adds 21 to 37 Cold Damage to Attacks",
    "Adds 3 to 53 Lightning Damage to Attacks (fractured)",
    "16% increased Attack Speed",
    "Gain Deflection Rating equal to 22% of Evasion Rating",
    "16% reduced Attribute Requirements",
    "--------",
    "Fractured Item",
  ].join("\n");

  const WOE_KNUCKLE = [
    "Item Class: Rings",
    "Rarity: Rare",
    "Woe Knuckle",
    "Amethyst Ring",
    "--------",
    "Item Level: 82",
    "--------",
    "+19% to Chaos Resistance (implicit)",
    "--------",
    "Adds 22 to 38 Cold Damage to Attacks",
    "Adds 4 to 68 Lightning Damage to Attacks",
    "+42 to Strength",
    "+38 to Dexterity",
    "--------",
    "Fractured Item",
  ].join("\n");

  const makeMockTradeFetch = (
    searchBodies: any[],
    opts?: {
      emptyUntilLevel?: number;
      chaosPerDiv?: number;
      chaosPerEx?: number;
      exPerDiv?: number;
      listings?: Array<{ amount: number; currency: string }>;
    },
  ): typeof fetch => {
    const cpd = opts?.chaosPerDiv ?? 30.5;
    const cpe = opts?.chaosPerEx ?? 0.13;
    const epd = opts?.exPerDiv ?? 235;
    const listings = opts?.listings ?? [
      { amount: 12, currency: "divine" },
      { amount: 14, currency: "divine" },
      { amount: 15, currency: "divine" },
      { amount: 16, currency: "divine" },
      { amount: 18, currency: "divine" },
    ];
    return (async (input: string | URL | Request, init?: RequestInit) => {
      const url = String(input);
      if (url.includes("/api/trade2/exchange/")) {
        const body = JSON.parse(String(init?.body ?? "{}"));
        const have = body?.query?.have?.[0];
        const want = body?.query?.want?.[0];
        if (have === "chaos" && want === "divine") {
          return new Response(JSON.stringify({ result: { o1: { listing: { offers: [{ exchange: { currency: "chaos", amount: cpd }, item: { currency: "divine", amount: 1 } }] } } } }), { status: 200 });
        }
        if (have === "chaos" && want === "exalted") {
          return new Response(JSON.stringify({ result: { o1: { listing: { offers: [{ exchange: { currency: "chaos", amount: cpe }, item: { currency: "exalted", amount: 1 } }] } } } }), { status: 200 });
        }
        if (have === "exalted" && want === "divine") {
          return new Response(JSON.stringify({ result: { o1: { listing: { offers: [{ exchange: { currency: "exalted", amount: epd }, item: { currency: "divine", amount: 1 } }] } } } }), { status: 200 });
        }
      }
      if (url.includes("/api/trade2/search/")) {
        const body = JSON.parse(String(init?.body ?? "{}"));
        searchBodies.push(body);
        if (opts?.emptyUntilLevel != null && searchBodies.length <= opts.emptyUntilLevel) {
          return new Response(JSON.stringify({ id: `Q${searchBodies.length}`, total: 0, result: [] }), { status: 200 });
        }
        const ids = listings.map((_, i) => `item_${i}`);
        return new Response(JSON.stringify({ id: `Q${searchBodies.length}`, total: ids.length, result: ids }), { status: 200 });
      }
      if (url.includes("/api/trade2/fetch/")) {
        const result = listings.map((price, i) => ({
          id: `item_${i}`,
          listing: { price: { amount: price.amount, currency: price.currency, type: "~price" }, indexed: "2026-01-01T00:00:00Z", account: { name: `acc_${i}` } },
          item: { name: "Mock", typeLine: "Mock", ilvl: 82, properties: [], explicitMods: [] },
        }));
        return new Response(JSON.stringify({ result }), { status: 200 });
      }
      return new Response("not found", { status: 404 });
    }) as typeof fetch;
  };

  it("strips item-state footers like Fractured Item, Corrupted, Mirrored, Sanctified from explicits", () => {
    for (const footer of ["Fractured Item", "Corrupted", "Twice Corrupted", "Mirrored", "Sanctified", "Split"]) {
      const parsed = parsePoe2Item(`${GRIM_PALM.replace(/Fractured Item$/, footer)}`);
      expect(parsed.explicits).not.toContain(footer);
    }
    expect(parsePoe2Item(TEMPEST_VEIL).corrupted).toBe(true);
    expect(parsePoe2Item(TEMPEST_VEIL).explicits).not.toContain("Corrupted");
    expect(parsePoe2Item(GRIM_PALM).fractured).toBe(true);
    expect(parsePoe2Item(GRIM_PALM).explicits).not.toContain("Fractured Item");
  });

  it("Tempest Veil (448 ES corrupted Twilight Tiara) passes min_es and corrupted:true across relaxation levels", async () => {
    const bodies: any[] = [];
    const out = await priceItemWithComps({
      item_text: TEMPEST_VEIL,
      liveComps: true,
      trade: trade(makeMockTradeFetch(bodies, { emptyUntilLevel: 2, listings: [{ amount: 2.5, currency: "divine" }, { amount: 3, currency: "divine" }, { amount: 3.2, currency: "divine" }] })),
    });
    expect(out.pricingMethod).toBe("live_comps");
    expect(out.comps.usedLevel).toBe(2);
    // Level 0-1: 90% of 448 = 403; Level 2: 85% of 448 = 380
    expect(bodies[0].query.filters.equipment_filters.filters.es.min).toBe(403);
    expect(bodies[1].query.filters.equipment_filters.filters.es.min).toBe(403);
    expect(bodies[2].query.filters.equipment_filters.filters.es.min).toBe(380);
    expect(bodies[0].query.filters.misc_filters.filters.corrupted.option).toBe("true");
    expect(bodies[2].query.filters.misc_filters.filters.corrupted.option).toBe("true");
  });

  it("Grim Palm keeps BOTH Cold and fractured Lightning damage in level-0 with average-based min and filters fluff mods", async () => {
    const bodies: any[] = [];
    const out = await priceItemWithComps({
      item_text: GRIM_PALM,
      liveComps: true,
      trade: trade(makeMockTradeFetch(bodies)),
    });
    expect(out.pricingMethod).toBe("live_comps");
    expect(out.comps.levels[0]!.error).toBeUndefined();
    const filters0: Array<{ id: string; value?: { min?: number } }> = bodies[0].query.stats[0].filters;
    expect(filters0.length).toBeGreaterThanOrEqual(4);
    // Cold (21+37)/2 = 29 -> floor(29 * 0.85) = 24; Lightning (3+53)/2 = 28 -> floor(28 * 0.85) = 23
    const mins = filters0.map((f) => f.value?.min);
    expect(mins).toContain(24);
    expect(mins).toContain(23);
    // Fluff mod "16% reduced Attribute Requirements" must not be sent
    expect(out.comps.levels[0]!.stats.join("|")).not.toMatch(/Attribute Requirements/i);
    // Defences on gloves also included
    expect(bodies[0].query.filters.equipment_filters.filters.ar.min).toBe(Math.floor(185 * 0.9));
    expect(bodies[0].query.filters.equipment_filters.filters.ev.min).toBe(Math.floor(185 * 0.9));
  });

  it("Woe Knuckle includes double-T1 flat Cold + Lightning (average min) and dual-attribute pseudo", async () => {
    const bodies: any[] = [];
    const out = await priceItemWithComps({
      item_text: WOE_KNUCKLE,
      liveComps: true,
      trade: trade(makeMockTradeFetch(bodies)),
    });
    expect(out.pricingMethod).toBe("live_comps");
    const filters0: Array<{ id: string; value?: { min?: number } }> = bodies[0].query.stats[0].filters;
    // Cold (22+38)/2 = 30 -> floor(30 * 0.85) = 25; Lightning (4+68)/2 = 36 -> floor(36 * 0.85) = 30
    const mins = filters0.map((f) => f.value?.min);
    expect(mins).toContain(25);
    expect(mins).toContain(30);
    expect(filters0.some((f) => f.id === "pseudo.pseudo_total_attributes")).toBe(true);
  });

  it("fixes exaltedPerDivine vs chaosPerDivine conflation when chaos>exalted returns 1", async () => {
    const bodies: any[] = [];
    const out = await priceItemWithComps({
      item_text: WOE_KNUCKLE,
      liveComps: true,
      trade: trade(makeMockTradeFetch(bodies, { chaosPerDiv: 30.5, chaosPerEx: 1, exPerDiv: 235 })),
    });
    expect(out.pricingMethod).toBe("live_comps");
    expect(out.comps.rates?.chaosPerDivine).toBe(30.5);
    expect(out.comps.rates?.exaltedPerDivine).toBe(235);
    expect(out.comps.rates?.chaosPerExalted).toBeCloseTo(30.5 / 235, 4);
    expect(out.divineInExalted).toBe(235);
  });

  it("drops exact base on L1 before relaxing stats and rejects diluted L2 floods", async () => {
    const bodies: any[] = [];
    let searchIdx = 0;
    const f = (async (input: string | URL | Request, init?: RequestInit) => {
      const url = String(input);
      if (url.includes("/exchange/")) {
        const body = JSON.parse(String(init?.body ?? "{}"));
        const have = body.query?.have?.[0];
        const want = body.query?.want?.[0];
        if (have === "chaos" && want === "divine") {
          return new Response(
            JSON.stringify({ result: { a: { listing: { offers: [{ exchange: { amount: 30, currency: "chaos" }, item: { amount: 1, currency: "divine" } }] } } } }),
            { status: 200 },
          );
        }
        if (have === "exalted" && want === "divine") {
          return new Response(
            JSON.stringify({ result: { a: { listing: { offers: [{ exchange: { amount: 200, currency: "exalted" }, item: { amount: 1, currency: "divine" } }] } } } }),
            { status: 200 },
          );
        }
        return new Response(
          JSON.stringify({ result: { a: { listing: { offers: [{ exchange: { amount: 0.15, currency: "chaos" }, item: { amount: 1, currency: "exalted" } }] } } } }),
          { status: 200 },
        );
      }
      if (url.includes("/search/")) {
        bodies.push(JSON.parse(String(init?.body ?? "{}")));
        const idx = searchIdx++;
        if (idx === 0) return new Response(JSON.stringify({ id: "QL0", total: 2, result: ["l0a", "l0b"] }), { status: 200 });
        if (idx === 1) return new Response(JSON.stringify({ id: "QL1", total: 2, result: ["l1a", "l1b"] }), { status: 200 });
        return new Response(
          JSON.stringify({ id: "QL2", total: 208, result: ["l2a", "l2b", "l2c", "l2d", "l2e", "l2f"] }),
          { status: 200 },
        );
      }
      if (url.includes("/fetch/")) {
        if (url.includes("l0a") || url.includes("l1a")) {
          return new Response(
            JSON.stringify({
              result: [
                { id: "a", listing: { price: { amount: 25, currency: "divine" } }, item: { name: "High A" } },
                { id: "b", listing: { price: { amount: 35, currency: "divine" } }, item: { name: "High B" } },
              ],
            }),
            { status: 200 },
          );
        }
        return new Response(
          JSON.stringify({
            result: [1, 2, 3, 4, 5, 6].map((n) => ({
              id: `c${n}`,
              listing: { price: { amount: 2, currency: "divine" } },
              item: { name: `Cheap ${n}` },
            })),
          }),
          { status: 200 },
        );
      }
      return new Response("not found", { status: 404 });
    }) as typeof fetch;

    const out = await priceItemWithComps({ item_text: WOE_KNUCKLE, liveComps: true, trade: trade(f) });
    expect(out.priceSource).toBe("live_comps");
    expect(bodies[0].query.type).toBe("Amethyst Ring");
    expect(bodies[1].query.type).toBeUndefined();
    expect(out.comps.usedLevel).toBeLessThanOrEqual(1);
    expect(out.priceStatus).toBe("thin_market");
    expect(out.emptyReason).toBe("thin_comps");
    expect(out.comps.listings.length).toBeGreaterThanOrEqual(2);
    expect(out.estimatedMinDiv).toBeNull();
  });

  it("rejects diluted Level-1 base-drop floods when Level-0 has 2+ high-value comps", async () => {
    const bodies: any[] = [];
    let searchIdx = 0;
    const f = (async (input: string | URL | Request, init?: RequestInit) => {
      const url = String(input);
      if (url.includes("/exchange/")) {
        const body = JSON.parse(String(init?.body ?? "{}"));
        const have = body.query?.have?.[0];
        const want = body.query?.want?.[0];
        if (have === "chaos" && want === "divine") {
          return new Response(
            JSON.stringify({ result: { a: { listing: { offers: [{ exchange: { amount: 30, currency: "chaos" }, item: { amount: 1, currency: "divine" } }] } } } }),
            { status: 200 },
          );
        }
        if (have === "exalted" && want === "divine") {
          return new Response(
            JSON.stringify({ result: { a: { listing: { offers: [{ exchange: { amount: 266, currency: "exalted" }, item: { amount: 1, currency: "divine" } }] } } } }),
            { status: 200 },
          );
        }
        return new Response(
          JSON.stringify({ result: { a: { listing: { offers: [{ exchange: { amount: 30 / 266, currency: "chaos" }, item: { amount: 1, currency: "exalted" } }] } } } }),
          { status: 200 },
        );
      }
      if (url.includes("/search/")) {
        bodies.push(JSON.parse(String(init?.body ?? "{}")));
        const idx = searchIdx++;
        if (idx === 0) return new Response(JSON.stringify({ id: "QL0", total: 2, result: ["l0a", "l0b"] }), { status: 200 });
        return new Response(
          JSON.stringify({ id: "QL1", total: 80, result: ["l1a", "l1b", "l1c", "l1d", "l1e", "l1f"] }),
          { status: 200 },
        );
      }
      if (url.includes("/fetch/")) {
        if (url.includes("l0a")) {
          return new Response(
            JSON.stringify({
              result: [
                { id: "l0a", listing: { price: { amount: 28, currency: "divine" } }, item: { name: "GG A" } },
                { id: "l0b", listing: { price: { amount: 34, currency: "divine" } }, item: { name: "GG B" } },
              ],
            }),
            { status: 200 },
          );
        }
        return new Response(
          JSON.stringify({
            result: [1, 2, 3, 4, 5, 6].map((n) => ({
              id: `l1${n}`,
              listing: { price: { amount: 2, currency: "divine" } },
              item: { name: `Junk ${n}` },
            })),
          }),
          { status: 200 },
        );
      }
      return new Response("not found", { status: 404 });
    }) as typeof fetch;

    const out = await priceItemWithComps({ item_text: WOE_KNUCKLE, liveComps: true, trade: trade(f) });
    expect(out.priceStatus).toBe("thin_market");
    expect(out.emptyReason).toBe("thin_comps");
    expect(out.priceSource).toBe("live_comps");
    expect(out.comps.usedLevel).toBe(0);
    expect(out.estimatedMinDiv).toBeNull();
    expect(out.estimatedMaxDiv).toBeNull();
    expect(out.comps.listings).toHaveLength(2);
    expect(out.comps.listings[0]!.divEquivalent).toBe(28);
    expect(out.comps.listings[1]!.divEquivalent).toBe(34);
  });

  it("guards Level-1 relaxation with same category, min_ilvl >= ilvl - 3, and cheapest-cluster seller deduplication (no spread_sample)", async () => {
    const bodies: any[] = [];
    const fetchedIds: string[] = [];
    let searchIdx = 0;
    const f = (async (input: string | URL | Request, init?: RequestInit) => {
      const url = String(input);
      if (url.includes("/exchange/")) {
        const body = JSON.parse(String(init?.body ?? "{}"));
        const have = body.query?.have?.[0];
        const want = body.query?.want?.[0];
        if (have === "chaos" && want === "divine") {
          return new Response(
            JSON.stringify({ result: { a: { listing: { offers: [{ exchange: { amount: 30, currency: "chaos" }, item: { amount: 1, currency: "divine" } }] } } } }),
            { status: 200 },
          );
        }
        if (have === "exalted" && want === "divine") {
          return new Response(
            JSON.stringify({ result: { a: { listing: { offers: [{ exchange: { amount: 266, currency: "exalted" }, item: { amount: 1, currency: "divine" } }] } } } }),
            { status: 200 },
          );
        }
        return new Response(
          JSON.stringify({ result: { a: { listing: { offers: [{ exchange: { amount: 30 / 266, currency: "chaos" }, item: { amount: 1, currency: "exalted" } }] } } } }),
          { status: 200 },
        );
      }
      if (url.includes("/search/")) {
        bodies.push(JSON.parse(String(init?.body ?? "{}")));
        const idx = searchIdx++;
        if (idx === 0) return new Response(JSON.stringify({ id: "QL0", total: 0, result: [] }), { status: 200 });
        const ids = Array.from({ length: 30 }, (_, k) => `id_${k}`);
        return new Response(JSON.stringify({ id: "QL1", total: 30, result: ids }), { status: 200 });
      }
      if (url.includes("/fetch/")) {
        const rawIds = url.split("/fetch/")[1]!.split("?")[0]!.split(",");
        fetchedIds.push(...rawIds);
        return new Response(
          JSON.stringify({
            result: rawIds.map((id) => {
              const k = Number(id.replace("id_", ""));
              // Seller "bait_seller" lists 3 cheap copies at 1 div -> deduped to 1 entry
              const isBait = k < 3;
              const amt = isBait ? 1 : 10 + k;
              return {
                id,
                listing: {
                  price: { amount: amt, currency: "divine" },
                  account: { name: isBait ? "bait_seller" : `seller_${k}` },
                  indexed: "2026-01-01T00:00:00Z",
                },
                item: { name: `Comp ${k}`, typeLine: "Amethyst Ring", ilvl: 81, explicitMods: ["+30% to Fire Resistance"] },
              };
            }),
          }),
          { status: 200 },
        );
      }
      return new Response("not found", { status: 404 });
    }) as typeof fetch;

    const out = await priceItemWithComps({ item_text: WOE_KNUCKLE, liveComps: true, trade: trade(f) });
    expect(out.pricingMethod).toBe("live_comps");
    expect(out.priceStatus).toBe("live_verified");
    expect(out.comps.usedLevel).toBe(1);
    expect(bodies[1].query.filters.type_filters.filters.category.option).toBe("accessory.ring");
    expect(bodies[1].query.filters.type_filters.filters.ilvl.min).toBe(79);
    // Must sample the cheapest cluster (id_0..id_9), NOT spread_sample out to id_29
    expect(fetchedIds.every((id) => Number(id.replace("id_", "")) < 10)).toBe(true);
    // 3 bait listings from the same seller are deduplicated down to 1 (total 8 sellers), and Tukey removes the 1-div bait outlier -> Comp 3 is cheapest kept.
    expect(out.comps.count + out.comps.outliersRemoved).toBe(8);
    expect(out.comps.outliersRemoved).toBe(1);
    expect(out.comps.listings[0]!.name).toBe("Comp 3");
    expect(out.comps.listings[0]!.baseType).toBe("Amethyst Ring");
    expect(out.comps.listings[0]!.ilvl).toBe(81);
    expect(out.comps.listings[0]!.keyRolls).toEqual(["+30% to Fire Resistance"]);
  });

  it("comps unique items directly via unique_name, corrupted, and min_sockets instead of unconditional heuristic_fallback", async () => {
    const UNIQUE_ITEM = [
      "Item Class: Belts",
      "Rarity: Unique",
      "Headhunter",
      "Heavy Belt",
      "--------",
      "Item Level: 82",
      "--------",
      "Has 2 Charm Slots (implicit)",
      "--------",
      "+48 to Strength",
      "+42 to Dexterity",
      "+55 to maximum Life",
    ].join("\n");

    const bodies: any[] = [];
    const out = await priceItemWithComps({
      item_text: UNIQUE_ITEM,
      liveComps: true,
      trade: trade(
        makeMockTradeFetch(bodies, {
          listings: [
            { amount: 45, currency: "divine" },
            { amount: 48, currency: "divine" },
            { amount: 50, currency: "divine" },
            { amount: 52, currency: "divine" },
            { amount: 55, currency: "divine" },
          ],
        }),
      ),
    });
    expect(out.pricingMethod).toBe("live_comps");
    expect(bodies[0].query.name).toBe("Headhunter");
    expect(bodies[0].query.filters.misc_filters.filters.corrupted.option).toBe("false");
    expect(out.estimatedMinDiv).toBeGreaterThanOrEqual(45);
  });

  it("parses weapon DPS/pDPS/eDPS/Chaos/APS/Spirit/CharmSlots and passes min_pdps/min_edps/min_dps in levelParams", async () => {
    const BOW = [
      "Item Class: Bows",
      "Rarity: Rare",
      "Bramble Horn",
      "Warmonger Bow",
      "--------",
      "Quality: +24% (augmented)",
      "Physical Damage: 200-400 (augmented)",
      "Elemental Damage: 50-100 (augmented), 30-70 (augmented)",
      "Attacks per Second: 1.50 (augmented)",
      "Critical Hit Chance: 8.50%",
      "--------",
      "Sockets: S S S",
      "--------",
      "Item Level: 82",
      "--------",
      "150% increased Physical Damage",
      "20% increased Attack Speed",
    ].join("\n");

    const metrics = extractItemHeaderMetrics(BOW);
    expect(metrics.pdps).toBe(450);
    expect(metrics.edps).toBe(187.5);
    expect(metrics.dps).toBe(637.5);
    expect(metrics.aps).toBe(1.5);
    expect(metrics.critChance).toBe(8.5);

    const bodies: any[] = [];
    const out = await priceItemWithComps({
      item_text: BOW,
      liveComps: true,
      trade: trade(makeMockTradeFetch(bodies)),
    });
    expect(out.pricingMethod).toBe("live_comps");
    // Level 0 passes BOTH base_type AND category, plus min_dps/min_pdps, min_quality, min_rune_sockets, corrupted:false
    expect(bodies[0].query.type).toBe("Warmonger Bow");
    expect(bodies[0].query.filters.type_filters.filters.category.option).toBe("weapon.bow");
    expect(bodies[0].query.filters.equipment_filters.filters.dps.min).toBe(Math.floor(637.5 * 0.9));
    expect(bodies[0].query.filters.equipment_filters.filters.pdps.min).toBe(Math.floor(450 * 0.9));
    expect(bodies[0].query.filters.type_filters.filters.quality.min).toBe(24);
    expect(bodies[0].query.filters.equipment_filters.filters.rune_sockets.min).toBe(3);
    expect(bodies[0].query.filters.misc_filters.filters.gem_sockets).toBeUndefined();
    expect(bodies[0].query.filters.misc_filters.filters.corrupted.option).toBe("false");
  });

  it("never relaxes Jewels below 2 mods and refuses 1-mod jewel floor", async () => {
    const JEWEL = [
      "Item Class: Jewels",
      "Rarity: Rare",
      "Blight Shard",
      "Sapphire",
      "--------",
      "Item Level: 82",
      "--------",
      "15% increased maximum Energy Shield",
      "12% increased Spell Damage",
      "4% increased Cast Speed",
    ].join("\n");

    const bodies: any[] = [];
    const out = await priceItemWithComps({
      item_text: JEWEL,
      liveComps: true,
      trade: trade(makeMockTradeFetch(bodies, { emptyUntilLevel: 10 })),
    });
    expect(out.pricingMethod).toBe("heuristic_fallback");
    // Every attempted level for a Jewel must have >= 2 stat filters (never relaxed to 1 mod)
    expect(bodies.length).toBeGreaterThan(0);
    for (const b of bodies) {
      expect(b.query.stats[0].filters.length).toBeGreaterThanOrEqual(2);
    }
  });

  it("resolves local scope via bases-1.0.json for Tiara/Bracers/Jacket/Hammer/Maul and fixes isExceptionalSockets", () => {
    expect(resolveTrade2StatId("100% increased Energy Shield", { base_type: "Twilight Tiara" })?.id).toBe("explicit.stat_4015621042");
    expect(resolveTrade2StatId("100% increased Evasion Rating", { base_type: "Polished Bracers" })?.id).toBe("explicit.stat_124859000");
    expect(resolveTrade2StatId("100% increased Physical Damage", { base_type: "Ironwood Greathammer" })?.id).toBe("explicit.stat_1509134228");
    expect(resolveTrade2StatId("100% increased Physical Damage", { base_type: "Oak Greathammer" })?.id).toBe("explicit.stat_1509134228");

    expect(isExceptionalSocketsForClass("Body Armours", 2)).toBe(false);
    expect(isExceptionalSocketsForClass("Body Armours", 3)).toBe(true);
    expect(isExceptionalSocketsForClass("Bows", 2)).toBe(false);
    expect(isExceptionalSocketsForClass("Bows", 3)).toBe(true);
    expect(isExceptionalSocketsForClass("Helmets", 1)).toBe(false);
    expect(isExceptionalSocketsForClass("Helmets", 2)).toBe(true);
    expect(isExceptionalSocketsForClass("Gloves", 2)).toBe(true);
    expect(isExceptionalSocketsForClass("Boots", 2)).toBe(true);
    expect(isExceptionalSocketsForClass("One Hand Swords", 2)).toBe(true);
    expect(isExceptionalSocketsForClass("Foci", 2)).toBe(false);
  });
});

describe("clean crafting-base valuation (Pandemonium Bane regression)", () => {
  const PANDEMONIUM_BANE = [
    "Item Class: Bows",
    "Rarity: Rare",
    "Pandemonium Bane",
    "Warmonger Bow",
    "--------",
    "Item Level: 82",
    "--------",
    '{ Prefix Modifier "Merciless" (Tier: 1) — Damage, Physical, Attack }',
    "177(170-179)% increased Physical Damage",
  ].join("\n");

  const MAGIC_MERCILESS_BOW = [
    "Item Class: Bows",
    "Rarity: Magic",
    "Merciless Warmonger Bow",
    "--------",
    "Item Level: 82",
    "--------",
    '{ Prefix Modifier "Merciless" (Tier: 1) — Damage, Physical, Attack }',
    "177(170-179)% increased Physical Damage",
  ].join("\n");

  const FRACTURED_MERCILESS_BOW = [
    "Item Class: Bows",
    "Rarity: Rare",
    "Pandemonium Bane",
    "Warmonger Bow",
    "--------",
    "Item Level: 82",
    "--------",
    "177(170-179)% increased Physical Damage (fractured)",
    "--------",
    "Fractured Item",
  ].join("\n");

  const CORRUPTED_MERCILESS_BOW = [
    "Item Class: Bows",
    "Rarity: Rare",
    "Pandemonium Bane",
    "Warmonger Bow",
    "--------",
    "Item Level: 82",
    "--------",
    "177(170-179)% increased Physical Damage",
    "--------",
    "Corrupted",
  ].join("\n");

  const makeExchangeAndSearchFetch = (
    searchBodies: any[],
    onSearch: (body: any, callIndex: number) => { total: number; listings: Array<{ amount: number; currency: string }> },
  ): typeof fetch => {
    const listingsByQuery = new Map<string, Array<{ amount: number; currency: string }>>();
    return (async (input: string | URL | Request, init?: RequestInit) => {
      const url = String(input);
      if (url.includes("/api/trade2/exchange/")) {
        const body = JSON.parse(String(init?.body ?? "{}"));
        const have = body?.query?.have?.[0];
        const want = body?.query?.want?.[0];
        if (have === "chaos" && want === "divine") {
          return new Response(
            JSON.stringify({ result: { o1: { listing: { offers: [{ exchange: { currency: "chaos", amount: 30 }, item: { currency: "divine", amount: 1 } }] } } } }),
            { status: 200 },
          );
        }
        if (have === "chaos" && want === "exalted") {
          return new Response(
            JSON.stringify({ result: { o1: { listing: { offers: [{ exchange: { currency: "chaos", amount: 0.12 }, item: { currency: "exalted", amount: 1 } }] } } } }),
            { status: 200 },
          );
        }
        if (have === "exalted" && want === "divine") {
          return new Response(
            JSON.stringify({ result: { o1: { listing: { offers: [{ exchange: { currency: "exalted", amount: 250 }, item: { currency: "divine", amount: 1 } }] } } } }),
            { status: 200 },
          );
        }
      }
      if (url.includes("/api/trade2/search/")) {
        const body = JSON.parse(String(init?.body ?? "{}"));
        const idx = searchBodies.length;
        searchBodies.push(body);
        const res = onSearch(body, idx);
        const qid = `QCLEAN_${idx}`;
        listingsByQuery.set(qid, res.listings);
        const ids = res.listings.map((_, k) => `${qid}_item_${k}`);
        return new Response(JSON.stringify({ id: qid, total: res.total, result: ids }), { status: 200 });
      }
      if (url.includes("/api/trade2/fetch/")) {
        const rawIds = url.split("/fetch/")[1]!.split("?")[0]!.split(",");
        const qid = rawIds[0]!.split("_item_")[0]!;
        const listings = listingsByQuery.get(qid) ?? [];
        const result = rawIds.map((id) => {
          const k = Number(id.split("_item_")[1]);
          const price = listings[k]!;
          return {
            id,
            listing: { price: { amount: price.amount, currency: price.currency, type: "~price" }, indexed: "2026-01-01T00:00:00Z", account: { name: `acc_${k}` } },
            item: { name: "Warmonger Bow", typeLine: "Warmonger Bow", ilvl: 82, properties: [], explicitMods: ["177% increased Physical Damage"] },
          };
        });
        return new Response(JSON.stringify({ result }), { status: 200 });
      }
      return new Response("not found", { status: 404 });
    }) as typeof fetch;
  };

  it("recognizes 1-mod ilvl 82 Merciless Rare Warmonger Bow as a clean crafting base in heuristic pricing (never vendor)", () => {
    const h = pricePoe2Item({ item_text: PANDEMONIUM_BANE, divine_in_exalted: 250, chaos_per_divine: 30 });
    const assessment = assessCleanCraftingBase(h.item, h.modBreakdown);
    expect(assessment.isCleanCraftingBase).toBe(true);
    expect(assessment.totalExplicitMods).toBe(1);
    expect(assessment.openAffixes).toBe(5);
    expect(assessment.hasT1).toBe(true);
    expect(assessment.minCompIlvl).toBe(82);

    expect(h.tierBand).not.toBe("vendor");
    expect(h.tierBand).not.toBe("below_average");
    expect(h.estimatedMinDiv).toBeGreaterThanOrEqual(1);
    expect(h.sellingTips.some((t) => /clean 1-mod crafting base/i.test(t))).toBe(true);
  });

  it("cross-references clean Magic crafting-base comps (27-40 div) when 1-mod Rare open_affixes comps are 0", async () => {
    const bodies: any[] = [];
    const fetchImpl = makeExchangeAndSearchFetch(bodies, (body) => {
      const rarity = body?.query?.filters?.type_filters?.filters?.rarity?.option;
      if (rarity === "rare") {
        return { total: 0, listings: [] };
      }
      if (rarity === "magic") {
        return {
          total: 21,
          listings: [
            { amount: 27, currency: "divine" },
            { amount: 29, currency: "divine" },
            { amount: 30, currency: "divine" },
            { amount: 35, currency: "divine" },
            { amount: 40, currency: "divine" },
            { amount: 40, currency: "divine" },
          ],
        };
      }
      // If an unfiltered nonunique query were ever sent, it would return 1,059 bricked 4c rares!
      return {
        total: 1059,
        listings: Array.from({ length: 10 }, () => ({ amount: 4, currency: "chaos" })),
      };
    });

    const out = await priceItemWithComps({ item_text: PANDEMONIUM_BANE, liveComps: true, trade: trade(fetchImpl) });
    expect(out.pricingMethod).toBe("live_comps");
    expect(out.tierBand).not.toBe("vendor");
    expect(out.recommendedListCurrency).toBe("divine");
    expect(out.estimatedMinDiv).toBeGreaterThanOrEqual(27);
    expect(out.estimatedMaxDiv).toBeLessThanOrEqual(45);

    // Level 0: clean Rare with open_affixes: 4, ilvl 82+, uncorrupted, unfractured, tight T1 roll
    expect(bodies[0].query.type).toBe("Warmonger Bow");
    expect(bodies[0].query.filters.type_filters.filters.rarity.option).toBe("rare");
    expect(bodies[0].query.filters.type_filters.filters.ilvl.min).toBe(82);
    expect(bodies[0].query.filters.misc_filters.filters.corrupted.option).toBe("false");
    expect(bodies[0].query.filters.misc_filters.filters.fractured_item.option).toBe("false");
    const rareFilters0: Array<{ id: string; value?: { min?: number } }> = bodies[0].query.stats[0].filters;
    expect(rareFilters0.some((f) => f.id === "pseudo.pseudo_number_of_empty_affix_mods" && f.value?.min === 4)).toBe(true);
    expect(rareFilters0.some((f) => f.value?.min === Math.floor(177 * 0.97))).toBe(true);

    // Level 1: clean Magic proxy with ilvl 82+, uncorrupted, unfractured
    expect(bodies[1].query.type).toBe("Warmonger Bow");
    expect(bodies[1].query.filters.type_filters.filters.rarity.option).toBe("magic");
    expect(bodies[1].query.filters.type_filters.filters.ilvl.min).toBe(82);
    expect(bodies[1].query.filters.misc_filters.filters.corrupted.option).toBe("false");
    expect(bodies[1].query.filters.misc_filters.filters.fractured_item.option).toBe("false");
    expect(out.caveat).toMatch(/clean Magic crafting-base comps/i);
    expect(out.caveat).toMatch(/Magic-to-Rare Essences/i);
    expect(out.sellingTips.some((t) => /Magic-to-Rare Essences/i.test(t))).toBe(true);
  });

  it("NEVER falls back to unfiltered bricked 6-mod Rares when all clean crafting-base comps are empty", async () => {
    const bodies: any[] = [];
    const fetchImpl = makeExchangeAndSearchFetch(bodies, () => ({ total: 0, listings: [] }));

    const out = await priceItemWithComps({ item_text: PANDEMONIUM_BANE, liveComps: true, trade: trade(fetchImpl) });
    expect(out.pricingMethod).toBe("heuristic_fallback");
    expect(out.priceStatus).toBe("no_live_comps");
    expect(out.priceSource).toBe("none");
    expect(out.estimatedMinDiv).toBeNull();
    expect(out.tierBand).toBeNull();
    expect(out.compSearchUrl).toBeTruthy();
    expect(bodies.length).toBeGreaterThanOrEqual(2);

    // Every single query attempted must be guarded (either rarity: "magic" OR rarity: "rare" with open_affixes >= 3)
    for (const b of bodies) {
      const rarity = b?.query?.filters?.type_filters?.filters?.rarity?.option;
      expect(rarity).not.toBe("nonunique");
      expect(b?.query?.filters?.misc_filters?.filters?.corrupted?.option).toBe("false");
      expect(b?.query?.filters?.misc_filters?.filters?.fractured_item?.option).toBe("false");
      expect(b?.query?.filters?.type_filters?.filters?.ilvl?.min).toBe(82);
      if (rarity === "rare") {
        const filters: Array<{ id: string; value?: { min?: number } }> = b.query.stats[0].filters;
        const openAffixFilter = filters.find((f) => f.id === "pseudo.pseudo_number_of_empty_affix_mods");
        expect(openAffixFilter?.value?.min).toBeGreaterThanOrEqual(3);
      }
    }
  });

  it("prices clean Magic Merciless Warmonger Bow directly against Magic comps", async () => {
    const bodies: any[] = [];
    const fetchImpl = makeExchangeAndSearchFetch(bodies, () => ({
      total: 15,
      listings: [
        { amount: 30, currency: "divine" },
        { amount: 35, currency: "divine" },
        { amount: 38, currency: "divine" },
        { amount: 40, currency: "divine" },
        { amount: 42, currency: "divine" },
      ],
    }));

    const out = await priceItemWithComps({ item_text: MAGIC_MERCILESS_BOW, liveComps: true, trade: trade(fetchImpl) });
    expect(out.pricingMethod).toBe("live_comps");
    expect(bodies[0].query.filters.type_filters.filters.rarity.option).toBe("magic");
    expect(bodies[0].query.filters.misc_filters.filters.corrupted.option).toBe("false");
    expect(bodies[0].query.filters.misc_filters.filters.fractured_item.option).toBe("false");
    expect(out.estimatedMinDiv).toBeGreaterThanOrEqual(30);
  });

  it("keeps fractured clean crafting bases isolated to fractured:true comps (never mixing with unfractured or Magic)", async () => {
    const bodies: any[] = [];
    const fetchImpl = makeExchangeAndSearchFetch(bodies, () => ({
      total: 6,
      listings: [
        { amount: 165, currency: "divine" },
        { amount: 175, currency: "divine" },
        { amount: 180, currency: "divine" },
        { amount: 185, currency: "divine" },
        { amount: 195, currency: "divine" },
      ],
    }));

    const out = await priceItemWithComps({ item_text: FRACTURED_MERCILESS_BOW, liveComps: true, trade: trade(fetchImpl) });
    expect(out.pricingMethod).toBe("live_comps");
    expect(bodies[0].query.filters.misc_filters.filters.fractured_item.option).toBe("true");
    expect(bodies[0].query.filters.misc_filters.filters.corrupted.option).toBe("false");
    expect(bodies[0].query.filters.type_filters.filters.rarity.option).toBe("rare");
    expect(out.estimatedMinDiv).toBeGreaterThanOrEqual(165);
  });

  it("does NOT classify a corrupted 1-mod item as a clean crafting base", () => {
    const h = pricePoe2Item({ item_text: CORRUPTED_MERCILESS_BOW });
    expect(assessCleanCraftingBase(h.item, h.modBreakdown).isCleanCraftingBase).toBe(false);
  });

  it("preserves non-zero sub-cent divine estimates on cheap 1-exalt unique comps instead of rounding to 0", async () => {
    const cheapUnique = `Item Class: Belts
Rarity: Unique
Midnight Braid
Linen Belt
--------
Item Level: 69
--------
+42 to maximum Mana
+12% to all Elemental Resistances`;
    const bodies: any[] = [];
    const fetchImpl = makeExchangeAndSearchFetch(bodies, () => ({
      total: 8,
      listings: [
        { amount: 1, currency: "exalted" },
        { amount: 1, currency: "exalted" },
        { amount: 1, currency: "exalted" },
        { amount: 1, currency: "exalted" },
        { amount: 2, currency: "exalted" },
        { amount: 2, currency: "exalted" },
      ],
    }));

    const out = await priceItemWithComps({
      item_text: cheapUnique,
      liveComps: true,
      chaos_per_divine: 100,
      divine_in_exalted: 400,
      trade: trade(fetchImpl),
    });
    expect(out.pricingMethod).toBe("live_comps");
    expect(out.estimatedMinDiv).toBeGreaterThan(0);
    expect(out.estimatedMaxDiv).toBeGreaterThan(0);
    expect(out.recommendedStartPrice).not.toContain("~0 div");
  });
});

describe("clean 2-mod fractured crafting-base multi-anchor pricing", () => {
  const FRACTURED_MERCILESS_PLUS_CRIT_BOW = [
    "Item Class: Bows",
    "Rarity: Rare",
    "Storm Bite",
    "Warmonger Bow",
    "--------",
    "Item Level: 82",
    "--------",
    "177(170-179)% increased Physical Damage (fractured)",
    "60(55-60)% increased Critical Hit Chance",
    "--------",
    "Fractured Item",
  ].join("\n");

  const FRACTURED_MERCILESS_PLUS_OF_MANY_BOW = [
    "Item Class: Bows",
    "Rarity: Rare",
    "Gale Horn",
    "Warmonger Bow",
    "--------",
    "Item Level: 82",
    "--------",
    "177(170-179)% increased Physical Damage (fractured)",
    "Bow Attacks fire 2 additional Arrows",
    "--------",
    "Fractured Item",
  ].join("\n");

  const makeMultiAnchorFetch = (
    searchBodies: any[],
    onSearch: (body: any, callIndex: number) => { total: number; listings: Array<{ amount: number; currency: string }> },
  ): typeof fetch => {
    const listingsByQuery = new Map<string, Array<{ amount: number; currency: string }>>();
    return (async (input: string | URL | Request, init?: RequestInit) => {
      const url = String(input);
      if (url.includes("/api/trade2/exchange/")) {
        const body = JSON.parse(String(init?.body ?? "{}"));
        const have = body?.query?.have?.[0];
        const want = body?.query?.want?.[0];
        if (have === "chaos" && want === "divine") {
          return new Response(
            JSON.stringify({ result: { o1: { listing: { offers: [{ exchange: { currency: "chaos", amount: 30 }, item: { currency: "divine", amount: 1 } }] } } } }),
            { status: 200 },
          );
        }
        if (have === "chaos" && want === "exalted") {
          return new Response(
            JSON.stringify({ result: { o1: { listing: { offers: [{ exchange: { currency: "chaos", amount: 0.12 }, item: { currency: "exalted", amount: 1 } }] } } } }),
            { status: 200 },
          );
        }
        if (have === "exalted" && want === "divine") {
          return new Response(
            JSON.stringify({ result: { o1: { listing: { offers: [{ exchange: { currency: "exalted", amount: 250 }, item: { currency: "divine", amount: 1 } }] } } } }),
            { status: 200 },
          );
        }
      }
      if (url.includes("/api/trade2/search/")) {
        const body = JSON.parse(String(init?.body ?? "{}"));
        const idx = searchBodies.length;
        searchBodies.push(body);
        const res = onSearch(body, idx);
        const qid = `QMULTI_${idx}`;
        listingsByQuery.set(qid, res.listings);
        const ids = res.listings.map((_, k) => `${qid}_item_${k}`);
        return new Response(JSON.stringify({ id: qid, total: res.total, result: ids }), { status: 200 });
      }
      if (url.includes("/api/trade2/fetch/")) {
        const rawIds = url.split("/fetch/")[1]!.split("?")[0]!.split(",");
        const qid = rawIds[0]!.split("_item_")[0]!;
        const listings = listingsByQuery.get(qid) ?? [];
        const result = rawIds.map((id) => {
          const k = Number(id.split("_item_")[1]);
          const price = listings[k]!;
          return {
            id,
            listing: { price: { amount: price.amount, currency: price.currency, type: "~price" }, indexed: "2026-01-01T00:00:00Z", account: { name: `acc_${k}` } },
            item: { name: "Warmonger Bow", typeLine: "Warmonger Bow", ilvl: 82, properties: [], explicitMods: [] },
          };
        });
        return new Response(JSON.stringify({ result }), { status: 200 });
      }
      return new Response("not found", { status: 404 });
    }) as typeof fetch;
  };

  it("anchors fractured Merciless + T1 60% Local Crit bow to bare single-fractured base floor when 2-mod combos return 0", async () => {
    const bodies: any[] = [];
    const fetchImpl = makeMultiAnchorFetch(bodies, (body) => {
      const filters: Array<{ id: string }> = body?.query?.stats?.[0]?.filters ?? [];
      const nonPseudo = filters.filter((f) => !f.id.startsWith("pseudo."));
      if (nonPseudo.length >= 2) {
        return { total: 0, listings: [] };
      }
      // Bare single-fractured Merciless Warmonger Bow floor query
      return {
        total: 6,
        listings: [
          { amount: 160, currency: "divine" },
          { amount: 170, currency: "divine" },
          { amount: 175, currency: "divine" },
          { amount: 185, currency: "divine" },
          { amount: 190, currency: "divine" },
        ],
      };
    });

    const out = await priceItemWithComps({
      item_text: FRACTURED_MERCILESS_PLUS_CRIT_BOW,
      liveComps: true,
      trade: trade(fetchImpl),
    });

    expect(out.pricingMethod).toBe("live_comps");
    expect(out.tierBand).not.toBe("vendor");
    expect(out.fractured_floor_div).toBe(170);
    expect(out.estimatedMinDiv).toBeGreaterThanOrEqual(out.fractured_floor_div!);
    expect(out.comps.fracturedFloor?.div).toBe(170);
    expect(out.caveat).toMatch(/bare single-fractured Warmonger Bow floor/i);
    expect(out.caveat).toMatch(/170 div/i);
    expect(out.sellingTips.some((t) => /bare single-fractured Warmonger Bow floor/i.test(t))).toBe(true);
    expect(conversionConsistent(out.recommendedStartPrice!)).toBe(true);

    // Final query must be the bare single-fractured base floor (NOT the Crit mod!)
    const floorBody = bodies[bodies.length - 1];
    expect(floorBody.query.type).toBe("Warmonger Bow");
    expect(floorBody.query.filters.type_filters.filters.ilvl.min).toBe(82);
    expect(floorBody.query.filters.misc_filters.filters.fractured_item.option).toBe("true");
    expect(floorBody.query.filters.misc_filters.filters.corrupted.option).toBe("false");
    const floorFilters: Array<{ id: string; value?: { min?: number } }> = floorBody.query.stats[0].filters;
    expect(floorFilters).toHaveLength(1);
    expect(floorFilters[0]!.id).toMatch(/^fractured\./);
    expect(floorFilters[0]!.id).toContain("stat_1509134228");
  });

  it("queries bare fractured floor on thin (< minComps) fractured Merciless + of Many combo comps and clamps floor up", async () => {
    const bodies: any[] = [];
    const fetchImpl = makeMultiAnchorFetch(bodies, (body) => {
      const filters: Array<{ id: string }> = body?.query?.stats?.[0]?.filters ?? [];
      const nonPseudo = filters.filter((f) => !f.id.startsWith("pseudo."));
      if (nonPseudo.length >= 2) {
        // Only 3 thin combo comps (< minComps 5) with suspiciously low bait prices below bare base
        return {
          total: 3,
          listings: [
            { amount: 110, currency: "divine" },
            { amount: 120, currency: "divine" },
            { amount: 130, currency: "divine" },
          ],
        };
      }
      // Bare single-fractured floor is 175 div q1
      return {
        total: 5,
        listings: [
          { amount: 170, currency: "divine" },
          { amount: 175, currency: "divine" },
          { amount: 180, currency: "divine" },
          { amount: 185, currency: "divine" },
          { amount: 195, currency: "divine" },
        ],
      };
    });

    const out = await priceItemWithComps({
      item_text: FRACTURED_MERCILESS_PLUS_OF_MANY_BOW,
      liveComps: true,
      trade: trade(fetchImpl),
    });

    expect(out.pricingMethod).toBe("live_comps");
    expect(out.tierBand).not.toBe("vendor");
    expect(out.fractured_floor_div).toBe(175);
    expect(out.estimatedMinDiv).toBeGreaterThanOrEqual(175);
    expect(out.caveat).toMatch(/clamped up to the bare single-fractured base floor/i);
    expect(out.sellingTips.some((t) => /175 div/i.test(t) && /bare single-fractured/i.test(t))).toBe(true);
    expect(conversionConsistent(out.recommendedStartPrice!)).toBe(true);
  });

  it("skips the extra bare fractured floor query when exact 2-mod combo comps already meet minComps", async () => {
    const bodies: any[] = [];
    const fetchImpl = makeMultiAnchorFetch(bodies, () => ({
      total: 6,
      listings: [
        { amount: 240, currency: "divine" },
        { amount: 250, currency: "divine" },
        { amount: 260, currency: "divine" },
        { amount: 270, currency: "divine" },
        { amount: 280, currency: "divine" },
      ],
    }));

    const out = await priceItemWithComps({
      item_text: FRACTURED_MERCILESS_PLUS_CRIT_BOW,
      liveComps: true,
      trade: trade(fetchImpl),
    });

    expect(out.pricingMethod).toBe("live_comps");
    expect(bodies).toHaveLength(1);
    expect(out.fractured_floor_div).toBeUndefined();
    expect(out.estimatedMinDiv).toBeGreaterThanOrEqual(240);
  });

  it("preserves bare fractured base floor on thin 1-comp result without blending heuristic in strict mode", async () => {
    const bodies: any[] = [];
    const fetchImpl = makeMultiAnchorFetch(bodies, (body) => {
      const filters: Array<{ id: string }> = body?.query?.stats?.[0]?.filters ?? [];
      const nonPseudo = filters.filter((f) => !f.id.startsWith("pseudo."));
      if (nonPseudo.length >= 2) {
        return { total: 0, listings: [] };
      }
      return { total: 1, listings: [{ amount: 180, currency: "divine" }] };
    });

    const out = await priceItemWithComps({
      item_text: FRACTURED_MERCILESS_PLUS_CRIT_BOW,
      liveComps: true,
      trade: trade(fetchImpl),
    });

    expect(out.priceStatus).toBe("thin_market");
    expect(out.emptyReason).toBe("thin_comps");
    expect(out.priceSource).toBe("live_comps");
    expect(out.estimatedMinDiv).toBeNull();
    expect(out.estimatedMaxDiv).toBeNull();
    expect(out.tierBand).toBeNull();
    expect(out.fractured_floor_div).toBe(180);
    expect(out.comps.listings).toHaveLength(1);
    expect(out.comps.listings[0]!.divEquivalent).toBe(180);
    expect(out.caveat).toMatch(/180 div/i);
    expect(out.sellingTips.some((t) => /180 div/i.test(t))).toBe(true);

    // When allowHeuristicGuess: true, floor anchor still clamps the heuristic estimate up to 180 div.
    const guessBodies: any[] = [];
    const guessFetch = makeMultiAnchorFetch(guessBodies, (body) => {
      const filters: Array<{ id: string }> = body?.query?.stats?.[0]?.filters ?? [];
      const nonPseudo = filters.filter((f) => !f.id.startsWith("pseudo."));
      if (nonPseudo.length >= 2) {
        return { total: 0, listings: [] };
      }
      return { total: 1, listings: [{ amount: 180, currency: "divine" }] };
    });
    clearTrade2SearchCache();
    clearExchangeRateCache();
    resetTrade2RateLimitState();
    const guess = await priceItemWithComps({
      item_text: FRACTURED_MERCILESS_PLUS_CRIT_BOW,
      liveComps: true,
      allowHeuristicGuess: true,
      trade: trade(guessFetch),
    });
    expect(guess.tierBand).not.toBe("vendor");
    expect(guess.fractured_floor_div).toBe(180);
    expect(guess.estimatedMinDiv).toBeGreaterThanOrEqual(180);
    expect(conversionConsistent(guess.recommendedStartPrice!)).toBe(true);
  });
});

describe("desecrated unique pricing (Heart of the Well Diamond Jewel)", () => {
  const HEART_OF_THE_WELL_CTRL_ALT_C = [
    "Item Class: Jewels",
    "Rarity: Unique",
    "Heart of the Well",
    "Diamond",
    "--------",
    "Limited to: 1",
    "--------",
    "Item Level: 82",
    "--------",
    "{ Desecrated Unique Modifier — Critical }",
    "18(15-25)% increased Critical Hit Chance",
    "{ Desecrated Unique Modifier — Damage, Elemental }",
    "Gain 12(10-15)% of Damage as Extra Cold Damage",
    "{ Unique Modifier }",
    "10% increased Attack Speed",
    "{ Unique Modifier }",
    "Desecrated Prefix",
  ].join("\n");

  const HEART_OF_THE_WELL_PLAIN = [
    "Item Class: Jewels",
    "Rarity: Unique",
    "Heart of the Well",
    "Diamond",
    "--------",
    "Limited to: 1",
    "--------",
    "Item Level: 82",
    "--------",
    "18% increased Critical Hit Chance (desecrated)",
    "Desecrated Suffix",
  ].join("\n");

  const makeUniqueFetch = (searchBodies: any[]): typeof fetch => {
    const listings = [
      { amount: 8, currency: "divine" },
      { amount: 9, currency: "divine" },
      { amount: 10, currency: "divine" },
      { amount: 11, currency: "divine" },
      { amount: 12, currency: "divine" },
    ];
    return (async (input: string | URL | Request, init?: RequestInit) => {
      const url = String(input);
      if (url.includes("/api/trade2/exchange/")) {
        const body = JSON.parse(String(init?.body ?? "{}"));
        const have = body?.query?.have?.[0];
        const want = body?.query?.want?.[0];
        if (have === "chaos" && want === "divine") {
          return new Response(
            JSON.stringify({ result: { o1: { listing: { offers: [{ exchange: { currency: "chaos", amount: 30 }, item: { currency: "divine", amount: 1 } }] } } } }),
            { status: 200 },
          );
        }
        if (have === "chaos" && want === "exalted") {
          return new Response(
            JSON.stringify({ result: { o1: { listing: { offers: [{ exchange: { currency: "chaos", amount: 0.12 }, item: { currency: "exalted", amount: 1 } }] } } } }),
            { status: 200 },
          );
        }
        if (have === "exalted" && want === "divine") {
          return new Response(
            JSON.stringify({ result: { o1: { listing: { offers: [{ exchange: { currency: "exalted", amount: 250 }, item: { currency: "divine", amount: 1 } }] } } } }),
            { status: 200 },
          );
        }
      }
      if (url.includes("/api/trade2/search/")) {
        searchBodies.push(JSON.parse(String(init?.body ?? "{}")));
        return new Response(
          JSON.stringify({ id: "QDESEC", total: listings.length, result: listings.map((_, i) => `d_${i}`) }),
          { status: 200 },
        );
      }
      if (url.includes("/api/trade2/fetch/")) {
        return new Response(
          JSON.stringify({
            result: listings.map((price, i) => ({
              id: `d_${i}`,
              listing: { price: { amount: price.amount, currency: price.currency, type: "~price" }, indexed: "2026-01-01T00:00:00Z", account: { name: `acc_${i}` } },
              item: { name: "Heart of the Well", typeLine: "Diamond", ilvl: 82, properties: [], explicitMods: [] },
            })),
          }),
          { status: 200 },
        );
      }
      return new Response("not found", { status: 404 });
    }) as typeof fetch;
  };

  it("sets desecrated:true (desecrated.* stat IDs) for { Desecrated Unique Modifier } lines and advises unveiling at Well of Souls", async () => {
    const bodies: any[] = [];
    const out = await priceItemWithComps({
      item_text: HEART_OF_THE_WELL_CTRL_ALT_C,
      liveComps: true,
      trade: trade(makeUniqueFetch(bodies)),
    });

    expect(out.pricingMethod).toBe("live_comps");
    expect(bodies[0].query.name).toBe("Heart of the Well");
    const filters0: Array<{ id: string; value?: { min?: number } }> = bodies[0].query.stats[0].filters;
    const ids = filters0.map((f) => f.id);
    // Both Desecrated Unique Modifier lines must use the `desecrated.` domain
    expect(ids).toContain("desecrated.stat_587431675");
    expect(ids).toContain("desecrated.stat_2505884597");
    expect(ids).not.toContain("explicit.stat_587431675");
    expect(ids).not.toContain("explicit.stat_2505884597");
    // Regular non-desecrated Unique Modifier stays in explicit.
    expect(ids).toContain("explicit.stat_681332047");
    // Unrevealed Desecrated Prefix line must trigger Well of Souls guidance in sellingTips + caveat
    expect(out.sellingTips.some((t) => /Well of Souls/i.test(t) && /unveil/i.test(t) && /floor/i.test(t))).toBe(true);
    expect(out.caveat).toMatch(/Well of Souls/i);
    expect(out.caveat).toMatch(/Desecrated Prefix/i);
    expect(conversionConsistent(out.recommendedStartPrice!)).toBe(true);
  });

  it("sets desecrated.* stat IDs for plain (desecrated) mods on Uniques and detects unrevealed Desecrated Suffix", async () => {
    const bodies: any[] = [];
    const out = await priceItemWithComps({
      item_text: HEART_OF_THE_WELL_PLAIN,
      liveComps: true,
      trade: trade(makeUniqueFetch(bodies)),
    });

    expect(out.pricingMethod).toBe("live_comps");
    const filters0: Array<{ id: string }> = bodies[0].query.stats[0].filters;
    expect(filters0.map((f) => f.id)).toContain("desecrated.stat_587431675");
    expect(out.sellingTips.some((t) => /Well of Souls/i.test(t))).toBe(true);
    expect(out.caveat).toMatch(/Desecrated Suffix/i);
  });

  it("emits Well of Souls unveil guidance even on heuristic fallback", async () => {
    const out = await priceItemWithComps({
      item_text: HEART_OF_THE_WELL_CTRL_ALT_C,
      liveComps: false,
    });

    expect(out.pricingMethod).toBe("heuristic_fallback");
    expect(out.sellingTips.some((t) => /Well of Souls/i.test(t) && /unveil/i.test(t))).toBe(true);
    expect(out.caveat).toMatch(/Well of Souls/i);
  });
});

describe("comp search performance and pricing provenance", () => {
  it("reports priceSource and zeroCompFallback honestly for live, strict no_live_comps, and explicit heuristic guess paths", async () => {
    const base = recordedTrade2Fetch(pack);
    const live = await priceItemWithComps({ item_text: RING, liveComps: true, trade: trade(base) });
    expect(live).toMatchObject({ pricingMethod: "live_comps", priceStatus: "live_verified", priceSource: "live_comps", zeroCompFallback: false });
    const strictOff = await priceItemWithComps({ item_text: RING, liveComps: false });
    expect(strictOff).toMatchObject({ pricingMethod: "heuristic_fallback", priceStatus: "no_live_comps", priceSource: "none", zeroCompFallback: true, emptyReason: "live_disabled" });
    const guess = await priceItemWithComps({ item_text: RING, liveComps: false, allowHeuristicGuess: true });
    expect(guess).toMatchObject({ pricingMethod: "heuristic_fallback", priceStatus: "no_live_comps", priceSource: "heuristic", zeroCompFallback: true, confidence: "low" });
  });

  it("runs relaxation levels after a level-0 miss concurrently instead of serially", async () => {
    const base = recordedTrade2Fetch(pack);
    let searches = 0;
    let active = 0;
    let maxActive = 0;
    const f = (async (input: string | URL | Request, init?: RequestInit) => {
      if (String(input).includes("/search/")) {
        searches++;
        active++;
        maxActive = Math.max(maxActive, active);
        await new Promise((r) => setTimeout(r, 25));
        active--;
        return new Response(JSON.stringify({ id: "Q0", total: 0, result: [] }), {
          status: 200,
          headers: {
            "x-rate-limit-policy": "trade-search-request-limit",
            "x-rate-limit-rules": "Ip",
            "x-rate-limit-ip": "5:10:60",
            "x-rate-limit-ip-state": `${Math.min(4, searches)}:10:0`,
          },
        });
      }
      return base(input, init);
    }) as typeof fetch;
    const prev = process.env.EXILE_MCP_COMP_LEVEL_CONCURRENCY;
    process.env.EXILE_MCP_COMP_LEVEL_CONCURRENCY = "2";
    try {
      const out = await priceItemWithComps({ item_text: RING, liveComps: true, trade: trade(f) });
      expect(out.pricingMethod).toBe("heuristic_fallback");
      expect(out.priceStatus).toBe("no_live_comps");
      expect(out.priceSource).toBe("none");
      // 4 unique levels: level 0 alone, then at most 2 at a time.
      expect(searches).toBe(4);
      expect(maxActive).toBeGreaterThanOrEqual(2);
    } finally {
      if (prev === undefined) delete process.env.EXILE_MCP_COMP_LEVEL_CONCURRENCY;
      else process.env.EXILE_MCP_COMP_LEVEL_CONCURRENCY = prev;
    }
  });

  it("serves repeated price checks from the per-level disk cache without network calls", async () => {
    const dir = mkdtempSync(join(tmpdir(), "exile-comp-cache-"));
    const base = recordedTrade2Fetch(pack);
    let calls = 0;
    const counted = (async (input: string | URL | Request, init?: RequestInit) => {
      calls++;
      return base(input, init);
    }) as typeof fetch;
    const cachedTrade = { fetchImpl: counted, cacheDir: dir, nowImpl: () => 1_700_000_000_000, sleepImpl: async () => {} };
    try {
      const first = await priceItemWithComps({
        item_text: RING,
        liveComps: true,
        divine_in_exalted: 250,
        chaos_per_divine: 20,
        trade: cachedTrade,
      });
      expect(first.pricingMethod).toBe("live_comps");
      const firstCalls = calls;
      expect(firstCalls).toBeGreaterThan(0);
      // Reset the in-memory /search cache: the comp-level disk cache must still absorb the repeat.
      clearTrade2SearchCache();
      resetTrade2RateLimitState();
      const second = await priceItemWithComps({
        item_text: RING,
        liveComps: true,
        divine_in_exalted: 250,
        chaos_per_divine: 20,
        trade: cachedTrade,
      });
      expect(second.pricingMethod).toBe("live_comps");
      expect(calls).toBe(firstCalls);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("Trust-2 honesty, comp integrity, and heuristic guards", () => {
  it("never marks level-3 (1-mod 55%) standard fallback as live_verified and keeps its listings", async () => {
    const ITEM = [
      "Item Class: Gloves",
      "Rarity: Rare",
      "Iron Grip",
      "Polished Bracers",
      "--------",
      "Item Level: 75",
      "--------",
      "Adds 21 to 37 Cold Damage to Attacks",
      "16% increased Attack Speed",
      "Gain Deflection Rating equal to 22% of Evasion Rating",
      "+30% to Fire Resistance",
    ].join("\n");

    const bodies: any[] = [];
    const f = (async (input: string | URL | Request, init?: RequestInit) => {
      const url = String(input);
      if (url.includes("/exchange/")) {
        return new Response(
          JSON.stringify({
            result: {
              a: { listing: { offers: [{ exchange: { amount: 30, currency: "chaos" }, item: { amount: 1, currency: "divine" } }] } },
            },
          }),
          { status: 200 },
        );
      }
      if (url.includes("/search/")) {
        bodies.push(JSON.parse(String(init?.body ?? "{}")));
        const idx = bodies.length - 1;
        // Levels 0, 1, 2 return 0; only Level 3 (1-mod 55%) returns 5 listings.
        if (idx < 3) {
          return new Response(JSON.stringify({ id: `Q${idx}`, total: 0, result: [] }), { status: 200 });
        }
        return new Response(JSON.stringify({ id: "Q3", total: 5, result: ["l0", "l1", "l2", "l3", "l4"] }), { status: 200 });
      }
      if (url.includes("/fetch/")) {
        return new Response(
          JSON.stringify({
            result: [0, 1, 2, 3, 4].map((k) => ({
              id: `l${k}`,
              // Prices 2..6 div avoid triggering the <40%-of-3rd-lowest price-fixer trim rule (2 >= 0.4 * 4).
              listing: { price: { amount: 2 + k, currency: "divine" }, account: { name: `s_${k}` }, indexed: "2026-01-01T00:00:00Z" },
              item: { name: `G${k}`, typeLine: "Polished Bracers", ilvl: 75, explicitMods: ["16% increased Attack Speed"] },
            })),
          }),
          { status: 200 },
        );
      }
      return new Response("not found", { status: 404 });
    }) as typeof fetch;

    const out = await priceItemWithComps({
      item_text: ITEM,
      liveComps: true,
      divine_in_exalted: 250,
      chaos_per_divine: 30,
      trade: trade(f),
    });

    expect(out.priceStatus).toBe("thin_market");
    expect(out.emptyReason).toBe("thin_comps");
    expect(out.priceSource).toBe("live_comps");
    expect(out.estimatedMinDiv).toBeNull();
    expect(out.estimatedMaxDiv).toBeNull();
    expect(out.comps.listings.length).toBe(5);
    expect(out.comps.usedLevel).toBe(3);
    // Level 0 must guard min_ilvl even for ilvl < 81 (75 - 3 = 72)
    expect(bodies[0].query.filters.type_filters.filters.ilvl.min).toBe(72);
    // Never send spread_sample on any level
    expect(bodies.every((b) => b.query.spread_sample !== true)).toBe(true);
  });

  it("keeps fractured:true across all levels, sets corrupted:false for uncorrupted tablets/waystones, and records unresolved keyMods", async () => {
    const FRAC_RARE = [
      "Item Class: Gloves",
      "Rarity: Rare",
      "Doom Claw",
      "Polished Bracers",
      "--------",
      "Item Level: 78",
      "--------",
      "Adds 21 to 37 Cold Damage to Attacks (fractured)",
      "16% increased Attack Speed",
      "Gain Deflection Rating equal to 22% of Evasion Rating",
      "Completely Fake Unresolvable Custom Mod 999%",
      "--------",
      "Fractured Item",
    ].join("\n");

    const bodies: any[] = [];
    const f = (async (input: string | URL | Request, init?: RequestInit) => {
      const url = String(input);
      if (url.includes("/search/")) {
        bodies.push(JSON.parse(String(init?.body ?? "{}")));
        return new Response(JSON.stringify({ id: `QF${bodies.length}`, total: 0, result: [] }), { status: 200 });
      }
      return new Response(JSON.stringify({ result: [] }), { status: 200 });
    }) as typeof fetch;

    const out = await priceItemWithComps({
      item_text: FRAC_RARE,
      liveComps: true,
      divine_in_exalted: 250,
      chaos_per_divine: 30,
      trade: trade(f),
    });

    expect(out.priceStatus).toBe("no_live_comps");
    expect(out.keyMods.some((m) => m.label.includes("Completely Fake Unresolvable") && m.included === false && m.omittedReason === "unresolved_stat_id")).toBe(true);
    expect(bodies.length).toBeGreaterThanOrEqual(2);
    for (const b of bodies) {
      expect(b.query.filters.misc_filters.filters.fractured_item.option).toBe("true");
    }

    const UNCORRUPTED_WS = [
      "Item Class: Waystones",
      "Rarity: Rare",
      "Clean Map",
      "Waystone (Tier 15)",
      "--------",
      "Waystone Tier: 15",
      "Pack Size: +20%",
      "--------",
      "20% increased Monster Damage",
    ].join("\n");
    const wsBodies: any[] = [];
    resetTrade2RateLimitState();
    await priceItemWithComps({
      item_text: UNCORRUPTED_WS,
      liveComps: true,
      divine_in_exalted: 250,
      chaos_per_divine: 30,
      trade: trade((async (input: string | URL | Request, init?: RequestInit) => {
        if (String(input).includes("/search/")) {
          wsBodies.push(JSON.parse(String(init?.body ?? "{}")));
          return new Response(JSON.stringify({ id: "QWS", total: 0, result: [] }), { status: 200 });
        }
        return new Response(JSON.stringify({ result: [] }), { status: 200 });
      }) as typeof fetch),
    });
    expect(wsBodies[0].query.filters.misc_filters.filters.corrupted.option).toBe("false");
  });

  it("gates the +58 clean crafting base bonus on low-tier/junk bases and refuses rare-mod scoring for Uniques", () => {
    const JUNK_BASE = [
      "Item Class: Bows",
      "Rarity: Rare",
      "Junk Horn",
      "Crude Bow",
      "--------",
      "Item Level: 82",
      "--------",
      '{ Prefix Modifier "Merciless" (Tier: 1) — Damage, Physical, Attack }',
      "177(170-179)% increased Physical Damage",
    ].join("\n");

    const junkEst = pricePoe2Item({ item_text: JUNK_BASE, divine_in_exalted: 250, chaos_per_divine: 30 });
    expect(junkEst.confidence).toBe("low");
    expect(junkEst.estimatedMaxDiv).toBeLessThan(1);

    const UNIQUE = [
      "Item Class: Belts",
      "Rarity: Unique",
      "Headhunter",
      "Heavy Belt",
      "--------",
      "Item Level: 82",
      "--------",
      "+48 to Strength",
      "+42 to Dexterity",
      "+55 to maximum Life",
    ].join("\n");
    const uniqueEst = pricePoe2Item({ item_text: UNIQUE, divine_in_exalted: 250, chaos_per_divine: 30 });
    expect(uniqueEst.confidence).toBe("low");
    expect(uniqueEst.synergyScore).toBe(0);
    expect(uniqueEst.estimatedMinDiv).toBe(0);
    expect(uniqueEst.estimatedMaxDiv).toBe(0);
    expect(uniqueEst.modBreakdown).toEqual([]);
    expect(uniqueEst.caveat).toMatch(/rare affix-tier scoring/i);
  });

  it("serves repeat live_comps checks from the 60s in-memory LRU cache", async () => {
    let calls = 0;
    const base = recordedTrade2Fetch(pack);
    const counted = (async (input: string | URL | Request, init?: RequestInit) => {
      calls++;
      return base(input, init);
    }) as typeof fetch;
    const cachedTrade = { fetchImpl: counted, nowImpl: () => 1_800_000_000_000, sleepImpl: async () => {} };

    const first = await priceItemWithComps({
      item_text: RING,
      liveComps: true,
      divine_in_exalted: 250,
      chaos_per_divine: 20,
      trade: cachedTrade,
    });
    expect(first.priceStatus).toBe("live_verified");
    const firstCalls = calls;
    const second = await priceItemWithComps({
      item_text: RING,
      liveComps: true,
      divine_in_exalted: 250,
      chaos_per_divine: 20,
      trade: cachedTrade,
    });
    expect(second.priceStatus).toBe("live_verified");
    expect(calls).toBe(firstCalls);
  });
});

describe("PoE 2 1.0.0c live item comp pricing accuracy regressions", () => {
  const HAVOC_SLICER = [
    "Item Class: Two Hand Swords",
    "Rarity: Rare",
    "Havoc Slicer",
    "Greatsword",
    "--------",
    "Quality: +20% (augmented)",
    "Physical Damage: 404-910 (augmented)",
    "Attacks per Second: 1.24 (augmented)",
    "--------",
    "Sockets: S S",
    "--------",
    "Item Level: 82",
    "--------",
    "168% increased Physical Damage",
    "43% increased Physical Damage",
    "24% increased Attack Speed",
    "+3 to Level of all Attack Skills",
    "+120 to Accuracy Rating",
    "--------",
    "Fractured Item",
  ].join("\n");

  const DECREE_OF_ACUITY = [
    "Item Class: Helmets",
    "Rarity: Unique",
    "Decree of Acuity",
    "Ancient Visor",
    "--------",
    "Quality: +20% (augmented)",
    "Armour: 240 (augmented)",
    "Energy Shield: 90 (augmented)",
    "--------",
    "Sockets: S S",
    "--------",
    "Item Level: 82",
    "--------",
    "+35% to Fire Resistance",
    "+28% to Cold Resistance",
    "+80 to maximum Life",
    "--------",
    "Corrupted",
  ].join("\n");

  const CHASE_ABYSS_TABLET_4MOD = [
    "Item Class: Tablets",
    "Rarity: Rare",
    "Swarm Echo",
    "Abyss Tablet",
    "--------",
    "Uses Remaining: 10",
    "--------",
    "Item Level: 82",
    "--------",
    "Abysses in Map have 35% increased chance to lead to an Abyssal Depths",
    "22% increased Gold found in Map",
    "18% increased Rarity of Items found",
    "Monsters have 15% increased Ailment Threshold",
  ].join("\n");

  const makeSimpleFetch = (
    searchBodies: any[],
    onSearch: (body: any, idx: number) => { total: number; listings: Array<{ amount: number; currency: string }> },
  ): typeof fetch => {
    const listingsByQid = new Map<string, Array<{ amount: number; currency: string }>>();
    return (async (input: string | URL | Request, init?: RequestInit) => {
      const url = String(input);
      if (url.includes("/api/trade2/search/")) {
        const body = JSON.parse(String(init?.body ?? "{}"));
        const idx = searchBodies.length;
        searchBodies.push(body);
        const res = onSearch(body, idx);
        const qid = `QACC_${idx}`;
        listingsByQid.set(qid, res.listings);
        return new Response(
          JSON.stringify({ id: qid, total: res.total, result: res.listings.map((_, k) => `${qid}_${k}`) }),
          { status: 200 },
        );
      }
      if (url.includes("/api/trade2/fetch/")) {
        const rawIds = url.split("/fetch/")[1]!.split("?")[0]!.split(",");
        const qid = rawIds[0]!.split("_").slice(0, 2).join("_");
        const listings = listingsByQid.get(qid) ?? [];
        return new Response(
          JSON.stringify({
            result: rawIds.map((id) => {
              const k = Number(id.split("_").pop());
              const price = listings[k]!;
              return {
                id,
                listing: { price: { amount: price.amount, currency: price.currency, type: "~price" }, indexed: "2026-01-01T00:00:00Z", account: { name: `acc_${k}` } },
                item: { name: "Mock Comp", typeLine: "Mock Base", ilvl: 82, properties: [], explicitMods: [] },
              };
            }),
          }),
          { status: 200 },
        );
      }
      return new Response("not found", { status: 404 });
    }) as typeof fetch;
  };

  it("Havoc Slicer (815 pDPS 2H Greatsword) uses rune_sockets and avoids double-constraining local phys/AS mods alongside min_pdps", async () => {
    const bodies: any[] = [];
    const out = await priceItemWithComps({
      item_text: HAVOC_SLICER,
      liveComps: true,
      divine_in_exalted: 250,
      chaos_per_divine: 30,
      trade: trade(
        makeSimpleFetch(bodies, () => ({
          total: 5,
          listings: [
            { amount: 25, currency: "divine" },
            { amount: 28, currency: "divine" },
            { amount: 30, currency: "divine" },
            { amount: 32, currency: "divine" },
            { amount: 35, currency: "divine" },
          ],
        })),
      ),
    });

    expect(out.pricingMethod).toBe("live_comps");
    expect(out.comps.usedLevel).toBe(0);
    // Header pDPS = ((404 + 910) / 2) * 1.24 = 814.68 -> round1 = 814.7 -> floor(814.7 * 0.9) = 733
    expect(bodies[0].query.filters.equipment_filters.filters.pdps.min).toBe(733);
    expect(bodies[0].query.filters.equipment_filters.filters.dps.min).toBe(733);
    expect(bodies[0].query.filters.equipment_filters.filters.rune_sockets.min).toBe(2);
    expect(bodies[0].query.filters.misc_filters.filters.gem_sockets).toBeUndefined();
    expect(bodies[0].query.filters.misc_filters.filters.fractured_item.option).toBe("true");

    const statFilters0: Array<{ id: string }> = bodies[0].query.stats[0].filters;
    const statLabels0 = out.comps.levels[0]!.stats.join("|");
    // Raw local phys%, hybrid phys%, and attack speed must NOT double-constrain min_pdps/min_dps
    expect(statLabels0).not.toMatch(/168% increased Physical Damage|43% increased Physical Damage|211% increased Physical Damage|24% increased Attack Speed/i);
    // Non-DPS high-value mod (+3 Attack Skills) MUST remain
    expect(statLabels0).toMatch(/\+3 to Level of all Attack Skills/i);
    expect(statFilters0.length).toBeGreaterThanOrEqual(1);
    expect(out.keyMods.some((m) => m.label === "211% increased Physical Damage" && !m.included && m.omittedReason === "covered_by_pseudo")).toBe(true);
    expect(out.caveat).not.toMatch(/socket filter was dropped/i);
  });

  it("Decree of Acuity (2-socket corrupted Unique) filters equipment_filters.rune_sockets at L0-L2 and warns if L3 drops the socket filter", async () => {
    const l2Bodies: any[] = [];
    const matchedL2 = await priceItemWithComps({
      item_text: DECREE_OF_ACUITY,
      liveComps: true,
      divine_in_exalted: 250,
      chaos_per_divine: 30,
      trade: trade(
        makeSimpleFetch(l2Bodies, (body) => {
          const hasRuneSockets = body?.query?.filters?.equipment_filters?.filters?.rune_sockets?.min === 2;
          const hasStats = (body?.query?.stats?.[0]?.filters?.length ?? 0) > 0;
          if (hasRuneSockets && !hasStats) {
            return {
              total: 4,
              listings: [
                { amount: 2, currency: "divine" },
                { amount: 2.2, currency: "divine" },
                { amount: 2.5, currency: "divine" },
                { amount: 3, currency: "divine" },
              ],
            };
          }
          return { total: 0, listings: [] };
        }),
      ),
    });

    expect(matchedL2.pricingMethod).toBe("live_comps");
    expect(matchedL2.comps.usedLevel).toBe(2);
    expect(matchedL2.estimatedMinDiv).toBeGreaterThanOrEqual(2);
    // L0, L1, L2 must ALL use equipment_filters.rune_sockets.min = 2 (never misc_filters.gem_sockets)
    expect(l2Bodies.length).toBeGreaterThanOrEqual(3);
    for (const b of l2Bodies.slice(0, 3)) {
      expect(b.query.filters.equipment_filters.filters.rune_sockets.min).toBe(2);
      expect(b.query.filters.misc_filters.filters.gem_sockets).toBeUndefined();
      expect(b.query.filters.misc_filters.filters.corrupted.option).toBe("true");
    }
    expect(matchedL2.caveat).not.toMatch(/socket filter was dropped/i);

    clearCompPriceCache();
    clearTrade2SearchCache();
    resetTrade2RateLimitState();

    const l3Bodies: any[] = [];
    const fellBackL3 = await priceItemWithComps({
      item_text: DECREE_OF_ACUITY,
      liveComps: true,
      divine_in_exalted: 250,
      chaos_per_divine: 30,
      trade: trade(
        makeSimpleFetch(l3Bodies, (body) => {
          if (body?.query?.filters?.equipment_filters?.filters?.rune_sockets?.min === 2) {
            return { total: 0, listings: [] };
          }
          return {
            total: 5,
            listings: [
              { amount: 3, currency: "exalted" },
              { amount: 3, currency: "exalted" },
              { amount: 4, currency: "exalted" },
              { amount: 4, currency: "exalted" },
              { amount: 5, currency: "exalted" },
            ],
          };
        }),
      ),
    });

    expect(fellBackL3.pricingMethod).toBe("live_comps");
    expect(fellBackL3.caveat).toMatch(/2-socket rune filter was dropped/i);
    expect(fellBackL3.sellingTips.some((t) => /Socket filter dropped.*2 rune socket/i.test(t))).toBe(true);
  });

  it("4-mod chase Tablet queries all 4 mods at L0 before relaxing to top3 -> top2 -> top1 -> bare floor", async () => {
    const bodies: any[] = [];
    let clock = 1_900_000_000_000;
    const out = await priceItemWithComps({
      item_text: CHASE_ABYSS_TABLET_4MOD,
      liveComps: true,
      divine_in_exalted: 250,
      chaos_per_divine: 30,
      trade: {
        ...trade(makeSimpleFetch(bodies, () => ({ total: 0, listings: [] }))),
        nowImpl: () => {
          clock += 15_000;
          return clock;
        },
      },
    });

    expect(out.priceStatus).toBe("no_live_comps");
    expect(out.comps.levels.map((l) => l.stats.length)).toEqual([5, 4, 3, 2, 1]);
    expect(bodies).toHaveLength(5);
    expect(bodies[0].query.type).toBe("Abyss Tablet");
    expect(bodies.map((b) => b.query.stats?.[0]?.filters?.length ?? 0)).toEqual([4, 3, 2, 1, 0]);
  });
});

describe("bare rune / soul core / socketable pricing", () => {
  it("prices bare 'Farrul's Rune of the Hunt' from poe2scout runes category instead of no_searchable_mods", async () => {
    const scoutFetch = (async (input: string | URL | Request) => {
      const url = String(input);
      if (url.includes("api.poe2scout.com") && url.includes("category=runes")) {
        return new Response(
          JSON.stringify({
            CurrentPage: 1,
            Pages: 1,
            Total: 1,
            Items: [
              {
                Text: "Farrul's Rune of the Hunt",
                ApiId: "farruls-rune-of-the-hunt",
                CategoryApiId: "runes",
                CurrentPrice: 12.73,
                CurrentQuantity: 85,
              },
            ],
          }),
          { status: 200, headers: { "content-type": "application/json" } },
        );
      }
      throw new Error(`Unexpected URL: ${url}`);
    }) as typeof fetch;

    const out = await priceItemWithComps({
      item_text: "Farrul's Rune of the Hunt",
      league: "Conquerors of Wraeclast",
      liveComps: true,
      divine_in_exalted: 250,
      chaos_per_divine: 30,
      trade: trade(scoutFetch),
    });

    expect(out.pricingMethod).toBe("live_comps");
    expect(out.priceStatus).toBe("live_verified");
    expect(out.priceSource).toBe("live_comps");
    expect(out.zeroCompFallback).toBe(false);
    expect(out.emptyReason).toBeUndefined();
    expect(out.confidence).toBe("high");
    expect(out.tierBand).toBeNull();
    expect(out.estimatedMinEx).toBe(12.73);
    expect(out.estimatedMaxEx).toBe(12.73);
    expect(out.estimatedMinChaos).toBeCloseTo(1.53, 2);
    expect(out.recommendedListCurrency).toBe("chaos");
    expect(out.caveat).toMatch(/poe2scout/i);
    expect(out.caveat).toMatch(/runes/i);
    expect(typeof out.compSearchUrl).toBe("string");
    expect(out.compSearchUrl).toMatch(/^https:\/\/www\.pathofexile\.com\/trade2\/search\//);
  });

  it("prices bare 'Greater Rune of Alacrity' in divine tier from poe2scout runes category", async () => {
    const scoutFetch = (async (input: string | URL | Request) => {
      const url = String(input);
      if (url.includes("api.poe2scout.com") && url.includes("category=runes")) {
        return new Response(
          JSON.stringify({
            CurrentPage: 1,
            Pages: 1,
            Total: 1,
            Items: [
              {
                Text: "Greater Rune of Alacrity",
                ApiId: "greater-rune-of-alacrity",
                CategoryApiId: "runes",
                CurrentPrice: 1473.39,
                CurrentQuantity: 40,
              },
            ],
          }),
          { status: 200, headers: { "content-type": "application/json" } },
        );
      }
      throw new Error(`Unexpected URL: ${url}`);
    }) as typeof fetch;

    const out = await priceItemWithComps({
      item_text: "Greater Rune of Alacrity",
      league: "Conquerors of Wraeclast",
      liveComps: true,
      divine_in_exalted: 250,
      chaos_per_divine: 30,
      trade: trade(scoutFetch),
    });

    expect(out.priceStatus).toBe("live_verified");
    expect(out.priceSource).toBe("live_comps");
    expect(out.recommendedListCurrency).toBe("divine");
    expect(out.estimatedMinEx).toBe(1473.39);
    expect(out.estimatedMinDiv).toBeCloseTo(5.89, 2);
    expect(out.confidence).toBe("medium");
  });

  it("checks direct poe2scout apiId lookup for 'Jiquani's Soul Core of Severing' (misfiled under vaal)", async () => {
    const seenUrls: string[] = [];
    const makeFetch = (directPrice: number | null) =>
      (async (input: string | URL | Request) => {
        const url = String(input);
        seenUrls.push(url);
        if (url.includes("api.poe2scout.com") && url.includes("category=ultimatum")) {
          return new Response(JSON.stringify({ CurrentPage: 1, Pages: 1, Total: 0, Items: [] }), {
            status: 200,
            headers: { "content-type": "application/json" },
          });
        }
        if (url.includes("api.poe2scout.com") && url.includes("/Currencies/jiquanis-soul-core-of-severing")) {
          return new Response(
            JSON.stringify({
              ApiId: "jiquanis-soul-core-of-severing",
              Text: "Jiquani's Soul Core of Severing",
              CategoryApiId: "vaal",
              CurrentPrice: directPrice,
            }),
            { status: 200, headers: { "content-type": "application/json" } },
          );
        }
        throw new Error(`Unexpected URL: ${url}`);
      }) as typeof fetch;

    const emptyOut = await priceItemWithComps({
      item_text: "Jiquani's Soul Core of Severing",
      league: "Conquerors of Wraeclast",
      liveComps: true,
      divine_in_exalted: 250,
      chaos_per_divine: 30,
      trade: trade(makeFetch(null)),
    });

    expect(seenUrls.some((u) => u.includes("/Currencies/jiquanis-soul-core-of-severing"))).toBe(true);
    expect(emptyOut.priceStatus).toBe("no_live_comps");
    expect(emptyOut.emptyReason).toBe("zero_listings");
    expect(emptyOut.caveat).toMatch(/vaal/i);
    expect(emptyOut.caveat).toMatch(/no live price data/i);
    expect(typeof emptyOut.compSearchUrl).toBe("string");
    expect(emptyOut.compSearchUrl).toMatch(/^https:\/\/www\.pathofexile\.com\/trade2\/search\//);

    clearCompPriceCache();
    clearTrade2SearchCache();
    resetTrade2RateLimitState();

    const pricedOut = await priceItemWithComps({
      item_text: "Jiquani's Soul Core of Severing",
      league: "Conquerors of Wraeclast",
      liveComps: true,
      divine_in_exalted: 250,
      chaos_per_divine: 30,
      trade: trade(makeFetch(500)),
    });

    expect(pricedOut.priceStatus).toBe("live_verified");
    expect(pricedOut.priceSource).toBe("live_comps");
    expect(pricedOut.estimatedMinEx).toBe(500);
    expect(pricedOut.estimatedMinDiv).toBe(2);
    expect(pricedOut.recommendedListCurrency).toBe("divine");
    expect(pricedOut.caveat).toMatch(/vaal/i);
  });

  it("still returns no_searchable_mods for removed runes and unknown bare names", async () => {
    const failFetch = (async () => {
      throw new Error("should not hit network");
    }) as typeof fetch;

    const removed = await priceItemWithComps({
      item_text: "Vision Rune",
      liveComps: true,
      trade: trade(failFetch),
    });
    expect(removed.emptyReason).toBe("no_searchable_mods");

    const unknown = await priceItemWithComps({
      item_text: "Totally Unknown Widget",
      liveComps: true,
      trade: trade(failFetch),
    });
    expect(unknown.emptyReason).toBe("no_searchable_mods");
  });

  it("honours liveComps:false for bare runes without network access", async () => {
    const failFetch = (async () => {
      throw new Error("should not hit network");
    }) as typeof fetch;

    const out = await priceItemWithComps({
      item_text: "Farrul's Rune of the Hunt",
      liveComps: false,
      trade: trade(failFetch),
    });
    expect(out.priceStatus).toBe("no_live_comps");
    expect(out.emptyReason).toBe("live_disabled");
  });
});

describe("tablet comp pricing integer count & plural regex regressions", () => {
  afterEach(() => {
    clearTrade2DynamicStatsRegistry();
  });

  const TABLET_DYNAMIC_STATS = [
    { id: "explicit.stat_tablet_rand_mod", text: "Map has # additional random Modifiers", type: "explicit" },
    { id: "explicit.stat_tablet_rand_mod_sg", text: "Map has # additional random Modifier", type: "explicit" },
    { id: "explicit.stat_tablet_strongboxes", text: "Map contains # additional Strongboxes", type: "explicit" },
    { id: "explicit.stat_tablet_strongbox_sg", text: "Map contains an additional Strongbox", type: "explicit" },
    { id: "explicit.stat_tablet_abysses", text: "Map contains # additional Abysses", type: "explicit" },
    { id: "explicit.stat_tablet_abyss_sg", text: "Map contains an additional Abyss", type: "explicit" },
    { id: "explicit.stat_tablet_rare_abyss", text: "# additional Rare Monsters are spawned from Abysses in Map", type: "explicit" },
    { id: "explicit.stat_tablet_pack_size", text: "#% increased Pack Size in Map", type: "explicit" },
    { id: "explicit.stat_tablet_delirium_slower", text: "Delirium Fog in Map dissipates #% slower", type: "explicit" },
    { id: "explicit.stat_tablet_vaal_crystals", text: "#% chance to gain # additional Crystals from Vaal Beacons in Map", type: "explicit" },
    { id: "explicit.stat_tablet_vaal_crystal_sg", text: "#% chance to gain an additional Crystal from Vaal Beacons in Map", type: "explicit" },
  ];

  const makeEmptySearchFetch = (searchBodies: any[]): typeof fetch => {
    return (async (input: string | URL | Request, init?: RequestInit) => {
      const url = String(input);
      if (url.includes("/api/trade2/search/")) {
        searchBodies.push(JSON.parse(String(init?.body ?? "{}")));
        return new Response(JSON.stringify({ id: `QTAB_${searchBodies.length}`, total: 0, result: [] }), { status: 200 });
      }
      return new Response(JSON.stringify({ result: [] }), { status: 200 });
    }) as typeof fetch;
  };

  it("preserves exact small integer counts (<= 5, non-percentage) on tablets while still relaxing percentage mods", async () => {
    registerTrade2DynamicStats(TABLET_DYNAMIC_STATS);

    const TWO_COUNT_TABLET = [
      "Item Class: Tablets",
      "Rarity: Rare",
      "Gilded Echo",
      "Delirium Tablet",
      "--------",
      "Uses Remaining: 10",
      "--------",
      "Item Level: 82",
      "--------",
      "Map has 2 additional random Modifiers",
      "Map contains 2 additional Strongboxes",
      "25% increased Gold found in Map (Gold Piles)",
      "Delirium Fog in Map dissipates 25% slower",
    ].join("\n");

    const bodies: any[] = [];
    let clock = 1_950_000_000_000;
    const out = await priceItemWithComps({
      item_text: TWO_COUNT_TABLET,
      liveComps: true,
      divine_in_exalted: 250,
      chaos_per_divine: 30,
      trade: {
        ...trade(makeEmptySearchFetch(bodies)),
        nowImpl: () => {
          clock += 15_000;
          return clock;
        },
      },
    });

    expect(out.priceStatus).toBe("no_live_comps");
    expect(bodies).toHaveLength(5);

    const findFilterMin = (body: any, id: string): number | undefined =>
      body.query.stats?.[0]?.filters?.find((f: { id: string }) => f.id === id)?.value?.min;

    // L0 (4 mods, 0.9), L1 (3 mods, 0.9), L2 (2 mods, 0.75), L3 (1 mod, 0.7)
    // "2 additional random Modifiers" is the highest-scoring mod, included in L0-L3, and MUST stay min: 2 (never floored to 1).
    expect(findFilterMin(bodies[0], "explicit.stat_tablet_rand_mod")).toBe(2);
    expect(findFilterMin(bodies[1], "explicit.stat_tablet_rand_mod")).toBe(2);
    expect(findFilterMin(bodies[2], "explicit.stat_tablet_rand_mod")).toBe(2);
    expect(findFilterMin(bodies[3], "explicit.stat_tablet_rand_mod")).toBe(2);

    // "2 additional Strongboxes" must stay min: 2 on L0, L1, L2 (never floored to 1).
    expect(findFilterMin(bodies[0], "explicit.stat_tablet_strongboxes")).toBe(2);
    expect(findFilterMin(bodies[1], "explicit.stat_tablet_strongboxes")).toBe(2);
    expect(findFilterMin(bodies[2], "explicit.stat_tablet_strongboxes")).toBe(2);

    // Percentage mods continue to relax normally (25 * 0.9 = 22.5 -> 22; 25 * 0.75 = 18.75 -> 18).
    expect(findFilterMin(bodies[0], "explicit.stat_tablet_delirium_slower")).toBe(22);
    expect(findFilterMin(bodies[0], "explicit.stat_1276056105")).toBe(22);
  });

  it("relaxes small percentage mods (e.g. 5% Pack Size) while keeping non-percentage integer counts exact (2, 3)", async () => {
    registerTrade2DynamicStats(TABLET_DYNAMIC_STATS);

    const MIXED_ABYSS_TABLET = [
      "Item Class: Tablets",
      "Rarity: Rare",
      "Chasm Call",
      "Abyss Tablet",
      "--------",
      "Uses Remaining: 10",
      "--------",
      "Item Level: 82",
      "--------",
      "Map contains 2 additional Abysses",
      "3 additional Rare Monsters are spawned from Abysses in Map",
      "5% increased Pack Size in Map",
    ].join("\n");

    const bodies: any[] = [];
    let clock = 1_960_000_000_000;
    await priceItemWithComps({
      item_text: MIXED_ABYSS_TABLET,
      liveComps: true,
      divine_in_exalted: 250,
      chaos_per_divine: 30,
      trade: {
        ...trade(makeEmptySearchFetch(bodies)),
        nowImpl: () => {
          clock += 15_000;
          return clock;
        },
      },
    });

    const findFilterMin = (body: any, id: string): number | undefined =>
      body.query.stats?.[0]?.filters?.find((f: { id: string }) => f.id === id)?.value?.min;

    // Non-percentage counts stay exact across relaxation levels.
    expect(findFilterMin(bodies[0], "explicit.stat_tablet_abysses")).toBe(2);
    expect(findFilterMin(bodies[1], "explicit.stat_tablet_abysses")).toBe(2);
    expect(findFilterMin(bodies[2], "explicit.stat_tablet_abysses")).toBe(2);
    expect(findFilterMin(bodies[0], "explicit.stat_tablet_rare_abyss")).toBe(3);
    expect(findFilterMin(bodies[1], "explicit.stat_tablet_rare_abyss")).toBe(3);

    // 5% Pack Size is a percentage mod, so it still relaxes (floor(5 * 0.9) = 4).
    expect(findFilterMin(bodies[0], "explicit.stat_tablet_pack_size")).toBe(4);
  });

  it("ranks singular and plural tablet mod phrasings cleanly in buildCompStats", () => {
    registerTrade2DynamicStats(TABLET_DYNAMIC_STATS);

    const lines = [
      "10% increased Light Radius",
      "Map contains an additional Abyss",
      "Map contains 2 additional Abysses",
      "Map contains an additional Strongbox",
      "Map contains 2 additional Strongboxes",
      "Map has 1 additional random Modifier",
      "Map has 2 additional random Modifiers",
      "25% increased Gold found in Map (Gold Piles)",
      "Delirium Fog in Map dissipates 25% slower",
    ];
    const res = buildCompStats(lines, new Map(), { category: "Tablets" });
    const labels = res.mods.map((m) => m.label);

    // Light Radius is fluff; all 8 tablet mods (singular & plural) must resolve and be included.
    expect(res.omitted.map((o) => o.label)).toEqual(["10% increased Light Radius"]);
    expect(labels).toHaveLength(8);
    // Chase Abysses (plural & singular) rank ahead of random Modifier(s), Strongbox(es), Gold Piles, and Delirium Fog slower.
    expect(labels.slice(0, 2)).toEqual(
      expect.arrayContaining(["Map contains an additional Abyss", "Map contains 2 additional Abysses"]),
    );
    expect(labels.slice(2, 4)).toEqual(
      expect.arrayContaining(["Map has 1 additional random Modifier", "Map has 2 additional random Modifiers"]),
    );
    expect(labels.slice(4, 6)).toEqual(
      expect.arrayContaining(["Map contains an additional Strongbox", "Map contains 2 additional Strongboxes"]),
    );
    expect(labels.slice(6, 8)).toEqual(
      expect.arrayContaining([
        "25% increased Gold found in Map (Gold Piles)",
        "Delirium Fog in Map dissipates 25% slower",
      ]),
    );
  });

  it("normalizes values to 20% quality, forwards min_ward and twice_corrupted in levelParams", async () => {
    expect(normalizeValueAt20Quality(100, 0)).toBe(120);
    expect(normalizeValueAt20Quality(110, 10)).toBe(120);
    expect(normalizeValueAt20Quality(120, 20)).toBe(120);
    expect(normalizeValueAt20Quality(130, 25)).toBe(130);

    const WARD_HELM = [
      "Item Class: Helmets",
      "Rarity: Rare",
      "Twice Ward",
      "Runic Crown",
      "--------",
      "Quality: +0%",
      "Ward: 200",
      "--------",
      "Item Level: 82",
      "--------",
      "Twice Corrupted",
      "--------",
      "+90 to maximum Life",
      "+35% to Fire Resistance",
    ].join("\n");

    const makeWave2bMockFetch = (
      searchBodies: any[],
      listings: Array<{ amount: number; currency: string }> = [
        { amount: 2, currency: "divine" },
        { amount: 2.5, currency: "divine" },
        { amount: 3, currency: "divine" },
        { amount: 3.5, currency: "divine" },
        { amount: 4, currency: "divine" },
      ],
    ): typeof fetch => {
      return (async (input: string | URL | Request, init?: RequestInit) => {
        const url = String(input);
        if (url.includes("/api/trade2/exchange/")) {
          const body = JSON.parse(String(init?.body ?? "{}"));
          const have = body?.exchange?.have?.[0];
          const ratio = have === "divine" ? { have: 1, want: 30 } : { have: 10, want: 1 };
          return new Response(
            JSON.stringify({
              id: "EX_W2B",
              total: 1,
              result: {
                e1: {
                  listing: {
                    offers: [{ exchange: { currency: have, amount: ratio.have }, item: { currency: body?.exchange?.want?.[0], amount: ratio.want, stock: 100 } }],
                  },
                },
              },
            }),
            { status: 200 },
          );
        }
        if (url.includes("/api/trade2/search/")) {
          searchBodies.push(JSON.parse(String(init?.body ?? "{}")));
          return new Response(
            JSON.stringify({ id: "QW2B", total: listings.length, result: listings.map((_, k) => `w2b_${k}`) }),
            { status: 200 },
          );
        }
        if (url.includes("/api/trade2/fetch/")) {
          return new Response(
            JSON.stringify({
              result: listings.map((price, k) => ({
                id: `w2b_${k}`,
                listing: { price: { amount: price.amount, currency: price.currency, type: "~price" }, indexed: "2026-01-01T00:00:00Z", account: { name: `acc_${k}` } },
                item: { name: "Mock Comp", typeLine: "Mock Base", ilvl: 82, properties: [], explicitMods: [] },
              })),
            }),
            { status: 200 },
          );
        }
        return new Response("not found", { status: 404 });
      }) as typeof fetch;
    };

    const bodies: any[] = [];
    const out = await priceItemWithComps({
      item_text: WARD_HELM,
      liveComps: true,
      divine_in_exalted: 300,
      chaos_per_divine: 30,
      trade: trade(makeWave2bMockFetch(bodies)),
    });
    expect(out.pricingMethod).toBe("live_comps");
    expect(bodies[0].query.filters.equipment_filters.filters.ward.min).toBe(Math.floor(240 * 0.9));
    expect(bodies[0].query.filters.misc_filters.filters.corrupted.option).toBe("true");
    expect(bodies[0].query.filters.misc_filters.filters.twice_corrupted.option).toBe("true");
  });

  it("combines duplicate mod templates non-destructively and upgrades pseudo totals + emit-gated coverage", () => {
    const rawLines = [
      "+10% increased Fire Damage",
      "+15% increased Fire Damage",
      "+10% increased Fire Damage (implicit)",
      "+15 to Strength and Dexterity",
      "+12 to Strength and Intelligence",
      "+10 to maximum Life",
      "+10 to maximum Mana",
      "+12% to Cold Resistance",
    ];
    const snapshot = [...rawLines];
    const combined = combineDuplicateModLines(rawLines);
    expect(rawLines).toEqual(snapshot);
    expect(combined).toContain("+25% increased Fire Damage");
    expect(combined).toContain("+10% increased Fire Damage (implicit)");

    const res = buildCompStats(rawLines, new Map(), { category: "accessory.ring" });
    const byId = new Map(res.pseudo.map((p) => [p.id, p.base]));
    // Str = 15 + 12 = 27, Dex = 15, Int = 12 => Total attrs = 54 (no double counting!)
    expect(byId.get("pseudo.pseudo_total_attributes")).toBe(54);
    expect(byId.get("pseudo.pseudo_total_strength")).toBe(27);
    expect(byId.get("pseudo.pseudo_total_dexterity")).toBeUndefined();
    expect(byId.get("pseudo.pseudo_total_intelligence")).toBeUndefined();
    // Life = 10 + 27 * 2 = 64; Mana = 10 + 12 * 2 = 34
    expect(byId.get("pseudo.pseudo_total_life")).toBe(64);
    expect(byId.get("pseudo.pseudo_total_mana")).toBe(34);
    // Cold res 12% < 20% => NO elemental res pseudo emitted, so must NOT be marked covered_by_pseudo
    expect(byId.has("pseudo.pseudo_total_elemental_resistance")).toBe(false);
    expect(res.omitted.some((o) => o.label === "+12% to Cold Resistance" && o.omittedReason === "covered_by_pseudo")).toBe(false);
    expect(res.mods.some((m) => m.label === "+12% to Cold Resistance")).toBe(true);
    // Life and attributes ARE emitted, so they ARE covered_by_pseudo
    expect(res.omitted.some((o) => o.label === "+10 to maximum Life" && o.omittedReason === "covered_by_pseudo")).toBe(true);
    expect(res.omitted.some((o) => o.label === "+15 to Strength and Dexterity" && o.omittedReason === "covered_by_pseudo")).toBe(true);
  });

  it("computes robustCompFloor resistant to bait fixers and emits doubtFlags", async () => {
    expect(robustCompFloor([])).toBeNull();
    expect(robustCompFloor([1, 100, 105, 110, 115])).toBe(110);
    expect(robustCompFloor([1, 2, 3, 100, 110, 120])).toBe(120);
    expect(robustCompFloor([1, 2, 3, 4, 100, 110])).toBe(4); // capped at floor(6/2)=3 removals

    // Values [10, 10, 25, 50] keep bottom >= 40% of 3rd-lowest (10 >= 10) and top <= 3x median (50 <= 52.5)
    // so price-fixer/top-outlier trimming does not mask the spread test (Q3/Q1 = 31.25 / 10 = 3.125 >= 3).
    const listings = [
      { amount: 10, currency: "chaos" },
      { amount: 10, currency: "chaos" },
      { amount: 25, currency: "chaos" },
      { amount: 50, currency: "chaos" },
    ];
    const mockFetch: typeof fetch = async (input) => {
      const url = String(input);
      if (url.includes("/api/trade2/search/")) {
        return new Response(
          JSON.stringify({ id: "QDOUBT", total: listings.length, result: listings.map((_, k) => `d_${k}`) }),
          { status: 200 },
        );
      }
      if (url.includes("/api/trade2/fetch/")) {
        return new Response(
          JSON.stringify({
            result: listings.map((price, k) => ({
              id: `d_${k}`,
              listing: { price: { amount: price.amount, currency: price.currency, type: "~price" }, indexed: "2026-01-01T00:00:00Z", account: { name: `acc_${k}` } },
              item: { name: "Mock Quiver", typeLine: "Blunt Quiver", ilvl: 82, properties: [], explicitMods: [] },
            })),
          }),
          { status: 200 },
        );
      }
      return new Response("not found", { status: 404 });
    };

    const out = await priceItemWithComps({
      item_text: [
        "Item Class: Quivers",
        "Rarity: Rare",
        "Cap Quiver",
        "Blunt Quiver",
        "--------",
        "Item Level: 82",
        "--------",
        "+2 to Level of all Projectile Skills",
        "+90 to maximum Life",
      ].join("\n"),
      liveComps: true,
      minComps: 5,
      divine_in_exalted: 300,
      chaos_per_divine: 30,
      trade: trade(mockFetch),
    });
    expect(out.pricingMethod).toBe("live_comps");
    expect(out.doubtFlags).toEqual(expect.arrayContaining(["few_listings", "scattered", "above_level_cap"]));
  });

  it("enforces tier-strict fractured floor clamping and excludes T2+ listings post-fetch", async () => {
    const capturedQueries: Array<Record<string, unknown>> = [];
    const listings = [
      // T2 roll (30% < T1 floor 35%) — must be filtered out post-fetch
      { amount: 2, currency: "divine", fracMod: "30% increased Movement Speed (fractured)" },
      // Valid T1 rolls (35%)
      { amount: 20, currency: "divine", fracMod: "35% increased Movement Speed (fractured)" },
      { amount: 22, currency: "divine", fracMod: "35% increased Movement Speed (fractured)" },
      { amount: 24, currency: "divine", fracMod: "35% increased Movement Speed (fractured)" },
    ];
    const mockFetch: typeof fetch = async (input, init) => {
      const url = String(input);
      if (url.includes("/api/trade2/search/")) {
        if (init?.body) capturedQueries.push(JSON.parse(String(init.body)));
        return new Response(
          JSON.stringify({ id: "QFRACT1", total: listings.length, result: listings.map((_, k) => `f_${k}`) }),
          { status: 200 },
        );
      }
      if (url.includes("/api/trade2/fetch/")) {
        return new Response(
          JSON.stringify({
            result: listings.map((l, k) => ({
              id: `f_${k}`,
              listing: {
                price: { amount: l.amount, currency: l.currency, type: "~price" },
                indexed: "2026-01-01T00:00:00Z",
                account: { name: `frac_acc_${k}` },
              },
              item: {
                name: "Fractured Boots",
                typeLine: "Sekhema Sandals",
                ilvl: 82,
                properties: [],
                fracturedMods: [l.fracMod],
                explicitMods: [],
              },
            })),
          }),
          { status: 200 },
        );
      }
      return new Response("not found", { status: 404 });
    };

    const out = await priceItemWithComps({
      item_text: [
        "Item Class: Boots",
        "Rarity: Rare",
        "Fast Base",
        "Sekhema Sandals",
        "--------",
        "Item Level: 82",
        "--------",
        "35% increased Movement Speed (fractured)",
      ].join("\n"),
      liveComps: true,
      minComps: 3,
      divine_in_exalted: 300,
      chaos_per_divine: 30,
      trade: trade(mockFetch),
    });

    // T2 listing at 2 div must have been excluded, leaving only the 3 valid T1 listings (20/22/24 div)
    expect(out.pricingMethod).toBe("live_comps");
    expect(out.comps.count).toBe(3);
    expect(out.comps.chaos?.min).toBe(600); // 20 div * 30 chaos/div

    // Check that the queried stat min was clamped to >= 35 (not relaxed to 32/33)
    const statFilters = capturedQueries
      .flatMap((q) => {
        const query = q.query as { stats?: Array<{ type?: string; filters?: Array<{ id?: string; value?: { min?: number } }> }> } | undefined;
        return query?.stats ?? [];
      })
      .flatMap((s) => s.filters ?? []);
    const msFilters = statFilters.filter((f) => !String(f.id ?? "").includes("empty") && typeof f.value?.min === "number");
    expect(msFilters.length).toBeGreaterThan(0);
    for (const f of msFilters) {
      expect(f.value?.min).toBeGreaterThanOrEqual(35);
    }
  });

  it("emits stale warning and caps confidence at low when listing indexed timestamps are > 24 hours old", async () => {
    const nowMs = Date.parse("2026-12-28T00:00:00Z");
    const fourteenDaysAgo = new Date(nowMs - 14 * 24 * 60 * 60 * 1000).toISOString();
    const mockFetch: typeof fetch = async (input, init) => {
      const url = String(input);
      if (url.includes("/api/trade2/exchange/")) {
        const body = JSON.parse(String(init?.body)) as { query?: { want?: string[] } };
        const want = body.query?.want?.[0] ?? "divine";
        return new Response(
          JSON.stringify({
            result: {
              r1: {
                listing: {
                  offers: [
                    { exchange: { currency: "chaos", amount: want === "divine" ? 20 : 0.2 }, item: { currency: want, amount: 1 } },
                  ],
                },
              },
            },
          }),
          { status: 200 },
        );
      }
      if (url.includes("/api/trade2/search/")) {
        return new Response(
          JSON.stringify({ id: "QSTALE", total: 8, result: ["s1", "s2", "s3", "s4", "s5", "s6", "s7", "s8"] }),
          { status: 200 },
        );
      }
      if (url.includes("/api/trade2/fetch/")) {
        return new Response(
          JSON.stringify({
            result: Array.from({ length: 8 }, (_, i) => ({
              id: `s${i + 1}`,
              listing: {
                indexed: fourteenDaysAgo,
                account: { name: `seller_${i}` },
                price: { amount: 2 + i * 0.1, currency: "divine", type: "~b/o" },
              },
              item: { name: `Stale Ring ${i}`, baseType: "Gold Ring", ilvl: 82, explicitMods: ["+35% to Fire Resistance"] },
            })),
          }),
          { status: 200 },
        );
      }
      return new Response("not found", { status: 404 });
    };

    const out = await priceItemWithComps({
      item_text: RING,
      liveComps: true,
      trade: { fetchImpl: mockFetch, bypassCache: true, sleepImpl: async () => {}, nowImpl: () => nowMs },
    });
    expect(out.pricingMethod).toBe("live_comps");
    expect(out.confidence).toBe("low");
    expect(out.caveat).toMatch(/stale/i);
    expect(out.caveat).toMatch(/14 days/i);
    expect(out.warnings?.some((w) => /stale/i.test(w) && /14 days/i.test(w))).toBe(true);
  });

  it("labels poe2scout exchange rate fallback honestly as source: 'poe2scout'", async () => {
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
        return new Response(
          JSON.stringify({ id: "QSCOUT", total: 5, result: ["p1", "p2", "p3", "p4", "p5"] }),
          { status: 200 },
        );
      }
      if (url.includes("/api/trade2/fetch/")) {
        return new Response(
          JSON.stringify({
            result: Array.from({ length: 5 }, (_, i) => ({
              id: `p${i + 1}`,
              listing: {
                account: { name: `seller_${i}` },
                price: { amount: 1 + i * 0.1, currency: "divine", type: "~b/o" },
              },
              item: { name: `Ring ${i}`, baseType: "Gold Ring", ilvl: 82, explicitMods: ["+35% to Fire Resistance"] },
            })),
          }),
          { status: 200 },
        );
      }
      return new Response("not found", { status: 404 });
    };

    const out = await priceItemWithComps({
      item_text: RING,
      liveComps: true,
      trade: trade(mockFetch),
    });
    expect(out.comps.rates?.source).toBe("poe2scout");
  });

  it("formats pricing advice in whole divines or integer chaos without fractional divines", () => {
    expect(formatWholeDivineOrChaosPrice({ chaos: 20, chaosPerDivine: 20 })).toEqual({
      currency: "divine",
      amount: 1,
      label: "1 div",
    });
    expect(formatWholeDivineOrChaosPrice({ chaos: 34, chaosPerDivine: 20 })).toEqual({
      currency: "divine",
      amount: 2,
      label: "2 div",
    });
    expect(formatWholeDivineOrChaosPrice({ chaos: 19.4, chaosPerDivine: 20 })).toEqual({
      currency: "chaos",
      amount: 19,
      label: "19 chaos",
    });
    expect(formatWholeDivineOrChaosPrice({ chaos: 0.2, chaosPerDivine: 20 })).toEqual({
      currency: "chaos",
      amount: 1,
      label: "1 chaos",
    });
    expect(formatWholeDivineOrChaosPrice({ chaos: 0, chaosPerDivine: 20 })).toBeNull();
    expect(formatWholeDivineOrChaosPrice({ chaos: 10, chaosPerDivine: 0 })).toBeNull();
  });
});

describe("Fail-closed pricing, mismatch warnings, stale/price-fixer filtering & craft ceiling", () => {
  const CRAFTABLE_4MOD_RING = [
    "Item Class: Rings",
    "Rarity: Rare",
    "Blight Band",
    "Amethyst Ring",
    "--------",
    "Item Level: 82",
    "--------",
    "+19% to Chaos Resistance (implicit)",
    "--------",
    "+75 to maximum Life",
    "+36% to Fire Resistance",
    "+32% to Cold Resistance",
    "+40 to Strength",
  ].join("\n");

  const NOW_MS = Date.parse("2026-12-30T12:00:00Z");
  const FRESH_ISO = new Date(NOW_MS - 2 * 60 * 60 * 1000).toISOString(); // 2h ago
  const STALE_10D_ISO = new Date(NOW_MS - 10 * 24 * 60 * 60 * 1000).toISOString(); // 10d ago

  type MockCompSpec = {
    amount: number;
    currency: string;
    indexed?: string;
    account?: string;
    rarity?: "normal" | "magic" | "rare" | "unique";
    explicitMods?: string[];
    fracturedMods?: string[];
    desecratedMods?: string[];
    craftedMods?: string[];
    name?: string;
    baseType?: string;
  };

  const makeMockFetch = (
    specsByLevel: MockCompSpec[][],
    opts?: { chaosPerDiv?: number; exPerDiv?: number },
  ): typeof fetch => {
    const cpd = opts?.chaosPerDiv ?? 30;
    const epd = opts?.exPerDiv ?? 250;
    const cpe = cpd / epd;
    let searchIdx = 0;
    const byQuery = new Map<string, MockCompSpec[]>();
    return (async (input: string | URL | Request, init?: RequestInit) => {
      const url = String(input);
      if (url.includes("/api/trade2/exchange/")) {
        const body = JSON.parse(String(init?.body ?? "{}"));
        const have = body?.query?.have?.[0];
        const want = body?.query?.want?.[0];
        const amt =
          have === "chaos" && want === "divine" ? cpd : have === "exalted" && want === "divine" ? epd : cpe;
        return new Response(
          JSON.stringify({
            result: {
              r1: {
                listing: {
                  offers: [{ exchange: { currency: have, amount: amt }, item: { currency: want, amount: 1 } }],
                },
              },
            },
          }),
          { status: 200 },
        );
      }
      if (url.includes("/api/trade2/search/")) {
        const specs = specsByLevel[Math.min(searchIdx, specsByLevel.length - 1)] ?? [];
        const qid = `QTRUST_${searchIdx++}`;
        byQuery.set(qid, specs);
        return new Response(
          JSON.stringify({ id: qid, total: specs.length, result: specs.map((_, i) => `${qid}_${i}`) }),
          { status: 200 },
        );
      }
      if (url.includes("/api/trade2/fetch/")) {
        const rawIds = url.split("/fetch/")[1]!.split("?")[0]!.split(",");
        const qid = rawIds[0]!.split("_").slice(0, 2).join("_");
        const specs = byQuery.get(qid) ?? [];
        return new Response(
          JSON.stringify({
            result: rawIds.map((id) => {
              const i = Number(id.split("_").pop());
              const s = specs[i]!;
              return {
                id,
                listing: {
                  price: { amount: s.amount, currency: s.currency, type: "~price" },
                  indexed: s.indexed ?? FRESH_ISO,
                  account: { name: s.account ?? `seller_${i}` },
                },
                item: {
                  name: s.name ?? `Comp Ring ${i}`,
                  typeLine: s.baseType ?? "Amethyst Ring",
                  baseType: s.baseType ?? "Amethyst Ring",
                  ...(s.rarity ? { frameType: s.rarity === "rare" ? 2 : s.rarity === "magic" ? 1 : 0 } : {}),
                  ilvl: 82,
                  explicitMods: s.explicitMods ?? [],
                  ...(s.fracturedMods ? { fracturedMods: s.fracturedMods } : {}),
                  ...(s.desecratedMods ? { desecratedMods: s.desecratedMods } : {}),
                  ...(s.craftedMods ? { craftedMods: s.craftedMods } : {}),
                },
              };
            }),
          }),
          { status: 200 },
        );
      }
      return new Response("not found", { status: 404 });
    }) as typeof fetch;
  };

  const trustTrade = (fetchImpl: typeof fetch) => ({
    fetchImpl,
    bypassCache: true,
    sleepImpl: async () => {},
    nowImpl: () => NOW_MS,
  });

  it("refuses with refused_insufficient_comps and returns closest_comps mod/affix diffs when < 3 clean comps exist", async () => {
    const sparse: MockCompSpec[] = [
      {
        amount: 4,
        currency: "divine",
        explicitMods: [
          "+80 to maximum Life",
          "+38% to Fire Resistance",
          "+30% to Cold Resistance",
          "+35 to Strength",
          "+18% to Lightning Resistance",
          "+42 to maximum Mana",
        ],
      },
      {
        amount: 6,
        currency: "divine",
        explicitMods: [
          "+70 to maximum Life",
          "+34% to Fire Resistance",
          "+28% to Cold Resistance",
          "+15% increased Rarity of Items found",
        ],
        fracturedMods: ["+40 to Strength (fractured)"],
      },
    ];

    const out = await priceItemWithComps({
      item_text: CRAFTABLE_4MOD_RING,
      liveComps: true,
      trade: trustTrade(makeMockFetch([sparse, sparse, sparse, sparse])),
    });

    expect(out.pricing_confidence).toBe("refused_insufficient_comps");
    expect(out.confidence).toBe("low");
    expect(out.refused_reason).toMatch(/only 2 usable comp/i);
    // Strict fail-closed mode must NOT emit confident headline estimate numbers.
    expect(out.estimatedMinDiv).toBeNull();
    expect(out.estimatedMaxDiv).toBeNull();
    expect(out.estimatedMinChaos).toBeNull();
    expect(out.estimatedMaxChaos).toBeNull();
    expect(out.estimatedMinEx).toBeNull();
    expect(out.estimatedMaxEx).toBeNull();
    expect(out.recommendedStartPrice).toBeNull();
    expect(out.tierBand).toBeNull();

    // Closest comps carry exact mod/affix diffs vs the user's 4-mod ring (2 open affixes).
    expect(out.closest_comps).toHaveLength(2);
    const first = out.closest_comps![0]!;
    expect(first.compAffixCount).toBe(6);
    expect(first.compOpenAffixes).toBe(0);
    expect(first.userOpenAffixes).toBe(2);
    expect(first.openAffixDelta).toBe(-2);
    expect(first.fracturedMismatch).toBe(false);
    expect(first.sharedMods).toEqual(
      expect.arrayContaining(["+75 to maximum Life", "+36% to Fire Resistance", "+32% to Cold Resistance", "+40 to Strength"]),
    );
    expect(first.missingMods).toEqual([]);
    expect(first.extraMods).toEqual(expect.arrayContaining(["+18% to Lightning Resistance", "+42 to maximum Mana"]));

    const second = out.closest_comps![1]!;
    expect(second.fracturedMismatch).toBe(true);
    // Template normalization matches "+40 to Strength" against "+40 to Strength (fractured)", while fracturedMismatch flags the state diff.
    expect(second.sharedMods).toContain("+40 to Strength");
    expect(second.missingMods).toEqual([]);
    expect(second.extraMods).toEqual(["+15% increased Rarity of Items found"]);

    expect(checkPoe2Copy(out.refused_reason!).ok).toBe(true);
    expect(checkPoe2Copy(out.caveat).ok).toBe(true);
  });

  it("classifies pricing_confidence as high (>=5 fresh L0), medium (3-4 fresh L0), and low (relaxed L1)", async () => {
    const fiveFresh: MockCompSpec[] = [10, 11, 12, 13, 14].map((amt) => ({ amount: amt, currency: "divine" }));
    const highOut = await priceItemWithComps({
      item_text: CRAFTABLE_4MOD_RING,
      liveComps: true,
      trade: trustTrade(makeMockFetch([fiveFresh])),
    });
    expect(highOut.pricing_confidence).toBe("high");
    expect(highOut.confidence).toBe("high");

    clearCompPriceCache();
    clearTrade2SearchCache();
    resetTrade2RateLimitState();

    const fourFresh: MockCompSpec[] = [10, 11, 12, 13].map((amt) => ({ amount: amt, currency: "divine" }));
    const medOut = await priceItemWithComps({
      item_text: CRAFTABLE_4MOD_RING,
      liveComps: true,
      trade: trustTrade(makeMockFetch([fourFresh])),
    });
    expect(medOut.pricing_confidence).toBe("medium");
    expect(medOut.confidence).toBe("medium");

    clearCompPriceCache();
    clearTrade2SearchCache();
    resetTrade2RateLimitState();

    const relaxedOut = await priceItemWithComps({
      item_text: CRAFTABLE_4MOD_RING,
      liveComps: true,
      trade: trustTrade(makeMockFetch([[], fiveFresh, [], []])),
    });
    expect(relaxedOut.comps.usedLevel).toBe(1);
    expect(relaxedOut.pricing_confidence).toBe("low");
    expect(relaxedOut.confidence).toBe("low");
    expect(relaxedOut.warnings?.some((w) => /relaxed comp match/i.test(w))).toBe(true);
  });

  it("trims lowball price-fixer listings (<40% of 3rd-lowest) and absurd unsold top outliers (>3x median)", async () => {
    // Tukey alone misses 2 in [2, 10, 18, 22] (IQR=14, lo=-15); price-fixer rule catches 2 < 0.4 * 18 = 7.2.
    const lowballSummary = summarizeCompPrices([2, 10, 18, 22]);
    expect(lowballSummary.priceFixersRemoved).toBe(1);
    expect(lowballSummary.min).toBe(10);

    // Top outlier > 3x median (200 > 3 * 14 = 42) is trimmed explicitly.
    const topSummary = summarizeCompPrices([10, 12, 14, 15, 200]);
    expect(topSummary.topOutliersRemoved).toBe(1);
    expect(topSummary.max).toBe(15);

    const mixed: MockCompSpec[] = [
      { amount: 1, currency: "divine" }, // price-fixer bait (< 40% of 10 = 4)
      { amount: 10, currency: "divine" },
      { amount: 10, currency: "divine" },
      { amount: 11, currency: "divine" },
      { amount: 12, currency: "divine" },
      { amount: 100, currency: "divine" }, // absurd unsold top outlier (> 3x 11 = 33)
    ];

    const out = await priceItemWithComps({
      item_text: CRAFTABLE_4MOD_RING,
      liveComps: true,
      trade: trustTrade(makeMockFetch([mixed])),
    });

    expect(out.pricingMethod).toBe("live_comps");
    expect(out.priceFixersRemoved).toBe(1);
    expect(out.topOutliersRemoved).toBe(1);
    expect(out.comps.count).toBe(4);
    expect(out.comps.outliersRemoved).toBe(2);
    expect(out.comps.chaos?.min).toBe(300); // 10 div * 30 chaos/div
    expect(out.comps.chaos?.max).toBe(360); // 12 div * 30 chaos/div
    expect(out.doubtFlags).toEqual(expect.arrayContaining(["price_fixer_trimmed", "top_outlier_trimmed"]));
    expect(out.warnings?.some((w) => /price-fixer/i.test(w))).toBe(true);
    expect(out.warnings?.some((w) => /unsold high outlier/i.test(w))).toBe(true);
  });

  it("excludes stale (>7 days) listings when fresher listings exist, and refuses if <3 fresh remain", async () => {
    const mixedFreshAndStale: MockCompSpec[] = [
      { amount: 1, currency: "divine", indexed: STALE_10D_ISO },
      { amount: 2, currency: "divine", indexed: STALE_10D_ISO },
      { amount: 10, currency: "divine", indexed: FRESH_ISO },
      { amount: 11, currency: "divine", indexed: FRESH_ISO },
      { amount: 12, currency: "divine", indexed: FRESH_ISO },
      { amount: 13, currency: "divine", indexed: FRESH_ISO },
    ];

    const out = await priceItemWithComps({
      item_text: CRAFTABLE_4MOD_RING,
      liveComps: true,
      trade: trustTrade(makeMockFetch([mixedFreshAndStale])),
    });

    expect(out.pricingMethod).toBe("live_comps");
    expect(out.staleListingsExcluded).toBe(2);
    expect(out.comps.count).toBe(4);
    expect(out.comps.chaos?.min).toBe(300); // 10 div, stale 1-2 div excluded
    expect(out.pricing_confidence).toBe("medium");
    expect(out.doubtFlags).toContain("stale_listings");
    expect(out.warnings?.some((w) => /excluded 2 stale listing/i.test(w))).toBe(true);

    clearCompPriceCache();
    clearTrade2SearchCache();
    resetTrade2RateLimitState();

    // Only 2 fresh listings + 3 stale (>7d) listings -> refuse instead of padding with stale garbage!
    const mostlyStale: MockCompSpec[] = [
      { amount: 5, currency: "divine", indexed: STALE_10D_ISO },
      { amount: 6, currency: "divine", indexed: STALE_10D_ISO },
      { amount: 7, currency: "divine", indexed: STALE_10D_ISO },
      { amount: 11, currency: "divine", indexed: FRESH_ISO },
      { amount: 12, currency: "divine", indexed: FRESH_ISO },
    ];
    const refused = await priceItemWithComps({
      item_text: CRAFTABLE_4MOD_RING,
      liveComps: true,
      trade: trustTrade(makeMockFetch([mostlyStale, mostlyStale, mostlyStale, mostlyStale])),
    });
    expect(refused.pricing_confidence).toBe("refused_insufficient_comps");
    expect(refused.staleListingsExcluded).toBe(3);
    expect(refused.refused_reason).toMatch(/excluding 3 stale/i);
    expect(refused.closest_comps).toHaveLength(2);
    expect(refused.estimatedMinDiv).toBeNull();
  });

  it("flags open_affix_mismatch and fractured_mismatch when comparing a craftable 4-mod ring to filled 6-mod / fractured comps", async () => {
    const filledSixMod = [
      "+75 to maximum Life",
      "+36% to Fire Resistance",
      "+32% to Cold Resistance",
      "+40 to Strength",
      "+22% to Lightning Resistance",
      "+35 to maximum Mana",
    ];
    const comps: MockCompSpec[] = [
      { amount: 10, currency: "divine", explicitMods: filledSixMod },
      { amount: 11, currency: "divine", explicitMods: filledSixMod },
      { amount: 12, currency: "divine", explicitMods: filledSixMod },
      { amount: 13, currency: "divine", explicitMods: filledSixMod.slice(0, 5), fracturedMods: ["+35 to maximum Mana (fractured)"] },
      { amount: 14, currency: "divine", explicitMods: filledSixMod },
    ];

    const out = await priceItemWithComps({
      item_text: CRAFTABLE_4MOD_RING,
      liveComps: true,
      trade: trustTrade(makeMockFetch([comps])),
    });

    expect(out.pricingMethod).toBe("live_comps");
    expect(out.doubtFlags).toEqual(expect.arrayContaining(["open_affix_mismatch", "fractured_mismatch"]));
    expect(out.warnings?.some((w) => /open_affix_mismatch/i.test(w) && /filled 6-mod/i.test(w))).toBe(true);
    expect(out.warnings?.some((w) => /fractured_mismatch/i.test(w) && /1\/5/i.test(w))).toBe(true);
    for (const w of out.warnings ?? []) {
      expect(checkPoe2Copy(w)).toEqual({ ok: true, issues: [] });
    }
    expect(checkPoe2Copy(out.caveat)).toEqual({ ok: true, issues: [] });

    // Bare mock listings without explicitMods must NOT trigger false-positive open_affix_mismatch.
    clearCompPriceCache();
    clearTrade2SearchCache();
    resetTrade2RateLimitState();
    const bareComps: MockCompSpec[] = [10, 11, 12, 13, 14].map((amt) => ({ amount: amt, currency: "divine" }));
    const bareOut = await priceItemWithComps({
      item_text: CRAFTABLE_4MOD_RING,
      liveComps: true,
      trade: trustTrade(makeMockFetch([bareComps])),
    });
    expect(bareOut.doubtFlags ?? []).not.toContain("open_affix_mismatch");
    expect(bareOut.doubtFlags ?? []).not.toContain("fractured_mismatch");
  });

  it("emits overpriced_vs_craft_ceiling warning when asking comps exceed 2.0x craftEvEx (glossary-clean)", async () => {
    // 1 div = 30 chaos = 250 ex. Median comps = 12 div (3,000 ex).
    const comps: MockCompSpec[] = [10, 11, 12, 13, 14].map((amt) => ({ amount: amt, currency: "divine" }));

    // craftEvEx = 1000 ex (4 div) -> 2.0x ceiling = 8 div < 12 div median -> WARN!
    const overpriced = await priceItemWithComps({
      item_text: CRAFTABLE_4MOD_RING,
      liveComps: true,
      craftEvEx: 1000,
      trade: trustTrade(makeMockFetch([comps])),
    });
    expect(overpriced.craftCeiling).toMatchObject({
      craftEvEx: 1000,
      craftEvDiv: 4,
      ceilingEx: 2000,
      ceilingDiv: 8,
      medianRatio: 3,
      overpriced: true,
    });
    expect(overpriced.doubtFlags).toContain("overpriced_vs_craft_ceiling");
    expect(overpriced.warnings?.some((w) => /overpriced_vs_craft_ceiling/i.test(w))).toBe(true);
    expect(overpriced.sellingTips.some((t) => /overpriced_vs_craft_ceiling/i.test(t))).toBe(true);
    for (const w of overpriced.warnings ?? []) {
      expect(checkPoe2Copy(w)).toEqual({ ok: true, issues: [] });
    }
    expect(checkPoe2Copy(overpriced.caveat)).toEqual({ ok: true, issues: [] });

    clearCompPriceCache();
    clearTrade2SearchCache();
    resetTrade2RateLimitState();

    // craftEvEx = 2500 ex (10 div) -> 2.0x ceiling = 20 div >= 12 div median -> OK!
    const reasonable = await priceItemWithComps({
      item_text: CRAFTABLE_4MOD_RING,
      liveComps: true,
      craftEvEx: 2500,
      trade: trustTrade(makeMockFetch([comps])),
    });
    expect(reasonable.craftCeiling?.overpriced).toBe(false);
    expect(reasonable.doubtFlags ?? []).not.toContain("overpriced_vs_craft_ceiling");
  });
});

describe("priceItemWithComps freshness note (Discussion #6)", () => {
  let cacheDir: string;

  beforeEach(() => {
    cacheDir = mkdtempSync(join(tmpdir(), "exile-mcp-comp-freshness-"));
    clearTrade2SearchCache();
    clearExchangeRateCache();
    clearCompPriceCache();
    resetTrade2RateLimitState();
  });

  afterEach(() => {
    rmSync(cacheDir, { recursive: true, force: true });
  });

  it("reports separate listing and rate cache ages on converted prices and keeps live fetches clean", async () => {
    let now = 1_700_000_000_000;
    const baseFetch = recordedTrade2Fetch(pack);
    const league = "Conquerors of Wraeclast";

    // First verify a completely live run keeps freshness_note omitted and labels both inputs "just now".
    const liveDir = mkdtempSync(join(tmpdir(), "exile-mcp-comp-live-"));
    try {
      const liveOut = await priceItemWithComps({
        item_text: RING,
        league,
        liveComps: true,
        trade: { fetchImpl: baseFetch, cacheDir: liveDir, nowImpl: () => now, sleepImpl: async () => {} },
      });
      expect(liveOut.pricingMethod).toBe("live_comps");
      expect(liveOut.freshness_note).toBeUndefined();
      expect(liveOut.comps.freshness?.anyCached).toBe(false);
      expect(liveOut.comps.freshness?.listing?.label).toBe("just now");
      expect(liveOut.comps.freshness?.rate?.label).toBe("just now");
      expect(liveOut.comps.rates?.cached).toBe(false);
      expect(liveOut.comps.rates?.ageSec).toBe(0);
    } finally {
      rmSync(liveDir, { recursive: true, force: true });
    }

    // Now reproduce Discussion #6: exchange rate fetched at T=0, listings fetched at T=10m, read again at T=12m.
    clearTrade2SearchCache();
    clearExchangeRateCache();
    clearCompPriceCache();
    resetTrade2RateLimitState();

    // T=0: seed exchange rate (15m disk TTL).
    await fetchExchangeRates(league, {
      fetchImpl: baseFetch,
      cacheDir,
      nowImpl: () => now,
      sleepImpl: async () => {},
    });

    // T=10m: fetch listings fresh while reusing the 10-min-old exchange rate.
    now += 10 * 60_000;
    clearExchangeRateCache();
    const mixed = await priceItemWithComps({
      item_text: RING,
      league,
      liveComps: true,
      trade: { fetchImpl: baseFetch, cacheDir, nowImpl: () => now, sleepImpl: async () => {} },
    });
    expect(mixed.pricingMethod).toBe("live_comps");
    expect(mixed.freshness_note).toBe("listing fetched just now, rate fetched 10 min ago");
    expect(mixed.comps.freshness?.anyCached).toBe(true);
    expect(mixed.comps.freshness?.listing?.source).toBe("live");
    expect(mixed.comps.freshness?.rate?.source).toBe("disk_cache");
    expect(mixed.comps.freshness?.rate?.ageSec).toBe(600);

    // T=12m: listing cache was saved at T=10m (2 min ago); exchange rate was saved at T=0 (12 min ago).
    now += 2 * 60_000;
    clearTrade2SearchCache();
    clearExchangeRateCache();
    clearCompPriceCache();

    const cached = await priceItemWithComps({
      item_text: RING,
      league,
      liveComps: true,
      trade: { fetchImpl: baseFetch, cacheDir, nowImpl: () => now, sleepImpl: async () => {} },
    });
    expect(cached.pricingMethod).toBe("live_comps");
    expect(cached.freshness_note).toBe("listing fetched 2 min ago, rate fetched 12 min ago");
    expect(cached.comps.freshness?.anyCached).toBe(true);
    expect(cached.comps.freshness?.listing).toMatchObject({
      cached: true,
      source: "disk_cache",
      ageSec: 120,
      label: "2 min ago",
    });
    expect(cached.comps.freshness?.rate).toMatchObject({
      cached: true,
      source: "disk_cache",
      ageSec: 720,
      label: "12 min ago",
    });
    expect(cached.comps.rates).toMatchObject({
      cached: true,
      ageSec: 720,
      fetchedAt: new Date(1_700_000_000_000).toISOString(),
    });

    // T=12m30s: compResultLru replay advances ages accurately without resetting to 0.
    now += 30_000;
    const replayed = await priceItemWithComps({
      item_text: RING,
      league,
      liveComps: true,
      trade: { fetchImpl: baseFetch, cacheDir, nowImpl: () => now, sleepImpl: async () => {} },
    });
    expect(replayed.comps.freshness?.listing?.ageSec).toBe(150);
    expect(replayed.comps.freshness?.rate?.ageSec).toBe(750);
    expect(replayed.freshness_note).toBe("listing fetched 2 min ago, rate fetched 12 min ago");

    // User-supplied rate + cached listing reports "rate user-supplied".
    const supplied = await priceItemWithComps({
      item_text: RING,
      league,
      liveComps: true,
      divine_in_exalted: 100,
      chaos_per_divine: 20,
      trade: { fetchImpl: baseFetch, cacheDir, nowImpl: () => now, sleepImpl: async () => {} },
    });
    expect(supplied.freshness_note).toBe("listing fetched 2 min ago, rate user-supplied");
    expect(supplied.comps.freshness?.rate?.source).toBe("input");
  });
});
