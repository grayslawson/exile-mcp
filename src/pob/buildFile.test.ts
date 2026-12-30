import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { deflateRawSync } from "node:zlib";
import { afterEach, describe, expect, it } from "vitest";
import { loadBundledBuildsPack, removeCustomIndexedBuild, saveCustomIndexedBuild } from "../data/builds.js";
import { createExileMcpMcpHandler } from "../mcp/server.js";
import {
  buildBundleToIndexedBuild,
  extractZipEntries,
  humanizeGemId,
  parsePoe2BuildBundle,
  parsePoe2BuildFile,
  parsePoe2BuildZipBuffer,
  resolvePoe2AscendancyId,
} from "./buildFile.js";

/** Builds a minimal valid DEFLATE ZIP archive in memory for zero-dep testing. */
function makeTestZip(files: Array<{ name: string; content: string }>): Buffer {
  const localParts: Buffer[] = [];
  const cdParts: Buffer[] = [];
  let offset = 0;

  for (const f of files) {
    const nameBuf = Buffer.from(f.name, "utf8");
    const rawBuf = Buffer.from(f.content, "utf8");
    const compBuf = deflateRawSync(rawBuf);

    const local = Buffer.alloc(30 + nameBuf.length);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(8, 8); // deflate
    local.writeUInt32LE(compBuf.length, 18);
    local.writeUInt32LE(rawBuf.length, 22);
    local.writeUInt16LE(nameBuf.length, 26);
    nameBuf.copy(local, 30);

    const cd = Buffer.alloc(46 + nameBuf.length);
    cd.writeUInt32LE(0x02014b50, 0);
    cd.writeUInt16LE(20, 4);
    cd.writeUInt16LE(20, 6);
    cd.writeUInt16LE(8, 10);
    cd.writeUInt32LE(compBuf.length, 20);
    cd.writeUInt32LE(rawBuf.length, 24);
    cd.writeUInt16LE(nameBuf.length, 28);
    cd.writeUInt32LE(offset, 42);
    nameBuf.copy(cd, 46);

    localParts.push(local, compBuf);
    cdParts.push(cd);
    offset += local.length + compBuf.length;
  }

  const cdBuf = Buffer.concat(cdParts);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(files.length, 8);
  eocd.writeUInt16LE(files.length, 10);
  eocd.writeUInt32LE(cdBuf.length, 12);
  eocd.writeUInt32LE(offset, 16);

  return Buffer.concat([...localParts, cdBuf, eocd]);
}

const STAGE_EARLY = JSON.stringify({
  author: "Jungroan",
  link: "https://mobalytics.gg/poe-2/builds/chaos-trapper-chayula-league-starter",
  ascendancy: "Monk3",
  name: "1-13 - [1.0] Chaos Trapper Chayula Leagu",
  inventory_slots: [
    { additional_text: "Clay Trap", inventory_id: "Weapon1", level_interval: [2, 100] },
    { additional_text: "Glass Shank", inventory_id: "Weapon2", level_interval: [1, 100] },
  ],
  passives: [{ id: "attack_speed25" }, { id: "attack_speed27" }, { id: "trap3_" }, { id: "trap5" }],
  skills: [
    {
      id: "Metadata/Items/Gem/SkillGemFreezingTrap",
      level_interval: [1, 100],
      support_skills: [{ id: "Metadata/Items/Gems/SupportGemIceBite" }],
    },
  ],
});

const STAGE_ENDGAME = JSON.stringify({
  author: "Jungroan",
  link: "https://mobalytics.gg/poe-2/builds/chaos-trapper-chayula-league-starter",
  ascendancy: "Monk3",
  name: "60+ (3 Ascendancy/Flames Pivot) - [1.0] ",
  inventory_slots: [
    { additional_text: "Clay Trap", inventory_id: "Weapon1", level_interval: [2, 100] },
    { additional_text: "Glass Shank", inventory_id: "Weapon2", level_interval: [1, 100] },
  ],
  passives: [
    { id: "trap3_" },
    { id: "trap5" },
    { id: "trap6" },
    { id: "attack_speed25" },
    { id: "attack_speed27" },
    { id: "jewel_slot1961" },
  ],
  skills: [
    {
      id: "Metadata/Items/Gem/SkillGemNullTrap",
      level_interval: [1, 100],
      support_skills: [
        { id: "Metadata/Items/Gems/SupportGemMagnifiedEffectTwo" },
        { id: "Metadata/Items/Gems/SupportGemRearmTwo" },
        { id: "Metadata/Items/Gem/SupportGemDeliberation" },
        { id: "Metadata/Items/Gems/SupportGemMartialTempoTwo" },
      ],
    },
    {
      id: "Metadata/Items/Gem/SkillGemWhispersoftheDamned",
      level_interval: [1, 100],
      support_skills: [{ id: "Metadata/Items/Gems/SupportGemEchoingCry" }],
    },
  ],
});

