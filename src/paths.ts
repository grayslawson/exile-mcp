import { existsSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const MAX_WALK_LEVELS = 6;
const DATA_DIR_MARKERS = [
  "mod-pools-1.0.json.gz",
  "entities-1.0.json.gz",
  "live-catalog-1.0.json",
  "gamedb-1.0.json.gz",
  "patch-manifest.json",
] as const;

const repoRootCache = new Map<string, string>();

function isPackageRoot(dir: string): boolean {
  const pkgPath = join(dir, "package.json");
  if (!existsSync(pkgPath)) return false;
  try {
    const parsed = JSON.parse(readFileSync(pkgPath, "utf8")) as { name?: unknown };
    return parsed.name === "exile-mcp";
  } catch {
    return false;
  }
}

function hasBundledDataDir(dir: string): boolean {
  const dataDir = join(dir, "data");
  if (!existsSync(dataDir)) return false;
  return DATA_DIR_MARKERS.some((marker) => existsSync(join(dataDir, marker)));
}

function walkUpForRoot(startDir: string): string | null {
  const dirs: string[] = [];
  let cur = resolve(startDir);
  for (let i = 0; i <= MAX_WALK_LEVELS; i += 1) {
    dirs.push(cur);
    const parent = dirname(cur);
    if (parent === cur) break;
    cur = parent;
  }

  for (const dir of dirs) {
    if (isPackageRoot(dir)) return dir;
  }
  for (const dir of dirs) {
    if (hasBundledDataDir(dir)) return dir;
  }
  return null;
}

function resolveStartDir(fromMetaUrl?: string): string | null {
  const url = fromMetaUrl ?? import.meta.url;
  if (typeof url === "string" && url.startsWith("file:")) {
    try {
      return dirname(fileURLToPath(url));
    } catch {
      // fall through to execPath fallback (e.g. Node SEA)
    }
  }
  return null;
}

/**
 * Clears the memoized `getRepoRoot` directory-walk cache.
 * Primarily useful in unit tests that mutate temporary directory layouts.
 */
export function clearRepoRootCache(): void {
  repoRootCache.clear();
}

/**
 * Resolves the `exile-mcp` repository/package root directory.
 *
 * Precedence:
 * 1. `process.env.EXILE_MCP_ROOT` if set and non-empty.
 * 2. Upward walk (max 6 levels) from `dirname(fileURLToPath(fromMetaUrl ?? import.meta.url))`
 *    (or `dirname(process.execPath)` in SEA/non-`file:` contexts), looking first for
 *    `package.json` with `"name": "exile-mcp"` and then for a `data/` sibling containing
 *    bundled ExileMcp dataset markers.
 * 3. `process.cwd()` as a final fallback.
 *
 * Works identically from `src/<pkg>/*.ts` (vitest), `dist/<pkg>/*.js` (depth 2),
 * `dist-bundle/*.js` (depth 1), and Node SEA executables.
 */
export function getRepoRoot(fromMetaUrl?: string): string {
  const envRoot = process.env.EXILE_MCP_ROOT?.trim();
  if (envRoot) {
    return resolve(envRoot);
  }

  const startDir = resolveStartDir(fromMetaUrl);
  const execDir = process.execPath ? dirname(resolve(process.execPath)) : null;
  const cacheKey = `${startDir ?? ""}\0${execDir ?? ""}`;
  const cached = repoRootCache.get(cacheKey);
  if (cached) return cached;

  let found: string | null = null;
  if (startDir) {
    found = walkUpForRoot(startDir);
  }
  if (!found && !fromMetaUrl && execDir && execDir !== startDir) {
    found = walkUpForRoot(execDir);
  }
  if (found) {
    repoRootCache.set(cacheKey, found);
    return found;
  }

  const fallback = process.cwd();
  repoRootCache.set(cacheKey, fallback);
  return fallback;
}

/** Resolves a path relative to the `exile-mcp` repository/package root. */
export function resolveRepoPath(...segments: string[]): string {
  return join(getRepoRoot(), ...segments);
}

/** Resolves a path inside the bundled `data/` directory under the repo/package root. */
export function resolveDataPath(...segments: string[]): string {
  return join(getRepoRoot(), "data", ...segments);
}
