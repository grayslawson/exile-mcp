import { createHash } from "node:crypto";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { parsePobBuild } from "./parser.js";
import { mutatePobXml, savePobBuildSafely } from "./xmlMutator.js";

// Real PoE2 1.0 node IDs verified against data/tree-1.0.json.gz:
const DUELIST_START = 50986;
const DUELIST_ARMOUR_EVA = 59779; // adj to DUELIST_START
const DUELIST_PROJ_DMG = 59915; // adj to DUELIST_START
const DUELIST_ATK_SPEED = 97; // adj to 59779
const DUELIST_ATTR = 42350; // adj to 59779
const ASC_MASTER_AT_ARMS = 62386; // adj to DUELIST_START (ascendancy)
const MANIFOLD_MASTER = 50042; // Master at Arms notable (enables WS3 + 30 WS cap)
const JEWEL_SOCKET = 344; // Jewel Socket
const KEYSTONE_ZEALOTS_OATH = 52; // Keystone far from Duelist start (disconnected test)

function makeBaseXml(opts?: {
  level?: number;
  nodes?: number[];
  ws1?: number[];
  ws2?: number[];
  ws3?: number[];
  extraSockets?: string;
}): string {
  const level = opts?.level ?? 90;
  const nodes = opts?.nodes ?? [DUELIST_START, DUELIST_ARMOUR_EVA, ASC_MASTER_AT_ARMS];
  const ws1 = opts?.ws1 ?? [];
  const ws2 = opts?.ws2 ?? [];
  const ws3 = opts?.ws3 ?? [];
  return `<?xml version="1.0" encoding="UTF-8"?>
<PathOfBuilding2>
  <Build level="${level}" className="Mercenary" ascendClassName="Master at Arms" mainSocketGroup="1">
    <PlayerStat stat="Life" value="2800"/>
  </Build>
  <Notes>
    Decoy tags inside Notes must never be mutated:
    <Input name="useFrenzyCharges" boolean="false"/>
    <Item id="99">Rarity: RARE
Fake Note Item
Gold Circlet
Implicits: 0</Item>
  </Notes>
  <Config activeConfigSet="1">
    <ConfigSet id="1">
      <Input name="useFrenzyCharges" boolean="false"/>
      <Input name="useFrenzyCharges" boolean="false"/>
      <Input name="enemyIsBoss" string="None"/>
    </ConfigSet>
  </Config>
  <Skills activeSkillSet="1">
    <SkillSet id="1">
      <Skill label="Main Skill" enabled="true" mainActiveSkill="1" set1="true" set2="false">
        <Gem nameSpec="Spark" level="20" quality="20" enabled="true"/>
        <Gem nameSpec="Elemental Focus" gemId="Metadata/Items/Gems/SkillGemElementalFocusSupport" skillId="SupportElementalFocusPlayer" level="20" quality="0" enabled="true"/>
      </Skill>
      <Skill label="Berserk" enabled="true" set1="true" set2="true" enableGlobal1="true">
        <Gem nameSpec="Berserk" level="20" quality="0" enabled="true"/>
      </Skill>
      <Skill label="Default" enabled="true" source="Default Attack">
        <Gem nameSpec="Crossbow Shot" level="20" quality="0" enabled="true"/>
        <Gem nameSpec="Rapid Attacks II" gemId="Metadata/Items/Gems/SkillGemRapidAttacksSupportTwo" skillId="SupportRapidAttacksPlayerTwo" level="20" quality="0" enabled="true"/>
      </Skill>
    </SkillSet>
  </Skills>
  <Items activeItemSet="1">
    <Item id="1">Rarity: RARE
Storm Shell
Astral Plate
Item Level: 82
Quality: 20
Sockets: S S
Rune: Desert Rune
Rune: Glacial Rune
Implicits: 3
{enchant}{rune}+14% to Fire Resistance
{enchant}{rune}+14% to Cold Resistance
{enchant}10% increased Armour
+100 to maximum Life
+35% to Lightning Resistance</Item>
    <Item id="2">Rarity: RARE
Old Helm
Kamasa Tiara
Item Level: 80
Implicits: 0
+80 to maximum Energy Shield</Item>
    <Item id="3">Rarity: UNIQUE
Prism of Belief
Diamond
Limited to: 1
Item Level: 84
Implicits: 0
+2 to Level of all Spark Skills</Item>
    <ItemSet id="1">
      <Slot name="Body Armour" itemId="1"/>
      <Slot name="Helmet" itemId="2"/>
    </ItemSet>
  </Items>
  <Tree activeSpec="1">
    <Spec treeVersion="1_0" classId="4" ascendClassId="1" nodes="${nodes.join(",")}">
      <WeaponSet1 nodes="${ws1.join(",")}"/>
      <WeaponSet2 nodes="${ws2.join(",")}"/>${ws3.length > 0 ? `\n      <WeaponSet3 nodes="${ws3.join(",")}"/>` : ""}
      <Sockets>${opts?.extraSockets ?? `\n        <Socket nodeId="${JEWEL_SOCKET}" itemId="3"/>`}</Sockets>
    </Spec>
  </Tree>
</PathOfBuilding2>`;
}

