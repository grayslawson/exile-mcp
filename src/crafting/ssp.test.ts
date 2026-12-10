import { describe, expect, it } from "vitest";
import type { ModPoolSpec } from "../types.js";
import { computeCraftPlan } from "./mdp.js";
import { DEFAULT_CRAFT_PRICES, mergeCraftPrices, solveCraftSspMdp, sspStateKey } from "./ssp.js";

const RARE_TARGET_RING_POOL: ModPoolSpec = {
  itemClass: "Rings",
  maxPrefixes: 3,
  maxSuffixes: 3,
  tiers: [
    { id: "life_t1", group: "life", name: "Virile", text: "+# to maximum Life", side: "prefix", ilvl: 68, weight: 250, tier: 1 },
    { id: "phys_t1", group: "flat_phys", name: "Flaring", text: "Adds # to # Physical Damage to Attacks", side: "prefix", ilvl: 68, weight: 200, tier: 1 },
    { id: "mana_junk", group: "mana", name: "Sapphire", text: "+# to maximum Mana", side: "prefix", ilvl: 62, weight: 6000, tier: 1 },
    { id: "eva_junk", group: "eva", name: "Blurred", text: "+# to Evasion Rating", side: "prefix", ilvl: 72, weight: 6000, tier: 1 },
    { id: "fire_t1", group: "fire_res", name: "of the Volcano", text: "+#% to Fire Resistance", side: "suffix", ilvl: 60, weight: 300, tier: 1 },
    { id: "chaos_t1", group: "chaos_res", name: "of Bameth", text: "+#% to Chaos Resistance", side: "suffix", ilvl: 65, weight: 200, tier: 1 },
    { id: "cold_junk", group: "cold_res", name: "of the Glacier", text: "+#% to Cold Resistance", side: "suffix", ilvl: 64, weight: 6000, tier: 1 },
    { id: "light_junk", group: "light_res", name: "of the Tempest", text: "+#% to Lightning Resistance", side: "suffix", ilvl: 74, weight: 6000, tier: 1 },
  ],
};

