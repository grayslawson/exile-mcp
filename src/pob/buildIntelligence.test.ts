import { describe, expect, it } from "vitest";
import { checkPoe2Copy } from "../knowledge/glossary.js";
import { auditPobBuild, GIANTS_BLOOD_NODE_ID } from "./audit.js";
import {
  classifyDamageCadence,
  computeSlotConstraints,
  detectBuildInteractions,
} from "./buildIntelligence.js";
import { parsePobBuild } from "./parser.js";
import type { PobTreeAnalysis } from "./tree.js";

const EVISCERATE_MASTER_AT_ARMS_XML = `<PathOfBuilding2>
  <Build className="Duelist" ascendClassName="Master at Arms" level="94" mainSocketGroup="1">
    <PlayerStat stat="CombinedDPS" value="420000"/>
    <PlayerStat stat="TotalDPS" value="420000"/>
    <PlayerStat stat="AverageDamage" value="280000"/>
    <PlayerStat stat="Speed" value="1.5"/>
    <PlayerStat stat="TotalEHP" value="48000"/>
    <PlayerStat stat="Life" value="3600"/>
    <PlayerStat stat="EnergyShield" value="800"/>
    <PlayerStat stat="Spirit" value="140"/>
    <PlayerStat stat="SpiritUnreserved" value="20"/>
    <PlayerStat stat="Str" value="160"/>
    <PlayerStat stat="ReqStr" value="145"/>
    <PlayerStat stat="Dex" value="150"/>
    <PlayerStat stat="ReqDex" value="135"/>
    <PlayerStat stat="Int" value="90"/>
    <PlayerStat stat="ReqInt" value="75"/>
    <PlayerStat stat="Armour" value="9500"/>
    <PlayerStat stat="EffectiveBlockChance" value="50"/>
    <PlayerStat stat="FireResist" value="75"/>
    <PlayerStat stat="FireResistOverCap" value="0"/>
    <PlayerStat stat="ColdResist" value="75"/>
    <PlayerStat stat="ColdResistOverCap" value="15"/>
    <PlayerStat stat="LightningResist" value="75"/>
    <PlayerStat stat="LightningResistOverCap" value="22"/>
    <PlayerStat stat="ChaosResist" value="71"/>
    <PlayerStat stat="ChaosResistOverCap" value="0"/>
  </Build>
  <Skills activeSkillSet="1">
    <SkillSet id="1">
      <Skill enabled="true">
        <Gem nameSpec="Eviscerate" level="20" quality="20" enabled="true"/>
        <Gem nameSpec="Fist of War" gemId="Metadata/Items/Gems/SupportGemFistOfWar" level="1" enabled="true"/>
        <Gem nameSpec="Brutality" gemId="Metadata/Items/Gems/SupportGemBrutality" level="1" enabled="true"/>
      </Skill>
      <Skill enabled="true">
        <Gem nameSpec="Parry" level="20" quality="0" enabled="true"/>
      </Skill>
    </SkillSet>
  </Skills>
  <Tree activeSpec="1">
    <Spec treeVersion="1_0" classId="4" ascendClassId="3" nodes="2397,19546"/>
  </Tree>
  <Items activeItemSet="1">
    <Item id="1">Rarity: UNIQUE
Viper Cap
Lace Hood
Item Level: 82
Implicits: 0
Count as Surrounded while fewer Enemies are nearby
+20 to Dexterity</Item>
    <Item id="2">Rarity: UNIQUE
Morior Invictus
Grand Regalia
Item Level: 84
Sockets: S S S S
Rune: Desert Rune
Rune: Glacial Rune
Rune: Storm Rune
Rune: Soul Core of Tacati
Implicits: 0
+5% to all Elemental Resistances per Socketed Rune
+6 to all Attributes per Socketed Rune</Item>
    <Item id="3">Rarity: RARE
Doom Torc
Solar Amulet
Item Level: 82
Implicits: 2
{enchant}Allocates Crushing Verdict
+15 to Spirit
+32 to Spirit
+3 to Level of all Melee Skills
+18 to all Attributes</Item>
    <Item id="4">Rarity: RARE
Iron Band
Amethyst Ring
Item Level: 82
Implicits: 1
+13% to Chaos Resistance
+16% to all Elemental Resistances
+13% to Fire Resistance
+75 to maximum Life
+22 to Strength</Item>
    <Item id="5">Rarity: UNIQUE
Greentusk
War Spear
Item Level: 82
Implicits: 0
Consumes Parried for massive hit damage</Item>
    <Item id="6">Rarity: RARE
Main Blade
Gladius
Item Level: 82
Implicits: 0
140% increased Physical Damage</Item>
    <Item id="7">Rarity: RARE
Iron Buckler
Painted Buckler
Item Level: 82
Implicits: 0
+80 to maximum Life
+18% to Cold Resistance</Item>
    <Item id="8">Rarity: MAGIC
Seething Life Flask
Ultimate Life Flask
Implicits: 0</Item>
    <ItemSet id="1">
      <Slot name="Helmet" itemId="1"/>
      <Slot name="Body Armour" itemId="2"/>
      <Slot name="Amulet" itemId="3"/>
      <Slot name="Ring 2" itemId="4"/>
      <Slot name="Weapon 1" itemId="6"/>
      <Slot name="Weapon 2" itemId="7"/>
      <Slot name="Weapon 1 Swap" itemId="5"/>
      <Slot name="Flask 1" itemId="8"/>
    </ItemSet>
  </Items>
</PathOfBuilding2>`;

