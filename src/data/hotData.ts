import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { homedir } from "node:os";
import { dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { gunzipSync } from "node:zlib";
import {
  DEFAULT_MAX_JSON_RESPONSE_BYTES,
  readResponseJsonWithCap,
} from "../net/httpLimits.js";
import { resolveUserAgent } from "../net/userAgent.js";

export const HOT_DATA_SCHEMA_VERSION = 1;
export const HOT_DATA_MANIFEST_FILENAME = "data-manifest-1.0.json";
export const DEFAULT_HOT_DATA_MANIFEST_URL =
  "https://github.com/grayslawson/exile-mcp/releases/download/data-channel/data-manifest-1.0.json";

export const MAX_HOT_DATA_MANIFEST_BYTES = Math.min(
  1 * 1024 * 1024,
  DEFAULT_MAX_JSON_RESPONSE_BYTES,
); // 1 MiB
export const MAX_HOT_DATA_FILE_BYTES = 32 * 1024 * 1024; // 32 MiB compressed/raw download cap
export const MAX_GZIP_OUTPUT_BYTES = 64 * 1024 * 1024; // 64 MiB decompressed cap (gzip bomb guard)
export const MAX_HOT_DATA_REDIRECTS = 5;
export const DEFAULT_HOT_DATA_TIMEOUT_MS = 20_000;

export const ALLOWED_HOT_DATA_HOSTS: ReadonlySet<string> = new Set([
  "github.com",
  "objects.githubusercontent.com",
  "release-assets.githubusercontent.com",
  "raw.githubusercontent.com",
]);

const SHA256_HEX_RE = /^[0-9a-f]{64}$/i;
const SAFE_BASENAME_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/;

export interface HotDataFileEntry {
  url: string;
  sha256: string;
  bytes: number;
  kind: string;
}

export interface HotDataManifest {
  schemaVersion: 1;
  patch: string;
  league: string;
  publishedAt: string;
  files: Record<string, HotDataFileEntry>;
}

export interface FetchHotDataManifestOptions {
  manifestUrl?: string;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
  maxBytes?: number;
  userAgent?: string;
}

export interface SyncHotDataChannelOptions extends FetchHotDataManifestOptions {
  manifest?: HotDataManifest;
  hotDataDir?: string;
  files?: string[];
  maxFileBytes?: number;
  maxGzipOutputBytes?: number;
}

export interface HotDataSyncResult {
  manifest: HotDataManifest;
  hotDataDir: string;
  downloaded: string[];
  skipped: string[];
}

export interface ResolveHotDataOptions {
  hotDataDir?: string;
  bundledDataDir?: string;
}

interface LocalManifestFileRecord extends HotDataFileEntry {
  publishedAt: string;
  patch: string;
  league: string;
  verifiedAt: string;
}

interface LocalManifestIndex {
  schemaVersion: 1;
  patch: string;
  league: string;
  publishedAt: string;
  files: Record<string, LocalManifestFileRecord>;
}

/**
 * Returns the hot-data cache directory (`EXILE_MCP_HOT_DATA_DIR` or `~/.exile-mcp/hot-data`).
 */
export function getHotDataDir(overrideDir?: string): string {
  const explicit = overrideDir?.trim();
  if (explicit) return resolve(explicit);
  const envDir = process.env.EXILE_MCP_HOT_DATA_DIR?.trim();
  if (envDir) return resolve(envDir);
  return join(homedir(), ".exile-mcp", "hot-data");
}

function defaultBundledDataDir(): string {
  const candidates = [
    fileURLToPath(new URL("../../data", import.meta.url)),
    resolve(process.cwd(), "data"),
  ];
  for (const candidate of candidates) {
    if (existsSync(candidate)) return candidate;
  }
  return candidates[0]!;
}

function isSafeFilename(name: string): boolean {
  if (!name || name === "." || name === "..") return false;
  if (name.includes("/") || name.includes("\\") || name.includes("\0") || name.includes("..")) {
    return false;
  }
  return SAFE_BASENAME_RE.test(name);
}

function resolveContainedPath(dir: string, filename: string): string | null {
  if (!isSafeFilename(filename)) return null;
  const root = resolve(dir);
  const target = resolve(root, filename);
  const rel = relative(root, target);
  if (!rel || rel.startsWith("..") || rel.includes(`..${sep}`) || isAbsolute(rel)) {
    return null;
  }
  return target;
}

/**
 * Validates that a URL uses HTTPS, carries no embedded credentials, and targets
 * an explicitly allowlisted GitHub host (SSRF protection).
 */
export function assertAllowedHotDataUrl(rawUrl: string): URL {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    throw new Error(`Invalid hot-data URL: ${rawUrl}`);
  }

  if (parsed.protocol !== "https:") {
    throw new Error(`Blocked hot-data URL with disallowed protocol "${parsed.protocol}": ${rawUrl}`);
  }
  if (parsed.username || parsed.password) {
    throw new Error(`Blocked hot-data URL containing embedded credentials: ${rawUrl}`);
  }

  const host = parsed.hostname.toLowerCase();
  if (!ALLOWED_HOT_DATA_HOSTS.has(host)) {
    throw new Error(
      `Blocked hot-data URL host "${host}" (not in allowlist: ${[...ALLOWED_HOT_DATA_HOSTS].join(", ")})`,
    );
  }

  return parsed;
}

