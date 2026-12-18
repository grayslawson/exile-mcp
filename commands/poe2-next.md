---
description: Advise the safest next crafting move on a pasted Ctrl+C PoE2 item tooltip with open slot tracking and sunk-cost bailout.
argument-hint: <targets> (and paste Ctrl+C item tooltip)
---

Advise the next mid-craft step for: `$ARGUMENTS`

1. Call `poe2_parse_item` on the user's pasted `Ctrl+C` PoE2 item tooltip to verify rarity, item level, fractured/desecrated mods, and existing affixes.
2. Call `poe2_craft_next` with `item_text`, `targets`, and optional `buy_exalted`.
3. If comparing specific orb/omen alternatives (e.g. Greater Exalted Orb, Perfect Exalted Orb, Omen of Sinistral/Dextral Exaltation, Omen of Sinistral/Dextral Annulment vs Erasure, Omen of Sinistral/Dextral Crystallisation, Omen of Whittling, Omen of Abyssal Echoes, Omen of Light), verify exact conditional probabilities with `poe2_craft_odds` and validate custom sequences with `poe2_craft_validate`.
4. Output open prefixes/suffixes, matched vs missing targets, recommended next move, collateral risk, and bailout threshold in ex.
5. Enforce 1.0.0 mid-craft rules: **Fracturing Orb** requires **4+ fracturable (non-Desecrated) mods** (no pre-1.0 1-in-3 Desecrate trick; use `Omen of Light + Orb of Annulment` to clear junk Desecrated mods); `+Spell` gem levels on Wands (`+3/+4`), Staves (`+4/+5`), and Foci (`+1`) are **Prefixes** (use `Omen of Sinistral Exaltation`, never Dextral); Quality caps at **50%** (`Essence of the Breach` adds fractured `+20% max quality`); `Crystallisation` works with Alloys; Fluxes never duplicate mod types; Gloves have no Crit Damage Bonus and Jewels have no Crit Chance/Bleed/Poison/Blind/Daze/Incision; and `Forgemark`/`Bloodvial` Castle Treasury Reforging options fall back to heuristic pricing when live Trade2 comps are sparse.
