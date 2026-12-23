import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { gunzipSync } from "node:zlib";
import { clearBundledBuildsCache } from "../data/builds.js";
import { diffModPoolPacks, validateModPoolPack, type ModPoolDiffSummary, type ModPoolValidationResult } from "../data/poolDiff.js";
import { clearModPoolCache, getUserDataDir, type BundledModPoolPack } from "../data/pools.js";
import { clearDataVintageCache } from "../data/vintage.js";
import { EXILE_MCP_VERSION } from "../version.js";

export const EXILE_MCP_REPO = "grayslawson/exile-mcp";
export const DEFAULT_UPDATE_CHECK_URL = "https://exilemcp.duckdns.org/v1/latest.json";
const DEFAULT_NPM_REGISTRY_URL = "https://registry.npmjs.org/exile-mcp/latest";
const DEFAULT_NPM_PACKAGE_URL = "https://registry.npmjs.org/exile-mcp";
const DEFAULT_GITHUB_RELEASE_API = `https://api.github.com/repos/${EXILE_MCP_REPO}/releases/latest`;
const DEFAULT_GITHUB_RELEASES_LIST_API = `https://api.github.com/repos/${EXILE_MCP_REPO}/releases?per_page=5`;
const DEFAULT_MOD_POOL_ASSET_URL = `https://github.com/${EXILE_MCP_REPO}/releases/latest/download/mod-pools-1.0.json.gz`;
export const DEFAULT_CHECKSUMS_ASSET_URL = `https://github.com/${EXILE_MCP_REPO}/releases/latest/download/SHA256SUMS.txt`;
/** Out-of-band "latest known version" (e.g. injected by a wrapper/packager) for offline upgrade prompts. */
export const EXILE_MCP_LATEST_ENV = "EXILE_MCP_LATEST";
const EXILE_MCP_UPDATER_UA = `exile-mcp-updater/${EXILE_MCP_VERSION}`;

export type InstallMethod =
  | "npx"
  | "npm-global"
  | "docker"
  | "kubernetes"
  | "nix"
  | "local-dev";

export interface UpdateCheckResult {
  currentVersion: string;
  latestVersion: string | null;
  updateAvailable: boolean;
  source: "npm" | "github" | "cache" | "disabled" | "unavailable";
  installMethod: InstallMethod;
  upgradeCommand: string;
  checkedAt: string;
  note?: string;
}

export interface ModPoolUpdateResult {
  ok: boolean;
  targetPath: string;
  sourceUrl: string;
  bytes: number;
  sha256?: string;
  checksumVerified?: boolean;
  validation: ModPoolValidationResult;
  diff?: ModPoolDiffSummary;
  buildsUpdated?: boolean;
  buildsCount?: number;
  error?: string;
}

/** Parses a standard `sha256sum` text file and returns the expected lowercase hex digest for a filename. */
export function parseSha256Sums(content: string, filename = "mod-pools-1.0.json.gz"): string | null {
  for (const rawLine of content.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith("#")) continue;
    const m = line.match(/^([0-9a-fA-F]{64})\s+\*?(.+)$/);
    if (!m) continue;
    const file = m[2]!.trim();
    if (file === filename || file.endsWith(`/${filename}`)) {
      return m[1]!.toLowerCase();
    }
  }
  return null;
}

/**
 * Compares two semver strings (`major.minor.patch[-prerelease]`, ignoring leading `v`).
 * Prereleases sort below their final release (`0.4.0-alpha.1 < 0.4.0-alpha.2 < 0.4.0`).
 * Returns `-1` if `a < b`, `0` if equal, `1` if `a > b`.
 */
