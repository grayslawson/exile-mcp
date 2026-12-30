import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  diffBuildAgainstPeers,
  diffParsedBuildAgainstPeers,
  type PeerDiffResult,
} from "./peerDiff.js";
import { encodeXmlToPobCode, type ParsedPobBuild } from "./parser.js";
import { WISDOM_OF_THE_MAJI_NODE_ID } from "./runes.js";

// Verified PoE2 1.0 passive node IDs from data/tree-1.0.json.gz
const NODE_GIANTS_BLOOD = 32349; // Keystone
const NODE_IRON_REFLEXES = 28492; // Keystone
const NODE_MANIFOLD_MASTER = 50042; // Ascendancy notable (Master at Arms)
const NODE_KARUI_ARTEFACTS = 49874; // Ascendancy master choice (Master at Arms)
const NODE_MARAKETH_ARTEFACTS = 37; // Ascendancy master choice (Master at Arms)
const NODE_JEWEL_SOCKET_1 = 20785; // Jewel Socket
const NODE_JEWEL_SOCKET_2 = 2491; // Jewel Socket
const NODE_PROLONGED_ASSAULT = 19442; // Notable (Skill Effect Duration)
const NODE_PROTRACTION = 54998; // Notable (Skill Effect Duration)
const NODE_BOLSTERING_PRESENCE = 64299; // Notable (Aura Skills - dead on Sandblast)
const NODE_SMALL_SHOCK = 4; // Small passive
const NODE_SMALL_BLIND = 60; // Small passive
const NODE_SMALL_FREEZE = 65; // Small passive
const NODE_ASC_SMALL_ARM_EV = 1276; // Small ascendancy travel (Master at Arms)

function makeParsedBuild(overrides: Partial<ParsedPobBuild> = {}): ParsedPobBuild {
  return {
    className: "Duelist",
    ascendancy: "Master at Arms",
    level: 95,
    mainSkill: "Sandblast",
    mainSkillGroup: 0,
    treeVersion: "1_0",
    stats: {
      Life: 2400,
      EnergyShield: 0,
      Armour: 14000,
      Evasion: 0,
      PhysicalMaximumHitTaken: 8500,
      TotalEHP: 42000,
      CombinedDPS: 1_200_000,
      CritChance: 52,
      CritMultiplier: 340,
      Spirit: 160,
    },
    config: {},
    items: [
      {
        slot: "Weapon 1",
        name: "Brimstone Edge",
        base: "Vampiric Sand Disks",
        rarity: "rare",
        raw: [
          "Rarity: RARE",
          "Brimstone Edge",
          "Vampiric Sand Disks",
          "Sockets: S S",
          "Rune: Astrid's Creativity",
          "Implicits: 1",
          "Can have 1 additional Crafted Modifier",
          "180% increased Physical Damage",
          "+3 to Level of all Melee Skills",
        ].join("\n"),
        sockets: 2,
        runes: ["Astrid's Creativity"],
        implicits: ["Can have 1 additional Crafted Modifier"],
        explicits: ["180% increased Physical Damage", "+3 to Level of all Melee Skills"],
        isSwap: false,
      },
      {
        slot: "Weapon 2",
        name: "Iron Bastion",
        base: "Tower Shield",
        rarity: "rare",
        raw: "",
        implicits: [],
        explicits: ["+120 to maximum Life", "150% increased Armour"],
        isSwap: false,
      },
      {
        slot: "Body Armour",
        name: "Dread Plate",
        base: "Ornate Plate",
        rarity: "rare",
        raw: "",
        implicits: [],
        explicits: ["+110 to maximum Life", "+38% to Fire Resistance", "180% increased Armour"],
        isSwap: false,
      },
      {
        slot: "Boots",
        name: "Gale Greaves",
        base: "Steel Greaves",
        rarity: "rare",
        raw: "",
        implicits: [],
        explicits: ["30% increased Movement Speed", "+85 to maximum Life", "18% increased Rarity of Items found"],
        isSwap: false,
      },
      {
        slot: "Ring 1",
        name: "Eagle Loop",
        base: "Gold Ring",
        rarity: "rare",
        raw: "",
        implicits: ["12% increased Rarity of Items found"],
        explicits: ["+70 to maximum Life", "+35% to Cold Resistance"],
        isSwap: false,
      },
      {
        slot: "Flask 1",
        name: "Ultimate Life Flask",
        base: "Ultimate Life Flask",
        rarity: "magic",
        raw: "",
        implicits: [],
        explicits: ["60% increased Amount Recovered"],
        isSwap: false,
      },
    ],
    jewels: [],
    skillGroups: [
      {
        label: "Sandblast",
        enabled: true,
        gems: [
          { name: "Sandblast", level: 20, quality: 20, enabled: true, isSupport: false },
          { name: "Concentrated Area", level: 20, quality: 20, enabled: true, isSupport: true },
          { name: "Rage III", level: 20, quality: 0, enabled: true, isSupport: true },
        ],
      },
      {
        label: "Eviscerate",
        enabled: true,
        gems: [
          { name: "Eviscerate", level: 20, quality: 20, enabled: true, isSupport: false },
          { name: "Rapid Attacks II", level: 20, quality: 0, enabled: true, isSupport: true },
        ],
      },
      {
        label: "Berserk",
        enabled: true,
        // Enabled on all sets instead of WS2-only
        gems: [{ name: "Berserk", level: 20, quality: 20, enabled: true, isSupport: false }],
      },
      {
        label: "Default Attack",
        enabled: true,
        source: "Default Attack",
        gems: [{ name: "Default Attack", level: 1, quality: 0, enabled: true, isSupport: false }],
      },
    ],
    passiveNodeIds: [
      NODE_GIANTS_BLOOD,
      NODE_MANIFOLD_MASTER,
      NODE_MARAKETH_ARTEFACTS,
      NODE_ASC_SMALL_ARM_EV,
      NODE_BOLSTERING_PRESENCE,
      NODE_SMALL_SHOCK,
      NODE_SMALL_BLIND,
    ],
    weaponSet1NodeIds: [NODE_SMALL_SHOCK],
    weaponSet2NodeIds: [NODE_SMALL_BLIND],
    ...overrides,
  };
}

