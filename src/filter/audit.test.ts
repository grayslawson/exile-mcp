import { describe, expect, it } from "vitest";
import {
  auditLootFilter,
  evaluateItemAgainstFilter,
  parseLootFilter,
  RENAMED_BASETYPES_1_0,
  simulateItemDrop,
  VALUABLE_ITEMS_CHECKLIST,
  type SimulatedItem,
} from "./audit.js";
import { healAndRestyleFilter } from "./restyler.js";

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
    Class == "Augment"
    BaseType == "Countess Seske's Rune of Archery" "Farrul's Rune of the Chase" "Idol of Sirrius" "Serle's Triumph" "Astrid's Creativity" "Aldur's Legacy" "Soul Core of Azcapa" "Soul Core of Tacati" "Soul Core of Citaqualotl"
    SetFontSize 45
    PlayAlertSound 6 300
    MinimapIcon 0 Orange Star
    PlayEffect Orange

Show # Core 1.0 Crafting Currency & Drops
    Class == "Stackable Currency"
    BaseType == "Greater Essence of Haste" "Perfect Essence of Haste" "Sibilant Catalyst" "Concentrated Liquid Isolation" "Ancient Jawbone" "Preserved Jawbone" "Void Flux"
    SetFontSize 42
    PlayAlertSound 2 250

Show # Precursor Tablets
    Class "Tablet"
    SetFontSize 40

