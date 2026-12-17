import { describe, expect, it } from "vitest";
import {
  BLOODFORGED_KNOWN_MODS,
  BLOODFORGED_POOL_NOTE,
  BLOODFORGED_POOL_SIZE_BY_VIAL,
  BLOODFORGED_TOTAL_POOL_SIZE,
  BLOODVIAL_CATALOG_1_0,
  CONQUERORS_REFORGE_RULES_1_0,
  FORGEMARK_CATALOG_1_0,
  RUNEFORGED_INTERACTION_1_0,
  findBloodvialByName,
  findForgemarkByName,
  findMatchingBloodvials,
  findMatchingForgemarks,
} from "../data/conquerors-1.0.js";
import { POE2_MECHANICS_1_0 } from "../data/mechanics-1.0.js";
import { resolveBundledModPool } from "../data/pools.js";
import { checkPoe2Copy } from "../knowledge/glossary.js";
import { POE2_RUNES_AND_CORES } from "../pob/runes.js";
import { adviseMidCraft } from "./midcraft.js";
import { computeCraftOdds } from "./odds.js";
import { parsePoe2Item } from "./parser.js";
import { solveCraftSspMdp } from "./ssp.js";

describe("Conquerors of Wraeclast (1.0) Forgemarks, Bloodvials, Serle's Triumph & Astrid's Creativity", () => {
  it("contains all 13 Forgemarks (including Raw Bloodstone for Jewels) and 4 Bloodvials with exact class/ilvl/side metadata", () => {
    expect(FORGEMARK_CATALOG_1_0).toHaveLength(13);
    expect(BLOODVIAL_CATALOG_1_0).toHaveLength(4);

    expect(findForgemarkByName("Crimson Iron")?.tier).toBe("standard");
    expect(findForgemarkByName("Crimson Iron")?.maxIlvl).toBe(64);
    expect(findForgemarkByName("Sanguine Iron")?.minModLevel).toBe(35);
    expect(findForgemarkByName("Sovereign Iron")?.minModLevel).toBe(50);

    const rawBloodstone = findForgemarkByName("Raw Bloodstone");
    expect(rawBloodstone).not.toBeNull();
    expect(rawBloodstone?.allowedClasses).toEqual(
      expect.arrayContaining(["Jewels", "Ruby", "Emerald", "Sapphire", "Diamond"]),
    );
    expect(findMatchingForgemarks("Ruby", 82).map((f) => f.name)).toContain("Raw Bloodstone");

    expect(findBloodvialByName("Bloodvial of Komaki")?.side).toBe("suffix");
    expect(findBloodvialByName("Bloodvial of Komaki")?.minModLevel).toBe(65);
    const eldra = findBloodvialByName("Bloodvial of Eldra");
    expect(eldra?.allowedClasses).not.toContain("Belts");
    expect(eldra?.allowedClasses).toEqual(expect.arrayContaining(["Helmets", "Body Armours", "Gloves", "Boots"]));
    expect(findMatchingBloodvials("Bows", 64)).toHaveLength(0);
    expect(findMatchingBloodvials("Bows", 65).map((b) => b.name)).toEqual(["Bloodvial of Komaki"]);
    expect(findMatchingBloodvials("Belts", 82).map((b) => b.name)).toEqual(["Bloodvial of Sevira"]);
    expect(findMatchingBloodvials("Amulets", 82).map((b) => b.name)).toEqual([
      "Bloodvial of Rithva",
      "Bloodvial of Sevira",
    ]);
    expect(findMatchingForgemarks("Bows", 82).every((f) => f.allowedClasses.includes("Bows"))).toBe(true);
  });

  it("models Astrid's Creativity (socket-bound +1 Crafted Mod) and Serle's Triumph (socket-bound +1 Suffix allowed)", () => {
    const astrid = POE2_RUNES_AND_CORES.find((r) => r.name === "Astrid's Creativity");
    const serle = POE2_RUNES_AND_CORES.find((r) => r.name === "Serle's Triumph");
    expect(astrid?.socketBound).toBe(true);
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

  it("models PoE 2 1.0.0c Sanguar Resin/Thread/Oil as +1 tier Upgrading Forgemarks (no fracture, no Rare upgrade) and exports stacking/Bloodforged/Runeforged metadata", () => {
    for (const name of ["Sanguar Resin", "Sanguar Thread", "Sanguar Oil"]) {
      const fm = findForgemarkByName(name);
      expect(fm).not.toBeNull();
      expect(fm!.tier).toBe("upgrading");
      expect(fm!.maxIlvl).toBe(35);
      expect(fm!.upgradesToRare).toBe(false);
      expect(fm!.reforgesRare).toBe(false);
      expect(fm!.fracturesReplacedMods).toBe(false);
      expect(fm!.upgradesExistingModTierBy).toBe(1);
      expect(fm!.maxReforgesPerItem).toBe(1);
      expect(fm!.effect).toMatch(/\+1 tier/i);
    }

    expect(CONQUERORS_REFORGE_RULES_1_0.maxReforgesPerItem).toBe(1);
    expect(CONQUERORS_REFORGE_RULES_1_0.canStackMarksBeforeReforge).toBe(true);
    expect(CONQUERORS_REFORGE_RULES_1_0.maxBloodvialsPerItem).toBe(1);

    expect(BLOODFORGED_POOL_NOTE).toMatch(/exclusive.*Bloodforged/i);
    expect(BLOODFORGED_TOTAL_POOL_SIZE).toBe(70);
    expect(
      BLOODFORGED_POOL_SIZE_BY_VIAL.komaki +
        BLOODFORGED_POOL_SIZE_BY_VIAL.eldra +
        BLOODFORGED_POOL_SIZE_BY_VIAL.rithva +
        BLOODFORGED_POOL_SIZE_BY_VIAL.sevira,
    ).toBe(70);
    expect(BLOODFORGED_KNOWN_MODS).toEqual(
      expect.arrayContaining([
        "Grants Skill: Spellslinger",
        "Grants Skill: Purity of Ice",
        "+1 Charm Slot",
        "Opening Blows Leech 30% of Physical Damage as Life",
        "Always Poison on Hit",
      ]),
    );
    expect(checkPoe2Copy(BLOODFORGED_POOL_NOTE)).toEqual({ ok: true, issues: [] });

    expect(RUNEFORGED_INTERACTION_1_0.addsRunicWardAboveIlvl).toBe(55);
    expect(RUNEFORGED_INTERACTION_1_0.canStripFracturedStatus).toBe(true);
    expect(RUNEFORGED_INTERACTION_1_0.canStripBloodforgedGrantedSkills).toBe(true);
    expect(RUNEFORGED_INTERACTION_1_0.basePrefixPattern.test("Runeforged Grim Gloves")).toBe(true);
  });

  it("documents Astrid's Creativity as Socket-bound and Omen of Putrefaction as Corrupting in mechanics-1.0", () => {
    const conquerors = POE2_MECHANICS_1_0.find((e) => e.id === "conquerors-1-0-factions-commanders-treasury");
    expect(conquerors).toBeDefined();
    const conquerorsText = [conquerors!.summary, ...conquerors!.rules, ...conquerors!.poe1Traps].join("\n");
    expect(conquerorsText).toMatch(/Astrid's Creativity \(Socket-bound, Limited to: 1/i);
    expect(conquerorsText).toMatch(/raises the Crafted Modifier cap from 1 to 2/i);
    expect(conquerorsText).toMatch(/cannot be overwritten while 2 crafted modifiers exist/i);
    expect(conquerorsText).not.toMatch(/Astrid's Creativity \(not socket-bound/i);
    expect(checkPoe2Copy(conquerorsText)).toEqual({ ok: true, issues: [] });

    const putrefaction = POE2_MECHANICS_1_0.find((e) => e.id === "putrefaction-and-ilvl-breakpoints");
    expect(putrefaction).toBeDefined();
    const putrefactionText = [putrefaction!.summary, ...putrefaction!.rules, ...putrefaction!.poe1Traps].join("\n");
    expect(putrefactionText).toMatch(/6 unrevealed Desecrated modifiers/i);
    expect(putrefactionText).toMatch(/Corrupts the item/i);
    expect(putrefactionText).toMatch(/Quality and Sockets BEFORE/i);
    expect(checkPoe2Copy(putrefactionText)).toEqual({ ok: true, issues: [] });
  });
});
