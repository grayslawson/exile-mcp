import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { fetchPoeNinjaMeta } from "./fetchers.js";
import { ninjaJsonToPeer, peerCacheDir, peerShardFile, queryCachedPeers, upsertCachedPeers } from "./peerCache.js";
import {
  compareBuildToPeers,
  metaSnapshot,
  metaSnapshotAsync,
  type PeerComparisonReport,
  type SnapshotPeer,
} from "./snapshot.js";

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

  it("extracts rich PeerCharacter v2 fields and never mistakes runes/soul cores for detectedSkill", () => {
    const richNinja = {
      character: {
        name: "RichDeadeye",
        league: "Conquerors of Wraeclast",
        class: "Ranger",
        ascendancy: "Deadeye",
        level: 96,
        stats: { CombinedDPS: 420_000, TotalEHP: 48_000, Spirit: 120, Life: 2450 },
        passives: { hashes: [58814, 21336, 4313] },
        equipment: [
          {
            inventoryId: "Weapon",
            rarity: "Rare",
            name: "Tempest Wing",
            baseType: "Gemini Bow",
            typeLine: "Gemini Bow",
            corrupted: true,
            properties: [
              { name: "Physical Damage", values: [["100-200", 0]] },
              { name: "Elemental Damage", values: [["50-150", 0], ["20-40", 0]] },
              { name: "Attacks per Second", values: [["1.50", 0]] },
            ],
            explicitMods: ["+20% increased Rarity of Items found", "15% increased Attack Speed"],
            socketedItems: [
              { typeLine: "Iron Rune", baseType: "Iron Rune", frameType: 5 },
              { typeLine: "Soul Core of Azcapa", baseType: "Soul Core of Azcapa", frameType: 5 },
              { typeLine: "Lightning Arrow", frameType: 4, properties: [{ name: "Level", values: [["20", 0]] }] },
              { typeLine: "Martial Tempo", support: true, frameType: 4, properties: [{ name: "Level", values: [["20", 0]] }] },
            ],
          },
          {
            inventoryId: "BodyArmour",
            rarity: "Unique",
            name: "Queen of the Forest",
            baseType: "Smuggler Coat",
            properties: [
              { name: "Evasion Rating", values: [["1200", 0]] },
              { name: "Armour", values: [["150", 0]] },
              { name: "Spirit", values: [["30", 0]] },
            ],
            explicitMods: ["+70 to maximum Life"],
          },
          {
            inventoryId: "Offhand",
            rarity: "Rare",
            baseType: "Buckler",
            properties: [{ name: "Block Chance", values: [["32%", 0]] }],
          },
          {
            inventoryId: "Amulet",
            rarity: "Rare",
            baseType: "Solar Amulet",
            enchantMods: ["Allocates Feathered Fletching"],
            explicitMods: ["+18% increased Rarity of Items found", "+45 to Spirit"],
          },
        ],
        jewels: [
          { nodeId: 26725, name: "Against the Darkness", baseType: "Time-Lost Diamond", rarity: "Unique", explicitMods: ["+4% to Cold Resistance"] },
        ],
      },
    };

    const peer = ninjaJsonToPeer(richNinja);
    expect(peer.skill).toBe("Lightning Arrow");
    expect(peer.slots?.weapon1).toMatchObject({
      name: "Tempest Wing",
      base_type: "Gemini Bow",
      rarity: "Rare",
      corrupted: true,
      pdps: 225,
      edps: 195,
      weapon_dps: 420,
      runes: ["Iron Rune", "Soul Core of Azcapa"],
    });
    expect(peer.slots?.body_armour).toMatchObject({
      name: "Queen of the Forest",
      base_type: "Smuggler Coat",
      rarity: "Unique",
      armour: 150,
      evasion: 1200,
      spirit: 30,
      life: 70,
    });
    expect(peer.slots?.weapon2?.block).toBe(32);
    expect(peer.slots?.amulet?.anoint).toBe("Feathered Fletching");
    expect(peer.jewels).toHaveLength(1);
    expect(peer.jewels?.[0]).toMatchObject({ name: "Against the Darkness", base_type: "Time-Lost Diamond", rarity: "Unique" });
    expect(peer.skills).toMatchObject([{ name: "Lightning Arrow", level: 20, supports: ["Martial Tempo"] }]);
    expect(peer.passives?.nodeIds).toEqual([58814, 21336, 4313]);
    expect(peer.stats).toMatchObject({
      ehp: 48_000,
      spirit: 120,
      dps_source: "CombinedDPS",
    });
  });

  it("shards peer cache per league atomically, reads legacy peers.json, fixes cross-league leak, prunes expired, and enforces LRU cap", () => {
    const cacheDir = tmp();
    const t0 = new Date("2026-12-10T00:00:00Z");
    const t1 = new Date("2026-12-12T00:00:00Z"); // 48h later (expired for 24h TTL)

    // Seed legacy peers.json with one valid league peer and one league-less peer
    const dir = peerCacheDir(cacheDir);
    mkdirSync(dir, { recursive: true });
    writeFileSync(
      join(dir, "peers.json"),
      JSON.stringify({
        schemaVersion: 1,
        peers: [
          { id: "conquerorsofwraeclast:legacy-peer", name: "LegacyPeer", level: 92, league: "Conquerors of Wraeclast", source: "manual", cachedAt: t1.toISOString(), ttl_hours: 24 },
          { id: "any:unscoped-peer", name: "UnscopedPeer", level: 95, source: "manual", cachedAt: t1.toISOString(), ttl_hours: 24 },
        ],
      }),
    );

    // Cross-league leak fix: querying a specific league MUST NOT return peers with missing league
    const leagueOnly = queryCachedPeers({ cacheDir, league: "Conquerors of Wraeclast", now: t1 });
    expect(leagueOnly.map((p) => p.name)).toEqual(["LegacyPeer"]);

    // Upsert writes to per-league shard atomically, prunes expired entries, and enforces LRU cap
    upsertCachedPeers(
      [{ name: "OldExpired", level: 90, league: "Forbidden Rites", source: "manual", cachedAt: t0.toISOString(), ttl_hours: 24 }],
      { cacheDir, now: t0 },
    );
    upsertCachedPeers(
      [
        { name: "Fresh1", level: 91, league: "Forbidden Rites", source: "manual", cachedAt: new Date("2026-12-12T01:00:00Z").toISOString() },
        { name: "Fresh2", level: 92, league: "Forbidden Rites", source: "manual", cachedAt: new Date("2026-12-12T02:00:00Z").toISOString() },
        { name: "Fresh3", level: 93, league: "Forbidden Rites", source: "manual", cachedAt: new Date("2026-12-12T03:00:00Z").toISOString() },
      ],
      { cacheDir, now: new Date("2026-12-12T04:00:00Z"), maxPerLeague: 2 },
    );

    const shardPath = peerShardFile("Forbidden Rites", cacheDir);
    expect(existsSync(shardPath)).toBe(true);
    // No leftover .tmp files
    expect(readdirSync(dir).some((f) => f.includes(".tmp"))).toBe(false);

    const frPeers = queryCachedPeers({ cacheDir, league: "Forbidden Rites", now: new Date("2026-12-12T04:00:00Z") });
    // OldExpired pruned, Fresh1 evicted by maxPerLeague=2 LRU cap
    expect(frPeers.map((p) => p.name).sort()).toEqual(["Fresh2", "Fresh3"]);
  });

  it("wires analytics into compareBuildToPeers and supports code_or_xml in metaSnapshotAsync compare", async () => {
    const cache_dir = tmp();
    const richPeers: SnapshotPeer[] = [
      {
        name: "Peer1",
        level: 96,
        dps: 500_000,
        ascendancy: ["Deadeye"],
        stats: { Life: 2400, ehp: 50_000, dps_source: "CombinedDPS" },
        slots: {
          body_armour: { name: "Queen of the Forest", base_type: "Smuggler Coat", rarity: "Unique", evasion: 1200 },
          boots: { base_type: "Sandals", rarity: "Rare", evasion: 500, ms: 35, runes: ["Iron Rune"], mods: ["35% increased Movement Speed", "+80 to maximum Life"] },
          amulet: { base_type: "Solar Amulet", rarity: "Rare", anoint: "Feathered Fletching" },
        },
        skills: [{ name: "Lightning Arrow", main: true, supports: ["Martial Tempo", "Primal Armament", "Pierce I"] }],
        jewels: [{ name: "Against the Darkness", base_type: "Time-Lost Diamond", rarity: "Unique" }],
        passives: { nodeIds: [58814, 21336, 4313] },
      },
      {
        name: "Peer2",
        level: 95,
        dps: 400_000,
        ascendancy: ["Deadeye"],
        stats: { Life: 2200, ehp: 45_000, dps_source: "CombinedDPS" },
        slots: {
          body_armour: { name: "Queen of the Forest", base_type: "Smuggler Coat", rarity: "Unique", evasion: 1100 },
          boots: { base_type: "Sandals", rarity: "Rare", evasion: 480, ms: 30, runes: ["Iron Rune"], mods: ["35% increased Movement Speed", "+80 to maximum Life"] },
          amulet: { base_type: "Solar Amulet", rarity: "Rare", anoint: "Feathered Fletching" },
        },
        skills: [{ name: "Lightning Arrow", main: true, supports: ["Martial Tempo", "Primal Armament"] }],
        jewels: [{ name: "Against the Darkness", base_type: "Time-Lost Diamond", rarity: "Unique" }],
        passives: { nodeIds: [58814, 21336] },
      },
    ];

    metaSnapshot({
      action: "save",
      cache_dir,
      slug: "rich-deadeye",
      league: "Conquerors of Wraeclast",
      class: "Ranger",
      skill: "Lightning Arrow",
      peers: richPeers,
    });

    const pobCode = readFileSync(new URL("../eval/fixtures/pobs/deadeye-lightning-arrow.pob", import.meta.url), "utf8").trim();
    const res = await metaSnapshotAsync({
      action: "compare",
      cache_dir,
      slug: "rich-deadeye",
      code_or_xml: pobCode,
    });

    expect(res.imported_character).toMatchObject({ className: "Ranger", ascendancy: "Deadeye", mainSkill: "Lightning Arrow" });
    const cmp = res.comparison as PeerComparisonReport;
    expect(cmp.dps_source.mine).not.toBe("none");
    expect(cmp.dps_source.peers.CombinedDPS).toBe(2);
    expect(cmp.unique_gaps.some((u) => u.name === "Queen of the Forest" && u.adoption_pct === 100)).toBe(true);
    expect(cmp.rare_base_consensus.some((r) => r.slot === "boots" && r.top_bases[0]?.base === "Sandals")).toBe(true);
    expect(cmp.mod_combos.boots?.length).toBeGreaterThan(0);
    expect(cmp.support_gem_gaps.some((s) => s.name === "Martial Tempo" || s.name === "Primal Armament")).toBe(true);
    expect(cmp.anoint_consensus.top_anoints[0]).toMatchObject({ anoint: "Feathered Fletching", count: 2, adoption_pct: 100 });
    expect(cmp.rune_consensus.boots?.top_runes[0]).toMatchObject({ rune: "Iron Rune", count: 2, adoption_pct: 100 });
    expect(cmp.jewel_adoption.top_jewels[0]).toMatchObject({ name: "Against the Darkness", count: 2, adoption_pct: 100 });
    expect(cmp.top_peer_diffs.length).toBeGreaterThan(0);
    expect(cmp.passive_heatmap.sampled_peers).toBe(2);
  });
});
