import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  clearTrade2DiskCache,
  closeTrade2DiskCache,
  hashTrade2CacheKey,
  pruneTrade2DiskCache,
  readTrade2DiskCache,
  readTrade2DiskCacheWithMeta,
  readTrade2RateLimitStateFileDetailed,
  resolveTrade2CacheDir,
  resolveTrade2NamespaceDir,
  TRADE2_CACHE_DB_FILENAME,
  TRADE2_EXCHANGE_DISK_TTL_MS,
  TRADE2_SEARCH_DISK_TTL_MS,
  withTrade2AdvisoryLockSync,
  writeTrade2DiskCache,
  writeTrade2RateLimitStateFile,
} from "./diskCache.js";
import { startTrade2IpcBroker, stopTrade2IpcBroker } from "./ipcBroker.js";
import {
  canAffordBudget,
  defaultMinSpacingMsForPolicy,
  effectiveTierCeiling,
  estimateWaitMs,
  getPolicyRateStateSnapshot,
  GLOBAL_IP_PENALTY_CAP_MS,
  parseRateLimitHeaders,
  persistPolicyBlockedUntil,
  persistPolicyCircuit,
  recordPolicyHit,
  releaseReservedPolicyHit,
  resetRateLimiterState,
  syncPolicyCircuitsFromDisk,
  syncPolicyStateFromDisk,
  syncPolicyStateToDisk,
  tryReservePolicyHit,
  updateRateState,
} from "./rateLimiter.js";
import { clearExchangeRateCache, fetchExchangeRates, fetchTrade2ExchangeRates } from "./exchange.js";
import { clearTrade2SearchCache, resetTrade2RateLimitState, searchTrade2 } from "./search.js";

let tempDir: string;

beforeEach(() => {
  tempDir = mkdtempSync(join(tmpdir(), "exile-mcp-trade-cache-"));
  clearTrade2SearchCache();
  clearExchangeRateCache();
  resetTrade2RateLimitState();
});

afterEach(async () => {
  await stopTrade2IpcBroker();
  clearTrade2SearchCache();
  clearExchangeRateCache();
  resetTrade2RateLimitState();
  resetRateLimiterState();
  closeTrade2DiskCache(tempDir);
  rmSync(tempDir, { recursive: true, force: true });
});

