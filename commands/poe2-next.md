---
description: Advise the safest next crafting move on a pasted Ctrl+C PoE2 item tooltip with open slot tracking, 3-to-1 recovery, and active craft ledger updates.
argument-hint: <targets> (and paste Ctrl+C item tooltip)
---

Advise the next mid-craft step for: `$ARGUMENTS`

1. Check `poe2_memory({ action: "get" })` (or `exile-mcp://memory/context`) for matching active crafts, sunk spend, and bailout threshold; switch via `switch_character` if the user mentions an alt.
2. Call `poe2_parse_item` on the user's pasted `Ctrl+C` PoE2 item tooltip (strips `\u200B` zero-width characters and normalizes thousands/decimal commas) to verify rarity, item level, fractured/desecrated mods, and existing affixes.
3. Call `poe2_craft_next` (`item_text`, `targets`, optional `buy_exalted`) for EV, bailout, and 3-to-1 Reforging Bench recovery on bricked bases, or `poe2_craft_coach` for rules-validated step-by-step coaching with Greater vs Perfect Exalted Orb comparisons.
4. If comparing specific orb/omen alternatives (Greater/Perfect Exalted Orb, Sinistral/Dextral Exaltation, Annulment vs Erasure, Crystallisation, Whittling, Abyssal Echoes, Omen of Light), verify exact conditional probabilities with `poe2_craft_odds`, exact mod tiers with `poe2_entity`, and validate custom sequences with `poe2_craft_validate`.
5. Output open prefixes/suffixes, matched vs missing targets, recommended next move, collateral risk, and bailout threshold in ex. Update spend/status with `poe2_memory({ action: "record_craft", ... })` when the player reports rolling results. Never log price-checked items as owned gear.
6. Follow `skills/poe2-anti-hallucination/SKILL.md` for the canonical 1.0 trap table (Fracturing 4+ mods, Prefix Flip, 50% quality cap, removed orbs/omens, Alloys/Fluxes, Forgemarks/Bloodvials). In core mode, invoke non-core tools via `poe2_module`. Companion browser calculators: `https://exilemcp.com/craft/`, `/bench/`, and `/check/`.
