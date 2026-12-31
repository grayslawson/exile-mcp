import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import http from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { checkPoe2Copy } from "../knowledge/glossary.js";
import {
  auditPobBuild,
  auditPobBuildWithEngine,
  clearAuditEngineCache,
  comparePobBuilds,
  comparePobBuildsWithEngine,
  GIANTS_BLOOD_NODE_ID,
  hasGiantsBloodKeystone,
  isGiantsBloodOneHandableBase,
  isRecognizedPoe2Class,
} from "./audit.js";
import { escapeQuotedGtInXmlTags, parsePobBuild } from "./parser.js";
import { analyzeBuildPatchImpact } from "./patchImpact.js";
import { POE2_REMOVED_RUNES } from "./runes.js";

describe("poe2_pob_audit summary_table", () => {
  it("reports raw vs sustainable values from PlayerStat, null deflect when absent", () => {
    const mk = (extra: string) =>
      auditPobBuild(
        parsePobBuild(`<PathOfBuilding2><Build className="Ranger" ascendClassName="Deadeye" level="90"/>
      <PlayerStat stat="CombinedDPS" value="250000"/><PlayerStat stat="TotalEHP" value="22000"/>
      <PlayerStat stat="Life" value="2200"/><PlayerStat stat="Armour" value="5000"/>${extra}</PathOfBuilding2>`),
      );
    const a = mk("");
    expect(a.summary_table?.raw.dps).toBe(250000);
    expect(a.summary_table?.raw.ehp).toBe(22000);
    expect(a.summary_table?.raw.armour).toBe(5000);
    expect(a.summary_table?.raw.deflect_pct).toBeNull();
    expect(a.summary_table?.sustainable.dps).toBeNull();
    expect(a.summary_table?.sustainable.inflation_discount_pct).toBeNull();
    expect(a.stats.dewatered_dps).toBeNull();
    expect(a.stats.pinnacle_boss_dps).toBeNull();
    expect(a.stats.dps_adjustment_method).toBe("pob_engine_required");
    expect(a.stats.setup_hint).toBeTruthy();
    const b = mk('<PlayerStat stat="DeflectChance" value="23"/>');
    expect(b.summary_table?.raw.deflect_pct).toBe(23);
  });

  it("computes conservative static_xml_baseline Life/ES/EHP when XML has no PlayerStat tags without fabricating DPS", () => {
    const bareXml = `<PathOfBuilding2>
      <Build level="90" className="Ranger" ascendClassName="Deadeye" />
      <Tree activeSpec="1"><Spec treeVersion="0_2" nodes="1,2,3" /></Tree>
      <Skills activeSkillSet="1"><SkillSet id="1"><Skill enabled="true" slot="Weapon 1" mainActiveSkill="1">
        <Gem enabled="true" gemId="Metadata/Items/Gems/SkillGemSpark" nameSpec="Spark" level="20" quality="20" />
      </Skill></SkillSet></Skills>
      <Items activeItemSet="1"><Item id="1">Rarity: RARE
Test Bow
Dualstring Bow
Adds 20 to 40 Physical Damage</Item></Items>
    </PathOfBuilding2>`;
    const bareAudit = auditPobBuild(parsePobBuild(bareXml));
    expect(bareAudit.stats.estimation_method).toBe("static_xml_baseline");
    expect(bareAudit.stats.life).toBe(28 + 12 * 90);
    expect(bareAudit.stats.es).toBe(0);
    expect(bareAudit.stats.ehp).toBe(28 + 12 * 90);
    expect(bareAudit.stats.dps).toBe(0);
    expect(bareAudit.stats.dewatered_dps).toBeNull();
    expect(bareAudit.summary_table?.raw.ehp).toBe(28 + 12 * 90);
    expect(bareAudit.config_warnings?.some((w) => /static_xml_baseline/i.test(w) && /LuaJIT/i.test(w))).toBe(true);
    expect(bareAudit.verdict).toMatch(/static_xml_baseline/i);

    const gearedXml = `<PathOfBuilding2>
      <Build level="80" className="Witch" ascendClassName="Stormweaver" />
      <Tree activeSpec="1"><Spec treeVersion="1_0" nodes="50459" /></Tree>
      <Items activeItemSet="1">
        <Item id="1">Rarity: RARE
Test Robe
Vile Robe
Energy Shield: 350
Implicits: 0
+80 to maximum Life
+120 to maximum Energy Shield
+25 to Strength
+30 to Intelligence</Item>
        <ItemSet id="1">
          <Slot name="Body Armour" itemId="1"/>
        </ItemSet>
      </Items>
    </PathOfBuilding2>`;
    const gearedAudit = auditPobBuild(parsePobBuild(gearedXml));
    expect(gearedAudit.stats.estimation_method).toBe("static_xml_baseline");
    // Base Life (28 + 12 * 80 = 988) + 80 flat Life + 25*2 from Str = 1118; header ES = 350 (no double count).
    expect(gearedAudit.stats.life).toBe(1118);
    expect(gearedAudit.stats.es).toBe(350);
    expect(gearedAudit.stats.ehp).toBe(1468);
    expect(gearedAudit.stats.dps).toBe(0);
  });
});

describe("poe2_pob_audit high-signal PoE2 1.0 bottlenecks", () => {
  it("detects unmet attributes, negative unreserved Spirit, missing anoint, empty flask/charm, low CI ES, HitChance, mana deficit, weapon quality, empty rune socket, and gem issues", () => {
    const xml = `<PathOfBuilding2>
      <Build className="Witch" ascendClassName="Stormweaver" level="90" mainSocketGroup="1"/>
      <Skills>
        <Skill enabled="true">
          <Gem nameSpec="Ice Shot" level="15" quality="0" enabled="true"/>
        </Skill>
      </Skills>
      <Items activeItemSet="1">
        <Item id="1">Rarity: RARE
Rough Bow
Warmonger Bow
Quality: +10%
Sockets: S S
Rune: Greater Iron Rune
Implicits: 0
140% increased Physical Damage</Item>
        <Item id="2">Rarity: RARE
Plain Amulet
Solar Amulet
Implicits: 0
+50 to maximum Energy Shield</Item>
        <Item id="3">Rarity: RARE
Charm Belt
Plate Belt
Charm Slots: 3
Implicits: 0
+40 to maximum Energy Shield</Item>
        <Item id="4">Rarity: RARE
Starter Charm
Thawing Charm
Implicits: 0</Item>
        <ItemSet id="1">
          <Slot name="Weapon 1" itemId="1"/>
          <Slot name="Amulet" itemId="2"/>
          <Slot name="Belt" itemId="3"/>
          <Slot name="Charm 1" itemId="4"/>
          <Slot name="Flask 1" itemId="0"/>
          <Slot name="Helmet" itemId="0"/>
        </ItemSet>
      </Items>
      <PlayerStat stat="CombinedDPS" value="180000"/>
      <PlayerStat stat="TotalEHP" value="9000"/>
      <PlayerStat stat="Life" value="1"/>
      <PlayerStat stat="EnergyShield" value="3200"/>
      <PlayerStat stat="Str" value="80"/>
      <PlayerStat stat="ReqStr" value="105"/>
      <PlayerStat stat="Dex" value="120"/>
      <PlayerStat stat="ReqDex" value="110"/>
      <PlayerStat stat="Int" value="90"/>
      <PlayerStat stat="ReqInt" value="130"/>
      <PlayerStat stat="Spirit" value="120"/>
      <PlayerStat stat="SpiritUnreserved" value="-15"/>
      <PlayerStat stat="HitChance" value="87"/>
      <PlayerStat stat="Mana" value="600"/>
      <PlayerStat stat="ManaUnreserved" value="300"/>
      <PlayerStat stat="ManaPerSecondCost" value="140"/>
      <PlayerStat stat="ManaRegenRecovery" value="60"/>
      <PlayerStat stat="FireResist" value="40"/>
      <PlayerStat stat="ColdResist" value="75"/>
      <PlayerStat stat="LightningResist" value="75"/>
    </PathOfBuilding2>`;

    const audit = auditPobBuild(parsePobBuild(xml));
    const issues = audit.bottlenecks.map((b) => b.issue);
    expect(issues.some((i) => /Unmet attribute requirement.*Strength 80\/105.*Intelligence 90\/130/i.test(i))).toBe(true);
    expect(issues.some((i) => /Negative unreserved Spirit.*-15/i.test(i))).toBe(true);
    expect(issues.some((i) => /Low CI Energy Shield.*3,200/i.test(i))).toBe(true);
    expect(issues.some((i) => /Low Hit Chance.*87%/i.test(i))).toBe(true);
    expect(issues.some((i) => /Mana sustain deficit/i.test(i))).toBe(true);
    expect(issues.some((i) => /Missing Amulet Anoint/i.test(i))).toBe(true);
    expect(audit.total_bottlenecks_found).toBeGreaterThan(10);
    expect(audit.bottlenecks).toHaveLength(10);
    expect(audit.omitted_count).toBe(audit.total_bottlenecks_found - 10);
  });

  it("does not false-flag Block Chance sitting cleanly at 50% or 51% cap, and flags real overcap", () => {
    const mkBlock = (extra: string) =>
      auditPobBuild(
        parsePobBuild(`<PathOfBuilding2><Build className="Warrior" ascendClassName="Warbringer" level="90"/>
          <PlayerStat stat="CombinedDPS" value="200000"/><PlayerStat stat="TotalEHP" value="30000"/>
          <PlayerStat stat="Life" value="4000"/><PlayerStat stat="FireResist" value="75"/>
          <PlayerStat stat="ColdResist" value="75"/><PlayerStat stat="LightningResist" value="75"/>
          ${extra}</PathOfBuilding2>`),
      );
    expect(mkBlock('<PlayerStat stat="BlockChance" value="50"/><PlayerStat stat="EffectiveBlockChance" value="50"/>').bottlenecks.some((b) => /over-capped/i.test(b.issue))).toBe(false);
    expect(mkBlock('<PlayerStat stat="BlockChance" value="51"/><PlayerStat stat="BlockChanceMax" value="51"/>').bottlenecks.some((b) => /over-capped/i.test(b.issue))).toBe(false);
    expect(mkBlock('<PlayerStat stat="BlockChance" value="62"/><PlayerStat stat="EffectiveBlockChance" value="50"/>').bottlenecks.some((b) => /over-capped/i.test(b.issue))).toBe(true);
  });
});

describe("poe2_pob_audit 1.0 campaign checklist & enemyIsBoss calibration warnings", () => {
  it("flags disabled campaign Spirit/Res quests, unselected options, missing passive points, and uncalibrated enemyIsBoss", () => {
    const xml = `<PathOfBuilding2>
      <Build className="Ranger" ascendClassName="Deadeye" level="90"/>
      <Config>
        <ConfigSet id="1">
          <Input name="enemyIsBoss" string="None"/>
          <Input name="questAct 1FreythornKing In The Mists" boolean="false"/>
          <Input name="questAct 3Jiquani's MachinariumBlackjaw" boolean="false"/>
          <Input name="questInterlude 2QimahSeven Pillars" string="+5% to all Elemental Resistances"/>
        </ConfigSet>
      </Config>
      <Tree activeSpec="1">
        <Spec treeVersion="1_0" classId="3" ascendClassId="1" nodes="50459,34617">
          <WeaponSet1 nodes=""/>
          <WeaponSet2 nodes=""/>
        </Spec>
      </Tree>
      <PlayerStat stat="CombinedDPS" value="250000"/>
      <PlayerStat stat="TotalEHP" value="22000"/>
      <PlayerStat stat="Life" value="2200"/>
      <PlayerStat stat="Spirit" value="100"/>
    </PathOfBuilding2>`;

    const build = parsePobBuild(xml);
    expect(build.questConfig?.["questAct 1FreythornKing In The Mists"]).toBe(false);
    expect(build.questConfig?.["questInterlude 2QimahSeven Pillars"]).toBe("+5% to all Elemental Resistances");

    const audit = auditPobBuild(build);
    expect(audit.campaign_checklist.spirit_total).toBe(100);
    expect(audit.campaign_checklist.spirit_granted).toBe(70); // Missing +30 from King In The Mists
    expect(audit.campaign_checklist.ele_res_total).toBe(30);
    expect(audit.campaign_checklist.ele_res_granted).toBe(20); // Missing +10% Fire from Blackjaw
    expect(audit.campaign_checklist.passive_points_expected_at_level).toBe(113); // (90-1) + 24
    expect(audit.campaign_checklist.passive_points_missing).toBe(111);
    // PoE2 1.0 removed Early Access Interludes (including Qimah Seven Pillars): never emit them in configured_choices or missing_or_disabled.
    expect(audit.campaign_checklist.configured_choices.some((c) => /Seven Pillars/i.test(c.quest))).toBe(false);
    expect(
      audit.campaign_checklist.missing_or_disabled.some(
        (m) => m.status === "disabled" && /King In The Mists/i.test(m.quest),
      ),
    ).toBe(true);
    // PoE2 1.0 removed Early Access Interludes in favor of Acts 5-6: never emit Interlude labels in missing_or_disabled.
    expect(
      audit.campaign_checklist.missing_or_disabled.some(
        (m) => /interlude/i.test(m.act) || /interlude/i.test(m.quest),
      ),
    ).toBe(false);

    expect(audit.config_warnings?.some((w) => /enemyIsBoss/i.test(w))).toBe(true);
    expect(audit.config_warnings?.some((w) => /70\/100 Spirit/i.test(w))).toBe(true);
    expect(audit.config_warnings?.some((w) => /20%\/30% Ele Res/i.test(w))).toBe(true);
  });

  it("does not flag 0%-quality support gems on a maxed Level 20 / 20% Quality active skill (Eviscerate), and still flags 0%-quality active skills", () => {
    const mkSkillsXml = (activeQual: number) => `<PathOfBuilding2>
      <Build className="Warrior" ascendClassName="Warbringer" level="92" mainSocketGroup="1"/>
      <Skills>
        <Skill enabled="true">
          <Gem nameSpec="Eviscerate" level="20" quality="${activeQual}" enabled="true"/>
          <Gem nameSpec="Brutality" gemId="Metadata/Items/Gems/SupportGemBrutality" level="1" quality="0" enabled="true"/>
          <Gem nameSpec="Close Combat" gemId="Metadata/Items/Gems/SupportGemCloseCombat" level="1" quality="0" enabled="true"/>
          <Gem nameSpec="Heft" gemId="Metadata/Items/Gems/SupportGemHeft" level="1" quality="0" enabled="true"/>
          <Gem nameSpec="Martial Tempo" gemId="Metadata/Items/Gems/SupportGemMartialTempo" level="1" quality="0" enabled="true"/>
          <Gem nameSpec="Concentrated Effect" gemId="Metadata/Items/Gems/SupportGemConcentratedEffect" level="1" quality="0" enabled="true"/>
        </Skill>
      </Skills>
      <PlayerStat stat="CombinedDPS" value="400000"/>
      <PlayerStat stat="TotalEHP" value="45000"/>
      <PlayerStat stat="Life" value="4000"/>
      <PlayerStat stat="FireResist" value="75"/>
      <PlayerStat stat="ColdResist" value="75"/>
      <PlayerStat stat="LightningResist" value="75"/>
    </PathOfBuilding2>`;

    const maxedAudit = auditPobBuild(parsePobBuild(mkSkillsXml(20)));
    expect(maxedAudit.bottlenecks.some((b) => /0% quality/i.test(b.issue))).toBe(false);

    const zeroActiveAudit = auditPobBuild(parsePobBuild(mkSkillsXml(0)));
    const qualBottleneck = zeroActiveAudit.bottlenecks.find((b) => /0% quality/i.test(b.issue));
    expect(qualBottleneck).toBeDefined();
    expect(qualBottleneck!.issue).toMatch(/1 active main skill gem.*Eviscerate/i);
    expect(qualBottleneck!.issue).not.toMatch(/Brutality|Close Combat|Heft/i);
    expect(qualBottleneck!.fix).not.toMatch(/high-impact supports/i);
  });
});