export function compareSemver(a: string, b: string): -1 | 0 | 1 {
  const splitVer = (v: string) => {
    const clean = v.trim().replace(/^v/i, "");
    const dash = clean.indexOf("-");
    const coreStr = dash >= 0 ? clean.slice(0, dash) : clean;
    const preStr = dash >= 0 ? clean.slice(dash + 1) : "";
    const core = coreStr.split(".").map((n) => Number.parseInt(n, 10) || 0);
    const pre = preStr ? preStr.split(".") : [];
    return { core, pre };
  };
  const pa = splitVer(a);
  const pb = splitVer(b);
  for (let i = 0; i < 3; i++) {
    const da = pa.core[i] ?? 0;
    const db = pb.core[i] ?? 0;
    if (da < db) return -1;
    if (da > db) return 1;
  }
  if (pa.pre.length === 0 && pb.pre.length === 0) return 0;
  if (pa.pre.length === 0) return 1;
  if (pb.pre.length === 0) return -1;
  const maxLen = Math.max(pa.pre.length, pb.pre.length);
  for (let i = 0; i < maxLen; i++) {
    const xa = pa.pre[i];
    const xb = pb.pre[i];
    if (xa === undefined) return -1;
    if (xb === undefined) return 1;
    const na = /^\d+$/.test(xa) ? Number(xa) : null;
    const nb = /^\d+$/.test(xb) ? Number(xb) : null;
    if (na !== null && nb !== null) {
      if (na < nb) return -1;
      if (na > nb) return 1;
    } else if (xa !== xb) {
      return xa < xb ? -1 : 1;
    }
  }
  return 0;
}

export function detectInstallMethod(
  argv1 = process.argv[1] ?? "",
  env = process.env,
  inDockerContainer = existsSync("/.dockerenv"),
): InstallMethod {
  if (env.KUBERNETES_SERVICE_HOST) return "kubernetes";
  if (argv1.includes("/nix/store/")) return "nix";
  if (inDockerContainer || env.EXILE_MCP_DOCKER === "1") return "docker";
  if (argv1.includes("_npx") || env.npm_execpath?.includes("npx")) return "npx";
  if (argv1.includes("node_modules") && !argv1.includes("packages/exile-mcp")) return "npm-global";
  return "local-dev";
}

export function formatUpgradeInstructions(method: InstallMethod, latestVersion?: string | null): string {
  const ver = latestVersion ? `v${latestVersion.replace(/^v/i, "")}` : "latest";
  switch (method) {
    case "npx":
      return `Automatic on restart via npx -y exile-mcp@latest (or run: npx -y exile-mcp@latest init --all)`;
    case "npm-global":
      return `npm install -g exile-mcp@latest && exile-mcp upgrade --refresh-skills`;
    case "docker": {
      const tag = latestVersion?.includes("-") ? "alpha" : "latest";
      return `docker pull ghcr.io/${EXILE_MCP_REPO}:${tag} # (${ver})`;
    }
    case "kubernetes":
      return `helm upgrade exile-mcp oci://ghcr.io/grayslawson/charts/exile-mcp`;
    case "nix":
      return `nix flake update exile-mcp && nix run github:${EXILE_MCP_REPO}`;
    default:
      return `git pull && npm run build # or npm install -g exile-mcp@latest`;
  }
}

export const DEFAULT_UPDATE_CHECK_TTL_MS = 6 * 60 * 60 * 1000; // 6 hours

export interface UpdateAvailableNotice {
  current: string;
  latest: string;
  install_method: InstallMethod;
  upgrade_command: string;
  release_url: string;
  /** One-line prompt: `update available: <current> → <latest>`. */
  summary: string;
  message: string;
}

/** Normalizes a version tag (`v0.2.0-alpha.12` → `0.2.0-alpha.12`); returns null if it is not semver-shaped. */
export function normalizeVersionTag(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const clean = raw.trim().replace(/^v/i, "");
  if (!/^\d+\.\d+\.\d+(?:-[0-9A-Za-z][0-9A-Za-z.-]*)?$/.test(clean)) return null;
  return clean;
}

/**
 * Reads an out-of-band latest release version from `EXILE_MCP_LATEST` so stale
 * installs can surface an upgrade prompt with zero network access.
 */
export function readKnownLatestVersion(env: NodeJS.ProcessEnv = process.env): string | null {
  return normalizeVersionTag(env[EXILE_MCP_LATEST_ENV]);
}

