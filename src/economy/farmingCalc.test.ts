import { describe, expect, it } from "vitest";
import { checkPoe2Copy } from "../knowledge/glossary.js";
import {
  POE2_FARMING_STRATEGIES,
  computeLiveFarmingPlan,
  generateFarmingKit,
  rankFarmingStrategies,
} from "./farming.js";

describe("computeLiveFarmingPlan", () => {
  it("computes baseline EV, hourly profit, and >=10x bankroll across all 7 1.0.1 strategies", () => {
    const plan = computeLiveFarmingPlan();

    expect(plan.patch).toBe("1.0.1");
    expect(plan.divineInEx).toBe(266);
    expect(plan.priceFreshness).toBe("baseline_estimate");
    expect(plan.liveRateKeysMatched).toEqual([]);
    expect(plan.strategies.length).toBe(7);
    expect(plan.waystoneRegexChars).toBe(plan.waystoneRegex.length);
    expect(plan.waystoneRegexChars).toBeGreaterThan(0);
    expect(plan.waystoneRegexChars).toBeLessThanOrEqual(50);

    for (const s of plan.strategies) {
      expect(s.priceFreshness).toBe("baseline_estimate");
      const sumIn = s.inputs.reduce((acc, item) => acc + item.totalDiv, 0);
      const sumOut = s.outputs.reduce((acc, item) => acc + item.totalDiv, 0);
      expect(s.inputCostPerMapDiv).toBeCloseTo(sumIn, 3);
      expect(s.grossDropEvPerMapDiv).toBeCloseTo(sumOut, 3);
      expect(s.netDivPerMap).toBeCloseTo(s.grossDropEvPerMapDiv - s.inputCostPerMapDiv, 3);
      expect(s.effectiveMapsPerHour).toBe(s.baseMapsPerHour);
      expect(s.netDivPerHour).toBeCloseTo(s.netDivPerMap * s.effectiveMapsPerHour, 1);
      expect(s.minBankrollDiv).toBeGreaterThanOrEqual(s.inputCostPerMapDiv * 10 - 0.01);
      expect(s.executionKit.atlasPriorities.length).toBeGreaterThan(0);
      expect(s.executionKit.tabletModsToBuy.length).toBeGreaterThan(0);
      expect(s.executionKit.liquidationChecklist.length).toBeGreaterThan(0);
      expect(s.executionKit.waystoneRegex).toBe(plan.waystoneRegex);
      expect(s.executionKit.waystoneRegexChars).toBe(plan.waystoneRegexChars);
    }
  });

  it("re-ranks strategies dynamically when live Omen prices spike or Tablet costs double", () => {
    const base = computeLiveFarmingPlan();
    const baseRitual = base.strategies.find((s) => s.id === "ritual-omen-hunting")!;
    const baseBreach = base.strategies.find((s) => s.id === "breach-delirium-packsize")!;

    // Case-insensitive Omen spike pushes Ritual to #1 and marks it partial_live
    const spiked = computeLiveFarmingPlan({
      liveRates: {
        "omen of whittling": 25, // huge spike vs ~4.37 baseline
        "breach tablet": 2.5,
        "delirium tablet": 2.5,
      },
    });

    const spikedRitual = spiked.strategies.find((s) => s.id === "ritual-omen-hunting")!;
    const spikedBreach = spiked.strategies.find((s) => s.id === "breach-delirium-packsize")!;

    expect(spiked.priceFreshness).toBe("partial_live");
    expect(spikedRitual.priceFreshness).toBe("partial_live");
    expect(spikedRitual.netDivPerMap).toBeGreaterThan(baseRitual.netDivPerMap + 1.5);
    expect(spikedRitual.netDivPerHour).toBeGreaterThan(baseRitual.netDivPerHour + 15);
    expect(spikedBreach.inputCostPerMapDiv).toBeGreaterThan(baseBreach.inputCostPerMapDiv + 1.2);
    expect(spikedBreach.netDivPerMap).toBeLessThan(baseBreach.netDivPerMap - 1.2);
    expect(spiked.strategies[0]!.id).toBe("ritual-omen-hunting");
    expect(spiked.liveRateKeysMatched).toEqual(
      expect.arrayContaining(["Breach Tablet", "Delirium Tablet", "Omen of Whittling"]),
    );
  });

  it("converts ex-denominated liveRates using divineInEx and detects fully live strategies", () => {
    const plan = computeLiveFarmingPlan({
      strategyIds: ["trial-sekhemas-chaos-rush"],
      liveRatesUnit: "ex",
      divineInEx: 200,
      liveRates: {
        "Djinn Barya": 20, // 0.1 div
        "Soul Core of Azcapa": 400, // 2 div
        "Soul Core of Zalatl": 100, // 0.5 div
        "Soul Core of Tacati": 50, // 0.25 div
        "Exalted Orb": 1, // 0.005 div
      },
    });

    expect(plan.divineInEx).toBe(200);
    expect(plan.divineInExSource).toBe("caller");
    expect(plan.priceFreshness).toBe("live");
    const trial = plan.strategies[0]!;
    expect(trial.priceFreshness).toBe("live");
    expect(trial.inputCostPerMapDiv).toBeCloseTo(0.1, 4);
    // 0.3*2 + 0.8*0.5 + 0.7*0.25 + 15*0.005 = 0.6 + 0.4 + 0.175 + 0.075 = 1.25
    expect(trial.grossDropEvPerMapDiv).toBeCloseTo(1.25, 4);
    expect(trial.netDivPerMap).toBeCloseTo(1.15, 4);
  });

  it("demotes Delirium, Fortress Siege, and Pinnacle Boss Rush for a low-EHP glass cannon", () => {
    const plan = computeLiveFarmingPlan({
      buildProfile: {
        ehp: 4200,
        maxPhysHit: 1900,
        clearSpeed: "medium",
        singleTargetTier: "medium",
      },
    });

    const byId = new Map(plan.strategies.map((s) => [s.id, s]));
    expect(byId.get("breach-delirium-packsize")!.fit).toBe("incompatible");
    expect(byId.get("conquerors-fortress-pinnacle")!.fit).toBe("incompatible");
    expect(byId.get("pinnacle-boss-rush")!.fit).toBe("incompatible");
    expect(byId.get("expedition-logbooks")!.fit).toBe("good");
    expect(byId.get("essence-strongbox-alch-go")!.fit).toBe("good");

    // Recommended strategies always precede demoted strategies in sorted output
    const recommendedIds = new Set(plan.recommended.map((s) => s.id));
    expect(recommendedIds.has("expedition-logbooks")).toBe(true);
    expect(recommendedIds.has("breach-delirium-packsize")).toBe(false);
    expect(plan.demoted.some((s) => s.id === "breach-delirium-packsize")).toBe(true);
    expect(plan.strategies[0]!.fit).toMatch(/^(ideal|good)$/);
    expect(byId.get("conquerors-fortress-pinnacle")!.fitReasons.join(" ")).toMatch(/EHP/i);
  });

  it("demotes Breach + Delirium for a slow clear build and adjusts effectiveMapsPerHour", () => {
    const slowPlan = computeLiveFarmingPlan({
      buildProfile: {
        ehp: 15000,
        maxPhysHit: 6000,
        clearSpeed: "slow",
        singleTargetTier: "low",
      },
    });
    const fastPlan = computeLiveFarmingPlan({
      buildProfile: {
        ehp: 15000,
        maxPhysHit: 6000,
        clearSpeed: "fast",
        singleTargetTier: "high",
      },
    });

    const slowBreach = slowPlan.strategies.find((s) => s.id === "breach-delirium-packsize")!;
    const fastBreach = fastPlan.strategies.find((s) => s.id === "breach-delirium-packsize")!;
    const slowPinnacle = slowPlan.strategies.find((s) => s.id === "pinnacle-boss-rush")!;

    expect(slowBreach.fit).toBe("risky");
    expect(slowBreach.fitReasons.join(" ")).toMatch(/clear speed/i);
    expect(slowPinnacle.fit).toBe("incompatible");
    expect(slowBreach.effectiveMapsPerHour).toBeLessThan(fastBreach.effectiveMapsPerHour);
    expect(fastBreach.fit).toBe("ideal");
    expect(slowPlan.strategies[0]!.fit).toMatch(/^(ideal|good)$/);
  });

  it("flags strategies whose minBankrollDiv exceeds budgetDiv", () => {
    const plan = computeLiveFarmingPlan({
      budgetDiv: 2.0,
    });

    const essence = plan.strategies.find((s) => s.id === "essence-strongbox-alch-go")!;
    const pinnacle = plan.strategies.find((s) => s.id === "pinnacle-boss-rush")!;
    const breach = plan.strategies.find((s) => s.id === "breach-delirium-packsize")!;

    expect(essence.withinBudget).toBe(true);
    expect(essence.fit).toBe("good");
    expect(pinnacle.withinBudget).toBe(false);
    expect(pinnacle.fit).toBe("risky");
    expect(pinnacle.fitReasons.join(" ")).toMatch(/bankroll/i);
    expect(breach.withinBudget).toBe(false);
    expect(breach.fit).toBe("risky");
  });

  it("compiles a <=50-char Waystone regex using quoted ! negation syntax for build profiles", () => {
    const profiles = [
      { ci: true },
      { regenDependent: true },
      { leechDependent: true },
      { ci: true, regenDependent: true, leechDependent: true, brickMods: ["minus max res", "temp chains"] },
      { brickMods: ["ele weakness", "enfeeble"] },
    ];

    for (const profile of profiles) {
      const plan = computeLiveFarmingPlan({ buildProfile: profile });
      expect(plan.waystoneRegex.length).toBeGreaterThan(0);
      expect(plan.waystoneRegex.length).toBeLessThanOrEqual(50);
      expect(plan.waystoneRegexChars).toBe(plan.waystoneRegex.length);
      // Must use `"!..."` (bang inside quotes), NEVER `!"..."`
      expect(plan.waystoneRegex).toMatch(/^"![^"]+"$/);
      expect(plan.waystoneRegex).not.toContain('!"');
    }

    const ciPlan = computeLiveFarmingPlan({ buildProfile: { ci: true } });
    // ele_pen ("tes"), extra_chaos ("a ch"), less_recovery ("f l")
    expect(ciPlan.waystoneRegex).toContain("tes");
    expect(ciPlan.waystoneRegex).toContain("a ch");
    expect(ciPlan.waystoneRegex).toContain("f l");
  });

  it("passes PoE 2 player-natural glossary checks on all generated copy", () => {
    const plan = computeLiveFarmingPlan({
      budgetDiv: 1.5,
      atlasPoints: 20,
      buildProfile: { ehp: 5000, maxPhysHit: 2000, clearSpeed: "slow", singleTargetTier: "low", ci: true },
    });

    for (const s of plan.strategies) {
      const copy = [
        s.name,
        s.summary,
        ...s.fitReasons,
        ...s.executionKit.atlasPriorities,
        ...s.executionKit.tabletModsToBuy,
        ...s.executionKit.liquidationChecklist,
      ].join("\n");
      const check = checkPoe2Copy(copy);
      expect(check, `Glossary issues in ${s.id}: ${JSON.stringify(check.issues)}`).toEqual({
        ok: true,
        issues: [],
      });
    }
  });

  it("keeps existing strategy and farmingKit exports accessible from src/economy/farming.ts", () => {
    expect(POE2_FARMING_STRATEGIES.length).toBeGreaterThanOrEqual(6);
    expect(rankFarmingStrategies().strategies.length).toBeGreaterThan(0);
    expect(generateFarmingKit({ strategy: "breach" }).preset).toBe("breach");
  });
});
