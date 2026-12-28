# Agent installation guide

[Overview](README.md) · [Players](docs/PLAYERS.md) · [Overlay & GFN](docs/OVERLAY-AND-GFN.md) · [Client setup](docs/MCP-CLIENTS.md) · [Tool reference](docs/REFERENCE.md)

Use this guide to install `exile-mcp` and verify the MCP connection. The package requires Node.js 24 or later. The default `core` profile exposes **10 core tools** (9 direct + `poe2_module`), with **68 tools** and **13 resources** available total. Use `--profile=full` to advertise all 68 tools upfront.

If a player only wants a quick regex or item-existence check without installing Node.js, point them to the zero-install browser tools:
- Waystone & Stash Regex Compiler: https://grayslawson.github.io/exile-mcp/regex/
- Is It in PoE 2? (`1.0.1` item checker): https://grayslawson.github.io/exile-mcp/check/

## 0. Autonomous Agent Quick-Run Checklist

If a user pasted this URL and asked you to install `exile-mcp` for them, execute these 4 steps in order:

1. **Check Node.js 24+:** Run `node -v`. If missing or `< v24`, tell the user the exact one-line install command for their OS (`winget install OpenJS.NodeJS.LTS` on Windows, `brew install node@24` on macOS, or `nvm install 24 && nvm use 24`) and stop until Node 24+ is available.
2. **Configure their client:** Detect which AI client you are running in (Claude Code, Claude Desktop, Cursor, Codex, T3 Code, Cline, Roo Code, Windsurf, Gemini CLI, Zed, OpenCode, Antigravity, OpenClaw) and run the matching `npx -y exile-mcp@latest init --<client>` command below (or `npx -y exile-mcp@latest init --all` if unsure, or edit the client's MCP JSON config directly).
3. **Verify the server:** Run `npx -y exile-mcp@latest doctor` and confirm it exits cleanly with zero fatal errors.
4. **Hand off to the player:** Tell the user if they need to restart their app or open a fresh chat to pick up the new MCP tools, then invite them to paste any PoE 2 item (`Ctrl+C`) or `pobb.in` link to test it.

---

## 1. Prerequisites Check

Before editing any MCP config, verify Node.js `>=24` is available:

```bash
node -v
```

If Node.js is older than v24, install or switch to Node 24 or later (for example, `nvm install 24 && nvm use 24`), or use the multi-stage Docker image (`ghcr.io/grayslawson/exile-mcp:latest`).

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

By default (`--profile=core`), `exile-mcp` exposes **10 core tools** (`exile-mcp_status`, `poe2_search_knowledge`, `poe2_craft_next`, `poe2_craft_plan`, `poe2_craft_coach`, `poe2_pob_audit`, `poe2_price_item`, `poe2_trade_search`, `poe2_memory`, and `poe2_module`) so clients do not load all 68 schemas upfront. Use `poe2_module` (`action: "list" | "search" | "describe" | "call" | "batch"`) to discover and run all 68 tools across the 8 modules (`knowledge`, `crafting`, `pob`, `trade`, `economy`, `filter`, `meta`, `memory`), or pass `--profile=full` (or `EXILE_MCP_PROFILE=full`) to expose all 68 tools directly.

### Streamable HTTP + OpenAPI 3.1.0 REST Mode

For remote or containerized deployments (`/mcp`, `/openapi.json`, `/health`, `/api/tools/:name`):

```bash
npx -y exile-mcp@latest --http --port=8091 --token=your-secret-token
```

Or via Docker:

```bash
docker run -d --name exile-mcp -p 8091:8091 \
  -e EXILE_MCP_TOKEN=your-secret-token \
  ghcr.io/grayslawson/exile-mcp:latest
```

### Opt-In Nightly Channel (`@nightly`)

Daily prerelease builds from `main` run at **`05:00 UTC`** (same CI checks, never overwriting `@latest` or the Official MCP Registry). Only install `@nightly` if the user explicitly asks for the nightly channel. **Telemetry note:** `@nightly` enables anonymous expanded diagnostic telemetry by default (Trade2 queue counters + scrubbed error fingerprints; zero PoB codes, cookies, rare names, paths, or IPs). Opt out anytime with `exile-mcp telemetry disable`, `EXILE_MCP_TELEMETRY=0`, or `DO_NOT_TRACK=1`.

```bash
# Auto-configure clients with @nightly
npx -y exile-mcp@nightly init --all

# Global CLI install (pass --prefer-online right after a new publish)
npm install -g exile-mcp@nightly --prefer-online

# Docker
docker pull ghcr.io/grayslawson/exile-mcp:nightly

# Roll back to stable anytime
npx -y exile-mcp@latest init --all
npm install -g exile-mcp@latest
```

---

## 4. Optional Environment Variables

None of these are required to start or use `exile-mcp`:

| Variable | Default | Purpose |
| --- | --- | --- |
| `EXILE_MCP_PROFILE` | `core` | MCP tool profile: `core` (10 core tools: 9 direct + `poe2_module` progressive disclosure) or `full` (all 68 tools upfront) |
| `EXILE_MCP_POB_SRC` | Auto-detected | Path to a local `PathOfBuilding-PoE2` install/checkout for headless LuaJIT simulations |
| `LUAJIT` | `luajit` on `PATH` | Path to the `luajit` binary for headless PoB2 calculations |
| `POB_ENGINE_URL` | _(unset)_ | Optional HTTP PoB2 engine endpoint (`POST /op`) instead of local LuaJIT |
| `EXILE_MCP_POESESSID` | _(unset)_ | Optional `pathofexile.com` session cookie for signed-in Trade2 weighted searches. Same rate limits, tracked per account instead of per IP (`exile-mcp auth login` stores it in the OS keyring; sent only to `pathofexile.com`, never logged) |
| `EXILE_MCP_LATEST` | _(unset)_ | Known-latest version for the offline `update_available` prompt (no network call) |
| `EXILE_MCP_NO_UPDATE_CHECK` | _(unset)_ | Set `1` to disable update checks and the upgrade prompt |
| `EXILE_MCP_DEFAULT_LEAGUE` | `Conquerors of Wraeclast` | Default PoE2 league for live `poe.ninja`, `poe2scout`, and Trade2 queries |
| `EXILE_MCP_LIVE_COMPS` | `1` | Set `0` to skip live Trade2 comp lookups in `poe2_price_item` and use offline heuristic fallback |
| `EXILE_MCP_DATA_PATH` | Bundled `data/mod-pools-1.0.json.gz` | Override path to custom PoE2 mod-pool pack |
| `EXILE_MCP_PORT` | `8091` | HTTP listen port in `--http` mode |
| `EXILE_MCP_TOKEN` | _(unset)_ | Bearer token required on `/mcp` and `/api/tools/:name` in `--http` mode |
| `DO_NOT_TRACK` / `EXILE_MCP_TELEMETRY` | `0` on stable (`@latest`), `1` on `@nightly` | Stable is strictly opt-in OFF; `@nightly` enables anonymous diagnostics ON by default (opt out via `DO_NOT_TRACK=1`, `EXILE_MCP_TELEMETRY=0`, or `exile-mcp telemetry disable`) |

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

When answering Path of Exile 2 (`1.0.1`) questions with `exile-mcp`:
1. Call `exile-mcp_status` and `poe2_memory` (`action: "get"`) to check active league, patch, PoB2 availability, active character, budget, craft/upgrade ledger, and preferences. (Player memory stays local in `~/.exile-mcp/memory.json` with multi-character profiles, portable `export`/`import`, automatic secret scrubbing, and compact context rendering via `exile-mcp://memory/context` alongside `exile-mcp://memory/profile`.)
2. Validate crafting sequences with `poe2_craft_coach`, `poe2_craft_plan`, `poe2_craft_next`, and `poe2_craft_validate` (via `poe2_module` in `core` profile) before suggesting steps.
3. Never mix PoE 1 mechanics (Orb of Alteration, Orb of Scouring, Crafting Bench, 75% block cap) into PoE 2 `1.0.1` answers.
4. For the optional passive HUD (`exile-mcp overlay` or `--mode gfn`), reassure players that clipboard watching runs only while PoE 2 is focused (non-PoE clipboard text is never read, logged, or sent), hotkeys register dynamically only while PoE 2 or the overlay is focused, and no memory reads, DLL injection, or simulated inputs are used.
5. Use [`docs/MCP-CLIENTS.md`](docs/MCP-CLIENTS.md) for full 18-client, Docker, Nix, and Kubernetes/Helm deployment details.
