import { describe, expect, it } from "vitest";
import { resolveBundledModPool } from "../data/pools.js";
import { checkPoe2Copy } from "../knowledge/glossary.js";
import { computeCraftPlan, type CraftPlanResultExtended } from "./mdp.js";
import { adviseMidCraft } from "./midcraft.js";
import { computeCraftOdds } from "./odds.js";
import { DEFAULT_CRAFT_PRICES, mergeCraftPrices, solveCraftSspMdp, type SspActionId } from "./ssp.js";
import { validateCraftStep } from "./validate.js";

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
    fracturing_comparison: plan.fracturing_comparison,
    restart_recovery: plan.restart_recovery,
    finisher_summary: plan.finisher_summary,
    provisional_notes: plan.provisional_notes,
  });
  for (const s of strings) {
    const res = checkPoe2Copy(s);
    expect(res.issues, `Glossary violation in: ${s}`).toEqual([]);
  }
}

describe("Mid-craft Fracturing Orb & Lineage-targeted Desecration Omens (PoE2 1.0)", () => {
  it("1. Exposes live defaults & aliases for fracturingOrbEx, blackbloodedEx, liegeEx, sovereignEx and 'fracture' SspActionId", () => {
    const fractureActionId: SspActionId = "fracture";
    expect(fractureActionId).toBe("fracture");
    expect(DEFAULT_CRAFT_PRICES.fracturingOrbEx).toBe(506);
    expect(DEFAULT_CRAFT_PRICES.blackbloodedEx).toBe(15.4);
    expect(DEFAULT_CRAFT_PRICES.liegeEx).toBe(2.9);
    expect(DEFAULT_CRAFT_PRICES.sovereignEx).toBe(1.7);

    const bySnake = mergeCraftPrices({
      fracturing_orb: 510,
      omen_of_the_blackblooded: 16,
      omen_of_the_liege: 3.1,
      omen_of_the_sovereign: 1.9,
    });
    expect(bySnake.resolved.fractureOrbEx).toBe(510);
    expect(bySnake.resolved.fracturingOrbEx).toBe(510);
    expect(bySnake.resolved.blackbloodedOmenEx).toBe(16);
    expect(bySnake.resolved.blackbloodedEx).toBe(16);
    expect(bySnake.resolved.liegeOmenEx).toBe(3.1);
    expect(bySnake.resolved.liegeEx).toBe(3.1);
    expect(bySnake.resolved.sovereignOmenEx).toBe(1.9);
    expect(bySnake.resolved.sovereignEx).toBe(1.9);

    const byShortAlias = mergeCraftPrices({
      fracture: 499,
      blackbloodedEx: 14.5,
      liegeEx: 2.5,
      sovereignEx: 1.5,
    });
    expect(byShortAlias.resolved.fractureOrbEx).toBe(499);
    expect(byShortAlias.resolved.fracturingOrbEx).toBe(499);
    expect(byShortAlias.resolved.blackbloodedOmenEx).toBe(14.5);
    expect(byShortAlias.resolved.liegeOmenEx).toBe(2.5);
    expect(byShortAlias.resolved.sovereignOmenEx).toBe(1.5);

    const validFourMod = validateCraftStep(
      {
        itemClass: "Bows",
        ilvl: 82,
        rarity: "rare",
        mods: [
          { text: "174% increased Physical Damage", side: "prefix", keep: true },
          { text: "+25 to Accuracy Rating", side: "suffix" },
          { text: "+14 to Intelligence", side: "suffix" },
          { text: "Gain 12 Life per enemy killed", side: "suffix" },
        ],
      },
      { action: "fracture" },
    );
    expect(validFourMod.result.status).toBe("ok");

    const blockedThreeNonDes = validateCraftStep(
      {
        itemClass: "Bows",
        ilvl: 82,
        rarity: "rare",
        mods: [
          { text: "174% increased Physical Damage", side: "prefix", keep: true },
          { text: "+25 to Accuracy Rating", side: "suffix" },
          { text: "+14 to Intelligence", side: "suffix" },
          { text: "Companions deal 40% increased Damage", side: "prefix", desecrated: true },
        ],
      },
      { action: "fracture" },
    );
    expect(blockedThreeNonDes.result.status).toBe("blocked");
  });

  it("2. Models mid-craft Fracturing Orb (1-in-4 lock at 4 non-Desecrated mods) and compares EV with vs without Fracturing", () => {
    const bowPool = resolveBundledModPool("Warmonger Bow")!;

    const sspWithFrac = solveCraftSspMdp({
      pool: bowPool,
      ilvl: 82,
      targets: ["T1 % phys", "T1 flat phys", "T1 Attack Speed"],
      prices: { baseEx: 300 },
    })!;
    expect(sspWithFrac.converged).toBe(true);
    expect(sspWithFrac.mechanicsUsed).toContain("fracture_orb");
    expect(sspWithFrac.fracturingComparison).toBeDefined();
    expect(sspWithFrac.fracturingComparison!.recommended).toBe(true);
    expect(sspWithFrac.fracturingComparison!.fractureCostEx).toBe(506);
    expect(sspWithFrac.fracturingComparison!.withFracturingEvEx).toBeLessThan(
      sspWithFrac.fracturingComparison!.withoutFracturingEvEx,
    );
    expect(sspWithFrac.fracturingComparison!.savingsEx).toBeGreaterThan(10_000);
    expect(sspWithFrac.fracturingComparison!.bestFractureState?.nonDesecratedMods).toBeGreaterThanOrEqual(4);
    expect(sspWithFrac.fracturingComparison!.bestFractureState?.lockProb).toBeGreaterThanOrEqual(0.25);

    const planWithFrac = computeCraftPlan({
      pool: bowPool,
      ilvl: 82,
      targets: ["T1 % phys", "T1 flat phys", "T1 Attack Speed"],
      prices: { baseEx: 300 },
      sims: 250,
    });
    expect(planWithFrac.reachable).toBe(true);
    expect(planWithFrac.fracturing_comparison?.recommended).toBe(true);
    expect(planWithFrac.fracturing_comparison!.withFracturingEvEx).toBeLessThan(
      planWithFrac.fracturing_comparison!.withoutFracturingEvEx,
    );
    expect(planWithFrac.provisional_notes?.some((n) => /Mid-craft Fracturing Orb/i.test(n))).toBe(true);
    assertPlanGlossaryClean(planWithFrac);

    // 4-target Bow craft (3 chase base mods + Kurgal Quiver Effect) must also converge cleanly and consider Fracturing Orb
    const sspFourTarget = solveCraftSspMdp({
      pool: bowPool,
      ilvl: 82,
      targets: ["T1 % phys", "T1 flat phys", "T1 Attack Speed", "#% increased bonuses gained from Equipped Quiver"],
      prices: { baseEx: 300 },
    })!;
    expect(sspFourTarget.converged).toBe(true);
    expect(sspFourTarget.optimalEvEx).toBeGreaterThan(sspWithFrac.optimalEvEx);
    expect(sspFourTarget.mechanicsUsed).toContain("fracture_orb");
    expect(sspFourTarget.mechanicsUsed).toContain("desecrate_lich");
  });

  it("3. Narrows Desecrate pools in odds.ts for Kurgal (Blackblooded), Amanamu (Liege), and Ulaman (Sovereign)", () => {
    const bowPool = resolveBundledModPool("Warmonger Bow")!;
    const quiverPool = resolveBundledModPool("Quivers")!;
    const bootsPool = resolveBundledModPool("Sekhema Sandals")!;

    // Kurgal Prefix on Bows (3 mods: Cold Pen, Terrain Chain, Quiver Effect)
    const plainQuiverEff = computeCraftOdds({
      pool: bowPool,
      ilvl: 82,
      target: "#% increased bonuses gained from Equipped Quiver",
      lever: "desecrate",
      omen: "sinistral_necromancy",
    });
    const blackbloodedQuiverEff = computeCraftOdds({
      pool: bowPool,
      ilvl: 82,
      target: "#% increased bonuses gained from Equipped Quiver",
      lever: "desecrate",
      omens: ["sinistral_necromancy", "omen_of_the_blackblooded"],
    });
    expect(plainQuiverEff.hitProbability).toBeCloseTo(0.375, 4);
    expect(blackbloodedQuiverEff.hitProbability).toBeCloseTo(1, 6);
    expect(blackbloodedQuiverEff.totalPoolWeight).toBe(3);

    const blackbloodedColdPen = computeCraftOdds({
      pool: bowPool,
      ilvl: 82,
      target: "Hits with this Weapon Penetrate #% Cold Resistance",
      lever: "desecrate",
      omens: ["sinistral_necromancy", "omen_of_the_blackblooded"],
    });
    expect(blackbloodedColdPen.hitProbability).toBeCloseTo(1, 6);
    expect(blackbloodedColdPen.totalPoolWeight).toBe(3);

    // Wrong lineage omen excludes Kurgal mods
    const wrongLineageQuiverEff = computeCraftOdds({
      pool: bowPool,
      ilvl: 82,
      target: "#% increased bonuses gained from Equipped Quiver",
      lever: "desecrate",
      omens: ["sinistral_necromancy", "omen_of_the_liege"],
    });
    expect(wrongLineageQuiverEff.hitProbability).toBe(0);

    // Amanamu Prefix & Suffix on Bows (Companion Damage & Companion Attack Speed)
    const plainCompDmg = computeCraftOdds({
      pool: bowPool,
      ilvl: 82,
      target: "Companions deal #% increased Damage",
      lever: "desecrate",
      omen: "sinistral_necromancy",
    });
    const liegeCompDmg = computeCraftOdds({
      pool: bowPool,
      ilvl: 82,
      target: "Companions deal #% increased Damage",
      lever: "desecrate",
      omens: ["sinistral_necromancy", "omen_of_the_liege"],
    });
    expect(plainCompDmg.hitProbability).toBeCloseTo(0.375, 4);
    expect(liegeCompDmg.hitProbability).toBeCloseTo(1, 6);
    expect(liegeCompDmg.totalPoolWeight).toBe(3);

    const plainCompAs = computeCraftOdds({
      pool: bowPool,
      ilvl: 82,
      target: "Companions have #% increased Attack Speed",
      lever: "desecrate",
      omen: "dextral_necromancy",
    });
    const liegeCompAs = computeCraftOdds({
      pool: bowPool,
      ilvl: 82,
      target: "Companions have #% increased Attack Speed",
      lever: "desecrate",
      omens: ["dextral_necromancy", "omen_of_the_liege"],
    });
    expect(plainCompAs.hitProbability).toBeCloseTo(1 / 3, 4);
    expect(liegeCompAs.hitProbability).toBeCloseTo(1, 6);
    expect(liegeCompAs.totalPoolWeight).toBe(3);

    // Ulaman on Quivers (Omen of the Sovereign)
    const sovereignQuiver = computeCraftOdds({
      pool: quiverPool,
      ilvl: 82,
      target: "Increases and Reductions to Projectile Speed also apply to Damage with Bows",
      lever: "desecrate",
      omens: ["sinistral_necromancy", "omen_of_the_sovereign"],
    });
    expect(sovereignQuiver.hitProbability).toBeCloseTo(1, 6);

    // Armour class rejects Abyssal lineage omens
    const armourRejected = computeCraftOdds({
      pool: bootsPool,
      ilvl: 82,
      target: "#% reduced Poison Duration on you",
      lever: "desecrate",
      omens: ["dextral_necromancy", "omen_of_the_sovereign"],
    });
    expect(armourRejected.hitProbability).toBe(0);
    expect(armourRejected.warnings?.some((w) => /Omen of the Sovereign/i.test(w))).toBe(true);
  });

  it("4. Automatically pairs lineage omens + Sinistral/Dextral Necromancy in mdp.ts hybrid finisher and midcraft.ts", () => {
    const bowPool = resolveBundledModPool("Warmonger Bow")!;

    // 5-target Bow craft (uses hybrid ssp_mdp + Desecrate finisher) targeting Kurgal Quiver Effect
    const kurgalHybrid = computeCraftPlan({
      pool: bowPool,
      ilvl: 82,
      targets: [
        "T1 % phys",
        "T1 flat phys",
        "T1 Attack Speed",
        "T1 Crit Chance",
        "#% increased bonuses gained from Equipped Quiver",
      ],
      prices: { baseEx: 200 },
      sims: 200,
    });
    expect(kurgalHybrid.reachable).toBe(true);
    expect(kurgalHybrid.mechanics_used).toContain("desecrate_lich");
    const kurgalDesStep = kurgalHybrid.steps.find((s) => /Desecrate/i.test(s.action));
    expect(kurgalDesStep).toBeDefined();
    expect(kurgalDesStep!.action).toMatch(/Omen of the Blackblooded/i);
    expect(kurgalDesStep!.action).toMatch(/Omen of Sinistral Necromancy/i);
    expect(kurgalDesStep!.action).toMatch(/Preserved Jawbone/i);
    expect(kurgalDesStep!.hit_prob).toBeCloseTo(1, 4);
    expect(kurgalDesStep!.cost_exalted).toBeCloseTo(15.4 + 88.84 + 4.5, 1);
    assertPlanGlossaryClean(kurgalHybrid);

    // 5-target Bow craft targeting Amanamu Companion Attack Speed
    const amanamuHybrid = computeCraftPlan({
      pool: bowPool,
      ilvl: 82,
      targets: [
        "T1 % phys",
        "T1 flat phys",
        "T1 Attack Speed",
        "T1 Crit Chance",
        "Companions have #% increased Attack Speed",
      ],
      prices: { baseEx: 200 },
      sims: 200,
    });
    expect(amanamuHybrid.reachable).toBe(true);
    expect(amanamuHybrid.mechanics_used).toContain("desecrate_lich");
    const amanamuDesStep = amanamuHybrid.steps.find((s) => /Desecrate/i.test(s.action));
    expect(amanamuDesStep).toBeDefined();
    expect(amanamuDesStep!.action).toMatch(/Omen of the Liege/i);
    expect(amanamuDesStep!.action).toMatch(/Omen of Dextral Necromancy/i);
    expect(amanamuDesStep!.hit_prob).toBeCloseTo(1, 4);
    expect(amanamuDesStep!.cost_exalted).toBeCloseTo(2.9 + 26.11 + 4.5, 1);
    assertPlanGlossaryClean(amanamuHybrid);

    // Mid-craft Bow with 1P + 1S open pairs Omen of the Blackblooded + Omen of Sinistral Necromancy + Preserved Jawbone at live prices
    const midBowRaw = `Item Class: Bows
Rarity: Rare
Grim Fletcher
Warmonger Bow
--------
Item Level: 82
--------
174% increased Physical Damage
Adds 32 to 54 Physical Damage
18% increased Attack Speed
61% increased Critical Hit Chance`;
    const midKurgal = adviseMidCraft({
      item_text: midBowRaw,
      pool: bowPool,
      targets: [
        "T1 % phys",
        "T1 flat phys",
        "T1 Attack Speed",
        "T1 Crit Chance",
        "#% increased bonuses gained from Equipped Quiver",
      ],
    });
    const midBlackblooded = midKurgal.alternatives.find(
      (a) => /Omen of the Blackblooded/i.test(a.action) && /Omen of Sinistral Necromancy/i.test(a.action),
    );
    expect(midBlackblooded).toBeDefined();
    expect(midBlackblooded!.hit_prob).toBeCloseTo(1, 4);
    expect(midBlackblooded!.cost_exalted).toBeCloseTo(15.4 + 88.84 + 4.5, 1);

    // Mid-craft Bow targeting Amanamu Companion Attack Speed pairs Omen of the Liege + Omen of Dextral Necromancy
    const midAmanamu = adviseMidCraft({
      item_text: midBowRaw,
      pool: bowPool,
      targets: [
        "T1 % phys",
        "T1 flat phys",
        "T1 Attack Speed",
        "T1 Crit Chance",
        "Companions have #% increased Attack Speed",
      ],
    });
    const midLiege = midAmanamu.alternatives.find(
      (a) => /Omen of the Liege/i.test(a.action) && /Omen of Dextral Necromancy/i.test(a.action),
    );
    expect(midLiege).toBeDefined();
    expect(midLiege!.hit_prob).toBeCloseTo(1, 4);
    expect(midLiege!.cost_exalted).toBeCloseTo(2.9 + 26.11 + 4.5, 1);
  });
});
