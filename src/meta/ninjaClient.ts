/**
 * Resilient HTTP client for public poe.ninja PoE2 endpoints.
 * - Strictly honors no-Cloudflare-bypass (never calls /api/protected/characters/*, no bypass headers/cookies).
 * - Per-host rate limiter (default 2 req/s).
 * - HTTP 429 Retry-After backoff (numeric seconds or HTTP-date).
 * - In-flight request coalescing for identical URLs.
 * - In-memory TTL response cache (15m for index/overview, 24h for character snapshots).
 */

import {
  DEFAULT_MAX_JSON_RESPONSE_BYTES,
  lruGet,
  lruSet,
  readResponseJsonWithCap,
} from "../net/httpLimits.js";

export const DEFAULT_NINJA_USER_AGENT = "exile-mcp/0.1.0-alpha.28 (+https://github.com/grayslawson/exile-mcp)";
export const NINJA_INDEX_TTL_MS = 15 * 60_000;
export const NINJA_CHARACTER_TTL_MS = 24 * 3_600_000;
export const DEFAULT_NINJA_TIMEOUT_MS = 15_000;
export const DEFAULT_NINJA_RATE_LIMIT_PER_SEC = 2;
export const MAX_NINJA_CACHE_ENTRIES = 200;
const MAX_NINJA_HOST_ENTRIES = 32;
const ALLOWED_NINJA_HOSTS = new Set(["poe.ninja", "www.poe.ninja"]);

export interface BuildIndexStateLeague {
  leagueName?: string;
  leagueUrl?: string;
  version?: string;
  snapshotName?: string;
  total?: number;
  statistics?: Array<{ class?: string; ascendancy?: string; count?: number; percentage?: number; trend?: number }>;
}

export interface BuildIndexStatePayload {
  leagueBuilds?: BuildIndexStateLeague[];
}

export class NinjaHttpError extends Error {
  readonly status: number;
  readonly url: string;
  readonly isCloudflareBlocked: boolean;
  readonly isTimeout: boolean;

  constructor(
    message: string,
    opts: { status: number; url: string; isCloudflareBlocked?: boolean; isTimeout?: boolean },
  ) {
    super(message);
    this.name = "NinjaHttpError";
    this.status = opts.status;
    this.url = opts.url;
    this.isCloudflareBlocked = Boolean(opts.isCloudflareBlocked);
    this.isTimeout = Boolean(opts.isTimeout);
  }
}

export interface NinjaClientOptions {
  fetchImpl?: typeof fetch;
  userAgent?: string;
  /** Max requests per second per host (default 2; set 0 to disable spacing in unit tests). */
  rateLimitPerSec?: number;
  /** Max retries on HTTP 429 (default 2). */
  maxRetries?: number;
  /** Fallback delay in ms when HTTP 429 has no Retry-After header (default 1000ms). */
  defaultRetryAfterMs?: number;
  /** Cap on Retry-After wait in ms (default 30_000ms). */
  maxRetryAfterMs?: number;
  /** Default request timeout in ms (default 15_000ms). */
  timeoutMs?: number;
  /** Injectable clock for tests. */
  now?: () => number;
  /** Injectable sleep for tests. */
  sleep?: (ms: number) => Promise<void>;
}

export interface NinjaRequestOptions {
  /** Cache TTL in ms. Defaults to 15m for index endpoints and 24h for character endpoints. */
  ttlMs?: number;
  /** Skip reading from TTL cache (still updates cache on success). */
  bypassCache?: boolean;
  /** Override request timeout in ms. */
  timeoutMs?: number;
  /** Optional label for clearer error messages (e.g. "poe.ninja build-index-state"). */
  label?: string;
  /** Override User-Agent header. */
  userAgent?: string;
}

interface CacheEntry {
  value: unknown;
  expiresAt: number;
}

const PROTECTED_PATH_RE = /\/api\/protected\/characters\b/i;

