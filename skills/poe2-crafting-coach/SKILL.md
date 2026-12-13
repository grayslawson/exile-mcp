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

## PoE2 1.0.0 Crafting Guardrails

- **T1 is always the best tier.**
- **Removed PoE1 & pre-1.0 levers never exist in PoE2 1.0.0**: never suggest Orb of Scouring, Orb of Alteration, Crafting Bench metacrafts, Fossils, Harvest Reforge, removed Homogenising omens, or removed Ritual Omens (`Omen of Chaotic Rarity`, `Quantity`, `Monsters`, `Effectiveness`).
- **Tiered orb floors**: Greater Transmute/Aug enforce min mod level 44; Perfect Transmute/Aug enforce min mod level 70. Greater Regal/Chaos/Exalt enforce min mod level 35; Perfect Regal/Chaos/Exalt enforce min mod level 50.
- **Fracturing Orb (4+ fracturable rule)**: requires a Rare item with at least **4 fracturable (non-Desecrated) mods** — Desecrated mods cannot be fractured and do **not** count toward the 4 (the pre-1.0 1-in-3 unrevealed-Desecrate trick no longer works; 25% at 4 mods). Use `Omen of Light + Orb of Annulment` to safely clear junk Desecrated mods.
- **Spell Gem Level Prefix Flip & Slot Skill Caps**: `+Level of Spell Skills` on Staves (`+4` all / `+5` specific), Wands (`+3` all / `+4` specific), and Foci (`+1` all, `+2` Minion) are **Prefixes** in 1.0.0 — use `Omen of Sinistral Exaltation` or `Omen of Sinistral Crystallisation` (NOT Dextral), and note spell/elemental damage prefixes grant `more` damage. **Quivers cap at `+1` to Level of all Projectile Skills** (not `+2`), Helmets cap at `+2` Minion Skills, Gloves cap at `+2` Melee Skills, Amulets cap at `+3` specific (`+1` All Skills), Bows/Spears/Sceptres/Traps/1H Martial `+4`, and Crossbows/2H Martial `+5`.
- **Quality Cap, Alloys & Fluxes**: hard item Quality cap is **50%** (`Essence of the Breach` adds `+20% to Maximum Quality` as a Fractured mod). `Omen of Sinistral/Dextral Crystallisation` applies to **Alloys** as well as Essences (Celestial Alloy grants Crit Chance on Martial Weapons; Swift Alloy lost Belt Flask Charges/sec). Chilling/Blazing/Crackling/Void **Fluxes** transform 1 random mod without creating duplicate mod types.
- **1.0.0 Mod Pool Removals (Gloves, Jewels, Weapons)**: Martial Weapons roll local `% increased Critical Hit Chance` (not flat `+%`). Gloves gained Crit Chance and lost Critical Damage Bonus. Jewels lost Crit Chance, Bleeding/Poison on hit, Blind, Daze, Incision, and weapon-specific Attack Speed/Crit Damage.
- **Omens, Reforging & Benches**: use `Omen of Whittling`, `Sinistral/Dextral Exaltation`, `Greater Exaltation`, `Sinistral/Dextral Erasure`, `Crystallisation`, `Catalysing Exaltation`, and `Omen of Light`. Note the 3-to-1 bench is **`Forgemaster's Bench`**, while Conquerors 1.0 Castle Treasury Reforging replaces unwanted mods with locked random fractured mods (`Forgemark` / `Bloodvial` are provisional pre-launch placeholders until live 1.0 game data lands).
- **Player-natural currency copy**: write amounts as `120 ex` or `2.5 div`, explain an orb with its full name once (`Exalted Orb`, `Divine Orb`, `Orb of Annulment`) then use short forms (`ex`, `div`, `annuls`), and run `poe2_check_copy` on user-facing guides.
