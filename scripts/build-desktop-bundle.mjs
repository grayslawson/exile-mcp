#!/usr/bin/env node
/**
 * Zero-dependency desktop bundle builder for exile-mcp.
 *
 * Builds a portable zip archive containing:
 *   - dist/
 *   - data/
 *   - node_modules/ (production runtime dependencies only, when non-empty)
 *   - apps/overlay/
 *   - apps/launcher/
 *   - package.json
 *   - LICENSE (when present)
 *   - README-PORTABLE.txt
 *
 * Optional `--sea` flag builds a Node.js Single Executable Application:
 *   - On Node 25.5+ / 26+: uses built-in `node --build-sea <config>` (no postject needed).
 *   - On Node 24: generates a prep blob via `node --experimental-sea-config` (and injects
 *     into a copied Node binary automatically if `postject` is installed locally).
 *
 * Usage:
 *   node scripts/build-desktop-bundle.mjs
 *   node scripts/build-desktop-bundle.mjs --dry-run
 *   node scripts/build-desktop-bundle.mjs --out dist-desktop --zip-name exile-mcp-win-portable.zip
 *   node scripts/build-desktop-bundle.mjs --sea
 */
import { execFileSync, spawnSync } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { dirname, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { collectRuntimeNodeModuleEntries, createZipBuffer } from "./build-mcpb.mjs";

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(__dirname, "..");

const DEFAULT_OUT_DIR = resolve(ROOT, "dist-desktop");
const DEFAULT_ZIP_NAME = "exile-mcp-win-portable.zip";
const BUNDLE_TOP_DIR = "exile-mcp-win-portable";
const MAX_DATA_FILE_BYTES = 25 * 1024 * 1024;
const EXCLUDED_DATA_EXTS = [".sqlite-wal", ".sqlite-shm", ".sqlite-journal", ".tmp", ".bak", ".log"];
const EXCLUDED_BASENAMES = new Set([".DS_Store", "Thumbs.db", "desktop.ini"]);
const EXCLUDED_DIR_NAMES = new Set(["__pycache__", ".pytest_cache"]);
const SEA_SENTINEL_FUSE = "NODE_SEA_FUSE_fce680ab2cc467b6e072b8b5df1996b2";

function parseArgs(argv) {
  const opts = {
    outDir: DEFAULT_OUT_DIR,
    zipName: DEFAULT_ZIP_NAME,
    sea: false,
    dryRun: false,
    help: false,
  };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--sea") {
      opts.sea = true;
    } else if (arg === "--dry-run") {
      opts.dryRun = true;
    } else if (arg === "-h" || arg === "--help") {
      opts.help = true;
    } else if (arg === "--out" && argv[i + 1]) {
      opts.outDir = resolve(argv[++i]);
    } else if (arg.startsWith("--out=")) {
      opts.outDir = resolve(arg.slice("--out=".length));
    } else if (arg === "--zip-name" && argv[i + 1]) {
      opts.zipName = argv[++i];
    } else if (arg.startsWith("--zip-name=")) {
      opts.zipName = arg.slice("--zip-name=".length);
    } else {
      throw new Error(`Unknown option: ${arg}`);
    }
  }
  return opts;
}

function shouldExclude(relPosixPath, sizeBytes, kind) {
  const base = relPosixPath.slice(relPosixPath.lastIndexOf("/") + 1);
  if (EXCLUDED_BASENAMES.has(base)) return true;
  if (/\.tmp(?:\.|$)/i.test(base)) return true;

  if (kind === "dist") {
    if (base.endsWith(".d.ts") || base.endsWith(".map") || base.endsWith(".tsbuildinfo")) return true;
  } else if (kind === "data") {
    const lower = base.toLowerCase();
    if (EXCLUDED_DATA_EXTS.some((ext) => lower.endsWith(ext))) return true;
    if (sizeBytes > MAX_DATA_FILE_BYTES) return true;
  } else if (kind === "overlay") {
    if (base.endsWith(".pyc") || base.endsWith(".pyo")) return true;
  }
  return false;
}

function collectDir(rootDir, absDir, kind, topPrefix, out) {
  const items = readdirSync(absDir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name));
  for (const item of items) {
    if (item.isDirectory() && EXCLUDED_DIR_NAMES.has(item.name)) continue;
    const full = resolve(absDir, item.name);
    if (item.isDirectory()) {
      collectDir(rootDir, full, kind, topPrefix, out);
      continue;
    }
    if (!item.isFile()) continue;
    const st = statSync(full);
    const rel = relative(rootDir, full).replace(/\\/g, "/");
    if (shouldExclude(rel, st.size, kind)) continue;
    out.push({
      name: `${topPrefix}/${rel}`,
      data: readFileSync(full),
      mtime: st.mtime,
    });
  }
}

