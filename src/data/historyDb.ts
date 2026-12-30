import { existsSync, mkdirSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";

const DAY_MS = 86_400_000;
const DEFAULT_STALE_ASK_MS = DAY_MS;
const Z_95 = 1.959963984540054;

export interface HistoryDbOptions {
  /** Override SQLite file path (defaults to `EXILE_MCP_HISTORY_DB` or `~/.exile-mcp/cache/history.sqlite`). */
  dbPath?: string;
}

export interface PriceObservationInput extends HistoryDbOptions {
  league: string;
  itemKey: string;
  listingId: string;
  priceAmount: number;
  priceCurrency: string;
  /** Optional snapshot batch identifier grouping listings seen in the same Trade2 query. */
  snapshotId?: string;
  itemName?: string;
  queryId?: string;
  priceChaos?: number;
  priceDivine?: number;
  seller?: string;
  indexedAt?: number;
  observedAt?: number;
  metadata?: Record<string, unknown>;
}

export interface PriceObservationRecord {
  id: number;
  observedAt: number;
  snapshotId: string | null;
  league: string;
  itemKey: string;
  itemName: string | null;
  queryId: string | null;
  listingId: string;
  priceAmount: number;
  priceCurrency: string;
  priceChaos: number | null;
  priceDivine: number | null;
  seller: string | null;
  indexedAt: number | null;
  metadata: Record<string, unknown> | null;
}

export interface QueryPriceHistoryOptions extends HistoryDbOptions {
  league: string;
  itemKey: string;
  sinceMs?: number;
  untilMs?: number;
  limit?: number;
}

export interface PriceHistoryResult {
  league: string;
  itemKey: string;
  count: number;
  uniqueListings: number;
  minPriceAmount: number | null;
  maxPriceAmount: number | null;
  medianPriceAmount: number | null;
  medianPriceChaos: number | null;
  observations: PriceObservationRecord[];
}

export interface DetectSoldDisappearancesOptions extends HistoryDbOptions {
  league: string;
  itemKey: string;
  sinceMs?: number;
  untilMs?: number;
  /** Listings remaining active for at least this duration are flagged as stale asks (default 24h). */
  staleAfterMs?: number;
  /** Consecutive trailing snapshots a listing must be missing to count as disappeared (default 1). */
  minConsecutiveMissing?: number;
}

export interface DisappearedListing {
  listingId: string;
  seller: string | null;
  firstSeenAt: number;
  lastSeenAt: number;
  disappearedAfterSnapshotAt: number;
  seenCount: number;
  consecutiveMissingSnapshots: number;
  reappearedCount: number;
  listedDurationMs: number;
  timeToDisappearMs: number;
  firstPriceAmount: number;
  lastPriceAmount: number;
  priceCurrency: string;
  lastPriceChaos: number | null;
  lastPriceDivine: number | null;
}

export interface ActiveListing {
  listingId: string;
  seller: string | null;
  firstSeenAt: number;
  lastSeenAt: number;
  seenCount: number;
  ageMs: number;
  isStaleAsk: boolean;
  reappearedCount: number;
  firstPriceAmount: number;
  lastPriceAmount: number;
  priceCurrency: string;
  lastPriceChaos: number | null;
  lastPriceDivine: number | null;
}

export interface SoldDisappearanceReport {
  league: string;
  itemKey: string;
  snapshotCount: number;
  totalUniqueListings: number;
  disappearedCount: number;
  activeCount: number;
  staleAskCount: number;
  medianDisappearedPriceAmount: number | null;
  medianActivePriceAmount: number | null;
  medianDisappearedPriceChaos: number | null;
  medianActivePriceChaos: number | null;
  disappeared: DisappearedListing[];
  active: ActiveListing[];
  summary: string;
}

export interface CraftOutcomeInput extends HistoryDbOptions {
  method: string;
  itemClass: string;
  ilvl: number;
  targetMod: string;
  hit: boolean;
  theoreticalProb?: number;
  costChaos?: number;
  costDivine?: number;
  source?: string;
  recordedAt?: number;
  metadata?: Record<string, unknown>;
}

export interface QueryEmpiricalHitRateOptions extends HistoryDbOptions {
  method: string;
  itemClass: string;
  targetMod: string;
  ilvl?: number;
  sinceMs?: number;
  untilMs?: number;
  /** Override theoretical probability to compare against (otherwise averages stored `theoretical_prob`). */
  theoreticalProb?: number;
  /** Minimum observed attempts required before setting `disagreesWithTheory` (default 20). */
  minSamplesForFlag?: number;
  /** Critical z-score for Wilson confidence interval (default 1.959963984540054 for 95% CI). */
  z?: number;
}

export interface WilsonInterval {
  lower: number;
  upper: number;
  center: number;
  halfWidth: number;
  z: number;
}

export interface EmpiricalHitRateResult {
  method: string;
  itemClass: string;
  ilvl: number | null;
  targetMod: string;
  attempts: number;
  hits: number;
  misses: number;
  observedRate: number | null;
  wilson95: WilsonInterval | null;
  theoreticalProb: number | null;
  ratioObservedToTheory: number | null;
  outsideCi: boolean;
  disagreesWithTheory: boolean;
  avgCostChaos: number | null;
  avgCostDivine: number | null;
  warning: string | null;
}

export interface PruneHistoryOptions extends HistoryDbOptions {
  /** Override current clock (ms since epoch) for deterministic tests. */
  nowMs?: number;
  /** Run passive WAL checkpoint after deleting rows (default true). */
  checkpoint?: boolean;
}

export interface PruneHistoryResult {
  cutoffMs: number;
  deletedPriceObservations: number;
  deletedCraftOutcomes: number;
  totalDeleted: number;
}

interface Migration {
  version: number;
  name: string;
  up(db: DatabaseSync): void;
}

const MIGRATIONS: readonly Migration[] = [
  {
    version: 1,
    name: "initial_history_schema",
    up(db) {
      db.exec(`
        CREATE TABLE IF NOT EXISTS price_observations (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          observed_at INTEGER NOT NULL,
          snapshot_id TEXT,
          league TEXT NOT NULL,
          item_key TEXT NOT NULL,
          item_name TEXT,
          query_id TEXT,
          listing_id TEXT NOT NULL,
          price_amount REAL NOT NULL,
          price_currency TEXT NOT NULL,
          price_chaos REAL,
          price_divine REAL,
          seller TEXT,
          indexed_at INTEGER,
          metadata_json TEXT
        );
        CREATE INDEX IF NOT EXISTS idx_price_obs_item_time
          ON price_observations(league, item_key, observed_at ASC, id ASC);
        CREATE INDEX IF NOT EXISTS idx_price_obs_listing
          ON price_observations(league, item_key, listing_id, observed_at DESC);
        CREATE INDEX IF NOT EXISTS idx_price_obs_time
          ON price_observations(observed_at);

        CREATE TABLE IF NOT EXISTS craft_outcomes (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          recorded_at INTEGER NOT NULL,
          method TEXT NOT NULL,
          item_class TEXT NOT NULL,
          ilvl INTEGER NOT NULL,
          target_mod TEXT NOT NULL,
          hit INTEGER NOT NULL CHECK (hit IN (0, 1)),
          theoretical_prob REAL,
          cost_chaos REAL,
          cost_divine REAL,
          source TEXT,
          metadata_json TEXT
        );
        CREATE INDEX IF NOT EXISTS idx_craft_outcomes_key
          ON craft_outcomes(method, item_class, ilvl, target_mod, recorded_at DESC);
        CREATE INDEX IF NOT EXISTS idx_craft_outcomes_time
          ON craft_outcomes(recorded_at);
      `);
    },
  },
];

const openHandles = new Map<string, DatabaseSync>();

/** Returns the default history WAL SQLite path (`~/.exile-mcp/cache/history.sqlite`). */
export function getDefaultHistoryDbPath(): string {
  return join(homedir(), ".exile-mcp", "cache", "history.sqlite");
}

/** Resolves the active history database path (`dbPath` -> `EXILE_MCP_HISTORY_DB` -> default). */
export function resolveHistoryDbPath(dbPath?: string): string {
  const explicit = dbPath?.trim();
  if (explicit) return resolve(explicit);
  const envPath = process.env.EXILE_MCP_HISTORY_DB?.trim();
  if (envPath) return resolve(envPath);
  return resolve(getDefaultHistoryDbPath());
}

/** Closes one cached history DB handle, or all handles when `dbPath` is omitted. */
export function closeHistoryDb(dbPath?: string): void {
  if (dbPath?.trim()) {
    const resolved = resolveHistoryDbPath(dbPath);
    const handle = openHandles.get(resolved);
    if (handle) {
      try {
        handle.close();
      } catch {
        // ignore close errors
      }
      openHandles.delete(resolved);
    }
    return;
  }

  for (const [key, handle] of openHandles.entries()) {
    try {
      handle.close();
    } catch {
      // ignore close errors
    }
    openHandles.delete(key);
  }
}

function applyMigrations(db: DatabaseSync): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      version INTEGER PRIMARY KEY,
      name TEXT NOT NULL,
      applied_at INTEGER NOT NULL
    );
  `);

  const appliedRows = db.prepare("SELECT version FROM schema_migrations").all() as Array<{
    version: number;
  }>;
  const applied = new Set<number>(appliedRows.map((r) => Number(r.version)));
  const insertMigration = db.prepare(
    "INSERT INTO schema_migrations (version, name, applied_at) VALUES (?, ?, ?)",
  );

  for (const migration of MIGRATIONS) {
    if (applied.has(migration.version)) continue;
    db.exec("BEGIN IMMEDIATE;");
    try {
      migration.up(db);
      insertMigration.run(migration.version, migration.name, Date.now());
      db.exec("COMMIT;");
    } catch (err) {
      db.exec("ROLLBACK;");
      throw err;
    }
  }
}

function openHistoryDb(dbPath?: string): DatabaseSync {
  const resolved = resolveHistoryDbPath(dbPath);
  const existing = openHandles.get(resolved);
  if (existing && existsSync(resolved)) {
    return existing;
  }
  if (existing) {
    closeHistoryDb(resolved);
  }

  mkdirSync(dirname(resolved), { recursive: true });
  const db = new DatabaseSync(resolved);
  db.exec("PRAGMA journal_mode = WAL;");
  db.exec("PRAGMA synchronous = NORMAL;");
  db.exec("PRAGMA busy_timeout = 3000;");
  db.exec("PRAGMA foreign_keys = ON;");
  applyMigrations(db);
  openHandles.set(resolved, db);
  return db;
}

/** Returns the current applied schema migration version for the history DB. */
export function getHistorySchemaVersion(opts: HistoryDbOptions = {}): number {
  const db = openHistoryDb(opts.dbPath);
  const row = db
    .prepare("SELECT COALESCE(MAX(version), 0) AS version FROM schema_migrations")
    .get() as { version?: number } | undefined;
  return Number(row?.version ?? 0);
}

/** Computes the Wilson score confidence interval for a binomial proportion. */
export function computeWilsonInterval(
  hits: number,
  attempts: number,
  z = Z_95,
): WilsonInterval | null {
  if (!Number.isFinite(attempts) || attempts <= 0) return null;
  if (!Number.isFinite(hits) || hits < 0 || hits > attempts) {
    throw new RangeError(`hits (${hits}) must be between 0 and attempts (${attempts})`);
  }
  const pHat = hits / attempts;
  const z2 = z * z;
  const denom = 1 + z2 / attempts;
  const center = (pHat + z2 / (2 * attempts)) / denom;
  const halfWidth = (z * Math.sqrt((pHat * (1 - pHat) + z2 / (4 * attempts)) / attempts)) / denom;
  return {
    lower: hits === 0 ? 0 : Math.max(0, center - halfWidth),
    upper: hits === attempts ? 1 : Math.min(1, center + halfWidth),
    center,
    halfWidth,
    z,
  };
}

function median(values: number[]): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 0 ? (sorted[mid - 1]! + sorted[mid]!) / 2 : sorted[mid]!;
}

function parseMetadata(raw: string | null): Record<string, unknown> | null {
  if (!raw) return null;
  try {
    return JSON.parse(raw) as Record<string, unknown>;
  } catch {
    return null;
  }
}

function requireNonEmpty(value: string, label: string): string {
  const trimmed = value.trim();
  if (!trimmed) throw new RangeError(`${label} must be a non-empty string`);
  return trimmed;
}

function finiteOrNull(value: number | undefined): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

/** Appends a single Trade2 listing price observation to `price_observations`. */
export function recordPriceObservation(input: PriceObservationInput): {
  id: number;
  observedAt: number;
} {
  const league = requireNonEmpty(input.league, "league");
  const itemKey = requireNonEmpty(input.itemKey, "itemKey");
  const listingId = requireNonEmpty(input.listingId, "listingId");
  const priceCurrency = requireNonEmpty(input.priceCurrency, "priceCurrency").toLowerCase();
  if (!Number.isFinite(input.priceAmount) || input.priceAmount < 0) {
    throw new RangeError(`priceAmount must be a finite non-negative number (got ${input.priceAmount})`);
  }

  const observedAt =
    typeof input.observedAt === "number" && Number.isFinite(input.observedAt)
      ? Math.trunc(input.observedAt)
      : Date.now();
  const db = openHistoryDb(input.dbPath);

  const info = db
    .prepare(
      `INSERT INTO price_observations
        (observed_at, snapshot_id, league, item_key, item_name, query_id, listing_id, price_amount, price_currency, price_chaos, price_divine, seller, indexed_at, metadata_json)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(
      observedAt,
      input.snapshotId?.trim() || null,
      league,
      itemKey,
      input.itemName?.trim() || null,
      input.queryId?.trim() || null,
      listingId,
      input.priceAmount,
      priceCurrency,
      finiteOrNull(input.priceChaos),
      finiteOrNull(input.priceDivine),
      input.seller?.trim() || null,
      finiteOrNull(input.indexedAt) !== null ? Math.trunc(input.indexedAt!) : null,
      input.metadata ? JSON.stringify(input.metadata) : null,
    );

  return { id: Number(info.lastInsertRowid), observedAt };
}

