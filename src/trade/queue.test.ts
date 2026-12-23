import { createConnection } from "node:net";
import { mkdtempSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  readTrade2DiskCache,
  withTrade2AdvisoryLockSync,
  writeTrade2DiskCache,
} from "./diskCache.js";
import {
  clearExchangeRateCache,
  fetchDirectExPerDivine,
  fetchExchangeRates,
} from "./exchange.js";
import {
  reportIpcHeaders,
  requestIpcSlot,
  resolveTrade2IpcSocketPath,
  startTrade2IpcBroker,
  stopTrade2IpcBroker,
} from "./ipcBroker.js";
import { clearTrade2LeaguesCache, fetchTrade2Leagues } from "./leagues.js";
import {
  acquireTrade2QueueTurn,
  getTrade2QueueStatus,
  resetTrade2QueueState,
  TRADE2_QUEUE_AGING_MS,
} from "./queue.js";
import {
  CLOUDFLARE_CIRCUIT_COOLDOWN_MS,
  estimateWaitMs,
  getPolicyRateStateSnapshot,
  getTrade2CloudflareCircuit,
  nextPolicyRequestSeq,
  parseRateLimitHeaders,
  updateRateState,
} from "./rateLimiter.js";
import {
  clearTrade2SearchCache,
  fetchTrade2WithRateLimit,
  getTrade2QueueStatus as getSearchQueueStatus,
  getTradeRateLimitStats,
  resetTrade2RateLimitState,
  searchTrade2,
  Trade2RequestError,
  Trade2SoftTimeoutError,
} from "./search.js";
import {
  getTrade2SessionCookie,
  invalidateTrade2SessionCache,
  isTrade2SessionMarkedInvalid,
  markTrade2SessionInvalid,
  TRADE2_SESSION_NEGATIVE_TTL_MS,
} from "./session.js";

let tempDir: string;

beforeEach(() => {
  tempDir = mkdtempSync(join(tmpdir(), "exile-mcp-queue-test-"));
  clearTrade2SearchCache();
  clearExchangeRateCache();
  clearTrade2LeaguesCache();
  resetTrade2RateLimitState();
  invalidateTrade2SessionCache();
});

afterEach(async () => {
  await stopTrade2IpcBroker();
  clearTrade2SearchCache();
  clearExchangeRateCache();
  clearTrade2LeaguesCache();
  resetTrade2RateLimitState();
  invalidateTrade2SessionCache();
  rmSync(tempDir, { recursive: true, force: true });
});

