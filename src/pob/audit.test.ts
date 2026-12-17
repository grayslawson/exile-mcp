import { describe, expect, it } from "vitest";
import { auditPobBuild } from "./audit.js";
import { parsePobBuild } from "./parser.js";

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
    expect(a.summary_table?.sustainable.dps).toBeLessThanOrEqual(250000);
    const b = mk('<PlayerStat stat="DeflectChance" value="23"/>');
    expect(b.summary_table?.raw.deflect_pct).toBe(23);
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
      </Tree>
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
    expect(audit.campaign_checklist.configured_choices.some((c) => /Seven Pillars/i.test(c.quest))).toBe(true);
    expect(
      audit.campaign_checklist.missing_or_disabled.some(
        (m) => m.status === "disabled" && /King In The Mists/i.test(m.quest),
      ),
    ).toBe(true);

    expect(audit.config_warnings?.some((w) => /enemyIsBoss/i.test(w))).toBe(true);
    expect(audit.config_warnings?.some((w) => /70\/100 Spirit/i.test(w))).toBe(true);
    expect(audit.config_warnings?.some((w) => /20%\/30% Ele Res/i.test(w))).toBe(true);
  });
});
