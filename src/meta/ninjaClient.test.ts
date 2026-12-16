import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { fetchPoeNinjaMeta } from "./fetchers.js";
import {
  createNinjaClient,
  NINJA_CHARACTER_TTL_MS,
  NINJA_INDEX_TTL_MS,
  NinjaHttpError,
  parseRetryAfterMs,
} from "./ninjaClient.js";
import { upsertCachedPeers } from "./peerCache.js";

const dirs: string[] = [];
const tmp = () => {
  const d = mkdtempSync(join(tmpdir(), "exile-ninja-"));
  dirs.push(d);
  return d;
};
afterEach(() => dirs.splice(0).forEach((d) => rmSync(d, { recursive: true, force: true })));

describe("NinjaClient resilience", () => {
  it("enforces per-host 2 req/s rate limit spacing", async () => {
    let clock = 10_000;
    const sleeps: number[] = [];
    const client = createNinjaClient({
      rateLimitPerSec: 2,
      now: () => clock,
      sleep: async (ms) => {
        sleeps.push(ms);
        clock += ms;
      },
      fetchImpl: async () => new Response(JSON.stringify({ ok: true }), { status: 200 }),
    });

    await client.getJson("https://poe.ninja/poe2/api/data/a");
    await client.getJson("https://poe.ninja/poe2/api/data/b");
    await client.getJson("https://poe.ninja/poe2/api/data/c");

    expect(sleeps).toEqual([500, 500]);
  });

  it("retries HTTP 429 honoring Retry-After (numeric seconds & HTTP-date)", async () => {
    let clock = Date.parse("2026-12-16T00:00:00Z");
    const sleeps: number[] = [];
    let attempts = 0;

    expect(parseRetryAfterMs("3", clock, 1000, 30_000)).toBe(3000);
    expect(parseRetryAfterMs("Wed, 16 Dec 2026 00:00:05 GMT", clock, 1000, 30_000)).toBe(5000);

    const client = createNinjaClient({
      rateLimitPerSec: 0,
      maxRetries: 2,
      now: () => clock,
      sleep: async (ms) => {
        sleeps.push(ms);
        clock += ms;
      },
      fetchImpl: async () => {
        attempts++;
        if (attempts === 1) {
          return new Response("Too Many Requests", { status: 429, headers: { "Retry-After": "2" } });
        }
        return new Response(JSON.stringify({ leagueBuilds: [] }), { status: 200 });
      },
    });

    const data = await client.fetchBuildIndexState();
    expect(data).toEqual({ leagueBuilds: [] });
    expect(attempts).toBe(2);
    expect(sleeps).toEqual([2000]);
  });

  it("coalesces concurrent in-flight requests to the same URL", async () => {
    let fetchCalls = 0;
    let resolveFetch!: (r: Response) => void;
    const client = createNinjaClient({
      rateLimitPerSec: 0,
      fetchImpl: () => {
        fetchCalls++;
        return new Promise<Response>((r) => {
          resolveFetch = r;
        });
      },
    });

    const p1 = client.fetchBuildIndexState();
    const p2 = client.fetchBuildIndexState();
    const p3 = client.fetchBuildIndexState();
    await Promise.resolve();
    resolveFetch(new Response(JSON.stringify({ leagueBuilds: [{ leagueName: "Standard" }] }), { status: 200 }));

    const [r1, r2, r3] = await Promise.all([p1, p2, p3]);
    expect(fetchCalls).toBe(1);
    expect(r1).toEqual(r2);
    expect(r2).toEqual(r3);
  });

  it("caches responses by TTL (15m index / 24h character snapshots)", async () => {
    let clock = 1_000_000;
    let calls = 0;
    const client = createNinjaClient({
      rateLimitPerSec: 0,
      now: () => clock,
      fetchImpl: async (input) => {
        calls++;
        return new Response(JSON.stringify({ call: calls, url: String(input) }), { status: 200 });
      },
    });

    const idx1 = await client.fetchBuildIndexState();
    clock += NINJA_INDEX_TTL_MS - 1000;
    const idx2 = await client.fetchBuildIndexState();
    expect(idx2).toEqual(idx1);
    expect(calls).toBe(1);

    clock += 2000; // past 15m TTL
    const idx3 = await client.fetchBuildIndexState();
    expect(idx3).not.toEqual(idx1);
    expect(calls).toBe(2);

    const charUrl = "https://poe.ninja/poe2/api/data/character-snapshot?name=Test";
    const c1 = await client.getJson<{ call: number }>(charUrl);
    clock += NINJA_CHARACTER_TTL_MS - 1000;
    const c2 = await client.getJson<{ call: number }>(charUrl);
    expect(c2.call).toBe(c1.call);
    expect(calls).toBe(3);

    clock += 2000; // past 24h TTL
    const c3 = await client.getJson<{ call: number }>(charUrl);
    expect(c3.call).toBe(4);
  });

  it("strictly refuses /api/protected/characters without CF bypass and parses version/snapshotName", async () => {
    let called = false;
    const client = createNinjaClient({
      rateLimitPerSec: 0,
      fetchImpl: async () => {
        called = true;
        return new Response("{}", { status: 200 });
      },
    });
    await expect(client.getJson("https://poe.ninja/poe2/api/protected/characters/acct/name")).rejects.toBeInstanceOf(
      NinjaHttpError,
    );
    expect(called).toBe(false);

    // Parses version + snapshotName from build-index-state and degrades to cached peers on 403
    const cacheDir = tmp();
    upsertCachedPeers(
      [
        {
          name: "CachedDeadeye",
          level: 96,
          league: "Conquerors of Wraeclast",
          className: "Ranger",
          ascendancy: ["Deadeye"],
          skill: "Lightning Arrow",
          source: "poe.ninja-json",
        },
      ],
      { cacheDir },
    );

    const res = await fetchPoeNinjaMeta({
      league: "Conquerors of Wraeclast",
      ascendancy: "Deadeye",
      include_top_builds: true,
      cacheDir,
      fetchImpl: async (input) => {
        const url = String(input);
        if (url.includes("build-index-state")) {
          return new Response(
            JSON.stringify({
              leagueBuilds: [
                {
                  leagueName: "Conquerors of Wraeclast",
                  leagueUrl: "conquerors",
                  version: "0.4.0",
                  snapshotName: "2026-12-16-00",
                  total: 1200,
                  statistics: [{ class: "Ranger", ascendancy: "Deadeye", count: 600, percentage: 50 }],
                },
              ],
            }),
            { status: 200 },
          );
        }
        return new Response("Forbidden", { status: 403 });
      },
    });

    expect(res.version).toBe("0.4.0");
    expect(res.snapshotName).toBe("2026-12-16-00");
    expect(res.allLeagues[0]).toMatchObject({ version: "0.4.0", snapshotName: "2026-12-16-00" });
    expect(res.buildsSource).toBe("cached_peers_fallback");
    expect(res.topBuilds?.[0]?.title).toBe("CachedDeadeye");
  });
});
