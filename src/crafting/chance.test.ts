import { describe, expect, it } from "vitest";
import { checkPoe2Copy } from "../knowledge/glossary.js";
import { computeAuxiliaryFinisherSteps, computeChanceOrbEv } from "./chance.js";

describe("PoE 2 Orb of Chance & Omen of Chance EV model", () => {
  it("computes expected attempts, bases consumed, and craft-vs-buy for plain chancing", () => {
    // Base 5 ex, Chance 15 ex, p = 0.02 (50 expected attempts & 50 bases consumed) -> 50 * 20 = 1000 ex
    const res = computeChanceOrbEv({
      baseCostEx: 5,
      chanceOrbEx: 15,
      hitProb: 0.02,
      uniqueName: "Headhunter",
      uniqueMarketEx: 1300,
    });

    expect(res.isCommunityEstimate).toBe(true);
    expect(res.provenance).toBe("community_estimate");
    expect(res.plain.expectedAttempts).toBeCloseTo(50, 6);
    expect(res.plain.expectedBasesConsumed).toBeCloseTo(50, 6);
    expect(res.plain.totalEvEx).toBeCloseTo(1000, 6);
    expect(res.recommendedMode).toBe("plain");
    expect(res.bestEvEx).toBeCloseTo(1000, 6);
    expect(res.beatsMarket).toBe(true);
    expect(res.savingsVsMarketEx).toBeCloseTo(300, 6);
    expect(res.craftVsBuy).toBe("CRAFT");
    expect(checkPoe2Copy(res.mechanicsNote).ok).toBe(true);
  });

  it("compares plain Orb of Chance vs Omen of Chance (break-even = destroyProb * baseCost)", () => {
    // Cheap base (5 ex) vs expensive Omen of Chance (60 ex): plain wins (break-even 0.99 * 5 = 4.95 ex)
    const cheapBase = computeChanceOrbEv({
      baseCostEx: 5,
      chanceOrbEx: 15,
      omenOfChanceEx: 60,
      hitProb: 0.01,
      uniqueName: "Astramentis",
      uniqueMarketEx: 1500,
      isCommunityEstimate: false,
    });
    expect(cheapBase.isCommunityEstimate).toBe(false);
    expect(cheapBase.provenance).toBe("exact");
    expect(cheapBase.omenBreakEvenMaxEx).toBeCloseTo(4.95, 6);
    expect(cheapBase.omenBeatsPlain).toBe(false);
    expect(cheapBase.recommendedMode).toBe("plain");
    expect(cheapBase.plain.totalEvEx).toBeCloseTo(2000, 6);
    expect(cheapBase.withOmen?.expectedBasesConsumed).toBeCloseTo(1, 6);
    expect(cheapBase.withOmen?.totalEvEx).toBeCloseTo(5 + 100 * (15 + 60), 6);
    expect(cheapBase.craftVsBuy).toBe("BUY");
    expect(cheapBase.beatsMarket).toBe(false);

    // Expensive base (300 ex) vs Omen of Chance (60 ex): Omen wins (break-even 0.95 * 300 = 285 ex)
    const expensiveBase = computeChanceOrbEv({
      baseCostEx: 300,
      chanceOrbEx: 15,
      omenOfChanceEx: 60,
      hitProb: 0.05,
      uniqueMarketEx: 1850,
    });
    expect(expensiveBase.omenBreakEvenMaxEx).toBeCloseTo(285, 6);
    expect(expensiveBase.omenBeatsPlain).toBe(true);
    expect(expensiveBase.recommendedMode).toBe("omen");
    // With Omen: 1 base (300 ex) + 20 * (15 + 60) = 1800 ex; without: 20 * 315 = 6300 ex
    expect(expensiveBase.withOmen?.totalEvEx).toBeCloseTo(1800, 6);
    expect(expensiveBase.plain.totalEvEx).toBeCloseTo(6300, 6);
    expect(expensiveBase.bestEvEx).toBeCloseTo(1800, 6);
    // 1800 vs 1850 is within 5% -> BORDERLINE
    expect(expensiveBase.craftVsBuy).toBe("BORDERLINE");
    expect(checkPoe2Copy(expensiveBase.mechanicsNote).ok).toBe(true);
  });

  it("handles zero hitProb and custom destroyProb cleanly", () => {
    const zeroHit = computeChanceOrbEv({
      baseCostEx: 10,
      chanceOrbEx: 15,
      omenOfChanceEx: 50,
      hitProb: 0,
      uniqueMarketEx: 500,
    });
    expect(zeroHit.plain.expectedAttempts).toBeNull();
    expect(zeroHit.plain.expectedBasesConsumed).toBeNull();
    expect(zeroHit.bestEvEx).toBeNull();
    expect(zeroHit.recommendedMode).toBe("impossible");
    expect(zeroHit.craftVsBuy).toBe("BUY");

    // Partial destroyProb (e.g. 0.70 destroy, 0.20 wrong unique, 0.10 target unique)
    const partial = computeChanceOrbEv({
      baseCostEx: 100,
      chanceOrbEx: 10,
      omenOfChanceEx: 40,
      hitProb: 0.1,
      destroyProb: 0.7,
    });
    // Plain consumes 1 / 0.1 = 10 bases; Omen prevents 0.7 destroys so consumes 1 + 0.2/0.1 = 3 bases
    expect(partial.plain.expectedBasesConsumed).toBeCloseTo(10, 6);
    expect(partial.withOmen?.expectedBasesConsumed).toBeCloseTo(3, 6);
    expect(partial.omenBreakEvenMaxEx).toBeCloseTo(70, 6);
    expect(partial.omenBeatsPlain).toBe(true);
  });
});

