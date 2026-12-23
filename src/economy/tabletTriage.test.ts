import { describe, expect, it } from "vitest";
import { checkPoe2Copy } from "../knowledge/glossary.js";
import {
  TABLET_ROLL_PROFILES,
  getTabletRollProfile,
  listTabletRollProfiles,
  triagePrecursorTablet,
  type CoreTabletType,
} from "./tabletTriage.js";

const ALL_EIGHT_TYPES: readonly CoreTabletType[] = [
  "ritual",
  "abyss",
  "breach",
  "overseer",
  "expedition",
  "delirium",
  "irradiated",
  "temple",
];

function stripOuterQuotes(regex: string): string {
  return regex.startsWith('"') && regex.endsWith('"') ? regex.slice(1, -1) : regex;
}

describe("TABLET_ROLL_PROFILES", () => {
  it("defines all 8 PoE 2 1.0.0c Precursor Tablet profiles with <= 50-char rollUntilRegex", () => {
    const listed = listTabletRollProfiles();
    expect(listed).toHaveLength(8);

    for (const type of ALL_EIGHT_TYPES) {
      const profile = getTabletRollProfile(type);
      expect(profile, `profile for ${type}`).not.toBeNull();
      expect(TABLET_ROLL_PROFILES[type]).toBe(profile);
      expect(profile!.chaseMods.length).toBeGreaterThanOrEqual(2);
      expect(profile!.synergyCombos.length).toBeGreaterThanOrEqual(1);
      expect(profile!.rollUntilRegex.length).toBeGreaterThan(0);
      expect(
        profile!.rollUntilRegex.length,
        `${type} regex "${profile!.rollUntilRegex}" exceeds 50 chars`,
      ).toBeLessThanOrEqual(50);

      // Must compile as valid case-insensitive JS RegExp
      const inner = stripOuterQuotes(profile!.rollUntilRegex);
      expect(() => new RegExp(inner, "i")).not.toThrow();

      // Player-natural glossary check
      const copyCheck = checkPoe2Copy(`${profile!.displayName}. ${profile!.slamAdvice}`);
      expect(copyCheck.ok, `${type} glossary issues: ${JSON.stringify(copyCheck.issues)}`).toBe(true);
    }

    expect(getTabletRollProfile("unknown")).toBeNull();
  });

  it("matches sample chase mod lines with each profile's rollUntilRegex", () => {
    const samples: Record<CoreTabletType, readonly string[]> = {
      ritual: [
        "Ritual Favours in Map have 62% increased chance to be Omens",
        "Ritual Altars in Map allow rerolling Favours an additional time",
        "Ritual Altars in Map allow rerolling Favours 2 additional times",
        "Favours Rerolled at Ritual Altars in Map have 5% chance to cost no Tribute",
      ],
      abyss: [
        "Abysses in Map have 19% increased chance to lead to an Abyssal Depths",
        "Map contains an additional Abyss",
      ],
      breach: [
        "Breaches in Map have 14% increased Pack Size",
        "Unstable Breaches in Map have 45% increased chance to contain Vruun, Marshal of Xesht",
      ],
      overseer: [
        "18% increased Quantity of Items dropped by Map Bosses",
        "55% increased Rarity of Items dropped by Map Bosses",
        "Map contains 1 additional Azmeri Spirit",
        "Map contains 2 additional Azmeri Spirits",
      ],
      expedition: [
        "Expeditions have +38% Surpassing chance to Duplicate Runic Monsters in Map",
        "Expeditions have +35% Surpassing chance to contain an additional Verisium Remnant",
      ],
      delirium: [
        "Delirium Fog in Map spawns 24% increased Mirror Shards",
        "Delirium Fog in Map spawns 28% increased Fracturing Mirrors",
      ],
      irradiated: [
        "Map is inhabited by 1 additional Rogue Exile",
        "Map has 1 additional random Modifier",
      ],
      temple: [
        "10% chance to gain an additional Crystal from Vaal Beacons in Map",
        "20% chance to add a Vaal Beacon Unique Monster to the Map",
      ],
    };

    for (const type of ALL_EIGHT_TYPES) {
      const re = new RegExp(stripOuterQuotes(TABLET_ROLL_PROFILES[type].rollUntilRegex), "i");
      for (const line of samples[type]) {
        expect(re.test(line), `${type} regex ${re} should match "${line}"`).toBe(true);
      }
    }
  });
});

