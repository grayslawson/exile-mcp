import { beforeEach, describe, expect, it } from "vitest";
import { parsePoe2Item } from "../crafting/parser.js";
import { resolveBundledModPool } from "../data/pools.js";
import { checkPoe2Copy } from "../knowledge/glossary.js";
import { clearExchangeRateCache } from "../trade/exchange.js";
import { canonicalizeTrade2BaseType } from "../trade/url.js";
import { clearTrade2SearchCache, resetTrade2RateLimitState } from "../trade/search.js";
import { priceItemWithComps } from "./compPricing.js";
import { isTabletItem, isWaystoneItem, priceTablet, priceWaystone, scoreTabletMod } from "./endgamePricing.js";
import { assessCleanCraftingBase, pricePoe2Item } from "./pricing.js";

const TABLET_TYPES = [
  "Abyss",
  "Breach",
  "Delirium",
  "Expedition",
  "Irradiated",
  "Overseer",
  "Ritual",
  "Temple",
] as const;

beforeEach(() => {
  clearTrade2SearchCache();
  clearExchangeRateCache();
  resetTrade2RateLimitState();
});

describe("Waystone & Tablet structured parsing", () => {
  it("extracts all Waystone header properties without leaking them into explicits[]", () => {
    const raw = [
      "Item Class: Waystones",
      "Rarity: Rare",
      "Cruel Sanctuary",
      "Waystone (Tier 16)",
      "--------   ",
      "Waystone Tier: 16",
      "Revives Available: 2 (augmented)",
      "Pack Size: +28% (augmented)",
      "Monster Effectiveness: +32% (augmented)",
      "Item Rarity: +75% (augmented)",
      "Monster Rarity: +44% (augmented)",
      "Magic Monsters: +30% (augmented)",
      "Rare Monsters: +36% (augmented)",
      "Waystone Drop Chance: +180% (augmented)",
      "Experience Gained: +15% (augmented)",
      "--------\t",
      "Item Level: 82",
      "--------",
      "Players are 60% Delirious",
      "--------",
      "20% increased Monster Damage",
      "25% more Monster Life",
      "--------",
      "Unidentified",
      "Corrupted",
      "--------",
      "Can be used in a Map Device, allowing you to enter a Map. Waystones can only be used once.",
    ].join("\r\n");

    const parsed = parsePoe2Item(raw);
    expect(isWaystoneItem(parsed)).toBe(true);
    expect(parsed.corrupted).toBe(true);
    expect(parsed.waystoneMeta).toMatchObject({
      tier: 16,
      revivesAvailable: 2,
      packSizePct: 28,
      monsterEffectivenessPct: 32,
      itemRarityPct: 75,
      monsterRarityPct: 44,
      magicMonstersPct: 30,
      rareMonstersPct: 36,
      waystoneDropPct: 180,
      experiencePct: 15,
      deliriousPct: 60,
      unidentified: true,
    });
    expect(parsed.explicits).toEqual([
      "20% increased Monster Damage",
      "25% more Monster Life",
    ]);
  });

  it("extracts Tablet header properties and normalizes Magic Precursor Tablet base names", () => {
    const raw = [
      "Item Class: Tablets",
      "Rarity: Magic",
      "Rich Ritual Precursor Tablet of the Omen",
      "--------  ",
      "Uses Remaining: 7",
      "Radius: Large",
      "--------",
      "Item Level: 82",
      "--------",
      "10% increased Rarity of Items found in Map",
      "Ritual Favours in Map have 62% increased chance to be Omens",
      "--------",
      "Can be used in a Map Device to affect nearby maps.",
    ].join("\n");

    const parsed = parsePoe2Item(raw);
    expect(isTabletItem(parsed)).toBe(true);
    expect(parsed.baseType).toBe("Ritual Tablet");
    expect(parsed.tabletMeta).toEqual({
      tabletType: "ritual",
      usesRemaining: 7,
      radius: "Large",
    });
    expect(parsed.explicits).toEqual([
      "10% increased Rarity of Items found in Map",
      "Ritual Favours in Map have 62% increased chance to be Omens",
    ]);
  });

  it("parses Uses: shorthand and Unique tablets cleanly", () => {
    const raw = [
      "Item Class: Tablets",
      "Rarity: Unique",
      "The Grand Project",
      "Overseer Tablet",
      "--------",
      "Uses: 4",
      "Radius: Medium",
      "--------",
      "Item Level: 82",
      "--------",
      "20% increased Quantity of Items dropped by Map Bosses",
    ].join("\n");

    const parsed = parsePoe2Item(raw);
    expect(parsed.tabletMeta).toEqual({
      tabletType: "unique",
      usesRemaining: 4,
      radius: "Medium",
    });
    expect(parsed.explicits).toEqual(["20% increased Quantity of Items dropped by Map Bosses"]);
  });

  it("does not attach waystoneMeta or tabletMeta to normal equipment", () => {
    const parsed = parsePoe2Item(
      "Item Class: Rings\nRarity: Rare\nDoom Band\nGold Ring\n--------\nItem Level: 82\n--------\n+40% to Fire Resistance",
    );
    expect(parsed.waystoneMeta).toBeUndefined();
    expect(parsed.tabletMeta).toBeUndefined();
  });
});

