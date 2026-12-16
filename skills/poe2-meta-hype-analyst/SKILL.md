---
name: poe2-meta-hype-analyst
description: Scan community PoE2 1.0 breakout signals from live YouTube creator feeds, 1.0 build guides, Reddit, and optional local transcripts, then verify hype against live poe.ninja ascendancy shares, poe2scout prices, and PoB2 dewatering audits.
---

# PoE2 Meta & Hype Analyst

Separate genuine breakout builds and items from PoB-warrior hype by pairing community signals with live ladder and economy verification.

## Tool-or-Refuse + Provenance Protocol (Non-Negotiable)

- NEVER give a DPS, EHP, passive tree, gear, or jewel upgrade recommendation without running `poe2_whatif`, `poe2_pob_tree_next`, `poe2_trade_upgrade`, or `poe2_jewel_recommend` on the actual character.
- NEVER estimate an item price without `poe2_price_item` (live comps) or `poe2_prices_live`.
- NEVER recommend a crafting step without `poe2_craft_validate` passing (or `poe2_craft_plan` / `poe2_craft_next` guarded output).
- NEVER mix PoE 1 mechanics or pre-1.0 PoE 2 memory into PoE 2 1.0 answers.
- Tag every factual claim with provenance (`[Community estimate]` for creator/Reddit signals, `[Live Trade2]` for `poe.ninja` / `poe2scout`, `[PoB calc]`, `[1.0 game data]`). If no tool can verify a claim, explicitly refuse and state `"unverified — no 1.0 tool data"` instead of guessing.

## Core Workflow

1. **Gather Community & Creator Signals**:
   - Call `poe2_creator_pulse` to live-scan 52+ verified PoE2 YouTube creators (plus any custom channels/RSS feeds) for views/hr breakout velocity, 1.0 builds, and bait/nerf warnings.
   - Call `poe2_build_guides` to extract live 1.0 `pobb.in`, Mobalytics, Maxroll, and `poe.ninja` build guide links directly from recent creator videos.
   - Call `poe2_hype_scan` with `query` (skill, unique, or ascendancy) to fuse Reddit PoE2 chatter, live creator feeds, and optional local `transcript_dir`.
   - Call `poe2_creators_manage` (`list`, `discover`, `add`, `remove`) whenever the user wants to find untracked 1.0 creators or add/remove their own YouTube channels or RSS feeds.
   - Extract the claimed core uniques, keystones, ascendancies, and any PoB links (`pobb.in/...`).

2. **Cross-Check Against Live Meta & Prices**:
   - Call `poe2_meta_live` to inspect live `poe.ninja` ascendancy shares and check whether ladder adoption matches the narrative, and `poe2_meta_snapshot` (supporting `code_or_xml` comparison) to benchmark a build directly against cached/live ladder peers.
   - Call `poe2_prices_live` to check live `poe2scout` currency/unique pricing for price spikes or supply squeezes.
   - Call `poe2_trade_url` to build instant Trade2 search links for the highlighted uniques or crafting bases.

3. **Audit Any Shared PoB2 & Enforce 1.0.0 Freshness**:
   - When a hyped guide includes a `pobb.in` URL or PoB2 code, call `poe2_pob_audit` to strip inflated config checkboxes (non-boss target, Shock > 20%, fake charges) and report real `dewatered_dps` as a **heuristic config-discounted boss DPS estimate** (not a full PoB boss simulation), alongside EHP and resistance gaps.
   - Flag stale pre-1.0 bait: **10 classes / 27 ascendancies** (adding **Duelist**: `Knight`, `Master at Arms`; **Shadow**: `Assassin`, `Infiltrator`), Acolyte of Chayula's **`Herald of the Dreamer`** (`Inner Turmoil` removed), Blood Mage (`Gore Spike` removed), Infernalist (`Bringer of Flame` / `Grinning Immolation` / `Seething Body` removed; Beidat 33%), Witch Hunter (`Sorcery Ward` capped at 5,000), removed **Volatility**, **50% quality cap**, **6 Charm slots**, `Bladed Spear` (not `Sword Spear`), Tower/Crest/Targe shield split, Spell Gem Prefix Flip (`+3/+4` Wands, `+4/+5` Staves, `+1` Foci), and removed Jewel Crit Chance / Gloves Crit Damage Bonus.
   - Treat Commander/Treasury ROI projections (`poe2_commander_plan`, `Forgemark`/`Bloodvial` placeholders) as **provisional pre-launch heuristics** until live 1.0 data lands.
   - Run `poe2_check_copy` before publishing any meta report or alert.
