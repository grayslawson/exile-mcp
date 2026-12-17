import { describe, expect, it } from "vitest";
import { ALLOY_CATALOG_1_0, findAlloyByName } from "../data/alloys-1.0.js";
import { resolveBundledModPool } from "../data/pools.js";
import {
  ESSENCE_CATALOG_1_0,
  FLUX_CATALOG_1_0,
  LIQUID_EMOTION_JEWEL_NOTE,
  LIQUID_EMOTION_NAMES_1_0,
  findFluxByName,
  findMatchingEssences,
  normalizeEssenceItemClass,
} from "../data/essences-1.0.js";
import { checkPoe2Copy } from "../knowledge/glossary.js";
import { adviseMidCraft } from "./midcraft.js";
import { computeCraftPlan } from "./mdp.js";
import { computeCraftOdds } from "./odds.js";
import { solveCraftSspMdp, sspStateKey } from "./ssp.js";

describe("PoE2 1.0.0 Essence Catalog & Strict Rules-Engine Gating", () => {
  it("contains all 82 PoE2 1.0.0 Essences (76 tiered + 6 corrupted) with unique names", () => {
    expect(ESSENCE_CATALOG_1_0).toHaveLength(82);
    const names = new Set(ESSENCE_CATALOG_1_0.map((e) => e.name));
    expect(names.size).toBe(82);
  });

  it("lets Lesser, normal and Greater Essence of the Infinite apply to Quivers (poe2db Dexterity tiers spawn on quiver)", () => {
    const infinite = ESSENCE_CATALOG_1_0.filter((e) => e.family === "Infinite" && e.tier !== "perfect");
    expect(infinite.map((e) => e.name)).toEqual([
      "Lesser Essence of the Infinite",
      "Essence of the Infinite",
      "Greater Essence of the Infinite",
    ]);
    for (const essence of infinite) {
      expect(essence.rules.some((r) => r.allowedClasses.includes("Quivers"))).toBe(true);
    }
  });

  it("normalizes bundled pool classes and PoE2 1.0 base classes accurately", () => {
    expect(normalizeEssenceItemClass("Body Armours (INT)")).toBe("Body Armours");
    expect(normalizeEssenceItemClass("Helmets (STR/DEX)")).toBe("Helmets");
    expect(normalizeEssenceItemClass("Wands (Fire)")).toBe("Wands");
    expect(normalizeEssenceItemClass("Shields (STR)")).toBe("Tower Shields");
    expect(normalizeEssenceItemClass("Shields (STR/INT)")).toBe("Crest Shields");
    expect(normalizeEssenceItemClass("Shields (STR/DEX)")).toBe("Targes");
    expect(normalizeEssenceItemClass("Trarthan Cannon")).toBe("Crossbows");
  });

  it("refuses Greater Essence of Ice on Rings and allows it on Bows, One Hand Swords, and Crossbows", () => {
    const ringPool = resolveBundledModPool("Rings")!;
    const ringCold = findMatchingEssences({ itemClass: "Rings", target: "Cold Damage", pool: ringPool });
    expect(ringCold.exactMatches).toEqual([]);
    expect(ringCold.budgetDowngrades).toEqual([]);

    const ringIceOdds = computeCraftOdds({
      pool: ringPool,
      ilvl: 82,
      target: "Cold Damage",
      lever: "Greater Essence of Ice",
    });
    expect(ringIceOdds.hitProbability).toBe(0);
    expect(ringIceOdds.warnings?.some((w) => /Greater Essence of Ice cannot be applied to Rings/i.test(w))).toBe(true);

    const bowRes = findMatchingEssences({ itemClass: "Bows", target: "Cold Damage" });
    expect(bowRes.exactMatches[0]?.essence.name).toBe("Greater Essence of Ice");
    expect(bowRes.exactMatches[0]?.rule.modText).toBe("Adds (31-38) to (47-59) Cold Damage");

    const swordRes = findMatchingEssences({ itemClass: "One Hand Swords", target: "Cold Damage" });
    expect(swordRes.exactMatches[0]?.essence.name).toBe("Greater Essence of Ice");
    expect(swordRes.exactMatches[0]?.rule.modText).toBe("Adds (31-38) to (47-59) Cold Damage");

    const xbowRes = findMatchingEssences({ itemClass: "Crossbows", target: "Cold Damage" });
    expect(xbowRes.exactMatches[0]?.essence.name).toBe("Greater Essence of Ice");
    expect(xbowRes.exactMatches[0]?.rule.modText).toBe("Adds (42-53) to (64-81) Cold Damage");
  });

  it("refuses Greater Essence of the Body on Rings (only Essence/Lesser of the Body work) and allows it on Armour/Amulets/Belts/Boots/Gloves", () => {
    const ringPool = resolveBundledModPool("Rings")!;
    const ringT1Life = findMatchingEssences({ itemClass: "Rings", target: "T1 maximum Life", pool: ringPool });
    expect(ringT1Life.exactMatches).toEqual([]);
    expect(ringT1Life.budgetDowngrades.map((m) => m.essence.name)).not.toContain("Greater Essence of the Body");
    expect(ringT1Life.budgetDowngrades.map((m) => m.essence.name)).toContain("Essence of the Body");

    const ringAnyLife = findMatchingEssences({ itemClass: "Rings", target: "maximum Life", pool: ringPool });
    expect(ringAnyLife.exactMatches[0]?.essence.name).toBe("Essence of the Body");
    expect(ringAnyLife.exactMatches[0]?.rule.modText).toBe("+(80-99) to maximum Life");

    for (const [cls, expectedText] of [
      ["Body Armours (INT)", "+(120-139) to maximum Life"],
      ["Belts", "+(120-139) to maximum Life"],
      ["Amulets", "+(100-119) to maximum Life"],
      ["Boots (DEX)", "+(100-119) to maximum Life"],
      ["Gloves (STR)", "+(100-119) to maximum Life"],
    ] as const) {
      const m = findMatchingEssences({ itemClass: cls, target: "maximum Life" });
      expect(m.exactMatches[0]?.essence.name).toBe("Greater Essence of the Body");
      expect(m.exactMatches[0]?.rule.modText).toBe(expectedText);
    }
  });

  it("allows Greater Essence of Ruin on Rings with exact Chaos Resistance text and gates Perfect Essence of Sorcery to Wands/Staves", () => {
    const ringPool = resolveBundledModPool("Rings")!;
    const ruinRing = findMatchingEssences({ itemClass: "Rings", target: "Chaos Resistance", pool: ringPool });
    expect(ruinRing.exactMatches[0]?.essence.name).toBe("Greater Essence of Ruin");
    expect(ruinRing.exactMatches[0]?.rule.modText).toBe("+(16-19)% to Chaos Resistance");

    const wandPerf = findMatchingEssences({
      itemClass: "Wands",
      target: "+2 spell skills",
      mechanisms: ["rare_replace"],
    });
    expect(wandPerf.exactMatches[0]?.essence.name).toBe("Perfect Essence of Sorcery");
    expect(wandPerf.exactMatches[0]?.rule.modText).toBe("+2 to Level of all Spell Skills");

    const staffPerf = findMatchingEssences({
      itemClass: "Staves",
      target: "+3 spell skills",
      mechanisms: ["rare_replace"],
    });
    expect(staffPerf.exactMatches[0]?.essence.name).toBe("Perfect Essence of Sorcery");
    expect(staffPerf.exactMatches[0]?.rule.modText).toBe("+3 to Level of all Spell Skills");

    const focusPerf = findMatchingEssences({
      itemClass: "Foci",
      target: "+2 spell skills",
      mechanisms: ["rare_replace"],
    });
    expect(focusPerf.exactMatches).toEqual([]);

    const amuPerf = findMatchingEssences({
      itemClass: "Amulets",
      target: "+2 spell skills",
      mechanisms: ["rare_replace"],
    });
    expect(amuPerf.exactMatches).toEqual([]);
  });

  it("enforces exact Essence names, strict class gating, and Crystallisation Omens in adviseMidCraft (poe2_craft_next)", () => {
    const ringPool = resolveBundledModPool("Rings")!;
    const magicRing = `Item Class: Rings
Rarity: Magic
Gold Ring
--------
Item Level: 82
--------
+82 to maximum Life`;

    // Cold Damage on Magic Ring -> MUST refuse all Essences (no generic "Lesser/Normal/Greater Essence"!)
    const coldRingNext = adviseMidCraft({
      item_text: magicRing,
      pool: ringPool,
      targets: ["maximum Life", "Cold Damage"],
    });
    const coldActions = coldRingNext.alternatives.map((a) => a.action).join(" | ");
    expect(coldActions).not.toMatch(/Essence/i);
    expect(coldRingNext.strategic_notes?.some((n) => /No PoE2 1\.0\.0 Magic-to-Rare Essence/i.test(n))).toBe(true);

    // Chaos Resistance on Magic Ring -> recommends exact "Greater Essence of Ruin" + "+(16-19)% to Chaos Resistance"
    const chaosRingNext = adviseMidCraft({
      item_text: magicRing,
      pool: ringPool,
      targets: ["maximum Life", "Chaos Resistance"],
    });
    const chaosEssAlt = chaosRingNext.alternatives.find((a) => /Greater Essence of Ruin/i.test(a.action));
    expect(chaosEssAlt).toBeDefined();
    expect(chaosEssAlt!.action).toContain("+(16-19)% to Chaos Resistance");
    expect(chaosRingNext.alternatives.some((a) => /Lesser\/Normal\/Greater Essence/i.test(a.action))).toBe(false);

    // Rare Bow with 1 keeper prefix + 2 junk suffixes -> Perfect Essence of Battle + Omen of Dextral Crystallisation (100% safe)
    const bowPool = resolveBundledModPool("Warmonger Bow")!;
    const rareBow = `Item Class: Bows
Rarity: Rare
Gale String
Warmonger Bow
--------
Item Level: 82
--------
170% increased Physical Damage
+15 to Dexterity
12% increased Stun Duration on Enemies`;
    const bowNext = adviseMidCraft({
      item_text: rareBow,
      pool: bowPool,
      targets: ["% physical damage", "+2 attack skills"],
    });
    const dexCryst = bowNext.alternatives.find((a) => /Omen of Dextral Crystallisation \+ Perfect Essence of Battle/i.test(a.action));
    expect(dexCryst).toBeDefined();
    expect(dexCryst!.hit_prob).toBe(1);
    expect(dexCryst!.action).toContain("+2 to Level of all Attack Skills");

    for (const alt of [...coldRingNext.alternatives, ...chaosRingNext.alternatives, ...bowNext.alternatives]) {
      expect(checkPoe2Copy(alt.action)).toEqual({ ok: true, issues: [] });
      expect(checkPoe2Copy(alt.risk)).toEqual({ ok: true, issues: [] });
    }
    for (const note of [...(coldRingNext.strategic_notes ?? []), ...(chaosRingNext.strategic_notes ?? []), ...(bowNext.strategic_notes ?? [])]) {
      expect(checkPoe2Copy(note)).toEqual({ ok: true, issues: [] });
    }
  });

  it("enforces single-Essence-per-item semantics in SSP MDP crafting plans", () => {
    // 2 Essence-eligible targets on Bows: Cold Damage (Greater Essence of Ice) + +2 Attack Skills (Perfect Essence of Battle)
    const bowPool = resolveBundledModPool("Warmonger Bow")!;
    const ssp = solveCraftSspMdp({
      pool: bowPool,
      ilvl: 82,
      targets: ["Cold Damage", "+2 attack skills"],
      includeEssences: true,
      prices: { baseEx: 50, greaterEssenceEx: 10, perfectEssenceEx: 50, dextralCrystallisationEx: 20 },
    })!;
    expect(ssp).not.toBeNull();
    // Principal path must use at most ONE Essence action total (either Magic->Rare OR Rare-replace, never both!)
    const essenceSteps = ssp.principalPath.filter(
      (s) => s.actionId === "essence_greater" || s.actionId === "essence_perfect",
    );
    expect(essenceSteps.length).toBeLessThanOrEqual(1);
    // And all states with usedEssence === 1 must not have essence_greater or essence_perfect actions
    for (const entry of Object.values(ssp.policy)) {
      if (entry.state.usedEssence === 1) {
        expect(entry.actionId).not.toBe("essence_greater");
        expect(entry.actionId).not.toBe("essence_perfect");
      }
    }

    const plan = computeCraftPlan({
      pool: bowPool,
      ilvl: 82,
      targets: ["Cold Damage", "+2 attack skills"],
      includeEssences: true,
      sims: 200,
      seed: 1,
    });
    expect(plan.expected_cost_exalted).toBeGreaterThan(0);
    expect(plan.steps.some((s) => /Greater Essence of Ice|Perfect Essence of Battle/.test(s.action))).toBe(true);
  });

  it("includes Traps and Claws in MARTIAL_WEAPON essences (Seeking, Battle, Perfect Haste)", () => {
    expect(normalizeEssenceItemClass("Trap Tool")).toBe("Traps");
    expect(normalizeEssenceItemClass("Claw")).toBe("Claws");

    for (const itemClass of ["Traps", "Claws"] as const) {
      const seeking = findMatchingEssences({ itemClass, target: "Critical Hit Chance" });
      expect(seeking.exactMatches.some((m) => m.essence.name === "Greater Essence of Seeking")).toBe(true);

      const battle = findMatchingEssences({ itemClass, target: "Accuracy Rating" });
      expect(battle.exactMatches.some((m) => m.essence.name === "Greater Essence of Battle")).toBe(true);

      const haste = findMatchingEssences({
        itemClass,
        target: "chance to gain Onslaught on Killing Hits with this Weapon",
        mechanisms: ["rare_replace"],
      });
      expect(haste.exactMatches.some((m) => m.essence.name === "Perfect Essence of Haste")).toBe(true);
    }
  });

  it("exports all 13 Verisium Remnant Alloys, 5 Fluxes, and Liquid Emotion Jewel rules with clean copy", () => {
    expect(ALLOY_CATALOG_1_0).toHaveLength(13);
    expect(new Set(ALLOY_CATALOG_1_0.map((a) => a.name)).size).toBe(13);
    expect(new Set(ALLOY_CATALOG_1_0.map((a) => a.id)).size).toBe(13);

    for (const alloy of ALLOY_CATALOG_1_0) {
      expect(alloy.mode).toBe("rare_replace");
      expect(alloy.isCraftedMod).toBe(true);
      expect(alloy.supportsCrystallisation).toBe(true);
      expect(checkPoe2Copy(alloy.name)).toEqual({ ok: true, issues: [] });
      expect(checkPoe2Copy(alloy.note)).toEqual({ ok: true, issues: [] });
    }

    const transcendent = findAlloyByName("Transcendent Alloy");
    expect(transcendent?.id).toBe("transcendent-alloy");
    expect(transcendent?.verifiedSide).toBe("suffix");
    expect(transcendent?.note).toMatch(/39–47% increased Cast Speed/);
    expect(transcendent?.note).toMatch(/11–16% of Elemental Damage as Extra Cold Damage/);
    expect(findAlloyByName("The Runebinder's")?.name).toBe("The Runebinder's Alloy");
    expect(findAlloyByName("the runefathers alloy")?.name).toBe("The Runefather's Alloy");
    expect(findAlloyByName("Unknown Alloy")).toBeNull();

    expect(FLUX_CATALOG_1_0.map((f) => f.name)).toEqual([
      "Blazing Flux",
      "Chilling Flux",
      "Crackling Flux",
      "Void Flux",
      "Perfect Flux",
    ]);
    expect(findFluxByName("Blazing Flux")?.preservesHybridChaos).toBe(true);
    for (const flux of FLUX_CATALOG_1_0) {
      expect(checkPoe2Copy(flux.note)).toEqual({ ok: true, issues: [] });
    }

    expect(LIQUID_EMOTION_NAMES_1_0).toContain("Liquid Disgust");
    expect(LIQUID_EMOTION_JEWEL_NOTE).toMatch(/2P\/2S/);
    expect(LIQUID_EMOTION_JEWEL_NOTE).toMatch(/rare_replace/);
    expect(LIQUID_EMOTION_JEWEL_NOTE).toMatch(/Liquid Disgust/);
    expect(checkPoe2Copy(LIQUID_EMOTION_JEWEL_NOTE)).toEqual({ ok: true, issues: [] });
  });
});
