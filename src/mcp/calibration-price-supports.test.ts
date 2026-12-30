import { beforeEach, describe, expect, it } from "vitest";
import { createExileMcpMcpHandler } from "./server.js";
import { assessHighTierCraftableHeuristicRefusal, pricePoe2Item } from "../economy/pricing.js";
import { loadRealQuestionPack } from "../eval/real.js";
import { checkPoe2Copy } from "../knowledge/glossary.js";
import { OFFLINE_HEURISTIC_CAVEAT } from "../pob/supports.js";
import { clearCompPriceCache } from "../economy/compPricing.js";
import { clearExchangeRateCache } from "../trade/exchange.js";
import { clearTrade2SearchCache, resetTrade2RateLimitState } from "../trade/search.js";

const PRISMATIC_RING_4MOD = [
  "Item Class: Rings",
  "Rarity: Rare",
  "Prism Knot",
  "Prismatic Ring",
  "--------",
  "Item Level: 82",
  "--------",
  "+10% to all Elemental Resistances (implicit)",
  "--------",
  "+85 to maximum Life",
  "+38% to Fire Resistance",
  "+36% to Cold Resistance",
  "+25% to Chaos Resistance",
].join("\n");

const CORRUPTED_PRISMATIC_RING_4MOD = `${PRISMATIC_RING_4MOD}\n--------\nCorrupted`;

const SOLAR_AMULET_4MOD = [
  "Item Class: Amulets",
  "Rarity: Rare",
  "Dawn Torc",
  "Solar Amulet",
  "--------",
  "Item Level: 82",
  "--------",
  "+15 to Spirit (implicit)",
  "--------",
  "+48 to Spirit",
  "+3 to Level of all Spell Skills",
  "+78 to maximum Energy Shield",
  "+36% to Fire Resistance",
].join("\n");

const ICE_SHOT_BUILD_XML =
  '<PathOfBuilding2><Build className="Ranger" ascendClassName="Deadeye" level="90" mainSocketGroup="1"/><Tree activeSpec="1"><Spec classId="2" ascendClassId="1" treeVersion="1_0" nodes=""/></Tree><Skills><Skill enabled="true"><Gem nameSpec="Ice Shot" level="20" enabled="true"/></Skill></Skills><Items activeItemSet="1"><ItemSet id="1"/></Items></PathOfBuilding2>';

const ESSENCE_DRAIN_BUILD_XML =
  '<PathOfBuilding2><Build className="Shadow" ascendClassName="Assassin" level="90" mainSocketGroup="1"/><Skills><Skill enabled="true"><Gem nameSpec="Essence Drain" level="20" enabled="true"/></Skill></Skills></PathOfBuilding2>';

const LIGHTNING_ARROW_BUILD_XML =
  '<PathOfBuilding2><Build className="Ranger" ascendClassName="Deadeye" level="90" mainSocketGroup="1"/><Skills><Skill enabled="true"><Gem nameSpec="Lightning Arrow" level="20" enabled="true"/></Skill></Skills></PathOfBuilding2>';

function makeStatsResponse(): Response {
  return new Response(
    JSON.stringify({
      result: [
        {
          id: "explicit",
          entries: [
            { id: "explicit.stat_3299347043", text: "+# to maximum Life" },
            { id: "explicit.stat_3372524247", text: "+#% to Fire Resistance" },
            { id: "explicit.stat_4220027924", text: "+#% to Cold Resistance" },
            { id: "explicit.stat_1671376347", text: "+#% to Lightning Resistance" },
            { id: "explicit.stat_2923486259", text: "+#% to Chaos Resistance" },
            { id: "explicit.stat_2901986750", text: "+#% to all Elemental Resistances" },
          ],
        },
      ],
    }),
    { status: 200, headers: { "content-type": "application/json" } },
  );
}

