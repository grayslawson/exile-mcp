# Benchmarks

This directory holds the benchmark contracts and the legacy A/B harness.

## Player-question benchmark (new contract, v1)

| File | What it is |
| --- | --- |
| `player-questions.json` | Corpus of 30 real player-voice questions (5 each: price check, craft cost, craft path, mechanic, meta & farming, trap). Every question pins the exact reference tool call (`tool` + `args`), its fixture, an `expectation` (`answer` / `caveat` / `provisional` / `refuse`), and deterministic `expected[]` facts. Fixtures are inline under `fixtures`. |
| `GRADING.md` | The rules: how a question is run in fixture mode, the stub routing table, assertion ops and numeric tolerance, the refusal predicate, derived `caveated` / `provisional` flags, expectation gates, failure precedence, snapshot age and the estimate-vs-live comparison. No LLM, no network. |
| `player-bench-result.schema.json` | JSON Schema (draft 2020-12) for `results/<YYYY-MM-DD>-player-bench.json`: a `meta` block (git sha, package version, dataset vintage, node, repro command, fixture/snapshot mode) plus per-question results and the summary/estimate-vs-live/known-gap tables. |
| `chart-manifest.json` | The five player-facing chart families under `charts/player-bench-*.png`, their inputs, plus the explicit retire list (`charts/bench-ab-and-crafting.png`, `assets/bench-*.svg`, anything from the quota-truncated 2026-12-17/18 A/B runs). |

Current status: contracts only. The fixture-mode runner, the chart generator and the first result JSON are separate cards; each must follow `GRADING.md` and the schema rather than invent new keys.

## Legacy A/B benchmark

The earlier LLM-alone vs LLM+exile-mcp harness (`run-ab.mjs`, `score.mjs`, `tasks.json`, `generate-charts.py`, `results/claude-ab-*`) is still in this directory. Its README moved to [`README-legacy-ab.md`](README-legacy-ab.md). Charts derived from the quota-truncated 2026-12-17/18 runs are retired per `chart-manifest.json`.
