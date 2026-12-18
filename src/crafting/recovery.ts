export const DEFAULT_THREE_TO_ONE_RECYCLE_RATE = 1 / 3;
export const DEFAULT_HIGH_TIER_FLOOR = 2; // T1-T2 in PoE2 (T1 is best)
export const DEFAULT_MIN_OFF_META_HIGH_TIER_MODS = 2;

export interface Restart3To1Options {
  /** Whether the 3-to-1 Reforging Bench recovery is enabled (default true). */
  enabled?: boolean;
  /** Fraction of a fresh base recovered per bricked base in [0, 1) (default 1/3). */
  recycleRate?: number;
  /** Optional amortized bench/vendor fee per recycled base in ex (default 0). */
  vendorFeeEx?: number;
  /** Optional explanatory note override. */
  note?: string;
}

export interface Restart3To1Summary {
  effectiveBaseCostEx: number;
  rawBaseCostEx: number;
  savedEx: number;
  recycleRate: number;
  vendorFeeEx: number;
  enabled: boolean;
  note: string;
}

export interface BailoutCostOptions {
  /** Allow negative net restart cost when resale exceeds restart cost (default false, clamps to >= 0). */
  allowProfit?: boolean;
}

export interface OffMetaModInput {
  /** Modifier tier (1 = best in PoE2). */
  tier?: number | null;
  /** True if this modifier satisfies one of the craft targets. */
  isTarget?: boolean;
  /** True if this modifier is already marked as a keeper/fractured target. */
  isKeeper?: boolean;
  /** Optional modifier text (for caller convenience). */
  text?: string;
  line?: string;
}

export interface EstimateOffMetaResaleInput {
  /** Rolled modifiers on the candidate item. */
  mods?: readonly OffMetaModInput[];
  /** Explicit count of high-tier non-target modifiers if already computed by the caller. */
  highTierNonTargetCount?: number;
  /** Highest tier number still considered high-tier (default 2, i.e. T1-T2). */
  maxHighTier?: number;
  /** Minimum high-tier non-target mods required to qualify as a sellable partial hit (default 2). */
  minHighTierMods?: number;
  /** Caller-supplied observed/expected resale value in ex (defaults to 0 so offline math never fabricates prices). */
  partialHitResaleEx?: number;
}

export interface OffMetaResaleEstimate {
  estimatedResaleEx: number;
  isCommunityEstimate: true;
  qualifiesForBailout: boolean;
  highTierNonTargetCount: number;
  note: string;
}

function validateRecycleRate(rawRate: number | undefined): number {
  if (rawRate === undefined) return DEFAULT_THREE_TO_ONE_RECYCLE_RATE;
  if (!Number.isFinite(rawRate) || rawRate < 0 || rawRate >= 1) {
    throw new RangeError(`recycleRate must be finite and in [0, 1), received ${rawRate}`);
  }
  return rawRate;
}

function sanitizeNonNegativeCost(val: number | undefined): number {
  if (val === undefined || Number.isNaN(val)) return 0;
  if (val === Infinity) return Infinity;
  if (!Number.isFinite(val)) return 0;
  return Math.max(0, val);
}

/**
 * Models PoE 2's 3-to-1 Reforging Bench recipe (3 bricked bases -> 1 fresh un-crafted base).
 * In steady state, recycling with rate `r` in `[0, 1)` yields `1 / (1 - r)` crafts per purchased base,
 * so net base cost is `baseCostEx * (1 - r) + vendorFeeEx * r` (`baseCostEx * (2 / 3)` at default `r = 1/3`, `vendorFeeEx = 0`).
 */
export function effectiveRestartCostWith3To1(baseCostEx: number, opts?: Restart3To1Options): number {
  const cleanBase = sanitizeNonNegativeCost(baseCostEx);
  const recycleRate = validateRecycleRate(opts?.recycleRate);
  if (opts?.enabled === false || recycleRate === 0) {
    return cleanBase;
  }
  if (cleanBase === Infinity) return Infinity;
  const cleanFee = sanitizeNonNegativeCost(opts?.vendorFeeEx);
  const net = cleanBase * (1 - recycleRate) + cleanFee * recycleRate;
  return net <= 0 ? 0 : net;
}

/**
 * Returns the 3-to-1 Reforging Bench effective base cost alongside savings and a PoE 2 copy-safe note.
 */
