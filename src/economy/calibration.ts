import { existsSync, mkdirSync, readFileSync, renameSync, statSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  pricingCalibrationBucketKey,
  pricingIlvlBand,
  pricePoe2Item,
  type LeaguePricingStage,
  type MetaPricingContext,
  type PricingCalibrationProfile,
  type ZeroCompPriceEstimate,
} from "./pricing.js";

export type PricingFixtureCategory = "vendor" | "early_map" | "endgame_meta" | "gg_zero_comp";

export interface PricingFixture {
  id: string;
  label: string;
  category: PricingFixtureCategory;
  leagueStage: LeaguePricingStage;
  divineInExalted: number;
  metaContext?: MetaPricingContext;
  observedMinEx: number;
  observedMaxEx: number;
  observedMidEx: number;
  itemText: string;
  sourceNote: string;
}

export interface PricingFixturePack {
  version: string;
  description: string;
  fixtures: PricingFixture[];
}

export interface PricingBacktestRow {
  id: string;
  label: string;
  category: PricingFixtureCategory;
  leagueStage: LeaguePricingStage;
  divineInExalted: number;
  resolvedPool: string | null;
  tierBand: ZeroCompPriceEstimate["tierBand"];
  synergyScore: number;
  metaDemandMultiplier: number;
  defenseCeilingRatio: number | null;
  estimatedMinEx: number;
  estimatedMaxEx: number;
  predictedMidEx: number;
  observedMinEx: number;
  observedMaxEx: number;
  observedMidEx: number;
  strictOverlap: boolean;
  rangeHit: boolean;
  absPctError: number;
  log10RatioError: number;
  signedRatio: number;
}

export interface PricingCategoryMetrics {
  category: PricingFixtureCategory;
  count: number;
  strictOverlapRate: number;
  rangeHitRate: number;
  medianAbsPctError: number;
  meanAbsPctError: number;
  logRatioRmsError: number;
  medianPredToObsRatio: number;
}

export interface PricingBacktestReport {
  fixtureCount: number;
  rangeHitRate: number;
  strictOverlapRate: number;
  medianAbsPctError: number;
  meanAbsPctError: number;
  logRatioRmsError: number;
  tierOrderSpearman: number;
  byCategory: Record<PricingFixtureCategory, PricingCategoryMetrics>;
  rows: PricingBacktestRow[];
}

export interface BucketCalibrationSuggestion {
  key: string;
  sampleCount: number;
  medianPredToObsRatio: number;
  medianBiasPct: number;
  recommendedMultiplier: number;
  needsAdjustment: boolean;
  reason: string;
}

export interface CalibrationRecommendation {
  overallMultiplier: number;
  byStage: Record<LeaguePricingStage, BucketCalibrationSuggestion>;
  byCategory: Record<PricingFixtureCategory, BucketCalibrationSuggestion>;
  calibrationProfile: PricingCalibrationProfile;
  summary: string;
}

export interface RunPricingBacktestOptions {
  fixtures?: readonly PricingFixture[];
  fixturesPath?: string;
  dataPath?: string;
  league?: string;
  calibration?: PricingCalibrationProfile;
  /**
   * Optional live Ex:Div rate to evaluate fixtures against. When provided,
   * divine-denominated observed bands are re-anchored proportionally while
   * vendor floors and ex-denominated early-map equipment (<1.5 div) stay pinned in ex.
   */
  liveDivineInExalted?: number;
}

const CATEGORIES: readonly PricingFixtureCategory[] = [
  "vendor",
  "early_map",
  "endgame_meta",
  "gg_zero_comp",
];

const STAGES: readonly LeaguePricingStage[] = ["day1_3", "week1_2", "mid_late"];

function roundTo(n: number, decimals = 4): number {
  const factor = 10 ** decimals;
  return Math.round(n * factor) / factor;
}

function median(values: readonly number[]): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  if (sorted.length % 2 === 1) return sorted[mid]!;
  return (sorted[mid - 1]! + sorted[mid]!) / 2;
}

