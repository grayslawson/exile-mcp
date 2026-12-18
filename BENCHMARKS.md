# ExileMCP Real-World Benchmarks & Proofs

<p>
  <a href="https://glama.ai/mcp/servers/grayslawson/exile-mcp"><img src="https://glama.ai/mcp/servers/grayslawson/exile-mcp/badges/score.svg" alt="ExileMCP Glama MCP Server Score (Rated A)" height="20" /></a>
</p>

Every claim in `exile-mcp` is backed by **reproducible, offline-verifiable commands** you can run in under 3 seconds with zero API keys and zero external dependencies.

```bash
npx -y exile-mcp@latest doctor          # Verifies Node >=24 (LTS 26), 105 bundled mod pools, 63 tools, 12 resources, 6 prompts
npx -y exile-mcp@latest eval            # Runs all 33 deterministic & real-world PoE2 1.0 conformance checks
npx -y exile-mcp@latest eval --pricing  # Runs the 16-item empirical PoE2 1.0 pricing calibration backtest
npm test                                # Runs the full unit, SSP, calibration, MCP 2026-07-28, and Reddit regression suite
```

---

## 0. Head-to-Head: 7 Real-World PoE 2 `1.0.0c` Questions (`v0.2.0-alpha.2`, 63 tools, 9 core)

Same model (`DeepSeek V4.1 Flash 1214` via `pi 1.10.0`), same 7 questions, same `deadeye-ice-shot-lvl92.xml` fixture, all servers out-of-the-box.

<p align="center">
  <img src="https://raw.githubusercontent.com/grayslawson/exile-mcp/main/assets/bench-accuracy.svg" alt="Accuracy on 7 real-world PoE 2 questions" width="100%" />
</p>
<p align="center">
  <img src="https://raw.githubusercontent.com/grayslawson/exile-mcp/main/assets/bench-efficiency.svg" alt="Total wall time and tool calls" width="100%" />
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

### Public A/B Suite (`benchmarks/results/claude-ab-sample.json`)
Stratified `n=6` of 22 tasks (1 per pillar, 21 checks, Claude CLI `2.1.352`; full `n=22` pending):

| | Tasks | Checks | Hallucinations |
| --- | --- | --- | --- |
| Baseline (no MCP) | `1/6` (16.7%) | `12/21` (57.1%) | 1 |
| With `exile-mcp` | **`6/6` (100.0%)** | **`21/21` (100.0%)** | **0** |

### Offline Suite
`87` test files, `1,004+` tests passing (`0` failed), `33/33` offline eval, `6/6` clean-room Monte Carlo oracle, `1,095`-item live `poe2scout` catalog guardrail, and `341` verified i18n aliases across 5 languages (`zh-CN`, `zh-TW`, `ko`, `ja`, `ru`).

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
- **Result**: Howard Policy Iteration + Gauss-Seidel Bellman solver converges to **`optimalEvEx = 109.42 ex`** (`maxDelta < 1e-3`, `10` optimal restart states) vs naive Exalt-and-restart EV of **`3,459.50 ex`** — a **31.6× cost reduction** with exact per-finished-item Monte Carlo quantiles (`p10 <= p50 <= p80 <= p95`).

---

## 2. 33/33 Offline Conformance Scorecard (`exile-mcp eval`)

