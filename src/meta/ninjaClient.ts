/**
 * Resilient HTTP client for public poe.ninja PoE2 endpoints.
 * - Strictly honors no-Cloudflare-bypass (never calls /api/protected/characters/*, no bypass headers/cookies).
 * - Per-host rate limiter (default 2 req/s).
 * - HTTP 429 Retry-After backoff (numeric seconds or HTTP-date).
 * - In-flight request coalescing for identical URLs.
 * - In-memory TTL response cache (15m for index/overview, 24h for character snapshots).
 * - Long-TTL last-good cache (7 days, memory + disk) so a failed refresh (403 Cloudflare
 *   block, 5xx, timeout) can serve the last good internal-API payload with source/age metadata
 *   instead of failing the tool call.
 */

import { resolveUserAgent } from "../net/userAgent.js";
import {
  DEFAULT_MAX_JSON_RESPONSE_BYTES,
  lruGet,
  lruSet,
  readResponseJsonWithCap,
} from "../net/httpLimits.js";
import { LastGoodStore } from "./sourcing.js";

export const NINJA_INDEX_TTL_MS = 15 * 60_000;
export const NINJA_CHARACTER_TTL_MS = 24 * 3_600_000;
export const NINJA_EXCHANGE_TIMEOUT_MS = 4_000;
export const DEFAULT_NINJA_TIMEOUT_MS = 15_000;
export const DEFAULT_NINJA_RATE_LIMIT_PER_SEC = 2;
export const MAX_NINJA_CACHE_ENTRIES = 200;
export const NINJA_LAST_GOOD_NAMESPACE = "poe-ninja";
/** Long-TTL for last-good internal poe.ninja payloads (7 days). */
export const NINJA_LAST_GOOD_TTL_MS = 7 * 24 * 3_600_000;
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

export interface CharacterOverviewPayload {
  characters?: Array<{
    name?: string;
    class?: string;
    ascendancy?: string;
    level?: number;
    mainSkill?: string;
    skills?: string[];
  }>;
}

export interface NinjaExchangeLine {
  id?: string;
  primaryValue?: number;
  volumePrimaryValue?: number;
  maxVolumeCurrency?: string;
  maxVolumeRate?: number;
  [key: string]: unknown;
}

export interface NinjaExchangeOverviewPayload {
  core?: {
    items?: Array<{ id?: string; name?: string; [key: string]: unknown }>;
    rates?: Record<string, number>;
    primary?: string;
    secondary?: string;
  };
  lines?: NinjaExchangeLine[];
  items?: Array<{
    id?: string;
    name?: string;
    image?: string;
    category?: string;
    detailsId?: string;
    [key: string]: unknown;
  }>;
  [key: string]: unknown;
}

export interface NinjaExchangePair {
  id?: string;
  rate?: number;
  volumePrimaryValue?: number;
  currency?: string;
  [key: string]: unknown;
}

export interface NinjaExchangeDetailsPayload {
  item?: { id?: string; name?: string; detailsId?: string; [key: string]: unknown };
  pairs?: NinjaExchangePair[];
  core?: {
    rates?: Record<string, number>;
    primary?: string;
    secondary?: string;
    [key: string]: unknown;
  };
  [key: string]: unknown;
}

export type NinjaPriceBasis = "exalted_pair" | "divine_ratio";

export interface ExaltedPairResolution {
  priceEx: number;
  priceBasis: NinjaPriceBasis;
  unitsPerHour?: number;
}

/**
 * Resolves whether to use a direct Exalted-pair rate (when `unitsPerHour >= 1.0`)
 * or fall back to the Divine-ratio converted price.
 */
