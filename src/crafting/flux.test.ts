import { describe, expect, it } from "vitest";
import type { ModPoolSpec, ModTierSpec } from "../types.js";
import { checkPoe2Copy } from "../knowledge/glossary.js";
import {
  FLUX_CATALOG_1_0,
  canFluxSwap,
  DEFAULT_FLUX_PRICES_EX,
  detectHybridChaosResistance,
  detectResistanceElement,
  expandFluxSwappableMatches,
  findFluxByName,
  getFluxForTargetElement,
  getFluxSwapCostEx,
  getSwappableResistanceTargets,
} from "./flux.js";

function makeTier(id: string, group: string, text: string, tier = 1, weight = 1000): ModTierSpec {
  return {
    id,
    group,
    name: id,
    text,
    side: "suffix",
    ilvl: tier === 1 ? 75 : 50,
    weight,
    tier,
    ranges: [{ text, min: tier === 1 ? 41 : 30, max: tier === 1 ? 45 : 35 }],
  };
}

const SAMPLE_BOOTS_POOL: ModPoolSpec = {
  itemClass: "Boots",
  maxPrefixes: 3,
  maxSuffixes: 3,
  tiers: [
    makeTier("fire_t1", "FireResistance", "+#% to Fire Resistance", 1),
    makeTier("fire_t2", "FireResistance", "+#% to Fire Resistance", 2),
    makeTier("cold_t1", "ColdResistance", "+#% to Cold Resistance", 1),
    makeTier("cold_t2", "ColdResistance", "+#% to Cold Resistance", 2),
    makeTier("light_t1", "LightningResistance", "+#% to Lightning Resistance", 1),
    makeTier("chaos_t1", "ChaosResistance", "+#% to Chaos Resistance", 1, 500),
    makeTier("all_ele_t1", "AllResistances", "+#% to all Elemental Resistances", 1, 200),
    {
      id: "ms_t1",
      group: "MovementVelocity",
      name: "ms_t1",
      text: "#% increased Movement Speed",
      side: "prefix",
      ilvl: 82,
      weight: 500,
      tier: 1,
      ranges: [{ text: "#% increased Movement Speed", min: 35, max: 35 }],
    },
  ],
};