function sha256Hex(bytes: Uint8Array): string {
  return createHash("sha256").update(bytes).digest("hex");
}

function hashesMatchConstantTime(actualHex: string, expectedHex: string): boolean {
  if (!SHA256_HEX_RE.test(actualHex) || !SHA256_HEX_RE.test(expectedHex)) {
    return false;
  }
  const actualBuf = Buffer.from(actualHex.toLowerCase(), "hex");
  const expectedBuf = Buffer.from(expectedHex.toLowerCase(), "hex");
  if (actualBuf.byteLength !== expectedBuf.byteLength) return false;
  return timingSafeEqual(actualBuf, expectedBuf);
}

/**
 * Validates an untrusted manifest payload before any download or disk write occurs.
 */
function validateHotDataManifest(raw: unknown): HotDataManifest {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    throw new Error("Hot-data manifest must be a JSON object");
  }
  const obj = raw as Record<string, unknown>;
  if (obj.schemaVersion !== HOT_DATA_SCHEMA_VERSION) {
    throw new Error(
      `Unsupported hot-data manifest schemaVersion: ${String(obj.schemaVersion)} (expected ${HOT_DATA_SCHEMA_VERSION})`,
    );
  }

  const patch = typeof obj.patch === "string" ? obj.patch.trim() : "";
  const league = typeof obj.league === "string" ? obj.league.trim() : "";
  const publishedAt = typeof obj.publishedAt === "string" ? obj.publishedAt.trim() : "";
  if (!patch) throw new Error("Hot-data manifest missing non-empty patch");
  if (!league) throw new Error("Hot-data manifest missing non-empty league");
  if (!publishedAt || !Number.isFinite(Date.parse(publishedAt))) {
    throw new Error(`Hot-data manifest has invalid publishedAt timestamp: ${String(obj.publishedAt)}`);
  }

  if (!obj.files || typeof obj.files !== "object" || Array.isArray(obj.files)) {
    throw new Error("Hot-data manifest missing files map");
  }

  const validatedFiles: Record<string, HotDataFileEntry> = {};
  for (const [filename, rawEntry] of Object.entries(obj.files as Record<string, unknown>)) {
    if (!isSafeFilename(filename) || filename === HOT_DATA_MANIFEST_FILENAME) {
      throw new Error(`Hot-data manifest contains unsafe filename key: "${filename}"`);
    }
    if (!rawEntry || typeof rawEntry !== "object" || Array.isArray(rawEntry)) {
      throw new Error(`Hot-data manifest entry for "${filename}" must be an object`);
    }
    const entry = rawEntry as Record<string, unknown>;
    const url = typeof entry.url === "string" ? entry.url.trim() : "";
    assertAllowedHotDataUrl(url);

    const sha256 = typeof entry.sha256 === "string" ? entry.sha256.trim().toLowerCase() : "";
    if (!SHA256_HEX_RE.test(sha256)) {
      throw new Error(`Hot-data manifest entry "${filename}" has invalid sha256 digest`);
    }

    const bytes = Number(entry.bytes);
    if (!Number.isSafeInteger(bytes) || bytes <= 0 || bytes > MAX_HOT_DATA_FILE_BYTES) {
      throw new Error(
        `Hot-data manifest entry "${filename}" has invalid byte size: ${String(entry.bytes)} (limit: ${MAX_HOT_DATA_FILE_BYTES})`,
      );
    }

    const kind = typeof entry.kind === "string" ? entry.kind.trim() : "";
    if (!kind) {
      throw new Error(`Hot-data manifest entry "${filename}" missing non-empty kind`);
    }

    validatedFiles[filename] = { url, sha256, bytes, kind };
  }

  return {
    schemaVersion: HOT_DATA_SCHEMA_VERSION,
    patch,
    league,
    publishedAt,
    files: validatedFiles,
  };
}

