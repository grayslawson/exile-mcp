import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { checkPoe2Copy } from "../knowledge/glossary.js";
import {
  auditPobBuild,
  comparePobBuilds,
  isOneHandedWeaponBase,
  isRecognizedPoe2Class,
  isValidOffHandBase,
  POE2_MAX_CHARM_SLOTS,
} from "./audit.js";
import { extractBuildDps, parsePobBuild } from "./parser.js";
import {
  extractRoadmapBaseline,
  planBudgetTiers,
  planBuildRoadmap,
  synthesizeBuildUpgradeCandidates,
} from "./roadmap.js";
import {
  canSocketLimitedRune,
  POE2_REMOVED_RUNES,
  POE2_RUNES_AND_CORES,
  POE2_SOCKETABLE_LIMITS,
  solveResistAndAttrGaps,
} from "./runes.js";
import { DEFAULT_POE2_SPIRIT_SKILLS, solveBuildSpirit, solveSpiritKnapsack } from "./spirit.js";
import { POE2_REMOVED_SUPPORTS_1_0, POE2_SUPPORT_CATALOG, rankSupportGems } from "./supports.js";

const POBS_FIXTURES_DIR = join(dirname(fileURLToPath(import.meta.url)), "../eval/fixtures/pobs");
const RAKURIMOSA_POB_PATH = process.env.EXILE_MCP_DEMO_DIR
  ? join(process.env.EXILE_MCP_DEMO_DIR, "rakurimosa.pob")
  : join(POBS_FIXTURES_DIR, "rakurimosa-blood-mage-bleed.pob");

const SYNTHETIC_BLEED_ENDGAME_XML = `<PathOfBuilding2>
  <Build className="Witch" ascendClassName="Blood Mage" level="100" mainSocketGroup="2">
    <PlayerStat stat="FullDPS" value="0"/>
    <PlayerStat stat="CombinedDPS" value="2540406.85"/>
    <PlayerStat stat="TotalDPS" value="64808.21"/>
    <PlayerStat stat="BleedDPS" value="2451457.88"/>
    <PlayerStat stat="WithBleedDPS" value="2516266.10"/>
    <PlayerStat stat="IgniteDPS" value="24140.75"/>
    <PlayerStat stat="WithPoisonDPS" value="64808.21"/>
    <PlayerStat stat="TotalDotDPS" value="2475598.64"/>
    <PlayerStat stat="CritChance" value="11.52"/>
    <PlayerStat stat="Speed" value="1.25"/>
    <PlayerStat stat="TotalEHP" value="21063.29"/>
    <PlayerStat stat="PhysicalMaximumHitTaken" value="7493"/>
    <PlayerStat stat="FireMaximumHitTaken" value="27178"/>
    <PlayerStat stat="ColdMaximumHitTaken" value="27178"/>
    <PlayerStat stat="LightningMaximumHitTaken" value="27178"/>
    <PlayerStat stat="ChaosMaximumHitTaken" value="23071"/>
    <PlayerStat stat="Life" value="4722"/>
    <PlayerStat stat="EnergyShield" value="372"/>
    <PlayerStat stat="Spirit" value="374"/>
    <PlayerStat stat="SpiritUnreserved" value="2"/>
    <PlayerStat stat="Armour" value="1587"/>
    <PlayerStat stat="Evasion" value="1850"/>
    <PlayerStat stat="PhysicalDamageReduction" value="14"/>
    <PlayerStat stat="EffectiveBlockChance" value="0"/>
    <PlayerStat stat="FireResist" value="76"/>
    <PlayerStat stat="ColdResist" value="76"/>
    <PlayerStat stat="LightningResist" value="76"/>
    <PlayerStat stat="ChaosResist" value="69"/>
  </Build>
  <Config activeConfigSet="1">
    <ConfigSet id="1">
      <Input name="conditionCritRecently" boolean="true"/>
      <Input name="conditionEnemyBleeding" boolean="true"/>
      <Input name="conditionEnemyChilled" boolean="true"/>
      <Input name="conditionEnemyDazed" boolean="true"/>
      <Input name="conditionEnemyIgnited" boolean="true"/>
      <Input name="conditionBeenHitRecently" boolean="true"/>
      <Placeholder name="enemyLevel" number="82"/>
      <Placeholder name="enemyFireResist" number="50"/>
      <Placeholder name="enemyColdResist" number="50"/>
      <Placeholder name="enemyLightningResist" number="50"/>
      <Placeholder name="enemyChaosResist" number="0"/>
      <Placeholder name="enemyArmour" number="8063"/>
    </ConfigSet>
  </Config>
  <Skills activeSkillSet="1">
    <SkillSet id="1">
      <Skill enabled="true">
        <Gem nameSpec="Spearfield" level="20" enabled="true"/>
        <Gem nameSpec="Swift Affliction III" skillId="SupportSwiftAfflictionThree" level="1" enabled="true"/>
      </Skill>
      <Skill enabled="true">
        <Gem nameSpec="Shattering Spite" level="20" enabled="true"/>
        <Gem nameSpec="Concoct II" skillId="SupportConcoct" level="1" enabled="true"/>
        <Gem nameSpec="Deep Cuts II" skillId="SupportDeepCuts" level="1" enabled="true"/>
        <Gem nameSpec="Rageforged II" skillId="SupportRageforged" level="1" enabled="true"/>
        <Gem nameSpec="Elemental Armament II" skillId="SupportElementalArmament" level="1" enabled="true"/>
        <Gem nameSpec="Rigwald&apos;s Ferocity" skillId="SupportRigwaldsFerocity" level="1" enabled="true"/>
      </Skill>
    </SkillSet>
  </Skills>
  <Items activeItemSet="1" useSecondWeaponSet="true">
    <Item id="1">Rarity: UNIQUE
Atziri&apos;s Contempt
Pronged Spear
Item Level: 82
Quality: 20
Sockets: S S
Rune: Saqawal&apos;s Rune of the Sky
Implicits: 2
{enchant}{rune}30% increased Elemental Damage with Attacks
Grants Skill: Level 19 Shattering Spite
120% increased Physical Damage
16% increased Attack Speed
Corrupted</Item>
    <Item id="2">Rarity: UNIQUE
Sacred Flame
Shrine Sceptre
Item Level: 84
Implicits: 1
Grants Skill: Level 19 Purity of Fire
Gain 59% of Damage as Extra Fire Damage</Item>
    <Item id="3">Rarity: UNIQUE
Kalandra&apos;s Touch
Ring
Item Level: 80
Implicits: 0
Reflects opposite Ring</Item>
    <Item id="4">Rarity: RARE
Grim Band
Vitalic Ring
Item Level: 82
Implicits: 1
6% increased maximum Life
Adds 33 to 50 Cold damage to Attacks
Adds 22 to 40 Physical Damage to Attacks
+44% to Lightning Resistance
+22% to Chaos Resistance
Adds 1 to 95 Lightning damage to Attacks
12% increased Attack Speed</Item>
    <Item id="5">Rarity: RARE
Eagle Hope
Emerald
Item Level: 53
LevelReq: 0
Implicits: 0
Damaging Ailments deal damage 7% faster
24% increased Attack Damage
28% increased Damage with Spears
10% increased Elemental Damage
12% increased Magnitude of Ailments you inflict
56% increased Effect of Prefixes</Item>
    <Item id="6">Rarity: MAGIC
Substantial Ultimate Life Flask of the Ample
Item Level: 81
Quality: 20
LevelReq: 64
Implicits: 0
65% increased Amount Recovered</Item>
    <ItemSet id="1" useSecondWeaponSet="true">
      <Slot name="Weapon 1" itemId="1"/>
      <Slot name="Weapon 2" itemId="0"/>
      <Slot name="Weapon 2 Swap" itemId="2"/>
      <Slot name="Ring 1" itemId="3"/>
      <Slot name="Ring 2" itemId="4"/>
      <Slot name="Flask 1" itemId="6"/>
    </ItemSet>
  </Items>
  <Tree activeSpec="1">
    <Spec nodes="55,364,1200">
      <Sockets>
        <Socket itemId="5" nodeId="11184"/>
      </Sockets>
    </Spec>
  </Tree>
</PathOfBuilding2>`;

