import {
  copyFileSync,
  existsSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { gunzipSync } from "node:zlib";
import { afterAll, afterEach, describe, expect, it } from "vitest";
// @ts-expect-error ESM script without .d.ts
import { buildGamedataSqlite } from "../../scripts/build-gamedata-db.mjs";
import {
  closeGamedataDb,
  computeGamedataFingerprint,
  ensureGamedataDb,
  escapeFts5Query,
  GAMEDATA_SCHEMA_VERSION,
  getGamedataMeta,
  isGamedataAvailable,
  lookupLiveItem,
  lookupModPoolBaseClass,
  queryModPoolRows,
  searchGamedata,
} from "./gamedataDb.js";
import { POE2SCOUT_LIVE_CATEGORIES, runUpdateData } from "./updateData.js";

const tempDirs: string[] = [];
const originalEnvDb = process.env.EXILE_MCP_GAMEDATA_DB;

function makeTempDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  closeGamedataDb();
  if (originalEnvDb === undefined) {
    delete process.env.EXILE_MCP_GAMEDATA_DB;
  } else {
    process.env.EXILE_MCP_GAMEDATA_DB = originalEnvDb;
  }
});

afterAll(() => {
  closeGamedataDb();
  for (const dir of tempDirs) {
    rmSync(dir, { recursive: true, force: true });
  }
});

const LIVE_COUNT = new Set(
  Object.values(
    (JSON.parse(readFileSync(new URL("../../data/live-catalog-1.0.json", import.meta.url), "utf8")) as { categories: Record<string, string[]> }).categories,
  ).flat(),
).size;

