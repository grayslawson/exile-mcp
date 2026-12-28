/**
 * Shared provenance helpers ("source" + "age") and a long-TTL last-good cache
 * used by the live meta / economy fetchers.
 *
 * The poe.ninja internal endpoints (build-index-state, getcharacteroverview)
 * are undocumented and behind Cloudflare, and poe2scout's terms are
 * unverified. When a refresh fails (403 Cloudflare block, 5xx, timeout) the
 * fetchers serve the last-good payload with an explicit source + age stamp
 * instead of failing the tool call or hanging.
 */

import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, statSync, unlinkSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

/** Default long-TTL for last-good payloads (7 days). */
export const DEFAULT_LAST_GOOD_TTL_MS = 7 * 24 * 3_600_000;
/** Maximum number of persisted last-good payload files kept per store. */
export const DEFAULT_MAX_LAST_GOOD_ENTRIES = 64;
const LAST_GOOD_FILE_VERSION = 1;

/** Provenance stamp attached to live data results. */
export interface SourceStamp {
  /** Where the returned payload actually came from (e.g. "poe.ninja", "poe.ninja_last_good_cache"). */
  source: string;
  /** ISO timestamp of when the upstream payload was fetched (null if unknown). */
  fetched_at: string | null;
  /** Human-readable age of the payload (e.g. "just now", "14m", "3h 20m", "2d 4h"). */
  age: string | null;
  /** Numeric age of the payload in seconds. */
  age_seconds: number | null;
  /** True when the payload is stale (e.g. served from last-good after a failed refresh). */
  stale: boolean;
  /** True when the result was degraded to a cached/fallback copy. */
  degraded: boolean;
  /** Plain-language note explaining the degradation when `degraded` is true. */
  degraded_note?: string;
}

/** Formats an age in ms as a compact human string ("just now", "12m", "3h 5m", "2d 4h"). */
export function formatDataAge(ageMs: number): string {
  const seconds = Math.max(0, Math.round(ageMs / 1000));
  if (seconds < 45) return "just now";
  const minutes = Math.round(seconds / 60);
  if (minutes < 60) return `${minutes}m`;
  const hours = Math.floor(minutes / 60);
  const remMinutes = minutes % 60;
  if (hours < 48) return remMinutes ? `${hours}h ${remMinutes}m` : `${hours}h`;
  const days = Math.floor(hours / 24);
  const remHours = hours % 24;
  return remHours ? `${days}d ${remHours}h` : `${days}d`;
}

/** Parses an ISO string or epoch-ms number into epoch ms, or null when unusable. */
export function parseFetchedAtMs(value: number | string | null | undefined): number | null {
  if (typeof value === "number") return Number.isFinite(value) ? value : null;
  if (typeof value === "string" && value.trim()) {
    const ms = Date.parse(value);
    return Number.isFinite(ms) ? ms : null;
  }
  return null;
}

export interface SourceStampInput {
  source: string;
  fetchedAt: number | string | null | undefined;
  nowMs?: number;
  stale?: boolean;
  degraded?: boolean;
  degradedNote?: string;
}

/** Builds a `SourceStamp` from a source label and upstream fetch time. */
export function makeSourceStamp(input: SourceStampInput): SourceStamp {
  const nowMs = input.nowMs ?? Date.now();
  const fetchedMs = parseFetchedAtMs(input.fetchedAt);
  const ageMs = fetchedMs === null ? null : Math.max(0, nowMs - fetchedMs);
  const degraded = Boolean(input.degraded || input.stale);
  const degradedNote = input.degradedNote?.trim();
  return {
    source: input.source,
    fetched_at: fetchedMs === null ? null : new Date(fetchedMs).toISOString(),
    age: ageMs === null ? null : formatDataAge(ageMs),
    age_seconds: ageMs === null ? null : Math.round(ageMs / 1000),
    stale: Boolean(input.stale),
    degraded,
    ...(degraded && degradedNote ? { degraded_note: degradedNote } : {}),
  };
}

// ---------------------------------------------------------------------------
// Last-good store (in-memory + optional on-disk persistence)
// ---------------------------------------------------------------------------

export interface LastGoodRecord<T> {
  value: T;
  fetchedAt: number;
}

export interface LastGoodStoreOptions {
  /** Logical namespace ("poe-ninja", "poe2scout"); used for the default cache dir. */
  namespace: string;
  /**
   * Persistence directory for last-good payloads.
   * - `undefined`: `$EXILE_MCP_META_CACHE_DIR/<namespace>` if set, else `~/.cache/exile-mcp/<namespace>-last-good`
   *   (disabled under VITEST unless an explicit directory is passed).
   * - `null`: never persist to disk (memory only).
   */
  dir?: string | null;
  /** How long a last-good record may be served before it is treated as expired. */
  ttlMs: number;
  /** Max persisted files kept in `dir` (default 64). */
  maxEntries?: number;
  /** Injectable clock for tests. */
  now?: () => number;
}

interface LastGoodFile<T> {
  v: number;
  key: string;
  fetchedAt: number;
  value: T;
}

function isVitestEnv(): boolean {
  const v = process.env.VITEST;
  return Boolean(v && v !== "0" && v !== "false");
}

function isDiskDisabledByEnv(): boolean {
  const v = process.env.EXILE_MCP_META_NO_DISK_CACHE?.trim().toLowerCase();
  return v === "1" || v === "true" || v === "yes";
}

