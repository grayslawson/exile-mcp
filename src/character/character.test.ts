import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { deflateSync } from "node:zlib";
import { afterEach, describe, expect, it } from "vitest";
import { CloudflareBlockedError, importBuild, importCharacter, NinjaCharacterUrlError } from "./import.js";
import { modsFromItemText } from "./model.js";
import { ninjaJsonToXml, resolveNinjaClassIds } from "./ninja.js";
import { toEngineChanges, whatIfGearChangeWarnings, whatIfWarnings, runWhatIf, computeCharacter, type WhatIfChange } from "./whatif.js";
import { buildEngineLuaCpath, EngineError, findLuajit, NoEngineError, resolveEngine, resolvePobSrc, runOp, shutdownEngine } from "../pob/engine.js";
import { decodePobCodeToXml, parsePobBuild } from "../pob/parser.js";

const fixDir = new URL("../eval/fixtures/pobs/", import.meta.url);
const pobCode = readFileSync(new URL("deadeye-lightning-arrow.pob", fixDir), "utf8").trim();
const ninja = readFileSync(new URL("./fixtures/ninja-character.json", import.meta.url), "utf8");
const noEngine = { env: { POB_ENGINE_URL: "", EXILE_MCP_POB_SRC: "", APPDATA: join(tmpdir(), "no-such-appdata"), LUAJIT: "" } };

