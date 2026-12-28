# Crafting Safety & Live Trade2 Pricing

[Overview](../README.md) · [Player Guide](PLAYERS.md) · [Benchmarks](../BENCHMARKS.md) · [Tool Reference](REFERENCE.md)

This guide covers how `exile-mcp` keeps PoE 2 `1.0.1` crafting recommendations honest, how live Trade2 comp pricing works, and how offline benchmarks differ from live market quotes.

## 1. Mid-craft coaching (`Ctrl+C` / `Ctrl+Alt+C`)

Copy any item in PoE 2 (`Ctrl+C`, or `Ctrl+Alt+C` for advanced mod tiers), save it to a file or paste it into your AI client / overlay HUD, and ask for your next legal step:

```sh
# Terminal CLI
npx -y exile-mcp@latest craft next --item @item.txt --targets "T1 maximum Life,T1 Fire Resistance"
npx -y exile-mcp@latest craft plan --base "Ornate Greaves" --ilvl 83 --targets "35% MS,Life,Armour,Cold Res,Chaos Res"
npx -y exile-mcp@latest craft sweetspot --base "Rings" --targets "T1 maximum Life,T1 Fire Resistance"
```

What `exile-mcp` checks automatically:
- **Open affix slots:** Counts exact Prefixes and Suffixes (remember: in PoE 2, **T1 is the best tier**, not the worst).
- **`Omen of Whittling` keeper guard:** Automatically marks fractured mods, your matched targets, explicit `keep` patterns, and high-value endgame mods (`+Skills`, Spirit, T1 chase mods) as keepers. It warns before recommending `Omen of Whittling` whenever a keeper is currently the lowest-ilvl non-fractured modifier on the item.
- **Legal PoE 2 `1.0.1` levers only:** Compares Exalted Orb vs Greater/Perfect Exalted Orb odds, Desecrate / Well of Souls (`Omen of Abyssal Echoes`, `Omen of Light`, Sinistral/Dextral Necromancy), Catalysts, 13 Forgemarks (incl. `Sanguar Resin/Thread/Oil`), 13 Alloys, and Bloodvials.
- **Buy-vs-finish bailout:** Shows expected remaining cost with `p10`/`p50`/`p80`/`p95` quantiles so you know when to stop sinking currency into a bad base and buy an equivalent item instead.
- **Pre-flight rules validation:** Every step proposed by `poe2_craft_plan`, `poe2_craft_next`, and `poe2_craft_coach` passes through `poe2_craft_validate`, returning `valid`, `invalid`, or `unverified-rules-used`.

### Blocked PoE 1 / removed hallucinations

`exile-mcp` actively blocks removed PoE 1 and Early Access crafting items in `poe2_craft_validate` and never recommends them:

- `Orb of Alteration`
- `Orb of Scouring`
- `Orb of Regret`
- `Chromatic Orb`
- `Blessed Orb`
- `Crafting Bench`
- `Omen of Corruption`
- `Omen of Recombination`
- `Expedition Recombinator`
- Removed `Homogenising` Omens

If you see an AI chat recommend any of these for PoE 2 `1.0.1`, run the step through `poe2_craft_validate` or paste the item into `poe2_craft_coach`.

## 2. Live Trade2 comp pricing & dump tabs

Price a single item or batch-check up to 25 dump-tab items:

```sh
# Single item with live Trade2 comparables
npx -y exile-mcp@latest econ price --item @item.txt

# Clipboard watcher while you price tabs in-game
npx -y exile-mcp@latest watch

# In AI chat / MCP:
# - poe2_price_item for single appraisals
# - poe2_price_batch for up to 25 Ctrl+C items at once
# - poe2_trade_semi_finished to compare finished listings vs listing + finish EV
```

How pricing works:
1. Parses rarity, base type, corrupted state, weapon pDPS/eDPS, defences, Spirit, charm slots, and mod rolls.
2. **20%-quality normalization:** Normalizes weapon pDPS and armour/evasion/ES/ward rolls to 20% quality before filtering comparables so unqualitied items match fairly against 20%-quality listings.
3. **`securable` buyout default:** Trade2 URL and search builders default to `status: { option: "securable" }` so pricing and upgrade links focus on instant/securable buyout listings rather than stale unpriced listings.
4. Runs progressive Trade2 comp searches with **dilution guards**, outlier-stripped quartiles (median and IQR, e.g. `5.5 div`, IQR `5.0–7.75 div`), and fixer-ratio **`doubtFlags`**:
   - `few_listings` when fewer comps survive filtering than the target minimum
   - `scattered` when price spread is wide (`Q3 / Q1 >= 3`)
   - `below_looser` when a stricter tier's median falls below a looser query's median
   - `above_level_cap` when a skill-level roll exceeds the known Trade2 cap for that slot
5. Converts currencies using live Currency Exchange rates and respects GGG's `X-Rate-Limit-*` headers with 5m search / 10m per-ID disk caching.
6. Falls back honestly: if comps are unavailable or `EXILE_MCP_LIVE_COMPS=0`, it returns a clearly flagged low-confidence `heuristic_fallback`, never disguised as a live market price.

### Optional signed-in Trade2 (`POESESSID`)

Running `exile-mcp auth login` stores your `pathofexile.com` session cookie in your OS keyring (hidden prompt; sent only to official Trade2 endpoints; never logged or sent to telemetry).

It does **not** raise GGG's rate limits or prevent `429`s. It moves trade-search accounting from your shared IP (CGNAT, household, VPN) to your account with the same limits, and unlocks weighted searches that anonymous complexity caps reject.

## 3. Honest note on benchmarks vs live prices

- The **16-fixture offline pricing backtest** in [`benchmarks/results/offline-evals.json`](../benchmarks/results/offline-evals.json) reports `100%` range overlap, Spearman `0.979`, and `14.6%` median absolute percentage error (`MdAPE`). That is an **offline fixture backtest**, not a live Trade2 market measurement.
- The **30-question player-bench** (`30/30` correct, `13/13` honesty checks, 0 known gaps) runs in `fixture` mode with stubbed network calls. See [BENCHMARKS.md](../BENCHMARKS.md) for the exact scope and methodology.

## 4. Optional `report-sale` calibration

Telemetry is strictly **OFF** by default on stable releases. If you want to help calibrate PoE 2 `1.0.1` rare pricing fixtures, you can preview and explicitly submit a single sanitized sale price:

```sh
npx -y exile-mcp@latest report-sale --item @item.txt --sold "4 div" --dry-run
npx -y exile-mcp@latest report-sale --item @item.txt --sold "4 div"
```

See [PRIVACY.md](../PRIVACY.md) for everything scrubbed before sending (no IP addresses saved, no PoB codes, no cookies, no account/character names, no local file paths).