export function buildPortableReadme(pkg) {
  const version = pkg.version ?? "0.0.0";
  return [
    `ExileMCP Portable Desktop Bundle v${version}`,
    "==========================================",
    "",
    "Independent, MIT-licensed, GGG ToS-safe Path of Exile 2 (1.0) companion.",
    "- NEVER reads game memory",
    "- NEVER injects DLLs or hooks into PoE 2",
    "- NEVER modifies game files",
    "- NEVER sends keyboard or mouse input to PoE 2",
    "",
    "Requirements",
    "------------",
    "- Node.js 24+ (Windows launcher can install it via winget automatically if missing)",
    "- Optional (Windows frameless always-on-top HUD & Mini-HUD): Python 3 + `pip install pywebview`",
    "",
    "Quick Start (Windows)",
    "---------------------",
    "1. Extract this folder anywhere you like (e.g., C:\\Tools\\exile-mcp-win-portable).",
    "2. Double-click apps\\launcher\\ExileMCP.cmd.",
    "3. A gold-and-obsidian ExileMCP icon appears in your system tray.",
    "   - Open HUD: opens frameless HUD (if pywebview is installed) or browser HUD.",
    "   - GeForce NOW Mode: restarts with a private token for Steam Overlay (Shift+Tab).",
    "   - Toggle Mini-HUD: click-through cursor-anchored HUD (requires pywebview).",
    "   - Copy MCP Config: copies ready-to-paste JSON for Claude Desktop / Cursor / Windsurf.",
    "   - Quit: stops the companion server cleanly.",
    "4. In Path of Exile 2 Options -> Graphics, set Display Mode to Windowed Fullscreen",
    "   for the always-on-top overlay window.",
    "",
    "Quick Start (macOS / Linux)",
    "---------------------------",
    "1. Extract the folder and make the script executable if needed:",
    "     chmod +x apps/launcher/exile-mcp-launcher.sh",
    "2. Run:",
    "     ./apps/launcher/exile-mcp-launcher.sh",
    "   Useful flags: --mode gfn, --port 4320, --mini-hud, --copy-mcp-config",
    "",
    "GeForce NOW Setup",
    "-----------------",
    "1. Start in GeForce NOW Mode (tray menu or --mode gfn).",
    "2. Expose port 4320 via an HTTPS tunnel (e.g. `cloudflared tunnel --url http://127.0.0.1:4320`).",
    "3. Open <tunnel-url>/?token=<your-private-token> inside Steam Overlay (Shift+Tab).",
    "   Keep your token private.",
    "4. Press Ctrl+C on an item in-game, Shift+Tab, and Ctrl+V in the HUD.",
    "",
    "Privacy & Source",
    "----------------",
    "- Local-first: player memory stays on disk in ~/.exile-mcp/memory.json.",
    "- Telemetry is strictly OPT-IN (OFF by default).",
    "- Docs & source: https://github.com/grayslawson/exile-mcp",
    "",
  ].join("\r\n");
}

function createSeaEntrySource() {
  return [
    "// Generated by scripts/build-desktop-bundle.mjs --sea",
    "// CommonJS bootstrap for Node.js 24+ Single Executable Application (SEA).",
    "// Loads the sibling ESM dist/mcp/cli.js next to the executable so bundled",
    "// data/ and apps/overlay/ relative paths keep working with zero dependencies.",
    "'use strict';",
    "const fs = require('node:fs');",
    "const path = require('node:path');",
    "const { pathToFileURL } = require('node:url');",
    "",
    "const exeDir = path.dirname(process.execPath);",
    "const candidates = [",
    "  path.join(exeDir, 'dist', 'mcp', 'cli.js'),",
    "  path.join(process.cwd(), 'dist', 'mcp', 'cli.js'),",
    "];",
    "const cliPath = candidates.find((p) => fs.existsSync(p));",
    "if (!cliPath) {",
    "  console.error(",
    "    '[exile-mcp] Could not find dist/mcp/cli.js next to ' + process.execPath +",
    "    '\\nKeep exile-mcp executable in the same folder as dist/, data/, node_modules/, and apps/overlay/.'",
    "  );",
    "  process.exit(1);",
    "}",
    "",
    "import(pathToFileURL(cliPath).href).catch((err) => {",
    "  console.error(err);",
    "  process.exit(1);",
    "});",
    "",
  ].join("\n");
}

function findLocalPostject() {
  const localBin = resolve(
    ROOT,
    "node_modules",
    ".bin",
    process.platform === "win32" ? "postject.cmd" : "postject",
  );
  if (existsSync(localBin)) return localBin;

  const probe = spawnSync(process.platform === "win32" ? "where" : "which", ["postject"], {
    stdio: "pipe",
    encoding: "utf8",
  });
  if (probe.status === 0 && probe.stdout) {
    const firstLine = probe.stdout.split(/\r?\n/).find((l) => l.trim());
    if (firstLine) return firstLine.trim();
  }
  return null;
}

