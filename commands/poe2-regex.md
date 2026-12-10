---
description: Compile a verified 0-false-positive PoE2 waystone or stash search regex within the 50c or 250c client limit.
argument-hint: [archetypes: es_ci,es,ci,mana_heavy,leech,crit,evasion,minion,bleed,melee] [max_chars: 50|250]
---

Compile a verified PoE2 (1.0.0) search regex for: `$ARGUMENTS`

1. Never write or hand-edit a PoE2 regex from memory. Call `poe2_regex` with `domain` (`"waystone"`, `"stash"`, or `"vendor"`), `avoid_hazards: true`, parsed `archetypes` (supports `es_ci` / `es` / `ci`, `mana_heavy`, `leech`, `crit`, `evasion`, `minion`, `bleed`, `melee`), any explicit `must_match`/`exclude` terms, and `max_chars` (`50` or `250`).
2. Verify `false_positives === 0`, `false_negatives === 0`, and `within_client_limit === true`.
3. Present the exact copy-pasteable regex string, character length (`char_length / max_chars`), and a concise list of excluded hazard mods (using 1.0.0 base naming: e.g. `Bladed Spear` not `Sword Spear`, `Tower Shield` / `Crest Shield` / `Targe` instead of deprecated `"Expert ..."` names).