export function buildUpdateAvailableNotice(res: UpdateCheckResult | null | undefined): UpdateAvailableNotice | null {
  if (!res || !res.updateAvailable || !res.latestVersion) return null;
  const latest = res.latestVersion.replace(/^v/i, "");
  const current = res.currentVersion.replace(/^v/i, "");
  return {
    current,
    latest,
    install_method: res.installMethod,
    upgrade_command: res.upgradeCommand,
    release_url: `https://github.com/${EXILE_MCP_REPO}/releases/tag/v${latest}`,
    summary: `update available: ${current} → ${latest}`,
    message: `A newer version of exile-mcp (v${latest}) is available (currently v${current}). Upgrade: ${res.upgradeCommand}`,
  };
}

/** Builds an upgrade notice purely from a known latest version (no cache/network), honoring opt-out env vars. */
export function buildKnownLatestUpdateNotice(
  currentVersion: string,
  latestVersion: string | null | undefined,
): UpdateAvailableNotice | null {
  if (isUpdateCheckDisabled()) return null;
  const latest = normalizeVersionTag(latestVersion);
  const current = normalizeVersionTag(currentVersion);
  if (!latest || !current) return null;
  if (compareSemver(current, latest) >= 0) return null;
  const installMethod = detectInstallMethod();
  const upgradeCommand = formatUpgradeInstructions(installMethod, latest);
  return {
    current,
    latest,
    install_method: installMethod,
    upgrade_command: upgradeCommand,
    release_url: `https://github.com/${EXILE_MCP_REPO}/releases/tag/v${latest}`,
    summary: `update available: ${current} → ${latest}`,
    message: `A newer version of exile-mcp (v${latest}) is available (currently v${current}). Upgrade: ${upgradeCommand}`,
  };
}

export function formatUpdateStderrBanner(res: UpdateCheckResult | null | undefined): string | null {
  const notice = buildUpdateAvailableNotice(res);
  if (!notice) return null;
  return `[exile-mcp] Update available: v${notice.current} -> v${notice.latest} (${notice.upgrade_command} | disable: EXILE_MCP_NO_UPDATE_CHECK=1)`;
}

/**
 * Synchronous 0ms read of the local update-check cache file.
 * Returns null if update checks are disabled, missing, corrupt, or expired.
 */
export function isUpdateCheckDisabled(opts: { automatic?: boolean } = {}): string | null {
  if (process.env.EXILE_MCP_NO_UPDATE_CHECK === "1") {
    return "Update checks disabled via EXILE_MCP_NO_UPDATE_CHECK=1.";
  }
  if (process.env.DO_NOT_TRACK === "1") {
    return "Update checks disabled via DO_NOT_TRACK=1.";
  }
  if (opts.automatic && (process.env.CI === "true" || process.env.CI === "1")) {
    return "Automatic update checks skipped in CI.";
  }
  return null;
}

export function readCachedUpdateCheck(opts: {
  currentVersion: string;
  cacheFile?: string;
  cacheTtlMs?: number;
  automatic?: boolean;
}): UpdateCheckResult | null {
  if (isUpdateCheckDisabled({ automatic: opts.automatic })) return null;
  const cacheFile = opts.cacheFile ?? defaultCacheFile();
  const ttlMs = opts.cacheTtlMs ?? DEFAULT_UPDATE_CHECK_TTL_MS;
  if (!existsSync(cacheFile)) return null;
  try {
    const cached = JSON.parse(readFileSync(cacheFile, "utf8")) as {
      latestVersion?: string;
      checkedAt?: string;
    };
    if (cached.latestVersion && cached.checkedAt) {
      const ageMs = Date.now() - Date.parse(cached.checkedAt);
      if (Number.isFinite(ageMs) && ageMs >= 0 && ageMs < ttlMs) {
        const method = detectInstallMethod();
        return {
          currentVersion: opts.currentVersion,
          latestVersion: cached.latestVersion,
          updateAvailable: compareSemver(opts.currentVersion, cached.latestVersion) < 0,
          source: "cache",
          installMethod: method,
          upgradeCommand: formatUpgradeInstructions(method, cached.latestVersion),
          checkedAt: cached.checkedAt,
        };
      }
    }
  } catch {
    // Ignore corrupt cache file
  }
  return null;
}

function defaultCacheFile(): string {
  return join(homedir(), ".exile-mcp", "update-check.json");
}

