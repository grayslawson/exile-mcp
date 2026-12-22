import { describe, expect, it } from "vitest";
import { DEFAULT_EX_PER_DIV, resolveExPerDiv } from "./divineRate.js";
import { DEFAULT_EX_PER_DIV as ODDS_DEFAULT_EX_PER_DIV } from "../crafting/oddsCompare.js";
import { computeCraftPlan } from "../crafting/mdp.js";
import { planBulkCraft } from "./bulkCraft.js";
import { resolveBundledModPool } from "../data/pools.js";

describe("shared Exalted:Divine source (craft pricing honesty)", () => {
  it("pins one shared fallback of 266 ex/div across modules", () => {
    expect(DEFAULT_EX_PER_DIV).toBe(266);
    expect(ODDS_DEFAULT_EX_PER_DIV).toBe(266);
  });

  it("resolveExPerDiv uses explicit caller values and falls back to 266 with labeled source", () => {
    expect(resolveExPerDiv(300)).toEqual({ exPerDiv: 300, exPerDivSource: "caller" });
    expect(resolveExPerDiv(300, "live_exchange")).toEqual({ exPerDiv: 300, exPerDivSource: "live_exchange" });
    const fallback = resolveExPerDiv(undefined);
    expect(fallback).toEqual({ exPerDiv: 266, exPerDivSource: "fallback" });
    expect(resolveExPerDiv(0).exPerDiv).toBe(266);
    expect(resolveExPerDiv(Number.NaN).exPerDiv).toBe(266);
    expect(resolveExPerDiv(-5).exPerDiv).toBe(266);
  });

  it("computeCraftPlan surfaces provisional prices (Forgemark/Bloodvial/Alloy, Flux) unless overridden", () => {
    const pool = resolveBundledModPool("Sekhema Sandals");
    expect(pool).toBeTruthy();
    const plan = computeCraftPlan({
      pool: pool!,
      ilvl: 82,
      targets: ["35% increased Movement Speed", "+42% to Cold Resistance"],
      sims: 50,
      seed: 7,
    });
    const keys = (plan.prices_unverified ?? []).map((p) => p.key);
    expect(keys).toContain("forgemarkEx");
    expect(keys).toContain("bloodvialEx");
    expect(keys).toContain("alloyEx");
    expect(keys).toContain("flux:void-flux");
    expect(keys).toContain("flux:perfect-flux");
    expect(plan.unverified).toContain("price:forgemarkEx");
    const forgemark = plan.prices_unverified!.find((p) => p.key === "forgemarkEx")!;
    expect(forgemark.value_ex).toBe(260);
    expect(plan.provisional_notes?.some((n) => /Unverified prices used/.test(n))).toBe(true);

    const overridden = computeCraftPlan({
      pool: pool!,
      ilvl: 82,
      targets: ["35% increased Movement Speed", "+42% to Cold Resistance"],
      prices: { forgemarkEx: 100, bloodvialEx: 40, alloyEx: 55 } as Record<string, number>,
      sims: 50,
      seed: 7,
    });
    const overriddenKeys = (overridden.prices_unverified ?? []).map((p) => p.key);
    expect(overriddenKeys).not.toContain("forgemarkEx");
    expect(overriddenKeys).not.toContain("bloodvialEx");
    expect(overriddenKeys).not.toContain("alloyEx");
  });

  it("bulk craft flags hit_resale_div placeholder and the 266 fallback rate", async () => {
    const offline = await planBulkCraft(
      {
        base_type: "Warmonger Bow",
        target_mods: ["Adds # to # Physical Damage", "+4 to Level of all Projectile Skills"],
        ilvl: 82,
        batch_size: 10,
        base_price_ex: 10,
        execute: false,
      },
      { fetchImpl: (async () => new Response("offline", { status: 503 })) as typeof fetch },
    );
    expect(offline.assumptions.ex_per_div).toBe(266);
    expect(offline.ex_per_div_source).toBe("fallback");
    expect(offline.unverified).toContain("hit_resale_div_placeholder");
    expect(offline.unverified).toContain("ex_per_div_fallback_266");
    expect(offline.prices_unverified.map((p) => p.key)).toEqual(
      expect.arrayContaining(["hit_resale_div", "ex_per_div"]),
    );

    const explicit = await planBulkCraft(
      {
        base_type: "Warmonger Bow",
        target_mods: ["Adds # to # Physical Damage", "+4 to Level of all Projectile Skills"],
        ilvl: 82,
        batch_size: 10,
        base_price_ex: 10,
        hit_resale_div: 12,
        ex_per_div: 290,
        execute: false,
      },
      { fetchImpl: (async () => new Response("offline", { status: 503 })) as typeof fetch },
    );
    expect(explicit.ex_per_div_source).toBe("caller");
    expect(explicit.unverified).not.toContain("hit_resale_div_placeholder");
    expect(explicit.unverified).not.toContain("ex_per_div_fallback_266");
    expect(explicit.prices_unverified).toHaveLength(0);
  });
});
