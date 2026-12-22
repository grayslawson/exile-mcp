import { describe, expect, it } from "vitest";
import {
  DEFAULT_GAME_PATCH,
  NEVERSINK_FILTER_REFERENCE,
  POB_DATA_VERSION,
  SUPPORTED_GAME_PATCHES,
  clearDataVintageCache,
  formatDataVintage,
  getDataVintage,
} from "./vintage.js";

describe("data vintage", () => {
  it("exposes the supported game patch labels and defaults", () => {
    expect(SUPPORTED_GAME_PATCHES).toEqual(["1.0.0", "1.0.0B", "1.0.0C"]);
    expect(DEFAULT_GAME_PATCH).toBe("1.0.0C");
    expect(POB_DATA_VERSION).toBe("0.27.0");
    expect(NEVERSINK_FILTER_REFERENCE).toBe("1.0.1a");
  });

  it("reads vintage metadata from the bundled datasets", () => {
    const v = getDataVintage();
    expect(v.gamePatches).toEqual(SUPPORTED_GAME_PATCHES);
    expect(v.defaultPatch).toBe("1.0.0C");
    expect(v.liveCatalog).toEqual(expect.objectContaining({ version: "1.0", league: expect.any(String) }));
    expect(v.liveCatalog?.fetchedAt).toMatch(/^\d{4}-\d{2}-\d{2}T/);
    expect(v.pobData).toEqual(expect.objectContaining({ version: "0.27.0", sourceVersion: "PoB2 0.27.0" }));
    expect(v.pobData?.fetchedAt).toMatch(/^\d{4}-\d{2}-\d{2}/);
    expect(v.processedAt).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(v.neverSinkFilterReference).toBe("1.0.1a");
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
    expect(stamp).toContain("patches 1.0.0/1.0.0B/1.0.0C");
    expect(stamp).toContain("live-catalog 1.0 (");
    expect(stamp).toContain("PoB2 0.27.0 data (");
    expect(stamp).toContain("NeverSink 1.0.1a reference");
    expect(stamp).toMatch(/processed \d{4}-\d{2}-\d{2}/);
  });

  it("reads overridden data dirs when given one", () => {
    const v = getDataVintage("/nonexistent-data-dir-for-test");
    expect(v.liveCatalog?.version).toBe("1.0");
  });
});