/** Queries append-only price observations for a league + item key within an optional window. */
export function queryPriceHistory(opts: QueryPriceHistoryOptions): PriceHistoryResult {
  const league = requireNonEmpty(opts.league, "league");
  const itemKey = requireNonEmpty(opts.itemKey, "itemKey");
  const limit = Math.max(1, Math.min(10_000, Math.trunc(opts.limit ?? 1_000)));
  const db = openHistoryDb(opts.dbPath);

  const clauses = ["league = ?", "item_key = ?"];
  const params: Array<string | number> = [league, itemKey];

  if (typeof opts.sinceMs === "number" && Number.isFinite(opts.sinceMs)) {
    clauses.push("observed_at >= ?");
    params.push(Math.trunc(opts.sinceMs));
  }
  if (typeof opts.untilMs === "number" && Number.isFinite(opts.untilMs)) {
    clauses.push("observed_at <= ?");
    params.push(Math.trunc(opts.untilMs));
  }
  params.push(limit);

  const rows = db
    .prepare(
      `SELECT id, observed_at, snapshot_id, league, item_key, item_name, query_id, listing_id,
              price_amount, price_currency, price_chaos, price_divine, seller, indexed_at, metadata_json
       FROM price_observations
       WHERE ${clauses.join(" AND ")}
       ORDER BY observed_at ASC, id ASC
       LIMIT ?`,
    )
    .all(...params) as Array<{
    id: number;
    observed_at: number;
    snapshot_id: string | null;
    league: string;
    item_key: string;
    item_name: string | null;
    query_id: string | null;
    listing_id: string;
    price_amount: number;
    price_currency: string;
    price_chaos: number | null;
    price_divine: number | null;
    seller: string | null;
    indexed_at: number | null;
    metadata_json: string | null;
  }>;

  const observations: PriceObservationRecord[] = rows.map((r) => ({
    id: Number(r.id),
    observedAt: Number(r.observed_at),
    snapshotId: r.snapshot_id != null ? String(r.snapshot_id) : null,
    league: String(r.league),
    itemKey: String(r.item_key),
    itemName: r.item_name != null ? String(r.item_name) : null,
    queryId: r.query_id != null ? String(r.query_id) : null,
    listingId: String(r.listing_id),
    priceAmount: Number(r.price_amount),
    priceCurrency: String(r.price_currency),
    priceChaos: r.price_chaos != null ? Number(r.price_chaos) : null,
    priceDivine: r.price_divine != null ? Number(r.price_divine) : null,
    seller: r.seller != null ? String(r.seller) : null,
    indexedAt: r.indexed_at != null ? Number(r.indexed_at) : null,
    metadata: parseMetadata(r.metadata_json),
  }));

  const uniqueListings = new Set(observations.map((o) => o.listingId)).size;
  const amounts = observations.map((o) => o.priceAmount);
  const chaosValues = observations
    .map((o) => o.priceChaos)
    .filter((v): v is number => v !== null && Number.isFinite(v));

  return {
    league,
    itemKey,
    count: observations.length,
    uniqueListings,
    minPriceAmount: amounts.length > 0 ? Math.min(...amounts) : null,
    maxPriceAmount: amounts.length > 0 ? Math.max(...amounts) : null,
    medianPriceAmount: median(amounts),
    medianPriceChaos: median(chaosValues),
    observations,
  };
}

