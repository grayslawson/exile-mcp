import { describe, expect, it } from "vitest";
import {
  diffPatchSnapshots,
  formatPatchDiffBrief,
  parseSyncArgs,
  updatePatchManifest,
} from "./sync-patch.mjs";

describe("sync-patch helpers", () => {
  describe("parseSyncArgs", () => {
    it("parses flags, values, and equals syntax", () => {
      const parsed = parseSyncArgs([
        "--patch",
        "1.0.2",
        "--dry-run",
        "--skip-extract",
        "--skip-catalog",
        "--brief-out=/tmp/patch-diff-brief.md",
        "--pob-dir",
        "/tmp/pob2",
        "--before-dir",
        "/tmp/before",
        "--date",
        "2027-01-02",
      ]);

      expect(parsed).toMatchObject({
        patch: "1.0.2",
        dryRun: true,
        skipExtract: true,
        skipCatalog: true,
        briefOut: "/tmp/patch-diff-brief.md",
        pobDir: "/tmp/pob2",
        beforeDir: "/tmp/before",
        date: "2027-01-02",
        help: false,
      });
    });

    it("returns defaults with empty argv and rejects missing values or unknown flags", () => {
      expect(parseSyncArgs([])).toMatchObject({
        patch: null,
        dryRun: false,
        skipExtract: false,
        skipCatalog: false,
        briefOut: null,
        dataDir: "data",
        manifestPath: "data/patch-manifest.json",
      });
      expect(() => parseSyncArgs(["--patch"])).toThrow(/Missing value/);
      expect(() => parseSyncArgs(["--bogus"])).toThrow(/Unknown argument/);
    });
  });

  describe("diffPatchSnapshots", () => {
    it("detects added, removed, and modified uniques plus gem, base, rune, and catalog diffs", () => {
      const before = {
        uniques: {
          "Ab Aeterno": ["30% increased Movement Speed", "+10 to Strength"],
          "Old Relic": ["+5% to Fire Resistance"],
          "Unchanged Ring": ["+20 to Maximum Life"],
        },
        gems: ["Arc", "Spark"],
        bases: ["Amber Amulet", "Crimson Amulet"],
        runes: ["Iron Rune", "Storm Rune"],
        liveCatalog: {
          currency: ["Chaos Orb", "Exalted Orb"],
          runes: ["Iron Rune"],
        },
      };
      const after = {
        uniques: {
          "Ab Aeterno": ["35% increased Movement Speed", "+10 to Strength", "Cannot be Frozen"],
          "New Relic": ["+15 to Spirit"],
          "Unchanged Ring": ["+20 to Maximum Life"],
        },
        gems: ["Arc", "Ball Lightning"],
        bases: ["Amber Amulet", "Gold Amulet"],
        runes: ["Fire Rune", "Iron Rune"],
        liveCatalog: {
          currency: ["Chaos Orb", "Divine Orb", "Exalted Orb"],
          runes: ["Iron Rune"],
        },
      };

      const diff = diffPatchSnapshots(before, after);
      expect(diff.hasChanges).toBe(true);
      expect(diff.uniques.added).toEqual(["New Relic"]);
      expect(diff.uniques.removed).toEqual(["Old Relic"]);
      expect(diff.uniques.modified).toEqual([
        {
          name: "Ab Aeterno",
          removedMods: ["30% increased Movement Speed"],
          addedMods: ["35% increased Movement Speed", "Cannot be Frozen"],
        },
      ]);
      expect(diff.uniques.beforeCount).toBe(3);
      expect(diff.uniques.afterCount).toBe(3);
      expect(diff.gems).toEqual({
        added: ["Ball Lightning"],
        removed: ["Spark"],
        beforeCount: 2,
        afterCount: 2,
      });
      expect(diff.bases).toEqual({
        added: ["Gold Amulet"],
        removed: ["Crimson Amulet"],
        beforeCount: 2,
        afterCount: 2,
      });
      expect(diff.runes).toEqual({
        added: ["Fire Rune"],
        removed: ["Storm Rune"],
        beforeCount: 2,
        afterCount: 2,
      });
      expect(diff.liveCatalog).toEqual({
        added: ["currency: Divine Orb"],
        removed: [],
        beforeCount: 3,
        afterCount: 4,
      });
      expect(diff.totals).toEqual({ added: 5, removed: 4, modified: 1 });
    });

    it("handles duplicate mod lines accurately and reports no changes on identical snapshots", () => {
      const snap = {
        uniques: { "Twin Band": ["+10 to Life", "+10 to Life"] },
        gems: ["Arc"],
        bases: ["Gold Ring"],
        runes: ["Iron Rune"],
        liveCatalog: { currency: ["Divine Orb"] },
      };

      const identical = diffPatchSnapshots(snap, snap);
      expect(identical.hasChanges).toBe(false);
      expect(identical.totals).toEqual({ added: 0, removed: 0, modified: 0 });

      const changedDup = diffPatchSnapshots(snap, {
        ...snap,
        uniques: { "Twin Band": ["+10 to Life"] },
      });
      expect(changedDup.uniques.modified).toEqual([
        { name: "Twin Band", removedMods: ["+10 to Life"], addedMods: [] },
      ]);
    });
  });

  describe("updatePatchManifest", () => {
    it("appends a new patch, sets defaultPatch, updates versions/league, and does not mutate input", () => {
      const original = {
        gamePatches: ["1.0.0", "1.0.1"],
        defaultPatch: "1.0.1",
        pobDataVersion: "0.28.1",
        neverSinkFilterReference: "1.0.3a",
        updatedAt: "2026-12-27",
        sources: {
          pob2Repo: "PathOfBuildingCommunity/PathOfBuilding-PoE2",
          neverSinkRepo: "NeverSinkDev/NeverSink-Filter-for-PoE2",
          poe2ScoutLeague: "Conquerors of Wraeclast",
        },
      };

      const updated = updatePatchManifest(original, {
        patch: "1.0.2",
        pobDataVersion: "PoB2 0.28.2",
        neverSinkFilterReference: "1.0.4",
        poe2ScoutLeague: "Dawn of the Hunt",
        updatedAt: "2027-01-05",
      });

      expect(original.gamePatches).toEqual(["1.0.0", "1.0.1"]);
      expect(original.defaultPatch).toBe("1.0.1");
      expect(updated).toEqual({
        gamePatches: ["1.0.0", "1.0.1", "1.0.2"],
        defaultPatch: "1.0.2",
        pobDataVersion: "0.28.2",
        neverSinkFilterReference: "1.0.4",
        updatedAt: "2027-01-05",
        sources: {
          pob2Repo: "PathOfBuildingCommunity/PathOfBuilding-PoE2",
          neverSinkRepo: "NeverSinkDev/NeverSink-Filter-for-PoE2",
          poe2ScoutLeague: "Dawn of the Hunt",
        },
      });
    });

    it("does not duplicate an existing patch label", () => {
      const updated = updatePatchManifest(
        {
          gamePatches: ["1.0.0", "1.0.1"],
          defaultPatch: "1.0.0",
          pobDataVersion: "0.28.1",
          neverSinkFilterReference: "1.0.3a",
          updatedAt: "2026-12-27",
        },
        { patch: "1.0.1" },
      );

      expect(updated.gamePatches).toEqual(["1.0.0", "1.0.1"]);
      expect(updated.defaultPatch).toBe("1.0.1");
    });
  });

  describe("formatPatchDiffBrief", () => {
    it("renders a Markdown brief with summary counts, unique mod diffs, upstream status, and steps", () => {
      const diff = diffPatchSnapshots(
        {
          uniques: { "Ab Aeterno": ["30% increased Movement Speed"] },
          gems: ["Spark"],
          bases: [],
          runes: [],
          liveCatalog: {},
        },
        {
          uniques: {
            "Ab Aeterno": ["35% increased Movement Speed"],
            "New Unique": ["+10 to Spirit"],
          },
          gems: ["Spark", "Arc"],
          bases: [],
          runes: [],
          liveCatalog: { currency: ["Divine Orb"] },
        },
      );

      const md = formatPatchDiffBrief(diff, {
        date: "2027-01-05",
        previousPatch: "1.0.1",
        patch: "1.0.2",
        previousPobVersion: "0.28.1",
        pobDataVersion: "0.28.2",
        neverSinkFilterReference: "1.0.4",
        league: "Conquerors of Wraeclast",
        upstream: [
          { repo: "PathOfBuildingCommunity/PathOfBuilding-PoE2", ok: true, tag: "v0.28.2" },
          { repo: "NeverSinkDev/NeverSink-Filter-for-PoE2", ok: false, error: "HTTP 403" },
        ],
        steps: [{ name: "patch-manifest", status: "updated", detail: "data/patch-manifest.json" }],
      });

      expect(md).toContain("# PoE2 Patch Diff Brief — 1.0.2");
      expect(md).toContain("**Game Patch**: 1.0.1 -> 1.0.2");
      expect(md).toContain("**PoB2 Data**: 0.28.1 -> 0.28.2");
      expect(md).toContain("| Uniques | 1 | 2 | 1 | 0 | 1 |");
      expect(md).toContain("- **Ab Aeterno**");
      expect(md).toContain("`- 30% increased Movement Speed`");
      expect(md).toContain("`+ 35% increased Movement Speed`");
      expect(md).toContain("latest release `v0.28.2`");
      expect(md).toContain("check unavailable (HTTP 403)");
      expect(md).toContain("## Pipeline Steps");
      expect(md).toContain("`updated` **patch-manifest**");
    });

    it("renders a clean empty-diff message when nothing changed", () => {
      const diff = diffPatchSnapshots({}, {});
      const md = formatPatchDiffBrief(diff, { patch: "1.0.1", dryRun: true });
      expect(md).toContain("dry-run (no files modified)");
      expect(md).toContain("No entity or catalog differences detected.");
    });
  });
});
