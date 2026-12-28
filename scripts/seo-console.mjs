#!/usr/bin/env node
/**
 * Zero-dependency SEO Console & IndexNow CLI for exilemcp.com.
 *
 * Subcommands:
 *   indexnow [--sitemap <path>] [--url <url>] [--dry-run]
 *   sitemap [--dry-run]
 *   inspect <url> [--dry-run]
 *   stats [--days 28] [--limit 20] [--dry-run]
 *   submit-bing [--sitemap <path>] [--url <url>] [--dry-run]
 *
 * Environment variables:
 *   GSC_SERVICE_ACCOUNT_JSON  Raw Google service account JSON string
 *   GSC_SERVICE_ACCOUNT_FILE  Path to Google service account JSON key file
 *   GSC_SITE_URL              Search Console property (default: sc-domain:exilemcp.com)
 *   BING_WEBMASTER_API_KEY    Bing Webmaster Tools API key
 *   INDEXNOW_KEY              IndexNow verification key (default: 4e7a9c2f8b1d6053a4e8c1f92d7b5a06)
 */

import { createSign, randomBytes } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

export const DEFAULT_GSC_OAUTH_CLIENT_PATH = join(homedir(), ".exile-mcp", "gsc-oauth-client.json");
export const DEFAULT_GSC_OAUTH_TOKEN_PATH = join(homedir(), ".exile-mcp", "gsc-oauth-token.json");
export const DEFAULT_BING_API_KEY_PATH = join(homedir(), ".exile-mcp", "bing-api-key.txt");

export const DEFAULT_HOST = "exilemcp.com";
export const DEFAULT_SITE_ORIGIN = `https://${DEFAULT_HOST}`;
export const DEFAULT_GSC_SITE_URL = `sc-domain:${DEFAULT_HOST}`;
export const DEFAULT_SITEMAP_INDEX_URL = `${DEFAULT_SITE_ORIGIN}/sitemap-index.xml`;
export const DEFAULT_SITEMAP_PATH = "website/dist/sitemap-0.xml";
export const DEFAULT_INDEXNOW_KEY = "4e7a9c2f8b1d6053a4e8c1f92d7b5a06";
export const INDEXNOW_ENDPOINT = "https://api.indexnow.org/indexnow";
export const GOOGLE_OAUTH_TOKEN_URL = "https://oauth2.googleapis.com/token";
export const GOOGLE_WEBMASTERS_SCOPE = "https://www.googleapis.com/auth/webmasters";
export const GSC_API_BASE = "https://www.googleapis.com/webmasters/v3";
export const GSC_INSPECT_URL = "https://searchconsole.googleapis.com/v1/urlInspection/index:inspect";
export const BING_API_BASE = "https://ssl.bing.com/webmaster/api.svc/json";
export const BING_BATCH_LIMIT = 500;
export const INDEXNOW_BATCH_LIMIT = 10_000;

