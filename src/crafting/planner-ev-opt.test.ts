import { describe, expect, it } from "vitest";
import { BLOODFORGED_KNOWN_MODS, matchBloodforgedKnownMod } from "../data/conquerors-1.0.js";
import { findMatchingEssences } from "../data/essences-1.0.js";
import { resolveBundledModPool } from "../data/pools.js";
import { checkPoe2Copy } from "../knowledge/glossary.js";
import { createExileMcpMcpHandler } from "../mcp/server.js";
import type { ModPoolSpec } from "../types.js";
import { guardPlan } from "./guard.js";
import { computeCraftPlan } from "./mdp.js";
import {
  DEFAULT_CATALYST_PRICES_EX,
  DEFAULT_CRAFT_PRICES,
  VALID_CRAFT_PRICE_KEYS,
  getBonePriceEx,
  getCatalystUnitPriceEx,
  mergeCraftPrices,
  resolveCraftPriceKey,
  solveCraftSspMdp,
  sspStateKey,
  validateCraftPriceOverrides,
} from "./ssp.js";
import { validateCraftSequence, type CraftItemState } from "./validate.js";

async function callTool(name: string, args: Record<string, unknown>) {
  const handle = createExileMcpMcpHandler();
  const res = await handle({
    jsonrpc: "2.0",
    id: 1,
    method: "tools/call",
    params: { name, arguments: args },
  });
  return (res?.result as { structuredContent: Record<string, unknown> }).structuredContent;
}