describe("triagePrecursorTablet", () => {
  it("classifies 4-mod Ritual Omen + Reroll tablet as JACKPOT", () => {
    const raw = [
      "Item Class: Tablets",
      "Rarity: Rare",
      "Omen Shrine",
      "Ritual Tablet",
      "--------",
      "Uses Remaining: 10",
      "Radius: Large",
      "--------",
      "Item Level: 82",
      "--------",
      "Ritual Favours in Map have 68% increased chance to be Omens",
      "Ritual Altars in Map allow rerolling Favours an additional time",
      "Favours Rerolled at Ritual Altars in Map have 6% chance to cost no Tribute",
      "Monsters Sacrificed at Ritual Altars in Map grant 28% increased Tribute",
    ].join("\n");

    const res = triagePrecursorTablet(raw);
    expect(res.bucket).toBe("JACKPOT");
    expect(res.bucketAction).toBe("Price Individually");
    expect(res.tabletType).toBe("ritual");
    expect(res.usesRemaining).toBe(10);
    expect(res.openSlots).toBe(0);
    expect(res.chaseHits.length).toBeGreaterThanOrEqual(3);
    expect(res.synergyLabel).toMatch(/Omen/i);
    expect(res.tradeSearchUrl).toContain("pathofexile.com/trade2");
    expect(checkPoe2Copy(`${res.reason} ${res.nextClick} ${res.heuristicFloorNote}`).ok).toBe(true);
  });

  it("classifies 4-mod Abyss Depths + Extra Abyss tablet as JACKPOT", () => {
    const raw = [
      "Item Class: Tablets",
      "Rarity: Rare",
      "Depths Tear",
      "Abyss Tablet",
      "--------",
      "Uses Remaining: 10",
      "--------",
      "Item Level: 82",
      "--------",
      "Abysses in Map have 19% increased chance to lead to an Abyssal Depths",
      "Map contains an additional Abyss",
      "28% increased chance for Desecrated Currency from Abysses in Map",
      "Abysses in Map spawn 25% increased Monsters",
    ].join("\n");

    const res = triagePrecursorTablet(raw);
    expect(res.bucket).toBe("JACKPOT");
    expect(res.tabletType).toBe("abyss");
    expect(res.chaseHits.length).toBeGreaterThanOrEqual(3);
    expect(res.synergyLabel).toMatch(/Depths/i);
    expect(checkPoe2Copy(`${res.reason} ${res.nextClick} ${res.heuristicFloorNote}`).ok).toBe(true);
  });

  it("classifies 2-mod Magic Ritual Omen tablet with open slots as SLAM", () => {
    const raw = [
      "Item Class: Tablets",
      "Rarity: Magic",
      "Rich Ritual Precursor Tablet of the Omen",
      "--------",
      "Uses Remaining: 10",
      "Radius: Large",
      "--------",
      "Item Level: 82",
      "--------",
      "10% increased Rarity of Items found in Map",
      "Ritual Favours in Map have 64% increased chance to be Omens",
    ].join("\n");

    const res = triagePrecursorTablet(raw);
    expect(res.bucket).toBe("SLAM");
    expect(res.bucketAction).toBe("Slam Open Slot");
    expect(res.tabletType).toBe("ritual");
    expect(res.openSlots).toBe(2);
    expect(res.nextClick).toMatch(/Regal/i);
    expect(res.nextClick).toMatch(/Exalted Orb/i);
    expect(checkPoe2Copy(`${res.reason} ${res.nextClick} ${res.heuristicFloorNote}`).ok).toBe(true);
  });

  it("classifies 2-mod Rare Ritual Omen tablet with open slots as SLAM without regal step", () => {
    const raw = [
      "Item Class: Tablets",
      "Rarity: Rare",
      "Omen Beacon",
      "Ritual Tablet",
      "--------",
      "Uses Remaining: 9",
      "--------",
      "Item Level: 82",
      "--------",
      "Ritual Favours in Map have 58% increased chance to be Omens",
      "25% increased Gold found in Map",
    ].join("\n");

    const res = triagePrecursorTablet(raw);
    expect(res.bucket).toBe("SLAM");
    expect(res.openSlots).toBe(2);
    expect(res.nextClick).not.toMatch(/Regal/i);
    expect(res.nextClick).toMatch(/Exalted Orb/i);
  });

  it("enforces Abyssal Depths >= 18% roll threshold for single-mod SLAM", () => {
    const makeAbyss = (pct: number) =>
      [
        "Item Class: Tablets",
        "Rarity: Magic",
        "Abyss Tablet",
        "--------",
        "Uses Remaining: 10",
        "--------",
        "Item Level: 82",
        "--------",
        `Abysses in Map have ${pct}% increased chance to lead to an Abyssal Depths`,
      ].join("\n");

    expect(triagePrecursorTablet(makeAbyss(19)).bucket).toBe("SLAM");
    expect(triagePrecursorTablet(makeAbyss(12)).bucket).toBe("DUMP");
  });

  it("classifies generic filler tablets as DUMP", () => {
    const raw = [
      "Item Class: Tablets",
      "Rarity: Rare",
      "Dusty Stone",
      "Ritual Tablet",
      "--------",
      "Uses Remaining: 10",
      "--------",
      "Item Level: 82",
      "--------",
      "Revived Monsters from Ritual Altars in Map have 45% increased chance to be Magic",
      "30% increased Gold found in Map",
      "Map has 80% increased chance to contain Shrines",
    ].join("\n");

    const res = triagePrecursorTablet(raw);
    expect(res.bucket).toBe("DUMP");
    expect(res.bucketAction).toBe("Bulk Dump Tab");
    expect(res.chaseHits).toHaveLength(0);
    expect(checkPoe2Copy(`${res.reason} ${res.nextClick} ${res.heuristicFloorNote}`).ok).toBe(true);
  });

  it("classifies 2/10 heavily spent tablets as DUMP even with chase mods", () => {
    const raw = [
      "Item Class: Tablets",
      "Rarity: Rare",
      "Spent Omen",
      "Ritual Tablet",
      "--------",
      "Uses Remaining: 2",
      "--------",
      "Item Level: 82",
      "--------",
      "Ritual Favours in Map have 70% increased chance to be Omens",
      "Ritual Altars in Map allow rerolling Favours an additional time",
      "Favours Rerolled at Ritual Altars in Map have 6% chance to cost no Tribute",
    ].join("\n");

    const res = triagePrecursorTablet(raw);
    expect(res.bucket).toBe("DUMP");
    expect(res.usesRemaining).toBe(2);
    expect(res.reason).toMatch(/2 uses/i);
    expect(checkPoe2Copy(`${res.reason} ${res.nextClick} ${res.heuristicFloorNote}`).ok).toBe(true);
  });

  it("classifies corrupted open-slot or non-tablet items as DUMP safely", () => {
    const corrupted = [
      "Item Class: Tablets",
      "Rarity: Magic",
      "Ritual Tablet",
      "--------",
      "Uses Remaining: 10",
      "--------",
      "Ritual Favours in Map have 65% increased chance to be Omens",
      "--------",
      "Corrupted",
    ].join("\n");

    const cRes = triagePrecursorTablet(corrupted);
    expect(cRes.bucket).toBe("DUMP");
    expect(cRes.openSlots).toBe(0);

    const ring = "Item Class: Rings\nRarity: Rare\nDoom Band\nGold Ring\n--------\n+40% to Fire Resistance";
    const rRes = triagePrecursorTablet(ring);
    expect(rRes.bucket).toBe("DUMP");
    expect(rRes.tabletType).toBeNull();
  });
});
