import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { afterEach, describe, expect, it } from "vitest";
import { clearRepoRootCache, getRepoRoot, resolveDataPath, resolveRepoPath } from "./paths.js";

const tempDirs: string[] = [];
const originalEnvRoot = process.env.EXILE_MCP_ROOT;

function makeTempDir(prefix = "exile-paths-"): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  if (originalEnvRoot === undefined) {
    delete process.env.EXILE_MCP_ROOT;
  } else {
    process.env.EXILE_MCP_ROOT = originalEnvRoot;
  }
  clearRepoRootCache();
  while (tempDirs.length > 0) {
    rmSync(tempDirs.pop()!, { recursive: true, force: true });
  }
});

describe("paths helpers", () => {
  it("resolves the current repository root with package.json name=exile-mcp", () => {
    delete process.env.EXILE_MCP_ROOT;
    clearRepoRootCache();
    const root = getRepoRoot();
    const pkgPath = resolveRepoPath("package.json");
    expect(existsSync(pkgPath)).toBe(true);
    const pkg = JSON.parse(readFileSync(pkgPath, "utf8")) as { name?: string };
    expect(pkg.name).toBe("exile-mcp");
    expect(resolveDataPath("live-catalog-1.0.json")).toBe(join(root, "data", "live-catalog-1.0.json"));
    expect(existsSync(resolveDataPath("live-catalog-1.0.json"))).toBe(true);
  });

  it("finds repo root from depth-1 layout (dist-bundle/*.js)", () => {
    delete process.env.EXILE_MCP_ROOT;
    const root = makeTempDir("exile-paths-d1-");
    const bundleDir = join(root, "dist-bundle");
    mkdirSync(bundleDir, { recursive: true });
    writeFileSync(join(root, "package.json"), JSON.stringify({ name: "exile-mcp" }), "utf8");
    const entryUrl = pathToFileURL(join(bundleDir, "cli.js")).href;

    expect(getRepoRoot(entryUrl)).toBe(resolve(root));
  });

  it("finds repo root from depth-2 layout (dist/<pkg>/*.js)", () => {
    delete process.env.EXILE_MCP_ROOT;
    const root = makeTempDir("exile-paths-d2-");
    const subDir = join(root, "dist", "data");
    mkdirSync(subDir, { recursive: true });
    writeFileSync(join(root, "package.json"), JSON.stringify({ name: "exile-mcp" }), "utf8");
    const entryUrl = pathToFileURL(join(subDir, "pools.js")).href;

    expect(getRepoRoot(entryUrl)).toBe(resolve(root));
  });

  it("falls back to a bundled data/ marker sibling when package.json is absent and skips src/data false positives", () => {
    delete process.env.EXILE_MCP_ROOT;
    const root = makeTempDir("exile-paths-data-only-");
    const srcDataDir = join(root, "src", "data");
    const realDataDir = join(root, "data");
    mkdirSync(srcDataDir, { recursive: true });
    mkdirSync(realDataDir, { recursive: true });
    writeFileSync(join(realDataDir, "live-catalog-1.0.json"), "{}", "utf8");

    const entryUrl = pathToFileURL(join(srcDataDir, "pools.js")).href;
    expect(getRepoRoot(entryUrl)).toBe(resolve(root));
  });

  it("prefers package.json name=exile-mcp over a closer unrelated package.json", () => {
    delete process.env.EXILE_MCP_ROOT;
    const root = makeTempDir("exile-paths-nested-pkg-");
    const inner = join(root, "dist", "mcp");
    mkdirSync(inner, { recursive: true });
    writeFileSync(join(root, "package.json"), JSON.stringify({ name: "exile-mcp" }), "utf8");
    writeFileSync(join(root, "dist", "package.json"), JSON.stringify({ name: "unrelated" }), "utf8");

    const entryUrl = pathToFileURL(join(inner, "cli.js")).href;
    expect(getRepoRoot(entryUrl)).toBe(resolve(root));
  });

  it("honors EXILE_MCP_ROOT env override even when fromMetaUrl is provided", () => {
    const customRoot = makeTempDir("exile-paths-env-");
    process.env.EXILE_MCP_ROOT = customRoot;

    const otherRoot = makeTempDir("exile-paths-other-");
    mkdirSync(join(otherRoot, "dist-bundle"), { recursive: true });
    writeFileSync(join(otherRoot, "package.json"), JSON.stringify({ name: "exile-mcp" }), "utf8");
    const entryUrl = pathToFileURL(join(otherRoot, "dist-bundle", "cli.js")).href;

    expect(getRepoRoot(entryUrl)).toBe(resolve(customRoot));
    expect(resolveRepoPath("apps", "overlay", "index.html")).toBe(
      join(resolve(customRoot), "apps", "overlay", "index.html"),
    );
    expect(resolveDataPath("mod-pools-1.0.json.gz")).toBe(
      join(resolve(customRoot), "data", "mod-pools-1.0.json.gz"),
    );
  });

  it("memoizes repeated lookups for the same start directory", () => {
    delete process.env.EXILE_MCP_ROOT;
    const root = makeTempDir("exile-paths-memo-");
    const sub = join(root, "dist-bundle");
    mkdirSync(sub, { recursive: true });
    writeFileSync(join(root, "package.json"), JSON.stringify({ name: "exile-mcp" }), "utf8");
    const entryUrl = pathToFileURL(join(sub, "cli.js")).href;

    expect(getRepoRoot(entryUrl)).toBe(resolve(root));
    // Remove package.json; memoized lookup should still return the cached root.
    rmSync(join(root, "package.json"));
    expect(getRepoRoot(entryUrl)).toBe(resolve(root));

    clearRepoRootCache();
    expect(getRepoRoot(entryUrl)).not.toBe(resolve(root));
  });
});