const tempDirs: string[] = [];
afterEach(() => {
  for (const d of tempDirs.splice(0)) fs.rmSync(d, { recursive: true, force: true });
});

describe("official PoE2 1.0 .build & .zip importer", () => {
  it("maps GGG ascendancy IDs and humanizes skill/support gem metadata paths", () => {
    expect(resolvePoe2AscendancyId("Monk3")).toEqual({ className: "Monk", ascendancy: "Acolyte of Chayula" });
    expect(resolvePoe2AscendancyId("Ranger1")).toEqual({ className: "Ranger", ascendancy: "Deadeye" });
    expect(resolvePoe2AscendancyId("Witch1")).toEqual({ className: "Witch", ascendancy: "Infernalist" });
    expect(resolvePoe2AscendancyId("Duelist1")).toEqual({ className: "Duelist", ascendancy: "Master at Arms" });
    expect(resolvePoe2AscendancyId("Duelist2")).toEqual({ className: "Duelist", ascendancy: "Knight" });
    expect(resolvePoe2AscendancyId(null, "Pure Eviscerate Master-at-Arms")).toEqual({ className: "Duelist", ascendancy: "Master at Arms" });
    expect(resolvePoe2AscendancyId("Shadow3")).toEqual({ className: "Shadow", ascendancy: "Shadow3" });
    expect(resolvePoe2AscendancyId("Knight1")).toEqual({ className: "Knight", ascendancy: "Knight1" });

    expect(humanizeGemId("Metadata/Items/Gem/SkillGemNullTrap")).toBe("Null Trap");
    expect(humanizeGemId("Metadata/Items/Gems/SupportGemMagnifiedEffectTwo")).toBe("Magnified Effect II");
    expect(humanizeGemId("Metadata/Items/Gem/SkillGemAscendancyIntoTheBreach")).toBe("Into the Breach");
    expect(humanizeGemId("Metadata/Items/Gem/SkillGemWhispersoftheDamned")).toBe("Whispers of the Damned");
  });

  it("extracts and parses multi-stage .zip bundles with natural level ordering", () => {
    const zip = makeTestZip([
      { name: "60+ (3 AscendancyFlames Pivot) - [1.0].build", content: STAGE_ENDGAME },
      { name: "1-13 - [1.0] Chaos Trapper Chayula Leagu.build", content: STAGE_EARLY },
    ]);

    const entries = extractZipEntries(zip);
    expect(entries).toHaveLength(2);

    const bundle = parsePoe2BuildZipBuffer(zip, "[1.0] Chaos Trapper Chayula League Starter");
    expect(bundle.title).toBe("Chaos Trapper Chayula League Starter");
    expect(bundle.author).toBe("Jungroan");
    expect(bundle.source).toBe("mobalytics");
    expect(bundle.className).toBe("Monk");
    expect(bundle.ascendancy).toBe("Acolyte of Chayula");
    expect(bundle.mainSkill).toBe("Null Trap");
    expect(bundle.stageCount).toBe(2);
    expect(bundle.stages[0]?.stageLabel).toBe("1-13");
    expect(bundle.stages[1]?.stageLabel).toBe("60+ (3 Ascendancy/Flames Pivot)");
    expect(bundle.stages[1]?.jewelSockets).toBe(1);
    expect(bundle.allSupports).toContain("Magnified Effect II");
  });

  it("orders Fubgun-style 'lvl N-M' stage names by level", () => {
    const bundle = parsePoe2BuildBundle([
      ["lvl  52+ - [1.0] Shadow leveling Guide b", STAGE_ENDGAME],
      ["lvl  6-14 - [1.0] Shadow leveling Guide", STAGE_EARLY],
      ["lvl 1-5 - [1.0] Shadow leveling Guide by", STAGE_EARLY],
    ].map(([name, stage]) => ({ filename: `${name}.build`, content: JSON.stringify({ ...JSON.parse(stage!), name }) })));
    expect(bundle.stages.map((s) => [s.minLevel, s.maxLevel])).toEqual([[1, 5], [6, 14], [52, 100]]);
    expect(bundle.mainSkill).toBe("Null Trap");
  });

  it("parses single .build files and saves/removes custom builds in builds-custom.json", () => {
    const stage = parsePoe2BuildFile(STAGE_ENDGAME, "60+.build");
    expect(stage.ascendancy).toBe("Acolyte of Chayula");
    expect(stage.passiveCount).toBe(6);

    const bundle = parsePoe2BuildBundle([
      { filename: "1-13.build", content: STAGE_EARLY },
      { filename: "60+.build", content: STAGE_ENDGAME },
    ]);
    const indexed = buildBundleToIndexedBuild(bundle);
    expect(indexed.provenance).toBe("confirmed_1_0");
    expect(indexed.stages).toHaveLength(2);

    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "exile-builds-"));
    tempDirs.push(dir);
    const customPath = path.join(dir, "builds-custom.json");
    const saved = saveCustomIndexedBuild(indexed, { customPath });
    expect(saved.saved).toBe(true);
    expect(loadBundledBuildsPack(undefined, customPath).builds.some((b) => b.id === indexed.id)).toBe(true);

    const removed = removeCustomIndexedBuild(indexed.id, { customPath });
    expect(removed.removed).toBe(true);
  });

  it("executes MCP tool #31 poe2_import_build_file with zip_base64", async () => {
    const zip = makeTestZip([{ name: "60+.build", content: STAGE_ENDGAME }]);
    const handle = createExileMcpMcpHandler();
    const res = await handle({
      jsonrpc: "2.0",
      id: 77,
      method: "tools/call",
      params: {
        name: "poe2_import_build_file",
        arguments: {
          zip_base64: zip.toString("base64"),
          bundle_name: "[1.0] Chaos Trapper Chayula League Starter",
          save: false,
        },
      },
    });
    const text = (res?.result as { content: Array<{ text: string }> }).content[0]?.text ?? "";
    const parsed = JSON.parse(text) as { bundle: { ascendancy: string; mainSkill: string }; provenance: { engine: string } };
    expect(parsed.bundle.ascendancy).toBe("Acolyte of Chayula");
    expect(parsed.bundle.mainSkill).toBe("Null Trap");
    expect(parsed.provenance.engine).toBe("exile-mcp");
  });

  it("rejects ZIP bombs whose central directory lies about uncompressedSize", () => {
    const localParts: Buffer[] = [];
    const cdParts: Buffer[] = [];
    let offset = 0;
    const rawChunk = Buffer.alloc(1.5 * 1024 * 1024, 0x41); // 1.5 MiB each
    const compChunk = deflateRawSync(rawChunk);

    // 12 entries * 1.5 MiB = 18 MiB actual (> 16 MiB cap), while header lies uncompressedSize = 1
    for (let i = 0; i < 12; i += 1) {
      const nameBuf = Buffer.from(`bomb-${i}.build`, "utf8");
      const local = Buffer.alloc(30 + nameBuf.length);
      local.writeUInt32LE(0x04034b50, 0);
      local.writeUInt16LE(20, 4);
      local.writeUInt16LE(8, 8);
      local.writeUInt32LE(compChunk.length, 18);
      local.writeUInt32LE(1, 22); // forged header size
      local.writeUInt16LE(nameBuf.length, 26);
      nameBuf.copy(local, 30);

      const cd = Buffer.alloc(46 + nameBuf.length);
      cd.writeUInt32LE(0x02014b50, 0);
      cd.writeUInt16LE(20, 4);
      cd.writeUInt16LE(20, 6);
      cd.writeUInt16LE(8, 10);
      cd.writeUInt32LE(compChunk.length, 20);
      cd.writeUInt32LE(1, 24); // forged header size
      cd.writeUInt16LE(nameBuf.length, 28);
      cd.writeUInt32LE(offset, 42);
      nameBuf.copy(cd, 46);

      localParts.push(local, compChunk);
      cdParts.push(cd);
      offset += local.length + compChunk.length;
    }

    const cdBuf = Buffer.concat(cdParts);
    const eocd = Buffer.alloc(22);
    eocd.writeUInt32LE(0x06054b50, 0);
    eocd.writeUInt16LE(12, 8);
    eocd.writeUInt16LE(12, 10);
    eocd.writeUInt32LE(cdBuf.length, 12);
    eocd.writeUInt32LE(offset, 16);

    const bombZip = Buffer.concat([...localParts, cdBuf, eocd]);
    expect(() => extractZipEntries(bombZip)).toThrow(/16 MiB safety cap/);
  });
});