/**
 * Fetches a URL while validating every redirect hop against the SSRF host allowlist.
 */
async function fetchAllowedWithRedirects(
  rawUrl: string,
  opts: { fetchImpl: typeof fetch; timeoutMs: number; userAgent: string },
): Promise<Response> {
  let currentUrl = assertAllowedHotDataUrl(rawUrl).toString();
  for (let hop = 0; hop <= MAX_HOT_DATA_REDIRECTS; hop++) {
    const res = await opts.fetchImpl(currentUrl, {
      method: "GET",
      redirect: "manual",
      headers: {
        "user-agent": opts.userAgent,
      },
      signal: AbortSignal.timeout(opts.timeoutMs),
    });

    if (res.status >= 300 && res.status < 400) {
      const location = res.headers?.get?.("location");
      try {
        await res.body?.cancel?.();
      } catch {
        // ignore cancel errors
      }
      if (!location) {
        throw new Error(`Hot-data redirect (HTTP ${res.status}) missing Location header from ${currentUrl}`);
      }
      if (hop >= MAX_HOT_DATA_REDIRECTS) {
        throw new Error(`Hot-data fetch exceeded maximum redirect hops (${MAX_HOT_DATA_REDIRECTS})`);
      }
      const nextUrl = new URL(location, currentUrl).toString();
      currentUrl = assertAllowedHotDataUrl(nextUrl).toString();
      continue;
    }

    if (!res.ok) {
      try {
        await res.body?.cancel?.();
      } catch {
        // ignore cancel errors
      }
      throw new Error(`Hot-data request failed: HTTP ${res.status} for ${currentUrl}`);
    }

    return res;
  }

  throw new Error(`Hot-data fetch exceeded maximum redirect hops (${MAX_HOT_DATA_REDIRECTS})`);
}

/**
 * Reads a binary `Response` body while enforcing a hard `maxBytes` cap on both
 * `Content-Length` and streamed chunks (mirrors `readResponseTextWithCap` in `src/net/httpLimits.ts`).
 */
async function readResponseBytesWithCap(
  res: Response,
  maxBytes: number,
  label: string,
): Promise<Buffer> {
  const clHeader = res.headers?.get?.("content-length");
  if (clHeader) {
    const declared = Number(clHeader);
    if (Number.isFinite(declared) && declared > maxBytes) {
      try {
        await res.body?.cancel?.();
      } catch {
        // ignore cancel errors
      }
      throw new Error(`${label} exceeds ${maxBytes} byte safety limit (Content-Length: ${declared})`);
    }
  }

  if (res.body && typeof res.body.getReader === "function") {
    const reader = res.body.getReader();
    const chunks: Uint8Array[] = [];
    let totalBytes = 0;
    try {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        if (!value) continue;
        totalBytes += value.byteLength;
        if (totalBytes > maxBytes) {
          try {
            await reader.cancel();
          } catch {
            // ignore cancel errors
          }
          throw new Error(`${label} exceeded ${maxBytes} byte safety limit`);
        }
        chunks.push(value);
      }
    } finally {
      reader.releaseLock();
    }
    return Buffer.concat(chunks, totalBytes);
  }

  const ab = await res.arrayBuffer();
  if (ab.byteLength > maxBytes) {
    throw new Error(`${label} exceeded ${maxBytes} byte safety limit`);
  }
  return Buffer.from(ab);
}

function makeTempPath(targetPath: string): string {
  const nonce = randomBytes(4).toString("hex");
  return `${targetPath}.tmp.${process.pid}.${Date.now()}.${nonce}`;
}