describe("trade2 rateLimiter: monotonic cooldown, seq guard, dynamic rules, cloudflare circuit", () => {
  it("prevents an out-of-order 200 OK from clobbering an active 429 cooldown or newer tier headers", () => {
    const policy = "trade-search-request-limit";
    const t0 = 1_700_000_000_000;

    // Request 1 dispatched first, Request 2 dispatched second
    const seq1 = nextPolicyRequestSeq(policy);
    const seq2 = nextPolicyRequestSeq(policy);
    expect(seq2).toBeGreaterThan(seq1);

    // Request 2 finishes FIRST with 429 + 30s Retry-After and tighter headers (2:10:60)
    updateRateState(
      policy,
      new Headers({
        "retry-after": "30",
        "x-rate-limit-rules": "Ip",
        "x-rate-limit-ip": "2:10:60",
        "x-rate-limit-ip-state": "2:10:30",
      }),
      t0,
      25_000,
      429,
      null,
      seq2,
    );

    const after429 = getPolicyRateStateSnapshot(policy)!;
    expect(after429.blockedUntilMs).toBe(t0 + 30_000);
    expect(after429.tiers[0]?.maxHits).toBe(2);

    // Request 1 arrives LATE (out of order) with 200 OK and looser headers (10:10:0)
    updateRateState(
      policy,
      new Headers({
        "x-rate-limit-rules": "Ip",
        "x-rate-limit-ip": "10:10:0",
        "x-rate-limit-ip-state": "1:10:0",
      }),
      t0 + 500,
      25_000,
      200,
      null,
      seq1,
    );

    const afterStale200 = getPolicyRateStateSnapshot(policy)!;
    // Cooldown MUST remain at t0 + 30_000 (monotonic) and tiers MUST stay at 2:10:60 (seq guard)
    expect(afterStale200.blockedUntilMs).toBe(t0 + 30_000);
    expect(afterStale200.tiers[0]?.maxHits).toBe(2);
    expect(estimateWaitMs(policy, t0 + 1_000).waitMs).toBe(29_000);
  });

  it("parses ALL rules dynamically from X-Rate-Limit-Rules including custom rule names", () => {
    const parsed = parseRateLimitHeaders(
      new Headers({
        "x-rate-limit-policy": "custom-policy",
        "x-rate-limit-rules": "Ip, Account, Guild",
        "x-rate-limit-ip": "5:10:60",
        "x-rate-limit-ip-state": "1:10:0",
        "x-rate-limit-account": "10:60:120",
        "x-rate-limit-account-state": "3:60:0",
        "x-rate-limit-guild": "2:5:30",
        "x-rate-limit-guild-state": "2:5:0",
      }),
      1_000_000,
    );

    expect(parsed.policy).toBe("custom-policy");
    expect(parsed.rules).toEqual(["Ip", "Account", "Guild"]);
    expect(parsed.buckets).toHaveLength(3);
    expect(parsed.buckets[2]?.rule).toBe("Guild");
    expect(parsed.blockedUntilMs).toBe(1_005_000);
  });

  it("fails closed for 5 minutes after a Cloudflare 403 challenge", async () => {
    let calls = 0;
    const now = 1_700_000_000_000;
    const cfFetch: typeof fetch = async () => {
      calls++;
      return new Response("<html><title>Just a moment...</title></html>", {
        status: 403,
        headers: { "cf-mitigated": "challenge", "content-type": "text/html" },
      });
    };

    await expect(
      fetchTrade2WithRateLimit(
        "https://www.pathofexile.com/api/trade2/search/poe2/Standard",
        { method: "POST", body: "{}" },
        "trade-search",
        "https://www.pathofexile.com/trade2/search/poe2/Standard",
        { fetchImpl: cfFetch, nowImpl: () => now, sleepImpl: async () => {}, maxRetries: 1, maxWaitMs: 7_000 },
      ),
    ).rejects.toMatchObject({ code: "cloudflare_blocked" });

    expect(calls).toBe(1);
    const circuit = getTrade2CloudflareCircuit("trade-search-request-limit", now);
    expect(circuit?.openUntilMs).toBe(now + CLOUDFLARE_CIRCUIT_COOLDOWN_MS);

    // Subsequent call within 5 minutes fails closed immediately with 0 network calls
    await expect(
      fetchTrade2WithRateLimit(
        "https://www.pathofexile.com/api/trade2/search/poe2/Standard",
        { method: "POST", body: "{}" },
        "trade-search",
        "https://www.pathofexile.com/trade2/search/poe2/Standard",
        { fetchImpl: cfFetch, nowImpl: () => now + 60_000, sleepImpl: async () => {}, maxRetries: 1, maxWaitMs: 7_000 },
      ),
    ).rejects.toMatchObject({ code: "cloudflare_blocked" });
    expect(calls).toBe(1);
  });
});

