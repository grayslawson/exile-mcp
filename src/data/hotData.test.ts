import { createHash } from "node:crypto";
import {
  existsSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { gzipSync } from "node:zlib";
import { afterEach, describe, expect, it } from "vitest";
import {
  assertAllowedHotDataUrl,
  fetchHotDataManifest,
  HOT_DATA_MANIFEST_FILENAME,
  resolveHotDataFile,
  syncHotDataChannel,
  type HotDataManifest,
} from "./hotData.js";

const tempDirs: string[] = [];
const originalHotDataEnv = process.env.EXILE_MCP_HOT_DATA_DIR;

function mkTmp(): string {
  const dir = mkdtempSync(join(tmpdir(), "exile-hot-data-"));
  tempDirs.push(dir);
  return dir;
}

function sha256(buf: Buffer | string): string {
  return createHash("sha256").update(buf).digest("hex");
}

afterEach(() => {
  for (const dir of tempDirs.splice(0)) {
    rmSync(dir, { recursive: true, force: true });
  }
  if (originalHotDataEnv === undefined) {
    delete process.env.EXILE_MCP_HOT_DATA_DIR;
  } else {
    process.env.EXILE_MCP_HOT_DATA_DIR = originalHotDataEnv;
  }
});

describe("hotData signed channel client", () => {
  it("validates SSRF host allowlist and blocks unsafe URLs and credentials", () => {
    expect(
      assertAllowedHotDataUrl(
        "https://github.com/grayslawson/exile-mcp/releases/download/data-channel/data-manifest-1.0.json",
      ).hostname,
    ).toBe("github.com");
    expect(
      assertAllowedHotDataUrl("https://objects.githubusercontent.com/github-production-release-asset-1/abc").hostname,
    ).toBe("objects.githubusercontent.com");
    expect(
      assertAllowedHotDataUrl("https://release-assets.githubusercontent.com/assets/pack.json.gz").hostname,
    ).toBe("release-assets.githubusercontent.com");
    expect(
      assertAllowedHotDataUrl("https://raw.githubusercontent.com/grayslawson/exile-mcp/main/data/bases-1.0.json")
        .hostname,
    ).toBe("raw.githubusercontent.com");

    expect(() =>
      assertAllowedHotDataUrl("http://github.com/grayslawson/exile-mcp/releases/download/data-channel/a.json"),
    ).toThrow(/protocol/i);
    expect(() =>
      assertAllowedHotDataUrl("https://evil.example.com/data-manifest-1.0.json"),
    ).toThrow(/allowlist/i);
    expect(() =>
      assertAllowedHotDataUrl("https://169.254.169.254/latest/meta-data"),
    ).toThrow(/allowlist/i);
    expect(() =>
      assertAllowedHotDataUrl("https://user:pass@github.com/repo/file.json"),
    ).toThrow(/credentials/i);
  });

  it("fetches manifest across allowlisted GitHub redirects and blocks redirects to untrusted hosts", async () => {
    const payload = Buffer.from(JSON.stringify({ version: "1.0", ok: true }));
    const manifest: HotDataManifest = {
      schemaVersion: 1,
      patch: "1.0.0",
      league: "Conquerors of Wraeclast",
      publishedAt: new Date(Date.now() + 60_000).toISOString(),
      files: {
        "live-catalog-1.0.json": {
          url: "https://objects.githubusercontent.com/assets/live-catalog-1.0.json",
          sha256: sha256(payload),
          bytes: payload.byteLength,
          kind: "live-catalog",
        },
      },
    };

    const redirectFetch: typeof fetch = async (input) => {
      const url = String(input);
      if (url.startsWith("https://github.com/")) {
        return new Response(null, {
          status: 302,
          headers: {
            location: "https://release-assets.githubusercontent.com/manifests/data-manifest-1.0.json",
          },
        });
      }
      return new Response(JSON.stringify(manifest), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    };

    const fetched = await fetchHotDataManifest({ fetchImpl: redirectFetch });
    expect(fetched.schemaVersion).toBe(1);
    expect(fetched.files["live-catalog-1.0.json"]?.sha256).toBe(sha256(payload));

    const evilRedirectFetch: typeof fetch = async () =>
      new Response(null, {
        status: 302,
        headers: { location: "https://evil.example.com/steal" },
      });

    await expect(fetchHotDataManifest({ fetchImpl: evilRedirectFetch })).rejects.toThrow(/allowlist/i);
  });

  it("downloads verified plain JSON and gzipped JSON atomically and skips unchanged files on re-sync", async () => {
    const hotDir = mkTmp();
    const jsonBuf = Buffer.from(JSON.stringify({ league: "Conquerors of Wraeclast", categories: {} }));
    const gzBuf = gzipSync(Buffer.from(JSON.stringify({ patch: "1.0", classes: {} })));
    const manifest: HotDataManifest = {
      schemaVersion: 1,
      patch: "1.0.0",
      league: "Conquerors of Wraeclast",
      publishedAt: new Date(Date.now() + 60_000).toISOString(),
      files: {
        "live-catalog-1.0.json": {
          url: "https://objects.githubusercontent.com/assets/live-catalog-1.0.json",
          sha256: sha256(jsonBuf),
          bytes: jsonBuf.byteLength,
          kind: "live-catalog",
        },
        "mod-pools-1.0.json.gz": {
          url: "https://objects.githubusercontent.com/assets/mod-pools-1.0.json.gz",
          sha256: sha256(gzBuf),
          bytes: gzBuf.byteLength,
          kind: "mod-pools",
        },
      },
    };

    let calls = 0;
    const fetchImpl: typeof fetch = async (input) => {
      calls++;
      const url = String(input);
      if (url.endsWith("live-catalog-1.0.json")) return new Response(jsonBuf, { status: 200 });
      if (url.endsWith("mod-pools-1.0.json.gz")) return new Response(gzBuf, { status: 200 });
      return new Response("not found", { status: 404 });
    };

    const first = await syncHotDataChannel({ manifest, hotDataDir: hotDir, fetchImpl });
    expect(first.downloaded.sort()).toEqual(["live-catalog-1.0.json", "mod-pools-1.0.json.gz"]);
    expect(first.skipped).toEqual([]);
    expect(calls).toBe(2);
    expect(readFileSync(join(hotDir, "live-catalog-1.0.json")).equals(jsonBuf)).toBe(true);
    expect(readFileSync(join(hotDir, "mod-pools-1.0.json.gz")).equals(gzBuf)).toBe(true);
    expect(existsSync(join(hotDir, HOT_DATA_MANIFEST_FILENAME))).toBe(true);
    expect(readdirSync(hotDir).filter((f) => f.includes(".tmp."))).toEqual([]);

    const second = await syncHotDataChannel({ manifest, hotDataDir: hotDir, fetchImpl });
    expect(second.downloaded).toEqual([]);
    expect(second.skipped.sort()).toEqual(["live-catalog-1.0.json", "mod-pools-1.0.json.gz"]);
    expect(calls).toBe(2);
  });

  it("fails closed on SHA-256 mismatch and leaves prior verified file and manifest untouched", async () => {
    const hotDir = mkTmp();
    const goodBuf = Buffer.from(JSON.stringify({ version: "1.0", state: "good" }));
    const badBuf = Buffer.from(JSON.stringify({ version: "1.0", state: "evil" }));
    const priorManifest: HotDataManifest = {
      schemaVersion: 1,
      patch: "1.0.0",
      league: "Conquerors of Wraeclast",
      publishedAt: new Date(Date.now() + 60_000).toISOString(),
      files: {
        "bases-1.0.json": {
          url: "https://objects.githubusercontent.com/assets/bases-1.0.json",
          sha256: sha256(goodBuf),
          bytes: goodBuf.byteLength,
          kind: "bases",
        },
      },
    };

    await syncHotDataChannel({
      manifest: priorManifest,
      hotDataDir: hotDir,
      fetchImpl: async () => new Response(goodBuf, { status: 200 }),
    });

    const manifestBefore = readFileSync(join(hotDir, HOT_DATA_MANIFEST_FILENAME), "utf8");
    const tamperedManifest: HotDataManifest = {
      ...priorManifest,
      publishedAt: new Date(Date.now() + 120_000).toISOString(),
      files: {
        "bases-1.0.json": {
          url: "https://objects.githubusercontent.com/assets/bases-1.0.json",
          sha256: sha256(Buffer.from(JSON.stringify({ version: "1.0", state: "diff" }))),
          bytes: badBuf.byteLength,
          kind: "bases",
        },
      },
    };

    await expect(
      syncHotDataChannel({
        manifest: tamperedManifest,
        hotDataDir: hotDir,
        fetchImpl: async () => new Response(badBuf, { status: 200 }),
      }),
    ).rejects.toThrow(/SHA-256 verification failed/i);

    expect(readFileSync(join(hotDir, "bases-1.0.json")).equals(goodBuf)).toBe(true);
    expect(readFileSync(join(hotDir, HOT_DATA_MANIFEST_FILENAME), "utf8")).toBe(manifestBefore);
    expect(readdirSync(hotDir).filter((f) => f.includes(".tmp."))).toEqual([]);
  });

  it("rejects oversized payloads (Content-Length & streamed body) and gzip bombs", async () => {
    const hotDir = mkTmp();
    const manifest: HotDataManifest = {
      schemaVersion: 1,
      patch: "1.0.0",
      league: "Conquerors of Wraeclast",
      publishedAt: new Date(Date.now() + 60_000).toISOString(),
      files: {
        "bases-1.0.json": {
          url: "https://raw.githubusercontent.com/grayslawson/exile-mcp/main/data/bases-1.0.json",
          sha256: sha256("small"),
          bytes: 5,
          kind: "bases",
        },
      },
    };

    // Oversized Content-Length on manifest fetch
    await expect(
      fetchHotDataManifest({
        maxBytes: 128,
        fetchImpl: async () =>
          new Response("{}", { status: 200, headers: { "content-length": "4096" } }),
      }),
    ).rejects.toThrow(/safety limit/i);

    // Oversized streamed body on file fetch
    await expect(
      syncHotDataChannel({
        manifest,
        hotDataDir: hotDir,
        fetchImpl: async () => new Response("x".repeat(4096), { status: 200 }),
      }),
    ).rejects.toThrow(/safety limit/i);

    // Gzip bomb guard (small compressed payload expanding past maxGzipOutputBytes)
    const bigJson = Buffer.from(JSON.stringify({ pad: "A".repeat(256 * 1024) }));
    const gzBomb = gzipSync(bigJson);
    const gzManifest: HotDataManifest = {
      schemaVersion: 1,
      patch: "1.0.0",
      league: "Conquerors of Wraeclast",
      publishedAt: new Date(Date.now() + 60_000).toISOString(),
      files: {
        "entities-1.0.json.gz": {
          url: "https://objects.githubusercontent.com/assets/entities-1.0.json.gz",
          sha256: sha256(gzBomb),
          bytes: gzBomb.byteLength,
          kind: "entities",
        },
      },
    };

    await expect(
      syncHotDataChannel({
        manifest: gzManifest,
        hotDataDir: hotDir,
        maxGzipOutputBytes: 4096,
        fetchImpl: async () => new Response(gzBomb, { status: 200 }),
      }),
    ).rejects.toThrow(/gzip verification failed/i);
    expect(existsSync(join(hotDir, "entities-1.0.json.gz"))).toBe(false);
  });

  it("resolves verified newer hot-data files and falls back to null when stale, missing, tampered, or unsafe", async () => {
    const hotDir = mkTmp();
    const bundledDir = mkTmp();
    process.env.EXILE_MCP_HOT_DATA_DIR = hotDir;

    const bundledFile = join(bundledDir, "i18n-aliases-1.0.json");
    writeFileSync(bundledFile, JSON.stringify({ bundled: true }), "utf8");
    const olderTime = new Date("2026-12-01T00:00:00Z");
    utimesSync(bundledFile, olderTime, olderTime);

    const hotPayload = Buffer.from(JSON.stringify({ hot: true }));
    const newerManifest: HotDataManifest = {
      schemaVersion: 1,
      patch: "1.0.0",
      league: "Conquerors of Wraeclast",
      publishedAt: "2026-12-20T00:00:00Z",
      files: {
        "i18n-aliases-1.0.json": {
          url: "https://objects.githubusercontent.com/assets/i18n-aliases-1.0.json",
          sha256: sha256(hotPayload),
          bytes: hotPayload.byteLength,
          kind: "i18n-aliases",
        },
      },
    };

    // Missing file -> null
    expect(resolveHotDataFile("i18n-aliases-1.0.json", { bundledDataDir: bundledDir })).toBeNull();
    // Path traversal -> null
    expect(resolveHotDataFile("../secrets.json", { bundledDataDir: bundledDir })).toBeNull();
    expect(resolveHotDataFile("sub/i18n-aliases-1.0.json", { bundledDataDir: bundledDir })).toBeNull();

    await syncHotDataChannel({
      manifest: newerManifest,
      fetchImpl: async () => new Response(hotPayload, { status: 200 }),
    });

    // Verified & newer than bundled -> returns hot path
    expect(resolveHotDataFile("i18n-aliases-1.0.json", { bundledDataDir: bundledDir })).toBe(
      join(hotDir, "i18n-aliases-1.0.json"),
    );

    // Bundled file newer than manifest publishedAt -> null (offline/upgrade fallback)
    const futureTime = new Date("2027-01-01T00:00:00Z");
    utimesSync(bundledFile, futureTime, futureTime);
    expect(resolveHotDataFile("i18n-aliases-1.0.json", { bundledDataDir: bundledDir })).toBeNull();

    // Reset bundled mtime older, then tamper with hot file on disk -> null (fail closed)
    utimesSync(bundledFile, olderTime, olderTime);
    writeFileSync(join(hotDir, "i18n-aliases-1.0.json"), JSON.stringify({ hot: "corrupted" }), "utf8");
    expect(resolveHotDataFile("i18n-aliases-1.0.json", { bundledDataDir: bundledDir })).toBeNull();
  });
});
