import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { fetchPoeNinjaMeta } from "./fetchers.js";
import { metaSnapshot, metaSnapshotAsync, type SnapshotPeer } from "./snapshot.js";

const dirs: string[] = [];
const tmp = () => {
  const d = mkdtempSync(join(tmpdir(), "exile-snap-"));
  dirs.push(d);
  return d;
};
afterEach(() => dirs.splice(0).forEach((d) => rmSync(d, { recursive: true, force: true })));

const peers: SnapshotPeer[] = [
  { name: "a", level: 90, dps: 1000, ascendancy: ["Deadeye"], slots: { boots: { base_type: "Sandals", evasion: 400, ms: 30, runes: ["Iron Rune"] } } },
  { name: "b", level: 91, dps: 2000, ascendancy: ["Deadeye"], slots: { boots: { base_type: "Sandals", evasion: 482, ms: 35, runes: ["Iron Rune"] } } },
  { name: "c", level: 92, dps: 3000, ascendancy: ["Pathfinder"], slots: { boots: { base_type: "Greaves", evasion: 600, ms: 25 } } },
];
const base = { league: "Conquerors of Wraeclast", class: "Ranger", skill: "Ice Shot", peers };

describe("poe2_meta_snapshot", () => {
  it("saves, gets with consensus, and reports TTL freshness", () => {
    const cache_dir = tmp();
    const t0 = new Date("2026-12-14T00:00:00Z");
    const saved = metaSnapshot({ action: "save", cache_dir, ...base, ttl_hours: 24, now: t0 });
    expect(saved.slug).toBe("conquerors-of-wraeclast-ranger-ice-shot");

    const fresh = metaSnapshot({ action: "get", cache_dir, slug: saved.slug as string, now: new Date("2026-12-14T10:00:00Z") });
    expect(fresh.fresh).toBe(true);
    expect(fresh.age_hours).toBe(10);
    const c = fresh.consensus as any;
    expect(c.ascendancy_pick_rate_pct.Deadeye).toBe(66.7);
    expect(c.slots.boots.base_types).toEqual({ Sandals: 2, Greaves: 1 });
    expect(c.slots.boots.stats.evasion).toEqual({ median: 482, avg: 494, n: 3 });
    expect(c.slots.boots.common_runes[0]).toEqual({ rune: "Iron Rune", count: 2 });

    const stale = metaSnapshot({ action: "get", cache_dir, slug: saved.slug as string, now: new Date("2026-12-16T00:00:00Z") });
    expect(stale.fresh).toBe(false);
  });

  it("compares user gear to peers with percentile lines", () => {
    const cache_dir = tmp();
    metaSnapshot({ action: "save", cache_dir, slug: "ice", ...base });
    const out = metaSnapshot({ action: "compare", cache_dir, slug: "ice", mine: { slots: { boots: { evasion: 723 } }, dps: 2500 } });
    expect(out.lines).toContain("Your boots 723 EV beat 100% of peers; median 482 EV (+241)");
    expect((out.lines as string[]).some((l) => l.startsWith("Your build 2500 DPS beat 67%"))).toBe(true);
  });

  it("lists snapshots and rejects path traversal slugs", () => {
    const cache_dir = tmp();
    expect((metaSnapshot({ action: "list", cache_dir }).snapshots as unknown[]).length).toBe(0);
    metaSnapshot({ action: "save", cache_dir, slug: "ice", ...base });
    const list = metaSnapshot({ action: "list", cache_dir }).snapshots as Array<{ slug: string; peers: number; fresh: boolean }>;
    expect(list).toMatchObject([{ slug: "ice", peers: 3, fresh: true }]);
    expect(() => metaSnapshot({ action: "get", cache_dir, slug: "../evil" })).toThrow(/Invalid snapshot slug/);
    expect(() => metaSnapshot({ action: "save", cache_dir, slug: "a/b", ...base })).toThrow(/Invalid snapshot slug/);
    expect(() => metaSnapshot({ action: "get", cache_dir, slug: "missing" })).toThrow(/No meta snapshot/);
  });

  it("ingests raw poe.ninja character JSON into persistent peer cache and reuses it across snapshots", () => {
    const cache_dir = tmp();
    const ninjaFixture = JSON.parse(readFileSync(new URL("../character/fixtures/ninja-character.json", import.meta.url), "utf8"));
    ninjaFixture.character.equipment.push({
      inventoryId: "Boots",
      rarity: "Rare",
      typeLine: "Sandals",
      properties: [{ name: "Evasion Rating", values: [["520", 0]] }],
      explicitMods: ["30% increased Movement Speed", "+35% to Fire and Cold Resistances", "+60 to maximum Life"],
      runeMods: ["+12% to Lightning Resistance"],
    });

    const ingested = metaSnapshot({
      action: "ingest",
      cache_dir,
      league: "Conquerors of Wraeclast",
      ninja_characters: ninjaFixture,
    });
    expect(ingested.ingested).toBe(1);
    expect(ingested.added).toBe(1);

    const queried = metaSnapshot({ action: "peers", cache_dir, ascendancy: "Deadeye", skill: "Lightning Arrow" });
    expect(queried.count).toBe(1);
    const cachedPeer = (queried.peers as SnapshotPeer[])[0]!;
    expect(cachedPeer.slots?.boots).toMatchObject({
      base_type: "Sandals",
      evasion: 520,
      ms: 30,
      fire_res: 35,
      cold_res: 35,
      light_res: 12,
      life: 60,
    });

    // Save without passing peers[]: auto-populates from peer cache + bundled fallback
    const saved = metaSnapshot({
      action: "save",
      cache_dir,
      league: "Conquerors of Wraeclast",
      ascendancy: "Deadeye",
      skill: "Lightning Arrow",
    });
    expect(saved.peers).toBeGreaterThanOrEqual(1);
    expect((saved.provenance as { auto_populated: boolean; cache_hits: number }).auto_populated).toBe(true);
    expect((saved.provenance as { cache_hits: number }).cache_hits).toBe(1);

    // Ephemeral compare without slug
    const cmp = metaSnapshot({
      action: "compare",
      cache_dir,
      league: "Conquerors of Wraeclast",
      ascendancy: "Deadeye",
      skill: "Lightning Arrow",
      mine: { slots: { boots: { evasion: 600, ms: 35 } } },
    });
    expect(cmp.slug).toBeNull();
    expect(cmp.lines as string[]).toContain("Your boots 600 EV beat 100% of peers; median 520 EV (+80)");
  });

  it("auto-populates via metaSnapshotAsync from live poe2_meta_live and falls back to bundled builds on 403", async () => {
    const cache_dir = tmp();
    const liveFetch: typeof fetch = async (input) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
      if (url.includes("build-index-state")) {
        return new Response(
          JSON.stringify({
            leagueBuilds: [
              {
                leagueName: "Conquerors of Wraeclast",
                leagueUrl: "conquerors",
                total: 500,
                statistics: [{ class: "Ranger", ascendancy: "Deadeye", count: 200, percentage: 40 }],
              },
            ],
          }),
          { status: 200 },
        );
      }
      return new Response(
        JSON.stringify({
          characters: [
            { name: "LiveTop1", class: "Ranger", ascendancy: "Deadeye", level: 98, mainSkill: "Lightning Arrow" },
            { name: "LiveTop2", class: "Ranger", ascendancy: "Deadeye", level: 97, mainSkill: "Lightning Arrow" },
          ],
        }),
        { status: 200 },
      );
    };

    const saved = await metaSnapshotAsync({
      action: "save",
      cache_dir,
      league: "Conquerors of Wraeclast",
      ascendancy: "Deadeye",
      skill: "Lightning Arrow",
      min_peers: 2,
      fetchImpl: liveFetch,
    });
    expect(saved.peers).toBe(2);
    expect((saved.provenance as { sources: Record<string, number>; live_fetched: number }).live_fetched).toBe(2);
    expect((saved.provenance as { sources: Record<string, number> }).sources["poe.ninja-live"]).toBe(2);

    // Subsequent call reuses the persistent peer cache without hitting liveFetch
    let fetchCalled = false;
    const cachedSave = await metaSnapshotAsync({
      action: "save",
      cache_dir,
      slug: "reused-snap",
      league: "Conquerors of Wraeclast",
      ascendancy: "Deadeye",
      skill: "Lightning Arrow",
      min_peers: 2,
      fetchImpl: async () => {
        fetchCalled = true;
        return new Response("Forbidden", { status: 403 });
      },
    });
    expect(fetchCalled).toBe(false);
    expect(cachedSave.peers).toBe(2);
    expect((cachedSave.provenance as { cache_hits: number }).cache_hits).toBe(2);

    // 403 fallback to bundled builds-1.0.json when cache is empty
    const coldDir = tmp();
    const fallbackSave = await metaSnapshotAsync({
      action: "save",
      cache_dir: coldDir,
      league: "Conquerors of Wraeclast",
      ascendancy: "Deadeye",
      fetchImpl: async (input) => {
        const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
        if (url.includes("build-index-state")) {
          return new Response(
            JSON.stringify({
              leagueBuilds: [{ leagueName: "Conquerors of Wraeclast", leagueUrl: "conquerors", total: 500, statistics: [{ class: "Ranger", ascendancy: "Deadeye", count: 200, percentage: 40 }] }],
            }),
            { status: 200 },
          );
        }
        return new Response("Forbidden", { status: 403 });
      },
    });
    expect(fallbackSave.peers).toBeGreaterThan(0);
    expect((fallbackSave.provenance as { bundled_fallback?: number }).bundled_fallback).toBeGreaterThan(0);
  });

  it("fetchPoeNinjaMeta caches live topBuilds into cacheDir", async () => {
    const cacheDir = tmp();
    await fetchPoeNinjaMeta({
      league: "Conquerors of Wraeclast",
      include_top_builds: true,
      cacheDir,
      fetchImpl: async (input) => {
        const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
        if (url.includes("build-index-state")) {
          return new Response(
            JSON.stringify({
              leagueBuilds: [{ leagueName: "Conquerors of Wraeclast", leagueUrl: "conquerors", total: 100, statistics: [{ class: "Ranger", ascendancy: "Deadeye", count: 50, percentage: 50 }] }],
            }),
            { status: 200 },
          );
        }
        return new Response(
          JSON.stringify({ characters: [{ name: "NinjaCached", class: "Ranger", ascendancy: "Deadeye", level: 96, mainSkill: "Ice Shot" }] }),
          { status: 200 },
        );
      },
    });
    const peers = metaSnapshot({ action: "peers", cache_dir: cacheDir, ascendancy: "Deadeye" });
    expect(peers.count).toBe(1);
    expect((peers.peers as SnapshotPeer[])[0]!.name).toBe("NinjaCached");
  });
});