export async function checkForUpdate(opts: {
  currentVersion: string;
  fetchImpl?: typeof fetch;
  cacheFile?: string;
  cacheTtlMs?: number;
  bypassCache?: boolean;
  updateCheckUrl?: string;
  npmUrl?: string;
  githubUrl?: string;
  timeoutMs?: number;
  automatic?: boolean;
}): Promise<UpdateCheckResult> {
  const method = detectInstallMethod();
  const checkedAt = new Date().toISOString();

  const disabledReason = isUpdateCheckDisabled({ automatic: opts.automatic });
  if (disabledReason) {
    return {
      currentVersion: opts.currentVersion,
      latestVersion: null,
      updateAvailable: false,
      source: "disabled",
      installMethod: method,
      upgradeCommand: formatUpgradeInstructions(method, null),
      checkedAt,
      note: disabledReason,
    };
  }

  const cacheFile = opts.cacheFile ?? defaultCacheFile();
  const ttlMs = opts.cacheTtlMs ?? DEFAULT_UPDATE_CHECK_TTL_MS;
  if (!opts.bypassCache && existsSync(cacheFile)) {
    try {
      const cached = JSON.parse(readFileSync(cacheFile, "utf8")) as {
        latestVersion?: string;
        checkedAt?: string;
      };
      if (cached.latestVersion && cached.checkedAt) {
        const ageMs = Date.now() - Date.parse(cached.checkedAt);
        if (Number.isFinite(ageMs) && ageMs >= 0 && ageMs < ttlMs) {
          return {
            currentVersion: opts.currentVersion,
            latestVersion: cached.latestVersion,
            updateAvailable: compareSemver(opts.currentVersion, cached.latestVersion) < 0,
            source: "cache",
            installMethod: method,
            upgradeCommand: formatUpgradeInstructions(method, cached.latestVersion),
            checkedAt: cached.checkedAt,
          };
        }
      }
    } catch {
      // Ignore corrupt cache file
    }
  }

  const fetchFn = opts.fetchImpl ?? globalThis.fetch;
  const timeoutMs = opts.timeoutMs ?? 6_000;

  let latestVersion: string | null = null;
  let source: UpdateCheckResult["source"] = "unavailable";

  // 1. Try privacy-preserving update-check endpoint first (unless caller pinned opts.npmUrl directly)
  const shouldTryUpdateCheckEndpoint = opts.updateCheckUrl !== undefined || !opts.npmUrl;
  if (shouldTryUpdateCheckEndpoint) {
    const rawCheckBase = (opts.updateCheckUrl ?? process.env.EXILE_MCP_UPDATE_CHECK_URL ?? DEFAULT_UPDATE_CHECK_URL).trim();
    if (rawCheckBase) {
      try {
        const sep = rawCheckBase.includes("?") ? "&" : "?";
        const checkEndpoint = `${rawCheckBase}${sep}v=${encodeURIComponent(opts.currentVersion)}&os=${encodeURIComponent(process.platform)}`;
        const res = await fetchFn(checkEndpoint, {
          headers: { accept: "application/json", "user-agent": `exile-mcp/${opts.currentVersion}` },
          signal: AbortSignal.timeout(Math.min(timeoutMs, 3_000)),
        });
        if (res.ok) {
          const body = (await res.json()) as { version?: string };
          if (typeof body?.version === "string" && body.version.trim()) {
            latestVersion = body.version.trim().replace(/^v/i, "");
            source = "npm";
          }
        }
      } catch {
        // Silently fall back to npm registry and GitHub Releases
      }
    }
  }

  // 2. Try npm registry (supports both stable `latest` and `alpha` dist-tags)
  if (!latestVersion) {
    try {
      const npmEndpoint = opts.npmUrl ?? (opts.currentVersion.includes("-") ? DEFAULT_NPM_PACKAGE_URL : DEFAULT_NPM_REGISTRY_URL);
      const res = await fetchFn(npmEndpoint, {
        headers: { accept: "application/json", "user-agent": `exile-mcp/${opts.currentVersion}` },
        signal: AbortSignal.timeout(timeoutMs),
      });
      if (res.ok) {
        const body = (await res.json()) as { version?: string; "dist-tags"?: Record<string, string> };
        if (body["dist-tags"]) {
          const candidates = [body["dist-tags"].latest, body["dist-tags"].alpha].filter((v): v is string => Boolean(v));
          for (const c of candidates) {
            const clean = c.trim().replace(/^v/i, "");
            if (!latestVersion || compareSemver(latestVersion, clean) < 0) {
              latestVersion = clean;
            }
          }
          if (latestVersion) source = "npm";
        } else if (typeof body.version === "string" && body.version.trim()) {
          latestVersion = body.version.trim().replace(/^v/i, "");
          source = "npm";
        }
      }
    } catch {
      // Fallback to GitHub Releases
    }
  }

  // 3. Fallback to GitHub Releases API (tries /releases/latest, then /releases?per_page=5 to include prereleases)
  if (!latestVersion) {
    const ghEndpoints = opts.githubUrl
      ? [opts.githubUrl]
      : [DEFAULT_GITHUB_RELEASE_API, DEFAULT_GITHUB_RELEASES_LIST_API];
    for (const ghUrl of ghEndpoints) {
      try {
        const res = await fetchFn(ghUrl, {
          headers: { accept: "application/vnd.github+json", "user-agent": `exile-mcp/${opts.currentVersion}` },
          signal: AbortSignal.timeout(timeoutMs),
        });
        if (!res.ok) continue;
        const body = (await res.json()) as
          | { tag_name?: string; draft?: boolean }
          | Array<{ tag_name?: string; draft?: boolean }>;
        const release = Array.isArray(body) ? body.find((r) => !r.draft && Boolean(r.tag_name)) : body;
        if (release && typeof release.tag_name === "string" && release.tag_name.trim()) {
          latestVersion = release.tag_name.trim().replace(/^v/i, "");
          source = "github";
          break;
        }
      } catch {
        // Offline or private repo without auth
      }
    }
  }

  if (latestVersion) {
    try {
      mkdirSync(dirname(cacheFile), { recursive: true });
      writeFileSync(cacheFile, JSON.stringify({ latestVersion, checkedAt }, null, 2) + "\n", "utf8");
    } catch {
      // Non-fatal in read-only filesystems
    }
  }

  return {
    currentVersion: opts.currentVersion,
    latestVersion,
    updateAvailable: latestVersion ? compareSemver(opts.currentVersion, latestVersion) < 0 : false,
    source,
    installMethod: method,
    upgradeCommand: formatUpgradeInstructions(method, latestVersion),
    checkedAt,
    ...(latestVersion ? {} : { note: "Could not reach npm or GitHub Releases (offline or private repo)." }),
  };
}

