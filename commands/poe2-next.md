---
description: Advise the safest next crafting move on a pasted Ctrl+C PoE2 item tooltip with open slot tracking and sunk-cost bailout.
argument-hint: <targets> (and paste Ctrl+C item tooltip)
---

Advise the next mid-craft step for: `$ARGUMENTS`

1. Call `poe2_parse_item` on the user's pasted `Ctrl+C` PoE2 item tooltip to verify rarity, item level, fractured/desecrated mods, and existing affixes.
2. Call `poe2_craft_next` with `item_text`, `targets`, and optional `buy_exalted`.
3. If comparing specific orb/omen alternatives (e.g. Greater Exalted Orb, Perfect Exalted Orb, Omen of Sinistral/Dextral Exaltation, Omen of Whittling), verify exact conditional probabilities with `poe2_craft_odds`.
4. Output open prefixes/suffixes, matched vs missing targets, recommended next move, collateral risk, and bailout threshold in ex.
