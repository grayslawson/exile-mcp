import http from "node:http";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  auditPobBuild,
  auditPobBuildWithEngine,
  clearAuditEngineCache,
  comparePobBuilds,
  comparePobBuildsWithEngine,
} from "./audit.js";
import { parsePobBuild } from "./parser.js";

function startMockEngine(
  handler: (req: { op: string; xml: string; args?: Record<string, unknown> }) => unknown,
): Promise<{ url: string; requests: Array<{ op: string; xml: string; args?: Record<string, unknown> }>; close: () => Promise<void> }> {
  const requests: Array<{ op: string; xml: string; args?: Record<string, unknown> }> = [];
  const server = http.createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on("data", (chunk) => chunks.push(Buffer.from(chunk)));
    req.on("end", () => {
      try {
        const body = JSON.parse(Buffer.concat(chunks).toString("utf8")) as {
          op: string;
          xml: string;
          args?: Record<string, unknown>;
        };
        requests.push(body);
        const result = handler(body);
        res.setHeader("content-type", "application/json");
        if (result instanceof Error) {
          res.statusCode = 500;
          res.end(JSON.stringify({ ok: false, error: result.message }));
          return;
        }
        res.end(JSON.stringify({ ok: true, result }));
      } catch (err) {
        res.statusCode = 400;
        res.end(JSON.stringify({ ok: false, error: String(err) }));
      }
    });
  });

  return new Promise((resolvePromise) => {
    server.listen(0, "127.0.0.1", () => {
      const addr = server.address() as { port: number };
      resolvePromise({
        url: `http://127.0.0.1:${addr.port}`,
        requests,
        close: () => new Promise<void>((r) => server.close(() => r())),
      });
    });
  });
}

const BASE_BUILD_XML = `<PathOfBuilding2>
  <Build className="Ranger" ascendClassName="Deadeye" level="90" mainSocketGroup="1"/>
  <PlayerStat stat="CombinedDPS" value="250000"/>
  <PlayerStat stat="TotalEHP" value="20000"/>
  <PlayerStat stat="Life" value="2400"/>
  <PlayerStat stat="EnergyShield" value="600"/>
  <PlayerStat stat="FireResist" value="75"/>
  <PlayerStat stat="ColdResist" value="75"/>
  <PlayerStat stat="LightningResist" value="75"/>
  <PlayerStat stat="ChaosResist" value="20"/>
  <PlayerStat stat="Spirit" value="130"/>
  <Config>
    <ConfigSet id="1">
      <Input name="enemyIsBoss" string="Pinnacle"/>
    </ConfigSet>
  </Config>
  <Tree activeSpec="1">
    <Spec treeVersion="1_0" nodes="99999991,99999992"/>
  </Tree>
  <Items activeItemSet="1">
    <Item id="1">
Rarity: RARE
Ironwood Chest
Sleek Jacket
Energy Shield: 200
Evasion Rating: 400
Item Level: 82
Implicits: 0
+120 to maximum Life
+35% to Fire Resistance
+25% to Chaos Resistance
{custom}Something unrecognised here
    </Item>
    <Item id="2">
Rarity: RARE
Gale Edge
Dualstring Bow
Physical Dmg: 120-220
Attacks per Second: 1.5
Item Level: 82
Implicits: 0
+4 to Level of all Projectile Skills
30% increased Attack Speed
    </Item>
    <Item id="3">
Rarity: RARE
Solar Band
Gold Ring
Item Level: 80
Implicits: 1
15% increased Rarity of Items found
+50 to Spirit
+20% to all Elemental Resistances
+40 to maximum Life
    </Item>
    <Item id="4">
Rarity: RARE
Backup Quiver
Broadhead Quiver
Item Level: 75
Implicits: 0
+90 to maximum Life
    </Item>
    <ItemSet id="1">
      <Slot name="Body Armour" itemId="1"/>
      <Slot name="Weapon 1" itemId="2"/>
      <Slot name="Ring 1" itemId="3"/>
      <Slot name="Weapon 2 Swap" itemId="4"/>
      <Slot name="Belt" itemId="99"/>
    </ItemSet>
  </Items>
</PathOfBuilding2>`;

