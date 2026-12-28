import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  DEFAULT_GAME_PATCH,
  NEVERSINK_FILTER_REFERENCE,
  POB_DATA_VERSION,
  SUPPORTED_GAME_PATCHES,
  clearDataVintageCache,
  formatDataVintage,
  getDataVintage,
  loadPatchManifest,
} from "./vintage.js";

const tempDirs: string[] = [];

function makeTempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), "exile-mcp-vintage-"));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  clearDataVintageCache();
  while (tempDirs.length > 0) {
    rmSync(tempDirs.pop()!, { recursive: true, force: true });
  }
});

describe("data vintage", () => {
  it("exposes the supported game patch labels and defaults synced from patch-manifest.json", () => {
    const manifest = JSON.parse(readFileSync(join(process.cwd(), "data/patch-manifest.json"), "utf8")) as {
      gamePatches: string[];
      defaultPatch: string;
      pobDataVersion: string;
      neverSinkFilterReference: string;
    };
    expect(SUPPORTED_GAME_PATCHES).toEqual(manifest.gamePatches);
    expect(DEFAULT_GAME_PATCH).toBe(manifest.defaultPatch);
    expect(POB_DATA_VERSION).toBe(manifest.pobDataVersion);
    expect(NEVERSINK_FILTER_REFERENCE).toBe(manifest.neverSinkFilterReference);
  });

  it("loads the bundled patch manifest with source metadata", () => {
    const manifest = loadPatchManifest();
    expect(manifest.gamePatches).toEqual(["1.0.0", "1.0.0B", "1.0.0C", "1.0.1"]);
    expect(manifest.defaultPatch).toBe("1.0.1");
    expect(manifest.pobDataVersion).toBe("0.28.1");
    expect(manifest.neverSinkFilterReference).toBe("1.0.3a");
    expect(manifest.updatedAt).toBe("2026-12-27");
    expect(manifest.sources.pob2Repo).toBe("PathOfBuildingCommunity/PathOfBuilding-PoE2");
    expect(manifest.sources.neverSinkRepo).toBe("NeverSinkDev/NeverSink-Filter-for-PoE2");
    expect(manifest.sources.poe2ScoutLeague).toBe("Conquerors of Wraeclast");
  });

  it("reads vintage metadata from the bundled datasets", () => {
    const v = getDataVintage();
    expect(v.gamePatches).toEqual(SUPPORTED_GAME_PATCHES);
    expect(v.defaultPatch).toBe("1.0.1");
    expect(v.liveCatalog).toEqual(expect.objectContaining({ version: "1.0", league: expect.any(String) }));
    expect(v.liveCatalog?.fetchedAt).toMatch(/^\d{4}-\d{2}-\d{2}T/);
    expect(v.pobData).toEqual(expect.objectContaining({ version: "0.28.1", sourceVersion: "PoB2 0.28.1" }));
    expect(v.pobData?.fetchedAt).toMatch(/^\d{4}-\d{2}-\d{2}/);
    expect(v.processedAt).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(v.neverSinkFilterReference).toBe("1.0.3a");
  });

  it("reads overridden patch-manifest.json from a custom data dir", () => {
    const dir = makeTempDir();
    writeFileSync(
      join(dir, "patch-manifest.json"),
      JSON.stringify({
        gamePatches: ["1.0.1", "1.1.0"],
        defaultPatch: "1.1.0",
        pobDataVersion: "0.29.0",
        neverSinkFilterReference: "1.1.0a",
        updatedAt: "2027-01-15",
        sources: {
          pob2Repo: "PathOfBuildingCommunity/PathOfBuilding-PoE2",
          neverSinkRepo: "NeverSinkDev/NeverSink-Filter-for-PoE2",
          poe2ScoutLeague: "Dawn of the Hunt",
        },
      }),
      "utf8",
    );

    const manifest = loadPatchManifest(dir);
    expect(manifest.defaultPatch).toBe("1.1.0");
    expect(manifest.pobDataVersion).toBe("0.29.0");
    expect(manifest.neverSinkFilterReference).toBe("1.1.0a");

    const v = getDataVintage(dir);
    expect(v.gamePatches).toEqual(["1.0.1", "1.1.0"]);
    expect(v.defaultPatch).toBe("1.1.0");
    expect(v.neverSinkFilterReference).toBe("1.1.0a");
    expect(v.processedAt).toBe("2027-01-15");
    expect(formatDataVintage(v)).toContain("patches 1.0.1/1.1.0");
    expect(formatDataVintage(v)).toContain("NeverSink 1.1.0a reference");
  });

  it("falls back cleanly when patch-manifest.json is malformed or partial", () => {
    const badDir = makeTempDir();
    writeFileSync(join(badDir, "patch-manifest.json"), "{not valid json", "utf8");
    const fallback = loadPatchManifest(badDir);
    expect(fallback.defaultPatch).toBe(DEFAULT_GAME_PATCH);
    expect(fallback.gamePatches).toEqual(SUPPORTED_GAME_PATCHES);

    const partialDir = makeTempDir();
    writeFileSync(
      join(partialDir, "patch-manifest.json"),
      JSON.stringify({ defaultPatch: "1.0.2", gamePatches: [] }),
      "utf8",
    );
    const partial = loadPatchManifest(partialDir);
    expect(partial.defaultPatch).toBe("1.0.2");
    expect(partial.gamePatches).toEqual(SUPPORTED_GAME_PATCHES);
    expect(partial.pobDataVersion).toBe(POB_DATA_VERSION);
    expect(partial.neverSinkFilterReference).toBe(NEVERSINK_FILTER_REFERENCE);
  });

  it("caches per data dir and clears on demand", () => {
    clearDataVintageCache();
    const first = getDataVintage();
    const second = getDataVintage();
    expect(second).toBe(first);
    clearDataVintageCache();
    const third = getDataVintage();
    expect(third).toEqual(first);
  });

  it("formats a provenance stamp with patches, catalog, PoB data, NeverSink reference and processing date", () => {
    const stamp = formatDataVintage();
    expect(stamp).toContain("patches 1.0.0/1.0.0B/1.0.0C/1.0.1");
    expect(stamp).toContain("live-catalog 1.0 (");
    expect(stamp).toContain("PoB2 0.28.1 data (");
    expect(stamp).toContain("NeverSink 1.0.3a reference");
    expect(stamp).toMatch(/processed \d{4}-\d{2}-\d{2}/);
  });

  it("reads overridden data dirs when given one", () => {
    const v = getDataVintage("/nonexistent-data-dir-for-test");
    expect(v.liveCatalog?.version).toBe("1.0");
  });
});
