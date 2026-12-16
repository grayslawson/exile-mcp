---
name: poe2-build-doctor
description: Audit Path of Building 2 (PoB2) codes, XML, or pobb.in links for Pinnacle Boss DPS inflation, solve Spirit 0/1 knapsack breakpoints, optimize Rune/Soul Core sockets, check support gem legality (per-skill uniqueness + 1-copy Lineage cap), and plan multi-slot upgrade roadmaps.
---

# PoE2 Build Doctor

Use `exile-mcp` MCP tools to turn raw PoB2 exports or `pobb.in` URLs into honest Pinnacle Boss audits and budget-tiered upgrade plans.

## Tool-or-Refuse + Provenance Protocol (Non-Negotiable)

- NEVER give a DPS, EHP, passive tree, gear, or jewel upgrade recommendation without running `poe2_whatif`, `poe2_pob_tree_next`, `poe2_trade_upgrade`, or `poe2_jewel_recommend` on the actual character.
- NEVER recommend a crafting step without `poe2_craft_validate` passing (or `poe2_craft_plan` / `poe2_craft_next` guarded output).
- NEVER estimate an item price without `poe2_price_item` / `poe2_price_batch` (live comps) or `poe2_prices_live`.
- NEVER mix PoE 1 mechanics or pre-1.0 PoE 2 memory into PoE 2 1.0 answers.
- Tag every factual claim with provenance (`[PoB calc]`, `[Live Trade2]`, `[1.0 game data]`, `[Community estimate]`). If no tool can verify a claim, explicitly refuse and state `"unverified — no 1.0 tool data"` instead of guessing.

## Core Workflow

1. **Pinnacle Boss Dewatering Audit & Passive Tree Decoding**:
   - Call `poe2_pob_audit` with the PoB2 export code, XML, `https://pobb.in/...` link, `poe.ninja` URL, or local `.pob`/`.xml` file path to surface DPS inflation flags, `campaign_checklist` (+100 Spirit, +30% Ele Res, +20 Life, +24 Weapon Set points), and `config_warnings` for uncalibrated `enemyIsBoss`.
   - Call `poe2_pob_tree` to decode the allocated PoE2 1.0 passive tree (Keystones, class/ascendancy-switchable Notables, Ascendancy points/notables, and Jewel Sockets linked to socketed Jewel items — catching empty allocated sockets or incomplete Ascendancy points), and `poe2_pob_tree_next` for the next Notables/Keystones/Jewel Sockets ranked by Path of Building's calculated DPS/EHP change per point, with exact path points and names (Jewel Sockets and Keystones require global passive points and cannot be unlocked solely via Weapon Set branches). If it answers `calculation: "pathing_only"`, no engine ran: report paths only and never estimate DPS or EHP from passive text.
   - Call `poe2_anoint_plan` for Amulet Anoint optimization (DPS/EHP changes are net of the current anoint and need the calculation engine; with `calculation: "candidates_only"` do not present the list as a ranking; `emotions-1.0.json` + live `poe2scout` Emotion prices + explicit `inherited_from_0_5_verify_in_game` provenance + `Allocates <Notable>` Trade2 URLs) and `poe2_rune_compare` for local-mod-aware Rune/Soul Core comparisons (`Saqawal's` vs `Seske's` vs `Greater/Perfect Iron`, with batched PoB2 simulation).
   - Call `poe2_jewel_recommend` to audit socketed jewels (flagging 1.0-removed mods, dead Life on CI, low ilvl, Limited-to-1 conflicts) and recommend & PoB2-simulate unique/rare 1.0 jewels with Trade2 URLs.
   - Call `poe2_whatif` to test exact batched gear, passive, support, jewel, or config changes in headless PoB2 LuaJIT before recommending any DPS/EHP claim, and `poe2_meta_snapshot` (passing `code_or_xml`) to compare your gear and stats against cached/live `poe.ninja` ladder peers.
   - Call `poe2_upgrade_efficiency` for multi-slot `% DPS per div` and `% EHP per div` simulation across your PoB build (or pass `candidate_items_override` with browser-fetched items).
   - Surface every inflation flag (non-boss enemy target, Shock > 20%, contradictory Full Life + Low Life, simultaneous 3-charge uptime) and compare raw sheet DPS vs `dewatered_dps`, explicitly noting `dewatered_dps` is a **heuristic config-discounted boss DPS estimate** (not a full PoB boss simulation against Pinnacle stats).
   - Present the top-5 ranked bottlenecks across defences, sustain, and utility.

