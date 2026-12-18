import { describe, expect, it } from "vitest";
import { resolveBundledModPool } from "../data/pools.js";
import { createExileMcpMcpHandler, EXILE_MCP_TOOLS } from "../mcp/server.js";
import { computeCraftPlan } from "./mdp.js";
import { computeCraftOdds } from "./odds.js";
import { resolveFracturedMods, solveCraftSspMdp, sspStateKey } from "./ssp.js";
import { validateCraftSequence, type CraftItemState } from "./validate.js";

async function callCraftPlanTool(args: Record<string, unknown>) {
  const handle = createExileMcpMcpHandler();
  const res = await handle({
    jsonrpc: "2.0",
    id: 1,
    method: "tools/call",
    params: { name: "poe2_craft_plan", arguments: args },
  });
  return (res?.result as { structuredContent: Record<string, unknown> }).structuredContent;
}

describe("12-Item Craft Audit Fixes (mdp.ts / ssp.ts / poe2_craft_plan)", () => {
  it("1. Never silently returns expected_cost_exalted: 0 + verdict: 'valid' on unreachable targets (#3, #7, #10, #11, #12)", async () => {
    // #10 Breach Ring: unlisted 1.0 mods
    const ringSc = await callCraftPlanTool({
      base: "Breach Ring",
      ilvl: 79,
      targets: ["Critical Spell Damage Bonus", "+# to maximum Mana", "#% increased Cast Speed"],
      sims: 200,
    });
    expect(ringSc.reachable).toBe(false);
    expect(ringSc.expected_cost_exalted).toBeNull();
    expect(Array.isArray(ringSc.unreachable_targets)).toBe(true);
    expect((ringSc.unreachable_targets as Array<{ target: string; reason: string }>)[0]?.target).toBe(
      "Critical Spell Damage Bonus",
    );
    expect((ringSc.validation as { verdict: string }).verdict).toBe("invalid");

    // #11 Solar Amulet: +4 Spell Skills (above Amulet +3 cap)
    const amuSc = await callCraftPlanTool({
      base: "Solar Amulet",
      ilvl: 83,
      targets: ["+4 to Level of all Spell Skills", "#% increased Cast Speed"],
      sims: 200,
    });
    expect(amuSc.reachable).toBe(false);
    expect(amuSc.expected_cost_exalted).toBeNull();
    expect((amuSc.unreachable_targets as Array<{ target: string }>)[0]?.target).toBe(
      "+4 to Level of all Spell Skills",
    );
    expect((amuSc.validation as { verdict: string }).verdict).toBe("invalid");

    // #12 Long Belt: +2 Minion Skills (not in Belt pool)
    const beltSc = await callCraftPlanTool({
      base: "Long Belt",
      ilvl: 80,
      targets: ["+2 to Level of all Minion Skills", "+#% to Lightning Resistance"],
      sims: 200,
    });
    expect(beltSc.reachable).toBe(false);
    expect(beltSc.expected_cost_exalted).toBeNull();
    expect((beltSc.unreachable_targets as Array<{ target: string }>)[0]?.target).toBe(
      "+2 to Level of all Minion Skills",
    );
    expect((beltSc.validation as { verdict: string }).verdict).toBe("invalid");

    // #7 Feathered Raiment with include_essences: false -> must report Essence-only unreachable reason
    const chestNoEss = await callCraftPlanTool({
      base: "Feathered Raiment",
      ilvl: 82,
      targets: ["+# to maximum Life", "Hits against you have #% reduced Critical Damage Bonus"],
      include_essences: false,
      sims: 200,
    });
    expect(chestNoEss.reachable).toBe(false);
    expect(chestNoEss.expected_cost_exalted).toBeNull();
    const chestReasons = (chestNoEss.unreachable_targets as Array<{ target: string; reason: string }>);
    expect(chestReasons[0]?.reason).toMatch(/Perfect Essence of Seeking/i);
    expect((chestNoEss.validation as { verdict: string }).verdict).toBe("invalid");

    // ilvl cap unreachable
    const lowIlvl = await callCraftPlanTool({
      base: "Rings",
      ilvl: 10,
      targets: ["T1 maximum Life"],
      sims: 200,
    });
    expect(lowIlvl.reachable).toBe(false);
    expect(lowIlvl.expected_cost_exalted).toBeNull();
    expect((lowIlvl.unreachable_targets as Array<{ reason: string }>)[0]?.reason).toMatch(/Requires ilvl/i);
    expect((lowIlvl.validation as { verdict: string }).verdict).toBe("invalid");
  });

  it("2. Routes Perfect Essence of Seeking on #7 Feathered Raiment in both 5-target heuristic and 4-target fractured ssp_mdp", async () => {
    // 5 targets (heuristic) with include_essences: true
    const plan5 = await callCraftPlanTool({
      base: "Feathered Raiment",
      ilvl: 82,
      targets: [
        "+# to maximum Life",
        "+# to maximum Energy Shield",
        "#% increased Energy Shield",
        "Hits against you have #% reduced Critical Damage Bonus",
        "+#% to Fire Resistance",
      ],
      include_essences: true,
      sims: 300,
    });
    expect(plan5.reachable).toBe(true);
    expect(plan5.expected_cost_exalted).toBeGreaterThan(0);
    expect((plan5.validation as { verdict: string }).verdict).toBe("valid");
    const steps5 = plan5.steps as Array<{ action: string; hit_prob: number }>;
    expect(steps5.some((s) => /Perfect Essence of Seeking/i.test(s.action))).toBe(true);
    expect(steps5.every((s) => s.hit_prob > 0)).toBe(true);

    // Default include_essences (omitted) also auto-routes Essence-exclusive target
    const planDefaultEss = await callCraftPlanTool({
      base: "Feathered Raiment",
      ilvl: 82,
      targets: [
        "+# to maximum Energy Shield",
        "Hits against you have #% reduced Critical Damage Bonus",
      ],
      sims: 200,
    });
    expect(planDefaultEss.reachable).toBe(true);
    expect(planDefaultEss.expected_cost_exalted).toBeGreaterThan(0);
    expect((planDefaultEss.steps as Array<{ action: string }>).some((s) => /Perfect Essence of Seeking/i.test(s.action))).toBe(true);

    // 4 remaining targets when fractured Life is provided -> solved by ssp_mdp
    const plan4Frac = await callCraftPlanTool({
      base: "Feathered Raiment",
      ilvl: 82,
      fractured_mods: ["+102 to maximum Life"],
      targets: [
        "+# to maximum Life",
        "+# to maximum Energy Shield",
        "#% increased Energy Shield",
        "Hits against you have #% reduced Critical Damage Bonus",
        "+#% to Fire Resistance",
      ],
      include_essences: true,
      sims: 300,
    });
    expect(plan4Frac.solver).toBe("ssp_mdp");
    expect(plan4Frac.reachable).toBe(true);
    expect(plan4Frac.expected_cost_exalted).toBeGreaterThan(0);
    expect((plan4Frac.steps as Array<{ action: string }>).some((s) => /Perfect Essence of Seeking/i.test(s.action))).toBe(true);
    expect((plan4Frac.steps as Array<{ action: string }>).some((s) => /Greater Essence of the Body/i.test(s.action))).toBe(false);
  });

  it("3. Supports multi-fracture fractured_mods in schema, ssp.ts, and mdp.ts (#1, #2, #8, #11, #12)", async () => {
    const planTool = EXILE_MCP_TOOLS.find((t) => t.name === "poe2_craft_plan");
    expect(planTool?.inputSchema.properties).toHaveProperty("fractured_mods");
    expect(planTool?.inputSchema.properties).toHaveProperty("quality");

    // #8 Sirenscale Gloves: 5 targets with fractured +2 Melee Skills drops to 4 targets -> ssp_mdp and much cheaper!
    const glovesFrac = await callCraftPlanTool({
      base: "Sirenscale Gloves",
      ilvl: 80,
      fractured_mods: ["+2 to Level of all Melee Skills"],
      targets: [
        "+2 to Level of all Melee Skills",
        "+# to maximum Life",
        "#% increased Attack Speed",
        "Adds # to # Cold damage to Attacks",
        "Adds # to # Lightning damage to Attacks",
      ],
      sims: 400,
    });
    expect(glovesFrac.solver).toBe("ssp_mdp");
    expect(glovesFrac.reachable).toBe(true);
    expect(glovesFrac.expected_cost_exalted as number).toBeLessThan(100_000);
    expect((glovesFrac.slot_capacity as { pre_locked_suffixes: number }).pre_locked_suffixes).toBe(1);

    // #12 Long Belt: 4 fractured mods (3P + 1S -> 0 open prefixes, 2 open suffixes)
    const beltPool = resolveBundledModPool("Long Belt")!;
    const beltSsp = solveCraftSspMdp({
      pool: beltPool,
      ilvl: 80,
      fracturedMods: [
        "+339 to Armour",
        "+98 to maximum Mana",
        "Grants Skill: Purity of Ice",
        "129 to 179 Physical Thorns damage",
      ],
      targets: ["+# to Armour", "+# to maximum Mana", "+#% to Lightning Resistance"],
    })!;
    expect(beltSsp).not.toBeNull();
    expect(beltSsp.preLockedPrefixes).toBe(3);
    expect(beltSsp.preLockedSuffixes).toBe(1);
    expect(beltSsp.targets).toEqual(["+#% to Lightning Resistance"]);
    // Must NEVER emit Sinistral Exaltation (0 open prefixes!)
    expect(beltSsp.mechanicsUsed).not.toContain("sinistral_exaltation");

    // Asking for a NEW prefix on 3-fractured-prefix Long Belt must be unreachable
    const beltPrefixBlocked = await callCraftPlanTool({
      base: "Long Belt",
      ilvl: 80,
      fractured_mods: [
        "+339 to Armour",
        "+98 to maximum Mana",
        "Grants Skill: Purity of Ice",
        "129 to 179 Physical Thorns damage",
      ],
      targets: ["+# to maximum Life", "+#% to Lightning Resistance"],
      sims: 200,
    });
    expect(beltPrefixBlocked.reachable).toBe(false);
    expect(beltPrefixBlocked.expected_cost_exalted).toBeNull();

    // #11 Solar Amulet: 2 fractured mods (Spellslinger [S], +20% Max Quality [P]) -> 2P/2S open
    const amuPlan = await callCraftPlanTool({
      base: "Solar Amulet",
      ilvl: 83,
      fractured_mods: ["Grants Skill: Spellslinger", "+20% to Maximum Quality"],
      targets: ["+3 to Level of all Spell Skills", "#% increased Cast Speed", "+# to maximum Energy Shield"],
      sims: 200,
    });
    expect(amuPlan.reachable).toBe(true);
    expect((amuPlan.slot_capacity as { pre_locked_prefixes: number; pre_locked_suffixes: number })).toMatchObject({
      pre_locked_prefixes: 1,
      pre_locked_suffixes: 1,
      remaining_open_prefixes: 1,
      remaining_open_suffixes: 0,
    });
  });

  it("4. Prepends Orb of Transmutation before Magic-only Essence at Step 1 so craft_validate passes on Normal base (#6, #7)", () => {
    const helmPool = resolveBundledModPool("Guardian Greathelm")!;
    // 5-target #6 Guardian Greathelm (heuristic) selects Greater Essence of the Body at Step 1
    const plan5 = computeCraftPlan({
      pool: helmPool,
      ilvl: 82,
      targets: [
        "+# to maximum Life",
        "#% increased Armour",
        "+# to Armour",
        "+#% of Armour also applies to Elemental Damage",
        "+#% to Fire Resistance",
      ],
      includeEssences: true,
      sims: 200,
      seed: 42,
    });
    expect(plan5.starting_rarity).toBe("normal");
    expect(plan5.steps[0]?.action).toMatch(/^Orb of Transmutation -> /i);

    const normalHelm: CraftItemState = {
      itemClass: "Helmets",
      baseType: "Guardian Greathelm",
      ilvl: 82,
      rarity: "normal",
      mods: [],
    };
    const seq5 = validateCraftSequence(
      normalHelm,
      plan5.steps.map((s) => s.action),
    );
    expect(seq5.blocked).toHaveLength(0);
    expect(["valid", "unverified-rules-used"]).toContain(seq5.verdict);

    // 3-target ssp_mdp when base cost favors Essence at Step 1 (isolating from Flux so Essence leads Step 1)
    const plan3 = computeCraftPlan({
      pool: helmPool,
      ilvl: 82,
      targets: ["+# to maximum Life", "#% increased Armour", "+#% to Fire Resistance"],
      includeEssences: true,
      includeFlux: false,
      prices: { baseEx: 300, greaterEssenceEx: 20 },
      sims: 200,
      seed: 42,
    });
    expect(plan3.starting_rarity).toBe("normal");
    expect(plan3.steps[0]?.action).toMatch(/^Orb of Transmutation -> .*Essence/i);
    const seq3 = validateCraftSequence(
      normalHelm,
      plan3.steps.map((s) => s.action),
    );
    expect(seq3.blocked).toHaveLength(0);
    expect(["valid", "unverified-rules-used"]).toContain(seq3.verdict);
  });

  it("5. 5-target #9 Ornate Greaves uses 4t + Desecrate hybrid (and 6-target heuristic uses Annul recovery)", () => {
    const bootsPool = resolveBundledModPool("Ornate Greaves")!;
    const plan = computeCraftPlan({
      pool: bootsPool,
      ilvl: 83,
      targets: [
        "35% increased Movement Speed",
        "+# to maximum Life",
        "+# to Armour",
        "+#% to Cold Resistance",
        "+#% to Chaos Resistance",
      ],
      sims: 500,
      seed: 42,
    });
    expect(plan.solver).toBe("ssp_mdp");
    expect(plan.reachable).toBe(true);
    expect(plan.expected_cost_exalted).toBeGreaterThan(200);
    expect(plan.expected_cost_exalted).toBeLessThan(20_000);

    // 6-target Ornate Greaves now solves via ssp_mdp cleanly (and Serle's Triumph 7-target uses heuristic Annul recovery)
    const plan6 = computeCraftPlan({
      pool: bootsPool,
      ilvl: 83,
      targets: [
        "35% increased Movement Speed",
        "+# to maximum Life",
        "+# to Armour",
        "+#% to Cold Resistance",
        "+#% to Chaos Resistance",
        "+#% to Fire Resistance",
      ],
      sims: 300,
      seed: 42,
    });
    expect(plan6.solver).toBe("ssp_mdp");
    expect(plan6.reachable).toBe(true);

    const plan7Heuristic = computeCraftPlan({
      pool: bootsPool,
      ilvl: 83,
      serleTriumph: true,
      targets: [
        "35% increased Movement Speed",
        "+# to maximum Life",
        "+# to Armour",
        "+#% to Cold Resistance",
        "+#% to Chaos Resistance",
        "+#% to Fire Resistance",
        "+#% to Lightning Resistance",
      ],
      sims: 200,
      seed: 42,
    });
    expect(plan7Heuristic.solver).toBe("heuristic");
    expect(plan7Heuristic.reachable).toBe(true);
    expect(plan7Heuristic.mechanics_used).toContain("annul");
  });

  it("6. Deduplicates overlapping hybrid Phys%/Accuracy weight in ssp_mdp (#2 Holy Longsword: 25.59% vs 30.42%)", () => {
    const swordPool = resolveBundledModPool("Holy Longsword")!;
    const ssp = solveCraftSspMdp({
      pool: swordPool,
      ilvl: 82,
      targets: [
        "Adds # to # Physical Damage",
        "#% increased Physical Damage",
        "+# to Accuracy Rating",
        "+# to Strength",
      ],
    })!;
    expect(ssp).not.toBeNull();
    const startEntry = ssp.policy[sspStateKey(0, 0, 0)]!;
    // Total pool at ilvl 82 is 109,705; deduplicated union weight is 28,075 (NOT 33,375 = 30.42%)
    if (startEntry.actionId === "exalt") {
      expect(startEntry.hitProb).toBeCloseTo(28075 / 109705, 4);
      expect(startEntry.hitProb).toBeLessThan(0.26);
    }
    // Check prefix-only step at state where Strength (bit 3, hitMask=8) is hit: 21,075 / 44,555 = 0.4730 (NOT 0.5920)
    const afterStr = ssp.policy[sspStateKey(8, 0, 0)]!;
    if (afterStr.actionId === "sinistral_exaltation") {
      expect(afterStr.hitProb).toBeCloseTo(21075 / 44555, 4);
      expect(afterStr.hitProb).toBeLessThan(0.49);
    }
  });

  it("7. Labels Step 1 union hit_prob explicitly as 'any remaining target (union)' and attaches per-target probs (#11, #12)", () => {
    const amuPool = resolveBundledModPool("Solar Amulet")!;
    const plan = computeCraftPlan({
      pool: amuPool,
      ilvl: 83,
      targets: [
        "+3 to Level of all Spell Skills",
        "#% increased Cast Speed",
        "+# to maximum Energy Shield",
        "+# to maximum Mana",
      ],
      sims: 200,
      seed: 42,
    });
    const step1 = plan.steps[0] as (typeof plan.steps)[number] & {
      is_union_step?: boolean;
      primary_target_hit_prob?: number;
      per_target_hit_probs?: Record<string, number>;
    };
    expect(step1.is_union_step).toBe(true);
    expect(step1.action).toContain("any remaining target (union)");
    expect(step1.per_target_hit_probs).toBeDefined();
    expect(step1.primary_target_hit_prob).toBeDefined();
    expect(step1.primary_target_hit_prob!).toBeLessThan(step1.hit_prob);
    expect(step1.per_target_hit_probs!["+3 to Level of all Spell Skills"]).toBeLessThan(0.01);
  });

  it("8. Supports optional quality and defaults Breach Ring Catalysing Exaltation to 50% instead of hardcoding 20% (#10)", async () => {
    const zeroCatPrices = {
      perfectExaltEx: 85,
      whittlingEx: 150,
      sinistralExaltEx: 20,
      dextralExaltEx: 20,
      greaterExaltEx: 20,
      catalystPrices: { sibilant: 0, skittering: 0, neural: 0, xoph: 0, tul: 0, esh: 0 },
    };
    const defaultBreach = await callCraftPlanTool({
      base: "Breach Ring",
      ilvl: 79,
      targets: ["+# to maximum Mana", "#% increased Cast Speed", "+#% to all Elemental Resistances"],
      prices: zeroCatPrices,
      sims: 200,
    });
    expect(defaultBreach.catalyst_quality).toBe(50);
    expect((defaultBreach.steps as Array<{ action: string }>).some((s) => /50% quality/i.test(s.action))).toBe(true);

    const custom20Breach = await callCraftPlanTool({
      base: "Breach Ring",
      ilvl: 79,
      quality: 20,
      targets: ["+# to maximum Mana", "#% increased Cast Speed", "+#% to all Elemental Resistances"],
      prices: zeroCatPrices,
      sims: 200,
    });
    expect(custom20Breach.catalyst_quality).toBe(20);
    expect((custom20Breach.steps as Array<{ action: string }>).some((s) => /20% quality/i.test(s.action))).toBe(true);
    // 50% quality (11x weight multiplier) has strictly lower EV than 20% quality (5x multiplier)
    expect(defaultBreach.expected_cost_exalted as number).toBeLessThan(custom20Breach.expected_cost_exalted as number);
  });

  it("9. Wires astrid_creativity into slot_capacity (max_crafted_mods: 2 & available_crafted_mod_slots) (#5 Runeforged Sacred Focus)", async () => {
    const withoutAstrid = await callCraftPlanTool({
      base: "Runeforged Sacred Focus",
      ilvl: 82,
      targets: [
        "+1 to Level of all Spell Skills",
        "+# to maximum Mana",
        "#% increased Mana Regeneration Rate",
        "+#% to Cold Resistance",
      ],
      astrid_creativity: false,
      sims: 200,
    });
    const withAstrid = await callCraftPlanTool({
      base: "Runeforged Sacred Focus",
      ilvl: 82,
      targets: [
        "+1 to Level of all Spell Skills",
        "+# to maximum Mana",
        "#% increased Mana Regeneration Rate",
        "+#% to Cold Resistance",
      ],
      astrid_creativity: true,
      sims: 200,
    });
    expect(withoutAstrid.slot_capacity).toMatchObject({
      max_prefixes: 3,
      max_suffixes: 3,
      max_crafted_mods: 1,
      remaining_open_prefixes: 1,
      remaining_open_suffixes: 1,
      available_crafted_mod_slots: 1,
    });
    expect(withAstrid.slot_capacity).toMatchObject({
      max_prefixes: 3,
      max_suffixes: 3,
      max_crafted_mods: 2,
      remaining_open_prefixes: 1,
      remaining_open_suffixes: 1,
      available_crafted_mod_slots: 2,
    });
    expect(withAstrid.mechanics_used).toContain("astrid_creativity");
    const lastStep = (withAstrid.steps as Array<{ recovery?: { onHit?: string } }>).at(-1);
    expect(lastStep?.recovery?.onHit).toMatch(/2 crafted modifier slot\(s\).*Astrid's Creativity/i);
  });

  it("10. Fixes #18 Slipstrike Vest & #23 Sekhema Sandals fractured side & target-satisfaction bugs in ssp.ts / mdp.ts", async () => {
    // #18: "13% of Evasion Rating also grants Elemental Damage reduction" is a suffix and must NOT falsely satisfy "+# to Evasion Rating"
    const vestPlan = await callCraftPlanTool({
      base: "Slipstrike Vest",
      ilvl: 82,
      fractured_mods: ["13% of Evasion Rating also grants Elemental Damage reduction"],
      targets: [
        "#% of Evasion Rating also grants Elemental Damage reduction",
        "+# to Evasion Rating",
        "#% increased Evasion Rating",
        "+#% to Fire Resistance",
        "Gain Deflection Rating equal to #% of Evasion Rating",
      ],
      sims: 200,
    });
    expect(vestPlan.reachable).toBe(true);
    expect(vestPlan.solver).toBe("ssp_mdp");
    expect(vestPlan.fractured_mods_applied).toEqual([
      {
        line: "13% of Evasion Rating also grants Elemental Damage reduction",
        side: "suffix",
        group: "fractured:13_of_evasion_rating_also_grants_elemental_damage_reduction",
        satisfiedTargets: ["#% of Evasion Rating also grants Elemental Damage reduction"],
      },
    ]);
    expect(vestPlan.slot_capacity).toMatchObject({
      pre_locked_prefixes: 0,
      pre_locked_suffixes: 1,
      remaining_open_prefixes: 1,
      remaining_open_suffixes: 0,
    });

    // #23: "Immune to Chill" is a suffix so 3 prefixes fit cleanly without "Exceeds open prefix slots"
    const bootsPlan = await callCraftPlanTool({
      base: "Sekhema Sandals",
      ilvl: 82,
      fractured_mods: ["Immune to Chill"],
      targets: [
        "Immune to Chill",
        "35% increased Movement Speed",
        "+# to maximum Energy Shield",
        "#% increased Energy Shield",
        "+#% to Chaos Resistance",
      ],
      sims: 200,
    });
    expect(bootsPlan.reachable).toBe(true);
    expect(bootsPlan.solver).toBe("ssp_mdp");
    expect(bootsPlan.slot_capacity).toMatchObject({
      pre_locked_prefixes: 0,
      pre_locked_suffixes: 1,
      remaining_open_prefixes: 0,
      remaining_open_suffixes: 1,
    });

    // Direct resolveFracturedMods heuristic checks for 1.0 suffix mods
    const helmPool = resolveBundledModPool("Guardian Greathelm")!;
    const res = resolveFracturedMods(
      helmPool,
      82,
      ["Immune to Freeze", "12% of Armour also applies to Elemental Damage", "20% increased Critical Spell Damage Bonus", "10% increased Cost Efficiency of Attacks"],
      [],
    );
    expect(res.resolved.map((r) => r.side)).toEqual(["suffix", "suffix", "suffix", "suffix"]);
  });

  it("11. Fixes #14 & #19 Desecrate w=1 placeholder dilution over Desecrated-only pool in odds.ts", () => {
    const macePool = resolveBundledModPool("Marauding Mace")!;
    const maceDes = computeCraftOdds({
      pool: macePool,
      ilvl: 81,
      target: "#% increased Warcry Cooldown Recovery Rate",
      lever: "desecrate",
    });
    expect(maceDes.totalPoolWeight).toBe(9);
    expect(maceDes.targetWeight).toBe(1);
    expect(maceDes.desecratedWeightsEstimated).toBe(true);
    expect(maceDes.hitProbability).toBeGreaterThan(0.3);
    expect(maceDes.hitProbability).toBeLessThan(0.5);
    expect(maceDes.warnings?.some((w) => /Desecrated mod weights are estimated/i.test(w))).toBe(true);

    const talPool = resolveBundledModPool("Thunder Talisman")!;
    const talDes = computeCraftOdds({
      pool: talPool,
      ilvl: 81,
      target: "#% increased Cost Efficiency of Attacks",
      lever: "desecrate",
    });
    expect(talDes.totalPoolWeight).toBe(9);
    expect(talDes.desecratedWeightsEstimated).toBe(true);
    expect(talDes.hitProbability).toBeCloseTo(1 / 3, 6);

    const talEchoes = computeCraftOdds({
      pool: talPool,
      ilvl: 81,
      target: "#% increased Cost Efficiency of Attacks",
      lever: "desecrate",
      omen: "Omen of Abyssal Echoes",
    });
    expect(talEchoes.hitProbability).toBeCloseTo(1 - (2 / 3) * (2 / 3), 6);
  });

  it("12. Excludes IncreaseSocketedGemLevel (+Spell Skills w=500) after +5 Lightning Spell Skills in ssp.ts (#16 Voltaic Staff) and models 50/50 Str/Dex for Greater Essence of the Infinite (#2 Holy Longsword)", () => {
    const staffPool = resolveBundledModPool("Voltaic Staff")!;
    const staffSsp = solveCraftSspMdp({
      pool: staffPool,
      ilvl: 80,
      targets: [
        "+5 to Level of all Lightning Spell Skills",
        "#% more Spell Damage",
        "+# to maximum Mana",
        "#% increased Cast Speed",
      ],
      prices: { perfectExaltEx: 85, whittlingEx: 150, sinistralExaltEx: 20, dextralExaltEx: 20, greaterExaltEx: 20 },
    })!;
    expect(staffSsp).not.toBeNull();
    // State after hitting +5 Lightning Spell Skills (bit 0, hitMask=1): Sinistral Exaltation excludes both 2,600 (Lightning) and 500 (+Spell Skills) => 19,650 / 28,650
    const afterLight = staffSsp.policy[sspStateKey(1, 0, 0)]!;
    expect(afterLight.actionId).toBe("sinistral_exaltation");
    expect(afterLight.hitProb).toBeCloseTo(19650 / 28650, 4);

    // #2 Holy Longsword (Two Hand Swords: Strength & Dexterity spawn) -> Greater Essence of the Infinite is 50/50 (0.5)
    const swordPool = resolveBundledModPool("Holy Longsword")!;
    const swordInfOdds = computeCraftOdds({
      pool: swordPool,
      ilvl: 82,
      target: "+# to Strength",
      lever: "Greater Essence of the Infinite",
    });
    expect(swordInfOdds.hitProbability).toBeCloseTo(0.5, 6);
    expect(swordInfOdds.warnings?.some((w) => /Strength \/ Dexterity/i.test(w))).toBe(true);

    // #13 Behemoth Fend (Tower Shields: Strength only) -> Greater Essence of the Infinite is 100% (1.0)
    const shieldPool = resolveBundledModPool("Tawhoan Tower Shield")!;
    const shieldInfOdds = computeCraftOdds({
      pool: shieldPool,
      ilvl: 80,
      target: "+# to Strength",
      lever: "Greater Essence of the Infinite",
    });
    expect(shieldInfOdds.hitProbability).toBe(1);

    // ssp_mdp on Holy Longsword with includeEssences: true reflects 0.5 hitProb on Greater Essence of the Infinite
    const swordSsp = solveCraftSspMdp({
      pool: swordPool,
      ilvl: 82,
      targets: [
        "Adds # to # Physical Damage",
        "#% increased Physical Damage",
        "+# to Accuracy Rating",
        "+# to Strength",
      ],
      includeEssences: true,
      prices: { baseEx: 200, greaterEssenceEx: 10 },
    })!;
    const startPolicy = swordSsp.policy[sspStateKey(0, 0, 0)]!;
    if (startPolicy.actionId === "essence_greater" && /Infinite/i.test(startPolicy.action)) {
      expect(startPolicy.hitProb).toBeCloseTo(0.5, 6);
      expect(startPolicy.transitions.some((t) => t.hitMask === 0 && t.junkS >= 1)).toBe(true);
    }
  });
});
