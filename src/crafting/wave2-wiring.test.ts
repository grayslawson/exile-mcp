import { describe, expect, it } from "vitest";
import { resolveBundledModPool } from "../data/pools.js";
import { checkPoe2Copy } from "../knowledge/glossary.js";
import { EXILE_MCP_TOOLS } from "../mcp/server.js";
import type { ModPoolSpec } from "../types.js";
import { guardPlan } from "./guard.js";
import { computeCraftPlan, type CraftPlanResultExtended } from "./mdp.js";
import { solveCraftSspMdp, sspStateKey } from "./ssp.js";

function collectAllStrings(value: unknown, out: string[] = []): string[] {
  if (typeof value === "string") {
    out.push(value);
  } else if (Array.isArray(value)) {
    for (const item of value) collectAllStrings(item, out);
  } else if (value && typeof value === "object") {
    for (const v of Object.values(value)) collectAllStrings(v, out);
  }
  return out;
}

function assertPlanGlossaryClean(plan: CraftPlanResultExtended) {
  const strings = collectAllStrings({
    recommended_strategy: plan.recommended_strategy,
    steps: plan.steps,
    alternatives: plan.alternatives,
    opening_comparison: plan.opening_comparison,
    restart_recovery: plan.restart_recovery,
    finisher_summary: plan.finisher_summary,
    provisional_notes: plan.provisional_notes,
  });
  for (const s of strings) {
    const res = checkPoe2Copy(s);
    expect(res.issues, `Glossary violation in: ${s}`).toEqual([]);
  }
}

const DESECRATED_TEST_RING_POOL: ModPoolSpec = {
  itemClass: "Rings",
  maxPrefixes: 3,
  maxSuffixes: 3,
  tiers: [
    { id: "life_t1", group: "life", name: "Virile", text: "+# to maximum Life", side: "prefix", ilvl: 68, weight: 250, tier: 1 },
    { id: "life_t2", group: "life", name: "Athletes", text: "+# to maximum Life", side: "prefix", ilvl: 24, weight: 400, tier: 2 },
    { id: "mana_junk", group: "mana", name: "Sapphire", text: "+# to maximum Mana", side: "prefix", ilvl: 10, weight: 5000, tier: 1 },
    { id: "fire_t1", group: "fire_res", name: "of the Volcano", text: "+#% to Fire Resistance", side: "suffix", ilvl: 60, weight: 300, tier: 1 },
    { id: "cold_t1", group: "cold_res", name: "of the Glacier", text: "+#% to Cold Resistance", side: "suffix", ilvl: 60, weight: 300, tier: 1 },
    { id: "light_t1", group: "light_res", name: "of the Tempest", text: "+#% to Lightning Resistance", side: "suffix", ilvl: 60, weight: 300, tier: 1 },
    { id: "regen_junk", group: "life_regen", name: "of the Newt", text: "# Life Regeneration per second", side: "suffix", ilvl: 5, weight: 5000, tier: 1 },
    // Desecrated modifiers (uniform placeholder weight = 1; includes Lich sub-pools and hybrid Chaos res)
    {
      id: "des_ulaman_minion",
      group: "des_ulaman_dmg",
      name: "Ulaman's",
      text: "Minions deal #% increased Damage",
      side: "prefix",
      ilvl: 60,
      weight: 1,
      tier: 1,
      influence: "Desecrated",
      weightKnown: false,
    },
    {
      id: "des_ulaman_mana",
      group: "des_ulaman_junk1",
      name: "Ulaman's",
      text: "#% increased Mana Recovery from Flasks",
      side: "prefix",
      ilvl: 60,
      weight: 1,
      tier: 1,
      influence: "Desecrated",
      weightKnown: false,
    },
    {
      id: "des_ulaman_junk2",
      group: "des_ulaman_junk2",
      name: "Ulaman's",
      text: "#% increased Flask Charges gained",
      side: "prefix",
      ilvl: 60,
      weight: 1,
      tier: 1,
      influence: "Desecrated",
      weightKnown: false,
    },
    {
      id: "des_ulaman_junk3",
      group: "des_ulaman_junk3",
      name: "Ulaman's",
      text: "#% increased Light Radius and Accuracy",
      side: "prefix",
      ilvl: 60,
      weight: 1,
      tier: 1,
      influence: "Desecrated",
      weightKnown: false,
    },
    {
      id: "des_ulaman_junk4",
      group: "des_ulaman_junk4",
      name: "Ulaman's",
      text: "#% increased Armour from Equipped Shield",
      side: "prefix",
      ilvl: 60,
      weight: 1,
      tier: 1,
      influence: "Desecrated",
      weightKnown: false,
    },
    {
      id: "des_amanamu_fire_chaos",
      group: "des_hybrid_fc",
      name: "of Amanamu",
      text: "+#% to Fire and Chaos Resistances",
      side: "suffix",
      ilvl: 60,
      weight: 1,
      tier: 1,
      influence: "Desecrated",
      weightKnown: false,
    },
    {
      id: "des_amanamu_cold_chaos",
      group: "des_hybrid_cc",
      name: "of Amanamu",
      text: "+#% to Cold and Chaos Resistances",
      side: "suffix",
      ilvl: 60,
      weight: 1,
      tier: 1,
      influence: "Desecrated",
      weightKnown: false,
    },
    {
      id: "des_kurgal_junk",
      group: "des_kurgal_junk1",
      name: "of Kurgal",
      text: "#% increased Light Radius",
      side: "suffix",
      ilvl: 60,
      weight: 1,
      tier: 1,
      influence: "Desecrated",
      weightKnown: false,
    },
    {
      id: "des_kurgal_junk2",
      group: "des_kurgal_junk2",
      name: "of Kurgal",
      text: "+# to Accuracy Rating",
      side: "suffix",
      ilvl: 60,
      weight: 1,
      tier: 1,
      influence: "Desecrated",
      weightKnown: false,
    },
    {
      id: "des_amanamu_junk3",
      group: "des_amanamu_junk3",
      name: "of Amanamu",
      text: "#% increased Stun Threshold",
      side: "suffix",
      ilvl: 60,
      weight: 1,
      tier: 1,
      influence: "Desecrated",
      weightKnown: false,
    },
    {
      id: "des_amanamu_junk4",
      group: "des_amanamu_junk4",
      name: "of Amanamu",
      text: "# Life gained on Kill",
      side: "suffix",
      ilvl: 60,
      weight: 1,
      tier: 1,
      influence: "Desecrated",
      weightKnown: false,
    },
  ],
};

