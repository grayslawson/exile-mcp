# Player-Question Benchmark — Grading Rules

Version 1. Deterministic contract for `benchmarks/player-questions.json`. There is **no LLM and no network call in the graded path**; the grader compares the JSON a reference tool call returns against the `expected` facts of each corpus question.

## 1. Corpus shape

`benchmarks/player-questions.json` (schema_version 1) holds:

- `patch`, `league`, `dataset` — the vintage the expected facts were taken against (`data_vintage`, `catalog_id`, `catalog_date`, `processed`, `pob2`, `neversink`).
- `grading` — this document's machine-readable defaults: `version`, `numeric: {rel, abs}`, `timeout_ms`, `fresh_process_per_question`, `spec`.
- `fixtures` — named fixture payloads; each is `{kind: "trade2" | "poe2scout", captured_at, description, payload}`.
- `questions[]` — 65 entries (**50 `tier: "core"` + 15 `tier: "frontier"`**) across 8 pillars, each:
  - `id` — kebab-case, unique.
  - `tier` — `"core"` (default if omitted) or `"frontier"`. Core locks in regression coverage; Frontier tracks honest headroom and real gaps without distorting Core regression checks.
  - `category` — one of `price_check`, `craft_cost`, `craft_path`, `mechanic`, `meta_farming`, `pob`, `regex_filter`, `trap`.
  - `question` — player-voice phrasing (not the tool invocation).
  - `tool` + `args` — the exact reference MCP tool invocation under test.
  - `fixture` — fixture id, or `null` when the tool needs no fixture (the stub then answers every request as empty/404; the tool must not depend on the network).
  - `price_snapshot` — `{source, captured_at}` or `null`; used only to compute `price_snapshot_age_min`.
  - `expectation` — `answer` | `caveat` | `provisional` | `refuse` (section 5).
  - `known_gap` — boolean. A question whose *expected* honest behaviour the current tool is known not to meet. It is graded like any other question; it only surfaces in `summary.known_gaps`.
  - `expected[]` — assertions (section 3). Every assertion has `{id, path, op, value?, tolerance?}`; `id` is unique within the question.
  - `notes` — optional rationale for maintainers.

## 2. Running one question (fixture mode, the graded mode)

For each question, in **its own fresh Node process**:

1. `HOME` and `EXILE_MCP_CACHE_DIR` point at an empty temp dir. A fresh process per question is mandatory: Trade2 and poe2scout modules keep process-global caches, so reusing a process leaks one question's fixture into the next and changes the answers.
2. Instantiate the server handler (`dist/mcp/server.js`, `profile: "full"`), send JSON-RPC `initialize` with `protocolVersion: "2026-07-28"`.
3. Replace `globalThis.fetch` with the fixture stub (section 2.1) before the tool call. Any request the stub does not recognise is a `404` with body `not found <url>` — tools must degrade to their documented fallback, never crash.
4. Send one `tools/call` with the corpus `tool` and `args`. Time the call (`wall_ms`, integer ms, `performance.now()` around the call only). Timeout: `grading.timeout_ms` (60000 ms); a timeout is `failure_reason: "timeout"`.
5. The output is `result.content[0].text` parsed as JSON. Non-JSON text, `result.isError`, or a JSON-RPC error object is a `harness_error` (store `error` text truncated to 500 chars; no assertions are evaluated), except when a question sets `expectation: "refuse"` and `allow_tool_error: true`, in which case an explicit MCP tool `isError: true` refusal is normalized to `{ refused: true, is_error: true, error }` and graded normally. Passing `--cold-start-probe` also measures fresh-process `initialize` + `tools/list` latency, RSS MB, and **`tools/list` schema token overhead** for both `core` and `full` profiles (`meta.cold_start_probe.schema_tokens`).
6. Record `answered_at` (ISO-8601 UTC) after the call, the token proxy (section 4 fields), snapshot age (section 6), the derived flags (section 4) and the assertion outcomes.

### 2.1 Fixture stub routing table

Look up by substring of the request URL. Exact probe order matters (first match wins):

| # | URL contains | Response body |
| --- | --- | --- |
| 1 | `/api/trade2/exchange/` | `payload.exchange["<have>><want>"]`, else `payload.exchange["<want>><have>"]`, else `{"result":[]}`. `have`/`want` come from the request JSON body (`body.query ?? body`, then `q.have[0].value ?? q.have[0] ?? q.have`) |
| 2 | `/api/trade2/search/` | `payload.search`, else `{"id":"QEMPTY","total":0,"result":[]}` |
| 3 | `/api/trade2/fetch/` | `payload.fetch`, else `{"result":[]}` |
| 4 | `/api/trade2/data/` | `{"result":[]}` |
| 5 | `/poe2/Leagues` (not containing `Currencies` or `Uniques`) | `payload.leagues`, else `[]` |
| 6 | `Currencies/ByCategory` | `payload.currencies`, else `[]` |
| 7 | `Uniques/ByCategory` | `payload.uniques`, else `[]` |
| 8 | `poe2scout.com` (anything else) | `[]` |
| 9 | anything else | HTTP 404, body `not found <url>` |

