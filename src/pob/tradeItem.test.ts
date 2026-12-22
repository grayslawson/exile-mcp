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
});
