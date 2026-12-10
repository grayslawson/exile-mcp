---
name: poe2-economy-regex
description: Compile verified 0-false-positive PoE2 stash, vendor, and waystone regexes, generate zero-rate-limit Trade2 search and Currency Exchange URLs, scan Currency Exchange arbitrage, and rank Pinnacle Boss EV and Atlas 1.0 farming strategies.
---

# PoE2 Economy, Trade2 & Verified Regexes

Use `exile-mcp` tools for all PoE2 search regexes, Trade2 links, live market pricing, Currency Exchange arbitrage, and Atlas/Boss EV calculations.

## Verified Regex Compilation

- **Never hand-write a PoE2 stash, vendor, or waystone regex.** Always call `poe2_regex`.
- Specify `domain: "waystone"` (or `"stash"` / `"vendor"`), `avoid_hazards: true`, `archetypes` (e.g. `["es_ci", "mana_heavy", "leech", "crit", "evasion"]`), and `max_chars` (`50` compact or `250` client limit).
- Confirm `false_positives === 0`, `false_negatives === 0`, and `within_client_limit === true` before presenting the regex string.
- Read `exile-mcp://waystone-hazards` when explaining which mods were excluded for each archetype.

## Trade2 URLs & Market Tools

- **Item Trade Search**: call `poe2_trade_url` with `base_type` or `unique_name`, `category`, `rarity`, `min_ilvl`, defence/DPS thresholds, `max_price` (e.g. `"50 ex"` or `"2 div"`), and stat filters. Zero GGG API rate-limit cost.
- **Currency Exchange URL**: call `poe2_trade_exchange` with `want` and `have` arrays (e.g. `want: ["div"]`, `have: ["ex"]`).
- **Live Prices**: call `poe2_prices_live` to pull current `poe2scout` currency and item prices.
- **Zero-Comp Meta-Aware Rare Appraisal**: call `poe2_price_item` on a `Ctrl+C` pasted rare to get a calibrated low/mid/high price range (with tier/synergy/meta multipliers) plus a pre-filtered Trade2 verification link.
- **Currency Exchange Arbitrage**: call `poe2_econ_arbitrage` with bid/ask quotes to rank pairs by `profit_ex_per_10k_gold`.
- **Pinnacle Boss EV, Atlas Farming & 1.0 Commanders**: call `poe2_boss_ev`, `poe2_farming_strategy` (`stage`: `league_start | mid | endgame`, `budget`: `low | mid | high`), and `poe2_commander_plan` (send Waystone to 1.0 offline Commanders vs run yourself vs sell).
