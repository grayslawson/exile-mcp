#!/usr/bin/env node
/**
 * Syncs the official PoE2 Trade2 stat catalog from `/api/trade2/data/stats`
 * into the compact, versioned `data/trade2-stats-1.0.json.gz` artifact.
 *
 * Usage:
 *   node scripts/sync-trade2-stats.mjs [--out <path>] [--input <path>] [--patch <label>]
 *   node scripts/sync-trade2-stats.mjs --from-existing [--out <path>]
 *
 * Respects a clear User-Agent and timeouts; never attempts to bypass anti-bot
 * challenges. When offline or blocked (e.g. HTTP 403/429), exits non-zero with
 * a clear message (or rebuilds deterministically with `--from-existing`).
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { gunzipSync, gzipSync } from "node:zlib";

export const LIVE_TRADE2_STATS_URL = "https://www.pathofexile.com/api/trade2/data/stats";
const DEFAULT_OUT = fileURLToPath(new URL("../data/trade2-stats-1.0.json.gz", import.meta.url));
const DEFAULT_MANIFEST = fileURLToPath(new URL("../data/patch-manifest.json", import.meta.url));
const DEFAULT_OPTION_MODULE = fileURLToPath(new URL("../src/trade/trade2-stat-options.ts", import.meta.url));
const ALLOCATES_BASE = "stat_2954116742";
const USER_AGENT = "exile-mcp-sync-trade2-stats (+https://github.com/grayslawson/exile-mcp)";
const FETCH_TIMEOUT_MS = 20_000;
const MAX_GZIP_OUTPUT_BYTES = 16 * 1024 * 1024;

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

export function parseArgs(argv = []) {
  const opts = {
    out: DEFAULT_OUT,
    input: null,
    patch: null,
    fromExisting: false,
    live: true,
    help: false,
  };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--help" || arg === "-h") {
      opts.help = true;
    } else if (arg === "--from-existing") {
      opts.fromExisting = true;
      opts.live = false;
    } else if (arg === "--live") {
      opts.live = true;
      opts.fromExisting = false;
    } else if (arg === "--out" || arg.startsWith("--out=")) {
      const { value, nextIndex } = takeFlagValue(argv, i, "--out");
      opts.out = resolve(value);
      i = nextIndex;
    } else if (arg === "--input" || arg.startsWith("--input=")) {
      const { value, nextIndex } = takeFlagValue(argv, i, "--input");
      opts.input = resolve(value);
      opts.live = false;
      i = nextIndex;
    } else if (arg === "--patch" || arg.startsWith("--patch=")) {
      const { value, nextIndex } = takeFlagValue(argv, i, "--patch");
      opts.patch = value;
      i = nextIndex;
    } else {
      throw new Error(`Unknown argument: ${arg}`);
    }
  }
  return opts;
}

function readDefaultPatch() {
  try {
    if (!existsSync(DEFAULT_MANIFEST)) return "1.0.1";
    const manifest = JSON.parse(readFileSync(DEFAULT_MANIFEST, "utf8"));
    return typeof manifest?.defaultPatch === "string" && manifest.defaultPatch.trim()
      ? manifest.defaultPatch.trim()
      : "1.0.1";
  } catch {
    return "1.0.1";
  }
}

/**
 * Normalizes a raw Trade2 `/api/trade2/data/stats` JSON payload into the compact
 * deterministic artifact schema stored in `data/trade2-stats-1.0.json.gz`.
 *
 * Non-Allocates stats stay grouped by official Trade2 domain (`pseudo`, `explicit`,
 * `implicit`, `fractured`, `crafted`, `enchant`, `rune`, `desecrated`, `sanctum`,
 * `skill`) as `[id, text]` tuples, preserving multi-text duplicate IDs and all
 * option-expanded (`id|option`) entries. `Allocates <Notable>` hashes are
 * deduplicated into `[hash, notableName]` pairs to save ~190 KB raw.
 */
export function normalizeTrade2StatsPayload(payload, meta = {}) {
  const result = Array.isArray(payload?.result) ? payload.result : [];
  if (result.length === 0) {
    throw new Error("Trade2 /data/stats payload is missing a non-empty `result` array.");
  }

  const groupMap = new Map();
  const groupOrder = [];
  const allocMap = new Map();
  let optionCount = 0;

  for (const rawGroup of result) {
    const groupId = typeof rawGroup?.id === "string" ? rawGroup.id.trim().toLowerCase() : "";
    if (!groupId) continue;
    const label = typeof rawGroup?.label === "string" && rawGroup.label.trim() ? rawGroup.label.trim() : groupId;
    if (!groupMap.has(groupId)) {
      groupMap.set(groupId, { id: groupId, label, seen: new Set(), entries: [] });
      groupOrder.push(groupId);
    }
    const bucket = groupMap.get(groupId);

    for (const entry of Array.isArray(rawGroup?.entries) ? rawGroup.entries : []) {
      const id = typeof entry?.id === "string" ? entry.id.trim() : "";
      const text = typeof entry?.text === "string" ? entry.text.trim() : "";
      if (!id || !text) continue;

      if (id.includes(ALLOCATES_BASE)) {
        const pipeIdx = id.indexOf("|");
        if (pipeIdx > 0) {
          const hash = id.slice(pipeIdx + 1).trim();
          const notable = text.replace(/^allocates\s+/i, "").trim();
          if (hash && notable && !allocMap.has(hash)) {
            allocMap.set(hash, notable);
          }
        }
        continue;
      }

      const key = `${id}\0${text}`;
      if (bucket.seen.has(key)) continue;
      bucket.seen.add(key);
      bucket.entries.push([id, text]);
      if (id.includes("|")) optionCount += 1;
    }
  }

  const groups = groupOrder.map((groupId) => {
    const bucket = groupMap.get(groupId);
    bucket.entries.sort((a, b) => (a[0] === b[0] ? a[1].localeCompare(b[1]) : a[0].localeCompare(b[0])));
    return {
      id: bucket.id,
      label: bucket.label,
      entries: bucket.entries,
    };
  });

  const statCount = groups.reduce((sum, g) => sum + g.entries.length, 0);
  const allocates = [...allocMap.entries()].sort((a, b) =>
    a[1] === b[1] ? a[0].localeCompare(b[0]) : a[1].localeCompare(b[1]),
  );

  return {
    version: "1_0",
    source: meta.source ?? LIVE_TRADE2_STATS_URL,
    patch: meta.patch ?? readDefaultPatch(),
    statCount,
    optionCount,
    allocateCount: allocates.length,
    groups,
    allocates,
  };
}

