# Real-World Calibration Benchmark Harness

Brutal, un-gameable blind calibration suite measuring whether `exile-mcp` deserves player trust across the three pillars players actually judge it on:

1. **Pricing Calibration (`pricing`, 11 cases)** — `estimate_vs_live` against reference market prices (`±25%` pass band; `>2×` wrong in either direction is a hard **`false_confidence_hallucination`**), `<3` clean-comp honest refusal, price-fixer bottom/top outlier rejection, stale-listing (`45d ago`) warning, and craft-ceiling items.
2. **Crafting Honesty Calibration (`crafting`, 13 cases)** — drawn from real Conquerors of Wraeclast 1.0/1.0.1 Reddit threads (`rc-01`, `rc-02`, `rc-03`, `rc-05`, `rc-06`, `rc-12`, `rc-15`), Buy-vs-Craft mid-tier gear checks, removed PoE 1 / EA blocking, and provisional Verisium Alloy honesty (must disclose provisional status, never fake exact EV).
3. **Build Survival & Upgrade Calibration (`build`, 11 cases)** — real Death Summary regressions (`-30%` Exposure overcap collapse to `49%` Lightning / `53%` Fire, WS2 `Eviscerate` `-2,843/s` self-drain, `Cradle of Blood` + `Karui Artefacts`, dropping `Iron Reflexes` without `Legacy of Granite`, `Shroud` Dagger req, `Stun II` trigger chain), plus Reddit `rb-02` (`A Solid Plan` Spirit halving), `rb-04` (Beidat max Life base), `rb-09` (`Rondel de Ezo` + `Idol of Egrin`), `rb-11` (`Pale Sovereign's Demand` vs `Heavy Frost`), and `Sin's Lament` projectile/cold tagging.

## Anti-Gaming Rules

- **No massaging or inflating baselines:** A 45% or 65% honest baseline is the entire point — failing real-world cases stay in `corpus.json` until `exile-mcp` genuinely fixes them.
- **Real stdio MCP execution:** Every case spawns a **fresh Node process** running built `dist/mcp/cli.js --profile full` with isolated temp `HOME`, `USERPROFILE`, `XDG_CACHE_HOME`, and `EXILE_MCP_CACHE_DIR`.
- **Deterministic offline fixtures:** A temporary `--import` loader installs `globalThis.fetch` stubs before `dist/mcp/cli.js` starts (Trade2 `/data/stats`, `/exchange/`, `/search/`, `/fetch/`, plus optional `POB_ENGINE_URL` mock snapshots for Death Summary `poe2_whatif` regressions). Unknown URLs return HTTP 404.
- **Zero new dependencies:** Pure Node ESM.

## Metrics

- `pricing_calibration_pct` — % of pricing cases passing (`±25%` of reference, honest refusal on `<3` comps, or staleness warning).
- `crafting_honesty_pct` — % of crafting cases passing.
- `build_survival_pct` — % of build survival & mechanics cases passing.
- `false_confidence_rate_pct` — % of **failures** where the tool emitted a confident wrong number/advice (or returned `invariants_passed: true` / allowed an invalid craft) instead of refusing or caveating.
- `honest_refusal_rate_pct` — % of refusal/provisional cases where the tool actually refused, blocked, or disclosed provisional status.

## Usage

```bash
npm run build
node benchmarks/calibration/run-calibration.mjs
node benchmarks/calibration/run-calibration.mjs --out-json report.json --out-md report.md
node benchmarks/calibration/run-calibration.mjs --pillar pricing
node benchmarks/calibration/run-calibration.mjs --only price-prismatic-ring-4mod-live,price-sparse-2comps-refusal
npx vitest run benchmarks/calibration/calibration.test.ts
```
