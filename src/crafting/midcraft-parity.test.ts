import { describe, expect, it } from "vitest";
import { ALLOY_CATALOG_1_0 } from "../data/alloys-1.0.js";
import { resolveBundledModPool } from "../data/pools.js";
import { checkPoe2Copy } from "../knowledge/glossary.js";
import { guardMidCraft } from "./guard.js";
import { adviseMidCraft } from "./midcraft.js";

function assertCleanCopyAndGuard(itemText: string, pool: NonNullable<ReturnType<typeof resolveBundledModPool>>, res: ReturnType<typeof adviseMidCraft>) {
  const guarded = guardMidCraft(itemText, pool, undefined, res);
  expect(guarded.blocked_alternatives ?? []).toEqual([]);
  expect(guarded.validation.recommended.status).not.toBe("blocked");
  const allCopy = [
    res.recommended_action,
    res.collateral_risk,
    ...(res.strategic_notes ?? []),
    ...res.alternatives.flatMap((a) => [a.action, a.risk]),
  ].join("\n");
  expect(checkPoe2Copy(allCopy)).toEqual({ ok: true, issues: [] });
  const actionCopy = [res.recommended_action, ...res.alternatives.map((a) => a.action)].join("\n");
  expect(actionCopy).not.toMatch(/Coronation|Sinistral Alchemy|Dextral Alchemy|Greater Annulment|Homogenising|Omen of Chaotic/i);
}