describe("Tablet aliases & renames", () => {
  it("resolves all 8 Precursor Tablet names in both pools.ts and trade/url.ts", () => {
    for (const kind of TABLET_TYPES) {
      const legacy = `${kind} Precursor Tablet`;
      const canonical = `${kind} Tablet`;
      expect(canonicalizeTrade2BaseType(legacy).baseType, `url alias ${legacy}`).toBe(canonical);
      expect(resolveBundledModPool(legacy)?.itemClass, `pool alias ${legacy}`).toBe(canonical);
      expect(resolveBundledModPool(canonical)?.itemClass, `pool exact ${canonical}`).toBe(canonical);
      expect(resolveBundledModPool(`rich ${legacy.toLowerCase()} of the omen`)?.itemClass, `magic alias ${legacy}`).toBe(canonical);
    }
  });
});

describe("priceTablet & crafting-base exclusion", () => {
  const MAGIC_RARITY_TABLET = [
    "Item Class: Tablets",
    "Rarity: Magic",
    "Rich Breach Tablet of the Crowd",
    "--------",
    "Uses Remaining: 10",
    "Radius: Large",
    "--------",
    "Item Level: 82",
    "--------",
    "10% increased Rarity of Items found in Map",
    "Map has 32% increased Magic Monsters",
  ].join("\n");

  it("never classifies a 2-mod Magic Rarity Tablet as a clean crafting base or inflates it with +58", () => {
    const parsed = parsePoe2Item(MAGIC_RARITY_TABLET);
    const assessment = assessCleanCraftingBase(parsed, [
      { line: "10% increased Rarity of Items found in Map", tier: 1, side: "prefix", synergyBucket: "rarity", weightScore: 3.0, fractured: false, desecrated: false },
      { line: "Map has 32% increased Magic Monsters", tier: 1, side: "prefix", synergyBucket: "utility", weightScore: 1.5, fractured: false, desecrated: false },
    ]);
    expect(assessment.isCleanCraftingBase).toBe(false);

    const est = pricePoe2Item({ item_text: MAGIC_RARITY_TABLET, league_stage: "week1_2", divine_in_exalted: 120 });
    expect(est.resolvedPool).toBe("Breach Tablet");
    expect(est.estimatedMaxDiv).toBeLessThan(0.5);
    expect(["vendor", "below_average", "average"]).toContain(est.tierBand);
    expect(checkPoe2Copy(`${est.caveat} ${est.sellingTips.join(" ")}`).ok).toBe(true);
  });

  it("scales linearly by usesRemaining and floors exhausted tablets to vendor", () => {
    const makeRitual = (uses: number) =>
      [
        "Item Class: Tablets",
        "Rarity: Rare",
        "Omen Shrine",
        "Ritual Tablet",
        "--------",
        `Uses Remaining: ${uses}`,
        "--------",
        "Item Level: 82",
        "--------",
        "Ritual Favours in Map have 68% increased chance to be Omens",
        "Ritual Altars in Map allow rerolling Favours an additional time",
        "Favours Rerolled at Ritual Altars in Map have 6% chance to cost no Tribute",
      ].join("\n");

    const full = priceTablet({ item: parsePoe2Item(makeRitual(10)), league_stage: "week1_2", divine_in_exalted: 120 });
    const half = priceTablet({ item: parsePoe2Item(makeRitual(5)), league_stage: "week1_2", divine_in_exalted: 120 });
    const spent = priceTablet({ item: parsePoe2Item(makeRitual(0)), league_stage: "week1_2", divine_in_exalted: 120 });

    expect(half.estimatedMaxDiv / full.estimatedMaxDiv).toBeGreaterThan(0.45);
    expect(half.estimatedMaxDiv / full.estimatedMaxDiv).toBeLessThan(0.55);
    expect(spent.tierBand).toBe("vendor");
    expect(spent.estimatedMaxEx).toBe(0);
  });

  it("rewards high roll quality and coherent domain synergies", () => {
    const lowRoll = scoreTabletMod("Ritual Favours in Map have 35% increased chance to be Omens", "ritual");
    const highRoll = scoreTabletMod("Ritual Favours in Map have 70% increased chance to be Omens", "ritual");
    expect(highRoll.score).toBeGreaterThan(lowRoll.score);

    const singleOmen = pricePoe2Item({
      item_text: "Item Class: Tablets\nRarity: Magic\nRitual Tablet\n--------\nUses Remaining: 10\n--------\nRitual Favours in Map have 65% increased chance to be Omens",
      league_stage: "week1_2",
      divine_in_exalted: 120,
    });
    const synergyOmen = pricePoe2Item({
      item_text: "Item Class: Tablets\nRarity: Rare\nOmen Altar\nRitual Tablet\n--------\nUses Remaining: 10\n--------\nRitual Favours in Map have 65% increased chance to be Omens\nRitual Altars in Map allow rerolling Favours an additional time\nFavours Rerolled at Ritual Altars in Map have 6% chance to cost no Tribute",
      league_stage: "week1_2",
      divine_in_exalted: 120,
    });
    expect(synergyOmen.metaDemandMultiplier).toBeGreaterThanOrEqual(2.0);
    expect(synergyOmen.estimatedMinDiv).toBeGreaterThan(singleOmen.estimatedMaxDiv * 3);
  });
});

