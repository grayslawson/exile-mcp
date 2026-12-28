import { describe, expect, it } from "vitest";
import type { ModPoolSpec, ParsedPoe2Item } from "../types.js";
import { attributeItemModSources, resolveBoneForItemClass } from "./sourceAttribution.js";

const TEST_POOL: ModPoolSpec = {
  itemClass: "Body Armour",
  maxPrefixes: 3,
  maxSuffixes: 3,
  tiers: [
    {
      id: "Res0",
      group: "FireResistance",
      name: "of the Whelpling",
      text: "+#% to Fire Resistance",
      side: "suffix",
      ilvl: 10,
      weight: 1000,
      tier: 6,
      ranges: [{ text: "+#% to Fire Resistance", min: 6, max: 14 }],
    },
    {
      id: "Res35",
      group: "ColdResistance",
      name: "of the Yeti",
      text: "+#% to Cold Resistance",
      side: "suffix",
      ilvl: 35,
      weight: 1000,
      tier: 4,
      ranges: [{ text: "+#% to Cold Resistance", min: 21, max: 25 }],
    },
    {
      id: "Res44",
      group: "LightningResistance",
      name: "of the Spark",
      text: "+#% to Lightning Resistance",
      side: "suffix",
      ilvl: 44,
      weight: 1000,
      tier: 3,
      ranges: [{ text: "+#% to Lightning Resistance", min: 26, max: 30 }],
    },
    {
      id: "Life50",
      group: "IncreasedLife",
      name: "Vigorous",
      text: "+# to maximum Life",
      side: "prefix",
      ilvl: 50,
      weight: 1000,
      tier: 2,
      ranges: [{ text: "+# to maximum Life", min: 80, max: 99 }],
    },
    {
      id: "Life70",
      group: "IncreasedLife",
      name: "Prime",
      text: "+# to maximum Life",
      side: "prefix",
      ilvl: 70,
      weight: 1000,
      tier: 1,
      ranges: [{ text: "+# to maximum Life", min: 100, max: 119 }],
    },
    {
      id: "BloodTier",
      group: "BloodforgedCustom",
      name: "of the Sanguar",
      text: "+#% to Chaos Resistance",
      side: "suffix",
      ilvl: 65,
      weight: 1,
      weightKnown: false,
      influence: "Bloodforged",
      tier: 1,
      ranges: [{ text: "+#% to Chaos Resistance", min: 30, max: 35 }],
    },
    {
      id: "DesLow",
      group: "DesecratedLow",
      name: "of the Pit",
      text: "+# to Armour",
      side: "prefix",
      ilvl: 39,
      weight: 1,
      weightKnown: false,
      influence: "Desecrated",
      tier: 2,
      ranges: [{ text: "+# to Armour", min: 20, max: 30 }],
    },
    {
      id: "DesHigh",
      group: "DesecratedHigh",
      name: "of the Abyss",
      text: "+# to Evasion Rating",
      side: "prefix",
      ilvl: 40,
      weight: 1,
      weightKnown: false,
      influence: "Desecrated",
      tier: 1,
      ranges: [{ text: "+# to Evasion Rating", min: 40, max: 60 }],
    },
  ],
};

