---
name: poe2-anti-hallucination
description: Enforce authoritative Path of Exile 2 (1.0) mechanics, prevent PoE1 carryover hallucinations, and validate player-natural PoE2 glossary phrasing on every response.
---

# PoE2 1.0 Anti-Hallucination & Copy Rules

## Tool-or-Refuse + Provenance Protocol (Non-Negotiable)

- **Crafting**: NEVER recommend a crafting step without `poe2_craft_validate` passing (or `poe2_craft_plan` / `poe2_craft_next` guarded output).
- **Build, Tree, Gear & Jewel Upgrades**: NEVER give a DPS, EHP, passive tree, gear, or jewel upgrade recommendation without running `poe2_whatif`, `poe2_pob_tree_next`, `poe2_trade_upgrade`, or `poe2_jewel_recommend` on the actual character.
- **Pricing**: NEVER estimate an item price without `poe2_price_item` / `poe2_price_batch` (live comps) or `poe2_prices_live`.
- **1.0 Purity**: NEVER mix PoE 1 mechanics or pre-1.0 PoE 2 memory into PoE 2 1.0 answers.
- **Mandatory Provenance Tags**: Tag every factual claim with `[PoB calc]`, `[Live Trade2]`, `[1.0 game data]`, or `[Community estimate]`. If no tool can verify a claim, explicitly refuse and state `"unverified — no 1.0 tool data"` instead of guessing.

Before stating any PoE2 mechanic, crafting rule, or glossary term from memory, verify it with `exile-mcp` tools and resources:
- `poe2_explain_mechanic` / `poe2_search_knowledge` / `poe2_entity` (exact bundled bases, uniques, gems, and mod tiers backed by offline `GameDB` at `data/gamedb-1.0.json.gz`, plus `treePath` BFS/Steiner/jewel radius graph math; players can also double-check 1.0 legality in the browser at `https://exilemcp.com/check/`)
- `poe2_module` (discover/call/batch any of the 68 tools in core mode; pass `compact: true` for trimmed batch responses)
- `poe2_client_log` (read-only `Client.txt` session events: zone, level, deaths, whispers)
- `poe2_craft_coach` (validated mid-craft coaching alongside `poe2_craft_next` EV/bailout)
- `exile-mcp://mechanics/1.0`
- `exile-mcp://rules/anti-hallucination`
- `exile-mcp://glossary`
- `poe2_check_copy` on any guide, alert, or player-facing prose.
- `poe2_submit_feedback` whenever a user hits a bug, wrong 1.0 price/mechanic, or missing PoE2 feature (zero login, auto-strips PoB codes, cookies, emails, and file paths; submit only when the user agrees).

## Top PoE1 & Pre-1.0 Traps to Never Repeat

