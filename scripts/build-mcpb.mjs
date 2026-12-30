#!/usr/bin/env node
/**
 * Builds an Anthropic Desktop Extensions (.mcpb) archive for one-click
 * Claude Desktop installation with zero external npm or OS archive tools.
 *
 * Usage:
 *   node scripts/build-mcpb.mjs
 *   node scripts/build-mcpb.mjs --out dist-mcpb/exile-mcp.mcpb
 */
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { dirname, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import * as zlib from "node:zlib";

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(__dirname, "..");

const MAX_DATA_FILE_BYTES = 25 * 1024 * 1024; // 25 MiB cap to exclude huge temp/scratch files
const EXCLUDED_DATA_EXTS = [".sqlite-wal", ".sqlite-shm", ".sqlite-journal", ".tmp", ".bak", ".log"];
const EXCLUDED_BASENAMES = new Set([".DS_Store", "Thumbs.db", "desktop.ini"]);
const NODE_MODULE_EXCLUDED_DIRS = new Set([
  ".bin",
  ".cache",
  ".git",
  ".github",
  "__pycache__",
  "__tests__",
  "docs",
  "node_modules",
  "test",
  "tests",
]);

const CRC32_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i += 1) {
    let c = i;
    for (let k = 0; k < 8; k += 1) {
      c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[i] = c >>> 0;
  }
  return table;
})();

