import { describe, expect, it } from "vitest";
import { resolveBundledModPool } from "../data/pools.js";
import { checkPoe2Copy } from "../knowledge/glossary.js";
import { extractItemHeaderMetrics } from "../economy/pricing.js";
import { adviseMidCraft } from "./midcraft.js";
import { normalisePropertyNumber, parsePoe2Item } from "./parser.js";
import { itemStateFromText } from "./validate.js";

describe("PoE2 1.0 Ctrl+Alt+C Parser & Slot-Counting Fixes", () => {
  it("parses Magic Razor-sharp Gold Ring of the Ice without leaking { Implicit Modifier } into explicits and reports rare_open_*", () => {
    const raw = `Item Class: Rings
Rarity: Magic
Razor-sharp Gold Ring of the Ice
--------
Requirements:
Level: 44
--------
Item Level: 82
--------
{ Implicit Modifier }
11(6-15)% increased Rarity of Items found
--------
{ Prefix Modifier "Razor-sharp" (Tier: 3) — Damage, Physical, Attack }
Adds 15(12-18) to 28(24-34) Physical Damage
{ Suffix Modifier "of the Ice" (Tier: 1) — Elemental, Cold, Resistance }
+40(36-40)% to Cold Resistance`;

    const parsed = parsePoe2Item(raw);
    expect(parsed.rarity).toBe("magic");
    expect(parsed.implicits).toEqual(["11% increased Rarity of Items found"]);
    expect(parsed.explicits).toEqual([
      "Adds 15 to 28 Physical Damage",
      "+40% to Cold Resistance",
    ]);
    expect(parsed.affixHints?.["Adds 15 to 28 Physical Damage"]).toEqual({ side: "prefix", tier: 3 });
    expect(parsed.affixHints?.["+40% to Cold Resistance"]).toEqual({ side: "suffix", tier: 1 });

    const ringPool = resolveBundledModPool("Gold Ring")!;
    const advice = adviseMidCraft({
      item_text: raw,
      pool: ringPool,
      targets: ["Cold Resistance", "Chaos Resistance"],
    });

    // Magic cap is 1P/1S (so 0P/0S open on Magic), while Rare upgrade opens 2P/2S
    expect(advice.open_prefixes).toBe(0);
    expect(advice.open_suffixes).toBe(0);
    expect(advice.rare_open_prefixes).toBe(2);
    expect(advice.rare_open_suffixes).toBe(2);
    expect(advice.matched_targets).toEqual(["Cold Resistance"]);
    expect(advice.missing_targets).toEqual(["Chaos Resistance"]);
    expect(advice.strategic_notes?.some((n) => /Magic Slot Capacity.*2P\/2S Rare slots/i.test(n))).toBe(true);
    expect(advice.alternatives.some((a) => /Greater Essence of Ruin/.test(a.action))).toBe(true);
    for (const note of advice.strategic_notes ?? []) {
      expect(checkPoe2Copy(note)).toEqual({ ok: true, issues: [] });
    }
  });

  it("parses Rare Morbid Coil Gold Ring with { Implicit Modifier }, Desecrated header, and Crafted mod accurately", () => {
    const raw = `Item Class: Rings
Rarity: Rare
Morbid Coil
Gold Ring
--------
Requirements:
Level: 60
--------
Item Level: 82
--------
{ Implicit Modifier }
12(6-15)% increased Rarity of Items found
--------
{ Prefix Modifier "Vigorous" (Tier: 3) — Life }
+72(70-84) to maximum Life
{ Suffix Modifier "of Bameth" (Tier: 3) — Chaos, Resistance — Desecrated }
+18(16-19)% to Chaos Resistance
{ Suffix Modifier "of the Furnace" (Tier: 4) — Elemental, Fire, Resistance (Crafted) }
+25(21-25)% to Fire Resistance`;

    const parsed = parsePoe2Item(raw);
    expect(parsed.rarity).toBe("rare");
    expect(parsed.implicits).toEqual(["12% increased Rarity of Items found"]);
    expect(parsed.explicits).toEqual([
      "+72 to maximum Life",
      "+25% to Fire Resistance",
    ]);
    expect(parsed.desecrated).toEqual(["+18% to Chaos Resistance"]);
    expect(parsed.affixHints?.["+72 to maximum Life"]).toEqual({ side: "prefix", tier: 3 });
    expect(parsed.affixHints?.["+18% to Chaos Resistance"]).toEqual({ side: "suffix", tier: 3 });
    expect(parsed.affixHints?.["+25% to Fire Resistance"]).toEqual({ side: "suffix", tier: 4 });

    const ringPool = resolveBundledModPool("Gold Ring")!;
    const advice = adviseMidCraft({
      item_text: raw,
      pool: ringPool,
      targets: ["maximum Life", "Chaos Resistance", "Cold Resistance"],
    });
    expect(advice.open_prefixes).toBe(2);
    expect(advice.open_suffixes).toBe(1);
    expect(advice.rare_open_prefixes).toBe(2);
    expect(advice.rare_open_suffixes).toBe(1);
  });

  it("parses Normal Distorted Amulet with { Enhancement } Allocates ... (unscalable) and -1 Suffix Modifier allowed", () => {
    const raw = `Item Class: Amulets
Rarity: Normal
Distorted Amulet
--------
Requirements:
Level: 65
--------
Item Level: 82
--------
{ Enhancement }
Allocates Mind Over Matter (unscalable)
{ Enhancement }
Allocates Chaos Inoculation (unscalable)
--------
{ Implicit Modifier }
-1(-1--1) Suffix Modifier allowed`;

    const parsed = parsePoe2Item(raw);
    expect(parsed.rarity).toBe("normal");
    expect(parsed.baseType).toBe("Distorted Amulet");
    expect(parsed.enchants).toEqual([
      "Allocates Mind Over Matter",
      "Allocates Chaos Inoculation",
    ]);
    expect(parsed.implicits).toEqual(["-1 Suffix Modifier allowed"]);
    expect(parsed.explicits).toEqual([]);

    const amuPool = resolveBundledModPool("Amulets")!;
    const normalAdvice = adviseMidCraft({
      item_text: raw,
      pool: amuPool,
      targets: ["maximum Life"],
    });
    expect(normalAdvice.open_prefixes).toBe(3);
    expect(normalAdvice.open_suffixes).toBe(2);
    expect(normalAdvice.rare_open_prefixes).toBe(3);
    expect(normalAdvice.rare_open_suffixes).toBe(2);

    // Magic Distorted Amulet has Magic cap 1P / 0S (because maxSuffixes = 2 -> min(1, 2) = 1? Wait: -1 Suffix Modifier allowed applies to Rare maxSuffixes=2; Magic cap is 1P/0S? Let's verify: in PoE2, Distorted Amulet allows 3P/2S on Rare; on Magic it has max 1S or 0S if -1 applies to Magic's 1S -> 0S! Let's check!)
    const magicDistorted = `Item Class: Amulets
Rarity: Magic
Distorted Amulet
--------
Item Level: 82
--------
{ Enhancement }
Allocates Mind Over Matter (unscalable)
--------
{ Implicit Modifier }
-1 Suffix Modifier allowed
--------
{ Prefix Modifier "Virile" (Tier: 1) — Life }
+105(100-119) to maximum Life`;
    const magicAdvice = adviseMidCraft({
      item_text: magicDistorted,
      pool: amuPool,
      targets: ["maximum Life", "Fire Resistance"],
    });
    expect(magicAdvice.open_prefixes).toBe(0);
    expect(magicAdvice.open_suffixes).toBe(0);
    expect(magicAdvice.rare_open_prefixes).toBe(2);
    expect(magicAdvice.rare_open_suffixes).toBe(2);
    expect(magicAdvice.alternatives.some((a) => /Augmentation/i.test(a.action))).toBe(false);
  });

  it("counts 2-line hybrid modifiers sharing one { Prefix Modifier } header as 1 slot and isolates { Rune Modifier }", () => {
    const raw = `Item Class: Bows
Rarity: Rare
Doom Bow
Warmonger Bow
--------
Item Level: 82
--------
{ Rune Modifier }
Adds 12 to 20 Fire Damage (augmented)
--------
{ Prefix Modifier "Tyrannical" (Tier: 1) — Damage, Physical }
160(155-169)% increased Physical Damage
+150(140-165) to Accuracy Rating
{ Suffix Modifier "of Acclaim" (Tier: 1) — Attack, Speed }
18(17-19)% increased Attack Speed`;

    const parsed = parsePoe2Item(raw);
    expect(parsed.runes).toEqual(["Adds 12 to 20 Fire Damage"]);
    expect(parsed.explicits).toEqual([
      "160% increased Physical Damage",
      "+150 to Accuracy Rating",
      "18% increased Attack Speed",
    ]);
    expect(parsed.affixGroupIds?.["160% increased Physical Damage"]).toBe(
      parsed.affixGroupIds?.["+150 to Accuracy Rating"],
    );

    const bowPool = resolveBundledModPool("Warmonger Bow")!;
    const advice = adviseMidCraft({
      item_text: raw,
      pool: bowPool,
      targets: ["% physical damage", "Attack Speed", "flat physical damage"],
    });
    // Hybrid 2-line mod counts as 1 prefix (2 open prefixes left, NOT 1!)
    expect(advice.open_prefixes).toBe(2);
    expect(advice.open_suffixes).toBe(2);
  });

  it("consumes non-equipment Rarity lines (Currency/Gem) without leaking them into item.name or defaulting to rare", () => {
    const omenRaw = `Item Class: Omen
Rarity: Currency
Omen of Gambling
--------
Stack Size: 1/10
--------
While this item is active in your inventory your next
Gamble purchase will have a 50% chance of costing no Gold
and not consuming this Omen`;

    const parsed = parsePoe2Item(omenRaw);
    expect(parsed.itemClass).toBe("Omen");
    expect(parsed.rarity).toBe("currency");
    expect(parsed.ilvl).toBeNull();
    expect(parsed.stackSize).toBe(1);
    expect(parsed.name).toBe("Omen of Gambling");
    expect(parsed.baseType).toBe("Omen of Gambling");

    const divRaw = `Item Class: Stackable Currency
Rarity: Currency
Divine Orb
--------
Stack Size: 5/20
--------
Randomises the values of the random modifiers on an item`;
    const parsedDiv = parsePoe2Item(divRaw);
    expect(parsedDiv.rarity).toBe("currency");
    expect(parsedDiv.ilvl).toBeNull();
    expect(parsedDiv.stackSize).toBe(5);
    expect(parsedDiv.baseType).toBe("Divine Orb");

    expect(() => parsePoe2Item("")).toThrow(/Empty item text/);
    expect(() => parsePoe2Item("   \n\t  ")).toThrow(/Empty item text/);

    const gemRaw = `Item Class: Skill Gems
Rarity: Gem
Spark
--------
Level: 20`;
    const parsedGem = parsePoe2Item(gemRaw);
    expect(parsedGem.rarity).toBe("normal");
    expect(parsedGem.ilvl).toBeNull();
    expect(parsedGem.name).toBe("Spark");
    expect(parsedGem.baseType).toBe("Spark");
  });

  it("strips trailing Unscalable Value and preserves fractured mods under Ctrl+Alt+C brace headers (1.0.0c)", () => {
    const raw = `Item Class: One Hand Maces
Rarity: Rare
Pain Crusher
Warmace
--------
Item Level: 82
--------
{ Fractured Suffix Modifier "of Blood" (Tier: 1) — Attack }
Strikes deal Splash Damage — Unscalable Value
{ Prefix Modifier "Heavy" (Tier: 2) — Damage, Physical }
120(110-134)% increased Physical Damage`;

    const parsed = parsePoe2Item(raw);
    expect(parsed.fractured).toBe(true);
    expect(parsed.explicits).toEqual([
      "Strikes deal Splash Damage",
      "120% increased Physical Damage",
    ]);
    expect(parsed.fracturedMods).toEqual(["Strikes deal Splash Damage"]);
    expect(parsed.affixHints?.["Strikes deal Splash Damage"]).toEqual({ side: "suffix", tier: 1 });
  });

  it("recognizes { Unique Modifier } headers and preserves multi-line prose mods with Unscalable Value (1.0.0c)", () => {
    const raw = `Item Class: Helmets
Rarity: Unique
Blind Faith
Felt Cap
--------
Item Level: 80
--------
{ Unique Modifier }
You are Blind — Unscalable Value
The Effect of Blind on you is reversed — Unscalable Value
--------
The blind see what others cannot.`;

    const parsed = parsePoe2Item(raw);
    expect(parsed.rarity).toBe("unique");
    expect(parsed.explicits).toEqual([
      "You are Blind",
      "The Effect of Blind on you is reversed",
    ]);
    expect(parsed.explicits.join("\n")).not.toMatch(/Unscalable Value|others cannot/i);
  });

  it("preserves { Implicit Modifier } lines that read like prose under a brace header (1.0.0c)", () => {
    const raw = `Item Class: Tablet
Rarity: Magic
Breach Precursor Tablet
--------
Item Level: 82
--------
{ Implicit Modifier }
10 uses remaining
Adds an Otherworldy Breach to a Map`;

    const parsed = parsePoe2Item(raw);
    expect(parsed.tabletMeta?.usesRemaining).toBe(10);
    expect(parsed.implicits).toEqual(["Adds an Otherworldy Breach to a Map"]);
    expect(parsed.explicits).toEqual([]);
  });

  it("also handles Unscalable Value with ASCII hyphen/en-dash and standalone lowercase uses remaining", () => {
    const raw = `Item Class: Tablet
Rarity: Unique
Test Tablet
--------
Item Level: 82
--------
{ Implicit Modifier }
1 use remaining
--------
{ Unique Modifier }
First line - Unscalable Value
Second line – Unscalable Value`;

    const parsed = parsePoe2Item(raw);
    expect(parsed.tabletMeta?.usesRemaining).toBe(1);
    expect(parsed.explicits).toEqual(["First line", "Second line"]);
    expect(parsed.implicits).toEqual([]);
  });

  it("normalizes thousands separators and decimal commas on property lines only", () => {
    expect(normalisePropertyNumber("1,234")).toBe("1234");
    expect(normalisePropertyNumber("1,29")).toBe("1.29");
    expect(normalisePropertyNumber("1,234,56")).toBe("1234.56");
    expect(normalisePropertyNumber("10-20, 30-40")).toBe("10-20, 30-40");

    const armourRaw = `Item Class: Body Armours
Rarity: Rare
Iron Shell
Ornate Plate
--------
Armour: 1,234 (augmented)
Evasion Rating: 2,450
Energy Shield: 1,042
--------
Item Level: 82
--------
+1,200 to Armour`;
    const parsedArmour = parsePoe2Item(armourRaw);
    expect(parsedArmour.defences).toEqual({
      armour: 1234,
      evasion: 2450,
      energyShield: 1042,
    });
    // Mod lines are never mutated by property-number normalization
    expect(parsedArmour.explicits).toEqual(["+1,200 to Armour"]);

    const weaponRaw = `Item Class: Bows
Rarity: Rare
Storm Wing
Warmonger Bow
--------
Physical Damage: 1,200-1,500 (augmented)
Elemental Damage: 10-20, 30-40 (augmented)
Critical Hit Chance: 7,5%
Attacks per Second: 1,29 (augmented)
--------
Item Level: 82`;
    const metrics = extractItemHeaderMetrics(weaponRaw);
    expect(metrics.aps).toBe(1.29);
    expect(metrics.critChance).toBe(7.5);
    expect(metrics.physAvg).toBe(1350);
    expect(metrics.eleAvg).toBe(50);
    expect(metrics.pdps).toBe(1741.5);
  });

  it("strips zero-width spaces (\\u200B), sets twiceCorrupted with corrupted: true, and parses Ward defence", () => {
    const raw = `\u200BItem Class: Helmets\u200B
Rarity: Rare
Ward Crest
Runic Crown
--------
Ward: 1,240 (augmented)
--------
Item Level: 82
--------
Twice Corrupted
--------
+45 to maximum Life`;

    const parsed = parsePoe2Item(raw);
    expect(parsed.itemClass).toBe("Helmets");
    expect(parsed.rarity).toBe("rare");
    expect(parsed.name).toBe("Ward Crest");
    expect(parsed.baseType).toBe("Runic Crown");
    expect(parsed.defences?.ward).toBe(1240);
    expect(parsed.corrupted).toBe(true);
    expect(parsed.twiceCorrupted).toBe(true);
    expect(parsed.explicits).toEqual(["+45 to maximum Life"]);
  });

  it("parses Brimstone Pendant Ctrl+Alt+C with { Fractured Crafted Prefix Modifier } as 3P/3S (0 open) and preserves both fractured and crafted flags", () => {
    const raw = `Item Class: Amulets
Rarity: Rare
Brimstone Pendant
Gold Amulet
--------
Quality (Attack Modifiers): +40% (augmented)
--------
Requires: Level 60
--------
Item Level: 81
--------
{ Enhancement }
Allocates Zarokh's Gift
--------
{ Implicit Modifier }
19(12-20)% increased Rarity of Items found
--------
{ Fractured Prefix Modifier "Impregnable" (Tier: 1) — Armour }
49(45-50)% increased Armour
{ Fractured Crafted Prefix Modifier "Breachlord's" (Tier: 1) }
+20% to Maximum Quality — Unscalable Value
{ Desecrated Prefix Modifier "Countess'" (Tier: 1) }
+50(47-50) to Spirit
{ Suffix Modifier "of Battle" (Tier: 1) — Attack — 40% Increased }
+3 to Level of all Melee Skills
{ Suffix Modifier "of Ruin" (Tier: 2) — Critical }
31(30-34)% increased Critical Hit Chance
{ Suffix Modifier "of Exile" (Tier: 2) — Chaos, Resistance }
+20(20-23)% to Chaos Resistance
--------
Fractured Item`;

    const parsed = parsePoe2Item(raw);
    expect(parsed.fractured).toBe(true);
    expect(parsed.fracturedMods).toEqual([
      "49% increased Armour",
      "+20% to Maximum Quality",
    ]);
    expect(parsed.craftedMods).toEqual(["+20% to Maximum Quality"]);
    expect(parsed.desecrated).toEqual(["+50 to Spirit"]);
    expect(parsed.explicits).toEqual([
      "49% increased Armour",
      "+20% to Maximum Quality",
      "+3 to Level of all Melee Skills",
      "31% increased Critical Hit Chance",
      "+20% to Chaos Resistance",
    ]);
    expect(parsed.affixHints).toEqual({
      "49% increased Armour": { side: "prefix", tier: 1 },
      "+20% to Maximum Quality": { side: "prefix", tier: 1 },
      "+50 to Spirit": { side: "prefix", tier: 1 },
      "+3 to Level of all Melee Skills": { side: "suffix", tier: 1 },
      "31% increased Critical Hit Chance": { side: "suffix", tier: 2 },
      "+20% to Chaos Resistance": { side: "suffix", tier: 2 },
    });

    const pool = resolveBundledModPool("Gold Amulet")!;
    const advice = adviseMidCraft({
      item_text: raw,
      pool,
      targets: ["+3 to Level of all Melee Skills", "Spirit"],
    });
    expect(advice.open_prefixes).toBe(0);
    expect(advice.open_suffixes).toBe(0);
    expect(advice.rare_open_prefixes).toBe(0);
    expect(advice.rare_open_suffixes).toBe(0);
    expect(advice.classified_mods.filter((m) => m.side === "prefix")).toHaveLength(3);
    expect(advice.classified_mods.filter((m) => m.side === "suffix")).toHaveLength(3);
  });

  it("preserves fractured/crafted flags on standalone brace headers without Prefix/Suffix and handles PoB XML {prefix}{fractured}{custom} with dummy Prefix: None", () => {
    const standaloneHeaders = `Item Class: Amulets
Rarity: Rare
Test Pendant
Gold Amulet
--------
Item Level: 81
--------
{ Fractured Crafted Modifier }
+20% to Maximum Quality — Unscalable Value
{ Fractured Desecrated Modifier }
+50 to Spirit
{ Fractured Modifier }
49% increased Armour`;

    const parsedStandalone = parsePoe2Item(standaloneHeaders);
    expect(parsedStandalone.fractured).toBe(true);
    expect(parsedStandalone.craftedMods).toEqual(["+20% to Maximum Quality"]);
    expect(parsedStandalone.desecrated).toEqual(["+50 to Spirit"]);
    expect(parsedStandalone.fracturedMods).toEqual([
      "+20% to Maximum Quality",
      "+50 to Spirit",
      "49% increased Armour",
    ]);

    const pobRaw = `Rarity: RARE
Brimstone Pendant
Gold Amulet
Unique ID: cb6a510443f2ae5aedf5e02bfd165f2e57a3fc698a8fddcb3a095527e1dfc22c
Crafted: true
Prefix: {desecrated}{range:1}IncreasedSpirit5
Prefix: {fractured}{range:0.8}IncreasedPhysicalDamageReductionRatingPercent7
Prefix: None
Suffix: {range:0.5}GlobalMeleeSkillGemLevel3
Suffix: {range:0.25}CriticalStrikeChance5
Suffix: {range:0}ChaosResist5
Catalyst: Reaver
CatalystQuality: 40
Item Level: 81
LevelReq: 60
Implicits: 2
{enchant}Allocates Zarokh's Gift
{tags:drop}{range:0.875}(12-20)% increased Rarity of Items found
{tags:defences,armour}{prefix}{fractured}{range:0.8}(45-50)% increased Armour
{prefix}{desecrated}{range:1}+(47-50) to Spirit
{tags:attack}{suffix}+3 to Level of all Melee Skills
{tags:critical}{suffix}{range:0.25}(30-34)% increased Critical Hit Chance
{tags:chaos_resistance,chaos,resistance}{suffix}{range:0}+(20-23)% to Chaos Resistance
{prefix}{fractured}{custom}20% to Maximum Quality`;

    const parsedPob = parsePoe2Item(pobRaw);
    expect(parsedPob.fractured).toBe(true);
    expect(parsedPob.fracturedMods).toEqual([
      "(45-50)% increased Armour",
      "20% to Maximum Quality",
    ]);
    expect(parsedPob.desecrated).toEqual(["+(47-50) to Spirit"]);
    expect(parsedPob.affixHints).toEqual({
      "(45-50)% increased Armour": { side: "prefix" },
      "+(47-50) to Spirit": { side: "prefix" },
      "20% to Maximum Quality": { side: "prefix" },
      "+3 to Level of all Melee Skills": { side: "suffix" },
      "(30-34)% increased Critical Hit Chance": { side: "suffix" },
      "+(20-23)% to Chaos Resistance": { side: "suffix" },
    });

    const pool = resolveBundledModPool("Gold Amulet")!;
    const state = itemStateFromText(pobRaw, { pool });
    expect(state.mods.filter((m) => m.side === "prefix")).toHaveLength(3);
    expect(state.mods.filter((m) => m.side === "suffix")).toHaveLength(3);
    expect(state.mods.filter((m) => m.side === "unknown")).toHaveLength(0);

    const advice = adviseMidCraft({
      item_text: pobRaw,
      pool,
      targets: ["+3 to Level of all Melee Skills", "Spirit"],
    });
    expect(advice.open_prefixes).toBe(0);
    expect(advice.open_suffixes).toBe(0);
    expect(advice.rare_open_prefixes).toBe(0);
    expect(advice.rare_open_suffixes).toBe(0);
  });
});