describe("trade2 queue: cold-start single-flight probe, priority preemption, aging, and abort", () => {
  it("gates unseen policies to a single-flight probe until Response 1 teaches actual headers", async () => {
    const policy = "trade-unseen-probe-policy";
    let inFlight = 0;
    let maxConcurrentDuringProbe = 0;
    let callCount = 0;
    let releaseFirst!: () => void;
    let markFirstStarted!: () => void;
    const waitFirstStarted = new Promise<void>((r) => {
      markFirstStarted = r;
    });
    const gateFirst = new Promise<void>((r) => {
      releaseFirst = r;
    });

    const probeFetch: typeof fetch = async () => {
      callCount++;
      inFlight++;
      maxConcurrentDuringProbe = Math.max(maxConcurrentDuringProbe, inFlight);
      if (callCount === 1) {
        markFirstStarted();
        await gateFirst;
      }
      inFlight--;
      return new Response(JSON.stringify({ ok: true }), {
        status: 200,
        headers: {
          "x-rate-limit-policy": policy,
          "x-rate-limit-rules": "Ip",
          "x-rate-limit-ip": "10:10:60",
          "x-rate-limit-ip-state": `${callCount}:10:0`,
        },
      });
    };

    const p1 = fetchTrade2WithRateLimit(
      "https://www.pathofexile.com/api/trade2/data/test",
      { method: "GET" },
      policy,
      "https://www.pathofexile.com/trade2",
      { fetchImpl: probeFetch, sleepImpl: async () => {}, nowImpl: Date.now, maxRetries: 0, maxWaitMs: 5_000 },
    );
    const p2 = fetchTrade2WithRateLimit(
      "https://www.pathofexile.com/api/trade2/data/test",
      { method: "GET" },
      policy,
      "https://www.pathofexile.com/trade2",
      { fetchImpl: probeFetch, sleepImpl: async () => {}, nowImpl: Date.now, maxRetries: 0, maxWaitMs: 5_000 },
    );

    await waitFirstStarted;
    await new Promise((r) => setTimeout(r, 15));
    // While Response 1 is still in flight, Request 2 MUST still be queued behind the probe gate
    expect(callCount).toBe(1);
    expect(getSearchQueueStatus(policy).policies[policy]?.probeInFlight).toBe(true);
    expect(getSearchQueueStatus(policy).policies[policy]?.depth).toBe(1);

    releaseFirst();
    await Promise.all([p1, p2]);
    expect(maxConcurrentDuringProbe).toBe(1);
    expect(callCount).toBe(2);
  });

  it("lets P0 interactive requests preempt waiting P3 batch requests, and ages starved P3 tickets after 15s", async () => {
    const policy = "trade-priority-policy";
    let now = 1_700_000_000_000;
    const order: string[] = [];

    // Occupy the single probe slot so subsequent tickets queue up
    const holder = await acquireTrade2QueueTurn({ policyKey: policy, lane: "P0", nowImpl: () => now });

    const p3 = acquireTrade2QueueTurn({ policyKey: policy, lane: "P3", nowImpl: () => now }).then((h) => {
      order.push("P3");
      h.releaseComplete();
    });
    const p2 = acquireTrade2QueueTurn({ policyKey: policy, lane: "P2", nowImpl: () => now }).then((h) => {
      order.push("P2");
      h.releaseComplete();
    });
    const p0 = acquireTrade2QueueTurn({ policyKey: policy, lane: "P0", nowImpl: () => now }).then((h) => {
      order.push("P0");
      h.releaseComplete();
    });

    const status = getTrade2QueueStatus(policy, now);
    expect(status.policies[policy]?.byLane).toEqual({ P0: 1, P1: 0, P2: 1, P3: 1 });

    // Release holder sequentially; P0 must preempt P2 and P3
    holder.releaseComplete();
    await Promise.all([p0, p2, p3]);
    expect(order).toEqual(["P0", "P2", "P3"]);

    // Anti-starvation aging: a P3 ticket waiting 3 * 15s = 45s promotes to P0 rank and beats a fresh P1 ticket
    resetTrade2QueueState();
    const agedOrder: string[] = [];
    const holder2 = await acquireTrade2QueueTurn({ policyKey: policy, lane: "P0", nowImpl: () => now });
    const oldP3 = acquireTrade2QueueTurn({ policyKey: policy, lane: "P3", nowImpl: () => now }).then((h) => {
      agedOrder.push("old-P3");
      h.releaseComplete();
    });
    now += TRADE2_QUEUE_AGING_MS * 3;
    const freshP1 = acquireTrade2QueueTurn({ policyKey: policy, lane: "P1", nowImpl: () => now }).then((h) => {
      agedOrder.push("fresh-P1");
      h.releaseComplete();
    });

    holder2.releaseComplete();
    await Promise.all([oldP3, freshP1]);
    expect(agedOrder).toEqual(["old-P3", "fresh-P1"]);
  });

  it("aborts underlying fetch immediately when softTimeoutMs fires", async () => {
    let sawAbort = false;
    const slowFetch: typeof fetch = async (_input, init) => {
      return new Promise<Response>((_resolve, reject) => {
        const sig = init?.signal;
        if (sig?.aborted) {
          sawAbort = true;
          reject(new Error("aborted"));
          return;
        }
        sig?.addEventListener("abort", () => {
          sawAbort = true;
          reject(new Error("aborted"));
        });
      });
    };

    const err = await searchTrade2(
      { base_type: "Gold Ring" },
      {
        fetchImpl: slowFetch,
        softTimeoutMs: 40,
        sleepImpl: async () => {},
        bypassCache: true,
        noCache: true,
      },
    ).catch((e: unknown) => e);

    expect(err).toBeInstanceOf(Trade2SoftTimeoutError);
    expect(sawAbort).toBe(true);
  });

  it("cancels queued tickets immediately on AbortSignal without sending a request", async () => {
    const policy = "trade-abort-queue-policy";
    const holder = await acquireTrade2QueueTurn({ policyKey: policy, lane: "P0" });
    const ac = new AbortController();
    const pending = acquireTrade2QueueTurn({ policyKey: policy, lane: "P3", signal: ac.signal });
    expect(getTrade2QueueStatus(policy).totalDepth).toBe(1);

    ac.abort(new Error("superseded"));
    await expect(pending).rejects.toThrow(/superseded/);
    expect(getTrade2QueueStatus(policy).totalDepth).toBe(0);
    holder.releaseComplete();
  });

  it("attaches queue metadata on Trade2RequestError and queue status on getTradeRateLimitStats", async () => {
    const err = (await fetchTrade2WithRateLimit(
      "https://www.pathofexile.com/api/trade2/search/poe2/Standard",
      { method: "POST", body: "{}" },
      "trade-search",
      "https://www.pathofexile.com/trade2/search/poe2/Standard",
      {
        fetchImpl: async () =>
          new Response(JSON.stringify({ error: { message: "Rate limit" } }), {
            status: 429,
            headers: { "retry-after": "30" },
          }),
        sleepImpl: async () => {},
        nowImpl: () => 1_700_000_000_000,
        maxRetries: 0,
        maxWaitMs: 5_000,
        priority: "P3",
      },
    ).catch((e: unknown) => e)) as Trade2RequestError;

    expect(err).toBeInstanceOf(Trade2RequestError);
    expect(err.queue).toMatchObject({ lane: "P3", circuit: "rate_limit_penalty" });
    expect(err.details.queue?.etaMs).toBe(30_000);
    expect(getTradeRateLimitStats().queue).toBeDefined();
  });
});

