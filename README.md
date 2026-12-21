<p align="center">
  <img src="https://raw.githubusercontent.com/grayslawson/exile-mcp/main/assets/banner.svg" alt="ExileMCP — Drop-In Path of Exile 2 1.0 Intelligence for Any AI Agent" width="100%" />
</p>

<p align="center">
  <a href="https://github.com/grayslawson/exile-mcp/blob/main/LICENSE"><img src="https://img.shields.io/badge/License-MIT-d4a24c?style=flat-square" alt="MIT License" /></a>
  <a href="https://glama.ai/mcp/servers/grayslawson/exile-mcp"><img src="https://glama.ai/mcp/servers/grayslawson/exile-mcp/badges/score.svg" alt="ExileMCP Glama MCP Server Score (Rated A)" height="20" /></a>
  <img src="https://img.shields.io/badge/PoE2-1.0.0c%20Conquerors-b45309?style=flat-square" alt="PoE2 1.0.0c" />
  <img src="https://img.shields.io/badge/Node-%3E%3D24%20(LTS%2026)-339933?style=flat-square&logo=node.js&logoColor=white" alt="Node >=24 (LTS 26)" />
  <img src="https://img.shields.io/badge/Dependencies-0%20runtime-22d3ee?style=flat-square" alt="Zero Dependencies" />
  <img src="https://img.shields.io/badge/MCP-63%20Tools%20%C2%B7%2012%20Resources%20%C2%B7%206%20Prompts-6366f1?style=flat-square" alt="MCP 63 Tools 12 Resources 6 Prompts" />
  <a href="https://registry.modelcontextprotocol.io/?q=io.github.grayslawson%2Fexile-mcp"><img src="https://img.shields.io/badge/MCP%20Registry-io.github.grayslawson%2Fexile--mcp-0ea5e9?style=flat-square" alt="Official MCP Registry io.github.grayslawson/exile-mcp" /></a>
  <a href="https://grayslawson.github.io/exile-mcp/"><img src="https://img.shields.io/badge/Website-grayslawson.github.io%2Fexile--mcp-d4a24c?style=flat-square" alt="ExileMCP Website" /></a>
  <img src="https://img.shields.io/badge/TypeScript-7.0%20Strict-3178c6?style=flat-square&logo=typescript&logoColor=white" alt="TypeScript 7.0 Strict" />
  <a href="https://github.com/grayslawson/exile-mcp/blob/main/BENCHMARKS.md"><img src="https://img.shields.io/badge/Verified-132%20Scenarios%20%C2%B7%2033%2F33%20Eval%20%C2%B7%206%2F6%20Oracle-16a34a?style=flat-square" alt="132 Scenarios 33/33 Eval 6/6 Oracle" /></a>
  <a href="https://github.com/grayslawson/exile-mcp/blob/main/BENCHMARKS.md"><img src="https://img.shields.io/badge/Pricing%20Backtest-100%25%20Overlap%20%C2%B7%200.98%20Spearman-d97706?style=flat-square" alt="Pricing Backtest 100% Overlap 0.98 Spearman" /></a>
  <img src="https://img.shields.io/badge/Kubernetes-Helm%20%C2%B7%20Flux%20%C2%B7%20Kustomize-326ce5?style=flat-square&logo=kubernetes&logoColor=white" alt="Kubernetes Helm Flux Kustomize" />
</p>

<p align="center"><a href="README.md"><strong>English</strong></a> · <a href="README_ZH.md"><strong>简体中文</strong></a></p>

<p align="center">
  <img src="https://raw.githubusercontent.com/grayslawson/exile-mcp/main/assets/demo.svg" alt="ExileMCP Live CLI & MCP Demo" width="100%" />
</p>

**`exile-mcp`** is a standalone, MIT-licensed **Path of Exile 2 (`1.0.0c` — *Conquerors of Wraeclast*)** intelligence engine built with zero runtime npm dependencies (Node 24/26 LTS built-ins only) and MCP `2026-07-28` (`structuredContent` + stateless Streamable HTTP headers) support.

> **100% GGG ToS-Safe:** `exile-mcp` never reads game memory, injects overlays, or automates inputs. It operates strictly on offline math, text you copy (`Ctrl+C`) and paste, headless PoB2 calculations, and read-only Trade2 / `poe.ninja` / `poe2scout` / YouTube RSS / Reddit feeds (with optional `EXILE_MCP_POESESSID` sent only to the official Trade2 API for signed-in weighted searches).
It gives any AI agent, IDE, bot, or developer exact `4t ssp_mdp + 5th-mod Desecrate` crafting plans, mid-craft `Ctrl+C` guidance, auto-derived PoB2 stat weights (`poe2_pob_weights`), feasibility-first **Buy vs. Craft vs. Finish-Current** upgrade roadmaps, 12 verified `1.0.0c` profit-craft archetypes (`poe2_profit_craft`), `1.0.0c` loot filter BaseType guards, 0-false-positive regex compilation, and rate-limit-safe Trade2 comp pricing.
Connect over stdio MCP (`npx -y exile-mcp@latest`), hardened Streamable HTTP + OpenAPI 3.1.0 REST, OpenAI/Anthropic function adapters, Claude/Hermes/OpenClaw/Grokbot/T3 Code plugins, Docker, Nix, Helm, or the shell CLI.

