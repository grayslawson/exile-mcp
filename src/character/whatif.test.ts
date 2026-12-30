import { spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import { dirname, join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { characterFromParsed, type Character } from "./model.js";
import { importBuild } from "./import.js";
import { buildEngineLuaCpath, resolveEngine, shutdownEngine } from "../pob/engine.js";
import { encodeXmlToPobCode, parsePobBuild } from "../pob/parser.js";
import { runWhatIf, toEngineChanges, whatIfGearChangeWarnings, type WhatIfChange } from "./whatif.js";

describe("whatIfGearChangeWarnings", () => {
  it("excludes granted skills (Tree:, Item:, Default Attack) from the 9-slot cap when removing an Unset Ring", () => {
    const gemSkill = (i: number) => ({
      label: `Skill ${i}`,
      enabled: true,
      main: i === 1,
      gems: [{ name: `Active Gem ${i}`, level: 20, quality: 20, enabled: true, support: false }],
    });

    const character: Character = {
      schema: 1,
      source: { kind: "pob-xml" },
      className: "Ranger",
      ascendancy: "Deadeye",
      level: 90,
      mainSkill: "Active Gem 1",
      items: [
        {
          slot: "Ring 1",
          name: "Old Unset",
          base: "Unset Ring",
          rarity: "RARE",
          corrupted: false,
          runes: [],
          mods: {
            implicit: ["Grants 1 additional Skill Slot"],
            explicit: [],
            fractured: [],
            desecrated: [],
            crafted: [],
            enchant: [],
            rune: [],
          },
        },
      ],
      skills: [
        ...Array.from({ length: 8 }, (_, idx) => gemSkill(idx + 1)),
        {
          label: "Granted Tree Skill",
          source: "Tree:12345",
          enabled: true,
          main: false,
          gems: [{ name: "Tree Skill", level: 1, quality: 0, enabled: true, support: false }],
        },
        {
          label: "Granted Item Skill",
          source: "Item:1:Rare Wand",
          enabled: true,
          main: false,
          gems: [{ name: "Item Skill", level: 18, quality: 0, enabled: true, support: false }],
        },
      ],
      passives: {
        nodeIds: [],
        weaponSet1NodeIds: [],
        weaponSet2NodeIds: [],
        attributeOverrides: { str: [], dex: [], int: [] },
      },
      jewels: [],
      config: {},
    };

    const warnings = whatIfGearChangeWarnings(character, [
      {
        type: "equip_item",
        slot: "Ring 1",
        item_text: "Rarity: RARE\nNew Ring\nBreach Ring\nImplicits: 0\n+60 to maximum Life",
      },
    ]);
    expect(warnings.some((w) => /Skill Slot/i.test(w))).toBe(false);
  });

  it("preserves skill group source from ParsedPobBuild in characterFromParsed", () => {
    const parsed = parsePobBuild(`<PathOfBuilding2>
      <Build className="Witch" ascendClassName="Infernalist" level="85"/>
      <Skills>
        <Skill enabled="true" source="Item:1:Sceptre">
          <Gem nameSpec="Skeletal Warrior" level="18" enabled="true"/>
        </Skill>
      </Skills>
    </PathOfBuilding2>`);
    const ch = characterFromParsed(parsed, { kind: "pob-xml" });
    expect(ch.skills[0]?.source).toBe("Item:1:Sceptre");
  });
});

describe("runWhatIf tankiness, exposure, sustain & charm invariants", () => {
  let server: Server | undefined;

  afterEach(async () => {
    if (server) {
      await new Promise<void>((resolve) => server!.close(() => resolve()));
      server = undefined;
    }
  });

  async function mockEngine(beforeStats: Record<string, number>, afterStats: Record<string, number>) {
    server = createServer((req, res) => {
      req.resume();
      req.on("end", () => {
        res.setHeader("content-type", "application/json");
        res.end(
          JSON.stringify({
            ok: true,
            result: {
              before: { stats: beforeStats, skills: [] },
              after: { stats: afterStats, skills: [] },
              warnings: [],
            },
          }),
        );
      });
    });
    await new Promise<void>((resolve) => server!.listen(0, resolve));
    return { POB_ENGINE_URL: `http://127.0.0.1:${(server.address() as { port: number }).port}` };
  }

  it("flags all four new regression invariants and keeps payload well under 48 KB", async () => {
    const xml = `<PathOfBuilding2>
      <Build className="Duelist" ascendClassName="Master at Arms" level="92" mainSocketGroup="1"/>
      <Tree activeSpec="1"><Spec classId="4" ascendClassId="1" treeVersion="1_0" nodes="28492,49874"/></Tree>
      <Skills>
        <Skill enabled="true"><Gem nameSpec="Eviscerate" level="20" enabled="true"/></Skill>
      </Skills>
      <Items activeItemSet="1">
        <Item id="1">Rarity: MAGIC\nGrounding Charm\nGrounding Charm\nImplicits: 1\nUsed when you become Shocked</Item>
        <Item id="2">Rarity: MAGIC\nUltimate Mana Flask\nMana Flask\nImplicits: 0</Item>
        <ItemSet id="1">
          <Slot name="Charm 1" itemId="1"/>
          <Slot name="Flask 2" itemId="2"/>
        </ItemSet>
      </Items>
    </PathOfBuilding2>`;
    const pobCode = encodeXmlToPobCode(xml);
    const env = await mockEngine(
      {
        CombinedDPS: 1_000_000,
        TotalEHP: 48_000,
        Life: 4_000,
        Armour: 32_000,
        PhysicalMaximumHitTaken: 22_000,
        FireResist: 75,
        FireResistOverCap: 30,
        ColdResist: 75,
        ColdResistOverCap: 30,
        LightningResist: 75,
        LightningResistOverCap: 30,
        ChaosResist: 75,
        LifePerSecondCost: 1_200,
        LifeLeechGainRate: 1_100,
        LifeRegenRecovery: 200,
      },
      {
        CombinedDPS: 1_250_000,
        TotalEHP: 31_000,
        Life: 4_000,
        Armour: 7_415,
        PhysicalMaximumHitTaken: 13_000,
        FireResist: 75,
        FireResistOverCap: 10,
        ColdResist: 75,
        ColdResistOverCap: 30,
        LightningResist: 75,
        LightningResistOverCap: 12,
        ChaosResist: 75,
        LifePerSecondCost: 3_500,
        LifeLeechGainRate: 507,
        LifeRegenRecovery: 150,
      },
    );

    const res = await runWhatIf(
      pobCode,
      [
        { type: "unallocate", nodes: [28492] },
        {
          type: "equip_item",
          slot: "Charm 1",
          item_text: "Rarity: MAGIC\nSilver Charm\nSilver Charm\nImplicits: 1\nUsed when you kill a Rare",
        },
        {
          type: "equip_item",
          slot: "Flask 2",
          item_text: "Rarity: UNIQUE\nCradle of Blood\nAnemic Flask\nImplicits: 0\nNo Mana Recovery",
        },
      ],
      { env },
    );

    expect(res.invariants_passed).toBe(false);
    const ids = new Set(res.invariant_regressions.map((r) => r.id));
    expect(ids.has("breaks_exposure_overcap")).toBe(true);
    expect(ids.has("breaks_self_sustain")).toBe(true);
    expect(ids.has("breaks_ailment_charm_coverage")).toBe(true);
    expect(ids.has("drops_ehp_or_armour_sharply")).toBe(true);
    expect(Buffer.byteLength(JSON.stringify(res), "utf8")).toBeLessThan(48 * 1024);
  });

  it("does not false-positive when a jewel swap improves or preserves tankiness, overcap, sustain, and immunity", async () => {
    const xml = `<PathOfBuilding2>
      <Build className="Duelist" ascendClassName="Master at Arms" level="92" mainSocketGroup="1"/>
      <Tree activeSpec="1">
        <Spec classId="4" ascendClassId="1" treeVersion="1_0" nodes="28492">
          <Sockets><Socket nodeId="26725" itemId="1"/></Sockets>
        </Spec>
      </Tree>
      <Skills>
        <Skill enabled="true"><Gem nameSpec="Eviscerate" level="20" enabled="true"/></Skill>
      </Skills>
      <Items activeItemSet="1">
        <Item id="1">Rarity: RARE\nShock Jewel\nRuby\nImplicits: 0\nImmune to Shock</Item>
        <ItemSet id="1"/>
      </Items>
    </PathOfBuilding2>`;
    const pobCode = encodeXmlToPobCode(xml);
    const env = await mockEngine(
      {
        CombinedDPS: 1_000_000,
        TotalEHP: 40_000,
        Life: 3_800,
        Armour: 24_000,
        PhysicalMaximumHitTaken: 18_000,
        FireResist: 75,
        FireResistOverCap: 20,
        ColdResist: 75,
        ColdResistOverCap: 35,
        LightningResist: 75,
        LightningResistOverCap: 35,
        ChaosResist: 75,
        LifePerSecondCost: 1_000,
        LifeLeechGainRate: 900,
        LifeRegenRecovery: 200,
      },
      {
        CombinedDPS: 1_080_000,
        TotalEHP: 46_000,
        Life: 4_000,
        Armour: 27_000,
        PhysicalMaximumHitTaken: 20_500,
        FireResist: 75,
        FireResistOverCap: 32,
        ColdResist: 75,
        ColdResistOverCap: 35,
        LightningResist: 75,
        LightningResistOverCap: 35,
        ChaosResist: 75,
        LifePerSecondCost: 1_000,
        LifeLeechGainRate: 1_100,
        LifeRegenRecovery: 220,
      },
    );

    const res = await runWhatIf(
      pobCode,
      [
        {
          type: "socket_jewel",
          node_id: 26725,
          item_text: "Rarity: RARE\nUpgraded Jewel\nRuby\nImplicits: 0\nImmune to Elemental Ailments\n+12% to Fire Resistance",
        },
      ],
      { env },
    );

    expect(res.invariants_passed).toBe(true);
    expect(res.invariant_regressions).toEqual([]);
  });
});

describe("runWhatIf multi-weapon-set / multi-skill simulation gate", () => {
  let server: Server | undefined;

  afterEach(async () => {
    if (server) {
      await new Promise<void>((resolve) => server!.close(() => resolve()));
      server = undefined;
    }
  });

  const twoSetXml = `<PathOfBuilding2>
    <Build className="Duelist" ascendClassName="Master at Arms" level="92" mainSocketGroup="1"/>
    <Tree activeSpec="1"><Spec classId="4" ascendClassId="1" treeVersion="1_0" nodes="28492"/></Tree>
    <Skills activeSkillSet="1">
      <Skill enabled="true" mainActiveSkill="1" set1="true" set2="false">
        <Gem nameSpec="Sandblast" level="20" enabled="true"/>
        <Gem nameSpec="Stun II Support" level="20" enabled="true" skillId="SupportStunII"/>
      </Skill>
      <Skill enabled="true" mainActiveSkill="1" set1="false" set2="true">
        <Gem nameSpec="Eviscerate" level="20" enabled="true"/>
        <Gem nameSpec="Rageforged II Support" level="20" enabled="true" skillId="SupportRageforgedII"/>
      </Skill>
    </Skills>
    <Items activeItemSet="1">
      <ItemSet id="1"/>
    </Items>
  </PathOfBuilding2>`;

  it("auto-evaluates WS1 + WS2, reuses primary call, and gates WS2 self-drain + 0% Exposure overcap", async () => {
    const requests: Array<{ activeWeaponSet?: number; mainSkill?: string | number }> = [];
    server = createServer((req, res) => {
      let body = "";
      req.on("data", (chunk) => (body += chunk));
      req.on("end", () => {
        const parsed = JSON.parse(body) as { args?: { activeWeaponSet?: number; mainSkill?: string | number } };
        const reqArgs = parsed.args ?? {};
        requests.push(reqArgs);
        res.setHeader("content-type", "application/json");
        const isWs2 = reqArgs.activeWeaponSet === 2 || reqArgs.mainSkill === "Eviscerate";
        if (!isWs2) {
          res.end(
            JSON.stringify({
              ok: true,
              result: {
                before: {
                  stats: {
                    CombinedDPS: 850_000,
                    TotalEHP: 44_000,
                    Armour: 26_000,
                    FireResist: 75,
                    FireResistOverCap: 35,
                    ColdResist: 75,
                    ColdResistOverCap: 35,
                    LightningResist: 75,
                    LightningResistOverCap: 35,
                    LifePerSecondCost: 600,
                    LifeLeechGainRate: 900,
                    LifeRegenRecovery: 200,
                    ManaPerSecondCost: 80,
                    ManaRegenRecovery: 120,
                  },
                  skills: [],
                },
                after: {
                  stats: {
                    CombinedDPS: 920_000,
                    TotalEHP: 45_000,
                    Armour: 28_000,
                    FireResist: 75,
                    FireResistOverCap: 30,
                    ColdResist: 75,
                    ColdResistOverCap: 32,
                    LightningResist: 75,
                    LightningResistOverCap: 30,
                    LifePerSecondCost: 600,
                    LifeLeechGainRate: 900,
                    LifeRegenRecovery: 200,
                    ManaPerSecondCost: 80,
                    ManaRegenRecovery: 120,
                  },
                  skills: [],
                },
                active_weapon_set: 1,
                main_skill: "Sandblast",
                main_socket_group: 1,
                warnings: [],
              },
            }),
          );
          return;
        }
        res.end(
          JSON.stringify({
            ok: true,
            result: {
              before: {
                stats: {
                  CombinedDPS: 1_100_000,
                  TotalEHP: 42_000,
                  Armour: 25_000,
                  FireResist: 75,
                  FireResistOverCap: 30,
                  ColdResist: 75,
                  ColdResistOverCap: 30,
                  LightningResist: 75,
                  LightningResistOverCap: 30,
                  LifePerSecondCost: 700,
                  LifeLeechGainRate: 800,
                  LifeRegenRecovery: 150,
                  ManaPerSecondCost: 50,
                  ManaRegenRecovery: 90,
                },
                skills: [],
              },
              after: {
                stats: {
                  CombinedDPS: 1_350_000,
                  TotalEHP: 39_000,
                  Armour: 24_000,
                  FireResist: 75,
                  FireResistOverCap: 0,
                  ColdResist: 75,
                  ColdResistOverCap: 30,
                  LightningResist: 75,
                  LightningResistOverCap: 30,
                  LifePerSecondCost: 1_400,
                  LifeLeechGainRate: 600,
                  LifeRegenRecovery: 150,
                  ManaPerSecondCost: 50,
                  ManaRegenRecovery: 90,
                },
                skills: [],
              },
              active_weapon_set: 2,
              main_skill: "Eviscerate",
              main_socket_group: 2,
              warnings: [],
            },
          }),
        );
      });
    });
    await new Promise<void>((resolve) => server!.listen(0, resolve));
    const env = { POB_ENGINE_URL: `http://127.0.0.1:${(server.address() as { port: number }).port}` };

    const res = await runWhatIf(
      encodeXmlToPobCode(twoSetXml),
      [{ type: "config", key: "enemyIsBoss", value: "Pinnacle" }],
      { env },
    );

    // Primary call evaluated WS1 Sandblast, reused for multi_ws_summary; only 1 extra call for WS2 Eviscerate.
    expect(requests).toHaveLength(2);
    expect(res.multi_ws_summary).toHaveLength(2);
    const ws1 = res.multi_ws_summary!.find((m) => m.skill === "Sandblast")!;
    const ws2 = res.multi_ws_summary!.find((m) => m.skill === "Eviscerate")!;
    expect(ws1).toMatchObject({
      skill: "Sandblast",
      weapon_set: 1,
      dps: 920_000,
      ehp: 45_000,
      armour: 28_000,
      worst_exposed_res_pct: 75,
      net_life_sustain_per_sec: 500,
      net_mana_sustain_per_sec: 40,
      self_drain_alert: false,
      self_drain_active: false,
      exposure_alert: false,
      exposure_under_cap: false,
    });
    expect(ws2).toMatchObject({
      skill: "Eviscerate",
      weapon_set: 2,
      dps: 1_350_000,
      ehp: 39_000,
      armour: 24_000,
      worst_exposed_res_pct: 45,
      net_life_sustain_per_sec: -650,
      net_mana_sustain_per_sec: 40,
      self_drain_alert: true,
      self_drain_active: true,
      exposure_alert: true,
      exposure_under_cap: true,
    });
    expect(res.invariants_passed).toBe(false);
    expect(res.invariant_regressions.some((r) => r.id === "breaks_self_sustain" && /WS2.*Eviscerate/i.test(r.message))).toBe(true);
    expect(res.invariant_regressions.some((r) => r.id === "breaks_exposure_overcap" && /WS2.*Eviscerate/i.test(r.message))).toBe(true);
    expect(Buffer.byteLength(JSON.stringify(res), "utf8")).toBeLessThan(48 * 1024);
  });

  it("caps evaluated skills at 4 when evaluateAllActiveSkills=true and respects evaluateAllActiveSkills=false", async () => {
    const sixSkillXml = `<PathOfBuilding2>
      <Build className="Ranger" ascendClassName="Deadeye" level="90" mainSocketGroup="1"/>
      <Skills activeSkillSet="1">
        ${Array.from({ length: 6 }, (_, idx) => `<Skill enabled="true" set1="true" set2="${idx === 1 ? "true" : "false"}"><Gem nameSpec="Skill ${idx + 1}" level="20" enabled="true"/></Skill>`).join("\n")}
      </Skills>
    </PathOfBuilding2>`;
    let callCount = 0;
    server = createServer((req, res) => {
      let body = "";
      req.on("data", (chunk) => (body += chunk));
      req.on("end", () => {
        callCount += 1;
        const parsed = JSON.parse(body) as { args?: { mainSkill?: string; activeWeaponSet?: number } };
        const snap = { stats: { CombinedDPS: 100_000, TotalEHP: 20_000, Armour: 5_000, FireResist: 75, FireResistOverCap: 35, ColdResist: 75, ColdResistOverCap: 35, LightningResist: 75, LightningResistOverCap: 35 }, skills: [] };
        res.setHeader("content-type", "application/json");
        res.end(
          JSON.stringify({
            ok: true,
            result: {
              before: snap,
              after: snap,
              active_weapon_set: parsed.args?.activeWeaponSet ?? 1,
              main_skill: parsed.args?.mainSkill ?? "Skill 1",
              warnings: [],
            },
          }),
        );
      });
    });
    await new Promise<void>((resolve) => server!.listen(0, resolve));
    const env = { POB_ENGINE_URL: `http://127.0.0.1:${(server.address() as { port: number }).port}` };

    const capped = await runWhatIf(encodeXmlToPobCode(sixSkillXml), [], { env, evaluateAllActiveSkills: true });
    expect(capped.multi_ws_summary).toHaveLength(4);
    expect(callCount).toBe(4);

    callCount = 0;
    const disabled = await runWhatIf(encodeXmlToPobCode(sixSkillXml), [], { env, evaluateAllActiveSkills: false });
    expect(disabled.multi_ws_summary).toBeUndefined();
    expect(callCount).toBe(1);
  });

  it("records per-skill error without crashing when a secondary weapon set fails", async () => {
    server = createServer((req, res) => {
      let body = "";
      req.on("data", (chunk) => (body += chunk));
      req.on("end", () => {
        const parsed = JSON.parse(body) as { args?: { activeWeaponSet?: number } };
        res.setHeader("content-type", "application/json");
        if (parsed.args?.activeWeaponSet === 2) {
          res.end(JSON.stringify({ ok: false, error: "weapon mismatch on set 2" }));
          return;
        }
        const snap = { stats: { CombinedDPS: 500_000, TotalEHP: 30_000, Armour: 15_000, FireResist: 75, FireResistOverCap: 30, ColdResist: 75, ColdResistOverCap: 30, LightningResist: 75, LightningResistOverCap: 30 }, skills: [] };
        res.end(
          JSON.stringify({
            ok: true,
            result: { before: snap, after: snap, active_weapon_set: 1, main_skill: "Sandblast", main_socket_group: 1, warnings: [] },
          }),
        );
      });
    });
    await new Promise<void>((resolve) => server!.listen(0, resolve));
    const env = { POB_ENGINE_URL: `http://127.0.0.1:${(server.address() as { port: number }).port}` };

    const res = await runWhatIf(encodeXmlToPobCode(twoSetXml), [], { env });
    expect(res.multi_ws_summary).toHaveLength(2);
    const ws1 = res.multi_ws_summary!.find((m) => m.skill === "Sandblast")!;
    const ws2 = res.multi_ws_summary!.find((m) => m.skill === "Eviscerate")!;
    expect(ws1.dps).toBe(500_000);
    expect(ws2.error).toMatch(/weapon mismatch on set 2/i);
    expect(ws2.dps).toBeNull();
    expect(ws2.self_drain_active).toBe(false);
    expect(ws2.exposure_under_cap).toBe(false);
  });

  it("flags self_drain_active and exposure_under_cap on pre-existing deadly WS2 even when delta alerts are false", async () => {
    server = createServer((req, res) => {
      let body = "";
      req.on("data", (chunk) => (body += chunk));
      req.on("end", () => {
        const parsed = JSON.parse(body) as { args?: { activeWeaponSet?: number; mainSkill?: string | number } };
        const reqArgs = parsed.args ?? {};
        res.setHeader("content-type", "application/json");
        const isWs2 = reqArgs.activeWeaponSet === 2 || reqArgs.mainSkill === "Eviscerate";
        if (!isWs2) {
          // WS1 has mild non-alerting deficits (-20 life/s, -4 mana/s) and raised max res (80%) still under cap post-Exposure (78%)
          const ws1Snap = {
            stats: {
              CombinedDPS: 900_000,
              TotalEHP: 42_000,
              Armour: 26_000,
              FireResist: 80,
              FireResistMax: 80,
              FireResistOverCap: 28,
              ColdResist: 75,
              ColdResistOverCap: 30,
              LightningResist: 75,
              LightningResistOverCap: 30,
              LifePerSecondCost: 520,
              LifeLeechGainRate: 500,
              LifeRegenRecovery: 0,
              ManaPerSecondCost: 104,
              ManaRegenRecovery: 100,
            },
            skills: [],
          };
          res.end(
            JSON.stringify({
              ok: true,
              result: { before: ws1Snap, after: ws1Snap, active_weapon_set: 1, main_skill: "Sandblast", main_socket_group: 1, warnings: [] },
            }),
          );
          return;
        }
        // Baseline WS2 matches live bug: worst_exposed_res_pct=49, net_life_sustain_per_sec=-2853.41, unchanged before/after
        const ws2Snap = {
          stats: {
            CombinedDPS: 1_400_000,
            TotalEHP: 36_000,
            Armour: 22_000,
            FireResist: 75,
            FireResistOverCap: 4,
            ColdResist: 75,
            ColdResistOverCap: 30,
            LightningResist: 75,
            LightningResistOverCap: 30,
            LifePerSecondCost: 3_500,
            LifeLeechGainRate: 646.59,
            LifeRegenRecovery: 0,
            ManaPerSecondCost: 60,
            ManaRegenRecovery: 54,
          },
          skills: [],
        };
        res.end(
          JSON.stringify({
            ok: true,
            result: { before: ws2Snap, after: ws2Snap, active_weapon_set: 2, main_skill: "Eviscerate", main_socket_group: 2, warnings: [] },
          }),
        );
      });
    });
    await new Promise<void>((resolve) => server!.listen(0, resolve));
    const env = { POB_ENGINE_URL: `http://127.0.0.1:${(server.address() as { port: number }).port}` };

    const res = await runWhatIf(encodeXmlToPobCode(twoSetXml), [], { env });
    expect(res.multi_ws_summary).toHaveLength(2);

    const ws1 = res.multi_ws_summary!.find((m) => m.skill === "Sandblast")!;
    expect(ws1).toMatchObject({
      skill: "Sandblast",
      weapon_set: 1,
      worst_exposed_res_pct: 75,
      net_life_sustain_per_sec: -20,
      net_mana_sustain_per_sec: -4,
      self_drain_alert: false,
      self_drain_active: false,
      exposure_alert: false,
      exposure_under_cap: true,
    });

    const ws2 = res.multi_ws_summary!.find((m) => m.skill === "Eviscerate")!;
    expect(ws2).toMatchObject({
      skill: "Eviscerate",
      weapon_set: 2,
      worst_exposed_res_pct: 49,
      net_life_sustain_per_sec: -2853.41,
      net_mana_sustain_per_sec: -6,
      self_drain_alert: false,
      self_drain_active: true,
      exposure_alert: false,
      exposure_under_cap: true,
    });
    expect(ws2.alerts?.some((a) => /pre-existing/i.test(a) && /49%/.test(a))).toBe(true);
    expect(ws2.alerts?.some((a) => /pre-existing/i.test(a) && /-2853\.41\/s/.test(a))).toBe(true);
    expect(ws2.alerts?.some((a) => /pre-existing/i.test(a) && /-6\/s/.test(a))).toBe(true);
  });

  it("prefers positive-DPS Sandblast + Life-cost Eviscerate over 0-DPS Shock and Awe on WS2 when simulating WS1 Shroud", async () => {
    const shroudMultiWs2Xml = `<PathOfBuilding2>
      <Build className="Duelist" ascendClassName="Master at Arms" level="95" mainSocketGroup="1"/>
      <Tree activeSpec="1"><Spec classId="4" ascendClassId="1" treeVersion="1_0" nodes="28492"/></Tree>
      <Skills activeSkillSet="1">
        <Skill enabled="true" mainActiveSkill="1" set1="true" set2="false">
          <Gem nameSpec="Shroud" level="20" enabled="true"/>
          <Gem nameSpec="Concentrated Effect Support" level="20" enabled="true" skillId="SupportConc"/>
          <Gem nameSpec="Martial Tempo Support" level="20" enabled="true" skillId="SupportTempo"/>
          <Gem nameSpec="Close Combat Support" level="20" enabled="true" skillId="SupportClose"/>
          <Gem nameSpec="Primal Armament Support" level="20" enabled="true" skillId="SupportPrimal"/>
        </Skill>
        <Skill enabled="true" mainActiveSkill="1" set1="false" set2="true">
          <Gem nameSpec="Shock and Awe" level="20" enabled="true"/>
          <Gem nameSpec="Pursuit III Support" level="20" enabled="true" skillId="SupportPursuit3"/>
          <Gem nameSpec="Martial Tempo Support" level="20" enabled="true" skillId="SupportTempo2"/>
          <Gem nameSpec="Elemental Focus Support" level="20" enabled="true" skillId="SupportEleFocus"/>
          <Gem nameSpec="Innervate Support" level="20" enabled="true" skillId="SupportInnervate"/>
          <Gem nameSpec="Longshot Support" level="20" enabled="true" skillId="SupportLongshot"/>
        </Skill>
        <Skill enabled="true" mainActiveSkill="1" set1="false" set2="true">
          <Gem nameSpec="Sandblast" level="20" enabled="true"/>
          <Gem nameSpec="Stun II Support" level="20" enabled="true" skillId="SupportStunII"/>
          <Gem nameSpec="Martial Tempo Support" level="20" enabled="true" skillId="SupportTempo3"/>
          <Gem nameSpec="Close Combat Support" level="20" enabled="true" skillId="SupportClose2"/>
          <Gem nameSpec="Brutality Support" level="20" enabled="true" skillId="SupportBrut"/>
          <Gem nameSpec="Rageforged Support" level="20" enabled="true" skillId="SupportRage"/>
        </Skill>
        <Skill enabled="true" mainActiveSkill="1" set1="false" set2="true">
          <Gem nameSpec="Eviscerate" level="20" enabled="true"/>
          <Gem nameSpec="Atalui's Bloodletting" level="20" enabled="true" skillId="SupportAtalui"/>
          <Gem nameSpec="Rageforged II Support" level="20" enabled="true" skillId="SupportRage2"/>
          <Gem nameSpec="Brutality Support" level="20" enabled="true" skillId="SupportBrut2"/>
          <Gem nameSpec="Heft Support" level="20" enabled="true" skillId="SupportHeft"/>
          <Gem nameSpec="Concentrated Effect Support" level="20" enabled="true" skillId="SupportConc2"/>
        </Skill>
      </Skills>
      <Items activeItemSet="1"><ItemSet id="1"/></Items>
    </PathOfBuilding2>`;

    const probedSkills: Array<{ ws?: number; skill?: string | number }> = [];
    server = createServer((req, res) => {
      let body = "";
      req.on("data", (chunk) => (body += chunk));
      req.on("end", () => {
        const parsed = JSON.parse(body) as { args?: { activeWeaponSet?: number; mainSkill?: string | number } };
        const reqArgs = parsed.args ?? {};
        probedSkills.push({ ws: reqArgs.activeWeaponSet, skill: reqArgs.mainSkill });
        res.setHeader("content-type", "application/json");
        const baseRes = {
          FireResist: 75,
          FireResistOverCap: 35,
          ColdResist: 75,
          ColdResistOverCap: 35,
          LightningResist: 75,
          LightningResistOverCap: 35,
        };
        if (reqArgs.mainSkill === "Sandblast") {
          const snap = {
            stats: {
              CombinedDPS: 342_953,
              TotalEHP: 42_000,
              Armour: 24_000,
              ...baseRes,
              LifePerSecondCost: 400,
              LifeLeechGainRate: 700,
              LifeRegenRecovery: 100,
            },
            skills: [],
          };
          res.end(
            JSON.stringify({
              ok: true,
              result: { before: snap, after: snap, active_weapon_set: 2, main_skill: "Sandblast", main_socket_group: 3, warnings: [] },
            }),
          );
          return;
        }
        if (reqArgs.mainSkill === "Eviscerate") {
          const snap = {
            stats: {
              CombinedDPS: 11_477_516,
              TotalEHP: 40_000,
              Armour: 22_000,
              ...baseRes,
              LifePerSecondCost: 3_628.2,
              LifeLeechGainRate: 500,
              LifeRegenRecovery: 100,
            },
            skills: [],
          };
          res.end(
            JSON.stringify({
              ok: true,
              result: { before: snap, after: snap, active_weapon_set: 2, main_skill: "Eviscerate", main_socket_group: 4, warnings: [] },
            }),
          );
          return;
        }
        if (reqArgs.mainSkill === "Shock and Awe") {
          const snap = { stats: { CombinedDPS: 0, TotalEHP: 40_000, Armour: 22_000, ...baseRes }, skills: [] };
          res.end(
            JSON.stringify({
              ok: true,
              result: { before: snap, after: snap, active_weapon_set: 2, main_skill: "Shock and Awe", main_socket_group: 2, warnings: [] },
            }),
          );
          return;
        }
        // Primary call: WS1 Shroud with per-skill DPS reported in after.skills
        const primarySnap = {
          stats: {
            CombinedDPS: 500_000,
            TotalEHP: 46_000,
            Armour: 28_000,
            ...baseRes,
            LifePerSecondCost: 0,
            LifeLeechGainRate: 500,
            LifeRegenRecovery: 100,
          },
          skills: [
            { index: 1, label: "Shroud", skill: "Shroud", main: true, CombinedDPS: 500_000 },
            { index: 2, label: "Shock and Awe", skill: "Shock and Awe", main: false, CombinedDPS: 0 },
            { index: 3, label: "Sandblast", skill: "Sandblast", main: false, CombinedDPS: 342_953 },
            { index: 4, label: "Eviscerate", skill: "Eviscerate", main: false, CombinedDPS: 11_477_516 },
          ],
        };
        res.end(
          JSON.stringify({
            ok: true,
            result: { before: primarySnap, after: primarySnap, active_weapon_set: 1, main_skill: "Shroud", main_socket_group: 1, warnings: [] },
          }),
        );
      });
    });
    await new Promise<void>((resolve) => server!.listen(0, resolve));
    const env = { POB_ENGINE_URL: `http://127.0.0.1:${(server.address() as { port: number }).port}` };

    const res = await runWhatIf(encodeXmlToPobCode(shroudMultiWs2Xml), [], {
      env,
      activeWeaponSet: 1,
      includeSkillDps: true,
    });

    expect(res.multi_ws_summary).toBeDefined();
    const names = res.multi_ws_summary!.map((m) => m.skill);
    expect(names).toContain("Shroud");
    expect(names).toContain("Sandblast");
    expect(names).toContain("Eviscerate");
    expect(names).not.toContain("Shock and Awe");

    const evisc = res.multi_ws_summary!.find((m) => m.skill === "Eviscerate")!;
    expect(evisc).toMatchObject({
      weapon_set: 2,
      dps: 11_477_516,
      net_life_sustain_per_sec: -3028.2,
      self_drain_active: true,
    });
    const sandblast = res.multi_ws_summary!.find((m) => m.skill === "Sandblast")!;
    expect(sandblast).toMatchObject({
      weapon_set: 2,
      dps: 342_953,
      self_drain_active: false,
    });
    expect(probedSkills.some((p) => p.skill === "Shock and Awe")).toBe(false);
  });

  it("keeps both Sandblast and Life-cost Eviscerate even when raw.after.skills is omitted (default skipSkillDps) and demotes meta/herald skills", async () => {
    const xml = `<PathOfBuilding2>
      <Build className="Duelist" ascendClassName="Master at Arms" level="95" mainSocketGroup="1"/>
      <Tree activeSpec="1"><Spec classId="4" ascendClassId="1" treeVersion="1_0" nodes="28492"/></Tree>
      <Skills activeSkillSet="1">
        <Skill enabled="true" mainActiveSkill="1" set1="true" set2="false">
          <Gem nameSpec="Shroud" level="20" enabled="true"/>
          <Gem nameSpec="Concentrated Effect Support" level="20" enabled="true" skillId="SupportConc"/>
        </Skill>
        <Skill enabled="true" mainActiveSkill="1" set1="false" set2="true">
          <Gem nameSpec="Herald of Thunder" level="20" enabled="true"/>
          <Gem nameSpec="Innervate Support" level="20" enabled="true" skillId="SupportInnervate"/>
          <Gem nameSpec="Longshot Support" level="20" enabled="true" skillId="SupportLongshot"/>
          <Gem nameSpec="Elemental Focus Support" level="20" enabled="true" skillId="SupportEleFocus"/>
          <Gem nameSpec="Martial Tempo Support" level="20" enabled="true" skillId="SupportTempo2"/>
        </Skill>
        <Skill enabled="true" mainActiveSkill="1" set1="false" set2="true">
          <Gem nameSpec="Cast on Critical" level="20" enabled="true"/>
          <Gem nameSpec="Comet" level="20" enabled="true"/>
          <Gem nameSpec="Concentrated Effect Support" level="20" enabled="true" skillId="SupportConc3"/>
          <Gem nameSpec="Spell Echo Support" level="20" enabled="true" skillId="SupportEcho"/>
          <Gem nameSpec="Elemental Focus Support" level="20" enabled="true" skillId="SupportEleFocus2"/>
        </Skill>
        <Skill enabled="true" mainActiveSkill="1" set1="false" set2="true">
          <Gem nameSpec="Sandblast" level="20" enabled="true"/>
          <Gem nameSpec="Stun II Support" level="20" enabled="true" skillId="SupportStunII"/>
          <Gem nameSpec="Brutality Support" level="20" enabled="true" skillId="SupportBrut"/>
          <Gem nameSpec="Martial Tempo Support" level="20" enabled="true" skillId="SupportTempo3"/>
          <Gem nameSpec="Close Combat Support" level="20" enabled="true" skillId="SupportClose2"/>
        </Skill>
        <Skill enabled="true" mainActiveSkill="1" set1="false" set2="true">
          <Gem nameSpec="Eviscerate" level="20" enabled="true"/>
          <Gem nameSpec="Lifetap" level="20" enabled="true" skillId="SupportLifetap"/>
          <Gem nameSpec="Brutality Support" level="20" enabled="true" skillId="SupportBrut2"/>
          <Gem nameSpec="Heft Support" level="20" enabled="true" skillId="SupportHeft"/>
        </Skill>
      </Skills>
      <Items activeItemSet="1"><ItemSet id="1"/></Items>
    </PathOfBuilding2>`;

    server = createServer((req, res) => {
      let body = "";
      req.on("data", (chunk) => (body += chunk));
      req.on("end", () => {
        const parsed = JSON.parse(body) as { args?: { activeWeaponSet?: number; mainSkill?: string | number } };
        const reqArgs = parsed.args ?? {};
        res.setHeader("content-type", "application/json");
        const isEvisc = reqArgs.mainSkill === "Eviscerate";
        const snap = {
          stats: {
            CombinedDPS: isEvisc ? 9_000_000 : 300_000,
            TotalEHP: 40_000,
            Armour: 22_000,
            FireResist: 75,
            FireResistOverCap: 35,
            ColdResist: 75,
            ColdResistOverCap: 35,
            LightningResist: 75,
            LightningResistOverCap: 35,
            LifePerSecondCost: isEvisc ? 2_500 : 0,
            LifeLeechGainRate: 400,
            LifeRegenRecovery: 100,
          },
          skills: [],
        };
        res.end(
          JSON.stringify({
            ok: true,
            result: {
              before: snap,
              after: snap,
              active_weapon_set: reqArgs.activeWeaponSet ?? 1,
              main_skill: reqArgs.mainSkill ?? "Shroud",
              main_socket_group: reqArgs.mainSkill === "Eviscerate" ? 5 : reqArgs.mainSkill === "Sandblast" ? 4 : 1,
              warnings: [],
            },
          }),
        );
      });
    });
    await new Promise<void>((resolve) => server!.listen(0, resolve));
    const env = { POB_ENGINE_URL: `http://127.0.0.1:${(server.address() as { port: number }).port}` };

    const res = await runWhatIf(encodeXmlToPobCode(xml), [], { env, activeWeaponSet: 1 });
    const names = res.multi_ws_summary!.map((m) => m.skill);
    expect(names).toContain("Shroud");
    expect(names).toContain("Sandblast");
    expect(names).toContain("Eviscerate");
    expect(res.multi_ws_summary!.find((m) => m.skill === "Eviscerate")?.self_drain_active).toBe(true);
    expect(res.multi_ws_summary!.length).toBeLessThanOrEqual(4);
  });
});

describe("Wave 3 systemic guards: socket-bound runes, non-Shaman Bonded hygiene, gem silent-drop & 9-group note", () => {
  let server: Server | undefined;

  afterEach(async () => {
    if (server) {
      await new Promise<void>((resolve) => server!.close(() => resolve()));
      server = undefined;
    }
  });

  it("detects Uhtred's Sidereus via 'Can roll Chronomancy modifiers', flags socket-count discrepancy, and ignores Grasping Mail base implicit", async () => {
    const xml = `<PathOfBuilding2>
      <Build className="Duelist" ascendClassName="Master at Arms" level="94" mainSocketGroup="1"/>
      <Tree activeSpec="1"><Spec classId="4" ascendClassId="1" treeVersion="1_0" nodes="28492"/></Tree>
      <Skills>
        <Skill enabled="true"><Gem nameSpec="Eviscerate" level="20" enabled="true"/></Skill>
      </Skills>
      <Items activeItemSet="1"><ItemSet id="1"/></Items>
    </PathOfBuilding2>`;
    const snap = { stats: { CombinedDPS: 1_000_000, TotalEHP: 40_000 }, skills: [] };
    server = createServer((req, res) => {
      req.resume();
      req.on("end", () => {
        res.setHeader("content-type", "application/json");
        res.end(JSON.stringify({ ok: true, result: { before: snap, after: snap, warnings: [] } }));
      });
    });
    await new Promise<void>((resolve) => server!.listen(0, resolve));
    const env = { POB_ENGINE_URL: `http://127.0.0.1:${(server.address() as { port: number }).port}` };

    const glyphLeagueBoots = [
      "Rarity: RARE",
      "Glyph League",
      "Secutor Greaves",
      "Sockets: S S",
      "Rune: Soul Core of Tacati",
      "Rune: Soul Core of Tacati",
      "Implicits: 3",
      "{enchant}{rune}Can roll Chronomancy modifiers",
      "{enchant}{rune}+12% to Chaos Resistance",
      "{enchant}{rune}+12% to Chaos Resistance",
      "35% increased Movement Speed",
    ].join("\n");

    const res = await runWhatIf(
      encodeXmlToPobCode(xml),
      [{ type: "equip_item", slot: "Boots", item_text: glyphLeagueBoots }],
      { env },
    );

    expect(
      res.warnings.some((w) =>
        /Socket-bound rune on Boots \(Uhtred's Sidereus — "Can roll Chronomancy modifiers"\): permanently locks 1 socket/i.test(w),
      ),
    ).toBe(true);
    expect(
      res.warnings.some((w) =>
        /Socket-count discrepancy on Boots:.*2 socket\(s\).*2 other rune\(s\).*Uhtred's Sidereus.*requires 3 total sockets/i.test(w),
      ),
    ).toBe(true);

    // Also verify Grasping Mail's "Can roll Ring Modifiers" does NOT false-positive as a socket-bound rune,
    // while explicit Rune: entries like Legacy of Greymake / Raven-Touched Shard / Cadigan's Epiphany / of Aldur DO warn.
    const graspingMail = [
      "Rarity: RARE",
      "Grasp Shell",
      "Grasping Mail",
      "Sockets: S S",
      "Implicits: 1",
      "Can roll Ring Modifiers",
      "+80 to maximum Life",
    ].join("\n");
    const legacyHelm = [
      "Rarity: RARE",
      "Iron Crown",
      "Greathelm",
      "Sockets: S",
      "Rune: Legacy of Greymake",
      "Implicits: 0",
    ].join("\n");
    const mailRes = await runWhatIf(
      encodeXmlToPobCode(xml),
      [
        { type: "equip_item", slot: "Body Armour", item_text: graspingMail },
        { type: "equip_item", slot: "Helmet", item_text: legacyHelm },
      ],
      { env },
    );
    expect(mailRes.warnings.some((w) => /Body Armour/.test(w) && /Socket-bound/i.test(w))).toBe(false);
    expect(mailRes.warnings.some((w) => /Socket-bound rune on Helmet \(Legacy of Greymake\)/i.test(w))).toBe(true);
  });

  it("sets bonded_active=false and strips Bonded: lines on non-Shaman builds while keeping them on Shaman", async () => {
    const mkXml = (className: string, ascendancy: string) => `<PathOfBuilding2>
      <Build className="${className}" ascendClassName="${ascendancy}" level="92" mainSocketGroup="1"/>
      <Tree activeSpec="1"><Spec classId="4" ascendClassId="1" treeVersion="1_0" nodes="28492"/></Tree>
      <Skills>
        <Skill enabled="true"><Gem nameSpec="Eviscerate" level="20" enabled="true"/></Skill>
      </Skills>
      <Items activeItemSet="1"><ItemSet id="1"/></Items>
    </PathOfBuilding2>`;
    const snap = { stats: { CombinedDPS: 900_000, TotalEHP: 35_000 }, skills: [] };
    server = createServer((req, res) => {
      req.resume();
      req.on("end", () => {
        res.setHeader("content-type", "application/json");
        res.end(
          JSON.stringify({
            ok: true,
            result: {
              before: snap,
              after: snap,
              warnings: ["Bonded: +20% increased Armour Break applied"],
            },
          }),
        );
      });
    });
    await new Promise<void>((resolve) => server!.listen(0, resolve));
    const env = { POB_ENGINE_URL: `http://127.0.0.1:${(server.address() as { port: number }).port}` };

    const bootsWithBonded = [
      "Rarity: RARE",
      "Storm Treads",
      "Secutor Greaves",
      "Sockets: S",
      "Rune: Soul Core of Tacati",
      "Implicits: 2",
      "{enchant}{rune}+12% to Chaos Resistance",
      "{enchant}{rune}Bonded: +20% to Chaos Resistance",
      "35% increased Movement Speed",
    ].join("\n");

    const masterRes = await runWhatIf(
      encodeXmlToPobCode(mkXml("Duelist", "Master at Arms")),
      [{ type: "equip_item", slot: "Boots", item_text: bootsWithBonded }],
      { env },
    );
    expect(masterRes.bonded_active).toBe(false);
    const echoed = (masterRes.changes_applied[0] as { item_text?: string }).item_text ?? "";
    expect(echoed).not.toMatch(/Bonded:/i);
    expect(echoed).toContain("Implicits: 1");
    expect(masterRes.warnings.some((w) => /Bonded:/i.test(w))).toBe(false);

    const shamanRes = await runWhatIf(
      encodeXmlToPobCode(mkXml("Druid", "Shaman")),
      [{ type: "equip_item", slot: "Boots", item_text: bootsWithBonded }],
      { env },
    );
    expect(shamanRes.bonded_active).toBe(true);
    const shamanEchoed = (shamanRes.changes_applied[0] as { item_text?: string }).item_text ?? "";
    expect(shamanEchoed).toMatch(/Bonded:/i);
  });

  it("warns when a gem add/swap fails to match/load in post-simulation output and surfaces note on 9-group warning", async () => {
    const baseXml = `<PathOfBuilding2>
      <Build className="Witch" ascendClassName="Infernalist" level="90" mainSocketGroup="1"/>
      <Tree activeSpec="1"><Spec classId="5" ascendClassId="1" treeVersion="1_0" nodes="28492"/></Tree>
      <Skills>
        <Skill enabled="true"><Gem nameSpec="Comet" level="20" enabled="true"/></Skill>
        <Skill enabled="true" source="Item:1:Rare Sceptre"><Gem nameSpec="Skeletal Warrior" level="18" enabled="true"/></Skill>
        <Skill enabled="true"><Gem nameSpec="Cast on Critical" level="20" enabled="true"/></Skill>
      </Skills>
      <Items activeItemSet="1"><ItemSet id="1"/></Items>
    </PathOfBuilding2>`;
    const seenArgs: Array<{ exportXml?: boolean }> = [];
    server = createServer((req, res) => {
      let body = "";
      req.on("data", (c) => (body += c));
      req.on("end", () => {
        const parsed = JSON.parse(body) as { args?: { exportXml?: boolean } };
        seenArgs.push(parsed.args ?? {});
        const snap = {
          stats: { CombinedDPS: 500_000, TotalEHP: 30_000 },
          skills: [{ index: 1, label: "Comet", skill: "Comet", main: true, CombinedDPS: 500_000 }],
        };
        res.setHeader("content-type", "application/json");
        res.end(
          JSON.stringify({
            ok: true,
            result: {
              before: snap,
              after: snap,
              // Simulate engine silently dropping the malformed gemId from exported XML
              xml: baseXml,
              warnings: ["Build uses 10 active skill slots (9 base skill slot cap exceeded)."],
            },
          }),
        );
      });
    });
    await new Promise<void>((resolve) => server!.listen(0, resolve));
    const env = { POB_ENGINE_URL: `http://127.0.0.1:${(server.address() as { port: number }).port}` };

    const res = await runWhatIf(
      encodeXmlToPobCode(baseXml),
      [{ type: "gem", action: "add", group: 1, gem: "Metadata/Items/Gems/SupportGemFake" }],
      { env },
    );

    expect(seenArgs[0]?.exportXml).toBe(true);
    expect("export_code" in res).toBe(false);
    expect(res.warnings.some((w) => /internal gemId path/i.test(w))).toBe(true);
    expect(res.warnings.some((w) => /did not appear in post-simulation skill groups/i.test(w))).toBe(true);
    expect(res.warnings.some((w) => /Item-granted skills.*do not consume the 9 base gem skill slots/i.test(w))).toBe(true);
  });
});

describe("Weapon Set 3 native support", () => {
  let server: Server | undefined;

  afterEach(async () => {
    shutdownEngine();
    if (server) {
      await new Promise<void>((resolve) => server!.close(() => resolve()));
      server = undefined;
    }
  });

  it("maps weapon_set 3 in toEngineChanges and rejects out-of-range values", () => {
    const mapped = toEngineChanges([
      { type: "allocate", nodes: ["Feathered Fletching"], weapon_set: 0 },
      { type: "allocate", nodes: ["Feathered Fletching"], weapon_set: 1 },
      { type: "allocate", nodes: ["Feathered Fletching"], weapon_set: 2 },
      { type: "allocate", nodes: ["Feathered Fletching"], weapon_set: 3 },
    ]);
    expect(mapped).toEqual([
      { kind: "nodes", add: ["Feathered Fletching"], weaponSet: 0 },
      { kind: "nodes", add: ["Feathered Fletching"], weaponSet: 1 },
      { kind: "nodes", add: ["Feathered Fletching"], weaponSet: 2 },
      { kind: "nodes", add: ["Feathered Fletching"], weaponSet: 3 },
    ]);

    for (const bad of [4, -1, 1.5, Number.NaN, "3", null] as unknown[]) {
      expect(
        () => toEngineChanges([{ type: "allocate", nodes: ["A"], weapon_set: bad as 0 | 1 | 2 | 3 } as WhatIfChange]),
        `expected weapon_set=${String(bad)} to throw`,
      ).toThrow(/weapon_set must be 0 \(global\), 1 \(Weapon Set 1\), 2 \(Weapon Set 2\), or 3 \(Weapon Set 3\)/);
    }
  });

  it("forwards active_weapon_set=3, auto-probes WS1/WS2/WS3 in multi_ws_summary, and rejects invalid active_weapon_set", async () => {
    const threeSetXml = `<PathOfBuilding2>
      <Build className="Duelist" ascendClassName="Master at Arms" level="94" mainSocketGroup="1"/>
      <Tree activeSpec="1">
        <Spec classId="4" ascendClassId="1" treeVersion="1_0" nodes="28492">
          <WeaponSet3 nodes="28492"/>
        </Spec>
      </Tree>
      <Skills activeSkillSet="1">
        <Skill enabled="true" mainActiveSkill="1" set1="true" set2="false" set3="false">
          <Gem nameSpec="Sandblast" level="20" enabled="true"/>
          <Gem nameSpec="Stun II Support" level="20" enabled="true" skillId="SupportStunII"/>
        </Skill>
        <Skill enabled="true" mainActiveSkill="1" set1="false" set2="true" set3="false">
          <Gem nameSpec="Eviscerate" level="20" enabled="true"/>
          <Gem nameSpec="Rageforged II Support" level="20" enabled="true" skillId="SupportRageforgedII"/>
        </Skill>
        <Skill enabled="true" mainActiveSkill="1" set1="false" set2="false" set3="true">
          <Gem nameSpec="Infernal Cry" level="20" enabled="true"/>
        </Skill>
      </Skills>
      <Items activeItemSet="1"><ItemSet id="1" weaponSet="1"/></Items>
    </PathOfBuilding2>`;

    const seen: Array<{ activeWeaponSet?: number; mainSkill?: string | number; changes?: unknown[] }> = [];
    server = createServer((req, res) => {
      let body = "";
      req.on("data", (c) => (body += c));
      req.on("end", () => {
        const parsed = JSON.parse(body) as {
          args?: { activeWeaponSet?: number; mainSkill?: string | number; changes?: unknown[] };
        };
        const args = parsed.args ?? {};
        seen.push(args);
        const ws = args.activeWeaponSet ?? 1;
        const baseRes = {
          FireResist: 75,
          FireResistOverCap: 35,
          ColdResist: 75,
          ColdResistOverCap: 35,
          LightningResist: 75,
          LightningResistOverCap: 35,
        };
        const snap =
          ws === 3
            ? {
                stats: {
                  CombinedDPS: 180_000,
                  TotalEHP: 41_000,
                  Armour: 25_000,
                  ...baseRes,
                  FireResistOverCap: 5,
                  ManaPerSecondCost: 40,
                  ManaRegenRecovery: 30,
                },
                skills: [],
              }
            : ws === 2
              ? {
                  stats: {
                    CombinedDPS: 1_200_000,
                    TotalEHP: 42_000,
                    Armour: 24_000,
                    ...baseRes,
                    ManaPerSecondCost: 40,
                    ManaRegenRecovery: 80,
                  },
                  skills: [],
                }
              : {
                  stats: {
                    CombinedDPS: 800_000,
                    TotalEHP: 44_000,
                    Armour: 26_000,
                    ...baseRes,
                    ManaPerSecondCost: 40,
                    ManaRegenRecovery: 80,
                  },
                  skills: [],
                };
        res.setHeader("content-type", "application/json");
        res.end(
          JSON.stringify({
            ok: true,
            result: {
              before: snap,
              after: snap,
              active_weapon_set: ws,
              main_skill:
                typeof args.mainSkill === "string"
                  ? args.mainSkill
                  : ws === 3
                    ? "Infernal Cry"
                    : ws === 2
                      ? "Eviscerate"
                      : "Sandblast",
              main_socket_group: ws,
              warnings: [],
            },
          }),
        );
      });
    });
    await new Promise<void>((resolve) => server!.listen(0, resolve));
    const env = { POB_ENGINE_URL: `http://127.0.0.1:${(server.address() as { port: number }).port}` };
    const code = encodeXmlToPobCode(threeSetXml);

    const res = await runWhatIf(
      code,
      [{ type: "allocate", nodes: [28492], weapon_set: 3 }],
      { env, activeWeaponSet: 3, mainSkill: "Infernal Cry" },
    );
    expect(seen[0]?.activeWeaponSet).toBe(3);
    expect(seen[0]?.changes).toEqual([{ kind: "nodes", add: [28492], weaponSet: 3 }]);
    expect(res.active_weapon_set).toBe(3);
    expect(res.multi_ws_summary).toHaveLength(3);
    const wsSets = res.multi_ws_summary!.map((m) => m.weapon_set).sort();
    expect(wsSets).toEqual([1, 2, 3]);
    const ws3 = res.multi_ws_summary!.find((m) => m.weapon_set === 3)!;
    expect(ws3).toMatchObject({
      skill: "Infernal Cry",
      weapon_set: 3,
      dps: 180_000,
      ehp: 41_000,
      armour: 25_000,
      worst_exposed_res_pct: 50,
      exposure_under_cap: true,
      net_mana_sustain_per_sec: -10,
      self_drain_active: true,
    });

    for (const bad of [0, 4, -1, 1.5, "3"] as unknown[]) {
      await expect(
        runWhatIf(code, [], { env, activeWeaponSet: bad as 1 | 2 | 3 }),
        `expected activeWeaponSet=${String(bad)} to throw`,
      ).rejects.toThrow(/active_weapon_set must be 1 \(Weapon Set 1\), 2 \(Weapon Set 2\), or 3 \(Weapon Set 3\)/);
    }
  });

  it("evaluates active_weapon_set=3 and serializes <WeaponSet3> natively in local LuaJIT + PoB2", async () => {
    const cfg = resolveEngine();
    if (cfg.mode !== "local") return;

    const fixtureCode = readFileSync(
      new URL("../eval/fixtures/pobs/deadeye-lightning-arrow.pob", import.meta.url),
      "utf8",
    ).trim();
    const baseXml = (await importBuild(fixtureCode)).xml;
    const w1Id = baseXml.match(/<Slot\b[^>]*name="Weapon 1"[^>]*itemId="(\d+)"/)?.[1];
    const w2Id = baseXml.match(/<Slot\b[^>]*name="Weapon 2"[^>]*itemId="(\d+)"/)?.[1];
    expect(w1Id).toBeTruthy();

    // 1. Mirroring when Weapon 1/2 Set 3 slots are empty (locked-weapon mode)
    const ws3Mirrored = await runWhatIf(
      baseXml,
      [{ type: "allocate", nodes: ["Feathered Fletching"], weapon_set: 3 }],
      { activeWeaponSet: 3 },
    );
    expect(ws3Mirrored.engine).toBe("local");
    expect(ws3Mirrored.active_weapon_set).toBe(3);
    expect(ws3Mirrored.dps.main_skill.after).toBeGreaterThan(ws3Mirrored.dps.main_skill.before ?? 0);
    expect(ws3Mirrored.warnings.some((w) => /mirrored Weapon 1\/Weapon 2 into Weapon 1\/2 Set 3/i.test(w))).toBe(true);
    expect(ws3Mirrored.warnings.some((w) => /active weapon set is Weapon Set 1/i.test(w))).toBe(false);

    // 2. Populated Weapon 1/2 Set 3 slots evaluate cleanly with no mirror or inactive-set warning
    const triSetXml = /name="Weapon 1 Set 3"/.test(baseXml)
      ? baseXml
          .replace(/(<Slot\b[^>]*name="Weapon 1 Set 3"[^>]*itemId=")\d+(")/, `$1${w1Id}$2`)
          .replace(/(<Slot\b[^>]*name="Weapon 2 Set 3"[^>]*itemId=")\d+(")/, `$1${w2Id ?? "0"}$2`)
      : baseXml.replace(
          /(<Slot\b[^>]*name="Weapon 2 Swap"[^>]*\/>)/,
          `$1\n\t\t\t<Slot itemPbURL="" name="Weapon 1 Set 3" itemId="${w1Id}"/>\n\t\t\t<Slot itemPbURL="" name="Weapon 2 Set 3" itemId="${w2Id ?? "0"}"/>`,
        );
    const ws3Direct = await runWhatIf(
      triSetXml,
      [{ type: "allocate", nodes: ["Feathered Fletching"], weapon_set: 3 }],
      { activeWeaponSet: 3 },
    );
    expect(ws3Direct.active_weapon_set).toBe(3);
    expect(ws3Direct.dps.main_skill.after).toBeGreaterThan(ws3Direct.dps.main_skill.before ?? 0);
    expect(
      ws3Direct.warnings.some((w) =>
        /active weapon set|cannot use Weapon Set 3|mirrored Weapon|Engine baseline DPS.*differs/i.test(w),
      ),
    ).toBe(false);

    // 3. Allocating on inactive WS3 while WS1 is active warns clearly
    const ws3WhileWs1 = await runWhatIf(
      triSetXml,
      [{ type: "allocate", nodes: ["Feathered Fletching"], weapon_set: 3 }],
      { activeWeaponSet: 1 },
    );
    expect(ws3WhileWs1.active_weapon_set).toBe(1);
    expect(ws3WhileWs1.dps.main_skill.after).toBe(ws3WhileWs1.dps.main_skill.before);
    expect(ws3WhileWs1.warnings.some((w) => /Weapon Set 3.*active weapon set is Weapon Set 1/i.test(w))).toBe(true);

    // 4. Split-skill auto-select picks a WS3-dedicated skill when WS1 skill cannot use Set 3
    const splitWs3Xml = triSetXml
      .replace(
        /(<Skill\b[^>]*)(>(?:(?!<\/Skill>)[\s\S])*?nameSpec="Lightning Arrow")/,
        '$1 set1="true" set2="false" set3="false"$2',
      )
      .replace(
        /(<Skill\b[^>]*)(>(?:(?!<\/Skill>)[\s\S])*?nameSpec="Lightning Rod")/,
        '$1 set1="false" set2="false" set3="true"$2',
      );
    const ws3AutoSkill = await runWhatIf(
      splitWs3Xml,
      [{ type: "allocate", nodes: ["Feathered Fletching"], weapon_set: 3 }],
      { activeWeaponSet: 3 },
    );
    expect(ws3AutoSkill.active_weapon_set).toBe(3);
    expect(ws3AutoSkill.dps.main_skill.skill).toBe("Lightning Rod");
    expect(ws3AutoSkill.dps.main_skill.after).toBeGreaterThan(ws3AutoSkill.dps.main_skill.before ?? 0);
    expect(ws3AutoSkill.warnings.some((w) => /auto-selected 'Lightning Rod'.*Weapon Set 3/i.test(w))).toBe(true);

    // 5. Verify ops.lua + PoB2 SaveDB("code") sets allocMode == 3 and serializes <WeaponSet3 nodes="..."/>
    shutdownEngine();
    const runtime = existsSync(join(dirname(cfg.src), "runtime", "lua"))
      ? join(dirname(cfg.src), "runtime")
      : cfg.src;
    const engineDir = join(process.cwd(), "data", "pob-engine");
    const luaCheck = `
      local rawLoadfile = loadfile
      local function loadfileStripped(name, ...)
        if not name then return rawLoadfile(name, ...) end
        local f = io.open(name, "rb")
        if not f and (name == "HeadlessWrapper.lua" or name == "_SimpleGraphic.def.lua") then f = io.open(os.getenv("ENGINE_DIR") .. "/" .. name, "rb") end
        if not f then return nil, "cannot open " .. name end
        local src = f:read("*a"); f:close()
        return loadstring((src:gsub("^#[^\\n]*", "")), "@" .. name)
      end
      loadfile = loadfileStripped
      dofile = function(name) local f, err = loadfileStripped(name); if not f then error(err, 0) end return f() end
      dofile("HeadlessWrapper.lua")
      local dkjson = require("dkjson")
      local ops = dofile(os.getenv("ENGINE_DIR") .. "/ops.lua")
      local xml = io.stdin:read("*a")
      ops.handle({ op = "character", key = "ws3init", xml = xml, args = {} })
      local n3
      for id, node in pairs(build.spec.nodes) do
        if not node.alloc and not node.ascendancyName and node.type == "Notable" and node.dn and node.path and (node.pathDist or 1000) <= 4 then
          if not n3 or id < n3.id then n3 = { id = id, name = node.dn } end
        end
      end
      assert(n3, "expected a nearby unallocated notable")
      local res = ops.handle({
        op = "whatif", key = "ws3save", xml = xml,
        args = {
          skipSkillDps = true,
          activeWeaponSet = 3,
          changes = { { kind = "nodes", add = { n3.id }, weaponSet = 3 } },
          exportXml = true,
        },
      })
      io.stdout:write("@@" .. dkjson.encode({
        id = n3.id,
        allocMode = build.spec.nodes[n3.id].allocMode,
        activeWeaponSet = res.active_weapon_set,
        xml = res.xml,
      }) .. "\\n")
    `;
    const proc = spawnSync(cfg.luajit, ["-e", luaCheck], {
      cwd: cfg.src,
      input: triSetXml,
      encoding: "utf8",
      timeout: 120_000,
      env: {
        ...process.env,
        ENGINE_DIR: engineDir,
        LUA_PATH: `${[join(runtime, "lua", "?.lua"), join(runtime, "lua", "?", "init.lua"), "./?.lua"].join(";")};;`,
        LUA_CPATH: buildEngineLuaCpath(runtime, process.platform, process.env.LUA_CPATH),
      },
    });
    expect(proc.status, proc.stderr).toBe(0);
    const jsonLine = proc.stdout.split(/\r?\n/).find((l) => l.startsWith("@@"));
    expect(jsonLine).toBeTruthy();
    const out = JSON.parse(jsonLine!.slice(2)) as {
      id: number;
      allocMode: number;
      activeWeaponSet: number;
      xml: string;
    };
    expect(out.allocMode).toBe(3);
    expect(out.activeWeaponSet).toBe(3);
    const parsedOut = parsePobBuild(out.xml);
    expect(parsedOut.weaponSet3NodeIds).toContain(out.id);
  }, 180_000);
});