function base64UrlEncode(input) {
  const buf = Buffer.isBuffer(input) ? input : Buffer.from(input, "utf8");
  return buf.toString("base64").replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

function decodeXmlEntities(text) {
  return text
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'");
}

function normalizeBingSiteUrl(siteUrl) {
  if (!siteUrl) return `${DEFAULT_SITE_ORIGIN}/`;
  if (siteUrl.startsWith("sc-domain:")) {
    const domain = siteUrl.slice("sc-domain:".length).trim().replace(/\/+$/g, "");
    return `https://${domain || DEFAULT_HOST}/`;
  }
  const trimmed = siteUrl.trim();
  return trimmed.endsWith("/") ? trimmed : `${trimmed}/`;
}

function normalizeHost(siteUrl) {
  if (!siteUrl) return DEFAULT_HOST;
  if (siteUrl.startsWith("sc-domain:")) {
    return siteUrl.slice("sc-domain:".length).trim().replace(/\/+$/g, "") || DEFAULT_HOST;
  }
  try {
    return new URL(siteUrl).hostname || DEFAULT_HOST;
  } catch {
    return DEFAULT_HOST;
  }
}

function chunkArray(items, size) {
  const chunks = [];
  for (let i = 0; i < items.length; i += size) {
    chunks.push(items.slice(i, i + size));
  }
  return chunks;
}

function formatUtcDate(date) {
  return date.toISOString().slice(0, 10);
}

/**
 * Parse unique `<loc>...</loc>` URLs from a sitemap XML string.
 * @param {string} xml
 * @returns {string[]}
 */
export function parseSitemapUrls(xml) {
  if (typeof xml !== "string" || !xml.trim()) return [];
  const seen = new Set();
  const urls = [];
  const locRegex = /<loc\b[^>]*>([\s\S]*?)<\/loc>/gi;
  let match;
  while ((match = locRegex.exec(xml)) !== null) {
    const raw = decodeXmlEntities(match[1].trim());
    if (!raw || seen.has(raw)) continue;
    seen.add(raw);
    urls.push(raw);
  }
  return urls;
}

/**
 * Build a spec-compliant IndexNow submission payload.
 * @param {string[]} urls
 * @param {{ host?: string, key?: string, keyLocation?: string }} [options]
 * @returns {{ host: string, key: string, keyLocation: string, urlList: string[] }}
 */
export function buildIndexNowPayload(urls, options = {}) {
  const host = (options.host || DEFAULT_HOST).trim();
  const key = (options.key || DEFAULT_INDEXNOW_KEY).trim();
  if (!/^[a-zA-Z0-9-]{8,128}$/.test(key)) {
    throw new Error(`Invalid IndexNow key "${key}": must be 8-128 characters matching [a-zA-Z0-9-].`);
  }
  const seen = new Set();
  const urlList = [];
  for (const url of urls || []) {
    const trimmed = String(url || "").trim();
    if (!trimmed || seen.has(trimmed)) continue;
    seen.add(trimmed);
    urlList.push(trimmed);
  }
  if (urlList.length === 0) {
    throw new Error("IndexNow payload requires at least one URL.");
  }
  const keyLocation = options.keyLocation || `https://${host}/${key}.txt`;
  return { host, key, keyLocation, urlList };
}

/**
 * Mint an RS256-signed Google OAuth2 Service Account JWT using node:crypto.
 * @param {{ client_email: string, private_key: string, token_uri?: string }} credentials
 * @param {{ scope?: string, nowSeconds?: number, expiresInSeconds?: number, audience?: string }} [options]
 * @returns {string}
 */
export function createGoogleServiceAccountJwt(credentials, options = {}) {
  if (!credentials || typeof credentials !== "object") {
    throw new Error("Google service account credentials must be an object.");
  }
  const clientEmail = credentials.client_email;
  const privateKey = credentials.private_key;
  if (!clientEmail || typeof clientEmail !== "string") {
    throw new Error("Google service account JSON is missing client_email.");
  }
  if (!privateKey || typeof privateKey !== "string") {
    throw new Error("Google service account JSON is missing private_key.");
  }
  const audience = options.audience || credentials.token_uri || GOOGLE_OAUTH_TOKEN_URL;
  const scope = options.scope || GOOGLE_WEBMASTERS_SCOPE;
  const iat = Math.floor(options.nowSeconds ?? Date.now() / 1000);
  const exp = iat + (options.expiresInSeconds ?? 3600);

  const header = base64UrlEncode(JSON.stringify({ alg: "RS256", typ: "JWT" }));
  const payload = base64UrlEncode(
    JSON.stringify({
      iss: clientEmail,
      scope,
      aud: audience,
      iat,
      exp,
    }),
  );
  const signingInput = `${header}.${payload}`;
  const signer = createSign("RSA-SHA256");
  signer.update(signingInput);
  signer.end();
  const signature = base64UrlEncode(signer.sign(privateKey));
  return `${signingInput}.${signature}`;
}

function loadGscCredentials(env, readFileImpl) {
  const rawJson = env.GSC_SERVICE_ACCOUNT_JSON?.trim();
  if (rawJson) {
    return JSON.parse(rawJson);
  }
  const filePath = env.GSC_SERVICE_ACCOUNT_FILE?.trim();
  if (filePath) {
    const contents = readFileImpl(filePath, "utf8");
    return JSON.parse(contents);
  }
  const oauthTokenPath = env.GSC_OAUTH_TOKEN_FILE?.trim() || DEFAULT_GSC_OAUTH_TOKEN_PATH;
  if (oauthTokenPath && existsSync(oauthTokenPath)) {
    try {
      const parsed = JSON.parse(readFileImpl(oauthTokenPath, "utf8"));
      if (parsed?.refresh_token && parsed?.client_id && parsed?.client_secret) {
        return { type: "oauth_refresh", ...parsed };
      }
    } catch {
      // ignore unreadable token file
    }
  }
  return null;
}

async function fetchGoogleAccessToken(credentials, { fetchImpl, nowImpl }) {
  const tokenUrl = credentials.token_uri || GOOGLE_OAUTH_TOKEN_URL;
  const body =
    credentials.type === "oauth_refresh"
      ? new URLSearchParams({
          grant_type: "refresh_token",
          client_id: credentials.client_id,
          client_secret: credentials.client_secret,
          refresh_token: credentials.refresh_token,
        })
      : new URLSearchParams({
          grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer",
          assertion: createGoogleServiceAccountJwt(credentials, {
            audience: tokenUrl,
            nowSeconds: Math.floor(nowImpl().getTime() / 1000),
          }),
        });
  const res = await fetchImpl(tokenUrl, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: body.toString(),
  });
  if (!res.ok) {
    const text = await res.text();
    throw new Error(`Google OAuth2 token exchange failed (HTTP ${res.status}): ${text.slice(0, 300)}`);
  }
  const data = await res.json();
  if (!data?.access_token) {
    throw new Error("Google OAuth2 token response did not include access_token.");
  }
  return data.access_token;
}

