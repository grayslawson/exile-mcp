import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { parsePobBuild } from "../pob/parser.js";
import {
  auditLootFilter,
  evaluateItemAgainstFilter,
  parseLootFilter,
  REMOVED_BASETYPES_1_0,
  RENAMED_BASETYPES_1_0,
} from "./audit.js";
import {
  generateLootFilter,
  inferGearItemClass,
  type FilterStrictness,
  type FilterTheme,
} from "./generator.js";
import { healAndRestyleFilter } from "./restyler.js";

const ALL_STRICTNESSES: FilterStrictness[] = [
  "regular",
  "semi_strict",
  "strict",
  "very_strict",
  "uber_strict",
];

const ALL_THEMES: FilterTheme[] = [
  "obsidian_gold",
  "arcane_violet",
  "crimson_iron",
  "clean_minimal",
  "colorblind_safe",
];

const DEADEYE_XML = readFileSync(
  resolve(process.cwd(), "src/eval/fixtures/pobs/deadeye-ice-shot-lvl92.xml"),
  "utf8",
);

describe("generateLootFilter", () => {
  it("generates valid PoE 2 1.0.0c filters across every strictness and theme with zero audit errors", () => {
    for (const strictness of ALL_STRICTNESSES) {
      for (const theme of ALL_THEMES) {
        const res = generateLootFilter({ strictness, theme });

        expect(res.stats.strictness).toBe(strictness);
        expect(res.stats.theme).toBe(theme);
        expect(res.stats.blocks).toBeGreaterThan(10);
        expect(res.stats.lines).toBeGreaterThan(40);

        expect(res.auditResult.deprecated_basetypes).toHaveLength(0);
        expect(res.auditResult.hidden_valuables).toHaveLength(0);
        expect(res.auditResult.clutter_warnings).toHaveLength(0);
        expect(res.auditResult.verdict).toBe("safe");
        expect(res.filterText).not.toMatch(/^Minimal\b/m);
        expect(
          res.auditResult.grammar_diagnostics.some((d) => d.code === "ruthless_minimal_action"),
        ).toBe(false);

        // PoE 2 safety traps: never emit PoE1 directives, removed omens, or renamed 1.0.0c names
        expect(res.filterText).not.toContain("LinkedSockets");
        expect(res.filterText).not.toContain("SocketGroup");
        expect(res.filterText).not.toMatch(/\bRGB\b/);
        expect(res.filterText).not.toContain("Crimson Copper");
        expect(res.filterText).not.toContain("Crimson Leather");
        expect(res.filterText).not.toContain("Crimson Silver");
        for (const removed of REMOVED_BASETYPES_1_0) {
          expect(res.filterText).not.toContain(removed);
        }

        // Highlights chase currency, 1.0.0c Sanguar forgemarks, live Ritual omens, and Exceptional gear
        expect(res.filterText).toContain("Mirror of Kalandra");
        expect(res.filterText).toContain("Hinekora's Lock");
        expect(res.filterText).toContain("Divine Orb");
        expect(res.filterText).toContain("Fracturing Orb");
        expect(res.filterText).toContain("Sanguar Resin");
        expect(res.filterText).toContain("Sanguar Thread");
        expect(res.filterText).toContain("Sanguar Oil");
        expect(res.filterText).toContain("Omen of Light");
        expect(res.filterText).toContain("Omen of Whittling");
        expect(res.filterText).toContain("Omen of Sinistral Annulment");
        expect(res.filterText).toContain("Omen of Abyssal Echoes");
    // In-game filter parser requires the real item class "Augment" for runes/soul cores,
    // and the live 1.0 omen is "Omen of the Sovereign" (not "Omen of Sovereignty").
    expect(res.filterText).not.toContain('Class == "Socketable"');
    expect(res.filterText).toContain('Class == "Augment"');
    expect(res.filterText).not.toContain("Omen of Sovereignty");
    expect(res.filterText).toContain("Omen of the Sovereign");
        expect(res.filterText).toContain("Quality >= 21");
        expect(res.filterText).toContain("Sockets >= 3");
        expect(res.filterText).toContain("GemLevel >= 20");
      }
    }
  });

  it("injects equipped base types from deadeye-ice-shot-lvl92.xml into priority block and passes build-aware audit", () => {
    const build = parsePobBuild(DEADEYE_XML);
    const res = generateLootFilter({
      strictness: "uber_strict",
      theme: "arcane_violet",
      build,
      extraPriorityBases: ["Gemini Bow"],
    });

    const expectedBases = [
      "Warmonger Bow",
      "Twilight Tiara",
      "Slipstrike Vest",
      "Polished Bracers",
      "Cavalry Boots",
      "Stellar Amulet",
      "Amethyst Ring",
      "Prismatic Ring",
      "Utility Belt",
      "Gemini Bow",
    ];
    for (const base of expectedBases) {
      expect(res.stats.priorityBases).toContain(base);
      expect(res.filterText).toContain(`"${base}"`);
    }
    expect(res.filterText).toContain("[exile-mcp build-priority bases]");

    // Build-aware audit with the raw XML confirms zero hidden build or valuable bases
    const buildAudit = auditLootFilter({
      filter_text: res.filterText,
      strictness: "uber_juiced",
      code_or_xml: DEADEYE_XML,
    });
    expect(buildAudit.verdict).toBe("safe");
    expect(buildAudit.hidden_valuables).toHaveLength(0);
    expect(buildAudit.deprecated_basetypes).toHaveLength(0);
  });

  it("highlights Exceptional gear (Quality >= 21 or Sockets >= 3) even in uber_strict", () => {
    const res = generateLootFilter({ strictness: "uber_strict", showExceptional: true });
    const parsed = parseLootFilter(res.filterText);

    const overQuality = evaluateItemAgainstFilter(parsed, {
      name: "Exceptional Coat",
      itemClass: "Body Armours",
      baseType: "Adorned Coat",
      rarity: "Normal",
      itemLevel: 79,
      areaLevel: 82,
      quality: 24,
    });
    expect(overQuality.action).toBe("Show");

    const threeSocket = evaluateItemAgainstFilter(parsed, {
      name: "Exceptional Bow",
      itemClass: "Bows",
      baseType: "Shortbow",
      rarity: "Magic",
      itemLevel: 78,
      areaLevel: 82,
      sockets: 3,
    });
    expect(threeSocket.action).toBe("Show");
  });

  it("sanitizes deprecated BaseTypes passed via extraPriorityBases or livePricesEx with warnings", () => {
    const res = generateLootFilter({
      extraPriorityBases: ["Crimson Copper", "Omen of Sinistral Coronation"],
      livePricesEx: {
        "Rakiata's Flow": 120,
        "Omen of Homogenising Exaltation": 999,
      },
    });

    expect(res.filterText).toContain('"Sanguar Resin"');
    expect(res.filterText).toContain('"Rakiata\'s Flow"');
    expect(res.filterText).not.toContain("Crimson Copper");
    expect(res.filterText).not.toContain("Omen of Sinistral Coronation");
    expect(res.filterText).not.toContain("Omen of Homogenising Exaltation");
    expect(res.warnings.length).toBeGreaterThanOrEqual(3);
    expect(res.auditResult.deprecated_basetypes).toHaveLength(0);
  });

  it("never hides core PoE 2 1.0 crafting & endgame drops on strict, very_strict, or uber_strict", () => {
    const mustShowItems = [
      { name: "Greater Essence of Haste", itemClass: "Stackable Currency", baseType: "Greater Essence of Haste" },
      { name: "Sibilant Catalyst", itemClass: "Stackable Currency", baseType: "Sibilant Catalyst" },
      { name: "Concentrated Liquid Isolation", itemClass: "Stackable Currency", baseType: "Concentrated Liquid Isolation" },
      { name: "Ancient Jawbone", itemClass: "Stackable Currency", baseType: "Ancient Jawbone" },
      { name: "Serle's Triumph", itemClass: "Augment", baseType: "Serle's Triumph" },
      { name: "Soul Core of Azcapa", itemClass: "Augment", baseType: "Soul Core of Azcapa" },
      { name: "Ritual Tablet", itemClass: "Tablets", baseType: "Ritual Tablet" },
      { name: "Expedition Logbook", itemClass: "Expedition Logbook", baseType: "Expedition Logbook" },
      { name: "Djinn Barya", itemClass: "Trial Coins", baseType: "Djinn Barya" },
      { name: "Inscribed Ultimatum", itemClass: "Inscribed Ultimatum", baseType: "Inscribed Ultimatum" },
    ];

    for (const strictness of ["strict", "very_strict", "uber_strict"] as const) {
      const res = generateLootFilter({ strictness });
      const parsed = parseLootFilter(res.filterText);
      for (const item of mustShowItems) {
        const evaluated = evaluateItemAgainstFilter(parsed, {
          ...item,
          rarity: "Normal",
          itemLevel: 82,
          areaLevel: 82,
          stackSize: 1,
          corrupted: false,
          mirrored: false,
        });
        expect(evaluated.action, `${item.name} on ${strictness}`).not.toBe("Hide");
      }
    }
  });

  it("emits Ruthless-only Minimal blocks only when ruthless: true is explicitly passed", () => {
    const standard = generateLootFilter({ strictness: "strict" });
    expect(standard.filterText).not.toMatch(/^Minimal\b/m);
    expect(standard.auditResult.grammar_diagnostics.some((d) => d.code === "ruthless_minimal_action")).toBe(false);

    const ruthless = generateLootFilter({ strictness: "strict", ruthless: true });
    expect(ruthless.filterText).toMatch(/^Minimal\b/m);
    expect(ruthless.auditResult.grammar_diagnostics.some((d) => d.code === "ruthless_minimal_action")).toBe(false);
  });

  it("maps PoE 2 1.0 shield split and melee weapon classes accurately in inferGearItemClass", () => {
    expect(inferGearItemClass("Weapon 2", "Painted Tower Shield")).toBe("Tower Shields");
    expect(inferGearItemClass("Weapon 2", "Blazon Crest Shield")).toBe("Crest Shields");
    expect(inferGearItemClass("Weapon 2", "Hardwood Targe")).toBe("Targes");
    expect(inferGearItemClass("Weapon 2", "Leather Buckler")).toBe("Bucklers");
    expect(inferGearItemClass("Weapon 1", "Shortsword")).toBe("One Hand Swords");
    expect(inferGearItemClass("Weapon 1", "Vampiric Longsword")).toBe("Two Hand Swords");
    expect(inferGearItemClass("Weapon 1", "Hook Axe")).toBe("One Hand Axes");
    expect(inferGearItemClass("Weapon 1", "Executioner Greataxe")).toBe("Two Hand Axes");
    expect(inferGearItemClass("Weapon 1", "Spiked Club")).toBe("One Hand Maces");
    expect(inferGearItemClass("Weapon 1", "Forge Maul")).toBe("Two Hand Maces");
    expect(inferGearItemClass("Weapon 1", "Skinning Knife")).toBe("Daggers");
    expect(inferGearItemClass("Weapon 1", "Wolfbone Claw")).toBe("Claws");
    expect(inferGearItemClass("Weapon 1", "Hardwood Spear")).toBe("Spears");
    expect(inferGearItemClass("Weapon 1", "Twin Flail")).toBe("Flails");
    // Fallback regexes for unknown base names
    expect(inferGearItemClass("Weapon 2", "Unknown Obsidian Tower Shield")).toBe("Tower Shields");
    expect(inferGearItemClass("Weapon 2", "Unknown Runic Crest Shield")).toBe("Crest Shields");
    expect(inferGearItemClass("Weapon 2", "Unknown Iron Targe")).toBe("Targes");
    expect(inferGearItemClass("Weapon 1", "Unknown Greatsword")).toBe("Two Hand Swords");
    expect(inferGearItemClass("Weapon 1", "Unknown Greataxe")).toBe("Two Hand Axes");
    expect(inferGearItemClass("Weapon 1", "Unknown Maul")).toBe("Two Hand Maces");
    expect(inferGearItemClass("Weapon 1", "Unknown Dagger")).toBe("Daggers");
    expect(inferGearItemClass("Weapon 1", "Unknown Claw")).toBe("Claws");
  });
});

