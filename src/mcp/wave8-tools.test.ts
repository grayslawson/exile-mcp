import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { CORE_TOOL_NAMES, classifyToolModule } from "./profile.js";
import { createExileMcpMcpHandler } from "./server.js";

const SAMPLE_POB_XML = `<?xml version="1.0" encoding="UTF-8"?>
<PathOfBuilding2>
  <Build level="92" className="Witch" ascendClassName="Stormweaver" mainSocketGroup="1">
    <PlayerStat stat="CombinedDPS" value="150000"/>
    <PlayerStat stat="TotalEHP" value="25000"/>
  </Build>
  <Tree activeSpec="1">
    <Spec nodes="100,101">
      <WeaponSet1 nodes="101"/>
      <WeaponSet2 nodes=""/>
    </Spec>
  </Tree>
  <Skills activeSkillSet="1">
    <SkillSet id="1">
      <Skill label="Spark" enabled="true" slot="Main">
        <Gem nameSpec="Spark" gemId="SparkGem" level="20" quality="20" enabled="true"/>
        <Gem nameSpec="Arcane Tempo" gemId="ArcaneTempo" level="20" quality="0" enabled="true"/>
      </Skill>
      <Skill label="Unused Default" enabled="true" source="Default Attack">
        <Gem nameSpec="Default Attack" gemId="DefaultAttack" level="1" quality="0" enabled="true"/>
        <Gem nameSpec="Rapid Attacks I" gemId="RapidAttacks" level="1" quality="0" enabled="true"/>
      </Skill>
    </SkillSet>
  </Skills>
  <Items activeItemSet="1">
    <ItemSet id="1">
      <Slot name="Weapon 1" itemId="1"/>
    </ItemSet>
    <Item id="1">Rarity: RARE
Test Wand
Withered Wand
Item Level: 82
Implicits: 0
+50 to maximum Mana
</Item>
  </Items>
  <Config activeConfigSet="1">
    <ConfigSet id="1">
      <Input name="enemyIsBoss" string="Pinnacle"/>
    </ConfigSet>
  </Config>
</PathOfBuilding2>`;

