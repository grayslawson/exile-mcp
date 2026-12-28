import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { gzipSync } from "node:zlib";
import { afterEach, describe, expect, it } from "vitest";
// @ts-expect-error ESM script without .d.ts
import { runDataHealthCheck } from "../../scripts/check-data-health.mjs";

const tempDirs: string[] = [];

function makeTempRoot(files: Record<string, unknown>): string {
  const root = mkdtempSync(join(tmpdir(), "exile-mcp-health-"));
  tempDirs.push(root);
  const dataDir = join(root, "data");
  mkdirSync(dataDir, { recursive: true });
  for (const [name, payload] of Object.entries(files)) {
    const json = JSON.stringify(payload);
    writeFileSync(
      join(dataDir, name),
      name.endsWith(".gz") ? gzipSync(Buffer.from(json, "utf8")) : json,
    );
  }
  return root;
}

function validBaseFiles(): Record<string, unknown> {
  return {
    "tree-1.0.json.gz": {
      classStartIds: [1],
      nodes: {
        "1": { n: "Start", k: "small" },
        "2": { n: "Node A", k: "small" },
        "3": { n: "Quest Bonus", k: "small", q: 1 },
        "4": { n: "Asc Node", k: "ascendancy", a: "Deadeye" },
      },
      adj: {
        "1": [2],
        "2": [1],
      },
    },
    "mod-pools-1.0.json.gz": {
      classes: {
        Rings: {
          itemClass: "Rings",
          maxPrefixes: 3,
          maxSuffixes: 3,
          tiers: [
            { id: "Life1", group: "10", name: "Healthy", text: "+# to maximum Life", side: "prefix", ilvl: 1, weight: 1000 },
          ],
        },
      },
    },
    "entities-1.0.json.gz": {
      uniques: [{ n: "Sample Unique", i: 0, m: [] }],
      bases: [{ n: "Iron Ring", c: "Rings", l: 1 }],
      gems: [{ n: "Fireball", t: "active", g: ["spell", "fire"], r: [0, 0, 100] }],
      areas: [{ id: "Area_1", n: "Clearfell", lv: 1, bm: [], b: ["Boss One"] }],
      keyItems: [{ n: "Boss Key", c: "Key", ar: "Area_1" }],
      monsters: [{ id: "Mon_1", n: "Wolf", r: [0, 0, 0, 0] }],
      levelStats: {
        "1": { life: 15, armour: 3, evasion: 24, accuracy: 32, damage: 9.16 },
      },
    },
    "skill-scaling-1.0.json": {
      skillCount: 1,
      skills: {
        "Test Attack": {
          levels: {
            "1": { baseMultiplier: 0.9, attackSpeedMultiplier: 20 },
            "2": { attackSpeedMultiplier: 20 },
            "3": { baseMultiplier: 1.1, attackSpeedMultiplier: 20 },
          },
        },
      },
    },
  };
}

afterEach(() => {
  while (tempDirs.length > 0) {
    rmSync(tempDirs.pop()!, { recursive: true, force: true });
  }
});

