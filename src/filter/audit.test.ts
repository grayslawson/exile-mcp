import { describe, expect, it } from "vitest";
import {
  auditLootFilter,
  evaluateItemAgainstFilter,
  parseLootFilter,
  RENAMED_BASETYPES_1_0,
  VALUABLE_ITEMS_CHECKLIST,
  type SimulatedItem,
} from "./audit.js";

const CLEAN_JUICED_FILTER = `
# Clean Endgame Juiced PoE 2 Filter
Show # High-value currency & splinters
    Class == "Stackable Currency"
    BaseType == "Divine Orb" "Mirror of Kalandra" "Perfect Jeweller's Orb" "Greater Jeweller's Orb" "Fracturing Orb" "Simulacrum Splinter" "Breach Splinter"
    SetFontSize 45
    PlayAlertSound 6 300
    MinimapIcon 0 Red Star
    PlayEffect Red

Show # All Omens
    Class == "Omen"
    SetFontSize 42
    PlayAlertSound 2 250
    MinimapIcon 0 Purple Star
    PlayEffect Purple

Show # Chase Socketables
    Class == "Socketable"
    BaseType == "Countess Seske's Rune of Archery" "Farrul's Rune of the Chase" "Idol of Sirrius"
    SetFontSize 45
    PlayAlertSound 6 300
    MinimapIcon 0 Orange Star
    PlayEffect Orange

Show # Unique Jewels
    Class == "Jewels"
    Rarity == Unique
    SetFontSize 42
    PlayAlertSound 3 250
    MinimapIcon 0 Brown Diamond
    PlayEffect Brown

Show # ilvl 82+ Top Crafting Bases
    ItemLevel >= 82
    BaseType == "Twilight Tiara" "Ancestral Tiara" "Warmonger Bow" "Slipstrike Vest" "Vile Robe" "Amethyst Ring" "Breach Ring" "Heavy Belt"
    SetFontSize 40
    MinimapIcon 1 Yellow Diamond
    PlayEffect Yellow

Show # High-level Uncut Gems (19-20)
    Class "Uncut"
    GemLevel >= 19
    SetFontSize 42
    PlayAlertSound 2 200
    MinimapIcon 0 Cyan Star

Show # High-tier Waystones (T14+)
    Class == "Waystones"
    WaystoneTier >= 14
    SetFontSize 40
    MinimapIcon 1 White Square

Show # Pinnacle Keys
    Class == "Pinnacle Keys"
    SetFontSize 45
    PlayAlertSound 6 300
    MinimapIcon 0 Red Hexagon
    PlayEffect Red

Minimal # Keep mid currency minimal
    Class == "Stackable Currency"
    BaseType == "Exalted Orb" "Chaos Orb" "Vaal Orb"
    SetFontSize 34

Hide # Catch-all hide for juiced mapping
    AreaLevel >= 65
`;

describe("parseLootFilter", () => {
  it("parses Show, Hide, and Minimal blocks with line numbers, conditions, and styles", () => {
    const parsed = parseLootFilter(CLEAN_JUICED_FILTER);
    expect(parsed.totalBlocks).toBe(10);
    expect(parsed.showBlocks).toBe(8);
    expect(parsed.minimalBlocks).toBe(1);
    expect(parsed.hideBlocks).toBe(1);

    const first = parsed.blocks[0]!;
    expect(first.action).toBe("Show");
    expect(first.line).toBe(3);
    expect(first.style.fontSize).toBe(45);
    expect(first.style.alertSound).toBe("PlayAlertSound 6 300");
    expect(first.style.minimapIcon).toBe("0 Red Star");
    expect(first.style.playEffect).toBe("Red");
    expect(first.conditions).toHaveLength(2);
    expect(first.conditions[0]).toMatchObject({
      keyword: "Class",
      operator: "==",
      values: ["Stackable Currency"],
    });
  });

  it("respects top-down first-match-wins and Continue semantics", () => {
    const filter = parseLootFilter(`
Show
    Class == "Helmets"
    ItemLevel >= 82
    SetFontSize 40
    Continue

Hide
    Class == "Helmets"
    Corrupted True

Show
    Class == "Helmets"
    BaseType == "Twilight Tiara"
    SetFontSize 45

Hide
    Class == "Helmets"
`);

    const cleanTiara: SimulatedItem = {
      name: "Twilight Tiara",
      itemClass: "Helmets",
      baseType: "Twilight Tiara",
      rarity: "Normal",
      itemLevel: 82,
      areaLevel: 82,
      corrupted: false,
    };
    const corruptedTiara: SimulatedItem = {
      ...cleanTiara,
      corrupted: true,
    };

    const resClean = evaluateItemAgainstFilter(filter, cleanTiara);
    expect(resClean.action).toBe("Show");
    expect(resClean.matchedRuleLine).toBe(12);
    expect(resClean.style.fontSize).toBe(45);

    const resCorrupted = evaluateItemAgainstFilter(filter, corruptedTiara);
    expect(resCorrupted.action).toBe("Hide");
    expect(resCorrupted.matchedRuleLine).toBe(8);
  });

  it("evaluates Quality, Sockets, Rarity comparisons, and partial BaseType matches", () => {
    const filter = parseLootFilter(`
Show
    Rarity >= Rare
    Quality >= 15
    Sockets >= 2
    BaseType "Tiara"

Hide
`);

    const matchingItem: SimulatedItem = {
      name: "Rare Twilight Tiara",
      itemClass: "Helmets",
      baseType: "Twilight Tiara",
      rarity: "Rare",
      itemLevel: 82,
      areaLevel: 82,
      quality: 20,
      sockets: 2,
    };
    const lowQualityItem: SimulatedItem = {
      ...matchingItem,
      quality: 10,
    };

    expect(evaluateItemAgainstFilter(filter, matchingItem).action).toBe("Show");
    expect(evaluateItemAgainstFilter(filter, lowQualityItem).action).toBe("Hide");
  });
});