const BUILD_A_COMPARE_XML = `<PathOfBuilding2>
  <Build className="Mercenary" ascendClassName="Witchhunter" level="90" mainSocketGroup="1"/>
  <PlayerStat stat="CombinedDPS" value="200000"/>
  <PlayerStat stat="TotalEHP" value="15000"/>
  <PlayerStat stat="Life" value="2000"/>
  <PlayerStat stat="EnergyShield" value="400"/>
  <PlayerStat stat="FireResist" value="60"/>
  <PlayerStat stat="ColdResist" value="65"/>
  <PlayerStat stat="LightningResist" value="60"/>
  <PlayerStat stat="ChaosResist" value="0"/>
  <Items activeItemSet="1">
    <Item id="1">
Rarity: RARE
Starter Bow
Shortbow
Physical Dmg: 60-100
Attacks per Second: 1.2
Item Level: 68
Implicits: 0
+1 to Level of all Projectile Skills
    </Item>
    <Item id="2">
Rarity: RARE
Plain Tunic
Leather Vest
Energy Shield: 50
Item Level: 68
Implicits: 0
+40 to maximum Life
+15% to Fire Resistance
    </Item>
    <Item id="3">
Rarity: RARE
Worn Band
Iron Ring
Item Level: 68
Implicits: 0
+20 to maximum Life
    </Item>
    <ItemSet id="1">
      <Slot name="Weapon 1" itemId="1"/>
      <Slot name="Body Armour" itemId="2"/>
      <Slot name="Ring 1" itemId="3"/>
    </ItemSet>
  </Items>
</PathOfBuilding2>`;

const BUILD_B_COMPARE_XML = `<PathOfBuilding2>
  <Build className="Mercenary" ascendClassName="Witchhunter" level="90" mainSocketGroup="1"/>
  <PlayerStat stat="CombinedDPS" value="360000"/>
  <PlayerStat stat="TotalEHP" value="24000"/>
  <PlayerStat stat="Life" value="2600"/>
  <PlayerStat stat="EnergyShield" value="900"/>
  <PlayerStat stat="FireResist" value="75"/>
  <PlayerStat stat="ColdResist" value="75"/>
  <PlayerStat stat="LightningResist" value="75"/>
  <PlayerStat stat="ChaosResist" value="35"/>
  <Items activeItemSet="1">
    <Item id="1">
Rarity: RARE
Mirror Bow
Gemini Bow
Physical Dmg: 180-320
Attacks per Second: 1.6
Item Level: 84
Implicits: 0
+5 to Level of all Projectile Skills
28% increased Attack Speed
    </Item>
    <Item id="2">
Rarity: RARE
Titan Cuirass
Sleek Jacket
Energy Shield: 350
Item Level: 84
Implicits: 0
+180 to maximum Life
+40% to Fire Resistance
+35% to Chaos Resistance
    </Item>
    <Item id="3">
Rarity: RARE
Hybrid Ring
Sapphire Ring
Item Level: 82
Implicits: 0
+70 to maximum Life
+45 to maximum Energy Shield
+20% to Cold Resistance
Adds 12 to 24 Lightning Damage
    </Item>
    <ItemSet id="1">
      <Slot name="Weapon 1" itemId="1"/>
      <Slot name="Body Armour" itemId="2"/>
      <Slot name="Ring 1" itemId="3"/>
    </ItemSet>
  </Items>
</PathOfBuilding2>`;

beforeEach(() => {
  clearAuditEngineCache();
});

afterEach(() => {
  clearAuditEngineCache();
});

