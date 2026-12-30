#!/usr/bin/env node
/**
 * Automated PoE2 patch sync orchestrator.
 *
 * Snapshots local datasets, checks upstream GitHub release tags for PoB2 and NeverSink,
 * optionally runs extractors and live catalog refresh, updates `data/patch-manifest.json`,
 * and emits a Markdown Patch Diff Brief.
 *
 * Usage:
 *   node scripts/sync-patch.mjs [--patch <label>] [--dry-run] [--skip-extract]
 *     [--skip-catalog] [--brief-out <path>] [--pob-dir <path>] [--before-dir <path>]
 */
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { gunzipSync } from "node:zlib";

const DEFAULT_MANIFEST_PATH = "data/patch-manifest.json";
const DEFAULT_DATA_DIR = "data";
const DEFAULT_MAX_LIST_ITEMS = 50;
const RELEASE_TIMEOUT_MS = 10_000;

const DEFAULT_MANIFEST = {
  gamePatches: ["1.0.0", "1.0.0B", "1.0.0C", "1.0.1"],
  defaultPatch: "1.0.1",
  pobDataVersion: "0.28.1",
  neverSinkFilterReference: "1.0.3a",
  updatedAt: "2026-12-27",
  sources: {
    pob2Repo: "PathOfBuildingCommunity/PathOfBuilding-PoE2",
    neverSinkRepo: "NeverSinkDev/NeverSink-Filter-for-PoE2",
    poe2ScoutLeague: "Conquerors of Wraeclast",
  },
};

function takeFlagValue(argv, index, flag) {
  const token = argv[index];
  const eq = token.indexOf("=");
  if (eq >= 0) {
    const val = token.slice(eq + 1).trim();
    if (!val) throw new Error(`Missing value for ${flag}`);
    return { value: val, nextIndex: index };
  }
  const next = argv[index + 1];
  if (!next || next.startsWith("-")) {
    throw new Error(`Missing value for ${flag}`);
  }
  return { value: next.trim(), nextIndex: index + 1 };
}

/** Parses CLI flags for `scripts/sync-patch.mjs`. */
export function parseSyncArgs(argv = []) {
  const opts = {
    patch: null,
    dryRun: false,
    skipExtract: false,
    skipCatalog: false,
    skipTradeStats: false,
    briefOut: null,
    pobDir: null,
    beforeDir: null,
    dataDir: DEFAULT_DATA_DIR,
    manifestPath: DEFAULT_MANIFEST_PATH,
    date: null,
    help: false,
  };

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--dry-run") {
      opts.dryRun = true;
    } else if (arg === "--skip-extract") {
      opts.skipExtract = true;
    } else if (arg === "--skip-catalog") {
      opts.skipCatalog = true;
    } else if (arg === "--skip-trade-stats") {
      opts.skipTradeStats = true;
    } else if (arg === "--help" || arg === "-h") {
      opts.help = true;
    } else if (arg === "--patch" || arg.startsWith("--patch=")) {
      const { value, nextIndex } = takeFlagValue(argv, i, "--patch");
      opts.patch = value;
      i = nextIndex;
    } else if (arg === "--brief-out" || arg.startsWith("--brief-out=")) {
      const { value, nextIndex } = takeFlagValue(argv, i, "--brief-out");
      opts.briefOut = value;
      i = nextIndex;
    } else if (arg === "--pob-dir" || arg.startsWith("--pob-dir=")) {
      const { value, nextIndex } = takeFlagValue(argv, i, "--pob-dir");
      opts.pobDir = value;
      i = nextIndex;
    } else if (arg === "--before-dir" || arg.startsWith("--before-dir=")) {
      const { value, nextIndex } = takeFlagValue(argv, i, "--before-dir");
      opts.beforeDir = value;
      i = nextIndex;
    } else if (arg === "--data-dir" || arg.startsWith("--data-dir=")) {
      const { value, nextIndex } = takeFlagValue(argv, i, "--data-dir");
      opts.dataDir = value;
      i = nextIndex;
    } else if (arg === "--manifest" || arg.startsWith("--manifest=")) {
      const { value, nextIndex } = takeFlagValue(argv, i, "--manifest");
      opts.manifestPath = value;
      i = nextIndex;
    } else if (arg === "--date" || arg.startsWith("--date=")) {
      const { value, nextIndex } = takeFlagValue(argv, i, "--date");
      opts.date = value;
      i = nextIndex;
    } else {
      throw new Error(`Unknown argument: ${arg}`);
    }
  }

  return opts;
}

