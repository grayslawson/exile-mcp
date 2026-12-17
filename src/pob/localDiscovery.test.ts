import { mkdirSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { getDefaultPobBuildsDirs, listLocalPobBuilds, readLocalPobBuild } from "./localDiscovery.js";

const SAMPLE_XML_A = '<PathOfBuilding><Build level="92" className="Ranger" ascendClassName="Deadeye"/></PathOfBuilding>';
const SAMPLE_XML_B = '<PathOfBuilding><Build level="85" className="Sorceress" ascendClassName="Stormweaver"/></PathOfBuilding>';
const SAMPLE_XML_C = '<PathOfBuilding><Build level="96" className="Monk" ascendClassName="Invoker"/></PathOfBuilding>';

const tempDirs: string[] = [];

function makeTempDir(prefix = "exile-pob-discovery-"): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!;
    rmSync(dir, { recursive: true, force: true });
  }
});

describe("getDefaultPobBuildsDirs", () => {
  it("returns Windows Documents and OneDrive Documents paths", () => {
    const dirs = getDefaultPobBuildsDirs({
      platform: "win32",
      homeDir: "C:\\Users\\Exile",
      env: {},
    });
    expect(dirs).toEqual([
      resolve("C:\\Users\\Exile", "Documents", "Path of Building (PoE2)", "Builds"),
      resolve("C:\\Users\\Exile", "OneDrive", "Documents", "Path of Building (PoE2)", "Builds"),
    ]);
  });

  it("returns macOS Documents path", () => {
    const dirs = getDefaultPobBuildsDirs({
      platform: "darwin",
      homeDir: "/Users/exile",
      env: {},
    });
    expect(dirs).toEqual([
      resolve("/Users/exile", "Documents", "Path of Building (PoE2)", "Builds"),
    ]);
  });

  it("returns Linux XDG local share and Documents paths", () => {
    const dirs = getDefaultPobBuildsDirs({
      platform: "linux",
      homeDir: "/home/exile",
      env: {},
    });
    expect(dirs).toEqual([
      resolve("/home/exile", ".local", "share", "Path of Building (PoE2)", "Builds"),
      resolve("/home/exile", "Documents", "Path of Building (PoE2)", "Builds"),
    ]);
  });

  it("prefers EXILE_MCP_POB_BUILDS_DIR when set", () => {
    const customDir = makeTempDir();
    const dirs = getDefaultPobBuildsDirs({
      platform: "win32",
      homeDir: "C:\\Users\\Exile",
      env: { EXILE_MCP_POB_BUILDS_DIR: customDir },
    });
    expect(dirs).toEqual([resolve(customDir)]);
  });
});

describe("listLocalPobBuilds", () => {
  it("discovers nested .xml builds sorted newest-first by mtime", () => {
    const root = makeTempDir();
    const nested = join(root, "Conquerors", "Bossers");
    mkdirSync(nested, { recursive: true });

    const oldestPath = join(root, "Starter Stormweaver.xml");
    const middlePath = join(nested, "Deadeye Ice Shot.xml");
    const newestPath = join(root, "Invoker Crit.xml");
    const ignoredTxt = join(root, "notes.txt");

    writeFileSync(oldestPath, SAMPLE_XML_B, "utf8");
    writeFileSync(middlePath, SAMPLE_XML_A, "utf8");
    writeFileSync(newestPath, SAMPLE_XML_C, "utf8");
    writeFileSync(ignoredTxt, "ignore me", "utf8");

    const t1 = new Date("2026-12-01T10:00:00Z");
    const t2 = new Date("2026-12-10T10:00:00Z");
    const t3 = new Date("2026-12-15T10:00:00Z");
    utimesSync(oldestPath, t1, t1);
    utimesSync(middlePath, t2, t2);
    utimesSync(newestPath, t3, t3);

    const builds = listLocalPobBuilds({ dir: root });
    expect(builds.map((b) => b.name)).toEqual([
      "Invoker Crit",
      "Deadeye Ice Shot",
      "Starter Stormweaver",
    ]);
    expect(builds[1]).toMatchObject({
      name: "Deadeye Ice Shot",
      path: resolve(middlePath),
      relativePath: "Conquerors/Bossers/Deadeye Ice Shot.xml",
      sizeBytes: Buffer.byteLength(SAMPLE_XML_A, "utf8"),
      updatedAt: t2.toISOString(),
    });
  });

  it("supports recursive: false and returns [] for missing directories", () => {
    const root = makeTempDir();
    const nested = join(root, "Sub");
    mkdirSync(nested, { recursive: true });
    writeFileSync(join(root, "TopLevel.xml"), SAMPLE_XML_A, "utf8");
    writeFileSync(join(nested, "NestedOnly.xml"), SAMPLE_XML_B, "utf8");

    const topOnly = listLocalPobBuilds({ dir: root, recursive: false });
    expect(topOnly.map((b) => b.name)).toEqual(["TopLevel"]);

    const missing = listLocalPobBuilds({ dir: join(root, "does-not-exist") });
    expect(missing).toEqual([]);
  });
});

describe("readLocalPobBuild", () => {
  it("resolves exact path, exact filename, and case-insensitive fuzzy basename", () => {
    const root = makeTempDir();
    const nested = join(root, "1.0");
    mkdirSync(nested, { recursive: true });

    const exactPath = join(root, "Alpha.xml");
    const nestedPath = join(nested, "Level 92 Deadeye Ice Shot.xml");
    writeFileSync(exactPath, SAMPLE_XML_B, "utf8");
    writeFileSync(nestedPath, SAMPLE_XML_A, "utf8");

    const byPath = readLocalPobBuild(exactPath);
    expect(byPath).toEqual({
      name: "Alpha",
      path: resolve(exactPath),
      xml: SAMPLE_XML_B,
    });

    const byFilename = readLocalPobBuild("1.0/Level 92 Deadeye Ice Shot.xml", { dir: root });
    expect(byFilename.name).toBe("Level 92 Deadeye Ice Shot");
    expect(byFilename.xml).toBe(SAMPLE_XML_A);

    const byFuzzy = readLocalPobBuild("deadeye shot", { dir: root });
    expect(byFuzzy.path).toBe(resolve(nestedPath));
    expect(byFuzzy.xml).toBe(SAMPLE_XML_A);

    const bySubstring = readLocalPobBuild("ICE SHOT", { dir: root });
    expect(bySubstring.path).toBe(resolve(nestedPath));
  });

  it("throws an informative error when no build matches", () => {
    const root = makeTempDir();
    expect(() => readLocalPobBuild("nonexistent-build", { dir: root })).toThrow(
      /No local PoB2 build matched "nonexistent-build"/,
    );
  });
});
