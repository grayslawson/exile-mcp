---
description: Scan live YouTube creators, 1.0 build guides, Reddit, and optional local transcripts for PoE2 breakout hype, then verify against live poe.ninja meta and poe2scout prices.
argument-hint: [query] [transcript_dir]
---

Run a PoE2 breakout hype scan for: `$ARGUMENTS`

1. Call `poe2_hype_scan` (and `poe2_creator_pulse` / `poe2_build_guides`) with `query` and `transcript_dir` (if provided) to surface live YouTube creator velocity, 1.0 build guides, and Reddit breakout discussions.
2. Call `poe2_meta_live` to check live `poe.ninja` ascendancy shares and verify whether real ladder adoption matches the chatter.
3. Call `poe2_prices_live` to check `poe2scout` currency and unique prices for supply spikes.
4. If any hyped build links a `pobb.in` or PoB2 code, audit it with `poe2_pob_audit` to flag inflated config checkboxes and report `dewatered_dps` as a **heuristic config-discounted boss DPS estimate** (not a full PoB boss simulation).
5. Enforce 1.0.0 freshness & sanity checks: **10 classes / 27 ascendancies** (including **Duelist**: `Knight`, `Master at Arms`; **Shadow**: `Assassin`, `Infiltrator`; Acolyte of Chayula's **`Herald of the Dreamer`**), removed pre-1.0 notables (`Gore Spike`, `Bringer of Flame`, `Inner Turmoil`) and `Volatility`/`Ballistics`/`Rapid Attacks III`, Witch Hunter `Sorcery Ward` 5,000 cap, **50% quality cap**, **6 Charm slots**, `Bladed Spear` (not `Sword Spear`), Tower/Crest/Targe shields, Spell Gem Prefix Flip (`+3/+4` Wands, `+4/+5` Staves, `+1` Foci), and note `poe2_commander_plan` uses a heuristic Commander ROI model rather than live drop telemetry.
6. Attach Trade2 search links (`poe2_trade_url`) for key items and validate prose with `poe2_check_copy`.
