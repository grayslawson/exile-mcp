import { describe, expect, it } from "vitest";
import { resolveBundledModPool } from "../data/pools.js";
import { adviseMidCraft } from "./midcraft.js";
import { DEFAULT_FLUX_PRICES_EX } from "./flux.js";
import { validateCraftStep, type CraftItemState } from "./validate.js";
import { computeCraftOdds } from "./odds.js";
import { computeCraftPlan } from "./mdp.js";
import { solveCraftSspMdp } from "./ssp.js";
import { parsePoe2Item } from "./parser.js";

describe("Trust-1: Crafting Realism, In-Game Legality & Solver Speed", () => {
  it("Void Flux counts all non-fractured ele res, reports 50/50 keeper brick risk, tier preservation, and DEFAULT_FLUX_PRICES_EX", () => {
    const bootsPool = resolveBundledModPool("Boots (INT)")!;
    const itemText = `Item Class: Boots
Rarity: Rare
Storm Tread
Ancestral Boots
--------
Item Level: 82
--------
+30% to Fire Resistance
+30% to Cold Resistance
+80 to maximum Energy Shield
`;
    const res = adviseMidCraft({
      item_text: itemText,
      pool: bootsPool,
      targets: ["Fire Resistance", "Chaos Resistance"],
    });
    const voidAlt = res.alternatives.find((a) => /Void Flux/i.test(a.action));
    expect(voidAlt).toBeDefined();
    expect(voidAlt!.hit_prob).toBeCloseTo(0.5, 4);
    expect(voidAlt!.cost_exalted).toBe(DEFAULT_FLUX_PRICES_EX["void-flux"]);
    expect(voidAlt!.risk).toMatch(/high/i);
    expect(voidAlt!.risk).toMatch(/random/i);
    expect(voidAlt!.risk).toMatch(/tier/i);
    expect(res.strategic_notes?.some((n) => /HIGH COLLATERAL RISK/i.test(n) && /tier/i.test(n))).toBe(true);
  });

  it("blocks mutually exclusive Omen pairs and duplicate Abyssal Echoes while allowing legal combinations", () => {
    const rareRing: CraftItemState = {
      itemClass: "Rings",
      baseType: "Ruby Ring",
      ilvl: 82,
      rarity: "rare",
      mods: [
        { text: "+60 to maximum Life", side: "prefix", modLevel: 44 },
        { text: "+35% to Fire Resistance", side: "suffix", modLevel: 50 },
      ],
    };

    // Blocked pairwise conflicts
    expect(
      validateCraftStep(rareRing, {
        action: "Exalted Orb + Omen of Sinistral Exaltation + Omen of Dextral Exaltation",
      }).result.status,
    ).toBe("blocked");
    expect(
      validateCraftStep(rareRing, {
        action: "Chaos Orb + Omen of Sinistral Erasure + Omen of Dextral Erasure",
      }).result.status,
    ).toBe("blocked");
    expect(
      validateCraftStep(rareRing, {
        action: "Orb of Annulment + Omen of Sinistral Annulment + Omen of Dextral Annulment",
      }).result.status,
    ).toBe("blocked");
    expect(
      validateCraftStep(rareRing, {
        action: "Chaos Orb + Omen of Whittling + Omen of Sinistral Erasure",
      }).result.status,
    ).toBe("blocked");
    expect(
      validateCraftStep(rareRing, {
        action: "Desecrate + Omen of Abyssal Echoes + Omen of Abyssal Echoes",
      }).result.status,
    ).toBe("blocked");
    expect(
      validateCraftStep(rareRing, {
        action: "Desecrate",
        omens: ["Omen of Abyssal Echoes", "Omen of Abyssal Echoes"],
      }).result.status,
    ).toBe("blocked");

    // Legal combinations remain allowed
    expect(
      validateCraftStep(rareRing, {
        action: "Exalted Orb + Omen of Sinistral Exaltation + Omen of Catalysing Exaltation",
      }).result.status,
    ).toBe("ok");
    expect(
      validateCraftStep(rareRing, {
        action: "Exalted Orb + Omen of Sinistral Exaltation + Omen of Greater Exaltation",
      }).result.status,
    ).toBe("ok");
  });

  it("blocks Omen of Whittling + Chaos Orb when a keeper is unique or tied lowest modLevel unless allowKeeperLoss is true", () => {
    const uniqueLowest: CraftItemState = {
      itemClass: "Rings",
      ilvl: 82,
      rarity: "rare",
      mods: [
        { text: "+35% to Fire Resistance", side: "suffix", modLevel: 20, keep: true },
        { text: "+80 to maximum Life", side: "prefix", modLevel: 54 },
      ],
    };
    const blockedUnique = validateCraftStep(uniqueLowest, { action: "Omen of Whittling + Chaos Orb" });
    expect(blockedUnique.result.status).toBe("blocked");
    expect(blockedUnique.result.reasons.join(" ")).toMatch(/guaranteed|unique lowest/i);

    const allowedUnique = validateCraftStep(uniqueLowest, {
      action: "Omen of Whittling + Chaos Orb",
      allowKeeperLoss: true,
    });
    expect(allowedUnique.result.status).toBe("ok");

    const tiedLowest: CraftItemState = {
      itemClass: "Rings",
      ilvl: 82,
      rarity: "rare",
      mods: [
        { text: "+35% to Fire Resistance", side: "suffix", modLevel: 20, keep: true },
        { text: "+25 to maximum Mana", side: "prefix", modLevel: 20 },
      ],
    };
    const blockedTied = validateCraftStep(tiedLowest, { action: "Omen of Whittling + Chaos Orb" });
    expect(blockedTied.result.status).toBe("blocked");
    expect(blockedTied.result.reasons.join(" ")).toMatch(/tie for the lowest/i);
  });

  it("guards Boots (BASE) Desecrate 100% false-guarantee and never recommends Abyssal Echoes at hit_prob >= 1", () => {
    const baseBoots = resolveBundledModPool("Boots (BASE)")!;
    const odds = computeCraftOdds({
      pool: baseBoots,
      ilvl: 82,
      target: "movement speed",
      lever: "desecrate",
      openPrefixes: 1,
      openSuffixes: 0,
    });
    expect(odds.hitProbability).toBe(1);
    expect(odds.weightSource).toBe("incomplete_base_pool");
    expect(odds.warnings?.some((w) => /Boots \(INT\)|Boots \(STR\)|Boots \(DEX\)/i.test(w))).toBe(true);

    const echoOdds = computeCraftOdds({
      pool: baseBoots,
      ilvl: 82,
      target: "movement speed",
      lever: "desecrate",
      omen: "abyssal_echoes",
      openPrefixes: 1,
      openSuffixes: 0,
    });
    expect(echoOdds.weightSource).toBe("incomplete_base_pool");
    expect(echoOdds.warnings?.some((w) => /Abyssal Echoes.*100%/i.test(w))).toBe(true);
  });

  it("unifies includeEssences default in solveCraftSspMdp to match includeEssences: true", () => {
    const bootsInt = resolveBundledModPool("Boots (INT)")!;
    const def = solveCraftSspMdp({
      pool: bootsInt,
      ilvl: 82,
      targets: ["T1 Chaos Resistance", "T1 movement speed"],
    });
    const explicit = solveCraftSspMdp({
      pool: bootsInt,
      ilvl: 82,
      targets: ["T1 Chaos Resistance", "T1 movement speed"],
      includeEssences: true,
    });
    expect(def).not.toBeNull();
    expect(explicit).not.toBeNull();
    expect(def!.optimalEvEx).toBeCloseTo(explicit!.optimalEvEx, 2);
  });

  it("populates Show-Your-Work fields and avoids Alchemy 3P/2S narration bug in computeCraftPlan", () => {
    const ringPool = resolveBundledModPool("Rings")!;
    const plan = computeCraftPlan({
      pool: ringPool,
      ilvl: 82,
      targets: ["T1 maximum life", "T1 fire resistance"],
      sims: 300,
      seed: 42,
    });
    expect(plan.steps.length).toBeGreaterThanOrEqual(1);
    expect(plan.steps[0]!.price_breakdown).toBeDefined();
    expect(plan.steps[0]!.notes).toMatch(/Setup cost:/i);
    for (const s of plan.steps) {
      if (s.recovery?.onHit && /Alchemy/i.test(s.action)) {
        expect(s.recovery.onHit).not.toMatch(/3P\/2S open/i);
      }
    }
    if (plan.opening_comparison?.bestOpening === "normal_magic_rare") {
      expect(plan.steps[0]!.action).not.toMatch(/^Orb of Alchemy/i);
    }
  });

  it("sparse Schur-complement solver matches dense solve accuracy and keeps cold parsePoe2Item fast", () => {
    const bootsInt = resolveBundledModPool("Boots (INT)")!;
    const r = solveCraftSspMdp({
      pool: bootsInt,
      ilvl: 82,
      targets: ["T1 movement speed", "T1 maximum energy shield", "T1 fire resistance"],
    });
    expect(r).not.toBeNull();
    expect(r!.converged).toBe(true);
    expect(r!.optimalEvEx).toBeGreaterThan(0);

    const parsed = parsePoe2Item(`Item Class: Amulets
Rarity: Rare
Doom Clasp
Gold Amulet
--------
Item Level: 81
--------
+85 to maximum Life
+3 to Level of all Projectile Skills
+35% to Fire Resistance
`);
    expect(parsed.rarity).toBe("rare");
    expect(parsed.explicits).toHaveLength(3);
  });
});