describe("healAndRestyleFilter", () => {
  it("heals Crimson Copper, removed Homogenising/Coronation omens, and LinkedSockets >= 5 from parse_error to clean", () => {
    const brokenFilter = `
# Legacy Broken Filter
Show # Legacy Forgemark
    BaseType == "Crimson Copper" "Crimson Leather" "Crimson Silver"
    SetFontSize 44
    SetTextColor 255 0 0 255

Show # Removed 1.0.0 Omens
    Class == "Omen"
    BaseType == "Omen of Homogenising Exaltation" "Omen of Sinistral Coronation"
    SetFontSize 45
    SetBorderColor 255 0 0 255

Show # Mixed Omens (partial removal)
    Class == "Omen"
    BaseType == "Omen of Sinistral Coronation" "Omen of Light"
    SetFontSize 42

Show # PoE1 5-link trap
    LinkedSockets >= 5
    SetFontSize 45
    SetTextColor 0 255 0 255

Show # Chase Currency
    Class == "Stackable Currency"
    BaseType == "Divine Orb" "Mirror of Kalandra" "Perfect Jeweller's Orb" "Greater Jeweller's Orb" "Fracturing Orb"
    SetFontSize 45
    SetTextColor 255 0 0 255
    SetBorderColor 255 0 0 255
    SetBackgroundColor 255 255 255 255
`;

    const healed = healAndRestyleFilter(brokenFilter, {
      theme: "colorblind_safe",
      healDeprecated: true,
    });

    expect(healed.auditBefore.verdict).toBe("parse_error");
    expect(healed.auditBefore.deprecated_basetypes.length).toBeGreaterThan(0);

    expect(healed.auditAfter.deprecated_basetypes).toHaveLength(0);
    expect(healed.auditAfter.verdict).not.toBe("parse_error");

    // Renamed BaseTypes healed to 1.0.0c Sanguar names
    expect(healed.filterText).toContain(RENAMED_BASETYPES_1_0["Crimson Copper"]);
    expect(healed.filterText).toContain(RENAMED_BASETYPES_1_0["Crimson Leather"]);
    expect(healed.filterText).toContain(RENAMED_BASETYPES_1_0["Crimson Silver"]);

    // Removed BaseTypes stripped & all-removed block commented out
    const parsedAfter = parseLootFilter(healed.filterText);
    const allConditionTokens = parsedAfter.blocks.flatMap((b) =>
      b.conditions.flatMap((c) => [c.keyword, ...c.values]),
    );
    expect(allConditionTokens).not.toContain("Omen of Homogenising Exaltation");
    expect(allConditionTokens).not.toContain("Omen of Sinistral Coronation");
    expect(allConditionTokens).not.toContain("LinkedSockets");
    expect(allConditionTokens).toContain("Omen of Light");

    // PoE1 LinkedSockets line commented out with [exile-mcp healed]
    expect(healed.filterText).toMatch(/# \[exile-mcp healed\].*LinkedSockets >= 5/);

    // Recorded changes across categories
    expect(healed.changes.some((c) => c.type === "renamed")).toBe(true);
    expect(healed.changes.some((c) => c.type === "removed")).toBe(true);
    expect(healed.changes.some((c) => c.type === "poe1_trap")).toBe(true);
    expect(healed.changes.some((c) => c.type === "restyle")).toBe(true);
  });

  it("restyles Show block colors without altering matching conditions and injects build-priority bases", () => {
    const build = parsePobBuild(DEADEYE_XML);
    const strictFilter = `
Show # Currency
    Class == "Stackable Currency"
    BaseType == "Divine Orb" "Mirror of Kalandra"
    SetFontSize 45
    SetTextColor 255 0 0 255
    SetBorderColor 255 0 0 255
    SetBackgroundColor 255 255 255 255

Hide # Strict Hide All Gear
    ItemLevel < 85
`;

    const res = healAndRestyleFilter(strictFilter, {
      theme: "crimson_iron",
      build,
      injectBuildBases: true,
    });

    expect(res.filterText).toContain("# [exile-mcp build-priority bases]");
    expect(res.filterText).toContain('"Warmonger Bow"');
    expect(res.filterText).toContain('"Slipstrike Vest"');
    expect(res.filterText).toContain('"Twilight Tiara"');

    // Matching conditions on original Currency Show block preserved intact
    expect(res.filterText).toContain('Class == "Stackable Currency"');
    expect(res.filterText).toContain('BaseType == "Divine Orb" "Mirror of Kalandra"');

    // Restyled colors applied for crimson_iron chase tier
    expect(res.filterText).toContain("SetTextColor 200 18 24 255");
    expect(res.filterText).toContain("SetBorderColor 240 45 55 255");

    // Equipped ilvl 82 Warmonger Bow is rescued from the Hide ItemLevel < 85 rule
    const parsed = parseLootFilter(res.filterText);
    const bowEval = evaluateItemAgainstFilter(parsed, {
      name: "Warmonger Bow",
      itemClass: "Bows",
      baseType: "Warmonger Bow",
      rarity: "Normal",
      itemLevel: 82,
      areaLevel: 82,
    });
    expect(bowEval.action).toBe("Show");
    expect(res.changes.some((c) => c.type === "injected")).toBe(true);
  });

  it("supports livePricesEx highlights and extraHideBelowEx without hiding checklist valuables", () => {
    const baseFilter = `
Show
    Class == "Stackable Currency"
    BaseType == "Divine Orb" "Mirror of Kalandra" "Orb of Transmutation" "Worthless Shard"
    SetFontSize 40
`;
    const res = healAndRestyleFilter(baseFilter, {
      livePricesEx: {
        "Divine Orb": 0.1, // Protected by VALUABLE_ITEMS_CHECKLIST even if bad price passed
        "Worthless Shard": 0.05,
        "Astramentis": 80,
      },
      extraHideBelowEx: 0.5,
    });

    const parsed = parseLootFilter(res.filterText);
    const divineEval = evaluateItemAgainstFilter(parsed, {
      name: "Divine Orb",
      itemClass: "Stackable Currency",
      baseType: "Divine Orb",
      rarity: "Normal",
      itemLevel: 82,
      areaLevel: 82,
    });
    expect(divineEval.action).toBe("Show");

    const shardEval = evaluateItemAgainstFilter(parsed, {
      name: "Worthless Shard",
      itemClass: "Stackable Currency",
      baseType: "Worthless Shard",
      rarity: "Normal",
      itemLevel: 82,
      areaLevel: 82,
    });
    expect(shardEval.action).toBe("Hide");
    expect(res.filterText).toContain('"Astramentis"');
  });
});

describe("GeForce NOW (gfnSafe)", () => {
  const SNIPPET = [
    "# NeverSink style",
    "",
    "",
    "Show",
    '    BaseType == "Crimson Copper"',
    '    CustomAlertSound "divine.mp3" 300',
    "",
    "Show",
    '    BaseType == "Omen of Sinistral Coronation"',
    '    CustomAlertSound Positional "mirror.wav"',
    "",
    "Show",
    '    BaseType == "Mirror of Kalandra"',
    '    CustomAlertSound Positional "mirror.wav"',
    "",
    "Hide",
    "",
  ].join("\n");

  it("rewrites to CustomAlertSoundOptional in optional mode", () => {
    const res = healAndRestyleFilter(SNIPPET, { gfnSafe: true });
    expect(res.gfn?.ready).toBe(true);
    expect(res.gfn?.soundRewrites).toBe(2);
    expect(res.gfn?.uploadUrl).toContain("pathofexile.com");
    expect(res.filterText).not.toMatch(/^\s*CustomAlertSound\s/m);
    expect(res.filterText).toContain('CustomAlertSoundOptional "divine.mp3" 300');
    expect(res.filterText).toContain('CustomAlertSoundOptional Positional "mirror.wav"');
    expect(res.filterText).not.toContain("Crimson Copper");
  });

  it("rewrites to PlayAlertSound in builtin mode", () => {
    const res = healAndRestyleFilter(SNIPPET, { gfnSafe: true, gfnSoundMode: "builtin" });
    expect(res.gfn?.ready).toBe(true);
    expect(res.filterText).not.toMatch(/^\s*CustomAlertSound/m);
    expect(res.filterText).toMatch(/PlayAlertSound 6 300/);
    expect(res.filterText).toMatch(/PlayAlertSoundPositional 6 200/);
  });

  it("compact strips comments and blank runs without breaking blocks", () => {
    const res = healAndRestyleFilter(SNIPPET, { gfnSafe: true, compact: true });
    const lines = res.filterText.split("\n");
    expect(lines.filter((l) => l.trim().startsWith("#")).length).toBeLessThanOrEqual(1);
    expect(res.filterText).not.toMatch(/\n\n\n/);
    expect(res.filterText).toMatch(/^Show$/m);
    expect(res.filterText).toMatch(/^Hide$/m);
    expect(res.gfn?.ready).toBe(true);
  });

  it("generateLootFilter gfnSafe + compact is ready", () => {
    const res = generateLootFilter({ gfnSafe: true, compact: true });
    expect(res.gfn?.ready).toBe(true);
    expect(res.filterText).not.toMatch(/^\s*CustomAlertSound\s/m);
    expect(res.filterText.split("\n").filter((l) => l.trim().startsWith("#")).length).toBeLessThanOrEqual(1);
  });
});
