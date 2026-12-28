import { beforeEach, describe, expect, it } from "vitest";
import {
  canAffordBudget,
  computeTierWaitMs,
  countTierUsage,
  getOrCreatePolicyState,
  POLICY_TRADE_SEARCH,
  resetRateLimiterState,
  type RateLimitTierState,
} from "./rateLimiter.js";

beforeEach(() => {
  resetRateLimiterState();
});

describe("rateLimiter linear external-hit decay", () => {
  const makeTier = (overrides: Partial<RateLimitTierState> = {}): RateLimitTierState => ({
    rule: "Ip",
    maxHits: 5,
    periodSec: 10,
    penaltySec: 60,
    externalHits: 4,
    observedAtMs: 1_000,
    activePenaltySec: 0,
    ...overrides,
  });

  it("decays active external hits linearly with conservative Math.ceil across the window", () => {
    const state = getOrCreatePolicyState(POLICY_TRADE_SEARCH);
    const tier = makeTier({ externalHits: 4, periodSec: 10, observedAtMs: 1_000 });
    state.tiers = [tier];
    state.hasObservedHeaders = true;

    // t=0ms elapsed: 4/4 active
    expect(countTierUsage(state, tier, 1_000)).toBe(4);
    // t=2499ms elapsed: 4 * 0.7501 = 3.0004 -> ceil = 4
    expect(countTierUsage(state, tier, 3_499)).toBe(4);
    // t=2500ms elapsed: 4 * 0.75 = 3 -> ceil = 3 (recovered 1 slot well before full 10s cliff)
    expect(countTierUsage(state, tier, 3_500)).toBe(3);
    // t=5000ms elapsed (midpoint): 2 active
    expect(countTierUsage(state, tier, 6_000)).toBe(2);
    // t=7500ms elapsed: 1 active
    expect(countTierUsage(state, tier, 8_500)).toBe(1);
    // t=9999ms elapsed: ceil(0.0004) = 1
    expect(countTierUsage(state, tier, 10_999)).toBe(1);
    // t=10000ms elapsed: 0 active
    expect(countTierUsage(state, tier, 11_000)).toBe(0);
  });

  it("recovers computeTierWaitMs smoothly mid-window instead of waiting for a full-period cliff", () => {
    const state = getOrCreatePolicyState(POLICY_TRADE_SEARCH);
    // maxHits=5, penaltySec=60 -> safetyMargin=1 -> effectiveTierCeiling=4
    const tier = makeTier({ maxHits: 5, periodSec: 10, penaltySec: 60, externalHits: 4, observedAtMs: 1_000 });
    state.tiers = [tier];
    state.hasObservedHeaders = true;

    // At observedAtMs (1_000), 4 active hits fill the ceiling of 4.
    // Under cliff decay this would wait 10_000ms; under linear decay the 1st external hit unlocks at 1_000 + 2_500 = 3_500.
    expect(computeTierWaitMs(state, 1_000)).toBe(2_500);
    expect(computeTierWaitMs(state, 2_000)).toBe(1_500);
    expect(computeTierWaitMs(state, 3_500)).toBe(0);

    // canAffordBudget agrees with linear decay for both 1-hit and 2-hit budgets.
    expect(canAffordBudget(POLICY_TRADE_SEARCH, 1, 1_000)).toMatchObject({ ok: false, remaining: 0, waitMs: 2_500 });
    expect(canAffordBudget(POLICY_TRADE_SEARCH, 1, 3_500)).toMatchObject({ ok: true, remaining: 1, waitMs: 0 });
    expect(canAffordBudget(POLICY_TRADE_SEARCH, 2, 3_500)).toMatchObject({ ok: false, remaining: 1, waitMs: 2_500 });
    expect(canAffordBudget(POLICY_TRADE_SEARCH, 2, 6_000)).toMatchObject({ ok: true, remaining: 2, waitMs: 0 });
  });

  it("combines local hitRecords and linearly decaying externalHits consistently", () => {
    const state = getOrCreatePolicyState(POLICY_TRADE_SEARCH);
    const tier = makeTier({ maxHits: 5, periodSec: 10, penaltySec: 60, externalHits: 3, observedAtMs: 0 });
    state.tiers = [tier];
    state.hasObservedHeaders = true;
    state.hitRecords = [{ ts: 0, nonce: "aaa" }];

    // 1 local (expires at 10_000) + 3 external (expire at 3_334, 6_667, 10_000) -> 4 total at t=0
    expect(countTierUsage(state, tier, 0)).toBe(4);
    expect(computeTierWaitMs(state, 0)).toBe(3_334);
    expect(countTierUsage(state, tier, 3_333)).toBe(4);
    expect(countTierUsage(state, tier, 3_334)).toBe(3);
    expect(computeTierWaitMs(state, 3_334)).toBe(0);
    expect(countTierUsage(state, tier, 6_667)).toBe(2);
    expect(countTierUsage(state, tier, 10_000)).toBe(0);
  });

  it("handles zero external hits and clock skew conservatively", () => {
    const state = getOrCreatePolicyState(POLICY_TRADE_SEARCH);
    const zeroTier = makeTier({ externalHits: 0, observedAtMs: 1_000 });
    state.tiers = [zeroTier];
    expect(countTierUsage(state, zeroTier, 1_000)).toBe(0);
    expect(computeTierWaitMs(state, 1_000)).toBe(0);

    const skewedTier = makeTier({ externalHits: 4, observedAtMs: 5_000 });
    state.tiers = [skewedTier];
    expect(countTierUsage(state, skewedTier, 4_000)).toBe(4);
    expect(computeTierWaitMs(state, 4_000)).toBe(3_500);
  });
});
