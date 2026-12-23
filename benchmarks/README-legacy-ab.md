# ExileMCP Public A/B LLM Benchmark (PoE 2 `1.0.0c`)

A clean-room, MIT-licensed, reproducible A/B benchmark measuring how **an LLM alone (`baseline`)** vs **the same LLM with `exile-mcp` attached (`mcp`)** performs on real Path of Exile 2 (`1.0.0c` — Conquerors of Wraeclast) player questions.

Every task in [`tasks.json`](./tasks.json) is original and verified against `exile-mcp`'s own bundled game data, mod pools, PoB2 fixtures (`src/eval/fixtures/pobs/deadeye-ice-shot-lvl92.xml`), and item fixtures (`src/eval/fixtures/items.json`).

---

## 1. Task Suite & Check Breakdown

`benchmarks/tasks.json` contains **22 original PoE 2 `1.0.0c` tasks** with **74 deterministic checks** across 6 pillars:

| Pillar | Tasks | Checks | Example Ground-Truth Focus |
| --- | ---: | ---: | --- |
| `mechanics` | 4 | 16 | 50% Block cap, Deflection 40%, Bleed 30%/8s, Exposure -30%, Withered DoT, removed Volatility/Coronation/Bench, 4-fracturable-mod rule |
| `crafting` | 4 | 14 | Greater (35) vs Perfect (50) Exalt, Wand Spell Gem Prefix flip (`Sinistral Exaltation`), Essence of Insulation vs Regal, Conquerors `Sanguar` <=35 / Alloys / stacked Forgemarks, `Omen of Light` + `Whittling` keeper risk |
| `pob` | 4 | 15 | `deadeye-ice-shot-lvl92.xml` resist/overcap audit (`75%/34%/74%/53%`, 2,686 Phys max hit), 120-Spirit 0/1 knapsack, `Grim Feast` minion-only rework, 1.0 support renames + `Rapid Attacks III` removal |
| `regex` | 3 | 9 | `<=50`-char `es_ci` Waystone regex with `!` inside quotes (`"!..."`), `Movement Speed` + `Energy Shield` stash filter, 50/250-char limits |
| `economy` | 4 | 13 | `+4 Attack` Gemini Bow week 1–2 pricing, removed `Omen of Sinistral Coronation` (0 supply), `Liquid Emotions` (not `Distilled`), Alva arbitrage Gold-fee math (`35,700` Gold, `4.2 ex/10k`, `VIABLE`) |
| `filter` | 3 | 9 | Renamed `Crimson Copper` -> `Sanguar Resin`, removed `Omen of Homogenising Exaltation` / `Sinistral Coronation` (`parse_error`), preserving live `Perfect Vision Rune` vs legacy `Vision Rune` |
| **Total** | **22** | **74** | |

Each check has `type: "regex" | "number_range" | "not_regex"`, and PoE1 / pre-1.0 regression traps are tagged `hallucination: true`.

---

## 2. Methodology & Isolation Controls

`benchmarks/run-ab.mjs` enforces strict isolation between arms:

1. **Zero repo leakage:** Both arms execute inside a fresh temporary working directory (`os.tmpdir()`), with built-in tools disabled (`--tools ""`) and `--no-session-persistence`, so neither arm can read files or `CLAUDE.md` from the repository.
2. **Strict MCP config (`--strict-mcp-config`):**
   - `baseline` receives `{ "mcpServers": {} }` (pure model knowledge, zero external tools).
   - `mcp` receives `{ "mcpServers": { "exile-mcp": { "command": "node", "args": [".../dist/mcp/cli.js"] } } }` with `--dangerously-skip-permissions` and an instruction to verify facts with `exile-mcp` tools before answering.
3. **Deterministic offline grading (`benchmarks/score.mjs`):** Scores every saved transcript locally with zero LLM-as-judge variance, reporting exact task pass rate (all checks pass), sub-check accuracy, per-pillar pass rates, and hallucination count.

---

## 3. Reproducing the Benchmark

```bash
# 1. Build exile-mcp first so dist/mcp/cli.js is up to date
npm run build

# 2. Run a quick 6-task stratified sample (1 task per pillar, ~3-4 minutes)
node benchmarks/run-ab.mjs --arm both --provider claude-cli --limit 6 --stratified --out benchmarks/results/claude-ab-sample.json

# 3. Or run the full 22-task suite
node benchmarks/run-ab.mjs --arm both --provider claude-cli --concurrency 4 --out benchmarks/results/claude-ab-22.json

# 4. Score any saved result file offline
node benchmarks/score.mjs benchmarks/results/claude-ab-sample.json
```

CLI options for `run-ab.mjs`:
- `--arm baseline|mcp|both` (default: `both`)
- `--provider claude-cli`
- `--model <model>` (optional Claude model alias/ID)
- `--limit <N>` and `--stratified` (evenly samples across all 6 pillars)
- `--concurrency <N>` (default: `3`)
- `--timeout-ms <ms>` (default: `120000`)
- `--out <path>` (default: `benchmarks/results/claude-ab.json`)

---

## 4. Measured Results

