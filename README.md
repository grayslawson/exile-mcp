# exile-mcp

![ExileMCP with a brass astrolabe on indigo slate](assets/banner.svg)

**Stop bricking 20 div crafts. Price items in seconds. Find your cheapest PoB2 upgrades.**

[![MIT License](https://img.shields.io/badge/license-MIT-d9b77f?style=flat-square)](LICENSE)
[![GGG ToS-Safe](https://img.shields.io/badge/GGG_ToS-Safe_·_No_Memory_Read-3fb950?style=flat-square)](PRIVACY.md)
[![Player Bench](https://img.shields.io/badge/Player_Bench-30%2F30_Passed-415b91?style=flat-square)](BENCHMARKS.md)
[![Local-First](https://img.shields.io/badge/Local--First-Zero_Cloud_Memory-6e7681?style=flat-square)](PRIVACY.md)
[![npm version](https://img.shields.io/npm/v/exile-mcp?style=flat-square&color=415b91)](https://www.npmjs.com/package/exile-mcp)
[![Glama MCP server score](https://glama.ai/mcp/servers/grayslawson/exile-mcp/badges/score.svg)](https://glama.ai/mcp/servers/grayslawson/exile-mcp)

> **MIT Open-Source · GGG ToS-Safe (no memory read, no injection, no input automation) · 30/30 Player-Bench Verified · Local-First**

[Project site](https://grayslawson.github.io/exile-mcp/) · [Player guide](docs/PLAYERS.md) · [Crafting & Pricing](docs/CRAFTING-AND-PRICING.md) · [PoB2 Setup](docs/POB2-SETUP.md) · [Benchmarks](BENCHMARKS.md) · [Experimental Overlay](docs/OVERLAY-AND-GFN.md) · [简体中文](README_ZH.md)

## Watch Real Player Questions

Every answer below is grounded in bundled PoE 2 `1.0.0c` mod pools, live Trade2 receipts, and real engine outputs — zero fake prices, zero removed PoE 1 recipes.

### 1. *"What's my next big upgrade for damage under 100 div?"*
![Animated demo showing PoB2 + Trade2 upgrade roadmap under 100 div with resist and Spirit safety checks](assets/demo-upgrade-under-100div.gif)

<sub>[Watch HD MP4](assets/demo-upgrade-under-100div.mp4) · Ranked DPS/EHP upgrades with resist & Spirit headroom verified before you buy.</sub>

### 2. *"Price this item for me"*
![Animated demo showing seller-deduped Trade2 price check receipt with listing ages and zero fake prices](assets/demo-price-this-item.gif)

<sub>[Watch HD MP4](assets/demo-price-this-item.mp4) · Live Trade2 seller-deduped IQR range (`5.0–7.75 div`), individual comp rows with listing ages, and direct Trade2 links when markets are thin.</sub>

### 3. *"What's the most lucrative farming strats out right now?"*
![Animated demo showing top Conquerors of Wraeclast 1.0.0c farming strategies, Waystone regex, and Commander ROI](assets/demo-lucrative-farming.gif)

<sub>[Watch HD MP4](assets/demo-lucrative-farming.mp4) · Real 1.0.0c strategy data (Fortress Siege, Ritual Omen, Breach + Delirium) + compiled Waystone regex + offline NPC Commander ROI.</sub>

### 4. *"just slammed T1 mana on my 85 div solar amulet lmao... can i whittle it off or am i gonna brick it?"*
![Animated demo showing Omen of Whittling deleting 24% Cast Speed vs safe Omen of Sinistral Annulment on an 85 div Solar Amulet](assets/demo-midcraft-save.gif)

<sub>[Watch HD MP4](assets/demo-midcraft-save.mp4) · Catches `24% Cast Speed` (mod lvl 66) vs `+185 Mana` (lvl 82) and routes to `Omen of Sinistral Annulment + Orb of Annulment`.</sub>

<details>
<summary>More demos (Breach Ring Void Flux 50/50 · CI Waystone 0-FP Regex + Ritual Tablet · Static SVGs)</summary>

> *"yo price check this breach ring and can i void flux the cold res to chaos?"*

![Animated demo showing seller-deduped Trade2 comp receipt and Void Flux 50/50 brick warning on a Triple-T1 Breach Ring](assets/demo-breach-ring-flux.gif)

> *"give me a t15 waystone regex so i dont brick my CI build + is this 4-mod ritual tablet actually worth anything?"*

![Animated demo showing compiled 33-char 0-FP CI Waystone regex, stash danger highlights, and Ritual Tablet synergy pricing](assets/demo-waystone-regex.gif)

![Craft coaching example showing Omen of Whittling keeper protection](assets/demo-chat-craft.svg)

![Live Trade2 pricing, 0-false-positive waystone regex, and loot filter audit](assets/demo-price-regex.svg)

</details>

> **Why not just ask ChatGPT or Claude directly?** General AI chats routinely hallucinate PoE 1 mechanics (telling you to use removed items like `Orb of Alteration`, `Orb of Scouring`, or a `Crafting Bench`), misread PoE 2 affix tiers (T1 is best, not worst), and invent fake DPS or price numbers. `exile-mcp` grounds every answer in bundled PoE 2 `1.0.0c` mod pools, a rules-validated crafting solver, live Trade2 comparables, and optional real headless Path of Building (PoE2) math.

---

## Quick start (pick your play style)

All local installs require **Node.js 24+**. Exact PoB2 DPS/EHP math is optional and requires **PathOfBuilding-PoE2 v0.27.0+** plus **LuaJIT 2.1 (`2.1.1784535649+`)**.

### 1. Let Your AI Install It — Easiest (Copy-Paste Prompt)

Paste this into **Claude Code, Cursor, Codex, T3 Code, Cline, Roo Code, Gemini CLI, or Windsurf** and let your AI set everything up for you:

```text
Install and configure the exile-mcp MCP server for Path of Exile 2 (https://github.com/grayslawson/exile-mcp) in my environment:
1. Check that Node.js 24+ is installed (if not, give me the one-line install command for my OS).
2. Run `npx -y exile-mcp@latest init --all` (or configure my current AI client's MCP config to run `npx -y exile-mcp@latest`).
3. Run `npx -y exile-mcp@latest doctor` to verify the server starts cleanly.
4. Tell me if I need to restart or open a new chat, then ask me to paste a PoE 2 item (`Ctrl+C`) or `pobb.in` link to test it.
```

### 2. One-Command AI Chat Setup (Manual Terminal)

Prefer to run it yourself? Connect `exile-mcp` to all detected AI clients in one command, then restart or open a fresh chat:

```sh
npx -y exile-mcp@latest init --all
npx -y exile-mcp@latest doctor
```

Configure a single client with flags like `init --claude`, `init --cursor`, `init --codex`, or `init --t3 --global`. The default `core` profile exposes **10 core tools** (including `poe2_module` for progressive discovery); pass `--profile full` to expose all **68 tools** and **13 resources** upfront. Full setup for 15+ clients, Docker, Nix, and Kubernetes lives in [docs/MCP-CLIENTS.md](docs/MCP-CLIENTS.md).

<details>
<summary>Experimental: Local / GeForce NOW Overlay (in active development)</summary>

An experimental passive overlay is available for testing (`npx -y exile-mcp@latest overlay` or `--mode gfn`). See [Overlay & GeForce NOW Setup](docs/OVERLAY-AND-GFN.md).

</details>

### 3. Offline Terminal CLI (no AI needed)

Use the fast offline tools directly from your terminal with zero API keys and zero rate limits:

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

---

## What you actually get

### 1. Don't Brick Your Craft

Paste a `Ctrl+C` or `Ctrl+Alt+C` item to see open prefix/suffix slots, legal PoE 2 `1.0.0c` next steps, keeper-removal warnings (for example, stopping an `Omen of Whittling` before it deletes your lowest-ilvl keeper mod), Greater vs Perfect Exalted Orb odds, Desecrate / Well of Souls moves, and rules-engine validation. Full guide: [docs/CRAFTING-AND-PRICING.md](docs/CRAFTING-AND-PRICING.md).

### 2. Price Items & Dump Tabs

Get Trade2 comparables with dilution guards, outlier-stripped quartiles, live Currency Exchange rates, and direct Trade2 links—or batch-price up to 25 `Ctrl+C` dump-tab items in a single rate-limit-safe pass. When live comps are missing, `exile-mcp` labels its result explicitly as a low-confidence `heuristic_fallback` instead of pretending it's a live quote.

### 3. Find Real PoB2 Upgrades

Audit PoB2 exports, `pobb.in` / `poe.ninja /pob/` links, or local `.xml` files for resistance gaps, max hits, Spirit reservation, rune/Soul Core/`Flux` fixes, amulet anoints, and config-inflation warnings. Add the optional headless PoB2 LuaJIT engine ([docs/POB2-SETUP.md](docs/POB2-SETUP.md)) for exact before/after DPS and EHP deltas across up to 100 candidate items in one call. Without it, tools honestly return `pathing_only`, `candidates_only`, or `unavailable`.

### 4. Roll Safer Waystones & Fix Your Filter

Compile `poe2.re`-compatible Waystone, Vendor, Tablet, Relic, and Stash regexes verified for **0 false positives** under client character caps (`<=50` / `<=250`). Audit and heal existing `.filter` files for `1.0.0c` renamed or removed `BaseType`s (such as `Crimson Copper/Leather/Silver` → `Sanguar Resin/Thread/Oil` and removed `Homogenising` Omens) before PoE 2 fails to load them.

### 5. Hunt Profit & Endgame ROI

Scan verified `1.0.0c` profit crafts with `p50`/`p90` bankroll requirements and honest break-even resale math, plan Conquerors `1.0` NPC Commander dispatches, compare Pinnacle boss entry costs against chase drop EV, and rank Currency Exchange arbitrage by `ex` per 10k Gold.

### 6. GeForce NOW & Offline Ready

No desktop install needed to keep playing smart on cloud VMs: run `exile-mcp overlay --mode gfn` behind a tunnel for a tokenized Steam Overlay (`Shift+Tab`) HUD, and pass `--gfn --compact --gfn-sound-mode builtin` when generating or healing loot filters for GGG's cloud filter upload. Regex, filter, crafting math, mechanics, and local player memory all work offline.

---

## Benchmarks (transparent & reproducible)

Run date `2026-12-23` UTC · `exile-mcp` `0.2.0-alpha.11` (full profile, 68 tools) · Node `v26.15.1` · PoE 2 patch `1.0.0c` · dataset vintage `2026-12-21`. Method, charts, and raw JSON: [BENCHMARKS.md](BENCHMARKS.md).

| Player check | Result | Source / mode |
| --- | --- | --- |
| Are answers right on real player questions? | **29/30** (**96.7%**); 5 categories 5/5, Trap questions 4/5 | `player-bench` (`fixture` mode, stubbed network) |
| Does it admit uncertainty & refuse traps? | **12/13** honesty checks (**92.3%**): 12 caveated, 5 provisional, 3 refused | `player-bench` (`fixture` mode, stubbed network) |
| How fast & light is one answer? | Median **216 ms** wall-clock · **~1,542 est. tokens** per answer | `player-bench` (`fixture` mode, single-process call) |
| Offline pricing backtest (16 fixtures) | **100%** range overlap · Spearman **0.979** · **14.6%** MdAPE | **Offline fixture backtest** (`offline-evals.json`, not live market availability) |

> **Honesty note:** Both `player-bench` and the 16-fixture pricing backtest run against deterministic offline fixtures so anyone can reproduce them without hitting Trade2. They do **not** measure live Trade2 availability or live craft-vs-sale accuracy on today's market. See the known gap (`trap-fake-skill`) and full methodology in [BENCHMARKS.md](BENCHMARKS.md).

Reproduce locally:

```sh
node benchmarks/run-player-bench.mjs --mode fixture --out benchmarks/results/2026-12-23-player-bench.json
npx -y exile-mcp@latest eval --pricing
```

---

## Optional Signed-In Trade2 & Privacy

- **Local by default:** Player memory lives in `~/.exile-mcp/memory.json`. Zero game memory reads, zero DLL injection, zero input automation.
- **Opt-in telemetry only:** Strictly **OFF** by default (`DO_NOT_TRACK=1` honored). Preview payloads anytime with `exile-mcp telemetry preview`. Full policy: [PRIVACY.md](PRIVACY.md).
- **Optional `POESESSID`:** Run `exile-mcp auth login` in your own terminal to store a session cookie in your OS keyring. It does **not** raise GGG's rate limits—it moves trade-search accounting from your IP to your account (same limits) and unlocks weighted queries that anonymous complexity caps reject.

---

## Documentation

| Audience | Guide |
| --- | --- |
| Players starting out | [docs/PLAYERS.md](docs/PLAYERS.md) — pick Overlay, AI Chat, or CLI in 2 minutes |
| Overlay & GeForce NOW | [docs/OVERLAY-AND-GFN.md](docs/OVERLAY-AND-GFN.md) — desktop HUD, `Client.txt`, Steam Overlay & GFN filters |
| Crafting & pricing | [docs/CRAFTING-AND-PRICING.md](docs/CRAFTING-AND-PRICING.md) — mid-craft safety, Trade2 comps, dump tabs & `report-sale` |
| Exact PoB2 math | [docs/POB2-SETUP.md](docs/POB2-SETUP.md) — optional PathOfBuilding-PoE2 + LuaJIT setup & fallback modes |
| AI clients & self-hosting | [docs/MCP-CLIENTS.md](docs/MCP-CLIENTS.md) — 15+ clients, Docker, Nix & Kubernetes |
| Complete tool & CLI index | [docs/REFERENCE.md](docs/REFERENCE.md) — all **68 tools**, **10 core**, **13 resources**, **6 prompts** |
| Agent installer | [llms-install.md](llms-install.md) — verification & MCP host instructions |
| Benchmarks & privacy | [BENCHMARKS.md](BENCHMARKS.md) · [PRIVACY.md](PRIVACY.md) · [SECURITY.md](SECURITY.md) |

MIT licensed · Zero runtime npm dependencies · Independent of Grinding Gear Games · Published in the [MCP Registry](https://registry.modelcontextprotocol.io/?q=io.github.grayslawson%2Fexile-mcp).
