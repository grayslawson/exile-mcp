#!/usr/bin/env node
/**
 * Rate-limited live canary probe for upstream PoE2 endpoints + pricing calibration.
 *
 * Strictly distinguishes Cloudflare/WAF edge protection (HTTP 403 on datacenter IPs —
 * never bypassed, recorded as degraded/warning) from genuine upstream API breaking changes
 * (HTTP 200 schema regressions, shrunk Trade2 stats catalog, 404/410/5xx, or non-Cloudflare
 * JSON API errors).
 */
import { appendFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

export const DEFAULT_MIN_TRADE2_STATS = 1000;
const REQUEST_GAP_MS = 1200;
const TIMEOUT_MS = 15_000;

const CHALLENGE_BODY_RE =
  /just a moment|attention required!?\s*\|\s*cloudflare|cdn-cgi\/challenge-platform|cf-browser-verification|cf-turnstile|verify you are human|checking your browser before accessing/i;

const WAF_403_BODY_RE =
  /\berror code:\s*10(?:0\d|1\d|20)\b|you have been blocked|cloudflare ray id|\baccess denied\b/i;

const HTML_BODY_RE = /^\s*<!doctype\s+html|^\s*<html/i;

function getHeader(headers, name) {
  if (!headers) return null;
  if (typeof headers.get === "function") {
    const v = headers.get(name);
    return typeof v === "string" && v.trim() ? v.trim() : null;
  }
  const target = name.toLowerCase();
  for (const [k, v] of Object.entries(headers)) {
    if (k.toLowerCase() === target && typeof v === "string" && v.trim()) {
      return v.trim();
    }
  }
  return null;
}

function isJsonApiErrorBody(bodyText) {
  const trimmed = String(bodyText ?? "").trim();
  if (!trimmed.startsWith("{")) return false;
  try {
    const parsed = JSON.parse(trimmed);
    return Boolean(parsed && typeof parsed === "object" && !Array.isArray(parsed) && "error" in parsed);
  } catch {
    return false;
  }
}

/**
 * Mirrors `src/net/cloudflare.ts` `classifyCloudflareBlock` so the canary script
 * can be imported and unit-tested directly without requiring a rebuilt `dist/`.
 */
export function classifyEdgeBlock(status, headers, bodyText = "") {
  const cfMitigated = getHeader(headers, "cf-mitigated");
  const server = getHeader(headers, "server");
  const cfRay = getHeader(headers, "cf-ray");
  const contentType = getHeader(headers, "content-type");

  if (cfMitigated && cfMitigated.toLowerCase().includes("challenge")) {
    return { blocked: true, reason: "cf_mitigated", server, cfRay, cfMitigated, contentType };
  }
  if (CHALLENGE_BODY_RE.test(bodyText)) {
    return { blocked: true, reason: "challenge_body", server, cfRay, cfMitigated, contentType };
  }

  const isCloudflareServer = Boolean(server && server.toLowerCase().includes("cloudflare")) || Boolean(cfRay);
  const looksHtml = Boolean(contentType && contentType.toLowerCase().includes("text/html")) || HTML_BODY_RE.test(bodyText);

  if ((status === 403 || status === 503) && isCloudflareServer && looksHtml) {
    return { blocked: true, reason: "cloudflare_html", server, cfRay, cfMitigated, contentType };
  }

  if (status === 403 && isCloudflareServer) {
    if (WAF_403_BODY_RE.test(bodyText) || !isJsonApiErrorBody(bodyText)) {
      return { blocked: true, reason: "cloudflare_waf_403", server, cfRay, cfMitigated, contentType };
    }
  }

  return { blocked: false, reason: null, server, cfRay, cfMitigated, contentType };
}

/**
 * Returns true for HTTP 403 responses served through Cloudflare (`server: cloudflare`
 * or `cf-ray`) on public, unauthenticated Trade2 metadata endpoints
 * (`/api/trade2/data/leagues`, `/api/trade2/data/stats`).
 *
 * Unlike authenticated APIs, these public read-only endpoints never require OAuth,
 * so a Cloudflare-fronted JSON 403 (e.g. `{"error":{"code":3,"message":"Forbidden"}}`)
 * on a CI datacenter IP is an edge/WAF/IP refusal rather than a breaking schema change.
 * Non-Cloudflare 403s, 404/410/5xx, and HTTP 200 schema regressions still fail.
 */
export function isCloudflareFronted403(status, edge) {
  if (status !== 403) return false;
  const hasCfServer = Boolean(edge?.server && edge.server.toLowerCase().includes("cloudflare"));
  return hasCfServer || Boolean(edge?.cfRay);
}

function sanitizeDetail(raw, maxLen = 120) {
  const cleaned = String(raw ?? "")
    .replace(/[\r\n\t\x00-\x1f\x7f]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (!cleaned) return null;
  return cleaned.length > maxLen ? `${cleaned.slice(0, maxLen - 3)}...` : cleaned;
}

function extractSafeErrorDetail(json) {
  if (!json || typeof json !== "object" || Array.isArray(json)) return null;
  const err = json.error;
  if (typeof err === "string") {
    return sanitizeDetail(err);
  }
  if (err && typeof err === "object" && !Array.isArray(err)) {
    const parts = [];
    if (typeof err.code === "number" || typeof err.code === "string") {
      const code = sanitizeDetail(String(err.code), 32);
      if (code) parts.push(`code=${code}`);
    }
    if (typeof err.message === "string") {
      const message = sanitizeDetail(err.message, 120);
      if (message) parts.push(message);
    }
    if (parts.length > 0) return parts.join(": ");
  }
  return null;
}

function formatEdgeDiagnostic(edge, errorDetail = null) {
  const parts = [];
  if (edge.reason) parts.push(`reason=${edge.reason}`);
  if (edge.server) parts.push(`server=${edge.server}`);
  if (edge.cfRay) parts.push(`cf-ray=${edge.cfRay}`);
  if (errorDetail) parts.push(`error=${errorDetail}`);
  return parts.length > 0 ? parts.join(", ") : "upstream edge protection";
}

function edgeMetadata(edge) {
  return {
    ...(edge.reason ? { edgeBlockReason: edge.reason } : {}),
    ...(edge.server ? { server: edge.server } : {}),
    ...(edge.cfRay ? { cfRay: edge.cfRay } : {}),
    ...(edge.cfMitigated ? { cfMitigated: edge.cfMitigated } : {}),
    ...(edge.contentType ? { contentType: edge.contentType } : {}),
  };
}

export async function runLiveCanary({
  defaultLeague,
  userAgent,
  loadPricingFixtures,
  runPricingBacktest,
  fetchImpl = globalThis.fetch,
  sleepImpl = (ms) => new Promise((r) => setTimeout(r, ms)),
  nowImpl = () => new Date(),
  requestGapMs = REQUEST_GAP_MS,
  timeoutMs = TIMEOUT_MS,
  minTrade2Stats = DEFAULT_MIN_TRADE2_STATS,
  runner = null,
  classifyCloudflareBlockFn = null,
}) {
  const classify = (status, headers, bodyText) =>
    classifyCloudflareBlockFn
      ? classifyCloudflareBlockFn({ status, headers }, bodyText)
      : classifyEdgeBlock(status, headers, bodyText);

  async function fetchJson(url) {
    const res = await fetchImpl(url, {
      headers: { "user-agent": userAgent, accept: "application/json" },
      signal: AbortSignal.timeout(timeoutMs),
    });
    const text = await res.text();
    let json = null;
    try {
      json = JSON.parse(text);
    } catch {
      json = null;
    }
    const edge = res.ok ? { blocked: false, reason: null, server: null, cfRay: null, cfMitigated: null, contentType: null } : classify(res.status, res.headers, text);
    const errorDetail = res.ok ? null : extractSafeErrorDetail(json);
    return { ok: res.ok, status: res.status, json, bytes: text.length, headers: res.headers, edge, errorDetail };
  }

  const checks = [];
  const failures = [];
  const warnings = [];
  let liveDivineEx = null;
  let poe2ScoutLeaguesOk = false;

  // 1. poe2scout leagues + currency sample
  try {
    const lRes = await fetchJson("https://api.poe2scout.com/poe2/Leagues");
    if (!lRes.ok || !Array.isArray(lRes.json)) {
      failures.push(`poe2scout /poe2/Leagues returned HTTP ${lRes.status} or unexpected payload`);
      checks.push({ service: "poe2scout_leagues", ok: false, status: lRes.status });
    } else {
      const leagueNames = lRes.json
        .map((l) => String(l?.value ?? l?.Value ?? l?.name ?? l?.Name ?? l ?? ""))
        .filter(Boolean);
      const hasDefault = leagueNames.some((n) => n.toLowerCase() === defaultLeague.toLowerCase());
      poe2ScoutLeaguesOk = leagueNames.length > 0;
      checks.push({
        service: "poe2scout_leagues",
        ok: leagueNames.length > 0,
        status: lRes.status,
        leagueCount: leagueNames.length,
        hasDefaultLeague: hasDefault,
        sampleLeagues: leagueNames.slice(0, 6),
      });
      if (!hasDefault) {
        warnings.push(
          `poe2scout leagues did not list default league "${defaultLeague}" (got: ${leagueNames.slice(0, 5).join(", ")})`,
        );
      }
    }
  } catch (err) {
    failures.push(`poe2scout leagues error: ${err instanceof Error ? err.message : String(err)}`);
    checks.push({ service: "poe2scout_leagues", ok: false, error: String(err) });
  }

  await sleepImpl(requestGapMs);

  try {
    const cUrl = new URL(
      `https://api.poe2scout.com/poe2/Leagues/${encodeURIComponent(defaultLeague)}/Currencies/ByCategory`,
    );
    cUrl.searchParams.set("category", "currency");
    cUrl.searchParams.set("page", "1");
    cUrl.searchParams.set("perPage", "250");
    cUrl.searchParams.set("referenceCurrency", "exalted");
    const cRes = await fetchJson(cUrl.toString());
    const items = Array.isArray(cRes.json)
      ? cRes.json
      : Array.isArray(cRes.json?.Items)
        ? cRes.json.Items
        : Array.isArray(cRes.json?.items)
          ? cRes.json.items
          : [];
    const divRow = items.find(
      (r) => String(r?.Text ?? r?.text ?? r?.Name ?? r?.name ?? "").toLowerCase() === "divine orb",
    );
    const rawDiv = Number(divRow?.CurrentPrice ?? divRow?.currentPrice ?? divRow?.Price ?? divRow?.price);
    if (Number.isFinite(rawDiv) && rawDiv > 0) liveDivineEx = Math.round(rawDiv * 100) / 100;
    const ok = cRes.ok && items.length > 0;
    checks.push({
      service: "poe2scout_currency",
      ok,
      status: cRes.status,
      itemCount: items.length,
      liveDivineInExalted: liveDivineEx,
    });
    if (!ok) {
      failures.push(`poe2scout currency probe failed: HTTP ${cRes.status}, items=${items.length}`);
    }
  } catch (err) {
    failures.push(`poe2scout currency error: ${err instanceof Error ? err.message : String(err)}`);
    checks.push({ service: "poe2scout_currency", ok: false, error: String(err) });
  }

  await sleepImpl(requestGapMs);

  // 2. poe.ninja build-index-state (honest client; never bypass Cloudflare 403)
  try {
    const nRes = await fetchJson("https://poe.ninja/poe2/api/data/build-index-state");
    if (nRes.status === 403) {
      const diag = formatEdgeDiagnostic(nRes.edge);
      warnings.push(`poe.ninja build-index-state returned HTTP 403 (${diag}; not bypassed)`);
      checks.push({
        service: "poe_ninja_index",
        ok: true,
        degraded: true,
        edgeBlocked: nRes.edge.blocked,
        status: 403,
        ...edgeMetadata(nRes.edge),
      });
    } else {
      const leagues = Array.isArray(nRes.json?.leagueBuilds) ? nRes.json.leagueBuilds : [];
      const ok = nRes.ok && leagues.length > 0;
      const leagueNames = leagues.map((l) => String(l?.leagueName ?? "")).filter(Boolean);
      checks.push({
        service: "poe_ninja_index",
        ok,
        status: nRes.status,
        leagueCount: leagues.length,
        hasDefaultLeague: leagueNames.some((n) => n.toLowerCase() === defaultLeague.toLowerCase()),
        sampleLeagues: leagueNames.slice(0, 6),
      });
      if (!ok) {
        failures.push(`poe.ninja build-index-state failed: HTTP ${nRes.status}, leagueCount=${leagues.length}`);
      }
    }
  } catch (err) {
    failures.push(`poe.ninja error: ${err instanceof Error ? err.message : String(err)}`);
    checks.push({ service: "poe_ninja_index", ok: false, error: String(err) });
  }

  await sleepImpl(requestGapMs);

  // 3. Trade2 /api/trade2/data/leagues
  try {
    const tLeaguesRes = await fetchJson("https://www.pathofexile.com/api/trade2/data/leagues");
    const isEdgeRefusal = tLeaguesRes.edge.blocked || isCloudflareFronted403(tLeaguesRes.status, tLeaguesRes.edge);
    if (isEdgeRefusal) {
      const effectiveEdge = tLeaguesRes.edge.reason
        ? tLeaguesRes.edge
        : { ...tLeaguesRes.edge, reason: "cloudflare_json_403" };
      const diag = formatEdgeDiagnostic(effectiveEdge, tLeaguesRes.errorDetail);
      const fallbackNote = poe2ScoutLeaguesOk ? "; poe2scout_leagues cross-check OK" : "";
      warnings.push(
        `Trade2 /api/trade2/data/leagues returned HTTP ${tLeaguesRes.status} (${diag}; not bypassed${fallbackNote})`,
      );
      checks.push({
        service: "trade2_leagues",
        ok: true,
        degraded: true,
        edgeBlocked: tLeaguesRes.edge.blocked,
        status: tLeaguesRes.status,
        ...edgeMetadata(effectiveEdge),
        ...(tLeaguesRes.errorDetail ? { errorDetail: tLeaguesRes.errorDetail } : {}),
      });
    } else {
      const rows = Array.isArray(tLeaguesRes.json?.result) ? tLeaguesRes.json.result : [];
      const ids = rows.map((r) => String(r?.id ?? "")).filter(Boolean);
      const hasDefault = ids.some((n) => n.toLowerCase() === defaultLeague.toLowerCase());
      const ok = tLeaguesRes.ok && rows.length > 0;
      checks.push({
        service: "trade2_leagues",
        ok,
        status: tLeaguesRes.status,
        leagueCount: rows.length,
        hasDefaultLeague: hasDefault,
        sampleLeagues: ids.slice(0, 6),
        ...(!ok ? edgeMetadata(tLeaguesRes.edge) : {}),
        ...(!ok && tLeaguesRes.errorDetail ? { errorDetail: tLeaguesRes.errorDetail } : {}),
      });
      if (!ok) {
        const errSuffix = tLeaguesRes.errorDetail ? ` (${tLeaguesRes.errorDetail})` : "";
        failures.push(`Trade2 /api/trade2/data/leagues failed: HTTP ${tLeaguesRes.status}, count=${rows.length}${errSuffix}`);
      } else if (!hasDefault) {
        warnings.push(
          `Trade2 leagues did not include default league "${defaultLeague}" (got: ${ids.slice(0, 5).join(", ")})`,
        );
      }
    }
  } catch (err) {
    failures.push(`Trade2 leagues error: ${err instanceof Error ? err.message : String(err)}`);
    checks.push({ service: "trade2_leagues", ok: false, error: String(err) });
  }

  await sleepImpl(requestGapMs);

  // 4. Trade2 /api/trade2/data/stats
  try {
    const tStatsRes = await fetchJson("https://www.pathofexile.com/api/trade2/data/stats");
    const isEdgeRefusal = tStatsRes.edge.blocked || isCloudflareFronted403(tStatsRes.status, tStatsRes.edge);
    if (isEdgeRefusal) {
      const effectiveEdge = tStatsRes.edge.reason
        ? tStatsRes.edge
        : { ...tStatsRes.edge, reason: "cloudflare_json_403" };
      const diag = formatEdgeDiagnostic(effectiveEdge, tStatsRes.errorDetail);
      warnings.push(
        `Trade2 /api/trade2/data/stats returned HTTP ${tStatsRes.status} (${diag}; not bypassed)`,
      );
      checks.push({
        service: "trade2_stats",
        ok: true,
        degraded: true,
        edgeBlocked: tStatsRes.edge.blocked,
        status: tStatsRes.status,
        minExpected: minTrade2Stats,
        ...edgeMetadata(effectiveEdge),
        ...(tStatsRes.errorDetail ? { errorDetail: tStatsRes.errorDetail } : {}),
      });
    } else {
      const groups = Array.isArray(tStatsRes.json?.result) ? tStatsRes.json.result : [];
      let statCount = 0;
      for (const g of groups) {
        if (Array.isArray(g?.entries)) statCount += g.entries.length;
      }
      const ok = tStatsRes.ok && statCount >= minTrade2Stats;
      checks.push({
        service: "trade2_stats",
        ok,
        status: tStatsRes.status,
        groupCount: groups.length,
        statCount,
        minExpected: minTrade2Stats,
        ...(!ok ? edgeMetadata(tStatsRes.edge) : {}),
        ...(!ok && tStatsRes.errorDetail ? { errorDetail: tStatsRes.errorDetail } : {}),
      });
      if (!ok) {
        const errSuffix = tStatsRes.errorDetail ? ` (${tStatsRes.errorDetail})` : "";
        failures.push(
          `Trade2 /api/trade2/data/stats failed or shrank unexpectedly: HTTP ${tStatsRes.status}, statCount=${statCount} (< ${minTrade2Stats})${errSuffix}`,
        );
      }
    }
  } catch (err) {
    failures.push(`Trade2 stats error: ${err instanceof Error ? err.message : String(err)}`);
    checks.push({ service: "trade2_stats", ok: false, error: String(err) });
  }

  // 5. estimate_vs_live pricing calibration rows
  const baseFixtures = loadPricingFixtures();
  const backtest = runPricingBacktest(
    liveDivineEx
      ? { fixtures: baseFixtures, liveDivineInExalted: liveDivineEx }
      : { fixtures: baseFixtures },
  );
  const estimate_vs_live = backtest.rows.map((r) => ({
    id: r.id,
    category: r.category,
    divineInExalted: r.divineInExalted,
    estimateMinEx: r.estimatedMinEx,
    estimateMaxEx: r.estimatedMaxEx,
    estimateMidEx: r.predictedMidEx,
    referenceMidEx: r.observedMidEx,
    rangeHit: r.rangeHit,
    signedRatio: r.signedRatio,
  }));

  const status = failures.length > 0 ? "fail" : warnings.length > 0 ? "warn" : "ok";
  return {
    checkedAt: nowImpl().toISOString(),
    defaultLeague,
    liveDivineInExalted: liveDivineEx,
    ...(runner ? { runner } : {}),
    status,
    failures,
    warnings,
    checks,
    pricingCalibrationSummary: {
      fixtureCount: backtest.fixtureCount,
      rangeHitRate: backtest.rangeHitRate,
      strictOverlapRate: backtest.strictOverlapRate,
      medianAbsPctError: backtest.medianAbsPctError,
      tierOrderSpearman: backtest.tierOrderSpearman,
    },
    estimate_vs_live,
  };
}

export function formatCanaryMarkdown(report) {
  const runnerParts = [];
  if (report.runner?.os) runnerParts.push(report.runner.os);
  if (report.runner?.arch) runnerParts.push(report.runner.arch);
  if (report.runner?.runId) runnerParts.push(`run ${report.runner.runId}`);

  const lines = [
    `### Nightly Live Canary — \`${report.status.toUpperCase()}\``,
    ``,
    `- **Checked:** \`${report.checkedAt}\``,
    `- **Default league:** \`${report.defaultLeague}\``,
    ...(runnerParts.length ? [`- **Runner:** \`${runnerParts.join(" / ")}\``] : []),
    `- **Live Divine Orb rate:** ${report.liveDivineInExalted ? `\`${report.liveDivineInExalted} ex\`` : "_unavailable (fixture defaults used)_"}`,
    `- **Pricing calibration (\`estimate_vs_live\`):** ${report.pricingCalibrationSummary.fixtureCount} rows, range hit \`${(report.pricingCalibrationSummary.rangeHitRate * 100).toFixed(1)}%\`, Spearman \`${report.pricingCalibrationSummary.tierOrderSpearman.toFixed(3)}\``,
    ``,
    ...(report.failures.length ? [`#### Failures\n${report.failures.map((f) => `- ${f}`).join("\n")}\n`] : []),
    ...(report.warnings.length ? [`#### Warnings\n${report.warnings.map((w) => `- ${w}`).join("\n")}\n`] : []),
    `#### Upstream Checks`,
    `| Service | OK | Status | Detail |`,
    `|---|---|---|---|`,
    ...report.checks.map((c) => {
      let detail = "-";
      if (c.statCount != null) {
        detail = `stats=${c.statCount}, groups=${c.groupCount}`;
      } else if (c.leagueCount != null) {
        detail = `leagues=${c.leagueCount}, default=${c.hasDefaultLeague ?? "?"}`;
      } else if (c.itemCount != null) {
        detail = `items=${c.itemCount}, div=${c.liveDivineInExalted ?? "n/a"}`;
      } else if (c.error) {
        detail = c.error;
      } else if (c.edgeBlocked) {
        const meta = [];
        if (c.edgeBlockReason) meta.push(c.edgeBlockReason);
        if (c.cfRay) meta.push(`cf-ray=${c.cfRay}`);
        if (c.errorDetail) meta.push(c.errorDetail);
        detail = `degraded/edge-blocked (${meta.join(", ") || "WAF"})`;
      } else if (c.degraded) {
        const meta = [];
        if (c.edgeBlockReason) meta.push(c.edgeBlockReason);
        if (c.cfRay) meta.push(`cf-ray=${c.cfRay}`);
        if (c.errorDetail) meta.push(c.errorDetail);
        detail = meta.length ? `degraded/edge-protected (${meta.join(", ")})` : "degraded/edge-protected";
      }
      return `| \`${c.service}\` | ${c.ok ? "yes" : "no"} | ${c.status ?? "err"} | ${detail} |`;
    }),
  ];
  return `${lines.join("\n")}\n`;
}

async function main() {
  const [{ DEFAULT_POE2_LEAGUE }, { loadPricingFixtures, runPricingBacktest }, { EXILE_MCP_USER_AGENT }, { classifyCloudflareBlock }] =
    await Promise.all([
      import("../dist/trade/url.js"),
      import("../dist/economy/calibration.js"),
      import("../dist/net/userAgent.js"),
      import("../dist/net/cloudflare.js"),
    ]);

  const runner =
    process.env.GITHUB_RUN_ID || process.env.RUNNER_OS || process.env.RUNNER_ARCH
      ? {
          ...(process.env.RUNNER_OS ? { os: process.env.RUNNER_OS } : {}),
          ...(process.env.RUNNER_ARCH ? { arch: process.env.RUNNER_ARCH } : {}),
          ...(process.env.GITHUB_RUN_ID ? { runId: process.env.GITHUB_RUN_ID } : {}),
        }
      : null;

  const report = await runLiveCanary({
    defaultLeague: DEFAULT_POE2_LEAGUE,
    userAgent: EXILE_MCP_USER_AGENT,
    loadPricingFixtures,
    runPricingBacktest,
    runner,
    classifyCloudflareBlockFn: classifyCloudflareBlock,
  });

  const markdown = formatCanaryMarkdown(report);
  writeFileSync("canary-report.json", `${JSON.stringify(report, null, 2)}\n`, "utf8");
  writeFileSync("canary-summary.md", markdown, "utf8");

  if (process.env.GITHUB_OUTPUT) {
    appendFileSync(process.env.GITHUB_OUTPUT, `has_failure=${report.failures.length > 0}\n`);
    appendFileSync(process.env.GITHUB_OUTPUT, `status=${report.status}\n`);
  }
  if (process.env.GITHUB_STEP_SUMMARY) {
    appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${markdown}\n`);
  }
  console.log(markdown);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  await main();
}
