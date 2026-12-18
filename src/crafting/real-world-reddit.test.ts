import { describe, expect, it } from "vitest";
import { adviseMidCraft } from "./midcraft.js";
import { computeCraftOdds } from "./odds.js";
import { parsePoe2Item } from "./parser.js";
import { resolveBundledModPool } from "../data/pools.js";
import { planCommanderDispatch } from "../economy/commanders.js";
import { pricePoe2Item } from "../economy/pricing.js";
import { fetchPobImportCode } from "../meta/fetchers.js";
import { searchKnowledge } from "../knowledge/search.js";

/**
 * Real-world Path of Exile 2 player crafting scenarios sampled from r/PathOfExile2
 * (Solar Amulet +50 Fractured Spirit +3 Spell Skills, T1 Phys + Crit Warmonger Bow,
 * Roaring Staff with junk Desecrated mod, Sanctified Quarterstaff, Ctrl+Alt+C tooltips,
 * player shorthand bases/targets, and SSF mode).
 */
describe("Real-world r/PathOfExile2 crafting scenarios", () => {
  it("Solar Amulet (+50 Fractured Spirit + +3 Spell Skills, SSF): tracks fractured mod, avoids 1-ex blind slam, warns on Whittling target", () => {
    const raw = `Item Class: Amulets
Rarity: Rare
Spirit Torc
Solar Amulet
--------
Requirements:
Level: 65
--------
Item Level: 82
--------
+15 to Spirit (implicit)
--------
+50 to Spirit (fractured)
+3 to Level of all Spell Skills
`;
    const pool = resolveBundledModPool("Solar Amulet")!;
    expect(pool.itemClass).toBe("Amulets");

    const res = adviseMidCraft({
      item_text: raw,
      pool,
      targets: ["+3 spell skills", "T1 Cast Speed", "T1 ES"],
      ssf: true,
    });

    expect(res.open_prefixes).toBe(2);
    expect(res.open_suffixes).toBe(2);
    expect(res.item.fracturedMods).toEqual(["+50 to Spirit"]);
    expect(res.matched_targets).toContain("+3 spell skills");
    expect(res.missing_targets).toEqual(["T1 Cast Speed", "T1 ES"]);
    // Must NOT recommend a naive 1-ex blind slam on a fractured +50 Spirit +3 Spell Skills amulet
    expect(res.recommended_action).not.toMatch(/^Exalted Orb slam/i);
    expect(res.recommended_action).toMatch(/Perfect Exalted|Dextral Exaltation|Dextral Necromancy/i);
    // Exact Whittling warning: +3 Spell Skills is the only non-fractured mod (keeper!)
    expect(res.whittling_target?.is_keeper).toBe(true);
    expect(res.strategic_notes?.some((n) => /Catalysing Exaltation/i.test(n))).toBe(true);
    expect(res.strategic_notes?.some((n) => /SSF Mode/i.test(n))).toBe(true);
    expect(res.bailout_exalted).toBeNull();
  });

  it("Warmonger Bow (T1 % Phys + Crit + Junk Int): exact 2P/1S open slots, distinguishes flat phys vs % phys, enforces PoE2 1.0.0 4-fracturable-mod rule (no 1-in-3 Desecrate trick)", () => {
    const raw = `Item Class: Bows
Rarity: Rare
Blight Piercer
Warmonger Bow
--------
Quality: +20% (augmented)
Physical Damage: 158-294 (augmented)
Critical Hit Chance: 8.65% (augmented)
--------
Item Level: 82
--------
174% increased Physical Damage
+3.65% to Critical Hit Chance
+14 to Intelligence
`;
    const pool = resolveBundledModPool("Warmonger Bow")!;
    const res = adviseMidCraft({
      item_text: raw,
      pool,
      targets: ["T1 % phys", "T1 flat phys", "T1 attack speed"],
    });

    expect(res.open_prefixes).toBe(2);
    expect(res.open_suffixes).toBe(1);
    expect(res.matched_targets).toEqual(["T1 % phys"]);
    expect(res.missing_targets).toEqual(["T1 flat phys", "T1 attack speed"]);
    expect(
      res.strategic_notes?.some(
        (n) => /4 fracturable/i.test(n) && /no longer works/i.test(n) && /1-in-4/i.test(n),
      ),
    ).toBe(true);
  });

  it("Roaring Staff (+7 Cold Skills + T1 Crit + junk Desecrated Fire Res): recommends Omen of Light + Annul to safely remove junk Desecrated mod", () => {
    const raw = `Item Class: Staves
Rarity: Rare
Frost Weaver
Roaring Staff
--------
Item Level: 82
--------
+7 to Level of all Cold Spell Skills
94% increased Critical Hit Chance for Spells
+38% to Critical Spell Damage Bonus
+12% to Fire Resistance (desecrated)
`;
    const pool = resolveBundledModPool("Roaring Staff")!;
    const res = adviseMidCraft({
      item_text: raw,
      pool,
      targets: ["+7 cold skills", "T1 Cast Speed"],
    });

    expect(res.open_suffixes).toBe(0);
    expect(res.recommended_action).toMatch(/Omen of Light \+ Orb of Annulment/i);
    expect(res.recommended_action).toContain("+12% to Fire Resistance");
  });

  it("Sanctified Quarterstaff is recognized as locked and cannot be modified", () => {
    const raw = `Item Class: Quarterstaves
Rarity: Rare
Tempest Pillar
Gothic Quarterstaff
--------
Item Level: 82
--------
175% increased Physical Damage
+3.8% to Critical Hit Chance
--------
Sanctified
`;
    const parsed = parsePoe2Item(raw);
    expect(parsed.sanctified).toBe(true);
    expect(parsed.corrupted).toBe(true);
    expect(parsed.explicits).toHaveLength(2);

    const pool = resolveBundledModPool("Quarterstaves")!;
    const res = adviseMidCraft({ item_text: raw, pool, targets: ["T1 Attack Speed"] });
    expect(res.recommended_action).toMatch(/Sanctified.*cannot modify/i);
  });

  it("Ctrl+Alt+C advanced mod description headers give exact prefix/suffix counts without polluting explicits", () => {
    const raw = `Item Class: Rings
Rarity: Rare
Vortex Band
Breach Ring
--------
Item Level: 82
--------
{ Prefix Modifier "Vigorous" (Tier: 1) — Life }
+128 to maximum Life
{ Suffix Modifier "of the Tempest" (Tier: 1) — Elemental, Lightning, Resistance }
+42% to Lightning Resistance
{ Suffix Modifier "of the Walrus" (Tier: 2) — Elemental, Cold, Resistance }
+33% to Cold Resistance
`;
    const parsed = parsePoe2Item(raw);
    expect(parsed.explicits).toEqual([
      "+128 to maximum Life",
      "+42% to Lightning Resistance",
      "+33% to Cold Resistance",
    ]);
    expect(parsed.affixHints?.["+128 to maximum Life"]).toEqual({ side: "prefix", tier: 1 });
    expect(parsed.affixHints?.["+42% to Lightning Resistance"]).toEqual({ side: "suffix", tier: 1 });

    const pool = resolveBundledModPool("Breach Ring")!;
    const res = adviseMidCraft({ item_text: raw, pool, targets: ["T1 Life", "T1 Chaos Res"] });
    expect(res.open_prefixes).toBe(2);
    expect(res.open_suffixes).toBe(1);
    expect(res.matched_targets).toEqual(["T1 Life"]);
  });

  it("resolves real-world player base shorthand without substring collisions", () => {
    expect(resolveBundledModPool("Expert Dualstring Bow")?.itemClass).toBe("Bows");
    expect(resolveBundledModPool("ES Helmet")?.itemClass).toBe("Helmets (INT)");
    expect(resolveBundledModPool("ES Body Armour")?.itemClass).toBe("Body Armours (INT)");
    expect(resolveBundledModPool("EV/ES Boots")?.itemClass).toBe("Boots (DEX/INT)");
    expect(resolveBundledModPool("Focus")?.itemClass).toBe("Foci");
    expect(resolveBundledModPool("Tiara")?.itemClass).toBe("Helmets (INT)");
    expect(resolveBundledModPool("Intrepid Gloves")?.itemClass).toBe("Gloves (BASE)");
    expect(resolveBundledModPool("Swift Intrepid Gloves of the Lynx")?.itemClass).toBe("Gloves (BASE)");
  });

  it("matches player shorthand targets accurately with zero substring false positives", () => {
    const boots = resolveBundledModPool("Boots (INT)")!;
    const ms = computeCraftOdds({ pool: boots, ilvl: 82, target: "T1 MS", lever: "exalt" });
    expect(ms.matchedTiers.length).toBe(1);
    expect(ms.matchedTiers[0]!.side).toBe("prefix");

    const helm = resolveBundledModPool("Helmets (INT)")!;
    const es = computeCraftOdds({ pool: helm, ilvl: 82, target: "T1 ES", lever: "exalt" });
    expect(es.matchedTiers.length).toBeGreaterThan(0);
    // Every matched tier must genuinely be an Energy Shield mod (zero "rESistance" substring false positives)
    expect(es.matchedTiers.every((t) => /energy shield/i.test(t.text))).toBe(true);

    const bow = resolveBundledModPool("Warmonger Bow")!;
    const flatPhys = computeCraftOdds({ pool: bow, ilvl: 82, target: "T1 flat phys", lever: "exalt" });
    expect(flatPhys.matchedTiers.length).toBe(1);
    expect(flatPhys.matchedTiers[0]!.text).toMatch(/Adds # to # Physical Damage/i);

    const ring = resolveBundledModPool("Rings")!;
    const life = computeCraftOdds({ pool: ring, ilvl: 82, target: "T1 Life", lever: "exalt" });
    expect(life.matchedTiers.length).toBe(1);
    expect(life.matchedTiers[0]!.side).toBe("prefix");
  });

  it("knowledge base covers endgame Reddit crafting topics (Fracture+Desecrate, Omen of Light, Crystallisation, Sanctification, removed Recombinator note)", () => {
    expect(searchKnowledge("sanctification").results.length).toBeGreaterThan(0);
    const recomb = searchKnowledge("recombinator");
    expect(recomb.results.length).toBeGreaterThan(0);
    expect(recomb.results[0]!.summary).toMatch(/removed|disabled/i);
    expect(searchKnowledge("omen of light").results[0]!.id).toBe("desecrate-fracture-omen-of-light");
    expect(searchKnowledge("crystallisation").results[0]!.id).toBe("whittling-crystallisation-catalysing-omens");
    expect(searchKnowledge("putrefaction").results[0]!.id).toBe("putrefaction-and-ilvl-breakpoints");
    expect(searchKnowledge("zero comp inflation mirror").results.length).toBeGreaterThan(0);
  });

  it("zero-comp pricer distinguishes vendor trash, Day-1 Chaos-priced Essence boots, and GG 2-socket Exceptional boots", () => {
    const vendorJunk = `Item Class: Boots
Rarity: Rare
Dull Striders
Straw Sandals
--------
Item Level: 68
--------
+8 to Intelligence
+9% to Fire Resistance
`;
    const day1EssenceBoots = `Item Class: Boots
Rarity: Rare
Storm Pace
Velvet Slippers
--------
Energy Shield: 245
--------
Item Level: 75
--------
30% increased Movement Speed
+34% to Lightning Resistance
+33% to Cold Resistance
+45 to maximum Life
`;
    const ggExceptionalBoots = `Item Class: Boots
Rarity: Rare
Mirror Walkers
Sekhema Sandals
--------
Quality: +24% (augmented)
Sockets: S S
Energy Shield: 472 (augmented)
--------
Item Level: 82
--------
35% increased Movement Speed
+85 to maximum Energy Shield
98% increased Energy Shield
+44% to Fire Resistance
+43% to Lightning Resistance
+34% to Chaos Resistance
`;

    const pJunk = pricePoe2Item({ item_text: vendorJunk, league_stage: "day1_3" });
    const pDay1 = pricePoe2Item({ item_text: day1EssenceBoots, league_stage: "day1_3", divine_in_exalted: 45, chaos_per_divine: 20 });
    const pGg = pricePoe2Item({ item_text: ggExceptionalBoots, league_stage: "week1_2", divine_in_exalted: 120 });

    expect(pJunk.tierBand).toBe("vendor");
    expect(pDay1.estimatedMaxEx).toBeGreaterThan(pJunk.estimatedMaxEx);
    expect(pDay1.recommendedListCurrency).toBe("chaos");
    expect(pGg.tierBand).toBe("gg_premium");
    expect(pGg.defenseCeilingRatio).toBeGreaterThan(0.95);
    expect(pGg.estimatedMinDiv).toBeGreaterThanOrEqual(40);
    expect(pGg.tradeSearchUrl).toContain("pathofexile.com/trade2/search/poe2/");
    expect(pGg.sellingTips.some((t) => /Unique-factor premium/i.test(t))).toBe(true);
  });

  it("plans Conquerors 1.0 Offline Commander Waystone dispatch and resolves poe.ninja/poe2/pob links", async () => {
    const safeRun = planCommanderDispatch({
      waystoneTier: 11,
      waystoneMods: 4,
      tabletCount: 2,
      inputCostEx: 8,
      commanderPower: 85,
      offlineHours: 8,
      commanders: 3,
    });
    expect(safeRun.recommendation).toBe("DISPATCH_OFFLINE");
    expect(safeRun.expectedOfflineProfitEx).toBeGreaterThan(0);

    const lethalRun = planCommanderDispatch({
      waystoneTier: 15,
      waystoneMods: 7,
      hasLethalHazards: true,
      tabletCount: 3,
      inputCostEx: 40,
      commanderPower: 75,
    });
    expect(lethalRun.recommendation).toBe("RUN_MANUALLY");

    const fakeCode = `eN${"A".repeat(140)}`;
    const mockFetch: typeof fetch = async () =>
      new Response(`<html><body><script>window.__POB__="${fakeCode}";</script></body></html>`, { status: 200 });
    const resolved = await fetchPobImportCode("https://poe.ninja/poe2/pob/2c51a", { fetchImpl: mockFetch });
    expect(resolved.id).toBe("2c51a");
    expect(resolved.code).toBe(fakeCode);
  });
});
