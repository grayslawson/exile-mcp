import { execFileSync } from "node:child_process";
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { afterAll, describe, expect, it } from "vitest";
import { checkRegexBrowserBundles, generateRegexBrowserFiles } from "./build-web-tools.mjs";

const ROOT = resolve(import.meta.dirname, "..");
const SCRIPT_PATH = join(ROOT, "scripts", "build-web-tools.mjs");
const WEBSITE_LIB = join(ROOT, "website", "public", "regex", "lib");
const SITE_LIB = join(ROOT, "site", "regex", "lib");

interface BrowserCompilerModule {
  compileDecimalRangeRegex: (lo: number, hi: number) => string;
  generatePoe2NumberRegex: (minVal: number, round10?: boolean, includeFourPlusDigits?: boolean) => string;
  compilePoe2Regex: (input: Record<string, unknown>) => {
    regex: string;
    char_length: number;
    within_client_limit: boolean;
    false_positives: number;
    false_negatives: number;
  };
}

const tempDirs: string[] = [];

afterAll(() => {
  for (const dir of tempDirs) {
    rmSync(dir, { recursive: true, force: true });
  }
});

describe("scripts/build-web-tools.mjs web regex bundles", () => {
  it("passes `node scripts/build-web-tools.mjs --check` with zero drift", () => {
    const output = execFileSync(process.execPath, [SCRIPT_PATH, "--check"], {
      cwd: ROOT,
      encoding: "utf8",
    });
    expect(output).toContain("Web regex bundles are in sync");
    expect(output).toContain("site/regex/lib");
    expect(output).toContain("website/public/regex/lib");
  });

  it("keeps website/public/regex/lib and site/regex/lib byte-for-byte identical and browser-safe", async () => {
    const generated = await generateRegexBrowserFiles();
    expect([...generated.keys()].sort()).toEqual([
      "data/regex-mod-tables.js",
      "data/waystone-mods.js",
      "regex/compiler.js",
    ]);

    for (const rel of generated.keys()) {
      const webContent = readFileSync(join(WEBSITE_LIB, rel), "utf8").replace(/\r\n/g, "\n");
      const siteContent = readFileSync(join(SITE_LIB, rel), "utf8").replace(/\r\n/g, "\n");
      expect(webContent).toBe(siteContent);
      expect(webContent).not.toMatch(/from\s+["']node:/);
      expect(webContent).not.toMatch(/require\s*\(\s*["']node:/);
      expect(webContent).not.toMatch(/from\s+["']re2js["']/);
    }
  });

  it("detects modified, missing, and extra files in checkRegexBrowserBundles", async () => {
    const tmp = mkdtempSync(join(tmpdir(), "exile-mcp-web-regex-drift-"));
    tempDirs.push(tmp);
    const libDir = join(tmp, "regex", "lib");
    mkdirSync(join(libDir, "regex"), { recursive: true });
    mkdirSync(join(libDir, "data"), { recursive: true });

    const generated = await generateRegexBrowserFiles();
    writeFileSync(join(libDir, "regex", "compiler.js"), `${generated.get("regex/compiler.js")}\n// drifted\n`, "utf8");
    writeFileSync(join(libDir, "data", "waystone-mods.js"), generated.get("data/waystone-mods.js") ?? "", "utf8");
    // Omit data/regex-mod-tables.js (missing) and add unexpected data/pools.js (extra)
    writeFileSync(join(libDir, "data", "pools.js"), "export {};\n", "utf8");

    const result = await checkRegexBrowserBundles([libDir]);
    expect(result.ok).toBe(false);
    expect(result.drift.some((d: string) => d.includes("drifted file:") && d.includes("regex/compiler.js"))).toBe(true);
    expect(result.drift.some((d: string) => d.includes("missing file:") && d.includes("data/regex-mod-tables.js"))).toBe(true);
    expect(result.drift.some((d: string) => d.includes("unexpected extra file:") && d.includes("data/pools.js"))).toBe(true);
  });

  it.each([
    ["website/public", join(WEBSITE_LIB, "regex", "compiler.js")],
    ["site", join(SITE_LIB, "regex", "compiler.js")],
  ])("generated %s compiler.js includes PR #301 fixes and compiles waystone regex end-to-end", async (_label, compilerPath) => {
    const mod = (await import(pathToFileURL(compilerPath).href)) as BrowserCompilerModule;

    // PR #301 fix #1: sign-crossing decimal range
    const decPat = mod.compileDecimalRangeRegex(-0.1, 1);
    const decRe = new RegExp(`^(?:${decPat})$`);
    expect(decRe.test("0.5")).toBe(true);
    expect(decRe.test("0")).toBe(true);
    expect(decRe.test("-0.1")).toBe(true);
    expect(decRe.test("1")).toBe(true);
    expect(decRe.test("1.1")).toBe(false);
    expect(decRe.test("-0.2")).toBe(false);

    // PR #301 fix #2: 4+-digit matching for minVal=1
    const numPat = mod.generatePoe2NumberRegex(1, false, true);
    const numRe = new RegExp(`^(?:${numPat})%$`);
    expect(numRe.test("1%")).toBe(true);
    expect(numRe.test("9%")).toBe(true);
    expect(numRe.test("10%")).toBe(true);
    expect(numRe.test("999%")).toBe(true);
    expect(numRe.test("1000%")).toBe(true);
    expect(numRe.test("12345%")).toBe(true);
    expect(numRe.test("0%")).toBe(false);

    // End-to-end compilation exercising bundled re2js + external data tables + stubbed pools
    const compiled = mod.compilePoe2Regex({
      domain: "waystone",
      build_preset: "es_ci",
      max_chars: 50,
    });
    expect(compiled.regex.length).toBeGreaterThan(0);
    expect(compiled.within_client_limit).toBe(true);
    expect(compiled.char_length).toBeLessThanOrEqual(50);
    expect(compiled.false_positives).toBe(0);
    expect(compiled.false_negatives).toBe(0);
  });
});