describe("PoE2 1.0.0c EV & Route Optimization (ssp.ts / mdp.ts / server.ts)", () => {
  it("1. Breach Ring 50% Cast Speed prices Sibilant at 50 * 168.65 ex and avoids the fake ~627 ex Catalyst spam", () => {
    expect(getCatalystUnitPriceEx("Sibilant Catalyst")).toBeCloseTo(168.65, 2);
    expect(DEFAULT_CATALYST_PRICES_EX.sibilant).toBeCloseTo(168.65, 2);

    const ringPool = resolveBundledModPool("Breach Ring")!;
    const ssp = solveCraftSspMdp({
      pool: ringPool,
      ilvl: 79,
      baseName: "Breach Ring",
      targets: ["+# to maximum Mana", "#% increased Cast Speed", "+#% to all Elemental Resistances"],
    })!;
    expect(ssp.converged).toBe(true);
    // Fake 0-cost Catalyst bug produced ~627.4 ex; with 3-to-1 Reforging Bench recovery this real route stays well above the fake ~627 ex bug and avoids Sibilant 50% spam
    expect(ssp.optimalEvEx).toBeGreaterThan(900);
    const sspNo31 = solveCraftSspMdp({
      pool: ringPool,
      ilvl: 79,
      baseName: "Breach Ring",
      targets: ["+# to maximum Mana", "#% increased Cast Speed", "+#% to all Elemental Resistances"],
      includeEssences: false,
      restart3To1: { enabled: false },
    })!;
    // With symmetric without-replacement Wallenius group depletion across all 13P/18S base groups,
    // no-3-to-1 EV sits at ~1223 ex (still ~2x above the fake ~627 ex Catalyst bug and avoids Sibilant 50% spam).
    expect(sspNo31.optimalEvEx).toBeGreaterThan(1200);
    expect(ssp.mechanicsUsed).not.toContain("sibilant");
    // Must not spam Sibilant at 50% quality for fake ~24.57 + exalt cost
    for (const entry of Object.values(ssp.policy)) {
      if (entry.actionId === "catalysing_exaltation" && /Sibilant/i.test(entry.action)) {
        expect(entry.costEx).toBeGreaterThan(50 * 168.65);
      }
    }

    const plan = computeCraftPlan({
      pool: ringPool,
      ilvl: 79,
      baseName: "Breach Ring",
      targets: ["+# to maximum Mana", "#% increased Cast Speed", "+#% to all Elemental Resistances"],
      sims: 400,
      seed: 42,
    });
    expect(plan.expected_cost_exalted).toBeGreaterThan(900);
    const planNo31 = computeCraftPlan({
      pool: ringPool,
      ilvl: 79,
      baseName: "Breach Ring",
      targets: ["+# to maximum Mana", "#% increased Cast Speed", "+#% to all Elemental Resistances"],
      includeEssences: false,
      restart3To1: { enabled: false },
      sims: 400,
      seed: 42,
    });
    // Rebaselined alongside sspNo31 above (~1223.4 ex with symmetric Wallenius group depletion).
    expect(planNo31.expected_cost_exalted).toBeGreaterThan(1200);
    expect(plan.steps.some((s) => /Sibilant/i.test(s.action))).toBe(false);
  });

  it("2. Syncs DEFAULT_CRAFT_PRICES, bone helpers, essencePrices, and server.ts include_essences/prices forwarding", async () => {
    expect(DEFAULT_CRAFT_PRICES.greaterEssenceEx).toBe(3.16);
    expect(DEFAULT_CRAFT_PRICES.perfectEssenceEx).toBe(4.29);
    expect(DEFAULT_CRAFT_PRICES.perfectExaltEx).toBe(667.03);
    expect(DEFAULT_CRAFT_PRICES.whittlingEx).toBe(1163.06);
    expect(DEFAULT_CRAFT_PRICES.sinistralAnnulEx).toBe(1408.6);
    expect(DEFAULT_CRAFT_PRICES.dextralAnnulEx).toBe(1370.09);
    expect(DEFAULT_CRAFT_PRICES.greaterExaltOmenEx).toBe(6.03);
    expect(DEFAULT_CRAFT_PRICES.catalysingEx).toBe(24.57);

    const merged = mergeCraftPrices({
      sinistral_erasure: 675,
      essencePrices: { "Greater Essence of Ruin": 12.09 },
    });
    expect(merged.resolved.sinistralErasureEx).toBe(675);
    expect(merged.resolved.dextralErasureEx).toBe(865.27);
    expect(merged.resolved.omenOfLightEx).toBe(2560.47);
    expect(merged.resolved.abyssalEchoesEx).toBe(746.85);
    expect(merged.essencePrices["Greater Essence of Ruin"]).toBe(12.09);

    expect(getBonePriceEx("Rings", "preserved")).toBe(75.57);
    expect(getBonePriceEx("Boots", "preserved")).toBe(12.32);
    expect(getBonePriceEx("Bows", "preserved")).toBe(4.5);
    expect(getBonePriceEx("Amulets", "ancient")).toBe(359.61);
    expect(getBonePriceEx("Body Armours", "ancient")).toBe(327.49);
    expect(getBonePriceEx("Wands", "ancient")).toBe(864.11);

    // poe2_craft_plan defaults include_essences to true (non-exclusive Essence route used on #17 Orichalcum Spear)
    const spearPlan = await callTool("poe2_craft_plan", {
      base: "Orichalcum Spear",
      ilvl: 81,
      targets: ["Adds # to # Physical Damage", "#% increased Physical Damage", "#% increased Attack Speed", "+# to Accuracy Rating"],
      sims: 250,
    });
    const spearPlanNoEss = await callTool("poe2_craft_plan", {
      base: "Orichalcum Spear",
      ilvl: 81,
      targets: ["Adds # to # Physical Damage", "#% increased Physical Damage", "#% increased Attack Speed", "+# to Accuracy Rating"],
      include_essences: false,
      sims: 250,
    });
    expect(spearPlan.mechanics_used).toContain("essence_greater");
    expect(spearPlanNoEss.mechanics_used).not.toContain("essence_greater");
    expect(spearPlan.expected_cost_exalted as number).toBeLessThan(spearPlanNoEss.expected_cost_exalted as number);

    // poe2_craft_next forwards prices to adviseMidCraft
    const itemText = `Item Class: Rings
Rarity: Rare
Test Band
Gold Ring
--------
Item Level: 82
--------
+110 to maximum Life
+42% to Fire Resistance`;
    const nextDefault = await callTool("poe2_craft_next", {
      item_text: itemText,
      targets: ["+# to maximum Life", "+#% to Fire Resistance", "+#% to Cold Resistance"],
    });
    const nextCustom = await callTool("poe2_craft_next", {
      item_text: itemText,
      targets: ["+# to maximum Life", "+#% to Fire Resistance", "+#% to Cold Resistance"],
      prices: { exaltEx: 50, greaterExaltEx: 500, dextralExaltEx: 500, preservedCollarboneEx: 777 },
    });
    const desDefault = (nextDefault.alternatives as Array<{ action: string; cost_exalted: number }>).find(
      (a) => /Desecrate.*Preserved/i.test(a.action) && !/Echoes/i.test(a.action),
    );
    const desCustom = (nextCustom.alternatives as Array<{ action: string; cost_exalted: number }>).find(
      (a) => /Desecrate.*Preserved/i.test(a.action) && !/Echoes/i.test(a.action),
    );
    expect(desDefault?.cost_exalted).toBeCloseTo(75.57 + 26.11, 1);
    expect(desCustom?.cost_exalted).toBeCloseTo(777 + 26.11, 1);
  });

  it("3. Whittling models keeper-ilvl collision risk when a kept target has low minLevel (#20 Vile Robe)", () => {
    // Synthetic pool where target A has low ilvl (10) and junk has high ilvl (70): Whittling MUST see keeper risk!
    const lowKeeperPool: ModPoolSpec = {
      itemClass: "Body Armours",
      maxPrefixes: 2,
      maxSuffixes: 1,
      tiers: [
        { id: "target_low", group: "target_a", name: "Low", text: "+# to maximum Life", side: "prefix", ilvl: 10, weight: 200, tier: 2 },
        { id: "target_b", group: "target_b", name: "High", text: "+#% to Fire Resistance", side: "suffix", ilvl: 75, weight: 200, tier: 1 },
        { id: "junk_high", group: "junk_p", name: "HighJunk", text: "+# to Armour", side: "prefix", ilvl: 70, weight: 5000, tier: 1 },
      ],
    };
    const lowSsp = solveCraftSspMdp({
      pool: lowKeeperPool,
      ilvl: 82,
      targets: ["+# to maximum Life", "+#% to Fire Resistance"],
      prices: {
        baseEx: 5000,
        whittlingEx: 100,
        chaosEx: 10,
        sinistralErasureEx: 99999,
        dextralErasureEx: 99999,
        sinistralAnnulEx: 99999,
        dextralAnnulEx: 99999,
        annulEx: 99999,
      },
    })!;
    // At state (1, 1, 0): target_a (ilvl 10) is STRICTLY lower ilvl than junk_p (ilvl 70),
    // so Whittling has ~0% chance to preserve target_a (almost always removes target_a -> hitMask drops to 0)!
    const whittleState = lowSsp.policy[sspStateKey(1, 1, 0)]!;
    if (whittleState.actionId === "whittling_chaos") {
      const lostKeeperProb = whittleState.transitions
        .filter((t) => (t.hitMask & 1) === 0)
        .reduce((s, t) => s + t.prob, 0);
      expect(lostKeeperProb).toBeGreaterThan(0.95);
    }

    // Real #20 Vile Robe: Flux lowers EV via Lightning->Fire/Cold swap, while disabling Flux preserves > 1,800 ex baseline
    const robePool = resolveBundledModPool("Vile Robe")!;
    const broadRobe = solveCraftSspMdp({
      pool: robePool,
      ilvl: 82,
      fracturedMods: ["+95 to maximum Energy Shield"],
      targets: ["#% increased Energy Shield", "+#% to Fire Resistance", "+#% to Cold Resistance", "#% increased Energy Shield Recharge Rate"],
    })!;
    expect(broadRobe.converged).toBe(true);
    const broadRobeNoFlux = solveCraftSspMdp({
      pool: robePool,
      ilvl: 82,
      fracturedMods: ["+95 to maximum Energy Shield"],
      targets: ["#% increased Energy Shield", "+#% to Fire Resistance", "+#% to Cold Resistance", "#% increased Energy Shield Recharge Rate"],
      includeFlux: false,
    })!;
    expect(broadRobeNoFlux.converged).toBe(true);
    // With symmetric without-replacement Wallenius group depletion across all 7P/12S base groups,
    // no-Flux baseline EV sits at ~1715 ex (down ~2% from the old with-replacement estimate).
    expect(broadRobeNoFlux.optimalEvEx).toBeGreaterThan(1680);
    expect(broadRobe.optimalEvEx).toBeLessThan(broadRobeNoFlux.optimalEvEx);
  });

  it("4. Models Omen of Sinistral/Dextral Erasure + Chaos Orb when removing a side mod is cheaper/safer", () => {
    const erasurePool: ModPoolSpec = {
      itemClass: "Body Armours",
      maxPrefixes: 2,
      maxSuffixes: 1,
      tiers: [
        { id: "life_t1", group: "life", name: "Virile", text: "+# to maximum Life", side: "prefix", ilvl: 70, weight: 500, tier: 1 },
        { id: "es_t1", group: "es", name: "Resplendent", text: "+# to maximum Energy Shield", side: "prefix", ilvl: 70, weight: 500, tier: 1 },
        { id: "fire_t1", group: "fire", name: "Volcano", text: "+#% to Fire Resistance", side: "suffix", ilvl: 10, weight: 10, tier: 1 },
        // 4 distinct junk groups per side (preserving 5000 total junk weight/side) so jp=1/2 cannot exhaust the pool
        { id: "junk_p1", group: "jp1", name: "JunkP1", text: "+# to Armour", side: "prefix", ilvl: 75, weight: 1250, tier: 1 },
        { id: "junk_p2", group: "jp2", name: "JunkP2", text: "+# to Evasion Rating", side: "prefix", ilvl: 75, weight: 1250, tier: 1 },
        { id: "junk_p3", group: "jp3", name: "JunkP3", text: "#% increased Armour", side: "prefix", ilvl: 75, weight: 1250, tier: 1 },
        { id: "junk_p4", group: "jp4", name: "JunkP4", text: "#% increased Evasion Rating", side: "prefix", ilvl: 75, weight: 1250, tier: 1 },
        { id: "junk_s1", group: "js1", name: "JunkS1", text: "+#% to Stun and Block Recovery", side: "suffix", ilvl: 75, weight: 1250, tier: 1 },
        { id: "junk_s2", group: "js2", name: "JunkS2", text: "# Life Regeneration per second", side: "suffix", ilvl: 75, weight: 1250, tier: 1 },
        { id: "junk_s3", group: "js3", name: "JunkS3", text: "+# to Strength", side: "suffix", ilvl: 75, weight: 1250, tier: 1 },
        { id: "junk_s4", group: "js4", name: "JunkS4", text: "+# to Dexterity", side: "suffix", ilvl: 75, weight: 1250, tier: 1 },
      ],
    };
    // Suffix keeper (fire_t1, weight 10 on 1S base -> ~8,000+ ex value) is ilvl 10 (< junk_p ilvl 75), so Whittling would delete fire_t1!
    // Sinistral Erasure targets prefix only (100% safe when junkP=2, hitP=0) and beats blind Annul / Sinistral Annul / Whittling.
    const ssp = solveCraftSspMdp({
      pool: erasurePool,
      ilvl: 82,
      targets: ["+# to maximum Life", "+# to maximum Energy Shield", "+#% to Fire Resistance"],
      includeEssences: false,
      prices: {
        baseEx: 3000,
        exaltEx: 1,
        greaterExaltEx: 15.78,
        perfectExaltEx: 416.63,
        whittlingEx: 696.69,
        chaosEx: 11.79,
        sinistralErasureEx: 674.9,
        dextralErasureEx: 865.27,
        sinistralAnnulEx: 738.23,
        dextralAnnulEx: 887.71,
        annulEx: 53.46,
      },
    })!;
    expect(ssp.converged).toBe(true);
    // State: fire_t1 hit (bit 2, hitMask=4), junkP=1, junkS=0 -> Annul has 50% brick risk (~2,500+ ex),
    // Whittling hits ilvl-10 fire_t1, Sinistral Annul costs 791.69 ex -> Sinistral Erasure (686.69 ex) wins!
    const blockedPrefixEntry = ssp.policy[sspStateKey(4, 1, 0)]!;
    expect(blockedPrefixEntry.actionId).toBe("sinistral_erasure");
    expect(blockedPrefixEntry.action).toMatch(/Omen of Sinistral Erasure \+ .*Chaos Orb/i);
    expect(ssp.mechanicsUsed).toContain("sinistral_erasure");
  });

  it("5. 5-target Ornate Greaves & Sekhema Sandals use 4t + Desecrate (< 20k ex), pick Chaos Res over Cold Res on Essence tie, and sort Step 1 by EV", () => {
    const ornatePool = resolveBundledModPool("Ornate Greaves")!;
    const ornatePlan = computeCraftPlan({
      pool: ornatePool,
      ilvl: 83,
      targets: [
        "35% increased Movement Speed",
        "+# to maximum Life",
        "+# to Armour",
        "+#% to Cold Resistance",
        "+#% to Chaos Resistance",
      ],
      includeEssences: true,
      sims: 500,
      seed: 42,
    });
    expect(ornatePlan.reachable).toBe(true);
    expect(ornatePlan.solver).toBe("ssp_mdp");
    expect(ornatePlan.expected_cost_exalted).toBeLessThan(20_000);
    expect(ornatePlan.steps[0]?.action).toMatch(/Essence of Ruin/i);

    const sekhemaPool = resolveBundledModPool("Sekhema Sandals")!;
    const sekhemaPlan = computeCraftPlan({
      pool: sekhemaPool,
      ilvl: 82,
      targets: [
        "35% increased Movement Speed",
        "+# to maximum Energy Shield",
        "#% increased Energy Shield",
        "+#% to Cold Resistance",
        "+#% to Chaos Resistance",
      ],
      includeEssences: true,
      sims: 500,
      seed: 42,
    });
    expect(sekhemaPlan.reachable).toBe(true);
    expect(sekhemaPlan.solver).toBe("ssp_mdp");
    expect(sekhemaPlan.expected_cost_exalted).toBeLessThan(20_000);
    // Chaos Res (1.37%) MUST beat Cold Res (7.30%) when Greater Essence prices tie
    expect(sekhemaPlan.steps[0]?.action).toMatch(/Essence of Ruin/i);

    // 6-target unfractured boots without Essences now solve natively via ssp_mdp (and still support alternatives + deterministic Desecrate)
    const noEss6 = computeCraftPlan({
      pool: sekhemaPool,
      ilvl: 82,
      targets: [
        "35% increased Movement Speed",
        "+# to maximum Energy Shield",
        "#% increased Energy Shield",
        "+#% to Cold Resistance",
        "+#% to Chaos Resistance",
        "+#% to Fire Resistance",
      ],
      includeEssences: false,
      sims: 200,
      seed: 42,
    });
    expect(noEss6.solver).toBe("ssp_mdp");
    expect(noEss6.reachable).toBe(true);
  });

  it("6. Emits alternatives[] (optimal, budget, deterministic) on computeCraftPlan with glossary-clean copy", () => {
    const sekhemaPool = resolveBundledModPool("Sekhema Sandals")!;
    const plan = computeCraftPlan({
      pool: sekhemaPool,
      ilvl: 82,
      targets: [
        "35% increased Movement Speed",
        "+# to maximum Energy Shield",
        "#% increased Energy Shield",
        "+#% to Chaos Resistance",
      ],
      includeEssences: true,
      sims: 300,
      seed: 42,
    });
    expect(Array.isArray(plan.alternatives)).toBe(true);
    const labels = plan.alternatives!.map((a) => a.label);
    expect(labels).toEqual(["optimal", "budget", "deterministic"]);
    for (const alt of plan.alternatives!) {
      expect(alt.summary.length).toBeGreaterThan(0);
      expect(alt.expected_cost_exalted).toBeGreaterThan(0);
      expect(alt.steps.length).toBeGreaterThan(0);
      expect(checkPoe2Copy(alt.summary).issues).toEqual([]);
    }
    const budgetAlt = plan.alternatives!.find((a) => a.label === "budget")!;
    expect(budgetAlt.steps.some((s) => /Perfect Exalted Orb/i.test(s.action))).toBe(false);
  });

  it("7. Conquerors batch Forgemark charges N * forgemarkEx, allows subset selection, and supports k Forgemarks + 1 Bloodvial with exclusivePool tagging", () => {
    const bfPool: ModPoolSpec = {
      itemClass: "Rings",
      maxPrefixes: 3,
      maxSuffixes: 3,
      tiers: [
        { id: "life_t1", group: "life", name: "Virile", text: "+# to maximum Life", side: "prefix", ilvl: 68, weight: 250, tier: 1 },
        { id: "phys_t1", group: "flat_phys", name: "Flaring", text: "Adds # to # Physical Damage to Attacks", side: "prefix", ilvl: 68, weight: 200, tier: 1 },
        // 4 distinct junk groups per side (preserving 6000 total junk weight/side) so state (1, 2, 1) is non-exhausted
        { id: "mana_junk", group: "mana", name: "Sapphire", text: "+# to maximum Mana", side: "prefix", ilvl: 62, weight: 1500, tier: 1 },
        { id: "eva_junk", group: "eva", name: "Blurred", text: "+# to Evasion Rating", side: "prefix", ilvl: 62, weight: 1500, tier: 1 },
        { id: "arm_junk", group: "armour", name: "Lacquered", text: "+# to Armour", side: "prefix", ilvl: 62, weight: 1500, tier: 1 },
        { id: "es_junk", group: "es", name: "Glimmering", text: "+# to maximum Energy Shield", side: "prefix", ilvl: 62, weight: 1500, tier: 1 },
        { id: "fire_t1", group: "fire_res", name: "Volcano", text: "+#% to Fire Resistance", side: "suffix", ilvl: 60, weight: 300, tier: 1 },
        { id: "cold_junk", group: "cold_res", name: "Glacier", text: "+#% to Cold Resistance", side: "suffix", ilvl: 64, weight: 1500, tier: 1 },
        { id: "light_junk", group: "light_res", name: "Tempest", text: "+#% to Lightning Resistance", side: "suffix", ilvl: 64, weight: 1500, tier: 1 },
        { id: "regen_junk", group: "life_regen", name: "Newt", text: "# Life Regeneration per second", side: "suffix", ilvl: 64, weight: 1500, tier: 1 },
        { id: "acc_junk", group: "accuracy", name: "Falcon", text: "+# to Accuracy Rating", side: "suffix", ilvl: 64, weight: 1500, tier: 1 },
        { id: "bf_spell", group: "bf_spellslinger", name: "Bloodforged", text: "Grants Skill: Spellslinger", side: "suffix", ilvl: 65, weight: 100, tier: 1, influence: "Bloodforged" },
        { id: "bf_other", group: "bf_other", name: "Bloodforged", text: "+1 to Maximum Charm Slots", side: "suffix", ilvl: 65, weight: 300, tier: 1, influence: "Bloodforged" },
      ],
    };

    const ssp = solveCraftSspMdp({
      pool: bfPool,
      ilvl: 82,
      targets: ["+# to maximum Life", "Adds # to # Physical Damage to Attacks", "Grants Skill: Spellslinger"],
      includeForgemarks: true,
      prices: {
        baseEx: 5000,
        alchemyEx: 1,
        forgemarkEx: 40,
        bloodvialEx: 30,
        whittlingEx: 9999,
        sinistralErasureEx: 9999,
        dextralErasureEx: 9999,
        sinistralAnnulEx: 9999,
        dextralAnnulEx: 9999,
        annulEx: 9999,
        chaosEx: 9999,
        greaterChaosEx: 9999,
        perfectChaosEx: 9999,
      },
    })!;
    expect(ssp.converged).toBe(true);
    // At state (1, 2, 1): 1 prefix hit (Life), 2 junk prefixes, 1 junk suffix -> can combine 2 Forgemarks + 1 Bloodvial (2*40 + 30 = 110 ex)
    const comboEntry = ssp.policy[sspStateKey(1, 2, 1)]!;
    expect(comboEntry.actionId).toBe("forgemark_reforge");
    expect(comboEntry.costEx).toBe(110);
    expect(comboEntry.exclusivePool).toBe("bloodforged");
    expect(comboEntry.transitions.every((t) => t.hitMask === ssp.goalMask || (t.reforged === 1 && t.exclusivePool === "bloodforged"))).toBe(true);

    // At state (3, 1, 2): both prefix hits locked, 1 junk prefix, 2 junk suffixes -> subset Reforge (1 Bloodvial = 30 ex on 1 of 3 junk, not all 3 junk)
    const subsetReforge = ssp.policy[sspStateKey(3, 1, 2)]!;
    expect(subsetReforge.actionId).toBe("bloodvial_reforge");
    expect(subsetReforge.costEx).toBe(30);
    expect(subsetReforge.exclusivePool).toBe("bloodforged");
  });

  it("8. 6-target Transmute -> Greater Essence (#27 Honed Dagger & #30 Vaal Wraps) inserts Annul cleanup and never strips Step 6 with reachable: true", async () => {
    const wrapsPlan = await callTool("poe2_craft_plan", {
      base: "Vaal Wraps",
      ilvl: 81,
      targets: [
        "Adds # to # Physical Damage to Attacks",
        "Adds # to # Fire damage to Attacks",
        "Adds # to # Lightning damage to Attacks",
        "+# to Dexterity",
        "+#% to Fire Resistance",
        "Gain # Life per enemy killed",
      ],
      include_essences: true,
      sims: 200,
    });
    expect(wrapsPlan.reachable).toBe(true);
    expect((wrapsPlan.validation as { verdict: string; blocked: number }).blocked).toBe(0);
    expect((wrapsPlan.validation as { verdict: string }).verdict).toBe("valid");

    const normalWraps: CraftItemState = {
      itemClass: "Gloves",
      baseType: "Vaal Wraps",
      ilvl: 81,
      rarity: "normal",
      mods: [],
    };
    const seqWraps = validateCraftSequence(
      normalWraps,
      (wrapsPlan.steps as Array<{ action: string }>).map((s) => s.action),
    );
    expect(seqWraps.blocked).toHaveLength(0);

    const daggerPlan = await callTool("poe2_craft_plan", {
      base: "Honed Dagger",
      ilvl: 80,
      targets: [
        "#% increased Physical Damage",
        "Adds # to # Cold Damage",
        "Adds # to # Lightning Damage",
        "+# to Level of all Melee Skills",
        "+# to Shade Limit",
        "+# to Maximum Darkness",
      ],
      include_essences: true,
      sims: 200,
    });
    expect(daggerPlan.reachable).toBe(true);
    expect((daggerPlan.validation as { verdict: string; blocked: number }).blocked).toBe(0);
    expect((daggerPlan.validation as { verdict: string }).verdict).toBe("valid");
  });

  it("9. Normal-base non-Essence plans (#38/#43/#65) start with Alchemy/Transmute (starting_rarity='normal'), while fractured starts keep 'rare'", () => {
    const sceptrePool = resolveBundledModPool("Lupine Sceptre")!;
    const sceptrePlan = computeCraftPlan({
      pool: sceptrePool,
      ilvl: 14,
      targets: ["+# to Level of all Minion Skills", "#% increased Spirit", "Minions have #% increased maximum Life"],
      includeEssences: true,
      prices: { baseEx: 1 },
      sims: 250,
      seed: 42,
    });
    expect(sceptrePlan.reachable).toBe(true);
    expect(sceptrePlan.starting_rarity).toBe("normal");
    expect(sceptrePlan.steps[0]?.action).toMatch(/^(?:Orb of Alchemy|Orb of Transmutation)\b/i);
    expect(sceptrePlan.steps[0]?.action).not.toMatch(/^Exalted Orb\b/i);

    const normalSceptre: CraftItemState = {
      itemClass: "Sceptres",
      baseType: "Lupine Sceptre",
      ilvl: 14,
      rarity: "normal",
      mods: [],
    };
    const seqSceptre = validateCraftSequence(
      normalSceptre,
      sceptrePlan.steps.map((s) => s.action),
    );
    expect(seqSceptre.blocked).toHaveLength(0);

    const bootsPool = resolveBundledModPool("Flared Boots")!;
    const bootsPlan = computeCraftPlan({
      pool: bootsPool,
      ilvl: 46,
      targets: ["25% increased Movement Speed", "+# to maximum Life", "+#% to Lightning Resistance", "+#% to Fire Resistance"],
      includeEssences: true,
      prices: { baseEx: 2 },
      sims: 250,
      seed: 42,
    });
    expect(bootsPlan.starting_rarity).toBe("normal");
    expect(bootsPlan.steps[0]?.action).toMatch(/^(?:Orb of Alchemy|Orb of Transmutation)\b/i);
    const normalBoots: CraftItemState = {
      itemClass: "Boots",
      baseType: "Flared Boots",
      ilvl: 46,
      rarity: "normal",
      mods: [],
    };
    expect(
      validateCraftSequence(
        normalBoots,
        bootsPlan.steps.map((s) => s.action),
      ).blocked,
    ).toHaveLength(0);

    const quiverPool = resolveBundledModPool("Visceral Quiver")!;
    const quiverPlan = computeCraftPlan({
      pool: quiverPool,
      ilvl: 81,
      targets: [
        "#% increased Damage with Bow Skills",
        "Adds # to # Cold damage to Attacks",
        "Bow Attacks have #% Surpassing chance to fire an additional Projectile",
        "+# to Level of all Projectile Skills",
        "#% increased Attack Speed",
      ],
      includeEssences: true,
      sims: 250,
      seed: 42,
    });
    expect(quiverPlan.starting_rarity).toBe("normal");
    expect(quiverPlan.steps[0]?.action).toMatch(/^(?:Orb of Alchemy|Orb of Transmutation)\b/i);
    expect(quiverPlan.steps[0]?.action).not.toMatch(/^Exalted Orb\b/i);

    // Fractured starts remain "rare"
    const fracPlan = computeCraftPlan({
      pool: quiverPool,
      ilvl: 81,
      fracturedMods: ["+1 to Level of all Projectile Skills"],
      targets: ["+# to Level of all Projectile Skills", "#% increased Attack Speed"],
      sims: 200,
      seed: 42,
    });
    expect(fracPlan.starting_rarity).toBe("rare");
  });

  it("10. Uses provisional segmented Bloodforged pool denominator (<0.15, not 1/3) and fixes full-side un-omened rare_replace + Astrid's Creativity Socket-bound text", () => {
    // Bloodforged hit prob on bundled base pool (no synthetic Bloodforged tiers) must be < 0.15 (not 1/3 = 33.3%)
    const ringPool = resolveBundledModPool("Gold Ring")!;
    const bfSsp = solveCraftSspMdp({
      pool: ringPool,
      ilvl: 82,
      targets: ["+# to maximum Life", "Grants Skill: Spellslinger"],
      includeForgemarks: true,
      prices: { baseEx: 5000, alchemyEx: 1, forgemarkEx: 10, bloodvialEx: 10, whittlingEx: 9999, annulEx: 9999 },
    })!;
    expect(bfSsp).not.toBeNull();
    const bvEntry = Object.values(bfSsp.policy).find((e) => e.actionId === "bloodvial_reforge" || (e.actionId === "forgemark_reforge" && e.exclusivePool === "bloodforged"));
    expect(bvEntry).toBeDefined();
    expect(bvEntry!.hitProb).toBeGreaterThan(0);
    expect(bvEntry!.hitProb).toBeLessThan(0.15);
    expect(bfSsp.provisionalNotes.some((n) => /~70 Bloodforged suffixes across 4 Bloodvials/i.test(n))).toBe(true);

    // Full-side (3P/3S) un-omened rare_replace Essence has 0% opposite-side collateral
    const fullSideBowPool: ModPoolSpec = {
      itemClass: "Bows",
      maxPrefixes: 3,
      maxSuffixes: 3,
      tiers: [
        { id: "p1", group: "pct_phys", name: "Merciless", text: "#% increased Physical Damage", side: "prefix", ilvl: 82, weight: 200, tier: 1 },
        { id: "p2", group: "flat_phys", name: "Flaring", text: "Adds # to # Physical Damage", side: "prefix", ilvl: 82, weight: 200, tier: 1 },
        { id: "p3", group: "flat_cold", name: "Rime", text: "Adds # to # Cold Damage", side: "prefix", ilvl: 82, weight: 200, tier: 1 },
        { id: "s_junk", group: "acc_s", name: "Precision", text: "+# to Accuracy Rating", side: "suffix", ilvl: 62, weight: 6000, tier: 1 },
      ],
    };
    const fullSideSsp = solveCraftSspMdp({
      pool: fullSideBowPool,
      ilvl: 82,
      targets: ["T1 % phys", "Adds # to # Physical Damage", "Adds # to # Cold Damage", "+2 attack skills"],
      includeEssences: true,
      prices: {
        baseEx: 5000,
        alchemyEx: 1,
        perfectEssenceEx: 4.29,
        dextralCrystallisationEx: 9999,
        sinistralCrystallisationEx: 9999,
        whittlingEx: 9999,
        dextralErasureEx: 9999,
        sinistralErasureEx: 9999,
        annulEx: 9999,
        dextralAnnulEx: 9999,
      },
    })!;
    // State (7, 0, 3): 3P targets hit + 3S junk (0P/0S open) -> un-omened Perfect Essence of Battle replaces 1 of 3S junk with 100% hitProb and 0% prefix loss!
    const full3p3sEntry = fullSideSsp.policy[sspStateKey(7, 0, 3)]!;
    expect(full3p3sEntry.actionId).toBe("essence_perfect");
    expect(full3p3sEntry.action).not.toMatch(/Crystallisation/i);
    expect(full3p3sEntry.hitProb).toBeCloseTo(1, 10);
    expect(full3p3sEntry.transitions.every((t) => (t.hitMask & 7) === 7)).toBe(true);

    // Astrid's Creativity text must state Socket-bound and never claim "not socket-bound" or "overwrite with a combat rune"
    const swordPool = resolveBundledModPool("Balanced Longsword")!;
    const astridPlan = computeCraftPlan({
      pool: swordPool,
      ilvl: 83,
      targets: ["#% increased Physical Damage", "Adds # to # Physical Damage", "#% increased Attack Speed"],
      astridCreativityEnabled: true,
      sims: 200,
      seed: 42,
    });
    const allText = [
      ...(astridPlan.provisional_notes ?? []),
      ...astridPlan.steps.flatMap((s) => [s.action, s.notes, s.recovery?.onHit ?? ""]),
    ].join(" ");
    expect(allText).toMatch(/Socket-bound/i);
    expect(allText).not.toMatch(/not socket-bound/i);
    expect(allText).not.toMatch(/overwrite(?:n)? with a combat rune/i);
  });

  it("11. Budget alternative disables expensive omens/catalysts (>50 ex), annotates max_step_cost_ex, and never labels a higher-EV route as cheaper", () => {
    const beltPool = resolveBundledModPool("Stalking Belt")!;
    const beltPlan = computeCraftPlan({
      pool: beltPool,
      ilvl: 68,
      targets: ["+# to maximum Life", "+#% to Fire Resistance", "+#% to Lightning Resistance", "#% increased Flask Charges gained"],
      includeEssences: true,
      prices: { baseEx: 3 },
      sims: 250,
      seed: 42,
    });
    const optAlt = beltPlan.alternatives!.find((a) => a.label === "optimal")!;
    const budgetAlt = beltPlan.alternatives!.find((a) => a.label === "budget")!;
    expect(optAlt.max_step_cost_ex).toBeGreaterThan(0);
    expect(budgetAlt.max_step_cost_ex).toBeGreaterThan(0);
    expect(budgetAlt.steps.some((s) => /Catalysing Exaltation|Omen of Greater Exaltation|Omen of (?:Sinistral|Dextral) Exaltation/i.test(s.action))).toBe(false);
    expect(checkPoe2Copy(budgetAlt.summary).issues).toEqual([]);

    const spearPool = resolveBundledModPool("Guardian Spear")!;
    const spearPlan = computeCraftPlan({
      pool: spearPool,
      ilvl: 76,
      targets: [
        "#% increased Physical Damage",
        "Adds # to # Physical Damage",
        "#% increased Attack Speed",
        "+# to Level of all Melee Skills",
        "#% increased Critical Hit Chance",
      ],
      includeEssences: true,
      prices: { baseEx: 12 },
      sims: 250,
      seed: 42,
    });
    const spearOpt = spearPlan.alternatives!.find((a) => a.label === "optimal")!;
    const spearBudget = spearPlan.alternatives!.find((a) => a.label === "budget")!;
    if ((spearBudget.expected_cost_exalted ?? 0) > (spearOpt.expected_cost_exalted ?? 0)) {
      expect(spearBudget.summary).toMatch(/higher total restart EV/i);
    }
    expect(checkPoe2Copy(spearBudget.summary).issues).toEqual([]);
  }, 30_000);

  it("12. Fixes #73/#74 2P/2S Jewel setup, #94 exclusive gem-level family reachability, 2-Essence Astrid's Creativity, Transcendent Alloy, Claws Essences, and #105 Opening Blows", () => {
    // #74 Emerald Jewel (2P/2S, 2 targets): must never emit Orb of Alchemy -> Exalted Orb (4/4 full)
    const emeraldPool = resolveBundledModPool("Emerald")!;
    const emeraldPlan = computeCraftPlan({
      pool: emeraldPool,
      ilvl: 78,
      targets: ["#% increased Attack Damage", "#% increased Attack Speed"],
      sims: 250,
      seed: 42,
    });
    expect(emeraldPlan.reachable).toBe(true);
    expect(emeraldPlan.steps.length).toBe(2);
    expect(emeraldPlan.steps[0]?.action).not.toMatch(/^Orb of Alchemy\s*->/i);
    expect(emeraldPlan.steps[0]?.action).toMatch(/^Orb of Transmutation\s*->\s*Regal Orb\s*->/i);
    const guardedEmerald = guardPlan(emeraldPool, 78, emeraldPlan);
    expect(guardedEmerald.validation.blocked).toBe(0);
    expect(guardedEmerald.steps.length).toBe(2);

    // #73 Sapphire Jewel (2P/2S, 4 targets): must not get blocked by 3P/3S assumption
    const sapphirePool = resolveBundledModPool("Sapphire")!;
    const sapphirePlan = computeCraftPlan({
      pool: sapphirePool,
      ilvl: 80,
      targets: [
        "#% increased maximum Energy Shield",
        "#% increased Spell Damage",
        "#% increased Critical Damage Bonus",
        "#% increased Cast Speed",
      ],
      sims: 250,
      seed: 42,
    });
    expect(sapphirePlan.reachable).toBe(true);
    expect(sapphirePlan.steps.length).toBe(4);
    expect(sapphirePlan.steps[0]?.action).not.toMatch(/^Orb of Alchemy\s*->/i);
    const guardedSapphire = guardPlan(sapphirePool, 80, sapphirePlan);
    expect(guardedSapphire.validation.blocked).toBe(0);
    expect(guardedSapphire.steps.length).toBe(4);

    // #94 Exclusive mod family (IncreaseSocketedGemLevel): +All Spell + +Fire/Cold Spell must return reachable: false (never fall through to Desecrate)
    const wandPool = resolveBundledModPool("Wands")!;
    const wandExclusive = computeCraftPlan({
      pool: wandPool,
      ilvl: 82,
      targets: ["+# to Level of all Spell Skills", "+# to Level of all Fire Spell Skills"],
      sims: 200,
      seed: 42,
    });
    expect(wandExclusive.reachable).toBe(false);
    expect(wandExclusive.expected_cost_exalted).toBeNull();
    expect(wandExclusive.unreachable_targets?.[0]?.reason).toMatch(/exclusive modifier family/i);

    const staffPool = resolveBundledModPool("Chiming Staff")!;
    const staffExclusive = computeCraftPlan({
      pool: staffPool,
      ilvl: 82,
      targets: ["+# to Level of all Spell Skills", "+# to Level of all Cold Spell Skills"],
      sims: 200,
      seed: 42,
    });
    expect(staffExclusive.reachable).toBe(false);
    expect(staffExclusive.expected_cost_exalted).toBeNull();

    const wandFracExclusive = computeCraftPlan({
      pool: wandPool,
      ilvl: 82,
      fracturedMods: ["+3 to Level of all Spell Skills"],
      targets: ["+# to Level of all Fire Spell Skills"],
      sims: 200,
      seed: 42,
    });
    expect(wandFracExclusive.reachable).toBe(false);
    expect(wandFracExclusive.expected_cost_exalted).toBeNull();

    // 2 Essence-only targets with astridCreativityEnabled: false vs true
    const swordPool = resolveBundledModPool("Bastard Sword")!;
    const twoEssTargets = [
      "+# to Level of all Attack Skills",
      "#% chance to gain Onslaught on Killing Hits with this Weapon",
    ];
    const noAstrid = computeCraftPlan({
      pool: swordPool,
      ilvl: 82,
      targets: twoEssTargets,
      includeEssences: true,
      astridCreativityEnabled: false,
      sims: 200,
      seed: 42,
    });
    expect(noAstrid.reachable).toBe(false);
    expect(noAstrid.expected_cost_exalted).toBeNull();
    expect(noAstrid.unreachable_targets?.[0]?.reason).toMatch(/Astrid's Creativity/i);

    const withAstrid = computeCraftPlan({
      pool: swordPool,
      ilvl: 82,
      targets: twoEssTargets,
      includeEssences: true,
      astridCreativityEnabled: true,
      sims: 250,
      seed: 42,
    });
    expect(withAstrid.reachable).toBe(true);
    expect(withAstrid.steps.length).toBeGreaterThan(0);
    expect(withAstrid.recommended_strategy.length).toBeGreaterThan(0);
    expect(withAstrid.mechanics_used).toContain("astrid_creativity");
    expect(withAstrid.mechanics_used).toContain("essence_perfect");
    const guardedAstrid = guardPlan(swordPool, 82, withAstrid, { astridCreativityEnabled: true });
    expect(guardedAstrid.validation.blocked).toBe(0);

    // Transcendent Alloy on Staves (cg-07/cg-08) with Astrid's Creativity
    const staffAlloyPlan = computeCraftPlan({
      pool: staffPool,
      ilvl: 81,
      targets: [
        "+4 to Level of all Spell Skills",
        "#% more Spell Damage",
        "#% increased Cast Speed",
        "Gain #% of Damage as Extra Cold Damage",
      ],
      includeEssences: true,
      astridCreativityEnabled: true,
      sims: 250,
      seed: 42,
    });
    expect(staffAlloyPlan.reachable).toBe(true);
    expect(staffAlloyPlan.mechanics_used).toContain("transcendent_alloy");
    expect(staffAlloyPlan.provisional_notes?.some((n) => /Transcendent Alloy.*150 ex/i.test(n))).toBe(true);
    const guardedStaffAlloy = guardPlan(staffPool, 81, staffAlloyPlan, { astridCreativityEnabled: true });
    expect(guardedStaffAlloy.validation.blocked).toBe(0);

    // Direct 39-47% Cast Speed + Extra Cold Alloy target on Staves routes Transcendent Alloy on the principal path
    const staffAlloyPrincipal = computeCraftPlan({
      pool: staffPool,
      ilvl: 81,
      fracturedMods: ["+4 to Level of all Spell Skills"],
      targets: [
        "+4 to Level of all Spell Skills",
        "#% more Spell Damage",
        "39% increased Cast Speed / Gain 11% of Elemental Damage as Extra Cold Damage",
        "Gain #% of Damage as Extra Cold Damage",
      ],
      includeEssences: true,
      astridCreativityEnabled: true,
      sims: 250,
      seed: 42,
    });
    expect(staffAlloyPrincipal.reachable).toBe(true);
    expect(staffAlloyPrincipal.mechanics_used).toContain("transcendent_alloy");
    expect(staffAlloyPrincipal.steps.some((s) => /Transcendent Alloy/i.test(s.action))).toBe(true);
    const guardedStaffPrincipal = guardPlan(staffPool, 81, staffAlloyPrincipal, { astridCreativityEnabled: true });
    expect(guardedStaffPrincipal.validation.blocked).toBe(0);

    // Claws in ONE_HAND_MELEE_OR_BOW and MELEE_WEAPON
    const clawsBattle = findMatchingEssences({ itemClass: "Claws", target: "+# to Level of all Attack Skills" });
    expect(clawsBattle.exactMatches.some((m) => m.essence.name === "Perfect Essence of Battle")).toBe(true);
    const clawsHaste = findMatchingEssences({ itemClass: "Claws", target: "#% increased Attack Speed" });
    expect(clawsHaste.exactMatches.some((m) => m.essence.name === "Greater Essence of Haste")).toBe(true);

    // #105 Belton Opening Blows wording & Bloodforged reachability
    expect(BLOODFORGED_KNOWN_MODS).toContain("Opening Blows Leech 30% of Physical Attack Damage as Life");
    expect(matchBloodforgedKnownMod("Opening Blows Leech 30% of Physical Attack Damage as Life")).not.toBeNull();
    expect(matchBloodforgedKnownMod("Opening Blows Leech 30% of Physical Damage as Life")).not.toBeNull();
    const beltonPlan = computeCraftPlan({
      pool: swordPool,
      ilvl: 82,
      targets: [
        "#% increased Physical Damage",
        "Adds # to # Physical Damage",
        "+# to Level of all Attack Skills",
        "Opening Blows Leech 30% of Physical Attack Damage as Life",
      ],
      includeEssences: true,
      includeForgemarks: true,
      sims: 250,
      seed: 42,
    });
    expect(beltonPlan.reachable).toBe(true);
    expect(beltonPlan.steps.length).toBeGreaterThan(0);
  }, 30_000);

  it("18. Siphoning Wand ilvl 81 crit-caster plan picks the cheaper Desecrate hybrid and beats its deterministic alternative (#99)", () => {
    const wandPool = resolveBundledModPool("Siphoning Wand")!;
    const plan = computeCraftPlan({
      pool: wandPool,
      ilvl: 81,
      targets: ["+3 to Level of all Spell Skills", "T1 Cast Speed", "T1 Critical Hit Chance for Spells"],
      sims: 250,
      seed: 42,
    });
    expect(plan.reachable).toBe(true);
    expect(plan.mechanics_used).toContain("desecrate");
    expect(plan.steps.some((s) => /Desecrate/i.test(s.action))).toBe(true);
    expect(plan.expected_cost_exalted).toBeLessThan(105_000);
    const deterministic = plan.alternatives!.find((a) => a.label === "deterministic")!;
    expect(plan.expected_cost_exalted).toBeLessThanOrEqual(deterministic.expected_cost_exalted + 0.05);
    expect(guardPlan(wandPool, 81, plan).validation.blocked).toBe(0);
  }, 30_000);

  it("19. identical craft-plan calls stay deterministic and expose Monte Carlo standard error (#99)", () => {
    const ringPool = resolveBundledModPool("Rings")!;
    const args = {
      pool: ringPool,
      ilvl: 82,
      targets: ["+# to maximum Life", "+#% to Fire Resistance"],
      sims: 200,
    };
    const a = computeCraftPlan(args);
    const b = computeCraftPlan(args);
    expect(a.reachable).toBe(true);
    expect(a.expected_cost_exalted).toBe(b.expected_cost_exalted);
    expect(a.monte_carlo_standard_error_ex).toBeDefined();
    expect(a.monte_carlo_standard_error_ex).toBe(b.monte_carlo_standard_error_ex);
    expect(a.monte_carlo_standard_error_ex!).toBeGreaterThan(0);
    expect(a.monte_carlo_standard_error_ex!).toBeLessThan(a.expected_cost_exalted * 5);
    expect(a.steps.map((s) => s.action)).toEqual(b.steps.map((s) => s.action));
  }, 30_000);

  it("20. snake_case price overrides resolve to canonical keys and unknown names are rejected with the valid list (#100)", () => {
    expect(resolveCraftPriceKey("greater_exalt_ex")).toBe("greaterExaltEx");
    expect(resolveCraftPriceKey("greater_exalt_omen_ex")).toBe("greaterExaltOmenEx");
    expect(resolveCraftPriceKey("greaterExaltEx")).toBe("greaterExaltEx");
    const merged = mergeCraftPrices({ greater_exalt_ex: 12, greater_exalt_omen_ex: 9 });
    expect(merged.resolved.greaterExaltEx).toBe(12);
    expect(merged.resolved.greaterExaltOmenEx).toBe(9);
    expect(validateCraftPriceOverrides({ greater_exalt_ex: 13, greaterExaltEx: 14 })).toEqual([]);
    expect(validateCraftPriceOverrides({ made_up_price: 1 })).toEqual(["made_up_price"]);
    expect(VALID_CRAFT_PRICE_KEYS).toContain("greaterExaltEx");
    expect(VALID_CRAFT_PRICE_KEYS).toContain("greaterExaltOmenEx");
  });

  it("21. poe2_craft_plan returns an MCP error listing valid price keys for unknown overrides (#100)", async () => {
    const handle = createExileMcpMcpHandler();
    const res = await handle({
      jsonrpc: "2.0",
      id: 1,
      method: "tools/call",
      params: {
        name: "poe2_craft_plan",
        arguments: { base: "Rings", ilvl: 82, targets: ["+# to maximum Life"], prices: { made_up_price: 5 } },
      },
    });
    const result = res?.result as { isError?: boolean; content?: { text?: string }[] };
    expect(result.isError).toBe(true);
    const text = result.content?.map((c) => c.text ?? "").join(" ") ?? "";
    expect(text).toMatch(/Unknown prices key\(s\): made_up_price/);
    expect(text).toMatch(/greaterExaltEx/);
  });
});
