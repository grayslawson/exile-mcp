import { defineConfig } from "vitest/config";

// Existing tests call poe2_price_item without network mocks; keep them offline (heuristic only).
// Live-comp tests opt in explicitly via `liveComps: true` with a mocked fetch.
export default defineConfig({ test: { env: { EXILE_MCP_LIVE_COMPS: "0" } } });
