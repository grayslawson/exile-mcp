import { describe, expect, it } from "vitest";
import { checkPoe2Copy } from "../knowledge/glossary.js";
import { planBulkCraft } from "./bulkCraft.js";
import { pricePoe2Item } from "./pricing.js";

describe("poe2_bulk_craft white-base bulk Essence & miss-resale EV planner", () => {
  it("generates white-base (rarity: normal) Trade2 URL and computes batch EV across Essence and MDP strategies", async () => {
    const res = await planBulkCraft({
      base_type: "Warmonger Bow",
      target_mods: ["Adds # to # Physical Damage", "+4 to Level of all Projectile Skills"],
      ilvl: 82,
      batch_size: 20,
      ex_per_div: 266,
      base_price_ex: 10,
      essence_price_ex: 18,
      hit_resale_div: 8,
      miss_resale_ex: 3,
      execute: false,
    });

    expect(res.item_class).toBe("Bows");
    const decoded = JSON.parse(decodeURIComponent(res.white_base_trade_url.split("?q=")[1]!)) as {
      query: { filters?: { type_filters?: { filters?: { rarity?: { option?: string } } } } };
    };
    expect(decoded.query.filters?.type_filters?.filters?.rarity?.option).toBe("normal");
    expect(res.strategies.length).toBeGreaterThanOrEqual(3);
    expect(res.strategies.some((s) => s.strategy_id === "mdp_optimal")).toBe(true);
    expect(res.assumptions.hit_resale_is_placeholder).toBe(false);
    expect(res.best_strategy).not.toBeNull();
    expect(res.best_strategy!.batch_total_cost_ex).toBeGreaterThan(200);
    for (const s of res.strategies) {
      for (const step of s.steps) {
        expect(checkPoe2Copy(step).ok, `Glossary check failed on: ${step}`).toBe(true);
      }
    }
  });

  it("does NOT clamp 1-target hit probability to 1.0, uses 266 ex/div & 3.16 essence defaults, and warns loudly on placeholder hit_resale_div", async () => {
    const res = await planBulkCraft({
      base_type: "Warmonger Bow",
      target_mods: ["+4 to Level of all Projectile Skills"],
      ilvl: 82,
      essence_name: "Greater Essence of Haste",
      execute: false,
    });

    expect(res.assumptions.ex_per_div).toBe(266);
    expect(res.assumptions.essence_price_ex).toBe(3.16);
    expect(res.assumptions.hit_resale_is_placeholder).toBe(true);
    expect(res.warnings.some((w) => /unverified placeholder/i.test(w) && /hit_resale_div/i.test(w))).toBe(true);

    const blueStrat = res.strategies.find((s) => s.strategy_id === "blue_roll_then_essence");
    expect(blueStrat).toBeDefined();
    expect(blueStrat!.hit_probability_per_base).toBeGreaterThan(0);
    expect(blueStrat!.hit_probability_per_base).toBeLessThan(0.5);

    const mdpStrat = res.strategies.find((s) => s.strategy_id === "mdp_optimal");
    expect(mdpStrat).toBeDefined();
    expect(mdpStrat!.hit_probability_per_base).toBeGreaterThan(0);

    for (const w of res.warnings) {
      expect(checkPoe2Copy(w).ok, `Glossary check failed on warning: ${w}`).toBe(true);
    }
  });

  it("pulls live poe2scout currency/essence prices and applies partial_hit_resale_div + partial_hit_rate", async () => {
    const mockFetch: typeof fetch = async (input) => {
      const url = String(input);
      if (url.includes("/Currencies/ByCategory")) {
        if (url.includes("category=essences")) {
          return new Response(
            JSON.stringify({
              Items: [
                { Text: "Greater Essence of Abrasion", CurrentPrice: 4.5 },
                { Text: "Greater Essence of Haste", CurrentPrice: 6.2 },
              ],
            }),
            { status: 200 },
          );
        }
        if (url.includes("category=ritual")) {
          return new Response(
            JSON.stringify({
              Items: [{ Text: "Omen of Whittling", CurrentPrice: 710 }],
            }),
            { status: 200 },
          );
        }
        return new Response(
          JSON.stringify({
            Items: [
              { Text: "Divine Orb", CurrentPrice: 280 },
              { Text: "Greater Exalted Orb", CurrentPrice: 17.5 },
              { Text: "Perfect Exalted Orb", CurrentPrice: 430 },
              { Text: "Regal Orb", CurrentPrice: 0.75 },
              { Text: "Orb of Alchemy", CurrentPrice: 1.6 },
              { Text: "Chaos Orb", CurrentPrice: 12.4 },
              { Text: "Orb of Annulment", CurrentPrice: 58 },
            ],
          }),
          { status: 200 },
        );
      }
      return new Response("not found", { status: 404 });
    };

    const withPartial = await planBulkCraft(
      {
        base_type: "Warmonger Bow",
        target_mods: ["Adds # to # Physical Damage", "+4 to Level of all Projectile Skills"],
        ilvl: 82,
        batch_size: 20,
        base_price_ex: 10,
        hit_resale_div: 10,
        partial_hit_resale_div: 1.5,
        partial_hit_rate: 0.1,
        miss_resale_ex: 2,
        execute: true,
      },
      { fetchImpl: mockFetch },
    );

    expect(withPartial.assumptions.ex_per_div).toBe(280);
    expect(withPartial.assumptions.partial_hit_resale_div).toBe(1.5);
    expect(withPartial.assumptions.partial_hit_rate).toBe(0.1);
    expect(withPartial.price_source).toBe("live");

    const strat = withPartial.strategies.find((s) => s.strategy_id === "transmute_aug_regal")!;
    expect(strat.batch_partial_recovery_ex).toBeGreaterThan(0);

    const noMdp = await planBulkCraft({
      base_type: "Warmonger Bow",
      target_mods: ["Adds # to # Physical Damage"],
      use_mdp: false,
      hit_resale_div: 5,
      execute: false,
    });
    expect(noMdp.strategies.some((s) => s.strategy_id === "mdp_optimal")).toBe(false);
  });

  it("uses 266 ex/div for week1_2 and 320 ex/div for mid_late in pricePoe2Item", () => {
    const sampleRing = [
      "Item Class: Rings",
      "Rarity: Rare",
      "Test Band",
      "Gold Ring",
      "--------",
      "Item Level: 82",
      "--------",
      "+80 to maximum Life",
      "+38% to Fire Resistance",
    ].join("\n");

    const week12 = pricePoe2Item({ item_text: sampleRing, league_stage: "week1_2" });
    const midLate = pricePoe2Item({ item_text: sampleRing, league_stage: "mid_late" });
    expect(week12.divineInExalted).toBe(266);
    expect(midLate.divineInExalted).toBe(320);
  });
});