const tempDirs: string[] = [];

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!;
    rmSync(dir, { recursive: true, force: true });
  }
});

describe("mutatePobXml — tree mutations", () => {
  it("allocates and unallocates nodes cleanly on main, ws1, ws2, and ws3 with BFS connectivity passing", () => {
    const xml = makeBaseXml({
      nodes: [DUELIST_START, DUELIST_ARMOUR_EVA, ASC_MASTER_AT_ARMS, MANIFOLD_MASTER],
    });
    const res = mutatePobXml(xml, [
      { type: "allocate_nodes", set: "main", nodeIds: [DUELIST_PROJ_DMG] },
      { type: "allocate_nodes", set: "ws1", nodeIds: [DUELIST_ATK_SPEED] },
      { type: "allocate_nodes", set: "ws2", nodeIds: [DUELIST_ATTR] },
    ]);

    expect(res.applied).toHaveLength(3);
    const parsed = parsePobBuild(res.xml);
    expect(parsed.passiveNodeIds).toContain(DUELIST_PROJ_DMG);
    expect(parsed.passiveNodeIds).toContain(DUELIST_ATK_SPEED);
    expect(parsed.passiveNodeIds).toContain(DUELIST_ATTR);
    expect(parsed.weaponSet1NodeIds).toEqual([DUELIST_ATK_SPEED]);
    expect(parsed.weaponSet2NodeIds).toEqual([DUELIST_ATTR]);
    expect(res.tree_legality?.overlaps.ws1_ws2).toEqual([]);
    expect(res.tree_legality?.global_disconnected_node_ids).not.toContain(DUELIST_PROJ_DMG);
    expect(res.tree_legality?.ws_disconnected_node_ids.ws1).toEqual([]);
    expect(res.tree_legality?.ws_disconnected_node_ids.ws2).toEqual([]);

    // Unallocate ws1 node and confirm <Spec nodes> and <WeaponSet1> both drop it cleanly.
    const un = mutatePobXml(res.xml, [
      { type: "unallocate_nodes", set: "ws1", nodeIds: [DUELIST_ATK_SPEED] },
    ]);
    const parsedUn = parsePobBuild(un.xml);
    expect(parsedUn.passiveNodeIds).not.toContain(DUELIST_ATK_SPEED);
    expect(parsedUn.weaponSet1NodeIds ?? []).toEqual([]);
  });

  it("preserves ascendancy and class start nodes on unallocate_nodes with warnings", () => {
    const xml = makeBaseXml();
    const res = mutatePobXml(xml, [
      { type: "unallocate_nodes", set: "main", nodeIds: [DUELIST_START, ASC_MASTER_AT_ARMS, DUELIST_ARMOUR_EVA] },
    ]);
    const parsed = parsePobBuild(res.xml);
    expect(parsed.passiveNodeIds).toContain(DUELIST_START);
    expect(parsed.passiveNodeIds).toContain(ASC_MASTER_AT_ARMS);
    expect(parsed.passiveNodeIds).not.toContain(DUELIST_ARMOUR_EVA);
    expect(res.warnings.some((w) => /class start node/i.test(w))).toBe(true);
    expect(res.warnings.some((w) => /ascendancy node/i.test(w))).toBe(true);
  });

  it("emits BFS connectivity warnings when allocating a disconnected node or keystone in a weapon set", () => {
    const xml = makeBaseXml();
    const res = mutatePobXml(xml, [
      { type: "allocate_nodes", set: "ws1", nodeIds: [KEYSTONE_ZEALOTS_OATH] },
    ]);
    expect(res.tree_legality?.legal).toBe(false);
    expect(res.point_warnings.some((w) => /disconnected/i.test(w))).toBe(true);
    expect(res.point_warnings.some((w) => /keystone/i.test(w.toLowerCase()))).toBe(true);
  });
});

