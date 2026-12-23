# ExileMCP benchmarks

[Overview](README.md) · [Benchmark fixtures](benchmarks/README.md) · [Tool reference](docs/REFERENCE.md)

These are recorded fixture results. Each section identifies the tested release and its limitations. Run the commands below to measure the version you have installed.

```bash
npx -y exile-mcp@latest doctor          # Verifies Node >=24, 105 bundled mod pools, 68 tools, 13 resources, 6 prompts
npx -y exile-mcp@latest eval            # Runs all 33 deterministic & real-world PoE2 1.0 conformance checks
npx -y exile-mcp@latest eval --pricing  # Runs the 16-item empirical PoE2 1.0 pricing calibration backtest
npx -y exile-mcp@latest eval --real     # Runs the 12 fixtured real-world PoE2 1.0 player question evals
node benchmarks/bench-parity-latency.mjs # Runs the 30-case Direct TS vs MCP parity/latency & v0.2.0-alpha.4+ feature suite
npm test                                # Runs the 119-file Vitest unit, SSP, calibration, and regression suite
```

<p align="center">
  <img src="./charts/bench-offline-evals.png" alt="ExileMCP v0.2.0-alpha.11 Offline Benchmarks and 16-Item Pricing Calibration" width="100%" />
</p>

---

## 0. Head-to-Head: 7 Real-World PoE 2 `1.0.0c` Questions (`v0.2.0-alpha.2`, 63 tools, 9 core — recorded run)

Same model (`DeepSeek V4.1 Flash 1214` via `pi 1.10.0`), same 7 questions, same `deadeye-ice-shot-lvl92.xml` fixture, all servers out-of-the-box. This section is a historical recorded comparison against `v0.2.0-alpha.2` (63 tools); it was not re-run in the 2026-12-22 `v0.2.0-alpha.11` refresh, and the two SVGs below are static recorded figures, not outputs of `benchmarks/generate-charts.py`.

<p align="center">
  <img src="assets/bench-accuracy.svg" alt="Accuracy on 7 real-world PoE 2 questions" width="100%" />
</p>
<p align="center">
  <img src="assets/bench-efficiency.svg" alt="Total wall time and tool calls" width="100%" />
</p>

| Server | Exposed tools | Time | Tool calls | Errors | Score | Traps |
| --- | --- | --- | --- | --- | --- | --- |
| **`exile-mcp`** | 9 (of 63) | `181.0s` | 53 | 0 | **`72/72` (100.0%)** | 0 |
| Tool A | 6 (of 64) | `308.4s` | 150 | 0 | `68/72` (94.4%) | 0 |
| Tool B | 13 | `159.1s` | 75 | 0 | `57/72` (79.2%) | 0 |
| Tool C | 65 (all upfront) | `362.8s` | 105 | 2 (1 timeout on `profit-craft`) | `55/72` (76.4%) | 1 |
| Baseline (No MCP) | 0 | `39.5s` | 0 | 0 | `46/72` (63.9%) | 0 |

> **Wall-time note:** `exile-mcp`'s total includes `profit-craft` (`66.8s`, full 12-archetype guide) and `market` (`30.0s`), which `Tool B` declined without live pricing tools. On the 4 questions both answered (`midcraft`, `crafting`, `build-abyss`, `farming`), `exile-mcp` summed `247.1s / 39 calls` vs `Tool B`'s `259.8s / 69 calls`. `exile-mcp` is #1 on tool calls (`53`, down from `81` after `ad93144`: `poe2_module` `batch` parallel execution, inline param hints, multi-category `poe2_prices_live`, 5-min in-memory `poe2scout` cache).

> **Caveat:** Evaluated using our own 72-point automated rubric; all servers ran out-of-the-box without the optional headless PoB2 LuaJIT bootstrap. The full runner and raw transcripts are local-only; `benchmarks/` contains our public reproducible 22-task A/B suite.

### 20-Question All-Tools Suite
Same model, 4 concurrent, `192.9s` wall time: **`19/20` (95.0%)** exact task pass, **`53/55` (96.4%)** sub-checks, `0` timeouts, `0` errors. Crafting `5/5`, PoB & Build `7/7`, Trade & Economy `6/6`, Filter & Knowledge `2/2`, Regex `0/1` (compiled `"!emp|f l|tes"` with 0 false positives in `poe2.re` quote-inside syntax; the test expected `!"..."` outside quotes).

