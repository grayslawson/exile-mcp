export type CloudflareBlockReason =
  | "cf_mitigated"
  | "challenge_body"
  | "cloudflare_html"
  | "cloudflare_waf_403";

export interface CloudflareBlockInfo {
  blocked: boolean;
  reason: CloudflareBlockReason | null;
  server: string | null;
  cfRay: string | null;
  cfMitigated: string | null;
  contentType: string | null;
}

const CHALLENGE_BODY_RE =
  /just a moment|attention required!?\s*\|\s*cloudflare|cdn-cgi\/challenge-platform|cf-browser-verification|cf-turnstile|verify you are human|checking your browser before accessing/i;

const WAF_403_BODY_RE =
  /\berror code:\s*10(?:0\d|1\d|20)\b|you have been blocked|cloudflare ray id|\baccess denied\b/i;

const HTML_BODY_RE = /^\s*<!doctype\s+html|^\s*<html/i;

function isJsonApiErrorBody(bodyText: string): boolean {
  const trimmed = bodyText.trim();
  if (!trimmed.startsWith("{")) return false;
  try {
    const parsed = JSON.parse(trimmed) as unknown;
    return Boolean(parsed && typeof parsed === "object" && !Array.isArray(parsed) && "error" in parsed);
  } catch {
    return false;
  }
}

/**
 * Classifies whether an HTTP response represents a Cloudflare anti-bot challenge or WAF edge block.
 *
 * Strictly avoids hiding genuine upstream API errors:
 * - HTTP 429 is only classified as Cloudflare when `cf-mitigated: challenge` or challenge HTML is present.
 * - HTTP 403 JSON responses containing an API `error` object are NOT classified as Cloudflare blocks.
 * - HTTP 403 without Cloudflare headers/challenge markers is NOT classified as Cloudflare.
 * - HTTP 503 only matches challenge headers/body or Cloudflare HTML (never JSON gateway/maintenance errors).
 */
export function classifyCloudflareBlock(res: Pick<Response, "status" | "headers">, bodyText = ""): CloudflareBlockInfo {
  const cfMitigatedRaw = res.headers.get("cf-mitigated")?.trim() ?? "";
  const cfMitigated = cfMitigatedRaw || null;
  const serverRaw = res.headers.get("server")?.trim() ?? "";
  const server = serverRaw || null;
  const cfRayRaw = res.headers.get("cf-ray")?.trim() ?? "";
  const cfRay = cfRayRaw || null;
  const contentTypeRaw = res.headers.get("content-type")?.trim() ?? "";
  const contentType = contentTypeRaw || null;

  if (cfMitigatedRaw.toLowerCase().includes("challenge")) {
    return { blocked: true, reason: "cf_mitigated", server, cfRay, cfMitigated, contentType };
  }

  if (CHALLENGE_BODY_RE.test(bodyText)) {
    return { blocked: true, reason: "challenge_body", server, cfRay, cfMitigated, contentType };
  }

  const isCloudflareServer = serverRaw.toLowerCase().includes("cloudflare") || Boolean(cfRay);
  const looksHtml = contentTypeRaw.toLowerCase().includes("text/html") || HTML_BODY_RE.test(bodyText);

  if ((res.status === 403 || res.status === 503) && isCloudflareServer && looksHtml) {
    return { blocked: true, reason: "cloudflare_html", server, cfRay, cfMitigated, contentType };
  }

  if (res.status === 403 && isCloudflareServer) {
    if (WAF_403_BODY_RE.test(bodyText) || !isJsonApiErrorBody(bodyText)) {
      return { blocked: true, reason: "cloudflare_waf_403", server, cfRay, cfMitigated, contentType };
    }
  }

  return { blocked: false, reason: null, server, cfRay, cfMitigated, contentType };
}

/** Convenience boolean wrapper around `classifyCloudflareBlock`. */
export function isCloudflareBlock(res: Pick<Response, "status" | "headers">, bodyText = ""): boolean {
  return classifyCloudflareBlock(res, bodyText).blocked;
}
