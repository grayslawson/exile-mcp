import { describe, expect, it } from "vitest";
import { checkPoe2Copy } from "../knowledge/glossary.js";
import {
  computeDivineRollEv,
  computeHinekoraLockEv,
  computeSanctificationSummary,
  computeVaalCorruptionSummary,
} from "./finishers.js";

describe("endgame finishers EV and summary models", () => {
  describe("computeDivineRollEv", () => {
    it("computes exact uniform discrete probability, expected div, p50/p90, and ex cost across multiple mods", () => {
      // Mod A: 40..50 target >= 48 -> 3/11
      // Mod B: 10..15 target >= 13 -> 3/6 = 1/2
      // Simultaneous prob = 3/22
      const res = computeDivineRollEv(
        [
          { label: "Spirit", min: 40, max: 50, targetMin: 48 },
          { label: "Cast Speed", min: 10, max: 15, targetMin: 13 },
        ],
        120,
      );

      expect(res.reachable).toBe(true);
      expect(res.mods).toHaveLength(2);
      expect(res.mods[0]!.hitProb).toBeCloseTo(3 / 11, 10);
      expect(res.mods[1]!.hitProb).toBeCloseTo(0.5, 10);
      expect(res.singleRollProb).toBeCloseTo(3 / 22, 10);
      expect(res.expectedDivines).toBeCloseTo(22 / 3, 10);
      // 1 - (1 - 3/22)^k >= 0.5 -> k = ceil(ln(0.5)/ln(19/22)) = 5
      expect(res.p50Attempts).toBe(5);
      // 1 - (1 - 3/22)^k >= 0.9 -> k = ceil(ln(0.1)/ln(19/22)) = 16
      expect(res.p90Attempts).toBe(16);
      expect(res.costPerAttemptEx).toBe(120);
      expect(res.expectedCostEx).toBeCloseTo((22 / 3) * 120, 8);
      expect(res.isCommunityEstimate).toBe(false);
    });

    it("handles unreachable targetMin > max and guaranteed targetMin <= min", () => {
      const unreachable = computeDivineRollEv([{ label: "Life", min: 100, max: 120, targetMin: 125 }], 100);
      expect(unreachable.reachable).toBe(false);
      expect(unreachable.singleRollProb).toBe(0);
      expect(unreachable.expectedDivines).toBeNull();
      expect(unreachable.p50Attempts).toBeNull();
      expect(unreachable.p90Attempts).toBeNull();
      expect(unreachable.expectedCostEx).toBeNull();

      const guaranteed = computeDivineRollEv([{ label: "Life", min: 100, max: 120, targetMin: 90 }], 100);
      expect(guaranteed.reachable).toBe(true);
      expect(guaranteed.singleRollProb).toBe(1);
      expect(guaranteed.expectedDivines).toBe(1);
      expect(guaranteed.p50Attempts).toBe(1);
      expect(guaranteed.p90Attempts).toBe(1);
      expect(guaranteed.expectedCostEx).toBe(100);
    });

    it("models Omen of the Blessed PoE 2 rule (restricts Divine Orb to implicits only)", () => {
      const res = computeDivineRollEv(
        [{ label: "Explicit Life", min: 100, max: 150, targetMin: 149 }],
        120,
        {
          implicits: [{ label: "Implicit Spirit", min: 10, max: 15, targetMin: 15 }],
          useOmenOfTheBlessed: true,
          omenOfTheBlessedEx: 30,
        },
      );

      expect(res.omenOfTheBlessed.used).toBe(true);
      expect(res.omenOfTheBlessed.implicitsOnly).toBe(true);
      expect(res.mods).toHaveLength(0);
      expect(res.implicits).toHaveLength(1);
      expect(res.singleRollProb).toBeCloseTo(1 / 6, 10);
      expect(res.expectedDivines).toBeCloseTo(6, 10);
      expect(res.costPerAttemptEx).toBe(150);
      expect(res.expectedCostEx).toBeCloseTo(900, 8);
      expect(checkPoe2Copy([...res.warnings, res.omenOfTheBlessed.poe2Rule].join(" "))).toEqual({ ok: true, issues: [] });
    });
  });

  describe("computeHinekoraLockEv", () => {
    it("compares blind slam EV vs Hinekora's Lock loop and computes exact breakeven itemValueEx", () => {
      const input = {
        itemValueEx: 2000,
        lockCostEx: 500,
        actionCostEx: 10,
        resetCostEx: 5,
        successProb: 0.25,
        failLossEx: 2000,
        hitValueEx: 5000,
      };
      const res = computeHinekoraLockEv(input);

      // Blind: 0.25 * 5000 + 0.75 * 0 - 10 = 1240 -> net -760
      expect(res.blindSlamExpectedValueEx).toBeCloseTo(1240, 10);
      expect(res.blindSlamNetEvEx).toBeCloseTo(-760, 10);

      // Lock: 4 locks * 500 + 3 resets * 5 + 10 = 2025 -> 5000 - 2025 = 2975 -> net +975
      expect(res.expectedLocks).toBeCloseTo(4, 10);
      expect(res.expectedResets).toBeCloseTo(3, 10);
      expect(res.expectedLoopCostEx).toBeCloseTo(2025, 10);
      expect(res.lockLoopExpectedValueEx).toBeCloseTo(2975, 10);
      expect(res.lockLoopNetEvEx).toBeCloseTo(975, 10);
      expect(res.evAdvantageEx).toBeCloseTo(1735, 10);
      expect(res.shouldUseLock).toBe(true);
      expect(res.recommendedStrategy).toBe("hinekora_lock");

      // Verify exact breakeven: at V = breakevenItemValueEx (scaling hitValue & failLoss proportionally), lock === blind
      const be = res.breakevenItemValueEx!;
      expect(be).toBeGreaterThan(0);
      expect(be).toBeLessThan(input.itemValueEx);
      const atBreakeven = computeHinekoraLockEv({
        ...input,
        itemValueEx: be,
        failLossEx: (input.failLossEx / input.itemValueEx) * be,
        hitValueEx: (input.hitValueEx / input.itemValueEx) * be,
      });
      expect(atBreakeven.evAdvantageEx!).toBeCloseTo(0, 8);

      // Below breakeven -> blind slam wins
      const cheap = computeHinekoraLockEv({
        ...input,
        itemValueEx: be * 0.5,
        failLossEx: (input.failLossEx / input.itemValueEx) * be * 0.5,
        hitValueEx: (input.hitValueEx / input.itemValueEx) * be * 0.5,
      });
      expect(cheap.shouldUseLock).toBe(false);
      expect(cheap.recommendedStrategy).toBe("blind_slam");
      expect(checkPoe2Copy([res.poe2Rule, ...res.warnings].join(" "))).toEqual({ ok: true, issues: [] });
    });

    it("handles boundary probabilities p=0 and p=1 cleanly", () => {
      const zero = computeHinekoraLockEv({
        itemValueEx: 1000,
        lockCostEx: 500,
        actionCostEx: 10,
        resetCostEx: 5,
        successProb: 0,
        failLossEx: 1000,
        hitValueEx: 2000,
      });
      expect(zero.lockLoopExpectedValueEx).toBeNull();
      expect(zero.shouldUseLock).toBe(false);

      const one = computeHinekoraLockEv({
        itemValueEx: 1000,
        lockCostEx: 500,
        actionCostEx: 10,
        resetCostEx: 5,
        successProb: 1,
        failLossEx: 1000,
        hitValueEx: 2000,
      });
      expect(one.shouldUseLock).toBe(false);
      expect(one.evAdvantageEx).toBeCloseTo(-500, 10);
    });
  });

  describe("computeVaalCorruptionSummary", () => {
    it("models 4 Vaal Orb buckets with isCommunityEstimate: true and ignores deprecated Omen of Corruption with a removal warning", () => {
      const plain = computeVaalCorruptionSummary({
        itemValueEx: 500,
        vaalEx: 2,
        itemClass: "Body Armours",
      });
      expect(plain.corrupted).toBe(true);
      expect(plain.irreversible).toBe(true);
      expect(plain.isCommunityEstimate).toBe(true);
      expect(plain.useOmenOfCorruption).toBe(false);
      expect(plain.noChangeEliminated).toBe(false);
      expect(plain.outcomes).toHaveLength(4);
      expect(plain.outcomes.every((o) => o.isCommunityEstimate)).toBe(true);
      expect(plain.outcomes.reduce((s, o) => s + o.probability, 0)).toBeCloseTo(1, 10);
      expect(plain.outcomes.find((o) => o.id === "no_change")?.probability).toBeCloseTo(0.25, 10);

      const withDeprecatedOmen = computeVaalCorruptionSummary({
        itemValueEx: 500,
        vaalEx: 2,
        omenOfCorruptionEx: 40,
        useOmen: true,
        itemClass: "Body Armours",
      });
      expect(withDeprecatedOmen.actionCostEx).toBe(2);
      expect(withDeprecatedOmen.useOmenOfCorruption).toBe(false);
      expect(withDeprecatedOmen.noChangeEliminated).toBe(false);
      expect(withDeprecatedOmen.outcomes).toHaveLength(4);
      expect(withDeprecatedOmen.warnings.some((w) => /Omen of Corruption was removed/i.test(w))).toBe(true);
      expect(checkPoe2Copy(withDeprecatedOmen.warnings.join(" "))).toEqual({ ok: true, issues: [] });
    });

    it("excludes extra_socket on non-socketable Rings/Amulets and handles Vaal Cultivation Orb", () => {
      const ring = computeVaalCorruptionSummary({
        itemValueEx: 300,
        vaalEx: 2,
        itemClass: "Rings",
      });
      expect(ring.socketable).toBe(false);
      expect(ring.outcomes.some((o) => o.id === "extra_socket")).toBe(false);
      expect(ring.outcomes).toHaveLength(3);
      expect(ring.outcomes[0]!.probability).toBeCloseTo(1 / 3, 10);

      const cultivation = computeVaalCorruptionSummary({
        itemValueEx: 400,
        vaalEx: 25,
        isUnique: true,
        isCultivation: true,
      });
      expect(cultivation.currency).toBe("Vaal Cultivation Orb");
      expect(cultivation.corrupted).toBe(true);
      expect(cultivation.irreversible).toBe(true);
      expect(cultivation.isCommunityEstimate).toBe(true);
      expect(checkPoe2Copy(cultivation.warnings.join(" "))).toEqual({ ok: true, issues: [] });
    });
  });

  describe("computeSanctificationSummary", () => {
    it("models 0.8x-1.2x multiplier range, marks item Sanctified/Corrupted, and passes glossary check", () => {
      const res = computeSanctificationSummary({
        itemValueEx: 1200,
        omenEx: 250,
        divineEx: 120,
        currentMods: [
          { label: "Spirit", min: 40, max: 50 },
          { label: "Increased Spell Damage", min: 80, max: 100 },
        ],
      });

      expect(res.sanctified).toBe(true);
      expect(res.corrupted).toBe(true);
      expect(res.irreversible).toBe(true);
      expect(res.actionCostEx).toBe(370);
      expect(res.multiplierRange).toEqual({ min: 0.8, max: 1.2 });
      expect(res.mods[0]).toEqual({
        label: "Spirit",
        min: 40,
        max: 50,
        sanctifiedMin: 32,
        sanctifiedMax: 60,
        expectedMidpoint: 45,
      });
      expect(checkPoe2Copy([res.poe2Rule, ...res.warnings].join(" "))).toEqual({ ok: true, issues: [] });
    });
  });
});