describe("buildIntelligence - Eviscerate Master at Arms fixture", () => {
  it("classifies Eviscerate + Greentusk as per_hit_burst with AS guardrails", () => {
    const build = parsePobBuild(EVISCERATE_MASTER_AT_ARMS_XML);
    const audit = auditPobBuild(build);

    expect(audit.scaling_profile).toBeDefined();
    expect(audit.scaling_profile!.cadence).toBe("per_hit_burst");
    expect(audit.scaling_profile!.primary_damage_metric).toBe("AverageDamage");
    expect(audit.scaling_profile!.attack_speed_value).toBe("low_or_trap");
    expect(audit.scaling_profile!.reasons.some((r) => /greentusk/i.test(r))).toBe(true);
    expect(audit.scaling_profile!.reasons.some((r) => /eviscerate/i.test(r))).toBe(true);
    expect(audit.scaling_profile!.scaling_guardrails.some((g) => /attack speed/i.test(g))).toBe(true);
    expect(audit.scaling_profile!.scaling_guardrails.some((g) => /AverageDamage/i.test(g))).toBe(true);
  });

  it("detects Viper Cap + Surrounded, Greentusk swap, and Morior Invictus sockets with build_defining locks", () => {
    const build = parsePobBuild(EVISCERATE_MASTER_AT_ARMS_XML);
    const audit = auditPobBuild(build);
    const interactions = audit.build_interactions!;

    expect(interactions.interactions.some((i) => i.id === "viper_cap_surrounded")).toBe(true);
    const viperInteraction = interactions.interactions.find((i) => i.id === "viper_cap_surrounded")!;
    expect(viperInteraction.pieces.some((p) => /Last Stand/i.test(p))).toBe(true);
    expect(viperInteraction.pieces.some((p) => /Favourable Odds/i.test(p))).toBe(true);

    expect(interactions.interactions.some((i) => i.id === "greentusk_parry_swap")).toBe(true);
    expect(interactions.interactions.some((i) => i.id === "morior_invictus_sockets")).toBe(true);

    expect(interactions.slot_locks.Helmet?.status).toBe("build_defining");
    expect(interactions.slot_locks["Body Armour"]?.status).toBe("build_defining");
    expect(interactions.slot_locks["Weapon 1 Swap"]?.status).toBe("build_defining");
    expect(interactions.slot_locks["Weapon 2"]?.status).toBe("combo_enabler");
    expect(interactions.slot_locks["Ring 2"]?.status).toBe("replaceable");
    expect(interactions.slot_locks.Amulet?.status).toBe("replaceable");
  });

  it("computes exact Ring 2 resistance drops, Chaos 71% floor, All Attributes, Spirit, and Morior per-socket scaling", () => {
    const build = parsePobBuild(EVISCERATE_MASTER_AT_ARMS_XML);
    const audit = auditPobBuild(build);
    const ledger = audit.slot_constraints!;

    expect(ledger.current_caps).toEqual({
      fire_overcap: 0,
      cold_overcap: 15,
      lightning_overcap: 22,
      chaos_overcap: -4,
      unreserved_spirit: 20,
      str: 160,
      dex: 150,
      int: 90,
    });

    // Flask excluded from main gear ledger
    expect(ledger.by_slot["Flask 1"]).toBeUndefined();

    // Ring 2: +16% all ele + 13% fire = 29% fire, 16% cold, 16% light, 13% chaos
    const ring2 = ledger.by_slot["Ring 2"]!;
    expect(ring2.contributed.fire_res).toBe(29);
    expect(ring2.contributed.cold_res).toBe(16);
    expect(ring2.contributed.light_res).toBe(16);
    expect(ring2.contributed.chaos_res).toBe(13);
    expect(ring2.contributed.life).toBe(75);
    expect(ring2.contributed.str).toBe(22);
    expect(ring2.replacement_floors).toEqual({
      fire_res: 29,
      cold_res: 1,
      light_res: 0,
      chaos_res: 17,
      spirit: 0,
    });
    expect(ring2.warnings).toContain(
      "Unequipping Ring 2 drops Fire Res to 46% (-29% below cap) and Cold Res to 74% (-1% below cap) and Chaos Res to 58% (-17% below cap)",
    );
    expect(ring2.warnings.some((w) => /Strength to 138 \(7 below 145 requirement\)/i.test(w))).toBe(true);

    // Amulet: +15 implicit + 32 explicit = 47 Spirit (dropping 20 unreserved Spirit to -27!)
    // +18 to all Attributes -> str/dex/int each 18
    const amulet = ledger.by_slot.Amulet!;
    expect(amulet.contributed.spirit).toBe(47);
    expect(amulet.contributed.str).toBe(18);
    expect(amulet.contributed.dex).toBe(18);
    expect(amulet.contributed.int).toBe(18);
    expect(amulet.replacement_floors.spirit).toBe(27);
    expect(amulet.replacement_floors.chaos_res).toBe(4);
    expect(amulet.warnings.some((w) => /unreserved Spirit to -27/i.test(w))).toBe(true);
    expect(amulet.warnings.some((w) => /Strength to 142/i.test(w))).toBe(true);
    expect(amulet.warnings.some((w) => /Dexterity to 132/i.test(w))).toBe(true);

    // Morior Invictus: 4 runes -> 4*5=20% all ele res + rune bonuses (+14 fire, +14 cold, +14 light, +13 chaos)
    // and 4*6=24 all attributes
    const body = ledger.by_slot["Body Armour"]!;
    expect(body.lock_status).toBe("build_defining");
    expect(body.contributed.fire_res).toBe(34);
    expect(body.contributed.cold_res).toBe(34);
    expect(body.contributed.light_res).toBe(34);
    expect(body.contributed.chaos_res).toBe(13);
    expect(body.contributed.str).toBe(24);
    expect(body.contributed.dex).toBe(24);
    expect(body.contributed.int).toBe(24);
    expect(body.warnings.some((w) => /Locked slot \(Morior Invictus\)/i.test(w))).toBe(true);

    // Passes player-natural PoE2 copy check
    expect(checkPoe2Copy(JSON.stringify(audit)).ok).toBe(true);
  });

  it("emits exact Fire + Cold warning when Ring 2 has no Chaos Res and Chaos sits at 71%", () => {
    const noChaosRingXml = EVISCERATE_MASTER_AT_ARMS_XML.replace(
      `Rarity: RARE\nIron Band\nAmethyst Ring\nItem Level: 82\nImplicits: 1\n+13% to Chaos Resistance`,
      `Rarity: RARE\nIron Band\nRuby Ring\nItem Level: 82\nImplicits: 0`,
    );
    const build = parsePobBuild(noChaosRingXml);
    const ledger = computeSlotConstraints(build, build.stats);
    const ring2 = ledger.by_slot["Ring 2"]!;

    expect(ring2.contributed.chaos_res).toBe(0);
    expect(ring2.replacement_floors.chaos_res).toBe(4);
    expect(ring2.warnings).toContain(
      "Unequipping Ring 2 drops Fire Res to 46% (-29% below cap) and Cold Res to 74% (-1% below cap)",
    );
  });
});

