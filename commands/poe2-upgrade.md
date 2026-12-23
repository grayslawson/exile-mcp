---
description: Generate a Pareto-optimal multi-slot PoB2 upgrade roadmap across 0.5 div, 2 div, 10 div, and 50+ div budget tiers with Trade2 links.
argument-hint: <pobb.in URL | PoB2 code | XML>
---

Build a budget-tiered PoE2 upgrade roadmap for: `$ARGUMENTS`

1. Call `poe2_pob_audit` on the provided PoB2 code, XML, `pobb.in`/`poe.ninja` link, or local `.pob`/`.xml` file to establish baseline DPS (noting `dewatered_dps` is a **heuristic config-discounted boss DPS estimate**, not a full PoB boss sim), EHP, resistances, and bottlenecks.
2. Call `poe2_pob_fix_gaps` (for resistance and Str/Dex/Int deficits) and `poe2_pob_spirit` (pass `code_or_xml` for build-aware Spirit solving) to identify cheap socket/Spirit wins.
3. Call `poe2_pob_roadmap` (passing the build or baseline + candidate slot upgrades) alongside `poe2_whatif` / `poe2_jewel_recommend` / `poe2_rune_compare` to produce Pareto-optimal bundles across the 4 tiers: `0.5 div`, `2 div`, `10 div`, and `50+ div`, and optionally `poe2_meta_snapshot` (`code_or_xml`) to benchmark against `poe.ninja` peers.
4. Call `poe2_trade_url` for the highest-impact gear slots (verify exact bundled bases/uniques with `poe2_entity` and follow `skills/poe2-anti-hallucination/SKILL.md` for canonical 1.0 gear caps/traps; invoke non-core tools via `poe2_module` in core mode).
5. Check final copy with `poe2_check_copy` so prices read cleanly in `ex` and `div`.
