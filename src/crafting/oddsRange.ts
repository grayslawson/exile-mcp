export type WeightSource = "confirmed_gamedata" | "community_estimate" | "deterministic";

export interface OddsRange {
  low: number;
  mid: number;
  high: number;
  formatted: string;
}

export interface AttemptsRange {
  low: number;
  mid: number;
  high: number;
  formatted: string;
}

export interface ComputeOddsRangeOptions {
  weightSource?: WeightSource;
  uncertaintyPct?: number;
}

export interface OddsRangeResult {
  hitProbabilityRange: OddsRange;
  expectedAttemptsRange: AttemptsRange | null;
  weightSource: WeightSource;
  uncertaintyPct: number;
  isEstimate: boolean;
  note: string;
}

const DEFAULT_COMMUNITY_UNCERTAINTY_PCT = 0.25;
const MAX_UNCERTAINTY_PCT = 0.95;

function formatProbabilityPct(p: number): string {
  if (p <= 0) return "0%";
  if (p >= 1) return "100%";
  const pct = p * 100;
  if (pct < 0.1) return `${pct.toFixed(3)}%`;
  if (pct < 1) return `${pct.toFixed(2)}%`;
  return `${pct.toFixed(1)}%`;
}

function formatAttemptsValue(attempts: number): string {
  if (attempts >= 100) return String(Math.round(attempts));
  if (attempts >= 10) return attempts.toFixed(1);
  if (Math.abs(attempts - Math.round(attempts)) < 1e-6) return String(Math.round(attempts));
  return attempts.toFixed(2);
}

function roundAttempts(attempts: number): number {
  return Math.max(1, Math.round(attempts * 100) / 100);
}

/**
 * Computes conservative confidence bounds for crafting hit probability and expected attempts.
 *
 * When `weightSource` is `"community_estimate"` and `0 < hitProbability < 1`, applies symmetric
 * weight-ratio / log-odds perturbation:
 *   odds_low  = odds * (1 - u) / (1 + u)
 *   odds_high = odds * (1 + u) / (1 - u)
 * which keeps bounds strictly within `(0, 1)` for all interior probabilities.
 */
export function computeOddsRange(hitProbability: number, opts?: ComputeOddsRangeOptions): OddsRangeResult {
  const requestedSource: WeightSource = opts?.weightSource ?? "community_estimate";
  const clampedP = !Number.isFinite(hitProbability)
    ? 0
    : Math.max(0, Math.min(1, hitProbability));

  const isBoundary = clampedP <= 0 || clampedP >= 1;
  const isDeterministicSource = requestedSource === "deterministic" || requestedSource === "confirmed_gamedata";

  const rawUncertainty = opts?.uncertaintyPct ?? DEFAULT_COMMUNITY_UNCERTAINTY_PCT;
  const sanitizedUncertainty = Number.isFinite(rawUncertainty)
    ? Math.max(0, Math.min(MAX_UNCERTAINTY_PCT, rawUncertainty))
    : DEFAULT_COMMUNITY_UNCERTAINTY_PCT;

  const effectiveUncertainty = isBoundary || isDeterministicSource ? 0 : sanitizedUncertainty;
  const isEstimate = requestedSource === "community_estimate" && !isBoundary && effectiveUncertainty > 0;

  let low = clampedP;
  let mid = clampedP;
  let high = clampedP;

  if (isEstimate) {
    // Log-odds / weight-ratio perturbation: target weight in [(1-u)Wt, (1+u)Wt], rest in [(1-u)Wr, (1+u)Wr].
    const u = effectiveUncertainty;
    const oneMinusU = 1 - u;
    const onePlusU = 1 + u;
    low = (oneMinusU * mid) / (oneMinusU * mid + onePlusU * (1 - mid));
    high = (onePlusU * mid) / (onePlusU * mid + oneMinusU * (1 - mid));
    // Guard against floating-point edge rounding at extreme interior probabilities.
    low = Math.max(Number.MIN_VALUE, Math.min(mid, low));
    high = Math.min(1 - Number.EPSILON, Math.max(mid, high));
  }

  const formattedProb =
    low === high
      ? formatProbabilityPct(mid)
      : `${formatProbabilityPct(low)}-${formatProbabilityPct(high)}`;

  const hitProbabilityRange: OddsRange = {
    low,
    mid,
    high,
    formatted: formattedProb,
  };

  let expectedAttemptsRange: AttemptsRange | null = null;
  if (mid > 0) {
    const attLow = roundAttempts(1 / high);
    const attMid = roundAttempts(1 / mid);
    const attHigh = roundAttempts(1 / low);
    const safeLow = Math.min(attLow, attMid);
    const safeHigh = Math.max(attHigh, attMid);
    const formattedAttempts =
      safeLow === safeHigh
        ? formatAttemptsValue(attMid)
        : `${formatAttemptsValue(safeLow)}-${formatAttemptsValue(safeHigh)}`;

    expectedAttemptsRange = {
      low: safeLow,
      mid: attMid,
      high: safeHigh,
      formatted: formattedAttempts,
    };
  }

  let note: string;
  if (clampedP <= 0) {
    note = "Deterministic 0% hit probability (target cannot roll under these constraints).";
  } else if (clampedP >= 1) {
    note = "Deterministic 100% hit probability.";
  } else if (requestedSource === "deterministic") {
    note = "Deterministic probability (no mod-weight estimation uncertainty).";
  } else if (requestedSource === "confirmed_gamedata") {
    note = "Computed from confirmed game-data mod weights.";
  } else if (effectiveUncertainty === 0) {
    note = "Community-estimated mod weights with 0% uncertainty margin.";
  } else {
    const pctLabel = Math.round(effectiveUncertainty * 100);
    note = `Conservative +/-${pctLabel}% weight-uncertainty range on community-estimated PoE2 mod weights (log-odds perturbation).`;
  }

  return {
    hitProbabilityRange,
    expectedAttemptsRange,
    weightSource: requestedSource,
    uncertaintyPct: effectiveUncertainty,
    isEstimate,
    note,
  };
}