/** Encodes a normalized Trade2 stats object as deterministic gzip bytes. */
export function buildTrade2StatsGzip(normalized) {
  const json = JSON.stringify(normalized);
  return gzipSync(Buffer.from(json, "utf8"), { level: 9 });
}

function loadFromExisting(outPath, patch) {
  if (existsSync(outPath)) {
    const raw = gunzipSync(readFileSync(outPath), { maxOutputLength: MAX_GZIP_OUTPUT_BYTES }).toString("utf8");
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed?.groups) && parsed.groups.length > 0) {
      return {
        ...parsed,
        patch: patch ?? parsed.patch ?? readDefaultPatch(),
        source: parsed.source ?? LIVE_TRADE2_STATS_URL,
      };
    }
  }

  // Fallback seed from checked-in option stats when no artifact exists yet.
  const entriesByDomain = new Map();
  if (existsSync(DEFAULT_OPTION_MODULE)) {
    const src = readFileSync(DEFAULT_OPTION_MODULE, "utf8");
    const rowRe = /^\s*\["([^"]+)",\s*"((?:\\.|[^"\\])*)"\],?\s*$/gm;
    for (const m of src.matchAll(rowRe)) {
      const id = m[1];
      const text = JSON.parse(`"${m[2]}"`);
      const domain = (id.includes(".") ? id.slice(0, id.indexOf(".")) : "explicit").toLowerCase();
      if (!entriesByDomain.has(domain)) entriesByDomain.set(domain, []);
      entriesByDomain.get(domain).push({ id, text });
    }
  }
  const result = [...entriesByDomain.entries()].map(([id, entries]) => ({
    id,
    label: id.charAt(0).toUpperCase() + id.slice(1),
    entries,
  }));
  if (result.length === 0) {
    throw new Error("No existing Trade2 stats artifact or option module found for --from-existing.");
  }
  return normalizeTrade2StatsPayload({ result }, { source: "from-existing:trade2-stat-options.ts", patch });
}

async function fetchLiveTrade2Stats() {
  const res = await fetch(LIVE_TRADE2_STATS_URL, {
    headers: {
      accept: "application/json",
      "user-agent": USER_AGENT,
    },
    signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
  });
  if (!res.ok) {
    const hint =
      res.status === 403 || res.status === 429 || res.status === 503
        ? " (blocked or rate-limited; retry later or pass --from-existing / --input <file>)"
        : "";
    throw new Error(`Trade2 /api/trade2/data/stats returned HTTP ${res.status}${hint}`);
  }
  const contentType = res.headers.get("content-type") ?? "";
  if (!contentType.toLowerCase().includes("json")) {
    throw new Error(
      `Trade2 /api/trade2/data/stats returned non-JSON content-type "${contentType}" (retry later or pass --from-existing / --input <file>).`,
    );
  }
  return res.json();
}

function printUsage() {
  console.log(
    [
      "Usage: node scripts/sync-trade2-stats.mjs [options]",
      "",
      "Options:",
      "  --out <path>       Output .json.gz path (default: data/trade2-stats-1.0.json.gz)",
      "  --input <path>     Read raw Trade2 /api/trade2/data/stats JSON from file",
      "  --patch <label>    Override patch label (default: data/patch-manifest.json defaultPatch)",
      "  --from-existing    Rebuild deterministically from existing artifact / option module",
      "  --live             Fetch live from official Trade2 API (default)",
      "  -h, --help         Show this help message",
    ].join("\n"),
  );
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  if (opts.help) {
    printUsage();
    return;
  }

  let normalized;
  if (opts.fromExisting) {
    normalized = loadFromExisting(opts.out, opts.patch);
  } else if (opts.input) {
    const payload = JSON.parse(readFileSync(opts.input, "utf8"));
    normalized = normalizeTrade2StatsPayload(payload, {
      source: `file:${opts.input}`,
      patch: opts.patch ?? readDefaultPatch(),
    });
  } else {
    const payload = await fetchLiveTrade2Stats();
    normalized = normalizeTrade2StatsPayload(payload, {
      source: LIVE_TRADE2_STATS_URL,
      patch: opts.patch ?? readDefaultPatch(),
    });
  }

  const gz = buildTrade2StatsGzip(normalized);
  mkdirSync(dirname(opts.out), { recursive: true });
  writeFileSync(opts.out, gz);
  console.log(
    `wrote ${normalized.statCount} stats (${normalized.optionCount} option, ${normalized.allocateCount} allocates) across ${normalized.groups.length} groups -> ${opts.out} (${(gz.length / 1024).toFixed(1)} KiB gz)`,
  );
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    await main();
  } catch (err) {
    console.error(`sync-trade2-stats failed: ${err instanceof Error ? err.message : String(err)}`);
    process.exit(1);
  }
}
