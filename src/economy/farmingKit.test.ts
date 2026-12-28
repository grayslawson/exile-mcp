import { describe, expect, it } from "vitest";
import { WAYSTONE_MODS } from "../data/waystone-mods.js";
import { checkPoe2Copy } from "../knowledge/glossary.js";
import { compilePoe2Regex } from "../regex/compiler.js";
import { buildTrade2SearchUrl } from "../trade/url.js";
import {
  generateFarmingKit,
  type FarmingKitPresetId,
} from "./farmingKit.js";

const ALL_PRESETS: readonly FarmingKitPresetId[] = [
  "abyss_low",
  "abyss_mid",
  "abyss_high",
  "breach",
  "ritual",
  "delirium",
];

function decodeTrade2Payload(url: string): {
  query: {
    name?: string;
    type?: string;
    stats: Array<{ type: string; filters: Array<{ id: string; value?: Record<string, unknown> }> }>;
    filters: Record<string, { filters: Record<string, unknown> }>;
  };
} {
  const parsed = new URL(url);
  const q = parsed.searchParams.get("q");
  expect(q).toBeTruthy();
  return JSON.parse(q!);
}

describe("generateFarmingKit", () => {
  it("generates complete, deterministic, glossary-clean kits for all 6 built-in presets", () => {
    for (const preset of ALL_PRESETS) {
      const kit = generateFarmingKit({ strategy: preset });
      expect(kit.preset).toBe(preset);
      expect(kit.league).toBe("Conquerors of Wraeclast");
      expect(kit.title.length).toBeGreaterThan(0);
      expect(kit.master.length).toBeGreaterThan(0);
      expect(kit.biomes.length).toBeGreaterThan(0);
      expect(kit.atlas_notes.length).toBeGreaterThan(0);
      expect(kit.tablet_notes.length).toBeGreaterThan(0);
      expect(kit.checklist.length).toBeGreaterThan(0);

      // URLs are valid Trade2 search links for the league
      expect(kit.tablet_trade_url).toContain(
        "https://www.pathofexile.com/trade2/search/poe2/Conquerors%20of%20Wraeclast?q=",
      );
      expect(kit.waystone_trade_url).toContain(
        "https://www.pathofexile.com/trade2/search/poe2/Conquerors%20of%20Wraeclast?q=",
      );

      // Waystone Trade2 payload has tier 16, monster rarity 30, 6 mods, corrupted, and 3 hazard exclusions
      const waystonePayload = decodeTrade2Payload(kit.waystone_trade_url);
      expect(waystonePayload.query.filters.type_filters?.filters).toMatchObject({
        category: { option: "map.waystone" },
      });
      expect(waystonePayload.query.filters.map_filters?.filters).toEqual({
        map_tier: { min: 16 },
        map_rare_monsters: { min: 30 },
      });
      expect(waystonePayload.query.filters.misc_filters?.filters).toEqual({
        corrupted: { option: "true" },
      });
      expect(waystonePayload.query.stats).toEqual([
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

      // Waystone regex respects 50-char limit and matches the verified compiler output with 0 FP
      expect(kit.waystone_regex.length).toBeGreaterThan(0);
      expect(kit.waystone_regex.length).toBeLessThanOrEqual(50);
      const regexCheck = compilePoe2Regex({
        domain: "waystone",
        exclude: ["temp chains", "enfeeble", "monster ailment threshold"],
        min_tier: 16,
        corrupted: true,
        max_chars: 50,
      });
      expect(kit.waystone_regex).toBe(regexCheck.regex);
      expect(regexCheck.false_positives).toBe(0);
      expect(regexCheck.within_client_limit).toBe(true);

      // Every player-facing string passes the PoE2 glossary copy checker
      const allCopy = [
        kit.title,
        kit.master,
        ...kit.biomes,
        ...kit.atlas_notes,
        ...kit.tablet_notes,
        ...kit.checklist,
      ].join("\n");
      const copyCheck = checkPoe2Copy(allCopy);
      expect(copyCheck, `glossary issues in ${preset}: ${JSON.stringify(copyCheck.issues)}`).toEqual({
        ok: true,
        issues: [],
      });

      // Deterministic across repeated calls
      expect(generateFarmingKit({ strategy: preset })).toEqual(kit);
    }
  });

  it("builds exact Trade2 tablet URLs with 0 unresolved stats for abyss_low, abyss_mid, and abyss_high", () => {
    const low = generateFarmingKit({ strategy: "abyss_low" });
    expect(low.master).toBe("Doryani");
    expect(low.biomes).toEqual(["Desert", "Forest", "Grass"]);
    expect(decodeTrade2Payload(low.tablet_trade_url).query).toMatchObject({
      type: "Abyss Tablet",
      stats: [
        {
          type: "and",
          filters: [{ id: "explicit.stat_2722831300", value: { min: 18 } }],
        },
      ],
    });
    const lowCheck = buildTrade2SearchUrl({
      base_type: "Abyss Tablet",
      stats: [{ text: "abyssal depths", min: 18 }],
    });
    expect(lowCheck.unresolved_stats ?? []).toEqual([]);
    expect(lowCheck.warnings ?? []).toEqual([]);
    expect(low.tablet_trade_url).toBe(lowCheck.url);

    const mid = generateFarmingKit({ strategy: "abyss_mid" });
    expect(mid.master).toBe("Jado");
    expect(mid.biomes).toEqual(["Cleansed Areas"]);
    expect(mid.tablet_trade_url).toBe(lowCheck.url);

    const high = generateFarmingKit({ strategy: "abyss_high" });
    expect(high.master).toBe("Hilda");
    expect(high.biomes).toEqual(["Cities"]);
    const highCheck = buildTrade2SearchUrl({ unique_name: "Unforeseen Consequences" });
    expect(highCheck.unresolved_stats ?? []).toEqual([]);
    expect(highCheck.warnings ?? []).toEqual([]);
    expect(high.tablet_trade_url).toBe(highCheck.url);
    expect(decodeTrade2Payload(high.tablet_trade_url).query.name).toBe("Unforeseen Consequences");
  });

  it("resolves freeform strategy aliases cleanly", () => {
    expect(generateFarmingKit({ strategy: "abyss low" }).preset).toBe("abyss_low");
    expect(generateFarmingKit({ strategy: "ulaman" }).preset).toBe("abyss_low");
    expect(generateFarmingKit({ strategy: "depths" }).preset).toBe("abyss_low");
    expect(generateFarmingKit({ strategy: "Cleansed" }).preset).toBe("abyss_mid");
    expect(generateFarmingKit({ strategy: "Unforeseen Consequences" }).preset).toBe("abyss_high");
    expect(generateFarmingKit({ strategy: "hilda" }).preset).toBe("abyss_high");
    expect(generateFarmingKit({ strategy: "xesht" }).preset).toBe("breach");
    expect(generateFarmingKit({ strategy: "audience with the king" }).preset).toBe("ritual");
    expect(generateFarmingKit({ strategy: "simulacrum" }).preset).toBe("delirium");
  });

  it("applies custom league, hazard exclusions, waystone tier, rarity, mod count, and uncorrupted flag", () => {
    const custom = generateFarmingKit({
      strategy: "breach",
      league: "standard",
      avoid_hazards: ["temp chains", "enfeeble"],
      min_waystone_tier: 15,
      min_monster_rarity: 0,
      min_modifiers: 4,
      corrupted_waystones: false,
    });

    expect(custom.league).toBe("Standard");
    expect(custom.waystone_trade_url).toContain("/poe2/Standard?q=");

    const payload = decodeTrade2Payload(custom.waystone_trade_url);
    expect(payload.query.filters.map_filters?.filters).toEqual({
      map_tier: { min: 15 },
    });
    expect(payload.query.filters.misc_filters?.filters).toEqual({
      corrupted: { option: "false" },
    });
    expect(payload.query.stats).toEqual([
      {
        type: "and",
        filters: [{ id: "pseudo.pseudo_number_of_affix_mods", value: { min: 4 } }],
      },
      {
        type: "not",
        filters: [
          { id: "explicit.stat_1629357380" },
          { id: "explicit.stat_2029171424" },
        ],
      },
    ]);

    expect(custom.waystone_regex.length).toBeLessThanOrEqual(50);
    expect(custom.waystone_regex).toContain("!corr");
  });

  it("throws a helpful error on unknown strategies", () => {
    expect(() => generateFarmingKit({ strategy: "totally_unknown_strat" })).toThrow(
      /Unknown farming kit strategy/,
    );
  });

  it("attaches the Conquerors 1.0 block: 16 Castle Waystone tiers marked unconfirmed plus Stronghold Supplies priority", () => {
    const kit = generateFarmingKit({ strategy: "abyss_high" });
    const c = kit.conquerors;
    expect(c.castle_waystone_reward_scaling).toBe("unconfirmed");
    expect(c.castle_waystone_disclosure).toMatch(/unconfirmed/i);
    expect(c.castle_waystone_tiers).toHaveLength(16);
    expect(c.castle_waystone_tiers[0]).toMatchObject({ tier: 1, monster_level: 65 });
    expect(c.castle_waystone_tiers[15]).toMatchObject({ tier: 16, monster_level: 80 });
    for (const row of c.castle_waystone_tiers) {
      expect(row.monster_level).toBe(64 + row.tier);
      expect(row.confirmed_effect).not.toMatch(/multiplier/i);
    }
    expect(c.stronghold_supplies_priority.length).toBeGreaterThanOrEqual(5);
    expect(c.stronghold_supplies_priority[0]).toMatch(/^1\. /);
    for (const line of c.stronghold_supplies_priority) {
      expect(checkPoe2Copy(line).issues).toEqual([]);
    }
    // The block is identical across presets: it is Conquerors context, not preset-specific.
    expect(generateFarmingKit({ strategy: "ritual" }).conquerors).toEqual(c);
  });

  it("verifies zero unresolved stats for waystone Trade2 queries produced with default hazards", () => {
    const check = buildTrade2SearchUrl({
      category: "map.waystone",
      min_waystone_tier: 16,
      min_monster_rarity: 30,
      min_modifiers: 6,
      corrupted: true,
      exclude_stats: ["temp chains", "enfeeble", "monster ailment threshold"],
    });
    expect(check.unresolved_stats ?? []).toEqual([]);
    expect(check.warnings ?? []).toEqual([]);
    expect(generateFarmingKit({ strategy: "abyss_low" }).waystone_trade_url).toBe(check.url);
  });

  it("uses exclusion-first regex compilation for 4-6 avoid_hazards and guards bounds", () => {
    const sixHazards = [
      "temp chains",
      "enfeeble",
      "monster ailment threshold",
      "ele pen",
      "less recovery",
      "extra chaos",
    ];
    const kit6 = generateFarmingKit({
      strategy: "breach",
      avoid_hazards: sixHazards,
      min_waystone_tier: 16,
      corrupted_waystones: true,
    });
    expect(kit6.waystone_regex.length).toBeGreaterThan(0);
    expect(kit6.waystone_regex.length).toBeLessThanOrEqual(50);
    // All 6 hazard tokens fit alongside tier/corrupted inside 50 chars
    expect(kit6.waystone_regex).toContain("emp");
    expect(kit6.waystone_regex).toContain("eble");
    expect(kit6.waystone_regex).toContain("hre");
    expect(kit6.waystone_regex).toContain("ates");
    expect(kit6.waystone_regex).toContain("f l");
    expect(kit6.waystone_regex).toContain("a ch");

    // When 10 hazards exceed 50 chars with tier+corrupted, optional tier/corrupted tokens drop before hazards
    const tenHazards = WAYSTONE_MODS.slice(0, 10).map((m) => m.id);
    const kit10 = generateFarmingKit({
      strategy: "breach",
      avoid_hazards: tenHazards,
      min_waystone_tier: 16,
      corrupted_waystones: true,
    });
    expect(kit10.waystone_regex.length).toBeLessThanOrEqual(50);
    const withFilters = compilePoe2Regex({
      domain: "waystone",
      exclude: tenHazards,
      min_tier: 16,
      corrupted: true,
      poe2_re_compatible: true,
      optimize_tokens: true,
      max_chars: 50,
    });
    expect(withFilters.omitted_clauses.length).toBeGreaterThan(0);
    const exclOnly = compilePoe2Regex({
      domain: "waystone",
      exclude: tenHazards,
      poe2_re_compatible: true,
      optimize_tokens: true,
      max_chars: 50,
    });
    expect(exclOnly.omitted_clauses).toEqual([]);
    expect(exclOnly.false_positives).toBe(0);
    // Dropping optional `corr` lets all 10 hazards + tier 16 fit inside 50 chars with 0 omissions
    expect(kit10.waystone_regex).not.toContain("corr");
    expect(kit10.waystone_regex).toContain("er 16\\)");
    expect(kit10.waystone_regex).toContain(exclOnly.regex);
    expect(kit10.waystone_regex.length).toBeLessThanOrEqual(50);

    const fourHazards = ["temp chains", "enfeeble", "ele pen", "less recovery"];
    const kit4 = generateFarmingKit({
      strategy: "ritual",
      avoid_hazards: fourHazards,
      min_waystone_tier: 15,
      corrupted_waystones: true,
    });
    expect(kit4.waystone_regex.length).toBeLessThanOrEqual(50);
    expect(kit4.waystone_regex).not.toContain('!"');
    expect(kit4.waystone_regex).toContain("emp");
    expect(kit4.waystone_regex).toContain("eble");
    expect(kit4.waystone_regex).toContain("ates");
    expect(kit4.waystone_regex).toContain("f l");

    const noHazards = generateFarmingKit({
      strategy: "delirium",
      avoid_hazards: [],
      min_waystone_tier: 15,
      corrupted_waystones: true,
    });
    expect(noHazards.waystone_regex.length).toBeLessThanOrEqual(50);
    const noHazardsPayload = decodeTrade2Payload(noHazards.waystone_trade_url);
    expect(noHazardsPayload.query.stats.some((s) => s.type === "not")).toBe(false);

    const negRarity = generateFarmingKit({
      strategy: "breach",
      min_monster_rarity: -5,
    });
    const negRarityPayload = decodeTrade2Payload(negRarity.waystone_trade_url);
    expect(negRarityPayload.query.filters.map_filters?.filters).toEqual({
      map_tier: { min: 16 },
    });

    const nanTier = generateFarmingKit({ strategy: "breach", min_waystone_tier: Number.NaN });
    expect(decodeTrade2Payload(nanTier.waystone_trade_url).query.filters.map_filters?.filters).toMatchObject({
      map_tier: { min: 16 },
    });

    const zeroTier = generateFarmingKit({ strategy: "breach", min_waystone_tier: 0 });
    expect(decodeTrade2Payload(zeroTier.waystone_trade_url).query.filters.map_filters?.filters).toMatchObject({
      map_tier: { min: 1 },
    });

    const highTier = generateFarmingKit({ strategy: "breach", min_waystone_tier: 99 });
    expect(decodeTrade2Payload(highTier.waystone_trade_url).query.filters.map_filters?.filters).toMatchObject({
      map_tier: { min: 16 },
    });
  });
});