function mean(values: readonly number[]): number {
  if (values.length === 0) return 0;
  return values.reduce((acc, v) => acc + v, 0) / values.length;
}

function geometricMidpointEx(minEx: number, maxEx: number): number {
  if (minEx > 0 && maxEx > 0) return Math.sqrt(minEx * maxEx);
  if (maxEx > 0) return Math.sqrt(Math.max(0.5, minEx) * maxEx);
  return 0.5;
}

function averageRanks(values: readonly number[]): number[] {
  const indexed = values.map((v, i) => ({ v, i })).sort((a, b) => a.v - b.v);
  const ranks = new Array<number>(values.length);
  let i = 0;
  while (i < indexed.length) {
    let j = i;
    while (j + 1 < indexed.length && indexed[j + 1]!.v === indexed[i]!.v) {
      j++;
    }
    const avgRank = (i + j) / 2 + 1;
    for (let k = i; k <= j; k++) {
      ranks[indexed[k]!.i] = avgRank;
    }
    i = j + 1;
  }
  return ranks;
}

function spearmanCorrelation(xs: readonly number[], ys: readonly number[]): number {
  const n = xs.length;
  if (n < 2 || ys.length !== n) return 0;
  const rx = averageRanks(xs);
  const ry = averageRanks(ys);
  const mx = mean(rx);
  const my = mean(ry);
  let num = 0;
  let denX = 0;
  let denY = 0;
  for (let i = 0; i < n; i++) {
    const dx = rx[i]! - mx;
    const dy = ry[i]! - my;
    num += dx * dy;
    denX += dx * dx;
    denY += dy * dy;
  }
  const den = Math.sqrt(denX * denY);
  if (den === 0) return 0;
  return num / den;
}

function resolveFixturesFile(dataPath?: string): string {
  const candidates = [
    dataPath?.trim(),
    fileURLToPath(new URL("../../data/pricing-fixtures-1.0.json", import.meta.url)),
    resolve(process.cwd(), "data/pricing-fixtures-1.0.json"),
    resolve(process.cwd(), "packages/exile-mcp/data/pricing-fixtures-1.0.json"),
  ].filter((p): p is string => Boolean(p));

  for (const p of candidates) {
    if (existsSync(p)) return p;
  }
  throw new Error(
    `Bundled PoE2 pricing fixtures not found. Checked: ${candidates.join(", ")}. Pass dataPath explicitly.`,
  );
}

const FIXTURE_CACHE = new Map<string, readonly PricingFixture[]>();

/**
 * Loads the bundled PoE2 1.0 empirical pricing fixture pack (or a custom JSON fixture file).
 */
export function loadPricingFixtures(dataPath?: string): PricingFixture[] {
  const filePath = resolveFixturesFile(dataPath);
  const cached = FIXTURE_CACHE.get(filePath);
  if (cached) return [...cached];

  const raw = JSON.parse(readFileSync(filePath, "utf8")) as PricingFixturePack | PricingFixture[];
  const fixtures = Array.isArray(raw) ? raw : raw.fixtures;
  if (!Array.isArray(fixtures) || fixtures.length === 0) {
    throw new Error(`Pricing fixture file ${filePath} did not contain a non-empty fixtures array.`);
  }
  FIXTURE_CACHE.set(filePath, fixtures);
  return [...fixtures];
}

