import { describe, expect, it } from "vitest";
import { checkPoe2Copy } from "../knowledge/glossary.js";
import { planBulkCraft } from "./bulkCraft.js";

describe("poe2_bulk_craft white-base bulk Essence & miss-resale EV planner", () => {
  it("generates white-base (rarity: normal) Trade2 URL and computes batch EV across Essence strategies", async () => {
    const res = await planBulkCraft({
      base_type: "Warmonger Bow",
      target_mods: ["Adds # to # Physical Damage", "+4 to Level of all Projectile Skills"],
      ilvl: 82,
      batch_size: 20,
      ex_per_div: 120,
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
    expect(res.strategies.length).toBeGreaterThanOrEqual(2);
    expect(res.best_strategy).not.toBeNull();
    expect(res.best_strategy!.batch_total_cost_ex).toBeGreaterThan(200);
    for (const s of res.strategies) {
      for (const step of s.steps) {
        expect(checkPoe2Copy(step).ok).toBe(true);
      }
    }
  });
});