/**
 * Compares ordered snapshots for `(league, itemKey)` to distinguish listings that
 * disappeared between snapshots (likely sold/delisted) from persistent active asks
 * (potentially stale/overpriced).
 */
export function detectSoldDisappearances(
  opts: DetectSoldDisappearancesOptions,
): SoldDisappearanceReport {
  const league = requireNonEmpty(opts.league, "league");
  const itemKey = requireNonEmpty(opts.itemKey, "itemKey");
  const staleAfterMs = Math.max(0, opts.staleAfterMs ?? DEFAULT_STALE_ASK_MS);
  const minConsecutiveMissing = Math.max(1, Math.trunc(opts.minConsecutiveMissing ?? 1));

  const history = queryPriceHistory({
    league,
    itemKey,
    sinceMs: opts.sinceMs,
    untilMs: opts.untilMs,
    limit: 10_000,
    dbPath: opts.dbPath,
  });

  if (history.observations.length === 0) {
    return {
      league,
      itemKey,
      snapshotCount: 0,
      totalUniqueListings: 0,
      disappearedCount: 0,
      activeCount: 0,
      staleAskCount: 0,
      medianDisappearedPriceAmount: null,
      medianActivePriceAmount: null,
      medianDisappearedPriceChaos: null,
      medianActivePriceChaos: null,
      disappeared: [],
      active: [],
      summary: "No price observations recorded for this item.",
    };
  }

  interface SnapshotBucket {
    key: string;
    observedAt: number;
    listingIds: Set<string>;
  }

  const snapshotMap = new Map<string, SnapshotBucket>();
  const snapshots: SnapshotBucket[] = [];

  interface ListingTrack {
    listingId: string;
    seller: string | null;
    firstSeenAt: number;
    lastSeenAt: number;
    firstSnapshotIdx: number;
    lastSnapshotIdx: number;
    seenSnapshotIndices: Set<number>;
    firstPriceAmount: number;
    lastPriceAmount: number;
    priceCurrency: string;
    lastPriceChaos: number | null;
    lastPriceDivine: number | null;
  }

  const tracks = new Map<string, ListingTrack>();

  for (const obs of history.observations) {
    const snapKey = obs.snapshotId ? `snap:${obs.snapshotId}` : `ts:${obs.observedAt}`;
    let bucket = snapshotMap.get(snapKey);
    if (!bucket) {
      bucket = { key: snapKey, observedAt: obs.observedAt, listingIds: new Set() };
      snapshotMap.set(snapKey, bucket);
      snapshots.push(bucket);
    } else if (obs.observedAt > bucket.observedAt) {
      bucket.observedAt = obs.observedAt;
    }
    bucket.listingIds.add(obs.listingId);
  }

  // Sort snapshots chronologically so disappearance indices are deterministic.
  snapshots.sort((a, b) => a.observedAt - b.observedAt);
  const snapIndexByKey = new Map<string, number>();
  for (let i = 0; i < snapshots.length; i++) {
    snapIndexByKey.set(snapshots[i]!.key, i);
  }

  for (const obs of history.observations) {
    const snapKey = obs.snapshotId ? `snap:${obs.snapshotId}` : `ts:${obs.observedAt}`;
    const snapIdx = snapIndexByKey.get(snapKey)!;
    const existing = tracks.get(obs.listingId);
    if (!existing) {
      tracks.set(obs.listingId, {
        listingId: obs.listingId,
        seller: obs.seller,
        firstSeenAt: obs.observedAt,
        lastSeenAt: obs.observedAt,
        firstSnapshotIdx: snapIdx,
        lastSnapshotIdx: snapIdx,
        seenSnapshotIndices: new Set([snapIdx]),
        firstPriceAmount: obs.priceAmount,
        lastPriceAmount: obs.priceAmount,
        priceCurrency: obs.priceCurrency,
        lastPriceChaos: obs.priceChaos,
        lastPriceDivine: obs.priceDivine,
      });
    } else {
      if (obs.observedAt < existing.firstSeenAt) existing.firstSeenAt = obs.observedAt;
      if (obs.observedAt >= existing.lastSeenAt) {
        existing.lastSeenAt = obs.observedAt;
        existing.lastPriceAmount = obs.priceAmount;
        existing.priceCurrency = obs.priceCurrency;
        existing.lastPriceChaos = obs.priceChaos;
        existing.lastPriceDivine = obs.priceDivine;
        if (obs.seller) existing.seller = obs.seller;
      }
      if (snapIdx < existing.firstSnapshotIdx) existing.firstSnapshotIdx = snapIdx;
      if (snapIdx > existing.lastSnapshotIdx) existing.lastSnapshotIdx = snapIdx;
      existing.seenSnapshotIndices.add(snapIdx);
    }
  }

  const lastIdx = snapshots.length - 1;
  const latestAt = snapshots[lastIdx]!.observedAt;
  const disappeared: DisappearedListing[] = [];
  const active: ActiveListing[] = [];

  for (const t of tracks.values()) {
    let reappearedCount = 0;
    let wasMissing = false;
    for (let i = t.firstSnapshotIdx + 1; i <= t.lastSnapshotIdx; i++) {
      if (!t.seenSnapshotIndices.has(i)) {
        wasMissing = true;
      } else if (wasMissing) {
        reappearedCount++;
        wasMissing = false;
      }
    }

    const consecutiveMissing = lastIdx - t.lastSnapshotIdx;
    if (snapshots.length >= 2 && consecutiveMissing >= minConsecutiveMissing) {
      const disappearedAfterSnapshotAt = snapshots[t.lastSnapshotIdx + 1]!.observedAt;
      disappeared.push({
        listingId: t.listingId,
        seller: t.seller,
        firstSeenAt: t.firstSeenAt,
        lastSeenAt: t.lastSeenAt,
        disappearedAfterSnapshotAt,
        seenCount: t.seenSnapshotIndices.size,
        consecutiveMissingSnapshots: consecutiveMissing,
        reappearedCount,
        listedDurationMs: Math.max(0, t.lastSeenAt - t.firstSeenAt),
        timeToDisappearMs: Math.max(0, disappearedAfterSnapshotAt - t.firstSeenAt),
        firstPriceAmount: t.firstPriceAmount,
        lastPriceAmount: t.lastPriceAmount,
        priceCurrency: t.priceCurrency,
        lastPriceChaos: t.lastPriceChaos,
        lastPriceDivine: t.lastPriceDivine,
      });
    } else {
      const ageMs = Math.max(0, latestAt - t.firstSeenAt);
      active.push({
        listingId: t.listingId,
        seller: t.seller,
        firstSeenAt: t.firstSeenAt,
        lastSeenAt: t.lastSeenAt,
        seenCount: t.seenSnapshotIndices.size,
        ageMs,
        isStaleAsk: ageMs >= staleAfterMs,
        reappearedCount,
        firstPriceAmount: t.firstPriceAmount,
        lastPriceAmount: t.lastPriceAmount,
        priceCurrency: t.priceCurrency,
        lastPriceChaos: t.lastPriceChaos,
        lastPriceDivine: t.lastPriceDivine,
      });
    }
  }

  disappeared.sort((a, b) => b.disappearedAfterSnapshotAt - a.disappearedAfterSnapshotAt);
  active.sort((a, b) => b.ageMs - a.ageMs);

  const staleAskCount = active.filter((l) => l.isStaleAsk).length;
  const medianDisappearedPriceAmount = median(disappeared.map((l) => l.lastPriceAmount));
  const medianActivePriceAmount = median(active.map((l) => l.lastPriceAmount));
  const medianDisappearedPriceChaos = median(
    disappeared.map((l) => l.lastPriceChaos).filter((v): v is number => v !== null),
  );
  const medianActivePriceChaos = median(
    active.map((l) => l.lastPriceChaos).filter((v): v is number => v !== null),
  );

  const summary =
    snapshots.length < 2
      ? `Only 1 snapshot observed (${active.length} active listing${active.length === 1 ? "" : "s"}); need >=2 snapshots to detect disappeared listings.`
      : `${disappeared.length} disappeared vs ${active.length} active (${staleAskCount} stale ask${staleAskCount === 1 ? "" : "s"}) across ${snapshots.length} snapshots.`;

  return {
    league,
    itemKey,
    snapshotCount: snapshots.length,
    totalUniqueListings: tracks.size,
    disappearedCount: disappeared.length,
    activeCount: active.length,
    staleAskCount,
    medianDisappearedPriceAmount,
    medianActivePriceAmount,
    medianDisappearedPriceChaos,
    medianActivePriceChaos,
    disappeared,
    active,
    summary,
  };
}