### Public A/B Suite ([`benchmarks/results/`](./benchmarks/results/))
- **Stratified `n = 6` sample** ([`claude-ab-sample.json`](./benchmarks/results/claude-ab-sample.json), 1 task per pillar, 21 checks, Claude CLI `2.1.352`):

| Arm | Exact Tasks | Sub-Checks | Hallucinations |
| --- | ---: | ---: | ---: |
| Baseline (no MCP) | `1/6` (`16.7%`) | `12/21` (`57.1%`) | 1 |
| With `exile-mcp` | **`6/6` (`100.0%`)** | **`21/21` (`100.0%`)** | **0** |

- **Full `n = 22` suite** (74 checks, re-run 2026-12-18 against `v0.2.0-alpha.4`): the `baseline` arm completed all 22/22 tasks ([`claude-ab-22-baseline.json`](./benchmarks/results/claude-ab-22-baseline.json)) at **`12/22` (`54.5%`)** exact task pass, **`53/74` (`71.6%`)** sub-check accuracy, and **`1`** hallucination (`mechanics` `0/4` tasks / `4/16` checks, `pob` `0/4` tasks / `8/14` checks). The live `mcp` arm passed `3/3` mechanics tasks (`4/4` checks each, `0` hallucinations) before hitting Claude CLI's 5-hour usage limit (`resets 2pm America/New_York`), so the full 22-task `mcp` arm remains pending quota reset. (Not re-run in the 2026-12-22 refresh: no Claude CLI is installed in the build environment.)

<p align="center">
  <img src="./charts/bench-ab-and-crafting.png" alt="Public A/B LLM Benchmark and Crafting SSP MDP EV Savings" width="100%" />
</p>

### Offline Verification Summary (`v0.2.0-alpha.11` / PoE 2 `1.0.0c`, run 2026-12-22)
- **Conformance (`eval`):** **`33/33`** (`100.0%`) passing ([`offline-evals.json`](./benchmarks/results/offline-evals.json))
- **Pricing Backtest (`eval --pricing`):** **`16/16`** (`100.0%`) strict range overlap, **`0.9791`** Spearman, **`14.6%`** MdAPE, `22.1%` MAPE, `0.1157` Log10 RMSE
- **Real-Question Evals (`eval --real`):** **`12/12`** (`100.0%`) passing (fixtured network)
- **Clean-Room Crafting Oracle (`eval:oracle`):** **`6/6`** (`100.0%`) passing (`105` classes, `12,091` base tiers, `1,227` desecrated tiers; `25,000`-trial Monte Carlo z-score `0.386` within `3σ`)
- **Direct TS vs In-Process MCP Parity:** **`30/30`** (`100.0%`) exact across all 5 pillars; median latency **`0.20 ms` / `0.44 ms`** ([`parity-latency.json`](./benchmarks/results/parity-latency.json))
- **Live Catalog & i18n Guardrails:** **`1,100`** live Conquerors of Wraeclast items audited (`audit:catalog`, snapshot 2026-12-21); **`341`** verified i18n aliases across `5` non-English locales (`84` canonical entries, `i18n:check`)
- **Vitest Suite (`vitest run --maxWorkers=2`, Node `v26.15.1`):** **`119/119`** test files passed, **`1,276/1,276`** active tests passed (`17` skipped by design, `1,293` total) in `297.5s`. The earlier `src/mcp/telemetry.test.ts` failure seen in the `v0.2.0-alpha.4` run is gone.

---

## 1. Real-World `r/PathOfExile2` Mid-Craft & Pricing Proofs

Most AI tools fail on real PoE2 player questions because they fall back on PoE1 habits (Alteration spam, Scouring, Crafting Bench, 75% block cap), miscount prefix/suffix slots, or suggest reckless 1 ex blind slams on 50 div fractured bases. Every scenario below is encoded permanently in [`src/crafting/real-world-reddit.test.ts`](./src/crafting/real-world-reddit.test.ts) and verified by `exile-mcp eval`.

