import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  describeNinjaBuildsSource,
  NINJA_BUILDS_SOURCE,
  NINJA_BUILDS_STALE_AFTER_HOURS,
} from "./ninjaIndex.js";
import { createNinjaClient } from "./ninjaClient.js";

const dirs: string[] = [];
const tmp = () => {
  const d = mkdtempSync(join(tmpdir(), "exile-builds-"));
  dirs.push(d);
  return d;
};
afterEach(() => dirs.splice(0).forEach((d) => rmSync(d, { recursive: true, force: true })));

const okJson = (body: unknown) =>
  new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } });

const INDEX_OK = {
  leagueBuilds: [
    {
      leagueName: "Conquerors of Wraeclast",
      leagueUrl: "conquerors",
      total: 1000,
      statistics: [{ class: "Ranger", ascendancy: "Deadeye", count: 420, percentage: 42 }],
    },
  ],
};

const CHARS_OK = {
  characters: [
    { name: "ExileOne", class: "Ranger", ascendancy: "Deadeye", level: 92, mainSkill: "Lightning Arrow" },
  ],
};

describe("NinjaClient last-good degradation", () => {
  it("serves last-good build-index-state after a Cloudflare 403 and reports source/age", async () => {
    let clock = Date.parse("2026-12-22T00:00:00Z");
    let fail = false;
    const client = createNinjaClient({
      rateLimitPerSec: 0,
      maxRetries: 0,
      lastGoodDir: null,
      now: () => clock,
      fetchImpl: async () => (fail ? new Response("Forbidden", { status: 403 }) : okJson(INDEX_OK)),
    });

    const first = await client.fetchBuildIndexStateWithMeta();
    expect(first.meta.source).toBe("poe.ninja");
    expect(first.meta.stale).toBe(false);
    expect(first.meta.degraded).toBe(false);
    expect(first.data).toEqual(INDEX_OK);

    fail = true;
    clock += 20 * 60_000; // past the 15m TTL so a refresh is attempted
    const degraded = await client.fetchBuildIndexStateWithMeta();
    expect(degraded.data).toEqual(INDEX_OK);
    expect(degraded.meta.source).toBe("poe.ninja_last_good_cache");
    expect(degraded.meta.stale).toBe(true);
    expect(degraded.meta.degraded).toBe(true);
    expect(degraded.meta.cloudflareBlocked).toBe(true);
    expect(degraded.meta.ageMs).toBe(20 * 60_000);
    expect(degraded.meta.degradedReason).toMatch(/403/);
  });

  it("treats a character-overview timeout as degraded last-good instead of hanging", async () => {
    let clock = Date.parse("2026-12-22T00:00:00Z");
    let mode: "ok" | "timeout" = "ok";
    const client = createNinjaClient({
      rateLimitPerSec: 0,
      maxRetries: 0,
      lastGoodDir: null,
      now: () => clock,
      fetchImpl: async () => {
        if (mode === "timeout") {
          const err = new Error("The operation was aborted due to timeout");
          err.name = "TimeoutError";
          throw err;
        }
        return okJson(CHARS_OK);
      },
    });

    const first = await client.fetchCharacterOverviewWithMeta("conquerors");
    expect(first.meta.source).toBe("poe.ninja");

    mode = "timeout";
    clock += 20 * 60_000;
    const degraded = await client.fetchCharacterOverviewWithMeta("conquerors");
    expect(degraded.data).toEqual(CHARS_OK);
    expect(degraded.meta.source).toBe("poe.ninja_last_good_cache");
    expect(degraded.meta.timeout).toBe(true);
    expect(degraded.meta.stale).toBe(true);
    expect(degraded.meta.ageMs).toBe(20 * 60_000);
  });

  it("keeps the Cloudflare-block error when no last-good copy exists", async () => {
    const client = createNinjaClient({
      rateLimitPerSec: 0,
      maxRetries: 0,
      lastGoodDir: null,
      fetchImpl: async () => new Response("Forbidden", { status: 403 }),
    });
    await expect(client.fetchBuildIndexStateWithMeta()).rejects.toMatchObject({
      status: 403,
      isCloudflareBlocked: true,
    });
  });

  it("does not overwrite last-good with an unusable (empty) payload", async () => {
    let clock = 1_000_000;
    let mode: "ok" | "empty" | "down" = "ok";
    const client = createNinjaClient({
      rateLimitPerSec: 0,
      maxRetries: 0,
      lastGoodDir: null,
      now: () => clock,
      fetchImpl: async () => {
        if (mode === "down") return new Response("Service Unavailable", { status: 503 });
        if (mode === "empty") return okJson({ leagueBuilds: [] });
        return okJson(INDEX_OK);
      },
    });

    await client.fetchBuildIndexStateWithMeta();
    mode = "empty";
    clock += 16 * 60_000;
    const empty = await client.fetchBuildIndexStateWithMeta();
    expect(empty.data).toEqual({ leagueBuilds: [] });
    expect(empty.meta.source).toBe("poe.ninja");

    mode = "down";
    clock += 16 * 60_000;
    const degraded = await client.fetchBuildIndexStateWithMeta();
    expect(degraded.meta.source).toBe("poe.ninja_last_good_cache");
    expect(degraded.data).toEqual(INDEX_OK);
  });

  it("persists last-good to disk so a fresh client degrades after a restart", async () => {
    const dir = tmp();
    let clock = 1_000_000;
    const a = createNinjaClient({
      rateLimitPerSec: 0,
      maxRetries: 0,
      lastGoodDir: dir,
      now: () => clock,
      fetchImpl: async () => okJson(INDEX_OK),
    });
    await a.fetchBuildIndexStateWithMeta();

    clock += 3_600_000;
    const b = createNinjaClient({
      rateLimitPerSec: 0,
      maxRetries: 0,
      lastGoodDir: dir,
      now: () => clock,
      fetchImpl: async () => new Response("Service Unavailable", { status: 503 }),
    });
    const res = await b.fetchBuildIndexStateWithMeta();
    expect(res.meta.source).toBe("poe.ninja_last_good_cache");
    expect(res.meta.ageMs).toBe(3_600_000);
    expect(res.data).toEqual(INDEX_OK);
  });

  it("honours lastGoodTtlMs and stops degrading once expired", async () => {
    let clock = 1_000_000;
    let fail = false;
    const client = createNinjaClient({
      rateLimitPerSec: 0,
      maxRetries: 0,
      lastGoodTtlMs: 60_000,
      lastGoodDir: null,
      now: () => clock,
      fetchImpl: async () => (fail ? new Response("Forbidden", { status: 403 }) : okJson(INDEX_OK)),
    });
    await client.fetchBuildIndexStateWithMeta();
    fail = true;
    clock += 20 * 60_000; // past the 15m cache TTL and the 60s last-good TTL
    await expect(client.fetchBuildIndexStateWithMeta()).rejects.toMatchObject({ status: 403 });
  });
});

