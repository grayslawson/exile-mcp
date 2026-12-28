import { describe, expect, it } from "vitest";
import { inferCraftMethod } from "./infer.js";
import { attributeItemModSources, resolveBoneForItemClass } from "./sourceAttribution.js";
import type { ModPoolSpec, ParsedPoe2Item } from "../types.js";

const BOOTS_POOL: ModPoolSpec = {
  itemClass: "Boots (INT)",
  maxPrefixes: 3,
  maxSuffixes: 3,
  tiers: [
    {
      id: "Life1",
      group: "IncreasedLife",
      name: "Healthy",
      text: "+# to maximum Life",
      side: "prefix",
      ilvl: 54,
      weight: 1000,
      tier: 1,
      ranges: [{ text: "+# to maximum Life", min: 80, max: 99 }],
    },
    {
      id: "ES1",
      group: "EnergyShield",
      name: "Resplendent",
      text: "+# to maximum Energy Shield",
      side: "prefix",
      ilvl: 60,
      weight: 1000,
      tier: 1,
      ranges: [{ text: "+# to maximum Energy Shield", min: 50, max: 65 }],
    },
    {
      id: "FireRes1",
      group: "FireResistance",
      name: "of the Magma",
      text: "+#% to Fire Resistance",
      side: "suffix",
      ilvl: 52,
      weight: 1500,
      tier: 1,
      ranges: [{ text: "+#% to Fire Resistance", min: 36, max: 40 }],
    },
    {
      id: "ColdRes1",
      group: "ColdResistance",
      name: "of the Ice",
      text: "+#% to Cold Resistance",
      side: "suffix",
      ilvl: 52,
      weight: 1500,
      tier: 1,
      ranges: [{ text: "+#% to Cold Resistance", min: 36, max: 40 }],
    },
    {
      id: "DesHigh",
      group: "DesecratedHigh",
      name: "of the Abyss",
      text: "+#% to Chaos Resistance",
      side: "suffix",
      ilvl: 50,
      weight: 1,
      weightKnown: false,
      influence: "Desecrated",
      tier: 1,
      ranges: [{ text: "+#% to Chaos Resistance", min: 20, max: 25 }],
    },
    {
      id: "DesLow",
      group: "DesecratedLow",
      name: "of the Pit",
      text: "+# to Armour",
      side: "prefix",
      ilvl: 25,
      weight: 1,
      weightKnown: false,
      influence: "Desecrated",
      tier: 2,
      ranges: [{ text: "+# to Armour", min: 15, max: 25 }],
    },
  ],
};

function makeItem(overrides: Partial<ParsedPoe2Item>): ParsedPoe2Item {
  return {
    itemClass: "Boots",
    rarity: "rare",
    name: "Test Boots",
    baseType: "Sekhema Sandals",
    ilvl: 82,
    quality: 0,
    sockets: 0,
    corrupted: false,
    fractured: false,
    mirrored: false,
    implicits: [],
    explicits: [],
    desecrated: [],
    raw: "",
    ...overrides,
  };
}

describe("sourceAttribution.ts", () => {
  it("maps item classes to slot-correct PoE2 1.0 Abyssal Bones", () => {
    expect(resolveBoneForItemClass("Boots")).toEqual({
      slot: "armour",
      preserved: "Preserved Rib",
      ancient: "Ancient Rib",
    });
    expect(resolveBoneForItemClass("Rings")).toEqual({
      slot: "jewellery",
      preserved: "Preserved Collarbone",
      ancient: "Ancient Collarbone",
    });
    expect(resolveBoneForItemClass("Bows")).toEqual({
      slot: "weapon",
      preserved: "Preserved Jawbone",
      ancient: "Ancient Jawbone",
    });
  });

  it("attributes fractured, desecrated (with minModLevel 40 gating), rune, bonded, and explicit mods with zero removed PoE 1 items", () => {
    const item = makeItem({
      fractured: true,
      fracturedMods: ["+90 to maximum Life (fractured)"],
      desecrated: ["+22% to Chaos Resistance (desecrated)", "+18 to Armour (desecrated)"],
      runes: ["+12% to Fire Resistance (rune)", "+10 to Strength (bonded)"],
      explicits: ["+38% to Fire Resistance"],
      sanctified: true,
    });

    const attr = attributeItemModSources(item, BOOTS_POOL);
    expect(attr.summary.hasFractured).toBe(true);
    expect(attr.summary.hasDesecrated).toBe(true);
    expect(attr.summary.hasRunes).toBe(true);
    expect(attr.summary.hasBonded).toBe(true);

    const frac = attr.mods.find((m) => m.sourceKind === "fractured")!;
    expect(frac.tier).toBe(1);
    expect(frac.candidates.some((c) => c.name === "Fracturing Orb")).toBe(true);

    const desHigh = attr.mods.find((m) => m.line.includes("Chaos Resistance"))!;
    expect(desHigh.candidates.map((c) => c.name)).toContain("Preserved Rib");
    expect(desHigh.candidates.map((c) => c.name)).toContain("Ancient Rib");

    const desLow = attr.mods.find((m) => m.line.includes("Armour"))!;
    expect(desLow.candidates.map((c) => c.name)).toContain("Preserved Rib");
    expect(desLow.candidates.map((c) => c.name)).not.toContain("Ancient Rib");

    const bannedRe = /Omen of Corruption|Omen of Recombination|Expedition Recombinator|Orb of Alteration|Orb of Scouring|Crafting Bench/i;
    for (const m of attr.mods) {
      for (const c of m.candidates) {
        expect(c.name).not.toMatch(bannedRe);
      }
    }
  });
});

