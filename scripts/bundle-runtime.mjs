#!/usr/bin/env node
/**
 * Bundles compiled `dist/mcp/cli.js` and `dist/mcp/server.js` into standalone,
 * tree-shaken single-file ESM runtime bundles under `dist-bundle/`.
 *
 * Keeps all `node:*` built-in modules external, preserves relative `data/`,
 * `apps/overlay/`, `skills/`, and `package.json` lookup semantics via
 * `import.meta.url` path rewriting (depth 2 -> depth 1), and fails loudly if
 * any non-`node:` bare import or unrewritten depth-2 asset URL remains.
 *
 * Usage:
 *   node scripts/bundle-runtime.mjs
 *   node scripts/bundle-runtime.mjs --out dist-bundle --minify
 *   node scripts/bundle-runtime.mjs --no-server --sourcemap --metafile
 */
import { chmodSync, existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { builtinModules } from "node:module";
import { dirname, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { gzipSync } from "node:zlib";
import * as esbuild from "esbuild";

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(__dirname, "..");

const DEFAULT_OUT_DIR = resolve(ROOT, "dist-bundle");
const NODE_BUILTINS = new Set([
  ...builtinModules,
  ...builtinModules.map((m) => (m.startsWith("node:") ? m : `node:${m}`)),
]);
const CJS_REQUIRE_BANNER = [
  'import { createRequire as __exileCreateRequire } from "node:module";',
  "const require = __exileCreateRequire(import.meta.url);",
].join("\n");

function parseArgs(argv) {
  const opts = {
    outDir: DEFAULT_OUT_DIR,
    minify: false,
    server: true,
    sourcemap: false,
    metafile: false,
    help: false,
  };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--minify") {
      opts.minify = true;
    } else if (arg === "--no-server") {
      opts.server = false;
    } else if (arg === "--sourcemap") {
      opts.sourcemap = true;
    } else if (arg === "--metafile") {
      opts.metafile = true;
    } else if (arg === "-h" || arg === "--help") {
      opts.help = true;
    } else if (arg === "--out" && argv[i + 1]) {
      opts.outDir = resolve(argv[++i]);
    } else if (arg.startsWith("--out=")) {
      opts.outDir = resolve(arg.slice("--out=".length));
    } else {
      throw new Error(`Unknown option: ${arg}`);
    }
  }
  return opts;
}

/**
 * Rewrites depth-2 relative asset URLs from `dist/<subpkg>/*.js` so they
 * resolve identically from a depth-1 bundle under `dist-bundle/*.js`.
 */