function parseCliArgs(argv) {
  const command = argv[0] || "";
  const positionals = [];
  const flags = {
    sitemap: DEFAULT_SITEMAP_PATH,
    url: undefined,
    client: undefined,
    token: undefined,
    days: 28,
    limit: 20,
    dryRun: false,
  };

  for (let i = 1; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--dry-run") {
      flags.dryRun = true;
    } else if (arg === "--client" && i + 1 < argv.length) {
      flags.client = argv[++i];
    } else if (arg.startsWith("--client=")) {
      flags.client = arg.slice("--client=".length);
    } else if (arg === "--token" && i + 1 < argv.length) {
      flags.token = argv[++i];
    } else if (arg.startsWith("--token=")) {
      flags.token = arg.slice("--token=".length);
    } else if (arg === "--sitemap" && i + 1 < argv.length) {
      flags.sitemap = argv[++i];
    } else if (arg.startsWith("--sitemap=")) {
      flags.sitemap = arg.slice("--sitemap=".length);
    } else if (arg === "--url" && i + 1 < argv.length) {
      flags.url = argv[++i];
    } else if (arg.startsWith("--url=")) {
      flags.url = arg.slice("--url=".length);
    } else if (arg === "--days" && i + 1 < argv.length) {
      flags.days = Number.parseInt(argv[++i], 10);
    } else if (arg.startsWith("--days=")) {
      flags.days = Number.parseInt(arg.slice("--days=".length), 10);
    } else if (arg === "--limit" && i + 1 < argv.length) {
      flags.limit = Number.parseInt(argv[++i], 10);
    } else if (arg.startsWith("--limit=")) {
      flags.limit = Number.parseInt(arg.slice("--limit=".length), 10);
    } else if (arg === "--help" || arg === "-h") {
      flags.help = true;
    } else if (arg.startsWith("--")) {
      throw new Error(`Unknown flag: ${arg}`);
    } else {
      positionals.push(arg);
    }
  }

  if (!Number.isFinite(flags.days) || flags.days < 1) {
    throw new Error(`Invalid --days value: ${flags.days}`);
  }
  if (!Number.isFinite(flags.limit) || flags.limit < 1) {
    throw new Error(`Invalid --limit value: ${flags.limit}`);
  }

  return { command, positionals, flags };
}

function resolveTargetUrls(flags, readFileImpl) {
  if (flags.url) {
    return [flags.url.trim()];
  }
  const xml = readFileImpl(flags.sitemap, "utf8");
  return parseSitemapUrls(xml);
}

function formatUsage() {
  return [
    "Usage: node scripts/seo-console.mjs <command> [options]",
    "",
    "Commands:",
    "  indexnow [--sitemap <path>] [--url <url>] [--dry-run]",
    "  sitemap [--dry-run]",
    "  inspect <url> [--dry-run]",
    "  stats [--days 28] [--limit 20] [--dry-run]",
    "  submit-bing [--sitemap <path>] [--url <url>] [--dry-run]",
  ].join("\n");
}

