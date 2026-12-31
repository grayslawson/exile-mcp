import { describe, expect, it } from "vitest";
import { checkPoe2Copy } from "../knowledge/glossary.js";
import { auditPobBuild } from "./audit.js";
import { parsePobBuild, type PobItemSlot } from "./parser.js";
import {
  buildCraftAndFinishCandidates,
  estimateBudgetFitProb,
  extractRoadmapBaseline,
  planBudgetTiers,
  planBuildRoadmap,
  solveJointUpgrades,
  synthesizeBuildUpgradeCandidates,
  type BuildBaseline,
  type SlotCandidate,
} from "./roadmap.js";
import { inferSpiritArchetype, solveSpiritKnapsack } from "./spirit.js";

describe("roadmap attribute/rarity constraints and Flux resistance swaps", () => {
  it("tracks deltaStr/Dex/Int/Rarity/MoveSpeed and enforces minRarity/minDex in solveJointUpgrades", () => {
    const baseline: BuildBaseline = {
      fireRes: 75,
      coldRes: 75,
      lightningRes: 75,
      chaosRes: 50,
      dps: 300_000,
      ehp: 25_000,
      str: 60,
      dex: 150,
      int: 100,
      rarity: 35,
      moveSpeed: 25,
    };

    const candidates: SlotCandidate[] = [
      {
        id: "helm-no-dex",
        slot: "Helmet",
        label: "High DPS Helm (-10 Dex, +0 Rarity)",
        source: "trade",
        costDiv: 2,
        deltaDpsPct: 22,
        deltaEhpPct: 5,
        deltaDex: -10,
        deltaRarity: 0,
      },
      {
        id: "helm-with-rarity",
        slot: "Helmet",
        label: "Rarity + Dex Helm (+5 Dex, +25 Rarity)",
        source: "trade",
        costDiv: 2,
        deltaDpsPct: 16,
        deltaEhpPct: 5,
        deltaDex: 5,
        deltaRarity: 25,
        deltaMoveSpeed: 5,
      },
      {
        id: "ring-attrs",
        slot: "Ring 1",
        label: "Attr Ring (+20 Str, +15 Dex, +10 Int)",
        source: "trade",
        costDiv: 1,
        deltaDpsPct: 4,
        deltaEhpPct: 2,
        deltaStr: 20,
        deltaDex: 15,
        deltaInt: 10,
      },
    ];

    const bundles = solveJointUpgrades(baseline, candidates, {
      maxBudgetDiv: 4,
      eleCap: 75,
      minDex: 147,
      minStr: 75,
      minInt: 105,
      minRarity: 55,
    });

    expect(bundles.length).toBeGreaterThan(0);
    const best = bundles[0]!;
    expect(best.capsFixed).toBe(true);
    expect(best.resultingStats?.str).toBeGreaterThanOrEqual(75);
    expect(best.resultingStats?.dex).toBeGreaterThanOrEqual(147);
    expect(best.resultingStats?.int).toBeGreaterThanOrEqual(105);
    expect(best.resultingStats?.rarity).toBeGreaterThanOrEqual(55);
    expect(best.candidates.some((c) => c.id === "helm-with-rarity")).toBe(true);
    expect(best.candidates.some((c) => c.id === "ring-attrs")).toBe(true);
  });

  it("pairs a killer Helmet that drops Fire Res with a cheap Blazing Flux swap when Cold Res is overcapped", () => {
    const baseline: BuildBaseline = {
      fireRes: 75,
      fireResOvercap: 0,
      coldRes: 75,
      coldResOvercap: 35,
      lightningRes: 75,
      lightningResOvercap: 5,
      chaosRes: 60,
      dps: 400_000,
      ehp: 30_000,
    };

    const candidates: SlotCandidate[] = [
      {
        id: "killer-helm",
        slot: "Helmet",
        label: "Killer ES/Crit Helmet (-25 Fire Res)",
        source: "trade",
        costDiv: 3,
        deltaDpsPct: 25,
        deltaEhpPct: 12,
        deltaFireRes: -25,
      },
    ];

    const bundles = solveJointUpgrades(baseline, candidates, {
      maxBudgetDiv: 5,
      eleCap: 75,
    });

    expect(bundles.length).toBeGreaterThan(0);
    const best = bundles[0]!;
    expect(best.capsFixed).toBe(true);
    expect(best.resultingRes.fire).toBeGreaterThanOrEqual(75);
    expect(best.resultingRes.cold).toBeGreaterThanOrEqual(75);
    expect(best.resultingRes.lightning).toBeGreaterThanOrEqual(75);
    expect(best.candidates.some((c) => c.id === "killer-helm")).toBe(true);
    const flux = best.candidates.find((c) => c.id.startsWith("flux-fire-"));
    expect(flux).toBeDefined();
    expect(flux?.label).toContain("Blazing Flux");
    expect(flux?.costDiv).toBe(0.02);
  });

  it("exposes uncapped and overcap resistances in auditPobBuild and extractRoadmapBaseline", () => {
    const xml = `<PathOfBuilding2>
      <Build className="Ranger" ascendClassName="Deadeye" level="92"/>
      <PlayerStat stat="CombinedDPS" value="350000"/>
      <PlayerStat stat="TotalEHP" value="28000"/>
      <PlayerStat stat="FireResist" value="75"/>
      <PlayerStat stat="FireResistOverCap" value="28"/>
      <PlayerStat stat="ColdResist" value="75"/>
      <PlayerStat stat="ColdResistOverCap" value="14"/>
      <PlayerStat stat="LightningResist" value="72"/>
      <PlayerStat stat="LightningResistOverCap" value="0"/>
      <PlayerStat stat="ChaosResist" value="55"/>
    </PathOfBuilding2>`;

    const parsed = parsePobBuild(xml);
    const audit = auditPobBuild(parsed);
    expect(audit.stats.fire_res).toBe(75);
    expect(audit.stats.fire_res_overcap).toBe(28);
    expect(audit.stats.fire_res_uncapped).toBe(103);
    expect(audit.stats.cold_res_overcap).toBe(14);
    expect(audit.stats.cold_res_uncapped).toBe(89);
    expect(audit.stats.lightning_res_overcap).toBe(0);
    expect(audit.stats.lightning_res_uncapped).toBe(72);

    const baseline = extractRoadmapBaseline(parsed);
    expect(baseline.fireResOvercap).toBe(28);
    expect(baseline.coldResOvercap).toBe(14);
    expect(baseline.lightningResOvercap).toBeUndefined();

    const msBuild = parsePobBuild(`<PathOfBuilding2>
      <Build className="Ranger" ascendClassName="Deadeye" level="92"/>
      <PlayerStat stat="EffectiveMovementSpeedMod" value="1.406"/>
    </PathOfBuilding2>`);
    expect(extractRoadmapBaseline(msBuild).moveSpeed).toBe(141);
  });

  it("ranks bundles using mf_rarity and mapping goal presets when provided while staying backwards-compatible", () => {
    const baseline: BuildBaseline = {
      fireRes: 75,
      coldRes: 75,
      lightningRes: 75,
      chaosRes: 50,
      dps: 300_000,
      ehp: 25_000,
      rarity: 20,
      moveSpeed: 20,
    };

    const candidates: SlotCandidate[] = [
      {
        id: "boots-dps",
        slot: "Boots",
        label: "DPS Boots (+10% DPS, +5% EHP)",
        source: "trade",
        costDiv: 2,
        deltaDpsPct: 10,
        deltaEhpPct: 5,
        deltaMoveSpeed: 0,
        deltaRarity: 0,
      },
      {
        id: "boots-zoom-mf",
        slot: "Boots",
        label: "Zoom MF Boots (+2% DPS, +2% EHP, +25% Move Speed, +20% Rarity)",
        source: "trade",
        costDiv: 2,
        deltaDpsPct: 2,
        deltaEhpPct: 2,
        deltaMoveSpeed: 25,
        deltaRarity: 20,
      },
    ];

    // Default (omitted goal): pure DPS + 0.5 * EHP -> boots-dps wins (12.5 vs 3.0)
    const defaultBundles = solveJointUpgrades(baseline, candidates, { maxBudgetDiv: 2, eleCap: 75 });
    expect(defaultBundles[0]!.candidates[0]!.id).toBe("boots-dps");

    // Mapping & MF presets: boots-zoom-mf wins
    const mappingBundles = solveJointUpgrades(baseline, candidates, {
      maxBudgetDiv: 2,
      eleCap: 75,
      goal: "mapping",
    });
    expect(mappingBundles[0]!.candidates[0]!.id).toBe("boots-zoom-mf");

    const mfBundles = solveJointUpgrades(baseline, candidates, {
      maxBudgetDiv: 2,
      eleCap: 75,
      goal: "mf_rarity",
    });
    expect(mfBundles[0]!.candidates[0]!.id).toBe("boots-zoom-mf");
  });

  it("throws a clear error from resolveObjectiveWeights on unknown goal presets", async () => {
    const { resolveObjectiveWeights } = await import("./roadmap.js");
    expect(() => resolveObjectiveWeights("defence" as never)).toThrow(/Unknown upgrade goal "defence".*balanced, bossing, mapping, mf_rarity/);
  });

  it("computes real computeCraftPlan EV and adviseMidCraft finish candidates via buildCraftAndFinishCandidates", () => {
    const openRareRing: PobItemSlot = {
      slot: "Ring 1",
      name: "Viper Loop",
      base: "Prismatic Ring",
      rarity: "rare",
      ilvl: 82,
      implicits: [],
      explicits: ["+70 to maximum Life", "+30% to Fire Resistance"],
      raw: `Rarity: RARE
Viper Loop
Prismatic Ring
Item Level: 82
Implicits: 0
+70 to maximum Life
+30% to Fire Resistance`,
    };

    const res266 = buildCraftAndFinishCandidates(
      "Ring 1",
      openRareRing,
      ["maximum Life", "Chaos Resistance"],
      { exPerDiv: 266, buyDiv: 10 },
    );
    expect(res266.craft_from_scratch).not.toBeNull();
    expect(res266.craft_from_scratch!.expected_cost_div).toBeGreaterThan(0);
    expect(res266.craft_from_scratch!.p80_div).toBeGreaterThanOrEqual(res266.craft_from_scratch!.p50_div);
    expect(["low", "medium", "high"]).toContain(res266.craft_from_scratch!.variance_badge);
    expect(res266.finish_current).not.toBeNull();
    expect(res266.finish_current!.open_prefixes + res266.finish_current!.open_suffixes).toBeGreaterThan(0);
    expect(res266.finish_current!.step.length).toBeGreaterThan(0);

    // Changing exPerDiv scales EV cleanly in div terms
    const res133 = buildCraftAndFinishCandidates(
      "Ring 1",
      openRareRing,
      ["maximum Life", "Chaos Resistance"],
      { exPerDiv: 133, buyDiv: 10 },
    );
    expect(res133.craft_from_scratch!.expected_cost_div).toBeCloseTo(
      res266.craft_from_scratch!.expected_cost_div * 2,
      1,
    );
    expect(checkPoe2Copy(JSON.stringify(res266)).ok).toBe(true);
  });

  it("synthesizes off-hand Weapon 2 candidates for Giant's Blood builds wielding a 2H Mace", () => {
    const gbXml = `<PathOfBuilding2>
      <Build className="Warrior" ascendClassName="Titan" level="90"/>
      <Tree activeSpec="1">
        <Spec treeVersion="1_0" classId="1" ascendClassId="2" nodes="32349"/>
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
    const cands = synthesizeBuildUpgradeCandidates(parsePobBuild(gbXml));
    const offhand = cands.find((c) => c.slot === "Weapon 2");
    expect(offhand).toBeDefined();
    expect(offhand?.notes).toMatch(/Giant's Blood/i);
    expect(offhand?.notes).toMatch(/triple/i);
  });

  it("breaks equal-value Spirit knapsack ties toward less Spirit spent, reports spirit_deficit, skips 0-value breakpoints, and classifies minion skills", () => {
    const res = solveSpiritKnapsack({
      maxSpirit: 60,
      objective: "dps",
      skills: [
        { name: "Heavy Zero Gain", cost: 60, dpsValue: 30, ehpValue: 0 },
        { name: "Light Same Gain", cost: 30, dpsValue: 30, ehpValue: 0 },
        { name: "Zero Value Filler", cost: 10, dpsValue: 0, ehpValue: 0 },
      ],
    });
    expect(res.selected.map((s) => s.name)).toEqual(["Light Same Gain"]);
    expect(res.used_spirit).toBe(30);
    expect(res.free_spirit).toBe(30);
    // 0-value skill must never be recommended as next_breakpoint
    expect(res.next_breakpoint?.skill).toBe("Heavy Zero Gain");

    const overReservedXml = `<PathOfBuilding2>
      <Build className="Witch" ascendClassName="Blood Mage" level="90">
        <PlayerStat stat="Spirit" value="100"/>
        <PlayerStat stat="SpiritUnreserved" value="-20"/>
      </Build>
      <Skills>
        <Skill enabled="true">
          <Gem nameSpec="Raise Zombie" level="20" enabled="true"/>
        </Skill>
      </Skills>
    </PathOfBuilding2>`;
    const overBuild = parsePobBuild(overReservedXml);
    expect(inferSpiritArchetype(overBuild)).toBe("minion");
    const overRes = solveSpiritKnapsack({ build: overBuild });
    expect(overRes.spirit_deficit).toBe(20);
    expect(overRes.currently_free_spirit).toBe(0);
  });

  it("computes deterministic seeded log-normal budgetFitProb and attaches conservative p90 cost + warnings", () => {
    const pureBuys = [
      { source: "trade" as const, costDiv: 3 },
      { source: "trade" as const, costDiv: 2 },
    ];
    expect(estimateBudgetFitProb(pureBuys, 5)).toBe(1);
    expect(estimateBudgetFitProb(pureBuys, 4.99)).toBe(0);

    const mixed = [
      { source: "trade" as const, costDiv: 2 },
      { source: "craft" as const, costDiv: 8, p50Div: 6, p90Div: 14 },
    ];
    const p1 = estimateBudgetFitProb(mixed, 8, 10_000);
    const p2 = estimateBudgetFitProb(mixed, 8, 10_000);
    expect(p1).toBe(p2);
    expect(p1).toBeGreaterThan(0.3);
    expect(p1).toBeLessThan(0.7);
    expect(estimateBudgetFitProb(mixed, 20, 10_000)).toBeGreaterThan(0.95);

    const highVar = [
      { source: "craft" as const, costDiv: 10, varianceBadge: "high" as const },
    ];
    // For mean-preserving log-normal (mean=10, sigma=0.85), median = 10 * exp(-0.5 * 0.85^2) ≈ 6.97
    expect(estimateBudgetFitProb(highVar, 6, 10_000)).toBeLessThan(0.5);
    expect(estimateBudgetFitProb(highVar, 10, 10_000)).toBeGreaterThan(0.6);

    // Attach budgetFitProb and conservativeCostDiv on BudgetTierPlan / JointUpgradeBundle and warn when < 0.5
    const baseline: BuildBaseline = {
      fireRes: 75,
      coldRes: 75,
      lightningRes: 75,
      chaosRes: 60,
      dps: 300_000,
      ehp: 25_000,
    };
    const candidates: SlotCandidate[] = [
      {
        id: "craft-weapon",
        slot: "Weapon 1",
        label: "High-variance craft bow",
        source: "craft",
        costDiv: 9.8,
        p50Div: 11,
        p90Div: 20,
        deltaDpsPct: 30,
        deltaEhpPct: 0,
      },
    ];
    const tiers = planBudgetTiers(baseline, candidates);
    const pinnacle = tiers.find((t) => t.id === "pinnacle")!;
    expect(pinnacle.bestBundle?.budgetFitProb).toBeDefined();
    expect(pinnacle.bestBundle?.budgetFitProb).toBeLessThan(0.5);
    expect(pinnacle.budgetFitProb).toBe(pinnacle.bestBundle?.budgetFitProb);
    expect(pinnacle.conservativeCostDiv).toBeGreaterThan(pinnacle.maxBudgetDiv);

    const build = parsePobBuild(`<PathOfBuilding2>
      <Build className="Ranger" ascendClassName="Deadeye" level="90"/>
      <PlayerStat stat="CombinedDPS" value="300000"/>
      <PlayerStat stat="TotalEHP" value="25000"/>
      <PlayerStat stat="FireResist" value="75"/>
      <PlayerStat stat="ColdResist" value="75"/>
      <PlayerStat stat="LightningResist" value="75"/>
      <PlayerStat stat="ChaosResist" value="60"/>
    </PathOfBuilding2>`);
    const roadmap = planBuildRoadmap(build, { candidates, budgetDiv: 10 });
    expect(roadmap.customBudgetPlan?.budgetFitProb).toBeLessThan(0.5);
    expect(roadmap.customBudgetPlan?.conservativeCostDiv).toBeGreaterThan(10);
    expect(roadmap.notes.some((n) => /Low budget fit probability/i.test(n))).toBe(true);
  });

  it("evaluates cumulative resist, attribute, and Spirit constraints across multi-slot bundles in planBuildRoadmap", () => {
    const build = parsePobBuild(`<PathOfBuilding2>
      <Build className="Ranger" ascendClassName="Deadeye" level="92"/>
      <Items activeItemSet="1">
        <Item id="1">Rarity: RARE
Open Boots
Sekhema Sandals
Sockets: S S
Implicits: 0
+10% to Fire Resistance</Item>
        <ItemSet id="1">
          <Slot name="Boots" itemId="1"/>
        </ItemSet>
      </Items>
      <PlayerStat stat="CombinedDPS" value="300000"/>
      <PlayerStat stat="TotalEHP" value="25000"/>
      <PlayerStat stat="Life" value="3000"/>
      <PlayerStat stat="FireResist" value="75"/>
      <PlayerStat stat="FireResistOverCap" value="0"/>
      <PlayerStat stat="ColdResist" value="75"/>
      <PlayerStat stat="ColdResistOverCap" value="0"/>
      <PlayerStat stat="LightningResist" value="75"/>
      <PlayerStat stat="LightningResistOverCap" value="0"/>
      <PlayerStat stat="ChaosResist" value="75"/>
      <PlayerStat stat="Spirit" value="100"/>
      <PlayerStat stat="SpiritUnreserved" value="0"/>
    </PathOfBuilding2>`);

    const candidates: SlotCandidate[] = [
      {
        id: "ring-lose-cold",
        slot: "Ring 1",
        label: "DPS Ring (-20 Cold Res)",
        source: "trade",
        costDiv: 1,
        deltaDpsPct: 18,
        deltaEhpPct: 0,
        deltaColdRes: -20,
      },
      {
        id: "helm-gain-cold",
        slot: "Helmet",
        label: "Cold Res Helm (+22 Cold Res)",
        source: "trade",
        costDiv: 1,
        deltaDpsPct: 5,
        deltaEhpPct: 5,
        deltaColdRes: 22,
      },
    ];

    const roadmap = planBuildRoadmap(build, { candidates, budgetDiv: 2 });
    const ringCand = roadmap.candidates.find((c) => c.id === "ring-lose-cold")!;
    expect(ringCand.constraintVerdict).toBe("FIXABLE_WITH_RUNES");
    expect(ringCand.runeCompensation).toBe("BREAKS Cold Res (-20% below cap); fixable with 2x Glacial Rune");

    const bestBundle = roadmap.customBudgetPlan?.bestBundle;
    expect(bestBundle).not.toBeNull();
    expect(bestBundle?.candidates.map((c) => c.id)).toEqual(expect.arrayContaining(["ring-lose-cold", "helm-gain-cold"]));
    expect(bestBundle?.constraintVerdict).toBe("SAFE");
    expect(bestBundle?.runeCompensation).toBeUndefined();
  });

  it("locks Unset Ring base on Kalandra mirrored slot and warns about tight Int headroom on CI ES upgrades", () => {
    const build = parsePobBuild(`<PathOfBuilding2>
      <Build className="Witch" ascendClassName="Lich" level="92" mainSocketGroup="1"/>
      <Items activeItemSet="1">
        <Item id="1">Rarity: UNIQUE
Kalandra's Touch
Ring
Implicits: 0</Item>
        <Item id="2">Rarity: RARE
Socket Ring
Unset Ring
Item Level: 82
Implicits: 1
Grants 1 additional Skill Slot
+50 to maximum Energy Shield</Item>
        <ItemSet id="1">
          <Slot name="Ring 1" itemId="1"/>
          <Slot name="Ring 2" itemId="2"/>
        </ItemSet>
      </Items>
      <PlayerStat stat="CombinedDPS" value="400000"/>
      <PlayerStat stat="TotalEHP" value="25000"/>
      <PlayerStat stat="Life" value="1"/>
      <PlayerStat stat="EnergyShield" value="3500"/>
      <PlayerStat stat="Int" value="110"/>
      <PlayerStat stat="ReqInt" value="100"/>
      <PlayerStat stat="FireResist" value="75"/>
      <PlayerStat stat="ColdResist" value="75"/>
      <PlayerStat stat="LightningResist" value="75"/>
      <PlayerStat stat="ChaosResist" value="100"/>
    </PathOfBuilding2>`);

    const roadmap = planBuildRoadmap(build, { budgetDiv: 5 });
    const ringCands = roadmap.candidates.filter((c) => c.slot === "Ring 2");
    expect(ringCands.length).toBeGreaterThan(0);
    expect(ringCands.every((c) => /Unset Ring/i.test(`${c.label} ${c.notes ?? ""}`))).toBe(true);

    const esBody = roadmap.candidates.find((c) => c.id === "ci-es-body-early");
    expect(esBody?.notes).toMatch(/Tight Int headroom.*Int/i);
  });
});
