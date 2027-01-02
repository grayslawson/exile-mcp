import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { pricePoe2Item } from "../economy/pricing.js";
import { checkPoe2Copy } from "../knowledge/glossary.js";
import {
  applyContextStatDisambiguation,
  buildTrade2ExchangeUrl,
  buildTrade2SearchUrl,
  clearTrade2AllocateStatsRegistry,
  clearTrade2DynamicStatsRegistry,
  consolidateTrade2StatBuckets,
  CONTEXT_STAT_DISAMBIGUATION_RULES,
  deduplicateCountFracturedOverlaps,
  DEFAULT_POE2_LEAGUE,
  estimateTrade2QueryComplexity,
  extractStatValueFromTemplate,
  getGeneratedTrade2StatsSummary,
  getTrade2SkillLevelCap,
  getTrade2StatDomains,
  registerTrade2AllocateStats,
  registerTrade2DynamicStats,
  resolveTrade2Category,
  resolveTrade2Sort,
  resolveTrade2StatId,
  resolveTradeLeague,
  searchBundledTrade2Stats,
} from "./url.js";
import { buildDirectItemTradeUrl } from "./itemUrl.js";
import { clearTrade2SearchCache, resetTrade2RateLimitState, searchTrade2 } from "./search.js";

const origPoeLeague = process.env.POE_LEAGUE;
const origPoe2League = process.env.POE2_LEAGUE;

afterEach(() => {
  if (origPoeLeague === undefined) delete process.env.POE_LEAGUE;
  else process.env.POE_LEAGUE = origPoeLeague;
  if (origPoe2League === undefined) delete process.env.POE2_LEAGUE;
  else process.env.POE2_LEAGUE = origPoe2League;
});

describe("trade/url stat resolution & league handling", () => {
  it("resolves all 3 stat filters in the exact Vitalic Ring demo repro without dropping any", () => {
    const res = buildTrade2SearchUrl({
      category: "accessory.ring",
      base_type: "Vitalic Ring",
      rarity: "nonunique",
      stats: [
        { text: "Adds # to # Physical Damage to Attacks", min: 25 },
        { text: "#% increased Attack Speed", min: 10 },
        { text: "+#% to Chaos Resistance", min: 15 },
      ],
      max_price: "60 divine",
    });

    const query = (res.query as { query: { stats: Array<{ type: string; filters: Array<{ id: string; value?: { min?: number; max?: number } }> }> } }).query;
    expect(query.stats).toHaveLength(1);
    expect(query.stats[0]?.type).toBe("and");
    expect(query.stats[0]?.filters).toEqual([
      { id: "explicit.stat_3032590688", value: { min: 25 } },
      { id: "explicit.stat_681332047", value: { min: 10 } },
      { id: "explicit.stat_2923486259", value: { min: 15 } },
    ]);

    expect(res.resolved_stats).toHaveLength(3);
    expect(res.unresolved_stats).toBeUndefined();
    expect(res.warnings).toBeUndefined();
    expect(res.filters).toContain("3 stat(s)");
    expect(res.filters).toContain("<= 60 div");
    expect(res.url).toContain("explicit.stat_3032590688");
    expect(res.url).toContain("explicit.stat_681332047");
    expect(res.url).toContain("explicit.stat_2923486259");
  });

  it("resolves common PoE2 stat texts cleanly to verified official Trade2 stat IDs", () => {
    const cases: Array<[string, string, { category?: string; base_type?: string }?]> = [
      ["+# to maximum Life", "explicit.stat_3299347043"],
      ["#% increased maximum Life", "explicit.stat_983749596"],
      ["+#% to all Elemental Resistances", "explicit.stat_2901986750"],
      ["+#% to Fire Resistance", "explicit.stat_3372524247"],
      ["+#% to Cold Resistance", "explicit.stat_4220027924"],
      ["+#% to Lightning Resistance", "explicit.stat_1671376347"],
      ["+#% to Chaos Resistance", "explicit.stat_2923486259"],
      ["+# to Spirit", "explicit.stat_3981240776"],
      ["+# to Level of all Projectile Skills", "explicit.stat_1202301673"],
      ["+# to Level of all Spell Skills", "explicit.stat_124131830"],
      ["+# to Level of all Melee Skills", "explicit.stat_9187492"],
      ["+# to Level of all Minion Skills", "explicit.stat_2162097452"],
      ["+# to Level of all Lightning Spell Skills", "explicit.stat_1545858329"],
      ["Damaging Ailments deal damage faster", "explicit.stat_538241406"],
      ["Damaging Ailments deal damage #% faster", "explicit.stat_538241406"],
      ["#% increased Magnitude of Bleeding", "explicit.stat_3166958180"],
      ["#% increased Magnitude of Bleeding you inflict", "explicit.stat_3166958180"],
      ["#% increased Armour", "explicit.stat_2866361420", { category: "accessory.ring" }],
      ["#% increased Armour", "explicit.stat_1062208444", { category: "armour.chest" }],
      ["#% increased Block chance", "explicit.stat_4147897060", { category: "jewel" }],
      ["#% increased Block chance", "explicit.stat_2481353198", { category: "armour.shield" }],
      ["#% increased Attack Speed", "explicit.stat_681332047", { category: "accessory.ring" }],
      ["#% increased Attack Speed", "explicit.stat_210067635", { category: "weapon.bow" }],
      ["#% increased Spirit", "explicit.stat_1416406066", { category: "accessory.amulet" }],
      ["#% increased Spirit", "explicit.stat_3984865854", { base_type: "Rattling Sceptre" }],
      ["#% increased Movement Speed", "explicit.stat_2250533757"],
      ["#% increased Cast Speed", "explicit.stat_2891184298"],
      ["#% increased Deflection", "explicit.stat_3040571529"],
      ["Regenerate # Life per second", "explicit.stat_3325883026"],
      ["#% of Physical Attack Damage Leeched as Life", "explicit.stat_2557965901"],
      ["+#% total Elemental Resistance", "pseudo.pseudo_total_elemental_resistance"],
      ["+# total maximum Life", "pseudo.pseudo_total_life"],
    ];

    for (const [text, expectedId, ctx] of cases) {
      const resolved = resolveTrade2StatId(text, ctx);
      expect(resolved, `Expected "${text}" to resolve`).not.toBeNull();
      expect(resolved?.id, `Stat "${text}" mismatch`).toBe(expectedId);
    }
  });

  it("supports multiple stat filter shapes (text, stat, mod, name, strings, maps, nested value, raw IDs)", () => {
    const res = buildTrade2SearchUrl({
      stats: [
        { stat: "+# to maximum Life", min: 80 },
        { mod: "+#% to Fire Resistance", value: { min: 30, max: 45 } },
        { name: "spirit", min: "30" as unknown as number },
        "+#% to Cold Resistance",
      ],
      any_stats: ["+#% to Lightning Resistance", "explicit.stat_3917489142"],
      min_any_match: 1,
      weighted_stats: { "+# to Strength": 1.5, "+# to Dexterity": 1 },
      min_weighted_sum: 40,
      exclude_stats: [{ text: "#% increased Stun Threshold" }],
    });

    const stats = (res.query as { query: { stats: Array<{ type: string; filters: Array<{ id: string; value?: Record<string, number> }> }> } }).query.stats;
    expect(stats).toHaveLength(4);
    expect(stats[0]?.type).toBe("weight");
    expect(stats[0]?.filters).toEqual([
      { id: "explicit.stat_4080418644", value: { weight: 1.5 } },
      { id: "explicit.stat_3261801346", value: { weight: 1 } },
    ]);
    expect(stats[1]?.type).toBe("and");
    expect(stats[1]?.filters).toEqual([
      { id: "explicit.stat_3299347043", value: { min: 80 } },
      { id: "explicit.stat_3372524247", value: { min: 30, max: 45 } },
      { id: "explicit.stat_3981240776", value: { min: 30 } },
      { id: "explicit.stat_4220027924" },
    ]);
    expect(stats[2]?.type).toBe("count");
    expect(stats[2]?.filters).toEqual([
      { id: "explicit.stat_1671376347" },
      { id: "explicit.stat_3917489142" },
    ]);
    expect(stats[3]?.type).toBe("not");
    expect(stats[3]?.filters).toEqual([{ id: "explicit.stat_680068163" }]);
    expect(res.unresolved_stats).toBeUndefined();
    expect(res.warnings).toBeUndefined();
  });

  it("never silently drops unrecognized stat filters and surfaces unresolved_stats + glossary-clean warnings", () => {
    const res = buildTrade2SearchUrl({
      category: "accessory.ring",
      stats: [
        { text: "+#% to Chaos Resistance", min: 15 },
        { text: "Adds # to # Unicorn Rainbow Damage", min: 10 },
      ],
    });

    const filters = (res.query as { query: { stats: Array<{ filters: Array<{ id: string }> }> } }).query.stats[0]!.filters;
    expect(filters).toEqual([{ id: "explicit.stat_2923486259", value: { min: 15 } }]);
    expect(res.unresolved_stats).toEqual(["Adds # to # Unicorn Rainbow Damage"]);
    expect(res.warnings).toHaveLength(1);
    expect(res.warnings?.[0]).toContain("Adds # to # Unicorn Rainbow Damage");
    expect(checkPoe2Copy(res.warnings!.join(" ")).ok).toBe(true);
  });

  it("resolves canonical leagues, aliases, mode prefixes, and POE2_LEAGUE > POE_LEAGUE precedence", () => {
    delete process.env.POE_LEAGUE;
    delete process.env.POE2_LEAGUE;

    expect(resolveTradeLeague()).toBe(DEFAULT_POE2_LEAGUE);
    expect(resolveTradeLeague("conquerors")).toBe("Conquerors of Wraeclast");
    expect(resolveTradeLeague("forbidden")).toBe("Forbidden Rites");
    expect(resolveTradeLeague("forbiddenrites")).toBe("Forbidden Rites");
    expect(resolveTradeLeague("HC Forbidden")).toBe("HC Forbidden Rites");
    expect(resolveTradeLeague("SSF Conquerors")).toBe("SSF Conquerors of Wraeclast");
    expect(resolveTradeLeague("runes")).toBe("Runes of Aldur");
    expect(resolveTradeLeague("std")).toBe("Standard");

    process.env.POE_LEAGUE = "Standard";
    expect(resolveTradeLeague()).toBe("Standard");
    process.env.POE2_LEAGUE = "Forbidden Rites";
    expect(resolveTradeLeague()).toBe("Forbidden Rites");
    // Explicit league always wins over env vars
    expect(resolveTradeLeague("Conquerors of Wraeclast")).toBe("Conquerors of Wraeclast");

    const urlRes = buildTrade2SearchUrl({ league: "Forbidden Rites", base_type: "Vitalic Ring" });
    expect(urlRes.league).toBe("Forbidden Rites");
    expect(urlRes.url).toContain("/trade2/search/poe2/Forbidden%20Rites?");

    const exchRes = buildTrade2ExchangeUrl({ league: "forbidden", want: ["div"], have: ["ex"] });
    expect(exchRes.league).toBe("Forbidden Rites");
    expect(exchRes.url).toContain("/trade2/exchange/poe2/Forbidden%20Rites?");
  });

  it("emits a clear warning instead of silently dropping currency-less max_price strings", () => {
    const res = buildTrade2SearchUrl({
      base_type: "Emerald",
      max_price: "5",
    });
    expect(res.warnings?.some((w) => /max_price/i.test(w) && /5 div/i.test(w))).toBe(true);
    for (const w of res.warnings ?? []) {
      expect(checkPoe2Copy(w).ok).toBe(true);
    }
  });

  it("warns on legacy +#% to Critical Hit Chance on weapon scope regardless of min value", () => {
    const withLowMin = buildTrade2SearchUrl({
      category: "weapon.bow",
      stats: [{ text: "+#% to Critical Hit Chance", min: 4.5 }],
    });
    expect(withLowMin.warnings?.some((w) => /57-66% at T1/i.test(w) && /explicit\.stat_2375316951/.test(w))).toBe(true);
    for (const w of withLowMin.warnings ?? []) {
      expect(checkPoe2Copy(w).ok).toBe(true);
    }

    const withNoMin = buildTrade2SearchUrl({
      base_type: "Warmonger Bow",
      stats: ["+#% to Critical Hit Chance"],
    });
    expect(withNoMin.warnings?.some((w) => /57-66% at T1/i.test(w) && /explicit\.stat_2375316951/.test(w))).toBe(true);
    for (const w of withNoMin.warnings ?? []) {
      expect(checkPoe2Copy(w).ok).toBe(true);
    }
  });

  it("resolves Trarthan Cannon as a weapon scope in Trade2 URLs and item pricing", () => {
    const crit = resolveTrade2StatId("#% increased Critical Hit Chance", { base_type: "Trarthan Cannon" });
    expect(crit?.id).toBe("explicit.stat_2375316951");
    expect(crit?.scope).toBe("local");

    const aspd = resolveTrade2StatId("#% increased Attack Speed", { base_type: "Trarthan Cannon" });
    expect(aspd?.id).toBe("explicit.stat_210067635");

    const priced = pricePoe2Item({
      item_text: [
        "Item Class: Crossbows",
        "Rarity: Rare",
        "Siege Blaster",
        "Trarthan Cannon",
        "--------",
        "Item Level: 82",
        "--------",
        "176% increased Physical Damage",
        "Adds 36 to 62 Physical Damage",
        "18% increased Attack Speed",
        "60% increased Critical Hit Chance",
      ].join("\n"),
    });
    expect(priced.resolvedPool).toBe("Trarthan Cannon");
    expect(priced.legacyWarnings).toBeUndefined();
  });

  it("emits provisional PoE2 1.0.0 warnings for unmapped provisional stats and promotes live 1.0.0 stats", () => {
    const res = buildTrade2SearchUrl({
      category: "weapon.wand",
      stats: [
        { text: "#% more Fire Damage", min: 25 },
        { text: "#% more Cold Damage", min: 25 },
        { text: "#% more Lightning Damage", min: 25 },
        { text: "#% more Chaos Damage", min: 25 },
      ],
    });
    expect(res.unresolved_stats).toHaveLength(4);
    expect(res.warnings).toHaveLength(4);
    for (const w of res.warnings ?? []) {
      expect(w).toMatch(/Provisional PoE2 1\.0\.0 stat/i);
      expect(w).not.toMatch(/did not match a verified/i);
      expect(checkPoe2Copy(w).ok).toBe(true);
    }

    const promoted = buildTrade2SearchUrl({
      category: "weapon.wand",
      stats: [
        { text: "#% more Spell Damage", min: 30 },
        { text: "+#% to Maximum Quality", min: 20 },
        { text: "Flasks gain # charges per Second", min: 0.4 },
        { text: "Gain Deflection Rating equal to #% of Evasion Rating", min: 20 },
      ],
    });
    expect(promoted.unresolved_stats).toBeUndefined();
    expect(promoted.warnings).toBeUndefined();
    expect(promoted.resolved_stats?.map((s) => s.id)).toEqual([
      "explicit.stat_2886964002",
      "explicit.stat_2039822488",
      "explicit.stat_731781020",
      "explicit.stat_3033371881",
    ]);
  });

  it("resolves Charm Slots on Belt scope, weapon-specific Attack Speed, Trap mods, open affix pseudos, and fractured domain overrides", () => {
    expect(resolveTrade2StatId("Has # Charm Slot", { category: "accessory.belt" })?.id).toBe("implicit.stat_1416292992");
    expect(resolveTrade2StatId("# Charm Slot (Global)")?.id).toBe("explicit.stat_554899692");
    expect(resolveTrade2StatId("#% increased Attack Speed with Bows")?.id).toBe("explicit.stat_3759735052");
    // Regression: in-game text shows "+29%" but Trade2 text omits the "+", so "+#%" and "+#" must still resolve.
    const surpassing = "Bow Attacks have +#% Surpassing chance to fire an additional Projectile";
    expect(resolveTrade2StatId(surpassing)?.id).toBe("explicit.stat_2463230181");
    expect(resolveTrade2StatId("Bow Attacks have +29% Surpassing chance to fire an additional Projectile")?.id).toBe("explicit.stat_2463230181");
    expect(resolveTrade2StatId("Bow Attacks have +# Surpassing chance to fire an additional Projectile")?.id).toBe("explicit.stat_2463230181");
    expect(resolveTrade2StatId("#% increased Attack Speed with Crossbows")?.id).toBe("explicit.stat_1135928777");
    expect(resolveTrade2StatId("#% increased Attack Speed with Spears")?.id).toBe("explicit.stat_1165163804");
    expect(resolveTrade2StatId("#% increased Attack Speed with Quarterstaves")?.id).toBe("explicit.stat_3283482523");
    expect(resolveTrade2StatId("# to Level of all Trap Skills")?.id).toBe("explicit.stat_239953100");
    expect(resolveTrade2StatId("#% increased Trap Damage")?.id).toBe("explicit.stat_2941585404");
    expect(resolveTrade2StatId("Skills which Throw Traps have +# Cooldown Use")?.id).toBe("explicit.stat_4001105802");
    expect(resolveTrade2StatId("open prefix slot")?.id).toBe("pseudo.pseudo_number_of_empty_prefix_mods");
    expect(resolveTrade2StatId("# Empty Prefix Modifier")?.id).toBe("pseudo.pseudo_number_of_empty_prefix_mods");
    expect(resolveTrade2StatId("open suffix slots")?.id).toBe("pseudo.pseudo_number_of_empty_suffix_mods");
    expect(resolveTrade2StatId("# Fractured Modifiers")?.id).toBe("pseudo.pseudo_number_of_fractured_mods");
    expect(resolveTrade2StatId("+# to maximum Life (fractured)")?.id).toBe("fractured.stat_3299347043");
  });

  it("places weight/weight2 at stats[0], resolves weight_desc/spirit_desc/indexed_desc/block_desc, new filters, and /live URLs", () => {
    const res = buildTrade2SearchUrl({
      category: "accessory.belt",
      min_charm_slots: 2,
      min_rune_sockets: 2,
      min_total_augment_sockets: 3,
      min_block: 35,
      min_ward: 200,
      open_prefixes: 1,
      open_suffixes: 1,
      uncorrupted: true,
      non_mirrored: true,
      desecrated: false,
      sanctified: false,
      unrevealed: false,
      twice_corrupted: false,
      indexed: "1day",
      collapse: true,
      sale_type: "priced_with_info",
      weight_mode: "weight2",
      stats: [{ text: "+# to maximum Life", min: 100, fractured: true }],
      weighted_stats: [{ text: "+#% to Chaos Resistance", weight: 2 }],
      sort: "weight_desc",
    });

    const payload = res.query as {
      query: {
        stats: Array<{ type: string; filters: Array<{ id: string; value?: Record<string, unknown> }> }>;
        filters: Record<string, { filters: Record<string, unknown> }>;
      };
      sort: Record<string, string>;
    };
    expect(payload.query.stats[0]?.type).toBe("weight2");
    expect(payload.sort).toEqual({ "statgroup.0": "desc" });
    expect(payload.query.stats[1]?.type).toBe("and");
    expect(payload.query.stats[1]?.filters).toEqual([
      { id: "fractured.stat_3299347043", value: { min: 100 } },
      { id: "pseudo.pseudo_number_of_empty_prefix_mods", value: { min: 1 } },
      { id: "pseudo.pseudo_number_of_empty_suffix_mods", value: { min: 1 } },
      { id: "implicit.stat_1416292992", value: { min: 2 } },
    ]);
    expect(payload.query.filters.equipment_filters?.filters).toMatchObject({
      rune_sockets: { min: 2 },
      total_augment_sockets: { min: 3 },
      block: { min: 35 },
      ward: { min: 200 },
    });
    expect(payload.query.filters.misc_filters?.filters).toMatchObject({
      corrupted: { option: "false" },
      mirrored: { option: "false" },
      desecrated: { option: "false" },
      sanctified: { option: "false" },
      veiled: { option: "false" },
      twice_corrupted: { option: "false" },
    });
    expect(payload.query.filters.trade_filters?.filters).toMatchObject({
      indexed: { option: "1day" },
      collapse: { option: "true" },
      sale_type: { option: "priced_with_info" },
    });

    expect(resolveTrade2Sort("indexed_desc").sortObj).toEqual({ indexed: "desc" });
    expect(resolveTrade2Sort("spirit_desc").sortObj).toEqual({ spirit: "desc" });
    expect(resolveTrade2Sort("block_desc").sortObj).toEqual({ block: "desc" });
    expect(resolveTrade2Sort("weighted_sum_desc", 0).sortObj).toEqual({ "statgroup.0": "desc" });

    // live: true emits /live URL for non-weighted queries
    const liveDefault = buildTrade2SearchUrl({ category: "accessory.ring", min_ilvl: 82, live: true });
    expect(liveDefault.url).toMatch(/\/live$/);
    expect(liveDefault.live_url).toBe(liveDefault.url);

    // live: true with custom sort preserves ?q=... on url and notes it
    const liveSorted = buildTrade2SearchUrl({ category: "armour.helmet", min_es: 300, sort: "es_desc", live: true });
    expect(liveSorted.url).toContain("?q=");
    expect(liveSorted.live_url).toMatch(/\/live$/);
    expect(liveSorted.warnings?.some((w) => /\?q=/.test(w))).toBe(true);
  });
});

