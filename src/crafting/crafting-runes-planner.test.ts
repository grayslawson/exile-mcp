import { describe, expect, it } from "vitest";
import { resolveBundledModPool } from "../data/pools.js";
import { computeCraftPlan } from "./mdp.js";
import { computeCraftOdds } from "./odds.js";
import { solveCraftSspMdp } from "./ssp.js";
import { computeIlvlSweetspot } from "./sweetspot.js";

const BANNED_GLOSSARY_RE = /\bthe Divine\b|\bagainst the Divine\b|(?<!\w)Divines\b/;
const REMOVED_POE1_RE =
  /Omen of Corruption|Omen of Recombination|Expedition Recombinator|Orb of Alteration|Orb of Scouring|Orb of Regret|Chromatic Orb|Blessed Orb|Crafting Bench/i;

describe("Stage 6B: Crafting-modifying runes wired into odds, ssp, mdp, and sweetspot", () => {
  describe("odds.ts (Option B: truthful un-runed odds + exact withRuneOdds & explicit activeInfluences)", () => {
    it("returns hitProbability=0 with requiredRuneInfluences, warning, and exact withRuneOdds when activeInfluences is omitted", () => {
      const boots = resolveBundledModPool("Fortress Sabatons")!;
      expect(boots.itemClass).toBe("Boots (STR/DEX)");

      const res = computeCraftOdds({
        pool: boots,
        ilvl: 82,
        target: "#% increased Skill Effect Duration",
        lever: "exalt",
        omen: "Omen of Dextral Exaltation",
      });

      expect(res.hitProbability).toBe(0);
      expect(res.requiredRuneInfluences).toEqual([
        {
          runeName: "Uhtred's Sidereus",
          influence: "Chronomancy",
          socketBound: true,
          limit: 1,
        },
      ]);
      expect(res.withRuneOdds).toBeDefined();
      expect(res.withRuneOdds?.runeName).toBe("Uhtred's Sidereus");
      expect(res.withRuneOdds?.influence).toBe("Chronomancy");
      expect(res.withRuneOdds?.targetWeight).toBe(2500); // 1000 + 1000 + 500
      expect(res.withRuneOdds?.hitProbability).toBeGreaterThan(0);
      expect(res.warnings?.some((w) => /Uhtred's Sidereus/.test(w) && /Chronomancy/.test(w))).toBe(true);
    });

    it("activates Base + activeInfluences weights when activeInfluences is explicitly passed and excludes inactive influences", () => {
      const boots = resolveBundledModPool("Fortress Sabatons")!;
      const withChrono = computeCraftOdds({
        pool: boots,
        ilvl: 82,
        target: "#% increased Skill Effect Duration",
        lever: "exalt",
        omen: "Omen of Dextral Exaltation",
        activeInfluences: ["Chronomancy"],
      });

      expect(withChrono.activeInfluences).toEqual(["Chronomancy"]);
      expect(withChrono.targetWeight).toBe(2500);
      expect(withChrono.hitProbability).toBeGreaterThan(0);
      expect(withChrono.warnings?.some((w) => /Uhtred's Sidereus/.test(w))).toBe(true);

      // Base mod odds on a Chronomancy-socketed base must include Chronomancy pool weight in denominator
      const baseOnlyRarity = computeCraftOdds({
        pool: boots,
        ilvl: 82,
        target: "#% increased Rarity of Items found",
        lever: "exalt",
        omen: "Omen of Dextral Exaltation",
      });
      const chronoRarity = computeCraftOdds({
        pool: boots,
        ilvl: 82,
        target: "#% increased Rarity of Items found",
        lever: "exalt",
        omen: "Omen of Dextral Exaltation",
        activeInfluences: ["Chronomancy"],
      });
      expect(chronoRarity.totalPoolWeight).toBeGreaterThan(baseOnlyRarity.totalPoolWeight);
      expect(chronoRarity.hitProbability).toBeLessThan(baseOnlyRarity.hitProbability);

      // Passing only Marksman on Gloves excludes Decay tiers completely
      const gloves = resolveBundledModPool("Gloves (DEX)")!;
      const decayBlocked = computeCraftOdds({
        pool: gloves,
        ilvl: 82,
        target: "#% increased Ignite Magnitude",
        lever: "exalt",
        activeInfluences: ["Marksman"],
      });
      expect(decayBlocked.hitProbability).toBe(0);
    });

    it("surfaces aldurTransformHint (~3x hit odds multiplier) on Fire Wand spell skills", () => {
      const wands = resolveBundledModPool("Wands")!;
      const res = computeCraftOdds({
        pool: wands,
        ilvl: 82,
        target: "+3 to Level of all Fire Spell Skills",
        lever: "exalt",
        omen: "Omen of Sinistral Exaltation",
      });

      expect(res.hitProbability).toBeGreaterThan(0);
      expect(res.aldurTransformHint).toBeDefined();
      expect(res.aldurTransformHint?.runeName).toBe("Passion of Aldur");
      expect(res.aldurTransformHint?.targetElement).toBe("fire");
      expect(res.aldurTransformHint?.multiplier).toBeCloseTo(3, 1);
      expect(res.aldurTransformHint?.combinedHitProbability).toBeGreaterThan(res.hitProbability * 2.5);
      expect(res.warnings?.some((w) => /Passion of Aldur/.test(w))).toBe(true);
    });
  });

  describe("mdp.ts & ssp.ts: Fortress Sabatons Chronomancy + all 6 Runeforged influence runes", () => {
    it("plans Fortress Sabatons (ilvl 82) with 35% MS, Rarity, Lightning Res, and Skill Effect Duration via Uhtred's Sidereus", () => {
      const pool = resolveBundledModPool("Fortress Sabatons")!;
      expect(pool.itemClass).toBe("Boots (STR/DEX)");

      const defaultPlan = computeCraftPlan({
        pool,
        ilvl: 82,
        targets: [
          "35% increased Movement Speed",
          "#% increased Rarity of Items found",
          "+#% to Lightning Resistance",
          "#% increased Skill Effect Duration",
        ],
        sims: 400,
      });

      expect(defaultPlan.reachable).toBe(true);
      expect(defaultPlan.active_influences).toEqual(["Chronomancy"]);
      expect(defaultPlan.mechanics_used).toContain("rune_influence:Chronomancy");
      expect(defaultPlan.required_crafting_runes?.[0]).toMatchObject({
        runeName: "Uhtred's Sidereus",
        socketBound: true,
        limit: 1,
        costExalted: 120,
      });
      expect(defaultPlan.steps[0]?.action).toMatch(/Socket Uhtred's Sidereus/i);
      expect(defaultPlan.steps[0]?.action).toMatch(/Socket-bound, Limited to: 1/i);
      expect(defaultPlan.steps[0]?.action).toMatch(/Chronomancy/i);
      expect(defaultPlan.steps[0]?.cost_exalted).toBe(120);
      expect(defaultPlan.expected_cost_exalted).toBeGreaterThan(120);

      // Rune price override flows honestly into EV and buy_vs_craft
      const customRuneCost = 500;
      const expensivePlan = computeCraftPlan({
        pool,
        ilvl: 82,
        targets: [
          "35% increased Movement Speed",
          "#% increased Rarity of Items found",
          "+#% to Lightning Resistance",
          "#% increased Skill Effect Duration",
        ],
        sims: 400,
        prices: { runePrices: { "Uhtred's Sidereus": customRuneCost } },
        buy_exalted: customRuneCost + 10,
      });

      expect(expensivePlan.reachable).toBe(true);
      expect(expensivePlan.steps[0]?.cost_exalted).toBe(customRuneCost);
      expect(expensivePlan.expected_cost_exalted!).toBeGreaterThan(defaultPlan.expected_cost_exalted! + 350);
      expect(expensivePlan.buy_instead_of_craft?.craft_ev_exalted).toBe(expensivePlan.expected_cost_exalted);
      expect(expensivePlan.trade_vs_craft).toBe("BUY");
      expect(expensivePlan.shouldBuy).toBe(true);

      // Check glossary / no removed PoE1 items
      const serialized = JSON.stringify(defaultPlan);
      expect(serialized).not.toMatch(BANNED_GLOSSARY_RE);
      expect(serialized).not.toMatch(REMOVED_POE1_RE);
    });

    it("includes runeSetupCostEx and Chronomancy mechanics when calling solveCraftSspMdp directly", () => {
      const pool = resolveBundledModPool("Boots (STR/DEX)")!;
      const directSsp = solveCraftSspMdp({
        pool,
        ilvl: 82,
        targets: ["#% increased Skill Effect Duration"],
      });
      const skipCostSsp = solveCraftSspMdp({
        pool,
        ilvl: 82,
        targets: ["#% increased Skill Effect Duration"],
        skipRuneSetupCost: true,
      });

      expect(directSsp).not.toBeNull();
      expect(skipCostSsp).not.toBeNull();
      expect(directSsp!.activeInfluences).toEqual(["Chronomancy"]);
      expect(directSsp!.mechanicsUsed).toContain("rune_influence:Chronomancy");
      expect(directSsp!.runeSetupCostEx).toBe(120);
      expect(directSsp!.optimalEvEx).toBeCloseTo(skipCostSsp!.optimalEvEx + 120, 4);
    });

    it("auto-activates ALL 6 Runeforged influence runes across their respective bases", () => {
      const cases: Array<{
        base: string;
        target: string;
        influence: string;
        runeName: string;
      }> = [
        {
          base: "Boots (STR/DEX)",
          target: "#% increased Skill Effect Duration",
          influence: "Chronomancy",
          runeName: "Uhtred's Sidereus",
        },
        {
          base: "Body Armours (STR)",
          target: "#% increased Spirit",
          influence: "Soul",
          runeName: "Medved's Tending",
        },
        {
          base: "Helmets (STR)",
          target: "+# to Maximum Rage",
          influence: "Berserking",
          runeName: "Vorana's Carnage",
        },
        {
          base: "Gloves (DEX)",
          target: "#% increased Projectile Damage",
          influence: "Marksman",
          runeName: "Kolr's Hunt",
        },
        {
          base: "Gloves (INT)",
          target: "#% increased Ignite Magnitude",
          influence: "Decay",
          runeName: "Katla's Gloom",
        },
        {
          base: "Two Hand Swords",
          target: "#% increased Explicit Physical Modifier magnitudes",
          influence: "Destruction",
          runeName: "Thrud's Might",
        },
        {
          base: "Wands",
          target: "#% increased Explicit Chaos Modifier magnitudes",
          influence: "Destruction",
          runeName: "Thrud's Might",
        },
      ];

      for (const tc of cases) {
        const pool = resolveBundledModPool(tc.base)!;
        const plan = computeCraftPlan({
          pool,
          ilvl: 82,
          targets: [tc.target],
          sims: 200,
        });

        expect(plan.reachable, `${tc.base} / ${tc.runeName} should be reachable`).toBe(true);
        expect(plan.active_influences).toEqual([tc.influence]);
        expect(plan.mechanics_used).toContain(`rune_influence:${tc.influence}`);
        expect(plan.required_crafting_runes?.some((r) => r.runeName === tc.runeName)).toBe(true);
        expect(plan.steps[0]?.action).toContain(`Socket ${tc.runeName}`);
      }
    });

    it("surfaces conflicts when multiple incompatible Runeforged influences are requested on Gloves", () => {
      const gloves = resolveBundledModPool("Gloves (DEX)")!;
      const plan = computeCraftPlan({
        pool: gloves,
        ilvl: 82,
        targets: ["#% increased Projectile Damage", "#% increased Ignite Magnitude"],
        sims: 200,
      });

      expect(plan.provisional_notes?.some((n) => /1-socket/i.test(n) && /Kolr's Hunt/.test(n) && /Katla's Gloom/.test(n))).toBe(true);
    });

    it("reports insufficient ilvl clearly for Runeforged influence mods below unlock level", () => {
      const boots = resolveBundledModPool("Boots (STR/DEX)")!;
      const plan = computeCraftPlan({
        pool: boots,
        ilvl: 40,
        targets: ["#% increased Skill Effect Duration"],
        sims: 200,
      });

      expect(plan.reachable).toBe(false);
      expect(plan.unreachable_targets?.[0]?.reason).toMatch(/Chronomancy/i);
      expect(plan.unreachable_targets?.[0]?.reason).toMatch(/Uhtred's Sidereus/);
    });
  });

  describe("Serle's Triumph auto-activation & Aldur element-transform strategy notes", () => {
    it("auto-enables Serle's Triumph when 4 suffix-only targets are requested on Boots, with setup step & cost", () => {
      const boots = resolveBundledModPool("Boots (STR/DEX)")!;
      const plan = computeCraftPlan({
        pool: boots,
        ilvl: 82,
        targets: [
          "+#% to Fire Resistance",
          "+#% to Cold Resistance",
          "+#% to Lightning Resistance",
          "#% increased Skill Effect Duration",
        ],
        sims: 200,
      });

      expect(plan.reachable).toBe(true);
      expect(plan.slot_capacity?.max_suffixes).toBe(4);
      expect(plan.mechanics_used).toContain("serle_triumph");
      expect(plan.mechanics_used).toContain("rune_influence:Chronomancy");
      expect(plan.required_crafting_runes?.some((r) => r.runeName === "Serle's Triumph" && r.costExalted === 300)).toBe(true);
      expect(plan.steps.some((s) => /Socket Serle's Triumph/i.test(s.action))).toBe(true);
    });

    it("does NOT auto-enable Serle's Triumph on Rings (incompatible slot)", () => {
      const rings = resolveBundledModPool("Rings")!;
      const plan = computeCraftPlan({
        pool: rings,
        ilvl: 82,
        targets: [
          "+#% to Fire Resistance",
          "+#% to Cold Resistance",
          "+#% to Lightning Resistance",
          "+#% to Chaos Resistance",
        ],
        sims: 200,
      });

      expect(plan.reachable).toBe(false);
      expect(plan.mechanics_used).not.toContain("serle_triumph");
    });

    it("attaches Aldur element-transform strategy note (with multiplier and conflict warning) on Wand/Staff crafts", () => {
      const wands = resolveBundledModPool("Wands")!;
      const singleElem = computeCraftPlan({
        pool: wands,
        ilvl: 82,
        targets: ["+3 to Level of all Fire Spell Skills"],
        sims: 200,
      });
      expect(singleElem.reachable).toBe(true);
      expect(singleElem.aldur_strategy_notes?.length).toBeGreaterThan(0);
      expect(singleElem.aldur_strategy_notes?.[0]).toMatch(/Passion of Aldur/);
      expect(singleElem.aldur_strategy_notes?.[0]).toMatch(/3x|2\.9\d?x|3\.0\d?x/i);

      const multiElem = computeCraftPlan({
        pool: wands,
        ilvl: 82,
        targets: ["+3 to Level of all Fire Spell Skills", "Gain #% of Damage as Extra Cold Damage"],
        sims: 200,
      });
      expect(multiElem.reachable).toBe(true);
      expect(multiElem.aldur_strategy_notes?.some((n) => /overwrite/i.test(n))).toBe(true);
    });
  });

  describe("sweetspot.ts: auto-activates Runeforged influences", () => {
    it("finds ilvl 78 unlock peak for Boots Chronomancy 30% increased Skill Effect Duration", () => {
      const boots = resolveBundledModPool("Boots (STR/DEX)")!;
      const res = computeIlvlSweetspot({
        pool: boots,
        targets: ["30% increased Skill Effect Duration"],
        lever: "exalt",
        omen: "Omen of Dextral Exaltation",
      });

      expect(res.activeInfluences).toEqual(["Chronomancy"]);
      expect(res.requiredRunes).toEqual([
        {
          runeName: "Uhtred's Sidereus",
          influence: "Chronomancy",
          socketBound: true,
          limit: 1,
        },
      ]);
      expect(res.bestIlvl).toBe(78);
      expect(res.bestHitProbability).toBeGreaterThan(0);
      expect(res.curve.find((p) => p.ilvl === 77)?.hitProbability).toBe(0);
      expect(res.curve.find((p) => p.ilvl === 78)?.hitProbability).toBeGreaterThan(0);
      expect(res.notes?.some((n) => /Uhtred's Sidereus/.test(n))).toBe(true);
    });
  });
});