describe("PoE2 1.0 Mid-Craft Parity (Wave 1D)", () => {
  it("1. Normal base openings: emits Greater (lvl >= 44) and Perfect (lvl >= 70) Orb of Transmutation alongside plain Transmute, respecting ilvl and prices", () => {
    const bowPool = resolveBundledModPool("Warmonger Bow")!;
    const normalHigh = `Item Class: Bows
Rarity: Normal
Warmonger Bow
--------
Item Level: 82`;

    const highAdv = adviseMidCraft({
      item_text: normalHigh,
      pool: bowPool,
      targets: ["T1 % phys"],
      prices: { transmuteEx: 0.2, greaterTransmuteEx: 1.5, perfectTransmuteEx: 6 },
    });

    const plain = highAdv.alternatives.find((a) => a.action.startsWith("Orb of Transmutation ("));
    const greater = highAdv.alternatives.find((a) => a.action.startsWith("Greater Orb of Transmutation"));
    const perfect = highAdv.alternatives.find((a) => a.action.startsWith("Perfect Orb of Transmutation"));

    expect(plain).toBeDefined();
    expect(greater).toBeDefined();
    expect(perfect).toBeDefined();
    expect(greater!.action).toContain("lvl >= 44");
    expect(perfect!.action).toContain("lvl >= 70");
    expect(greater!.cost_exalted).toBe(1.5);
    expect(perfect!.cost_exalted).toBe(6);
    expect(greater!.hit_prob).toBeGreaterThan(plain!.hit_prob);
    expect(perfect!.hit_prob).toBeGreaterThan(greater!.hit_prob);
    assertCleanCopyAndGuard(normalHigh, bowPool, highAdv);

    // ilvl 50 normal base allows Greater (>= 44) on T4 % phys (ilvl 46) but NOT Perfect (>= 70)
    const normalMid = `Item Class: Bows
Rarity: Normal
Warmonger Bow
--------
Item Level: 50`;
    const midAdv = adviseMidCraft({
      item_text: normalMid,
      pool: bowPool,
      targets: ["T4 % phys"],
    });
    expect(midAdv.alternatives.some((a) => a.action.startsWith("Greater Orb of Transmutation"))).toBe(true);
    expect(midAdv.alternatives.some((a) => a.action.startsWith("Perfect Orb of Transmutation"))).toBe(false);
    assertCleanCopyAndGuard(normalMid, bowPool, midAdv);

    // ilvl 30 normal base allows neither Greater (>= 44) nor Perfect (>= 70)
    const normalLow = `Item Class: Bows
Rarity: Normal
Warmonger Bow
--------
Item Level: 30`;
    const lowAdv = adviseMidCraft({
      item_text: normalLow,
      pool: bowPool,
      targets: ["#% increased Physical Damage"],
    });
    expect(lowAdv.alternatives.some((a) => a.action.startsWith("Greater Orb of Transmutation"))).toBe(false);
    expect(lowAdv.alternatives.some((a) => a.action.startsWith("Perfect Orb of Transmutation"))).toBe(false);
  });

  it("2. Magic base openings: emits Greater (lvl >= 44) and Perfect (lvl >= 70) Orb of Augmentation on 1-mod Magic items", () => {
    const bowPool = resolveBundledModPool("Warmonger Bow")!;
    const magicOneMod = `Item Class: Bows
Rarity: Magic
Merciless Warmonger Bow
--------
Item Level: 82
--------
174% increased Physical Damage`;

    // T1 Critical Hit Chance on Bows is ilvl 73, so both Greater (>= 44) and Perfect (>= 70) boost odds
    const adv = adviseMidCraft({
      item_text: magicOneMod,
      pool: bowPool,
      targets: ["T1 % phys", "T1 #% increased Critical Hit Chance"],
      prices: { augmentEx: 0.5, greaterAugmentEx: 2.5, perfectAugmentEx: 9 },
    });

    const plainAug = adv.alternatives.find((a) => a.action.startsWith("Orb of Augmentation"));
    const greaterAug = adv.alternatives.find((a) => a.action.startsWith("Greater Orb of Augmentation"));
    const perfectAug = adv.alternatives.find((a) => a.action.startsWith("Perfect Orb of Augmentation"));

    expect(plainAug).toBeDefined();
    expect(greaterAug).toBeDefined();
    expect(perfectAug).toBeDefined();
    expect(greaterAug!.action).toContain("lvl >= 44");
    expect(perfectAug!.action).toContain("lvl >= 70");
    expect(greaterAug!.cost_exalted).toBe(2.5);
    expect(perfectAug!.cost_exalted).toBe(9);
    expect(greaterAug!.hit_prob).toBeGreaterThan(plainAug!.hit_prob);
    expect(perfectAug!.hit_prob).toBeGreaterThan(greaterAug!.hit_prob);
    assertCleanCopyAndGuard(magicOneMod, bowPool, adv);

    // Low-ilvl cap: T1 Attack Speed on Bows is ilvl 37 (< 44), so Greater/Perfect Aug cannot roll it
    const lowCapAdv = adviseMidCraft({
      item_text: magicOneMod,
      pool: bowPool,
      targets: ["T1 % phys", "T1 Attack Speed"],
    });
    expect(lowCapAdv.alternatives.some((a) => a.action.startsWith("Greater Orb of Augmentation"))).toBe(false);
    expect(lowCapAdv.alternatives.some((a) => a.action.startsWith("Perfect Orb of Augmentation"))).toBe(false);

    // ilvl 55 Magic base allows Greater (>= 44) on T3 Critical Hit Chance (ilvl 44) but NOT Perfect (>= 70)
    const magicIlvl55 = `Item Class: Bows
Rarity: Magic
Heavy Warmonger Bow
--------
Item Level: 55
--------
95% increased Physical Damage`;
    const adv55 = adviseMidCraft({
      item_text: magicIlvl55,
      pool: bowPool,
      targets: ["#% increased Physical Damage", "T3 #% increased Critical Hit Chance"],
    });
    expect(adv55.alternatives.some((a) => a.action.startsWith("Greater Orb of Augmentation"))).toBe(true);
    expect(adv55.alternatives.some((a) => a.action.startsWith("Perfect Orb of Augmentation"))).toBe(false);

    // Full 2-mod Magic item must NOT emit Augmentation
    const magicTwoMod = `Item Class: Bows
Rarity: Magic
Merciless Warmonger Bow of Celebration
--------
Item Level: 82
--------
174% increased Physical Damage
25% increased Attack Speed`;
    const fullMagicAdv = adviseMidCraft({
      item_text: magicTwoMod,
      pool: bowPool,
      targets: ["T1 % phys", "T1 Attack Speed", "T1 flat phys"],
    });
    expect(fullMagicAdv.alternatives.some((a) => /Orb of Augmentation/i.test(a.action))).toBe(false);
  });

  it("3. Omen of Greater Exaltation (double-slam) on Rare bases with >= 2 open slots (and omitted with < 2 open slots)", () => {
    const bowPool = resolveBundledModPool("Warmonger Bow")!;
    const twoModRare = `Item Class: Bows
Rarity: Rare
Viper Mark
Warmonger Bow
--------
Item Level: 82
--------
174% increased Physical Damage
25% increased Attack Speed`;

    const adv = adviseMidCraft({
      item_text: twoModRare,
      pool: bowPool,
      targets: ["T1 % phys", "T1 Attack Speed", "T1 flat phys"],
    });

    const singleExalt = adv.alternatives.find((a) => a.action === "Exalted Orb slam");
    const singleGreater = adv.alternatives.find((a) => a.action === "Greater Exalted Orb (lvl >= 35)");
    const singlePerfect = adv.alternatives.find((a) => a.action === "Perfect Exalted Orb (lvl >= 50)");
    const doubleExalt = adv.alternatives.find((a) => a.action === "Omen of Greater Exaltation + Exalted Orb");
    const doubleGreater = adv.alternatives.find((a) => a.action === "Omen of Greater Exaltation + Greater Exalted Orb (lvl >= 35)");
    const doublePerfect = adv.alternatives.find((a) => a.action === "Omen of Greater Exaltation + Perfect Exalted Orb (lvl >= 50)");

    expect(doubleExalt).toBeDefined();
    expect(doubleGreater).toBeDefined();
    expect(doublePerfect).toBeDefined();
    expect(doubleExalt!.hit_prob).toBeGreaterThan(singleExalt!.hit_prob);
    expect(doubleGreater!.hit_prob).toBeGreaterThan(singleGreater!.hit_prob);
    expect(doublePerfect!.hit_prob).toBeGreaterThan(singlePerfect!.hit_prob);
    assertCleanCopyAndGuard(twoModRare, bowPool, adv);

    // 5-mod Rare (only 1 open slot) must NOT emit Omen of Greater Exaltation
    const fiveModRare = `Item Class: Bows
Rarity: Rare
Viper Mark
Warmonger Bow
--------
Item Level: 82
--------
174% increased Physical Damage
Adds 15 to 30 Cold Damage
25% increased Attack Speed
+30 to Accuracy Rating
+15 to Dexterity`;
    const advOneOpen = adviseMidCraft({
      item_text: fiveModRare,
      pool: bowPool,
      targets: ["T1 % phys", "T1 Attack Speed", "T1 flat phys"],
    });
    expect(advOneOpen.alternatives.some((a) => /Omen of Greater Exaltation/i.test(a.action))).toBe(false);
  });

  it("4. Supports all 13 Verisium Remnant Alloys from alloys-1.0.ts while respecting 1 / 2 (Astrid's Creativity) crafted mod cap", () => {
    const swordPool = resolveBundledModPool("Khanda")!;
    const swordRare = `Item Class: Two Hand Swords
Rarity: Rare
Ashfall Edge
Khanda
--------
Sockets: S S
--------
Item Level: 82
--------
174% increased Physical Damage
+28 to Strength`;

    for (const alloy of ALLOY_CATALOG_1_0) {
      const adv = adviseMidCraft({
        item_text: swordRare,
        pool: swordPool,
        targets: ["#% increased Physical Damage", alloy.name],
      });
      expect(
        adv.alternatives.some((a) => a.action.includes(alloy.name)),
        `Expected ${alloy.name} candidate`,
      ).toBe(true);
      assertCleanCopyAndGuard(swordRare, swordPool, adv);
    }

    // Celestial Alloy matches Martial Weapon Critical Hit Chance (5-8%), blocks 2nd crafted mod without Astrid, allows with Astrid
    const celestialAdv = adviseMidCraft({
      item_text: swordRare,
      pool: swordPool,
      targets: ["#% increased Physical Damage", "#% increased Critical Hit Chance"],
    });
    expect(celestialAdv.alternatives.some((a) => /Celestial Alloy/i.test(a.action))).toBe(true);

    const swordOneCrafted = `Item Class: Two Hand Swords
Rarity: Rare
Ashfall Edge
Khanda
--------
Sockets: S S
--------
Item Level: 82
--------
174% increased Physical Damage
+3 to Level of all Attack Skills (crafted)
+28 to Strength`;
    const blockedAlloy = adviseMidCraft({
      item_text: swordOneCrafted,
      pool: swordPool,
      targets: ["#% increased Physical Damage", "#% increased Critical Hit Chance"],
    });
    expect(blockedAlloy.alternatives.some((a) => /Celestial Alloy/i.test(a.action))).toBe(false);
    expect(blockedAlloy.strategic_notes?.some((n) => /Celestial Alloy.*Astrid's Creativity/i.test(n))).toBe(true);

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
174% increased Physical Damage
+3 to Level of all Attack Skills (crafted)
+28 to Strength`;
    const astridAlloy = adviseMidCraft({
      item_text: swordWithAstrid,
      pool: swordPool,
      targets: ["#% increased Physical Damage", "#% increased Critical Hit Chance"],
    });
    expect(astridAlloy.alternatives.some((a) => /Celestial Alloy/i.test(a.action))).toBe(true);
    assertCleanCopyAndGuard(swordWithAstrid, swordPool, astridAlloy);
  });

  it("5. Flux Resistance Swap ranks #1 as a scored candidate (hit_prob: 1.0) instead of expensive Exalt/Annul", () => {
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

    const adv = adviseMidCraft({
      item_text: sixModBoots,
      pool: bootsPool,
      targets: [
        "35% increased Movement Speed",
        "+# to maximum Life",
        "+# to maximum Mana",
        "+#% to Cold Resistance",
        "+#% to Lightning Resistance",
      ],
      prices: { cracklingFluxEx: 9 },
    });

    const fluxAlt = adv.alternatives.find((a) => /^Crackling Flux\b/i.test(a.action));
    expect(fluxAlt).toBeDefined();
    expect(fluxAlt!.hit_prob).toBe(1);
    expect(fluxAlt!.cost_exalted).toBe(9);
    expect(adv.recommended_action).toMatch(/^Crackling Flux\b/i);
    expect(adv.next_step_hit_prob).toBe(1);
    assertCleanCopyAndGuard(sixModBoots, bootsPool, adv);
  });

  it("6. Active Fracturing Orb candidate: emitted at >= 4 non-Desecrated mods with keeper (1-in-4 = 25%), blocked at <= 3 non-Desecrated mods", () => {
    const bowPool = resolveBundledModPool("Warmonger Bow")!;
    const fourNonDesBow = `Item Class: Bows
Rarity: Rare
Blight Piercer
Warmonger Bow
--------
Item Level: 82
--------
174% increased Physical Damage
+25 to Accuracy Rating
+14 to Intelligence
Gain 12 Life per enemy killed`;

    const adv4 = adviseMidCraft({
      item_text: fourNonDesBow,
      pool: bowPool,
      targets: ["T1 % phys", "T1 flat phys", "T1 Attack Speed"],
      prices: { fracturingOrbEx: 280 },
    });

    const fracAlt = adv4.alternatives.find((a) => a.action.startsWith("Fracturing Orb"));
    expect(fracAlt).toBeDefined();
    expect(fracAlt!.hit_prob).toBeCloseTo(0.25, 4);
    expect(fracAlt!.cost_exalted).toBe(280);
    expect(fracAlt!.risk).toMatch(/permanently/i);
    expect(fracAlt!.risk).toMatch(/cannot be undone/i);
    assertCleanCopyAndGuard(fourNonDesBow, bowPool, adv4);

    // 3 non-Desecrated + 1 Desecrated = only 3 fracturable mods -> MUST NOT emit Fracturing Orb
    const threeNonDesPlusDes = `Item Class: Bows
Rarity: Rare
Blight Piercer
Warmonger Bow
--------
Item Level: 82
--------
174% increased Physical Damage
+25 to Accuracy Rating
+14 to Intelligence
Adds 40 to 60 Cold Damage (desecrated)`;
    const adv3 = adviseMidCraft({
      item_text: threeNonDesPlusDes,
      pool: bowPool,
      targets: ["T1 % phys", "T1 flat phys", "T1 Attack Speed"],
    });
    expect(adv3.alternatives.some((a) => a.action.startsWith("Fracturing Orb"))).toBe(false);
  });

  it("7. Abyssal Desecration Omens (Sovereign/Liege/Blackblooded on Weapons/Jewellery) and Omen of Putrefaction on full unwanted Rares", () => {
    // Omen of the Sovereign (Ulaman) / Omen of the Liege (Amanamu) / Omen of the Blackblooded (Kurgal) on Wand
    const wandPool = resolveBundledModPool("Siphoning Wand")!;
    const wandRaw = `Item Class: Wands
Rarity: Rare
Spite Branch
Siphoning Wand
--------
Item Level: 82
--------
+3 to Level of all Spell Skills
48% more Spell Damage
26% increased Cast Speed`;

    // AbyssModWandAmanamuPrefixIncreasedElementalDamage -> Omen of the Liege
    const liegeAdv = adviseMidCraft({
      item_text: wandRaw,
      pool: wandPool,
      targets: ["+3 spell skills", "48% more Spell Damage", "26% increased Cast Speed", "#% increased Elemental Damage"],
      prices: { liegeOmenEx: 30, preservedJawboneEx: 5 },
    });
    const liegeAlt = liegeAdv.alternatives.find((a) => /Omen of the Liege/i.test(a.action));
    expect(liegeAlt).toBeDefined();
    expect(liegeAlt!.action).toContain("Amanamu");
    expect(liegeAlt!.cost_exalted).toBeCloseTo(35, 2);
    expect(liegeAlt!.risk).toMatch(/estimated/i);
    expect(liegeAdv.strategic_notes?.some((n) => /Estimated Desecrated Odds/i.test(n))).toBe(true);
    assertCleanCopyAndGuard(wandRaw, wandPool, liegeAdv);

    // Armour (Boots) must NOT emit Weapon/Jewellery Lich omens (Sovereign/Liege/Blackblooded)
    const bootsPool = resolveBundledModPool("Sekhema Sandals")!;
    const bootsRaw = `Item Class: Boots
Rarity: Rare
Vengeance Track
Sekhema Sandals
--------
Item Level: 82
--------
35% increased Movement Speed
+60 to maximum Energy Shield
97% increased Energy Shield`;
    const bootsAdv = adviseMidCraft({
      item_text: bootsRaw,
      pool: bootsPool,
      targets: ["35% increased Movement Speed", "+# to maximum Energy Shield", "#% increased Energy Shield", "+#% to Cold and Chaos Resistances"],
    });
    expect(bootsAdv.alternatives.some((a) => /Omen of the (?:Sovereign|Liege|Blackblooded)/i.test(a.action))).toBe(false);

    // Omen of Putrefaction on a valid 3P/3S 6-mod bricked Rare full of unwanted mods
    const brickedBoots = `Item Class: Boots
Rarity: Rare
Junk Treads
Sekhema Sandals
--------
Item Level: 82
--------
+15 to maximum Life
+8 to maximum Mana
15% increased Energy Shield
+10 to Intelligence
+10 to Strength
+8% to Fire Resistance`;
    const putreAdv = adviseMidCraft({
      item_text: brickedBoots,
      pool: bootsPool,
      targets: ["35% increased Movement Speed", "+# to maximum Energy Shield", "+#% to Cold Resistance"],
      prices: { putrefactionEx: 240, preservedRibEx: 12 },
    });
    const putreAlt = putreAdv.alternatives.find((a) => /Omen of Putrefaction/i.test(a.action));
    expect(putreAlt).toBeDefined();
    expect(putreAlt!.cost_exalted).toBeCloseTo(252, 2);
    expect(putreAlt!.risk).toMatch(/Quality & Sockets BEFORE/i);
    expect(putreAlt!.risk).toMatch(/Corrupts/i);
    expect(putreAlt!.risk).toMatch(/community estimates/i);
    assertCleanCopyAndGuard(brickedBoots, bootsPool, putreAdv);
  });

  it("8. Endgame Finishers when all targets are hit: Divine roll tuning, Sanctification, Vaal/Corruption, and Hinekora's Lock", () => {
    const ringPool = resolveBundledModPool("Breach Ring")!;
    const finishedRingNeedsDivine = `Item Class: Rings
Rarity: Rare
Tempest Band
Breach Ring
--------
Item Level: 82
--------
+102 to maximum Life
+43% to Fire Resistance
+42% to Cold Resistance
+41% to Lightning Resistance`;

    // Target asks for +115 to maximum Life (above current +102, within T1 100-119 range) + high item value triggers Hinekora's Lock
    const finisherAdv = adviseMidCraft({
      item_text: finishedRingNeedsDivine,
      pool: ringPool,
      targets: ["+115 to maximum Life", "+#% to Fire Resistance", "+#% to Cold Resistance", "+#% to Lightning Resistance"],
      prices: { baseEx: 4000, lockEx: 2000, divineEx: 250, sanctificationEx: 200, vaalEx: 2, corruptionOmenEx: 15 },
    });

    expect(finisherAdv.missing_targets).toEqual([]);
    expect(finisherAdv.recommended_action).toMatch(/^Divine Orb/i);
    expect(finisherAdv.alternatives.some((a) => /^Divine Orb/i.test(a.action))).toBe(true);
    expect(finisherAdv.alternatives.some((a) => /^Omen of Sanctification \+ Divine Orb/i.test(a.action) && /Irreversible/i.test(a.risk))).toBe(true);
    expect(finisherAdv.alternatives.some((a) => /^Vaal Orb\b/i.test(a.action) && /Irreversible/i.test(a.risk))).toBe(true);
    expect(finisherAdv.alternatives.some((a) => /^Omen of Corruption \+ Vaal Orb/i.test(a.action))).toBe(true);
    expect(finisherAdv.alternatives.some((a) => /^Hinekora's Lock\b/i.test(a.action))).toBe(true);
    expect(finisherAdv.strategic_notes?.some((n) => /Hinekora's Lock Foresight/i.test(n))).toBe(true);
    assertCleanCopyAndGuard(finishedRingNeedsDivine, ringPool, finisherAdv);

    // When all numeric thresholds are met and lockEx exceeds estimated 4-T1 item value (~8624 ex),
    // keeps "All target mods hit!" and omits Hinekora's Lock while still offering other finishers
    const finishedRingNoDivine = adviseMidCraft({
      item_text: finishedRingNeedsDivine,
      pool: ringPool,
      targets: ["+# to maximum Life", "+#% to Fire Resistance", "+#% to Cold Resistance", "+#% to Lightning Resistance"],
      prices: { baseEx: 500, lockEx: 15000 },
    });
    expect(finishedRingNoDivine.recommended_action).toMatch(/^All target mods hit!/i);
    expect(finishedRingNoDivine.alternatives.some((a) => /^Omen of Sanctification \+ Divine Orb/i.test(a.action))).toBe(true);
    expect(finishedRingNoDivine.alternatives.some((a) => /^Vaal Orb\b/i.test(a.action))).toBe(true);
    expect(finishedRingNoDivine.alternatives.some((a) => /^Hinekora's Lock\b/i.test(a.action))).toBe(false);
    assertCleanCopyAndGuard(finishedRingNeedsDivine, ringPool, finishedRingNoDivine);

    // Corrupted Rare must emit zero finishers
    const corruptedRing = `${finishedRingNeedsDivine}
--------
Corrupted`;
    const corruptedAdv = adviseMidCraft({
      item_text: corruptedRing,
      pool: ringPool,
      targets: ["+115 to maximum Life"],
    });
    expect(corruptedAdv.alternatives).toEqual([]);
    expect(corruptedAdv.recommended_action).toMatch(/Corrupted/i);
  });
});