describe("trade2 session: negative cache on 401/403 and cacheKey isolation", () => {
  it("negative-caches rejected POESESSID for 10 minutes and never poisons signedIn:true cache slot", async () => {
    const prevSess = process.env.EXILE_MCP_POESESSID;
    let now = 1_700_000_000_000;
    try {
      process.env.EXILE_MCP_POESESSID = "valid_session_token_123456";
      expect(getTrade2SessionCookie({ nowImpl: () => now })).toBe("POESESSID=valid_session_token_123456");

      let sawCookieCount = 0;
      let searchCalls = 0;
      const mockFetch: typeof fetch = async (input, init) => {
        const url = String(input);
        const cookie = new Headers(init?.headers).get("cookie");
        if (cookie) sawCookieCount++;
        if (url.includes("/api/trade2/search/")) {
          searchCalls++;
          if (cookie) {
            return new Response(JSON.stringify({ error: { message: "Unauthorized" } }), { status: 401 });
          }
          return new Response(JSON.stringify({ id: "QANON", total: 1, result: ["item-anon"] }), { status: 200 });
        }
        return new Response(
          JSON.stringify({
            result: [{ id: "item-anon", listing: { price: { amount: 1, currency: "exalted" } }, item: { baseType: "Gold Ring" } }],
          }),
          { status: 200 },
        );
      };

      const first = await searchTrade2(
        { base_type: "Gold Ring", limit: 1 },
        { fetchImpl: mockFetch, cacheDir: tempDir, nowImpl: () => now, sleepImpl: async () => {} },
      );
      expect(first.warnings.some((w) => /expired or invalid/i.test(w))).toBe(true);
      expect(isTrade2SessionMarkedInvalid(undefined, now)).toBe(true);
      expect(getTrade2SessionCookie({ nowImpl: () => now })).toBeNull();
      expect(sawCookieCount).toBe(1);
      expect(searchCalls).toBe(2);

      // Re-reading under the negative cache runs anonymously (served from anonymous cache slot, NO cookie sent)
      const second = await searchTrade2(
        { base_type: "Gold Ring", limit: 1 },
        { fetchImpl: mockFetch, cacheDir: tempDir, nowImpl: () => now, sleepImpl: async () => {} },
      );
      expect(second.provenance.cached).toBe(true);
      expect(sawCookieCount).toBe(1);

      // After 10m negative cache expires, a fresh signed-in lookup MUST miss (not poisoned by anonymous fallback!)
      now += TRADE2_SESSION_NEGATIVE_TTL_MS + 1_000;
      expect(getTrade2SessionCookie({ nowImpl: () => now })).toBe("POESESSID=valid_session_token_123456");

      // Simulate valid session returning a distinct result
      const signedInFetch: typeof fetch = async (input, init) => {
        const url = String(input);
        expect(new Headers(init?.headers).get("cookie")).toBe("POESESSID=valid_session_token_123456");
        if (url.includes("/api/trade2/search/")) {
          return new Response(JSON.stringify({ id: "QSIGNED", total: 1, result: ["item-signed"] }), { status: 200 });
        }
        return new Response(
          JSON.stringify({
            result: [{ id: "item-signed", listing: { price: { amount: 9, currency: "divine" } }, item: { baseType: "Gold Ring" } }],
          }),
          { status: 200 },
        );
      };

      const third = await searchTrade2(
        { base_type: "Gold Ring", limit: 1 },
        { fetchImpl: signedInFetch, cacheDir: tempDir, nowImpl: () => now, sleepImpl: async () => {} },
      );
      expect(third.provenance.cached).toBe(false);
      expect(third.items[0]?.id).toBe("item-signed");

      // Explicit markTrade2SessionInvalid / invalidateTrade2SessionCache clears negative cache
      markTrade2SessionInvalid("POESESSID=valid_session_token_123456", now);
      expect(getTrade2SessionCookie({ nowImpl: () => now })).toBeNull();
      invalidateTrade2SessionCache();
      expect(getTrade2SessionCookie({ nowImpl: () => now })).toBe("POESESSID=valid_session_token_123456");
    } finally {
      if (prevSess !== undefined) process.env.EXILE_MCP_POESESSID = prevSess;
      else delete process.env.EXILE_MCP_POESESSID;
    }
  });
});

