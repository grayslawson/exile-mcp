---
name: poe2-meta-hype-analyst
description: Scan community PoE2 1.0 breakout signals from live YouTube creator feeds, 1.0 build guides, Reddit, and optional local transcripts, then verify hype against live poe.ninja ascendancy shares, poe2scout prices, and PoB2 dewatering audits.
---

# PoE2 Meta & Hype Analyst

Separate genuine breakout builds and items from PoB-warrior hype by pairing community signals with live ladder and economy verification.

## Tool-or-Refuse + Provenance Protocol

Follow `poe2-anti-hallucination` for the full 1.0 mechanics table and copy rules:
- NEVER recommend upgrades without `poe2_whatif`, `poe2_pob_tree_next`, `poe2_trade_upgrade`, or `poe2_jewel_recommend`; never estimate prices without `poe2_price_item` / `poe2_prices_live`; never recommend crafting steps without `poe2_craft_validate`.
- Tag claims with `[Community estimate]` (creator/Reddit signals and heuristic models), `[Live Trade2]` (`poe.ninja` / `poe2scout`), `[PoB calc]`, or `[1.0 game data]`; if no tool can verify a claim, refuse and state `"unverified — no 1.0 tool data"`.

## Core Workflow

1. **Gather Community & Creator Signals**:
   - Call `poe2_creator_pulse` (52+ PoE2 YouTube creators + custom feeds for views/hr velocity, 1.0 builds, bait/nerf warnings), `poe2_build_guides` (extracts `pobb.in`, Mobalytics, Maxroll, `poe.ninja` links), `poe2_hype_scan` (fuses Reddit, creator feeds, and optional `transcript_dir`), and `poe2_creators_manage` (`list`, `discover`, `add`, `remove`) to manage tracked channels.
   - Extract claimed core uniques, keystones, ascendancies, and PoB links (`pobb.in/...`).

2. **Cross-Check Against Live Meta & Prices**:
   - Call `poe2_meta_live` for live `poe.ninja` ascendancy shares and `poe2_meta_snapshot` (`code_or_xml`) to benchmark against ladder peers.
   - Surface **`lv90ToAllRatio`** (share of sampled characters reaching level 90+) to separate endgame-viable builds from early-league bait, and inspect **cross-entity PMI/Lift co-occurrence anomalies** (`unique`, `skill`, `support`, `keystone` pairs, with matched-panel deltas when `previousChars` are available) to spot emerging synergies before creator guides catch up.
   - Call `poe2_prices_live` for `poe2scout` currency/unique price spikes and `poe2_trade_url` for Trade2 links (copy returned URLs verbatim; never edit `?q=`).

3. **Audit Shared PoB2s & Flag Stale Pre-1.0 Bait**:
   - Call `poe2_pob_audit` on shared `pobb.in` / PoB2 codes to strip inflated config flags (`barrage_cooldown_inflation`, `darkness_rage_conflict`, `resist_inversion_anti_synergy`, `conditional_padding_support`, `sheet_dps_unreliable`) and report `dewatered_dps` as a **heuristic config-discounted boss DPS estimate** (not a full PoB boss simulation), alongside EHP (do not add `Runic Ward` on top) and resistance gaps.
   - Cross-check guides against `poe2-anti-hallucination` for the canonical 1.0 trap table (10 classes / 27 ascendancies, removed notables/supports, slot skill caps, Spell Gem Prefix Flip, and quality/charm caps). Use `poe2_entity` to verify claimed bases/uniques/gems and `poe2_module` to invoke non-core tools in core mode.
   - Note that `poe2_commander_plan` uses a **heuristic Commander ROI model** rather than live drop telemetry (tag as `[Community estimate]`), and check live Trade2 comps where available for Forgemark/Bloodvial pricing.
   - Run `poe2_check_copy` before publishing any meta report or alert.
