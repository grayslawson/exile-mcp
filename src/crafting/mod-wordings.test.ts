import { describe, expect, it } from "vitest";
import { localizeItemClass, resolveBundledModPool } from "../data/pools.js";
import { extractUnknownModTemplates } from "../mcp/telemetry.js";
import { runCraftCoach } from "./coach.js";
import { KNOWN_MOD_WORDINGS, isFlavourProseLine, isKnownModWording, normalizeModWording } from "./mod-wordings.js";
import { parsePoe2Item } from "./parser.js";

const REAL_MODS = [
  "12% increased Pin Buildup",
  "15% of Cold Damage Converted to Lightning Damage",
  "Deal no Elemental Damage",
  "Debuffs you inflict have 10% increased Slow Magnitude",
  "Enemies Pinned by you are Pacified",
  "Trigger Eternal Screams when you Pin a target",
  "18% increased maximum Mana",
];

const TELEMETRY_MODS = [
  // #152
  "#% increased maximum Mana",
  "27% increased maximum Mana",
  // #153
  "+(#-#) to Strength",
  "+(10-15) to Strength",
  "+31 to Strength",
  // #157
  "+(#-#) to Dexterity",
  "15(10-20) to Dexterity",
  "+31 to Dexterity",
  // #158
  "+(#-#) to maximum Energy Shield",
  "+(20-30) to maximum Energy Shield",
  "+80 to maximum Energy Shield",
  // #159
  "When you kill a Rare monster, you gain its Modifiers for # seconds",
  "When you kill a Rare monster, you gain its Modifiers for 20 seconds",
  // #160
  "(#-#)% increased Energy Shield",
  "(8-12)% increased Energy Shield",
  "35% increased Energy Shield",
  // #161
  "(#-#)% increased Rarity of Items found",
  "(10-15)% increased Rarity of Items found",
  "24% increased Rarity of Items found",
  // #162
  "+(#-#) to all Attributes",
  "+(10-15) to all Attributes",
  "+18 to all Attributes",
  // #163
  "+(#-#) to Intelligence",
  "+(20-30) to Intelligence",
  "+45 to Intelligence",
  // #164
  "+(#-#) to maximum Life",
  "+(70-84) to maximum Life",
  "+92 to maximum Life",
  // #165
  "+(#-#)% to all Elemental Resistances",
  "+(10-15)% to all Elemental Resistances",
  "+14% to all Elemental Resistances",
  // #166
  "+(#-#)% to Chaos Resistance",
  "+(16-19)% to Chaos Resistance",
  "+23% to Chaos Resistance",
  // #167
  "+(#-#)% to Cold Resistance",
  "+(36-40)% to Cold Resistance",
  "+40(36-40)% to Cold Resistance",
  "+42% to Cold Resistance",
  // #168
  "+(#-#)% to Fire Resistance",
  "+(21-25)% to Fire Resistance",
  "+35% to Fire Resistance",
  // #169
  "+(#-#)% to Lightning Resistance",
  "+(10-15)% to Lightning Resistance",
  "+39% to Lightning Resistance",
  // 2026-12-24 telemetry: Essence of the Breach max quality, unique gloves, and anoints
  "+#% to Maximum Quality",
  "+20% to Maximum Quality",
  "#% increased Skill Speed",
  "10% increased Skill Speed",
  "#% reduced maximum Mana",
  "15% reduced maximum Mana",
  "Share Charges with Allies in your Presence",
  "Allocates Jack of all Trades",
  "Allocates Stormcharged",
  "Allocates Mind Over Matter",
];

describe("real 1.0 mod wordings and flavour prose", () => {
  it.each(REAL_MODS)("recognises %s as a known mod wording, not flavour prose", (line) => {
    expect(isKnownModWording(line)).toBe(true);
    expect(isFlavourProseLine(line)).toBe(false);
  });

  it.each(TELEMETRY_MODS)("recognises telemetry mod %s as known (no unknown-template noise)", (line) => {
    expect(isKnownModWording(line)).toBe(true);
    expect(isFlavourProseLine(line)).toBe(false);
  });

  it.each(KNOWN_MOD_WORDINGS)("normalizes %s to the same comparable template as a numeric roll", (wording) => {
    const rolled = wording.replace("#", "27");
    expect(normalizeModWording(rolled)).toBe(normalizeModWording(wording));
    expect(isKnownModWording(rolled)).toBe(true);
  });

  it("detects plain flavour prose lines but not short digitless mods", () => {
    expect(isFlavourProseLine("The dead remember every blow.")).toBe(true);
    expect(isFlavourProseLine("Rumours say the sea keeps its promises.")).toBe(true);
    expect(isFlavourProseLine("Cannot be Frozen")).toBe(false);
    expect(isFlavourProseLine("+35 to maximum Life")).toBe(false);
  });

  it("keeps all seven known wordings as explicits and strips flavour lines in the parser", () => {
    const itemText = [
      "Item Class: Rings",
      "Rarity: Rare",
      "Doom Loop",
      "Sapphire Ring",
      "--------",
      "Item Level: 82",
      "--------",
      ...REAL_MODS,
      "--------",
      "The dead remember every blow.",
      "Rumours say the sea keeps its promises.",
    ].join("\n");
    const parsed = parsePoe2Item(itemText);
    expect(parsed.explicits).toEqual(REAL_MODS);
    expect(parsed.explicits.join("\n")).not.toMatch(/dead remember|sea keeps/);
  });

  it("suppresses anoints and telemetry-reported 1.0 mods in extractUnknownModTemplates", () => {
    const result = extractUnknownModTemplates(
      {
        modBreakdown: [
          { line: "Allocates Jack of all Trades", tier: null, side: "unknown" },
          { line: "+20% to Maximum Quality", tier: null, side: "unknown" },
          { line: "12% increased Skill Speed", tier: null, side: "unknown" },
          { line: "15% reduced maximum Mana", tier: null, side: "unknown" },
          { line: "Share Charges with Allies in your Presence", tier: null, side: "unknown" },
        ],
      },
      "poe2_price_item",
    );
    expect(result).toBe(0);
  });
});

describe("localized item class headers", () => {
  const THAI_ITEM = [
    "ความหายาก: เมจิก",
    "คลาสไอเทม: หมวก",
    "--------",
    "Item Level: 82",
    "--------",
    "+25 to maximum Life",
  ].join("\n");

  it("parses Thai rarity and item class labels", () => {
    const parsed = parsePoe2Item(THAI_ITEM);
    expect(parsed.rarity).toBe("magic");
    expect(parsed.itemClass).toBe("หมวก");
    expect(parsed.explicits).toEqual(["+25 to maximum Life"]);
  });

  it("maps the localized item class to a bundled mod pool", () => {
    expect(localizeItemClass("หมวก")).toBe("helmets");
    expect(localizeItemClass("ความหายาก: เมจิก")).toBe("ความหายาก: เมจิก");
    expect(resolveBundledModPool("หมวก")?.itemClass).toMatch(/^Helmets/);
  });

  it("coach resolves a localized Thai magic item without throwing", () => {
    const coach = runCraftCoach({ itemText: THAI_ITEM, targets: ["+# to maximum Life"], exPerDiv: 266 });
    expect(coach.item.rarity).toBe("magic");
    expect(coach.item.itemClass).toBe("หมวก");
    expect(resolveBundledModPool(coach.item.itemClass)?.itemClass).toMatch(/^Helmets/);
    expect(coach.recommended).not.toBeNull();
  });
});