function summarizeCategory(
  category: PricingFixtureCategory,
  rows: readonly PricingBacktestRow[],
): PricingCategoryMetrics {
  if (rows.length === 0) {
    return {
      category,
      count: 0,
      strictOverlapRate: 0,
      rangeHitRate: 0,
      medianAbsPctError: 0,
      meanAbsPctError: 0,
      logRatioRmsError: 0,
      medianPredToObsRatio: 1,
    };
  }
  const strictOverlapRate = rows.filter((r) => r.strictOverlap).length / rows.length;
  const rangeHitRate = rows.filter((r) => r.rangeHit).length / rows.length;
  const apes = rows.map((r) => r.absPctError);
  const logSq = rows.map((r) => r.log10RatioError * r.log10RatioError);
  const ratios = rows.map((r) => r.signedRatio);
  return {
    category,
    count: rows.length,
    strictOverlapRate: roundTo(strictOverlapRate),
    rangeHitRate: roundTo(rangeHitRate),
    medianAbsPctError: roundTo(median(apes)),
    meanAbsPctError: roundTo(mean(apes)),
    logRatioRmsError: roundTo(Math.sqrt(mean(logSq))),
    medianPredToObsRatio: roundTo(median(ratios)),
  };
}

/**
 * Returns true when a fixture's observed price band scales with the Ex:Div rate
 * rather than staying pinned in Exalted Orbs (vendor bricks and low early-map equipment).
 */
export function isDivineDenominatedFixture(fixture: PricingFixture): boolean {
  if (fixture.category === "vendor") return false;
  if (fixture.category === "endgame_meta" || fixture.category === "gg_zero_comp") return true;
  if (/^Item Class:\s*(?:Tablets|Waystones)\b/im.test(fixture.itemText)) return true;
  return fixture.divineInExalted > 0 && fixture.observedMidEx >= 1.5 * fixture.divineInExalted;
}

/**
 * Re-anchors a fixture pack to a live Ex:Div rate so `estimate_vs_live` backtests
 * compare divine-denominated estimates against proportionally scaled observed bands
 * instead of comparing live-rate predictions against frozen snapshot ex prices.
 */
export function normalizeFixturesToDivineRate(
  fixtures: readonly PricingFixture[],
  targetDivineInExalted: number,
): PricingFixture[] {
  if (!Number.isFinite(targetDivineInExalted) || targetDivineInExalted <= 0) {
    return fixtures.map((f) => ({ ...f }));
  }
  return fixtures.map((f) => {
    if (!Number.isFinite(f.divineInExalted) || f.divineInExalted <= 0) {
      return { ...f, divineInExalted: targetDivineInExalted };
    }
    if (f.divineInExalted === targetDivineInExalted) return { ...f };
    const scale = isDivineDenominatedFixture(f) ? targetDivineInExalted / f.divineInExalted : 1;
    const observedMinEx = Math.round(f.observedMinEx * scale);
    const observedMidEx = Math.max(observedMinEx, Math.round(f.observedMidEx * scale));
    const observedMaxEx = Math.max(observedMidEx, Math.round(f.observedMaxEx * scale));
    return {
      ...f,
      divineInExalted: targetDivineInExalted,
      observedMinEx,
      observedMidEx,
      observedMaxEx,
    };
  });
}

/**
 * Runs `pricePoe2Item` across every calibration fixture and computes range hit rate,
 * strict overlap rate, MdAPE, MAPE, log10 ratio RMSE, Spearman tier-order correlation,
 * and per-category breakdowns.
 */