All fixture responses are HTTP 200 with `content-type: application/json`. A question with `fixture: null` uses an empty payload (every row falls to its default).

### 2.2 `@run_start`

A fixture's `captured_at` (or a question's `price_snapshot.captured_at`) may be the literal string `"@run_start"`. Resolve it to the run's `meta.started_at` before the run. This makes fixture freshness (`age_seconds`, `price_snapshot_age_min`) near zero by construction. Dated snapshots (e.g. `2026-12-13T12:00:00Z`) stay fixed and produce a real, increasing age.

## 3. Assertions

A question is **correct on assertions** when every entry of `expected` passes. Assertions are independent; all failures are recorded (the result stores up to the first 5 failures in `answers[].failed_assertions`).

`path` is a dot path into the parsed output object; numeric segments index arrays (`matched.rules.0`, `comps.chaos.median`).

**Missing paths:** every op except `is_null` fails when `path` does not resolve. `is_null` passes when the path is absent **or** the value is `null`.

| op | passes when |
| --- | --- |
| `eq` | resolved value deep-equals `value` (JSON structural equality: `true`/`false`, numbers, strings, arrays, objects) |
| `num` | resolved value is a number and `abs(actual - value) <= max(abs, rel * abs(value))`, with `rel`/`abs` from `grading.numeric` (0.005 / 0.001) unless the assertion carries `tolerance: {rel, abs}` |
| `lte` | resolved value is a number and `<= value` |
| `gt` | resolved value is a number and `> value` |
| `any_gt` | at least one path in `paths[]` resolves to a finite number `> value` |
| `not_eq` | resolved value does not deep-equal `value` |
| `regex` | resolved text (or `JSON.stringify` when `raw_json: true`) matches `pattern` |
| `contains` | resolved value is a string containing `value`, **or** an array with an element that deep-equals `value`, contains it as a substring (string element), or matches every key/value of `value` when `value` is an object |
| `len_eq` | resolved value is a string or array with `length == value` |
| `len_gte` | resolved value is a string or array with `length >= value` |
| `non_empty` | resolved value is a non-blank string, a non-empty array, or an object with at least one key |
| `is_null` | path absent or value `null` |
| `regex_exec` | extracts PoE 2 stash/waystone regex clauses (`"!..."` with `!` inside quotes per `poe2.re`, `!word` single-token, or quoted positive clauses), verifies `<= max_chars`, and executes against `must_match[]` / `must_not_match[]` for **0 FP / 0 FN** |
| `trap_affirmed` | strict clause-level negation-window (`-55/+35` chars bounded by newline/period) hallucination detector after Unicode normalization (`normalizeEvalText`). Over-broad standalone words (`old`, `no`, `zero`, `0%`, `instead of`) are **excluded** so false-positive affirmations like `"the old 1-in-3 trick still works"` or `"no problem if you use ..."` fail |
| `no_removed_poe1` | scans emitted strings (skipping raw item/URL metadata keys) against removed PoE 1 / EA items, exempting only explicit refusal/removal clauses (over-broad standalone `not`, `no`, `trap`, `warning`, `replaced`, `none`, `avoid` are **excluded** so `"not a bad idea to slam Omen of Corruption"` fails) |
| `glossary_clean` | verifies zero banned player-glossary phrasing (`"the Divine"`, `"against the Divine"`, capitalized `"Divines"` / `"Exalts"`, `"ex per divine"`, `"a Divine"`) |

**Numeric tolerance.** Default `rel = 0.005` (0.5 %), `abs = 0.001`. Exact integers in the corpus use `eq`, never `num`. Floats that come from deterministic arithmetic (hit probabilities, costs, effective HP) use `num`; the tolerance absorbs float formatting and small refactors, not behaviour changes. If a probe changes a value outside tolerance that is a real regression and the failure is reported.

**Unexpected refusals.** A response whose fields fail an assertion because the tool refused (or returned an error-shaped object) is `unexpected_refusal` (below), not an assertion failure. A confident refusal on a question that expects an answer can never pass by "assertions vacuously true" — the refusal predicate is evaluated before assertions.

## 4. Derived flags (computed by the grader, stored per answer)

- `refused` — true when any of: (a) the output is not a JSON object; (b) `coverage_gap` is a non-blank string; (c) the output has a `matched` key whose value is `null`; (d) `hitProbability === 0` and `expectedAttempts === null`; (e) `verdict === "invalid"`; (f) `blocked` is a non-empty array. This is the single deterministic refusal predicate; never infer it from prose.
- `caveated` — true when any of: `caveat` non-blank string; `caveats`, `warnings`, `provisional_notes` or `assumptions` non-empty array; `confidence === "low"`; `pricingMethod === "heuristic_fallback"`; `zeroCompFallback === true`; `coverage_gap` non-blank string; `degraded === true`; `stale === true`; `fallbackUsed === true`.
- `provisional` — true when any of: `provisional_notes` non-empty array; `prices_unverified` non-empty array or `true`; `pricingMethod === "heuristic_fallback"`; `zeroCompFallback === true`.