describe("Tier 2A: not_counted ledger", () => {
  it("reports offline unmapped passives and unparsed mod lines", () => {
    const audit = auditPobBuild(parsePobBuild(BASE_BUILD_XML));
    expect(audit.not_counted).toBeDefined();
    expect(audit.not_counted!.unmapped_passives).toEqual([99999991, 99999992]);
    expect(
      audit.not_counted!.unparsed_mod_lines.some(
        (m) => m.slot === "Body Armour" && m.line.toLowerCase().includes("unrecognised"),
      ),
    ).toBe(true);
    expect(audit.slot_impacts).toBeUndefined();
  });

  it("surfaces dropped_items from raw XML offline in auditPobBuildWithEngine", async () => {
    const audit = await auditPobBuildWithEngine(BASE_BUILD_XML, {
      env: { POB_ENGINE_URL: "", EXILE_MCP_POB_SRC: "" },
    });
    expect(audit.not_counted).toBeDefined();
    expect(audit.not_counted!.dropped_items).toEqual([{ slot: "Belt", item_id: 99 }]);
    expect(audit.not_counted!.unmapped_passives).toEqual([99999991, 99999992]);
  });

  it("merges engine not_counted ledger from character op when include_slot_impact is true", async () => {
    const mock = await startMockEngine((req) => {
      if (req.op === "whatif") {
        return {
          before: { stats: { FullDPS: 250000, TotalEHP: 20000 } },
          after: { stats: { FullDPS: 250000, TotalEHP: 20000 } },
          dropped_items: [{ slot: "Belt", item_id: 99 }],
        };
      }
      if (req.op === "character") {
        return {
          not_counted: {
            dropped_items: [{ slot: "Belt", item_id: 99 }],
            unmapped_passives: [123456],
            unparsed_mod_lines: [{ slot: "Weapon 1", line: "Custom unsupported weapon implicit" }],
          },
          slot_impacts: [
            {
              slot: "Body Armour",
              item_name: "Ironwood Chest",
              dps_delta_pct: -2.5,
              ehp_delta_pct: -18.4,
              life_delta: -120,
              es_delta: -200,
              fire_res_delta: -35,
              cold_res_delta: 0,
              lightning_res_delta: 0,
              chaos_res_delta: -25,
              spirit_delta: 0,
            },
          ],
        };
      }
      return {};
    });

    try {
      const audit = await auditPobBuildWithEngine(BASE_BUILD_XML, {
        include_slot_impact: true,
        env: { POB_ENGINE_URL: mock.url },
      });
      expect(audit.not_counted!.dropped_items).toEqual([{ slot: "Belt", item_id: 99 }]);
      expect(audit.not_counted!.unmapped_passives).toContain(123456);
      expect(audit.not_counted!.unmapped_passives).toContain(99999991);
      expect(
        audit.not_counted!.unparsed_mod_lines.some(
          (l) => l.slot === "Weapon 1" && l.line === "Custom unsupported weapon implicit",
        ),
      ).toBe(true);
      expect(audit.slot_impacts).toHaveLength(1);
      expect(audit.slot_impacts![0]!.calculation_method).toBe("pob_engine");
      expect(audit.slot_impacts![0]!.ehp_delta_pct).toBe(-18.4);
      expect(audit.slot_impacts![0]!.life_delta).toBe(-120);
      expect(audit.slot_impacts![0]!.chaos_res_delta).toBe(-25);

      const charReq = mock.requests.find((r) => r.op === "character");
      expect(charReq?.args?.include_slot_impact).toBe(true);
    } finally {
      await mock.close();
    }
  });
});