/**
 * Returns true when the given Node.js version supports built-in `node --build-sea`
 * (Node.js 25.5+ and 26+).
 */
export function supportsBuiltInBuildSea(nodeVersion = process.versions.node) {
  const parts = String(nodeVersion).replace(/^v/i, "").split(".");
  const major = Number.parseInt(parts[0] ?? "", 10);
  const minor = Number.parseInt(parts[1] ?? "0", 10);
  if (!Number.isFinite(major)) return false;
  if (major >= 26) return true;
  if (major === 25 && Number.isFinite(minor) && minor >= 5) return true;
  return false;
}

/**
 * Builds the JSON config object for either `node --build-sea` (Node 25.5+ / 26+)
 * or `node --experimental-sea-config` (Node 24 fallback).
 */
export function buildSeaConfig({ entryPath, exePath, blobPath, nodeVersion = process.versions.node }) {
  if (supportsBuiltInBuildSea(nodeVersion)) {
    return {
      main: entryPath,
      mainFormat: "commonjs",
      output: exePath,
      disableExperimentalSEAWarning: true,
      useSnapshot: false,
      useCodeCache: false,
    };
  }
  return {
    main: entryPath,
    output: blobPath,
    disableExperimentalSEAWarning: true,
    useSnapshot: false,
    useCodeCache: false,
  };
}

function buildSeaArtifact(outDir, dryRun) {
  const major = Number.parseInt(process.versions.node.split(".")[0], 10);
  if (!Number.isFinite(major) || major < 24) {
    throw new Error(`--sea requires Node.js 24+ (found v${process.versions.node}).`);
  }

  const seaDir = resolve(outDir, "sea");
  const entryPath = resolve(seaDir, "sea-entry.cjs");
  const configPath = resolve(seaDir, "sea-config.json");
  const blobPath = resolve(seaDir, "sea-prep.blob");
  const exeName = process.platform === "win32" ? "exile-mcp.exe" : "exile-mcp";
  const exePath = resolve(outDir, exeName);
  const useBuiltInBuildSea = supportsBuiltInBuildSea(process.versions.node);
  const seaConfig = buildSeaConfig({ entryPath, exePath, blobPath, nodeVersion: process.versions.node });

  if (dryRun) {
    if (useBuiltInBuildSea) {
      console.log(`[dry-run] Would generate SEA config (${configPath}) and executable (${exePath}) via node --build-sea`);
    } else {
      console.log(`[dry-run] Would generate SEA config (${configPath}) and blob (${blobPath}) via node --experimental-sea-config`);
      console.log(`[dry-run] Target executable: ${exePath}`);
    }
    return { configPath, blobPath: useBuiltInBuildSea ? null : blobPath, exePath, injected: false, method: useBuiltInBuildSea ? "build-sea" : "postject" };
  }

  mkdirSync(seaDir, { recursive: true });
  writeFileSync(entryPath, createSeaEntrySource(), "utf8");
  writeFileSync(configPath, `${JSON.stringify(seaConfig, null, 2)}\n`, "utf8");

  if (useBuiltInBuildSea) {
    execFileSync(process.execPath, ["--build-sea", configPath], { stdio: "inherit" });
    console.log(`Built SEA executable via --build-sea: ${exePath} (${(statSync(exePath).size / (1024 * 1024)).toFixed(1)} MB)`);
    if (process.platform === "darwin") {
      console.log(`Note (macOS): sign the executable before distributing: codesign --sign - "${exePath}"`);
    }
    return { configPath, blobPath: null, exePath, injected: true, method: "build-sea" };
  }

  execFileSync(process.execPath, [`--experimental-sea-config=${configPath}`], { stdio: "inherit" });
  console.log(`Generated SEA blob: ${blobPath} (${(statSync(blobPath).size / 1024).toFixed(1)} KB)`);

  const postjectPath = findLocalPostject();
  const extraMacArgs = process.platform === "darwin" ? ["--macho-segment-name", "NODE_SEA"] : [];
  if (postjectPath) {
    copyFileSync(process.execPath, exePath);
    const injectArgs = [exePath, "NODE_SEA_BLOB", blobPath, "--sentinel-fuse", SEA_SENTINEL_FUSE, ...extraMacArgs];
    execFileSync(postjectPath, injectArgs, {
      stdio: "inherit",
      shell: process.platform === "win32" && postjectPath.toLowerCase().endsWith(".cmd"),
    });
    console.log(`Injected SEA executable: ${exePath} (${(statSync(exePath).size / (1024 * 1024)).toFixed(1)} MB)`);
    return { configPath, blobPath, exePath, injected: true, method: "postject" };
  }

  const macFlag = process.platform === "darwin" ? " --macho-segment-name NODE_SEA" : "";
  const copyCmd =
    process.platform === "win32"
      ? `Copy-Item "${process.execPath}" "${exePath}"`
      : `cp "${process.execPath}" "${exePath}"`;
  console.log(
    [
      "",
      "SEA blob is ready! `postject` was not found locally (zero new npm deps).",
      "To finish creating the standalone executable, run:",
      `  ${copyCmd}`,
      `  npx postject "${exePath}" NODE_SEA_BLOB "${blobPath}" --sentinel-fuse ${SEA_SENTINEL_FUSE}${macFlag}`,
      process.platform === "darwin" ? `  codesign --sign - "${exePath}"` : "",
      "Place the resulting executable beside the extracted dist/, data/, node_modules/, and apps/overlay/ folders.",
    ]
      .filter(Boolean)
      .join("\n"),
  );
  return { configPath, blobPath, exePath, injected: false, method: "postject" };
}