function safeUnlink(filePath: string): void {
  try {
    if (existsSync(filePath)) rmSync(filePath, { force: true });
  } catch {
    // ignore cleanup errors
  }
}

function writeFileAtomic(targetPath: string, data: Buffer | string): void {
  mkdirSync(dirname(targetPath), { recursive: true });
  const tmpPath = makeTempPath(targetPath);
  try {
    if (typeof data === "string") {
      writeFileSync(tmpPath, data, "utf8");
    } else {
      writeFileSync(tmpPath, data);
    }
    renameSync(tmpPath, targetPath);
  } catch (err) {
    safeUnlink(tmpPath);
    throw err;
  }
}

function readLocalManifestIndex(hotDataDir: string): LocalManifestIndex | null {
  const manifestPath = resolveContainedPath(hotDataDir, HOT_DATA_MANIFEST_FILENAME);
  if (!manifestPath || !existsSync(manifestPath)) return null;
  try {
    const raw = JSON.parse(readFileSync(manifestPath, "utf8")) as Record<string, unknown>;
    if (!raw || raw.schemaVersion !== HOT_DATA_SCHEMA_VERSION) return null;
    if (!raw.files || typeof raw.files !== "object" || Array.isArray(raw.files)) return null;
    const files: Record<string, LocalManifestFileRecord> = {};
    for (const [name, entry] of Object.entries(raw.files as Record<string, unknown>)) {
      if (!isSafeFilename(name) || !entry || typeof entry !== "object" || Array.isArray(entry)) {
        continue;
      }
      const e = entry as Record<string, unknown>;
      const sha256 = typeof e.sha256 === "string" ? e.sha256.trim().toLowerCase() : "";
      const bytes = Number(e.bytes);
      const publishedAt =
        typeof e.publishedAt === "string"
          ? e.publishedAt
          : typeof raw.publishedAt === "string"
            ? raw.publishedAt
            : "";
      if (!SHA256_HEX_RE.test(sha256) || !Number.isSafeInteger(bytes) || bytes <= 0) {
        continue;
      }
      if (!publishedAt || !Number.isFinite(Date.parse(publishedAt))) {
        continue;
      }
      files[name] = {
        url: typeof e.url === "string" ? e.url : "",
        sha256,
        bytes,
        kind: typeof e.kind === "string" ? e.kind : "",
        publishedAt,
        patch: typeof e.patch === "string" ? e.patch : String(raw.patch ?? ""),
        league: typeof e.league === "string" ? e.league : String(raw.league ?? ""),
        verifiedAt: typeof e.verifiedAt === "string" ? e.verifiedAt : "",
      };
    }
    return {
      schemaVersion: HOT_DATA_SCHEMA_VERSION,
      patch: typeof raw.patch === "string" ? raw.patch : "",
      league: typeof raw.league === "string" ? raw.league : "",
      publishedAt: typeof raw.publishedAt === "string" ? raw.publishedAt : "",
      files,
    };
  } catch {
    return null;
  }
}

function verifyPayloadIntegrity(
  filename: string,
  bytes: Buffer,
  entry: HotDataFileEntry,
  maxGzipOutputBytes: number,
): void {
  if (bytes.byteLength !== entry.bytes) {
    throw new Error(
      `Hot-data byte size mismatch for "${filename}": expected ${entry.bytes} bytes, received ${bytes.byteLength}`,
    );
  }

  const actualSha = sha256Hex(bytes);
  if (!hashesMatchConstantTime(actualSha, entry.sha256)) {
    throw new Error(
      `Hot-data SHA-256 verification failed for "${filename}": expected ${entry.sha256}, received ${actualSha}`,
    );
  }

  let decoded: Buffer = bytes;
  if (filename.endsWith(".gz")) {
    try {
      decoded = gunzipSync(bytes, { maxOutputLength: maxGzipOutputBytes });
    } catch (err) {
      throw new Error(
        `Hot-data gzip verification failed for "${filename}" (maxOutputLength=${maxGzipOutputBytes}): ${err instanceof Error ? err.message : String(err)}`,
      );
    }
  }

  if (filename.endsWith(".json") || filename.endsWith(".json.gz")) {
    try {
      JSON.parse(decoded.toString("utf8"));
    } catch (err) {
      throw new Error(
        `Hot-data JSON validation failed for "${filename}": ${err instanceof Error ? err.message : String(err)}`,
      );
    }
  }
}