### Proof A — Fractured `+50 Spirit` + `+3 All Spell Skills` Solar Amulet (SSF)
- **Player paste**: Rare ilvl 82 Solar Amulet with `+50 to Spirit (fractured)` + `+3 to Level of all Spell Skills`, looking for `T1 Cast Speed` and `T1 ES` in SSF.
- **What naive bots get wrong**: Recommend a 1-ex blind Exalted Orb slam (risking filling a precious slot with junk), forget which mod is fractured, or suggest Omen of Whittling without realizing `+3 Spell Skills` is the lowest-ilvl non-fractured mod!
- **What `exile-mcp` returns**:
  - Tracks `fracturedMods: ["+50 to Spirit"]` (immune to Chaos/Annul/Whittling).
  - Ranks **Omen of Dextral Exaltation + Perfect Exalted Orb (`lvl >= 50`)** (`2.17%`) and **Perfect Exalted Orb** (`1.29%`) ahead of blind 1-ex slams by accounting for slot opportunity cost.
  - Emits an explicit **Omen of Whittling warning**: `+3 to Level of all Spell Skills` (`ilvl 75`) is currently the Whittling target — **do NOT Whittle** until a lower-ilvl junk mod exists!
  - Surfaces the **Jewelry Catalyst + Omen of Catalysing Exaltation** tip and disables trade buyout bailouts in `--ssf` mode.

### Proof B — Warmonger Bow (`T1 % Phys` + `Crit Chance` + Junk Int)
- **Player paste**: Unfractured Rare ilvl 82 Warmonger Bow with `174% increased Physical Damage`, `+3.65% to Critical Hit Chance`, `+14 to Intelligence`, targeting `T1 % phys`, `T1 flat phys`, `T1 attack speed`.
- **What `exile-mcp` returns**:
  - Exact open slots: **`2P / 1S`** (distinguishes `T1 flat phys` = `Adds # to # Physical Damage` from already-hit `T1 % phys`).
  - Enforces the **PoE2 1.0.0 4-fracturable-mod rule**: Fracturing Orbs require `>= 4` fracturable (non-Desecrated) mods; Desecrated mods **cannot** be fractured and do **not** count toward the 4 (so the pre-1.0 1-in-3 unrevealed-Desecrate trick no longer works; lock odds start at **1-in-4 / `25%`** at 4 fracturable mods). `Omen of Light + Orb of Annulment` safely clears junk Desecrated mods, while Conquerors 1.0 Castle Treasury Reforging replaces unwanted mods with locked random fractured mods.

### Proof C — Roaring Staff (`+7 Cold Skills` + `T1 Crit` + Junk Desecrated Fire Res)
- **Player paste**: Rare ilvl 82 Roaring Staff with `+7 Cold Spell Skills` (legacy pre-1.0 roll; 1.0.0 caps new Staves at `+4` all / `+5` specific Spell Gem prefixes), `94% Spell Crit`, `+38% Spell Crit Damage`, and `+12% to Fire Resistance (desecrated)` blocking the final suffix.
- **What `exile-mcp` returns**:
  - Immediately recommends **`Omen of Light + Orb of Annulment`** — 100% deterministic removal of the junk Desecrated Fire Resistance with **zero risk** to the `+7 Cold Skills` or `T1 Crit` keepers.

### Proof D — Meta-Aware Zero-Comp Fundamental Pricing (When Trade2 Has 0 Listings)
- **Scenario**: Day-1 league start or unique GG 2-Socket Exceptional ES Boots (`472 ES`, `35% MS`, `T1/T2 Tri-Res`, `24% Quality`) with zero comparable items listed on Trade2.
- **What `exile-mcp` returns**:
  - **Vendor Junk Boots** (`+8 Int`, `+9% Fire Res`) → `vendor` (`0–2 ex`).
  - **Day-1 Double-Res 30% MS Essence Boots** → recommends listing in **Chaos Orbs** (which appreciate early league while exalt purchasing power decays) with a 5–10% periodic price-drop rule.
  - **GG 2-Socket 472-ES Exceptional Boots** (with live Stormweaver `28%` meta overlap) → `gg_premium`, `defenseCeilingRatio: 0.983`, `metaDemandMultiplier: 1.47x`, unique-factor premium note (`+50–100%` when 0 comps exist), and a pre-filtered Trade2 comp link (`min_es`, `min_sockets`, `min_ilvl`).

### Proof E — Exact Bellman SSP MDP vs Naive Exalt/Restart
- **Scenario**: 2-target ilvl 82 Breach Ring (`T1 maximum Life` + `T1 Fire Resistance`).
- **Result**: Howard Policy Iteration + Gauss-Seidel Bellman solver converges to **`optimalEvEx = 45.93 ex`** (`maxDelta < 1e-3`, `20` optimal restart states; **`22.50 ex`** with Greater/Perfect Essences + Flux) vs naive Exalt-and-restart EV of **`3,459.50 ex`** — a **75.3× cost reduction** (`153.8×` with Essences) with exact per-finished-item Monte Carlo quantiles (`p10 <= p50 <= p80 <= p95`).

