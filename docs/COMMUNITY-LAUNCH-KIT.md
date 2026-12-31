# Community Launch Kit — `exilemcp.com` (PoE 2 1.0.1)

Ready-to-paste, zero-pitch posts for **`r/PathOfExile2`** plus short Discord / YouTube creator templates using real shareable deep-links.

> Copy rules check: lowercase currency units (`12 div`, `1–2 chaos`, `355 ex per div`), full orb names (`Orb of Alchemy`, `Divine Orb`, etc.), zero banned phrasing, zero hype adjectives.

---

## Part 1: Ready-to-Paste `r/PathOfExile2` Posts

### Post 1 — All 8 Precursor Tablet Rolling Regexes + Live Trade2 Traps

**Suggested Title:**
`[1.0.1] Mixed-tab stash regexes for all 8 Precursor Tablet types (≤50 chars, 0 FP) + the solo +1 Mod traps I kept seeing on Trade2`

**Post Body:**
```markdown
If you're dump-tabbing Normal, Magic, and Rare Precursor Tablets in the same quad tab, prefixing regexes with `"y: m"` (Magic) and `"y: r"` (Rare) keeps your alchemy pass from eating Rare jackpots and keeps your 3-to-1 trash pass from hitting unrolled Magic bases.

Here's the 4-stage loop that works in 1.0.1:

1. **Stage 0 (Normal):** Search `"y: n"`, hit everything with Orb of Transmutation + Orb of Augmentation.
2. **Stage 1A (Magic keepers):** Regal Orb + Exalted Orb to protect the anchor mod.
3. **Stage 1B (Magic duds):** Orb of Alchemy directly on Magic items — wipes both duds and rolls 4 fresh Rare mods instead of burning Regal + Exalt.
4. **Stage 2 & 3 (Rare triage):** Pull `≥1 div` combos first, then run Stage 3 safe trash to reforge 3-to-1 at the Reforging Bench.

*(Make sure `Divine Power` + `Environment of the Exceptional` are unlocked on your Atlas first, otherwise tablets cap at 2-mod Magic.)*

### Quick cheat sheet: the biggest solo-mod traps (Conquerors of Wraeclast live Trade2)

| Tablet | High-value anchor | Solo trap (~1–5 chaos) |
| --- | --- | --- |
| **Expedition** | Verisium Remnant + Runic / +1 Mod (`26–27+ div`) | Solo Runic / Exp Rarity / Radius without Remnant or +1 Mod (`1–2 chaos`) |
| **Abyss** | +1 Random Mod + Effectiveness (`4–7+ div`) | Solo Effectiveness or Rare Monsters without +1 Mod (`1–2 chaos`) |
| **Breach** | +1 Mod + Eff + Rare + of the Invasion (`6+ div`) | `of the Form` + `of the Flesh` without +1 Mod (`86 ex–5 chaos`) |
| **Delirium** | Fracturing Mirrors + Mirror Shards (`40+ chaos / 2.17+ div`) | Rolling past solo +1 Random Mod (`30 chaos` Magic / `2 div` Rare) |
| **Ritual** | Additional Rerolls + Omens (`4–11 div`) | **Solo +1 Random Mod (`2 chaos`)** — real anchors are Rerolls & Omens |
| **Irradiated** | +1 Mod + 15% Eff + 40% Waystone Qty (`9–15 div`) | Solo 15% Eff or Unique +1 Rare Mod (`1 ex–2 chaos`) |
| **Overseer** | 18–20% Boss Item Qty + +1 Mod (`14 chaos–1.16 div`) | **Solo +1 Random Mod (`1–5 chaos`)** |
| **Temple** | 9–10% Additional Crystal (`17–20 chaos / 1 div`) | **Solo +1 Random Mod (`2–3 chaos`)** — also avoid token `cryst` (hits `Crystallised`) |

### Sample copy-paste regexes (Expedition)

- **Stage 1A (Magic keepers):** `"y: m" "ain an|% c|ndo|que|tiv|f rar|nca"` (41/50 chars)
- **Stage 1B (Magic duds → Alchemy):** `"y: m" "!ain an|% c|ndo|que|tiv|f rar|nca"` (42/50 chars)
- **Stage 2-1 (26–27+ div jackpot):** `"y: r" "ain an" "% c|ndo"` (25/50 chars)
- **Stage 3 (Safe Rare trash → 3-to-1):** `"y: r" "!ain an|ndo|que|dup|ok|lic|nca"` (39/50 chars)

Two quick reminders if you're finishing or buying tablets:
- **Never Vaal Orb tablets** — use an `Ancient Infuser` (Vaal Temple Tablets Vault) for up to +10 uses (20 max) or a 5th mod.
- **Filter `Uses Remaining` on Trade2** — 1-use depleted tablets get mixed in at 10-use prices constantly (or filter 6–9 uses intentionally for discounts).

All 8 tablet tabs with 1-click copy + Reddit/Discord Markdown export (56 regexes checked against `poe2.re` 1.0.1.2.3 + RE2JS):
https://exilemcp.com/crafting/tablet-rolling/
```

---

### Post 2 — Free Live Conquerors of Wraeclast War Map (`/war/`)