describe("priceWaystone", () => {
  it("respects tier curve T5 < T12 < T15 < T16", () => {
    const mk = (tier: number, corrupted = false) =>
      `Item Class: Waystones\nRarity: Normal\nWaystone (Tier ${tier})\n--------\nWaystone Tier: ${tier}\n${corrupted ? "--------\nCorrupted" : ""}`;
    const t5 = priceWaystone({ item: parsePoe2Item(mk(5)), league_stage: "week1_2", divine_in_exalted: 120 });
    const t12 = priceWaystone({ item: parsePoe2Item(mk(12)), league_stage: "week1_2", divine_in_exalted: 120 });
    const t15 = priceWaystone({ item: parsePoe2Item(mk(15)), league_stage: "week1_2", divine_in_exalted: 120 });
    const t16 = priceWaystone({ item: parsePoe2Item(mk(16, true)), league_stage: "week1_2", divine_in_exalted: 120 });

    expect(t5.tierBand).toBe("vendor");
    expect(t5.confidence).toBe("low");
    expect(t15.confidence).toBe("low");
    expect(t5.estimatedMaxEx).toBeLessThanOrEqual(t12.estimatedMaxEx);
    expect(t12.estimatedMaxEx).toBeLessThan(t15.estimatedMaxEx);
    expect(t15.estimatedMaxEx).toBeLessThan(t16.estimatedMaxEx);
  });

  it("applies delirious, unidentified, and lethal hazard combo modifiers accurately", () => {
    const cleanT16 = [
      "Item Class: Waystones",
      "Rarity: Rare",
      "Clean Peak",
      "Waystone (Tier 16)",
      "--------",
      "Waystone Tier: 16",
      "Revives Available: 2",
      "Pack Size: +32%",
      "Monster Effectiveness: +35%",
      "Item Rarity: +90%",
      "Monster Rarity: +48%",
      "--------",
      "20% increased Monster Damage",
      "--------",
      "Corrupted",
    ].join("\n");

    const deliriousT16 = `${cleanT16}\n--------\nPlayers are 100% Delirious`;
    const brickT16 = cleanT16.replace(
      "20% increased Monster Damage",
      "Players have 40% less Recovery Rate of Life and Energy Shield\n-8% maximum Player Resistances\nMonsters deal 20% of Damage as Extra Chaos\nPlayers are periodically Cursed with Temporal Chains",
    );

    const pClean = pricePoe2Item({ item_text: cleanT16, league_stage: "week1_2", divine_in_exalted: 120 });
    const pDel = pricePoe2Item({ item_text: deliriousT16, league_stage: "week1_2", divine_in_exalted: 120 });
    const pBrick = pricePoe2Item({ item_text: brickT16, league_stage: "week1_2", divine_in_exalted: 120 });

    expect(pDel.estimatedMaxDiv).toBeGreaterThan(pClean.estimatedMaxDiv * 1.8);
    expect(pBrick.estimatedMaxDiv).toBeLessThan(pClean.estimatedMaxDiv * 0.5);
    expect(pBrick.sellingTips.join(" ")).toMatch(/Lethal combo/i);
    expect(pBrick.sellingTips.join(" ")).toMatch(/Temporal Chains/i);
    expect(pBrick.sellingTips.join(" ")).toMatch(/Brick/i);
  });
});

