import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { deflateSync } from "node:zlib";
import { afterEach, describe, expect, it } from "vitest";
import { importBuild, importCharacter, NinjaCharacterUrlError } from "./import.js";
import { modsFromItemText } from "./model.js";
import { toEngineChanges, whatIfWarnings, runWhatIf, computeCharacter } from "./whatif.js";
import { NoEngineError, resolveEngine, runOp, shutdownEngine } from "../pob/engine.js";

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

  it("converts raw poe.ninja character JSON (reading only)", async () => {
    const { character, build } = await importCharacter(ninja);
    expect(build.generated).toBe(true);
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
    await expect(runWhatIf(ninja, [], noEngine)).rejects.toThrow(/class ids/);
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
    const second = await importBuild("https://pobb.in/AbCdEf12", { fetchImpl, cacheDir: dir });
    expect(second.cached).toBe(true);
    expect(calls).toBe(1);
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
  });
});

const realSrc = process.env.EXILE_MCP_POB_SRC;
describe.skipIf(!realSrc || resolveEngine().mode !== "local")("real local engine", () => {
  it("allocating Feathered Fletching changes Lightning Arrow DPS", async () => {
    const out = await runWhatIf(pobCode, [{ type: "allocate", nodes: ["Feathered Fletching"] }]);
    shutdownEngine();
    expect(out.engine).toBe("local");
    expect(out.dps.main_skill.before).toBeGreaterThan(0);
    expect(out.dps.main_skill.after).not.toBe(out.dps.main_skill.before);
  }, 180_000);
});