export function describeRestart3To1Recovery(baseCostEx: number, opts?: Restart3To1Options): Restart3To1Summary {
  const rawBaseCostEx = sanitizeNonNegativeCost(baseCostEx);
  const recycleRate = validateRecycleRate(opts?.recycleRate);
  const enabled = opts?.enabled !== false && recycleRate > 0;
  const vendorFeeEx = sanitizeNonNegativeCost(opts?.vendorFeeEx);
  const effectiveBaseCostEx = effectiveRestartCostWith3To1(rawBaseCostEx, opts);
  const savedEx = rawBaseCostEx === Infinity ? 0 : Math.max(0, rawBaseCostEx - effectiveBaseCostEx);
  const pct = Math.round(recycleRate * 100);
  const note =
    opts?.note?.trim() ||
    (enabled
      ? `3-to-1 Reforging Bench active (${pct}% base recovery): net base cost ${effectiveBaseCostEx.toFixed(2)} ex vs ${rawBaseCostEx.toFixed(2)} ex raw${vendorFeeEx > 0 ? ` (includes ${vendorFeeEx.toFixed(2)} ex bench fee per recycled base)` : ""}.`
      : `3-to-1 Reforging Bench disabled: full base cost ${rawBaseCostEx.toFixed(2)} ex per restart.`);

  return {
    effectiveBaseCostEx,
    rawBaseCostEx,
    savedEx,
    recycleRate: enabled ? recycleRate : 0,
    vendorFeeEx,
    enabled,
    note,
  };
}

/**
 * Computes net restart cost after subtracting expected partial-hit resale value (`>= 0` unless `allowProfit: true`).
 */
export function effectiveBailoutCostEx(
  restartCostEx: number,
  partialHitResaleEx = 0,
  opts?: BailoutCostOptions,
): number {
  const cleanRestart = sanitizeNonNegativeCost(restartCostEx);
  if (cleanRestart === Infinity) return Infinity;
  const cleanResale = sanitizeNonNegativeCost(partialHitResaleEx);
  const net = cleanRestart - cleanResale;
  if (opts?.allowProfit) {
    return net === 0 ? 0 : net;
  }
  return net <= 0 ? 0 : net;
}

function countHighTierNonTargetMods(mods: readonly OffMetaModInput[], maxHighTier: number): number {
  let count = 0;
  for (const mod of mods) {
    if (mod.isTarget || mod.isKeeper) continue;
    if (mod.tier == null || !Number.isFinite(mod.tier)) continue;
    if (mod.tier >= 1 && mod.tier <= maxHighTier) {
      count++;
    }
  }
  return count;
}

/**
 * Evaluates whether a partial/off-meta roll qualifies for bailout resale (`>= 2` high-tier non-target mods).
 * Returns `estimatedResaleEx: 0` by default unless `partialHitResaleEx` is supplied, so offline math never fabricates prices.
 */
export function estimateOffMetaResaleEx(
  input: EstimateOffMetaResaleInput | number = {},
  positionalResaleEx?: number,
): OffMetaResaleEstimate {
  const normalized: EstimateOffMetaResaleInput =
    typeof input === "number"
      ? { highTierNonTargetCount: input, partialHitResaleEx: positionalResaleEx }
      : input;

  const maxHighTier = Math.max(1, Math.floor(normalized.maxHighTier ?? DEFAULT_HIGH_TIER_FLOOR));
  const minHighTierMods = Math.max(1, Math.floor(normalized.minHighTierMods ?? DEFAULT_MIN_OFF_META_HIGH_TIER_MODS));
  const highTierNonTargetCount =
    normalized.highTierNonTargetCount != null && Number.isFinite(normalized.highTierNonTargetCount)
      ? Math.max(0, Math.floor(normalized.highTierNonTargetCount))
      : normalized.mods
        ? countHighTierNonTargetMods(normalized.mods, maxHighTier)
        : 0;

  const qualifiesForBailout = highTierNonTargetCount >= minHighTierMods;
  const suppliedResale = sanitizeNonNegativeCost(normalized.partialHitResaleEx);
  const estimatedResaleEx = qualifiesForBailout ? suppliedResale : 0;

  let note: string;
  if (!qualifiesForBailout) {
    note = `Only ${highTierNonTargetCount} high-tier (T1-T${maxHighTier}) non-target mod(s) rolled (needs >= ${minHighTierMods} to sell off-meta); estimated resale 0 ex (3-to-1 Reforging Bench candidate).`;
  } else if (suppliedResale > 0) {
    note = `Off-meta partial hit (${highTierNonTargetCount} T1-T${maxHighTier} non-target mods): using caller-supplied resale estimate of ${suppliedResale} ex.`;
  } else {
    note = `Off-meta partial hit (${highTierNonTargetCount} T1-T${maxHighTier} non-target mods): estimated resale 0 ex (no live partialHitResaleEx supplied; offline math does not fabricate prices).`;
  }

  return {
    estimatedResaleEx,
    isCommunityEstimate: true,
    qualifiesForBailout,
    highTierNonTargetCount,
    note,
  };
}
