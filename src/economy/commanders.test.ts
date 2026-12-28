import { describe, expect, it } from "vitest";
import { planCommanderDispatch } from "./commanders.js";

describe("planCommanderDispatch", () => {
  it("scales troop tiers cleanly (standard < veteran < elite) at default commanderPower = 75", () => {
    const std = planCommanderDispatch({
      waystoneTier: 14,
      waystoneMods: 5,
      tabletCount: 1,
      inputCostEx: 10,
      troopTier: "standard",
    });
    const vet = planCommanderDispatch({
      waystoneTier: 14,
      waystoneMods: 5,
      tabletCount: 1,
      inputCostEx: 10,
      troopTier: "veteran",
    });
    const elite = planCommanderDispatch({
      waystoneTier: 14,
      waystoneMods: 5,
      tabletCount: 1,
      inputCostEx: 10,
      troopTier: "elite",
    });

    expect(vet.estimatedSuccessRate).toBeGreaterThan(std.estimatedSuccessRate);
    expect(elite.estimatedSuccessRate).toBeGreaterThan(vet.estimatedSuccessRate);
    expect(vet.expectedReturnExPerMap).toBeGreaterThan(std.expectedReturnExPerMap);
    expect(elite.expectedReturnExPerMap).toBeGreaterThan(vet.expectedReturnExPerMap);
  });

  it("keeps logistic estimatedSuccessRate bounded within [0.05, 0.99]", () => {
    const floorCase = planCommanderDispatch({
      waystoneTier: 16,
      waystoneMods: 8,
      hasLethalHazards: true,
      tabletCount: 3,
      commanderPower: 1,
      troopTier: "standard",
      inputCostEx: 5,
    });
    expect(floorCase.estimatedSuccessRate).toBe(0.05);

    const ceilCase = planCommanderDispatch({
      waystoneTier: 1,
      waystoneMods: 0,
      tabletCount: 0,
      commanderPower: 100,
      troopTier: "elite",
      inputCostEx: 1,
    });
    expect(ceilCase.estimatedSuccessRate).toBe(0.99);
  });

  it("guards NaN and Infinity numeric inputs without propagating NaN", () => {
    const plan = planCommanderDispatch({
      waystoneTier: Number.NaN,
      waystoneMods: Number.NaN,
      tabletCount: Number.POSITIVE_INFINITY,
      inputCostEx: Number.NaN,
      commanderPower: Number.NaN,
      offlineHours: Number.NaN,
      commanders: Number.POSITIVE_INFINITY,
    });

    expect(Number.isFinite(plan.estimatedSuccessRate)).toBe(true);
    expect(Number.isFinite(plan.expectedReturnExPerMap)).toBe(true);
    expect(Number.isFinite(plan.expectedNetProfitExPerMap)).toBe(true);
    expect(Number.isFinite(plan.expectedOfflineProfitEx)).toBe(true);
    expect(Number.isFinite(plan.mapsPerCommander)).toBe(true);
    expect(Number.isFinite(plan.totalMapsQueued)).toBe(true);
    expect(plan.mapsPerCommander).toBe(12); // default 8h * 1.5
    expect(plan.totalMapsQueued).toBe(36); // default 3 commanders * 12
    expect(JSON.stringify(plan)).not.toContain("NaN");
  });

  it("handles all 3 recommendation branches: DISPATCH_OFFLINE, RUN_MANUALLY, and SELL_WAYSTONE", () => {
    const dispatch = planCommanderDispatch({
      waystoneTier: 10,
      waystoneMods: 4,
      tabletCount: 1,
      inputCostEx: 2,
      commanderPower: 85,
      troopTier: "veteran",
    });
    expect(dispatch.recommendation).toBe("DISPATCH_OFFLINE");
    expect(dispatch.expectedNetProfitExPerMap).toBeGreaterThan(0);

    const runManualLethal = planCommanderDispatch({
      waystoneTier: 10,
      waystoneMods: 4,
      hasLethalHazards: true,
      inputCostEx: 2,
      commanderPower: 95,
    });
    expect(runManualLethal.recommendation).toBe("RUN_MANUALLY");

    const runManualExpensiveLowOdds = planCommanderDispatch({
      waystoneTier: 16,
      waystoneMods: 8,
      tabletCount: 2,
      inputCostEx: 20,
      commanderPower: 50,
      troopTier: "standard",
    });
    expect(runManualExpensiveLowOdds.estimatedSuccessRate).toBeLessThan(0.65);
    expect(runManualExpensiveLowOdds.recommendation).toBe("RUN_MANUALLY");

    const sell = planCommanderDispatch({
      waystoneTier: 8,
      waystoneMods: 2,
      tabletCount: 0,
      inputCostEx: 50,
      commanderPower: 85,
      troopTier: "elite",
    });
    expect(sell.estimatedSuccessRate).toBeGreaterThanOrEqual(0.65);
    expect(sell.expectedNetProfitExPerMap).toBeLessThanOrEqual(0);
    expect(sell.recommendation).toBe("SELL_WAYSTONE");
  });

  it("assigns riskTier accurately at the 0.82 and 0.62 cutoffs", () => {
    const low = planCommanderDispatch({
      waystoneTier: 5,
      waystoneMods: 2,
      tabletCount: 0,
      commanderPower: 80,
      inputCostEx: 2,
    });
    expect(low.estimatedSuccessRate).toBeGreaterThanOrEqual(0.82);
    expect(low.riskTier).toBe("low");

    const medium = planCommanderDispatch({
      waystoneTier: 11,
      waystoneMods: 4,
      tabletCount: 1,
      commanderPower: 75,
      inputCostEx: 5,
    });
    expect(medium.estimatedSuccessRate).toBeGreaterThanOrEqual(0.62);
    expect(medium.estimatedSuccessRate).toBeLessThan(0.82);
    expect(medium.riskTier).toBe("medium");

    const high = planCommanderDispatch({
      waystoneTier: 16,
      waystoneMods: 7,
      tabletCount: 2,
      commanderPower: 60,
      inputCostEx: 5,
    });
    expect(high.estimatedSuccessRate).toBeLessThan(0.62);
    expect(high.riskTier).toBe("high");
  });

  it("adds the T11+ Tablet tip only when tabletCount === 0 and waystoneTier >= 11", () => {
    const noTabletT11 = planCommanderDispatch({
      waystoneTier: 11,
      tabletCount: 0,
      inputCostEx: 5,
    });
    expect(noTabletT11.tips.some((t) => /T11\+ Commander runs/i.test(t))).toBe(true);

    const withTabletT11 = planCommanderDispatch({
      waystoneTier: 11,
      tabletCount: 1,
      inputCostEx: 5,
    });
    expect(withTabletT11.tips.some((t) => /T11\+ Commander runs/i.test(t))).toBe(false);

    const noTabletT10 = planCommanderDispatch({
      waystoneTier: 10,
      tabletCount: 0,
      inputCostEx: 5,
    });
    expect(noTabletT10.tips.some((t) => /T11\+ Commander runs/i.test(t))).toBe(false);
  });
});
