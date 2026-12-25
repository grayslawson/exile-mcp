import { createHash, randomBytes } from "node:crypto";
import {
  closeSync,
  existsSync,
  mkdirSync,
  openSync,
  readdirSync,
  readFileSync,
  renameSync,
  statSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { homedir, tmpdir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { DatabaseSync, type StatementSync } from "node:sqlite";

/** Default persistent disk cache TTL for Trade2 live searches (5 minutes). */
export const TRADE2_SEARCH_DISK_TTL_MS = 5 * 60_000;
/** Default persistent disk cache TTL for individual Trade2 /fetch item payloads (10 minutes). */
export const TRADE2_FETCH_DISK_TTL_MS = 10 * 60_000;
/** Default persistent disk cache TTL for Trade2 Currency Exchange rates (15 minutes). */
export const TRADE2_EXCHANGE_DISK_TTL_MS = 15 * 60_000;
/** Default maximum number of cached entries retained per namespace when no explicit override is provided. */
export const DEFAULT_MAX_DISK_CACHE_ENTRIES = 500;
/** Maximum serialized byte size of a single disk cache entry (2 MiB). */
export const MAX_DISK_CACHE_ENTRY_BYTES = 2 * 1024 * 1024;
/** Filename for the built-in `node:sqlite` WAL cache database inside the cache dir. */
export const TRADE2_CACHE_DB_FILENAME = "trade2-cache.sqlite";
/** Filename for cross-process shared Trade2 rate-limit state inside the cache dir. */
export const RATE_LIMIT_STATE_FILENAME = "rate-limit-state.json";
/** Filename for cross-process advisory lock protecting `rate-limit-state.json`. */
export const RATE_LIMIT_LOCK_FILENAME = "rate-limit-state.lock";
/** Default age after which an advisory lockfile is considered stale and taken over (5 seconds). */
export const DEFAULT_ADVISORY_LOCK_STALE_MS = 5_000;
const MAX_RATE_LIMIT_FILE_BYTES = 256 * 1024;
/** Age after which orphaned `.tmp.` files from crashed writes are swept (10 minutes). */
const STALE_TMP_MS = 10 * 60_000;
/** Amortized pruning interval for large namespaces. */
const PRUNE_EVERY_N_WRITES = 20;

const KNOWN_NAMESPACE_DIRS = [
  "data",
  "exchange",
  "search",
  "search-stale",
  "comp-level",
  "fetch-item",
] as const;

export type Trade2DiskCacheDirNamespace = (typeof KNOWN_NAMESPACE_DIRS)[number];

/** Independent per-namespace caps so `fetch-item` churn never evicts `data-stats` or `exchange`. */
export const DEFAULT_MAX_ENTRIES_BY_NAMESPACE: Record<Trade2DiskCacheDirNamespace, number> = {
  data: 64,
  exchange: 64,
  search: 250,
  "search-stale": 250,
  "comp-level": 250,
  "fetch-item": 500,
};

export interface Trade2DiskCacheOptions {
  /** Override cache directory. Also enables disk cache during VITEST runs for explicit testing. */
  cacheDir?: string;
  /** Maximum number of entries kept in this namespace. */
  maxEntries?: number;
  /** Optional freshness override (ms) relative to `saved_at` when reading an entry. */
  maxAgeMs?: number;
  /** Clock provider for deterministic tests (default `Date.now`). */
  nowImpl?: () => number;
  /** Opt out of reading and writing disk cache entries. */
  noCache?: boolean;
}

interface DiskCacheEnvelope<T> {
  v: 1;
  namespace: string;
  createdAt: number;
  expiresAt: number;
  value: T;
}

interface CachedTrade2Db {
  rootKey: string;
  dbPath: string;
  db: DatabaseSync;
  stmtGet: StatementSync;
  stmtPut: StatementSync;
  stmtDeleteOne: StatementSync;
  stmtDeleteExpiredNs: StatementSync;
  stmtDeleteExpiredAll: StatementSync;
  stmtCountNs: StatementSync;
  stmtPruneOldestNs: StatementSync;
  stmtListNamespaces: StatementSync;
  stmtClearAll: StatementSync;
}

interface TradeCacheRow {
  saved_at: number;
  expires_at: number;
  value_json: string;
}

/** Cached SQLite WAL connections keyed by resolved `cacheDir`. */
const dbCache = new Map<string, CachedTrade2Db>();
/** Tracks write counts per `(resolvedRootDir, namespace)` for amortized pruning. */
const writesSincePruneByKey = new Map<string, number>();

function isVitestEnv(): boolean {
  const v = process.env.VITEST;
  return Boolean(v && v !== "0" && v !== "false");
}

/**
 * On Windows, open SQLite handles cause `rmSync(tempDir, { recursive: true, force: true })`
 * to throw `EPERM` when tests clean up temp dirs without calling `closeTrade2DiskCache`.
 * Keep connections persistently cached outside Windows-under-VITEST.
 */
function shouldCloseHandleAfterOp(): boolean {
  return process.platform === "win32" && isVitestEnv();
}

/** Returns true when `EXILE_MCP_TRADE_NO_DISK_CACHE` disables persistent disk caching/state. */
export function isTrade2DiskCacheDisabled(): boolean {
  const v = process.env.EXILE_MCP_TRADE_NO_DISK_CACHE?.trim().toLowerCase();
  return v === "1" || v === "true" || v === "yes";
}

function parsePositiveMsEnv(envKey: string, fallbackMs: number): number {
  const raw = process.env[envKey]?.trim();
  if (!raw) return fallbackMs;
  const parsed = Number(raw);
  return Number.isFinite(parsed) && parsed >= 0 ? Math.trunc(parsed) : fallbackMs;
}

/** Resolves `/search` disk cache TTL (default 5 min, configurable via `EXILE_MCP_TRADE_SEARCH_CACHE_TTL_MS`). */
export function getTrade2SearchCacheTtlMs(overrideMs?: number): number {
  if (overrideMs !== undefined && Number.isFinite(overrideMs)) {
    return Math.max(0, Math.trunc(overrideMs));
  }
  return parsePositiveMsEnv("EXILE_MCP_TRADE_SEARCH_CACHE_TTL_MS", TRADE2_SEARCH_DISK_TTL_MS);
}

/** Resolves `/fetch` item disk cache TTL (default 10 min, configurable via `EXILE_MCP_TRADE_FETCH_CACHE_TTL_MS`). */
export function getTrade2FetchCacheTtlMs(overrideMs?: number): number {
  if (overrideMs !== undefined && Number.isFinite(overrideMs)) {
    return Math.max(0, Math.trunc(overrideMs));
  }
  return parsePositiveMsEnv("EXILE_MCP_TRADE_FETCH_CACHE_TTL_MS", TRADE2_FETCH_DISK_TTL_MS);
}

/**
 * Resolves the Trade2 disk cache directory, or returns `null` when disk caching is disabled.
 * Automatically disabled during `VITEST` unless `cacheDir` is explicitly provided so unit tests stay isolated.
 */
export function resolveTrade2CacheDir(cacheDir?: string): string | null {
  if (isTrade2DiskCacheDisabled()) return null;
  const explicit = cacheDir?.trim();
  if (explicit) return explicit;
  if (isVitestEnv()) return null;
  const envDir = process.env.EXILE_MCP_TRADE_CACHE_DIR?.trim();
  if (envDir) return envDir;
  return join(homedir(), ".exile-mcp", "cache", "trade2");
}

/**
 * Resolves the path for cross-process shared rate-limit state, or `null` when disabled
 * (e.g. `EXILE_MCP_TRADE_NO_DISK_CACHE=1` or under `VITEST` without explicit `cacheDir`/`explicitPath`).
 */
export function resolveTrade2RateLimitStatePath(cacheDir?: string, explicitPath?: string): string | null {
  if (isTrade2DiskCacheDisabled()) return null;
  const explicit = explicitPath?.trim();
  if (explicit) return explicit;
  const dir = resolveTrade2CacheDir(cacheDir);
  if (dir) return join(dir, RATE_LIMIT_STATE_FILENAME);
  if (isVitestEnv()) return null;
  return join(tmpdir(), "exile-mcp-trade2-ratelimit.json");
}

/** Resolves the advisory lockfile path paired with a rate-limit state file. */
export function resolveTrade2RateLimitLockPath(statePath: string): string {
  if (statePath.endsWith(".json")) {
    return `${statePath.slice(0, -5)}.lock`;
  }
  return `${statePath}.lock`;
}

/** Maps a logical cache namespace into its partitioned subdirectory name. */
export function resolveTrade2NamespaceFolder(namespace: string): string {
  const norm = namespace.trim().toLowerCase();
  if (norm === "data" || norm.startsWith("data-")) return "data";
  if (norm === "exchange" || norm.startsWith("exchange-")) return "exchange";
  if (norm === "search-stale") return "search-stale";
  if (norm === "search") return "search";
  if (norm === "comp-level" || norm.startsWith("comp-")) return "comp-level";
  if (norm === "fetch-item" || norm.startsWith("fetch-")) return "fetch-item";
  return norm.replace(/[^a-z0-9_-]+/g, "").slice(0, 24) || "entry";
}

/** Resolves the partitioned subdirectory path for a given cache root and logical namespace. */
export function resolveTrade2NamespaceDir(rootDir: string, namespace: string): string {
  return join(rootDir, resolveTrade2NamespaceFolder(namespace));
}

function defaultMaxEntriesForNamespace(namespace: string): number {
  const folder = resolveTrade2NamespaceFolder(namespace) as Trade2DiskCacheDirNamespace;
  return DEFAULT_MAX_ENTRIES_BY_NAMESPACE[folder] ?? DEFAULT_MAX_DISK_CACHE_ENTRIES;
}

/** Hashes `(namespace, key)` into a filesystem-safe `.json` filename (retained for legacy JSON fallback). */
export function hashTrade2CacheKey(namespace: string, key: string): string {
  const safeNs = namespace.toLowerCase().replace(/[^a-z0-9_-]+/g, "").slice(0, 24) || "entry";
  const digest = createHash("sha256").update(`${namespace}:${key}`).digest("hex");
  return `${safeNs}-${digest}.json`;
}

function safeUnlink(filePath: string): void {
  try {
    unlinkSync(filePath);
  } catch {
    // Best-effort cleanup; never throw on disk errors.
  }
}

function closeCachedEntry(entry: CachedTrade2Db): void {
  try {
    entry.db.close();
  } catch {
    // Ignore close errors during teardown or after external deletion.
  }
  if (dbCache.get(entry.rootKey) === entry) {
    dbCache.delete(entry.rootKey);
  }
}

function dropPruneCountersForRoot(rootKey: string): void {
  const prefix = `${rootKey}\0`;
  for (const k of writesSincePruneByKey.keys()) {
    if (k.startsWith(prefix)) writesSincePruneByKey.delete(k);
  }
}

/**
 * Closes the cached SQLite WAL handle for `cacheDir` (or all cached handles when omitted).
 * Safe to call repeatedly; never throws.
 */
export function closeTrade2DiskCache(cacheDir?: string): void {
  if (cacheDir !== undefined) {
    const trimmed = cacheDir.trim();
    if (!trimmed) return;
    const rootKey = resolve(trimmed);
    const existing = dbCache.get(rootKey);
    if (existing) closeCachedEntry(existing);
    return;
  }
  for (const entry of [...dbCache.values()]) {
    closeCachedEntry(entry);
  }
  dbCache.clear();
}

function openTrade2CacheDb(rootDir: string, createIfMissing: boolean): CachedTrade2Db | null {
  const rootKey = resolve(rootDir);
  const dbPath = join(rootKey, TRADE2_CACHE_DB_FILENAME);

  const cached = dbCache.get(rootKey);
  if (cached) {
    if (existsSync(cached.dbPath)) {
      return cached;
    }
    // Directory or DB file was deleted out from under us (e.g. test temp dir cleanup).
    closeCachedEntry(cached);
    dropPruneCountersForRoot(rootKey);
    if (!createIfMissing) return null;
  }

  if (!createIfMissing && !existsSync(dbPath)) {
    return null;
  }

  let db: DatabaseSync | null = null;
  try {
    if (createIfMissing) {
      mkdirSync(rootKey, { recursive: true });
    }
    db = new DatabaseSync(dbPath);
    db.exec(
      "PRAGMA journal_mode = WAL;" +
        "PRAGMA synchronous = NORMAL;" +
        "PRAGMA busy_timeout = 3000;" +
        "CREATE TABLE IF NOT EXISTS trade_cache (" +
        "namespace TEXT NOT NULL," +
        "key TEXT NOT NULL," +
        "saved_at INTEGER NOT NULL," +
        "expires_at INTEGER NOT NULL," +
        "value_json TEXT NOT NULL," +
        "PRIMARY KEY (namespace, key)" +
        ");" +
        "CREATE INDEX IF NOT EXISTS idx_trade_cache_ns_saved ON trade_cache (namespace, saved_at);",
    );

    const entry: CachedTrade2Db = {
      rootKey,
      dbPath,
      db,
      stmtGet: db.prepare(
        "SELECT saved_at, expires_at, value_json FROM trade_cache WHERE namespace = ? AND key = ?",
      ),
      stmtPut: db.prepare(
        "INSERT INTO trade_cache (namespace, key, saved_at, expires_at, value_json) " +
          "VALUES (?, ?, ?, ?, ?) " +
          "ON CONFLICT(namespace, key) DO UPDATE SET " +
          "saved_at = excluded.saved_at, expires_at = excluded.expires_at, value_json = excluded.value_json",
      ),
      stmtDeleteOne: db.prepare("DELETE FROM trade_cache WHERE namespace = ? AND key = ?"),
      stmtDeleteExpiredNs: db.prepare("DELETE FROM trade_cache WHERE namespace = ? AND expires_at <= ?"),
      stmtDeleteExpiredAll: db.prepare("DELETE FROM trade_cache WHERE expires_at <= ?"),
      stmtCountNs: db.prepare("SELECT COUNT(*) AS cnt FROM trade_cache WHERE namespace = ?"),
      stmtPruneOldestNs: db.prepare(
        "DELETE FROM trade_cache WHERE (namespace, key) IN (" +
          "SELECT namespace, key FROM trade_cache WHERE namespace = ? ORDER BY saved_at ASC, key ASC LIMIT ?" +
          ")",
      ),
      stmtListNamespaces: db.prepare("SELECT DISTINCT namespace FROM trade_cache"),
      stmtClearAll: db.prepare("DELETE FROM trade_cache"),
    };
    if (!shouldCloseHandleAfterOp()) {
      dbCache.set(rootKey, entry);
    }
    return entry;
  } catch {
    if (db) {
      try {
        db.close();
      } catch {
        // ignore
      }
    }
    return null;
  }
}

function maybeReleaseHandle(entry: CachedTrade2Db, forceClose = false): void {
  if (forceClose || shouldCloseHandleAfterOp()) {
    closeCachedEntry(entry);
  }
}

function pruneNamespaceInDb(entry: CachedTrade2Db, namespace: string, maxEntries: number, nowMs: number): number {
  const limit = Math.max(1, Math.trunc(Number.isFinite(maxEntries) ? maxEntries : DEFAULT_MAX_DISK_CACHE_ENTRIES));
  let removed = 0;
  const expRes = entry.stmtDeleteExpiredNs.run(namespace, nowMs);
  removed += Number(expRes.changes ?? 0);

  const countRow = entry.stmtCountNs.get(namespace) as { cnt?: number } | undefined;
  const total = Number(countRow?.cnt ?? 0);
  if (total > limit) {
    const excess = total - limit;
    const delRes = entry.stmtPruneOldestNs.run(namespace, excess);
    removed += Number(delRes.changes ?? 0);
  }
  return removed;
}

function readLegacyJsonCache<T>(
  dir: string,
  namespace: string,
  key: string,
  now: number,
  maxAgeMs?: number,
): T | null {
  const filename = hashTrade2CacheKey(namespace, key);
  const nsPath = join(resolveTrade2NamespaceDir(dir, namespace), filename);
  const filePath = existsSync(nsPath) ? nsPath : join(dir, filename);
  try {
    if (!existsSync(filePath)) return null;
    if (statSync(filePath).size > MAX_DISK_CACHE_ENTRY_BYTES) {
      safeUnlink(filePath);
      return null;
    }
    const raw = readFileSync(filePath, "utf8");
    const parsed = JSON.parse(raw) as Partial<DiskCacheEnvelope<T>> | null;
    if (
      !parsed ||
      typeof parsed !== "object" ||
      parsed.v !== 1 ||
      typeof parsed.expiresAt !== "number" ||
      !Number.isFinite(parsed.expiresAt) ||
      !("value" in parsed)
    ) {
      safeUnlink(filePath);
      return null;
    }

    if (parsed.expiresAt <= now) {
      safeUnlink(filePath);
      return null;
    }

    if (maxAgeMs !== undefined && Number.isFinite(maxAgeMs)) {
      const createdAt = typeof parsed.createdAt === "number" && Number.isFinite(parsed.createdAt) ? parsed.createdAt : null;
      if (maxAgeMs <= 0 || createdAt === null || createdAt + maxAgeMs <= now) {
        return null;
      }
    }

    return parsed.value as T;
  } catch {
    return null;
  }
}

/**
 * Reads a cached entry from `<cacheDir>/trade2-cache.sqlite` (with fallback lookup
 * in legacy namespaced/flat `.json` files for seamless migration).
 * Returns `null` on miss, expiry, corruption, disabled cache, or any disk error.
 */
export function readTrade2DiskCache<T>(
  namespace: string,
  key: string,
  opts: Trade2DiskCacheOptions = {},
): T | null {
  if (opts.noCache) return null;
  const dir = resolveTrade2CacheDir(opts.cacheDir);
  if (!dir) return null;

  const now = (opts.nowImpl ?? Date.now)();
  const maxAgeMs = opts.maxAgeMs;

  const entry = openTrade2CacheDb(dir, false);
  if (entry) {
    let failed = false;
    try {
      const row = entry.stmtGet.get(namespace, key) as TradeCacheRow | undefined;
      if (row) {
        if (
          typeof row.expires_at !== "number" ||
          !Number.isFinite(row.expires_at) ||
          typeof row.saved_at !== "number" ||
          !Number.isFinite(row.saved_at) ||
          typeof row.value_json !== "string"
        ) {
          entry.stmtDeleteOne.run(namespace, key);
          return null;
        }
        if (row.expires_at <= now) {
          entry.stmtDeleteOne.run(namespace, key);
          return null;
        }
        if (maxAgeMs !== undefined && Number.isFinite(maxAgeMs)) {
          if (maxAgeMs <= 0 || row.saved_at + maxAgeMs <= now) {
            return null;
          }
        }
        if (Buffer.byteLength(row.value_json, "utf8") > MAX_DISK_CACHE_ENTRY_BYTES) {
          entry.stmtDeleteOne.run(namespace, key);
          return null;
        }
        try {
          return JSON.parse(row.value_json) as T;
        } catch {
          entry.stmtDeleteOne.run(namespace, key);
          return null;
        }
      }
    } catch {
      failed = true;
    } finally {
      maybeReleaseHandle(entry, failed);
    }
  }

  return readLegacyJsonCache<T>(dir, namespace, key, now, maxAgeMs);
}

function pruneLegacyJsonFiles(dir: string, maxEntries: number, nowMs: number): number {
  const limit = Math.max(1, Math.trunc(Number.isFinite(maxEntries) ? maxEntries : DEFAULT_MAX_DISK_CACHE_ENTRIES));
  let removed = 0;
  const allNames = readdirSync(dir);
  for (const name of allNames) {
    if (!name.includes(".tmp.")) continue;
    const fullPath = join(dir, name);
    try {
      if (nowMs - statSync(fullPath).mtimeMs > STALE_TMP_MS) {
        safeUnlink(fullPath);
        removed++;
      }
    } catch {
      // ignore race
    }
  }
  const names = allNames.filter((name) => name.endsWith(".json") && name !== RATE_LIMIT_STATE_FILENAME);
  if (names.length <= limit) return removed;

  const entries: Array<{ path: string; createdAt: number; expired: boolean }> = [];
  for (const name of names) {
    const fullPath = join(dir, name);
    let createdAt = 0;
    let expired = false;
    try {
      const parsed = JSON.parse(readFileSync(fullPath, "utf8")) as Partial<DiskCacheEnvelope<unknown>> | null;
      if (parsed && typeof parsed.createdAt === "number" && Number.isFinite(parsed.createdAt)) {
        createdAt = parsed.createdAt;
      } else {
        createdAt = statSync(fullPath).mtimeMs;
      }
      if (parsed && typeof parsed.expiresAt === "number" && parsed.expiresAt <= nowMs) {
        expired = true;
      }
    } catch {
      try {
        createdAt = statSync(fullPath).mtimeMs;
      } catch {
        createdAt = 0;
      }
      expired = true;
    }
    entries.push({ path: fullPath, createdAt, expired });
  }

  const active: Array<{ path: string; createdAt: number }> = [];
  for (const item of entries) {
    if (item.expired) {
      safeUnlink(item.path);
      removed++;
    } else {
      active.push({ path: item.path, createdAt: item.createdAt });
    }
  }

  if (active.length > limit) {
    active.sort((a, b) => a.createdAt - b.createdAt || a.path.localeCompare(b.path));
    const excess = active.length - limit;
    for (let i = 0; i < excess; i++) {
      safeUnlink(active[i]!.path);
      removed++;
    }
  }
  return removed;
}

/**
 * Prunes expired entries first, then oldest entries by `saved_at` in `trade2-cache.sqlite`
 * (and sweeps stale `.tmp.` / excess legacy `.json` files in `dir`). Never throws.
 */
export function pruneTrade2DiskCache(
  dir: string,
  maxEntries = DEFAULT_MAX_DISK_CACHE_ENTRIES,
  nowMs = Date.now(),
): number {
  const limit = Math.max(1, Math.trunc(Number.isFinite(maxEntries) ? maxEntries : DEFAULT_MAX_DISK_CACHE_ENTRIES));
  let removed = 0;
  try {
    if (existsSync(dir)) {
      removed += pruneLegacyJsonFiles(dir, limit, nowMs);
    }

    const directDbPath = join(dir, TRADE2_CACHE_DB_FILENAME);
    if (existsSync(directDbPath)) {
      const entry = openTrade2CacheDb(dir, false);
      if (entry) {
        let failed = false;
        try {
          const expRes = entry.stmtDeleteExpiredAll.run(nowMs);
          removed += Number(expRes.changes ?? 0);
          const nsRows = entry.stmtListNamespaces.all() as Array<{ namespace: string }>;
          for (const nsRow of nsRows) {
            const ns = nsRow.namespace;
            const nsLimit = maxEntries !== DEFAULT_MAX_DISK_CACHE_ENTRIES ? limit : defaultMaxEntriesForNamespace(ns);
            const countRow = entry.stmtCountNs.get(ns) as { cnt?: number } | undefined;
            const total = Number(countRow?.cnt ?? 0);
            if (total > nsLimit) {
              const delRes = entry.stmtPruneOldestNs.run(ns, total - nsLimit);
              removed += Number(delRes.changes ?? 0);
            }
          }
        } catch {
          failed = true;
        } finally {
          maybeReleaseHandle(entry, failed);
        }
      }
      return removed;
    }

    const parentDir = dirname(dir);
    const parentDbPath = join(parentDir, TRADE2_CACHE_DB_FILENAME);
    const maybeNs = basename(dir);
    if (existsSync(parentDbPath) && KNOWN_NAMESPACE_DIRS.includes(maybeNs as Trade2DiskCacheDirNamespace)) {
      const entry = openTrade2CacheDb(parentDir, false);
      if (entry) {
        let failed = false;
        try {
          removed += pruneNamespaceInDb(entry, maybeNs, limit, nowMs);
        } catch {
          failed = true;
        } finally {
          maybeReleaseHandle(entry, failed);
        }
      }
    }
  } catch {
    // Degrade silently on disk errors.
  }
  return removed;
}

/**
 * Writes a cache entry into `<cacheDir>/trade2-cache.sqlite` (WAL mode) and applies
 * amortized per-namespace pruning.
 * Never throws on disk errors (returns `false` so callers degrade silently to in-memory cache).
 */
export function writeTrade2DiskCache<T>(
  namespace: string,
  key: string,
  value: T,
  ttlMs: number,
  opts: Trade2DiskCacheOptions = {},
): boolean {
  if (opts.noCache) return false;
  if (!Number.isFinite(ttlMs) || ttlMs <= 0) return false;
  const rootDir = resolveTrade2CacheDir(opts.cacheDir);
  if (!rootDir) return false;

  let serialized: string | undefined;
  try {
    serialized = JSON.stringify(value);
  } catch {
    return false;
  }
  if (serialized === undefined) return false;
  if (Buffer.byteLength(serialized, "utf8") > MAX_DISK_CACHE_ENTRY_BYTES) {
    return false;
  }

  const now = (opts.nowImpl ?? Date.now)();
  const entry = openTrade2CacheDb(rootDir, true);
  if (!entry) return false;

  let failed = false;
  try {
    entry.stmtPut.run(namespace, key, now, now + ttlMs, serialized);

    const maxEntries = opts.maxEntries ?? defaultMaxEntriesForNamespace(namespace);
    const counterKey = `${entry.rootKey}\0${namespace}`;
    const writes = (writesSincePruneByKey.get(counterKey) ?? 0) + 1;
    // Small explicit caps prune immediately for predictable tests; large caches amortize pruning.
    const pruneInterval = maxEntries <= 50 ? 1 : PRUNE_EVERY_N_WRITES;
    if (writes >= pruneInterval) {
      writesSincePruneByKey.set(counterKey, 0);
      pruneNamespaceInDb(entry, namespace, maxEntries, now);
    } else {
      writesSincePruneByKey.set(counterKey, writes);
    }
    return true;
  } catch {
    failed = true;
    return false;
  } finally {
    maybeReleaseHandle(entry, failed);
  }
}

/**
 * Removes all entries from `<cacheDir>/trade2-cache.sqlite` and any legacy `.json` / `.tmp.`
 * cache files across subdirectories (preserving `rate-limit-state.json`). Never throws.
 */
export function clearTrade2DiskCache(opts: Pick<Trade2DiskCacheOptions, "cacheDir"> = {}): void {
  const rootDir = resolveTrade2CacheDir(opts.cacheDir);
  if (!rootDir) return;

  const entry = openTrade2CacheDb(rootDir, false);
  if (entry) {
    let failed = false;
    try {
      entry.stmtClearAll.run();
      dropPruneCountersForRoot(entry.rootKey);
    } catch {
      failed = true;
    } finally {
      maybeReleaseHandle(entry, failed);
    }
  }

  try {
    if (!existsSync(rootDir)) return;
    for (const dirent of readdirSync(rootDir, { withFileTypes: true })) {
      const fullPath = join(rootDir, dirent.name);
      if (dirent.isDirectory()) {
        for (const child of readdirSync(fullPath)) {
          if (child.endsWith(".json") || child.includes(".tmp.")) {
            safeUnlink(join(fullPath, child));
          }
        }
      } else if (dirent.name.endsWith(".json") && dirent.name !== RATE_LIMIT_STATE_FILENAME) {
        safeUnlink(fullPath);
      }
    }
    dropPruneCountersForRoot(resolve(rootDir));
  } catch {
    // Degrade silently.
  }
}

/** Result of reading `rate-limit-state.json`, distinguishing `ENOENT` from transient/parse errors. */
export interface RateLimitStateReadResult<T> {
  state: T | null;
  missing: boolean;
  error: Error | null;
}

const MAX_RATE_LIMIT_HARD_FILE_BYTES = MAX_RATE_LIMIT_FILE_BYTES * 16;
const RENAME_MAX_RETRIES = 4;

function isTransientWindowsRenameError(err: unknown): boolean {
  const code = (err as NodeJS.ErrnoException | null)?.code;
  return code === "EPERM" || code === "EACCES" || code === "EBUSY";
}

function sleepSyncMs(ms: number): void {
  if (ms <= 0) return;
  try {
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, Math.trunc(ms));
  } catch {
    // Atomics.wait unavailable; fall through immediately.
  }
}

function compactRateLimitPayloadForWrite(data: unknown): string | null {
  let serialized = JSON.stringify(data);
  if (Buffer.byteLength(serialized, "utf8") <= MAX_RATE_LIMIT_FILE_BYTES) {
    return serialized;
  }
  if (!data || typeof data !== "object") {
    return null;
  }
  const obj = data as Record<string, unknown>;
  const policies = obj.policies;
  if (!policies || typeof policies !== "object") {
    return null;
  }
  // Progressively trim hitRecords while preserving blockedUntilMs, tiers, circuits, and ipPenaltyUntilMs.
  for (const keepCount of [100, 50, 20, 0]) {
    const compactedPolicies: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(policies as Record<string, unknown>)) {
      if (!v || typeof v !== "object") continue;
      const pv = v as Record<string, unknown>;
      const hits = Array.isArray(pv.hitRecords) ? pv.hitRecords.slice(-keepCount) : [];
      compactedPolicies[k] = { ...pv, hitRecords: hits };
    }
    serialized = JSON.stringify({ ...obj, policies: compactedPolicies });
    if (Buffer.byteLength(serialized, "utf8") <= MAX_RATE_LIMIT_FILE_BYTES) {
      return serialized;
    }
  }
  return null;
}