export function resolveExaltedPairPrice(input: {
  directExRate?: number | null;
  unitsPerHour?: number | null;
  divineRatioEx?: number | null;
}): ExaltedPairResolution | null {
  const { directExRate, unitsPerHour, divineRatioEx } = input;
  const hasValidVolume = typeof unitsPerHour === "number" && Number.isFinite(unitsPerHour);
  if (
    hasValidVolume &&
    unitsPerHour >= 1.0 &&
    typeof directExRate === "number" &&
    Number.isFinite(directExRate) &&
    directExRate > 0
  ) {
    return { priceEx: directExRate, priceBasis: "exalted_pair", unitsPerHour };
  }
  if (typeof divineRatioEx === "number" && Number.isFinite(divineRatioEx) && divineRatioEx > 0) {
    return {
      priceEx: divineRatioEx,
      priceBasis: "divine_ratio",
      ...(hasValidVolume ? { unitsPerHour } : {}),
    };
  }
  if (typeof directExRate === "number" && Number.isFinite(directExRate) && directExRate > 0) {
    return {
      priceEx: directExRate,
      priceBasis: "divine_ratio",
      ...(hasValidVolume ? { unitsPerHour } : {}),
    };
  }
  return null;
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
  /** Long-TTL last-good cache lifetime in ms (default 7 days; 0 disables last-good degradation). */
  lastGoodTtlMs?: number;
  /**
   * Directory for persisted last-good payloads. `null` = memory only; omit to use
   * `EXILE_MCP_META_CACHE_DIR` or `~/.cache/exile-mcp/poe-ninja-last-good`
   * (disabled under VITEST unless an explicit directory is supplied).
   */
  lastGoodDir?: string | null;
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
  /** Predicate deciding whether a fresh payload may overwrite the last-good copy (default: non-null). */
  isUsable?: (data: unknown) => boolean;
}

/** Provenance metadata for a poe.ninja response (live or last-good cache). */
export interface NinjaResponseMeta {
  endpoint: string;
  /** "poe.ninja" when fetched live (or from the fresh TTL cache), "poe.ninja_last_good_cache" when degraded. */
  source: "poe.ninja" | "poe.ninja_last_good_cache";
  /** Epoch ms when the upstream payload was actually fetched. */
  fetchedAt: number;
  /** Age of the payload in ms at response time. */
  ageMs: number;
  /** True when the payload was served from the last-good cache after a failed refresh. */
  stale: boolean;
  degraded: boolean;
  /** Why the refresh failed (message of the underlying error) when degraded. */
  degradedReason?: string;
  cloudflareBlocked?: boolean;
  timeout?: boolean;
}

export interface NinjaMetaResult<T> {
  data: T;
  meta: NinjaResponseMeta;
}

interface CacheEntry {
  value: unknown;
  expiresAt: number;
  storedAt: number;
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

function isUsableBuildIndexState(data: unknown): boolean {
  const lb = (data as BuildIndexStatePayload | null | undefined)?.leagueBuilds;
  return Array.isArray(lb) && lb.length > 0;
}

function isUsableCharacterOverview(data: unknown): boolean {
  const chars = (data as CharacterOverviewPayload | null | undefined)?.characters;
  return Array.isArray(chars) && chars.length > 0;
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
  private readonly lastGood: LastGoodStore;

  private readonly cache = new Map<string, CacheEntry>();
  private readonly inFlight = new Map<string, Promise<NinjaMetaResult<unknown>>>();
  private readonly hostNextAllowedAt = new Map<string, number>();
  private readonly hostQueue = new Map<string, Promise<void>>();

  constructor(opts: NinjaClientOptions = {}) {
    this.fetchImpl = opts.fetchImpl ?? fetch;
    this.userAgent = resolveUserAgent(opts.userAgent);
    const rps = opts.rateLimitPerSec ?? DEFAULT_NINJA_RATE_LIMIT_PER_SEC;
    this.minIntervalMs = rps > 0 ? Math.ceil(1000 / rps) : 0;
    this.maxRetries = Math.max(0, opts.maxRetries ?? 2);
    this.defaultRetryAfterMs = Math.max(0, opts.defaultRetryAfterMs ?? 1000);
    this.maxRetryAfterMs = Math.max(100, opts.maxRetryAfterMs ?? 30_000);
    this.timeoutMs = opts.timeoutMs ?? DEFAULT_NINJA_TIMEOUT_MS;
    this.now = opts.now ?? (() => Date.now());
    this.sleep = opts.sleep ?? ((ms) => new Promise((resolve) => setTimeout(resolve, ms)));
    this.lastGood = new LastGoodStore({
      namespace: NINJA_LAST_GOOD_NAMESPACE,
      dir: opts.lastGoodDir,
      ttlMs: opts.lastGoodTtlMs ?? NINJA_LAST_GOOD_TTL_MS,
      maxEntries: MAX_NINJA_CACHE_ENTRIES,
      now: this.now,
    });
  }

  clearCache(): void {
    this.cache.clear();
  }

  /** Clears the in-memory last-good cache (persisted disk payloads are untouched). */
  clearLastGood(): void {
    this.lastGood.clearMemory();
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

  private liveMeta(url: string, fetchedAt: number): NinjaResponseMeta {
    return {
      endpoint: url,
      source: "poe.ninja",
      fetchedAt,
      ageMs: Math.max(0, this.now() - fetchedAt),
      stale: false,
      degraded: false,
    };
  }

  /**
   * Like `getJson` but returns provenance metadata and, when a refresh fails and a
   * last-good copy is still within TTL, serves that copy flagged stale/degraded.
   */
  private async getJsonWithMeta<T>(url: string, opts: NinjaRequestOptions = {}): Promise<NinjaMetaResult<T>> {
    try {
      return await this.getJsonDetailed<T>(url, opts);
    } catch (err) {
      const lastGood = this.lastGood.get<T>(url);
      if (!lastGood) throw err;
      const ageMs = Math.max(0, this.now() - lastGood.fetchedAt);
      const reason = err instanceof Error ? err.message : String(err);
      return {
        data: lastGood.value,
        meta: {
          endpoint: url,
          source: "poe.ninja_last_good_cache",
          fetchedAt: lastGood.fetchedAt,
          ageMs,
          stale: true,
          degraded: true,
          degradedReason: reason,
          cloudflareBlocked: err instanceof NinjaHttpError ? err.isCloudflareBlocked : false,
          timeout: err instanceof NinjaHttpError ? err.isTimeout : false,
        },
      };
    }
  }

  private async getJsonDetailed<T>(url: string, opts: NinjaRequestOptions = {}): Promise<NinjaMetaResult<T>> {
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
        return { data: cached.value as T, meta: this.liveMeta(url, cached.storedAt) };
      }
      if (cached) this.cache.delete(url);
    }

    // Coalesce concurrent in-flight requests to the same URL
    const existing = this.inFlight.get(url);
    if (existing) {
      return (await existing) as NinjaMetaResult<T>;
    }

    const run = (async (): Promise<NinjaMetaResult<unknown>> => {
      const data = await this.executeWithRetry<T>(url, opts, ttlMs);
      const fetchedAt = this.now();
      const usable = opts.isUsable ? opts.isUsable(data) : data !== null && data !== undefined;
      if (usable) this.lastGood.set(url, data, fetchedAt);
      return { data, meta: this.liveMeta(url, fetchedAt) };
    })();
    this.inFlight.set(url, run);
    try {
      return (await run) as NinjaMetaResult<T>;
    } finally {
      this.inFlight.delete(url);
    }
  }