export function rewriteRelativeAssetPaths(source, { sourceDepth = 2, targetDepth = 1 } = {}) {
  if (sourceDepth === targetDepth) return source;
  const fromPrefix = "../".repeat(sourceDepth);
  const toPrefix = "../".repeat(targetDepth);
  const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const fromRe = escapeRe(fromPrefix);

  let out = source;

  // 1. `new URL("../../<asset>", import.meta.url)` (quotes or template literal)
  out = out.replace(
    new RegExp(`(new\\s+URL\\s*\\(\\s*["'\`])${fromRe}(?!\\.\\.\\/)(?=[^"'\`]*["'\`]\\s*,\\s*import\\.meta\\.url)`, "g"),
    `$1${toPrefix}`,
  );

  // 2. `resolve(here, "../../data")` and `resolve(here, "../../../data")`
  //    (used by src/data/builds.ts and src/data/farmingStrategies.ts)
  out = out.replace(
    new RegExp(`(resolve\\s*\\(\\s*here\\s*,\\s*["'\`])${fromRe}(data\\b)`, "g"),
    `$1${toPrefix}$2`,
  );
  if (sourceDepth === 2 && targetDepth === 1) {
    out = out.replace(/(resolve\s*\(\s*here\s*,\s*["'`])\.\.\/\.\.\/\.\.\/(data\b)/g, "$1../../$2");
  }

  // 3. `resolve(dirname(fileURLToPath(import.meta.url)), "..", "..")`
  //    (fallback package root in src/mcp/doctor.ts)
  const fromJoinArgs = Array.from({ length: sourceDepth }, () => '"\\.\\."').join("\\s*,\\s*");
  const toJoinArgs = Array.from({ length: targetDepth }, () => '".."').join(", ");
  out = out.replace(
    new RegExp(`(resolve\\s*\\(\\s*dirname\\s*\\(\\s*fileURLToPath\\s*\\(\\s*import\\.meta\\.url\\s*\\)\\s*\\)\\s*,\\s*)${fromJoinArgs}(\\s*\\))`, "g"),
    `$1${toJoinArgs}$2`,
  );

  return out;
}

/**
 * Finds any unrewritten depth-2 asset URLs pointing to repo asset folders.
 */
export function findUnrewrittenDepth2AssetRefs(source) {
  const matches = [];
  const urlRe = /new\s+URL\s*\(\s*["'`]\.\.\/\.\.\/(data|apps|skills|assets)(?:\/[^"'`]*)?["'`]\s*,\s*import\.meta\.url/g;
  for (const m of source.matchAll(urlRe)) {
    matches.push(m[0]);
  }
  return matches;
}

/**
 * Inspects an esbuild metafile output's `imports` list and returns any external
 * bare specifiers that are NOT Node.js built-ins.
 */
export function findExternalNonNodeImports(metafile, outputRelKey) {
  const output = metafile?.outputs?.[outputRelKey];
  if (!output) {
    throw new Error(`Missing output entry "${outputRelKey}" in esbuild metafile.`);
  }
  const external = [];
  for (const imp of output.imports ?? []) {
    if (!imp.external) continue;
    const spec = imp.path;
    if (spec.startsWith("node:") || NODE_BUILTINS.has(spec)) continue;
    external.push(spec);
  }
  return [...new Set(external)].sort();
}

function createAssetRewritePlugin(distDir, targetDepth = 1) {
  const normalizedDist = resolve(distDir).replace(/\\/g, "/");
  return {
    name: "exile-mcp-asset-path-rewrite",
    setup(build) {
      build.onLoad({ filter: /\.js$/ }, (args) => {
        const normPath = args.path.replace(/\\/g, "/");
        if (!normPath.startsWith(`${normalizedDist}/`)) {
          return null;
        }
        const relToDist = relative(distDir, args.path).replace(/\\/g, "/");
        const parts = relToDist.split("/");
        // `dist/<subpkg>/<file>.js` is depth 2 below repo root; `dist/<file>.js` is depth 1.
        const sourceDepth = parts.length;
        const original = readFileSync(args.path, "utf8");
        const rewritten = rewriteRelativeAssetPaths(original, { sourceDepth, targetDepth });
        if (rewritten === original) {
          return null;
        }
        return {
          contents: rewritten,
          loader: "js",
          resolveDir: dirname(args.path),
        };
      });
    },
  };
}

function collectDirJsSize(absDir) {
  let bytes = 0;
  let files = 0;
  if (!existsSync(absDir)) return { bytes: 0, files: 0 };
  const walk = (dir) => {
    for (const item of readdirSync(dir, { withFileTypes: true })) {
      const full = resolve(dir, item.name);
      if (item.isDirectory()) {
        walk(full);
      } else if (item.isFile()) {
        if (item.name.endsWith(".d.ts") || item.name.endsWith(".map") || item.name.endsWith(".tsbuildinfo")) continue;
        bytes += statSync(full).size;
        files += 1;
      }
    }
  };
  walk(absDir);
  return { bytes, files };
}

function collectProdNodeModulesSize(rootDir) {
  const pkgPath = resolve(rootDir, "package.json");
  if (!existsSync(pkgPath)) return { bytes: 0, files: 0, packages: [] };
  const pkg = JSON.parse(readFileSync(pkgPath, "utf8"));
  const queue = Object.keys(pkg.dependencies ?? {});
  const seen = new Set();
  let bytes = 0;
  let files = 0;

  const walk = (dir) => {
    for (const item of readdirSync(dir, { withFileTypes: true })) {
      const full = resolve(dir, item.name);
      if (item.isDirectory()) {
        if (item.name === ".bin" || item.name === "node_modules" || item.name === ".git") continue;
        walk(full);
      } else if (item.isFile()) {
        bytes += statSync(full).size;
        files += 1;
      }
    }
  };

  while (queue.length > 0) {
    const dep = queue.shift();
    if (seen.has(dep)) continue;
    const depDir = resolve(rootDir, "node_modules", dep);
    const depPkgPath = resolve(depDir, "package.json");
    if (!existsSync(depPkgPath)) continue;
    seen.add(dep);
    walk(depDir);
    const depPkg = JSON.parse(readFileSync(depPkgPath, "utf8"));
    for (const child of Object.keys(depPkg.dependencies ?? {})) {
      if (!seen.has(child)) queue.push(child);
    }
  }
  return { bytes, files, packages: [...seen].sort() };
}

function formatBytes(bytes) {
  if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(2)} MiB`;
  if (bytes >= 1024) return `${(bytes / 1024).toFixed(1)} KiB`;
  return `${bytes} B`;
}

function needsCreateRequireBanner(code) {
  return /\b__require\s*\(/.test(code) || /Dynamic require of /.test(code);
}

async function bundleEntry({ entryPoint, outfile, distDir, minify, sourcemap, rootDir }) {
  const baseOptions = {
    entryPoints: [entryPoint],
    bundle: true,
    format: "esm",
    platform: "node",
    target: "node24",
    splitting: false,
    minify,
    sourcemap,
    metafile: true,
    legalComments: "none",
    external: ["node:*", ...NODE_BUILTINS],
    plugins: [createAssetRewritePlugin(distDir, 1)],
    outfile,
    logLevel: "warning",
    absWorkingDir: rootDir,
  };

  let result = await esbuild.build(baseOptions);
  let code = readFileSync(outfile, "utf8");
  let usedBanner = false;

  if (needsCreateRequireBanner(code)) {
    usedBanner = true;
    result = await esbuild.build({
      ...baseOptions,
      banner: { js: CJS_REQUIRE_BANNER },
    });
    code = readFileSync(outfile, "utf8");
  }

  const outRelKey = relative(rootDir, outfile).replace(/\\/g, "/");
  const badImports = findExternalNonNodeImports(result.metafile, outRelKey);
  if (badImports.length > 0) {
    throw new Error(
      `Bundle ${outRelKey} contains unexpected external non-node imports: ${badImports.join(", ")}`,
    );
  }

  const badRefs = findUnrewrittenDepth2AssetRefs(code);
  if (badRefs.length > 0) {
    throw new Error(
      `Bundle ${outRelKey} contains unrewritten depth-2 asset URLs: ${badRefs.join(", ")}`,
    );
  }

  if (entryPoint.endsWith("cli.js") && process.platform !== "win32") {
    chmodSync(outfile, 0o755);
  }

  const rawBytes = Buffer.byteLength(code, "utf8");
  const gzipBytes = gzipSync(code, { level: 9 }).length;
  return {
    outfile,
    outRelKey,
    rawBytes,
    gzipBytes,
    usedBanner,
    metafile: result.metafile,
  };
}

/**
 * Bundles `dist/mcp/cli.js` (and optionally `dist/mcp/server.js`) into `outDir`.
 */
export async function bundleRuntime({
  rootDir = ROOT,
  outDir = DEFAULT_OUT_DIR,
  minify = false,
  server = true,
  sourcemap = false,
  writeMetafile = false,
} = {}) {
  const distDir = resolve(rootDir, "dist");
  const cliEntry = resolve(distDir, "mcp", "cli.js");
  const serverEntry = resolve(distDir, "mcp", "server.js");

  if (!existsSync(cliEntry)) {
    throw new Error(`Built CLI not found at ${cliEntry}. Run "npm run build" first.`);
  }
  if (server && !existsSync(serverEntry)) {
    throw new Error(`Built server not found at ${serverEntry}. Run "npm run build" first.`);
  }

  mkdirSync(outDir, { recursive: true });

  const targets = [{ name: "cli", entryPoint: cliEntry, outfile: resolve(outDir, "cli.js") }];
  if (server) {
    targets.push({ name: "server", entryPoint: serverEntry, outfile: resolve(outDir, "server.js") });
  }

  const outputs = [];
  for (const target of targets) {
    const info = await bundleEntry({
      entryPoint: target.entryPoint,
      outfile: target.outfile,
      distDir,
      minify,
      sourcemap,
      rootDir,
    });
    outputs.push({ name: target.name, ...info });
    if (writeMetafile) {
      const metaPath = resolve(outDir, `${target.name}.meta.json`);
      writeFileSync(metaPath, `${JSON.stringify(info.metafile, null, 2)}\n`, "utf8");
    }
  }

  const distStats = collectDirJsSize(distDir);
  const prodDepsStats = collectProdNodeModulesSize(rootDir);
  const unbundledTotalBytes = distStats.bytes + prodDepsStats.bytes;

  return {
    rootDir,
    outDir,
    minify,
    outputs,
    unbundled: {
      dist: distStats,
      prodNodeModules: prodDepsStats,
      totalBytes: unbundledTotalBytes,
    },
  };
}

function main() {
  const opts = parseArgs(process.argv.slice(2));
  if (opts.help) {
    console.log(
      [
        "Usage: node scripts/bundle-runtime.mjs [options]",
        "",
        "Options:",
        "  --out <dir>     Output directory (default: dist-bundle)",
        "  --minify        Minify bundled JavaScript output",
        "  --no-server     Skip bundling dist/mcp/server.js",
        "  --sourcemap     Emit external .map files",
        "  --metafile      Write <name>.meta.json esbuild metafiles",
        "  -h, --help      Show this help message",
      ].join("\n"),
    );
    return;
  }

  const t0 = performance.now();
  bundleRuntime({
    rootDir: ROOT,
    outDir: opts.outDir,
    minify: opts.minify,
    server: opts.server,
    sourcemap: opts.sourcemap,
    writeMetafile: opts.metafile,
  })
    .then((report) => {
      const elapsedMs = performance.now() - t0;
      const { dist, prodNodeModules, totalBytes } = report.unbundled;
      console.log(`Bundled runtime in ${elapsedMs.toFixed(0)} ms (minify=${report.minify}):`);
      for (const out of report.outputs) {
        const bannerNote = out.usedBanner ? ", banner=createRequire" : "";
        console.log(
          `  ${out.outRelKey}: ${formatBytes(out.rawBytes)} raw (${formatBytes(out.gzipBytes)} gzip)${bannerNote}`,
        );
      }
      const cliOut = report.outputs.find((o) => o.name === "cli");
      const savingsPct =
        cliOut && totalBytes > 0 ? (((totalBytes - cliOut.rawBytes) / totalBytes) * 100).toFixed(1) : "0.0";
      console.log(
        `  Unbundled baseline: ${formatBytes(dist.bytes)} dist/ (${dist.files} files) + ${formatBytes(prodNodeModules.bytes)} prod node_modules/ (${prodNodeModules.packages.length} pkgs, ${prodNodeModules.files} files) = ${formatBytes(totalBytes)}`,
      );
      if (cliOut) {
        console.log(
          `  Single-file CLI vs unbundled runtime: ${formatBytes(cliOut.rawBytes)} vs ${formatBytes(totalBytes)} (${savingsPct}% smaller, 0 node_modules required)`,
        );
      }
    })
    .catch((err) => {
      console.error(err instanceof Error ? err.message : String(err));
      process.exit(1);
    });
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
