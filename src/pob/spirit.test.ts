import { describe, expect, it } from "vitest";
import { parsePobBuild, type ParsedPobBuild } from "./parser.js";
import { solveSpiritKnapsack } from "./spirit.js";

describe("solveSpiritKnapsack over-reserved builds", () => {
  it("accounts for spirit_deficit in next_breakpoint calculations", () => {
    const res = solveSpiritKnapsack({
      maxSpirit: 100,
      reservedSpirit: 130,
      skills: [
        {
          name: "Ghost Dance",
          cost: 30,
          dpsValue: 0,
          ehpValue: 26,
          category: "aura",
        },
      ],
    });

    expect(res.spirit_deficit).toBe(30);
    expect(res.next_breakpoint).not.toBeNull();
    expect(res.next_breakpoint?.additional_spirit_needed).toBe(60);
    expect(res.next_breakpoint?.spirit_needed_total).toBe(160);
  });
});

function makeBuild(overrides: Partial<ParsedPobBuild> = {}): ParsedPobBuild {
  return {
    className: "Ranger",
    ascendancy: "Deadeye",
    level: 92,
    mainSkill: "Lightning Arrow",
    stats: { Spirit: 150, SpiritUnreserved: 9 },
    config: {},
    items: [],
    skillGroups: [],
    passiveNodeIds: [],
    ...overrides,
  };
}

