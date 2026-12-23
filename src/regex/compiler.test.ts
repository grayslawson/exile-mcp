import { describe, expect, it } from "vitest";
import {
  WAYSTONE_HEADER_AND_PROPERTY_LINES,
  WAYSTONE_MODS,
} from "../data/waystone-mods.js";
import { compilePoe2Regex, findMinimalUniqueToken, generatePoe2NumberRegex } from "./compiler.js";

describe("poe2.re-compatible Waystone / Vendor / Tablet / Relic Regex Compiler", () => {
  it("uses valid poe2.re negation syntax (\"!term1|term2\" inside quotes, NEVER !\"...\")", () => {
    const res = compilePoe2Regex({
      domain: "waystone",
      build_preset: "cold_freeze",
      poe2_re_compatible: true,
    });
    expect(res.regex).toBe('"!hr|r el|f m|% ma|emp|a ch"');
    expect(res.regex.startsWith('"!')).toBe(true);
    expect(res.regex).not.toMatch(/!"/);
    expect(res.char_length).toBe(28);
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

  it("produces exact poe2.re-equivalent tokens for all 9 core hazard mods", () => {
    const cases: Array<[string, string]> = [
      ["Ailment Threshold", "hr"],
      ["Ele Res", "r el"],
      ["Extra ES", "f m"],
      ["Minus Max Res", "% ma"],
      ["Temporal Chains", "emp"],
      ["Extra Chaos", "a ch"],
      ["Less Recovery", "f l"],
      ["Burning Ground", "gn"],
      ["Cooldown Recovery", "wn"],
    ];

    for (const [term, expectedToken] of cases) {
      const res = compilePoe2Regex({
        domain: "waystone",
        exclude: [term],
        poe2_re_compatible: true,
      });
      expect(res.regex, `term="${term}"`).toBe(`"!${expectedToken}"`);
      expect(res.false_positives, `FP for "${term}"`).toBe(0);
      expect(res.false_negatives, `FN for "${term}"`).toBe(0);
      expect(res.char_length).toBeLessThanOrEqual(50);
    }

    // All 9 combined still fit well under 50 characters (38 chars!)
    const combined = compilePoe2Regex({
      domain: "waystone",
      exclude: cases.map(([term]) => term),
      poe2_re_compatible: true,
    });
    expect(combined.regex).toBe('"!hr|r el|f m|% ma|emp|a ch|f l|gn|wn"');
    expect(combined.char_length).toBe(38);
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
    expect(generatePoe2NumberRegex(25, false)).toBe("(2[5-9]|[3-9].|\\d..)");
    expect(generatePoe2NumberRegex(25, true)).toBe("([2-9].|\\d..)");
    expect(generatePoe2NumberRegex(150, false)).toBe("(1[5-9].|[2-9]..)");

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
    expect(juice.regex).toContain('"m rar.*([6-9].|\\d..)%"');
    expect(juice.regex).toContain('"k s.*([2-9].|\\d..)%"');
    expect(juice.within_client_limit).toBe(true);
  });

  it("compiles poe2.re-compatible Vendor, Tablet, and Relic regexes", () => {
    const vendor = compilePoe2Regex({
      domain: "vendor",
      must_match: ["physical damage", "movement speed"],
      any_match: ["+1 to Level", "Spirit"],
      min_ilvl: 82,
      max_chars: 250,
    });
    expect(vendor.regex).toContain('"m level: (8[2-9]|9[0-9])\\b"');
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
    expect(tablet.regex).toContain('"eac"');
    expect(tablet.regex).toContain('"([5-9]|1[0-8]) us"');

    const relic = compilePoe2Regex({
      domain: "relic",
      any_match: ["Honour Resistance", "increased Movement Speed"],
      max_chars: 50,
    });
    expect(relic.regex).toBe('"o ho|ed mo"');
    expect(relic.char_length).toBeLessThanOrEqual(50);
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
});
