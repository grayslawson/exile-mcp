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

1. **Pre-craft planning & active craft ledger**:
   - Check `poe2_memory({ action: "get" })` (or `exile-mcp://memory/context`) for active crafts, character budget, and bailout limits; switch characters via `switch_character` if the user mentions an alt.
   - Call `poe2_craft_sweetspot` first to check if a lower item level avoids mod-pool dilution before recommending ilvl 82+ bases.
   - Call `poe2_craft_plan` (`base`, `ilvl`, `targets`, optional `buy_exalted`) for the optimal MDP plan, `p10 / p50 / p80 / p95` cost quantiles in ex, `bailout_exalted`, 3-to-1 Reforging Bench recovery (`3 bricked bases -> 1 fresh base` net base cost), and `CRAFT` / `BUY` / `BORDERLINE` verdict.
   - Call `poe2_trade_url` for base and finished comparison links, and copy returned URLs verbatim (never edit `?q=`).
   - Record an active craft via `poe2_memory({ action: "record_craft", base, ilvl, target_mods, spent_div, bailout_div })` when the player starts crafting; update `add_spent_div` / `status` as they roll.

2. **Mid-craft `Ctrl+C` coaching**:
   - Call `poe2_parse_item` on pasted tooltip text (automatically strips `\u200B` zero-width characters and normalizes thousands/decimal commas such as `1,234` and `1,29`) to confirm rarity, ilvl, fractured/desecrated lines, and quality.
   - Call `poe2_craft_next` for open affixes, matched vs missing targets, collateral risk, and bailout EV, or `poe2_craft_coach` for step-by-step rules-validated coaching with Greater vs Perfect Exalted Orb odds comparisons.
   - When evaluating sunk-cost bailouts, factor in **3-to-1 Reforging Bench** recovery on bricked bases (enabled by default in recovery math) before recommending scrapping or buying finished gear.
   - Call `poe2_entity` to verify exact bundled base/mod-tier data, `poe2_craft_validate` before recommending any custom multi-step craft sequence, and `poe2_craft_odds` when comparing specific orbs (`exalt`, `exalt_greater`, `exalt_perfect`, `chaos_greater`, `chaos_perfect`) or Omens (`sinistral_exaltation`, `dextral_exaltation`, `greater_exaltation`, `sinistral_annulment`, `dextral_annulment`). In core mode, access non-core tools via `poe2_module`.

## Crafting-Specific 1.0.0 Guardrails

Canonical PoE1/pre-1.0 trap table (removed orbs including Regret/Chromatic/Blessed, Fracturing 4+ mods, Spell Gem Prefix Flip, slot skill caps, 50% quality cap, Alloys/Fluxes, Forgemarks/Bloodvials, and socket-bound runes) lives in `poe2-anti-hallucination` (`skills/poe2-anti-hallucination/SKILL.md` / `exile-mcp://rules/anti-hallucination`). Always verify steps through `poe2_craft_validate` or `poe2_craft_coach` rather than recalling rules from memory. When users ask for crafting guides, include the matching interactive **exilemcp.com** field manual link returned in `website_guide` (or the hub `https://exilemcp.com/crafting/`). Offline mod, anoint, and rename lookups draw from `GameDB` (`data/gamedb-1.0.json.gz`); companion browser tools live at `https://exilemcp.com/craft/`, `/bench/`, and `/check/`.