describe("poe2_pob_audit live engine stats refresh", () => {
  it("overrides stale XML PlayerStat cache (SpiritUnreserved=-17, Life=2685) with live engine output and drops false bottlenecks", async () => {
    clearAuditEngineCache();
    let calls = 0;
    const srv = http.createServer((req, res) => {
      calls++;
      req.resume();
      req.on("end", () => {
        const liveStats = {
          FullDPS: 4_428_957,
          CombinedDPS: 4_428_957,
          TotalEHP: 38_000,
          Life: 3057,
          EnergyShield: 0,
          Spirit: 120,
          SpiritUnreserved: 3,
          Armour: 4200,
          Evasion: 6800,
          BlockChance: 50,
          FireResist: 75,
          FireResistOverCap: 14,
          ColdResist: 75,
          ColdResistOverCap: 10,
          LightningResist: 75,
          LightningResistOverCap: 8,
          ChaosResist: 75,
          ChaosResistOverCap: 5,
          PhysicalMaximumHitTaken: 14_500,
          FireMaximumHitTaken: 24_000,
          ColdMaximumHitTaken: 24_000,
          LightningMaximumHitTaken: 24_000,
          ChaosMaximumHitTaken: 24_000,
        };
        res.setHeader("content-type", "application/json");
        res.end(JSON.stringify({ ok: true, result: { before: { stats: liveStats }, after: { stats: liveStats } } }));
      });
    });
    await new Promise<void>((r) => srv.listen(0, "127.0.0.1", r));
    const srvUrl = `http://127.0.0.1:${(srv.address() as { port: number }).port}`;
    try {
      const staleXml = `<PathOfBuilding2>
        <Build className="Huntress" ascendClassName="Amazon" level="94"/>
        <Config>
          <ConfigSet id="1">
            <Input name="enemyIsBoss" string="Pinnacle"/>
          </ConfigSet>
        </Config>
        <PlayerStat stat="CombinedDPS" value="4100000"/>
        <PlayerStat stat="TotalEHP" value="18000"/>
        <PlayerStat stat="Life" value="2685"/>
        <PlayerStat stat="Spirit" value="100"/>
        <PlayerStat stat="SpiritUnreserved" value="-17"/>
        <PlayerStat stat="Armour" value="1000"/>
        <PlayerStat stat="Evasion" value="1200"/>
        <PlayerStat stat="BlockChance" value="35"/>
        <PlayerStat stat="EffectiveBlockChance" value="35"/>
        <PlayerStat stat="FireResist" value="60"/>
        <PlayerStat stat="FireResistOverCap" value="0"/>
        <PlayerStat stat="FireResistTotal" value="60"/>
        <PlayerStat stat="ColdResist" value="75"/>
        <PlayerStat stat="LightningResist" value="75"/>
        <PlayerStat stat="ChaosResist" value="40"/>
        <PlayerStat stat="PhysicalMaximumHitTaken" value="7000"/>
        <PlayerStat stat="FireMaximumHitTaken" value="14000"/>
        <PlayerStat stat="ColdMaximumHitTaken" value="18000"/>
        <PlayerStat stat="LightningMaximumHitTaken" value="18000"/>
        <PlayerStat stat="ChaosMaximumHitTaken" value="11000"/>
      </PathOfBuilding2>`;

      // Confirm stale XML alone triggers the false bottlenecks
      const staleAudit = auditPobBuild(parsePobBuild(staleXml));
      expect(staleAudit.stats.life).toBe(2685);
      expect(staleAudit.stats.spirit_unreserved).toBe(-17);
      expect(staleAudit.bottlenecks.some((b) => /Negative unreserved Spirit.*-17/i.test(b.issue))).toBe(true);
      expect(staleAudit.bottlenecks.some((b) => /Uncapped Elemental Resistances/i.test(b.issue))).toBe(true);

      // Engine-backed audit must refresh stats, summary_table, and bottlenecks from live output
      const liveAudit = await auditPobBuildWithEngine(staleXml, { env: { POB_ENGINE_URL: srvUrl } });
      expect(calls).toBe(1);
      expect(liveAudit.stats.raw_pob_dps).toBe(4_100_000);
      expect(liveAudit.stats.pinnacle_boss_dps).toBe(4_428_957);
      expect(liveAudit.stats.dewatered_dps).toBe(4_428_957);
      expect(liveAudit.stats.dps_adjustment_method).toBe("pob_engine_pinnacle_boss");
      expect(liveAudit.stats.life).toBe(3057);
      expect(liveAudit.stats.spirit).toBe(120);
      expect(liveAudit.stats.spirit_unreserved).toBe(3);
      expect(liveAudit.stats.armour).toBe(4200);
      expect(liveAudit.stats.evasion).toBe(6800);
      expect(liveAudit.stats.block_chance).toBe(50);
      expect(liveAudit.stats.fire_res).toBe(75);
      expect(liveAudit.stats.fire_res_overcap).toBe(14);
      expect(liveAudit.stats.fire_res_uncapped).toBe(89);
      expect(liveAudit.stats.chaos_res).toBe(75);
      expect(liveAudit.stats.ehp).toBe(38_000);
      expect(liveAudit.stats.max_hits.physical).toBe(14_500);
      expect(liveAudit.summary_table?.raw.dps).toBe(4_100_000);
      expect(liveAudit.summary_table?.raw.life).toBe(3057);
      expect(liveAudit.summary_table?.raw.armour).toBe(4200);
      expect(liveAudit.summary_table?.raw.evasion).toBe(6800);
      expect(liveAudit.summary_table?.raw.resists.fire).toBe(75);
      expect(liveAudit.summary_table?.raw.phys_max_hit).toBe(14_500);
      expect(liveAudit.summary_table?.raw.ele_max_hit).toBe(24_000);
      expect(liveAudit.summary_table?.sustainable.dps).toBe(4_428_957);
      expect(liveAudit.summary_table?.sustainable.ehp).toBe(38_000);
      expect(liveAudit.bottlenecks.some((b) => /Negative unreserved Spirit/i.test(b.issue))).toBe(false);
      expect(liveAudit.bottlenecks.some((b) => /Uncapped Elemental Resistances/i.test(b.issue))).toBe(false);
      expect(liveAudit.bottlenecks.some((b) => /Chaos Resistance/i.test(b.issue))).toBe(false);
    } finally {
      srv.close();
      clearAuditEngineCache();
    }
  });
});

describe("poe2_pob_audit gear_summary key_mods", () => {
  it("preserves +3 to Level of all Melee Skills and Spirit on 6-mod Solar Amulet Dragon Torc", () => {
    const xml = `<PathOfBuilding2>
      <Build className="Warrior" ascendClassName="Warbringer" level="94"/>
      <Items activeItemSet="1">
        <Item id="1">Rarity: RARE
Dragon Torc
Solar Amulet
Item Level: 82
Implicits: 2
{enchant}Allocates Crushing Verdict
+(10-15) to Spirit
{tags:defences,evasion}{prefix}{fractured}(39-44)% increased Evasion Rating
{tags:defences,energy_shield}{prefix}{fractured}+(52-61) to maximum Energy Shield
{tags:attribute}{suffix}{fractured}+(19-20) to all Attributes
{tags:elemental_resistance,lightning_resistance,resistance,elemental}{suffix}{fractured}+(41-45)% to Lightning Resistance
{prefix}{desecrated}+(34-37) to Spirit
{tags:attack}{suffix}+3 to Level of all Melee Skills</Item>
        <ItemSet id="1">
          <Slot name="Amulet" itemId="1"/>
        </ItemSet>
      </Items>
      <PlayerStat stat="CombinedDPS" value="300000"/>
      <PlayerStat stat="TotalEHP" value="25000"/>
      <PlayerStat stat="Life" value="3000"/>
      <PlayerStat stat="FireResist" value="75"/>
      <PlayerStat stat="ColdResist" value="75"/>
      <PlayerStat stat="LightningResist" value="75"/>
    </PathOfBuilding2>`;

    const audit = auditPobBuild(parsePobBuild(xml));
    const amulet = audit.gear_summary.equipped.find((g) => g.slot === "Amulet");
    expect(amulet?.name).toBe("Dragon Torc");
    expect(amulet?.key_mods.some((m) => /\+3 to Level of all Melee Skills/i.test(m))).toBe(true);
    expect(amulet?.key_mods.some((m) => /\+\(34-37\) to Spirit/i.test(m))).toBe(true);
  });

  it("prioritizes high-value mods over leading filler lines when an item has more than 8 mods", () => {
    const xml = `<PathOfBuilding2>
      <Build className="Warrior" ascendClassName="Warbringer" level="94"/>
      <Items activeItemSet="1">
        <Item id="1">Rarity: RARE
Overstuffed Torc
Solar Amulet
Item Level: 82
Implicits: 2
{enchant}Allocates Crushing Verdict
+(10-15) to Spirit
12% increased Stun Threshold
+15 to Accuracy Rating
+8 Life regenerated per second
+12% increased Stun and Block Recovery
+10% increased Flask Charges gained
{tags:defences,evasion}{prefix}{fractured}(39-44)% increased Evasion Rating
{prefix}{desecrated}+(34-37) to Spirit
{tags:attack}{suffix}+3 to Level of all Melee Skills</Item>
        <ItemSet id="1">
          <Slot name="Amulet" itemId="1"/>
        </ItemSet>
      </Items>
      <PlayerStat stat="CombinedDPS" value="300000"/>
      <PlayerStat stat="TotalEHP" value="25000"/>
      <PlayerStat stat="Life" value="3000"/>
      <PlayerStat stat="FireResist" value="75"/>
      <PlayerStat stat="ColdResist" value="75"/>
      <PlayerStat stat="LightningResist" value="75"/>
    </PathOfBuilding2>`;

    const audit = auditPobBuild(parsePobBuild(xml));
    const amulet = audit.gear_summary.equipped.find((g) => g.slot === "Amulet");
    expect(amulet?.key_mods).toHaveLength(8);
    expect(amulet?.key_mods.some((m) => /\+3 to Level of all Melee Skills/i.test(m))).toBe(true);
    expect(amulet?.key_mods.some((m) => /\+\(34-37\) to Spirit/i.test(m))).toBe(true);
    expect(amulet?.key_mods.some((m) => /Allocates Crushing Verdict/i.test(m))).toBe(true);
    expect(amulet?.key_mods.some((m) => /Evasion Rating/i.test(m))).toBe(true);
    // Low-value filler lines should be dropped first (tie-broken by original order)
    expect(amulet?.key_mods.some((m) => /Stun and Block Recovery/i.test(m))).toBe(false);
    expect(amulet?.key_mods.some((m) => /Flask Charges gained/i.test(m))).toBe(false);
  });
});

describe("Unset Ring skill-slot capacity, weapon swap sets, and secondary quality/socket checks", () => {
  const mkTenSkillXml = (opts: {
    ringBase?: string;
    ringImplicit?: string;
    weaponSetAttr?: string;
    sandWeaponSetAttr?: string;
    activeItemSetWeaponSet?: number;
    set3Nodes?: string;
  }) => {
    const ringBase = opts.ringBase ?? "Unset Ring";
    const ringImplicit = opts.ringImplicit ?? "Grants +1 to Skill Slots";
    const skillTags = Array.from({ length: 10 }, (_, i) => {
      const name = i === 0 ? "Eviscerate" : i === 1 ? "Infernal Cry" : `Skill ${i + 1}`;
      const q = i === 1 ? 0 : 20;
      const ws = i === 1 && opts.weaponSetAttr ? ` ${opts.weaponSetAttr}` : "";
      return `<Skill enabled="true"${ws}><Gem nameSpec="${name}" level="20" quality="${q}" enabled="true"/></Skill>`;
    }).join("\n");
    const sandWs = opts.sandWeaponSetAttr ? ` ${opts.sandWeaponSetAttr}` : "";
    return `<PathOfBuilding2>
      <Build className="Warrior" ascendClassName="Warbringer" level="92" mainSocketGroup="1"/>
      <Skills>
        ${skillTags}
        <Skill enabled="true" source="Tree:999"${sandWs}>
          <Gem nameSpec="Sand of the Dunes" level="20" quality="0" enabled="true"/>
          <Gem nameSpec="Execute II" gemId="Metadata/Items/Gems/SupportGemExecute" level="1" quality="0" enabled="true"/>
          <Gem nameSpec="Eroding Sands" gemId="Metadata/Items/Gems/SupportGemErodingSands" level="1" quality="0" enabled="true"/>
          <Gem nameSpec="Sandstorm" gemId="Metadata/Items/Gems/SupportGemSandstorm" level="1" quality="0" enabled="true"/>
        </Skill>
      </Skills>
      <Items activeItemSet="1">
        <Item id="1">Rarity: RARE
Viper Whorl
${ringBase}
Implicits: 1
${ringImplicit}
+98 to maximum Life</Item>
        <Item id="2">Rarity: UNIQUE
Svalinn
Crucible Tower Shield
Quality: +0%
Implicits: 0
+20% to Block Chance</Item>
        <Item id="3">Rarity: RARE
Loath Fang
Greatsword
Implicits: 0</Item>
        <ItemSet id="1"${opts.activeItemSetWeaponSet ? ` weaponSet="${opts.activeItemSetWeaponSet}"` : ""}>
          <Slot name="Ring 1" itemId="1"/>
          <Slot name="Weapon 2" itemId="2"/>
          <Slot name="Weapon 1 Set 3" itemId="3"/>
        </ItemSet>
      </Items>
      <Tree activeSpec="1">
        <Spec treeVersion="1_0" classId="1" ascendClassId="2" nodes="100,101,102">
          <WeaponSet1 nodes="101"/>
          <WeaponSet2 nodes="102"/>
          <WeaponSet3 nodes="${opts.set3Nodes ?? "103"}"/>
        </Spec>
      </Tree>
      <PlayerStat stat="CombinedDPS" value="500000"/>
      <PlayerStat stat="TotalEHP" value="30000"/>
      <PlayerStat stat="Life" value="3015"/>
      <PlayerStat stat="FireResist" value="75"/>
      <PlayerStat stat="ColdResist" value="75"/>
      <PlayerStat stat="LightningResist" value="75"/>
      <PlayerStat stat="ChaosResist" value="71"/>
    </PathOfBuilding2>`;
  };

  it("tracks Unset Ring extra skill slots, multi-weapon-set warning, empty granted-skill sockets, and 0% quality secondary/shield gear", () => {
    const okBuild = parsePobBuild(mkTenSkillXml({ sandWeaponSetAttr: 'weaponSet="1,2,3"' }));
    expect(okBuild.skillGroups.find((g) => g.label === "Sand of the Dunes")?.weaponSets).toEqual([1, 2, 3]);
    expect(okBuild.weaponSet3NodeIds).toEqual([103]);

    const okAudit = auditPobBuild(okBuild);
    expect(okAudit.skill_slot_summary).toMatchObject({ base_slots: 9, extra_slots: 1, capacity: 10, used: 10, over_capacity: false });
    expect(okAudit.gear_summary.notable_interactions.some((n) => /Unset Ring equipped/i.test(n))).toBe(true);
    expect(okAudit.gear_summary.notable_interactions.some((n) => /Multi-weapon-set build.*Sand of the Dunes/i.test(n))).toBe(true);
    expect(okAudit.bottlenecks.some((b) => /Skill slots exceed capacity/i.test(b.issue))).toBe(false);
    expect(okAudit.bottlenecks.some((b) => /Sand of the Dunes.*2 empty support socket/i.test(b.issue))).toBe(true);
    expect(okAudit.bottlenecks.some((b) => /0% quality.*Infernal Cry/i.test(b.issue))).toBe(true);
    expect(okAudit.bottlenecks.some((b) => /0% quality.*Svalinn/i.test(b.issue))).toBe(true);

    const overAudit = auditPobBuild(parsePobBuild(mkTenSkillXml({ ringBase: "Ruby Ring", ringImplicit: "+28% to Fire Resistance" })));
    expect(overAudit.skill_slot_summary?.over_capacity).toBe(true);
    expect(overAudit.bottlenecks.some((b) => /Skill slots exceed capacity.*10\/9/i.test(b.issue))).toBe(true);
  });

  it("reports weapon_set_diffs and Unset Ring skill-slot regression in comparePobBuilds", () => {
    const a = parsePobBuild(mkTenSkillXml({ sandWeaponSetAttr: 'weaponSet="1,2,3"', activeItemSetWeaponSet: 1, set3Nodes: "103" }));
    const b = parsePobBuild(
      mkTenSkillXml({
        ringBase: "Ruby Ring",
        ringImplicit: "+28% to Fire Resistance",
        sandWeaponSetAttr: 'enableSet1="true" enableSet2="false" enableSet3="false"',
        activeItemSetWeaponSet: 3,
        set3Nodes: "103,104",
      }),
    );
    const cmp = comparePobBuilds(a, b);
    expect(cmp.weapon_set_diffs).toEqual({
      active_weapon_set_a: 1,
      active_weapon_set_b: 3,
      set1_passive_diff_count: 0,
      set2_passive_diff_count: 0,
      set3_passive_diff_count: 1,
      skill_binding_diffs: [{ skill: "Sand of the Dunes", build_a: "Set 1+2+3", build_b: "Set 1" }],
    });
    expect(cmp.notes?.some((n) => /Skill-slot regression.*Unset Ring/i.test(n))).toBe(true);
    expect(cmp.notes?.some((n) => /Sand of the Dunes.*Set 1\+2\+3 -> Set 1/i.test(n))).toBe(true);
  });
});