export function runPricingBacktest(opts: RunPricingBacktestOptions = {}): PricingBacktestReport {
  const rawFixtures = opts.fixtures ?? loadPricingFixtures(opts.fixturesPath);
  const fixtures =
    typeof opts.liveDivineInExalted === "number" &&
    Number.isFinite(opts.liveDivineInExalted) &&
    opts.liveDivineInExalted > 0
      ? normalizeFixturesToDivineRate(rawFixtures, opts.liveDivineInExalted)
      : rawFixtures;
  const rows: PricingBacktestRow[] = fixtures.map((f) => {
    const est = pricePoe2Item({
      item_text: f.itemText,
      league: opts.league,
      league_stage: f.leagueStage,
      divine_in_exalted: f.divineInExalted,
      meta_context: f.metaContext,
      calibration: opts.calibration,
      dataPath: opts.dataPath,
    });

    const predMid = geometricMidpointEx(est.estimatedMinEx, est.estimatedMaxEx);
    const obsMid = Math.max(0.5, f.observedMidEx);
    const strictOverlap = est.estimatedMinEx <= f.observedMaxEx && est.estimatedMaxEx >= f.observedMinEx;
    const rangeHit =
      strictOverlap ||
      (f.observedMidEx >= 0.65 * est.estimatedMinEx && f.observedMidEx <= 1.5 * est.estimatedMaxEx);
    const absPctError = Math.abs(predMid - obsMid) / obsMid;
    const log10RatioError = Math.log10(Math.max(0.5, predMid) / obsMid);
    const signedRatio = predMid / obsMid;

    return {
      id: f.id,
      label: f.label,
      category: f.category,
      leagueStage: f.leagueStage,
      divineInExalted: f.divineInExalted,
      resolvedPool: est.resolvedPool,
      tierBand: est.tierBand,
      synergyScore: est.synergyScore,
      metaDemandMultiplier: est.metaDemandMultiplier,
      defenseCeilingRatio: est.defenseCeilingRatio,
      estimatedMinEx: est.estimatedMinEx,
      estimatedMaxEx: est.estimatedMaxEx,
      predictedMidEx: roundTo(predMid, 2),
      observedMinEx: f.observedMinEx,
      observedMaxEx: f.observedMaxEx,
      observedMidEx: f.observedMidEx,
      strictOverlap,
      rangeHit,
      absPctError: roundTo(absPctError),
      log10RatioError: roundTo(log10RatioError),
      signedRatio: roundTo(signedRatio),
    };
  });

  const fixtureCount = rows.length;
  const strictOverlapRate = fixtureCount > 0 ? rows.filter((r) => r.strictOverlap).length / fixtureCount : 0;
  const rangeHitRate = fixtureCount > 0 ? rows.filter((r) => r.rangeHit).length / fixtureCount : 0;
  const apes = rows.map((r) => r.absPctError);
  const logSq = rows.map((r) => r.log10RatioError * r.log10RatioError);
  const tierOrderSpearman = spearmanCorrelation(
    rows.map((r) => r.predictedMidEx),
    rows.map((r) => r.observedMidEx),
  );

  const byCategory = {} as Record<PricingFixtureCategory, PricingCategoryMetrics>;
  for (const cat of CATEGORIES) {
    byCategory[cat] = summarizeCategory(
      cat,
      rows.filter((r) => r.category === cat),
    );
  }

  return {
    fixtureCount,
    rangeHitRate: roundTo(rangeHitRate),
    strictOverlapRate: roundTo(strictOverlapRate),
    medianAbsPctError: roundTo(median(apes)),
    meanAbsPctError: roundTo(mean(apes)),
    logRatioRmsError: roundTo(Math.sqrt(mean(logSq))),
    tierOrderSpearman: roundTo(tierOrderSpearman),
    byCategory,
    rows,
  };
}

function buildBucketSuggestion(key: string, rows: readonly PricingBacktestRow[]): BucketCalibrationSuggestion {
  if (rows.length === 0) {
    return {
      key,
      sampleCount: 0,
      medianPredToObsRatio: 1,
      medianBiasPct: 0,
      recommendedMultiplier: 1,
      needsAdjustment: false,
      reason: "No fixtures in bucket; keep neutral 1.00x multiplier.",
    };
  }
  const medPredToObs = median(rows.map((r) => r.signedRatio));
  const medBiasPct = (medPredToObs - 1) * 100;
  const needsAdjustment = Math.abs(medPredToObs - 1) > 0.15;
  const rawMult = medPredToObs > 0 ? 1 / medPredToObs : 1;
  const clampedMult = Math.max(0.25, Math.min(4.0, rawMult));
  const recommendedMultiplier = needsAdjustment ? roundTo(clampedMult, 3) : 1;
  const direction = medPredToObs > 1 ? "overpricing" : "underpricing";
  const reason = needsAdjustment
    ? `Median ${direction} by ${Math.abs(medBiasPct).toFixed(1)}% (pred/obs=${medPredToObs.toFixed(2)}x across n=${rows.length}); apply ${recommendedMultiplier.toFixed(3)}x.`
    : `Within +-15% target band (pred/obs=${medPredToObs.toFixed(2)}x across n=${rows.length}); no adjustment needed.`;

  return {
    key,
    sampleCount: rows.length,
    medianPredToObsRatio: roundTo(medPredToObs, 3),
    medianBiasPct: roundTo(medBiasPct, 1),
    recommendedMultiplier,
    needsAdjustment,
    reason,
  };
}

