---
description: Run a Pinnacle Boss dewatering audit, legal support gem sweep, Spirit knapsack, and Rune socket fix on a PoB2 code, XML, or pobb.in link.
argument-hint: <pobb.in URL | PoB2 code | XML>
---

Audit the PoB2 build provided in: `$ARGUMENTS`

1. Call `poe2_pob_audit` (accepts raw PoB2 export codes, XML, `https://pobb.in/...`, `poe.ninja` `/pob/` URLs, or local `.pob`/`.xml` file paths), `poe2_pob_tree` to inspect decoded passive tree Keystones, class-switchable Notables, Ascendancy points, and Jewel Sockets, and `poe2_jewel_recommend` to audit socketed jewels and simulate 1.0 jewel upgrades.
2. Report raw sheet DPS vs `dewatered_dps` (explicitly noting it is a **heuristic config-discounted boss DPS estimate**, not a full PoB boss simulation), every detected PoB-warrior inflation flag, and the top-5 bottlenecks.
3. Call `poe2_pob_supports` (optionally with `skill_name` for secondary skills such as `Herald of Ice` or `Snipe`) to check for same-skill/same-family support conflicts and 1-copy-per-character Lineage Support violations (standard tiered supports can be reused across different skills on any class in 1.0, adding +5 Str/Dex/Int per socketed Red/Green/Blue support), flag removed 1.0.0 setups (e.g. removed `Volatility` supports, duplicate item-granted Persistent buffs), note `Herald of Ice` + `Elemental Focus` is optimal unless `Polcirkeln` or `Herald of Thunder` is used, never suggest Jeweller's Orbs on auto-scaled granted skills (`Mirage Deadeye`, `Bow Shot`), and rank legal Tier 1–5 + Lineage upgrades.
4. Call `poe2_pob_fix_gaps` using the audited Fire/Cold/Lightning/Chaos resistances and attribute deficits to solve minimal Rune & Soul Core socket fixes.
5. Call `poe2_pob_spirit` with `code_or_xml` (for build-aware solving) and the build's Spirit pool to verify optimal reservations (including 1.0.0 skills like `Herald of the Dreamer` and `Ravenous Swarm`) and the next Spirit breakpoint.
6. Enforce 1.0.0 guardrails: **50% Block cap**, **50% quality cap**, **6 Charm slots**, Witch Hunter **Sorcery Ward 5,000 cap**, **Tower Shields / Crest Shields / Targes** (Parry), **`Bladed Spear`**, **Duelist/Shadow** classes, **Quivers cap at `+1` Projectile Skills**, no Jewel Crit Chance / Gloves Crit Damage Bonus, Bleed 30%/8s / Poison 4s / Ignite 5s / Exposure -30%, and **Hooded One** gold gem reshaping.
