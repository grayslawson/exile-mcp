import { RE2JS } from "re2js";
import { describe, expect, it } from "vitest";
import { POE2_RELIC_MODS, POE2_TABLET_MODS } from "../data/regex-mod-tables.js";
import {
  WAYSTONE_HEADER_AND_PROPERTY_LINES,
  WAYSTONE_MODS,
  WAYSTONE_OPTIMIZATION_TABLE,
} from "../data/waystone-mods.js";
import {
  compileDecimalRangeRegex,
  compileIntegerRangeRegex,
  compilePoe2Regex,
  diagnosePoe2Regex,
  findMinimalUniqueToken,
  generatePoe2NumberRegex,
} from "./compiler.js";

describe("poe2.re-compatible Waystone / Vendor / Tablet / Relic Regex Compiler", () => {
  it("uses valid poe2.re negation syntax (\"!term1|term2\" inside quotes, NEVER !\"...\")", () => {
    const res = compilePoe2Regex({
      domain: "waystone",
      build_preset: "cold_freeze",
      poe2_re_compatible: true,
    });
    expect(res.regex.startsWith('"!')).toBe(true);
    expect(res.regex).not.toMatch(/!"/);
    expect(res.char_length).toBeLessThanOrEqual(29);
    expect(res.max_chars).toBe(50);
    expect(res.within_client_limit).toBe(true);
    expect(res.false_positives).toBe(0);
    expect(res.false_negatives).toBe(0);
  });

  it("defaults max_chars to PoE2's safe 50-char universal limit and never truncates mid-quote", () => {
    const tight = compilePoe2Regex({
      domain: "waystone",
      avoid_hazards: true,
      archetypes: ["es_ci", "melee", "bleed"],
      max_chars: 30,
    });
    expect(tight.char_length).toBeLessThanOrEqual(30);
    expect(tight.within_client_limit).toBe(true);
    expect(tight.regex.startsWith('"!')).toBe(true);
    expect(tight.regex.endsWith('"')).toBe(true);
    expect((tight.regex.match(/"/g) ?? []).length % 2).toBe(0);
    expect(tight.false_positives).toBe(0);
  });

  it("produces compact 0-FP/0-FN clean-room tokens for all 9 core hazard mods", () => {
    const cases: string[] = [
      "Ailment Threshold",
      "Ele Res",
      "Extra ES",
      "Minus Max Res",
      "Temporal Chains",
      "Extra Chaos",
      "Less Recovery",
      "Burning Ground",
      "Cooldown Recovery",
    ];

    for (const term of cases) {
      const res = compilePoe2Regex({
        domain: "waystone",
        exclude: [term],
        poe2_re_compatible: true,
      });
      expect(res.regex.startsWith('"!') && res.regex.endsWith('"'), `term="${term}"`).toBe(true);
      expect(res.char_length, `len for "${term}"`).toBeLessThanOrEqual(9);
      expect(res.false_positives, `FP for "${term}"`).toBe(0);
      expect(res.false_negatives, `FN for "${term}"`).toBe(0);
    }

    // All 9 combined still fit well under 50 characters
    const combined = compilePoe2Regex({
      domain: "waystone",
      exclude: cases,
      poe2_re_compatible: true,
    });
    expect(combined.regex.startsWith('"!') && combined.regex.endsWith('"')).toBe(true);
    expect(combined.char_length).toBeLessThanOrEqual(42);
    expect(combined.false_positives).toBe(0);
    expect(combined.false_negatives).toBe(0);
    expect(combined.char_length).toBeLessThanOrEqual(50);
    expect(combined.false_positives).toBe(0);
    expect(combined.false_negatives).toBe(0);
  });

  it("has 0 false positives against normal Waystone headers, property lines, and safe mods", () => {
    const res = compilePoe2Regex({
      domain: "waystone",
      build_preset: "ice_shot_deadeye",
      poe2_re_compatible: true,
    });
    const inner = res.regex.slice(2, -1); // strip leading `"!` and trailing `"`
    const re = new RegExp(inner, "i");

    // Must not match any Waystone header / property / footer line
    for (const line of WAYSTONE_HEADER_AND_PROPERTY_LINES) {
      expect(re.test(line), `Matched header/property line: ${line}`).toBe(false);
    }

    // Must not match safe / juice mods on a real Waystone tooltip
    const safeWaystoneTooltip = [
      "Item Class: Waystones",
      "Rarity: Rare",
      "Blighted Horizon",
      "Waystone (Tier 15)",
      "--------",
      "Revives Available: 2 (augmented)",
      "Pack Size: +25% (augmented)",
      "Monster Effectiveness: +28% (augmented)",
      "Item Rarity: +60% (augmented)",
      "Waystone Drop Chance: +150% (augmented)",
      "Experience Gained: +15% (augmented)",
      "--------",
      "Item Level: 81",
      "--------",
      "Monsters deal 20% of Damage as Extra Fire",
      "Monsters deal 20% of Damage as Extra Cold",
      "Monsters deal 20% of Damage as Extra Lightning",
      "25% more Monster Life",
      "20% increased Monster Damage",
      "40% less effect of Curses on Monsters",
      "Can be used in a Map Device, allowing you to enter a Map. Waystones can only be used once.",
    ].join("\n");
    expect(re.test(safeWaystoneTooltip)).toBe(false);

    // Must match bricked Waystones (Ailment Threshold, Ele Res, Extra ES, Minus Max Res, Temp Chains, Extra Chaos)
    const brickedTooltips = [
      "Monsters have 65% increased Ailment Threshold",
      "+30% Monster Elemental Resistances",
      "Monsters gain 25% of maximum Life as Extra maximum Energy Shield",
      "-8% maximum Player Resistances",
      "Players are periodically Cursed with Temporal Chains",
      "Monsters deal 20% of Damage as Extra Chaos",
    ];
    for (const bad of brickedTooltips) {
      expect(re.test(bad), `Missed hazard: ${bad}`).toBe(true);
    }
  });

  it("supports all curated build_preset values under 50 chars with 0 FP / 0 FN", () => {
    const presets = ["cold_freeze", "es_evasion", "mana_stacker", "crit", "chaos_low", "es_ci", "minion", "bleed", "melee", "leech"];
    for (const preset of presets) {
      const res = compilePoe2Regex({ domain: "waystone", build_preset: preset });
      expect(res.regex.startsWith('"!')).toBe(true);
      expect(res.char_length, `preset=${preset}`).toBeLessThanOrEqual(50);
      expect(res.within_client_limit).toBe(true);
      expect(res.false_positives).toBe(0);
      expect(res.false_negatives).toBe(0);
    }
  });

  it("supports safe poe2.re optimizationTable compression without colliding with (augmented)", () => {
    const opt = compilePoe2Regex({
      domain: "waystone",
      build_preset: "cold_freeze",
      optimize_tokens: true,
    });
    expect(opt.char_length).toBeLessThan(28);
    expect(opt.false_positives).toBe(0);
    expect(opt.false_negatives).toBe(0);
    expect(opt.regex).not.toContain("men");

    // Also verify all 32 canonical Waystone tokens have 0 FP against header/property lines
    for (const mod of WAYSTONE_MODS) {
      const single = compilePoe2Regex({ domain: "waystone", exclude: [mod.id] });
      expect(single.false_positives, `mod=${mod.id}`).toBe(0);
      expect(single.false_negatives, `mod=${mod.id}`).toBe(0);
    }
  });

  it("matches poe2.re Waystone tier, revives, rarity, state, and numeric quantifier formats", () => {
    expect(generatePoe2NumberRegex(25, false)).toBe("(2[5-9]|[3-9].|\\d{3,})");
    expect(generatePoe2NumberRegex(25, true)).toBe("([2-9].|\\d{3,})");
    expect(generatePoe2NumberRegex(150, false)).toBe("(1[5-9].|[2-9]..|\\d{4,})");

    const re1000 = new RegExp(generatePoe2NumberRegex(1000));
    expect(re1000.test("1000")).toBe(true);
    expect(re1000.test("1250")).toBe(true);
    expect(re1000.test("9999")).toBe(true);
    expect(re1000.test("10000")).toBe(true);
    expect(re1000.test("100")).toBe(false);
    expect(re1000.test("999")).toBe(false);

    const re1500 = new RegExp(generatePoe2NumberRegex(1500));
    expect(re1500.test("1500")).toBe(true);
    expect(re1500.test("1999")).toBe(true);
    expect(re1500.test("9999")).toBe(true);
    expect(re1500.test("10000")).toBe(true);
    expect(re1500.test("150")).toBe(false);
    expect(re1500.test("1499")).toBe(false);

    const juice = compilePoe2Regex({
      domain: "waystone",
      min_tier: 15,
      max_tier: 16,
      min_revives: 0,
      max_revives: 0,
      rarity: ["magic", "rare"],
      delirious: true,
      uncorrupted: true,
      min_pack_size: 25,
      min_item_rarity: 60,
      round10: true,
      max_chars: 250,
    });
    expect(juice.regex).toContain('"y: (m|r)"');
    expect(juice.regex).toContain('"er 1[56]\\)"');
    expect(juice.regex).toContain('"le: 0"');
    expect(juice.regex).toContain("delir");
    expect(juice.regex).toContain("!corr");
    expect(juice.regex).toContain('"m rar.*([6-9].|\\d{3,})%"');
    expect(juice.regex).toContain('"k s.*([2-9].|\\d{3,})%"');
    expect(juice.within_client_limit).toBe(true);
    expect(juice.warnings.some((w) => w.includes("(>50)") && w.includes("max_chars: 50"))).toBe(true);
  });

  it("compiles poe2.re-compatible Vendor, Tablet, and Relic regexes", () => {
    const vendor = compilePoe2Regex({
      domain: "vendor",
      must_match: ["physical damage", "movement speed"],
      any_match: ["+1 to Level", "Spirit"],
      min_ilvl: 82,
      max_chars: 250,
    });
    expect(vendor.regex).toContain('"m level: (8[2-9]|9\\d)\\b"');
    expect(vendor.regex).toContain('"ysical damage($| to)"');
    expect(vendor.regex).toContain('"\\d+% i.+mov"');
    expect(vendor.regex).toContain('"^\\+.*ills$|o sp"');
    // Verify #597: physical damage vendor regex does NOT match weapon property line
    const physRe = new RegExp("ysical damage($| to)", "im");
    expect(physRe.test("Physical Damage: 12-20")).toBe(false);
    expect(physRe.test("45% increased Physical Damage")).toBe(true);
    expect(physRe.test("Adds 2 to 4 Physical Damage to Attacks")).toBe(true);

    const tablet = compilePoe2Regex({
      domain: "tablet",
      tablet_types: ["breach"],
      min_uses: 5,
      must_match: ["increased Pack Size"],
      max_chars: 250,
    });
    expect(tablet.regex).toContain('"reac"');
    expect(tablet.regex).toContain('"([5-9]|1\\d|20) us"');

    const relic = compilePoe2Regex({
      domain: "relic",
      any_match: ["Honour Resistance", "increased Movement Speed"],
      max_chars: 50,
    });
    expect(relic.char_length).toBeLessThanOrEqual(50);
    const relicRe = new RegExp(relic.regex.slice(1, -1), "i");
    expect(relicRe.test("+25% to Honour Resistance")).toBe(true);
    expect(relicRe.test("10% increased Movement Speed")).toBe(true);
    expect(relicRe.test("15% increased maximum Life")).toBe(false);
  });

  it("preserves custom_pool and findMinimalUniqueToken behavior", () => {
    const tok = findMinimalUniqueToken("Area has patches of Burning Ground", ["25% increased Monster Pack Size"]);
    expect(tok.length).toBeGreaterThanOrEqual(3);
    expect("25% increased Monster Pack Size".toLowerCase().includes(tok)).toBe(false);

    const custom = compilePoe2Regex({
      domain: "waystone",
      exclude: ["alpha"],
      custom_pool: [
        { id: "alpha", text: "Monsters deal Alpha Damage", side: "prefix", archetypes: ["es_ci"] },
        { id: "beta", text: "Monsters drop Beta Loot", side: "suffix", archetypes: [] },
      ],
    });
    expect(custom.regex).toBe('"!dea"');
    expect(custom.false_positives).toBe(0);
    expect(custom.false_negatives).toBe(0);
  });

  it("warns explicitly for unsupported rarity/item-level clauses in stash, item and jewel domains", () => {
    const stash = compilePoe2Regex({
      domain: "stash",
      rarity: "rare",
      min_ilvl: 82,
      must_match: ["Gaze"],
    });
    expect(stash.regex).toContain("Gaze");
    expect(stash.warnings.some((w) => /unsupported clause.*rarity.*rare/i.test(w))).toBe(true);
    expect(stash.warnings.some((w) => /unsupported clause.*item level.*82/i.test(w))).toBe(true);
    expect(stash.warnings.some((w) => /item-name literals.*verbatim.*everlasting gaze/i.test(w))).toBe(true);

    const item = compilePoe2Regex({
      domain: "item",
      rarity: ["magic", "rare"],
      min_ilvl: 82,
      max_ilvl: 86,
      any_match: ["Sekhema"],
      quality: true,
      sockets: true,
      min_clvl: 90,
    });
    expect(item.regex).toContain("Sekhema");
    for (const pattern of [/rarity.*magic, rare/i, /item level.*82-86/i, /quality/i, /sockets/i, /character level.*90/i]) {
      expect(item.warnings.some((w) => pattern.test(w)), `missing warning ${pattern}`).toBe(true);
    }

    const jewel = compilePoe2Regex({ domain: "jewel", rarity: "rare", min_ilvl: 82, max_ilvl: 84, exclude: ["Corrupted"] });
    expect(jewel.regex).not.toBe("");
    expect(jewel.warnings.some((w) => /unsupported clause.*rarity.*rare/i.test(w))).toBe(true);
    expect(jewel.warnings.some((w) => /unsupported clause.*item level.*82-84/i.test(w))).toBe(true);
    expect(jewel.warnings.some((w) => /exclude.*corrupted.*unsupported clause/i.test(w))).toBe(false);
  });

  it("does not warn about unsupported rarity/item level on domains that emit them", () => {
    const vendor = compilePoe2Regex({ domain: "vendor", rarity: "rare", min_ilvl: 82 });
    expect(vendor.regex).toContain("m level:");
    expect(vendor.warnings).toEqual([]);
    const tablet = compilePoe2Regex({ domain: "tablet", rarity: "magic" });
    expect(tablet.warnings).toEqual([]);
  });

  it("names every clause dropped by the max_chars cap in warnings", () => {
    const res = compilePoe2Regex({
      domain: "stash",
      must_match: ["BoundaryNameOne", "BoundaryNameTwo", "BoundaryNameThree"],
      max_chars: 25,
    });
    expect(res.char_length).toBeLessThanOrEqual(25);
    expect(res.regex).toContain("BoundaryNameOne");
    expect(res.omitted_clauses.length).toBeGreaterThanOrEqual(1);
    expect(res.warnings.some((w) => w.includes("Omitted") && w.includes("clause") && w.includes("char cap"))).toBe(true);
    for (const omitted of res.omitted_clauses) {
      expect(res.warnings.some((w) => w.includes(omitted)), `warning must name omitted clause ${omitted}`).toBe(true);
    }
  });

  it("compiles non-empty vendor regexes from wanted_mods, include, and build_preset within 50 chars", () => {
    const wanted = compilePoe2Regex({
      domain: "vendor",
      wanted_mods: ["Movement Speed", "maximum Life"],
      max_chars: 50,
    });
    expect(wanted.regex.length).toBeGreaterThan(0);
    expect(wanted.char_length).toBeLessThanOrEqual(50);
    expect(wanted.within_client_limit).toBe(true);

    const goodBoots = "Item Class: Boots\nRarity: Rare\n25% increased Movement Speed\n+72 to maximum Life";
    const goodLifeOnly = "Item Class: Rings\nRarity: Magic\n+55 to maximum Life";
    const trashItem = "Item Class: Boots\nRarity: Normal\nQuality: +20%";
    expect(diagnosePoe2Regex(wanted.regex, [goodBoots]).matched).toBe(true);
    expect(diagnosePoe2Regex(wanted.regex, [goodLifeOnly]).matched).toBe(true);
    expect(diagnosePoe2Regex(wanted.regex, [trashItem]).matched).toBe(false);

    const withInclude = compilePoe2Regex({
      domain: "vendor",
      include: ["Movement Speed", "Resistance"],
      max_chars: 50,
    });
    expect(withInclude.regex.length).toBeGreaterThan(0);
    expect(withInclude.char_length).toBeLessThanOrEqual(50);
    expect(diagnosePoe2Regex(withInclude.regex, [
      "Item Class: Boots\nRarity: Rare\n20% increased Movement Speed\n+31% to Fire Resistance",
    ]).matched).toBe(true);
    expect(diagnosePoe2Regex(withInclude.regex, [trashItem]).matched).toBe(false);

    const many = compilePoe2Regex({
      domain: "vendor",
      wanted_mods: ["Movement Speed", "maximum Life", "Resistance", "+1 to Level", "Spirit", "Rarity"],
      max_chars: 50,
    });
    expect(many.regex.length).toBeGreaterThan(0);
    expect(many.char_length).toBeLessThanOrEqual(50);
    expect(many.omitted_clauses.length).toBeGreaterThanOrEqual(1);
    expect(many.warnings.some((w) => w.includes("Rarity"))).toBe(true);

    const preset = compilePoe2Regex({
      domain: "vendor",
      build_preset: "es_ci",
      max_chars: 50,
    });
    expect(preset.regex.length).toBeGreaterThan(0);
    expect(preset.char_length).toBeLessThanOrEqual(50);
    expect(diagnosePoe2Regex(preset.regex, [
      "Item Class: Body Armours\nRarity: Rare\n+95 to maximum Energy Shield\n+30% to Cold Resistance\n20% increased Movement Speed",
    ]).matched).toBe(true);
  });

  it("never collides hazard tokens with benign PoE 2 words, notes, or built-in shrines", () => {
    const benignStrings = [
      "Notes of the Vaal",
      "Notes of Chaos",
      "Area contains built-in shrines",
      "notes",
      "built",
      "lightning",
      "ignite",
      "energy",
      "shield",
      "shrines",
      "chaos",
      "physical",
      "elemental",
      "quantity",
      "rarity",
      "pack",
      "size",
      "monsters",
      "players",
      "area",
      "contains",
      "increased",
      "more",
      "damage",
      "life",
      "mana",
      "speed",
      "crit",
      "stun",
    ];

    // Specifically verify ele_pen, stun_buildup, ailment_threshold, ignited_ground
    const elePen = compilePoe2Regex({ domain: "waystone", exclude: ["ele_pen"], max_chars: 50 });
    const elePenRe = new RegExp(elePen.regex.slice(2, -1), "i");
    expect(elePenRe.test("Monster Damage Penetrates 15% Elemental Resistances")).toBe(true);
    expect(elePenRe.test("Notes of the Vaal")).toBe(false);
    expect(elePenRe.test("Notes of Chaos")).toBe(false);
    expect(elePen.regex).toContain("tes"); // stays compatible with substring checks via "ates"
    expect(elePen.regex).not.toBe('"!tes"');

    const stunBuildup = compilePoe2Regex({ domain: "waystone", exclude: ["stun_buildup"], max_chars: 50 });
    const stunRe = new RegExp(stunBuildup.regex.slice(2, -1), "i");
    expect(stunRe.test("Monsters have 100% increased Stun Buildup")).toBe(true);
    expect(stunRe.test("Area contains built-in shrines")).toBe(false);
    expect(stunRe.test("built")).toBe(false);

    // Every single mod and every preset (plain + optimized) must have 0 FP on all benign strings
    for (const mod of WAYSTONE_MODS) {
      const res = compilePoe2Regex({ domain: "waystone", exclude: [mod.id], max_chars: 50 });
      const re = new RegExp(res.regex.slice(2, -1), "i");
      expect(res.char_length).toBeLessThanOrEqual(50);
      expect(res.false_positives, `mod=${mod.id} regex=${res.regex}`).toBe(0);
      expect(res.false_negatives, `mod=${mod.id} regex=${res.regex}`).toBe(0);
      for (const word of benignStrings) {
        expect(re.test(word), `mod=${mod.id} regex=${res.regex} collided with "${word}"`).toBe(false);
      }
    }

    const presets = ["cold_freeze", "es_evasion", "mana_stacker", "crit", "chaos_low", "es_ci", "evasion", "minion", "bleed", "melee", "leech"];
    for (const preset of presets) {
      for (const optimize_tokens of [false, true]) {
        const res = compilePoe2Regex({ domain: "waystone", build_preset: preset, optimize_tokens, max_chars: 50 });
        const re = new RegExp(res.regex.slice(2, -1), "i");
        expect(res.char_length, `preset=${preset} opt=${optimize_tokens}`).toBeLessThanOrEqual(50);
        expect(res.false_positives, `preset=${preset} opt=${optimize_tokens}`).toBe(0);
        expect(res.false_negatives, `preset=${preset} opt=${optimize_tokens}`).toBe(0);
        for (const word of benignStrings) {
          expect(re.test(word), `preset=${preset} opt=${optimize_tokens} regex=${res.regex} collided with "${word}"`).toBe(false);
        }
      }
    }
  });

  it("prioritizes explicit juice clauses under 50 chars and warns when hazards or extra clauses are omitted", () => {
    const rarities = compilePoe2Regex({
      domain: "waystone",
      min_item_rarity: 120,
      min_monster_rarity: 20,
      max_chars: 50,
    });
    expect(rarities.char_length).toBeLessThanOrEqual(50);
    expect(rarities.omitted_clauses).toEqual([]);
    expect(rarities.clauses.some((c) => /Item Rarity >= 120%/.test(c.label))).toBe(true);
    expect(rarities.clauses.some((c) => /Monster Rarity >= 20%/.test(c.label))).toBe(true);
    expect(diagnosePoe2Regex(rarities.regex, [
      "Item Rarity: +125% (augmented)\nMonster Rarity: +25% (augmented)",
    ]).matched).toBe(true);
    expect(diagnosePoe2Regex(rarities.regex, [
      "Item Rarity: +119% (augmented)\nMonster Rarity: +25% (augmented)",
    ]).matched).toBe(false);
    expect(diagnosePoe2Regex(rarities.regex, [
      "Item Rarity: +125% (augmented)\nMonster Rarity: +9% (augmented)",
    ]).matched).toBe(false);

    const juiceVsHazards = compilePoe2Regex({
      domain: "waystone",
      avoid_hazards: true,
      archetypes: ["es_ci"],
      min_item_rarity: 80,
      min_pack_size: 25,
      max_chars: 50,
    });
    expect(juiceVsHazards.char_length).toBeLessThanOrEqual(50);
    expect(juiceVsHazards.clauses.some((c) => /Item Rarity >= 80%/.test(c.label))).toBe(true);
    expect(juiceVsHazards.clauses.some((c) => /Pack Size >= 25%/.test(c.label))).toBe(true);
    expect(juiceVsHazards.omitted_clauses.length).toBeGreaterThan(0);
    expect(juiceVsHazards.warnings.some((w) => /Omitted/i.test(w))).toBe(true);
    expect(diagnosePoe2Regex(juiceVsHazards.regex, [
      "Item Rarity: +85% (augmented)\nPack Size: +25% (augmented)",
    ]).matched).toBe(true);
    expect(diagnosePoe2Regex(juiceVsHazards.regex, [
      "Item Rarity: +85% (augmented)\nPack Size: +24% (augmented)",
    ]).matched).toBe(false);

    const quantAndRarity = compilePoe2Regex({
      domain: "waystone",
      avoid_hazards: true,
      archetypes: ["es_ci"],
      min_item_quantity: 80,
      min_item_rarity: 100,
      max_chars: 50,
    });
    expect(quantAndRarity.char_length).toBeLessThanOrEqual(50);
    expect(quantAndRarity.clauses.some((c) => /Item Quantity >= 80%/.test(c.label))).toBe(true);
    expect(quantAndRarity.clauses.some((c) => /Item Rarity >= 100%/.test(c.label))).toBe(true);
    expect(quantAndRarity.omitted_clauses.length).toBeGreaterThan(0);
    expect(quantAndRarity.warnings.some((w) => /Omitted/i.test(w))).toBe(true);
    expect(diagnosePoe2Regex(quantAndRarity.regex, [
      "Item Quantity: +85% (augmented)\nItem Rarity: +110% (augmented)",
    ]).matched).toBe(true);

    const threeJuice = compilePoe2Regex({
      domain: "waystone",
      min_item_rarity: 120,
      min_monster_rarity: 20,
      min_pack_size: 25,
      max_chars: 50,
    });
    expect(threeJuice.char_length).toBeLessThanOrEqual(50);
    expect(threeJuice.omitted_clauses).toContain("Pack Size >= 25%");
    expect(threeJuice.warnings.some((w) => w.includes("Pack Size >= 25%"))).toBe(true);
  });
});

describe("diagnosePoe2Regex", () => {
  it("strips Ctrl+Alt+C brace headers and roll ranges, and evaluates bare / inside_quotes / outside_quotes negation", () => {
    const ctrlAltCItem = [
      "Item Class: Helmets",
      "Rarity: Rare",
      "Doom Crown",
      "Twilight Tiara",
      "--------",
      '{ Prefix Modifier "Seething" (Tier: 1) — Life }',
      "+42(35-48) to maximum Life",
      "Monsters deal 20% of Damage as Extra Fire",
    ].join("\n");

    const res = diagnosePoe2Regex('42 "to maximum Life" !chaos "!temporal" !"Seething"', [ctrlAltCItem]);
    expect(res.syntax_errors).toEqual([]);
    expect(res.warnings.some((w) => w.includes("outside-quotes") || w.includes("Outside-quotes"))).toBe(true);
    expect(res.matched).toBe(true);
    expect(res.clauses).toHaveLength(5);

    expect(res.clauses[0]).toMatchObject({
      raw: "42",
      negated: false,
      negation_style: "none",
      passed: true,
      matched_lines: ["+42 to maximum Life"],
    });
    expect(res.clauses[2]).toMatchObject({ raw: "!chaos", negated: true, negation_style: "bare", passed: true });
    expect(res.clauses[3]).toMatchObject({ raw: '"!temporal"', negated: true, negation_style: "inside_quotes", passed: true });
    expect(res.clauses[4]).toMatchObject({
      raw: '!"Seething"',
      negated: true,
      negation_style: "outside_quotes",
      passed: true, // stripped brace header so "Seething" never matched
    });
  });

  it("reports unbalanced quotes, dangling !, lookarounds, >50 warn, and >250 error", () => {
    const unbalanced = diagnosePoe2Regex('"unclosed', ["foo"]);
    expect(unbalanced.matched).toBe(false);
    expect(unbalanced.syntax_errors.some((e) => /unbalanced/i.test(e))).toBe(true);

    const dangling = diagnosePoe2Regex("!", ["foo"]);
    expect(dangling.matched).toBe(false);
    expect(dangling.syntax_errors.some((e) => /dangling/i.test(e))).toBe(true);
    expect(dangling.clauses[0]?.error).toBeDefined();

    const lookaround = diagnosePoe2Regex('"(?=foo)bar"', ["foobar"]);
    expect(lookaround.matched).toBe(false);
    expect(lookaround.syntax_errors.some((e) => /lookaround/i.test(e))).toBe(true);

    const warn51 = diagnosePoe2Regex("a".repeat(60), ["a".repeat(60)]);
    expect(warn51.syntax_errors).toEqual([]);
    expect(warn51.warnings.some((w) => /50/.test(w))).toBe(true);
    expect(warn51.matched).toBe(true);

    const err251 = diagnosePoe2Regex("a".repeat(251), ["a".repeat(251)]);
    expect(err251.matched).toBe(false);
    expect(err251.syntax_errors.some((e) => /250/.test(e))).toBe(true);
  });

  it("evaluates adversarial ReDoS patterns in linear time without hanging", () => {
    const cases: Array<{ pattern: string; item: string }> = [
      { pattern: "(a+)+$", item: `${"a".repeat(40)}b` },
      { pattern: "([a-zA-Z]+)*X", item: `${"a".repeat(40)}!` },
      { pattern: "(.*a){20}", item: `${"a".repeat(19)}${"b".repeat(40)}` },
      { pattern: "(a|aa)+$", item: `${"a".repeat(40)}b` },
    ];

    for (const { pattern, item } of cases) {
      const start = performance.now();
      const res = diagnosePoe2Regex(`"${pattern}"`, [item]);
      const elapsedMs = performance.now() - start;

      expect(elapsedMs, `pattern=${pattern} took ${elapsedMs.toFixed(2)}ms`).toBeLessThan(50);
      expect(res.syntax_errors, `pattern=${pattern}`).toEqual([]);
      expect(res.matched, `pattern=${pattern}`).toBe(false);
    }

    // Also guard custom_pool token verification in compilePoe2Regex
    const start = performance.now();
    const compiled = compilePoe2Regex({
      domain: "waystone",
      exclude: ["custom_hazard"],
      custom_pool: [
        {
          id: "custom_hazard",
          text: "Monsters trigger catastrophic backtracking",
          token: "(a+)+$",
          archetypes: [],
        },
        {
          id: "benign_mod",
          text: `${"a".repeat(40)}b`,
          token: "benign",
          archetypes: [],
        },
      ],
    });
    expect(performance.now() - start).toBeLessThan(50);
    expect(compiled.false_positives).toBe(0);
  });

  it("matches case-insensitively and rejects invalid syntax, lookarounds, and backreferences", () => {
    const ci = diagnosePoe2Regex('"MAXIMUM life" "!CHAOS" !cold', [
      "+85 to maximum Life\n+30% to Fire Resistance",
    ]);
    expect(ci.syntax_errors).toEqual([]);
    expect(ci.matched).toBe(true);
    expect(ci.clauses[0]?.matched_lines).toEqual(["+85 to maximum Life"]);

    const ciMiss = diagnosePoe2Regex('"!MAXIMUM LIFE"', ["+85 to maximum Life"]);
    expect(ciMiss.syntax_errors).toEqual([]);
    expect(ciMiss.matched).toBe(false);

    for (const invalid of ["[unclosed", "(unclosed", "a{100}{100}"]) {
      const res = diagnosePoe2Regex(`"${invalid}"`, ["sample text"]);
      expect(res.matched, `invalid=${invalid}`).toBe(false);
      expect(res.syntax_errors.length, `invalid=${invalid}`).toBeGreaterThan(0);
      expect(res.clauses[0]?.error, `invalid=${invalid}`).toContain("Invalid regular expression");
    }

    for (const lookaround of ["(?=foo)bar", "(?!foo)bar", "(?<=foo)bar", "(?<!foo)bar"]) {
      const res = diagnosePoe2Regex(`"${lookaround}"`, ["foobar"]);
      expect(res.matched, `lookaround=${lookaround}`).toBe(false);
      expect(res.syntax_errors.some((e) => /lookaround/i.test(e)), `lookaround=${lookaround}`).toBe(true);
      expect(res.clauses[0]?.error, `lookaround=${lookaround}`).toBeDefined();
    }

    const backref = diagnosePoe2Regex('"(a)\\1"', ["aa"]);
    expect(backref.matched).toBe(false);
    expect(backref.syntax_errors.length).toBeGreaterThan(0);
    expect(backref.clauses[0]?.error).toMatch(/invalid regular expression/i);
  });
});

describe("compileIntegerRangeRegex and compileDecimalRangeRegex", () => {
  it("matches every integer in [lo, hi] and rejects out-of-range integers", () => {
    const ranges: Array<[number, number]> = [
      [0, 9],
      [7, 42],
      [35, 48],
      [10, 99],
      [85, 132],
      [100, 250],
      [-5, 3],
    ];
    for (const [lo, hi] of ranges) {
      const pat = compileIntegerRangeRegex(lo, hi);
      const re = new RegExp(`^(?:${pat})$`);
      for (let n = lo - 5; n <= hi + 5; n++) {
        const expected = n >= lo && n <= hi;
        expect(re.test(String(n)), `range [${lo},${hi}] pat=${pat} n=${n}`).toBe(expected);
      }
    }
  });

  it("matches decimals in [lo, hi] and rejects out-of-range decimals", () => {
    const pat1 = compileDecimalRangeRegex(1.2, 2.5);
    const re1 = new RegExp(`^(?:${pat1})$`);
    for (let t = 5; t <= 32; t++) {
      const val = t / 10;
      const expected = t >= 12 && t <= 25;
      expect(re1.test(val.toFixed(1)), `pat=${pat1} val=${val.toFixed(1)}`).toBe(expected);
    }
    expect(re1.test("2")).toBe(true);
    expect(re1.test("1")).toBe(false);

    const pat2 = compileDecimalRangeRegex(1.25, 1.75);
    const re2 = new RegExp(`^(?:${pat2})$`);
    expect(re2.test("1.24")).toBe(false);
    expect(re2.test("1.25")).toBe(true);
    expect(re2.test("1.50")).toBe(true);
    expect(re2.test("1.75")).toBe(true);
    expect(re2.test("1.76")).toBe(false);
  });
});

describe("gear / item domain backed by bundled mod pools", () => {
  it("compiles a compact 0-FP gear regex with min_value threshold from bundled mod pools", () => {
    const res = compilePoe2Regex({
      domain: "gear",
      base: "Amethyst Ring",
      wanted_mods: ["maximum Life"],
      min_value: 80,
      max_chars: 250,
    });
    expect(res.domain).toBe("gear");
    expect(res.regex.length).toBeGreaterThan(0);
    expect(res.char_length).toBeLessThanOrEqual(250);
    expect(res.within_client_limit).toBe(true);
    expect(res.false_positives).toBe(0);
    expect(res.clauses.length).toBe(1);
    expect(res.clauses[0]?.kind).toBe("numeric");
    expect(res.clauses[0]?.matched_mods.length).toBeGreaterThan(0);

    const inner = res.regex.startsWith('"') && res.regex.endsWith('"') ? res.regex.slice(1, -1) : res.regex;
    const re = new RegExp(inner, "i");
    expect(re.test("+95 to maximum Life")).toBe(true);
    expect(re.test("+45 to maximum Life")).toBe(false);
  });

  it("escapes unmatched literal exclude terms with regex metacharacters so every emitted clause compiles", () => {
    const terms = ["foo[bar", "a+b("];
    for (const domain of ["waystone", "stash", "vendor", "tablet", "relic", "item"] as const) {
      const res = compilePoe2Regex({
        domain,
        exclude: terms,
        max_chars: 250,
      });
      expect(res.clauses.length, `domain=${domain}`).toBeGreaterThan(0);
      for (const clause of res.clauses) {
        expect(() => new RegExp(clause.pattern, "i"), `domain=${domain} pattern=${clause.pattern}`).not.toThrow();
        const compiled = new RegExp(clause.pattern, "i");
        expect(compiled.test("foo[bar"), `domain=${domain} should match literal foo[bar`).toBe(true);
        expect(compiled.test("a+b("), `domain=${domain} should match literal a+b(`).toBe(true);
      }
      expect(res.false_positives, `domain=${domain}`).toBe(0);
    }
  });
});

describe("regression fixes (tiers, tablet uses, 1000%+ rolls, anchor-free tokens)", () => {
  it("formats single-digit and mixed waystone tier ranges without doubled 'er r ' prefix", () => {
    const low = compilePoe2Regex({ domain: "waystone", min_tier: 1, max_tier: 5 });
    expect(low.regex).toBe('"er [1-5]\\)"');
    expect(low.regex).not.toContain("er r ");
    const lowRe = new RegExp(low.regex.slice(1, -1), "i");
    expect(lowRe.test("Waystone (Tier 1)")).toBe(true);
    expect(lowRe.test("Waystone (Tier 5)")).toBe(true);
    expect(lowRe.test("Waystone (Tier 6)")).toBe(false);
    expect(lowRe.test("Waystone (Tier 15)")).toBe(false);

    const mixed = compilePoe2Regex({ domain: "waystone", min_tier: 8, max_tier: 12 });
    expect(mixed.regex).toBe('"er ([89]|1[0-2])\\)"');
    const mixedRe = new RegExp(mixed.regex.slice(1, -1), "i");
    expect(mixedRe.test("Waystone (Tier 8)")).toBe(true);
    expect(mixedRe.test("Waystone (Tier 9)")).toBe(true);
    expect(mixedRe.test("Waystone (Tier 10)")).toBe(true);
    expect(mixedRe.test("Waystone (Tier 12)")).toBe(true);
    expect(mixedRe.test("Waystone (Tier 7)")).toBe(false);
    expect(mixedRe.test("Waystone (Tier 13)")).toBe(false);
    // Must not falsely match non-tier parenthesized numbers because `er ` wraps both branches
    expect(mixedRe.test("Item (12)")).toBe(false);
  });

  it("supports tablet min_uses up to 20 (Ancient Infuser corrupted tablets)", () => {
    const u6 = compilePoe2Regex({ domain: "tablet", min_uses: 6 });
    expect(u6.regex).toBe('"([6-9]|1\\d|20) us"');
    const u6Re = new RegExp(u6.regex.slice(1, -1), "i");
    expect(u6Re.test("6 uses remaining")).toBe(true);
    expect(u6Re.test("10 uses remaining")).toBe(true);
    expect(u6Re.test("19 uses remaining")).toBe(true);
    expect(u6Re.test("20 uses remaining")).toBe(true);
    expect(u6Re.test("5 uses remaining")).toBe(false);

    const u19 = compilePoe2Regex({ domain: "tablet", min_uses: 19 });
    const u19Re = new RegExp(u19.regex.slice(1, -1), "i");
    expect(u19Re.test("19 uses remaining")).toBe(true);
    expect(u19Re.test("20 uses remaining")).toBe(true);
    expect(u19Re.test("18 uses remaining")).toBe(false);

    const u20 = compilePoe2Regex({ domain: "tablet", min_uses: 20 });
    expect(u20.regex).toBe('"20 us"');
    const u20Re = new RegExp(u20.regex.slice(1, -1), "i");
    expect(u20Re.test("20 uses remaining")).toBe(true);
    expect(u20Re.test("19 uses remaining")).toBe(false);
  });

  it("matches +150%, +250%, and +1000% for min_waystone_drop: 150", () => {
    const res = compilePoe2Regex({ domain: "waystone", min_waystone_drop: 150 });
    expect(res.char_length).toBeLessThanOrEqual(50);
    expect(res.warnings).toEqual([]);
    const re = new RegExp(res.regex.slice(1, -1), "i");
    expect(re.test("Waystone Drop Chance: +150% (augmented)")).toBe(true);
    expect(re.test("Waystone Drop Chance: +250% (augmented)")).toBe(true);
    expect(re.test("Waystone Drop Chance: +1000% (augmented)")).toBe(true);
    expect(re.test("Waystone Drop Chance: +149% (augmented)")).toBe(false);
  });

  it("has zero ^ or $ anchors in POE2_TABLET_MODS, POE2_RELIC_MODS, and WAYSTONE_MODS", () => {
    const pools: Array<[string, readonly { text: string; token?: string }[]]> = [
      ["POE2_TABLET_MODS", POE2_TABLET_MODS],
      ["POE2_RELIC_MODS", POE2_RELIC_MODS],
      ["WAYSTONE_MODS", WAYSTONE_MODS],
    ];
    for (const [name, pool] of pools) {
      for (const mod of pool) {
        const tok = mod.token ?? "";
        expect(tok, `${name}: "${mod.text}" token="${tok}"`).not.toMatch(/[\^$]/);
        const re = new RegExp(tok, "i");
        const sample = mod.text
          .replace(/\((\d+)-(\d+)\)/g, "$1")
          .replace(/#/g, "10");
        expect(re.test(sample), `${name}: token="${tok}" failed to match "${sample}"`).toBe(true);
      }
    }
  });

  it("compiles every WAYSTONE_OPTIMIZATION_TABLE pattern cleanly with RE2JS", () => {
    expect(WAYSTONE_OPTIMIZATION_TABLE.length).toBeGreaterThan(0);
    for (const entry of WAYSTONE_OPTIMIZATION_TABLE) {
      expect(() => RE2JS.compile(entry.regex, RE2JS.CASE_INSENSITIVE), `regex=${entry.regex}`).not.toThrow();
    }
  });
});

describe("avoid/want aliases, min_rarity, fail-loud guarantees, and tablet mod matching", () => {
  it("never silently drops avoid or min_rarity at default 50-char limit", () => {
    const res = compilePoe2Regex({
      corrupted: true,
      min_monster_effectiveness: 40,
      min_rarity: 30,
      avoid: ["Monsters have #% increased Stun Threshold"],
    });

    expect(res.char_length).toBeLessThanOrEqual(50);
    expect(res.clauses.some((c) => /Item Rarity >= 30%/.test(c.label))).toBe(true);
    expect(res.clauses.some((c) => /Monster Effectiveness >= 40%/.test(c.label))).toBe(true);
    // At 50 chars, Corrupted and the avoid mod cannot fit and MUST be reported explicitly
    expect(res.omitted_clauses.some((c) => /Corrupted/i.test(c))).toBe(true);
    expect(res.omitted_clauses.some((c) => /ailment_threshold|stun/i.test(c))).toBe(true);
    expect(res.warnings.length).toBeGreaterThan(0);
    expect(res.warnings.some((w) => /Omitted/i.test(w))).toBe(true);
  });

  it("supports avoid/avoid_mods, want/want_mods, min_rarity, and min_waystone_drop_chance with 0 FP on Stun Threshold vs Stun Buildup", () => {
    const res = compilePoe2Regex({
      corrupted: true,
      min_monster_effectiveness: 40,
      min_rarity: 30,
      avoid: ["Monsters have #% increased Stun Threshold"],
      max_chars: 250,
    });

    expect(res.omitted_clauses).toEqual([]);
    expect(res.false_positives).toBe(0);
    expect(res.false_negatives).toBe(0);

    const goodWaystone = [
      "Item Class: Waystones",
      "Rarity: Rare",
      "Monster Effectiveness: +45% (augmented)",
      "Item Rarity: +35% (augmented)",
      "Monsters have 100% increased Stun Buildup",
      "Corrupted",
    ].join("\n");
    const stunThresholdWaystone = [
      "Item Class: Waystones",
      "Rarity: Rare",
      "Monster Effectiveness: +45% (augmented)",
      "Item Rarity: +35% (augmented)",
      "Monsters have 70% increased Stun Threshold",
      "Corrupted",
    ].join("\n");
    const lowRarityWaystone = [
      "Item Class: Waystones",
      "Rarity: Rare",
      "Monster Effectiveness: +45% (augmented)",
      "Item Rarity: +29% (augmented)",
      "Corrupted",
    ].join("\n");

    expect(diagnosePoe2Regex(res.regex, [goodWaystone]).matched).toBe(true);
    expect(diagnosePoe2Regex(res.regex, [stunThresholdWaystone]).matched).toBe(false);
    expect(diagnosePoe2Regex(res.regex, [lowRarityWaystone]).matched).toBe(false);

    // Short substring via avoid and avoid_mods produces identical 0-FP exclusion
    for (const key of ["avoid", "avoid_mods"] as const) {
      const shortRes = compilePoe2Regex({
        [key]: ["Stun Threshold"],
        max_chars: 250,
      });
      expect(shortRes.omitted_clauses).toEqual([]);
      expect(shortRes.false_positives).toBe(0);
      expect(shortRes.false_negatives).toBe(0);
      expect(diagnosePoe2Regex(shortRes.regex, ["Monsters have 70% increased Stun Threshold"]).matched).toBe(false);
      expect(diagnosePoe2Regex(shortRes.regex, ["Monsters have 100% increased Stun Buildup"]).matched).toBe(true);
    }

    // All 4 waystone numeric headers including aliases min_rarity and min_waystone_drop_chance
    const allHeaders = compilePoe2Regex({
      domain: "waystone",
      min_rarity: 30,
      min_monster_rarity: 20,
      min_monster_effectiveness: 40,
      min_waystone_drop_chance: 150,
      max_chars: 250,
    });
    expect(allHeaders.omitted_clauses).toEqual([]);
    expect(
      diagnosePoe2Regex(allHeaders.regex, [
        [
          "Item Rarity: +30% (augmented)",
          "Monster Rarity: +20% (augmented)",
          "Monster Effectiveness: +40% (augmented)",
          "Waystone Drop Chance: +150% (augmented)",
        ].join("\n"),
      ]).matched,
    ).toBe(true);
    expect(
      diagnosePoe2Regex(allHeaders.regex, [
        [
          "Item Rarity: +29% (augmented)",
          "Monster Rarity: +20% (augmented)",
          "Monster Effectiveness: +40% (augmented)",
          "Waystone Drop Chance: +150% (augmented)",
        ].join("\n"),
      ]).matched,
    ).toBe(false);

    // want and want_mods aliases work and respect safe overrides (no "hr" -> "shrines" collision)
    for (const key of ["want", "want_mods"] as const) {
      const wantRes = compilePoe2Regex({
        domain: "waystone",
        [key]: ["Monsters have #% increased Stun Threshold"],
        max_chars: 250,
      });
      expect(wantRes.regex.length).toBeGreaterThan(0);
      expect(diagnosePoe2Regex(wantRes.regex, ["Monsters have 70% increased Stun Threshold"]).matched).toBe(true);
      expect(diagnosePoe2Regex(wantRes.regex, ["Area contains additional Shrines"]).matched).toBe(false);
    }
  });

  it("matches multiline and templated waystone mods including #% and punctuation variations", () => {
    const speed = compilePoe2Regex({
      domain: "waystone",
      avoid: ["Monsters have #% increased Attack, Cast and Movement Speed"],
      max_chars: 250,
    });
    expect(speed.omitted_clauses).toEqual([]);
    expect(speed.warnings).toEqual([]);
    expect(speed.false_positives).toBe(0);
    expect(
      diagnosePoe2Regex(speed.regex, ["Monsters have 15% increased Attack, Cast and Movement Speed"]).matched,
    ).toBe(false);

    const ailment = compilePoe2Regex({
      domain: "waystone",
      avoid: ["Monsters have #% increased Ailment Threshold"],
      max_chars: 250,
    });
    expect(ailment.warnings).toEqual([]);
    expect(ailment.false_positives).toBe(0);
    expect(
      diagnosePoe2Regex(ailment.regex, ["Monsters have 70% increased Ailment Threshold"]).matched,
    ).toBe(false);
    expect(
      diagnosePoe2Regex(ailment.regex, ["Monsters have 100% increased Stun Buildup"]).matched,
    ).toBe(true);
  });

  it("fails loud on unrecognized mod text and empty-after-sanitize terms", () => {
    const unknownAvoid = compilePoe2Regex({
      domain: "waystone",
      avoid: ["Monsters have #% increased Completely Fake Stat"],
      max_chars: 250,
    });
    expect(unknownAvoid.warnings.some((w) => /unrecognized/i.test(w) && /Completely Fake Stat/i.test(w))).toBe(true);

    const unknownWant = compilePoe2Regex({
      domain: "waystone",
      want: ["Completely Fake Wanted Stat"],
      max_chars: 250,
    });
    expect(unknownWant.warnings.some((w) => /unrecognized/i.test(w) && /Completely Fake Wanted Stat/i.test(w))).toBe(true);

    const emptySanitized = compilePoe2Regex({
      domain: "waystone",
      avoid: ["!!!"],
      max_chars: 250,
    });
    expect(emptySanitized.omitted_clauses.length).toBeGreaterThan(0);
    expect(emptySanitized.warnings.length).toBeGreaterThan(0);

    const unknownTablet = compilePoe2Regex({
      domain: "tablet",
      want: ["Completely Fake Tablet Mod"],
      max_chars: 250,
    });
    expect(unknownTablet.warnings.some((w) => /unrecognized/i.test(w) && /Completely Fake Tablet Mod/i.test(w))).toBe(true);
  });

  it("matches Expedition and Irradiated tablet mods accurately with 0 FP", () => {
    const sample = (text: string) => text.replace(/\((\d+)-(\d+)\)/g, "$1").replace(/#/g, "15");

    const verisium = compilePoe2Regex({
      domain: "tablet",
      want: ["Verisium Remnant"],
      max_chars: 250,
    });
    expect(verisium.warnings.some((w) => /unrecognized/i.test(w))).toBe(false);
    expect(verisium.false_positives).toBe(0);
    const vPattern = verisium.regex.replace(/^"|"$/g, "");
    const vRe = RE2JS.compile(vPattern, RE2JS.CASE_INSENSITIVE);
    for (const mod of POE2_TABLET_MODS) {
      const text = sample(mod.text);
      const isMatch = mod.text.toLowerCase().includes("verisium remnant");
      expect(vRe.matcher(text).find(), `Verisium Remnant vs "${text}"`).toBe(isMatch);
    }

    const qtyWaystones = compilePoe2Regex({
      domain: "tablet",
      want: ["Quantity of Waystones"],
      max_chars: 250,
    });
    expect(qtyWaystones.warnings.some((w) => /unrecognized/i.test(w))).toBe(false);
    expect(qtyWaystones.false_positives).toBe(0);
    const qPattern = qtyWaystones.regex.replace(/^"|"$/g, "");
    const qRe = RE2JS.compile(qPattern, RE2JS.CASE_INSENSITIVE);
    for (const mod of POE2_TABLET_MODS) {
      const text = sample(mod.text);
      const isMatch = mod.text.toLowerCase().includes("quantity of waystones");
      expect(qRe.matcher(text).find(), `Quantity of Waystones vs "${text}"`).toBe(isMatch);
    }

    const runic = compilePoe2Regex({
      domain: "tablet",
      must_match: ["Runic Modifier"],
      max_chars: 250,
    });
    expect(runic.warnings).toEqual([]);
    expect(
      diagnosePoe2Regex(runic.regex, [
        "Verisium Remnants have +30% chance to add an additional Runic Modifier in Map",
      ]).matched,
    ).toBe(true);

    const effectiveness = compilePoe2Regex({
      domain: "tablet",
      want: ["Monster Effectiveness"],
      max_chars: 250,
    });
    expect(effectiveness.warnings).toEqual([]);
    expect(
      diagnosePoe2Regex(effectiveness.regex, ["Monsters have 12% increased Effectiveness"]).matched,
    ).toBe(true);

    const iceBoss = compilePoe2Regex({
      domain: "tablet",
      avoid: ["Boss encased in ice"],
      max_chars: 250,
    });
    expect(iceBoss.warnings).toEqual([]);
    expect(iceBoss.false_positives).toBe(0);
    expect(
      diagnosePoe2Regex(iceBoss.regex, [
        "Expeditions contain 1 Additional Boss encased in ice in Map",
      ]).matched,
    ).toBe(false);
    expect(
      diagnosePoe2Regex(iceBoss.regex, [
        "Verisium Remnants have +30% chance to add an additional Runic Modifier in Map",
      ]).matched,
    ).toBe(true);
  });
});
