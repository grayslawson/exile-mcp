import { describe, expect, it } from "vitest";
import { checkPoe2Copy } from "../knowledge/glossary.js";
import {
  CASTLE_WAYSTONE_REWARD_SCALING_DISCLOSURE,
  CASTLE_WAYSTONE_REWARD_SCALING_STATUS,
  CASTLE_WAYSTONE_TIER_SCALING_1_0,
  STRONGHOLD_SUPPLIES_PRIORITY_1_0,
  STRONGHOLD_SUPPLY_TOTALS_COMMUNITY_REPORTED,
  castleWaystoneTierRow,
  waystoneTierAreaLevel,
} from "./conquerors-1.0.js";

describe("Conquerors 1.0 Castle Waystone-tier scaling table", () => {
  it("covers tiers 1..16 with area level 64 + tier", () => {
    expect(CASTLE_WAYSTONE_TIER_SCALING_1_0).toHaveLength(16);
    expect(CASTLE_WAYSTONE_TIER_SCALING_1_0.map((r) => r.tier)).toEqual(
      Array.from({ length: 16 }, (_, i) => i + 1),
    );
    for (const row of CASTLE_WAYSTONE_TIER_SCALING_1_0) {
      expect(row.areaLevel).toBe(64 + row.tier);
      expect(row.areaLevel).toBe(waystoneTierAreaLevel(row.tier));
      expect(row.confirmedEffect).toContain(`Area level ${row.areaLevel}`);
    }
    expect(waystoneTierAreaLevel(1)).toBe(65);
    expect(waystoneTierAreaLevel(16)).toBe(80);
    // Out-of-range tiers clamp to the 1..16 table instead of producing NaN.
    expect(waystoneTierAreaLevel(0)).toBe(65);
    expect(waystoneTierAreaLevel(99)).toBe(80);
    expect(waystoneTierAreaLevel(Number.NaN)).toBe(80);
    expect(castleWaystoneTierRow(16)?.tier).toBe(16);
    expect(castleWaystoneTierRow(0)?.tier).toBe(1);
  });

  it("keeps Castle reward scaling unconfirmed on every row and discloses why", () => {
    for (const row of CASTLE_WAYSTONE_TIER_SCALING_1_0) {
      expect(row.castleRewardScaling).toBe(CASTLE_WAYSTONE_REWARD_SCALING_STATUS);
      expect(row.castleRewardScaling).toBe("unconfirmed");
      // Never state a T1-vs-T15 reward multiplier as fact.
      expect(row.confirmedEffect).not.toMatch(/multiplier|\d+\s*%/);
    }
    expect(CASTLE_WAYSTONE_REWARD_SCALING_DISCLOSURE).toMatch(/unconfirmed/i);
    expect(CASTLE_WAYSTONE_REWARD_SCALING_DISCLOSURE).toMatch(/64 \+ tier/);
    expect(checkPoe2Copy(CASTLE_WAYSTONE_REWARD_SCALING_DISCLOSURE).issues).toEqual([]);
  });

  it("names the ilvl breakpoints only on the tiers that unlock them", () => {
    expect(castleWaystoneTierRow(1).confirmedEffect).toMatch(/ilvl 65/);
    expect(castleWaystoneTierRow(7).confirmedEffect).toMatch(/ilvl 71/);
    expect(castleWaystoneTierRow(11).confirmedEffect).toMatch(/ilvl 75/);
    expect(castleWaystoneTierRow(2).confirmedEffect).toMatch(/no new ilvl breakpoint/);
  });
});

describe("Conquerors 1.0 Stronghold Supplies progression priority", () => {
  it("orders the steps 1..6 monotonically through claim, early, mid and late phases", () => {
    expect(STRONGHOLD_SUPPLIES_PRIORITY_1_0.map((s) => s.order)).toEqual([1, 2, 3, 4, 5, 6]);
    const phases = STRONGHOLD_SUPPLIES_PRIORITY_1_0.map((s) => s.phase);
    for (const phase of ["claim", "early", "mid", "late"] as const) {
      expect(phases).toContain(phase);
    }
    for (const step of STRONGHOLD_SUPPLIES_PRIORITY_1_0) {
      expect(step.action.length).toBeGreaterThan(10);
      expect(step.detail.length).toBeGreaterThan(10);
      expect(checkPoe2Copy(`${step.action} ${step.detail}`).issues).toEqual([]);
    }
  });

  it("labels the community-reported Supply totals as an estimate, not a patch-note number", () => {
    expect(STRONGHOLD_SUPPLY_TOTALS_COMMUNITY_REPORTED.note).toMatch(/community-reported/i);
    expect(STRONGHOLD_SUPPLY_TOTALS_COMMUNITY_REPORTED.note).toMatch(/estimate/i);
    expect(STRONGHOLD_SUPPLY_TOTALS_COMMUNITY_REPORTED.ezomyte).toBeGreaterThan(0);
    expect(STRONGHOLD_SUPPLY_TOTALS_COMMUNITY_REPORTED.maraketh).toBeGreaterThan(0);
    expect(STRONGHOLD_SUPPLY_TOTALS_COMMUNITY_REPORTED.karui).toBeGreaterThan(0);
  });
});
