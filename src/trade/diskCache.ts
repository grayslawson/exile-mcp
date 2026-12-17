import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, statSync, unlinkSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { dirname, join } from "node:path";

/** Default persistent disk cache TTL for Trade2 live searches (5 minutes). */
export const TRADE2_SEARCH_DISK_TTL_MS = 5 * 60_000;
/** Default persistent disk cache TTL for individual Trade2 /fetch item payloads (10 minutes). */
export const TRADE2_FETCH_DISK_TTL_MS = 10 * 60_000;
/** Default persistent disk cache TTL for Trade2 Currency Exchange rates (15 minutes). */
export const TRADE2_EXCHANGE_DISK_TTL_MS = 15 * 60_000;
/** Default maximum number of cached JSON files retained on disk before oldest entries are pruned. */
export const DEFAULT_MAX_DISK_CACHE_ENTRIES = 500;
/** Maximum serialized byte size of a single disk cache entry (2 MiB). */
export const MAX_DISK_CACHE_ENTRY_BYTES = 2 * 1024 * 1024;
/** Filename for cross-process shared Trade2 rate-limit state inside the cache dir. */
export const RATE_LIMIT_STATE_FILENAME = "rate-limit-state.json";
const MAX_RATE_LIMIT_FILE_BYTES = 256 * 1024;
/** Age after which orphaned `.tmp.` files from crashed writes are swept (10 minutes). */
const STALE_TMP_MS = 10 * 60_000;

export interface Trade2DiskCacheOptions {
  /** Override cache directory. Also enables disk cache during VITEST runs for explicit testing. */
  cacheDir?: string;
  /** Maximum number of `.json` entries kept in the cache directory (default 500). */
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
 * Reads a cached entry from disk. Returns `null` on miss, expiry, corruption, disabled cache, or any disk error.
 * Expired entries are removed opportunistically.
 */
export function readTrade2DiskCache<T>(
  namespace: string,
  key: string,
  opts: Trade2DiskCacheOptions = {},
): T | null {
  if (opts.noCache) return null;
  const dir = resolveTrade2CacheDir(opts.cacheDir);
  if (!dir) return null;

  const filePath = join(dir, hashTrade2CacheKey(namespace, key));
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
 * Atomically writes a JSON cache entry (`.tmp` + `renameSync`) and enforces bounded entry count.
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
  const dir = resolveTrade2CacheDir(opts.cacheDir);
  if (!dir) return false;

  const now = (opts.nowImpl ?? Date.now)();
  const filePath = join(dir, hashTrade2CacheKey(namespace, key));
  const tmpPath = `${filePath}.tmp.${process.pid}.${now}.${Math.random().toString(36).slice(2, 8)}`;

  try {
    mkdirSync(dir, { recursive: true });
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
    pruneTrade2DiskCache(dir, opts.maxEntries ?? DEFAULT_MAX_DISK_CACHE_ENTRIES, now);
    return true;
  } catch {
    safeUnlink(tmpPath);
    return false;
  }
}

/** Removes all `.json` cache entries in the resolved Trade2 disk cache directory. Never throws. */
export function clearTrade2DiskCache(opts: Pick<Trade2DiskCacheOptions, "cacheDir"> = {}): void {
  const dir = resolveTrade2CacheDir(opts.cacheDir);
  if (!dir) return;
  try {
    if (!existsSync(dir)) return;
    for (const name of readdirSync(dir)) {
      if (name.endsWith(".json") && name !== RATE_LIMIT_STATE_FILENAME) {
        safeUnlink(join(dir, name));
      }
    }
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

/** Removes the cross-process Trade2 rate-limit state file if present. Never throws. */
export function clearTrade2RateLimitStateFile(filePath: string): void {
  safeUnlink(filePath);
}