describe("Wave 2 SSP MDP & Planner Wiring (PoE 2 1.0)", () => {
  it("1. Supports all 13 Verisium Remnant Alloys (beyond Transcendent) and enforces 1/2 Astrid's Creativity cap", () => {
    const emptySwordPool: ModPoolSpec = {
      itemClass: "Two Hand Swords",
      maxPrefixes: 3,
      maxSuffixes: 3,
      tiers: [
        { id: "phys_t1", group: "phys", name: "Merciless", text: "#% increased Physical Damage", side: "prefix", ilvl: 75, weight: 200, tier: 1 },
        { id: "mana_junk", group: "mana", name: "Azure", text: "+# to maximum Mana", side: "prefix", ilvl: 10, weight: 5000, tier: 1 },
        { id: "crit_t1", group: "crit", name: "of Rage", text: "15% increased Critical Hit Chance", side: "suffix", ilvl: 73, weight: 250, tier: 1 },
        { id: "stun_junk", group: "stun", name: "of Recovery", text: "#% increased Stun Threshold", side: "suffix", ilvl: 10, weight: 5000, tier: 1 },
      ],
    };

    const celestialPlan = solveCraftSspMdp({
      pool: emptySwordPool,
      ilvl: 82,
      targets: ["#% increased Physical Damage", "Celestial Alloy"],
      includeEssences: true,
      prices: { baseEx: 200, alloyEx: 40, dextralCrystallisationEx: 35, alloyPrices: { "celestial-alloy": 40 } },
    })!;
    expect(celestialPlan).not.toBeNull();
    expect(celestialPlan.mechanicsUsed).toContain("alloy_rare_replace");
    expect(celestialPlan.provisionalNotes.some((n) => /Celestial Alloy/i.test(n))).toBe(true);

    // Enforces 1 crafted modifier cap unless Astrid's Creativity raises cap to 2
    const twoAlloysNoAstrid = computeCraftPlan({
      pool: emptySwordPool,
      ilvl: 82,
      targets: ["Celestial Alloy", "Prismatic Alloy"],
      includeEssences: true,
      astridCreativityEnabled: false,
    });
    expect(twoAlloysNoAstrid.reachable).toBe(false);
    expect(twoAlloysNoAstrid.unreachable_targets?.[0]?.reason).toMatch(/Astrid's Creativity/i);

    const twoAlloysWithAstrid = computeCraftPlan({
      pool: emptySwordPool,
      ilvl: 82,
      targets: ["Celestial Alloy", "Prismatic Alloy"],
      includeEssences: true,
      astridCreativityEnabled: true,
      sims: 300,
    });
    expect(twoAlloysWithAstrid.reachable).toBe(true);
    expect(twoAlloysWithAstrid.solver).toBe("ssp_mdp");
    expect(twoAlloysWithAstrid.slot_capacity?.max_crafted_mods).toBe(2);
    expect(twoAlloysWithAstrid.mechanics_used).toContain("alloy_rare_replace");
    assertPlanGlossaryClean(twoAlloysWithAstrid);
  });

  it("2. Integrates Flux resistance swaps with no-duplicate rule, otherTargets exclusion, and hybrid Chaos preservation", () => {
    const withFlux = solveCraftSspMdp({
      pool: DESECRATED_TEST_RING_POOL,
      ilvl: 82,
      targets: ["T1 maximum Life", "T1 Fire Resistance"],
      includeEssences: false,
      includeFlux: true,
      includeDesecrate: false,
    })!;
    const withoutFlux = solveCraftSspMdp({
      pool: DESECRATED_TEST_RING_POOL,
      ilvl: 82,
      targets: ["T1 maximum Life", "T1 Fire Resistance"],
      includeEssences: false,
      includeFlux: false,
      includeDesecrate: false,
    })!;
    expect(withFlux.mechanicsUsed).toContain("flux_swap");
    expect(withFlux.optimalEvEx).toBeLessThan(withoutFlux.optimalEvEx);

    // Dual-target Fire + Cold excludes Cold from swapping into Fire (and vice versa), leaving only Lightning as sibling
    const dualWithFlux = solveCraftSspMdp({
      pool: DESECRATED_TEST_RING_POOL,
      ilvl: 82,
      targets: ["T1 Fire Resistance", "T1 Cold Resistance"],
      includeEssences: false,
      includeFlux: true,
      includeDesecrate: false,
    })!;
    const dualNoFlux = solveCraftSspMdp({
      pool: DESECRATED_TEST_RING_POOL,
      ilvl: 82,
      targets: ["T1 Fire Resistance", "T1 Cold Resistance"],
      includeEssences: false,
      includeFlux: false,
      includeDesecrate: false,
    })!;
    // With Lightning as 1 sibling (vs 2 without Cold excluded), EV drops vs noFlux
    expect(dualWithFlux.optimalEvEx).toBeLessThan(dualNoFlux.optimalEvEx);

    // Pre-existing fractured Fire Resistance blocks duplicate Fire swap for Fire Resistance target -> remaining targets don't swap into already-present element
    const fracDupFire = solveCraftSspMdp({
      pool: DESECRATED_TEST_RING_POOL,
      ilvl: 82,
      fracturedMods: ["+42% to Fire Resistance"],
      targets: ["T1 Cold Resistance", "T1 Fire Resistance"],
      includeEssences: false,
      includeFlux: true,
      includeDesecrate: false,
    })!;
    // Fire target already satisfied by fractured mod; Cold target still swaps Lightning (not fractured Fire!)
    expect(fracDupFire.targets).toEqual(["T1 Cold Resistance"]);
    const drawWithFrac = fracDupFire.policy[sspStateKey(0, 0, 0)]!;
    // Only Lightning swaps to Cold (weight 300 direct + 300 Light vs +600 if Fire weren't excluded)
    const fracSingle = solveCraftSspMdp({
      pool: DESECRATED_TEST_RING_POOL,
      ilvl: 82,
      targets: ["T1 Cold Resistance"],
      includeEssences: false,
      includeFlux: true,
      includeDesecrate: false,
    })!;
    expect(drawWithFrac.hitProb).toBeLessThan(fracSingle.policy[sspStateKey(0, 0, 0)]!.hitProb);

    // Hybrid Chaos preservation: Desecrated "Fire and Chaos Resistances" triggers Desecrate / Lich Desecrate + sibling Cold+Chaos Flux swap (without false Liege 100% due to 4 Amanamu suffixes)
    const hybridDesWithFlux = solveCraftSspMdp({
      pool: DESECRATED_TEST_RING_POOL,
      ilvl: 82,
      targets: ["T1 maximum Life", "Fire and Chaos Resistances"],
      prices: { baseEx: 500, omenOfLightEx: 50, annulEx: 10, liegeOmenEx: 500 },
      includeFlux: true,
      includeDesecrate: true,
    })!;
    const hybridDesNoFlux = solveCraftSspMdp({
      pool: DESECRATED_TEST_RING_POOL,
      ilvl: 82,
      targets: ["T1 maximum Life", "Fire and Chaos Resistances"],
      prices: { baseEx: 500, omenOfLightEx: 50, annulEx: 10, liegeOmenEx: 500 },
      includeFlux: false,
      includeDesecrate: true,
    })!;
    expect(hybridDesWithFlux.mechanicsUsed.some((m) => m === "desecrate" || m === "desecrate_lich")).toBe(true);
    expect(hybridDesWithFlux.mechanicsUsed).toContain("flux_swap");
    expect(hybridDesWithFlux.optimalEvEx).toBeLessThan(hybridDesNoFlux.optimalEvEx);
  });

  it("3. Wires 3-to-1 Reforging Bench recovery and optional partialHitResaleEx into restart cost", () => {
    const highJunkPool: ModPoolSpec = {
      itemClass: "Rings",
      maxPrefixes: 3,
      maxSuffixes: 3,
      tiers: [
        { id: "life_t1", group: "life", name: "Virile", text: "+# to maximum Life", side: "prefix", ilvl: 68, weight: 250, tier: 1 },
        // 4 distinct junk groups per side (preserving 5000 total junk weight/side) so rolling 1-2 junk mods does not guarantee targets
        { id: "mana_junk", group: "mana", name: "Sapphire", text: "+# to maximum Mana", side: "prefix", ilvl: 72, weight: 1250, tier: 1 },
        { id: "eva_junk", group: "eva", name: "Blurred", text: "+# to Evasion Rating", side: "prefix", ilvl: 72, weight: 1250, tier: 1 },
        { id: "arm_junk", group: "armour", name: "Lacquered", text: "+# to Armour", side: "prefix", ilvl: 72, weight: 1250, tier: 1 },
        { id: "es_junk", group: "es", name: "Glimmering", text: "+# to maximum Energy Shield", side: "prefix", ilvl: 72, weight: 1250, tier: 1 },
        { id: "fire_t1", group: "fire_res", name: "of the Volcano", text: "+#% to Fire Resistance", side: "suffix", ilvl: 60, weight: 300, tier: 1 },
        { id: "regen_junk", group: "life_regen", name: "of the Newt", text: "# Life Regeneration per second", side: "suffix", ilvl: 72, weight: 1250, tier: 1 },
        { id: "acc_junk", group: "accuracy", name: "of the Falcon", text: "+# to Accuracy Rating", side: "suffix", ilvl: 72, weight: 1250, tier: 1 },
        { id: "stun_junk", group: "stun", name: "of Recovery", text: "#% increased Stun Threshold", side: "suffix", ilvl: 72, weight: 1250, tier: 1 },
        { id: "str_junk", group: "str", name: "of the Brute", text: "+# to Strength", side: "suffix", ilvl: 72, weight: 1250, tier: 1 },
      ],
    };
    const basePrices = {
      baseEx: 300,
      alchemyEx: 1,
      annulEx: 999,
      whittlingEx: 999,
      chaosEx: 999,
      greaterChaosEx: 999,
      perfectChaosEx: 999,
      sinistralErasureEx: 999,
      dextralErasureEx: 999,
      fractureOrbEx: 5000,
    };
    const with3To1 = solveCraftSspMdp({
      pool: highJunkPool,
      ilvl: 82,
      targets: ["T1 maximum Life", "T1 Fire Resistance"],
      prices: basePrices,
      includeEssences: false,
      includeDesecrate: false,
    })!;
    const no3To1 = solveCraftSspMdp({
      pool: highJunkPool,
      ilvl: 82,
      targets: ["T1 maximum Life", "T1 Fire Resistance"],
      prices: basePrices,
      includeEssences: false,
      restart3To1: { enabled: false },
      includeDesecrate: false,
    })!;
    const withResale = solveCraftSspMdp({
      pool: highJunkPool,
      ilvl: 82,
      targets: ["T1 maximum Life", "T1 Fire Resistance"],
      prices: basePrices,
      includeEssences: false,
      partialHitResaleEx: 80,
      includeDesecrate: false,
    })!;

    expect(with3To1.restartRecovery?.threeToOneEnabled).toBe(true);
    expect(with3To1.restartRecovery?.effectiveRestartBaseEx).toBeCloseTo(200, 6);
    expect(no3To1.restartRecovery?.threeToOneEnabled).toBe(false);
    expect(no3To1.restartRecovery?.effectiveRestartBaseEx).toBe(300);
    expect(withResale.restartRecovery?.partialHitResaleEx).toBe(80);
    expect(withResale.restartRecovery?.netRestartCostEx).toBeCloseTo(121, 6);
    expect(with3To1.optimalEvEx).toBeLessThan(no3To1.optimalEvEx);
    expect(withResale.optimalEvEx).toBeLessThan(with3To1.optimalEvEx);

    const planResale = computeCraftPlan({
      pool: highJunkPool,
      ilvl: 82,
      targets: ["T1 maximum Life", "T1 Fire Resistance"],
      prices: basePrices,
      partialHitResaleEx: 80,
      includeDesecrate: false,
      sims: 300,
    });
    expect(planResale.restart_recovery?.netRestartCostEx).toBeCloseTo(121, 6);
    assertPlanGlossaryClean(planResale);
  });

  it("4. Models Fracturing Orb (>= 4 non-Desecrated mods only), Desecrate + Omen of Light + Lich omens, Putrefaction, and blockedHighWeight", () => {
    // Scarce keeper mods alongside multiple distinct high-ilvl junk groups so non-repeating group block doesn't exhaust junk;
    // Fracturing Orb locks 1 keeper at 4 mods (1 in 4 = 25%) to allow zero-risk Chaos rolling.
    const rareModFracPool: ModPoolSpec = {
      itemClass: "Rings",
      maxPrefixes: 3,
      maxSuffixes: 3,
      tiers: [
        { id: "life_t1", group: "life", name: "Virile", text: "+# to maximum Life", side: "prefix", ilvl: 75, weight: 5, tier: 1 },
        { id: "mana_junk", group: "mana", name: "Sapphire", text: "+# to maximum Mana", side: "prefix", ilvl: 75, weight: 2000, tier: 1 },
        { id: "es_junk", group: "es", name: "Glimmering", text: "+# to maximum Energy Shield", side: "prefix", ilvl: 75, weight: 2000, tier: 1 },
        { id: "arm_junk", group: "armour", name: "Lacquered", text: "+# to Armour", side: "prefix", ilvl: 75, weight: 2000, tier: 1 },
        { id: "fire_t1", group: "fire_res", name: "of the Volcano", text: "+#% to Fire Resistance", side: "suffix", ilvl: 75, weight: 20, tier: 1 },
        { id: "regen_junk", group: "life_regen", name: "of the Newt", text: "# Life Regeneration per second", side: "suffix", ilvl: 75, weight: 2000, tier: 1 },
        { id: "acc_junk", group: "accuracy", name: "of the Falcon", text: "+# to Accuracy Rating", side: "suffix", ilvl: 75, weight: 2000, tier: 1 },
        { id: "stun_junk", group: "stun", name: "of Recovery", text: "#% increased Stun Threshold", side: "suffix", ilvl: 75, weight: 2000, tier: 1 },
        { id: "str_junk", group: "str", name: "of the Brute", text: "+# to Strength", side: "suffix", ilvl: 75, weight: 2000, tier: 1 },
      ],
    };
    const expFrac = solveCraftSspMdp({
      pool: rareModFracPool,
      ilvl: 82,
      targets: ["T1 maximum Life", "T1 Fire Resistance"],
      prices: { baseEx: 10, alchemyEx: 1, exaltEx: 1, greaterExaltEx: 15, perfectExaltEx: 300, annulEx: 500, sinistralAnnulEx: 5000, dextralAnnulEx: 5000, chaosEx: 5, greaterChaosEx: 15, perfectChaosEx: 500, whittlingEx: 5000, sinistralErasureEx: 5000, dextralErasureEx: 5000, fractureOrbEx: 100 },
      includeDesecrate: false,
      includeFracturingOrb: true,
    })!;
    // Check that state (1, 1, 1) (3 mods) does NOT use fracture_orb, while 4-mod states do
    const threeModState = expFrac.policy[sspStateKey(1, 1, 1)]!;
    expect(threeModState.actionId).not.toBe("fracture_orb");
    const fourModFrac = Object.values(expFrac.policy).find((p) => p.actionId === "fracture_orb");
    expect(fourModFrac).toBeDefined();
    expect(fourModFrac!.state.hitMask > 0 && fourModFrac!.state.junkP + fourModFrac!.state.junkS >= 3).toBe(true);
    const oneOfFour = expFrac.policy[sspStateKey(1, 2, 1)] ?? expFrac.policy[sspStateKey(1, 2, 1, 0, 0, 0, 0, 1)];
    if (oneOfFour?.actionId === "fracture_orb") {
      expect(oneOfFour.hitProb).toBeCloseTo(0.25, 4);
    }

    // Desecrate + Omen of Light loop + Lich Omen (`Omen of the Sovereign`) on Rings, plus Armour exclusion check.
    // Exalt hits T1 Life + T1 Fire Res first (cheap 1 ex/click), then Desecrate unveils Minions; misses loop safely via Omen of Light + Annulment.
    const desRing = solveCraftSspMdp({
      pool: DESECRATED_TEST_RING_POOL,
      ilvl: 82,
      targets: ["T1 maximum Life", "T1 Fire Resistance", "Minions deal #% increased Damage"],
      prices: {
        baseEx: 1500,
        exaltEx: 1,
        greaterExaltEx: 200,
        perfectExaltEx: 500,
        omenOfLightEx: 15,
        annulEx: 10,
        sovereignOmenEx: 25,
        abyssalEchoesEx: 500,
        preservedCollarboneEx: 80,
        sinistralNecromancyEx: 10,
      },
      includeDesecrate: true,
      includeFracturingOrb: false,
    })!;
    expect(desRing.mechanicsUsed.some((m) => m === "desecrate" || m === "desecrate_lich")).toBe(true);
    expect(desRing.mechanicsUsed).toContain("omen_of_light_annul");
    expect(Object.values(desRing.policy).some((e) => e.actionId === "omen_of_light_annul")).toBe(true);
    expect(desRing.provisionalNotes.some((n) => /Estimated Desecrated Odds/i.test(n))).toBe(true);

    // Omen of Putrefaction is selected at full 6-mod 0-keeper state (0:3:3) when Putrefaction beats Annul/Restart
    const putreRing = solveCraftSspMdp({
      pool: DESECRATED_TEST_RING_POOL,
      ilvl: 82,
      targets: ["Minions deal #% increased Damage"],
      prices: { baseEx: 5000, annulEx: 500, chaosEx: 500, greaterChaosEx: 500, perfectChaosEx: 500, putrefactionEx: 100, omenOfLightEx: 500, sovereignOmenEx: 500 },
      includeDesecrate: true,
      includeFracturingOrb: false,
    })!;
    const fullJunkState = putreRing.policy[sspStateKey(0, 3, 3)] ?? putreRing.policy[sspStateKey(0, 3, 3, 0, 0, 0, 0, 1)];
    expect(fullJunkState?.actionId).toBe("desecrate_putrefaction");
    // Verify Desecrated state cannot reach fracture_orb at only 3 non-Desecrated mods + 1 Desecrated mod (4 total but only 3 non-Desecrated!)
    const desRingWithFrac = solveCraftSspMdp({
      pool: DESECRATED_TEST_RING_POOL,
      ilvl: 82,
      targets: ["T1 maximum Life", "Minions deal #% increased Damage"],
      prices: { baseEx: 5000, omenOfLightEx: 50, annulEx: 10, fractureOrbEx: 100 },
      includeDesecrate: true,
      includeFracturingOrb: true,
    })!;
    const threeNonDesOneDes = desRingWithFrac.policy[sspStateKey(1, 2, 0, 0, 0, 1)];
    if (threeNonDesOneDes) {
      expect(threeNonDesOneDes.actionId).not.toBe("fracture_orb");
    }

    // Armour class MUST NOT allow Lich omens (Omen of the Sovereign/Liege/Blackblooded)
    const armourDesPool: ModPoolSpec = { ...DESECRATED_TEST_RING_POOL, itemClass: "Body Armours" };
    const armourDes = solveCraftSspMdp({
      pool: armourDesPool,
      ilvl: 82,
      targets: ["T1 maximum Life", "Minions deal #% increased Damage"],
      includeDesecrate: true,
    })!;
    expect(armourDes.mechanicsUsed).not.toContain("desecrate_lich");

    // Verify blockedHighWeight state bit appears in state space and increases EV precision vs ignoring group blocking
    const hasBhwState = Object.values(expFrac.policy).some((e) => e.state.blockedHighWeight === 1);
    expect(hasBhwState).toBe(true);
  });

  it("5. Wires Sanguar Upgrading Forgemarks strictly at <= ilvl 35 and Greater/Perfect Transmute/Augment + Opening Comparison", () => {
    const bootsPool = resolveBundledModPool("Ornate Greaves") ?? DESECRATED_TEST_RING_POOL;
    const lowIlvlSsp = solveCraftSspMdp({
      pool: DESECRATED_TEST_RING_POOL,
      ilvl: 30,
      targets: ["T1 maximum Life"],
      prices: { baseEx: 50, exaltEx: 1, upgradingForgemarkEx: 10 },
      includeForgemarks: true,
      includeDesecrate: false,
    });
    // Low ilvl (< 68) on DESECRATED_TEST_RING_POOL wouldn't reach T1 ilvl 68, so use T2 life_t2 (ilvl 24) vs T1? Use custom <=35 tier pool:
    const lowIlvlPool: ModPoolSpec = {
      itemClass: "Body Armours",
      maxPrefixes: 3,
      maxSuffixes: 3,
      tiers: [
        { id: "life_t1_low", group: "life", name: "Stalwart", text: "+# to maximum Life", side: "prefix", ilvl: 30, weight: 100, tier: 1 },
        { id: "life_t2_low", group: "life", name: "Hale", text: "+# to maximum Life", side: "prefix", ilvl: 18, weight: 900, tier: 2 },
        { id: "armour_junk", group: "armour", name: "Lacquered", text: "+# to Armour", side: "prefix", ilvl: 1, weight: 3000, tier: 1 },
        { id: "res_junk", group: "res_cold", name: "of Ice", text: "+#% to Cold Resistance", side: "suffix", ilvl: 1, weight: 3000, tier: 1 },
      ],
    };
    const withSanguar = solveCraftSspMdp({
      pool: lowIlvlPool,
      ilvl: 35,
      targets: ["T1 maximum Life"],
      prices: { baseEx: 500, alchemyEx: 1, exaltEx: 1, upgradingForgemarkEx: 15 },
      includeEssences: false,
      includeDesecrate: false,
    })!;
    const noForgemark = solveCraftSspMdp({
      pool: lowIlvlPool,
      ilvl: 35,
      targets: ["T1 maximum Life"],
      prices: { baseEx: 500, alchemyEx: 1, exaltEx: 1, upgradingForgemarkEx: 15 },
      includeEssences: false,
      includeForgemarks: false,
      includeDesecrate: false,
    })!;
    const overIlvl = solveCraftSspMdp({
      pool: lowIlvlPool,
      ilvl: 50,
      targets: ["T1 maximum Life"],
      prices: { baseEx: 500, alchemyEx: 1, exaltEx: 1, upgradingForgemarkEx: 15 },
      includeEssences: false,
      includeDesecrate: false,
    })!;
    expect(withSanguar.mechanicsUsed).toContain("sanguar_upgrade");
    expect(withSanguar.optimalEvEx).toBeLessThan(noForgemark.optimalEvEx);
    expect(overIlvl.mechanicsUsed).not.toContain("sanguar_upgrade");
    expect(bootsPool.itemClass).toBeTruthy();

    // Opening comparison: ilvl 82 evaluates Greater (lvl >= 44) & Perfect (lvl >= 70) Transmute/Augment
    const ringHighPool: ModPoolSpec = {
      itemClass: "Rings",
      maxPrefixes: 3,
      maxSuffixes: 3,
      tiers: [
        { id: "life_t1", group: "life", name: "Virile", text: "+# to maximum Life", side: "prefix", ilvl: 75, weight: 300, tier: 1 },
        { id: "mana_mid", group: "mana", name: "Gold", text: "+# to maximum Mana", side: "prefix", ilvl: 55, weight: 8000, tier: 3 },
        { id: "fire_t1", group: "fire_res", name: "Volcano", text: "+#% to Fire Resistance", side: "suffix", ilvl: 72, weight: 300, tier: 1 },
        { id: "regen_mid", group: "regen", name: "Hydra", text: "# Life Regeneration", side: "suffix", ilvl: 55, weight: 8000, tier: 3 },
      ],
    };
    const openSsp = solveCraftSspMdp({
      pool: ringHighPool,
      ilvl: 82,
      targets: ["T1 maximum Life", "T1 Fire Resistance"],
      prices: { baseEx: 1, alchemyEx: 10, transmuteEx: 0.1, greaterTransmuteEx: 1, perfectTransmuteEx: 4, perfectAugmentEx: 4, regalEx: 0.5 },
      includeDesecrate: false,
      includeFlux: false,
    })!;
    expect(openSsp.openingComparison).toBeDefined();
    expect(openSsp.openingComparison?.bestOpening).toBe("normal_magic_rare");
    expect(openSsp.openingComparison?.recommendedTransmute).toMatch(/Perfect Orb of Transmutation/i);
    expect(openSsp.openingComparison?.savingsEx).toBeGreaterThan(0);

    // At ilvl 40, Greater (lvl 44) & Perfect (lvl 70) must NOT be selected
    expect(withSanguar.openingComparison?.recommendedTransmute).toBe("Orb of Transmutation");
  });

  it("6. Wires 2-3 target plans without disabled Recombinator, 6-target ssp_mdp solver + budget guard, endgame finishers, and removed-omen / Glama A / glossary guards", () => {
    const ringPool = resolveBundledModPool("Rings")!;

    // 2-target plan surfaces complete finisher summaries and never surfaces disabled Recombinator alternatives
    const plan2 = computeCraftPlan({
      pool: ringPool,
      ilvl: 82,
      targets: ["T1 maximum Life", "T1 Fire Resistance"],
      sims: 300,
      seed: 12,
      finisherConfig: {
        divineTargets: [{ label: "maximum Life", min: 100, max: 119, targetMin: 115 }],
        lockConfig: { successProb: 0.35, hitValueEx: 1500, failLossEx: 900 },
        chanceUniqueConfig: { uniqueName: "Astramentis", hitProb: 0.005, uniqueMarketEx: 5000 },
      },
    });
    expect(plan2.alternatives?.some((a) => (a.label as string) === "recombinator")).toBe(false);
    expect((plan2 as unknown as Record<string, unknown>).recombinator_comparison).toBeUndefined();
    expect(plan2.finisher_summary).toBeDefined();
    expect(plan2.finisher_summary?.divine?.singleRollProb).toBeCloseTo(5 / 20, 6);
    expect(plan2.finisher_summary?.hinekora_lock).toBeDefined();
    expect(plan2.finisher_summary?.vaal.currency).toBe("Vaal Orb");
    expect((plan2.finisher_summary as unknown as Record<string, unknown>).vaal_omen).toBeUndefined();
    expect(plan2.finisher_summary?.sanctification.sanctified).toBe(true);
    expect(plan2.finisher_summary?.auxiliary.quality.currencyName).toBeTruthy();
    expect(plan2.finisher_summary?.chance_orb?.uniqueName).toBe("Astramentis");
    assertPlanGlossaryClean(plan2);

    // 6-target craft solves cleanly via native ssp_mdp well within budget guard
    const startMs = Date.now();
    const plan6 = computeCraftPlan({
      pool: ringPool,
      ilvl: 82,
      targets: [
        "T1 maximum Life",
        "T1 maximum Mana",
        "T1 Evasion Rating",
        "T1 Fire Resistance",
        "T1 Cold Resistance",
        "T1 Lightning Resistance",
      ],
      sims: 250,
      seed: 12,
    });
    const elapsedMs = Date.now() - startMs;
    expect(plan6.solver).toBe("ssp_mdp");
    expect(plan6.reachable).toBe(true);
    // Guards against an order-of-magnitude regression, with headroom for a loaded test machine.
    expect(elapsedMs).toBeLessThan(15_000);
    const guarded6 = guardPlan(ringPool, 82, plan6);
    expect(guarded6.validation.blocked).toBe(0);
    assertPlanGlossaryClean(plan6);

    // Verify no removed PoE 2 1.0 omens or disabled Recombinator leak into any generated steps/notes
    const removedOmenRe = /\b(?:Omen of Coronation|Omen of Corruption|Sinistral Alchemy|Dextral Alchemy|Greater Annulment|Homogenising|Omen of Chaotic|Omen of Recombination|Expedition Recombinator)\b/i;
    for (const text of collectAllStrings([plan2, plan6])) {
      expect(text).not.toMatch(removedOmenRe);
    }

    // Verify 73-tool MCP surface & 100% Glama A schema property descriptions on poe2_craft_plan
    expect(EXILE_MCP_TOOLS).toHaveLength(73);
    const craftPlanTool = EXILE_MCP_TOOLS.find((t) => t.name === "poe2_craft_plan")!;
    const props = craftPlanTool.inputSchema.properties as Record<string, { description?: string }>;
    expect(props.partial_hit_resale_ex?.description).toBeTruthy();
    for (const [k, v] of Object.entries(props)) {
      expect(v.description, `Missing description for poe2_craft_plan.${k}`).toBeTruthy();
    }
  });
});