function makePeerSandblastBuild(opts: {
  life: number;
  armour: number;
  physMaxHit: number;
  ehp: number;
  dps: number;
  critChance: number;
  critMult: number;
  spirit: number;
  rarity: number;
  hasProtraction?: boolean;
  hasProlongedDurationII?: boolean;
  hasTimeOfNeed?: boolean;
  hasScavengedPlating?: boolean;
  hasInfernalCry?: boolean;
  hasSvalinn?: boolean;
  hasBondedLine?: boolean;
  hasRemovedSupport?: boolean;
}): ParsedPobBuild {
  const skillGroups: ParsedPobBuild["skillGroups"] = [
    {
      label: "Sandblast",
      enabled: true,
      gems: [
        { name: "Sandblast", level: 20, quality: 20, enabled: true, isSupport: false },
        { name: "Concentrated Area", level: 20, quality: 20, enabled: true, isSupport: true },
        ...(opts.hasProlongedDurationII !== false
          ? [{ name: "Prolonged Duration II", level: 20, quality: 20, enabled: true, isSupport: true }]
          : []),
        ...(opts.hasRemovedSupport
          ? [{ name: "Volatility", level: 20, quality: 0, enabled: true, isSupport: true }]
          : []),
      ],
    },
    {
      label: "Eviscerate",
      enabled: true,
      gems: [
        { name: "Eviscerate", level: 20, quality: 20, enabled: true, isSupport: false },
        { name: "Rapid Attacks II", level: 20, quality: 0, enabled: true, isSupport: true },
      ],
    },
    {
      label: "Berserk",
      enabled: true,
      weaponSets: [2],
      gems: [{ name: "Berserk", level: 20, quality: 20, enabled: true, isSupport: false }],
    },
  ];

  if (opts.hasTimeOfNeed !== false) {
    skillGroups.push({
      label: "Time of Need",
      enabled: true,
      weaponSets: [1],
      gems: [
        { name: "Time of Need", level: 20, quality: 0, enabled: true, isSupport: false },
        { name: "Fast Forward", level: 20, quality: 0, enabled: true, isSupport: true },
      ],
    });
  }
  if (opts.hasScavengedPlating !== false) {
    skillGroups.push({
      label: "Scavenged Plating",
      enabled: true,
      weaponSets: [2],
      gems: [{ name: "Scavenged Plating", level: 20, quality: 0, enabled: true, isSupport: false }],
    });
  }
  if (opts.hasInfernalCry !== false) {
    skillGroups.push({
      label: "Infernal Cry",
      enabled: true,
      weaponSets: [3],
      gems: [{ name: "Infernal Cry", level: 20, quality: 0, enabled: true, isSupport: false }],
    });
  }

  const passiveNodeIds = [
    NODE_GIANTS_BLOOD,
    NODE_IRON_REFLEXES,
    NODE_MANIFOLD_MASTER,
    NODE_KARUI_ARTEFACTS,
    NODE_MARAKETH_ARTEFACTS,
    NODE_ASC_SMALL_ARM_EV,
    NODE_JEWEL_SOCKET_1,
    NODE_JEWEL_SOCKET_2,
    NODE_PROLONGED_ASSAULT,
    NODE_SMALL_SHOCK,
    NODE_SMALL_BLIND,
    NODE_SMALL_FREEZE,
    ...(opts.hasProtraction !== false ? [NODE_PROTRACTION] : []),
  ];

  const items: ParsedPobBuild["items"] = [
    {
      slot: "Weapon 1",
      name: "Dune Ripper",
      base: "Vampiric Sand Disks",
      rarity: "rare",
      raw: "",
      implicits: ["Can roll Chronomancy modifiers"],
      explicits: [
        "220% increased Physical Damage",
        "+4 to Level of all Melee Skills",
        "25% increased Skill Effect Duration",
        ...(opts.hasBondedLine ? ["Bonded: +40% increased Critical Hit Chance"] : []),
      ],
      isSwap: false,
    },
    {
      slot: "Weapon 2",
      name: opts.hasSvalinn !== false ? "Svalinn" : "Tower Wall",
      base: opts.hasSvalinn !== false ? "Crucible Tower Shield" : "Tower Shield",
      rarity: opts.hasSvalinn !== false ? "unique" : "rare",
      raw: "",
      implicits: [],
      explicits: ["+14% to Chance to Block", "200% increased Armour"],
      isSwap: false,
    },
    {
      slot: "Body Armour",
      name: "Bastion Plate",
      base: "Ornate Plate",
      rarity: "rare",
      raw: "",
      implicits: [],
      explicits: [
        "+160 to maximum Life",
        "240% increased Armour",
        "45% of Armour also applies to Elemental Damage",
        "220 to Runic Ward",
      ],
      isSwap: false,
    },
    {
      slot: "Boots",
      name: "Storm Stride",
      base: "Steel Greaves",
      rarity: "rare",
      raw: "",
      implicits: [],
      explicits: [
        "35% increased Movement Speed",
        "+110 to maximum Life",
        `${opts.rarity}% increased Rarity of Items found`,
      ],
      isSwap: false,
    },
    {
      slot: "Flask 1",
      name: "Olroth's Resolve",
      base: "Ultimate Life Flask",
      rarity: "unique",
      raw: "",
      implicits: [],
      explicits: ["Excess Life Recovery from this Flask is applied as Guard"],
      isSwap: false,
    },
  ];

  return {
    className: "Duelist",
    ascendancy: "Master at Arms",
    level: 97,
    mainSkill: "Sandblast",
    mainSkillGroup: 0,
    treeVersion: "1_0",
    stats: {
      Life: opts.life,
      EnergyShield: 0,
      Armour: opts.armour,
      Evasion: 0,
      PhysicalMaximumHitTaken: opts.physMaxHit,
      TotalEHP: opts.ehp,
      CombinedDPS: opts.dps,
      CritChance: opts.critChance,
      CritMultiplier: opts.critMult,
      Spirit: opts.spirit,
    },
    config: {},
    items,
    jewels: [
      {
        nodeId: NODE_JEWEL_SOCKET_1,
        itemId: "99",
        name: "Against the Darkness",
        base: "Time-Lost Diamond",
        rarity: "unique",
        ilvl: 82,
        corrupted: false,
        implicits: [],
        explicits: ["Small Passive Skills in Radius also grant +4% to Cold Resistance"],
        raw: "",
      },
    ],
    skillGroups,
    passiveNodeIds,
    weaponSet1NodeIds: [NODE_SMALL_SHOCK],
    weaponSet2NodeIds: opts.hasProtraction !== false ? [NODE_PROTRACTION, NODE_SMALL_BLIND] : [NODE_SMALL_BLIND],
    weaponSet3NodeIds: [NODE_SMALL_FREEZE],
  };
}

function makeMinimalPobXml(opts: {
  className?: string;
  ascendancy?: string;
  level?: number;
  life?: number;
  armour?: number;
  dps?: number;
  nodes?: number[];
  ws2Nodes?: number[];
  berserkWs2?: boolean;
  includeProlongedDuration?: boolean;
}): string {
  const nodesStr = (opts.nodes ?? [NODE_GIANTS_BLOOD, NODE_IRON_REFLEXES, NODE_PROLONGED_ASSAULT]).join(",");
  const ws2Str = (opts.ws2Nodes ?? [NODE_PROTRACTION]).join(",");
  const berserkAttr = opts.berserkWs2 ? ' weaponSet="2"' : "";
  const prolongedGem =
    opts.includeProlongedDuration !== false
      ? '<Gem nameSpec="Prolonged Duration II" skillId="SupportProlongedDurationTwo" level="20" quality="20" enabled="true"/>'
      : "";
  return `<?xml version="1.0" encoding="UTF-8"?>
<PathOfBuilding2>
  <Build level="${opts.level ?? 96}" className="${opts.className ?? "Duelist"}" ascendClassName="${opts.ascendancy ?? "Master at Arms"}" mainSocketGroup="1">
    <PlayerStat stat="Life" value="${opts.life ?? 3600}"/>
    <PlayerStat stat="Armour" value="${opts.armour ?? 28000}"/>
    <PlayerStat stat="PhysicalMaximumHitTaken" value="18000"/>
    <PlayerStat stat="TotalEHP" value="95000"/>
    <PlayerStat stat="CombinedDPS" value="${opts.dps ?? 2400000}"/>
    <PlayerStat stat="CritChance" value="72"/>
    <PlayerStat stat="CritMultiplier" value="410"/>
    <PlayerStat stat="Spirit" value="200"/>
  </Build>
  <Tree activeSpec="1">
    <Spec treeVersion="1_0" classId="3" ascendClassId="1" nodes="${nodesStr}">
      <WeaponSet2 nodes="${ws2Str}"/>
    </Spec>
  </Tree>
  <Skills activeSkillSet="1">
    <SkillSet id="1">
      <Skill enabled="true" label="Sandblast">
        <Gem nameSpec="Sandblast" skillId="Sandblast" level="20" quality="20" enabled="true"/>
        ${prolongedGem}
      </Skill>
      <Skill enabled="true" label="Berserk"${berserkAttr}>
        <Gem nameSpec="Berserk" skillId="Berserk" level="20" quality="20" enabled="true"/>
      </Skill>
    </SkillSet>
  </Skills>
  <Items activeItemSet="1">
    <Item id="1">
Rarity: UNIQUE
Svalinn
Crucible Tower Shield
Implicits: 0
+14% to Chance to Block
    </Item>
    <ItemSet id="1">
      <Slot name="Weapon 2" itemId="1"/>
    </ItemSet>
  </Items>
</PathOfBuilding2>`;
}

const tempDirs: string[] = [];
afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!;
    rmSync(dir, { recursive: true, force: true });
  }
});

