---
name: poe2-economy-regex
description: Compile verified 0-false-positive PoE2 stash, vendor, and waystone regexes, generate zero-rate-limit Trade2 search and Currency Exchange URLs, scan Currency Exchange arbitrage, and rank Pinnacle Boss EV and Atlas 1.0 farming strategies.
---

# PoE2 Economy, Trade2 & Verified Regexes

Use `exile-mcp` tools for all PoE2 search regexes, Trade2 links, live market pricing, Currency Exchange arbitrage, and Atlas/Boss EV calculations.

## Tool-or-Refuse + Provenance Protocol (Non-Negotiable)

- NEVER estimate an item price without `poe2_price_item` / `poe2_price_batch` (live comps) or `poe2_prices_live`.
- NEVER give a gear or jewel upgrade recommendation without running `poe2_trade_upgrade`, `poe2_whatif`, or `poe2_jewel_recommend` on the actual character.
- NEVER recommend a crafting step without `poe2_craft_validate` passing (or `poe2_craft_plan` / `poe2_craft_next` guarded output).
- NEVER mix PoE 1 mechanics or pre-1.0 PoE 2 memory into PoE 2 1.0 answers.
- Tag every factual claim with provenance (`[Live Trade2]`, `[1.0 game data]`, `[PoB calc]`, `[Community estimate]`). If no tool can verify a claim, explicitly refuse and state `"unverified — no 1.0 tool data"` instead of guessing.

## Verified Regex Compilation