> **Try or inspect online:** View all **63 tools**, quality/security score (**Glama A**), and test interactively via the [Glama MCP Server listing](https://glama.ai/mcp/servers/grayslawson/exile-mcp), the [Official MCP Registry (`io.github.grayslawson/exile-mcp`)](https://registry.modelcontextprotocol.io/?q=io.github.grayslawson%2Fexile-mcp), and [MCP Inspector](https://glama.ai/mcp/inspector).

```mermaid
flowchart LR
  Clients["Claude Code · Hermes · OpenClaw · Grokbot<br/>Cursor · VS Code · Codex · Antigravity · Windsurf"] --> Transport["exile-mcp<br/>MCP 2026-07-28 stdio/HTTP · OpenAPI 3.1 REST · SDK Adapters · CLI"]
  Transport --> Craft["SSP MDP Crafting &<br/>Ctrl+C Mid-Craft Advisor"]
  Transport --> Pob["PoB2 Dewatering Auditor<br/>& Pareto Upgrade Roadmap"]
  Transport --> Regex["0-FP Waystone Regex &<br/>Zero-Call Trade2 Links"]
  Transport --> Meta["Meta-Aware Zero-Comp Pricing,<br/>1.0 Commanders & Guardrails"]
```

---

## Why ExileMCP? (Verified Proofs — Not Vibes)

General LLMs hallucinate Path of Exile 1 mechanics (Alteration spam, Orb of Scouring, Crafting Bench, 75% block cap), miscount prefix/suffix slots, recommend reckless 1-ex blind slams on 50-div fractured items, and fail when Trade2 has zero comps. **`exile-mcp` replaces guesswork with deterministic PoE2 1.0 math — verified offline in < 2 seconds:**

| Proof | Real-World Result (Run `npx -y exile-mcp@latest eval` &amp; `npm run eval:oracle` to Reproduce) |
| --- | --- |
| **Up to 376× Cheaper Crafting (`4t ssp_mdp + 5th-mod Desecrate`)** | Exact Bellman SSP MDP + 5th-mod Well of Souls unveiling slashes **`Ornate Greaves`** (`2.99M ex` → **`7,933 ex`**, **376× cheaper**) and **`Sekhema Sandals`** (`359k ex` → **`6,195 ex`**, **58× cheaper**), while accounting for real Catalyst quality consumption costs (`Breach Ring` `627 ex` fake → **`1,972 ex` honest**). Emits `alternatives[]` (`optimal` / `budget` / `deterministic`), `p10/p50/p80/p95` quantiles, and exact restart thresholds — with every step rules-validated via `poe2_craft_validate`. |
| **Full PoE2 `1.0.0c` Crafting Rules &amp; Clean-Room Oracle (`6/6`)** | Models **13 Verisium Remnant Alloys** (`Transcendent Alloy` + `Crystallisation`), **13 Forgemarks** (incl. `Sanguar Resin/Thread/Oil` `+1 tier` `<= ilvl 35` &amp; `Raw Bloodstone`), multi-Forgemark + 1 Bloodvial batch Reforge, **5 `Flux`** swaps, **Jewel `Liquid Emotions`**, `Astrid's Creativity` (`Socket-bound`, 1→2 crafted mod cap), `Runeforged` Verisium Anvil warnings, **6-mod Rare Desecrate save**, `Sinistral/Dextral Erasure`, and `Whittling` keeper-`ilvl` risk. Verified independently by `npm run eval:oracle` (`scripts/verify-craft-oracle.mjs`, zero-dep Monte Carlo simulator with zero imports from `src/crafting/`, **`6/6` passing**). |
| **Build-Aware PoB2 Weights, Buy vs. Craft &amp; Profit Crafting (`v0.2.0`)** | **`poe2_pob_weights`** runs a single-call batched headless LuaJIT perturbation pass (~`478ms` warm) deriving exact `dDPS%`/`dEHP%` per unit + Trade2 weighted stat filters (refuses cleanly if no engine is configured). Powers feasibility-first **Buy vs. Craft vs. Finish-Current** (`p50`/`p80` variance badges, never ranks resist/attribute-violating items `#1`), `Flux` swap pairing, and goal presets (`balanced`, `bossing`, `mapping`, `mf_rarity`). **`poe2_profit_craft`** scans 12 verified `1.0.0c` meta craft archetypes with live `poe2scout` prices, tiered partial-hit resale, `p50`/`p90` bankroll needed, and honest `break_even_resale_div` when live Trade2 comps aren't queried. Also wires `auditPobBuildWithEngine` (`poe2_pob_audit`) &amp; `assessBossReadinessWithPob` (`poe2_boss_readiness`). |
| **Fast, Rate-Limit-Safe Trade2 Engine &amp; Pricing Backtest** | Header-aware `X-Rate-Limit-*` proactive pacing (separate `search`/`fetch`/`exchange` buckets, `Ip`+`Account`), in-flight deduplication, 10-item fetch batching with 10m per-ID disk cache (5m search cache), and atomic cross-process rate-limit state sharing. Verified offline across 16 PoE2 1.0 items (`exile-mcp eval --pricing`): **`100%` range overlap**, **`0.982` Spearman rank correlation**, **`14.6%` median error (MdAPE)**. |
| **0-FP `poe2.re` Regex &amp; `1.0.0c` Filter Audit** | `poe2_regex` compiles exact [`poe2.re`](https://poe2.re)-compatible Waystone/Vendor/Tablet/Relic filters with **`0` false positives** across all 32 PoE2 1.0 Waystone mods (`<=50` universal / `<=250` client cap). **`poe2_filter_audit`** detects `1.0.0c` mid-league renamed/removed `BaseType`s (`Crimson Copper/Leather/Silver` → `Sanguar Resin/Thread/Oil`, removed `Homogenising` Omens) before PoE 2 fails to parse your filter. |
| **Live Creator Feeds, 1.0 Build Guides &amp; Custom Sources** | Live-scans **52 verified PoE2 YouTube creators** (zero API keys via Atom RSS) for views/hr breakouts, `pobb.in` / Mobalytics / Maxroll 1.0 guide links, and bait/nerf alerts — plus `poe2_creators_manage` to **discover**, **add**, or **remove** your own YouTube channels or RSS feeds in `~/.exile-mcp/creators-custom.json`. |
| **132-Scenario Verification &amp; Zero-Bloat Footprint** | **0 runtime npm dependencies**, **105 bundled PoE2 1.0 mod-pool classes (13,217 tiers)** offline, **63 MCP tools**, **12 resources** (7 data + 5 interactive MCP App HTML cards), **6 prompts**, **MCP 2026-07-28 Async Tasks + Form &amp; URL Elicitation**, and **100% local player memory (`poe2_memory`)**. Verified across **132 varied scenarios** (campaign/leveling, early maps, endgame, adversarial edge cases, and **14 patch `1.0` creator guides** — **`0 FAIL`**, **`0 P0`**, **`0 P1`**, **`70` test files**, **`884+` tests**, **`33/33` offline evals**, **`6/6` clean-room Monte Carlo oracle**). See [**`BENCHMARKS.md`**](https://github.com/grayslawson/exile-mcp/blob/main/BENCHMARKS.md) &amp; [**`docs/MCP-CLIENTS.md`**](https://github.com/grayslawson/exile-mcp/blob/main/docs/MCP-CLIENTS.md). |

---

## What's New in v0.2.0-alpha.2

- **core 9-tool profile** + `poe2_module` dispatcher (`list`/`search`/`describe`/`call`); `--profile full` exposes all 63 tools.
- **`poe2_craft_coach`**, joint cart + semi-finished trade, odds confidence ranges.
- **SQLite+FTS5 `gamedata.sqlite`** with `exile-mcp update-data`; `include_wiki` for wiki-backed lookups; live `poe2scout` catalog guardrail.
- **PoB2:** `pob import-local`, `patch-impact` / `map-clear` / `explain-calc`, Raw vs. Sustainable audit summary + Deflect %.
- **Prices:** `poe.ninja` protobuf index; OS keyring login (`auth login`).
- **GFN:** GFN-safe loot filter generator/healer (`--gfn`) and Steam-Overlay mode (`--mode gfn`).
- **Install & i18n:** `.mcpb` Claude Desktop bundle; 341 verified aliases across 5 languages (see [README_ZH.md](./README_ZH.md)).

### Benchmarks (7 real-world PoE 2 `1.0.0c` questions, same model, same fixture)

<p align="center">
  <img src="https://raw.githubusercontent.com/grayslawson/exile-mcp/main/assets/bench-accuracy.svg" alt="Accuracy: exile-mcp 100.0% (72/72) vs Tool A 94.4%, Tool B 79.2%, Tool C 76.4%, Baseline 63.9%" width="100%" />
</p>
<p align="center">
  <img src="https://raw.githubusercontent.com/grayslawson/exile-mcp/main/assets/bench-efficiency.svg" alt="Total wall time and tool calls for exile-mcp, Tool A, Tool B, Tool C" width="100%" />
</p>

Scored with our own 72-point automated rubric (DeepSeek V4.1 Flash 1214 via pi 1.10.0); all servers ran out-of-the-box without the optional headless PoB2 LuaJIT bootstrap. `exile-mcp` scored `72/72` (100.0%) with `53` tool calls (#1) in `181.0s` total; the `ad93144` speedup comes from `poe2_module` `batch` parallel execution, inline param hints, multi-category `poe2_prices_live`, and a 5-min in-memory `poe2scout` cache. Wall time includes `profit-craft` (`66.8s`) and `market` (`30.0s`), which Tool B declined without live pricing tools. Details and caveats in [BENCHMARKS.md](./BENCHMARKS.md).

---

## See ExileMCP In Action

### 1. Live AI Agent Mid-Craft Coaching (Catches Omen of Whittling Keeper Traps)

<p align="center">
  <img src="https://raw.githubusercontent.com/grayslawson/exile-mcp/main/assets/demo-chat-craft.svg" alt="ExileMCP Live AI Agent Mid-Craft Coaching Demo" width="100%" />
</p>

### 2. Live Trade2 Comp Pricing, 0-FP Waystone Regex & Loot Filter Audit

<p align="center">
  <img src="https://raw.githubusercontent.com/grayslawson/exile-mcp/main/assets/demo-price-regex.svg" alt="ExileMCP Live Trade2 Comp Pricing, Waystone Regex, and Loot Filter Audit Demo" width="100%" />
</p>

---

## 1-Command Setup (`exile-mcp init`)

Install MCP configuration, cross-agent `SKILL.md` packs, slash commands, and PoE2 1.0 anti-hallucination rules into any workspace:

```bash
npx -y exile-mcp@latest init --all
# Verify installation & run the offline benchmark + pricing backtest suite:
npx -y exile-mcp@latest doctor && npx -y exile-mcp@latest eval && npx -y exile-mcp@latest eval --pricing
```

> **Full 18-client setup guide (Claude Code, Claude Desktop, Cursor, VS Code, Windsurf, Codex, Gemini CLI, Cline, Roo Code, Zed, Hermes, OpenClaw, Grokbot, Antigravity, OpenCode, T3 Code, Docker, Nix, Kubernetes):** see [**`docs/MCP-CLIENTS.md`**](https://github.com/grayslawson/exile-mcp/blob/main/docs/MCP-CLIENTS.md).

### Effortless Upgrades & Patch-Day Hotfixes

- **Zero-touch MCP upgrades:** `exile-mcp init` configures clients with `npx -y exile-mcp@latest` by default so every restart picks up new releases automatically (pass `--pin` to lock an exact version). After installing a release, restart your MCP host or start a new agent thread so it reloads the updated tool list.
- **CLI & skill refresh:** run `exile-mcp upgrade --check` or `exile-mcp upgrade --refresh-skills` (and `exile-mcp doctor --check-updates`).
- **1-second PoE2 patch-day mod-pool hotfix:** run `exile-mcp update-data` to download, invariant-validate, and atomically install the latest `mod-pools-1.0.json.gz` into `~/.exile-mcp/data/` without reinstalling the package.
- **Bundled data sources (PoE2 1.0):** mod pools and weights come from Craft of Exile 1.0.0.1 (`npm run extract:modpools`; weights are community estimates); generated entities (uniques, bases, gems, key items, boss areas, monsters) come from repoe-fork/poe2 plus Path of Building (PoE2) (`npm run extract:entities`); bases, runes, passive tree, skills, emotions and quests come from Path of Building (PoE2) 0.26.0 (`npm run extract:gamedata`, `npm run extract:tree`), with quest-reward passives from the pinned repoe export. Each pack records its `sourceVersion`/`fetchedAt` or `source` provenance.
- **Containers, Nix & Kubernetes:** `docker pull ghcr.io/grayslawson/exile-mcp:alpha` (or `:latest` for stable releases), `nix flake update exile-mcp`, `helm upgrade exile-mcp oci://ghcr.io/grayslawson/charts/exile-mcp --devel`, or Flux `HelmRelease` semver auto-reconciliation.

<details>
<summary><strong>1. Claude Code Plugin</strong> — <code>npx -y exile-mcp@latest init --claude</code> or <code>claude --plugin-dir</code></summary>

Install into the current project (`.mcp.json`, `.claude/skills/`, `.claude/commands/`, `.claude/agents/`, `.claude/rules/poe2-exile-mcp.md`):

```bash
npx -y exile-mcp@latest init --claude
```

Or load directly from a clone as a Claude Code plugin:

```bash
claude --plugin-dir .
```

Includes `.claude-plugin/plugin.json`, `.mcp.json`, 5 `SKILL.md` packs, 7 `/poe2-*` slash commands, and the `poe2-genius` subagent.

</details>

<details>
<summary><strong>2. Claude Desktop</strong> — <code>npx -y exile-mcp@latest init --claude-desktop</code></summary>

Generate a ready-to-merge `claude_desktop_config.exile-mcp.json`:

```bash
npx -y exile-mcp@latest init --claude-desktop
```

Merge into your `claude_desktop_config.json`:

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

</details>

<details>
<summary><strong>3. Hermes Agent</strong> — <code>npx -y exile-mcp@latest init --hermes</code></summary>

Install `skills/` into `.hermes/skills/` (or `~/.hermes/skills/` with `--global`) and write `.hermes/exile-mcp-mcp.yaml`:

```bash
npx -y exile-mcp@latest init --hermes --global
```

Generated `exile-mcp-mcp.yaml`:

```yaml
mcp_servers:
  exile-mcp:
    command: npx
    args: ["-y", "exile-mcp"]
```

</details>

<details>
<summary><strong>4. OpenClaw</strong> — <code>npx -y exile-mcp@latest init --openclaw</code></summary>

Install `openclaw.plugin.json` and `skills/` into `.openclaw/plugins/exile-mcp/`:

```bash
npx -y exile-mcp@latest init --openclaw
```

Ships a validated `openclaw.plugin.json` manifest with `configSchema` for `defaultLeague` and `httpPort`.

</details>

<details>
<summary><strong>5. Grokbot / xAI / OpenAI / REST OpenAPI</strong> — HTTP <code>/openapi.json</code> &amp; <code>exile-mcp/adapters</code></summary>

Start the hardened HTTP server (exposes `/mcp`, `/openapi.json`, `/api/tools/:name`, and `/health` with CORS + optional Bearer auth + 2 MiB body cap):

```bash
npx -y exile-mcp@latest --http --port=8091 --token=your-secret-token
```

Point Custom GPTs, OpenWebUI, n8n, or Grokbot HTTP tools at `http://localhost:8091/openapi.json`, or use the in-process SDK adapters (see [`examples/bot.ts`](./examples/bot.ts)):

```ts
import { getOpenAiTools, getAnthropicTools, getOpenApiSpec, executeExileMcpTool } from "exile-mcp/adapters";

const tools = getOpenAiTools(); // Compatible with OpenAI, xAI/Grokbot, OpenRouter, LiteLLM
const result = await executeExileMcpTool("poe2_craft_plan", {
  base: "Rings",
  ilvl: 82,
  targets: ["T1 maximum Life", "T1 Fire Resistance"],
  buy_exalted: 400,
});
```

</details>

<details>
<summary><strong>6. Cursor</strong> — <code>npx -y exile-mcp@latest init --cursor</code></summary>

Installs `.cursor/mcp.json`, `.cursor/skills/`, and `.cursor/rules/poe2-exile-mcp.mdc`:

```bash
npx -y exile-mcp@latest init --cursor
```

</details>

<details>
<summary><strong>7. VS Code Copilot</strong> — <code>npx -y exile-mcp@latest init --vscode</code></summary>

Writes/merges `.vscode/mcp.json`:

```bash
npx -y exile-mcp@latest init --vscode
```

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

</details>

<details>
<summary><strong>8. OpenAI Codex CLI</strong> — <code>npx -y exile-mcp@latest init --codex</code></summary>

Merges `[mcp_servers."exile-mcp"]` into `.codex/config.toml` and installs `.agents/skills/` + `.agents/poe2-exile-mcp.md`:

```bash
npx -y exile-mcp@latest init --codex
```

</details>

<details>
<summary><strong>9. Antigravity</strong> — <code>npx -y exile-mcp@latest init --antigravity</code></summary>

Installs `.mcp.json`, `.agent/skills/`, `.agent/workflows/`, and `.agent/rules/poe2-exile-mcp.md`:

```bash
npx -y exile-mcp@latest init --antigravity
```

</details>

<details>
<summary><strong>10. Windsurf</strong> — <code>npx -y exile-mcp@latest init --windsurf</code></summary>

Writes/merges `.windsurf/mcp_config.json`:

```bash
npx -y exile-mcp@latest init --windsurf
```

</details>

<details>
<summary><strong>11. OpenCode</strong> — <code>npx -y exile-mcp@latest init --opencode</code></summary>

Writes/merges `mcp.exile-mcp` into `opencode.json`:

```bash
npx -y exile-mcp@latest init --opencode
```

</details>

<details>
<summary><strong>11b. T3 Code</strong> — <code>npx -y exile-mcp@latest init --t3</code></summary>

Installs `.agents/skills/` and `.agents/poe2-exile-mcp.md` where T3 Code discovers shared agent skills (use `--t3 --global` for `~/.agents/skills`), plus `.mcp.json`:

```bash
npx -y exile-mcp@latest init --t3 --global
```

</details>

<details>
<summary><strong>11c. Gemini CLI, Cline, Roo Code &amp; Zed</strong> — cross-platform <code>--global</code> paths</summary>

`runInit` also supports **Gemini CLI** (`.gemini/settings.json` / `~/.gemini/settings.json`), **Cline** (`.cline/mcp_settings.json` + `.clinerules/poe2-exile-mcp.md` or VS Code globalStorage `cline_mcp_settings.json`), **Roo Code** (`.roo/mcp.json` + `.roo/rules/poe2-exile-mcp.md` or VS Code globalStorage `mcp_settings.json`), and **Zed** (`.zed/settings.json` / `~/.config/zed/settings.json` via `context_servers`), plus `--global` OS-native paths for Claude Desktop, Codex (`~/.codex/config.toml`), OpenCode (`~/.config/opencode/opencode.json`), VS Code, Cursor, and Windsurf. See [`docs/MCP-CLIENTS.md`](./docs/MCP-CLIENTS.md) for snippets.

</details>

<details>
<summary><strong>12. Docker</strong> — Multi-stage <code>node:26-alpine</code> HTTP + OpenAPI Server</summary>

```bash
docker build -t exile-mcp .
docker run -d --name exile-mcp -p 8091:8091 -e EXILE_MCP_TOKEN=your-secret-token exile-mcp
```

Includes a built-in `/health` check and runs non-root (`USER node`).

</details>

<details>
<summary><strong>13. Nix Flake</strong> — <code>nix run</code> &amp; NixOS Module</summary>

Run directly with flakes enabled:

```bash
nix run github:grayslawson/exile-mcp -- --help
```

Or import `exile-mcp.nixosModules.default` in your NixOS flake and enable `services.exile-mcp`.

</details>

<details>
<summary><strong>14. Kubernetes (Helm Chart, Flux GitOps &amp; Kustomize)</strong> — Shared Team / Homelab MCP &amp; OpenAPI Service</summary>

Deploy `exile-mcp` as a hardened, non-root, read-only-rootfs HTTP MCP + OpenAPI 3.1 service in any Kubernetes cluster (`charts/exile-mcp/`, `deploy/k8s/`, `deploy/flux/`):

**Helm Chart** (includes Deployment, Service, ServiceAccount, Ingress, NetworkPolicy, HPA, and `/health` probes):

```bash
kubectl create namespace ai-tools
kubectl -n ai-tools create secret generic exile-mcp-auth \
  --from-literal=EXILE_MCP_TOKEN="$(openssl rand -hex 24)"

helm upgrade --install exile-mcp ./charts/exile-mcp \
  --namespace ai-tools \
  --set auth.existingSecret=exile-mcp-auth \
  --set ingress.enabled=true \
  --set ingress.hosts[0].host=exile-mcp.local \
  --set networkPolicy.enabled=true
```

**Plain Kustomize**:

```bash
kubectl apply -k ./deploy/k8s
```

**Flux v2 GitOps**: customize and apply [`deploy/flux/helmrelease.yaml`](./deploy/flux/helmrelease.yaml).

Once running, connect remote MCP clients to `https://exile-mcp.local/mcp` or OpenAPI clients to `https://exile-mcp.local/openapi.json` with `Authorization: Bearer <token>`.

</details>

<details>
<summary><strong>15. Shell CLI</strong> — Direct Terminal Usage with <code>--json</code></summary>

```bash
npx -y exile-mcp@latest craft plan --base "Rings" --ilvl 82 --targets "T1 maximum Life,T1 Fire Resistance" --buy 450
npx -y exile-mcp@latest pob audit https://pobb.in/example
npx -y exile-mcp@latest regex compile --domain waystone --avoid-hazards --archetypes es_ci --max-chars 50
npx -y exile-mcp@latest trade url --base "Breach Ring" --min-ilvl 82 --max-price "2 div"
```

</details>

<details>
<summary><strong>16. TypeScript SDK</strong> — Programmatic Imports</summary>

```ts
import {
  computeCraftPlan,
  compilePoe2Regex,
  auditPobBuild,
  parsePobBuild,
  resolveBundledModPool,
} from "exile-mcp";
import { createExileMcpMcpHandler } from "exile-mcp/mcp";
import { getOpenAiTools, getAnthropicTools, getOpenApiSpec, executeExileMcpTool } from "exile-mcp/adapters";

const pool = resolveBundledModPool("Rings")!;
const plan = computeCraftPlan({
  pool,
  ilvl: 82,
  targets: ["T1 maximum Life", "T1 Fire Resistance"],
  buy_exalted: 400,
});
```

</details>

---

## Calculation Engine, Signed-In Trade2 & Zero-Hallucination Guarantees

### Headless PoB2 LuaJIT Simulation (Batched)

`exile-mcp` runs real headless **Path of Building (PoE2)** calculations via a long-lived LuaJIT process (or optional HTTP `services/pob-engine`). Batched simulations power:

- **`poe2_pob_weights`**: Single-call batched perturbation pass (~`478ms` warm) deriving exact `dDPS%`/`dEHP%` per unit + Trade2 weighted stat filter entries (refuses cleanly with `unavailable` if no engine is configured).
- **`poe2_whatif`**: Equip items, allocate/unallocate passives, add/remove/swap supports, socket jewels, or toggle config flags and read back exact before/after/delta DPS (every skill), life, ES, evasion, resists, attribute requirements, and max hits.
- **`poe2_jewel_recommend`**: Audits socketed jewels (flagging 1.0-removed mods, dead Life on CI, low ilvl, Limited-to-1 conflicts) and simulates unique & rare PoE2 1.0 jewel candidates in your target jewel socket.
- **`poe2_rune_compare`**: Compares 1.0 Runes, Soul Cores, Idols, `Flux` swaps, and socket-bound Augments with exact local-mod & Extra-Ele math and optional PoB2 simulation.
- **`poe2_pob_audit`**, **`poe2_boss_readiness`**, **`poe2_pob_tree_next`**, **`poe2_anoint_plan`**, **`poe2_pob_supports`**, **`poe2_upgrade_efficiency`**, **`poe2_pob_roadmap`**: Wired `auditPobBuildWithEngine` & `assessBossReadinessWithPob`, passive paths, amulet anoints, support swaps, and feasibility-first **Buy vs. Craft vs. Finish-Current** (`p50`/`p80` variance, goal presets `balanced`/`bossing`/`mapping`/`mf_rarity`, `Flux` pairing).

**Zero-hallucination rule:** Without a configured calc engine, tools never invent DPS or EHP numbers — `poe2_pob_weights` returns `unavailable`, `poe2_whatif` returns `no calc engine configured`, `poe2_pob_tree_next` returns paths only (`pathing_only`), and `poe2_anoint_plan` lists Emotion costs only (`candidates_only`).

**Auto-detection & Setup (Windows / macOS / Linux):**
- **Windows:** Installed PoB2 (`%APPDATA%\Path of Building Community (PoE2)`, `%LOCALAPPDATA%\Programs\...`, `Program Files`) and `luajit` (`PATH`, Scoop, Winget, Chocolatey) are auto-detected. Since the Windows PoB2 installer does not bundle `luajit.exe`, install it once with `scoop install luajit` or `winget install DEVCOM.LuaJIT`.
- **macOS / Linux:** Install `luajit` + the `luautf8` rock (`brew install luajit luarocks && luarocks install luautf8` or your distro's packages), and point `EXILE_MCP_POB_SRC` at a [PathOfBuilding-PoE2](https://github.com/PathOfBuildingCommunity/PathOfBuilding-PoE2) checkout or install folder (auto-detected if present in standard paths; nothing is ever written to it).
- A first cold calculation on a build takes ~10 seconds; subsequent batched ops reuse the warm LuaJIT worker.

| Variable | Value |
| --- | --- |
| `EXILE_MCP_POB_SRC` | Path to a [PathOfBuilding-PoE2](https://github.com/PathOfBuildingCommunity/PathOfBuilding-PoE2) checkout or installed PoB2 folder (nothing is written to it). Auto-detected on Windows/macOS/Linux when installed in standard locations. |
| `LUAJIT` | Path to a `luajit` executable (default: `luajit` on `PATH`, or auto-detected Scoop/Winget/Chocolatey installs on Windows). An explicit file path is used as-is with no `-v` probe, so a host/wrapper around PoB's own Lua runtime works too (if stock LuaJIT cannot parse a newer PoB2 release's sources). |
| `POB_ENGINE_URL` | Optional. An Orbweaver-style `services/pob-engine` HTTP service (`POST /op`). Alternative to the local LuaJIT engine. |
| `EXILE_MCP_POESESSID` | Optional. Your `pathofexile.com` session cookie for **signed-in Trade2** weighted searches. Sent **only** to the official Trade2 API; never logged, stored in telemetry, or returned in tool output. |
| `EXILE_MCP_LIVE_COMPS` | Optional. Set `0` to make `poe2_price_item` skip live Trade2 comps and use the zero-comp heuristic only (default on). |

Build inputs accepted by PoB2 tools (and `poe2_meta_snapshot` via `code_or_xml`): PoB export code, PoB XML, `pobb.in` / `pob.codes` / `poe.ninja` `/pob/` / Maxroll links, local `.pob`/`.xml` file paths, and raw `poe.ninja` character JSON (read/audit only — lacks PoB class IDs for LuaJIT calc). `poe.ninja` character *page* URLs sit behind a Cloudflare-protected endpoint that `exile-mcp` never calls; use the "Export to PoB" code instead. Link imports are cached for 6h under `$EXILE_MCP_CACHE_DIR/characters`.

---

## 63-Tool Matrix

**Category breakdown (63 tools; the default `core` profile exposes 9 tools including the `poe2_module` progressive disclosure dispatcher):** System & Memory (2) · Crafting (8) · PoB2 (17) · Regex & Filter (4) · Trade2 (10) · Economy (8) · Live & Builds (9) · Knowledge (2) · Glossary & QA (3).

| Domain | Tool | Purpose |
| --- | --- | --- |
| **System** | `exile-mcp_status` | Version, MIT license, patch coverage, bundled mod pools, live `trade_rate_limit` stats, and capabilities |
| **Memory** | `poe2_memory` | 100% local PoE2 player memory (`~/.exile-mcp/memory.json`, zero cloud): recalls & saves your league, PoB/filter paths, budget, active goals, and preferences across chats |
| **Crafting** | `poe2_parse_item` | Parse raw `Ctrl+C` / `Ctrl+Alt+C` PoE2 item tooltip into rarity, item level, affixes, craftedMods, and tags |
| **Crafting** | `poe2_craft_odds` | Exact conditional mod-pool hit odds for orbs, tiered currency, Essences, 13 Forgemarks (incl. `Sanguar Resin/Thread/Oil` & `Raw Bloodstone`), 13 Alloys, Bloodvials, and omens |
| **Crafting** | `poe2_craft_sweetspot` | Sweep item levels `1..84` to locate peak hit rate before pool dilution |
| **Crafting** | `poe2_craft_plan` | `4t ssp_mdp + 5th-mod Desecrate` Bellman SSP MDP + Monte Carlo quantiles (`p10/p50/p80/p95`), `alternatives[]` (`optimal`/`budget`/`deterministic`), real Catalyst quality drain, Well of Souls / Omen of Abyssal Echoes & Light, Sinistral/Dextral Annulment vs Erasure, multi-Forgemark + Bloodvial Reforge, `Transcendent Alloy`, bailout, buy-vs-craft |
| **Crafting** | `poe2_craft_next` | Mid-craft `Ctrl+C` advisor: open affix slots, safe omen/exalt/Well of Souls/forgemark/6-mod Desecrate save moves, `Whittling` keeper-`ilvl` risk, `Runeforged` Verisium Anvil & `Astrid's Creativity` warnings, sunk-cost bailout |
| **Crafting** | `poe2_craft_coach` | End-to-end validated mid-craft `Ctrl+C` coach: compares Greater vs Perfect Exalted Orb odds (with hit-chance ranges) and runs every recommended step through the rules engine |
| **Crafting** | `poe2_craft_validate` | Pre-flight rules validator for a craft sequence on a pasted item: item-level caps, rarity, open slots, omen side, keeper-removal risk; blocked steps cite the exact rule; `valid` / `invalid` / `unverified-rules-used` verdict. `poe2_craft_plan` and `poe2_craft_next` run every step through it |
| **Crafting** | `poe2_bulk_craft` | White-base (`rarity: "normal"`) batch Essence & miss-resale EV planner |
| **PoB2** | `poe2_pob_audit` | Wired `auditPobBuildWithEngine` Pinnacle Boss dewatering audit, campaign checklist, config warnings, and top bottlenecks |
| **PoB2** | `poe2_pob_weights` | Batched single-call headless LuaJIT perturbation pass (~`478ms` warm) deriving exact `dDPS%`/`dEHP%` per unit + Trade2 weighted stat filter entries (refuses cleanly if no engine is configured) |
| **PoB2** | `poe2_whatif` | Real Path of Building calc for batched what-if changes (equip item, allocate nodes, swap supports, socket jewel, config): before/after/delta DPS, defences, attributes vs requirements, max hits |
| **PoB2** | `poe2_pob_tree` | Decode allocated PoE2 1.0 passive tree (Keystones, class-switchable Notables, Jewel Sockets) |
| **PoB2** | `poe2_pob_tree_next` | Next Notables/Keystones/Jewel Sockets ranked by Path of Building's calculated DPS/EHP per point, enforcing Weapon Set rules |
| **PoB2** | `poe2_pob_spirit` | Exact 0/1 knapsack Spirit reservation solver and next Spirit breakpoint |
| **PoB2** | `poe2_pob_fix_gaps` | Minimal Rune, Soul Core, and 5 `Flux` swap socket plan for elemental/chaos res and attributes |
| **PoB2** | `poe2_rune_compare` | Compare 1.0 Runes, Soul Cores, Idols, `Flux` swaps & socket-bound Augments with local-mod & Extra-Ele math and batched PoB2 simulation |
| **PoB2** | `poe2_anoint_plan` | Amulet Anoint & Liquid Emotion (incl. Jewel `Liquid Emotions`) optimizer: DPS/EHP changes calculated by Path of Building, live `poe2scout` prices and Trade2 URLs |
| **PoB2** | `poe2_pob_supports` | Legal PoE2 support gem ranker (Tiers 1–5 + Lineage) enforcing per-skill uniqueness & 1-copy Lineage cap |
| **PoB2** | `poe2_pob_compare` | Side-by-side PoB2 comparison across DPS, EHP, gear slots, and Gold respec cost |
| **PoB2** | `poe2_pob_roadmap` | Multi-slot joint gear/rune/`Flux`/passive optimizer across 4 budget tiers (`0.5` to `50+ div`) with goal presets (`balanced`, `bossing`, `mapping`, `mf_rarity`) and real Craft/Finish candidates |
| **PoB2** | `poe2_upgrade_efficiency` | Multi-slot `% DPS/EHP per div` simulator with **Buy vs. Craft vs. Finish-Current** (`p50`/`p80` variance), feasibility-first ranking, `Flux` pairing, and goal presets |
| **PoB2** | `poe2_jewel_recommend` | Audit equipped jewels (1.0 removals, dead Life on CI, low ilvl, Limited-to-1) and recommend & PoB2-simulate unique/rare 1.0 jewels with budget filtering and Trade2 URLs |
| **PoB2** | `poe2_pob_patch_impact` | Scan a PoB2 build's gems, supports, runes, uniques, ascendancy, and keystones against PoE2 `1.0.0`/`1.0.0c` patch changes and mechanics rules |
| **PoB2** | `poe2_map_clear` | Simulate PoE2 1.0 Waystone clear safety, white/magic/rare/boss TTK, revive count, and lethal map-mod flags against a PoB2 build |
| **PoB2** | `poe2_explain_calc` | Explain how a core PoB2 stat (`dps`, `life`, `ehp`, resists, `spirit`, etc.) is composed from exported PoB stats plus gear, rune, jewel, and quest contributions |
| **Regex & Filter** | `poe2_regex` | Exact `poe2.re`-compatible Waystone/Vendor/Tablet/Relic/Stash regex (`"!..."` negation, `build_preset`, 0 FP, `<=50`/`<=250` chars) |
| **Regex & Filter** | `poe2_filter_audit` | Audit a PoE2 `1.0.0c` `.filter` file or text — catches mid-league renamed/removed `BaseType`s (`Crimson Copper/Leather/Silver` → `Sanguar Resin/Thread/Oil`, removed `Homogenising` Omens) before PoE 2 fails to parse, guards valuables/build bases, and emits a ready-to-paste patch |
| **Regex & Filter** | `poe2_filter_generate` | Generate a clean-room PoE2 `1.0.0c` `.filter` file with configurable strictness, visual theme, PoB2 equipped base highlighting, Exceptional rules, Waystone floor, and GFN-safe option |
| **Regex & Filter** | `poe2_filter_restyle` | Heal and restyle an existing `.filter` file: renames/strips `1.0.0c` deprecated BaseTypes, applies palette themes, injects PoB2 priority bases, and supports GFN-safe sound mode |
| **Trade2** | `poe2_trade_url` | Deterministic official Trade2 search URL (zero API rate-limit cost) |
| **Trade2** | `poe2_trade_search` | Rate-limit-safe live PoE2 Trade2 search (`X-Rate-Limit-*` pacing, 10-item fetch batching, 10m per-ID / 5m search disk cache, cross-process lock) with sorting, `direct_url`, `clean_q20_dps` & socket parsing |
| **Trade2** | `poe2_trade_bases` | Crafting base finder (white/normal default, sweetspot ilvl, Exceptional sockets/quality, fractured mods) |
| **Trade2** | `poe2_trade_craft_snipe` | Finish-me Rare snipes with open affix guarantees & rules-engine finish hints |
| **Trade2** | `poe2_trade_craft_fix_snipe` | Unfractured Rare repair snipes ranked by validated Forgemark / Bloodvial / mid-craft fix plans |
| **Trade2** | `poe2_trade_upgrade` | PoB2-aware slot upgrade search with Subterfuge Mask / CI / Kalandra's Touch detection |
| **Trade2** | `poe2_trade_upgrade_search` | Constraint-aware upgrade finder: min resists / attributes / spirit / charm slots / rarity / move speed / Str-requirement guard, passive-tree notable context (`character.notables`), DPS simulation, post-swap verification, direct one-item Trade2 links |
| **Trade2** | `poe2_trade_exchange` | Deterministic Currency Exchange bulk trade URL for `want`/`have` pairs |
| **Trade2** | `poe2_trade_joint_cart` | Beam-search multi-slot upgrade combinations within a total div budget, enforcing joint elemental resist caps, attribute requirements, Spirit constraints, and safe equip order |
| **Trade2** | `poe2_trade_semi_finished` | Compare finished Trade2 listings against semi-finished craft bases by ranking total expected cost (`listing price + finish EV`) via the crafting rules engine |
| **Economy** | `poe2_price_item` | Live-comp pricer for Uniques, Weapons (pDPS/eDPS), Defence/Spirit/Charm gear & Jewels: progressive Trade2 comp search with dilution guard, outlier-stripped quartiles, live Currency Exchange conversion; falls back to heuristic (`heuristic_fallback`, low confidence) only when comps are insufficient |
| **Economy** | `poe2_price_batch` | Bulk price-check a dump tab or list of up to 25 `Ctrl+C` items in one rate-limit-aware pass with shared Currency Exchange rates, 429-safe heuristic fallback, and multi-div gem highlights |
| **Economy** | `poe2_profit_craft` | `1.0.0c` profit-craft scanner across 12 verified meta archetypes using `computeCraftPlan`, live `poe2scout` prices, tiered partial-hit resale, `p50`/`p90` bankroll needed, and honest `break_even_resale_div` without fabricating profit |
| **Economy** | `poe2_commander_plan` | Conquerors 1.0 Offline NPC Commander Waystone & Tablet ROI planner (dispatch vs manual vs sell) |
| **Economy** | `poe2_econ_arbitrage` | Currency Exchange bid-ask spread scanner ranked by `ex` profit per 10k Gold |
| **Economy** | `poe2_boss_ev` | Pinnacle boss entry cost vs chase drop EV and ROI |
| **Economy** | `poe2_boss_readiness` | Wired `assessBossReadinessWithPob` boss readiness: sourced-HP time to kill, defence checks, `ready`/`borderline`/`not_ready`/`unknown` verdict (missing data is never `not_ready`), local kill-outcome evidence |
| **Economy** | `poe2_farming_strategy` | Atlas 1.0 farming strategy ranker by league stage and budget |
| **Live & Builds** | `poe2_meta_live` | Live `poe.ninja` PoE2 meta, ascendancy/skill/level filtering & top builds (with 1.0 fallback) |
| **Live & Builds** | `poe2_meta_snapshot` | Local cached `poe.ninja` peer/ladder snapshots (`save` / `get` / `compare` / `list` / `ingest` / `peers`) with slot consensus, TTL freshness, and direct `code_or_xml` peer comparison |
| **Live & Builds** | `poe2_ninja_builds` | Query the local indexed `poe.ninja` build SQLite database by league, ascendancy, main skill, uniques, DPS/EHP floors, and ranking preset (`dps`, `tanky`, `fast`, `sleeper`) |
| **Live & Builds** | `poe2_prices_live` | Live public `poe2scout` PoE2 currency and item prices |
| **Live & Builds** | `poe2_creator_pulse` | Live YouTube RSS velocity & bait/nerf scan across curated PoE2 1.0 creators |
| **Live & Builds** | `poe2_build_guides` | Indexed & live creator build guide matcher with stage filtering |
| **Live & Builds** | `poe2_creators_manage` | Discover, list, add, or remove custom YouTube/RSS creator sources |
| **Live & Builds** | `poe2_hype_scan` | Community breakout scanner (Reddit PoE2 + optional local creator transcripts) |
| **Live & Builds** | `poe2_import_build_file` | Parse and save `.build` / `.zip` PoE2 1.0 multi-stage build bundles |
| **Knowledge** | `poe2_explain_mechanic` | Authoritative PoE2 1.0 mechanics and anti-hallucination rule lookup |
| **Knowledge** | `poe2_search_knowledge` | Full-text search across PoE2 1.0 mechanics, crafting, and 27 ascendancies |
| **Glossary & QA** | `poe2_check_copy` | Validate PoE2 guides, alerts, and chat copy against player-natural glossary rules |
| **Glossary & QA** | `poe2_report_outcome` | Opt-in sanitized sale reporting (`dry_run` preview supported) |
| **Glossary & QA** | `poe2_submit_feedback` | Zero-friction bug, wrong-data, or feature report sent directly to maintainers (no GitHub login, auto-strips PII/PoB codes/cookies/paths) |

---

## 12 MCP Resources & 6 MCP Prompts

### Resources

| URI | MIME | Contents |
| --- | --- | --- |
| `exile-mcp://mechanics/1.0` | `application/json` | Authoritative PoE2 1.0 combat, defence, crafting, and class/ascendancy reference |
| `exile-mcp://rules/anti-hallucination` | `text/markdown` | Critical PoE1 vs PoE2 differences (50% block cap, T1 best, no Scour/Alt/Bench) |
| `exile-mcp://glossary` | `application/json` | Player-natural PoE2 currency, crafting, and trade copy conventions |
| `exile-mcp://waystone-hazards` | `application/json` | Curated Waystone explicit mod pool used for 0-false-positive regex checks |
| `exile-mcp://mod-pools` | `application/json` | Item classes and base types bundled in offline mod-pool storage |
| `exile-mcp://builds/1.0` | `application/json` | Bundled PoE2 1.0 build index (ascendancy, main skill, key bases, desired mods, creator links) |
| `exile-mcp://memory/profile` | `application/json` | 100% local player profile and saved notes (`~/.exile-mcp/memory.json`) for league, PoB/filter paths, budget, and goals |
| `exile-mcp://ui/craft-card` | `text/html;profile=mcp-app` | Interactive MCP Apps HTML card for Bellman SSP crafting plans |
| `exile-mcp://ui/price-card` | `text/html;profile=mcp-app` | Interactive MCP Apps HTML card for live-comp & zero-comp rare appraisals |
| `exile-mcp://ui/batch-price-card` | `text/html;profile=mcp-app` | Interactive MCP Apps HTML card for sortable dump-tab batch price checks |
| `exile-mcp://ui/peer-diff-card` | `text/html;profile=mcp-app` | Interactive MCP Apps HTML card for PoB2 vs `poe.ninja` peer diffs |
| `exile-mcp://ui/filter-diff-card` | `text/html;profile=mcp-app` | Interactive MCP Apps HTML card for loot filter audits & 1-click `.filter` patches |

### Guided Prompts

| Prompt | Arguments | Workflow |
| --- | --- | --- |
| `plan-craft` | `base`, `targets`, `ilvl?`, `buy_exalted?` | Sweetspot check -> SSP MDP plan -> Trade2 link -> copy check |
| `mid-craft-coach` | `item_text`, `targets`, `buy_exalted?` | Parse `Ctrl+C` item -> collateral-safe Omen/Exalt step & bailout |
| `audit-build` | `code_or_xml` | Dewatering audit -> legal support check -> rune gap & Spirit solve |
| `waystone-regex` | `archetypes?`, `max_chars?` | Verified 0-false-positive Waystone regex under client cap |
| `league-start-plan` | `stage?`, `budget?` | Ranked Atlas 1.0 strategies + Pinnacle boss EV & live prices |
| `hype-breakout-scan` | `query?`, `transcript_dir?` | Reddit + transcript breakout scan cross-checked with `poe.ninja` / `poe2scout` |

---

## CLI Command Cheat Sheet

Add `--json` to any subcommand for machine-readable output:

```bash
# Server & Setup
exile-mcp                                  # Start MCP stdio server (default)
exile-mcp --http --port=8091               # Localhost (127.0.0.1) HTTP MCP + OpenAPI 3.1 server
exile-mcp --http --host=0.0.0.0 --port=8091 --token=...  # Network-exposed HTTP server (token required)
exile-mcp init --all [--dir <path>]        # Install configs & skills for all supported agents
exile-mcp doctor                           # Verify Node >=24 (LTS 26), mod pools, 63 tools, 12 resources, 6 prompts
exile-mcp watch [--league ...] [--offline] # In-game Ctrl+C clipboard watcher for instant live Trade2 comp pricing
exile-mcp eval [--pricing|--real]          # 33-check offline conformance, pricing backtest, or real-question evals (fixtured network)
npm run eval:oracle                        # Independent clean-room Monte Carlo crafting oracle (6/6, zero src/crafting imports)
exile-mcp telemetry status|enable|disable|preview  # Inspect or toggle strictly opt-in anonymous telemetry (OFF by default)
exile-mcp report-sale --item @item.txt --sold "4 div" [--dry-run]  # Contribute an actual rare sale for pricing calibration

# Crafting & Mid-Craft
exile-mcp craft odds --base "Rings" --ilvl 82 --target "T1 maximum Life" --lever exalt_perfect
exile-mcp craft sweetspot --base "Rings" --targets "T1 maximum Life,T1 Fire Resistance"
exile-mcp craft plan --base "Ornate Greaves" --ilvl 83 --targets "35% MS,Life,Armour,Cold Res,Chaos Res"
exile-mcp craft next --item @item.txt --targets "T1 maximum Life,T1 Fire Resistance"
exile-mcp craft profit [--max-bankroll 20] [--execute]

# PoB2 Build Doctor
exile-mcp pob audit <code|xml|pobb.in|@file>
exile-mcp pob weights <code|xml|pobb.in|@file>
exile-mcp pob supports <code|xml|pobb.in|@file> --top 10
exile-mcp pob spirit --max 150 --objective balanced
exile-mcp pob runes --fire 58 --cold 75 --lightning 64 --chaos 10 --sockets 8
exile-mcp pob compare <codeA> <codeB>
exile-mcp pob roadmap --code <code|xml|pobb.in|@file>

# Regex, Trade2, Economy, Meta & Knowledge
exile-mcp regex compile --domain waystone --avoid-hazards --archetypes es_ci --max-chars 50
exile-mcp trade url --base "Breach Ring" --min-ilvl 82 --max-price "2 div"
exile-mcp trade search --base "Breach Ring" --min-ilvl 82 --sort price_asc --limit 5
exile-mcp trade exchange --want div --have ex
exile-mcp econ price --item @item.txt --stage week1_2
exile-mcp econ profit-craft [--max-bankroll 20] [--execute]
exile-mcp econ commander --tier 15 --mods 6 --cost 4
exile-mcp econ boss-ev
exile-mcp econ farm --stage league_start --budget low
exile-mcp econ arbitrage --quotes @quotes.json
exile-mcp econ prices --category currency
exile-mcp meta live --mode sc
exile-mcp hype scan --query "Deadeye" [--transcripts ./transcripts]
exile-mcp creators list|pulse|discover|add|remove
exile-mcp guides search "Deadeye" --pob-only
exile-mcp builds import ./my-mobalytics-build.zip   # Parse & save multi-stage PoE2 1.0 .zip / .build files
exile-mcp knowledge search "fracturing orb"
exile-mcp knowledge explain "block cap deflection"
```

---

## 33/33 Real-World Conformance & Proofs ([`BENCHMARKS.md`](https://github.com/grayslawson/exile-mcp/blob/main/BENCHMARKS.md))

See [**`BENCHMARKS.md`**](https://github.com/grayslawson/exile-mcp/blob/main/BENCHMARKS.md) for reproducible CLI commands, real `r/PathOfExile2` before/after crafting & zero-comp pricing proofs, and the 30/30 sub-millisecond Direct TS vs MCP parity table.

| # | Check ID | What It Verifies |
| --- | --- | --- |
| 1 | `pool-breach-ring` | Offline `Breach Ring` mod-pool resolution (`>50` tiers) and life odds |
| 2 | `pool-siphoning-wand` | Offline `Siphoning Wand` mod-pool resolution and Cast Speed odds |
| 3 | `pool-warmonger-bow` | Offline `Warmonger Bow` mod-pool resolution and Attack Speed odds |
| 4 | `ssp-bellman-optimality` | SSP MDP Bellman convergence (`maxDelta < 1e-3`) beating naive restart EV |
| 5 | `midcraft-numeric-match` | `Ctrl+C` numeric mod matching, open prefix/suffix counts, and next hit prob |
| 6 | `mechanics-no-alterations` | Rejects removed PoE1 levers (Orb of Scouring, Orb of Alteration, Crafting Bench) |
| 7 | `mechanics-essence-magic` | Recommends Essence Magic-to-Rare upgrades instead of removed Alteration spam |
| 8 | `mechanics-multiplicative-quality` | Enforces multiplicative (MORE) local weapon/armour Quality scaling |
| 9 | `mechanics-homogenising-removed` | Confirms removed Homogenising omens have zero effect and stay out of MDP policy |
| 10 | `regex-zero-fp` | Compiles `<=50`-char Waystone filter with `0` false positives and valid PoE2 syntax |
| 11 | `spirit-knapsack` | Exact 0/1 knapsack Spirit reservation and next Spirit breakpoint |
| 12 | `rune-gap-solver` | Minimal Rune & Soul Core socket solver closing elemental res deficits |
| 13 | `arbitrage-gold-fee` | Round-trip sell-side Gold fee accounting and `ex` profit per 10k Gold |
| 14 | `trade2-url-builder` | Official Trade2 search + bulk exchange URL generation without API calls |
| 15 | `roadmap-and-glossary` | Multi-slot joint upgrade resist pairing and player-natural glossary enforcement |
| 16 | `reddit-solar-amulet-fractured` | Real Reddit Fractured `+50 Spirit` + `+3 Spell` Amulet: avoids 1-ex slam, warns on Whittling keeper |
| 17 | `reddit-warmonger-bow-fracture` | Real Reddit `T1 % Phys` Bow: exact `2P/1S`, `flat phys` vs `% phys`, PoE2 1.0.0 4-fracturable-mod rule |
| 18 | `reddit-roaring-staff-omen-light` | Real Reddit junk Desecrated Staff: recommends 0%-risk Omen of Light + Annul |
| 19 | `zero-comp-meta-pricing` | Meta-aware zero-comp pricing: vendor vs Day-1 Chaos vs GG Exceptional Boots |
| 20 | `shorthand-bases-and-targets` | Zero substring collisions (`Expert Dualstring Bow` -> `Bows`, `ES Helmet` -> `Helmets (INT)`, `T1 MS` -> prefix) |
| 21 | `ssp-essence-crystallisation` | Greater/Perfect Essence crystallisation beats Exalt-only EV on rare targets |
| 22 | `conquerors-forgemark-bloodvial` | Conquerors 1.0 Treasury Reforging lock transitions (provisional pre-launch Forgemark/Bloodvial naming) |
| 23 | `pricing-calibration-backtest` | 16 PoE2 1.0 fixtures: `100%` strict overlap, `0.982` Spearman, `14.6%` MdAPE |
| 24 | `mcp-2026-ui-cards-elicitation` | Interactive MCP Apps HTML card (`ui/notifications/tool-result`) + Form-Mode `elicitation/create` |
| 25 | `creator-feed-parser-and-freshness` | Live YouTube Atom RSS parser (`>=50` verified channels), `pobb.in` guide extraction & 1.0 freshness gate |
| 26 | `conformance-1-0-fracture-4-mod` | PoE2 1.0.0 4-fracturable-mod rule (Desecrated mods cannot be fractured; no pre-1.0 1-in-3 Desecrate trick) |
| 27 | `conformance-1-0-quality-cap-50` | PoE2 1.0.0 50% hard item quality cap & `Essence of the Breach` (`+20%` max quality fractured) |
| 28 | `conformance-1-0-spell-gem-prefix-flip` | PoE2 1.0.0 Spell Gem prefix flip & caps (`Wand +3/+4`, `Staff +4/+5`, `Focus +1`; `Omen of Sinistral Exaltation`) |
| 29 | `conformance-1-0-bleed-exposure-withered` | PoE2 1.0.0 Bleed `30%`/`8s`, Exposure `-30%`, and Withered `5%` increased DoT taken |
| 30 | `conformance-1-0-jewel-crit-removal` | PoE2 1.0.0 Jewel `Critical Hit Chance` removal (`0` hit odds + explicit warning) |
| 31 | `conformance-1-0-shield-3way-split` | PoE2 1.0.0 Shield 3-way split (`Tower Shields`, `Crest Shields`, `Targes`) pool resolution |

---

## Generated Game Data

`poe2_search_knowledge` and `poe2_explain_mechanic` also search entities generated from public data exports (hand-written mechanic entries always rank first):

- `data/entities-1.0.json.gz`: uniques with mods, base items, skill/support gems with tags, key items and fragments, boss areas, monster resistances and per-level base life. Built by `npm run extract:entities` from [repoe-fork/poe2](https://github.com/repoe-fork/poe2) (pinned commit, recorded in the file's `source`) plus the PoB2 install for unique mods and monster resistances, which the repoe export lacks.
- `data/tree-1.0.json.gz`: every passive node (small nodes with stats, quest-reward passives, ascendancy, sockets), plus PoB2 `sourceVersion`/`fetchedAt` provenance. `npm run extract:tree`.
- Env: `EXILE_MCP_ENTITIES_PATH` / `EXILE_MCP_TREE_PATH` point at replacement packs. Boss life multipliers and boss resistances are not in the export and are never guessed.

---

## Privacy-First Opt-In Telemetry & `report-sale`

Anonymous telemetry is **strictly OFF by default** (`DO_NOT_TRACK=1` and the `EXILE_MCP_TELEMETRY=0` kill-switch are always honored).

```bash
exile-mcp telemetry preview                                        # Inspect exact JSON payload first
exile-mcp telemetry enable                                         # Opt in to anonymous calibration data
exile-mcp telemetry disable                                        # Turn off immediately (0 telemetry traffic)
exile-mcp report-sale --item @item.txt --sold "4 div" --dry-run    # Preview a sanitized rare sale report
exile-mcp report-sale --item @item.txt --sold "4 div"              # Submit actual sale price for calibration
```

- **What is collected (only when opted in or explicitly submitted):** allow-listed bucketed signals (monthly rotating anonymous ID salt over `~/.exile-mcp/config.json`, tool name, sanitized bucketed parameters/outcomes, latency band, `exile-mcp` version & PoE2 patch) and sanitized `report-sale` / `poe2_report_outcome` item/price records. Community empirical craft weight aggregation enforces a **`k >= 5` + `n >= 50`** privacy & statistical gate.
- **What is NEVER collected:** no IP addresses written to datasets, no PoB export codes, no `EXILE_MCP_POESESSID` session cookies, no GGG account/character names, no local file paths, no chat transcripts, and no game memory or overlays.
- **Why opt in:** Real-world tool outcomes and `report-sale` submissions directly calibrate PoE2 `1.0.0c` rare pricing fixtures (`pricing-fixtures-1.0.json`), mod-pool edge cases, and crafting accuracy. Full schema and details in [**`PRIVACY.md`**](https://github.com/grayslawson/exile-mcp/blob/main/PRIVACY.md).

---

## License & Attribution

- **Code License**: Released under the [MIT License](https://github.com/grayslawson/exile-mcp/blob/main/LICENSE) (`Copyright (c) 2026 Grayswandir`).
- **Non-Affiliation**: `exile-mcp` is an independent open-source project and is **not** affiliated with, endorsed by, or sponsored by Grinding Gear Games (GGG). Path of Exile 2 is a trademark of Grinding Gear Games.
- **Game Data Separation**: Mod weights and item pool tables bundled in `data/mod-pools-1.0.json.gz` are community-curated empirical estimates for PoE2 1.0 and are clearly separated from the MIT-licensed solver, parser, and MCP server code. Live endpoints optionally query public `poe.ninja`, `poe2scout`, `pobb.in`, and Reddit JSON feeds only when invoked.
- **Privacy & Opt-In Telemetry**: Anonymous usage telemetry is **strictly OFF by default** (`DO_NOT_TRACK=1` honored). See [**`PRIVACY.md`**](https://github.com/grayslawson/exile-mcp/blob/main/PRIVACY.md) for the exact payload schema, `exile-mcp telemetry preview`, and how `exile-mcp report-sale` / `poe2_report_outcome` helps calibrate PoE2 1.0 rare pricing.
