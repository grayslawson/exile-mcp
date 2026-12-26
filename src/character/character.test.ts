import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { deflateSync } from "node:zlib";
import { afterEach, describe, expect, it } from "vitest";
import { importBuild, importCharacter, NinjaCharacterUrlError } from "./import.js";
import { modsFromItemText } from "./model.js";
import { ninjaJsonToXml, resolveNinjaClassIds } from "./ninja.js";
import { toEngineChanges, whatIfWarnings, runWhatIf, computeCharacter } from "./whatif.js";
import { EngineError, findLuajit, NoEngineError, resolveEngine, resolvePobSrc, runOp, shutdownEngine } from "../pob/engine.js";
import { decodePobCodeToXml } from "../pob/parser.js";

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
    ]) {
      await expect(importBuild(url)).rejects.toThrow(NinjaCharacterUrlError);
      await expect(importBuild(url)).rejects.toThrow(/Export to PoB/);
    }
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

  it("warns when an attribute requirement is newly unmet or resists drop", () => {
    const w = whatIfWarnings({ Dex: 170, ReqDex: 163, FireResist: 75, Life: 1000 }, { Dex: 150, ReqDex: 163, FireResist: 60, Life: 1000 });
    expect(w.join("\n")).toMatch(/Dexterity requirement not met: 150 of 163.*breaks it/);
    expect(w.join("\n")).toMatch(/Fire resistance drops to 60%/);
  });
});

describe("HTTP engine mode (mocked service)", () => {
  let server: ReturnType<typeof createServer> | undefined;
  afterEach(() => server?.close());

  it("posts /op and shapes before/after/delta", async () => {
    const snap = (dps: number, dex: number) => ({ stats: { CombinedDPS: dps, FullDPS: dps, Life: 1000, Dex: dex, ReqDex: 100, FireResist: 75 }, skills: [{ index: 1, label: "LA", skill: "Lightning Arrow", main: true, CombinedDPS: dps }] });
    let seen: { op?: string; args?: { changes?: unknown[] } } = {};
    server = createServer((req, res) => {
      let b = "";
      req.on("data", (c) => (b += c));
      req.on("end", () => {
        if (req.url === "/version") return res.end(JSON.stringify({ ref: "abc", trees: ["1_0"] }));
        seen = JSON.parse(b);
        res.setHeader("content-type", "application/json");
        res.end(JSON.stringify({ ok: true, result: { before: snap(1000, 120), after: snap(1100, 90), warnings: ["pob says hi"] } }));
      });
    });
    await new Promise<void>((r) => server!.listen(0, r));
    const url = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
    const out = await runWhatIf(pobCode, [{ type: "allocate", nodes: ["Feathered Fletching"] }], { env: { POB_ENGINE_URL: url } });
    expect(seen.op).toBe("whatif");
    expect(seen.args?.changes).toEqual([{ kind: "nodes", add: ["Feathered Fletching"] }]);
    expect(out.engine).toBe("http");
    expect(out.dps.main_skill).toMatchObject({ skill: "Lightning Arrow", before: 1000, after: 1100, delta: 100, pct: 10 });
    expect(out.attributes.dex.met_after).toBe(false);
    expect(out.warnings.join("\n")).toMatch(/Dexterity requirement not met/);
    expect(out.warnings).toContain("pob says hi");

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