/**
 * Resolves the newest GitHub release (including pre-releases) that ships `mod-pools-1.0.json.gz`,
 * returning its direct tag-based asset download URLs (with `/releases/latest/download/...` fallback).
 */
export async function resolveLatestReleaseAssetUrls(opts: {
  releasesApiUrl?: string;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
} = {}): Promise<{ modPoolsUrl: string; checksumsUrl: string; buildsUrl: string | null; tag: string | null }> {
  const fetchFn = opts.fetchImpl ?? globalThis.fetch;
  try {
    const res = await fetchFn(opts.releasesApiUrl ?? DEFAULT_GITHUB_RELEASES_LIST_API, {
      headers: {
        accept: "application/vnd.github+json",
        "user-agent": EXILE_MCP_UPDATER_UA,
      },
      signal: AbortSignal.timeout(opts.timeoutMs ?? 8_000),
    });
    if (res.ok) {
      const list = (await res.json()) as Array<{
        tag_name?: string;
        draft?: boolean;
        assets?: Array<{ name?: string; browser_download_url?: string }>;
      }>;
      if (Array.isArray(list)) {
        for (const rel of list) {
          if (rel.draft || !rel.tag_name) continue;
          const poolAsset = rel.assets?.find((a) => a.name === "mod-pools-1.0.json.gz" && a.browser_download_url);
          if (poolAsset?.browser_download_url) {
            const sumAsset = rel.assets?.find((a) => a.name === "SHA256SUMS.txt" && a.browser_download_url);
            const buildsAsset = rel.assets?.find((a) => a.name === "builds-1.0.json" && a.browser_download_url);
            return {
              modPoolsUrl: poolAsset.browser_download_url,
              checksumsUrl:
                sumAsset?.browser_download_url ??
                `https://github.com/${EXILE_MCP_REPO}/releases/download/${encodeURIComponent(rel.tag_name)}/SHA256SUMS.txt`,
              buildsUrl: buildsAsset?.browser_download_url ?? null,
              tag: rel.tag_name,
            };
          }
        }
      }
    }
  } catch {
    // Fall back to /releases/latest/download/
  }
  return {
    modPoolsUrl: DEFAULT_MOD_POOL_ASSET_URL,
    checksumsUrl: DEFAULT_CHECKSUMS_ASSET_URL,
    buildsUrl: `https://github.com/${EXILE_MCP_REPO}/releases/latest/download/builds-1.0.json`,
    tag: null,
  };
}