function computeCrc32(buf) {
  if (typeof zlib.crc32 === "function") {
    return zlib.crc32(buf) >>> 0;
  }
  let crc = 0xffffffff;
  for (let i = 0; i < buf.length; i += 1) {
    crc = CRC32_TABLE[(crc ^ buf[i]) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function toDosTimeDate(date) {
  const year = Math.max(1980, date.getUTCFullYear());
  const month = date.getUTCMonth() + 1;
  const day = date.getUTCDate();
  const hours = date.getUTCHours();
  const minutes = date.getUTCMinutes();
  const seconds = Math.floor(date.getUTCSeconds() / 2);
  const dosTime = ((hours & 0x1f) << 11) | ((minutes & 0x3f) << 5) | (seconds & 0x1f);
  const dosDate = (((year - 1980) & 0x7f) << 9) | ((month & 0x0f) << 5) | (day & 0x1f);
  return { dosTime, dosDate };
}

/**
 * Creates a standard PKZIP archive buffer using Node's built-in zlib DEFLATE.
 * Entries use UTF-8 filenames and store vs deflate automatically per entry.
 */
export function createZipBuffer(entries) {
  const localParts = [];
  const centralParts = [];
  let offset = 0;

  for (const entry of entries) {
    const zipPath = entry.name.replace(/\\/g, "/").replace(/^\/+/, "");
    const nameBuf = Buffer.from(zipPath, "utf8");
    const rawBuf = Buffer.isBuffer(entry.data) ? entry.data : Buffer.from(entry.data, "utf8");
    const crc = computeCrc32(rawBuf);
    const mtime = entry.mtime instanceof Date ? entry.mtime : new Date();
    const { dosTime, dosDate } = toDosTimeDate(mtime);

    const alreadyCompressed = /\.(gz|zip|png|jpg|jpeg|webp|woff2)$/i.test(zipPath);
    const deflated = rawBuf.length > 0 && !alreadyCompressed ? zlib.deflateRawSync(rawBuf, { level: 9 }) : null;
    const useDeflate = deflated !== null && deflated.length < rawBuf.length;
    const method = useDeflate ? 8 : 0;
    const payload = useDeflate ? deflated : rawBuf;

    // General purpose bit 11 (0x0800): UTF-8 filename encoding
    const flags = 0x0800;

    const localHeader = Buffer.alloc(30 + nameBuf.length);
    localHeader.writeUInt32LE(0x04034b50, 0);
    localHeader.writeUInt16LE(20, 4); // version needed to extract (2.0)
    localHeader.writeUInt16LE(flags, 6);
    localHeader.writeUInt16LE(method, 8);
    localHeader.writeUInt16LE(dosTime, 10);
    localHeader.writeUInt16LE(dosDate, 12);
    localHeader.writeUInt32LE(crc, 14);
    localHeader.writeUInt32LE(payload.length, 18);
    localHeader.writeUInt32LE(rawBuf.length, 22);
    localHeader.writeUInt16LE(nameBuf.length, 26);
    localHeader.writeUInt16LE(0, 28); // extra field length
    nameBuf.copy(localHeader, 30);

    const centralHeader = Buffer.alloc(46 + nameBuf.length);
    centralHeader.writeUInt32LE(0x02014b50, 0);
    centralHeader.writeUInt16LE(20, 4); // version made by
    centralHeader.writeUInt16LE(20, 6); // version needed to extract
    centralHeader.writeUInt16LE(flags, 8);
    centralHeader.writeUInt16LE(method, 10);
    centralHeader.writeUInt16LE(dosTime, 12);
    centralHeader.writeUInt16LE(dosDate, 14);
    centralHeader.writeUInt32LE(crc, 16);
    centralHeader.writeUInt32LE(payload.length, 20);
    centralHeader.writeUInt32LE(rawBuf.length, 24);
    centralHeader.writeUInt16LE(nameBuf.length, 28);
    centralHeader.writeUInt16LE(0, 30); // extra field length
    centralHeader.writeUInt16LE(0, 32); // file comment length
    centralHeader.writeUInt16LE(0, 34); // disk number start
    centralHeader.writeUInt16LE(0, 36); // internal file attrs
    centralHeader.writeUInt32LE(0, 38); // external file attrs
    centralHeader.writeUInt32LE(offset, 42);
    nameBuf.copy(centralHeader, 46);

    localParts.push(localHeader, payload);
    centralParts.push(centralHeader);
    offset += localHeader.length + payload.length;
  }

  const centralDir = Buffer.concat(centralParts);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(0, 4); // disk number
  eocd.writeUInt16LE(0, 6); // central dir start disk
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(centralDir.length, 12);
  eocd.writeUInt32LE(offset, 16);
  eocd.writeUInt16LE(0, 20); // comment length

  return Buffer.concat([...localParts, centralDir, eocd]);
}

function shouldExcludeFile(relPosixPath, sizeBytes, isDataDir) {
  const base = relPosixPath.slice(relPosixPath.lastIndexOf("/") + 1);
  if (EXCLUDED_BASENAMES.has(base)) return true;
  if (/\.tmp(?:\.|$)/i.test(base)) return true;
  if (!isDataDir && (base.endsWith(".d.ts") || base.endsWith(".map") || base.endsWith(".tsbuildinfo"))) {
    return true;
  }
  if (isDataDir) {
    const lower = base.toLowerCase();
    if (EXCLUDED_DATA_EXTS.some((ext) => lower.endsWith(ext))) return true;
    if (sizeBytes > MAX_DATA_FILE_BYTES) return true;
  }
  return false;
}

function shouldExcludeNodeModuleFile(relPosixPath) {
  const base = relPosixPath.slice(relPosixPath.lastIndexOf("/") + 1);
  if (EXCLUDED_BASENAMES.has(base)) return true;
  if (/\.tmp(?:\.|$)/i.test(base)) return true;
  const lower = base.toLowerCase();
  if (lower.endsWith(".map") || lower.endsWith(".tsbuildinfo")) return true;
  if (lower.endsWith(".ts") || lower.endsWith(".mts") || lower.endsWith(".cts")) return true;
  if (/^(readme|changelog)(?:\.|$)/i.test(base)) return true;
  return false;
}

function resolvePackageDir(depName, searchFromDir, rootDir) {
  let current = resolve(searchFromDir);
  const stopAt = resolve(rootDir);
  while (true) {
    const candidate = resolve(current, "node_modules", depName);
    if (existsSync(resolve(candidate, "package.json"))) {
      return candidate;
    }
    if (current === stopAt) return null;
    const parent = dirname(current);
    if (parent === current) return null;
    current = parent;
  }
}

/**
 * Recursively resolves production runtime packages declared in `pkg.dependencies`
 * (and their transitive `dependencies`), ignoring `devDependencies`.
 * Returns entries sorted by POSIX `relPath` (e.g. `node_modules/zod`).
 */
export function resolveProductionPackages(rootDir, pkg) {
  const rootDeps = Object.keys(pkg?.dependencies ?? {}).sort((a, b) => a.localeCompare(b));
  if (rootDeps.length === 0) return [];

  const absRoot = resolve(rootDir);
  const visited = new Set();
  const packages = [];
  const queue = rootDeps.map((name) => ({ name, fromDir: absRoot, fromLabel: "package.json" }));

  while (queue.length > 0) {
    const { name, fromDir, fromLabel } = queue.shift();
    const pkgDir = resolvePackageDir(name, fromDir, absRoot);
    if (!pkgDir) {
      throw new Error(
        `Runtime dependency "${name}" listed in ${fromLabel} was not found in node_modules. Run "npm ci" first.`,
      );
    }
    const relPath = relative(absRoot, pkgDir).replace(/\\/g, "/");
    if (visited.has(relPath)) continue;
    visited.add(relPath);
    packages.push({ name, absDir: pkgDir, relPath });

    const depPkg = JSON.parse(readFileSync(resolve(pkgDir, "package.json"), "utf8"));
    const childDeps = Object.keys(depPkg?.dependencies ?? {}).sort((a, b) => a.localeCompare(b));
    for (const childName of childDeps) {
      queue.push({ name: childName, fromDir: pkgDir, fromLabel: `${relPath}/package.json` });
    }
  }

  return packages.sort((a, b) => a.relPath.localeCompare(b.relPath));
}

function collectNodeModuleDirEntries(rootDir, absDir, topPrefix, out) {
  const items = readdirSync(absDir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name));
  for (const item of items) {
    if (item.isDirectory()) {
      if (NODE_MODULE_EXCLUDED_DIRS.has(item.name)) continue;
      collectNodeModuleDirEntries(rootDir, resolve(absDir, item.name), topPrefix, out);
      continue;
    }
    if (!item.isFile()) continue;
    const full = resolve(absDir, item.name);
    const rel = relative(rootDir, full).replace(/\\/g, "/");
    if (shouldExcludeNodeModuleFile(rel)) continue;
    const st = statSync(full);
    out.push({
      name: topPrefix ? `${topPrefix}/${rel}` : rel,
      data: readFileSync(full),
      mtime: st.mtime,
    });
  }
}

/**
 * Collects zip entries for all production runtime `node_modules/` packages.
 * Returns an empty array when `pkg.dependencies` is empty or omitted.
 */
export function collectRuntimeNodeModuleEntries(rootDir, pkg, topPrefix = "") {
  const packages = resolveProductionPackages(rootDir, pkg);
  if (packages.length === 0) return [];
  const entries = [];
  for (const mod of packages) {
    collectNodeModuleDirEntries(rootDir, mod.absDir, topPrefix, entries);
  }
  return entries;
}

function collectDirEntries(rootDir, absDir, isDataDir, out) {
  const items = readdirSync(absDir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name));
  for (const item of items) {
    const full = resolve(absDir, item.name);
    if (item.isDirectory()) {
      collectDirEntries(rootDir, full, isDataDir, out);
      continue;
    }
    if (!item.isFile()) continue;
    const st = statSync(full);
    const rel = relative(rootDir, full).replace(/\\/g, "/");
    if (shouldExcludeFile(rel, st.size, isDataDir)) continue;
    out.push({
      name: rel,
      data: readFileSync(full),
      mtime: st.mtime,
    });
  }
}

export function buildMcpbManifest(pkg) {
  const authorName =
    typeof pkg.author === "string"
      ? pkg.author.trim()
      : pkg.author && typeof pkg.author.name === "string"
        ? pkg.author.name.trim()
        : "Grayswandir";
  const repoRaw =
    typeof pkg.repository === "string"
      ? pkg.repository
      : pkg.repository && typeof pkg.repository.url === "string"
        ? pkg.repository.url
        : "https://github.com/grayslawson/exile-mcp";
  const repoUrl = repoRaw.replace(/^git\+/, "").replace(/\.git$/, "");

  return {
    $schema: "https://raw.githubusercontent.com/anthropics/mcpb/main/schemas/mcpb-manifest-v0.3.schema.json",
    manifest_version: "0.3",
    name: pkg.name ?? "exile-mcp",
    display_name: "Exile MCP — PoE 2",
    version: pkg.version,
    description: pkg.description ?? "Path of Exile 2 (1.0) crafting, PoB2, Trade2, and regex MCP server.",
    author: {
      name: authorName,
      ...(typeof pkg.homepage === "string" && pkg.homepage.trim() ? { url: pkg.homepage.trim() } : {}),
    },
    repository: {
      type: "git",
      url: repoUrl,
    },
    ...(typeof pkg.homepage === "string" && pkg.homepage.trim() ? { homepage: pkg.homepage.trim() } : {}),
    documentation: `${repoUrl}/blob/main/docs/MCP-CLIENTS.md`,
    support: `${repoUrl}/issues`,
    icon: "assets/logo-400.png",
    privacy_policies: [`${repoUrl}/blob/main/PRIVACY.md`],
    license: pkg.license ?? "MIT",
    keywords: Array.isArray(pkg.keywords) ? pkg.keywords : ["path-of-exile-2", "poe2", "mcp", "pob2"],
    tools_generated: true,
    prompts_generated: true,
    compatibility: {
      platforms: ["darwin", "win32", "linux"],
      runtimes: {
        node: ">=24.0.0",
      },
    },
    user_config: {
      poe2_league: {
        type: "string",
        title: "PoE 2 League",
        description: "Optional Path of Exile 2 league override for Trade2, poe2scout, and poe.ninja lookups.",
        required: false,
        default: "Conquerors of Wraeclast",
      },
      poesessid: {
        type: "string",
        title: "Trade2 POESESSID Cookie",
        description:
          "Optional pathofexile.com session cookie for signed-in Trade2 weighted searches. Sent only to pathofexile.com; never logged or included in telemetry.",
        required: false,
        sensitive: true,
        default: "",
      },
    },
    server: {
      type: "node",
      entry_point: "dist/mcp/cli.js",
      mcp_config: {
        command: "node",
        args: ["${__dirname}/dist/mcp/cli.js"],
        env: {
          EXILE_MCP_PROFILE: "core",
          POE2_LEAGUE: "${user_config.poe2_league}",
          EXILE_MCP_POESESSID: "${user_config.poesessid}",
        },
      },
    },
  };
}

function parseOutArg(argv) {
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--out" && argv[i + 1]) {
      return resolve(argv[i + 1]);
    }
    if (arg.startsWith("--out=")) {
      return resolve(arg.slice("--out=".length));
    }
  }
  return null;
}

