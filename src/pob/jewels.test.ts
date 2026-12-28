import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { runRealQuestionEval } from "../eval/real.js";
import * as engine from "./engine.js";
import { resolveEngine } from "./engine.js";
import {
  isBurstOrNonAsScalingSkill,
  isSinisterJewelSocket,
  POE2_1_0_JEWEL_RULES,
  recommendJewels,
} from "./jewels.js";

describe("recommendJewels", () => {
  it("recommends Ice Shot Deadeye jewels with resolved Trade2 option stats in archetype mode", async () => {
    const res = await recommendJewels({
      ascendancy: "Deadeye",
      skill: "Ice Shot",
      execute: false,
      live_prices: false,
    });

    expect(res.calculation).toBe("archetype_scored");
    expect(res.build.className).toBe("Ranger");
    expect(res.build.ascendancy).toBe("Deadeye");
    expect(res.build.mainSkill).toBe("Ice Shot");
    expect(res.build.damage_focus).toContain("cold");
    expect(res.build.damage_focus).toContain("attack");
    expect(res.poe2_1_0_rules).toEqual([...POE2_1_0_JEWEL_RULES]);

    const names = res.recommendations.map((r) => r.name);
    expect(names).toContain("Prism of Belief");
    expect(names).toContain("Heart of the Well");
    expect(names.some((n) => n.includes("Rare Emerald"))).toBe(true);

    const prism = res.recommendations.find((r) => r.id === "prism-of-belief");
    expect(prism?.target_mods[0]).toBe("+2 to Level of all Ice Shot Skills");
    expect(prism?.unresolved_trade_stats).toEqual([]);
    expect(prism?.trade_url).toMatch(/^https:\/\/www\.pathofexile\.com\/trade2\/search\//);

    for (const rec of res.recommendations) {
      expect(rec.trade_url).toMatch(/^https:\/\/www\.pathofexile\.com\/trade2\/search\//);
      expect(rec.unresolved_trade_stats).toEqual([]);
    }
  });

  it("enforces budget_div cap and separates over-budget alternatives", async () => {
    const res = await recommendJewels({
      ascendancy: "Deadeye",
      skill: "Ice Shot",
      damage_focus: "cold",
      budget_div: 5,
      execute: false,
      live_prices: false,
    });

    expect(res.budget_div).toBe(5);
    expect(res.recommendations.length).toBeGreaterThan(0);
    for (const rec of res.recommendations) {
      expect(rec.within_budget).toBe(true);
      expect(rec.estimated_cost_div).toBeLessThanOrEqual(5);
    }
    const prism = res.recommendations.find((r) => r.id === "prism-of-belief");
    expect(prism?.target_mods[0]).toBe("+1 to Level of all Ice Shot Skills");

    expect(res.over_budget_alternatives.length).toBeGreaterThan(0);
    for (const alt of res.over_budget_alternatives) {
      expect(alt.within_budget).toBe(false);
      expect(alt.estimated_cost_div).toBeGreaterThan(5);
    }
  });

  it("evaluates equipped jewels in the real deadeye-ice-shot-lvl92 PoB fixture and detects Limited-to-1 uniques", async () => {
    const xml = readFileSync(resolve(process.cwd(), "src/eval/fixtures/pobs/deadeye-ice-shot-lvl92.xml"), "utf8");
    const res = await recommendJewels({
      code_or_xml: xml,
      execute: false,
      live_prices: false,
    });

    expect(res.equipped_jewels.length).toBe(3);
    const equippedNames = res.equipped_jewels.map((j) => j.name);
    expect(equippedNames).toContain("Heart of the Well");
    expect(equippedNames).toContain("Pale Sovereign's Demand");
    expect(equippedNames).toContain("Prism of Belief");

    const allRecs = [...res.recommendations, ...res.over_budget_alternatives];
    const prismRec = allRecs.find((r) => r.id === "prism-of-belief");
    expect(prismRec?.already_equipped).toBe(true);
    const atdRec = allRecs.find((r) => r.id === "against-the-darkness");
    expect(atdRec?.already_equipped).toBe(false);
  });

  it("flags removed 1.0 jewel mods and dead Life mods on CI builds", async () => {
    const ciXml = `<PathOfBuilding2>
      <Build className="Witch" ascendClassName="Stormweaver" level="92" mainSocketGroup="1">
        <PlayerStat stat="Life" value="1"/>
        <PlayerStat stat="EnergyShield" value="6500"/>
      </Build>
      <Tree activeSpec="1">
        <Spec treeVersion="1_0" classId="0" ascendClassId="1" nodes="31683">
          <Sockets>
            <Socket nodeId="31683" itemId="1"/>
          </Sockets>
        </Spec>
      </Tree>
      <Skills activeSkillSet="1">
        <SkillSet id="1">
          <Skill enabled="true" slot="Weapon 1">
            <Gem nameSpec="Spark" level="20" quality="20" enabled="true"/>
          </Skill>
        </SkillSet>
      </Skills>
      <Items activeItemSet="1">
        <Item id="1">
Rarity: RARE
Legacy Jewel
Sapphire
Item Level: 60
Implicits: 0
10% increased Critical Hit Chance
6% increased maximum Life
        </Item>
      </Items>
    </PathOfBuilding2>`;

    const res = await recommendJewels({
      code_or_xml: ciXml,
      execute: false,
      live_prices: false,
    });

    expect(res.build.is_ci).toBe(true);
    expect(res.equipped_jewels[0]?.flags).toContain("legacy_crit_chance_removed_in_1_0");
    expect(res.equipped_jewels[0]?.flags).toContain("dead_life_mod_on_ci: 6% increased maximum Life");
    expect(res.equipped_jewels[0]?.status).toBe("weak");

    const sapphire = res.recommendations.find((r) => r.id === "rare-sapphire");
    const ruby = [...res.recommendations, ...res.over_budget_alternatives].find((r) => r.id === "rare-ruby");
    expect(sapphire).toBeDefined();
    expect(sapphire!.fit_score).toBeGreaterThan(ruby?.fit_score ?? 0);
  });

  it("supports price_overrides", async () => {
    const res = await recommendJewels({
      ascendancy: "Deadeye",
      skill: "Ice Shot",
      budget_div: 5,
      price_overrides: { "controlled-metamorphosis": 4 },
      execute: false,
      live_prices: false,
    });

    const cm = res.recommendations.find((r) => r.id === "controlled-metamorphosis");
    expect(cm).toBeDefined();
    expect(cm?.estimated_cost_div).toBe(4);
    expect(cm?.price_source).toBe("override");
    expect(cm?.within_budget).toBe(true);
  });

  it.skipIf(resolveEngine().mode === "none")(
    "evaluates jewel recommendations in a single batched items op and tests Against the Darkness across allocated sockets",
    { timeout: 60_000 },
    async () => {
      const xml = readFileSync(resolve(process.cwd(), "src/eval/fixtures/pobs/deadeye-ice-shot-lvl92.xml"), "utf8");
      const res = await recommendJewels({
        code_or_xml: xml,
        execute: true,
        live_prices: false,
      });

      expect(res.calculation).toBe("pob_engine");
      const allRecs = [...res.recommendations, ...res.over_budget_alternatives];
      const atd = allRecs.find((r) => r.id === "against-the-darkness");
      expect(atd?.calculation_method).toBe("pob_engine");
      expect(atd?.poe2_1_0_notes.some((n) => /Evaluated across \d+ allocated jewel sockets/i.test(n))).toBe(true);
    },
  );
});

describe("real-question evals (jewel-choice fixtures)", () => {
  it("passes all 6 real-question fixtures including the 2 jewel-choice cases when includePending is enabled", async () => {
    const r = await runRealQuestionEval({ includePending: true });
    expect(r.failed).toBe(0);
    expect(r.pending).toBe(0);
    expect(r.passed).toBe(r.total);
    expect(r.total).toBeGreaterThanOrEqual(6);
    expect(r.results.find((x) => x.id === "jewel-ice-shot-deadeye")?.status).toBe("pass");
    expect(r.results.find((x) => x.id === "jewel-ice-shot-deadeye-budget")?.status).toBe("pass");
  });
});

describe("burst / cooldown / non-AS-scaling skills", () => {
  it("detects burst, cooldown, retaliation, warcry, slam, and bleed-dominant skills without false-flagging spam attacks", () => {
    for (const skill of [
      "Eviscerate",
      "Hammer of the Gods",
      "Perfect Strike",
      "Seismic Cry",
      "Plasma Blast",
      "Supercharged Slam",
      "Flicker Strike",
    ]) {
      expect(isBurstOrNonAsScalingSkill(skill)).toBe(true);
    }
    expect(isBurstOrNonAsScalingSkill("Rake", { dominantProfile: "bleed_dot" })).toBe(true);
    expect(
      isBurstOrNonAsScalingSkill("Shield Charge", {
        mainSkillGroupGems: [{ name: "Fist of War", enabled: true, isSupport: true }],
      }),
    ).toBe(true);
    expect(isBurstOrNonAsScalingSkill("Custom Skill", { stats: { Cooldown: 3.5 } })).toBe(true);

    expect(isBurstOrNonAsScalingSkill("Ice Shot")).toBe(false);
    expect(isBurstOrNonAsScalingSkill("Lightning Arrow")).toBe(false);
    expect(isBurstOrNonAsScalingSkill("Spark")).toBe(false);
    expect(isBurstOrNonAsScalingSkill("Lightning Spear", { dominantProfile: "hit" })).toBe(false);
  });

  it("avoids recommending Attack Speed on Heart of the Well and Rare Emerald for burst/cooldown skills", async () => {
    for (const skill of ["Eviscerate", "Hammer of the Gods", "Perfect Strike", "Seismic Cry", "Plasma Blast"]) {
      const res = await recommendJewels({
        ascendancy: "Warbringer",
        skill,
        execute: false,
        live_prices: false,
      });

      expect(res.build.is_burst_or_non_as).toBe(true);
      const heart = res.recommendations.find((r) => r.id === "heart-of-the-well");
      const emerald = [...res.recommendations, ...res.over_budget_alternatives].find((r) => r.id === "rare-emerald");
      expect(heart?.target_mods.some((m) => /4% increased Attack Speed/i.test(m))).toBe(false);
      expect(emerald?.target_mods.some((m) => /#% increased Attack Speed/i.test(m))).toBe(false);
      expect(heart?.unresolved_trade_stats).toEqual([]);
      expect(emerald?.unresolved_trade_stats).toEqual([]);
    }

    // Contrast: Ice Shot Deadeye still gets Attack Speed
    const iceShot = await recommendJewels({
      ascendancy: "Deadeye",
      skill: "Ice Shot",
      execute: false,
      live_prices: false,
    });
    expect(iceShot.build.is_burst_or_non_as).toBe(false);
    const iceHeart = iceShot.recommendations.find((r) => r.id === "heart-of-the-well");
    const iceEmerald = iceShot.recommendations.find((r) => r.id === "rare-emerald");
    expect(iceHeart?.target_mods).toContain("4% increased Attack Speed");
    expect(iceEmerald?.target_mods).toContain("#% increased Attack Speed");
  });

  it("flags Attack Speed on equipped jewels for burst/cooldown skills", async () => {
    const xml = `<PathOfBuilding2>
      <Build className="Warrior" ascendClassName="Warbringer" level="92" mainSocketGroup="1"/>
      <Tree activeSpec="1">
        <Spec treeVersion="1_0" classId="1" ascendClassId="2" nodes="31683">
          <Sockets>
            <Socket nodeId="31683" itemId="1"/>
          </Sockets>
        </Spec>
      </Tree>
      <Skills activeSkillSet="1">
        <SkillSet id="1">
          <Skill enabled="true" slot="Weapon 1">
            <Gem nameSpec="Eviscerate" level="20" quality="20" enabled="true"/>
          </Skill>
        </SkillSet>
      </Skills>
      <Items activeItemSet="1">
        <Item id="1">
Rarity: RARE
Speed Trap
Emerald
Item Level: 82
Implicits: 0
15% increased Physical Damage
5% increased Attack Speed
18% increased Critical Damage Bonus
        </Item>
      </Items>
    </PathOfBuilding2>`;

    const res = await recommendJewels({ code_or_xml: xml, execute: false, live_prices: false });
    expect(res.build.is_burst_or_non_as).toBe(true);
    expect(res.equipped_jewels[0]?.flags.some((f) => f.includes("low_value_attack_speed_for_burst_skill"))).toBe(true);
  });
});

describe("Sinister Jewel Socket (Zarokh's Gift #11184)", () => {
  it("identifies Sinister sockets by ID, name, stats, and noRadius flag", () => {
    expect(isSinisterJewelSocket(11184)).toBe(true);
    expect(isSinisterJewelSocket(3367)).toBe(true);
    expect(isSinisterJewelSocket(99999, { socketName: "Sinister Jewel Socket" })).toBe(true);
    expect(isSinisterJewelSocket(99999, { socketName: "Zarokh's Gift" })).toBe(true);
    expect(isSinisterJewelSocket(99999, { nodeStats: ["Sinister Jewel Socket"] })).toBe(true);
    expect(isSinisterJewelSocket(99999, { noRadius: true })).toBe(true);
    expect(isSinisterJewelSocket(31683, { socketName: "Jewel Socket" })).toBe(false);
  });

  it("flags Unique jewels socketed in Zarokh's Gift (#11184) and guides to swap in a Rare jewel", async () => {
    const xml = `<PathOfBuilding2>
      <Build className="Warrior" ascendClassName="Warbringer" level="92" mainSocketGroup="1"/>
      <Tree activeSpec="1">
        <Spec treeVersion="1_0" classId="1" ascendClassId="2" nodes="11184,31683">
          <Sockets>
            <Socket nodeId="11184" itemId="1"/>
            <Socket nodeId="31683" itemId="2"/>
          </Sockets>
        </Spec>
      </Tree>
      <Skills activeSkillSet="1">
        <SkillSet id="1">
          <Skill enabled="true" slot="Weapon 1">
            <Gem nameSpec="Ice Shot" level="20" quality="20" enabled="true"/>
          </Skill>
        </SkillSet>
      </Skills>
      <Items activeItemSet="1">
        <Item id="1">
Rarity: UNIQUE
Prism of Belief
Diamond
Item Level: 84
Implicits: 0
+2 to Level of all Ice Shot Skills
        </Item>
        <Item id="2">
Rarity: RARE
Good Emerald
Emerald
Item Level: 82
Implicits: 0
15% increased Cold Damage
5% increased Attack Speed
18% increased Critical Damage Bonus
        </Item>
      </Items>
    </PathOfBuilding2>`;

    const res = await recommendJewels({ code_or_xml: xml, execute: false, live_prices: false });
    const prism = res.equipped_jewels.find((j) => j.node_id === 11184);
    const rare = res.equipped_jewels.find((j) => j.node_id === 31683);

    expect(prism?.sinister_socket).toBe(true);
    expect(prism?.flags).toContain("sinister_socket_rejects_unique");
    expect(prism?.status).toBe("weak");
    expect(rare?.flags).not.toContain("sinister_socket_rejects_unique");
    expect(res.warnings.some((w) => /Sinister Jewel Socket.*11184.*Rare jewel/i.test(w))).toBe(true);
  });

  it("does not flag Rare jewels in Zarokh's Gift (#11184), and prioritizes Rare jewels when targeting #11184", async () => {
    const xml = `<PathOfBuilding2>
      <Build className="Ranger" ascendClassName="Deadeye" level="92" mainSocketGroup="1"/>
      <Tree activeSpec="1">
        <Spec treeVersion="1_0" classId="3" ascendClassId="1" nodes="11184,31683">
          <Sockets>
            <Socket nodeId="11184" itemId="1"/>
          </Sockets>
        </Spec>
      </Tree>
      <Skills activeSkillSet="1">
        <SkillSet id="1">
          <Skill enabled="true" slot="Weapon 1">
            <Gem nameSpec="Ice Shot" level="20" quality="20" enabled="true"/>
          </Skill>
        </SkillSet>
      </Skills>
      <Items activeItemSet="1">
        <Item id="1">
Rarity: RARE
Sinister Fit
Emerald
Item Level: 82
Implicits: 0
15% increased Cold Damage
5% increased Attack Speed
18% increased Critical Damage Bonus
        </Item>
      </Items>
    </PathOfBuilding2>`;

    const res = await recommendJewels({
      code_or_xml: xml,
      target_node_id: 11184,
      execute: false,
      live_prices: false,
    });
    expect(res.equipped_jewels[0]?.sinister_socket).toBe(true);
    expect(res.equipped_jewels[0]?.flags).not.toContain("sinister_socket_rejects_unique");
    expect(res.warnings.some((w) => /Target socket #11184.*Sinister Jewel Socket/i.test(w))).toBe(true);
    expect(res.recommendations[0]?.rarity).toBe("rare");
    const allRecs = [...res.recommendations, ...res.over_budget_alternatives];
    const prismRec = allRecs.find((r) => r.id === "prism-of-belief");
    expect(prismRec?.poe2_1_0_notes.some((n) => /Cannot be socketed in Sinister Jewel Socket #11184/i.test(n))).toBe(true);
  });

  it("warns when an empty allocated Sinister Jewel Socket (#11184) is present", async () => {
    const xml = `<PathOfBuilding2>
      <Build className="Ranger" ascendClassName="Deadeye" level="92" mainSocketGroup="1"/>
      <Tree activeSpec="1">
        <Spec treeVersion="1_0" classId="3" ascendClassId="1" nodes="11184"/>
      </Tree>
      <Skills activeSkillSet="1">
        <SkillSet id="1">
          <Skill enabled="true" slot="Weapon 1">
            <Gem nameSpec="Ice Shot" level="20" quality="20" enabled="true"/>
          </Skill>
        </SkillSet>
      </Skills>
    </PathOfBuilding2>`;

    const res = await recommendJewels({ code_or_xml: xml, execute: false, live_prices: false });
    expect(res.warnings.some((w) => /#11184.*Zarokh's Gift.*Sinister Jewel Socket/i.test(w))).toBe(true);
  });
});

describe("unallocated jewel socket opportunity cost", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("exposes unallocated_sockets with path/total deltas and best_elsewhere while respecting Sinister and Limited-to-1", async () => {
    const xml = readFileSync(resolve(process.cwd(), "src/eval/fixtures/pobs/deadeye-ice-shot-lvl92.xml"), "utf8");
    vi.spyOn(engine, "resolveEngine").mockReturnValue({ mode: "local", luajit: "luajit", src: "." });
    const runOpSpy = vi.spyOn(engine, "runOp").mockImplementation(async (op) => {
      if (op === "items") {
        return {
          base: { dps: 100_000, ehp: 25_000, spirit: 100 },
          items: [
            { stats: { dps: 106_000, ehp: 25_500, spirit: 107 } },
          ],
        };
      }
      return {
        base: { dps: 100_000, ehp: 25_000 },
        unallocated_sockets: [
          {
            id: 11184,
            name: "Zarokh's Gift",
            points: 3,
            path_ids: [1, 2, 11184],
            path_names: ["Node A", "Node B", "Zarokh's Gift"],
            sinister_socket: true,
            jewel_probed: "Recommended Emerald",
            path_stats: { dps: 101_000, ehp: 25_000 },
            stats: { dps: 105_500, ehp: 25_500 },
          },
          {
            id: 41263,
            name: "Jewel Socket",
            points: 4,
            path_ids: [10, 11, 12, 41263],
            path_names: ["Path 1", "Path 2", "Path 3", "Jewel Socket"],
            jewel_probed: "Against the Darkness",
            path_stats: { dps: 102_000, ehp: 25_000 },
            stats: { dps: 112_000, ehp: 26_250 },
          },
        ],
        best_elsewhere: [
          { id: 901, name: "Sharp Aim", points: 1, stats: { dps: 102_500, ehp: 25_000 } },
          { id: 902, name: "Heavy Arrows", points: 2, stats: { dps: 104_800, ehp: 25_250 } },
        ],
      };
    });

    const res = await recommendJewels({
      code_or_xml: xml,
      max_socket_points: 6,
      execute: true,
      live_prices: false,
    });

    const passivesCall = runOpSpy.mock.calls.find((c) => c[0] === "passives");
    expect(passivesCall).toBeDefined();
    const pArgs = passivesCall![2] as {
      evalUnallocatedSockets?: boolean;
      maxPoints?: number;
      probeJewelRaw?: string;
      rareJewelRaw?: string;
      sinisterIds?: number[];
    };
    expect(pArgs.evalUnallocatedSockets).toBe(true);
    expect(pArgs.maxPoints).toBe(6);
    expect(pArgs.sinisterIds).toContain(11184);
    expect(pArgs.rareJewelRaw).toMatch(/Rarity: RARE/i);
    // Deadeye fixture already equips Prism of Belief, Heart of the Well, Pale Sovereign's Demand -> Limited to: 1 respected
    expect(pArgs.probeJewelRaw).not.toMatch(/Prism of Belief|Heart of the Well|Pale Sovereign/i);

    expect(res.unallocated_sockets).toHaveLength(2);
    // Sorted by dps_per_point desc: #41263 (12%/4 = 3.0%/pt) beats #11184 (5.5%/3 = 1.83%/pt)
    expect(res.unallocated_sockets![0]).toMatchObject({
      node_id: 41263,
      points: 4,
      path_dps_delta_pct: 2,
      total_dps_delta_pct: 12,
      total_ehp_delta_pct: 5,
      dps_per_point: 3,
      best_elsewhere: [
        { points: 1, node_id: 901, name: "Sharp Aim", dps_delta_pct: 2.5, ehp_delta_pct: 0, dps_per_point: 2.5 },
        { points: 2, node_id: 902, name: "Heavy Arrows", dps_delta_pct: 4.8, ehp_delta_pct: 1, dps_per_point: 2.4 },
      ],
    });
    expect(res.unallocated_sockets![1]).toMatchObject({
      node_id: 11184,
      sinister_socket: true,
      path_dps_delta_pct: 1,
      total_dps_delta_pct: 5.5,
      total_ehp_delta_pct: 2,
      dps_per_point: 1.83,
    });
  });

  it("simulates Unique jewels when params.target_node_id is explicitly provided even if defaultNormalTargetSocketId is null", async () => {
    const sinisterOnlyXml = `<PathOfBuilding2>
      <Build className="Ranger" ascendClassName="Deadeye" level="92" mainSocketGroup="1"/>
      <Tree activeSpec="1">
        <Spec treeVersion="1_0" classId="3" ascendClassId="1" nodes="11184"/>
      </Tree>
      <Skills activeSkillSet="1">
        <SkillSet id="1">
          <Skill enabled="true" slot="Weapon 1">
            <Gem nameSpec="Ice Shot" level="20" quality="20" enabled="true"/>
          </Skill>
        </SkillSet>
      </Skills>
    </PathOfBuilding2>`;

    vi.spyOn(engine, "resolveEngine").mockReturnValue({ mode: "local", luajit: "luajit", src: "." });
    const runOpSpy = vi.spyOn(engine, "runOp").mockImplementation(async (op, _xml, args) => {
      if (op === "items") {
        const candidates = (args as { candidates?: Array<{ slot: string; raw: string }> }).candidates ?? [];
        return {
          base: { dps: 100_000, ehp: 20_000 },
          items: candidates.map(() => ({ stats: { dps: 105_000, ehp: 20_500 } })),
        };
      }
      return { base: { dps: 100_000, ehp: 20_000 } };
    });

    const res = await recommendJewels({
      code_or_xml: sinisterOnlyXml,
      target_node_id: 31683, // normal jewel socket passed explicitly while build only allocates Sinister #11184
      execute: true,
      live_prices: false,
    });

    const itemsCall = runOpSpy.mock.calls.find((c) => c[0] === "items");
    expect(itemsCall).toBeDefined();
    const candidates = (itemsCall![2] as { candidates: Array<{ slot: string; raw: string }> }).candidates;
    expect(candidates.some((c) => c.slot === "Jewel 31683" && /Prism of Belief/i.test(c.raw))).toBe(true);
    const prism = res.recommendations.find((r) => r.id === "prism-of-belief");
    expect(prism?.calculation_method).toBe("pob_engine");
  });

  it("deducts score and caps status below 'strong' when an equipped jewel has a removed 1.0 mod", async () => {
    const xml = `<PathOfBuilding2>
      <Build className="Ranger" ascendClassName="Deadeye" level="92" mainSocketGroup="1"/>
      <Tree activeSpec="1">
        <Spec treeVersion="1_0" classId="3" ascendClassId="1" nodes="31683">
          <Sockets>
            <Socket nodeId="31683" itemId="1"/>
          </Sockets>
        </Spec>
      </Tree>
      <Skills activeSkillSet="1">
        <SkillSet id="1">
          <Skill enabled="true" slot="Weapon 1">
            <Gem nameSpec="Ice Shot" level="20" quality="20" enabled="true"/>
          </Skill>
        </SkillSet>
      </Skills>
      <Items activeItemSet="1">
        <Item id="1">
Rarity: UNIQUE
Heart of the Well
Diamond
Item Level: 84
Implicits: 0
15% increased Cold Damage
5% increased Attack Speed
18% increased Critical Damage Bonus
10% increased Critical Hit Chance
        </Item>
      </Items>
    </PathOfBuilding2>`;

    const res = await recommendJewels({ code_or_xml: xml, execute: false, live_prices: false });
    const jewel = res.equipped_jewels[0]!;
    expect(jewel.flags).toContain("legacy_crit_chance_removed_in_1_0");
    expect(jewel.score).toBeLessThan(100);
    expect(jewel.status).not.toBe("strong");
  });

  it("guards ex_per_div against NaN and Infinity without producing NaN costs", async () => {
    const fetchImpl = vi.fn(async () => ({
      ok: true,
      status: 200,
      json: async () => ({
        items: [{ name: "Prism of Belief", currentPrice: 500 }],
      }),
    })) as unknown as typeof fetch;

    const res = await recommendJewels(
      {
        ascendancy: "Deadeye",
        skill: "Ice Shot",
        ex_per_div: Number.NaN,
        live_prices: true,
        execute: false,
      },
      { fetchImpl },
    );
    expect(res.recommendations.length).toBeGreaterThan(0);
    for (const r of [...res.recommendations, ...res.over_budget_alternatives]) {
      expect(Number.isFinite(r.estimated_cost_div)).toBe(true);
    }
  });
});