describe("Peer Build Diff & Consensus Engine", () => {
  it("computes an exact 3-peer Sandblast Master at Arms diff across tree, skills, stats, gear, and plan", () => {
    const myBuild = makeParsedBuild();
    const peers = [
      {
        label: "Ninja #1 (Rank 1)",
        build: makePeerSandblastBuild({
          life: 3600,
          armour: 28000,
          physMaxHit: 18000,
          ehp: 90000,
          dps: 2_500_000,
          critChance: 70,
          critMult: 400,
          spirit: 200,
          rarity: 85,
          hasBondedLine: true,
          hasRemovedSupport: true,
        }),
      },
      {
        label: "Ninja #2 (Rank 2)",
        build: makePeerSandblastBuild({
          life: 3400,
          armour: 26000,
          physMaxHit: 16500,
          ehp: 84000,
          dps: 2_100_000,
          critChance: 65,
          critMult: 390,
          spirit: 190,
          rarity: 70,
          hasBondedLine: true,
          hasRemovedSupport: true,
        }),
      },
      {
        label: "Ninja #3 (Rank 3)",
        build: makePeerSandblastBuild({
          life: 3800,
          armour: 32000,
          physMaxHit: 21000,
          ehp: 105000,
          dps: 3_000_000,
          critChance: 75,
          critMult: 430,
          spirit: 210,
          rarity: 100,
          hasProtraction: false,
          hasInfernalCry: false,
          hasBondedLine: true,
        }),
      },
    ];

    const res: PeerDiffResult = diffParsedBuildAgainstPeers(myBuild, peers);

    // 1. Metadata & non-Shaman Bonded suppression
    expect(res.consensus_threshold_pct).toBe(50);
    expect(res.consensus_min_peers).toBe(2);
    expect(res.peers_analyzed).toHaveLength(3);
    expect(res.failed_peers).toEqual([]);
    expect(res.my_build_summary.bonded_active).toBe(false);
    expect(res.my_build_summary.bonded_mods_suppressed).toBe(true);

    // Ensure zero "Bonded:" text leaks anywhere in result for non-Shaman
    const serialized = JSON.stringify(res);
    expect(serialized).not.toMatch(/Bonded:/i);
    // Ensure zero banned glossary phrasing
    expect(serialized).not.toMatch(/\bthe Divine\b|\bagainst the Divine\b|\bDivines\b/);

    // 2. Passive consensus
    const missing = res.passive_consensus.missing_consensus_nodes;
    const missingIds = missing.map((n) => n.node_id);
    expect(missingIds).toContain(NODE_IRON_REFLEXES);
    expect(missingIds).toContain(NODE_JEWEL_SOCKET_1);
    expect(missingIds).toContain(NODE_JEWEL_SOCKET_2);
    expect(missingIds).toContain(NODE_KARUI_ARTEFACTS);
    expect(missingIds).toContain(NODE_PROLONGED_ASSAULT);
    expect(missingIds).toContain(NODE_PROTRACTION);

    // Priority ordering among 100% nodes: keystone > jewel_socket > ascendancy > notable
    const fullConsensus = missing.filter((n) => n.peer_share_pct === 100);
    expect(fullConsensus[0]!.node_id).toBe(NODE_IRON_REFLEXES);
    expect(fullConsensus[0]!.kind).toBe("keystone");
    expect(fullConsensus[1]!.kind).toBe("jewel_socket");
    const karuiIdx = fullConsensus.findIndex((n) => n.node_id === NODE_KARUI_ARTEFACTS);
    const prolongedIdx = fullConsensus.findIndex((n) => n.node_id === NODE_PROLONGED_ASSAULT);
    expect(karuiIdx).toBeGreaterThan(1);
    expect(prolongedIdx).toBeGreaterThan(karuiIdx);

    // Protraction is in 2/3 peers (66.7%) and allocated on WS2
    const protraction = missing.find((n) => n.node_id === NODE_PROTRACTION)!;
    expect(protraction.peer_count).toBe(2);
    expect(protraction.peer_share_pct).toBe(66.7);
    expect(protraction.ws_scopes).toEqual(["ws2"]);

    // Unique-to-you dead passive: Bolstering Presence (#64299)
    expect(res.passive_consensus.unique_to_you_nodes.map((n) => n.node_id)).toEqual([
      NODE_BOLSTERING_PRESENCE,
    ]);
    expect(res.passive_consensus.unique_to_you_nodes[0]!.peer_share_pct).toBe(0);

    // consensus_core_targets includes both already-owned core nodes and missing consensus nodes
    const coreIds = res.passive_consensus.consensus_core_targets.map((t) => t.node_id);
    expect(coreIds).toContain(NODE_GIANTS_BLOOD);
    expect(coreIds).toContain(NODE_MANIFOLD_MASTER);
    expect(coreIds).toContain(NODE_IRON_REFLEXES);
    expect(coreIds).toContain(NODE_JEWEL_SOCKET_1);
    expect(coreIds).toContain(NODE_PROTRACTION);

    // Point budget comparison (jewel sockets: yours 0 vs peer median 2)
    expect(res.passive_consensus.point_budget_comparison.jewel_sockets).toEqual({
      yours: 0,
      peer_median: 2,
      delta_vs_median: -2,
    });
    expect(res.passive_consensus.point_budget_comparison.ws2_points.peer_median).toBe(2);
    expect(res.passive_consensus.point_budget_comparison.ws3_points.peer_median).toBe(1);

    // 3. Skill gem & weapon-set binding diff
    const missingSkills = res.skill_gem_diff.missing_consensus_skills;
    const bySkill = new Map(missingSkills.map((s) => [s.skill, s]));
    expect(bySkill.get("Time of Need")?.typical_weapon_set).toBe("WS1");
    expect(bySkill.get("Time of Need")?.peer_share_pct).toBe(100);
    expect(bySkill.get("Scavenged Plating")?.typical_weapon_set).toBe("WS2");
    expect(bySkill.get("Infernal Cry")?.typical_weapon_set).toBe("WS3");
    expect(bySkill.get("Infernal Cry")?.peer_share_pct).toBe(66.7);

    // Weapon-set binding mismatch: Berserk on "all" vs peers' "WS2"
    expect(res.skill_gem_diff.weapon_set_binding_mismatches).toHaveLength(1);
    expect(res.skill_gem_diff.weapon_set_binding_mismatches[0]).toMatchObject({
      skill: "Berserk",
      your_binding: "all",
      peer_typical_binding: "WS2",
      peer_binding_share_pct: 100,
    });

    // Support diffs by skill: Sandblast first, missing Prolonged Duration II, unique Rage III, removed Volatility excluded!
    expect(res.skill_gem_diff.support_diffs_by_skill[0]!.skill).toBe("Sandblast");
    expect(res.skill_gem_diff.support_diffs_by_skill[0]!.is_main_skill).toBe(true);
    const sandblastMissingSups =
      res.skill_gem_diff.support_diffs_by_skill[0]!.missing_consensus_supports.map((s) => s.name);
    expect(sandblastMissingSups).toEqual(["Prolonged Duration II"]);
    expect(sandblastMissingSups).not.toContain("Volatility");
    expect(
      res.skill_gem_diff.support_diffs_by_skill[0]!.unique_to_you_supports.map((s) => s.name),
    ).toEqual(["Rage III"]);

    // 4. Stat gaps (medians: Life 3600, Armour 28000, DPS 2.5M, Rarity 85; p75: Life 3700, Armour 30000)
    expect(res.stat_gaps.Life).toMatchObject({
      yours: 2400,
      peer_median: 3600,
      peer_p75: 3700,
      delta_vs_median: -1200,
      pct_vs_median: -33.3,
    });
    expect(res.stat_gaps.Armour).toMatchObject({
      yours: 14000,
      peer_median: 28000,
      peer_p75: 30000,
      delta_vs_median: -14000,
      pct_vs_median: -50,
    });
    expect(res.stat_gaps.Rarity).toMatchObject({
      yours: 30, // 18% Boots + 12% Ring 1 implicit
      peer_median: 85,
      peer_p75: 92.5,
      delta_vs_median: -55,
    });

    // 5. Gear consensus: all 14 canonical slots, themes, socket-bound runes, Bonded suppressed
    expect(res.gear_consensus.map((g) => g.slot)).toEqual([
      "Weapon 1",
      "Weapon 2",
      "Weapon 1 Swap",
      "Weapon 2 Swap",
      "Helmet",
      "Body Armour",
      "Gloves",
      "Boots",
      "Amulet",
      "Ring 1",
      "Ring 2",
      "Belt",
      "Jewels",
      "Flasks",
    ]);

    const w1 = res.gear_consensus.find((g) => g.slot === "Weapon 1")!;
    expect(w1.your_items[0]?.socket_bound_runes).toEqual(["Astrid's Creativity"]);
    expect(w1.your_items[0]?.replaceable_sockets).toBe(1);
    expect(w1.peer_socket_bound_runes).toEqual([
      { rune: "Uhtred's Sidereus", peer_count: 3, peer_share_pct: 100 },
    ]);
    const w1Themes = new Map(w1.dominant_mod_themes.map((t) => [t.theme, t]));
    expect(w1Themes.get("Vampiric Sand Disks")?.peer_share_pct).toBe(100);
    expect(w1Themes.get("Skill Effect Duration")?.your_has_theme).toBe(false);
    // Peer Bonded Critical Hit Chance MUST NOT appear as a theme for non-Shaman!
    expect(w1Themes.has("Critical Hit Chance")).toBe(false);

    const w2 = res.gear_consensus.find((g) => g.slot === "Weapon 2")!;
    expect(w2.top_items[0]).toMatchObject({
      label: "Svalinn",
      is_unique: true,
      peer_share_pct: 100,
    });

    const body = res.gear_consensus.find((g) => g.slot === "Body Armour")!;
    expect(body.dominant_mod_themes.some((t) => t.theme === "Runic Ward" && !t.your_has_theme)).toBe(
      true,
    );

    const jewels = res.gear_consensus.find((g) => g.slot === "Jewels")!;
    expect(jewels.top_items[0]).toMatchObject({
      label: "Against the Darkness",
      is_unique: true,
      peer_share_pct: 100,
    });

    // 6. Prioritized plan
    const highItems = res.prioritized_plan.filter((a) => a.priority === "high");
    expect(highItems.length).toBeGreaterThanOrEqual(4);
    expect(highItems.some((a) => a.category === "defence" && /Armour/i.test(a.summary))).toBe(true);
    expect(highItems.some((a) => a.category === "gems" && /Berserk.*WS2/i.test(a.summary))).toBe(
      true,
    );
    expect(
      highItems.some((a) => a.category === "gems" && /Prolonged Duration II/i.test(a.summary)),
    ).toBe(true);
    expect(highItems.some((a) => a.category === "tree" && /Iron Reflexes/i.test(a.summary))).toBe(
      true,
    );
  });

  it("preserves Bonded: mod themes when myBuild is Shaman or allocates Wisdom of the Maji", () => {
    const shamanBuild = makeParsedBuild({ ascendancy: "Shaman" });
    const wisdomBuild = makeParsedBuild({
      ascendancy: "Master at Arms",
      passiveNodeIds: [NODE_GIANTS_BLOOD, WISDOM_OF_THE_MAJI_NODE_ID],
    });
    const peer = makePeerSandblastBuild({
      life: 3200,
      armour: 20000,
      physMaxHit: 14000,
      ehp: 70000,
      dps: 2_000_000,
      critChance: 65,
      critMult: 380,
      spirit: 180,
      rarity: 60,
      hasBondedLine: true,
    });

    const shamanRes = diffParsedBuildAgainstPeers(shamanBuild, [{ label: "P1", build: peer }]);
    expect(shamanRes.my_build_summary.bonded_active).toBe(true);
    expect(shamanRes.my_build_summary.bonded_mods_suppressed).toBe(false);
    const shamanW1 = shamanRes.gear_consensus.find((g) => g.slot === "Weapon 1")!;
    expect(shamanW1.dominant_mod_themes.some((t) => t.theme === "Critical Hit Chance")).toBe(true);

    const wisdomRes = diffParsedBuildAgainstPeers(wisdomBuild, [{ label: "P1", build: peer }]);
    expect(wisdomRes.my_build_summary.bonded_active).toBe(true);
    expect(wisdomRes.my_build_summary.bonded_mods_suppressed).toBe(false);
  });

  it("enforces minimum 2-peer consensus when >=2 peers exist and 1-peer consensus when 1 peer exists", () => {
    const myBuild = makeParsedBuild({ passiveNodeIds: [NODE_GIANTS_BLOOD] });
    const peer1 = makeParsedBuild({
      passiveNodeIds: [NODE_GIANTS_BLOOD, NODE_IRON_REFLEXES, NODE_PROLONGED_ASSAULT],
    });
    const peer2 = makeParsedBuild({
      passiveNodeIds: [NODE_GIANTS_BLOOD, NODE_IRON_REFLEXES],
    });

    // 2 peers at default 50% threshold -> min 2 peers required!
    const res2 = diffParsedBuildAgainstPeers(myBuild, [
      { label: "P1", build: peer1 },
      { label: "P2", build: peer2 },
    ]);
    expect(res2.consensus_min_peers).toBe(2);
    expect(res2.passive_consensus.missing_consensus_nodes.map((n) => n.node_id)).toEqual([
      NODE_IRON_REFLEXES,
    ]);

    // 1 peer -> min 1 peer required!
    const res1 = diffParsedBuildAgainstPeers(myBuild, [{ label: "P1", build: peer1 }]);
    expect(res1.consensus_min_peers).toBe(1);
    expect(res1.passive_consensus.missing_consensus_nodes.map((n) => n.node_id)).toEqual([
      NODE_IRON_REFLEXES,
      NODE_PROLONGED_ASSAULT,
    ]);
  });

  it("loads XML, PoB2 export codes, mocked pobb.in URLs, local files, and records failed_peers gracefully", async () => {
    const myXml = makeMinimalPobXml({
      life: 2500,
      armour: 12000,
      dps: 1_000_000,
      nodes: [NODE_GIANTS_BLOOD, NODE_BOLSTERING_PRESENCE],
      ws2Nodes: [],
      berserkWs2: false,
      includeProlongedDuration: false,
    });
    const peer1Xml = makeMinimalPobXml({ life: 3600, armour: 28000, berserkWs2: true });
    const peer2Code = encodeXmlToPobCode(
      makeMinimalPobXml({ life: 3800, armour: 30000, berserkWs2: true }),
    );
    const peer3Code = encodeXmlToPobCode(
      makeMinimalPobXml({ life: 3400, armour: 26000, berserkWs2: true }),
    );

    const tmpDir = mkdtempSync(join(tmpdir(), "exile-mcp-peerdiff-"));
    tempDirs.push(tmpDir);
    const localPeerPath = join(tmpDir, "peer-local.xml");
    writeFileSync(localPeerPath, peer1Xml, "utf8");

    const mockFetch: typeof fetch = async (url) => {
      const s = String(url);
      if (s.includes("goodpeer")) {
        return new Response(`<html><body><textarea>${peer3Code}</textarea></body></html>`, {
          status: 200,
          headers: { "content-type": "text/html" },
        });
      }
      return new Response("Forbidden", { status: 403 });
    };

    const res = await diffBuildAgainstPeers({
      my_build: myXml,
      peers: [
        { label: "Local XML Peer", code_or_xml: localPeerPath },
        { label: "Encoded PoB2 Peer", code_or_xml: peer2Code },
        { label: "Mock pobb.in Peer", code_or_xml: "https://pobb.in/goodpeer" },
        { label: "Broken Text Peer", code_or_xml: "definitely not a pob code" },
        { label: "Blocked URL Peer", code_or_xml: "https://pobb.in/blocked403" },
      ],
      allowLocalFiles: true,
      fetchImpl: mockFetch,
      cacheDir: tmpDir,
    });

    expect(res.peers_analyzed.map((p) => p.label)).toEqual([
      "Local XML Peer",
      "Encoded PoB2 Peer",
      "Mock pobb.in Peer",
    ]);
    expect(res.failed_peers).toHaveLength(2);
    expect(res.failed_peers.map((f) => f.label)).toEqual(["Broken Text Peer", "Blocked URL Peer"]);
    expect(res.failed_peers[0]!.input_preview).toContain("definitely not a pob code");
    expect(res.failed_peers[0]!.error.length).toBeGreaterThan(0);

    // Verify computed diffs from the 3 loaded peers
    expect(res.passive_consensus.missing_consensus_nodes.map((n) => n.node_id)).toContain(
      NODE_IRON_REFLEXES,
    );
    expect(res.passive_consensus.unique_to_you_nodes.map((n) => n.node_id)).toEqual([
      NODE_BOLSTERING_PRESENCE,
    ]);
    expect(res.skill_gem_diff.weapon_set_binding_mismatches[0]).toMatchObject({
      skill: "Berserk",
      your_binding: "all",
      peer_typical_binding: "WS2",
    });
    expect(
      res.skill_gem_diff.support_diffs_by_skill[0]!.missing_consensus_supports.map((s) => s.name),
    ).toEqual(["Prolonged Duration II"]);
  });

  it("throws when my_build fails or when 0 peers succeed, and respects allowLocalFiles=false", async () => {
    const validXml = makeMinimalPobXml({});
    const tmpDir = mkdtempSync(join(tmpdir(), "exile-mcp-peerdiff-sec-"));
    tempDirs.push(tmpDir);
    const localPath = join(tmpDir, "secret.xml");
    writeFileSync(localPath, validXml, "utf8");

    await expect(
      diffBuildAgainstPeers({
        my_build: "not valid pob input",
        peers: [validXml],
      }),
    ).rejects.toThrow(/Failed to load my_build/i);

    await expect(
      diffBuildAgainstPeers({
        my_build: validXml,
        peers: ["bad peer 1", "bad peer 2"],
      }),
    ).rejects.toThrow(/All 2 peer build\(s\) failed to load/i);

    // allowLocalFiles: false blocks local path on my_build
    await expect(
      diffBuildAgainstPeers({
        my_build: localPath,
        peers: [validXml],
        allowLocalFiles: false,
      }),
    ).rejects.toThrow(/allowLocalFiles is false/i);

    // allowLocalFiles: false records local path peer in failed_peers while keeping inline peer
    const res = await diffBuildAgainstPeers({
      my_build: validXml,
      peers: [
        { label: "Blocked Local Peer", code_or_xml: localPath },
        { label: "Inline Peer", code_or_xml: validXml },
      ],
      allowLocalFiles: false,
    });
    expect(res.peers_analyzed.map((p) => p.label)).toEqual(["Inline Peer"]);
    expect(res.failed_peers).toHaveLength(1);
    expect(res.failed_peers[0]!.error).toMatch(/allowLocalFiles is false/i);
  });

  it("is 100% deterministic across repeated invocations", () => {
    const myBuild = makeParsedBuild();
    const peers = [
      {
        label: "A",
        build: makePeerSandblastBuild({
          life: 3500,
          armour: 25000,
          physMaxHit: 16000,
          ehp: 80000,
          dps: 2_200_000,
          critChance: 68,
          critMult: 390,
          spirit: 180,
          rarity: 75,
        }),
      },
      {
        label: "B",
        build: makePeerSandblastBuild({
          life: 3700,
          armour: 29000,
          physMaxHit: 19000,
          ehp: 95000,
          dps: 2_600_000,
          critChance: 72,
          critMult: 410,
          spirit: 200,
          rarity: 90,
        }),
      },
    ];

    const run1 = JSON.stringify(diffParsedBuildAgainstPeers(myBuild, peers));
    const run2 = JSON.stringify(diffParsedBuildAgainstPeers(myBuild, peers));
    expect(run1).toBe(run2);
  });
});