describe("PoE 2 auxiliary socket, quality, and Liquid Emotion finishers", () => {
  it("computes Artificer's Orb sockets and Quality up to 20% standard on Body Armours and Martial Weapons", () => {
    const body = computeAuxiliaryFinisherSteps({
      itemClass: "Body Armours (INT)",
      currentSockets: 0,
      currentQuality: 0,
      artificerOrbEx: 3,
      qualityOrbEx: 0.5,
    });

    expect(body.canonicalClass).toBe("Body Armours");
    expect(body.sockets.standardMaxSockets).toBe(2);
    expect(body.sockets.artificerOrbsNeeded).toBe(2);
    expect(body.sockets.costEx).toBe(6);
    expect(body.quality.currencyName).toBe("Armourer's Scrap");
    expect(body.quality.orbsNeeded).toBe(20);
    expect(body.quality.costEx).toBe(10);
    expect(body.totalCostEx).toBe(16);
    expect(body.steps.map((s) => s.kind)).toEqual(["quality", "sockets"]);
    for (const note of [...body.notes, ...body.warnings, ...body.steps.map((s) => s.detail)]) {
      expect(checkPoe2Copy(note).ok).toBe(true);
    }

    const wand = computeAuxiliaryFinisherSteps({
      itemClass: "Wands",
      currentSockets: 0,
      currentQuality: 12,
      artificerOrbEx: 3,
      qualityOrbEx: 2,
    });
    expect(wand.sockets.standardMaxSockets).toBe(1);
    expect(wand.sockets.artificerOrbsNeeded).toBe(1);
    expect(wand.quality.currencyName).toBe("Arcanist's Etcher");
    expect(wand.quality.orbsNeeded).toBe(8);
    expect(wand.totalCostEx).toBe(19);

    const bow = computeAuxiliaryFinisherSteps({
      itemClass: "Bows",
      currentSockets: 1,
      currentQuality: 20,
      artificerOrbEx: 3,
      qualityOrbEx: 1,
    });
    expect(bow.sockets.standardMaxSockets).toBe(2);
    expect(bow.sockets.artificerOrbsNeeded).toBe(1);
    expect(bow.quality.currencyName).toBe("Blacksmith's Whetstone");
    expect(bow.quality.orbsNeeded).toBe(0);
  });

  it("caps standard quality orbs at 20% and flags >20% quality or exceptional sockets cleanly", () => {
    const exceptionalGloves = computeAuxiliaryFinisherSteps({
      itemClass: "Gloves",
      currentSockets: 1,
      maxSockets: 2,
      currentQuality: 0,
      targetQuality: 30,
      artificerOrbEx: 4,
      qualityOrbEx: 1,
    });

    expect(exceptionalGloves.sockets.standardMaxSockets).toBe(1);
    expect(exceptionalGloves.sockets.artificerOrbsNeeded).toBe(0);
    expect(exceptionalGloves.sockets.requiresExceptionalOrCorruption).toBe(true);
    expect(exceptionalGloves.quality.achievableWithOrbsQuality).toBe(20);
    expect(exceptionalGloves.quality.orbsNeeded).toBe(20);
    expect(exceptionalGloves.quality.exceedsStandardCap).toBe(true);
    expect(exceptionalGloves.warnings.some((w) => /Essence of the Breach/i.test(w))).toBe(true);
    expect(exceptionalGloves.warnings.some((w) => /Exceptional base drop or Vaal Orb/i.test(w))).toBe(true);

    const overCap = computeAuxiliaryFinisherSteps({
      itemClass: "Bows",
      targetQuality: 65,
    });
    expect(overCap.quality.targetQuality).toBe(50);
    expect(overCap.warnings.some((w) => /hard Quality cap of 50%/i.test(w))).toBe(true);
  });

  it("resolves Jewel Liquid Emotions from bundled emotions-1.0.json and validates Time-Lost / Diamond edge cases", () => {
    const sapphireFear = computeAuxiliaryFinisherSteps({
      itemClass: "Sapphire",
      isJewel: true,
      liquidEmotionName: "Concentrated Liquid Fear",
      liquidEmotionEx: 55,
    });

    expect(sapphireFear.isJewel).toBe(true);
    expect(sapphireFear.sockets.standardMaxSockets).toBe(0);
    expect(sapphireFear.liquidEmotion?.name).toBe("Concentrated Liquid Fear");
    expect(sapphireFear.liquidEmotion?.radiusJewel).toBe(false);
    expect(sapphireFear.liquidEmotion?.forcedSides).toEqual([
      { side: "Suffix", modKey: "JewelCriticalDamage" },
    ]);
    expect(sapphireFear.totalCostEx).toBe(55);
    expect(sapphireFear.steps).toHaveLength(1);
    for (const note of [...sapphireFear.notes, ...sapphireFear.warnings, ...sapphireFear.steps.map((s) => s.detail)]) {
      expect(checkPoe2Copy(note).ok).toBe(true);
    }

    const timeLostContempt = computeAuxiliaryFinisherSteps({
      itemClass: "Time-Lost Emerald",
      liquidEmotionName: "Ancient Potent Liquid Contempt",
      liquidEmotionEx: 320,
    });
    expect(timeLostContempt.isJewel).toBe(true);
    expect(timeLostContempt.liquidEmotion?.radiusJewel).toBe(true);
    expect(timeLostContempt.liquidEmotion?.isFracturedMod100).toBe(true);
    expect(timeLostContempt.notes.some((n) => /Fractured/i.test(n))).toBe(true);

    const diamondNoMapping = computeAuxiliaryFinisherSteps({
      itemClass: "Diamond",
      liquidEmotionName: "Liquid Disgust",
      maxSockets: 1,
      targetQuality: 20,
    });
    expect(diamondNoMapping.warnings.some((w) => /no deterministic mod mapping for Diamond/i.test(w))).toBe(true);
    expect(diamondNoMapping.warnings.some((w) => /cannot take Artificer's Orbs/i.test(w))).toBe(true);
    expect(diamondNoMapping.warnings.some((w) => /do not accept/i.test(w))).toBe(true);
  });
});
