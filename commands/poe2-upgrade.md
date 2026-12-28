---
description: Generate a Pareto-optimal multi-slot PoB2 upgrade roadmap across 0.5 div, 2 div, 10 div, and 50+ div budget tiers with securable Trade2 links and budgetFitProb.
argument-hint: <pobb.in URL | PoB2 code | XML>
---

Build a budget-tiered PoE2 upgrade roadmap for: `$ARGUMENTS`

1. Check active character context with `poe2_memory({ action: "get" })` (or `exile-mcp://memory/context`); switch via `switch_character` if planning for an alt. Never log candidate upgrades as owned gear; only call `record_upgrade` after the player confirms a purchase.
2. Call `poe2_pob_audit` on the provided PoB2 code, XML, `pobb.in`/`poe.ninja` link, or local `.pob`/`.xml` file to establish baseline DPS (noting `dewatered_dps` is a **heuristic config-discounted boss DPS estimate**, not a full PoB boss sim), EHP (do not add `Runic Ward` on top), resistances, anti-synergy flags, and bottlenecks.
3. Call `poe2_pob_fix_gaps` (for resistance and Str/Dex/Int deficits, respecting `replaced_rune_bound` and `item_locked`) and `poe2_pob_spirit` (pass `code_or_xml`) to identify cheap socket/Spirit wins.
4. Call `poe2_pob_roadmap` alongside `poe2_whatif` / `poe2_jewel_recommend` / `poe2_rune_compare` to produce Pareto-optimal bundles across `0.5 div`, `2 div`, `10 div`, and `50+ div`, reporting **`budgetFitProb`** and `conservativeCostDiv` for bundles that include craft steps. Optionally call `poe2_meta_snapshot` (`code_or_xml`) to benchmark against `poe.ninja` peers.
5. Call `poe2_trade_url` (defaults to `status: "securable"` instant buyout listings) for the highest-impact gear slots. Copy returned Trade2 URLs verbatim; never edit `?q=`. Verify exact bundled bases/uniques with `poe2_entity` (`GameDB` at `data/gamedb-1.0.json.gz`; passive routing uses `treePath` BFS/Steiner/jewel radius math), follow `skills/poe2-anti-hallucination/SKILL.md`, and invoke non-core tools via `poe2_module` in core mode. Companion browser calculators: `https://exilemcp.com/anoint/`, `/armour/`, and `/spirit/`.
6. Check final copy with `poe2_check_copy` so prices read cleanly in `ex` and `div`.
