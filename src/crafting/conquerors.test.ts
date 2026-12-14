import { describe, expect, it } from "vitest";
import {
  BLOODVIAL_CATALOG_1_0,
  FORGEMARK_CATALOG_1_0,
  findBloodvialByName,
  findForgemarkByName,
  findMatchingBloodvials,
  findMatchingForgemarks,
} from "../data/conquerors-1.0.js";
import { resolveBundledModPool } from "../data/pools.js";
import { POE2_RUNES_AND_CORES } from "../pob/runes.js";
import { adviseMidCraft } from "./midcraft.js";
import { computeCraftOdds } from "./odds.js";
import { parsePoe2Item } from "./parser.js";
import { solveCraftSspMdp } from "./ssp.js";

describe("Conquerors of Wraeclast (1.0) Forgemarks, Bloodvials, Serle's Triumph & Astrid's Creativity", () => {
  it("contains all 12 Forgemarks and 4 Bloodvials with exact class/ilvl/side metadata", () => {
    expect(FORGEMARK_CATALOG_1_0).toHaveLength(12);
    expect(BLOODVIAL_CATALOG_1_0).toHaveLength(4);

    expect(findForgemarkByName("Crimson Iron")?.tier).toBe("standard");
    expect(findForgemarkByName("Crimson Iron")?.maxIlvl).toBe(64);
    expect(findForgemarkByName("Sanguine Iron")?.minModLevel).toBe(35);
    expect(findForgemarkByName("Sovereign Iron")?.minModLevel).toBe(50);

    expect(findBloodvialByName("Bloodvial of Komaki")?.side).toBe("suffix");
    expect(findBloodvialByName("Bloodvial of Komaki")?.minModLevel).toBe(65);
    expect(findMatchingBloodvials("Bows", 64)).toHaveLength(0);
    expect(findMatchingBloodvials("Bows", 65).map((b) => b.name)).toEqual(["Bloodvial of Komaki"]);
    expect(findMatchingBloodvials("Amulets", 82).map((b) => b.name)).toEqual([
      "Bloodvial of Rithva",
      "Bloodvial of Sevira",
    ]);
    expect(findMatchingForgemarks("Bows", 82).every((f) => f.allowedClasses.includes("Bows"))).toBe(true);
  });

  it("models Astrid's Creativity (non-bound) and Serle's Triumph (socket-bound +1 Suffix allowed)", () => {
    const astrid = POE2_RUNES_AND_CORES.find((r) => r.name === "Astrid's Creativity");
    const serle = POE2_RUNES_AND_CORES.find((r) => r.name === "Serle's Triumph");
    expect(astrid?.socketBound).toBe(false);
    expect(astrid?.limit).toBe(1);
    expect(astrid?.tradeHash).toBe("rune.stat_1963398329");
    expect(serle?.socketBound).toBe(true);
    expect(serle?.limit).toBe(1);
    expect(serle?.tradeHash).toBe("rune.stat_718638445");

    const bowText = `Item Class: Bows
Rarity: Rare
Test Bow
Warmonger Bow
--------
Item Level: 82
--------
+1 Suffix Modifier allowed (rune)
Can have 1 additional Crafted Modifier (rune)
--------
+150% increased Physical Damage
Adds 20 to 40 Physical Damage
+35% to Fire Resistance
+4 to Level of all Projectile Skills
--------
+22% to Lightning Resistance (crafted)`;

    const parsed = parsePoe2Item(bowText);
    expect(parsed.craftedMods).toHaveLength(1);

    const bowPool = resolveBundledModPool("Warmonger Bow")!;
    const advice = adviseMidCraft({ item_text: bowText, pool: bowPool, targets: ["Critical Hit Chance"] });
    // +1 Suffix Modifier allowed raises suffix cap from 3 to 4; 3 suffixes occupied (2 explicit + 1 crafted) => 1 open suffix!
    expect(advice.open_suffixes).toBe(1);
  });

  it("computes Conquerors 1.0 Forgemark/Bloodvial odds and enforces SSP 1-reforge state transitions", () => {
    const bowPool = resolveBundledModPool("Warmonger Bow")!;
    const fmOdds = computeCraftOdds({
      pool: bowPool,
      ilvl: 82,
      target: "Critical Hit Chance",
      lever: "Sovereign Iron Forgemark",
    });
    expect(fmOdds.minModLevel).toBe(50);
    expect(fmOdds.hitProbability).toBeGreaterThan(0);

    const stdWarn = computeCraftOdds({
      pool: bowPool,
      ilvl: 82,
      target: "Critical Hit Chance",
      lever: "Crimson Iron Forgemark",
    });
    expect(stdWarn.warnings?.some((w) => /up to item level 64|ilvl 64/i.test(w))).toBe(true);

    const ssp = solveCraftSspMdp({
      pool: bowPool,
      ilvl: 82,
      targets: ["Critical Hit Chance"],
      prices: {
        exalt: 1,
        greater_exalt: 10,
        perfect_exalt: 45,
        forgemark: 30,
        bloodvial: 35,
      },
      serleTriumph: true,
      includeForgemarks: true,
      astridCreativityEnabled: true,
    });
    expect(ssp!.maxSuffixes).toBe(4);
    expect(ssp!.converged).toBe(true);
    expect(Object.values(ssp!.policy).some((e) => e.state.reforged === 1)).toBe(true);
  });
});