export function parseRetryAfterMs(headerVal: string | null, nowMs: number, fallbackMs: number, maxMs: number): number {
  if (!headerVal || !headerVal.trim()) return Math.min(fallbackMs, maxMs);
  const trimmed = headerVal.trim();
  const seconds = Number(trimmed);
  if (Number.isFinite(seconds) && seconds >= 0) {
    return Math.min(Math.round(seconds * 1000), maxMs);
  }
  const dateMs = Date.parse(trimmed);
  if (Number.isFinite(dateMs)) {
    return Math.min(Math.max(0, dateMs - nowMs), maxMs);
  }
  return Math.min(fallbackMs, maxMs);
}

function defaultTtlForUrl(url: string): number {
  if (/\/character\b|character-snapshot|snapshot/i.test(url) && !/build-index-state/i.test(url)) {
    return NINJA_CHARACTER_TTL_MS;
  }
  return NINJA_INDEX_TTL_MS;
}

export class NinjaClient {
  private readonly fetchImpl: typeof fetch;
  private readonly userAgent: string;
  private readonly minIntervalMs: number;
  private readonly maxRetries: number;
  private readonly defaultRetryAfterMs: number;
  private readonly maxRetryAfterMs: number;
  private readonly timeoutMs: number;
  private readonly now: () => number;
  private readonly sleep: (ms: number) => Promise<void>;

  private readonly cache = new Map<string, CacheEntry>();
  private readonly inFlight = new Map<string, Promise<unknown>>();
  private readonly hostNextAllowedAt = new Map<string, number>();
  private readonly hostQueue = new Map<string, Promise<void>>();

  constructor(opts: NinjaClientOptions = {}) {
    this.fetchImpl = opts.fetchImpl ?? fetch;
    this.userAgent = opts.userAgent?.trim() || DEFAULT_NINJA_USER_AGENT;
    const rps = opts.rateLimitPerSec ?? DEFAULT_NINJA_RATE_LIMIT_PER_SEC;
    this.minIntervalMs = rps > 0 ? Math.ceil(1000 / rps) : 0;
    this.maxRetries = Math.max(0, opts.maxRetries ?? 2);
    this.defaultRetryAfterMs = Math.max(0, opts.defaultRetryAfterMs ?? 1000);
    this.maxRetryAfterMs = Math.max(100, opts.maxRetryAfterMs ?? 30_000);
    this.timeoutMs = opts.timeoutMs ?? DEFAULT_NINJA_TIMEOUT_MS;
    this.now = opts.now ?? (() => Date.now());
    this.sleep = opts.sleep ?? ((ms) => new Promise((resolve) => setTimeout(resolve, ms)));
  }

  clearCache(): void {
    this.cache.clear();
  }

  private async acquireHostSlot(url: string): Promise<void> {
    if (this.minIntervalMs <= 0) return;
    let host = "poe.ninja";
    try {
      host = new URL(url).host.toLowerCase();
    } catch {
      // keep default host key
    }

    const prev = this.hostQueue.get(host) ?? Promise.resolve();
    let release!: () => void;
    const next = new Promise<void>((r) => {
      release = r;
    });
    lruSet(this.hostQueue, host, next, MAX_NINJA_HOST_ENTRIES);

    await prev;
    try {
      const nowMs = this.now();
      const allowedAt = this.hostNextAllowedAt.get(host) ?? 0;
      const waitMs = Math.max(0, allowedAt - nowMs);
      if (waitMs > 0) {
        await this.sleep(waitMs);
      }
      lruSet(this.hostNextAllowedAt, host, this.now() + this.minIntervalMs, MAX_NINJA_HOST_ENTRIES);
    } finally {
      release();
    }
  }