2. **Legal Support Gems & Spirit Optimization**:
   - Call `poe2_pob_supports` (pass `skill_name` such as `"Snipe"`, `"Herald of Ice"`, or `"Ice Shot"` to audit secondary skills beyond `mainSkill`) to check per-skill/same-family support uniqueness and PoE2's **1-copy-per-character Lineage Support** cap (standard tiered supports can be reused across different skills on any class in 1.0) and rank legal Tier 1–5 and Lineage upgrades.
   - **Herald of Ice + Elemental Focus Guardrail**: `Herald of Ice`'s shattering explosion is hard-coded **cannot freeze** in PoE2 1.0.0, so **`Elemental Focus` (+25% more Elemental Damage)** is optimal with zero freeze downside — **unless** `Polcirkeln` (shatters Chilled enemies) or `Herald of Thunder` shock-chaining is used.
   - **Auto-Scaled Granted Skills Guardrail**: Ascendancy-granted and weapon-granted skills (`Mirage Deadeye`, `Bow Shot`, `Shattering Spite`, `Elemental Storm`) gain support sockets automatically with character level and **CANNOT take Jeweller's Orbs** — never suggest Greater/Perfect Jeweller's Orbs for them.
   - **Quiver `+1` Projectile Cap**: Quivers cap at **`+1` to Level of all Projectile Skills** in PoE2 1.0.0 (`+2` is not obtainable on Quivers).
   - **Removed 1.0.0 Support Gems & PoB2 `Data/Gems.lua` Guardrail**: **NEVER** trust PoB2's local `Data/Gems.lua` to verify whether a gem exists in-game (PoB2 keeps removed/legacy gems in `Data/Gems.lua` for old-build backwards compatibility). **ALWAYS** verify support gems against `exile-mcp`'s `poe2_pob_supports` / `POE2_REMOVED_SUPPORTS_1_0` / `POE2_SUPPORT_CATALOG` before recommending any support gem — e.g. `Cold Penetration`, `Fire Penetration`, and `Lightning Penetration` were unified into **`Elemental Penetration`**, **`Glaciation`** was replaced by **`Freeze`**, **`Concentrated Effect`** is **`Concentrated Area`**, **`Martial Tempo`** is **`Rapid Attacks I/II`**, and **`Volatility`** was removed.
   - Call `poe2_pob_spirit` — pass `code_or_xml` (or `code_or_url`) directly for build-aware Spirit solving alongside `max_spirit` and `objective` (`balanced`, `dps`, or `ehp`) to identify optimal reservations and the exact `+N` Spirit needed for the next breakpoint.

3. **Resistance/Attribute Gaps & Upgrade Roadmap**:
   - Call `poe2_pob_fix_gaps` to solve elemental (75% cap), Chaos resistance, and Str/Dex/Int deficits with minimal armour sockets using PoE2 Runes and Soul Cores.
   - Call `poe2_pob_roadmap` to compute Pareto-optimal multi-slot upgrades across 4 tiers (`0.5 div`, `2 div`, `10 div`, `50+ div`).
   - Call `poe2_pob_compare` when comparing a current setup against a target setup (including Gold respec cost).
   - Call `poe2_trade_upgrade` for PoB2-aware live slot upgrade searches (detects Subterfuge Mask, CI, and Kalandra's Touch, computes post-removal deficits, and returns scored listings + `trade_url` + `full_weighted_trade_url` + `live_url`), or `poe2_trade_url` for custom Trade2 search links.
   - Call `poe2_filter_audit` with a `.filter` file path or raw text and the build's `code_or_xml` to verify your loot filter protects equipped crafting bases and never hides PoE2 1.0 valuables.
   - If any PoB2 audit or calculation hits a bug, wrong 1.0 mechanic, or missing feature, offer to file a sanitized report via `poe2_submit_feedback` (submit only when the user agrees).

## PoE2 1.0.0 Build & Defence Guardrails

- **Block cap is 50%** by default (unified for attacks and spells, not 75%).
- **Chaos hits deal 2x damage to Energy Shield** (they do not bypass ES); Poison and Bleed DoT bypass ES unless CI is taken (CI grants Chaos and Bleed immunity).
- **Quality cap, Charms & Volatility**: item Quality is a local multiplicative (`MORE`) bonus up to a **50% hard cap** (`Essence of the Breach` adds fractured `+20% max quality`). Max **6 Charm slots** (was 3). **Volatility is removed** from 1.0.0.
- **Ascendancies, Classes & Sorcery Ward**: **10 classes / 27 ascendancies**, adding **Duelist** (`Knight`, `Master at Arms`) and **Shadow** (`Assassin`, `Infiltrator`), plus Acolyte of Chayula's `Herald of the Dreamer` (`Inner Turmoil` removed) and Witch Hunter **Sorcery Ward capped at 5,000** (30% of Armour & Evasion).
- **Shields, Weapons, Gloves & Jewels**: Shields split into **Tower Shields**, **Crest Shields**, and **Targes** (Targes grant Parry; Bucklers still count as Shields). `Sword Spear` is renamed **`Bladed Spear`**. Never recommend **Jewel Crit Chance** (or Jewel Bleed/Poison/Blind/Daze/Incision) or **Gloves Critical Damage Bonus** (Gloves gained Crit Chance; Martial Weapons use local `% increased Critical Hit Chance`).
- **Ailments, Totems & Gem Reshaping**: Bleed is 30% pre-mitigation Physical hit damage / 8s on Monsters; Poison is 4s (+ Necrotic Poison); Ignite is 5s; Exposure is -30%; Withered = 5% inc DoT taken. Totems cost resources and share cooldowns; the **Hooded One** reshapes uncut-craftable Skill/Support Gems for Gold.
