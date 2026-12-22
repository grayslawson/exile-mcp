import { describe, expect, it } from "vitest";
import { resolveBundledModPool } from "../data/pools.js";
import { computeCraftOdds } from "./odds.js";
import { compareCraftLevers, DEFAULT_COMPARE_LEVERS, DEFAULT_EX_PER_DIV } from "./oddsCompare.js";
import { DEFAULT_EXTENDED_CRAFT_PRICES } from "./ssp.js";

describe("compareCraftLevers", () => {
  const bowPool = resolveBundledModPool("Warmonger Bow")!;

  it("ranks chaos < chaos_greater < chaos_perfect EV for Warmonger Bow T1 increased Physical Damage at live rates", () => {
    const result = compareCraftLevers({
      pool: bowPool,
      ilvl: 82,
      target: "T1 increased Physical Damage",
      levers: ["chaos", "chaos_greater", "chaos_perfect"],
      prices: {
        chaosEx: 12.9,
        greaterChaosEx: 36.2,
        perfectChaosEx: 444,
      },
      exPerDiv: 281,
    });

    expect(result.base).toBe("Bows");
    expect(result.ilvl).toBe(82);
    expect(result.ex_per_div).toBe(281);

    const byLever = new Map(result.rows.map((r) => [r.lever, r]));
    const chaos = byLever.get("chaos")!;
    const greater = byLever.get("chaos_greater")!;
    const perfect = byLever.get("chaos_perfect")!;

    expect(chaos.reachable).toBe(true);
    expect(greater.reachable).toBe(true);
    expect(perfect.reachable).toBe(true);

    expect(chaos.cost_ex).toBe(12.9);
    expect(greater.cost_ex).toBe(36.2);
    expect(perfect.cost_ex).toBe(444);

    expect(chaos.ev_ex!).toBeLessThan(greater.ev_ex!);
    expect(greater.ev_ex!).toBeLessThan(perfect.ev_ex!);

    expect(result.rows.map((r) => r.lever)).toEqual(["chaos", "chaos_greater", "chaos_perfect"]);
    expect(result.best_lever).toBe("chaos");
    expect(result.best_ev_ex).toBe(chaos.ev_ex);
    expect(result.best_ev_div).toBe(chaos.ev_div);

    // Player-natural currency phrasing
    expect(result.summary).toMatch(/\bex\b/);
    expect(result.summary).toMatch(/\bdiv\b/);
    expect(result.summary).toContain("chaos");
    expect(result.summary).not.toMatch(/\bthe Divine\b/i);
    expect(result.summary).toMatch(/community estimates/i);
  });

  it("returns accurate ev_ex and ev_div across all chaos tiers for Warmonger Bow T1-T2 Critical Hit Chance", () => {
    const prices = {
      chaosEx: 12.9,
      greaterChaosEx: 36.2,
      perfectChaosEx: 444,
    };
    const exPerDiv = 281;

    const result = compareCraftLevers({
      pool: bowPool,
      ilvl: 82,
      target: "T1-T2 Critical Hit Chance",
      levers: ["chaos", "chaos_greater", "chaos_perfect"],
      prices,
      exPerDiv,
    });

    const expectedCosts: Record<string, number> = {
      chaos: 12.9,
      chaos_greater: 36.2,
      chaos_perfect: 444,
    };

    for (const lever of ["chaos", "chaos_greater", "chaos_perfect"]) {
      const row = result.rows.find((r) => r.lever === lever)!;
      const direct = computeCraftOdds({
        pool: bowPool,
        ilvl: 82,
        target: "T1-T2 Critical Hit Chance",
        lever,
      });

      expect(row.reachable).toBe(true);
      expect(row.hit_probability).toBeCloseTo(direct.hitProbability, 12);
      expect(row.expected_attempts).toBe(direct.expectedAttempts);
      expect(row.target_weight).toBe(direct.targetWeight);
      expect(row.total_pool_weight).toBe(direct.totalPoolWeight);
      expect(row.orb_cost_ex).toBe(expectedCosts[lever]);
      expect(row.omen_cost_ex).toBe(0);
      expect(row.cost_ex).toBe(expectedCosts[lever]);

      const expectedEvEx = Math.round(direct.expectedAttempts! * expectedCosts[lever]! * 100) / 100;
      const expectedEvDiv = Math.round((expectedEvEx / exPerDiv) * 10000) / 10000;
      expect(row.ev_ex).toBe(expectedEvEx);
      expect(row.ev_div).toBe(expectedEvDiv);
    }

    // Sorted ascending by ev_ex
    const evs = result.rows.map((r) => r.ev_ex!);
    expect(evs[0]).toBeLessThanOrEqual(evs[1]!);
    expect(evs[1]).toBeLessThanOrEqual(evs[2]!);
    expect(result.best_lever).toBe(result.rows[0]!.lever);
  });

  it("applies compatible omens only to matching lever families and defaults to DEFAULT_EXTENDED_CRAFT_PRICES", () => {
    const result = compareCraftLevers({
      pool: bowPool,
      ilvl: 82,
      target: "T1 increased Physical Damage",
      omens: ["sinistral_exaltation"],
    });

    expect(result.ex_per_div).toBe(DEFAULT_EX_PER_DIV);
    expect(result.rows.map((r) => r.lever).sort()).toEqual([...DEFAULT_COMPARE_LEVERS].sort());

    const byLever = new Map(result.rows.map((r) => [r.lever, r]));

    // Chaos levers do NOT receive sinistral_exaltation
    for (const lever of ["chaos", "chaos_greater", "chaos_perfect"]) {
      const row = byLever.get(lever)!;
      expect(row.omens_applied).toEqual([]);
      expect(row.omen_cost_ex).toBe(0);
    }
    expect(byLever.get("chaos")!.orb_cost_ex).toBe(DEFAULT_EXTENDED_CRAFT_PRICES.chaosEx);

    // Exalt levers DO receive sinistral_exaltation and its cost
    for (const lever of ["exalt", "exalt_greater", "exalt_perfect"]) {
      const row = byLever.get(lever)!;
      expect(row.omens_applied).toEqual(["sinistral_exaltation"]);
      expect(row.omen_cost_ex).toBe(DEFAULT_EXTENDED_CRAFT_PRICES.sinistralExaltEx);
      expect(row.cost_ex).toBeCloseTo(row.orb_cost_ex + DEFAULT_EXTENDED_CRAFT_PRICES.sinistralExaltEx, 2);
    }

    const directExaltPrefix = computeCraftOdds({
      pool: bowPool,
      ilvl: 82,
      target: "T1 increased Physical Damage",
      lever: "exalt",
      omens: ["sinistral_exaltation"],
    });
    expect(byLever.get("exalt")!.hit_probability).toBeCloseTo(directExaltPrefix.hitProbability, 12);
    expect(byLever.get("exalt")!.ev_div).toBeCloseTo(byLever.get("exalt")!.ev_ex! / DEFAULT_EX_PER_DIV, 4);
  });

  it("handles desecrate lever pricing with weapon Jawbone defaults and sorts unreachable rows last", () => {
    const result = compareCraftLevers({
      pool: bowPool,
      ilvl: 82,
      target: "T1 increased Physical Damage",
      levers: ["chaos", "desecrate"],
      prices: {
        chaosEx: 12.9,
        preservedJawboneEx: 4.5,
      },
      exPerDiv: 280,
    });

    const byLever = new Map(result.rows.map((r) => [r.lever, r]));
    const desecrate = byLever.get("desecrate")!;
    expect(desecrate.family).toBe("desecrate");
    expect(desecrate.orb_cost_ex).toBe(4.5);
    expect(desecrate.cost_ex).toBe(4.5);
    expect(result.prices_used.bone_preserved_ex).toBe(4.5);

    const reachableIndices = result.rows.map((r, i) => (r.reachable ? i : -1)).filter((i) => i >= 0);
    const unreachableIndices = result.rows.map((r, i) => (!r.reachable ? i : -1)).filter((i) => i >= 0);
    if (reachableIndices.length > 0 && unreachableIndices.length > 0) {
      expect(Math.max(...reachableIndices)).toBeLessThan(Math.min(...unreachableIndices));
    }
  });

  it("returns null best_lever and clear summary when no compared lever can hit the target", () => {
    const result = compareCraftLevers({
      pool: bowPool,
      ilvl: 82,
      target: "Unicorn Rainbow Damage",
      levers: ["chaos", "chaos_greater", "chaos_perfect"],
    });

    expect(result.best_lever).toBeNull();
    expect(result.best_ev_ex).toBeNull();
    expect(result.best_ev_div).toBeNull();
    expect(result.rows.every((r) => !r.reachable && r.ev_ex === null && r.ev_div === null)).toBe(true);
    expect(result.summary).toContain("No compared lever");
  });
});
