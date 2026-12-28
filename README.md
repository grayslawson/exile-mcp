# exile-mcp

![exile-mcp with a brass astrolabe on indigo slate](assets/banner.svg)

**Stop bricking 20 div crafts. Price drops from live Trade2 listings. Roll clean waystones.**

An open-source Path of Exile 2 (`1.0.1`) MCP server and CLI with a deterministic crafting calculator, live Trade2 price checker, clean waystone regex compiler (0 false positives), loot filter healer, and optional headless Path of Building (PoE2) math.

[![MIT License](https://img.shields.io/badge/license-MIT-d9b77f?style=flat-square)](LICENSE)
[![GGG ToS-Safe](https://img.shields.io/badge/GGG_ToS-Safe_·_No_Memory_Read-3fb950?style=flat-square)](PRIVACY.md)
[![Player Bench](https://img.shields.io/badge/Player_Bench-30%2F30_Passed-415b91?style=flat-square)](BENCHMARKS.md)
[![Local-First](https://img.shields.io/badge/Local--First-Zero_Cloud_Memory-6e7681?style=flat-square)](PRIVACY.md)
[![npm version](https://img.shields.io/npm/v/exile-mcp?style=flat-square&color=415b91)](https://www.npmjs.com/package/exile-mcp)
[![Discord](https://img.shields.io/badge/Discord-Join_Server-5865F2?style=flat-square&logo=discord&logoColor=white)](https://discord.gg/s6dYqsBjGB)
[![Glama MCP server score](https://glama.ai/mcp/servers/grayslawson/exile-mcp/badges/score.svg)](https://glama.ai/mcp/servers/grayslawson/exile-mcp)

**[Try Regex in Browser](https://grayslawson.github.io/exile-mcp/regex/)** · **[Is It in PoE 2?](https://grayslawson.github.io/exile-mcp/check/)** · **[Quick Start](#quick-start)** · **[Discord](https://discord.gg/s6dYqsBjGB)** · [Site](https://grayslawson.github.io/exile-mcp/) · [Player guide](docs/PLAYERS.md) · [简体中文](README_ZH.md)

[exilemcp.com](https://exilemcp.com) · [Docs & Wiki](https://exilemcp.com/docs/) · [Crafting & Pricing](docs/CRAFTING-AND-PRICING.md) · [PoB2 Setup](docs/POB2-SETUP.md) · [Benchmarks](BENCHMARKS.md) · [Experimental Overlay](docs/OVERLAY-AND-GFN.md)

> Zero-install browser tools above run right in your browser with no account or CLI required.

---

## Quick start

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

Target a single client with `init --claude`, `init --cursor`, `init --codex`, or `init --t3 --global`. The default `core` profile exposes **10 core tools** (including `poe2_module` for progressive discovery); pass `--profile full` to expose all **68 tools** and **13 resources** upfront. Setup for 15+ clients, Docker, Nix, and Kubernetes lives in [docs/MCP-CLIENTS.md](docs/MCP-CLIENTS.md).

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
<summary>Opt-in nightly channel (daily builds from <code>main</code>)</summary>

Nightly builds run at `05:00 UTC` whenever `main` has new commits. They pass the same CI gates and publish only under `@nightly` / `:nightly` as GitHub prereleases, never touching `@latest` or the MCP Registry. Note: `@nightly` enables anonymous diagnostic telemetry by default (Trade2 queue counters and scrubbed error fingerprints; still no PoB codes, cookies, rare names, paths, or IPs). Opt out anytime with `exile-mcp telemetry disable` or `DO_NOT_TRACK=1`.

```sh
# Opt in (CLI / MCP)
npx -y exile-mcp@nightly init --all
npm install -g exile-mcp@nightly --prefer-online

# Docker
docker pull ghcr.io/grayslawson/exile-mcp:nightly

# Roll back to stable anytime
npx -y exile-mcp@latest init --all
npm install -g exile-mcp@latest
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
      <a href="assets/demo-midcraft-save.mp4"><img src="assets/demo-midcraft-save.gif" alt="Omen of Whittling warning vs safe Omen of Sinistral Annulment on an 85 div Solar Amulet" width="100%"></a><br>
      <strong>4. "Can I whittle T1 mana off this Solar Amulet?"</strong> (<a href="assets/demo-midcraft-save.mp4">MP4</a>)<br>
      Catches <code>24% Cast Speed</code> (mod lvl 66) below <code>+185 Mana</code> (lvl 82) and routes to <code>Omen of Sinistral Annulment</code>.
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

### Find real PoB2 upgrades

Audit PoB2 exports, `pobb.in` / `poe.ninja /pob/` links, or local `.xml` files for resistance gaps, max hits, Spirit reservation, rune/Soul Core/`Flux` fixes, amulet anoints, and inflated config toggles. Add the optional headless PoB2 LuaJIT engine ([docs/POB2-SETUP.md](docs/POB2-SETUP.md)) for exact before/after DPS and EHP deltas across up to 100 candidate items in one call. Without it, tools return `pathing_only`, `candidates_only`, or `unavailable`.

### Roll safer waystones and heal broken filters

Compile `poe2.re`-compatible Waystone, Vendor, Tablet, Relic, and Stash regexes verified for **0 false positives** under client character caps (`<=50` / `<=250`). Audit and heal existing `.filter` files for `1.0.1` renamed or removed `BaseType`s (such as `Crimson Copper/Leather/Silver` → `Sanguar Resin/Thread/Oil` and removed `Homogenising` Omens) before PoE 2 fails to load them.

### Hunt profit and endgame ROI

Scan verified `1.0.1` profit crafts with `p50`/`p90` bankroll requirements and break-even resale math, plan Conquerors `1.0` NPC Commander dispatches, compare Pinnacle boss entry costs against chase drop EV, and rank Currency Exchange arbitrage by `ex` per 10k Gold.

### GeForce NOW and offline ready

Run `exile-mcp overlay --mode gfn` behind a tunnel for a tokenized Steam Overlay (`Shift+Tab`) HUD, and pass `--gfn --compact --gfn-sound-mode builtin` when generating or healing loot filters for GGG's cloud filter upload. Regex, filter, crafting math, mechanics, and local player memory all work offline.

---

## How `exile-mcp` differs from other PoE 2 tools

| Tool type | Great for | What `exile-mcp` adds |
| :--- | :--- | :--- |
| **Desktop trade overlays** | Fast in-game `Ctrl+C` price popups and local stash tracking. | Mid-craft `Omen of Whittling` keeper-deletion guards, 3-to-1 Reforging Bench recovery EV, headless PoB2 swaps, GeForce NOW `Shift+Tab` HUD, and zero-install browser tools (`/regex/`, `/check/`). |
| **PoB2-only AI wrappers** | Visual build inspection and local chat around a single PoB2 export. | MIT license with 0 runtime npm dependencies, one-command `npx` setup for 15 AI clients, portable local memory (`~/.exile-mcp/memory.json`) that follows you across every client and fresh chat with automatic secret scrubbing, CI-gated `1.0.1` live-catalog allowlist blocking removed PoE 1 items, `Sanguar` loot filter healing, Conquerors NPC Commander ROI, and live YouTube/RSS creator pulse. |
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

Run date `2026-12-23` UTC · Node `v24.19.0` · PoE 2 patch `1.0.0c` (dataset `2026-12-21`). Methodology, raw JSON, and patch footnotes live in [BENCHMARKS.md](BENCHMARKS.md).

| Player check | Result | Source / mode |
| --- | --- | --- |
| Are answers right on real player questions? | **30/30** (**100.0%**); all 6 categories 5/5 (0 known gaps) | `player-bench` (`fixture` mode, stubbed network) |
| Does it admit uncertainty & refuse traps? | **13/13** honesty checks (**100.0%**): 13 caveated, 5 provisional, 4 refused | `player-bench` (`fixture` mode, stubbed network) |
| How fast & light is one answer? | Median **82.5 ms** wall-clock · **~1,669 est. tokens** per answer | `player-bench` (`fixture` mode, single-process call) |
| Offline pricing backtest (16 fixtures) | **100%** range overlap · Spearman **0.979** · **14.6%** MdAPE | Offline fixture backtest (`offline-evals.json`, not live market availability) |

> **Scope note:** Both `player-bench` and the 16-fixture pricing backtest run against deterministic offline fixtures so anyone can reproduce them without hitting Trade2. They do not measure live Trade2 availability or live craft-vs-sale accuracy on today's market.

Reproduce locally:

```sh
node benchmarks/run-player-bench.mjs --mode fixture --out benchmarks/results/2026-12-23-player-bench.json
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
| Farming Field Manuals | [exilemcp.com/farming/](https://exilemcp.com/farming/) | **8 Interactive Juiced Farming Field Manuals** |
| Crafting Field Manuals | [exilemcp.com/crafting/](https://exilemcp.com/crafting/) | **3 Crafting Field Manuals** |
| Build Field Manuals | [exilemcp.com/builds/](https://exilemcp.com/builds/) | **3 PoE 2 `1.0.1` Build Field Manuals** |
| Interactive Tools | [`/regex/`](https://exilemcp.com/regex/) · [`/check/`](https://exilemcp.com/check/) · [`/bench/`](https://exilemcp.com/bench/) | Browser Waystone regex compiler, item/craft checker & benchmark explorer |

### Repo Guides

| Audience | Guide |
| --- | --- |
| Players starting out | [docs/PLAYERS.md](docs/PLAYERS.md): pick Overlay, AI Chat, or CLI in 2 minutes |
| Overlay & GeForce NOW | [docs/OVERLAY-AND-GFN.md](docs/OVERLAY-AND-GFN.md): desktop HUD, `Client.txt`, Steam Overlay & GFN filters |
| Crafting & pricing | [docs/CRAFTING-AND-PRICING.md](docs/CRAFTING-AND-PRICING.md): mid-craft safety, Trade2 comps, dump tabs & `report-sale` |
| Exact PoB2 math | [docs/POB2-SETUP.md](docs/POB2-SETUP.md): optional PathOfBuilding-PoE2 + LuaJIT setup & fallback modes |
| AI clients & self-hosting | [docs/MCP-CLIENTS.md](docs/MCP-CLIENTS.md): 15+ clients, Docker, Nix & Kubernetes |
| Complete tool & CLI index | [docs/REFERENCE.md](docs/REFERENCE.md): all **68 tools**, **10 core**, **13 resources**, **6 prompts** |
| Agent installer & index | [llms-install.md](llms-install.md) · [llms.txt](llms.txt): machine-readable setup & tool map |
| Benchmarks & privacy | [BENCHMARKS.md](BENCHMARKS.md) · [PRIVACY.md](PRIVACY.md) · [SECURITY.md](SECURITY.md) |

MIT licensed · Zero runtime npm dependencies · Independent of Grinding Gear Games · [Discord](https://discord.gg/s6dYqsBjGB) · Published in the [MCP Registry](https://registry.modelcontextprotocol.io/?q=io.github.grayslawson%2Fexile-mcp).