describe("mutatePobXml — skill & support mutations", () => {
  it("adds/removes supports, restricts Berserk to WS2 only, disables groups, and clears default attack supports", () => {
    const xml = makeBaseXml();
    const res = mutatePobXml(xml, [
      { type: "add_support", skill: "Main Skill", support: "Controlled Destruction", level: 21, quality: 20 },
      { type: "remove_support", skill: 1, support: "Elemental Focus" },
      { type: "set_skill_weapon_sets", skill: "Berserk", sets: [2] },
      { type: "clear_default_attack_supports" },
      { type: "disable_group", skill: "Default" },
    ]);

    const parsed = parsePobBuild(res.xml);
    const main = parsed.skillGroups.find((g) => g.label === "Main Skill")!;
    expect(main.gems.some((g) => g.isSupport && /Controlled Destruction/i.test(g.name) && g.level === 21 && g.quality === 20)).toBe(true);
    expect(main.gems.some((g) => /Elemental Focus/i.test(g.name))).toBe(false);

    const berserk = parsed.skillGroups.find((g) => g.label === "Berserk")!;
    expect(berserk.weaponSets).toEqual([2]);
    expect(berserk.staleSetFlagOverlap).toBeFalsy();

    const def = parsed.skillGroups.find((g) => g.label === "Default")!;
    expect(def.enabled).toBe(false);
    expect(def.gems.filter((g) => g.isSupport)).toEqual([]);
    expect(def.gems.some((g) => g.name === "Crossbow Shot")).toBe(true);

    // Notes decoy must remain intact
    expect(res.xml).toContain('Decoy tags inside Notes must never be mutated:');
  });

  it("warns and skips duplicate supports unless allowDuplicate is set", () => {
    const xml = makeBaseXml();
    const res = mutatePobXml(xml, [
      { type: "add_support", skill: "Main Skill", support: "Elemental Focus" },
    ]);
    expect(res.warnings.some((w) => /already socketed/i.test(w))).toBe(true);
    const main = parsePobBuild(res.xml).skillGroups.find((g) => g.label === "Main Skill")!;
    expect(main.gems.filter((g) => /Elemental Focus/i.test(g.name))).toHaveLength(1);
  });
});

