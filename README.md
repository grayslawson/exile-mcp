# exile-mcp

![ExileMCP with a brass astrolabe on indigo slate](assets/banner.svg)

Path of Exile 2 tools for your MCP client and terminal. Audit Path of Building exports, plan crafts from copied item text, search Trade2, and compile loot and waystone filters.

[Project site](https://grayslawson.github.io/exile-mcp/) · [Client setup](docs/MCP-CLIENTS.md) · [Tool reference](docs/REFERENCE.md) · [Benchmarks](BENCHMARKS.md) · [简体中文](README_ZH.md)

[![npm version](https://img.shields.io/npm/v/exile-mcp?style=flat-square&color=415b91)](https://www.npmjs.com/package/exile-mcp)
[![Glama MCP server score](https://glama.ai/mcp/servers/grayslawson/exile-mcp/badges/score.svg)](https://glama.ai/mcp/servers/grayslawson/exile-mcp)
[![MIT License](https://img.shields.io/badge/license-MIT-d9b77f?style=flat-square)](LICENSE)

## Quick start

Use **Node.js 24 or later**. From your project directory, configure supported clients detected by the installer, then run diagnostics.

```sh
npx -y exile-mcp@latest init --all
npx -y exile-mcp@latest doctor
```

Restart your MCP client or open a fresh agent session after installation. To configure one client, use an option such as `init --claude` or follow the [client-specific instructions](docs/MCP-CLIENTS.md). For a manual stdio connection, use `npx` as the executable and `["-y", "exile-mcp@latest"]` as the arguments.

The default `core` profile loads ten tools, including `poe2_module` for discovering the rest. Use `--profile full` to advertise all 68 tools at startup.

## What to try

| Workflow | Example request | Tools |
| --- | --- | --- |
| Build audit | “Read this PoB2 export and show my weakest max hit and resistance gaps.” | `poe2_pob_audit`, `poe2_pob_fix_gaps` |
| Crafting | “Read this copied item and compare finishing it against buying an equivalent item.” | `poe2_craft_coach`, `poe2_craft_validate` |
| Trade | “Find live Trade2 comparables and show me how the estimate was derived.” | `poe2_price_item`, `poe2_trade_search` |
| Maps and filters | “Compile a waystone regex for this build and audit my loot filter.” | `poe2_regex`, `poe2_filter_audit` |
| Filter cleanup | “Restyle my `.filter` for 1.0 and patch the hidden valuables back in.” | `poe2_filter_restyle`, `poe2_filter_patch` |
| League research | “Check current currency prices and recent creator farming guides.” | `poe2_prices_live`, `poe2_creator_pulse` |

Filters and regex are offline tools (no API key, no rate limit) in the `filter` module. In the default `core` profile, ask `poe2_module({ action: "describe", module: "filter" })` for ready-to-run examples, or from the terminal:

```sh
npx -y exile-mcp@latest regex compile --domain waystone --preset es_ci
npx -y exile-mcp@latest filter generate --strictness strict --theme obsidian_gold
npx -y exile-mcp@latest filter restyle --filter @filter.filter --heal-deprecated
```

Signed-in Trade2 is optional: `npx -y exile-mcp@latest auth login` stores a `POESESSID` session cookie in your OS keyring. It does not raise GGG's rate limits — it moves trade-search accounting from your IP to your account (same limits) and enables weighted searches. When a newer release is known, `exile-mcp_status` and the first tool result show a one-line update prompt; set `EXILE_MCP_LATEST` for offline installs or `EXILE_MCP_NO_UPDATE_CHECK=1` to disable it.

<details>
<summary>See example outputs</summary>

![CLI output example](assets/demo.svg)
![Craft coaching example](assets/demo-chat-craft.svg)
![Trade pricing and waystone filter example](assets/demo-price-regex.svg)

</details>

## Benchmarks

Fixture run on `2026-12-23` UTC: ExileMCP `0.2.0-alpha.11` (full profile, 68 tools), Node `v26.15.1`, PoE 2 patch `1.0.0c`, dataset vintage `2026-12-21` (catalog snapshot `2026-12-21`). Source JSON: [`benchmarks/results/2026-12-23-player-bench.json`](benchmarks/results/2026-12-23-player-bench.json). Method, captions and a short Maintainer appendix: [BENCHMARKS.md](BENCHMARKS.md).

| Player question | Result from the 30-question corpus | Chart |
| --- | --- | --- |
| Are the answers correct? | **29/30** answered correctly (**96.7%**); five categories 5/5, Trap questions 4/5 | [correctness](charts/player-bench-correctness.png) |
| Does a craft-cost estimate match a real price? | No comparable rows yet (`estimate_vs_live: []`) | [estimate vs live](charts/player-bench-estimate-vs-live.png) |
| How fresh are the prices? | Median snapshot age **0.1 min**; p90 and max **14,319.5 min** | [freshness](charts/player-bench-freshness.png) |
| What does an answer cost? | Median **216 ms** wall-clock and **~1,542 est. tokens** per answer | [cost per answer](charts/player-bench-cost-per-answer.png) |
| Does the tool admit uncertainty? | **12/13** honesty checks passed (**92.3%**): 12 caveated, 5 provisional, 3 refused | [honesty](charts/player-bench-honesty.png) |

The six charts also include a per-question matrix. Fixture mode stubs the network and starts a fresh Node process per question, so these are deterministic tool-behaviour measurements, not live market availability. Reproduce with:

```sh
node benchmarks/run-player-bench.mjs --mode fixture --out benchmarks/results/2026-12-23-player-bench.json
```

## Documentation

- [Client setup and deployment](docs/MCP-CLIENTS.md) covers desktop clients, editors, stdio, Streamable HTTP, Docker, Nix and Kubernetes.
- [Tool and CLI reference](docs/REFERENCE.md) covers the tool matrix, resources, prompts and optional headless PoB2 calculations.
- [Agent installation guide](llms-install.md) describes setup and verification for an MCP host.
- [Benchmarks](BENCHMARKS.md) records dated fixture results, commands and limitations.
- [Privacy](PRIVACY.md), [security](SECURITY.md), and [contributing](CONTRIBUTING.md) cover data handling and development.

`exile-mcp` targets Path of Exile 2 1.0 (Conquerors of Wraeclast) and has zero runtime npm dependencies. It uses copied item text, bundled game data and read-only lookups. Live price results depend on availability, and exact PoB2 comparisons require the optional calculation engine: **PathOfBuilding-PoE2 v0.27.0+** plus a LuaJIT 2.1 build from 2026-07-20 or newer (`2.1.1784535649+`; PoB2 >=0.24 uses Luau-style syntax that older LuaJIT cannot parse) (`exile-mcp doctor` prints a one-command setup). Without it, tools fall back to `pathing_only` / `candidates_only` or heuristic estimates and say so. Player memory is local and telemetry is opt-in.

MIT licensed. Independent of Grinding Gear Games. Published in the [MCP Registry](https://registry.modelcontextprotocol.io/?q=io.github.grayslawson%2Fexile-mcp).