/**
 * Inspects a backtest report and recommends per-stage and per-category calibration multipliers
 * whenever a bucket's median predicted-to-observed bias exceeds +-15%.
 */
export function suggestCalibrationMultipliers(report: PricingBacktestReport): CalibrationRecommendation {
  const nonVendorRows = report.rows.filter((r) => r.category !== "vendor");
  const baseRows = nonVendorRows.length > 0 ? nonVendorRows : report.rows;
  const overallPredToObs = baseRows.length > 0 ? median(baseRows.map((r) => r.signedRatio)) : 1;
  const overallNeeds = Math.abs(overallPredToObs - 1) > 0.15;
  const overallMultiplier = overallNeeds
    ? roundTo(Math.max(0.25, Math.min(4.0, 1 / Math.max(0.05, overallPredToObs))), 3)
    : 1;

  const byStage = {} as Record<LeaguePricingStage, BucketCalibrationSuggestion>;
  for (const stage of STAGES) {
    byStage[stage] = buildBucketSuggestion(
      stage,
      report.rows.filter((r) => r.leagueStage === stage),
    );
  }

  const byCategory = {} as Record<PricingFixtureCategory, BucketCalibrationSuggestion>;
  for (const cat of CATEGORIES) {
    byCategory[cat] = buildBucketSuggestion(
      cat,
      report.rows.filter((r) => r.category === cat),
    );
  }

  const flagged = [
    ...STAGES.map((s) => byStage[s]),
    ...CATEGORIES.map((c) => byCategory[c]),
  ].filter((b) => b.needsAdjustment);

  const summary =
    flagged.length === 0
      ? `All stages and categories are within +-15% median bias (overall multiplier ${overallMultiplier.toFixed(3)}x).`
      : `${flagged.length} bucket(s) exceed +-15% median bias: ${flagged
          .map((b) => `${b.key}=${b.recommendedMultiplier.toFixed(3)}x`)
          .join(", ")}.`;

  const stageMultipliers: Partial<Record<LeaguePricingStage, number>> = {};
  for (const stage of STAGES) {
    if (byStage[stage].needsAdjustment) {
      stageMultipliers[stage] = byStage[stage].recommendedMultiplier;
    }
  }

  const calibrationProfile: PricingCalibrationProfile = {
    globalMultiplier: overallMultiplier,
    ...(Object.keys(stageMultipliers).length > 0 ? { stageMultipliers } : {}),
  };

  return {
    overallMultiplier,
    byStage,
    byCategory,
    calibrationProfile,
    summary,
  };
}

// ---------------------------------------------------------------------------
// Live-vs-heuristic calibration feedback loop
// ---------------------------------------------------------------------------

export const LIVE_CALIBRATION_MAX_OBSERVATIONS = 500;
/** Fewest live observations in a bucket before its feedback multiplier is applied. */
export const MIN_LIVE_CALIBRATION_SAMPLES = 3;
/** Minimum |ln(multiplier)| for a bucket multiplier to be worth applying (~8%). */
export const LIVE_CALIBRATION_MIN_ABS_LOG = 0.08;

export interface LiveCalibrationObservation {
  bucketKey: string;
  baseType: string;
  itemClass: string;
  ilvl: number | null;
  ilvlBand: string;
  /** live comp mid-divine / heuristic mid-divine for the same item. */
  calibrationRatio: number;
  observedAt: string;
}

