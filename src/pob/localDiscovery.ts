import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { basename, extname, join, relative, resolve } from "node:path";

const MAX_POB_XML_BYTES = 10 * 1024 * 1024; // 10 MiB safety cap per .xml build file
const MAX_WALK_DEPTH = 10;
const POB_BUILDS_SUBPATH = ["Path of Building (PoE2)", "Builds"] as const;

export interface LocalPobDiscoveryOptions {
  platform?: NodeJS.Platform;
  homeDir?: string;
  env?: NodeJS.ProcessEnv;
}

export interface ListLocalPobBuildsOptions extends LocalPobDiscoveryOptions {
  dir?: string;
  recursive?: boolean;
}

export interface ReadLocalPobBuildOptions extends LocalPobDiscoveryOptions {
  dir?: string;
  recursive?: boolean;
}

export interface LocalPobBuildEntry {
  name: string;
  path: string;
  relativePath: string;
  sizeBytes: number;
  updatedAt: string;
}

export interface LocalPobBuildContent {
  name: string;
  path: string;
  xml: string;
}

function resolveHomeDir(opts?: LocalPobDiscoveryOptions): string {
  if (opts?.homeDir?.trim()) return opts.homeDir.trim();
  const env = opts?.env;
  if (env) {
    const fromEnv = env.HOME?.trim() || env.USERPROFILE?.trim();
    if (fromEnv) return fromEnv;
  }
  return homedir();
}

/**
 * Returns candidate Path of Building (PoE2) Builds directories for the active platform,
 * or `[resolve(EXILE_MCP_POB_BUILDS_DIR)]` when the env override is set.
 */
export function getDefaultPobBuildsDirs(opts?: LocalPobDiscoveryOptions): string[] {
  const env = opts?.env ?? process.env;
  const override = env.EXILE_MCP_POB_BUILDS_DIR?.trim();
  if (override) {
    return [resolve(override)];
  }

  const platform = opts?.platform ?? process.platform;
  const home = resolveHomeDir(opts);
  const candidates: string[] = [];

  if (platform === "win32") {
    candidates.push(join(home, "Documents", ...POB_BUILDS_SUBPATH));
    candidates.push(join(home, "OneDrive", "Documents", ...POB_BUILDS_SUBPATH));
    const oneDriveEnv = env.OneDrive?.trim() || env.OneDriveConsumer?.trim();
    if (oneDriveEnv) {
      candidates.push(join(oneDriveEnv, "Documents", ...POB_BUILDS_SUBPATH));
    }
  } else if (platform === "darwin") {
    candidates.push(join(home, "Documents", ...POB_BUILDS_SUBPATH));
  } else {
    const xdgData = env.XDG_DATA_HOME?.trim();
    if (xdgData) {
      candidates.push(join(xdgData, ...POB_BUILDS_SUBPATH));
    }
    candidates.push(join(home, ".local", "share", ...POB_BUILDS_SUBPATH));
    candidates.push(join(home, "Documents", ...POB_BUILDS_SUBPATH));
  }

  return [...new Set(candidates.map((p) => resolve(p)))];
}

function isRegularDirectory(dirPath: string): boolean {
  try {
    return existsSync(dirPath) && statSync(dirPath).isDirectory();
  } catch {
    return false;
  }
}

function isRegularFile(filePath: string): boolean {
  try {
    return existsSync(filePath) && statSync(filePath).isFile();
  } catch {
    return false;
  }
}

function walkPobXmlFiles(
  rootDir: string,
  currentDir: string,
  recursive: boolean,
  depth: number,
  seenPaths: Set<string>,
  out: Array<LocalPobBuildEntry & { mtimeMs: number }>,
): void {
  if (depth > MAX_WALK_DEPTH) return;
  let entries;
  try {
    entries = readdirSync(currentDir, { withFileTypes: true });
  } catch {
    return;
  }

  for (const entry of entries) {
    if (entry.name.startsWith(".")) continue;
    const fullPath = resolve(currentDir, entry.name);
    if (entry.isDirectory()) {
      if (recursive) {
        walkPobXmlFiles(rootDir, fullPath, recursive, depth + 1, seenPaths, out);
      }
      continue;
    }
    if (!entry.isFile()) continue;
    if (extname(entry.name).toLowerCase() !== ".xml") continue;
    if (seenPaths.has(fullPath)) continue;

    let st;
    try {
      st = statSync(fullPath);
    } catch {
      continue;
    }
    if (st.size > MAX_POB_XML_BYTES) continue;

    seenPaths.add(fullPath);
    out.push({
      name: basename(entry.name, extname(entry.name)),
      path: fullPath,
      relativePath: relative(rootDir, fullPath).replace(/\\/g, "/"),
      sizeBytes: st.size,
      updatedAt: st.mtime.toISOString(),
      mtimeMs: st.mtimeMs,
    });
  }
}

