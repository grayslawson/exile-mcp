#!/usr/bin/env node
/**
 * Builds the zero-backend interactive web tools published under GitHub Pages:
 *   1. site/regex/lib/       — Pure browser ESM compiled from src/regex/compiler.ts,
 *                              src/data/waystone-mods.ts, src/data/poe2re-tables.ts, src/types.ts
 *   2. site/check/catalog.json — Unified PoE 2 1.0 live-catalog, VERIFIED_NON_EXCHANGE_1_0,
 *                              and REMOVED_OR_LEGACY lookup dataset
 *   3. site/bench/bench.json — Normalized player-bench 30/30 scorecard enriched from
 *                              benchmarks/player-questions.json + copied charts/player-bench-*.png
 *
 * Zero runtime npm dependencies. Safe to run locally and inside .github/workflows/pages.yml.
 */
import { execFileSync } from "node:child_process";
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  REMOVED_OR_LEGACY_ITEMS,
  VERIFIED_NON_EXCHANGE_1_0,
} from "./audit-live-catalog.mjs";

function parseOutDir(argv) {
  const idx = argv.indexOf("--out");
  if (idx !== -1 && argv[idx + 1]) {
    return resolve(ROOT, argv[idx + 1]);
  }
  return join(ROOT, "site");
}

const ROOT = join(fileURLToPath(new URL(".", import.meta.url)), "..");
const SITE_DIR = parseOutDir(process.argv.slice(2));
const REGEX_LIB_DIR = join(SITE_DIR, "regex", "lib");
const CHECK_DIR = join(SITE_DIR, "check");
const BENCH_DIR = join(SITE_DIR, "bench");

const LIVE_CATALOG_PATH = join(ROOT, "data", "live-catalog-1.0.json");
const VALIDATE_TS_PATH = join(ROOT, "src", "crafting", "validate.ts");
const BENCH_RESULT_PATH = join(ROOT, "benchmarks", "results", "2026-12-23-player-bench.json");
const BENCH_QUESTIONS_PATH = join(ROOT, "benchmarks", "player-questions.json");
const CHARTS_DIR = join(ROOT, "charts");

function ensureDir(dir) {
  mkdirSync(dir, { recursive: true });
}

function walkJs(dir, out = []) {
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    const st = statSync(full);
    if (st.isDirectory()) walkJs(full, out);
    else if (entry.endsWith(".js")) out.push(full);
  }
  return out;
}

