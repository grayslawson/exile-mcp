import { describe, expect, it } from "vitest";
import { ALLOY_CATALOG_1_0 } from "../data/alloys-1.0.js";
import { checkPoe2Copy } from "../knowledge/glossary.js";
import {
  ALLOY_RULES_1_0,
  DEFAULT_ALLOY_PRICE_EX,
  evaluateAlloysForTarget,
  getAlloyPriceEx,
  getAlloyRule,
  getAlloysForItemClass,
  getCraftedModCap,
  isAlloyJewelClass,
  isAlloySupportedItemClass,
  isMartialWeaponAlloyClass,
  matchAlloysForTarget,
  matchBestAlloyForTarget,
} from "./alloys.js";

describe("Verisium Remnant Alloys helper (alloys.ts)", () => {
  it("covers all 13 Verisium Remnant Alloys in ALLOY_RULES_1_0 and name matching", () => {
    expect(ALLOY_CATALOG_1_0).toHaveLength(13);
    expect(ALLOY_RULES_1_0).toHaveLength(13);

    for (const alloy of ALLOY_CATALOG_1_0) {
      expect(getAlloyRule(alloy)).not.toBeNull();
      const matched = matchAlloysForTarget("Body Armours", alloy.name);
      expect(matched.map((a) => a.id)).toContain(alloy.id);

      const best = matchBestAlloyForTarget("Body Armours", alloy.slug);
      expect(best?.id).toBe(alloy.id);

      const details = evaluateAlloysForTarget("Boots", alloy.name);
      expect(details).toHaveLength(1);
      expect(checkPoe2Copy(details[0]!.note)).toEqual({ ok: true, issues: [] });
    }
  });

  it("normalizes item classes and rejects Jewels", () => {
    expect(isAlloySupportedItemClass("Body Armours (INT)")).toBe(true);
    expect(isAlloySupportedItemClass("Shields (STR/INT)")).toBe(true);
    expect(isAlloySupportedItemClass("Trarthan Cannon")).toBe(true);
    expect(isAlloySupportedItemClass("staff")).toBe(true);

    for (const jewel of ["Jewels", "Ruby", "Emerald", "Sapphire", "Diamond", "Time-Lost Sapphire", "jewel"]) {
      expect(isAlloyJewelClass(jewel)).toBe(true);
      expect(isAlloySupportedItemClass(jewel)).toBe(false);
      expect(getAlloysForItemClass(jewel)).toEqual([]);
      expect(matchAlloysForTarget(jewel, "Transcendent Alloy")).toEqual([]);
      expect(matchBestAlloyForTarget(jewel, "Celestial Alloy")).toBeNull();
    }
  });

  it("matches Transcendent Alloy on Staves for Cast Speed, Elemental Extra Cold, and combined queries", () => {
    const byCast = matchAlloysForTarget("staff", "#% increased Cast Speed");
    expect(byCast.map((a) => a.id)).toEqual(["transcendent-alloy"]);

    const byElemExtraCold = matchAlloysForTarget("Staves", "Gain #% of Elemental Damage as Extra Cold Damage");
    expect(byElemExtraCold.map((a) => a.id)).toEqual(["transcendent-alloy"]);

    const byCombined = matchAlloysForTarget(
      "Staves",
      "39% increased Cast Speed / Gain 11% of Elemental Damage as Extra Cold Damage",
    );
    expect(byCombined.map((a) => a.id)).toEqual(["transcendent-alloy"]);

    // Plain Desecrated Prefix "Gain #% of Damage as Extra Cold Damage" must NOT match Transcendent Alloy.
    expect(matchAlloysForTarget("Staves", "Gain #% of Damage as Extra Cold Damage")).toEqual([]);

    // Non-Staves must not falsely match Transcendent Alloy's verified Staves outcome.
    expect(matchAlloysForTarget("Wands", "#% increased Cast Speed")).toEqual([]);
  });

  it("matches Celestial Alloy on Martial Weapons for 5-8% Critical Hit Chance and enforces 1.0.0 rules", () => {
    for (const cls of ["One Hand Swords", "sword", "Bows", "Daggers", "Claws", "Traps", "Spears", "Quarterstaves"]) {
      expect(isMartialWeaponAlloyClass(cls)).toBe(true);
      const matches = matchAlloysForTarget(cls, "#% increased Critical Hit Chance");
      expect(matches.map((a) => a.id)).toEqual(["celestial-alloy"]);
      expect(matchBestAlloyForTarget(cls, "5% increased Critical Hit Chance")?.id).toBe("celestial-alloy");
      expect(matchBestAlloyForTarget(cls, "crit chance")?.id).toBe("celestial-alloy");
    }

    // 1.0.0 change: Celestial Alloy no longer grants Attack Speed on Martial Weapons.
    expect(matchAlloysForTarget("One Hand Swords", "#% increased Attack Speed")).toEqual([]);
    // Above max 8% or T1 (57-66%) must not match Celestial Alloy's 5-8%.
    expect(matchAlloysForTarget("One Hand Swords", "30% increased Critical Hit Chance")).toEqual([]);
    expect(matchAlloysForTarget("One Hand Swords", "T1 Critical Hit Chance")).toEqual([]);
    // Non-martial weapons & spell crit must not match Celestial Alloy stat queries.
    expect(matchAlloysForTarget("Wands", "#% increased Critical Hit Chance")).toEqual([]);
    expect(matchAlloysForTarget("One Hand Swords", "#% increased Critical Hit Chance for Spells")).toEqual([]);
    expect(matchAlloysForTarget("Gloves", "#% increased Critical Hit Chance")).toEqual([]);
  });

  it("excludes Swift Alloy's removed Belt Flask Charges/sec mod in 1.0.0", () => {
    expect(matchAlloysForTarget("Belts", "Flasks gain 0.75 Charges per Second")).toEqual([]);
    expect(matchAlloysForTarget("Belts", "Swift Alloy").map((a) => a.id)).toEqual(["swift-alloy"]);
  });

  it("enforces crafted-mod cap (1 default, 2 with Astrid's Creativity)", () => {
    expect(getCraftedModCap()).toEqual({
      usedCraftedMods: 0,
      maxCraftedMods: 1,
      remainingCraftedSlots: 1,
      canApplyCraftedMod: true,
      astridCreativity: false,
    });
    expect(getCraftedModCap({ usedCraftedMods: 1 })).toMatchObject({
      canApplyCraftedMod: false,
      remainingCraftedSlots: 0,
    });
    expect(getCraftedModCap({ usedCraftedMods: 1, astridCreativity: true })).toMatchObject({
      maxCraftedMods: 2,
      canApplyCraftedMod: true,
      remainingCraftedSlots: 1,
      astridCreativity: true,
    });

    // At 1 crafted mod without Astrid's Creativity, Alloys are blocked.
    expect(matchAlloysForTarget("Staves", "#% increased Cast Speed", { usedCraftedMods: 1 })).toEqual([]);
    // With Astrid's Creativity, 2nd crafted slot allows the Alloy.
    expect(
      matchAlloysForTarget("Staves", "#% increased Cast Speed", { usedCraftedMods: 1, astridCreativity: true }).map(
        (a) => a.id,
      ),
    ).toEqual(["transcendent-alloy"]);
    // At 2 crafted mods, even Astrid's Creativity is full.
    expect(
      matchBestAlloyForTarget("Staves", "#% increased Cast Speed", { usedCraftedMods: 2, astridCreativity: true }),
    ).toBeNull();
  });

  it("respects allowProvisional filter", () => {
    expect(getAlloysForItemClass("Staves", { allowProvisional: false }).map((a) => a.id)).toEqual([
      "transcendent-alloy",
    ]);
    expect(matchAlloysForTarget("Body Armours", "Adaptive Alloy", { allowProvisional: false })).toEqual([]);
  });

  it("resolves alloy prices matching ssp.ts conventions and sensible fallbacks", () => {
    expect(getAlloyPriceEx("Transcendent Alloy")).toBe(DEFAULT_ALLOY_PRICE_EX);
    expect(getAlloyPriceEx("Adaptive Alloy", { alloyEx: 95 })).toBe(95);
    expect(getAlloyPriceEx("Transcendent Alloy", { alloyEx: 95, transcendentAlloyEx: 210 })).toBe(210);
    expect(getAlloyPriceEx("Celestial Alloy", { alloyPrices: { "celestial-alloy": 120 }, alloyEx: 200 })).toBe(120);
    expect(getAlloyPriceEx("The Runebinder's Alloy", { the_runebinders_alloy: 75 })).toBe(75);
    // Invalid prices fall back safely.
    expect(getAlloyPriceEx("Swift Alloy", { alloyEx: -10, swiftAlloyEx: Number.NaN })).toBe(DEFAULT_ALLOY_PRICE_EX);
  });
});
