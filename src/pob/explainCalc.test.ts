import { describe, expect, it } from "vitest";
import { GIANTS_BLOOD_NODE_ID } from "./audit.js";
import { explainBuildCalc } from "./explainCalc.js";
import { parsePobBuild } from "./parser.js";

describe("explainBuildCalc", () => {
  it("respects explicit questConfig[key] === false even when build.level >= 65", () => {
    const build = parsePobBuild(`<PathOfBuilding2>
      <Build className="Ranger" ascendClassName="Deadeye" level="90"/>
      <Config>
        <Input name="questAct 3Jiquani's MachinariumBlackjaw" boolean="false"/>
        <Input name="questAct 1FreythornKing In The Mists" boolean="false"/>
      </Config>
      <PlayerStat stat="FireResist" value="50"/>
      <PlayerStat stat="Spirit" value="70"/>
    </PathOfBuilding2>`, { assumeQuestRewards: false });

    const fire = explainBuildCalc(build, "fire_res");
    const fireQuestStep = fire.breakdown.find((b) => /Campaign Quest Rewards/i.test(b.label));
    expect(fireQuestStep?.note ?? "").not.toMatch(/Blackjaw/i);
    // Remaining fixed/choice fire quests may exist, verify Blackjaw (+10) is excluded by checking exact quest list note.
    expect(fireQuestStep?.value).not.toBe("+15%");

    const spirit = explainBuildCalc(build, "spirit");
    const spiritQuestStep = spirit.breakdown.find((b) => /Campaign Spirit Quests/i.test(b.label));
    // Ignagduk (+30) + Lythara (+40) = 70 (King In The Mists +30 excluded)
    expect(spiritQuestStep?.value).toBe("+70");
  });

  it("handles dual-element and negative resistance mods in explainResistance", () => {
    const build = parsePobBuild(`<PathOfBuilding2>
      <Build className="Ranger" ascendClassName="Deadeye" level="80"/>
      <Items>
        <Item id="1">Rarity: RARE
Dual Band
Prismatic Ring
Implicits: 0
+15% to Fire and Cold Resistances
-10% to Lightning Resistance</Item>
        <Slot name="Ring 1" itemId="1"/>
      </Items>
      <PlayerStat stat="FireResist" value="40"/>
      <PlayerStat stat="ColdResist" value="40"/>
      <PlayerStat stat="LightningResist" value="0"/>
    </PathOfBuilding2>`, { assumeQuestRewards: false });

    const fire = explainBuildCalc(build, "fire_res");
    expect(fire.breakdown.find((b) => /Fire Resistance/i.test(b.label) && /Gear/i.test(b.label))?.value).toBe("+15%");

    const cold = explainBuildCalc(build, "cold_res");
    expect(cold.breakdown.find((b) => /Cold Resistance/i.test(b.label) && /Gear/i.test(b.label))?.value).toBe("+15%");

    const light = explainBuildCalc(build, "lightning_res");
    const lightStep = light.breakdown.find((b) => /Lightning Resistance/i.test(b.label) && /Gear/i.test(b.label));
    expect(lightStep?.value).toBe("-10%");
    expect(lightStep?.kind).toBe("penalty");
    expect(light.formula_summary).toContain("gear specific -10%");
  });

  it("reports +1 Life per Strength when Giant's Blood keystone is allocated", () => {
    const build = parsePobBuild(`<PathOfBuilding2>
      <Build className="Warrior" ascendClassName="Titan" level="90"/>
      <Tree activeSpec="1">
        <Spec treeVersion="1_0" nodes="${GIANTS_BLOOD_NODE_ID}"/>
      </Tree>
      <PlayerStat stat="Life" value="2500"/>
      <PlayerStat stat="Str" value="300"/>
    </PathOfBuilding2>`, { assumeQuestRewards: false });

    const life = explainBuildCalc(build, "life");
    const baseStep = life.breakdown.find((b) => /Character Level & Strength/i.test(b.label));
    expect(baseStep?.note).toContain("+1 Life per point");
    expect(baseStep?.note).toContain("300 flat Life");
  });
});
