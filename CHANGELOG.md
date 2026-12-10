# Changelog

All notable changes to **`exile-mcp`** are documented in this file.
Releases are automated via [Release Please](https://github.com/googleapis/release-please) using [Conventional Commits](https://www.conventionalcommits.org/).

## [0.1.0-alpha.6](https://github.com/grayslawson/exile-mcp/releases/tag/v0.1.0-alpha.6) (2026-12-10)

### Features

- **Official PoE2 1.0 `.build` & `.zip` Importer (Zero Dependencies)**: Added pure-Node `.zip` + `.build` JSON parser (`src/pob/buildFile.ts`), GGG internal Ascendancy ID mapping (`Monk3` -> `Acolyte of Chayula`, etc.), gem metadata humanization (`SupportGemMagnifiedEffectTwo` -> `Magnified Effect II`), CLI `exile-mcp builds import <path.zip|.build|dir>`, MCP Tool #31 (`poe2_import_build_file`), custom persistent build storage (`~/.exile-mcp/builds-custom.json`), and bundled Jungroan's 4-stage `[1.0] Chaos Trapper Chayula League Starter` into `data/builds-1.0.json`.

## [0.1.0-alpha.5](https://github.com/grayslawson/exile-mcp/releases/tag/v0.1.0-alpha.5) (2026-12-10)

### Features

- **Bundled & Hot-Updatable PoE2 1.0 Build Index (`data/builds-1.0.json`)**: Ships structured build metadata (ascendancy, main skill, key bases, desired mods, creator attribution & guide links — never republished guide prose) as MCP Resource #8 (`exile-mcp://builds/1.0`), instant offline support in `poe2_build_guides` / `exile-mcp guides search --offline`, dynamic build-demand matching in `poe2_price_item`, and SHA-256-verified hot refreshes in `exile-mcp update-data`.

## [0.1.0-alpha.4](https://github.com/grayslawson/exile-mcp/releases/tag/v0.1.0-alpha.4) (2026-12-10)

### Features

- **Privacy-First Opt-In Telemetry (`PRIVACY.md`)**: Strictly OFF by default (`DO_NOT_TRACK=1` & `EXILE_MCP_TELEMETRY=0` honored), with interactive `[y/N]` opt-in prompt during TTY `exile-mcp init`, `exile-mcp telemetry status|enable|disable|preview`, PII/path/token/PoB-name scrubbing, and SSRF public-HTTPS guard.
- **Explicit Rare Sale Reporting (`exile-mcp report-sale` & MCP Tool #30 `poe2_report_outcome`)**: Players and AI agents can report actual sold prices (`4 div`, `180 ex`, `50 chaos`) with `--dry-run` preview to calibrate zero-comp pricing and open PoE2 fine-tuning datasets.
- **Zero-Dependency Self-Hostable Collector**: Added `deploy/telemetry/ingest-server.mjs` and hardened NixOS + Traefik HTTP-01 module (`deploy/telemetry/vps-nixos-module.nix`), targeting `https://exilemcp.duckdns.org/v1/events` by default.

## [0.1.0-alpha.1](https://github.com/grayslawson/exile-mcp/releases/tag/v0.1.0-alpha.1) (2026-12-10)

### Features

- **Exact Bellman SSP MDP Crafting Solver**: Howard Policy Iteration + Gauss-Seidel solver with Greater/Perfect Essence crystallisation, Conquerors 1.0 Forgemark/Bloodvial lock transitions, true finished-item quantiles (`p10 / p50 / p80 / p95`), and exact restart thresholds (`31.6x` cheaper than naive exalt-and-restart on ilvl 82 Breach Rings).
- **Mid-Craft `Ctrl+C` Advisor**: Parses pasted in-game PoE2 items, tracks fractured and desecrated mods, catches Omen of Whittling keeper traps, recommends 0%-risk Omen of Light cleanup, and surfaces the Unrevealed Desecrate + Fracture 1-in-3 lock trick (including SSF mode).
- **Calibrated Zero-Comp Meta-Aware Rare Pricing**: Prices rares with zero Trade2 comps using mod tiers, synergy, defence ceilings, and live meta overlap (`100%` strict overlap, `0.982` Spearman correlation, `18.8%` MdAPE across 16 PoE2 1.0 fixtures) plus pre-filtered Trade2 links.
- **Live Creator Pulse, 1.0 Build Guides & Extensible Sources**: Live-scans 52+ verified PoE2 YouTube creators via Atom RSS (`poe2_creator_pulse`), extracts 1.0 `pobb.in` / Mobalytics / Maxroll / `poe.ninja` guide links (`poe2_build_guides`), fuses Reddit + creator hype (`poe2_hype_scan`), and lets users discover, add, or remove custom channels/RSS feeds (`poe2_creators_manage`).
- **PoB2 Build Doctor & Upgrade Roadmaps**: Resolves raw codes, `pobb.in`, `poe.ninja/poe2/pob`, and `maxroll.gg`, strips inflated config boxes, compares PoBs side-by-side, solves Spirit 0/1 knapsack and Rune/Soul Core gaps, and builds budget-tiered Pareto upgrade plans.
- **0-False-Positive Regex, Trade2 URLs & 1.0 Economy**: Compiles `<=50`-char Waystone/stash regexes with `0` false positives, builds zero-rate-limit Trade2 search/exchange URLs, and computes Alva Currency Exchange arbitrage, Pinnacle Boss EV, Atlas farming strats, and 1.0 offline Commander ROI.
- **Universal Agent & Deployment Support**: 29 MCP `2026-07-28` tools, 7 resources (including interactive MCP Apps HTML cards), 6 prompts, Form-Mode Elicitation, OpenAPI 3.1.0 REST, OpenAI/Anthropic SDK adapters, 1-command `exile-mcp init` across 10 AI clients, zero runtime npm dependencies, Docker, Nix flake, and Helm/Flux Kubernetes charts.
