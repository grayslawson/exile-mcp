# ExileMCP (`exile-mcp`) — LLM & Agent Installation Guide

This guide gives AI coding agents (Cline, Claude Code, Cursor, Roo Code, Windsurf, VS Code Copilot, Codex CLI, Antigravity, Gemini CLI, Zed, OpenCode, Hermes, OpenClaw, T3 Code) exact, zero-guesswork instructions to install, configure, and verify **`exile-mcp`**.

- **Repository:** https://github.com/grayslawson/exile-mcp
- **Website:** https://grayslawson.github.io/exile-mcp/
- **Glama MCP Listing:** https://glama.ai/mcp/servers/grayslawson/exile-mcp (Rated **A**)
- **Official MCP Registry:** `io.github.grayslawson/exile-mcp`
- **npm package:** `exile-mcp` (runnable directly via `npx -y exile-mcp@latest`)
- **Version:** `0.2.0-alpha.2`
- **License:** MIT
- **Runtime:** Node.js `>=24` (Node 26 Active LTS recommended), **0 runtime npm dependencies**
- **MCP Surface:** 63 MCP tools (9 core + `poe2_module` progressive disclosure; pass `--profile=full` for all 63 upfront), 12 resources (7 data + 5 MCP App UI cards), 6 prompts (`MCP 2026-07-28`, stdio + Streamable HTTP + OpenAPI 3.1.0 REST)
- **GGG ToS Safety:** 100% read-only & offline math. Never reads game memory, injects overlays, or automates inputs.

---

## 1. Prerequisites Check

Before editing any MCP config, verify Node.js `>=24` is available:

```bash
node -v
```

If Node.js is older than v24, install or switch to Node 26 LTS (`nvm install 26 && nvm use 26` or `fnm use 26`), or use the multi-stage Docker image (`ghcr.io/grayslawson/exile-mcp:alpha`).

No API keys, build steps, or external services are required for core operation.

---

## 2. Recommended Setup for Cline (One-Click / Autonomous)

### Option A: Automatic CLI Setup (Recommended)

Run `exile-mcp init --cline` to merge `exile-mcp` into Cline's MCP settings and install PoE2 1.0 anti-hallucination rules:

- **Project-local** (`.cline/mcp_settings.json` + `.clinerules/poe2-exile-mcp.md`):
  ```bash
  npx -y exile-mcp@latest init --cline
  ```
- **Global VS Code Cline storage** (`saoudrizwan.claude-dev/settings/cline_mcp_settings.json` + `.clinerules/poe2-exile-mcp.md`):
  ```bash
  npx -y exile-mcp@latest init --cline --global
  ```

### Option B: Direct JSON Configuration (`cline_mcp_settings.json`)

Add the following entry to Cline's `cline_mcp_settings.json` (merge into existing `mcpServers` without overwriting other servers):

- **macOS:** `~/Library/Application Support/Code/User/globalStorage/saoudrizwan.claude-dev/settings/cline_mcp_settings.json`
- **Windows:** `%APPDATA%\Code\User\globalStorage\saoudrizwan.claude-dev\settings\cline_mcp_settings.json`
- **Linux:** `~/.config/Code/User/globalStorage/saoudrizwan.claude-dev/settings/cline_mcp_settings.json`

```json
{
  "mcpServers": {
    "exile-mcp": {
      "command": "npx",
      "args": ["-y", "exile-mcp@latest"],
      "disabled": false,
      "autoApprove": []
    }
  }
}
```

---

## 3. Other Supported MCP Clients

### One-Command Init (`exile-mcp init`)

`exile-mcp` ships native setup generators for 15+ clients (add `--global` for user-level config, `--pin` to lock the exact version instead of `@latest`):

```bash
npx -y exile-mcp@latest init --claude          # Claude Code (.mcp.json, skills, commands, subagent, rules)
npx -y exile-mcp@latest init --claude-desktop  # Claude Desktop config snippet
npx -y exile-mcp@latest init --cursor          # Cursor (.cursor/mcp.json, skills, rules)
npx -y exile-mcp@latest init --vscode          # VS Code Copilot (.vscode/mcp.json)
npx -y exile-mcp@latest init --windsurf        # Windsurf (.windsurf/mcp_config.json)
npx -y exile-mcp@latest init --codex           # OpenAI Codex (.codex/config.toml, skills)
npx -y exile-mcp@latest init --roo             # Roo Code (.roo/mcp.json, rules)
npx -y exile-mcp@latest init --antigravity     # Antigravity (.mcp.json, skills, workflows, rules)
npx -y exile-mcp@latest init --gemini          # Gemini CLI (.gemini/settings.json)
npx -y exile-mcp@latest init --zed             # Zed (.zed/settings.json)
npx -y exile-mcp@latest init --opencode        # OpenCode (opencode.json)
npx -y exile-mcp@latest init --t3              # T3 Code (.mcp.json, .agents/skills, rules)
npx -y exile-mcp@latest init --hermes          # Hermes Agent
npx -y exile-mcp@latest init --openclaw        # OpenClaw plugin + skills
npx -y exile-mcp@latest init --all             # Configure all workspace clients
```

