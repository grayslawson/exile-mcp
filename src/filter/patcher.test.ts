import { describe, expect, it } from "vitest";
import { auditLootFilter, evaluateItemAgainstFilter, parseLootFilter } from "./audit.js";
import { patchLootFilter } from "./patcher.js";

const BASE_SAFE_FILTER = `
# NeverSink's PoE 2 Filter (fixture)
Show # High-value currency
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

Show # High-level Uncut Gems
    Class "Uncut"
    GemLevel >= 20
    SetFontSize 42

Show # High-tier Waystones
    Class == "Waystones"
    WaystoneTier >= 15
    SetFontSize 40

Show # Pinnacle Keys
    Class == "Pinnacle Keys"
    SetFontSize 45
`;

describe("patchLootFilter", () => {
  describe("unhide_basetypes", () => {
    it("removes Gold Ring and Crucible Tower Shield from a NeverSink Hide unique block while keeping other uniques hidden", () => {
      const filter = [
        "# NeverSink fixture",
        "Hide # $type->uniques $tier->hideable",
        "\tRarity Unique",
        '\tBaseType == "Gold Ring" "Crucible Tower Shield" "Iron Ring" "Velvet Slippers"',
        "\tSetFontSize 25",
        "\tDisableDropSound",
        "",
        "Show # $type->uniques $tier->t3",
        "\tRarity Unique",
        "\tSetFontSize 38",
      ].join("\n");

      const result = patchLootFilter({
        filter_text: filter,
        unhide_basetypes: ["Gold Ring", "Crucible Tower Shield"],
      });

      expect(result.patched_text).toContain('BaseType == "Iron Ring" "Velvet Slippers"');
      expect(result.patched_text).not.toMatch(/Hide[\s\S]*?"Gold Ring"/);
      expect(result.patched_text).not.toMatch(/Hide[\s\S]*?"Crucible Tower Shield"/);
      expect(result.changes).toEqual(
        expect.arrayContaining([
          expect.stringContaining('Removed "Gold Ring" from Hide block'),
          expect.stringContaining('Removed "Crucible Tower Shield" from Hide block'),
        ]),
      );

      const parsed = parseLootFilter(result.patched_text);
      expect(
        evaluateItemAgainstFilter(parsed, {
          name: "Unique Gold Ring",
          itemClass: "Rings",
          baseType: "Gold Ring",
          rarity: "Unique",
          itemLevel: 82,
          areaLevel: 82,
        }).action,
      ).toBe("Show");
      expect(
        evaluateItemAgainstFilter(parsed, {
          name: "Unique Crucible Tower Shield",
          itemClass: "Shields",
          baseType: "Crucible Tower Shield",
          rarity: "Unique",
          itemLevel: 82,
          areaLevel: 82,
        }).action,
      ).toBe("Show");
      expect(
        evaluateItemAgainstFilter(parsed, {
          name: "Unique Iron Ring",
          itemClass: "Rings",
          baseType: "Iron Ring",
          rarity: "Unique",
          itemLevel: 82,
          areaLevel: 82,
        }).action,
      ).toBe("Hide");
    });

    it("comments out the Hide block when all BaseTypes are removed and rescues if caught by a later Hide", () => {
      const filter = [
        "Hide # $type->uniques $tier->hideable",
        "\tRarity Unique",
        '\tBaseType == "Gold Ring" "Crucible Tower Shield"',
        "\tSetFontSize 25",
        "",
        "Hide # Catch-all hide",
        "\tAreaLevel >= 65",
      ].join("\n");

      const result = patchLootFilter({
        filter_text: filter,
        unhide_basetypes: ["Gold Ring", "Crucible Tower Shield"],
      });

      expect(result.patched_text).toContain("#Hide # $type->uniques $tier->hideable");
      expect(result.patched_text).toContain("Show # EXILE-MCP RESCUE: Unhidden BaseTypes (Unique)");
      expect(result.changes).toEqual(
        expect.arrayContaining([
          expect.stringContaining("Commented out Hide block"),
          expect.stringContaining("Injected top-of-file Show rescue block"),
        ]),
      );

      const parsed = parseLootFilter(result.patched_text);
      expect(
        evaluateItemAgainstFilter(parsed, {
          name: "Andvarius Gold Ring",
          itemClass: "Rings",
          baseType: "Gold Ring",
          rarity: "Unique",
          itemLevel: 82,
          areaLevel: 82,
        }).action,
      ).toBe("Show");
      expect(
        evaluateItemAgainstFilter(parsed, {
          name: "Svalinn Crucible Tower Shield",
          itemClass: "Shields",
          baseType: "Crucible Tower Shield",
          rarity: "Unique",
          itemLevel: 82,
          areaLevel: 82,
        }).action,
      ).toBe("Show");
      // Normal Gold Ring should still remain hidden by catch-all
      expect(
        evaluateItemAgainstFilter(parsed, {
          name: "Normal Gold Ring",
          itemClass: "Rings",
          baseType: "Gold Ring",
          rarity: "Normal",
          itemLevel: 82,
          areaLevel: 82,
        }).action,
      ).toBe("Hide");
    });

    it("does not strip BaseTypes from negated BaseType != conditions", () => {
      const filter = [
        "Hide # Hide all rings except Gold Ring",
        "\tClass == \"Rings\"",
        '\tBaseType != "Gold Ring"',
      ].join("\n");

      const result = patchLootFilter({
        filter_text: filter,
        unhide_basetypes: ["Gold Ring"],
        run_audit: false,
      });

      expect(result.patched_text).toContain('BaseType != "Gold Ring"');
      expect(result.changes).toHaveLength(0);
    });
  });

  describe("unhide_unidentified_tiers", () => {
    it("uncomments matching #Show block for UnidentifiedItemTier >= 4 + Rarity Magic only", () => {
      const filter = [
        "# NeverSink tiered unid section",
        "#Show # $type->unidmagic $tier->m4a",
        "#\tUnidentifiedItemTier >= 4",
        "#\tRarity Magic",
        "#\tSetFontSize 38",
        "#\tSetBorderColor 100 180 255 255",
        "",
        "#Show # $type->unidmagic $tier->m2a",
        "#\tUnidentifiedItemTier >= 2",
        "#\tRarity Magic",
        "#\tSetFontSize 32",
        "",
        "#Show # $type->unidrare $tier->t4a",
        "#\tUnidentifiedItemTier >= 4",
        "#\tRarity Rare",
        "#\tSetFontSize 40",
        "",
        "#Show # $type->unidmagic $tier->m4b",
        "#\tUnidentifiedItemTier >= 4",
        "#\tRarity Magic",
        "#\tSetFontSize 36",
      ].join("\n");

      const result = patchLootFilter({
        filter_text: filter,
        unhide_unidentified_tiers: [{ rarity: "Magic", min_tier: 4, base_tier: "a" }],
        run_audit: false,
      });

      expect(result.patched_text).toContain("\nShow # $type->unidmagic $tier->m4a\n\tUnidentifiedItemTier >= 4\n\tRarity Magic");
      // Non-matching tier level stays commented
      expect(result.patched_text).toContain("#Show # $type->unidmagic $tier->m2a");
      // Non-matching rarity stays commented
      expect(result.patched_text).toContain("#Show # $type->unidrare $tier->t4a");
      // Non-matching base_tier suffix stays commented
      expect(result.patched_text).toContain("#Show # $type->unidmagic $tier->m4b");
      expect(result.changes).toHaveLength(1);
      expect(result.changes[0]).toContain("Uncommented Show block");
      expect(result.changes[0]).toContain("Rarity Magic");
      expect(result.changes[0]).toContain("UnidentifiedItemTier >= 4");
      expect(result.changes[0]).toContain("base_tier=a");
    });

    it("matches all base_tier suffixes when base_tier is omitted or 'all'", () => {
      const filter = [
        "# Show # $type->unidmagic $tier->m4a",
        "#     Rarity == Magic",
        "#     UnidentifiedItemTier >= 4",
        "#     SetFontSize 38",
        "",
        "# Show # $type->unidmagic $tier->m5j",
        "#     Rarity == Magic",
        "#     UnidentifiedItemTier >= 5",
        "#     SetFontSize 40",
      ].join("\n");

      const result = patchLootFilter({
        filter_text: filter,
        unhide_unidentified_tiers: [{ rarity: "Magic", min_tier: 4, base_tier: "all" }],
        run_audit: false,
      });

      expect(result.patched_text).toContain("Show # $type->unidmagic $tier->m4a");
      expect(result.patched_text).toContain("Show # $type->unidmagic $tier->m5j");
      expect(result.changes).toHaveLength(2);
    });
  });

  describe("rescue_crafting_bases", () => {
    it("injects an ilvl >= 82 Rarity <= Rare crafting-base rescue block and auditLootFilter reports safe", () => {
      const filter = `${BASE_SAFE_FILTER}\nHide # Catch-all hides crafting bases\n    AreaLevel >= 65\n`;

      const beforeAudit = auditLootFilter({ filter_text: filter });
      expect(beforeAudit.verdict).toBe("hiding_valuables");

      const bases = [
        "Twilight Tiara",
        "Ancestral Tiara",
        "Warmonger Bow",
        "Slipstrike Vest",
        "Vile Robe",
        "Amethyst Ring",
        "Breach Ring",
        "Heavy Belt",
      ];

      const result = patchLootFilter({
        filter_text: filter,
        rescue_crafting_bases: {
          min_ilvl: 82,
          max_rarity: "Rare",
          base_types: bases,
        },
      });

      expect(result.patched_text).toContain("Show # EXILE-MCP RESCUE: Crafting Bases");
      expect(result.patched_text).toContain("Mirrored False");
      expect(result.patched_text).toContain("Corrupted False");
      expect(result.patched_text).toContain("ItemLevel >= 82");
      expect(result.patched_text).toContain("Rarity <= Rare");
      expect(result.patched_text).toContain('BaseType == "Twilight Tiara" "Ancestral Tiara"');
      expect(result.audit?.verdict).toBe("safe");
      expect(result.audit?.hidden_valuables).toHaveLength(0);

      // Verify independent auditLootFilter call agrees
      expect(auditLootFilter({ filter_text: result.patched_text }).verdict).toBe("safe");

      // Verify mirrored/corrupted copies are NOT rescued by the block
      const parsed = parseLootFilter(result.patched_text);
      expect(
        evaluateItemAgainstFilter(parsed, {
          name: "Mirrored Twilight Tiara",
          itemClass: "Helmets",
          baseType: "Twilight Tiara",
          rarity: "Rare",
          itemLevel: 82,
          areaLevel: 82,
          mirrored: true,
        }).action,
      ).toBe("Hide");
      expect(
        evaluateItemAgainstFilter(parsed, {
          name: "Corrupted Twilight Tiara",
          itemClass: "Helmets",
          baseType: "Twilight Tiara",
          rarity: "Rare",
          itemLevel: 82,
          areaLevel: 82,
          corrupted: true,
        }).action,
      ).toBe("Hide");
    });

    it("updates existing crafting-base rescue block in place without duplicating it", () => {
      const initial = patchLootFilter({
        filter_text: BASE_SAFE_FILTER,
        rescue_crafting_bases: {
          min_ilvl: 81,
          max_rarity: "Magic",
          base_types: ["Twilight Tiara"],
        },
        run_audit: false,
      });

      const updated = patchLootFilter({
        filter_text: initial.patched_text,
        rescue_crafting_bases: {
          min_ilvl: 82,
          max_rarity: "Rare",
          base_types: ["Twilight Tiara", "Vile Robe"],
        },
        run_audit: false,
      });

      const matches = updated.patched_text.match(/EXILE-MCP RESCUE: Crafting Bases/g) ?? [];
      expect(matches).toHaveLength(1);
      expect(updated.patched_text).toContain("ItemLevel >= 82");
      expect(updated.patched_text).toContain("Rarity <= Rare");
      expect(updated.patched_text).toContain('BaseType == "Twilight Tiara" "Vile Robe"');
      expect(updated.changes[0]).toContain("Updated crafting-base rescue Show block");
    });
  });

  describe("show_splinters", () => {
    it("converts Hide block targeting 1-3x Breach Splinter into a quiet Show block", () => {
      const filter = [
        "Hide # $type->currency->splinter $tier->low",
        '\tClass == "Stackable Currency"',
        '\tBaseType == "Breach Splinter"',
        "\tStackSize <= 3",
        "\tSetFontSize 20",
        "\tSetTextColor 0 0 0 0",
        "\tPlayAlertSound 1 100",
        "\tMinimapIcon 2 Red Circle",
        "\tPlayEffect Red",
        "",
        "Show # $type->currency->splinter $tier->high",
        '\tClass == "Stackable Currency"',
        '\tBaseType == "Breach Splinter"',
        "\tStackSize >= 4",
        "\tSetFontSize 40",
        "\tPlayAlertSound 2 250",
      ].join("\n");

      const result = patchLootFilter({
        filter_text: filter,
        show_splinters: ["Breach Splinter"],
        run_audit: false,
      });

      expect(result.patched_text).toContain("Show # $type->currency->splinter $tier->low");
      expect(result.patched_text).toContain("StackSize <= 3");
      expect(result.patched_text).toContain("SetFontSize 32");
      expect(result.patched_text).toContain("SetTextColor 210 210 210 255");
      expect(result.patched_text).toContain("DisableDropSound");
      // Loud cues stripped from converted low-stack block
      const lowBlock = result.patched_text.split("Show # $type->currency->splinter $tier->high")[0]!;
      expect(lowBlock).not.toContain("PlayAlertSound");
      expect(lowBlock).not.toContain("MinimapIcon");
      expect(lowBlock).not.toContain("PlayEffect");
      expect(result.changes).toEqual([
        expect.stringContaining('Converted Hide block at line 1 to quiet Show for splinter(s): "Breach Splinter"'),
      ]);

      const parsed = parseLootFilter(result.patched_text);
      expect(
        evaluateItemAgainstFilter(parsed, {
          name: "Breach Splinter",
          itemClass: "Stackable Currency",
          baseType: "Breach Splinter",
          rarity: "Normal",
          itemLevel: 82,
          areaLevel: 82,
          stackSize: 1,
        }).action,
      ).toBe("Show");
      expect(
        evaluateItemAgainstFilter(parsed, {
          name: "Breach Splinter",
          itemClass: "Stackable Currency",
          baseType: "Breach Splinter",
          rarity: "Normal",
          itemLevel: 82,
          areaLevel: 82,
          stackSize: 3,
        }).action,
      ).toBe("Show");
    });

    it("splits a mixed Hide block so only requested splinters become quiet Show", () => {
      const filter = [
        "Hide # $type->currency->splinter $tier->low",
        '\tClass == "Stackable Currency"',
        '\tBaseType == "Breach Splinter" "Scroll of Wisdom"',
        "\tStackSize <= 3",
        "\tSetFontSize 20",
        "\tDisableDropSound",
      ].join("\n");

      const result = patchLootFilter({
        filter_text: filter,
        show_splinters: ["Breach Splinter"],
        run_audit: false,
      });

      const parsed = parseLootFilter(result.patched_text);
      expect(
        evaluateItemAgainstFilter(parsed, {
          name: "Breach Splinter",
          itemClass: "Stackable Currency",
          baseType: "Breach Splinter",
          rarity: "Normal",
          itemLevel: 82,
          areaLevel: 82,
          stackSize: 2,
        }).action,
      ).toBe("Show");
      expect(
        evaluateItemAgainstFilter(parsed, {
          name: "Scroll of Wisdom",
          itemClass: "Stackable Currency",
          baseType: "Scroll of Wisdom",
          rarity: "Normal",
          itemLevel: 82,
          areaLevel: 82,
          stackSize: 1,
        }).action,
      ).toBe("Hide");
      expect(result.changes[0]).toContain("Split splinter(s)");
    });
  });

  describe("general behavior", () => {
    it("omits audit when run_audit is false and preserves CRLF line endings", () => {
      const filter = 'Hide\r\n\tBaseType == "Breach Splinter"\r\n\tStackSize <= 3\r\n';
      const result = patchLootFilter({
        filter_text: filter,
        show_splinters: ["Breach Splinter"],
        run_audit: false,
      });

      expect(result.audit).toBeUndefined();
      expect(result.patched_text).toContain("\r\n");
    });

    it("is idempotent when applied twice with the same options", () => {
      const filter = [
        "# NeverSink header",
        "#Show # $type->unidmagic $tier->m4a",
        "#\tUnidentifiedItemTier >= 4",
        "#\tRarity Magic",
        "#\tSetFontSize 38",
        "",
        "Hide # $type->currency->splinter $tier->low",
        '\tBaseType == "Breach Splinter"',
        "\tStackSize <= 3",
        "\tSetFontSize 22",
        "",
        "Hide # $type->uniques $tier->hideable",
        "\tRarity Unique",
        '\tBaseType == "Gold Ring" "Iron Ring"',
        "\tSetFontSize 25",
      ].join("\n");

      const opts = {
        unhide_basetypes: ["Gold Ring"],
        unhide_unidentified_tiers: [{ rarity: "Magic" as const, min_tier: 4, base_tier: "a" as const }],
        rescue_crafting_bases: { min_ilvl: 82, max_rarity: "Rare" as const, base_types: ["Twilight Tiara"] },
        show_splinters: ["Breach Splinter"],
        run_audit: false,
      };

      const first = patchLootFilter({ filter_text: filter, ...opts });
      const second = patchLootFilter({ filter_text: first.patched_text, ...opts });

      expect(second.patched_text).toBe(first.patched_text);
    });
  });
});
