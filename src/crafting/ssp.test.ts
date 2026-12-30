import { describe, expect, it } from "vitest";
import { resolveBundledModPool } from "../data/pools.js";
import type { ModPoolSpec } from "../types.js";
import { computeCraftPlan } from "./mdp.js";
import { adviseMidCraft } from "./midcraft.js";
import { computeCraftOdds } from "./odds.js";
import { DEFAULT_CRAFT_PRICES, mergeCraftPrices, solveCraftSspMdp, sspStateKey, summarizeDesecratedWeights } from "./ssp.js";
import { validateCraftStep } from "./validate.js";

const RARE_TARGET_RING_POOL: ModPoolSpec = {
  itemClass: "Rings",
  maxPrefixes: 3,
  maxSuffixes: 3,
  tiers: [
    { id: "life_t1", group: "life", name: "Virile", text: "+# to maximum Life", side: "prefix", ilvl: 68, weight: 250, tier: 1, ranges: [{ text: "+# to maximum Life", min: 100, max: 119 }] },
    { id: "phys_t1", group: "flat_phys", name: "Flaring", text: "Adds # to # Physical Damage to Attacks", side: "prefix", ilvl: 68, weight: 200, tier: 1, ranges: [{ text: "Adds # to # Physical Damage to Attacks", min: 20, max: 35 }] },
    // 4 distinct junk groups per side (preserving 12000 total junk weight/side) so 2-3 junk slots cannot exhaust the pool
    { id: "mana_junk", group: "mana", name: "Sapphire", text: "+# to maximum Mana", side: "prefix", ilvl: 62, weight: 3000, tier: 1 },
    { id: "eva_junk", group: "eva", name: "Blurred", text: "+# to Evasion Rating", side: "prefix", ilvl: 72, weight: 3000, tier: 1 },
    { id: "arm_junk", group: "armour", name: "Lacquered", text: "+# to Armour", side: "prefix", ilvl: 66, weight: 3000, tier: 1 },
    { id: "es_junk", group: "es", name: "Glimmering", text: "+# to maximum Energy Shield", side: "prefix", ilvl: 70, weight: 3000, tier: 1 },
    { id: "fire_t1", group: "fire_res", name: "of the Volcano", text: "+#% to Fire Resistance", side: "suffix", ilvl: 60, weight: 300, tier: 1, ranges: [{ text: "+#% to Fire Resistance", min: 41, max: 45 }] },
    { id: "chaos_t1", group: "chaos_res", name: "of Bameth", text: "+#% to Chaos Resistance", side: "suffix", ilvl: 65, weight: 200, tier: 1, ranges: [{ text: "+#% to Chaos Resistance", min: 24, max: 27 }] },
    { id: "cold_junk", group: "cold_res", name: "of the Glacier", text: "+#% to Cold Resistance", side: "suffix", ilvl: 64, weight: 3000, tier: 1 },
    { id: "light_junk", group: "light_res", name: "of the Tempest", text: "+#% to Lightning Resistance", side: "suffix", ilvl: 74, weight: 3000, tier: 1 },
    { id: "regen_junk", group: "life_regen", name: "of the Newt", text: "# Life Regeneration per second", side: "suffix", ilvl: 68, weight: 3000, tier: 1 },
    { id: "acc_junk", group: "accuracy", name: "of the Falcon", text: "+# to Accuracy Rating", side: "suffix", ilvl: 70, weight: 3000, tier: 1 },
  ],
};