---

## 1b. `v0.2.0-alpha.11` Feature Benchmarks (Fixtured & Offline Verified)

These `v0.2.0-alpha.4` features were re-verified in [`benchmarks/bench-parity-latency.mjs`](./benchmarks/bench-parity-latency.mjs) and recorded in [`benchmarks/results/parity-latency.json`](./benchmarks/results/parity-latency.json):

1. **Plain (No-Omen) Chaos / Greater Chaos / Perfect Chaos + Annul Loop (`ssp.ts`, `midcraft.ts`)**:
   - On an expensive ilvl 82 `Warmonger Bow` (`baseEx: 1500`) targeting `T1 increased Physical Damage`, the SSP MDP selects plain `chaos` spam at full junk prefixes (`state 0:3:0`, `restartStatesCount = 0`, `optimalEvEx = 9,161.45 ex` using `sinistral_exaltation`, `chaos`, `greater_exaltation`, `exalt_greater`) rather than throwing away a `1,500 ex` base or paying `700+ ex` for `Omen of Whittling`.
2. **Clean Crafting-Base Pricing (`compPricing.ts`)**:
   - For a 1-mod ilvl 82 *Merciless* Rare `Warmonger Bow` (`177% increased Physical Damage`, `5` open affixes) with `0` clean open-affix Rare listings on Trade2, `priceItemWithComps` automatically cross-references clean Magic crafting-base comps (`27–40 div` across `6` listings) instead of falling back to bricked 6-mod 4c Rares — returning **`29.25–38.75 div`** (start **`32.5 div`**, `searchQueryCount = 3`).
3. **Full Dynamic `/api/trade2/data/stats` Resolution (`search.ts`, `url.ts`)**:
   - Lazily fetches and caches (`24h` TTL) all Trade2 stat entries on demand (`statsFetchCount = 1` across repeated searches), dynamically resolving previously unbundled/desecrated mods (e.g., `Heart of the Well` Desecrated mods `desecrated.stat_999000111` & `desecrated.stat_999000222`, and `explicit.stat_999000222`, with `0` unresolved filters) while still rejecting unresolved queries before issuing `/api/trade2/search/`.

---

## 2. 33/33 Offline Conformance Scorecard (`exile-mcp eval`)

