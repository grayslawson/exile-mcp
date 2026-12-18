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
6. Enforce PoE2 1.0.0 crafting guardrails: never suggest removed PoE1 levers (Scouring, Alteration, Crafting Bench, Fossils, Harvest Reforge), Homogenising omens, or removed Ritual Omens (`Omen of Chaotic Rarity/Quantity/Monsters/Effectiveness`). Fracturing Orbs require **4+ fracturable (non-Desecrated) mods** (no pre-1.0 1-in-3 Desecrate trick; use `Omen of Light` to clear Desecrated mods). Spell Gem levels on Wands (`+3/+4`), Staves (`+4/+5`), and Foci (`+1`) are **Prefixes** (`Omen of Sinistral Exaltation`, not Dextral) with `more` damage prefixes. Hard Quality cap is **50%** (`Essence of the Breach` adds fractured `+20% max quality`); `Crystallisation` applies to Alloys; Fluxes do not duplicate mod types; the 3-to-1 bench is **`Forgemaster's Bench`**.
