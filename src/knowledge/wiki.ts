/**
 * Read-only live poe2wiki.net helper (zero deps):
 * - Generator-search summary (`fetchPoe2WikiSummary`, optionally enriched via `fullPage: true`)
 * - Full-page MediaWiki `action=parse` HTML -> GFM Markdown with table preservation (`fetchPoe2WikiPage`)
 * - Section-aware truncation (`selectMarkdownSections`)
 * - Structured Cargo queries (`queryPoe2WikiCargo`, `escapeCargo`, `cleanCargoHtml`)
 *
 * Never throws from network helpers: returns null on any network, timeout, HTTP, or parse failure.
 */

import { lruGet, lruSet, readResponseJsonWithCap } from "../net/httpLimits.js";
import { resolveUserAgent } from "../net/userAgent.js";

export interface Poe2WikiSummary {
  title: string;
  extract: string;
  url: string;
  markdown?: string;
  truncated?: boolean;
}

export interface Poe2WikiPage {
  title: string;
  url: string;
  markdown: string;
  truncated: boolean;
}

export interface FetchWikiOpts {
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
  maxChars?: number;
  focusHint?: string;
  fullPage?: boolean;
}

export interface CargoQueryParams {
  tables: string;
  fields: string;
  where?: string;
  limit?: number;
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

interface WikiParseResponse {
  error?: unknown;
  parse?: {
    title?: unknown;
    displaytitle?: unknown;
    text?: unknown;
  };
}

interface WikiCargoResponse {
  error?: unknown;
  cargoquery?: Array<{
    title?: Record<string, unknown>;
  }>;
}

const WIKI_API = "https://www.poe2wiki.net/w/api.php";
const WIKI_PAGE_BASE = "https://www.poe2wiki.net/wiki/";
const USER_AGENT = resolveUserAgent();
const CACHE_TTL_MS = 12 * 60 * 60 * 1000;
const MAX_CACHE_ENTRIES = 256;
const MAX_WIKI_RESPONSE_BYTES = 1024 * 1024; // 1 MiB cap
const DEFAULT_MAX_PAGE_CHARS = 12000;

const EXCESS_BLANKS_RE = /\n{3,}/g;
const EDIT_LINK_RE = /\[edit(?:\s*\|\s*edit source)?\]/gi;
const BR_TAG_RE = /<br\s*\/?>/gi;
const HTML_TAG_RE = /<[^>]+>/g;
const HTML_ATTR_RE = /([a-zA-Z_:][a-zA-Z0-9_.:-]*)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g;

const SKIP_TAGS = new Set(["script", "style", "noscript", "sup"]);
const RAW_TEXT_SKIP_TAGS = new Set(["script", "style"]);
const VOID_TAGS = new Set([
  "area",
  "base",
  "br",
  "col",
  "embed",
  "hr",
  "img",
  "input",
  "link",
  "meta",
  "param",
  "source",
  "track",
  "wbr",
]);
const BLOCK_HEADINGS = new Set(["h1", "h2", "h3", "h4"]);
const BLOCK_END_NEWLINE = new Set(["p", "h1", "h2", "h3", "h4", "ul", "ol"]);

const PRIORITY_SECTION_KEYWORDS: readonly string[] = [
  "gear",
  "equipment",
  "weapon",
  "bow",
  "quiver",
  "item",
  "stat",
  "priority",
  "skill",
  "gem",
  "spirit",
  "endgame",
  "modifier",
  "unique",
];

const NAMED_ENTITIES: Record<string, string> = {
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
  nbsp: " ",
  ndash: "–",
  mdash: "—",
  minus: "−",
  times: "×",
  hellip: "…",
  lsquo: "‘",
  rsquo: "’",
  ldquo: "“",
  rdquo: "”",
};

const summaryCache = new Map<string, { at: number; value: Poe2WikiSummary | null }>();
const pageCache = new Map<string, { at: number; value: { title: string; url: string; markdown: string } }>();
const cargoCache = new Map<string, { at: number; value: Array<Record<string, unknown>> }>();

export function clearPoe2WikiCache(): void {
  summaryCache.clear();
  pageCache.clear();
  cargoCache.clear();
}

function decodeHtmlEntities(input: string): string {
  if (!input.includes("&")) return input;
  return input.replace(/&(#x[0-9a-fA-F]+|#[0-9]+|[a-zA-Z]+);/g, (full, entity: string) => {
    if (entity.startsWith("#x") || entity.startsWith("#X")) {
      const code = Number.parseInt(entity.slice(2), 16);
      return Number.isFinite(code) && code >= 0 && code <= 0x10ffff ? String.fromCodePoint(code) : full;
    }
    if (entity.startsWith("#")) {
      const code = Number.parseInt(entity.slice(1), 10);
      return Number.isFinite(code) && code >= 0 && code <= 0x10ffff ? String.fromCodePoint(code) : full;
    }
    const named = NAMED_ENTITIES[entity.toLowerCase()];
    return named !== undefined ? named : full;
  });
}

function parseAttributes(raw: string): Record<string, string> {
  const attrs: Record<string, string> = {};
  HTML_ATTR_RE.lastIndex = 0;
  let m: RegExpExecArray | null;
  while ((m = HTML_ATTR_RE.exec(raw)) !== null) {
    const key = m[1]!.toLowerCase();
    const val = m[2] ?? m[3] ?? m[4] ?? "";
    attrs[key] = decodeHtmlEntities(val);
  }
  return attrs;
}

function shouldSkipElement(tag: string, attrs: Record<string, string>): boolean {
  if (SKIP_TAGS.has(tag)) return true;
  const cls = (attrs.class ?? "").toLowerCase();
  if (cls.includes("mw-editsection") || cls.includes("navbox")) return true;
  if ((attrs.id ?? "").toLowerCase() === "toc") return true;
  return false;
}

function flushMarkdownTable(rows: string[][], out: string[]): void {
  if (rows.length === 0) return;
  let maxCols = 0;
  for (const row of rows) {
    if (row.length > maxCols) maxCols = row.length;
  }
  if (maxCols === 0) return;
  const lines: string[] = [""];
  for (let i = 0; i < rows.length; i += 1) {
    const row = rows[i]!;
    const padded = row.slice();
    while (padded.length < maxCols) padded.push("");
    lines.push(`| ${padded.join(" | ")} |`);
    if (i === 0) {
      lines.push(`| ${Array.from({ length: maxCols }, () => "---").join(" | ")} |`);
    }
  }
  lines.push("");
  out.push(lines.join("\n"));
}

/**
 * Pure-TS, zero-dep MediaWiki HTML -> GFM Markdown converter.
 * Skips script/style/noscript/sup, `.mw-editsection`, `.navbox`, and `#toc`,
 * preserves headings/lists/paragraphs, converts tables into GFM pipe tables
 * (escaping `|` as `/`), strips `[edit]` links, and collapses excessive blank lines.
 */
export function htmlToWikiMarkdown(html: string): string {
  if (!html) return "";
  const out: string[] = [];
  const skipStack: string[] = [];

  let tableDepth = 0;
  let tableRows: string[][] = [];
  let currentRow: string[] = [];
  let currentCell: string[] | null = null;

  const len = html.length;
  let i = 0;

  const emitText = (raw: string): void => {
    if (skipStack.length > 0) return;
    const text = decodeHtmlEntities(raw);
    if (tableDepth > 0) {
      if (currentCell !== null) currentCell.push(text);
    } else {
      out.push(text);
    }
  };

  while (i < len) {
    const lt = html.indexOf("<", i);
    if (lt === -1) {
      emitText(html.slice(i));
      break;
    }
    if (lt > i) {
      emitText(html.slice(i, lt));
    }

    // HTML comments
    if (html.startsWith("<!--", lt)) {
      const end = html.indexOf("-->", lt + 4);
      i = end === -1 ? len : end + 3;
      continue;
    }

    // Find end of tag (respecting quotes)
    let gt = lt + 1;
    let quote: string | null = null;
    while (gt < len) {
      const ch = html[gt]!;
      if (quote) {
        if (ch === quote) quote = null;
      } else if (ch === '"' || ch === "'") {
        quote = ch;
      } else if (ch === ">") {
        break;
      }
      gt += 1;
    }
    if (gt >= len) {
      emitText(html.slice(lt));
      break;
    }

    const rawTag = html.slice(lt + 1, gt).trim();
    i = gt + 1;
    if (!rawTag || rawTag.startsWith("!") || rawTag.startsWith("?")) continue;

    const isEnd = rawTag.startsWith("/");
    if (isEnd) {
      const match = rawTag.slice(1).trim().match(/^([a-zA-Z0-9]+)/);
      if (!match) continue;
      const tag = match[1]!.toLowerCase();

      if (skipStack.length > 0) {
        if (skipStack[skipStack.length - 1] === tag) {
          skipStack.pop();
        } else {
          // Recover cleanly if upstream markup mismatched a closing tag inside a skipped container.
          const idx = skipStack.lastIndexOf(tag);
          if (idx !== -1) skipStack.length = idx;
        }
        continue;
      }

      if ((tag === "th" || tag === "td") && tableDepth === 1 && currentCell !== null) {
        const cellText = currentCell.join("").replace(/\s+/g, " ").trim().replace(/\|/g, "/");
        currentRow.push(cellText);
        currentCell = null;
      } else if (tag === "tr" && tableDepth === 1) {
        if (currentRow.some((c) => c.length > 0)) {
          tableRows.push(currentRow);
        }
        currentRow = [];
      } else if (tag === "table" && tableDepth > 0) {
        tableDepth -= 1;
        if (tableDepth === 0) {
          if (currentCell !== null) {
            const cellText = currentCell.join("").replace(/\s+/g, " ").trim().replace(/\|/g, "/");
            currentRow.push(cellText);
            currentCell = null;
          }
          if (currentRow.some((c) => c.length > 0)) {
            tableRows.push(currentRow);
            currentRow = [];
          }
          flushMarkdownTable(tableRows, out);
          tableRows = [];
        }
      } else if (tableDepth === 0 && BLOCK_END_NEWLINE.has(tag)) {
        out.push("\n");
      }
      continue;
    }

    const selfClosing = rawTag.endsWith("/");
    const body = selfClosing ? rawTag.slice(0, -1).trim() : rawTag;
    const match = body.match(/^([a-zA-Z0-9]+)([\s\S]*)$/);
    if (!match) continue;
    const tag = match[1]!.toLowerCase();
    const attrStr = match[2] ?? "";
    const isVoid = selfClosing || VOID_TAGS.has(tag);

    if (skipStack.length > 0) {
      if (!isVoid && tag === skipStack[skipStack.length - 1]) {
        skipStack.push(tag);
      }
      continue;
    }

    const attrs = attrStr ? parseAttributes(attrStr) : {};
    if (shouldSkipElement(tag, attrs)) {
      if (RAW_TEXT_SKIP_TAGS.has(tag) && !selfClosing) {
        const closeRe = new RegExp(`</\\s*${tag}\\s*>`, "gi");
        closeRe.lastIndex = i;
        const closeMatch = closeRe.exec(html);
        i = closeMatch ? closeMatch.index + closeMatch[0].length : len;
      } else if (!isVoid) {
        skipStack.push(tag);
      }
      continue;
    }

    if (tag === "table") {
      tableDepth += 1;
      if (tableDepth === 1) {
        tableRows = [];
        currentRow = [];
        currentCell = null;
      }
    } else if (tag === "tr" && tableDepth === 1) {
      currentRow = [];
    } else if ((tag === "th" || tag === "td") && tableDepth === 1) {
      currentCell = [];
    } else if (tableDepth > 0) {
      if (tag === "br" && currentCell !== null) currentCell.push(" ");
    } else if (BLOCK_HEADINGS.has(tag)) {
      const level = Number(tag[1]);
      out.push(`\n\n${"#".repeat(level)} `);
    } else if (tag === "li") {
      out.push("\n- ");
    } else if (tag === "p" || tag === "br") {
      out.push("\n");
    }
  }

  if (tableDepth > 0) {
    if (currentCell !== null) {
      const cellText = currentCell.join("").replace(/\s+/g, " ").trim().replace(/\|/g, "/");
      currentRow.push(cellText);
    }
    if (currentRow.some((c) => c.length > 0)) {
      tableRows.push(currentRow);
    }
    flushMarkdownTable(tableRows, out);
  }

  const raw = out.join("").replace(EDIT_LINK_RE, "");
  const trimmedLines = raw.split(/\r?\n/).map((line) => line.trimEnd());
  return trimmedLines.join("\n").replace(EXCESS_BLANKS_RE, "\n\n").trim();
}

/**
 * Section-aware Markdown truncation:
 * - Strips inline image-only lines
 * - Preserves the intro and scores subsequent `#{1,3}` sections by
 *   `2 * headingKeywordHits + 1 * intro400HintHits`
 * - Greedily fills the character budget, then restores original document order.
 */
export function selectMarkdownSections(
  markdown: string,
  maxChars: number,
  focusHint?: string,
): { markdown: string; truncated: boolean } {
  const limit = Number.isFinite(maxChars) ? Math.max(0, Math.floor(maxChars)) : DEFAULT_MAX_PAGE_CHARS;
  const filteredLines: string[] = [];
  for (const line of String(markdown ?? "").split(/\r?\n/)) {
    const stripped = line.trim();
    if (stripped.startsWith("![") && stripped.endsWith(")") && stripped.length < 250) {
      continue;
    }
    filteredLines.push(line);
  }
  const cleaned = filteredLines.join("\n").replace(EXCESS_BLANKS_RE, "\n\n").trim();
  if (cleaned.length <= limit) return { markdown: cleaned, truncated: false };

  const sections = cleaned.split(/(?=\n#{1,3}\s)/);
  if (sections.length <= 1) {
    return {
      markdown: `${cleaned.slice(0, limit)}\n\n[...truncated for token budget]`,
      truncated: true,
    };
  }

  const hintWords = Array.from(
    new Set(
      (focusHint?.match(/[a-zA-Z0-9]+/g) ?? [])
        .map((w) => w.toLowerCase())
        .filter((w) => w.length >= 3),
    ),
  );
  const keywords = new Set<string>([...PRIORITY_SECTION_KEYWORDS, ...hintWords]);

  const introCap = Math.min(3500, limit);
  const intro = sections[0]!.slice(0, introCap).trimEnd();

  const scored = sections.slice(1).map((sec, offset) => {
    const idx = offset + 1;
    const trimmedSec = sec.trim();
    const heading = (trimmedSec.split("\n", 1)[0] ?? "").toLowerCase();
    const head400 = trimmedSec.slice(0, 400).toLowerCase();
    let score = 0;
    for (const kw of keywords) {
      if (heading.includes(kw)) score += 2;
    }
    for (const hw of hintWords) {
      if (head400.includes(hw)) score += 1;
    }
    return { score, idx, sec: trimmedSec };
  });

  scored.sort((a, b) => b.score - a.score || a.idx - b.idx);

  const chosen: Array<{ idx: number; sec: string }> = [];
  let budget = limit - intro.length - 100;
  for (const item of scored) {
    if (budget <= 0) break;
    const snippet = item.sec.length > budget ? item.sec.slice(0, budget) : item.sec;
    chosen.push({ idx: item.idx, sec: snippet });
    budget -= snippet.length + 2;
  }

  chosen.sort((a, b) => a.idx - b.idx);
  const combined =
    chosen.length > 0 ? `${intro}\n\n${chosen.map((c) => c.sec).join("\n\n")}` : intro;
  return {
    markdown: `${combined.trim()}\n\n[...section-filtered for token budget]`,
    truncated: true,
  };
}

/**
 * Safely escapes string literals for MediaWiki Cargo WHERE clauses.
 */
export function escapeCargo(val: string): string {
  return String(val ?? "").replace(/\\/g, "\\\\").replace(/'/g, "\\'").trim();
}

/**
 * Cleans a Cargo HTML field into plain text.
 * Decodes HTML entities BEFORE converting `<br>` to `\n` and stripping tags,
 * because Cargo returns escaped markup such as `&lt;br&gt;`.
 */
export function cleanCargoHtml(val: string | null | undefined): string {
  if (!val) return "";
  const decoded = decodeHtmlEntities(String(val));
  const withBreaks = decoded.replace(BR_TAG_RE, "\n").replace(HTML_TAG_RE, "");
  return withBreaks
    .split(/\r?\n/)
    .map((line) => line.replace(/\s+/g, " ").trim())
    .filter((line) => line.length > 0)
    .join("\n");
}

async function getJson<T>(url: string, f: typeof fetch, timeoutMs: number): Promise<T> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await f(url, {
      headers: { "User-Agent": USER_AGENT, Accept: "application/json" },
      signal: ctrl.signal,
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return await readResponseJsonWithCap<T>(res, MAX_WIKI_RESPONSE_BYTES, "poe2wiki API response");
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Fetches a poe2wiki.net page via `action=parse`, converting its HTML into GFM Markdown
 * with table preservation and optional section-aware truncation.
 * Never throws; returns null on missing page, HTTP error, timeout, or invalid response.
 */
export async function fetchPoe2WikiPage(titleOrQuery: string, opts: FetchWikiOpts = {}): Promise<Poe2WikiPage | null> {
  const title = String(titleOrQuery ?? "").trim();
  if (!title) return null;
  const maxChars =
    typeof opts.maxChars === "number" && Number.isFinite(opts.maxChars) && opts.maxChars > 0
      ? opts.maxChars
      : DEFAULT_MAX_PAGE_CHARS;
  const key = title.toLowerCase();

  let base = lruGet(pageCache, key);
  if (!base || Date.now() - base.at >= CACHE_TTL_MS) {
    const f = opts.fetchImpl ?? (typeof fetch === "function" ? fetch : undefined);
    if (!f) return null;
    const timeoutMs = opts.timeoutMs ?? 5000;
    try {
      const url =
        `${WIKI_API}?action=parse&page=${encodeURIComponent(title)}` +
        `&prop=text|displaytitle&redirects=1&disableeditsection=1&disabletoc=1&format=json&formatversion=2`;
      const data = await getJson<WikiParseResponse>(url, f, timeoutMs);
      if (data?.error) return null;
      const parsed = data?.parse;
      if (!parsed || typeof parsed.text !== "string") return null;
      const resolvedTitle = typeof parsed.title === "string" && parsed.title.trim() ? parsed.title.trim() : title;
      const markdown = htmlToWikiMarkdown(parsed.text);
      const entry = {
        title: resolvedTitle,
        url: `${WIKI_PAGE_BASE}${encodeURIComponent(resolvedTitle.replace(/ /g, "_"))}`,
        markdown,
      };
      base = { at: Date.now(), value: entry };
      lruSet(pageCache, key, base, MAX_CACHE_ENTRIES);
    } catch {
      return null;
    }
  }

  const rawMarkdown = base.value.markdown;
  const selected = selectMarkdownSections(rawMarkdown, maxChars, opts.focusHint);
  return {
    title: base.value.title,
    url: base.value.url,
    markdown: selected.markdown,
    truncated: selected.truncated,
  };
}

/**
 * Runs a read-only MediaWiki Cargo query against poe2wiki.net.
 * Callers should escape user-supplied literals in `where` with `escapeCargo`
 * and sanitize HTML text fields with `cleanCargoHtml`.
 * Never throws; returns null on failure.
 */
export async function queryPoe2WikiCargo(
  params: CargoQueryParams,
  opts: FetchWikiOpts = {},
): Promise<Array<Record<string, unknown>> | null> {
  const tables = String(params?.tables ?? "").trim();
  const fields = String(params?.fields ?? "").trim();
  const where = String(params?.where ?? "").trim();
  if (!tables || !fields) return null;
  const rawLimit = typeof params.limit === "number" && Number.isFinite(params.limit) ? params.limit : 8;
  const limit = Math.max(1, Math.min(Math.trunc(rawLimit), 15));

  const key = `${tables}|${fields}|${where}|${limit}`;
  const hit = lruGet(cargoCache, key);
  if (hit && Date.now() - hit.at < CACHE_TTL_MS) return hit.value;

  const f = opts.fetchImpl ?? (typeof fetch === "function" ? fetch : undefined);
  if (!f) return null;
  const timeoutMs = opts.timeoutMs ?? 5000;
  try {
    let url =
      `${WIKI_API}?action=cargoquery&tables=${encodeURIComponent(tables)}` +
      `&fields=${encodeURIComponent(fields)}&limit=${limit}&format=json`;
    if (where) url += `&where=${encodeURIComponent(where)}`;
    const data = await getJson<WikiCargoResponse>(url, f, timeoutMs);
    if (data?.error || !Array.isArray(data?.cargoquery)) return null;
    const rows = data.cargoquery.map((item) => (item && typeof item.title === "object" && item.title ? item.title : {}));
    lruSet(cargoCache, key, { at: Date.now(), value: rows }, MAX_CACHE_ENTRIES);
    return rows;
  } catch {
    return null;
  }
}

// One request: generator=search finds the best page and prop=extracts returns its intro in the same call.
// When `opts.fullPage` is true, enriches the top hit with `fetchPoe2WikiPage` (tables preserved as Markdown).
export async function fetchPoe2WikiSummary(query: string, opts: FetchWikiOpts = {}): Promise<Poe2WikiSummary | null> {
  const q = String(query ?? "").trim();
  if (!q) return null;
  const key = q.toLowerCase();
  const hit = lruGet(summaryCache, key);
  let summary: Poe2WikiSummary | null = hit && Date.now() - hit.at < CACHE_TTL_MS ? hit.value : null;

  if (!summary) {
    const f = opts.fetchImpl ?? (typeof fetch === "function" ? fetch : undefined);
    if (!f) return null;
    const timeoutMs = opts.timeoutMs ?? 5000;
    try {
      const url =
        `${WIKI_API}?action=query&generator=search&gsrsearch=${encodeURIComponent(q)}&gsrlimit=1` +
        `&prop=extracts&exintro=1&explaintext=1&exchars=1200&redirects=1&format=json`;
      const data = await getJson<WikiQueryResponse>(url, f, timeoutMs);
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
      summary = {
        title: pageTitle,
        extract,
        url: `${WIKI_PAGE_BASE}${encodeURIComponent(pageTitle.replace(/ /g, "_"))}`,
      };
      lruSet(summaryCache, key, { at: Date.now(), value: summary }, MAX_CACHE_ENTRIES);
    } catch {
      return null;
    }
  }

  if (!opts.fullPage) return summary;
  const page = await fetchPoe2WikiPage(summary.title, opts);
  if (!page) return summary;
  return {
    ...summary,
    markdown: page.markdown,
    truncated: page.truncated,
  };
}
