import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, afterEach, describe, expect, it } from "vitest";
// @ts-expect-error ESM script without .d.ts
import { buildGamedataSqlite } from "../../scripts/build-gamedata-db.mjs";
import {
  closeGamedataDb,
  escapeFts5Query,
  getGamedataMeta,
  isGamedataAvailable,
  lookupLiveItem,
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
});
