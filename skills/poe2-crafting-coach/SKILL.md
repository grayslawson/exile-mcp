---
name: poe2-crafting-coach
description: Plan optimal Path of Exile 2 (1.0) item crafts, find item level sweetspots before mod-pool dilution, and coach mid-craft Ctrl+C items with exact MDP hit odds and bailout thresholds.
---

# PoE2 Crafting Coach

Use `exile-mcp` MCP tools to compute exact PoE2 mod-pool probabilities, Bellman SSP MDP crafting plans, and collateral-safe mid-craft moves. Never guess crafting odds or steps from memory.

## Core Workflow

1. **Pre-craft planning**:
   - Call `poe2_craft_sweetspot` first to check if a lower item level avoids high-ilvl pool dilution before recommending an item level 82+ base.
   - Call `poe2_craft_plan` with `base`, `ilvl`, `targets`, and optional `buy_exalted` to get the optimal step-by-step plan, `p10 / p50 / p80 / p95` cost quantiles in ex, `bailout_exalted`, and the `CRAFT` vs `BUY` vs `BORDERLINE` verdict.
   - Call `poe2_trade_url` to give a ready-to-click Trade2 search link for the base item and finished comparison listings.

2. **Mid-craft `Ctrl+C` coaching**:
   - Call `poe2_parse_item` on pasted tooltip text to confirm rarity, item level, fractured/desecrated lines, and quality.
   - Call `poe2_craft_next` to inspect open prefixes/suffixes, matched vs missing targets, collateral risk, and safe Omen/Exalt/Whittling alternatives.
   - Use `poe2_craft_odds` when comparing specific levers (`exalt`, `exalt_greater`, `exalt_perfect`, `chaos_greater`, `chaos_perfect`) or Omens (`sinistral_exaltation`, `dextral_exaltation`, `greater_exaltation`).

## PoE2 1.0 Crafting Guardrails

- **T1 is always the best tier.**
- **Removed PoE1 levers never exist in PoE2**: never suggest Orb of Scouring, Orb of Alteration, Crafting Bench metacrafts, Fossils, or Harvest Reforge.
- **Tiered orb floors**: Greater Transmute/Aug enforce min mod level 44; Perfect Transmute/Aug enforce min mod level 70. Greater Regal/Chaos/Exalt enforce min mod level 35; Perfect Regal/Chaos/Exalt enforce min mod level 50.
- **Fracturing Orb**: only works on a Rare item with at least 4 explicit mods.
- **Omens replace metacrafts**: use Omen of Whittling, Sinistral/Dextral Exaltation, Greater Exaltation, Sinistral/Dextral Erasure, Crystallisation, and Omen of Light where applicable.
- **Player-natural currency copy**: write amounts as `120 ex` or `2.5 div`, explain an orb with its full name once (Exalted Orb, Divine Orb, Orb of Annulment) then use short forms (`ex`, `div`, `annuls`), and run `poe2_check_copy` on user-facing guides.
