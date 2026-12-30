import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";
import {
  buildSeaConfig,
  collectBundleEntries,
  supportsBuiltInBuildSea,
} from "./build-desktop-bundle.mjs";
import {
  collectRuntimeNodeModuleEntries,
  resolveProductionPackages,
} from "./build-mcpb.mjs";

const tempDirs: string[] = [];

function makeTempDir(prefix = "exile-mcp-pack-"): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

function writeFiles(root: string, files: Record<string, string>): void {
  for (const [relPath, content] of Object.entries(files)) {
    const abs = join(root, relPath);
    mkdirSync(dirname(abs), { recursive: true });
    writeFileSync(abs, content, "utf8");
  }
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) {
      rmSync(dir, { recursive: true, force: true });
    }
  }
});

describe("runtime node_modules packaging", () => {
  it("returns empty arrays when dependencies is omitted or empty (even without node_modules)", () => {
    const root = makeTempDir();
    expect(resolveProductionPackages(root, { name: "empty", version: "1.0.0" })).toEqual([]);
    expect(resolveProductionPackages(root, { name: "empty", version: "1.0.0", dependencies: {} })).toEqual([]);
    expect(
      collectRuntimeNodeModuleEntries(root, {
        name: "empty",
        version: "1.0.0",
        dependencies: {},
        devDependencies: { typescript: "^7.0.0" },
      }),
    ).toEqual([]);
  });

  it("collects direct, transitive, scoped, and nested dependencies while excluding devDependencies and non-runtime files", () => {
    const root = makeTempDir();
    const pkg = {
      name: "demo",
      version: "1.0.0",
      dependencies: {
        "pkg-a": "^1.0.0",
        "@scope/util": "^2.0.0",
      },
      devDependencies: {
        "dev-only": "^1.0.0",
      },
    };

    writeFiles(root, {
      "package.json": JSON.stringify(pkg),
      "node_modules/.bin/dev-only": "#!/bin/sh\necho dev\n",
      "node_modules/.cache/cache.json": "{}",
      "node_modules/dev-only/package.json": JSON.stringify({ name: "dev-only", version: "1.0.0" }),
      "node_modules/dev-only/index.js": "export const dev = true;\n",
      "node_modules/pkg-a/package.json": JSON.stringify({
        name: "pkg-a",
        version: "1.0.0",
        dependencies: {
          "pkg-b": "^1.0.0",
          "pkg-nested": "^1.0.0",
        },
        devDependencies: {
          "pkg-a-dev": "^1.0.0",
        },
      }),
      "node_modules/pkg-a/index.js": "module.exports = require('pkg-b');\n",
      "node_modules/pkg-a/index.mjs": "export const a = 1;\n",
      "node_modules/pkg-a/index.cjs": "module.exports = 1;\n",
      "node_modules/pkg-a/index.js.map": "{}",
      "node_modules/pkg-a/index.d.ts": "export declare const a: number;\n",
      "node_modules/pkg-a/src/raw.ts": "export const raw = 1;\n",
      "node_modules/pkg-a/README.md": "# pkg-a\n",
      "node_modules/pkg-a/CHANGELOG.md": "# changes\n",
      "node_modules/pkg-a/LICENSE": "MIT\n",
      "node_modules/pkg-a/data.json": '{"ok":true}\n',
      "node_modules/pkg-a/.DS_Store": "junk",
      "node_modules/pkg-a/test/a.test.js": "test\n",
      "node_modules/pkg-a/tests/b.test.js": "test\n",
      "node_modules/pkg-a/__tests__/c.test.js": "test\n",
      "node_modules/pkg-a/docs/guide.md": "docs\n",
      "node_modules/pkg-a/node_modules/pkg-nested/package.json": JSON.stringify({
        name: "pkg-nested",
        version: "1.0.0",
      }),
      "node_modules/pkg-a/node_modules/pkg-nested/index.js": "module.exports = 'nested';\n",
      "node_modules/pkg-a/node_modules/unreferenced/package.json": JSON.stringify({
        name: "unreferenced",
        version: "1.0.0",
      }),
      "node_modules/pkg-a/node_modules/unreferenced/index.js": "module.exports = 'nope';\n",
      "node_modules/pkg-b/package.json": JSON.stringify({
        name: "pkg-b",
        version: "1.0.0",
        dependencies: {
          "pkg-a": "^1.0.0", // circular dep
        },
      }),
      "node_modules/pkg-b/index.js": "module.exports = 'b';\n",
      "node_modules/@scope/util/package.json": JSON.stringify({ name: "@scope/util", version: "2.0.0" }),
      "node_modules/@scope/util/dist/util.mjs": "export const u = 2;\n",
      "node_modules/@scope/util/dist/util.d.mts": "export declare const u: number;\n",
    });

    const packages = resolveProductionPackages(root, pkg);
    expect(packages.map((p: { relPath: string }) => p.relPath)).toEqual([
      "node_modules/@scope/util",
      "node_modules/pkg-a",
      "node_modules/pkg-a/node_modules/pkg-nested",
      "node_modules/pkg-b",
    ]);

    const entries = collectRuntimeNodeModuleEntries(root, pkg);
    const names = entries.map((e: { name: string }) => e.name).sort();
    expect(names).toEqual([
      "node_modules/@scope/util/dist/util.mjs",
      "node_modules/@scope/util/package.json",
      "node_modules/pkg-a/LICENSE",
      "node_modules/pkg-a/data.json",
      "node_modules/pkg-a/index.cjs",
      "node_modules/pkg-a/index.js",
      "node_modules/pkg-a/index.mjs",
      "node_modules/pkg-a/node_modules/pkg-nested/index.js",
      "node_modules/pkg-a/node_modules/pkg-nested/package.json",
      "node_modules/pkg-a/package.json",
      "node_modules/pkg-b/index.js",
      "node_modules/pkg-b/package.json",
    ]);

    const prefixed = collectRuntimeNodeModuleEntries(root, pkg, "exile-mcp-win-portable");
    expect(prefixed.every((e: { name: string }) => e.name.startsWith("exile-mcp-win-portable/node_modules/"))).toBe(true);
    expect(prefixed.length).toBe(entries.length);
  });

  it("throws a clear error when a declared runtime dependency is missing", () => {
    const root = makeTempDir();
    expect(() =>
      resolveProductionPackages(root, {
        name: "missing-dep",
        version: "1.0.0",
        dependencies: { zod: "^4.0.0" },
      }),
    ).toThrow(/Runtime dependency "zod" listed in package\.json was not found in node_modules/);
  });

  it("includes production node_modules in collectBundleEntries when dependencies is non-empty", () => {
    const root = makeTempDir();
    writeFiles(root, {
      "package.json": JSON.stringify({
        name: "exile-mcp",
        version: "1.1.0",
        dependencies: { zod: "^4.0.0" },
        devDependencies: { vitest: "^5.0.0" },
      }),
      "dist/mcp/cli.js": "console.log('hi');\n",
      "data/sample.json": "{}\n",
      "apps/overlay/index.html": "<!doctype html>\n",
      "apps/launcher/ExileMCP.cmd": "@echo off\n",
      "node_modules/zod/package.json": JSON.stringify({ name: "zod", version: "4.0.0" }),
      "node_modules/zod/index.js": "export const z = {};\n",
      "node_modules/vitest/package.json": JSON.stringify({ name: "vitest", version: "5.0.0" }),
      "node_modules/vitest/index.js": "export const v = {};\n",
      "node_modules/.bin/vitest": "#!/bin/sh\n",
    });

    const { entries } = collectBundleEntries(root);
    const names = entries.map((e: { name: string }) => e.name);
    expect(names).toContain("exile-mcp-win-portable/node_modules/zod/index.js");
    expect(names).toContain("exile-mcp-win-portable/node_modules/zod/package.json");
    expect(names.some((n: string) => n.includes("node_modules/vitest"))).toBe(false);
    expect(names.some((n: string) => n.includes("node_modules/.bin"))).toBe(false);
  });
});