| Topic | PoE1 / Pre-1.0 (WRONG in PoE2 1.0.0) | PoE2 1.0.0 (AUTHORITATIVE) |
|---|---|---|
| Block Cap | 75% Attack / separate Spell Block | **50% default cap**, unified Attack + Spell Block |
| Evasion & Ward | Spell Suppression / 32,000 Sorcery Ward | **Deflection** (40% hit reduction); **Sorcery Ward capped at 5,000** |
| Chaos vs ES | Chaos bypasses ES; CI still bleeds | Chaos hits deal **2x damage to ES**; **CI grants Bleed immunity** |
| Mod Tiers | T1 = worst or variable | **T1 is ALWAYS best** |
| Crafting Levers | Scouring, Alteration, Regret, Chromatic, Blessed Orb, Bench, Fossils, Harvest, Homogenising, Chaotic Ritual Omens | **Removed** (`Omen of Chaotic Rarity/Quantity/Monsters/Effectiveness` unobtainable; **Regret** -> Gold respec via Hooded One; **Chromatic** -> uncoloured Skill Gem sockets via Jeweller's Orbs; **Blessed Orb** -> `Divine Orb` + `Omen of the Blessed`). Use Greater/Perfect orbs, Essences, Alloys (`Crystallisation` applies), non-duplicating Fluxes, Omens, Desecration |
| Fracturing Orb | 3-mod + unrevealed Desecrate 1-in-3 trick | Requires **4+ fracturable (non-Desecrated) mods** (25% at 4; Desecrated mods cannot fracture). Use `Omen of Light` to clear Desecrated mods; Castle Treasury Reforging locks random fractured mods |
| Spell Gem Levels | Suffixes; Wands +4/+5, Staves +6/+7, Foci +2 | **Prefixes** (`Omen of Sinistral Exaltation`, not Dextral); **Staves +4/+5, Wands +3/+4, Foci +1**; spell/ele prefixes grant **more** damage |
| Skill Level Caps | Quiver +2 Projectile Skills | **Quivers cap at `+1` Projectile Skills**; Focus `+1` Spell / `+2` Minion; Helmet `+2` Minion; Gloves `+2` Melee; Amulet `+3` specific (`+1` All); Bow/Spear/Sceptre/1H `+4`; Crossbow/2H `+5` |
| Item Quality | Additive or 40% hard cap | **Multiplicative (MORE)** local bonus; **50% hard cap** (`Essence of the Breach` adds fractured `+20% max quality`) |
| Damage Conversion | Double-dips pre-conversion % increased | **Single-step**: scales ONLY with final damage type |
| Ailments & Withered | Bleed 15%/5s, Poison 2s, Ignite 4s, Exposure -10%/-20%, Withered Chaos-only | **Bleed 30% pre-mitigation phys / 8s on Monsters**; **Poison 4s** (+ Necrotic Poison); **Ignite 5s**; **Exposure -30%**; **Withered = 5% inc DoT taken** |
| Volatility & Charms | Volatility buff / 3 Charm slots | **Volatility removed**; max **6 Charm slots** |
| Crit, Gloves & Jewels | Weapon flat `+%` Crit; Gloves Crit Dmg; Jewel Crit/Bleed/Poison/Blind/Daze/Incision | Weapon local **`% increased Crit Chance`**; **Gloves gained Crit Chance / lost Crit Damage Bonus**; **Jewels lost Crit Chance, Bleed/Poison/Blind/Daze/Incision** |
| Support Gems & QoL | 1-copy-per-character standard supports / Reforging Bench | Standard tiered supports work across multiple skills (per-skill/same-family uniqueness + `+5` Str/Dex/Int per support; **Lineage Supports** remain 1 per character); **`Forgemaster's Bench`**; **Hooded One** reshapes uncut-craftable gems for Gold |
| Herald of Ice & Granted Skills | Avoid Elemental Focus on HoI / Jeweller's Orbs on Mirage Deadeye | **`Herald of Ice` explosion cannot freeze** -> **`Elemental Focus` is optimal (+25% more)** unless using `Polcirkeln` or `Herald of Thunder` shock-chaining; **Ascendancy/weapon-granted skills (`Mirage Deadeye`, `Bow Shot`)** auto-scale sockets with level and **cannot take Jeweller's Orbs** |
| Passive Tree & Tools | Guessing node IDs or checking only mainSkill | Use **`poe2_pob_tree`** to decode Keystones, class-switchable Notables, Ascendancy points, and Jewel Sockets; use **`poe2_pob_supports({ skill_name })`** for secondary skills |
| Shields & Weapons | Unified Shields / `Sword Spear` / `Expert ...` | **Tower Shields, Crest Shields, Targes** (Targes grant Parry; Bucklers still count as Shields); **`Bladed Spear`**; no `"Expert ..."` prefixes |
| Atlas & Classes | 132-pt Atlas / 6-pt Pinnacle Bosses / 7 classes | **75-pt Core Atlas**; **3 pts per League Pinnacle Boss** (Expedition unchanged); **10 classes, 27 ascendancies** (Duelist & Shadow added) |

## Removed 1.0.0 Support Gems & PoB2 `Data/Gems.lua` Rule

- **Removed 1.0.0 Support Gems**: Never recommend removed or replaced supports from earlier patches — `Cold Penetration`, `Fire Penetration`, and `Lightning Penetration` were unified into **`Elemental Penetration`**; **`Glaciation`** was replaced by **`Freeze`**; **`Volatility`**, **`Ballistics`** (`ProjectileAccelerationSupportThree`), `Catharsis`, `Armour Break I–III`, `Bleed I–IV`, `Poison I–III`, `Pinpoint Critical`, `Inexorable Critical I–II`, `Alignment I–III`, `Admixture`, `Brutus' Brain`, `Catha's Brilliance`, `Syzygy`, `Blindside`, `Branching Fissures`, `Incision`, and `Rapid Attacks III` are removed.
- **NEVER trust PoB2's local `Data/Gems.lua` to verify whether a gem exists in-game**: PoB2 retains removed/legacy gems in `Data/Gems.lua` for backwards compatibility with older build imports. **ALWAYS** verify support gems against `exile-mcp`'s `poe2_pob_supports` / `POE2_REMOVED_SUPPORTS_1_0` / `POE2_SUPPORT_CATALOG` before recommending any support gem.

## PoE2 1.0.1 Calculation & Trade2 URL Guardrails

- **Runic Ward**: Already counted in PoB2 EHP — NEVER add `Runic Ward` on top of EHP again.
- **Barrage DPS**: PoB2 `Barrage` DPS ignores cooldown and repeats every shot — treat it as an upper bound, not sustained DPS.
- **Uncalculated Mods & Supports**: Mods/supports marked `not_calculated` or `condition_off` must NEVER be called weak or zero-effect from their PoB2 delta alone; state the missing calculation or inactive condition.
- **Trade2 URLs**: Copy `pathofexile.com/trade2` URLs verbatim from tool output — NEVER retype, shorten, decode, or edit `?q=`.
- **`Bonded:` Rune/Soul Core Ascendancy Gating**: `Bonded:` lines on Runes and Soul Cores **ONLY apply to Shaman** (`Wisdom of the Maji`, passive node `#42253`) — **NEVER** cite, sum, or factor `Bonded:` bonuses for non-Shaman ascendancies (e.g., `Master at Arms`, Deadeye, etc.).
- **Socket-Bound Runes (Permanent Lock)**: `"Can roll <X> modifiers"` runes (e.g., `Uhtred's Sidereus` = `"Can roll Chronomancy modifiers"`), `"Legacy of ..."` unique-imbued runes, `Astrid's Creativity`, `Serle's Triumph`, `Aldur's Legacy`, `Cadigan's Epiphany`, and `Raven-Touched Shard` **permanently lock their socket and cannot be overwritten or replaced** — always subtract them from replaceable sockets when planning swaps.
- **`Sand of the Dunes` (`Slumborn Cunning` / `Tree:30726`)**: Cannot be qualitied; carries the **`Attack`** tag (NOT `Melee`), so `+Level of all Melee Skills` does NOT scale it while `+Level of all Attack Skills` DOES.
- **`Rigwald's Ferocity` & `Manifold Master`**: `Rigwald's Ferocity` (Lineage support, `100 Dex` req) gives **`+30% more Attack Speed / -15% less Damage`** in Weapon Set I and **`+30% more Damage`** in Weapon Set II (Dual Greatswords go on Weapon Set II for damage skills like `Sand of the Dunes`). `Manifold Master` gives an extra Weapon Set, `6` Weapon Set passive points (`30` total), and `1` free Weapon Mastery per Weapon Set (`31` node IDs per `WeaponSet` XML tag — NOT over-allocated).
- **`Pursuit III` + `Shock and Awe` / `Flesh Chunks`**: Valid synergy — `Shock and Awe` (Charged Bolts) and `Flesh Chunks` carry `Attack, Projectile` tags.
- **Jewel Affix Cap**: Normal rare jewels (`Ruby`, `Sapphire`, `Emerald`) cap at **2 Prefixes + 2 Suffixes**; 3 prefixes require fractured `+1 Prefix Modifier allowed`.
- **Stun Buildup (`1.0.1`)**: Scales directly with Physical hit damage (`+50%` more Physical, `+50%` more Melee); `Greater Stone Rune` grants `+40%` increased Stun Buildup per weapon (`+80%` dual-wielded).

## Player-Natural Glossary Rules

- Write currency amounts in lowercase short form after numbers: `12 div`, `340 ex`, `5 chaos`, `3 annuls`.
- Write rates as `180 ex per div` or `div price` (and moves in `div terms`).
- Use full game names (`Divine Orb`, `Exalted Orb`, `Orb of Annulment`, `Orb of Alchemy`, `Orb of Transmutation`, `Orb of Augmentation`) when explaining mechanics; keep verbs and mid-sentence plurals lowercase (`exalt`, `annul`, `divs`, `exalts`, `chaos`).
- Run `poe2_check_copy` whenever authoring guides or multi-paragraph summaries.