describe("trade/diskCache", () => {
  it("disables disk caching automatically during VITEST unless cacheDir is explicitly passed", () => {
    expect(resolveTrade2CacheDir()).toBeNull();
    expect(resolveTrade2CacheDir(tempDir)).toBe(tempDir);
    expect(writeTrade2DiskCache("search", "k1", { ok: true }, 60_000)).toBe(false);
    expect(readTrade2DiskCache("search", "k1")).toBeNull();
  });

  it("respects EXILE_MCP_TRADE_CACHE_DIR outside VITEST", () => {
    const prevVitest = process.env.VITEST;
    const prevEnvDir = process.env.EXILE_MCP_TRADE_CACHE_DIR;
    try {
      delete process.env.VITEST;
      process.env.EXILE_MCP_TRADE_CACHE_DIR = tempDir;
      expect(resolveTrade2CacheDir()).toBe(tempDir);
    } finally {
      if (prevVitest !== undefined) process.env.VITEST = prevVitest;
      else delete process.env.VITEST;
      if (prevEnvDir !== undefined) process.env.EXILE_MCP_TRADE_CACHE_DIR = prevEnvDir;
      else delete process.env.EXILE_MCP_TRADE_CACHE_DIR;
    }
  });

  it("writes to trade2-cache.sqlite in WAL mode, enforces TTL expiry on read, and deletes expired rows", () => {
    let now = 1_700_000_000_000;
    const opts = { cacheDir: tempDir, nowImpl: () => now };

    expect(writeTrade2DiskCache("search", "query-a", { total: 42 }, TRADE2_SEARCH_DISK_TTL_MS, opts)).toBe(true);

    const dbPath = join(tempDir, TRADE2_CACHE_DB_FILENAME);
    expect(existsSync(dbPath)).toBe(true);

    // Verify WAL mode and schema index directly
    const db = new DatabaseSync(dbPath, { readOnly: true });
    try {
      const modeRow = db.prepare("PRAGMA journal_mode").get() as { journal_mode: string };
      expect(modeRow.journal_mode.toLowerCase()).toBe("wal");

      const indexes = db.prepare("PRAGMA index_list('trade_cache')").all() as Array<{ name: string }>;
      expect(indexes.some((idx) => idx.name === "idx_trade_cache_ns_saved")).toBe(true);

      const countRow = db.prepare("SELECT COUNT(*) AS cnt FROM trade_cache").get() as { cnt: number };
      expect(countRow.cnt).toBe(1);
    } finally {
      db.close();
    }

    // Hit before TTL
    now += TRADE2_SEARCH_DISK_TTL_MS - 1_000;
    expect(readTrade2DiskCache<{ total: number }>("search", "query-a", opts)).toEqual({ total: 42 });

    // Miss at/after TTL and expired row evicted
    now += 1_000;
    expect(readTrade2DiskCache<{ total: number }>("search", "query-a", opts)).toBeNull();

    const dbAfter = new DatabaseSync(dbPath, { readOnly: true });
    try {
      const countRow = dbAfter.prepare("SELECT COUNT(*) AS cnt FROM trade_cache").get() as { cnt: number };
      expect(countRow.cnt).toBe(0);
    } finally {
      dbAfter.close();
    }
  });

  it("prunes oldest entries when exceeding maxEntries and isolates caps per namespace", () => {
    let now = 1_700_000_000_000;
    writeTrade2DiskCache("data-stats", "stats-v1", { ok: true }, 600_000, {
      cacheDir: tempDir,
      nowImpl: () => now,
    });
    writeTrade2DiskCache("exchange", "league-a", { chaosPerDivine: 25 }, 600_000, {
      cacheDir: tempDir,
      nowImpl: () => now,
    });
    for (let i = 1; i <= 5; i++) {
      now += 1_000;
      writeTrade2DiskCache("search", `k${i}`, { i }, 600_000, {
        cacheDir: tempDir,
        maxEntries: 3,
        nowImpl: () => now,
      });
    }

    const dbPath = join(tempDir, TRADE2_CACHE_DB_FILENAME);
    const db = new DatabaseSync(dbPath, { readOnly: true });
    try {
      const searchCount = db
        .prepare("SELECT COUNT(*) AS cnt FROM trade_cache WHERE namespace = 'search'")
        .get() as { cnt: number };
      expect(searchCount.cnt).toBe(3);
      const otherCount = db
        .prepare("SELECT COUNT(*) AS cnt FROM trade_cache WHERE namespace IN ('data-stats', 'exchange')")
        .get() as { cnt: number };
      expect(otherCount.cnt).toBe(2);
    } finally {
      db.close();
    }

    // Oldest 2 (k1, k2) pruned; newest 3 (k3, k4, k5) kept; other namespaces untouched
    expect(readTrade2DiskCache("search", "k1", { cacheDir: tempDir, nowImpl: () => now })).toBeNull();
    expect(readTrade2DiskCache("search", "k2", { cacheDir: tempDir, nowImpl: () => now })).toBeNull();
    expect(readTrade2DiskCache("search", "k3", { cacheDir: tempDir, nowImpl: () => now })).toEqual({ i: 3 });
    expect(readTrade2DiskCache("search", "k4", { cacheDir: tempDir, nowImpl: () => now })).toEqual({ i: 4 });
    expect(readTrade2DiskCache("search", "k5", { cacheDir: tempDir, nowImpl: () => now })).toEqual({ i: 5 });
    expect(readTrade2DiskCache("data-stats", "stats-v1", { cacheDir: tempDir, nowImpl: () => now })).toEqual({ ok: true });
    expect(readTrade2DiskCache("exchange", "league-a", { cacheDir: tempDir, nowImpl: () => now })).toEqual({
      chaosPerDivine: 25,
    });

    clearTrade2DiskCache({ cacheDir: tempDir });
    const dbAfter = new DatabaseSync(dbPath, { readOnly: true });
    try {
      const total = dbAfter.prepare("SELECT COUNT(*) AS cnt FROM trade_cache").get() as { cnt: number };
      expect(total.cnt).toBe(0);
    } finally {
      dbAfter.close();
    }
  });

  it("evicts expired entries on pruneTrade2DiskCache before active entries and honors maxAgeMs override", () => {
    let now = 1_700_000_000_000;
    const opts = { cacheDir: tempDir, nowImpl: () => now };

    writeTrade2DiskCache("search", "expires-soon", { id: 1 }, 5_000, opts);
    now += 1_000;
    writeTrade2DiskCache("search", "stays-alive", { id: 2 }, 60_000, opts);

    // maxAgeMs rejects an entry younger than its TTL without deleting it
    now += 2_000;
    expect(readTrade2DiskCache("search", "stays-alive", { ...opts, maxAgeMs: 1_000 })).toBeNull();
    expect(readTrade2DiskCache("search", "stays-alive", opts)).toEqual({ id: 2 });

    // Advance past expires-soon TTL; pruneTrade2DiskCache removes only the expired row
    now += 5_000;
    const removed = pruneTrade2DiskCache(tempDir, 500, now);
    expect(removed).toBe(1);
    expect(readTrade2DiskCache("search", "expires-soon", opts)).toBeNull();
    expect(readTrade2DiskCache("search", "stays-alive", opts)).toEqual({ id: 2 });
  });

  it("falls back to reading legacy JSON cache files when no SQLite row exists", () => {
    const now = 1_700_000_000_000;
    const searchDir = resolveTrade2NamespaceDir(tempDir, "search");
    const legacyFile = join(tempDir, hashTrade2CacheKey("search", "legacy-key"));
    writeFileSync(
      legacyFile,
      JSON.stringify({ v: 1, namespace: "search", createdAt: now, expiresAt: now + 60_000, value: { legacy: true } }),
      "utf8",
    );
    expect(searchDir).toContain("search");
    expect(readTrade2DiskCache("search", "legacy-key", { cacheDir: tempDir, nowImpl: () => now })).toEqual({
      legacy: true,
    });
    expect(readTrade2DiskCache("search", "legacy-key", { cacheDir: tempDir, nowImpl: () => now + 30_000, maxAgeMs: 10_000 })).toBeNull();
  });

  it("recovers cleanly when closeTrade2DiskCache is called or the cache dir is deleted", () => {
    const now = 1_700_000_000_000;
    const opts = { cacheDir: tempDir, nowImpl: () => now };
    expect(writeTrade2DiskCache("search", "k1", { v: 1 }, 60_000, opts)).toBe(true);
    closeTrade2DiskCache(tempDir);
    rmSync(tempDir, { recursive: true, force: true });
    expect(readTrade2DiskCache("search", "k1", opts)).toBeNull();
    expect(writeTrade2DiskCache("search", "k2", { v: 2 }, 60_000, opts)).toBe(true);
    expect(readTrade2DiskCache("search", "k2", opts)).toEqual({ v: 2 });
  });

  it("degrades silently without throwing on corrupt JSON or unwritable cache path", () => {
    const searchDir = resolveTrade2NamespaceDir(tempDir, "search");
    const corruptFile = join(tempDir, hashTrade2CacheKey("search", "bad"));
    writeFileSync(corruptFile, "{not valid json", "utf8");
    expect(readTrade2DiskCache("search", "bad", { cacheDir: tempDir })).toBeNull();
    expect(searchDir).toContain("search");

    // Pointing cacheDir at a regular file forces mkdirSync/writeFileSync to fail
    const blockingFile = join(tempDir, "not-a-dir");
    writeFileSync(blockingFile, "block", "utf8");
    expect(writeTrade2DiskCache("search", "k", { a: 1 }, 60_000, { cacheDir: blockingFile })).toBe(false);
    expect(readTrade2DiskCache("search", "k", { cacheDir: blockingFile })).toBeNull();
  });

  it("persists searchTrade2 results across in-memory cache clears and respects bypassCache & 5m TTL", async () => {
    let now = 1_700_000_000_000;
    let fetchCalls = 0;
    const mockFetch: typeof fetch = async (input) => {
      fetchCalls++;
      const url = String(input);
      if (url.includes("/api/trade2/search/")) {
        return new Response(JSON.stringify({ id: "QDISK1", total: 1, result: ["item1"] }), { status: 200 });
      }
      return new Response(
        JSON.stringify({
          result: [
            {
              id: "item1",
              listing: { price: { amount: 2, currency: "divine", type: "~b/o" } },
              item: { name: "Test Ring", baseType: "Gold Ring", explicitMods: ["+30% to Fire Resistance"] },
            },
          ],
        }),
        { status: 200 },
      );
    };

    const params = { base_type: "Gold Ring", limit: 1 };
    const first = await searchTrade2(params, {
      fetchImpl: mockFetch,
      cacheDir: tempDir,
      nowImpl: () => now,
      sleepImpl: async () => {},
    });
    expect(first.provenance.cached).toBe(false);
    expect(fetchCalls).toBe(2);

    // Simulate process restart: clear in-memory cache
    clearTrade2SearchCache();

    // Within 5 min disk TTL -> hits disk cache with 0 network calls
    now += 2 * 60_000;
    const fromDisk = await searchTrade2(params, {
      fetchImpl: mockFetch,
      cacheDir: tempDir,
      nowImpl: () => now,
      sleepImpl: async () => {},
    });
    expect(fromDisk.provenance.cached).toBe(true);
    expect(fromDisk.items[0]?.name).toBe("Test Ring");
    expect(fetchCalls).toBe(2);

    // bypassCache skips both memory and disk cache
    const bypassed = await searchTrade2(params, {
      fetchImpl: mockFetch,
      cacheDir: tempDir,
      bypassCache: true,
      nowImpl: () => now,
      sleepImpl: async () => {},
    });
    expect(bypassed.provenance.cached).toBe(false);
    expect(fetchCalls).toBe(4);

    // After 5 min disk TTL expires -> refetches after clearing in-memory cache
    clearTrade2SearchCache();
    now += TRADE2_SEARCH_DISK_TTL_MS + 1_000;
    const afterExpiry = await searchTrade2(params, {
      fetchImpl: mockFetch,
      cacheDir: tempDir,
      nowImpl: () => now,
      sleepImpl: async () => {},
    });
    expect(afterExpiry.provenance.cached).toBe(false);
    // /search re-runs after 5m TTL, while item1 is still served from 10m per-ID fetch-item disk cache (5 calls instead of 6)
    expect(fetchCalls).toBe(5);
  });

  it("persists fetchExchangeRates across in-memory cache clears with 15m disk TTL and respects bypassCache", async () => {
    let now = 1_700_000_000_000;
    let fetchCalls = 0;
    const mockFetch: typeof fetch = async (_input, init) => {
      fetchCalls++;
      const body = JSON.parse(String(init?.body)) as { query?: { want?: string[] } };
      const want = body.query?.want?.[0];
      const amount = want === "divine" ? 20 : 0.2;
      return new Response(
        JSON.stringify({
          result: {
            r1: {
              listing: {
                offers: [{ exchange: { currency: "chaos", amount }, item: { currency: want, amount: 1 } }],
              },
            },
          },
        }),
        { status: 200 },
      );
    };

    const first = await fetchTrade2ExchangeRates("Conquerors of Wraeclast", {
      fetchImpl: mockFetch,
      cacheDir: tempDir,
      nowImpl: () => now,
      sleepImpl: async () => {},
    });
    expect(first.chaosPerDivine).toBe(20);
    expect(first.exaltedPerDivine).toBe(100);
    expect(fetchCalls).toBe(2);

    // Simulate process restart
    clearExchangeRateCache();

    // 10 minutes later (past 5m in-memory TTL, within 15m disk TTL) -> hits disk cache
    now += 10 * 60_000;
    const fromDisk = await fetchExchangeRates("Conquerors of Wraeclast", {
      fetchImpl: mockFetch,
      cacheDir: tempDir,
      nowImpl: () => now,
      sleepImpl: async () => {},
    });
    expect(fromDisk.chaosPerDivine).toBe(20);
    expect(fromDisk.exaltedPerDivine).toBe(100);
    expect(fetchCalls).toBe(2);

    // bypassCache forces refetch
    await fetchExchangeRates("Conquerors of Wraeclast", {
      fetchImpl: mockFetch,
      cacheDir: tempDir,
      bypassCache: true,
      nowImpl: () => now,
      sleepImpl: async () => {},
    });
    expect(fetchCalls).toBe(4);

    // After 15 min disk TTL expires -> refetches
    clearExchangeRateCache();
    now += TRADE2_EXCHANGE_DISK_TTL_MS + 1_000;
    await fetchExchangeRates("Conquerors of Wraeclast", {
      fetchImpl: mockFetch,
      cacheDir: tempDir,
      nowImpl: () => now,
      sleepImpl: async () => {},
    });
    expect(fetchCalls).toBe(6);
  });

  it("returns savedAt, expiresAt, ageMs, and source metadata from readTrade2DiskCacheWithMeta", () => {
    let now = 1_700_000_000_000;
    const opts = { cacheDir: tempDir, nowImpl: () => now };

    expect(readTrade2DiskCacheWithMeta("search", "missing", opts)).toBeNull();

    writeTrade2DiskCache("search", "meta-key", { total: 7 }, 10 * 60_000, opts);
    now += 2 * 60_000;
    const hit = readTrade2DiskCacheWithMeta<{ total: number }>("search", "meta-key", opts);
    expect(hit).toEqual({
      value: { total: 7 },
      savedAt: 1_700_000_000_000,
      expiresAt: 1_700_000_000_000 + 10 * 60_000,
      ageMs: 2 * 60_000,
      source: "sqlite",
    });

    // maxAgeMs miss returns null without removing entry
    expect(readTrade2DiskCacheWithMeta("search", "meta-key", { ...opts, maxAgeMs: 60_000 })).toBeNull();
    expect(readTrade2DiskCacheWithMeta("search", "meta-key", opts)?.ageMs).toBe(2 * 60_000);

    // Legacy JSON fallback also returns accurate savedAt/ageMs/source
    const legacySavedAt = 1_700_000_000_000;
    const legacyFile = join(tempDir, hashTrade2CacheKey("search", "legacy-meta"));
    writeFileSync(
      legacyFile,
      JSON.stringify({
        v: 1,
        namespace: "search",
        createdAt: legacySavedAt,
        expiresAt: legacySavedAt + 10 * 60_000,
        value: { ok: true },
      }),
      "utf8",
    );
    const legacyHit = readTrade2DiskCacheWithMeta<{ ok: boolean }>("search", "legacy-meta", opts);
    expect(legacyHit).toEqual({
      value: { ok: true },
      savedAt: legacySavedAt,
      expiresAt: legacySavedAt + 10 * 60_000,
      ageMs: 2 * 60_000,
      source: "legacy_json",
    });

    // Expired entry returns null
    now += 8 * 60_000;
    expect(readTrade2DiskCacheWithMeta("search", "meta-key", opts)).toBeNull();
  });

  it("reports listing payload age when a fresh search hits the 10m fetch-item disk cache and preserves age across memory promotion", async () => {
    let now = 1_700_000_000_000;
    let fetchCalls = 0;
    const mockFetch: typeof fetch = async (input) => {
      fetchCalls++;
      const url = String(input);
      if (url.includes("/api/trade2/search/")) {
        return new Response(JSON.stringify({ id: `QFRESH${fetchCalls}`, total: 1, result: ["item-age-1"] }), {
          status: 200,
        });
      }
      return new Response(
        JSON.stringify({
          result: [
            {
              id: "item-age-1",
              listing: { price: { amount: 15, currency: "chaos", type: "~b/o" } },
              item: { name: "Aged Ring", baseType: "Gold Ring", explicitMods: ["+25% to Fire Resistance"] },
            },
          ],
        }),
        { status: 200 },
      );
    };

    const params = { base_type: "Gold Ring", limit: 1 };
    const first = await searchTrade2(params, {
      fetchImpl: mockFetch,
      cacheDir: tempDir,
      nowImpl: () => now,
      sleepImpl: async () => {},
    });
    expect(first.provenance.cached).toBe(false);
    expect(first.freshness_note).toBeUndefined();
    expect(first.provenance.freshness?.anyCached).toBe(false);
    expect(first.provenance.freshness?.listing?.label).toBe("just now");

    // 6 min later: /search disk TTL (5m) expired, but fetch-item disk TTL (10m) still hits.
    clearTrade2SearchCache();
    now += 6 * 60_000;
    const afterSearchExpiry = await searchTrade2(params, {
      fetchImpl: mockFetch,
      cacheDir: tempDir,
      nowImpl: () => now,
      sleepImpl: async () => {},
    });
    expect(afterSearchExpiry.provenance.cached).toBe(false);
    expect(afterSearchExpiry.provenance.freshness?.anyCached).toBe(true);
    expect(afterSearchExpiry.provenance.freshness?.listing).toMatchObject({
      cached: true,
      source: "disk_cache",
      ageSec: 360,
      label: "6 min ago",
    });
    expect(afterSearchExpiry.freshness_note).toBe("listing fetched 6 min ago");
    expect(fetchCalls).toBe(3);

    // 1 min later: search hits memory LRU, which MUST keep the 7-min-old underlying item age (not 1 min!).
    now += 60_000;
    const fromMem = await searchTrade2(params, {
      fetchImpl: mockFetch,
      cacheDir: tempDir,
      nowImpl: () => now,
      sleepImpl: async () => {},
    });
    expect(fromMem.provenance.cached).toBe(true);
    expect(fromMem.provenance.freshness?.listing?.ageSec).toBe(420);
    expect(fromMem.freshness_note).toBe("listing fetched 7 min ago");
    expect(fetchCalls).toBe(3);
  });

  it("preserves exchange-rate age across disk hit and subsequent memory LRU promotion", async () => {
    let now = 1_700_000_000_000;
    const mockFetch: typeof fetch = async (_input, init) => {
      const body = JSON.parse(String(init?.body)) as { query?: { want?: string[] } };
      const want = body.query?.want?.[0];
      const amount = want === "divine" ? 20 : 0.2;
      return new Response(
        JSON.stringify({
          result: {
            r1: {
              listing: {
                offers: [{ exchange: { currency: "chaos", amount }, item: { currency: want, amount: 1 } }],
              },
            },
          },
        }),
        { status: 200 },
      );
    };

    const live = await fetchExchangeRates("Conquerors of Wraeclast", {
      fetchImpl: mockFetch,
      cacheDir: tempDir,
      nowImpl: () => now,
      sleepImpl: async () => {},
    });
    expect(live.cached).toBe(false);
    expect(live.cacheSource).toBe("live");
    expect(live.ageSec).toBe(0);

    // 12 min later: hits 15m disk cache, then promotes to memory cache.
    clearExchangeRateCache();
    now += 12 * 60_000;
    const fromDisk = await fetchExchangeRates("Conquerors of Wraeclast", {
      fetchImpl: mockFetch,
      cacheDir: tempDir,
      nowImpl: () => now,
      sleepImpl: async () => {},
    });
    expect(fromDisk.cached).toBe(true);
    expect(fromDisk.cacheSource).toBe("disk_cache");
    expect(fromDisk.ageSec).toBe(720);

    // 1 min later: hits promoted memory cache, preserving original 13-min fetch age.
    now += 60_000;
    const fromMem = await fetchExchangeRates("Conquerors of Wraeclast", {
      fetchImpl: mockFetch,
      cacheDir: tempDir,
      nowImpl: () => now,
      sleepImpl: async () => {},
    });
    expect(fromMem.cached).toBe(true);
    expect(fromMem.cacheSource).toBe("memory_cache");
    expect(fromMem.ageSec).toBe(780);
  });
});