describe("Node SEA config & version gating", () => {
  it("enables built-in --build-sea on Node 25.5+ and 26+ only", () => {
    expect(supportsBuiltInBuildSea("24.0.0")).toBe(false);
    expect(supportsBuiltInBuildSea("v24.19.0")).toBe(false);
    expect(supportsBuiltInBuildSea("25.4.9")).toBe(false);
    expect(supportsBuiltInBuildSea("25.5.0")).toBe(true);
    expect(supportsBuiltInBuildSea("26.0.0")).toBe(true);
    expect(supportsBuiltInBuildSea("v26.3.1")).toBe(true);
  });

  it("emits direct executable config on Node 26 and blob config on Node 24", () => {
    const sea26 = buildSeaConfig({
      entryPath: "/tmp/sea-entry.cjs",
      exePath: "/tmp/exile-mcp",
      blobPath: "/tmp/sea-prep.blob",
      nodeVersion: "26.1.0",
    });
    expect(sea26).toEqual({
      main: "/tmp/sea-entry.cjs",
      mainFormat: "commonjs",
      output: "/tmp/exile-mcp",
      disableExperimentalSEAWarning: true,
      useSnapshot: false,
      useCodeCache: false,
    });

    const sea24 = buildSeaConfig({
      entryPath: "/tmp/sea-entry.cjs",
      exePath: "/tmp/exile-mcp",
      blobPath: "/tmp/sea-prep.blob",
      nodeVersion: "24.19.0",
    });
    expect(sea24).toEqual({
      main: "/tmp/sea-entry.cjs",
      output: "/tmp/sea-prep.blob",
      disableExperimentalSEAWarning: true,
      useSnapshot: false,
      useCodeCache: false,
    });
  });
});

describe("Dockerfile & desktop packaging invariants", () => {
  const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");

  it("ships production-only node_modules in the final Dockerfile stage as non-root", () => {
    const dockerfile = readFileSync(join(repoRoot, "Dockerfile"), "utf8");
    const stages = dockerfile.split(/(?=^FROM\s+)/im).filter((s) => /^FROM\s+/i.test(s.trim()));
    expect(stages.length).toBeGreaterThanOrEqual(3);

    const prodDepsStage = stages.find((s) => /\bnpm ci\b[^\n]*--omit=dev\b/.test(s));
    expect(prodDepsStage).toBeDefined();
    const prodStageName = prodDepsStage!.match(/^FROM\s+\S+\s+\S+\s+AS\s+(\S+)/im)?.[1];
    expect(prodStageName).toBeTruthy();

    const finalStage = stages[stages.length - 1]!;
    expect(finalStage).toMatch(
      new RegExp(`^COPY\\s+--from=${prodStageName}\\s+/app/node_modules\\s+\\./node_modules\\s*$`, "m"),
    );
    expect(finalStage).toMatch(/^USER\s+node\s*$/m);
  });

  it("mentions node_modules/ alongside dist/, data/, and apps/overlay/ in the Node 24 SEA fallback hint", () => {
    const script = readFileSync(join(repoRoot, "scripts", "build-desktop-bundle.mjs"), "utf8");
    expect(script).toContain(
      "Place the resulting executable beside the extracted dist/, data/, node_modules/, and apps/overlay/ folders.",
    );
  });
});
