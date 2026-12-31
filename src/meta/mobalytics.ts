/**
 * Structured parser and bounded fetcher for Mobalytics PoE 2 build guides.
 *
 * Extracts `window.__PRELOADED_STATE__` (or `__NEXT_DATA__` fallback) from
 * Mobalytics SSR HTML, walks the Apollo GraphQL payload without hardcoding
 * array indices, and normalizes multi-variant builds (`buildVariants`,
 * WS1/WS2/WS3 passive trees, skill gem groups, equipment, PoB codes, and
 * SolvedExile links).
 *
 * Never bypasses Cloudflare or anti-bot challenges — detects gated / JS-only
 * responses via `classifyCloudflareBlock` and throws a clear error.
 */

import { classifyCloudflareBlock } from "../net/cloudflare.js";
import { DEFAULT_MAX_TEXT_RESPONSE_BYTES, readResponseTextWithCap } from "../net/httpLimits.js";
import { resolveUserAgent } from "../net/userAgent.js";

export const DEFAULT_MOBALYTICS_FETCH_TIMEOUT_MS = 10_000;

export interface MobalyticsPassiveTree {
  mainNodeIds: number[];
  weaponSet1NodeIds: number[];
  weaponSet2NodeIds: number[];
  weaponSet3NodeIds: number[];
}

export interface MobalyticsSkillGroup {
  activeSkill: string;
  supports: string[];
  weaponSets?: number[];
  notes?: string;
}

export interface MobalyticsEquipmentItem {
  slot: string;
  name: string;
  rarity?: string;
  baseType?: string;
  mods?: string[];
  runes?: string[];
}

export interface MobalyticsBuildVariant {
  name: string;
  slug?: string;
  pobCode?: string;
  solvedExileLink?: string;
  passiveTree: MobalyticsPassiveTree;
  skillGroups: MobalyticsSkillGroup[];
  equipment: MobalyticsEquipmentItem[];
}

export interface MobalyticsBuildGuide {
  title: string;
  author: string;
  url: string;
  pobCode?: string;
  solvedExileLink?: string;
  patch?: string;
  className?: string;
  ascendancy?: string;
  variants: MobalyticsBuildVariant[];
}

export interface NormalizedMobalyticsBuildUrl {
  url: string;
  authorFromUrl?: string;
  slugFromUrl?: string;
}

export interface FetchMobalyticsBuildGuideOptions {
  fetchFn?: typeof fetch;
  /** Alias for `fetchFn` matching other `src/meta/*` fetchers. */
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
  maxBytes?: number;
  userAgent?: string;
}

const MOBALYTICS_HOSTS = new Set(["mobalytics.gg", "www.mobalytics.gg"]);

const TRACKING_QUERY_PARAMS = new Set([
  "fbclid",
  "gclid",
  "si",
  "utm_campaign",
  "utm_content",
  "utm_medium",
  "utm_source",
  "utm_term",
]);

const MAX_WALK_DEPTH = 14;
const MAX_WALK_NODES = 25_000;

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value && typeof value === "object" && !Array.isArray(value));
}

function decodeHtmlEntities(input: string): string {
  return input
    .replace(/&amp;/gi, "&")
    .replace(/&quot;/gi, '"')
    .replace(/&apos;/gi, "'")
    .replace(/&#0*39;/gi, "'")
    .replace(/&#x0*27;/gi, "'")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&nbsp;/gi, " ")
    .replace(/&#(\d+);/g, (_m, dec: string) => {
      const cp = Number.parseInt(dec, 10);
      return Number.isFinite(cp) && cp > 0 && cp <= 0x10ffff ? String.fromCodePoint(cp) : _m;
    })
    .replace(/&#x([0-9a-fA-F]+);/g, (_m, hex: string) => {
      const cp = Number.parseInt(hex, 16);
      return Number.isFinite(cp) && cp > 0 && cp <= 0x10ffff ? String.fromCodePoint(cp) : _m;
    });
}

function stripHtmlTags(input: string): string {
  return decodeHtmlEntities(input.replace(/<br\s*\/?>/gi, " ").replace(/<[^>]+>/g, " "))
    .replace(/\s+/g, " ")
    .trim();
}

function pickNonEmptyString(...values: unknown[]): string | undefined {
  for (const val of values) {
    if (typeof val === "string") {
      const trimmed = val.trim();
      if (trimmed) return trimmed;
    }
  }
  return undefined;
}

function humanizeSlug(slug: string): string {
  return slug
    .replace(/[-_]+/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/\b[a-z]/g, (ch) => ch.toUpperCase());
}

/**
 * Validates and canonicalizes a Mobalytics PoE 2 build guide URL.
 * Strictly allows `mobalytics.gg` PoE 2 `/builds/<slug>` and `/profile/<author>/builds/<slug>` URLs.
 * Returns `null` for non-Mobalytics hosts, non-PoE2 paths, or malformed URLs.
 */
export function normalizeMobalyticsBuildUrl(input: string): NormalizedMobalyticsBuildUrl | null {
  const raw = input.trim();
  if (!raw) return null;

  let parsed: URL;
  try {
    parsed = new URL(raw);
  } catch {
    return null;
  }

  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return null;
  const host = parsed.hostname.toLowerCase();
  if (!MOBALYTICS_HOSTS.has(host)) return null;

  const segments = parsed.pathname.split("/").filter(Boolean);
  if (segments.length < 3) return null;

  const gameSeg = segments[0]!.toLowerCase();
  if (gameSeg !== "poe-2" && gameSeg !== "poe2") return null;

  const section = segments[1]!.toLowerCase();
  let authorFromUrl: string | undefined;
  let slugFromUrl: string | undefined;

  if (section === "builds" && segments.length >= 3) {
    slugFromUrl = segments[2];
  } else if (
    section === "profile" &&
    segments.length >= 5 &&
    segments[3]!.toLowerCase() === "builds"
  ) {
    authorFromUrl = segments[2];
    slugFromUrl = segments[4];
  } else {
    return null;
  }

  if (!slugFromUrl || /^(?:pob|export)$/i.test(slugFromUrl)) return null;
  if (
    segments.some((seg) => /^(?:pob|export)$/i.test(seg) || /\.pob$/i.test(seg) || /\.xml$/i.test(seg)) ||
    parsed.searchParams.get("export")?.toLowerCase() === "pob" ||
    parsed.searchParams.get("format")?.toLowerCase() === "pob" ||
    parsed.searchParams.has("pob")
  ) {
    return null;
  }

  parsed.protocol = "https:";
  parsed.hostname = "mobalytics.gg";
  for (const key of [...parsed.searchParams.keys()]) {
    if (TRACKING_QUERY_PARAMS.has(key.toLowerCase())) {
      parsed.searchParams.delete(key);
    }
  }
  parsed.hash = "";
  parsed.pathname = parsed.pathname.replace(/\/+$/, "");

  return {
    url: parsed.toString(),
    ...(authorFromUrl ? { authorFromUrl } : {}),
    slugFromUrl,
  };
}

