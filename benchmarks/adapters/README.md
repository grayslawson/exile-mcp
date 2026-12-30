# Benchmarking External PoE 2 MCP Servers

This folder holds adapter manifests for [`run-universal-bench.mjs`](../run-universal-bench.mjs) and the comparative leaderboard runner [`compare.mjs`](../compare.mjs).

## 1. Create an adapter for your server

Copy [`TEMPLATE.json`](TEMPLATE.json) to `benchmarks/adapters/<your-server>.json` and update:

- **`adapter_id` / `display_name`**: unique identifier and human-readable label for tables.
- **`server`**: stdio launch command, args, working directory, and env vars.
- **`profiles`**: optional tool-surface profiles (e.g., `core` vs `full`, or a single `default` profile) measured for schema token tax and Glama A description coverage.
- **`capabilities`**: map each benchmark capability to `{ "tool": "...", "args": { ... } }` using `{{input.*}}` placeholders. Keys whose placeholders resolve to `undefined` are omitted automatically.
- **`unsupported_capabilities`**: leave any unimplemented capability as `null` in `capabilities` and explain why here. Unsupported tasks are scored **`OOS`** (Out of Scope) rather than **`FAIL`**, keeping specialist tools (for example, a regex-only or trade-only server) honestly separated between **Overall Accuracy** and **In-Scope Accuracy**.

Optional newer capabilities supported in `TEMPLATE.json` include `knowledge_search`, `entity_currency`, `craft_sweetspot`, `mod_pool`, `trade_url`, `trade_query`, `trade_upgrade`, `regex_diagnose`, `pob_whatif`, `filter_validate`, and `farming_ev`.

## 2. Run both servers and compare

### Option A — One-command run & compare (`--adapters`)

```sh
node benchmarks/compare.mjs \
  --adapters benchmarks/adapters/exile-mcp.json,benchmarks/adapters/<your-server>.json \
  --out-json benchmarks/results/compare.json \
  --out-md benchmarks/results/compare.md
```

Pass `--suites`, `--iterations`, `--concurrency`, or `--timeout` to forward those options to `run-universal-bench.mjs`.

### Option B — Compare pre-recorded result JSONs (`--results`)

Great for regression checks across versions (for example, `exile-mcp v1.1.0` vs `main`) or comparing cached CI artifacts:

```sh
node benchmarks/run-universal-bench.mjs --adapter benchmarks/adapters/exile-mcp.json --out /tmp/a.json
node benchmarks/run-universal-bench.mjs --adapter benchmarks/adapters/<your-server>.json --out /tmp/b.json

node benchmarks/compare.mjs \
  --results /tmp/a.json,/tmp/b.json \
  --out-json benchmarks/results/compare.json \
  --out-md benchmarks/results/compare.md
```

When two result files share the same `adapter_id`, `compare.mjs` automatically disambiguates them using each filename stem.

## 3. Customize composite weights or baseline

```sh
node benchmarks/compare.mjs \
  --results /tmp/a.json,/tmp/b.json \
  --baseline 0 \
  --weights '{"accuracy":0.45,"honesty":0.20,"synthetic":0.15,"perf":0.10,"efficiency":0.10}'
```

`compare.mjs` outputs a Markdown leaderboard (to stdout and `--out-md`) covering composite score & letter grade, Wilson 95% confidence intervals, per-facet accuracy, honesty & safety (refusals, glossary cleanliness, zero-FP regex), performance (cold/warm latency, concurrent RPS, RSS, optional multi-tier ramp), token efficiency (schema tax, Glama A coverage, accuracy per 1k schema tokens), category winners, deltas vs baseline, and a task-level diff matrix showing exact disagreeing task IDs.