/**
 * Discovers `.xml` build files in PoB2 Builds directories, sorted newest-first by mtime.
 */
export function listLocalPobBuilds(opts: ListLocalPobBuildsOptions = {}): LocalPobBuildEntry[] {
  const recursive = opts.recursive ?? true;
  const searchDirs = opts.dir?.trim() ? [resolve(opts.dir.trim())] : getDefaultPobBuildsDirs(opts);

  const seenPaths = new Set<string>();
  const collected: Array<LocalPobBuildEntry & { mtimeMs: number }> = [];

  for (const dir of searchDirs) {
    if (!isRegularDirectory(dir)) continue;
    walkPobXmlFiles(dir, dir, recursive, 0, seenPaths, collected);
  }

  collected.sort((a, b) => {
    if (b.mtimeMs !== a.mtimeMs) return b.mtimeMs - a.mtimeMs;
    return a.name.localeCompare(b.name);
  });

  return collected.map(({ mtimeMs: _mtimeMs, ...entry }) => entry);
}

function readXmlWithSizeGuard(filePath: string): LocalPobBuildContent {
  const resolved = resolve(filePath);
  const st = statSync(resolved);
  if (st.size > MAX_POB_XML_BYTES) {
    throw new Error(`PoB build file "${resolved}" exceeds ${MAX_POB_XML_BYTES} byte limit (${st.size} bytes).`);
  }
  const xml = readFileSync(resolved, "utf8");
  return {
    name: basename(resolved, extname(resolved)),
    path: resolved,
    xml,
  };
}

function findBestBuildMatch(builds: LocalPobBuildEntry[], query: string): LocalPobBuildEntry | null {
  const normQuery = query.trim().replace(/\\/g, "/");
  const lowerQuery = normQuery.toLowerCase();
  const baseQuery = normQuery.replace(/\.xml$/i, "");
  const lowerBaseQuery = baseQuery.toLowerCase();

  const exactFile =
    builds.find((b) => basename(b.path) === normQuery || b.relativePath === normQuery) ??
    builds.find((b) => basename(b.path).toLowerCase() === lowerQuery || b.relativePath.toLowerCase() === lowerQuery);
  if (exactFile) return exactFile;

  const exactBasename =
    builds.find((b) => b.name === baseQuery) ??
    builds.find((b) => b.name.toLowerCase() === lowerBaseQuery);
  if (exactBasename) return exactBasename;

  const prefixMatch = builds.find((b) => b.name.toLowerCase().startsWith(lowerBaseQuery));
  if (prefixMatch) return prefixMatch;

  const substringMatch = builds.find(
    (b) => b.name.toLowerCase().includes(lowerBaseQuery) || b.relativePath.toLowerCase().includes(lowerBaseQuery),
  );
  if (substringMatch) return substringMatch;

  const tokens = lowerBaseQuery
    .split(/[\s/_-]+/)
    .map((t) => t.trim())
    .filter(Boolean);
  if (tokens.length > 1) {
    const tokenMatch = builds.find((b) => {
      const hay = `${b.name} ${b.relativePath}`.toLowerCase();
      return tokens.every((tok) => hay.includes(tok));
    });
    if (tokenMatch) return tokenMatch;
  }

  return null;
}

/**
 * Resolves and reads a local PoB2 `.xml` build by exact file path, filename, or
 * case-insensitive fuzzy basename match.
 */
export function readLocalPobBuild(nameOrPath: string, opts: ReadLocalPobBuildOptions = {}): LocalPobBuildContent {
  const query = nameOrPath?.trim();
  if (!query) {
    throw new Error("Provide a PoB2 build name or .xml file path.");
  }

  if (isRegularFile(query)) {
    return readXmlWithSizeGuard(query);
  }

  if (opts.dir?.trim()) {
    const inDir = resolve(opts.dir.trim(), query);
    if (isRegularFile(inDir)) {
      return readXmlWithSizeGuard(inDir);
    }
  }

  const builds = listLocalPobBuilds(opts);
  const matched = findBestBuildMatch(builds, query);
  if (matched) {
    return readXmlWithSizeGuard(matched.path);
  }

  const searched = opts.dir?.trim() ? [resolve(opts.dir.trim())] : getDefaultPobBuildsDirs(opts);
  throw new Error(
    `No local PoB2 build matched "${query}". Searched: ${searched.join(", ")} (${builds.length} .xml build(s) found).`,
  );
}