function resolveStoreDir(namespace: string, dir: string | null | undefined): string | null {
  if (dir === null) return null;
  if (typeof dir === "string" && dir.trim()) return dir.trim();
  if (isDiskDisabledByEnv()) return null;
  const envDir = process.env.EXILE_MCP_META_CACHE_DIR?.trim();
  if (envDir) return join(envDir, namespace);
  if (isVitestEnv()) return null;
  return join(homedir(), ".cache", "exile-mcp", `${namespace}-last-good`);
}

function hashKey(namespace: string, key: string): string {
  return createHash("sha256").update(`${namespace}\u0000${key}`).digest("hex").slice(0, 32);
}

/**
 * Bounded last-good cache: fast in-memory map plus best-effort JSON files on
 * disk so a last-good payload survives a process restart during an outage.
 */
export class LastGoodStore {
  private readonly namespace: string;
  private readonly dir: string | null;
  private readonly ttlMs: number;
  private readonly maxEntries: number;
  private readonly now: () => number;
  private readonly memory = new Map<string, LastGoodRecord<unknown>>();

  constructor(opts: LastGoodStoreOptions) {
    this.namespace = opts.namespace;
    this.dir = resolveStoreDir(opts.namespace, opts.dir);
    this.ttlMs = Math.max(0, Math.trunc(opts.ttlMs));
    this.maxEntries = Math.max(1, Math.trunc(opts.maxEntries ?? DEFAULT_MAX_LAST_GOOD_ENTRIES));
    this.now = opts.now ?? (() => Date.now());
  }

  /** True when disk persistence is active for this store. */
  get persistsToDisk(): boolean {
    return this.dir !== null;
  }

  /** Clears the in-memory last-good map (disk files are left alone). */
  clearMemory(): void {
    this.memory.clear();
  }

  /** Stores a fresh last-good payload (memory always; disk best-effort). */
  set(key: string, value: unknown, fetchedAt = this.now()): void {
    if (this.ttlMs <= 0) return;
    const record: LastGoodRecord<unknown> = { value, fetchedAt };
    this.memory.delete(key);
    this.memory.set(key, record);
    if (this.memory.size > this.maxEntries) {
      const oldest = this.memory.keys().next().value;
      if (oldest !== undefined) this.memory.delete(oldest);
    }
    if (this.dir) this.writeDisk(key, record);
  }

  /** Returns the last-good record when present and within TTL, else null. */
  get<T>(key: string): LastGoodRecord<T> | null {
    if (this.ttlMs <= 0) return null;
    const nowMs = this.now();
    const withinTtl = (r: LastGoodRecord<unknown>) => nowMs - r.fetchedAt <= this.ttlMs;

    const mem = this.memory.get(key);
    if (mem && withinTtl(mem)) return mem as LastGoodRecord<T>;
    if (mem) this.memory.delete(key);

    if (!this.dir) return null;
    const disk = this.readDisk<T>(key);
    if (!disk) return null;
    if (!withinTtl(disk)) return null;
    this.memory.set(key, disk);
    return disk;
  }

  private filePath(key: string): string {
    return join(this.dir!, `${hashKey(this.namespace, key)}.json`);
  }

  private writeDisk(key: string, record: LastGoodRecord<unknown>): void {
    try {
      mkdirSync(this.dir!, { recursive: true });
      const payload: LastGoodFile<unknown> = {
        v: LAST_GOOD_FILE_VERSION,
        key,
        fetchedAt: record.fetchedAt,
        value: record.value,
      };
      const body = JSON.stringify(payload);
      const target = this.filePath(key);
      const tmp = `${target}.${process.pid}.${Date.now()}.${Math.random().toString(36).slice(2, 8)}.tmp`;
      try {
        writeFileSync(tmp, body, "utf8");
        renameSync(tmp, target);
      } catch (err) {
        try {
          unlinkSync(tmp);
        } catch {
          // best-effort cleanup
        }
        throw err;
      }
      this.pruneDir();
    } catch {
      // Best-effort only: last-good persistence must never break a live fetch.
    }
  }

  private readDisk<T>(key: string): LastGoodRecord<T> | null {
    try {
      const file = this.filePath(key);
      if (!existsSync(file)) return null;
      const parsed = JSON.parse(readFileSync(file, "utf8")) as Partial<LastGoodFile<T>>;
      if (parsed.v !== LAST_GOOD_FILE_VERSION || parsed.key !== key) return null;
      if (typeof parsed.fetchedAt !== "number" || !Number.isFinite(parsed.fetchedAt)) return null;
      return { value: parsed.value as T, fetchedAt: parsed.fetchedAt };
    } catch {
      return null;
    }
  }

  private pruneDir(): void {
    const dir = this.dir;
    if (!dir) return;
    try {
      const files = readdirSync(dir).filter((f) => f.endsWith(".json"));
      if (files.length <= this.maxEntries) return;
      const ages = files
        .map((f) => {
          try {
            return { f, mtime: statSync(join(dir, f)).mtimeMs };
          } catch {
            return { f, mtime: 0 };
          }
        })
        .sort((a, b) => a.mtime - b.mtime);
      for (const entry of ages.slice(0, Math.max(0, ages.length - this.maxEntries))) {
        try {
          unlinkSync(join(dir, entry.f));
        } catch {
          // ignore
        }
      }
    } catch {
      // ignore
    }
  }
}
