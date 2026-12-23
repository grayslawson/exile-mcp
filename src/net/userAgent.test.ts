import { describe, expect, it } from "vitest";
import { EXILE_MCP_HOMEPAGE, EXILE_MCP_VERSION } from "../version.js";
import {
  EXILE_MCP_BROWSER_USER_AGENT,
  EXILE_MCP_USER_AGENT,
  formatBrowserUserAgent,
  formatUserAgent,
  resolveUserAgent,
} from "./userAgent.js";

describe("userAgent helper", () => {
  it("derives the canonical UA from EXILE_MCP_VERSION (never a hard-coded version)", () => {
    expect(EXILE_MCP_USER_AGENT).toBe(`exile-mcp/${EXILE_MCP_VERSION} (+${EXILE_MCP_HOMEPAGE})`);
    expect(EXILE_MCP_USER_AGENT).toContain(EXILE_MCP_VERSION);
    expect(EXILE_MCP_USER_AGENT).toMatch(/^exile-mcp\/\d+\.\d+\.\d+[^ ]* \(\+https:\/\//);
  });

  it("does not leave stale audit versions in the default UA", () => {
    for (const stale of ["0.1.0-alpha.7", "0.1.0-alpha.16", "0.1.0-alpha.28", "exile-mcp/1.0 "]) {
      expect(EXILE_MCP_USER_AGENT).not.toContain(stale);
    }
  });

  it("formats explicit versions and browser-shaped agents", () => {
    expect(formatUserAgent("1.2.3")).toBe("exile-mcp/1.2.3 (+https://github.com/grayslawson/exile-mcp)");
    expect(EXILE_MCP_BROWSER_USER_AGENT).toBe(
      `Mozilla/5.0 (compatible; exile-mcp/${EXILE_MCP_VERSION}; +${EXILE_MCP_HOMEPAGE})`,
    );
    expect(formatBrowserUserAgent("1.2.3", "https://example.test/repo")).toBe(
      "Mozilla/5.0 (compatible; exile-mcp/1.2.3; +https://example.test/repo)",
    );
  });

  it("resolveUserAgent trims overrides and falls back on empty input", () => {
    expect(resolveUserAgent()).toBe(EXILE_MCP_USER_AGENT);
    expect(resolveUserAgent("")).toBe(EXILE_MCP_USER_AGENT);
    expect(resolveUserAgent("   ")).toBe(EXILE_MCP_USER_AGENT);
    expect(resolveUserAgent(null)).toBe(EXILE_MCP_USER_AGENT);
    expect(resolveUserAgent("  custom-agent/9.9  ")).toBe("custom-agent/9.9");
  });
});
