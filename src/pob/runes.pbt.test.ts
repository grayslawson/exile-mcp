import * as fc from "fast-check";
import { describe, expect, it } from "vitest";
import {
  isRemovedRune,
  POE2_REMOVED_RUNES,
  POE2_RUNES_AND_CORES,
  solveResistAndAttrGaps,
  type GapSolverInput,
} from "./runes.js";

const REMOVED_LOWER = new Set(POE2_REMOVED_RUNES.map((r) => r.toLowerCase()));
const LIVE_ARMOUR_RUNE_NAMES = new Set(
  POE2_RUNES_AND_CORES.filter((r) => r.slot === "armour").map((r) => r.name.toLowerCase()),
);

/** Strip trailing " (+14% Fire Res)" effect annotation to obtain canonical rune name. */
function extractRuneName(display: string): string {
  return display.replace(/\s*\([^)]*\)\s*$/, "").trim();
}

const RUNE_GAINS: Record<string, Partial<Record<"fire" | "cold" | "lightning" | "chaos" | "str" | "dex" | "int", number>>> = {
  "Desert Rune": { fire: 14 },
  "Glacial Rune": { cold: 14 },
  "Storm Rune": { lightning: 14 },
  "Soul Core of Citaqualotl": { fire: 6, cold: 6, lightning: 6 },
  "Soul Core of Tacati": { chaos: 13 },
  "Robust Rune": { str: 15 },
  "Adept Rune": { dex: 15 },
  "Resolve Rune": { int: 15 },
};

const gapInputArb: fc.Arbitrary<GapSolverInput> = fc.record({
  fireRes: fc.integer({ min: -60, max: 120 }),
  coldRes: fc.integer({ min: -60, max: 120 }),
  lightningRes: fc.integer({ min: -60, max: 120 }),
  chaosRes: fc.integer({ min: -60, max: 120 }),
  targetEle: fc.option(fc.integer({ min: 0, max: 90 }), { nil: undefined }),
  targetChaos: fc.option(fc.integer({ min: 0, max: 90 }), { nil: undefined }),
  strDeficit: fc.option(fc.integer({ min: -10, max: 100 }), { nil: undefined }),
  dexDeficit: fc.option(fc.integer({ min: -10, max: 100 }), { nil: undefined }),
  intDeficit: fc.option(fc.integer({ min: -10, max: 100 }), { nil: undefined }),
  availableSockets: fc.option(fc.integer({ min: -2, max: 20 }), { nil: undefined }),
});

