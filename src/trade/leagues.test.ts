import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { EXILE_MCP_USER_AGENT } from "../net/userAgent.js";
import { closeTrade2DiskCache } from "./diskCache.js";
import {
  clearTrade2LeaguesCache,
  fetchTrade2Leagues,
  TRADE2_LEAGUES_NEGATIVE_TTL_MS,
} from "./leagues.js";
import { resetTrade2RateLimitState } from "./search.js";
import { DEFAULT_POE2_LEAGUE } from "./url.js";

const urlOf = (input: RequestInfo | URL): string =>
  typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;

let tempDir: string;

beforeEach(() => {
  tempDir = mkdtempSync(join(tmpdir(), "exile-leagues-"));
  clearTrade2LeaguesCache();
  resetTrade2RateLimitState();
});

afterEach(() => {
  clearTrade2LeaguesCache();
  resetTrade2RateLimitState();
  closeTrade2DiskCache(tempDir);
  rmSync(tempDir, { recursive: true, force: true });
});

describe("fetchTrade2Leagues resilience", () => {
  it("sends canonical User-Agent and Accept: application/json headers", async () => {
    let capturedHeaders: Headers | null = null;
    const mockFetch: typeof fetch = async (_input, init) => {
      capturedHeaders = new Headers(init?.headers);
      return new Response(
        JSON.stringify({
          result: [{ id: DEFAULT_POE2_LEAGUE, realm: "poe2", text: DEFAULT_POE2_LEAGUE }],
        }),
        { status: 200 },
      );
    };

    await fetchTrade2Leagues({ fetchImpl: mockFetch, noCache: true, sleepImpl: async () => {} });
    expect(capturedHeaders?.get("user-agent")).toBe(EXILE_MCP_USER_AGENT);
    expect(capturedHeaders?.get("accept")).toBe("application/json");
  });

  it("falls back to poe2scout active leagues on Trade2 HTTP 403 when no stale disk cache exists", async () => {
    const requestedUrls: string[] = [];
    let now = 1_800_000_000_000;
    const mockFetch: typeof fetch = async (input) => {
      const url = urlOf(input);
      requestedUrls.push(url);
      if (url.includes("/api/trade2/data/leagues")) {
        return new Response("<html><title>Just a moment...</title></html>", {
          status: 403,
          headers: { "cf-mitigated": "challenge", server: "cloudflare", "content-type": "text/html" },
        });
      }
      if (url.includes("api.poe2scout.com/poe2/Leagues")) {
        return new Response(
          JSON.stringify([
            { Value: "Old League", IsCurrent: false },
            { Value: DEFAULT_POE2_LEAGUE, IsCurrent: true },
            { Value: `HC ${DEFAULT_POE2_LEAGUE}`, IsCurrent: true },
            { Value: "Standard", IsCurrent: false },
            { Value: "Hardcore", IsCurrent: false },
          ]),
          { status: 200, headers: { "content-type": "application/json" } },
        );
      }
      return new Response("not found", { status: 404 });
    };

    const first = await fetchTrade2Leagues({
      fetchImpl: mockFetch,
      cacheDir: tempDir,
      nowImpl: () => now,
      sleepImpl: async () => {},
    });
    expect(first.map((l) => l.id)).toEqual([
      DEFAULT_POE2_LEAGUE,
      `HC ${DEFAULT_POE2_LEAGUE}`,
      "Standard",
      "Hardcore",
    ]);
    expect(requestedUrls).toEqual([
      "https://www.pathofexile.com/api/trade2/data/leagues",
      "https://api.poe2scout.com/poe2/Leagues",
    ]);

    // Second call within negative-cache TTL returns fallback without hitting upstream again.
    now += 10_000;
    const second = await fetchTrade2Leagues({
      fetchImpl: mockFetch,
      cacheDir: tempDir,
      nowImpl: () => now,
      sleepImpl: async () => {},
    });
    expect(second).toEqual(first);
    expect(requestedUrls).toHaveLength(2);
  });

  it("prefers stale Trade2 disk cache over poe2scout fallback on HTTP 403 and respects negative cache", async () => {
    let tradeCalls = 0;
    let scoutCalls = 0;
    let now = 1_800_000_000_000;
    const seedFetch: typeof fetch = async () =>
      new Response(
        JSON.stringify({
          result: [{ id: "Seeded League", realm: "poe2", text: "Seeded League" }],
        }),
        { status: 200 },
      );

    await fetchTrade2Leagues({
      fetchImpl: seedFetch,
      cacheDir: tempDir,
      nowImpl: () => now,
      sleepImpl: async () => {},
    });

    // Advance past fresh 24h TTL, within 7-day stale TTL.
    clearTrade2LeaguesCache();
    now += 25 * 60 * 60 * 1000;

    const blockedFetch: typeof fetch = async (input) => {
      const url = urlOf(input);
      if (url.includes("poe2scout")) {
        scoutCalls++;
        return new Response("[]", { status: 200 });
      }
      tradeCalls++;
      return new Response("error code: 1020", {
        status: 403,
        headers: { server: "cloudflare", "cf-ray": "abc-IAD", "content-type": "text/plain" },
      });
    };

    const stale = await fetchTrade2Leagues({
      fetchImpl: blockedFetch,
      cacheDir: tempDir,
      nowImpl: () => now,
      sleepImpl: async () => {},
    });
    expect(stale).toEqual([{ id: "Seeded League", realm: "poe2", text: "Seeded League" }]);
    expect(tradeCalls).toBe(1);
    expect(scoutCalls).toBe(0);

    // Negative cache avoids re-hitting Trade2 within 60s.
    now += TRADE2_LEAGUES_NEGATIVE_TTL_MS - 1_000;
    await fetchTrade2Leagues({
      fetchImpl: blockedFetch,
      cacheDir: tempDir,
      nowImpl: () => now,
      sleepImpl: async () => {},
    });
    expect(tradeCalls).toBe(1);
  });

  it("negative-caches non-403 failures and does not call poe2scout on HTTP 500", async () => {
    let tradeCalls = 0;
    let scoutCalls = 0;
    let now = 1_800_000_000_000;
    const mockFetch: typeof fetch = async (input) => {
      if (urlOf(input).includes("poe2scout")) {
        scoutCalls++;
        return new Response("[]", { status: 200 });
      }
      tradeCalls++;
      return new Response("oops", { status: 500 });
    };

    const res = await fetchTrade2Leagues({
      fetchImpl: mockFetch,
      cacheDir: tempDir,
      maxRetries: 0,
      nowImpl: () => now,
      sleepImpl: async () => {},
    });
    expect(res).toEqual([{ id: DEFAULT_POE2_LEAGUE, realm: "poe2", text: DEFAULT_POE2_LEAGUE }]);
    expect(tradeCalls).toBe(1);
    expect(scoutCalls).toBe(0);

    now += 5_000;
    await fetchTrade2Leagues({
      fetchImpl: mockFetch,
      cacheDir: tempDir,
      maxRetries: 0,
      nowImpl: () => now,
      sleepImpl: async () => {},
    });
    expect(tradeCalls).toBe(1);

    // After negative TTL expires, upstream is retried.
    now += TRADE2_LEAGUES_NEGATIVE_TTL_MS + 1;
    await fetchTrade2Leagues({
      fetchImpl: mockFetch,
      cacheDir: tempDir,
      maxRetries: 0,
      nowImpl: () => now,
      sleepImpl: async () => {},
    });
    expect(tradeCalls).toBe(2);
  });
});
