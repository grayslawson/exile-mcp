---
description: Plan an optimal PoE2 craft with ilvl sweetspot, MDP expected cost quantiles, bailout threshold, active craft logging, and Trade2 buy-vs-craft verdict.
argument-hint: <base> <ilvl> <targets> [buy_exalted]
---

Plan a Path of Exile 2 (1.0.1) craft for: `$ARGUMENTS`

1. Check `poe2_memory({ action: "get" })` (or `exile-mcp://memory/context`) for active crafts, character budget, and bailout caps; switch via `switch_character` if the user mentions an alt.
2. Parse the base/item class, item level (default `82` if omitted), comma-separated target mods, and optional comparable buy price in ex.
3. Call `poe2_craft_sweetspot` first to check whether a lower item level avoids mod-pool dilution.
4. Call `poe2_craft_plan` to solve the Bellman SSP MDP and Monte Carlo quantiles (`p10`, `p50`, `p80`, `p95`), `bailout_exalted`, 3-to-1 Reforging Bench recovery (`3 bricked bases -> 1 fresh base`), and `CRAFT` / `BUY` / `BORDERLINE` verdict (every step is validated via `poe2_craft_validate`; Well of Souls 3-choice unveiling, `Omen of Abyssal Echoes`, `Omen of Light`, and side-targeted `Sinistral/Dextral Annulment` vs `Erasure` are enforced; Conquerors Castle Treasury Reforging `Forgemark`/`Bloodvial` options fall back to heuristic pricing when live Trade2 comps are sparse).
5. Call `poe2_trade_url` (defaults to `status: "securable"`) for base and finished comparison links. Copy returned URLs verbatim; never edit `?q=`.
6. When the user commits to rolling, log the craft and bailout in `poe2_memory({ action: "record_craft", base, ilvl, target_mods, spent_div, bailout_div })`. Present recovery branches (`onHit`, `onMiss`, bailout) using player-natural PoE2 copy (`ex`, `div`, `Orb of Annulment`).
7. Follow `skills/poe2-anti-hallucination/SKILL.md` and verify exact base/mod-tier data with `poe2_entity` (backed by offline `GameDB` at `data/gamedb-1.0.json.gz`). Never recommend removed orbs (including Regret, Chromatic, Blessed Orb) or unvalidated steps; in core mode, invoke non-core tools via `poe2_module`. Companion browser calculators: `https://exilemcp.com/craft/`, `/bench/`, and `/check/`.
