/**
 * Pure & bounded YouTube/guide PoB2 link extraction.
 *
 * Extracts directly importable PoB2 share links (`pobb.in`, `pobbin.com`, `pob.party`,
 * `pob.codes`, `pastebin.com`, `poe.ninja/poe2/pob/...`, `maxroll.gg/poe2/pob/...`,
 * Mobalytics PoB exports), written build guides/planners (`mobalytics.gg`, `maxroll.gg`,
 * `poe2db.tw`), and Cloudflare-gated `poe.ninja` character links (tagged with a browser
 * export hint — zero Cloudflare or anti-bot bypass).
 */

import { DEFAULT_MAX_TEXT_RESPONSE_BYTES, readResponseTextWithCap } from "../net/httpLimits.js";
import { resolveUserAgent } from "../net/userAgent.js";
import {
  fetchMobalyticsBuildGuide,
  normalizeMobalyticsBuildUrl,
  type FetchMobalyticsBuildGuideOptions,
  type MobalyticsBuildGuide,
  type MobalyticsBuildVariant,
} from "./mobalytics.js";

export const DEFAULT_YOUTUBE_FETCH_TIMEOUT_MS = 10_000;
export const DEFAULT_YOUTUBE_FETCH_CONCURRENCY = 3;
export const MAX_YOUTUBE_FETCH_CONCURRENCY = 3;
export const DEFAULT_MAX_MOBALYTICS_GUIDES = 3;
export const MAX_MOBALYTICS_GUIDES = 5;

export const NINJA_BROWSER_EXPORT_HINT =
  'Cloudflare-gated poe.ninja character page: open in the shared browser, click "Export to PoB", and feed the exported PoB code into poe2_pob_peer_diff.';

export type PobLinkProvider =
  | "pobb.in"
  | "pobbin.com"
  | "pob.party"
  | "pob.codes"
  | "pastebin.com"
  | "poe.ninja"
  | "maxroll.gg"
  | "mobalytics.gg";

export type GuideLinkProvider =
  | "mobalytics.gg"
  | "maxroll.gg"
  | "poe2db.tw"
  | "poe.ninja";

export interface ExtractedPobLink {
  url: string;
  provider: PobLinkProvider;
  direct_fetchable: true;
  requires_browser_export: false;
  label?: string;
  source_video_url?: string;
  source_video_title?: string;
}

export interface ExtractedGuideLink {
  url: string;
  provider: GuideLinkProvider;
  direct_fetchable: false;
  requires_browser_export: false;
  label?: string;
  source_video_url?: string;
  source_video_title?: string;
}

export interface ExtractedNinjaCharacterLink {
  url: string;
  provider: "poe.ninja";
  direct_fetchable: false;
  requires_browser_export: true;
  browser_export_hint: string;
  character_name?: string;
  label?: string;
  source_video_url?: string;
  source_video_title?: string;
}

export interface ExtractedGuideLinks {
  pob_links: ExtractedPobLink[];
  guide_links: ExtractedGuideLink[];
  ninja_character_links: ExtractedNinjaCharacterLink[];
}

export interface YoutubePobExtraction extends ExtractedGuideLinks {
  video_url: string | null;
  title: string | null;
  channel: string | null;
}

export interface FailedYoutubeUrl {
  url: string;
  normalized_url?: string;
  error: string;
}

export interface FetchYoutubeGuidePobLinksOptions {
  fetchFn?: typeof fetch;
  /** Alias for `fetchFn` matching other `src/meta/*` fetchers. */
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
  maxBytes?: number;
  userAgent?: string;
  /** Max concurrent YouTube watch-page fetches (clamped to 1..3, default 3). */
  concurrency?: number;
}

export interface BatchYoutubePobExtraction extends ExtractedGuideLinks {
  videos: YoutubePobExtraction[];
  failed_urls: FailedYoutubeUrl[];
}

export interface ExtractGuideBuildSourcesOptions extends FetchYoutubeGuidePobLinksOptions {
  /** When true (default), fetches discovered Mobalytics PoE 2 build guides and extracts all variants. */
  fetchMobalyticsGuides?: boolean;
  /** Optional override for Mobalytics build-guide fetching. */
  fetchMobalyticsGuideFn?: (
    url: string,
    opts?: FetchMobalyticsBuildGuideOptions,
  ) => Promise<MobalyticsBuildGuide>;
  /** Max Mobalytics guide pages to fetch per call (clamped to 1..5, default 3). */
  maxMobalyticsGuides?: number;
}

export interface GuideBuildVariantSummary {
  guide_url: string;
  guide_title: string;
  guide_author: string;
  variant_name: string;
  variant_slug?: string;
  pob_code?: string;
  solved_exile_link?: string;
  passive_tree: MobalyticsBuildVariant["passiveTree"];
  skill_groups: MobalyticsBuildVariant["skillGroups"];
  equipment: MobalyticsBuildVariant["equipment"];
}

export interface FailedMobalyticsGuide {
  url: string;
  error: string;
}

export interface GuideBuildSourcesResult extends BatchYoutubePobExtraction {
  mobalytics_guides: MobalyticsBuildGuide[];
  mobalytics_variants: GuideBuildVariantSummary[];
  failed_mobalytics_guides: FailedMobalyticsGuide[];
}

export interface NormalizedYoutubeUrl {
  videoId: string;
  watchUrl: string;
}

const YOUTUBE_VIDEO_ID_RE = /^[A-Za-z0-9_-]{11}$/;
const YOUTUBE_HOSTS = new Set([
  "youtube.com",
  "www.youtube.com",
  "m.youtube.com",
  "music.youtube.com",
  "youtu.be",
]);

const POBB_IN_RESERVED_PATHS = new Set([
  "about",
  "api",
  "auth",
  "favicon.ico",
  "login",
  "logout",
  "privacy",
  "robots.txt",
  "signup",
  "static",
  "terms",
]);

const PASTEBIN_RESERVED_PATHS = new Set([
  "api",
  "archive",
  "contact",
  "doc_api",
  "doc_scraping_api",
  "faq",
  "languages",
  "login",
  "messages",
  "pro",
  "raw",
  "search",
  "settings",
  "signup",
  "tools",
  "trends",
  "u",
]);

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

function decodeHtmlEntities(input: string): string {
  let out = input;
  for (let pass = 0; pass < 2; pass++) {
    const next = out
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
    if (next === out) break;
    out = next;
  }
  return out;
}

