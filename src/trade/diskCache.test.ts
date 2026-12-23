import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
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
  resolveTrade2CacheDir,
  resolveTrade2NamespaceDir,
  TRADE2_CACHE_DB_FILENAME,
  TRADE2_EXCHANGE_DISK_TTL_MS,
  TRADE2_SEARCH_DISK_TTL_MS,
  writeTrade2DiskCache,
} from "./diskCache.js";
import { clearExchangeRateCache, fetchExchangeRates, fetchTrade2ExchangeRates } from "./exchange.js";
import { clearTrade2SearchCache, resetTrade2RateLimitState, searchTrade2 } from "./search.js";

let tempDir: string;

beforeEach(() => {
  tempDir = mkdtempSync(join(tmpdir(), "exile-mcp-trade-cache-"));
  clearTrade2SearchCache();
  clearExchangeRateCache();
  resetTrade2RateLimitState();
});

afterEach(() => {
  clearTrade2SearchCache();
  clearExchangeRateCache();
  resetTrade2RateLimitState();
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
});