/**
 * Fetches and strictly validates the hot-data channel manifest JSON.
 */
export async function fetchHotDataManifest(
  opts: FetchHotDataManifestOptions = {},
): Promise<HotDataManifest> {
  const manifestUrl =
    opts.manifestUrl?.trim() ||
    process.env.EXILE_MCP_HOT_DATA_MANIFEST_URL?.trim() ||
    DEFAULT_HOT_DATA_MANIFEST_URL;
  const fetchImpl = opts.fetchImpl ?? globalThis.fetch;
  const timeoutMs = opts.timeoutMs ?? DEFAULT_HOT_DATA_TIMEOUT_MS;
  const maxBytes = Math.min(opts.maxBytes ?? MAX_HOT_DATA_MANIFEST_BYTES, DEFAULT_MAX_JSON_RESPONSE_BYTES);
  const userAgent = resolveUserAgent(opts.userAgent);

  const res = await fetchAllowedWithRedirects(manifestUrl, { fetchImpl, timeoutMs, userAgent });
  const raw = await readResponseJsonWithCap<unknown>(res, maxBytes, "Hot-data manifest");
  return validateHotDataManifest(raw);
}

/**
 * Downloads, verifies (exact size, SHA-256, gzip bomb guard, JSON parse), and atomically
 * installs hot-data packs into `EXILE_MCP_HOT_DATA_DIR` or `~/.exile-mcp/hot-data/`.
 * Fails closed: if any file fails verification, no existing file or manifest is overwritten.
 */
export async function syncHotDataChannel(
  opts: SyncHotDataChannelOptions = {},
): Promise<HotDataSyncResult> {
  const hotDataDir = getHotDataDir(opts.hotDataDir);
  const fetchImpl = opts.fetchImpl ?? globalThis.fetch;
  const timeoutMs = opts.timeoutMs ?? DEFAULT_HOT_DATA_TIMEOUT_MS;
  const maxFileBytes = Math.min(opts.maxFileBytes ?? MAX_HOT_DATA_FILE_BYTES, MAX_HOT_DATA_FILE_BYTES);
  const maxGzipOutputBytes = Math.min(
    opts.maxGzipOutputBytes ?? MAX_GZIP_OUTPUT_BYTES,
    MAX_GZIP_OUTPUT_BYTES,
  );
  const userAgent = resolveUserAgent(opts.userAgent);

  const manifest = opts.manifest
    ? validateHotDataManifest(opts.manifest)
    : await fetchHotDataManifest({
        manifestUrl: opts.manifestUrl,
        fetchImpl,
        timeoutMs,
        userAgent,
      });

  const targetNames = opts.files?.length ? [...opts.files] : Object.keys(manifest.files);
  for (const name of targetNames) {
    if (!isSafeFilename(name) || name === HOT_DATA_MANIFEST_FILENAME) {
      throw new Error(`Unsafe hot-data filename requested: "${name}"`);
    }
    if (!Object.prototype.hasOwnProperty.call(manifest.files, name)) {
      throw new Error(`Requested hot-data file "${name}" is not present in manifest`);
    }
  }

  const downloaded: string[] = [];
  const skipped: string[] = [];
  const staged: Array<{ filename: string; tmpPath: string; targetPath: string; entry: HotDataFileEntry }> = [];
  const verifiedAt = new Date().toISOString();

  try {
    for (const filename of targetNames) {
      const entry = manifest.files[filename]!;
      if (entry.bytes > maxFileBytes) {
        throw new Error(
          `Hot-data file "${filename}" exceeds ${maxFileBytes} byte safety limit (manifest bytes: ${entry.bytes})`,
        );
      }

      const targetPath = resolveContainedPath(hotDataDir, filename);
      if (!targetPath) {
        throw new Error(`Unsafe hot-data target path for "${filename}"`);
      }

      // Idempotent skip when the verified file is already present on disk.
      if (existsSync(targetPath)) {
        try {
          const st = statSync(targetPath);
          if (st.isFile() && st.size === entry.bytes) {
            const existingBytes = readFileSync(targetPath);
            if (hashesMatchConstantTime(sha256Hex(existingBytes), entry.sha256)) {
              skipped.push(filename);
              continue;
            }
          }
        } catch {
          // Re-download if existing file cannot be read cleanly.
        }
      }

      const res = await fetchAllowedWithRedirects(entry.url, { fetchImpl, timeoutMs, userAgent });
      const fileCap = Math.min(entry.bytes, maxFileBytes);
      const bytes = await readResponseBytesWithCap(res, fileCap, `Hot-data file "${filename}"`);

      verifyPayloadIntegrity(filename, bytes, entry, maxGzipOutputBytes);

      mkdirSync(hotDataDir, { recursive: true });
      const tmpPath = makeTempPath(targetPath);
      writeFileSync(tmpPath, bytes);
      staged.push({ filename, tmpPath, targetPath, entry });
      downloaded.push(filename);
    }

    // Commit phase: atomically move verified temp files into place.
    for (const item of staged) {
      renameSync(item.tmpPath, item.targetPath);
    }

    const existingIndex = readLocalManifestIndex(hotDataDir);
    const mergedFiles: Record<string, LocalManifestFileRecord> = {
      ...(existingIndex?.files ?? {}),
    };
    for (const filename of targetNames) {
      const entry = manifest.files[filename]!;
      mergedFiles[filename] = {
        ...entry,
        publishedAt: manifest.publishedAt,
        patch: manifest.patch,
        league: manifest.league,
        verifiedAt,
      };
    }

    const nextIndex: LocalManifestIndex = {
      schemaVersion: HOT_DATA_SCHEMA_VERSION,
      patch: manifest.patch,
      league: manifest.league,
      publishedAt: manifest.publishedAt,
      files: mergedFiles,
    };

    const manifestTarget = resolveContainedPath(hotDataDir, HOT_DATA_MANIFEST_FILENAME);
    if (!manifestTarget) {
      throw new Error("Invalid hot-data manifest target path");
    }
    writeFileAtomic(manifestTarget, `${JSON.stringify(nextIndex, null, 2)}\n`);

    return {
      manifest,
      hotDataDir,
      downloaded,
      skipped,
    };
  } catch (err) {
    for (const item of staged) {
      safeUnlink(item.tmpPath);
    }
    throw err;
  }
}