function decodeTextEscapes(raw: string): string {
  let s = raw;
  // Decode JSON \uXXXX escapes (e.g. \u0026 -> &, \u003d -> =, \u002f -> /).
  s = s.replace(/\\u([0-9a-fA-F]{4})/g, (_m, hex: string) =>
    String.fromCharCode(Number.parseInt(hex, 16)),
  );
  // Decode JSON escaped forward slashes (https:\/\/pobb.in\/abc -> https://pobb.in/abc).
  s = s.replace(/\\\//g, "/");
  // Turn literal JSON escaped newlines/tabs into actual whitespace so per-line labels work on raw JSON text.
  s = s.replace(/(?<!\\)\\r\\n/g, "\n").replace(/(?<!\\)\\n/g, "\n").replace(/(?<!\\)\\t/g, "\t");
  // Decode HTML entities (&amp;, &quot;, &#39;, etc.).
  s = decodeHtmlEntities(s);
  return s;
}

function cleanTrailingUrlPunctuation(url: string): string {
  return url.replace(/[.,;:!?)\]>'"`\\]+$/, "");
}

function unwrapYoutubeRedirect(rawCandidate: string): string | null {
  const cleaned = cleanTrailingUrlPunctuation(rawCandidate.trim());
  if (!cleaned) return null;

  let parsed: URL;
  try {
    parsed = cleaned.startsWith("/redirect?")
      ? new URL(cleaned, "https://www.youtube.com")
      : new URL(cleaned);
  } catch {
    return null;
  }

  const host = parsed.hostname.toLowerCase();
  const isYoutubeRedirect =
    (host === "youtube.com" || host === "www.youtube.com" || host === "m.youtube.com") &&
    parsed.pathname === "/redirect";

  if (!isYoutubeRedirect) {
    return cleaned;
  }

  let target = parsed.searchParams.get("q");
  if (!target) return null;
  target = target.trim();

  // Handle occasional double percent-encoding inside YouTube redirect `q` params.
  if (/^https?%3A%2F%2F/i.test(target)) {
    try {
      target = decodeURIComponent(target);
    } catch {
      // keep partially decoded value
    }
  }

  target = cleanTrailingUrlPunctuation(decodeHtmlEntities(target));
  if (!/^https?:\/\//i.test(target)) {
    // Some redirect targets omit scheme (e.g. q=pobb.in/AbCd1234).
    if (/^(?:www\.)?(?:pobb\.in|pobbin\.com|pob\.party|pob\.codes|pastebin\.com|poe2?\.ninja|maxroll\.gg|mobalytics\.gg|poe2db\.tw)\//i.test(target)) {
      target = `https://${target}`;
    } else {
      return null;
    }
  }
  return target;
}

function sanitizeLabel(raw: string): string | undefined {
  let stripped = raw
    .replace(/\s+/g, " ")
    .replace(/^[\s•·▪▸►▶➤➜→\-*#>|+~:=&,;/]+/, "")
    .replace(/[\s:\-–—|→=>•,.;&/]+$/, "")
    .trim();

  // Unwrap outer matching (...) or [...] wrappers (e.g. "(Level 98 Autobomber)"),
  // and strip unmatched leading/trailing brackets without breaking balanced "(1.0.1)".
  for (let i = 0; i < 2; i++) {
    if (
      (stripped.startsWith("(") && stripped.endsWith(")")) ||
      (stripped.startsWith("[") && stripped.endsWith("]"))
    ) {
      stripped = stripped.slice(1, -1).trim();
    } else if (stripped.startsWith("(") && !stripped.includes(")")) {
      stripped = stripped.slice(1).trim();
    } else if (stripped.endsWith(")") && !stripped.includes("(")) {
      stripped = stripped.slice(0, -1).trim();
    } else if (stripped.startsWith("[") && !stripped.includes("]")) {
      stripped = stripped.slice(1).trim();
    } else if (stripped.endsWith("]") && !stripped.includes("[")) {
      stripped = stripped.slice(0, -1).trim();
    } else {
      break;
    }
  }

  stripped = stripped
    .replace(/^[\s•·▪▸►▶➤➜→\-*#>|+~:=&,;/]+/, "")
    .replace(/[\s:\-–—|→=>•,.;&/]+$/, "")
    .trim();

  if (!stripped || stripped.length < 2) return undefined;
  // Reject HTML/JSON attribute markup fragments or bare URLs.
  if (/[<>{}]/.test(stripped)) return undefined;
  if (/\b(?:href|src|content|url)\s*[:=]\s*["']?$/i.test(raw.trim())) return undefined;
  if (/^["']?(?:url|href|src|content|shortDescription|simpleText)["']?$/i.test(stripped)) return undefined;
  if (/^https?:\/\//i.test(stripped) || /^\/redirect\?/i.test(stripped)) return undefined;
  if (!/[A-Za-z0-9]/.test(stripped)) return undefined;

  return stripped.length > 80 ? `${stripped.slice(0, 77).trimEnd()}...` : stripped;
}

function extractContextLabel(
  line: string,
  matchStart: number,
  matchEnd: number,
  prevMatchEnd: number,
  nextMatchStart: number,
): string | undefined {
  // 1. Markdown link: [Label](url)
  const beforeMatch = line.slice(prevMatchEnd, matchStart);
  const mdMatch = beforeMatch.match(/\[([^\]\r\n]{2,90})\]\(\s*$/);
  if (mdMatch) {
    const label = sanitizeLabel(mdMatch[1]!);
    if (label) return label;
  }

  // 2. HTML anchor text: <a ...href="url"...>Label</a>
  const afterToNext = line.slice(matchEnd, nextMatchStart);
  const anchorMatch = afterToNext.match(/^["']?\s*[^>]*>([^<]{2,90})<\/a>/i);
  if (anchorMatch && /\bhref\s*=\s*["']?$/i.test(beforeMatch)) {
    const label = sanitizeLabel(anchorMatch[1]!);
    if (label) return label;
  }

  // 3. Same-line prefix before the URL (bounded by any previous URL on the line).
  const prefixRaw = beforeMatch.trim();
  if (prefixRaw && !/[<>{}=]/.test(prefixRaw) && !/["']\s*:\s*["']?$/.test(prefixRaw)) {
    const label = sanitizeLabel(prefixRaw);
    if (label) return label;
  }

  // 4. Same-line suffix after the URL (bounded by any next URL on the line), e.g. "https://pobb.in/abc - Endgame Crit PoB".
  const suffixRaw = afterToNext.trim();
  if (suffixRaw && !/[<>{}=]/.test(suffixRaw) && !/^["']\s*[,}\]]/.test(suffixRaw)) {
    const label = sanitizeLabel(suffixRaw);
    if (label) return label;
  }

  return undefined;
}

type ClassifiedLink =
  | { kind: "pob"; dedupKey: string; item: ExtractedPobLink }
  | { kind: "guide"; dedupKey: string; item: ExtractedGuideLink }
  | { kind: "ninja_character"; dedupKey: string; item: ExtractedNinjaCharacterLink };

function stripTrackingParams(url: URL): void {
  for (const key of [...url.searchParams.keys()]) {
    if (TRACKING_QUERY_PARAMS.has(key.toLowerCase())) {
      url.searchParams.delete(key);
    }
  }
}

function normalizeCanonicalUrl(parsed: URL, opts: { stripHash?: boolean; normalizeHost?: string } = {}): string {
  const copy = new URL(parsed.toString());
  copy.protocol = "https:";
  const bareHost = copy.hostname.toLowerCase().replace(/^www\./, "");
  copy.hostname = opts.normalizeHost ?? bareHost;
  stripTrackingParams(copy);
  if (opts.stripHash) {
    copy.hash = "";
  }
  let out = copy.toString();
  if (copy.pathname.length > 1 && copy.pathname.endsWith("/")) {
    copy.pathname = copy.pathname.replace(/\/+$/, "");
    out = copy.toString();
  }
  return out;
}

function safeDecodeSegment(seg: string): string {
  try {
    return decodeURIComponent(seg);
  } catch {
    return seg;
  }
}

function classifyUrl(rawUrl: string, label?: string): ClassifiedLink | null {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return null;
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return null;

  const host = parsed.hostname.toLowerCase().replace(/^www\./, "");
  const pathname = parsed.pathname.replace(/\/+$/, "") || "/";
  const segments = pathname.split("/").filter(Boolean);

  // --- 1. pobb.in ---
  if (host === "pobb.in") {
    if (segments.length === 0) return null;
    const first = segments[0]!.toLowerCase();
    if (POBB_IN_RESERVED_PATHS.has(first)) return null;
    let idKey: string | null = null;
    if (
      first === "u" &&
      (segments.length === 3 || (segments.length === 4 && segments[3]!.toLowerCase() === "raw")) &&
      /^[A-Za-z0-9_-]{2,}$/.test(segments[2]!)
    ) {
      idKey = `u/${segments[1]!}/${segments[2]!}`;
    } else if (
      (segments.length === 1 || (segments.length === 2 && segments[1]!.toLowerCase() === "raw")) &&
      /^[A-Za-z0-9_-]{3,}$/.test(segments[0]!)
    ) {
      idKey = segments[0]!;
    }
    if (!idKey) return null;
    const canonical = `https://pobb.in/${idKey}`;
    return {
      kind: "pob",
      dedupKey: `pob:pobb.in/${idKey}`,
      item: {
        url: canonical,
        provider: "pobb.in",
        direct_fetchable: true,
        requires_browser_export: false,
        ...(label ? { label } : {}),
      },
    };
  }

  // --- 2. pobbin.com ---
  if (host === "pobbin.com") {
    if (segments.length === 0) return null;
    if (POBB_IN_RESERVED_PATHS.has(segments[0]!.toLowerCase())) return null;
    if (!/^[A-Za-z0-9_-]{3,}$/.test(segments[0]!)) return null;
    const id = segments[0]!;
    const canonical = `https://pobbin.com/${id}`;
    return {
      kind: "pob",
      dedupKey: `pob:pobbin.com/${id}`,
      item: {
        url: canonical,
        provider: "pobbin.com",
        direct_fetchable: true,
        requires_browser_export: false,
        ...(label ? { label } : {}),
      },
    };
  }

  // --- 3. pob.party ---
  if (host === "pob.party") {
    if (segments.length === 0) return null;
    const firstLower = segments[0]!.toLowerCase();
    if (POBB_IN_RESERVED_PATHS.has(firstLower)) return null;
    const id = firstLower === "share" ? segments[1] : segments[0];
    if (!id || !/^[A-Za-z0-9_-]{3,}$/.test(id)) return null;
    const canonical = firstLower === "share" ? `https://pob.party/share/${id}` : `https://pob.party/${id}`;
    return {
      kind: "pob",
      dedupKey: `pob:pob.party/${id}`,
      item: {
        url: canonical,
        provider: "pob.party",
        direct_fetchable: true,
        requires_browser_export: false,
        ...(label ? { label } : {}),
      },
    };
  }

  // --- 4. pob.codes ---
  if (host === "pob.codes") {
    if (segments.length >= 2 && segments[0]!.toLowerCase() === "b" && /^[A-Za-z0-9_-]{3,}$/.test(segments[1]!)) {
      const id = segments[1]!;
      return {
        kind: "pob",
        dedupKey: `pob:pob.codes/b/${id}`,
        item: {
          url: `https://pob.codes/b/${id}`,
          provider: "pob.codes",
          direct_fetchable: true,
          requires_browser_export: false,
          ...(label ? { label } : {}),
        },
      };
    }
    return null;
  }

  // --- 5. pastebin.com ---
  if (host === "pastebin.com") {
    if (segments.length === 0) return null;
    const firstLower = segments[0]!.toLowerCase();
    let pasteId: string | undefined;
    if (firstLower === "raw" && segments.length >= 2) {
      pasteId = segments[1];
    } else if (!PASTEBIN_RESERVED_PATHS.has(firstLower)) {
      pasteId = segments[0];
    }
    if (!pasteId || !/^[A-Za-z0-9]{4,}$/.test(pasteId)) return null;
    const canonical = `https://pastebin.com/${pasteId}`;
    return {
      kind: "pob",
      dedupKey: `pob:pastebin.com/${pasteId}`,
      item: {
        url: canonical,
        provider: "pastebin.com",
        direct_fetchable: true,
        requires_browser_export: false,
        ...(label ? { label } : {}),
      },
    };
  }

  // --- 6. poe.ninja / poe2.ninja ---
  if (host === "poe.ninja" || host === "poe2.ninja") {
    const isPoe2Host = host === "poe2.ninja";
    const poe2Segments =
      segments[0]?.toLowerCase() === "poe2"
        ? segments.slice(1)
        : isPoe2Host
          ? segments
          : null;

    if (!poe2Segments || poe2Segments.length === 0) return null;

    const section = poe2Segments[0]!.toLowerCase();

    // Direct PoB share link: poe.ninja/poe2/pob/<id>
    if (section === "pob" && poe2Segments.length >= 2 && /^[A-Za-z0-9_-]{3,}$/.test(poe2Segments[1]!)) {
      const id = poe2Segments[1]!;
      const canonical = `https://poe.ninja/poe2/pob/${id}`;
      return {
        kind: "pob",
        dedupKey: `pob:poe.ninja/poe2/pob/${id}`,
        item: {
          url: canonical,
          provider: "poe.ninja",
          direct_fetchable: true,
          requires_browser_export: false,
          ...(label ? { label } : {}),
        },
      };
    }

    // Cloudflare-gated character link:
    //   poe.ninja/poe2/profile/<account>/character/<character>
    //   poe.ninja/poe2/builds/<league>/character/<account>/<character>
    //   poe.ninja/poe2/builds/.../character/<character>
    const charIdx = poe2Segments.findIndex((seg) => seg.toLowerCase() === "character");
    if ((section === "profile" || section === "builds") && charIdx >= 1 && poe2Segments.length > charIdx + 1) {
      const normalizedPath = `/poe2/${poe2Segments.join("/")}`;
      const copy = new URL(parsed.toString());
      copy.pathname = normalizedPath;
      const canonical = normalizeCanonicalUrl(copy, { normalizeHost: "poe.ninja" });
      const rawCharName = poe2Segments[poe2Segments.length - 1]!;
      const character_name = safeDecodeSegment(rawCharName).trim() || undefined;
      return {
        kind: "ninja_character",
        dedupKey: `ninja_char:${canonical.toLowerCase()}`,
        item: {
          url: canonical,
          provider: "poe.ninja",
          direct_fetchable: false,
          requires_browser_export: true,
          browser_export_hint: NINJA_BROWSER_EXPORT_HINT,
          ...(character_name ? { character_name } : {}),
          ...(label ? { label } : {}),
        },
      };
    }

    // Non-character PoE2 ladder/builds overview URL (not direct PoB, not character page)
    if (section === "builds" && poe2Segments.length >= 2) {
      const copy = new URL(parsed.toString());
      copy.pathname = `/poe2/${poe2Segments.join("/")}`;
      const canonical = normalizeCanonicalUrl(copy, { normalizeHost: "poe.ninja" });
      return {
        kind: "guide",
        dedupKey: `guide:${canonical.toLowerCase()}`,
        item: {
          url: canonical,
          provider: "poe.ninja",
          direct_fetchable: false,
          requires_browser_export: false,
          ...(label ? { label } : {}),
        },
      };
    }

    return null;
  }

  // --- 7. maxroll.gg ---
  if (host === "maxroll.gg") {
    if (segments[0]?.toLowerCase() !== "poe2" || segments.length < 2) return null;
    const section = segments[1]!.toLowerCase();

    if (section === "pob" && segments.length >= 3 && /^[A-Za-z0-9_-]{3,}$/.test(segments[2]!)) {
      const id = segments[2]!;
      return {
        kind: "pob",
        dedupKey: `pob:maxroll.gg/poe2/pob/${id}`,
        item: {
          url: `https://maxroll.gg/poe2/pob/${id}`,
          provider: "maxroll.gg",
          direct_fetchable: true,
          requires_browser_export: false,
          ...(label ? { label } : {}),
        },
      };
    }

    if ((section === "build-guides" || section === "planner") && segments.length >= 3) {
      const canonical = normalizeCanonicalUrl(parsed);
      return {
        kind: "guide",
        dedupKey: `guide:${canonical.toLowerCase()}`,
        item: {
          url: canonical,
          provider: "maxroll.gg",
          direct_fetchable: false,
          requires_browser_export: false,
          ...(label ? { label } : {}),
        },
      };
    }

    return null;
  }

  // --- 8. mobalytics.gg ---
  if (host === "mobalytics.gg") {
    const gameSeg = segments[0]?.toLowerCase();
    if ((gameSeg !== "poe2" && gameSeg !== "poe-2") || segments.length < 2) return null;
    const section = segments[1]!.toLowerCase();

    const isExplicitPobExport =
      section === "pob" ||
      (section === "profile" &&
        (segments.some((seg) => seg.toLowerCase() === "pob" || /\.pob$/i.test(seg) || /\.xml$/i.test(seg)) ||
          parsed.searchParams.get("export")?.toLowerCase() === "pob" ||
          parsed.searchParams.get("format")?.toLowerCase() === "pob" ||
          parsed.searchParams.has("pob")));

    if (isExplicitPobExport) {
      const canonical = normalizeCanonicalUrl(parsed);
      return {
        kind: "pob",
        dedupKey: `pob:${canonical}`,
        item: {
          url: canonical,
          provider: "mobalytics.gg",
          direct_fetchable: true,
          requires_browser_export: false,
          ...(label ? { label } : {}),
        },
      };
    }

    if ((section === "builds" || section === "planner" || section === "profile") && segments.length >= 3) {
      const canonical = normalizeCanonicalUrl(parsed);
      return {
        kind: "guide",
        dedupKey: `guide:${canonical.toLowerCase()}`,
        item: {
          url: canonical,
          provider: "mobalytics.gg",
          direct_fetchable: false,
          requires_browser_export: false,
          ...(label ? { label } : {}),
        },
      };
    }

    return null;
  }

  // --- 9. poe2db.tw ---
  if (host === "poe2db.tw") {
    if (segments.length === 0) return null;
    const canonical = normalizeCanonicalUrl(parsed);
    return {
      kind: "guide",
      dedupKey: `guide:${canonical.toLowerCase()}`,
      item: {
        url: canonical,
        provider: "poe2db.tw",
        direct_fetchable: false,
        requires_browser_export: false,
        ...(label ? { label } : {}),
      },
    };
  }

  return null;
}

const LINE_URL_CANDIDATE_RE =
  /(https?:\/\/[^\s"'<>)\]`{}\\\u2026]+)|((?:^|[\s"'=(<>[])(\/redirect\?[^\s"'<>)\]`{}\\\u2026]+))/gi;

/**
 * Pure, synchronous, zero-network extractor of PoE2 PoB, guide, and poe.ninja character URLs
 * from arbitrary plain text, HTML, Markdown, or JSON snippets.
 */
export function extractPobLinksFromText(text: string): ExtractedGuideLinks {
  if (!text) {
    return { pob_links: [], guide_links: [], ninja_character_links: [] };
  }

  const decoded = decodeTextEscapes(text);
  const pobMap = new Map<string, ExtractedPobLink>();
  const guideMap = new Map<string, ExtractedGuideLink>();
  const ninjaCharMap = new Map<string, ExtractedNinjaCharacterLink>();

  const lines = decoded.split(/\r?\n/);

  for (const line of lines) {
    if (!line.includes("://") && !line.includes("/redirect?")) continue;

    interface LineMatch {
      raw: string;
      start: number;
      end: number;
    }

    const matches: LineMatch[] = [];
    LINE_URL_CANDIDATE_RE.lastIndex = 0;
    let m: RegExpExecArray | null;
    while ((m = LINE_URL_CANDIDATE_RE.exec(line)) !== null) {
      if (m[1]) {
        matches.push({ raw: m[1], start: m.index, end: m.index + m[1].length });
      } else if (m[3]) {
        const start = m.index + m[0].indexOf(m[3]);
        matches.push({ raw: m[3], start, end: start + m[3].length });
      }
    }

    for (let i = 0; i < matches.length; i++) {
      const cur = matches[i]!;
      const prevEnd = i > 0 ? matches[i - 1]!.end : 0;
      const nextStart = i + 1 < matches.length ? matches[i + 1]!.start : line.length;

      const resolvedUrl = unwrapYoutubeRedirect(cur.raw);
      if (!resolvedUrl) continue;

      const label = extractContextLabel(line, cur.start, cur.end, prevEnd, nextStart);
      const classified = classifyUrl(resolvedUrl, label);
      if (!classified) continue;

      if (classified.kind === "pob") {
        const existing = pobMap.get(classified.dedupKey);
        if (!existing) {
          pobMap.set(classified.dedupKey, classified.item);
        } else if (!existing.label && classified.item.label) {
          existing.label = classified.item.label;
        }
      } else if (classified.kind === "guide") {
        const existing = guideMap.get(classified.dedupKey);
        if (!existing) {
          guideMap.set(classified.dedupKey, classified.item);
        } else if (!existing.label && classified.item.label) {
          existing.label = classified.item.label;
        }
      } else {
        const existing = ninjaCharMap.get(classified.dedupKey);
        if (!existing) {
          ninjaCharMap.set(classified.dedupKey, classified.item);
        } else if (!existing.label && classified.item.label) {
          existing.label = classified.item.label;
        }
      }
    }
  }

  return {
    pob_links: [...pobMap.values()],
    guide_links: [...guideMap.values()],
    ninja_character_links: [...ninjaCharMap.values()],
  };
}

/**
 * Extracts a balanced `{ ... }` JSON object starting at `openBraceIndex` in O(N) time,
 * respecting quoted strings and backslash escapes.
 */
function extractBalancedJsonObject(source: string, openBraceIndex: number): unknown | null {
  if (openBraceIndex < 0 || source[openBraceIndex] !== "{") return null;

  let depth = 0;
  let inString = false;
  let escaped = false;

  for (let i = openBraceIndex; i < source.length; i++) {
    const ch = source[i]!;
    if (inString) {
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
    } else if (ch === "{") {
      depth++;
    } else if (ch === "}") {
      depth--;
      if (depth === 0) {
        const slice = source.slice(openBraceIndex, i + 1);
        try {
          return JSON.parse(slice) as unknown;
        } catch {
          return null;
        }
      }
    }
  }
  return null;
}

function extractAssignedJsonObject(html: string, varName: string): Record<string, unknown> | null {
  const assignRe = new RegExp(
    `(?:(?:var|let|const)\\s+)?(?:window\\[["']${varName}["']\\]|window\\.${varName}|${varName})\\s*=\\s*\\{`,
    "g",
  );
  let m: RegExpExecArray | null;
  while ((m = assignRe.exec(html)) !== null) {
    const openBraceIdx = m.index + m[0].length - 1;
    const parsed = extractBalancedJsonObject(html, openBraceIdx);
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      return parsed as Record<string, unknown>;
    }
  }
  return null;
}

function decodeJsonStringLiteral(rawEscaped: string): string {
  try {
    return JSON.parse(`"${rawEscaped}"`) as string;
  } catch {
    return decodeTextEscapes(rawEscaped);
  }
}

function extractJsonStringFieldFallback(html: string, fieldName: string): string | null {
  const re = new RegExp(`"${fieldName}"\\s*:\\s*"((?:[^"\\\\]|\\\\.)*)"`);
  const m = html.match(re);
  if (!m) return null;
  return decodeJsonStringLiteral(m[1]!);
}

interface AttributedCommandRun {
  startIndex?: unknown;
  length?: unknown;
  onTap?: {
    innertubeCommand?: {
      urlEndpoint?: {
        url?: unknown;
      };
    };
  };
}

interface AttributedDescriptionNode {
  content?: unknown;
  commandRuns?: unknown;
}

function reconstructAttributedDescription(node: AttributedDescriptionNode): string | null {
  if (typeof node.content !== "string" || !node.content) return null;
  let text = node.content;
  const extraUrls: string[] = [];

  if (Array.isArray(node.commandRuns)) {
    const replacements: Array<{ start: number; end: number; url: string }> = [];
    for (const runRaw of node.commandRuns) {
      if (!runRaw || typeof runRaw !== "object") continue;
      const run = runRaw as AttributedCommandRun;
      const rawUrl = run.onTap?.innertubeCommand?.urlEndpoint?.url;
      if (typeof rawUrl !== "string" || !rawUrl.trim()) continue;
      const unwrapped = unwrapYoutubeRedirect(decodeTextEscapes(rawUrl)) ?? rawUrl;

      const start = typeof run.startIndex === "number" ? run.startIndex : -1;
      const len = typeof run.length === "number" ? run.length : -1;
      if (start >= 0 && len > 0 && start + len <= text.length) {
        replacements.push({ start, end: start + len, url: unwrapped });
      } else {
        extraUrls.push(unwrapped);
      }
    }

    // Splice from right to left so earlier character offsets remain valid.
    replacements.sort((a, b) => b.start - a.start);
    let lastStart = text.length + 1;
    for (const rep of replacements) {
      if (rep.end > lastStart) {
        extraUrls.push(rep.url);
        continue;
      }
      const existingSlice = text.slice(rep.start, rep.end);
      // Only replace slices that look like URLs/domains (avoid erasing plain button text).
      if (/https?:\/\/|\.[a-z]{2,}\//i.test(existingSlice) || existingSlice.includes("...") || existingSlice.includes("\u2026")) {
        text = `${text.slice(0, rep.start)}${rep.url}${text.slice(rep.end)}`;
        lastStart = rep.start;
      } else {
        extraUrls.push(`${existingSlice}: ${rep.url}`);
      }
    }
  }

  return extraUrls.length ? `${text}\n${extraUrls.join("\n")}` : text;
}

function collectAttributedDescriptionsFromObject(root: unknown, out: string[], seen = new WeakSet<object>()): void {
  if (!root || typeof root !== "object") return;
  if (seen.has(root)) return;
  seen.add(root);

  if (Array.isArray(root)) {
    for (const el of root) {
      collectAttributedDescriptionsFromObject(el, out, seen);
    }
    return;
  }

  const rec = root as Record<string, unknown>;
  for (const [key, val] of Object.entries(rec)) {
    if (
      (key === "attributedDescription" || key === "attributedDescriptionBodyText") &&
      val &&
      typeof val === "object" &&
      !Array.isArray(val)
    ) {
      const reconstructed = reconstructAttributedDescription(val as AttributedDescriptionNode);
      if (reconstructed) out.push(reconstructed);
    } else if (val && typeof val === "object") {
      collectAttributedDescriptionsFromObject(val, out, seen);
    }
  }
}

function collectInlineAttributedDescriptions(html: string): string[] {
  const out: string[] = [];
  const re = /"(?:attributedDescription|attributedDescriptionBodyText)"\s*:\s*\{/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(html)) !== null) {
    const openBraceIdx = m.index + m[0].length - 1;
    const parsed = extractBalancedJsonObject(html, openBraceIdx);
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      const reconstructed = reconstructAttributedDescription(parsed as AttributedDescriptionNode);
      if (reconstructed) out.push(reconstructed);
    }
  }
  return out;
}

function extractHtmlMetaContent(html: string, attrName: "property" | "name" | "itemprop", expectedValue: string): string | null {
  const target = expectedValue.toLowerCase();
  const tagRe = /<(?:meta|link)\b[^>]*>/gi;
  let m: RegExpExecArray | null;
  while ((m = tagRe.exec(html)) !== null) {
    const tag = m[0];
    const keyMatch = tag.match(new RegExp(`\\b${attrName}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`, "i"));
    const foundKey = (keyMatch?.[1] ?? keyMatch?.[2] ?? "").trim().toLowerCase();
    if (foundKey !== target) continue;

    const contentMatch = tag.match(/\bcontent\s*=\s*(?:"([^"]*)"|'([^']*)')/i);
    if (contentMatch) {
      const val = decodeHtmlEntities((contentMatch[1] ?? contentMatch[2] ?? "").trim());
      if (val) return val;
    }
  }
  return null;
}

function getNestedString(obj: unknown, path: string[]): string | null {
  let cur: unknown = obj;
  for (const seg of path) {
    if (!cur || typeof cur !== "object" || Array.isArray(cur)) return null;
    cur = (cur as Record<string, unknown>)[seg];
  }
  return typeof cur === "string" && cur.trim() ? cur.trim() : null;
}

/**
 * Extracts video metadata (title, channel) and PoE2 PoB / guide / poe.ninja links
 * from a YouTube watch page's HTML (`ytInitialPlayerResponse`, `attributedDescription`,
 * and `og:description` / `<meta>` fallbacks).
 */
export function extractPobLinksFromYoutubeHtml(html: string, videoUrl?: string): YoutubePobExtraction {
  const playerResponse = extractAssignedJsonObject(html, "ytInitialPlayerResponse");
  const initialData = extractAssignedJsonObject(html, "ytInitialData");

  // --- Title ---
  let title =
    getNestedString(playerResponse, ["videoDetails", "title"]) ??
    getNestedString(playerResponse, ["microformat", "playerMicroformatRenderer", "title", "simpleText"]) ??
    extractHtmlMetaContent(html, "property", "og:title") ??
    extractHtmlMetaContent(html, "name", "title");

  if (!title) {
    const titleTag = html.match(/<title[^>]*>([^<]+)<\/title>/i);
    if (titleTag) {
      title = decodeHtmlEntities(titleTag[1]!).replace(/\s*-\s*YouTube\s*$/i, "").trim() || null;
    }
  } else {
    title = title.replace(/\s*-\s*YouTube\s*$/i, "").trim() || null;
  }

  // --- Channel ---
  let channel =
    getNestedString(playerResponse, ["videoDetails", "author"]) ??
    getNestedString(playerResponse, ["microformat", "playerMicroformatRenderer", "ownerChannelName"]) ??
    extractHtmlMetaContent(html, "itemprop", "name") ??
    extractHtmlMetaContent(html, "name", "author");

  if (!channel) {
    const fallbackAuthor =
      extractJsonStringFieldFallback(html, "ownerChannelName") ??
      extractJsonStringFieldFallback(html, "author");
    if (fallbackAuthor?.trim()) {
      channel = fallbackAuthor.trim();
    }
  }

  // --- Canonical video URL ---
  let resolvedVideoUrl: string | null = null;
  if (videoUrl?.trim()) {
    const normalized = normalizeYoutubeWatchUrl(videoUrl);
    resolvedVideoUrl = normalized ? normalized.watchUrl : videoUrl.trim();
  } else {
    const videoId =
      getNestedString(playerResponse, ["videoDetails", "videoId"]) ??
      extractJsonStringFieldFallback(html, "videoId");
    if (videoId && YOUTUBE_VIDEO_ID_RE.test(videoId)) {
      resolvedVideoUrl = `https://www.youtube.com/watch?v=${videoId}`;
    } else {
      const ogUrl = extractHtmlMetaContent(html, "property", "og:url");
      if (ogUrl) {
        const normalized = normalizeYoutubeWatchUrl(ogUrl);
        resolvedVideoUrl = normalized ? normalized.watchUrl : ogUrl;
      }
    }
  }

  // --- Descriptions ---
  const descriptionParts: string[] = [];

  const shortDescription =
    getNestedString(playerResponse, ["videoDetails", "shortDescription"]) ??
    getNestedString(playerResponse, ["microformat", "playerMicroformatRenderer", "description", "simpleText"]) ??
    extractJsonStringFieldFallback(html, "shortDescription");

  if (shortDescription) {
    descriptionParts.push(shortDescription);
  }

  const attributedDescriptions: string[] = [];
  if (initialData) {
    collectAttributedDescriptionsFromObject(initialData, attributedDescriptions);
  }
  if (attributedDescriptions.length === 0) {
    attributedDescriptions.push(...collectInlineAttributedDescriptions(html));
  }
  for (const desc of attributedDescriptions) {
    descriptionParts.push(desc);
  }

  // Fallback to og:description / meta description when structured JSON descriptions are absent.
  if (descriptionParts.length === 0) {
    const ogDesc =
      extractHtmlMetaContent(html, "property", "og:description") ??
      extractHtmlMetaContent(html, "name", "description");
    if (ogDesc) {
      descriptionParts.push(ogDesc);
    }
  }

  // Also capture explicit YouTube video_description redirect anchors in HTML if present.
  const descRedirectRe =
    /<a\b[^>]*\bhref\s*=\s*(?:"([^"]*\/redirect\?[^"]*event=video_description[^"]*)"|'([^']*\/redirect\?[^']*event=video_description[^']*)')[^>]*>([^<]*)<\/a>/gi;
  let anchorMatch: RegExpExecArray | null;
  while ((anchorMatch = descRedirectRe.exec(html)) !== null) {
    const href = anchorMatch[1] ?? anchorMatch[2] ?? "";
    const anchorText = decodeHtmlEntities(anchorMatch[3] ?? "").trim();
    if (href) {
      descriptionParts.push(anchorText && !/^https?:\/\//i.test(anchorText) ? `${anchorText}: ${href}` : href);
    }
  }

  // If HTML has no structured description blocks at all (e.g. minimal snippet with anchors/links), scan raw HTML.
  const corpus = descriptionParts.length > 0 ? descriptionParts.join("\n") : html;
  const extracted = extractPobLinksFromText(corpus);

  return {
    video_url: resolvedVideoUrl,
    title: title ?? null,
    channel: channel ?? null,
    ...extracted,
  };
}

/**
 * Normalizes a YouTube video URL (`youtube.com/watch?v=...`, `youtu.be/...`,
 * `youtube.com/shorts/...`, `youtube.com/live/...`, `youtube.com/embed/...`) or
 * bare 11-character video ID into a canonical `https://www.youtube.com/watch?v=<id>` URL.
 * Returns `null` for non-YouTube URLs or malformed IDs (enforcing a strict YouTube allowlist).
 */
export function normalizeYoutubeWatchUrl(input: string): NormalizedYoutubeUrl | null {
  const raw = input.trim();
  if (!raw) return null;

  if (YOUTUBE_VIDEO_ID_RE.test(raw)) {
    return {
      videoId: raw,
      watchUrl: `https://www.youtube.com/watch?v=${raw}`,
    };
  }

  let candidate = raw;
  if (/^(?:www\.|m\.|music\.)?(?:youtube\.com|youtu\.be)\//i.test(candidate)) {
    candidate = `https://${candidate}`;
  }

  let parsed: URL;
  try {
    parsed = new URL(candidate);
  } catch {
    return null;
  }

  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return null;
  const host = parsed.hostname.toLowerCase();
  if (!YOUTUBE_HOSTS.has(host)) return null;

  let videoId: string | null = null;
  const segments = parsed.pathname.split("/").filter(Boolean);

  if (host === "youtu.be") {
    videoId = segments[0] ?? null;
  } else if (parsed.pathname === "/watch" || segments[0]?.toLowerCase() === "watch") {
    videoId = parsed.searchParams.get("v");
  } else if (
    segments.length >= 2 &&
    (segments[0]!.toLowerCase() === "shorts" ||
      segments[0]!.toLowerCase() === "live" ||
      segments[0]!.toLowerCase() === "embed" ||
      segments[0]!.toLowerCase() === "v")
  ) {
    videoId = segments[1] ?? null;
  }

  if (!videoId || !YOUTUBE_VIDEO_ID_RE.test(videoId)) {
    return null;
  }

  return {
    videoId,
    watchUrl: `https://www.youtube.com/watch?v=${videoId}`,
  };
}

/**
 * Fetches public YouTube watch pages with bounded concurrency (<= 3), strict timeout (10s default),
 * and hard byte cap (`readResponseTextWithCap`), extracting and deduplicating PoB, guide, and
 * poe.ninja character links across all videos while collecting per-URL errors in `failed_urls`.
 */
export async function fetchYoutubeGuidePobLinks(
  urls: string[],
  opts: FetchYoutubeGuidePobLinksOptions = {},
): Promise<BatchYoutubePobExtraction> {
  const fetchFn = opts.fetchFn ?? opts.fetchImpl ?? globalThis.fetch;
  const timeoutMs =
    typeof opts.timeoutMs === "number" && Number.isFinite(opts.timeoutMs) && opts.timeoutMs > 0
      ? Math.max(100, Math.trunc(opts.timeoutMs))
      : DEFAULT_YOUTUBE_FETCH_TIMEOUT_MS;
  const maxBytes =
    typeof opts.maxBytes === "number" && Number.isFinite(opts.maxBytes) && opts.maxBytes > 0
      ? Math.max(1024, Math.trunc(opts.maxBytes))
      : DEFAULT_MAX_TEXT_RESPONSE_BYTES;
  const concurrency =
    typeof opts.concurrency === "number" && Number.isFinite(opts.concurrency)
      ? Math.max(1, Math.min(MAX_YOUTUBE_FETCH_CONCURRENCY, Math.trunc(opts.concurrency)))
      : DEFAULT_YOUTUBE_FETCH_CONCURRENCY;
  const userAgent = resolveUserAgent(opts.userAgent);

  type TaskSlot =
    | { kind: "ok"; video: YoutubePobExtraction }
    | { kind: "fail"; failure: FailedYoutubeUrl };

  interface PendingFetch {
    slotIndex: number;
    rawUrl: string;
    normalized: NormalizedYoutubeUrl;
  }

  const slots: Array<TaskSlot | undefined> = [];
  const pending: PendingFetch[] = [];
  const seenVideoIds = new Set<string>();

  for (const rawUrl of urls) {
    const normalized = normalizeYoutubeWatchUrl(rawUrl);
    if (!normalized) {
      slots.push({
        kind: "fail",
        failure: {
          url: rawUrl,
          error: "Invalid or unsupported YouTube video URL/ID",
        },
      });
      continue;
    }

    if (seenVideoIds.has(normalized.videoId)) {
      continue;
    }
    seenVideoIds.add(normalized.videoId);

    const slotIndex = slots.length;
    slots.push(undefined);
    pending.push({ slotIndex, rawUrl, normalized });
  }

  let cursor = 0;
  const workerCount = Math.min(concurrency, pending.length);

  const runWorker = async (): Promise<void> => {
    for (;;) {
      const idx = cursor++;
      if (idx >= pending.length) break;
      const task = pending[idx]!;
      try {
        const res = await fetchFn(task.normalized.watchUrl, {
          headers: {
            "user-agent": userAgent,
            accept: "text/html,application/xhtml+xml;q=0.9,*/*;q=0.8",
            "accept-language": "en-US,en;q=0.9",
          },
          signal: AbortSignal.timeout(timeoutMs),
        });

        if (!res.ok) {
          try {
            await res.body?.cancel?.();
          } catch {
            // ignore cancel error
          }
          slots[task.slotIndex] = {
            kind: "fail",
            failure: {
              url: task.rawUrl,
              normalized_url: task.normalized.watchUrl,
              error: `HTTP ${res.status} fetching YouTube watch page`,
            },
          };
          continue;
        }

        const html = await readResponseTextWithCap(
          res,
          maxBytes,
          `YouTube watch page (${task.normalized.videoId})`,
        );
        const extracted = extractPobLinksFromYoutubeHtml(html, task.normalized.watchUrl);
        slots[task.slotIndex] = { kind: "ok", video: extracted };
      } catch (err) {
        slots[task.slotIndex] = {
          kind: "fail",
          failure: {
            url: task.rawUrl,
            normalized_url: task.normalized.watchUrl,
            error: err instanceof Error ? err.message : String(err),
          },
        };
      }
    }
  };

  if (workerCount > 0) {
    await Promise.all(Array.from({ length: workerCount }, () => runWorker()));
  }

  const videos: YoutubePobExtraction[] = [];
  const failed_urls: FailedYoutubeUrl[] = [];
  const pobMap = new Map<string, ExtractedPobLink>();
  const guideMap = new Map<string, ExtractedGuideLink>();
  const ninjaCharMap = new Map<string, ExtractedNinjaCharacterLink>();

  for (const slot of slots) {
    if (!slot) continue;
    if (slot.kind === "fail") {
      failed_urls.push(slot.failure);
      continue;
    }

    const video = slot.video;
    videos.push(video);

    for (const link of video.pob_links) {
      const key = link.url;
      const existing = pobMap.get(key);
      if (!existing) {
        pobMap.set(key, {
          ...link,
          ...(video.video_url ? { source_video_url: video.video_url } : {}),
          ...(video.title ? { source_video_title: video.title } : {}),
        });
      } else if (!existing.label && link.label) {
        existing.label = link.label;
      }
    }

    for (const link of video.guide_links) {
      const key = link.url.toLowerCase();
      const existing = guideMap.get(key);
      if (!existing) {
        guideMap.set(key, {
          ...link,
          ...(video.video_url ? { source_video_url: video.video_url } : {}),
          ...(video.title ? { source_video_title: video.title } : {}),
        });
      } else if (!existing.label && link.label) {
        existing.label = link.label;
      }
    }

    for (const link of video.ninja_character_links) {
      const key = link.url.toLowerCase();
      const existing = ninjaCharMap.get(key);
      if (!existing) {
        ninjaCharMap.set(key, {
          ...link,
          ...(video.video_url ? { source_video_url: video.video_url } : {}),
          ...(video.title ? { source_video_title: video.title } : {}),
        });
      } else if (!existing.label && link.label) {
        existing.label = link.label;
      }
    }
  }

  return {
    videos,
    failed_urls,
    pob_links: [...pobMap.values()],
    guide_links: [...guideMap.values()],
    ninja_character_links: [...ninjaCharMap.values()],
  };
}

/**
 * Single-call orchestrator that accepts one or more YouTube watch/youtu.be/shorts URLs
 * (and/or direct Mobalytics PoE 2 build-guide URLs), extracts all linked build-guide URLs
 * (`mobalytics.gg`, `maxroll.gg`, `pobb.in`, `poe.ninja`) from YouTube descriptions/player
 * responses, and fetches discovered Mobalytics build guides to surface every variant
 * (e.g. "Endgame / Non-Temporalis" vs "Temporalis") with bounded concurrency.
 *
 * Failures fetching individual Mobalytics pages (e.g. Cloudflare gating, JS-only shells,
 * HTTP errors) are captured in `failed_mobalytics_guides` without discarding YouTube links.
 */
export async function extractGuideBuildSources(
  urlOrUrls: string | string[],
  opts: ExtractGuideBuildSourcesOptions = {},
): Promise<GuideBuildSourcesResult> {
  const inputs = Array.isArray(urlOrUrls) ? urlOrUrls : [urlOrUrls];
  const youtubeInputs: string[] = [];
  const directMobalyticsUrls: string[] = [];
  const invalidFailures: FailedYoutubeUrl[] = [];

  for (const raw of inputs) {
    const trimmed = typeof raw === "string" ? raw.trim() : "";
    if (!trimmed) {
      invalidFailures.push({
        url: String(raw),
        error: "Invalid or unsupported YouTube or Mobalytics PoE 2 URL",
      });
      continue;
    }

    if (normalizeYoutubeWatchUrl(trimmed)) {
      youtubeInputs.push(trimmed);
      continue;
    }

    const moba = normalizeMobalyticsBuildUrl(trimmed);
    if (moba) {
      directMobalyticsUrls.push(moba.url);
      continue;
    }

    invalidFailures.push({
      url: trimmed,
      error: "Invalid or unsupported YouTube or Mobalytics PoE 2 URL",
    });
  }

  const ytResult: BatchYoutubePobExtraction =
    youtubeInputs.length > 0
      ? await fetchYoutubeGuidePobLinks(youtubeInputs, opts)
      : {
          videos: [],
          failed_urls: [],
          pob_links: [],
          guide_links: [],
          ninja_character_links: [],
        };

  const guideMap = new Map<string, ExtractedGuideLink>();
  for (const link of ytResult.guide_links) {
    guideMap.set(link.url.toLowerCase(), link);
  }
  for (const url of directMobalyticsUrls) {
    const key = url.toLowerCase();
    if (!guideMap.has(key)) {
      guideMap.set(key, {
        url,
        provider: "mobalytics.gg",
        direct_fetchable: false,
        requires_browser_export: false,
      });
    }
  }

  const shouldFetchMobalytics = opts.fetchMobalyticsGuides !== false;
  const maxMobalyticsGuides =
    typeof opts.maxMobalyticsGuides === "number" && Number.isFinite(opts.maxMobalyticsGuides)
      ? Math.max(1, Math.min(MAX_MOBALYTICS_GUIDES, Math.trunc(opts.maxMobalyticsGuides)))
      : DEFAULT_MAX_MOBALYTICS_GUIDES;
  const concurrency =
    typeof opts.concurrency === "number" && Number.isFinite(opts.concurrency)
      ? Math.max(1, Math.min(MAX_YOUTUBE_FETCH_CONCURRENCY, Math.trunc(opts.concurrency)))
      : DEFAULT_YOUTUBE_FETCH_CONCURRENCY;

  const uniqueMobalyticsUrls: string[] = [];
  const seenMobaKeys = new Set<string>();
  const addMobaCandidate = (rawUrl: string): void => {
    const normalized = normalizeMobalyticsBuildUrl(rawUrl);
    if (!normalized) return;
    const key = normalized.url.toLowerCase();
    if (seenMobaKeys.has(key)) return;
    seenMobaKeys.add(key);
    uniqueMobalyticsUrls.push(normalized.url);
  };

  for (const url of directMobalyticsUrls) addMobaCandidate(url);
  for (const link of ytResult.guide_links) {
    if (link.provider === "mobalytics.gg") addMobaCandidate(link.url);
  }

  const targets = shouldFetchMobalytics ? uniqueMobalyticsUrls.slice(0, maxMobalyticsGuides) : [];
  const fetchMobaFn = opts.fetchMobalyticsGuideFn ?? fetchMobalyticsBuildGuide;
  const mobaOpts: FetchMobalyticsBuildGuideOptions = {
    ...(opts.fetchFn ? { fetchFn: opts.fetchFn } : {}),
    ...(opts.fetchImpl ? { fetchImpl: opts.fetchImpl } : {}),
    ...(opts.timeoutMs !== undefined ? { timeoutMs: opts.timeoutMs } : {}),
    ...(opts.maxBytes !== undefined ? { maxBytes: opts.maxBytes } : {}),
    ...(opts.userAgent !== undefined ? { userAgent: opts.userAgent } : {}),
  };

  type MobaSlot =
    | { kind: "ok"; guide: MobalyticsBuildGuide }
    | { kind: "fail"; failure: FailedMobalyticsGuide };

  const mobaSlots: Array<MobaSlot | undefined> = new Array(targets.length);
  let cursor = 0;
  const workerCount = Math.min(concurrency, targets.length);

  const runMobaWorker = async (): Promise<void> => {
    for (;;) {
      const idx = cursor++;
      if (idx >= targets.length) break;
      const targetUrl = targets[idx]!;
      try {
        const guide = await fetchMobaFn(targetUrl, mobaOpts);
        mobaSlots[idx] = { kind: "ok", guide };
      } catch (err) {
        mobaSlots[idx] = {
          kind: "fail",
          failure: {
            url: targetUrl,
            error: err instanceof Error ? err.message : String(err),
          },
        };
      }
    }
  };

  if (workerCount > 0) {
    await Promise.all(Array.from({ length: workerCount }, () => runMobaWorker()));
  }

  const mobalytics_guides: MobalyticsBuildGuide[] = [];
  const mobalytics_variants: GuideBuildVariantSummary[] = [];
  const failed_mobalytics_guides: FailedMobalyticsGuide[] = [];

  for (const slot of mobaSlots) {
    if (!slot) continue;
    if (slot.kind === "fail") {
      failed_mobalytics_guides.push(slot.failure);
      continue;
    }
    const guide = slot.guide;
    mobalytics_guides.push(guide);
    for (const variant of guide.variants) {
      mobalytics_variants.push({
        guide_url: guide.url,
        guide_title: guide.title,
        guide_author: guide.author,
        variant_name: variant.name,
        ...(variant.slug ? { variant_slug: variant.slug } : {}),
        ...(variant.pobCode ? { pob_code: variant.pobCode } : {}),
        ...(variant.solvedExileLink ? { solved_exile_link: variant.solvedExileLink } : {}),
        passive_tree: variant.passiveTree,
        skill_groups: variant.skillGroups,
        equipment: variant.equipment,
      });
    }
  }

  return {
    videos: ytResult.videos,
    failed_urls: [...invalidFailures, ...ytResult.failed_urls],
    pob_links: ytResult.pob_links,
    guide_links: [...guideMap.values()],
    ninja_character_links: ytResult.ninja_character_links,
    mobalytics_guides,
    mobalytics_variants,
    failed_mobalytics_guides,
  };
}
