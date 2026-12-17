import { defineConfig } from "vitest/config";

// Existing tests call poe2_price_item without network mocks; keep them offline (heuristic only).
// Live-comp tests opt in explicitly via `liveComps: true` with a mocked fetch.
// Disable local PoB/LuaJIT auto-detection during test runs so tests do not spawn runaway LuaJIT processes.
export default defineConfig({
  test: {
    testTimeout: 15_000,
    env: {
      EXILE_MCP_LIVE_COMPS: "0",
      EXILE_MCP_POB_SRC: "__disabled__",
    },
  },
});