describe("compPricing upgrades for Waystones, Tablets & typed errors", () => {
  const MOCK_RATES_EXCHANGE = (url: string) => {
    if (url.includes("/exchange/")) {
      return new Response(
        JSON.stringify({
          result: {
            r1: {
              listing: {
                offers: [{ item: { currency: "chaos", amount: 20 }, exchange: { currency: "divine", amount: 1 } }],
              },
            },
          },
        }),
        { status: 200 },
      );
    }
    return null;
  };

  it("forwards all 7 map_filters for Waystones across L0 -> L1 -> L2", async () => {
    const WAYSTONE = [
      "Item Class: Waystones",
      "Rarity: Rare",
      "Apex Map",
      "Waystone (Tier 16)",
      "--------",
      "Waystone Tier: 16",
      "Revives Available: 2",
      "Pack Size: +30%",
      "Monster Effectiveness: +32%",
      "Item Rarity: +80%",
      "Monster Rarity: +45%",
      "Waystone Drop Chance: +200%",
      "--------",
      "20% increased Monster Damage",
      "--------",
      "Corrupted",
    ].join("\n");

    const searchBodies: Array<Record<string, any>> = [];
    const fetchImpl = (async (input: string | URL | Request, init?: RequestInit) => {
      const url = String(input);
      const ex = MOCK_RATES_EXCHANGE(url);
      if (ex) return ex;
      if (url.includes("/search/")) {
        const body = JSON.parse(String(init?.body));
        searchBodies.push(body);
        if (searchBodies.length < 3) {
          return new Response(JSON.stringify({ id: "QW0", total: 0, result: [] }), { status: 200 });
        }
        return new Response(JSON.stringify({ id: "QW2", total: 6, result: ["w1", "w2", "w3", "w4", "w5", "w6"] }), { status: 200 });
      }
      if (url.includes("/fetch/")) {
        return new Response(
          JSON.stringify({
            result: ["w1", "w2", "w3", "w4", "w5", "w6"].map((id, i) => ({
              id,
              listing: { price: { amount: 2 + i * 0.2, currency: "divine", type: "~b/o" } },
              item: { baseType: "Waystone (Tier 16)", name: "Test" },
            })),
          }),
          { status: 200 },
        );
      }
      return new Response("not found", { status: 404 });
    }) as typeof fetch;

    const out = await priceItemWithComps({
      item_text: WAYSTONE,
      liveComps: true,
      divine_in_exalted: 120,
      chaos_per_divine: 20,
      trade: { fetchImpl, noCache: true, sleepImpl: async () => {} },
    });

    expect(out.pricingMethod).toBe("live_comps");
    expect(searchBodies.length).toBeGreaterThanOrEqual(3);
    const l0Map = searchBodies[0]!.query.filters.map_filters.filters;
    expect(l0Map.map_tier).toEqual({ min: 16, max: 16 });
    expect(l0Map.map_rare_monsters.min).toBe(Math.floor(45 * 0.9));
    expect(l0Map.map_magic_monsters.min).toBe(Math.floor(32 * 0.9));
    expect(l0Map.map_packsize.min).toBe(Math.floor(30 * 0.9));
    expect(l0Map.map_iir.min).toBe(Math.floor(80 * 0.9));
    expect(l0Map.map_revives.min).toBe(2);
    expect(l0Map.map_bonus.min).toBe(Math.floor(200 * 0.85));

    const l1Map = searchBodies[1]!.query.filters.map_filters.filters;
    expect(l1Map.map_revives).toBeUndefined();
    expect(l1Map.map_packsize.min).toBe(Math.floor(30 * 0.75));
  });

  it("preserves typed Trade2RequestError metadata on rate limits and builds Tablet ladder labels", async () => {
    const WAYSTONE = [
      "Item Class: Waystones",
      "Rarity: Rare",
      "Rate Limit Map",
      "Waystone (Tier 15)",
      "--------",
      "Waystone Tier: 15",
      "Revives Available: 2",
      "Pack Size: +25%",
      "--------",
      "20% increased Monster Damage",
    ].join("\n");

    const fetchImpl = (async (input: string | URL | Request) => {
      const url = String(input);
      if (url.includes("/search/")) {
        return new Response("rate limited", {
          status: 429,
          headers: {
            "retry-after": "12",
            "x-rate-limit-policy": "trade-search-request-limit",
          },
        });
      }
      return new Response("ok", { status: 200 });
    }) as typeof fetch;

    const out = await priceItemWithComps({
      item_text: WAYSTONE,
      liveComps: true,
      divine_in_exalted: 120,
      chaos_per_divine: 20,
      trade: { fetchImpl, noCache: true, maxRetries: 0, maxWaitMs: 1000, sleepImpl: async () => {} },
    });

    expect(out.pricingMethod).toBe("heuristic_fallback");
    expect(out.comps.levels[0]?.errorCode).toBe("rate_limited");
    expect(out.comps.levels[0]?.retryAfterSec).toBe(12);
    expect(out.comps.levels[0]?.policy).toBe("trade-search-request-limit");

    const TABLET = [
      "Item Class: Tablets",
      "Rarity: Rare",
      "Omen Shrine",
      "Ritual Tablet",
      "--------",
      "Uses Remaining: 10",
      "--------",
      "Item Level: 82",
      "--------",
      "Ritual Favours in Map have 68% increased chance to be Omens",
      "Ritual Altars in Map allow rerolling Favours an additional time",
    ].join("\n");

    const tabOut = await priceItemWithComps({
      item_text: TABLET,
      liveComps: true,
      divine_in_exalted: 120,
      chaos_per_divine: 20,
      trade: { fetchImpl, noCache: true, maxRetries: 0, maxWaitMs: 1000, sleepImpl: async () => {} },
    });
    expect(tabOut.comps.levels[0]?.stats[0]).toBe("Ritual Tablet");
  });
});

