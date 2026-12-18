import { describe, expect, it } from "vitest";
import { checkPoe2Copy } from "../knowledge/glossary.js";
import {
  DEFAULT_THREE_TO_ONE_RECYCLE_RATE,
  describeRestart3To1Recovery,
  effectiveBailoutCostEx,
  effectiveRestartCostWith3To1,
  estimateOffMetaResaleEx,
} from "./recovery.js";

describe("3-to-1 Reforging Bench & partial-hit bailout recovery (recovery.ts)", () => {
  it("computes steady-state 3-to-1 Reforging Bench restart cost (2/3 of base cost by default)", () => {
    expect(DEFAULT_THREE_TO_ONE_RECYCLE_RATE).toBeCloseTo(1 / 3, 10);
    expect(effectiveRestartCostWith3To1(30)).toBeCloseTo(20, 10);
    expect(effectiveRestartCostWith3To1(15)).toBeCloseTo(10, 10);
    expect(effectiveRestartCostWith3To1(30, { enabled: false })).toBe(30);
    expect(effectiveRestartCostWith3To1(30, { recycleRate: 0 })).toBe(30);
    expect(effectiveRestartCostWith3To1(40, { recycleRate: 0.25 })).toBeCloseTo(30, 10);
    expect(effectiveRestartCostWith3To1(30, { recycleRate: 1 / 3, vendorFeeEx: 3 })).toBeCloseTo(21, 10);

    expect(effectiveRestartCostWith3To1(-5)).toBe(0);
    expect(effectiveRestartCostWith3To1(Number.NaN)).toBe(0);
    expect(effectiveRestartCostWith3To1(Infinity)).toBe(Infinity);
  });

  it("rejects out-of-range recycleRate outside [0, 1)", () => {
    expect(() => effectiveRestartCostWith3To1(30, { recycleRate: -0.01 })).toThrow(RangeError);
    expect(() => effectiveRestartCostWith3To1(30, { recycleRate: 1 })).toThrow(RangeError);
    expect(() => effectiveRestartCostWith3To1(30, { recycleRate: 1.5 })).toThrow(RangeError);
    expect(() => effectiveRestartCostWith3To1(30, { recycleRate: Number.NaN })).toThrow(RangeError);
  });

  it("produces glossary-clean 3-to-1 recovery summaries", () => {
    const enabledSummary = describeRestart3To1Recovery(30);
    expect(enabledSummary.enabled).toBe(true);
    expect(enabledSummary.effectiveBaseCostEx).toBeCloseTo(20, 10);
    expect(enabledSummary.savedEx).toBeCloseTo(10, 10);
    expect(checkPoe2Copy(enabledSummary.note)).toEqual({ ok: true, issues: [] });

    const disabledSummary = describeRestart3To1Recovery(30, { enabled: false });
    expect(disabledSummary.enabled).toBe(false);
    expect(disabledSummary.effectiveBaseCostEx).toBe(30);
    expect(disabledSummary.savedEx).toBe(0);
    expect(checkPoe2Copy(disabledSummary.note)).toEqual({ ok: true, issues: [] });
  });

  it("subtracts partial-hit resale cleanly in effectiveBailoutCostEx (clamped >= 0 by default)", () => {
    expect(effectiveBailoutCostEx(100)).toBe(100);
    expect(effectiveBailoutCostEx(100, 35)).toBe(65);
    expect(effectiveBailoutCostEx(100, 150)).toBe(0);
    expect(effectiveBailoutCostEx(100, 150, { allowProfit: true })).toBe(-50);
    expect(effectiveBailoutCostEx(100, -25)).toBe(100);
    expect(effectiveBailoutCostEx(Infinity, 50)).toBe(Infinity);
  });

  it("estimates off-meta resale only when >= 2 high-tier non-target mods roll without fabricating offline prices", () => {
    // Fewer than 2 high-tier non-target mods -> 0 ex, even if partialHitResaleEx is provided.
    const oneHighTier = estimateOffMetaResaleEx({
      mods: [
        { tier: 1, isTarget: true, text: "+3 to Level of all Spell Skills" },
        { tier: 1, isTarget: false, text: "+42% to Fire Resistance" },
        { tier: 4, isTarget: false, text: "+14 to Intelligence" },
      ],
      partialHitResaleEx: 80,
    });
    expect(oneHighTier.qualifiesForBailout).toBe(false);
    expect(oneHighTier.highTierNonTargetCount).toBe(1);
    expect(oneHighTier.estimatedResaleEx).toBe(0);
    expect(oneHighTier.isCommunityEstimate).toBe(true);
    expect(checkPoe2Copy(oneHighTier.note)).toEqual({ ok: true, issues: [] });

    // >= 2 high-tier non-target mods, no partialHitResaleEx -> qualifies, but returns 0 (never fabricates prices).
    const twoHighTierOffline = estimateOffMetaResaleEx({
      mods: [
        { tier: 1, isTarget: false, text: "+44% to Fire Resistance" },
        { tier: 2, isTarget: false, text: "+38% to Cold Resistance" },
        { tier: 1, isKeeper: true, text: "35% increased Movement Speed" },
      ],
    });
    expect(twoHighTierOffline.qualifiesForBailout).toBe(true);
    expect(twoHighTierOffline.highTierNonTargetCount).toBe(2);
    expect(twoHighTierOffline.estimatedResaleEx).toBe(0);
    expect(twoHighTierOffline.isCommunityEstimate).toBe(true);
    expect(checkPoe2Copy(twoHighTierOffline.note)).toEqual({ ok: true, issues: [] });

    // >= 2 high-tier non-target mods with caller-supplied partialHitResaleEx -> uses supplied value.
    const twoHighTierSupplied = estimateOffMetaResaleEx({
      mods: [
        { tier: 1, isTarget: false, text: "+44% to Fire Resistance" },
        { tier: 2, isTarget: false, text: "+38% to Cold Resistance" },
      ],
      partialHitResaleEx: 55,
    });
    expect(twoHighTierSupplied.qualifiesForBailout).toBe(true);
    expect(twoHighTierSupplied.estimatedResaleEx).toBe(55);
    expect(twoHighTierSupplied.isCommunityEstimate).toBe(true);
    expect(checkPoe2Copy(twoHighTierSupplied.note)).toEqual({ ok: true, issues: [] });

    // Positional convenience form works identically.
    expect(estimateOffMetaResaleEx(2, 40)).toMatchObject({
      qualifiesForBailout: true,
      estimatedResaleEx: 40,
      isCommunityEstimate: true,
      highTierNonTargetCount: 2,
    });
    expect(estimateOffMetaResaleEx(1, 40)).toMatchObject({
      qualifiesForBailout: false,
      estimatedResaleEx: 0,
      isCommunityEstimate: true,
      highTierNonTargetCount: 1,
    });
  });
});