/**
 * Returns the verified hot-data file path if it exists, matches the local verified manifest's
 * SHA-256 and byte length, and is strictly newer than the bundled `data/<filename>` copy.
 * Returns `null` otherwise so bundled `data/` acts as the offline fallback.
 */
export function resolveHotDataFile(
  filename: string,
  opts: ResolveHotDataOptions = {},
): string | null {
  if (!isSafeFilename(filename) || filename === HOT_DATA_MANIFEST_FILENAME) {
    return null;
  }

  const hotDataDir = getHotDataDir(opts.hotDataDir);
  const hotPath = resolveContainedPath(hotDataDir, filename);
  if (!hotPath || !existsSync(hotPath)) return null;

  const localIndex = readLocalManifestIndex(hotDataDir);
  const record = localIndex?.files[filename];
  if (!record) return null;

  let hotStat;
  try {
    hotStat = statSync(hotPath);
    if (!hotStat.isFile() || hotStat.size !== record.bytes) return null;
  } catch {
    return null;
  }

  // Strictly verify on-disk integrity before exposing hot-data to callers.
  try {
    const bytes = readFileSync(hotPath);
    if (!hashesMatchConstantTime(sha256Hex(bytes), record.sha256)) {
      return null;
    }
  } catch {
    return null;
  }

  // Compare freshness against bundled data/<filename> when present.
  const bundledDir = opts.bundledDataDir?.trim()
    ? resolve(opts.bundledDataDir.trim())
    : defaultBundledDataDir();
  const bundledPath = resolveContainedPath(bundledDir, filename);
  if (bundledPath && existsSync(bundledPath)) {
    try {
      const bundledStat = statSync(bundledPath);
      const publishedMs = Date.parse(record.publishedAt);
      if (!Number.isFinite(publishedMs) || publishedMs <= bundledStat.mtimeMs) {
        return null;
      }
    } catch {
      return null;
    }
  }

  return hotPath;
}