const SAMPLE_MOBALYTICS_HTML = `<!doctype html>
<html>
<head><title>Spark Stormweaver Guide | Mobalytics</title></head>
<body>
<script>
window.__PRELOADED_STATE__ = ${JSON.stringify({
  poe2State: {
    apollo: {
      graphqlV2: {
        queries: [
          {
            state: {
              data: {
                game: {
                  documents: {
                    userGeneratedDocumentBySlugifiedName: {
                      name: "Spark Stormweaver 1.0",
                      author: { name: "TestCreator" },
                      data: {
                        data: {
                          className: "Witch",
                          ascendancy: "Stormweaver",
                          patch: "1.0.1",
                          buildVariants: [
                            {
                              name: "Non-Temporalis Endgame",
                              slug: "non-temporalis-endgame",
                              pobCode: "eNpTEST_NON_TEMP",
                              solvedExileLink: "https://app.solvedexile.com/?socket=123",
                              passiveTree: {
                                mainNodeIds: [1, 2, 3],
                                weaponSet1NodeIds: [4],
                                weaponSet2NodeIds: [5],
                                weaponSet3NodeIds: [],
                              },
                              skillGroups: [
                                { activeSkill: "Spark", supports: ["Elemental Focus", "Rapid Casting"] },
                              ],
                              equipment: [
                                { slot: "Body Armour", name: "Rare Chest", rarity: "Rare", baseType: "Expert Silk Robe" },
                              ],
                            },
                            {
                              name: "Temporalis Speed",
                              slug: "temporalis-speed",
                              pobCode: "eNpTEST_TEMP",
                              passiveTree: {
                                mainNodeIds: [1, 2, 9],
                                weaponSet1NodeIds: [],
                                weaponSet2NodeIds: [],
                                weaponSet3NodeIds: [],
                              },
                              skillGroups: [
                                { activeSkill: "Blink", supports: ["Ingenuity"] },
                              ],
                              equipment: [
                                { slot: "Body Armour", name: "Temporalis", rarity: "Unique", baseType: "Silk Robe" },
                              ],
                            },
                          ],
                        },
                      },
                    },
                  },
                },
              },
            },
          },
        ],
      },
    },
  },
})};
</script>
</body>
</html>`;

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("Wave 8 MCP tool wiring (poe2_pob_mutate, poe2_pob_diff, poe2_guide_import, poe2_regex aliases)", () => {
  it("classifies all 3 new tools into lazy modules and keeps eager core untouched", () => {
    expect(classifyToolModule("poe2_pob_mutate")).toBe("pob");
    expect(classifyToolModule("poe2_pob_diff")).toBe("pob");
    expect(classifyToolModule("poe2_guide_import")).toBe("meta");
    expect(CORE_TOOL_NAMES).not.toContain("poe2_pob_mutate");
    expect(CORE_TOOL_NAMES).not.toContain("poe2_pob_diff");
    expect(CORE_TOOL_NAMES).not.toContain("poe2_guide_import");
  });

  it("mutates PoB2 XML atomically via poe2_module, omits raw XML by default, and guards file writes", async () => {
    const dir = mkdtempSync(join(tmpdir(), "exile-mcp-w8-mut-"));
    try {
      const sourcePath = join(dir, "source.xml");
      const outPath = join(dir, "mutated.xml");
      writeFileSync(sourcePath, SAMPLE_POB_XML, "utf8");

      const handle = createExileMcpMcpHandler({ profile: "core", allowLocalFiles: true });

      // 1. Compact in-memory mutation (no raw XML returned unless return_xml: true)
      const res = await handle({
        jsonrpc: "2.0",
        id: "mut-1",
        method: "tools/call",
        params: {
          name: "poe2_module",
          arguments: {
            action: "call",
            tool: "poe2_pob_mutate",
            args: {
              code_or_xml: SAMPLE_POB_XML,
              mutations: [
                { type: "set_config_input", name: "bandit", value: "None" },
                { type: "disable_group", skill: 2, enabled: false },
                { type: "clear_default_attack_supports" },
              ],
            },
          },
        },
      });
      const r1 = res?.result as {
        isError?: boolean;
        structuredContent: {
          applied: Array<{ type: string }>;
          xml_bytes: number;
          xml_sha256: string;
          xml?: string;
        };
      };
      expect(r1.isError).toBeUndefined();
      expect(r1.structuredContent.applied.map((a) => a.type)).toEqual([
        "set_config_input",
        "disable_group",
        "clear_default_attack_supports",
      ]);
      expect(r1.structuredContent.xml).toBeUndefined();
      expect(r1.structuredContent.xml_bytes).toBeGreaterThan(100);
      expect(r1.structuredContent.xml_sha256).toMatch(/^[a-f0-9]{64}$/);

      // 2. Save to new path as UTF-8 no-BOM + return_xml: true
      const saveRes = await handle({
        jsonrpc: "2.0",
        id: "mut-2",
        method: "tools/call",
        params: {
          name: "poe2_module",
          arguments: {
            action: "call",
            tool: "poe2_pob_mutate",
            args: {
              code_or_xml: sourcePath,
              mutations: [{ type: "set_config_input", name: "customFlag", value: true }],
              save_to_path: outPath,
              return_xml: true,
            },
          },
        },
      });
      const r2 = saveRes?.result as {
        isError?: boolean;
        structuredContent: { saved?: { path: string; bytes: number; sha256: string; hasBom: boolean }; xml?: string };
      };
      expect(r2.isError).toBeUndefined();
      expect(r2.structuredContent.saved?.hasBom).toBe(false);
      expect(r2.structuredContent.xml).toContain('name="customFlag" boolean="true"');
      const written = readFileSync(outPath);
      expect(written[0]).not.toBe(0xef);

      // 3. Refuse overwrite by default on existing file
      const refuseExisting = await handle({
        jsonrpc: "2.0",
        id: "mut-3",
        method: "tools/call",
        params: {
          name: "poe2_module",
          arguments: {
            action: "call",
            tool: "poe2_pob_mutate",
            args: {
              code_or_xml: sourcePath,
              mutations: [{ type: "set_config_input", name: "customFlag", value: false }],
              save_to_path: outPath,
            },
          },
        },
      });
      expect((refuseExisting?.result as { isError?: boolean }).isError).toBe(true);

      // 4. Refuse overwrite of source file even with overwrite: true
      const refuseSource = await handle({
        jsonrpc: "2.0",
        id: "mut-4",
        method: "tools/call",
        params: {
          name: "poe2_module",
          arguments: {
            action: "call",
            tool: "poe2_pob_mutate",
            args: {
              code_or_xml: sourcePath,
              mutations: [{ type: "set_config_input", name: "customFlag", value: false }],
              save_to_path: sourcePath,
              overwrite: true,
            },
          },
        },
      });
      expect((refuseSource?.result as { isError?: boolean }).isError).toBe(true);

      // 5. Reject save_to_path when allowLocalFiles is false
      const noFilesHandle = createExileMcpMcpHandler({ profile: "core", allowLocalFiles: false });
      const blocked = await noFilesHandle({
        jsonrpc: "2.0",
        id: "mut-5",
        method: "tools/call",
        params: {
          name: "poe2_module",
          arguments: {
            action: "call",
            tool: "poe2_pob_mutate",
            args: {
              code_or_xml: SAMPLE_POB_XML,
              mutations: [{ type: "set_config_input", name: "x", value: 1 }],
              save_to_path: join(dir, "blocked.xml"),
            },
          },
        },
      });
      expect((blocked?.result as { isError?: boolean }).isError).toBe(true);

      // 6. Reject unknown mutation type via Zod runtime validation
      const badMut = await handle({
        jsonrpc: "2.0",
        id: "mut-6",
        method: "tools/call",
        params: {
          name: "poe2_module",
          arguments: {
            action: "call",
            tool: "poe2_pob_mutate",
            args: {
              code_or_xml: SAMPLE_POB_XML,
              mutations: [{ type: "drop_table_builds" }],
            },
          },
        },
      });
      expect((badMut?.result as { isError?: boolean; structuredContent?: { error?: string } }).isError).toBe(true);
      expect((badMut?.result as { structuredContent?: { error?: string } }).structuredContent?.error).toBe(
        "invalid_arguments",
      );
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("diffs two PoB2 builds via poe2_pob_diff returning passive accounting, skill/gear/config diffs", async () => {
    const mutatedXml = SAMPLE_POB_XML
      .replace('level="92"', 'level="94"')
      .replace('name="enemyIsBoss" string="Pinnacle"', 'name="enemyIsBoss" string="None"')
      .replace('<Skill label="Unused Default" enabled="true"', '<Skill label="Unused Default" enabled="false"');

    const handle = createExileMcpMcpHandler({ profile: "core" });
    const res = await handle({
      jsonrpc: "2.0",
      id: "diff-1",
      method: "tools/call",
      params: {
        name: "poe2_module",
        arguments: {
          action: "call",
          tool: "poe2_pob_diff",
          args: { build_a: SAMPLE_POB_XML, build_b: mutatedXml },
        },
      },
    });
    const sc = (
      res?.result as {
        isError?: boolean;
        structuredContent: {
          meta: { level_delta: number };
          passives: { a: { effective_total: number; unspent_ws_points: { ws1: number } }; b: { effective_total: number } };
          skills: { changed_groups: Array<{ enabled_changed?: { a: boolean; b: boolean } }> };
          config: { changed: Array<{ name: string; a: string; b: string }> };
          summary: string[];
        };
      }
    );
    expect(sc.isError).toBeUndefined();
    expect(sc.structuredContent.meta.level_delta).toBe(2);
    expect(sc.structuredContent.passives.a.unspent_ws_points.ws1).toBeGreaterThanOrEqual(0);
    expect(sc.structuredContent.skills.changed_groups).toHaveLength(1);
    expect(sc.structuredContent.skills.changed_groups[0]?.enabled_changed).toEqual({ a: true, b: false });
    expect(sc.structuredContent.config.changed).toEqual([
      { name: "enemyIsBoss", status: "changed", a: "Pinnacle", b: "None" },
    ]);
    expect(sc.structuredContent.summary.length).toBeGreaterThan(0);

    // Reject missing build_b via Zod
    const bad = await handle({
      jsonrpc: "2.0",
      id: "diff-2",
      method: "tools/call",
      params: {
        name: "poe2_module",
        arguments: { action: "call", tool: "poe2_pob_diff", args: { build_a: SAMPLE_POB_XML } },
      },
    });
    expect((bad?.result as { isError?: boolean; structuredContent?: { error?: string } }).isError).toBe(true);
    expect((bad?.result as { structuredContent?: { error?: string } }).structuredContent?.error).toBe(
      "invalid_arguments",
    );
  });

  it("imports Mobalytics variants and YouTube guide links via poe2_guide_import with variant filtering", async () => {
    const mobaUrl = "https://mobalytics.gg/poe-2/profile/testcreator/builds/spark-stormweaver";
    const ytHtml = `<html><head><title>Spark Guide Video</title></head><body><script>var ytInitialPlayerResponse = {"videoDetails":{"title":"Spark 1.0 Guide","author":"TestCreator","shortDescription":"Guide: ${mobaUrl}\\nPoB: https://pobb.in/AbCd1234\\nNinja: https://poe.ninja/poe2/profile/acc/character/SparkChar"}};</script></body></html>`;

    const fetchMock = vi.fn(async (input: string | URL | Request) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
      if (url.includes("mobalytics.gg")) {
        return new Response(SAMPLE_MOBALYTICS_HTML, { status: 200, headers: { "content-type": "text/html" } });
      }
      if (url.includes("youtube.com")) {
        return new Response(ytHtml, { status: 200, headers: { "content-type": "text/html" } });
      }
      return new Response("Not found", { status: 404 });
    });
    vi.stubGlobal("fetch", fetchMock);

    const handle = createExileMcpMcpHandler({ profile: "core" });

    // 1. Direct Mobalytics import (all variants)
    const allRes = await handle({
      jsonrpc: "2.0",
      id: "gi-1",
      method: "tools/call",
      params: {
        name: "poe2_module",
        arguments: { action: "call", tool: "poe2_guide_import", args: { url: mobaUrl } },
      },
    });
    const r1 = allRes?.result as {
      isError?: boolean;
      structuredContent: {
        mobalytics_variants: Array<{ variant_name: string; pob_code?: string; solved_exile_link?: string }>;
      };
    };
    expect(r1.isError).toBeUndefined();
    expect(r1.structuredContent.mobalytics_variants).toHaveLength(2);
    expect(r1.structuredContent.mobalytics_variants[0]?.solved_exile_link).toBe(
      "https://app.solvedexile.com/?socket=123",
    );

    // 2. YouTube import filtered by variant substring
    const filteredRes = await handle({
      jsonrpc: "2.0",
      id: "gi-2",
      method: "tools/call",
      params: {
        name: "poe2_module",
        arguments: {
          action: "call",
          tool: "poe2_guide_import",
          args: { url: "https://www.youtube.com/watch?v=dQw4w9WgXcQ", variant: "non-temporalis" },
        },
      },
    });
    const r2 = filteredRes?.result as {
      isError?: boolean;
      structuredContent: {
        pob_links: Array<{ url: string }>;
        ninja_character_links: Array<{ url: string }>;
        available_variants: string[];
        mobalytics_variants: Array<{ variant_name: string; pob_code?: string }>;
      };
    };
    expect(r2.isError).toBeUndefined();
    expect(r2.structuredContent.pob_links.some((l) => l.url === "https://pobb.in/AbCd1234")).toBe(true);
    expect(r2.structuredContent.ninja_character_links).toHaveLength(1);
    expect(r2.structuredContent.available_variants).toEqual(["Non-Temporalis Endgame", "Temporalis Speed"]);
    expect(r2.structuredContent.mobalytics_variants).toHaveLength(1);
    expect(r2.structuredContent.mobalytics_variants[0]?.pob_code).toBe("eNpTEST_NON_TEMP");
  });

  it("accepts avoid, want, min_rarity, and min_waystone_drop_chance aliases on poe2_regex", async () => {
    const handle = createExileMcpMcpHandler({ profile: "core" });

    const aliasRes = await handle({
      jsonrpc: "2.0",
      id: "rx-alias",
      method: "tools/call",
      params: {
        name: "poe2_regex",
        arguments: {
          domain: "waystone",
          avoid: ["reflect"],
          min_rarity: 60,
          min_waystone_drop_chance: 100,
          max_chars: 120,
        },
      },
    });
    const canonRes = await handle({
      jsonrpc: "2.0",
      id: "rx-canon",
      method: "tools/call",
      params: {
        name: "poe2_regex",
        arguments: {
          domain: "waystone",
          exclude: ["reflect"],
          min_item_rarity: 60,
          min_waystone_drop: 100,
          max_chars: 120,
        },
      },
    });
    const aSc = (aliasRes?.result as { isError?: boolean; structuredContent: { regex: string; false_positives: number } });
    const cSc = (canonRes?.result as { isError?: boolean; structuredContent: { regex: string; false_positives: number } });
    expect(aSc.isError).toBeUndefined();
    expect(aSc.structuredContent.false_positives).toBe(0);
    expect(aSc.structuredContent.regex).toBe(cSc.structuredContent.regex);
    expect(aSc.structuredContent.regex.length).toBeGreaterThan(0);

    // Also test `want` alias via `options`
    const wantAlias = await handle({
      jsonrpc: "2.0",
      id: "rx-want",
      method: "tools/call",
      params: {
        name: "poe2_regex",
        arguments: {
          domain: "waystone",
          options: { want: ["Pack Size"] },
          max_chars: 100,
        },
      },
    });
    const wantCanon = await handle({
      jsonrpc: "2.0",
      id: "rx-want-c",
      method: "tools/call",
      params: {
        name: "poe2_regex",
        arguments: {
          domain: "waystone",
          options: { wanted_mods: ["Pack Size"] },
          max_chars: 100,
        },
      },
    });
    expect((wantAlias?.result as { structuredContent: { regex: string } }).structuredContent.regex).toBe(
      (wantCanon?.result as { structuredContent: { regex: string } }).structuredContent.regex,
    );
  });

  it("reports exact core/full schema token counts inside budgets", async () => {
    const coreHandle = createExileMcpMcpHandler({ profile: "core" });
    const fullHandle = createExileMcpMcpHandler({ profile: "full" });
    const coreTools = ((await coreHandle({ jsonrpc: "2.0", id: "c", method: "tools/list" }))?.result as { tools: unknown[] }).tools;
    const fullTools = ((await fullHandle({ jsonrpc: "2.0", id: "f", method: "tools/list" }))?.result as { tools: unknown[] }).tools;
    const coreTok = Math.ceil(JSON.stringify(coreTools).length / 4);
    const fullTok = Math.ceil(JSON.stringify(fullTools).length / 4);
    console.log(`[Wave 8 schema budget] core=${coreTools.length} tools / ${coreTok} est tokens; full=${fullTools.length} tools / ${fullTok} est tokens`);
    expect(coreTok).toBeLessThanOrEqual(2000);
    expect(fullTok).toBeLessThanOrEqual(12000);
  });
});