Show # Endgame Keys & Logbooks
    BaseType == "Expedition Logbook" "Djinn Barya" "Inscribed Ultimatum"
    SetFontSize 42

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
    expect(parsed.totalBlocks).toBe(13);
    expect(parsed.showBlocks).toBe(11);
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
    expect(result.grammar_diagnostics.map((d) => d.code)).toEqual(["ruthless_minimal_action"]);
    expect(result.suggested_patch).toBe("");
    expect(result.stats).toMatchObject({
      totalBlocks: 13,
      showBlocks: 11,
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
    Class == "Augment"
    BaseType == "Countess Seske's Rune of Archery" "Farrul's Rune of the Chase" "Idol of Sirrius" "Serle's Triumph" "Astrid's Creativity" "Aldur's Legacy" "Soul Core of Azcapa" "Soul Core of Tacati" "Soul Core of Citaqualotl"
    SetFontSize 45

Show # Core 1.0 Crafting Currency & Drops
    Class == "Stackable Currency"
    BaseType == "Greater Essence of Haste" "Perfect Essence of Haste" "Sibilant Catalyst" "Concentrated Liquid Isolation" "Ancient Jawbone" "Preserved Jawbone" "Void Flux"
    SetFontSize 42

Show # Precursor Tablets
    Class "Tablet"
    SetFontSize 40

Show # Endgame Keys & Logbooks
    BaseType == "Expedition Logbook" "Djinn Barya" "Inscribed Ultimatum"
    SetFontSize 42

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

describe("validateFilterGrammar (grammar_diagnostics)", () => {
  it("flags PoE1-only conditions while allowing valid PoE2 FracturedItem", () => {
    const res = auditLootFilter({
      filter_text: `
Show
    LinkedSockets >= 5
    SocketGroup RGB
    RGB 1 1 1
    ShaperItem True
    ElderItem True
    SynthesisedItem True
    FracturedItem True
`,
    });

    const poe1 = res.grammar_diagnostics.filter((d) => d.code === "poe1_only_condition");
    expect(poe1.map((d) => d.line)).toEqual([3, 4, 5, 6, 7, 8]);
    expect(poe1.every((d) => d.severity === "error")).toBe(true);
    expect(poe1.some((d) => /FracturedItem/i.test(d.message))).toBe(false);
  });

  it("flags unreachable statements after Continue", () => {
    const res = auditLootFilter({
      filter_text: `
Show
    Class == "Helmets"
    SetFontSize 40
    Continue
    SetBorderColor 255 0 0 255
    ItemLevel >= 82
`,
    });

    const after = res.grammar_diagnostics.filter((d) => d.code === "statement_after_continue");
    expect(after).toHaveLength(2);
    expect(after.map((d) => d.line)).toEqual([6, 7]);
    expect(after.every((d) => d.severity === "error")).toBe(true);
  });

  it("flags out-of-range SetFontSize, sound volume, RGBA, and negative numeric conditions", () => {
    const res = auditLootFilter({
      filter_text: `
Show
    ItemLevel >= -1
    AreaLevel >= -5
    Quality >= -10
    SetFontSize 10
    PlayAlertSound 6 350
    SetTextColor 255 0 300 255
    SetBackgroundColor -1 0 0 255
`,
    });

    const oor = res.grammar_diagnostics.filter((d) => d.code === "value_out_of_range");
    expect(oor.map((d) => d.line)).toEqual([3, 4, 5, 6, 7, 8, 9]);
    expect(oor.every((d) => d.severity === "error")).toBe(true);
  });

  it("flags contradictory numeric, boolean, and rarity conditions inside one block", () => {
    const res = auditLootFilter({
      filter_text: `
Show
    ItemLevel >= 80
    ItemLevel < 70

Show
    Corrupted True
    Corrupted False

Show
    Rarity == Normal
    Rarity == Unique
`,
    });

    const contra = res.grammar_diagnostics.filter((d) => d.code === "contradictory_condition");
    expect(contra).toHaveLength(3);
    expect(contra.every((d) => d.severity === "warning")).toBe(true);
  });

  it("flags CustomAlertSoundOptional without PlayAlertSound fallback and passes when fallback exists", () => {
    const noFallback = auditLootFilter({
      filter_text: `
Show
    Class == "Stackable Currency"
    CustomAlertSoundOptional "divine.wav" 200
`,
    });
    expect(noFallback.grammar_diagnostics.filter((d) => d.code === "optional_sound_without_fallback")).toHaveLength(1);

    const withFallback = auditLootFilter({
      filter_text: `
Show
    Class == "Stackable Currency"
    CustomAlertSoundOptional "divine.wav" 200
    PlayAlertSound 6 200
`,
    });
    expect(withFallback.grammar_diagnostics.filter((d) => d.code === "optional_sound_without_fallback")).toHaveLength(0);
  });

  it("flags HasExplicitMod spacing pitfalls and removed 1.0 Vision Rune (not Greater Vision Rune or Tempered Rune)", () => {
    const res = auditLootFilter({
      filter_text: `
Show
    HasExplicitMod >=2 "Tyrannical"

Show
    HasExplicitMod>=1 "Merciless"

Show
    BaseType == "Vision Rune" "Tempered Rune" "Greater Vision Rune" "Legacy of Kingsguard Rune"
`,
    });

    const modSpaces = res.grammar_diagnostics.filter((d) => d.code === "has_explicit_mod_space");
    expect(modSpaces).toHaveLength(2);

    const removed = res.grammar_diagnostics.filter((d) => d.code === "removed_basetype_1_0");
    expect(removed.map((d) => d.message).join(" ")).toContain("Vision Rune");
    expect(removed.map((d) => d.message).join(" ")).not.toContain("Tempered Rune");
    expect(removed.map((d) => d.message).join(" ")).toContain("Legacy of Kingsguard Rune");
    expect(removed.some((d) => d.message.includes("Greater Vision Rune"))).toBe(false);
  });

  it("flags shadowed rules without Continue and ignores rules after Continue", () => {
    const shadowed = auditLootFilter({
      filter_text: `
Show
    Class == "Helmets"
    ItemLevel >= 75

Hide
    Class == "Helmets"
    ItemLevel >= 82
    BaseType == "Twilight Tiara"

Show
    Class == "Helmets"
    ItemLevel >= 75
`,
    });
    const hits = shadowed.grammar_diagnostics.filter((d) => d.code === "shadowed_rule");
    expect(hits.map((d) => d.line)).toEqual([6, 11]);
    expect(hits.every((d) => d.severity === "warning")).toBe(true);

    const withContinue = auditLootFilter({
      filter_text: `
Show
    Class == "Helmets"
    ItemLevel >= 75
    Continue

Hide
    Class == "Helmets"
    ItemLevel >= 82
    BaseType == "Twilight Tiara"
`,
    });
    expect(withContinue.grammar_diagnostics.filter((d) => d.code === "shadowed_rule")).toHaveLength(0);
  });

  it("warns when Ruthless-only Minimal keyword appears in a standard filter and suppresses when ruthless: true", () => {
    const standard = auditLootFilter({
      filter_text: `
Minimal
    Class == "Stackable Currency"
    BaseType == "Exalted Orb"
    SetFontSize 34
`,
    });
    const minDiag = standard.grammar_diagnostics.filter((d) => d.code === "ruthless_minimal_action");
    expect(minDiag).toHaveLength(1);
    expect(minDiag[0]?.severity).toBe("warning");
    expect(minDiag[0]?.line).toBe(2);

    const ruthless = auditLootFilter({
      filter_text: `
Minimal
    Class == "Stackable Currency"
    BaseType == "Exalted Orb"
    SetFontSize 34
`,
      ruthless: true,
    });
    expect(ruthless.grammar_diagnostics.filter((d) => d.code === "ruthless_minimal_action")).toHaveLength(0);
  });
});

describe("healAndRestyleFilter grammar auto-fix", () => {
  it("comments out ShaperItem/ElderItem/SynthesisedItem and clamps out-of-range values", () => {
    const broken = `
Show
    ShaperItem True
    ElderItem True
    SynthesisedItem True
    ItemLevel >= -5
    Quality >= -2
    Sockets >= -1
    SetFontSize 10
    SetTextColor 300 -10 128 999
    PlayAlertSound 6 450

Show
    SetFontSize 80
    BaseType == "Twilight Tiara"
`;

    const healed = healAndRestyleFilter(broken);
    expect(healed.filterText).toContain("# [exile-mcp healed] ShaperItem True");
    expect(healed.filterText).toContain("# [exile-mcp healed] ElderItem True");
    expect(healed.filterText).toContain("# [exile-mcp healed] SynthesisedItem True");
    expect(healed.filterText).toContain("ItemLevel >= 0");
    expect(healed.filterText).toContain("Quality >= 0");
    expect(healed.filterText).toContain("Sockets >= 0");
    expect(healed.filterText).toContain("SetFontSize 18");
    expect(healed.filterText).toContain("SetFontSize 45");
    expect(healed.filterText).toContain("SetTextColor 255 0 128 255");
    expect(healed.filterText).toContain("PlayAlertSound 6 300");
    expect(healed.auditAfter.grammar_diagnostics.filter((d) => d.severity === "error")).toHaveLength(0);
  });

  it("fixes HasExplicitMod missing whitespace, comments out post-Continue lines, and appends CustomAlertSoundOptional fallback", () => {
    const broken = `
Show
    HasExplicitMod>=2 "Tyrannical"
    CustomAlertSoundOptional "drop.wav" 220
    SetFontSize 40
    Continue
    SetBorderColor 255 0 0 255
    ItemLevel >= 82
`;

    const healed = healAndRestyleFilter(broken);
    expect(healed.filterText).toContain('HasExplicitMod >= 2 "Tyrannical"');
    expect(healed.filterText).toContain("PlayAlertSound 1 200 # [exile-mcp healed: fallback for CustomAlertSoundOptional]");
    expect(healed.filterText).toContain("# [exile-mcp healed: unreachable after Continue] SetBorderColor 255 0 0 255");
    expect(healed.filterText).toContain("# [exile-mcp healed: unreachable after Continue] ItemLevel >= 82");
    expect(healed.auditAfter.grammar_diagnostics).toHaveLength(0);

    // gfnSafe skips appending PlayAlertSound fallback (since gfnSafe sanitizes sound itself)
    const gfnHealed = healAndRestyleFilter(
      `
Show
    Class == "Stackable Currency"
    CustomAlertSoundOptional "drop.wav" 220
`,
      { gfnSafe: true },
    );
    expect(gfnHealed.changes.some((c) => c.detail.includes("fallback for CustomAlertSoundOptional"))).toBe(false);

    // fixGrammar: false disables grammar auto-fixes while still healing deprecated items
    const noGrammarFix = healAndRestyleFilter(
      `
Show
    SetFontSize 10
    BaseType == "Crimson Copper"
`,
      { healDeprecated: true, fixGrammar: false },
    );
    expect(noGrammarFix.filterText).toContain("Sanguar Resin");
    expect(noGrammarFix.filterText).toContain("SetFontSize 10");
  });
});

describe("simulateItemDrop", () => {
  it("parses Ctrl+C item text, tracks # [[...]] sections, and merges styles across Continue blocks", () => {
    const filter = `
# [[0100]] Endgame Armour
Show # Highlight ilvl 82+ helmets
    Class == "Helmets"
    ItemLevel >= 82
    SetFontSize 40
    SetBorderColor 255 200 0 255
    Continue

# [[0200]] Top ES Bases
Show # Promote Twilight Tiara
    BaseType == "Twilight Tiara"
    PlayAlertSound 6 300
    MinimapIcon 0 Red Star

Hide
`;

    const rawItem = [
      "Item Class: Helmets",
      "Rarity: Rare",
      "Brimstone Visor",
      "Twilight Tiara",
      "--------",
      "Energy Shield: 310 (augmented)",
      "--------",
      "Item Level: 83",
      "--------",
      "+95 to maximum Life",
    ].join("\n");

    const sim = simulateItemDrop(filter, rawItem);
    expect(sim.finalAction).toBe("Show");
    expect(sim.isDefaultFallback).toBe(false);
    expect(sim.matchedRuleLine).toBe(11);
    expect(sim.style).toMatchObject({
      fontSize: 40,
      borderColor: "255 200 0 255",
      alertSound: "PlayAlertSound 6 300",
      minimapIcon: "0 Red Star",
    });
    expect(sim.cascade_trace).toHaveLength(2);
    expect(sim.cascade_trace[0]).toMatchObject({
      line: 3,
      action: "Show",
      continued: true,
      section: "[[0100]] Endgame Armour",
    });
    expect(sim.cascade_trace[0]?.matchedConditions).toContain('Class == "Helmets"');
    expect(sim.cascade_trace[0]?.appliedActions).toContain("SetFontSize 40");
    expect(sim.cascade_trace[1]).toMatchObject({
      line: 11,
      action: "Show",
      continued: false,
      section: "[[0200]] Top ES Bases",
    });
    expect(sim.cascade_trace[1]?.appliedActions).toContain("PlayAlertSound 6 300");
  });

  it("returns default fallback Show with empty cascade_trace when no block matches", () => {
    const filter = `
Hide
    Class == "Flasks"
`;
    const sim = simulateItemDrop(filter, {
      name: "Divine Orb",
      itemClass: "Stackable Currency",
      baseType: "Divine Orb",
      rarity: "Normal",
      itemLevel: 82,
      areaLevel: 82,
    });
    expect(sim.finalAction).toBe("Show");
    expect(sim.matchedRuleLine).toBeNull();
    expect(sim.isDefaultFallback).toBe(true);
    expect(sim.style).toEqual({});
    expect(sim.cascade_trace).toEqual([]);
  });

  it("flags removed PoE 1 items and invalid RGBA values with verdict unsafe while allowing PoE 2 Jeweller's Orbs", () => {
    const withRemoved = auditLootFilter({
      filter_text: `
Show
    BaseType == "Orb of Alteration" "Orb of Scouring" "Chromatic Orb" "Blessed Orb" "Orb of Regret" "Omen of Corruption" "Omen of Recombination" "Expedition Recombinator"

${CLEAN_JUICED_FILTER}
`,
    });
    expect(withRemoved.verdict).toBe("unsafe");
    const removedFindings = withRemoved.grammar_diagnostics.filter((d) => d.code === "removed_poe1_item");
    expect(removedFindings).toHaveLength(8);
    expect(removedFindings.every((d) => d.severity === "error")).toBe(true);

    const withValidJewellers = auditLootFilter({
      filter_text: `
Show
    Class == "Stackable Currency"
    BaseType == "Lesser Jeweller's Orb" "Greater Jeweller's Orb" "Perfect Jeweller's Orb"

${CLEAN_JUICED_FILTER}
`,
    });
    expect(withValidJewellers.verdict).toBe("safe");
    expect(withValidJewellers.grammar_diagnostics.filter((d) => d.code === "removed_poe1_item")).toHaveLength(0);

    const withBadRgba = auditLootFilter({
      filter_text: `
Show
    Class == "Stackable Currency"
    SetTextColor 255 0 300 255

${CLEAN_JUICED_FILTER}
`,
    });
    expect(withBadRgba.verdict).toBe("unsafe");
  });
});