function assertEndgameBleedBuildBehavior(codeOrXml: string, expectFullRakurimosa = false) {
  const build = parsePobBuild(codeOrXml);

  // 1. Parser telemetry & entity decoding
  expect(build.className).toBe("Witch");
  expect(build.ascendancy).toBe("Blood Mage");
  expect(build.level).toBe(100);
  expect(build.mainSkill).toBe("Shattering Spite");

  const weapon1 = build.items.find((i) => i.slot === "Weapon 1");
  expect(weapon1?.name).toBe("Atziri's Contempt");
  expect(weapon1?.base).toBe("Pronged Spear");
  expect(weapon1?.isSwap).toBe(false);

  const weapon2Swap = build.items.find((i) => i.slot === "Weapon 2 Swap");
  expect(weapon2Swap?.name).toBe("Sacred Flame");
  expect(weapon2Swap?.isSwap).toBe(true);

  const flask1 = build.items.find((i) => i.slot === "Flask 1");
  expect(flask1?.base).not.toContain("LevelReq");

  expect(build.emptySlots).toContain("Weapon 2");
  expect(build.items.every((i) => !i.name.includes("&apos;"))).toBe(true);

  const eagleHope = build.jewels?.find((j) => j.name === "Eagle Hope");
  expect(eagleHope).toBeDefined();
  expect(eagleHope?.ilvl).toBe(53);
  expect(eagleHope?.explicits).toContain("10% increased Elemental Damage");

  // Damage breakdown skips FullDPS="0"
  const dmg = extractBuildDps(build.stats);
  expect(dmg.primary_dps).toBe(2540407);
  expect(dmg.source_stat).toBe("CombinedDPS");
  expect(dmg.hit_dps).toBe(64808);
  expect(dmg.bleed_dps).toBe(2451458);
  expect(dmg.poison_dps).toBe(0);
  expect(dmg.dominant_profile).toBe("bleed_dot");
  expect(dmg.bleed_share_pct).toBeGreaterThan(95);

  // 2. Audit: honest dewatering, config flags, gear/jewel/max-hit telemetry & real bottlenecks
  const audit = auditPobBuild(build);
  expect(audit.stats.dps).toBe(2540407);
  expect(audit.stats.raw_pob_dps).toBe(2540407);
  expect(audit.stats.dewatered_dps).toBeLessThan(audit.stats.dps);
  expect(audit.stats.dps_adjustment_method).toContain("not simulated against boss stats");
  expect(audit.verdict).not.toMatch(/realistic (?:Pinnacle )?DPS/i);
  expect(audit.verdict).toContain("not simulated against Pinnacle Boss stats");

  expect(audit.stats.max_hits.physical).toBe(7493);
  expect(audit.stats.max_hits.fire).toBe(27178);
  expect(audit.stats.armour).toBe(1587);
  expect(audit.stats.block_chance).toBe(0);

  const flagNames = audit.inflation_flags.map((f) => f.flag);
  // enemyIsBoss is omitted here, which in PoB means the "Pinnacle" default
  expect(flagNames).not.toContain("boss_not_set");
  expect(flagNames).toContain("assumed_crit_recently");
  expect(flagNames).toContain("assumed_conditional_ailments");
  expect(flagNames).toContain("assumed_been_hit_recently");
  const ailmentsFlag = audit.inflation_flags.find((f) => f.flag === "assumed_conditional_ailments");
  expect(ailmentsFlag?.reason).toContain("conditionEnemyChilled");
  expect(ailmentsFlag?.reason).toContain("conditionEnemyDazed");
  expect(ailmentsFlag?.reason).toContain("conditionEnemyIgnited");

  expect(audit.gear_summary.empty_main_slots).toContain("Weapon 2");
  expect(audit.gear_summary.weapon_swap_items.some((w) => w.name === "Sacred Flame")).toBe(true);
  expect(audit.gear_summary.notable_interactions.some((n) => /Kalandra's Touch/i.test(n))).toBe(true);

  const eagleSummary = audit.jewel_summary.find((j) => j.name === "Eagle Hope");
  expect(eagleSummary?.flags.some((f) => f.includes("low_ilvl"))).toBe(true);
  expect(eagleSummary?.flags.some((f) => f.includes("10% increased Elemental Damage"))).toBe(true);

  expect(audit.bottlenecks.length).toBeGreaterThanOrEqual(5);
  expect(audit.bottlenecks.some((b) => /Physical max-hit/i.test(b.issue))).toBe(true);
  expect(audit.bottlenecks.some((b) => /Weapon 2/i.test(b.issue))).toBe(true);
  expect(audit.bottlenecks.some((b) => /Chaos Resistance.*69%/i.test(b.issue))).toBe(true);
  expect(audit.bottlenecks.some((b) => /Eagle Hope/i.test(b.issue))).toBe(true);
  expect(audit.bottlenecks.some((b) => /Kalandra's Touch/i.test(b.issue))).toBe(true);

  // Glossary compliance on all generated audit copy
  expect(checkPoe2Copy(JSON.stringify(audit)).ok).toBe(true);

  // 3. Compare does not read DPS as 0 when FullDPS="0"
  const cmp = comparePobBuilds(build, build);
  expect(cmp.build_a.dps).toBe(2540407);
  expect(cmp.deltas.dps_pct).toBe(0);

  // 4. Roadmap: non-zero baseline DPS + non-empty bundles & frontiers for ALL 4 tiers + custom budget
  const baseline = extractRoadmapBaseline(build);
  expect(baseline.dps).toBe(2540407);
  expect(baseline.bleedDps).toBe(2451458);
  expect(baseline.ehp).toBe(21063);
  expect(baseline.physMaxHit).toBe(7493);
  expect(baseline.chaosRes).toBe(69);

  const candidates = synthesizeBuildUpgradeCandidates(build, baseline);
  expect(candidates.length).toBeGreaterThanOrEqual(8);
  expect(candidates.some((c) => c.slot === "Weapon 2")).toBe(true);
  expect(candidates.some((c) => c.slot === "Ring 2" && /Kalandra's Touch/i.test(c.label))).toBe(true);
  expect(candidates.some((c) => c.slot.includes("Eagle Hope"))).toBe(true);
  expect(candidates.every((c) => c.estimationMethod === "heuristic_estimate")).toBe(true);

  const roadmap = planBuildRoadmap(build, { budgetDiv: 5 });
  expect(roadmap.baseline.dps).toBe(2540407);
  expect(roadmap.tiers).toHaveLength(4);
  for (const tier of roadmap.tiers) {
    expect(tier.bestBundle, `Tier ${tier.id} bestBundle should not be null`).not.toBeNull();
    expect(tier.paretoFrontier.length, `Tier ${tier.id} paretoFrontier should not be empty`).toBeGreaterThan(0);
    expect(tier.bestBundle!.totalCostDiv).toBeLessThanOrEqual(tier.maxBudgetDiv + 1e-6);
  }
  const quickScore = roadmap.tiers[0]!.bestBundle!.totalDpsGainPct + 0.5 * roadmap.tiers[0]!.bestBundle!.totalEhpGainPct;
  const endgameScore = roadmap.tiers[3]!.bestBundle!.totalDpsGainPct + 0.5 * roadmap.tiers[3]!.bestBundle!.totalEhpGainPct;
  expect(endgameScore).toBeGreaterThan(quickScore);

  expect(roadmap.customBudgetPlan?.bestBundle).not.toBeNull();
  expect(roadmap.customBudgetPlan!.bestBundle!.totalCostDiv).toBeLessThanOrEqual(5);
  expect(roadmap.estimationSummary).toContain("heuristic");
  expect(checkPoe2Copy(JSON.stringify(roadmap)).ok).toBe(true);

  // Even calling planBudgetTiers(baseline, []) directly populates all 4 tiers
  const fallbackTiers = planBudgetTiers(baseline, []);
  for (const tier of fallbackTiers) {
    expect(tier.bestBundle).not.toBeNull();
    expect(tier.paretoFrontier.length).toBeGreaterThan(0);
  }

  // 5. Support sweep allows standard tiered supports used in another skill group (PoE2 1.0) and decodes entities
  const supports = rankSupportGems(build);
  expect(supports.duplicate_supports_allowed).toBe(true);
  expect(supports.already_used_elsewhere.every((s) => !s.includes("&apos;"))).toBe(true);
  const swift = supports.recommendations.find((r) => r.name === "Swift Affliction");
  if (swift) {
    expect(swift.legal).toBe(true);
    expect(swift.blocked_reason).toBeUndefined();
  }

  if (expectFullRakurimosa) {
    expect(build.jewels).toHaveLength(10);
    expect(build.items).toHaveLength(16);
    expect(audit.gear_summary.notable_interactions.some((n) => /Headhunter/i.test(n))).toBe(true);
    expect(audit.gear_summary.notable_interactions.some((n) => /Morior Invictus/i.test(n))).toBe(true);
  }
}

describe("PoB real-world audit, parser, and roadmap fixes", () => {
  it("handles synthetic endgame Blood Mage bleed build with FullDPS=0, empty Weapon 2, Kalandra's Touch, and ilvl 53 jewel", () => {
    assertEndgameBleedBuildBehavior(SYNTHETIC_BLEED_ENDGAME_XML, false);
  });

  it("applies the 15% bleed-aware boss discount only when enemyIsBoss is None", () => {
    const xml = SYNTHETIC_BLEED_ENDGAME_XML.replace('<ConfigSet id="1">', '<ConfigSet id="1"><Input name="enemyIsBoss" string="None"/>');
    const flag = auditPobBuild(parsePobBuild(xml)).inflation_flags.find((f) => f.flag === "boss_not_set");
    expect(flag?.dps_discount_pct).toBe(15);
  });

  it.runIf(existsSync(RAKURIMOSA_POB_PATH))(
    "parses, audits, compares, and builds 4-tier roadmaps on real rakurimosa.pob",
    () => {
      const code = readFileSync(RAKURIMOSA_POB_PATH, "utf8");
      assertEndgameBleedBuildBehavior(code, true);
    },
  );

  it("does not flag empty Weapon 2 for a two-handed weapon, and respects clean Pinnacle config & CI", () => {
    const cleanTwoHandCiXml = `<PathOfBuilding2>
      <Build className="Ranger" ascendClassName="Deadeye" level="95">
        <PlayerStat stat="CombinedDPS" value="1400000"/>
        <PlayerStat stat="TotalDPS" value="1400000"/>
        <PlayerStat stat="TotalEHP" value="65000"/>
        <PlayerStat stat="Life" value="1"/>
        <PlayerStat stat="EnergyShield" value="6200"/>
        <PlayerStat stat="PhysicalMaximumHitTaken" value="18000"/>
        <PlayerStat stat="FireMaximumHitTaken" value="28000"/>
        <PlayerStat stat="ColdMaximumHitTaken" value="28000"/>
        <PlayerStat stat="LightningMaximumHitTaken" value="28000"/>
        <PlayerStat stat="FireResist" value="75"/>
        <PlayerStat stat="ColdResist" value="75"/>
        <PlayerStat stat="LightningResist" value="75"/>
        <PlayerStat stat="ChaosResist" value="0"/>
      </Build>
      <Config activeConfigSet="1">
        <ConfigSet id="1">
          <Input name="enemyIsBoss" string="Pinnacle"/>
        </ConfigSet>
      </Config>
      <Items activeItemSet="1">
        <Item id="1">Rarity: RARE
Storm Song
Warmonger Bow
Item Level: 82
Implicits: 0
170% increased Physical Damage</Item>
        <ItemSet id="1">
          <Slot name="Weapon 1" itemId="1"/>
          <Slot name="Weapon 2" itemId="0"/>
        </ItemSet>
      </Items>
    </PathOfBuilding2>`;

    const build = parsePobBuild(cleanTwoHandCiXml);
    const audit = auditPobBuild(build);

    expect(audit.inflation_flags).toHaveLength(0);
    expect(audit.stats.dps_adjustment_method).toBe("none");
    expect(audit.stats.dewatered_dps).toBe(1400000);
    expect(audit.gear_summary.empty_main_slots).not.toContain("Weapon 2");
    expect(audit.bottlenecks.some((b) => /Weapon 2/i.test(b.issue))).toBe(false);
    expect(audit.bottlenecks.some((b) => /Chaos Resistance/i.test(b.issue))).toBe(false);
    expect(checkPoe2Copy(JSON.stringify(audit)).ok).toBe(true);
  });

  it("flags on-kill PoB conditions as high severity inflation", () => {
    const onKillXml = `<PathOfBuilding2>
      <Build className="Monk" ascendClassName="Invoker" level="92">
        <PlayerStat stat="TotalDPS" value="900000"/>
        <PlayerStat stat="TotalEHP" value="35000"/>
        <PlayerStat stat="Life" value="2500"/>
        <PlayerStat stat="EnergyShield" value="2500"/>
        <PlayerStat stat="FireResist" value="75"/>
        <PlayerStat stat="ColdResist" value="75"/>
        <PlayerStat stat="LightningResist" value="75"/>
        <PlayerStat stat="ChaosResist" value="75"/>
      </Build>
      <Config>
        <Input name="enemyIsBoss" string="Pinnacle"/>
        <Input name="conditionKilledRecently" boolean="true"/>
      </Config>
    </PathOfBuilding2>`;

    const audit = auditPobBuild(parsePobBuild(onKillXml));
    expect(audit.inflation_flags.some((f) => f.flag === "on_kill_conditions_enabled" && f.severity === "high")).toBe(true);
    expect(audit.stats.dewatered_dps).toBeLessThan(900000);
  });

  it("BUG #15: keeps serialized planBuildRoadmap JSON strictly under 25 KB across all real PoB fixtures", () => {
    const files = readdirSync(POBS_FIXTURES_DIR).filter((f) => f.endsWith(".pob")).sort();
    expect(files.length).toBeGreaterThanOrEqual(11);
    for (const file of files) {
      const parsed = parsePobBuild(readFileSync(join(POBS_FIXTURES_DIR, file), "utf8"));
      const roadmap = planBuildRoadmap(parsed, { budgetDiv: 20 });
      const serialized = JSON.stringify(roadmap);
      expect(serialized.length, `${file} roadmap JSON size`).toBeLessThan(25_000);
      for (const tier of roadmap.tiers) {
        expect(tier.paretoFrontier.length).toBeLessThanOrEqual(3);
      }
      expect(checkPoe2Copy(serialized).ok, `${file} roadmap glossary`).toBe(true);
    }
  }, 30_000);

  it("BUG #16: parses customMods and numeric overrides and flags inflated smith-shield-wall-inflated.pob", () => {
    const inflatedCode = readFileSync(join(POBS_FIXTURES_DIR, "smith-shield-wall-inflated.pob"), "utf8");
    const parsed = parsePobBuild(inflatedCode);
    expect(parsed.configNumbers?.multiplierRage).toBe(676767);
    expect(parsed.customMods).toContain("+10000000% to critical hit chance");
    expect(parsed.customMods).toContain("140% more damage");

    const audit = auditPobBuild(parsed);
    expect(audit.config_summary.numeric_overrides.multiplierRage).toBe(676767);
    expect(audit.config_summary.custom_mods).toContain("+10000000% to critical hit chance");

    const customFlag = audit.inflation_flags.find((f) => f.flag === "custom_mods_present");
    expect(customFlag?.severity).toBe("high");
    expect(customFlag?.reason).toContain("+10000000% to critical hit chance");

    const numFlag = audit.inflation_flags.find((f) => f.flag === "unrealistic_numeric_config");
    expect(numFlag?.severity).toBe("high");
    expect(numFlag?.reason).toContain("multiplierRage=676767");

    // Normal Rage=30 on smith-perfect-strike-armour.pob must NOT trigger unrealistic_numeric_config
    const normalSmith = auditPobBuild(
      parsePobBuild(readFileSync(join(POBS_FIXTURES_DIR, "smith-perfect-strike-armour.pob"), "utf8")),
    );
    expect(normalSmith.inflation_flags.some((f) => f.flag === "unrealistic_numeric_config")).toBe(false);
  });

  it("BUG #17: handles useSecondWeaponSet=true primary 2H crossbow and exposes main_skill_gems on witchhunter-galvanic-crossbow.pob", () => {
    const code = readFileSync(join(POBS_FIXTURES_DIR, "witchhunter-galvanic-crossbow.pob"), "utf8");
    const parsed = parsePobBuild(code);
    expect(parsed.useSecondWeaponSet).toBe(true);
    expect(parsed.activeWeaponSet).toBe(2);

    const crossbow = parsed.items.find((i) => i.slot === "Weapon 1 Swap");
    expect(crossbow?.name).toBe("Carrion Core");
    expect(crossbow?.base).toBe("Desolate Crossbow");
    expect(crossbow?.isSwap).toBe(false);

    const audit = auditPobBuild(parsed);
    expect(audit.gear_summary.active_weapon_set).toBe(2);
    expect(audit.gear_summary.empty_main_slots).not.toContain("Weapon 1");
    expect(audit.gear_summary.empty_main_slots).not.toContain("Weapon 2");
    expect(audit.gear_summary.empty_main_slots).not.toContain("Weapon 2 Swap");
    expect(audit.bottlenecks.some((b) => /Empty main-set.*Weapon/i.test(b.issue))).toBe(false);

    expect(audit.build.main_skill_gems.length).toBe(6);
    expect(audit.build.main_skill_gems.some((g) => g.name === "Galvanic Shards" && !g.isSupport)).toBe(true);
    expect(audit.build.main_skill_gems.filter((g) => g.isSupport).length).toBe(5);
  });

  it("BUG #18: detects Chaos Inoculation on CI builds and suppresses Life/Chaos Res bottlenecks & roadmap candidates", () => {
    for (const file of ["infernalist-raging-spirits-ci.pob", "stormweaver-ci-orb-of-storms.pob"]) {
      const parsed = parsePobBuild(readFileSync(join(POBS_FIXTURES_DIR, file), "utf8"));
      const audit = auditPobBuild(parsed);
      expect(audit.stats.is_ci, `${file} is_ci`).toBe(true);
      expect(audit.bottlenecks.some((b) => /Chaos Resistance/i.test(b.issue))).toBe(false);
      expect(audit.bottlenecks.some((b) => /Thin effective hit pool/i.test(b.issue))).toBe(false);

      const roadmap = planBuildRoadmap(parsed, { budgetDiv: 20 });
      for (const cand of roadmap.candidates) {
        expect(cand.deltaChaosRes ?? 0, `${file} cand ${cand.id} deltaChaosRes`).toBe(0);
        expect(cand.label, `${file} cand ${cand.id} label`).not.toMatch(/\bLife\b/i);
        expect(cand.label, `${file} cand ${cand.id} label`).not.toMatch(/\bChaos Res/i);
      }
    }
  });

  it("BUG #19: solves build-aware Spirit knapsack for minion Infernalist using actual free Spirit without attack Heralds", () => {
    const parsed = parsePobBuild(readFileSync(join(POBS_FIXTURES_DIR, "infernalist-raging-spirits-ci.pob"), "utf8"));
    const res = solveBuildSpirit(parsed);

    expect(res.build_aware).toBe(true);
    expect(res.archetype).toBe("minion");
    expect(res.max_spirit).toBe(526);
    expect(res.currently_reserved_spirit).toBe(113);
    expect(res.currently_free_spirit).toBe(413);
    expect(res.equipped_spirit_gems).toEqual(
      expect.arrayContaining(["Raging Spirits", "Skeletal Arsonists", "Skeletal Cleric", "Grim Feast"]),
    );
    expect(res.used_spirit).toBeLessThanOrEqual(526);
    expect(res.free_spirit).toBe(526 - res.used_spirit);
    expect(res.selected.some((s) => /Herald of (Thunder|Ice|Ash|Plague)/i.test(s.name))).toBe(false);

    // Standalone call without build reports build_aware: false
    const standalone = solveSpiritKnapsack({ maxSpirit: 120 });
    expect(standalone.build_aware).toBe(false);
    expect(standalone.currently_reserved_spirit).toBe(0);
    expect(standalone.currently_free_spirit).toBe(120);
  });
});

describe("PoE2 1.0.0 (Conquerors of Wraeclast) runes, spirit, supports, and audit readiness", () => {
  it("reflects 1.0.0 Rune & Soul Core values, removes Vision Rune, and enforces Soul Core of Quipolatl limit-1", () => {
    expect(POE2_RUNES_AND_CORES.some((r) => /vision rune/i.test(r.name))).toBe(false);
    expect(POE2_REMOVED_RUNES).toContain("Vision Rune");

    const bodyArmour = POE2_RUNES_AND_CORES.find((r) => r.name === "Body Rune" && r.slot === "armour");
    expect(bodyArmour?.lifeTiers).toEqual([30, 60, 75, 90]);
    expect(bodyArmour?.life).toBe(60);

    const bodyWeapon = POE2_RUNES_AND_CORES.find((r) => r.name === "Body Rune" && r.slot === "weapon");
    expect(bodyWeapon?.esTiers).toEqual([30, 45, 60, 75]);
    expect(bodyWeapon?.physLifeLeechTiers).toEqual([5, 6, 7, 8]);

    const stoneArmour = POE2_RUNES_AND_CORES.find((r) => r.name === "Stone Rune" && r.slot === "armour");
    expect(stoneArmour?.thresholdTiers).toEqual([50, 80, 110, 140]);

    for (const [name, key] of [
      ["Desert Rune", "extraFirePct"],
      ["Glacial Rune", "extraColdPct"],
      ["Storm Rune", "extraLightningPct"],
    ] as const) {
      const wandStaff = POE2_RUNES_AND_CORES.find((r) => r.name === name && r.slot === "weapon");
      expect(wandStaff?.extraEleTiers).toEqual([12, 14, 16, 18]);
      expect(wandStaff?.[key]).toBe(14);
    }

    const ironWandStaff = POE2_RUNES_AND_CORES.find((r) => r.name === "Iron Rune" && r.slot === "weapon");
    expect(ironWandStaff?.spellDmgTiers).toEqual([25, 40, 50, 60]);

    const quipolatl = POE2_RUNES_AND_CORES.find((r) => r.name === "Soul Core of Quipolatl");
    expect(quipolatl?.limit).toBe(1);
    expect(POE2_SOCKETABLE_LIMITS["Soul Core of Quipolatl"]).toBe(1);
    expect(canSocketLimitedRune("Soul Core of Quipolatl", 0)).toBe(true);
    expect(canSocketLimitedRune("Soul Core of Quipolatl", 1)).toBe(false);

    expect(POE2_RUNES_AND_CORES.some((r) => r.name === "Soul Core of Vizoma")).toBe(true);
    const liberation = POE2_RUNES_AND_CORES.find((r) => r.name === "Rune of Liberation");
    expect(liberation?.charmSlots).toBe(1);

    // Resistance & attribute gap solving remains accurate
    const gaps = solveResistAndAttrGaps({
      fireRes: 51,
      coldRes: 63,
      lightningRes: 75,
      chaosRes: 68,
      strDeficit: 15,
      availableSockets: 6,
    });
    expect(gaps.all_capped).toBe(true);
    expect(gaps.remaining_deficits).toEqual({
      fire: 0,
      cold: 0,
      lightning: 0,
      chaos: 0,
      str: 0,
      dex: 0,
      int: 0,
    });
    expect(checkPoe2Copy(JSON.stringify({ POE2_RUNES_AND_CORES, gaps })).ok).toBe(true);
  });

  it("includes 1.0.0 Spirit skills (Herald of Chayula / Herald of the Dreamer, Ravenous Swarm, Spirits of Solerai, Projected Mirage)", () => {
    const names = DEFAULT_POE2_SPIRIT_SKILLS.map((s) => s.name);
    expect(names).toContain("Herald of Chayula");
    expect(names).toContain("Ravenous Swarm");
    expect(names).toContain("Spirits of Solerai");
    expect(names).toContain("Projected Mirage");

    const chayulaHerald = DEFAULT_POE2_SPIRIT_SKILLS.find((s) => s.name === "Herald of Chayula");
    expect(chayulaHerald?.aliases).toContain("Herald of the Dreamer");
    expect(chayulaHerald?.cost).toBe(30);

    const shadowAttackXml = `<PathOfBuilding2>
      <Build className="Shadow" ascendClassName="Assassin" level="90">
        <PlayerStat stat="Spirit" value="120"/>
        <PlayerStat stat="SpiritUnreserved" value="90"/>
      </Build>
      <Skills>
        <Skill enabled="true">
          <Gem nameSpec="Viper Strike" level="20" enabled="true"/>
          <Gem nameSpec="Herald of the Dreamer" level="20" enabled="true"/>
        </Skill>
      </Skills>
    </PathOfBuilding2>`;
    const res = solveBuildSpirit(parsePobBuild(shadowAttackXml));
    expect(res.archetype).toBe("attack");
    expect(res.equipped_spirit_gems).toContain("Herald of Chayula");
    expect(res.used_spirit).toBeLessThanOrEqual(120);
    expect(checkPoe2Copy(JSON.stringify({ DEFAULT_POE2_SPIRIT_SKILLS, res })).ok).toBe(true);
  });

  it("reflects 1.0.0 Support Gem updates (excludes removed Volatility/Armour Break/Bleed/Poison, includes Sin's Lament & Sand and Death)", () => {
    const catalogNames = POE2_SUPPORT_CATALOG.map((s) => s.name);
    for (const removed of ["Volatility", "Catharsis", "Armour Break I", "Bleed I", "Poison I", "Cold Penetration"]) {
      expect(catalogNames).not.toContain(removed);
    }
    expect(POE2_REMOVED_SUPPORTS_1_0).toContain("Volatility");

    expect(catalogNames).toContain("Sin's Lament");
    expect(catalogNames).toContain("Sand and Death");
    expect(catalogNames).toContain("Elemental Penetration");

    const controlled = POE2_SUPPORT_CATALOG.find((s) => s.name === "Controlled Destruction");
    expect(controlled?.moreDpsPct).toBe(30);
    const supercritical = POE2_SUPPORT_CATALOG.find((s) => s.name === "Supercritical");
    expect(supercritical?.moreDpsPct).toBe(24);
    expect(supercritical?.notes).toContain("75%");

    const duelistXml = `<PathOfBuilding2>
      <Build className="Duelist" ascendClassName="Master at Arms" level="90" mainSocketGroup="1"/>
      <Skills>
        <Skill enabled="true">
          <Gem nameSpec="Cyclone" level="20" enabled="true"/>
          <Gem nameSpec="Volatility" skillId="SupportVolatilityPlayer" level="20" enabled="true"/>
        </Skill>
      </Skills>
    </PathOfBuilding2>`;
    const sweep = rankSupportGems(parsePobBuild(duelistXml), { top: 25 });
    expect(sweep.removed_supports_detected).toContain("Volatility");
    expect(sweep.recommendations.some((r) => r.name === "Sand and Death" && r.legal)).toBe(true);
    expect(checkPoe2Copy(JSON.stringify({ POE2_SUPPORT_CATALOG, sweep })).ok).toBe(true);
  });

  it("recognizes 1.0.0 Shields (Targe/Tower Shield/Crest Shield), Duelist/Shadow classes, 1.0 weapon types, 6 Charm slots, and Volatility migration warning", () => {
    expect(POE2_MAX_CHARM_SLOTS).toBe(6);

    for (const offhand of ["Tower Shield", "Crest Shield", "Targe", "Buckler", "Focus", "Quiver", "Sceptre"]) {
      expect(isValidOffHandBase(offhand), `valid offhand: ${offhand}`).toBe(true);
    }
    expect(isOneHandedWeaponBase("One Hand Sword")).toBe(true);
    expect(isOneHandedWeaponBase("Dagger")).toBe(true);
    expect(isOneHandedWeaponBase("Bladed Spear")).toBe(true);
    expect(isOneHandedWeaponBase("Basket Trap")).toBe(false);
    expect(isValidOffHandBase("Basket Trap")).toBe(false);
    expect(isOneHandedWeaponBase("Two Hand Sword")).toBe(false);

    const trapSweep = rankSupportGems(
      {
        className: "Shadow",
        ascendancy: "Infiltrator",
        level: 70,
        mainSkill: "Cluster Trap",
        stats: {},
        config: {},
        items: [],
        skillGroups: [
          {
            label: "Cluster Trap",
            enabled: true,
            gems: [{ name: "Cluster Trap", level: 17, quality: 0, enabled: true, isSupport: false }],
          },
        ],
        passiveNodeIds: [],
      },
      { top: 20 },
    );
    expect(trapSweep.recommendations.some((r) => r.name === "Rearm II" && r.legal)).toBe(true);
    expect(trapSweep.recommendations.some((r) => r.name === "Calculated Traps" && r.legal)).toBe(true);

    expect(isRecognizedPoe2Class("Duelist", "Knight")).toBe(true);
    expect(isRecognizedPoe2Class("Duelist", "Master at Arms")).toBe(true);
    expect(isRecognizedPoe2Class("Shadow", "Assassin")).toBe(true);
    expect(isRecognizedPoe2Class("Shadow", "Infiltrator")).toBe(true);
    expect(isRecognizedPoe2Class("Duelist", "Assassin")).toBe(false);

    const duelistTargeVolatilityXml = `<PathOfBuilding2>
      <Build className="Duelist" ascendClassName="Knight" level="91" mainSocketGroup="1">
        <PlayerStat stat="TotalDPS" value="850000"/>
        <PlayerStat stat="TotalEHP" value="42000"/>
        <PlayerStat stat="Life" value="3600"/>
        <PlayerStat stat="EnergyShield" value="400"/>
        <PlayerStat stat="Armour" value="8500"/>
        <PlayerStat stat="Evasion" value="6200"/>
        <PlayerStat stat="FireResist" value="75"/>
        <PlayerStat stat="ColdResist" value="75"/>
        <PlayerStat stat="LightningResist" value="75"/>
        <PlayerStat stat="ChaosResist" value="75"/>
      </Build>
      <Config>
        <Input name="enemyIsBoss" string="Pinnacle"/>
      </Config>
      <Skills>
        <Skill enabled="true">
          <Gem nameSpec="Perforate" level="20" enabled="true"/>
          <Gem nameSpec="Volatility" skillId="SupportVolatilityPlayer" level="20" enabled="true"/>
        </Skill>
      </Skills>
      <Items activeItemSet="1">
        <Item id="1">Rarity: RARE
Edge of Oriath
One Hand Sword
Item Level: 82
Implicits: 0
180% increased Physical Damage</Item>
        <Item id="2">Rarity: RARE
Bastion Ward
Stratified Targe
Item Level: 82
Implicits: 0
+26% to Block Chance</Item>
        <ItemSet id="1">
          <Slot name="Weapon 1" itemId="1"/>
          <Slot name="Weapon 2" itemId="2"/>
        </ItemSet>
      </Items>
    </PathOfBuilding2>`;

    const audit = auditPobBuild(parsePobBuild(duelistTargeVolatilityXml));
    expect(audit.build.className).toBe("Duelist");
    expect(audit.build.ascendancy).toBe("Knight");
    expect(audit.gear_summary.empty_main_slots).not.toContain("Weapon 2");
    expect(audit.gear_summary.notable_interactions.some((n) => /Targe.*Parry/i.test(n))).toBe(true);
    expect(audit.bottlenecks.some((b) => /Empty main-set off-hand/i.test(b.issue))).toBe(false);

    const volMigration = audit.migration_notes?.find((m) => m.flag === "removed_volatility_1_0");
    expect(volMigration).toBeDefined();
    expect(volMigration?.severity).toBe("medium");
    expect(volMigration?.reason).toMatch(/Volatility.*removed.*1\.0\.0/i);
    expect(audit.inflation_flags.some((f) => f.flag === "removed_volatility_1_0")).toBe(true);

    expect(checkPoe2Copy(JSON.stringify(audit)).ok).toBe(true);
  });

  it("removes Considerations, catches Rapid Attacks III and Volatility Support, blocks renamed supports, and keeps Blade Vortex/Ethereal Knives/Blade Plunge as spells", () => {
    const catalogNames = POE2_SUPPORT_CATALOG.map((s) => s.name);
    expect(catalogNames.some((n) => /Considerations/i.test(n))).toBe(false);
    expect(catalogNames).toContain("Rakiata's Flow");
    expect(catalogNames).toContain("Tasalio's Rhythm");
    expect(catalogNames).toContain("Combo Finisher I");
    expect(catalogNames).toContain("Combo Finisher II");
    expect(catalogNames).toContain("Heavy Projectiles I");
    expect(catalogNames).toContain("Heavy Projectiles II");
    expect(catalogNames).toContain("Find Weakness");
    expect(catalogNames).toContain("Feeding Frenzy II");
    expect(catalogNames).toContain("Withering Touch");
    expect(catalogNames).toContain("Chain I");
    expect(POE2_REMOVED_SUPPORTS_1_0).toContain("Rapid Attacks III");

    const brutal = POE2_SUPPORT_CATALOG.find((s) => s.name === "Brutality");
    expect(brutal?.tags).toContain("spell");

    // Volatility Support + Rapid Attacks III + renamed supports used elsewhere
    const suffixAndRenameXml = `<PathOfBuilding2>
      <Build className="Ranger" ascendClassName="Deadeye" level="90" mainSocketGroup="1"/>
      <Skills>
        <Skill enabled="true">
          <Gem nameSpec="Lightning Arrow" level="20" enabled="true"/>
          <Gem nameSpec="Volatility Support" skillId="SupportVolatility" level="20" enabled="true"/>
          <Gem nameSpec="Rapid Attacks III" skillId="SupportRapidAttacksThree" level="20" enabled="true"/>
          <Gem nameSpec="Ambush Support" skillId="SupportAmbush" level="20" enabled="true"/>
          <Gem nameSpec="Elemental Armament III" skillId="SupportElementalArmamentThree" level="20" enabled="true"/>
          <Gem nameSpec="Projectile Deceleration I" skillId="SupportProjDecel" level="20" enabled="true"/>
        </Skill>
        <Skill enabled="true">
          <Gem nameSpec="Barrage" level="20" enabled="true"/>
          <Gem nameSpec="Rakiata's Flow" skillId="SupportRakiatasFlow" level="20" enabled="true"/>
        </Skill>
      </Skills>
    </PathOfBuilding2>`;
    const sweep = rankSupportGems(parsePobBuild(suffixAndRenameXml), { top: 40 });
    expect(sweep.removed_supports_detected).toEqual(expect.arrayContaining(["Volatility Support", "Rapid Attacks III"]));
    // Renamed supports already socketed in the main skill are excluded from legal recommendations
    expect(sweep.recommendations.some((r) => r.name === "Find Weakness" && r.legal)).toBe(false);
    expect(sweep.recommendations.some((r) => r.name === "Elemental Conflux" && r.legal)).toBe(false);
    expect(sweep.recommendations.some((r) => r.name === "Heavy Projectiles I" && r.legal)).toBe(false);
    // Lineage Support used in another skill group is still blocked (1 copy per character)
    expect(sweep.recommendations.find((r) => r.name === "Rakiata's Flow")?.legal).toBe(false);

    // Blade Vortex, Ethereal Knives, and Blade Plunge must NOT infer "attack"
    for (const spellSkill of ["Blade Vortex", "Ethereal Knives", "Blade Plunge"]) {
      const spellXml = `<PathOfBuilding2>
        <Build className="Shadow" ascendClassName="Assassin" level="90" mainSocketGroup="1"/>
        <Skills>
          <Skill enabled="true">
            <Gem nameSpec="${spellSkill}" level="20" enabled="true"/>
          </Skill>
        </Skills>
      </PathOfBuilding2>`;
      const spellSweep = rankSupportGems(parsePobBuild(spellXml), { top: 40 });
      expect(spellSweep.recommendations.some((r) => r.name === "Martial Tempo" && r.legal), `${spellSkill} Martial Tempo`).toBe(false);
      expect(spellSweep.recommendations.some((r) => r.name === "Controlled Destruction" && r.legal), `${spellSkill} Controlled Destruction`).toBe(true);
      expect(spellSweep.recommendations.some((r) => r.name === "Brutality" && r.legal), `${spellSkill} Brutality`).toBe(true);
    }

    expect(checkPoe2Copy(JSON.stringify({ POE2_SUPPORT_CATALOG, sweep })).ok).toBe(true);
  });

  it("ascendancy-locks Herald of Chayula to Acolyte of Chayula and merges Cast on Elemental Ailment", () => {
    const names = DEFAULT_POE2_SPIRIT_SKILLS.map((s) => s.name);
    expect(names).toContain("Cast on Elemental Ailment");
    expect(names).not.toContain("Cast on Ignite");
    expect(names).not.toContain("Cast on Shock");

    const coa = DEFAULT_POE2_SPIRIT_SKILLS.find((s) => s.name === "Cast on Elemental Ailment");
    expect(coa?.aliases).toEqual(expect.arrayContaining(["Cast on Ignite", "Cast on Shock"]));
    const coc = DEFAULT_POE2_SPIRIT_SKILLS.find((s) => s.name === "Cast on Critical");
    expect(coc?.notes).toMatch(/hidden.*energy/i);

    for (const [cls, asc, skill] of [
      ["Ranger", "Deadeye", "Lightning Arrow"],
      ["Warrior", "Titan", "Molten Forge"],
      ["Shadow", "Assassin", "Viper Strike"],
      ["Duelist", "Knight", "Cyclone"],
    ] as const) {
      const nonChayulaXml = `<PathOfBuilding2>
        <Build className="${cls}" ascendClassName="${asc}" level="90">
          <PlayerStat stat="Spirit" value="300"/>
          <PlayerStat stat="SpiritUnreserved" value="300"/>
        </Build>
        <Skills>
          <Skill enabled="true">
            <Gem nameSpec="${skill}" level="20" enabled="true"/>
          </Skill>
        </Skills>
      </PathOfBuilding2>`;
      const res = solveBuildSpirit(parsePobBuild(nonChayulaXml));
      expect(res.selected.some((s) => s.name === "Herald of Chayula"), `${asc} should not be recommended Herald of Chayula`).toBe(false);
    }

    const chayulaXml = `<PathOfBuilding2>
      <Build className="Monk" ascendClassName="Acolyte of Chayula" level="90">
        <PlayerStat stat="Spirit" value="300"/>
        <PlayerStat stat="SpiritUnreserved" value="300"/>
      </Build>
      <Skills>
        <Skill enabled="true">
          <Gem nameSpec="Cyclone" level="20" enabled="true"/>
        </Skill>
      </Skills>
    </PathOfBuilding2>`;
    const chayulaRes = solveBuildSpirit(parsePobBuild(chayulaXml));
    expect(chayulaRes.selected.some((s) => s.name === "Herald of Chayula")).toBe(true);

    const standalone = solveSpiritKnapsack({ maxSpirit: 120, archetype: "attack" });
    expect(standalone.selected.length).toBeGreaterThan(0);
    expect(checkPoe2Copy(JSON.stringify({ DEFAULT_POE2_SPIRIT_SKILLS, chayulaRes })).ok).toBe(true);
  });

  it("flags removed 1.0.0 supports, renamed gems/uniques, and legacy Unique rolls in auditPobBuild", () => {
    const legacyAuditXml = `<PathOfBuilding2>
      <Build className="Ranger" ascendClassName="Deadeye" level="92" mainSocketGroup="1">
        <PlayerStat stat="TotalDPS" value="500000"/>
        <PlayerStat stat="TotalEHP" value="30000"/>
        <PlayerStat stat="Life" value="3200"/>
        <PlayerStat stat="FireResist" value="75"/>
        <PlayerStat stat="ColdResist" value="75"/>
        <PlayerStat stat="LightningResist" value="75"/>
        <PlayerStat stat="ChaosResist" value="75"/>
      </Build>
      <Config>
        <Input name="enemyIsBoss" string="Pinnacle"/>
      </Config>
      <Skills>
        <Skill enabled="true">
          <Gem nameSpec="Galvanic Shards" level="20" enabled="true"/>
          <Gem nameSpec="Rapid Attacks III Support" level="20" enabled="true"/>
          <Gem nameSpec="Mirage Archer" level="20" enabled="true"/>
        </Skill>
      </Skills>
      <Items activeItemSet="1">
        <Item id="1">Rarity: UNIQUE
Aerisvane&apos;s Wings
Vanguard Buckler
Item Level: 80
Implicits: 0
+25 to Intelligence</Item>
        <Item id="2">Rarity: UNIQUE
Sacred Flame
Shrine Sceptre
Item Level: 84
Implicits: 0
Gain 55% of Damage as Extra Fire Damage</Item>
        <Item id="3">Rarity: UNIQUE
Alpha&apos;s Howl
Armoured Cap
Item Level: 80
Implicits: 0
+100 to Spirit</Item>
        <Item id="4">Rarity: UNIQUE
Melting Maelstrom
Ultimate Mana Flask
Item Level: 82
Implicits: 0
Deals Chaos Damage when used</Item>
        <Item id="5">Rarity: UNIQUE
Olroth&apos;s Resolve
Ultimate Life Flask
Item Level: 82
Implicits: 0
Gain Guard equal to Current Runic Ward for 10 seconds when Effect ends</Item>
        <Item id="6">Rarity: UNIQUE
Against the Darkness
Time-Lost Diamond
Item Level: 84
Implicits: 0
Notable Passive Skills in Radius also grant +12 to Spirit</Item>
        <ItemSet id="1">
          <Slot name="Weapon 2" itemId="1"/>
          <Slot name="Weapon 2 Swap" itemId="2"/>
          <Slot name="Helmet" itemId="3"/>
          <Slot name="Flask 1" itemId="4"/>
          <Slot name="Flask 2" itemId="5"/>
        </ItemSet>
      </Items>
      <Tree activeSpec="1">
        <Spec nodes="1,2">
          <Sockets>
            <Socket itemId="6" nodeId="100"/>
          </Sockets>
        </Spec>
      </Tree>
    </PathOfBuilding2>`;

    const audit = auditPobBuild(parsePobBuild(legacyAuditXml));
    const flags = (audit.migration_notes ?? []).map((n) => n.flag);
    expect(flags).toContain("removed_support_1_0");
    expect(flags).toContain("renamed_gem_1_0");
    expect(flags).toContain("renamed_unique_1_0");
    expect(flags).toContain("legacy_sacred_flame_1_0");
    expect(flags).toContain("legacy_alphas_howl_1_0");
    expect(flags).toContain("legacy_olroths_resolve_1_0");
    expect(flags).toContain("legacy_against_the_darkness_1_0");

    const reasons = (audit.migration_notes ?? []).map((n) => n.reason).join("\n");
    expect(reasons).toMatch(/Rapid Attacks III/i);
    expect(reasons).toMatch(/Shockburst Shards/i);
    expect(reasons).toMatch(/Projected Mirage/i);
    expect(reasons).toMatch(/Pledge of Absolution/i);

    const interactions = audit.gear_summary.notable_interactions.join("\n");
    expect(interactions).toMatch(/Sacred Flame/i);
    expect(interactions).toMatch(/Melting Maelstrom.*1 active/i);
    expect(interactions).toMatch(/Olroth's Resolve.*50%.*200%/i);

    expect(checkPoe2Copy(JSON.stringify(audit)).ok).toBe(true);
  });

  it("supports PoB2 v0.25.0 weaponSet=3 primary slots and 1.0.0 10-stack Withered cap", () => {
    const xml = `<PathOfBuilding2>
      <Build className="Mercenary" ascendClassName="Witchhunter" level="90" mainSocketGroup="1">
        <PlayerStat stat="CombinedDPS" value="250000"/>
        <PlayerStat stat="TotalEHP" value="30000"/>
        <PlayerStat stat="Life" value="2800"/>
        <PlayerStat stat="FireResist" value="75"/>
        <PlayerStat stat="ColdResist" value="75"/>
        <PlayerStat stat="LightningResist" value="75"/>
        <PlayerStat stat="ChaosResist" value="50"/>
      </Build>
      <Skills>
        <Skill slot="Weapon 1 Set 3" enabled="true" label="Cluster Trap">
          <Gem nameSpec="Cluster Trap" level="20" quality="20" enabled="true" skillId="ClusterTrap"/>
        </Skill>
      </Skills>
      <Items activeItemSet="1" weaponSet="3">
        <Item id="1">Rarity: RARE\nTrapper Blade\nKris\n</Item>
        <ItemSet id="1" weaponSet="3">
          <Slot name="Weapon 1" itemId="0"/>
          <Slot name="Weapon 2" itemId="0"/>
          <Slot name="Weapon 1 Set 3" itemId="1"/>
          <Slot name="Weapon 2 Set 3" itemId="0"/>
        </ItemSet>
      </Items>
      <Config activeConfigSet="1">
        <ConfigSet id="1">
          <Input name="enemyIsBoss" string="Pinnacle"/>
          <Input name="multiplierWitheredStackCount" number="15"/>
        </ConfigSet>
      </Config>
      <Tree activeSpec="1"><Spec nodes="1,2,3"/></Tree>
    </PathOfBuilding2>`;

    const parsed = parsePobBuild(xml);
    expect(parsed.activeWeaponSet).toBe(3);
    const set3Weapon = parsed.items.find((i) => i.slot === "Weapon 1 Set 3");
    expect(set3Weapon?.isSwap).toBe(false);

    const audit = auditPobBuild(parsed);
    expect(audit.gear_summary.active_weapon_set).toBe(3);
    expect(audit.inflation_flags.some((f) => f.flag === "unrealistic_numeric_config" && f.reason.includes("multiplierWitheredStackCount=15"))).toBe(true);
  });

  it("allows standard tiered supports across multiple skills on any ascendancy while enforcing same-skill uniqueness and 1-copy Lineage cap (issue #2)", () => {
    const titanXml = `<PathOfBuilding2>
      <Build className="Warrior" ascendClassName="Titan" level="90" mainSocketGroup="1">
        <PlayerStat stat="TotalDPS" value="250000"/>
      </Build>
      <Skills activeSkillSet="1">
        <Skill slot="Weapon 1" enabled="true" label="Perforate">
          <Gem nameSpec="Perforate" level="20" quality="20" enabled="true" skillId="Perforate"/>
          <Gem nameSpec="Concentrated Effect I" level="20" quality="20" enabled="true" skillId="SupportConcentratedEffect"/>
        </Skill>
        <Skill slot="Body Armour" enabled="true" label="Bloodied Blade">
          <Gem nameSpec="Bloodied Blade" level="20" quality="20" enabled="true" skillId="BloodiedBlade"/>
          <Gem nameSpec="Brutality I" level="20" quality="20" enabled="true" skillId="SupportBrutality"/>
          <Gem nameSpec="Greatwolf's Bane" level="20" quality="20" enabled="true" skillId="SupportGreatwolfsBane"/>
        </Skill>
      </Skills>
    </PathOfBuilding2>`;

    const sweep = rankSupportGems(parsePobBuild(titanXml), { top: 40 });
    expect(sweep.duplicate_supports_allowed).toBe(true);
    // Standard tiered support used in another skill group is legal on Titan
    const brutality = sweep.recommendations.find((r) => r.name === "Brutality");
    expect(brutality?.legal).toBe(true);
    expect(brutality?.blocked_reason).toBeUndefined();
    // Same-skill / same-family support ("Concentrated Effect I" in main skill) is excluded
    expect(sweep.recommendations.some((r) => r.name === "Concentrated Effect")).toBe(false);
    // Lineage Support used in another skill group is still blocked (1 copy per character)
    const greatwolf = sweep.recommendations.find((r) => r.name === "Greatwolf's Bane");
    expect(greatwolf?.legal).toBe(false);
    expect(greatwolf?.blocked_reason).toContain("Lineage Support limit");
  });

  it("supports multi-skill rankSupportGems({ skill_name }), Herald of Ice + Elemental Focus rule, granted skill Jeweller guard & Quiver +1 cap", () => {
    const bowBuildXml = `<PathOfBuilding2>
      <Build className="Ranger" ascendClassName="Deadeye" level="92" mainSocketGroup="1"/>
      <Items>
        <Item id="1">Rarity: RARE
Soul Quiver
Broadhead Quiver
Item Level: 82
Implicits: 0
+2 to Level of all Projectile Skills
35% increased Damage with Bow Skills
        </Item>
        <Slot name="Weapon 2" itemId="1"/>
      </Items>
      <Skills activeSkillSet="1">
        <Skill slot="Weapon 1" enabled="true" label="Ice Shot">
          <Gem nameSpec="Ice Shot" level="20" enabled="true" skillId="IceShot"/>
          <Gem nameSpec="Rapid Attacks II" level="20" enabled="true" skillId="SupportRapidAttacksTwo"/>
        </Skill>
        <Skill enabled="true" label="Snipe">
          <Gem nameSpec="Snipe" level="20" enabled="true" skillId="Snipe"/>
          <Gem nameSpec="Heavy Projectiles I" level="20" enabled="true" skillId="SupportHeavyProjectilesOne"/>
        </Skill>
        <Skill enabled="true" label="Herald of Ice">
          <Gem nameSpec="Herald of Ice" level="20" enabled="true" skillId="HeraldOfIce"/>
          <Gem nameSpec="Elemental Focus" level="20" enabled="true" skillId="SupportElementalFocus"/>
        </Skill>
        <Skill source="Tree:5817" enabled="true" label="Mirage Deadeye">
          <Gem nameSpec="Mirage Deadeye" level="20" enabled="true" skillId="MirageDeadeye"/>
          <Gem nameSpec="Elemental Armament I" level="20" enabled="true" skillId="SupportElementalArmamentOne"/>
        </Skill>
      </Skills>
    </PathOfBuilding2>`;

    const parsed = parsePobBuild(bowBuildXml);

    // 1. Snipe multi-skill audit recommends Window of Opportunity I/II and excludes already-socketed Heavy Projectiles family
    const snipeSweep = rankSupportGems(parsed, { skill_name: "Snipe", top: 20 });
    expect(snipeSweep.target_skill).toBe("Snipe");
    expect(snipeSweep.recommendations.some((r) => r.name === "Window of Opportunity I" && r.legal)).toBe(true);
    expect(snipeSweep.recommendations.some((r) => r.name === "Window of Opportunity II" && r.legal)).toBe(true);
    expect(snipeSweep.recommendations.some((r) => r.name === "Heavy Projectiles II")).toBe(false);

    // 2. Ice Shot recommends Fork, Ice Bite I/II, Freeze, Elemental Armament I/II (excludes Rapid Attacks family)
    const iceShotSweep = rankSupportGems(parsed, { skill_name: "Ice Shot", top: 60 });
    expect(iceShotSweep.recommendations.some((r) => r.name === "Fork" && r.legal)).toBe(true);
    expect(iceShotSweep.recommendations.some((r) => r.name === "Ice Bite II" && r.legal)).toBe(true);
    expect(iceShotSweep.recommendations.some((r) => r.name === "Freeze" && r.legal)).toBe(true);
    expect(iceShotSweep.recommendations.some((r) => r.name === "Elemental Armament II" && r.legal)).toBe(true);
    expect(iceShotSweep.recommendations.some((r) => r.name === "Rapid Attacks I")).toBe(false);

    // 3. Herald of Ice without Polcirkeln / Herald of Thunder emits mechanics_notes (cannot freeze) and NO warning
    const hoiSweep = rankSupportGems(parsed, { skill_name: "Herald of Ice", top: 40 });
    expect(hoiSweep.recommendations.some((r) => r.name === "Cold Attunement" && r.legal)).toBe(true);
    expect(hoiSweep.recommendations.some((r) => r.name === "Concentrated Area" && r.legal)).toBe(true);
    expect(hoiSweep.recommendations.some((r) => r.name === "Magnified Area II" && r.legal)).toBe(true);
    expect(hoiSweep.mechanics_notes?.some((n) => /never freeze/i.test(n))).toBe(true);
    expect(hoiSweep.warnings).toBeUndefined();

    // 4. Herald of Ice WITH Polcirkeln OR Herald of Thunder warns against Elemental Focus
    const polcirkelnXml = bowBuildXml
      .replace("</Items>", `<Item id="2">Rarity: UNIQUE\nPolcirkeln\nSapphire Ring\nItem Level: 75\nImplicits: 0\nEnemies Chilled by your Hits can be Shattered as though Frozen\n</Item>\n<Slot name="Ring 1" itemId="2"/>\n</Items>`);
    const hoiPolcirkeln = rankSupportGems(parsePobBuild(polcirkelnXml), { skill_name: "Herald of Ice", top: 20 });
    expect(hoiPolcirkeln.warnings?.some((w) => /Polcirkeln/i.test(w))).toBe(true);

    const polcirkelnAudit = auditPobBuild(parsePobBuild(polcirkelnXml));
    expect(polcirkelnAudit.bottlenecks.some((b) => /Herald of Ice has Elemental Focus/i.test(b.issue))).toBe(true);
    expect(polcirkelnAudit.migration_notes?.some((m) => m.flag === "legacy_quiver_proj_level_1_0")).toBe(true);

    // 5. Mirage Deadeye / Bow Shot granted skills NEVER emit Jeweller's Orb bottleneck or roadmap candidate
    const mirageSweep = rankSupportGems(parsed, { skill_name: "Mirage Deadeye" });
    expect(mirageSweep.is_granted_skill).toBe(true);
    expect(mirageSweep.mechanics_notes?.some((n) => /Jeweller's Orbs/i.test(n))).toBe(true);

    const grantedMainXml = `<PathOfBuilding2>
      <Build className="Ranger" ascendClassName="Deadeye" level="92" mainSocketGroup="1"/>
      <Skills activeSkillSet="1">
        <Skill source="Tree:5817" enabled="true" label="Mirage Deadeye">
          <Gem nameSpec="Mirage Deadeye" level="20" enabled="true" skillId="MirageDeadeye"/>
          <Gem nameSpec="Elemental Armament I" level="20" enabled="true" skillId="SupportElementalArmamentOne"/>
        </Skill>
      </Skills>
    </PathOfBuilding2>`;
    const grantedAudit = auditPobBuild(parsePobBuild(grantedMainXml));
    expect(grantedAudit.bottlenecks.some((b) => /Jeweller's Orb|only has \d+ active support/i.test(`${b.issue} ${b.fix}`))).toBe(false);
    expect(grantedAudit.gear_summary.notable_interactions.some((n) => /cannot take Jeweller's Orbs/i.test(n))).toBe(true);

    // 6. Unknown skill_name throws a clear error listing available skills
    expect(() => rankSupportGems(parsed, { skill_name: "Nonexistent Skill" })).toThrow(/Available active skills: Ice Shot, Snipe, Herald of Ice, Mirage Deadeye/);
  });
});