export interface LiveCalibrationBucket {
  key: string;
  sampleCount: number;
  medianRatio: number;
  /** Shrunk, clamped multiplier applied to heuristic estimates for this bucket (1 when not applied). */
  multiplier: number;
  applied: boolean;
}

export interface LiveCalibrationProfileReport {
  observationCount: number;
  bucketCount: number;
  appliedBucketCount: number;
  profile: PricingCalibrationProfile;
  buckets: LiveCalibrationBucket[];
}

export interface RecordLiveCalibrationInput {
  itemClass?: string | null;
  baseType?: string | null;
  ilvl?: number | null;
  calibrationRatio: number;
}

export function resolveLiveCalibrationFilePath(explicitPath?: string): string | null {
  const raw = explicitPath?.trim() || process.env.EXILE_MCP_CALIBRATION_FILE?.trim();
  if (raw) return resolve(raw);
  if (process.env.VITEST) return null;
  return resolve(homedir(), ".exile-mcp", "calibration-observations.json");
}

function isValidLiveObservation(v: unknown): v is LiveCalibrationObservation {
  const o = v as Partial<LiveCalibrationObservation> | null;
  return (
    !!o &&
    typeof o === "object" &&
    typeof o.bucketKey === "string" &&
    typeof o.calibrationRatio === "number" &&
    Number.isFinite(o.calibrationRatio) &&
    o.calibrationRatio > 0
  );
}

function normalizeLiveObservation(input: RecordLiveCalibrationInput, observedAt: string): LiveCalibrationObservation | null {
  const ratio = input.calibrationRatio;
  if (typeof ratio !== "number" || !Number.isFinite(ratio) || ratio <= 0) return null;
  const baseType = (input.baseType ?? "").trim();
  const itemClass = (input.itemClass ?? "").trim();
  if (!baseType && !itemClass) return null;
  const ilvl = typeof input.ilvl === "number" && Number.isFinite(input.ilvl) ? input.ilvl : null;
  return {
    bucketKey: pricingCalibrationBucketKey({ itemClass, baseType, ilvl }),
    baseType,
    itemClass,
    ilvl,
    ilvlBand: pricingIlvlBand(ilvl),
    calibrationRatio: Math.max(0.001, Math.round(ratio * 1000) / 1000),
    observedAt,
  };
}

export function loadLiveCalibrationObservations(filePath?: string): LiveCalibrationObservation[] {
  const p = resolveLiveCalibrationFilePath(filePath);
  if (!p || !existsSync(p)) return [];
  try {
    const raw = readFileSync(p, "utf8");
    if (raw.length > 2_000_000) return [];
    const parsed = JSON.parse(raw) as { observations?: unknown } | null;
    if (!parsed || !Array.isArray(parsed.observations)) return [];
    return parsed.observations.filter(isValidLiveObservation);
  } catch {
    return [];
  }
}

/** Appends one live-vs-heuristic observation to the bounded calibration store (best-effort, never throws). */
export function recordLiveCalibrationObservation(
  input: RecordLiveCalibrationInput,
  opts: { filePath?: string; nowMs?: number } = {},
): boolean {
  const nowMs = opts.nowMs ?? Date.now();
  const obs = normalizeLiveObservation(input, new Date(nowMs).toISOString());
  if (!obs) return false;
  const p = resolveLiveCalibrationFilePath(opts.filePath);
  if (!p) return false;
  try {
    const next = [...loadLiveCalibrationObservations(p), obs].slice(-LIVE_CALIBRATION_MAX_OBSERVATIONS);
    mkdirSync(dirname(p), { recursive: true });
    const tmp = `${p}.tmp.${process.pid}.${nowMs}`;
    writeFileSync(tmp, JSON.stringify({ version: 1, observations: next }));
    renameSync(tmp, p);
    LIVE_CALIBRATION_PROFILE_CACHE.delete(p);
    return true;
  } catch {
    return false;
  }
}

