import { describe, expect, it } from "vitest";
import { checkPoe2Copy } from "../knowledge/glossary.js";
import {
  loadPricingFixtures,
  runPricingBacktest,
  suggestCalibrationMultipliers,
  type PricingFixtureCategory,
} from "./calibration.js";
import { pricePoe2Item } from "./pricing.js";

describe("pricing calibration and empirical backtest suite", () => {
  it("loads bundled PoE2 1.0 pricing fixtures cleanly across all 4 categories", () => {
    const fixtures = loadPricingFixtures();
    expect(fixtures.length).toBeGreaterThanOrEqual(16);

    const categories = new Set<PricingFixtureCategory>(fixtures.map((f) => f.category));
    expect(categories).toEqual(new Set(["vendor", "early_map", "endgame_meta", "gg_zero_comp"]));

    for (const f of fixtures) {
      expect(f.id.length).toBeGreaterThan(0);
      expect(f.divineInExalted).toBeGreaterThan(0);
      expect(f.observedMinEx).toBeGreaterThanOrEqual(0);
      expect(f.observedMidEx).toBeGreaterThanOrEqual(f.observedMinEx);
      expect(f.observedMaxEx).toBeGreaterThanOrEqual(f.observedMidEx);
      expect(f.itemText).toContain("Item Class:");
      expect(checkPoe2Copy(`${f.label} ${f.sourceNote}`).ok).toBe(true);
    }
  });

  it("achieves high strict overlap, monotonic Spearman tier ranking, and low MdAPE on the backtest", () => {
    const report = runPricingBacktest();

    expect(report.fixtureCount).toBeGreaterThanOrEqual(16);
    expect(report.strictOverlapRate).toBeGreaterThanOrEqual(0.8);
    expect(report.rangeHitRate).toBeGreaterThanOrEqual(0.8);
    expect(report.tierOrderSpearman).toBeGreaterThanOrEqual(0.9);
    expect(report.medianAbsPctError).toBeLessThanOrEqual(0.35);
    expect(report.logRatioRmsError).toBeLessThan(0.3);

    // Every fixture should resolve to a bundled PoE2 1.0 mod pool
    expect(report.rows.every((r) => r.resolvedPool !== null)).toBe(true);

    // Category breakdown preserves strict economic ordering from vendor -> GG
    const avgMid = (cat: PricingFixtureCategory) => {
      const catRows = report.rows.filter((r) => r.category === cat);
      return catRows.reduce((s, r) => s + r.predictedMidEx, 0) / Math.max(1, catRows.length);
    };
    expect(avgMid("vendor")).toBeLessThan(avgMid("early_map"));
    expect(avgMid("early_map")).toBeLessThan(avgMid("endgame_meta"));
    expect(avgMid("endgame_meta")).toBeLessThan(avgMid("gg_zero_comp"));
  });

  it("recommends valid positive calibration multipliers and detects systematic bias", () => {
    const baseline = runPricingBacktest();
    const rec = suggestCalibrationMultipliers(baseline);

    expect(rec.overallMultiplier).toBeGreaterThan(0);
    for (const stage of ["day1_3", "week1_2", "mid_late"] as const) {
      expect(rec.byStage[stage].recommendedMultiplier).toBeGreaterThan(0);
      expect(rec.byStage[stage].sampleCount).toBeGreaterThan(0);
    }
    for (const cat of ["vendor", "early_map", "endgame_meta", "gg_zero_comp"] as const) {
      expect(rec.byCategory[cat].recommendedMultiplier).toBeGreaterThan(0);
      expect(rec.byCategory[cat].sampleCount).toBeGreaterThan(0);
    }

    // Feed a deliberately 2x-overpriced profile and confirm bias detection recommends ~0.5x correction
    const biased = runPricingBacktest({
      calibration: { globalMultiplier: 2.0 },
    });
    const biasedRec = suggestCalibrationMultipliers(biased);
    expect(biasedRec.overallMultiplier).toBeGreaterThan(0.35);
    expect(biasedRec.overallMultiplier).toBeLessThan(0.7);
    expect(biasedRec.byCategory.endgame_meta.needsAdjustment).toBe(true);
    expect(biasedRec.byCategory.endgame_meta.recommendedMultiplier).toBeLessThan(0.75);

    // Applying the recommended globalMultiplier brings the biased model back within bounds
    const corrected = runPricingBacktest({
      calibration: { globalMultiplier: 2.0 * biasedRec.overallMultiplier },
    });
    expect(corrected.medianAbsPctError).toBeLessThanOrEqual(0.35);
    expect(corrected.strictOverlapRate).toBeGreaterThanOrEqual(0.8);
  });

  it("supports optional PricingCalibrationProfile overrides cleanly without affecting vendor bricks", () => {
    const fixtures = loadPricingFixtures();
    const vendor = fixtures.find((f) => f.category === "vendor")!;
    const meta = fixtures.find((f) => f.category === "endgame_meta")!;

    const baseVendor = pricePoe2Item({ item_text: vendor.itemText, league_stage: vendor.leagueStage });
    const scaledVendor = pricePoe2Item({
      item_text: vendor.itemText,
      league_stage: vendor.leagueStage,
      calibration: { globalMultiplier: 2.0 },
    });
    expect(scaledVendor.estimatedMaxEx).toBe(baseVendor.estimatedMaxEx);

    const baseMeta = pricePoe2Item({
      item_text: meta.itemText,
      league_stage: meta.leagueStage,
      divine_in_exalted: meta.divineInExalted,
      meta_context: meta.metaContext,
    });
    const scaledMeta = pricePoe2Item({
      item_text: meta.itemText,
      league_stage: meta.leagueStage,
      divine_in_exalted: meta.divineInExalted,
      meta_context: meta.metaContext,
      calibration: { stageMultipliers: { [meta.leagueStage]: 0.8 } },
    });
    expect(scaledMeta.estimatedMinEx).toBeLessThan(baseMeta.estimatedMinEx);
    expect(scaledMeta.estimatedMaxEx).toBeLessThan(baseMeta.estimatedMaxEx);
  });
});
