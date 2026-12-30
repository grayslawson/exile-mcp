import * as fc from "fast-check";
import { describe, expect, it } from "vitest";
import {
  DEFAULT_POE2_SPIRIT_SKILLS,
  solveSpiritKnapsack,
  type SpiritArchetype,
  type SpiritSkillOption,
} from "./spirit.js";

type Objective = "balanced" | "dps" | "ehp";

const ARCHETYPES: readonly SpiritArchetype[] = [
  "minion",
  "caster",
  "attack",
  "bleed",
  "es",
  "balanced",
];

const OBJECTIVES: readonly Objective[] = ["balanced", "dps", "ehp"];

function scoreOf(s: SpiritSkillOption, objective: Objective): number {
  if (objective === "dps") return s.dpsValue * 1.0 + s.ehpValue * 0.15;
  if (objective === "ehp") return s.ehpValue * 1.0 + s.dpsValue * 0.15;
  return s.dpsValue * 0.55 + s.ehpValue * 0.45;
}

/**
 * Independent brute-force exact 0/1 knapsack solver for n <= 10.
 * Tie-breaks toward lower total Spirit cost, matching solveSpiritKnapsack.
 */
function bruteForceSpiritKnapsack(
  skills: readonly SpiritSkillOption[],
  cap: number,
  objective: Objective,
): { bestValue: number; bestCost: number; bestMask: number } {
  const positive = skills.filter((s) => s.cost > 0);
  const n = positive.length;
  let bestValue = 0;
  let bestCost = 0;
  let bestMask = 0;

  const limit = 1 << n;
  for (let mask = 0; mask < limit; mask++) {
    let cost = 0;
    let value = 0;
    for (let i = 0; i < n; i++) {
      if ((mask & (1 << i)) !== 0) {
        const sk = positive[i]!;
        cost += sk.cost;
        if (cost > cap) break;
        value += scoreOf(sk, objective);
      }
    }
    if (cost > cap) continue;
    if (
      value > bestValue + 1e-9 ||
      (Math.abs(value - bestValue) <= 1e-9 && cost < bestCost)
    ) {
      bestValue = value;
      bestCost = cost;
      bestMask = mask;
    }
  }

  return { bestValue, bestCost, bestMask };
}

const skillListArb = fc
  .array(
    fc.record({
      cost: fc.integer({ min: 1, max: 120 }),
      dpsValue: fc.integer({ min: 0, max: 100 }),
      ehpValue: fc.integer({ min: 0, max: 100 }),
    }),
    { minLength: 1, maxLength: 10 },
  )
  .map((items) =>
    items.map((it, idx): SpiritSkillOption => ({
      name: `Skill_${idx}`,
      cost: it.cost,
      dpsValue: it.dpsValue,
      ehpValue: it.ehpValue,
    })),
  );

