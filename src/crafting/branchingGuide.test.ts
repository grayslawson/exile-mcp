import { describe, expect, it } from "vitest";
import { resolveBundledModPool } from "../data/pools.js";
import {
  buildBranchingCraftGuide,
  buildIlvlSweetspotSummary,
  evaluateBuyVsCraftVerdict,
} from "./branchingGuide.js";
import { coachCraftWithBranchingGuide, runCraftCoach } from "./coach.js";
import type { CraftPlanResultExtended } from "./mdp.js";
import type { CraftItemState } from "./validate.js";

describe("Trust Wave T2: Branching Craft Guides & Buy-vs-Craft Truth Gate", () => {
  it("returns BUY_FINISHED with exact savings when finished market price < p50 * 0.95", () => {
    const verdict = evaluateBuyVsCraftVerdict({
      finishedItemMarketDiv: 12,
      p50Div: 20,
      p90Div: 42,
      bankrollDiv: 100,
    });
    expect(verdict.recommendation).toBe("BUY_FINISHED");
    expect(verdict.savingsVsP50Div).toBe(8);
    expect(verdict.summary).toMatch(/Buy finished for 12 div instead of crafting/i);
    expect(verdict.summary).toMatch(/p50 20 div/i);
    expect(verdict.summary).toMatch(/p90 42 div/i);
    expect(verdict.summary).not.toMatch(/\bthe Divine\b|\bagainst the Divine\b|\bDivines\b/);
  });

  it("returns CRAFT_WITH_BANKROLL_WARNING when bankroll < p90 and MARKET_UNKNOWN when comp is omitted", () => {
    const warned = evaluateBuyVsCraftVerdict({
      finishedItemMarketDiv: 25,
      p50Div: 18,
      p90Div: 40,
      bankrollDiv: 22,
    });
    expect(warned.recommendation).toBe("CRAFT_WITH_BANKROLL_WARNING");
    expect(warned.summary).toMatch(/22 div/i);
    expect(warned.summary).toMatch(/p90.*40 div/i);

    const unknown = evaluateBuyVsCraftVerdict({
      p50Div: 10,
      p90Div: 24,
    });
    expect(unknown.recommendation).toBe("MARKET_UNKNOWN");
    expect(unknown.summary).toMatch(/Trade2/i);
  });

  it("returns CRAFT verdict and surfaces exact ilvl sweetspot dodging high-ilvl mod dilution", () => {
    const ringPool = resolveBundledModPool("Rings")!;
    const sweetspot = buildIlvlSweetspotSummary({
      pool: ringPool,
      targets: ["maximum Life"],
      requestedIlvl: 82,
    });
    expect(sweetspot.bestIlvl).toBeGreaterThanOrEqual(1);
    expect(sweetspot.compareIlvl).toBeGreaterThanOrEqual(sweetspot.bestIlvl);
    if (sweetspot.bestIlvl < sweetspot.compareIlvl) {
      expect(sweetspot.addedPoolWeightAboveBest).toBeGreaterThan(0);
      expect(sweetspot.dodgedHighIlvlMods.length).toBeGreaterThan(0);
      expect(sweetspot.note).toMatch(/dodges \d+ unwanted mod group/i);
    }

    const fakePlan: CraftPlanResultExtended = {
      base: ringPool.itemClass,
      ilvl: 82,
      targets: ["maximum Life", "Fire Resistance"],
      reachable: true,
      starting_rarity: "normal",
      recommended_strategy: "Orb of Alchemy -> Exalted Orb",
      steps: [
        {
          step: 1,
          action: "Orb of Alchemy -> Exalted Orb",
          cost_exalted: 2.42,
          hit_prob: 0.25,
          notes: "Setup and roll target",
        },
      ],
      expected_cost_exalted: 500,
      p10_exalted: 200,
      p50_exalted: 400,
      p80_exalted: 700,
      p95_exalted: 1100,
      buy_exalted: 2660,
      bailout_exalted: 700,
      trade_vs_craft: "CRAFT",
      sims: 500,
      provenance: "test fixture",
      prices_used: { baseEx: 15 },
    };

    const guide = buildBranchingCraftGuide({
      pool: ringPool,
      ilvl: 82,
      targets: ["maximum Life", "Fire Resistance"],
      plan: fakePlan,
      finishedItemMarketDiv: 10,
      bankrollDiv: 50,
      exPerDiv: 266,
      exPerDivSource: "live_exchange",
      prices: { baseEx: 15, alchemyEx: 1.42, exaltEx: 1 },
    });

    expect(guide.buyVsCraft.recommendation).toBe("CRAFT");
    expect(guide.priceSource).toBe("live_exchange");
    expect(guide.steps).toHaveLength(1);
    expect(guide.steps[0]!.pHit).toBeCloseTo(0.25, 4);
    expect(guide.steps[0]!.expectedAttempts).toBe(4);
    expect(guide.steps[0]!.cumulativeP90Div).toBeGreaterThanOrEqual(guide.steps[0]!.cumulativeP50Div);
    expect(guide.validation.allStepsLegal).toBe(true);
    expect(guide.validation.nonCatalogItems).toEqual([]);
    expect(guide.validation.removedPoe1ItemsFound).toEqual([]);
  });

  it("blocks Omen of Whittling when keeper mod is lowest modLevel and routes brick recovery to Omen of Sinistral Annulment", () => {
    const ringPool = resolveBundledModPool("Rings")!;
    const currentItem: CraftItemState = {
      itemClass: "Rings",
      baseType: "Ruby Ring",
      ilvl: 82,
      rarity: "rare",
      mods: [
        { text: "+35% to Fire Resistance", side: "suffix", tier: 2, modLevel: 20, keep: true },
        { text: "+12 to maximum Mana", side: "prefix", tier: 8, modLevel: 54 },
      ],
    };

    const fakePlan: CraftPlanResultExtended = {
      base: "Rings",
      ilvl: 82,
      targets: ["Fire Resistance", "maximum Life"],
      reachable: true,
      starting_rarity: "rare",
      recommended_strategy: "Exalted Orb + Omen of Sinistral Exaltation",
      steps: [
        {
          step: 1,
          action: "Exalted Orb + Omen of Sinistral Exaltation",
          cost_exalted: 13.32,
          hit_prob: 0.1,
          notes: "Slam prefix",
        },
      ],
      expected_cost_exalted: 133,
      p10_exalted: 26,
      p50_exalted: 93,
      p80_exalted: 213,
      p95_exalted: 386,
      buy_exalted: null,
      bailout_exalted: 213,
      trade_vs_craft: "UNPRICED",
      sims: 500,
      provenance: "test fixture",
      prices_used: { baseEx: 15 },
    };

    const guide = buildBranchingCraftGuide({
      pool: ringPool,
      ilvl: 82,
      targets: ["Fire Resistance", "maximum Life"],
      plan: fakePlan,
      currentItem,
      partialHitResaleEx: 120,
    });

    const step = guide.steps[0]!;
    expect(step.branches.whittlingSafe).toBe(false);
    expect(step.branches.whittlingBlockedReason).toMatch(/unique lowest|guaranteed/i);
    expect(step.branches.brickRecoveryAction).toBe("Omen of Sinistral Annulment + Orb of Annulment");
    expect(step.branches.onBrickMiss).toMatch(/Do NOT use Omen of Whittling/i);
    expect(step.branches.onBrickMiss).toMatch(/Omen of Sinistral Annulment/i);
    expect(guide.validation.keeperGuardApplied).toBe(true);
    expect(guide.validation.whittlingBlockedReasons.length).toBeGreaterThan(0);
    expect(guide.priceSource).toBe("bundled_baseline");
  });

  it("allows Omen of Whittling when the lowest modLevel is strictly a non-keeper mod", () => {
    const ringPool = resolveBundledModPool("Rings")!;
    const currentItem: CraftItemState = {
      itemClass: "Rings",
      baseType: "Ruby Ring",
      ilvl: 82,
      rarity: "rare",
      mods: [
        { text: "+85 to maximum Life", side: "prefix", tier: 1, modLevel: 54, keep: true },
        { text: "+12 to maximum Mana", side: "prefix", tier: 8, modLevel: 12 },
      ],
    };

    const guide = buildBranchingCraftGuide({
      pool: ringPool,
      ilvl: 82,
      targets: ["maximum Life", "Fire Resistance"],
      currentItem,
      plan: {
        base: "Rings",
        ilvl: 82,
        targets: ["maximum Life", "Fire Resistance"],
        reachable: true,
        starting_rarity: "rare",
        recommended_strategy: "Exalted Orb + Omen of Dextral Exaltation",
        steps: [
          {
            step: 1,
            action: "Exalted Orb + Omen of Dextral Exaltation",
            cost_exalted: 14.34,
            hit_prob: 0.12,
            notes: "Slam suffix",
          },
        ],
        expected_cost_exalted: 120,
        p10_exalted: 20,
        p50_exalted: 80,
        p80_exalted: 190,
        p95_exalted: 350,
        buy_exalted: null,
        bailout_exalted: 190,
        trade_vs_craft: "UNPRICED",
        sims: 500,
        provenance: "test fixture",
        prices_used: { baseEx: 15 },
      },
    });

    expect(guide.steps[0]!.branches.whittlingSafe).toBe(true);
    expect(guide.steps[0]!.branches.brickRecoveryAction).toBe("Omen of Whittling + Chaos Orb");
  });

  it("includes 3-to-1 Reforging Bench recovery, off-meta resale bailout, and Void Flux pivot without fabricating prices", () => {
    const bootsPool = resolveBundledModPool("Boots (INT)")!;
    const currentItem: CraftItemState = {
      itemClass: "Boots",
      baseType: "Ancestral Boots",
      ilvl: 82,
      rarity: "rare",
      mods: [
        { text: "+30% to Fire Resistance", side: "suffix", tier: 1, modLevel: 50 },
        { text: "+30% to Cold Resistance", side: "suffix", tier: 2, modLevel: 44 },
        { text: "+80 to maximum Energy Shield", side: "prefix", tier: 1, modLevel: 60, keep: true },
      ],
    };

    const guideNoPrice = buildBranchingCraftGuide({
      pool: bootsPool,
      ilvl: 82,
      targets: ["maximum Energy Shield", "Chaos Resistance"],
      currentItem,
      baseCostEx: 30,
      plan: {
        base: "Boots (INT)",
        ilvl: 82,
        targets: ["maximum Energy Shield", "Chaos Resistance"],
        reachable: true,
        starting_rarity: "rare",
        recommended_strategy: "Exalted Orb + Omen of Dextral Exaltation",
        steps: [
          {
            step: 1,
            action: "Exalted Orb + Omen of Dextral Exaltation",
            cost_exalted: 14.34,
            hit_prob: 0.08,
            notes: "Slam Chaos Res suffix",
          },
        ],
        expected_cost_exalted: 180,
        p10_exalted: 30,
        p50_exalted: 120,
        p80_exalted: 290,
        p95_exalted: 520,
        buy_exalted: null,
        bailout_exalted: 290,
        trade_vs_craft: "UNPRICED",
        sims: 500,
        provenance: "test fixture",
        prices_used: { baseEx: 30 },
      },
    });

    const b = guideNoPrice.steps[0]!.branches;
    expect(b.bailoutResaleEx).toBe(0);
    expect(b.restart3To1CostEx).toBeCloseTo(20, 4);
    expect(b.onBrickMiss).toMatch(/3-to-1 Reforging Bench/i);
    expect(b.onValuableMiss).toMatch(/Void Flux/i);
    expect(b.onValuableMiss).toMatch(/does not fabricate prices/i);

    const guideWithPrice = buildBranchingCraftGuide({
      pool: bootsPool,
      ilvl: 82,
      targets: ["maximum Energy Shield", "Chaos Resistance"],
      currentItem,
      baseCostEx: 30,
      partialHitResaleEx: 150,
      plan: {
        base: "Boots (INT)",
        ilvl: 82,
        targets: ["maximum Energy Shield", "Chaos Resistance"],
        reachable: true,
        starting_rarity: "rare",
        recommended_strategy: "Exalted Orb + Omen of Dextral Exaltation",
        steps: [
          {
            step: 1,
            action: "Exalted Orb + Omen of Dextral Exaltation",
            cost_exalted: 14.34,
            hit_prob: 0.08,
            notes: "Slam Chaos Res suffix",
          },
        ],
        expected_cost_exalted: 180,
        p10_exalted: 30,
        p50_exalted: 120,
        p80_exalted: 290,
        p95_exalted: 520,
        buy_exalted: null,
        bailout_exalted: 290,
        trade_vs_craft: "UNPRICED",
        sims: 500,
        provenance: "test fixture",
        prices_used: { baseEx: 30 },
      },
    });
    expect(guideWithPrice.steps[0]!.branches.bailoutResaleEx).toBe(150);
    expect(guideWithPrice.steps[0]!.branches.onValuableMiss).toMatch(/150 ex/);
    expect(guideWithPrice.validation.removedPoe1ItemsFound).toEqual([]);
  });

  it("keeps runCraftCoach backward-compatible and wires coachCraftWithBranchingGuide cleanly", () => {
    const itemText = `Item Class: Rings
Rarity: Rare
Storm Loop
Ruby Ring
--------
Item Level: 82
--------
+80 to maximum Life
+35% to Fire Resistance
`;
    const base = runCraftCoach({ itemText, targets: ["maximum Life", "Cold Resistance"] });
    expect(base.branching_guide).toBeUndefined();
    expect(base.self_contained).toBe(true);

    const coached = coachCraftWithBranchingGuide({
      itemText,
      targets: ["maximum Life", "Cold Resistance"],
      finishedItemMarketDiv: 0.01,
      exPerDiv: 266,
    });
    expect(coached.branching_guide).toBeDefined();
    expect(coached.branching_guide!.validation.allStepsLegal).toBe(true);
    expect(coached.branching_guide!.validation.removedPoe1ItemsFound).toEqual([]);
    expect(coached.branching_guide!.ilvlSweetspot.bestIlvl).toBeGreaterThanOrEqual(1);
    expect(coached.branching_guide!.priceSource).toBe("bundled_baseline");
  });

  it("runs end-to-end against real computeCraftPlan with zero removed PoE 1 items and legal catalog entries", () => {
    const ringPool = resolveBundledModPool("Rings")!;
    const guide = buildBranchingCraftGuide({
      pool: ringPool,
      ilvl: 82,
      targets: ["T1 maximum life", "T1 fire resistance"],
      sims: 300,
      seed: 42,
      finishedItemMarketDiv: 0.5,
    });
    expect(guide.steps.length).toBeGreaterThanOrEqual(1);
    expect(guide.validation.allStepsLegal).toBe(true);
    expect(guide.validation.nonCatalogItems).toEqual([]);
    expect(guide.validation.removedPoe1ItemsFound).toEqual([]);
    expect(guide.notes.join(" ")).not.toMatch(/\bthe Divine\b|\bagainst the Divine\b|\bDivines\b/);
  });
});
