# Client setup and deployment

[Overview](../README.md) · [Players](PLAYERS.md) · [Overlay & GFN](OVERLAY-AND-GFN.md) · [Tool reference](REFERENCE.md) · [Troubleshooting](#15-troubleshooting--environment-variables)

Use **Node.js 24 or later** for local installs. Find your client below and run its setup from the workspace where you want the integration. Restart the host or open a new session, then verify the installation.

**One-click install:** [Install in Cursor](cursor://anysphere.cursor-deeplink/mcp/install?name=exile-mcp&config=eyJjb21tYW5kIjoibnB4IiwiYXJncyI6WyIteSIsImV4aWxlLW1jcEBsYXRlc3QiXX0=) · [Install in VS Code](vscode:mcp/install?%7B%22name%22%3A%22exile-mcp%22%2C%22type%22%3A%22stdio%22%2C%22command%22%3A%22npx%22%2C%22args%22%3A%5B%22-y%22%2C%22exile-mcp%40latest%22%5D%7D) · [Download Claude Desktop `.mcpb`](https://github.com/grayslawson/exile-mcp/releases/latest/download/exile-mcp-latest.mcpb)

```sh
npx -y exile-mcp@latest doctor
npx -y exile-mcp@latest eval
```

## Clients and deployment

1. [Claude Code](#1-claude-code)
2. [Claude Desktop](#2-claude-desktop)
3. [Cursor](#3-cursor)
4. [VS Code Copilot](#4-vs-code-copilot)
5. [Windsurf](#5-windsurf)
6. [OpenAI Codex](#6-openai-codex)
7. [Hermes Agent](#7-hermes-agent)
8. [OpenClaw](#8-openclaw)
9. [Grokbot / xAI / OpenAI / LangChain](#9-grokbot--xai--openai--langchain)
10. [Antigravity, Gemini CLI, Cline, Roo Code, Zed, OpenCode & T3 Code](#10-antigravity-gemini-cli-cline-roo-code-zed-opencode--t3-code)
11. [Docker & Docker Compose](#11-docker--docker-compose)
12. [Nix Flake](#12-nix-flake)
13. [Kubernetes (Helm, Kustomize, Flux)](#13-kubernetes-helm-kustomize-flux)
14. [PoB2 LuaJIT Simulation, Signed-In Trade2 & Opt-In Telemetry](#14-pob2-luajit-simulation-signed-in-trade2--opt-in-telemetry)
15. [Troubleshooting & Environment Variables](#15-troubleshooting--environment-variables)

---

## 1. Claude Code

Install project-scoped `.mcp.json`, skills (`.claude/skills/`), `/poe2-*` slash commands, the `poe2-genius` subagent, and PoE2 1.0 anti-hallucination rules in one command:

```bash
npx -y exile-mcp init --claude
```

Or register the MCP server directly with the Claude Code CLI:

```bash
claude mcp add exile-mcp -- npx -y exile-mcp
```

**Marketplace / Plugin Mode:** `exile-mcp` ships a complete `.claude-plugin/plugin.json` manifest (`.mcp.json`, skills, slash commands, and subagent). Load it directly from a local checkout or marketplace directory:

```bash
claude --plugin-dir .
```

---

## 2. Claude Desktop

**One-click `.mcpb` extension (recommended):** Download [`exile-mcp-latest.mcpb`](https://github.com/grayslawson/exile-mcp/releases/latest/download/exile-mcp-latest.mcpb) and double-click to install in Claude Desktop with zero JSON editing.

Or generate a ready-to-merge config snippet:

```bash
npx -y exile-mcp init --claude-desktop
```

Add `exile-mcp` to your `claude_desktop_config.json` (`~/Library/Application Support/Claude/claude_desktop_config.json` on macOS, `%APPDATA%\Claude\claude_desktop_config.json` on Windows, `~/.config/Claude/claude_desktop_config.json` on Linux):

```json
{
  "mcpServers": {
    "exile-mcp": {
      "command": "npx",
      "args": ["-y", "exile-mcp"]
    }
  }
}
```

**MCP Apps Cards & Structured Output:** Every tool response emits MCP `2026-07-28` `structuredContent` alongside human-readable Markdown, enabling rich crafting plan tables, PoB2 config-inflation audit breakdowns, and 1-click Trade2 comp links directly inside Claude Desktop cards.

---

## 3. Cursor

**One-click install:** [Install `exile-mcp` in Cursor](cursor://anysphere.cursor-deeplink/mcp/install?name=exile-mcp&config=eyJjb21tYW5kIjoibnB4IiwiYXJncyI6WyIteSIsImV4aWxlLW1jcEBsYXRlc3QiXX0=)

Or auto-install `.cursor/mcp.json`, `.cursor/skills/`, and `.cursor/rules/poe2-exile-mcp.mdc` (`alwaysApply: true`):

```bash
npx -y exile-mcp init --cursor
```

Or configure `.cursor/mcp.json` manually:

```json
{
  "mcpServers": {
    "exile-mcp": {
      "command": "npx",
      "args": ["-y", "exile-mcp"]
    }
  }
}
```

The generated `.cursor/rules/poe2-exile-mcp.mdc` rule keeps Cursor anchored to PoE2 1.0 mechanics (50% block cap, T1 best, no Orb of Scouring/Alteration/Crafting Bench, player-natural `ex` / `div` phrasing).

---

## 4. VS Code Copilot

**One-click install:** [Install `exile-mcp` in VS Code](vscode:mcp/install?%7B%22name%22%3A%22exile-mcp%22%2C%22type%22%3A%22stdio%22%2C%22command%22%3A%22npx%22%2C%22args%22%3A%5B%22-y%22%2C%22exile-mcp%40latest%22%5D%7D)

Or auto-merge `.vscode/mcp.json` for VS Code Copilot Agent Mode (MCP `2026-07-28`):

```bash
npx -y exile-mcp init --vscode
```

Manual `.vscode/mcp.json` (stdio):

```json
{
  "servers": {
    "exile-mcp": {
      "type": "stdio",
      "command": "npx",
      "args": ["-y", "exile-mcp"]
    }
  }
}
```

Or point VS Code Copilot at a remote Streamable HTTP instance:

```json
{
  "servers": {
    "exile-mcp": {
      "type": "http",
      "url": "https://exile-mcp.example.com/mcp",
      "headers": {
        "Authorization": "Bearer ${input:exile-mcpToken}"
      }
    }
  }
}
```

---

## 5. Windsurf

Auto-merge `.windsurf/mcp_config.json`:

```bash
npx -y exile-mcp init --windsurf
```

Manual `.windsurf/mcp_config.json`:

```json
{
  "mcpServers": {
    "exile-mcp": {
      "command": "npx",
      "args": ["-y", "exile-mcp"]
    }
  }
}
```

---

## 6. OpenAI Codex

Register `exile-mcp` directly with the Codex CLI:

```bash
codex mcp add exile-mcp -- npx -y exile-mcp
```

Or generate `.codex/config.toml` plus `.agents/skills/` and `.agents/poe2-exile-mcp.md` in one step:

```bash
npx -y exile-mcp init --codex
```

Generated `.codex/config.toml` block:

```toml
[mcp_servers."exile-mcp"]
command = "npx"
args = ["-y", "exile-mcp"]
```

---

## 7. Hermes Agent

Install cross-agent PoE2 `SKILL.md` packs into `~/.hermes/skills/` and write `~/.hermes/exile-mcp-mcp.yaml`:

```bash
npx -y exile-mcp init --hermes --global
```

(Omit `--global` to install into the current project's `.hermes/` directory.)

Generated `exile-mcp-mcp.yaml`:

```yaml
mcp_servers:
  exile-mcp:
    command: npx
    args: ["-y", "exile-mcp"]
```

---

## 8. OpenClaw

Install `openclaw.plugin.json` and `skills/` into `.openclaw/plugins/exile-mcp/`:

```bash
npx -y exile-mcp init --openclaw
```

The bundled `openclaw.plugin.json` manifest includes a validated `configSchema` for `defaultLeague` and `httpPort` so OpenClaw discovers all 68 PoE2 tools immediately.

---

## 9. Grokbot / xAI / OpenAI / LangChain

### Option A: Hardened HTTP + OpenAPI 3.1.0 Server

Start the built-in Streamable HTTP & REST server (CORS, timing-safe Bearer auth, 2 MiB body cap, `/health`, `/mcp`, `/openapi.json`, and `/api/tools/:name`):

```bash
npx -y exile-mcp --http --port=8091 --token=your-secret-token
```

Point Custom GPTs, Grokbot HTTP tools, LangChain OpenAPI toolkits, n8n, or OpenWebUI at `http://localhost:8091/openapi.json`, or call any tool over REST:

```bash
curl -sS -X POST http://localhost:8091/api/tools/poe2_craft_plan \
  -H "Authorization: Bearer your-secret-token" \
  -H "Content-Type: application/json" \
  -d '{"base":"Siphoning Wand","ilvl":82,"targets":["+3 Spell Skills"],"buy_exalted":400}'
```

### Option B: In-Process SDK Adapters (`exile-mcp/adapters`)

Zero network hops — works natively with OpenAI, xAI/Grokbot, Anthropic, LangChain, OpenRouter, and LiteLLM:

```ts
import {
  getOpenAiTools,
  getAnthropicTools,
  getOpenApiSpec,
  executeExileMcpTool,
} from "exile-mcp/adapters";

const openaiTools = getOpenAiTools();       // OpenAI, xAI / Grokbot, LiteLLM, LangChain
const anthropicTools = getAnthropicTools(); // Anthropic Messages API
const openApi = getOpenApiSpec("http://localhost:8091");

const plan = await executeExileMcpTool("poe2_craft_plan", {
  base: "Siphoning Wand",
  ilvl: 82,
  targets: ["+3 Spell Skills"],
  buy_exalted: 400,
});
```

---

## 10. Antigravity, Gemini CLI, Cline, Roo Code, Zed, OpenCode & T3 Code

**Antigravity** — installs `.mcp.json` (or `~/.gemini/settings.json` with `--global`), `.agent/skills/`, `.agent/workflows/`, and `.agent/rules/poe2-exile-mcp.md`:

```bash
npx -y exile-mcp init --antigravity
```

**Gemini CLI** — merges `mcpServers["exile-mcp"]` into `.gemini/settings.json` (or `~/.gemini/settings.json` with `--global`):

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

**Cline & Roo Code** — merges `mcpServers["exile-mcp"]` into `.cline/mcp_settings.json` + `.clinerules/poe2-exile-mcp.md` (Cline) or `.roo/mcp.json` + `.roo/rules/poe2-exile-mcp.md` (Roo Code), or their cross-platform VS Code `globalStorage` settings paths with `global: true` (`saoudrizwan.claude-dev/settings/cline_mcp_settings.json` / `rooveterinaryinc.roo-cline/settings/mcp_settings.json`).

**Zed** — merges `context_servers["exile-mcp"]` into `.zed/settings.json` (or `~/.config/zed/settings.json` on macOS/Linux, `%APPDATA%\Zed\settings.json` on Windows):

```json
{
  "context_servers": {
    "exile-mcp": {
      "source": "custom",
      "command": "npx",
      "args": ["-y", "exile-mcp@latest"]
    }
  }
}
```

**OpenCode** — merges `mcp.exile-mcp` into `opencode.json` (or `~/.config/opencode/opencode.json` with `--global`):

```bash
npx -y exile-mcp init --opencode
```

**T3 Code** — installs skills and anti-hallucination rules into `.agents/skills/` (or `~/.agents/skills/` with `--global`, where T3 Code discovers shared skills) and writes `.mcp.json`:

```bash
npx -y exile-mcp init --t3
# Global skills on Windows/macOS/Linux:
npx -y exile-mcp init --t3 --global
```

> **Cross-platform `--global` support:** `runInit({ ..., global: true })` resolves OS-native global config paths across Windows, macOS, and Linux for Claude Code (`~/.claude.json`), Claude Desktop (`claude_desktop_config.json`), Cursor (`~/.cursor/mcp.json`), VS Code (`Code/User/mcp.json`), Windsurf (`~/.codeium/windsurf/mcp_config.json`), Codex CLI (`~/.codex/config.toml`), Gemini CLI / Antigravity (`~/.gemini/settings.json`), Cline, Roo Code, Zed (`~/.config/zed/settings.json`), and OpenCode (`~/.config/opencode/opencode.json`).

Need every workspace config in one step? Run `npx -y exile-mcp init --all`.

---

## 11. Docker & Docker Compose

`exile-mcp` ships a multi-stage `node:26-alpine` Dockerfile running as non-root (`USER node`) with a built-in `/health` probe.

**Docker CLI:**

```bash
docker run -d \
  --name exile-mcp \
  -p 8091:8091 \
  -e EXILE_MCP_TOKEN="your-secret-token" \
  ghcr.io/grayslawson/exile-mcp:alpha \
  --http --port=8091 --token="your-secret-token"
```

**`docker-compose.yml`:**

```yaml
services:
  exile-mcp:
    image: ghcr.io/grayslawson/exile-mcp:alpha
    restart: unless-stopped
    ports:
      - "8091:8091"
    environment:
      EXILE_MCP_PORT: "8091"
      EXILE_MCP_TOKEN: "${EXILE_MCP_TOKEN}"
    command: ["--http", "--port=8091"]
    read_only: true
    security_opt:
      - no-new-privileges:true
    healthcheck:
      test: ["CMD", "wget", "-qO-", "http://127.0.0.1:8091/health"]
      interval: 30s
      timeout: 5s
      retries: 3
```

---

## 12. Nix Flake

Run directly without installing Node globally:

```bash
nix run github:grayslawson/exile-mcp -- --help
nix run github:grayslawson/exile-mcp -- eval
nix run github:grayslawson/exile-mcp -- --http --port=8091
```

**NixOS Module:** Add `inputs.exile-mcp.url = "github:grayslawson/exile-mcp";` to your system flake and import `exile-mcp.nixosModules.default`:

```nix
{
  services.exile-mcp = {
    enable = true;
    port = 8091;
    tokenFile = "/run/secrets/exile-mcp-token";
  };
}
```

---

## 13. Kubernetes (Helm, Kustomize, Flux)

Deploy `exile-mcp` as a shared, non-root, read-only-rootfs MCP + OpenAPI 3.1 service across a team or homelab cluster.

### Helm Chart (`charts/exile-mcp` or OCI GHCR)

```bash
kubectl create namespace ai-tools
kubectl -n ai-tools create secret generic exile-mcp-auth \
  --from-literal=EXILE_MCP_TOKEN="$(openssl rand -hex 24)"

# From local checkout:
helm upgrade --install exile-mcp ./charts/exile-mcp \
  --namespace ai-tools \
  --set auth.existingSecret=exile-mcp-auth \
  --set ingress.enabled=true \
  --set ingress.hosts[0].host=exile-mcp.local \
  --set networkPolicy.enabled=true

# Or directly from GHCR OCI registry:
helm upgrade --install exile-mcp oci://ghcr.io/grayslawson/charts/exile-mcp \
  --namespace ai-tools \
  --set auth.existingSecret=exile-mcp-auth
```

### Kustomize (`deploy/k8s`)

```bash
kubectl apply -k ./deploy/k8s
```

### Flux v2 GitOps (`deploy/flux`)

Customize the host and secret references in `deploy/flux/helmrelease.yaml`, then apply:

```bash
kubectl apply -f ./deploy/flux/helmrelease.yaml
```

---

## 14. PoB2 LuaJIT Simulation, Signed-In Trade2 & Opt-In Telemetry

### Headless PoB2 LuaJIT Calculation Engine

Batched PoB2 simulations (`poe2_whatif`, `poe2_pob_weights`, `poe2_pob_audit`, `poe2_boss_readiness`, `poe2_jewel_recommend`, `poe2_rune_compare`, `poe2_pob_tree_next`, `poe2_anoint_plan`, `poe2_pob_supports`, `poe2_upgrade_efficiency`, `poe2_pob_roadmap`) run real headless Path of Building (PoE2) math without ever inventing DPS or EHP numbers (`poe2_pob_weights` runs a single-call batched perturbation pass in ~`478ms` warm and refuses cleanly if no engine is configured):

- **Windows:** Installed PoB2 (`%APPDATA%\Path of Building Community (PoE2)`, `%LOCALAPPDATA%\Programs\...`, `Program Files`) and `luajit` (`PATH`, Scoop, Winget, Chocolatey) are auto-detected. Install a current LuaJIT once via `scoop install luajit` and check `luajit -v` reports `2.1.1784535649` or newer (2026-07-20+; older Winget/Chocolatey builds cannot parse PoB2 >=0.24's Luau-style syntax).
- **macOS / Linux:** On macOS install `luajit` + `luautf8` (`brew install luajit luarocks && luarocks install luautf8`); on Linux build LuaJIT v2.1 from git (`git clone --depth 1 https://github.com/LuaJIT/LuaJIT.git ~/luajit && make -C ~/luajit -j4 && sudo make -C ~/luajit install && sudo apt-get install -y luarocks && sudo luarocks install luautf8`), since distro packages often predate the 2026-07-20 Luau-syntax backport. Point `EXILE_MCP_POB_SRC` at a `PathOfBuilding-PoE2` checkout or install directory (auto-detected if present in standard paths; nothing is written to it). `exile-mcp doctor` loads the configured checkout and reports `failure_stage=syntax` (not ACTIVE) when the runtime cannot parse it.

### Rate-Limit-Safe Trade2 & Signed-In Searches (`EXILE_MCP_POESESSID`)

`exile-mcp` uses header-aware `X-Rate-Limit-*` proactive pacing (separate `search` / `fetch` / `exchange` buckets for `Ip` + `Account`), in-flight deduplication, 10-item fetch batching with a 10m per-ID disk cache (5m search cache), and atomic cross-process rate-limit state sharing.

**Does a POESESSID raise Trade2 limits or prevent 429s?** No. Per GGG, signing in changes how Trade2 attributes your requests — the trade search policy is tracked against your **account instead of your shared IP, with the same limits**. So a session cookie does not grant extra requests and does not guarantee you will avoid `429`s; it helps when several people share one IP (CGNAT, household, VPN exit) and it unlocks weighted searches, which the anonymous query-complexity cap rejects. Rate-limit pacing and backoff still apply either way.

To use a signed-in session, run `exile-mcp auth login` in your own terminal — it prompts on hidden stdin and stores the cookie in the OS keyring (`secret-tool` on Linux, DPAPI on Windows). `exile-mcp auth status` shows whether one is configured (`env` or `keyring`) and `exile-mcp auth logout` removes it. `EXILE_MCP_POESESSID` still works as an env fallback. Never paste a session cookie into chat, a commit, or a shared config file; it is sent **only** to the official `pathofexile.com` Trade2 API and is never logged, returned, or included in telemetry.

Example `.mcp.json` / `.cursor/mcp.json` with optional `env` overrides:

```json
{
  "mcpServers": {
    "exile-mcp": {
      "command": "npx",
      "args": ["-y", "exile-mcp@latest"],
      "env": {
        "EXILE_MCP_POB_SRC": "/optional/path/to/PathOfBuilding-PoE2",
        "LUAJIT": "luajit"
      }
    }
  }
}
```

### Privacy-First Opt-In Telemetry & `report-sale`

Anonymous telemetry is **strictly OFF by default** (`DO_NOT_TRACK=1` and `EXILE_MCP_TELEMETRY=0` kill-switch are always honored). Only allow-listed bucketed signals with a monthly rotating anonymous ID salt and a `k >= 5` + `n >= 50` empirical craft weight gate are ever aggregated; no IP addresses are written to datasets, and no PoB codes, `EXILE_MCP_POESESSID` cookies, account names, or local file paths are ever collected. See `PRIVACY.md`. Opting in or reporting actual rare sales directly improves PoE 2 `1.0.1` pricing and crafting calibration:

```bash
npx -y exile-mcp telemetry preview
npx -y exile-mcp telemetry enable
npx -y exile-mcp report-sale --item @item.txt --sold "4 div" --dry-run
```

---

## Updating an installation

The installer uses `npx -y exile-mcp@latest` by default. Restart the MCP host to pick up a new release, or use `init --pin` when the workspace needs a fixed version. Run `exile-mcp upgrade --check` to check for package updates or `exile-mcp upgrade --refresh-skills` to refresh installed skills. Use `exile-mcp update-data` to validate and install updated game data into the local data directory.

**Opt-in nightly channel (`@nightly`):** Daily prereleases from `main` publish at `05:00 UTC` under the npm `@nightly` dist-tag, GHCR `:nightly` image tag, and GitHub prereleases (never touching `@latest` or the Official MCP Registry). `@nightly` enables anonymous expanded diagnostic telemetry by default (Trade2 queue counters + scrubbed error fingerprints; same zero-PII red lines as `PRIVACY.md`) — opt out anytime with `exile-mcp telemetry disable`, `EXILE_MCP_TELEMETRY=0`, or `DO_NOT_TRACK=1`:

```bash
# Opt in (CLI / MCP)
npx -y exile-mcp@nightly init --all
npm install -g exile-mcp@nightly --prefer-online

# Docker
docker pull ghcr.io/grayslawson/exile-mcp:nightly

# Roll back to stable anytime
npx -y exile-mcp@latest init --all
npm install -g exile-mcp@latest
```

When a newer release is known, `exile-mcp_status` carries `update_available` (full notice, including `upgrade_command` and a one-line `summary`: `update available: <current> → <latest>`) plus `update_notice` (the one-line summary string), and the first successful tool result of a session carries the same `update_available` notice once. The notice is attached compactly: `content[0].text` and `structuredContent` stay identical JSON. Set `EXILE_MCP_NO_UPDATE_CHECK=1` (or `DO_NOT_TRACK=1`) to disable it entirely.

For air-gapped or wrapper-managed installs, `EXILE_MCP_LATEST=0.2.0-alpha.12` (a semver string, `v` prefix optional) supplies the latest version out of band: the same `update_available` prompt and status line appear with **zero network calls** and no cache file read.

## 15. Troubleshooting & Environment Variables

### Diagnostics

Run the built-in health and conformance checks first:

```bash
npx -y exile-mcp doctor
npx -y exile-mcp eval
```

`exile-mcp doctor` verifies:
- Node.js runtime (`>=24`)
- Bundled offline mod-pool pack (`data/mod-pools-1.0.json.gz`, 104+ item classes)
- Full MCP surface (68 tools, 13 resources, 6 prompts, `io.modelcontextprotocol/tasks`, Form & URL Elicitation)
- Local PoB2 LuaJIT engine auto-detection status (when installed)

### Environment Variables

| Variable | Default | Purpose |
| --- | --- | --- |
| `EXILE_MCP_POB_SRC` | Auto-detected (Windows/macOS/Linux) | Path to a `PathOfBuilding-PoE2` checkout or install folder for headless LuaJIT simulations |
| `LUAJIT` | `luajit` on `PATH` (or Scoop/Winget/Choco) | Path to the `luajit` executable used by the headless PoB2 engine |
| `POB_ENGINE_URL` | _(unset)_ | Optional HTTP `services/pob-engine` URL (`POST /op`) instead of local LuaJIT |
| `EXILE_MCP_POESESSID` | _(unset)_ | Optional `pathofexile.com` session cookie for signed-in Trade2 weighted searches (moves trade-search rate-limit accounting from IP to account; same limits. Prefer `exile-mcp auth login`; never logged or sent to telemetry) |
| `EXILE_MCP_LATEST` | _(unset)_ | Optional known-latest version (e.g. `0.2.0-alpha.12`) for the offline upgrade prompt; no network or cache read |
| `EXILE_MCP_NO_UPDATE_CHECK` | _(unset)_ | Set `1` to disable update checks and the `update_available` notice |
| `EXILE_MCP_LIVE_COMPS` | `1` (on) | Set `0` to skip live Trade2 comp pricing in `poe2_price_item` and use the zero-comp heuristic only |
| `EXILE_MCP_DATA_PATH` | Bundled `data/mod-pools-1.0.json.gz` | Override path to a custom or patch-day PoE2 mod-pool `.json` / `.json.gz` pack |
| `EXILE_MCP_TOKEN` | _(unset — open localhost)_ | Bearer token required on `/mcp` and `/api/tools/:name` in `--http` mode (verified with timing-safe SHA-256 comparison) |
| `EXILE_MCP_PORT` | `8091` | HTTP listen port when `--port` is omitted |
| `EXILE_MCP_DEFAULT_LEAGUE` | `Conquerors of Wraeclast` | Default PoE2 league for live `poe.ninja` / `poe2scout` / Trade2 lookups |
| `EXILE_MCP_TELEMETRY` / `DO_NOT_TRACK` | OFF (`0`) | Opt-in telemetry is OFF by default; `DO_NOT_TRACK=1` or `EXILE_MCP_TELEMETRY=0` always disables it |

### Common Issues

- **`REQUIRE >=24` in `exile-mcp doctor`:** Install **Node.js 24 or later**. For example, run `nvm install 24 && nvm use 24`.
- **`Bundled PoE2 mod-pool pack not found`:** Set `EXILE_MCP_DATA_PATH=/abs/path/to/mod-pools-1.0.json.gz` if running from a stripped bundle or read-only container mount.
- **`401 Unauthorized` on `/mcp` or `/api/tools/:name`:** Ensure the client sends `Authorization: Bearer <EXILE_MCP_TOKEN>` (note `/health` and `/openapi.json` remain unauthenticated for probes and schema discovery).
- **Client does not pick up new MCP tools after upgrade:** Clear the `npx` cache or pin `npx -y exile-mcp@latest`, then restart your IDE/desktop client.