/**
 * Extracts a balanced `{ ... }` JSON/object slice starting at `openBraceIndex`.
 * Respects both double- and single-quoted strings and backslash escapes.
 */
function extractBalancedObjectSlice(source: string, openBraceIndex: number): string | null {
  if (openBraceIndex < 0 || source[openBraceIndex] !== "{") return null;

  let depth = 0;
  let quote: '"' | "'" | null = null;
  let escaped = false;

  for (let i = openBraceIndex; i < source.length; i++) {
    const ch = source[i]!;
    if (quote) {
      if (escaped) {
        escaped = false;
      } else if (ch === "\\") {
        escaped = true;
      } else if (ch === quote) {
        quote = null;
      }
      continue;
    }

    if (ch === '"' || ch === "'") {
      quote = ch;
    } else if (ch === "{") {
      depth++;
    } else if (ch === "}") {
      depth--;
      if (depth === 0) {
        return source.slice(openBraceIndex, i + 1);
      }
    }
  }
  return null;
}

/**
 * Extracts a quoted JS string literal starting at `openQuoteIndex`.
 * Returns the raw content between quotes (still escaped).
 */
function extractQuotedStringSlice(source: string, openQuoteIndex: number): string | null {
  const quote = source[openQuoteIndex];
  if (quote !== '"' && quote !== "'") return null;

  let escaped = false;
  for (let i = openQuoteIndex + 1; i < source.length; i++) {
    const ch = source[i]!;
    if (escaped) {
      escaped = false;
      continue;
    }
    if (ch === "\\") {
      escaped = true;
      continue;
    }
    if (ch === quote) {
      return source.slice(openQuoteIndex + 1, i);
    }
  }
  return null;
}

/**
 * Safely converts common JS SSR literal quirks (`undefined`, `NaN`, `Infinity`, `-Infinity`,
 * trailing commas) outside string literals into strict JSON so `JSON.parse` succeeds without
 * ever using `eval` or `new Function`.
 */
function sanitizeJsObjectLiteralToJson(raw: string): string {
  const out: string[] = [];
  let inString = false;
  let escaped = false;

  const isIdentChar = (ch: string | undefined): boolean =>
    Boolean(ch && /[A-Za-z0-9_$]/.test(ch));

  for (let i = 0; i < raw.length; i++) {
    const ch = raw[i]!;
    if (inString) {
      out.push(ch);
      if (escaped) {
        escaped = false;
      } else if (ch === "\\") {
        escaped = true;
      } else if (ch === '"') {
        inString = false;
      }
      continue;
    }

    if (ch === '"') {
      inString = true;
      out.push(ch);
      continue;
    }

    // Strip trailing commas before closing `}` or `]`.
    if (ch === ",") {
      let look = i + 1;
      while (look < raw.length && /\s/.test(raw[look]!)) look++;
      if (raw[look] === "}" || raw[look] === "]") {
        continue;
      }
      out.push(ch);
      continue;
    }

    // Replace bare `undefined`, `NaN`, `Infinity`, `-Infinity` value tokens with `null`.
    const prev = i > 0 ? raw[i - 1] : undefined;
    if (!isIdentChar(prev)) {
      if (raw.startsWith("undefined", i) && !isIdentChar(raw[i + 9])) {
        out.push("null");
        i += 8;
        continue;
      }
      if (raw.startsWith("NaN", i) && !isIdentChar(raw[i + 3])) {
        out.push("null");
        i += 2;
        continue;
      }
      if (raw.startsWith("-Infinity", i) && !isIdentChar(raw[i + 9])) {
        out.push("null");
        i += 8;
        continue;
      }
      if (raw.startsWith("Infinity", i) && !isIdentChar(raw[i + 8])) {
        out.push("null");
        i += 7;
        continue;
      }
    }

    out.push(ch);
  }

  return out.join("");
}

function parseJsonLenient(raw: string): unknown | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  try {
    return JSON.parse(trimmed) as unknown;
  } catch {
    try {
      return JSON.parse(sanitizeJsObjectLiteralToJson(trimmed)) as unknown;
    } catch {
      return null;
    }
  }
}