describe("inferCraftMethod", () => {
  it("infers Divine Orb with value-reroll span dilution when only numeric values change", () => {
    const before = makeItem({ explicits: ["+82 to maximum Life", "+36% to Fire Resistance"] });
    const after = makeItem({ explicits: ["+95 to maximum Life", "+39% to Fire Resistance"] });

    const res = inferCraftMethod(before, after, BOOTS_POOL);
    expect(res.topAction).toBe("Divine Orb");
    expect(res.topPosterior).toBeCloseTo(1, 8);
    // Life span = 20 (80..99), FireRes span = 5 (36..40) => total span = 100
    expect(res.hypotheses[0]!.valueSpan).toBe(100);
    expect(res.hypotheses[0]!.likelihood).toBeCloseTo(1 / 100, 8);
  });

  it("blocks standard hypotheses when fractured immutability is violated", () => {
    const before = makeItem({
      fractured: true,
      fracturedMods: ["+90 to maximum Life (fractured)"],
      explicits: ["+36% to Fire Resistance"],
    });
    const after = makeItem({
      fractured: false,
      fracturedMods: [],
      explicits: ["+36% to Fire Resistance", "+38% to Cold Resistance"],
    });

    const res = inferCraftMethod(before, after, BOOTS_POOL);
    expect(res.fracturedImmutabilityViolated).toBe(true);
    expect(res.hypotheses).toHaveLength(0);
    expect(res.topAction).toBeNull();
  });

  it("infers rarity transition (Regal Orb vs Essence) and normalizes posteriors to 1", () => {
    const before = makeItem({ rarity: "magic", explicits: ["+85 to maximum Life"] });
    const after = makeItem({ rarity: "rare", explicits: ["+85 to maximum Life", "+38% to Fire Resistance"] });

    const res = inferCraftMethod(before, after, BOOTS_POOL);
    expect(res.hypotheses.length).toBeGreaterThanOrEqual(1);
    const sum = res.hypotheses.reduce((acc, h) => acc + h.posterior, 0);
    expect(sum).toBeCloseTo(1, 8);
    expect(res.hypotheses.some((h) => h.category === "regal")).toBe(true);
  });

  it("infers Chaos Orb two-step replacement with value span dilution and rejects corrupted before items", () => {
    const before = makeItem({ explicits: ["+85 to maximum Life", "+36% to Fire Resistance"] });
    const after = makeItem({ explicits: ["+85 to maximum Life", "+38% to Cold Resistance"] });
    const res = inferCraftMethod(before, after, BOOTS_POOL);
    expect(res.hypotheses.some((h) => h.category === "chaos")).toBe(true);
    const sum = res.hypotheses.reduce((acc, h) => acc + h.posterior, 0);
    expect(sum).toBeCloseTo(1, 8);

    const corruptedRes = inferCraftMethod(makeItem({ corrupted: true, explicits: ["+85 to maximum Life"] }), after, BOOTS_POOL);
    expect(corruptedRes.hypotheses).toHaveLength(0);
    expect(corruptedRes.warnings.some((w) => /Corrupted/i.test(w))).toBe(true);
  });
});
