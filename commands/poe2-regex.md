---
description: Compile a verified 0-false-positive PoE2 waystone, stash, vendor, tablet, or relic search regex within the 50c or 250c client limit.
argument-hint: [archetypes: es_ci,es,ci,mana_heavy,leech,crit,evasion,minion,bleed,melee] [max_chars: 50|250]
---

Compile a verified PoE2 (1.0.1) search regex for: `$ARGUMENTS`

1. Never write or hand-edit a PoE2 regex from memory. Call `poe2_regex` with `domain` (`"waystone"`, `"stash"`, `"vendor"`, `"tablet"`, or `"relic"`), `avoid_hazards: true`, parsed `archetypes` (supports `es_ci` / `es` / `ci`, `mana_heavy`, `leech`, `crit`, `evasion`, `minion`, `bleed`, `melee`), any explicit `must_match`/`exclude` terms, and `max_chars` (`50` or `250`).
2. Enforce `poe2.re` / `src/regex/compiler.ts` negation syntax: place `!` **inside** quotes (`"!term1|term2"`), never `!"term1|term2"` outside quotes. Single-word state negation uses `!corr`.
3. Verify `false_positives === 0`, `false_negatives === 0`, and `within_client_limit === true`.
4. Present the exact copy-pasteable regex string, character length (`char_length / max_chars`), and a concise list of excluded hazard mods (follow `skills/poe2-anti-hallucination/SKILL.md` for 1.0 naming; invoke non-core tools via `poe2_module` in core mode). Companion browser tool: `https://exilemcp.com/regex/`.