/** Appends a single empirical craft-hit outcome to `craft_outcomes`. */
export function recordCraftOutcome(input: CraftOutcomeInput): {
  id: number;
  recordedAt: number;
} {
  const method = requireNonEmpty(input.method, "method").toLowerCase();
  const itemClass = requireNonEmpty(input.itemClass, "itemClass");
  const targetMod = requireNonEmpty(input.targetMod, "targetMod");
  if (!Number.isFinite(input.ilvl) || input.ilvl < 1) {
    throw new RangeError(`ilvl must be a finite integer >= 1 (got ${input.ilvl})`);
  }
  if (input.theoreticalProb !== undefined) {
    if (
      !Number.isFinite(input.theoreticalProb) ||
      input.theoreticalProb < 0 ||
      input.theoreticalProb > 1
    ) {
      throw new RangeError(
        `theoreticalProb must be between 0 and 1 (got ${input.theoreticalProb})`,
      );
    }
  }

  const recordedAt =
    typeof input.recordedAt === "number" && Number.isFinite(input.recordedAt)
      ? Math.trunc(input.recordedAt)
      : Date.now();
  const db = openHistoryDb(input.dbPath);

  const info = db
    .prepare(
      `INSERT INTO craft_outcomes
        (recorded_at, method, item_class, ilvl, target_mod, hit, theoretical_prob, cost_chaos, cost_divine, source, metadata_json)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(
      recordedAt,
      method,
      itemClass,
      Math.trunc(input.ilvl),
      targetMod,
      input.hit ? 1 : 0,
      finiteOrNull(input.theoreticalProb),
      finiteOrNull(input.costChaos),
      finiteOrNull(input.costDivine),
      input.source?.trim() || null,
      input.metadata ? JSON.stringify(input.metadata) : null,
    );

  return { id: Number(info.lastInsertRowid), recordedAt };
}

/**
 * Computes empirical hit rate and Wilson 95% confidence interval for a craft target,
 * comparing against the theoretical weight estimate to flag real-world drift.
 */
export function queryEmpiricalHitRate(opts: QueryEmpiricalHitRateOptions): EmpiricalHitRateResult {
  const method = requireNonEmpty(opts.method, "method").toLowerCase();
  const itemClass = requireNonEmpty(opts.itemClass, "itemClass");
  const targetMod = requireNonEmpty(opts.targetMod, "targetMod");
  const minSamples = Math.max(1, Math.trunc(opts.minSamplesForFlag ?? 20));
  const z = typeof opts.z === "number" && Number.isFinite(opts.z) && opts.z > 0 ? opts.z : Z_95;
  const db = openHistoryDb(opts.dbPath);

  const clauses = ["method = ?", "item_class = ?", "target_mod = ?"];
  const params: Array<string | number> = [method, itemClass, targetMod];
  const ilvlFilter =
    typeof opts.ilvl === "number" && Number.isFinite(opts.ilvl) ? Math.trunc(opts.ilvl) : null;

  if (ilvlFilter !== null) {
    clauses.push("ilvl = ?");
    params.push(ilvlFilter);
  }
  if (typeof opts.sinceMs === "number" && Number.isFinite(opts.sinceMs)) {
    clauses.push("recorded_at >= ?");
    params.push(Math.trunc(opts.sinceMs));
  }
  if (typeof opts.untilMs === "number" && Number.isFinite(opts.untilMs)) {
    clauses.push("recorded_at <= ?");
    params.push(Math.trunc(opts.untilMs));
  }

  const row = db
    .prepare(
      `SELECT
         COUNT(*) AS attempts,
         COALESCE(SUM(hit), 0) AS hits,
         AVG(theoretical_prob) AS avg_theory,
         AVG(cost_chaos) AS avg_cost_chaos,
         AVG(cost_divine) AS avg_cost_divine
       FROM craft_outcomes
       WHERE ${clauses.join(" AND ")}`,
    )
    .get(...params) as
    | {
        attempts: number;
        hits: number;
        avg_theory: number | null;
        avg_cost_chaos: number | null;
        avg_cost_divine: number | null;
      }
    | undefined;

  const attempts = Number(row?.attempts ?? 0);
  const hits = Number(row?.hits ?? 0);
  const misses = Math.max(0, attempts - hits);
  const observedRate = attempts > 0 ? hits / attempts : null;
  const wilson95 = computeWilsonInterval(hits, attempts, z);

  const theoreticalProb =
    typeof opts.theoreticalProb === "number" && Number.isFinite(opts.theoreticalProb)
      ? opts.theoreticalProb
      : row?.avg_theory != null && Number.isFinite(Number(row.avg_theory))
        ? Number(row.avg_theory)
        : null;

  const ratioObservedToTheory =
    observedRate !== null && theoreticalProb !== null && theoreticalProb > 0
      ? observedRate / theoreticalProb
      : null;

  const outsideCi =
    wilson95 !== null &&
    theoreticalProb !== null &&
    (theoreticalProb < wilson95.lower || theoreticalProb > wilson95.upper);

  const disagreesWithTheory = outsideCi && attempts >= minSamples;

  let warning: string | null = null;
  if (disagreesWithTheory && wilson95 && theoreticalProb !== null && observedRate !== null) {
    warning = `Observed hit rate ${(observedRate * 100).toFixed(2)}% (95% CI ${(wilson95.lower * 100).toFixed(2)}%-${(wilson95.upper * 100).toFixed(2)}%, n=${attempts}) diverges from theoretical estimate ${(theoreticalProb * 100).toFixed(2)}%.`;
  }

  return {
    method,
    itemClass,
    ilvl: ilvlFilter,
    targetMod,
    attempts,
    hits,
    misses,
    observedRate,
    wilson95,
    theoreticalProb,
    ratioObservedToTheory,
    outsideCi,
    disagreesWithTheory,
    avgCostChaos: row?.avg_cost_chaos != null ? Number(row.avg_cost_chaos) : null,
    avgCostDivine: row?.avg_cost_divine != null ? Number(row.avg_cost_divine) : null,
    warning,
  };
}

/**
 * Deletes price observations and craft outcomes older than `days` days.
 * Runs inside a transaction and optionally triggers a passive WAL checkpoint.
 */
export function pruneHistoryOlderThanDays(
  days: number,
  opts: PruneHistoryOptions = {},
): PruneHistoryResult {
  if (!Number.isFinite(days) || days < 0) {
    throw new RangeError(`days must be a finite non-negative number (got ${days})`);
  }
  const nowMs =
    typeof opts.nowMs === "number" && Number.isFinite(opts.nowMs) ? opts.nowMs : Date.now();
  const cutoffMs = Math.trunc(nowMs - days * DAY_MS);
  const db = openHistoryDb(opts.dbPath);

  let deletedPriceObservations = 0;
  let deletedCraftOutcomes = 0;

  db.exec("BEGIN IMMEDIATE;");
  try {
    const pRes = db.prepare("DELETE FROM price_observations WHERE observed_at < ?").run(cutoffMs);
    const cRes = db.prepare("DELETE FROM craft_outcomes WHERE recorded_at < ?").run(cutoffMs);
    deletedPriceObservations = Number(pRes.changes ?? 0);
    deletedCraftOutcomes = Number(cRes.changes ?? 0);
    db.exec("COMMIT;");
  } catch (err) {
    db.exec("ROLLBACK;");
    throw err;
  }

  const totalDeleted = deletedPriceObservations + deletedCraftOutcomes;
  if (totalDeleted > 0 && opts.checkpoint !== false) {
    try {
      db.exec("PRAGMA wal_checkpoint(PASSIVE);");
    } catch {
      // ignore checkpoint contention
    }
  }

  return {
    cutoffMs,
    deletedPriceObservations,
    deletedCraftOutcomes,
    totalDeleted,
  };
}
