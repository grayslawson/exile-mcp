---
name: poe2-economy-regex
description: Compile verified 0-false-positive PoE2 stash, vendor, and waystone regexes, generate zero-rate-limit Trade2 search and Currency Exchange URLs, scan Currency Exchange arbitrage, and rank Pinnacle Boss EV and Atlas 1.0 farming strategies.
---

# PoE2 Economy, Trade2 & Verified Regexes

Use `exile-mcp` tools for all PoE2 search regexes, Trade2 links, live market pricing, Currency Exchange arbitrage, and Atlas/Boss EV calculations.

## Tool-or-Refuse + Provenance Protocol

Follow `poe2-anti-hallucination` for the full 1.0 mechanics table and player-natural copy rules:
- NEVER estimate prices without `poe2_price_item` / `poe2_price_batch` (live comps) or `poe2_prices_live`; never recommend upgrades without `poe2_trade_upgrade` / `poe2_whatif` / `poe2_jewel_recommend`, or crafting steps without `poe2_craft_validate`.
- Tag claims with `[Live Trade2]`, `[1.0 game data]`, `[PoB calc]`, or `[Community estimate]`; if no tool can verify a claim, refuse and state `"unverified — no 1.0 tool data"`.

## Verified Regex Compilation

- **Never hand-write a PoE2 stash, vendor, waystone, tablet, or relic regex.** Always call `poe2_regex`.
- Negation in PoE2 places `!` **inside** quotes (`"!term1|term2"`, matching `https://poe2.re` and `src/regex/compiler.ts`). Never emit `!"term1|term2"` outside quotes. Single-word state negation uses `!corr`.
- Specify `domain` (`"waystone"`, `"vendor"`, `"tablet"`, `"relic"`, `"stash"`), `build_preset` or `avoid_hazards: true` + `archetypes`, `poe2_re_compatible: true`, and `max_chars` (default `50` universal safe limit; up to `250` client cap).
- Confirm `false_positives === 0`, `false_negatives === 0`, and `within_client_limit === true`; read `exile-mcp://waystone-hazards` when explaining excluded mods.
- **Loot Filter Audit (`poe2_filter_audit`)**: pass `.filter` path or raw text (`strictness`: `mapping | juiced | uber_juiced`, optional `code_or_xml` to protect crafting bases). Surface `grammar_diagnostics` crash-traps (`poe1_only_condition`, `statement_after_continue`, `value_out_of_range`, `contradictory_condition`, `optional_sound_without_fallback`, `has_explicit_mod_space`, `removed_basetype_1_0`, `shadowed_rule`) and `Sanguar` base renames (`Crimson Copper` -> `Sanguar Resin`, `Crimson Leather` -> `Sanguar Thread`, `Crimson Silver` -> `Sanguar Oil`), catch hidden 1.0 valuables, flag clutter, and emit an override patch.

## Trade2 URLs, Pricing & Atlas 1.0 Tools

- **Trade Search & Bases**: `poe2_trade_url` defaults to `status: "securable"` (instant buyout listings) and accepts `open_prefixes`/`open_suffixes`, `min_rune_sockets`, `min_charm_slots`, `uncorrupted`, `non_mirrored`, `sanctified`, `live: true`. Copy returned `pathofexile.com/trade2` URLs verbatim; never retype, shorten, decode, or edit `?q=`. `poe2_trade_search` fetches live listings (up to `limit: 10`, with local `weighted_stats` re-ranking fallback). `poe2_trade_bases` defaults to `rarity: "normal"` / `white_only: true`, derives `target_ilvl`, and supports `exceptional: true` and `fractured_mod`.
- **Craft Snipes & Slot Upgrades**: `poe2_trade_craft_snipe` (open-affix snipes), `poe2_trade_craft_fix_snipe` (unfractured Rares with 1-2 fixable junk mods for Conquerors 1.0 Forgemarks/Bloodvials via `poe2_craft_next`), `poe2_bulk_craft` (white-base batch EV), `poe2_trade_upgrade` (PoB2-aware slot upgrades with Iron-Rune-stripped `clean_q20_pdps`/`clean_q20_dps` and `max_iron_rune_q20_pdps`), and `poe2_upgrade_efficiency` (`% DPS/EHP per div`).
- **Exchange & Live Market**: `poe2_trade_exchange` (`want`/`have` arrays), `poe2_prices_live` (`poe2scout` currency/item prices; never recommend removed Ritual Omens such as `Omen of Chaotic Rarity`, `Quantity`, `Monsters`, or `Effectiveness`), and `poe2_econ_arbitrage` (`profit_ex_per_10k_gold`).
- **Item & Bulk Pricing (`poe2_price_item`, `poe2_price_batch`)**: progressive live Trade2 comp searches (`pricingMethod: "live_comps"`) with heuristic fallback (`"heuristic_fallback"`), **20%-quality comp normalization** for weapon pDPS/defences, a price-fixer floor that drops listings below `0.35 * median` (capped at half the sample), and **`doubtFlags`** (`few_listings`, `scattered`, `below_looser`, `above_level_cap`) to surface thin or noisy markets. Never treat price-checked items as owned gear in `poe2_memory`. Supports up to 25 pasted `Ctrl+C` items in `poe2_price_batch` (`highlight_min_div`). See `poe2-anti-hallucination` for the canonical 1.0 trap table.
- **Post-Solver Timeless Jewel Searching (`Heroic Tragedy` & `Undying Hate`)**: Trade2 caps stat filters per query, so chunk solved seed lists into `any_stats` + `min_any_match: 1` batches using `explicit.stat_3418580811|21..28` leader lines (or CaptainLance's "at least K of N" bucket matching via `min_any_match: K`). Expect extreme price dispersion between dead seeds (floor price) and BIS seeds — never value or buy blind, verify the exact leader line + seed/Tribute count for the target socket (e.g. via `https://app.solvedexile.com`), and flag `Undying Hate` desecrated mod variance.
- **Discovery, Entities & Session Log**: use `poe2_module` (with `compact: true` on batch calls) to access non-core tools in core mode, `poe2_entity` for exact bundled bases/uniques/gems/mods (backed by offline `GameDB` at `data/gamedb-1.0.json.gz`), and `poe2_client_log` for read-only `Client.txt` session state. Companion browser tools: `https://exilemcp.com/regex/`, `/filter/`, `/war/`, and `/check/`.
- **Pinnacle Boss EV, Atlas & Commanders (`poe2_boss_ev`, `poe2_farming_strategy`, `poe2_commander_plan`)**: `poe2_commander_plan` uses a **heuristic Commander ROI model** calibrated on 1.0 rules rather than live drop telemetry (tag projections as `[Community estimate]`). Core Atlas is **75 points**; League Pinnacle Bosses grant **3 Atlas points** (Expedition unchanged).
- **Feedback (`poe2_submit_feedback`)**: offer a sanitized bug/gap report if a tool hits wrong 1.0 data (submit only when the user agrees).