/**
 * Reads cross-process Trade2 rate-limit state JSON with explicit `ENOENT` vs read/parse error status.
 * Does NOT unlink oversized files (up to a hard memory cap) so callers can prune stale hitRecords
 * without wiping active cooldowns or circuit breakers.
 */
export function readTrade2RateLimitStateFileDetailed<T>(filePath: string): RateLimitStateReadResult<T> {
  try {
    let size: number;
    try {
      size = statSync(filePath).size;
    } catch (err) {
      const code = (err as NodeJS.ErrnoException | null)?.code;
      if (code === "ENOENT") {
        return { state: null, missing: true, error: null };
      }
      return { state: null, missing: false, error: err instanceof Error ? err : new Error(String(err)) };
    }
    if (size > MAX_RATE_LIMIT_HARD_FILE_BYTES) {
      return {
        state: null,
        missing: false,
        error: new Error(`Rate-limit state file exceeded hard size cap (${size} bytes)`),
      };
    }
    const raw = readFileSync(filePath, "utf8");
    const parsed = JSON.parse(raw) as T | null;
    if (!parsed || typeof parsed !== "object") {
      return { state: null, missing: false, error: new Error("Invalid rate-limit state JSON object") };
    }
    return { state: parsed, missing: false, error: null };
  } catch (err) {
    const code = (err as NodeJS.ErrnoException | null)?.code;
    if (code === "ENOENT") {
      return { state: null, missing: true, error: null };
    }
    return { state: null, missing: false, error: err instanceof Error ? err : new Error(String(err)) };
  }
}

