#!/usr/bin/env node
/**
 * Syncs public poe.ninja PoE2 `build-index-state` and available snapshot overview data
 * into a local SQLite database (`builds.sqlite`, optionally `.gz` with `--gzip`).
 *
 * Strictly polite: explicit User-Agent, rate-limited delays, zero Cloudflare bypass.
 *
 * Usage:
 *   node scripts/sync-ninja-builds.mjs
 *   node scripts/sync-ninja-builds.mjs --out builds.sqlite --gzip
 *   node scripts/sync-ninja-builds.mjs --league "Conquerors of Wraeclast" --gzip
 */
import { existsSync, mkdirSync, readFileSync, renameSync, unlinkSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { gzipSync } from "node:zlib";

const ROOT = resolve(fileURLToPath(new URL(".", import.meta.url)), "..");
const DIST_MODULE = resolve(ROOT, "dist", "meta", "ninjaIndex.js");

if (!existsSync(DIST_MODULE)) {
  console.error("Missing compiled dist/meta/ninjaIndex.js. Run `npm run build` first.");
  process.exit(1);
}

const {
  NinjaBuildStore,
  fetchNinjaBuildIndexState,
  parseNinjaSearchResultProtobuf,
  resolveBuildsDbPath,
} = await import(new URL(`file:///${DIST_MODULE.replace(/\\/g, "/")}`).href);

const DEFAULT_USER_AGENT =
  "exile-mcp-sync/0.2.0 (+https://github.com/grayslawson/exile-mcp)";
const DEFAULT_LEAGUE = process.env.POE2_LEAGUE?.trim() || "Conquerors of Wraeclast";
const REQUEST_TIMEOUT_MS = 15_000;

function parseArgs(argv) {
  const opts = {
    outPath: undefined,
    league: DEFAULT_LEAGUE,
    maxLeagues: 1,
    rateMs: 750,
    gzip: false,
    userAgent: DEFAULT_USER_AGENT,
  };

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--gzip") {
      opts.gzip = true;
    } else if (arg === "--out" && argv[i + 1]) {
      opts.outPath = argv[++i];
    } else if (arg === "--league" && argv[i + 1]) {
      opts.league = argv[++i];
    } else if (arg === "--max-leagues" && argv[i + 1]) {
      opts.maxLeagues = Math.max(1, Math.min(10, Number.parseInt(argv[++i], 10) || 1));
    } else if (arg === "--rate-ms" && argv[i + 1]) {
      opts.rateMs = Math.max(250, Number.parseInt(argv[++i], 10) || 750);
    } else if (arg === "--user-agent" && argv[i + 1]) {
      opts.userAgent = argv[++i];
    }
  }
  return opts;
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function normalizeSlug(s) {
  return String(s || "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "");
}

function selectTargetLeagues(leagueBuilds, preferredLeague, maxLeagues) {
  const active = leagueBuilds.filter((lb) => !lb.overview?.frozen);
  const pool = active.length > 0 ? active : leagueBuilds;
  const wantSlug = normalizeSlug(preferredLeague);

  const selected = [];
  const exact = pool.find(
    (lb) =>
      normalizeSlug(lb.leagueName) === wantSlug ||
      normalizeSlug(lb.leagueUrl) === wantSlug,
  );
  if (exact) selected.push(exact);

  const sorted = [...pool].sort(
    (a, b) => (b.overview?.total ?? 0) - (a.overview?.total ?? 0),
  );
  for (const lb of sorted) {
    if (selected.length >= maxLeagues) break;
    if (!selected.some((s) => s.leagueName === lb.leagueName)) {
      selected.push(lb);
    }
  }
  return selected.slice(0, maxLeagues);
}

function mapJsonCharactersToRecords(raw, leagueName, snapshotName, fetchedAt) {
  const list = Array.isArray(raw?.characters)
    ? raw.characters
    : Array.isArray(raw?.builds)
      ? raw.builds
      : [];

  const records = [];
  for (const row of list) {
    if (!row || typeof row !== "object") continue;
    const character = String(row.name ?? row.character ?? "").trim();
    const account = String(row.account ?? row.accountName ?? character).trim();
    if (!character && !account) continue;
    records.push({
      account: account || character,
      character: character || account,
      league: leagueName,
      level: typeof row.level === "number" ? row.level : 1,
      className: String(row.class ?? row.className ?? ""),
      ascendancy: String(row.ascendancy ?? row.ascendancyClass ?? row.class ?? ""),
      mainSkill: String(row.mainSkill ?? row.skills?.[0] ?? ""),
      dps: typeof row.dps === "number" ? row.dps : 0,
      ehp: typeof row.ehp === "number" ? row.ehp : 0,
      life: typeof row.life === "number" ? row.life : 0,
      es: typeof row.es === "number" ? row.es : 0,
      moveSpeed: typeof row.moveSpeed === "number" ? row.moveSpeed : 0,
      uniques: Array.isArray(row.uniques) ? row.uniques.map(String) : [],
      keystones: Array.isArray(row.keystones) ? row.keystones.map(String) : [],
      snapshotName,
      fetchedAt,
    });
  }
  return records;
}

async function fetchPublicSnapshotBuilds(lb, { userAgent, rateMs, fetchedAt }) {
  const warnings = [];
  const candidateUrls = [
    `https://poe.ninja/poe2/api/data/getcharacteroverview?league=${encodeURIComponent(lb.leagueUrl)}`,
  ];
  if (lb.version && lb.snapshotName) {
    candidateUrls.push(
      `https://poe.ninja/poe2/api/builds/${encodeURIComponent(lb.version)}/search?overview=${encodeURIComponent(lb.snapshotName)}&type=exp`,
    );
  }

  for (const url of candidateUrls) {
    await sleep(rateMs);
    let res;
    try {
      res = await fetch(url, {
        headers: {
          accept: "application/json, application/x-protobuf",
          "user-agent": userAgent,
        },
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      });
    } catch (err) {
      warnings.push(`${url}: ${err instanceof Error ? err.message : String(err)}`);
      continue;
    }

    if (res.status === 403 || res.status === 404) {
      warnings.push(`${url}: HTTP ${res.status}`);
      continue;
    }
    if (!res.ok) {
      warnings.push(`${url}: HTTP ${res.status}`);
      continue;
    }

    const ctype = (res.headers.get("content-type") || "").toLowerCase();
    const buf = new Uint8Array(await res.arrayBuffer());
    if (
      ctype.includes("protobuf") ||
      ctype.includes("octet-stream") ||
      (buf.length >= 4 &&
        buf[0] === 0x4e &&
        buf[1] === 0x44 &&
        buf[2] === 0x49 &&
        buf[3] === 0x43)
    ) {
      const decoded = parseNinjaSearchResultProtobuf(buf, {
        league: lb.leagueName,
        snapshotName: lb.snapshotName,
        fetchedAt,
      });
      if (decoded.warning) warnings.push(`${url}: ${decoded.warning}`);
      if (decoded.builds.length > 0) {
        return { records: decoded.builds, sourceUrl: url, warnings };
      }
      continue;
    }

    try {
      const json = JSON.parse(Buffer.from(buf).toString("utf8"));
      const records = mapJsonCharactersToRecords(
        json,
        lb.leagueName,
        lb.snapshotName,
        fetchedAt,
      );
      if (records.length > 0) {
        return { records, sourceUrl: url, warnings };
      }
      warnings.push(`${url}: 200 OK with 0 character rows`);
    } catch (err) {
      warnings.push(`${url}: JSON parse error (${err instanceof Error ? err.message : String(err)})`);
    }
  }

  return { records: [], sourceUrl: null, warnings };
}

function writeGzipAtomic(srcPath, gzPath) {
  mkdirSync(dirname(gzPath), { recursive: true });
  const tmpPath = `${gzPath}.tmp.${process.pid}.${Date.now()}`;
  try {
    const compressed = gzipSync(readFileSync(srcPath), { level: 9 });
    writeFileSync(tmpPath, compressed);
    renameSync(tmpPath, gzPath);
  } catch (err) {
    try {
      unlinkSync(tmpPath);
    } catch {
      // ignore cleanup error
    }
    throw err;
  }
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  const dbPath = resolveBuildsDbPath(opts.outPath);

  const indexState = await fetchNinjaBuildIndexState({
    userAgent: opts.userAgent,
  });

  if (!indexState.leagueBuilds.length) {
    console.log(
      JSON.stringify(
        {
          ok: false,
          reachable: false,
          skipped: true,
          warning: indexState.warning ?? "poe.ninja build-index-state returned no leagues",
          leaguesFound: 0,
          buildsUpserted: 0,
          dbPath,
          gzipPath: null,
        },
        null,
        2,
      ),
    );
    return;
  }

  const targets = selectTargetLeagues(
    indexState.leagueBuilds,
    opts.league,
    opts.maxLeagues,
  );
  const warnings = [];
  if (indexState.warning) warnings.push(indexState.warning);

  const store = new NinjaBuildStore({ dbPath });
  let totalUpserted = 0;

  try {
    store.setMeta("build_index_fetched_at", indexState.fetchedAt);
    store.setMeta("build_index_source", indexState.source);
    store.setMeta(
      "active_league",
      targets[0]?.leagueName ?? opts.league,
    );
    store.setMeta(
      "league_overviews_json",
      JSON.stringify(
        targets.map((lb) => ({
          leagueName: lb.leagueName,
          leagueUrl: lb.leagueUrl,
          snapshotName: lb.snapshotName,
          version: lb.version ?? null,
          total: lb.overview?.total ?? null,
          statisticsCount: lb.overview?.statistics?.length ?? 0,
        })),
      ),
    );

    for (const lb of targets) {
      const snap = await fetchPublicSnapshotBuilds(lb, {
        userAgent: opts.userAgent,
        rateMs: opts.rateMs,
        fetchedAt: indexState.fetchedAt,
      });
      warnings.push(...snap.warnings);
      if (snap.records.length > 0) {
        const res = store.upsertBuilds(snap.records);
        totalUpserted += res.upserted;
      }
    }

    // Ensure schema + updatedAt metadata are initialized even when snapshot character rows are 0
    if (totalUpserted === 0) {
      store.upsertBuilds([]);
    }

    const stats = store.getStats();
    store.close();

    let gzipPath = null;
    if (opts.gzip) {
      gzipPath = `${dbPath}.gz`;
      writeGzipAtomic(dbPath, gzipPath);
    }

    console.log(
      JSON.stringify(
        {
          ok: true,
          reachable: true,
          skipped: false,
          league: targets[0]?.leagueName ?? opts.league,
          snapshotName: targets[0]?.snapshotName ?? null,
          leaguesFound: indexState.leagueBuilds.length,
          leaguesSynced: targets.map((t) => ({
            leagueName: t.leagueName,
            leagueUrl: t.leagueUrl,
            snapshotName: t.snapshotName,
            totalCharacters: t.overview?.total ?? 0,
          })),
          buildsUpserted: totalUpserted,
          dbPath,
          gzipPath,
          stats,
          warnings,
        },
        null,
        2,
      ),
    );
  } finally {
    store.close();
  }
}

await main();