export function collectBundleEntries(rootDir = ROOT) {
  const pkgPath = resolve(rootDir, "package.json");
  if (!existsSync(pkgPath)) {
    throw new Error(`package.json not found at ${pkgPath}`);
  }
  const pkg = JSON.parse(readFileSync(pkgPath, "utf8"));

  const requiredDirs = [
    { abs: resolve(rootDir, "dist"), kind: "dist", check: resolve(rootDir, "dist", "mcp", "cli.js") },
    { abs: resolve(rootDir, "data"), kind: "data" },
    { abs: resolve(rootDir, "apps", "overlay"), kind: "overlay", check: resolve(rootDir, "apps", "overlay", "index.html") },
    { abs: resolve(rootDir, "apps", "launcher"), kind: "launcher", check: resolve(rootDir, "apps", "launcher", "ExileMCP.cmd") },
  ];

  for (const req of requiredDirs) {
    if (!existsSync(req.abs)) {
      throw new Error(`Required directory missing: ${req.abs}`);
    }
    if (req.check && !existsSync(req.check)) {
      throw new Error(`Required file missing: ${req.check}. Run "npm run build" first if dist/ is missing.`);
    }
  }

  const entries = [
    { name: `${BUNDLE_TOP_DIR}/package.json`, data: readFileSync(pkgPath), mtime: statSync(pkgPath).mtime },
    { name: `${BUNDLE_TOP_DIR}/README-PORTABLE.txt`, data: Buffer.from(buildPortableReadme(pkg), "utf8"), mtime: new Date() },
  ];

  const licensePath = resolve(rootDir, "LICENSE");
  if (existsSync(licensePath)) {
    entries.push({
      name: `${BUNDLE_TOP_DIR}/LICENSE`,
      data: readFileSync(licensePath),
      mtime: statSync(licensePath).mtime,
    });
  }

  for (const req of requiredDirs) {
    collectDir(rootDir, req.abs, req.kind, BUNDLE_TOP_DIR, entries);
  }

  entries.push(...collectRuntimeNodeModuleEntries(rootDir, pkg, BUNDLE_TOP_DIR));

  return { pkg, entries };
}

function main() {
  const opts = parseArgs(process.argv.slice(2));
  if (opts.help) {
    console.log(
      [
        "Usage: node scripts/build-desktop-bundle.mjs [options]",
        "",
        "Options:",
        "  --out <dir>         Output directory (default: dist-desktop)",
        "  --zip-name <name>   Portable zip filename (default: exile-mcp-win-portable.zip)",
        "  --sea               Build Node.js SEA executable (--build-sea on Node 25.5+/26+, postject fallback on Node 24)",
        "  --dry-run           Validate inputs and print bundle summary without writing files",
        "  -h, --help          Show this help message",
      ].join("\n"),
    );
    return;
  }

  const { pkg, entries } = collectBundleEntries(ROOT);
  const rawBytes = entries.reduce((sum, e) => sum + e.data.length, 0);
  const zipPath = resolve(opts.outDir, opts.zipName);

  if (opts.dryRun) {
    console.log(
      `[dry-run] Validated portable bundle v${pkg.version}: ${entries.length} files, ${(rawBytes / (1024 * 1024)).toFixed(2)} MB uncompressed -> ${zipPath}`,
    );
    if (opts.sea) {
      buildSeaArtifact(opts.outDir, true);
    }
    return;
  }

  const archive = createZipBuffer(entries);
  mkdirSync(dirname(zipPath), { recursive: true });
  writeFileSync(zipPath, archive);
  console.log(
    `Built ${zipPath} (${entries.length} files, ${(archive.length / (1024 * 1024)).toFixed(2)} MB compressed, ${(rawBytes / (1024 * 1024)).toFixed(2)} MB raw, v${pkg.version})`,
  );

  if (opts.sea) {
    buildSeaArtifact(opts.outDir, false);
  }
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