describe("Flux resistance swapping helper (flux.ts)", () => {
  it("exposes all 5 PoE2 1.0 Flux specs with hybrid Chaos preservation", () => {
    expect(FLUX_CATALOG_1_0.map((f) => f.name)).toEqual([
      "Blazing Flux",
      "Chilling Flux",
      "Crackling Flux",
      "Void Flux",
      "Perfect Flux",
    ]);
    for (const flux of FLUX_CATALOG_1_0) {
      expect(flux.preservesHybridChaos).toBe(true);
      expect(findFluxByName(flux.name)?.id).toBe(flux.id);
      expect(checkPoe2Copy(flux.note)).toEqual({ ok: true, issues: [] });
    }
    expect(getFluxForTargetElement("fire").name).toBe("Blazing Flux");
    expect(getFluxForTargetElement("cold").name).toBe("Chilling Flux");
    expect(getFluxForTargetElement("lightning").name).toBe("Crackling Flux");
    expect(getFluxForTargetElement("chaos").name).toBe("Void Flux");
    expect(getFluxForTargetElement("any_resistance").name).toBe("Perfect Flux");
  });

  it("detects single resistance elements and ignores non-res or multi-element queries", () => {
    expect(detectResistanceElement("T1 Fire Res")).toBe("fire");
    expect(detectResistanceElement("+42% to Cold Resistance")).toBe("cold");
    expect(detectResistanceElement("T1-T2 Lightning Resistance")).toBe("lightning");
    expect(detectResistanceElement("Chaos Res")).toBe("chaos");

    expect(detectResistanceElement("Adds # to # Fire Damage")).toBeNull();
    expect(detectResistanceElement("+#% to all Elemental Resistances")).toBeNull();
    expect(detectResistanceElement("+#% to maximum Fire Resistance")).toBeNull();
    expect(detectResistanceElement("+24% to Fire and Chaos Resistances")).toBeNull();
    expect(detectResistanceElement("35% increased Movement Speed")).toBeNull();

    expect(detectHybridChaosResistance("+24% to Fire and Chaos Resistances")).toEqual({
      elemental: "fire",
      hasHybridChaos: true,
    });
    expect(detectHybridChaosResistance("+42% to Cold Resistance")).toBeNull();
  });

  it("returns sibling swappable resistances and required Flux item for Fire/Cold/Lightning targets", () => {
    const fireSwaps = getSwappableResistanceTargets("T1 Fire Res");
    expect(fireSwaps).toHaveLength(2);
    expect(fireSwaps.map((s) => s.fromElement)).toEqual(["cold", "lightning"]);
    expect(fireSwaps.map((s) => s.siblingTarget)).toEqual(["T1 Cold Res", "T1 Lightning Res"]);
    expect(fireSwaps.every((s) => s.flux.name === "Blazing Flux")).toBe(true);
    expect(fireSwaps.every((s) => s.preservesHybridChaos && s.preventsDuplicates && !s.provisional)).toBe(true);
    for (const s of fireSwaps) {
      expect(checkPoe2Copy(s.note)).toEqual({ ok: true, issues: [] });
    }

    const coldSwaps = getSwappableResistanceTargets("+40% to Cold Resistance", { prices: { chillingFluxEx: 4 } });
    expect(coldSwaps.map((s) => s.fromElement)).toEqual(["fire", "lightning"]);
    expect(coldSwaps.map((s) => s.siblingTarget)).toEqual(["+40% to Fire Resistance", "+40% to Lightning Resistance"]);
    expect(coldSwaps.every((s) => s.flux.name === "Chilling Flux" && s.swapCostEx === 4)).toBe(true);

    const lightningSwaps = getSwappableResistanceTargets("Lightning Resistance");
    expect(lightningSwaps.map((s) => s.fromElement)).toEqual(["fire", "cold"]);
    expect(lightningSwaps.every((s) => s.flux.name === "Crackling Flux")).toBe(true);

    // Chaos Resistance does not swap 1:1 with Elemental Resistance tiers by default.
    expect(getSwappableResistanceTargets("T1 Chaos Res")).toEqual([]);
    const voidSwaps = getSwappableResistanceTargets("Chaos Res", { includeVoidFlux: true });
    expect(voidSwaps).toHaveLength(3);
    expect(voidSwaps.every((s) => s.flux.name === "Void Flux" && s.provisional)).toBe(true);
  });

  it("enforces swap legality and computes Flux swap cost in ex", () => {
    expect(canFluxSwap("cold", "fire")).toBe(true);
    expect(canFluxSwap("fire", "fire")).toBe(false);
    expect(canFluxSwap("chaos", "fire")).toBe(false);
    expect(canFluxSwap("fire", "chaos")).toBe(false);
    expect(canFluxSwap("fire", "chaos", { allowVoidFlux: true })).toBe(true);

    expect(getFluxSwapCostEx("fire", "fire")).toBe(0);
    expect(getFluxSwapCostEx("cold", "fire")).toBe(DEFAULT_FLUX_PRICES_EX["blazing-flux"]);
    expect(getFluxSwapCostEx("fire", "cold", { chillingFluxEx: 5 })).toBe(5);
    expect(getFluxSwapCostEx("cold", "lightning", { fluxPrices: { "crackling-flux": 7 } })).toBe(7);
    expect(getFluxSwapCostEx("fire", "lightning", { fluxEx: 6 })).toBe(6);
    expect(getFluxSwapCostEx("chaos", "fire")).toBe(Infinity);
  });

  it("expands pool matches with sibling resistances and respects no-duplicate and otherTargets rules", () => {
    const expanded = expandFluxSwappableMatches(SAMPLE_BOOTS_POOL, "T1 Fire Res", {
      prices: { blazingFluxEx: 4 },
    });
    expect(expanded.targetElement).toBe("fire");
    expect(expanded.blockedByDuplicate).toBe(false);
    expect(expanded.directTiers.map((t) => t.id)).toEqual(["fire_t1"]);
    expect(expanded.swappableMatches.map((m) => m.fromElement)).toEqual(["cold", "lightning"]);
    expect(expanded.swappableMatches[0]!.tiers.map((t) => t.id)).toEqual(["cold_t1"]);
    expect(expanded.swappableMatches[1]!.tiers.map((t) => t.id)).toEqual(["light_t1"]);
    expect(expanded.allMatchedTiers).toHaveLength(3);
    expect(expanded.allMatchedTiers.find((m) => m.tier.id === "fire_t1")?.swapCostEx).toBe(0);
    expect(expanded.allMatchedTiers.find((m) => m.tier.id === "cold_t1")?.swapCostEx).toBe(4);
    expect(expanded.allMatchedTiers.find((m) => m.tier.id === "light_t1")?.flux?.name).toBe("Blazing Flux");

    // If the item already has Fire Resistance (or hybrid Fire and Chaos Resistances), Flux cannot duplicate Fire Res.
    const dupBlocked = expandFluxSwappableMatches(SAMPLE_BOOTS_POOL, "T1 Fire Res", {
      existingMods: ["+24% to Fire and Chaos Resistances"],
    });
    expect(dupBlocked.blockedByDuplicate).toBe(true);
    expect(dupBlocked.swappableMatches).toEqual([]);
    expect(dupBlocked.allMatchedTiers.map((m) => m.tier.id)).toEqual(["fire_t1"]);

    // If Cold Resistance is already another craft target, do not cannibalize Cold Res as a Fire swap.
    const multiTarget = expandFluxSwappableMatches(SAMPLE_BOOTS_POOL, "T1 Fire Res", {
      otherTargets: ["T1 Cold Res"],
    });
    expect(multiTarget.swappableMatches.map((m) => m.fromElement)).toEqual(["lightning"]);
    expect(multiTarget.allMatchedTiers.map((m) => m.tier.id)).toEqual(["fire_t1", "light_t1"]);

    // Non-resistance target returns only direct matches.
    const msExpanded = expandFluxSwappableMatches(SAMPLE_BOOTS_POOL, "T1 MS");
    expect(msExpanded.targetElement).toBeNull();
    expect(msExpanded.directTiers.map((t) => t.id)).toEqual(["ms_t1"]);
    expect(msExpanded.swappableMatches).toEqual([]);
  });
});
