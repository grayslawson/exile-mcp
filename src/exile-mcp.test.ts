import { describe, expect, it } from "vitest";
import {
  adviseMidCraft,
  auditPobBuild,
  comparePobBuilds,
  compilePoe2Regex,
  computeBossEv,
  computeCraftOdds,
  computeCraftPlan,
  computeIlvlSweetspot,
  createExileMcpMcpHandler,
  explainMechanic,
  parsePobBuild,
  parsePoe2Item,
  rankFarmingStrategies,
  rankSupportGems,
  scanCurrencyArbitrage,
  searchKnowledge,
  solveCraftSspMdp,
  solveResistAndAttrGaps,
  solveSpiritKnapsack,
  sspStateKey,
  type ModPoolSpec,
} from "./index.js";

const RING_POOL: ModPoolSpec = {
  itemClass: "Rings",
  maxPrefixes: 3,
  maxSuffixes: 3,
  tiers: [
    { id: "life_t3", group: "life", name: "Healthy", text: "+# to maximum Life", side: "prefix", ilvl: 10, weight: 1000, tier: 3 },
    { id: "life_t2", group: "life", name: "Vigorous", text: "+# to maximum Life", side: "prefix", ilvl: 44, weight: 1000, tier: 2 },
    { id: "life_t1", group: "life", name: "Virile", text: "+# to maximum Life", side: "prefix", ilvl: 68, weight: 1000, tier: 1 },
    { id: "mana_t1", group: "mana", name: "Sapphire", text: "+# to maximum Mana", side: "prefix", ilvl: 1, weight: 4000, tier: 1 },
    { id: "eva_high", group: "eva", name: "High Evasion", text: "+# to Evasion Rating", side: "prefix", ilvl: 75, weight: 5000, tier: 1 },
    { id: "fire_res_t2", group: "fire_res", name: "of the Furnace", text: "+#% to Fire Resistance", side: "suffix", ilvl: 20, weight: 1500, tier: 2 },
    { id: "fire_res_t1", group: "fire_res", name: "of the Volcano", text: "+#% to Fire Resistance", side: "suffix", ilvl: 60, weight: 1500, tier: 1 },
    { id: "cold_res_t1", group: "cold_res", name: "of the Glacier", text: "+#% to Cold Resistance", side: "suffix", ilvl: 1, weight: 6000, tier: 1 },
  ],
};

