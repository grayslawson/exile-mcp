---
name: poe2-build-doctor
description: Audit Path of Building 2 (PoB2) codes, XML, or pobb.in links for Pinnacle Boss DPS inflation, solve Spirit 0/1 knapsack breakpoints, optimize Rune/Soul Core sockets, check support gem legality (per-skill uniqueness + 1-copy Lineage cap), and plan multi-slot upgrade roadmaps.
---

# PoE2 Build Doctor

Use `exile-mcp` MCP tools to turn raw PoB2 exports or `pobb.in` URLs into honest Pinnacle Boss audits and budget-tiered upgrade plans.

## Tool-or-Refuse + Provenance Protocol

Follow `poe2-anti-hallucination` for the full 1.0 mechanics table and copy rules:
- NEVER recommend DPS, EHP, tree, gear, or jewel upgrades without running `poe2_whatif`, `poe2_pob_tree_next`, `poe2_trade_upgrade`, or `poe2_jewel_recommend`; never recommend crafting steps without `poe2_craft_validate`, or prices without `poe2_price_item` / `poe2_price_batch` / `poe2_prices_live`.
- Tag claims with `[PoB calc]`, `[Live Trade2]`, `[1.0 game data]`, or `[Community estimate]`; if no tool can verify a claim, refuse and state `"unverified — no 1.0 tool data"`.

## Core Workflow

1. **Pinnacle Boss Dewatering Audit & Passive Tree Decoding**:
   - Check active character context with `poe2_memory({ action: "get" })` (switch via `switch_character` if auditing an alt); never log compared builds or candidate upgrades as owned gear.
   - Call `poe2_pob_audit` (accepts PoB2 codes, XML, `pobb.in`, `poe.ninja` URLs, or local `.pob`/`.xml` files) to surface inflation flags, `campaign_checklist` (+100 Spirit, +30% Ele Res, +20 Life, +24 Weapon Set points), and `config_warnings`.
   - Explicitly inspect and report:
     - `barrage_cooldown_inflation` (`dps_without_barrage`): PoB2 repeats `Barrage` on every shot and ignores cooldown; report raw Barrage DPS as an upper bound, not sustained DPS.
     - `darkness_rage_conflict` / `darkness_rage_dormant_trigger`: Darkness disables or breaks active Rage setups.
     - `resist_inversion_anti_synergy` (`ignored_resists`): penetration, exposure, or curses paired with resist inversion/ignore waste or invert DPS.
     - `conditional_padding_support`: conditional-uptime supports receive a null discount and require PoB2 engine sim.
     - `sheet_dps_unreliable`: surface whenever set, and never treat `Runic Ward` as bonus EHP beyond PoB2's existing EHP total.
   - Call `poe2_pob_tree` to decode Keystones, class-switchable Notables, Ascendancy points, and Jewel Sockets, plus `poe2_pob_tree_next` for ranked next nodes (Jewel Sockets and Keystones require global passive points, not Weapon Set branches; if `calculation: "pathing_only"`, report paths only).
   - Call `poe2_anoint_plan` (if `calculation: "candidates_only"`, do not present as a DPS ranking; note `inherited_from_0_5_verify_in_game` provenance) and `poe2_rune_compare` for local-mod-aware Rune/Soul Core comparisons. Check `replaced_rune_bound` (socket-bound runes cannot be overwritten) and `item_locked` (corrupted/sanctified/mirrored items restrict socketing).
   - Call `poe2_jewel_recommend` to audit socketed jewels (1.0-removed mods, dead Life on CI, Limited-to-1 conflicts) and simulate upgrades; call `poe2_whatif` to batch-test gear, passive, support, jewel, or config changes; call `poe2_meta_snapshot` (`code_or_xml`) to benchmark against ladder peers; call `poe2_upgrade_efficiency` for `% DPS / EHP per div` across slots.
   - Compare raw sheet DPS vs `dewatered_dps` (noting `dewatered_dps` is a **heuristic config-discounted boss DPS estimate**, not a full PoB boss simulation) and present the top-5 ranked bottlenecks.

