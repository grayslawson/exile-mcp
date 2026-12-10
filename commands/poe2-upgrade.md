---
description: Generate a Pareto-optimal multi-slot PoB2 upgrade roadmap across 0.5 div, 2 div, 10 div, and 50+ div budget tiers with Trade2 links.
argument-hint: <pobb.in URL | PoB2 code | XML>
---

Build a budget-tiered PoE2 upgrade roadmap for: `$ARGUMENTS`

1. Call `poe2_pob_audit` on the provided PoB2 code, XML, or `pobb.in` link to establish baseline DPS, EHP, resistances, and bottlenecks.
2. Call `poe2_pob_fix_gaps` and `poe2_pob_spirit` to identify cheap socket/Spirit wins.
3. Call `poe2_pob_roadmap` (passing the build or baseline + candidate slot upgrades) to produce Pareto-optimal bundles across the 4 tiers: `0.5 div`, `2 div`, `10 div`, and `50+ div`.
4. Call `poe2_trade_url` for the highest-impact gear slots so every recommended upgrade includes a direct Trade2 search link.
5. Check final copy with `poe2_check_copy` so prices read cleanly in `ex` and `div`.