describe("Day 1-3 price anchor monotonicity", () => {
  it("keeps estimated prices monotonically non-decreasing across synergy scores when divine_in_exalted is 20", () => {
    const makeRing = (mods: string[]) => [
      "Item Class: Rings",
      "Rarity: Rare",
      "Test Band",
      "Prismatic Ring",
      "--------",
      "Item Level: 84",
      "--------",
      ...mods,
    ].join("\n");

    // Progressively stronger rings targeting the good band spanning raw anchors [54, 4.25] -> [78, 3.2] at divRate=20.
    const candidates = [
      makeRing([
        "+105 to maximum Life",
        "+42% to Fire Resistance",
        "+42% to Cold Resistance",
        "+25% to Lightning Resistance",
      ]),
      makeRing([
        "+115 to maximum Life",
        "+44% to Fire Resistance",
        "+44% to Cold Resistance",
        "+44% to Lightning Resistance",
      ]),
      makeRing([
        "+115 to maximum Life",
        "+44% to Fire Resistance",
        "+44% to Cold Resistance",
        "+44% to Lightning Resistance",
        "+25% to Chaos Resistance",
      ]),
      makeRing([
        "+115 to maximum Life",
        "+44% to Fire Resistance",
        "+44% to Cold Resistance",
        "+44% to Lightning Resistance",
        "+26% to Chaos Resistance",
        "+48 to maximum Energy Shield",
      ]),
    ];

    const results = candidates
      .map((item_text) =>
        pricePoe2Item({
          item_text,
          league_stage: "day1_3",
          divine_in_exalted: 20,
        }),
      )
      .sort((a, b) => a.synergyScore - b.synergyScore);

    // Ensure at least one sample falls in the [54, 78] anchor window where the unfixed curve dipped.
    expect(results.some((r) => r.synergyScore >= 50 && r.synergyScore <= 80)).toBe(true);

    for (let i = 1; i < results.length; i++) {
      const prev = results[i - 1]!;
      const cur = results[i]!;
      // Only compare pairs inside the same tierBand to isolate the anchor curve monotonicity (avoiding day1_3 band multiplier).
      if (prev.tierBand === cur.tierBand) {
        expect(cur.estimatedMinDiv).toBeGreaterThanOrEqual(prev.estimatedMinDiv - 1e-6);
        expect(cur.estimatedMaxDiv).toBeGreaterThanOrEqual(prev.estimatedMaxDiv - 1e-6);
      }
    }
  });
});
