import { deflateSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import { decodePobCodeToXml, decodeXmlEntities, parsePobBuild, unwrapBuildInput } from "./parser.js";
import { withCampaignQuestRewards } from "./quests.js";

describe("parsePobBuild XML hygiene", () => {
  it("ignores decoy <Item> and <PlayerStat> inside <Notes> and XML comments", () => {
    const xml = `<?xml version="1.0" encoding="UTF-8"?>
<PathOfBuilding2>
  <Build level="80" className="Witch" ascendClassName="Infernalist">
    <PlayerStat stat="Life" value="2500"/>
    <!-- <PlayerStat stat="Spirit" value="888"/> -->
  </Build>
  <Notes>
    Decoy tags inside notes:
    <PlayerStat stat="Spirit" value="999"/>
    <Item id="1">
Rarity: UNIQUE
Fake Decoy Helm
Gold Circlet
Implicits: 0
    </Item>
  </Notes>
  <Items activeItemSet="1">
    <Item id="1">
Rarity: RARE
Real Endgame Helm
Kamasan Tiara
Implicits: 0
+100 to maximum Energy Shield
    </Item>
    <ItemSet id="1">
      <Slot name="Helmet" itemId="1"/>
    </ItemSet>
  </Items>
</PathOfBuilding2>`;

    const build = parsePobBuild(xml);
    expect(build.stats.Life).toBe(2500);
    expect(build.stats.Spirit).toBeUndefined();

    const helmet = build.items.find((i) => i.slot === "Helmet");
    expect(helmet).toBeDefined();
    expect(helmet?.name).toBe("Real Endgame Helm");
    expect(helmet?.base).toBe("Kamasan Tiara");
  });

  it("handles self-closing <Notes/> without swallowing following <Items>", () => {
    const xml = `<?xml version="1.0" encoding="UTF-8"?>
<PathOfBuilding2>
  <Build level="80" className="Witch" ascendClassName="Infernalist">
    <PlayerStat stat="Life" value="2000"/>
  </Build>
  <Notes/>
  <Items activeItemSet="1">
    <Item id="1">
Rarity: RARE
Real Helm
Kamasan Tiara
Implicits: 0
    </Item>
    <ItemSet id="1">
      <Slot name="Helmet" itemId="1"/>
    </ItemSet>
  </Items>
  <Notes>
    <PlayerStat stat="Spirit" value="999"/>
  </Notes>
</PathOfBuilding2>`;

    const build = parsePobBuild(xml);
    expect(build.stats.Spirit).toBeUndefined();
    expect(build.items.find((i) => i.slot === "Helmet")?.name).toBe("Real Helm");
  });

  it("handles bare '>' in quoted attributes, <Input> void/paired tags, <ModRange/> inside <Item>, and XML entities", () => {
    const xml = `<?xml version="1.0" encoding="UTF-8"?>
<PathOfBuilding2>
  <Build level="92" className="Witch" ascendClassName="Blood Mage" mainSocketGroup="1">
    <PlayerStat stat="Life" value="3100"/>
  </Build>
  <Config activeConfigSet="1">
    <ConfigSet id="1">
      <Input name="enemyIsBoss" string="Pinnacle"/>
      <Input name="customNote" string="DPS > 100k &amp; &#39;safe&#39; &apos;ok&apos; &quot;quoted&quot;"></Input>
      <Input name="customMods" string="+10% to Fire Resistance&#10;# comment line&#10;15% increased Rarity of Items found"/>
    </ConfigSet>
  </Config>
  <Skills activeSkillSet="1">
    <SkillSet id="1">
      <Skill label="Main > Bossing" enabled="true" mainActiveSkill="1">
        <Gem nameSpec="Spark" level="20" quality="20" enabled="true"/>
        <Gem nameSpec="Arcane Tempo Support" gemId="SupportArcaneTempo" level="20" quality="0" enabled="true"/>
      </Skill>
    </SkillSet>
  </Skills>
  <Items activeItemSet="1">
    <Item id="1">Rarity: UNIQUE
Kalandra&apos;s Touch
Ring
<ModRange id="1" range="0.5"/>
Implicits: 0
Reflects your other Ring</Item>
    <ItemSet id="1">
      <Slot name="Ring 1" itemId="1"/>
    </ItemSet>
  </Items>
  <Tree activeSpec="1">
    <Spec treeVersion="1_0" nodes="1,2"/>
    <Spec treeVersion="1_0" title="Swap > Endgame" nodes="1,2,3">
      <WeaponSet1 nodes="2"/>
    </Spec>
  </Tree>
</PathOfBuilding2>`;

    const build = parsePobBuild(xml);
    expect(build.config.enemyIsBoss).toBe("Pinnacle");
    expect(build.config.customNote).toBe(`DPS > 100k & 'safe' 'ok' "quoted"`);
    expect(build.skillGroups[0]?.label).toBe("Main > Bossing");
    expect(build.skillGroups[0]?.gems).toHaveLength(2);
    expect(build.mainSkill).toBe("Spark");
    const ring = build.items.find((i) => i.slot === "Ring 1");
    expect(ring?.name).toBe("Kalandra's Touch");
    expect(ring?.raw).toContain("<ModRange");
    expect(ring?.explicits).toEqual(["Reflects your other Ring"]);
    expect(build.passiveNodeIds).toEqual([1, 2]);
    expect(decodeXmlEntities("a &apos;b&#39; &quot;c&quot; &lt;d&gt; &amp; e")).toBe(`a 'b' "c" <d> & e`);
  });

  it("ignores decoy <Build level> in <Notes> inside withCampaignQuestRewards", () => {
    const lowLevelXml = `<PathOfBuilding2>
  <Notes><Build level="95"/></Notes>
  <Build level="40"/>
  <Config><ConfigSet id="1"><Input name="questAct 1FreythornKing In The Mists" boolean="false"/></ConfigSet></Config>
</PathOfBuilding2>`;
    expect(withCampaignQuestRewards(lowLevelXml)).toContain('boolean="false"');

    const endgameXml = `<PathOfBuilding2>
  <Build level="90"/>
  <Config><ConfigSet id="1"><Input name='questAct 1FreythornKing In The Mists' boolean='false'/></ConfigSet></Config>
</PathOfBuilding2>`;
    expect(withCampaignQuestRewards(endgameXml)).not.toContain("boolean='false'");
  });

  it("parses <VariantOverride> both inside <Overrides> and directly under <Spec>", () => {
    const withOverrides = `<PathOfBuilding2>
  <Build level="90" className="Duelist" ascendClassName="Master at Arms"/>
  <Tree activeSpec="1">
    <Spec treeVersion="1_0" nodes="30726,57008">
      <Overrides>
        <VariantOverride effectId="52303" nodeId="30726"/>
      </Overrides>
    </Spec>
  </Tree>
</PathOfBuilding2>`;
    expect(parsePobBuild(withOverrides).variantOverrides).toEqual({ 30726: 52303 });

    const directSpec = `<PathOfBuilding2>
  <Build level="90" className="Duelist" ascendClassName="Master at Arms"/>
  <Tree activeSpec="1">
    <Spec treeVersion="1_0" nodes="30726,57008">
      <VariantOverride effectId="14514" nodeId="57008"/>
    </Spec>
  </Tree>
</PathOfBuilding2>`;
    expect(parsePobBuild(directSpec).variantOverrides).toEqual({ 57008: 14514 });
  });

  it("counts {prefix}{fractured}{custom} alongside dummy Prefix: None as 3P/3S without dropping the mod or double-counting hybrids", () => {
    const xml = `<?xml version="1.0" encoding="UTF-8"?>
<PathOfBuilding2>
  <Build level="94" className="Duelist" ascendClassName="Master at Arms"/>
  <Items activeItemSet="1">
    <Item id="8">
Rarity: RARE
Brimstone Pendant
Gold Amulet
Unique ID: cb6a510443f2ae5aedf5e02bfd165f2e57a3fc698a8fddcb3a095527e1dfc22c
Crafted: true
Prefix: {desecrated}{range:1}IncreasedSpirit5
Prefix: {fractured}{range:0.8}IncreasedPhysicalDamageReductionRatingPercent7
Prefix: None
Suffix: {range:0.5}GlobalMeleeSkillGemLevel3
Suffix: {range:0.25}CriticalStrikeChance5
Suffix: {range:0}ChaosResist5
Catalyst: Reaver
CatalystQuality: 40
Item Level: 81
LevelReq: 60
Implicits: 2
{enchant}Allocates Zarokh&apos;s Gift
{tags:drop}{range:0.875}(12-20)% increased Rarity of Items found
{tags:defences,armour}{prefix}{fractured}{range:0.8}(45-50)% increased Armour
{prefix}{desecrated}{range:1}+(47-50) to Spirit
{tags:attack}{suffix}+3 to Level of all Melee Skills
{tags:critical}{suffix}{range:0.25}(30-34)% increased Critical Hit Chance
{tags:chaos_resistance,chaos,resistance}{suffix}{range:0}+(20-23)% to Chaos Resistance
{prefix}{fractured}{custom}20% to Maximum Quality
    </Item>
    <Item id="10">
Rarity: RARE
Corpse Slicer
Greatsword
Prefix: {desecrated}{range:0.889}LocalIncreasedPhysicalDamagePercent8
Prefix: {range:0.777778,0.875}LocalIncreasedPhysicalDamagePercentAndAccuracyRating4
Prefix: {fractured}{range:0.588235,0.821429}LocalAddedPhysicalDamageTwoHand9
Suffix: {range:0.5}GlobalMeleeSkillGemLevelTwoHandWeapon5
Suffix: {crafted}{range:0.5}LocalIncreasedAttackSpeed7
Suffix: None
Item Level: 82
Implicits: 0
{prefix}{fractured}Adds 44 to 81 Physical Damage
{prefix}{desecrated}{range:0.888889}(170-179)% increased Physical Damage
{prefix}{range:0.777778}(35-44)% increased Physical Damage
{prefix}{range:0.875}+(73-97) to Accuracy Rating
{suffix}+5 to Level of all Melee Skills
{suffix}{crafted}{range:0.5}(17-19)% increased Attack Speed
    </Item>
    <Item id="11">
Rarity: RARE
Open Prefix Hybrid
Greatsword
Prefix: {range:0.777778,0.875}LocalIncreasedPhysicalDamagePercentAndAccuracyRating4
Prefix: {fractured}LocalAddedPhysicalDamageTwoHand9
Prefix: None
Suffix: None
Suffix: None
Suffix: None
Item Level: 82
Implicits: 0
{prefix}{fractured}Adds 44 to 81 Physical Damage
{prefix}{range:0.777778}(35-44)% increased Physical Damage
{prefix}{range:0.875}+(73-97) to Accuracy Rating
    </Item>
    <ItemSet id="1">
      <Slot name="Amulet" itemId="8"/>
      <Slot name="Weapon 1" itemId="10"/>
      <Slot name="Weapon 1 Swap" itemId="11"/>
    </ItemSet>
  </Items>
</PathOfBuilding2>`;

    const build = parsePobBuild(xml);
    const amulet = build.items.find((i) => i.name === "Brimstone Pendant")!;
    expect(amulet.explicits).toHaveLength(6);
    expect(amulet.explicits).toContain("{prefix}20% to Maximum Quality");
    expect(amulet.prefixCount).toBe(3);
    expect(amulet.suffixCount).toBe(3);
    expect(amulet.fracturedMods).toEqual([
      "(45-50)% increased Armour",
      "20% to Maximum Quality",
    ]);
    expect(amulet.desecratedMods).toEqual(["+(47-50) to Spirit"]);
    expect(amulet.customMods).toEqual(["20% to Maximum Quality"]);

    const sword = build.items.find((i) => i.name === "Corpse Slicer")!;
    expect(sword.prefixCount).toBe(3);
    expect(sword.suffixCount).toBe(2);
    expect(sword.craftedMods).toEqual(["(17-19)% increased Attack Speed"]);

    const openHybrid = build.items.find((i) => i.name === "Open Prefix Hybrid")!;
    expect(openHybrid.prefixCount).toBe(2);
    expect(openHybrid.suffixCount).toBe(0);
  });
});

describe("decodePobCodeToXml input sanitization", () => {
  const sampleXml = `<?xml version="1.0" encoding="UTF-8"?>\n<PathOfBuilding2><Build level="90" className="Ranger" ascendClassName="Deadeye"/></PathOfBuilding2>`;
  const sampleCode = deflateSync(Buffer.from(sampleXml, "utf8"))
    .toString("base64")
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");

  it("unwraps BOM, smart quotes, tilde/backtick fences, and inline backticks", () => {
    expect(decodePobCodeToXml(`\uFEFF${sampleXml}`)).toBe(sampleXml);
    expect(decodePobCodeToXml(`\uFEFF\`\`\`pob\n${sampleCode}\n\`\`\``)).toBe(sampleXml);
    expect(decodePobCodeToXml(`~~~xml\n${sampleXml}\n~~~`)).toBe(sampleXml);
    expect(decodePobCodeToXml(`\u201c${sampleCode}\u201d`)).toBe(sampleXml);
    expect(decodePobCodeToXml(`\u2018\`${sampleCode}\`\u2019`)).toBe(sampleXml);
    expect(unwrapBuildInput(`\uFEFF"  '~/builds/my build.xml'  "`)).toBe("~/builds/my build.xml");
  });

  it("extracts PoB2 export codes and XML embedded inside prose, fences, or line wraps", () => {
    expect(
      decodePobCodeToXml(`Here is my build:\n\`\`\`pob\n${sampleCode}\n\`\`\`\nLet me know what to fix!`),
    ).toBe(sampleXml);
    expect(
      decodePobCodeToXml(`Export below: ${sampleXml} (saved from PoB2)`),
    ).toBe(sampleXml);
    expect(
      decodePobCodeToXml(`Check this code (${sampleCode}).`),
    ).toBe(sampleXml);
    const wrapped = sampleCode.match(/.{1,40}/g)!.join("\n");
    expect(
      decodePobCodeToXml(`Here is my wrapped code:\n${wrapped}\nThanks!`),
    ).toBe(sampleXml);
  });

  it("still throws for plain text, guide URLs, and truncated PoB codes", () => {
    expect(() => decodePobCodeToXml("Lightning Arrow Deadeye")).toThrow();
    expect(() => decodePobCodeToXml("https://mobalytics.gg/poe-2/builds/deadeye")).toThrow();
    expect(() => decodePobCodeToXml("Here is a broken code: eNabc123NOTVALIDBASE64!!!")).toThrow();
  });
});