  async getJson<T>(url: string, opts: NinjaRequestOptions = {}): Promise<T> {
    const res = await this.getJsonDetailed<T>(url, opts);
    return res.data;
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
        const storedAt = this.now();
        lruSet(this.cache, url, { value: data, expiresAt: storedAt + ttlMs, storedAt }, MAX_NINJA_CACHE_ENTRIES);
      }
      return data;
    }

    throw new NinjaHttpError(`${label} HTTP 429`, { status: 429, url });
  }

  async fetchBuildIndexStateWithMeta(
    opts: NinjaRequestOptions = {},
  ): Promise<NinjaMetaResult<BuildIndexStatePayload>> {
    return this.getJsonWithMeta<BuildIndexStatePayload>("https://poe.ninja/poe2/api/data/build-index-state", {
      ttlMs: NINJA_INDEX_TTL_MS,
      label: "poe.ninja build-index-state",
      isUsable: isUsableBuildIndexState,
      ...opts,
    });
  }

  async fetchBuildIndexState(opts: NinjaRequestOptions = {}): Promise<BuildIndexStatePayload> {
    return this.getJson<BuildIndexStatePayload>("https://poe.ninja/poe2/api/data/build-index-state", {
      ttlMs: NINJA_INDEX_TTL_MS,
      label: "poe.ninja build-index-state",
      isUsable: isUsableBuildIndexState,
      ...opts,
    });
  }

  async fetchCharacterOverviewWithMeta(
    leagueSlug: string,
    opts: NinjaRequestOptions = {},
  ): Promise<NinjaMetaResult<CharacterOverviewPayload>> {
    const url = `https://poe.ninja/poe2/api/data/getcharacteroverview?league=${encodeURIComponent(leagueSlug)}`;
    return this.getJsonWithMeta<CharacterOverviewPayload>(url, {
      ttlMs: NINJA_INDEX_TTL_MS,
      timeoutMs: 8_000,
      label: "poe.ninja getcharacteroverview",
      isUsable: isUsableCharacterOverview,
      ...opts,
    });
  }

  async fetchCharacterOverview(
    leagueSlug: string,
    opts: NinjaRequestOptions = {},
  ): Promise<CharacterOverviewPayload> {
    const url = `https://poe.ninja/poe2/api/data/getcharacteroverview?league=${encodeURIComponent(leagueSlug)}`;
    return this.getJson<CharacterOverviewPayload>(url, {
      ttlMs: NINJA_INDEX_TTL_MS,
      timeoutMs: 8_000,
      label: "poe.ninja getcharacteroverview",
      isUsable: isUsableCharacterOverview,
      ...opts,
    });
  }

  async fetchEconomyExchangeOverviewWithMeta(
    league: string,
    category: string,
    opts: NinjaRequestOptions = {},
  ): Promise<NinjaMetaResult<NinjaExchangeOverviewPayload>> {
    const url = `https://poe.ninja/poe2/api/economy/exchange/current/overview?league=${encodeURIComponent(league)}&type=${encodeURIComponent(category)}`;
    const timeoutMs = Math.min(opts.timeoutMs ?? NINJA_EXCHANGE_TIMEOUT_MS, NINJA_EXCHANGE_TIMEOUT_MS);
    return this.getJsonWithMeta<NinjaExchangeOverviewPayload>(url, {
      ttlMs: NINJA_INDEX_TTL_MS,
      label: "poe.ninja economy exchange overview",
      isUsable: (d) => Boolean(d && typeof d === "object" && Array.isArray((d as NinjaExchangeOverviewPayload).lines)),
      ...opts,
      timeoutMs,
    });
  }

  async fetchEconomyExchangeOverview(
    league: string,
    category: string,
    opts: NinjaRequestOptions = {},
  ): Promise<NinjaExchangeOverviewPayload> {
    const url = `https://poe.ninja/poe2/api/economy/exchange/current/overview?league=${encodeURIComponent(league)}&type=${encodeURIComponent(category)}`;
    const timeoutMs = Math.min(opts.timeoutMs ?? NINJA_EXCHANGE_TIMEOUT_MS, NINJA_EXCHANGE_TIMEOUT_MS);
    return this.getJson<NinjaExchangeOverviewPayload>(url, {
      ttlMs: NINJA_INDEX_TTL_MS,
      label: "poe.ninja economy exchange overview",
      isUsable: (d) => Boolean(d && typeof d === "object" && Array.isArray((d as NinjaExchangeOverviewPayload).lines)),
      ...opts,
      timeoutMs,
    });
  }

  async fetchEconomyExchangeDetailsWithMeta(
    league: string,
    category: string,
    detailsId: string,
    opts: NinjaRequestOptions = {},
  ): Promise<NinjaMetaResult<NinjaExchangeDetailsPayload>> {
    const url = `https://poe.ninja/poe2/api/economy/exchange/current/details?league=${encodeURIComponent(league)}&type=${encodeURIComponent(category)}&id=${encodeURIComponent(detailsId)}`;
    const timeoutMs = Math.min(opts.timeoutMs ?? NINJA_EXCHANGE_TIMEOUT_MS, NINJA_EXCHANGE_TIMEOUT_MS);
    return this.getJsonWithMeta<NinjaExchangeDetailsPayload>(url, {
      ttlMs: NINJA_INDEX_TTL_MS,
      label: "poe.ninja economy exchange details",
      isUsable: (d) => Boolean(d && typeof d === "object" && Array.isArray((d as NinjaExchangeDetailsPayload).pairs)),
      ...opts,
      timeoutMs,
    });
  }

  async fetchEconomyExchangeDetails(
    league: string,
    category: string,
    detailsId: string,
    opts: NinjaRequestOptions = {},
  ): Promise<NinjaExchangeDetailsPayload> {
    const url = `https://poe.ninja/poe2/api/economy/exchange/current/details?league=${encodeURIComponent(league)}&type=${encodeURIComponent(category)}&id=${encodeURIComponent(detailsId)}`;
    const timeoutMs = Math.min(opts.timeoutMs ?? NINJA_EXCHANGE_TIMEOUT_MS, NINJA_EXCHANGE_TIMEOUT_MS);
    return this.getJson<NinjaExchangeDetailsPayload>(url, {
      ttlMs: NINJA_INDEX_TTL_MS,
      label: "poe.ninja economy exchange details",
      isUsable: (d) => Boolean(d && typeof d === "object" && Array.isArray((d as NinjaExchangeDetailsPayload).pairs)),
      ...opts,
      timeoutMs,
    });
  }
}

export function createNinjaClient(opts: NinjaClientOptions = {}): NinjaClient {
  return new NinjaClient(opts);
}

export const defaultNinjaClient = createNinjaClient();
