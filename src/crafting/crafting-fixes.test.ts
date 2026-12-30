import { mkdtempSync, rmSync, writeFileSync, mkdirSync } from "node:fs";
import { gzipSync } from "node:zlib";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { clearModPoolCache, resolveBundledModPool } from "../data/pools.js";
import { checkPoe2Copy } from "../knowledge/glossary.js";
import { POE2_REMOVED_RUNES, POE2_RUNES_AND_CORES, solveResistAndAttrGaps } from "../pob/runes.js";
import { computeCraftPlan } from "./mdp.js";
import { adviseMidCraft } from "./midcraft.js";
import { computeCraftOdds, LEVER_MIN_LEVEL, resolveLeverMinLevel } from "./odds.js";
import { parseScoutPriceItems } from "../meta/fetchers.js";
import {
  NinjaClient,
  NINJA_EXCHANGE_TIMEOUT_MS,
  resolveExaltedPairPrice,
} from "../meta/ninjaClient.js";
import type { ModPoolSpec } from "../types.js";
import { matchModLineToTier, parsePoe2Item } from "./parser.js";
import { DEFAULT_CRAFT_PRICES, solveCraftSspMdp, sspStateKey } from "./ssp.js";

const AMULET_START_RAW = `Item Class: Amulets
Rarity: Rare
Doom Clasp
Gold Amulet
--------
Quality: +20% (augmented)
--------
Requires: Level 74
--------
Item Level: 81
--------
15% increased Rarity of Items found (implicit)
--------
+48 to Spirit (fractured)
+3 to Level of all Projectile Skills
`;

describe("Item parser (parser.ts) metadata, requirements & catalyst fixes", () => {
  it("parses amulet_start.txt without leaking 'Requires: Level 74' into explicits and matches exact Amulet mod sides", () => {
    const parsed = parsePoe2Item(AMULET_START_RAW);
    expect(parsed.itemClass).toBe("Amulets");
    expect(parsed.baseType).toBe("Gold Amulet");
    expect(parsed.ilvl).toBe(81);
    expect(parsed.quality).toBe(20);
    expect(parsed.fractured).toBe(true);
    expect(parsed.fracturedMods).toEqual(["+48 to Spirit"]);
    expect(parsed.implicits).toEqual(["15% increased Rarity of Items found"]);
    expect(parsed.explicits).toEqual(["+48 to Spirit", "+3 to Level of all Projectile Skills"]);
    expect(parsed.explicits).not.toContain("Requires: Level 74");

    const amuPool = resolveBundledModPool("Gold Amulet")!;
    const spiritTier = matchModLineToTier("+48 to Spirit", amuPool.tiers);
    const projTier = matchModLineToTier("+3 to Level of all Projectile Skills", amuPool.tiers);
    expect(spiritTier).toMatchObject({ id: "IncreasedSpirit5", side: "prefix", tier: 1, ilvl: 54 });
    expect(projTier).toMatchObject({ id: "GlobalProjectileSkillGemLevel3", side: "suffix", tier: 1, ilvl: 75 });
  });

  it("ignores all PoE2/PoB metadata, requirement, header, note, separator, and flavor lines", () => {
    const noisy = `Item Class: Rings
Rarity: Rare
Storm Knot
Breach Ring
--------
Quality (Fire Modifiers): +40% (augmented)
--------
Requires: Level 78, 112 Str, 48 Int
Requires Level 78
Requirements:
Level: 78
Str: 112
Dex: 60
Int: 48
LevelReq: 78
Unique ID: 9f8e7d6c5b4a
Sockets: S S
Rune: Desert Rune
Implicits: 1
Area Level: 81
Waystone Tier: 15
Note: ~b/o 15 div
Unidentified
--------
Item Level: 82
--------
+110 to maximum Life
+43% to Fire Resistance
"Flavor quote line that is not a mod"
`;
    const parsed = parsePoe2Item(noisy);
    expect(parsed.quality).toBe(40);
    expect(parsed.catalystType).toBe("Fire Modifiers");
    expect(parsed.ilvl).toBe(82);
    expect(parsed.sockets).toBe(2);
    expect(parsed.explicits).toEqual(["+110 to maximum Life", "+43% to Fire Resistance"]);
  });

  it("parses Resistance Modifiers catalyst quality annotation cleanly", () => {
    const raw = `Item Class: Amulets
Rarity: Rare
Solar Loop
Gold Amulet
--------
Quality (Resistance Modifiers): +20% (augmented)
--------
Item Level: 81
--------
+48 to Spirit (fractured)
`;
    const parsed = parsePoe2Item(raw);
    expect(parsed.quality).toBe(20);
    expect(parsed.catalystType).toBe("Resistance Modifiers");
    expect(parsed.explicits).toEqual(["+48 to Spirit"]);
  });
});

describe("craft_odds (odds.ts) lever minModLevel & Catalysing Exaltation fixes", () => {
  it("enforces exact PoE2 minModLevel floors for both human orb names and snake_case aliases", () => {
    const amuPool = resolveBundledModPool("Gold Amulet")!;

    const human = computeCraftOdds({
      pool: amuPool,
      ilvl: 81,
      target: "T1 all elemental resistances",
      lever: "Perfect Exalted Orb",
      omen: "Omen of Dextral Exaltation",
    });
    const snake = computeCraftOdds({
      pool: amuPool,
      ilvl: 81,
      target: "T1 all elemental resistances",
      lever: "perfect_exalted_orb",
      omen: "dextral_exaltation",
    });
    const canonical = computeCraftOdds({
      pool: amuPool,
      ilvl: 81,
      target: "T1 all elemental resistances",
      lever: "exalt_perfect",
      omen: "dextral_exaltation",
    });

    expect(human.minModLevel).toBe(50);
    expect(snake.minModLevel).toBe(50);
    expect(canonical.minModLevel).toBe(50);
    expect(human.hitProbability).toBeCloseTo(canonical.hitProbability, 8);
    expect(snake.hitProbability).toBeCloseTo(canonical.hitProbability, 8);
    expect(human.hitProbability).toBeCloseTo(800 / 33200, 5);
    expect(human.expectedAttempts).toBeCloseTo(41.5, 1);

    // Check all Greater/Perfect orb floors
    expect(computeCraftOdds({ pool: amuPool, ilvl: 81, target: "T1 Spirit", lever: "Greater Exalted Orb" }).minModLevel).toBe(35);
    expect(computeCraftOdds({ pool: amuPool, ilvl: 81, target: "T1 Spirit", lever: "Greater Chaos Orb" }).minModLevel).toBe(35);
    expect(computeCraftOdds({ pool: amuPool, ilvl: 81, target: "T1 Spirit", lever: "Perfect Chaos Orb" }).minModLevel).toBe(50);
    expect(computeCraftOdds({ pool: amuPool, ilvl: 81, target: "T1 Spirit", lever: "Greater Regal Orb" }).minModLevel).toBe(35);
    expect(computeCraftOdds({ pool: amuPool, ilvl: 81, target: "T1 Spirit", lever: "Perfect Regal Orb" }).minModLevel).toBe(50);
    expect(computeCraftOdds({ pool: amuPool, ilvl: 81, target: "T1 Spirit", lever: "Greater Orb of Transmutation" }).minModLevel).toBe(44);
    expect(computeCraftOdds({ pool: amuPool, ilvl: 81, target: "T1 Spirit", lever: "Perfect Orb of Transmutation" }).minModLevel).toBe(70);
    expect(computeCraftOdds({ pool: amuPool, ilvl: 81, target: "T1 Spirit", lever: "Greater Orb of Augmentation" }).minModLevel).toBe(44);
    expect(computeCraftOdds({ pool: amuPool, ilvl: 81, target: "T1 Spirit", lever: "Perfect Orb of Augmentation" }).minModLevel).toBe(70);
  });

  it("supports multi-omen combinations and applies catalyst-tag weight multiplier for Omen of Catalysing Exaltation", () => {
    const amuPool = resolveBundledModPool("Gold Amulet")!;

    const dexOnly = computeCraftOdds({
      pool: amuPool,
      ilvl: 81,
      target: "T1 all elemental resistances",
      lever: "Perfect Exalted Orb",
      omen: "Omen of Dextral Exaltation",
    });

    const combinedStr = computeCraftOdds({
      pool: amuPool,
      ilvl: 81,
      target: "T1 all elemental resistances",
      lever: "Perfect Exalted Orb",
      omen: "Omen of Dextral Exaltation + Omen of Catalysing Exaltation",
      catalyst: "xoph",
    });

    const combinedArr = computeCraftOdds({
      pool: amuPool,
      ilvl: 81,
      target: "T1 all elemental resistances",
      lever: "Perfect Exalted Orb",
      omens: ["Omen of Dextral Exaltation", "Omen of Catalysing Exaltation"],
      catalyst: "Fire Modifiers",
      quality: 20,
    });

    expect(combinedStr.minModLevel).toBe(50);
    expect(combinedStr.catalyst).toBe("Xoph's Catalyst");
    expect(combinedStr.catalystQuality).toBe(20);
    expect(combinedStr.catalystMultiplier).toBe(5);
    expect(combinedStr.targetWeight).toBe(4000);
    expect(combinedStr.totalPoolWeight).toBe(50800);
    expect(combinedStr.hitProbability).toBeCloseTo(4000 / 50800, 5);
    expect(combinedStr.hitProbability).toBeGreaterThan(dexOnly.hitProbability * 3);
    expect(combinedArr.hitProbability).toBeCloseTo(combinedStr.hitProbability, 8);
    expect(combinedStr.provenance).toMatch(/community-estimate/i);

    // 40% Breach Ring quality yields 9x multiplier and strictly beats 20% quality
    const ringPool = resolveBundledModPool("Breach Ring")!;
    const life20 = computeCraftOdds({
      pool: ringPool,
      ilvl: 82,
      target: "T1 maximum Life",
      lever: "Perfect Exalted Orb",
      omens: ["Omen of Sinistral Exaltation", "Omen of Catalysing Exaltation"],
      catalyst: "flesh",
      quality: 20,
    });
    const life40 = computeCraftOdds({
      pool: ringPool,
      ilvl: 82,
      target: "T1 maximum Life",
      lever: "Perfect Exalted Orb",
      omens: ["Omen of Sinistral Exaltation", "Omen of Catalysing Exaltation"],
      catalyst: "flesh",
      quality: 40,
    });
    expect(life20.catalystMultiplier).toBe(5);
    expect(life40.catalystMultiplier).toBe(9);
    expect(life40.hitProbability).toBeGreaterThan(life20.hitProbability);
  });

  it("warns clearly instead of silently lowering odds when Omen of Catalysing Exaltation has no catalyst or a mismatched catalyst", () => {
    const amuPool = resolveBundledModPool("Gold Amulet")!;

    const noCat = computeCraftOdds({
      pool: amuPool,
      ilvl: 81,
      target: "T1 all elemental resistances",
      lever: "Perfect Exalted Orb",
      omen: "Omen of Dextral Exaltation + Omen of Catalysing Exaltation",
    });
    const dexOnly = computeCraftOdds({
      pool: amuPool,
      ilvl: 81,
      target: "T1 all elemental resistances",
      lever: "Perfect Exalted Orb",
      omen: "Omen of Dextral Exaltation",
    });
    expect(noCat.hitProbability).toBeCloseTo(dexOnly.hitProbability, 8);
    expect(noCat.warnings?.some((w) => /requires a catalyst type/i.test(w))).toBe(true);

    const wrongCat = computeCraftOdds({
      pool: amuPool,
      ilvl: 81,
      target: "T1 all elemental resistances",
      lever: "Perfect Exalted Orb",
      omen: "Omen of Dextral Exaltation + Omen of Catalysing Exaltation",
      catalyst: "flesh",
      quality: 20,
    });
    expect(wrongCat.warnings?.some((w) => /does NOT match any tag/i.test(w))).toBe(true);
  });

  it("does not falsely match 'all Elemental Resistances' when targeting single-element Fire or Cold Resistance", () => {
    const ringPool = resolveBundledModPool("Rings")!;
    const fire = computeCraftOdds({ pool: ringPool, ilvl: 82, target: "T1 Fire Resistance", lever: "exalt" });
    const cold = computeCraftOdds({ pool: ringPool, ilvl: 82, target: "T1 Cold Resistance", lever: "exalt" });
    expect(fire.matchedTiers.map((t) => t.id)).toEqual(["FireResist8"]);
    expect(cold.matchedTiers.map((t) => t.id)).toEqual(["ColdResist8"]);
  });
});

