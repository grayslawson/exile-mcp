import { createHash } from "node:crypto";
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
import { dirname, join } from "node:path";

/** Default persistent disk cache TTL for Trade2 live searches (5 minutes). */
export const TRADE2_SEARCH_DISK_TTL_MS = 5 * 60_000;
/** Default persistent disk cache TTL for individual Trade2 /fetch item payloads (10 minutes). */
export const TRADE2_FETCH_DISK_TTL_MS = 10 * 60_000;
/** Default persistent disk cache TTL for Trade2 Currency Exchange rates (15 minutes). */
export const TRADE2_EXCHANGE_DISK_TTL_MS = 15 * 60_000;
/** Default maximum number of cached JSON files retained per namespace when no explicit override is provided. */
export const DEFAULT_MAX_DISK_CACHE_ENTRIES = 500;
/** Maximum serialized byte size of a single disk cache entry (2 MiB). */
export const MAX_DISK_CACHE_ENTRY_BYTES = 2 * 1024 * 1024;
/** Filename for cross-process shared Trade2 rate-limit state inside the cache dir. */
export const RATE_LIMIT_STATE_FILENAME = "rate-limit-state.json";
/** Filename for cross-process advisory lock protecting `rate-limit-state.json`. */
export const RATE_LIMIT_LOCK_FILENAME = "rate-limit-state.lock";
/** Default age after which an advisory lockfile is considered stale and taken over (5 seconds). */
export const DEFAULT_ADVISORY_LOCK_STALE_MS = 5_000;
const MAX_RATE_LIMIT_FILE_BYTES = 256 * 1024;
/** Age after which orphaned `.tmp.` files from crashed writes are swept (10 minutes). */
const STALE_TMP_MS = 10 * 60_000;
/** Amortized pruning interval for large directories. */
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
  /** Maximum number of `.json` entries kept in this namespace subdirectory. */
  maxEntries?: number;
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

/** Tracks write counts per namespace directory for amortized pruning. */
const writesSincePruneByDir = new Map<string, number>();

