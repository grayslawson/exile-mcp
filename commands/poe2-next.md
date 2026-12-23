---
description: Advise the safest next crafting move on a pasted Ctrl+C PoE2 item tooltip with open slot tracking and sunk-cost bailout.
argument-hint: <targets> (and paste Ctrl+C item tooltip)
---

Advise the next mid-craft step for: `$ARGUMENTS`

1. Call `poe2_parse_item` on the user's pasted `Ctrl+C` PoE2 item tooltip to verify rarity, item level, fractured/desecrated mods, and existing affixes.
2. Call `poe2_craft_next` (`item_text`, `targets`, optional `buy_exalted`) for EV/bailout, or `poe2_craft_coach` for rules-validated step-by-step coaching with Greater vs Perfect Exalted Orb comparisons.
3. If comparing specific orb/omen alternatives (e.g. Greater/Perfect Exalted Orb, Sinistral/Dextral Exaltation, Annulment vs Erasure, Crystallisation, Whittling, Abyssal Echoes, Omen of Light), verify exact conditional probabilities with `poe2_craft_odds`, exact mod tiers with `poe2_entity`, and validate custom sequences with `poe2_craft_validate`.
4. Output open prefixes/suffixes, matched vs missing targets, recommended next move, collateral risk, and bailout threshold in ex.
5. Follow `skills/poe2-anti-hallucination/SKILL.md` for the canonical 1.0 trap table (Fracturing 4+ mods, Prefix Flip, 50% quality cap, removed orbs/omens, Alloys/Fluxes, Forgemarks/Bloodvials). In core mode, invoke non-core tools via `poe2_module`.