describe("solveResistAndAttrGaps property-based tests (fast-check)", () => {
  it("respects socket budget, emits only live non-removed runes, and leaves non-negative deficits", async () => {
    await fc.assert(
      fc.property(gapInputArb, (input) => {
        const res = solveResistAndAttrGaps(input);
        const expectedCap = Math.max(0, input.availableSockets ?? 8);
        const targetEle = input.targetEle ?? 75;
        const targetChaos = input.targetChaos ?? 75;

        // Socket budget invariants
        expect(res.sockets_available).toBe(expectedCap);
        expect(res.sockets_used).toBeLessThanOrEqual(res.sockets_available);
        expect(res.sockets_used).toBeGreaterThanOrEqual(0);

        const totalRecommended = res.recommended_sockets.reduce((acc, r) => acc + r.count, 0);
        expect(totalRecommended).toBe(res.sockets_used);

        const seenNames = new Set<string>();
        const totalGain = { fire: 0, cold: 0, lightning: 0, chaos: 0, str: 0, dex: 0, int: 0 };

        for (const rec of res.recommended_sockets) {
          expect(rec.count).toBeGreaterThanOrEqual(1);
          expect(seenNames.has(rec.rune)).toBe(false);
          seenNames.add(rec.rune);

          const baseName = extractRuneName(rec.rune);
          // Zero removed/legacy PoE2 1.0 runes emitted
          expect(isRemovedRune(baseName), `removed rune emitted: ${baseName}`).toBe(false);
          expect(REMOVED_LOWER.has(baseName.toLowerCase()), `POE2_REMOVED_RUNES hit: ${baseName}`).toBe(false);
          // Strictly in live armour allowlist
          expect(
            LIVE_ARMOUR_RUNE_NAMES.has(baseName.toLowerCase()),
            `unknown/non-armour rune emitted: ${baseName}`,
          ).toBe(true);

          const gain = RUNE_GAINS[baseName];
          expect(gain, `missing gain spec for ${baseName}`).toBeDefined();
          for (const [k, v] of Object.entries(gain!)) {
            totalGain[k as keyof typeof totalGain] += v! * rec.count;
          }
        }

        // Exact initial deficits
        expect(res.initial_deficits).toEqual({
          fire: Math.max(0, targetEle - input.fireRes),
          cold: Math.max(0, targetEle - input.coldRes),
          lightning: Math.max(0, targetEle - input.lightningRes),
          chaos: Math.max(0, targetChaos - input.chaosRes),
          str: Math.max(0, input.strDeficit ?? 0),
          dex: Math.max(0, input.dexDeficit ?? 0),
          int: Math.max(0, input.intDeficit ?? 0),
        });

        // Non-negative remaining deficits matching exact rune accounting
        for (const key of ["fire", "cold", "lightning", "chaos", "str", "dex", "int"] as const) {
          expect(res.remaining_deficits[key]).toBeGreaterThanOrEqual(0);
          expect(res.remaining_deficits[key]).toBeLessThanOrEqual(res.initial_deficits[key]);
          expect(res.remaining_deficits[key]).toBe(
            Math.max(0, res.initial_deficits[key] - totalGain[key]),
          );
        }

        // all_capped consistency and early-stop correctness
        const computedAllCapped = Object.values(res.remaining_deficits).every((v) => v === 0);
        expect(res.all_capped).toBe(computedAllCapped);
        if (res.sockets_used < res.sockets_available) {
          expect(res.all_capped).toBe(true);
        }
      }),
      { numRuns: 300 },
    );
  });

  it("is deterministic on identical inputs", async () => {
    await fc.assert(
      fc.property(gapInputArb, (input) => {
        const a = solveResistAndAttrGaps(input);
        const b = solveResistAndAttrGaps(input);
        expect(a).toEqual(b);
      }),
      { numRuns: 150 },
    );
  });

  it("is monotonic in availableSockets (extra sockets never worsen total ele or decoupled deficits)", async () => {
    await fc.assert(
      fc.property(
        gapInputArb,
        fc.integer({ min: 0, max: 10 }),
        fc.integer({ min: 0, max: 10 }),
        (baseInput, baseSockets, extraSockets) => {
          const low = solveResistAndAttrGaps({ ...baseInput, availableSockets: baseSockets });
          const high = solveResistAndAttrGaps({
            ...baseInput,
            availableSockets: baseSockets + extraSockets,
          });
          // Citaqualotl covers all 3 elemental resists jointly, so individual ele deficits can
          // trade off (e.g. (57,0,29) -> (29,0,43)); total elemental deficit must never increase.
          const lowEleSum =
            low.remaining_deficits.fire + low.remaining_deficits.cold + low.remaining_deficits.lightning;
          const highEleSum =
            high.remaining_deficits.fire + high.remaining_deficits.cold + high.remaining_deficits.lightning;
          expect(highEleSum).toBeLessThanOrEqual(lowEleSum);
          for (const key of ["chaos", "str", "dex", "int"] as const) {
            expect(high.remaining_deficits[key]).toBeLessThanOrEqual(low.remaining_deficits[key]);
          }
          if (low.all_capped) {
            expect(high.all_capped).toBe(true);
            expect(high.sockets_used).toBe(low.sockets_used);
          }
        },
      ),
      { numRuns: 150 },
    );
  });
});
