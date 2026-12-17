import { createHash } from "node:crypto";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";
import {
  buildUpdateAvailableNotice,
  checkForUpdate,
  compareSemver,
  detectInstallMethod,
  EXILE_MCP_REPO,
  formatUpdateStderrBanner,
  formatUpgradeInstructions,
  parseSha256Sums,
  readCachedUpdateCheck,
  resolveLatestReleaseAssetUrls,
  updateModPoolData,
} from "./upgrade.js";

const tempDirs: string[] = [];

afterEach(() => {
  while (tempDirs.length) {
    rmSync(tempDirs.pop()!, { recursive: true, force: true });
  }
});

describe("exile-mcp upgrade & hot data updates", () => {
  it("compares semver strings accurately including prereleases", () => {
    expect(compareSemver("0.2.0", "0.2.1")).toBe(-1);
    expect(compareSemver("0.2.0", "v0.2.0")).toBe(0);
    expect(compareSemver("1.0.0", "0.9.9")).toBe(1);
    expect(compareSemver("0.2.0", "1.0.0-rc.1")).toBe(-1);
    expect(compareSemver("0.4.0-alpha.1", "0.4.0-alpha.2")).toBe(-1);
    expect(compareSemver("0.4.0-alpha.2", "0.4.0")).toBe(-1);
  });

  it("checks npm/GitHub for updates and caches result", async () => {
    const dir = mkdtempSync(join(tmpdir(), "exile-mcp-upd-"));
    tempDirs.push(dir);
    const cacheFile = join(dir, "update-check.json");

    const fakeFetch: typeof fetch = (async () =>
      new Response(JSON.stringify({ version: "1.0.0" }), {
        status: 200,
        headers: { "content-type": "application/json" },
      })) as unknown as typeof fetch;

    const first = await checkForUpdate({
      currentVersion: "0.2.0",
      fetchImpl: fakeFetch,
      cacheFile,
    });
    expect(first.latestVersion).toBe("1.0.0");
    expect(first.updateAvailable).toBe(true);
    expect(first.source).toBe("npm");
    expect(existsSync(cacheFile)).toBe(true);

    const cached = await checkForUpdate({
      currentVersion: "0.2.0",
      fetchImpl: (async () => {
        throw new Error("should not call network when cached");
      }) as unknown as typeof fetch,
      cacheFile,
    });
    expect(cached.source).toBe("cache");
    expect(cached.updateAvailable).toBe(true);
  });

  it("detects install methods and produces actionable upgrade commands", () => {
    expect(detectInstallMethod("/nix/store/abc-exile-mcp/bin/exile-mcp", {}, false)).toBe("nix");
    expect(detectInstallMethod("/app/dist/cli.js", {}, true)).toBe("docker");
    expect(detectInstallMethod("/app/dist/cli.js", { KUBERNETES_SERVICE_HOST: "10.0.0.1" }, true)).toBe("kubernetes");
    expect(formatUpgradeInstructions("kubernetes", "1.0.0")).toContain("helm upgrade");
    expect(formatUpgradeInstructions("npx", "1.0.0")).toContain("exile-mcp@latest");
  });

  it("validates and atomically installs mod-pool updates, rejecting corrupt payloads", async () => {
    const dir = mkdtempSync(join(tmpdir(), "exile-mcp-data-upd-"));
    tempDirs.push(dir);
    const targetPath = join(dir, "mod-pools-1.0.json.gz");

    // Reject non-HTTPS remote URLs
    const badScheme = await updateModPoolData({ url: "http://evil.example/mod-pools.json.gz", targetPath });
    expect(badScheme.ok).toBe(false);
    expect(existsSync(targetPath)).toBe(false);

    // Reject corrupt payload without touching disk
    const corrupt = await updateModPoolData({
      url: "https://github.com/grayslawson/exile-mcp/releases/latest/download/mod-pools-1.0.json.gz",
      targetPath,
      fetchImpl: (async () => new Response("not-valid-json", { status: 200 })) as unknown as typeof fetch,
    });
    expect(corrupt.ok).toBe(false);
    expect(existsSync(targetPath)).toBe(false);

    // Accept valid real bundled mod-pools-1.0.json.gz with SHA-256 verification
    const realGz = readFileSync(fileURLToPath(new URL("../../data/mod-pools-1.0.json.gz", import.meta.url)));
    const expectedHash = createHash("sha256").update(realGz).digest("hex");
    expect(parseSha256Sums(`${expectedHash}  data/mod-pools-1.0.json.gz\n`)).toBe(expectedHash);

    const badHash = await updateModPoolData({
      url: "https://github.com/grayslawson/exile-mcp/releases/latest/download/mod-pools-1.0.json.gz",
      expectedSha256: "0".repeat(64),
      targetPath,
      fetchImpl: (async () => new Response(realGz, { status: 200 })) as unknown as typeof fetch,
    });
    expect(badHash.ok).toBe(false);
    expect(badHash.error).toContain("SHA-256 mismatch");
    expect(existsSync(targetPath)).toBe(false);

    const ok = await updateModPoolData({
      url: "https://github.com/grayslawson/exile-mcp/releases/latest/download/mod-pools-1.0.json.gz",
      expectedSha256: expectedHash,
      targetPath,
      fetchImpl: (async () => new Response(realGz, { status: 200 })) as unknown as typeof fetch,
    });
    expect(ok.ok).toBe(true);
    expect(ok.checksumVerified).toBe(true);
    expect(ok.sha256).toBe(expectedHash);
    expect(ok.validation.ok).toBe(true);
    expect(ok.validation.stats.classes).toBeGreaterThanOrEqual(50);
    expect(existsSync(targetPath)).toBe(true);
  });

  it("resolves prerelease asset URLs via GitHub /releases list when --url is omitted", async () => {
    const dir = mkdtempSync(join(tmpdir(), "exile-mcp-prerelease-upd-"));
    tempDirs.push(dir);
    const targetPath = join(dir, "mod-pools-1.0.json.gz");
    const realGz = readFileSync(fileURLToPath(new URL("../../data/mod-pools-1.0.json.gz", import.meta.url)));
    const expectedHash = createHash("sha256").update(realGz).digest("hex");

    const fakeFetch: typeof fetch = (async (url: string | URL | Request) => {
      const s = String(url);
      if (s.includes("/releases?per_page=5")) {
        return new Response(
          JSON.stringify([
            {
              tag_name: "v0.4.0-alpha.2",
              prerelease: true,
              draft: false,
              assets: [
                {
                  name: "mod-pools-1.0.json.gz",
                  browser_download_url: "https://github.com/grayslawson/exile-mcp/releases/download/v0.4.0-alpha.2/mod-pools-1.0.json.gz",
                },
                {
                  name: "SHA256SUMS.txt",
                  browser_download_url: "https://github.com/grayslawson/exile-mcp/releases/download/v0.4.0-alpha.2/SHA256SUMS.txt",
                },
              ],
            },
          ]),
          { status: 200 },
        );
      }
      if (s.includes("v0.4.0-alpha.2/mod-pools-1.0.json.gz")) {
        return new Response(realGz, { status: 200 });
      }
      if (s.includes("v0.4.0-alpha.2/SHA256SUMS.txt")) {
        return new Response(`${expectedHash}  data/mod-pools-1.0.json.gz\n`, { status: 200 });
      }
      return new Response("not found", { status: 404 });
    }) as unknown as typeof fetch;

    const res = await updateModPoolData({ targetPath, fetchImpl: fakeFetch });
    expect(res.ok).toBe(true);
    expect(res.checksumVerified).toBe(true);
    expect(res.sourceUrl).toContain("v0.4.0-alpha.2/mod-pools-1.0.json.gz");
    expect(existsSync(targetPath)).toBe(true);
  });

  it("falls back to latest/download URLs including builds-1.0.json when GitHub releases API fails", async () => {
    const failingFetch: typeof fetch = (async () => new Response("rate limited", { status: 403 })) as unknown as typeof fetch;
    const resolved = await resolveLatestReleaseAssetUrls({ fetchImpl: failingFetch });
    expect(resolved.tag).toBeNull();
    expect(resolved.modPoolsUrl).toBe(`https://github.com/${EXILE_MCP_REPO}/releases/latest/download/mod-pools-1.0.json.gz`);
    expect(resolved.checksumsUrl).toBe(`https://github.com/${EXILE_MCP_REPO}/releases/latest/download/SHA256SUMS.txt`);
    expect(resolved.buildsUrl).toBe(`https://github.com/${EXILE_MCP_REPO}/releases/latest/download/builds-1.0.json`);
  });

  it("reads cached update checks synchronously (0ms) and formats MCP notice + stderr banner", async () => {
    const dir = mkdtempSync(join(tmpdir(), "exile-mcp-cache-sync-"));
    tempDirs.push(dir);
    const cacheFile = join(dir, "update-check.json");

    expect(readCachedUpdateCheck({ currentVersion: "0.1.0-alpha.31", cacheFile })).toBeNull();

    const fakeFetch: typeof fetch = (async () =>
      new Response(JSON.stringify({ version: "0.1.0-alpha.32" }), {
        status: 200,
        headers: { "content-type": "application/json" },
      })) as unknown as typeof fetch;

    await checkForUpdate({ currentVersion: "0.1.0-alpha.31", fetchImpl: fakeFetch, cacheFile });

    const cached = readCachedUpdateCheck({ currentVersion: "0.1.0-alpha.31", cacheFile });
    expect(cached).not.toBeNull();
    expect(cached?.updateAvailable).toBe(true);
    expect(cached?.latestVersion).toBe("0.1.0-alpha.32");
    expect(cached?.source).toBe("cache");

    const notice = buildUpdateAvailableNotice(cached!);
    expect(notice).toMatchObject({
      current: "0.1.0-alpha.31",
      latest: "0.1.0-alpha.32",
    });
    expect(notice?.release_url).toContain("v0.1.0-alpha.32");
    expect(notice?.message).toContain("0.1.0-alpha.32");

    const banner = formatUpdateStderrBanner(cached!);
    expect(banner).toContain("v0.1.0-alpha.31");
    expect(banner).toContain("v0.1.0-alpha.32");

    // Same version returns null notice & null banner
    const upToDate = readCachedUpdateCheck({ currentVersion: "0.1.0-alpha.32", cacheFile });
    expect(upToDate?.updateAvailable).toBe(false);
    expect(buildUpdateAvailableNotice(upToDate!)).toBeNull();
    expect(formatUpdateStderrBanner(upToDate!)).toBeNull();
  });
});
