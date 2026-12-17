import { describe, expect, it } from "vitest";
import { resolveBundledModPool } from "../data/pools.js";
import { computeCraftOdds } from "./odds.js";
import { computeOddsRange } from "./oddsRange.js";

describe("computeOddsRange (crafting confidence intervals)", () => {
  it("returns exact collapsed bounds for 0, 1, deterministic, and confirmed_gamedata inputs", () => {
    const zero = computeOddsRange(0);
    expect(zero.isEstimate).toBe(false);
    expect(zero.uncertaintyPct).toBe(0);
    expect(zero.hitProbabilityRange).toEqual({
      low: 0,
      mid: 0,
      high: 0,
      formatted: "0%",
    });
    expect(zero.expectedAttemptsRange).toBeNull();

    const one = computeOddsRange(1);
    expect(one.isEstimate).toBe(false);
    expect(one.uncertaintyPct).toBe(0);
    expect(one.hitProbabilityRange).toEqual({
      low: 1,
      mid: 1,
      high: 1,
      formatted: "100%",
    });
    expect(one.expectedAttemptsRange).toEqual({
      low: 1,
      mid: 1,
      high: 1,
      formatted: "1",
    });

    const det = computeOddsRange(1 / 3, { weightSource: "deterministic" });
    expect(det.isEstimate).toBe(false);
    expect(det.uncertaintyPct).toBe(0);
    expect(det.hitProbabilityRange.low).toBeCloseTo(1 / 3, 12);
    expect(det.hitProbabilityRange.mid).toBeCloseTo(1 / 3, 12);
    expect(det.hitProbabilityRange.high).toBeCloseTo(1 / 3, 12);
    expect(det.expectedAttemptsRange).toEqual({
      low: 3,
      mid: 3,
      high: 3,
      formatted: "3",
    });

    const confirmed = computeOddsRange(0.2, { weightSource: "confirmed_gamedata" });
    expect(confirmed.isEstimate).toBe(false);
    expect(confirmed.uncertaintyPct).toBe(0);
    expect(confirmed.hitProbabilityRange.low).toBe(0.2);
    expect(confirmed.hitProbabilityRange.mid).toBe(0.2);
    expect(confirmed.hitProbabilityRange.high).toBe(0.2);
    expect(confirmed.expectedAttemptsRange?.mid).toBe(5);
  });

  it("keeps community-estimate bounds strictly inside (0, 1) for tiny (0.001) and huge (0.95) probabilities", () => {
    const tiny = computeOddsRange(0.001);
    expect(tiny.weightSource).toBe("community_estimate");
    expect(tiny.uncertaintyPct).toBe(0.25);
    expect(tiny.isEstimate).toBe(true);
    expect(tiny.hitProbabilityRange.low).toBeGreaterThan(0);
    expect(tiny.hitProbabilityRange.low).toBeLessThan(tiny.hitProbabilityRange.mid);
    expect(tiny.hitProbabilityRange.mid).toBe(0.001);
    expect(tiny.hitProbabilityRange.high).toBeGreaterThan(tiny.hitProbabilityRange.mid);
    expect(tiny.hitProbabilityRange.high).toBeLessThan(1);
    // Exact +/-25% weight-ratio perturbation check:
    expect(tiny.hitProbabilityRange.low).toBeCloseTo((0.75 * 0.001) / (0.75 * 0.001 + 1.25 * 0.999), 12);
    expect(tiny.hitProbabilityRange.high).toBeCloseTo((1.25 * 0.001) / (1.25 * 0.001 + 0.75 * 0.999), 12);
    expect(tiny.expectedAttemptsRange).not.toBeNull();
    expect(tiny.expectedAttemptsRange!.low).toBeLessThan(tiny.expectedAttemptsRange!.mid);
    expect(tiny.expectedAttemptsRange!.mid).toBe(1000);
    expect(tiny.expectedAttemptsRange!.high).toBeGreaterThan(tiny.expectedAttemptsRange!.mid);

    const huge = computeOddsRange(0.95);
    expect(huge.isEstimate).toBe(true);
    expect(huge.hitProbabilityRange.low).toBeGreaterThan(0);
    expect(huge.hitProbabilityRange.low).toBeLessThan(huge.hitProbabilityRange.mid);
    expect(huge.hitProbabilityRange.mid).toBe(0.95);
    expect(huge.hitProbabilityRange.high).toBeGreaterThan(huge.hitProbabilityRange.mid);
    expect(huge.hitProbabilityRange.high).toBeLessThan(1);
    expect(huge.hitProbabilityRange.low).toBeCloseTo((0.75 * 0.95) / (0.75 * 0.95 + 1.25 * 0.05), 12);
    expect(huge.hitProbabilityRange.high).toBeCloseTo((1.25 * 0.95) / (1.25 * 0.95 + 0.75 * 0.05), 12);
    expect(huge.expectedAttemptsRange).not.toBeNull();
    expect(huge.expectedAttemptsRange!.low).toBeGreaterThanOrEqual(1);
    expect(huge.expectedAttemptsRange!.low).toBeLessThanOrEqual(huge.expectedAttemptsRange!.mid);
    expect(huge.expectedAttemptsRange!.mid).toBeLessThanOrEqual(huge.expectedAttemptsRange!.high);
  });

  it("handles extreme interior probabilities and custom uncertaintyPct cleanly", () => {
    const extremeLow = computeOddsRange(1e-7);
    expect(extremeLow.hitProbabilityRange.low).toBeGreaterThan(0);
    expect(extremeLow.hitProbabilityRange.low).toBeLessThan(extremeLow.hitProbabilityRange.mid);
    expect(extremeLow.hitProbabilityRange.high).toBeGreaterThan(extremeLow.hitProbabilityRange.mid);
    expect(extremeLow.hitProbabilityRange.high).toBeLessThan(1);

    const extremeHigh = computeOddsRange(1 - 1e-7);
    expect(extremeHigh.hitProbabilityRange.low).toBeGreaterThan(0);
    expect(extremeHigh.hitProbabilityRange.low).toBeLessThan(extremeHigh.hitProbabilityRange.mid);
    expect(extremeHigh.hitProbabilityRange.high).toBeGreaterThan(extremeHigh.hitProbabilityRange.mid);
    expect(extremeHigh.hitProbabilityRange.high).toBeLessThan(1);

    const narrow = computeOddsRange(0.1, { uncertaintyPct: 0.1 });
    const wide = computeOddsRange(0.1, { uncertaintyPct: 0.5 });
    expect(narrow.hitProbabilityRange.low).toBeGreaterThan(wide.hitProbabilityRange.low);
    expect(narrow.hitProbabilityRange.high).toBeLessThan(wide.hitProbabilityRange.high);

    const zeroUncertainty = computeOddsRange(0.1, { uncertaintyPct: 0 });
    expect(zeroUncertainty.isEstimate).toBe(false);
    expect(zeroUncertainty.hitProbabilityRange.low).toBe(0.1);
    expect(zeroUncertainty.hitProbabilityRange.high).toBe(0.1);
  });

  it("wires additively onto computeCraftOdds without altering hitProbability", () => {
    const amuPool = resolveBundledModPool("Gold Amulet")!;

    const randomExalt = computeCraftOdds({
      pool: amuPool,
      ilvl: 81,
      target: "T1 all elemental resistances",
      lever: "Perfect Exalted Orb",
      omen: "Omen of Dextral Exaltation",
    });
    expect(randomExalt.hitProbability).toBeCloseTo(800 / 33200, 8);
    expect(randomExalt.weightSource).toBe("community_estimate");
    expect(randomExalt.hitProbabilityRange).toBeDefined();
    expect(randomExalt.hitProbabilityRange!.mid).toBe(randomExalt.hitProbability);
    expect(randomExalt.hitProbabilityRange!.low).toBeGreaterThan(0);
    expect(randomExalt.hitProbabilityRange!.low).toBeLessThan(randomExalt.hitProbability);
    expect(randomExalt.hitProbabilityRange!.high).toBeGreaterThan(randomExalt.hitProbability);
    expect(randomExalt.hitProbabilityRange!.high).toBeLessThan(1);
    expect(randomExalt.expectedAttemptsRange).not.toBeNull();
    expect(randomExalt.expectedAttemptsRange!.low).toBeLessThan(randomExalt.expectedAttempts!);
    expect(randomExalt.expectedAttemptsRange!.high).toBeGreaterThan(randomExalt.expectedAttempts!);

    const guaranteedEssence = computeCraftOdds({
      pool: amuPool,
      ilvl: 81,
      target: "Life",
      lever: "Greater Essence of the Body",
    });
    expect(guaranteedEssence.hitProbability).toBe(1);
    expect(guaranteedEssence.weightSource).toBe("deterministic");
    expect(guaranteedEssence.hitProbabilityRange).toEqual({
      low: 1,
      mid: 1,
      high: 1,
      formatted: "100%",
    });
    expect(guaranteedEssence.expectedAttemptsRange).toEqual({
      low: 1,
      mid: 1,
      high: 1,
      formatted: "1",
    });

    const impossibleTarget = computeCraftOdds({
      pool: amuPool,
      ilvl: 81,
      target: "Unicorn Rainbow Damage",
      lever: "Exalted Orb",
    });
    expect(impossibleTarget.hitProbability).toBe(0);
    expect(impossibleTarget.weightSource).toBe("deterministic");
    expect(impossibleTarget.hitProbabilityRange).toEqual({
      low: 0,
      mid: 0,
      high: 0,
      formatted: "0%",
    });
    expect(impossibleTarget.expectedAttemptsRange).toBeNull();
  });
});