describe("trade2 namespaced disk cache and advisory lockfile", () => {
  it("prevents fetch-item churn from evicting data-stats or exchange entries", () => {
    let now = 1_700_000_000_000;
    const opts = { cacheDir: tempDir, nowImpl: () => now };

    writeTrade2DiskCache("data-stats", "trade2-stats-v1", { stats: true }, 86_400_000, opts);
    writeTrade2DiskCache("exchange", "conquerors", { chaosPerDivine: 20 }, 900_000, opts);

    // Churn 10 fetch-item entries with a tight maxEntries cap of 3
    for (let i = 0; i < 10; i++) {
      now += 10;
      writeTrade2DiskCache("fetch-item", `id-${i}`, { id: i }, 600_000, { ...opts, maxEntries: 3 });
    }

    expect(readTrade2DiskCache("data-stats", "trade2-stats-v1", opts)).toEqual({ stats: true });
    expect(readTrade2DiskCache("exchange", "conquerors", opts)).toEqual({ chaosPerDivine: 20 });
    expect(readTrade2DiskCache("fetch-item", "id-0", opts)).toBeNull();
    expect(readTrade2DiskCache("fetch-item", "id-9", opts)).toEqual({ id: 9 });
  });

  it("takes over stale advisory lockfiles older than 5 seconds", () => {
    const lockPath = join(tempDir, "rate-limit-state.lock");
    writeFileSync(lockPath, JSON.stringify({ pid: 99999, ts: 1000 }), "utf8");
    const staleDate = new Date(Date.now() - 10_000);
    utimesSync(lockPath, staleDate, staleDate);

    const result = withTrade2AdvisoryLockSync(lockPath, () => "acquired", { staleMs: 5_000, maxWaitMs: 50 });
    expect(result).toBe("acquired");
  });
});

describe("trade2 IPC broker coordination", () => {
  it("stays disabled under VITEST unless an explicit socketPath is passed", () => {
    expect(resolveTrade2IpcSocketPath()).toBeNull();
    const explicit =
      process.platform === "win32"
        ? `\\\\.\\pipe\\exile-mcp-test-${process.pid}-${Date.now()}`
        : join(tempDir, "trade2-test.sock");
    expect(resolveTrade2IpcSocketPath(explicit)).toBe(explicit);
  });

  it("coordinates rate-limit state over IPC socket/pipe without transmitting POESESSID", async () => {
    const socketPath =
      process.platform === "win32"
        ? `\\\\.\\pipe\\exile-mcp-test-${process.pid}-${Date.now()}`
        : join(tempDir, "trade2-broker.sock");
    const now = 1_700_000_000_000;
    const broker = await startTrade2IpcBroker({ socketPath, nowImpl: () => now });
    expect(broker).not.toBeNull();

    // Verify wire protocol directly with a raw net client (as a second process would)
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

    const acquire1 = await sendRaw({ op: "acquire", id: 1, policy: "trade-search", lane: "P0", maxWaitMs: 7_000 });
    expect(acquire1.ok).toBe(true);
    expect(acquire1.waitMs).toBe(0);

    // Report a 429 cooldown from client process
    const report = await sendRaw({
      op: "report",
      id: 2,
      policy: "trade-search",
      status: 429,
      blockedUntilMs: now + 12_000,
      updatedAtMs: now,
    });
    expect(report.ok).toBe(true);

    // Second acquire immediately sees the brokered cooldown
    const acquire2 = await sendRaw({ op: "acquire", id: 3, policy: "trade-search", lane: "P3", maxWaitMs: 7_000 });
    expect(acquire2.ok).toBe(true);
    expect(acquire2.waitMs).toBe(12_000);
    expect(acquire2.circuit).toBe("rate_limit_penalty");

    // Helper functions return null/false cleanly when called from broker's own host process (no self-loop)
    expect(await requestIpcSlot({ policy: "trade-search", maxWaitMs: 1_000, socketPath })).toBeNull();
    expect(
      await reportIpcHeaders({ policy: "trade-search", status: 200, blockedUntilMs: 0, updatedAtMs: now, socketPath }),
    ).toBe(false);

    // Verify no secret leaked in status payload
    const status = await sendRaw({ op: "status", id: 4, policy: "trade-search" });
    expect(JSON.stringify(status)).not.toContain("POESESSID");
  });
});

