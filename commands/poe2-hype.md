---
description: Scan live YouTube creators, 1.0 build guides, Reddit, and optional local transcripts for PoE2 breakout hype, then verify against live poe.ninja meta and poe2scout prices.
argument-hint: [query] [transcript_dir]
---

Run a PoE2 breakout hype scan for: `$ARGUMENTS`

1. Call `poe2_hype_scan` (and `poe2_creator_pulse` / `poe2_build_guides`) with `query` and `transcript_dir` (if provided) to surface live YouTube creator velocity, 1.0 build guides, and Reddit breakout discussions.
2. Call `poe2_meta_live` to check live `poe.ninja` ascendancy shares and verify whether real ladder adoption matches the chatter.
3. Call `poe2_prices_live` to check `poe2scout` currency and unique prices for supply spikes.
4. If any hyped build links a `pobb.in` or PoB2 code, audit it with `poe2_pob_audit` to flag inflated config checkboxes.
5. Attach Trade2 search links (`poe2_trade_url`) for key items and validate prose with `poe2_check_copy`.
