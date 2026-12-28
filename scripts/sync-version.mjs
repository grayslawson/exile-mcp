#!/usr/bin/env node
/**
 * Single-source version synchronization & drift check for exile-mcp.
 *
 * Usage:
 *   node scripts/sync-version.mjs --check          # Fails non-zero if any manifest drifts from package.json
 *   node scripts/sync-version.mjs                  # Syncs all manifests to package.json version
 *   node scripts/sync-version.mjs --set 0.1.0-alpha.8  # Updates package.json + all manifests atomically
 */
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(__dirname, "..");

const args = process.argv.slice(2);
const checkOnly = args.includes("--check");
const setIdx = args.indexOf("--set");
const setVersion = setIdx >= 0 ? args[setIdx + 1]?.replace(/^v/i, "").trim() : undefined;

if (setIdx >= 0 && (!setVersion || !/^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/.test(setVersion))) {
  console.error(`Invalid semver for --set: "${setVersion ?? ""}" (expected e.g. 0.1.0-alpha.8)`);
  process.exit(1);
}

const pkgPath = resolve(ROOT, "package.json");
const pkgJson = JSON.parse(readFileSync(pkgPath, "utf8"));
const targetVersion = setVersion ?? pkgJson.version;

if (!targetVersion || typeof targetVersion !== "string") {
  console.error("Could not determine target version from package.json");
  process.exit(1);
}

const drifted = [];
const updated = [];

function checkOrWrite(relPath, transform) {
  const fullPath = resolve(ROOT, relPath);
  const raw = readFileSync(fullPath, "utf8");
  const before = raw.replace(/\r\n/g, "\n");
  const after = transform(before);
  if (before !== after) {
    if (checkOnly) {
      drifted.push(relPath);
    } else {
      writeFileSync(fullPath, after, "utf8");
      updated.push(relPath);
    }
  }
}

// 1. package.json
checkOrWrite("package.json", (src) => {
  const doc = JSON.parse(src);
  doc.version = targetVersion;
  return `${JSON.stringify(doc, null, 2)}\n`;
});

// 2. .release-please-manifest.json
checkOrWrite(".release-please-manifest.json", (src) => {
  const doc = JSON.parse(src);
  doc["."] = targetVersion;
  return `${JSON.stringify(doc, null, 2)}\n`;
});

// 3. src/version.ts
checkOrWrite("src/version.ts", (src) =>
  src.replace(
    /export const EXILE_MCP_VERSION = "[^"]+";/,
    `export const EXILE_MCP_VERSION = "${targetVersion}";`,
  ),
);

// 4. src/mcp/upgrade.ts — the updater UA template is derived from EXILE_MCP_VERSION; guard the link
checkOrWrite("src/mcp/upgrade.ts", (src) => {
  if (!src.includes("`exile-mcp-updater/${EXILE_MCP_VERSION}`")) {
    throw new Error("src/mcp/upgrade.ts must derive EXILE_MCP_UPDATER_UA from EXILE_MCP_VERSION");
  }
  return src;
});

// 5. server.json
checkOrWrite("server.json", (src) => {
  const doc = JSON.parse(src);
  doc.version = targetVersion;
  if (Array.isArray(doc.packages)) {
    for (const p of doc.packages) {
      if (p && typeof p === "object" && "version" in p) {
        p.version = targetVersion;
      }
    }
  }
  return `${JSON.stringify(doc, null, 2)}\n`;
});

// 6. .claude-plugin/plugin.json
checkOrWrite(".claude-plugin/plugin.json", (src) => {
  const doc = JSON.parse(src);
  doc.version = targetVersion;
  return `${JSON.stringify(doc, null, 2)}\n`;
});

// 7. openclaw.plugin.json
checkOrWrite("openclaw.plugin.json", (src) => {
  const doc = JSON.parse(src);
  doc.version = targetVersion;
  return `${JSON.stringify(doc, null, 2)}\n`;
});

// 8. charts/exile-mcp/Chart.yaml
checkOrWrite("charts/exile-mcp/Chart.yaml", (src) =>
  src
    .replace(/^version:\s*[^\s#]+/m, `version: ${targetVersion}`)
    .replace(/^appVersion:\s*"[^"]+"/m, `appVersion: "${targetVersion}"`),
);

// 9. deploy/flux/helmrelease.yaml
checkOrWrite("deploy/flux/helmrelease.yaml", (src) =>
  src.replace(/^(\s*tag:\s*)"[^"]+"/m, `$1"${targetVersion}"`),
);

// 10. flake.nix
checkOrWrite("flake.nix", (src) =>
  src.replace(/^(\s*version\s*=\s*)"[^"]+"/m, `$1"${targetVersion}"`),
);

// 11. manifest.json
checkOrWrite("manifest.json", (src) => {
  const doc = JSON.parse(src);
  doc.version = targetVersion;
  return `${JSON.stringify(doc, null, 2)}\n`;
});

// 12. llms.txt
checkOrWrite("llms.txt", (src) =>
  src.replace(/(MCP server \(`v)[^`]+(`\))/, `$1${targetVersion}$2`),
);

// 13. apps/desktop/src-tauri/tauri.conf.json
checkOrWrite("apps/desktop/src-tauri/tauri.conf.json", (src) => {
  const doc = JSON.parse(src);
  doc.version = targetVersion;
  return `${JSON.stringify(doc, null, 2)}\n`;
});

// 14. apps/desktop/src-tauri/Cargo.toml
checkOrWrite("apps/desktop/src-tauri/Cargo.toml", (src) =>
  src.replace(
    /(\[package\][\s\S]*?^version\s*=\s*)"[^"]+"/m,
    `$1"${targetVersion}"`,
  ),
);

if (checkOnly) {
  if (drifted.length > 0) {
    console.error(`Version drift detected (expected ${targetVersion}):`);
    for (const f of drifted) console.error(`  - ${f}`);
    console.error(`Run "npm run version:sync" to synchronize all files.`);
    process.exit(1);
  }
  console.log(`Version sync OK: all 14 manifests match v${targetVersion}`);
} else {
  console.log(
    updated.length > 0
      ? `Synced version v${targetVersion} across ${updated.length} file(s): ${updated.join(", ")}`
      : `All 14 manifests already at v${targetVersion}`,
  );
}
