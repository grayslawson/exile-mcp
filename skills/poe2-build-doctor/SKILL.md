---
name: poe2-build-doctor
description: Audit Path of Building 2 (PoB2) codes, XML, or pobb.in links for Pinnacle Boss DPS inflation, solve Spirit 0/1 knapsack breakpoints, optimize Rune/Soul Core sockets, check 1-copy support gem legality, and plan multi-slot upgrade roadmaps.
---

# PoE2 Build Doctor

Use `exile-mcp` MCP tools to turn raw PoB2 exports or `pobb.in` URLs into honest Pinnacle Boss audits and budget-tiered upgrade plans.

## Core Workflow

1. **Pinnacle Boss Dewatering Audit**:
   - Call `poe2_pob_audit` with the PoB2 export code, XML, or `https://pobb.in/...` link.
   - Surface every inflation flag (non-boss enemy target, Shock > 20%, contradictory Full Life + Low Life, simultaneous 3-charge uptime) and compare sheet DPS vs `dewatered_dps`.
   - Present the top-5 ranked bottlenecks across defences, sustain, and utility.

2. **Legal Support Gems & Spirit Optimization**:
   - Call `poe2_pob_supports` to enforce PoE2's **1-copy-per-character** support gem rule (overridden only by Gemling Legionnaire) and rank legal Tier 1–5 and Lineage upgrades.
   - Call `poe2_pob_spirit` with the character's max Spirit and objective (`balanced`, `dps`, or `ehp`) to identify optimal reservations and the exact `+N` Spirit needed for the next breakpoint.

3. **Resistance/Attribute Gaps & Upgrade Roadmap**:
   - Call `poe2_pob_fix_gaps` to solve elemental (75% cap) and Chaos resistance gaps with minimal armour sockets using PoE2 Runes and Soul Cores.
   - Call `poe2_pob_roadmap` to compute Pareto-optimal multi-slot upgrades across 4 tiers (`0.5 div`, `2 div`, `10 div`, `50+ div`).
   - Call `poe2_pob_compare` when comparing a current setup against a target setup (including Gold respec cost).
   - Call `poe2_trade_url` to attach live Trade2 search URLs for recommended gear upgrades.

## PoE2 1.0 Defence Guardrails

- **Block cap is 50%** by default (unified for attacks and spells, not 75%).
- **Chaos hits deal 2x damage to Energy Shield** (they do not bypass ES); Poison and Bleed DoT bypass ES unless CI is taken (CI grants Chaos and Bleed immunity).
- **Weapon/Armour +20% Quality** is a local multiplicative (MORE) bonus.