describe("buildIntelligence - cadence classifier across archetypes", () => {
  it("classifies Deadeye Ice Shot as aps_sustained", () => {
    const build = parsePobBuild(`<PathOfBuilding2>
      <Build className="Ranger" ascendClassName="Deadeye" level="92" mainSocketGroup="1"/>
      <Skills><Skill enabled="true"><Gem nameSpec="Ice Shot" level="20" enabled="true"/></Skill></Skills>
      <PlayerStat stat="CombinedDPS" value="350000"/>
      <PlayerStat stat="TotalDPS" value="350000"/>
      <PlayerStat stat="Speed" value="3.2"/>
    </PathOfBuilding2>`);
    const profile = classifyDamageCadence(build, build.stats);
    expect(profile.cadence).toBe("aps_sustained");
    expect(profile.primary_damage_metric).toBe("CombinedDPS");
    expect(profile.attack_speed_value).toBe("high");
  });

  it("classifies Bleed-dominant and Ignite-dominant builds as dot_single_instance", () => {
    const bleedBuild = parsePobBuild(`<PathOfBuilding2>
      <Build className="Witch" ascendClassName="Blood Mage" level="95" mainSocketGroup="1"/>
      <Skills><Skill enabled="true"><Gem nameSpec="Eviscerate" level="20" enabled="true"/></Skill></Skills>
      <PlayerStat stat="CombinedDPS" value="2000000"/>
      <PlayerStat stat="TotalDPS" value="100000"/>
      <PlayerStat stat="BleedDPS" value="1900000"/>
      <PlayerStat stat="TotalDotDPS" value="1900000"/>
    </PathOfBuilding2>`);
    const bleedProfile = classifyDamageCadence(bleedBuild, bleedBuild.stats);
    expect(bleedProfile.cadence).toBe("dot_single_instance");
    expect(bleedProfile.primary_damage_metric).toBe("TotalDotDPS");
    expect(bleedProfile.attack_speed_value).toBe("low_or_trap");
    expect(bleedProfile.scaling_guardrails.some((g) => /Bleed/i.test(g))).toBe(true);

    const igniteBuild = parsePobBuild(`<PathOfBuilding2>
      <Build className="Warrior" ascendClassName="Smith of Kitava" level="92" mainSocketGroup="1"/>
      <Skills><Skill enabled="true"><Gem nameSpec="Flameblast" level="20" enabled="true"/></Skill></Skills>
      <PlayerStat stat="CombinedDPS" value="800000"/>
      <PlayerStat stat="TotalDPS" value="120000"/>
      <PlayerStat stat="IgniteDPS" value="680000"/>
      <PlayerStat stat="TotalDotDPS" value="680000"/>
    </PathOfBuilding2>`);
    const igniteProfile = classifyDamageCadence(igniteBuild, igniteBuild.stats);
    expect(igniteProfile.cadence).toBe("dot_single_instance");
    expect(igniteProfile.primary_damage_metric).toBe("TotalDotDPS");
    expect(igniteProfile.attack_speed_value).toBe("low_or_trap");
  });

  it("classifies Cast on Block and Cast on Critical as cooldown_trigger", () => {
    const cobBuild = parsePobBuild(`<PathOfBuilding2>
      <Build className="Warrior" ascendClassName="Warbringer" level="90" mainSocketGroup="1"/>
      <Skills><Skill enabled="true">
        <Gem nameSpec="Cast on Block" level="20" enabled="true"/>
        <Gem nameSpec="Comet" level="20" enabled="true"/>
      </Skill></Skills>
      <PlayerStat stat="CombinedDPS" value="250000"/>
      <PlayerStat stat="AverageDamage" value="180000"/>
    </PathOfBuilding2>`);
    const cobProfile = classifyDamageCadence(cobBuild, cobBuild.stats);
    expect(cobProfile.cadence).toBe("cooldown_trigger");
    expect(cobProfile.primary_damage_metric).toBe("AverageDamage");
    expect(cobProfile.attack_speed_value).toBe("low_or_trap");

    const cocBuild = parsePobBuild(`<PathOfBuilding2>
      <Build className="Sorceress" ascendClassName="Stormweaver" level="92" mainSocketGroup="1"/>
      <Skills><Skill enabled="true">
        <Gem nameSpec="Cast on Critical" level="20" enabled="true"/>
        <Gem nameSpec="Comet" level="20" enabled="true"/>
      </Skill></Skills>
      <PlayerStat stat="CombinedDPS" value="500000"/>
    </PathOfBuilding2>`);
    const cocProfile = classifyDamageCadence(cocBuild, cocBuild.stats);
    expect(cocProfile.cadence).toBe("cooldown_trigger");
    expect(cocProfile.attack_speed_value).toBe("moderate");
  });

  it("classifies minion builds as minion cadence", () => {
    const minionBuild = parsePobBuild(`<PathOfBuilding2>
      <Build className="Witch" ascendClassName="Infernalist" level="91" mainSocketGroup="1"/>
      <Skills><Skill enabled="true"><Gem nameSpec="Skeletal Arsonist" level="20" enabled="true"/></Skill></Skills>
      <PlayerStat stat="MinionTotalDPS" value="480000"/>
      <PlayerStat stat="TotalDPS" value="5000"/>
    </PathOfBuilding2>`);
    const profile = classifyDamageCadence(minionBuild, minionBuild.stats);
    expect(profile.cadence).toBe("minion");
    expect(profile.primary_damage_metric).toBe("CombinedDPS");
    expect(profile.attack_speed_value).toBe("low_or_trap");
  });
});