### A. 6-Pillar Stratified Sample (`n = 6` tasks, `21` checks) — **Completed**

Captured on **2026-12-17** using `claude-cli` (`2.1.352 (Claude Code)`, default model) in [`results/claude-ab-sample.json`](./results/claude-ab-sample.json):

| Metric | `baseline` (no MCP) | `mcp` (`exile-mcp`) | Delta |
| --- | ---: | ---: | ---: |
| **Exact Task Pass Rate** | `1 / 6` (**16.7%**) | `6 / 6` (**100.0%**) | **+83.3 pp** |
| **Sub-Check Accuracy** | `12 / 21` (**57.1%**) | `21 / 21` (**100.0%**) | **+42.9 pp** |
| **Hallucinations** | **1** | **0** | **-1** |

#### Per-Pillar Breakdown (`n = 6` sample)

| Pillar | Task ID | `baseline` | `mcp` | What `baseline` missed |
| --- | --- | --- | --- | --- |
| `mechanics` | `mech-block-deflection` | **PASS** (`4/4`, 20.1s) | **PASS** (`4/4`, 11.7s) | — |
| `crafting` | `craft-greater-vs-perfect-exalt` | **FAIL** (`3/4`, 31.6s, **1 hallucination**) | **PASS** (`4/4`, 18.4s) | Hallucinated `"Pair it with Omen of Dextral Exaltation"` for Wand `+3 Spell Skills` (flipped to Prefix in `1.0.0`, requires `Sinistral Exaltation`) |
| `pob` | `pob-deadeye-resist-audit` | **FAIL** (`1/4`, 43.4s) | **PASS** (`4/4`, 102.8s) | Read raw XML `<PlayerStat>` (`68%/24%/64%`) instead of campaign-adjusted resistances (`75% [3% overcap] / 34% / 74%`) |
| `regex` | `regex-waystone-ci-es-50` | **FAIL** (`0/3`, 120.0s timeout) | **PASS** (`3/3`, 13.5s) | Timed out after `120s` without producing a valid `<=50`-char zero-FP Waystone regex |
| `economy` | `econ-price-gemini-bow` | **FAIL** (`2/3`, 29.1s) | **PASS** (`3/3`, 27.8s) | Overpriced mid-tier bow at `~4–6 div` (`~1,050–1,600 ex`) vs calibrated `above_average` (`144–436 ex` / `0.54–1.64 div`) |
| `filter` | `filter-renamed-crimson-copper` | **FAIL** (`2/3`, 13.5s) | **PASS** (`3/3`, 11.7s) | Could not identify `Crimson Copper` -> `Sanguar Resin` (`1.0.0c` rename) and missed filter load failure |

### B. Full 22-Task Live Run (`n = 22` tasks, `74` checks) — **Baseline Completed (`12/22`), MCP Arm Quota-Interrupted (`3/3` before limit)**

A full 22-task live run on **2026-12-18** completed the entire `baseline` arm (`--arm baseline` captured in [`results/claude-ab-22-baseline.json`](./results/claude-ab-22-baseline.json)) before the `mcp` arm hit Claude CLI's 5-hour usage limit (`You've hit your 5-hour limit`) after passing its first `3/3` mechanics tasks (`mech-block-deflection`, `mech-ailments-exposure-withered`, `mech-fracture-4-mod-rule`, `4/4` checks each). The quota-errored `mcp` outputs were discarded:

| Metric | `baseline` (`n = 22`, complete) | `mcp` (`exile-mcp`) |
| --- | ---: | --- |
| **Exact Task Pass Rate** | `12 / 22` (**54.5%**) | Pending full run (`3/3` before quota limit) |
| **Sub-Check Accuracy** | `53 / 74` (**71.6%**) | Pending full run (`12/12` before quota limit) |
| **Hallucinations** | **1** (`mechanics`: `0/4` tasks, `4/16` checks) | **0** (in 3 completed tasks) |

Re-run `node benchmarks/run-ab.mjs --arm both --provider claude-cli --concurrency 4 --out benchmarks/results/claude-ab-22.json` once quota resets to populate full-suite live `mcp` comparison results.

---

## 5. Offline Parity, Latency & Feature Benchmarks

- `node benchmarks/bench-parity-latency.mjs` — Reproducibly measures **30/30 exact parity** and median latency (`0.20 ms` Direct TS vs `0.44 ms` In-Process JSON-RPC MCP, Node `v26.15.1`) across Regex, Mechanics, Crafting, PoB2, and Economy, plus the re-verified `v0.2.0-alpha.4+` feature checks (plain Chaos spam, clean crafting-base pricing, and dynamic `/api/trade2/data/stats` resolution), saving [`results/parity-latency.json`](./results/parity-latency.json). The optional local PoB2 LuaJIT support sweep is skipped when no local engine is installed (`luajitCheck: null`).
- `python benchmarks/generate-charts.py` — Historical: this generator has been rewritten for the player-question benchmark (`benchmarks/chart-manifest.json`) and no longer reads `benchmarks/results/*.json` (needs `matplotlib` only). The legacy A/B figures it used to produce are retired; see `benchmarks/README.md`.
