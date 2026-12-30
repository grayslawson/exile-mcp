import { describe, expect, it } from "vitest";
import { resolveBundledModPool } from "../data/pools.js";
import type { ModPoolSpec } from "../types.js";
import { solveCraftSspMdp, sspStateKey } from "./ssp.js";

function makeSyntheticRingPool(weights: {
  life1: number;
  life2: number;
  mana: number;
  eva: number;
  phys: number;
  fire: number;
  cold: number;
  light: number;
  chaos: number;
}): ModPoolSpec {
  return {
    itemClass: "Rings",
    maxPrefixes: 3,
    maxSuffixes: 3,
    tiers: [
      {
        id: "life_t1",
        group: "life",
        name: "Virile",
        text: "+# to maximum Life",
        side: "prefix",
        tier: 1,
        tags: ["life"],
        ranges: [{ text: "+# to maximum Life", min: 100, max: 119 }],
        weight: weights.life1,
        ilvl: 40,
      },
      {
        id: "life_t2",
        group: "life",
        name: "Rotund",
        text: "+# to maximum Life",
        side: "prefix",
        tier: 2,
        tags: ["life"],
        ranges: [{ text: "+# to maximum Life", min: 80, max: 99 }],
        weight: weights.life2,
        ilvl: 35,
      },
      {
        id: "mana_t1",
        group: "mana",
        name: "Sapphire",
        text: "+# to maximum Mana",
        side: "prefix",
        tier: 1,
        tags: ["mana"],
        weight: weights.mana,
        ilvl: 30,
      },
      {
        id: "eva_t1",
        group: "eva",
        name: "Blurred",
        text: "+# to Evasion Rating",
        side: "prefix",
        tier: 1,
        tags: ["defences"],
        weight: weights.eva,
        ilvl: 35,
      },
      {
        id: "phys_t1",
        group: "flat_phys",
        name: "Flaring",
        text: "Adds # to # Physical Damage to Attacks",
        side: "prefix",
        tier: 1,
        tags: ["physical", "attack"],
        weight: weights.phys,
        ilvl: 45,
      },
      {
        id: "fire_t1",
        group: "fire_res",
        name: "of the Volcano",
        text: "+#% to Fire Resistance",
        side: "suffix",
        tier: 1,
        tags: ["fire", "elemental", "resistance"],
        ranges: [{ text: "+#% to Fire Resistance", min: 41, max: 45 }],
        weight: weights.fire,
        ilvl: 40,
      },
      {
        id: "cold_t1",
        group: "cold_res",
        name: "of the Glacier",
        text: "+#% to Cold Resistance",
        side: "suffix",
        tier: 1,
        tags: ["cold", "elemental", "resistance"],
        weight: weights.cold,
        ilvl: 30,
      },
      {
        id: "light_t1",
        group: "light_res",
        name: "of the Tempest",
        text: "+#% to Lightning Resistance",
        side: "suffix",
        tier: 1,
        tags: ["lightning", "elemental", "resistance"],
        weight: weights.light,
        ilvl: 30,
      },
      {
        id: "chaos_t1",
        group: "chaos_res",
        name: "of Bameth",
        text: "+#% to Chaos Resistance",
        side: "suffix",
        tier: 1,
        tags: ["chaos", "resistance"],
        weight: weights.chaos,
        ilvl: 50,
      },
    ],
  };
}