function normalizeStringList(items) {
  if (!Array.isArray(items)) return [];
  const unique = new Set();
  for (const item of items) {
    if (typeof item === "string" && item.trim()) unique.add(item.trim());
  }
  return [...unique].sort((a, b) => a.localeCompare(b));
}

function flattenLiveCatalog(liveCatalog) {
  if (!liveCatalog || typeof liveCatalog !== "object" || Array.isArray(liveCatalog)) return [];
  const entries = new Set();
  for (const [category, items] of Object.entries(liveCatalog)) {
    if (!Array.isArray(items)) continue;
    for (const item of items) {
      if (typeof item === "string" && item.trim()) {
        entries.add(`${category}: ${item.trim()}`);
      }
    }
  }
  return [...entries].sort((a, b) => a.localeCompare(b));
}

function diffStringSets(beforeItems, afterItems) {
  const before = normalizeStringList(beforeItems);
  const after = normalizeStringList(afterItems);
  const beforeSet = new Set(before);
  const afterSet = new Set(after);
  return {
    added: after.filter((x) => !beforeSet.has(x)),
    removed: before.filter((x) => !afterSet.has(x)),
    beforeCount: before.length,
    afterCount: after.length,
  };
}

function multisetDiff(beforeLines, afterLines) {
  const counts = new Map();
  for (const line of beforeLines) {
    const key = String(line).trim();
    if (!key) continue;
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  const addedMods = [];
  for (const line of afterLines) {
    const key = String(line).trim();
    if (!key) continue;
    const prev = counts.get(key) ?? 0;
    if (prev > 0) {
      counts.set(key, prev - 1);
    } else {
      addedMods.push(key);
    }
  }
  const removedMods = [];
  for (const [key, remaining] of counts.entries()) {
    for (let i = 0; i < remaining; i += 1) removedMods.push(key);
  }
  return { addedMods, removedMods };
}

function normalizeUniquesMap(rawUniques) {
  if (!rawUniques || typeof rawUniques !== "object" || Array.isArray(rawUniques)) return {};
  const out = {};
  for (const [name, mods] of Object.entries(rawUniques)) {
    if (!name.trim()) continue;
    out[name.trim()] = Array.isArray(mods) ? mods.map((m) => String(m).trim()).filter(Boolean) : [];
  }
  return out;
}

/** Computes added, removed, and modified entries between two data snapshots. */
export function diffPatchSnapshots(before = {}, after = {}) {
  const beforeUniques = normalizeUniquesMap(before.uniques);
  const afterUniques = normalizeUniquesMap(after.uniques);
  const beforeUniqueNames = Object.keys(beforeUniques).sort((a, b) => a.localeCompare(b));
  const afterUniqueNames = Object.keys(afterUniques).sort((a, b) => a.localeCompare(b));
  const beforeUniqueSet = new Set(beforeUniqueNames);
  const afterUniqueSet = new Set(afterUniqueNames);

  const uniqueAdded = afterUniqueNames.filter((n) => !beforeUniqueSet.has(n));
  const uniqueRemoved = beforeUniqueNames.filter((n) => !afterUniqueSet.has(n));
  const uniqueModified = [];
  for (const name of afterUniqueNames) {
    if (!beforeUniqueSet.has(name)) continue;
    const { addedMods, removedMods } = multisetDiff(beforeUniques[name], afterUniques[name]);
    if (addedMods.length > 0 || removedMods.length > 0) {
      uniqueModified.push({ name, addedMods, removedMods });
    }
  }

  const uniques = {
    added: uniqueAdded,
    removed: uniqueRemoved,
    modified: uniqueModified,
    beforeCount: beforeUniqueNames.length,
    afterCount: afterUniqueNames.length,
  };
  const gems = diffStringSets(before.gems, after.gems);
  const bases = diffStringSets(before.bases, after.bases);
  const runes = diffStringSets(before.runes, after.runes);
  const liveCatalog = diffStringSets(
    flattenLiveCatalog(before.liveCatalog),
    flattenLiveCatalog(after.liveCatalog),
  );

  const totals = {
    added:
      uniques.added.length +
      gems.added.length +
      bases.added.length +
      runes.added.length +
      liveCatalog.added.length,
    removed:
      uniques.removed.length +
      gems.removed.length +
      bases.removed.length +
      runes.removed.length +
      liveCatalog.removed.length,
    modified: uniques.modified.length,
  };

  return {
    uniques,
    gems,
    bases,
    runes,
    liveCatalog,
    totals,
    hasChanges: totals.added > 0 || totals.removed > 0 || totals.modified > 0,
  };
}

/** Returns a new patch manifest object with validated updates applied (without mutating input). */
export function updatePatchManifest(manifest = {}, updates = {}) {
  const basePatches = Array.isArray(manifest.gamePatches)
    ? manifest.gamePatches.map((p) => String(p).trim()).filter(Boolean)
    : [];
  const gamePatches = basePatches.length > 0 ? [...new Set(basePatches)] : [...DEFAULT_MANIFEST.gamePatches];
  let defaultPatch =
    typeof manifest.defaultPatch === "string" && manifest.defaultPatch.trim()
      ? manifest.defaultPatch.trim()
      : DEFAULT_MANIFEST.defaultPatch;
  let pobDataVersion =
    typeof manifest.pobDataVersion === "string" && manifest.pobDataVersion.trim()
      ? manifest.pobDataVersion.trim()
      : DEFAULT_MANIFEST.pobDataVersion;
  let neverSinkFilterReference =
    typeof manifest.neverSinkFilterReference === "string" && manifest.neverSinkFilterReference.trim()
      ? manifest.neverSinkFilterReference.trim()
      : DEFAULT_MANIFEST.neverSinkFilterReference;
  let updatedAt =
    typeof manifest.updatedAt === "string" && manifest.updatedAt.trim()
      ? manifest.updatedAt.trim()
      : DEFAULT_MANIFEST.updatedAt;
  const sources = {
    ...DEFAULT_MANIFEST.sources,
    ...(manifest.sources && typeof manifest.sources === "object" && !Array.isArray(manifest.sources)
      ? manifest.sources
      : {}),
  };

  const nextPatch = typeof updates.patch === "string" && updates.patch.trim() ? updates.patch.trim() : null;
  if (nextPatch) {
    if (!gamePatches.includes(nextPatch)) gamePatches.push(nextPatch);
    defaultPatch = nextPatch;
  }

  if (typeof updates.pobDataVersion === "string" && updates.pobDataVersion.trim()) {
    pobDataVersion = updates.pobDataVersion.trim().replace(/^PoB2\s+/i, "");
  }
  if (typeof updates.neverSinkFilterReference === "string" && updates.neverSinkFilterReference.trim()) {
    neverSinkFilterReference = updates.neverSinkFilterReference.trim();
  }
  if (typeof updates.updatedAt === "string" && updates.updatedAt.trim()) {
    updatedAt = updates.updatedAt.trim();
  }
  if (updates.sources && typeof updates.sources === "object" && !Array.isArray(updates.sources)) {
    for (const [key, value] of Object.entries(updates.sources)) {
      if (typeof value === "string" && value.trim()) sources[key] = value.trim();
    }
  }
  if (typeof updates.poe2ScoutLeague === "string" && updates.poe2ScoutLeague.trim()) {
    sources.poe2ScoutLeague = updates.poe2ScoutLeague.trim();
  }

  return {
    gamePatches,
    defaultPatch,
    pobDataVersion,
    neverSinkFilterReference,
    updatedAt,
    sources,
  };
}

function formatCappedList(items, prefix, maxItems) {
  const shown = items.slice(0, maxItems).map((item) => `- ${prefix}${item}`);
  if (items.length > maxItems) {
    shown.push(`- ... and ${items.length - maxItems} more`);
  }
  return shown;
}

function pushSimpleSection(lines, title, section, maxItems) {
  if (section.added.length === 0 && section.removed.length === 0) return;
  lines.push(`## ${title}`, "");
  if (section.added.length > 0) {
    lines.push(`**Added (${section.added.length})**`);
    lines.push(...formatCappedList(section.added, "+ ", maxItems), "");
  }
  if (section.removed.length > 0) {
    lines.push(`**Removed (${section.removed.length})**`);
    lines.push(...formatCappedList(section.removed, "- ", maxItems), "");
  }
}

/** Formats a `diffPatchSnapshots` result and metadata into a readable Markdown brief. */
export function formatPatchDiffBrief(diff, meta = {}) {
  const maxItems = Number.isFinite(meta.maxListItems) && meta.maxListItems > 0 ? meta.maxListItems : DEFAULT_MAX_LIST_ITEMS;
  const headingPatch = meta.patch || meta.defaultPatch || null;
  const lines = [headingPatch ? `# PoE2 Patch Diff Brief — ${headingPatch}` : "# PoE2 Patch Diff Brief", ""];

  if (meta.date) lines.push(`- **Date**: ${meta.date}`);
  if (meta.previousPatch && meta.patch && meta.previousPatch !== meta.patch) {
    lines.push(`- **Game Patch**: ${meta.previousPatch} -> ${meta.patch}`);
  } else if (headingPatch) {
    lines.push(`- **Game Patch**: ${headingPatch}`);
  }
  if (meta.previousPobVersion && meta.pobDataVersion && meta.previousPobVersion !== meta.pobDataVersion) {
    lines.push(`- **PoB2 Data**: ${meta.previousPobVersion} -> ${meta.pobDataVersion}`);
  } else if (meta.pobDataVersion) {
    lines.push(`- **PoB2 Data**: ${meta.pobDataVersion}`);
  }
  if (
    meta.previousNeverSinkRef &&
    meta.neverSinkFilterReference &&
    meta.previousNeverSinkRef !== meta.neverSinkFilterReference
  ) {
    lines.push(`- **NeverSink Reference**: ${meta.previousNeverSinkRef} -> ${meta.neverSinkFilterReference}`);
  } else if (meta.neverSinkFilterReference) {
    lines.push(`- **NeverSink Reference**: ${meta.neverSinkFilterReference}`);
  }
  if (meta.league) lines.push(`- **League**: ${meta.league}`);
  if (meta.dryRun) lines.push("- **Mode**: dry-run (no files modified)");
  if (Array.isArray(meta.upstream) && meta.upstream.length > 0) {
    for (const check of meta.upstream) {
      if (check.ok) {
        lines.push(`- **Upstream \`${check.repo}\`**: latest release \`${check.tag}\``);
      } else {
        lines.push(`- **Upstream \`${check.repo}\`**: check unavailable (${check.error})`);
      }
    }
  }
  lines.push("");

  lines.push(
    "| Dataset | Before | After | Added | Removed | Modified |",
    "| --- | ---: | ---: | ---: | ---: | ---: |",
    `| Uniques | ${diff.uniques.beforeCount} | ${diff.uniques.afterCount} | ${diff.uniques.added.length} | ${diff.uniques.removed.length} | ${diff.uniques.modified.length} |`,
    `| Gems | ${diff.gems.beforeCount} | ${diff.gems.afterCount} | ${diff.gems.added.length} | ${diff.gems.removed.length} | 0 |`,
    `| Bases | ${diff.bases.beforeCount} | ${diff.bases.afterCount} | ${diff.bases.added.length} | ${diff.bases.removed.length} | 0 |`,
    `| Runes | ${diff.runes.beforeCount} | ${diff.runes.afterCount} | ${diff.runes.added.length} | ${diff.runes.removed.length} | 0 |`,
    `| Live Catalog | ${diff.liveCatalog.beforeCount} | ${diff.liveCatalog.afterCount} | ${diff.liveCatalog.added.length} | ${diff.liveCatalog.removed.length} | 0 |`,
    "",
  );

  if (!diff.hasChanges) {
    lines.push("No entity or catalog differences detected.");
  } else {
    if (diff.uniques.added.length > 0 || diff.uniques.removed.length > 0 || diff.uniques.modified.length > 0) {
      lines.push("## Uniques", "");
      if (diff.uniques.added.length > 0) {
        lines.push(`**Added (${diff.uniques.added.length})**`);
        lines.push(...formatCappedList(diff.uniques.added, "+ ", maxItems), "");
      }
      if (diff.uniques.removed.length > 0) {
        lines.push(`**Removed (${diff.uniques.removed.length})**`);
        lines.push(...formatCappedList(diff.uniques.removed, "- ", maxItems), "");
      }
      if (diff.uniques.modified.length > 0) {
        lines.push(`**Modified (${diff.uniques.modified.length})**`);
        const shownMods = diff.uniques.modified.slice(0, maxItems);
        for (const entry of shownMods) {
          lines.push(`- **${entry.name}**`);
          for (const mod of entry.removedMods) lines.push(`  - \`- ${mod}\``);
          for (const mod of entry.addedMods) lines.push(`  - \`+ ${mod}\``);
        }
        if (diff.uniques.modified.length > maxItems) {
          lines.push(`- ... and ${diff.uniques.modified.length - maxItems} more`);
        }
        lines.push("");
      }
    }

    pushSimpleSection(lines, "Gems", diff.gems, maxItems);
    pushSimpleSection(lines, "Bases", diff.bases, maxItems);
    pushSimpleSection(lines, "Runes", diff.runes, maxItems);
    pushSimpleSection(lines, "Live Catalog", diff.liveCatalog, maxItems);
  }

  if (Array.isArray(meta.steps) && meta.steps.length > 0) {
    lines.push("", "## Pipeline Steps", "");
    for (const step of meta.steps) {
      const detail = step.detail ? ` — ${step.detail}` : "";
      lines.push(`- \`${step.status}\` **${step.name}**${detail}`);
    }
  }

  return `${lines.join("\n").trimEnd()}\n`;
}

function readJsonFile(filePath) {
  if (!existsSync(filePath)) return null;
  return JSON.parse(readFileSync(filePath, "utf8"));
}

function readEntitiesGz(filePath) {
  if (!existsSync(filePath)) return null;
  const buf = readFileSync(filePath);
  return JSON.parse(gunzipSync(buf).toString("utf8"));
}

function buildUniquesMap(uniquesArray) {
  if (!Array.isArray(uniquesArray)) return {};
  const nameCounts = new Map();
  for (const u of uniquesArray) {
    const name = typeof u?.n === "string" ? u.n.trim() : "";
    if (!name) continue;
    nameCounts.set(name, (nameCounts.get(name) ?? 0) + 1);
  }

  const out = {};
  for (const u of uniquesArray) {
    const name = typeof u?.n === "string" ? u.n.trim() : "";
    if (!name) continue;
    const base = typeof u?.b === "string" ? u.b.trim() : "";
    const key = (nameCounts.get(name) ?? 0) > 1 && base ? `${name} (${base})` : name;
    out[key] = Array.isArray(u?.m) ? u.m.map((m) => String(m).trim()).filter(Boolean) : [];
  }
  return out;
}

/** Snapshots entity, base, rune, and live-catalog datasets from `dataDir`. */
export function snapshotDataDir(dataDir) {
  const entities = readEntitiesGz(join(dataDir, "entities-1.0.json.gz"));
  const basesDoc = readJsonFile(join(dataDir, "bases-1.0.json"));
  const runesDoc = readJsonFile(join(dataDir, "runes-1.0.json"));
  const catalogDoc = readJsonFile(join(dataDir, "live-catalog-1.0.json"));

  const uniques = buildUniquesMap(entities?.uniques);
  const gems = normalizeStringList(Array.isArray(entities?.gems) ? entities.gems.map((g) => g?.n) : []);
  const bases = normalizeStringList(basesDoc?.bases && typeof basesDoc.bases === "object" ? Object.keys(basesDoc.bases) : []);
  const runes = normalizeStringList(runesDoc?.runes && typeof runesDoc.runes === "object" ? Object.keys(runesDoc.runes) : []);

  const liveCatalog = {};
  if (catalogDoc?.categories && typeof catalogDoc.categories === "object" && !Array.isArray(catalogDoc.categories)) {
    for (const [category, items] of Object.entries(catalogDoc.categories)) {
      liveCatalog[category] = normalizeStringList(items);
    }
  }

  const liveCatalogCount = flattenLiveCatalog(liveCatalog).length;

  return {
    counts: {
      uniques: Object.keys(uniques).length,
      gems: gems.length,
      bases: bases.length,
      runes: runes.length,
      liveCatalog: liveCatalogCount,
    },
    uniques,
    gems,
    bases,
    runes,
    liveCatalog,
    meta: {
      pobSourceVersion: typeof basesDoc?.sourceVersion === "string" ? basesDoc.sourceVersion.trim() : null,
      league: typeof catalogDoc?.league === "string" ? catalogDoc.league.trim() : null,
    },
  };
}

/** Fetches the latest GitHub release tag for `repo`, returning a structured error on offline/rate-limit failure. */
export async function fetchLatestReleaseTag(repo, options = {}) {
  const fetchImpl = options.fetchImpl ?? fetch;
  const token = options.token ?? process.env.GH_TOKEN ?? process.env.GITHUB_TOKEN ?? "";
  const timeoutMs = options.timeoutMs ?? RELEASE_TIMEOUT_MS;
  const headers = {
    "user-agent": "exile-mcp-patch-sync",
    accept: "application/vnd.github+json",
    ...(token ? { authorization: `Bearer ${token}` } : {}),
  };

  try {
    const res = await fetchImpl(`https://api.github.com/repos/${repo}/releases/latest`, {
      headers,
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!res.ok) {
      return {
        repo,
        ok: false,
        tag: null,
        normalizedVersion: null,
        error: `HTTP ${res.status}`,
      };
    }
    const payload = await res.json();
    const tag = typeof payload?.tag_name === "string" ? payload.tag_name.trim() : "";
    if (!tag) {
      return {
        repo,
        ok: false,
        tag: null,
        normalizedVersion: null,
        error: "missing tag_name",
      };
    }
    return {
      repo,
      ok: true,
      tag,
      normalizedVersion: tag.replace(/^v/i, ""),
      url: typeof payload?.html_url === "string" ? payload.html_url : null,
      publishedAt: typeof payload?.published_at === "string" ? payload.published_at : null,
    };
  } catch (err) {
    return {
      repo,
      ok: false,
      tag: null,
      normalizedVersion: null,
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

function runNpmScript(scriptName, extraArgs = []) {
  const npmCmd = process.platform === "win32" ? "npm.cmd" : "npm";
  const args = ["run", scriptName, ...(extraArgs.length > 0 ? ["--", ...extraArgs] : [])];
  const result = spawnSync(npmCmd, args, { stdio: "inherit", shell: process.platform === "win32" });
  return result.status === 0;
}

function printUsage() {
  console.log(
    [
      "Usage: node scripts/sync-patch.mjs [options]",
      "",
      "Options:",
      "  --patch <label>        Add/set default PoE2 patch label (e.g. 1.0.2)",
      "  --dry-run              Snapshot and check upstream releases without modifying files",
      "  --skip-extract         Skip extract:gamedata, extract:tree, extract:entities",
      "  --skip-catalog         Skip audit:catalog:live",
      "  --skip-trade-stats     Skip sync-trade2-stats.mjs refresh",
      "  --brief-out <path>     Write Markdown Patch Diff Brief to file",
      "  --pob-dir <path>       Forward PoB2 directory to extractor scripts",
      "  --before-dir <path>    Compare final data against baseline snapshots in this directory",
      "  --data-dir <path>      Data directory (default: data)",
      "  --manifest <path>      Patch manifest path (default: data/patch-manifest.json)",
      "  --date <YYYY-MM-DD>    Override manifest updatedAt date",
      "  -h, --help             Show this help message",
    ].join("\n"),
  );
}

async function main() {
  const args = parseSyncArgs(process.argv.slice(2));
  if (args.help) {
    printUsage();
    return;
  }

  const dataDir = resolve(process.cwd(), args.dataDir);
  const beforeDir = args.beforeDir ? resolve(process.cwd(), args.beforeDir) : dataDir;
  const manifestPath = resolve(process.cwd(), args.manifestPath);
  const today = args.date ?? new Date().toISOString().slice(0, 10);

  const existingManifest = existsSync(manifestPath)
    ? updatePatchManifest(readJsonFile(manifestPath), {})
    : updatePatchManifest(DEFAULT_MANIFEST, {});

  const before = snapshotDataDir(beforeDir);
  const steps = [];
  const upstream = [];

  for (const repo of [existingManifest.sources.pob2Repo, existingManifest.sources.neverSinkRepo]) {
    if (!repo) continue;
    upstream.push(await fetchLatestReleaseTag(repo));
  }

  const pobRelease = upstream.find((u) => u.repo === existingManifest.sources.pob2Repo && u.ok);
  const neverSinkRelease = upstream.find((u) => u.repo === existingManifest.sources.neverSinkRepo && u.ok);

  if (args.dryRun) {
    steps.push({ name: "extractors", status: "skipped", detail: "dry-run" });
    steps.push({ name: "audit:catalog:live", status: "skipped", detail: "dry-run" });
    steps.push({ name: "sync-trade2-stats", status: "skipped", detail: "dry-run" });
  } else {
    if (args.skipExtract) {
      steps.push({ name: "extractors", status: "skipped", detail: "--skip-extract" });
    } else {
      const pobDir = args.pobDir ?? process.env.POB2_DATA_DIR ?? null;
      const pobArgs = pobDir ? ["--pob-dir", pobDir] : [];
      const treeLua = pobDir ? join(pobDir, "TreeData", "1_0", "tree.lua") : null;

      for (const step of [
        { name: "extract:gamedata", args: pobArgs, skip: false },
        {
          name: "extract:tree",
          args: treeLua ? ["--input", treeLua] : [],
          skip: Boolean(treeLua && !existsSync(treeLua)),
        },
        { name: "extract:entities", args: pobArgs, skip: false },
      ]) {
        if (step.skip) {
          steps.push({ name: step.name, status: "skipped", detail: "tree.lua not found" });
          continue;
        }
        const ok = runNpmScript(step.name, step.args);
        steps.push({ name: step.name, status: ok ? "ok" : "failed" });
        if (!ok) {
          throw new Error(`Script ${step.name} failed`);
        }
      }
    }

    if (args.skipCatalog) {
      steps.push({ name: "audit:catalog:live", status: "skipped", detail: "--skip-catalog" });
    } else {
      const ok = runNpmScript("audit:catalog:live");
      steps.push({
        name: "audit:catalog:live",
        status: ok ? "ok" : "warn",
        ...(ok ? {} : { detail: "live catalog refresh failed; continuing with existing catalog" }),
      });
    }

    if (args.skipTradeStats || args.skipCatalog) {
      steps.push({
        name: "sync-trade2-stats",
        status: "skipped",
        detail: args.skipTradeStats ? "--skip-trade-stats" : "--skip-catalog",
      });
    } else {
      const statsScript = fileURLToPath(new URL("./sync-trade2-stats.mjs", import.meta.url));
      const statsOut = join(dataDir, "trade2-stats-1.0.json.gz");
      const statsArgs = [statsScript, "--out", statsOut, ...(args.patch ? ["--patch", args.patch] : [])];
      const res = spawnSync(process.execPath, statsArgs, { stdio: "inherit" });
      const ok = res.status === 0;
      steps.push({
        name: "sync-trade2-stats",
        status: ok ? "ok" : "warn",
        ...(ok ? {} : { detail: "Trade2 /data/stats refresh failed (offline or blocked); keeping existing artifact" }),
      });
    }
  }

  const after = args.dryRun && beforeDir === dataDir ? before : snapshotDataDir(dataDir);
  const diff = diffPatchSnapshots(before, after);

  const detectedPobVersion =
    (after.meta.pobSourceVersion ? after.meta.pobSourceVersion.replace(/^PoB2\s+/i, "") : null) ??
    pobRelease?.normalizedVersion ??
    null;

  const candidateManifest = updatePatchManifest(existingManifest, {
    ...(args.patch ? { patch: args.patch } : {}),
    ...(detectedPobVersion ? { pobDataVersion: detectedPobVersion } : {}),
    ...(neverSinkRelease?.normalizedVersion ? { neverSinkFilterReference: neverSinkRelease.normalizedVersion } : {}),
    ...(after.meta.league ? { poe2ScoutLeague: after.meta.league } : {}),
  });

  const manifestChanged = JSON.stringify(candidateManifest) !== JSON.stringify(existingManifest);
  const nextManifest =
    manifestChanged || args.date || diff.hasChanges
      ? updatePatchManifest(candidateManifest, { updatedAt: today })
      : existingManifest;

  if (!args.dryRun && (manifestChanged || args.date || diff.hasChanges)) {
    mkdirSync(dirname(manifestPath), { recursive: true });
    writeFileSync(manifestPath, `${JSON.stringify(nextManifest, null, 2)}\n`, "utf8");
    steps.push({ name: "patch-manifest", status: "updated", detail: args.manifestPath });
  } else {
    steps.push({
      name: "patch-manifest",
      status: "unchanged",
      detail: args.dryRun ? "dry-run" : "no metadata or data changes",
    });
  }

  const brief = formatPatchDiffBrief(diff, {
    date: today,
    patch: args.patch ?? nextManifest.defaultPatch,
    previousPatch: existingManifest.defaultPatch,
    defaultPatch: nextManifest.defaultPatch,
    pobDataVersion: nextManifest.pobDataVersion,
    previousPobVersion: existingManifest.pobDataVersion,
    neverSinkFilterReference: nextManifest.neverSinkFilterReference,
    previousNeverSinkRef: existingManifest.neverSinkFilterReference,
    league: after.meta.league ?? nextManifest.sources.poe2ScoutLeague,
    dryRun: args.dryRun,
    upstream,
    steps,
  });

  if (args.briefOut) {
    const outPath = resolve(process.cwd(), args.briefOut);
    mkdirSync(dirname(outPath), { recursive: true });
    writeFileSync(outPath, brief, "utf8");
  }

  process.stdout.write(brief);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  await main();
}
