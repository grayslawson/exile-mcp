---
description: Audit a PoE2 1.0.1 loot filter (.filter text or file path) for grammar crash-traps, Sanguar renames, hidden valuables, juiced-map clutter, and crafting base protection.
argument-hint: <path/to/filter.filter | filter text> [strictness: mapping|juiced|uber_juiced] [optional PoB2 code/URL]
---

Audit the PoE2 1.0.1 loot filter provided in: `$ARGUMENTS`

1. Check `poe2_memory({ action: "get" })` (or `exile-mcp://memory/context`) for a saved `filter_path` or `pob_path` when arguments omit them.
2. Call `poe2_filter_audit` with `filter_text` (raw `.filter` contents or local `.filter` file path), `strictness` (`"mapping"`, `"juiced"`, or `"uber_juiced"`, defaulting to `"mapping"`), and `code_or_xml` if a PoB2 build code, XML, or URL was supplied so equipped crafting bases are protected.
3. Surface every static **`grammar_diagnostics`** finding first: crash-traps (`poe1_only_condition`, `statement_after_continue`, `value_out_of_range`, `contradictory_condition`, `optional_sound_without_fallback`, `has_explicit_mod_space`), shadowed rules, and removed 1.0 bases including `Sanguar` renames (`Crimson Copper` -> `Sanguar Resin`, `Crimson Leather` -> `Sanguar Thread`, `Crimson Silver` -> `Sanguar Oil`).
4. Highlight any **hidden PoE2 1.0 valuables** (currency, Omens, chase Runes/Idols, Unique Diamonds, ilvl 82+ bases, Lv20 uncut gems, pinnacle keys) and **juiced-map clutter warnings** with `[1.0 game data]` provenance.
5. Present the ready-to-paste `.filter` override patch cleanly so the player can drop it at the top of their filter.
6. If the filter uses an edge-case rule or misses a newly added 1.0 item, offer to file a sanitized report via `poe2_submit_feedback` (only if the user agrees). Companion browser tool: `https://exilemcp.com/filter/`.
