import { describe, expect, it } from "vitest";
import { tradeItemText } from "./tradeItem.js";

describe("tradeItemText with a flattened poe2_trade_search listing", () => {
  it("keeps quality, sockets, implicits and level requirement", () => {
    const text = tradeItemText({
      name: "Dread Bite", baseType: "Greatsword", rarity: "rare", quality: 24, sockets: 2, levelReq: 73,
      implicits: ["25% increased Melee Strike Range"], explicitMods: ["164% increased Physical Damage"], socketedRunes: ["Perfect Iron Rune"],
    });
    for (const line of ["Quality: 24", "Sockets: S S", "Rune: Perfect Iron Rune", "LevelReq: 73", "Implicits: 1", "25% increased Melee Strike Range"]) {
      expect(text.split("\n")).toContain(line);
    }
  });

  it("formats weapon rune implicits without {enchant}{rune} so PoB2 LuaJIT does not drop local phys scaling", () => {
    const text = tradeItemText({
      name: "Corpse Razor",
      baseType: "Akoyan Spear",
      rarity: "rare",
      quality: 20,
      sockets: 2,
      levelReq: 78,
      socketedRunes: ["Perfect Iron Rune"],
      runeMods: ["40% increased Physical Damage"],
      explicitMods: ["150% increased Physical Damage", "Adds 20 to 40 Physical Damage"],
    });
    const lines = text.split("\n");
    expect(lines).toContain("Rune: Perfect Iron Rune");
    expect(lines).toContain("Implicits: 1");
    expect(lines).toContain("40% increased Physical Damage");
    expect(text).not.toContain("{enchant}{rune}");
  });

  it("handles lockedSockets and normalizes Astrid's Creativity rune annotations", () => {
    const text = tradeItemText({
      name: "Soul Reaver",
      baseType: "Akoyan Spear",
      rarity: "rare",
      sockets: 1,
      lockedSockets: 2,
      socketedRunes: ["Perfect Iron Rune"],
      lockedRuneNames: ["Astrid's Creativity (2 crafted mods)"],
      runeMods: ["20% increased Physical Damage", "Can have 1 additional Crafted Modifier"],
      explicitMods: ["120% increased Physical Damage"],
    });
    const lines = text.split("\n");
    expect(lines).toContain("Sockets: S S");
    expect(lines).toContain("Rune: Perfect Iron Rune");
    expect(lines).toContain("Rune: Astrid's Creativity");
    expect(text).not.toContain("(2 crafted mods)");
    // Both sockets are covered by Rune: headers -> keep {enchant}{rune} so PoB2 UpdateRunes() does not double-count
    expect(lines).toContain("{enchant}{rune}20% increased Physical Damage");
    expect(lines).toContain("{enchant}{rune}Can have 1 additional Crafted Modifier");
  });

  it("keeps {enchant}{rune} on weapons when all sockets are covered by Rune headers to prevent PoB2 double-counting", () => {
    const text = tradeItemText({
      name: "Corpse Razor",
      baseType: "Greatsword",
      rarity: "rare",
      quality: 27,
      sockets: 2,
      socketedRunes: ["Perfect Iron Rune", "Perfect Iron Rune"],
      runeMods: ["40% increased Physical Damage"],
      explicitMods: ["70% increased Physical Damage", "81% increased Physical Damage"],
    });
    const lines = text.split("\n");
    expect(lines).toContain("Sockets: S S");
    expect(lines.filter((l) => l === "Rune: Perfect Iron Rune")).toHaveLength(2);
    expect(lines).toContain("{enchant}{rune}40% increased Physical Damage");
  });

  it("keeps {enchant}{rune} prefix on non-weapon armour rune mods", () => {
    const text = tradeItemText({
      typeLine: "Sturdy Hood",
      rarity: "Magic",
      enchantMods: ["+10 to Dexterity"],
      runeMods: ["+12% to Fire Resistance"],
      explicitMods: ["+30 to maximum Life"],
    });
    const lines = text.split("\n");
    expect(lines).toContain("{enchant}+10 to Dexterity");
    expect(lines).toContain("{enchant}{rune}+12% to Fire Resistance");
  });
});
