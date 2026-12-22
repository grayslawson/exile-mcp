/**
 * Read-only live poe2wiki.net summary helper (zero deps). Never throws:
 * returns null on any network, timeout, HTTP, or parse failure.
 */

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

const WIKI_API = "https://www.poe2wiki.net/w/api.php";
const USER_AGENT = resolveUserAgent();
const CACHE_TTL_MS = 12 * 60 * 60 * 1000;
const cache = new Map<string, { at: number; value: Poe2WikiSummary | null }>();

export function clearPoe2WikiCache(): void {
  cache.clear();
}

async function getJson(url: string, f: typeof fetch, timeoutMs: number): Promise<any> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await f(url, { headers: { "User-Agent": USER_AGENT, Accept: "application/json" }, signal: ctrl.signal });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return await res.json();
  } finally {
    clearTimeout(timer);
  }
}

export async function fetchPoe2WikiSummary(query: string, opts: FetchWikiOpts = {}): Promise<Poe2WikiSummary | null> {
  const q = String(query ?? "").trim();
  if (!q) return null;
  const key = q.toLowerCase();
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < CACHE_TTL_MS) return hit.value;
  const f = opts.fetchImpl ?? (typeof fetch === "function" ? fetch : undefined);
  if (!f) return null;
  const timeoutMs = opts.timeoutMs ?? 5000;
  try {
    const search = await getJson(
      `${WIKI_API}?action=query&list=search&srsearch=${encodeURIComponent(q)}&srlimit=1&format=json`,
      f,
      timeoutMs,
    );
    const title: unknown = search?.query?.search?.[0]?.title;
    if (typeof title !== "string" || !title) return null;
    const ex = await getJson(
      `${WIKI_API}?action=query&prop=extracts&exintro=1&explaintext=1&exchars=1200&redirects=1&titles=${encodeURIComponent(title)}&format=json`,
      f,
      timeoutMs,
    );
    const pages = ex?.query?.pages;
    const page = pages && typeof pages === "object" ? (Object.values(pages)[0] as any) : null;
    const extract = typeof page?.extract === "string" ? page.extract.trim() : "";
    if (!extract) return null;
    const pageTitle = typeof page.title === "string" ? page.title : title;
    const value: Poe2WikiSummary = {
      title: pageTitle,
      extract,
      url: `https://www.poe2wiki.net/wiki/${encodeURIComponent(pageTitle.replace(/ /g, "_"))}`,
    };
    cache.set(key, { at: Date.now(), value });
    return value;
  } catch {
    return null;
  }
}