function withUniques(build: ParsedPobBuild, uniques: Array<{ slot: string; name: string; base: string }>): ParsedPobBuild {
  return {
    ...build,
    items: [
      ...build.items,
      ...uniques.map((u) => ({
        slot: u.slot,
        name: u.name,
        base: u.base,
        rarity: "unique",
        raw: "",
        implicits: [],
        explicits: [],
        isSwap: false,
      })),
    ],
  };
}

const BASE_PEER_OPTS = {
  life: 3600,
  armour: 28000,
  physMaxHit: 18000,
  ehp: 90000,
  dps: 2_500_000,
  critChance: 60,
  critMult: 400,
  spirit: 200,
  rarity: 80,
};

describe("Peer diff: weapon-set passive consensus, peer overview & shell filtering", () => {
  it("emits per-peer compact peer_summaries plus my_build_overview", () => {
    const peers = [
      { label: "SeazarDuel", build: makePeerSandblastBuild({ ...BASE_PEER_OPTS, dps: 3_000_000, critChance: 70 }) },
      {
        label: "WIW_Duelist",
        build: withUniques(makePeerSandblastBuild({ ...BASE_PEER_OPTS, critChance: 25, rarity: 120 }), [
          { slot: "Belt", name: "Mageblood", base: "Heavy Belt" },
        ]),
      },
    ];
    const res = diffParsedBuildAgainstPeers(makeParsedBuild(), peers);

    expect(res.filtered_out_peers).toEqual([]);
    expect(res.peer_filter).toBeUndefined();
    expect(res.peer_summaries.map((p) => p.label)).toEqual(["SeazarDuel", "WIW_Duelist"]);
    const [seazar, wiw] = res.peer_summaries;
    expect(seazar).toMatchObject({
      level: 97,
      ascendancy: "Master at Arms",
      dps: 3_000_000,
      crit_chance: 70,
      ehp: 90000,
      armour: 28000,
      life: 3600,
      rarity_pct: 80,
    });
    expect(seazar!.equipped_uniques).toEqual(["Svalinn", "Olroth's Resolve", "Against the Darkness"]);
    expect(wiw!.equipped_uniques).toContain("Mageblood");
    expect(wiw!.rarity_pct).toBe(120);
    expect(wiw!.crit_chance).toBe(25);
    // Peer fixtures: WS1 {Shock}, WS2 {Protraction, Blind}, WS3 {Freeze}; the rest is global.
    expect(seazar!.ws_passive_counts).toMatchObject({ ws1: 1, ws2: 2, ws3: 1 });
    expect(seazar!.ws_passive_counts.global).toBeGreaterThan(0);

    expect(res.my_build_overview).toMatchObject({
      label: "You",
      dps: 1_200_000,
      crit_chance: 52,
      rarity_pct: 30,
      equipped_uniques: [],
      ws_passive_counts: { ws1: 1, ws2: 1, ws3: 0 },
    });
  });

  it("builds ws_passive_consensus per scope and flags WS3-vs-global / global-vs-WS2 mismatches", () => {
    const myBuild = makeParsedBuild({
      passiveNodeIds: [
        NODE_GIANTS_BLOOD,
        NODE_PROLONGED_ASSAULT,
        NODE_PROTRACTION,
        NODE_SMALL_SHOCK,
        NODE_SMALL_BLIND,
      ],
      weaponSet1NodeIds: [NODE_SMALL_SHOCK],
      weaponSet2NodeIds: [NODE_SMALL_BLIND],
      // You parked Prolonged Assault on WS3 (dead when the main skill is cast on WS2).
      weaponSet3NodeIds: [NODE_PROLONGED_ASSAULT],
    });
    const peers = [
      { label: "P1", build: makePeerSandblastBuild({ ...BASE_PEER_OPTS }) },
      { label: "P2", build: makePeerSandblastBuild({ ...BASE_PEER_OPTS }) },
      { label: "P3", build: makePeerSandblastBuild({ ...BASE_PEER_OPTS, hasProtraction: false }) },
    ];
    const res = diffParsedBuildAgainstPeers(myBuild, peers);

    // Scoped consensus
    const globalIds = res.ws_passive_consensus.global.map((n) => n.node_id);
    expect(globalIds).toContain(NODE_GIANTS_BLOOD);
    expect(globalIds).toContain(NODE_PROLONGED_ASSAULT);
    expect(globalIds).not.toContain(NODE_PROTRACTION);
    const ws2 = res.ws_passive_consensus.ws2;
    expect(ws2.map((n) => n.node_id)).toEqual([NODE_PROTRACTION]);
    expect(ws2[0]).toMatchObject({ peer_count: 2, peer_total: 3, peer_share_pct: 66.7, your_scopes: ["global"] });
    expect(res.ws_passive_consensus.ws1).toEqual([]);
    expect(res.ws_passive_consensus.ws3).toEqual([]);
    expect(res.ws_passive_consensus_totals.ws2).toBe(1);
    expect(res.ws_passive_consensus.global.find((n) => n.node_id === NODE_PROLONGED_ASSAULT)!.your_scopes).toEqual([
      "ws3",
    ]);

    // Mismatches
    const mm = new Map(res.weapon_set_passive_mismatches.map((m) => [m.node_id, m]));
    expect(mm.get(NODE_PROLONGED_ASSAULT)).toMatchObject({
      name: "Prolonged Assault",
      your_scope: "ws3",
      your_scopes: ["ws3"],
      peer_typical_scope: "global",
      peer_scope_share_pct: 100,
      peer_count_with_scope: 3,
      peers_with_node: 3,
      peer_labels_with_scope: ["P1", "P2", "P3"],
    });
    expect(mm.get(NODE_PROTRACTION)).toMatchObject({
      your_scope: "global",
      peer_typical_scope: "ws2",
      peer_scope_share_pct: 100,
      peer_count_with_scope: 2,
      peers_with_node: 2,
      scope_counts: { ws2: 2 },
    });
    // Node scope already agrees with peers -> no mismatch
    expect(mm.has(NODE_GIANTS_BLOOD)).toBe(false);

    // Plan surfaces the scope move
    expect(
      res.prioritized_plan.some(
        (a) => a.category === "tree" && a.priority === "high" && /Move Prolonged Assault from ws3 to global/.test(a.summary),
      ),
    ).toBe(true);
  });

  it("does not flag a mismatch when your scope matches the peer consensus scope or peers are split", () => {
    const myBuild = makeParsedBuild({
      passiveNodeIds: [NODE_PROTRACTION, NODE_PROLONGED_ASSAULT],
      weaponSet1NodeIds: [],
      weaponSet2NodeIds: [NODE_PROTRACTION],
      weaponSet3NodeIds: [],
    });
    const protractionPeer = (label: string) => ({
      label,
      build: makePeerSandblastBuild({ ...BASE_PEER_OPTS }),
    });
    // Two peers have Protraction on WS2 (matches you); Prolonged Assault is global for them (you: global too).
    const res = diffParsedBuildAgainstPeers(myBuild, [protractionPeer("A"), protractionPeer("B")]);
    expect(res.weapon_set_passive_mismatches).toEqual([]);

    // 50/50 split between global and ws2 for Protraction: you on ws2 matches one consensus-level scope.
    const globalProtraction = makePeerSandblastBuild({ ...BASE_PEER_OPTS });
    const splitPeer: ParsedPobBuild = {
      ...globalProtraction,
      weaponSet2NodeIds: [NODE_SMALL_BLIND],
    };
    const resSplit = diffParsedBuildAgainstPeers(myBuild, [protractionPeer("A"), { label: "B", build: splitPeer }]);
    expect(resSplit.weapon_set_passive_mismatches.some((m) => m.node_id === NODE_PROTRACTION)).toBe(false);
  });

  it("filters peers via require_uniques (case-insensitive substring) and min_crit_chance with reasons", () => {
    const shell = [
      { slot: "Belt", name: "Mageblood", base: "Heavy Belt" },
      { slot: "Amulet", name: "Morior Invictus", base: "Jade Amulet" },
      { slot: "Gloves", name: "Constricting Command", base: "Plate Gauntlets" },
    ];
    const full = withUniques(makePeerSandblastBuild({ ...BASE_PEER_OPTS, critChance: 60 }), shell);
    const partial = withUniques(makePeerSandblastBuild({ ...BASE_PEER_OPTS, critChance: 60 }), shell.slice(0, 1));
    const lowCrit = withUniques(makePeerSandblastBuild({ ...BASE_PEER_OPTS, critChance: 12 }), shell);
    const peers = [
      { label: "ShellPeer", build: full },
      { label: "NoMorior", build: partial },
      { label: "LowCrit", build: lowCrit },
    ];

    const res = diffParsedBuildAgainstPeers(makeParsedBuild(), peers, {
      require_uniques: ["constricting command", " MORIOR invictus", "Mageblood", "  "],
      min_crit_chance: 20,
    });

    expect(res.peers_analyzed.map((p) => p.label)).toEqual(["ShellPeer"]);
    expect(res.peer_summaries.map((p) => p.label)).toEqual(["ShellPeer"]);
    expect(res.consensus_min_peers).toBe(1);
    expect(res.filtered_out_peers).toHaveLength(2);
    const byLabel = new Map(res.filtered_out_peers.map((f) => [f.label, f.reasons]));
    expect(byLabel.get("NoMorior")!.join(" | ")).toMatch(/missing required unique\(s\): .*MORIOR invictus/i);
    expect(byLabel.get("NoMorior")!.join(" | ")).not.toMatch(/CritChance/);
    expect(byLabel.get("LowCrit")!.join(" | ")).toMatch(/CritChance 12% < required 20%/);
    expect(res.peer_filter).toMatchObject({
      min_crit_chance: 20,
      peers_before_filter: 3,
      peers_after_filter: 1,
    });
    expect(res.peer_filter!.require_uniques).toEqual(["constricting command", "MORIOR invictus", "Mageblood"]);
    expect(res.peer_filter!.note).toBeUndefined();
    // Filtered peers never pollute consensus: stat gaps use the 1 kept peer only
    expect(res.stat_gaps.CritChance.sample_count).toBe(1);
    expect(res.stat_gaps.CritChance.peer_median).toBe(60);

    // Equipping substring match only: "blood" matches Mageblood
    const sub = diffParsedBuildAgainstPeers(makeParsedBuild(), peers, { require_uniques: ["blood"] });
    expect(sub.peers_analyzed.map((p) => p.label)).toEqual(["ShellPeer", "NoMorior", "LowCrit"]);
    expect(sub.filtered_out_peers).toEqual([]);
  });

  it("returns a structured empty summary instead of crashing when every peer is filtered out", async () => {
    const peers = [
      { label: "A", build: makePeerSandblastBuild({ ...BASE_PEER_OPTS, critChance: 10 }) },
      { label: "B", build: makePeerSandblastBuild({ ...BASE_PEER_OPTS, critChance: 15 }) },
    ];
    const res = diffParsedBuildAgainstPeers(makeParsedBuild(), peers, {
      require_uniques: ["Mageblood"],
      min_crit_chance: 40,
    });
    expect(res.peers_analyzed).toEqual([]);
    expect(res.peer_summaries).toEqual([]);
    expect(res.filtered_out_peers.map((f) => f.label)).toEqual(["A", "B"]);
    expect(res.filtered_out_peers[0]!.reasons).toHaveLength(2);
    expect(res.peer_filter).toMatchObject({ peers_before_filter: 2, peers_after_filter: 0 });
    expect(res.peer_filter!.note).toMatch(/All peers were filtered out/);
    expect(res.passive_consensus.missing_consensus_nodes).toEqual([]);
    expect(res.passive_consensus.unique_to_you_nodes).toEqual([]);
    expect(res.weapon_set_passive_mismatches).toEqual([]);
    expect(res.ws_passive_consensus).toEqual({ global: [], ws1: [], ws2: [], ws3: [] });
    expect(res.skill_gem_diff.missing_consensus_skills).toEqual([]);
    expect(res.prioritized_plan).toEqual([]);
    expect(res.my_build_overview.label).toBe("You");

    // Same through the async loader (parsed-build entries), alongside a failed peer
    const asyncRes = await diffBuildAgainstPeers({
      my_build: makeParsedBuild(),
      peers: [...peers.map((p) => ({ label: p.label, build: p.build })), "totally broken"],
      require_uniques: ["Mageblood"],
    });
    expect(asyncRes.peers_analyzed).toEqual([]);
    expect(asyncRes.failed_peers).toHaveLength(1);
    expect(asyncRes.filtered_out_peers).toHaveLength(2);
  });

  it("keeps ws consensus payload compact and free of banned phrasing / Bonded leaks", () => {
    const peers = Array.from({ length: 10 }, (_, i) => ({
      label: `Peer ${i + 1}`,
      build: makePeerSandblastBuild({ ...BASE_PEER_OPTS, hasBondedLine: true }),
    }));
    const res = diffParsedBuildAgainstPeers(makeParsedBuild(), peers);
    for (const scope of ["global", "ws1", "ws2", "ws3"] as const) {
      expect(res.ws_passive_consensus[scope].length).toBeLessThanOrEqual(15);
    }
    expect(res.weapon_set_passive_mismatches.length).toBeLessThanOrEqual(20);
    const slice = JSON.stringify({
      ws: res.ws_passive_consensus,
      mm: res.weapon_set_passive_mismatches,
      ps: res.peer_summaries,
    });
    expect(slice.length).toBeLessThan(24_000);
    const all = JSON.stringify(res);
    expect(all).not.toMatch(/Bonded:/i);
    expect(all).not.toMatch(/\bthe Divine\b|\bagainst the Divine\b|\bDivines\b/);
  });
});

