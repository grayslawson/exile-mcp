/**
 * Read-only live poe2wiki.net summary helper (zero deps). Never throws:
 * returns null on any network, timeout, HTTP, or parse failure.
 */

import { lruGet, lruSet, readResponseJsonWithCap } from "../net/httpLimits.js";
import { resolveUserAgent } from "../net/userAgent.js";

export interface Poe2WikiSummary {
  title: string;
  extract: string;
  url: string;
}

export interface FetchWikiOpts {
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
}

interface WikiPage {
  title?: unknown;
  extract?: unknown;
  index?: unknown;
}

interface WikiQueryResponse {
  query?: {
    pages?: Record<string, WikiPage>;
  };
}

const WIKI_API = "https://www.poe2wiki.net/w/api.php";
const USER_AGENT = resolveUserAgent();
const CACHE_TTL_MS = 12 * 60 * 60 * 1000;
const MAX_CACHE_ENTRIES = 256;
const MAX_WIKI_RESPONSE_BYTES = 1024 * 1024; // 1 MiB cap
const cache = new Map<string, { at: number; value: Poe2WikiSummary | null }>();

export function clearPoe2WikiCache(): void {
  cache.clear();
}

async function getJson(url: string, f: typeof fetch, timeoutMs: number): Promise<WikiQueryResponse> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await f(url, { headers: { "User-Agent": USER_AGENT, Accept: "application/json" }, signal: ctrl.signal });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return await readResponseJsonWithCap<WikiQueryResponse>(res, MAX_WIKI_RESPONSE_BYTES, "poe2wiki API response");
  } finally {
    clearTimeout(timer);
  }
}

// One request: generator=search finds the best page and prop=extracts returns its intro in the same call.
export async function fetchPoe2WikiSummary(query: string, opts: FetchWikiOpts = {}): Promise<Poe2WikiSummary | null> {
  const q = String(query ?? "").trim();
  if (!q) return null;
  const key = q.toLowerCase();
  const hit = lruGet(cache, key);
  if (hit && Date.now() - hit.at < CACHE_TTL_MS) return hit.value;
  const f = opts.fetchImpl ?? (typeof fetch === "function" ? fetch : undefined);
  if (!f) return null;
  const timeoutMs = opts.timeoutMs ?? 5000;
  try {
    const url =
      `${WIKI_API}?action=query&generator=search&gsrsearch=${encodeURIComponent(q)}&gsrlimit=1` +
      `&prop=extracts&exintro=1&explaintext=1&exchars=1200&redirects=1&format=json`;
    const data = await getJson(url, f, timeoutMs);
    const pages = data?.query?.pages;
    if (!pages || typeof pages !== "object") return null;
    const page = Object.values(pages)
      .filter(
        (p): p is { title: string; extract: string; index?: number } =>
          Boolean(p) && typeof p.title === "string" && typeof p.extract === "string" && p.extract.trim().length > 0,
      )
      .sort((a, b) => (typeof a.index === "number" && typeof b.index === "number" ? a.index - b.index : 0))[0];
    if (!page) return null;
    const pageTitle = page.title;
    const extract = page.extract.trim();
    const value: Poe2WikiSummary = {
      title: pageTitle,
      extract,
      url: `https://www.poe2wiki.net/wiki/${encodeURIComponent(pageTitle.replace(/ /g, "_"))}`,
    };
    lruSet(cache, key, { at: Date.now(), value }, MAX_CACHE_ENTRIES);
    return value;
  } catch {
    return null;
  }
}