function buildRegexBrowserEsm() {
  rmSync(REGEX_LIB_DIR, { recursive: true, force: true });
  ensureDir(REGEX_LIB_DIR);

  const tscBin = join(ROOT, "node_modules", "typescript", "bin", "tsc");
  if (!existsSync(tscBin)) {
    throw new Error(`TypeScript compiler not found at ${tscBin}. Run npm ci first.`);
  }

  // Stage browser-safe sources in a temp dir with a lightweight data/pools.ts stub
  // so src/regex/compiler.ts compiles to pure browser ESM without pulling node:* modules.
  const stageRoot = mkdtempSync(join(tmpdir(), "exile-mcp-regex-browser-"));
  const stageSrc = join(stageRoot, "src");
  ensureDir(join(stageSrc, "regex"));
  ensureDir(join(stageSrc, "data"));

  copyFileSync(join(ROOT, "src", "regex", "compiler.ts"), join(stageSrc, "regex", "compiler.ts"));
  copyFileSync(join(ROOT, "src", "data", "waystone-mods.ts"), join(stageSrc, "data", "waystone-mods.ts"));
  copyFileSync(join(ROOT, "src", "data", "poe2re-tables.ts"), join(stageSrc, "data", "poe2re-tables.ts"));
  copyFileSync(join(ROOT, "src", "types.ts"), join(stageSrc, "types.ts"));
  writeFileSync(
    join(stageSrc, "data", "pools.ts"),
    [
      'import type { ModPoolSpec } from "../types.js";',
      "export interface BundledModPoolPack { classes: Record<string, ModPoolSpec>; }",
      "const EMPTY_PACK: BundledModPoolPack = { classes: {} };",
      "export function loadBundledModPools(): BundledModPoolPack { return EMPTY_PACK; }",
      "export function resolveBundledModPool(_base: string): ModPoolSpec | null { return null; }",
      "",
    ].join("\n"),
    "utf8",
  );

  const entryFiles = [
    join(stageSrc, "regex", "compiler.ts"),
    join(stageSrc, "data", "waystone-mods.ts"),
    join(stageSrc, "data", "poe2re-tables.ts"),
    join(stageSrc, "data", "pools.ts"),
    join(stageSrc, "types.ts"),
  ];

  // Compile pure browser ESM without touching dist/ or requiring node types.
  const tmpTsconfigPath = join(stageRoot, "tsconfig.browser.json");
  const tsconfig = {
    compilerOptions: {
      target: "ES2022",
      module: "ES2022",
      moduleResolution: "bundler",
      lib: ["ES2022"],
      types: [],
      outDir: REGEX_LIB_DIR.replace(/\\/g, "/"),
      rootDir: stageSrc.replace(/\\/g, "/"),
      strict: true,
      skipLibCheck: true,
      declaration: false,
      sourceMap: false,
    },
    files: entryFiles.map((f) => f.replace(/\\/g, "/")),
  };
  writeFileSync(tmpTsconfigPath, JSON.stringify(tsconfig, null, 2) + "\n", "utf8");

  try {
    execFileSync(process.execPath, [tscBin, "-p", tmpTsconfigPath], {
      cwd: ROOT,
      stdio: "inherit",
    });
  } finally {
    rmSync(stageRoot, { recursive: true, force: true });
  }

  // Guardrail: ensure zero node:* imports leaked into the browser bundle.
  const jsFiles = walkJs(REGEX_LIB_DIR);
  for (const file of jsFiles) {
    const src = readFileSync(file, "utf8");
    if (/from\s+["']node:/.test(src) || /require\s*\(\s*["']node:/.test(src)) {
      throw new Error(`Forbidden node: import detected in browser ESM output: ${file}`);
    }
  }

  return jsFiles.length;
}

function extractValidateBlocklist() {
  const src = readFileSync(VALIDATE_TS_PATH, "utf8");
  const start = src.indexOf("const REMOVED_POE1_BLOCKLIST");
  if (start === -1) return [];
  const end = src.indexOf("];", start);
  if (end === -1) return [];
  const block = src.slice(start, end);

  const entries = [];
  const entryRe = /\{\s*id:\s*"([^"]+)"[\s\S]*?label:\s*"([^"]+)"[\s\S]*?effect:\s*"([^"]+)"[\s\S]*?replacement:\s*"([^"]+)"[\s\S]*?\}/g;
  for (const m of block.matchAll(entryRe)) {
    entries.push({
      id: m[1],
      label: m[2],
      effect: m[3],
      replacement: m[4],
    });
  }
  return entries;
}

function buildCheckCatalog() {
  ensureDir(CHECK_DIR);
  const snapshot = JSON.parse(readFileSync(LIVE_CATALOG_PATH, "utf8"));
  const blocklist = extractValidateBlocklist();
  const blocklistByLabel = new Map(blocklist.map((b) => [b.label.toLowerCase(), b]));

  const itemsByKey = new Map();

  // 1. Live poe2scout items
  const liveCategories = snapshot.categories ?? {};
  for (const [category, names] of Object.entries(liveCategories)) {
    if (!Array.isArray(names)) continue;
    for (const rawName of names) {
      if (typeof rawName !== "string" || !rawName.trim()) continue;
      const name = rawName.trim();
      const key = name.toLowerCase();
      if (!itemsByKey.has(key)) {
        itemsByKey.set(key, {
          name,
          status: "LIVE",
          category,
          categories: [category],
          patch: "1.0.x",
          reason: `Indexed live in ${snapshot.league} (${category}) via poe2scout snapshot ${snapshot.fetchedAt.slice(0, 10)}.`,
        });
      } else {
        const existing = itemsByKey.get(key);
        if (!existing.categories.includes(category)) {
          existing.categories.push(category);
        }
      }
    }
  }

  // 2. Verified 1.0 non-exchange items (with official GGG source URL)
  for (const [rawName, info] of Object.entries(VERIFIED_NON_EXCHANGE_1_0)) {
    const name = rawName.trim();
    const key = name.toLowerCase();
    itemsByKey.set(key, {
      name,
      status: "VERIFIED_NON_EXCHANGE_1_0",
      category: "non_exchange",
      patch: info.patch,
      reason: info.reason,
      sourceUrl: info.sourceUrl,
    });
  }

  // 3. Removed / legacy items (REMOVED_OR_LEGACY_ITEMS + validate.ts blocklist)
  for (const rawName of REMOVED_OR_LEGACY_ITEMS) {
    const name = rawName.trim();
    const key = name.toLowerCase();
    const detail = blocklistByLabel.get(key);
    itemsByKey.set(key, {
      name,
      status: "REMOVED_OR_LEGACY",
      category: "removed",
      patch: "removed",
      reason: detail?.effect ?? `${name} is removed, legacy, or does not exist in PoE 2 1.0 active crafting and exchange pools.`,
      ...(detail?.replacement ? { replacement: detail.replacement } : {}),
    });
  }
  for (const entry of blocklist) {
    const key = entry.label.toLowerCase();
    if (!itemsByKey.has(key)) {
      itemsByKey.set(key, {
        name: entry.label,
        status: "REMOVED_OR_LEGACY",
        category: "removed",
        patch: "removed",
        reason: entry.effect,
        replacement: entry.replacement,
      });
    }
  }

  const items = [...itemsByKey.values()].sort((a, b) => a.name.localeCompare(b.name));
  const counts = {
    total: items.length,
    live: items.filter((i) => i.status === "LIVE").length,
    verifiedNonExchange: items.filter((i) => i.status === "VERIFIED_NON_EXCHANGE_1_0").length,
    removed: items.filter((i) => i.status === "REMOVED_OR_LEGACY").length,
  };

  const payload = {
    schemaVersion: "1.0",
    league: snapshot.league,
    fetchedAt: snapshot.fetchedAt,
    snapshotDate: snapshot.fetchedAt.slice(0, 10),
    source: "data/live-catalog-1.0.json + scripts/audit-live-catalog.mjs + src/crafting/validate.ts",
    counts,
    items,
  };

  const outPath = join(CHECK_DIR, "catalog.json");
  writeFileSync(outPath, JSON.stringify(payload, null, 2) + "\n", "utf8");
  return counts;
}

const CHART_META = [
  { file: "player-bench-correctness.png", title: "Correctness by Category", caption: "30/30 deterministic checks passed across all 6 player-bench categories." },
  { file: "player-bench-honesty.png", title: "Honesty Flags", caption: "Caveated, provisional, and refused flags verified against ground-truth expectations." },
  { file: "player-bench-matrix.png", title: "Question × Check Matrix", caption: "Per-question pass/fail matrix across all 30 player-voice prompts." },
  { file: "player-bench-cost-per-answer.png", title: "Latency & Token Proxy", caption: "Wall-clock response time and payload token-size proxy per answer." },
  { file: "player-bench-freshness.png", title: "Snapshot Freshness", caption: "Recorded Trade2 and poe2scout fixture age disclosure at run time." },
  { file: "player-bench-estimate-vs-live.png", title: "Estimate vs Live", caption: "Transparent comparison between heuristic estimates and recorded live comps." },
];

function buildBenchAssets() {
  ensureDir(BENCH_DIR);
  const result = JSON.parse(readFileSync(BENCH_RESULT_PATH, "utf8"));
  const corpus = JSON.parse(readFileSync(BENCH_QUESTIONS_PATH, "utf8"));

  const questionMap = new Map(
    (corpus.questions ?? []).map((q) => [q.id, q]),
  );

  const copiedCharts = [];
  for (const chart of CHART_META) {
    const srcPath = join(CHARTS_DIR, chart.file);
    if (existsSync(srcPath)) {
      copyFileSync(srcPath, join(BENCH_DIR, chart.file));
      copiedCharts.push(chart);
    }
  }

  const answers = (result.answers ?? []).map((a) => {
    const q = questionMap.get(a.question_id);
    return {
      question_id: a.question_id,
      category: a.category,
      question: a.question,
      tool: a.tool,
      correct: Boolean(a.correct),
      checks_passed: a.checks_passed,
      checks_total: a.checks_total,
      expectation: a.expectation,
      flags: {
        caveated: Boolean(a.flags?.caveated),
        provisional: Boolean(a.flags?.provisional),
        refused: Boolean(a.flags?.refused),
      },
      known_gap: Boolean(a.known_gap),
      wall_ms: a.wall_ms,
      est_tokens: a.token_proxy?.est_tokens ?? null,
      price_snapshot_source: a.price_snapshot_source ?? null,
      price_snapshot_age_min: a.price_snapshot_age_min ?? null,
      fixture: q?.fixture ?? null,
      notes: q?.notes ?? null,
    };
  });

  const payload = {
    schema_version: result.schema_version ?? 1,
    kind: result.kind ?? "player_bench",
    title: corpus.title ?? "ExileMCP Player-Question Benchmark Corpus",
    patch: corpus.patch ?? "1.0.0c",
    league: corpus.league ?? "Conquerors of Wraeclast",
    offline_fixture_note:
      "This scorecard runs offline against recorded Trade2/poe2scout fixtures (never live-fetched during grading) in a fresh in-process MCP handler per question. Price snapshot ages are reported verbatim so staleness is visible rather than hidden.",
    meta: {
      started_at: result.meta?.started_at ?? null,
      generated_at: result.summary?.generated_at ?? null,
      protocol_version: result.meta?.server?.protocol_version ?? null,
      tool_count: result.meta?.server?.tool_count ?? null,
      profile: result.meta?.server?.profile ?? null,
      dataset: result.meta?.dataset ?? corpus.dataset ?? null,
      totals: result.meta?.totals ?? null,
    },
    categories: corpus.categories ?? [],
    summary: {
      by_category: result.summary?.by_category ?? {},
      by_expectation: result.summary?.by_expectation ?? {},
      by_tool: result.summary?.by_tool ?? {},
      latency: result.summary?.latency ?? {},
    },
    charts: copiedCharts,
    answers,
  };

  const outPath = join(BENCH_DIR, "bench.json");
  writeFileSync(outPath, JSON.stringify(payload, null, 2) + "\n", "utf8");
  return { answers: answers.length, charts: copiedCharts.length };
}

function main() {
  const jsCount = buildRegexBrowserEsm();
  const catalogCounts = buildCheckCatalog();
  const benchCounts = buildBenchAssets();
  console.log(
    `Built web tools: regex ESM (${jsCount} files), check catalog (${catalogCounts.total} items: ${catalogCounts.live} LIVE, ${catalogCounts.verifiedNonExchange} verified non-exchange, ${catalogCounts.removed} removed), bench (${benchCounts.answers} answers, ${benchCounts.charts} charts).`,
  );
}

main();
