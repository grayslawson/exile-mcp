---
description: Plan an optimal PoE2 craft with ilvl sweetspot, MDP expected cost quantiles, bailout threshold, and Trade2 buy-vs-craft verdict.
argument-hint: <base> <ilvl> <targets> [buy_exalted]
---

Plan a Path of Exile 2 (1.0) craft for: `$ARGUMENTS`

1. Parse the base/item class, item level (default `82` if omitted), comma-separated target mods, and optional comparable buy price in ex.
2. Call `poe2_craft_sweetspot` first to check whether a lower item level avoids mod-pool dilution.
3. Call `poe2_craft_plan` to solve the Bellman SSP MDP and Monte Carlo quantiles (`p10`, `p50`, `p80`, `p95`), `bailout_exalted`, and `CRAFT` / `BUY` / `BORDERLINE` verdict (every step is validated via `poe2_craft_validate`; Well of Souls 3-choice unveiling, `Omen of Abyssal Echoes`, `Omen of Light`, and side-targeted `Sinistral/Dextral Annulment` vs `Erasure` are enforced; Conquerors Castle Treasury Reforging `Forgemark`/`Bloodvial` options fall back to heuristic pricing when live Trade2 comps are sparse).
4. Call `poe2_trade_url` to provide ready-to-open Trade2 search links for the base item and finished comp.
5. Present the step-by-step plan clearly with recovery branches (`onHit`, `onMiss`, bailout) using player-natural PoE2 copy (`ex`, `div`, `Orb of Annulment`).
6. Follow `skills/poe2-anti-hallucination/SKILL.md` (canonical 1.0 trap table) and verify exact base/mod-tier data with `poe2_entity`. Never recommend removed orbs (including Regret, Chromatic, Blessed Orb) or unvalidated steps; in core mode, invoke non-core tools via `poe2_module`.