describe("SSP MDP Essences & Conquerors 1.0 Forgemark/Bloodvial", () => {
  it("resolves default prices and aliases for Essences, Forgemarks, and Bloodvials", () => {
    expect(DEFAULT_CRAFT_PRICES.greaterEssenceEx).toBe(3.16);
    expect(DEFAULT_CRAFT_PRICES.perfectEssenceEx).toBe(4.29);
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
    expect(omitted.mechanicsUsed).not.toContain("forgemark_reforge");
    expect(omitted.mechanicsUsed).not.toContain("bloodvial_reforge");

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

  it("selects verified PoE2 1.0.0 Essence from fresh base (0,0,0), refuses illegal Ring T1 Essences, and honors essenceTargetIndices", () => {
    // Illegal Ring T1 targets must NEVER use Essences
    const illegalRingBaseline = solveCraftSspMdp({
      pool: RARE_TARGET_RING_POOL,
      ilvl: 82,
      targets: ["T1 maximum Life", "T1 Fire Resistance"],
    })!;
    const illegalRingWithEss = solveCraftSspMdp({
      pool: RARE_TARGET_RING_POOL,
      ilvl: 82,
      targets: ["T1 maximum Life", "T1 Fire Resistance"],
      includeEssences: true,
    })!;
    expect(illegalRingWithEss.mechanicsUsed).not.toContain("essence_greater");
    expect(illegalRingWithEss.mechanicsUsed).not.toContain("essence_perfect");
    expect(illegalRingWithEss.optimalEvEx).toBeCloseTo(illegalRingBaseline.optimalEvEx, 6);

    // Legal Ring targets ("maximum Life" -> Essence of the Body, "Fire Resistance" -> Greater Essence of Insulation)
    const baseline = solveCraftSspMdp({
      pool: RARE_TARGET_RING_POOL,
      ilvl: 82,
      targets: ["maximum Life", "Fire Resistance"],
      includeEssences: false,
    })!;
    const withEssence = solveCraftSspMdp({
      pool: RARE_TARGET_RING_POOL,
      ilvl: 82,
      targets: ["maximum Life", "Fire Resistance"],
      includeEssences: true,
    })!;

    expect(withEssence.converged).toBe(true);
    expect(withEssence.optimalEvEx).toBeLessThan(baseline.optimalEvEx);
    expect(withEssence.mechanicsUsed).toContain("essence_greater");

    const startEntry = withEssence.policy[sspStateKey(0, 0, 0)]!;
    expect(startEntry.actionId).toBe("essence_greater");
    expect(startEntry.action).toMatch(/Essence of the Body|Greater Essence of Insulation/);
    expect(startEntry.hitProb).toBe(1);
    // Essence of the Body on Rings is tier "normal" (8 ex), not greater (45 ex)
    expect(startEntry.costEx).toBeLessThan(DEFAULT_CRAFT_PRICES.greaterEssenceEx);
    expect(startEntry.costEx).toBeGreaterThan(0);

    const probSum = startEntry.transitions.reduce((s, t) => s + t.prob, 0);
    expect(probSum).toBeCloseTo(1, 10);
    // Placing 1 affix on a 3P/3S base leaves 2P/3S or 3P/2S open -> proportional junk split
    if (startEntry.transitions[0]?.hitMask === 1) {
      const pJunkP = startEntry.transitions.find((t) => t.junkP === 1 && t.junkS === 0)?.prob ?? 0;
      const pJunkS = startEntry.transitions.find((t) => t.junkP === 0 && t.junkS === 1)?.prob ?? 0;
      expect(pJunkP).toBeCloseTo(2 / 5, 10);
      expect(pJunkS).toBeCloseTo(3 / 5, 10);
    } else if (startEntry.transitions[0]?.hitMask === 2) {
      const pJunkP = startEntry.transitions.find((t) => t.junkP === 1 && t.junkS === 0)?.prob ?? 0;
      const pJunkS = startEntry.transitions.find((t) => t.junkP === 0 && t.junkS === 1)?.prob ?? 0;
      expect(pJunkP).toBeCloseTo(3 / 5, 10);
      expect(pJunkS).toBeCloseTo(2 / 5, 10);
    }

    // Single-target craft finishes immediately via exact Essence ("Essence of the Body" on Rings)
    const singleTarget = solveCraftSspMdp({
      pool: RARE_TARGET_RING_POOL,
      ilvl: 82,
      targets: ["maximum Life"],
      includeEssences: true,
      prices: { baseEx: 15, alchemyEx: 1, greaterEssenceEx: 45 },
    })!;
    expect(singleTarget.policy[sspStateKey(0, 0, 0)]?.actionId).toBe("essence_greater");
    expect(singleTarget.policy[sspStateKey(0, 0, 0)]?.action).toContain("Essence of the Body");
    // Single-target normal Essence of the Body (synced to live 1.0.0c normalEssenceEx = 2 ex)
    expect(singleTarget.optimalEvEx).toBeCloseTo(15 + 1 + 2, 6);

    // essenceTargetIndices restricts deterministic Essence eligibility strictly to index 1 (Greater Essence of Ruin)
    const restricted = solveCraftSspMdp({
      pool: RARE_TARGET_RING_POOL,
      ilvl: 82,
      targets: ["Cold Resistance", "Chaos Resistance"],
      includeEssences: true,
      essenceTargetIndices: [1],
    })!;
    const restrictedStart = restricted.policy[sspStateKey(0, 0, 0)]!;
    expect(restrictedStart.actionId).toBe("essence_greater");
    expect(restrictedStart.action).toContain("Greater Essence of Ruin");
    expect(restrictedStart.transitions.every((t) => t.hitMask === 2)).toBe(true);
    for (const entry of Object.values(restricted.policy)) {
      if (entry.actionId === "essence_greater" || entry.actionId === "essence_perfect") {
        expect(entry.action).toContain("Greater Essence of Ruin");
      }
    }

    // Empty essenceTargetIndices produces identical EV to baseline
    const emptyEssence = solveCraftSspMdp({
      pool: RARE_TARGET_RING_POOL,
      ilvl: 82,
      targets: ["maximum Life", "Fire Resistance"],
      includeEssences: true,
      essenceTargetIndices: [],
    })!;
    expect(emptyEssence.optimalEvEx).toBeCloseTo(baseline.optimalEvEx, 6);

    // 1-slot item base (Body Armours 1P/0S) adds 0 junk on Greater Essence of the Body
    const singleSlotPool: ModPoolSpec = {
      itemClass: "Body Armours",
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
      targets: ["maximum Life"],
      includeEssences: true,
    })!;
    const singleSlotStart = singleSlotSsp.policy[sspStateKey(0, 0, 0)]!;
    expect(singleSlotStart.actionId).toBe("essence_greater");
    expect(singleSlotStart.action).toContain("Greater Essence of the Body");
    expect(singleSlotStart.transitions).toEqual([{ hitMask: 1, junkP: 0, junkS: 0, prob: 1 }]);
  });

  it("uses Perfect Essence (with & without Crystallisation Omens) when junk > hits and avoids nuking lone hit when junk === 0", () => {
    const bowPerfectPool: ModPoolSpec = {
      itemClass: "Bows",
      maxPrefixes: 3,
      maxSuffixes: 3,
      tiers: [
        { id: "pct_phys_t1", group: "pct_phys", name: "Merciless", text: "#% increased Physical Damage", side: "prefix", ilvl: 82, weight: 200, tier: 1 },
        // 4 distinct junk groups per side (preserving 12000 total junk weight/side) so (1, 2, 2) cannot exhaust the pool
        { id: "mana_junk", group: "mana", name: "Sapphire", text: "+# to maximum Mana", side: "prefix", ilvl: 62, weight: 3000, tier: 1 },
        { id: "acc_junk", group: "acc", name: "of Precision", text: "+# to Accuracy Rating", side: "prefix", ilvl: 62, weight: 3000, tier: 1 },
        { id: "fire_flat_junk", group: "flat_fire", name: "Flaming", text: "Adds # to # Fire Damage to Attacks", side: "prefix", ilvl: 62, weight: 3000, tier: 1 },
        { id: "cold_flat_junk", group: "flat_cold", name: "Frosted", text: "Adds # to # Cold Damage to Attacks", side: "prefix", ilvl: 62, weight: 3000, tier: 1 },
        { id: "as_junk", group: "as", name: "of Acclaim", text: "#% increased Attack Speed", side: "suffix", ilvl: 62, weight: 3000, tier: 1 },
        { id: "crit_junk", group: "crit", name: "of Destruction", text: "#% increased Critical Hit Chance", side: "suffix", ilvl: 62, weight: 3000, tier: 1 },
        { id: "str_junk", group: "str", name: "of the Brute", text: "+# to Strength", side: "suffix", ilvl: 62, weight: 3000, tier: 1 },
        { id: "dex_junk", group: "dex", name: "of the Fox", text: "+# to Dexterity", side: "suffix", ilvl: 62, weight: 3000, tier: 1 },
      ],
    };

    const withPerfectUnomened = solveCraftSspMdp({
      pool: bowPerfectPool,
      ilvl: 82,
      targets: ["T1 % phys", "+2 attack skills"],
      includeEssences: true,
      prices: {
        baseEx: 400,
        alchemyEx: 1,
        greaterEssenceEx: 45,
        perfectEssenceEx: 150,
        sinistralCrystallisationEx: 99999,
        dextralCrystallisationEx: 99999,
      },
    })!;
    const withoutPerfect = solveCraftSspMdp({
      pool: bowPerfectPool,
      ilvl: 82,
      targets: ["T1 % phys", "+2 attack skills"],
      includeEssences: true,
      prices: {
        baseEx: 400,
        alchemyEx: 1,
        greaterEssenceEx: 45,
        perfectEssenceEx: 99999,
        sinistralCrystallisationEx: 99999,
        dextralCrystallisationEx: 99999,
      },
    });
    expect(withoutPerfect).toBeDefined();
    expect(withPerfectUnomened.converged).toBe(true);
    expect(withPerfectUnomened.mechanicsUsed).toContain("essence_perfect");

    // At state (1, 2, 2): 1 prefix hit + 4 junk -> un-omened Perfect Essence of Battle has 4/5 (80%) clean hit & 1/5 collateral
    const junkHeavyState = withPerfectUnomened.policy[sspStateKey(1, 2, 2)]!;
    expect(junkHeavyState.actionId).toBe("essence_perfect");
    expect(junkHeavyState.action).toContain("Perfect Essence of Battle");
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
    const zeroJunkState = withPerfectUnomened.policy[sspStateKey(1, 0, 0)]!;
    expect(zeroJunkState.actionId).not.toBe("essence_perfect");

    // With affordable Dextral Crystallisation, (1, 2, 2) removes suffix safely with 100% hitProb (zero collateral to prefix hit!)
    const withDextralCryst = solveCraftSspMdp({
      pool: bowPerfectPool,
      ilvl: 82,
      targets: ["T1 % phys", "+2 attack skills"],
      includeEssences: true,
      prices: {
        baseEx: 400,
        alchemyEx: 1,
        perfectEssenceEx: 150,
        dextralCrystallisationEx: 40,
      },
    })!;
    const dexState = withDextralCryst.policy[sspStateKey(1, 2, 2)]!;
    expect(dexState.actionId).toBe("essence_perfect");
    expect(dexState.action).toContain("Omen of Dextral Crystallisation + Perfect Essence of Battle");
    expect(dexState.hitProb).toBeCloseTo(1, 10);
  });

  it("models Conquerors 1.0 1-time Reforge (reforged: 0|1), Bloodvial suffix craft, preserveLockedProb sensitivity, and Serle's Triumph / Astrid's Creativity", () => {
    const noForgemark = solveCraftSspMdp({
      pool: RARE_TARGET_RING_POOL,
      ilvl: 82,
      targets: ["T1 maximum Life", "T1 Fire Resistance", "T1 flat phys"],
      includeFlux: false,
      prices: { baseEx: 500, alchemyEx: 1, forgemarkEx: 40, bloodvialEx: 30, whittlingEx: 400 },
    })!;

    const withForgemark = solveCraftSspMdp({
      pool: RARE_TARGET_RING_POOL,
      ilvl: 82,
      targets: ["T1 maximum Life", "T1 Fire Resistance", "T1 flat phys"],
      includeForgemarks: true,
      includeFlux: false,
      prices: { baseEx: 500, alchemyEx: 1, forgemarkEx: 40, bloodvialEx: 30, whittlingEx: 400 },
    })!;

    expect(withForgemark.converged).toBe(true);
    expect(withForgemark.optimalEvEx).toBeLessThan(noForgemark.optimalEvEx);
    expect(
      withForgemark.mechanicsUsed.includes("forgemark_reforge") ||
        withForgemark.mechanicsUsed.includes("bloodvial_reforge"),
    ).toBe(true);
    expect(withForgemark.provisionalNotes.some((n) => /Varric's Reforging Bench/i.test(n))).toBe(true);

    // At state (3, 2, 1): 2 hits locked (prefix + suffix), prefixes full with 2 junk prefixes + 1 junk suffix -> 1-time Reforge transitions to reforged: 1
    const lockedJunkState = withForgemark.policy[sspStateKey(3, 2, 1)]!;
    expect(lockedJunkState.actionId).toBe("forgemark_reforge");
    // Batch Forgemark charges N * forgemarkEx for N marked junk mods (here 2 junk prefixes * 40 = 80 ex)
    expect(lockedJunkState.costEx).toBe(80);
    expect(lockedJunkState.transitions.every((t) => t.hitMask === withForgemark.goalMask || t.reforged === 1)).toBe(true);
    expect(lockedJunkState.prematureLockWarning).toBeUndefined();

    // Once reforged (reforged === 1), cannot reforge again!
    const alreadyReforged = withForgemark.policy[sspStateKey(3, 2, 1, 0, 1)]!;
    expect(alreadyReforged.actionId).not.toBe("forgemark_reforge");
    expect(alreadyReforged.actionId).not.toBe("bloodvial_reforge");

    // Lowering preserveLockedProb increases EV monotonically and splits failure across locked hit bits
    const prob80 = solveCraftSspMdp({
      pool: RARE_TARGET_RING_POOL,
      ilvl: 82,
      targets: ["T1 maximum Life", "T1 Fire Resistance", "T1 flat phys"],
      includeFlux: false,
      forgemarkConfig: { enabled: true, preserveLockedProb: 0.8 },
      prices: { baseEx: 500, alchemyEx: 1, forgemarkEx: 40, bloodvialEx: 30, whittlingEx: 400 },
    })!;
    const prob50 = solveCraftSspMdp({
      pool: RARE_TARGET_RING_POOL,
      ilvl: 82,
      targets: ["T1 maximum Life", "T1 Fire Resistance", "T1 flat phys"],
      includeFlux: false,
      forgemarkConfig: { enabled: true, preserveLockedProb: 0.5 },
      prices: { baseEx: 500, alchemyEx: 1, forgemarkEx: 40, bloodvialEx: 30, whittlingEx: 400 },
    })!;

    expect(withForgemark.optimalEvEx).toBeLessThanOrEqual(prob80.optimalEvEx + 1e-6);
    expect(prob80.optimalEvEx).toBeLessThanOrEqual(prob50.optimalEvEx + 1e-6);

    const state80 = prob80.policy[sspStateKey(3, 2, 1)]!;
    if (state80.actionId === "forgemark_reforge") {
      const lostHitProb = state80.transitions
        .filter((t) => (t.hitMask & 3) !== 3)
        .reduce((s, t) => s + t.prob, 0);
      expect(lostHitProb).toBeGreaterThan(0.15);
      expect(lostHitProb).toBeLessThanOrEqual(0.2 + 1e-9);
    }

    // Premature-lock warning surfaces when locking only 1 target below minTargetsBeforeLock=2
    const premature = solveCraftSspMdp({
      pool: RARE_TARGET_RING_POOL,
      ilvl: 82,
      targets: ["T1 maximum Life", "T1 Fire Resistance"],
      forgemarkConfig: { enabled: true, preserveLockedProb: 1.0, minTargetsBeforeLock: 2 },
      prices: { baseEx: 5000, alchemyEx: 1, forgemarkEx: 20, bloodvialEx: 500 },
    })!;
    // At full-slot state (1, 2, 3): 1 hit locked + 5 junk -> optimal policy uses Forgemark Reforge prematurely
    const oneHitJunk = premature.policy[sspStateKey(1, 2, 3)]!;
    expect(oneHitJunk.actionId).toBe("forgemark_reforge");
    expect(oneHitJunk.prematureLockWarning).toMatch(/Premature lock warning/i);
    expect(premature.prematureLockWarning).toMatch(/Premature lock warning/i);
    expect(premature.provisionalNotes.some((n) => /Premature lock warning/i.test(n))).toBe(true);

    // Raising allowance via minTargetsBeforeLock=1 clears premature-lock warning
    const allowedSingleLock = solveCraftSspMdp({
      pool: RARE_TARGET_RING_POOL,
      ilvl: 82,
      targets: ["T1 maximum Life", "T1 Fire Resistance"],
      forgemarkConfig: { enabled: true, preserveLockedProb: 1.0, minTargetsBeforeLock: 1 },
      prices: { baseEx: 5000, alchemyEx: 1, forgemarkEx: 20, bloodvialEx: 500 },
    })!;
    expect(allowedSingleLock.policy[sspStateKey(1, 2, 3)]?.prematureLockWarning).toBeUndefined();
    expect(allowedSingleLock.prematureLockWarning).toBeUndefined();

    // Serle's Triumph raises maxSuffixes to 4 and Astrid's Creativity records mechanic/note
    const withSerle = solveCraftSspMdp({
      pool: RARE_TARGET_RING_POOL,
      ilvl: 82,
      targets: ["T1 maximum Life", "T1 Fire Resistance"],
      serleTriumph: true,
      astridCreativityEnabled: true,
    })!;
    expect(withSerle.maxSuffixes).toBe(4);
    expect(withSerle.mechanicsUsed).toContain("serle_triumph");
    expect(withSerle.mechanicsUsed).toContain("astrid_creativity");
    expect(withSerle.provisionalNotes.some((n) => /Serle's Triumph/i.test(n))).toBe(true);
    expect(withSerle.provisionalNotes.some((n) => /Astrid's Creativity/i.test(n))).toBe(true);
  });

  it("integrates Essences and Forgemarks in computeCraftPlan with Bellman monotonicity and exact Monte Carlo convergence", () => {
    const basePlan = computeCraftPlan({
      pool: RARE_TARGET_RING_POOL,
      ilvl: 82,
      targets: ["maximum Life", "Fire Resistance", "T1 flat phys"],
      prices: { baseEx: 400, alchemyEx: 1, greaterEssenceEx: 45, perfectEssenceEx: 180, forgemarkEx: 260, bloodvialEx: 110 },
      sims: 500,
      seed: 123,
    });
    const essPlan = computeCraftPlan({
      pool: RARE_TARGET_RING_POOL,
      ilvl: 82,
      targets: ["maximum Life", "Fire Resistance", "T1 flat phys"],
      prices: { baseEx: 400, alchemyEx: 1, greaterEssenceEx: 45, perfectEssenceEx: 180, forgemarkEx: 260, bloodvialEx: 110 },
      includeEssences: true,
      sims: 500,
      seed: 123,
    });
    const fmPlan = computeCraftPlan({
      pool: RARE_TARGET_RING_POOL,
      ilvl: 82,
      targets: ["maximum Life", "Fire Resistance", "T1 flat phys"],
      prices: { baseEx: 400, alchemyEx: 1, greaterEssenceEx: 45, perfectEssenceEx: 180, forgemarkEx: 260, bloodvialEx: 110 },
      includeForgemarks: true,
      forgemarkConfig: { preserveLockedProb: 0.9, minTargetsBeforeLock: 2 },
      sims: 500,
      seed: 123,
    });
    const combinedPlan = computeCraftPlan({
      pool: RARE_TARGET_RING_POOL,
      ilvl: 82,
      targets: ["maximum Life", "Fire Resistance", "T1 flat phys"],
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
    expect(combinedPlan.provisional_notes?.some((n) => /Varric's Reforging Bench/i.test(n))).toBe(true);
    expect(combinedPlan.p10_exalted).toBeLessThanOrEqual(combinedPlan.p50_exalted);
    expect(combinedPlan.p50_exalted).toBeLessThanOrEqual(combinedPlan.p80_exalted);
    expect(combinedPlan.p80_exalted).toBeLessThanOrEqual(combinedPlan.p95_exalted);

    // Direct rollout check: Monte Carlo sample mean tracks Bellman optimalEvEx within 5%
    const ssp = solveCraftSspMdp({
      pool: RARE_TARGET_RING_POOL,
      ilvl: 82,
      targets: ["maximum Life", "Fire Resistance", "T1 flat phys"],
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
      let ue: 0 | 1 | 2 = 0;
      let rf: 0 | 1 = 0;
      let hd: 0 | 1 = 0;
      let fl: 0 | 1 = 0;
      let bhw: 0 | 1 = 0;
      let cost = ssp.restartCostEx;
      while (hm !== ssp.goalMask) {
        const entry = ssp.policy[sspStateKey(hm, jp, js, ue, rf, hd, fl, bhw)]!;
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
        ue = tr.usedEssence ?? 0;
        rf = tr.reforged ?? 0;
        hd = tr.hasDesecrated ?? 0;
        fl = tr.fracturedLocked ?? 0;
        bhw = tr.blockedHighWeight ?? 0;
      }
      simTotal += cost;
    }
    const simMean = simTotal / simCount;
    expect(Math.abs(simMean - ssp.optimalEvEx) / ssp.optimalEvEx).toBeLessThan(0.05);
  });
});

describe("Plain Chaos Orb / Greater Chaos Orb / Perfect Chaos Orb (no-omen)", () => {
  it("selects plain Chaos / Greater Chaos spam on an expensive ilvl 82 Warmonger Bow (baseEx: 1500) instead of restarting or paying 700+ ex for Whittling", () => {
    const bowPool = resolveBundledModPool("Warmonger Bow")!;
    const ssp = solveCraftSspMdp({
      pool: bowPool,
      ilvl: 82,
      targets: ["T1 increased Physical Damage"],
      prices: { baseEx: 1500 },
    })!;

    expect(ssp.converged).toBe(true);
    expect(ssp.restartStatesCount).toBe(0);
    expect(ssp.mechanicsUsed.some((m) => m === "chaos" || m === "chaos_greater" || m === "chaos_perfect")).toBe(true);
    expect(ssp.mechanicsUsed).not.toContain("whittling_chaos");
    expect(ssp.mechanicsUsed).not.toContain("sinistral_erasure");

    // Once prefixes are filled with junk (0:3:0), plain Chaos / Greater Chaos dominates over Annul (53 ex), Whittling (708 ex), and Restart (1501 ex)
    const fullJunkP = ssp.policy[sspStateKey(0, 3, 0)]!;
    expect(["chaos", "chaos_greater", "chaos_perfect"]).toContain(fullJunkP.actionId);
    expect(fullJunkP.costEx).toBeLessThan(100);
    expect(fullJunkP.shouldRestart).toBe(false);

    // When Exalt is expensive or on a 1-mod Rare (0:1:0) with cheap Chaos, 1-mod Rare deterministically Chaos-spams
    const chaosSpamSsp = solveCraftSspMdp({
      pool: bowPool,
      ilvl: 82,
      targets: ["T1 increased Physical Damage"],
      prices: { baseEx: 1500, exaltEx: 15, greaterExaltEx: 40, chaosEx: 10, greaterChaosEx: 25 },
    })!;
    expect(chaosSpamSsp.converged).toBe(true);
    const oneModRare = chaosSpamSsp.policy[sspStateKey(0, 1, 0)]!;
    expect(["chaos", "chaos_greater", "chaos_perfect"]).toContain(oneModRare.actionId);
    expect(oneModRare.shouldRestart).toBe(false);

    // computeCraftPlan stays valid under validateCraftPlan and uses plain Chaos mechanics
    const plan = computeCraftPlan({
      pool: bowPool,
      ilvl: 82,
      targets: ["T1 increased Physical Damage"],
      prices: { baseEx: 1500 },
      sims: 300,
      seed: 19,
    });
    expect(plan.reachable).toBe(true);
    expect(plan.validation?.blocked ?? 0).toBe(0);
    expect(plan.validation?.unrecognized ?? 0).toBe(0);
    expect(plan.mechanics_used.some((m) => m === "chaos" || m === "chaos_greater" || m === "chaos_perfect")).toBe(true);
    expect(plan.mechanics_used).not.toContain("whittling_chaos");
  });

  it("ensures plain Chaos transition probabilities sum to 1.0 across both 0-keeper and 1-keeper states", () => {
    const ssp = solveCraftSspMdp({
      pool: RARE_TARGET_RING_POOL,
      ilvl: 82,
      targets: ["T1 maximum Life", "T1 Fire Resistance"],
      prices: {
        baseEx: 5000,
        exaltEx: 50,
        greaterExaltEx: 100,
        perfectExaltEx: 500,
        sinistralExaltEx: 200,
        dextralExaltEx: 200,
        greaterExaltationEx: 9999,
        chaosEx: 5,
        greaterChaosEx: 15,
        perfectChaosEx: 50,
        whittlingEx: 9999,
        sinistralErasureEx: 9999,
        dextralErasureEx: 9999,
        annulEx: 9999,
        sinistralAnnulEx: 9999,
        dextralAnnulEx: 9999,
      },
    })!;
    expect(ssp.converged).toBe(true);

    // 0-keeper 1-mod Rare state (0, 1, 0)
    const zeroKeeperOneMod = ssp.policy[sspStateKey(0, 1, 0)]!;
    expect(["chaos", "chaos_greater", "chaos_perfect"]).toContain(zeroKeeperOneMod.actionId);
    const sum0 = zeroKeeperOneMod.transitions.reduce((acc, tr) => acc + tr.prob, 0);
    expect(sum0).toBeCloseTo(1.0, 9);

    // 1-keeper state with junk (1, 2, 3) — slots full, must use plain Chaos (only cheap removal)
    const oneKeeperFull = ssp.policy[sspStateKey(1, 2, 3)]!;
    expect(["chaos", "chaos_greater", "chaos_perfect"]).toContain(oneKeeperFull.actionId);
    const sum1 = oneKeeperFull.transitions.reduce((acc, tr) => acc + tr.prob, 0);
    expect(sum1).toBeCloseTo(1.0, 9);
    // Removing 1 of 6 mods uniformly gives a 1/6 chance to drop keeper bit 0 (unless immediately re-rolled)
    const droppedKeeperProb = oneKeeperFull.transitions
      .filter((tr) => (tr.hitMask & 1) === 0)
      .reduce((acc, tr) => acc + tr.prob, 0);
    expect(droppedKeeperProb).toBeGreaterThan(0.1);
    expect(droppedKeeperProb).toBeLessThan(1 / 6 + 1e-6);

    // Validate plain Chaos / Greater Chaos / Perfect Chaos steps directly in validateCraftStep
    const oneModRareItem = {
      itemClass: "Bows",
      baseType: "Warmonger Bow",
      ilvl: 82,
      rarity: "rare" as const,
      mods: [{ text: "+15 to Accuracy Rating", side: "suffix" as const }],
    };
    for (const action of ["Chaos Orb", "Greater Chaos Orb (lvl >= 35)", "Perfect Chaos Orb (lvl >= 50)"]) {
      const { result } = validateCraftStep(oneModRareItem, { action, target: "T1 increased Physical Damage" });
      expect(result.status).toBe("ok");
    }
  });

  it("recommends plain Chaos / Greater Chaos in midcraft.ts on a 1-mod junk Rare and a 0-keeper bricked Rare", () => {
    const bowPool = resolveBundledModPool("Warmonger Bow")!;

    // Case 1: 1-mod Rare with a conflicting low-tier junk flat Physical Damage mod (blocks Exalt, Chaos deterministically replaces it)
    const oneModConflictingPaste = `Item Class: Bows
Rarity: Rare
Bramble Horn
Warmonger Bow
--------
Item Level: 82
--------
Adds 2 to 5 Physical Damage
`;
    const advOneMod = adviseMidCraft({
      item_text: oneModConflictingPaste,
      pool: bowPool,
      targets: ["T1 flat phys"],
      prices: { baseEx: 1500 },
    });
    expect(advOneMod.recommended_action).toMatch(/^(?:Greater |Perfect )?Chaos Orb/i);
    expect(advOneMod.recommended_action).not.toMatch(/Whittling|Annulment/i);

    // Case 2: Fractured Rare with 1 non-fractured junk mod (0 non-fractured keepers)
    const fracturedOneJunkPaste = `Item Class: Bows
Rarity: Rare
Gale String
Warmonger Bow
--------
Item Level: 82
--------
25% increased Attack Speed (fractured)
+15 to Accuracy Rating
`;
    const advFrac = adviseMidCraft({
      item_text: fracturedOneJunkPaste,
      pool: bowPool,
      targets: ["T1 increased Physical Damage"],
    });
    expect(advFrac.recommended_action).toMatch(/^(?:Greater |Perfect )?Chaos Orb/i);
    expect(advFrac.alternatives.some((a) => /^Chaos Orb$/.test(a.action))).toBe(true);
    expect(advFrac.alternatives.some((a) => /^Greater Chaos Orb/.test(a.action))).toBe(true);

    // Case 3: 0-keeper Rare with 3 junk prefixes (prefix-full) on an expensive base
    const prefixFullJunkPaste = `Item Class: Bows
Rarity: Rare
Viper Mark
Warmonger Bow
--------
Item Level: 82
--------
Adds 2 to 5 Fire Damage
Adds 2 to 6 Cold Damage
Adds 1 to 10 Lightning Damage
`;
    const advPrefixFull = adviseMidCraft({
      item_text: prefixFullJunkPaste,
      pool: bowPool,
      targets: ["T1 increased Physical Damage"],
      prices: { baseEx: 1500 },
    });
    expect(advPrefixFull.recommended_action).toMatch(/^(?:Greater |Perfect )?Chaos Orb/i);
    expect(advPrefixFull.recommended_action).not.toMatch(/Whittling|Annulment/i);
  });
});

describe("Desecrated weightKnown estimation", () => {
  const basePrefix = {
    id: "base_life",
    group: "life",
    name: "Virile",
    text: "+# to maximum Life",
    side: "prefix" as const,
    ilvl: 68,
    weight: 5000,
    tier: 1,
  };

  it("classifies uniform, mixed and fully verified Desecrated pools from weightKnown", () => {
    expect(
      summarizeDesecratedWeights([
        { weight: 1, weightKnown: false },
        { weight: 1, weightKnown: false },
      ]),
    ).toEqual({ isUniformEstimate: true, isMixedWeightEstimate: false, useEstimatedWeights: true });

    expect(
      summarizeDesecratedWeights([
        { weight: 1, weightKnown: false },
        { weight: 500, weightKnown: true },
      ]),
    ).toEqual({ isUniformEstimate: false, isMixedWeightEstimate: true, useEstimatedWeights: true });

    expect(
      summarizeDesecratedWeights([
        { weight: 1, weightKnown: true },
        { weight: 500 },
      ]),
    ).toEqual({ isUniformEstimate: false, isMixedWeightEstimate: false, useEstimatedWeights: false });
  });

  const desTier = (
    id: string,
    group: string,
    text: string,
    weight: number,
    weightKnown: boolean,
  ): ModPoolSpec["tiers"][number] => ({
    id,
    group,
    name: "Kurgal's",
    text,
    side: "prefix",
    ilvl: 60,
    weight,
    tier: 1,
    influence: "Desecrated",
    weightKnown,
  });

  it("computes uniform odds over the Desecrated-only pool when every tier is weightKnown=false", () => {
    const pool: ModPoolSpec = {
      itemClass: "Rings",
      maxPrefixes: 3,
      maxSuffixes: 3,
      tiers: [
        basePrefix,
        desTier("des_target", "des_minion", "Minions deal #% increased Damage", 1, false),
        desTier("des_pacified", "des_pacified", "Enemies Pinned by you are Pacified", 1, false),
        desTier("des_noele", "des_noele", "Deal no Elemental Damage", 1, false),
        desTier("des_echo", "des_echo", "Trigger Eternal Screams when you Pin a target", 1, false),
      ],
    };
    const res = computeCraftOdds({ pool, ilvl: 82, target: "Minions deal #% increased Damage", lever: "desecrate" });
    expect(res.desecratedWeightsEstimated).toBe(true);
    expect(res.totalPoolWeight).toBe(4);
    expect(res.targetWeight).toBe(1);
    // Well of Souls offers 3 distinct groups out of 4 equally weighted groups -> 3/4.
    expect(res.hitProbability).toBeCloseTo(0.75, 6);
    expect(res.warnings?.some((w) => /placeholder w=1 weights/.test(w))).toBe(true);
    expect(res.warnings?.some((w) => /mixed pool/i.test(w))).toBeFalsy();
  });

  it("flags mixed known/placeholder Desecrated pools and still estimates uniformly", () => {
    const pool: ModPoolSpec = {
      itemClass: "Rings",
      maxPrefixes: 3,
      maxSuffixes: 3,
      tiers: [
        basePrefix,
        desTier("des_target", "des_minion", "Minions deal #% increased Damage", 500, true),
        desTier("des_pacified", "des_pacified", "Enemies Pinned by you are Pacified", 1, false),
        desTier("des_noele", "des_noele", "Deal no Elemental Damage", 1, false),
        desTier("des_echo", "des_echo", "Trigger Eternal Screams when you Pin a target", 1, false),
      ],
    };
    const res = computeCraftOdds({ pool, ilvl: 82, target: "Minions deal #% increased Damage", lever: "desecrate" });
    expect(res.desecratedWeightsEstimated).toBe(true);
    expect(res.totalPoolWeight).toBe(4);
    expect(res.targetWeight).toBe(1);
    expect(res.hitProbability).toBeCloseTo(0.75, 6);
    expect(res.warnings?.some((w) => /mixed pool/i.test(w))).toBe(true);
  });

  it("does not treat a verified weight of 1 as a placeholder", () => {
    const pool: ModPoolSpec = {
      itemClass: "Rings",
      maxPrefixes: 3,
      maxSuffixes: 3,
      tiers: [
        desTier("des_target", "des_minion", "Minions deal #% increased Damage", 1, true),
        desTier("des_pacified", "des_pacified", "Enemies Pinned by you are Pacified", 10, true),
        desTier("des_noele", "des_noele", "Deal no Elemental Damage", 1, true),
        desTier("des_echo", "des_echo", "Trigger Eternal Screams when you Pin a target", 1, true),
      ],
    };
    const res = computeCraftOdds({ pool, ilvl: 82, target: "Minions deal #% increased Damage", lever: "desecrate" });
    expect(res.desecratedWeightsEstimated).toBeUndefined();
    expect(res.totalPoolWeight).toBe(13);
    expect(res.targetWeight).toBe(1);
    // Weighted draws over 4 groups differ from the uniform 3/4 estimate.
    expect(res.hitProbability).toBeLessThan(0.75);
    expect(res.warnings?.some((w) => /Desecrated mod weights are estimated/i.test(w))).toBeFalsy();
  });
});

describe("Cycle 3A SSP safety guards", () => {
  it("never emits omen_of_light_annul from a state that already holds a Desecrated-only target", () => {
    const pool: ModPoolSpec = {
      itemClass: "Rings",
      maxPrefixes: 3,
      maxSuffixes: 3,
      tiers: [
        { id: "life_t1", group: "life", name: "Virile", text: "+# to maximum Life", side: "prefix", ilvl: 68, weight: 250, tier: 1 },
        { id: "mana_junk", group: "mana", name: "Sapphire", text: "+# to maximum Mana", side: "prefix", ilvl: 62, weight: 4000, tier: 1 },
        { id: "eva_junk", group: "eva", name: "Blurred", text: "+# to Evasion Rating", side: "prefix", ilvl: 72, weight: 4000, tier: 1 },
        { id: "fire_t1", group: "fire_res", name: "of the Volcano", text: "+#% to Fire Resistance", side: "suffix", ilvl: 60, weight: 300, tier: 1 },
        { id: "cold_junk", group: "cold_res", name: "of the Glacier", text: "+#% to Cold Resistance", side: "suffix", ilvl: 64, weight: 4000, tier: 1 },
        { id: "light_junk", group: "light_res", name: "of the Tempest", text: "+#% to Lightning Resistance", side: "suffix", ilvl: 74, weight: 4000, tier: 1 },
        {
          id: "des_target",
          group: "des_minion",
          name: "Abyssal",
          text: "Minions deal #% increased Damage",
          side: "prefix",
          ilvl: 1,
          weight: 500,
          tier: 1,
          desecratedOnly: true,
          weightKnown: true,
          source: "desecrated",
        },
        {
          id: "des_junk",
          group: "des_pacified",
          name: "Abyssal Junk",
          text: "Enemies Pinned by you are Pacified",
          side: "prefix",
          ilvl: 1,
          weight: 500,
          tier: 1,
          desecratedOnly: true,
          weightKnown: true,
          source: "desecrated",
        },
      ],
    };

    const res = solveCraftSspMdp({
      pool,
      ilvl: 82,
      targets: ["Minions deal #% increased Damage", "+# to maximum Life"],
      includeDesecrate: true,
      budgetOnly: false,
      prices: {
        ...DEFAULT_CRAFT_PRICES,
        omenOfLightEx: 0.01,
        annulEx: 0.01,
        chaosEx: 500,
        greaterChaosEx: 500,
        perfectChaosEx: 500,
        whittlingEx: 500,
      },
    });
    expect(res).not.toBeNull();
    const desBit = 1 << res!.targetGroups.indexOf("des_minion");
    expect(desBit).toBeGreaterThan(0);

    for (const [key, entry] of Object.entries(res!.policy)) {
      const m = /^(\d+):(\d+):(\d+)(?::ess2?)?(:ref)?(:des)?/.exec(key);
      if (!m) continue;
      const hitMask = Number(m[1]);
      const hasDes = Boolean(m[5]);
      if ((hitMask & desBit) !== 0 && hasDes) {
        expect(entry.actionId).not.toBe("omen_of_light_annul");
      }
      if (entry.actionId === "omen_of_light_annul") {
        // Any state legitimately emitting Omen of Light must NOT already hold the Desecrated-only target.
        expect(hitMask & desBit).toBe(0);
      }
    }
  });

  it("disables rare-replace Essences/Alloys and Reforge actions if CORE_STATE_CAP drops dimensions on a 6-target craft", () => {
    const ringPool = resolveBundledModPool("Rings");
    expect(ringPool).not.toBeNull();

    const targets = [
      "+# to maximum Life",
      "Adds # to # Physical Damage to Attacks",
      "+# to maximum Mana",
      "+#% to Fire Resistance",
      "+#% to Cold Resistance",
      "+#% to Lightning Resistance",
    ];
    const res = solveCraftSspMdp({
      pool: ringPool!,
      ilvl: 82,
      targets,
      astridCreativityEnabled: true,
      includeEssences: true,
      includeForgemarks: true,
    });
    expect(res).not.toBeNull();
    expect(res!.budgetGuardHit).toBe(true);

    const forbiddenAfterCap = new Set([
      "essence_perfect",
      "alloy_rare_replace",
      "transcendent_alloy",
      "forgemark_reforge",
      "bloodvial_reforge",
    ]);
    for (const entry of Object.values(res!.policy)) {
      expect(forbiddenAfterCap.has(entry.actionId)).toBe(false);
    }
    expect(res!.mechanicsUsed.includes("sanguar_upgrade")).toBe(false);
  });
});