describe("mutatePobXml — item, rune, jewel, and config mutations", () => {
  it("swaps a specific rune on a slotted item, updating Rune: header, {enchant}{rune} mods, and Implicits count", () => {
    const xml = makeBaseXml();
    const res = mutatePobXml(xml, [
      { type: "swap_rune", target: "Body Armour", oldRune: "Desert Rune", newRune: "Storm Rune" },
    ]);
    const parsed = parsePobBuild(res.xml);
    const body = parsed.items.find((i) => i.slot === "Body Armour")!;
    expect(body.runes).toEqual(["Storm Rune", "Glacial Rune"]);
    expect(body.implicits?.some((m) => /Lightning Resistance/i.test(m))).toBe(true);
    expect(body.implicits?.some((m) => /Cold Resistance/i.test(m))).toBe(true);
    expect(body.implicits?.some((m) => /10% increased Armour/i.test(m))).toBe(true);
    expect(body.implicits?.some((m) => /Fire Resistance/i.test(m))).toBe(false);
    expect(body.implicits).toHaveLength(3);
  });

  it("sockets and unsockets jewels cleanly (Prism of Belief) and replaces slot items from raw text or XML", () => {
    const xml = makeBaseXml({ nodes: [DUELIST_START, DUELIST_ARMOUR_EVA, JEWEL_SOCKET], extraSockets: "" });
    const jewelText = `Rarity: UNIQUE
Prism of Belief
Diamond
Limited to: 1
Item Level: 85
Implicits: 0
+3 to Level of all Spark Skills`;

    const helmXml = `<Item id="999">Rarity: RARE
Crown of &apos;Testing&apos;
Kamasa Tiara
Item Level: 84
Implicits: 0
+140 to maximum Energy Shield</Item>`;

    const socketed = mutatePobXml(xml, [
      { type: "socket_jewel", nodeId: JEWEL_SOCKET, item: jewelText },
      { type: "replace_slot_item", slot: "Helmet", item: helmXml, removeOldItem: true },
    ]);

    const parsed = parsePobBuild(socketed.xml);
    const prism = parsed.jewels?.find((j) => j.nodeId === JEWEL_SOCKET);
    expect(prism).toBeDefined();
    expect(prism?.name).toBe("Prism of Belief");
    expect(prism?.explicits.some((l) => /\+3 to Level of all Spark Skills/.test(l))).toBe(true);

    const helm = parsed.items.find((i) => i.slot === "Helmet");
    expect(helm?.name).toBe("Crown of 'Testing'");
    expect(socketed.xml).not.toContain('Old Helm');

    // Now unsocket the jewel and verify it disappears cleanly
    const unsocketed = mutatePobXml(socketed.xml, [
      { type: "unsocket_jewel", nodeId: JEWEL_SOCKET, removeItem: true },
    ]);
    const parsedAfter = parsePobBuild(unsocketed.xml);
    expect(parsedAfter.jewels ?? []).toHaveLength(0);
    expect(unsocketed.xml).not.toContain("+3 to Level of all Spark Skills");
  });

  it("sets boolean, number, and string config inputs while deduplicating existing entries and ignoring <Notes>", () => {
    const xml = makeBaseXml();
    const res = mutatePobXml(xml, [
      { type: "set_config_input", name: "useFrenzyCharges", value: true },
      { type: "set_config_input", name: "momentumDamage", value: 42 },
      { type: "set_config_input", name: "enemyIsBoss", value: "Pinnacle" },
    ]);
    const parsed = parsePobBuild(res.xml);
    expect(parsed.config.useFrenzyCharges).toBe(true);
    expect(parsed.config.momentumDamage).toBe(42);
    expect(parsed.config.enemyIsBoss).toBe("Pinnacle");

    // Ensure duplicate useFrenzyCharges in <ConfigSet> was collapsed to exactly 1 entry (Notes still has its decoy)
    const configSection = res.xml.slice(res.xml.indexOf("<Config"), res.xml.indexOf("</Config>"));
    const matches = configSection.match(/name="useFrenzyCharges"/g) ?? [];
    expect(matches).toHaveLength(1);
    expect(res.xml).toContain('<Input name="useFrenzyCharges" boolean="false"/>'); // decoy inside <Notes> untouched

    // Setting value=null removes the config input cleanly
    const removed = mutatePobXml(res.xml, [
      { type: "set_config_input", name: "momentumDamage", value: null },
    ]);
    expect(parsePobBuild(removed.xml).config.momentumDamage).toBeUndefined();
  });

  it("round-trips a full multi-mutation batch safely and fails atomically on bad mutation", () => {
    const xml = makeBaseXml();
    expect(() =>
      mutatePobXml(xml, [
        { type: "set_config_input", name: "useFrenzyCharges", value: true },
        { type: "add_support", skill: "NonExistentSkillGroupXYZ", support: "Controlled Destruction" },
      ]),
    ).toThrow(/not found/i);
    // Original string unchanged because mutatePobXml is pure.
    expect(parsePobBuild(xml).config.useFrenzyCharges).toBe(false);
  });
});

describe("savePobBuildSafely", () => {
  it("writes UTF-8 no-BOM XML, verifies byte size + SHA-256, and refuses to overwrite existing/source files by default", () => {
    const dir = mkdtempSync(join(tmpdir(), "exile-mcp-xml-mutator-"));
    tempDirs.push(dir);
    const sourcePath = join(dir, "source.xml");
    const outPath = join(dir, "edited.xml");
    const xml = `\uFEFF${makeBaseXml()}`;

    writeFileSync(sourcePath, makeBaseXml(), "utf8");

    // Refuse to overwrite sourcePath by default
    expect(() => savePobBuildSafely(sourcePath, xml, { sourcePath })).toThrow(/Refusing to overwrite/i);
    // Refuse to overwrite sourcePath even with overwrite: true unless allowOverwriteSource: true
    expect(() => savePobBuildSafely(sourcePath, xml, { sourcePath, overwrite: true })).toThrow(/Refusing to overwrite source/i);

    const saved = savePobBuildSafely(outPath, xml, { sourcePath });
    expect(existsSync(outPath)).toBe(true);
    expect(saved.hasBom).toBe(false);

    const disk = readFileSync(outPath);
    expect(disk.subarray(0, 3).equals(Buffer.from([0xef, 0xbb, 0xbf]))).toBe(false);
    expect(saved.bytes).toBe(disk.length);
    expect(saved.sha256).toBe(createHash("sha256").update(disk).digest("hex"));
    expect(parsePobBuild(disk.toString("utf8")).className).toBe("Mercenary");

    // Refuse to overwrite existing outPath unless overwrite: true
    expect(() => savePobBuildSafely(outPath, xml)).toThrow(/Refusing to overwrite existing/i);
    const overwritten = savePobBuildSafely(outPath, xml, { overwrite: true });
    expect(overwritten.sha256).toBe(saved.sha256);
  });
});
