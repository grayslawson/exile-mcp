---
name: poe2-economy-regex
description: Compile verified 0-false-positive PoE2 stash, vendor, and waystone regexes, generate zero-rate-limit Trade2 search and Currency Exchange URLs, scan Currency Exchange arbitrage, and rank Pinnacle Boss EV and Atlas 1.0 farming strategies.
---

# PoE2 Economy, Trade2 & Verified Regexes

Use `exile-mcp` tools for all PoE2 search regexes, Trade2 links, live market pricing, Currency Exchange arbitrage, and Atlas/Boss EV calculations.

## Verified Regex Compilation

- **Never hand-write a PoE2 stash, vendor, or waystone regex.** Always call `poe2_regex`.
- Specify `domain: "waystone"` (or `"stash"` / `"vendor"`), `avoid_hazards: true`, `archetypes` (`es_ci` with aliases `es`/`ci`, `mana_heavy`, `leech`, `crit`, `evasion`, `minion`, `bleed`, `melee`), and `max_chars` (`50` compact or `250` client limit).
- Confirm `false_positives === 0`, `false_negatives === 0`, and `within_client_limit === true` before presenting the regex string.
- Read `exile-mcp://waystone-hazards` when explaining which mods were excluded for each archetype.

## Trade2 URLs & Market Tools

- **Item Trade Search**: call `poe2_trade_url` for a zero-cost browser search link, or `poe2_trade_search` for live Trade2 listings (up to `limit: 10`, with `sort` such as `price_asc`, `dps_desc`, `es_desc`, and polite rate-limit pacing). Supports `base_type` or `unique_name`, `category`, `rarity`, `min_ilvl`, `max_level_req`, defence/DPS thresholds, `max_price` (e.g. `"50 ex"` or `"2 div"`), and stat filters.
- **Currency Exchange URL**: call `poe2_trade_exchange` with `want` and `have` arrays (e.g. `want: ["div"]`, `have: ["ex"]`).
- **Live Prices**: call `poe2_prices_live` to pull current `poe2scout` currency and item prices. Do **not** recommend removed 1.0.0 Ritual Omens (`Omen of Chaotic Rarity`, `Quantity`, `Monsters`, `Effectiveness`), and note `Forgemark`/`Bloodvial` or Castle Treasury Reforging prices are provisional pre-launch placeholders until live 1.0 data lands.
- **Zero-Comp Meta-Aware Rare Appraisal**: call `poe2_price_item` on a `Ctrl+C` pasted rare to get a calibrated low/mid/high price range (with tier/synergy/meta multipliers) plus a pre-filtered Trade2 verification link. Watch 1.0.0 pricing traps: Martial Weapons roll local `% increased Crit Chance`, Gloves gained Crit Chance / lost Crit Damage Bonus, Jewels lost Crit Chance/Bleed/Poison/Blind/Daze/Incision, Spell Gem levels on Wands (`+3/+4`), Staves (`+4/+5`), and Foci (`+1`) are Prefixes, quality caps at **50%**, Shields split into Tower Shields/Crest Shields/Targes, and `Sword Spear` is renamed **`Bladed Spear`**.
- **Currency Exchange Arbitrage**: call `poe2_econ_arbitrage` with bid/ask quotes to rank pairs by `profit_ex_per_10k_gold`.
- **Pinnacle Boss EV, Atlas Farming & 1.0 Commanders**: call `poe2_boss_ev`, `poe2_farming_strategy` (`stage`: `league_start | mid | endgame`, `budget`: `low | mid | high`), and `poe2_commander_plan` (uses a **provisional pre-launch heuristic ROI model** until live 1.0 Commander telemetry arrives).
  - **1.0.0 Atlas & Boss Fragment Rules**: Core Atlas is **75 points**; League Pinnacle Bosses award **3 Atlas Passive Points** (down from 6; Expedition unchanged). Boss Fragments (`Ancient/Faded/Weathered Crisis Fragment`, `Origin Cradle`, `Origin Spark`) scale with Waystone-chance mods on the **Waystone itself**, NOT Tablet Waystone-chance modifiers.
  - **1.0.0 Demand Wave**: Week 1 favors fast Attack starters (including Duelist & Shadow weapons); Weeks 2–4 shift into Spell (`+3/+4` Wands, `+4/+5` Staves, `+1` Foci) and Minion scaling.
