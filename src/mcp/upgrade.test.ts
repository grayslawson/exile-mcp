import { createHash } from "node:crypto";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  buildKnownLatestUpdateNotice,
  buildUpdateAvailableNotice,
  checkForUpdate,
  compareSemver,
  DEFAULT_UPDATE_CHECK_URL,
  detectInstallMethod,
  EXILE_MCP_LATEST_ENV,
  EXILE_MCP_REPO,
  formatUpdateStderrBanner,
  formatUpgradeInstructions,
  normalizeVersionTag,
  parseSha256Sums,
  readCachedUpdateCheck,
  readKnownLatestVersion,
  resolveLatestReleaseAssetUrls,
  updateModPoolData,
} from "./upgrade.js";

const tempDirs: string[] = [];

afterEach(() => {
  delete process.env.DO_NOT_TRACK;
  delete process.env.EXILE_MCP_NO_UPDATE_CHECK;
  delete process.env.EXILE_MCP_LATEST;
  delete process.env.EXILE_MCP_UPDATE_CHECK_URL;
  while (tempDirs.length) {
    rmSync(tempDirs.pop()!, { recursive: true, force: true });
  }
});

describe("exile-mcp upgrade & hot data updates", () => {
  it("compares semver strings accurately including prereleases, build metadata, v-prefixes, and invalid inputs", () => {
    expect(compareSemver("0.2.0", "0.2.1")).toBe(-1);
    expect(compareSemver("0.2.0", "v0.2.0")).toBe(0);
    expect(compareSemver("V0.2.0", " 0.2.0 ")).toBe(0);
    expect(compareSemver("1.0.0", "0.9.9")).toBe(1);
    expect(compareSemver("0.2.0", "1.0.0-rc.1")).toBe(-1);
    expect(compareSemver("0.4.0-alpha.1", "0.4.0-alpha.2")).toBe(-1);
    expect(compareSemver("0.4.0-alpha.2", "0.4.0-alpha.10")).toBe(-1);
    expect(compareSemver("0.4.0-alpha.2", "0.4.0")).toBe(-1);

    // Channel prerelease ordering (SemVer 2.0.0 ASCII precedence: alpha < beta < nightly < rc < release)
    expect(compareSemver("1.1.0-alpha.4", "1.1.0-nightly.1")).toBe(-1);
    expect(compareSemver("1.1.0-nightly.1", "1.1.0")).toBe(-1);
    expect(compareSemver("1.1.0-alpha.4", "1.1.0-beta.1")).toBe(-1);
    expect(compareSemver("1.1.0-beta.1", "1.1.0-nightly.1")).toBe(-1);
    expect(compareSemver("1.1.0-nightly.1", "1.1.0-rc.1")).toBe(-1);
    expect(compareSemver("1.1.0-rc.1", "1.1.0")).toBe(-1);
    expect(compareSemver("1.1.0-nightly.20261228", "1.1.0-nightly.20261229")).toBe(-1);

    // Build metadata is ignored for precedence
    expect(compareSemver("1.0.0+build.1", "1.0.0+build.2")).toBe(0);
    expect(compareSemver("1.0.0+build.1", "1.0.0")).toBe(0);
    expect(compareSemver("v1.0.0-alpha.1+build.2", "1.0.0-alpha.1+build.1")).toBe(0);
    expect(compareSemver("1.0.0-alpha.1+build.99", "1.0.0-alpha.2+build.1")).toBe(-1);

    // Invalid versions never throw and sort below valid versions (so corrupt "latest" never triggers an upgrade)
    expect(compareSemver("not-a-version", "1.0.0")).toBe(-1);
    expect(compareSemver("1.0.0", "not-a-version")).toBe(1);
    expect(compareSemver("garbage", "also-garbage")).toBe(0);
    expect(compareSemver("vv1.0.0", "1.0.0")).toBe(-1);
  });

  it("reads EXILE_MCP_LATEST offline and builds a one-line upgrade notice without any network call", () => {
    expect(EXILE_MCP_LATEST_ENV).toBe("EXILE_MCP_LATEST");
    expect(normalizeVersionTag("v0.2.0-alpha.12")).toBe("0.2.0-alpha.12");
    expect(normalizeVersionTag("V0.2.0-nightly.20261228")).toBe("0.2.0-nightly.20261228");
    expect(normalizeVersionTag(" 1.0.0 ")).toBe("1.0.0");
    expect(normalizeVersionTag("v1.0.0+build.123")).toBe("1.0.0");
    expect(normalizeVersionTag("v1.1.0-alpha.4+sha.abc")).toBe("1.1.0-alpha.4");
    expect(normalizeVersionTag("vv1.0.0")).toBeNull();
    expect(normalizeVersionTag("01.2.3")).toBeNull();
    expect(normalizeVersionTag("1.0.0-alpha..1")).toBeNull();
    expect(normalizeVersionTag("1.0.0-")).toBeNull();
    expect(normalizeVersionTag("1.2")).toBeNull();
    expect(normalizeVersionTag("../../etc/passwd")).toBeNull();
    expect(normalizeVersionTag("latest")).toBeNull();
    expect(normalizeVersionTag(undefined)).toBeNull();

    expect(readKnownLatestVersion({})).toBeNull();
    expect(readKnownLatestVersion({ EXILE_MCP_LATEST: "v0.2.0-alpha.12" })).toBe("0.2.0-alpha.12");
    expect(readKnownLatestVersion({ EXILE_MCP_LATEST: "not-a-version" })).toBeNull();

    delete process.env.EXILE_MCP_NO_UPDATE_CHECK;
    delete process.env.DO_NOT_TRACK;
    const notice = buildKnownLatestUpdateNotice("0.2.0-alpha.11", "v0.2.0-alpha.12");
    expect(notice).not.toBeNull();
    expect(notice?.current).toBe("0.2.0-alpha.11");
    expect(notice?.latest).toBe("0.2.0-alpha.12");
    expect(notice?.summary).toBe("update available: 0.2.0-alpha.11 → 0.2.0-alpha.12");
    expect(notice?.release_url).toBe("https://github.com/grayslawson/exile-mcp/releases/tag/v0.2.0-alpha.12");
    expect(notice?.upgrade_command.length).toBeGreaterThan(0);

    // Equal or older "latest" never prompts.
    expect(buildKnownLatestUpdateNotice("0.2.0-alpha.12", "0.2.0-alpha.12")).toBeNull();
    expect(buildKnownLatestUpdateNotice("0.3.0", "0.2.0-alpha.12")).toBeNull();
    expect(buildKnownLatestUpdateNotice("0.2.0-alpha.11", "garbage")).toBeNull();

    // Opt-outs win over EXILE_MCP_LATEST.
    process.env.EXILE_MCP_NO_UPDATE_CHECK = "1";
    expect(buildKnownLatestUpdateNotice("0.2.0-alpha.11", "9.9.9")).toBeNull();
    delete process.env.EXILE_MCP_NO_UPDATE_CHECK;
    process.env.DO_NOT_TRACK = "1";
    expect(buildKnownLatestUpdateNotice("0.2.0-alpha.11", "9.9.9")).toBeNull();
  });

  it("includes the one-line summary on notices built from checkForUpdate results", () => {
    const notice = buildUpdateAvailableNotice({
      currentVersion: "0.2.0-alpha.11",
      latestVersion: "0.2.0-alpha.12",
      updateAvailable: true,
      installMethod: "npx",
      upgradeCommand: "npx -y exile-mcp@latest",
      source: "npm",
      checkedAt: new Date().toISOString(),
    });
    expect(notice?.summary).toBe("update available: 0.2.0-alpha.11 → 0.2.0-alpha.12");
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

  it("queries updateCheckUrl with ?v=...&os=... first, falls back to npm on 503, and respects opt-out/CI flags", async () => {
    const dir = mkdtempSync(join(tmpdir(), "exile-mcp-uc-url-"));
    tempDirs.push(dir);
    const cacheFile = join(dir, "update-check.json");

    // 1. Queries updateCheckUrl with v & os, no installId
    const seenRequests: Array<{ url: string; ua: string | null }> = [];
    const okFetch = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
      const headers = new Headers(init?.headers);
      seenRequests.push({ url: String(url), ua: headers.get("user-agent") });
      return new Response(JSON.stringify({ name: "exile-mcp", version: "0.3.0", source: "npm" }), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    });

    expect(DEFAULT_UPDATE_CHECK_URL).toBe("https://exilemcp.duckdns.org/v1/latest.json");
    const res1 = await checkForUpdate({
      currentVersion: "0.2.0-alpha.3",
      fetchImpl: okFetch as unknown as typeof fetch,
      cacheFile,
      bypassCache: true,
    });
    expect(res1.latestVersion).toBe("0.3.0");
    expect(res1.updateAvailable).toBe(true);
    expect(res1.source).toBe("npm");
    expect(seenRequests).toHaveLength(1);
    expect(seenRequests[0]!.url).toBe(
      `${DEFAULT_UPDATE_CHECK_URL}?v=0.2.0-alpha.3&os=${encodeURIComponent(process.platform)}`,
    );
    expect(seenRequests[0]!.url).not.toContain("installId");
    expect(seenRequests[0]!.ua).toBe("exile-mcp/0.2.0-alpha.3");

    // 2. Falls back to npmUrl when updateCheckUrl returns 503
    const fallbackCalls: string[] = [];
    const fallbackFetch = vi.fn(async (url: string | URL | Request) => {
      const s = String(url);
      fallbackCalls.push(s);
      if (s.includes("/v1/latest.json")) {
        return new Response(JSON.stringify({ error: "Upstream registry unavailable" }), { status: 503 });
      }
      return new Response(JSON.stringify({ version: "0.3.1" }), { status: 200 });
    });

    const res2 = await checkForUpdate({
      currentVersion: "0.2.0-alpha.3",
      updateCheckUrl: "https://collector.example.com/v1/latest.json",
      npmUrl: "https://npm.example.com/exile-mcp/latest",
      fetchImpl: fallbackFetch as unknown as typeof fetch,
      cacheFile,
      bypassCache: true,
    });
    expect(res2.latestVersion).toBe("0.3.1");
    expect(res2.source).toBe("npm");
    expect(fallbackCalls[0]).toContain("https://collector.example.com/v1/latest.json?v=0.2.0-alpha.3");
    expect(fallbackCalls[1]).toBe("https://npm.example.com/exile-mcp/latest");

    // 3. Respects DO_NOT_TRACK=1 and EXILE_MCP_NO_UPDATE_CHECK=1 (zero network calls)
    const neverFetch = vi.fn();
    process.env.DO_NOT_TRACK = "1";
    const dntRes = await checkForUpdate({
      currentVersion: "0.2.0-alpha.3",
      fetchImpl: neverFetch as unknown as typeof fetch,
      cacheFile,
    });
    expect(dntRes.source).toBe("disabled");
    expect(readCachedUpdateCheck({ currentVersion: "0.2.0-alpha.3", cacheFile })).toBeNull();
    delete process.env.DO_NOT_TRACK;

    process.env.EXILE_MCP_NO_UPDATE_CHECK = "1";
    const noCheckRes = await checkForUpdate({
      currentVersion: "0.2.0-alpha.3",
      fetchImpl: neverFetch as unknown as typeof fetch,
      cacheFile,
    });
    expect(noCheckRes.source).toBe("disabled");
    expect(readCachedUpdateCheck({ currentVersion: "0.2.0-alpha.3", cacheFile })).toBeNull();
    delete process.env.EXILE_MCP_NO_UPDATE_CHECK;

    // 4. Respects CI=true for automatic checks while allowing explicit checks
    const prevCi = process.env.CI;
    try {
      process.env.CI = "true";
      const autoCiRes = await checkForUpdate({
        currentVersion: "0.2.0-alpha.3",
        fetchImpl: neverFetch as unknown as typeof fetch,
        cacheFile,
        automatic: true,
      });
      expect(autoCiRes.source).toBe("disabled");
      expect(autoCiRes.note).toContain("CI");
      expect(readCachedUpdateCheck({ currentVersion: "0.2.0-alpha.3", cacheFile, automatic: true })).toBeNull();
      expect(neverFetch).not.toHaveBeenCalled();

      const explicitRes = await checkForUpdate({
        currentVersion: "0.2.0-alpha.3",
        fetchImpl: okFetch as unknown as typeof fetch,
        cacheFile,
        bypassCache: true,
      });
      expect(explicitRes.latestVersion).toBe("0.3.0");
    } finally {
      if (prevCi === undefined) delete process.env.CI;
      else process.env.CI = prevCi;
    }
  });

  it("filters GitHub releases fallback to semver tags only (ignoring build-index)", async () => {
    const dir = mkdtempSync(join(tmpdir(), "exile-mcp-semver-"));
    tempDirs.push(dir);
    const cacheFile = join(dir, "update-check.json");

    const fakeFetch: typeof fetch = (async (input: string | URL) => {
      const u = String(input);
      if (u.includes("releases?per_page=5")) {
        return new Response(
          JSON.stringify([
            { tag_name: "build-index", draft: false },
            { tag_name: "nightly", draft: false },
            { tag_name: "v1.2.3-alpha.4", draft: false },
          ]),
          { status: 200, headers: { "content-type": "application/json" } },
        );
      }
      return new Response("not found", { status: 404 });
    }) as unknown as typeof fetch;

    const res = await checkForUpdate({
      currentVersion: "1.0.0",
      fetchImpl: fakeFetch,
      cacheFile,
      bypassCache: true,
    });
    expect(res.source).toBe("github");
    expect(res.latestVersion).toBe("1.2.3-alpha.4");
    expect(res.updateAvailable).toBe(true);
  });

  it("fails closed when checksum URL is unreachable or missing the mod-pool entry", async () => {
    const dir = mkdtempSync(join(tmpdir(), "exile-mcp-sum-fail-"));
    tempDirs.push(dir);
    const targetPath = join(dir, "mod-pools-1.0.json.gz");
    const realGz = readFileSync(fileURLToPath(new URL("../../data/mod-pools-1.0.json.gz", import.meta.url)));

    const missingEntry = await updateModPoolData({
      url: "https://github.com/grayslawson/exile-mcp/releases/latest/download/mod-pools-1.0.json.gz",
      checksumsUrl: "https://github.com/grayslawson/exile-mcp/releases/latest/download/SHA256SUMS.txt",
      targetPath,
      fetchImpl: (async (input: string | URL) => {
        if (String(input).includes("SHA256SUMS")) {
          return new Response(`${"a".repeat(64)}  other-file.txt\n`, { status: 200 });
        }
        return new Response(realGz, { status: 200 });
      }) as unknown as typeof fetch,
    });
    expect(missingEntry.ok).toBe(false);
    expect(missingEntry.error).toMatch(/no entry/i);
    expect(existsSync(targetPath)).toBe(false);

    const unreachableSum = await updateModPoolData({
      url: "https://github.com/grayslawson/exile-mcp/releases/latest/download/mod-pools-1.0.json.gz",
      checksumsUrl: "https://github.com/grayslawson/exile-mcp/releases/latest/download/SHA256SUMS.txt",
      targetPath,
      fetchImpl: (async (input: string | URL) => {
        if (String(input).includes("SHA256SUMS")) {
          return new Response("error", { status: 503 });
        }
        return new Response(realGz, { status: 200 });
      }) as unknown as typeof fetch,
    });
    expect(unreachableSum.ok).toBe(false);
    expect(unreachableSum.error).toMatch(/Checksums fetch failed/i);
    expect(existsSync(targetPath)).toBe(false);

    // Non-HTTPS checksumsUrl rejected
    const badSumScheme = await updateModPoolData({
      url: "https://github.com/grayslawson/exile-mcp/releases/latest/download/mod-pools-1.0.json.gz",
      checksumsUrl: "http://evil.example/SHA256SUMS.txt",
      targetPath,
      fetchImpl: (async () => new Response(realGz, { status: 200 })) as unknown as typeof fetch,
    });
    expect(badSumScheme.ok).toBe(false);
    expect(badSumScheme.error).toMatch(/non-HTTPS checksums URL/i);
    expect(existsSync(targetPath)).toBe(false);

    // Auto-resolved checksumsUrl also fails closed unless allowUnverified is explicitly set
    const autoSumFailFetch = (async (input: string | URL) => {
      const s = String(input);
      if (s.includes("/releases?per_page=5")) {
        return new Response(
          JSON.stringify([
            {
              tag_name: "v0.4.0-alpha.3",
              draft: false,
              assets: [
                {
                  name: "mod-pools-1.0.json.gz",
                  browser_download_url: "https://github.com/grayslawson/exile-mcp/releases/download/v0.4.0-alpha.3/mod-pools-1.0.json.gz",
                },
                {
                  name: "SHA256SUMS.txt",
                  browser_download_url: "https://github.com/grayslawson/exile-mcp/releases/download/v0.4.0-alpha.3/SHA256SUMS.txt",
                },
              ],
            },
          ]),
          { status: 200 },
        );
      }
      if (s.includes("SHA256SUMS.txt")) return new Response("unavailable", { status: 503 });
      return new Response(realGz, { status: 200 });
    }) as unknown as typeof fetch;

    const autoFail = await updateModPoolData({ targetPath, fetchImpl: autoSumFailFetch });
    expect(autoFail.ok).toBe(false);
    expect(autoFail.error).toMatch(/Checksums fetch failed/i);
    expect(existsSync(targetPath)).toBe(false);
  });

  it("includes nightly dist-tag, emits :nightly docker tag, and normalizes Windows/local node_modules paths", async () => {
    const dir = mkdtempSync(join(tmpdir(), "exile-mcp-nightly-"));
    tempDirs.push(dir);
    const cacheFile = join(dir, "update-check.json");

    const res = await checkForUpdate({
      currentVersion: "1.0.0-alpha.1",
      npmUrl: "https://registry.npmjs.org/exile-mcp",
      fetchImpl: (async () =>
        new Response(
          JSON.stringify({
            "dist-tags": {
              latest: "1.0.0",
              alpha: "1.0.1-alpha.2",
              nightly: "1.0.1-nightly.20261228",
            },
          }),
          { status: 200 },
        )) as unknown as typeof fetch,
      cacheFile,
      bypassCache: true,
    });
    expect(res.latestVersion).toBe("1.0.1-nightly.20261228");
    expect(res.updateAvailable).toBe(true);
    expect(formatUpgradeInstructions("docker", "1.0.1-nightly.20261228")).toContain(":nightly");
    expect(formatUpgradeInstructions("docker", "1.0.1-alpha.2")).toContain(":alpha");

    // Windows backslash normalization & cwd-local node_modules is local-dev, not npm-global
    expect(detectInstallMethod("C:\\nix\\store\\abc\\bin\\exile-mcp", {}, false)).toBe("nix");
    expect(detectInstallMethod(".\\node_modules\\exile-mcp\\dist\\mcp\\cli.js", {}, false, "C:\\repo")).toBe("local-dev");
    expect(detectInstallMethod("C:\\repo\\node_modules\\exile-mcp\\dist\\mcp\\cli.js", {}, false, "C:\\repo")).toBe("local-dev");
    expect(detectInstallMethod("C:\\Users\\me\\AppData\\Roaming\\npm\\node_modules\\exile-mcp\\dist\\mcp\\cli.js", {}, false, "C:\\repo")).toBe("npm-global");
  });

  it("refuses to write companion builds-1.0.json when missing from SHA256SUMS.txt", async () => {
    const dir = mkdtempSync(join(tmpdir(), "exile-mcp-builds-sum-"));
    tempDirs.push(dir);
    const targetPath = join(dir, "mod-pools-1.0.json.gz");
    const buildsTarget = join(dir, "builds-1.0.json");
    const realGz = readFileSync(fileURLToPath(new URL("../../data/mod-pools-1.0.json.gz", import.meta.url)));
    const expectedHash = createHash("sha256").update(realGz).digest("hex");

    const fakeFetch = (async (input: string | URL) => {
      const s = String(input);
      if (s.includes("/releases?per_page=5")) {
        return new Response(
          JSON.stringify([
            {
              tag_name: "v0.4.0-alpha.4",
              draft: false,
              assets: [
                {
                  name: "mod-pools-1.0.json.gz",
                  browser_download_url: "https://github.com/grayslawson/exile-mcp/releases/download/v0.4.0-alpha.4/mod-pools-1.0.json.gz",
                },
                {
                  name: "SHA256SUMS.txt",
                  browser_download_url: "https://github.com/grayslawson/exile-mcp/releases/download/v0.4.0-alpha.4/SHA256SUMS.txt",
                },
                {
                  name: "builds-1.0.json",
                  browser_download_url: "https://github.com/grayslawson/exile-mcp/releases/download/v0.4.0-alpha.4/builds-1.0.json",
                },
              ],
            },
          ]),
          { status: 200 },
        );
      }
      if (s.includes("SHA256SUMS.txt")) {
        return new Response(`${expectedHash}  data/mod-pools-1.0.json.gz\n`, { status: 200 });
      }
      if (s.includes("builds-1.0.json")) {
        return new Response(JSON.stringify({ schemaVersion: 1, builds: [{ id: "b1" }] }), { status: 200 });
      }
      return new Response(realGz, { status: 200 });
    }) as unknown as typeof fetch;

    const res = await updateModPoolData({ targetPath, fetchImpl: fakeFetch });
    expect(res.ok).toBe(true);
    expect(res.buildsUpdated).toBeUndefined();
    expect(existsSync(buildsTarget)).toBe(false);
  });
});