describe("SSP MDP Essences & Conquerors 1.0 Forgemark/Bloodvial", () => {
  it("resolves default prices and aliases for Essences, Forgemarks, and Bloodvials", () => {
    expect(DEFAULT_CRAFT_PRICES.greaterEssenceEx).toBe(45);
    expect(DEFAULT_CRAFT_PRICES.perfectEssenceEx).toBe(180);
    expect(DEFAULT_CRAFT_PRICES.forgemarkEx).toBe(260);
    expect(DEFAULT_CRAFT_PRICES.bloodvialEx).toBe(110);

    const bySnake = mergeCraftPrices({
      greater_essence: 55,
      perfect_essence: 210,
      forgemark: 300,
      bloodvial: 130,
    });
    expect(bySnake.resolved.greaterEssenceEx).toBe(55);
    expect(bySnake.resolved.perfectEssenceEx).toBe(210);
    expect(bySnake.resolved.forgemarkEx).toBe(300);
    expect(bySnake.resolved.bloodvialEx).toBe(130);

    const byAltAlias = mergeCraftPrices({
      essence: 40,
      essence_perfect: 195,
      forgemark_lock: 275,
      bloodvial_imprint: 105,
    });
    expect(byAltAlias.resolved.greaterEssenceEx).toBe(40);
    expect(byAltAlias.resolved.perfectEssenceEx).toBe(195);
    expect(byAltAlias.resolved.forgemarkEx).toBe(275);
    expect(byAltAlias.resolved.bloodvialEx).toBe(105);

    const byActionAlias = mergeCraftPrices({
      essence_greater: 38,
      perfectEssenceEx: 175,
      forgemarkEx: 250,
      bloodvialEx: 95,
    });
    expect(byActionAlias.resolved.greaterEssenceEx).toBe(38);
    expect(byActionAlias.resolved.perfectEssenceEx).toBe(175);
    expect(byActionAlias.resolved.forgemarkEx).toBe(250);
    expect(byActionAlias.resolved.bloodvialEx).toBe(95);
  });

  it("maintains 100% backwards compatibility when includeEssences and includeForgemarks are omitted", () => {
    const omitted = solveCraftSspMdp({
      pool: RARE_TARGET_RING_POOL,
      ilvl: 82,
      targets: ["T1 maximum Life", "T1 Fire Resistance"],
    })!;
    const explicitFalse = solveCraftSspMdp({
      pool: RARE_TARGET_RING_POOL,
      ilvl: 82,
      targets: ["T1 maximum Life", "T1 Fire Resistance"],
      includeEssences: false,
      includeForgemarks: false,
    })!;

    expect(omitted.converged).toBe(true);
    expect(omitted.optimalEvEx).toBe(explicitFalse.optimalEvEx);
    expect(omitted.initialRemainingEx).toBe(explicitFalse.initialRemainingEx);
    expect(omitted.restartStatesCount).toBe(explicitFalse.restartStatesCount);
    expect(omitted.principalPath).toEqual(explicitFalse.principalPath);
    expect(omitted.provisionalNotes).toEqual([]);
    expect(omitted.mechanicsUsed).not.toContain("essence_greater");
    expect(omitted.mechanicsUsed).not.toContain("essence_perfect");
    expect(omitted.mechanicsUsed).not.toContain("forgemark_bloodvial");

    const planDefault = computeCraftPlan({
      pool: RARE_TARGET_RING_POOL,
      ilvl: 82,
      targets: ["T1 maximum Life", "T1 Fire Resistance"],
      sims: 400,
      seed: 17,
    });
    const planExplicitFalse = computeCraftPlan({
      pool: RARE_TARGET_RING_POOL,
      ilvl: 82,
      targets: ["T1 maximum Life", "T1 Fire Resistance"],
      includeEssences: false,
      includeForgemarks: false,
      sims: 400,
      seed: 17,
    });
    expect(planDefault.expected_cost_exalted).toBe(planExplicitFalse.expected_cost_exalted);
    expect(planDefault.p50_exalted).toBe(planExplicitFalse.p50_exalted);
    expect(planDefault.steps).toEqual(planExplicitFalse.steps);
  });

  it("selects Greater Essence from fresh base (0,0,0) with proportional junk split and honors essenceTargetIndices", () => {
    const baseline = solveCraftSspMdp({
      pool: RARE_TARGET_RING_POOL,
      ilvl: 82,
      targets: ["T1 maximum Life", "T1 Fire Resistance"],
    })!;
    const withEssence = solveCraftSspMdp({
      pool: RARE_TARGET_RING_POOL,
      ilvl: 82,
      targets: ["T1 maximum Life", "T1 Fire Resistance"],
      includeEssences: true,
    })!;

    expect(withEssence.converged).toBe(true);
    expect(withEssence.optimalEvEx).toBeLessThan(baseline.optimalEvEx);
    expect(withEssence.mechanicsUsed).toContain("essence_greater");

    const startEntry = withEssence.policy[sspStateKey(0, 0, 0)]!;
    expect(startEntry.actionId).toBe("essence_greater");
    expect(startEntry.hitProb).toBe(1);
    expect(startEntry.costEx).toBe(DEFAULT_CRAFT_PRICES.greaterEssenceEx);

    const probSum = startEntry.transitions.reduce((s, t) => s + t.prob, 0);
    expect(probSum).toBeCloseTo(1, 10);
    // Placing 1 prefix on a 3P/3S base leaves 2P/3S open -> 2/5 junkP, 3/5 junkS
    if (startEntry.transitions[0]?.hitMask === 1) {
      const pJunkP = startEntry.transitions.find((t) => t.junkP === 1 && t.junkS === 0)?.prob ?? 0;
      const pJunkS = startEntry.transitions.find((t) => t.junkP === 0 && t.junkS === 1)?.prob ?? 0;
      expect(pJunkP).toBeCloseTo(2 / 5, 10);
      expect(pJunkS).toBeCloseTo(3 / 5, 10);
    }

    // Single-target craft finishes immediately via Greater Essence
    const singleTarget = solveCraftSspMdp({
      pool: RARE_TARGET_RING_POOL,
      ilvl: 82,
      targets: ["T1 maximum Life"],
      includeEssences: true,
      prices: { baseEx: 15, alchemyEx: 1, greaterEssenceEx: 45 },
    })!;
    expect(singleTarget.policy[sspStateKey(0, 0, 0)]?.actionId).toBe("essence_greater");
    expect(singleTarget.optimalEvEx).toBeCloseTo(15 + 1 + 45, 6);

    // essenceTargetIndices restricts deterministic Essence eligibility strictly to index 1 (rare Chaos Res + common Cold Res)
    const restricted = solveCraftSspMdp({
      pool: RARE_TARGET_RING_POOL,
      ilvl: 82,
      targets: ["Cold Resistance", "T1 Chaos Resistance"],
      includeEssences: true,
      essenceTargetIndices: [1],
    })!;
    const restrictedStart = restricted.policy[sspStateKey(0, 0, 0)]!;
    expect(restrictedStart.actionId).toBe("essence_greater");
    expect(restrictedStart.transitions.every((t) => t.hitMask === 2)).toBe(true);
    // Verify no state uses essence_greater or essence_perfect targeting index 0
    for (const entry of Object.values(restricted.policy)) {
      if (entry.actionId === "essence_greater" || entry.actionId === "essence_perfect") {
        expect(entry.action).toContain("T1 Chaos Resistance");
      }
    }

    // Empty essenceTargetIndices produces identical EV to baseline
    const emptyEssence = solveCraftSspMdp({
      pool: RARE_TARGET_RING_POOL,
      ilvl: 82,
      targets: ["T1 maximum Life", "T1 Fire Resistance"],
      includeEssences: true,
      essenceTargetIndices: [],
    })!;
    expect(emptyEssence.optimalEvEx).toBeCloseTo(baseline.optimalEvEx, 6);

    // 1-slot item base adds 0 junk on Greater Essence
    const singleSlotPool: ModPoolSpec = {
      itemClass: "SingleSlot",
      maxPrefixes: 1,
      maxSuffixes: 0,
      tiers: [
        { id: "life_t1", group: "life", name: "Virile", text: "+# to maximum Life", side: "prefix", ilvl: 68, weight: 100, tier: 1 },
        { id: "mana_junk", group: "mana", name: "Sapphire", text: "+# to maximum Mana", side: "prefix", ilvl: 62, weight: 9900, tier: 1 },
      ],
    };
    const singleSlotSsp = solveCraftSspMdp({
      pool: singleSlotPool,
      ilvl: 82,
      targets: ["T1 maximum Life"],
      includeEssences: true,
    })!;
    const singleSlotStart = singleSlotSsp.policy[sspStateKey(0, 0, 0)]!;
    expect(singleSlotStart.actionId).toBe("essence_greater");
    expect(singleSlotStart.transitions).toEqual([{ hitMask: 1, junkP: 0, junkS: 0, prob: 1 }]);
  });

  it("uses Perfect Essence (Crystallisation) when junk > hits and avoids nuking lone hit when junk === 0", () => {
    const withPerfect = solveCraftSspMdp({
      pool: RARE_TARGET_RING_POOL,
      ilvl: 82,
      targets: ["T1 maximum Life", "T1 Chaos Resistance"],
      includeEssences: true,
      prices: {
        baseEx: 400,
        alchemyEx: 1,
        greaterEssenceEx: 45,
        perfectEssenceEx: 150,
      },
    })!;
    const withoutPerfect = solveCraftSspMdp({
      pool: RARE_TARGET_RING_POOL,
      ilvl: 82,
      targets: ["T1 maximum Life", "T1 Chaos Resistance"],
      includeEssences: true,
      prices: {
        baseEx: 400,
        alchemyEx: 1,
        greaterEssenceEx: 45,
        perfectEssenceEx: 99999,
      },
    })!;

    expect(withPerfect.converged).toBe(true);
    expect(withPerfect.optimalEvEx).toBeLessThan(withoutPerfect.optimalEvEx);
    expect(withPerfect.mechanicsUsed).toContain("essence_perfect");

    // At state (1, 2, 2): 1 hit + 4 junk (last open suffix) -> solver pads junk with cheap Exalt first,
    // then uses Perfect Essence with 4/5 (80%) clean hit chance and 1/5 (20%) collateral hit swap!
    const junkHeavyState = withPerfect.policy[sspStateKey(1, 2, 2)]!;
    expect(junkHeavyState.actionId).toBe("essence_perfect");
    expect(junkHeavyState.hitProb).toBeCloseTo(4 / 5, 10);
    const totalProb = junkHeavyState.transitions.reduce((s, t) => s + t.prob, 0);
    expect(totalProb).toBeCloseTo(1, 10);
    const goalProb = junkHeavyState.transitions
      .filter((t) => t.hitMask === 3)
      .reduce((s, t) => s + t.prob, 0);
    expect(goalProb).toBeCloseTo(4 / 5, 10);
    const collateralProb = junkHeavyState.transitions
      .filter((t) => t.hitMask === 2)
      .reduce((s, t) => s + t.prob, 0);
    expect(collateralProb).toBeCloseTo(1 / 5, 10);

    // At state (1, 0, 0): 1 hit, 0 junk -> Perfect Essence would destroy the only hit, so policy avoids it
    const zeroJunkState = withPerfect.policy[sspStateKey(1, 0, 0)]!;
    expect(zeroJunkState.actionId).not.toBe("essence_perfect");
  });

  it("models Conquerors 1.0 Forgemark + Bloodvial locking, preserveLockedProb sensitivity, and premature-lock warnings", () => {
    const noForgemark = solveCraftSspMdp({
      pool: RARE_TARGET_RING_POOL,
      ilvl: 82,
      targets: ["T1 maximum Life", "T1 Fire Resistance", "T1 flat phys"],
      prices: { baseEx: 500, alchemyEx: 1, forgemarkEx: 260, bloodvialEx: 110 },
    })!;

    const withForgemark = solveCraftSspMdp({
      pool: RARE_TARGET_RING_POOL,
      ilvl: 82,
      targets: ["T1 maximum Life", "T1 Fire Resistance", "T1 flat phys"],
      includeForgemarks: true,
      prices: { baseEx: 500, alchemyEx: 1, forgemarkEx: 260, bloodvialEx: 110 },
    })!;

    expect(withForgemark.converged).toBe(true);
    expect(withForgemark.optimalEvEx).toBeLessThan(noForgemark.optimalEvEx);
    expect(withForgemark.mechanicsUsed).toContain("forgemark_bloodvial");
    expect(withForgemark.provisionalNotes.some((n) => /Conquerors 1\.0.*Forgemark.*Bloodvial/i.test(n))).toBe(true);
    expect(withForgemark.provisionalNotes.some((n) => /Dec 11/i.test(n))).toBe(true);

    // At state (3, 2, 1): 2 hits locked (prefix + suffix), prefixes full with 2 junk prefixes + 1 junk suffix
    const lockedJunkState = withForgemark.policy[sspStateKey(3, 2, 1)]!;
    expect(lockedJunkState.actionId).toBe("forgemark_bloodvial");
    expect(lockedJunkState.costEx).toBe(260 + 110);
    expect(lockedJunkState.transitions).toEqual([{ hitMask: 3, junkP: 0, junkS: 0, prob: 1 }]);
    expect(lockedJunkState.prematureLockWarning).toBeUndefined();

    // Lowering preserveLockedProb increases EV monotonically and splits failure across locked hit bits
    const prob80 = solveCraftSspMdp({
      pool: RARE_TARGET_RING_POOL,
      ilvl: 82,
      targets: ["T1 maximum Life", "T1 Fire Resistance", "T1 flat phys"],
      forgemarkConfig: { enabled: true, preserveLockedProb: 0.8 },
      prices: { baseEx: 500, alchemyEx: 1, forgemarkEx: 260, bloodvialEx: 110 },
    })!;
    const prob50 = solveCraftSspMdp({
      pool: RARE_TARGET_RING_POOL,
      ilvl: 82,
      targets: ["T1 maximum Life", "T1 Fire Resistance", "T1 flat phys"],
      forgemarkConfig: { enabled: true, preserveLockedProb: 0.5 },
      prices: { baseEx: 500, alchemyEx: 1, forgemarkEx: 260, bloodvialEx: 110 },
    })!;

    expect(withForgemark.optimalEvEx).toBeLessThanOrEqual(prob80.optimalEvEx + 1e-6);
    expect(prob80.optimalEvEx).toBeLessThanOrEqual(prob50.optimalEvEx + 1e-6);

    const state80 = prob80.policy[sspStateKey(3, 2, 1)]!;
    if (state80.actionId === "forgemark_bloodvial") {
      expect(state80.transitions.find((t) => t.hitMask === 3)?.prob).toBeCloseTo(0.8, 10);
      expect(state80.transitions.find((t) => t.hitMask === 1)?.prob).toBeCloseTo(0.1, 10);
      expect(state80.transitions.find((t) => t.hitMask === 2)?.prob).toBeCloseTo(0.1, 10);
    }

    // Premature-lock warning surfaces when locking only 1 target below minTargetsBeforeLock=2
    const premature = solveCraftSspMdp({
      pool: RARE_TARGET_RING_POOL,
      ilvl: 82,
      targets: ["T1 maximum Life", "T1 Fire Resistance"],
      forgemarkConfig: { enabled: true, preserveLockedProb: 1.0, minTargetsBeforeLock: 2 },
      prices: { baseEx: 5000, alchemyEx: 1, forgemarkEx: 20, bloodvialEx: 10 },
    })!;
    // At full-slot state (1, 2, 3): 1 hit locked + 5 junk -> optimal policy uses Forgemark + Bloodvial prematurely
    const oneHitJunk = premature.policy[sspStateKey(1, 2, 3)]!;
    expect(oneHitJunk.actionId).toBe("forgemark_bloodvial");
    expect(oneHitJunk.prematureLockWarning).toMatch(/Premature lock warning/i);
    expect(premature.prematureLockWarning).toMatch(/Premature lock warning/i);
    expect(premature.provisionalNotes.some((n) => /Premature lock warning/i.test(n))).toBe(true);

    // Raising allowance via minTargetsBeforeLock=1 clears premature-lock warning
    const allowedSingleLock = solveCraftSspMdp({
      pool: RARE_TARGET_RING_POOL,
      ilvl: 82,
      targets: ["T1 maximum Life", "T1 Fire Resistance"],
      forgemarkConfig: { enabled: true, preserveLockedProb: 1.0, minTargetsBeforeLock: 1 },
      prices: { baseEx: 5000, alchemyEx: 1, forgemarkEx: 20, bloodvialEx: 10 },
    })!;
    expect(allowedSingleLock.policy[sspStateKey(1, 2, 3)]?.prematureLockWarning).toBeUndefined();
    expect(allowedSingleLock.prematureLockWarning).toBeUndefined();
  });

  it("integrates Essences and Forgemarks in computeCraftPlan with Bellman monotonicity and exact Monte Carlo convergence", () => {
    const basePlan = computeCraftPlan({
      pool: RARE_TARGET_RING_POOL,
      ilvl: 82,
      targets: ["T1 maximum Life", "T1 Fire Resistance", "T1 flat phys"],
      prices: { baseEx: 400, alchemyEx: 1, greaterEssenceEx: 45, perfectEssenceEx: 180, forgemarkEx: 260, bloodvialEx: 110 },
      sims: 500,
      seed: 123,
    });
    const essPlan = computeCraftPlan({
      pool: RARE_TARGET_RING_POOL,
      ilvl: 82,
      targets: ["T1 maximum Life", "T1 Fire Resistance", "T1 flat phys"],
      prices: { baseEx: 400, alchemyEx: 1, greaterEssenceEx: 45, perfectEssenceEx: 180, forgemarkEx: 260, bloodvialEx: 110 },
      includeEssences: true,
      sims: 500,
      seed: 123,
    });
    const fmPlan = computeCraftPlan({
      pool: RARE_TARGET_RING_POOL,
      ilvl: 82,
      targets: ["T1 maximum Life", "T1 Fire Resistance", "T1 flat phys"],
      prices: { baseEx: 400, alchemyEx: 1, greaterEssenceEx: 45, perfectEssenceEx: 180, forgemarkEx: 260, bloodvialEx: 110 },
      includeForgemarks: true,
      sims: 500,
      seed: 123,
    });
    const combinedPlan = computeCraftPlan({
      pool: RARE_TARGET_RING_POOL,
      ilvl: 82,
      targets: ["T1 maximum Life", "T1 Fire Resistance", "T1 flat phys"],
      prices: { baseEx: 400, alchemyEx: 1, greaterEssenceEx: 45, perfectEssenceEx: 180, forgemarkEx: 260, bloodvialEx: 110 },
      includeEssences: true,
      includeForgemarks: true,
      forgemarkConfig: { preserveLockedProb: 0.9, minTargetsBeforeLock: 2 },
      sims: 4000,
      seed: 2026,
    });

    // Bellman optimality monotonicity across expanding action sets
    expect(essPlan.expected_cost_exalted).toBeLessThanOrEqual(basePlan.expected_cost_exalted);
    expect(fmPlan.expected_cost_exalted).toBeLessThanOrEqual(basePlan.expected_cost_exalted);
    expect(combinedPlan.expected_cost_exalted).toBeLessThanOrEqual(Math.min(essPlan.expected_cost_exalted, fmPlan.expected_cost_exalted) + 0.5);

    expect(combinedPlan.solver).toBe("ssp_mdp");
    expect(combinedPlan.mechanics_used).toContain("essence_greater");
    expect(combinedPlan.provisional_notes?.some((n) => /Forgemark \+ Bloodvial/i.test(n))).toBe(true);
    expect(combinedPlan.p10_exalted).toBeLessThanOrEqual(combinedPlan.p50_exalted);
    expect(combinedPlan.p50_exalted).toBeLessThanOrEqual(combinedPlan.p80_exalted);
    expect(combinedPlan.p80_exalted).toBeLessThanOrEqual(combinedPlan.p95_exalted);

    // Direct rollout check: Monte Carlo sample mean tracks Bellman optimalEvEx within 5%
    const ssp = solveCraftSspMdp({
      pool: RARE_TARGET_RING_POOL,
      ilvl: 82,
      targets: ["T1 maximum Life", "T1 Fire Resistance", "T1 flat phys"],
      prices: { baseEx: 400, alchemyEx: 1, greaterEssenceEx: 45, perfectEssenceEx: 180, forgemarkEx: 260, bloodvialEx: 110 },
      includeEssences: true,
      includeForgemarks: true,
      forgemarkConfig: { preserveLockedProb: 0.9, minTargetsBeforeLock: 2 },
    })!;

    let seedState = 777;
    const nextRand = () => {
      seedState = (seedState + 0x6d2b79f5) >>> 0;
      let t = Math.imul(seedState ^ (seedState >>> 15), 1 | seedState);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
    let simTotal = 0;
    const simCount = 4000;
    for (let s = 0; s < simCount; s++) {
      let hm = 0;
      let jp = 0;
      let js = 0;
      let cost = ssp.restartCostEx;
      while (hm !== ssp.goalMask) {
        const entry = ssp.policy[sspStateKey(hm, jp, js)]!;
        cost += entry.costEx;
        const u = nextRand();
        let acc = 0;
        let tr = entry.transitions[entry.transitions.length - 1]!;
        for (const cand of entry.transitions) {
          acc += cand.prob;
          if (u <= acc) {
            tr = cand;
            break;
          }
        }
        hm = tr.hitMask;
        jp = tr.junkP;
        js = tr.junkS;
      }
      simTotal += cost;
    }
    const simMean = simTotal / simCount;
    expect(Math.abs(simMean - ssp.optimalEvEx) / ssp.optimalEvEx).toBeLessThan(0.05);
  });
});