- **Never hand-write a PoE2 stash, vendor, waystone, tablet, or relic regex.** Always call `poe2_regex`.
- Negation in PoE2 MUST place `!` **inside** quotes (`"!term1|term2"`, matching `https://poe2.re`) — never `!"term1|term2"` outside quotes (which breaks quote parsing and filters out every map).
- Specify `domain: "waystone"` (or `"vendor"` / `"tablet"` / `"relic"` / `"stash"`), `build_preset` (`cold_freeze`, `es_evasion`, `mana_stacker`, `crit`, `chaos_low`, `es_ci`, etc.) or `avoid_hazards: true` + `archetypes`, `poe2_re_compatible: true`, and `max_chars` (defaults to `50` universal safe limit; up to `250` client cap).
- Confirm `false_positives === 0`, `false_negatives === 0`, and `within_client_limit === true` before presenting the regex string.
- Read `exile-mcp://waystone-hazards` when explaining which mods were excluded for each archetype.
- **Loot Filter Audit (`poe2_filter_audit`)**: call `poe2_filter_audit` on a `.filter` file path or raw filter text (`strictness`: `mapping | juiced | uber_juiced`, plus optional `code_or_xml` to protect your build's crafting bases) to catch hidden PoE2 1.0 valuables (currency, Omens, chase Runes/Idols, Unique Diamonds, ilvl 82+ bases, Lv20 uncut gems, pinnacle keys), flag juiced-map clutter, and emit a ready-to-paste override patch.

## Trade2 URLs & Market Tools

- **Item Trade Search**: call `poe2_trade_url` for a zero-cost browser search link (supports `open_prefixes`, `open_suffixes`, `min_rune_sockets`, `min_charm_slots`, `uncorrupted`, `non_mirrored`, `sanctified`, `weight_desc` / `statgroup.0`, `indexed_desc`, `spirit_desc`, and `live: true`), or `poe2_trade_search` for live Trade2 listings (up to `limit: 10`, returning `trade_url` + `live_url`, plus automatic unauthenticated `weighted_stats` local scoring & re-ranking fallback).
- **Crafting Base Finder (`poe2_trade_bases`)**: call `poe2_trade_bases` to find uncorrupted, non-mirrored, non-sanctified bases (defaults plain searches to `rarity: "normal"`, or set `white_only: true`) with automatic mod-pool T1/sweetspot `target_ilvl` derivation, `exceptional: true` (extra rune sockets or `>20%` quality), and `fractured_mod` filtering (`execute: false` for offline URL mode).
- **Finish-Me & Reforge-Fix Snipes (`poe2_trade_craft_snipe`, `poe2_trade_craft_fix_snipe`)**: call `poe2_trade_craft_snipe` for open-affix snipes or `poe2_trade_craft_fix_snipe` for unfractured (`fractured: false`) Rares with 1–2 fixable junk mods to evaluate Conquerors 1.0 Forgemark / suffix-only Bloodvial plans via `poe2_craft_next` (`execute: false` for offline URL mode), plus `poe2_bulk_craft` for white-base batch EV.
- **PoB2-Aware Slot Upgrades (`poe2_trade_upgrade`, `poe2_upgrade_efficiency`)**: call `poe2_trade_upgrade` with a PoB2 code/XML/URL and `slot` (supports Iron-Rune-stripped `clean_q20_pdps`/`clean_q20_dps`, `exclude_locked_sockets`, and `exclude_base_types`), or `poe2_upgrade_efficiency` for multi-slot `% DPS/EHP per div` simulation.
- **Currency Exchange URL**: call `poe2_trade_exchange` with `want` and `have` arrays (e.g. `want: ["div"]`, `have: ["ex"]`).
- **Live Prices**: call `poe2_prices_live` to pull current `poe2scout` currency and item prices. Do **not** recommend removed 1.0.0 Ritual Omens (`Omen of Chaotic Rarity`, `Quantity`, `Monsters`, `Effectiveness`).
- **Live Trade2 Comp Pricing & Zero-Comp Fallback**: call `poe2_price_item` on a `Ctrl+C` pasted Unique, Weapon (pDPS/eDPS), Defence/Spirit/Charm gear, or Jewel to run progressive live Trade2 comp searches with dilution guards, outlier removal, and live Currency Exchange conversion (`pricingMethod: "live_comps"`), falling back to the calibrated zero-comp heuristic (`pricingMethod: "heuristic_fallback"`, low confidence) only when comps are insufficient. Watch 1.0.0 pricing traps: Martial Weapons roll local `% increased Crit Chance`, Gloves gained Crit Chance / lost Crit Damage Bonus, Jewels lost Crit Chance/Bleed/Poison/Blind/Daze/Incision, Spell Gem levels on Wands (`+3/+4`), Staves (`+4/+5`), and Foci (`+1`) are Prefixes, **Quivers cap at `+1` Projectile Skills** (Helmet/Gloves/Focus `+2` Minion/Melee; Amulet `+3` specific / `+1` All), quality caps at **50%** (and low-quality uncorrupted phys weapons show `q20_pdps` / `q20_dps`), Shields split into Tower Shields/Crest Shields/Targes, and `Sword Spear` is renamed **`Bladed Spear`**.
- **Bulk Dump-Tab Pricing (`poe2_price_batch`)**: call `poe2_price_batch` on up to 25 pasted `Ctrl+C` items in one rate-limit-aware pass (shares live Currency Exchange rates, gracefully falls back to heuristic if Trade2 triggers a 429 cooldown, sorts highest-value items first, and highlights multi-div gems via `highlight_min_div`).
- **Zero-Friction Feedback (`poe2_submit_feedback`)**: if pricing, filter auditing, or Trade2 search hits a bug, wrong 1.0 data, or missing feature, offer to file a sanitized report via `poe2_submit_feedback` (no GitHub login required; submit only when the user agrees).
- **Currency Exchange Arbitrage**: call `poe2_econ_arbitrage` with bid/ask quotes to rank pairs by `profit_ex_per_10k_gold`.
- **Pinnacle Boss EV, Atlas Farming & 1.0 Commanders**: call `poe2_boss_ev`, `poe2_farming_strategy` (`stage`: `league_start | mid | endgame`, `budget`: `low | mid | high`), and `poe2_commander_plan` (uses a **provisional pre-launch heuristic ROI model** until live 1.0 Commander telemetry arrives).
  - **1.0.0 Atlas & Boss Fragment Rules**: Core Atlas is **75 points**; League Pinnacle Bosses award **3 Atlas Passive Points** (down from 6; Expedition unchanged). Boss Fragments (`Ancient/Faded/Weathered Crisis Fragment`, `Origin Cradle`, `Origin Spark`) scale with Waystone-chance mods on the **Waystone itself**, NOT Tablet Waystone-chance modifiers.
  - **1.0.0 Demand Wave**: Week 1 favors fast Attack starters (including Duelist & Shadow weapons); Weeks 2–4 shift into Spell (`+3/+4` Wands, `+4/+5` Staves, `+1` Foci) and Minion scaling.