describe("auditLootFilter", () => {
  it("returns safe verdict for a clean juiced filter", () => {
    const result = auditLootFilter({
      filter_text: CLEAN_JUICED_FILTER,
      strictness: "juiced",
      league: "Standard",
    });

    expect(result.verdict).toBe("safe");
    expect(result.hidden_valuables).toHaveLength(0);
    expect(result.clutter_warnings).toHaveLength(0);
    expect(result.deprecated_basetypes).toHaveLength(0);
    expect(result.suggested_patch).toBe("");
    expect(result.stats).toMatchObject({
      totalBlocks: 10,
      showBlocks: 8,
      hideBlocks: 1,
      minimalBlocks: 1,
    });
  });

  it("catches a filter that accidentally hides Omen of Light and generates a working rescue patch", () => {
    const filterHidingOmenOfLight = `
Hide # Oops: overly broad Omen hide before Show
    Class == "Omen"
    BaseType == "Omen of Light" "Omen of Refreshment"

${CLEAN_JUICED_FILTER}
`;

    const result = auditLootFilter({
      filter_text: filterHidingOmenOfLight,
      strictness: "mapping",
    });

    expect(result.verdict).toBe("hiding_valuables");
    const omenFinding = result.hidden_valuables.find((h) => h.item === "Omen of Light");
    expect(omenFinding).toBeDefined();
    expect(omenFinding?.category).toBe("omen");
    expect(omenFinding?.matchedRuleLine).toBe(2);
    expect(result.suggested_patch).toContain('"Omen of Light"');
    expect(result.suggested_patch).toContain("Show # Exile-MCP Rescue: Omen");

    // Prepending the suggested patch to the top of the filter rescues Omen of Light
    const patched = auditLootFilter({
      filter_text: `${result.suggested_patch}\n\n${filterHidingOmenOfLight}`,
      strictness: "mapping",
    });
    expect(patched.verdict).toBe("safe");
    expect(patched.hidden_valuables).toHaveLength(0);
  });

  it("catches a filter that accidentally hides ilvl 82 Twilight Tiara", () => {
    const filterHidingTiara = `
Hide # Hides all Normal helmets regardless of ilvl
    Class == "Helmets"
    Rarity == Normal

${CLEAN_JUICED_FILTER}
`;

    const result = auditLootFilter({
      filter_text: filterHidingTiara,
      strictness: "juiced",
    });

    expect(result.verdict).toBe("hiding_valuables");
    const tiaraFinding = result.hidden_valuables.find((h) => h.item === "ilvl 82 Twilight Tiara");
    expect(tiaraFinding).toBeDefined();
    expect(tiaraFinding?.category).toBe("top_base");
    expect(tiaraFinding?.matchedRuleLine).toBe(2);
    expect(result.suggested_patch).toContain("ItemLevel >= 82");
    expect(result.suggested_patch).toContain('"Twilight Tiara"');

    // Verify patch rescues both Twilight Tiara and Ancestral Tiara
    const patched = auditLootFilter({
      filter_text: `${result.suggested_patch}\n\n${filterHidingTiara}`,
      strictness: "juiced",
    });
    expect(patched.verdict).toBe("safe");
    expect(patched.hidden_valuables).toHaveLength(0);
  });

  it("flags Wisdom Scrolls, shards, low-ilvl bases, low gems, and low waystones in juiced mode", () => {
    const clutteredFilter = `
Show # Shows way too much in juiced maps
    Class == "Stackable Currency"
    SetFontSize 36

Show # Shows all equipment
    Rarity Normal Magic
    ItemLevel >= 50

Show # Shows all uncut gems
    Class "Uncut"

Show # Shows all waystones
    Class == "Waystones"

${CLEAN_JUICED_FILTER}
`;

    const juicedResult = auditLootFilter({
      filter_text: clutteredFilter,
      strictness: "juiced",
    });

    expect(juicedResult.verdict).toBe("cluttered");
    expect(juicedResult.hidden_valuables).toHaveLength(0);
    const flaggedItems = juicedResult.clutter_warnings.map((w) => w.item);
    expect(flaggedItems).toContain("Scroll of Wisdom");
    expect(flaggedItems).toContain("Transmutation Shard");
    expect(flaggedItems).toContain("Augmentation Shard");
    expect(flaggedItems).toContain("Regal Shard");
    expect(flaggedItems).toContain("Low-ilvl Normal Base (ilvl 65 Shortbow)");
    expect(flaggedItems).toContain("Low-ilvl Magic Base (ilvl 68 Leather Vest)");
    expect(flaggedItems).toContain("Uncut Skill Gem (Level 15)");
    expect(flaggedItems).toContain("Low-tier Waystone (Tier 5)");

    // Wisdom scroll was matched at line 2
    const wisdomWarning = juicedResult.clutter_warnings.find((w) => w.item === "Scroll of Wisdom");
    expect(wisdomWarning?.matchedRuleLine).toBe(2);

    // At uber_juiced strictness, additional mid-tier clutter is flagged
    const uberResult = auditLootFilter({
      filter_text: clutteredFilter,
      strictness: "uber_juiced",
    });
    const uberFlagged = uberResult.clutter_warnings.map((w) => w.item);
    expect(uberFlagged).toContain("Orb of Transmutation");
    expect(uberFlagged).toContain("Uncut Skill Gem (Level 18)");
    expect(uberFlagged).toContain("Mid-tier Waystone (Tier 10)");
    expect(uberResult.clutter_warnings.length).toBeGreaterThan(juicedResult.clutter_warnings.length);

    // At mapping strictness, juiced clutter is not flagged
    const mappingResult = auditLootFilter({
      filter_text: clutteredFilter,
      strictness: "mapping",
    });
    expect(mappingResult.verdict).toBe("safe");
    expect(mappingResult.clutter_warnings).toHaveLength(0);
  });

  it("catches hiding all items via an empty Hide block and produces a full rescue patch", () => {
    const hideEverything = `
Hide # Nuclear hide-all filter
`;
    const result = auditLootFilter({
      filter_text: hideEverything,
      strictness: "juiced",
    });

    expect(result.verdict).toBe("hiding_valuables");
    expect(result.hidden_valuables.length).toBeGreaterThanOrEqual(25);
    const hiddenNames = result.hidden_valuables.map((h) => h.item);
    expect(hiddenNames).toContain("Divine Orb");
    expect(hiddenNames).toContain("Mirror of Kalandra");
    expect(hiddenNames).toContain("Heart of the Well Diamond");
    expect(hiddenNames).toContain("Prism of Belief Diamond");
    expect(hiddenNames).toContain("Uncut Spirit Gem (Level 20)");
    expect(hiddenNames).toContain("Waystone (Tier 16)");
    expect(hiddenNames).toContain("An Audience with the King");

    // Re-auditing with the generated patch prepended rescues every single checklist item
    const patched = auditLootFilter({
      filter_text: `${result.suggested_patch}\n\n${hideEverything}`,
      strictness: "juiced",
    });
    expect(patched.verdict).toBe("safe");
    expect(patched.hidden_valuables).toHaveLength(0);
  });

  it("protects build-specific equipped crafting bases when PoB2 code_or_xml is provided", () => {
    const minimalPobXml = `<?xml version="1.0" encoding="UTF-8"?>
<PathOfBuilding2>
  <Build level="94" className="Ranger" ascendClassName="Deadeye" mainSocketGroup="1" />
  <Items activeItemSet="1">
    <Item id="1">
Rarity: RARE
Storm Wing
Gemini Bow
Item Level: 82
    </Item>
    <ItemSet id="1">
      <Slot name="Weapon 1" itemId="1"/>
    </ItemSet>
  </Items>
</PathOfBuilding2>`;

    const result = auditLootFilter({
      filter_text: CLEAN_JUICED_FILTER,
      strictness: "juiced",
      code_or_xml: minimalPobXml,
    });

    expect(result.build_context).toMatchObject({
      className: "Ranger",
      ascendancy: "Deadeye",
      level: 94,
    });
    expect(result.build_context?.trackedBases).toContain("Gemini Bow");
    // CLEAN_JUICED_FILTER hides Gemini Bow at its catch-all Hide block
    expect(result.verdict).toBe("hiding_valuables");
    const geminiFinding = result.hidden_valuables.find((h) => h.item.includes("Gemini Bow"));
    expect(geminiFinding).toBeDefined();
    expect(geminiFinding?.category).toBe("build_base");
    expect(result.suggested_patch).toContain('"Gemini Bow"');

    // Patching fixes the build-aware audit
    const patched = auditLootFilter({
      filter_text: `${result.suggested_patch}\n\n${CLEAN_JUICED_FILTER}`,
      strictness: "juiced",
      code_or_xml: minimalPobXml,
    });
    expect(patched.verdict).toBe("safe");
    expect(patched.hidden_valuables).toHaveLength(0);
  });

  it("omits removed Homogenising omens from VALUABLE_ITEMS_CHECKLIST", () => {
    const names = VALUABLE_ITEMS_CHECKLIST.map((entry) => entry.item.baseType);
    expect(names).not.toContain("Omen of Homogenising Exaltation");
    expect(names).not.toContain("Omen of Homogenising Coronation");

    const hideAll = auditLootFilter({ filter_text: "Hide\n", strictness: "juiced" });
    expect(hideAll.hidden_valuables.map((h) => h.item)).not.toContain("Omen of Homogenising Exaltation");
  });

  it("flags 1.0.0c renamed BaseTypes (Crimson Copper/Leather/Silver -> Sanguar Resin/Thread/Oil) and removed Omens as critical parse errors, while allowing valid Chaotic Omens", () => {
    expect(RENAMED_BASETYPES_1_0["Crimson Copper"]).toBe("Sanguar Resin");
    expect(RENAMED_BASETYPES_1_0["Crimson Leather"]).toBe("Sanguar Thread");
    expect(RENAMED_BASETYPES_1_0["Crimson Silver"]).toBe("Sanguar Oil");

    const brokenFilter = `
Show # Legacy 1.0.0 Forgemarks (broken in 1.0.0c!)
    BaseType == "Crimson Copper" "Crimson Leather" "Crimson Silver"

Show # Removed 1.0.0 Omens mixed with valid PoE2 1.0.0c Chaotic Omens
    Class == "Omen"
    BaseType == "Omen of Homogenising Exaltation" "Omen of Homogenising Coronation" "Omen of Chaotic Rarity" "Omen of Chaotic Quantity" "Omen of Chaotic Monsters" "Omen of Chaotic Effectiveness"

${CLEAN_JUICED_FILTER}
`;

    const res = auditLootFilter({
      filter_text: brokenFilter,
      strictness: "juiced",
    });

    expect(res.verdict).toBe("parse_error");
    expect(res.deprecated_basetypes).toHaveLength(5);
    for (const finding of res.deprecated_basetypes) {
      expect(finding.severity).toBe("critical");
    }
    expect(res.deprecated_basetypes.some((f) => f.baseType.startsWith("Omen of Chaotic"))).toBe(false);

    const copper = res.deprecated_basetypes.find((f) => f.baseType === "Crimson Copper");
    expect(copper).toMatchObject({
      baseType: "Crimson Copper",
      status: "renamed",
      replacement: "Sanguar Resin",
      line: 3,
      severity: "critical",
    });
    expect(res.deprecated_basetypes.find((f) => f.baseType === "Crimson Leather")?.replacement).toBe("Sanguar Thread");
    expect(res.deprecated_basetypes.find((f) => f.baseType === "Crimson Silver")?.replacement).toBe("Sanguar Oil");

    const homo = res.deprecated_basetypes.find((f) => f.baseType === "Omen of Homogenising Exaltation");
    expect(homo).toMatchObject({
      baseType: "Omen of Homogenising Exaltation",
      status: "removed",
      line: 7,
      severity: "critical",
    });
    expect(res.suggested_patch).toContain('Replace "Crimson Copper" -> "Sanguar Resin"');
    expect(res.suggested_patch).toContain('Remove "Omen of Homogenising Exaltation"');

    // Updating the filter to 1.0.0c Sanguar names and keeping only valid Chaotic Omens clears all parse errors
    const fixedFilter = `
Show # Updated 1.0.0c Forgemarks
    BaseType == "Sanguar Resin" "Sanguar Thread" "Sanguar Oil"

Show # Valid 1.0.0c Chaotic Omens (e.g. NeverSink)
    Class == "Omen"
    BaseType == "Omen of Chaotic Rarity" "Omen of Chaotic Quantity" "Omen of Chaotic Monsters" "Omen of Chaotic Effectiveness"

${CLEAN_JUICED_FILTER}
`;
    const fixedRes = auditLootFilter({ filter_text: fixedFilter, strictness: "juiced" });
    expect(fixedRes.verdict).toBe("safe");
    expect(fixedRes.deprecated_basetypes).toHaveLength(0);
  });

  it("matches NeverSink-style Show rules with Mirrored False, Corrupted False, Rarity <= Rare, and Rarity Normal Magic", () => {
    for (const entry of VALUABLE_ITEMS_CHECKLIST) {
      expect(entry.item.corrupted).toBe(false);
      expect(entry.item.mirrored).toBe(false);
    }

    const mirroredFilter = parseLootFilter(`
Show
    Mirrored False
    Corrupted False
    Rarity <= Rare
    BaseType == "Twilight Tiara"

Hide
`);
    expect(
      evaluateItemAgainstFilter(mirroredFilter, {
        name: "Twilight Tiara",
        itemClass: "Helmets",
        baseType: "Twilight Tiara",
        rarity: "Normal",
        itemLevel: 82,
        areaLevel: 82,
        corrupted: false,
        mirrored: false,
      }).action,
    ).toBe("Show");
    expect(
      evaluateItemAgainstFilter(mirroredFilter, {
        name: "Mirrored Twilight Tiara",
        itemClass: "Helmets",
        baseType: "Twilight Tiara",
        rarity: "Rare",
        itemLevel: 82,
        areaLevel: 82,
        corrupted: false,
        mirrored: true,
      }).action,
    ).toBe("Hide");

    const neversinkStyleFilter = `
Show # High-value currency & splinters
    Class == "Stackable Currency"
    BaseType == "Divine Orb" "Mirror of Kalandra" "Perfect Jeweller's Orb" "Greater Jeweller's Orb" "Fracturing Orb" "Simulacrum Splinter" "Breach Splinter"
    SetFontSize 45

Show # All Omens
    Class == "Omen"
    SetFontSize 42

Show # Chase Socketables
    Class == "Socketable"
    BaseType == "Countess Seske's Rune of Archery" "Farrul's Rune of the Chase" "Idol of Sirrius"
    SetFontSize 45

Show # Unique Jewels
    Class == "Jewels"
    Rarity == Unique
    SetFontSize 42

Show # Endgame Crafting Bases (NeverSink style with Mirrored False + Corrupted False + Rarity <= Rare)
    Mirrored False
    Corrupted False
    Rarity <= Rare
    ItemLevel >= 82
    BaseType == "Twilight Tiara" "Ancestral Tiara" "Warmonger Bow" "Slipstrike Vest" "Vile Robe"
    SetFontSize 40

Show # Endgame Jewellery Crafting Bases (Rarity Normal Magic + Mirrored False + Corrupted False)
    Mirrored False
    Corrupted False
    Rarity Normal Magic
    ItemLevel >= 82
    BaseType == "Amethyst Ring" "Breach Ring" "Heavy Belt" "Gemini Bow"
    SetFontSize 40

Show # High-level Uncut Gems (19-20)
    Class "Uncut"
    GemLevel >= 19
    SetFontSize 42

Show # High-tier Waystones (T14+)
    Class == "Waystones"
    WaystoneTier >= 14
    SetFontSize 40

Show # Pinnacle Keys
    Class == "Pinnacle Keys"
    SetFontSize 45

Hide # Catch-all hide
    AreaLevel >= 65
`;

    const minimalPobXml = `<?xml version="1.0" encoding="UTF-8"?>
<PathOfBuilding2>
  <Build level="94" className="Ranger" ascendClassName="Deadeye" mainSocketGroup="1" />
  <Items activeItemSet="1">
    <Item id="1">
Rarity: RARE
Storm Wing
Gemini Bow
Item Level: 82
    </Item>
    <ItemSet id="1">
      <Slot name="Weapon 1" itemId="1"/>
    </ItemSet>
  </Items>
</PathOfBuilding2>`;

    const result = auditLootFilter({
      filter_text: neversinkStyleFilter,
      strictness: "juiced",
      code_or_xml: minimalPobXml,
    });
    expect(result.verdict).toBe("safe");
    expect(result.hidden_valuables).toHaveLength(0);
    expect(result.clutter_warnings).toHaveLength(0);
  });
});