/**
 * Turns live comps / heuristic ratios into a per-(base-type, ilvl-band) calibration profile.
 * Ratios are live/heuristic (observed/predicted), shrunk in log space by n/(n+2) and clamped to [0.25, 4].
 */
export function buildLiveCalibrationProfile(
  observations: readonly LiveCalibrationObservation[],
): LiveCalibrationProfileReport {
  const grouped = new Map<string, number[]>();
  let usable = 0;
  for (const obs of observations) {
    if (!obs || typeof obs.calibrationRatio !== "number" || !Number.isFinite(obs.calibrationRatio) || obs.calibrationRatio <= 0) {
      continue;
    }
    const key =
      typeof obs.bucketKey === "string" && obs.bucketKey
        ? obs.bucketKey
        : pricingCalibrationBucketKey({ itemClass: obs.itemClass, baseType: obs.baseType, ilvl: obs.ilvl });
    const list = grouped.get(key);
    if (list) list.push(obs.calibrationRatio);
    else grouped.set(key, [obs.calibrationRatio]);
    usable++;
  }

  const buckets: LiveCalibrationBucket[] = [];
  const bucketMultipliers: Record<string, number> = {};
  for (const [key, ratios] of [...grouped.entries()].sort((a, b) => a[0].localeCompare(b[0]))) {
    const sampleCount = ratios.length;
    const medianRatio = median(ratios);
    const clamped = Math.max(0.25, Math.min(4, medianRatio));
    const weight = sampleCount / (sampleCount + 2);
    const shrunk = Math.exp(Math.log(clamped) * weight);
    const multiplier = roundTo(shrunk, 3);
    const applied = sampleCount >= MIN_LIVE_CALIBRATION_SAMPLES && Math.abs(Math.log(multiplier)) >= LIVE_CALIBRATION_MIN_ABS_LOG;
    buckets.push({ key, sampleCount, medianRatio: roundTo(medianRatio, 3), multiplier: applied ? multiplier : 1, applied });
    if (applied) bucketMultipliers[key] = multiplier;
  }

  const profile: PricingCalibrationProfile = {
    globalMultiplier: 1,
    ...(Object.keys(bucketMultipliers).length > 0 ? { bucketMultipliers } : {}),
  };
  return {
    observationCount: usable,
    bucketCount: buckets.length,
    appliedBucketCount: Object.keys(bucketMultipliers).length,
    profile,
    buckets,
  };
}

const LIVE_CALIBRATION_PROFILE_CACHE = new Map<
  string,
  { mtimeMs: number; size: number; profile: PricingCalibrationProfile | undefined }
>();

/** Loads persisted live observations and returns the feedback profile, or undefined when no bucket qualifies. Cached by (filePath, mtimeMs, size). */
export function loadLiveCalibrationProfile(filePath?: string): PricingCalibrationProfile | undefined {
  const p = resolveLiveCalibrationFilePath(filePath);
  if (!p) return undefined;
  let st;
  try {
    st = statSync(p, { throwIfNoEntry: false });
  } catch {
    return undefined;
  }
  if (!st || !st.isFile()) {
    LIVE_CALIBRATION_PROFILE_CACHE.delete(p);
    return undefined;
  }
  const cached = LIVE_CALIBRATION_PROFILE_CACHE.get(p);
  if (cached && cached.mtimeMs === st.mtimeMs && cached.size === st.size) {
    return cached.profile;
  }
  const report = buildLiveCalibrationProfile(loadLiveCalibrationObservations(p));
  const profile = report.appliedBucketCount > 0 ? report.profile : undefined;
  if (LIVE_CALIBRATION_PROFILE_CACHE.size >= 32) LIVE_CALIBRATION_PROFILE_CACHE.clear();
  LIVE_CALIBRATION_PROFILE_CACHE.set(p, { mtimeMs: st.mtimeMs, size: st.size, profile });
  return profile;
}
