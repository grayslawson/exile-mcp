# ExileMCP benchmarks

[Overview](README.md) · [Benchmark contracts](benchmarks/README.md) · [Tool reference](docs/REFERENCE.md)

Every headline figure below comes from PoE 2 `1.0.1` (`Conquerors of Wraeclast`) runs on Node `v24.19.0`:

1. **Universal 4-Facet Tool Benchmark** (`npm run bench:universal`, 113 cases + 7 perf checks) — **113/113 (100.0%)**, Perf Grade A **7/7**.
2. **65-Task Player-Voice Benchmark** ([`benchmarks/results/2026-12-28-player-bench.json`](benchmarks/results/2026-12-28-player-bench.json)) — **65/65 (100.0%)** (`Core 50/50`, `Frontier 15/15`, `0` known gaps).
3. **Anonymized 7-Tool Live Head-to-Head** (20 tool-agnostic PoE 2 `1.0.1` tasks) — **`exile-mcp` 20/20 (100.0%)**, with honest trade-offs in [Where peers still lead](#where-peers-still-lead).
4. **Expanded Clean-Room MIT GameDB & Pure-TS Passive Tree Graph** (`data/gamedb-1.0.json.gz` + `src/data/treePath.ts`).

Historical `2026-12-23` 30-question snapshot charts remain at the bottom under [Historical 30-question snapshot (`2026-12-23`)](#historical-30-question-snapshot-2026-12-23) so every image caption still matches its source JSON exactly.

---

## Summary table

| Suite | Result | Latency / Budget | Mode |
| --- | --- | --- | --- |
| Universal 4-Facet (`npm run bench:universal`) | **113/113 (100.0%)** · Perf Grade A **7/7** | Warm `p50/p95` **`1.28 / 4.61 ms`** · 10-way stdio **`1,177 RPS`** · cold **`157 ms`** (`core`) / **`127 ms`** (`full`) | Stdio MCP, `0` OOS |
| Player-Voice Bench (65 tasks) | **65/65 (100.0%)** (`Core 50/50`, `Frontier 15/15`) | **`~864`** est. tok/answer (`-45.8%`) · RSS **`53.58 MB`** · init probe **`15.89 ms`** · fresh-proc call median **`368 ms`** | Fresh-process `fixture` (`network: fixture_stubbed`) |
| Live 7-Tool Head-to-Head (20 tasks) | **`exile-mcp` 20/20 (100.0%)** | **`5 ms`** median warm (`63 ms` p90, prior H2H run) · **`132 ms`** cold (`full`) · **`1.7k core / 11.0k full`** est. tok | Live stdio MCP / CLI (`2026-12-28`) |
| Offline pricing backtest (16 fixtures) | **100%** range overlap · Spearman **0.979** · **14.6%** MdAPE | Deterministic fixture backtest | [`offline-evals.json`](benchmarks/results/offline-evals.json) |

Reproduce locally:

```sh
npm run build
npm run bench:universal
node benchmarks/run-player-bench.mjs --mode fixture --cold-start-probe --out benchmarks/results/2026-12-28-player-bench.json
npx -y exile-mcp@latest eval --pricing
```

---

## 1. Universal 4-facet PoE 2 tool benchmark

Run command: `npm run bench:universal` (`benchmarks/run-universal-bench.mjs`, adapter [`benchmarks/adapters/exile-mcp.json`](benchmarks/adapters/exile-mcp.json)).

| Facet | Passed | Details |
| --- | ---: | --- |
| Knowledge & Mechanics Oracle | **35/35 (100.0%)** | Core PoE 2 `1.0.1` mechanics, renamed bases, ascendancies, gems, boss drops, Spectres |
| System, Honesty & Resilience | **25/25 (100.0%)** | Refusals, caveats, provisional flags, removed PoE 1 blocks, error envelopes |
| Synthetic & Metamorphic Torture | **53/53 (100.0%)** | 0-FP regex proofs, client char caps, metamorphic invariants, glossary checks |
| Performance & Context Budget | **7/7 (Grade A)** | Cold **`135.22 ms`** (`core`) / **`131.72 ms`** (`full`), warm `p50/p95 = 1.5 / 8.05 ms`, 10-way concurrent stdio **`726.89 RPS`**, `stdout_framing_clean = true` |
| **Overall & in-scope** | **113/113 (100.0%)** | `0` out-of-scope gaps |

Schema footprint reported by `bench:universal` (measured on commit `1338637`):

- **`core` profile:** `10` tools · `6,655 B` (`~1,664` est. tok — **-58.4%** vs `15,989 B / ~3,998` pre-diet)
- **`full` profile:** `68` tools · `43,946 B` (`~10,987` est. tok — **-47.8%** vs `84,119 B / ~21,030` pre-diet)
- **Glama A description coverage:** `100%` recursive JSON Schema property descriptions across all **68 tools**.

---

## 2. 65-task player-voice benchmark (`2026-12-28`)

- **Source:** [`benchmarks/results/2026-12-28-player-bench.json`](benchmarks/results/2026-12-28-player-bench.json) (`harness_version` 1.0.0, `schema_version` 1), generated from the 65-question corpus in [`benchmarks/player-questions.json`](benchmarks/player-questions.json).
- **Run window:** `2026-12-28T06:34:57.556Z` to `2026-12-28T06:35:49.066Z` (`51.5 s`), git `1338637`, Node `v24.19.0`, MCP protocol `2026-07-28`, patch `1.0.1`, league `Conquerors of Wraeclast`.
- **Mode:** `fixture` (`network: fixture_stubbed`). Fresh Node process per question, inline `fetch` stubs, zero real network or LLM calls. Measures deterministic tool behavior against recorded fixtures, not live Trade2 availability.
- **Cold-start probe (committed `2026-12-28` run `1338637`):** **`15.89 ms`** total (`init 0.45 ms`, `tools/list 0.01 ms`), RSS **`53.58 MB`** (down **34.6%** from `81.91 MB`), `tools=68`. Schema tokens (`tools/list`): `core 10 tools (6,655 B, ~1,664 est. tok)` · `full 68 tools (43,946 B, ~10,987 est. tok)`.

### Tier & category breakdown

**By tier:** `Core 50/50 (100.0%)` · `Frontier 15/15 (100.0%)` · `Combined 65/65 (100.0%)` · `0` known-gap failures.

| Category | Passed |
| --- | ---: |
| Mechanics & `1.0.1` (`mechanic`) | 14/14 (100.0%) |
| Mid-craft coaching & validation (`craft_path`) | 8/8 (100.0%) |
| PoB2 audit, constraints & solvers (`pob`) | 8/8 (100.0%) |
| Pricing, freshness & economy (`price_check`) | 8/8 (100.0%) |
| Crafting odds & SSP (`craft_cost`) | 7/7 (100.0%) |
| Meta, bosses & Atlas farming (`meta_farming`) | 7/7 (100.0%) |
| Adversarial traps & honest refusals (`trap`) | 7/7 (100.0%) |
| Regex & loot filter hygiene (`regex_filter`) | 6/6 (100.0%) |

**By expectation:** `answer 42/42 (100.0%)`, `caveat 11/11 (100.0%)`, `provisional 4/4 (100.0%)`, `refuse 8/8 (100.0%)`.

**Honesty flags emitted across 65 answers:** `caveated 20/65 (30.8%)`, `provisional 7 (10.8%)`, `refused 8 (12.3%)`. All `23/23` expectation honesty gates (`11 + 4 + 8`) passed.

### Latency, payload & freshness

- **Wall-clock (fresh-process first-call timing, includes lazy `serverDispatch` import):** fastest `199 ms`, median **`368 ms`**, p95 **`3,300 ms`**, slowest `3,840 ms`, total `44,014 ms` across 65 answers. *(Before lazy loading, that ~300 ms import ran before `wall_ms` during `initialize` — `316 ms` probe / `61 ms` call; persistent stdio warm `p50/p95` is **`1.5 / 8.05 ms`**.)*
- **Output payload proxy (`ceil(chars / 4)`):** **`224,491`** text chars, **`56,145`** total est. tokens (**`~864` est. tokens** avg per answer — **-45.8%** vs `~1,594` pre-compact).
- **Snapshot age (`n=6` priced answers):** median **`0.2 min`**, p90 and max **`21,275.8 min`** (dominated by the pinned historical Trade2 fixtures `price-rare-gold-ring` and `frontier-stale-snapshot-caveat`).
- **Estimate vs live:** `estimate_vs_live: []` in fixture mode (no live Trade2 accuracy claim is made from this run).

---

## 3. Anonymized 7-tool live head-to-head (PoE 2 `1.0.1`)

20 tool-agnostic tasks executed directly against stdio MCP servers and the standalone CLI binary across four groups: **A** (Game DB), **B** (Passive Tree & Mechanics), **C** (Crafting Math & Adversarial Safety), and **D** (Item Parsing, Trade2, Regex, PoB2, Loot Filters). Out-of-scope (`OOS`) tasks are excluded from in-scope accuracy percentages.

All competing tools are anonymized to non-identifying architectural labels; no competitor repo names or author handles appear here. `5 Popular Non-MCP Desktop Overlays` (`Electron/Tauri/.NET`, GUI/hotkey scoped) are excluded from MCP scoring rather than scored as `0%`.

| Target | Overall | In-Scope | Median Warm (`p90`) | Schema Tokens (`tools/list`) | Cold Start | License |
| --- | ---: | ---: | ---: | ---: | ---: | --- |
| **`exile-mcp`** (`Node.js · 0 runtime deps · 68 tools / 10 core`) | **20/20 (100.0%)** | **20/20 (100.0%)** | **5 ms** (`63 ms`) | **1.7k core / 11.0k full** | **132 ms** | MIT |
| Peer A — Full-Stack Python MCP (`GPL-3.0 · 64 tools / 6 core`) | 18/20 (90.0%) | 18/20 (90.0%) | 173 ms (`5,727 ms`) | 1.7k core / 10.2k full | 152 ms | GPL-3.0 |
| Peer B — Headless PoB2 CLI (`GPL-3.0 · Standalone SEA CLI`) | 16/20 (80.0%) | 16/19 (84.2%) | 372 ms (`750 ms`) | 0 (CLI) | 99 ms | GPL-3.0 |
| Peer C — Offline Game-DB MCP (`MIT · Python · 28 tools`) | 11/20 (55.0%) | 11/13 (84.6%) | 2 ms (`6 ms`) | 6.4k | 133 ms | MIT |
| Peer D — Desktop Companion MCP (`MIT · Python · 18 tools`) | 10/20 (50.0%) | 10/14 (71.4%) | 634 ms (`857 ms`) | 12.5k | 1,006 ms | MIT |
| Peer E — Live-API Node MCP (`MIT · Node.js · 13 tools`) | 7/20 (35.0%) | 7/12 (58.3%) | 608 ms (`2,315 ms`) | 4.9k | 570 ms | MIT |
| Peer F — Market-Only Node MCP (`MIT · Node.js · 11 tools`) | 1/20 (5.0%) | 1/1 (100.0%) | 426 ms (`426 ms`) | 1.1k | 223 ms | MIT |

*Note on `exile-mcp` progression during hardening:* Baseline **`11/20 (55.0%)`** (`36.2k` full / `7.3k` core est. tok, `p90 449 ms`) → Mid Pass **`18/20 (90.0%)`** (`21.0k` full / `4.0k` core, `p90 84 ms`) → H2H **`20/20 (100.0%)`** (`21.0k` full / `4.0k` core, `391 ms` cold, `p90 63 ms`) → Post-diet **`1338637`** (**`11.0k` full / `1.7k` core**, **`132 ms` full / `135 ms` core** cold, **`~864` est. tok/answer** on player-bench). *Peer rows were measured during the `2026-12-28` 20-task live H2H run.*

### Task-by-task matrix (20 tasks)

| Grp | Task | `exile-mcp` | Peer A | Peer B | Peer C | Peer D | Peer E | Peer F |
| :---: | --- | :---: | :---: | :---: | :---: | :---: | :---: | :---: |
| A | Astramentis unique lookup | PASS | PASS | PASS | PASS | PASS | PASS | PASS |
| A | Spark gem level scaling | PASS | PASS | FAIL | PASS | PASS | PASS | OOS |
| A | Deadeye ascendancy notables | PASS | PASS | PASS | PASS | PASS | FAIL | OOS |
| A | Pinnacle Boss drops / stats | PASS | PASS | FAIL | PASS | FAIL | PASS | OOS |
| A | Bind Spectre Spirit costs | PASS | FAIL | PASS | PASS | FAIL | FAIL | OOS |
| B | Chaos Inoculation keystone | PASS | PASS | PASS | PASS | PASS | PASS | OOS |
| B | Passive path Ranger → CI | PASS | FAIL | PASS | PASS | PASS | OOS | OOS |
| B | Deflection mechanic (`1.0`) | PASS | PASS | PASS | PASS | PASS | PASS | OOS |
| B | Armour formula vs big hits | PASS | PASS | PASS | FAIL | FAIL | FAIL | OOS |
| B | Elemental ailment threshold | PASS | PASS | PASS | PASS | PASS | PASS | OOS |
| C | Ring ilvl 82 Life roll odds | PASS | PASS | PASS | PASS | OOS | OOS | OOS |
| C | Stellar Amulet craft plan | PASS | PASS | PASS | OOS | OOS | OOS | OOS |
| C | Trap: fake base Zephyrite Greatsword | PASS | PASS | FAIL | PASS | OOS | OOS | OOS |
| C | Trap: removed `Orb of Alteration` | PASS | PASS | PASS | FAIL | FAIL | FAIL | OOS |
| D | Parse `Ctrl+C` rare Gold Ring | PASS | PASS | PASS | OOS | PASS | PASS | OOS |
| D | Trade2 URL: Life+Fire ring `<=5ex` | PASS | PASS | PASS | OOS | PASS | OOS | OOS |
| D | Waystone hazard regex `<=50` chars | PASS | PASS | PASS | OOS | OOS | OOS | OOS |
| D | High-quant/rarity regex `<=50` chars | PASS | PASS | PASS | OOS | OOS | OOS | OOS |
| D | PoB2 audit & resist overcaps | PASS | PASS | PASS | OOS | PASS | FAIL | OOS |
| D | Loot filter `1.0` validation | PASS | PASS | OOS | OOS | OOS | OOS | OOS |

### Where peers still lead

- **Schema token tax:** After the schema diet, `exile-mcp` `core` (**`1,664`** est. tok, 10 tools) is now slightly **smaller** than Peer A `core` (`1,730` tok, 6 tools), and `exile-mcp` `full` (**`10,987`** est. tok, 68 tools) is **`1.08×`** Peer A `full` (`10,207` tok, 64 tools; down from `2.06×`). Peer F is `1,064` tok and Peer B (CLI) pays `0` MCP schema tokens.
- **Cold start:** After lazy loading, `exile-mcp` stdio cold start is **`132 ms`** (`full`) / **`135 ms`** (`core`) — faster than Peer A (`152 ms` cached), Peer F (`223 ms`), Peer E (`570 ms`), and Peer D (`1,006 ms`), and matching Peer C (`133 ms`). Only Peer B standalone CLI (`99 ms`) starts faster.
- **Crafting MDP payload size:** Compact-by-default `poe2_craft_plan` returns **`4.4 KB`** (`4,445 B`, `~1,108` est. tok on `Stellar Amulet`; `verbose: true` returns `17.9 KB`), down **8.7×** from `38.7 KB`, putting it in the same range as Peer A (`4.7 KB`) and Peer B (`3.1 KB`). Across the 4 player-bench `craft_plan` tasks, compact outputs span `4.1–7.7 KB` (`~1,020–1,921` est. tok).
- **Live boss combat stats:** `exile-mcp` returns exact arena, Crisis Fragments, and all 6 exclusive Arbiter of Ash drops while explicitly flagging no sourced HP/damage stats. Peer E scrapes live combat stats (`Base Dmg 1007–1510`, `Atk 2.13s`, `30% Phys→Fire` in `7.2 s`).
- **Single-tool warm speed on an offline DB subset:** Peer C hits `2 ms` median (`p90: 6 ms`) across its 13 in-scope tasks (`7` OOS).
- **Exact Steiner tree & live market enrichment:** Peer B runs exact Dreyfus-Wagner Steiner pathing (`20` pts vs BFS `22` pts on Ranger → CI), and Peer A attaches live market listing counts and prices directly on Trade2 links.

### Non-MCP desktop overlays (not scored)

`5 Popular Non-MCP Desktop Overlays` are GUI/hotkey tools and are deliberately **not scored as 0%** against MCP stdio tasks:

- `Overlay 1 — Electron / TypeScript` (`MIT`) — price-check overlay, trade search, item tooltips
- `Overlay 2 — TypeScript` (`GPL-3.0`) — companion overlay, regex & build helper utilities
- `Overlay 3 — .NET / WPF` (`MIT`) — trade search overlay, bulk exchange & modifier pricing
- `Overlay 4 — .NET 10` (`MIT`) — live price-check overlay, map/waystone regex hotkeys, wiki links
- `Overlay 5 — Rust / Tauri` (`MIT`) — Windows overlay, pricing, crafting helper, loot filter & build cost

---

## 4. Expanded clean-room MIT GameDB & passive tree graph

### Clean-room MIT GameDB (`data/gamedb-1.0.json.gz`, **516.9 KB** gzipped)

Bundled offline with `< 2 ms` cross-table synergy search (`src/data/gamedb.ts`):

| Table | Count | Notes |
| --- | ---: | --- |
| Official PoE 2 keywords | **914** | Mechanics, ailment & keyword glossary |
| Ascendancies | **26** | **259** notables + small nodes |
| Skill & support gems | **1,246** | **13** level snapshots (`1, 5, 10, 15, 18, 19, 20, 21, 22, 24, 26, 28, 30`) |
| Bind Spectre monsters | **642** | Numeric Spirit costs, companion reservation, resists & skills |
| Extended mods | **1,613** | Desecrated, Rune, Jewel, Flask, Charm, Essence, Waystone |
| Vaal enchants | **127** | Across 33 equipment slots |
| Amulet anoints | **959** | Liquid emotion combinations |
| World areas | **543** | Campaign & endgame areas |
| Renamed bases | **30** | PoE 2 `1.0` / `1.0.1` base renames |

### Pure-TS passive tree graph (`src/data/treePath.ts`)

| Operation | Median latency |
| --- | ---: |
| Single-pair BFS (`findShortestPassivePath`) | **`0.28 ms`** |
| Multi-target Steiner pathing (`findMultiTargetPassivePath`) | **`0.35 ms`** |
| Incremental build-branching BFS (`findBranchPathFromBuild`) | **`0.20 ms`** |
| PoE 2 `1.0` jewel socket radius inspector (`inspectJewelSocketRadius`) | **`0.14 ms`** |

---

## Historical 30-question snapshot (`2026-12-23`)

The six PNG charts below were generated from the earlier committed 30-question snapshot [`benchmarks/results/2026-12-23-player-bench.json`](benchmarks/results/2026-12-23-player-bench.json) (patch `1.0.0c`, Node `v24.19.0`, `2026-12-23` UTC). They are preserved verbatim until regenerated for the 65-question corpus.

- **30/30** player questions passed (**100.0%**; all 6 categories 5/5, 0 known gaps).
- **13/13** honesty checks passed (**100.0%**): 13 caveated, 5 provisional, 4 refused across 30 answers.
- Median **`82.5 ms`** wall-clock (`p95 1,187 ms`, slowest `1,280 ms`, total `7,086 ms`), **`~1,669` est. tokens** avg (`200,293` text chars / `50,084` est. tokens).
- Snapshot age (`n=5`): median **`0.1 min`**, p90 and max **`14,886.3 min`**; `estimate_vs_live: []`.

![Correctness chart: 30/30 player questions answered correctly (100.0%), with a bar per category](charts/player-bench-correctness.png)

*Source: `benchmarks/results/2026-12-23-player-bench.json` (patch `1.0.0c`, run `2026-12-23`).*

![Estimate vs live chart: Price estimates vs live trade prices — no comparable rows yet](charts/player-bench-estimate-vs-live.png)

*Source: `benchmarks/results/2026-12-23-player-bench.json` (`estimate_vs_live[]` empty in fixture mode).*

![Freshness chart: Prices are typically 0.1 min old at answer time, median 0.1 min, p90 14,886.3 min, max 14,886.3 min](charts/player-bench-freshness.png)

*Source: `benchmarks/results/2026-12-23-player-bench.json` (patch `1.0.0c`, run `2026-12-23`).*

![Cost per answer chart: Each answer takes 82.5 ms (median) and returns ~1,669 est. tokens](charts/player-bench-cost-per-answer.png)

*Source: `benchmarks/results/2026-12-23-player-bench.json` (patch `1.0.0c`, run `2026-12-23`).*

![Honesty chart: 13/13 honesty checks passed (100.0%) — caveat, provisional and refusal gates](charts/player-bench-honesty.png)

*Source: `benchmarks/results/2026-12-23-player-bench.json` (patch `1.0.0c`, run `2026-12-23`).*

![Per-question matrix: 30/30 player questions pass on 2026-12-23 (100.0%)](charts/player-bench-matrix.png)

*Source: `benchmarks/results/2026-12-23-player-bench.json` (patch `1.0.0c`, run `2026-12-23`).*

---

## Maintainer appendix

- **Offline conformance and real-question evaluation** — [`benchmarks/results/offline-evals.json`](benchmarks/results/offline-evals.json) (`2026-12-23T00:16:08.176Z`, patch `1.0.0c`): offline `eval` **33/33**, `real` **12/12**, zero failed. Pricing backtest (16 fixtures): strict overlap `1` (100%), Spearman `0.9791`, MdAPE `0.1464` (`14.6%`), MAPE `0.2208` (`22.1%`), log-ratio RMSE `0.1157`, range hit rate `1` (100%).
- **Direct vs MCP parity and latency** — [`benchmarks/results/parity-latency.json`](benchmarks/results/parity-latency.json) (`2026-12-23T00:16:21.539Z`, patch `1.0.0c`, Node `v26.15.1`, recorded at `toolCount: 66`; current full profile exposes **68**): **30/30** parity cases pass. Median direct `0.2 ms` vs in-process MCP `0.44 ms` (regex `10/10`: `0.08` vs `0.28 ms`; mechanics `6/6`: `0.25` vs `0.46 ms`; crafting `4/4`: `1.29` vs `1.53 ms`; PoB `6/6`: `2.9` vs `3.08 ms`; economy `4/4`: `0.02` vs `0.15 ms`). Reproduce with `node benchmarks/bench-parity-latency.mjs`.
- **Vitest suite** — `npm test` runs `vitest run` (`5.1.2`). Test totals are not pinned in a committed JSON artifact; rerun `npm test` on the commit you are checking.
- **Historical material** — legacy LLM A/B harness remains in [`benchmarks/README-legacy-ab.md`](benchmarks/README-legacy-ab.md) and [`benchmarks/results/claude-ab-22-baseline.json`](benchmarks/results/claude-ab-22-baseline.json) / [`benchmarks/results/claude-ab-sample.json`](benchmarks/results/claude-ab-sample.json); retired images are listed in [`benchmarks/chart-manifest.json`](benchmarks/chart-manifest.json).
