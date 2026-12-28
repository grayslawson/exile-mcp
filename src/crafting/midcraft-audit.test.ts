import { describe, expect, it } from "vitest";
import { resolveBundledModPool } from "../data/pools.js";
import { checkPoe2Copy } from "../knowledge/glossary.js";
import type { ModPoolSpec } from "../types.js";
import { adviseMidCraft } from "./midcraft.js";
import { computeCraftOdds } from "./odds.js";
import { validateCraftPriceOverrides } from "./ssp.js";
import { parsePoe2Item } from "./parser.js";

describe("PoE2 1.0 Audit Fixes — midcraft.ts & parser.ts", () => {
  it("Item #1 (Obliterator Bow): merges 2-line hybrid % Phys + Accuracy into 1 prefix (ilvl 70) and picks Surpassing (ilvl 66) as whittling_target", () => {
    const raw = `Item Class: Bows
Rarity: Rare
Hate Mark
Obliterator Bow
--------
Item Level: 81
--------
Bow Attacks fire an additional Arrow (rune)
Bow Attacks have +50% Surpassing chance to fire an additional Projectile (rune)
Bonded: 50% increased Projectile Speed (rune)
Bow Rain Skills fire 50% increased number of Projectiles (implicit)
--------
+4 to Level of all Projectile Skills (fractured)
74% increased Physical Damage
Adds 7 to 210 Lightning Damage
+165 to Accuracy Rating
Bow Attacks have +142% Surpassing chance to fire an additional Projectile
Adds 58 to 89 Cold Damage (desecrated)`;

    const parsed = parsePoe2Item(raw);
    expect(parsed.itemClass).toBe("Bows");
    expect(parsed.baseType).toBe("Obliterator Bow");
    expect(parsed.ilvl).toBe(81);
    expect(parsed.fracturedMods).toEqual(["+4 to Level of all Projectile Skills"]);
    expect(parsed.desecrated).toEqual(["Adds 58 to 89 Cold Damage"]);
    expect(parsed.runes).toEqual([
      "Bow Attacks fire an additional Arrow",
      "Bow Attacks have +50% Surpassing chance to fire an additional Projectile",
      "Bonded: 50% increased Projectile Speed",
    ]);

    const pool = resolveBundledModPool(parsed.baseType)!;
    const advice = adviseMidCraft({
      item_text: raw,
      pool,
      targets: [
        "+4 to Level of all Projectile Skills",
        "Bow Attacks have #% Surpassing chance to fire an additional Projectile",
        "Adds # to # Lightning Damage",
        "Adds # to # Cold Damage",
        "#% increased Physical Damage",
      ],
    });

    expect(advice.open_prefixes).toBe(0);
    expect(advice.open_suffixes).toBe(1);
    expect(advice.classified_mods).toHaveLength(5);
    expect(advice.classified_mods.filter((m) => m.side === "prefix")).toHaveLength(3);
    expect(advice.classified_mods.filter((m) => m.side === "suffix")).toHaveLength(2);

    const hybrid = advice.classified_mods.find((m) => m.line.includes("74% increased Physical Damage") && m.line.includes("+165 to Accuracy Rating"));
    expect(hybrid).toMatchObject({
      side: "prefix",
      tier: 2,
      ilvl: 70,
      is_keeper: true,
      fractured: false,
      desecrated: false,
    });
    expect(advice.whittling_target).toEqual({
      line: "Bow Attacks have +142% Surpassing chance to fire an additional Projectile",
      ilvl: 66,
      side: "suffix",
      is_keeper: true,
    });
  });

  it("Item #2 (Holy Longsword): merges hybrid % Phys + Accuracy (ilvl 70) separately from desecrated 103% Phys (ilvl 33)", () => {
    const raw = `Item Class: Two Hand Swords
Rarity: Rare
Phoenix Skewer
Holy Longsword
--------
Item Level: 82
--------
Leeches 8% of Physical Damage as Life (rune)
+1 to Level of all Strike Skill Gems (rune)
Bonded: 5% increased maximum Life (rune)
Purifies on Killing Blow (implicit)
--------
Adds 51 to 82 Physical Damage (fractured)
74% increased Physical Damage
+161 to Accuracy Rating
+30 to Strength
Gain 55 Life per enemy killed
103% increased Physical Damage (desecrated)`;

    const pool = resolveBundledModPool("Holy Longsword")!;
    const advice = adviseMidCraft({
      item_text: raw,
      pool,
      targets: [
        "Adds # to # Physical Damage",
        "#% increased Physical Damage",
        "+# to Accuracy Rating",
        "+# to Strength",
      ],
    });

    expect(advice.open_prefixes).toBe(0);
    expect(advice.open_suffixes).toBe(1);
    expect(advice.classified_mods).toHaveLength(5);
    expect(advice.classified_mods.filter((m) => m.side === "prefix")).toHaveLength(3);
    expect(advice.classified_mods.filter((m) => m.side === "suffix")).toHaveLength(2);

    const hybrid = advice.classified_mods.find((m) => m.line.includes("74% increased Physical Damage") && m.line.includes("+161 to Accuracy Rating"));
    expect(hybrid).toMatchObject({ side: "prefix", tier: 2, ilvl: 70, is_keeper: true });

    const desecratedPhys = advice.classified_mods.find((m) => m.line === "103% increased Physical Damage");
    expect(desecratedPhys).toMatchObject({ side: "prefix", tier: 5, ilvl: 33, is_keeper: true, desecrated: true });

    expect(advice.whittling_target).toEqual({
      line: "103% increased Physical Damage",
      ilvl: 33,
      side: "prefix",
      is_keeper: true,
    });
  });

  it("merges hybrid Phys%/Acc cleanly when ONLY hybrid is present (even <40% Phys) AND when standalone % Phys + hybrid are both present (2 prefixes, not 3)", () => {
    const bowPool = resolveBundledModPool("Obliterator Bow")!;

    // Case A: ONLY low-tier hybrid (25% is below standalone T8 40% min!) -> 1 prefix, 2 open prefixes
    const onlyHybridRaw = `Item Class: Bows
Rarity: Rare
Low Hybrid Bow
Obliterator Bow
--------
Item Level: 81
--------
25% increased Physical Damage
+60 to Accuracy Rating`;
    const onlyHybridAdvice = adviseMidCraft({
      item_text: onlyHybridRaw,
      pool: bowPool,
      targets: ["#% increased Physical Damage", "Adds # to # Physical Damage"],
    });
    expect(onlyHybridAdvice.open_prefixes).toBe(2);
    expect(onlyHybridAdvice.classified_mods).toHaveLength(1);
    expect(onlyHybridAdvice.classified_mods[0]).toMatchObject({
      side: "prefix",
      tier: 6,
      ilvl: 23,
      is_keeper: true,
    });

    // Case B: Standalone % Phys + hybrid Phys%/Acc -> 2 prefixes (1 open prefix), NOT 3!
    const bothRaw = `Item Class: Bows
Rarity: Rare
Double Phys Bow
Obliterator Bow
--------
Item Level: 82
--------
174% increased Physical Damage
74% increased Physical Damage
+165 to Accuracy Rating`;
    const bothAdvice = adviseMidCraft({
      item_text: bothRaw,
      pool: bowPool,
      targets: ["#% increased Physical Damage", "+# to Accuracy Rating"],
    });
    expect(bothAdvice.open_prefixes).toBe(1);
    expect(bothAdvice.classified_mods).toHaveLength(2);
    expect(bothAdvice.classified_mods.every((m) => m.side === "prefix" && m.is_keeper)).toBe(true);

    // Case C: Explicit Ctrl+Alt+C separate Prefix headers MUST stay 2 separate prefixes
    const separateHeadersRaw = `Item Class: Bows
Rarity: Rare
Split Phys Bow
Obliterator Bow
--------
Item Level: 81
--------
{ Prefix Modifier "Heavy" (Tier: 6) — Damage, Physical }
74(65-84)% increased Physical Damage
{ Prefix Modifier "of the Lynx" (Tier: 6) — Attack, Accuracy }
+165(140-179) to Accuracy Rating`;
    const separateAdvice = adviseMidCraft({
      item_text: separateHeadersRaw,
      pool: bowPool,
      targets: ["#% increased Physical Damage"],
    });
    expect(separateAdvice.open_prefixes).toBe(1);
    expect(separateAdvice.classified_mods).toHaveLength(2);
  });

  it("merges 1.0 hybrid % more Spell Damage + +Mana on Wands and % ES + flat ES on Body Armours without false-merging standalone rolls", () => {
    const wandPool = resolveBundledModPool("Frigid Wand")!;
    const hybridWandRaw = `Item Class: Wands
Rarity: Rare
Spell Mana Wand
Frigid Wand
--------
Item Level: 81
--------
26% more Spell Damage
+43 to maximum Mana`;
    const wandAdvice = adviseMidCraft({
      item_text: hybridWandRaw,
      pool: wandPool,
      targets: ["#% more Spell Damage"],
    });
    expect(wandAdvice.open_prefixes).toBe(2);
    expect(wandAdvice.classified_mods).toHaveLength(1);
    expect(wandAdvice.classified_mods[0]).toMatchObject({ side: "prefix", tier: 1, ilvl: 80, is_keeper: true });

    const standaloneWandRaw = `Item Class: Wands
Rarity: Rare
Standalone Wand
Frigid Wand
--------
Item Level: 81
--------
46% more Spell Damage
+120 to maximum Mana`;
    const standaloneWandAdvice = adviseMidCraft({
      item_text: standaloneWandRaw,
      pool: wandPool,
      targets: ["#% more Spell Damage"],
    });
    expect(standaloneWandAdvice.open_prefixes).toBe(1);
    expect(standaloneWandAdvice.classified_mods).toHaveLength(2);

    const bodyPool = resolveBundledModPool("Feathered Raiment")!;
    const hybridBodyRaw = `Item Class: Body Armours
Rarity: Rare
Hybrid ES Robe
Feathered Raiment
--------
Item Level: 82
--------
39% increased Energy Shield
+28 to maximum Energy Shield`;
    const bodyAdvice = adviseMidCraft({
      item_text: hybridBodyRaw,
      pool: bodyPool,
      targets: ["#% increased Energy Shield"],
    });
    expect(bodyAdvice.open_prefixes).toBe(2);
    expect(bodyAdvice.classified_mods).toHaveLength(1);
    expect(bodyAdvice.classified_mods[0]).toMatchObject({ side: "prefix", tier: 1, ilvl: 78, is_keeper: true });
  });

  it("Item #11 (Solar Amulet): classifies +20% to Maximum Quality as prefix and Grants Skill: Spellslinger as suffix (exact 3P/3S)", () => {
    const raw = `Item Class: Amulets
Rarity: Rare
Loath Idol
Solar Amulet
--------
Item Level: 83
--------
Allocates Arcane Intensity (enchant)
+10 to Spirit (implicit)
--------
Grants Skill: Spellslinger (fractured)
+20% to Maximum Quality (fractured)
+78 to maximum Energy Shield
+160 to maximum Mana
+4 to Level of all Spell Skills
26% increased Cast Speed (desecrated)`;

    const parsed = parsePoe2Item(raw);
    expect(parsed.fracturedMods).toEqual(["Grants Skill: Spellslinger", "+20% to Maximum Quality"]);
    expect(parsed.enchants).toEqual(["Allocates Arcane Intensity"]);

    const pool = resolveBundledModPool("Solar Amulet")!;
    const advice = adviseMidCraft({
      item_text: raw,
      pool,
      targets: [
        "+4 to Level of all Spell Skills",
        "#% increased Cast Speed",
        "+# to maximum Energy Shield",
        "+# to maximum Mana",
      ],
    });

    expect(advice.open_prefixes).toBe(0);
    expect(advice.open_suffixes).toBe(0);
    const maxQual = advice.classified_mods.find((m) => m.line === "+20% to Maximum Quality");
    expect(maxQual).toMatchObject({ side: "prefix", fractured: true, is_keeper: true });
    const spellslinger = advice.classified_mods.find((m) => m.line === "Grants Skill: Spellslinger");
    expect(spellslinger).toMatchObject({ side: "suffix", fractured: true, is_keeper: true });

    // Even when placed after another prefix, +20% to Maximum Quality must still be prefix!
    const prefixOrderRaw = `Item Class: Amulets
Rarity: Rare
Quality Test
Solar Amulet
--------
Item Level: 83
--------
+78 to maximum Energy Shield
+20% to Maximum Quality (fractured)`;
    const orderAdvice = adviseMidCraft({
      item_text: prefixOrderRaw,
      pool,
      targets: ["+# to maximum Energy Shield"],
    });
    expect(orderAdvice.open_prefixes).toBe(1);
    expect(orderAdvice.open_suffixes).toBe(3);
    expect(orderAdvice.classified_mods.find((m) => m.line === "+20% to Maximum Quality")?.side).toBe("prefix");
  });

  it("Item #6 (Guardian Greathelm) & Item #7 (Feathered Raiment): marks matched flat Armour and % Energy Shield as is_keeper: true", () => {
    const helmRaw = `Item Class: Helmets
Rarity: Rare
Brood Crest
Guardian Greathelm
--------
Item Level: 82
--------
2% increased Experience gain (rune)
Bonded: +10% to all Elemental Resistances (rune)
--------
+38% to Fire Resistance (fractured)
88% increased Armour
+112 to maximum Life
+36% to Lightning Resistance
+41% of Armour also applies to Elemental Damage
+117 to Armour (desecrated)`;

    const helmPool = resolveBundledModPool("Guardian Greathelm")!;
    const helmAdvice = adviseMidCraft({
      item_text: helmRaw,
      pool: helmPool,
      targets: [
        "+# to maximum Life",
        "#% increased Armour",
        "+# to Armour",
        "+#% of Armour also applies to Elemental Damage",
        "+#% to Fire Resistance",
      ],
    });

    const flatArmour = helmAdvice.classified_mods.find((m) => m.line === "+117 to Armour");
    expect(flatArmour).toMatchObject({ side: "prefix", is_keeper: true, desecrated: true });
    const incArmour = helmAdvice.classified_mods.find((m) => m.line === "88% increased Armour");
    expect(incArmour).toMatchObject({ side: "prefix", is_keeper: true });
    const lightRes = helmAdvice.classified_mods.find((m) => m.line === "+36% to Lightning Resistance");
    expect(lightRes?.is_keeper).toBe(false);

    // Must not recommend Omen of Light to delete a keeper desecrated mod
    expect(helmAdvice.alternatives.some((a) => /Omen of Light/i.test(a.action))).toBe(false);

    // Reversed order (+# to Armour before #% increased Armour) must also keep both
    const reversedHelmAdvice = adviseMidCraft({
      item_text: helmRaw,
      pool: helmPool,
      targets: ["+# to Armour", "#% increased Armour"],
    });
    expect(reversedHelmAdvice.classified_mods.find((m) => m.line === "+117 to Armour")?.is_keeper).toBe(true);
    expect(reversedHelmAdvice.classified_mods.find((m) => m.line === "88% increased Armour")?.is_keeper).toBe(true);

    // Item #7 Feathered Raiment: 39% increased Energy Shield must be is_keeper: true alongside +116 ES
    const bodyRaw = `Item Class: Body Armours
Rarity: Rare
Damnation Curtain
Feathered Raiment
--------
Item Level: 82
--------
+13% to Chaos Resistance (rune)
15% of Damage is taken from Mana before Life (rune)
Can roll Soul modifiers (rune)
Bonded: 3% increased maximum Life (rune)
Bonded: 3% increased maximum Mana (rune)
Bonded: 8% of Maximum Life Converted to Energy Shield (rune)
6% of Damage is taken from Mana before Life (implicit)
--------
+102 to maximum Life (fractured)
+116 to maximum Energy Shield
39% increased Energy Shield
Hits against you have 90% reduced Critical Damage Bonus
+41% to Fire Resistance
+36% to Lightning Resistance (desecrated)`;

    const bodyPool = resolveBundledModPool("Feathered Raiment")!;
    const bodyAdvice = adviseMidCraft({
      item_text: bodyRaw,
      pool: bodyPool,
      targets: [
        "+# to maximum Life",
        "+# to maximum Energy Shield",
        "#% increased Energy Shield",
        "Hits against you have #% reduced Critical Damage Bonus",
        "+#% to Fire Resistance",
      ],
    });
    expect(bodyAdvice.classified_mods.find((m) => m.line === "39% increased Energy Shield")?.is_keeper).toBe(true);
    expect(bodyAdvice.classified_mods.find((m) => m.line === "+116 to maximum Energy Shield")?.is_keeper).toBe(true);
    expect(bodyAdvice.classified_mods.find((m) => m.line === "+36% to Lightning Resistance")?.is_keeper).toBe(false);
  });

  it("Items #5 (Runeforged Sacred Focus), #10 (Breach Ring), and #12 (Long Belt): accurate parsing, side classification, Catalyst cap, and copy compliance", () => {
    // #5 Runeforged Sacred Focus
    const focusRaw = `Item Class: Foci
Rarity: Rare
Apocalypse Spell
Runeforged Sacred Focus
--------
Item Level: 82
--------
Can have 1 additional Crafted Modifier (rune)
--------
+1 to Level of all Spell Skills
+44% to Cold Resistance
69% increased Mana Regeneration Rate
+164 to maximum Mana (desecrated)`;
    const focusPool = resolveBundledModPool("Runeforged Sacred Focus")!;
    expect(focusPool.itemClass).toBe("Foci");
    const focusAdviceAllHit = adviseMidCraft({
      item_text: focusRaw,
      pool: focusPool,
      targets: ["+1 to Level of all Spell Skills", "+# to maximum Mana", "#% increased Mana Regeneration Rate", "+#% to Cold Resistance"],
    });
    expect(focusAdviceAllHit.open_prefixes).toBe(1);
    expect(focusAdviceAllHit.open_suffixes).toBe(1);
    expect(focusAdviceAllHit.missing_targets).toEqual([]);

    const focusAdviceMid = adviseMidCraft({
      item_text: focusRaw,
      pool: focusPool,
      targets: ["+1 to Level of all Spell Skills", "+# to maximum Mana", "#% increased Mana Regeneration Rate", "+#% to Cold Resistance", "+# to maximum Energy Shield"],
    });
    expect(focusAdviceMid.strategic_notes?.some((n) => /Astrid's Creativity active/i.test(n))).toBe(true);
    expect(checkPoe2Copy((focusAdviceMid.strategic_notes ?? []).join("\n"))).toEqual({ ok: true, issues: [] });

    // #10 Breach Ring: 40% catalyst tip when open prefix exists
    const ringRaw = `Item Class: Rings
Rarity: Rare
Tempest Circle
Breach Ring
--------
Item Level: 79
--------
+20% to Maximum Quality (implicit)
--------
20% increased Critical Spell Damage Bonus (fractured)
+221 to maximum Mana
18% increased Cast Speed
33% increased Mana Cost Efficiency of Spells
+9% to all Elemental Resistances (desecrated)`;
    const ringPool = resolveBundledModPool("Breach Ring")!;
    const ringAdvice = adviseMidCraft({
      item_text: ringRaw,
      pool: ringPool,
      targets: ["+# to maximum Mana", "#% increased Cast Speed", "+#% to all Elemental Resistances", "+# to maximum Life"],
    });
    expect(ringAdvice.open_prefixes).toBe(1);
    expect(ringAdvice.open_suffixes).toBe(0);
    expect(ringAdvice.alternatives.some((a) => /Catalysing Exaltation.*40%/i.test(a.action))).toBe(true);

    // #12 Long Belt: 4 fractured mods (3P + 1S), Purity of Ice suffix, 0 open prefixes/suffixes
    const beltRaw = `Item Class: Belts
Rarity: Rare
Hypnotic Lash
Long Belt
--------
Item Level: 80
--------
16% increased Charm Effect Duration (implicit)
Has 2 Charm Slots (implicit)
--------
+339 to Armour (fractured)
+98 to maximum Mana (fractured)
Grants Skill: Purity of Ice (fractured)
129 to 179 Physical Thorns damage (fractured)
+2 to Level of all Minion Skills
+38% to Lightning Resistance (desecrated)`;
    const beltParsed = parsePoe2Item(beltRaw);
    expect(beltParsed.fracturedMods).toHaveLength(4);
    const beltPool = resolveBundledModPool("Long Belt")!;
    const beltAdvice = adviseMidCraft({
      item_text: beltRaw,
      pool: beltPool,
      targets: ["+2 to Level of all Minion Skills", "+#% to Lightning Resistance", "+# to Armour", "+# to maximum Mana"],
    });
    expect(beltAdvice.open_prefixes).toBe(0);
    expect(beltAdvice.open_suffixes).toBe(0);
    expect(beltAdvice.classified_mods.find((m) => m.line === "Grants Skill: Purity of Ice")?.side).toBe("suffix");
  });

  it("Item #18 (Slipstrike Vest) & #23 (Sekhema Sandals): classifies unrecognized 1.0 suffixes, keeps T1 Desecrated over T7, avoids bogus Omen of Light, and prevents 4P+2S slot drift", () => {
    const vestPool = resolveBundledModPool("Slipstrike Vest")!;
    const fullVestRaw = `Item Class: Body Armours
Rarity: Rare
Armageddon Ward
Slipstrike Vest
--------
Item Level: 82
--------
13% of Evasion Rating also grants Elemental Damage reduction (fractured)
+348 to Evasion Rating
35% increased Evasion Rating
+41% to Fire Resistance
Gain Deflection Rating equal to 22% of Evasion Rating
106% increased Evasion Rating (desecrated)`;
    const fullVest = adviseMidCraft({
      item_text: fullVestRaw,
      pool: vestPool,
      targets: [
        "#% of Evasion Rating also grants Elemental Damage reduction",
        "+# to Evasion Rating",
        "#% increased Evasion Rating",
        "+#% to Fire Resistance",
        "Gain Deflection Rating equal to #% of Evasion Rating",
      ],
    });
    expect(fullVest.open_prefixes).toBe(0);
    expect(fullVest.open_suffixes).toBe(0);
    expect(fullVest.classified_mods.filter((m) => m.side === "prefix")).toHaveLength(3);
    expect(fullVest.classified_mods.filter((m) => m.side === "suffix")).toHaveLength(3);
    expect(fullVest.classified_mods.find((m) => m.line.includes("Elemental Damage reduction"))?.side).toBe("suffix");
    expect(fullVest.classified_mods.find((m) => m.line === "106% increased Evasion Rating")?.is_keeper).toBe(true);
    expect(fullVest.classified_mods.find((m) => m.line === "35% increased Evasion Rating")?.is_keeper).toBe(false);

    // Mid-craft #18 missing suffix Deflection Rating with 0P/2S open: must keep T1 106% Desecrated and never offer Omen of Light
    const midVestRaw = `Item Class: Body Armours
Rarity: Rare
Armageddon Ward
Slipstrike Vest
--------
Item Level: 82
--------
13% of Evasion Rating also grants Elemental Damage reduction (fractured)
+348 to Evasion Rating
35% increased Evasion Rating
106% increased Evasion Rating (desecrated)`;
    const midVest = adviseMidCraft({
      item_text: midVestRaw,
      pool: vestPool,
      targets: [
        "#% of Evasion Rating also grants Elemental Damage reduction",
        "+# to Evasion Rating",
        "#% increased Evasion Rating",
        "Gain Deflection Rating equal to #% of Evasion Rating",
      ],
    });
    expect(midVest.open_prefixes).toBe(0);
    expect(midVest.open_suffixes).toBe(2);
    expect(midVest.classified_mods.find((m) => m.line === "106% increased Evasion Rating")?.is_keeper).toBe(true);
    expect(midVest.classified_mods.find((m) => m.line === "35% increased Evasion Rating")?.is_keeper).toBe(false);
    expect(midVest.recommended_action).not.toMatch(/Omen of Light/i);
    expect(midVest.alternatives.some((a) => /Omen of Light/i.test(a.action))).toBe(false);
    expect(midVest.whittling_target).toMatchObject({ line: "35% increased Evasion Rating", ilvl: 16, is_keeper: false });

    // #23 Sekhema Sandals: Immune to Chill = suffix (3P+3S full=0/0, 5-mod=0/1)
    const bootsPool = resolveBundledModPool("Sekhema Sandals")!;
    const fullBootsRaw = `Item Class: Boots
Rarity: Rare
Vengeance Track
Sekhema Sandals
--------
Item Level: 82
--------
Immune to Chill (fractured)
35% increased Movement Speed
+60 to maximum Energy Shield
97% increased Energy Shield
+42% to Cold Resistance
+18% to Chaos Resistance (desecrated)`;
    const fullBoots = adviseMidCraft({
      item_text: fullBootsRaw,
      pool: bootsPool,
      targets: ["Immune to Chill", "35% increased Movement Speed", "+# to maximum Energy Shield", "#% increased Energy Shield", "+#% to Chaos Resistance"],
    });
    expect(fullBoots.classified_mods.find((m) => m.line === "Immune to Chill")?.side).toBe("suffix");
    expect(fullBoots.open_prefixes).toBe(0);
    expect(fullBoots.open_suffixes).toBe(0);

    const midBootsRaw = `Item Class: Boots
Rarity: Rare
Vengeance Track
Sekhema Sandals
--------
Item Level: 82
--------
Immune to Chill (fractured)
35% increased Movement Speed
+60 to maximum Energy Shield
97% increased Energy Shield
+42% to Cold Resistance`;
    const midBoots = adviseMidCraft({
      item_text: midBootsRaw,
      pool: bootsPool,
      targets: ["Immune to Chill", "35% increased Movement Speed", "+# to maximum Energy Shield", "#% increased Energy Shield", "+#% to Chaos Resistance"],
    });
    expect(midBoots.open_prefixes).toBe(0);
    expect(midBoots.open_suffixes).toBe(1);

    // Two-pass slot counting: a truly unrecognized 1.0 mod listed before 3 confirmed prefixes must NOT yield 4P+2S
    const unknownFullRaw = `Item Class: Boots
Rarity: Rare
Mystery Boots
Sekhema Sandals
--------
Item Level: 82
--------
Grants Unlisted Conqueror Effect (fractured)
35% increased Movement Speed
+60 to maximum Energy Shield
97% increased Energy Shield
+42% to Cold Resistance
+18% to Chaos Resistance (desecrated)`;
    const unknownFull = adviseMidCraft({
      item_text: unknownFullRaw,
      pool: bootsPool,
      targets: ["35% increased Movement Speed", "+# to maximum Energy Shield", "#% increased Energy Shield", "+#% to Chaos Resistance"],
    });
    expect(unknownFull.open_prefixes).toBe(0);
    expect(unknownFull.open_suffixes).toBe(0);
    expect(unknownFull.classified_mods.filter((m) => m.side === "prefix")).toHaveLength(3);
    expect(unknownFull.classified_mods.filter((m) => m.side === "suffix")).toHaveLength(3);
  });

  it("Items #14 (Marauding Mace) & #19 (Thunder Talisman): Desecrate advice uses Desecrated-only pool without 7.1M ex bailout and tags estimated weights", () => {
    const macePool = resolveBundledModPool("Marauding Mace")!;
    const maceMidRaw = `Item Class: One Hand Maces
Rarity: Rare
Grim Batter
Marauding Mace
--------
Item Level: 81
--------
Adds 25 to 45 Fire Damage
+34 to Accuracy Rating
+4 to Level of all Melee Skills
Grants 5 Life per Enemy Hit`;
    const maceAdvice = adviseMidCraft({
      item_text: maceMidRaw,
      pool: macePool,
      targets: [
        "Adds # to # Fire Damage",
        "+# to Accuracy Rating",
        "+4 to Level of all Melee Skills",
        "Grants # Life per Enemy Hit",
        "#% increased Warcry Cooldown Recovery Rate",
      ],
      buy_exalted: 3000,
    });
    const desAlt = maceAdvice.alternatives.find((a) => /^Desecrate/i.test(a.action));
    expect(desAlt).toBeDefined();
    expect(desAlt!.hit_prob).toBeGreaterThan(0.3);
    expect(desAlt!.risk).toMatch(/estimated/i);
    expect(maceAdvice.expected_remaining_exalted).toBeLessThan(2500);
    expect(maceAdvice.recommended_action).not.toMatch(/BAIL OUT/i);
    expect(maceAdvice.strategic_notes?.some((n) => /Estimated Desecrated Odds/i.test(n))).toBe(true);
    expect(checkPoe2Copy([maceAdvice.recommended_action, desAlt!.risk, ...(maceAdvice.strategic_notes ?? [])].join("\n"))).toEqual({ ok: true, issues: [] });

    const talismanPool = resolveBundledModPool("Thunder Talisman")!;
    const talismanMidRaw = `Item Class: Talismans
Rarity: Rare
Wildwood Rite
Thunder Talisman
--------
Item Level: 81
--------
Adds 50 to 77 Cold Damage (fractured)
Adds 106 to 160 Fire Damage
Adds 13 to 313 Lightning Damage
+5 to Level of all Melee Skills`;
    const talismanAdvice = adviseMidCraft({
      item_text: talismanMidRaw,
      pool: talismanPool,
      targets: [
        "Adds # to # Cold Damage",
        "Adds # to # Fire Damage",
        "Adds # to # Lightning Damage",
        "+5 to Level of all Melee Skills",
        "#% increased Cost Efficiency of Attacks",
      ],
      buy_exalted: 3000,
    });
    const talDes = talismanAdvice.alternatives.find(
      (a) => a.action === "Desecrate (Preserved Jawbone + Well of Souls reveal)",
    );
    expect(talDes).toBeDefined();
    expect(talDes!.hit_prob).toBeCloseTo(1 / 3, 4);
    const talBlackblooded = talismanAdvice.alternatives.find((a) => /Omen of the Blackblooded/i.test(a.action));
    expect(talBlackblooded).toBeDefined();
    expect(talBlackblooded!.hit_prob).toBeGreaterThan(talDes!.hit_prob);
    expect(talismanAdvice.expected_remaining_exalted).toBeLessThan(2500);
    expect(talismanAdvice.recommended_action).not.toMatch(/BAIL OUT/i);
  });

  it("uses item-class-aware 1.0.0c per-bone defaults (Ring 75.57, Boots 12.32, Bow 4.50), Desecrate omens, and honors prices overrides", () => {
    const ringPool = resolveBundledModPool("Gold Ring")!;
    const ringRaw = `Item Class: Rings
Rarity: Rare
Test Ring
Gold Ring
--------
Item Level: 82
--------
+110 to maximum Life
+42% to Fire Resistance
+40% to Cold Resistance`;
    const ringAdvice = adviseMidCraft({
      item_text: ringRaw,
      pool: ringPool,
      targets: ["+# to maximum Life", "+#% to Fire Resistance", "+#% to Cold Resistance", "+# to maximum Mana"],
    });
    const ringBone = ringAdvice.alternatives.find((a) => a.action === "Desecrate (Preserved Collarbone + Well of Souls reveal)");
    expect(ringBone).toBeDefined();
    expect(ringBone!.cost_exalted).toBeCloseTo(75.57, 2);

    const ringOverride = adviseMidCraft({
      item_text: ringRaw,
      pool: ringPool,
      targets: ["+# to maximum Life", "+#% to Fire Resistance", "+#% to Cold Resistance", "+# to maximum Mana"],
      prices: { preservedCollarboneEx: 111.5, sinistralNecromancyEx: 120, abyssalEchoesEx: 500 },
    });
    expect(ringOverride.alternatives.find((a) => a.action === "Desecrate (Preserved Collarbone + Well of Souls reveal)")?.cost_exalted).toBeCloseTo(111.5, 2);
    expect(
      ringOverride.alternatives.find((a) => a.action === "Desecrate (Omen of Sinistral Necromancy + Preserved Collarbone + Well of Souls reveal)")?.cost_exalted,
    ).toBeCloseTo(231.5, 2);

    const bootsPool = resolveBundledModPool("Sekhema Sandals")!;
    const bootsRaw = `Item Class: Boots
Rarity: Rare
Test Boots
Sekhema Sandals
--------
Item Level: 82
--------
35% increased Movement Speed
97% increased Energy Shield
+42% to Fire Resistance
+18% to Chaos Resistance`;
    const bootsAdvice = adviseMidCraft({
      item_text: bootsRaw,
      pool: bootsPool,
      targets: ["35% increased Movement Speed", "#% increased Energy Shield", "+#% to Fire Resistance", "+#% to Chaos Resistance", "+# to maximum Energy Shield"],
    });
    const bootsBone = bootsAdvice.alternatives.find((a) => a.action === "Desecrate (Preserved Rib + Well of Souls reveal)");
    expect(bootsBone).toBeDefined();
    expect(bootsBone!.cost_exalted).toBeCloseTo(12.32, 2);
    // 1 open suffix and 2 open prefixes -> Sinistral Necromancy + Preserved Rib (12.32 + 88.84)
    const bootsSinBone = bootsAdvice.alternatives.find(
      (a) => a.action === "Desecrate (Omen of Sinistral Necromancy + Preserved Rib + Well of Souls reveal)",
    );
    expect(bootsSinBone?.cost_exalted).toBeCloseTo(101.16, 2);

    const bowPool = resolveBundledModPool("Obliterator Bow")!;
    const bowRaw = `Item Class: Bows
Rarity: Rare
Test Bow
Obliterator Bow
--------
Item Level: 82
--------
+4 to Level of all Projectile Skills
170% increased Physical Damage
Adds 10 to 200 Lightning Damage
Bow Attacks have +140% Surpassing chance to fire an additional Projectile`;
    const bowAdvice = adviseMidCraft({
      item_text: bowRaw,
      pool: bowPool,
      targets: [
        "+4 to Level of all Projectile Skills",
        "#% increased Physical Damage",
        "Adds # to # Lightning Damage",
        "Bow Attacks have #% Surpassing chance to fire an additional Projectile",
        "Adds # to # Cold Damage",
      ],
    });
    const bowBone = bowAdvice.alternatives.find((a) => a.action === "Desecrate (Preserved Jawbone + Well of Souls reveal)");
    expect(bowBone).toBeDefined();
    expect(bowBone!.cost_exalted).toBeCloseTo(4.5, 2);
    const bowSinBone = bowAdvice.alternatives.find(
      (a) => a.action === "Desecrate (Omen of Sinistral Necromancy + Preserved Jawbone + Well of Souls reveal)",
    );
    expect(bowSinBone?.cost_exalted).toBeCloseTo(93.34, 2);
    const bowEchoBone = bowAdvice.alternatives.find((a) => /Omen of Abyssal Echoes/i.test(a.action));
    expect(bowEchoBone?.cost_exalted).toBeCloseTo(4.5 + 88.84 + 746.85, 2);

    // Omen of Light cleanup honors omenOfLightEx (2560.47 default + annulEx) and overrides
    const staffPool = resolveBundledModPool("Roaring Staff")!;
    const staffRaw = `Item Class: Staves
Rarity: Rare
Test Staff
Roaring Staff
--------
Item Level: 82
--------
+7 to Level of all Cold Spell Skills
94% increased Critical Hit Chance for Spells
+38% to Critical Spell Damage Bonus
+12% to Fire Resistance (desecrated)`;
    const staffAdvice = adviseMidCraft({
      item_text: staffRaw,
      pool: staffPool,
      targets: ["+7 cold skills", "T1 Cast Speed"],
      prices: { annulEx: 53.46 },
    });
    const lightAlt = staffAdvice.alternatives.find((a) => a.action.startsWith("Omen of Light"));
    expect(lightAlt?.cost_exalted).toBeCloseTo(2560.47 + 53.46, 2);
    expect(checkPoe2Copy([ringBone!.risk, bootsBone!.risk, bowBone!.risk, lightAlt!.risk].join("\n"))).toEqual({ ok: true, issues: [] });
  });

  it("charges consumed Catalyst quality cost on Catalysing Exaltation (Sibilant 50% Breach Ring > 8,000 ex) and scales recovery estimates with prices", () => {
    const ringPool = resolveBundledModPool("Breach Ring")!;
    const breachRaw = `Item Class: Rings
Rarity: Rare
Tempest Band
Breach Ring
--------
Item Level: 79
--------
Quality (Caster Modifiers): +50% (augmented)
--------
+20% to Maximum Quality (implicit)
--------
20% increased Critical Spell Damage Bonus (fractured)
+221 to maximum Mana`;

    const advice = adviseMidCraft({
      item_text: breachRaw,
      pool: ringPool,
      targets: ["+# to maximum Mana", "#% increased Cast Speed"],
      catalyst: "sibilant",
    });
    const catAlt = advice.alternatives.find((a) => /Catalysing Exaltation.*Sibilant Catalyst, 50%/i.test(a.action));
    expect(catAlt).toBeDefined();
    // 50 * 168.65 = 8,432.5 ex consumed catalysts + Omen/Exalt > 8,000 ex (never ~45 ex!)
    expect(catAlt!.cost_exalted).toBeGreaterThan(8000);
    // Dextral + Perfect Exalt or Desecrate outranks the 8,500+ ex Sibilant slam
    expect(advice.recommended_action).not.toMatch(/Catalysing Exaltation/i);

    // Override catalyst unit price via prices.catalystPrices (Greater Exalt wins over 416 ex Perfect Exalt for any-tier Cast Speed)
    const overridden = adviseMidCraft({
      item_text: breachRaw,
      pool: ringPool,
      targets: ["+# to maximum Mana", "#% increased Cast Speed"],
      catalyst: "sibilant",
      prices: { catalystPrices: { sibilant: 10 }, catalysingEx: 24.57, dextralExaltEx: 16.78, greaterExaltEx: 15.78, perfectExaltEx: 416.63 } as unknown as Record<string, number>,
    });
    const catOverride = overridden.alternatives.find((a) => /Catalysing Exaltation.*Sibilant Catalyst, 50%/i.test(a.action));
    expect(catOverride?.cost_exalted).toBeCloseTo(24.57 + 16.78 + 15.78 + 500, 2);

    // Recovery/penalty estimates scale with prices (whittlingEx/sinistralAnnulEx/dextralAnnulEx/annulEx)
    const oneOpenSuffixRing = `Item Class: Rings
Rarity: Rare
Tempest Band
Breach Ring
--------
Item Level: 79
--------
20% increased Critical Spell Damage Bonus (fractured)
+221 to maximum Mana
+110 to maximum Life
+45 to Evasion Rating
+40% to Cold Resistance`;
    const lowRecovery = adviseMidCraft({
      item_text: oneOpenSuffixRing,
      pool: ringPool,
      targets: ["+# to maximum Mana", "+# to maximum Life", "+#% to Cold Resistance", "#% increased Cast Speed"],
      prices: { whittlingEx: 100, greaterChaosEx: 10, sinistralAnnulEx: 80, dextralAnnulEx: 80, annulEx: 20 },
    });
    const liveRecovery = adviseMidCraft({
      item_text: oneOpenSuffixRing,
      pool: ringPool,
      targets: ["+# to maximum Mana", "+# to maximum Life", "+#% to Cold Resistance", "#% increased Cast Speed"],
      prices: { whittlingEx: 696.69, greaterChaosEx: 32.24, sinistralAnnulEx: 738.23, dextralAnnulEx: 887.71, annulEx: 53.46 },
    });
    expect(liveRecovery.expected_remaining_exalted).toBeGreaterThan(lowRecovery.expected_remaining_exalted * 2);
  });

  it("tags Bloodvial odds as exclusive bloodforged suffix pool and rejects Sanguar upgrading Forgemarks as random pool replacements", () => {
    const bowPool = resolveBundledModPool("Warmonger Bow")!;

    // Sanguar Resin / Thread / Oil do NOT randomize/replace modifiers from the pool
    const sanguarResin = computeCraftOdds({
      pool: bowPool,
      ilvl: 30,
      target: "Critical Hit Chance",
      lever: "Sanguar Resin",
    });
    expect(sanguarResin.hitProbability).toBe(0);
    expect(sanguarResin.warnings?.some((w) => /upgrades an existing modifier's tier by \+1/i.test(w))).toBe(true);
    expect(sanguarResin.provenance).toMatch(/Upgrading Forgemark/i);

    // Bloodvial on a bundled base pool must NOT silently return standard base suffix odds
    const ringPool = resolveBundledModPool("Gold Ring")!;
    const bvBase = computeCraftOdds({
      pool: ringPool,
      ilvl: 82,
      target: "+#% to Fire Resistance",
      lever: "Bloodvial of Rithva",
    });
    expect(bvBase.hitProbability).toBe(0);
    expect(bvBase.exclusivePool).toBe("bloodforged");
    expect(bvBase.warnings?.some((w) => /exclusive.*bloodforged/i.test(w))).toBe(true);
    expect(bvBase.provenance).toMatch(/bloodforged/i);

    // When a pool explicitly defines Bloodforged tiers, computeCraftOdds evaluates only those suffix tiers and tags exclusivePool
    const bloodforgedPool: ModPoolSpec = {
      itemClass: "Amulets",
      maxPrefixes: 3,
      maxSuffixes: 3,
      tiers: [
        { id: "BaseFireRes", group: "FireRes", name: "FireRes", text: "+#% to Fire Resistance", side: "suffix", ilvl: 65, weight: 1000, tier: 1 },
        { id: "BfSpellslinger", group: "BfSkill1", name: "Spellslinger", text: "Grants Skill: Spellslinger", side: "suffix", ilvl: 65, weight: 100, tier: 1, influence: "Bloodforged" },
        { id: "BfCharm", group: "BfCharm", name: "Charm", text: "+1 Charm Slot", side: "suffix", ilvl: 65, weight: 100, tier: 1, influence: "Bloodforged" },
      ],
    };
    const bvExplicit = computeCraftOdds({
      pool: bloodforgedPool,
      ilvl: 82,
      target: "Grants Skill: Spellslinger",
      lever: "Bloodvial of Rithva",
    });
    expect(bvExplicit.exclusivePool).toBe("bloodforged");
    expect(bvExplicit.hitProbability).toBeCloseTo(0.5, 6);
  });

  it("caps recovery penalties by replacement value on 1 ex campaign / early-map Rares and avoids false BAIL OUT under max_budget", () => {
    // Campaign 1 ex Rare (ilvl 30, 0 keepers, 3 mods) + max_budget: 10
    const ringPool = resolveBundledModPool("Sapphire Ring")!;
    const campaignRing = `Item Class: Rings
Rarity: Rare
Frost Loop
Sapphire Ring
--------
Item Level: 22
--------
+24% to Cold Resistance (implicit)
--------
+30 to maximum Mana
+13% to Cold Resistance
13% increased Cast Speed`;
    const campaignAdvice = adviseMidCraft({
      item_text: campaignRing,
      pool: ringPool,
      targets: ["+# to maximum Mana", "+#% to Cold Resistance", "#% increased Cast Speed", "+# to maximum Life"],
      prices: { baseEx: 1 },
      max_budget: 10,
    });
    expect(campaignAdvice.recommended_action).not.toMatch(/BAIL OUT/i);
    expect(campaignAdvice.recommended_action).not.toMatch(/Abyssal Echoes/i);
    expect(campaignAdvice.recommended_action).toMatch(/Exalted Orb/i);
    expect(campaignAdvice.expected_remaining_exalted).toBeLessThan(250);

    // Campaign 1 ex Rare (ilvl 30, 0 target keepers) must not get Abyssal Echoes (746+ ex) or BAIL OUT
    const zeroKeeperRing = `Item Class: Rings
Rarity: Rare
Iron Loop
Sapphire Ring
--------
Item Level: 30
--------
+12 to Strength
+11 to Dexterity`;
    const zeroKeeperAdvice = adviseMidCraft({
      item_text: zeroKeeperRing,
      pool: ringPool,
      targets: ["+# to maximum Life"],
      prices: { baseEx: 1 },
      max_budget: 10,
    });
    expect(zeroKeeperAdvice.recommended_action).not.toMatch(/BAIL OUT/i);
    expect(zeroKeeperAdvice.recommended_action).not.toMatch(/Abyssal Echoes/i);
    expect(zeroKeeperAdvice.recommended_action).toMatch(/Exalted Orb/i);

    // Early-map #49 Volant Quiver (5 ex base, budget 40 ex) must NOT recommend 777 ex Abyssal Echoes or BAIL OUT
    const quiverPool = resolveBundledModPool("Volant Quiver")!;
    const volantQuiver = `Item Class: Quivers
Rarity: Rare
Fletched Gale
Volant Quiver
--------
Item Level: 66
--------
26% increased Arrow Speed (implicit)
--------
+1 to Level of all Projectile Skills
38% increased Damage with Bow Skills
32% increased Critical Damage Bonus for Attack Damage`;
    const quiverAdvice = adviseMidCraft({
      item_text: volantQuiver,
      pool: quiverPool,
      targets: [
        "+# to Level of all Projectile Skills",
        "#% increased Damage with Bow Skills",
        "#% increased Attack Speed",
        "#% increased Critical Damage Bonus for Attack Damage",
      ],
      prices: { baseEx: 5 },
      max_budget: 40,
    });
    expect(quiverAdvice.recommended_action).not.toMatch(/BAIL OUT|Abyssal Echoes/i);

    // True BAIL OUT still triggers when NO hit_prob > 0 step fits max_budget (e.g. 0.1 ex budget)
    const impossibleBudget = adviseMidCraft({
      item_text: volantQuiver,
      pool: quiverPool,
      targets: [
        "+# to Level of all Projectile Skills",
        "#% increased Damage with Bow Skills",
        "#% increased Attack Speed",
      ],
      prices: { baseEx: 5 },
      max_budget: 0.1,
    });
    expect(impossibleBudget.recommended_action).toMatch(/BAIL OUT/i);

    // #38 Normal Lupine Sceptre (ilvl 14, max_budget: 3) recommends Transmute/Alchemy, NOT BAIL OUT
    const sceptrePool = resolveBundledModPool("Lupine Sceptre")!;
    const lupineSceptre = `Item Class: Sceptres
Rarity: Normal
Lupine Sceptre
--------
Item Level: 14
--------
Grants Skill: Level 4 Skeletal Warrior Minion (implicit)`;
    const lupineAdvice = adviseMidCraft({
      item_text: lupineSceptre,
      pool: sceptrePool,
      targets: ["+# to Level of all Minion Skills", "#% increased Spirit", "Minions have #% increased maximum Life"],
      prices: { baseEx: 0 },
      max_budget: 3,
    });
    expect(lupineAdvice.recommended_action).not.toMatch(/BAIL OUT/i);
    expect(lupineAdvice.recommended_action).toMatch(/Orb of Transmutation|Orb of Alchemy/i);

    // #51 Aromatic Sceptre (6 ex base, 45 ex budget) does NOT recommend 777 ex Abyssal Echoes or BAIL OUT
    const aromaticPool = resolveBundledModPool("Aromatic Sceptre")!;
    const aromaticSceptre = `Item Class: Sceptres
Rarity: Rare
Dusk Baton
Aromatic Sceptre
--------
Item Level: 67
--------
Grants Skill: Level 16 Skeletal Warrior Minion (implicit)
--------
+3 to Level of all Minion Skills
53% increased Spirit
Minions have 43% increased maximum Life`;
    const aromaticAdvice = adviseMidCraft({
      item_text: aromaticSceptre,
      pool: aromaticPool,
      targets: [
        "+# to Level of all Minion Skills",
        "#% increased Spirit",
        "Minions have #% increased maximum Life",
        "Allies in your Presence have +#% to all Elemental Resistances",
      ],
      prices: { baseEx: 6 },
      max_budget: 45,
    });
    expect(aromaticAdvice.recommended_action).not.toMatch(/BAIL OUT|Abyssal Echoes/i);
  });

  it("evaluates Exalt/Greater Exalt for Jewelry Catalysing Exaltation and restores 10-18 ex Sinistral/Dextral Exaltation + Exalt", () => {
    // #59 Topaz Ring (14 ex base, 140 ex budget): must NOT recommend 613 ex Catalysing + Perfect Exalted Orb
    const ringPool = resolveBundledModPool("Topaz Ring")!;
    const topazRing = `Item Class: Rings
Rarity: Rare
Spark Coil
Topaz Ring
--------
Item Level: 77
--------
+26% to Lightning Resistance (implicit)
--------
+172 to maximum Mana
19% increased Cast Speed
+38% to Lightning Resistance`;
    const ringAdvice = adviseMidCraft({
      item_text: topazRing,
      pool: ringPool,
      targets: ["+# to maximum Mana", "#% increased Cast Speed", "+#% to Lightning Resistance", "+#% to Cold Resistance"],
      prices: { baseEx: 14 },
      max_budget: 140,
    });
    expect(ringAdvice.recommended_action).not.toMatch(/Perfect Exalted Orb/i);
    expect(ringAdvice.recommended_action).not.toMatch(/BAIL OUT/i);
    // Cheap 14.34 ex Dextral Exaltation + Exalt must NOT be suppressed by Perfect Exalt
    const dexPlain = ringAdvice.alternatives.find((a) => a.action === "Omen of Dextral Exaltation + Exalt");
    expect(dexPlain).toBeDefined();
    expect(dexPlain!.cost_exalted).toBeCloseTo(14.34, 2);

    // Also verify Sinistral Exaltation + Exalt (13.32 ex) is restored on #56 Gutspike Buckler
    const bucklerPool = resolveBundledModPool("Gutspike Buckler")!;
    const buckler = `Item Class: Bucklers
Rarity: Rare
Thorn Parry
Gutspike Buckler
--------
Item Level: 74
--------
+189 to maximum Life`;
    const bucklerAdvice = adviseMidCraft({
      item_text: buckler,
      pool: bucklerPool,
      targets: ["+# to maximum Life", "#% increased Evasion Rating", "#% increased Block chance", "+#% to Cold Resistance"],
      prices: { baseEx: 8 },
    });
    const sinPlain = bucklerAdvice.alternatives.find((a) => a.action === "Omen of Sinistral Exaltation + Exalt");
    expect(sinPlain).toBeDefined();
    expect(sinPlain!.cost_exalted).toBeCloseTo(13.32, 2);
  });

  it("reports ilvl-unreachable diagnostics clearly on #39 Studded Boots (ilvl 28 < 82) and #60 Lunar Amulet (ilvl 70 < 75)", () => {
    const bootsPool = resolveBundledModPool("Studded Boots")!;
    const studdedBoots = `Item Class: Boots
Rarity: Magic
Sprinter's Studded Boots of the Penguin
--------
Evasion Rating: 48
--------
Item Level: 28
--------
15% increased Movement Speed
+18% to Cold Resistance`;
    const bootsAdvice = adviseMidCraft({
      item_text: studdedBoots,
      pool: bootsPool,
      targets: ["35% increased Movement Speed", "+# to maximum Life", "+#% to Cold Resistance"],
    });
    expect(bootsAdvice.recommended_action).toMatch(/Stop crafting: target\(s\) unreachable at ilvl 28/i);
    expect(bootsAdvice.recommended_action).toMatch(/ilvl 82\+|ilvl 28 < 82/i);
    expect(bootsAdvice.recommended_action).not.toMatch(/Regal Orb/i);
    expect(bootsAdvice.recommended_action).not.toMatch(/current open\/locked slots/i);

    const amuPool = resolveBundledModPool("Lunar Amulet")!;
    const lunarAmulet = `Item Class: Amulets
Rarity: Rare
Crescent Torc
Lunar Amulet
--------
Item Level: 70
--------
+25 to maximum Energy Shield (implicit)
--------
+74 to maximum Energy Shield
22% increased Cast Speed
+33% to Cold Resistance`;
    const amuAdvice = adviseMidCraft({
      item_text: lunarAmulet,
      pool: amuPool,
      targets: ["+3 to Level of all Spell Skills", "+# to maximum Energy Shield", "#% increased Cast Speed", "+#% to Cold Resistance"],
    });
    expect(amuAdvice.recommended_action).toMatch(/Stop crafting: target\(s\) unreachable at ilvl 70/i);
    expect(amuAdvice.recommended_action).toMatch(/ilvl 75\+/i);
    expect(amuAdvice.recommended_action).not.toMatch(/current open\/locked slots/i);
  });

  it("surfaces Sanguar Resin/Thread/Oil on ilvl <= 35 Magic/Rare items with upgradable mods", () => {
    const wandPool = resolveBundledModPool("Galvanic Wand")!;
    const wand = `Item Class: Wands
Rarity: Rare
Storm Branch
Galvanic Wand
--------
Item Level: 26
--------
+1 to Level of all Lightning Spell Skills
29% more Spell Damage
12% increased Cast Speed`;
    const wandAdvice = adviseMidCraft({
      item_text: wand,
      pool: wandPool,
      targets: ["+# to Level of all Lightning Spell Skills", "#% more Spell Damage", "#% increased Cast Speed", "+# to maximum Mana"],
      prices: { baseEx: 1 },
    });
    expect(wandAdvice.strategic_notes?.some((n) => /Sanguar Resin/i.test(n) && /\+1 tier/i.test(n) && /Varric's Reforging Bench/i.test(n))).toBe(true);

    const beltPool = resolveBundledModPool("Plate Belt")!;
    const belt = `Item Class: Belts
Rarity: Rare
Iron Buckle
Plate Belt
--------
Item Level: 32
--------
14 to 20 Physical Thorns damage
+48 to maximum Life
+18% to Fire Resistance`;
    const beltAdvice = adviseMidCraft({
      item_text: belt,
      pool: beltPool,
      targets: ["# to # Physical Thorns damage", "+# to maximum Life", "+#% to Fire Resistance", "+#% to Lightning Resistance"],
      prices: { baseEx: 1 },
    });
    expect(beltAdvice.strategic_notes?.some((n) => /Sanguar Thread/i.test(n))).toBe(true);

    const ringPool = resolveBundledModPool("Sapphire Ring")!;
    const ring = `Item Class: Rings
Rarity: Rare
Frost Loop
Sapphire Ring
--------
Item Level: 22
--------
+30 to maximum Mana
+13% to Cold Resistance`;
    const ringAdvice = adviseMidCraft({
      item_text: ring,
      pool: ringPool,
      targets: ["+# to maximum Mana", "+#% to Cold Resistance", "+# to maximum Life"],
      prices: { baseEx: 1 },
    });
    expect(ringAdvice.strategic_notes?.some((n) => /Sanguar Oil/i.test(n))).toBe(true);
  });

  it("states Astrid's Creativity IS Socket-bound and never claims 'not socket-bound'", () => {
    const swordPool = resolveBundledModPool("Balanced Longsword")!;
    const sword = `Item Class: Two Hand Swords
Rarity: Rare
Astral Blade
Balanced Longsword
--------
Sockets: S S
--------
Item Level: 83
--------
Can have 1 additional Crafted Modifier (rune)
--------
172% increased Physical Damage
Adds 40 to 65 Physical Damage
+22% to Fire Resistance (crafted)`;
    const advice = adviseMidCraft({
      item_text: sword,
      pool: swordPool,
      targets: ["#% increased Physical Damage", "Adds # to # Physical Damage", "#% increased Attack Speed"],
    });
    const astridNote = advice.strategic_notes?.find((n) => /Astrid's Creativity/i.test(n));
    expect(astridNote).toBeDefined();
    expect(astridNote!).toMatch(/Socket-bound/i);
    expect(astridNote!).toMatch(/Limited to: 1/i);
    expect(astridNote!).not.toMatch(/not socket-bound/i);
    expect(astridNote!).not.toMatch(/overwrite Astrid's Creativity with a combat/i);
  });

  it("treats full-side rare_replace Essences as deterministic on full 6-mod items, allows 6-mod Desecrate save, emits Flux swap tip, and warns on #62 Desecrated-only opposite side", () => {
    // 1. Full 6-mod Rare: full-side rare_replace Essence (0% collateral risk to opposite side) + 6-mod Desecrate save + Flux tip
    const bootsPool = resolveBundledModPool("Flared Boots")!;
    const sixModBoots = `Item Class: Boots
Rarity: Rare
Storm Treads
Flared Boots
--------
Item Level: 82
--------
35% increased Movement Speed
+110 to maximum Life
+65 to maximum Mana
+42% to Fire Resistance
+40% to Cold Resistance
+25 to Strength`;
    const fullBootsAdvice = adviseMidCraft({
      item_text: sixModBoots,
      pool: bootsPool,
      targets: [
        "35% increased Movement Speed",
        "+# to maximum Life",
        "+# to maximum Mana",
        "+#% to Cold Resistance",
        "+#% to Lightning Resistance",
      ],
    });
    // Flux swap tip for Fire Res -> Lightning Res
    expect(fullBootsAdvice.strategic_notes?.some((n) => /Crackling Flux/i.test(n) && /Flux/i.test(n))).toBe(true);
    // 6-mod Desecrate save candidate present (un-omened or Dextral Necromancy)
    expect(fullBootsAdvice.alternatives.some((a) => /Desecrate.*6-mod save|Desecrate.*Dextral Necromancy.*replaces 1 suffix/i.test(a.action))).toBe(true);

    // Full 6-mod weapon with 3/3 full suffixes and 1 junk suffix: Perfect Essence of Battle (suffix) has 0% risk to prefixes
    const swordPool = resolveBundledModPool("Two Hand Swords")!;
    const sixModSword = `Item Class: Two Hand Swords
Rarity: Rare
Cyclone Edge
Ancestral Sword
--------
Item Level: 82
--------
175% increased Physical Damage
Adds 45 to 75 Physical Damage
+180 to Accuracy Rating
25% increased Attack Speed
60% increased Critical Hit Chance
+15 to Intelligence`;
    const fullSwordAdvice = adviseMidCraft({
      item_text: sixModSword,
      pool: swordPool,
      targets: [
        "#% increased Physical Damage",
        "Adds # to # Physical Damage",
        "+# to Accuracy Rating",
        "#% increased Attack Speed",
        "#% increased Critical Hit Chance",
        "+# to Level of all Attack Skills",
      ],
    });
    const battleEss = fullSwordAdvice.alternatives.find((a) => /Perfect Essence of Battle/i.test(a.action) && !/Crystallisation/i.test(a.action));
    expect(battleEss).toBeDefined();
    expect(battleEss!.risk).toMatch(/0%.*prefix|Zero collateral risk.*prefix/i);

    // 2. #62 Aegis Quarterstaff: Dextral Necromancy warning when Desecrated-only Lightning Pen needs Prefix
    const staffPool = resolveBundledModPool("Aegis Quarterstaff")!;
    const aegisStaff = `Item Class: Quarterstaves
Rarity: Rare
Storm Bastion
Aegis Quarterstaff
--------
Item Level: 82
--------
+16% to Block chance (implicit)
--------
175% increased Physical Damage
Adds 40 to 69 Physical Damage`;
    const aegisAdvice = adviseMidCraft({
      item_text: aegisStaff,
      pool: staffPool,
      targets: [
        "#% increased Physical Damage",
        "Adds # to # Physical Damage",
        "#% increased Attack Speed",
        "+# to Level of all Melee Skills",
        "Hits with this Weapon Penetrate #% Lightning Resistance",
      ],
      prices: { baseEx: 40 },
    });
    if (/Dextral Necromancy/i.test(aegisAdvice.recommended_action)) {
      expect(aegisAdvice.strategic_notes?.some((n) => /Desecrated Slot Warning/i.test(n) && /prefix/i.test(n))).toBe(true);
    }

    // Glossary copy check across all new outputs
    const allCopy = [
      fullBootsAdvice.recommended_action,
      fullBootsAdvice.collateral_risk,
      ...(fullBootsAdvice.strategic_notes ?? []),
      ...fullBootsAdvice.alternatives.map((a) => `${a.action} ${a.risk}`),
      aegisAdvice.recommended_action,
      ...(aegisAdvice.strategic_notes ?? []),
    ].join("\n");
    expect(checkPoe2Copy(allCopy).ok).toBe(true);
  });

  it("refuses standard currency crafting on Unique items (#78) and detects Jewel/item slot-count impossibility (#75)", () => {
    const feltCapPool = resolveBundledModPool("Felt Cap")!;
    const goldrim = `Item Class: Helmets
Rarity: Unique
Goldrim
Felt Cap
--------
Evasion Rating: 55
--------
Item Level: 45
--------
+42 to Evasion Rating
10% increased Rarity of Items found
+33% to all Elemental Resistances`;
    const uniqueAdvice = adviseMidCraft({
      item_text: goldrim,
      pool: feltCapPool,
      targets: ["+# to maximum Life", "+#% to all Elemental Resistances"],
    });
    expect(uniqueAdvice.recommended_action).toBe(
      "Stop crafting: Unique items cannot be modified with standard crafting orbs (only Vaal/Divine/Quality/Sockets/Omen of Sanctification).",
    );
    expect(uniqueAdvice.alternatives).toEqual([]);
    expect(uniqueAdvice.next_step_hit_prob).toBe(0);
    expect(uniqueAdvice.expected_remaining_exalted).toBe(0);
    expect(uniqueAdvice.strategic_notes?.some((n) => /Whittling/i.test(n))).toBe(false);
    expect(checkPoe2Copy([uniqueAdvice.recommended_action, ...(uniqueAdvice.strategic_notes ?? [])].join("\n")).ok).toBe(true);

    // #75 Ruby Jewel (2P/2S max) asking for 3 suffix-only targets
    const rubyPool = resolveBundledModPool("Ruby")!;
    const normalRuby = `Item Class: Jewels
Rarity: Normal
Ruby
--------
Item Level: 80`;
    const rubyAdvice = adviseMidCraft({
      item_text: normalRuby,
      pool: rubyPool,
      targets: [
        "#% increased Critical Damage Bonus",
        "+#% to Maximum Fire Resistance",
        "#% increased Life Regeneration rate",
      ],
    });
    expect(rubyAdvice.recommended_action).toMatch(/^Stop crafting:/i);
    expect(rubyAdvice.recommended_action).toMatch(/suffix/i);
    expect(rubyAdvice.next_step_hit_prob).toBe(0);
    expect(rubyAdvice.alternatives).toEqual([]);
    expect(checkPoe2Copy([rubyAdvice.recommended_action, ...(rubyAdvice.strategic_notes ?? [])].join("\n")).ok).toBe(true);
  });

  it("enforces 1-Crafted-Mod cap on Essences without Astrid's Creativity (#83) and recommends Transcendent Alloy on Caster Staves", () => {
    const swordPool = resolveBundledModPool("Khanda")!;
    const swordNoAstrid = `Item Class: Two Hand Swords
Rarity: Rare
Ashfall Edge
Khanda
--------
Sockets: S S
--------
Item Level: 82
--------
Breaks 130 Armour on Hit (implicit)
--------
174% increased Physical Damage
Adds 42 to 74 Physical Damage
+3 to Level of all Attack Skills (crafted)
+28 to Strength`;
    const noAstridAdvice = adviseMidCraft({
      item_text: swordNoAstrid,
      pool: swordPool,
      targets: [
        "#% increased Physical Damage",
        "Adds # to # Physical Damage",
        "+# to Level of all Attack Skills",
        "#% chance to gain Onslaught on Killing Hits with this Weapon",
      ],
    });
    expect(noAstridAdvice.recommended_action).not.toMatch(/Essence of Haste/i);
    expect(noAstridAdvice.alternatives.some((a) => /Essence of Haste/i.test(a.action))).toBe(false);
    expect(noAstridAdvice.strategic_notes?.some((n) => /Astrid's Creativity/i.test(n) && /Socket-bound/i.test(n))).toBe(true);
    expect(checkPoe2Copy([noAstridAdvice.recommended_action, ...(noAstridAdvice.strategic_notes ?? [])].join("\n")).ok).toBe(true);

    const swordWithAstrid = `Item Class: Two Hand Swords
Rarity: Rare
Ashfall Edge
Khanda
--------
Sockets: S S
--------
Item Level: 82
--------
Can have 1 additional Crafted Modifier (rune)
--------
Breaks 130 Armour on Hit (implicit)
--------
174% increased Physical Damage
Adds 42 to 74 Physical Damage
+3 to Level of all Attack Skills (crafted)
+28 to Strength`;
    const withAstridAdvice = adviseMidCraft({
      item_text: swordWithAstrid,
      pool: swordPool,
      targets: [
        "#% increased Physical Damage",
        "Adds # to # Physical Damage",
        "+# to Level of all Attack Skills",
        "#% chance to gain Onslaught on Killing Hits with this Weapon",
      ],
    });
    expect(withAstridAdvice.alternatives.some((a) => /Perfect Essence of Haste/i.test(a.action))).toBe(true);

    // Transcendent Alloy tip + candidate on Caster Staff targeting Cast Speed + Extra Cold
    const staffPool = resolveBundledModPool("Chiming Staff")!;
    const casterStaff = `Item Class: Staves
Rarity: Rare
Frost Spire
Chiming Staff
--------
Sockets: S S
--------
Item Level: 82
--------
+4 to Level of all Spell Skills
65% more Spell Damage
+20% to Fire Resistance`;
    const staffAdvice = adviseMidCraft({
      item_text: casterStaff,
      pool: staffPool,
      targets: [
        "+# to Level of all Spell Skills",
        "#% more Spell Damage",
        "#% increased Cast Speed",
        "Gain #% of Elemental Damage as Extra Cold Damage",
      ],
    });
    expect(staffAdvice.strategic_notes?.some((n) => /Transcendent Alloy/i.test(n))).toBe(true);
    expect(staffAdvice.alternatives.some((a) => /Transcendent Alloy/i.test(a.action))).toBe(true);

    const staffWithCrafted = `Item Class: Staves
Rarity: Rare
Frost Spire
Chiming Staff
--------
Sockets: S S
--------
Item Level: 82
--------
+4 to Level of all Spell Skills (crafted)
65% more Spell Damage
+20% to Fire Resistance`;
    const staffCraftedAdvice = adviseMidCraft({
      item_text: staffWithCrafted,
      pool: staffPool,
      targets: [
        "+# to Level of all Spell Skills",
        "#% more Spell Damage",
        "#% increased Cast Speed",
        "Gain #% of Elemental Damage as Extra Cold Damage",
      ],
    });
    expect(
      staffCraftedAdvice.strategic_notes?.some(
        (n) => /Transcendent Alloy/i.test(n) && /Astrid's Creativity/i.test(n) && /Socket-bound/i.test(n),
      ),
    ).toBe(true);
    expect(checkPoe2Copy([staffAdvice.recommended_action, ...(staffAdvice.strategic_notes ?? []), ...(staffCraftedAdvice.strategic_notes ?? [])].join("\n")).ok).toBe(true);
  });

  it("blocks EXCLUSIVE_MOD_FAMILIES (IncreaseSocketedGemLevel) in computeCraftOdds and adviseMidCraft (#94)", () => {
    const wandPool = resolveBundledModPool("Runic Fork")!;
    const staffPool = resolveBundledModPool("Chiming Staff")!;

    for (const lever of ["exalt", "desecrate", "preserved_bone", "ancient_bone"] as const) {
      const wandOdds = computeCraftOdds({
        pool: wandPool,
        ilvl: 81,
        target: "+# to Level of all Fire Spell Skills",
        lever,
        existingFamilies: ["IncreaseSocketedGemLevel"],
      });
      expect(wandOdds.hitProbability, `wand ${lever}`).toBe(0);
      expect(wandOdds.matchedTiers, `wand ${lever}`).toEqual([]);
    }

    const wandText = `Item Class: Wands
Rarity: Rare
Cinder Twig
Runic Fork
--------
Item Level: 81
--------
+3 to Level of all Spell Skills
48% more Spell Damage
27% increased Cast Speed`;
    const wandAdvice = adviseMidCraft({
      item_text: wandText,
      pool: wandPool,
      targets: ["+# to Level of all Spell Skills", "+# to Level of all Fire Spell Skills"],
    });
    expect(wandAdvice.recommended_action).toMatch(/exclusive mod family/i);
    expect(wandAdvice.next_step_hit_prob).toBe(0);
    expect(wandAdvice.alternatives).toEqual([]);
    expect(wandAdvice.recommended_action).not.toMatch(/Desecrate/i);

    const staffText = `Item Class: Staves
Rarity: Rare
Frost Spire
Chiming Staff
--------
Item Level: 81
--------
+4 to Level of all Spell Skills
68% more Spell Damage
27% increased Cast Speed`;
    const staffAdvice = adviseMidCraft({
      item_text: staffText,
      pool: staffPool,
      targets: ["+# to Level of all Spell Skills", "+# to Level of all Cold Spell Skills"],
    });
    expect(staffAdvice.recommended_action).toMatch(/exclusive mod family/i);
    expect(staffAdvice.next_step_hit_prob).toBe(0);
    expect(staffAdvice.alternatives).toEqual([]);
    expect(checkPoe2Copy([wandAdvice.recommended_action, ...(wandAdvice.strategic_notes ?? [])].join("\n")).ok).toBe(true);
  });

  it("fixes full-side 3P/3S Slot Lock note (#95), Runeforged + Grants Skill warning (#97), and campaign budget filtering/EV (#99)", () => {
    // #95: 3P/3S Rare targeting suffix-only "+# to Level of all Attack Skills" must NOT claim "prefix-only mod"
    const swordPool = resolveBundledModPool("Flamberge")!;
    const flamberge = `Item Class: Two Hand Swords
Rarity: Rare
Bloodbrand
Flamberge
--------
Item Level: 82
--------
Hits have 12% chance to refresh Bleeding Duration (implicit)
--------
174% increased Physical Damage
Adds 45 to 78 Physical Damage
75% increased Physical Damage
+180 to Accuracy Rating
27% increased Attack Speed
+31 to Strength
Gain 40 Life per enemy killed`;
    const battleAdvice = adviseMidCraft({
      item_text: flamberge,
      pool: swordPool,
      targets: [
        "#% increased Physical Damage",
        "Adds # to # Physical Damage",
        "+# to Level of all Attack Skills",
        "#% increased Attack Speed",
      ],
      keep: ["174% increased Physical Damage", "Adds 45 to 78 Physical Damage", "75% increased Physical Damage"],
    });
    expect(battleAdvice.recommended_action).toMatch(/Perfect Essence of Battle/i);
    const slotLockNote = battleAdvice.strategic_notes?.find((n) => /Slot Lock:/i.test(n));
    expect(slotLockNote).toBeDefined();
    expect(slotLockNote!).toMatch(/suffix-only/i);
    expect(slotLockNote!).not.toMatch(/prefix-only/i);

    // #97: Runeforged Conqueror Plate + Fractured + Grants Skill: Purity of Ice
    const bodyPool = resolveBundledModPool("Runeforged Conqueror Plate")!;
    const runeforgedPlate = `Item Class: Body Armours
Rarity: Rare
Iron Aegis
Runeforged Conqueror Plate
--------
Armour: 496
--------
Item Level: 82
--------
Intimidate enemies when they Hit you (implicit)
--------
+235 to maximum Life (fractured)
105% increased Armour
+42% to Fire Resistance
Grants Skill: Purity of Ice`;
    const plateAdvice = adviseMidCraft({
      item_text: runeforgedPlate,
      pool: bodyPool,
      targets: [
        "+# to maximum Life",
        "#% increased Armour",
        "+# to Armour",
        "+#% to Fire Resistance",
        "Grants Skill: Purity of Ice",
      ],
    });
    const rfNote = plateAdvice.strategic_notes?.find((n) => /Runeforged/i.test(n));
    expect(rfNote).toBeDefined();
    expect(rfNote!).toMatch(/Runic Ward/i);
    expect(rfNote!).toMatch(/un-fracture/i);
    expect(rfNote!).toMatch(/Grants Skill:/i);

    // #99: Ultra-tight campaign budget (baseEx: 1, max_budget: 5)
    const macePool = resolveBundledModPool("Cultist Greathammer")!;
    const campaignMace = `Item Class: Two Hand Maces
Rarity: Rare
Grim Maul
Cultist Greathammer
--------
Item Level: 22
--------
58% increased Physical Damage
Adds 9 to 17 Physical Damage
+11 to Strength`;
    const maceAdvice = adviseMidCraft({
      item_text: campaignMace,
      pool: macePool,
      targets: [
        "#% increased Physical Damage",
        "Adds # to # Physical Damage",
        "+# to Level of all Melee Skills",
        "+# to Strength",
      ],
      prices: { baseEx: 1 },
      max_budget: 5,
    });
    expect(maceAdvice.recommended_action).toMatch(/Exalted Orb/i);
    expect(maceAdvice.recommended_action).not.toMatch(/BAIL OUT|Abyssal Echoes|Perfect Exalted Orb|Omen of Light/i);
    expect(maceAdvice.alternatives.every((a) => a.cost_exalted <= 5)).toBe(true);
    expect(maceAdvice.alternatives.some((a) => /Abyssal Echoes/i.test(a.action))).toBe(false);
    expect(maceAdvice.expected_remaining_exalted).toBeLessThanOrEqual(15);
    expect(maceAdvice.collateral_risk).not.toMatch(/2614|Omen of Light/i);

    const allAuditCopy = [
      battleAdvice.recommended_action,
      ...(battleAdvice.strategic_notes ?? []),
      plateAdvice.recommended_action,
      ...(plateAdvice.strategic_notes ?? []),
      maceAdvice.recommended_action,
      maceAdvice.collateral_risk,
      ...(maceAdvice.strategic_notes ?? []),
      ...maceAdvice.alternatives.map((a) => `${a.action} ${a.risk}`),
    ].join("\n");
    expect(checkPoe2Copy(allAuditCopy).ok).toBe(true);
  });

  it("Issues #262/#263/#265: labels bundled vs live/supplied catalyst prices, accepts Reaver Catalyst keys, and exposes raw_per_hit_ev_ex + cost_metric_note", () => {
    const amuletPool = resolveBundledModPool("Gold Amulet")!;
    expect(amuletPool).toBeTruthy();
    const amuletRaw = `Item Class: Amulets
Rarity: Rare
Sol Collar
Gold Amulet
--------
Item Level: 80
--------
+45 to maximum Life
+35 to maximum Energy Shield
+28% to Fire Resistance`;

    // 1. Bundled baseline when no catalyst price override is supplied
    const baseline = adviseMidCraft({
      item_text: amuletRaw,
      pool: amuletPool,
      targets: ["+3 to Level of all Melee Skills"],
      catalyst: "reaver",
    });
    const baselineNotes = (baseline.strategic_notes ?? []).join("\n");
    expect(baselineNotes).toMatch(/75\.81 ex\/ea \(bundled baseline\)/i);
    expect(baseline.raw_per_hit_ev_ex).toBeDefined();
    expect(baseline.raw_per_hit_ev_ex!).toBeGreaterThan(baseline.expected_remaining_exalted);
    expect(baseline.cost_metric_note).toMatch(/finite-slot\/recovery-capped/i);
    expect(baseline.cost_metric_note).toMatch(/uncapped single-attempt geometric EV/i);
    expect(baseline.cost_metric_note).toContain(String(baseline.raw_per_hit_ev_ex));

    // 2. Price validator accepts real catalyst names (including spaces & snake_case) and rejects fake ones
    expect(validateCraftPriceOverrides({ reaver_catalyst: 112.44, "Reaver Catalyst": 112.44 })).toEqual([]);
    expect(validateCraftPriceOverrides({ made_up_catalyst: 12 })).toEqual(["made_up_catalyst"]);

    // 3. Supplied override via snake_case key updates strategic_notes & labels "(live/supplied price)"
    for (const overridePrices of [
      { reaver_catalyst: 112.44 },
      { "Reaver Catalyst": 112.44 },
      { catalystPrices: { reaver: 112.44 } },
    ]) {
      const live = adviseMidCraft({
        item_text: amuletRaw,
        pool: amuletPool,
        targets: ["+3 to Level of all Melee Skills"],
        catalyst: "reaver",
        prices: overridePrices as unknown as Record<string, number>,
      });
      const liveNotes = (live.strategic_notes ?? []).join("\n");
      expect(liveNotes).toMatch(/112\.44 ex\/ea \(live\/supplied price\)/i);
      expect(liveNotes).not.toMatch(/75\.81 ex\/ea/i);
      expect(live.raw_per_hit_ev_ex).toBeDefined();
    }
  });

  it("P0: treats Omen of Whittling as UNSAFE on lowest-ilvl junk+keeper tie and on unknown-ilvl non-fractured mods", () => {
    const tiePool: ModPoolSpec = {
      itemClass: "Rings",
      maxPrefixes: 3,
      maxSuffixes: 3,
      tiers: [
        { id: "Life1", group: "Life", name: "Healthy", text: "+# to maximum Life", side: "prefix", ilvl: 30, weight: 1000, tier: 1 },
        { id: "Mana1", group: "Mana", name: "Azure", text: "+# to maximum Mana", side: "prefix", ilvl: 30, weight: 1000, tier: 1 },
        { id: "Armour1", group: "Armour", name: "Stout", text: "+# to Armour", side: "prefix", ilvl: 60, weight: 1000, tier: 1 },
        { id: "Fire1", group: "FireRes", name: "Magma", text: "+#% to Fire Resistance", side: "suffix", ilvl: 50, weight: 1000, tier: 1 },
        { id: "Cold1", group: "ColdRes", name: "Ice", text: "+#% to Cold Resistance", side: "suffix", ilvl: 50, weight: 1000, tier: 1 },
        { id: "Light1", group: "LightRes", name: "Storm", text: "+#% to Lightning Resistance", side: "suffix", ilvl: 50, weight: 1000, tier: 1 },
        { id: "Chaos1", group: "ChaosRes", name: "Chaos", text: "+#% to Chaos Resistance", side: "suffix", ilvl: 65, weight: 500, tier: 1 },
      ],
    };

    const tiedRing = `Item Class: Rings
Rarity: Rare
Fate Coil
Sapphire Ring
--------
Item Level: 82
--------
+24% to Cold Resistance (implicit)
--------
+80 to maximum Life
+50 to maximum Mana
+120 to Armour
+35% to Fire Resistance
+35% to Cold Resistance
+35% to Lightning Resistance`;

    const tiedAdvice = adviseMidCraft({
      item_text: tiedRing,
      pool: tiePool,
      targets: ["+# to maximum Life", "+#% to Chaos Resistance"],
    });
    expect(tiedAdvice.whittling_target).not.toBeNull();
    expect(tiedAdvice.whittling_target!.is_keeper).toBe(true);
    expect(tiedAdvice.whittling_target!.tied_candidates).toHaveLength(2);
    expect((tiedAdvice.strategic_notes ?? []).some((n) => /TIE/i.test(n) && /Do NOT use Whittling/i.test(n))).toBe(true);
    expect(tiedAdvice.alternatives.some((a) => /Omen of Whittling/i.test(a.action))).toBe(false);

    // Unknown-ilvl non-fractured mod on a full 6-mod ring
    const unknownRing = `Item Class: Rings
Rarity: Rare
Mystery Band
Sapphire Ring
--------
Item Level: 82
--------
+24% to Cold Resistance (implicit)
--------
+80 to maximum Life
+123 to Unmapped Custom Stat
+120 to Armour
+35% to Fire Resistance
+35% to Cold Resistance
+35% to Lightning Resistance`;

    const unknownAdvice = adviseMidCraft({
      item_text: unknownRing,
      pool: tiePool,
      targets: ["+# to maximum Life", "+#% to Chaos Resistance"],
    });
    expect(unknownAdvice.whittling_target).not.toBeNull();
    expect(unknownAdvice.whittling_target!.has_unknown_ilvl_non_fractured).toBe(true);
    expect((unknownAdvice.strategic_notes ?? []).some((n) => /unknown mod ilvl/i.test(n) && /UNSAFE/i.test(n))).toBe(true);
    expect(unknownAdvice.alternatives.some((a) => /Omen of Whittling/i.test(a.action))).toBe(false);
  });
});
