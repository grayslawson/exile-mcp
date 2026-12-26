# Profit-Crafting Scan — PoE2 1.0, 2026-12-21

How these numbers were made: exile-mcp `poe2_profit_craft` (Monte Carlo crafting solver with live poe2scout currency prices and live Trade2 resale comps), plus `poe2_craft_plan` and `poe2_price_item` for the Eviscerate-specific items. 1 div ≈ 317 ex.

**Caveats:**
- Resale numbers are **asking prices**, not sale prices.
- The single-item plans used some default currency prices: Greater Exalted modeled at 15.8 ex (live 8.5, so cheaper in reality); Perfect Exalted modeled at 417 ex (live 668, so pricier).
- Mid-craft, paste the item (Ctrl+C) into `poe2_craft_coach` / `poe2_craft_next` before every expensive click.

Demand note: **Master at Arms is 23.7% of the ladder** (29.5k of 124k characters on poe.ninja), the largest ascendancy by far. That means melee/sword gear has the deepest buyer pool.

## Ranked opportunities

| # | Craft | Eviscerate? | Cost to finish (EV / p50 / p80) | Resale (comps) | Net EV | Verdict |
|---|---|---|---|---|---|---|
| 1 | **2H melee sword**: **SUPERSEDED.** See `2H-Sword-Profit-Craft-Step-by-Step.md`. The +61 div estimate was too optimistic; the live market shows profit only at 750+ pDPS with Attack Speed, or 820+ pDPS. | **Yes**: a weapon you can use | ~28 div all-in (Tyrant Blade / Balanced Longsword) | 20–70 div by tier | −8 to +40 | Profit only in the top tiers |
| 2 | **Amulet**: Gold Amulet i82, **+2 melee skills + life + rarity** | **Yes**: the amulet your notes say you want | 20 / 16 / 32 div | Only 6 listed: 6 div cheapest, 16 div at q1, 117 div median ask | Positive if it sells ≥ 20 div | Thin market, high upside |
| 3 | ES/MS boots: Sekhema Sandals i82, T1 MS + flat ES + %ES + chaos res | No (CI/ES casters) | 52 / 41 / 76 div | 80 div (partial 8.5) | +32 div (62%) | STRONG |
| 4 | Armour/Life/MS boots: Ornate Greaves i83, T1 MS + T2 life + T2 chaos res | Str melee buyers; a trial run for your own boots | 31 / 26 / 49 div | 40 div | +9.5 div (31%) | VIABLE, beginner |
| 5 | Phys bow: Warmonger Bow i82, T1 %phys + T2 flat phys + T2 AS | No, but it is your Deadeye goal | 87 / 67 / 137 (p90 231) div | 157 div (partial 85) | +134 div | STRONG, big bankroll |

## Do NOT craft (buy instead)

- **Phys/life/res ring** for Eviscerate (Ruby Ring: flat phys + life + cold res). It costs about 9.5 div to craft but resells at **3.3–5 div**, so just buy yours.
- **+2 melee / phys / life / attack-speed gloves.** The solver puts it at about **141 div**. Buy.
- Attack gloves (−27 div), ES helmet (−3), ES body (−9), Breach ring (−8), caster staff (−30): all negative right now.

## Recipes

### 1. 2H melee sword (Eviscerate-usable)

1. Buy a white **Ancestral Sword, ilvl 82+**, about 20 ex.
2. Orb of Transmutation → **Greater Essence of Haste**: guaranteed (23–25)% increased Attack Speed, and the sword becomes rare.
3. **Omen of Greater Exaltation + Greater Exalted Orb**, fishing for **T2 % Physical** and **+3 to Level of all Melee Skills**. About 20 attempts on average for either one.
4. Finish missing pieces as the coach suggests. Divine and quality the sword before you sell.
5. Bail-out rule: stop and re-evaluate if total spend passes **~70 div** (p80).

Check the base against your PoB before you start. Your Eviscerate PoB runs a Greatsword with +3 attack skills; make sure the base and implicit are the ones you'd actually use.

### 2. +2 melee / life / rarity amulet

1. Buy a white **Gold Amulet, ilvl 82**, about 15 ex.
2. Orb of Transmutation → **Greater Essence of Opulence**: guaranteed (15–18)% increased Rarity, and the amulet becomes rare.
3. **Exalted Orbs** until **+2 to Level of all Melee Skills** lands (about 1.4% per slam, so the solver restarts on bad fills).
4. **Omen of Catalysing Exaltation** (Flesh Catalyst) **+ Omen of Sinistral Exaltation + Greater Exalted Orb** for **T2 flat Life**.
5. Keep the first one; sell the extras. Only 6 are listed, so list at about **30–40 div** and walk the price down. Ignore the 117 div median ask.
6. Bail-out rule: about 32 div (p80).

### 4. Armour/Life/MS boots (beginner)

1. White **Ornate Greaves, ilvl 83**, about 12 ex.
2. Orb of Transmutation → Regal Orb → Exalted Orbs until **T2 Chaos Res** (or any target) lands.
3. **Omen of Sinistral Exaltation + Greater Exalted Orb** for **T1 Movement Speed**.
4. **Greater Exalted Orb** for **T2 flat Life**.
5. Bail-out rule: about 49 div.