/** Reads cross-process Trade2 rate-limit state JSON. Fail-open: returns `null` on any error. */
export function readTrade2RateLimitStateFile<T>(filePath: string): T | null {
  return readTrade2RateLimitStateFileDetailed<T>(filePath).state;
}

/**
 * Atomically writes cross-process Trade2 rate-limit state JSON (`.tmp` + Windows-safe retried `renameSync`).
 * Compacts stale `hitRecords` if serialized output exceeds `MAX_RATE_LIMIT_FILE_BYTES` so cooldowns survive.
 * Fail-open on error (returns `false`).
 */
export function writeTrade2RateLimitStateFile<T>(filePath: string, data: T): boolean {
  const tmpPath = `${filePath}.tmp.${process.pid}.${Date.now()}.${Math.random().toString(36).slice(2, 8)}`;
  try {
    mkdirSync(dirname(filePath), { recursive: true });
    const serialized = compactRateLimitPayloadForWrite(data);
    if (serialized === null) {
      return false;
    }
    writeFileSync(tmpPath, serialized, "utf8");
    for (let attempt = 0; attempt <= RENAME_MAX_RETRIES; attempt++) {
      try {
        renameSync(tmpPath, filePath);
        return true;
      } catch (err) {
        if (attempt < RENAME_MAX_RETRIES && isTransientWindowsRenameError(err)) {
          const jitterMs = 10 + Math.floor(Math.random() * 31);
          sleepSyncMs(jitterMs);
          continue;
        }
        throw err;
      }
    }
    return false;
  } catch {
    safeUnlink(tmpPath);
    return false;
  }
}

