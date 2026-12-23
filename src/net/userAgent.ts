import { EXILE_MCP_HOMEPAGE, EXILE_MCP_VERSION } from "../version.js";

/**
 * Canonical outbound User-Agent for every request exile-mcp makes:
 * `exile-mcp/<package version> (+<repo url>)`.
 */
export function formatUserAgent(version: string = EXILE_MCP_VERSION, homepage: string = EXILE_MCP_HOMEPAGE): string {
  return `exile-mcp/${version} (+${homepage})`;
}

/** Default User-Agent derived from `EXILE_MCP_VERSION`. */
export const EXILE_MCP_USER_AGENT = formatUserAgent();

/**
 * Browser-shaped variant for the rare HTML page that rejects a plainly non-browser agent
 * (e.g. YouTube channel pages). Same version and contact URL, prefixed with `Mozilla/5.0 (compatible; ...)`.
 */
export function formatBrowserUserAgent(
  version: string = EXILE_MCP_VERSION,
  homepage: string = EXILE_MCP_HOMEPAGE,
): string {
  return `Mozilla/5.0 (compatible; exile-mcp/${version}; +${homepage})`;
}

/** Browser-shaped default derived from `EXILE_MCP_VERSION`. */
export const EXILE_MCP_BROWSER_USER_AGENT = formatBrowserUserAgent();

/**
 * Returns a caller-supplied User-Agent when non-empty (trimmed), otherwise the canonical default.
 */
export function resolveUserAgent(override?: string | null): string {
  const trimmed = typeof override === "string" ? override.trim() : "";
  return trimmed || EXILE_MCP_USER_AGENT;
}
