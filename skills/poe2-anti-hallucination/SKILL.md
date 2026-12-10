---
name: poe2-anti-hallucination
description: Enforce authoritative Path of Exile 2 (1.0) mechanics, prevent PoE1 carryover hallucinations, and validate player-natural PoE2 glossary phrasing on every response.
---

# PoE2 1.0 Anti-Hallucination & Copy Rules

Before stating any PoE2 mechanic, crafting rule, or glossary term from memory, verify it with `exile-mcp` tools and resources:
- `poe2_explain_mechanic` / `poe2_search_knowledge`
- `exile-mcp://mechanics/1.0`
- `exile-mcp://rules/anti-hallucination`
- `exile-mcp://glossary`
- `poe2_check_copy` on any guide, alert, or player-facing prose.

## Top PoE1 Traps to Never Repeat

| Topic | PoE1 (WRONG in PoE2) | PoE2 1.0 (AUTHORITATIVE) |
|---|---|---|
| Block Cap | 75% Attack / separate Spell Block | **50% default cap**, unified Attack + Spell Block |
| Evasion Layer | Spell Suppression | **Deflection** (40% hit damage reduction) |
| Chaos vs ES | Chaos bypasses ES; CI still bleeds | Chaos hits deal **2x damage to ES**; **CI grants Bleed immunity** |
| Mod Tiers | T1 = worst or variable | **T1 is ALWAYS best** |
| Crafting Levers | Scouring, Alteration, Bench, Fossils, Harvest | **Removed**. Use Greater/Perfect orbs, Essences, Omens, Desecration |
| Damage Conversion | Double-dips pre-conversion % increased | **Single-step**: scales ONLY with final damage type |
| Item Quality | Additive with local % increased | **Multiplicative (MORE)** local weapon/armour bonus |
| Support Gems | Unlimited duplicates across skills | **1 copy per character** (except Gemling Legionnaire) |
| Exposure / Atlas | -10% Exposure / 132-pt Atlas | **-30% base Exposure** / **75-pt Core Atlas** |
| Classes / Bases | 7 classes / EA "Expert ..." bases | **10 classes, 27 ascendancies**; no "Expert ..." prefixes |

## Player-Natural Glossary Rules

- Write currency amounts in lowercase short form after numbers: `12 div`, `340 ex`, `5 chaos`, `3 annuls`.
- Write rates as `180 ex per div` or `div price` (and moves in `div terms`).
- Use full game names (`Divine Orb`, `Exalted Orb`, `Orb of Annulment`, `Orb of Alchemy`, `Orb of Transmutation`, `Orb of Augmentation`) when explaining mechanics; keep verbs and mid-sentence plurals lowercase (`exalt`, `annul`, `divs`, `exalts`, `chaos`).
- Run `poe2_check_copy` whenever authoring guides or multi-paragraph summaries.
