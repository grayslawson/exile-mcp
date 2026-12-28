import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  getDefaultPobBuildsDirs,
  listLocalPobBuilds,
  readLocalPobBuild,
  saveLocalPobBuild,
  validateLocalPobSaveName,
} from "./localDiscovery.js";
import { decodePobCodeToXml, encodeXmlToPobCode, parsePobBuild } from "./parser.js";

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

describe("encodeXmlToPobCode", () => {
  it("round-trips XML losslessly with decodePobCodeToXml using URL-safe Base64", () => {
    const pobFixture = readFileSync(
      new URL("../eval/fixtures/pobs/deadeye-lightning-arrow.pob", import.meta.url),
      "utf8",
    ).trim();
    const xml = decodePobCodeToXml(pobFixture);
    const reencoded = encodeXmlToPobCode(xml);
    expect(reencoded).not.toContain("+");
    expect(reencoded).not.toContain("/");
    expect(reencoded.startsWith("eN")).toBe(true);
    expect(decodePobCodeToXml(reencoded)).toBe(xml);
    expect(parsePobBuild(reencoded)).toEqual(parsePobBuild(xml));
  });

  it("rejects non-XML input", () => {
    expect(() => encodeXmlToPobCode("")).toThrow(/expected XML/);
    expect(() => encodeXmlToPobCode("not xml")).toThrow(/expected XML/);
  });
});

describe("validateLocalPobSaveName & saveLocalPobBuild", () => {
  const VALID_POB2_XML =
    '<PathOfBuilding2><Build level="94" className="Ranger" ascendClassName="Deadeye"/></PathOfBuilding2>';

  it("normalizes .xml extension, creates missing EXILE_MCP_POB_BUILDS_DIR, and writes atomically", () => {
    expect(validateLocalPobSaveName("Deadeye 1.0 Upgrade")).toBe("Deadeye 1.0 Upgrade.xml");
    expect(validateLocalPobSaveName("  Deadeye Upgrade.XML  ")).toBe("Deadeye Upgrade.xml");

    const parent = makeTempDir();
    const buildsDir = join(parent, "Builds");
    const saved = saveLocalPobBuild("Deadeye 1.0 Upgrade", VALID_POB2_XML, {
      env: { EXILE_MCP_POB_BUILDS_DIR: buildsDir },
    });

    expect(saved.name).toBe("Deadeye 1.0 Upgrade");
    expect(saved.path).toBe(join(realpathSync(buildsDir), "Deadeye 1.0 Upgrade.xml"));
    expect(saved.sizeBytes).toBe(Buffer.byteLength(VALID_POB2_XML, "utf8"));
    expect(readFileSync(saved.path, "utf8")).toBe(VALID_POB2_XML);
    expect(readLocalPobBuild("Deadeye 1.0 Upgrade", { env: { EXILE_MCP_POB_BUILDS_DIR: buildsDir } }).xml).toBe(
      VALID_POB2_XML,
    );
  });

  it("rejects path traversal, separators, hidden names, colons, reserved names, and non-PoB XML", () => {
    const badNames = [
      "",
      "   ",
      ".",
      "..",
      ".xml",
      ".hidden",
      ".hidden.xml",
      "trailing.",
      "../escape.xml",
      "..\\escape.xml",
      "nested/build.xml",
      "nested\\build.xml",
      "/etc/passwd",
      "C:evil.xml",
      "build.xml:stream",
      "bad*name.xml",
      "bad?name.xml",
      "CON",
      "CON.backup.xml",
      "nul.xml",
      "nul.v2.xml",
      "NUL .xml",
      "com1.xml",
      "COM\u00b9.xml",
      "bad\0name.xml",
      "a".repeat(130),
    ];
    for (const bad of badNames) {
      expect(() => validateLocalPobSaveName(bad), `expected "${bad}" to fail`).toThrow();
    }
    expect(() => validateLocalPobSaveName(123 as unknown as string)).toThrow(/filename string/);

    const buildsDir = makeTempDir();
    expect(() => saveLocalPobBuild("NotPob", "<root/>", { dir: buildsDir })).toThrow(/non-PoB XML/);
  });

  it.skipIf(process.platform === "win32")("refuses to overwrite a symbolic link inside the Builds directory", () => {
    const buildsDir = makeTempDir();
    const outsideDir = makeTempDir();
    const outsideFile = join(outsideDir, "victim.xml");
    writeFileSync(outsideFile, "untouched", "utf8");
    const linkPath = join(buildsDir, "SymlinkBuild.xml");
    symlinkSync(outsideFile, linkPath);

    expect(() => saveLocalPobBuild("SymlinkBuild.xml", VALID_POB2_XML, { dir: buildsDir })).toThrow(
      /symbolic link/,
    );
    expect(readFileSync(outsideFile, "utf8")).toBe("untouched");
  });
});

describe("readLocalPobBuild restrictToBuildsDirs", () => {
  it("allows contained .xml files and rejects non-.xml or outside-.xml files", () => {
    const buildsDir = makeTempDir();
    const outsideDir = makeTempDir();
    const insideXml = join(buildsDir, "Good.xml");
    const insideTxt = join(buildsDir, "secret.txt");
    const outsideXml = join(outsideDir, "Outside.xml");

    writeFileSync(insideXml, SAMPLE_XML_A, "utf8");
    writeFileSync(insideTxt, "not a build", "utf8");
    writeFileSync(outsideXml, SAMPLE_XML_B, "utf8");

    expect(readLocalPobBuild(insideXml, { dir: buildsDir, restrictToBuildsDirs: true }).xml).toBe(SAMPLE_XML_A);
    expect(() => readLocalPobBuild(insideTxt, { dir: buildsDir, restrictToBuildsDirs: true })).toThrow(/non-\.xml/i);
    expect(() => readLocalPobBuild(outsideXml, { dir: buildsDir, restrictToBuildsDirs: true })).toThrow(
      /outside allowed Builds directory/i,
    );
  });
});
