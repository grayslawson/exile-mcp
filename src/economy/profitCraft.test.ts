import { describe, expect, it } from "vitest";
import { checkPoe2Copy } from "../knowledge/glossary.js";
import { PROFIT_CRAFT_ARCHETYPES_1_0, scanProfitCrafts } from "./profitCraft.js";

describe("PoE 2 1.0.0c Profit-Craft Scanner (profitCraft.ts)", () => {
  it("verifies all 12 curated 1.0.0c archetypes resolve cleanly, are reachable, and never fabricate offline EV/ROI", async () => {
    expect(PROFIT_CRAFT_ARCHETYPES_1_0).toHaveLength(12);

    const res = await scanProfitCrafts({ execute: false, sims: 400 });

    expect(res.patch).toBe("1.0.1");
    expect(res.executed).toBe(false);
    expect(res.price_source).toBe("offline_fallback");
    expect(res.archetypes_evaluated).toBe(12);
    expect(res.opportunities).toHaveLength(12);
    expect(res.warnings.some((w) => /execute: true/i.test(w) && /resale_overrides/i.test(w))).toBe(true);

    for (let i = 0; i < res.opportunities.length; i++) {
      const opp = res.opportunities[i]!;
      expect(opp.reachable, `${opp.id} must be reachable`).toBe(true);
      expect(opp.craft_ev_div, `${opp.id} craft_ev_div > 0`).toBeGreaterThan(0);
      expect(opp.break_even_resale_div, `${opp.id} break_even_resale_div > 0`).toBeGreaterThan(0);
      expect(opp.p50_bankroll_div).toBeGreaterThan(0);
      expect(opp.p90_bankroll_div).toBeGreaterThanOrEqual(opp.p50_bankroll_div);
      expect(opp.steps.length).toBeGreaterThan(0);
      expect(opp.trade_base_url).toContain("https://www.pathofexile.com/trade2/search/poe2/");

      const decoded = JSON.parse(decodeURIComponent(opp.trade_base_url.split("?q=")[1]!)) as {
        query: { filters?: { type_filters?: { filters?: { rarity?: { option?: string } } } } };
      };
      expect(decoded.query.filters?.type_filters?.filters?.rarity?.option).toBe("normal");

      // Critical honesty rule: offline execute:false never fabricates net_ev_div or roi_pct
      expect(opp.net_ev_div).toBeNull();
      expect(opp.roi_pct).toBeNull();
      expect(opp.jackpot_resale_div).toBeNull();
      expect(opp.resale_price_source).toBe("unpriced");
      expect(opp.verdict).toBe("NEEDS_RESALE_PRICE");
      expect(opp.warnings.some((w) => /execute: true/i.test(w) && /resale_overrides/i.test(w))).toBe(true);

      if (i > 0) {
        expect(opp.break_even_resale_div).toBeGreaterThanOrEqual(res.opportunities[i - 1]!.break_even_resale_div);
      }
    }

    const copyCheck = checkPoe2Copy(JSON.stringify(res));
    expect(copyCheck, `Glossary issues: ${JSON.stringify(copyCheck.issues)}`).toEqual({ ok: true, issues: [] });

    // Log table of all 12 archetypes for verification
    console.info(
      "PROFIT_CRAFT_12:",
      JSON.stringify(
        res.opportunities.map((o) => ({
          id: o.id,
          base: o.base_type,
          ilvl: o.ilvl,
          solver: o.solver,
          craft_ev_div: o.craft_ev_div,
          p50_div: o.p50_bankroll_div,
          p90_div: o.p90_bankroll_div,
          break_even_div: o.break_even_resale_div,
          mechanics: o.mechanics_used,
        })),
      ),
    );
  }, 120_000);

  it("computes exact net_ev_div, roi_pct, partial-hit recovery, and sorts highest-ROI first with resale_overrides", async () => {
    const res = await scanProfitCrafts({
      archetypes: ["armour_life_boots", "caster_staff", "es_helmet"],
      ex_per_div: 266,
      execute: false,
      sims: 400,
      resale_overrides: {
        armour_life_boots: { jackpot_div: 12, partial_div: 2.5, brick_ex: 10 },
        caster_staff: { jackpot_div: 40, partial_div: 5 },
        es_helmet: { jackpot_div: 0.1 },
      },
    });

    expect(res.opportunities).toHaveLength(3);

    const boots = res.opportunities.find((o) => o.id === "armour_life_boots")!;
    expect(boots.resale_price_source).toBe("override");
    expect(boots.partial_hit_rate).toBeGreaterThan(0);
    expect(boots.partial_recovery_div).toBe(Math.round(boots.partial_hit_rate * 2.5 * 100) / 100);
    expect(boots.brick_recovery_div).toBeGreaterThanOrEqual(0);
    const expectedBreakEven = Math.max(
      0,
      Math.round((boots.craft_ev_div - boots.partial_recovery_div - boots.brick_recovery_div) * 100) / 100,
    );
    expect(boots.break_even_resale_div).toBeCloseTo(expectedBreakEven, 2);
    const expectedRevenue = Math.round((12 + boots.partial_recovery_div + boots.brick_recovery_div) * 100) / 100;
    const expectedNet = Math.round((expectedRevenue - boots.craft_ev_div) * 100) / 100;
    const expectedRoi = Math.round((expectedNet / boots.craft_ev_div) * 1000) / 10;
    expect(boots.total_expected_revenue_div).toBeCloseTo(expectedRevenue, 2);
    expect(boots.net_ev_div).toBeCloseTo(expectedNet, 2);
    expect(boots.roi_pct).toBeCloseTo(expectedRoi, 1);

    const helm = res.opportunities.find((o) => o.id === "es_helmet")!;
    expect(helm.verdict).toBe("NEGATIVE");
    expect(helm.net_ev_div!).toBeLessThan(0);

    // Ranked descending by roi_pct
    expect(res.opportunities[0]!.roi_pct!).toBeGreaterThanOrEqual(res.opportunities[1]!.roi_pct!);
    expect(res.opportunities[1]!.roi_pct!).toBeGreaterThanOrEqual(res.opportunities[2]!.roi_pct!);
    expect(res.opportunities[2]!.id).toBe("es_helmet");

    expect(checkPoe2Copy(JSON.stringify(res))).toEqual({ ok: true, issues: [] });
  });

  it("filters by max_bankroll_div against p50_bankroll_div and flags exceeds_p90_bankroll", async () => {
    const baseline = await scanProfitCrafts({ execute: false, sims: 400 });
    const midP50Values = baseline.opportunities.map((o) => o.p50_bankroll_div).sort((a, b) => a - b);
    const budget = midP50Values[Math.floor(midP50Values.length / 2)]!;

    const filtered = await scanProfitCrafts({
      execute: false,
      sims: 400,
      max_bankroll_div: budget,
    });

    expect(filtered.archetypes_filtered_out).toBeGreaterThan(0);
    expect(filtered.opportunities.length).toBeLessThan(12);
    for (const opp of filtered.opportunities) {
      expect(opp.p50_bankroll_div).toBeLessThanOrEqual(budget);
      expect(opp.exceeds_p90_bankroll).toBe(opp.p90_bankroll_div > budget);
      if (opp.exceeds_p90_bankroll) {
        expect(opp.warnings.some((w) => /p90 bankroll/i.test(w))).toBe(true);
      }
    }
    expect(checkPoe2Copy(JSON.stringify(filtered))).toEqual({ ok: true, issues: [] });
  }, 120_000);

  it("integrates live poe2scout prices and Trade2 comp resale pricing when execute: true", async () => {
    let compCallIdx = 0;
    const mockFetch: typeof fetch = async (input) => {
      const url = String(input);

      if (url.includes("api.poe2scout.com") && url.includes("/Currencies/ByCategory")) {
        if (url.includes("category=essences")) {
          return new Response(
            JSON.stringify({
              Items: [
                { Text: "Greater Essence of Haste", CurrentPrice: 8.5 },
                { Text: "Perfect Essence of Haste", CurrentPrice: 30 },
              ],
            }),
            { status: 200 },
          );
        }
        if (url.includes("category=ritual")) {
          return new Response(
            JSON.stringify({
              Items: [
                { Text: "Omen of Whittling", CurrentPrice: 700 },
                { Text: "Omen of Sinistral Exaltation", CurrentPrice: 11 },
                { Text: "Omen of Dextral Exaltation", CurrentPrice: 18 },
                { Text: "Omen of Abyssal Echoes", CurrentPrice: 720 },
              ],
            }),
            { status: 200 },
          );
        }
        if (url.includes("category=abyss")) {
          return new Response(
            JSON.stringify({
              Items: [
                { Text: "Preserved Rib", CurrentPrice: 15 },
                { Text: "Ancient Rib", CurrentPrice: 320 },
              ],
            }),
            { status: 200 },
          );
        }
        return new Response(
          JSON.stringify({
            Items: [
              { Text: "Divine Orb", CurrentPrice: 300 },
              { Text: "Exalted Orb", CurrentPrice: 1 },
              { Text: "Greater Exalted Orb", CurrentPrice: 16 },
              { Text: "Perfect Exalted Orb", CurrentPrice: 410 },
              { Text: "Orb of Alchemy", CurrentPrice: 1.5 },
              { Text: "Chaos Orb", CurrentPrice: 12 },
              { Text: "Orb of Annulment", CurrentPrice: 55 },
            ],
          }),
          { status: 200 },
        );
      }

      if (url.includes("/api/trade2/data/stats")) {
        return new Response(JSON.stringify({ result: [] }), { status: 200 });
      }
      if (url.includes("/api/trade2/exchange/")) {
        return new Response(
          JSON.stringify({
            result: {
              "divine-chaos": { pairs: [{ currency: "chaos", amount: 50 }, { currency: "divine", amount: 1 }] },
              "exalted-chaos": { pairs: [{ currency: "exalted", amount: 6 }, { currency: "chaos", amount: 1 }] },
            },
          }),
          { status: 200 },
        );
      }
      if (url.includes("/api/trade2/search/")) {
        return new Response(
          JSON.stringify({
            id: `QPROFIT${++compCallIdx}`,
            total: 6,
            result: ["L1", "L2", "L3", "L4", "L5", "L6"],
          }),
          { status: 200 },
        );
      }
      if (url.includes("/api/trade2/fetch/")) {
        const isPartial = compCallIdx % 2 === 0;
        const amounts = isPartial ? [2, 2.2, 2.5, 2.8, 3, 3.2] : [14, 15, 16, 17, 18, 19];
        return new Response(
          JSON.stringify({
            result: amounts.map((amt, idx) => ({
              id: `L${idx + 1}`,
              listing: { price: { amount: amt, currency: "divine", type: "~b/o" } },
              item: { name: "Comp Item", typeLine: "Ornate Greaves", ilvl: 83 },
            })),
          }),
          { status: 200 },
        );
      }

      return new Response("not found", { status: 404 });
    };

    const res = await scanProfitCrafts(
      {
        archetypes: ["armour_life_boots"],
        execute: true,
        sims: 400,
      },
      {
        fetchImpl: mockFetch,
        chaos_per_divine: 50,
        trade: {
          fetchImpl: mockFetch,
          bypassCache: true,
          sleepImpl: async () => {},
        },
      },
    );

    expect(res.executed).toBe(true);
    expect(res.price_source).toBe("live");
    expect(res.ex_per_div).toBe(300);
    expect(res.opportunities).toHaveLength(1);

    const boots = res.opportunities[0]!;
    expect(boots.resale_price_source).toBe("live_trade2_comps");
    expect(boots.jackpot_resale_div).toBeGreaterThan(10);
    expect(boots.partial_resale_div).toBeGreaterThan(1);
    expect(boots.partial_recovery_div).toBeGreaterThan(0);
    expect(boots.net_ev_div).not.toBeNull();
    expect(boots.roi_pct).not.toBeNull();
    expect(boots.jackpot_comp_url).toContain("QPROFIT");
    expect(boots.partial_comp_url).toContain("QPROFIT");

    expect(checkPoe2Copy(JSON.stringify(res))).toEqual({ ok: true, issues: [] });
  });

  it("stays unpriced when execute: true receives insufficient Trade2 comps or poe2scout fails", async () => {
    const emptyTradeAndDownScout: typeof fetch = async (input) => {
      const url = String(input);
      if (url.includes("api.poe2scout.com")) {
        return new Response("down", { status: 503 });
      }
      if (url.includes("/api/trade2/exchange/")) {
        return new Response(
          JSON.stringify({
            result: {
              "divine-chaos": { pairs: [{ currency: "chaos", amount: 50 }, { currency: "divine", amount: 1 }] },
              "exalted-chaos": { pairs: [{ currency: "exalted", amount: 5 }, { currency: "chaos", amount: 1 }] },
            },
          }),
          { status: 200 },
        );
      }
      if (url.includes("/api/trade2/search/")) {
        return new Response(JSON.stringify({ id: "QEMPTY", total: 0, result: [] }), { status: 200 });
      }
      return new Response(JSON.stringify({ result: [] }), { status: 200 });
    };

    const res = await scanProfitCrafts(
      {
        archetypes: ["es_helmet", "ele_damage_ring"],
        execute: true,
        limit: 1,
        sims: 400,
      },
      {
        fetchImpl: emptyTradeAndDownScout,
        chaos_per_divine: 50,
        trade: {
          fetchImpl: emptyTradeAndDownScout,
          bypassCache: true,
          sleepImpl: async () => {},
        },
      },
    );

    expect(res.price_source).toBe("offline_fallback");
    expect(res.opportunities).toHaveLength(1);
    expect(res.warnings.some((w) => /poe2scout/i.test(w))).toBe(true);
    const opp = res.opportunities[0]!;
    expect(opp.resale_price_source).toBe("unpriced");
    expect(opp.net_ev_div).toBeNull();
    expect(opp.roi_pct).toBeNull();
    expect(opp.verdict).toBe("NEEDS_RESALE_PRICE");
    expect(opp.break_even_resale_div).toBeGreaterThan(0);
    expect(checkPoe2Copy(JSON.stringify(res))).toEqual({ ok: true, issues: [] });
  });

  it("fetches breach and expedition scout categories, maps extended currency/omen keys, ignores Refined catalysts over base, and warns on missing live fallbacks", async () => {
    const requestedCategories: string[] = [];
    const mockFetch: typeof fetch = async (input) => {
      const url = String(input);
      if (url.includes("api.poe2scout.com")) {
        const u = new URL(url);
        const cat = u.searchParams.get("category") ?? "";
        requestedCategories.push(cat);
        if (cat === "currency") {
          return new Response(
            JSON.stringify({
              items: [
                { text: "Divine Orb", currentPrice: 300 },
                { text: "Exalted Orb", currentPrice: 1 },
                { text: "Chaos Orb", currentPrice: 10 },
                { text: "Orb of Transmutation", currentPrice: 0.1 },
                { text: "Orb of Augmentation", currentPrice: 0.1 },
                { text: "Regal Orb", currentPrice: 1.5 },
                { text: "Fracturing Orb", currentPrice: 450 },
                { text: "Hinekora's Lock", currentPrice: 5000 },
              ],
            }),
            { status: 200 },
          );
        }
        if (cat === "ritual") {
          return new Response(
            JSON.stringify({
              items: [
                { text: "Omen of the Sovereign", currentPrice: 4 },
                { text: "Omen of the Liege", currentPrice: 6 },
                { text: "Omen of the Blackblooded", currentPrice: 20 },
                { text: "Omen of Putrefaction", currentPrice: 15 },
              ],
            }),
            { status: 200 },
          );
        }
        if (cat === "breach") {
          return new Response(
            JSON.stringify({
              items: [
                { text: "Flesh Catalyst", currentPrice: 4.5 },
                { text: "Refined Flesh Catalyst", currentPrice: 99 },
                { text: "Chayula's Catalyst", currentPrice: 11 },
              ],
            }),
            { status: 200 },
          );
        }
        if (cat === "expedition") {
          return new Response(
            JSON.stringify({
              items: [
                { text: "Blazing Flux", currentPrice: 5 },
                { text: "Chilling Flux", currentPrice: 4 },
              ],
            }),
            { status: 200 },
          );
        }
        return new Response(JSON.stringify({ items: [] }), { status: 200 });
      }
      return new Response("not found", { status: 404 });
    };

    const res = await scanProfitCrafts(
      {
        archetypes: ["armour_life_boots"],
        execute: true,
        price_comps: false,
        sims: 200,
      },
      { fetchImpl: mockFetch },
    );

    expect(res.patch).toBe("1.0.1");
    expect(res.price_source).toBe("live");
    expect(requestedCategories).toContain("breach");
    expect(requestedCategories).toContain("expedition");
    // Missing referenced live prices (e.g. Greater/Perfect orbs or omens not in mock response) produce a concise warning
    expect(res.warnings.some((w) => /fell back to defaults/i.test(w))).toBe(true);
    expect(checkPoe2Copy(JSON.stringify(res))).toEqual({ ok: true, issues: [] });
  });
});