describe("trade2 leagues & exchange upgrades", () => {
  it("caches /data/leagues for 24h on disk and falls back to DEFAULT_POE2_LEAGUE on failure", async () => {
    let calls = 0;
    const leaguesFetch: typeof fetch = async () => {
      calls++;
      return new Response(
        JSON.stringify({
          result: [
            { id: "Conquerors of Wraeclast", realm: "poe2", text: "Conquerors of Wraeclast" },
            { id: "Standard", realm: "pc", text: "Standard" },
          ],
        }),
        { status: 200 },
      );
    };

    const first = await fetchTrade2Leagues({ fetchImpl: leaguesFetch, cacheDir: tempDir, sleepImpl: async () => {} });
    expect(first).toEqual([{ id: "Conquerors of Wraeclast", realm: "poe2", text: "Conquerors of Wraeclast" }]);
    expect(calls).toBe(1);

    clearTrade2LeaguesCache();
    const fromDisk = await fetchTrade2Leagues({ fetchImpl: leaguesFetch, cacheDir: tempDir, sleepImpl: async () => {} });
    expect(fromDisk).toEqual(first);
    expect(calls).toBe(1);

    clearTrade2LeaguesCache();
    const fallback = await fetchTrade2Leagues({
      fetchImpl: async () => new Response("error", { status: 500 }),
      noCache: true,
      sleepImpl: async () => {},
    });
    expect(fallback.length).toBe(1);
    expect(fallback[0]?.id).toBeTruthy();
  });

  it("coalesces concurrent exchange requests, honors noCache, and exports fetchDirectExPerDivine", async () => {
    let calls = 0;
    const mockFetch: typeof fetch = async (_input, init) => {
      calls++;
      await new Promise((r) => setTimeout(r, 10));
      const body = JSON.parse(String(init?.body)) as { query?: { have?: string[]; want?: string[] } };
      const have = body.query?.have?.[0] ?? "chaos";
      const want = body.query?.want?.[0] ?? "divine";
      const amount = have === "exalted" ? 120 : want === "divine" ? 20 : 0.2;
      return new Response(
        JSON.stringify({
          result: {
            r1: {
              listing: {
                offers: [{ exchange: { currency: have, amount }, item: { currency: want, amount: 1 } }],
              },
            },
          },
        }),
        { status: 200 },
      );
    };

    const [a, b] = await Promise.all([
      fetchExchangeRates("Conquerors of Wraeclast", { fetchImpl: mockFetch, cacheDir: tempDir, sleepImpl: async () => {} }),
      fetchExchangeRates("Conquerors of Wraeclast", { fetchImpl: mockFetch, cacheDir: tempDir, sleepImpl: async () => {} }),
    ]);
    expect(a.exaltedPerDivine).toBe(100);
    expect(b.exaltedPerDivine).toBe(100);
    expect(calls).toBe(2);

    // noCache bypasses both read and write
    await fetchExchangeRates("Conquerors of Wraeclast", {
      fetchImpl: mockFetch,
      noCache: true,
      sleepImpl: async () => {},
    });
    expect(calls).toBe(4);

    // fetchDirectExPerDivine works standalone
    const direct = await fetchDirectExPerDivine("Conquerors of Wraeclast", {
      fetchImpl: mockFetch,
      sleepImpl: async () => {},
    });
    expect(direct).toBe(120);
  });
});
