---
name: poe2-crafting-coach
description: Plan optimal Path of Exile 2 (1.0) item crafts, find item level sweetspots before mod-pool dilution, and coach mid-craft Ctrl+C items with exact MDP hit odds and bailout thresholds.
---

# PoE2 Crafting Coach

Use `exile-mcp` MCP tools to compute exact PoE2 mod-pool probabilities, Bellman SSP MDP crafting plans, and collateral-safe mid-craft moves. Never guess crafting odds or steps from memory.

## Tool-or-Refuse + Provenance Protocol

Follow `poe2-anti-hallucination` for the full 1.0 mechanics table and player-natural copy rules (`ex`, `div`, full game orb names when explaining mechanics, `poe2_check_copy` on user-facing guides):
- NEVER recommend a crafting step without `poe2_craft_validate` passing (or `poe2_craft_plan` / `poe2_craft_next` guarded output), or estimate prices without `poe2_price_item` / `poe2_prices_live`.
- Tag claims with `[1.0 game data]`, `[Live Trade2]`, `[PoB calc]`, or `[Community estimate]`; if no tool can verify a claim, refuse and state `"unverified — no 1.0 tool data"`.

## Core Workflow

1. **Pre-craft planning**:
   - Call `poe2_craft_sweetspot` first to check if a lower item level avoids mod-pool dilution before recommending ilvl 82+ bases.
   - Call `poe2_craft_plan` (`base`, `ilvl`, `targets`, optional `buy_exalted`) for the optimal MDP plan, `p10 / p50 / p80 / p95` cost quantiles in ex, `bailout_exalted`, and `CRAFT` / `BUY` / `BORDERLINE` verdict.
   - Call `poe2_trade_url` for base and finished comparison links.

2. **Mid-craft `Ctrl+C` coaching**:
   - Call `poe2_parse_item` on pasted tooltip text to confirm rarity, ilvl, fractured/desecrated lines, and quality.
   - Call `poe2_craft_next` to inspect open affixes, matched vs missing targets, collateral risk, and safe Omen/Exalt/Well of Souls/Whittling alternatives.
   - Call `poe2_craft_validate` before recommending any custom multi-step craft sequence, and `poe2_craft_odds` when comparing specific orbs (`exalt`, `exalt_greater`, `exalt_perfect`, `chaos_greater`, `chaos_perfect`) or Omens (`sinistral_exaltation`, `dextral_exaltation`, `greater_exaltation`, `sinistral_annulment`, `dextral_annulment`).

## Crafting-Specific 1.0.0 Guardrails

See `poe2-anti-hallucination` for the full PoE1/pre-1.0 trap table (T1 = best; no Scouring, Alteration, Bench, Fossils, Harvest, Homogenising, or removed Ritual Omens; weapon local `% increased Crit Chance`; Gloves Crit Chance / no Crit Damage Bonus; Jewel removals). Crafting-critical rules:
- **Tiered orb floors**: Greater Transmute/Aug min mod lvl `44`, Perfect `70`; Greater Regal/Chaos/Exalt min mod lvl `35`, Perfect `50`.
- **Fracturing & Well of Souls**: Fracturing Orb requires **4+ fracturable (non-Desecrated) mods** (25% at 4; Desecrated mods cannot fracture). Desecrated mods unveil with **3 choices at the Well of Souls** (`Omen of Abyssal Echoes` rerolls); clear junk Desecrated mods safely with `Omen of Light` + `Orb of Annulment`. Use **Sinistral/Dextral Annulment** for side-targeted `Orb of Annulment` vs **Erasure** for side-targeted `Chaos Orb` removal.
- **Spell Gem Prefix Flip & Caps**: `+Level of Spell Skills` on Staves (`+4/+5`), Wands (`+3/+4`), and Foci (`+1` all / `+2` Minion) are **Prefixes** (`Omen of Sinistral Exaltation` or `Sinistral Crystallisation`, NOT Dextral); Spell Damage prefixes grant `more` damage. **Quivers cap at `+1` to Level of all Projectile Skills** (see `poe2-anti-hallucination` for all slot caps).
- **Quality, Alloys & Fluxes**: Hard Quality cap is **50%** (`Essence of the Breach` adds fractured `+20% max quality`). `Sinistral/Dextral Crystallisation` applies to **Alloys** as well as Essences; Fluxes transform 1 mod without duplicating mod types.
- **Benches, Forgemarks, Bloodvials & Runes**: 3-to-1 bench is **`Forgemaster's Bench`**. Conquerors 1.0 **Varric's Reforging Bench** uses **12 Forgemarks** (`Crimson` up to ilvl 35/64, `Sanguine/Incurable/Auric` mod floor 35, `Sovereign/Undying/Eternal` mod floor 50) and **4 suffix-only Bloodvials** (`Komaki`, `Eldra`, `Rithva`, `Sevira`, ilvl 65+) once per unfractured Rare to replace junk mods with Fractured modifiers (Desecrated mods cannot be fractured). `Serle's Triumph` (`isSocketBound: true`, `limit: 1`) grants `+1 Suffix Modifier allowed`; `Astrid's Creativity` (`isSocketBound: true`, `limit: 1`) grants `Can have 1 additional Crafted Modifier`. Use `poe2_trade_craft_fix_snipe` for fixable rares and `poe2_bulk_craft` for white-base (`rarity: "normal"`) Essence batch EV.