| # | Check ID | Domain | Verification |
| --- | --- | --- | --- |
| 1 | `pool-breach-ring` | Data | Offline `Breach Ring` pool (`225` tiers) & exact Life odds (`4.95%`) |
| 2 | `pool-siphoning-wand` | Data | Offline `Siphoning Wand` pool (`167` tiers) & Cast Speed odds (`5.34%`) |
| 3 | `pool-warmonger-bow` | Data | Offline `Warmonger Bow` pool (`161` tiers) & Attack Speed odds (`3.86%`) |
| 4 | `ssp-bellman-optimality` | Crafting | Bellman SSP MDP (`45.93 ex`) beats naive restart (`3,459.50 ex`), `20` restart states |
| 5 | `midcraft-numeric-match` | Crafting | Numeric range tier matching (`+87 to maximum Life` → `2P/3S` open) |
| 6 | `knowledge-boss-entity-link` | Knowledge | `'Origin Cradle boss'` & typo `'arbitor of divinty'` → `arbiter-of-divinity-origin-tower` |
| 7 | `boss-readiness-calibration` | Calibration | Killed-in-5s Arbiter build resolves `verdict=borderline` (never `not_ready`) |
| 8 | `mechanics-no-alterations` | Guardrails | Rejects removed PoE1 levers (Scouring, Alteration, Crafting Bench) |
| 9 | `mechanics-essence-magic` | Guardrails | Uses Essence Magic-to-Rare instead of removed Alteration spam |
| 10 | `mechanics-multiplicative-quality` | Guardrails | Enforces multiplicative (MORE) local Quality scaling (up to 50% 1.0.0 quality cap) |
| 11 | `mechanics-homogenising-removed` | Guardrails | Confirms removed Homogenising omens have zero effect |
| 12 | `regex-zero-fp` | Regex | Compiles `33/50`-char CI/ES Waystone filter with `0` false positives (`"!f l|tes|kn|% ma|a ch|bui|nu|gn"`) |
| 13 | `spirit-knapsack` | PoB2 | Exact 0/1 knapsack Spirit solve (`120/120`, `4` gems, next `Herald of Thunder`) |
| 14 | `rune-gap-solver` | PoB2 | Minimal Rune & Soul Core socket plan (`7/8` sockets, `0/0/0` remaining ele deficits) |
| 15 | `arbitrage-gold-fee` | Economy | Sell-side Gold fee accounting (`35,700` Gold roundtrip, `4.2 ex/10k` Gold) |
| 16 | `trade2-url-builder` | Trade2 | Deterministic Trade2 search + bulk exchange URLs (`Conquerors of Wraeclast`, `5` filters, 0 API calls) |
| 17 | `roadmap-and-glossary` | PoB2/Copy | Joint multi-slot resist pairing (`capsFixed=true`) + player-natural glossary enforcement |
| 18 | `reddit-solar-amulet-fractured` | Real World | Fractured `+50 Spirit` + `+3 Spell` Solar Amulet: avoids 1-ex slam, warns on Whittling keeper |
| 19 | `reddit-warmonger-bow-fracture` | Real World | `T1 % Phys` Bow: exact `2P/1S`, separates `flat phys` vs `% phys`, enforces 1.0.0 4-fracturable-mod rule |
| 20 | `reddit-roaring-staff-omen-light` | Real World | Junk Desecrated mod on Staff: recommends 0%-risk Omen of Light + Annul |
| 21 | `zero-comp-meta-pricing` | Real World | Meta-aware zero-comp pricing: vendor vs Day-1 Chaos vs GG Exceptional Boots (`101.75–307 div`, `metaMult=1.47x`) |
| 22 | `shorthand-bases-and-targets` | Real World | Legacy `"Expert Dualstring Bow"` → `Bows`, `"ES Helmet"` → `Helmets (INT)`, `"Focus"` → `Foci`, `"T1 MS"` → prefix |
| 23 | `ssp-essence-crystallisation` | Crafting | Greater/Perfect Essence crystallisation converges (`22.5 ex` vs `45.9 ex` Exalt-only; `essence_greater,exalt,flux_swap`) |
| 24 | `conquerors-forgemark-bloodvial` | Conquerors 1.0 | Provisional pre-launch placeholders (`Forgemark` / `Bloodvial`) for Conquerors 1.0 Treasury Reforging (`45.9 ex`, `2` provisional notes) |
| 25 | `pricing-calibration-backtest` | Economy | 16 PoE2 1.0 fixtures: **`100%`** strict overlap, **`0.979`** Spearman, **`14.6%`** MdAPE |
| 26 | `mcp-2026-ui-cards-elicitation` | MCP 2026-07-28 | Interactive MCP Apps HTML card (`ui/notifications/tool-result`) + Form-Mode `elicitation/create` schema |
| 27 | `creator-feed-parser-and-freshness` | Live Creators | `52/72` verified YouTube RSS channels (`>=50`), `pobb.in` extraction & strict 1.0 freshness gate |
| 28 | `conformance-1-0-fracture-4-mod` | PoE2 1.0.0 | 4-fracturable-mod rule (Desecrated mods cannot be fractured; no pre-1.0 1-in-3 Desecrate trick) |
| 29 | `conformance-1-0-quality-cap-50` | PoE2 1.0.0 | 50% hard item quality cap & `Essence of the Breach` (`+20%` max quality fractured) |
| 30 | `conformance-1-0-spell-gem-prefix-flip` | PoE2 1.0.0 | Spell Gem prefix flip & caps (`Wand +3/+4`, `Staff +4/+5`, `Focus +1`; `Omen of Sinistral Exaltation`) |
| 31 | `conformance-1-0-bleed-exposure-withered` | PoE2 1.0.0 | Bleed `30%`/`8s`, Exposure `-30%`, and Withered `5%` increased DoT taken |
| 32 | `conformance-1-0-jewel-crit-removal` | PoE2 1.0.0 | Jewel `Critical Hit Chance` removal (`0` hit odds + explicit warning) |
| 33 | `conformance-1-0-shield-3way-split` | PoE2 1.0.0 | Shield 3-way split (`Tower Shields`, `Crest Shields`, `Targes`) pool resolution |

---

