import { describe, expect, it } from "vitest";
import { checkPoe2Copy } from "../knowledge/glossary.js";
import {
  buildLiveCalibrationProfile,
  loadLiveCalibrationObservations,
  loadLiveCalibrationProfile,
  loadPricingFixtures,
  recordLiveCalibrationObservation,
  runPricingBacktest,
  suggestCalibrationMultipliers,
  type LiveCalibrationObservation,
  type PricingFixtureCategory,
} from "./calibration.js";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pricingCalibrationBucketKey } from "./pricing.js";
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

  it("applies per-(base type, ilvl band) bucket calibration multipliers on top of existing factors", () => {
    const fixture = loadPricingFixtures().find((f) => f.category === "endgame_meta")!;
    const base = pricePoe2Item({
      item_text: fixture.itemText,
      league_stage: fixture.leagueStage,
      divine_in_exalted: fixture.divineInExalted,
      meta_context: fixture.metaContext,
    });
    const bucket = pricingCalibrationBucketKey({ itemClass: base.item.itemClass, baseType: base.item.baseType, ilvl: base.item.ilvl });
    expect(bucket).toMatch(/::(83\+|81-82|75-80|65-74|<65)$/);
    const scaled = pricePoe2Item({
      item_text: fixture.itemText,
      league_stage: fixture.leagueStage,
      divine_in_exalted: fixture.divineInExalted,
      meta_context: fixture.metaContext,
      calibration: { globalMultiplier: 1, bucketMultipliers: { [bucket]: 1.5 } },
    });
    expect(scaled.estimatedMaxEx).toBeGreaterThanOrEqual(base.estimatedMaxEx);
    expect(scaled.estimatedMaxEx).toBeGreaterThan(base.estimatedMaxEx);
    // A bucket for a different item does not touch this estimate.
    const unrelated = pricePoe2Item({
      item_text: fixture.itemText,
      league_stage: fixture.leagueStage,
      divine_in_exalted: fixture.divineInExalted,
      meta_context: fixture.metaContext,
      calibration: { globalMultiplier: 1, bucketMultipliers: { "Unrelated Base|83+": 3 } },
    });
    expect(unrelated.estimatedMaxEx).toBe(base.estimatedMaxEx);
  });
});

describe("live calibration feedback loop", () => {
  const obs = (overrides: Partial<LiveCalibrationObservation> = {}): LiveCalibrationObservation => ({
    bucketKey: "gold ring::81-82",
    baseType: "Gold Ring",
    itemClass: "Rings",
    ilvl: 82,
    ilvlBand: "81-82",
    calibrationRatio: 2,
    observedAt: "2026-12-22T00:00:00.000Z",
    ...overrides,
  });

  it("computes shrunk, clamped bucket multipliers and only applies buckets with enough samples", () => {
    // Two samples: below MIN_LIVE_CALIBRATION_SAMPLES, never applied.
    const sparse = buildLiveCalibrationProfile([obs(), obs({ calibrationRatio: 2 })]);
    expect(sparse.appliedBucketCount).toBe(0);
    expect(sparse.buckets[0]).toMatchObject({ key: "gold ring::81-82", sampleCount: 2, multiplier: 1, applied: false });
    expect(sparse.profile.bucketMultipliers).toBeUndefined();

    // Three samples at 5x: clamped to 4 then shrunk by n/(n+2) = 0.6 -> 4^0.6 ≈ 2.297.
    const rich = buildLiveCalibrationProfile([obs({ calibrationRatio: 5 }), obs({ calibrationRatio: 5 }), obs({ calibrationRatio: 5 })]);
    expect(rich.appliedBucketCount).toBe(1);
    expect(rich.buckets[0]!.multiplier).toBeGreaterThan(2);
    expect(rich.buckets[0]!.multiplier).toBeLessThan(3);
    expect(rich.profile.bucketMultipliers?.["gold ring::81-82"]).toBe(rich.buckets[0]!.multiplier);

    // Direction: heuristic overpriced at 0.5x -> multiplier below 1; extreme ratios clamp.
    const cheap = buildLiveCalibrationProfile([obs({ calibrationRatio: 0.5 }), obs({ calibrationRatio: 0.5 }), obs({ calibrationRatio: 0.5 })]);
    expect(cheap.profile.bucketMultipliers?.["gold ring::81-82"]).toBeLessThan(1);
    const clamped = buildLiveCalibrationProfile([obs({ calibrationRatio: 1000 }), obs({ calibrationRatio: 1000 }), obs({ calibrationRatio: 1000 })]);
    expect(clamped.buckets[0]!.multiplier).toBeLessThanOrEqual(4);

    // Invalid/zero ratios are ignored.
    expect(buildLiveCalibrationProfile([obs({ calibrationRatio: 0 }), obs({ calibrationRatio: Number.NaN })]).observationCount).toBe(0);
  });

  it("persists bounded observations to disk and loads a feedback profile once a bucket qualifies", () => {
    const dir = mkdtempSync(join(tmpdir(), "exile-cal-"));
    const file = join(dir, "observations.json");
    try {
      expect(loadLiveCalibrationProfile(file)).toBeUndefined();
      expect(recordLiveCalibrationObservation({ itemClass: "Rings", baseType: "Gold Ring", ilvl: 82, calibrationRatio: 0 }, { filePath: file })).toBe(false);
      for (const ratio of [3, 3.2, 2.8]) {
        expect(recordLiveCalibrationObservation({ itemClass: "Rings", baseType: "Gold Ring", ilvl: 82, calibrationRatio: ratio }, { filePath: file })).toBe(true);
      }
      const loaded = loadLiveCalibrationObservations(file);
      expect(loaded).toHaveLength(3);
      expect(loaded[0]).toMatchObject({ bucketKey: "gold ring::81-82", ilvlBand: "81-82" });
      const profile = loadLiveCalibrationProfile(file);
      expect(profile?.bucketMultipliers?.["gold ring::81-82"]).toBeGreaterThan(1);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
