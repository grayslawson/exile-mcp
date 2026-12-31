# exile-mcp

![exile-mcp with a brass astrolabe on indigo slate](assets/banner.svg)

**Stop bricking 20 div crafts. Price drops from live Trade2 listings. Roll clean waystones.**

An open-source Path of Exile 2 (`1.0.1`) MCP server and CLI with a deterministic crafting calculator, live Trade2 price checker, clean waystone regex compiler (0 false positives), loot filter healer, and optional headless Path of Building (PoE2) math.

[![MIT License](https://img.shields.io/badge/license-MIT-d9b77f?style=flat-square)](LICENSE)
[![GGG ToS-Safe](https://img.shields.io/badge/GGG_ToS-Safe_·_No_Memory_Read-3fb950?style=flat-square)](PRIVACY.md)
[![Player Bench](https://img.shields.io/badge/Player_Bench-65%2F65_Passed-415b91?style=flat-square)](BENCHMARKS.md)
[![Local-First](https://img.shields.io/badge/Local--First-Zero_Cloud_Memory-6e7681?style=flat-square)](PRIVACY.md)
[![npm version](https://img.shields.io/npm/v/exile-mcp?style=flat-square&color=415b91)](https://www.npmjs.com/package/exile-mcp)
[![Discord](https://img.shields.io/badge/Discord-Join_Server-5865F2?style=flat-square&logo=discord&logoColor=white)](https://discord.gg/s6dYqsBjGB)
[![Glama MCP server score](https://glama.ai/mcp/servers/grayslawson/exile-mcp/badges/score.svg)](https://glama.ai/mcp/servers/grayslawson/exile-mcp)

[![Install in Cursor](https://img.shields.io/badge/Install_in-Cursor-000000?style=for-the-badge&logo=cursor&logoColor=white)](cursor://anysphere.cursor-deeplink/mcp/install?name=exile-mcp&config=eyJjb21tYW5kIjoibnB4IiwiYXJncyI6WyIteSIsImV4aWxlLW1jcEBsYXRlc3QiXX0=)
[![Install in VS Code](https://img.shields.io/badge/Install_in-VS_Code-007ACC?style=for-the-badge&logo=visualstudiocode&logoColor=white)](vscode:mcp/install?%7B%22name%22%3A%22exile-mcp%22%2C%22type%22%3A%22stdio%22%2C%22command%22%3A%22npx%22%2C%22args%22%3A%5B%22-y%22%2C%22exile-mcp%40latest%22%5D%7D)
[![Download Claude Desktop .mcpb](https://img.shields.io/badge/Claude_Desktop-Download_.mcpb-d97757?style=for-the-badge&logo=anthropic&logoColor=white)](https://github.com/grayslawson/exile-mcp/releases/latest/download/exile-mcp-latest.mcpb)

**[Regex Studio](https://exilemcp.com/regex/)** · **[Tablet Rolling Playbook](https://exilemcp.com/crafting/tablet-rolling/)** · **[Live War Map](https://exilemcp.com/war/)** · **[Loot Filter Healer](https://exilemcp.com/filter/)** · **[Anoint Finder](https://exilemcp.com/anoint/)** · **[Bind Spectre DB](https://exilemcp.com/spectres/)** · **[Mid-Craft Coach](https://exilemcp.com/craft/)** · **[1.0.1 Legality Checker](https://exilemcp.com/check/)**

[Quick Start](#quick-start) · [exilemcp.com](https://exilemcp.com) · [Docs & Wiki](https://exilemcp.com/docs/) · [Player guide](docs/PLAYERS.md) · [Crafting & Pricing](docs/CRAFTING-AND-PRICING.md) · [PoB2 Setup](docs/POB2-SETUP.md) · [Benchmarks](BENCHMARKS.md) · [Experimental Overlay](docs/OVERLAY-AND-GFN.md) · [Discord](https://discord.gg/s6dYqsBjGB) · [简体中文](README_ZH.md)

> Zero-install browser tools above run right in your browser with no account or CLI required.

<p align="center">
  <a href="assets/demo-midcraft-save.mp4"><img src="assets/demo-midcraft-save.gif" alt="Omen of Whittling warning vs safe Omen of Sinistral Annulment on an 85 div Solar Amulet" width="100%"></a><br>
  <em>Mid-craft save (<a href="assets/demo-midcraft-save.mp4">MP4</a>): catches <code>24% Cast Speed</code> (mod lvl 66) below <code>+185 Mana</code> (lvl 82) before <code>Omen of Whittling</code> bricks an 85 div Solar Amulet, routing to <code>Omen of Sinistral Annulment</code>.</em>
</p>

---

## Quick start

> Saved a craft from bricking? Star the repo so other exiles find it.

> **Hosted Remote MCP (Zero-Install):** Paste **`https://exilemcp.com/mcp`** (Streamable HTTP, no auth, no Node.js) into Claude.ai / Claude Desktop Connectors, ChatGPT Developer Mode, Cursor / VS Code (`{ "url": "https://exilemcp.com/mcp" }`), or Claude Code (`claude mcp add --transport http exile-mcp https://exilemcp.com/mcp`). Discovery card: [`/.well-known/mcp/server-card.json`](https://exilemcp.com/.well-known/mcp/server-card.json). Use local `npx -y exile-mcp@latest` below for headless PoB2 LuaJIT sims, Trade2 search, and stash/log watchers.

All local installs require **Node.js 24+**. Exact PoB2 DPS/EHP math is optional and requires **PathOfBuilding-PoE2 v0.27.0+** plus **LuaJIT 2.1 (`2.1.1784535649+`)**.

### 1. Paste a prompt into your AI (easiest)

Paste this into Claude Code, Cursor, Codex, T3 Code, Cline, Roo Code, Gemini CLI, or Windsurf. It reads [llms-install.md](llms-install.md) and configures everything on your machine:

```text
Follow the instructions in https://raw.githubusercontent.com/grayslawson/exile-mcp/main/llms-install.md to install, configure, and verify exile-mcp for Path of Exile 2 on my machine.
```

### 2. One-command terminal setup

Connect `exile-mcp` to every detected AI client, then restart or open a fresh chat:

```sh
npx -y exile-mcp@latest init --all
npx -y exile-mcp@latest doctor
```

Target a single client with `init --claude`, `init --cursor`, `init --codex`, or `init --t3 --global`. The default `core` profile exposes **10 core tools** (including `poe2_module` for progressive discovery); pass `--profile full` to expose all **68 tools** and **14 resources** upfront. Setup for 15+ clients, Docker, Nix, and Kubernetes lives in [docs/MCP-CLIENTS.md](docs/MCP-CLIENTS.md).

### 3. Offline CLI (no AI needed)

Run these directly in your terminal with no API keys and no rate limits:

```sh
npx -y exile-mcp@latest regex compile --domain waystone --preset es_ci --max-chars 50
npx -y exile-mcp@latest filter generate --strictness strict --theme obsidian_gold
npx -y exile-mcp@latest filter restyle --filter @filter.filter --heal-deprecated
npx -y exile-mcp@latest econ price --item @item.txt
npx -y exile-mcp@latest craft next --item @item.txt --targets "T1 maximum Life,T1 Fire Resistance"
```

<details>
<summary>See terminal CLI output example</summary>

![CLI output example](assets/demo.svg)

</details>

<details>
<summary>Release schedule: weekly stable (<code>@latest</code>) &amp; opt-in daily <code>@nightly</code></summary>

Stable releases ship **weekly every Tuesday** on `@latest` / `:latest` (zero telemetry by default). Opt-in **nightly builds** run daily at `05:00 UTC` whenever `main` has new commits, passing the same CI gates and publishing only under `@nightly` / `:nightly` as GitHub prereleases (never touching `@latest` or the MCP Registry). Note: `@nightly` enables anonymous diagnostic telemetry by default (Trade2 queue counters and scrubbed error fingerprints; still no PoB codes, cookies, rare names, paths, or IPs). Opt out anytime with `exile-mcp telemetry disable` or `DO_NOT_TRACK=1`.

```sh
# Opt in (CLI / MCP)
npx -y exile-mcp@nightly init --all
exile-mcp upgrade --nightly

# Docker
docker pull ghcr.io/grayslawson/exile-mcp:nightly

# Roll back to weekly stable anytime
npx -y exile-mcp@latest init --all
exile-mcp upgrade --stable
```

</details>

<details>
<summary>Experimental: Local / GeForce NOW Overlay</summary>

An experimental passive overlay is available for testing (`npx -y exile-mcp@latest overlay` or `--mode gfn`). See [Overlay & GeForce NOW Setup](docs/OVERLAY-AND-GFN.md).

</details>

---

## Demos

Every answer below runs against bundled PoE 2 `1.0.1` mod pools, live Trade2 listings, and rules-validated solver outputs with no removed PoE 1 recipes.

<table>
  <tr>
    <td width="50%" valign="top">
      <a href="assets/demo-upgrade-under-100div.mp4"><img src="assets/demo-upgrade-under-100div.gif" alt="PoB2 and Trade2 upgrade roadmap under 100 div with resist and Spirit safety checks" width="100%"></a><br>
      <strong>1. "Best upgrade under 100 div?"</strong> (<a href="assets/demo-upgrade-under-100div.mp4">MP4</a>)<br>
      Ranked DPS/EHP upgrades with resist and Spirit headroom checked before you buy.
    </td>
    <td width="50%" valign="top">
      <a href="assets/demo-price-this-item.mp4"><img src="assets/demo-price-this-item.gif" alt="Seller-deduped Trade2 price check with listing ages" width="100%"></a><br>
      <strong>2. "Price this item for me"</strong> (<a href="assets/demo-price-this-item.mp4">MP4</a>)<br>
      Seller-deduped IQR range (<code>5.0–7.75 div</code>), comp rows with listing ages, and Trade2 links on thin markets.
    </td>
  </tr>
  <tr>
    <td width="50%" valign="top">
      <a href="assets/demo-lucrative-farming.mp4"><img src="assets/demo-lucrative-farming.gif" alt="Conquerors of Wraeclast 1.0.1 farming strategies, waystone regex, and Commander ROI" width="100%"></a><br>
      <strong>3. "Most lucrative farming strats?"</strong> (<a href="assets/demo-lucrative-farming.mp4">MP4</a>)<br>
      1.0.1 strategy data (Fortress Siege, Ritual Omen, Breach + Delirium), waystone regex, and Commander ROI.
    </td>
    <td width="50%" valign="top">
      <a href="assets/demo-live-overlay.mp4"><img src="assets/demo-live-overlay.gif" alt="Passive read-only overlay and GeForce NOW Steam Overlay mode" width="100%"></a><br>
      <strong>4. Passive Overlay &amp; GeForce NOW Mode</strong> (<a href="assets/demo-live-overlay.mp4">MP4</a>)<br>
      Zero memory reading, zero DLL injection. Runs locally or inside Steam Overlay (<code>Shift+Tab</code>) for GeForce NOW.
    </td>
  </tr>
</table>

<details>
<summary>More demos (Breach Ring Void Flux 50/50, CI waystone regex + Ritual Tablet, static SVGs)</summary>

> "yo price check this breach ring and can i void flux the cold res to chaos?"

![Seller-deduped Trade2 comp check and Void Flux 50/50 brick warning on a Triple-T1 Breach Ring](assets/demo-breach-ring-flux.gif)

> "give me a t15 waystone regex so i dont brick my CI build + is this 4-mod ritual tablet actually worth anything?"

![Compiled 34-char clean CI waystone regex, stash danger highlights, and Ritual Tablet synergy pricing](assets/demo-waystone-regex.gif)

![Craft coaching example showing Omen of Whittling keeper protection](assets/demo-chat-craft.svg)

![Live Trade2 pricing, clean waystone regex, and loot filter audit](assets/demo-price-regex.svg)

</details>

> **Why not just ask ChatGPT or Claude directly?** General AI chats routinely suggest removed PoE 1 items (`Orb of Alteration`, `Orb of Scouring`, `Crafting Bench`), get PoE 2 affix tiers backwards (T1 is best, not worst), and invent DPS or price numbers. `exile-mcp` checks every answer against bundled PoE 2 `1.0.1` mod pools, a rules-validated crafting solver, live Trade2 comparables, and optional headless Path of Building (PoE2) math.

---

## What you actually get

### Don't brick your craft

Paste a `Ctrl+C` or `Ctrl+Alt+C` item to see open prefix/suffix slots, legal PoE 2 `1.0.1` next steps, keeper-removal warnings (for example, stopping an `Omen of Whittling` before it deletes your lowest-ilvl keeper mod), Greater vs Perfect Exalted Orb odds, Desecrate / Well of Souls moves, and rules validation. Full guide: [docs/CRAFTING-AND-PRICING.md](docs/CRAFTING-AND-PRICING.md).

### Price items and dump tabs

Pull Trade2 comparables with dilution guards, outlier-stripped quartiles, live Currency Exchange rates, and direct Trade2 links, or batch-price up to 25 `Ctrl+C` dump-tab items in one rate-limit-safe pass. When live comps are missing, `exile-mcp` labels its output as a low-confidence `heuristic_fallback` instead of presenting it as a live quote.

### Find real PoB2 upgrades & solve Timeless Jewels

Audit PoB2 exports, `pobb.in` / `poe.ninja /pob/` links, or local `.xml` files for resistance gaps, max hits, Spirit reservation, rune/Soul Core/`Flux` fixes, amulet anoints, inflated config toggles, uncounted mods (`not_counted`), and per-slot `if_removed` marginal impact. Compare two builds with single-swap `rank_swaps`, get connectivity-safe passive `respec` advice, granular metric sweeps, and `Σ` folded passive stat summaries, or run the clean-room `Heroic Tragedy` & `Undying Hate` Timeless Jewel seed solver with Pareto frontiers and chunked Trade2 seed URLs. Add the optional headless PoB2 LuaJIT engine ([docs/POB2-SETUP.md](docs/POB2-SETUP.md)) for exact before/after DPS and EHP deltas across up to 100 candidate items in one call. Without it, tools return `pathing_only`, `candidates_only`, or `unavailable`.

### Roll safer waystones and heal broken filters

Compile `poe2.re`-compatible Waystone, Vendor, Tablet, Relic, and Stash regexes verified for **0 false positives** under client character caps (`<=50` / `<=250`). Audit and heal existing `.filter` files for `1.0.1` renamed or removed `BaseType`s (such as `Crimson Copper/Leather/Silver` → `Sanguar Resin/Thread/Oil` and removed `Homogenising` Omens) before PoE 2 fails to load them.

### Hunt profit, endgame ROI & offline GameDB

Scan verified `1.0.1` profit crafts with `p50`/`p90` bankroll requirements and break-even resale math, plan Conquerors `1.0` NPC Commander dispatches, compare Pinnacle boss entry costs against chase drop EV, and rank Currency Exchange arbitrage by `ex` per 10k Gold. Query the bundled clean-room MIT GameDB (`data/gamedb-1.0.json.gz`, **516.9 KB** gzipped) offline in `< 2 ms` — 914 PoE 2 keywords, 26 ascendancies (259 notables), 1,246 gems across 13 levels (`1..30`), 642 Bind Spectre Spirit costs & skills, 1,613 extended mods + 127 Vaal enchants, 959 anoints, 543 world areas, and 30 renamed bases — alongside pure-TS passive tree graph math (`treePath.ts`: single-pair BFS `0.28 ms`, multi-target Steiner `0.35 ms`, incremental branch BFS `0.20 ms`, and `1.0` jewel socket radius inspection `0.14 ms`).

### GeForce NOW and offline ready

Run `exile-mcp overlay --mode gfn` behind a tunnel for a tokenized Steam Overlay (`Shift+Tab`) HUD, and pass `--gfn --compact --gfn-sound-mode builtin` when generating or healing loot filters for GGG's cloud filter upload. Regex, filter, crafting math, mechanics, and local player memory all work offline.

---

## How `exile-mcp` differs from other PoE 2 tools

| Tool type | Great for | What `exile-mcp` adds |
| :--- | :--- | :--- |
| **Desktop trade overlays** | Fast in-game `Ctrl+C` price popups and local stash tracking. | Mid-craft `Omen of Whittling` keeper-deletion guards, 3-to-1 Reforging Bench recovery EV, headless PoB2 swaps, GeForce NOW `Shift+Tab` HUD, and zero-install browser tools (`/regex/`, `/check/`). |
| **PoB2-only AI wrappers** | Visual build inspection and local chat around a single PoB2 export. | MIT license with lightweight, pure-JS dependencies (no native addons), one-command `npx` setup for 15 AI clients, portable local memory (`~/.exile-mcp/memory.json`) that follows you across every client and fresh chat with automatic secret scrubbing, CI-gated `1.0.1` live-catalog allowlist blocking removed PoE 1 items, `Sanguar` loot filter healing, Conquerors NPC Commander ROI, and live YouTube/RSS creator pulse. |
| **Static wikis & web calculators** | Quick manual lookups with no local setup. | Connects `1.0.1` mod pools, live Trade2 comps, Currency Exchange spreads, and verified 0-false-positive regexes directly to your pasted items and PoB2 export in one chat or terminal. |

---

## What it reads (and never reads)

- **No memory reads, no DLL injection, no simulated keypresses.** Safe with Grinding Gear Games' Terms of Service. It works only from text you copy or paste, local exports, and rate-limit-respecting public web APIs.
- **Clipboard watching (optional overlay only) runs strictly when PoE 2 is focused.** Non-PoE clipboard text is never read, logged, or sent anywhere.
- **`Client.txt` is read-only and stays local.** Used only by the optional overlay for map timing and zone detection.
- **`POESESSID` is optional and stored in your OS keyring only.** Run `exile-mcp auth login` in your own terminal if you want signed-in Trade2 weighted searches. It does not raise GGG's rate limits; it moves search accounting from your IP to your account.
- **Local memory stays on disk.** Saved notes live in `~/.exile-mcp/memory.json`.
- **Zero telemetry on `@latest`.** Stable releases send no behavioral telemetry by default (`DO_NOT_TRACK=1` honored). `@nightly` testing builds enable anonymous diagnostic telemetry by default (Trade2 queue counters and scrubbed error fingerprints; no PoB codes, cookies, rare names, paths, or IPs), and you can opt out anytime with `exile-mcp telemetry disable` or `DO_NOT_TRACK=1`. Preview payloads with `exile-mcp telemetry preview`. Full policy: [PRIVACY.md](PRIVACY.md).

---

## Benchmarks

Run date `2026-12-28` UTC · Node `v24.19.0` · PoE 2 patch `1.0.1` (`Conquerors of Wraeclast`). Full matrix, trade-offs, and raw provenance live in [BENCHMARKS.md](BENCHMARKS.md).

| Suite | Result | Notes |
| --- | --- | --- |
| Universal 4-Facet Benchmark (`npm run bench:universal`) | **113/113 (100.0%)** · Perf Grade A **7/7** | Knowledge `35/35`, System `25/25`, Synthetic & Metamorphic `53/53`, `0` OOS; warm `p50/p95` **`1.28 / 4.61 ms`**, 10-way concurrent stdio **`1,177 RPS`**, cold **`157 ms`** (`core`) / **`127 ms`** (`full`), `100%` Glama A (68 tools) |
| 65-Task Player-Voice Benchmark (`fixture` mode) | **65/65 (100.0%)** | Core `50/50`, Frontier `15/15`, `0` known-gap failures; `answer 42/42`, `caveat 11/11`, `provisional 4/4`, `refuse 8/8`; **`~864`** est. tok/answer (**-45.8%**), RSS **`53.58 MB`**, init probe **`15.89 ms`**, fresh-proc call median **`368 ms`** ([snapshot](benchmarks/results/2026-12-28-player-bench.json)) |
| Anonymized 7-Tool Live Head-to-Head (20 tasks, PoE 2 `1.0.1`) | **`exile-mcp` 20/20 (100.0%)** | **`5 ms`** median warm (`63 ms` p90, prior H2H run) · **`1.7k core / 11.0k full`** est. tok · **`132 ms`** cold (`full`) · lightweight, pure-JS deps · MIT |
| Offline pricing backtest (16 fixtures) | **100%** range overlap · Spearman **0.979** · **14.6%** MdAPE | Deterministic offline backtest ([`offline-evals.json`](benchmarks/results/offline-evals.json), not live market availability) |

### Anonymized 7-Tool Live Head-to-Head (20 PoE 2 `1.0.1` tasks)

All peers are anonymized to non-identifying architectural labels; `5 Popular Non-MCP Desktop Overlays` are GUI/hotkey scoped and not scored as `0%`.

| Target | Overall | In-Scope | Median Warm | Schema Tokens (`tools/list`) | Cold Start | License |
| --- | ---: | ---: | ---: | ---: | ---: | --- |
| **`exile-mcp`** (68 tools / 10 core) | **20/20 (100.0%)** | **20/20 (100.0%)** | **5 ms** (`63 ms` p90) | **1.7k core / 11.0k full** | **132 ms** | MIT |
| Peer A — Full-Stack Python MCP (`64 / 6 core`) | 18/20 (90.0%) | 18/20 (90.0%) | 173 ms | 1.7k core / 10.2k full | 152 ms | GPL-3.0 |
| Peer B — Headless PoB2 CLI (Standalone SEA CLI) | 16/20 (80.0%) | 16/19 (84.2%) | 372 ms | 0 (CLI) | 99 ms | GPL-3.0 |
| Peer C — Offline Game-DB MCP (`Python · 28 tools`) | 11/20 (55.0%) | 11/13 (84.6%) | 2 ms | 6.4k | 133 ms | MIT |
| Peer D — Desktop Companion MCP (`Python · 18 tools`) | 10/20 (50.0%) | 10/14 (71.4%) | 634 ms | 12.5k | 1,006 ms | MIT |
| Peer E — Live-API Node MCP (`Node.js · 13 tools`) | 7/20 (35.0%) | 7/12 (58.3%) | 608 ms | 4.9k | 570 ms | MIT |
| Peer F — Market-Only Node MCP (`Node.js · 11 tools`) | 1/20 (5.0%) | 1/1 (100.0%) | 426 ms | 1.1k | 223 ms | MIT |

**Where peers still lead:** After the schema diet and lazy-loading pass (`1338637`), `exile-mcp` `core` (**`1.7k` / `1,664` est. tok**) is slightly smaller than Peer A `core` (`1.7k` / `1,730`), `full` (**`11.0k`** est. tok) is `1.08×` Peer A `full` (`10.2k`), stdio cold start (**`132 ms` full / `135 ms` core**) trails only Peer B CLI (`99 ms`), and compact `poe2_craft_plan` is **`4.4 KB`** (down from `38.7 KB`). Peer F still has the smallest MCP schema (`1.1k`), Peer B (CLI) pays `0`, Peer C runs a `2 ms` warm median on its 13 in-scope offline DB tasks (`7` OOS), Peer B computes exact Dreyfus-Wagner Steiner paths (`20` pts vs BFS `22` pts on Ranger → CI), and Peer E scrapes live boss combat stats. See [BENCHMARKS.md](BENCHMARKS.md#where-peers-still-lead) for the full breakdown.

> **Scope note:** Both `bench:universal` and `player-bench` run against deterministic offline fixtures so anyone can reproduce them without hitting Trade2. They do not measure live Trade2 availability on today's market.

Reproduce locally:

```sh
npm run bench:universal
node benchmarks/run-player-bench.mjs --mode fixture --cold-start-probe --out benchmarks/results/2026-12-28-player-bench.json
npx -y exile-mcp@latest eval --pricing
```

---

## FAQ

<details>
<summary><strong>Is exile-mcp safe with Grinding Gear Games' Terms of Service?</strong></summary>

Yes. `exile-mcp` never reads game memory, never injects DLLs, and never automates keyboard or mouse inputs. It operates only on pasted `Ctrl+C` item text, local PoB2 exports, read-only `Client.txt` logs (optional overlay), and rate-limit-respecting public web APIs.
</details>

<details>
<summary><strong>Does it work without a POESESSID cookie or API keys?</strong></summary>

Yes. Offline crafting math, waystone regex compilation, loot filter healing, mechanics search, and local player memory need zero keys or cookies. Optional `exile-mcp auth login` stores a `POESESSID` in your OS keyring only for signed-in Trade2 weighted searches.
</details>

<details>
<summary><strong>Which AI clients and cloud setups are supported?</strong></summary>

Claude Code, Claude Desktop, Cursor, Codex, T3 Code, Cline, Roo Code, Windsurf, Gemini CLI, Zed, OpenCode, Antigravity, OpenClaw, and Hermes via `npx -y exile-mcp@latest init --<client>`, plus GeForce NOW cloud play via tokenized Steam Overlay mode (`--mode gfn`) and compact cloud-safe loot filters.
</details>

<details>
<summary><strong>What happens when Trade2 has no comps or PoB2 LuaJIT is not installed?</strong></summary>

`exile-mcp` refuses to invent quotes or DPS numbers. Thin markets return a direct Trade2 search link and explicit `heuristic_fallback` labeling; missing PoB2 LuaJIT returns `pathing_only`, `candidates_only`, or `unavailable`.
</details>

---

## Website & Documentation

Explore the live site at **[exilemcp.com](https://exilemcp.com)** (with instant **`Ctrl+K` Pagefind search**):

| Hub | URL | What's inside |
| --- | --- | --- |
| Docs & Wiki | [exilemcp.com/docs/](https://exilemcp.com/docs/) | Full setup, MCP clients, CLI reference, and PoE 2 `1.0.1` mechanics |
| Farming Field Manuals | [exilemcp.com/farming/](https://exilemcp.com/farming/) | **15 Interactive Juiced Farming Field Manuals** |
| Crafting Field Manuals | [exilemcp.com/crafting/](https://exilemcp.com/crafting/) | **10 Crafting Field Manuals** |
| Build Field Manuals | [exilemcp.com/builds/](https://exilemcp.com/builds/) | **11 PoE 2 `1.0.1` Build Field Manuals** |
| Interactive Tools | [`/anoint/`](https://exilemcp.com/anoint/) · [`/armour/`](https://exilemcp.com/armour/) · [`/bench/`](https://exilemcp.com/bench/) · [`/check/`](https://exilemcp.com/check/) · [`/checklist/`](https://exilemcp.com/checklist/) · [`/craft/`](https://exilemcp.com/craft/) · [`/filter/`](https://exilemcp.com/filter/) · [`/forgemark/`](https://exilemcp.com/forgemark/) · [`/prices/`](https://exilemcp.com/prices/) · [`/regex/`](https://exilemcp.com/regex/) · [`/spectres/`](https://exilemcp.com/spectres/) · [`/spirit/`](https://exilemcp.com/spirit/) · [`/supports/`](https://exilemcp.com/supports/) · [`/war/`](https://exilemcp.com/war/) | 14 zero-install browser calculators: anoint lookup, armour DR curve, benchmarks, 1.0.1 legality checker, campaign checklist, mid-craft EV coach, loot filter healer, Forgemark/Bloodvial planner, live currency prices, 0-FP regex compiler, Spectre Spirit DB, Spirit knapsack, support gem link auditor, and Conquerors war map |

### Repo Guides

| Audience | Guide |
| --- | --- |
| Players starting out | [docs/PLAYERS.md](docs/PLAYERS.md): pick Overlay, AI Chat, or CLI in 2 minutes |
| Overlay & GeForce NOW | [docs/OVERLAY-AND-GFN.md](docs/OVERLAY-AND-GFN.md): desktop HUD, `Client.txt`, Steam Overlay & GFN filters |
| Crafting & pricing | [docs/CRAFTING-AND-PRICING.md](docs/CRAFTING-AND-PRICING.md): mid-craft safety, Trade2 comps, dump tabs & `report-sale` |
| Exact PoB2 math | [docs/POB2-SETUP.md](docs/POB2-SETUP.md): optional PathOfBuilding-PoE2 + LuaJIT setup & fallback modes |
| AI clients & self-hosting | [docs/MCP-CLIENTS.md](docs/MCP-CLIENTS.md): 15+ clients, Docker, Nix & Kubernetes |
| Complete tool & CLI index | [docs/REFERENCE.md](docs/REFERENCE.md): all **68 tools**, **10 core**, **14 resources**, **6 prompts** |
| Agent installer & index | [llms-install.md](llms-install.md) · [llms.txt](llms.txt): machine-readable setup & tool map |
| Benchmarks & privacy | [BENCHMARKS.md](BENCHMARKS.md) · [PRIVACY.md](PRIVACY.md) · [SECURITY.md](SECURITY.md) |
| Acknowledgements | [docs/ACKNOWLEDGEMENTS.md](docs/ACKNOWLEDGEMENTS.md): open-source PoE 2 projects, data sources & libraries |

---

## Acknowledgements & Open-Source Credits

`exile-mcp` builds on and interoperates with the wider Path of Exile 2 open-source ecosystem:

- **[PathOfBuildingCommunity/PathOfBuilding-PoE2](https://github.com/PathOfBuildingCommunity/PathOfBuilding-PoE2)** — optional local headless LuaJIT calculation engine and skill/passive data
- **[repoe-fork/poe2](https://github.com/repoe-fork/poe2)** — structured PoE 2 base items, mod pools, and Atlas passive tree data
- **[NeverSinkDev/NeverSink-Filter-for-PoE2](https://github.com/NeverSinkDev/NeverSink-Filter-for-PoE2)** — loot filter strictness and styling conventions
- **[veiset/poe.re (`poe2.re`)](https://github.com/veiset/poe.re)** — stash regex syntax inspiration and 1.0.1 parity reference (AGPL-3.0; credited as reference, not bundled as a dependency)
- **[poe2scout](https://poe2scout.com)**, **[Craft of Exile](https://www.craftofexile.com)**, and **[poe2db.tw](https://poe2db.tw)** — live economy rates, mod weights, and datamined 1.0.1 mechanics
- **Runtime & site stack**: `@modelcontextprotocol/sdk`, `zod`, `minisearch`, `re2js`, `txml`, `yalps`, `semver`, Astro, and Pagefind

See [docs/ACKNOWLEDGEMENTS.md](docs/ACKNOWLEDGEMENTS.md) (or [exilemcp.com/docs/acknowledgements/](https://exilemcp.com/docs/acknowledgements/)) for full license and attribution details.

MIT licensed · Lightweight, pure-JS dependencies (no native addons) · Independent of Grinding Gear Games · [Discord](https://discord.gg/s6dYqsBjGB) · Published in the [MCP Registry](https://registry.modelcontextprotocol.io/?q=io.github.grayslawson%2Fexile-mcp).
