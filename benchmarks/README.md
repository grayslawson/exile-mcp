# Benchmarks

This directory holds the benchmark contracts and the legacy A/B harness.

## Player-question benchmark (new contract, v1)

| File | What it is |
| --- | --- |
| `player-questions.json` | Corpus of 30 real player-voice questions (5 each: price check, craft cost, craft path, mechanic, meta & farming, trap). Every question pins the exact reference tool call (`tool` + `args`), its fixture, an `expectation` (`answer` / `caveat` / `provisional` / `refuse`), and deterministic `expected[]` facts. Fixtures are inline under `fixtures`. |
| `GRADING.md` | The rules: how a question is run in fixture mode, the stub routing table, assertion ops and numeric tolerance, the refusal predicate, derived `caveated` / `provisional` flags, expectation gates, failure precedence, snapshot age and the estimate-vs-live comparison. No LLM, no network. |
| `player-bench-result.schema.json` | JSON Schema (draft 2020-12) for `results/<YYYY-MM-DD>-player-bench.json`: a `meta` block (git sha, package version, dataset vintage, node, repro command, fixture/snapshot mode) plus per-question results and the summary/estimate-vs-live/known-gap tables. |
| `chart-manifest.json` | The six player-facing chart families under `charts/player-bench-*.png` (five core families plus the estimate-vs-live scatter), their inputs, plus the explicit retire list (`charts/bench-ab-and-crafting.png`, `charts/bench-offline-evals.png`, `charts/bench-parity-latency.png`, `assets/bench-*.svg`, anything from the quota-truncated 2026-12-17/18 A/B runs). |
| `run-player-bench.mjs` | Deterministic GRADING.md v1 fixture-mode runner (`results/<YYYY-MM-DD>-player-bench.json`). |
| `generate-charts.py` | Renders the `charts/player-bench-*.png` families from a player-bench result JSON (`uv run --with matplotlib python benchmarks/generate-charts.py <result.json>`), deletes retired legacy charts, and computes every title/caption from the JSON at render time. |
| `fixtures/sample-player-bench-result.json` | Synthetic, schema-shaped smoke fixture for the chart generator; not a measurement. |

Current status: the first committed player-bench result (`benchmarks/results/2026-12-23-player-bench.json`) and the six charts regenerated from it in `charts/player-bench-*.png` are checked in; older charts in `charts/` are retired by `chart-manifest.json`.

## Legacy A/B benchmark

The earlier LLM-alone vs LLM+exile-mcp harness (`run-ab.mjs`, `score.mjs`, `tasks.json`, `generate-charts.py`, `results/claude-ab-*`) is still in this directory. Its README moved to [`README-legacy-ab.md`](README-legacy-ab.md). Charts derived from the quota-truncated 2026-12-17/18 runs are retired per `chart-manifest.json`.