2. **Legal Support Gems & Spirit Optimization**:
   - Call `poe2_pob_supports` (pass `skill_name` such as `"Snipe"`, `"Herald of Ice"`, or `"Ice Shot"` for secondary skills) to check per-skill/same-family uniqueness and the **1-copy-per-character Lineage Support** cap (standard tiered supports work across multiple skills; `+5` Str/Dex/Int per support) and rank legal Tier 1–5 + Lineage upgrades.
   - **Never call uncalculated supports "0% DPS" or "safe to drop"**: inspect `nothing_calculated`, `not_calculated`, and unticked/utility (`condition_off`) flags, and report what PoB2 could not compute.
   - **Herald of Ice + Elemental Focus**: `Herald of Ice` explosion cannot freeze in 1.0.0 -> **`Elemental Focus` (+25% more)** is optimal unless using `Polcirkeln` or `Herald of Thunder` shock-chaining.
   - **Auto-Scaled Granted Skills**: Ascendancy/weapon-granted skills (`Mirage Deadeye`, `Bow Shot`, `Shattering Spite`, `Elemental Storm`, `Sand of the Dunes`) scale sockets automatically with level and **CANNOT take Jeweller's Orbs** — still audit them for empty support sockets and fill with legal reused standard supports. **`Sand of the Dunes`** (`Slumborn Cunning` / `Tree:30726`) also **cannot be qualitied** and carries **`Attack`** (NOT `Melee`), so `+Level of all Melee Skills` does NOT scale it while `+Level of all Attack Skills` DOES.
   - **Unset Ring & Ring-Replacement Guardrails**: PoE2 gives **9 base non-granted skill slots**; each **Unset Ring** adds **+1 Skill Slot**. Never recommend replacing an Unset Ring with a non-Unset ring without freeing a skill slot (check `skill_slot_summary`). When iterating ring Trade2 searches, preserve **all** active constraints together: **75% Ele Res caps** (including Fire/Cold/Lightning overcap math for both rings), **Life/ES**, **Unset Ring base** if needed, and build-critical offensive mods (e.g. flat Lightning Damage to Attacks for `Herald of Thunder` shock chaining).
   - **Weapon Swap Sets (Set 1 / Set 2 / Set 3)**: Always inspect `gear_summary.active_weapon_set`, `weapon_set_diffs`, and per-skill weapon-set checkboxes. Only restrict **Spirit-reserving** persistent skills to fix Spirit conflicts across sets — **never** tell the player to uncheck Set 2 or Set 3 on **0-Spirit triggered/granted skills** (e.g. `Sand of the Dunes`) that need to trigger while moving or swapping on Set 2/3. **`Rigwald's Ferocity`** (Lineage support, `100 Dex` req) grants **`+30% more Attack Speed / -15% less Damage`** on Weapon Set I and **`+30% more Damage`** on Weapon Set II (put Dual Greatswords on Set II for damage skills like `Sand of the Dunes`). **`Manifold Master`** grants an extra Weapon Set, `6` Weapon Set passive points (`30` total), and `1` free Weapon Mastery per Weapon Set (`31` node IDs per `WeaponSet` XML tag — NOT over-allocated). Before calling notables "dead", verify whether they depend on a weapon-granted skill (e.g. `Blood Pool` vs `Trigger Flesh Chunks on kill`).
   - **Runes, Jewels, Tags & Stun (`1.0.1`)**: Never count **`Bonded:`** rune modifiers as active on non-Shaman ascendancies (`CanUseBonded = false` outside Shaman). **`Pursuit III`** validly synergizes with **`Shock and Awe`** (Charged Bolts) and **`Flesh Chunks`** (`Attack, Projectile` tags). Normal rare jewels (`Ruby`, `Sapphire`, `Emerald`) cap at **2 Prefixes + 2 Suffixes** unless fractured `+1 Prefix Modifier allowed`. **Stun Buildup** scales with Physical hit damage (`+50%` more Physical, `+50%` more Melee); `Greater Stone Rune` adds `+40%` increased Stun Buildup per weapon (`+80%` dual-wielded).
   - **Quiver `+1` Projectile Cap**: Quivers cap at **`+1` to Level of all Projectile Skills** (`+2` is unobtainable).
   - **Timeless Jewels (`Heroic Tragedy` & `Undying Hate`)**: Never recommend buying blind — seeds deterministically rewrite passives in radius (browse socket-specific seeds at `https://app.solvedexile.com` first). Always check the leader/conqueror line (`Heroic Tragedy`: Vorana/Medved/Olroth via `explicit.stat_3418580811|21..23`; `Undying Hate`: Amanamu/Kulemak/Kurgal/Tecrod/Ulaman via `explicit.stat_3418580811|24..28`), never place either in Sinister Jewel Sockets (`#11184` Zarokh's Gift — no radius, rejects Unique jewels), and warn on `Undying Hate` desecrated mod variance (desecrating makes it unstable and can brick or destroy the jewel). Trade2 caps stat filters per query, so chunk seed lists into `any_stats` + `min_any_match: 1` batches.
   - **Removed 1.0.0 Support Gems & `Data/Gems.lua` Rule**: NEVER trust PoB2's local `Data/Gems.lua` (it keeps legacy gems for old imports). Always verify against `poe2_pob_supports` / `POE2_REMOVED_SUPPORTS_1_0` / `POE2_SUPPORT_CATALOG`: `Cold/Fire/Lightning Penetration` -> **`Elemental Penetration`**; `Glaciation` -> **`Freeze`**; `Concentrated Effect` -> **`Concentrated Area`**; `Martial Tempo` -> **`Rapid Attacks I/II`**; **`Volatility`**, **`Ballistics`** (`ProjectileAccelerationSupportThree`), and `Rapid Attacks III` are removed.
   - Call `poe2_pob_spirit` with `code_or_xml` (`max_spirit`, `objective`: `balanced | dps | ehp`) to optimize Spirit reservations and find the next Spirit breakpoint.

3. **Resistance/Attribute Gaps & Upgrade Roadmap**:
   - Call `poe2_pob_fix_gaps` (minimal Runes/Soul Cores for 75% Ele Res, Chaos Res, and Str/Dex/Int), `poe2_pob_roadmap` (`0.5 div`, `2 div`, `10 div`, `50+ div`, reporting `budgetFitProb` and `conservativeCostDiv`), `poe2_pob_compare` (including Gold respec cost), `poe2_trade_upgrade` / `poe2_trade_url` (copy returned URLs verbatim; never edit `?q=`; handles Subterfuge Mask, CI, and Kalandra's Touch), and `poe2_filter_audit` (protects equipped crafting bases).
   - Offer `poe2_submit_feedback` (only when the user agrees) if a calculation hits a bug or 1.0 data gap.

## Build & Defence 1.0.0 Guardrails

Canonical PoE1/pre-1.0 trap table lives in `poe2-anti-hallucination` (`skills/poe2-anti-hallucination/SKILL.md` / `exile-mcp://rules/anti-hallucination`). Always verify exact bundled bases, uniques, gems, and mod tiers with `poe2_entity` (backed by offline `GameDB` at `data/gamedb-1.0.json.gz` and pure-TS `treePath` BFS/Steiner/jewel radius math), invoke extra tools via `poe2_module` in core mode, and read `Client.txt` session state with `poe2_client_log` when relevant. Companion zero-install browser calculators: `https://exilemcp.com/anoint/`, `/armour/`, `/spirit/`, and `/spectres/`.