describe("character import", () => {
  it("imports a PoB export code into the canonical model", async () => {
    const { character, build } = await importCharacter(pobCode);
    expect(build.generated).toBe(false);
    expect(character.className).toBe("Ranger");
    expect(character.ascendancy).toBe("Deadeye");
    expect(character.mainSkill).toBe("Lightning Arrow");
    expect(character.items.length).toBeGreaterThan(5);
    expect(character.skills.some((s) => s.main && s.gems.some((g) => g.support))).toBe(true);
    expect(character.passives.nodeIds.length).toBeGreaterThan(50);
    expect(character.computed?.source).toBe("pob-export");
    expect(character.computed?.stats.Life).toBe(1778);
  });

  it("imports raw XML and a local file path identically", async () => {
    const xml = (await importBuild(pobCode)).xml.trim();
    const dir = mkdtempSync(join(tmpdir(), "chr-"));
    const file = join(dir, "b.xml");
    writeFileSync(file, xml);
    const viaFile = await importBuild(file);
    expect(viaFile.source.kind).toBe("file");
    expect(viaFile.xml).toBe(xml);
    expect((await importBuild(xml)).source.kind).toBe("pob-xml");
    expect((await importBuild(deflateSync(Buffer.from(xml)).toString("base64"))).xml).toBe(xml);
  });

  it("splits item mods by kind", () => {
    const m = modsFromItemText("Rarity: RARE\nX\nY\nImplicits: 2\n{enchant}{rune}+12% to Fire Resistance\n5% increased Damage\n{fractured}+3 to Level\n{desecrated}Desec mod\n{crafted}Crafted mod\nPlain mod");
    expect(m).toMatchObject({ rune: ["+12% to Fire Resistance"], implicit: ["5% increased Damage"], fractured: ["+3 to Level"], desecrated: ["Desec mod"], crafted: ["Crafted mod"], explicit: ["Plain mod"] });
  });

  it("converts raw poe.ninja character JSON with PoB class ids, jewels, and stats", async () => {
    const { character, build } = await importCharacter(ninja);
    expect(build.generated).toBe(true);
    expect(build.calculable).toBe(true);
    expect(build.xml).toContain('classId="2" ascendClassId="1"');
    expect(character.source.kind).toBe("poe.ninja-json");
    expect(character.className).toBe("Ranger");
    expect(character.ascendancy).toBe("Deadeye");
    const bow = character.items.find((i) => i.slot === "Weapon 1")!;
    expect(bow.mods.fractured).toEqual(["+5% to Critical Damage Bonus"]);
    expect(bow.mods.desecrated).toEqual(["10% increased Attack Speed"]);
    const helm = character.items.find((i) => i.slot === "Helmet")!;
    expect(helm.mods.rune).toEqual(["+12% to Fire Resistance"]);
    expect(helm.mods.enchant).toEqual(["+10 to Dexterity"]);
    expect(character.skills[0]!.gems.map((g) => [g.name, g.support])).toEqual([["Lightning Arrow", false], ["Pierce I", true]]);
    // Known class now reaches the engine (and throws NoEngineError when none is configured)
    await expect(runWhatIf(ninja, [], noEngine)).rejects.toBeInstanceOf(NoEngineError);
    // Unknown class has no PoB class ids and still throws a clear class-id error
    const unknownClassNinja = JSON.stringify({ character: { name: "Mystery", class: "UnmappedClass", level: 90, equipment: [] } });
    await expect(runWhatIf(unknownClassNinja, [], noEngine)).rejects.toThrow(/class ids/);

    // Resolves newer PoE2 ascendancies and emits PlayerStat + Jewel sockets
    expect(resolveNinjaClassIds("Spirit Walker", "Spirit Walker")).toMatchObject({ className: "Huntress", ascendancy: "Spirit Walker", classId: 8, ascendClassId: 2 });
    const richXml = ninjaJsonToXml({
      character: {
        name: "Rich",
        class: "Spirit Walker",
        level: 95,
        stats: { dps: 123456, life: 2400 },
        jewels: [{ nodeId: 26725, typeLine: "Emerald", rarity: "Rare", explicitMods: ["+10% to Critical Hit Chance"] }],
        passives: { hashes: [26725] },
      },
    });
    expect(richXml).toContain('classId="8" ascendClassId="2"');
    expect(richXml).toContain('<PlayerStat stat="CombinedDPS" value="123456"/>');
    expect(richXml).toContain('<Socket nodeId="26725"');
  });

  it("tells the agent what to pass instead of a poe.ninja character URL", async () => {
    for (const url of [
      "https://poe.ninja/poe2/builds/forbiddenrites/character/acct-1234/Name",
      "https://poe.ninja/poe2/profile/acct-1234/character/Name",
      "https://poe2.ninja/poe2/builds/forbiddenrites/character/acct-1234/Name",
    ]) {
      await expect(importBuild(url)).rejects.toThrow(NinjaCharacterUrlError);
      await expect(importBuild(url)).rejects.toThrow(/Export to PoB/);
    }
  });

  it("strips markdown fences, backticks, quotes, and whitespace from PoB codes and XML", async () => {
    const xml = (await importBuild(pobCode)).xml.trim();
    const wrappedInputs = [
      `\`\`\`\n${pobCode}\n\`\`\``,
      `\`\`\`pob\n  ${pobCode}  \n\`\`\``,
      `\`${pobCode}\``,
      `"${pobCode}"`,
      `'${pobCode}'`,
      `  "\`${pobCode}\`"  \n`,
      `\`\`\`xml\n${xml}\n\`\`\``,
    ];
    for (const input of wrappedInputs) {
      const res = await importBuild(input);
      expect(res.xml.trim()).toBe(xml);
      expect(res.generated).toBe(false);
    }
  });

  it("extracts share URLs from markdown links, prose, punctuation, and wrappers", async () => {
    const dir = mkdtempSync(join(tmpdir(), "chr-wrap-"));
    const fetchImpl = (async () => new Response(`<html><textarea>${pobCode}</textarea></html>`, { status: 200 })) as unknown as typeof fetch;
    for (const input of [
      "Check out [my Deadeye](https://pobb.in/WrapTest1) please!",
      "Here is the build: https://pobb.in/WrapTest2.",
      "`https://pobb.in/WrapTest3`",
      "<https://pobb.in/WrapTest4>",
      "\"https://pobb.in/WrapTest5\"",
    ]) {
      const res = await importBuild(input, { fetchImpl, cacheDir: dir });
      expect(res.source.kind).toBe("pobb.in");
      expect(res.calculable).toBe(true);
    }
  });

  it("normalizes poe2.ninja PoB links and gives actionable errors for unsupported URLs and plain-text names", async () => {
    const dir = mkdtempSync(join(tmpdir(), "chr-ninja-pob-"));
    let requestedUrl = "";
    const fetchImpl = (async (url: string | URL | Request) => {
      requestedUrl = String(url);
      return new Response(`<html><div>${pobCode}</div></html>`, { status: 200 });
    }) as unknown as typeof fetch;
    const res = await importBuild("https://poe2.ninja/poe2/pob/AbCdEf12", { fetchImpl, cacheDir: dir });
    expect(requestedUrl).toBe("https://poe.ninja/poe2/pob/AbCdEf12");
    expect(res.source.kind).toBe("poe.ninja-pob");

    await expect(importBuild("https://mobalytics.gg/poe-2/builds/deadeye-lightning-arrow")).rejects.toThrow(/Mobalytics URLs.*pobb\.in/i);
    await expect(importBuild("[guide](https://mobalytics.gg/poe-2/builds/spark)")).rejects.toThrow(/Mobalytics URLs/i);
    await expect(importBuild("https://maxroll.gg/poe2/build-guides/lightning-arrow-deadeye")).rejects.toThrow(/Maxroll guide\/planner URLs.*maxroll\.gg\/poe2\/pob\//i);
    await expect(importBuild("https://poe.ninja/poe2/builds/dawn")).rejects.toThrow(/poe\.ninja URL.*Export to PoB.*poe2_ninja_builds/i);
    await expect(importBuild("Lightning Arrow Deadeye")).rejects.toThrow(/looks like a build name or plain text.*poe2_meta_live/i);
  });

  it("fetches pobb.in links once and serves the cache afterwards", async () => {
    const dir = mkdtempSync(join(tmpdir(), "chr-cache-"));
    let calls = 0;
    const fetchImpl = (async () => {
      calls++;
      return new Response(`<html><textarea>${pobCode}</textarea></html>`, { status: 200 });
    }) as unknown as typeof fetch;
    const first = await importBuild("https://pobb.in/AbCdEf12", { fetchImpl, cacheDir: dir });
    expect(first.source.kind).toBe("pobb.in");
    expect(first.calculable).toBe(true);
    const second = await importBuild("https://pobb.in/AbCdEf12", { fetchImpl, cacheDir: dir });
    expect(second.cached).toBe(true);
    expect(second.calculable).toBe(true);
    expect(calls).toBe(1);
  });

  it("excludes PoE2 runes/soul cores/talismans from <Skill><Gem>, preserves WeaponSet1/2/3 and jewels without nodeId", async () => {
    const runeHeavyNinja = JSON.stringify({
      character: {
        name: "RuneSafeRanger",
        class: "Deadeye",
        level: 95,
        passives: {
          hashes: [58814, 21336],
          weaponSet1: [1001, 1002],
          weaponSet2: [2001],
          weaponSet3: [3001],
        },
        equipment: [
          {
            inventoryId: "Weapon",
            rarity: "Rare",
            name: "Storm Needle",
            typeLine: "Gemini Bow",
            socketedItems: [
              { typeLine: "Iron Rune", baseType: "Iron Rune", frameType: 5 },
              { typeLine: "Soul Core of Azcapa", baseType: "Soul Core of Azcapa", frameType: 5 },
              { typeLine: "Fox Talisman", baseType: "Fox Talisman" },
              { typeLine: "Owl Idol", baseType: "Owl Idol" },
              { typeLine: "Lightning Arrow", frameType: 4, properties: [{ name: "Level", values: [["20", 0]] }] },
              { typeLine: "Pierce I", support: true, frameType: 4, properties: [{ name: "Level", values: [["20", 0]] }] },
            ],
          },
        ],
        jewels: [
          { typeLine: "Emerald", rarity: "Rare", explicitMods: ["+12% to Critical Hit Chance"] },
        ],
      },
    });

    const { character, build } = await importCharacter(runeHeavyNinja);
    expect(build.xml).toContain('<WeaponSet1 nodes="1001,1002"/>');
    expect(build.xml).toContain('<WeaponSet2 nodes="2001"/>');
    expect(build.xml).toContain('<WeaponSet3 nodes="3001"/>');
    expect(character.passives.weaponSet1NodeIds).toEqual([1001, 1002]);
    expect(character.passives.weaponSet2NodeIds).toEqual([2001]);
    expect(character.passives.weaponSet3NodeIds).toEqual([3001]);

    // Runes/Soul Cores/Talismans/Idols must NEVER appear as <Gem> inside <Skill>
    const allGemNames = character.skills.flatMap((s) => s.gems.map((g) => g.name));
    expect(allGemNames).toEqual(["Lightning Arrow", "Pierce I"]);
    expect(allGemNames).not.toContain("Iron Rune");
    expect(allGemNames).not.toContain("Soul Core of Azcapa");
    expect(allGemNames).not.toContain("Fox Talisman");
    expect(allGemNames).not.toContain("Owl Idol");

    // Socketed augments are preserved as Rune: lines on the item
    const bow = character.items.find((i) => i.slot === "Weapon 1")!;
    expect(bow.runes).toEqual(["Iron Rune", "Soul Core of Azcapa", "Fox Talisman", "Owl Idol"]);

    // Jewel without nodeId is preserved in ItemSet instead of dropped
    const jewelItem = character.items.find((i) => i.slot.startsWith("Jewel"));
    expect(jewelItem).toBeDefined();
    expect(jewelItem?.base).toBe("Emerald");
  });
});

describe("engine unavailable", () => {
  it("says no calc engine configured and returns no numbers", async () => {
    expect(resolveEngine(noEngine.env).mode).toBe("none");
    await expect(runWhatIf(pobCode, [{ type: "allocate", nodes: ["Feathered Fletching"] }], noEngine)).rejects.toThrow(/no calc engine configured/);
    await expect(runOp("summary", "<x/>", {}, noEngine)).rejects.toBeInstanceOf(NoEngineError);
    const r = await computeCharacter(pobCode, noEngine);
    expect(r.engine).toMatch(/no calc engine configured/);
    expect(r.character.computed?.source).toBe("pob-export");
  });
});

describe("what-if change mapping and warnings", () => {
  it("maps changes to engine ops", () => {
    expect(toEngineChanges([
      { type: "allocate", nodes: ["A"] }, { type: "unallocate", nodes: [5] },
      { type: "gem", action: "swap", gem: "Pierce I", with: "Chain I" }, { type: "gem", action: "set", gem: "Lightning Arrow", level: 21 },
      { type: "socket_jewel", node_id: 123, item_text: "Rarity: RARE\nJ\nEmerald" }, { type: "config", key: "usePowerCharges", value: true },
      { type: "equip_item", slot: "Helmet", trade_item: { rarity: "Rare", name: "N", typeLine: "Base", explicitMods: ["+1 to X"] } },
    ])).toMatchObject([
      { kind: "nodes", add: ["A"] }, { kind: "nodes", remove: [5] }, { kind: "gem", op: "replace", gem: "Pierce I", with: "Chain I" },
      { kind: "gem", op: "set", level: 21 }, { kind: "item", slot: "Jewel 123" }, { kind: "config", key: "usePowerCharges", value: true },
      { kind: "item", slot: "Helmet", text: expect.stringContaining("+1 to X") },
    ]);
    expect(() => toEngineChanges([{ type: "equip_item", slot: "Helmet" }])).toThrow(/item_text/);
  });

  it("maps optional weapon_set (0, 1, 2) on allocate and rejects invalid values", () => {
    const mapped = toEngineChanges([
      { type: "allocate", nodes: ["Feathered Fletching"] },
      { type: "allocate", nodes: ["Feathered Fletching"], weapon_set: 0 },
      { type: "allocate", nodes: ["Feathered Fletching"], weapon_set: 1 },
      { type: "allocate", nodes: [12345], weapon_set: 2 },
    ]);
    expect(mapped[0]).toEqual({ kind: "nodes", add: ["Feathered Fletching"] });
    expect("weaponSet" in mapped[0]!).toBe(false);
    expect(mapped[1]).toEqual({ kind: "nodes", add: ["Feathered Fletching"], weaponSet: 0 });
    expect(mapped[2]).toEqual({ kind: "nodes", add: ["Feathered Fletching"], weaponSet: 1 });
    expect(mapped[3]).toEqual({ kind: "nodes", add: [12345], weaponSet: 2 });

    for (const bad of [4, -1, 1.5, NaN, "1", null] as unknown[]) {
      expect(
        () => toEngineChanges([{ type: "allocate", nodes: ["A"], weapon_set: bad as 0 | 1 | 2 | 3 } as WhatIfChange]),
        `expected weapon_set=${String(bad)} to throw`,
      ).toThrow(/weapon_set must be 0 \(global\), 1 \(Weapon Set 1\), 2 \(Weapon Set 2\), or 3 \(Weapon Set 3\)/);
    }
  });

  it("warns when an attribute requirement is newly unmet or resists drop", () => {
    const w = whatIfWarnings({ Dex: 170, ReqDex: 163, FireResist: 75, Life: 1000 }, { Dex: 150, ReqDex: 163, FireResist: 60, Life: 1000 });
    expect(w.join("\n")).toMatch(/Dexterity requirement not met: 150 of 163.*breaks it/);
    expect(w.join("\n")).toMatch(/Fire resistance drops to 60%/);
  });

  it("warns when replacing an Unset Ring over skill-slot capacity or removing flat Lightning with Herald of Thunder", () => {
    const char = {
      schema: 1 as const,
      source: { kind: "pob-xml" as const },
      className: "Warrior",
      ascendancy: "Warbringer",
      level: 92,
      mainSkill: "Eviscerate",
      items: [
        {
          slot: "Ring 1",
          name: "Viper Whorl",
          base: "Unset Ring",
          rarity: "rare",
          corrupted: false,
          runes: [],
          mods: {
            implicit: ["Grants +1 to Skill Slots"],
            explicit: ["Adds 3 to 49 Lightning damage to Attacks", "+98 to maximum Life"],
            fractured: [], desecrated: [], crafted: [], enchant: [], rune: [],
          },
        },
      ],
      skills: Array.from({ length: 10 }, (_, i) => ({
        label: i === 0 ? "Herald of Thunder" : `Skill ${i + 1}`,
        enabled: true,
        main: i === 1,
        gems: [{ name: i === 0 ? "Herald of Thunder" : `Skill ${i + 1}`, level: 20, quality: 20, enabled: true, support: false }],
      })),
      passives: { nodeIds: [], weaponSet1NodeIds: [], weaponSet2NodeIds: [], attributeOverrides: { str: [], dex: [], int: [] } },
      jewels: [],
      config: {},
    };
    const w = whatIfGearChangeWarnings(char, [
      { type: "equip_item", slot: "Ring 1", item_text: "Rarity: RARE\nPlain Ring\nRuby Ring\nImplicits: 1\n+28% to Fire Resistance\n+90 to maximum Life" },
    ]);
    expect(w.some((msg) => /drops the \+1 Skill Slot implicit/i.test(msg))).toBe(true);
    expect(w.some((msg) => /removes flat Lightning damage to Attacks.*Herald of Thunder/i.test(msg))).toBe(true);
  });
});

describe("HTTP engine mode (mocked service)", () => {
  let server: ReturnType<typeof createServer> | undefined;
  afterEach(() => server?.close());

  it("posts /op and shapes before/after/delta", async () => {
    const snap = (dps: number, dex: number) => ({ stats: { CombinedDPS: dps, FullDPS: dps, Life: 1000, Dex: dex, ReqDex: 100, FireResist: 75 }, skills: [{ index: 1, label: "LA", skill: "Lightning Arrow", main: true, CombinedDPS: dps }] });
    let seen: { op?: string; args?: { changes?: unknown[]; activeWeaponSet?: number; mainSkill?: string | number } } = {};
    server = createServer((req, res) => {
      let b = "";
      req.on("data", (c) => (b += c));
      req.on("end", () => {
        if (req.url === "/version") return res.end(JSON.stringify({ ref: "abc", trees: ["1_0"] }));
        seen = JSON.parse(b);
        res.setHeader("content-type", "application/json");
        res.end(
          JSON.stringify({
            ok: true,
            result: {
              before: snap(1000, 120),
              after: snap(1100, 90),
              warnings: ["pob says hi"],
              active_weapon_set: seen.args?.activeWeaponSet ?? 1,
              main_skill: typeof seen.args?.mainSkill === "string" ? seen.args.mainSkill : "Lightning Arrow",
              main_socket_group: typeof seen.args?.mainSkill === "number" ? seen.args.mainSkill : 7,
            },
          }),
        );
      });
    });
    await new Promise<void>((r) => server!.listen(0, r));
    const url = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
    const out = await runWhatIf(pobCode, [{ type: "allocate", nodes: ["Feathered Fletching"] }], { env: { POB_ENGINE_URL: url } });
    expect(seen.op).toBe("whatif");
    expect(seen.args?.changes).toEqual([{ kind: "nodes", add: ["Feathered Fletching"] }]);
    expect(seen.args?.activeWeaponSet).toBeUndefined();
    expect(seen.args?.mainSkill).toBeUndefined();
    expect(out.active_weapon_set).toBe(1);
    expect(out.main_socket_group).toBe(7);
    expect(out.engine).toBe("http");
    expect(out.dps.main_skill).toMatchObject({ skill: "Lightning Arrow", before: 1000, after: 1100, delta: 100, pct: 10 });
    expect(out.attributes.dex.met_after).toBe(false);
    expect(out.warnings.join("\n")).toMatch(/Dexterity requirement not met/);
    expect(out.warnings).toContain("pob says hi");
    expect(out.warnings.some((w) => /Engine baseline DPS.*differs/i.test(w))).toBe(true);

    const ws2Out = await runWhatIf(
      pobCode,
      [{ type: "allocate", nodes: ["Feathered Fletching"], weapon_set: 2 }],
      { env: { POB_ENGINE_URL: url }, activeWeaponSet: 2, mainSkill: "Fragmentation Rounds" },
    );
    expect(seen.args?.activeWeaponSet).toBe(2);
    expect(seen.args?.mainSkill).toBe("Fragmentation Rounds");
    expect(seen.args?.changes).toEqual([{ kind: "nodes", add: ["Feathered Fletching"], weaponSet: 2 }]);
    expect(ws2Out.active_weapon_set).toBe(2);
    expect(ws2Out.dps.main_skill.skill).toBe("Fragmentation Rounds");
    expect(ws2Out.warnings.some((w) => /Engine baseline DPS.*differs/i.test(w))).toBe(false);

    const byIdxOut = await runWhatIf(pobCode, [], { env: { POB_ENGINE_URL: url }, mainSkill: 6 });
    expect(seen.args?.mainSkill).toBe(6);
    expect(byIdxOut.main_socket_group).toBe(6);
    expect(byIdxOut.warnings.some((w) => /Engine baseline DPS.*differs/i.test(w))).toBe(false);

    for (const bad of [0, 4, -1, 1.5, "2"] as unknown[]) {
      await expect(
        runWhatIf(pobCode, [], { env: { POB_ENGINE_URL: url }, activeWeaponSet: bad as 1 | 2 | 3 }),
        `expected activeWeaponSet=${String(bad)} to throw`,
      ).rejects.toThrow(/active_weapon_set must be 1 \(Weapon Set 1\), 2 \(Weapon Set 2\), or 3 \(Weapon Set 3\)/);
    }

    for (const bad of [0, -1, 1.5, "", "   ", true] as unknown[]) {
      await expect(
        runWhatIf(pobCode, [], { env: { POB_ENGINE_URL: url }, mainSkill: bad as string | number }),
        `expected mainSkill=${String(bad)} to throw`,
      ).rejects.toThrow(/main_skill must be a 1-based socket group integer or non-empty skill name string/);
    }

    const ninjaOut = await runWhatIf(ninja, [{ type: "allocate", nodes: ["Feathered Fletching"] }], { env: { POB_ENGINE_URL: url } });
    expect(ninjaOut.engine).toBe("http");
    expect(ninjaOut.warnings.join("\n")).toMatch(/synthesized PoB XML/i);
  });
});

describe("poe2_whatif compare", () => {
  let server: ReturnType<typeof createServer> | undefined;
  afterEach(() => server?.close());

  it("skips the per-skill pass and ranks candidates by DPS", async () => {
    let seen: { args?: { skipSkillDps?: boolean; compare?: unknown[] } } = {};
    server = createServer((req, res) => {
      let b = "";
      req.on("data", (c) => (b += c));
      req.on("end", () => {
        if (req.url === "/version") return res.end(JSON.stringify({ ref: "abc", trees: ["1_0"] }));
        seen = JSON.parse(b);
        const snap = { stats: { CombinedDPS: 100 }, skills: {} };
        res.end(JSON.stringify({ ok: true, result: { before: snap, after: snap, compared: [{ stats: { CombinedDPS: 90 } }, { error: "bad base" }, { stats: { CombinedDPS: 150 } }] } }));
      });
    });
    await new Promise<void>((r) => server!.listen(0, r));
    const url = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
    const item = (name: string) => ({ slot: "Weapon 2", item_text: `Rarity: RARE\n${name}\nGreatsword` });
    const out = await runWhatIf(pobCode, [{ type: "config", key: "useFrenzyCharges", value: true }], { env: { POB_ENGINE_URL: url }, compare: [item("A"), item("B"), item("C")] });
    expect(seen.args?.skipSkillDps).toBe(true);
    expect(seen.args?.compare).toHaveLength(3);
    expect(out.compare?.map((c) => c.item)).toEqual(["C", "A", "B"]);
    expect(out.dps.per_skill).toEqual([]);
    expect(out.warnings.join(" ")).toContain("Frenzy charges");
  });
});

describe("poe2_whatif export_code and save_as", () => {
  let server: ReturnType<typeof createServer> | undefined;
  afterEach(() => server?.close());

  it("serializes export_code and writes saved_path inside EXILE_MCP_POB_BUILDS_DIR", async () => {
    const baseXml = decodePobCodeToXml(pobCode);
    const mutatedXml = baseXml.replace('level="90"', 'level="95"');
    const seenArgs: Array<Record<string, unknown>> = [];
    server = createServer((req, res) => {
      let b = "";
      req.on("data", (c) => (b += c));
      req.on("end", () => {
        if (req.url === "/version") return res.end(JSON.stringify({ ref: "abc", trees: ["1_0"] }));
        const parsed = JSON.parse(b) as { args?: Record<string, unknown> };
        seenArgs.push(parsed.args ?? {});
        const snap = { stats: { CombinedDPS: 1200, FullDPS: 1200, Life: 1800 }, skills: {} };
        res.setHeader("content-type", "application/json");
        res.end(
          JSON.stringify({
            ok: true,
            result: {
              before: snap,
              after: snap,
              warnings: [],
              ...(parsed.args?.exportXml ? { xml: mutatedXml } : {}),
            },
          }),
        );
      });
    });
    await new Promise<void>((r) => server!.listen(0, r));
    const url = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
    const buildsDir = mkdtempSync(join(tmpdir(), "whatif-builds-"));
    const env = { POB_ENGINE_URL: url, EXILE_MCP_POB_BUILDS_DIR: buildsDir };

    // Default call does not request exportXml or bloat output
    const plain = await runWhatIf(pobCode, [{ type: "allocate", nodes: ["Feathered Fletching"] }], { env });
    expect(seenArgs[0]?.exportXml).toBeUndefined();
    expect("export_code" in plain).toBe(false);
    expect("saved_path" in plain).toBe(false);

    // Combined exportCode + saveAs round-trips cleanly
    const both = await runWhatIf(
      pobCode,
      [{ type: "allocate", nodes: ["Feathered Fletching"] }],
      { env, exportCode: true, saveAs: "Deadeye Mutated" },
    );
    expect(seenArgs[1]?.exportXml).toBe(true);
    expect(typeof both.export_code).toBe("string");
    expect(decodePobCodeToXml(both.export_code!)).toBe(mutatedXml);
    expect((await importCharacter(both.export_code!)).character.className).toBe("Ranger");
    expect(both.saved_path).toMatch(/Deadeye Mutated\.xml$/);
    expect(readFileSync(both.saved_path!, "utf8")).toBe(mutatedXml);

    // saveAs alone omits export_code to avoid unnecessary context bloat
    const saveOnly = await runWhatIf(pobCode, [], { env, saveAs: "SaveOnly.xml" });
    expect(seenArgs[2]?.exportXml).toBe(true);
    expect("export_code" in saveOnly).toBe(false);
    expect(readFileSync(saveOnly.saved_path!, "utf8")).toBe(mutatedXml);
  });

  it("fails fast before calling the engine when save_as is unsafe or allowLocalFiles is false", async () => {
    let engineCalls = 0;
    const fetchImpl = (async () => {
      engineCalls++;
      return new Response("{}", { status: 500 });
    }) as unknown as typeof fetch;
    const env = { POB_ENGINE_URL: "http://127.0.0.1:9", EXILE_MCP_POB_BUILDS_DIR: tmpdir() };

    await expect(
      runWhatIf(pobCode, [], { env, fetchImpl, saveAs: "ValidBuild.xml", allowLocalFiles: false }),
    ).rejects.toThrow(/disabled in HTTP mode/);
    await expect(
      runWhatIf(pobCode, [], { env, fetchImpl, saveAs: "../escape.xml" }),
    ).rejects.toThrow(/path separators/);
    expect(engineCalls).toBe(0);
  });

  it("throws EngineError(protocol) when an older HTTP engine omits xml for exportXml", async () => {
    server = createServer((_req, res) => {
      const snap = { stats: { CombinedDPS: 1000 }, skills: {} };
      res.setHeader("content-type", "application/json");
      res.end(JSON.stringify({ ok: true, result: { before: snap, after: snap, warnings: [] } }));
    });
    await new Promise<void>((r) => server!.listen(0, r));
    const url = `http://127.0.0.1:${(server.address() as { port: number }).port}`;

    await expect(runWhatIf(pobCode, [], { env: { POB_ENGINE_URL: url }, exportCode: true })).rejects.toThrow(
      EngineError,
    );
  });
});

describe("engine auto-detection", () => {
  const makeFakePob = (dir: string) => {
    mkdirSync(join(dir, "Modules"), { recursive: true });
    mkdirSync(join(dir, "lua"), { recursive: true });
    writeFileSync(join(dir, "Launch.lua"), "-- fake launch");
    writeFileSync(join(dir, "lua", "dkjson.lua"), "return {}");
  };

  it("rejects wrapper-only data/pob-engine directory as a standalone PoB2 source", () => {
    const wrapperDir = join(process.cwd(), "data", "pob-engine");
    expect(resolvePobSrc(wrapperDir)).toBeNull();
  });

  it("preserves POB_ENGINE_URL and EXILE_MCP_POB_SRC priority over auto-detection", () => {
    const fakePob = mkdtempSync(join(tmpdir(), "pob-src-"));
    makeFakePob(fakePob);

    expect(resolveEngine({ POB_ENGINE_URL: "http://127.0.0.1:9999/", EXILE_MCP_POB_SRC: fakePob })).toEqual({
      mode: "http",
      url: "http://127.0.0.1:9999",
    });

    const explicit = resolveEngine({ EXILE_MCP_POB_SRC: fakePob });
    if (findLuajit({}) !== null) {
      expect(explicit).toMatchObject({ mode: "local", src: fakePob });
    } else {
      expect(explicit.mode).toBe("none");
    }

    expect(resolveEngine({ EXILE_MCP_POB_SRC: join(tmpdir(), "does-not-exist-pob") })).toEqual({
      mode: "none",
      reason: expect.stringContaining("is not a PathOfBuilding-PoE2 checkout or install"),
    });
  });

  it("auto-detects PoB2 install from APPDATA when EXILE_MCP_POB_SRC is unset", () => {
    const fakeAppData = mkdtempSync(join(tmpdir(), "pob-appdata-"));
    const pobInstall = join(fakeAppData, "Path of Building Community (PoE2)");
    makeFakePob(pobInstall);

    const cfg = resolveEngine({ APPDATA: fakeAppData, LOCALAPPDATA: "", ProgramFiles: "" });
    if (findLuajit({}) !== null) {
      expect(cfg).toMatchObject({ mode: "local", src: pobInstall });
    } else {
      expect(cfg.mode).toBe("none");
    }
  });

  it("trusts an explicit LUAJIT file without probing it, and explains a failed explicit probe", () => {
    const dir = mkdtempSync(join(tmpdir(), "luajit-wrapper-"));
    const wrapper = join(dir, "pob-lua-host.exe");
    writeFileSync(wrapper, "");
    expect(findLuajit({ LUAJIT: wrapper })).toBe(wrapper);

    const fakePob = mkdtempSync(join(tmpdir(), "pob-src-"));
    makeFakePob(fakePob);
    const cfg = resolveEngine({ EXILE_MCP_POB_SRC: fakePob, LUAJIT: "definitely-not-a-luajit-binary-xyz", PATH: "" });
    if (cfg.mode === "none") expect(cfg.reason).toMatch(/LUAJIT=definitely-not-a-luajit-binary-xyz (could not be run|`-v` exited)/);
  });

  it("finds luajit on this machine when available and respects explicit LUAJIT", () => {
    const found = findLuajit({});
    if (found) {
      expect(findLuajit({ LUAJIT: found })).toBe(found);
    } else {
      expect(found).toBeNull();
    }
  });
});

describe.skipIf(resolveEngine().mode !== "local")("real local engine", () => {
  it("allocating Feathered Fletching changes Lightning Arrow DPS and exports importable PoB2 code + XML", async () => {
    const buildsDir = mkdtempSync(join(tmpdir(), "pob-real-export-"));
    const out = await runWhatIf(
      pobCode,
      [
        { type: "allocate", nodes: ["Feathered Fletching"] },
        { type: "config", key: "useFrenzyCharges", value: true },
      ],
      {
        exportCode: true,
        saveAs: "Deadeye Feathered Fletching",
        env: { ...process.env, EXILE_MCP_POB_BUILDS_DIR: buildsDir },
      },
    );
    shutdownEngine();
    expect(out.engine).toBe("local");
    expect(out.dps.main_skill.before).toBeGreaterThan(0);
    expect(out.dps.main_skill.after).not.toBe(out.dps.main_skill.before);
    expect(typeof out.export_code).toBe("string");
    const exportedXml = decodePobCodeToXml(out.export_code!);
    expect(exportedXml).toContain("<PathOfBuilding2>");
    expect(out.saved_path).toBeDefined();
    expect(readFileSync(out.saved_path!, "utf8")).toBe(exportedXml);
    const reimported = await computeCharacter(out.export_code!);
    shutdownEngine();
    expect(reimported.engine).toBe("local");
    expect(reimported.character.className).toBe("Ranger");
    expect(reimported.character.ascendancy).toBe("Deadeye");
    expect(reimported.character.computed?.source).toBe("engine");
    expect(reimported.character.computed?.stats.CombinedDPS).toBeCloseTo(out.dps.main_skill.after!, 2);
  }, 180_000);

  it("allocates weapon_set 1 and 2 passives without promoting them to global, guards Keystones/Sockets, and warns on inactive set", async () => {
    const cfg = resolveEngine();
    if (cfg.mode !== "local") return;

    // 1. Allocating on active Weapon Set 1 changes DPS and produces no inactive weapon-set warning
    const ws1 = await runWhatIf(pobCode, [{ type: "allocate", nodes: ["Feathered Fletching"], weapon_set: 1 }]);
    expect(ws1.engine).toBe("local");
    expect(ws1.active_weapon_set).toBe(1);
    expect(ws1.dps.main_skill.after).toBeGreaterThan(ws1.dps.main_skill.before ?? 0);
    expect(ws1.warnings.some((w) => /active weapon set/i.test(w))).toBe(false);

    // 2. Allocating on inactive Weapon Set 2 warns that stats reflect Weapon Set 1
    const ws2 = await runWhatIf(pobCode, [{ type: "allocate", nodes: ["Feathered Fletching"], weapon_set: 2 }]);
    expect(ws2.engine).toBe("local");
    expect(ws2.active_weapon_set).toBe(1);
    expect(ws2.dps.main_skill.after).toBe(ws2.dps.main_skill.before);
    expect(ws2.warnings.some((w) => /Weapon Set 2.*active weapon set is Weapon Set 1/i.test(w))).toBe(true);

    // 2b. On a locked-weapon PoE 2 export (Weapon 1/2 Swap empty), requesting activeWeaponSet: 2 mirrors
    //     Weapon 1/2 into Weapon 1/2 Swap so Weapon Set 2 passives evaluate directly in one shot, with a clear warning.
    const ws2Mirrored = await runWhatIf(
      pobCode,
      [{ type: "allocate", nodes: ["Feathered Fletching"], weapon_set: 2 }],
      { activeWeaponSet: 2 },
    );
    expect(ws2Mirrored.engine).toBe("local");
    expect(ws2Mirrored.active_weapon_set).toBe(2);
    expect(ws2Mirrored.dps.main_skill.after).toBeGreaterThan(ws2Mirrored.dps.main_skill.before ?? 0);
    expect(ws2Mirrored.warnings.some((w) => /mirrored Weapon 1\/Weapon 2 into Weapon 1\/2 Swap/i.test(w))).toBe(true);
    expect(ws2Mirrored.warnings.some((w) => /active weapon set is Weapon Set 1/i.test(w))).toBe(false);

    // 2c. On a dual-weapon-set build (Weapon 1/2 Swap populated), passing activeWeaponSet: 2 evaluates Weapon Set 2
    //     directly without mirroring (no mirror warning, no inactive-set warning, no false baseline-DPS mismatch).
    const baseXml = (await importBuild(pobCode)).xml;
    const w1Id = baseXml.match(/<Slot\b[^>]*name="Weapon 1"[^>]*itemId="(\d+)"/)?.[1];
    const w2Id = baseXml.match(/<Slot\b[^>]*name="Weapon 2"[^>]*itemId="(\d+)"/)?.[1];
    expect(w1Id).toBeTruthy();
    const dualSetXml = baseXml
      .replace(/(<Slot\b[^>]*name="Weapon 1 Swap"[^>]*itemId=")\d+(")/, `$1${w1Id}$2`)
      .replace(/(<Slot\b[^>]*name="Weapon 2 Swap"[^>]*itemId=")\d+(")/, `$1${w2Id ?? "0"}$2`);

    const ws2Active = await runWhatIf(
      dualSetXml,
      [{ type: "allocate", nodes: ["Feathered Fletching"], weapon_set: 2 }],
      { activeWeaponSet: 2 },
    );
    expect(ws2Active.engine).toBe("local");
    expect(ws2Active.active_weapon_set).toBe(2);
    expect(ws2Active.dps.main_skill.after).toBeGreaterThan(ws2Active.dps.main_skill.before ?? 0);
    expect(
      ws2Active.warnings.some((w) =>
        /active weapon set|cannot use Weapon Set 2|mirrored Weapon|Engine baseline DPS.*differs/i.test(w),
      ),
    ).toBe(false);

    // 2d. When the build's main skill (Lightning Arrow) is restricted to Weapon Set 1 (set1="true" set2="false")
    //     while a secondary skill (Lightning Rod) is dedicated to Weapon Set 2 (set1="false" set2="true"):
    //     - activeWeaponSet: 2 alone auto-selects Lightning Rod and evaluates Weapon Set 2 directly
    //     - activeWeaponSet: 2 + explicit mainSkill: "Lightning Rod" selects it cleanly with no auto-switch warning
    //     - activeWeaponSet: 2 + explicit mainSkill: "Lightning Arrow" respects the pinned skill and warns honestly
    const splitSkillXml = dualSetXml
      .replace(
        /(<Skill\b[^>]*)(>(?:(?!<\/Skill>)[\s\S])*?nameSpec="Lightning Arrow")/,
        '$1 set1="true" set2="false"$2',
      )
      .replace(
        /(<Skill\b[^>]*)(>(?:(?!<\/Skill>)[\s\S])*?nameSpec="Lightning Rod")/,
        '$1 set1="false" set2="true"$2',
      );

    const ws2AutoSkill = await runWhatIf(
      splitSkillXml,
      [{ type: "allocate", nodes: ["Feathered Fletching"], weapon_set: 2 }],
      { activeWeaponSet: 2 },
    );
    expect(ws2AutoSkill.active_weapon_set).toBe(2);
    expect(ws2AutoSkill.dps.main_skill.skill).toBe("Lightning Rod");
    expect(ws2AutoSkill.dps.main_skill.after).toBeGreaterThan(ws2AutoSkill.dps.main_skill.before ?? 0);
    expect(ws2AutoSkill.warnings.some((w) => /auto-selected 'Lightning Rod'/i.test(w))).toBe(true);

    const ws2ExplicitSkill = await runWhatIf(
      splitSkillXml,
      [{ type: "allocate", nodes: ["Feathered Fletching"], weapon_set: 2 }],
      { activeWeaponSet: 2, mainSkill: "Lightning Rod" },
    );
    expect(ws2ExplicitSkill.active_weapon_set).toBe(2);
    expect(ws2ExplicitSkill.dps.main_skill.skill).toBe("Lightning Rod");
    expect(ws2ExplicitSkill.dps.main_skill.after).toBeGreaterThan(ws2ExplicitSkill.dps.main_skill.before ?? 0);
    expect(ws2ExplicitSkill.warnings.some((w) => /auto-selected|cannot use Weapon Set 2/i.test(w))).toBe(false);

    const ws2PinnedSet1 = await runWhatIf(
      splitSkillXml,
      [{ type: "allocate", nodes: ["Feathered Fletching"], weapon_set: 2 }],
      { activeWeaponSet: 2, mainSkill: "Lightning Arrow" },
    );
    expect(ws2PinnedSet1.active_weapon_set).toBe(1);
    expect(ws2PinnedSet1.dps.main_skill.skill).toBe("Lightning Arrow");
    expect(ws2PinnedSet1.warnings.some((w) => /Requested active_weapon_set=2.*cannot use Weapon Set 2/i.test(w))).toBe(
      true,
    );

    // 2e. Passing activeWeaponSet: 2 while allocating Weapon Set 1 warns that stats reflect Weapon Set 2
    const ws1WhileSet2Active = await runWhatIf(
      dualSetXml,
      [{ type: "allocate", nodes: ["Feathered Fletching"], weapon_set: 1 }],
      { activeWeaponSet: 2 },
    );
    expect(ws1WhileSet2Active.active_weapon_set).toBe(2);
    expect(ws1WhileSet2Active.dps.main_skill.after).toBe(ws1WhileSet2Active.dps.main_skill.before);
    expect(ws1WhileSet2Active.warnings.some((w) => /Weapon Set 1.*active weapon set is Weapon Set 2/i.test(w))).toBe(
      true,
    );

    // 2f. Equipping a compatible Bow into an empty Weapon 1 Swap with activeWeaponSet: 2 does NOT mirror and evaluates Set 2 cleanly
    const bowRaw = baseXml.match(new RegExp(`<Item\\b[^>]*id="${w1Id}"[^>]*>([\\s\\S]*?)</Item>`))?.[1]?.trim();
    expect(bowRaw).toBeTruthy();
    const ws2EquipSwap = await runWhatIf(
      pobCode,
      [
        { type: "equip_item", slot: "Weapon 1 Swap", item_text: bowRaw! },
        { type: "allocate", nodes: ["Feathered Fletching"], weapon_set: 2 },
      ],
      { activeWeaponSet: 2 },
    );
    expect(ws2EquipSwap.active_weapon_set).toBe(2);
    expect(
      ws2EquipSwap.warnings.some((w) =>
        /cannot use Weapon Set 2|mirrored Weapon|active weapon set is Weapon Set 1/i.test(w),
      ),
    ).toBe(false);

    // 3. Keystones cannot be allocated with weapon_set 1/2 (rejects cleanly instead of spending global points)
    await expect(
      runWhatIf(pobCode, [{ type: "allocate", nodes: ["Chaos Inoculation"], weapon_set: 1 }]),
    ).rejects.toThrow(/cannot be allocated with Weapon Set 1.*Keystones, Jewel Sockets/i);

    // 4. Allocating an already-allocated global node into Weapon Set 1 rejects with guidance to unallocate first
    const baseParsed = parsePobBuild(pobCode);
    const sampleGlobalNode = baseParsed.passiveNodeIds.find(
      (id) => !(baseParsed.weaponSet1NodeIds ?? []).includes(id) && !(baseParsed.weaponSet2NodeIds ?? []).includes(id),
    )!;
    await expect(
      runWhatIf(pobCode, [{ type: "allocate", nodes: [sampleGlobalNode], weapon_set: 1 }]),
    ).rejects.toThrow(/already allocated.*unallocate it first/i);

    shutdownEngine();

    // 5. Verify via ops.lua + PoB2 SaveDB("code") that weapon_set 1 & 2 allocations serialize under
    //    <WeaponSet1> / <WeaponSet2>, do not promote existing weapon-set branches, support unallocate+allocate,
    //    and reject Jewel Sockets.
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
      -- Load build and pick two distinct unallocated nearby notables, an unallocated jewel socket, and an allocated leaf global node
      ops.handle({ op = "character", key = "init", xml = xml, args = {} })
      local notables, jewelSocket, leafGlobal = {}, nil, nil
      for id, node in pairs(build.spec.nodes) do
        if not node.alloc and not node.ascendancyName and node.path and (node.pathDist or 1000) <= 4 then
          if node.type == "Notable" and node.dn then
            notables[#notables + 1] = { id = id, name = node.dn, dist = node.pathDist }
          elseif (node.type == "Socket" or node.containJewelSocket) and not jewelSocket then
            jewelSocket = id
          end
        elseif node.alloc and (node.allocMode or 0) == 0 and not node.ascendancyName and node.type == "Notable"
          and node.depends and #node.depends == 1 and not leafGlobal then
          leafGlobal = id
        end
      end
      table.sort(notables, function(a, b) return a.id < b.id end)
      assert(#notables >= 2 and jewelSocket and leafGlobal, "expected >=2 nearby notables, a jewel socket, and a leaf global notable")
      local n1, n2 = notables[1], notables[2]
      -- Test jewel socket rejection in weapon_set=1
      local okSock, errSock = pcall(ops.handle, {
        op = "whatif", key = "sock", xml = xml,
        args = { skipSkillDps = true, changes = { { kind = "nodes", add = { jewelSocket }, weaponSet = 1 } } },
      })
      assert(not okSock and tostring(errSock):find("cannot be allocated with Weapon Set 1", 1, true), "expected socket error, got: " .. tostring(errSock))
      -- Allocate n1 on Weapon Set 1, n2 on Weapon Set 2, and move leafGlobal from global to Weapon Set 1
      local res = ops.handle({
        op = "whatif", key = "ws12", xml = xml,
        args = {
          skipSkillDps = true,
          changes = {
            { kind = "nodes", add = { n1.id }, weaponSet = 1 },
            { kind = "nodes", add = { n2.id }, weaponSet = 2 },
            { kind = "nodes", remove = { leafGlobal } },
            { kind = "nodes", add = { leafGlobal }, weaponSet = 1 },
          },
        },
      })
      local savedXml = build:SaveDB("code")
      io.stdout:write("@@" .. dkjson.encode({
        n1 = n1.id, n2 = n2.id, leafGlobal = leafGlobal,
        n1Mode = build.spec.nodes[n1.id].allocMode,
        n2Mode = build.spec.nodes[n2.id].allocMode,
        leafMode = build.spec.nodes[leafGlobal].allocMode,
        allocModeAfter = build.spec.allocMode,
        warnings = res.warnings,
        savedXml = savedXml,
      }) .. "\\n")
    `;
    const proc = spawnSync(cfg.luajit, ["-e", luaCheck], {
      cwd: cfg.src,
      input: baseXml,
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
    expect(jsonLine).toBeDefined();
    const payload = JSON.parse(jsonLine!.slice(2)) as {
      n1: number;
      n2: number;
      leafGlobal: number;
      n1Mode: number;
      n2Mode: number;
      leafMode: number;
      allocModeAfter: number;
      warnings: string[];
      savedXml: string;
    };
    expect(payload.n1Mode).toBe(1);
    expect(payload.n2Mode).toBe(2);
    expect(payload.leafMode).toBe(1);
    expect(payload.allocModeAfter).toBe(0);
    expect(payload.warnings.some((w) => /Weapon Set 2.*active weapon set is Weapon Set 1/i.test(w))).toBe(true);

    const parsedSaved = parsePobBuild(payload.savedXml);
    expect(parsedSaved.weaponSet1NodeIds).toContain(payload.n1);
    expect(parsedSaved.weaponSet1NodeIds).toContain(payload.leafGlobal);
    expect(parsedSaved.weaponSet2NodeIds).toContain(payload.n2);
    // Verify pre-existing weapon-set allocations (if any) were preserved and not promoted to global
    for (const prevWs1 of baseParsed.weaponSet1NodeIds ?? []) {
      expect(parsedSaved.weaponSet1NodeIds).toContain(prevWs1);
    }
    for (const prevWs2 of baseParsed.weaponSet2NodeIds ?? []) {
      expect(parsedSaved.weaponSet2NodeIds).toContain(prevWs2);
    }
  }, 180_000);

  it("computes real PoB stats for deadeye-ice-shot-lvl92.xml", async () => {
    const iceShotXml = readFileSync(new URL("deadeye-ice-shot-lvl92.xml", fixDir), "utf8");
    const out = await computeCharacter(iceShotXml);
    shutdownEngine();
    expect(out.engine).toBe("local");
    expect(out.character.computed?.source).toBe("engine");
    expect(out.character.computed?.stats.CombinedDPS).toBeGreaterThan(10_000);
    expect(out.character.computed?.stats.Life).toBeGreaterThan(500);
  }, 180_000);
});

describe("poe.ninja pob-export JSON unwrapping and Cloudflare 403 guidance", () => {
  it("unwraps {\"pob\":\"...\"} and {\"code\":\"...\"} payloads into full PoB2 XML", async () => {
    const rawXml = `<PathOfBuilding2><Build level="90" className="Druid" ascendClassName="Shaman"/></PathOfBuilding2>`;
    const code = deflateSync(Buffer.from(rawXml, "utf8")).toString("base64url");

    const fromPob = await importBuild(JSON.stringify({ pob: code }));
    expect(fromPob.generated).toBe(false);
    expect(fromPob.source.kind).toBe("poe.ninja-pob");
    expect(fromPob.xml).toContain('ascendClassName="Shaman"');

    const fromCode = await importBuild(JSON.stringify({ code }));
    expect(fromCode.generated).toBe(false);
    expect(fromCode.source.kind).toBe("poe.ninja-pob");
    expect(fromCode.xml).toContain('className="Druid"');

    const fromXml = await importBuild(JSON.stringify({ data: { pob: rawXml } }));
    expect(fromXml.generated).toBe(false);
    expect(fromXml.xml).toContain('level="90"');
  });

  it("rejects short non-PoB {\"code\":\"ERR_...\"} JSON wrappers cleanly", async () => {
    await expect(importBuild(JSON.stringify({ code: "ERR_FORBIDDEN" }))).rejects.toThrow(/pob-export JSON/i);
  });

  it("returns actionable CloudflareBlockedError instructions on HTTP 403 share URL fetches", async () => {
    const fetch403: typeof fetch = async () => new Response("Cloudflare challenge", { status: 403 });
    const tmpCache = mkdtempSync(join(tmpdir(), "exile-cf403-"));
    try {
      await expect(
        importBuild("https://poe.ninja/poe2/pob/abc123", { fetchImpl: fetch403, cacheDir: tmpCache }),
      ).rejects.toThrow(CloudflareBlockedError);
      await expect(
        importBuild("https://poe.ninja/poe2/pob/abc123", { fetchImpl: fetch403, cacheDir: tmpCache }),
      ).rejects.toThrow(/Export to PoB|Copy PoB code/i);
    } finally {
      rmSync(tmpCache, { recursive: true, force: true });
    }
  });
});
