# ExileMCP MCP Client & Deployment Setup Guide

Connect **`exile-mcp`** (Path of Exile 2 1.0 intelligence engine — 31 MCP tools, 8 resources, 6 prompts, 0 runtime npm dependencies) to any AI coding agent, desktop client, LLM SDK, container, or Kubernetes cluster.

- **Runtime requirement:** Node.js `>=24` (**Node 26 Active LTS** recommended).
- **Protocol:** MCP `2026-07-28` (`structuredContent` + stateless Streamable HTTP headers) and OpenAPI `3.1.0` REST.
- **Quick verify after any setup:**

```bash
npx -y exile-mcp doctor && npx -y exile-mcp eval
```

---

## Table of Contents

1. [Claude Code](#1-claude-code)
2. [Claude Desktop](#2-claude-desktop)
3. [Cursor](#3-cursor)
4. [VS Code Copilot](#4-vs-code-copilot)
5. [Windsurf](#5-windsurf)
6. [OpenAI Codex](#6-openai-codex)
7. [Hermes Agent](#7-hermes-agent)
8. [OpenClaw](#8-openclaw)
9. [Grokbot / xAI / OpenAI / LangChain](#9-grokbot--xai--openai--langchain)
10. [Antigravity & OpenCode](#10-antigravity--opencode)
11. [Docker & Docker Compose](#11-docker--docker-compose)
12. [Nix Flake](#12-nix-flake)
13. [Kubernetes (Helm, Kustomize, Flux)](#13-kubernetes-helm-kustomize-flux)
14. [Troubleshooting & Environment Variables](#14-troubleshooting--environment-variables)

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

Generate a ready-to-merge config snippet:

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

**MCP Apps Cards & Structured Output:** Every tool response emits MCP `2026-07-28` `structuredContent` alongside human-readable Markdown, enabling rich crafting plan tables, PoB2 dewatering breakdowns, and 1-click Trade2 comp links directly inside Claude Desktop cards.

---

## 3. Cursor

Auto-install `.cursor/mcp.json`, `.cursor/skills/`, and `.cursor/rules/poe2-exile-mcp.mdc` (`alwaysApply: true`):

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

Auto-merge `.vscode/mcp.json` for VS Code Copilot Agent Mode (MCP `2026-07-28`):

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

The bundled `openclaw.plugin.json` manifest includes a validated `configSchema` for `defaultLeague` and `httpPort` so OpenClaw discovers all 31 PoE2 tools immediately.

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

## 10. Antigravity & OpenCode

**Antigravity** — installs `.mcp.json`, `.agent/skills/`, `.agent/workflows/`, and `.agent/rules/poe2-exile-mcp.md`:

```bash
npx -y exile-mcp init --antigravity
```

**OpenCode** - merges `mcp.exile-mcp` into `opencode.json`:

```bash
npx -y exile-mcp init --opencode
```

**T3 Code** - installs skills and rules into `.agents/skills/` (or `~/.agents/skills/` with `--global`, where T3 Code discovers shared skills) and writes `.mcp.json`:

```bash
npx -y exile-mcp init --t3
# Global skills on Windows/macOS/Linux:
npx -y exile-mcp init --t3 --global
```

Need every client config in one workspace? Run `npx -y exile-mcp init --all`.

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

## 14. Troubleshooting & Environment Variables

### Diagnostics

Run the built-in health and conformance checks first:

```bash
npx -y exile-mcp doctor
npx -y exile-mcp eval
```

`exile-mcp doctor` verifies:
- Node.js runtime (`>=24`, **Node 26 Active LTS** recommended)
- Bundled offline mod-pool pack (`data/mod-pools-1.0.json.gz`, 104+ item classes)
- Full MCP surface (47 tools, 8 resources, 6 prompts)

### Environment Variables

| Variable | Default | Purpose |
| --- | --- | --- |
| `EXILE_MCP_DATA_PATH` | Bundled `data/mod-pools-1.0.json.gz` | Override path to a custom or patch-day PoE2 mod-pool `.json` / `.json.gz` pack |
| `EXILE_MCP_TOKEN` | _(unset — open localhost)_ | Bearer token required on `/mcp` and `/api/tools/:name` in `--http` mode (verified with timing-safe SHA-256 comparison) |
| `EXILE_MCP_PORT` | `8091` | HTTP listen port when `--port` is omitted |
| `EXILE_MCP_DEFAULT_LEAGUE` | `Standard` | Default PoE2 league for live `poe.ninja` / `poe2scout` / Trade2 URL helpers |

### Common Issues

- **`REQUIRE >=24` in `exile-mcp doctor`:** Upgrade to **Node 26 Active LTS** (e.g., `nvm install 26 && nvm use 26` or `fnm use 26`).
- **`Bundled PoE2 mod-pool pack not found`:** Set `EXILE_MCP_DATA_PATH=/abs/path/to/mod-pools-1.0.json.gz` if running from a stripped bundle or read-only container mount.
- **`401 Unauthorized` on `/mcp` or `/api/tools/:name`:** Ensure the client sends `Authorization: Bearer <EXILE_MCP_TOKEN>` (note `/health` and `/openapi.json` remain unauthenticated for probes and schema discovery).
- **Client does not pick up new MCP tools after upgrade:** Clear the `npx` cache or pin `npx -y exile-mcp@latest`, then restart your IDE/desktop client.
