import { describe, expect, it } from "vitest";
import { checkPoe2Copy } from "../knowledge/glossary.js";
import {
  applyLuckyRecombination,
  computeRecombinatorEv,
  estimateRecombinatorSuccessProb,
  suggestDonorSplit,
} from "./recombinator.js";

describe("PoE 2 Expedition Recombinator model", () => {
  it("marks weight-based probabilities as community estimates and scales inversely with rarity and mod count", () => {
    const commonTwo = estimateRecombinatorSuccessProb([
      { label: "T3 Life", weight: 2000, totalPoolWeight: 25000, side: "prefix", tier: 3 },
      { label: "T3 Fire Res", weight: 2000, totalPoolWeight: 25000, side: "suffix", tier: 3 },
    ]);
    const rareTwo = estimateRecombinatorSuccessProb([
      { label: "T1 % Physical", weight: 250, totalPoolWeight: 25000, side: "prefix", tier: 1 },
      { label: "T1 Flat Physical", weight: 250, totalPoolWeight: 25000, side: "prefix", tier: 1 },
    ]);
    const rareThree = estimateRecombinatorSuccessProb([
      { label: "T1 % Physical", weight: 250, totalPoolWeight: 25000, side: "prefix", tier: 1 },
      { label: "T1 Flat Physical", weight: 250, totalPoolWeight: 25000, side: "prefix", tier: 1 },
      { label: "T1 Attack Speed", weight: 400, totalPoolWeight: 25000, side: "suffix", tier: 1 },
    ]);

    expect(commonTwo.isCommunityEstimate).toBe(true);
    expect(commonTwo.provenance).toBe("community_estimate");
    expect(rareTwo.isCommunityEstimate).toBe(true);
    expect(rareTwo.provenance).toBe("community_estimate");

    expect(commonTwo.baseProb).toBeGreaterThan(rareTwo.baseProb);
    expect(rareTwo.baseProb).toBeGreaterThan(rareThree.baseProb);
    expect(rareThree.baseProb).toBeGreaterThan(0);
    expect(commonTwo.baseProb).toBeLessThan(1);
    expect(checkPoe2Copy(rareTwo.formulaNote).ok).toBe(true);
  });

  it("uses exact in-game UI overrideProb verbatim with isCommunityEstimate: false and applies Omen lucky roll", () => {
    const plain = estimateRecombinatorSuccessProb(
      [
        { label: "T1 % Physical", weight: 250, totalPoolWeight: 25000, side: "prefix", tier: 1 },
        { label: "T1 Flat Physical", weight: 250, totalPoolWeight: 25000, side: "prefix", tier: 1 },
      ],
      { overrideProb: 0.28 },
    );
    expect(plain.baseProb).toBe(0.28);
    expect(plain.effectiveProb).toBe(0.28);
    expect(plain.isCommunityEstimate).toBe(false);
    expect(plain.provenance).toBe("in_game_ui_override");

    const withOmen = estimateRecombinatorSuccessProb(
      [
        { label: "T1 % Physical", weight: 250, totalPoolWeight: 25000, side: "prefix", tier: 1 },
        { label: "T1 Flat Physical", weight: 250, totalPoolWeight: 25000, side: "prefix", tier: 1 },
      ],
      { overrideProb: 0.28, useOmenOfRecombination: true },
    );
    const expectedLucky = 1 - (1 - 0.28) ** 2;
    expect(withOmen.baseProb).toBe(0.28);
    expect(withOmen.effectiveProb).toBeCloseTo(expectedLucky, 6);
    expect(withOmen.isCommunityEstimate).toBe(false);
    expect(applyLuckyRecombination(0.25)).toBeCloseTo(0.4375, 6);
    expect(checkPoe2Copy(withOmen.formulaNote).ok).toBe(true);
  });

  it("handles empty or over-cap mod selections cleanly", () => {
    const empty = estimateRecombinatorSuccessProb([]);
    expect(empty.baseProb).toBe(0);
    expect(empty.effectiveProb).toBe(0);
    expect(empty.isCommunityEstimate).toBe(true);

    const fourPrefixes = estimateRecombinatorSuccessProb([
      { label: "P1", weight: 500, totalPoolWeight: 10000, side: "prefix" },
      { label: "P2", weight: 500, totalPoolWeight: 10000, side: "prefix" },
      { label: "P3", weight: 500, totalPoolWeight: 10000, side: "prefix" },
      { label: "P4", weight: 500, totalPoolWeight: 10000, side: "prefix" },
    ]);
    expect(fourPrefixes.baseProb).toBe(0);
    expect(fourPrefixes.warnings.some((w) => /3P\/3S/i.test(w))).toBe(true);
  });

  it("computes expected tries, attempt cost, Omen break-even, and single-base craft comparison", () => {
    // Base attempt cost = 100 + 100 + 10 = 210 ex; p = 0.25 -> plain EV = 840 ex.
    // Break-even omen max = 210 * (1 - 0.25) = 157.5 ex.
    // At omen = 80 ex: lucky p = 0.4375, attempt = 290, EV = 290 / 0.4375 = 662.86 ex < 840 ex -> Omen wins!
    const cheapOmen = computeRecombinatorEv({
      donorACostEx: 100,
      donorBCostEx: 100,
      artifactCostEx: 10,
      omenOfRecombinationEx: 80,
      successProb: 0.25,
      compareBothOmen: true,
      singleBaseEvEx: 900,
      isCommunityEstimate: false,
    });

    expect(cheapOmen.plain.expectedTries).toBeCloseTo(4, 6);
    expect(cheapOmen.plain.costPerAttemptEx).toBe(210);
    expect(cheapOmen.plain.totalEvEx).toBeCloseTo(840, 6);
    expect(cheapOmen.withOmen?.prob).toBeCloseTo(0.4375, 6);
    expect(cheapOmen.withOmen?.totalEvEx).toBeCloseTo(290 / 0.4375, 4);
    expect(cheapOmen.omenBreakEvenMaxEx).toBeCloseTo(157.5, 6);
    expect(cheapOmen.omenBeatsPlain).toBe(true);
    expect(cheapOmen.recommendedMode).toBe("omen");
    expect(cheapOmen.beatsSingleBase).toBe(true);
    expect(cheapOmen.recommendation).toBe("recombine_with_omen");
    expect(cheapOmen.isCommunityEstimate).toBe(false);
    expect(checkPoe2Copy(cheapOmen.lossNote).ok).toBe(true);

    // Expensive omen = 200 ex > 157.5 break-even -> plain beats omen, and singleBaseEvEx = 700 beats 840.
    const expensiveOmen = computeRecombinatorEv({
      donorACostEx: 100,
      donorBCostEx: 100,
      artifactCostEx: 10,
      omenOfRecombinationEx: 200,
      successProb: 0.25,
      compareBothOmen: true,
      singleBaseEvEx: 700,
    });
    expect(expensiveOmen.omenBeatsPlain).toBe(false);
    expect(expensiveOmen.recommendedMode).toBe("plain");
    expect(expensiveOmen.beatsSingleBase).toBe(false);
    expect(expensiveOmen.recommendation).toBe("single_base_craft");
    expect(expensiveOmen.isCommunityEstimate).toBe(true);
    expect(expensiveOmen.provenance).toBe("community_estimate");

    // Zero probability safety
    const zeroProb = computeRecombinatorEv({
      donorACostEx: 50,
      donorBCostEx: 50,
      successProb: 0,
      singleBaseEvEx: 400,
    });
    expect(zeroProb.expectedTries).toBeNull();
    expect(zeroProb.totalEvEx).toBeNull();
    expect(zeroProb.recommendedMode).toBe("impossible");
    expect(zeroProb.beatsSingleBase).toBe(false);
    expect(zeroProb.recommendation).toBe("single_base_craft");
  });

  it("evaluates cleanest 1+1 and 2+1 donor splits and isolates the most expensive chase mod", () => {
    const split2 = suggestDonorSplit(
      [
        { label: "T1 % Physical", side: "prefix", group: "LocalPhysPct", weight: 250, totalPoolWeight: 25000, tier: 1 },
        { label: "T1 Flat Physical", side: "prefix", group: "LocalAddedPhys", weight: 250, totalPoolWeight: 25000, tier: 1 },
      ],
      { donorACostEx: 60, donorBCostEx: 40, artifactCostEx: 5, overrideProb: 0.25 },
    );

    expect(split2.valid).toBe(true);
    expect(split2.isCommunityEstimate).toBe(false);
    expect(split2.recommendedSplit?.splitPattern).toBe("1+1");
    expect(split2.recommendedSplit?.donorAMods).toHaveLength(1);
    expect(split2.recommendedSplit?.donorBMods).toHaveLength(1);
    expect(split2.recommendedSplit?.ev.totalEvEx).toBeCloseTo((60 + 40 + 5) / 0.25, 6);

    const split3 = suggestDonorSplit(
      [
        { label: "T1 +3 Spell Skills", side: "prefix", group: "SpellLevel", weight: 100, totalPoolWeight: 20000, tier: 1, singleModDonorCostEx: 300 },
        { label: "T1 Cast Speed", side: "suffix", group: "CastSpeed", weight: 600, totalPoolWeight: 20000, tier: 1, singleModDonorCostEx: 20 },
        { label: "T1 Crit Chance", side: "suffix", group: "SpellCrit", weight: 600, totalPoolWeight: 20000, tier: 1, singleModDonorCostEx: 25 },
      ],
      { artifactCostEx: 10 },
    );

    expect(split3.valid).toBe(true);
    expect(split3.isCommunityEstimate).toBe(true);
    expect(split3.provenance).toBe("community_estimate");
    expect(split3.candidates).toHaveLength(3);
    expect(split3.recommendedSplit?.splitPattern).toBe("2+1");
    // Cleanest split pairs the two cheap suffixes [Cast Speed, Crit Chance] on Donor A and isolates +3 Spell Skills on Donor B.
    expect(split3.recommendedSplit?.donorBMods.map((m) => m.label)).toEqual(["T1 +3 Spell Skills"]);
    expect(split3.recommendedSplit?.donorAMods.map((m) => m.label)).toEqual([
      "T1 Cast Speed",
      "T1 Crit Chance",
    ]);
  });

  it("rejects exclusive group/family conflicts and affix slot overflows", () => {
    const sameGroup = suggestDonorSplit([
      { label: "T1 % Physical", side: "prefix", group: "LocalIncreasedPhysicalDamagePercent" },
      { label: "T2 % Physical", side: "prefix", group: "LocalIncreasedPhysicalDamagePercent" },
    ]);
    expect(sameGroup.valid).toBe(false);
    expect(sameGroup.validationErrors.some((e) => /exclusive mod group/i.test(e))).toBe(true);

    const sameFamily = suggestDonorSplit([
      { label: "+4 All Spell Skills", side: "prefix", group: "SpellAll", family: "increasesocketedgemlevel" },
      { label: "+5 Fire Spell Skills", side: "prefix", group: "SpellFire", family: "increasesocketedgemlevel" },
    ]);
    expect(sameFamily.valid).toBe(false);
    expect(sameFamily.validationErrors.some((e) => /exclusive mod family/i.test(e))).toBe(true);

    const tooManyPrefixes = suggestDonorSplit(
      [
        { label: "P1", side: "prefix", group: "G1" },
        { label: "P2", side: "prefix", group: "G2" },
        { label: "P3", side: "prefix", group: "G3" },
      ],
      { maxPrefixes: 2 },
    );
    expect(tooManyPrefixes.valid).toBe(false);
    expect(tooManyPrefixes.validationErrors.some((e) => /max prefixes/i.test(e))).toBe(true);
  });

  it("handles mismatched donor base types noting 50/50 base selection in PoE 2", () => {
    const mismatched = suggestDonorSplit(
      [
        { label: "T1 % Physical", side: "prefix", group: "G1", weight: 300, totalPoolWeight: 20000 },
        { label: "T1 Flat Physical", side: "prefix", group: "G2", weight: 300, totalPoolWeight: 20000 },
      ],
      {
        donorABaseType: "Warmonger Bow",
        donorBBaseType: "Gemini Bow",
        desiredBaseType: "Warmonger Bow",
        donorACostEx: 40,
        donorBCostEx: 40,
        overrideProb: 0.3,
      },
    );

    expect(mismatched.valid).toBe(true);
    expect(mismatched.baseMismatch.isMismatched).toBe(true);
    expect(mismatched.baseMismatch.baseSelectionProb).toBe(0.5);
    expect(mismatched.warnings.some((w) => /50\/50/.test(w))).toBe(true);
    expect(mismatched.recommendedSplit?.modSuccessProb).toBeCloseTo(0.3, 6);
    expect(mismatched.recommendedSplit?.effectiveProbAfterBaseSelection).toBeCloseTo(0.15, 6);
    expect(mismatched.recommendedSplit?.ev.expectedTries).toBeCloseTo(1 / 0.15, 4);
    expect(checkPoe2Copy(mismatched.baseMismatch.note).ok).toBe(true);
  });
});