**Suggested Title:**
`[1.0.1] Built a free live Conquerors War Map tracking Maraketh / Ezomyte / Karui castle control & frontlines across Trade, HC, and SSF`

**Post Body:**
```markdown
Checking which faction castles are actually flipped or vulnerable on the Atlas gets tedious if you're planning castle-hopping routes or looking for a fast bridge into the Nuke Zone.

I put together a free, no-login live tracker backed directly by GGG's official `endgame-castles` feed:
https://exilemcp.com/war/

What's on the page:
- **Real-time faction control** for Maraketh, Ezomyte, and Karui across **Trade, HC, SSF, and HC SSF**
- **Frontline vulnerability markers** so you can spot contested borders at a glance
- **Commander counts** and recent capture history
- **Castle-hopping companion guide** linked right off the header if you're using castles to fast-travel to the Nuke Zone perimeter

No accounts, no ads, no tracking — just opens straight into the map. If a league view looks stale or you want a filter added for routing, drop a comment and I'll patch it.
```

---

### Post 3 — Fix PoE 2 `1.0.1` Loot Filter Errors in 1 Click (`/filter/`)

**Suggested Title:**
`[1.0.1] If your old .filter throws "Failed to Load" (Distilled vs Liquid, Expert bases, removed items, bad sound IDs) — quick browser fixer`

**Post Body:**
```markdown
A lot of pre-1.0.1 and carried-over `.filter` files fail to load right now because PoE 2 rejects legacy strings that changed in 1.0 / 1.0.1:

- `"Distilled ..."` emotions renamed to **`"Liquid ..."`**
- Removed **`"Expert ..."`** and **`"Advanced ..."`** base type prefixes
- Removed PoE 1 / Early Access items still sitting inside `BaseType` blocks
- Out-of-range `PlayAlertSound` IDs

Instead of hand-editing line by line until PoE 2 stops erroring, I built a zero-backend browser fixer:
https://exilemcp.com/filter/

Drag and drop your `.filter` file (or paste the text) and it runs locally in your browser:
1. Detects and auto-heals broken `Distilled → Liquid`, `Expert` / `Advanced` prefixes, removed items, and invalid sound IDs
2. Shows a line-by-line diff of every edit before you export
3. Optional 1.0 safety rescue block (so you don't accidentally hide `Divine Orb`, `Fracturing Orb`, or T1 Liquid emotions)
4. 1-click Copy or Download `.filter`

Nothing gets uploaded anywhere — everything runs client-side. If it misses a specific 1.0.1 error line from your client log, paste the exact line here and I'll add the rule.
```

---

## Part 2: Discord & YouTube Creator Outreach Templates

### Template 1 — Waystone Regex Preset Share (Discord Build Channel)
```text
Quick 1.0.1 waystone regex for anyone playing <BUILD — e.g. CI / ES>:
https://exilemcp.com/regex/?domain=waystone&preset=es_ci
(Switch presets for Melee, Evasion, Cold/Freeze, Mana Stacker, Crit, Low Chaos Res, Minions, Bleed, or Leech — all ≤50 chars, 0 FP, copies in 1 click.)
```

*(Available real `?preset=` values: `es_ci`, `melee`, `evasion`, `cold_freeze`, `es_evasion`, `mana_stacker`, `crit`, `chaos_low`, `minion`, `bleed`, `leech`.)*

### Template 2 — Tablet Rolling Deep-Link (Discord Farming / Economy Channel)
```text
If anyone is bulk-rolling Expedition tablets tonight, here's the direct tab with Stage 1A / 1B (Magic → Regal vs Alchemy) + Stage 2/3 Rare regexes and live Trade2 value tiers:
https://exilemcp.com/crafting/tablet-rolling/#expedition
Hit "Copy for Reddit / Discord" in the header if you want the full markdown table pasted into a channel.
```

*(Direct tab anchors: `#expedition`, `#abyss`, `#breach`, `#delirium`, `#ritual`, `#irradiated`, `#overseer`, `#temple`.)*

### Template 3 — YouTube Comment / Creator Description Pitch (Tablet or Nuke Zone Videos)
```text
Great breakdown on the 1.0.1 setup. We built a free, zero-login companion with copy-click ≤50-char stash regexes for all 8 tablet types (including the Expedition solo-suffix traps) plus a live Conquerors War Map if your viewers want quick links in a pinned comment:
- Tablet regexes: https://exilemcp.com/crafting/tablet-rolling/#expedition
- Live war map: https://exilemcp.com/war/
Happy to adjust any preset or credit your video directly on the guide page.
```

### Template 4 — Short DM to Creator / Filter Maintainer (Patch 1.0.1 Fixer + Regexes)
```text
Hey <NAME> — been following your 1.0.1 Conquerors updates. Two free zero-login tools your Discord might actually get mileage out of:
- Broken `.filter` healer (fixes Distilled→Liquid, Expert/Advanced prefixes, removed EA items, sound IDs): https://exilemcp.com/filter/
- Shareable waystone regex link (pick your build preset): https://exilemcp.com/regex/?domain=waystone&preset=evasion
Let me know if there's a mod preset or filter rule worth adding for your community.
```