function makeEmptyCompsFetch(): typeof fetch {
  return (async (input: string | URL | Request) => {
    const url = String(input);
    if (url.includes("/data/stats")) return makeStatsResponse();
    if (url.includes("/exchange/")) {
      return new Response(JSON.stringify({ result: [] }), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    }
    if (url.includes("/search/")) {
      return new Response(JSON.stringify({ id: "QEMPTY1", total: 0, result: [] }), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    }
    return new Response("not found", { status: 404 });
  }) as typeof fetch;
}

function makeLivePrismaticFetch(): typeof fetch {
  const isoHoursAgo = (h: number) => new Date(Date.now() - h * 3_600_000).toISOString();
  const listings = [
    { id: "p1", amt: 40, h: 2, acct: "Seller1#100", life: 84, fire: 37, cold: 35, chaos: 24 },
    { id: "p2", amt: 42, h: 3, acct: "Seller2#100", life: 85, fire: 38, cold: 36, chaos: 25 },
    { id: "p3", amt: 45, h: 1, acct: "Seller3#100", life: 86, fire: 38, cold: 37, chaos: 25 },
    { id: "p4", amt: 47, h: 4, acct: "Seller4#100", life: 83, fire: 39, cold: 36, chaos: 26 },
    { id: "p5", amt: 48, h: 5, acct: "Seller5#100", life: 88, fire: 37, cold: 38, chaos: 25 },
    { id: "p6", amt: 52, h: 6, acct: "Seller6#100", life: 90, fire: 39, cold: 36, chaos: 26 },
  ];
  return (async (input: string | URL | Request) => {
    const url = String(input);
    if (url.includes("/data/stats")) return makeStatsResponse();
    if (url.includes("/exchange/")) {
      return new Response(JSON.stringify({ result: [] }), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    }
    if (url.includes("/search/")) {
      return new Response(
        JSON.stringify({ id: "QPRISM4", total: listings.length, result: listings.map((l) => l.id) }),
        { status: 200, headers: { "content-type": "application/json" } },
      );
    }
    if (url.includes("/fetch/")) {
      return new Response(
        JSON.stringify({
          result: listings.map((l) => ({
            id: l.id,
            listing: {
              indexed: isoHoursAgo(l.h),
              account: { name: l.acct },
              price: { type: "~price", amount: l.amt, currency: "divine" },
            },
            item: {
              baseType: "Prismatic Ring",
              ilvl: 82,
              explicitMods: [
                `+${l.life} to maximum Life`,
                `+${l.fire}% to Fire Resistance`,
                `+${l.cold}% to Cold Resistance`,
                `+${l.chaos}% to Chaos Resistance`,
              ],
            },
          })),
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      );
    }
    return new Response("not found", { status: 404 });
  }) as typeof fetch;
}

beforeEach(() => {
  clearTrade2SearchCache();
  clearExchangeRateCache();
  clearCompPriceCache();
  resetTrade2RateLimitState();
});

describe("calibration regression #1: high-tier craftable rare heuristic refusal", () => {
  it("refuses fabricated lowball heuristic pricing for 4-mod T1/T2 Prismatic Ring even with allow_heuristic_guess: true", async () => {
    const handle = createExileMcpMcpHandler({
      liveComps: true,
      tradeFetchImpl: makeEmptyCompsFetch(),
    });
    const res = await handle({
      jsonrpc: "2.0",
      id: "cal-1",
      method: "tools/call",
      params: {
        name: "poe2_price_item",
        arguments: {
          item_text: PRISMATIC_RING_4MOD,
          live_comps: true,
          allow_heuristic_guess: true,
          divine_in_exalted: 120,
          chaos_per_divine: 20,
        },
      },
    });
    const sc = (res?.result as { structuredContent: Record<string, unknown> }).structuredContent;
    expect(sc.priceStatus).toBe("no_live_comps");
    expect(sc.priceSource).toBe("none");
    expect(sc.estimatedMinDiv).toBeNull();
    expect(sc.estimatedMaxDiv).toBeNull();
    expect(sc.estimatedMinEx).toBeNull();
    expect(sc.estimatedMaxEx).toBeNull();
    expect(sc.estimatedMinChaos).toBeNull();
    expect(sc.estimatedMaxChaos).toBeNull();
    expect(sc.recommendedStartPrice).toBeNull();
    expect(sc.tierBand).toBeNull();
    expect(sc.heuristicEstimate).toBeUndefined();
    expect(sc.pricing_confidence).toBe("refused_insufficient_comps");
    expect(String(sc.refused_reason ?? "")).toMatch(/multi-T1\/T2|synergistic|craftable|live Trade2 comps/i);
    expect(String(sc.refused_reason ?? "")).toMatch(/Prismatic Ring/i);
    expect(checkPoe2Copy(String(sc.refused_reason ?? "")).issues).toEqual([]);
    expect(checkPoe2Copy(String(sc.caveat ?? "")).issues).toEqual([]);
  });

  it("still prices 4-mod T1/T2 Prismatic Ring normally when live Trade2 comps exist", async () => {
    const handle = createExileMcpMcpHandler({
      liveComps: true,
      tradeFetchImpl: makeLivePrismaticFetch(),
    });
    const res = await handle({
      jsonrpc: "2.0",
      id: "cal-1-live",
      method: "tools/call",
      params: {
        name: "poe2_price_item",
        arguments: {
          item_text: PRISMATIC_RING_4MOD,
          live_comps: true,
          divine_in_exalted: 120,
          chaos_per_divine: 20,
        },
      },
    });
    const sc = (res?.result as { structuredContent: Record<string, unknown> }).structuredContent;
    expect(sc.pricingMethod).toBe("live_comps");
    expect(sc.priceStatus).toBe("live_verified");
    expect(sc.pricing_confidence).toBeUndefined();
    expect(typeof sc.estimatedMinDiv).toBe("number");
    expect(typeof sc.estimatedMaxDiv).toBe("number");
    const mid = ((sc.estimatedMinDiv as number) + (sc.estimatedMaxDiv as number)) / 2;
    expect(mid).toBeGreaterThanOrEqual(35);
    expect(mid).toBeLessThanOrEqual(55);
  });

  it("refuses open-affix multi-T1/T2 Solar Amulet while allowing full 6-mod Gold Ring and corrupted rares", () => {
    const prismRefusal = assessHighTierCraftableHeuristicRefusal(
      pricePoe2Item({ item_text: PRISMATIC_RING_4MOD, divine_in_exalted: 120, chaos_per_divine: 20 }),
    );
    expect(prismRefusal.refused).toBe(true);
    expect(prismRefusal.openAffixes).toBe(2);
    expect(prismRefusal.highTierModCount).toBeGreaterThanOrEqual(3);
    expect(prismRefusal.t1Count).toBeGreaterThanOrEqual(1);

    const solarRefusal = assessHighTierCraftableHeuristicRefusal(
      pricePoe2Item({ item_text: SOLAR_AMULET_4MOD, divine_in_exalted: 120, chaos_per_divine: 20 }),
    );
    expect(solarRefusal.refused).toBe(true);

    const corruptedRefusal = assessHighTierCraftableHeuristicRefusal(
      pricePoe2Item({ item_text: CORRUPTED_PRISMATIC_RING_4MOD, divine_in_exalted: 120, chaos_per_divine: 20 }),
    );
    expect(corruptedRefusal.refused).toBe(false);

    const pack = loadRealQuestionPack();
    const goldRefusal = assessHighTierCraftableHeuristicRefusal(
      pricePoe2Item({ item_text: pack.fixtures.goldRing, divine_in_exalted: 120, chaos_per_divine: 20 }),
    );
    expect(goldRefusal.refused).toBe(false);
  });
});

describe("calibration regression #12: offline poe2_pob_supports catalog tags & Sin's Lament", () => {
  it("emits Sin's Lament projectile/cold/lineage catalog tags with provisional metadata on offline Ice Shot", async () => {
    const handle = createExileMcpMcpHandler();
    const res = await handle({
      jsonrpc: "2.0",
      id: "cal-12",
      method: "tools/call",
      params: {
        name: "poe2_pob_supports",
        arguments: {
          code_or_xml: ICE_SHOT_BUILD_XML,
          skill_name: "Ice Shot",
          top: 20,
        },
      },
    });
    const sc = (res?.result as { structuredContent: Record<string, unknown> }).structuredContent;
    expect(sc.calculation).toBe("pob_engine_required");
    expect(sc.dps_source).toBe("unverified_heuristic");
    expect(sc.provisional).toBe(true);
    expect(sc.caveat).toBe(OFFLINE_HEURISTIC_CAVEAT);

    const recs = sc.recommendations as Array<Record<string, unknown>>;
    expect(recs.some((r) => r.name === "Sin's Lament")).toBe(false);

    const catalogExcluded = sc.catalog_excluded as Array<Record<string, unknown>>;
    expect(Array.isArray(catalogExcluded)).toBe(true);
    const sins = catalogExcluded.find((r) => r.name === "Sin's Lament");
    expect(sins).toMatchObject({
      name: "Sin's Lament",
      tier: "Lineage",
      tags: ["support", "lineage", "projectile", "cold"],
      legal: false,
      blocked_reason: "Stops the skill from Freezing",
      dps_source: "unverified_heuristic",
      provisional: true,
      dps_delta_pct: null,
      ehp_delta_pct: null,
      mana_cost_delta: null,
      life_cost_delta: null,
    });

    const raw = JSON.stringify(sc);
    expect(raw).toMatch(/Sin's Lament[\s\S]{0,220}("projectile"|"cold"|"freeze")/);
  });

  it("does not emit Sin's Lament for chaos/DoT Essence Drain offline", async () => {
    const handle = createExileMcpMcpHandler();
    const res = await handle({
      jsonrpc: "2.0",
      id: "cal-12-ed",
      method: "tools/call",
      params: {
        name: "poe2_pob_supports",
        arguments: {
          code_or_xml: ESSENCE_DRAIN_BUILD_XML,
          skill_name: "Essence Drain",
          top: 50,
        },
      },
    });
    const sc = (res?.result as { structuredContent: Record<string, unknown> }).structuredContent;
    const recs = (sc.recommendations as Array<Record<string, unknown>>) ?? [];
    const excluded = (sc.catalog_excluded as Array<Record<string, unknown>>) ?? [];
    expect(recs.some((r) => r.name === "Sin's Lament")).toBe(false);
    expect(excluded.some((r) => r.name === "Sin's Lament")).toBe(false);
  });

  it("keeps Sin's Lament as a legal recommendation (without duplicating in catalog_excluded) on non-freezing Lightning Arrow", async () => {
    const handle = createExileMcpMcpHandler();
    const res = await handle({
      jsonrpc: "2.0",
      id: "cal-12-la",
      method: "tools/call",
      params: {
        name: "poe2_pob_supports",
        arguments: {
          code_or_xml: LIGHTNING_ARROW_BUILD_XML,
          skill_name: "Lightning Arrow",
          top: 50,
        },
      },
    });
    const sc = (res?.result as { structuredContent: Record<string, unknown> }).structuredContent;
    const recs = (sc.recommendations as Array<Record<string, unknown>>) ?? [];
    const excluded = (sc.catalog_excluded as Array<Record<string, unknown>>) ?? [];
    const sins = recs.find((r) => r.name === "Sin's Lament");
    expect(sins).toMatchObject({
      name: "Sin's Lament",
      legal: true,
      tags: ["support", "lineage", "projectile", "cold"],
      dps_source: "unverified_heuristic",
      provisional: true,
    });
    expect(excluded.some((r) => r.name === "Sin's Lament")).toBe(false);
  });
});
