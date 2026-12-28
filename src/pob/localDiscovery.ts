import {
  existsSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  realpathSync,
  renameSync,
  statSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { homedir } from "node:os";
import { basename, extname, isAbsolute, join, relative, resolve } from "node:path";

const MAX_POB_XML_BYTES = 10 * 1024 * 1024; // 10 MiB safety cap per .xml build file
const MAX_WALK_DEPTH = 10;
const MAX_SAVE_FILENAME_LENGTH = 128;
const WINDOWS_RESERVED_BASENAME_RE = /^(?:con|prn|aux|nul|com[1-9\u00b9\u00b2\u00b3]|lpt[1-9\u00b9\u00b2\u00b3])$/i;
const UNSAFE_FILENAME_CHAR_RE = /[\x00-\x1f\x7f/\\:*?"<>|]/;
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
  /** When true, require `.xml` extension and `realpathSync` containment inside `opts.dir` or `getDefaultPobBuildsDirs(opts)`. */
  restrictToBuildsDirs?: boolean;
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

function assertContainedPobXmlFile(filePath: string, opts: ReadLocalPobBuildOptions): string {
  const resolved = resolve(filePath);
  if (extname(resolved).toLowerCase() !== ".xml") {
    throw new Error(`Refusing to read non-.xml PoB build file "${resolved}".`);
  }
  const realFile = realpathSync(resolved);
  if (extname(realFile).toLowerCase() !== ".xml") {
    throw new Error(`Refusing to read non-.xml PoB build target "${realFile}".`);
  }
  const st = statSync(realFile);
  if (!st.isFile()) {
    throw new Error(`Refusing to read non-regular PoB build file "${realFile}".`);
  }
  const allowedRoots = opts.dir?.trim() ? [resolve(opts.dir.trim())] : getDefaultPobBuildsDirs(opts);
  const insideAllowed = allowedRoots.some((root) => {
    if (!isRegularDirectory(root)) return false;
    try {
      const realRoot = realpathSync(root);
      const rel = relative(realRoot, realFile);
      return Boolean(rel) && !rel.startsWith("..") && !isAbsolute(rel);
    } catch {
      return false;
    }
  });
  if (!insideAllowed) {
    throw new Error(
      `Refusing to read PoB build file outside allowed Builds directory: "${resolved}".`,
    );
  }
  return realFile;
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
    const safePath = opts.restrictToBuildsDirs ? assertContainedPobXmlFile(query, opts) : query;
    return readXmlWithSizeGuard(safePath);
  }

  if (opts.dir?.trim()) {
    const inDir = resolve(opts.dir.trim(), query);
    if (isRegularFile(inDir)) {
      const safePath = opts.restrictToBuildsDirs ? assertContainedPobXmlFile(inDir, opts) : inDir;
      return readXmlWithSizeGuard(safePath);
    }
  }

  const builds = listLocalPobBuilds(opts);
  const matched = findBestBuildMatch(builds, query);
  if (matched) {
    const safePath = opts.restrictToBuildsDirs ? assertContainedPobXmlFile(matched.path, opts) : matched.path;
    return readXmlWithSizeGuard(safePath);
  }

  const searched = opts.dir?.trim() ? [resolve(opts.dir.trim())] : getDefaultPobBuildsDirs(opts);
  throw new Error(
    `No local PoB2 build matched "${query}". Searched: ${searched.join(", ")} (${builds.length} .xml build(s) found).`,
  );
}

export interface SaveLocalPobBuildOptions extends LocalPobDiscoveryOptions {
  dir?: string;
}

export interface SavedLocalPobBuild {
  name: string;
  path: string;
  sizeBytes: number;
}

/**
 * Validates a bare PoB2 `.xml` build filename (`save_as`) and returns its normalized `<name>.xml` filename.
 * Rejects path separators, `..`, leading/trailing dots, colons, wildcards, control chars, and Windows reserved device names.
 */
export function validateLocalPobSaveName(saveAs: string): string {
  if (typeof saveAs !== "string") {
    throw new Error("save_as must be a non-empty PoB2 build filename string (e.g. 'Deadeye Upgrade.xml').");
  }
  const trimmed = saveAs.trim();
  if (!trimmed) {
    throw new Error("save_as must be a non-empty PoB2 build filename (e.g. 'Deadeye Upgrade.xml').");
  }
  if (UNSAFE_FILENAME_CHAR_RE.test(trimmed)) {
    throw new Error(
      `Invalid save_as filename "${trimmed}": path separators, colons, wildcards, and control characters are not allowed.`,
    );
  }
  const stem = trimmed.replace(/\.xml$/i, "").trim();
  if (!stem || stem === "." || stem === ".." || stem.startsWith(".") || stem.endsWith(".")) {
    throw new Error(`Invalid save_as filename "${trimmed}": hidden or dot-relative filenames are not allowed.`);
  }
  const devicePrefix = (stem.split(".")[0] ?? "").trim();
  if (WINDOWS_RESERVED_BASENAME_RE.test(stem) || WINDOWS_RESERVED_BASENAME_RE.test(devicePrefix)) {
    throw new Error(`Invalid save_as filename "${trimmed}": "${devicePrefix || stem}" is a reserved device name.`);
  }
  const normalized = `${stem}.xml`;
  if (normalized.length > MAX_SAVE_FILENAME_LENGTH) {
    throw new Error(`save_as filename exceeds ${MAX_SAVE_FILENAME_LENGTH} characters.`);
  }
  return normalized;
}

/**
 * Safely writes a PoB2 `.xml` build inside `EXILE_MCP_POB_BUILDS_DIR` (or the active platform's PoB2 Builds directory)
 * using strict single-segment filename validation, `realpathSync` containment checks, symlink refusal, and atomic rename.
 */
export function saveLocalPobBuild(
  saveAs: string,
  xml: string,
  opts: SaveLocalPobBuildOptions = {},
): SavedLocalPobBuild {
  const fileName = validateLocalPobSaveName(saveAs);
  if (!xml.trim().startsWith("<") || !/<PathOfBuilding2?\b/i.test(xml)) {
    throw new Error("Refusing to save non-PoB XML build content.");
  }
  const sizeBytes = Buffer.byteLength(xml, "utf8");
  if (sizeBytes > MAX_POB_XML_BYTES) {
    throw new Error(`Exported PoB build exceeds ${MAX_POB_XML_BYTES} byte limit (${sizeBytes} bytes).`);
  }

  const candidates = opts.dir?.trim() ? [resolve(opts.dir.trim())] : getDefaultPobBuildsDirs(opts);
  const targetDir = candidates.find((d) => isRegularDirectory(d)) ?? candidates[0];
  if (!targetDir) {
    throw new Error("Could not resolve a local PoB2 Builds directory.");
  }

  mkdirSync(targetDir, { recursive: true });
  const realRoot = realpathSync(targetDir);
  const targetPath = resolve(realRoot, fileName);
  const rel = relative(realRoot, targetPath);
  if (!rel || rel.startsWith("..") || isAbsolute(rel) || rel.includes("/") || rel.includes("\\")) {
    throw new Error(`Refusing to write outside PoB2 Builds directory "${realRoot}".`);
  }

  const existingStat = lstatSync(targetPath, { throwIfNoEntry: false });
  if (existingStat) {
    if (existingStat.isSymbolicLink()) {
      throw new Error(`Refusing to overwrite symbolic link "${targetPath}".`);
    }
    if (existingStat.isDirectory()) {
      throw new Error(`Refusing to overwrite directory "${targetPath}".`);
    }
    if (!existingStat.isFile()) {
      throw new Error(`Refusing to overwrite non-regular file "${targetPath}".`);
    }
  }

  const tmpPath = join(
    realRoot,
    `.${fileName}.tmp.${process.pid}.${Date.now()}.${Math.random().toString(36).slice(2, 8)}`,
  );
  try {
    writeFileSync(tmpPath, xml, { encoding: "utf8", flag: "wx" });
    renameSync(tmpPath, targetPath);
  } catch (err) {
    try {
      unlinkSync(tmpPath);
    } catch {
      // best-effort cleanup
    }
    throw err;
  }

  return {
    name: fileName.slice(0, -4),
    path: targetPath,
    sizeBytes,
  };
}
