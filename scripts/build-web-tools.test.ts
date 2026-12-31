import { execFileSync } from "node:child_process";
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { afterAll, describe, expect, it } from "vitest";
import { readFileSync as readFsFileSync } from "node:fs";
import { gunzipSync } from "node:zlib";
import {
  checkRegexBrowserBundles,
  generateCraftBrowserFiles,
  generateFilterBrowserFiles,
  generateRegexBrowserFiles,
} from "./build-web-tools.mjs";

const ROOT = resolve(import.meta.dirname, "..");
const SCRIPT_PATH = join(ROOT, "scripts", "build-web-tools.mjs");
const WEBSITE_LIB = join(ROOT, "website", "public", "regex", "lib");
const SITE_LIB = join(ROOT, "site", "regex", "lib");
const WEBSITE_FILTER_ENGINE = join(ROOT, "website", "public", "filter", "lib", "filter-engine.js");
const WEBSITE_CRAFT_ENGINE = join(ROOT, "website", "public", "craft", "lib", "craft-engine.js");
const WEBSITE_MOD_POOLS_GZ = join(ROOT, "website", "public", "data", "mod-pools-1.0.json.gz");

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

  it("keeps filter-engine.js and craft-engine.js browser-safe and functional without global Buffer", async () => {
    const filterGen = await generateFilterBrowserFiles();
    const craftGen = await generateCraftBrowserFiles();
    const filterCode = filterGen.get("filter-engine.js") ?? "";
    const craftCode = craftGen.get("craft-engine.js") ?? "";

    expect(filterCode).not.toMatch(/from\s+["']node:/);
    expect(filterCode).not.toMatch(/require\s*\(\s*["']node:/);
    expect(craftCode).not.toMatch(/from\s+["']node:/);
    expect(craftCode).not.toMatch(/require\s*\(\s*["']node:/);
    expect(readFsFileSync(WEBSITE_FILTER_ENGINE, "utf8").replace(/\r\n/g, "\n")).toBe(filterCode);
    expect(readFsFileSync(WEBSITE_CRAFT_ENGINE, "utf8").replace(/\r\n/g, "\n")).toBe(craftCode);

    const origBuffer = (globalThis as { Buffer?: typeof Buffer }).Buffer;
    const poolsJson = JSON.parse(gunzipSync(readFsFileSync(WEBSITE_MOD_POOLS_GZ)).toString("utf8"));
    try {
      (globalThis as { Buffer?: typeof Buffer }).Buffer = undefined;

      const filterMod = await import(pathToFileURL(WEBSITE_FILTER_ENGINE).href);
      const audit = filterMod.auditLootFilter({
        filter_text: 'Show\n  BaseType == "Crimson Copper" "Orb of Alteration"\n  PlayAlertSound 24 350\nHide\n  BaseType == "Divine Orb"\n  LinkedSockets >= 4\n',
      });
      expect(audit.verdict).toBe("unsafe");
      expect(audit.deprecated_basetypes.some((d: { baseType: string }) => d.baseType === "Crimson Copper")).toBe(true);
      expect(audit.grammar_diagnostics.length).toBeGreaterThanOrEqual(3);

      const patched = filterMod.patchLootFilter({
        filter_text: 'Hide\n  BaseType == "Divine Orb"\n',
        unhide_basetypes: ["Divine Orb"],
      });
      expect(patched.changes.length).toBeGreaterThan(0);
      expect(patched.audit?.verdict).toBe("safe");

      const craftMod = await import(pathToFileURL(WEBSITE_CRAFT_ENGINE).href);
      craftMod.setBundledModPools(poolsJson);
      const ringRaw = [
        "Item Class: Rings",
        "Rarity: Rare",
        "Storm Coil",
        "Breach Ring",
        "--------",
        "Item Level: 78",
        "--------",
        "+64 to maximum Life",
        "+38% to Lightning Resistance",
        "+29% to Cold Resistance",
        "Adds 14 to 26 Fire Damage to Attacks (desecrated)",
        "+11 to Light Radius",
      ].join("\n");
      const parsed = craftMod.parsePoe2Item(ringRaw);
      expect(parsed.baseType).toBe("Breach Ring");
      expect(parsed.ilvl).toBe(78);
      expect(parsed.desecrated.length).toBe(1);

      const pool = craftMod.resolveBundledModPool("Breach Ring");
      expect(pool?.itemClass).toBe("Rings");
      const ss = craftMod.computeIlvlSweetspot({ pool, targets: ["to maximum Life"], lever: "exalt" });
      expect(ss.bestIlvl).toBeGreaterThan(0);
      expect(ss.bestHitProbability).toBeGreaterThan(0);

      const odds = craftMod.computeCraftOdds({ pool, ilvl: 78, target: "to maximum Life", lever: "exalt" });
      expect(odds.hitProbability).toBeGreaterThan(0);

      const state = craftMod.itemStateFromText(ringRaw, { pool });
      const fracCheck = craftMod.validateCraftStep(state, { action: "Fracturing Orb" });
      expect(fracCheck.result.status).toBe("ok");

      const liveOmens = craftMod.getLiveCatalogOmens();
      expect(liveOmens.names.size).toBeGreaterThan(20);
    } finally {
      (globalThis as { Buffer?: typeof Buffer }).Buffer = origBuffer;
    }
  });
});