describe("unified offline data health gate", () => {
  it("passes cleanly on the bundled data/ files", () => {
    const report = runDataHealthCheck(process.cwd());
    expect(report.ok, report.errors.join("\n")).toBe(true);
    expect(report.errors).toEqual([]);
    expect(report.checks.tree.status).toBe("pass");
    expect(report.checks.tree.asymmetricEdges).toBe(0);
    expect(report.checks.tree.missingNeighbors).toBe(0);
    expect(report.checks.tree.invalidStarts).toBe(0);
    expect(report.checks.tree.unreachableMainTreeRatio).toBeLessThanOrEqual(0.01);
    expect(report.checks.modPools.status).toBe("pass");
    expect(report.checks.modPools.tierCount).toBeGreaterThan(1000);
    expect(report.checks.entities.status).toBe("pass");
    expect(report.checks.entities.missingNames).toBe(0);
    expect(report.checks.entities.invalidAreaRefs).toBe(0);
    expect(report.checks.entities.invalidLevelStats).toBe(0);
    expect(report.checks.skillScaling.status).toBe("pass");
    expect(report.checks.skillScaling.skillCount).toBeGreaterThan(0);
  });

  it("passes on a minimal valid fixture and skips skill-scaling when absent", () => {
    const files = validBaseFiles();
    delete files["skill-scaling-1.0.json"];
    const root = makeTempRoot(files);
    const report = runDataHealthCheck(root);
    expect(report.ok).toBe(true);
    expect(report.checks.skillScaling.status).toBe("skipped");
  });

  it("detects asymmetric edges, missing neighbors, invalid starts, and unreachable main-tree ratio > 1%", () => {
    const files = validBaseFiles();
    files["tree-1.0.json.gz"] = {
      classStartIds: [1, 999],
      nodes: {
        "1": { n: "Start", k: "small" },
        "2": { n: "Connected", k: "small" },
        "3": { n: "Isolated Island A", k: "small" },
        "4": { n: "Isolated Island B", k: "small" },
      },
      adj: {
        "1": [2, 888],
        "2": [],
        "3": [4],
        "4": [3],
      },
    };
    const report = runDataHealthCheck(makeTempRoot(files));
    expect(report.ok).toBe(false);
    expect(report.checks.tree.status).toBe("fail");
    expect(report.checks.tree.invalidStarts).toBe(1);
    expect(report.checks.tree.missingNeighbors).toBe(1);
    expect(report.checks.tree.asymmetricEdges).toBe(1);
    expect(report.checks.tree.unreachableMainTree).toBe(2);
    expect(report.checks.tree.unreachableMainTreeRatio).toBeGreaterThan(0.01);
  });

  it("detects invalid mod-pool tier fields", () => {
    const files = validBaseFiles();
    files["mod-pools-1.0.json.gz"] = {
      classes: {
        Rings: {
          itemClass: "Rings",
          maxPrefixes: 3,
          maxSuffixes: 3,
          tiers: [
            { id: "Bad1", group: "", text: "   ", side: "implicit", ilvl: null, weight: -5 },
          ],
        },
      },
    };
    const report = runDataHealthCheck(makeTempRoot(files));
    expect(report.ok).toBe(false);
    expect(report.checks.modPools.invalid).toEqual({
      badWeight: 1,
      badText: 1,
      badSide: 1,
      badIlvl: 1,
      badGroup: 1,
    });
  });

  it("detects missing entity names, invalid levelStats, and dangling area refs", () => {
    const files = validBaseFiles();
    files["entities-1.0.json.gz"] = {
      uniques: [{ n: "", i: 0, m: [] }],
      bases: [],
      gems: [],
      areas: [{ id: "Area_1", n: "Clearfell", lv: 1, bm: [], b: ["Boss"] }],
      keyItems: [{ n: "Broken Key", c: "Key", ar: "Area_DOES_NOT_EXIST" }],
      monsters: [],
      levelStats: {
        "1": { life: -10, armour: 3, evasion: 24, accuracy: 32, damage: 9.16 },
      },
    };
    const report = runDataHealthCheck(makeTempRoot(files));
    expect(report.ok).toBe(false);
    expect(report.checks.entities.missingNames).toBe(1);
    expect(report.checks.entities.invalidAreaRefs).toBe(1);
    expect(report.checks.entities.invalidLevelStats).toBe(1);
  });

  it("detects inconsistent skill-scaling row widths, non-integer level keys, and bad values", () => {
    const files = validBaseFiles();
    files["skill-scaling-1.0.json"] = {
      skillCount: 2,
      skills: {
        "Bad Rows": {
          levels: {
            "1": { baseMultiplier: 0.9, attackSpeedMultiplier: 20 },
            "2": { baseMultiplier: 1.0 },
            "2.5": { baseMultiplier: 1.1, attackSpeedMultiplier: 20 },
          },
        },
      },
    };
    const report = runDataHealthCheck(makeTempRoot(files));
    expect(report.ok).toBe(false);
    expect(report.checks.skillScaling.status).toBe("fail");
    expect(report.checks.skillScaling.badLevelOrders).toBe(1);
    expect(report.checks.skillScaling.badRowWidths).toBe(1);
  });
});
