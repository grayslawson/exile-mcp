import { describe, expect, it } from "vitest";
import { checkPoe2Copy } from "../knowledge/glossary.js";
import type { ParsedPobBuild } from "../pob/parser.js";
import { evaluateJointCart, type CartCandidate } from "./jointCart.js";
import { compareSemiFinishedVsFinished, HONEST_CRAFT_EV_CAVEAT } from "./semiFinished.js";

function makeMockBuild(stats: Record<string, number>): ParsedPobBuild {
  return {
    className: "Ranger",
    ascendancy: "Deadeye",
    level: 90,
    mainSkill: "Lightning Arrow",
    stats,
    config: {},
    items: [],
    skillGroups: [],
    passiveNodeIds: [],
  };
}

describe("jointCart (evaluateJointCart)", () => {
  it("picks a valid 2-item Helmet+Ring pair that keeps Fire Res capped over a higher-DPS solo Helmet that breaks cap", () => {
    const build = makeMockBuild({
      FireResist: 75,
      FireResistOverCap: 5, // 80 uncapped fire res
      ColdResist: 75,
      ColdResistOverCap: 20,
      LightningResist: 75,
      LightningResistOverCap: 20,
      ChaosResist: 25,
      Life: 2400,
      Str: 110,
      Dex: 200,
      Int: 90,
      ReqStr: 100,
      ReqDex: 150,
      ReqInt: 80,
      Spirit: 100,
      SpiritUnreserved: 20,
    });

    const candidatesBySlot: Record<string, CartCandidate[]> = {
      Helmet: [
        {
          id: "helm-greedy-dps",
          label: "Greedy DPS Helm (+28% DPS, -30% Fire Res)",
          slot: "Helmet",
          priceDiv: 4,
          deltaDpsPct: 28,
          deltaEhpPct: 2,
          deltaFireRes: -30, // drops fire res to 50% (<75%) even with +15% ring -> 65% (<75%)
        },
        {
          id: "helm-balanced",
          label: "Balanced Crit Helm (+20% DPS, -20% Fire Res)",
          slot: "Helmet",
          priceDiv: 3,
          deltaDpsPct: 20,
          deltaEhpPct: 4,
          deltaFireRes: -20, // drops fire res to 60%, rescued by ring (+18% -> 78%)
        },
      ],
      "Ring 1": [
        {
          id: "ring-fire-fix",
          label: "Fire Res Ring (+5% DPS, +18% Fire Res)",
          slot: "Ring 1",
          priceDiv: 2,
          deltaDpsPct: 5,
          deltaEhpPct: 3,
          deltaFireRes: 18,
        },
      ],
    };

    const res = evaluateJointCart({
      build,
      candidatesBySlot,
      budgetDiv: 6,
      goal: "dps",
    });

    expect(res.carts.length).toBeGreaterThan(0);
    const top = res.carts[0]!;
    expect(top.feasible).toBe(true);
    expect(top.violations).toEqual([]);
    expect(top.items.map((i) => i.id).sort()).toEqual(["helm-balanced", "ring-fire-fix"]);
    expect(top.totalDiv).toBe(5);
    expect(top.netDeltas.fireRes).toBe(-2); // 80 - 2 = 78 >= 75

    // Verify the greedy solo helmet is demoted below the feasible pair
    const greedySolo = res.carts.find(
      (c) => c.items.length === 1 && c.items[0]!.id === "helm-greedy-dps",
    );
    expect(greedySolo).toBeDefined();
    expect(greedySolo!.feasible).toBe(false);
    expect(greedySolo!.violations.some((v) => /Fire Resistance/i.test(v))).toBe(true);
  });

  it("computes safe topological equip order when Gloves require Str from a new Ring first", () => {
    const build = makeMockBuild({
      FireResist: 75,
      ColdResist: 75,
      LightningResist: 75,
      ChaosResist: 10,
      Life: 2200,
      Str: 100,
      Dex: 140,
      Int: 80,
      ReqStr: 100,
      ReqDex: 100,
      ReqInt: 60,
      Spirit: 100,
      SpiritUnreserved: 10,
    });

    const candidatesBySlot: Record<string, CartCandidate[]> = {
      // Put Gloves first in input order so naive ordering would fail
      Gloves: [
        {
          id: "gloves-high-str-req",
          label: "Titan Gauntlets (+14% DPS, req 125 Str)",
          slot: "Gloves",
          priceDiv: 2,
          deltaDpsPct: 14,
          deltaEhpPct: 6,
          reqStr: 125,
        },
      ],
      "Ring 1": [
        {
          id: "ring-str-provider",
          label: "Strength Ruby Ring (+4% DPS, +30 Str)",
          slot: "Ring 1",
          priceDiv: 1.5,
          deltaDpsPct: 4,
          deltaEhpPct: 2,
          deltaStr: 30,
          reqStr: 0,
        },
      ],
    };

    const res = evaluateJointCart({
      build,
      candidatesBySlot,
      budgetDiv: 5,
      goal: "balanced",
    });

    const best = res.carts[0]!;
    expect(best.feasible).toBe(true);
    expect(best.needs_temp_attribute_bridge).toBe(false);
    expect(best.equipOrder).toEqual([
      {
        step: 1,
        slot: "Ring 1",
        label: "Strength Ruby Ring (+4% DPS, +30 Str)",
        id: "ring-str-provider",
      },
      {
        step: 2,
        slot: "Gloves",
        label: "Titan Gauntlets (+14% DPS, req 125 Str)",
        id: "gloves-high-str-req",
      },
    ]);
  });

  it("flags needs_temp_attribute_bridge: true when mutual/cyclic attribute requirements cannot be equipped without a temporary bridge", () => {
    const build = makeMockBuild({
      FireResist: 75,
      ColdResist: 75,
      LightningResist: 75,
      ChaosResist: 15,
      Life: 2500,
      Str: 100,
      Dex: 120,
      Int: 100,
      ReqStr: 100,
      ReqDex: 100,
      ReqInt: 80,
      Spirit: 100,
      SpiritUnreserved: 20,
    });

    const candidatesBySlot: Record<string, CartCandidate[]> = {
      Helmet: [
        {
          id: "helm-cycle",
          label: "Warlord Helm (+12% DPS, +25 Str, req 115 Str)",
          slot: "Helmet",
          priceDiv: 2,
          deltaDpsPct: 12,
          deltaEhpPct: 5,
          deltaStr: 25,
          reqStr: 115,
        },
      ],
      Gloves: [
        {
          id: "gloves-cycle",
          label: "Warlord Gloves (+12% DPS, +25 Str, req 115 Str)",
          slot: "Gloves",
          priceDiv: 2,
          deltaDpsPct: 12,
          deltaEhpPct: 5,
          deltaStr: 25,
          reqStr: 115,
        },
      ],
    };

    const res = evaluateJointCart({
      build,
      candidatesBySlot,
      budgetDiv: 5,
      goal: "dps",
    });

    // The 2-item pair reaches 150 Str >= 115 Str, so it is feasible in final state,
    // but neither item can be equipped first from 100 Str without a temp attribute bridge.
    const pairCart = res.carts.find((c) => c.items.length === 2)!;
    expect(pairCart).toBeDefined();
    expect(pairCart.feasible).toBe(true);
    expect(pairCart.needs_temp_attribute_bridge).toBe(true);
    expect(pairCart.equipOrder).toHaveLength(2);
  });

  it("respects budgetDiv, skips priceDiv: null, checks Spirit headroom and negative Chaos Res, and runs <50ms for 6x10", () => {
    const build = makeMockBuild({
      FireResist: 75,
      ColdResist: 75,
      LightningResist: 75,
      ChaosResist: 5,
      Life: 2000,
      Str: 120,
      Dex: 120,
      Int: 120,
      ReqStr: 100,
      ReqDex: 100,
      ReqInt: 100,
      Spirit: 100,
      SpiritUnreserved: 10,
    });

    const filtered = evaluateJointCart({
      build,
      budgetDiv: 3,
      candidatesBySlot: {
        Amulet: [
          {
            id: "ammy-unpriced",
            label: "Unpriced Mirror Amulet",
            slot: "Amulet",
            priceDiv: null,
            deltaDpsPct: 99,
          },
          {
            id: "ammy-overbudget",
            label: "Expensive Amulet",
            slot: "Amulet",
            priceDiv: 5,
            deltaDpsPct: 40,
          },
          {
            id: "ammy-spirit-break",
            label: "Spirit-Breaking Amulet (-25 Spirit)",
            slot: "Amulet",
            priceDiv: 2,
            deltaDpsPct: 30,
            deltaSpirit: -25, // 10 - 25 = -15 unreserved
          },
          {
            id: "ammy-chaos-break",
            label: "Chaos-Breaking Amulet (-15% Chaos Res)",
            slot: "Amulet",
            priceDiv: 2,
            deltaDpsPct: 25,
            deltaChaosRes: -15, // 5 - 15 = -10 < 0
          },
          {
            id: "ammy-valid",
            label: "Clean Upgrade Amulet (+12% DPS, +15 Spirit)",
            slot: "Amulet",
            priceDiv: 2.5,
            deltaDpsPct: 12,
            deltaEhpPct: 4,
            deltaSpirit: 15,
          },
        ],
      },
    });

    expect(filtered.warnings.some((w) => /unpriced/i.test(w))).toBe(true);
    expect(filtered.carts.some((c) => c.items.some((i) => i.id === "ammy-unpriced"))).toBe(false);
    expect(filtered.carts.some((c) => c.items.some((i) => i.id === "ammy-overbudget"))).toBe(false);
    expect(filtered.carts[0]!.feasible).toBe(true);
    expect(filtered.carts[0]!.items[0]!.id).toBe("ammy-valid");

    const spiritBroken = filtered.carts.find((c) => c.items[0]!.id === "ammy-spirit-break");
    expect(spiritBroken?.feasible).toBe(false);
    expect(spiritBroken?.violations.some((v) => /Spirit headroom/i.test(v))).toBe(true);

    const chaosBroken = filtered.carts.find((c) => c.items[0]!.id === "ammy-chaos-break");
    expect(chaosBroken?.feasible).toBe(false);
    expect(chaosBroken?.violations.some((v) => /Chaos Resistance negative/i.test(v))).toBe(true);

    // Performance check: 6 slots x 10 candidates
    const sixByTen: Record<string, CartCandidate[]> = {};
    const slotNames = ["Helmet", "Body Armour", "Gloves", "Boots", "Ring 1", "Amulet"];
    for (const s of slotNames) {
      sixByTen[s] = Array.from({ length: 10 }, (_, idx) => ({
        id: `${s}-${idx}`,
        label: `${s} Option ${idx}`,
        slot: s,
        priceDiv: 0.5 + idx * 0.4,
        deltaDpsPct: 2 + idx * 1.8,
        deltaEhpPct: 1 + ((idx * 3) % 7),
        deltaFireRes: idx % 3 === 0 ? 12 : -5,
        deltaColdRes: idx % 2 === 0 ? 8 : -3,
        deltaStr: idx % 4 === 0 ? 15 : 0,
      }));
    }
    const t0 = performance.now();
    const perfRes = evaluateJointCart({
      build,
      candidatesBySlot: sixByTen,
      budgetDiv: 10,
      goal: "balanced",
      maxCarts: 5,
    });
    const elapsedMs = performance.now() - t0;
    expect(perfRes.carts.length).toBeGreaterThan(0);
    expect(perfRes.carts[0]!.feasible).toBe(true);
    expect(elapsedMs).toBeLessThan(50);
  });

  it("warns on low Chaos Res (<50%) for endgame non-CI ES builds (ES > 500)", () => {
    const esBuild = makeMockBuild({
      FireResist: 75,
      ColdResist: 75,
      LightningResist: 75,
      ChaosResist: 20,
      Life: 1800,
      EnergyShield: 2200,
      Str: 100,
      Dex: 100,
      Int: 180,
      Spirit: 100,
      SpiritUnreserved: 20,
    });

    const res = evaluateJointCart({
      build: esBuild,
      budgetDiv: 5,
      candidatesBySlot: {
        "Ring 1": [
          { id: "r1", label: "ES Ring", slot: "Ring 1", priceDiv: 2, deltaDpsPct: 5, deltaEhpPct: 10 },
        ],
      },
    });
    expect(res.carts[0]!.feasible).toBe(true);
    expect(res.carts[0]!.warnings?.some((w) => /Low Chaos Resistance.*20%.*2200 ES/i.test(w))).toBe(true);
    expect(res.warnings.some((w) => /Low Chaos Resistance/i.test(w))).toBe(true);
  });
});