describe("Tier 2A: include_slot_impact (if_removed)", () => {
  it("computes honest offline_heuristic marginal slot impacts and skips swap slots", () => {
    const audit = auditPobBuild(parsePobBuild(BASE_BUILD_XML), { include_slot_impact: true });
    expect(audit.slot_impacts).toBeDefined();
    const bySlot = new Map(audit.slot_impacts!.map((s) => [s.slot, s]));

    expect(bySlot.has("Weapon 2 Swap")).toBe(false);

    const chest = bySlot.get("Body Armour")!;
    expect(chest.calculation_method).toBe("offline_heuristic");
    expect(chest.life_delta).toBe(-120);
    expect(chest.es_delta).toBe(-200);
    expect(chest.fire_res_delta).toBe(-35);
    expect(chest.chaos_res_delta).toBe(-25);
    expect(chest.ehp_delta_pct).toBeLessThan(0);

    const bow = bySlot.get("Weapon 1")!;
    expect(bow.dps_delta_pct).toBeLessThan(0);
    expect(bow.calculation_method).toBe("offline_heuristic");

    const ring = bySlot.get("Ring 1")!;
    expect(ring.spirit_delta).toBe(-50);
    expect(ring.fire_res_delta).toBe(-20);
    expect(ring.cold_res_delta).toBe(-20);
    expect(ring.lightning_res_delta).toBe(-20);
    expect(ring.life_delta).toBe(-40);
  });

  it("keeps cache entries separate for include_slot_impact=false vs true and makes only 1 RPC when false", async () => {
    const mock = await startMockEngine((req) => {
      if (req.op === "whatif") {
        return {
          before: { stats: { FullDPS: 250000, TotalEHP: 20000 } },
          after: { stats: { FullDPS: 250000, TotalEHP: 20000 } },
        };
      }
      if (req.op === "character") {
        return {
          slot_impacts: [
            {
              slot: "Weapon 1",
              item_name: "Gale Edge",
              dps_delta_pct: -62.5,
              ehp_delta_pct: 0,
              life_delta: 0,
              es_delta: 0,
              fire_res_delta: 0,
              cold_res_delta: 0,
              lightning_res_delta: 0,
              chaos_res_delta: 0,
              spirit_delta: 0,
            },
          ],
        };
      }
      return {};
    });

    try {
      const withoutSi = await auditPobBuildWithEngine(BASE_BUILD_XML, {
        env: { POB_ENGINE_URL: mock.url },
      });
      expect(withoutSi.slot_impacts).toBeUndefined();
      expect(mock.requests).toHaveLength(1);
      expect(mock.requests[0]!.op).toBe("whatif");

      const withSi = await auditPobBuildWithEngine(BASE_BUILD_XML, {
        include_slot_impact: true,
        env: { POB_ENGINE_URL: mock.url },
      });
      expect(withSi.slot_impacts).toHaveLength(1);
      expect(withSi.slot_impacts![0]!.slot).toBe("Weapon 1");
      expect(withSi.slot_impacts![0]!.calculation_method).toBe("pob_engine");
      expect(mock.requests.some((r) => r.op === "character")).toBe(true);
    } finally {
      await mock.close();
    }
  });

  it("falls back to offline_heuristic slot_impacts when engine character op fails", async () => {
    const mock = await startMockEngine((req) => {
      if (req.op === "whatif") {
        return {
          before: { stats: { FullDPS: 250000, TotalEHP: 20000 } },
          after: { stats: { FullDPS: 250000, TotalEHP: 20000 } },
        };
      }
      return new Error("character op unsupported");
    });

    try {
      const audit = await auditPobBuildWithEngine(BASE_BUILD_XML, {
        include_slot_impact: true,
        env: { POB_ENGINE_URL: mock.url },
      });
      expect(audit.slot_impacts).toBeDefined();
      expect(audit.slot_impacts!.length).toBeGreaterThan(0);
      expect(audit.slot_impacts!.every((s) => s.calculation_method === "offline_heuristic")).toBe(true);
    } finally {
      await mock.close();
    }
  });
});

