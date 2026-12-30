import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, describe, expect, it } from "vitest";
import {
  bundleRuntime,
  findExternalNonNodeImports,
  findUnrewrittenDepth2AssetRefs,
  rewriteRelativeAssetPaths,
} from "./bundle-runtime.mjs";

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(__dirname, "..");
const DIST_CLI = resolve(ROOT, "dist", "mcp", "cli.js");
const DIST_BUNDLE_CLI = resolve(ROOT, "dist-bundle", "cli.js");

const tempDirs: string[] = [];

function makeTempDir(prefix: string): string {
  const dir = mkdtempSync(resolve(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

afterAll(() => {
  for (const dir of tempDirs) {
    rmSync(dir, { recursive: true, force: true });
  }
});

describe("rewriteRelativeAssetPaths", () => {
  it("rewrites depth-2 import.meta.url asset references to depth-1", () => {
    const sample = [
      'const a = fileURLToPath(new URL("../../data/live-catalog-1.0.json", import.meta.url));',
      "const b = fileURLToPath(new URL(`../../data/${filename}`, import.meta.url));",
      'const c = fileURLToPath(new URL("../../apps/overlay/index.html", import.meta.url));',
      "const d = fileURLToPath(new URL('../../skills/poe2/SKILL.md', import.meta.url));",
      'const e = resolve(here, "../../data");',
      'const f = resolve(here, "../../../data");',
      'const g = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..");',
      'const h = fileURLToPath(new URL("../sibling/file.js", import.meta.url));',
    ].join("\n");

    const rewritten = rewriteRelativeAssetPaths(sample, { sourceDepth: 2, targetDepth: 1 });
    expect(rewritten).toContain('new URL("../data/live-catalog-1.0.json", import.meta.url)');
    expect(rewritten).toContain("new URL(`../data/${filename}`, import.meta.url)");
    expect(rewritten).toContain('new URL("../apps/overlay/index.html", import.meta.url)');
    expect(rewritten).toContain("new URL('../skills/poe2/SKILL.md', import.meta.url)");
    expect(rewritten).toContain('resolve(here, "../data")');
    expect(rewritten).toContain('resolve(here, "../../data")');
    expect(rewritten).toContain('resolve(dirname(fileURLToPath(import.meta.url)), "..")');
    expect(rewritten).toContain('new URL("../sibling/file.js", import.meta.url)');
    expect(findUnrewrittenDepth2AssetRefs(rewritten)).toEqual([]);
  });

  it("leaves source unchanged when sourceDepth equals targetDepth", () => {
    const sample = 'const a = new URL("../../data/live-catalog-1.0.json", import.meta.url);';
    expect(rewriteRelativeAssetPaths(sample, { sourceDepth: 2, targetDepth: 2 })).toBe(sample);
  });

  it("detects unrewritten depth-2 asset references", () => {
    const bad = 'const p = new URL("../../data/entities-1.0.json.gz", import.meta.url);';
    expect(findUnrewrittenDepth2AssetRefs(bad)).toHaveLength(1);
    const good = 'const p = new URL("../data/entities-1.0.json.gz", import.meta.url);';
    expect(findUnrewrittenDepth2AssetRefs(good)).toEqual([]);
  });
});

describe("findExternalNonNodeImports", () => {
  it("ignores node: built-ins and unprefixed builtins while flagging bare packages", () => {
    const metafile = {
      outputs: {
        "out/cli.js": {
          imports: [
            { path: "node:fs", kind: "import-statement", external: true },
            { path: "path", kind: "import-statement", external: true },
            { path: "zod", kind: "import-statement", external: true },
            { path: "re2js", kind: "dynamic-import", external: true },
            { path: "./internal.js", kind: "import-statement", external: false },
          ],
        },
      },
    };
    expect(findExternalNonNodeImports(metafile, "out/cli.js")).toEqual(["re2js", "zod"]);
  });
});

describe.skipIf(!existsSync(DIST_CLI))("bundleRuntime integration", () => {
  it("builds runnable single-file CLI and server bundles with zero external non-node imports", async () => {
    const outDir = makeTempDir("exile-mcp-bundle-test-");
    const report = await bundleRuntime({ rootDir: ROOT, outDir, minify: false, server: true });

    expect(report.outputs.map((o) => o.name)).toEqual(["cli", "server"]);
    for (const out of report.outputs) {
      expect(existsSync(out.outfile)).toBe(true);
      expect(out.rawBytes).toBeGreaterThan(0);
      expect(out.gzipBytes).toBeGreaterThan(0);
      expect(out.gzipBytes).toBeLessThan(out.rawBytes);
      expect(findExternalNonNodeImports(out.metafile, out.outRelKey)).toEqual([]);

      const code = readFileSync(out.outfile, "utf8");
      expect(findUnrewrittenDepth2AssetRefs(code)).toEqual([]);
    }

    const cliOut = report.outputs.find((o) => o.name === "cli")!;
    const firstLine = readFileSync(cliOut.outfile, "utf8").split(/\r?\n/)[0];
    expect(firstLine).toBe("#!/usr/bin/env node");

    // Execute CLI from an isolated temp directory with no node_modules/
    const runCwd = makeTempDir("exile-mcp-bundle-cwd-");
    const ver = spawnSync(process.execPath, [cliOut.outfile, "--version"], {
      cwd: runCwd,
      encoding: "utf8",
      env: { ...process.env, EXILE_MCP_NO_UPDATE_CHECK: "1" },
      timeout: 15_000,
    });
    expect(ver.status).toBe(0);
    expect(ver.stdout.trim()).toMatch(/^exile-mcp v\d+\.\d+\.\d+/);

    const help = spawnSync(process.execPath, [cliOut.outfile, "--help"], {
      cwd: runCwd,
      encoding: "utf8",
      env: { ...process.env, EXILE_MCP_NO_UPDATE_CHECK: "1" },
      timeout: 15_000,
    });
    expect(help.status).toBe(0);
    expect(help.stdout.length).toBeGreaterThan(200);
  }, 30_000);

  it("handles MCP tools/list, poe2_search_knowledge, and poe2_regex from an unrelated cwd", async () => {
    const cliPath = existsSync(DIST_BUNDLE_CLI) ? DIST_BUNDLE_CLI : null;
    if (!cliPath) {
      // Built bundle at repo depth is created by `npm run build:bundle`.
      return;
    }

    const runCwd = makeTempDir("exile-mcp-bundle-mcp-cwd-");
    const reqs = [
      {
        jsonrpc: "2.0",
        id: 1,
        method: "initialize",
        params: {
          protocolVersion: "2025-11-25",
          capabilities: {},
          clientInfo: { name: "bundle-runtime-test", version: "1.0.0" },
        },
      },
      { jsonrpc: "2.0", id: 2, method: "tools/list", params: {} },
      {
        jsonrpc: "2.0",
        id: 3,
        method: "tools/call",
        params: { name: "poe2_search_knowledge", arguments: { query: "Spirit", limit: 2 } },
      },
      {
        jsonrpc: "2.0",
        id: 4,
        method: "tools/call",
        params: { name: "poe2_regex", arguments: { kind: "waystone", min_quant: 80, min_pack_size: 20 } },
      },
    ];
    const input = `${reqs.map((r) => JSON.stringify(r)).join("\n")}\n`;
    const res = spawnSync(process.execPath, [cliPath], {
      cwd: runCwd,
      input,
      encoding: "utf8",
      env: { ...process.env, EXILE_MCP_PROFILE: "full", EXILE_MCP_NO_UPDATE_CHECK: "1" },
      timeout: 30_000,
    });
    expect(res.status).toBe(0);
    const messages = res.stdout
      .trim()
      .split(/\r?\n/)
      .filter(Boolean)
      .map((line) => JSON.parse(line) as { id: number; error?: unknown; result?: Record<string, unknown> });

    expect(messages).toHaveLength(4);
    const toolsMsg = messages.find((m) => m.id === 2);
    expect(Array.isArray(toolsMsg?.result?.tools)).toBe(true);
    expect((toolsMsg?.result?.tools as unknown[]).length).toBeGreaterThanOrEqual(60);

    const searchMsg = messages.find((m) => m.id === 3);
    expect(searchMsg?.error).toBeUndefined();
    expect(searchMsg?.result?.isError).toBeFalsy();
    const searchContent = searchMsg?.result?.content as Array<{ text?: string }> | undefined;
    expect(searchContent?.[0]?.text ?? "").toContain("Spirit");

    const regexMsg = messages.find((m) => m.id === 4);
    expect(regexMsg?.error).toBeUndefined();
    expect(regexMsg?.result?.isError).toBeFalsy();
    const regexContent = regexMsg?.result?.content as Array<{ text?: string }> | undefined;
    expect(regexContent?.[0]?.text ?? "").toContain("waystone");
  }, 30_000);
});