describe("craft_next (midcraft.ts) Whittling keeper protection, Catalyst support & finite-slot EV", () => {
  it("protects +3 Projectile Skills on amulet_start.txt, warns on Whittling ilvl 75, notes 2-try suffix window, and recommends Catalysing + Dextral + Perfect Exalt", () => {
    const amuPool = resolveBundledModPool("Gold Amulet")!;
    const res = adviseMidCraft({
      item_text: AMULET_START_RAW,
      pool: amuPool,
      targets: ["T1 all elemental resistances"],
    });

    expect(res.open_prefixes).toBe(2);
    expect(res.open_suffixes).toBe(2);
    expect(res.whittling_target).toEqual({
      line: "+3 to Level of all Projectile Skills",
      ilvl: 75,
      side: "suffix",
      is_keeper: true,
    });

    // Must NOT recommend Whittling anywhere
    expect(res.recommended_action).not.toMatch(/Whittling/i);
    expect(res.alternatives.some((a) => /Whittling/i.test(a.action))).toBe(false);

    // Must recommend Catalysing (Xoph's Catalyst) + Dextral + Perfect Exalt
    expect(res.recommended_action).toMatch(/Catalysing Exaltation.*Xoph/i);
    expect(res.recommended_action).toMatch(/Dextral Exaltation/i);
    expect(res.recommended_action).toMatch(/Perfect Exalted Orb/i);
    expect(res.next_step_hit_prob).toBeCloseTo(4000 / 50700, 4);

    // Must warn explicitly about Whittling targeting keeper ilvl 75 and the strict < 75 rule
    expect(res.strategic_notes?.some((n) => /WARNING: Omen of Whittling.*KEEPER.*\+3 to Level of all Projectile Skills/i.test(n))).toBe(true);
    expect(res.strategic_notes?.some((n) => /strictly < 75/i.test(n))).toBe(true);
    // Must honestly warn about finite 2-try suffix window
    expect(res.strategic_notes?.some((n) => /Finite Slot Window: Only 2 open suffix slot/i.test(n))).toBe(true);
    expect(res.collateral_risk).toMatch(/finite 2-try suffix window/i);
    expect(res.collateral_risk).toMatch(/Whittling unsafe unless miss mod ilvl < 75/i);

    // Copy check: zero banned glossary phrasings
    const allCopy = [res.recommended_action, res.collateral_risk, ...(res.strategic_notes ?? [])].join("\n");
    expect(checkPoe2Copy(allCopy).ok).toBe(true);
  });

  it("honors explicit keep patterns and NEVER recommends Whittling on a full 6-mod rare when lowest-ilvl mod is a keeper", () => {
    const amuPool = resolveBundledModPool("Gold Amulet")!;
    const fullAmulet = `Item Class: Amulets
Rarity: Rare
Doom Clasp
Gold Amulet
--------
Item Level: 81
--------
+48 to Spirit (fractured)
+85 to maximum Life
+42 to maximum Mana
+3 to Level of all Projectile Skills
+28 to Strength
+35% to Fire Resistance
`;
    // +42 to maximum Mana is ilvl 12 (junk), unless explicitly kept; let's test explicit `keep` on Mana AND a full amulet where +3 Proj (ilvl 75) is lowest non-fractured
    const keepMana = adviseMidCraft({
      item_text: fullAmulet,
      pool: amuPool,
      targets: ["T1 all elemental resistances"],
      keep: ["maximum Mana"],
    });
    expect(keepMana.open_prefixes).toBe(0);
    expect(keepMana.open_suffixes).toBe(0);
    expect(keepMana.whittling_target?.is_keeper).toBe(true);
    expect(keepMana.recommended_action).not.toMatch(/Whittling/i);
    expect(keepMana.alternatives.some((a) => /Whittling/i.test(a.action))).toBe(false);
    expect(keepMana.alternatives.some((a) => /Sinistral Annulment|Dextral Annulment|Orb of Annulment/i.test(a.action))).toBe(true);
  });

  it("evaluates explicit catalyst & quality inputs and tooltip catalyst quality in adviseMidCraft", () => {
    const amuPool = resolveBundledModPool("Gold Amulet")!;
    const withCatalyst = adviseMidCraft({
      item_text: AMULET_START_RAW,
      pool: amuPool,
      targets: ["T1 all elemental resistances"],
      catalyst: "xoph",
      quality: 20,
    });
    expect(withCatalyst.recommended_action).toMatch(/Xoph's Catalyst, 20%/i);
    expect(withCatalyst.next_step_hit_prob).toBeCloseTo(4000 / 50700, 4);

    const tooltipCatalystRaw = AMULET_START_RAW.replace("Quality: +20% (augmented)", "Quality (Fire Modifiers): +20% (augmented)");
    const fromTooltip = adviseMidCraft({
      item_text: tooltipCatalystRaw,
      pool: amuPool,
      targets: ["T1 all elemental resistances"],
    });
    expect(fromTooltip.next_step_hit_prob).toBeCloseTo(4000 / 50700, 4);
  });
});

describe("craft plan (ssp.ts / mdp.ts) omen utilization, Essences & realistic PoE2 1.0 prices", () => {
  it("uses realistic PoE2 1.0 default currency ratios and solves Ring craft with Omens at realistic EV (not 15k ex)", () => {
    expect(DEFAULT_CRAFT_PRICES.perfectExaltEx).toBeGreaterThanOrEqual(200);
    expect(DEFAULT_CRAFT_PRICES.perfectExaltEx).toBeLessThanOrEqual(1000);
    expect(DEFAULT_CRAFT_PRICES.sinistralExaltEx).toBeLessThanOrEqual(40);
    expect(DEFAULT_CRAFT_PRICES.dextralExaltEx).toBeLessThanOrEqual(40);

    const ringPool = resolveBundledModPool("Rings")!;
    const ringPlan = computeCraftPlan({
      pool: ringPool,
      ilvl: 82,
      targets: ["T1 maximum Life", "T1 Fire Resistance", "T1 Cold Resistance"],
      sims: 500,
      seed: 42,
    });

    expect(ringPlan.solver).toBe("ssp_mdp");
    // Under live 1.0.0c prices (real Catalyst cost, Perfect Exalt 416.63 ex, Whittling 696.69 ex)
    expect(ringPlan.expected_cost_exalted).toBeLessThan(15_000);
    expect(ringPlan.mechanics_used).toContain("catalysing_exaltation");
    expect(ringPlan.steps.some((s) => /Catalysing Exaltation|Dextral Exaltation|Perfect Exalted/i.test(s.action))).toBe(true);

    // PoE2 1.0.0: NO Essence guarantees T1 Life (100-119), T1 Fire Res (41-45%), or T1 Cold Res (41-45%) on Rings
    const ringPlanT1EssencesRefused = computeCraftPlan({
      pool: ringPool,
      ilvl: 82,
      targets: ["T1 maximum Life", "T1 Fire Resistance", "T1 Cold Resistance"],
      includeEssences: true,
      sims: 500,
      seed: 42,
    });
    expect(ringPlanT1EssencesRefused.mechanics_used).not.toContain("essence_greater");
    expect(ringPlanT1EssencesRefused.expected_cost_exalted).toBe(ringPlan.expected_cost_exalted);

    // Valid Ring Essences (Essence of the Body 80-99 Life / Greater Essence of Insulation 31-35% Fire Res) ARE used when targets allow them
    const ringPlanNoEssMid = computeCraftPlan({
      pool: ringPool,
      ilvl: 82,
      targets: ["maximum Life", "Fire Resistance", "Cold Resistance"],
      prices: { baseEx: 100, greaterEssenceEx: 10 },
      includeEssences: false,
      sims: 500,
      seed: 42,
    });
    const ringPlanEssences = computeCraftPlan({
      pool: ringPool,
      ilvl: 82,
      targets: ["maximum Life", "Fire Resistance", "Cold Resistance"],
      prices: { baseEx: 100, greaterEssenceEx: 10 },
      includeEssences: true,
      sims: 500,
      seed: 42,
    });
    expect(ringPlanEssences.expected_cost_exalted).toBeLessThan(ringPlanNoEssMid.expected_cost_exalted);
    expect(ringPlanEssences.mechanics_used).toContain("essence_greater");
    expect(ringPlanEssences.steps.some((s) => /Essence of the Body|Greater Essence of (?:Insulation|Thawing)/.test(s.action))).toBe(true);
  }, 30_000);

  it("solves Amulet 3-mod craft with bottleneck-first principal path using Omens & Catalysts", () => {
    const amuPool = resolveBundledModPool("Amulets")!;
    const amuPlan = computeCraftPlan({
      pool: amuPool,
      ilvl: 81,
      targets: ["T1 Spirit", "+3 projectile skills", "T1 all elemental resistances"],
      sims: 500,
      seed: 42,
    });

    expect(amuPlan.solver).toBe("ssp_mdp");
    // Under live 1.0.0c prices (Perfect Exalt 416.63 ex, Whittling 696.69 ex + keeper-ilvl risk, real Catalyst cost)
    expect(amuPlan.expected_cost_exalted).toBeLessThan(150_000);
    // The cheaper Desecrate finisher now beats the Catalysing Exaltation route for the overall plan
    expect(amuPlan.mechanics_used).toContain("desecrate");
    expect(amuPlan.steps.some((s) => /Desecrate/i.test(s.action))).toBe(true);

    // At state holding Spirit + +3 Proj (hitMask=3), optimal move must be Catalysing + Dextral + Perfect Exalt
    const ssp = solveCraftSspMdp({
      pool: amuPool,
      ilvl: 81,
      targets: ["T1 Spirit", "+3 projectile skills", "T1 all elemental resistances"],
    })!;
    const holdingSpiritProj = ssp.policy[sspStateKey(3, 0, 0)]!;
    expect(holdingSpiritProj.actionId).toBe("catalysing_exaltation");
    expect(holdingSpiritProj.action).toMatch(/Xoph's Catalyst.*Dextral Exaltation.*Perfect Exalted Orb/i);
  }, 30_000);

  it("uses Sinistral/Dextral Exaltation + Perfect Exalted Orb and Whittling + Perfect Chaos on non-jewelry bases and heuristic fallback (>4 targets)", () => {
    const bowPool = resolveBundledModPool("Warmonger Bow")!;
    const bowSsp = solveCraftSspMdp({
      pool: bowPool,
      ilvl: 82,
      targets: ["T1 % phys", "T1 flat phys", "T1 attack speed"],
      // Explicit legacy prices where Sinistral/Dextral Exaltation + Perfect Exalt & Whittling + Perfect Chaos dominate (isolating from 1.0 Fracturing Orb & 3-to-1)
      includeFracturingOrb: false,
      restart3To1: { enabled: false },
      prices: { greaterExaltEx: 20, perfectExaltEx: 85, chaosEx: 8, greaterChaosEx: 18, perfectChaosEx: 65, whittlingEx: 150, annulEx: 35, sinistralAnnulEx: 95, dextralAnnulEx: 95, sinistralExaltEx: 20, dextralExaltEx: 20, greaterExaltationEx: 999, sinistralErasureEx: 9999, dextralErasureEx: 9999 },
    })!;
    expect(bowSsp.mechanicsUsed).toContain("sinistral_exaltation");
    expect(bowSsp.mechanicsUsed).toContain("dextral_exaltation");
    expect(bowSsp.mechanicsUsed).toContain("whittling_chaos");

    // Holding T1 % phys + T1 attack speed (hitMask=5), optimal move uses Sinistral Exaltation + Perfect Exalted Orb for T1 flat phys
    const needFlatPhys = bowSsp.policy[sspStateKey(5, 0, 0)]!;
    expect(needFlatPhys.actionId).toBe("sinistral_exaltation");
    expect(needFlatPhys.action).toMatch(/Omen of Sinistral Exaltation \+ Perfect Exalted Orb/i);

    // With prefixes full (hitMask=5, jp=2), optimal move uses Omen of Whittling + Perfect Chaos Orb (with jp=1 there is still an open prefix so Sinistral Exaltation avoids Whittling keeper-ilvl risk)
    const junkPrefixState = bowSsp.policy[sspStateKey(5, 2, 0)]!;
    expect(junkPrefixState.actionId).toBe("whittling_chaos");
    expect(junkPrefixState.action).toMatch(/Omen of Whittling \+ (?:Perfect|Greater) Chaos Orb/i);

    const ringPool = resolveBundledModPool("Rings")!;
    const sixTargetSsp = computeCraftPlan({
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
      includeEssences: true,
      sims: 200,
      seed: 7,
    });
    expect(sixTargetSsp.reachable).toBe(true);
    expect(sixTargetSsp.solver).toBe("ssp_mdp");
    expect(
      sixTargetSsp.mechanics_used?.some(
        (m) => m === "essence_greater" || m === "catalysing_exaltation" || m === "dextral_exaltation" || m === "sinistral_exaltation" || m === "exalt",
      ),
    ).toBe(true);

    // >6 targets (with Serle's Triumph raising suffix cap to 4 -> 7 mods) falls back cleanly to heuristic
    const sevenTargetHeuristic = computeCraftPlan({
      pool: ringPool,
      ilvl: 82,
      serleTriumph: true,
      targets: [
        "T1 maximum Life",
        "T1 maximum Mana",
        "T1 Evasion Rating",
        "T1 Fire Resistance",
        "T1 Cold Resistance",
        "T1 Lightning Resistance",
        "T1 Chaos Resistance",
      ],
      includeEssences: true,
      sims: 200,
      seed: 7,
    });
    expect(sevenTargetHeuristic.reachable).toBe(true);
    expect(sevenTargetHeuristic.solver).toBe("heuristic");

    // 4 suffixes on a 3-suffix ring must be flagged unreachable (slot overflow)
    const fourSuffixRing = computeCraftPlan({
      pool: ringPool,
      ilvl: 82,
      targets: ["T1 maximum Life", "T1 Fire Resistance", "T1 Cold Resistance", "T1 Lightning Resistance", "T1 Chaos Resistance"],
      includeEssences: true,
      sims: 200,
      seed: 7,
    });
    expect(fourSuffixRing.reachable).toBe(false);
  });
});

describe("Wave-2 crafting fixes (BUG #20, #21, #23)", () => {
  it("BUG #20: parses concrete rolled numeric targets (including catalysed clamping) and uses real PoE2 omens in >4-target craft plans", () => {
    const ringPool = resolveBundledModPool("Breach Ring")!;

    // Concrete rolled targets on bundled Rings match their exact T1 tiers
    const lifeOdds = computeCraftOdds({ pool: ringPool, ilvl: 82, target: "+124 to maximum Life", lever: "exalt" });
    expect(lifeOdds.matchedTiers.map((t) => t.id)).toEqual(["IncreasedLife8"]);
    expect(lifeOdds.matchedTiers[0]!.tier).toBe(1);

    const fireOdds = computeCraftOdds({ pool: ringPool, ilvl: 82, target: "+44% to Fire Resistance", lever: "exalt" });
    expect(fireOdds.matchedTiers.map((t) => t.id)).toEqual(["FireResist8"]);
    expect(fireOdds.matchedTiers[0]!.tier).toBe(1);

    const addsPhysOdds = computeCraftOdds({ pool: ringPool, ilvl: 82, target: "Adds 25 to 50 Physical Damage to Attacks", lever: "exalt" });
    expect(addsPhysOdds.matchedTiers.map((t) => t.id)).toEqual(["AddedPhysicalDamage9"]);

    const bowPool = resolveBundledModPool("Warmonger Bow")!;
    const pctPhysOdds = computeCraftOdds({ pool: bowPool, ilvl: 82, target: "140% increased Physical Damage", lever: "exalt" });
    expect(pctPhysOdds.matchedTiers.length).toBeGreaterThan(0);
    expect(pctPhysOdds.matchedTiers.every((t) => t.group === pctPhysOdds.matchedTiers[0]!.group)).toBe(true);

    const asOdds = computeCraftOdds({ pool: bowPool, ilvl: 82, target: "12% increased Attack Speed", lever: "exalt" });
    expect(asOdds.matchedTiers.length).toBeGreaterThan(0);
    expect(asOdds.matchedTiers.every((t) => t.side === "suffix")).toBe(true);

    const amuPool = resolveBundledModPool("Solar Amulet")!;
    const critOdds = computeCraftOdds({ pool: amuPool, ilvl: 82, target: "38% increased Critical Hit Chance", lever: "exalt" });
    expect(critOdds.matchedTiers.map((t) => t.id)).toEqual(["CriticalStrikeChance6"]);

    const spiritOdds = computeCraftOdds({ pool: amuPool, ilvl: 82, target: "+48 to Spirit", lever: "exalt" });
    expect(spiritOdds.matchedTiers.map((t) => t.id)).toEqual(["IncreasedSpirit5"]);

    // Synthetic Breach Ring pool where un-catalysed T1 Life max is 99 and T1 ES max is 49 (40% catalyst -> +114 Life, +68 ES)
    const catalysedBreachRingPool = {
      itemClass: "Rings",
      maxPrefixes: 3,
      maxSuffixes: 3,
      tiers: [
        ...ringPool.tiers.filter((t) => !/^IncreasedLife\d/.test(t.id)),
        {
          id: "life_t2_uncat",
          group: "81",
          name: "Vigorous",
          text: "+# to maximum Life",
          side: "prefix" as const,
          ilvl: 44,
          weight: 1000,
          tier: 2,
          tags: ["life"],
          ranges: [{ text: "+# to maximum Life", min: 65, max: 84 }],
        },
        {
          id: "life_t1_uncat",
          group: "81",
          name: "Virile",
          text: "+# to maximum Life",
          side: "prefix" as const,
          ilvl: 54,
          weight: 1000,
          tier: 1,
          tags: ["life"],
          ranges: [{ text: "+# to maximum Life", min: 85, max: 99 }],
        },
        {
          id: "es_t2_uncat",
          group: "es_ring",
          name: "Glimmering",
          text: "+# to maximum Energy Shield",
          side: "prefix" as const,
          ilvl: 44,
          weight: 1000,
          tier: 2,
          tags: ["defences", "energy_shield"],
          ranges: [{ text: "+# to maximum Energy Shield", min: 30, max: 40 }],
        },
        {
          id: "es_t1_uncat",
          group: "es_ring",
          name: "Resplendent",
          text: "+# to maximum Energy Shield",
          side: "prefix" as const,
          ilvl: 68,
          weight: 1000,
          tier: 1,
          tags: ["defences", "energy_shield"],
          ranges: [{ text: "+# to maximum Energy Shield", min: 41, max: 49 }],
        },
      ],
    };

    const clampedLife = computeCraftOdds({
      pool: catalysedBreachRingPool,
      ilvl: 82,
      target: "+114 to maximum Life",
      lever: "exalt",
    });
    expect(clampedLife.matchedTiers.map((t) => t.id)).toEqual(["life_t1_uncat"]);

    const clampedEs = computeCraftOdds({
      pool: catalysedBreachRingPool,
      ilvl: 82,
      target: "+68 to maximum Energy Shield",
      lever: "exalt",
    });
    expect(clampedEs.matchedTiers.map((t) => t.id)).toEqual(["es_t1_uncat"]);

    // 5-target heuristic plan with concrete rolled targets MUST use real PoE2 omens, never blind "Exalted Orb for ..."
    const plan5 = computeCraftPlan({
      pool: catalysedBreachRingPool,
      ilvl: 82,
      targets: ["+114 to maximum Life", "+68 to maximum Energy Shield", "+44% to Fire Resistance", "T1 Chaos Resistance", "T1 Cold Resistance"],
      sims: 200,
      seed: 42,
    });
    // 5-target plan now uses 4t ssp_mdp + Desecrate hybrid (cheap 1-ex Step-1 union slam on fresh base, then Omens/Catalysts/Desecrate)
    expect(["ssp_mdp", "heuristic"]).toContain(plan5.solver);
    expect(plan5.recommended_strategy).toMatch(/Catalysing Exaltation|Sinistral Exaltation|Dextral Exaltation|Desecrate/i);
    expect(plan5.steps.every((s) => s.hit_prob > 0)).toBe(true);
    expect(plan5.steps.some((s) => /Catalysing Exaltation|Sinistral Exaltation|Dextral Exaltation/i.test(s.action))).toBe(true);
    expect(plan5.expected_cost_exalted).toBeGreaterThan(0);
    expect(plan5.p10_exalted).toBeLessThanOrEqual(plan5.p50_exalted);
    expect(plan5.p50_exalted).toBeLessThanOrEqual(plan5.p80_exalted);
    expect(plan5.p80_exalted).toBeLessThanOrEqual(plan5.p95_exalted);

    // PoE2 1.0.0: None of these high-roll/T1 Ring targets (114 Life, 68 ES, 44% Fire, T1 Chaos, T1 Cold) have a legal Ring Essence -> must refuse Essences
    const plan5EssRefused = computeCraftPlan({
      pool: catalysedBreachRingPool,
      ilvl: 82,
      targets: ["+114 to maximum Life", "+68 to maximum Energy Shield", "+44% to Fire Resistance", "T1 Chaos Resistance", "T1 Cold Resistance"],
      includeEssences: true,
      sims: 200,
      seed: 42,
    });
    expect(plan5EssRefused.mechanics_used).not.toContain("essence_greater");

    // With a valid Ring Essence target on step 1 ("+80 to maximum Life" -> Essence of the Body), heuristic uses exact Essence name & mod text on step 1 and omens on remaining high-tier steps
    const plan5Ess = computeCraftPlan({
      pool: catalysedBreachRingPool,
      ilvl: 82,
      targets: ["+80 to maximum Life", "+68 to maximum Energy Shield", "+44% to Fire Resistance", "T1 Chaos Resistance", "T1 Cold Resistance"],
      includeEssences: true,
      sims: 200,
      seed: 42,
    });
    // With a valid Ring Essence target ("+80 to maximum Life"), either the optimal 4t+Desecrate hybrid beats it (via cheap union-Exalt + Desecrate) or heuristic/budget uses Essence of the Body on step 1
    expect(plan5Ess.expected_cost_exalted).toBeGreaterThan(0);
    if (plan5Ess.solver === "heuristic") {
      expect(plan5Ess.mechanics_used).toContain("essence_greater");
      expect(plan5Ess.steps[0]!.action).toContain("Essence of the Body");
    } else {
      expect(plan5Ess.steps.some((s) => /Catalysing Exaltation|Sinistral Exaltation|Dextral Exaltation|Desecrate/i.test(s.action))).toBe(true);
    }
  }, 30_000);

  it("BUG #21: parses PoB2-format item blocks (no ---- separators, Implicits: N, Quality: 23, Sockets: S S, brace tags)", () => {
    const pobCrossbow = `Rarity: RARE
Carrion Core
Desolate Crossbow
Item Level: 82
Quality: 23
Sockets: S S
Rune: Saqawal's Rune of the Sky
Rune: Farrul's Rune of the Hunt
LevelReq: 77
Implicits: 4
{enchant}{rune}50% increased Attack Damage against Rare or Unique Enemies
{enchant}{rune}Gain 5% of Damage as Extra Damage of all Elements
Grants Skill: Level 18 Galvanic Shards
25% increased Reload Speed
175% increased Physical Damage
Adds 35 to 62 Physical Damage
+5 to Level of all Attack Skills
{desecrated}16% increased Attack Speed
Corrupted
`;
    const parsed = parsePoe2Item(pobCrossbow);
    expect(parsed.rarity).toBe("rare");
    expect(parsed.name).toBe("Carrion Core");
    expect(parsed.baseType).toBe("Desolate Crossbow");
    expect(parsed.ilvl).toBe(82);
    expect(parsed.quality).toBe(23);
    expect(parsed.sockets).toBe(2);
    expect(parsed.corrupted).toBe(true);
    expect(parsed.implicits).toEqual([
      "50% increased Attack Damage against Rare or Unique Enemies",
      "Gain 5% of Damage as Extra Damage of all Elements",
      "Grants Skill: Level 18 Galvanic Shards",
      "25% increased Reload Speed",
    ]);
    expect(parsed.explicits).toEqual([
      "175% increased Physical Damage",
      "Adds 35 to 62 Physical Damage",
      "+5 to Level of all Attack Skills",
    ]);
    expect(parsed.desecrated).toEqual(["16% increased Attack Speed"]);

    const pobFracturedAndTags = `Rarity: RARE
Tempest Edge
Gemini Bow
Item Level: 82
Quality: 20
Sockets: S S
Implicits: 1
{tags:attack}Bow Attacks fire an additional Arrow
{fractured}{range:0.5}175% increased Physical Damage
{crafted}Adds 30 to 55 Physical Damage
{desecrated}16% increased Attack Speed
`;
    const parsedFrac = parsePoe2Item(pobFracturedAndTags);
    expect(parsedFrac.fractured).toBe(true);
    expect(parsedFrac.fracturedMods).toEqual(["175% increased Physical Damage"]);
    expect(parsedFrac.implicits).toEqual(["Bow Attacks fire an additional Arrow"]);
    expect(parsedFrac.explicits).toEqual(["175% increased Physical Damage", "Adds 30 to 55 Physical Damage"]);
    expect(parsedFrac.desecrated).toEqual(["16% increased Attack Speed"]);
  });

  it("BUG #23a/23b/23c: protects kept/chase desecrated +50 Spirit on Damnation Pendant, preserves T1 in catalyst tip, and returns classified_mods", () => {
    const amuPool = resolveBundledModPool("Solar Amulet")!;
    const damnationPendant = `Item Class: Amulets
Rarity: Rare
Damnation Pendant
Solar Amulet
--------
Requires: Level 78, 120 Int
--------
Item Level: 82
--------
Allocates Stormcharged (enchant)
--------
+15 to Spirit (implicit)
--------
38% increased Critical Hit Chance (fractured)
57% increased Evasion Rating
+3 to Level of all Projectile Skills
+45% to Cold Resistance
34% increased Global Defences
+50 to Spirit (desecrated)
`;
    const res = adviseMidCraft({
      item_text: damnationPendant,
      pool: amuPool,
      targets: ["+3 to Level of all Projectile Skills", "maximum Energy Shield"],
      keep: ["+3 to Level of all Projectile Skills", "+50 to Spirit", "+45% to Cold Resistance"],
    });

    expect(res.open_prefixes).toBe(0);
    expect(res.open_suffixes).toBe(0);
    // Must NEVER mark +50 to Spirit as junk or recommend Omen of Light / Omen of Whittling
    expect(res.recommended_action).not.toMatch(/Omen of Light|Whittling/i);
    expect(res.alternatives.some((a) => /Omen of Light|Whittling/i.test(a.action))).toBe(false);
    expect(res.whittling_target).toEqual({
      line: "+50 to Spirit",
      ilvl: 54,
      side: "prefix",
      is_keeper: true,
      has_unknown_ilvl_non_fractured: true,
    });
    // Must warn that junk Evasion (ilvl 77) >= +50 Spirit (ilvl 54)
    expect(res.strategic_notes?.some((n) => /57% increased Evasion Rating.*ilvl 77/i.test(n))).toBe(true);
    // Must evaluate Sinistral Annulment with honest 1-in-3 (33%) prefix keeper risk
    const sinAnnul = res.alternatives.find((a) => /Sinistral Annulment/i.test(a.action));
    expect(sinAnnul).toBeDefined();
    expect(sinAnnul!.risk).toMatch(/1-in-3.*33%|33%.*prefix/i);
    expect(res.recommended_action).toMatch(/Sinistral Annulment/i);

    // Classified mods check (23c): +50 Spirit is prefix tier 1 keeper desecrated
    const spiritEntry = res.classified_mods.find((m) => m.line === "+50 to Spirit");
    expect(spiritEntry).toEqual({
      line: "+50 to Spirit",
      side: "prefix",
      tier: 1,
      ilvl: 54,
      is_keeper: true,
      fractured: false,
      desecrated: true,
    });
    const projEntry = res.classified_mods.find((m) => m.line === "+3 to Level of all Projectile Skills");
    expect(projEntry?.side).toBe("suffix");
    expect(projEntry?.is_keeper).toBe(true);

    // Even WITHOUT explicit keep, chase auto-protection protects +50 to Spirit (desecrated)
    const autoRes = adviseMidCraft({
      item_text: damnationPendant,
      pool: amuPool,
      targets: ["maximum Energy Shield"],
    });
    expect(autoRes.whittling_target?.is_keeper).toBe(true);
    expect(autoRes.recommended_action).not.toMatch(/Omen of Light|Whittling/i);

    // 23b + 23c on AMULET_START_RAW: T1 preserved in Jewelry Catalyst Tip + classified_mods shows +48 Spirit is prefix
    const goldAmuletPool = resolveBundledModPool("Gold Amulet")!;
    const xophRes = adviseMidCraft({
      item_text: AMULET_START_RAW,
      pool: goldAmuletPool,
      targets: ["T1 all elemental resistances", "T1 maximum Life"],
      catalyst: "xoph",
      quality: 20,
    });
    const catTip = xophRes.strategic_notes?.find((n) => /Jewelry Catalyst Tip/i.test(n));
    expect(catTip).toBeDefined();
    expect(catTip).toContain('"T1 all elemental resistances"');
    expect(catTip).toContain("2.42%");
    expect(catTip).toContain("7.89%");
    expect(catTip).not.toContain("7.27%");
    expect(catTip).not.toContain("23.72%");
    expect(xophRes.classified_mods).toEqual([
      {
        line: "+48 to Spirit",
        side: "prefix",
        tier: 1,
        ilvl: 54,
        is_keeper: true,
        fractured: true,
        desecrated: false,
      },
      {
        line: "+3 to Level of all Projectile Skills",
        side: "suffix",
        tier: 1,
        ilvl: 75,
        is_keeper: true,
        fractured: false,
        desecrated: false,
      },
    ]);

    const allCopy = [
      res.recommended_action,
      res.collateral_risk,
      ...(res.strategic_notes ?? []),
      ...res.alternatives.map((a) => `${a.action} ${a.risk}`),
    ].join("\n");
    expect(checkPoe2Copy(allCopy).ok).toBe(true);
  });
});

describe("PoE2 1.0.0 Conquerors of Wraeclast crafting, parser & pool updates", () => {
  it("parses and enforces the PoE2 1.0.0 50% hard quality cap (Essence of the Breach +20% max quality)", () => {
    const raw50 = `Item Class: Rings
Rarity: Rare
Breach Coil
Breach Ring
--------
Quality (Fire Modifiers): +50% (augmented)
--------
Item Level: 82
--------
+20% to Maximum Quality (fractured)
+110 to maximum Life
`;
    const parsed = parsePoe2Item(raw50);
    expect(parsed.quality).toBe(50);
    expect(parsed.catalystType).toBe("Fire Modifiers");
    expect(parsed.fracturedMods).toEqual(["+20% to Maximum Quality"]);

    const ringPool = resolveBundledModPool("Breach Ring")!;
    const odds50 = computeCraftOdds({
      pool: ringPool,
      ilvl: 82,
      target: "T1 Fire Resistance",
      lever: "Perfect Exalted Orb",
      omens: ["Omen of Dextral Exaltation", "Omen of Catalysing Exaltation"],
      catalyst: "xoph",
      quality: 50,
    });
    expect(odds50.catalystQuality).toBe(50);
    expect(odds50.catalystMultiplier).toBe(11);
    expect(odds50.warnings?.some((w) => /50% hard cap/i.test(w) && /Essence of the Breach/i.test(w))).toBe(true);

    const oddsOverCap = computeCraftOdds({
      pool: ringPool,
      ilvl: 82,
      target: "T1 Fire Resistance",
      lever: "Perfect Exalted Orb",
      omens: ["Omen of Dextral Exaltation", "Omen of Catalysing Exaltation"],
      catalyst: "xoph",
      quality: 60,
    });
    expect(oddsOverCap.catalystQuality).toBe(50);
    expect(oddsOverCap.warnings?.some((w) => /clamped to the 50% hard cap/i.test(w))).toBe(true);

    const mid50 = adviseMidCraft({
      item_text: raw50,
      pool: ringPool,
      targets: ["T1 Fire Resistance"],
    });
    expect(mid50.strategic_notes?.some((n) => /50% hard cap/i.test(n))).toBe(true);
    expect(checkPoe2Copy([...(odds50.warnings ?? []), ...(oddsOverCap.warnings ?? []), ...(mid50.strategic_notes ?? [])].join("\n")).ok).toBe(true);
  });

  it("supports Shield 3-way split (Tower Shields, Crest Shields, Targes), Bladed Spear, Duelist Swords, Shadow Daggers, and provisional Traps", () => {
    const tower = resolveBundledModPool("Tower Shields")!;
    const crest = resolveBundledModPool("Crest Shields")!;
    const targe = resolveBundledModPool("Targes")!;
    const stratifiedTarge = resolveBundledModPool("Stratified Targe")!;
    expect(tower.itemClass).toBe("Tower Shields");
    expect(crest.itemClass).toBe("Crest Shields");
    expect(targe.itemClass).toBe("Targes");
    expect(stratifiedTarge.itemClass).toBe("Targes");

    const bladedSpear = resolveBundledModPool("Bladed Spear")!;
    expect(bladedSpear.itemClass).toBe("Spears");
    expect(resolveBundledModPool("One Hand Swords")?.itemClass).toBe("One Hand Swords");
    expect(resolveBundledModPool("Two Hand Swords")?.itemClass).toBe("Two Hand Swords");
    expect(resolveBundledModPool("Daggers")?.itemClass).toBe("Daggers");
    expect(resolveBundledModPool("Kopis")?.itemClass).toBe("One Hand Swords");
    expect(resolveBundledModPool("Flamberge")?.itemClass).toBe("Two Hand Swords");
    expect(resolveBundledModPool("Hexed Blade")?.itemClass).toBe("Daggers");
    expect(resolveBundledModPool("Scholar's Raiment")?.itemClass).toBe("Body Armours (INT)");
    expect(resolveBundledModPool("Warbow")?.itemClass).toBe("Bows");
    expect(resolveBundledModPool("Basket Trap")?.itemClass).toBe("Traps");

    const trapsPool = resolveBundledModPool("Traps")!;
    expect(trapsPool.itemClass).toBe("Traps");
    expect(trapsPool.tiers.some((x) => /^GlobalTrapSkillGemLevelWeapon/.test(x.id))).toBe(true);

    const targeRaw = `Item Class: Targes
Rarity: Rare
Oak Guard
Stratified Targe
--------
Block chance: 28%
--------
Item Level: 82
--------
Grants Skill: Parry (implicit)
--------
+95 to maximum Life
`;
    const parsedTarge = parsePoe2Item(targeRaw);
    expect(parsedTarge.itemClass).toBe("Targes");
    expect(parsedTarge.baseType).toBe("Stratified Targe");
    expect(parsedTarge.implicits).toEqual(["Grants Skill: Parry"]);

    const targeAdvice = adviseMidCraft({ item_text: targeRaw, pool: targe, targets: ["T1 Fire Resistance"] });
    expect(targeAdvice.strategic_notes?.some((n) => /Tower Shields, Crest Shields, and Targes/i.test(n) && /Parry/i.test(n))).toBe(true);

    const spearRaw = `Item Class: Spears
Rarity: Rare
Storm Pike
Bladed Spear
--------
Item Level: 82
--------
145% increased Physical Damage
`;
    const parsedSpear = parsePoe2Item(spearRaw);
    expect(parsedSpear.baseType).toBe("Bladed Spear");
    const spearAdvice = adviseMidCraft({ item_text: spearRaw, pool: bladedSpear, targets: ["T1 Attack Speed"] });
    expect(spearAdvice.strategic_notes?.some((n) => /Sword Spear was renamed to Bladed Spear/i.test(n))).toBe(true);

    const trapOdds = computeCraftOdds({ pool: trapsPool, ilvl: 82, target: "T1 Critical Hit Chance", lever: "exalt" });
    expect(trapOdds.hitProbability).toBeGreaterThan(0);

    const swordRaw = `Item Class: One Hand Swords
Rarity: Rare
Duelist Fang
Broadsword
--------
Item Level: 82
--------
62% increased Critical Hit Chance
`;
    const swordPool = resolveBundledModPool("One Hand Swords")!;
    const swordAdvice = adviseMidCraft({
      item_text: swordRaw,
      pool: swordPool,
      targets: ["T1 % phys"],
    });
    expect(swordAdvice.classified_mods[0]).toMatchObject({ side: "suffix", tier: 1 });

    const allCopy = [
      ...(targeAdvice.strategic_notes ?? []),
      ...(spearAdvice.strategic_notes ?? []),
      ...(trapOdds.warnings ?? []),
      ...(swordAdvice.strategic_notes ?? []),
    ].join("\n");
    expect(checkPoe2Copy(allCopy).ok).toBe(true);
  });

  it("warns on Spell Gem level Prefix flip + 1.0.0 caps on Wands, Staves, and Foci", () => {
    const wandPool = resolveBundledModPool("Wands")!;
    const staffPool = resolveBundledModPool("Staves")!;
    const focusPool = resolveBundledModPool("Foci")!;

    const wandOdds = computeCraftOdds({
      pool: wandPool,
      ilvl: 82,
      target: "+3 spell skills",
      lever: "Perfect Exalted Orb",
      omen: "Omen of Dextral Exaltation",
    });
    expect(wandOdds.warnings?.some((w) => /flipped from Suffix to Prefix/i.test(w) && /Omen of Sinistral Exaltation/i.test(w))).toBe(true);
    expect(wandOdds.warnings?.some((w) => /Staff: \+4 all \/ \+5 specific; Wand: \+3 all \/ \+4 specific; Focus: \+1 all/i.test(w))).toBe(true);

    const staffDmgOdds = computeCraftOdds({
      pool: staffPool,
      ilvl: 82,
      target: "T1 Spell Damage",
      lever: "exalt",
    });
    expect(staffDmgOdds.warnings?.some((w) => /changed from increased to more damage/i.test(w))).toBe(true);

    const focusRaw = `Item Class: Foci
Rarity: Rare
Arcane Ward
Crystal Focus
--------
Item Level: 82
--------
+1 to Level of all Spell Skills
`;
    const focusAdvice = adviseMidCraft({
      item_text: focusRaw,
      pool: focusPool,
      targets: ["+1 spell skills", "T1 Cast Speed"],
    });
    expect(focusAdvice.strategic_notes?.some((n) => /flipped from Suffix to Prefix/i.test(n) && /Focus: \+1 all/i.test(n))).toBe(true);

    const allCopy = [
      ...(wandOdds.warnings ?? []),
      ...(staffDmgOdds.warnings ?? []),
      ...(focusAdvice.strategic_notes ?? []),
    ].join("\n");
    expect(checkPoe2Copy(allCopy).ok).toBe(true);
  });

  it("warns on 1.0.0 Jewel mod removals (Crit Chance, Bleeding on Hit, Poison chance, Blind, Daze, Incision)", () => {
    const emerald = resolveBundledModPool("Emerald")!;
    const ruby = resolveBundledModPool("Ruby")!;
    const sapphire = resolveBundledModPool("Sapphire")!;

    const critJewel = computeCraftOdds({ pool: sapphire, ilvl: 82, target: "Critical Hit Chance", lever: "exalt" });
    const bleedJewel = computeCraftOdds({ pool: ruby, ilvl: 82, target: "Bleeding on Hit", lever: "exalt" });
    const poisonJewel = computeCraftOdds({ pool: emerald, ilvl: 82, target: "Poison chance", lever: "exalt" });
    const blindJewel = computeCraftOdds({ pool: emerald, ilvl: 82, target: "Blind", lever: "exalt" });
    const dazeJewel = computeCraftOdds({ pool: emerald, ilvl: 82, target: "Daze", lever: "exalt" });
    const incisionJewel = computeCraftOdds({ pool: ruby, ilvl: 82, target: "Incision", lever: "exalt" });

    for (const [res, pattern] of [
      [critJewel, /Critical Hit Chance/i],
      [bleedJewel, /Bleeding on Hit/i],
      [poisonJewel, /Poison chance/i],
      [blindJewel, /Blind on Hit/i],
      [dazeJewel, /Daze on Hit/i],
      [incisionJewel, /Incision on Hit/i],
    ] as const) {
      expect(res.warnings?.some((w) => /Jewel Pool Removal/i.test(w) && /can no longer roll on Jewels/i.test(w) && pattern.test(w))).toBe(true);
    }

    const jewelRaw = `Item Class: Jewel
Rarity: Rare
Wicked Shard
Emerald
--------
Item Level: 82
--------
12% increased Bow Damage
`;
    const jewelAdvice = adviseMidCraft({
      item_text: jewelRaw,
      pool: emerald,
      targets: ["Critical Hit Chance", "Poison chance"],
    });
    expect(jewelAdvice.strategic_notes?.some((n) => /Jewel Pool Removal/i.test(n))).toBe(true);

    const allCopy = [
      ...(critJewel.warnings ?? []),
      ...(bleedJewel.warnings ?? []),
      ...(poisonJewel.warnings ?? []),
      ...(blindJewel.warnings ?? []),
      ...(dazeJewel.warnings ?? []),
      ...(incisionJewel.warnings ?? []),
      ...(jewelAdvice.strategic_notes ?? []),
    ].join("\n");
    expect(checkPoe2Copy(allCopy).ok).toBe(true);
  });

  it("warns on Gloves Critical Damage Bonus removal, matches Martial Weapon local Crit Chance, and notes Alloys & removed Ritual Omens", () => {
    const glovesPool = resolveBundledModPool("Gloves (STR)")!;
    const glovesCritBonus = computeCraftOdds({
      pool: glovesPool,
      ilvl: 82,
      target: "T1 Critical Damage Bonus",
      lever: "exalt",
    });
    expect(glovesCritBonus.warnings?.some((w) => /Critical Damage Bonus can no longer roll on Gloves/i.test(w) && /Critical Hit Chance now rolls on Gloves/i.test(w))).toBe(true);

    const glovesRaw = `Item Class: Gloves
Rarity: Rare
Iron Grips
Titan Mitts
--------
Item Level: 82
--------
+95 to maximum Life
`;
    const glovesAdvice = adviseMidCraft({
      item_text: glovesRaw,
      pool: glovesPool,
      targets: ["Critical Damage Bonus"],
    });
    expect(glovesAdvice.strategic_notes?.some((n) => /Critical Damage Bonus can no longer roll on Gloves/i.test(n))).toBe(true);

    const daggerPool = resolveBundledModPool("Daggers")!;
    const localCritTemplate = computeCraftOdds({
      pool: daggerPool,
      ilvl: 82,
      target: "#% increased Critical Hit Chance",
      lever: "exalt",
    });
    expect(localCritTemplate.matchedTiers.length).toBeGreaterThan(0);
    expect(localCritTemplate.matchedTiers.every((t) => /^LocalIncreasedCriticalStrikeChance/i.test(t.id))).toBe(true);
    expect(localCritTemplate.warnings?.some((w) => /57–66% at Tier 1/i.test(w))).toBe(true);

    const localCritT1 = computeCraftOdds({
      pool: daggerPool,
      ilvl: 82,
      target: "62% increased Critical Hit Chance",
      lever: "exalt",
    });
    expect(localCritT1.matchedTiers.map((t) => t.id)).toEqual(["LocalIncreasedCriticalStrikeChance6"]);

    const alloyOmenOdds = computeCraftOdds({
      pool: daggerPool,
      ilvl: 82,
      target: "T1 % phys",
      lever: "exalt",
      omen: "Omen of Sinistral Crystallisation",
    });
    expect(alloyOmenOdds.warnings?.some((w) => /apply to Alloys/i.test(w))).toBe(true);

    const removedOmenOdds = computeCraftOdds({
      pool: daggerPool,
      ilvl: 82,
      target: "T1 % phys",
      lever: "exalt",
      omen: "Omen of Chaotic Rarity",
    });
    expect(removedOmenOdds.warnings?.some((w) => /no longer obtainable in PoE2 1\.0\.0/i.test(w))).toBe(true);

    const allCopy = [
      ...(glovesCritBonus.warnings ?? []),
      ...(glovesAdvice.strategic_notes ?? []),
      ...(localCritTemplate.warnings ?? []),
      ...(alloyOmenOdds.warnings ?? []),
      ...(removedOmenOdds.warnings ?? []),
    ].join("\n");
    expect(checkPoe2Copy(allCopy).ok).toBe(true);
  });

  it("models Conquerors 1.0 Varric's Reforging Bench 1-time Reforge in ssp.ts with provisional price notes", () => {
    const ringPool = resolveBundledModPool("Rings")!;
    const ssp = solveCraftSspMdp({
      pool: ringPool,
      ilvl: 82,
      targets: ["T1 maximum Life", "T1 Fire Resistance", "T1 flat phys"],
      includeForgemarks: true,
      prices: { baseEx: 500, alchemyEx: 1, forgemarkEx: 40, bloodvialEx: 20, whittlingEx: 400 },
    })!;

    expect(ssp.provisionalNotes.some((n) => /Varric's Reforging Bench/i.test(n))).toBe(true);
    expect(ssp.provisionalNotes.some((n) => /provisional/i.test(n))).toBe(true);
    const fmAction = Object.values(ssp.policy).find((e) => e.actionId === "forgemark_reforge");
    expect(fmAction?.action).toMatch(/Varric's Reforging Bench/i);

    const allCopy = [
      ...ssp.provisionalNotes,
      fmAction?.action ?? "",
    ].join("\n");
    expect(checkPoe2Copy(allCopy).ok).toBe(true);
  });
});

describe("Sweep 3 PoE2 1.0.0 crafting, overlay, parser & rune regression fixes", () => {
  it("flips Spell Gem Levels to prefix with 1.0.0 caps on Wands/Staves/Foci, keeps 3P/1S Wand from slamming suffixes, and steps aside for 1.0 datamine", () => {
    const wandPool = resolveBundledModPool("Wands")!;
    const staffPool = resolveBundledModPool("Staves")!;
    const focusPool = resolveBundledModPool("Foci")!;

    const wandSpellTiers = wandPool.tiers.filter((t) => /^GlobalSpellGemsLevel/i.test(t.id));
    expect(wandSpellTiers.every((t) => t.side === "prefix")).toBe(true);
    expect(Math.max(...wandSpellTiers.map((t) => t.ranges?.[0]?.max ?? 0))).toBe(3);
    expect(wandSpellTiers.map((t) => t.tier).sort((a, b) => a - b)).toEqual([1, 2, 3]);

    const wandFireSpellTiers = wandPool.tiers.filter((t) => /^GlobalFireSpellGemsLevel/i.test(t.id));
    expect(wandFireSpellTiers.every((t) => t.side === "prefix")).toBe(true);
    expect(Math.max(...wandFireSpellTiers.map((t) => t.ranges?.[0]?.max ?? 0))).toBe(4);

    const staffSpellTiers = staffPool.tiers.filter((t) => /^GlobalSpellGemsLevel/i.test(t.id));
    expect(staffSpellTiers.every((t) => t.side === "prefix")).toBe(true);
    expect(Math.max(...staffSpellTiers.map((t) => t.ranges?.[0]?.max ?? 0))).toBe(4);

    const staffColdSpellTiers = staffPool.tiers.filter((t) => /^GlobalColdSpellGemsLevel/i.test(t.id));
    expect(staffColdSpellTiers.every((t) => t.side === "prefix")).toBe(true);
    expect(Math.max(...staffColdSpellTiers.map((t) => t.ranges?.[0]?.max ?? 0))).toBe(5);

    const focusSpellTiers = focusPool.tiers.filter((t) => /^GlobalSpellGemsLevel/i.test(t.id));
    expect(focusSpellTiers.every((t) => t.side === "prefix")).toBe(true);
    expect(Math.max(...focusSpellTiers.map((t) => t.ranges?.[0]?.max ?? 0))).toBe(1);
    expect(focusSpellTiers[0]!.tier).toBe(1);

    // Full-prefix Wand (3P / 1S) targeting "+3 spell skills" must report open_prefixes: 0 and NOT recommend slamming suffixes!
    const fullPrefixWand = `Item Class: Wands
Rarity: Rare
Blight Spire
Siphoning Wand
--------
Item Level: 82
--------
50% more Spell Damage
Gain 20% of Damage as Extra Fire Damage
+80 to maximum Mana
28% increased Cast Speed
`;
    const advice = adviseMidCraft({
      item_text: fullPrefixWand,
      pool: wandPool,
      targets: ["+3 spell skills"],
    });
    expect(advice.open_prefixes).toBe(0);
    expect(advice.open_suffixes).toBe(2);
    expect(advice.recommended_action).not.toMatch(/Exalted Orb slam/i);
    expect(advice.recommended_action).toMatch(/Sinistral Annulment|Annulment|Forgemark|fresh base/i);
    expect(advice.strategic_notes?.some((n) => /0 open prefix/i.test(n))).toBe(true);

    // Old "Shields (...)" keys still resolve against a 1.0 pack
    const tmpDir = mkdtempSync(join(tmpdir(), "exile-mcp-1-0-pack-"));
    try {
      const packPath = join(tmpDir, "mod-pools-1.0.json");
      const v1Pack = {
        patch: "1.0",
        sourceVersion: "1.0.0.1",
        classes: {
          Wands: {
            itemClass: "Wands",
            maxPrefixes: 3,
            maxSuffixes: 3,
            tiers: [
              {
                id: "GlobalSpellGemsLevelWeapon5",
                group: "724",
                name: "Test",
                text: "+# to Level of all Spell Skills",
                side: "suffix" as const,
                ilvl: 78,
                weight: 100,
                tier: 1,
                ranges: [{ text: "+# to Level of all Spell Skills", min: 5, max: 5 }],
              },
            ],
          },
          "Tower Shields": { itemClass: "Tower Shields", maxPrefixes: 3, maxSuffixes: 3, tiers: [] },
          "Crest Shields": { itemClass: "Crest Shields", maxPrefixes: 3, maxSuffixes: 3, tiers: [] },
          Targes: { itemClass: "Targes", maxPrefixes: 3, maxSuffixes: 3, tiers: [] },
        },
        baseClassByName: {},
      };
      writeFileSync(packPath, JSON.stringify(v1Pack), "utf8");
      clearModPoolCache();
      expect(resolveBundledModPool("Shields (STR)", packPath)?.itemClass).toBe("Tower Shields");
      expect(resolveBundledModPool("Shields (STR/INT)", packPath)?.itemClass).toBe("Crest Shields");
      expect(resolveBundledModPool("Shields (STR/DEX)", packPath)?.itemClass).toBe("Targes");
    } finally {
      clearModPoolCache();
      rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it("keeps 1.0 flat Fire/Cold/Lightning to Attacks on Quivers (Blasting/Polar/Discharging) and returns 0 hitProbability + 1.0.0 warnings on removed Jewel, Gloves, and Wand Desecrated mods, plus Alloy/Flux levers", () => {
    // Regression: poe2db lists 1.0 quiver flat elemental tiers (top: Blasting, Polar, Discharging at ilvl 65);
    // they must not be filtered out or flagged as removed.
    const quiverPool = resolveBundledModPool("Quivers")!;
    const quiverTierNames = quiverPool.tiers.map((t) => t.name);
    expect(quiverTierNames).toEqual(expect.arrayContaining(["Blasting", "Polar", "Discharging"]));
    expect(quiverTierNames).not.toEqual(expect.arrayContaining(["Cremating", "Entombing", "Electrocuting"]));
    const quiverFire = computeCraftOdds({ pool: quiverPool, ilvl: 82, target: "flat fire", lever: "exalt" });
    expect(quiverFire.hitProbability).toBeGreaterThan(0);
    expect((quiverFire.warnings ?? []).some((w) => /Quiver Pool Removal/i.test(w))).toBe(false);

    const emerald = resolveBundledModPool("Emerald")!;
    const sapphire = resolveBundledModPool("Sapphire")!;
    const ruby = resolveBundledModPool("Ruby")!;
    const jewelCrit = computeCraftOdds({ pool: sapphire, ilvl: 82, target: "Critical Hit Chance", lever: "exalt" });
    const jewelBowAs = computeCraftOdds({ pool: emerald, ilvl: 82, target: "Attack Speed with Bows", lever: "exalt" });
    const jewelSpellCritDmg = computeCraftOdds({ pool: sapphire, ilvl: 82, target: "Critical Spell Damage Bonus", lever: "exalt" });
    const jewelBleed = computeCraftOdds({ pool: ruby, ilvl: 82, target: "Bleeding on Hit", lever: "exalt" });
    const jewelPoison = computeCraftOdds({ pool: emerald, ilvl: 82, target: "Poison chance", lever: "exalt" });
    expect(jewelCrit.hitProbability).toBe(0);
    expect(jewelBowAs.hitProbability).toBe(0);
    expect(jewelSpellCritDmg.hitProbability).toBe(0);
    expect(jewelBleed.hitProbability).toBe(0);
    expect(jewelPoison.hitProbability).toBe(0);
    expect(jewelBowAs.warnings?.some((w) => /Jewel Pool Removal/i.test(w) && /weapon-specific Attack Speed/i.test(w))).toBe(true);
    expect(jewelSpellCritDmg.warnings?.some((w) => /Jewel Pool Removal/i.test(w) && /Critical Damage Bonus/i.test(w))).toBe(true);

    // Generic Attack Speed & generic Critical Damage Bonus remain legal on Jewels
    expect(computeCraftOdds({ pool: emerald, ilvl: 82, target: "Attack Speed", lever: "exalt" }).hitProbability).toBeGreaterThan(0);
    expect(computeCraftOdds({ pool: sapphire, ilvl: 82, target: "Critical Damage Bonus", lever: "exalt" }).hitProbability).toBeGreaterThan(0);

    const glovesPool = resolveBundledModPool("Gloves (INT)")!;
    const glovesCritDmg = computeCraftOdds({ pool: glovesPool, ilvl: 82, target: "Critical Damage Bonus", lever: "exalt" });
    expect(glovesCritDmg.hitProbability).toBe(0);
    expect(glovesCritDmg.warnings?.some((w) => /Critical Damage Bonus can no longer roll on Gloves/i.test(w))).toBe(true);

    const glovesDaze = computeCraftOdds({ pool: glovesPool, ilvl: 82, target: "Daze on Hit", lever: "desecrate" });
    const glovesIncision = computeCraftOdds({ pool: glovesPool, ilvl: 82, target: "Incision", lever: "desecrate" });
    expect(glovesDaze.hitProbability).toBe(0);
    expect(glovesIncision.hitProbability).toBe(0);
    expect(glovesDaze.warnings?.some((w) => /Gloves Desecrated Removal/i.test(w))).toBe(true);

    const wandPool = resolveBundledModPool("Wands")!;
    const wandBleed = computeCraftOdds({ pool: wandPool, ilvl: 82, target: "Magnitude of Bleeding", lever: "desecrate" });
    expect(wandBleed.hitProbability).toBe(0);
    expect(wandBleed.warnings?.some((w) => /74–89% increased Damage Over Time/i.test(w))).toBe(true);

    // Alloy / Flux levers + Trarthan Cannon martial weapon warnings
    const bowPool = resolveBundledModPool("Warmonger Bow")!;
    const celestialOdds = computeCraftOdds({
      pool: bowPool,
      ilvl: 82,
      target: "T1 % phys",
      lever: "celestial_alloy",
    });
    expect(celestialOdds.warnings?.some((w) => /Celestial Alloy/i.test(w) && /5–8% increased Critical Hit Chance/i.test(w))).toBe(true);

    const beltPool = resolveBundledModPool("Belts")!;
    const swiftOdds = computeCraftOdds({
      pool: beltPool,
      ilvl: 82,
      target: "T1 maximum Life",
      lever: "swift_alloy",
    });
    expect(swiftOdds.warnings?.some((w) => /Swift Alloy/i.test(w))).toBe(true);

    const fluxOdds = computeCraftOdds({
      pool: bowPool,
      ilvl: 82,
      target: "T1 % phys",
      lever: "chilling_flux",
    });
    expect(fluxOdds.warnings?.some((w) => /single random modifier/i.test(w))).toBe(true);

    const cannonPool = resolveBundledModPool("Trarthan Cannon")!;
    const cannonOdds = computeCraftOdds({
      pool: cannonPool,
      ilvl: 82,
      target: "Critical Hit Chance",
      lever: "exalt",
    });
    expect(cannonOdds.warnings?.some((w) => /Weapon Local Crit Chance/i.test(w))).toBe(true);

    const allCopy = [
      ...(quiverFire.warnings ?? []),
      ...(jewelCrit.warnings ?? []),
      ...(jewelBowAs.warnings ?? []),
      ...(jewelSpellCritDmg.warnings ?? []),
      ...(glovesCritDmg.warnings ?? []),
      ...(glovesDaze.warnings ?? []),
      ...(wandBleed.warnings ?? []),
      ...(celestialOdds.warnings ?? []),
      ...(swiftOdds.warnings ?? []),
      ...(fluxOdds.warnings ?? []),
      ...(cannonOdds.warnings ?? []),
    ].join("\n");
    expect(checkPoe2Copy(allCopy).ok).toBe(true);
  });

  it("parses and computes non-zero odds for Caster 'more' damage prefixes, fixes Bow Crit tiering, and applies 1.0.0 T1 tier overrides", () => {
    const wandPool = resolveBundledModPool("Wands")!;
    const moreSpellParsed = matchModLineToTier("35% more Spell Damage", wandPool.tiers);
    expect(moreSpellParsed).toBeDefined();
    expect(moreSpellParsed!.side).toBe("prefix");
    expect(moreSpellParsed!.id).toMatch(/^MoreSpellDamage(?:AndMana)?OnWeapon/);

    const moreSpellOdds = computeCraftOdds({
      pool: wandPool,
      ilvl: 82,
      target: "35% more Spell Damage",
      lever: "exalt",
    });
    expect(moreSpellOdds.hitProbability).toBeGreaterThan(0);
    expect(moreSpellOdds.matchedTiers.length).toBeGreaterThan(0);
    expect(moreSpellOdds.matchedTiers.every((t) => t.side === "prefix" && /^MoreSpellDamage(?:AndMana)?OnWeapon/.test(t.id))).toBe(true);

    const moreFireOdds = computeCraftOdds({
      pool: wandPool,
      ilvl: 82,
      target: "more Fire Damage",
      lever: "exalt",
    });
    // Element-specific damage prefixes no longer roll on 1.0 Wands.
    expect(moreFireOdds.hitProbability).toBe(0);

    // Martial Weapon Local Crit realistic 1.0.0 breakpoints (NOT everything < 57% mapped to T2!)
    const bowPool = resolveBundledModPool("Warmonger Bow")!;
    expect(matchModLineToTier("15% increased Critical Hit Chance", bowPool.tiers)?.tier).not.toBe(2);
    expect(matchModLineToTier("15% increased Critical Hit Chance", bowPool.tiers)?.tier).toBe(6);
    expect(matchModLineToTier("30% increased Critical Hit Chance", bowPool.tiers)?.tier).toBe(4);
    expect(matchModLineToTier("40% increased Critical Hit Chance", bowPool.tiers)?.tier).toBe(3);
    expect(matchModLineToTier("50% increased Critical Hit Chance", bowPool.tiers)?.tier).toBe(2);
    expect(matchModLineToTier("60% increased Critical Hit Chance", bowPool.tiers)?.tier).toBe(1);

    // 1.0.0 T1 tier-range overrides in matchModLineToTier
    expect(matchModLineToTier("28% increased Cast Speed", wandPool.tiers)?.tier).toBe(1);
    expect(matchModLineToTier("28% increased Cast Speed", resolveBundledModPool("Foci")!.tiers)?.tier).toBe(1);
    expect(matchModLineToTier("43% increased Cast Speed", resolveBundledModPool("Staves")!.tiers)?.tier).toBe(1);
    expect(matchModLineToTier("21% increased Cast Speed", resolveBundledModPool("Amulets")!.tiers)?.tier).toBe(1);
    expect(matchModLineToTier("21% increased Cast Speed", resolveBundledModPool("Rings")!.tiers)?.tier).toBe(1);

    const quiverPool = resolveBundledModPool("Quivers")!;
    expect(matchModLineToTier("36% increased Projectile Speed", quiverPool.tiers)?.tier).toBe(1);
    expect(matchModLineToTier("41% increased Damage with Bow Skills", quiverPool.tiers)?.tier).toBe(1);

    expect(matchModLineToTier("+235 to maximum Life", resolveBundledModPool("Body Armours (STR)")!.tiers)?.tier).toBe(1);
    expect(matchModLineToTier("36% increased Fire Damage", resolveBundledModPool("Rings")!.tiers)?.tier).toBe(1);
    expect(matchModLineToTier("40% increased Spell Damage", resolveBundledModPool("Amulets")!.tiers)?.tier).toBe(1);
  });

  it("includes Body Rune martial subslot, Legacy of Kingsguard Rune removal, new 1.0.0 Runes/Idols, and accurate attribute/all-res labels", () => {
    expect(POE2_REMOVED_RUNES).toContain("Legacy of Kingsguard Rune");
    expect(POE2_REMOVED_RUNES).toContain("Rune of the Ancients");
    expect(POE2_REMOVED_RUNES).toContain("Vision Rune");

    const bodyMartial = POE2_RUNES_AND_CORES.find(
      (r) => r.name === "Body Rune" && r.slot === "weapon" && r.weaponSubslot === "martial",
    );
    expect(bodyMartial?.physLifeLeechTiers).toEqual([5, 6, 7, 8]);

    const bodyWandStaff = POE2_RUNES_AND_CORES.find(
      (r) => r.name === "Body Rune" && r.slot === "weapon" && r.weaponSubslot === "wand_staff",
    );
    expect(bodyWandStaff?.esTiers).toEqual([30, 45, 60, 75]);

    const lifesprig = POE2_RUNES_AND_CORES.find((r) => r.name === "Legacy of Lifesprig Rune");
    expect(lifesprig?.socketBound).toBe(true);
    expect(lifesprig?.notes).toMatch(/200 Mana.*Overgrown/i);

    const runefather = POE2_RUNES_AND_CORES.find((r) => r.name === "Legacy of Eyes of the Runefather");
    expect(runefather?.renamedFrom).toBe("Legacy of a Worthy Foe");
    expect(runefather?.socketBound).toBe(true);

    for (const expectedName of [
      "Thrud's Might",
      "Astrid's Creativity",
      "Serle's Triumph",
      "Warding Rune of Equinox",
      "Medved's Tending",
      "Fox Idol",
      "Idol of Thruldana",
      "Idol of Maxarius",
      "Robust Rune",
      "Adept Rune",
      "Resolve Rune",
      "Soul Core of Citaqualotl",
    ]) {
      expect(POE2_RUNES_AND_CORES.some((r) => r.name === expectedName)).toBe(true);
    }

    const gaps = solveResistAndAttrGaps({
      fireRes: 51,
      coldRes: 63,
      lightningRes: 69,
      chaosRes: 68,
      strDeficit: 15,
      dexDeficit: 15,
      intDeficit: 15,
      availableSockets: 8,
    });
    expect(gaps.all_capped).toBe(true);
    expect(gaps.recommended_sockets.some((s) => /Robust Rune/i.test(s.rune))).toBe(true);
    expect(gaps.recommended_sockets.some((s) => /Adept Rune/i.test(s.rune))).toBe(true);
    expect(gaps.recommended_sockets.some((s) => /Resolve Rune/i.test(s.rune))).toBe(true);
    expect(gaps.recommended_sockets.some((s) => /Soul Core of Citaqualotl/i.test(s.rune))).toBe(true);

    expect(checkPoe2Copy(JSON.stringify({ POE2_RUNES_AND_CORES, POE2_REMOVED_RUNES, gaps })).ok).toBe(true);
  });
});

describe("stale user mod pack", () => {
  it("ignores a pre-1.0 pack left by an old update-data and uses the bundled 1.0 pools", () => {
    const home = mkdtempSync(join(tmpdir(), "exile-mcp-home-"));
    const prev = { HOME: process.env.HOME, USERPROFILE: process.env.USERPROFILE };
    try {
      process.env.HOME = process.env.USERPROFILE = home;
      mkdirSync(join(home, ".exile-mcp", "data"), { recursive: true });
      const stale = { patch: "1.0", sourceVersion: "0.5.5.10", classes: {}, baseClassByName: {} };
      writeFileSync(join(home, ".exile-mcp", "data", "mod-pools-1.0.json.gz"), gzipSync(JSON.stringify(stale)));
      clearModPoolCache();
      expect(resolveBundledModPool("Quivers")?.tiers.length).toBeGreaterThan(0);
    } finally {
      for (const [k, v] of Object.entries(prev)) {
        if (v === undefined) delete process.env[k];
        else process.env[k] = v;
      }
      clearModPoolCache();
      rmSync(home, { recursive: true, force: true });
    }
  });
});

describe("report.md crafting regressions (a, b, c)", () => {
  it("(a) poe2_craft_odds on Masterwork Trap (ilvl 82) / Trap Tools -> Traps returns eligible weight tiers", () => {
    const masterwork = resolveBundledModPool("Masterwork Trap");
    const trapTools = resolveBundledModPool("Trap Tools");
    expect(masterwork?.itemClass).toBe("Traps");
    expect(trapTools?.itemClass).toBe("Traps");
    const odds = computeCraftOdds({
      pool: masterwork!,
      ilvl: 82,
      target: "Level of all Trap Skills",
      lever: "exalt",
    });
    expect(odds.matchedTiers.length).toBeGreaterThan(0);
    expect(odds.eligibleTierCount).toBeGreaterThan(0);
    expect(odds.targetWeight).toBeGreaterThan(0);
    expect(odds.totalPoolWeight).toBeGreaterThan(0);
    expect(odds.hitProbability).toBeGreaterThan(0);
  });

  it("(b) poe2_craft_odds for bow local '#% increased Attack Speed' matches LocalIncreasedAttackSpeed tiers", () => {
    const bowPool = resolveBundledModPool("Bows")!;
    const odds = computeCraftOdds({
      pool: bowPool,
      ilvl: 82,
      target: "#% increased Attack Speed",
      lever: "exalt",
    });
    expect(odds.matchedTiers.length).toBeGreaterThan(0);
    expect(odds.matchedTiers.every((t) => /^LocalIncreasedAttackSpeed/.test(t.id))).toBe(true);
    expect(odds.hitProbability).toBeGreaterThan(0);
  });

  it("(c) poe2_craft_plan never emits hit_prob: 0 or ~1e9 attempts on Sinistral/Dextral Annulment cleanup steps", () => {
    const bowPool = resolveBundledModPool("Bows")!;
    const plan = computeCraftPlan({
      pool: bowPool,
      ilvl: 82,
      targets: [
        "increased Physical Damage",
        "adds Cold Damage",
        "increased Attack Speed",
        "Level of all Projectile Skills",
      ],
      includeEssences: true,
      sims: 50,
    });
    expect(plan.steps.length).toBeGreaterThan(0);
    for (const step of plan.steps) {
      expect(step.hit_prob).toBeGreaterThan(0);
      expect(step.notes).not.toMatch(/1000000000/);
    }
  });
});

const WAVE3A_MINI_POOL: ModPoolSpec = {
  itemClass: "Boots (INT)",
  maxPrefixes: 3,
  maxSuffixes: 3,
  tiers: [
    {
      id: "Life1",
      group: "IncreasedLife",
      name: "Healthy",
      text: "+# to maximum Life",
      side: "prefix",
      ilvl: 54,
      weight: 1000,
      tier: 1,
      ranges: [{ text: "+# to maximum Life", min: 80, max: 99 }],
    },
    {
      id: "ES1",
      group: "EnergyShield",
      name: "Resplendent",
      text: "+# to maximum Energy Shield",
      side: "prefix",
      ilvl: 60,
      weight: 3000,
      tier: 1,
      ranges: [{ text: "+# to maximum Energy Shield", min: 50, max: 65 }],
    },
    {
      id: "FireRes1",
      group: "FireResistance",
      name: "of the Magma",
      text: "+#% to Fire Resistance",
      side: "suffix",
      ilvl: 52,
      weight: 2000,
      tier: 1,
      ranges: [{ text: "+#% to Fire Resistance", min: 36, max: 40 }],
    },
    {
      id: "ColdRes1",
      group: "ColdResistance",
      name: "of the Ice",
      text: "+#% to Cold Resistance",
      side: "suffix",
      ilvl: 52,
      weight: 2000,
      tier: 1,
      ranges: [{ text: "+#% to Cold Resistance", min: 36, max: 40 }],
    },
    {
      id: "DesMS",
      group: "DesecratedMS",
      name: "Abyssal Step",
      text: "#% increased Movement Speed",
      side: "prefix",
      ilvl: 50,
      weight: 1,
      weightKnown: false,
      influence: "Desecrated",
      tier: 1,
      ranges: [{ text: "#% increased Movement Speed", min: 30, max: 35 }],
    },
    {
      id: "DesLow",
      group: "DesecratedLow",
      name: "Dusty",
      text: "+# to Armour",
      side: "prefix",
      ilvl: 20,
      weight: 1,
      weightKnown: false,
      influence: "Desecrated",
      tier: 2,
      ranges: [{ text: "+# to Armour", min: 10, max: 20 }],
    },
  ],
};

describe("odds.ts Wave 3A fixes", () => {
  it("recognizes all Preserved/Ancient Bones including Rib with correct minModLevel and no attribute false positive", () => {
    expect(LEVER_MIN_LEVEL.preserved_rib).toBe(0);
    expect(LEVER_MIN_LEVEL.ancient_rib).toBe(40);
    expect(LEVER_MIN_LEVEL.preserved_jawbone).toBe(0);
    expect(LEVER_MIN_LEVEL.ancient_jawbone).toBe(40);
    expect(LEVER_MIN_LEVEL.preserved_collarbone).toBe(0);
    expect(LEVER_MIN_LEVEL.ancient_collarbone).toBe(40);

    expect(resolveLeverMinLevel("Ancient Rib")).toEqual({
      lever: "ancient_rib",
      minModLevel: 40,
      isDesecrate: true,
    });
    expect(resolveLeverMinLevel("Preserved Rib")).toEqual({
      lever: "preserved_rib",
      minModLevel: 0,
      isDesecrate: true,
    });
    expect(resolveLeverMinLevel("Ancient Jawbone")).toEqual({
      lever: "ancient_jawbone",
      minModLevel: 40,
      isDesecrate: true,
    });
    expect(resolveLeverMinLevel("Ancient Collarbone")).toEqual({
      lever: "ancient_collarbone",
      minModLevel: 40,
      isDesecrate: true,
    });
    expect(resolveLeverMinLevel("attribute_catalyst").isDesecrate).toBe(false);

    const ancRes = computeCraftOdds({
      pool: WAVE3A_MINI_POOL,
      ilvl: 82,
      target: "Movement Speed",
      lever: "Ancient Rib",
    });
    expect(ancRes.minModLevel).toBe(40);
    expect(ancRes.hitProbability).toBe(1);
    expect(ancRes.desecratedWeightsEstimated).toBe(true);
  });

  it("computes exact two-step Chaos Orb odds for full 6-mod and asymmetric items", () => {
    const fullItem = computeCraftOdds({
      pool: WAVE3A_MINI_POOL,
      ilvl: 82,
      target: "+# to maximum Life",
      lever: "Chaos Orb",
      usedPrefixes: 3,
      usedSuffixes: 3,
      maxPrefixes: 3,
      maxSuffixes: 3,
      removablePrefixes: 2,
      removableSuffixes: 1,
    });
    expect(fullItem.hitProbability).toBeCloseTo(1 / 6, 8);
    expect(fullItem.provenance).toMatch(/two-step Chaos Orb/i);

    const asym = computeCraftOdds({
      pool: WAVE3A_MINI_POOL,
      ilvl: 82,
      target: "+# to maximum Life",
      lever: "chaos",
      usedPrefixes: 3,
      usedSuffixes: 2,
      maxPrefixes: 3,
      maxSuffixes: 3,
      removablePrefixes: 1,
      removableSuffixes: 1,
    });
    expect(asym.hitProbability).toBeCloseTo(0.0625, 8);

    const withOmen = computeCraftOdds({
      pool: WAVE3A_MINI_POOL,
      ilvl: 82,
      target: "+# to maximum Life",
      lever: "chaos",
      omen: "omen_of_sinistral_erasure",
      openPrefixes: 1,
      openSuffixes: 1,
      removablePrefixes: 2,
      removableSuffixes: 2,
    });
    // Omen of Sinistral Erasure removes a prefix (postOpenP=2, postOpenS=1);
    // Chaos Orb adds a mod to any open side (prefix or suffix): 1000 / (4000 + 4000) = 0.125.
    expect(withOmen.hitProbability).toBeCloseTo(0.125, 8);
  });

  it("discloses partialWeights and incompletePool when eligible tiers lack known positive weights", () => {
    const partialPool: ModPoolSpec = {
      itemClass: "Rings",
      tiers: [
        { id: "Known1", group: "Life", name: "Healthy", text: "+# to maximum Life", side: "prefix", ilvl: 40, weight: 1000, tier: 1 },
        { id: "Known2", group: "Mana", name: "Azure", text: "+# to maximum Mana", side: "prefix", ilvl: 40, weight: 1000, tier: 1 },
        { id: "UnknownTarget", group: "Special", name: "Mystic", text: "+# to Spirit", side: "prefix", ilvl: 50, weight: 0, weightKnown: false, tier: 1 },
      ],
    };

    const hitKnown = computeCraftOdds({
      pool: partialPool,
      ilvl: 82,
      target: "maximum Life",
      lever: "exalt",
    });
    expect(hitKnown.partialWeights).toBe(true);
    expect(hitKnown.incompletePool).toBeUndefined();
    expect(hitKnown.warnings?.some((w) => /Partial weight data/i.test(w))).toBe(true);

    const hitUnknownOnly = computeCraftOdds({
      pool: partialPool,
      ilvl: 82,
      target: "Spirit",
      lever: "exalt",
    });
    expect(hitUnknownOnly.partialWeights).toBe(true);
    expect(hitUnknownOnly.incompletePool).toBe(true);
    expect(hitUnknownOnly.weightSource).toBe("incomplete_base_pool");
  });
});

describe("meta pricing Wave 3A fixes", () => {
  it("uses PriceLogs volume-weighted median when CurrentQuantity < 10 and >= 2 solid days exist", () => {
    const parsed = parseScoutPriceItems(
      {
        Items: [
          {
            Text: "Thin Omen",
            ApiId: "thin-omen",
            CurrentPrice: 999,
            CurrentQuantity: 3,
            PriceLogs: [
              { Price: 100, Quantity: 40 },
              { Price: 120, Quantity: 60 },
              { Price: 500, Quantity: 2 },
            ],
          },
          {
            Text: "Liquid Orb",
            ApiId: "liquid-orb",
            CurrentPrice: 55,
            CurrentQuantity: 250,
            PriceLogs: [
              { Price: 40, Quantity: 200 },
              { Price: 42, Quantity: 200 },
            ],
          },
        ],
      },
      "ritual",
    );

    expect(parsed[0]).toMatchObject({
      name: "Thin Omen",
      priceEx: 120,
      priceBasis: "scout_weighted_median",
    });
    expect(parsed[1]).toMatchObject({
      name: "Liquid Orb",
      priceEx: 55,
      priceBasis: "scout_spot",
    });
  });

  it("supports poe.ninja economy exchange overview/details with 4s timeout cap and Exalted-pair resolution", async () => {
    const seenUrls: string[] = [];
    const mockFetch = vi.fn<typeof fetch>(async (input) => {
      seenUrls.push(String(input));
      if (String(input).includes("/overview")) {
        return new Response(
          JSON.stringify({ lines: [{ id: "divine", primaryValue: 1, volumePrimaryValue: 1000 }] }),
          { status: 200 },
        );
      }
      return new Response(
        JSON.stringify({ pairs: [{ id: "exalted", rate: 150, volumePrimaryValue: 200 }] }),
        { status: 200 },
      );
    });

    const client = new NinjaClient({
      fetchImpl: mockFetch,
      rateLimitPerSec: 0,
      lastGoodDir: null,
    });

    const overview = await client.fetchEconomyExchangeOverview("Forbidden Rites", "Currency", { timeoutMs: 20_000 });
    expect(overview.lines).toHaveLength(1);
    const details = await client.fetchEconomyExchangeDetails("Forbidden Rites", "Currency", "divine");
    expect(details.pairs).toHaveLength(1);
    expect(NINJA_EXCHANGE_TIMEOUT_MS).toBe(4_000);
    expect(seenUrls[0]).toContain("/poe2/api/economy/exchange/current/overview");
    expect(seenUrls[1]).toContain("/poe2/api/economy/exchange/current/details");

    await client.fetchEconomyExchangeOverview("Forbidden Rites", "Currency");
    expect(mockFetch).toHaveBeenCalledTimes(2);

    expect(
      resolveExaltedPairPrice({ directExRate: 42, unitsPerHour: 1.5, divineRatioEx: 50 }),
    ).toEqual({ priceEx: 42, priceBasis: "exalted_pair", unitsPerHour: 1.5 });
    expect(
      resolveExaltedPairPrice({ directExRate: 42, unitsPerHour: 0.4, divineRatioEx: 50 }),
    ).toEqual({ priceEx: 50, priceBasis: "divine_ratio", unitsPerHour: 0.4 });
  });

  it("propagates SSP solver time-budget exhaustion into solver_budget_hit and provisional_notes", () => {
    const amuPool = resolveBundledModPool("Gold Amulet")!;
    let clock = 1_000;
    const nowSpy = vi.spyOn(Date, "now").mockImplementation(() => {
      clock += 2_000;
      return clock;
    });
    try {
      const plan = computeCraftPlan({
        pool: amuPool,
        ilvl: 81,
        targets: ["T1 Spirit", "T1 all elemental resistances", "+3 projectile skills"],
        sims: 200,
        seed: 7,
      });
      if (plan.solver === "ssp_mdp") {
        expect(plan.solver_budget_hit).toBe(true);
        expect((plan.provisional_notes ?? []).join(" ")).toMatch(/1,500 ms CPU time budget/i);
      }
    } finally {
      nowSpy.mockRestore();
    }
  });
});