describe("describeNinjaBuildsSource", () => {
  const now = Date.parse("2026-12-22T12:00:00Z");

  it("reports a fresh local snapshot as non-stale", () => {
    const fresh = describeNinjaBuildsSource(
      { count: 10, updatedAt: new Date(now - 3_600_000).toISOString() },
      { status: "not_modified" },
      now,
    );
    expect(fresh.source).toBe(NINJA_BUILDS_SOURCE);
    expect(fresh.stale).toBe(false);
    expect(fresh.degraded).toBe(false);
    expect(fresh.age).toBe("1h");
    expect(fresh.degraded_note).toBeUndefined();
  });

  it("flags an old snapshot as stale and notes a failed sync", () => {
    const stale = describeNinjaBuildsSource(
      { count: 10, updatedAt: new Date(now - 36 * 3_600_000).toISOString() },
      { status: "unavailable", error: "HTTP 500" },
      now,
    );
    expect(NINJA_BUILDS_STALE_AFTER_HOURS).toBe(24);
    expect(stale.stale).toBe(true);
    expect(stale.degraded).toBe(true);
    expect(stale.age).toBe("36h");
    expect(stale.degraded_note).toMatch(/sync failed \(HTTP 500\)/);
    expect(stale.degraded_note).toMatch(/36h old/);
    expect(stale.degraded_note).toMatch(/threshold 24h/);
  });

  it("flags an empty store and a missing sync timestamp", () => {
    const empty = describeNinjaBuildsSource({ count: 0, updatedAt: "" }, undefined, now);
    expect(empty.stale).toBe(true);
    expect(empty.fetched_at).toBeNull();
    expect(empty.degraded_note).toMatch(/no indexed builds/);

    const noTime = describeNinjaBuildsSource({ count: 5, updatedAt: "" }, undefined, now);
    expect(noTime.stale).toBe(true);
    expect(noTime.degraded_note).toMatch(/no recorded sync time/);
  });
});