### Standard `mcpServers` JSON (Claude Desktop, Cursor, Roo Code, Windsurf, Gemini CLI)

```json
{
  "mcpServers": {
    "exile-mcp": {
      "command": "npx",
      "args": ["-y", "exile-mcp@latest"]
    }
  }
}
```

### Tool Surface Profiles (`core` Default vs `--profile=full`)

By default (`--profile=core`), `exile-mcp` exposes **9 core tools** (`exile-mcp_status`, `poe2_search_knowledge`, `poe2_craft_next`, `poe2_craft_plan`, `poe2_craft_coach`, `poe2_pob_audit`, `poe2_price_item`, `poe2_trade_search`, and `poe2_module`) so clients do not load all 63 schemas upfront. Use `poe2_module` (`action: "list" | "search" | "describe" | "call" | "batch"`) to discover and run all 63 tools across the 8 modules (`knowledge`, `crafting`, `pob`, `trade`, `economy`, `filter`, `meta`, `memory`), or pass `--profile=full` (or `EXILE_MCP_PROFILE=full`) to expose all 63 tools directly.

### Streamable HTTP + OpenAPI 3.1.0 REST Mode

For remote or containerized deployments (`/mcp`, `/openapi.json`, `/health`, `/api/tools/:name`):

```bash
npx -y exile-mcp@latest --http --port=8091 --token=your-secret-token
```

Or via Docker:

```bash
docker run -d --name exile-mcp -p 8091:8091 \
  -e EXILE_MCP_TOKEN=your-secret-token \
  ghcr.io/grayslawson/exile-mcp:alpha
```

---

## 4. Optional Environment Variables

None of these are required to start or use `exile-mcp`:

| Variable | Default | Purpose |
| --- | --- | --- |
| `EXILE_MCP_PROFILE` | `core` | MCP tool profile: `core` (9 tools + `poe2_module` progressive disclosure) or `full` (all 63 tools upfront) |
| `EXILE_MCP_POB_SRC` | Auto-detected | Path to a local `PathOfBuilding-PoE2` install/checkout for headless LuaJIT simulations |
| `LUAJIT` | `luajit` on `PATH` | Path to the `luajit` binary for headless PoB2 calculations |
| `POB_ENGINE_URL` | _(unset)_ | Optional HTTP PoB2 engine endpoint (`POST /op`) instead of local LuaJIT |
| `EXILE_MCP_POESESSID` | _(unset)_ | Optional `pathofexile.com` session cookie for signed-in Trade2 weighted searches (sent only to `pathofexile.com`, never logged) |
| `EXILE_MCP_DEFAULT_LEAGUE` | `Conquerors of Wraeclast` | Default PoE2 league for live `poe.ninja`, `poe2scout`, and Trade2 queries |
| `EXILE_MCP_LIVE_COMPS` | `1` | Set `0` to skip live Trade2 comp lookups in `poe2_price_item` and use offline heuristic fallback |
| `EXILE_MCP_DATA_PATH` | Bundled `data/mod-pools-1.0.json.gz` | Override path to custom PoE2 mod-pool pack |
| `EXILE_MCP_PORT` | `8091` | HTTP listen port in `--http` mode |
| `EXILE_MCP_TOKEN` | _(unset)_ | Bearer token required on `/mcp` and `/api/tools/:name` in `--http` mode |
| `DO_NOT_TRACK` / `EXILE_MCP_TELEMETRY` | `0` (OFF) | Telemetry is strictly opt-in and OFF by default |

---

## 5. Verification

After configuring the MCP client, run the built-in health check and offline benchmark suite:

```bash
npx -y exile-mcp@latest doctor
npx -y exile-mcp@latest eval
```

Verify stdio MCP handshake directly (expects JSON-RPC `initialize` response listing capabilities):

```bash
echo '{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2026-07-28","capabilities":{},"clientInfo":{"name":"verify","version":"1.0.0"}}}' | npx -y exile-mcp@latest
```

---

## 6. Post-Install Guidance for Agents

When answering Path of Exile 2 (`1.0.0c`) questions with `exile-mcp`:
1. Call `exile-mcp_status` or `poe2_module` (`action: "call", tool: "poe2_memory", args: { action: "get" }`) to check active league/patch/PoB2 availability and player preferences.
2. Validate crafting sequences with `poe2_craft_coach`, `poe2_craft_plan`, `poe2_craft_next`, and `poe2_craft_validate` (via `poe2_module` in `core` profile) before suggesting steps.
3. Never mix PoE 1 mechanics (Orb of Alteration, Orb of Scouring, Crafting Bench, 75% block cap) into PoE 2 `1.0.0c` answers.
4. Use [`docs/MCP-CLIENTS.md`](docs/MCP-CLIENTS.md) for full 18-client, Docker, Nix, and Kubernetes/Helm deployment details.