describe("pricing 1.0.0 rules, synergy buckets, and legacy warnings", () => {
  it("does not flag Ruby Ring or Sapphire Ring as a Jewel when checking Critical Hit Chance", () => {
    const rubyRing = pricePoe2Item({
      item_text: [
        "Item Class: Rings",
        "Rarity: Rare",
        "Ember Loop",
        "Ruby Ring",
        "--------",
        "Item Level: 80",
        "--------",
        "+25% to Fire Resistance (implicit)",
        "--------",
        "24% increased Critical Hit Chance",
        "+95 to maximum Life",
        "+38% to Cold Resistance",
      ].join("\n"),
    });
    expect(rubyRing.legacyWarnings).toBeUndefined();

    const sapphireRing = pricePoe2Item({
      item_text: [
        "Item Class: Rings",
        "Rarity: Rare",
        "Frost Loop",
        "Sapphire Ring",
        "--------",
        "Item Level: 80",
        "--------",
        "+25% to Cold Resistance (implicit)",
        "--------",
        "24% increased Critical Hit Chance",
        "+95 to maximum Life",
      ].join("\n"),
    });
    expect(sapphireRing.legacyWarnings).toBeUndefined();

    const rubyJewel = pricePoe2Item({
      item_text: [
        "Item Class: Jewels",
        "Rarity: Rare",
        "Fury Shard",
        "Ruby",
        "--------",
        "Item Level: 80",
        "--------",
        "12% increased Critical Hit Chance",
        "10% increased Attack Damage",
      ].join("\n"),
    });
    expect(rubyJewel.legacyWarnings?.some((w) => /Critical Hit Chance modifiers were removed from Jewels/i.test(w))).toBe(
      true,
    );
  });

  it("scores Ring % increased elemental damage and Wand % more Spell Damage in damage buckets rather than utility", () => {
    const ring = pricePoe2Item({
      item_text: [
        "Item Class: Rings",
        "Rarity: Rare",
        "Pyre Coil",
        "Ruby Ring",
        "--------",
        "Item Level: 82",
        "--------",
        "35% increased Fire Damage",
        "+92 to maximum Life",
        "+40% to Cold Resistance",
      ].join("\n"),
    });
    const fireMod = ring.modBreakdown.find((m) => /35% increased Fire Damage/i.test(m.line));
    expect(fireMod?.synergyBucket).toBe("caster_damage");
    expect(fireMod?.weightScore).toBeGreaterThan(0.5);

    const wand = pricePoe2Item({
      item_text: [
        "Item Class: Wands",
        "Rarity: Rare",
        "Arcane Spire",
        "Siphoning Wand",
        "--------",
        "Item Level: 82",
        "--------",
        "55% more Spell Damage",
        "+3 to Level of all Spell Skills",
        "29% increased Cast Speed",
      ].join("\n"),
    });
    const moreSpellMod = wand.modBreakdown.find((m) => /55% more Spell Damage/i.test(m.line));
    expect(moreSpellMod?.synergyBucket).toBe("caster_damage");
    expect(moreSpellMod?.weightScore).toBeGreaterThan(0.5);

    const attackRing = pricePoe2Item({
      item_text: [
        "Item Class: Rings",
        "Rarity: Rare",
        "Viper Band",
        "Iron Ring",
        "--------",
        "Item Level: 82",
        "--------",
        "35% increased Elemental Damage with Attacks",
      ].join("\n"),
    });
    const wedMod = attackRing.modBreakdown.find((m) => /Elemental Damage with Attacks/i.test(m.line));
    expect(wedMod?.synergyBucket).toBe("attack_damage");
  });

  it("flags legacy 1.0.0 Belt, Quiver, Wand, Gloves, Jewel rolls and renamed Uniques/bases cleanly", () => {
    const belt = pricePoe2Item({
      item_text: [
        "Item Class: Belts",
        "Rarity: Rare",
        "Gale Buckle",
        "Ornate Belt",
        "--------",
        "Item Level: 82",
        "--------",
        "+3 Charm Slots (implicit)",
        "--------",
        "+110 to maximum Life",
        "+38% to Fire Resistance",
      ].join("\n"),
    });
    expect(belt.legacyWarnings?.some((w) => /Charm Slot implicits cap at \+1–2/i.test(w))).toBe(true);

    const quiver = pricePoe2Item({
      item_text: [
        "Item Class: Quivers",
        "Rarity: Rare",
        "Blaze Fletching",
        "Broadhead Quiver",
        "--------",
        "Item Level: 82",
        "--------",
        "Adds 25 to 37 Fire Damage to Attacks",
        "35% increased Damage with Bow Skills",
      ].join("\n"),
    });
    // Regression: flat Fire/Cold/Lightning to Attacks still rolls on 1.0 Quivers (poe2db: Blasting/Polar/Discharging).
    expect((quiver.legacyWarnings ?? []).some((w) => /Fire/i.test(w) && /Quiver/i.test(w))).toBe(false);

    const wand = pricePoe2Item({
      item_text: [
        "Item Class: Wands",
        "Rarity: Rare",
        "Blood Twig",
        "Siphoning Wand",
        "--------",
        "Item Level: 82",
        "--------",
        "35% increased Cast Speed",
        "32% increased Magnitude of Bleeding you inflict (desecrated)",
      ].join("\n"),
    });
    expect(wand.legacyWarnings?.some((w) => /Cast Speed T1 cap on Wands and Foci/i.test(w))).toBe(true);
    expect(wand.legacyWarnings?.some((w) => /Magnitude of Bleeding/i.test(w))).toBe(true);

    const gloves = pricePoe2Item({
      item_text: [
        "Item Class: Gloves",
        "Rarity: Rare",
        "Viper Grips",
        "Intricate Gloves",
        "--------",
        "Item Level: 82",
        "--------",
        "15% chance to Daze on Hit",
        "15% chance to inflict Incision on Hit",
      ].join("\n"),
    });
    expect(gloves.legacyWarnings?.some((w) => /Daze on Hit/i.test(w))).toBe(true);
    expect(gloves.legacyWarnings?.some((w) => /Incision on Hit/i.test(w))).toBe(true);

    const jewel = pricePoe2Item({
      item_text: [
        "Item Class: Jewels",
        "Rarity: Rare",
        "Wicked Shard",
        "Emerald",
        "--------",
        "Item Level: 82",
        "--------",
        "6% increased Attack Speed with Bows",
        "12% increased Critical Damage Bonus with Spears",
      ].join("\n"),
    });
    expect(jewel.legacyWarnings?.some((w) => /weapon-specific Attack Speed/i.test(w))).toBe(true);
    expect(jewel.legacyWarnings?.some((w) => /Critical Damage Bonus/i.test(w))).toBe(true);

    const aerisvane = pricePoe2Item({
      item_text: [
        "Item Class: Helmets",
        "Rarity: Unique",
        "Aerisvane's Wings",
        "Runeforged Lace Hood",
        "--------",
        "Item Level: 82",
        "--------",
        "+80 to maximum Life",
      ].join("\n"),
    });
    expect(aerisvane.legacyWarnings?.some((w) => /Pledge of Absolution/i.test(w))).toBe(true);
    expect(aerisvane.legacyWarnings?.some((w) => /Runemastered/i.test(w))).toBe(true);

    const infernoclasp = pricePoe2Item({
      item_text: [
        "Item Class: Belts",
        "Rarity: Unique",
        "Infernoclasp",
        "Plate Belt",
        "--------",
        "Item Level: 80",
        "--------",
        "+40% to Fire Resistance",
      ].join("\n"),
    });
    expect(infernoclasp.legacyWarnings?.some((w) => /Molten Tenet/i.test(w))).toBe(true);

    const kingsguard = pricePoe2Item({
      item_text: [
        "Item Class: Body Armours",
        "Rarity: Unique",
        "Kingsguard",
        "Full Plate",
        "--------",
        "Item Level: 80",
        "--------",
        "+80 to maximum Life",
      ].join("\n"),
    });
    expect(kingsguard.legacyWarnings?.some((w) => /The Biting Gale/i.test(w))).toBe(true);

    const mirage = pricePoe2Item({
      item_text: [
        "Item Class: Boots",
        "Rarity: Unique",
        "The Dancing Mirage",
        "Wrapped Sandals",
        "--------",
        "Item Level: 80",
        "--------",
        "20% increased Movement Speed",
      ].join("\n"),
    });
    expect(mirage.legacyWarnings?.some((w) => /Vow of Noama/i.test(w))).toBe(true);

    for (const est of [belt, quiver, wand, gloves, jewel, aerisvane, infernoclasp, kingsguard, mirage]) {
      for (const w of est.legacyWarnings ?? []) {
        expect(checkPoe2Copy(w).ok).toBe(true);
      }
      expect(checkPoe2Copy(est.caveat).ok).toBe(true);
    }
  });

  it("resolves bidirectional Shield 3-way split pools between Tower/Crest/Targe and STR/INT/DEX keys", () => {
    const targePre10 = pricePoe2Item({
      item_text: [
        "Item Class: Targes",
        "Rarity: Rare",
        "Falcon Guard",
        "Baroque Targe",
        "--------",
        "Item Level: 82",
        "--------",
        "+35% to Fire Resistance",
      ].join("\n"),
    });
    expect(targePre10.resolvedPool).toBe("Targes");

    const dir = mkdtempSync(join(tmpdir(), "exile-shield-split-"));
    try {
      const packPath = join(dir, "pack.json");
      writeFileSync(
        packPath,
        JSON.stringify({
          patch: "1.0.0",
          baseClassByName: {},
          classes: {
            "Tower Shields": { itemClass: "Tower Shields", maxPrefixes: 3, maxSuffixes: 3, tiers: [] },
            "Crest Shields": { itemClass: "Crest Shields", maxPrefixes: 3, maxSuffixes: 3, tiers: [] },
            Targes: { itemClass: "Targes", maxPrefixes: 3, maxSuffixes: 3, tiers: [] },
            "Shields (STR/DEX/INT)": { itemClass: "Shields (STR/DEX/INT)", maxPrefixes: 3, maxSuffixes: 3, tiers: [] },
          },
        }),
      );

      const strShield = pricePoe2Item({
        item_text: "Item Class: Shields (STR)\nRarity: Rare\nBastion\nIron Tower Shield\n--------\nItem Level: 80\n--------\n+30% to Fire Resistance",
        dataPath: packPath,
      });
      const strIntShield = pricePoe2Item({
        item_text: "Item Class: Shields (STR/INT)\nRarity: Rare\nAegis\nOmen Crest Shield\n--------\nItem Level: 80\n--------\n+30% to Cold Resistance",
        dataPath: packPath,
      });
      const strDexShield = pricePoe2Item({
        item_text: "Item Class: Shields (STR/DEX)\nRarity: Rare\nParry\nAureate Targe\n--------\nItem Level: 80\n--------\n+30% to Lightning Resistance",
        dataPath: packPath,
      });

      expect(strShield.resolvedPool).toBe("Tower Shields");
      expect(strIntShield.resolvedPool).toBe("Crest Shields");
      expect(strDexShield.resolvedPool).toBe("Targes");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("enforces PoE2 1.0.0 slot skill-level caps (Quiver +1 Projectile Skills, etc.) and resolves Allocates <Notable>", () => {
    expect(getTrade2SkillLevelCap("armour.quiver", "explicit.stat_1202301673")).toBe(1);
    expect(getTrade2SkillLevelCap("armour.focus", "explicit.stat_124131830")).toBe(1);
    expect(getTrade2SkillLevelCap("armour.focus", "explicit.stat_2162097452")).toBe(2);
    expect(getTrade2SkillLevelCap("armour.helmet", "explicit.stat_2162097452")).toBe(2);
    expect(getTrade2SkillLevelCap("armour.gloves", "explicit.stat_9187492")).toBe(2);
    expect(getTrade2SkillLevelCap("accessory.amulet", "explicit.stat_1202301673")).toBe(3);
    expect(getTrade2SkillLevelCap("weapon.wand", "explicit.stat_124131830")).toBe(3);
    expect(getTrade2SkillLevelCap("weapon.wand", "explicit.stat_2254480358")).toBe(4);
    expect(getTrade2SkillLevelCap("weapon.staff", "explicit.stat_124131830")).toBe(4);
    expect(getTrade2SkillLevelCap("weapon.staff", "explicit.stat_2254480358")).toBe(5);
    expect(getTrade2SkillLevelCap("weapon.bow", "explicit.stat_1202301673")).toBe(4);
    expect(getTrade2SkillLevelCap("weapon.crossbow", "explicit.stat_1202301673")).toBe(5);
    expect(getTrade2SkillLevelCap("weapon.sceptre", "explicit.stat_2162097452")).toBe(4);
    expect(getTrade2SkillLevelCap("weapon.trap", "explicit.stat_239953100")).toBe(4);

    const quiverLink = buildTrade2SearchUrl({
      category: "armour.quiver",
      stats: [{ text: "+# to Level of all Projectile Skills", min: 2 }],
    });
    const andFilter = (
      quiverLink.query as { query: { stats: Array<{ filters: Array<{ id: string; value?: { min?: number } }> }> } }
    ).query.stats[0]!.filters[0]!;
    expect(andFilter.id).toBe("explicit.stat_1202301673");
    expect(andFilter.value?.min).toBe(1);
    expect(quiverLink.warnings?.some((w) => /Clamped .* minimum from 2 to 1/i.test(w))).toBe(true);
    for (const w of quiverLink.warnings ?? []) expect(checkPoe2Copy(w).ok).toBe(true);

    clearTrade2AllocateStatsRegistry();
    registerTrade2AllocateStats([{ notable: "Sundering", hash: "2511" }]);
    expect(resolveTrade2StatId("Allocates Sundering", { category: "accessory.amulet" })?.id).toBe(
      "enchant.stat_2954116742|2511",
    );
    expect(resolveTrade2StatId("Allocates Sundering", { category: "jewel" })?.id).toBe(
      "explicit.stat_2954116742|2511",
    );
    expect(resolveTrade2StatId("Allocates [criticals51_|Sundering] (enchant) (unscalable)")?.id).toBe(
      "enchant.stat_2954116742|2511",
    );
  });

  it("resolves wand/jewel explicit stat filters observed as unresolved in telemetry", () => {
    const cases: Array<[string, string]> = [
      ["#% increased Flammability Magnitude", "explicit.stat_2968503605"],
      ["#% increased Charm Effect Duration", "explicit.stat_1389754388"],
      ["#% increased amount of Life Leeched", "explicit.stat_2112395885"],
      ["#% increased Mana Recovery from Flasks", "explicit.stat_2222186378"],
      ["Triggered Spells deal #% increased Spell Damage", "explicit.stat_3067892458"],
      ["Herald Skills deal #% increased Damage", "explicit.stat_21071013"],
    ];

    for (const [text, expectedId] of cases) {
      const resolved = resolveTrade2StatId(text);
      expect(resolved?.id, `expected ${text} to resolve to ${expectedId}`).toBe(expectedId);
    }

    const built = buildTrade2SearchUrl({
      base_type: "Emerald",
      stats: [
        { text: "#% increased Charm Effect Duration", min: 10 },
        { text: "Herald Skills deal #% increased Damage", min: 12 },
      ],
    });
    expect(built.unresolved_stats ?? []).toEqual([]);
  });

  it("resolves Movement Speed Penalty, bolt/grenade, flat stun, armour-apply, and temporary-minion item-text variants", () => {
    const cases: Array<[string, string]> = [
      ["#% reduced Movement Speed Penalty from using Skills while moving", "explicit.stat_2590797182"],
      ["#% increased Movement Speed Penalty from using Skills while moving", "explicit.stat_2590797182"],
      ["Movement Speed Penalty from using Skills while moving", "explicit.stat_2590797182"],
      ["Loads an additional bolt", "explicit.stat_1967051901"],
      ["Loads # additional Bolts", "explicit.stat_1967051901"],
      ["Grenade Skills have +# Cooldown Use", "explicit.stat_2250681686"],
      ["Grenade Skills have +# Cooldown Uses", "explicit.stat_2250681686"],
      ["+# to Stun Threshold", "explicit.stat_915769802"],
      ["+#% of Armour also applies to Elemental Damage", "explicit.stat_3362812763"],
      ["Temporary Minion Skills have +# to Limit of Minions summoned", "explicit.stat_1058934731"],
    ];

    for (const [text, expectedId] of cases) {
      const resolved = resolveTrade2StatId(text);
      expect(resolved?.id, `expected ${text} to resolve to ${expectedId}`).toBe(expectedId);
    }

    const built = buildTrade2SearchUrl({
      base_type: "Engraved Crossbow",
      stats: [
        { text: "#% reduced Movement Speed Penalty from using Skills while moving", min: 10 },
        { text: "Grenade Skills have +# Cooldown Uses", min: 2 },
        { text: "Loads an additional bolt" },
      ],
    });
    expect(built.unresolved_stats ?? []).toEqual([]);
  });

  it("builds PoE2 1.0 Waystone map_filters, modifier counts, and excludes hazard stats with zero unresolved stats", () => {
    const res = buildTrade2SearchUrl({
      category: "map.waystone",
      min_waystone_tier: 16,
      min_monster_rarity: 30,
      min_modifiers: 6,
      corrupted: true,
      exclude_stats: ["temp chains", "enfeeble", "monster ailment threshold"],
    });

    expect(res.unresolved_stats).toBeUndefined();
    expect(res.warnings).toBeUndefined();

    const payload = res.query as {
      query: {
        stats: Array<{ type: string; filters: Array<{ id: string; value?: Record<string, unknown> }> }>;
        filters: Record<string, { filters: Record<string, unknown> }>;
      };
    };

    expect(payload.query.filters.type_filters?.filters).toMatchObject({
      category: { option: "map.waystone" },
    });
    expect(payload.query.filters.map_filters?.filters).toEqual({
      map_tier: { min: 16 },
      map_rare_monsters: { min: 30 },
    });
    expect(payload.query.filters.misc_filters?.filters).toEqual({
      corrupted: { option: "true" },
    });
    expect(payload.query.stats).toEqual([
      {
        type: "and",
        filters: [{ id: "pseudo.pseudo_number_of_affix_mods", value: { min: 6 } }],
      },
      {
        type: "not",
        filters: [
          { id: "explicit.stat_1629357380" },
          { id: "explicit.stat_2029171424" },
          { id: "explicit.stat_1994551050" },
        ],
      },
    ]);

    const fullMapRes = buildTrade2SearchUrl({
      category: "map.waystone",
      min_waystone_tier: 15,
      max_waystone_tier: 16,
      min_monster_rarity: 25,
      min_monster_effectiveness: 20,
      min_pack_size: 15,
      min_waystone_iir: 40,
      min_revives: 1,
      max_revives: 3,
      min_waystone_drop: 80,
      min_modifiers: 4,
      max_modifiers: 6,
    });
    const fullPayload = fullMapRes.query as {
      query: {
        stats: Array<{ type: string; filters: Array<{ id: string; value?: Record<string, unknown> }> }>;
        filters: Record<string, { filters: Record<string, unknown> }>;
      };
    };
    expect(fullPayload.query.filters.map_filters?.filters).toEqual({
      map_tier: { min: 15, max: 16 },
      map_rare_monsters: { min: 25 },
      map_magic_monsters: { min: 20 },
      map_packsize: { min: 15 },
      map_iir: { min: 40 },
      map_revives: { min: 1, max: 3 },
      map_bonus: { min: 80 },
    });
    expect(fullPayload.query.stats).toEqual([
      {
        type: "and",
        filters: [{ id: "pseudo.pseudo_number_of_affix_mods", value: { min: 4, max: 6 } }],
      },
    ]);
  });

  it("builds Abyss Tablet URLs and resolves abyssal depths stat offline with zero unresolved stats", () => {
    const res = buildTrade2SearchUrl({
      base_type: "Abyss Tablet",
      stats: [{ text: "abyssal depths", min: 18 }],
    });

    expect(res.unresolved_stats).toBeUndefined();
    expect(res.warnings).toBeUndefined();
    expect(res.resolved_stats).toEqual([
      {
        input: "abyssal depths",
        id: "explicit.stat_2722831300",
        availableDomains: ["explicit"],
        text: "Abysses in Map have #% increased chance to lead to an Abyssal Depths",
        matchType: "alias",
        min: 18,
      },
    ]);

    const payload = res.query as {
      query: {
        type?: string;
        stats: Array<{ type: string; filters: Array<{ id: string; value?: Record<string, unknown> }> }>;
      };
    };
    expect(payload.query.type).toBe("Abyss Tablet");
    expect(payload.query.stats).toEqual([
      {
        type: "and",
        filters: [{ id: "explicit.stat_2722831300", value: { min: 18 } }],
      },
    ]);
  });

  it("distinguishes weapon-local Critical Hit Chance (explicit.stat_2375316951) from global (explicit.stat_587431675)", () => {
    const cases: Array<[string, string, "local" | "global", { category?: string; base_type?: string; local?: boolean }?]> = [
      ["#% increased Critical Hit Chance (local)", "explicit.stat_2375316951", "local"],
      ["local crit chance", "explicit.stat_2375316951", "local"],
      ["weapon critical hit chance", "explicit.stat_2375316951", "local"],
      ["#% increased Critical Hit Chance", "explicit.stat_2375316951", "local", { base_type: "Warmonger Bow" }],
      ["#% increased Critical Hit Chance", "explicit.stat_2375316951", "local", { category: "weapon.bow" }],
      ["#% increased Critical Hit Chance", "explicit.stat_587431675", "global", { category: "accessory.ring" }],
      ["#% increased Critical Hit Chance", "explicit.stat_587431675", "global", { category: "armour.gloves" }],
      ["#% increased Critical Hit Chance (global)", "explicit.stat_587431675", "global", { base_type: "Warmonger Bow" }],
      ["global crit chance", "explicit.stat_587431675", "global", { category: "weapon.bow" }],
      ["#% increased Critical Hit Chance", "explicit.stat_587431675", "global", { category: "weapon.bow", local: false }],
    ];

    for (const [text, expectedId, expectedScope, ctx] of cases) {
      const resolved = resolveTrade2StatId(text, ctx);
      expect(resolved, `Expected "${text}" to resolve`).not.toBeNull();
      expect(resolved?.id, `Stat "${text}" mismatch`).toBe(expectedId);
      expect(resolved?.scope, `Scope "${text}" mismatch`).toBe(expectedScope);
    }

    const rawLocal = resolveTrade2StatId("explicit.stat_2375316951");
    expect(rawLocal).toEqual({
      id: "explicit.stat_2375316951",
      availableDomains: ["explicit", "fractured", "crafted", "desecrated"],
      text: "#% increased Critical Hit Chance",
      matchType: "id",
    });

    const bowUrl = buildTrade2SearchUrl({
      base_type: "Warmonger Bow",
      stats: [{ text: "#% increased Critical Hit Chance", min: 57 }],
    });
    const bowPayload = bowUrl.query as {
      query: { stats: Array<{ filters: Array<{ id: string; value?: { min?: number } }> }> };
    };
    expect(bowPayload.query.stats[0]?.filters).toEqual([{ id: "explicit.stat_2375316951", value: { min: 57 } }]);
    expect(bowUrl.resolved_stats?.[0]?.scope).toBe("local");
  });

  it("canonicalizes renamed PoE2 1.0.0 base types (tablets & equipment) and emits glossary-clean warnings", () => {
    const tabletRenames: Array<[string, string]> = [
      ["Abyss Precursor Tablet", "Abyss Tablet"],
      ["Breach Precursor Tablet", "Breach Tablet"],
      ["Delirium Precursor Tablet", "Delirium Tablet"],
      ["Expedition Precursor Tablet", "Expedition Tablet"],
      ["Ritual Precursor Tablet", "Ritual Tablet"],
      ["Overseer Precursor Tablet", "Overseer Tablet"],
      ["Irradiated Precursor Tablet", "Irradiated Tablet"],
    ];

    for (const [oldName, canonicalName] of tabletRenames) {
      const res = buildTrade2SearchUrl({ base_type: oldName });
      const payload = res.query as { query: { type?: string } };
      expect(payload.query.type).toBe(canonicalName);
      expect(res.title).toBe(canonicalName);
      expect(res.filters).toContain(canonicalName);
      expect(res.warnings?.some((w) => w.includes(oldName) && w.includes(canonicalName))).toBe(true);
      for (const w of res.warnings ?? []) {
        expect(checkPoe2Copy(w).ok).toBe(true);
      }
    }

    const spear = buildTrade2SearchUrl({
      base_type: "Sword Spear",
      stats: [{ text: "#% increased Critical Hit Chance", min: 50 }],
    });
    const spearPayload = spear.query as {
      query: { type?: string; stats: Array<{ filters: Array<{ id: string; value?: { min?: number } }> }> };
    };
    expect(spearPayload.query.type).toBe("Bladed Spear");
    expect(spearPayload.query.stats[0]?.filters).toEqual([{ id: "explicit.stat_2375316951", value: { min: 50 } }]);
    expect(spear.warnings?.some((w) => w.includes("Sword Spear") && w.includes("Bladed Spear"))).toBe(true);

    const casing = buildTrade2SearchUrl({ base_type: "warmonger bow" });
    expect((casing.query as { query: { type?: string } }).query.type).toBe("Warmonger Bow");
    expect(casing.warnings).toBeUndefined();
  });

  it("emits all PoE2 1.0.0 misc_filters accurately", () => {
    const res = buildTrade2SearchUrl({
      min_unidentified_tier: 3,
      max_unidentified_tier: 5,
      min_gem_level: 19,
      max_gem_level: 21,
      min_gem_sockets: 4,
      max_gem_sockets: 5,
      min_area_level: 78,
      max_area_level: 82,
      min_stack_size: 10,
      max_stack_size: 40,
      identified: false,
      crafted: true,
      mutated: true,
      min_sanctum_gold: 250,
    });
    const payload = res.query as {
      query: { filters: { misc_filters?: { filters: Record<string, unknown> } } };
    };
    expect(payload.query.filters.misc_filters?.filters).toEqual({
      unidentified_tier: { min: 3, max: 5 },
      gem_level: { min: 19, max: 21 },
      gem_sockets: { min: 4, max: 5 },
      area_level: { min: 78, max: 82 },
      stack_size: { min: 10, max: 40 },
      identified: { option: "false" },
      crafted: { option: "true" },
      mutated: { option: "true" },
      sanctum_gold: { min: 250 },
    });

    const legacySocketsMerged = buildTrade2SearchUrl({
      min_sockets: 3,
      max_gem_sockets: 5,
      identified: true,
      crafted: false,
      mutated: false,
    });
    const mergedFilters = (
      legacySocketsMerged.query as {
        query: { filters: { misc_filters?: { filters: Record<string, unknown> } } };
      }
    ).query.filters.misc_filters?.filters;
    expect(mergedFilters).toEqual({
      gem_sockets: { min: 3, max: 5 },
      identified: { option: "true" },
      crafted: { option: "false" },
      mutated: { option: "false" },
    });
  });

  it("resolves issue #150/#151/#155/#156/#171 stat strings, Tablet Gold, and Splash Damage", () => {
    const cases: Array<[string, string]> = [
      // #171
      ["+# to maximum number of Elemental Infusions", "explicit.stat_4097212302"],
      ["# to maximum number of Elemental Infusions", "explicit.stat_4097212302"],
      ["+2 to maximum number of Elemental Infusions", "explicit.stat_4097212302"],
      // #156
      ["Triggered Spells deal #% increased Spell Damage", "explicit.stat_3067892458"],
      // #155 & #151 (including leading '+' normalization variants)
      ["#% of Armour also applies to Elemental Damage", "explicit.stat_3362812763"],
      ["+#% of Armour also applies to Elemental Damage", "explicit.stat_3362812763"],
      ["+ #% of Armour also applies to Elemental Damage", "explicit.stat_3362812763"],
      ["+25% of Armour also applies to Elemental Damage", "explicit.stat_3362812763"],
      // #150
      ["+# to Stun Threshold", "explicit.stat_915769802"],
      ["+45 to Stun Threshold", "explicit.stat_915769802"],
      // Real-item Tablet mod (verified against live Trade2 map.tablet listings)
      ["32% increased Gold found in Map", "explicit.stat_1276056105"],
      ["#% increased Gold found in Map", "explicit.stat_1276056105"],
      ["#% increased Gold found in Map (Gold Piles)", "explicit.stat_1276056105"],
      // Real-item Greatsword mod
      ["Strikes deal Splash Damage", "explicit.stat_3675300253"],
    ];

    for (const [text, expectedId] of cases) {
      const resolved = resolveTrade2StatId(text);
      expect(resolved?.id, `expected "${text}" to resolve to ${expectedId}`).toBe(expectedId);
    }

    const tabletRes = buildTrade2SearchUrl({
      category: "tablets",
      base_type: "Temple Tablet",
      stats: [{ text: "32% increased Gold found in Map", min: 32 }],
    });
    expect(tabletRes.unresolved_stats ?? []).toEqual([]);
    const tabletPayload = tabletRes.query as {
      query: {
        type?: string;
        stats: Array<{ type: string; filters: Array<{ id: string; value?: Record<string, unknown> }> }>;
        filters: Record<string, { filters: Record<string, unknown> }>;
      };
    };
    expect(tabletPayload.query.type).toBe("Temple Tablet");
    expect(tabletPayload.query.filters.type_filters?.filters).toMatchObject({
      category: { option: "map.tablet" },
    });
    expect(tabletPayload.query.stats).toEqual([
      {
        type: "and",
        filters: [{ id: "explicit.stat_1276056105", value: { min: 32 } }],
      },
    ]);
  });

  it("resolves Waystone and Tablet category aliases to official Trade2 category options", () => {
    const categoryCases: Array<[string, string]> = [
      ["waystone", "map.waystone"],
      ["waystones", "map.waystone"],
      ["Waystones", "map.waystone"],
      ["tablet", "map.tablet"],
      ["tablets", "map.tablet"],
      ["Tablets", "map.tablet"],
      ["precursor tablet", "map.tablet"],
      ["Precursor Tablet", "map.tablet"],
      ["precursor tablets", "map.tablet"],
    ];

    for (const [input, expected] of categoryCases) {
      expect(resolveTrade2Category(input), `expected "${input}" to resolve to "${expected}"`).toBe(expected);
    }

    const waystoneRes = buildTrade2SearchUrl({
      category: "Waystones",
      min_waystone_tier: 16,
      min_monster_effectiveness: 10,
    });
    expect(waystoneRes.unresolved_stats ?? []).toEqual([]);
    const waystonePayload = waystoneRes.query as {
      query: { filters: Record<string, { filters: Record<string, unknown> }> };
    };
    expect(waystonePayload.query.filters.type_filters?.filters).toMatchObject({
      category: { option: "map.waystone" },
    });
    expect(waystonePayload.query.filters.map_filters?.filters).toEqual({
      map_tier: { min: 16 },
      map_magic_monsters: { min: 10 },
    });
  });

  it("normalizes dotted quarterstaff and common prefixed category aliases to official Trade2 category options", () => {
    const cases: Array<[string, string]> = [
      ["weapon.quarterstaff", "weapon.warstaff"],
      ["weapon.quarterstaves", "weapon.warstaff"],
      ["WEAPON.QUARTERSTAFF", "weapon.warstaff"],
      ["weapon.scepter", "weapon.sceptre"],
      ["armour.helm", "armour.helmet"],
      ["armour.body_armour", "armour.chest"],
      ["armour.bodyarmour", "armour.chest"],
    ];

    for (const [input, expected] of cases) {
      expect(resolveTrade2Category(input), `expected "${input}" to resolve to "${expected}"`).toBe(expected);
    }

    const res = buildTrade2SearchUrl({
      category: "weapon.quarterstaff",
      min_dps: 760,
      max_price: "7 divine",
    });
    const payload = res.query as {
      query: { filters: Record<string, { filters: Record<string, unknown> }> };
    };
    expect(payload.query.filters.type_filters?.filters).toMatchObject({
      category: { option: "weapon.warstaff" },
    });
  });

  it("resolves telemetry-reported 1.0 Darkness Enthroned, Ruby jewel, Grip of Kulemak, and Sanctum Relic stat filters", () => {
    const explicitCases: Array<[string, string]> = [
      ["#% increased effect of Socketed Augment Items", "explicit.stat_2081918629"],
      ["This item gains bonuses from Socketed Items as though it was a Shield", "explicit.stat_2044810874"],
      ["This item gains bonuses from Socketed Items as though it was a Helmet", "explicit.stat_1458343515"],
      ["This item gains bonuses from Socketed Items as though it was a Body Armour", "explicit.stat_1087787187"],
      ["This item gains bonuses from Socketed Items as though it was Gloves", "explicit.stat_1856590738"],
      ["This item gains bonuses from Socketed Items as though it was Boots", "explicit.stat_2733960806"],
      ["Gain # Rage on Melee Hit", "explicit.stat_2709367754"],
      ["#% increased Damage with Warcries", "explicit.stat_1594812856"],
      ["Projectiles have #% chance for an additional Projectile when Forking", "explicit.stat_3003542304"],
    ];

    for (const [text, expectedId] of explicitCases) {
      const resolved = resolveTrade2StatId(text);
      expect(resolved?.id, `expected "${text}" to resolve to ${expectedId}`).toBe(expectedId);
    }

    // Sanctum Relic context routes Movement Speed (including "Players have ..." phrasing) to sanctum.stat_1416455556
    expect(resolveTrade2StatId("Players have #% increased Movement Speed", { base_type: "Urn Relic" })?.id).toBe(
      "sanctum.stat_1416455556",
    );
    expect(resolveTrade2StatId("#% increased Movement Speed", { base_type: "Urn Relic" })?.id).toBe(
      "sanctum.stat_1416455556",
    );
    expect(resolveTrade2StatId("#% increased Movement Speed", { category: "sanctum.relic" })?.id).toBe(
      "sanctum.stat_1416455556",
    );
    expect(resolveTrade2StatId("sanctum.stat_1416455556")?.id).toBe("sanctum.stat_1416455556");
    // Non-relic gear still resolves to explicit Movement Speed
    expect(resolveTrade2StatId("#% increased Movement Speed", { category: "armour.boots" })?.id).toBe(
      "explicit.stat_2250533757",
    );

    const relicRes = buildTrade2SearchUrl({
      base_type: "Urn Relic",
      stats: [{ text: "Players have #% increased Movement Speed", min: 8 }],
    });
    expect(relicRes.unresolved_stats ?? []).toEqual([]);
    expect(relicRes.resolved_stats?.[0]?.id).toBe("sanctum.stat_1416455556");

    const jewelRes = buildTrade2SearchUrl({
      base_type: "Ruby",
      rarity: "magic",
      stats: [
        { text: "Gain # Rage on Melee Hit", min: 1 },
        { text: "#% increased Damage with Warcries", min: 15 },
      ],
    });
    expect(jewelRes.unresolved_stats ?? []).toEqual([]);
    expect(jewelRes.resolved_stats?.map((s) => s.id)).toEqual([
      "explicit.stat_2709367754",
      "explicit.stat_1594812856",
    ]);

    const darknessRes = buildTrade2SearchUrl({
      unique_name: "Darkness Enthroned",
      stats: [
        { text: "#% increased effect of Socketed Augment Items", min: 70 },
        { text: "This item gains bonuses from Socketed Items as though it was a Shield" },
      ],
    });
    expect(darknessRes.unresolved_stats ?? []).toEqual([]);
    expect(darknessRes.resolved_stats?.map((s) => s.id)).toEqual([
      "explicit.stat_2081918629",
      "explicit.stat_2044810874",
    ]);

    const gripRes = buildTrade2SearchUrl({
      unique_name: "Grip of Kulemak",
      stats: [{ text: "Projectiles have #% chance for an additional Projectile when Forking", min: 25 }],
    });
    expect(gripRes.unresolved_stats ?? []).toEqual([]);
    expect(gripRes.resolved_stats?.[0]?.id).toBe("explicit.stat_3003542304");

    // Dynamic stats prefer sanctum domain when base_type is a Sanctum Relic
    try {
      registerTrade2DynamicStats([
        { id: "explicit.stat_9999991", text: "#% increased Test Relic Stat" },
        { id: "sanctum.stat_9999992", text: "#% increased Test Relic Stat" },
      ]);
      expect(resolveTrade2StatId("#% increased Test Relic Stat", { base_type: "Urn Relic" })?.id).toBe(
        "sanctum.stat_9999992",
      );
      expect(resolveTrade2StatId("#% increased Test Relic Stat", { category: "armour.boots" })?.id).toBe(
        "explicit.stat_9999991",
      );
    } finally {
      clearTrade2DynamicStatsRegistry();
    }
  });

  it("maps 'Require # fewer enemies to be Surrounded' to explicit.stat_2267564181 with negated bounds", () => {
    const resolved = resolveTrade2StatId("Require # fewer enemies to be Surrounded");
    expect(resolved?.id).toBe("explicit.stat_2267564181");
    expect(resolved?.negated).toBe(true);

    const resolvedWithNum = resolveTrade2StatId("Require 4 fewer enemies to be Surrounded");
    expect(resolvedWithNum?.id).toBe("explicit.stat_2267564181");
    expect(resolvedWithNum?.negated).toBe(true);

    // min: 4 fewer enemies => Trade2 max: -4 additional enemies
    const minOnly = buildTrade2SearchUrl({
      unique_name: "Constricting Command",
      stats: [{ text: "Require # fewer enemies to be Surrounded", min: 4 }],
    });
    expect(minOnly.unresolved_stats ?? []).toEqual([]);
    expect(minOnly.resolved_stats?.[0]?.id).toBe("explicit.stat_2267564181");
    expect(minOnly.resolved_stats?.[0]?.max).toBe(-4);
    expect(minOnly.resolved_stats?.[0]?.min).toBeUndefined();
    const minOnlyFilters = (minOnly.query.query as { stats: Array<{ filters: Array<Record<string, unknown>> }> }).stats[0]!.filters;
    expect(minOnlyFilters).toEqual([{ id: "explicit.stat_2267564181", value: { max: -4 } }]);

    // min: 4, max: 5 fewer enemies => Trade2 min: -5, max: -4 additional enemies
    const rangeRes = buildTrade2SearchUrl({
      unique_name: "Constricting Command",
      stats: [{ text: "Require # fewer enemies to be Surrounded", min: 4, max: 5 }],
    });
    expect(rangeRes.unresolved_stats ?? []).toEqual([]);
    const rangeFilters = (rangeRes.query.query as { stats: Array<{ filters: Array<Record<string, unknown>> }> }).stats[0]!.filters;
    expect(rangeFilters).toEqual([{ id: "explicit.stat_2267564181", value: { min: -5, max: -4 } }]);

    // Positive Trade2 phrasing stays un-negated
    const posRes = buildTrade2SearchUrl({
      unique_name: "Constricting Command",
      stats: [{ text: "Require # additional enemies to be Surrounded", max: -4 }],
    });
    expect(posRes.unresolved_stats ?? []).toEqual([]);
    const posFilters = (posRes.query.query as { stats: Array<{ filters: Array<Record<string, unknown>> }> }).stats[0]!.filters;
    expect(posFilters).toEqual([{ id: "explicit.stat_2267564181", value: { max: -4 } }]);

    // Plain string phrasing resolves without value
    const strRes = buildTrade2SearchUrl({
      unique_name: "Constricting Command",
      stats: ["Require # fewer enemies to be Surrounded"],
    });
    expect(strRes.unresolved_stats ?? []).toEqual([]);
    const strFilters = (strRes.query.query as { stats: Array<{ filters: Array<Record<string, unknown>> }> }).stats[0]!.filters;
    expect(strFilters).toEqual([{ id: "explicit.stat_2267564181" }]);
  });
});

describe("extractStatValueFromTemplate, twin stat IDs, loose-match guards, and stat_candidates", () => {
  it("aligns mod values against # holes vs literals and averages # to # ranges", () => {
    expect(
      extractStatValueFromTemplate(
        "Every 3 seconds, Recover 20% of maximum Life",
        "Every 3 seconds, Recover #% of maximum Life",
      ),
    ).toBe(20);
    expect(extractStatValueFromTemplate("Adds 10 to 20 Fire Damage", "Adds # to # Fire Damage")).toBe(15);
    expect(extractStatValueFromTemplate("Adds 5 to 12 Physical Damage", "Adds # to # Physical Damage")).toBe(8.5);
    expect(extractStatValueFromTemplate("-10% to Fire Resistance", "+#% to Fire Resistance")).toBe(-10);
    expect(extractStatValueFromTemplate("10(8-12)% increased Attack Speed", "#% increased Attack Speed")).toBe(10);
    expect(extractStatValueFromTemplate("Cannot be Frozen", "Cannot be Frozen")).toBeUndefined();
    expect(
      extractStatValueFromTemplate(
        "Every 3 seconds, Recover 20% of maximum Life",
        "Every 3 seconds, Recover #% of maximum Life",
      ),
    ).not.toBe(3);
  });

  it("emits count >= 1 for twin dynamic stat IDs sharing identical text and domain", () => {
    try {
      registerTrade2DynamicStats([
        { id: "explicit.stat_9000001", text: "# to Echoing Spirit" },
        { id: "explicit.stat_9000002", text: "# to Echoing Spirit" },
      ]);
      const resolved = resolveTrade2StatId("+30 to Echoing Spirit");
      expect(resolved?.ids).toEqual(["explicit.stat_9000001", "explicit.stat_9000002"]);

      const built = buildTrade2SearchUrl({
        category: "accessory.amulet",
        stats: [{ text: "# to Echoing Spirit", min: 30 }],
      });
      const groups = (
        built.query as {
          query: {
            stats: Array<{ type: string; value?: { min?: number }; filters: Array<{ id: string; value?: { min?: number } }> }>;
          };
        }
      ).query.stats;
      expect(groups).toEqual([
        {
          type: "count",
          value: { min: 1 },
          filters: [
            { id: "explicit.stat_9000001", value: { min: 30 } },
            { id: "explicit.stat_9000002", value: { min: 30 } },
          ],
        },
      ]);
      expect(built.resolved_stats?.[0]?.ids).toEqual(["explicit.stat_9000001", "explicit.stat_9000002"]);

      // Exclude puts both twins in the NOT group so neither can appear.
      const excl = buildTrade2SearchUrl({
        category: "accessory.amulet",
        exclude_stats: ["# to Echoing Spirit"],
      });
      const exclGroups = (
        excl.query as { query: { stats: Array<{ type: string; filters: Array<{ id: string }> }> } }
      ).query.stats;
      expect(exclGroups).toEqual([
        {
          type: "not",
          filters: [{ id: "explicit.stat_9000001" }, { id: "explicit.stat_9000002" }],
        },
      ]);
    } finally {
      clearTrade2DynamicStatsRegistry();
    }
  });

  it("enforces % parity, increased/reduced direction checks, and maximum meaning on resist/block in fuzzy fallback", () => {
    // % vs flat mismatch must not fuzzy-match across domains
    expect(resolveTrade2StatId("#% to maximum Life")).toBeNull();
    expect(resolveTrade2StatId("#% to Spirit")).toBeNull();
    // Direction mismatch ("reduced" vs "increased") now uses negative-polarity fallback instead of fuzzy-matching
    expect(resolveTrade2StatId("#% reduced Attack Speed")).toMatchObject({
      id: "explicit.stat_681332047",
      text: "#% increased Attack Speed",
      negateBounds: true,
    });
    expect(resolveTrade2StatId("#% reduced Movement Speed")).toMatchObject({
      id: "explicit.stat_2250533757",
      text: "#% increased Movement Speed",
      negateBounds: true,
    });
    // Official stats that already say "reduced" match directly without negateBounds
    expect(resolveTrade2StatId("#% reduced Mana Cost of Skills")?.negateBounds).toBeUndefined();
    // "maximum" on resistance/block must not collapse to base resistance/block
    expect(resolveTrade2StatId("#% to maximum Fire Resistance")?.id).not.toBe("explicit.stat_3372524247");
    expect(resolveTrade2StatId("#% to maximum Block Chance")?.id).not.toBe("explicit.stat_4147897060");
  });

  it("surfaces offline stat_candidates on Trade2LinkResult when a stat fails resolution", () => {
    const res = buildTrade2SearchUrl({
      category: "accessory.ring",
      stats: ["+% to Cosmic Fire Resistance"],
    });
    expect(res.unresolved_stats).toEqual(["+% to Cosmic Fire Resistance"]);
    expect(res.stat_candidates?.["+% to Cosmic Fire Resistance"]?.length).toBeGreaterThan(0);
    expect(res.stat_candidates?.["+% to Cosmic Fire Resistance"]?.length).toBeLessThanOrEqual(3);
    expect(res.stat_candidates?.["+% to Cosmic Fire Resistance"]?.[0]).toMatchObject({
      id: expect.any(String),
      text: expect.any(String),
      score: expect.any(Number),
    });
    // Raw unknown IDs yield no wording candidates
    const rawRes = buildTrade2SearchUrl({
      category: "accessory.ring",
      stats: ["explicit.stat_1234567890987654"],
    });
    expect(rawRes.unresolved_stats).toEqual(["explicit.stat_1234567890987654"]);
    expect(rawRes.stat_candidates).toBeUndefined();
  });

  it("flips min/max bounds via negative-polarity fallback and defaults buildDirectItemTradeUrl to securable", () => {
    const built = buildTrade2SearchUrl({
      category: "accessory.ring",
      stats: [{ text: "#% reduced Movement Speed", min: 5, max: 15 }],
    });
    const stats = (built.query.query as { stats: Array<{ filters: Array<Record<string, unknown>> }> }).stats;
    expect(stats[0]?.filters[0]).toEqual({
      id: "explicit.stat_2250533757",
      value: { min: -15, max: -5 },
    });

    const directUrl = buildDirectItemTradeUrl({
      baseType: "Gold Ring",
      account: "seller",
      explicitMods: ["+35% to Fire Resistance"],
      implicits: [],
    });
    const decoded = JSON.parse(decodeURIComponent(directUrl.split("?q=")[1]!));
    expect(decoded.query.status).toEqual({ option: "securable" });
  });

  it("deduplicates overlapping fractured entries inside count groups while keeping distinct thresholds", () => {
    const deduped = deduplicateCountFracturedOverlaps([
      { id: "explicit.stat_3299347043", value: { min: 80 } },
      { id: "fractured.stat_3299347043", value: { min: 80 } },
      { id: "fractured.stat_3299347043", value: { min: 100 } },
      { id: "explicit.stat_3372524247", value: { min: 30, max: 40 } },
      { id: "fractured.stat_3372524247", value: { min: 30, max: 40 } },
      { id: "fractured.stat_3372524247", value: { min: 30, max: 40 }, disabled: true },
    ]);
    expect(deduped).toEqual([
      { id: "explicit.stat_3299347043", value: { min: 80 } },
      { id: "fractured.stat_3299347043", value: { min: 100 } },
      { id: "explicit.stat_3372524247", value: { min: 30, max: 40 } },
      { id: "fractured.stat_3372524247", value: { min: 30, max: 40 }, disabled: true },
    ]);
  });

  it("estimates query complexity and consolidates unbounded elemental resists & attributes into pseudos", () => {
    const payload = {
      query: {
        stats: [
          {
            type: "weight",
            filters: [
              { id: "explicit.stat_3372524247", value: { weight: 1 } },
              { id: "explicit.stat_4220027924", value: { weight: 1 } },
              { id: "explicit.stat_1671376347", value: { weight: 1 } },
              { id: "explicit.stat_4080418644", value: { weight: 1 } },
              { id: "explicit.stat_3261801346", value: { weight: 1 } },
              { id: "explicit.stat_3299347043", value: { weight: 2 } },
            ],
          },
          {
            type: "count",
            value: { min: 1 },
            filters: [
              { id: "explicit.stat_3372524247" },
              { id: "fractured.stat_3372524247" },
              { id: "explicit.stat_4220027924" },
            ],
          },
          {
            type: "count",
            value: { min: 2 },
            filters: [
              { id: "explicit.stat_3372524247" },
              { id: "explicit.stat_4220027924" },
            ],
          },
        ],
      },
    };
    const before = estimateTrade2QueryComplexity(payload);
    expect(before.hasWeightGroup).toBe(true);
    expect(before.exceedsSoftBudget).toBe(true);

    const consolidated = consolidateTrade2StatBuckets(payload) as {
      query: { stats: Array<{ type: string; filters: Array<Record<string, unknown>> }> };
    };
    const after = estimateTrade2QueryComplexity(consolidated);
    expect(after.score).toBeLessThan(before.score);

    expect(consolidated.query.stats[0]!.filters).toEqual([
      { id: "pseudo.pseudo_total_elemental_resistance", value: { weight: 1 } },
      { id: "pseudo.pseudo_total_attributes", value: { weight: 1 } },
      { id: "explicit.stat_3299347043", value: { weight: 2 } },
    ]);
    // count min: 1 folded & fractured duplicate removed
    expect(consolidated.query.stats[1]!.filters).toEqual([
      { id: "pseudo.pseudo_total_elemental_resistance" },
    ]);
    // count min: 2 preserved so semantics stay intact
    expect(consolidated.query.stats[2]!.filters).toHaveLength(2);
  });

  it("supports extended crit/aps sorts and validated stat.explicit.stat_<id>[:asc|desc] sorts", () => {
    expect(resolveTrade2Sort("crit")).toEqual({ option: "crit_desc", sortObj: { crit: "desc" } });
    expect(resolveTrade2Sort("crit_desc")).toEqual({ option: "crit_desc", sortObj: { crit: "desc" } });
    expect(resolveTrade2Sort("aps")).toEqual({ option: "aps_desc", sortObj: { aps: "desc" } });
    expect(resolveTrade2Sort("aps_desc")).toEqual({ option: "aps_desc", sortObj: { aps: "desc" } });
    expect(resolveTrade2Sort("stat.explicit.stat_3299347043")).toEqual({
      option: "stat.explicit.stat_3299347043",
      sortObj: { "stat.explicit.stat_3299347043": "desc" },
    });
    expect(resolveTrade2Sort("stat.explicit.stat_3299347043:asc")).toEqual({
      option: "stat.explicit.stat_3299347043",
      sortObj: { "stat.explicit.stat_3299347043": "asc" },
    });
    expect(resolveTrade2Sort("stat.explicit.stat_3299347043:desc")).toEqual({
      option: "stat.explicit.stat_3299347043",
      sortObj: { "stat.explicit.stat_3299347043": "desc" },
    });
    // Invalid forms fall back to price_asc with a warning
    const badDomain = resolveTrade2Sort("stat.implicit.stat_3299347043");
    expect(badDomain.option).toBe("price_asc");
    expect(badDomain.warning).toContain("Unrecognized sort");
    const badDigits = resolveTrade2Sort("stat.explicit.stat_abc");
    expect(badDigits.option).toBe("price_asc");
    expect(badDigits.warning).toContain("Unrecognized sort");
  });

  it("disambiguates stat IDs declaratively across Jewels, Waystones/Tablets, Overseer Tablets, Flasks/Charms, and itemUrl", () => {
    expect(CONTEXT_STAT_DISAMBIGUATION_RULES.length).toBeGreaterThan(10);

    // Jewels vs non-Jewels (Allocates + local->global)
    expect(
      applyContextStatDisambiguation("enchant.stat_2954116742|2511", { category: "jewel", baseType: "Ruby" }),
    ).toBe("explicit.stat_2954116742|2511");
    expect(
      applyContextStatDisambiguation("explicit.stat_2954116742|2511", { category: "accessory.amulet" }),
    ).toBe("enchant.stat_2954116742|2511");
    expect(
      applyContextStatDisambiguation("explicit.stat_210067635", { itemClass: "Jewels", baseType: "Emerald" }),
    ).toBe("explicit.stat_681332047");
    expect(
      applyContextStatDisambiguation("fractured.stat_210067635", { itemClass: "Jewels", baseType: "Emerald" }),
    ).toBe("fractured.stat_681332047");

    // Waystones / Overseer Tablet / other Tablets never keep weapon/armour-local IDs
    expect(
      applyContextStatDisambiguation("explicit.stat_1509134228", { category: "map.waystone" }),
    ).toBe("explicit.stat_1310194496");
    expect(
      applyContextStatDisambiguation("explicit.stat_4015621042", { category: "map.tablet", baseType: "Overseer Tablet" }),
    ).toBe("explicit.stat_2482852589");
    expect(
      applyContextStatDisambiguation("explicit.stat_2375316951", { category: "map.tablet", baseType: "Breach Tablet" }),
    ).toBe("explicit.stat_587431675");

    // Flasks vs Charms vs Belts
    expect(
      applyContextStatDisambiguation("explicit.stat_2481353198", { itemClass: "Life Flasks", baseType: "Ultimate Life Flask" }),
    ).toBe("explicit.stat_4147897060");
    expect(
      applyContextStatDisambiguation("explicit.stat_2481353198", { itemClass: "Charms", baseType: "Thawing Charm" }),
    ).toBe("explicit.stat_4147897060");
    expect(
      applyContextStatDisambiguation("explicit.stat_2582079000", { category: "accessory.belt", baseType: "Plate Belt" }),
    ).toBe("implicit.stat_1416292992");
    expect(
      applyContextStatDisambiguation("implicit.stat_1416292992", { itemClass: "Charms", baseType: "Thawing Charm" }),
    ).toBe("explicit.stat_2582079000");

    // Equipment local promotion + Sanctum Relic movement speed
    expect(
      applyContextStatDisambiguation("explicit.stat_681332047", { category: "weapon.bow", baseType: "Warmonger Bow" }),
    ).toBe("explicit.stat_210067635");
    expect(
      applyContextStatDisambiguation("explicit.stat_2250533757", { itemClass: "Relics", baseType: "Amphora Relic" }),
    ).toBe("sanctum.stat_1416455556");
    expect(
      applyContextStatDisambiguation("sanctum.stat_1416455556", { category: "armour.boots" }),
    ).toBe("explicit.stat_2250533757");

    // itemUrl invokes context disambiguation using itemClass/baseType/uniqueName
    const beltUrl = buildDirectItemTradeUrl(
      {
        itemClass: "Belts",
        baseType: "Plate Belt",
        account: "Seller#1234",
        explicitMods: ["Has 2 Charm Slots", "+30% to Fire Resistance"],
        implicits: [],
      },
      "Conquerors of Wraeclast",
    );
    const beltQuery = JSON.parse(decodeURIComponent(beltUrl.split("?q=")[1]!)) as {
      query: { stats: Array<{ filters: Array<{ id: string }> }> };
    };
    const beltIds = beltQuery.query.stats[0]?.filters.map((f) => f.id) ?? [];
    expect(beltIds).toContain("implicit.stat_1416292992");

    const relicUrl = buildDirectItemTradeUrl(
      {
        itemClass: "Relics",
        baseType: "Amphora Relic",
        account: "Seller#1234",
        explicitMods: ["10% increased Movement Speed"],
        implicits: [],
      },
      "Conquerors of Wraeclast",
    );
    const relicQuery = JSON.parse(decodeURIComponent(relicUrl.split("?q=")[1]!)) as {
      query: { stats: Array<{ filters: Array<{ id: string }> }> };
    };
    const relicIds = relicQuery.query.stats[0]?.filters.map((f) => f.id) ?? [];
    expect(relicIds).toContain("sanctum.stat_1416455556");
  });

  it("resolves verified PoE 2 1.0.1 stat phrases cleanly without over-matching", () => {
    const lifeOnKill = resolveTrade2StatId("Recover #% of maximum Life on Kill");
    expect(lifeOnKill?.id).toBe("explicit.stat_2023107756");
    expect(lifeOnKill?.matchType).toBe("exact");

    const causesStun = resolveTrade2StatId("Causes #% increased Stun Buildup");
    expect(causesStun?.id).toBe("explicit.stat_791928121");
    expect(causesStun?.matchType).toBe("exact");
    // Distinct from generic #% increased Stun Buildup
    expect(resolveTrade2StatId("#% increased Stun Buildup")?.id).toBe("explicit.stat_239367161");

    const sandDisks = resolveTrade2StatId("Sand Disks have #% increased Area of Effect");
    expect(sandDisks?.id).toBe("explicit.stat_1876670776");
    expect(sandDisks?.matchType).toBe("exact");
    expect(resolveTrade2StatId("sand disk area of effect")?.id).toBe("explicit.stat_1876670776");

    const rageOnHit = resolveTrade2StatId("Gain # Rage on Melee Hit");
    expect(rageOnHit?.id).toBe("explicit.stat_2709367754");
    expect(rageOnHit?.matchType).toBe("exact");

    const attackLevels = resolveTrade2StatId("to Level of all Attack Skills");
    expect(attackLevels?.id).toBe("explicit.stat_3035140377");
    expect(attackLevels?.matchType).toBe("alias");

    const meleeLevels = resolveTrade2StatId("to Level of all Melee Skills");
    expect(meleeLevels?.id).toBe("explicit.stat_9187492");
    expect(meleeLevels?.matchType).toBe("alias");

    // Passive-tree-only stat not present in Trade2 /api/trade2/data/stats must fail closed.
    expect(resolveTrade2StatId("increased Damage with Two Handed Weapons")).toBeNull();
  });

  it("forwards nested and flattened equipment_filters and req_filters without clobbering defaults", () => {
    const nestedInput = {
      equipment_filters: {
        filters: {
          ar: { min: 150 },
          es: { max: 0 },
          ev: { max: 0 },
          ward: { min: 50 },
        },
      },
      req_filters: {
        filters: {
          int: { max: 79 },
          str: { max: 120 },
          dex: { max: 90 },
          lvl: { max: 80 },
        },
      },
      trade_filters: {
        filters: {
          indexed: { option: "1day" },
        },
      },
    };
    const snapshot = JSON.stringify(nestedInput);

    const nestedRes = buildTrade2SearchUrl({
      category: "armour.gloves",
      rarity: "rare",
      filters: nestedInput,
    });
    expect(JSON.stringify(nestedInput)).toBe(snapshot);
    const nestedFilters = (nestedRes.query.query as { filters: Record<string, { filters: Record<string, unknown> }> }).filters;
    expect(nestedFilters.type_filters?.filters).toEqual({
      category: { option: "armour.gloves" },
      rarity: { option: "rare" },
    });
    expect(nestedFilters.equipment_filters?.filters).toEqual({
      ar: { min: 150 },
      es: { max: 0 },
      ev: { max: 0 },
      ward: { min: 50 },
    });
    expect(nestedFilters.req_filters?.filters).toEqual({
      int: { max: 79 },
      str: { max: 120 },
      dex: { max: 90 },
      lvl: { max: 80 },
    });
    expect(nestedFilters.trade_filters?.filters).toEqual({
      indexed: { option: "1day" },
    });
    expect(nestedRes.filters).toEqual(
      expect.arrayContaining(["Armour 150+", "ES <= 0", "Evasion <= 0", "Ward 50+", "req int <= 79"]),
    );

    // Flattened shape matching MCP mergeTradeMapFiltersArg(args)
    const flatRes = buildTrade2SearchUrl({
      category: "armour.gloves",
      min_armour: 200,
      equipment_filters: {
        filters: { ar: { min: 150, max: 400 }, es: { max: 0 }, ev: { max: 0 } },
      },
      req_filters: {
        filters: { int: { max: 79 } },
      },
      misc_filters: {
        disabled: true,
        filters: { corrupted: { option: "true" } },
      },
    });
    const flatFilters = (flatRes.query.query as { filters: Record<string, { filters: Record<string, unknown> }> }).filters;
    expect(flatFilters.equipment_filters?.filters).toEqual({
      ar: { min: 200, max: 400 },
      es: { max: 0 },
      ev: { max: 0 },
    });
    expect(flatFilters.req_filters?.filters).toEqual({ int: { max: 79 } });
    expect(flatFilters.misc_filters).toBeUndefined();
    expect(flatFilters.trade_filters?.filters).toEqual({ indexed: { option: "2weeks" } });
  });

  it("resolves all-ele-res, Against the Darkness small-passive, and corrupted jewel enchant resistance aliases", () => {
    const cases: Array<[string, string]> = [
      ["to all Elemental Resistances", "explicit.stat_2901986750"],
      ["all Elemental Resistances", "explicit.stat_2901986750"],
      ["Small Passive Skills in Radius also grant #% to Lightning Resistance", "explicit.stat_3994876825"],
      ["small passives lightning resistance", "explicit.stat_3994876825"],
      ["Small Passive Skills in Radius also grant #% to Cold Resistance", "explicit.stat_2884937919"],
      ["small passives cold resistance", "explicit.stat_2884937919"],
      ["Small Passive Skills in Radius also grant #% to Chaos Resistance", "explicit.stat_2264240911"],
      ["small passives chaos resistance", "explicit.stat_2264240911"],
      ["enchant Lightning Resistance", "enchant.stat_1671376347"],
      ["corrupted Lightning Resistance", "enchant.stat_1671376347"],
      ["enchant Chaos Resistance", "enchant.stat_2923486259"],
      ["corrupted Chaos Resistance", "enchant.stat_2923486259"],
      ["enchant Cold Resistance", "enchant.stat_4220027924"],
      ["corrupted Cold Resistance", "enchant.stat_4220027924"],
      ["enchant Fire Resistance", "enchant.stat_3372524247"],
      ["corrupted Fire Resistance", "enchant.stat_3372524247"],
    ];

    for (const [text, expectedId] of cases) {
      const resolved = resolveTrade2StatId(text);
      expect(resolved, `Expected "${text}" to resolve`).not.toBeNull();
      expect(resolved?.id, `Stat "${text}" mismatch`).toBe(expectedId);
    }

    // Raw enchant IDs and plain (enchant)-tagged resistance text also resolve cleanly
    expect(resolveTrade2StatId("enchant.stat_1671376347")?.id).toBe("enchant.stat_1671376347");
    expect(resolveTrade2StatId("+#% to Lightning Resistance (enchant)")?.id).toBe("enchant.stat_1671376347");
    expect(resolveTrade2StatId("+#% to Fire Resistance (enchant)")?.id).toBe("enchant.stat_3372524247");
    expect(resolveTrade2StatId("Small Passive Skills in Radius also grant +4% to Chaos Resistance")?.id).toBe(
      "explicit.stat_2264240911",
    );

    // Ensure explicit resistance resolution is unchanged
    expect(resolveTrade2StatId("+#% to Lightning Resistance")?.id).toBe("explicit.stat_1671376347");
    expect(resolveTrade2StatId("+#% to Fire Resistance")?.id).toBe("explicit.stat_3372524247");

    // Verify end-to-end URL builder output has zero unresolved stats
    const built = buildTrade2SearchUrl({
      category: "jewel",
      stats: [
        { text: "to all Elemental Resistances", min: 10 },
        { text: "small passives lightning resistance", min: 4 },
        { text: "corrupted Chaos Resistance", min: 8 },
      ],
    });
    expect(built.unresolved_stats).toBeUndefined();
    const stats = (
      built.query as { query: { stats: Array<{ filters: Array<{ id: string; value?: { min?: number } }> }> } }
    ).query.stats[0]!.filters;
    expect(stats).toEqual([
      { id: "explicit.stat_2901986750", value: { min: 10 } },
      { id: "explicit.stat_3994876825", value: { min: 4 } },
      { id: "enchant.stat_2923486259", value: { min: 8 } },
    ]);
  });

  it("maps min_rune_sockets to equipment_filters.filters.rune_sockets (not gem_sockets) in both buildTrade2SearchUrl and searchTrade2", async () => {
    const built = buildTrade2SearchUrl({
      category: "armour.chest",
      min_rune_sockets: 2,
    });
    const urlFilters = (
      built.query as { query: { filters: Record<string, { filters: Record<string, unknown> }> } }
    ).query.filters;
    expect(urlFilters.equipment_filters?.filters).toMatchObject({ rune_sockets: { min: 2 } });
    expect(urlFilters.misc_filters?.filters?.gem_sockets).toBeUndefined();

    // Verify searchTrade2 sends the identical filter payload
    clearTrade2SearchCache();
    resetTrade2RateLimitState();
    let capturedBody: Record<string, unknown> | null = null;
    const fakeFetch: typeof fetch = async (input, init) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
      if (url.includes("/api/trade2/search/")) {
        capturedBody = JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>;
        return new Response(JSON.stringify({ id: "q-rune", result: [], total: 0 }), {
          status: 200,
          headers: { "content-type": "application/json" },
        });
      }
      return new Response(JSON.stringify({ result: [] }), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    };

    try {
      await searchTrade2(
        {
          category: "armour.chest",
          min_rune_sockets: 2,
          limit: 1,
        },
        { fetchImpl: fakeFetch, noCache: true, zeroResultRecovery: false },
      );
    } finally {
      clearTrade2SearchCache();
      resetTrade2RateLimitState();
    }

    expect(capturedBody).not.toBeNull();
    const searchFilters = (
      capturedBody as unknown as { query: { filters: Record<string, { filters: Record<string, unknown> }> } }
    ).query.filters;
    expect(searchFilters.equipment_filters?.filters).toMatchObject({ rune_sockets: { min: 2 } });
    expect(searchFilters.misc_filters?.filters?.gem_sockets).toBeUndefined();
  });

  it("disambiguates Recover #% of maximum Mana on Kill to the separate (Jewel) stat ID on Jewels", () => {
    expect(resolveTrade2StatId("Recover 2% of maximum Mana on Kill", { category: "jewel" })?.id).toBe(
      "explicit.stat_1604736568",
    );
    expect(resolveTrade2StatId("Recover #% of maximum Mana on Kill", { base_type: "Sapphire" })?.id).toBe(
      "explicit.stat_1604736568",
    );
    expect(resolveTrade2StatId("Recover #% of maximum Mana on Kill (Jewel)")?.id).toBe(
      "explicit.stat_1604736568",
    );
    expect(resolveTrade2StatId("Recover 2% of maximum Mana on Kill", { category: "accessory.ring" })?.id).toBe(
      "explicit.stat_1030153674",
    );
    expect(applyContextStatDisambiguation("explicit.stat_1030153674", { baseType: "Sapphire" })).toBe(
      "explicit.stat_1604736568",
    );
    expect(applyContextStatDisambiguation("explicit.stat_1604736568", { category: "accessory.amulet" })).toBe(
      "explicit.stat_1030153674",
    );

    const jewelUrl = buildTrade2SearchUrl({
      base_type: "Sapphire",
      stats: [{ text: "Recover #% of maximum Mana on Kill", min: 2 }],
    });
    expect(jewelUrl.unresolved_stats ?? []).toEqual([]);
    const payload = jewelUrl.query as {
      query: { stats: Array<{ filters: Array<{ id: string; value?: { min?: number } }> }> };
    };
    expect(payload.query.stats[0]?.filters).toEqual([
      { id: "explicit.stat_1604736568", value: { min: 2 } },
    ]);
  });

  it("resolves verified Tablet stat IDs and labels without a live /data/stats fetch", () => {
    expect(resolveTrade2StatId("explicit.stat_3793155082")?.id).toBe("explicit.stat_3793155082");
    expect(resolveTrade2StatId("Map has #% increased number of Rare Monsters")?.id).toBe("explicit.stat_3793155082");
    expect(resolveTrade2StatId("explicit.stat_3836551197")?.id).toBe("explicit.stat_3836551197");
    expect(resolveTrade2StatId("#% increased Stack size of Simulacrum Splinters found in Map")?.id).toBe(
      "explicit.stat_3836551197",
    );
    expect(resolveTrade2StatId("#% increased Stack size of Simulacrum Splinters found in Area")?.id).toBe(
      "explicit.stat_3836551197",
    );
    expect(resolveTrade2StatId("pseudo.pseudo_number_of_uses_remaining")?.id).toBe(
      "pseudo.pseudo_number_of_uses_remaining",
    );
    expect(resolveTrade2StatId("# uses remaining (Tablets)")?.id).toBe("pseudo.pseudo_number_of_uses_remaining");

    const urlRes = buildTrade2SearchUrl({
      stats: [
        { id: "explicit.stat_3793155082", min: 20 },
        { id: "explicit.stat_3836551197", min: 15 },
        { id: "pseudo.pseudo_number_of_uses_remaining", min: 3 },
      ],
    });
    expect(urlRes.unresolved_stats).toBeUndefined();
    expect(urlRes.warnings).toBeUndefined();
    const payload = urlRes.query as {
      query: { stats: Array<{ filters: Array<{ id: string; value?: { min?: number } }> }> };
    };
    expect(payload.query.stats[0]?.filters).toEqual([
      { id: "explicit.stat_3793155082", value: { min: 20 } },
      { id: "explicit.stat_3836551197", value: { min: 15 } },
      { id: "pseudo.pseudo_number_of_uses_remaining", value: { min: 3 } },
    ]);
  });

  it("preserves official tablet stats from issue #408 by ID, string form, decoded URL, and text", () => {
    const ids = [
      "pseudo.pseudo_number_of_uses_remaining",
      "explicit.stat_4256531808",
      "explicit.stat_4142653832",
    ] as const;

    for (const id of ids) {
      expect(resolveTrade2StatId(id)?.id).toBe(id);
    }
    expect(resolveTrade2StatId("desecrated.stat_4256531808")?.id).toBe("desecrated.stat_4256531808");
    expect(resolveTrade2StatId("# uses remaining (Tablets)")?.id).toBe(
      "pseudo.pseudo_number_of_uses_remaining",
    );
    expect(resolveTrade2StatId("Abyss Pits in Area are twice as likely to have Rewards")?.id).toBe(
      "explicit.stat_4256531808",
    );
    expect(resolveTrade2StatId("Abyss Pits in Map are twice as likely to have Rewards")?.id).toBe(
      "explicit.stat_4256531808",
    );
    expect(resolveTrade2StatId("Map has #% increased Monster Rarity")?.id).toBe("explicit.stat_4142653832");
    expect(resolveTrade2StatId("Area has #% increased Monster Rarity")?.id).toBe("explicit.stat_4142653832");

    // Object filters preserve bounds and appear verbatim in both payload and decoded URL ?q=.
    const objRes = buildTrade2SearchUrl({
      category: "map.tablet",
      stats: [
        { id: "pseudo.pseudo_number_of_uses_remaining", min: 10 },
        { id: "explicit.stat_4256531808" },
        { id: "explicit.stat_4142653832", min: 20 },
      ],
    });
    expect(objRes.unresolved_stats).toBeUndefined();
    expect(objRes.warnings).toBeUndefined();
    const expectedObjFilters = [
      { id: "pseudo.pseudo_number_of_uses_remaining", value: { min: 10 } },
      { id: "explicit.stat_4256531808" },
      { id: "explicit.stat_4142653832", value: { min: 20 } },
    ];
    const objPayload = objRes.query as { query: { stats: Array<{ type: string; filters: unknown[] }> } };
    expect(objPayload.query.stats).toEqual([{ type: "and", filters: expectedObjFilters }]);
    const decodedObj = JSON.parse(new URL(objRes.url).searchParams.get("q")!) as typeof objPayload;
    expect(decodedObj.query.stats).toEqual([{ type: "and", filters: expectedObjFilters }]);

    // String ID filters are preserved verbatim even when any_mod_source is enabled (explicit domain pin).
    const strRes = buildTrade2SearchUrl({
      category: "map.tablet",
      any_mod_source: true,
      stats: [...ids],
    });
    expect(strRes.unresolved_stats).toBeUndefined();
    expect(strRes.warnings).toBeUndefined();
    const expectedStrFilters = ids.map((id) => ({ id }));
    const decodedStr = JSON.parse(new URL(strRes.url).searchParams.get("q")!) as typeof objPayload;
    expect(decodedStr.query.stats).toEqual([{ type: "and", filters: expectedStrFilters }]);

    // Exact official text filters resolve cleanly to the same IDs.
    const textRes = buildTrade2SearchUrl({
      category: "map.tablet",
      stats: [
        { text: "# uses remaining (Tablets)", min: 10 },
        { text: "Abyss Pits in Area are twice as likely to have Rewards" },
        { text: "Map has #% increased Monster Rarity", min: 20 },
      ],
    });
    expect(textRes.unresolved_stats).toBeUndefined();
    expect(textRes.warnings).toBeUndefined();
    const decodedText = JSON.parse(new URL(textRes.url).searchParams.get("q")!) as typeof objPayload;
    expect(decodedText.query.stats).toEqual([{ type: "and", filters: expectedObjFilters }]);
  });

  it("rejects malformed pipe-suffixed values on non-option dynamic stat IDs (e.g. explicit.stat_3299347043|100)", () => {
    registerTrade2DynamicStats([
      { id: "explicit.stat_3299347043", text: "+# to maximum Life" },
    ]);
    try {
      expect(resolveTrade2StatId("explicit.stat_3299347043|100")).toBeNull();
      const urlRes = buildTrade2SearchUrl({
        stats: ["explicit.stat_3299347043|100"],
      });
      expect(urlRes.unresolved_stats).toEqual(["explicit.stat_3299347043|100"]);
    } finally {
      clearTrade2DynamicStatsRegistry();
    }
  });

  it("lazily loads and indexes generated data/trade2-stats-1.0.json.gz across domains, options, and allocates", () => {
    const summary = getGeneratedTrade2StatsSummary();
    expect(summary.statCount).toBeGreaterThan(5000);
    expect(summary.optionCount).toBeGreaterThan(400);
    expect(summary.allocateCount).toBeGreaterThan(500);

    // Raw ID and exact label for a canonical generated stat outside the old 263-entry table.
    expect(resolveTrade2StatId("explicit.stat_3299347043")?.id).toBe("explicit.stat_3299347043");
    expect(resolveTrade2StatId("explicit.stat_3299347043|100")).toBeNull();

    // Generated Allocates <Notable> hashes resolve offline even after clearing dynamic overrides.
    clearTrade2AllocateStatsRegistry();
    expect(resolveTrade2StatId("Allocates Barbaric Strength", { category: "accessory.amulet" })?.id).toBe(
      "enchant.stat_2954116742|50562",
    );
    expect(resolveTrade2StatId("Allocates Subterfuge Mask", { category: "jewel" })?.id).toBe(
      "explicit.stat_2954116742|55193",
    );
  });

  it("sync-trade2-stats.mjs normalizes payloads deterministically and separates Allocates hashes", async () => {
    const modUrl = new URL("../../scripts/sync-trade2-stats.mjs", import.meta.url).href;
    const mod = (await import(/* @vite-ignore */ modUrl)) as {
      normalizeTrade2StatsPayload: (
        payload: unknown,
        meta?: { source?: string; patch?: string },
      ) => {
        version: string;
        statCount: number;
        optionCount: number;
        allocateCount: number;
        groups: Array<{ id: string; label: string; entries: Array<[string, string]> }>;
        allocates: Array<[string, string]>;
      };
      buildTrade2StatsGzip: (normalized: unknown) => Uint8Array;
    };

    const sample = {
      result: [
        {
          id: "explicit",
          label: "Explicit",
          entries: [
            { id: "explicit.stat_3836551197", text: "#% increased Stack size of Simulacrum Splinters found in Map" },
            { id: "explicit.stat_3836551197", text: "#% increased Stack size of Simulacrum Splinters found in Area" },
            { id: "explicit.stat_448592698|61", text: "+# to Level of all Ice Shot Skills" },
            { id: "explicit.stat_2954116742|50562", text: "Allocates Barbaric Strength" },
          ],
        },
        {
          id: "enchant",
          label: "Enchant",
          entries: [{ id: "enchant.stat_2954116742|50562", text: "Allocates Barbaric Strength" }],
        },
      ],
    };

    const a = mod.normalizeTrade2StatsPayload(sample, { source: "test", patch: "1.0.1" });
    const b = mod.normalizeTrade2StatsPayload(sample, { source: "test", patch: "1.0.1" });
    expect(a.statCount).toBe(3);
    expect(a.optionCount).toBe(1);
    expect(a.allocateCount).toBe(1);
    expect(a.allocates).toEqual([["50562", "Barbaric Strength"]]);
    expect(Buffer.from(mod.buildTrade2StatsGzip(a))).toEqual(Buffer.from(mod.buildTrade2StatsGzip(b)));
  });

  it("indexes all bundled Trade2 domains and exposes offline domain/stat lookup helpers", () => {
    expect(getTrade2StatDomains("Your Sand Disks are Vampiric")).toEqual(["explicit", "fractured"]);
    expect(getTrade2StatDomains("fractured.stat_2092597503")).toEqual(["explicit", "fractured"]);
    expect(getTrade2StatDomains("stat_2092597503")).toEqual(["explicit", "fractured"]);
    expect(getTrade2StatDomains("#% increased Skill Effect Duration")).toEqual([
      "explicit",
      "fractured",
      "crafted",
      "desecrated",
      "enchant",
      "rune",
    ]);
    expect(getTrade2StatDomains("stat_3377888098")).toEqual([
      "explicit",
      "fractured",
      "crafted",
      "desecrated",
      "enchant",
      "rune",
    ]);
    expect(getTrade2StatDomains("definitely not a real mod xyz")).toEqual([]);

    const vampiricHits = searchBundledTrade2Stats("Sand Disks", 5);
    expect(vampiricHits.length).toBeGreaterThanOrEqual(1);
    expect(vampiricHits[0]).toMatchObject({
      id: "explicit.stat_2092597503",
      hash: "stat_2092597503",
      text: "Your Sand Disks are Vampiric",
      domains: ["explicit", "fractured"],
      ids: ["explicit.stat_2092597503", "fractured.stat_2092597503"],
    });

    const hashHits = searchBundledTrade2Stats("stat_3377888098", 3);
    expect(hashHits[0]?.id).toBe("explicit.stat_3377888098");
    expect(hashHits[0]?.domains).toContain("crafted");
    expect(hashHits[0]?.domains).toContain("desecrated");

    const rVamp = resolveTrade2StatId("Your Sand Disks are Vampiric");
    expect(rVamp).toMatchObject({
      id: "explicit.stat_2092597503",
      text: "Your Sand Disks are Vampiric",
      availableDomains: ["explicit", "fractured"],
    });
    const rDur = resolveTrade2StatId("#% increased Skill Effect Duration");
    expect(rDur).toMatchObject({
      id: "explicit.stat_3377888098",
      text: "#% increased Skill Effect Duration",
      availableDomains: ["explicit", "fractured", "crafted", "desecrated", "enchant", "rune"],
    });
    const rFrac = resolveTrade2StatId("fractured.stat_2092597503");
    expect(rFrac).toMatchObject({
      id: "fractured.stat_2092597503",
      text: "Your Sand Disks are Vampiric",
      availableDomains: ["explicit", "fractured"],
    });
  });

  it("emits multi-domain count(min: 1) OR-groups for flag mods, any_mod_source, include_fractured, and stat_groups while preserving explicit domain pins", () => {
    // 1. Auto-expansion for unpinned boolean/flag mod existing in fractured.*
    const vampUrl = buildTrade2SearchUrl({
      category: "weapon.onesword",
      stats: ["Your Sand Disks are Vampiric"],
    });
    expect(vampUrl.unresolved_stats).toBeUndefined();
    const vampStats = (vampUrl.query.query as { stats: Array<{ type: string; value?: unknown; filters: unknown[] }> }).stats;
    expect(vampStats).toEqual([
      {
        type: "count",
        value: { min: 1 },
        filters: [
          { id: "explicit.stat_2092597503" },
          { id: "fractured.stat_2092597503" },
        ],
      },
    ]);
    expect(vampUrl.resolved_stats?.[0]?.ids).toEqual([
      "explicit.stat_2092597503",
      "fractured.stat_2092597503",
    ]);
    expect(vampUrl.resolved_stats?.[0]?.availableDomains).toEqual(["explicit", "fractured"]);

    // 2. Explicit opt-out keeps flag mod pinned to explicit.*
    const vampOptOut = buildTrade2SearchUrl({
      category: "weapon.onesword",
      stats: [{ text: "Your Sand Disks are Vampiric", include_fractured: false }],
    });
    expect((vampOptOut.query.query as { stats: unknown[] }).stats).toEqual([
      { type: "and", filters: [{ id: "explicit.stat_2092597503" }] },
    ]);

    // 3. any_mod_source: true (both per-stat and top-level) expands explicit + fractured + crafted + desecrated
    const durPerStat = buildTrade2SearchUrl({
      category: "armour.boots",
      stats: [{ text: "#% increased Skill Effect Duration", min: 30, any_mod_source: true }],
    });
    const durTopLevel = buildTrade2SearchUrl({
      category: "armour.boots",
      any_mod_source: true,
      stats: [{ text: "#% increased Skill Effect Duration", min: 30 }],
    });
    const expectedDurGroup = [
      {
        type: "count",
        value: { min: 1 },
        filters: [
          { id: "explicit.stat_3377888098", value: { min: 30 } },
          { id: "fractured.stat_3377888098", value: { min: 30 } },
          { id: "crafted.stat_3377888098", value: { min: 30 } },
          { id: "desecrated.stat_3377888098", value: { min: 30 } },
        ],
      },
    ];
    expect((durPerStat.query.query as { stats: unknown[] }).stats).toEqual(expectedDurGroup);
    expect((durTopLevel.query.query as { stats: unknown[] }).stats).toEqual(expectedDurGroup);

    // 4. include_fractured: true expands only explicit + fractured
    const durFrac = buildTrade2SearchUrl({
      category: "armour.boots",
      stats: [{ text: "#% increased Skill Effect Duration", min: 30, include_fractured: true }],
    });
    expect((durFrac.query.query as { stats: unknown[] }).stats).toEqual([
      {
        type: "count",
        value: { min: 1 },
        filters: [
          { id: "explicit.stat_3377888098", value: { min: 30 } },
          { id: "fractured.stat_3377888098", value: { min: 30 } },
        ],
      },
    ]);

    // 5. Explicit domain override stays pinned even with top-level any_mod_source: true
    for (const pinned of ["fractured.stat_2092597503", "explicit.stat_2092597503"]) {
      const res = buildTrade2SearchUrl({ any_mod_source: true, stats: [pinned] });
      expect((res.query.query as { stats: unknown[] }).stats).toEqual([
        { type: "and", filters: [{ id: pinned }] },
      ]);
    }
    const tagPinned = buildTrade2SearchUrl({
      any_mod_source: true,
      stats: ["Your Sand Disks are Vampiric (fractured)"],
    });
    expect((tagPinned.query.query as { stats: unknown[] }).stats).toEqual([
      { type: "and", filters: [{ id: "fractured.stat_2092597503" }] },
    ]);

    // 6. Standard numeric mod without any_mod_source stays a single `and` group
    const lifeRes = buildTrade2SearchUrl({
      stats: [{ text: "+# to maximum Life", min: 80 }],
    });
    expect((lifeRes.query.query as { stats: unknown[] }).stats).toEqual([
      { type: "and", filters: [{ id: "explicit.stat_3299347043", value: { min: 80 } }] },
    ]);

    // 7. Explicit stat_groups count(min: 1) preserves multi-domain entries
    const groupRes = buildTrade2SearchUrl({
      stat_groups: [
        {
          type: "count",
          value: { min: 1 },
          filters: ["explicit.stat_2092597503", "fractured.stat_2092597503"],
        },
      ],
    });
    expect((groupRes.query.query as { stats: unknown[] }).stats).toEqual([
      {
        type: "count",
        value: { min: 1 },
        filters: [
          { id: "explicit.stat_2092597503" },
          { id: "fractured.stat_2092597503" },
        ],
      },
    ]);

    // 8. exclude_stats flattens multi-domain expansion into `not`
    const exclRes = buildTrade2SearchUrl({
      any_mod_source: true,
      exclude_stats: [{ text: "#% increased Skill Effect Duration", min: 30 }],
    });
    expect((exclRes.query.query as { stats: unknown[] }).stats).toEqual([
      {
        type: "not",
        filters: [
          { id: "explicit.stat_3377888098", value: { min: 30 } },
          { id: "fractured.stat_3377888098", value: { min: 30 } },
          { id: "crafted.stat_3377888098", value: { min: 30 } },
          { id: "desecrated.stat_3377888098", value: { min: 30 } },
        ],
      },
    ]);
  });

  it("resolves Prism of Belief skill-level option stats (including abbreviated phrasing) and surfaces option-table guidance for unknown skills like Sand of the Dunes", () => {
    // Verified skills in data/trade2-stats-1.0.json.gz under explicit.stat_448592698|<optionId>
    expect(resolveTrade2StatId("+# to Level of all Sandblast Skills")?.id).toBe("explicit.stat_448592698|297");
    expect(resolveTrade2StatId("+# to Level of all Eviscerate Skills")?.id).toBe("explicit.stat_448592698|261");
    expect(resolveTrade2StatId("+# to Level of all Sand Scour Skills")?.id).toBe("explicit.stat_448592698|251");
    expect(resolveTrade2StatId("Level of all Sandblast Skills")?.id).toBe("explicit.stat_448592698|297");
    expect(resolveTrade2StatId("+# to Level of all Sandblast")?.id).toBe("explicit.stat_448592698|297");
    expect(resolveTrade2StatId("to Level of all Eviscerate Skills")?.id).toBe("explicit.stat_448592698|261");

    const sandblastBuilt = buildTrade2SearchUrl({
      unique_name: "Prism of Belief",
      stats: [{ text: "+# to Level of all Sandblast Skills", min: 1 }],
    });
    expect(sandblastBuilt.unresolved_stats).toBeUndefined();
    expect((sandblastBuilt.query.query as { stats: Array<{ filters: unknown[] }> }).stats[0]?.filters).toEqual([
      { id: "explicit.stat_448592698|297", value: { min: 1 } },
    ]);

    const numInSlot = buildTrade2SearchUrl({
      unique_name: "Prism of Belief",
      stats: ["+2 to Level of all Sandblast"],
    });
    expect(numInSlot.unresolved_stats).toBeUndefined();
    expect((numInSlot.query.query as { stats: Array<{ filters: unknown[] }> }).stats[0]?.filters).toEqual([
      { id: "explicit.stat_448592698|297", value: { min: 2 } },
    ]);

    // Sand of the Dunes is an ascendancy-granted skill absent from explicit.stat_448592698;
    // fail closed (never guess another skill) and surface closest skill-level options + clear warning.
    expect(resolveTrade2StatId("+# to Level of all Sand of the Dunes Skills")).toBeNull();
    const dunesBuilt = buildTrade2SearchUrl({
      unique_name: "Prism of Belief",
      stats: [{ text: "+# to Level of all Sand of the Dunes Skills", min: 1 }],
    });
    expect(dunesBuilt.unresolved_stats).toEqual(["+# to Level of all Sand of the Dunes Skills"]);
    const dunesCandidates = dunesBuilt.stat_candidates?.["+# to Level of all Sand of the Dunes Skills"] ?? [];
    expect(dunesCandidates.some((c) => c.id.startsWith("explicit.stat_448592698|"))).toBe(true);
    expect(dunesCandidates.some((c) => /Sand Scour|Sandblast/i.test(c.text))).toBe(true);
    expect(dunesCandidates.some((c) => /Bloodhound|Viper/i.test(c.text))).toBe(false);
    expect(
      dunesBuilt.warnings?.some((w) => /explicit\.stat_448592698/i.test(w) && /option/i.test(w) && /Sand of the Dunes/.test(w)),
    ).toBe(true);
  });

  it("warns pre-flight when rare Ruby/Emerald/Sapphire jewel searches request impossible explicit flat elemental or Chaos resistances (or wrong-element Max Resistance)", () => {
    const allResRuby = buildTrade2SearchUrl({
      base_type: "Ruby",
      rarity: "rare",
      stats: [{ text: "+#% to all Elemental Resistances", min: 10 }],
    });
    expect(
      allResRuby.warnings?.some(
        (w) =>
          /rare Ruby jewel/i.test(w) &&
          /corrupted-enchant-only/i.test(w) &&
          /enchant\.stat_2901986750/.test(w) &&
          /explicit\.stat_4095671657/.test(w),
      ),
    ).toBe(true);

    const fireResEmerald = buildTrade2SearchUrl({
      base_type: "Emerald",
      stats: [{ text: "+#% to Fire Resistance", min: 12 }],
    });
    expect(
      fireResEmerald.warnings?.some(
        (w) =>
          /rare Emerald jewel/i.test(w) &&
          /enchant\.stat_3372524247/.test(w) &&
          /explicit\.stat_4095671657/.test(w),
      ),
    ).toBe(true);

    const chaosResSapphire = buildTrade2SearchUrl({
      base_type: "Sapphire",
      rarity: "rare",
      stats: [{ id: "fractured.stat_2923486259", min: 10 }],
    });
    expect(
      chaosResSapphire.warnings?.some(
        (w) => /rare Sapphire jewel/i.test(w) && /corrupted-enchant-only/i.test(w) && /enchant\.stat_2923486259/.test(w),
      ),
    ).toBe(true);

    const wrongMaxRes = buildTrade2SearchUrl({
      base_type: "Ruby",
      rarity: "rare",
      stats: [{ text: "+#% to Maximum Cold Resistance", min: 2 }],
    });
    expect(
      wrongMaxRes.warnings?.some(
        (w) => /rare Ruby jewel/i.test(w) && /Maximum Cold Resistance/i.test(w) && /Maximum Fire Resistance/i.test(w),
      ),
    ).toBe(true);

    const genericRareJewel = buildTrade2SearchUrl({
      category: "jewel",
      rarity: "rare",
      stats: [{ text: "+#% to all Elemental Resistances", min: 8 }],
    });
    expect(
      genericRareJewel.warnings?.some(
        (w) => /corrupted-enchant-only/i.test(w) && /enchant\.stat_2901986750/.test(w),
      ),
    ).toBe(true);

    // Valid searches MUST NOT emit the impossible-explicit-mod warning:
    const validCases = [
      buildTrade2SearchUrl({ base_type: "Ruby", rarity: "rare", stats: [{ id: "enchant.stat_3372524247", min: 5 }] }),
      buildTrade2SearchUrl({ base_type: "Ruby", rarity: "rare", stats: [{ text: "corrupted Fire Resistance", min: 5 }] }),
      buildTrade2SearchUrl({ base_type: "Ruby", rarity: "rare", stats: [{ text: "+#% to Maximum Fire Resistance", min: 1 }] }),
      buildTrade2SearchUrl({ base_type: "Emerald", rarity: "rare", stats: [{ text: "+#% to Maximum Lightning Resistance", min: 1 }] }),
      buildTrade2SearchUrl({ base_type: "Sapphire", rarity: "rare", stats: [{ text: "+#% to Maximum Cold Resistance", min: 1 }] }),
      buildTrade2SearchUrl({ base_type: "Sapphire", rarity: "rare", stats: [{ text: "Minions have +#% to all Elemental Resistances", min: 8 }] }),
      buildTrade2SearchUrl({ base_type: "Ruby", rarity: "rare", stats: [{ text: "Damage Penetrates #% Fire Resistance", min: 5 }] }),
      buildTrade2SearchUrl({ base_type: "Ruby", unique_name: "Grand Spectrum", rarity: "unique", stats: [{ text: "+#% to all Elemental Resistances", min: 4 }] }),
      buildTrade2SearchUrl({ base_type: "Ruby Ring", rarity: "rare", stats: [{ text: "+#% to Fire Resistance", min: 30 }] }),
      buildTrade2SearchUrl({ base_type: "Ruby", rarity: "rare", exclude_stats: [{ text: "+#% to Fire Resistance" }] }),
    ];
    for (const c of validCases) {
      expect(c.warnings?.some((w) => /corrupted-enchant-only|cannot roll explicit/i.test(w)) ?? false).toBe(false);
    }
  });

  it("normalizes trade_filters.account across nested, shorthand, and convenience aliases plus req_filters.lvl min/max (#397)", () => {
    const getFilters = (res: ReturnType<typeof buildTrade2SearchUrl>) =>
      (res.query.query as { filters: Record<string, { filters: Record<string, unknown> }> }).filters;

    // Nested Trade2 shape: filters.trade_filters.filters.account.input + req_filters.filters.lvl
    const nested = buildTrade2SearchUrl({
      filters: {
        trade_filters: {
          filters: {
            account: { input: "  ExileSeller#1234  " },
          },
        },
        req_filters: {
          filters: {
            lvl: { min: 12, max: 45 },
          },
        },
      },
    });
    expect(getFilters(nested).trade_filters?.filters.account).toEqual({ input: "ExileSeller#1234" });
    expect(getFilters(nested).req_filters?.filters.lvl).toEqual({ min: 12, max: 45 });
    expect(nested.filters).toEqual(expect.arrayContaining(["seller ExileSeller#1234", "req lvl 12-45"]));

    // String shorthand inside trade_filters
    const shorthand = buildTrade2SearchUrl({
      trade_filters: {
        account: "ShopKeep#9999",
      },
    });
    expect(getFilters(shorthand).trade_filters?.filters.account).toEqual({ input: "ShopKeep#9999" });
    expect(shorthand.filters).toContain("seller ShopKeep#9999");

    // filters.account as string and as { input }
    const filtersAccountStr = buildTrade2SearchUrl({
      filters: { account: "Alpha#0001" },
    });
    expect(getFilters(filtersAccountStr).trade_filters?.filters.account).toEqual({ input: "Alpha#0001" });

    const filtersAccountObj = buildTrade2SearchUrl({
      filters: { account: { input: "Beta#0002" } },
    });
    expect(getFilters(filtersAccountObj).trade_filters?.filters.account).toEqual({ input: "Beta#0002" });

    // Top-level convenience aliases: account, seller, seller_account
    expect(getFilters(buildTrade2SearchUrl({ account: "Acc#1" })).trade_filters?.filters.account).toEqual({
      input: "Acc#1",
    });
    expect(getFilters(buildTrade2SearchUrl({ seller: "Sel#2" })).trade_filters?.filters.account).toEqual({
      input: "Sel#2",
    });
    expect(
      getFilters(buildTrade2SearchUrl({ seller_account: "SelAcc#3" })).trade_filters?.filters.account,
    ).toEqual({ input: "SelAcc#3" });

    // Blank/whitespace account values are dropped instead of emitting empty filters
    const blank = buildTrade2SearchUrl({
      trade_filters: { filters: { account: { input: "   " } } },
    });
    expect(getFilters(blank).trade_filters?.filters.account).toBeUndefined();

    // Convenience account overrides nested trade_filters.account
    const override = buildTrade2SearchUrl({
      account: "Winner#1",
      filters: { trade_filters: { filters: { account: { input: "Loser#2" } } } },
    });
    expect(getFilters(override).trade_filters?.filters.account).toEqual({ input: "Winner#1" });

    // req_filters.lvl convenience aliases + merging with nested min
    const maxLevelAlias = buildTrade2SearchUrl({ max_level: 38 });
    expect(getFilters(maxLevelAlias).req_filters?.filters.lvl).toEqual({ max: 38 });
    expect(maxLevelAlias.filters).toContain("req lvl <= 38");

    const minAndMax = buildTrade2SearchUrl({ min_level_req: 15, max_level_req: 50 });
    expect(getFilters(minAndMax).req_filters?.filters.lvl).toEqual({ min: 15, max: 50 });
    expect(minAndMax.filters).toContain("req lvl 15-50");

    const minAlias = buildTrade2SearchUrl({ min_level: 20 });
    expect(getFilters(minAlias).req_filters?.filters.lvl).toEqual({ min: 20 });
    expect(minAlias.filters).toContain("req lvl 20+");

    const mergedLvl = buildTrade2SearchUrl({
      max_level_req: 55,
      filters: { req_filters: { filters: { lvl: { min: 10, max: 80 } } } },
    });
    expect(getFilters(mergedLvl).req_filters?.filters.lvl).toEqual({ min: 10, max: 55 });
    expect(mergedLvl.filters).toContain("req lvl 10-55");
  });

  it("supports query key on stat filter objects (regression: telemetry JSON.stringify fallback)", () => {
    const res = buildTrade2SearchUrl({
      base_type: "Unset Ring",
      stats: [
        { min: 130, query: "to maximum Life" },
        { min: 2, query: "to Level of all Melee Skills" },
      ],
    });
    expect(res.unresolved_stats).toBeUndefined();
    expect(res.resolved_stats).toHaveLength(2);
    expect(res.resolved_stats?.[0]).toMatchObject({
      id: "explicit.stat_3299347043",
      min: 130,
    });
    expect(res.resolved_stats?.[1]).toMatchObject({
      id: "explicit.stat_9187492",
      min: 2,
    });
  });

  it("resolves '# Empty Affix Modifiers' alias to pseudo.pseudo_number_of_empty_affix_mods", () => {
    const res = buildTrade2SearchUrl({
      base_type: "Gold Ring",
      rarity: "rare",
      stats: [{ text: "# Empty Affix Modifiers", min: 1 }],
    });
    expect(res.unresolved_stats).toBeUndefined();
    expect(res.resolved_stats?.[0]).toMatchObject({
      id: "pseudo.pseudo_number_of_empty_affix_mods",
      min: 1,
    });
  });
});