/**
 * Downloads, validates (`validateModPoolPack`), diffs, and atomically installs
 * a fresh `mod-pools-1.0.json.gz` into `~/.exile-mcp/data/mod-pools-1.0.json.gz`.
 * Existing user data is never corrupted if download or invariant checks fail.
 */
export async function updateModPoolData(opts: {
  url?: string;
  checksumsUrl?: string;
  expectedSha256?: string;
  releasesApiUrl?: string;
  targetPath?: string;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
} = {}): Promise<ModPoolUpdateResult> {
  const targetPath = opts.targetPath ?? join(getUserDataDir(), "mod-pools-1.0.json.gz");
  const fetchFn = opts.fetchImpl ?? globalThis.fetch;

  let sourceUrl = opts.url?.trim() || "";
  let checksumsUrl = opts.checksumsUrl?.trim() || "";
  let buildsUrl: string | null = null;
  if (!sourceUrl) {
    const resolved = await resolveLatestReleaseAssetUrls({
      releasesApiUrl: opts.releasesApiUrl,
      fetchImpl: fetchFn,
      timeoutMs: opts.timeoutMs,
    });
    sourceUrl = resolved.modPoolsUrl;
    if (!checksumsUrl) checksumsUrl = resolved.checksumsUrl;
    buildsUrl = resolved.buildsUrl;
  }

  if (!/^https:\/\//i.test(sourceUrl) && !/^http:\/\/(?:127\.0\.0\.1|localhost)(?::\d+)?\//i.test(sourceUrl)) {
    return {
      ok: false,
      targetPath,
      sourceUrl,
      bytes: 0,
      validation: { ok: false, errors: ["Refusing non-HTTPS mod-pool URL."], warnings: [], stats: { classes: 0, tiers: 0, bases: 0 } },
      error: "Refusing non-HTTPS mod-pool URL.",
    };
  }

  const res = await fetchFn(sourceUrl, {
    headers: { "user-agent": EXILE_MCP_UPDATER_UA },
    signal: AbortSignal.timeout(opts.timeoutMs ?? 20_000),
  });
  if (!res.ok) {
    return {
      ok: false,
      targetPath,
      sourceUrl,
      bytes: 0,
      validation: {
        ok: false,
        errors: [`Download failed with HTTP ${res.status}`],
        warnings: [],
        stats: { classes: 0, tiers: 0, bases: 0 },
      },
      error: `Download failed with HTTP ${res.status}`,
    };
  }

  const rawBuf = Buffer.from(await res.arrayBuffer());
  const actualSha256 = createHash("sha256").update(rawBuf).digest("hex");

  let expectedHash = opts.expectedSha256?.trim().toLowerCase() || null;
  let sumsText = "";
  if (!expectedHash && checksumsUrl) {
    try {
      const sumRes = await fetchFn(checksumsUrl, {
        headers: { "user-agent": EXILE_MCP_UPDATER_UA },
        signal: AbortSignal.timeout(opts.timeoutMs ?? 10_000),
      });
      if (sumRes.ok) {
        sumsText = await sumRes.text();
        expectedHash = parseSha256Sums(sumsText, "mod-pools-1.0.json.gz");
      }
    } catch {
      // Optional remote checksum fetch failed; proceed unless caller passed expectedSha256
    }
  }

  let checksumVerified = false;
  if (expectedHash) {
    if (actualSha256 !== expectedHash) {
      const msg = `SHA-256 mismatch for mod-pools-1.0.json.gz (expected ${expectedHash}, got ${actualSha256})`;
      return {
        ok: false,
        targetPath,
        sourceUrl,
        bytes: rawBuf.length,
        sha256: actualSha256,
        checksumVerified: false,
        validation: { ok: false, errors: [msg], warnings: [], stats: { classes: 0, tiers: 0, bases: 0 } },
        error: msg,
      };
    }
    checksumVerified = true;
  }

  let nextPack: BundledModPoolPack;
  try {
    const jsonStr = rawBuf[0] === 0x1f && rawBuf[1] === 0x8b ? gunzipSync(rawBuf).toString("utf8") : rawBuf.toString("utf8");
    nextPack = JSON.parse(jsonStr) as BundledModPoolPack;
  } catch (err) {
    const msg = `Invalid gzip/JSON mod-pool payload: ${err instanceof Error ? err.message : String(err)}`;
    return {
      ok: false,
      targetPath,
      sourceUrl,
      bytes: rawBuf.length,
      sha256: actualSha256,
      checksumVerified,
      validation: { ok: false, errors: [msg], warnings: [], stats: { classes: 0, tiers: 0, bases: 0 } },
      error: msg,
    };
  }

  const validation = validateModPoolPack(nextPack);
  if (!validation.ok) {
    return {
      ok: false,
      targetPath,
      sourceUrl,
      bytes: rawBuf.length,
      sha256: actualSha256,
      checksumVerified,
      validation,
      error: `Mod-pool validation failed: ${validation.errors.join("; ")}`,
    };
  }

  let diff: ModPoolDiffSummary | undefined;
  if (existsSync(targetPath)) {
    try {
      const prevBuf = readFileSync(targetPath);
      const prevStr = prevBuf[0] === 0x1f && prevBuf[1] === 0x8b ? gunzipSync(prevBuf).toString("utf8") : prevBuf.toString("utf8");
      const prevPack = JSON.parse(prevStr) as BundledModPoolPack;
      diff = diffModPoolPacks(prevPack, nextPack);
    } catch {
      // Ignore unreadable prior user pack
    }
  }

  mkdirSync(dirname(targetPath), { recursive: true });
  const tmpPath = `${targetPath}.tmp-${process.pid}-${Date.now()}`;
  writeFileSync(tmpPath, rawBuf);
  renameSync(tmpPath, targetPath);
  clearModPoolCache();
  clearDataVintageCache();

  // Best-effort companion hot-update of `builds-1.0.json` if shipped by this release
  let buildsUpdated = false;
  let buildsCount: number | undefined;
  if (buildsUrl && /^https:\/\//i.test(buildsUrl)) {
    try {
      const bRes = await fetchFn(buildsUrl, {
        headers: { "user-agent": EXILE_MCP_UPDATER_UA },
        signal: AbortSignal.timeout(opts.timeoutMs ?? 10_000),
      });
      if (bRes.ok) {
        const bBuf = Buffer.from(await bRes.arrayBuffer());
        const bExpected = sumsText ? parseSha256Sums(sumsText, "builds-1.0.json") : null;
        const bSha = createHash("sha256").update(bBuf).digest("hex");
        if (!bExpected || bSha === bExpected) {
          const parsedBuilds = JSON.parse(bBuf.toString("utf8")) as { schemaVersion?: number; builds?: unknown[] };
          if (parsedBuilds.schemaVersion === 1 && Array.isArray(parsedBuilds.builds)) {
            const buildsTarget = join(dirname(targetPath), "builds-1.0.json");
            const bTmp = `${buildsTarget}.tmp-${process.pid}-${Date.now()}`;
            writeFileSync(bTmp, bBuf);
            renameSync(bTmp, buildsTarget);
            clearBundledBuildsCache();
            buildsUpdated = true;
            buildsCount = parsedBuilds.builds.length;
          }
        }
      }
    } catch {
      // Optional builds-1.0.json refresh is non-fatal
    }
  }

  return {
    ok: true,
    targetPath,
    sourceUrl,
    bytes: rawBuf.length,
    sha256: actualSha256,
    checksumVerified,
    validation,
    ...(diff ? { diff } : {}),
    ...(buildsUpdated ? { buildsUpdated, buildsCount } : {}),
  };
}