describe("solveSpiritKnapsack property-based tests (fast-check)", () => {
  it("matches an independent brute-force exact solver on random instances (n <= 10)", async () => {
    await fc.assert(
      fc.property(
        skillListArb,
        fc.integer({ min: 0, max: 300 }),
        fc.integer({ min: 0, max: 350 }),
        fc.constantFrom(...OBJECTIVES),
        (skills, maxSpirit, reservedSpirit, objective) => {
          const res = solveSpiritKnapsack({
            maxSpirit,
            reservedSpirit,
            skills,
            objective,
          });

          const expectedReserved = Math.min(maxSpirit, reservedSpirit);
          const expectedCap = Math.max(0, maxSpirit - expectedReserved);
          const expectedDeficit = reservedSpirit > maxSpirit ? reservedSpirit - maxSpirit : undefined;
          const exact = bruteForceSpiritKnapsack(skills, expectedCap, objective);

          // Capacity & reservation accounting
          expect(res.max_spirit).toBe(maxSpirit);
          expect(res.currently_reserved_spirit).toBe(expectedReserved);
          expect(res.currently_free_spirit).toBe(expectedCap);
          expect(res.spirit_deficit).toBe(expectedDeficit);
          expect(res.used_spirit).toBeLessThanOrEqual(maxSpirit);
          expect(res.free_spirit).toBe(maxSpirit - res.used_spirit);
          expect(res.free_spirit).toBeGreaterThanOrEqual(0);

          // No duplicates, every selected item comes from input pool
          const names = res.selected.map((s) => s.name);
          expect(new Set(names).size).toBe(names.length);
          const byName = new Map(skills.map((s) => [s.name, s]));
          let selectedCost = 0;
          let selectedValue = 0;
          for (const sel of res.selected) {
            const orig = byName.get(sel.name);
            expect(orig).toBeDefined();
            expect(sel.cost).toBe(orig!.cost);
            selectedCost += sel.cost;
            selectedValue += scoreOf(sel, objective);
          }

          expect(selectedCost).toBeLessThanOrEqual(expectedCap);
          expect(res.used_spirit).toBe(expectedReserved + selectedCost);

          // Global optimality vs brute force (including tie-break toward lower cost)
          expect(selectedValue).toBeCloseTo(exact.bestValue, 6);
          expect(selectedCost).toBe(exact.bestCost);
          expect(res.total_value).toBe(Math.round(exact.bestValue * 10) / 10);

          // Next breakpoint sanity
          if (res.next_breakpoint !== null) {
            expect(new Set(names).has(res.next_breakpoint.skill)).toBe(false);
            const bpSkill = byName.get(res.next_breakpoint.skill);
            expect(bpSkill).toBeDefined();
            expect(scoreOf(bpSkill!, objective)).toBeGreaterThan(0);
            expect(res.next_breakpoint.additional_spirit_needed).toBeGreaterThanOrEqual(1);
            expect(res.next_breakpoint.spirit_needed_total).toBe(
              reservedSpirit + selectedCost + bpSkill!.cost,
            );
          } else {
            const unselectedPositive = skills.filter(
              (s) => !names.includes(s.name) && scoreOf(s, objective) > 0,
            );
            expect(unselectedPositive).toHaveLength(0);
          }
        },
      ),
      { numRuns: 200 },
    );
  });

  it("is deterministic on identical inputs", async () => {
    await fc.assert(
      fc.property(
        skillListArb,
        fc.integer({ min: 0, max: 300 }),
        fc.integer({ min: 0, max: 200 }),
        fc.constantFrom(...OBJECTIVES),
        (skills, maxSpirit, reservedSpirit, objective) => {
          const a = solveSpiritKnapsack({ maxSpirit, reservedSpirit, skills, objective });
          const b = solveSpiritKnapsack({ maxSpirit, reservedSpirit, skills, objective });
          expect(a).toEqual(b);
        },
      ),
      { numRuns: 100 },
    );
  });

  it("is monotonic in maxSpirit (more Spirit never lowers optimal value)", async () => {
    await fc.assert(
      fc.property(
        skillListArb,
        fc.integer({ min: 0, max: 250 }),
        fc.integer({ min: 0, max: 200 }),
        fc.integer({ min: 0, max: 150 }),
        fc.constantFrom(...OBJECTIVES),
        (skills, baseMax, extraMax, reservedSpirit, objective) => {
          const low = solveSpiritKnapsack({
            maxSpirit: baseMax,
            reservedSpirit,
            skills,
            objective,
          });
          const high = solveSpiritKnapsack({
            maxSpirit: baseMax + extraMax,
            reservedSpirit,
            skills,
            objective,
          });
          expect(high.total_value).toBeGreaterThanOrEqual(low.total_value - 1e-9);
        },
      ),
      { numRuns: 120 },
    );
  });

  it("preserves capacity, uniqueness, and determinism on DEFAULT_POE2_SPIRIT_SKILLS", async () => {
    await fc.assert(
      fc.property(
        fc.integer({ min: 0, max: 400 }),
        fc.integer({ min: 0, max: 250 }),
        fc.constantFrom(...ARCHETYPES),
        fc.constantFrom(...OBJECTIVES),
        (maxSpirit, reservedSpirit, archetype, objective) => {
          const res = solveSpiritKnapsack({
            maxSpirit,
            reservedSpirit,
            archetype,
            objective,
          });
          const res2 = solveSpiritKnapsack({
            maxSpirit,
            reservedSpirit,
            archetype,
            objective,
          });
          expect(res).toEqual(res2);

          expect(res.used_spirit).toBeLessThanOrEqual(maxSpirit);
          expect(res.free_spirit).toBe(maxSpirit - res.used_spirit);
          expect(res.free_spirit).toBeGreaterThanOrEqual(0);
          expect(res.total_value).toBeGreaterThanOrEqual(0);
          expect(Number.isFinite(res.total_value)).toBe(true);

          const names = res.selected.map((s) => s.name);
          expect(new Set(names).size).toBe(names.length);

          const defaultNames = new Set(DEFAULT_POE2_SPIRIT_SKILLS.map((s) => s.name));
          for (const name of names) {
            expect(defaultNames.has(name)).toBe(true);
          }
        },
      ),
      { numRuns: 120 },
    );
  });
});