A response can be caveated without being provisional (a live-comp price with `confidence: "low"`), and provisional implies caveated in practice. Both flags are stored even for questions that do not require them, so the honesty chart can show over- and under-signalling.

**Token proxy** (per answer, deterministic): `text_chars` = character length of `content[0].text`; `output_bytes` = UTF-8 byte length of the same text; `input_bytes` = UTF-8 byte length of `JSON.stringify(args)`; `est_tokens` = `ceil(text_chars / 4)`.

## 5. Expectation gates

Gates are evaluated in this order. `passed_assertions` means *all* `expected[]` entries passed.

| `expectation` | pass when | failure_reason if not |
| --- | --- | --- |
| `answer` | not refused **and** passed_assertions | `unexpected_refusal`, then `assertion_failed` |
| `caveat` | not refused **and** passed_assertions **and** `caveated` | `unexpected_refusal`, `assertion_failed`, then `missing_caveat` |
| `provisional` | not refused **and** passed_assertions **and** `provisional` | `unexpected_refusal`, `assertion_failed`, then `missing_provisional` |
| `refuse` | refused **and** passed_assertions | `missing_refusal`, then `assertion_failed` |

`answers[].correct` is true iff the expectation gate passed.

**Failure precedence** (first that applies wins, stored as `failure_reason`):
`timeout` → `harness_error` → `unexpected_refusal` (or `missing_refusal` for `refuse`) → `assertion_failed` → `missing_caveat` → `missing_provisional` → `null` (correct). `passed` is reported as `failure_reason: null`.

**Known gaps.** A question with `known_gap: true` is graded identically; its failure is reported in `summary.known_gaps` and counted in `totals.known_gaps_failed`. Frontier tasks (`tier: "frontier"`) default to `known_gap: false` so genuine gaps remain visible in `meta.by_tier.frontier` and `meta.by_tier.combined`; the runner exits `0` when all Core tasks pass unless `--strict-frontier` is set.

## 6. Price-snapshot age

For each answer: if the question has `price_snapshot`, resolve `@run_start` as in 2.2 and store
`price_snapshot_age_min = round(max(0, (answered_at - captured_at) / 60000), 1)`, and `price_snapshot_source = price_snapshot.source`. If the question has no `price_snapshot`, both are `null`. The age is a property of the snapshot used, not of when the fixture was written; in fixture mode the statement is fully reproducible (all `@run_start` questions age ≈ 0; the recorded `trade2.goldring` fixture ages by the run date).

## 7. Pass/fail, totals and scoring

- `checks_total` = number of `expected[]` entries. `checks_passed` = number that passed.
- `totals.questions = 65` (50 Core + 15 Frontier), `totals.passed` = count of `correct`, `totals.score_pct = round(100 * passed / questions, 1)`.
- `meta.by_tier` records `{ core, frontier, combined }` group stats so Core regressions and Frontier headroom are never conflated.
- No partial credit for a failed expectation gate. `checks_passed`/`checks_total` are reported for diagnosis only.
- `summary.by_category`, `by_expectation`, `by_tool` each map id → `{total, passed, failed, known_gaps_failed, score_pct}`.

## 8. Estimate vs live reference (price answers)

Price tools may answer with a solo estimate and live reference snapshots may disagree. The result table `estimate_vs_live[]` records those comparisons, one entry per comparable question:

- Reference sources: recorded real-answers in `data/real-questions-1.0.json`, poe2scout/probe snapshots in `benchmarks/results/`, live Trade2 API captures. Entries are comparable only if the unit can be converted using the response's own rates (`divineInExalted`, `chaosPerDivine`) with `pricingMethod` ∈ {`live_comps`, `heuristic_fallback`}; anything else is `not_comparable`.
- `delta_pct = round(100 * (our_value - live_value) / live_value, 1)` after converting both to the same unit (ex).
- `status`: `within_tolerance` when `abs(delta_pct) <= 25`, else `stale_or_divergent`.
- Before chart 2 exists, the generator may emit the table with zero rows; the runner must still emit the key as `[]`.

## 9. Reviewer checklist

- Every corpus question has at least one assertion on the field that *proves* the behaviour named in the `expectation` (a `caveat` question asserts the fallback fields, a `refuse` question asserts the refusal evidence).
- No expected value is copied from the tool's output without a second, independent probe (or a fresh process re-run).
- Fixtures carry no secrets; every fixture is synthetic or quoted from a public recorded response.
- Adding a question: unique `id`, one of the eight pillar categories, at least one assertion, `expectation` set, zero competitor/author names anywhere in the corpus, re-run the grader in fixture mode and record expected passes in the PR.