describe("gamedata SQLite + FTS5 database", () => {
  it("builds via build-gamedata-db.mjs, reads meta, runs FTS5 search, and looks up live items", () => {
    const dir = makeTempDir("exile-mcp-db-");
    const dbPath = join(dir, "gamedata.sqlite");

    const built = buildGamedataSqlite({ outPath: dbPath, explicitOut: true });
    expect(existsSync(dbPath)).toBe(true);
    expect(built.fts5Enabled).toBe(true);
    expect(built.sizeBytes).toBeGreaterThan(100_000);

    process.env.EXILE_MCP_GAMEDATA_DB = dbPath;
    expect(isGamedataAvailable()).toBe(true);

    const meta = getGamedataMeta();
    expect(meta).not.toBeNull();
    expect(meta?.entity_version).toBe("1_0");
    expect(meta?.catalog_league).toBe("Conquerors of Wraeclast");
    expect(meta?.catalog_fetched_at).toMatch(/^\d{4}-\d{2}-\d{2}T/);
    expect(meta?.built_at).toMatch(/^\d{4}-\d{2}-\d{2}T/);
    expect(Number(meta?.count_entities)).toBeGreaterThan(15_000);
    expect(Number(meta?.count_live_items)).toBe(LIVE_COUNT);

    const uniqueHits = searchGamedata("Atziri's Splendour", { kind: "unique", limit: 5 });
    expect(uniqueHits.length).toBeGreaterThan(0);
    expect(uniqueHits[0]?.name).toBe("Atziri's Splendour");
    expect(uniqueHits[0]?.baseType).toBe("Sacrificial Regalia");
    expect(Array.isArray(uniqueHits[0]?.payload.m)).toBe(true);

    const gemHits = searchGamedata("Abiding Hex", { kind: "gem", limit: 5 });
    expect(gemHits.length).toBeGreaterThan(0);
    expect(gemHits[0]?.name).toBe("Abiding Hex");
    expect(gemHits[0]?.category).toBe("support");

    const runeHits = searchGamedata("Hayoxi", { kind: "rune", limit: 5 });
    expect(runeHits.length).toBeGreaterThan(0);
    expect(runeHits[0]?.name).toContain("Hayoxi");

    const modHits = searchGamedata("Dexterity", { kind: "mod", limit: 5 });
    expect(modHits.length).toBe(5);
    expect(typeof modHits[0]?.payload.itemClass).toBe("string");
    expect(typeof modHits[0]?.payload.weight).toBe("number");
    expect(Array.isArray(modHits[0]?.payload.tags)).toBe(true);

    const liveDivine = lookupLiveItem("Divine Orb");
    expect(liveDivine).toEqual({
      name: "Divine Orb",
      category: "currency",
      league: "Conquerors of Wraeclast",
    });

    const liveLower = lookupLiveItem("divine orb");
    expect(liveLower?.name).toBe("Divine Orb");
    expect(lookupLiveItem("Definitely Not A Real PoE2 Item 999")).toBeNull();
  });

  it("handles missing DB and unsafe FTS5 syntax gracefully", () => {
    const missingPath = join(makeTempDir("exile-mcp-missing-"), "does-not-exist.sqlite");
    process.env.EXILE_MCP_GAMEDATA_DB = missingPath;

    expect(isGamedataAvailable()).toBe(false);
    expect(getGamedataMeta()).toBeNull();
    expect(searchGamedata("Divine Orb")).toEqual([]);
    expect(lookupLiveItem("Divine Orb")).toBeNull();

    const dir = makeTempDir("exile-mcp-escape-");
    const dbPath = join(dir, "gamedata.sqlite");
    buildGamedataSqlite({ outPath: dbPath, explicitOut: true });

    expect(escapeFts5Query("")).toBeNull();
    expect(escapeFts5Query("   --- +++   ")).toBeNull();
    expect(escapeFts5Query('foo"bar:baz* (OR)')).toBe('"foo""bar:baz*"* "(OR)"*');

    for (const weird of ["", "   ", "---", '"""', "AND OR NOT", 'a:b* (c) "unclosed']) {
      expect(() => searchGamedata(weird, { dbPath })).not.toThrow();
    }
    expect(searchGamedata("", { dbPath })).toEqual([]);
    expect(searchGamedata("---", { dbPath })).toEqual([]);
  });

  it("runs offline runUpdateData into a temp cache dir and rebuilds atomically", async () => {
    const cacheDir = makeTempDir("exile-mcp-update-offline-");
    const outPath = join(cacheDir, "gamedata.sqlite");

    const summary = await runUpdateData({
      offline: true,
      cacheDir,
      outPath,
    });

    expect(summary.updated).toBe(true);
    expect(summary.offline).toBe(true);
    expect(summary.league).toBe("Conquerors of Wraeclast");
    expect(summary.liveItemCount).toBe(LIVE_COUNT);
    expect(summary.dbPath).toBe(outPath);
    expect(summary.dbSizeBytes).toBeGreaterThan(100_000);
    expect(summary.warnings).toEqual([]);
    expect(Number(summary.meta.count_entities)).toBeGreaterThan(15_000);
    expect(existsSync(outPath)).toBe(true);

    expect(isGamedataAvailable({ dbPath: outPath })).toBe(true);
    expect(lookupLiveItem("Exalted Orb", { dbPath: outPath })?.category).toBe("currency");
    expect(searchGamedata("Arbiter of Divinity", { kind: "area", dbPath: outPath })[0]?.name).toBe(
      "The Origin Tower",
    );
  });

  it("runs online runUpdateData with mocked fetchPoe2ScoutPrices across all 21 categories", async () => {
    const cacheDir = makeTempDir("exile-mcp-update-online-");
    const outPath = join(cacheDir, "gamedata.sqlite");

    const mockFetch: typeof fetch = async (input) => {
      const url = new URL(String(input));
      const cat = url.searchParams.get("category") ?? "currency";
      const items = Array.from({ length: 22 }, (_, i) => ({
        Name: `Mock ${cat} Item ${i + 1}`,
        CurrentPrice: 1 + i,
        CurrentQuantity: 10,
        CategoryApiId: cat,
      }));
      return new Response(JSON.stringify({ Items: items }), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    };

    const summary = await runUpdateData({
      league: "Conquerors of Wraeclast",
      cacheDir,
      outPath,
      fetchImpl: mockFetch,
    });

    expect(summary.updated).toBe(true);
    expect(summary.offline).toBe(false);
    expect(summary.liveItemCount).toBe(POE2SCOUT_LIVE_CATEGORIES.length * 22);
    expect(summary.warnings).toEqual([]);
    expect(existsSync(summary.liveCatalogPath)).toBe(true);

    const savedSnapshot = JSON.parse(readFileSync(summary.liveCatalogPath, "utf8")) as {
      league: string;
      categories: Record<string, string[]>;
    };
    expect(savedSnapshot.league).toBe("Conquerors of Wraeclast");
    expect(Object.keys(savedSnapshot.categories)).toHaveLength(POE2SCOUT_LIVE_CATEGORIES.length);

    expect(lookupLiveItem("Mock currency Item 1", { dbPath: outPath })).toEqual({
      name: "Mock currency Item 1",
      category: "currency",
      league: "Conquerors of Wraeclast",
    });
  });

  it("auto-compiles via ensureGamedataDb, skips rebuild on hit, invalidates on hash change, and prunes stale DBs", () => {
    const dataDir = makeTempDir("exile-mcp-src-");
    const cacheDir = makeTempDir("exile-mcp-cache-");
    const bundledDir = join(process.cwd(), "data");

    for (const fileName of [
      "entities-1.0.json.gz",
      "live-catalog-1.0.json",
      "mod-pools-1.0.json.gz",
      "bases-1.0.json",
      "gamedb-1.0.json.gz",
      "runes-1.0.json",
    ]) {
      copyFileSync(join(bundledDir, fileName), join(dataDir, fileName));
    }

    const first = ensureGamedataDb({ dataDir, cacheDir });
    expect(first.rebuilt).toBe(true);
    expect(first.fts5Enabled).toBe(true);
    expect(first.hash12).toMatch(/^[a-f0-9]{12}$/);
    expect(first.dbPath).toBe(join(cacheDir, `gamedata-${first.hash12}.sqlite`));
    expect(first.meta.schema_version).toBe(GAMEDATA_SCHEMA_VERSION);
    expect(first.sizeBytes).toBeLessThan(15 * 1024 * 1024);
    expect(Number(first.meta.count_mod_pool_tiers)).toBeGreaterThan(10_000);
    expect(Number(first.meta.count_mod_pool_base_classes)).toBeGreaterThan(1_000);
    expect(existsSync(first.dbPath)).toBe(true);

    // Second call with identical sources reuses existing compiled DB.
    const second = ensureGamedataDb({ dataDir, cacheDir });
    expect(second.rebuilt).toBe(false);
    expect(second.hash12).toBe(first.hash12);
    expect(second.prunedFiles).toEqual([]);

    // Force rebuild re-emits the same fingerprinted file cleanly.
    const forced = ensureGamedataDb({ dataDir, cacheDir, force: true });
    expect(forced.rebuilt).toBe(true);
    expect(forced.dbPath).toBe(first.dbPath);

    // Modify one source file to simulate a patch update -> new hash & old DB pruned.
    const catalogPath = join(dataDir, "live-catalog-1.0.json");
    const catalog = JSON.parse(readFileSync(catalogPath, "utf8")) as {
      categories: Record<string, string[]>;
    };
    catalog.categories.currency = [...(catalog.categories.currency ?? []), "Test Hash Probe Orb"];
    writeFileSync(catalogPath, JSON.stringify(catalog), "utf8");

    const fpAfter = computeGamedataFingerprint(dataDir);
    expect(fpAfter.hash12).not.toBe(first.hash12);

    // Open the old DB first so we also verify Windows-safe close-before-prune.
    expect(isGamedataAvailable({ dbPath: first.dbPath })).toBe(true);

    const third = ensureGamedataDb({ dataDir, cacheDir });
    expect(third.rebuilt).toBe(true);
    expect(third.hash12).toBe(fpAfter.hash12);
    expect(third.prunedFiles).toContain(first.dbPath);
    expect(existsSync(first.dbPath)).toBe(false);
    expect(existsSync(third.dbPath)).toBe(true);
    expect(lookupLiveItem("Test Hash Probe Orb", { dbPath: third.dbPath })?.category).toBe(
      "currency",
    );

    const sqliteFiles = readdirSync(cacheDir).filter((f) => f.endsWith(".sqlite"));
    expect(sqliteFiles).toEqual([`gamedata-${fpAfter.hash12}.sqlite`]);
  });

  it("queries indexed mod_pool_tiers and mod_pool_base_classes accurately vs raw mod-pools JSON", () => {
    const dir = makeTempDir("exile-mcp-modpool-");
    const dbPath = join(dir, "gamedata.sqlite");
    const built = buildGamedataSqlite({ outPath: dbPath, explicitOut: true });
    expect(built.meta.schema_version).toBe("2");
    expect(built.sizeBytes).toBeLessThan(15 * 1024 * 1024);

    const rawPack = JSON.parse(
      gunzipSync(readFileSync(join(process.cwd(), "data", "mod-pools-1.0.json.gz"))).toString("utf8"),
    ) as {
      baseClassByName: Record<string, string>;
      classes: Record<
        string,
        {
          tiers: Array<{
            id: string;
            side: string;
            ilvl: number;
            tags: string[];
          }>;
        }
      >;
    };
    const expectedTotalTiers = Object.values(rawPack.classes).reduce(
      (sum, c) => sum + c.tiers.length,
      0,
    );
    expect(Number(built.meta.count_mod_pool_tiers)).toBe(expectedTotalTiers);

    const sampleBase = "Crimson Amulet";
    expect(lookupModPoolBaseClass(sampleBase, { dbPath })).toBe(rawPack.baseClassByName[sampleBase]);
    expect(lookupModPoolBaseClass("Nonexistent Base 999", { dbPath })).toBeNull();

    const itemClass = "Body Armours (DEX)";
    const ilvl = 75;
    const expectedAll = rawPack.classes[itemClass]!.tiers.filter((t) => t.ilvl <= ilvl);
    const gotAll = queryModPoolRows({ itemClass, ilvl, dbPath });
    expect(gotAll.length).toBe(expectedAll.length);
    expect(gotAll.every((r) => r.itemClass === itemClass && r.ilvl <= ilvl)).toBe(true);

    const expectedSuffix = expectedAll.filter((t) => t.side === "suffix");
    const gotSuffix = queryModPoolRows({ itemClass, ilvl, side: "suffix", dbPath });
    expect(gotSuffix.length).toBe(expectedSuffix.length);
    expect(gotSuffix.every((r) => r.side === "suffix")).toBe(true);

    const expectedLifePrefix = expectedAll.filter(
      (t) => t.side === "prefix" && (t.tags ?? []).includes("life"),
    );
    const gotLifePrefix = queryModPoolRows({
      itemClass,
      ilvl,
      side: "prefix",
      tag: "LIFE",
      dbPath,
    });
    expect(gotLifePrefix.map((r) => r.id).sort()).toEqual(
      expectedLifePrefix.map((t) => t.id).sort(),
    );
    expect(gotLifePrefix.every((r) => r.tags.includes("life"))).toBe(true);

    expect(queryModPoolRows({ itemClass: "No Such Class", ilvl: 82, dbPath })).toEqual([]);
    expect(queryModPoolRows({ itemClass, ilvl: 82, dbPath: join(dir, "missing.sqlite") })).toEqual([]);
  });

  it("falls back to LIKE search when entities_fts is absent", () => {
    const dir = makeTempDir("exile-mcp-no-fts-");
    const dbPath = join(dir, "no-fts.sqlite");
    const db = new DatabaseSync(dbPath);
    db.exec(`
      CREATE TABLE meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
      INSERT INTO meta (key, value) VALUES ('schema_version', '2');
      CREATE TABLE entities (
        id INTEGER PRIMARY KEY,
        kind TEXT NOT NULL,
        name TEXT NOT NULL,
        base_type TEXT,
        category TEXT,
        ilvl INTEGER,
        payload TEXT NOT NULL
      );
      INSERT INTO entities (id, kind, name, base_type, category, ilvl, payload)
      VALUES (1, 'unique', 'Headhunter', 'Heavy Belt', 'belt', 40, '{"n":"Headhunter"}');
    `);
    db.close();

    const hits = searchGamedata("headhunter", { dbPath, kind: "unique" });
    expect(hits).toHaveLength(1);
    expect(hits[0]?.name).toBe("Headhunter");
    expect(hits[0]?.rank).toBe(0);
    // Schema v1 / stripped DB lacks mod_pool_tiers -> returns [] cleanly.
    expect(queryModPoolRows({ itemClass: "Amulets", ilvl: 80, dbPath })).toEqual([]);
  });
});