/** Removes the cross-process Trade2 rate-limit state file (and its lockfile) if present. Never throws. */
export function clearTrade2RateLimitStateFile(filePath: string): void {
  safeUnlink(filePath);
  safeUnlink(resolveTrade2RateLimitLockPath(filePath));
}

interface HeldAdvisoryLock {
  fd: number;
  token: string;
}

function writeLockMetadata(fd: number, nowMs: number, token: string): void {
  try {
    writeFileSync(fd, JSON.stringify({ pid: process.pid, ts: nowMs, token }), "utf8");
  } catch {
    // ignore metadata write failure; lockfile itself is still held
  }
}

function tryAcquireLockSync(lockPath: string, staleMs: number, nowMs: number): HeldAdvisoryLock | null {
  const token = `${process.pid}:${nowMs}:${randomBytes(6).toString("hex")}`;
  try {
    mkdirSync(dirname(lockPath), { recursive: true });
    const fd = openSync(lockPath, "wx");
    writeLockMetadata(fd, nowMs, token);
    return { fd, token };
  } catch (err) {
    const code = (err as NodeJS.ErrnoException | null)?.code;
    if (code !== "EEXIST") return null;
    try {
      const st = statSync(lockPath);
      if (nowMs - st.mtimeMs >= staleMs) {
        // Re-read and verify the lockfile did not change underneath us before unlinking,
        // preventing Process C from deleting Process B's newly acquired lock.
        let beforeRaw = "";
        try {
          beforeRaw = readFileSync(lockPath, "utf8");
        } catch {
          return null;
        }
        const stConfirm = statSync(lockPath);
        if (stConfirm.mtimeMs !== st.mtimeMs || stConfirm.size !== st.size) {
          return null;
        }
        let afterRaw = "";
        try {
          afterRaw = readFileSync(lockPath, "utf8");
        } catch {
          return null;
        }
        if (afterRaw !== beforeRaw) {
          return null;
        }
        safeUnlink(lockPath);
        const fd = openSync(lockPath, "wx");
        writeLockMetadata(fd, nowMs, token);
        return { fd, token };
      }
    } catch {
      // Lost race with another process; caller will retry or proceed fail-open.
    }
    return null;
  }
}

