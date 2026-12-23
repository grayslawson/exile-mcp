import { describe, expect, it } from "vitest";
import { localizeItemClass, resolveBundledModPool } from "../data/pools.js";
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

describe("real 1.0 mod wordings and flavour prose", () => {
  it.each(REAL_MODS)("recognises %s as a known mod wording, not flavour prose", (line) => {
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
