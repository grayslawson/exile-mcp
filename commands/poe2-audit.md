---
description: Run a Pinnacle Boss dewatering audit, anti-synergy check, legal support gem sweep, Spirit knapsack, and Rune socket fix on a PoB2 code, XML, or pobb.in link.
argument-hint: <pobb.in URL | PoB2 code | XML>
---

Audit the PoB2 build provided in: `$ARGUMENTS`

1. Check active character context with `poe2_memory({ action: "get" })` (or `exile-mcp://memory/context`); switch via `switch_character` if auditing an alt. Never log inspected or compared builds as owned gear.
2. Call `poe2_pob_audit` (accepts raw PoB2 export codes, XML, `https://pobb.in/...`, `poe.ninja` `/pob/` URLs, or local `.pob`/`.xml` file paths), `poe2_pob_tree` to inspect decoded passive tree Keystones, class-switchable Notables, Ascendancy points, and Jewel Sockets, and `poe2_jewel_recommend` to audit socketed jewels and simulate 1.0 jewel upgrades.
3. Report raw sheet DPS vs `dewatered_dps` (noting it is a **heuristic config-discounted boss DPS estimate**, not a full PoB boss simulation), every detected inflation flag, and the top-5 bottlenecks. Explicitly call out:
   - `barrage_cooldown_inflation` (`dps_without_barrage`): treat Barrage DPS as an upper bound, not sustained DPS.
   - `darkness_rage_conflict` / `darkness_rage_dormant_trigger`, `resist_inversion_anti_synergy` (`ignored_resists`), and `conditional_padding_support`.
   - `sheet_dps_unreliable` whenever set, and remember `Runic Ward` is already counted in PoB2 EHP.
4. Call `poe2_pob_supports` (optionally with `skill_name` for secondary skills such as `Herald of Ice` or `Snipe`) to check same-skill/same-family support conflicts and 1-copy-per-character Lineage Support violations (standard tiered supports work across multiple skills in 1.0, adding +5 Str/Dex/Int per Red/Green/Blue support). Never call `not_calculated`, `nothing_calculated`, or unticked (`condition_off`) supports "0% DPS" or "safe to drop". Flag removed 1.0 setups, note `Herald of Ice` + `Elemental Focus` is optimal unless `Polcirkeln` or `Herald of Thunder` is used, never suggest Jeweller's Orbs on auto-scaled granted skills (`Mirage Deadeye`, `Bow Shot`), and rank legal Tier 1-5 + Lineage upgrades.
5. Call `poe2_pob_fix_gaps` using the audited Fire/Cold/Lightning/Chaos resistances and attribute deficits to solve minimal Rune & Soul Core socket fixes (respecting `replaced_rune_bound` and `item_locked`).
6. Call `poe2_pob_spirit` with `code_or_xml` and the build's Spirit pool to verify optimal reservations (including 1.0 skills like `Herald of the Dreamer` and `Ravenous Swarm`) and the next Spirit breakpoint.
7. Follow `skills/poe2-anti-hallucination/SKILL.md`; verify exact bundled bases/uniques/gems with `poe2_entity` (backed by offline `GameDB` at `data/gamedb-1.0.json.gz` and `treePath` BFS/Steiner/jewel radius math), and read `Client.txt` session state with `poe2_client_log` when relevant. In core mode, invoke non-core tools via `poe2_module`. Companion browser calculators: `https://exilemcp.com/anoint/`, `/armour/`, `/spirit/`, and `/spectres/`.