| # | Check ID | Domain | Verification |
| --- | --- | --- | --- |
| 1 | `pool-breach-ring` | Data | Offline `Breach Ring` pool (`225` tiers) & exact Life odds (`4.95%`) |
| 2 | `pool-siphoning-wand` | Data | Offline `Siphoning Wand` pool (`200` tiers) & Cast Speed odds (`5.03%`) |
| 3 | `pool-warmonger-bow` | Data | Offline `Warmonger Bow` pool (`157` tiers) & Attack Speed odds (`3.94%`) |
| 4 | `ssp-bellman-optimality` | Crafting | Bellman SSP MDP (`109.42 ex`) beats naive restart (`3,459.50 ex`), `maxDelta < 1e-3` |
| 5 | `midcraft-numeric-match` | Crafting | Numeric range tier matching (`+87 to maximum Life` → `2P/3S` open) |
| 6 | `mechanics-no-alterations` | Guardrails | Rejects removed PoE1 levers (Scouring, Alteration, Crafting Bench) |
| 7 | `mechanics-essence-magic` | Guardrails | Uses Essence Magic-to-Rare instead of removed Alteration spam |
| 8 | `mechanics-multiplicative-quality` | Guardrails | Enforces multiplicative (MORE) local Quality scaling (up to 50% 1.0.0 quality cap) |
| 9 | `mechanics-homogenising-removed` | Guardrails | Confirms removed Homogenising omens have zero effect |
| 10 | `regex-zero-fp` | Regex | Compiles `34/50`-char CI/ES Waystone filter with `0` false positives against curated 32-mod hazard pool |
| 11 | `spirit-knapsack` | PoB2 | Exact 0/1 knapsack Spirit solve (`120/120`, next breakpoint) |
| 12 | `rune-gap-solver` | PoB2 | Minimal Rune & Soul Core socket plan closing ele/chaos res deficits |
| 13 | `arbitrage-gold-fee` | Economy | Sell-side Gold fee accounting & `ex` profit per 10k Gold (`4.2 ex/10k`) |
| 14 | `trade2-url-builder` | Trade2 | Deterministic Trade2 search + bulk exchange URLs (0 API calls) |
| 15 | `roadmap-and-glossary` | PoB2/Copy | Joint multi-slot resist pairing + player-natural glossary enforcement |
| 16 | `reddit-solar-amulet-fractured` | Real World | Fractured `+50 Spirit` + `+3 Spell` Solar Amulet: avoids 1-ex slam, warns on Whittling keeper |
| 17 | `reddit-warmonger-bow-fracture` | Real World | `T1 % Phys` Bow: exact `2P/1S`, separates `flat phys` vs `% phys`, enforces 1.0.0 4-fracturable-mod rule (no 1-in-3 Desecrate trick; 25% at 4 mods) |
| 18 | `reddit-roaring-staff-omen-light` | Real World | Junk Desecrated mod on Staff: recommends 0%-risk Omen of Light + Annul |
| 19 | `zero-comp-meta-pricing` | Real World | Meta-aware zero-comp pricing: vendor vs Day-1 Chaos vs GG Exceptional Boots (`metaMult > 1.2x`) |
| 20 | `shorthand-bases-and-targets` | Real World | Legacy `"Expert Dualstring Bow"` alias → `Bows`, `"ES Helmet"` → `Helmets (INT)`, `"Focus"` → `Foci`, `"T1 MS"` → prefix |
| 21 | `ssp-essence-crystallisation` | Crafting | Greater/Perfect Essence crystallisation converges and beats Exalt-only EV on rare targets |
| 22 | `conquerors-forgemark-bloodvial` | Conquerors 1.0 | Provisional pre-launch placeholders (`Forgemark` / `Bloodvial`) for Conquerors 1.0 Castle Treasury Reforging model transitions with provisional provenance notes |
| 23 | `pricing-calibration-backtest` | Economy | 16 PoE2 1.0 fixtures: **`100%` strict overlap**, **`0.982` Spearman**, **`14.6%` MdAPE**, `0.1128` Log10 RMSE |
| 24 | `mcp-2026-ui-cards-elicitation` | MCP 2026-07-28 | Interactive MCP Apps HTML card (`ui/notifications/tool-result`) + Form-Mode `elicitation/create` schema |
| 25 | `creator-feed-parser-and-freshness` | Live Creators | `>=50` verified YouTube RSS channels, `pobb.in`/Mobalytics extraction & strict 1.0 freshness gate |
| 26 | `conformance-1-0-fracture-4-mod` | PoE2 1.0.0 | 4-fracturable-mod rule (Desecrated mods cannot be fractured; no pre-1.0 1-in-3 Desecrate trick) |
| 27 | `conformance-1-0-quality-cap-50` | PoE2 1.0.0 | 50% hard item quality cap & `Essence of the Breach` (`+20%` max quality fractured) |
| 28 | `conformance-1-0-spell-gem-prefix-flip` | PoE2 1.0.0 | Spell Gem prefix flip & caps (`Wand +3/+4`, `Staff +4/+5`, `Focus +1`; `Omen of Sinistral Exaltation`) |
| 29 | `conformance-1-0-bleed-exposure-withered` | PoE2 1.0.0 | Bleed `30%`/`8s`, Exposure `-30%`, and Withered `5%` increased DoT taken |
| 30 | `conformance-1-0-jewel-crit-removal` | PoE2 1.0.0 | Jewel `Critical Hit Chance` removal (`0` hit odds + explicit warning) |
| 31 | `conformance-1-0-shield-3way-split` | PoE2 1.0.0 | Shield 3-way split (`Tower Shields`, `Crest Shields`, `Targes`) pool resolution |

---

## 2b. Empirical Pricing Calibration Backtest (`exile-mcp eval --pricing`)

Evaluated across **16 realistic PoE2 1.0 Ctrl+C item fixtures** ([`data/pricing-fixtures-1.0.json`](./data/pricing-fixtures-1.0.json)) spanning `vendor` bricks (4), `early_map` starters (4), `endgame_meta` rares (6), and `gg_zero_comp` double-socket/fractured items (2) across `day1_3`, `week1_2`, and `mid_late`:

| Metric | Uncalibrated Baseline | Calibrated `v0.1` | Target |
| --- | --- | --- | --- |
| **Strict Range Overlap Rate** | `62.5%` | **`100.0%`** (`16/16`) | `>= 80%` |
| **Spearman Rank Correlation** | `0.91` | **`0.9821`** | `>= 0.90` |
| **Median Absolute % Error (MdAPE)** | `137.7%` | **`14.6%`** | `<= 35%` |
| **Mean Absolute % Error (MAPE)** | `347.1%` | **`21.0%`** | `<= 45%` |
| **Log10 Ratio RMSE** | `0.6056` | **`0.1128`** | `<= 0.25` |

---

## 3. Direct TypeScript vs In-Process MCP Parity & Latency (30/30 Exact)

Measured across 30 cases (10 Regex, 6 Mechanics, 4 Crafting, 6 PoB2, 4 Economy) comparing direct TypeScript SDK calls against full JSON-RPC MCP tool dispatch:

| Pillar | Cases Passed | Exact Parity | Median Latency (Direct TS / MCP) |
| --- | --- | --- | --- |
| Regex Compiler (`<=50c` & `<=250c`, `0` FP) | **10 / 10** | 100% | `0.19 ms` / `0.13 ms` |
| PoE2 1.0 Mechanics & Anti-Hallucination | **6 / 6** | 100% | `0.08 ms` / `0.08 ms` |
| Crafting Odds (Normal / Greater / Perfect) | **4 / 4** | 100% | `0.55 ms` / `0.51 ms` |
| PoB2 Audit, Spirit Knapsack, Runes, Supports, Diff | **6 / 6** | 100% | `0.47 ms` / `0.17 ms` |
| Economy (Boss EV, Farming Ranker, Alva Arbitrage) | **4 / 4** | 100% | `0.10 ms` / `0.04 ms` |
| **Total** | **30 / 30** | **100%** | **Sub-millisecond (< 1 ms)** |