function makeItem(overrides: Partial<ParsedPoe2Item>): ParsedPoe2Item {
  return {
    itemClass: "Body Armour",
    rarity: "rare",
    name: "Test Armour",
    baseType: "Vaal Cuirass",
    ilvl: 82,
    quality: 0,
    sockets: 2,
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

describe("sourceAttribution", () => {
  it("classifies identical normalized rune and explicit lines as 1 rune + 1 explicit", () => {
    const item = makeItem({
      runes: ["+12% to Fire Resistance (rune)"],
      explicits: ["+12% to Fire Resistance"],
    });

    const attr = attributeItemModSources(item, TEST_POOL);
    const runes = attr.mods.filter((m) => m.sourceKind === "rune");
    const explicits = attr.mods.filter((m) => m.sourceKind === "explicit");

    expect(runes).toHaveLength(1);
    expect(explicits).toHaveLength(1);
    expect(explicits[0]!.line).toBe("+12% to Fire Resistance");
    expect(explicits[0]!.candidates.some((c) => c.kind === "currency")).toBe(true);
    expect(attr.summary.totalMods).toBe(2);
    expect(attr.summary.hasRunes).toBe(true);
  });

  it("attributes untagged rune lines in parsed.runes as rune without tainting explicits", () => {
    const item = makeItem({
      runes: ["+12% to Fire Resistance"],
      explicits: ["+12% to Fire Resistance"],
    });

    const attr = attributeItemModSources(item, TEST_POOL);
    expect(attr.mods.filter((m) => m.sourceKind === "rune")).toHaveLength(1);
    expect(attr.mods.filter((m) => m.sourceKind === "explicit")).toHaveLength(1);
  });

  it("attributes Bloodforged modifiers from both known mod catalog and pool influence", () => {
    const item = makeItem({
      explicits: [
        "Grants Skill: Spellslinger",
        "+1 Charm Slot",
        "+32% to Chaos Resistance",
      ],
    });

    const attr = attributeItemModSources(item, TEST_POOL);
    expect(attr.summary.hasBloodforged).toBe(true);

    for (const line of item.explicits) {
      const m = attr.mods.find((x) => x.line === line);
      expect(m?.sourceKind).toBe("bloodforged");
      expect(m?.candidates).toEqual([
        expect.objectContaining({
          kind: "bloodvial",
          name: "Bloodvial (Varric's Reforging Bench)",
          minModLevel: 65,
        }),
      ]);
    }
  });

  it("handles enchants and implicits cleanly without dead key guards", () => {
    const item = makeItem({
      enchants: ["Allocates Beef"],
      implicits: ["+10% to Fire Resistance"],
      corrupted: true,
    });

    const attr = attributeItemModSources(item, TEST_POOL);
    expect(attr.mods.find((m) => m.line === "Allocates Beef")?.sourceKind).toBe("enchant");
    const imp = attr.mods.find((m) => m.line === "+10% to Fire Resistance");
    expect(imp?.sourceKind).toBe("corrupted");
    expect(imp?.candidates[0]?.kind).toBe("corrupt");
  });

  it("resolves Abyssal Bones across jewellery, armour, weapon/quiver, and edge cases", () => {
    expect(resolveBoneForItemClass(null)).toBeNull();
    expect(resolveBoneForItemClass(undefined)).toBeNull();
    expect(resolveBoneForItemClass("   ")).toBeNull();
    expect(resolveBoneForItemClass("Skill Gem")).toBeNull();

    for (const cls of ["Amulet", "Amulets", "Ring", "Rings", "Belt"]) {
      expect(resolveBoneForItemClass(cls)).toEqual({
        slot: "jewellery",
        preserved: "Preserved Collarbone",
        ancient: "Ancient Collarbone",
      });
    }
    for (const cls of ["Helmet", "Body Armour", "Gloves", "Boots", "Tower Shield", "Buckler", "Focus", "Foci"]) {
      expect(resolveBoneForItemClass(cls)).toEqual({
        slot: "armour",
        preserved: "Preserved Rib",
        ancient: "Ancient Rib",
      });
    }
    for (const cls of ["Bow", "Crossbow", "Wand", "Staff", "Staves", "Sceptre", "Quiver", "Trarthan Cannon", "Talisman"]) {
      expect(resolveBoneForItemClass(cls)).toEqual({
        slot: "weapon",
        preserved: "Preserved Jawbone",
        ancient: "Ancient Jawbone",
      });
    }
  });

  it("applies exact ilvl orb-tier thresholds (35, 44, 50, 70) and desecrated bone threshold (40)", () => {
    const item = makeItem({
      explicits: [
        "+12% to Fire Resistance",
        "+22% to Cold Resistance",
        "+28% to Lightning Resistance",
        "+85 to maximum Life",
        "+110 to maximum Life",
      ],
      desecrated: ["+25 to Armour", "+50 to Evasion Rating"],
    });

    const attr = attributeItemModSources(item, TEST_POOL);
    const names = (line: string) =>
      attr.mods.find((m) => m.line === line)!.candidates.map((c) => c.name);

    const ilvl10 = names("+12% to Fire Resistance");
    expect(ilvl10).toContain("Exalted Orb");
    expect(ilvl10).not.toContain("Greater Exalted Orb");

    const ilvl35 = names("+22% to Cold Resistance");
    expect(ilvl35).toContain("Greater Exalted Orb");
    expect(ilvl35).not.toContain("Greater Orb of Transmutation");

    const ilvl44 = names("+28% to Lightning Resistance");
    expect(ilvl44).toContain("Greater Orb of Transmutation");
    expect(ilvl44).toContain("Greater Orb of Augmentation");
    expect(ilvl44).not.toContain("Perfect Exalted Orb");

    const ilvl50 = names("+85 to maximum Life");
    expect(ilvl50).toContain("Perfect Exalted Orb");
    expect(ilvl50).not.toContain("Perfect Orb of Transmutation");

    const ilvl70 = names("+110 to maximum Life");
    expect(ilvl70).toContain("Perfect Orb of Transmutation");
    expect(ilvl70).toContain("Perfect Orb of Augmentation");

    expect(names("+25 to Armour")).toContain("Preserved Rib");
    expect(names("+25 to Armour")).not.toContain("Ancient Rib");
    expect(names("+50 to Evasion Rating")).toContain("Preserved Rib");
    expect(names("+50 to Evasion Rating")).toContain("Ancient Rib");
  });
});
