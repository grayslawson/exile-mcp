import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { runRealQuestionEval } from "../eval/real.js";
import { resolveEngine } from "./engine.js";
import { POE2_1_0_JEWEL_RULES, recommendJewels } from "./jewels.js";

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