describe("exile-mcp", () => {
  it("parses raw PoE2 Ctrl+C rare item tooltips cleanly", () => {
    const raw = `Item Class: Rings
Rarity: Rare
Grim Coil
Breach Ring
--------
Item Level: 82
Quality: +20%
--------
+65 to maximum Life
+38% to Fire Resistance
+22 to Intelligence`;
    const parsed = parsePoe2Item(raw);
    expect(parsed.itemClass).toBe("Rings");
    expect(parsed.rarity).toBe("rare");
    expect(parsed.baseType).toBe("Breach Ring");
    expect(parsed.ilvl).toBe(82);
    expect(parsed.quality).toBe(20);
    expect(parsed.explicits).toHaveLength(3);
  });

  it("computes exact conditional mod-pool odds with Greater/Perfect floors and Sinistral Omen", () => {
    const plain = computeCraftOdds({ pool: RING_POOL, ilvl: 82, target: "T1 maximum Life", lever: "exalt" });
    const perfect = computeCraftOdds({ pool: RING_POOL, ilvl: 82, target: "T1 maximum Life", lever: "exalt_perfect" });
    const sinistral = computeCraftOdds({ pool: RING_POOL, ilvl: 82, target: "T1 maximum Life", lever: "exalt", omen: "sinistral_exaltation" });
    expect(plain.hitProbability).toBeCloseTo(1000 / 21000, 5);
    expect(perfect.minModLevel).toBe(50);
    expect(perfect.hitProbability).toBeGreaterThan(plain.hitProbability);
    expect(sinistral.hitProbability).toBeCloseTo(1000 / 12000, 5);
  });

  it("finds lower-ilvl sweetspot before high-ilvl dilution", () => {
    const sw = computeIlvlSweetspot({ pool: RING_POOL, targets: ["T1 maximum Life"], lever: "exalt", minIlvl: 65, maxIlvl: 82 });
    expect(sw.bestIlvl).toBe(68); // before ilvl 75 eva_high dilutes the pool!
    expect(sw.dilutionRatio).toBeGreaterThan(1.2);
  });

  it("produces deterministic MDP + Monte Carlo cost quantiles, live prices override, and recovery branches", () => {
    const plan = computeCraftPlan({
      pool: RING_POOL,
      ilvl: 82,
      targets: ["T1 maximum Life", "T1 Fire Resistance"],
      buy_exalted: 500,
      sims: 500,
      seed: 7,
    });
    expect(plan.solver).toBe("ssp_mdp");
    expect(plan.sunk_cost_restart_ex).toBe(plan.expected_cost_exalted);
    expect(plan.p10_exalted).toBeLessThanOrEqual(plan.p50_exalted);
    expect(plan.p50_exalted).toBeLessThanOrEqual(plan.p80_exalted);
    expect(plan.p80_exalted).toBeLessThanOrEqual(plan.p95_exalted);
    expect(["CRAFT", "BUY", "BORDERLINE"]).toContain(plan.trade_vs_craft);
    expect(plan.steps).toHaveLength(2);
    expect(plan.steps[0]?.recovery?.onHit).toContain("Proceed to step 2");
    expect(plan.steps[0]?.recovery?.onMiss).toContain("remaining EV");
    expect(plan.steps[0]?.recovery?.bailoutNote).toContain("ex");
    expect(plan.steps[1]?.recovery?.onHit).toContain("Item complete");

    const customPlan = computeCraftPlan({
      pool: RING_POOL,
      ilvl: 82,
      targets: ["T1 maximum Life"],
      buy_exalted: 500,
      prices: { base: 80, exalted: 5, greater_exalted: 120, omen_whittling: 210 },
      sims: 500,
      seed: 7,
    });
    expect(customPlan.prices_used?.baseEx).toBe(80);
    expect(customPlan.prices_used?.exaltEx).toBe(5);
    expect(customPlan.prices_used?.greaterExaltEx).toBe(120);
    expect(customPlan.prices_used?.whittlingEx).toBe(210);
    expect(customPlan.expected_cost_exalted).toBeGreaterThan(plan.p10_exalted);
  });

  it("solves exact SSP MDP with Bellman optimality, sunk-cost restart thresholds, and finished-item quantiles", () => {
    const ssp = solveCraftSspMdp({
      pool: RING_POOL,
      ilvl: 82,
      targets: ["T1 maximum Life", "T1 Fire Resistance"],
    })!;
    expect(ssp).not.toBeNull();
    expect(ssp.converged).toBe(true);
    expect(ssp.maxDelta).toBeLessThan(1e-3);

    // Bellman optimality: SSP EV must beat naive exalt-only sequential restart-on-miss EV
    const lifeOdds = computeCraftOdds({ pool: RING_POOL, ilvl: 82, target: "T1 maximum Life", lever: "exalt" });
    const fireOdds = computeCraftOdds({ pool: RING_POOL, ilvl: 82, target: "T1 Fire Resistance", lever: "exalt", existingGroups: ["life"] });
    const naiveRestartOnMissEv = (16 + 1) / (lifeOdds.hitProbability * fireOdds.hitProbability);
    expect(ssp.optimalEvEx).toBeLessThan(naiveRestartOnMissEv);

    // Sunk-cost restart triggers when slots fill with junk mods on a cheap base
    expect(ssp.restartStatesCount).toBeGreaterThan(0);
    const fullJunkPolicy = ssp.policy[sspStateKey(0, 3, 3)]!;
    expect(fullJunkPolicy.shouldRestart).toBe(true);
    expect(fullJunkPolicy.actionId).toBe("restart");

    // Expensive base flips full-slot policy from restart to Annul / Whittling / Chaos repair
    const expensiveBaseSsp = solveCraftSspMdp({
      pool: RING_POOL,
      ilvl: 82,
      targets: ["T1 maximum Life", "T1 Fire Resistance"],
      prices: { baseEx: 5000, alchemyEx: 1, annulEx: 35, whittlingEx: 150, chaosEx: 8 },
    })!;
    const partialHitFull = expensiveBaseSsp.policy[sspStateKey(1, 2, 3)]!;
    expect(partialHitFull.shouldRestart).toBe(false);
    expect(["whittling_chaos", "annul", "chaos", "chaos_greater", "chaos_perfect"]).toContain(partialHitFull.actionId);

    // Finished-item Monte Carlo quantiles satisfy monotonicity and mean closely tracks Bellman EV
    const plan = computeCraftPlan({
      pool: RING_POOL,
      ilvl: 82,
      targets: ["maximum Life", "Fire Resistance"],
      sims: 5000,
      seed: 101,
    });
    expect(plan.solver).toBe("ssp_mdp");
    expect(plan.p10_exalted).toBeLessThanOrEqual(plan.p50_exalted);
    expect(plan.p50_exalted).toBeLessThanOrEqual(plan.p80_exalted);
    expect(plan.p80_exalted).toBeLessThanOrEqual(plan.p95_exalted);
    // Right-skewed craft cost: expected EV sits comfortably within [p10, p95] and near median/mean
    expect(plan.expected_cost_exalted).toBeGreaterThanOrEqual(plan.p10_exalted);
    expect(plan.expected_cost_exalted).toBeLessThanOrEqual(plan.p95_exalted);

    // Verify policy rollout sample mean closely matches Bellman optimalEvEx
    const sspCheck = solveCraftSspMdp({
      pool: RING_POOL,
      ilvl: 82,
      targets: ["maximum Life", "Fire Resistance"],
    })!;
    expect(Math.abs(plan.expected_cost_exalted - sspCheck.optimalEvEx)).toBeLessThan(0.2);

    let seedState = 999;
    const nextRand = () => {
      seedState = (seedState + 0x6d2b79f5) >>> 0;
      let t = Math.imul(seedState ^ (seedState >>> 15), 1 | seedState);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
    let simTotal = 0;
    const simCount = 4000;
    for (let s = 0; s < simCount; s++) {
      let hm = 0;
      let jp = 0;
      let js = 0;
      let ue: 0 | 1 | 2 = 0;
      let rf: 0 | 1 = 0;
      let hd: 0 | 1 = 0;
      let fl: 0 | 1 = 0;
      let bhw: 0 | 1 = 0;
      let cost = sspCheck.restartCostEx;
      while (hm !== sspCheck.goalMask) {
        const entry = sspCheck.policy[sspStateKey(hm, jp, js, ue, rf, hd, fl, bhw)]!;
        cost += entry.costEx;
        const u = nextRand();
        let acc = 0;
        let tr = entry.transitions[entry.transitions.length - 1]!;
        for (const cand of entry.transitions) {
          acc += cand.prob;
          if (u <= acc) {
            tr = cand;
            break;
          }
        }
        hm = tr.hitMask;
        jp = tr.junkP;
        js = tr.junkS;
        ue = tr.usedEssence ?? 0;
        rf = tr.reforged ?? 0;
        hd = tr.hasDesecrated ?? 0;
        fl = tr.fracturedLocked ?? 0;
        bhw = tr.blockedHighWeight ?? 0;
      }
      simTotal += cost;
    }
    const simMean = simTotal / simCount;
    expect(Math.abs(simMean - sspCheck.optimalEvEx) / sspCheck.optimalEvEx).toBeLessThan(0.05);

    // 3-target solve works cleanly and unmatchable target falls back to heuristic
    const threeTargetPlan = computeCraftPlan({
      pool: RING_POOL,
      ilvl: 82,
      targets: ["T1 maximum Life", "T1 Fire Resistance", "Cold Resistance"],
      sims: 500,
      seed: 11,
    });
    expect(threeTargetPlan.solver).toBe("ssp_mdp");
    expect(threeTargetPlan.steps.length).toBeGreaterThanOrEqual(2);

    const fallbackPlan = computeCraftPlan({
      pool: RING_POOL,
      ilvl: 82,
      targets: ["Nonexistent Mod XYZ"],
      sims: 200,
    });
    expect(fallbackPlan.solver).toBe("heuristic");
  });

  it("advises mid-craft moves on a pasted rare item with open slots", () => {
    const advice = adviseMidCraft({
      item_text: "Item Class: Rings\nRarity: Rare\nTest Band\nBreach Ring\n--------\nItem Level: 82\n--------\n+70 to maximum Life",
      pool: RING_POOL,
      targets: ["maximum Life", "Fire Resistance"],
      buy_exalted: 300,
    });
    expect(advice.matched_targets).toEqual(["maximum Life"]);
    expect(advice.missing_targets).toEqual(["Fire Resistance"]);
    expect(advice.open_prefixes).toBe(2);
    expect(advice.open_suffixes).toBe(3);
    expect(advice.next_step_hit_prob).toBeGreaterThan(0);
  });

  it("compiles a <=50-char CI/ES Waystone regex with valid negation syntax and 0 false positives", () => {
    const r = compilePoe2Regex({ domain: "waystone", avoid_hazards: true, archetypes: ["es_ci"], max_chars: 50 });
    expect(r.regex.startsWith('"!')).toBe(true);
    expect(r.regex).not.toMatch(/!"/);
    expect(r.char_length).toBeLessThanOrEqual(50);
    expect(r.false_positives).toBe(0);
  });

  it("answers PoE2 1.0 anti-hallucination mechanics questions accurately", () => {
    const block = explainMechanic("block cap glancing blows deflection");
    expect(block.matched?.summary).toContain("50%");
    const craft = searchKnowledge("scouring alteration crafting bench");
    expect(craft.results[0]?.id).toBe("crafting-removed-levers-tiers");
  });

  it("serves tools cleanly over the standalone MCP JSON-RPC handler", async () => {
    const handle = createExileMcpMcpHandler({ resolvePool: () => RING_POOL });
    const init = await handle({ jsonrpc: "2.0", id: 1, method: "initialize" });
    expect((init?.result as { serverInfo: { name: string } }).serverInfo.name).toBe("exile-mcp");

    const list = await handle({ jsonrpc: "2.0", id: 2, method: "tools/list" });
    expect((list?.result as { tools: unknown[] }).tools.length).toBeGreaterThanOrEqual(8);

    const call = await handle({
      jsonrpc: "2.0",
      id: 3,
      method: "tools/call",
      params: { name: "poe2_regex", arguments: { domain: "waystone", avoid_hazards: true, archetypes: ["es_ci"], max_chars: 50 } },
    });
    const sc = (call?.result as { structuredContent: { regex: string; false_positives: number } }).structuredContent;
    expect(sc.regex.startsWith('"!')).toBe(true);
    expect(sc.regex).not.toMatch(/!"/);
    expect(sc.false_positives).toBe(0);
  });

  it("audits PoB2 XML for Pinnacle dewatering, solves Spirit 0/1 knapsack, Rune Tetris, and legal support sweep", () => {
    const sampleXml = `<PathOfBuilding>
      <Build className="Ranger" ascendClassName="Deadeye" level="92">
        <PlayerStat stat="FullDPS" value="2500000"/>
        <PlayerStat stat="TotalEHP" value="28000"/>
        <PlayerStat stat="Life" value="2400"/>
        <PlayerStat stat="EnergyShield" value="1800"/>
        <PlayerStat stat="Spirit" value="120"/>
        <PlayerStat stat="FireResist" value="62"/>
        <PlayerStat stat="ColdResist" value="75"/>
        <PlayerStat stat="LightningResist" value="68"/>
        <PlayerStat stat="ChaosResist" value="15"/>
      </Build>
      <Config><Input name="enemyIsBoss" string="None"/><Input name="conditionEnemyShocked" boolean="true"/><Input name="conditionShockEffect" number="50"/></Config>
      <Skills>
        <Skill enabled="true" label="Lightning Arrow">
          <Gem nameSpec="Lightning Arrow" level="20" enabled="true"/>
          <Gem nameSpec="Martial Tempo" skillId="SupportMartialTempo" level="20" enabled="true"/>
        </Skill>
        <Skill enabled="true" label="Barrage">
          <Gem nameSpec="Barrage" level="20" enabled="true"/>
          <Gem nameSpec="Primal Armament" skillId="SupportPrimalArmament" level="20" enabled="true"/>
        </Skill>
      </Skills>
    </PathOfBuilding>`;

    const build = parsePobBuild(sampleXml);
    expect(build.ascendancy).toBe("Deadeye");

    const audit = auditPobBuild(build);
    expect(audit.stats.dps_adjustment_method).toBe("pob_engine_required");
    expect(audit.stats.dewatered_dps).toBeNull();
    expect(audit.stats.pinnacle_boss_dps).toBeNull();
    expect(audit.inflation_flags.length).toBeGreaterThanOrEqual(2);
    expect(audit.bottlenecks.some((b) => b.issue.includes("Elemental Resistances"))).toBe(true);

    const spirit = solveSpiritKnapsack({ maxSpirit: 120, objective: "balanced" });
    expect(spirit.used_spirit).toBeLessThanOrEqual(120);
    expect(spirit.selected.length).toBeGreaterThanOrEqual(2);
    expect(spirit.next_breakpoint).not.toBeNull();

    const gaps = solveResistAndAttrGaps({ fireRes: 62, coldRes: 75, lightningRes: 68, chaosRes: 15, availableSockets: 8 });
    expect(gaps.sockets_used).toBeGreaterThan(0);
    expect(gaps.remaining_deficits.fire).toBe(0);

    const supports = rankSupportGems(build, { top: 40 });
    expect(supports.duplicate_supports_allowed).toBe(true);
    // PoE2 1.0 (since 0.3): standard tiered supports used in another skill group remain legal
    expect(supports.recommendations.some((r) => r.name === "Elemental Armament II" && r.legal)).toBe(true);

    const cmp = comparePobBuilds(build, build);
    expect(cmp.deltas.dps_pct).toBe(0);
  });

  it("scans Currency Exchange arbitrage spreads, Pinnacle Boss EV, and 1.0 farming strategies", () => {
    const arb = scanCurrencyArbitrage([
      { pair: "Divine/Exalt", base: "Divine Orb", quote: "Exalted Orb", bidEx: 280, askEx: 295, volume24h: 400, goldFeePerUnit: 300 },
    ]);
    expect(arb.opportunities[0]?.gold_fee_roundtrip).toBe(300 + Math.round(295 * 120));
    expect(arb.opportunities[0]?.profit_ex_per_10k_gold).toBeGreaterThan(3);

    const boss = computeBossEv();
    expect(boss.bosses.length).toBeGreaterThanOrEqual(4);

    const strat = rankFarmingStrategies({ stage: "league_start" });
    expect(strat.strategies[0]?.stage).toBe("league_start");
    expect(strat.strategies[0]?.id).toBe("trial-of-sekhemas-barya-zarokh");
    expect((strat.strategies[0]?.estDivPerHourHigh ?? 0)).toBeGreaterThanOrEqual(
      strat.strategies[1]?.estDivPerHourHigh ?? 0,
    );
  });

  it("handles 3-prefix rare, magic/normal branching, desecrated mods, rune/enchant exclusion, and T1-T2 odds", () => {
    const threePrefixRaw = `Item Class: Rings
Rarity: Rare
Gale Band
Breach Ring
--------
Item Level: 82
--------
+20% to Fire Resistance (enchant)
+12% to Cold Resistance (rune)
--------
+87 to maximum Life
+65 to maximum Mana
+140 to Evasion Rating`;
    const parsed3P = parsePoe2Item(threePrefixRaw);
    expect(parsed3P.explicits).toEqual(["+87 to maximum Life", "+65 to maximum Mana", "+140 to Evasion Rating"]);

    const advice3P = adviseMidCraft({
      item_text: threePrefixRaw,
      pool: RING_POOL,
      targets: ["maximum Life", "Fire Resistance"],
    });
    expect(advice3P.open_prefixes).toBe(0);
    expect(advice3P.open_suffixes).toBe(3);
    expect(advice3P.matched_targets).toEqual(["maximum Life"]);
    expect(advice3P.alternatives.some((a) => /Dextral Exaltation|Exalted Orb/i.test(a.action))).toBe(true);

    const desecratedRaw = `Item Class: Rings
Rarity: Rare
Abyss Loop
Breach Ring
--------
Item Level: 82
--------
+87 to maximum Life
+42% to Fire Resistance (desecrated)`;
    const adviceDes = adviseMidCraft({
      item_text: desecratedRaw,
      pool: RING_POOL,
      targets: ["Fire Resistance", "Cold Resistance"],
    });
    expect(adviceDes.open_prefixes).toBe(2);
    expect(adviceDes.open_suffixes).toBe(2);
    expect(adviceDes.matched_targets).toEqual(["Fire Resistance"]);

    const magicAdvice = adviseMidCraft({
      item_text: "Item Class: Rings\nRarity: Magic\nVirile Breach Ring\n--------\nItem Level: 82\n--------\n+87 to maximum Life",
      pool: RING_POOL,
      targets: ["maximum Life", "Fire Resistance"],
    });
    expect(magicAdvice.open_prefixes).toBe(0);
    expect(magicAdvice.open_suffixes).toBe(1);
    expect(magicAdvice.alternatives.some((a) => /Augmentation/i.test(a.action))).toBe(true);
    expect(magicAdvice.alternatives.some((a) => /Regal/i.test(a.action))).toBe(true);
    expect(magicAdvice.alternatives.some((a) => /Essence/i.test(a.action))).toBe(true);

    const normalAdvice = adviseMidCraft({
      item_text: "Item Class: Rings\nRarity: Normal\nBreach Ring\n--------\nItem Level: 82",
      pool: RING_POOL,
      targets: ["maximum Life"],
    });
    expect(normalAdvice.alternatives.some((a) => /Transmutation/i.test(a.action))).toBe(true);
    expect(normalAdvice.alternatives.some((a) => /Alchemy/i.test(a.action))).toBe(true);

    const t12 = computeCraftOdds({ pool: RING_POOL, ilvl: 82, target: "T1-T2 maximum Life", lever: "exalt" });
    expect(t12.matchedTiers.map((t) => t.id)).toEqual(["life_t2", "life_t1"]);
    expect(t12.matchedTiers[0]?.group).toBe("life");
    expect(t12.hitProbability).toBeCloseTo(2000 / 21000, 5);

    const greaterEx = computeCraftOdds({ pool: RING_POOL, ilvl: 82, target: "T1-T2 maximum Life", lever: "exalt", omen: "greater_exaltation" });
    expect(greaterEx.hitProbability).toBeGreaterThan(t12.hitProbability);
    expect(greaterEx.hitProbability).toBeLessThanOrEqual(1);
  });

  it("matches numeric mod lines against tier.ranges, respects activeItemSet/activeSpec, block>=50, spirit cap, and sweetspot totalW", () => {
    const rangedPool: ModPoolSpec = {
      itemClass: "Rings",
      maxPrefixes: 3,
      maxSuffixes: 3,
      tiers: [
        { id: "life_t2", group: "life", name: "Vigorous", text: "+# to maximum Life", side: "prefix", ilvl: 44, weight: 1000, tier: 2, ranges: [{ text: "+# to maximum Life", min: 60, max: 79 }] },
        { id: "life_t1", group: "life", name: "Virile", text: "+# to maximum Life", side: "prefix", ilvl: 68, weight: 1000, tier: 1, ranges: [{ text: "+# to maximum Life", min: 80, max: 89 }] },
        { id: "fire_t1", group: "fire_res", name: "of the Volcano", text: "+#% to Fire Resistance", side: "suffix", ilvl: 60, weight: 1500, tier: 1 },
      ],
    };
    const advice = adviseMidCraft({
      item_text: "Item Class: Rings\nRarity: Rare\nTest\nGold Ring\n--------\nItem Level: 82\n--------\n+87 to maximum Life",
      pool: rangedPool,
      targets: ["maximum Life", "Fire Resistance"],
    });
    expect(advice.open_prefixes).toBe(2);

    const sw = computeIlvlSweetspot({ pool: RING_POOL, targets: ["T1 maximum Life", "T1 Fire Resistance"], minIlvl: 75, maxIlvl: 82 });
    expect(sw.curve[0]?.totalPoolWeight).toBe(21000);

    const multiSetXml = `<PathOfBuilding2>
      <Build className="Warrior" ascendClassName="Titan" level="90">
        <PlayerStat stat="BlockChance" value="50"/>
        <PlayerStat stat="FireResist" value="75"/>
        <PlayerStat stat="ColdResist" value="75"/>
        <PlayerStat stat="LightningResist" value="75"/>
        <PlayerStat stat="ChaosResist" value="75"/>
      </Build>
      <Items activeItemSet="2">
        <Item id="1">Rarity: Rare\nOld Ring\nGold Ring</Item>
        <Item id="2">Rarity: Rare\nActive Ring\nBreach Ring</Item>
        <ItemSet id="1"><Slot name="Ring 1" itemId="1"/></ItemSet>
        <ItemSet id="2"><Slot name="Ring 1" itemId="2"/></ItemSet>
      </Items>
      <Tree activeSpec="2">
        <Spec nodes="10,20"/>
        <Spec nodes="30,40,50"/>
      </Tree>
    </PathOfBuilding2>`;
    const parsed = parsePobBuild(multiSetXml);
    expect(parsed.items).toHaveLength(1);
    expect(parsed.items[0]?.name).toBe("Active Ring");
    expect(parsed.passiveNodeIds).toEqual([30, 40, 50]);

    const audit = auditPobBuild(parsed);
    // Cleanly sitting at the 50% default Block cap must NOT emit a false-positive over-cap warning.
    expect(audit.bottlenecks.some((b) => b.issue.includes("over-capped"))).toBe(false);

    const overcappedBlockParsed = parsePobBuild(
      multiSetXml.replace('stat="BlockChance" value="50"', 'stat="BlockChance" value="55"'),
    );
    const overcappedAudit = auditPobBuild(overcappedBlockParsed);
    expect(overcappedAudit.bottlenecks.some((b) => b.issue.includes("Block Chance is over-capped"))).toBe(true);

    const spirit = solveSpiritKnapsack({ maxSpirit: 999999 });
    expect(spirit.max_spirit).toBe(2000);
  });
});

describe("parsePobBuild main skill", () => {
  it("uses Build mainSocketGroup within the active SkillSet, not the first group", () => {
    const xml = `<PathOfBuilding2>
      <Build className="Witch" ascendClassName="Blood Mage" level="100" mainSocketGroup="3"></Build>
      <Skills activeSkillSet="2">
        <SkillSet id="1">
          <Skill enabled="true"><Gem nameSpec="Fireball" level="20" enabled="true"/></Skill>
        </SkillSet>
        <SkillSet id="2">
          <Skill enabled="true">
            <Gem nameSpec="Spear Stab" level="20" enabled="true"/>
            <Gem nameSpec="Rapid Attacks I" skillId="SupportRapidAttacks" level="20" enabled="true"/>
          </Skill>
          <Skill enabled="true"><Gem nameSpec="Shattering Spite" level="20" enabled="true"/></Skill>
          <Skill enabled="true">
            <Gem nameSpec="Shattering Spite" level="20" enabled="true"/>
            <Gem nameSpec="Concoct II" skillId="SupportConcoct" level="20" enabled="true"/>
            <Gem nameSpec="Deep Cuts II" skillId="SupportDeepCuts" level="20" enabled="true"/>
            <Gem nameSpec="Rageforged II" skillId="SupportRageforged" level="20" enabled="true"/>
            <Gem nameSpec="Elemental Armament II" skillId="SupportElementalArmament" level="20" enabled="true"/>
            <Gem nameSpec="Rigwald's Ferocity" skillId="SupportRigwaldsFerocity" level="20" enabled="true"/>
          </Skill>
        </SkillSet>
      </Skills>
    </PathOfBuilding2>`;
    const build = parsePobBuild(xml);
    expect(build.mainSkill).toBe("Shattering Spite");
    expect(build.mainSkillGroup).toBe(2);
    expect(build.skillGroups).toHaveLength(3);
    expect(auditPobBuild(build).bottlenecks.some((b) => b.issue.includes("support gems"))).toBe(false);
  });

  it("falls back to the first enabled active skill without mainSocketGroup", () => {
    const build = parsePobBuild(`<PathOfBuilding2><Build className="Ranger" level="90"></Build><Skills>
      <Skill enabled="false"><Gem nameSpec="Barrage" level="20" enabled="true"/></Skill>
      <Skill enabled="true"><Gem nameSpec="Lightning Arrow" level="20" enabled="true"/></Skill>
    </Skills></PathOfBuilding2>`);
    expect(build.mainSkill).toBe("Lightning Arrow");
    expect(build.mainSkillGroup).toBe(1);
  });
});