function parseBingDate(raw) {
  if (!raw || typeof raw !== "string") return raw ?? null;
  const match = /\/Date\((-?\d+)/.exec(raw);
  if (!match) return raw;
  return new Date(Number(match[1])).toISOString();
}

/**
 * Execute the SEO console CLI command.
 * @param {string[]} argv
 * @param {{
 *   env?: Record<string, string | undefined>,
 *   fetchImpl?: typeof fetch,
 *   readFileImpl?: (path: string, encoding: BufferEncoding) => string,
 *   nowImpl?: () => Date,
 *   log?: (line: string) => void,
 *   error?: (line: string) => void,
 * }} [deps]
 */
export async function runSeoConsole(argv = [], deps = {}) {
  const env = deps.env ?? process.env;
  const fetchImpl = deps.fetchImpl ?? globalThis.fetch;
  const readFileImpl = deps.readFileImpl ?? ((p, enc) => readFileSync(p, enc));
  const nowImpl = deps.nowImpl ?? (() => new Date());
  const log = deps.log ?? ((line) => console.log(line));
  const error = deps.error ?? ((line) => console.error(line));

  const { command, positionals, flags } = parseCliArgs(argv);
  if (!command || command === "--help" || command === "-h" || flags.help) {
    log(formatUsage());
    return { ok: true, command: "help" };
  }

  const gscSiteUrl = env.GSC_SITE_URL?.trim() || DEFAULT_GSC_SITE_URL;
  const host = normalizeHost(gscSiteUrl);
  const bingSiteUrl = normalizeBingSiteUrl(gscSiteUrl);
  let bingApiKey = env.BING_WEBMASTER_API_KEY?.trim() || "";
  if (!bingApiKey && existsSync(DEFAULT_BING_API_KEY_PATH)) {
    try {
      bingApiKey = readFileImpl(DEFAULT_BING_API_KEY_PATH, "utf8").trim();
    } catch {
      // ignore unreadable key file
    }
  }
  const indexNowKey = env.INDEXNOW_KEY?.trim() || DEFAULT_INDEXNOW_KEY;

  if (command === "indexnow") {
    const urls = resolveTargetUrls(flags, readFileImpl);
    const payload = buildIndexNowPayload(urls, { host, key: indexNowKey });
    const batches = chunkArray(payload.urlList, INDEXNOW_BATCH_LIMIT);

    if (flags.dryRun) {
      log(`[dry-run] IndexNow -> POST ${INDEXNOW_ENDPOINT}`);
      log(`[dry-run] host=${payload.host} keyLocation=${payload.keyLocation} urls=${payload.urlList.length} batches=${batches.length}`);
      for (const u of payload.urlList.slice(0, 10)) {
        log(`  - ${u}`);
      }
      if (payload.urlList.length > 10) {
        log(`  ... (+${payload.urlList.length - 10} more)`);
      }
      return { ok: true, command, dryRun: true, payload, batchCount: batches.length };
    }

    const responses = [];
    let ok = true;
    for (const batch of batches) {
      const body = { ...payload, urlList: batch };
      const res = await fetchImpl(INDEXNOW_ENDPOINT, {
        method: "POST",
        headers: { "content-type": "application/json; charset=utf-8" },
        body: JSON.stringify(body),
      });
      const text = await res.text();
      const batchOk = res.status === 200 || res.status === 202;
      if (!batchOk) ok = false;
      responses.push({ status: res.status, count: batch.length, ok: batchOk, body: text.slice(0, 200) });
      log(`IndexNow batch (${batch.length} URLs): HTTP ${res.status}${text ? ` - ${text.slice(0, 120)}` : ""}`);
    }
    return { ok, command, dryRun: false, payload, responses };
  }

  if (command === "submit-bing") {
    const urls = resolveTargetUrls(flags, readFileImpl);
    if (urls.length === 0) {
      throw new Error("Bing SubmitUrlBatch requires at least one URL.");
    }
    const batches = chunkArray(urls, BING_BATCH_LIMIT);
    const endpoint = `${BING_API_BASE}/SubmitUrlBatch?apikey=${encodeURIComponent(bingApiKey || "<BING_WEBMASTER_API_KEY>")}`;

    if (flags.dryRun) {
      log(`[dry-run] Bing SubmitUrlBatch -> POST ${BING_API_BASE}/SubmitUrlBatch?apikey=<redacted>`);
      log(`[dry-run] siteUrl=${bingSiteUrl} urls=${urls.length} batches=${batches.length} (max ${BING_BATCH_LIMIT}/batch)`);
      return { ok: true, command, dryRun: true, siteUrl: bingSiteUrl, urlCount: urls.length, batches };
    }

    if (!bingApiKey) {
      error("Missing BING_WEBMASTER_API_KEY environment variable.");
      return { ok: false, command, error: "missing_bing_api_key" };
    }

    const responses = [];
    let ok = true;
    for (let idx = 0; idx < batches.length; idx += 1) {
      const batch = batches[idx];
      const res = await fetchImpl(endpoint, {
        method: "POST",
        headers: { "content-type": "application/json; charset=utf-8" },
        body: JSON.stringify({ siteUrl: bingSiteUrl, urlList: batch }),
      });
      const text = await res.text();
      if (!res.ok) ok = false;
      responses.push({ batch: idx + 1, status: res.status, count: batch.length, ok: res.ok, body: text.slice(0, 200) });
      log(`Bing SubmitUrlBatch ${idx + 1}/${batches.length} (${batch.length} URLs): HTTP ${res.status}`);
    }
    return { ok, command, dryRun: false, siteUrl: bingSiteUrl, urlCount: urls.length, responses };
  }

  if (command === "sitemap") {
    const feedUrl = flags.url?.trim() || `${DEFAULT_SITE_ORIGIN}/sitemap-index.xml`;
    const gscUrl = `${GSC_API_BASE}/sites/${encodeURIComponent(gscSiteUrl)}/sitemaps/${encodeURIComponent(feedUrl)}`;
    const bingUrl = `${BING_API_BASE}/SubmitFeed?apikey=${encodeURIComponent(bingApiKey || "<BING_WEBMASTER_API_KEY>")}`;

    if (flags.dryRun) {
      log(`[dry-run] GSC -> PUT ${gscUrl}`);
      log(`[dry-run] Bing -> POST ${BING_API_BASE}/SubmitFeed?apikey=<redacted> body=${JSON.stringify({ siteUrl: bingSiteUrl, feedUrl })}`);
      return { ok: true, command, dryRun: true, feedUrl, gscSiteUrl, bingSiteUrl, gscUrl };
    }

    const gscCreds = loadGscCredentials(env, readFileImpl);
    if (!gscCreds && !bingApiKey) {
      error("Configure GSC_SERVICE_ACCOUNT_JSON / GSC_SERVICE_ACCOUNT_FILE and/or BING_WEBMASTER_API_KEY.");
      return { ok: false, command, error: "missing_credentials" };
    }

    const result = { ok: true, command, dryRun: false, feedUrl, gsc: null, bing: null };

    if (gscCreds) {
      const token = await fetchGoogleAccessToken(gscCreds, { fetchImpl, nowImpl });
      const res = await fetchImpl(gscUrl, {
        method: "PUT",
        headers: { authorization: `Bearer ${token}` },
      });
      const text = await res.text();
      result.gsc = { ok: res.ok, status: res.status, body: text.slice(0, 200) };
      if (!res.ok) result.ok = false;
      log(`GSC Submit Sitemap (${feedUrl}): HTTP ${res.status}`);
    } else {
      log("GSC skipped (no GSC_SERVICE_ACCOUNT_JSON / GSC_SERVICE_ACCOUNT_FILE).");
    }

    if (bingApiKey) {
      const res = await fetchImpl(bingUrl, {
        method: "POST",
        headers: { "content-type": "application/json; charset=utf-8" },
        body: JSON.stringify({ siteUrl: bingSiteUrl, feedUrl }),
      });
      const text = await res.text();
      result.bing = { ok: res.ok, status: res.status, body: text.slice(0, 200) };
      if (!res.ok) result.ok = false;
      log(`Bing SubmitFeed (${feedUrl}): HTTP ${res.status}`);
    } else {
      log("Bing skipped (no BING_WEBMASTER_API_KEY).");
    }

    return result;
  }

  if (command === "inspect") {
    const targetUrl = (positionals[0] || flags.url || "").trim();
    if (!targetUrl) {
      throw new Error("inspect requires a target URL: node scripts/seo-console.mjs inspect <url>");
    }
    const bingUrl = `${BING_API_BASE}/GetUrlInfo?apikey=${encodeURIComponent(bingApiKey || "<BING_WEBMASTER_API_KEY>")}&siteUrl=${encodeURIComponent(bingSiteUrl)}&url=${encodeURIComponent(targetUrl)}`;

    if (flags.dryRun) {
      log(`[dry-run] GSC -> POST ${GSC_INSPECT_URL} body=${JSON.stringify({ inspectionUrl: targetUrl, siteUrl: gscSiteUrl })}`);
      log(`[dry-run] Bing -> GET ${BING_API_BASE}/GetUrlInfo?apikey=<redacted>&siteUrl=${encodeURIComponent(bingSiteUrl)}&url=${encodeURIComponent(targetUrl)}`);
      return { ok: true, command, dryRun: true, url: targetUrl, gscSiteUrl, bingSiteUrl };
    }

    const gscCreds = loadGscCredentials(env, readFileImpl);
    if (!gscCreds && !bingApiKey) {
      error("Configure GSC_SERVICE_ACCOUNT_JSON / GSC_SERVICE_ACCOUNT_FILE and/or BING_WEBMASTER_API_KEY.");
      return { ok: false, command, error: "missing_credentials" };
    }

    const result = { ok: true, command, dryRun: false, url: targetUrl, gsc: null, bing: null };

    if (gscCreds) {
      const token = await fetchGoogleAccessToken(gscCreds, { fetchImpl, nowImpl });
      const res = await fetchImpl(GSC_INSPECT_URL, {
        method: "POST",
        headers: {
          authorization: `Bearer ${token}`,
          "content-type": "application/json",
        },
        body: JSON.stringify({ inspectionUrl: targetUrl, siteUrl: gscSiteUrl }),
      });
      if (!res.ok) {
        const text = await res.text();
        result.ok = false;
        result.gsc = { ok: false, status: res.status, body: text.slice(0, 200) };
        log(`GSC Inspect (${targetUrl}): HTTP ${res.status}`);
      } else {
        const data = await res.json();
        const idx = data?.inspectionResult?.indexStatusResult ?? {};
        result.gsc = {
          ok: true,
          status: res.status,
          verdict: idx.verdict ?? "UNKNOWN",
          coverageState: idx.coverageState ?? null,
          indexingState: idx.indexingState ?? null,
          googleCanonical: idx.googleCanonical ?? null,
          userCanonical: idx.userCanonical ?? null,
          lastCrawlTime: idx.lastCrawlTime ?? null,
          pageFetchState: idx.pageFetchState ?? null,
        };
        log(
          `GSC ${targetUrl}: verdict=${result.gsc.verdict} coverage="${result.gsc.coverageState ?? "-"}" googleCanonical=${result.gsc.googleCanonical ?? "-"} userCanonical=${result.gsc.userCanonical ?? "-"} lastCrawl=${result.gsc.lastCrawlTime ?? "-"}`,
        );
      }
    } else {
      log("GSC skipped (no GSC_SERVICE_ACCOUNT_JSON / GSC_SERVICE_ACCOUNT_FILE).");
    }

    if (bingApiKey) {
      const res = await fetchImpl(bingUrl, { method: "GET" });
      if (!res.ok) {
        const text = await res.text();
        result.ok = false;
        result.bing = { ok: false, status: res.status, body: text.slice(0, 200) };
        log(`Bing GetUrlInfo (${targetUrl}): HTTP ${res.status}`);
      } else {
        const data = await res.json();
        const info = data?.d ?? {};
        result.bing = {
          ok: true,
          status: res.status,
          httpStatus: info.HttpStatus ?? null,
          lastCrawledDate: parseBingDate(info.LastCrawledDate),
          discoveryDate: parseBingDate(info.DiscoveryDate),
          isPage: info.IsPage ?? null,
          documentSize: info.DocumentSize ?? null,
        };
        log(
          `Bing ${targetUrl}: httpStatus=${result.bing.httpStatus ?? "-"} lastCrawled=${result.bing.lastCrawledDate ?? "-"} isPage=${result.bing.isPage ?? "-"}`,
        );
      }
    } else {
      log("Bing skipped (no BING_WEBMASTER_API_KEY).");
    }

    return result;
  }

  if (command === "stats") {
    const endDate = nowImpl();
    const startDate = new Date(endDate.getTime() - flags.days * 86_400_000);
    const startStr = formatUtcDate(startDate);
    const endStr = formatUtcDate(endDate);
    const gscUrl = `${GSC_API_BASE}/sites/${encodeURIComponent(gscSiteUrl)}/searchAnalytics/query`;
    const gscBody = {
      startDate: startStr,
      endDate: endStr,
      dimensions: ["query"],
      rowLimit: flags.limit,
    };

    if (flags.dryRun) {
      log(`[dry-run] GSC -> POST ${gscUrl} body=${JSON.stringify(gscBody)}`);
      log(`[dry-run] Bing -> GET ${BING_API_BASE}/GetQueryStats?apikey=<redacted>&siteUrl=${encodeURIComponent(bingSiteUrl)}`);
      log(`[dry-run] Bing -> GET ${BING_API_BASE}/GetCrawlStats?apikey=<redacted>&siteUrl=${encodeURIComponent(bingSiteUrl)}`);
      return { ok: true, command, dryRun: true, startDate: startStr, endDate: endStr, limit: flags.limit, gscSiteUrl, bingSiteUrl };
    }

    const gscCreds = loadGscCredentials(env, readFileImpl);
    if (!gscCreds && !bingApiKey) {
      error("Configure GSC_SERVICE_ACCOUNT_JSON / GSC_SERVICE_ACCOUNT_FILE and/or BING_WEBMASTER_API_KEY.");
      return { ok: false, command, error: "missing_credentials" };
    }

    const result = { ok: true, command, dryRun: false, startDate: startStr, endDate: endStr, gsc: null, bing: null };

    if (gscCreds) {
      const token = await fetchGoogleAccessToken(gscCreds, { fetchImpl, nowImpl });
      const res = await fetchImpl(gscUrl, {
        method: "POST",
        headers: {
          authorization: `Bearer ${token}`,
          "content-type": "application/json",
        },
        body: JSON.stringify(gscBody),
      });
      if (!res.ok) {
        const text = await res.text();
        result.ok = false;
        result.gsc = { ok: false, status: res.status, body: text.slice(0, 200) };
        log(`GSC Search Analytics: HTTP ${res.status}`);
      } else {
        const data = await res.json();
        const rows = (data?.rows ?? []).slice(0, flags.limit).map((r) => ({
          query: r.keys?.[0] ?? "",
          clicks: r.clicks ?? 0,
          impressions: r.impressions ?? 0,
          ctr: r.ctr ?? 0,
          position: r.position ?? 0,
        }));
        result.gsc = { ok: true, status: res.status, rows };
        log(`GSC Top Queries (${startStr}..${endStr}, ${rows.length} rows):`);
        for (const row of rows) {
          log(
            `  ${row.query} | clicks=${row.clicks} impr=${row.impressions} ctr=${(row.ctr * 100).toFixed(1)}% pos=${row.position.toFixed(1)}`,
          );
        }
      }
    } else {
      log("GSC skipped (no GSC_SERVICE_ACCOUNT_JSON / GSC_SERVICE_ACCOUNT_FILE).");
    }

    if (bingApiKey) {
      const queryStatsUrl = `${BING_API_BASE}/GetQueryStats?apikey=${encodeURIComponent(bingApiKey)}&siteUrl=${encodeURIComponent(bingSiteUrl)}`;
      const crawlStatsUrl = `${BING_API_BASE}/GetCrawlStats?apikey=${encodeURIComponent(bingApiKey)}&siteUrl=${encodeURIComponent(bingSiteUrl)}`;
      const [qRes, cRes] = await Promise.all([
        fetchImpl(queryStatsUrl, { method: "GET" }),
        fetchImpl(crawlStatsUrl, { method: "GET" }),
      ]);
      const bingResult = { ok: qRes.ok && cRes.ok, queryStatsStatus: qRes.status, crawlStatsStatus: cRes.status, queries: [], crawlStats: [] };
      if (!bingResult.ok) result.ok = false;
      if (qRes.ok) {
        const qData = await qRes.json();
        bingResult.queries = (qData?.d ?? []).slice(0, flags.limit).map((q) => ({
          query: q.Query ?? "",
          clicks: q.Clicks ?? 0,
          impressions: q.Impressions ?? 0,
          avgImpressionPosition: q.AvgImpressionPosition ?? 0,
          avgClickPosition: q.AvgClickPosition ?? 0,
          date: parseBingDate(q.Date),
        }));
        log(`Bing Top Queries (${bingResult.queries.length} rows):`);
        for (const q of bingResult.queries) {
          log(`  ${q.query} | clicks=${q.clicks} impr=${q.impressions} avgPos=${q.avgImpressionPosition}`);
        }
      } else {
        log(`Bing GetQueryStats: HTTP ${qRes.status}`);
      }
      if (cRes.ok) {
        const cData = await cRes.json();
        bingResult.crawlStats = (cData?.d ?? []).slice(-7).map((c) => ({
          date: parseBingDate(c.Date),
          crawledPages: c.CrawledPages ?? 0,
          inIndex: c.InIndex ?? 0,
          crawlErrors: c.CrawlErrors ?? 0,
        }));
        log(`Bing Crawl Stats (latest ${bingResult.crawlStats.length} entries):`);
        for (const c of bingResult.crawlStats) {
          log(`  ${c.date ?? "-"} | crawled=${c.crawledPages} inIndex=${c.inIndex} errors=${c.crawlErrors}`);
        }
      } else {
        log(`Bing GetCrawlStats: HTTP ${cRes.status}`);
      }
      result.bing = bingResult;
    } else {
      log("Bing skipped (no BING_WEBMASTER_API_KEY).");
    }

    return result;
  }

  if (command === "auth-gsc") {
    const clientPath = flags.client || env.GSC_OAUTH_CLIENT_FILE?.trim() || DEFAULT_GSC_OAUTH_CLIENT_PATH;
    const tokenOutPath = flags.token || env.GSC_OAUTH_TOKEN_FILE?.trim() || DEFAULT_GSC_OAUTH_TOKEN_PATH;
    const raw = JSON.parse(readFileImpl(clientPath, "utf8"));
    const cfg = raw.installed || raw.web || raw;
    if (!cfg?.client_id || !cfg?.client_secret) {
      throw new Error(`Invalid OAuth client JSON at ${clientPath}: missing client_id/client_secret.`);
    }
    const state = randomBytes(16).toString("hex");
    const authUri = cfg.auth_uri || "https://accounts.google.com/o/oauth2/auth";
    const tokenUri = cfg.token_uri || GOOGLE_OAUTH_TOKEN_URL;

    const { code, redirectUri } = await new Promise((resolveAuth, rejectAuth) => {
      const server = createServer((req, res) => {
        try {
          const reqUrl = new URL(req.url || "/", `http://127.0.0.1`);
          if (reqUrl.pathname !== "/callback") {
            res.writeHead(404);
            res.end("Not found");
            return;
          }
          const returnedState = reqUrl.searchParams.get("state");
          const returnedCode = reqUrl.searchParams.get("code");
          const returnedErr = reqUrl.searchParams.get("error");
          if (returnedErr || !returnedCode || returnedState !== state) {
            res.writeHead(400, { "content-type": "text/html; charset=utf-8" });
            res.end("<h2>Google OAuth failed. You can close this tab.</h2>");
            server.close();
            rejectAuth(new Error(`Google OAuth error: ${returnedErr || "invalid state/code"}`));
            return;
          }
          res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
          res.end("<h2>exile-mcp GSC authorized! You can close this tab.</h2>");
          const addr = server.address();
          const port = typeof addr === "object" && addr ? addr.port : 0;
          server.close();
          resolveAuth({ code: returnedCode, redirectUri: `http://127.0.0.1:${port}/callback` });
        } catch (err) {
          server.close();
          rejectAuth(err);
        }
      });
      server.listen(0, "127.0.0.1", () => {
        const addr = server.address();
        const port = typeof addr === "object" && addr ? addr.port : 0;
        const cb = `http://127.0.0.1:${port}/callback`;
        const params = new URLSearchParams({
          client_id: cfg.client_id,
          redirect_uri: cb,
          response_type: "code",
          scope: GOOGLE_WEBMASTERS_SCOPE,
          access_type: "offline",
          prompt: "consent",
          state,
        });
        log(`Open this URL in your browser to authorize Google Search Console:\n${authUri}?${params.toString()}`);
      });
    });

    const tokenRes = await fetchImpl(tokenUri, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        code,
        client_id: cfg.client_id,
        client_secret: cfg.client_secret,
        redirect_uri: redirectUri,
        grant_type: "authorization_code",
      }).toString(),
    });
    if (!tokenRes.ok) {
      throw new Error(`OAuth code exchange failed (HTTP ${tokenRes.status}): ${(await tokenRes.text()).slice(0, 300)}`);
    }
    const tokenData = await tokenRes.json();
    if (!tokenData?.refresh_token) {
      throw new Error("Google OAuth response did not include refresh_token.");
    }
    mkdirSync(dirname(tokenOutPath), { recursive: true, mode: 0o700 });
    writeFileSync(
      tokenOutPath,
      JSON.stringify(
        {
          type: "oauth_refresh",
          client_id: cfg.client_id,
          client_secret: cfg.client_secret,
          refresh_token: tokenData.refresh_token,
          token_uri: tokenUri,
        },
        null,
        2,
      ),
      { mode: 0o600 },
    );
    log(`Saved GSC OAuth refresh token -> ${tokenOutPath}`);
    return { ok: true, command, tokenOutPath };
  }

  throw new Error(`Unknown command: "${command}"\n${formatUsage()}`);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const result = await runSeoConsole(process.argv.slice(2));
  if (!result.ok) {
    process.exitCode = 1;
  }
}
