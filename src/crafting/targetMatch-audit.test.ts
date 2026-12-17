import { describe, expect, it } from "vitest";
import { resolveBundledModPool } from "../data/pools.js";
import { adviseMidCraft } from "./midcraft.js";
import { computeCraftOdds } from "./odds.js";
import { matchesTargetMod, normalizeTargetQuery } from "./targetMatch.js";

describe("12-item Craft Audit targetMatch.ts fixes", () => {
  it("P0 #3 (Ornate Knife): does not expand preposition 'as' to 'attack speed' in Leech / Extra / Recoup mods while keeping 'as'/'ias' shorthand", () => {
    const daggerPool = resolveBundledModPool("Ornate Knife")!;
    expect(daggerPool.itemClass).toBe("Daggers");

    // Exact PoE2 mod text & concrete rolled line from Ornate Knife
    const lifeLeechTemplate = computeCraftOdds({
      pool: daggerPool,
      ilvl: 81,
      target: "Leeches #% of Physical Damage as Life",
      lever: "exalt",
    });
    expect(lifeLeechTemplate.targetWeight).toBe(4000);
    expect(lifeLeechTemplate.matchedTiers.map((t) => t.id)).toEqual([
      "LifeLeechLocal5",
      "LifeLeechLocal4",
      "LifeLeechLocal3",
      "LifeLeechLocal2",
    ]);

    const lifeLeechRolled = computeCraftOdds({
      pool: daggerPool,
      ilvl: 81,
      target: "Leeches 9.26% of Physical Damage as Life",
      lever: "exalt",
    });
    expect(lifeLeechRolled.targetWeight).toBe(1000);
    expect(lifeLeechRolled.matchedTiers.map((t) => t.id)).toEqual(["LifeLeechLocal5"]);

    const manaLeechTemplate = computeCraftOdds({
      pool: daggerPool,
      ilvl: 81,
      target: "Leeches #% of Physical Damage as Mana",
      lever: "exalt",
    });
    expect(manaLeechTemplate.targetWeight).toBe(4000);
    expect(manaLeechTemplate.matchedTiers.every((t) => /^ManaLeechLocal/.test(t.id))).toBe(true);

    // Shorthand still works
    const lifeLeechShort = computeCraftOdds({
      pool: daggerPool,
      ilvl: 81,
      target: "Life Leech",
      lever: "exalt",
    });
    expect(lifeLeechShort.targetWeight).toBe(4000);

    const asShort = computeCraftOdds({
      pool: daggerPool,
      ilvl: 81,
      target: "T1 as",
      lever: "exalt",
    });
    expect(asShort.matchedTiers.map((t) => t.id)).toEqual(["LocalIncreasedAttackSpeed8"]);

    const iasShort = computeCraftOdds({
      pool: daggerPool,
      ilvl: 81,
      target: "T1 ias",
      lever: "exalt",
    });
    expect(iasShort.matchedTiers.map((t) => t.id)).toEqual(["LocalIncreasedAttackSpeed8"]);

    // Gain #% of Damage as Extra Fire Damage / Damage taken Recouped as Mana must not expand "as"
    expect(normalizeTargetQuery("Gain #% of Damage as Extra Fire Damage").query).not.toContain("attack speed");
    expect(normalizeTargetQuery("#% of Damage taken Recouped as Mana").query).not.toContain("attack speed");
    expect(normalizeTargetQuery("Leeches #% of Physical Damage as Energy Shield").query).not.toContain("attack speed");

    // adviseMidCraft on Oblivion Razor recognizes existing T1 Life Leech as keeper instead of 0% restart
    const ornateKnifeRaw = `Item Class: Daggers
Rarity: Rare
Oblivion Razor
Ornate Knife
--------
Item Level: 81
--------
Leeches 9.26% of Physical Damage as Life
140% increased Physical Damage
Adds 25 to 50 Physical Damage
+35% to Critical Damage Bonus
`;
    const advice = adviseMidCraft({
      item_text: ornateKnifeRaw,
      pool: daggerPool,
      targets: ["Leeches #% of Physical Damage as Life", "#% increased Physical Damage"],
    });
    expect(advice.matched_targets).toContain("Leeches #% of Physical Damage as Life");
    expect(advice.missing_targets).not.toContain("Leeches #% of Physical Damage as Life");
  });

  it("P0 #4 (Frigid Wand): prevents tier.name + tags bleed so '#% increased Elemental Damage' never false-matches suffix 'Freeze Buildup'", () => {
    const wandColdPool = resolveBundledModPool("Frigid Wand")!;
    expect(wandColdPool.itemClass).toBe("Wands (Cold)");

    // Desecrated-only prefix must return 0% for standard Exalted Orb (must NOT match FreezeDamageIncrease1..5 suffix!)
    const exaltEleDmg = computeCraftOdds({
      pool: wandColdPool,
      ilvl: 81,
      target: "#% increased Elemental Damage",
      lever: "exalt",
    });
    expect(exaltEleDmg.hitProbability).toBe(0);
    expect(exaltEleDmg.matchedTiers).toEqual([]);

    const rolledEleDmg = computeCraftOdds({
      pool: wandColdPool,
      ilvl: 81,
      target: "85% increased Elemental Damage",
      lever: "exalt",
    });
    expect(rolledEleDmg.hitProbability).toBe(0);
    expect(rolledEleDmg.matchedTiers).toEqual([]);

    // With lever="desecrate", matches ONLY AbyssModWandAmanamuPrefixIncreasedElementalDamage (not Freeze Buildup or Hindered suffix!)
    const desecrateEleDmg = computeCraftOdds({
      pool: wandColdPool,
      ilvl: 81,
      target: "#% increased Elemental Damage",
      lever: "desecrate",
    });
    expect(desecrateEleDmg.matchedTiers.map((t) => t.id)).toEqual([
      "AbyssModWandAmanamuPrefixIncreasedElementalDamage",
    ]);
    expect(desecrateEleDmg.matchedTiers.every((t) => t.side === "prefix")).toBe(true);

    // Direct Freeze Buildup query still matches FreezeDamageIncrease1..5 cleanly
    const freezeBuildup = computeCraftOdds({
      pool: wandColdPool,
      ilvl: 81,
      target: "#% increased Freeze Buildup",
      lever: "exalt",
    });
    expect(freezeBuildup.targetWeight).toBe(4000);
    expect(freezeBuildup.matchedTiers.every((t) => t.side === "suffix")).toBe(true);
  });

  it("P0/P1 #6 & #9 (Guardian Greathelm & Ornate Greaves): disambiguates flat '+# to Armour' vs '#% increased Armour' vs hybrids vs suffix 'Armour also applies to Elemental'", () => {
    const helmPool = resolveBundledModPool("Guardian Greathelm")!;
    expect(helmPool.itemClass).toBe("Helmets (STR)");

    const flatArmour = computeCraftOdds({
      pool: helmPool,
      ilvl: 82,
      target: "+# to Armour",
      lever: "exalt",
    });
    expect(flatArmour.targetWeight).toBe(8000);
    expect(flatArmour.totalPoolWeight).toBe(126200);
    expect(flatArmour.hitProbability).toBeCloseTo(8000 / 126200, 6);
    expect(flatArmour.matchedTiers.every((t) => /^LocalIncreasedPhysicalDamageReductionRating\d+_*/.test(t.id))).toBe(true);

    const pctArmour = computeCraftOdds({
      pool: helmPool,
      ilvl: 82,
      target: "#% increased Armour",
      lever: "exalt",
    });
    // Exact CoE parity: 7k pure + 6k Armour/Life + 6k Armour/Mana = 19,000 (excludes 8k flat Armour & 5k Elemental suffix)
    expect(pctArmour.targetWeight).toBe(19000);
    expect(pctArmour.hitProbability).toBeCloseTo(19000 / 126200, 6);
    expect(pctArmour.matchedTiers.every((t) => t.side === "prefix")).toBe(true);
    expect(pctArmour.matchedTiers.some((t) => /^LocalIncreasedPhysicalDamageReductionRating\d+$/.test(t.id))).toBe(false);
    expect(pctArmour.matchedTiers.some((t) => /^ArmourAppliesToElementalDamage/.test(t.id))).toBe(false);

    const eleArmour = computeCraftOdds({
      pool: helmPool,
      ilvl: 82,
      target: "+#% of Armour also applies to Elemental Damage",
      lever: "exalt",
    });
    expect(eleArmour.targetWeight).toBe(5000);
    expect(eleArmour.matchedTiers.every((t) => t.side === "suffix")).toBe(true);

    // Ornate Greaves (Boots STR)
    const bootsPool = resolveBundledModPool("Ornate Greaves")!;
    expect(bootsPool.itemClass).toBe("Boots (STR)");
    const bootsFlatArmour = computeCraftOdds({
      pool: bootsPool,
      ilvl: 83,
      target: "+# to Armour",
      lever: "exalt",
    });
    expect(bootsFlatArmour.targetWeight).toBe(7000);
    expect(bootsFlatArmour.totalPoolWeight).toBe(113550);
    expect(bootsFlatArmour.hitProbability).toBeCloseTo(7000 / 113550, 6);

    // Hybrid Body Armour (STR/INT) and Amulet Global Defences must not collide with pure Armour
    const strIntBody = resolveBundledModPool("Body Armours (STR/INT)")!;
    const strIntPctArmour = computeCraftOdds({
      pool: strIntBody,
      ilvl: 82,
      target: "#% increased Armour",
      lever: "exalt",
    });
    expect(
      strIntPctArmour.matchedTiers.some((t) => /Armour and Energy Shield/i.test(t.text)),
    ).toBe(false);

    const amuPool = resolveBundledModPool("Solar Amulet")!;
    const amuFlatArmour = computeCraftOdds({
      pool: amuPool,
      ilvl: 83,
      target: "+# to Armour",
      lever: "desecrate",
    });
    expect(amuFlatArmour.matchedTiers).toEqual([]);
  });

  it("P0/P1 #7 (Feathered Raiment): disambiguates '+# to maximum Energy Shield' vs '#% increased Energy Shield' vs Recharge Rate", () => {
    const bodyIntPool = resolveBundledModPool("Feathered Raiment")!;
    expect(bodyIntPool.itemClass).toBe("Body Armours (INT)");

    const flatEs = computeCraftOdds({
      pool: bodyIntPool,
      ilvl: 82,
      target: "+# to maximum Energy Shield",
      lever: "exalt",
    });
    // 11k pure flat ES + 6k %ES/flat ES (both literally roll "+# to maximum Energy Shield"); excludes 8k %ES, 6k ES/Life, 3k Recharge Rate
    expect(flatEs.targetWeight).toBe(17000);
    expect(flatEs.matchedTiers.some((t) => /^LocalIncreasedEnergyShieldPercent/.test(t.id))).toBe(false);
    expect(flatEs.matchedTiers.some((t) => /^LocalIncreasedEnergyShieldAndLife/.test(t.id))).toBe(false);
    expect(flatEs.matchedTiers.some((t) => /^EnergyShieldRechargeRate/.test(t.id))).toBe(false);

    const pctEs = computeCraftOdds({
      pool: bodyIntPool,
      ilvl: 82,
      target: "#% increased Energy Shield",
      lever: "exalt",
    });
    // Exact CoE parity: 8k pure + 6k ES/Life + 6k ES/%ES = 20,000 (excludes 11k flat ES & 3k suffix Recharge Rate!)
    expect(pctEs.targetWeight).toBe(20000);
    expect(pctEs.hitProbability).toBeCloseTo(20000 / 121500, 6);
    expect(pctEs.matchedTiers.every((t) => t.side === "prefix")).toBe(true);
    expect(pctEs.matchedTiers.some((t) => /^LocalIncreasedEnergyShield\d+$/.test(t.id))).toBe(false);
    expect(pctEs.matchedTiers.some((t) => /^EnergyShieldRechargeRate/.test(t.id))).toBe(false);

    // Dextral Exaltation (suffix-only) for "#% increased Energy Shield" must be 0% (no suffix Recharge Rate leak)
    const dexPctEs = computeCraftOdds({
      pool: bodyIntPool,
      ilvl: 82,
      target: "#% increased Energy Shield",
      lever: "exalt",
      omen: "Omen of Dextral Exaltation",
    });
    expect(dexPctEs.hitProbability).toBe(0);
    expect(dexPctEs.matchedTiers).toEqual([]);

    // Direct Recharge Rate query still works
    const rechargeEs = computeCraftOdds({
      pool: bodyIntPool,
      ilvl: 82,
      target: "#% increased Energy Shield Recharge Rate",
      lever: "exalt",
    });
    expect(rechargeEs.targetWeight).toBe(3000);
    expect(rechargeEs.matchedTiers.every((t) => t.side === "suffix")).toBe(true);
  });

  it("P0/P1 #11 (Solar Amulet): disambiguates Spell Skills vs Minion Skills, flat vs % ES, and flat vs % Mana", () => {
    const amuPool = resolveBundledModPool("Solar Amulet")!;
    expect(amuPool.itemClass).toBe("Amulets");

    // +3 / +# Spell Skills must NOT match GlobalMinionSpellSkillGemLevel*
    const spellAll = computeCraftOdds({
      pool: amuPool,
      ilvl: 83,
      target: "+# to Level of all Spell Skills",
      lever: "exalt",
    });
    expect(spellAll.targetWeight).toBe(850);
    expect(spellAll.matchedTiers.every((t) => /^GlobalSpellGemsLevel/.test(t.id))).toBe(true);
    expect(spellAll.matchedTiers.some((t) => /Minion/i.test(t.id))).toBe(false);

    const spellPlus3 = computeCraftOdds({
      pool: amuPool,
      ilvl: 83,
      target: "+3 to Level of all Spell Skills",
      lever: "Perfect Exalted Orb",
      omen: "Omen of Dextral Exaltation",
    });
    expect(spellPlus3.targetWeight).toBe(100);
    expect(spellPlus3.matchedTiers.map((t) => t.id)).toEqual(["GlobalSpellGemsLevel3"]);
    expect(spellPlus3.hitProbability).toBeCloseTo(100 / 37000, 5);

    // Minion Skills still works cleanly when requested
    const minionPlus3 = computeCraftOdds({
      pool: amuPool,
      ilvl: 83,
      target: "+3 to Level of all Minion Skills",
      lever: "exalt",
    });
    expect(minionPlus3.matchedTiers.map((t) => t.id)).toEqual(["GlobalMinionSpellSkillGemLevel3"]);

    // Flat vs % ES on Amulets (10,000 flat vs 7,000 %)
    const flatEs = computeCraftOdds({
      pool: amuPool,
      ilvl: 83,
      target: "+# to maximum Energy Shield",
      lever: "exalt",
    });
    expect(flatEs.targetWeight).toBe(10000);
    expect(flatEs.hitProbability).toBeCloseTo(10000 / 174500, 6);

    const pctEs = computeCraftOdds({
      pool: amuPool,
      ilvl: 83,
      target: "#% increased maximum Energy Shield",
      lever: "exalt",
    });
    expect(pctEs.targetWeight).toBe(7000);
    expect(pctEs.hitProbability).toBeCloseTo(7000 / 174500, 6);

    // Flat vs % Mana on Amulets (13,000 flat vs 900 %)
    const flatMana = computeCraftOdds({
      pool: amuPool,
      ilvl: 83,
      target: "+# to maximum Mana",
      lever: "exalt",
    });
    expect(flatMana.targetWeight).toBe(13000);
    expect(flatMana.hitProbability).toBeCloseTo(13000 / 174500, 6);

    const pctMana = computeCraftOdds({
      pool: amuPool,
      ilvl: 83,
      target: "#% increased maximum Mana",
      lever: "exalt",
    });
    expect(pctMana.targetWeight).toBe(900);
    expect(pctMana.hitProbability).toBeCloseTo(900 / 174500, 6);
  });

  it("Item #1 (Obliterator Bow): verifies Projectile Skills matches exact group 753 tiers (750/500/250/100 in mod-pools)", () => {
    const bowPool = resolveBundledModPool("Obliterator Bow")!;
    const projAll = computeCraftOdds({
      pool: bowPool,
      ilvl: 81,
      target: "+# to Level of all Projectile Skills",
      lever: "exalt",
    });
    expect(projAll.matchedTiers.map((t) => `${t.id}:${t.weight}`)).toEqual([
      "GlobalProjectileSkillGemLevelWeapon5:100",
      "GlobalProjectileSkillGemLevelWeapon4:250",
      "GlobalProjectileSkillGemLevelWeapon3:500",
      "GlobalProjectileSkillGemLevelWeapon2:750",
    ]);
    const projT1 = computeCraftOdds({
      pool: bowPool,
      ilvl: 81,
      target: "+4 to Level of all Projectile Skills",
      lever: "exalt",
    });
    expect(projT1.matchedTiers.map((t) => t.id)).toEqual(["GlobalProjectileSkillGemLevelWeapon5"]);
    expect(projT1.targetWeight).toBe(100);
  });

  it("preserves natural player shorthand without breaking synthetic or bundled pools", () => {
    const ringPool = resolveBundledModPool("Rings")!;
    expect(computeCraftOdds({ pool: ringPool, ilvl: 82, target: "maximum Life", lever: "exalt" }).targetWeight).toBe(8000);
    expect(computeCraftOdds({ pool: ringPool, ilvl: 82, target: "Fire Resistance", lever: "exalt" }).targetWeight).toBe(8000);

    const amuPool = resolveBundledModPool("Amulets")!;
    const spellShort = computeCraftOdds({ pool: amuPool, ilvl: 83, target: "Spell Skills", lever: "exalt" });
    expect(spellShort.matchedTiers.map((t) => t.id)).toEqual([
      "GlobalSpellGemsLevel3",
      "GlobalSpellGemsLevel2",
      "GlobalSpellGemsLevel1",
    ]);

    const bootsPool = resolveBundledModPool("Boots (STR)")!;
    expect(computeCraftOdds({ pool: bootsPool, ilvl: 83, target: "T1 ms", lever: "exalt" }).matchedTiers).toHaveLength(1);

    // Synthetic tier without ranges still matches via tier.text fallback
    const synthTier = {
      id: "life_t1",
      group: "life",
      name: "Virile",
      text: "+# to maximum Life",
      side: "prefix" as const,
      ilvl: 68,
      weight: 250,
      tier: 1,
    };
    expect(matchesTargetMod(synthTier, "maximum Life")).toBe(true);
    expect(matchesTargetMod(synthTier, "+# to maximum Life")).toBe(true);
    expect(matchesTargetMod(synthTier, "#% increased maximum Life")).toBe(false);
  });

  it("P1 #18 (Slipstrike Vest): prevents Evasion mitigation/deflection suffixes from matching flat or % Evasion Rating", () => {
    const evaEleDrTier = {
      id: "unpooled_eva_ele_dr",
      group: "unpooled_eva_ele_dr",
      name: "Evasion Ele DR",
      text: "13% of Evasion Rating also grants Elemental Damage reduction",
      side: "suffix" as const,
      ilvl: 1,
      weight: 1,
      tier: 1,
    };
    const evaEleDrTemplateTier = {
      ...evaEleDrTier,
      id: "unpooled_eva_ele_dr_tmpl",
      text: "#% of Evasion Rating also grants Elemental Damage reduction",
    };
    const deflectionTier = {
      id: "DeflectionPerEvasion1",
      group: "DeflectionPerEvasion",
      name: "Deflection",
      text: "Gain Deflection Rating equal to #% of Evasion Rating",
      side: "suffix" as const,
      ilvl: 65,
      weight: 1000,
      tier: 1,
    };

    for (const tier of [evaEleDrTier, evaEleDrTemplateTier, deflectionTier]) {
      expect(matchesTargetMod(tier, "+# to Evasion Rating")).toBe(false);
      expect(matchesTargetMod(tier, "#% increased Evasion Rating")).toBe(false);
      expect(matchesTargetMod(tier, "flat evasion")).toBe(false);
      expect(matchesTargetMod(tier, "% evasion")).toBe(false);
      expect(matchesTargetMod(tier, "Evasion Rating")).toBe(false);
    }

    expect(matchesTargetMod(evaEleDrTier, "#% of Evasion Rating also grants Elemental Damage reduction", { ignoreMinNumeric: true })).toBe(true);
    expect(matchesTargetMod(evaEleDrTemplateTier, "#% of Evasion Rating also grants Elemental Damage reduction")).toBe(true);
    expect(matchesTargetMod(deflectionTier, "Gain Deflection Rating equal to #% of Evasion Rating")).toBe(true);
    expect(matchesTargetMod(deflectionTier, "Gain Deflection Rating")).toBe(true);

    const bodyDexPool = resolveBundledModPool("Slipstrike Vest")!;
    expect(bodyDexPool.itemClass).toBe("Body Armours (DEX)");
    const flatEva = computeCraftOdds({ pool: bodyDexPool, ilvl: 82, target: "+# to Evasion Rating", lever: "exalt" });
    expect(flatEva.targetWeight).toBe(17000);
    expect(flatEva.matchedTiers.some((t) => /deflect|grants|applies/i.test(t.text))).toBe(false);

    const pctEva = computeCraftOdds({ pool: bodyDexPool, ilvl: 82, target: "#% increased Evasion Rating", lever: "exalt" });
    expect(pctEva.targetWeight).toBe(20000);
    expect(pctEva.matchedTiers.some((t) => /deflect|grants|applies/i.test(t.text))).toBe(false);
  });
});
