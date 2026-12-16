---
description: Audit a PoE2 1.0 loot filter (.filter text or file path) for hidden valuables, juiced-map clutter, and build-specific crafting base protection.
argument-hint: <path/to/filter.filter | filter text> [strictness: mapping|juiced|uber_juiced] [optional PoB2 code/URL]
---

Audit the PoE2 1.0 loot filter provided in: `$ARGUMENTS`

1. Call `poe2_filter_audit` with `filter_text` (raw `.filter` contents or local `.filter` file path), `strictness` (`"mapping"`, `"juiced"`, or `"uber_juiced"`, defaulting to `"mapping"`), and `code_or_xml` if a PoB2 build code, XML, or URL was supplied so equipped crafting bases are protected.
2. Highlight any **hidden PoE2 1.0 valuables** (currency, Omens, chase Runes/Idols, Unique Diamonds, ilvl 82+ bases, Lv20 uncut gems, pinnacle keys) and **juiced-map clutter warnings** with `[1.0 game data]` provenance.
3. Present the ready-to-paste `.filter` override patch cleanly so the player can drop it at the top of their filter.
4. If the filter uses an edge-case rule or misses a newly added 1.0 item, offer to file a sanitized report via `poe2_submit_feedback` (only if the user agrees).
