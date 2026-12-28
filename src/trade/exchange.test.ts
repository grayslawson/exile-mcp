import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { clearExchangeRateCache, fetchExchangeRates } from "./exchange.js";
import { clearTrade2SearchCache, resetTrade2RateLimitState } from "./search.js";

function makeExchangeResponse(want: string, chaosPerUnit: number): Response {
  return new Response(
    JSON.stringify({
      result: {
        r1: {
          listing: {
            offers: [{ exchange: { currency: "chaos", amount: chaosPerUnit }, item: { currency: want, amount: 1 } }],
          },
        },
      },
    }),
    { status: 200 },
  );
}

describe("fetchExchangeRates partial result handling", () => {
  let tempDir: string;

  beforeEach(() => {
    tempDir = mkdtempSync(join(tmpdir(), "exile-mcp-exchange-test-"));
    clearExchangeRateCache();
    clearTrade2SearchCache();
    resetTrade2RateLimitState();
  });

  afterEach(() => {
    clearExchangeRateCache();
    clearTrade2SearchCache();
    resetTrade2RateLimitState();
    rmSync(tempDir, { recursive: true, force: true });
  });

  it("fills missing leg from complete exchange-stale record and retries after 15s instead of poisoning cache", async () => {
    let now = 1_700_000_000_000;
    let failExalted = false;
    let exaltedCalls = 0;

    const mockFetch: typeof fetch = async (_input, init) => {
      const body = JSON.parse(String(init?.body)) as { query?: { want?: string[] } };
      const want = body.query?.want?.[0];
      if (want === "divine") {
        return makeExchangeResponse("divine", failExalted ? 30 : 20);
      }
      exaltedCalls++;
      if (failExalted) {
        return new Response("upstream error", { status: 500 });
      }
      return makeExchangeResponse("exalted", 0.2);
    };

    // Seed complete trade2_exchange record into exchange & exchange-stale.
    const seeded = await fetchExchangeRates("Conquerors of Wraeclast", {
      fetchImpl: mockFetch,
      cacheDir: tempDir,
      nowImpl: () => now,
      sleepImpl: async () => {},
    });
    expect(seeded.source).toBe("trade2_exchange");
    expect(seeded.chaosPerDivine).toBe(20);
    expect(seeded.chaosPerExalted).toBe(0.2);
    expect(seeded.exaltedPerDivine).toBe(100);

    // Advance past disk TTL so next fetch hits upstream, with exalted failing -> partial.
    clearExchangeRateCache();
    now += 16 * 60_000;
    failExalted = true;

    const partialMerged = await fetchExchangeRates("Conquerors of Wraeclast", {
      fetchImpl: mockFetch,
      cacheDir: tempDir,
      nowImpl: () => now,
      sleepImpl: async () => {},
    });
    expect(partialMerged.source).toBe("partial");
    expect(partialMerged.chaosPerDivine).toBe(30);
    expect(partialMerged.chaosPerExalted).toBe(0.2); // filled from exchange-stale
    expect(partialMerged.exaltedPerDivine).toBe(150);

    // Within 15s short TTL, cached entry is reused.
    const callsAfterPartial = exaltedCalls;
    now += 10_000;
    const withinShortTtl = await fetchExchangeRates("Conquerors of Wraeclast", {
      fetchImpl: mockFetch,
      cacheDir: tempDir,
      nowImpl: () => now,
      sleepImpl: async () => {},
    });
    expect(withinShortTtl.exaltedPerDivine).toBe(150);
    expect(exaltedCalls).toBe(callsAfterPartial);

    // After 15s retry TTL (not 5-15 min!), it retries and heals back to complete trade2_exchange.
    now += 6_000;
    failExalted = false;
    const healed = await fetchExchangeRates("Conquerors of Wraeclast", {
      fetchImpl: mockFetch,
      cacheDir: tempDir,
      nowImpl: () => now,
      sleepImpl: async () => {},
    });
    expect(healed.source).toBe("trade2_exchange");
    expect(healed.exaltedPerDivine).toBe(100);
    expect(exaltedCalls).toBe(callsAfterPartial + 1);
  });

  it("uses short 15s retry TTL for partial results when no stale record exists", async () => {
    let now = 1_700_000_000_000;
    let failExalted = true;
    let calls = 0;

    const mockFetch: typeof fetch = async (_input, init) => {
      calls++;
      const body = JSON.parse(String(init?.body)) as { query?: { want?: string[] } };
      const want = body.query?.want?.[0];
      if (want === "divine") {
        return makeExchangeResponse("divine", 25);
      }
      if (failExalted) {
        return new Response("upstream error", { status: 500 });
      }
      return makeExchangeResponse("exalted", 0.25);
    };

    const first = await fetchExchangeRates("Conquerors of Wraeclast", {
      fetchImpl: mockFetch,
      cacheDir: tempDir,
      nowImpl: () => now,
      sleepImpl: async () => {},
    });
    expect(first.source).toBe("partial");
    expect(first.exaltedPerDivine).toBeNull();
    const callsAfterFirst = calls;

    // Clears memory cache to verify disk cache TTL is also capped at 15s.
    clearExchangeRateCache();
    now += 16_000;
    failExalted = false;
    const retried = await fetchExchangeRates("Conquerors of Wraeclast", {
      fetchImpl: mockFetch,
      cacheDir: tempDir,
      nowImpl: () => now,
      sleepImpl: async () => {},
    });
    expect(retried.source).toBe("trade2_exchange");
    expect(retried.exaltedPerDivine).toBe(100);
    expect(calls).toBeGreaterThan(callsAfterFirst);
  });
});