function extractAssignedStateFromHtml(html: string, varName: string): Record<string, unknown> | null {
  const assignRe = new RegExp(
    `(?:(?:var|let|const)\\s+)?(?:(?:window|globalThis)\\[["']${varName}["']\\]|(?:window|globalThis)\\.${varName}|${varName})\\s*=\\s*`,
    "g",
  );

  let m: RegExpExecArray | null;
  while ((m = assignRe.exec(html)) !== null) {
    let idx = m.index + m[0].length;
    while (idx < html.length && /\s/.test(html[idx]!)) idx++;

    if (html[idx] === "{") {
      const slice = extractBalancedObjectSlice(html, idx);
      if (!slice) continue;
      const parsed = parseJsonLenient(slice);
      if (isRecord(parsed)) return parsed;
      continue;
    }

    if (html.startsWith("JSON.parse(", idx)) {
      let argIdx = idx + "JSON.parse(".length;
      while (argIdx < html.length && /\s/.test(html[argIdx]!)) argIdx++;
      const quote = html[argIdx];
      if (quote === '"' || quote === "'") {
        const inner = extractQuotedStringSlice(html, argIdx);
        if (inner === null) continue;
        // Unescape JS string literal safely.
        const unescaped =
          quote === '"'
            ? (parseJsonLenient(`"${inner}"`) as string | null)
            : inner.replace(/\\(['"\\/bfnrt])/g, (_all, esc: string) => {
                switch (esc) {
                  case "n":
                    return "\n";
                  case "r":
                    return "\r";
                  case "t":
                    return "\t";
                  case "b":
                    return "\b";
                  case "f":
                    return "\f";
                  default:
                    return esc;
                }
              });
        if (typeof unescaped === "string") {
          const parsed = parseJsonLenient(unescaped);
          if (isRecord(parsed)) return parsed;
        }
      }
    }
  }

  return null;
}

function extractNextDataScriptFromHtml(html: string): Record<string, unknown> | null {
  const scriptRe = /<script\b([^>]*)>([\s\S]*?)<\/script>/gi;
  let m: RegExpExecArray | null;
  while ((m = scriptRe.exec(html)) !== null) {
    const attrs = m[1] ?? "";
    if (!/\bid\s*=\s*(?:"__NEXT_DATA__"|'__NEXT_DATA__'|__NEXT_DATA__\b)/i.test(attrs)) continue;
    const parsed = parseJsonLenient(m[2] ?? "");
    if (isRecord(parsed)) return parsed;
  }
  return extractAssignedStateFromHtml(html, "__NEXT_DATA__");
}

function extractHtmlMeta(html: string, attr: "property" | "name" | "rel", value: string): string | undefined {
  const target = value.toLowerCase();
  const tagRe = /<(?:meta|link)\b[^>]*>/gi;
  let m: RegExpExecArray | null;
  while ((m = tagRe.exec(html)) !== null) {
    const tag = m[0];
    const keyMatch = tag.match(new RegExp(`\\b${attr}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`, "i"));
    const key = (keyMatch?.[1] ?? keyMatch?.[2] ?? "").trim().toLowerCase();
    if (key !== target) continue;
    const contentAttr = attr === "rel" ? "href" : "content";
    const valMatch = tag.match(new RegExp(`\\b${contentAttr}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`, "i"));
    const found = valMatch?.[1] ?? valMatch?.[2];
    if (found && found.trim()) return decodeHtmlEntities(found.trim());
  }
  return undefined;
}

function extractHtmlTitle(html: string): string | undefined {
  const m = html.match(/<title[^>]*>([^<]+)<\/title>/i);
  if (!m) return undefined;
  return decodeHtmlEntities(m[1]!).trim() || undefined;
}

function cleanGuideTitle(raw: string): string {
  return raw
    .replace(/\s*[|–—-]\s*(?:PoE\s*2\s*)?Mobalytics(?:\.gg)?\s*$/i, "")
    .replace(/\s*[|–—-]\s*Path of Exile 2\s*$/i, "")
    .trim();
}

interface ExtractedDocContext {
  /** Outer userGeneratedDocumentBySlugifiedName object (if present). */
  doc?: Record<string, unknown>;
  /** Innermost build data payload containing `buildVariants`, `passiveTree`, etc. */
  data: Record<string, unknown>;
}

function unwrapUserGeneratedDocument(candidate: unknown): ExtractedDocContext | null {
  if (!isRecord(candidate)) return null;

  // Common Apollo path: item.game.documents.userGeneratedDocumentBySlugifiedName
  const gameDocs =
    isRecord(candidate.game) && isRecord(candidate.game.documents)
      ? candidate.game.documents.userGeneratedDocumentBySlugifiedName
      : undefined;
  const directDocs = isRecord(candidate.documents)
    ? candidate.documents.userGeneratedDocumentBySlugifiedName
    : undefined;
  const direct = candidate.userGeneratedDocumentBySlugifiedName;

  const docObj = isRecord(gameDocs)
    ? gameDocs
    : isRecord(directDocs)
      ? directDocs
      : isRecord(direct)
        ? direct
        : null;

  if (!docObj) return null;

  // Mobalytics wraps the actual guide payload in `.data.data` (or occasionally `.data`).
  const level1 = isRecord(docObj.data) ? docObj.data : docObj;
  const level2 = isRecord(level1.data) ? level1.data : level1;
  return { doc: docObj, data: level2 };
}

function hasBuildPayloadShape(obj: Record<string, unknown>): boolean {
  return (
    Array.isArray(obj.buildVariants) ||
    Array.isArray(obj.variants) ||
    (isRecord(obj.passiveTree) && (Array.isArray(obj.equipment) || isRecord(obj.equipment) || Array.isArray(obj.skillGems) || Array.isArray(obj.skillGroups)))
  );
}

function iterateQueryEntries(queries: unknown): unknown[] {
  if (Array.isArray(queries)) return queries;
  if (isRecord(queries)) return Object.values(queries);
  return [];
}

function findDocumentInApolloQueries(queries: unknown): ExtractedDocContext | null {
  const entries = iterateQueryEntries(queries);
  let fallbackVariantCtx: ExtractedDocContext | null = null;

  for (const entry of entries) {
    if (!isRecord(entry)) continue;

    const candidateContainers: unknown[] = [];
    if (isRecord(entry.state)) {
      if (Array.isArray(entry.state.data)) {
        candidateContainers.push(...entry.state.data);
      } else if (entry.state.data !== undefined) {
        candidateContainers.push(entry.state.data);
      }
      candidateContainers.push(entry.state);
    }
    if (Array.isArray(entry.data)) {
      candidateContainers.push(...entry.data);
    } else if (entry.data !== undefined) {
      candidateContainers.push(entry.data);
    }
    candidateContainers.push(entry);

    for (const container of candidateContainers) {
      const ctx = unwrapUserGeneratedDocument(container);
      if (ctx) {
        // Prefer a document that actually has buildVariants or build data if multiple exist.
        if (hasBuildPayloadShape(ctx.data) || (ctx.doc && hasBuildPayloadShape(ctx.doc))) {
          return ctx;
        }
        if (!fallbackVariantCtx) fallbackVariantCtx = ctx;
      } else if (isRecord(container) && hasBuildPayloadShape(container) && !fallbackVariantCtx) {
        fallbackVariantCtx = { data: container };
      }
    }
  }

  return fallbackVariantCtx;
}

function getNested(obj: unknown, path: string[]): unknown {
  let cur: unknown = obj;
  for (const seg of path) {
    if (!isRecord(cur)) return undefined;
    cur = cur[seg];
  }
  return cur;
}

function findMobalyticsDocument(root: Record<string, unknown>): ExtractedDocContext | null {
  // 1. Direct document passed straight to parseMobalyticsPreloadedState(...)
  const directDoc = unwrapUserGeneratedDocument(root);
  if (directDoc) return directDoc;

  // 2. Check known Apollo / Next.js query roots without hardcoding array indices.
  const queryPaths = [
    ["poe2State", "apollo", "graphqlV2", "queries"],
    ["poe2", "apollo", "graphqlV2", "queries"],
    ["apollo", "graphqlV2", "queries"],
    ["apollo", "queries"],
    ["graphqlV2", "queries"],
    ["props", "pageProps", "poe2State", "apollo", "graphqlV2", "queries"],
    ["props", "pageProps", "dehydratedState", "queries"],
    ["props", "pageProps", "apollo", "graphqlV2", "queries"],
  ];

  for (const path of queryPaths) {
    const queries = getNested(root, path);
    if (queries) {
      const found = findDocumentInApolloQueries(queries);
      if (found) return found;
    }
  }

  // 3. Direct build payload passed straight in (or inside __NEXT_DATA__ props.pageProps).
  if (hasBuildPayloadShape(root)) {
    return { data: root };
  }
  const pageProps = getNested(root, ["props", "pageProps"]);
  if (isRecord(pageProps)) {
    for (const key of ["build", "guide", "document", "data", "initialData"]) {
      const sub = pageProps[key];
      if (!isRecord(sub)) continue;
      const ctx = unwrapUserGeneratedDocument(sub);
      if (ctx) return ctx;
      if (hasBuildPayloadShape(sub)) return { data: sub };
    }
  }

  // 4. Bounded BFS fallback for deeply nested `userGeneratedDocumentBySlugifiedName` or `buildVariants`.
  const queue: Array<{ node: unknown; depth: number }> = [{ node: root, depth: 0 }];
  const seen = new WeakSet<object>();
  let visited = 0;
  let fallbackVariantNode: Record<string, unknown> | null = null;

  while (queue.length > 0 && visited < MAX_WALK_NODES) {
    const current = queue.shift()!;
    const { node, depth } = current;
    if (!node || typeof node !== "object") continue;
    if (seen.has(node)) continue;
    seen.add(node);
    visited++;

    if (isRecord(node)) {
      const ctx = unwrapUserGeneratedDocument(node);
      if (ctx) return ctx;
      if (!fallbackVariantNode && hasBuildPayloadShape(node)) {
        fallbackVariantNode = node;
      }
      if (depth < MAX_WALK_DEPTH) {
        for (const val of Object.values(node)) {
          if (val && typeof val === "object") {
            queue.push({ node: val, depth: depth + 1 });
          }
        }
      }
    } else if (Array.isArray(node) && depth < MAX_WALK_DEPTH) {
      for (const item of node) {
        if (item && typeof item === "object") {
          queue.push({ node: item, depth: depth + 1 });
        }
      }
    }
  }

  return fallbackVariantNode ? { data: fallbackVariantNode } : null;
}

function toUniqueNodeIds(raw: unknown): number[] {
  const out: number[] = [];
  const seen = new Set<number>();

  const pushId = (val: unknown): void => {
    if (typeof val === "number" && Number.isFinite(val) && val > 0) {
      const id = Math.trunc(val);
      if (!seen.has(id)) {
        seen.add(id);
        out.push(id);
      }
    } else if (typeof val === "string" && /^\d+$/.test(val.trim())) {
      const id = Number.parseInt(val.trim(), 10);
      if (Number.isFinite(id) && id > 0 && !seen.has(id)) {
        seen.add(id);
        out.push(id);
      }
    } else if (isRecord(val)) {
      pushId(val.id ?? val.nodeId ?? val.passiveId);
    }
  };

  if (Array.isArray(raw)) {
    for (const item of raw) pushId(item);
  } else if (typeof raw === "string") {
    const trimmed = raw.trim();
    if (trimmed.startsWith("[")) {
      const parsed = parseJsonLenient(trimmed);
      if (Array.isArray(parsed)) {
        for (const item of parsed) pushId(item);
      }
    } else if (/^\d+(?:\s*,\s*\d+)*$/.test(trimmed)) {
      for (const part of trimmed.split(",")) pushId(part);
    }
  }

  return out;
}

function appendUniqueIds(target: number[], incoming: number[]): void {
  const seen = new Set(target);
  for (const id of incoming) {
    if (!seen.has(id)) {
      seen.add(id);
      target.push(id);
    }
  }
}

function parseWeaponSetIndex(raw: unknown): 1 | 2 | 3 | null {
  if (typeof raw === "number") {
    if (raw === 1 || raw === 2 || raw === 3) return raw;
    return null;
  }
  if (typeof raw === "string") {
    const norm = raw.trim().toLowerCase();
    if (norm === "1" || norm === "ws1" || norm === "weaponset1" || norm === "set1" || norm === "weapon_set_1") {
      return 1;
    }
    if (norm === "2" || norm === "ws2" || norm === "weaponset2" || norm === "set2" || norm === "weapon_set_2") {
      return 2;
    }
    if (norm === "3" || norm === "ws3" || norm === "weaponset3" || norm === "set3" || norm === "weapon_set_3") {
      return 3;
    }
  }
  return null;
}

function normalizePassiveTree(rawInput: unknown): MobalyticsPassiveTree {
  const result: MobalyticsPassiveTree = {
    mainNodeIds: [],
    weaponSet1NodeIds: [],
    weaponSet2NodeIds: [],
    weaponSet3NodeIds: [],
  };

  let raw = rawInput;
  if (typeof raw === "string") {
    const parsed = parseJsonLenient(raw);
    if (parsed !== null) raw = parsed;
    else {
      result.mainNodeIds = toUniqueNodeIds(raw);
      return result;
    }
  }

  if (Array.isArray(raw)) {
    for (const item of raw) {
      if (isRecord(item)) {
        const ws = parseWeaponSetIndex(item.weaponSet ?? item.set ?? item.weaponSetIndex);
        const ids = toUniqueNodeIds([item]);
        if (ws === 1) appendUniqueIds(result.weaponSet1NodeIds, ids);
        else if (ws === 2) appendUniqueIds(result.weaponSet2NodeIds, ids);
        else if (ws === 3) appendUniqueIds(result.weaponSet3NodeIds, ids);
        else appendUniqueIds(result.mainNodeIds, ids);
      } else {
        appendUniqueIds(result.mainNodeIds, toUniqueNodeIds([item]));
      }
    }
    return result;
  }

  if (!isRecord(raw)) return result;

  // Unwrap wrapper objects like `{ passiveTree: { ... } }`, `{ tree: { ... } }`, or `{ data: { ... } }`.
  const inner =
    isRecord(raw.passiveTree) && !raw.mainNodeIds && !raw.nodes
      ? raw.passiveTree
      : isRecord(raw.tree) && !raw.mainNodeIds && !raw.nodes
        ? raw.tree
        : isRecord(raw.data) && !raw.mainNodeIds && !raw.nodes
          ? raw.data
          : raw;

  const mainSource =
    inner.mainNodeIds ??
    inner.mainNodes ??
    inner.main ??
    inner.nodes ??
    inner.allocatedNodes ??
    inner.defaultNodes;

  // Node-object arrays may carry per-node `weaponSet` annotations.
  if (Array.isArray(mainSource)) {
    for (const item of mainSource) {
      if (isRecord(item)) {
        const ws = parseWeaponSetIndex(item.weaponSet ?? item.set ?? item.weaponSetIndex);
        const ids = toUniqueNodeIds([item]);
        if (ws === 1) appendUniqueIds(result.weaponSet1NodeIds, ids);
        else if (ws === 2) appendUniqueIds(result.weaponSet2NodeIds, ids);
        else if (ws === 3) appendUniqueIds(result.weaponSet3NodeIds, ids);
        else appendUniqueIds(result.mainNodeIds, ids);
      } else {
        appendUniqueIds(result.mainNodeIds, toUniqueNodeIds([item]));
      }
    }
  } else if (mainSource !== undefined) {
    appendUniqueIds(result.mainNodeIds, toUniqueNodeIds(mainSource));
  }

  appendUniqueIds(
    result.weaponSet1NodeIds,
    toUniqueNodeIds(
      inner.weaponSet1NodeIds ??
        inner.weaponSet1Nodes ??
        inner.weaponSet1 ??
        inner.ws1NodeIds ??
        inner.ws1Nodes ??
        inner.ws1 ??
        inner.set1,
    ),
  );
  appendUniqueIds(
    result.weaponSet2NodeIds,
    toUniqueNodeIds(
      inner.weaponSet2NodeIds ??
        inner.weaponSet2Nodes ??
        inner.weaponSet2 ??
        inner.ws2NodeIds ??
        inner.ws2Nodes ??
        inner.ws2 ??
        inner.set2,
    ),
  );
  appendUniqueIds(
    result.weaponSet3NodeIds,
    toUniqueNodeIds(
      inner.weaponSet3NodeIds ??
        inner.weaponSet3Nodes ??
        inner.weaponSet3 ??
        inner.ws3NodeIds ??
        inner.ws3Nodes ??
        inner.ws3 ??
        inner.set3,
    ),
  );

  // Also check nested map/array `weaponSetNodes` / `weaponSets` / `sets`.
  const wsContainer = inner.weaponSetNodes ?? inner.weaponSets ?? inner.sets;
  if (isRecord(wsContainer)) {
    for (const [k, v] of Object.entries(wsContainer)) {
      const ws = parseWeaponSetIndex(k);
      if (ws === 1) appendUniqueIds(result.weaponSet1NodeIds, toUniqueNodeIds(v));
      else if (ws === 2) appendUniqueIds(result.weaponSet2NodeIds, toUniqueNodeIds(v));
      else if (ws === 3) appendUniqueIds(result.weaponSet3NodeIds, toUniqueNodeIds(v));
    }
  } else if (Array.isArray(wsContainer)) {
    for (const entry of wsContainer) {
      if (!isRecord(entry)) continue;
      const ws = parseWeaponSetIndex(entry.weaponSet ?? entry.set ?? entry.index ?? entry.id);
      const ids = toUniqueNodeIds(entry.nodeIds ?? entry.nodes ?? entry.allocatedNodes);
      if (ws === 1) appendUniqueIds(result.weaponSet1NodeIds, ids);
      else if (ws === 2) appendUniqueIds(result.weaponSet2NodeIds, ids);
      else if (ws === 3) appendUniqueIds(result.weaponSet3NodeIds, ids);
    }
  }

  return result;
}

function extractGemName(raw: unknown): string | undefined {
  if (typeof raw === "string") {
    const cleaned = raw.trim();
    return cleaned || undefined;
  }
  if (isRecord(raw)) {
    return pickNonEmptyString(raw.name, raw.displayName, raw.title, raw.gemName, raw.label, raw.slug);
  }
  return undefined;
}

function normalizeWeaponSetsList(rawSets: unknown, rawSingle?: unknown): number[] | undefined {
  const nums = new Set<number>();
  const add = (val: unknown): void => {
    const ws = parseWeaponSetIndex(val);
    if (ws !== null) nums.add(ws);
    else if (typeof val === "number" && Number.isFinite(val) && val > 0) nums.add(Math.trunc(val));
  };

  if (Array.isArray(rawSets)) {
    for (const entry of rawSets) add(entry);
  } else if (rawSets !== undefined && rawSets !== null) {
    add(rawSets);
  }
  if (rawSingle !== undefined && rawSingle !== null) {
    add(rawSingle);
  }

  if (nums.size === 0) return undefined;
  return [...nums].sort((a, b) => a - b);
}

function normalizeSkillGroups(rawInput: unknown): MobalyticsSkillGroup[] {
  let raw = rawInput;
  if (isRecord(raw)) {
    raw = raw.groups ?? raw.items ?? raw.skillGroups ?? raw.skillGems ?? raw.data;
  }
  if (!Array.isArray(raw)) return [];

  const groups: MobalyticsSkillGroup[] = [];
  for (const entry of raw) {
    if (!isRecord(entry)) continue;

    let activeSkill = extractGemName(
      entry.activeSkill ?? entry.active ?? entry.mainSkill ?? entry.mainGem ?? entry.skill,
    );
    const supports: string[] = [];

    const explicitSupports = entry.supports ?? entry.supportGems ?? entry.links;
    if (Array.isArray(explicitSupports)) {
      for (const s of explicitSupports) {
        const name = extractGemName(s);
        if (name && name !== activeSkill) supports.push(name);
      }
    }

    const gemList = entry.gems ?? entry.items;
    if (Array.isArray(gemList)) {
      for (let i = 0; i < gemList.length; i++) {
        const g = gemList[i];
        const name = extractGemName(g);
        if (!name) continue;
        const isSupport = isRecord(g) && typeof g.isSupport === "boolean" ? g.isSupport : undefined;
        if (!activeSkill && (isSupport === false || (isSupport === undefined && i === 0))) {
          activeSkill = name;
        } else if (name !== activeSkill) {
          supports.push(name);
        }
      }
    }

    if (!activeSkill) {
      activeSkill = extractGemName(entry.name ?? entry.title);
    }
    if (!activeSkill) continue;

    const dedupSupports = [...new Set(supports)];
    const weaponSets = normalizeWeaponSetsList(
      entry.weaponSets ?? entry.sets,
      entry.weaponSet ?? entry.set,
    );
    const rawNotes = pickNonEmptyString(entry.notes, entry.note, entry.description);
    const notes = rawNotes ? stripHtmlTags(rawNotes) || undefined : undefined;

    groups.push({
      activeSkill,
      supports: dedupSupports,
      ...(weaponSets ? { weaponSets } : {}),
      ...(notes ? { notes } : {}),
    });
  }

  return groups;
}

function extractTextList(raw: unknown, keys: string[]): string[] {
  if (!Array.isArray(raw)) return [];
  const out: string[] = [];
  const seen = new Set<string>();
  for (const entry of raw) {
    let text: string | undefined;
    if (typeof entry === "string") {
      text = entry.trim();
    } else if (isRecord(entry)) {
      if (entry.empty === true) continue;
      text = pickNonEmptyString(...keys.map((k) => entry[k]));
    }
    if (!text) continue;
    const cleaned = stripHtmlTags(text);
    if (!cleaned || /^empty(?:\s+socket)?$/i.test(cleaned)) continue;
    if (!seen.has(cleaned)) {
      seen.add(cleaned);
      out.push(cleaned);
    }
  }
  return out;
}

function normalizeSingleEquipmentItem(entry: unknown, fallbackSlot?: string): MobalyticsEquipmentItem | null {
  if (!isRecord(entry)) return null;
  const nestedItem = isRecord(entry.item) ? entry.item : undefined;

  const slot =
    pickNonEmptyString(entry.slot, entry.slotName, entry.equipSlot, entry.type, fallbackSlot) ??
    "Unknown";
  const baseType = pickNonEmptyString(
    entry.baseType,
    entry.base,
    entry.baseName,
    nestedItem?.baseType,
    nestedItem?.base,
    nestedItem?.baseName,
  );
  const name = pickNonEmptyString(
    entry.name,
    entry.displayName,
    entry.title,
    entry.uniqueName,
    nestedItem?.name,
    nestedItem?.displayName,
    nestedItem?.title,
    baseType,
  );
  const rarity = pickNonEmptyString(entry.rarity, nestedItem?.rarity);

  const mods: string[] = [];
  const modSeen = new Set<string>();
  const modSources = [
    entry.mods,
    entry.enchantMods,
    entry.implicitMods,
    entry.fracturedMods,
    entry.explicitMods,
    entry.craftedMods,
    entry.affixes,
    entry.stats,
    nestedItem?.mods,
    nestedItem?.implicitMods,
    nestedItem?.explicitMods,
    nestedItem?.affixes,
    nestedItem?.stats,
  ];
  for (const src of modSources) {
    for (const mod of extractTextList(src, ["text", "description", "mod", "label", "name"])) {
      if (!modSeen.has(mod)) {
        modSeen.add(mod);
        mods.push(mod);
      }
    }
  }

  const runes: string[] = [];
  const runeSeen = new Set<string>();
  const runeSources = [
    entry.runes,
    entry.socketedRunes,
    entry.soulCores,
    entry.sockets,
    nestedItem?.runes,
    nestedItem?.socketedRunes,
    nestedItem?.soulCores,
    nestedItem?.sockets,
  ];
  for (const src of runeSources) {
    for (const rune of extractTextList(src, ["name", "runeName", "title", "displayName", "text"])) {
      if (!runeSeen.has(rune)) {
        runeSeen.add(rune);
        runes.push(rune);
      }
    }
  }

  if (!name && !baseType && mods.length === 0 && runes.length === 0) return null;

  return {
    slot,
    name: name ?? baseType ?? "Unknown Item",
    ...(rarity ? { rarity } : {}),
    ...(baseType ? { baseType } : {}),
    ...(mods.length > 0 ? { mods } : {}),
    ...(runes.length > 0 ? { runes } : {}),
  };
}

function normalizeEquipment(rawInput: unknown): MobalyticsEquipmentItem[] {
  let raw = rawInput;
  if (isRecord(raw) && (Array.isArray(raw.items) || isRecord(raw.slots) || isRecord(raw.data))) {
    raw = raw.items ?? raw.slots ?? raw.data;
  }

  const out: MobalyticsEquipmentItem[] = [];
  if (Array.isArray(raw)) {
    for (const entry of raw) {
      const normalized = normalizeSingleEquipmentItem(entry);
      if (normalized) out.push(normalized);
    }
  } else if (isRecord(raw)) {
    for (const [slotKey, entry] of Object.entries(raw)) {
      const normalized = normalizeSingleEquipmentItem(entry, slotKey);
      if (normalized) out.push(normalized);
    }
  }

  return out;
}

function normalizeVariant(
  rawVariant: Record<string, unknown>,
  fallbackData: Record<string, unknown>,
  index: number,
): MobalyticsBuildVariant {
  const name =
    pickNonEmptyString(rawVariant.name, rawVariant.title, rawVariant.label, rawVariant.slug) ??
    `Variant ${index + 1}`;
  const slug = pickNonEmptyString(rawVariant.slug, rawVariant.slugifiedName);
  const pobCode = pickNonEmptyString(
    rawVariant.pobCode,
    rawVariant.pob,
    rawVariant.pathOfBuildingCode,
    rawVariant.exportCode,
  );
  const solvedExileLink = pickNonEmptyString(
    rawVariant.solvedExileLink,
    rawVariant.solvedExileUrl,
    rawVariant.solved_exile_link,
    rawVariant.solvedExile,
  );

  const rawTree =
    rawVariant.passiveTree ??
    rawVariant.passiveSkillTree ??
    rawVariant.passives ??
    rawVariant.tree ??
    fallbackData.passiveTree ??
    fallbackData.passiveSkillTree ??
    fallbackData.passives;

  const rawSkills =
    rawVariant.skillGroups ??
    rawVariant.skillGems ??
    rawVariant.skills ??
    rawVariant.gems ??
    fallbackData.skillGroups ??
    fallbackData.skillGems ??
    fallbackData.skills;

  const rawGear =
    rawVariant.equipment ??
    rawVariant.gear ??
    rawVariant.items ??
    rawVariant.gearItems ??
    rawVariant.loadout ??
    fallbackData.equipment ??
    fallbackData.gear ??
    fallbackData.items;

  return {
    name,
    ...(slug ? { slug } : {}),
    ...(pobCode ? { pobCode } : {}),
    ...(solvedExileLink ? { solvedExileLink } : {}),
    passiveTree: normalizePassiveTree(rawTree),
    skillGroups: normalizeSkillGroups(rawSkills),
    equipment: normalizeEquipment(rawGear),
  };
}

function extractAuthorName(doc: Record<string, unknown> | undefined, data: Record<string, unknown>, fallback?: string): string {
  const candidates = [doc?.author, doc?.creator, doc?.user, data.author, data.creator, data.user];
  for (const c of candidates) {
    if (typeof c === "string" && c.trim()) return c.trim();
    if (isRecord(c)) {
      const name = pickNonEmptyString(c.name, c.displayName, c.username, c.slug);
      if (name) return name;
    }
  }
  return fallback ?? "unknown";
}

function extractPatch(doc: Record<string, unknown> | undefined, data: Record<string, unknown>): string | undefined {
  const direct = pickNonEmptyString(
    doc?.patch,
    doc?.gameVersion,
    doc?.version,
    data.patch,
    data.gameVersion,
    data.version,
    isRecord(doc?.meta) ? doc.meta.patch : undefined,
    isRecord(data.meta) ? data.meta.patch : undefined,
  );
  if (direct) return direct;

  const tags = Array.isArray(doc?.tags) ? doc.tags : Array.isArray(data.tags) ? data.tags : [];
  for (const tag of tags) {
    const str = typeof tag === "string" ? tag : isRecord(tag) ? pickNonEmptyString(tag.name, tag.slug, tag.label) : undefined;
    if (str && /^\d+\.\d+(?:\.\d+)?$/.test(str)) return str;
  }
  return undefined;
}

/**
 * Pure parser that extracts a structured `MobalyticsBuildGuide` from either:
 * - raw Mobalytics PoE 2 HTML containing `window.__PRELOADED_STATE__` (or `__NEXT_DATA__` fallback), OR
 * - an already-parsed preloaded state / Apollo document object.
 *
 * Throws a clear error when the input does not contain recognizable Mobalytics PoE 2 build data
 * (e.g. a JS-only SPA shell or Cloudflare challenge HTML).
 */
export function parseMobalyticsPreloadedState(
  htmlOrState: string | Record<string, unknown>,
  sourceUrl?: string,
): MobalyticsBuildGuide {
  let stateObj: Record<string, unknown> | null = null;
  let htmlFallbackTitle: string | undefined;
  let htmlFallbackUrl: string | undefined;

  if (typeof htmlOrState === "string") {
    const trimmed = htmlOrState.trim();
    if (!trimmed) {
      throw new Error("Mobalytics HTML/state input is empty");
    }

    // If caller passed raw JSON state string directly.
    if (trimmed.startsWith("{")) {
      const parsed = parseJsonLenient(trimmed);
      if (isRecord(parsed)) stateObj = parsed;
    }

    if (!stateObj) {
      htmlFallbackTitle =
        extractHtmlMeta(trimmed, "property", "og:title") ?? extractHtmlTitle(trimmed);
      htmlFallbackUrl =
        extractHtmlMeta(trimmed, "rel", "canonical") ??
        extractHtmlMeta(trimmed, "property", "og:url");

      stateObj =
        extractAssignedStateFromHtml(trimmed, "__PRELOADED_STATE__") ??
        extractNextDataScriptFromHtml(trimmed);
    }

    if (!stateObj) {
      throw new Error(
        "Mobalytics page did not contain __PRELOADED_STATE__ or __NEXT_DATA__ SSR payload (likely JS-only or gated).",
      );
    }
  } else if (isRecord(htmlOrState)) {
    stateObj = htmlOrState;
  } else {
    throw new Error("Invalid Mobalytics state input: expected HTML string or object");
  }

  const ctx = findMobalyticsDocument(stateObj);
  if (!ctx) {
    throw new Error(
      "Could not locate Mobalytics PoE 2 build document (userGeneratedDocumentBySlugifiedName or buildVariants) in preloaded state.",
    );
  }

  const { doc, data } = ctx;
  const rawUrl = pickNonEmptyString(sourceUrl, doc?.url, data.url, htmlFallbackUrl) ?? "";
  const normalizedUrl = rawUrl ? normalizeMobalyticsBuildUrl(rawUrl) : null;
  const url = normalizedUrl?.url ?? rawUrl;

  const titleRaw = pickNonEmptyString(
    doc?.name,
    doc?.title,
    data.name,
    data.title,
    data.guideName,
    htmlFallbackTitle,
    normalizedUrl?.slugFromUrl ? humanizeSlug(normalizedUrl.slugFromUrl) : undefined,
  );
  const title = titleRaw ? cleanGuideTitle(titleRaw) : "Untitled Mobalytics Build";
  const author = extractAuthorName(doc, data, normalizedUrl?.authorFromUrl);
  const patch = extractPatch(doc, data);

  const rawVariantsCandidate =
    data.buildVariants ??
    data.variants ??
    doc?.buildVariants ??
    doc?.variants ??
    data.builds;

  const rawVariantList = Array.isArray(rawVariantsCandidate)
    ? rawVariantsCandidate
    : isRecord(rawVariantsCandidate) && Array.isArray(rawVariantsCandidate.items)
      ? rawVariantsCandidate.items
      : isRecord(rawVariantsCandidate) && Array.isArray(rawVariantsCandidate.data)
        ? rawVariantsCandidate.data
        : [];

  let variants: MobalyticsBuildVariant[];
  if (rawVariantList.length > 0) {
    variants = rawVariantList
      .filter((v): v is Record<string, unknown> => isRecord(v))
      .map((v, idx) => normalizeVariant(v, data, idx));
  } else if (
    data.passiveTree !== undefined ||
    data.skillGems !== undefined ||
    data.skillGroups !== undefined ||
    data.equipment !== undefined ||
    data.gear !== undefined
  ) {
    variants = [normalizeVariant(data, data, 0)];
  } else {
    variants = [];
  }

  const firstVariantRecord = rawVariantList.find((v): v is Record<string, unknown> => isRecord(v));
  const className = pickNonEmptyString(
    data.className,
    data.class,
    data.characterClass,
    doc?.className,
    doc?.class,
    firstVariantRecord?.className,
    firstVariantRecord?.class,
  );
  const ascendancy = pickNonEmptyString(
    data.ascendancy,
    data.ascendancyName,
    doc?.ascendancy,
    doc?.ascendancyName,
    firstVariantRecord?.ascendancy,
    firstVariantRecord?.ascendancyName,
  );

  const pobCode =
    pickNonEmptyString(
      data.pobCode,
      data.pob,
      data.pathOfBuildingCode,
      doc?.pobCode,
      doc?.pob,
    ) ?? variants.find((v) => v.pobCode)?.pobCode;

  const solvedExileLink =
    pickNonEmptyString(
      data.solvedExileLink,
      data.solvedExileUrl,
      data.solved_exile_link,
      data.solvedExile,
      doc?.solvedExileLink,
      doc?.solvedExileUrl,
      doc?.solved_exile_link,
    ) ?? variants.find((v) => v.solvedExileLink)?.solvedExileLink;

  return {
    title,
    author,
    url,
    ...(pobCode ? { pobCode } : {}),
    ...(solvedExileLink ? { solvedExileLink } : {}),
    ...(patch ? { patch } : {}),
    ...(className ? { className } : {}),
    ...(ascendancy ? { ascendancy } : {}),
    variants,
  };
}

/**
 * Fetches a public Mobalytics PoE 2 build guide page with bounded timeout and response size,
 * detects Cloudflare / anti-bot gating via `classifyCloudflareBlock` (never bypassing it),
 * and parses the embedded Apollo `__PRELOADED_STATE__` (or `__NEXT_DATA__`) payload.
 */
export async function fetchMobalyticsBuildGuide(
  url: string,
  opts: FetchMobalyticsBuildGuideOptions = {},
): Promise<MobalyticsBuildGuide> {
  const normalized = normalizeMobalyticsBuildUrl(url);
  if (!normalized) {
    throw new Error(
      `Invalid or unsupported Mobalytics PoE 2 build guide URL: ${url}`,
    );
  }

  const fetchFn = opts.fetchFn ?? opts.fetchImpl ?? globalThis.fetch;
  const timeoutMs =
    typeof opts.timeoutMs === "number" && Number.isFinite(opts.timeoutMs) && opts.timeoutMs > 0
      ? Math.max(100, Math.trunc(opts.timeoutMs))
      : DEFAULT_MOBALYTICS_FETCH_TIMEOUT_MS;
  const maxBytes =
    typeof opts.maxBytes === "number" && Number.isFinite(opts.maxBytes) && opts.maxBytes > 0
      ? Math.max(1024, Math.trunc(opts.maxBytes))
      : DEFAULT_MAX_TEXT_RESPONSE_BYTES;
  const userAgent = resolveUserAgent(opts.userAgent);

  const res = await fetchFn(normalized.url, {
    headers: {
      "user-agent": userAgent,
      accept: "text/html,application/xhtml+xml;q=0.9,*/*;q=0.8",
      "accept-language": "en-US,en;q=0.9",
    },
    signal: AbortSignal.timeout(timeoutMs),
  });

  if (!res.ok) {
    let bodySnippet = "";
    try {
      bodySnippet = await readResponseTextWithCap(
        res,
        Math.min(maxBytes, 64 * 1024),
        `Mobalytics build guide error (${normalized.url})`,
      );
    } catch {
      // ignore error-body read/cap issues when reporting HTTP status
    }

    const cf = classifyCloudflareBlock(res, bodySnippet);
    if (cf.blocked) {
      throw new Error(
        `Mobalytics build guide is Cloudflare/anti-bot gated (${cf.reason ?? `HTTP ${res.status}`}). Open ${normalized.url} in a browser or provide a PoB code directly.`,
      );
    }

    throw new Error(`HTTP ${res.status} fetching Mobalytics build guide (${normalized.url})`);
  }

  const html = await readResponseTextWithCap(
    res,
    maxBytes,
    `Mobalytics build guide (${normalized.url})`,
  );

  const cf = classifyCloudflareBlock(res, html);
  if (cf.blocked) {
    throw new Error(
      `Mobalytics build guide is Cloudflare/anti-bot gated (${cf.reason ?? "challenge"}). Open ${normalized.url} in a browser or provide a PoB code directly.`,
    );
  }

  return parseMobalyticsPreloadedState(html, normalized.url);
}
