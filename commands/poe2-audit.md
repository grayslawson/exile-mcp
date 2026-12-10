---
description: Run a Pinnacle Boss dewatering audit, legal support gem sweep, Spirit knapsack, and Rune socket fix on a PoB2 code, XML, or pobb.in link.
argument-hint: <pobb.in URL | PoB2 code | XML>
---

Audit the PoB2 build provided in: `$ARGUMENTS`

1. Call `poe2_pob_audit` (accepts raw PoB2 export codes, XML, or `https://pobb.in/...` links directly).
2. Report sheet DPS vs `dewatered_dps`, every detected PoB-warrior inflation flag, and the top-5 bottlenecks.
3. Call `poe2_pob_supports` to check for PoE2 1-copy-per-character support gem conflicts and rank legal Tier 1–5 + Lineage upgrades.
4. Call `poe2_pob_fix_gaps` using the audited Fire/Cold/Lightning/Chaos resistances to solve minimal Rune & Soul Core socket fixes.
5. Call `poe2_pob_spirit` with the build's Spirit pool to verify optimal reservations and the next Spirit breakpoint.
