# Benchmarks

This directory holds the **Universal 4-Facet Tool Benchmark** (`run-universal-bench.mjs`),
the **65-question player-voice benchmark** contract and fixture runner (`run-player-bench.mjs`),
the chart generator, and the legacy LLM A/B harness.

## Universal 4-facet tool benchmark (`npm run bench:universal`)

Adapter-driven stdio MCP benchmark (`benchmarks/run-universal-bench.mjs`, default adapter
[`adapters/exile-mcp.json`](adapters/exile-mcp.json)) covering 113 deterministic tasks + 7 perf checks:

| Suite file | Cases | What it tests |
| --- | ---: | --- |
| [`suite/knowledge.json`](suite/knowledge.json) | 35 | PoE 2 `1.0.1` mechanics, renamed bases, ascendancies, gems, boss drops, Spectres |
| [`suite/system.json`](suite/system.json) | 25 | Refusals, caveats, provisional flags, removed PoE 1 blocks, error envelopes |
| [`suite/synthetic.mjs`](suite/synthetic.mjs) | 53 | 0-FP regex proofs, client char caps, metamorphic invariants, glossary checks |
| [`suite/perf.mjs`](suite/perf.mjs) | 7 | Warm `p50/p95`, concurrent stdio RPS, framing cleanliness, Glama A schema descriptions |

Latest verified run on `exile-mcp` (`2026-12-28`, Node `v24.19.0`, patch `1.0.1`):
**113/113 (100.0%)** overall & in-scope, **Perf Grade A (7/7)**, warm `p50/p95 = 1.04 / 7.89 ms`,
10-way concurrent stdio **`1,040 RPS`**, `stdout_framing_clean = true`, `100%` Glama A recursive
property descriptions (`core`: 10 tools, `15,999 B / ~4,000 est. tok`; `full`: 68 tools,
`84,129 B / ~21,033 est. tok`).

Run it directly:

```sh
npm run build
npm run bench:universal
```

## Player-question benchmark (contract v1)

The player-facing results answer five questions in order: correctness, craft-cost estimate versus
live price, data freshness, cost per answer, and honesty (caveats, provisional flags and refusals).
The committed report is [`../BENCHMARKS.md`](../BENCHMARKS.md); the current 65-task source result is
[`results/2026-12-28-player-bench.json`](results/2026-12-28-player-bench.json) (previous 30-task
snapshot preserved at [`results/2026-12-23-player-bench.json`](results/2026-12-23-player-bench.json)).