describe("buildIntelligence - PoE2 1.0 interactions & slot constraints", () => {
  it("detects Cradle of Blood + Atalui's Bloodletting, Svalinn Cast on Block, Giant's Blood, CI, MoM + EB, Cadiro's Gambit, Heart of the Well, and Kalandra's Touch", () => {
    const xml = `<PathOfBuilding2>
      <Build className="Witch" ascendClassName="Blood Mage" level="95"/>
      <Skills>
        <Skill enabled="true">
          <Gem nameSpec="Bonestorm" level="20" enabled="true"/>
          <Gem nameSpec="Atalui's Bloodletting" gemId="Metadata/Items/Gems/SupportGemAtalui" level="1" enabled="true"/>
          <Gem nameSpec="Cast on Block" level="20" enabled="true"/>
        </Skill>
      </Skills>
      <Tree activeSpec="1">
        <Spec treeVersion="1_0" classId="6" ascendClassId="1" nodes="${GIANTS_BLOOD_NODE_ID}">
          <Sockets>
            <Socket nodeId="31683" itemId="9"/>
          </Sockets>
        </Spec>
      </Tree>
      <Items activeItemSet="1">
        <Item id="1">Rarity: UNIQUE
Cradle of Blood
Amulet
Implicits: 0</Item>
        <Item id="2">Rarity: UNIQUE
Svalinn
Crucible Tower Shield
Implicits: 0</Item>
        <Item id="3">Rarity: UNIQUE
Cadiro's Gambit
Primed Quiver
Implicits: 0</Item>
        <Item id="4">Rarity: UNIQUE
Kalandra's Touch
Ring
Implicits: 0</Item>
        <Item id="5">Rarity: RARE
Mirror Ring
Ruby Ring
Implicits: 0
+20% to Fire Resistance
+10% to Chaos Resistance</Item>
        <Item id="6">Rarity: RARE
Doom Maul
Forge Maul
Implicits: 0</Item>
        <Item id="9">Rarity: UNIQUE
Heart of the Well
Diamond
Implicits: 0</Item>
        <ItemSet id="1">
          <Slot name="Amulet" itemId="1"/>
          <Slot name="Weapon 1" itemId="6"/>
          <Slot name="Weapon 2" itemId="2"/>
          <Slot name="Weapon 2 Swap" itemId="3"/>
          <Slot name="Ring 1" itemId="4"/>
          <Slot name="Ring 2" itemId="5"/>
        </ItemSet>
      </Items>
      <PlayerStat stat="Life" value="1"/>
      <PlayerStat stat="EnergyShield" value="6500"/>
      <PlayerStat stat="FireResist" value="75"/>
      <PlayerStat stat="ColdResist" value="75"/>
      <PlayerStat stat="LightningResist" value="75"/>
      <PlayerStat stat="ChaosResist" value="100"/>
    </PathOfBuilding2>`;

    const build = parsePobBuild(xml);
    const mockTree: PobTreeAnalysis = {
      tree_version_bundled: "1_0",
      pob_tree_version: "1_0",
      class_name: "Witch",
      ascendancy: "Blood Mage",
      total_nodes_allocated: 3,
      regular_points_spent: 3,
      ascendancy_points_spent: 0,
      small_passives_count: 0,
      keystones: [
        { id: 1, name: "Chaos Inoculation", stats: [] },
        { id: 2, name: "Mind over Matter", stats: [] },
        { id: 3, name: "Eldritch Battery", stats: [] },
        { id: GIANTS_BLOOD_NODE_ID, name: "Giant's Blood", stats: [] },
      ],
      notables: [],
      ascendancy_notables: [],
      ascendancy_small_count: 0,
      quest_rewards: [],
      jewel_sockets: [],
      empty_jewel_sockets: 0,
      unknown_node_ids: [],
      warnings: [],
    };

    const result = detectBuildInteractions(build, mockTree);
    const ids = new Set(result.interactions.map((i) => i.id));
    expect(ids.has("cradle_atalui_life_cost")).toBe(true);
    expect(ids.has("svalinn_cast_on_block")).toBe(true);
    expect(ids.has("giants_blood")).toBe(true);
    expect(ids.has("chaos_inoculation")).toBe(true);
    expect(ids.has("mind_over_matter")).toBe(true);
    expect(ids.has("eldritch_battery")).toBe(true);
    expect(ids.has("cadiros_gambit")).toBe(true);
    expect(ids.has("heart_of_the_well")).toBe(true);
    expect(ids.has("kalandras_touch_mirror")).toBe(true);

    expect(result.slot_locks.Amulet?.status).toBe("build_defining");
    expect(result.slot_locks["Weapon 2"]?.status).toBe("build_defining");
    expect(result.slot_locks["Ring 1"]?.status).toBe("build_defining");
    expect(result.slot_locks["Ring 2"]?.status).toBe("combo_enabler");

    // CI build skips Chaos Res replacement floor & warnings, and Kalandra mirrors Ring 2
    const ledger = computeSlotConstraints(build, build.stats, result);
    expect(ledger.by_slot["Ring 1"]?.contributed.fire_res).toBe(20);
    expect(ledger.by_slot["Ring 1"]?.replacement_floors.chaos_res).toBe(0);
    expect(ledger.by_slot["Ring 1"]?.warnings.some((w) => /Chaos Res/i.test(w))).toBe(false);
    expect(ledger.by_slot["Ring 2"]?.warnings.some((w) => /counts 2x/i.test(w))).toBe(true);
  });

  it("parses Bonded mods on Shaman, combo resists, Spirit headers, range syntax, and ignores non-player/max-res lines", () => {
    const build = parsePobBuild(`<PathOfBuilding2>
      <Build className="Druid" ascendClassName="Shaman" level="90"/>
      <Items activeItemSet="1">
        <Item id="1">Rarity: RARE
Test Sceptre
Shrine Sceptre
Spirit: 40
Energy Shield: 120
Implicits: 2
{enchant}{rune}Bonded: +12% to Fire and Cold Resistances
+(10-14) to Spirit
+2% to maximum Fire Resistance
+100 to maximum Energy Shield
Enemies have -15% to Fire Resistance
Minions have +25% to all Elemental Resistances
+50 to maximum Life
Grants Skill: Level 18 Purity of Fire</Item>
        <ItemSet id="1">
          <Slot name="Weapon 2" itemId="1"/>
        </ItemSet>
      </Items>
      <PlayerStat stat="Spirit" value="140"/>
      <PlayerStat stat="SpiritUnreserved" value="10"/>
      <PlayerStat stat="FireResist" value="75"/>
      <PlayerStat stat="ColdResist" value="75"/>
      <PlayerStat stat="LightningResist" value="75"/>
      <PlayerStat stat="ChaosResist" value="75"/>
    </PathOfBuilding2>`);

    const ledger = computeSlotConstraints(build, build.stats);
    const w2 = ledger.by_slot["Weapon 2"]!;
    expect(w2.contributed.fire_res).toBe(12);
    expect(w2.contributed.cold_res).toBe(12);
    expect(w2.contributed.light_res).toBe(0);
    expect(w2.contributed.spirit).toBe(52); // 40 header + avg(10,14)=12
    expect(w2.contributed.es).toBe(120); // uses header ES without double-counting
    expect(w2.contributed.life).toBe(50);
    expect(w2.replacement_floors.fire_res).toBe(12);
    expect(w2.replacement_floors.cold_res).toBe(12);
    expect(w2.replacement_floors.spirit).toBe(42);
  });

  it("ignores Bonded mods on non-Shaman ascendancies and flags them INACTIVE", () => {
    const build = parsePobBuild(`<PathOfBuilding2>
      <Build className="Sorceress" ascendClassName="Stormweaver" level="90"/>
      <Items activeItemSet="1">
        <Item id="1">Rarity: RARE
Test Sceptre
Shrine Sceptre
Spirit: 40
Implicits: 1
{enchant}{rune}Bonded: +12% to Fire and Cold Resistances
+50 to maximum Life</Item>
        <ItemSet id="1">
          <Slot name="Weapon 2" itemId="1"/>
        </ItemSet>
      </Items>
      <PlayerStat stat="Spirit" value="140"/>
      <PlayerStat stat="SpiritUnreserved" value="10"/>
      <PlayerStat stat="FireResist" value="75"/>
      <PlayerStat stat="ColdResist" value="75"/>
      <PlayerStat stat="LightningResist" value="75"/>
      <PlayerStat stat="ChaosResist" value="75"/>
    </PathOfBuilding2>`);

    const ledger = computeSlotConstraints(build, build.stats);
    const w2 = ledger.by_slot["Weapon 2"]!;
    expect(w2.contributed.fire_res).toBe(0);
    expect(w2.contributed.cold_res).toBe(0);
    expect(w2.warnings.some((w) => /INACTIVE Bonded:.*CanUseBonded = false/i.test(w))).toBe(true);
  });

  it("tracks Str/Dex/Int headroom, per-slot attribute floors, Unset Ring base lock, and tight-Int ES warning", () => {
    const build = parsePobBuild(`<PathOfBuilding2>
      <Build className="Duelist" ascendClassName="Master at Arms" level="90"/>
      <Items activeItemSet="1">
        <Item id="1">Rarity: RARE
Slot Ring
Unset Ring
Implicits: 1
Grants 1 additional Skill Slot
+30 to Intelligence
+25% to Fire Resistance</Item>
        <Item id="2">Rarity: RARE
Silk Vest
Vile Robe
Energy Shield: 450
Implicits: 0
+20 to Strength</Item>
        <ItemSet id="1">
          <Slot name="Ring 1" itemId="1"/>
          <Slot name="Body Armour" itemId="2"/>
        </ItemSet>
      </Items>
      <PlayerStat stat="Str" value="150"/>
      <PlayerStat stat="Dex" value="130"/>
      <PlayerStat stat="Int" value="110"/>
      <PlayerStat stat="ReqStr" value="140"/>
      <PlayerStat stat="ReqDex" value="100"/>
      <PlayerStat stat="ReqInt" value="100"/>
      <PlayerStat stat="FireResist" value="75"/>
      <PlayerStat stat="ColdResist" value="75"/>
      <PlayerStat stat="LightningResist" value="75"/>
      <PlayerStat stat="ChaosResist" value="75"/>
    </PathOfBuilding2>`);

    const ledger = computeSlotConstraints(build, build.stats);
    expect(ledger.attribute_headroom).toEqual({
      str: 10,
      dex: 30,
      int: 10,
      req_str: 140,
      req_dex: 100,
      req_int: 100,
    });
    expect(ledger.es_int_risk_warning).toMatch(/Tight Intelligence headroom.*ES/i);

    const ring1 = ledger.by_slot["Ring 1"]!;
    expect(ring1.lock_status).toBe("build_defining");
    expect(ring1.functional_base_lock).toMatch(/Unset Ring.*additional Skill Slot/i);
    expect(ring1.attribute_floors).toEqual({ str: 0, dex: 0, int: 20 });

    const body = ledger.by_slot["Body Armour"]!;
    expect(body.attribute_floors).toEqual({ str: 10, dex: 0, int: 0 });
    expect(body.warnings.some((w) => /Tight Int headroom.*high-Int ES bases/i.test(w))).toBe(true);
  });
});