describe("Peer diff: top_mods, top_runes & expanded mod themes", () => {
  it("normalizes PoB2 mod tags/ranges, skips metadata headers, suppresses tag-prefixed Bonded mods, and computes median_value & your_has_mod", () => {
    const myBuild = makeParsedBuild({
      items: [
        {
          slot: "Boots",
          name: "My Boots",
          base: "Steel Greaves",
          rarity: "rare",
          raw: "",
          implicits: [],
          explicits: ["30% increased Movement Speed", "+85 to maximum Life"],
          isSwap: false,
        },
        {
          slot: "Gloves",
          name: "My Gloves",
          base: "Iron Gauntlets",
          rarity: "rare",
          raw: "",
          implicits: [],
          explicits: ["+1 to Level of all Melee Skills", "12% increased Attack Speed"],
          isSwap: false,
        },
      ],
    });

    const makePeer = (opts: {
      bootsArmourElem: string;
      bootsMs: string;
      bootsDuration?: string;
      bootsExtra?: string[];
      glovesMelee: string;
      glovesFlatPhys: string;
      glovesFlatFire: string;
      glovesAs: string;
      glovesRunes?: string[];
      bootsRunes?: string[];
    }): ParsedPobBuild => ({
      ...makePeerSandblastBuild({ ...BASE_PEER_OPTS }),
      items: [
        {
          slot: "Boots",
          name: "Peer Boots",
          base: "Steel Greaves",
          rarity: "rare",
          raw: "",
          runes: opts.bootsRunes,
          implicits: ["{tags:speed}{range:0.5}Cannot be Chilled"],
          explicits: [
            "Rarity: RARE",
            "Unique ID: abc123",
            "Item Level: 82",
            "Quality: +20%",
            "Sockets: S S",
            "Requires Level 75, 110 Str",
            "Armour: 420",
            "Evasion: 0",
            "Energy Shield: 0",
            "Physical Damage: 10-20",
            "Elemental Damage: 30-40",
            "Critical Hit Chance: 5.00%",
            "Attacks per Second: 1.20",
            "Variant: 1",
            "Selected Variant: 1",
            "Has Alt Variant: true",
            "Corrupted",
            "Mirrored",
            opts.bootsArmourElem,
            opts.bootsMs,
            ...(opts.bootsDuration ? [opts.bootsDuration] : []),
            ...(opts.bootsExtra ?? []),
            "{range:0.5}Bonded: +40% increased Movement Speed",
          ],
          isSwap: false,
        },
        {
          slot: "Gloves",
          name: "Peer Gloves",
          base: "Plate Gauntlets",
          rarity: "rare",
          raw: "",
          runes: opts.glovesRunes,
          fracturedMods: [opts.glovesMelee],
          desecratedMods: [opts.glovesFlatPhys],
          craftedMods: [opts.glovesAs],
          explicits: [opts.glovesFlatFire, opts.glovesMelee], // duplicate on same item -> deduped per peer
          isSwap: false,
        },
      ],
    });

    const peers = [
      {
        label: "P1",
        build: makePeer({
          bootsArmourElem: "{desecrated}30% of Armour also applies to Elemental Damage",
          bootsMs: "{range:0.5}35% increased Movement Speed",
          bootsDuration: "{crafted}15% increased Skill Effect Duration",
          glovesMelee: "{fractured}+2 to Level of all Melee Skills",
          glovesFlatPhys: "Adds 10 to 20 Physical Damage to Attacks",
          glovesFlatFire: "Adds 12 to 24 Fire Damage to Attacks",
          glovesAs: "16% increased Attack Speed",
          bootsRunes: ["Sirrius", "Sirrius"],
          glovesRunes: ["Ulaman's Gaze", "Alacrity"],
        }),
      },
      {
        label: "P2",
        build: makePeer({
          bootsArmourElem: "{tags:defences,armour}40% of Armour also applies to Elemental Damage",
          bootsMs: "30% increased Movement Speed",
          bootsDuration: "20% increased Skill Effect Duration",
          glovesMelee: "+2 to Level of all Melee Skills",
          glovesFlatPhys: "Adds (14-18) to (26-30) Physical Damage to Attacks",
          glovesFlatFire: "Adds 16 to 28 Fire Damage to Attacks",
          glovesAs: "14% increased Attack Speed",
          bootsRunes: ["Sirrius", "Renown"],
          glovesRunes: ["Ulaman's Gaze", "Alacrity"],
        }),
      },
      {
        label: "P3",
        build: makePeer({
          bootsArmourElem: "{rune}50% of Armour also applies to Elemental Damage",
          bootsMs: "{variant:1,2}(30-40)% increased Movement Speed",
          bootsDuration: "25% increased Skill Effect Duration",
          glovesMelee: "+3 to Level of all Melee Skills",
          glovesFlatPhys: "Adds 18 to 30 Physical Damage to Attacks",
          glovesFlatFire: "Adds 20 to 32 Fire Damage to Attacks",
          glovesAs: "20% increased Attack Speed",
          bootsRunes: ["Renown"],
          glovesRunes: ["Alacrity"],
        }),
      },
    ];

    const res = diffParsedBuildAgainstPeers(myBuild, peers);

    // No Bonded: mod leaks (even with leading {range:0.5} tag)
    expect(JSON.stringify(res)).not.toMatch(/Bonded:/i);
    expect(res.my_build_summary.bonded_mods_suppressed).toBe(true);

    // Boots consensus
    const boots = res.gear_consensus.find((g) => g.slot === "Boots")!;
    expect(boots.top_mods).toBeDefined();
    const bootsMods = new Map(boots.top_mods!.map((m) => [m.template, m]));
    expect(bootsMods.get("#% of Armour also applies to Elemental Damage")).toEqual({
      template: "#% of Armour also applies to Elemental Damage",
      peer_count: 3,
      peer_total: 3,
      peer_share_pct: 100,
      median_value: 40,
      your_has_mod: false,
    });
    expect(bootsMods.get("#% increased Movement Speed")).toEqual({
      template: "#% increased Movement Speed",
      peer_count: 3,
      peer_total: 3,
      peer_share_pct: 100,
      median_value: 35,
      your_has_mod: true,
    });
    expect(bootsMods.get("#% increased Skill Effect Duration")).toEqual({
      template: "#% increased Skill Effect Duration",
      peer_count: 3,
      peer_total: 3,
      peer_share_pct: 100,
      median_value: 20,
      your_has_mod: false,
    });
    expect(bootsMods.get("Cannot be Chilled")).toEqual({
      template: "Cannot be Chilled",
      peer_count: 3,
      peer_total: 3,
      peer_share_pct: 100,
      your_has_mod: false,
    });

    // No metadata header ever leaks into top_mods
    for (const m of boots.top_mods!) {
      expect(m.template).not.toMatch(
        /^(?:Rarity:|Unique ID:|Item Level:|Quality:|Sockets:|Requires|Armour:|Evasion:|Energy Shield:|Physical Damage:|Elemental Damage:|Critical Hit Chance:|Attacks per Second:|Variant:|Selected |Has Alt Variant|Corrupted$|Mirrored$)/i,
      );
      expect(m.template).not.toMatch(/[{}]/);
    }

    // Boots top_runes deduped per peer (P1 had 2x Sirrius -> counts as 1 peer)
    expect(boots.top_runes).toEqual([
      { rune: "Renown", peer_count: 2, peer_total: 3, peer_share_pct: 66.7 },
      { rune: "Sirrius", peer_count: 2, peer_total: 3, peer_share_pct: 66.7 },
    ]);

    // Boots themes include Chill / Freeze Immunity and Movement Speed
    const bootsThemes = new Map(boots.dominant_mod_themes.map((t) => [t.theme, t]));
    expect(bootsThemes.get("Chill / Freeze Immunity")).toMatchObject({
      peer_share_pct: 100,
      your_has_theme: false,
    });
    expect(bootsThemes.get("Movement Speed")).toMatchObject({
      peer_share_pct: 100,
      your_has_theme: true,
    });

    // Gloves consensus: +Melee, flat phys (midpoint of 10-20=15, (14-18)-(26-30)=22, 18-30=24 -> median 22), flat fire, attack speed
    const gloves = res.gear_consensus.find((g) => g.slot === "Gloves")!;
    const glovesMods = new Map(gloves.top_mods!.map((m) => [m.template, m]));
    expect(glovesMods.get("+# to Level of all Melee Skills")).toEqual({
      template: "+# to Level of all Melee Skills",
      peer_count: 3,
      peer_total: 3,
      peer_share_pct: 100,
      median_value: 2,
      your_has_mod: true,
    });
    expect(glovesMods.get("Adds # to # Physical Damage to Attacks")).toEqual({
      template: "Adds # to # Physical Damage to Attacks",
      peer_count: 3,
      peer_total: 3,
      peer_share_pct: 100,
      median_value: 22,
      your_has_mod: false,
    });
    expect(glovesMods.get("Adds # to # Fire Damage to Attacks")).toEqual({
      template: "Adds # to # Fire Damage to Attacks",
      peer_count: 3,
      peer_total: 3,
      peer_share_pct: 100,
      median_value: 22,
      your_has_mod: false,
    });
    expect(glovesMods.get("#% increased Attack Speed")).toEqual({
      template: "#% increased Attack Speed",
      peer_count: 3,
      peer_total: 3,
      peer_share_pct: 100,
      median_value: 16,
      your_has_mod: true,
    });

    // Gloves top_runes
    expect(gloves.top_runes).toEqual([
      { rune: "Alacrity", peer_count: 3, peer_total: 3, peer_share_pct: 100 },
      { rune: "Ulaman's Gaze", peer_count: 2, peer_total: 3, peer_share_pct: 66.7 },
    ]);

    // Gloves expanded themes
    const glovesThemes = new Map(gloves.dominant_mod_themes.map((t) => [t.theme, t]));
    expect(glovesThemes.get("Flat Added Physical Damage to Attacks")).toMatchObject({
      peer_share_pct: 100,
      your_has_theme: false,
    });
    expect(glovesThemes.get("Flat Added Elemental Damage to Attacks")).toMatchObject({
      peer_share_pct: 100,
      your_has_theme: false,
    });
    expect(glovesThemes.get("Attack Speed")).toMatchObject({
      peer_share_pct: 100,
      your_has_theme: true,
    });

    // Empty slot omits top_mods and top_runes
    const belt = res.gear_consensus.find((g) => g.slot === "Belt")!;
    expect(belt.top_mods).toBeUndefined();
    expect(belt.top_runes).toBeUndefined();
  });

  it("caps top_mods at 12 and top_runes at 6 per slot sorted by peer_count desc then alphabetically", () => {
    const myBuild = makeParsedBuild({ items: [] });
    const peerItems = (extraMods: string[], runes: string[]): ParsedPobBuild["items"] => [
      {
        slot: "Body Armour",
        name: "Loaded Plate",
        base: "Ornate Plate",
        rarity: "rare",
        raw: "",
        runes,
        implicits: [],
        explicits: extraMods,
        isSwap: false,
      },
    ];
    const names = [
      "Alpha",
      "Beta",
      "Gamma",
      "Delta",
      "Epsilon",
      "Zeta",
      "Eta",
      "Theta",
      "Iota",
      "Kappa",
      "Lambda",
      "Mu",
      "Nu",
      "Xi",
      "Omicron",
    ];
    const modsA = names.map((n) => `+10 to ${n}`);
    const runesA = ["Rune H", "Rune G", "Rune F", "Rune E", "Rune D", "Rune C", "Rune B", "Rune A"];
    const res = diffParsedBuildAgainstPeers(myBuild, [
      { label: "P1", build: { ...makePeerSandblastBuild({ ...BASE_PEER_OPTS }), items: peerItems(modsA, runesA) } },
      {
        label: "P2",
        build: {
          ...makePeerSandblastBuild({ ...BASE_PEER_OPTS }),
          items: peerItems(["+20 to Zeta", "+30 to Alpha"], ["Rune G", "Rune B"]),
        },
      },
    ]);

    const body = res.gear_consensus.find((g) => g.slot === "Body Armour")!;
    expect(body.top_mods).toHaveLength(12);
    expect(body.top_mods!.slice(0, 4).map((m) => [m.template, m.peer_count, m.median_value])).toEqual([
      ["+# to Alpha", 2, 20],
      ["+# to Zeta", 2, 15],
      ["+# to Beta", 1, 10],
      ["+# to Delta", 1, 10],
    ]);
    expect(body.top_runes).toHaveLength(6);
    expect(body.top_runes!.map((r) => [r.rune, r.peer_count])).toEqual([
      ["Rune B", 2],
      ["Rune G", 2],
      ["Rune A", 1],
      ["Rune C", 1],
      ["Rune D", 1],
      ["Rune E", 1],
    ]);
  });
});