describe("solveSpiritKnapsack weapon-set awareness", () => {
  it("(a) separates WS1-only Wind Dancer (30) and WS2-only Berserk (30) + Scavenged Plating (30) on 150 Spirit", () => {
    const xml = `<PathOfBuilding2>
      <Build className="Ranger" ascendClassName="Deadeye" level="92">
        <PlayerStat stat="Spirit" value="150"/>
        <PlayerStat stat="SpiritUnreserved" value="9"/>
      </Build>
      <Items activeItemSet="1" weaponSet="1">
        <ItemSet id="1" weaponSet="1"/>
      </Items>
      <Skills>
        <Skill enabled="true" set1="true" set2="false">
          <Gem nameSpec="Wind Dancer" level="20" enabled="true"/>
        </Skill>
        <Skill enabled="true" set1="false" set2="true">
          <Gem nameSpec="Berserk" level="20" enabled="true"/>
        </Skill>
        <Skill enabled="true" set1="false" set2="true">
          <Gem nameSpec="Scavenged Plating" level="20" enabled="true"/>
        </Skill>
      </Skills>
    </PathOfBuilding2>`;

    const ws1Build = parsePobBuild(xml);
    const res1 = solveSpiritKnapsack({ build: ws1Build });

    expect(res1.max_spirit).toBe(150);
    expect(res1.currently_reserved_spirit).toBe(30);
    expect(res1.currently_free_spirit).toBe(120);
    expect(res1.equipped_spirit_gems).toEqual(["Wind Dancer"]);
    expect(res1.used_spirit).toBeLessThanOrEqual(150);
    expect(res1.free_spirit).toBe(150 - res1.used_spirit);
    expect(res1.warnings).toBeUndefined();
    expect(res1.notes?.some((n) => /141/.test(n) && /Weapon Set 1/.test(n))).toBe(true);
    expect(res1.per_weapon_set).toEqual({
      active_weapon_set: 1,
      weapon_sets: {
        "1": {
          reserved_spirit: 30,
          free_spirit: 120,
          equipped_spirit_gems: ["Wind Dancer"],
        },
        "2": {
          reserved_spirit: 60,
          free_spirit: 90,
          equipped_spirit_gems: ["Berserk", "Scavenged Plating"],
        },
      },
    });

    const ws2Res = solveSpiritKnapsack({ build: { ...ws1Build, activeWeaponSet: 2 } });
    expect(ws2Res.currently_reserved_spirit).toBe(60);
    expect(ws2Res.currently_free_spirit).toBe(90);
    expect(ws2Res.equipped_spirit_gems).toEqual(["Berserk", "Scavenged Plating"]);
    expect(ws2Res.per_weapon_set?.active_weapon_set).toBe(2);
    expect(ws2Res.per_weapon_set?.weapon_sets["1"]).toEqual({
      reserved_spirit: 30,
      free_spirit: 120,
      equipped_spirit_gems: ["Wind Dancer"],
    });
    expect(ws2Res.per_weapon_set?.weapon_sets["2"]).toEqual({
      reserved_spirit: 60,
      free_spirit: 90,
      equipped_spirit_gems: ["Berserk", "Scavenged Plating"],
    });
  });

  it("(b) counts shared Spirit gems on both sets and warns when mixed with WS-bound reservations", () => {
    const build = makeBuild({
      activeWeaponSet: 1,
      skillGroups: [
        {
          label: "Wind Dancer",
          enabled: true,
          weaponSets: [1],
          gems: [{ name: "Wind Dancer", level: 20, quality: 0, enabled: true, isSupport: false }],
        },
        {
          label: "Scavenged Plating",
          enabled: true,
          weaponSets: [2],
          gems: [{ name: "Scavenged Plating", level: 20, quality: 0, enabled: true, isSupport: false }],
        },
        {
          label: "Berserk",
          enabled: true,
          weaponSets: [1, 2, 3], // PoB2 default un-split flags
          gems: [{ name: "Berserk", level: 20, quality: 0, enabled: true, isSupport: false }],
        },
      ],
    });

    const res = solveSpiritKnapsack({ build });
    expect(res.currently_reserved_spirit).toBe(60);
    expect(res.currently_free_spirit).toBe(90);
    expect(res.equipped_spirit_gems).toEqual(["Wind Dancer", "Berserk"]);
    expect(res.per_weapon_set).toEqual({
      active_weapon_set: 1,
      weapon_sets: {
        "1": {
          reserved_spirit: 60,
          free_spirit: 90,
          equipped_spirit_gems: ["Wind Dancer", "Berserk"],
        },
        "2": {
          reserved_spirit: 60,
          free_spirit: 90,
          equipped_spirit_gems: ["Scavenged Plating", "Berserk"],
        },
      },
    });
    expect(res.warnings).toHaveLength(1);
    expect(res.warnings?.[0]).toMatch(/WS1 \+ WS2/);
    expect(res.warnings?.[0]).toMatch(/Berserk/);
  });

  it("(c) stays backwards-compatible when Spirit gems have unset or identical weaponSets", () => {
    const unsetBuild = makeBuild({
      activeWeaponSet: undefined,
      stats: { Spirit: 150, SpiritUnreserved: 9 },
      skillGroups: [
        {
          label: "Wind Dancer",
          enabled: true,
          gems: [{ name: "Wind Dancer", level: 20, quality: 0, enabled: true, isSupport: false }],
        },
        {
          label: "Berserk",
          enabled: true,
          gems: [{ name: "Berserk", level: 20, quality: 0, enabled: true, isSupport: false }],
        },
      ],
    });

    const unsetRes = solveSpiritKnapsack({ build: unsetBuild });
    expect(unsetRes.currently_reserved_spirit).toBe(141);
    expect(unsetRes.currently_free_spirit).toBe(9);
    expect(unsetRes.equipped_spirit_gems).toEqual(["Wind Dancer", "Berserk"]);
    expect(unsetRes.per_weapon_set).toBeUndefined();
    expect(unsetRes.warnings).toBeUndefined();

    const activeWsBuild = makeBuild({
      activeWeaponSet: 1,
      stats: { Spirit: 150, SpiritUnreserved: 9 },
      skillGroups: unsetBuild.skillGroups,
    });
    const activeWsRes = solveSpiritKnapsack({ build: activeWsBuild });
    expect(activeWsRes.currently_reserved_spirit).toBe(141);
    expect(activeWsRes.currently_free_spirit).toBe(9);
    expect(activeWsRes.per_weapon_set).toEqual({
      active_weapon_set: 1,
      weapon_sets: {
        "1": {
          reserved_spirit: 141,
          free_spirit: 9,
          equipped_spirit_gems: ["Wind Dancer", "Berserk"],
        },
        "2": {
          reserved_spirit: 141,
          free_spirit: 9,
          equipped_spirit_gems: ["Wind Dancer", "Berserk"],
        },
      },
    });
    expect(activeWsRes.warnings).toBeUndefined();
  });

  it("includes WS3 when referenced, ignores disabled/duplicate gems, tracks per-WS spirit_deficit, and respects reservedSpirit override", () => {
    const build = makeBuild({
      stats: { Spirit: 50, SpiritUnreserved: 0 },
      activeWeaponSet: 1,
      skillGroups: [
        {
          label: "Wind Dancer",
          enabled: true,
          weaponSets: [1],
          gems: [{ name: "Wind Dancer", level: 20, quality: 0, enabled: true, isSupport: false }],
        },
        {
          label: "Wind Dancer duplicate",
          enabled: true,
          weaponSets: [1],
          gems: [{ name: "Wind Dancer", level: 19, quality: 0, enabled: true, isSupport: false }],
        },
        {
          label: "Berserk + Plating",
          enabled: true,
          weaponSets: [2],
          gems: [
            { name: "Berserk", level: 20, quality: 0, enabled: true, isSupport: false },
            { name: "Scavenged Plating", level: 20, quality: 0, enabled: true, isSupport: false },
            { name: "Ghost Dance", level: 20, quality: 0, enabled: false, isSupport: false },
          ],
        },
        {
          label: "Disabled WS2 aura",
          enabled: false,
          weaponSets: [2],
          gems: [{ name: "Time of Need", level: 20, quality: 0, enabled: true, isSupport: false }],
        },
        {
          label: "WS3 Arctic Armour",
          enabled: true,
          weaponSets: [3],
          gems: [{ name: "Arctic Armour", level: 20, quality: 0, enabled: true, isSupport: false }],
        },
      ],
    });

    const res = solveSpiritKnapsack({ build });
    expect(res.currently_reserved_spirit).toBe(30);
    expect(res.currently_free_spirit).toBe(20);
    expect(res.spirit_deficit).toBeUndefined();
    expect(res.per_weapon_set).toEqual({
      active_weapon_set: 1,
      weapon_sets: {
        "1": { reserved_spirit: 30, free_spirit: 20, equipped_spirit_gems: ["Wind Dancer"] },
        "2": {
          reserved_spirit: 50,
          free_spirit: 0,
          spirit_deficit: 10,
          equipped_spirit_gems: ["Berserk", "Scavenged Plating"],
        },
        "3": { reserved_spirit: 30, free_spirit: 20, equipped_spirit_gems: ["Arctic Armour"] },
      },
    });

    const overrideRes = solveSpiritKnapsack({ build, reservedSpirit: 40 });
    expect(overrideRes.currently_reserved_spirit).toBe(40);
    expect(overrideRes.currently_free_spirit).toBe(10);
  });

  it("does not emit false shared-gem warnings when separate WS1 and WS2 copies exist, and notes uncataloged Spirit gems", () => {
    const build = makeBuild({
      activeWeaponSet: 1,
      stats: { Spirit: 150, SpiritUnreserved: 90 },
      skillGroups: [
        {
          label: "Wind Dancer WS1",
          enabled: true,
          weaponSets: [1],
          gems: [{ name: "Wind Dancer", level: 20, quality: 0, enabled: true, isSupport: false }],
        },
        {
          label: "Wind Dancer WS2",
          enabled: true,
          weaponSets: [2],
          gems: [{ name: "Wind Dancer", level: 20, quality: 0, enabled: true, isSupport: false }],
        },
        {
          label: "Barkskin WS2",
          enabled: true,
          weaponSets: [2],
          gems: [{ name: "Barkskin", level: 20, quality: 0, enabled: true, isSupport: false }],
        },
      ],
    });

    const res = solveSpiritKnapsack({ build });
    expect(res.warnings).toBeUndefined();
    expect(res.per_weapon_set?.weapon_sets["1"]?.equipped_spirit_gems).toEqual(["Wind Dancer"]);
    expect(res.per_weapon_set?.weapon_sets["2"]?.equipped_spirit_gems).toEqual(["Wind Dancer", "Barkskin"]);
    expect(res.notes?.some((n) => /Barkskin/.test(n))).toBe(true);
  });
});