  async getJson<T>(url: string, opts: NinjaRequestOptions = {}): Promise<T> {
    let parsedUrl: URL;
    try {
      parsedUrl = new URL(url);
    } catch {
      throw new NinjaHttpError(`Invalid poe.ninja URL (${url}).`, { status: 400, url });
    }
    if (parsedUrl.protocol !== "https:" || !ALLOWED_NINJA_HOSTS.has(parsedUrl.hostname.toLowerCase())) {
      throw new NinjaHttpError(
        `Refusing non-poe.ninja URL (${url}); only https://poe.ninja is allowed.`,
        { status: 403, url },
      );
    }
    if (PROTECTED_PATH_RE.test(url)) {
      throw new NinjaHttpError(
        `Refusing to call Cloudflare-protected internal poe.ninja endpoint (${url}).`,
        { status: 403, url, isCloudflareBlocked: true },
      );
    }

    const ttlMs = opts.ttlMs ?? defaultTtlForUrl(url);
    const nowMs = this.now();

    if (!opts.bypassCache && ttlMs > 0) {
      const cached = lruGet(this.cache, url);
      if (cached && cached.expiresAt > nowMs) {
        return cached.value as T;
      }
      if (cached) this.cache.delete(url);
    }

    // Coalesce concurrent in-flight requests to the same URL
    const existing = this.inFlight.get(url);
    if (existing) {
      return (await existing) as T;
    }

    const run = this.executeWithRetry<T>(url, opts, ttlMs);
    this.inFlight.set(url, run);
    try {
      return await run;
    } finally {
      this.inFlight.delete(url);
    }
  }

  private async executeWithRetry<T>(url: string, opts: NinjaRequestOptions, ttlMs: number): Promise<T> {
    const label = opts.label ?? "poe.ninja";
    const timeoutMs = opts.timeoutMs ?? this.timeoutMs;
    const headers = {
      accept: "application/json",
      "user-agent": opts.userAgent?.trim() || this.userAgent,
    };

    for (let attempt = 0; attempt <= this.maxRetries; attempt++) {
      await this.acquireHostSlot(url);

      let res: Response;
      try {
        res = await this.fetchImpl(url, {
          headers,
          signal: AbortSignal.timeout(timeoutMs),
        });
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        const isTimeout =
          (err instanceof Error && (err.name === "TimeoutError" || err.name === "AbortError")) ||
          /timed?\s*out|abort/i.test(msg);
        throw new NinjaHttpError(`${label} request failed (${msg})`, {
          status: 0,
          url,
          isTimeout,
        });
      }

      if (res.status === 429 && attempt < this.maxRetries) {
        const waitMs = parseRetryAfterMs(
          res.headers.get("retry-after"),
          this.now(),
          this.defaultRetryAfterMs,
          this.maxRetryAfterMs,
        );
        if (waitMs > 0) await this.sleep(waitMs);
        continue;
      }

      if (res.status === 403) {
        throw new NinjaHttpError(`${label} HTTP 403 (Cloudflare / access denied; no bypass attempted)`, {
          status: 403,
          url,
          isCloudflareBlocked: true,
        });
      }

      if (!res.ok) {
        throw new NinjaHttpError(`${label} HTTP ${res.status}`, {
          status: res.status,
          url,
        });
      }

      const data = await readResponseJsonWithCap<T>(res, DEFAULT_MAX_JSON_RESPONSE_BYTES, label);
      if (ttlMs > 0) {
        lruSet(this.cache, url, { value: data, expiresAt: this.now() + ttlMs }, MAX_NINJA_CACHE_ENTRIES);
      }
      return data;
    }

    throw new NinjaHttpError(`${label} HTTP 429`, { status: 429, url });
  }

  async fetchBuildIndexState(opts: NinjaRequestOptions = {}): Promise<BuildIndexStatePayload> {
    return this.getJson<BuildIndexStatePayload>("https://poe.ninja/poe2/api/data/build-index-state", {
      ttlMs: NINJA_INDEX_TTL_MS,
      label: "poe.ninja build-index-state",
      ...opts,
    });
  }

  async fetchCharacterOverview(
    leagueSlug: string,
    opts: NinjaRequestOptions = {},
  ): Promise<{
    characters?: Array<{
      name?: string;
      class?: string;
      ascendancy?: string;
      level?: number;
      mainSkill?: string;
      skills?: string[];
    }>;
  }> {
    const url = `https://poe.ninja/poe2/api/data/getcharacteroverview?league=${encodeURIComponent(leagueSlug)}`;
    return this.getJson(url, {
      ttlMs: NINJA_INDEX_TTL_MS,
      timeoutMs: opts.timeoutMs ?? 8_000,
      label: "poe.ninja getcharacteroverview",
      ...opts,
    });
  }
}

export function createNinjaClient(opts: NinjaClientOptions = {}): NinjaClient {
  return new NinjaClient(opts);
}

export const defaultNinjaClient = createNinjaClient();