describe("Peer diff: top_enchants, corrupted-search warnings & peer_base_defences", () => {
  it("extracts non-rune {enchant} lines separately from rune enchants/explicits and warns not to filter out corrupted: true", () => {
    const myBuild = makeParsedBuild({
      items: [
        {
          slot: "Gloves",
          name: "My Gloves",
          base: "Commander Gauntlets",
          rarity: "rare",
          raw: [
            "Rarity: RARE",
            "My Gloves",
            "Commander Gauntlets",
            "Implicits: 1",
            "{enchant}{rune}8% increased Attack Speed",
            "+90 to maximum Life",
          ].join("\n"),
          implicits: ["8% increased Attack Speed"],
          explicits: ["+90 to maximum Life"],
          runes: ["Idol of Sirrius"],
          isSwap: false,
        },
        {
          slot: "Helmet",
          name: "My Helm",
          base: "Vaal Greaves",
          rarity: "rare",
          raw: [
            "Rarity: RARE",
            "My Helm",
            "Vaal Greaves",
            "Implicits: 1",
            "{enchant}+1% to Maximum Fire Resistance",
            "+80 to maximum Life",
            "Corrupted",
          ].join("\n"),
          corrupted: true,
          implicits: ["+1% to Maximum Fire Resistance"],
          explicits: ["+80 to maximum Life"],
          isSwap: false,
        },
      ],
    });

    const mkGlovesPeer = (label: string, enchantLine: string | null, corrupted: boolean) => ({
      label,
      build: {
        ...makePeerSandblastBuild({ ...BASE_PEER_OPTS }),
        items: [
          {
            slot: "Gloves",
            name: `${label} Gloves`,
            base: "Commander Gauntlets",
            rarity: "rare",
            corrupted,
            raw: [
              "Rarity: RARE",
              `${label} Gloves`,
              "Commander Gauntlets",
              `Implicits: ${enchantLine ? 2 : 1}`,
              ...(enchantLine ? [enchantLine] : []),
              "{enchant}{rune}8% increased Attack Speed",
              "+100 to maximum Life",
              ...(corrupted ? ["Corrupted"] : []),
            ].join("\n"),
            implicits: [
              ...(enchantLine ? [enchantLine.replace(/\{[^}]*\}/g, "")] : []),
              "8% increased Attack Speed",
            ],
            explicits: ["+100 to maximum Life"],
            runes: ["Idol of Sirrius"],
            isSwap: false,
          },
          {
            slot: "Helmet",
            name: `${label} Helm`,
            base: "Vaal Greaves",
            rarity: "rare",
            corrupted: true,
            raw: [
              "Rarity: RARE",
              `${label} Helm`,
              "Vaal Greaves",
              "Implicits: 1",
              "{enchant}+2% to Maximum Fire Resistance",
              "+80 to maximum Life",
              "Corrupted",
            ].join("\n"),
            implicits: ["+2% to Maximum Fire Resistance"],
            explicits: ["+80 to maximum Life"],
            isSwap: false,
          },
        ],
      },
    });

    const peers = [
      mkGlovesPeer("P1", "{enchant}+2 to Maximum Frenzy Charges", true),
      mkGlovesPeer("P2", "{enchant}+1 to Maximum Frenzy Charges", true),
      mkGlovesPeer("P3", "{enchant}+1% to Maximum Cold Resistance", false),
      mkGlovesPeer("P4", null, false),
      mkGlovesPeer("P5", null, false),
    ];

    const res = diffParsedBuildAgainstPeers(myBuild, peers);
    const gloves = res.gear_consensus.find((g) => g.slot === "Gloves")!;
    expect(gloves.top_enchants).toEqual([
      {
        template: "+# to Maximum Frenzy Charges",
        peer_count: 2,
        peer_total: 5,
        peer_share_pct: 40,
        your_has_enchant: false,
        corrupted_share_pct: 100,
      },
      {
        template: "+#% to Maximum Cold Resistance",
        peer_count: 1,
        peer_total: 5,
        peer_share_pct: 20,
        your_has_enchant: false,
        corrupted_share_pct: 0,
      },
    ]);

    // Non-rune enchant is NOT duplicated in top_mods, and rune enchant is NOT in top_enchants
    expect(gloves.top_mods?.some((m) => /Maximum Frenzy Charges/i.test(m.template))).toBe(false);
    expect(gloves.top_enchants?.some((e) => /Attack Speed/i.test(e.template))).toBe(false);

    // Helmet: you already have +#% to Maximum Fire Resistance -> your_has_enchant: true, no plan warning
    const helmet = res.gear_consensus.find((g) => g.slot === "Helmet")!;
    expect(helmet.top_enchants).toEqual([
      {
        template: "+#% to Maximum Fire Resistance",
        peer_count: 5,
        peer_total: 5,
        peer_share_pct: 100,
        your_has_enchant: true,
        corrupted_share_pct: 100,
      },
    ]);

    // Belt with no enchants omits top_enchants
    const belt = res.gear_consensus.find((g) => g.slot === "Belt")!;
    expect(belt.top_enchants).toBeUndefined();

    // Prioritized plan warns NOT to filter out corrupted: true for Frenzy Charge Gloves (2/5 = 40%),
    // and does NOT warn for Cold Resistance (only 1/5 peers when peerTotal >= 3) or Helmet (already owned)
    expect(
      res.prioritized_plan.some(
        (a) =>
          a.category === "gear" &&
          a.priority === "high" &&
          /corrupted:\s*true/i.test(a.summary) &&
          /Gloves/i.test(a.summary) &&
          /Maximum Frenzy Charges/i.test(a.summary),
      ),
    ).toBe(true);
    expect(res.prioritized_plan.some((a) => /Maximum Cold Resistance/i.test(a.summary))).toBe(false);
    expect(res.prioritized_plan.some((a) => /corrupted:\s*true/i.test(a.summary) && /Helmet/i.test(a.summary))).toBe(
      false,
    );
  });

  it("caps top_enchants at 6 per slot and reports mixed corrupted_share_pct accurately", () => {
    const myBuild = makeParsedBuild({ items: [] });
    const enchLines = [
      "{enchant}+1 to Strength",
      "{enchant}+1 to Dexterity",
      "{enchant}+1 to Intelligence",
      "{enchant}+1 to Maximum Life",
      "{enchant}+1 to Maximum Mana",
      "{enchant}+1 to Armour",
      "{enchant}+1 to Evasion",
      "{enchant}+1 to Accuracy",
    ];
    const mkPeer = (label: string, lines: string[], corrupted: boolean) => ({
      label,
      build: {
        ...makePeerSandblastBuild({ ...BASE_PEER_OPTS }),
        items: [
          {
            slot: "Gloves",
            name: label,
            base: "Commander Gauntlets",
            rarity: "rare",
            corrupted,
            raw: ["Rarity: RARE", label, "Commander Gauntlets", `Implicits: ${lines.length}`, ...lines].join("\n"),
            implicits: [],
            explicits: [],
            isSwap: false,
          },
        ],
      },
    });
    const res = diffParsedBuildAgainstPeers(myBuild, [
      mkPeer("P1", enchLines, true),
      mkPeer("P2", ["{enchant}+2 to Strength"], false),
    ]);
    const gloves = res.gear_consensus.find((g) => g.slot === "Gloves")!;
    expect(gloves.top_enchants).toHaveLength(6);
    expect(gloves.top_enchants![0]).toEqual({
      template: "+# to Strength",
      peer_count: 2,
      peer_total: 2,
      peer_share_pct: 100,
      your_has_enchant: false,
      corrupted_share_pct: 50,
    });
  });

  it("computes peer_base_defences across armour and shield slots from bases-1.0.json and raw header fallback", () => {
    const myBuild = makeParsedBuild({ items: [] });
    const peers = [
      {
        label: "P1",
        build: {
          ...makePeerSandblastBuild({ ...BASE_PEER_OPTS }),
          items: [
            { slot: "Gloves", name: "G1", base: "Commander Gauntlets", rarity: "rare", raw: "", implicits: [], explicits: [], isSwap: false },
            { slot: "Boots", name: "B1", base: "Vaal Greaves", rarity: "rare", raw: "", implicits: [], explicits: [], isSwap: false },
            { slot: "Weapon 2", name: "Svalinn", base: "Crucible Tower Shield", rarity: "unique", raw: "", implicits: [], explicits: [], isSwap: false },
            { slot: "Body Armour", name: "Custom Armour", base: "Mystery Plate", rarity: "rare", raw: "Rarity: RARE\nCustom Armour\nMystery Plate\nArmour: 600\nEnergy Shield: 200", implicits: [], explicits: [], isSwap: false },
          ],
        },
      },
      {
        label: "P2",
        build: {
          ...makePeerSandblastBuild({ ...BASE_PEER_OPTS }),
          items: [
            { slot: "Gloves", name: "G2", base: "Commander Gauntlets", rarity: "rare", raw: "", implicits: [], explicits: [], isSwap: false },
            { slot: "Boots", name: "B2", base: "Vaal Greaves", rarity: "rare", raw: "", implicits: [], explicits: [], isSwap: false },
            { slot: "Weapon 2", name: "Blazon", base: "Blazon Crest Shield", rarity: "rare", raw: "", implicits: [], explicits: [], isSwap: false },
            { slot: "Body Armour", name: "Robe", base: "Vile Robe", rarity: "rare", raw: "", implicits: [], explicits: [], isSwap: false },
          ],
        },
      },
      {
        label: "P3",
        build: {
          ...makePeerSandblastBuild({ ...BASE_PEER_OPTS }),
          items: [
            { slot: "Gloves", name: "G3", base: "Grim Gloves", rarity: "rare", raw: "", implicits: [], explicits: [], isSwap: false },
            { slot: "Boots", name: "B3", base: "Vaal Greaves", rarity: "rare", raw: "", implicits: [], explicits: [], isSwap: false },
            { slot: "Weapon 2", name: "Svalinn", base: "Crucible Tower Shield", rarity: "unique", raw: "", implicits: [], explicits: [], isSwap: false },
            { slot: "Body Armour", name: "Plate", base: "Ornate Plate", rarity: "rare", raw: "", implicits: [], explicits: [], isSwap: false },
          ],
        },
      },
    ];

    const res = diffParsedBuildAgainstPeers(myBuild, peers);
    expect(res.gear_consensus.find((g) => g.slot === "Gloves")!.peer_base_defences).toEqual([
      { archetype: "armour_evasion", peer_count: 2, peer_share_pct: 66.7 },
      { archetype: "es", peer_count: 1, peer_share_pct: 33.3 },
    ]);
    expect(res.gear_consensus.find((g) => g.slot === "Boots")!.peer_base_defences).toEqual([
      { archetype: "armour", peer_count: 3, peer_share_pct: 100 },
    ]);
    expect(res.gear_consensus.find((g) => g.slot === "Weapon 2")!.peer_base_defences).toEqual([
      { archetype: "armour", peer_count: 2, peer_share_pct: 66.7 },
      { archetype: "armour_es", peer_count: 1, peer_share_pct: 33.3 },
    ]);
    expect(res.gear_consensus.find((g) => g.slot === "Body Armour")!.peer_base_defences).toEqual([
      { archetype: "armour", peer_count: 1, peer_share_pct: 33.3 },
      { archetype: "armour_es", peer_count: 1, peer_share_pct: 33.3 },
      { archetype: "es", peer_count: 1, peer_share_pct: 33.3 },
    ]);
    // Non-armour slots omit peer_base_defences
    expect(res.gear_consensus.find((g) => g.slot === "Ring 1")!.peer_base_defences).toBeUndefined();
  });
});
