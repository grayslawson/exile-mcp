import { describe, expect, it } from "vitest";
import { checkPoe2Copy } from "../knowledge/glossary.js";
import {
  buildLiveCalibrationProfile,
  isDivineDenominatedFixture,
  loadLiveCalibrationObservations,
  loadLiveCalibrationProfile,
  loadPricingFixtures,
  normalizeFixturesToDivineRate,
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

  it("preserves tiny positive live calibration ratios instead of rounding them to zero and dropping them", () => {
    const dir = mkdtempSync(join(tmpdir(), "exile-cal-tiny-"));
    const file = join(dir, "observations.json");
    try {
      expect(
        recordLiveCalibrationObservation(
          { itemClass: "Rings", baseType: "Gold Ring", ilvl: 82, calibrationRatio: 0.0002 },
          { filePath: file },
        ),
      ).toBe(true);
      const loaded = loadLiveCalibrationObservations(file);
      expect(loaded).toHaveLength(1);
      expect(loaded[0]!.calibrationRatio).toBe(0.001);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("divine-rate normalization and rounding accuracy", () => {
  it("re-anchors divine-denominated fixtures while pinning vendor and low early-map equipment in ex", () => {
    const fixtures = loadPricingFixtures();
    const vendor = fixtures.find((f) => f.id === "vendor-boots-no-ms")!;
    const earlyEq = fixtures.find((f) => f.id === "early-wand-plus3-spell")!;
    const meta = fixtures.find((f) => f.id === "meta-focus-high-es-spell")!;
    const tablet = fixtures.find((f) => f.id === "early-tablet-magic-rarity-2mod")!;

    expect(isDivineDenominatedFixture(vendor)).toBe(false);
    expect(isDivineDenominatedFixture(earlyEq)).toBe(false);
    expect(isDivineDenominatedFixture(meta)).toBe(true);
    expect(isDivineDenominatedFixture(tablet)).toBe(true);

    const normalized = normalizeFixturesToDivineRate(fixtures, 350);
    const nVendor = normalized.find((f) => f.id === vendor.id)!;
    const nEarlyEq = normalized.find((f) => f.id === earlyEq.id)!;
    const nMeta = normalized.find((f) => f.id === meta.id)!;
    const nTablet = normalized.find((f) => f.id === tablet.id)!;

    expect(nVendor.divineInExalted).toBe(350);
    expect(nVendor.observedMaxEx).toBe(vendor.observedMaxEx);
    expect(nEarlyEq.observedMidEx).toBe(earlyEq.observedMidEx);
    expect(nMeta.observedMidEx).toBe(Math.round(meta.observedMidEx * (350 / meta.divineInExalted)));
    expect(nTablet.observedMidEx).toBe(Math.round(tablet.observedMidEx * (350 / tablet.divineInExalted)));

    // Invalid target rates leave fixture values untouched
    const unchanged = normalizeFixturesToDivineRate(fixtures, Number.POSITIVE_INFINITY);
    expect(unchanged[0]!.divineInExalted).toBe(fixtures[0]!.divineInExalted);
  });

  it("keeps high range hit rate and Spearman rank order when backtesting at live Ex:Div rates (e.g. 350)", () => {
    // Regression for Issue #251: naive liveDivineEx substitution without re-anchoring produced 58.1% range hit.
    const report350 = runPricingBacktest({ liveDivineInExalted: 350 });
    expect(report350.fixtureCount).toBe(31);
    expect(report350.rangeHitRate).toBeGreaterThanOrEqual(0.9);
    expect(report350.strictOverlapRate).toBeGreaterThanOrEqual(0.9);
    expect(report350.tierOrderSpearman).toBeGreaterThanOrEqual(0.97);
    expect(report350.medianAbsPctError).toBeLessThanOrEqual(0.2);

    const report266 = runPricingBacktest({ liveDivineInExalted: 266 });
    expect(report266.rangeHitRate).toBeGreaterThanOrEqual(0.9);
    expect(report266.tierOrderSpearman).toBeGreaterThanOrEqual(0.97);
  });

  it("derives vendor ex prices from unrounded div values and avoids misleading chaos recommendations on bricks", () => {
    const fixtures = loadPricingFixtures();
    const vendorBoot = fixtures.find((f) => f.id === "vendor-boots-no-ms")!;
    const vendorWaystone = fixtures.find((f) => f.id === "vendor-waystone-t5-bulk")!;

    for (const rate of [45, 120, 266, 350, 500, 1000]) {
      const bootEst = pricePoe2Item({
        item_text: vendorBoot.itemText,
        league_stage: "week1_2",
        divine_in_exalted: rate,
        chaos_per_divine: 22.5,
      });
      expect(bootEst.tierBand).toBe("vendor");
      expect(bootEst.estimatedMinEx).toBe(0);
      expect(bootEst.estimatedMaxEx).toBe(2);
      expect(bootEst.recommendedListCurrency).toBe("exalted");

      const wsEst = pricePoe2Item({
        item_text: vendorWaystone.itemText,
        league_stage: "week1_2",
        divine_in_exalted: rate,
        chaos_per_divine: 22.5,
      });
      expect(wsEst.tierBand).toBe("vendor");
      expect(wsEst.estimatedMinEx).toBe(0);
      expect(wsEst.estimatedMaxEx).toBeLessThanOrEqual(2);
      expect(wsEst.estimatedMaxEx).toBeGreaterThanOrEqual(1);
      expect(wsEst.recommendedListCurrency).toBe("exalted");
    }
  });

  it("guards pricePoe2Item against non-finite divine/chaos rates and calibration multipliers", () => {
    const meta = loadPricingFixtures().find((f) => f.category === "endgame_meta")!;
    const est = pricePoe2Item({
      item_text: meta.itemText,
      league_stage: "week1_2",
      divine_in_exalted: Number.POSITIVE_INFINITY,
      chaos_per_divine: Number.NaN,
      calibration: { globalMultiplier: Number.POSITIVE_INFINITY },
    });
    expect(est.rateSource).toBe("stage_default");
    expect(est.chaosPerDivine).toBeNull();
    expect(Number.isFinite(est.estimatedMinEx)).toBe(true);
    expect(Number.isFinite(est.estimatedMaxEx)).toBe(true);
    expect(est.estimatedMaxEx).toBeGreaterThan(0);

    const tablet = loadPricingFixtures().find((f) => f.id === "meta-tablet-abyss-3mod")!;
    const tabEst = pricePoe2Item({
      item_text: tablet.itemText,
      league_stage: "week1_2",
      divine_in_exalted: Number.NaN,
      chaos_per_divine: Number.POSITIVE_INFINITY,
      calibration: { globalMultiplier: Number.NaN },
    });
    expect(tabEst.rateSource).toBe("stage_default");
    expect(tabEst.chaosPerDivine).toBeNull();
    expect(Number.isFinite(tabEst.estimatedMaxEx)).toBe(true);
    expect(tabEst.estimatedMaxEx).toBeGreaterThan(0);
  });
});