| File | What it is |
| --- | --- |
| [`player-questions.json`](player-questions.json) | Corpus of **65 player-voice questions (50 Core + 15 Frontier)** across eight pillars (`price_check`, `craft_cost`, `craft_path`, `mechanic`, `meta_farming`, `pob`, `regex_filter`, `trap`). Each question pins a `tier` (`"core"` / `"frontier"`), a reference tool call (`tool` + `args`), a fixture, an `expectation` (`answer` / `caveat` / `provisional` / `refuse`), deterministic `expected[]` facts, optional `price_snapshot`, `known_gap` and `notes`. Fixtures (`trade2` / `poe2scout` payloads) are inline under `fixtures`. |
| [`GRADING.md`](GRADING.md) | Grading version 1 rules: fresh-process fixture mode, fixture stub routing, assertion ops (including strict anti-gaming `trap_affirmed` and `no_removed_poe1`), numeric tolerance, the refusal predicate, derived `caveated` / `provisional` flags, expectation gates, failure precedence, snapshot age, tier reporting (`meta.by_tier`), schema token overhead (`meta.cold_start_probe.schema_tokens`), the estimate-vs-live table and the reviewer checklist. **This file is canonical; this README only summarizes it.** |
| [`run-player-bench.mjs`](run-player-bench.mjs) | Deterministic runner. Starts a fresh Node process per question, stubs the network from fixtures, calls `dist/mcp/server.js` over JSON-RPC `tools/call` (profile `full`), grades the returned JSON, reports separate Core (50) / Frontier (15) / Combined (65) scores, and writes one result JSON. With `--cold-start-probe`, also records `tools/list` schema token overhead for both `core` and `full` profiles. No LLM, network or chart code in the graded path. |
| [`player-bench-result.schema.json`](player-bench-result.schema.json) | JSON Schema (draft 2020-12) for `results/<YYYY-MM-DD>-player-bench.json` — see [Result JSON schema](#result-json-schema). |
| [`generate-charts.py`](generate-charts.py) | Renders the six `charts/player-bench-*.png` charts from a result JSON. Titles, subtitles, counts and captions are derived from the JSON at render time; it also deletes files named in the manifest's `retired` rules. |
| [`chart-manifest.json`](chart-manifest.json) | The six chart families (correctness, estimate vs live, freshness, cost per answer, honesty, per-question matrix), their exact filenames and contracts, palette, and the retired-chart list. |
| [`fixtures/sample-player-bench-result.json`](fixtures/sample-player-bench-result.json) | Synthetic, schema-shaped smoke fixture for the chart generator. **Not a measurement**; never cite it as a result. |
| `results/<YYYY-MM-DD>-player-bench.json` | Committed measurement results. Every figure in player-facing prose must come from one of these and repeat its exact rounding. |

Run the current corpus:

```sh
npm run build
node benchmarks/run-player-bench.mjs --mode fixture --cold-start-probe --out benchmarks/results/2026-12-28-player-bench.json
```

The committed 65-task run ([`results/2026-12-28-player-bench.json`](results/2026-12-28-player-bench.json))
passed **65/65 (100.0%)** (`Core 50/50`, `Frontier 15/15`, `0` known-gap failures; `answer 42/42`,
`caveat 11/11`, `provisional 4/4`, `refuse 8/8`; median `61 ms`, cold-start probe `316.05 ms`,
RSS `81.91 MB`) on Node `v24.19.0`, patch `1.0.1`, league `Conquerors of Wraeclast`, in `43 s`.
The earlier 30-task snapshot ([`results/2026-12-23-player-bench.json`](results/2026-12-23-player-bench.json))
remains committed alongside its rendered PNG charts.

## How to add a corpus question

1. **Check the contracts first.** Read [`GRADING.md`](GRADING.md) §1 and §9 and the result schema.
   A question is added to `questions[]` in [`player-questions.json`](player-questions.json):
   - `id`: new unique kebab-case id. Keep existing ids stable so the matrix can compare runs.
   - `category`: one of the eight ids above (`mechanic`, `craft_cost`, `craft_path`, `price_check`, `meta_farming`, `pob`, `regex_filter`, `trap`).
   - `question`: the wording a player would actually type (not the tool call).
   - `tool` + `args`: the exact reference MCP tool call under test.
   - `fixture`: a fixture id, or `null` when the tool needs no network data (the stub then answers
     every request as empty/404, and the tool must degrade cleanly).
   - `price_snapshot`: `{source, captured_at}` or `null`. Use `"@run_start"` only for fixtures meant
     to be fresh; a dated snapshot is what produces a real snapshot age.
   - `expectation`: `answer`, `caveat`, `provisional` or `refuse`.
   - `expected[]`: at least one assertion on the field that *proves* the named behaviour, using the
     operations listed in `GRADING.md` §3 (`eq`, `num`, `lte`, `contains`, `len_eq`, `len_gte`,
     `non_empty`, `is_null`). Exact integers use `eq`; deterministic floats use `num` with the
     default `rel` 0.005 / `abs` 0.001 tolerance unless an assertion overrides it. A `caveat` or
     `provisional` question must assert the fallback/provisional fields; a `refuse` question must
     assert the refusal evidence. Every path and expected value must be independently probed, not
     copied from the same output that is being graded.
   - `known_gap`: set `true` only when the tool currently fails the *expected honest* behaviour and
     the gap is accepted for this release. Known gaps are graded identically and still count in the
     headline denominator; they are surfaced in `summary.known_gaps`. Do not set `known_gap` to paper
     over an unexpected failure.
   - `notes`: optional maintainer rationale.
2. **Add or extend a fixture** under `fixtures` only when the question needs a network response.
   Fixtures must be synthetic or quoted from a public recorded response and must not contain
   secrets. The stub routing rules are in `GRADING.md` §2.1; `@run_start` resolves to
   `meta.started_at` (§2.2).
3. **Run and inspect.** Rebuild (`npm run build`), run the fixture-mode command above to a scratch
   output path, and inspect `answers[]` for the new question. Run twice and confirm the graded body
   is identical (timestamps, `answered_at`, `wall_ms` and ages naturally differ). A changed
   assertion vocabulary or grading semantic needs a `GRADING.md` version bump and a schema check;
   a plain new question does not.
4. **Record the expected result.** In the PR say which assertions were added, whether the question
   is expected to pass or is a documented known gap, and paste the per-category counts from the new
   result JSON. Do not regenerate charts until the new result is committed and the change is
   reviewed.

## Grading rules (summary)

The canonical rules are [`GRADING.md`](GRADING.md). In fixture mode, each question runs in its own
fresh Node process with an empty temp `HOME` and cache directory and an inline `fetch` stub; there
is no LLM and no real network. A result is `correct` when its expectation gate passes:
`answer` (not refused and all assertions pass), `caveat` (also `caveated`), `provisional` (also
`provisional`), or `refuse` (refused and all assertions pass). The grader computes `refused`,
`caveated` and `provisional` from the response fields rather than trusting prose. Failure reasons
are assigned in order: `timeout` → `harness_error` → wrong refusal → assertion failure → missing
caveat → missing provisional. Timeouts use `grading.timeout_ms` (60 s). The headline score is out of
all questions with no partial credit; assertion pass counts are diagnostic only. `price_snapshot_age_min`
is the rounded age of the snapshot at `answered_at`, and `@run_start` snapshots are fresh by
construction. The `estimate_vs_live` table has one row per comparable price answer (same unit via
the response's own rates, `pricingMethod` in `{live_comps, heuristic_fallback}`, `status` is
`within_tolerance` when `abs(delta_pct) <= 25`, else `stale_or_divergent`); the fixture runner
currently emits `[]` and the estimate-vs-live chart shows its empty state until a run has
comparable rows.

## Result JSON schema

[`player-bench-result.schema.json`](player-bench-result.schema.json) is the draft 2020-12 contract
for `results/<YYYY-MM-DD>-player-bench.json`. Top-level keys are `schema_version`, `kind`, `meta`,
`answers`, `summary`, `estimate_vs_live` and `known_gaps`:

- `schema_version`, `kind` — result format identity.
- `meta` — harness and runtime provenance: `run_id`, `harness_version`, `corpus_schema_version`,
  `mode`, `network`, `package_version`, `git_sha`, `patch`, `league`, `node_version`, `platform`,
  `started_at`, `finished_at`, `duration_seconds`, `dataset`, `snapshot`, `fixtures`,
  `corpus_sha256`, `repro_command`, `server`, `harness_options`, `benchmarker_model`, `cold_start_probe`
  (including `schema_tokens` for `core` and `full` `tools/list` payloads), `totals` (question, pass,
  fail and flag counts) and `by_tier` (`core`, `frontier`, `combined`).
- `answers[]` — one entry per question: `question_id`, `tier`, `question`, `category`, `tool`,
  `expectation`, `answered_at`, `wall_ms`, token proxy (`text_chars`, `output_bytes`, `input_bytes`,
  `est_tokens`), `price_snapshot_age_min` / `price_snapshot_source`, `flags` (`refused`, `caveated`,
  `provisional`), `checks_passed` / `checks_total` / `failed_assertions`, `error`, `known_gap` and
  `failure_reason`; `correct` is the gate result.
- `summary` — `generated_at`, `by_category`, `by_expectation`, `by_tool`, `latency` and `known_gaps`.
- `estimate_vs_live[]` — comparable estimate/reference rows (empty in fixture mode).
- `known_gaps[]` — the accepted gaps reported by this run.

Do not hand-edit a generated result to make numbers agree; fix the runner or corpus and regenerate
so `git diff` shows the cause. Validate changes to the shape against the schema (for example with a
draft 2020-12 JSON Schema validator) before committing.

## Regenerate the charts

Charts are rendered from one committed result JSON; they are never hand-drawn and stale images are
never published.

```sh
uv run --with matplotlib python benchmarks/generate-charts.py benchmarks/results/2026-12-23-player-bench.json
```

- The six outputs are `charts/player-bench-correctness.png`, `charts/player-bench-estimate-vs-live.png`,
  `charts/player-bench-freshness.png`, `charts/player-bench-cost-per-answer.png`,
  `charts/player-bench-honesty.png` and `charts/player-bench-matrix.png` (exact filenames in
  [`chart-manifest.json`](chart-manifest.json)).
- Titles and subtitles are derived from the result JSON: e.g. correctness prints the pass count and
  percentage, freshness prints median/p90/max age in minutes, cost prints median wall time and
  average est. tokens, honesty prints the gate count, and the matrix reads the last five dated
  `*-player-bench.json` results for its columns. Every caption in `BENCHMARKS.md`, `README.md` and
  `README_ZH.md` must repeat the numbers already rendered in the image.
- The generator deletes files matching the manifest's `retired` rules. A partial, truncated,
  quota-limited or stale result must never be rendered or published. Before opening a PR, run it
  twice and compare the PNG hashes: the output is byte-stable.
- A run with fewer than the full 65-question corpus (50 Core + 15 Frontier), a quota-truncated capture, or a result from a
  different dataset vintage than the metadata says must not be turned into a chart. Record the
  source JSON path and run date in the footer, which the generator does automatically.

## Why the LLM A/B lives outside the headline charts

The headline charts are deterministic fixture measurements: fixed corpus, fixed fixtures, fresh
process per question, no model calls or quota. An LLM A/B compares model arms with different
provider quotas and run conditions (the earlier Claude A/B runs hit a 5-hour usage limit mid-run and
were not comparable across arms), so its numbers would mix model spend and availability with tool
correctness. That work is parked in task `t_fb4ac2de` and its historical materials and recorded
numbers remain in [`README-legacy-ab.md`](README-legacy-ab.md) and the legacy result files; they are
not used in `charts/player-bench-*.png` or in the five player answers. Do not revive an A/B panel as
a headline chart without settling that parked task first.

## Legacy A/B benchmark

The earlier LLM-alone vs LLM+exile-mcp harness (`run-ab.mjs`, `score.mjs`, `tasks.json`,
`results/claude-ab-*`) is still in this directory. Its README moved to
[`README-legacy-ab.md`](README-legacy-ab.md). Charts derived from the quota-truncated 2026-12-17/18
runs are retired per [`chart-manifest.json`](chart-manifest.json).