describe("semiFinished (compareSemiFinishedVsFinished)", () => {
  it("compares Magic 35% MS + 42% Cold Res Sekhema Sandals (finished via Greater Essence of Insulation) vs expensive finished rare pair and returns buy_and_finish", () => {
    const magicSandals = `Item Class: Boots
Rarity: Magic
Swift Sekhema Sandals of the Yeti
--------
Item Level: 82
--------
35% increased Movement Speed
+42% to Cold Resistance`;

    const res = compareSemiFinishedVsFinished({
      finishedListings: [
        {
          id: "fin-1",
          label: "Finished Rare Sekhema Sandals (35% MS + 42% Cold Res + 33% Fire Res)",
          priceEx: 420,
          url: "https://www.pathofexile.com/trade2/search/poe2/Standard/fin1",
        },
      ],
      semiFinishedListings: [
        {
          id: "semi-1",
          label: "Magic 35% MS + 42% Cold Res Sekhema Sandals",
          priceEx: 80,
          rawText: magicSandals,
          url: "https://www.pathofexile.com/trade2/search/poe2/Standard/semi1",
        },
      ],
      targets: ["35% Movement Speed", "Cold Resistance", "Fire Resistance"],
      exPerDiv: 200,
      prices: {
        greaterEssenceEx: 5,
      },
    });

    expect(res.skipped).toEqual([]);
    expect(res.verdict).toBe("buy_and_finish");
    expect(res.caveats).toContain(HONEST_CRAFT_EV_CAVEAT);
    expect(res.bestSemiFinished).not.toBeNull();
    expect(res.bestFinished).not.toBeNull();

    const semi = res.bestSemiFinished!;
    expect(semi.matchedTargets).toEqual(["35% Movement Speed", "Cold Resistance"]);
    expect(semi.missingTargets).toEqual(["Fire Resistance"]);
    expect(semi.recommendedNextStep).toMatch(/Greater Essence of Insulation/i);
    expect(semi.hitProb).toBe(1);
    expect(semi.finishEvEx).toBe(5);
    expect(semi.totalExpectedEx).toBe(85); // 80 + 5

    expect(res.ranked[0]!.id).toBe("semi-1");
    expect(res.ranked[1]!.id).toBe("fin-1");
    expect(res.savingsEx).toBe(335); // 420 - 85
    expect(res.savingsPct).toBeCloseTo(79.8, 1);

    // Ensure generated caveats & copy follow PoE2 glossary rules
    for (const c of [...res.caveats, ...semi.caveats]) {
      expect(checkPoe2Copy(c).ok).toBe(true);
    }
  });

  it("handles unparseable text, unknown mod pool, corrupted items, and unreachable ilvl bases in skipped without crashing", () => {
    const res = compareSemiFinishedVsFinished({
      finishedListings: [
        {
          id: "fin-ok",
          label: "Finished Boots (35% MS + 35% Fire Res)",
          priceEx: 120,
        },
      ],
      semiFinishedListings: [
        {
          id: "bad-empty",
          label: "Empty Listing",
          priceEx: 10,
          rawText: "   ",
        },
        {
          id: "bad-garbage",
          label: "Unparseable Text",
          priceEx: 15,
          rawText: "totally not a real poe2 item base at all xyzzy123",
        },
        {
          id: "bad-corrupted",
          label: "Corrupted Magic Boots",
          priceEx: 20,
          rawText: `Item Class: Boots
Rarity: Magic
Sekhema Sandals
--------
Item Level: 82
--------
35% increased Movement Speed
--------
Corrupted`,
        },
        {
          id: "bad-ilvl",
          label: "Low ilvl Boots (cannot hit 35% MS)",
          priceEx: 5,
          rawText: `Item Class: Boots
Rarity: Magic
Sekhema Sandals
--------
Item Level: 10
--------
+12% to Cold Resistance`,
        },
      ],
      targets: ["35% Movement Speed", "Cold Resistance", "Fire Resistance"],
    });

    expect(res.skipped).toHaveLength(4);
    expect(res.skipped.map((s) => s.id)).toEqual([
      "bad-empty",
      "bad-garbage",
      "bad-corrupted",
      "bad-ilvl",
    ]);
    expect(res.verdict).toBe("buy_finished");
    expect(res.ranked).toHaveLength(1);
    expect(res.ranked[0]!.id).toBe("fin-ok");
  });

  it("returns buy_finished when finished listing is cheaper than semi-finished + craft EV, and handles Normal bases", () => {
    const normalSandals = `Item Class: Boots
Rarity: Normal
Sekhema Sandals
--------
Item Level: 82`;

    const res = compareSemiFinishedVsFinished({
      finishedListings: [
        {
          id: "fin-cheap",
          label: "Bargain Finished Rare Sekhema Sandals",
          priceEx: 40,
        },
      ],
      semiFinishedListings: [
        {
          id: "semi-normal",
          label: "Blank ilvl 82 Sekhema Sandals",
          priceEx: 35,
          rawText: normalSandals,
        },
      ],
      targets: ["35% Movement Speed", "Fire Resistance"],
      exPerDiv: 200,
    });

    expect(res.skipped).toEqual([]);
    expect(res.verdict).toBe("buy_finished");
    expect(res.bestFinished!.totalExpectedEx).toBe(40);
    expect(res.bestSemiFinished!.finishEvEx).toBeGreaterThan(5);
    expect(res.bestSemiFinished!.totalExpectedEx).toBeGreaterThan(40);
    expect(res.savingsEx).toBeGreaterThan(0);
    expect(res.ranked[0]!.id).toBe("fin-cheap");
  });

  it("returns tie when finished and semi-finished totalExpectedEx are within the tie band", () => {
    const magicBoots = `Item Class: Boots
Rarity: Magic
Swift Sekhema Sandals of the Yeti
--------
Item Level: 82
--------
35% increased Movement Speed
+42% to Cold Resistance`;

    const res = compareSemiFinishedVsFinished({
      finishedListings: [
        {
          id: "fin-1",
          label: "Finished Sandals",
          priceEx: 85,
        },
      ],
      semiFinishedListings: [
        {
          id: "semi-1",
          label: "Magic Sandals",
          priceEx: 80,
          rawText: magicBoots,
        },
      ],
      targets: ["35% Movement Speed", "Cold Resistance", "Fire Resistance"],
      prices: { greaterEssenceEx: 5 },
    });

    expect(res.verdict).toBe("tie");
    expect(res.savingsEx).toBe(0);
    expect(res.savingsPct).toBe(0);
  });

  it("sums independent per-target EV when multiple target mods are missing instead of only counting the first step", () => {
    const magicBoots = `Item Class: Boots
Rarity: Magic
Swift Sekhema Sandals
--------
Item Level: 82
--------
35% increased Movement Speed`;

    const oneMissing = compareSemiFinishedVsFinished({
      finishedListings: [{ id: "fin", label: "Finished", priceEx: 500 }],
      semiFinishedListings: [{ id: "semi", label: "Magic Boots", priceEx: 10, rawText: magicBoots }],
      targets: ["35% Movement Speed", "Fire Resistance"],
      prices: { greaterEssenceEx: 5 },
    });
    const twoMissing = compareSemiFinishedVsFinished({
      finishedListings: [{ id: "fin", label: "Finished", priceEx: 500 }],
      semiFinishedListings: [{ id: "semi", label: "Magic Boots", priceEx: 10, rawText: magicBoots }],
      targets: ["35% Movement Speed", "Fire Resistance", "Cold Resistance"],
      prices: { greaterEssenceEx: 5 },
    });

    expect(oneMissing.bestSemiFinished?.missingTargets).toHaveLength(1);
    expect(twoMissing.bestSemiFinished?.missingTargets).toHaveLength(2);
    expect(twoMissing.bestSemiFinished!.finishEvEx).toBeGreaterThan(oneMissing.bestSemiFinished!.finishEvEx);
    expect(
      twoMissing.bestSemiFinished!.caveats.some((c) => /lower bound/i.test(c) && /2 target mods/i.test(c)),
    ).toBe(true);
  });

  it("skips a semi-finished listing when a secondary missing target is unreachable", () => {
    const lowIlvlBoots = `Item Class: Boots
Rarity: Magic
Sekhema Sandals
--------
Item Level: 10
--------
+12% to Cold Resistance`;

    const res = compareSemiFinishedVsFinished({
      finishedListings: [{ id: "fin", label: "Finished", priceEx: 200 }],
      semiFinishedListings: [{ id: "semi-bad-2nd", label: "Low ilvl", priceEx: 5, rawText: lowIlvlBoots }],
      targets: ["Fire Resistance", "35% Movement Speed"],
    });

    expect(res.bestSemiFinished).toBeNull();
    expect(res.skipped.some((s) => s.id === "semi-bad-2nd")).toBe(true);
  });

  it("reports explicit jointCart statuses and prevents duplicate listing IDs across Ring 1 and Ring 2", () => {
    const build = makeMockBuild({
      FireResist: 75,
      ColdResist: 75,
      LightningResist: 75,
      ChaosResist: 20,
      Life: 2400,
      Str: 120,
      Dex: 120,
      Int: 120,
      Spirit: 100,
      SpiritUnreserved: 20,
    });

    expect(evaluateJointCart({ build, candidatesBySlot: {}, budgetDiv: 5 }).status).toBe("empty");
    expect(
      evaluateJointCart({
        build,
        candidatesBySlot: {
          "Ring 1": [{ id: "u1", label: "Unpriced", slot: "Ring 1", priceDiv: null }],
        },
        budgetDiv: 5,
      }).status,
    ).toBe("unmeasured");
    expect(
      evaluateJointCart({
        build,
        candidatesBySlot: {
          "Ring 1": [{ id: "e1", label: "Expensive", slot: "Ring 1", priceDiv: 99 }],
        },
        budgetDiv: 5,
      }).status,
    ).toBe("not_found");

    const dupRes = evaluateJointCart({
      build,
      budgetDiv: 10,
      candidatesBySlot: {
        "Ring 1": [{ id: "listing-dup", label: "Shared Listing", slot: "Ring 1", priceDiv: 2, deltaDpsPct: 10 }],
        "Ring 2": [
          { id: "listing-dup", label: "Shared Listing", slot: "Ring 2", priceDiv: 2, deltaDpsPct: 10 },
          { id: "listing-unique", label: "Other Ring", slot: "Ring 2", priceDiv: 3, deltaDpsPct: 8 },
        ],
      },
    });
    expect(dupRes.status).toBe("feasible");
    expect(dupRes.warnings.some((w) => /duplicate listing ID/i.test(w))).toBe(true);
    for (const cart of dupRes.carts) {
      const ids = cart.items.map((i) => i.id);
      expect(new Set(ids).size).toBe(ids.length);
    }
    const twoItemCart = dupRes.carts.find((c) => c.items.length === 2);
    expect(twoItemCart?.items.map((i) => i.id).sort()).toEqual(["listing-dup", "listing-unique"]);
  });
});