function releaseLockSync(lockPath: string, held: HeldAdvisoryLock | null): void {
  if (!held) return;
  try {
    closeSync(held.fd);
  } catch {
    // ignore
  }
  try {
    const raw = readFileSync(lockPath, "utf8");
    const parsed = JSON.parse(raw) as { token?: unknown } | null;
    if (parsed && typeof parsed === "object" && parsed.token === held.token) {
      safeUnlink(lockPath);
    } else if (!parsed || parsed.token === undefined) {
      // Metadata write may have failed; best-effort cleanup only if empty.
      if (raw.trim() === "") safeUnlink(lockPath);
    }
  } catch {
    // Lockfile already gone or taken over by another process; do not unlink blindly.
  }
}

/**
 * Runs a synchronous callback under an `O_EXCL` advisory lockfile with stale takeover
 * (default 5 seconds). Fail-open: if the lock cannot be acquired within a brief bounded spin,
 * runs `fn` directly so disk contention never deadlocks the server.
 */
export function withTrade2AdvisoryLockSync<T>(
  lockPath: string,
  fn: () => T,
  opts: { staleMs?: number; maxWaitMs?: number; nowImpl?: () => number } = {},
): T {
  const staleMs = opts.staleMs ?? DEFAULT_ADVISORY_LOCK_STALE_MS;
  const maxWaitMs = opts.maxWaitMs ?? 400;
  const nowImpl = opts.nowImpl ?? Date.now;
  const deadline = Date.now() + Math.max(0, maxWaitMs);

  let held: HeldAdvisoryLock | null = tryAcquireLockSync(lockPath, staleMs, nowImpl());
  while (held === null && Date.now() < deadline) {
    // Brief synchronous yield using Atomics.wait when available (non-busy-wait)
    try {
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 5);
    } catch {
      break;
    }
    held = tryAcquireLockSync(lockPath, staleMs, nowImpl());
  }

  try {
    return fn();
  } finally {
    releaseLockSync(lockPath, held);
  }
}