function main() {
  const pkgPath = resolve(ROOT, "package.json");
  if (!existsSync(pkgPath)) {
    console.error(`package.json not found at ${pkgPath}`);
    process.exit(1);
  }
  const pkg = JSON.parse(readFileSync(pkgPath, "utf8"));
  if (!pkg.version || typeof pkg.version !== "string") {
    console.error("package.json is missing a valid version string.");
    process.exit(1);
  }

  const distDir = resolve(ROOT, "dist");
  const cliEntry = resolve(distDir, "mcp", "cli.js");
  if (!existsSync(distDir) || !existsSync(cliEntry)) {
    console.error(`Built server not found at ${cliEntry}. Run "npm run build" before building the .mcpb bundle.`);
    process.exit(1);
  }

  const dataDir = resolve(ROOT, "data");
  if (!existsSync(dataDir)) {
    console.error(`Data directory not found at ${dataDir}.`);
    process.exit(1);
  }

  const outPath = parseOutArg(process.argv.slice(2)) ?? resolve(ROOT, "dist-mcpb", `${pkg.name}-${pkg.version}.mcpb`);
  const manifestPath = resolve(ROOT, "manifest.json");
  let manifest;
  let manifestBuf;
  let manifestMtime = new Date();
  if (existsSync(manifestPath)) {
    const rawManifest = readFileSync(manifestPath, "utf8");
    manifest = JSON.parse(rawManifest);
    if (manifest.version !== pkg.version) {
      console.error(
        `manifest.json version (${manifest.version}) does not match package.json (${pkg.version}). Run "npm run version:sync".`,
      );
      process.exit(1);
    }
    manifestBuf = Buffer.from(rawManifest, "utf8");
    manifestMtime = statSync(manifestPath).mtime;
  } else {
    manifest = buildMcpbManifest(pkg);
    manifestBuf = Buffer.from(`${JSON.stringify(manifest, null, 2)}\n`, "utf8");
  }

  const entries = [
    { name: "manifest.json", data: manifestBuf, mtime: manifestMtime },
    { name: "package.json", data: readFileSync(pkgPath), mtime: statSync(pkgPath).mtime },
  ];

  if (typeof manifest.icon === "string" && manifest.icon && !/^https?:\/\//i.test(manifest.icon)) {
    const iconRel = manifest.icon.replace(/\\/g, "/").replace(/^\.\//, "");
    const iconPath = resolve(ROOT, iconRel);
    if (!existsSync(iconPath)) {
      console.error(`Manifest icon not found at ${iconPath}`);
      process.exit(1);
    }
    entries.push({ name: iconRel, data: readFileSync(iconPath), mtime: statSync(iconPath).mtime });
  }

  const licensePath = resolve(ROOT, "LICENSE");
  if (existsSync(licensePath)) {
    entries.push({ name: "LICENSE", data: readFileSync(licensePath), mtime: statSync(licensePath).mtime });
  }

  collectDirEntries(ROOT, distDir, false, entries);
  collectDirEntries(ROOT, dataDir, true, entries);
  entries.push(...collectRuntimeNodeModuleEntries(ROOT, pkg));

  const archive = createZipBuffer(entries);
  mkdirSync(dirname(outPath), { recursive: true });
  writeFileSync(outPath, archive);

  console.log(
    `Built ${outPath} (${entries.length} files, ${(archive.length / 1024).toFixed(1)} KB, v${pkg.version})`,
  );
}

const isMain = (() => {
  try {
    return Boolean(process.argv[1]) && resolve(process.argv[1]) === fileURLToPath(import.meta.url);
  } catch {
    return false;
  }
})();

if (isMain) {
  main();
}