describe("parser mainActiveSkill, self-closing Skill groups, Item Class header, and Giant's Blood audit", () => {
  it("preserves mainSocketGroup index across self-closing <Skill/> tags, honors mainActiveSkill, and skips Item Class headers", () => {
    const xml = `<PathOfBuilding2>
      <Build className="Sorceress" ascendClassName="Stormweaver" level="90" mainSocketGroup="2"/>
      <Skills>
        <Skill slot="Helmet" enabled="true"/>
        <Skill enabled="true" mainActiveSkill="2">
          <Gem nameSpec="Cast on Critical" level="20" enabled="true"/>
          <Gem nameSpec="Comet" level="20" enabled="true"/>
        </Skill>
      </Skills>
      <Items activeItemSet="1">
        <Item id="1">Item Class: Bows
Rarity: RARE
Storm Song
Warmonger Bow
Item Level: 82
Implicits: 0
120% increased Physical Damage</Item>
        <ItemSet id="1">
          <Slot name="Weapon 1" itemId="1"/>
        </ItemSet>
      </Items>
    </PathOfBuilding2>`;

    const build = parsePobBuild(xml);
    expect(build.mainSkill).toBe("Comet");
    expect(build.items[0]?.name).toBe("Storm Song");
    expect(build.items[0]?.base).toBe("Warmonger Bow");
  });

  it("detects Giant's Blood (node 32349) and flags empty Weapon 2 on 2H Axe/Mace/Sword without false positives on Bows or From Nothing jewels", () => {
    expect(isGiantsBloodOneHandableBase("Two Hand Mace")).toBe(true);
    expect(isGiantsBloodOneHandableBase("Forge Maul")).toBe(true);
    expect(isGiantsBloodOneHandableBase("Warmonger Bow")).toBe(false);
    expect(isGiantsBloodOneHandableBase("Iron Quarterstaff")).toBe(false);

    const gbXml = `<PathOfBuilding2>
      <Build className="Warrior" ascendClassName="Titan" level="90"/>
      <Tree activeSpec="1">
        <Spec treeVersion="1_0" classId="1" ascendClassId="2" nodes="${GIANTS_BLOOD_NODE_ID}"/>
      </Tree>
      <Items activeItemSet="1">
        <Item id="1">Rarity: RARE
Doom Maul
Forge Maul
Item Level: 82
Implicits: 0
150% increased Physical Damage</Item>
        <ItemSet id="1">
          <Slot name="Weapon 1" itemId="1"/>
          <Slot name="Weapon 2" itemId="0"/>
        </ItemSet>
      </Items>
      <PlayerStat stat="CombinedDPS" value="250000"/>
      <PlayerStat stat="TotalEHP" value="30000"/>
      <PlayerStat stat="Life" value="4000"/>
      <PlayerStat stat="FireResist" value="75"/>
      <PlayerStat stat="ColdResist" value="75"/>
      <PlayerStat stat="LightningResist" value="75"/>
    </PathOfBuilding2>`;

    const gbBuild = parsePobBuild(gbXml);
    expect(hasGiantsBloodKeystone(gbBuild)).toBe(true);
    const gbAudit = auditPobBuild(gbBuild);
    expect(gbAudit.gear_summary.notable_interactions.some((n) => /Giant's Blood/i.test(n))).toBe(true);
    expect(gbAudit.gear_summary.empty_main_slots).toContain("Weapon 2");
    expect(gbAudit.bottlenecks.some((b) => /Empty main-set off-hand.*Giant's Blood/i.test(b.issue))).toBe(true);

    // Without node 32349 allocated, Giant's Blood mention in a jewel must NOT trigger
    const jewelMentionXml = gbXml
      .replace(`nodes="${GIANTS_BLOOD_NODE_ID}"`, `nodes="50459"`)
      .replace(
        `<ItemSet id="1">`,
        `<Item id="2">Rarity: UNIQUE
From Nothing
Diamond
Implicits: 0
Passives in Radius of Giant's Blood can be Allocated without being connected to your tree</Item>
        <ItemSet id="1">`,
      );
    const noGbBuild = parsePobBuild(jewelMentionXml);
    expect(hasGiantsBloodKeystone(noGbBuild)).toBe(false);
    const noGbAudit = auditPobBuild(noGbBuild);
    expect(noGbAudit.gear_summary.notable_interactions.some((n) => /Giant's Blood/i.test(n))).toBe(false);
  });
});

describe("poe2_pob_audit burst / cooldown / non-AS-scaling skills", () => {
  const mkKalandraXml = (skillName: string, extraStats = "") => `<PathOfBuilding2>
    <Build className="Warrior" ascendClassName="Warbringer" level="92" mainSocketGroup="1"/>
    <Skills>
      <Skill enabled="true">
        <Gem nameSpec="${skillName}" level="20" quality="20" enabled="true"/>
      </Skill>
    </Skills>
    <Tree activeSpec="1">
      <Spec treeVersion="1_0" classId="1" ascendClassId="2" nodes="31683">
        <Sockets>
          <Socket nodeId="31683" itemId="3"/>
        </Sockets>
      </Spec>
    </Tree>
    <Items activeItemSet="1">
      <Item id="1">Rarity: UNIQUE
Kalandra's Touch
Ring
Item Level: 82
Implicits: 0
Reflects your other Ring</Item>
      <Item id="2">Rarity: RARE
Mirror Ring
Ruby Ring
Item Level: 82
Implicits: 0
+60 to maximum Life
+20% to Chaos Resistance</Item>
      <Item id="3">Rarity: RARE
Speed Jewel
Emerald
Item Level: 82
Implicits: 0
15% increased Physical Damage
5% increased Attack Speed</Item>
      <ItemSet id="1">
        <Slot name="Ring 1" itemId="1"/>
        <Slot name="Ring 2" itemId="2"/>
      </ItemSet>
    </Items>
    <PlayerStat stat="CombinedDPS" value="350000"/>
    <PlayerStat stat="TotalEHP" value="40000"/>
    <PlayerStat stat="Life" value="4000"/>
    <PlayerStat stat="FireResist" value="75"/>
    <PlayerStat stat="ColdResist" value="75"/>
    <PlayerStat stat="LightningResist" value="75"/>
    <PlayerStat stat="ChaosResist" value="55"/>
    ${extraStats}
  </PathOfBuilding2>`;

  it("does not push Attack Speed on Kalandra's Touch ring and flags AS jewel mods for burst/cooldown skills", () => {
    for (const skill of ["Eviscerate", "Hammer of the Gods", "Perfect Strike", "Seismic Cry", "Plasma Blast"]) {
      const audit = auditPobBuild(parsePobBuild(mkKalandraXml(skill)));
      const kalandraBn = audit.bottlenecks.find((b) => /Kalandra's Touch/i.test(b.issue));
      expect(kalandraBn).toBeDefined();
      expect(kalandraBn!.fix).not.toMatch(/T1 flat Physical\/Attack Speed/i);
      expect(kalandraBn!.fix).toMatch(/Rarity/i);

      const jewel = audit.jewel_summary.find((j) => j.name === "Speed Jewel");
      expect(jewel?.flags.some((f) => f.includes("low_value_attack_speed_for_burst_skill"))).toBe(true);
      expect(checkPoe2Copy(JSON.stringify(audit)).ok).toBe(true);
    }
  });

  it("keeps Attack Speed recommendation on Kalandra's Touch ring for normal attack builds", () => {
    const audit = auditPobBuild(parsePobBuild(mkKalandraXml("Ice Shot")));
    const kalandraBn = audit.bottlenecks.find((b) => /Kalandra's Touch/i.test(b.issue));
    expect(kalandraBn?.fix).toMatch(/T1 flat Physical\/Attack Speed/i);
    const jewel = audit.jewel_summary.find((j) => j.name === "Speed Jewel");
    expect(jewel?.flags).not.toEqual(expect.arrayContaining([expect.stringContaining("low_value_attack_speed_for_burst_skill")]));
  });
});

describe("poe2_pob_audit Barrage inflation and ignored_resists", () => {
  const mkDoryaniXml = (extraStats = "") => `<PathOfBuilding2>
    <Build className="Witch" ascendClassName="Stormweaver" level="92"/>
    <PlayerStat stat="CombinedDPS" value="500000"/>
    <PlayerStat stat="TotalEHP" value="25000"/>
    <PlayerStat stat="Life" value="1"/>
    <PlayerStat stat="EnergyShield" value="6500"/>
    <PlayerStat stat="FireResist" value="75"/>
    <PlayerStat stat="ColdResist" value="75"/>
    <PlayerStat stat="LightningResist" value="-150"/>
    <PlayerStat stat="ChaosResist" value="-60"/>
    ${extraStats}
  </PathOfBuilding2>`;

  it("treats ignored_resists and CI Chaos as capped so no false resist bottleneck is emitted", () => {
    const audit = auditPobBuild(parsePobBuild(mkDoryaniXml()), {
      ignoredResists: ["LightningResist"],
    });
    expect(audit.stats.ignored_resists).toEqual(expect.arrayContaining(["ChaosResist", "LightningResist"]));
    expect(audit.bottlenecks.some((b) => /Uncapped Elemental Resistances/i.test(b.issue))).toBe(false);
    expect(audit.bottlenecks.some((b) => /Chaos Resistance/i.test(b.issue))).toBe(false);
  });

  it("flags Barrage cooldown inflation when dps_without_barrage is below 98% of headline DPS", () => {
    const audit = auditPobBuild(parsePobBuild(mkDoryaniXml()), {
      dpsWithoutBarrage: 250000,
    });
    expect(audit.stats.dps_without_barrage).toBe(250000);
    const flag = audit.inflation_flags.find((f) => f.flag === "barrage_cooldown_inflation");
    expect(flag).toBeDefined();
    expect(flag?.dps_discount_pct).toBe(50);
    expect(flag?.reason).toMatch(/upper bound/i);
    expect(audit.config_warnings?.some((w) => /Barrage cooldown upper bound/i.test(w))).toBe(true);

    // No warning when within 2% of headline DPS
    const tiny = auditPobBuild(parsePobBuild(mkDoryaniXml()), {
      dpsWithoutBarrage: 495000,
    });
    expect(tiny.inflation_flags.some((f) => f.flag === "barrage_cooldown_inflation")).toBe(false);
  });

  it("propagates ignored_resists and dps_without_barrage from the live PoB2 engine", async () => {
    clearAuditEngineCache();
    const server = http.createServer((_req, res) => {
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(
        JSON.stringify({
          ok: true,
          result: {
            before: {
              stats: {
                FullDPS: 400000,
                CombinedDPS: 400000,
                TotalEHP: 28000,
                Life: 1,
                EnergyShield: 7000,
                FireResist: 75,
                ColdResist: 75,
                LightningResist: -120,
                ChaosResist: 0,
                ignored_resists: ["LightningResist", "ChaosResist"],
                dps_without_barrage: 220000,
              },
            },
            after: {
              stats: {
                FullDPS: 400000,
                CombinedDPS: 400000,
                TotalEHP: 28000,
                Life: 1,
                EnergyShield: 7000,
                FireResist: 75,
                ColdResist: 75,
                LightningResist: -120,
                ChaosResist: 0,
                ignored_resists: ["LightningResist", "ChaosResist"],
                dps_without_barrage: 220000,
              },
            },
          },
        }),
      );
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const addr = server.address() as { port: number };
    try {
      const result = await auditPobBuildWithEngine(mkDoryaniXml(), {
        env: { POB_ENGINE_URL: `http://127.0.0.1:${addr.port}` },
      });
      expect(result.stats.dps_adjustment_method).toBe("pob_engine_pinnacle_boss");
      expect(result.stats.ignored_resists).toEqual(expect.arrayContaining(["LightningResist", "ChaosResist"]));
      expect(result.stats.dps_without_barrage).toBe(220000);
      expect(result.bottlenecks.some((b) => /Uncapped Elemental Resistances/i.test(b.issue))).toBe(false);
      expect(result.inflation_flags.some((f) => f.flag === "barrage_cooldown_inflation")).toBe(true);
      expect(result.stats.dps_adjustment_note).toMatch(/Barrage cooldown upper bound/i);
    } finally {
      server.close();
      clearAuditEngineCache();
    }
  });

  it("falls back to CombinedDPS when live engine returns FullDPS=0", async () => {
    clearAuditEngineCache();
    const server = http.createServer((req, res) => {
      req.resume();
      req.on("end", () => {
        res.writeHead(200, { "content-type": "application/json" });
        res.end(
          JSON.stringify({
            ok: true,
            result: {
              before: { stats: { FullDPS: 0, CombinedDPS: 120000, TotalEHP: 25000 } },
              after: { stats: { FullDPS: 0, CombinedDPS: 95000, TotalEHP: 25000 } },
            },
          }),
        );
      });
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const addr = server.address() as { port: number };
    try {
      const xml = `<PathOfBuilding2>
        <Build className="Ranger" ascendClassName="Deadeye" level="90"/>
        <PlayerStat stat="FullDPS" value="0"/>
        <PlayerStat stat="CombinedDPS" value="120000"/>
        <PlayerStat stat="TotalEHP" value="20000"/>
      </PathOfBuilding2>`;
      const result = await auditPobBuildWithEngine(xml, {
        env: { POB_ENGINE_URL: `http://127.0.0.1:${addr.port}` },
      });
      expect(result.stats.estimation_method).toBe("pob_engine");
      expect(result.stats.dewatered_dps).toBe(95000);
      expect(result.stats.ehp).toBe(25000);
    } finally {
      server.close();
      clearAuditEngineCache();
    }
  });
});

describe("Wave 2A: XML resilience, anti-synergy, Darkness-vs-Rage, conditional padding & patch drift", () => {
  it("escapeQuotedGtInXmlTags escapes bare > in quoted attributes while skipping comments, CDATA, and <Notes>", () => {
    const input = [
      '<!-- keep > inside comment -->',
      '<PathOfBuilding2>',
      '<Build label="DPS > 100k" note=\'a > b > c\'/>',
      '<Notes>raw notes with tag="x > y" and > arrows</Notes>',
      '<Notes/>',
      '<Skill label="A > B"><![CDATA[raw > cdata]]></Skill>',
      '</PathOfBuilding2>',
    ].join("\n");
    const out = escapeQuotedGtInXmlTags(input);
    expect(out).toContain('<!-- keep > inside comment -->');
    expect(out).toContain('<Build label="DPS &gt; 100k" note=\'a &gt; b &gt; c\'/>');
    expect(out).toContain('<Notes>raw notes with tag="x > y" and > arrows</Notes>');
    expect(out).toContain('<Skill label="A &gt; B"><![CDATA[raw > cdata]]></Skill>');

    // Verify parsePobBuild parses attributes containing bare > cleanly
    const parsed = parsePobBuild(
      `<PathOfBuilding2><Build className="Ranger" ascendClassName="Deadeye" level="90"/><Config><Input name="customMods" string="+10% more Damage if Enemies > 2"/></Config></PathOfBuilding2>`,
    );
    expect(parsed.config.customMods).toBe("+10% more Damage if Enemies > 2");
  });

  it("checks Darkness-vs-Rage only on Darkness builds and distinguishes dormant Meginord's Girdle", () => {
    // Non-Darkness build with Rage should NOT trigger Darkness-vs-Rage flags
    const nonDarkness = auditPobBuild(
      parsePobBuild(`<PathOfBuilding2>
        <Build className="Warrior" ascendClassName="Titan" level="90"/>
        <Config><Input name="multiplierRage" number="30"/></Config>
        <PlayerStat stat="Str" value="150"/>
        <PlayerStat stat="CombinedDPS" value="250000"/>
      </PathOfBuilding2>`),
    );
    expect(nonDarkness.inflation_flags.some((f) => /darkness_rage/i.test(f.flag))).toBe(false);

    // Darkness build with Str < 200 and Meginord's Girdle -> dormant trigger (medium), not high conflict
    const dormant = auditPobBuild(
      parsePobBuild(`<PathOfBuilding2>
        <Build className="Monk" ascendClassName="Acolyte of Chayula" level="90"/>
        <Items activeItemSet="1">
          <Item id="1">Rarity: UNIQUE
Meginord's Girdle
Rawhide Belt
Implicits: 0
Gain 2 Rage on Hit while you have at least 200 Strength</Item>
          <ItemSet id="1"><Slot name="Belt" itemId="1"/></ItemSet>
        </Items>
        <PlayerStat stat="Darkness" value="1000"/>
        <PlayerStat stat="Str" value="120"/>
        <PlayerStat stat="CombinedDPS" value="180000"/>
      </PathOfBuilding2>`),
    );
    const dormantFlag = dormant.inflation_flags.find((f) => f.flag === "darkness_rage_dormant_trigger");
    expect(dormantFlag).toBeDefined();
    expect(dormantFlag?.severity).toBe("medium");
    expect(dormantFlag?.dps_discount_pct).toBeNull();
    expect(dormant.inflation_flags.some((f) => f.flag === "darkness_rage_conflict")).toBe(false);
    expect(dormant.sheet_dps_unreliable).toBeUndefined();

    // Darkness build with active multiplierRage > 0 -> high conflict & sheet_dps_unreliable
    const active = auditPobBuild(
      parsePobBuild(`<PathOfBuilding2>
        <Build className="Monk" ascendClassName="Acolyte of Chayula" level="90"/>
        <Config><Input name="multiplierRage" number="25"/></Config>
        <PlayerStat stat="MaxDarkness" value="900"/>
        <PlayerStat stat="CombinedDPS" value="220000"/>
      </PathOfBuilding2>`),
    );
    const conflictFlag = active.inflation_flags.find((f) => f.flag === "darkness_rage_conflict");
    expect(conflictFlag).toBeDefined();
    expect(conflictFlag?.severity).toBe("high");
    expect(conflictFlag?.dps_discount_pct).toBeNull();
    expect(active.sheet_dps_unreliable).toBe(true);
    expect(active.unmodeled_combo_factors).toContain("darkness_vs_rage_mutual_exclusion");
  });

  it("flags conditional-padding supports with null discount, unverified Low Life, resist-inversion anti-synergy, and Melting Maelstrom unblockable Chaos", () => {
    const xml = `<PathOfBuilding2>
      <Build className="Sorceress" ascendClassName="Stormweaver" level="92" mainSocketGroup="1"/>
      <Config>
        <Input name="conditionLowLife" boolean="true"/>
        <Input name="conditionEnemyFireExposure" boolean="true"/>
      </Config>
      <Skills>
        <Skill enabled="true">
          <Gem nameSpec="Spark" level="20" enabled="true"/>
          <Gem nameSpec="Rageforged II" gemId="SupportRageforged" level="20" enabled="true"/>
          <Gem nameSpec="Minion Pact" gemId="SupportMinionPact" level="20" enabled="true"/>
          <Gem nameSpec="Find Weakness" gemId="SupportFindWeakness" level="20" enabled="true"/>
          <Gem nameSpec="Execute" gemId="SupportExecute" level="20" enabled="true"/>
          <Gem nameSpec="Hourglass" gemId="SupportHourglass" level="20" enabled="true"/>
          <Gem nameSpec="Exploit Weakness" gemId="SupportExploitWeakness" level="20" enabled="true"/>
          <Gem nameSpec="Close Combat" gemId="SupportCloseCombat" level="20" enabled="true"/>
          <Gem nameSpec="Rakiata's Flow" gemId="SupportRakiatasFlow" level="20" enabled="true"/>
          <Gem nameSpec="Elemental Penetration" gemId="SupportElementalPenetration" level="20" enabled="true"/>
        </Skill>
      </Skills>
      <Items activeItemSet="1">
        <Item id="1">Rarity: UNIQUE
Melting Maelstrom
Ultimate Mana Flask
Implicits: 0</Item>
        <ItemSet id="1"><Slot name="Flask 2" itemId="1"/></ItemSet>
      </Items>
      <PlayerStat stat="CombinedDPS" value="500000"/>
      <PlayerStat stat="Life" value="2500"/>
      <PlayerStat stat="LifeUnreserved" value="2500"/>
      <PlayerStat stat="EnergyShield" value="1000"/>
    </PathOfBuilding2>`;

    const result = auditPobBuild(parsePobBuild(xml));
    const condFlag = result.inflation_flags.find((f) => f.flag === "conditional_padding_support");
    expect(condFlag).toBeDefined();
    expect(condFlag?.dps_discount_pct).toBeNull();
    for (const name of ["Rageforged", "Minion Pact", "Find Weakness", "Execute", "Hourglass", "Exploit Weakness", "Close Combat"]) {
      expect(condFlag?.reason).toContain(name);
    }

    const llFlag = result.inflation_flags.find((f) => f.flag === "unverified_low_life");
    expect(llFlag).toBeDefined();
    expect(llFlag?.severity).toBe("high");
    expect(llFlag?.dps_discount_pct).toBeNull();

    const invertFlag = result.inflation_flags.find((f) => f.flag === "resist_inversion_anti_synergy");
    expect(invertFlag).toBeDefined();
    expect(invertFlag?.severity).toBe("high");
    expect(invertFlag?.dps_discount_pct).toBeNull();

    expect(result.sheet_dps_unreliable).toBe(true);
    expect(result.unmodeled_combo_factors?.length).toBeGreaterThanOrEqual(4);
    expect(result.gear_summary.notable_interactions.some((n) => /Melting Maelstrom.*unblockable Chaos/i.test(n))).toBe(true);

    // Valid Low-Life enabler (<=35% unreserved life) must NOT trigger unverified_low_life
    const validLL = auditPobBuild(
      parsePobBuild(`<PathOfBuilding2>
        <Build className="Witch" ascendClassName="Infernalist" level="90"/>
        <Config><Input name="conditionLowLife" boolean="true"/></Config>
        <PlayerStat stat="Life" value="2000"/>
        <PlayerStat stat="LifeUnreserved" value="600"/>
        <PlayerStat stat="CombinedDPS" value="300000"/>
      </PathOfBuilding2>`),
    );
    expect(validLL.inflation_flags.some((f) => f.flag === "unverified_low_life")).toBe(false);
  });

  it("emits 1.0 drift warnings in analyzeBuildPatchImpact for Rakiata's Flow, Uhtred's Constellation, Brutality I/II, Muster, and Melting Maelstrom", () => {
    const build = parsePobBuild(`<PathOfBuilding2>
      <Build className="Witch" ascendClassName="Lich" level="90" mainSocketGroup="1"/>
      <Skills>
        <Skill enabled="true">
          <Gem nameSpec="Spark" level="20" enabled="true"/>
          <Gem nameSpec="Rakiata's Flow" gemId="SupportRakiatasFlow" level="20" enabled="true"/>
          <Gem nameSpec="Uhtred's Constellation" gemId="SupportUhtredsConstellation" level="20" enabled="true"/>
          <Gem nameSpec="Brutality II" gemId="SupportBrutality" level="20" enabled="true"/>
          <Gem nameSpec="Muster" gemId="SupportMuster" level="20" enabled="true"/>
        </Skill>
      </Skills>
      <Items activeItemSet="1">
        <Item id="1">Rarity: UNIQUE
Melting Maelstrom
Ultimate Mana Flask
Implicits: 0</Item>
        <ItemSet id="1"><Slot name="Flask 2" itemId="1"/></ItemSet>
      </Items>
    </PathOfBuilding2>`);

    const impact = analyzeBuildPatchImpact(build);
    const subjects = impact.findings.map((f) => f.subject);
    expect(subjects).toContain("Rakiata's Flow");
    expect(subjects).toContain("Uhtred's Constellation");
    expect(subjects.some((s) => /Brutality/i.test(s))).toBe(true);
    expect(subjects).toContain("Muster");
    const maelstrom = impact.findings.find((f) => f.subject === "Melting Maelstrom");
    expect(maelstrom?.detail).toMatch(/unblockable Chaos/i);
  });
});

describe("Bonded Shaman-only guard, Sand of the Dunes tag note, and stale XML phrasing", () => {
  it("flags Bonded: rune lines INACTIVE on non-Shaman ascendancies and allows them on Shaman", () => {
    const mkXml = (className: string, ascendancy: string) => `<PathOfBuilding2>
      <Build className="${className}" ascendClassName="${ascendancy}" level="92" mainSocketGroup="1"/>
      <Skills>
        <Skill enabled="true"><Gem nameSpec="Cyclone" level="20" quality="20" enabled="true"/></Skill>
      </Skills>
      <Items activeItemSet="1">
        <Item id="1">Rarity: RARE
Rune Blade
Vaal Greatsword
Implicits: 0
{enchant}{rune}Bonded: 20% increased Armour Break</Item>
        <ItemSet id="1"><Slot name="Weapon 1" itemId="1"/></ItemSet>
      </Items>
      <PlayerStat stat="CombinedDPS" value="400000"/>
      <PlayerStat stat="TotalEHP" value="25000"/>
      <PlayerStat stat="Life" value="3000"/>
      <PlayerStat stat="FireResist" value="75"/>
      <PlayerStat stat="ColdResist" value="75"/>
      <PlayerStat stat="LightningResist" value="75"/>
      <PlayerStat stat="ChaosResist" value="75"/>
    </PathOfBuilding2>`;

    const nonShaman = auditPobBuild(parsePobBuild(mkXml("Duelist", "Master at Arms")));
    expect(nonShaman.gear_summary.bonded_active).toBe(false);
    expect(nonShaman.gear_summary.equipped[0]?.key_mods.some((m) => /Bonded:/i.test(m))).toBe(false);
    expect(nonShaman.gear_summary.notable_interactions.some((n) => /INACTIVE Bonded:.*CanUseBonded = false/i.test(n))).toBe(true);
    expect(nonShaman.inflation_flags.some((f) => f.flag === "inactive_bonded_rune")).toBe(true);

    const shaman = auditPobBuild(parsePobBuild(mkXml("Druid", "Shaman")));
    expect(shaman.gear_summary.bonded_active).toBe(true);
    expect(shaman.gear_summary.equipped[0]?.key_mods.some((m) => /Bonded: 20% increased Armour Break/i.test(m))).toBe(true);
    expect(shaman.gear_summary.notable_interactions.some((n) => /INACTIVE Bonded:/i.test(n))).toBe(false);
    expect(shaman.inflation_flags.some((f) => f.flag === "inactive_bonded_rune")).toBe(false);
  });

  it("surfaces socket_bound_runes and replaceable_sockets on Glyph League boots from mod text alone", () => {
    const xml = `<PathOfBuilding2>
      <Build className="Duelist" ascendClassName="Master at Arms" level="94" mainSocketGroup="1"/>
      <Items activeItemSet="1">
        <Item id="1">Rarity: RARE
Glyph League
Warlord Greaves
Sockets: S S
Implicits: 1
{enchant}{rune}Can roll Chronomancy modifiers
30% increased Movement Speed
+85 to maximum Life</Item>
        <Item id="2">Rarity: RARE
Plain Ring
Iron Ring
Implicits: 1
Adds 1 to 4 Physical Damage to Attacks
+70 to maximum Life</Item>
        <ItemSet id="1">
          <Slot name="Boots" itemId="1"/>
          <Slot name="Ring 1" itemId="2"/>
        </ItemSet>
      </Items>
      <PlayerStat stat="CombinedDPS" value="400000"/>
      <PlayerStat stat="TotalEHP" value="25000"/>
      <PlayerStat stat="Life" value="3000"/>
      <PlayerStat stat="FireResist" value="75"/>
      <PlayerStat stat="ColdResist" value="75"/>
      <PlayerStat stat="LightningResist" value="75"/>
      <PlayerStat stat="ChaosResist" value="75"/>
    </PathOfBuilding2>`;

    const audit = auditPobBuild(parsePobBuild(xml));
    const boots = audit.gear_summary.equipped.find((g) => g.name === "Glyph League");
    expect(boots?.socket_bound_runes).toEqual(["Uhtred's Sidereus"]);
    expect(boots?.replaceable_sockets).toBe(1);
    expect(
      audit.gear_summary.notable_interactions.some(
        (n) => /SOCKET-BOUND/i.test(n) && /Uhtred's Sidereus/i.test(n) && /1 replaceable socket/i.test(n),
      ),
    ).toBe(true);

    // Items with 0 socket-bound runes omit both fields to stay compact
    const ring = audit.gear_summary.equipped.find((g) => g.name === "Plain Ring");
    expect(ring?.socket_bound_runes).toBeUndefined();
    expect(ring?.replaceable_sockets).toBeUndefined();
  });

  it("notes Sand of the Dunes lacks Melee tag/quality and phrases SpiritUnreserved < 0 and set1/set2 overlap as verify in-game", () => {
    const xml = `<PathOfBuilding2>
      <Build className="Duelist" ascendClassName="Master at Arms" level="92" mainSocketGroup="1"/>
      <Skills>
        <Skill enabled="true" source="Tree:30726" set1="true" set2="true">
          <Gem nameSpec="Sand of the Dunes" level="20" quality="0" enabled="true"/>
        </Skill>
      </Skills>
      <PlayerStat stat="CombinedDPS" value="500000"/>
      <PlayerStat stat="TotalEHP" value="30000"/>
      <PlayerStat stat="Life" value="3000"/>
      <PlayerStat stat="Spirit" value="100"/>
      <PlayerStat stat="SpiritUnreserved" value="-12"/>
      <PlayerStat stat="FireResist" value="75"/>
      <PlayerStat stat="ColdResist" value="75"/>
      <PlayerStat stat="LightningResist" value="75"/>
      <PlayerStat stat="ChaosResist" value="75"/>
    </PathOfBuilding2>`;

    const parsed = parsePobBuild(xml);
    expect(parsed.skillGroups[0]?.weaponSets).toEqual([1, 2]);
    expect(parsed.skillGroups[0]?.staleSetFlagOverlap).toBe(true);

    const audit = auditPobBuild(parsed);
    expect(audit.gear_summary.notable_interactions.some((n) => /Sand of the Dunes.*Gemcutter's Prisms.*Attack Skills.*NOT.*Melee/i.test(n))).toBe(true);
    expect(audit.gear_summary.notable_interactions.some((n) => /set1="true" set2="true".*verify weapon-set bindings? in-game \(PoB2 XML imports can be stale\)/i.test(n))).toBe(true);
    expect(audit.bottlenecks.some((b) => /Negative unreserved Spirit \(-12 Spirit over-reserved\).*verify in-game \(PoB2 XML imports can be stale\)/i.test(b.issue))).toBe(true);
    expect(audit.bottlenecks.some((b) => /0% quality.*Sand of the Dunes/i.test(b.issue))).toBe(false);
  });

  it('flags stale <Skill removed="true"> ghost groups without counting them toward skill-slot capacity', () => {
    const xml = `<PathOfBuilding2>
      <Build className="Duelist" ascendClassName="Master at Arms" level="92" mainSocketGroup="1"/>
      <Skills>
        <Skill enabled="true">
          <Gem nameSpec="Engage" level="20" quality="20" enabled="true"/>
        </Skill>
        <Skill enabled="true" removed="true" source="Item:12:Old Spear" slot="Weapon 1">
          <Gem nameSpec="Spear Stab" level="1" quality="0" enabled="true"/>
        </Skill>
        <Skill enabled="false" removed="true" label="Ghost Group">
          <Gem nameSpec="Old Skill" level="20" quality="0" enabled="true"/>
        </Skill>
      </Skills>
      <PlayerStat stat="CombinedDPS" value="500000"/>
      <PlayerStat stat="TotalEHP" value="30000"/>
      <PlayerStat stat="Life" value="3000"/>
      <PlayerStat stat="FireResist" value="75"/>
      <PlayerStat stat="ColdResist" value="75"/>
      <PlayerStat stat="LightningResist" value="75"/>
      <PlayerStat stat="ChaosResist" value="75"/>
    </PathOfBuilding2>`;

    const parsed = parsePobBuild(xml);
    expect(parsed.skillGroups).toHaveLength(1);
    expect(parsed.removedSkillGroups).toHaveLength(2);

    const audit = auditPobBuild(parsed);
    expect(audit.skill_slot_summary?.used).toBe(1);
    expect(
      audit.config_warnings?.some((w) =>
        /2 stale removed="true" skill group\(s\) — delete in PoB2 to avoid false skill-slot overflow/i.test(w),
      ),
    ).toBe(true);
    expect(
      audit.gear_summary.notable_interactions.some((n) =>
        /2 stale removed="true" skill group\(s\).*Spear Stab.*Ghost Group/i.test(n),
      ),
    ).toBe(true);
  });

  it("resolves local .xml file paths in comparePobBuildsWithEngine", async () => {
    const dir = mkdtempSync(join(tmpdir(), "exile-mcp-compare-"));
    try {
      const pathA = join(dir, "build-a.xml");
      const pathB = join(dir, "build-b.xml");
      writeFileSync(
        pathA,
        `<PathOfBuilding2><Build className="Duelist" ascendClassName="Master at Arms" level="90"/>
          <PlayerStat stat="CombinedDPS" value="300000"/><PlayerStat stat="TotalEHP" value="25000"/>
          <PlayerStat stat="Life" value="3000"/><PlayerStat stat="FireResist" value="75"/>
          <PlayerStat stat="ColdResist" value="75"/><PlayerStat stat="LightningResist" value="75"/>
          <PlayerStat stat="ChaosResist" value="75"/></PathOfBuilding2>`,
        "utf8",
      );
      writeFileSync(
        pathB,
        `<PathOfBuilding2><Build className="Duelist" ascendClassName="Master at Arms" level="92"/>
          <PlayerStat stat="CombinedDPS" value="450000"/><PlayerStat stat="TotalEHP" value="30000"/>
          <PlayerStat stat="Life" value="3500"/><PlayerStat stat="FireResist" value="75"/>
          <PlayerStat stat="ColdResist" value="75"/><PlayerStat stat="LightningResist" value="75"/>
          <PlayerStat stat="ChaosResist" value="75"/></PathOfBuilding2>`,
        "utf8",
      );

      const cmp = await comparePobBuildsWithEngine(pathA, pathB);
      expect(cmp.build_a.dps).toBe(300000);
      expect(cmp.build_b.dps).toBe(450000);
      expect(cmp.deltas.life_diff).toBe(500);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("PoB2 session-codified sustain, Exposure overcap, Hyrri's Draw, shield quality, and dead-node checks", () => {
  it("flags Cradle of Blood zeroing out Karui Artefacts Guard and Greatwolf MoM caution", () => {
    const xml = `<PathOfBuilding2>
      <Build className="Duelist" ascendClassName="Master at Arms" level="92" mainSocketGroup="1"/>
      <Tree activeSpec="1"><Spec treeVersion="1_0" nodes="49874"/></Tree>
      <Skills>
        <Skill enabled="true"><Gem nameSpec="Eviscerate" level="20" quality="20" enabled="true"/></Skill>
      </Skills>
      <Items activeItemSet="1">
        <Item id="1">Rarity: UNIQUE
Cradle of Blood
Anemic Flask
Implicits: 0
No Mana Recovery</Item>
        <Item id="2">Rarity: RARE
Test Plate
Astral Plate
Quality: +20%
Sockets: S
Rune: The Greatwolf's Rune of Willpower
Implicits: 0
+100 to maximum Life</Item>
        <ItemSet id="1">
          <Slot name="Flask 2" itemId="1"/>
          <Slot name="Body Armour" itemId="2"/>
        </ItemSet>
      </Items>
      <PlayerStat stat="CombinedDPS" value="500000"/>
      <PlayerStat stat="TotalEHP" value="30000"/>
      <PlayerStat stat="Life" value="3500"/>
      <PlayerStat stat="FireResist" value="75"/>
      <PlayerStat stat="ColdResist" value="75"/>
      <PlayerStat stat="LightningResist" value="75"/>
      <PlayerStat stat="ChaosResist" value="75"/>
    </PathOfBuilding2>`;

    const audit = auditPobBuild(parsePobBuild(xml));
    expect(audit.bottlenecks.some((b) => b.category === "sustain" && /Cradle of Blood.*zeroes out Karui Artefacts/i.test(b.issue))).toBe(true);
    expect(audit.gear_summary.notable_interactions.some((n) => /Cradle of Blood.*Greatwolf's Rune of Willpower/i.test(n))).toBe(true);
  });

  it("flags high Atalui's Bloodletting Life cost/sec vs LifeLeechGainRate, Abundance penalty/swap wipe, and Lifetap on Engage", () => {
    const xml = `<PathOfBuilding2>
      <Build className="Duelist" ascendClassName="Master at Arms" level="92" mainSocketGroup="1"/>
      <Config><ConfigSet id="1"><Input name="customMods" string="Abundance"/></ConfigSet></Config>
      <Skills>
        <Skill enabled="true">
          <Gem nameSpec="Eviscerate" level="20" quality="20" enabled="true"/>
          <Gem nameSpec="Atalui's Bloodletting" gemId="Metadata/Items/Gems/SupportGemAtalui" level="20" quality="0" enabled="true"/>
        </Skill>
        <Skill enabled="true">
          <Gem nameSpec="Engage" level="20" quality="20" enabled="true"/>
          <Gem nameSpec="Lifetap" gemId="Metadata/Items/Gems/SupportGemLifetap" level="20" quality="0" enabled="true"/>
        </Skill>
      </Skills>
      <Items activeItemSet="1">
        <Item id="1">Rarity: RARE
Main Sword
Vaal Greatsword
Quality: +20%
Implicits: 0</Item>
        <Item id="2">Rarity: RARE
Swap Sword
Vaal Greatsword
Quality: +20%
Implicits: 0</Item>
        <ItemSet id="1">
          <Slot name="Weapon 1" itemId="1"/>
          <Slot name="Weapon 1 Swap" itemId="2"/>
        </ItemSet>
      </Items>
      <PlayerStat stat="CombinedDPS" value="800000"/>
      <PlayerStat stat="TotalEHP" value="35000"/>
      <PlayerStat stat="Life" value="2880"/>
      <PlayerStat stat="LifePerSecondCost" value="4730"/>
      <PlayerStat stat="LifeLeechGainRate" value="327"/>
      <PlayerStat stat="LifeRegenRecovery" value="50"/>
      <PlayerStat stat="FireResist" value="75"/>
      <PlayerStat stat="ColdResist" value="75"/>
      <PlayerStat stat="LightningResist" value="75"/>
      <PlayerStat stat="ChaosResist" value="75"/>
    </PathOfBuilding2>`;

    const audit = auditPobBuild(parsePobBuild(xml));
    expect(
      audit.bottlenecks.some(
        (b) =>
          b.category === "sustain" &&
          /4730\/s cost \(Atalui's Bloodletting\) vs 327\/s Life Leech/i.test(b.issue) &&
          /Abundance/i.test(b.issue),
      ),
    ).toBe(true);
    expect(
      audit.gear_summary.notable_interactions.some((n) => /Abundance.*-80%.*weapon swaps.*Restraint/i.test(n)),
    ).toBe(true);
    expect(
      audit.gear_summary.notable_interactions.some((n) => /Lifetap.*Engage.*no Life Leech III/i.test(n)),
    ).toBe(true);

    // Zero Life Leech variant
    const zeroLeechXml = xml.replace('value="327"', 'value="0"');
    const zeroAudit = auditPobBuild(parsePobBuild(zeroLeechXml));
    expect(
      zeroAudit.bottlenecks.some(
        (b) => b.category === "sustain" && /0 Life Leech \(LifeLeechGainRate: 0/i.test(b.issue),
      ),
    ).toBe(true);
  });

  it("flags Hyrri's Draw on non-Bow melee skills and catches 0% quality swap-set shields like Svalinn", () => {
    const meleeXml = `<PathOfBuilding2>
      <Build className="Duelist" ascendClassName="Master at Arms" level="92" mainSocketGroup="1"/>
      <Skills>
        <Skill enabled="true">
          <Gem nameSpec="Shock and Awe" level="20" quality="20" enabled="true"/>
          <Gem nameSpec="Hyrri's Draw" gemId="Metadata/Items/Gems/SupportGemHyrrisDraw" level="20" quality="0" enabled="true"/>
        </Skill>
      </Skills>
      <Items activeItemSet="1" useSecondWeaponSet="true">
        <Item id="1">Rarity: RARE
Soul Razor
Rune Dagger
Quality: +20%
Implicits: 0</Item>
        <Item id="2">Rarity: UNIQUE
Svalinn
Crucible Tower Shield
Quality: +0%
Implicits: 0</Item>
        <Item id="3">Rarity: RARE
Corpse Slicer
Vaal Greatsword
Quality: +20%
Implicits: 0</Item>
        <ItemSet id="1">
          <Slot name="Weapon 1" itemId="1"/>
          <Slot name="Weapon 2" itemId="2"/>
          <Slot name="Weapon 1 Swap" itemId="3"/>
        </ItemSet>
      </Items>
      <PlayerStat stat="CombinedDPS" value="400000"/>
      <PlayerStat stat="TotalEHP" value="35000"/>
      <PlayerStat stat="Life" value="3500"/>
      <PlayerStat stat="FireResist" value="75"/>
      <PlayerStat stat="ColdResist" value="75"/>
      <PlayerStat stat="LightningResist" value="75"/>
      <PlayerStat stat="ChaosResist" value="75"/>
    </PathOfBuilding2>`;

    const meleeAudit = auditPobBuild(parsePobBuild(meleeXml));
    expect(meleeAudit.bottlenecks.some((b) => /Hyrri's Draw.*Bow-only.*Shock and Awe/i.test(b.issue))).toBe(true);
    expect(meleeAudit.bottlenecks.some((b) => /0% quality.*Svalinn.*Weapon 2/i.test(b.issue))).toBe(true);

    // Explicit Weapon 2 Swap shield at 0% quality must also be caught and labelled swap
    const swapShieldXml = meleeXml
      .replace('useSecondWeaponSet="true"', 'useSecondWeaponSet="false"')
      .replace('<Slot name="Weapon 2" itemId="2"/>', '<Slot name="Weapon 2 Swap" itemId="2"/>');
    const swapAudit = auditPobBuild(parsePobBuild(swapShieldXml));
    expect(swapAudit.bottlenecks.some((b) => /0% quality.*Svalinn.*Weapon 2 Swap, swap/i.test(b.issue))).toBe(true);

    // Bow skill should NOT false-flag Hyrri's Draw
    const bowXml = `<PathOfBuilding2>
      <Build className="Ranger" ascendClassName="Deadeye" level="92" mainSocketGroup="1"/>
      <Skills>
        <Skill enabled="true">
          <Gem nameSpec="Ice Shot" level="20" quality="20" enabled="true"/>
          <Gem nameSpec="Hyrri's Draw" gemId="Metadata/Items/Gems/SupportGemHyrrisDraw" level="20" quality="0" enabled="true"/>
        </Skill>
      </Skills>
      <Items activeItemSet="1">
        <Item id="1">Rarity: RARE
Storm Bow
Dualstring Bow
Quality: +20%
Implicits: 0</Item>
        <ItemSet id="1"><Slot name="Weapon 1" itemId="1"/></ItemSet>
      </Items>
      <PlayerStat stat="CombinedDPS" value="400000"/>
      <PlayerStat stat="TotalEHP" value="35000"/>
      <PlayerStat stat="Life" value="3500"/>
      <PlayerStat stat="FireResist" value="75"/>
      <PlayerStat stat="ColdResist" value="75"/>
      <PlayerStat stat="LightningResist" value="75"/>
      <PlayerStat stat="ChaosResist" value="75"/>
    </PathOfBuilding2>`;
    const bowAudit = auditPobBuild(parsePobBuild(bowXml));
    expect(bowAudit.bottlenecks.some((b) => /Hyrri's Draw/i.test(b.issue))).toBe(false);
  });

  it("warns on thin elemental overcap (< +15% vs -30% Exposure) only when overcap stats exist, suggests reallocating wasted runes, and checks Ignite/Shock charms", () => {
    const mkXml = (overcapStats: string, extraItems = "", extraSkills = "") => `<PathOfBuilding2>
      <Build className="Duelist" ascendClassName="Master at Arms" level="92" mainSocketGroup="1"/>
      <Skills>
        <Skill enabled="true"><Gem nameSpec="Eviscerate" level="20" quality="20" enabled="true"/></Skill>
        ${extraSkills}
      </Skills>
      <Items activeItemSet="1">
        <Item id="1">Rarity: UNIQUE
Morior Invictus
Grand Regalia
Quality: +20%
Sockets: S
Rune: Perfect Glacial Rune
Implicits: 0</Item>
        <Item id="2">Rarity: UNIQUE
Mageblood
Utility Belt
Charm Slots: 3
Implicits: 0
Legacy of Jade
Legacy of Silver</Item>
        <Item id="3">Rarity: UNIQUE
Rite of Passage
Golden Charm
Implicits: 0</Item>
        ${extraItems}
        <ItemSet id="1">
          <Slot name="Body Armour" itemId="1"/>
          <Slot name="Belt" itemId="2"/>
          <Slot name="Charm 1" itemId="3"/>
        </ItemSet>
      </Items>
      <PlayerStat stat="CombinedDPS" value="500000"/>
      <PlayerStat stat="TotalEHP" value="30000"/>
      <PlayerStat stat="Life" value="3600"/>
      <PlayerStat stat="Armour" value="7415"/>
      <PlayerStat stat="FireResist" value="76"/>
      <PlayerStat stat="ColdResist" value="75"/>
      <PlayerStat stat="LightningResist" value="75"/>
      <PlayerStat stat="ChaosResist" value="75"/>
      ${overcapStats}
    </PathOfBuilding2>`;

    // Without overcap stats -> NO false thin-overcap warning
    const noOvercap = auditPobBuild(parsePobBuild(mkXml("")));
    expect(noOvercap.bottlenecks.some((b) => /Thin elemental overcap/i.test(b.issue))).toBe(false);
    // Missing Ignite + Shock charms still caught
    expect(noOvercap.bottlenecks.some((b) => /Missing elemental ailment charm.*Dousing Charm.*Grounding Charm/i.test(b.issue))).toBe(true);

    // With thin Fire (+7%) & Lightning (+4%) and excess Cold (+17%) -> warns & calls out Glacial Rune
    const thinAudit = auditPobBuild(
      parsePobBuild(
        mkXml(
          `<PlayerStat stat="FireResistOverCap" value="7"/>
           <PlayerStat stat="ColdResistOverCap" value="17"/>
           <PlayerStat stat="LightningResistOverCap" value="4"/>`,
          `<Item id="4">Rarity: RARE
Test Gloves
Steel Gauntlets
Quality: +20%
Implicits: 0
40% of Armour also applies to Elemental Damage</Item>`,
          `<Skill enabled="true">
             <Gem nameSpec="Time of Need" level="20" quality="20" enabled="true"/>
             <Gem nameSpec="Second Wind II" gemId="Metadata/Items/Gems/SupportGemSecondWindII" level="20" quality="0" enabled="true"/>
           </Skill>`,
        ).replace('<Slot name="Charm 1" itemId="3"/>', '<Slot name="Charm 1" itemId="3"/><Slot name="Gloves" itemId="4"/>'),
      ),
    );
    const overcapB = thinAudit.bottlenecks.find((b) => /Thin elemental overcap/i.test(b.issue));
    expect(overcapB).toBeDefined();
    expect(overcapB!.issue).toMatch(/Fire \+7% overcap -> 53%.*Lightning \+4% overcap -> 49%/i);
    expect(overcapB!.fix).toMatch(/Perfect Glacial Rune.*Cold already \+17% overcapped/i);

    // Low Armour with Armour-to-Ele + Mageblood missing Legacy of Granite
    expect(
      thinAudit.bottlenecks.some((b) => /Low Armour \(7,415\).*Armour also applies to Elemental.*Mageblood lacks Legacy of Granite/i.test(b.issue)),
    ).toBe(true);

    // Time of Need + Second Wind note
    expect(
      thinAudit.gear_summary.notable_interactions.some((n) => /Time of Need has Second Wind.*Cooldown Recovery II/i.test(n)),
    ).toBe(true);
  });

  it("flags dead Satiated / Blood Ground notables (Sanguine Rite, Vampiric Embrace) without Blood Pool / Bat Idol", () => {
    const mkXml = (extraItem = "") => `<PathOfBuilding2>
      <Build className="Duelist" ascendClassName="Master at Arms" level="92" mainSocketGroup="1"/>
      <Tree activeSpec="1"><Spec treeVersion="1_0" nodes="61197,49467"/></Tree>
      <Items activeItemSet="1">
        ${extraItem}
        <ItemSet id="1">${extraItem ? '<Slot name="Weapon 1" itemId="1"/>' : ""}</ItemSet>
      </Items>
      <PlayerStat stat="CombinedDPS" value="500000"/>
      <PlayerStat stat="TotalEHP" value="30000"/>
      <PlayerStat stat="Life" value="3600"/>
      <PlayerStat stat="FireResist" value="75"/>
      <PlayerStat stat="ColdResist" value="75"/>
      <PlayerStat stat="LightningResist" value="75"/>
      <PlayerStat stat="ChaosResist" value="75"/>
    </PathOfBuilding2>`;

    const deadAudit = auditPobBuild(parsePobBuild(mkXml("")));
    expect(deadAudit.bottlenecks.some((b) => /Dead Satiated.*Sanguine Rite, Vampiric Embrace/i.test(b.issue))).toBe(true);

    const aliveAudit = auditPobBuild(
      parsePobBuild(
        mkXml(`<Item id="1">Rarity: RARE
Loath Fang
Vaal Greatsword
Quality: +20%
Implicits: 0
Grants Skill: Level 18 Blood Pool</Item>`),
      ),
    );
    expect(aliveAudit.bottlenecks.some((b) => /Dead Satiated/i.test(b.issue))).toBe(false);
  });

  it("ignores decoy <Item>/<Slot> tags inside <Notes> and comments when detecting dropped items", async () => {
    const xml = `<PathOfBuilding2>
      <Build className="Ranger" ascendClassName="Deadeye" level="90">
        <PlayerStat stat="CombinedDPS" value="500000"/>
        <PlayerStat stat="Life" value="3000"/>
      </Build>
      <Notes>
        <Items activeItemSet="1">
          <Item id="99">Fake</Item>
          <ItemSet id="1"><Slot name="Helmet" itemId="99"/></ItemSet>
        </Items>
      </Notes>
      <Items activeItemSet="1">
        <!-- <Slot name="Boots" itemId="77"/> -->
        <Item id="1">Rarity: RARE
Real Helm
Kamasan Tiara
Implicits: 0
+80 to maximum Life</Item>
        <ItemSet id="1" title="Endgame > Maps">
          <Slot name="Helmet" itemId="1"/>
          <Slot name="Gloves" itemId="42"/>
        </ItemSet>
      </Items>
    </PathOfBuilding2>`;
    const audit = await auditPobBuildWithEngine(xml, { env: { POB_ENGINE_URL: "", EXILE_MCP_POB_SRC: "" } });
    expect(audit.not_counted?.dropped_items).toEqual([{ slot: "Gloves", item_id: 42 }]);
  });

  it("flags every rune in POE2_REMOVED_RUNES (preserving removed_vision_rune_1_0) and rejects stale classes", () => {
    const baseXml = `<PathOfBuilding2>
      <Build className="Ranger" ascendClassName="Deadeye" level="90"/>
      <Items activeItemSet="1">
        <Item id="1">Rarity: RARE
Test Helm
Kamasan Tiara
Implicits: 0</Item>
        <ItemSet id="1"><Slot name="Helmet" itemId="1"/></ItemSet>
      </Items>
    </PathOfBuilding2>`;
    for (const removed of POE2_REMOVED_RUNES) {
      const parsed = parsePobBuild(baseXml);
      parsed.items[0]!.runes = [removed];
      const notes = auditPobBuild(parsed).migration_notes ?? [];
      if (removed.toLowerCase() === "vision rune") {
        expect(notes.some((n) => n.flag === "removed_vision_rune_1_0")).toBe(true);
      } else {
        expect(notes.some((n) => n.flag === "removed_rune_1_0" && n.reason.includes(removed)), removed).toBe(true);
      }
    }
    expect(isRecognizedPoe2Class("Duelist", "Gladiator")).toBe(false);
    expect(isRecognizedPoe2Class("Shadow", "Saboteur")).toBe(false);
    expect(isRecognizedPoe2Class("Mercenary", "Witch Hunter")).toBe(false);
    expect(isRecognizedPoe2Class("Mercenary", "Witchhunter")).toBe(true);
  });
});

describe("live-audit noise suppression, VariantOverride decoding, compact key_mods, and secondary-skill sustain", () => {
  it("suppresses empty support socket bottlenecks for default basic weapon/shield skills unless main skill", () => {
    const xml = `<PathOfBuilding2>
      <Build className="Duelist" ascendClassName="Master at Arms" level="94" mainSocketGroup="1"/>
      <Skills>
        <Skill enabled="true">
          <Gem nameSpec="Eviscerate" level="20" quality="20" enabled="true"/>
          <Gem nameSpec="Support A" gemId="Metadata/Items/Gems/SupportGemA" level="20" quality="0" enabled="true"/>
          <Gem nameSpec="Support B" gemId="Metadata/Items/Gems/SupportGemB" level="20" quality="0" enabled="true"/>
          <Gem nameSpec="Support C" gemId="Metadata/Items/Gems/SupportGemC" level="20" quality="0" enabled="true"/>
          <Gem nameSpec="Support D" gemId="Metadata/Items/Gems/SupportGemD" level="20" quality="0" enabled="true"/>
          <Gem nameSpec="Support E" gemId="Metadata/Items/Gems/SupportGemE" level="20" quality="0" enabled="true"/>
        </Skill>
        <Skill enabled="true" source="Item:1:Soul Razor">
          <Gem nameSpec="Dagger Stab" level="20" quality="0" enabled="true"/>
          <Gem nameSpec="Martial Tempo" gemId="Metadata/Items/Gems/SupportGemMartialTempo" level="20" quality="0" enabled="true"/>
        </Skill>
        <Skill enabled="true" source="Item:2:Svalinn">
          <Gem nameSpec="Parry" level="20" quality="0" enabled="true"/>
          <Gem nameSpec="Blind" gemId="Metadata/Items/Gems/SupportGemBlind" level="20" quality="0" enabled="true"/>
          <Gem nameSpec="Maim" gemId="Metadata/Items/Gems/SupportGemMaim" level="20" quality="0" enabled="true"/>
          <Gem nameSpec="Knockback" gemId="Metadata/Items/Gems/SupportGemKnockback" level="20" quality="0" enabled="true"/>
        </Skill>
        <Skill enabled="true" source="Default Attack">
          <Gem nameSpec="Mace Strike" level="20" quality="0" enabled="true"/>
        </Skill>
        <Skill enabled="true" source="Item:3:Tower Shield">
          <Gem nameSpec="Raise Shield" level="20" quality="0" enabled="true"/>
        </Skill>
        <Skill enabled="true" source="Tree:30726">
          <Gem nameSpec="Sand of the Dunes" level="20" quality="0" enabled="true"/>
          <Gem nameSpec="Eroding Sands" gemId="Metadata/Items/Gems/SupportGemErodingSands" level="1" quality="0" enabled="true"/>
          <Gem nameSpec="Sandstorm" gemId="Metadata/Items/Gems/SupportGemSandstorm" level="1" quality="0" enabled="true"/>
        </Skill>
      </Skills>
      <PlayerStat stat="CombinedDPS" value="500000"/>
      <PlayerStat stat="TotalEHP" value="35000"/>
      <PlayerStat stat="Life" value="3500"/>
      <PlayerStat stat="FireResist" value="75"/>
      <PlayerStat stat="ColdResist" value="75"/>
      <PlayerStat stat="LightningResist" value="75"/>
      <PlayerStat stat="ChaosResist" value="75"/>
    </PathOfBuilding2>`;

    const audit = auditPobBuild(parsePobBuild(xml));
    expect(audit.bottlenecks.some((b) => /Dagger Stab.*empty support socket/i.test(b.issue))).toBe(false);
    expect(audit.bottlenecks.some((b) => /Parry.*empty support socket/i.test(b.issue))).toBe(false);
    expect(audit.bottlenecks.some((b) => /Mace Strike.*empty support socket/i.test(b.issue))).toBe(false);
    expect(audit.bottlenecks.some((b) => /Raise Shield.*empty support socket/i.test(b.issue))).toBe(false);
    expect(audit.bottlenecks.some((b) => /Sand of the Dunes.*3 empty support socket/i.test(b.issue))).toBe(true);

    // When a basic weapon skill IS the main skill, still warn about its empty sockets
    const mainBasicXml = xml.replace('mainSocketGroup="1"', 'mainSocketGroup="2"');
    const mainBasicAudit = auditPobBuild(parsePobBuild(mainBasicXml));
    expect(mainBasicAudit.bottlenecks.some((b) => /Dagger Stab.*4 empty support socket/i.test(b.issue))).toBe(true);
  });

  it("decodes <VariantOverride> entries directly into tree_summary.variant_overrides", () => {
    const xml = `<PathOfBuilding2>
      <Build className="Duelist" ascendClassName="Master at Arms" level="94"/>
      <Tree activeSpec="1">
        <Spec treeVersion="1_0" nodes="30726,57008">
          <Overrides>
            <VariantOverride effectId="52303" nodeId="30726"/>
            <VariantOverride effectId="14514" nodeId="57008"/>
          </Overrides>
        </Spec>
      </Tree>
      <PlayerStat stat="CombinedDPS" value="500000"/>
      <PlayerStat stat="TotalEHP" value="35000"/>
      <PlayerStat stat="Life" value="3500"/>
      <PlayerStat stat="FireResist" value="75"/>
      <PlayerStat stat="ColdResist" value="75"/>
      <PlayerStat stat="LightningResist" value="75"/>
      <PlayerStat stat="ChaosResist" value="75"/>
    </PathOfBuilding2>`;

    const audit = auditPobBuild(parsePobBuild(xml));
    expect(audit.tree_summary.variant_overrides).toEqual([
      {
        node_id: 30726,
        node_name: "Formative Years",
        effect_id: 52303,
        variant_name: "Slumborn Cunning",
        effects: ["Grants Skill: Sand of the Dunes"],
      },
      {
        node_id: 57008,
        node_name: "Defensive Styles",
        effect_id: 14514,
        variant_name: "Abundance",
        effects: [
          "Life Leech can Overflow maximum Life",
          "80% less amount of Life Leeched while on Full Life",
        ],
      },
    ]);
  });

  it("strips noisy PoB brace tags from gear_summary key_mods", () => {
    const xml = `<PathOfBuilding2>
      <Build className="Duelist" ascendClassName="Master at Arms" level="94"/>
      <Items activeItemSet="1">
        <Item id="1">Rarity: RARE
Dragon Torc
Solar Amulet
Item Level: 82
Implicits: 1
{enchant}Allocates Crushing Verdict
{tags:defences,evasion}{prefix}{fractured}{range:0.5}(39-44)% increased Evasion Rating
{prefix}{desecrated}+(34-37) to Spirit
{tags:attack}{suffix}+3 to Level of all Melee Skills</Item>
        <ItemSet id="1">
          <Slot name="Amulet" itemId="1"/>
        </ItemSet>
      </Items>
      <PlayerStat stat="CombinedDPS" value="300000"/>
      <PlayerStat stat="TotalEHP" value="25000"/>
      <PlayerStat stat="Life" value="3000"/>
      <PlayerStat stat="FireResist" value="75"/>
      <PlayerStat stat="ColdResist" value="75"/>
      <PlayerStat stat="LightningResist" value="75"/>
    </PathOfBuilding2>`;

    const audit = auditPobBuild(parsePobBuild(xml));
    const amulet = audit.gear_summary.equipped.find((g) => g.slot === "Amulet");
    expect(amulet?.key_mods).toEqual([
      "Allocates Crushing Verdict",
      "(39-44)% increased Evasion Rating",
      "{desecrated}+(34-37) to Spirit",
      "+3 to Level of all Melee Skills",
    ]);
  });

  it("surfaces secondary 5-6L Atalui's Bloodletting Life-cost risks when active skill masks them", () => {
    const xml = `<PathOfBuilding2>
      <Build className="Duelist" ascendClassName="Master at Arms" level="94" mainSocketGroup="1"/>
      <Tree activeSpec="1">
        <Spec treeVersion="1_0" nodes="57008">
          <Overrides>
            <VariantOverride effectId="14514" nodeId="57008"/>
          </Overrides>
        </Spec>
      </Tree>
      <Skills>
        <Skill enabled="true" set1="true">
          <Gem nameSpec="Sandblast" level="20" quality="20" enabled="true"/>
        </Skill>
        <Skill enabled="true" set2="true">
          <Gem nameSpec="Eviscerate" level="20" quality="20" enabled="true"/>
          <Gem nameSpec="Atalui's Bloodletting" gemId="Metadata/Items/Gems/SupportGemAtalui" level="20" quality="0" enabled="true"/>
          <Gem nameSpec="Heft" gemId="Metadata/Items/Gems/SupportGemHeft" level="20" quality="0" enabled="true"/>
          <Gem nameSpec="Brutality" gemId="Metadata/Items/Gems/SupportGemBrutality" level="20" quality="0" enabled="true"/>
          <Gem nameSpec="Swift Affliction" gemId="Metadata/Items/Gems/SupportGemSwiftAffliction" level="20" quality="0" enabled="true"/>
        </Skill>
      </Skills>
      <PlayerStat stat="CombinedDPS" value="800000"/>
      <PlayerStat stat="TotalEHP" value="35000"/>
      <PlayerStat stat="Life" value="2880"/>
      <PlayerStat stat="ManaPerSecondCost" value="33.2"/>
      <PlayerStat stat="ManaRegenRecovery" value="50"/>
      <PlayerStat stat="LifeLeechGainRate" value="327"/>
      <PlayerStat stat="FireResist" value="75"/>
      <PlayerStat stat="ColdResist" value="75"/>
      <PlayerStat stat="LightningResist" value="75"/>
      <PlayerStat stat="ChaosResist" value="75"/>
    </PathOfBuilding2>`;

    const audit = auditPobBuild(parsePobBuild(xml));
    expect(audit.sustain_summary?.mana_cost_per_sec).toBe(33.2);
    expect(audit.sustain_summary?.secondary_skill_sustain).toHaveLength(1);
    expect(audit.sustain_summary?.secondary_skill_sustain?.[0]).toMatchObject({
      skill: "Eviscerate",
      links: 5,
      weapon_sets: [2],
      life_cost_sources: ["Atalui's Bloodletting"],
    });
    expect(audit.sustain_summary?.secondary_skill_sustain?.[0]?.note).toMatch(/Sandblast.*0 Life cost\/sec.*Abundance/i);
    expect(
      audit.bottlenecks.some(
        (b) =>
          b.category === "sustain" &&
          /Hidden secondary-skill Life cost.*Eviscerate \(5L, WS2\).*Atalui's Bloodletting/i.test(b.issue),
      ),
    ).toBe(true);
  });

  it("reports dead_passives, radius_jewel_passives, and a passive bottleneck in poe2_pob_audit", () => {
    const xml = `<PathOfBuilding2>
      <Build className="Duelist" ascendClassName="Master at Arms" level="92"/>
      <Tree activeSpec="1">
        <Spec treeVersion="1_0" nodes="50986,59779,42350,61438,28510,45969,25374,53589,48670,51299,35265,31903,37258,28304,21762,28175,48026,10835,53367,20785,4661,12821,16168,54232,44659,36629,16725,27373,53405,17468,22616,51052,22558,55933,32194,50558,12462,64299">
          <WeaponSet2 nodes="50558,12462,64299"/>
          <Sockets>
            <Socket nodeId="20785" itemId="1"/>
          </Sockets>
        </Spec>
      </Tree>
      <Items activeItemSet="1">
        <Item id="1">Rarity: UNIQUE
Against the Darkness
Time-Lost Diamond
Radius: Medium
Implicits: 0
Small Passive Skills in Radius also grant +4% to Cold Resistance
Small Passive Skills in Radius also grant +4% to Lightning Resistance</Item>
      </Items>
      <Skills>
        <Skill enabled="true"><Gem nameSpec="Sandblast" level="20" quality="20" enabled="true"/></Skill>
        <Skill enabled="true"><Gem nameSpec="Berserk" level="20" quality="0" enabled="true"/></Skill>
        <Skill enabled="true"><Gem nameSpec="Scavenged Plating" level="20" quality="0" enabled="true"/></Skill>
      </Skills>
      <PlayerStat stat="CombinedDPS" value="500000"/>
      <PlayerStat stat="TotalEHP" value="30000"/>
      <PlayerStat stat="Life" value="2800"/>
      <PlayerStat stat="FireResist" value="75"/>
      <PlayerStat stat="ColdResist" value="75"/>
      <PlayerStat stat="LightningResist" value="75"/>
      <PlayerStat stat="ChaosResist" value="75"/>
    </PathOfBuilding2>`;

    const audit = auditPobBuild(parsePobBuild(xml));
    expect(audit.tree_summary.dead_passive_count).toBe(3);
    expect(audit.tree_summary.dead_passives?.map((p) => p.node_id)).toEqual([64299, 12462, 50558]);
    expect(audit.tree_summary.radius_jewel_passives?.some((p) => p.node_id === 4661 && p.socket_id === 20785)).toBe(true);
    expect(audit.tree_summary.dead_passives?.some((p) => p.node_id === 4661)).toBe(false);
    expect(
      audit.bottlenecks.some(
        (b) =>
          b.category === "passive" &&
          /3 dead passive\(s\)/i.test(b.issue) &&
          /Bolstering Presence \(#64299\)/i.test(b.issue),
      ),
    ).toBe(true);
    expect(checkPoe2Copy(audit.bottlenecks.map((b) => `${b.issue} ${b.fix} ${b.impact}`).join("\n")).issues).toEqual([]);
  });
});

describe("poe2_pob_audit base_defence_mismatch & build_enabling_runes", () => {
  it("warns on pure Energy Shield rare gloves (Grim Gloves) on an Iron Reflexes build, and ignores Armour/Evasion and Armour bases", () => {
    const mkXml = (opts: {
      glovesBase: string;
      bootsBase: string;
      hasIronReflexes: boolean;
      armour?: number;
      es?: number;
    }) => `<PathOfBuilding2>
      <Build className="Duelist" ascendClassName="Master at Arms" level="94"/>
      <Tree activeSpec="1">
        <Spec treeVersion="1_0" nodes="${opts.hasIronReflexes ? "28492" : "32349"}"/>
      </Tree>
      <Items activeItemSet="1">
        <Item id="1">Rarity: RARE
Test Gloves
${opts.glovesBase}
Implicits: 0
+90 to maximum Life</Item>
        <Item id="2">Rarity: RARE
Test Boots
${opts.bootsBase}
Implicits: 0
30% increased Movement Speed</Item>
        <ItemSet id="1">
          <Slot name="Gloves" itemId="1"/>
          <Slot name="Boots" itemId="2"/>
        </ItemSet>
      </Items>
      <PlayerStat stat="CombinedDPS" value="800000"/>
      <PlayerStat stat="TotalEHP" value="60000"/>
      <PlayerStat stat="Life" value="3200"/>
      <PlayerStat stat="Armour" value="${opts.armour ?? 18000}"/>
      <PlayerStat stat="EnergyShield" value="${opts.es ?? 0}"/>
      <PlayerStat stat="FireResist" value="75"/>
      <PlayerStat stat="ColdResist" value="75"/>
      <PlayerStat stat="LightningResist" value="75"/>
      <PlayerStat stat="ChaosResist" value="75"/>
    </PathOfBuilding2>`;

    // Pure ES Grim Gloves on Iron Reflexes -> warning in config_warnings, notable_interactions, bottlenecks
    const bad = auditPobBuild(
      parsePobBuild(mkXml({ glovesBase: "Grim Gloves", bootsBase: "Vaal Greaves", hasIronReflexes: true })),
    );
    const expectedSub =
      /Pure Energy Shield base Grim Gloves in Gloves wastes Iron Reflexes Armour\/Evasion conversion and adds Intelligence requirement pressure/i;
    expect(bad.config_warnings?.some((w) => /base_defence_mismatch/i.test(w) && expectedSub.test(w))).toBe(true);
    expect(bad.gear_summary.notable_interactions.some((n) => expectedSub.test(n))).toBe(true);
    expect(bad.bottlenecks.some((b) => b.category === "defence" && expectedSub.test(b.issue))).toBe(true);
    // Vaal Greaves (pure Armour) must NOT trigger a warning
    expect(bad.config_warnings?.some((w) => /Vaal Greaves/i.test(w))).toBe(false);

    // High-Armour non-ES build without Iron Reflexes still flags Grim Gloves
    const highArm = auditPobBuild(
      parsePobBuild(
        mkXml({
          glovesBase: "Grim Gloves",
          bootsBase: "Vaal Greaves",
          hasIronReflexes: false,
          armour: 14000,
          es: 200,
        }),
      ),
    );
    expect(
      highArm.config_warnings?.some((w) => /base_defence_mismatch.*Grim Gloves in Gloves/i.test(w)),
    ).toBe(true);

    // Armour/Evasion Commander Gauntlets + Armour Vaal Greaves on Iron Reflexes -> NO warning
    const good = auditPobBuild(
      parsePobBuild(mkXml({ glovesBase: "Commander Gauntlets", bootsBase: "Vaal Greaves", hasIronReflexes: true })),
    );
    expect((good.config_warnings ?? []).some((w) => /base_defence_mismatch/i.test(w))).toBe(false);
    expect(good.gear_summary.notable_interactions.some((n) => /base_defence_mismatch/i.test(n))).toBe(false);

    // ES build (es >= 800, no Iron Reflexes) -> NO warning
    const esBuild = auditPobBuild(
      parsePobBuild(
        mkXml({
          glovesBase: "Grim Gloves",
          bootsBase: "Vaal Greaves",
          hasIronReflexes: false,
          armour: 10000,
          es: 2500,
        }),
      ),
    );
    expect((esBuild.config_warnings ?? []).some((w) => /base_defence_mismatch/i.test(w))).toBe(false);
  });

  it("flags Bat Idol and Uhtred's Sidereus as build-enabling runes on Boots so agents never replace them blindly", () => {
    const xml = `<PathOfBuilding2>
      <Build className="Duelist" ascendClassName="Master at Arms" level="94"/>
      <Items activeItemSet="1">
        <Item id="1">Rarity: RARE
Blood Step
Vaal Greaves
Sockets: S S
Rune: Bat Idol
Rune: Uhtred's Sidereus
Implicits: 2
{enchant}{rune}Drop Blood Ground while moving, dealing 25% of your maximum Life per second as Physical Damage
{enchant}{rune}Can roll Chronomancy modifiers
35% increased Movement Speed
+90 to maximum Life</Item>
        <Item id="2">Rarity: RARE
Plain Gloves
Commander Gauntlets
Sockets: S
Rune: Desert Rune
Implicits: 0
+80 to maximum Life</Item>
        <ItemSet id="1">
          <Slot name="Boots" itemId="1"/>
          <Slot name="Gloves" itemId="2"/>
        </ItemSet>
      </Items>
      <PlayerStat stat="CombinedDPS" value="800000"/>
      <PlayerStat stat="TotalEHP" value="60000"/>
      <PlayerStat stat="Life" value="3200"/>
      <PlayerStat stat="FireResist" value="75"/>
      <PlayerStat stat="ColdResist" value="75"/>
      <PlayerStat stat="LightningResist" value="75"/>
      <PlayerStat stat="ChaosResist" value="75"/>
    </PathOfBuilding2>`;

    const audit = auditPobBuild(parsePobBuild(xml));
    const boots = audit.gear_summary.equipped.find((g) => g.slot === "Boots");
    expect(boots?.build_enabling_runes).toEqual(["Bat Idol", "Uhtred's Sidereus"]);
    expect(audit.gear_summary.build_enabling_runes?.map((e) => [e.slot, e.rune])).toEqual([
      ["Boots", "Bat Idol"],
      ["Boots", "Uhtred's Sidereus"],
    ]);
    expect(
      audit.gear_summary.notable_interactions.some(
        (n) => /BUILD-ENABLING RUNE\/IDOL \(Boots\): Bat Idol/i.test(n) && /Blood Ground/i.test(n),
      ),
    ).toBe(true);
    expect(
      audit.gear_summary.notable_interactions.some(
        (n) => /BUILD-ENABLING RUNE\/IDOL \(Boots\): Uhtred's Sidereus/i.test(n),
      ),
    ).toBe(true);

    // Generic Desert Rune on Gloves is NOT flagged as build-enabling
    const gloves = audit.gear_summary.equipped.find((g) => g.slot === "Gloves");
    expect(gloves?.build_enabling_runes).toBeUndefined();

    // Also flags Bat Idol via mod line alone even without Rune: header
    const modOnlyXml = xml.replace("Rune: Bat Idol\n", "");
    const modOnlyAudit = auditPobBuild(parsePobBuild(modOnlyXml));
    expect(modOnlyAudit.gear_summary.build_enabling_runes?.some((e) => e.rune === "Bat Idol")).toBe(true);

    expect(checkPoe2Copy(audit.gear_summary.notable_interactions.join("\n")).issues).toEqual([]);
  });
});

describe("poe2_pob_audit 5-blind-spot regression checks", () => {
  it("1) flags Sand of the Dunes with 0 Stun Buildup sources and stays clean when Remorseless or Greater Stone Rune is present", () => {
    const noStunXml = `<PathOfBuilding2>
      <Build className="Duelist" ascendClassName="Master at Arms" level="92"/>
      <Tree activeSpec="1"><Spec treeVersion="1_0" nodes=""/></Tree>
      <Skills>
        <Skill enabled="true"><Gem nameSpec="Sand of the Dunes" level="20" enabled="true"/></Skill>
      </Skills>
      <PlayerStat stat="CombinedDPS" value="500000"/>
      <PlayerStat stat="TotalEHP" value="35000"/>
      <PlayerStat stat="Life" value="3200"/>
      <PlayerStat stat="FireResist" value="75"/>
      <PlayerStat stat="ColdResist" value="75"/>
      <PlayerStat stat="LightningResist" value="75"/>
      <PlayerStat stat="ChaosResist" value="75"/>
    </PathOfBuilding2>`;

    const badAudit = auditPobBuild(parsePobBuild(noStunXml));
    expect(
      badAudit.bottlenecks.some(
        (b) => /Sand of the Dunes requires Heavy Stun to spawn disks.*0 Stun Buildup sources/i.test(b.issue),
      ),
    ).toBe(true);
    expect(
      badAudit.config_warnings?.some(
        (w) => /Sand of the Dunes requires Heavy Stun to spawn disks.*0 Stun Buildup sources/i.test(w),
      ),
    ).toBe(true);

    // With Remorseless (44605) allocated -> clean
    const withRemorseless = auditPobBuild(parsePobBuild(noStunXml.replace('nodes=""', 'nodes="44605"')));
    expect(withRemorseless.bottlenecks.some((b) => /0 Stun Buildup sources/i.test(b.issue))).toBe(false);
    expect(checkPoe2Copy(badAudit.bottlenecks.map((b) => `${b.issue} ${b.fix}`).join("\n")).issues).toEqual([]);
  });

  it("2) warns when Bat Idol is socketed in Boots without Sanguine Rite or Vampiric Embrace allocated", () => {
    const mkBatXml = (nodes: string) => `<PathOfBuilding2>
      <Build className="Duelist" ascendClassName="Master at Arms" level="94"/>
      <Tree activeSpec="1"><Spec treeVersion="1_0" nodes="${nodes}"/></Tree>
      <Items activeItemSet="1">
        <Item id="1">Rarity: RARE
Blood Step
Vaal Greaves
Sockets: S
Rune: Bat Idol
Implicits: 1
{enchant}{rune}Drop Blood Ground while moving, dealing 25% of your maximum Life per second as Physical Damage
30% increased Movement Speed</Item>
        <ItemSet id="1"><Slot name="Boots" itemId="1"/></ItemSet>
      </Items>
      <PlayerStat stat="CombinedDPS" value="500000"/>
      <PlayerStat stat="TotalEHP" value="35000"/>
      <PlayerStat stat="Life" value="3200"/>
      <PlayerStat stat="FireResist" value="75"/>
      <PlayerStat stat="ColdResist" value="75"/>
      <PlayerStat stat="LightningResist" value="75"/>
      <PlayerStat stat="ChaosResist" value="75"/>
    </PathOfBuilding2>`;

    const missingPayoff = auditPobBuild(parsePobBuild(mkBatXml("")));
    expect(
      missingPayoff.bottlenecks.some(
        (b) => /Bat Idol/i.test(b.issue) && /Sanguine Rite/i.test(b.issue) && /Vampiric Embrace/i.test(b.issue),
      ),
    ).toBe(true);
    expect(
      missingPayoff.config_warnings?.some(
        (w) => /Bat Idol/i.test(w) && /Blood Ground payoff/i.test(w),
      ),
    ).toBe(true);

    // With Sanguine Rite (61197) allocated -> no orphaned Bat Idol warning
    const withPayoff = auditPobBuild(parsePobBuild(mkBatXml("61197")));
    expect(withPayoff.bottlenecks.some((b) => /Bat Idol.*payoff/i.test(b.issue))).toBe(false);
    expect((withPayoff.config_warnings ?? []).some((w) => /Bat Idol.*payoff/i.test(w))).toBe(false);
  });

  it("3) computes weapon-set-scoped Spirit (avoiding false 195/150 overflow) and warns when Berserk is ticked across all weapon sets", () => {
    const xml = `<PathOfBuilding2>
      <Build className="Duelist" ascendClassName="Master at Arms" level="94"/>
      <Tree activeSpec="1">
        <Spec treeVersion="1_0" nodes="100,101,102,103">
          <WeaponSet1 nodes="101"/>
          <WeaponSet2 nodes="102"/>
          <WeaponSet3 nodes="103"/>
        </Spec>
      </Tree>
      <Skills>
        <Skill enabled="true" set1="true" set2="true" set3="true">
          <Gem nameSpec="Berserk" level="20" quality="0" enabled="true"/>
        </Skill>
        <Skill enabled="true" set1="true" set2="true" set3="true">
          <Gem nameSpec="Time of Need" level="20" quality="0" enabled="true"/>
        </Skill>
        <Skill enabled="true" set1="true" set2="false" set3="false">
          <Gem nameSpec="Herald of Blood" level="20" quality="0" enabled="true"/>
        </Skill>
        <Skill enabled="true" set1="true" set2="false" set3="false">
          <Gem nameSpec="Scavenged Plating" level="20" quality="0" enabled="true"/>
        </Skill>
        <Skill enabled="true" set1="true" set2="false" set3="false">
          <Gem nameSpec="Overwhelming Presence" level="20" quality="0" enabled="true"/>
        </Skill>
        <Skill enabled="true" set1="false" set2="true" set3="false">
          <Gem nameSpec="Wind Dancer" level="20" quality="0" enabled="true"/>
        </Skill>
        <Skill enabled="true" set1="false" set2="false" set3="true">
          <Gem nameSpec="Ghost Dance" level="20" quality="0" enabled="true"/>
        </Skill>
      </Skills>
      <PlayerStat stat="CombinedDPS" value="800000"/>
      <PlayerStat stat="TotalEHP" value="40000"/>
      <PlayerStat stat="Life" value="3200"/>
      <PlayerStat stat="Spirit" value="150"/>
      <PlayerStat stat="SpiritUnreserved" value="-45"/>
      <PlayerStat stat="FireResist" value="75"/>
      <PlayerStat stat="ColdResist" value="75"/>
      <PlayerStat stat="LightningResist" value="75"/>
      <PlayerStat stat="ChaosResist" value="75"/>
    </PathOfBuilding2>`;

    const audit = auditPobBuild(parsePobBuild(xml));
    // WS1: Berserk(30)+Time of Need(30)+Herald of Blood(30)+Scavenged Plating(30)+Overwhelming Presence(30) = 150
    // WS2: Berserk(30)+Time of Need(30)+Wind Dancer(30) = 90
    // WS3: Berserk(30)+Time of Need(30)+Ghost Dance(30) = 90
    expect(audit.stats.spirit_by_weapon_set).toBeDefined();
    expect(audit.stats.spirit_by_weapon_set?.["1"]?.reserved).toBe(150);
    expect(audit.stats.spirit_by_weapon_set?.["2"]?.reserved).toBe(90);
    expect(audit.stats.spirit_by_weapon_set?.["3"]?.reserved).toBe(90);
    // Must NOT emit false "Negative unreserved Spirit (-45)" overflow!
    expect(audit.bottlenecks.some((b) => /Negative unreserved Spirit.*-45/i.test(b.issue))).toBe(false);
    // Must warn about Berserk enabled across all weapon sets (WS1 + WS2 + WS3)
    expect(
      audit.bottlenecks.some(
        (b) => /Berserk/i.test(b.issue) && /all weapon sets/i.test(b.issue),
      ),
    ).toBe(true);
    expect(
      audit.config_warnings?.some((w) => /Berserk/i.test(w) && /all weapon sets/i.test(w)),
    ).toBe(true);
  });

  it("4) flags under-linked non-default active skills (Infernal Cry 0 supports) and dead supports inside default-attack groups (+5 attr each)", () => {
    const xml = `<PathOfBuilding2>
      <Build className="Warrior" ascendClassName="Warbringer" level="92" mainSocketGroup="1"/>
      <Skills>
        <Skill enabled="true">
          <Gem nameSpec="Eviscerate" level="20" quality="20" enabled="true"/>
          <Gem nameSpec="Brutality" gemId="Metadata/Items/Gems/SupportGemBrutality" level="20" quality="0" enabled="true"/>
          <Gem nameSpec="Heft" gemId="Metadata/Items/Gems/SupportGemHeft" level="20" quality="0" enabled="true"/>
          <Gem nameSpec="Close Combat" gemId="Metadata/Items/Gems/SupportGemCloseCombat" level="20" quality="0" enabled="true"/>
          <Gem nameSpec="Martial Tempo" gemId="Metadata/Items/Gems/SupportGemMartialTempo" level="20" quality="0" enabled="true"/>
          <Gem nameSpec="Concentrated Effect" gemId="Metadata/Items/Gems/SupportGemConcentratedEffect" level="20" quality="0" enabled="true"/>
        </Skill>
        <Skill enabled="true">
          <Gem nameSpec="Infernal Cry" level="20" quality="20" enabled="true"/>
        </Skill>
        <Skill enabled="true">
          <Gem nameSpec="Sword Strike" level="1" quality="0" enabled="true"/>
          <Gem nameSpec="Fast Attacks" gemId="Metadata/Items/Gems/SupportGemFastAttacks" level="1" quality="0" enabled="true"/>
          <Gem nameSpec="Ruthless" gemId="Metadata/Items/Gems/SupportGemRuthless" level="1" quality="0" enabled="true"/>
        </Skill>
      </Skills>
      <PlayerStat stat="CombinedDPS" value="500000"/>
      <PlayerStat stat="TotalEHP" value="40000"/>
      <PlayerStat stat="Life" value="3500"/>
      <PlayerStat stat="FireResist" value="75"/>
      <PlayerStat stat="ColdResist" value="75"/>
      <PlayerStat stat="LightningResist" value="75"/>
      <PlayerStat stat="ChaosResist" value="75"/>
    </PathOfBuilding2>`;

    const audit = auditPobBuild(parsePobBuild(xml));
    expect(
      audit.bottlenecks.some(
        (b) => /Under-linked active skill.*0 supports.*Infernal Cry/i.test(b.issue),
      ),
    ).toBe(true);
    expect(
      audit.bottlenecks.some(
        (b) =>
          /Dead support gem.*default-attack.*Sword Strike/i.test(b.issue) &&
          /\+10/i.test(b.issue),
      ),
    ).toBe(true);
  });

  it("5) emits exact PoE 2 1.0 passive_accounting across base nodes and WS1/WS2/WS3 without miscounting unused weapon-set points or referencing Interludes", () => {
    const realNodes = [
      50986, 59779, 42350, 61438, 28510, 45969, 25374, 53589, 48670, 51299,
      35265, 31903, 37258, 28304, 21762, 28175, 48026, 10835, 53367, 20785,
    ];
    const ws1Ids = [910001, 910002, 910003, 910004, 910005, 910006, 910007, 910008];
    const ws2Ids = [920001, 920002, 920003, 920004, 920005];
    const ws3Ids: number[] = [];
    const xml = `<PathOfBuilding2>
      <Build className="Duelist" ascendClassName="Master at Arms" level="94"/>
      <Tree activeSpec="1">
        <Spec treeVersion="1_0" nodes="${[...realNodes, ...ws1Ids, ...ws2Ids, ...ws3Ids].join(",")}">
          <WeaponSet1 nodes="${ws1Ids.join(",")}"/>
          <WeaponSet2 nodes="${ws2Ids.join(",")}"/>
          <WeaponSet3 nodes="${ws3Ids.join(",")}"/>
        </Spec>
      </Tree>
      <PlayerStat stat="CombinedDPS" value="500000"/>
      <PlayerStat stat="TotalEHP" value="40000"/>
      <PlayerStat stat="Life" value="3500"/>
      <PlayerStat stat="FireResist" value="75"/>
      <PlayerStat stat="ColdResist" value="75"/>
      <PlayerStat stat="LightningResist" value="75"/>
      <PlayerStat stat="ChaosResist" value="75"/>
    </PathOfBuilding2>`;

    const audit = auditPobBuild(parsePobBuild(xml));
    // Expected at lv94: (94 - 1) + 24 = 117
    expect(audit.passive_accounting).toMatchObject({
      level: 94,
      base_nodes: 20,
      ws1_points: 8,
      ws2_points: 5,
      ws3_points: 0,
      max_ws_points: 8,
      effective_total_points: 28,
      expected_points_at_level: 117,
      missing_campaign_points: 89,
      unspent_ws_points: {
        ws1: 16,
        ws2: 19,
        ws3: 24,
      },
    });
    expect(JSON.stringify(audit.passive_accounting)).not.toMatch(/interlude/i);

    // Unused WS3 must NOT inflate missing_campaign_points when base + max(ws1, ws2) matches expected (lv1 => 0 expected, lv65 => 88 expected)
    const fullLv65 = auditPobBuild(parsePobBuild(`<PathOfBuilding2>
      <Build className="Duelist" ascendClassName="Master at Arms" level="65"/>
      <Tree activeSpec="1">
        <Spec treeVersion="1_0" nodes="${[...realNodes, ...Array.from({ length: 24 }, (_, i) => 910001 + i), ...Array.from({ length: 20 }, (_, i) => 920001 + i)].join(",")}">
          <WeaponSet1 nodes="${Array.from({ length: 24 }, (_, i) => 910001 + i).join(",")}"/>
          <WeaponSet2 nodes="${Array.from({ length: 20 }, (_, i) => 920001 + i).join(",")}"/>
          <WeaponSet3 nodes=""/>
        </Spec>
      </Tree>
      <PlayerStat stat="CombinedDPS" value="200000"/>
      <PlayerStat stat="TotalEHP" value="20000"/>
      <PlayerStat stat="Life" value="2500"/>
      <PlayerStat stat="FireResist" value="75"/>
      <PlayerStat stat="ColdResist" value="75"/>
      <PlayerStat stat="LightningResist" value="75"/>
      <PlayerStat stat="ChaosResist" value="75"/>
    </PathOfBuilding2>`));
    // Expected = 64 + 24 = 88; base = 20, max_ws = 24, effective = 44, missing = 44, unspent_ws = { ws1: 0, ws2: 4, ws3: 24 }
    expect(fullLv65.passive_accounting.unspent_ws_points).toEqual({ ws1: 0, ws2: 4, ws3: 24 });
    expect(fullLv65.passive_accounting.missing_campaign_points).toBe(44);
    expect(fullLv65.campaign_checklist.passive_points_missing).toBe(44);
  });
});
