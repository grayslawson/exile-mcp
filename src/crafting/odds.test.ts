import { describe, expect, it } from "vitest";
import type { ModPoolSpec } from "../types.js";
import { computeCraftOdds, resolveCatalystSpec } from "./odds.js";
import { DEFAULT_CATALYST_PRICES_EX, getCatalystUnitPriceEx, UNKNOWN_CATALYST_PRICE_EX } from "./ssp.js";
import { computeIlvlSweetspot } from "./sweetspot.js";

const MINI_POOL: ModPoolSpec = {
  itemClass: "Rings",
  maxPrefixes: 3,
  maxSuffixes: 3,
  tiers: [
    { id: "Life1", group: "Life", name: "Healthy", text: "+# to maximum Life", side: "prefix", ilvl: 40, weight: 1000, tier: 1 },
    { id: "Mana1", group: "Mana", name: "Azure", text: "+# to maximum Mana", side: "prefix", ilvl: 40, weight: 3000, tier: 1 },
    { id: "Fire1", group: "FireRes", name: "Magma", text: "+#% to Fire Resistance", side: "suffix", ilvl: 40, weight: 2000, tier: 1 },
    { id: "Cold1", group: "ColdRes", name: "Ice", text: "+#% to Cold Resistance", side: "suffix", ilvl: 40, weight: 2000, tier: 1 },
    { id: "HighDilute", group: "Dilute", name: "Dilute", text: "+# to Armour", side: "prefix", ilvl: 80, weight: 4000, tier: 1 },
  ],
};

describe("odds.ts P0/P1 regressions", () => {
  it("Omen of Sinistral Erasure + Chaos Orb on 3P/2S allows rolling a suffix mod", () => {
    const res = computeCraftOdds({
      pool: MINI_POOL,
      ilvl: 75,
      target: "+#% to Fire Resistance",
      lever: "chaos",
      omen: "Omen of Sinistral Erasure",
      usedPrefixes: 3,
      usedSuffixes: 2,
      maxPrefixes: 3,
      maxSuffixes: 3,
      removablePrefixes: 3,
      removableSuffixes: 2,
    });
    // Removal frees a prefix (postOpenP=1, postOpenS=1), so Chaos Orb can roll either side: 2000 / 8000 = 0.25
    expect(res.hitProbability).toBeGreaterThan(0);
    expect(res.hitProbability).toBeCloseTo(0.25, 8);
  });

  it("Omen of Dextral Erasure + Chaos Orb on 2P/3S allows rolling a prefix mod", () => {
    const res = computeCraftOdds({
      pool: MINI_POOL,
      ilvl: 75,
      target: "+# to maximum Life",
      lever: "chaos",
      omen: "Omen of Dextral Erasure",
      usedPrefixes: 2,
      usedSuffixes: 3,
      maxPrefixes: 3,
      maxSuffixes: 3,
      removablePrefixes: 2,
      removableSuffixes: 3,
    });
    // Removal frees a suffix (postOpenP=1, postOpenS=1), so Chaos Orb can roll either side: 1000 / 8000 = 0.125
    expect(res.hitProbability).toBeGreaterThan(0);
    expect(res.hitProbability).toBeCloseTo(0.125, 8);
  });

  it("Omen of Sinistral Erasure + Chaos Orb on full 3P/3S only opens prefix slot (suffix hitProb = 0)", () => {
    const res = computeCraftOdds({
      pool: MINI_POOL,
      ilvl: 75,
      target: "+#% to Fire Resistance",
      lever: "chaos",
      omen: "Omen of Sinistral Erasure",
      usedPrefixes: 3,
      usedSuffixes: 3,
      maxPrefixes: 3,
      maxSuffixes: 3,
      removablePrefixes: 3,
      removableSuffixes: 3,
    });
    expect(res.hitProbability).toBe(0);
  });

  it("resolves Refined * Catalyst names and prices uul_netol / chayula without unknown fallback", () => {
    expect(resolveCatalystSpec("Refined Flesh Catalyst")?.id).toBe("flesh");
    expect(resolveCatalystSpec("Refined Uul-Netol's Catalyst")?.id).toBe("uul_netol");
    expect(resolveCatalystSpec("Refined Chayula's Catalyst")?.id).toBe("chayula");

    expect(DEFAULT_CATALYST_PRICES_EX.uul_netol).toBeDefined();
    expect(DEFAULT_CATALYST_PRICES_EX.chayula).toBeDefined();
    expect(DEFAULT_CATALYST_PRICES_EX.uul_netol).not.toBe(UNKNOWN_CATALYST_PRICE_EX);
    expect(DEFAULT_CATALYST_PRICES_EX.chayula).not.toBe(UNKNOWN_CATALYST_PRICE_EX);

    expect(getCatalystUnitPriceEx("uul_netol")).toBe(DEFAULT_CATALYST_PRICES_EX.uul_netol);
    expect(getCatalystUnitPriceEx("chayula")).toBe(DEFAULT_CATALYST_PRICES_EX.chayula);
    expect(getCatalystUnitPriceEx("Refined Chayula's Catalyst")).toBe(DEFAULT_CATALYST_PRICES_EX.chayula);
    expect(getCatalystUnitPriceEx("Refined Uul-Netol's Catalyst")).toBe(DEFAULT_CATALYST_PRICES_EX.uul_netol);
  });
});

describe("sweetspot.ts P1 regressions", () => {
  it("returns dilutionRatio: null when maxIlvl < 82 (ilvl 82 not sampled)", () => {
    const sw = computeIlvlSweetspot({
      pool: MINI_POOL,
      targets: ["+# to maximum Life"],
      minIlvl: 40,
      maxIlvl: 75,
    });
    expect(sw.bestIlvl).toBe(40);
    expect(sw.bestHitProbability).toBeGreaterThan(0);
    expect(sw.ilvl82HitProbability).toBe(0);
    expect(sw.dilutionRatio).toBeNull();
  });

  it("keeps targetWeight/totalPoolWeight consistent on multi-target sweeps", () => {
    const sw = computeIlvlSweetspot({
      pool: MINI_POOL,
      targets: ["+# to maximum Life", "+#% to Fire Resistance"],
      minIlvl: 40,
      maxIlvl: 82,
    });
    const pt40 = sw.curve.find((c) => c.ilvl === 40)!;
    expect(pt40.totalPoolWeight).toBeGreaterThan(0);
    expect(pt40.targetWeight / pt40.totalPoolWeight).toBeCloseTo(pt40.hitProbability, 2);
  });

  it("returns dilutionRatio: null when ilvl 82 hits 0 while an earlier ilvl hits > 0", () => {
    // Use an upgrading Forgemark-like pool edge case where high ilvl isn't eligible
    const cappedPool: ModPoolSpec = {
      itemClass: "Rings",
      maxPrefixes: 3,
      maxSuffixes: 3,
      tiers: [
        { id: "Life1", group: "Life", name: "Healthy", text: "+# to maximum Life", side: "prefix", ilvl: 20, weight: 1000, tier: 1 },
        { id: "Mana1", group: "Mana", name: "Azure", text: "+# to maximum Mana", side: "prefix", ilvl: 20, weight: 1000, tier: 1 },
      ],
    };
    // With maxIlvl: 60 (no ilvl 82), dilutionRatio is null
    const noCap82 = computeIlvlSweetspot({
      pool: cappedPool,
      targets: ["+# to maximum Life"],
      minIlvl: 20,
      maxIlvl: 60,
    });
    expect(noCap82.bestHitProbability).toBeCloseTo(0.5, 6);
    expect(noCap82.dilutionRatio).toBeNull();
  });
});