describe("SSP MDP target-addition monotonicity", () => {
  it("keeps optimalEvEx monotonic on PR #303 counterexample 1 (includeFlux: true, fire_t1=50)", () => {
    const pool = makeSyntheticRingPool({
      life1: 50,
      life2: 100,
      mana: 200,
      eva: 200,
      phys: 50,
      fire: 50,
      cold: 200,
      light: 200,
      chaos: 50,
    });
    const opts = {
      pool,
      ilvl: 76,
      prices: { baseEx: 20 },
      includeEssences: false,
      includeForgemarks: false,
      includeFracturingOrb: false,
      includeDesecrate: false,
      includeFlux: true,
    };
    const single = solveCraftSspMdp({ ...opts, targets: ["T1 maximum Life"] })!;
    const twoTargets = solveCraftSspMdp({ ...opts, targets: ["T1 maximum Life", "T1 Fire Resistance"] })!;

    expect(single.converged).toBe(true);
    expect(twoTargets.converged).toBe(true);
    expect(twoTargets.optimalEvEx).toBeGreaterThanOrEqual(single.optimalEvEx - 1e-3);
  });

  it("keeps optimalEvEx monotonic on PR #303 counterexample 2 (includeFlux: false, fire_t1=237)", () => {
    const pool = makeSyntheticRingPool({
      life1: 50,
      life2: 100,
      mana: 200,
      eva: 200,
      phys: 50,
      fire: 237,
      cold: 200,
      light: 200,
      chaos: 50,
    });
    const opts = {
      pool,
      ilvl: 76,
      prices: { baseEx: 36 },
      includeEssences: false,
      includeForgemarks: false,
      includeFracturingOrb: false,
      includeDesecrate: false,
      includeFlux: false,
    };
    const single = solveCraftSspMdp({ ...opts, targets: ["T1 maximum Life"] })!;
    const twoTargets = solveCraftSspMdp({ ...opts, targets: ["T1 maximum Life", "T1 Fire Resistance"] })!;

    expect(single.converged).toBe(true);
    expect(twoTargets.converged).toBe(true);
    expect(twoTargets.optimalEvEx).toBeGreaterThanOrEqual(single.optimalEvEx - 1e-3);
  });

  it("keeps optimalEvEx monotonic across high-weight Flux and asymmetric topJunkGroup cases", () => {
    const cases = [
      {
        label: "high-weight fire with flux",
        weights: { life1: 50, life2: 100, mana: 200, eva: 200, phys: 50, fire: 237, cold: 200, light: 200, chaos: 50 },
        baseEx: 36,
        includeFlux: true,
      },
      {
        label: "dominant cold suffix vs mana prefix (bad1)",
        weights: { life1: 296, life2: 1806, mana: 538, eva: 255, phys: 1173, fire: 870, cold: 2064, light: 906, chaos: 1454 },
        baseEx: 21,
        includeFlux: true,
      },
      {
        label: "bhw switching from cold suffix to mana prefix (bad2)",
        weights: { life1: 258, life2: 1965, mana: 3200, eva: 1245, phys: 404, fire: 624, cold: 2065, light: 572, chaos: 350 },
        baseEx: 35,
        includeFlux: true,
      },
    ];

    for (const c of cases) {
      const opts = {
        pool: makeSyntheticRingPool(c.weights),
        ilvl: 76,
        prices: { baseEx: c.baseEx },
        includeEssences: false,
        includeForgemarks: false,
        includeFracturingOrb: false,
        includeDesecrate: false,
        includeFlux: c.includeFlux,
      };
      const single = solveCraftSspMdp({ ...opts, targets: ["T1 maximum Life"] })!;
      const twoTargets = solveCraftSspMdp({ ...opts, targets: ["T1 maximum Life", "T1 Fire Resistance"] })!;
      expect(twoTargets.optimalEvEx, c.label).toBeGreaterThanOrEqual(single.optimalEvEx - 1e-3);
    }
  });

  it("remains monotonic across 40 seeded random synthetic Ring pools with and without Flux", () => {
    let seed = 20261230;
    const nextRand = () => {
      seed = (seed * 1664525 + 1013904223) >>> 0;
      return seed / 4294967296;
    };
    const ri = (lo: number, hi: number) => lo + Math.floor(nextRand() * (hi - lo + 1));

    for (let i = 0; i < 40; i++) {
      const pool = makeSyntheticRingPool({
        life1: ri(50, 1500),
        life2: ri(100, 2000),
        mana: ri(200, 4000),
        eva: ri(200, 4000),
        phys: ri(50, 1500),
        fire: ri(50, 1500),
        cold: ri(200, 4000),
        light: ri(200, 4000),
        chaos: ri(50, 1500),
      });
      const baseEx = ri(0, 50);
      const ilvl = ri(76, 85);
      for (const includeFlux of [false, true]) {
        const opts = {
          pool,
          ilvl,
          prices: { baseEx },
          includeEssences: false,
          includeForgemarks: false,
          includeFracturingOrb: false,
          includeDesecrate: false,
          includeFlux,
        };
        const single = solveCraftSspMdp({ ...opts, targets: ["T1 maximum Life"] });
        const twoTargets = solveCraftSspMdp({ ...opts, targets: ["T1 maximum Life", "T1 Fire Resistance"] });
        if (single && twoTargets && single.converged && twoTargets.converged && !single.budgetGuardHit && !twoTargets.budgetGuardHit) {
          expect(
            twoTargets.optimalEvEx,
            `seed idx=${i}, includeFlux=${includeFlux}, baseEx=${baseEx}, ilvl=${ilvl}`,
          ).toBeGreaterThanOrEqual(single.optimalEvEx - 1e-3);
        }
      }
    }
  });

  it("models full without-replacement depletion symmetrically across all junk groups and preserves bhw state", () => {
    const pureTargetPool: ModPoolSpec = {
      itemClass: "Rings",
      maxPrefixes: 3,
      maxSuffixes: 3,
      tiers: [
        { id: "life_t1", group: "life", name: "Virile", text: "+# to maximum Life", side: "prefix", tier: 1, ilvl: 68, weight: 100 },
        { id: "mana_j", group: "mana", name: "Sapphire", text: "+# to maximum Mana", side: "prefix", tier: 1, ilvl: 60, weight: 2000 },
        { id: "eva_j", group: "eva", name: "Blurred", text: "+# to Evasion Rating", side: "prefix", tier: 1, ilvl: 60, weight: 2000 },
        { id: "arm_j", group: "armour", name: "Lacquered", text: "+# to Armour", side: "prefix", tier: 1, ilvl: 60, weight: 2000 },
        { id: "cold_j", group: "cold_res", name: "of the Glacier", text: "+#% to Cold Resistance", side: "suffix", tier: 1, ilvl: 60, weight: 2000 },
      ],
    };
    const res = solveCraftSspMdp({
      pool: pureTargetPool,
      ilvl: 82,
      targets: ["T1 maximum Life"],
      prices: { baseEx: 500, exaltEx: 1, sinistralExaltEx: 10000, dextralExaltEx: 10000 },
      includeEssences: false,
      includeForgemarks: false,
      includeFracturingOrb: false,
      includeDesecrate: false,
    })!;

    // At 0:0:0, hitProb = 100 / 8100. At 0:2:0 (2 of 3 junk prefix groups blocked, 1 suffix full), hitProb must increase substantially.
    const st0 = res.policy[sspStateKey(0, 0, 0)]!;
    const st2 = res.policy[sspStateKey(0, 2, 1)] ?? res.policy[sspStateKey(0, 2, 1, 0, 0, 0, 0, 1)]!;
    expect(st0.hitProb).toBeCloseTo(100 / 8100, 6);
    expect(st2.hitProb).toBeGreaterThan(st0.hitProb * 1.5);
    expect(Object.values(res.policy).some((e) => e.state.blockedHighWeight === 1)).toBe(true);
  });

  it("keeps optimalEvEx monotonic on bundled live Rings pool", () => {
    const ringsPool = resolveBundledModPool("Rings");
    expect(ringsPool).toBeDefined();
    for (const includeFlux of [false, true]) {
      const opts = {
        pool: ringsPool!,
        ilvl: 82,
        prices: { baseEx: 50 },
        includeEssences: false,
        includeForgemarks: false,
        includeFracturingOrb: false,
        includeDesecrate: false,
        includeFlux,
      };
      const single = solveCraftSspMdp({ ...opts, targets: ["T1 maximum Life"] })!;
      const twoTargets = solveCraftSspMdp({ ...opts, targets: ["T1 maximum Life", "T1 Fire Resistance"] })!;
      expect(single.converged).toBe(true);
      expect(twoTargets.converged).toBe(true);
      expect(twoTargets.optimalEvEx, `Rings includeFlux=${includeFlux}`).toBeGreaterThanOrEqual(single.optimalEvEx - 1e-3);
    }
  });
});