describe("trade rateLimiter & diskCache hardening", () => {
  it("separates tiersUpdatedAtMs from hitsUpdatedAtMs so recordPolicyHit never clobbers observed headers", () => {
    const statePath = join(tempDir, "rate-limit-state.json");
    const t0 = 1_700_000_000_000;
    const policy = "trade-search-request-limit";

    updateRateState(
      policy,
      new Headers({
        "x-rate-limit-policy": policy,
        "x-rate-limit-rules": "Ip",
        "x-rate-limit-ip": "15:60:120",
        "x-rate-limit-ip-state": "1:60:0",
      }),
      t0,
      25_000,
      200,
      statePath,
      1,
    );

    const beforeHit = getPolicyRateStateSnapshot(policy)!;
    expect(beforeHit.hasObservedHeaders).toBe(true);
    expect(beforeHit.tiersUpdatedAtMs).toBe(t0);

    // Record a hit 5s later; tiersUpdatedAtMs must NOT advance
    recordPolicyHit(policy, t0 + 5_000, statePath);
    const afterHit = getPolicyRateStateSnapshot(policy)!;
    expect(afterHit.tiersUpdatedAtMs).toBe(t0);
    expect(afterHit.hitsUpdatedAtMs).toBe(t0 + 5_000);

    // Simulate an unprimed second process recording a hit at t0 + 10s
    resetRateLimiterState();
    // Re-seed disk with the real observed headers first
    writeTrade2RateLimitStateFile(statePath, {
      v: 1,
      policies: {
        [policy]: {
          blockedUntilMs: 0,
          hitRecords: [{ ts: t0 + 5_000, nonce: "a1" }],
          tiers: [
            {
              rule: "Ip",
              maxHits: 15,
              periodSec: 60,
              penaltySec: 120,
              externalHits: 0,
              observedAtMs: t0,
              activePenaltySec: 0,
            },
          ],
          hasObservedHeaders: true,
          updatedAtMs: t0 + 5_000,
          tiersUpdatedAtMs: t0,
          hitsUpdatedAtMs: t0 + 5_000,
        },
      },
    });
    recordPolicyHit(policy, t0 + 10_000, statePath);

    const persisted = JSON.parse(readFileSync(statePath, "utf8")) as {
      policies: Record<string, { hasObservedHeaders: boolean; tiers: Array<{ maxHits: number }>; tiersUpdatedAtMs: number }>;
    };
    expect(persisted.policies[policy]?.hasObservedHeaders).toBe(true);
    expect(persisted.policies[policy]?.tiers[0]?.maxHits).toBe(15);
    expect(persisted.policies[policy]?.tiersUpdatedAtMs).toBe(t0);
  });

  it("retains 300s-window hitRecords via union floor when an unprimed process syncs", () => {
    const statePath = join(tempDir, "rate-limit-state.json");
    const t0 = 1_700_000_000_000;
    const policy = "trade-search-request-limit";

    // Write a 4-minute-old hit under a 300s tier
    writeTrade2RateLimitStateFile(statePath, {
      v: 1,
      policies: {
        [policy]: {
          blockedUntilMs: 0,
          hitRecords: [{ ts: t0 - 240_000, nonce: "old4m" }],
          tiers: [
            {
              rule: "Ip",
              maxHits: 30,
              periodSec: 300,
              penaltySec: 1800,
              externalHits: 0,
              observedAtMs: t0 - 240_000,
              activePenaltySec: 0,
            },
          ],
          hasObservedHeaders: true,
          updatedAtMs: t0 - 240_000,
          tiersUpdatedAtMs: t0 - 240_000,
          hitsUpdatedAtMs: t0 - 240_000,
        },
      },
    });

    // Unprimed process (only default 10s tier) syncs from disk and records a hit
    syncPolicyStateFromDisk(statePath, t0);
    recordPolicyHit(policy, t0, statePath);

    const snap = getPolicyRateStateSnapshot(policy)!;
    expect(snap.hitRecords.some((h) => h.nonce === "old4m")).toBe(true);
  });

  it("applies safety margins, min spacing, atomic tryReservePolicyHit, releaseReservedPolicyHit, and canAffordBudget", () => {
    expect(
      effectiveTierCeiling({
        rule: "Ip",
        maxHits: 12,
        periodSec: 10,
        penaltySec: 60,
        externalHits: 0,
        observedAtMs: 0,
        activePenaltySec: 0,
      }),
    ).toBe(10);
    expect(
      effectiveTierCeiling({
        rule: "Ip",
        maxHits: 2,
        periodSec: 10,
        penaltySec: 60,
        externalHits: 0,
        observedAtMs: 0,
        activePenaltySec: 0,
      }),
    ).toBe(1);
    expect(defaultMinSpacingMsForPolicy("trade-search")).toBe(250);
    expect(defaultMinSpacingMsForPolicy("trade-exchange")).toBe(250);
    expect(defaultMinSpacingMsForPolicy("trade-fetch")).toBe(150);
    expect(defaultMinSpacingMsForPolicy("custom-policy")).toBe(100);

    const statePath = join(tempDir, "rate-limit-state.json");
    const t0 = 1_700_000_000_000;
    const policy = "trade-search-request-limit";

    const r1 = tryReservePolicyHit(policy, t0, statePath);
    expect(r1).toMatchObject({ granted: true, waitMs: 0, circuit: null, hitTsMs: t0 });

    // Immediate retry hits min spacing (250ms) and does NOT record a second hit
    const r2 = tryReservePolicyHit(policy, t0 + 50, statePath);
    expect(r2.granted).toBe(false);
    expect(r2.waitMs).toBe(200);
    expect(r2.hitTsMs).toBeNull();
    expect(getPolicyRateStateSnapshot(policy)?.hitRecords).toHaveLength(1);

    // Release reserved hit removes it cleanly both in memory and on disk
    releaseReservedPolicyHit(policy, t0, statePath);
    expect(getPolicyRateStateSnapshot(policy)?.hitRecords).toHaveLength(0);

    const r3 = tryReservePolicyHit(policy, t0 + 50, statePath);
    expect(r3.granted).toBe(true);

    // Default search tier is 5:10:60 (ceiling = 4); 1 hit used -> remaining = 3
    expect(canAffordBudget(policy, 3, t0 + 50).ok).toBe(true);
    const over = canAffordBudget(policy, 4, t0 + 50);
    expect(over.ok).toBe(false);
    expect(over.remaining).toBe(3);
    expect(over.waitMs).toBeGreaterThan(0);
  });

  it("rejects negative triples, guards mismatched tier counts, and preserves full 429 window wait", () => {
    const now = 1_700_000_000_000;
    const parsedNeg = parseRateLimitHeaders(
      new Headers({
        "x-rate-limit-rules": "Ip",
        "x-rate-limit-ip": "-5:10:60,4:10:60",
        "x-rate-limit-ip-state": "1:10:0,2:10:0",
      }),
      now,
    );
    // Negative triple dropped, leaving 1 limit vs 2 states (mismatched) without throwing or misaligning
    expect(parsedNeg.buckets).toHaveLength(1);

    // Mismatched counts still preserve max activePenaltySec from all states
    const parsedMismatch = parseRateLimitHeaders(
      new Headers({
        "x-rate-limit-rules": "Ip",
        "x-rate-limit-ip": "5:10:60",
        "x-rate-limit-ip-state": "5:10:0,10:60:45",
      }),
      now,
    );
    expect(parsedMismatch.blockedUntilMs).toBe(now + 45_000);

    // 429 full-window wait is NOT clamped to maxWindowWaitMs (25s)
    const blocked = updateRateState(
      "trade-search-request-limit",
      new Headers({
        "x-rate-limit-rules": "Ip",
        "x-rate-limit-ip": "5:120:60",
        "x-rate-limit-ip-state": "5:120:0",
      }),
      now,
      25_000,
      429,
      null,
      1,
    );
    expect(blocked).toBe(now + 120_000);
  });

  it("propagates global IP penalty and persists cloudflare/gateway circuits across reset", () => {
    const statePath = join(tempDir, "rate-limit-state.json");
    const t0 = 1_700_000_000_000;

    updateRateState(
      "trade-search-request-limit",
      new Headers({ "retry-after": "300" }),
      t0,
      25_000,
      429,
      statePath,
      1,
    );
    persistPolicyCircuit("trade-fetch-request-limit", "cloudflare", t0 + 300_000, statePath);
    persistPolicyCircuit("trade-exchange-request-limit", "gateway", t0 + 60_000, statePath);

    // Other policy sees the capped global IP pause immediately
    const fetchPause = estimateWaitMs("other-policy", t0 + 1_000);
    expect(fetchPause.circuit).toBe("rate_limit_penalty");
    expect(fetchPause.waitMs).toBe(GLOBAL_IP_PENALTY_CAP_MS - 1_000);

    // Simulate process restart without wiping the file
    const saved = readFileSync(statePath, "utf8");
    resetRateLimiterState();
    writeFileSync(statePath, saved, "utf8");

    syncPolicyCircuitsFromDisk(statePath, t0 + 1_000);
    expect(estimateWaitMs("other-policy", t0 + 1_000).circuit).toBe("rate_limit_penalty");
    expect(estimateWaitMs("trade-fetch-request-limit", t0 + 1_000).circuit).toBe("cloudflare");
    expect(estimateWaitMs("trade-exchange-request-limit", t0 + 1_000).circuit).toBe("gateway");
  });

  it("distinguishes ENOENT from corrupt state files and compacts oversized payloads without wiping cooldowns", () => {
    const missingPath = join(tempDir, "does-not-exist.json");
    const missingRes = readTrade2RateLimitStateFileDetailed(missingPath);
    expect(missingRes.missing).toBe(true);
    expect(missingRes.error).toBeNull();

    // Corrupt JSON must NOT be wiped by syncPolicyStateToDisk
    const corruptPath = join(tempDir, "corrupt-state.json");
    writeFileSync(corruptPath, "{broken", "utf8");
    const corruptRes = readTrade2RateLimitStateFileDetailed(corruptPath);
    expect(corruptRes.missing).toBe(false);
    expect(corruptRes.error).not.toBeNull();

    persistPolicyBlockedUntil("trade-search-request-limit", 1_700_000_050_000, corruptPath);
    expect(readFileSync(corruptPath, "utf8")).toBe("{broken");

    // Oversized hitRecords compact instead of dropping blockedUntilMs
    const bigPath = join(tempDir, "big-state.json");
    const bigHits = Array.from({ length: 12_000 }, (_, i) => ({ ts: 1_700_000_000_000 + i, nonce: `n${i}abcdef` }));
    const ok = writeTrade2RateLimitStateFile(bigPath, {
      v: 1,
      policies: {
        "trade-search-request-limit": {
          blockedUntilMs: 1_700_000_999_000,
          hitRecords: bigHits,
          tiers: [],
          hasObservedHeaders: false,
          updatedAtMs: 1_700_000_000_000,
        },
      },
    });
    expect(ok).toBe(true);
    const compacted = readTrade2RateLimitStateFileDetailed<{
      policies: Record<string, { blockedUntilMs: number; hitRecords: unknown[] }>;
    }>(bigPath);
    expect(compacted.state?.policies["trade-search-request-limit"]?.blockedUntilMs).toBe(1_700_000_999_000);
    expect((compacted.state?.policies["trade-search-request-limit"]?.hitRecords.length ?? 999) <= 100).toBe(true);

    // Token-verified lock release works cleanly even when another process replaces the lockfile inside callback
    const lockPath = join(tempDir, "token.lock");
    withTrade2AdvisoryLockSync(lockPath, () => {
      writeFileSync(lockPath, JSON.stringify({ pid: 999, ts: Date.now(), token: "other-holder" }), "utf8");
    });
    expect(readFileSync(lockPath, "utf8")).toContain("other-holder");
  });

  it("supports IPC broker atomic slot reservation, check-only mode, and report persistence to disk", async () => {
    const statePath = join(tempDir, "ipc-state.json");
    const socketPath =
      process.platform === "win32"
        ? `\\\\.\\pipe\\exile-mcp-hardening-${process.pid}-${Date.now()}`
        : join(tempDir, "ipc-hardening.sock");
    const now = 1_700_000_000_000;
    const broker = await startTrade2IpcBroker({ socketPath, nowImpl: () => now, statePath });
    expect(broker).not.toBeNull();

    const { createConnection } = await import("node:net");
    const sendRaw = (obj: Record<string, unknown>) =>
      new Promise<Record<string, unknown>>((resolve, reject) => {
        const sock = createConnection(socketPath);
        let buf = "";
        sock.once("connect", () => sock.write(`${JSON.stringify(obj)}\n`));
        sock.on("data", (chunk) => {
          buf += chunk.toString("utf8");
          const idx = buf.indexOf("\n");
          if (idx >= 0) {
            sock.destroy();
            resolve(JSON.parse(buf.slice(0, idx)) as Record<string, unknown>);
          }
        });
        sock.once("error", reject);
      });

    // Check-only mode does not consume a hit
    const checkOnly = await sendRaw({
      op: "acquire",
      id: 1,
      policy: "trade-search",
      maxWaitMs: 5_000,
      reserveOnly: false,
    });
    expect(checkOnly).toMatchObject({ ok: true, granted: true, waitMs: 0, hitTsMs: null });
    expect(Array.isArray(checkOnly.tiers)).toBe(true);

    // Default atomic reservation records exactly one hit
    const reserved = await sendRaw({ op: "acquire", id: 2, policy: "trade-search", maxWaitMs: 5_000 });
    expect(reserved).toMatchObject({ ok: true, granted: true, waitMs: 0, hitTsMs: now });

    // Immediate second acquire sees min spacing and does NOT record a hit
    const denied = await sendRaw({ op: "acquire", id: 3, policy: "trade-search", maxWaitMs: 5_000 });
    expect(denied).toMatchObject({ ok: true, granted: false, hitTsMs: null });
    expect((denied.waitMs as number) > 0).toBe(true);

    // Report persists blockedUntilMs to disk
    const rep = await sendRaw({
      op: "report",
      id: 4,
      policy: "trade-search",
      status: 429,
      blockedUntilMs: now + 30_000,
      updatedAtMs: now,
    });
    expect(rep.ok).toBe(true);
    const persisted = JSON.parse(readFileSync(statePath, "utf8")) as {
      policies: Record<string, { blockedUntilMs: number }>;
    };
    expect(persisted.policies["trade-search-request-limit"]?.blockedUntilMs).toBe(now + 30_000);

    // Ensure syncPolicyStateToDisk preserves persisted state
    syncPolicyStateToDisk(statePath, now);
    expect(readFileSync(statePath, "utf8")).toContain(String(now + 30_000));
  });
});
