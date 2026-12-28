---
description: Scan live YouTube creators, 1.0 build guides, Reddit, and optional local transcripts for PoE2 breakout hype, then verify against live poe.ninja meta, lv90ToAllRatio, PMI/Lift anomalies, and poe2scout prices.
argument-hint: [query] [transcript_dir]
---

Run a PoE2 breakout hype scan for: `$ARGUMENTS`

1. Call `poe2_hype_scan` (and `poe2_creator_pulse` / `poe2_build_guides`) with `query` and `transcript_dir` (if provided) to surface live YouTube creator velocity, 1.0 build guides, and Reddit breakout discussions.
2. Call `poe2_meta_live` to check live `poe.ninja` ascendancy shares, **`lv90ToAllRatio`** (level 90+ retention vs early bait), and **cross-entity PMI/Lift co-occurrence anomalies** (`unique`, `skill`, `support`, `keystone` pairs) to confirm whether real ladder adoption matches the chatter.
3. Call `poe2_prices_live` to check `poe2scout` currency and unique prices for supply spikes.
4. If any hyped build links a `pobb.in` or PoB2 code, audit it with `poe2_pob_audit` to flag inflated config checkboxes (`barrage_cooldown_inflation`, `darkness_rage_conflict`, `resist_inversion_anti_synergy`, `conditional_padding_support`, `sheet_dps_unreliable`) and report `dewatered_dps` as a **heuristic config-discounted boss DPS estimate** (not a full PoB boss simulation). Do not add `Runic Ward` on top of PoB2 EHP.
5. Cross-check 1.0 freshness against `skills/poe2-anti-hallucination/SKILL.md` and verify claimed bases/uniques/gems with `poe2_entity`. Note `poe2_commander_plan` uses a heuristic Commander ROI model rather than live drop telemetry; invoke non-core tools via `poe2_module` in core mode.
6. Attach Trade2 search links (`poe2_trade_url`, copied verbatim; never edit `?q=`) for key items and validate prose with `poe2_check_copy`.