function isVitestEnv(): boolean {
  const v = process.env.VITEST;
  return Boolean(v && v !== "0" && v !== "false");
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

/** Hashes `(namespace, key)` into a filesystem-safe `.json` filename. */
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

/**
 * Reads a cached entry from its namespaced subdirectory on disk (with fallback lookup
 * in the root directory for seamless migration from legacy flat entries).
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

    const now = (opts.nowImpl ?? Date.now)();
    if (parsed.expiresAt <= now) {
      safeUnlink(filePath);
      return null;
    }

    return parsed.value as T;
  } catch {
    return null;
  }
}

/**
 * Prunes expired entries first, then oldest entries by `createdAt` (falling back to `mtimeMs`)
 * whenever the directory holds more than `maxEntries` `.json` files. Never throws.
 */
export function pruneTrade2DiskCache(
  dir: string,
  maxEntries = DEFAULT_MAX_DISK_CACHE_ENTRIES,
  nowMs = Date.now(),
): number {
  const limit = Math.max(1, Math.trunc(Number.isFinite(maxEntries) ? maxEntries : DEFAULT_MAX_DISK_CACHE_ENTRIES));
  let removed = 0;
  try {
    if (!existsSync(dir)) return 0;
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
    for (const entry of entries) {
      if (entry.expired) {
        safeUnlink(entry.path);
        removed++;
      } else {
        active.push({ path: entry.path, createdAt: entry.createdAt });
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
  } catch {
    // Degrade silently on disk errors.
  }
  return removed;
}

/**
 * Atomically writes a JSON cache entry (`.tmp` + `renameSync`) inside its namespaced subdirectory
 * and applies amortized per-namespace pruning.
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

  const nsDir = resolveTrade2NamespaceDir(rootDir, namespace);
  const now = (opts.nowImpl ?? Date.now)();
  const filePath = join(nsDir, hashTrade2CacheKey(namespace, key));
  const tmpPath = `${filePath}.tmp.${process.pid}.${now}.${Math.random().toString(36).slice(2, 8)}`;

  try {
    mkdirSync(nsDir, { recursive: true });
    const envelope: DiskCacheEnvelope<T> = {
      v: 1,
      namespace,
      createdAt: now,
      expiresAt: now + ttlMs,
      value,
    };
    const serialized = JSON.stringify(envelope);
    if (Buffer.byteLength(serialized, "utf8") > MAX_DISK_CACHE_ENTRY_BYTES) {
      return false;
    }
    writeFileSync(tmpPath, serialized, "utf8");
    renameSync(tmpPath, filePath);

    const maxEntries = opts.maxEntries ?? defaultMaxEntriesForNamespace(namespace);
    const writes = (writesSincePruneByDir.get(nsDir) ?? 0) + 1;
    // Small explicit caps prune immediately for predictable tests; large caches amortize readdir+JSON.parse.
    const pruneInterval = maxEntries <= 50 ? 1 : PRUNE_EVERY_N_WRITES;
    if (writes >= pruneInterval) {
      writesSincePruneByDir.set(nsDir, 0);
      pruneTrade2DiskCache(nsDir, maxEntries, now);
    } else {
      writesSincePruneByDir.set(nsDir, writes);
    }
    return true;
  } catch {
    safeUnlink(tmpPath);
    return false;
  }
}

/** Removes all `.json` cache entries across namespaced subdirectories (and legacy flat files). Never throws. */
export function clearTrade2DiskCache(opts: Pick<Trade2DiskCacheOptions, "cacheDir"> = {}): void {
  const rootDir = resolveTrade2CacheDir(opts.cacheDir);
  if (!rootDir) return;
  try {
    if (!existsSync(rootDir)) return;
    for (const entry of readdirSync(rootDir, { withFileTypes: true })) {
      const fullPath = join(rootDir, entry.name);
      if (entry.isDirectory()) {
        for (const child of readdirSync(fullPath)) {
          if (child.endsWith(".json") || child.includes(".tmp.")) {
            safeUnlink(join(fullPath, child));
          }
        }
        writesSincePruneByDir.delete(fullPath);
      } else if (entry.name.endsWith(".json") && entry.name !== RATE_LIMIT_STATE_FILENAME) {
        safeUnlink(fullPath);
      }
    }
    writesSincePruneByDir.delete(rootDir);
  } catch {
    // Degrade silently.
  }
}

/** Reads cross-process Trade2 rate-limit state JSON. Fail-open: returns `null` on any error. */
export function readTrade2RateLimitStateFile<T>(filePath: string): T | null {
  try {
    if (!existsSync(filePath)) return null;
    if (statSync(filePath).size > MAX_RATE_LIMIT_FILE_BYTES) {
      safeUnlink(filePath);
      return null;
    }
    const raw = readFileSync(filePath, "utf8");
    const parsed = JSON.parse(raw) as T | null;
    if (!parsed || typeof parsed !== "object") return null;
    return parsed;
  } catch {
    return null;
  }
}

/** Atomically writes cross-process Trade2 rate-limit state JSON (`.tmp` + `renameSync`). Fail-open on error. */
export function writeTrade2RateLimitStateFile<T>(filePath: string, data: T): boolean {
  const tmpPath = `${filePath}.tmp.${process.pid}.${Date.now()}.${Math.random().toString(36).slice(2, 8)}`;
  try {
    mkdirSync(dirname(filePath), { recursive: true });
    const serialized = JSON.stringify(data);
    if (Buffer.byteLength(serialized, "utf8") > MAX_RATE_LIMIT_FILE_BYTES) {
      return false;
    }
    writeFileSync(tmpPath, serialized, "utf8");
    renameSync(tmpPath, filePath);
    return true;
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

function tryAcquireLockSync(lockPath: string, staleMs: number, nowMs: number): number | null {
  try {
    mkdirSync(dirname(lockPath), { recursive: true });
    const fd = openSync(lockPath, "wx");
    try {
      writeFileSync(fd, JSON.stringify({ pid: process.pid, ts: nowMs }), "utf8");
    } catch {
      // ignore metadata write failure; lockfile itself is still held
    }
    return fd;
  } catch (err) {
    const code = (err as NodeJS.ErrnoException | null)?.code;
    if (code !== "EEXIST") return null;
    try {
      const st = statSync(lockPath);
      if (nowMs - st.mtimeMs >= staleMs) {
        safeUnlink(lockPath);
        const fd = openSync(lockPath, "wx");
        try {
          writeFileSync(fd, JSON.stringify({ pid: process.pid, ts: nowMs }), "utf8");
        } catch {
          // ignore
        }
        return fd;
      }
    } catch {
      // Lost race with another process; caller will retry or proceed fail-open.
    }
    return null;
  }
}

function releaseLockSync(lockPath: string, fd: number | null): void {
  if (fd !== null) {
    try {
      closeSync(fd);
    } catch {
      // ignore
    }
    safeUnlink(lockPath);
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
  const maxWaitMs = opts.maxWaitMs ?? 200;
  const nowImpl = opts.nowImpl ?? Date.now;
  const deadline = Date.now() + Math.max(0, maxWaitMs);

  let fd: number | null = tryAcquireLockSync(lockPath, staleMs, nowImpl());
  while (fd === null && Date.now() < deadline) {
    // Brief synchronous yield using Atomics.wait when available (non-busy-wait)
    try {
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 5);
    } catch {
      break;
    }
    fd = tryAcquireLockSync(lockPath, staleMs, nowImpl());
  }

  try {
    return fn();
  } finally {
    releaseLockSync(lockPath, fd);
  }
}