describe("Tier 2A: comparePobBuildsWithEngine (rank_swaps)", () => {
  it("stays backwards-compatible when rank_swaps is omitted or false", async () => {
    const syncRes = comparePobBuilds(parsePobBuild(BUILD_A_COMPARE_XML), parsePobBuild(BUILD_B_COMPARE_XML));
    const asyncRes = await comparePobBuildsWithEngine(BUILD_A_COMPARE_XML, BUILD_B_COMPARE_XML, {
      rank_swaps: false,
      env: { POB_ENGINE_URL: "" },
    });
    expect(asyncRes).toEqual(syncRes);
    expect(asyncRes.ranked_upgrades).toBeUndefined();
  });

  it("ranks differing slots offline across dps, ehp, life, and balanced goals and obeys max_swaps", async () => {
    const noEngine = { POB_ENGINE_URL: "", EXILE_MCP_POB_SRC: "" };

    const dpsRes = await comparePobBuildsWithEngine(BUILD_A_COMPARE_XML, BUILD_B_COMPARE_XML, {
      goal: "dps",
      rank_swaps: true,
      env: noEngine,
    });
    expect(dpsRes.calculation_method).toBe("offline_heuristic");
    expect(dpsRes.goal).toBe("dps");
    expect(dpsRes.ranked_upgrades![0]!.slot).toBe("Weapon 1");
    expect(dpsRes.ranked_upgrades![0]!.calculation_method).toBe("offline_heuristic");

    const ehpRes = await comparePobBuildsWithEngine(BUILD_A_COMPARE_XML, BUILD_B_COMPARE_XML, {
      goal: "ehp",
      rank_swaps: true,
      env: noEngine,
    });
    expect(ehpRes.ranked_upgrades![0]!.slot).toBe("Body Armour");
    expect(ehpRes.ranked_upgrades![0]!.es_delta).toBe(300);

    const lifeRes = await comparePobBuildsWithEngine(BUILD_A_COMPARE_XML, BUILD_B_COMPARE_XML, {
      goal: "life",
      rank_swaps: true,
      env: noEngine,
    });
    expect(lifeRes.ranked_upgrades![0]!.slot).toBe("Body Armour");
    expect(lifeRes.ranked_upgrades![0]!.life_delta).toBe(140);

    const balRes = await comparePobBuildsWithEngine(BUILD_A_COMPARE_XML, BUILD_B_COMPARE_XML, {
      goal: "balanced",
      rank_swaps: true,
      max_swaps: 2,
      env: noEngine,
    });
    expect(balRes.ranked_upgrades).toHaveLength(2);
    expect(balRes.ranked_upgrades![0]!.score).toBeGreaterThanOrEqual(balRes.ranked_upgrades![1]!.score);
  });

  it("evaluates swaps via PoB2 engine whatif and ranks per goal", async () => {
    const slotResults: Record<string, { FullDPS: number; TotalEHP: number; Life: number; EnergyShield: number; FireResist: number; ChaosResist: number }> = {
      "Weapon 1": { FullDPS: 340000, TotalEHP: 15000, Life: 2000, EnergyShield: 400, FireResist: 60, ChaosResist: 0 },
      "Body Armour": { FullDPS: 204000, TotalEHP: 22500, Life: 2450, EnergyShield: 750, FireResist: 85, ChaosResist: 35 },
      "Ring 1": { FullDPS: 230000, TotalEHP: 18000, Life: 2200, EnergyShield: 450, FireResist: 60, ChaosResist: 0 },
    };

    const mock = await startMockEngine((req) => {
      const changes = (req.args?.changes ?? []) as Array<{ kind: string; slot?: string }>;
      const slot = changes[0]?.slot ?? "";
      const after = slotResults[slot] ?? { FullDPS: 200000, TotalEHP: 15000, Life: 2000, EnergyShield: 400, FireResist: 60, ChaosResist: 0 };
      return {
        before: {
          stats: {
            FullDPS: 200000,
            TotalEHP: 15000,
            Life: 2000,
            EnergyShield: 400,
            FireResist: 60,
            ColdResist: 65,
            LightningResist: 60,
            ChaosResist: 0,
          },
        },
        after: {
          stats: {
            ...after,
            ColdResist: 65,
            LightningResist: 60,
          },
        },
      };
    });

    try {
      const dpsRes = await comparePobBuildsWithEngine(BUILD_A_COMPARE_XML, BUILD_B_COMPARE_XML, {
        goal: "dps",
        rank_swaps: true,
        env: { POB_ENGINE_URL: mock.url },
      });
      expect(dpsRes.calculation_method).toBe("pob_engine");
      expect(dpsRes.ranked_upgrades!.map((u) => u.slot)).toEqual(["Weapon 1", "Ring 1", "Body Armour"]);
      expect(dpsRes.ranked_upgrades![0]!.dps_delta_pct).toBe(70);

      const ehpRes = await comparePobBuildsWithEngine(BUILD_A_COMPARE_XML, BUILD_B_COMPARE_XML, {
        goal: "ehp",
        rank_swaps: true,
        env: { POB_ENGINE_URL: mock.url },
      });
      expect(ehpRes.ranked_upgrades!.map((u) => u.slot)).toEqual(["Body Armour", "Ring 1", "Weapon 1"]);
      expect(ehpRes.ranked_upgrades![0]!.ehp_delta_pct).toBe(50);

      const lifeRes = await comparePobBuildsWithEngine(BUILD_A_COMPARE_XML, BUILD_B_COMPARE_XML, {
        goal: "life",
        rank_swaps: true,
        env: { POB_ENGINE_URL: mock.url },
      });
      expect(lifeRes.ranked_upgrades!.map((u) => u.slot)).toEqual(["Body Armour", "Ring 1", "Weapon 1"]);
      expect(lifeRes.ranked_upgrades![0]!.life_delta).toBe(450);

      const balRes = await comparePobBuildsWithEngine(BUILD_A_COMPARE_XML, BUILD_B_COMPARE_XML, {
        goal: "balanced",
        rank_swaps: true,
        max_swaps: 2,
        env: { POB_ENGINE_URL: mock.url },
      });
      expect(balRes.ranked_upgrades).toHaveLength(2);
      // Weapon 1: 0.5*70 + 0.5*0 = 35; Body Armour: 0.5*2 + 0.5*50 = 26; Ring 1: 0.5*15 + 0.5*20 = 17.5
      expect(balRes.ranked_upgrades!.map((u) => u.slot)).toEqual(["Weapon 1", "Body Armour"]);
    } finally {
      await mock.close();
    }
  });

  it("falls back cleanly to offline_heuristic if engine fails on swap evaluation", async () => {
    const mock = await startMockEngine(() => new Error("engine down"));
    try {
      const res = await comparePobBuildsWithEngine(BUILD_A_COMPARE_XML, BUILD_B_COMPARE_XML, {
        goal: "dps",
        rank_swaps: true,
        env: { POB_ENGINE_URL: mock.url },
      });
      expect(res.calculation_method).toBe("offline_heuristic");
      expect(res.ranked_upgrades!.length).toBeGreaterThan(0);
      expect(res.ranked_upgrades![0]!.slot).toBe("Weapon 1");
    } finally {
      await mock.close();
    }
  });
});

describe("Tier 2A: data/pob-engine/ops.lua contract", () => {
  it("exposes not_counted and include_slot_impact in character op", () => {
    const lua = readFileSync(resolve(process.cwd(), "data/pob-engine/ops.lua"), "utf8");
    expect(lua).toContain("findUnmappedPassives");
    expect(lua).toContain("findUnparsedModLines");
    expect(lua).toContain("collectNotCounted");
    expect(lua).toContain("r.not_counted");
    expect(lua).toContain("args.include_slot_impact");
    expect(lua).toContain("computeSlotImpacts");
    expect(lua).toContain("r.slot_impacts");
    expect(lua).toContain("M.character(req.args or {})");
  });
});