## 2b. Empirical Pricing Calibration Backtest (`exile-mcp eval --pricing`)

Evaluated across **16 realistic PoE2 1.0 Ctrl+C item fixtures** ([`data/pricing-fixtures-1.0.json`](./data/pricing-fixtures-1.0.json)) spanning `vendor` bricks (4), `early_map` starters (4), `endgame_meta` rares (6), and `gg_zero_comp` double-socket/fractured items (2) across `day1_3`, `week1_2`, and `mid_late`:

| Metric | Uncalibrated Baseline | Calibrated `v0.2.0-alpha.11` | Target |
| --- | --- | --- | --- |
| **Strict Range Overlap Rate** | `62.5%` | **`100.0%`** (`16/16`) | `>= 80%` |
| **Spearman Rank Correlation** | `0.91` | **`0.9791`** | `>= 0.90` |
| **Median Absolute % Error (MdAPE)** | `137.7%` | **`14.6%`** | `<= 35%` |
| **Mean Absolute % Error (MAPE)** | `347.1%` | **`22.1%`** | `<= 45%` |
| **Log10 Ratio RMSE** | `0.6056` | **`0.1157`** | `<= 0.25` |

---

## 2c. 12/12 Real-Question Fixtured Evals (`exile-mcp eval --real`)

All **`12/12`** active player-question cases in [`data/real-questions-1.0.json`](./data/real-questions-1.0.json) pass (`0` failed, `0` pending; network fixtured): Gold Ring live-comp pricing (`~13 chaos`, `totalRes=93`), `Origin Cradle boss` entity linking, recorded Arbiter kill readiness (`borderline`), Subterfuge Mask ES helmet upgrade filtering, Deadeye Ice Shot jewel ranking (with and without `<5 div` budget cap), Crimson Copper Forgemark ilvl/base guard (`invalid`), weapon-only Essence on Ring rejection (`invalid`), 4-mod Bow essence craft without impossible annuls (`p50=629.6`), quiver flat elemental 1.0 rule (`8` tiers, `p=0.0582`), Xesht readiness (`ready`), and auto-populated Deadeye Ice Shot meta snapshot (`2` peers).

---

## 3. Direct TypeScript vs In-Process MCP Parity & Latency (30/30 Exact)

Measured by [`benchmarks/bench-parity-latency.mjs`](./benchmarks/bench-parity-latency.mjs) (3 warmup + 15 measured iterations per case on Node `v26.15.1`, `v0.2.0-alpha.11` / `dist/`) comparing direct TypeScript SDK calls (`dist/index.js`) against full in-process JSON-RPC MCP `tools/call` dispatch (`dist/mcp/server.js`):

<p align="center">
  <img src="./charts/bench-parity-latency.png" alt="Direct TypeScript vs In-Process MCP Parity and Latency" width="100%" />
</p>

| Pillar | Cases Passed | Exact Parity | Median Latency (Direct TS / MCP) |
| --- | --- | --- | --- |
| Regex Compiler (`<=50c` & `<=250c`, `0` FP) | **10 / 10** | 100% | `0.08 ms` / `0.28 ms` |
| PoE2 1.0 Mechanics & Knowledge | **6 / 6** | 100% | `0.25 ms` / `0.46 ms` |
| Crafting Odds & Sweetspot | **4 / 4** | 100% | `1.29 ms` / `1.53 ms` |
| PoB2 Tree, Spirit Knapsack, Runes, Roadmap, Diff | **6 / 6** | 100% | `2.90 ms` / `3.08 ms` |
| Economy (Boss EV, Farming Ranker, Arbitrage, Zero-Comp Pricing) | **4 / 4** | 100% | `0.02 ms` / `0.15 ms` |
| **Total (Pure-TS Suite)** | **30 / 30** | **100%** | **`0.20 ms` / `0.44 ms` (overall median)** |

> **Local PoB2 LuaJIT parity check (prior recorded run, `v0.2.0-alpha.4`):** Separately verified `poe2_pob_supports` (`rankSupportGemsWithEngine`) against the local Path of Building 2 LuaJIT engine on `deadeye-ice-shot-lvl92.xml`: **`100%` exact parity** (`14,649.7 ms` direct / `10,359.3 ms` MCP). The 2026-12-22 `v0.2.0-alpha.11` refresh ran without a local PoB2 install (`luajitCheck: null` in `parity-latency.json`), so this optional sweep was not re-measured.
