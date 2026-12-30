/**
 * Single source of truth for the exile-mcp package version.
 *
 * `scripts/sync-version.mjs` (`npm run version:check`), release-please and the release
 * workflow keep this line in sync with `package.json`.
 */
export const EXILE_MCP_VERSION = "1.2.0-nightly.20261230.1"; // x-release-please-version

/** Canonical repository URL used in provenance and outbound User-Agent strings. */
export const EXILE_MCP_HOMEPAGE = "https://github.com/grayslawson/exile-mcp";
