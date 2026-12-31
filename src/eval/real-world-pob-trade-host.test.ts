import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, isAbsolute, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { deflateRawSync } from "node:zlib";
import { afterEach, describe, expect, it } from "vitest";
import { checkPoe2Copy } from "../knowledge/glossary.js";
import {
  createExileMcpMcpHandler,
  EXILE_MCP_PROMPTS,
  EXILE_MCP_TOOLS,
  type JsonRpcResponse,
} from "../mcp/server.js";

const HERE = dirname(fileURLToPath(import.meta.url));
const PKG_ROOT = resolve(HERE, "../..");
const FIXTURES_DIR = join(HERE, "fixtures");
const POBS_DIR = join(FIXTURES_DIR, "pobs");

const HOST_PAYLOAD_CAP_BYTES = 48_000;

const tempDirs: string[] = [];
const origPoeLeague = process.env.POE_LEAGUE;
const origPoe2League = process.env.POE2_LEAGUE;

afterEach(() => {
  while (tempDirs.length > 0) {
    rmSync(tempDirs.pop()!, { recursive: true, force: true });
  }
  if (origPoeLeague === undefined) delete process.env.POE_LEAGUE;
  else process.env.POE_LEAGUE = origPoeLeague;
  if (origPoe2League === undefined) delete process.env.POE2_LEAGUE;
  else process.env.POE2_LEAGUE = origPoe2League;
});

let rpcId = 1;

interface McpToolCallEnvelope<T = Record<string, unknown>> {
  isError?: boolean;
  content?: Array<{ type: string; text: string }>;
  structuredContent?: T;
}

async function callMcpToolRaw<T = Record<string, unknown>>(
  handle: ReturnType<typeof createExileMcpMcpHandler>,
  name: string,
  args: Record<string, unknown>,
): Promise<JsonRpcResponse> {
  const res = await handle({
    jsonrpc: "2.0",
    id: rpcId++,
    method: "tools/call",
    params: { name, arguments: args },
  });
  expect(res, `${name} returned null JSON-RPC response`).not.toBeNull();
  return res!;
}

async function callMcpTool<T = Record<string, unknown>>(
  handle: ReturnType<typeof createExileMcpMcpHandler>,
  name: string,
  args: Record<string, unknown>,
): Promise<{ data: T; envelope: McpToolCallEnvelope<T>; byteLength: number }> {
  const res = await callMcpToolRaw<T>(handle, name, args);
  expect(res.error, `${name} returned JSON-RPC error: ${JSON.stringify(res.error)}`).toBeUndefined();
  const envelope = res.result as McpToolCallEnvelope<T> | undefined;
  expect(envelope, `${name} missing result`).toBeDefined();
  expect(envelope?.isError, `${name} returned isError=true: ${envelope?.content?.[0]?.text ?? ""}`).not.toBe(true);
  expect(envelope?.content?.[0]?.type).toBe("text");
  expect(envelope?.structuredContent, `${name} missing structuredContent`).toBeDefined();

  const serialized = JSON.stringify(envelope!.structuredContent);
  expect(
    serialized.length,
    `${name} structuredContent (${serialized.length} bytes) exceeds 48 KB MCP host cap`,
  ).toBeLessThan(HOST_PAYLOAD_CAP_BYTES);

  assertNoNonFiniteNumbers(envelope!.structuredContent, name);

  return {
    data: envelope!.structuredContent!,
    envelope: envelope!,
    byteLength: serialized.length,
  };
}

function assertNoNonFiniteNumbers(value: unknown, label: string, path = ""): void {
  if (typeof value === "number") {
    expect(Number.isFinite(value), `${label} contains non-finite number at ${path || "<root>"}: ${value}`).toBe(true);
    return;
  }
  if (Array.isArray(value)) {
    for (let i = 0; i < value.length; i++) {
      assertNoNonFiniteNumbers(value[i], label, `${path}[${i}]`);
    }
    return;
  }
  if (value && typeof value === "object") {
    for (const [k, v] of Object.entries(value)) {
      assertNoNonFiniteNumbers(v, label, path ? `${path}.${k}` : k);
    }
  }
}

function collectStrings(
  value: unknown,
  path = "",
  out: Array<{ path: string; text: string }> = [],
  skipKeys: Set<string> = new Set(),
): Array<{ path: string; text: string }> {
  if (typeof value === "string") {
    out.push({ path, text: value });
  } else if (Array.isArray(value)) {
    for (let i = 0; i < value.length; i++) {
      collectStrings(value[i], `${path}[${i}]`, out, skipKeys);
    }
  } else if (value && typeof value === "object") {
    for (const [k, v] of Object.entries(value)) {
      if (skipKeys.has(k)) continue;
      collectStrings(v, path ? `${path}.${k}` : k, out, skipKeys);
    }
  }
  return out;
}

function assertGlossaryClean(value: unknown, contextLabel: string, skipKeys: Set<string> = new Set()): void {
  const strings = collectStrings(value, "", [], skipKeys);
  const violations: string[] = [];
  for (const { path, text } of strings) {
    const chk = checkPoe2Copy(text);
    if (!chk.ok) {
      violations.push(
        `${path || "<root>"}: "${text}" -> ${chk.issues.map((i) => `${i.rule} (${i.match})`).join(", ")}`,
      );
    }
  }
  expect(violations, `Glossary violations in ${contextLabel}:\n${violations.join("\n")}`).toEqual([]);
}

function makeTempDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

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
    local.writeUInt16LE(8, 8);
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

function assertValidPoe2RegexSyntax(regex: string): void {
  // Balanced double quotes
  const quoteCount = (regex.match(/"/g) ?? []).length;
  expect(quoteCount % 2, `Unbalanced quotes in regex: ${regex}`).toBe(0);

  // Balanced parentheses
  let depth = 0;
  for (const ch of regex) {
    if (ch === "(") depth++;
    if (ch === ")") depth--;
    expect(depth, `Negative paren nesting in regex: ${regex}`).toBeGreaterThanOrEqual(0);
  }
  expect(depth, `Unclosed parenthesis in regex: ${regex}`).toBe(0);

  // poe2.re rule: multi-term negation puts `!` INSIDE quotes (`"!term1|term2"`), NEVER `!"..."` outside quotes
  expect(regex).not.toMatch(/!"/);
  expect(regex).not.toContain('"!"');
  expect(regex).not.toContain('!""');
  expect(regex).not.toContain("!()");
}

function loadNamedItem(substring: string): string {
  const itemsPath = join(FIXTURES_DIR, "items.json");
  const raw = JSON.parse(readFileSync(itemsPath, "utf8")) as { items: Array<{ id?: string; text: string }> };
  const found = raw.items.find((i) => i.text.includes(substring) || i.id?.includes(substring));
  if (!found) throw new Error(`Fixture item matching "${substring}" not found in items.json`);
  return found.text;
}

describe("exile-mcp Real-World PoB Compare, .build/.zip Importer, Trade2, Regex, Prompts & Host Ceiling E2E", () => {
  describe("1. PoB Side-by-Side Comparison (poe2_pob_compare)", () => {
    const comparePairs = [
      {
        label: "deadeye-lightning-arrow vs pathfinder-poisonburst-bow",
        fileA: join(POBS_DIR, "deadeye-lightning-arrow.pob"),
        fileB: join(POBS_DIR, "pathfinder-poisonburst-bow.pob"),
        ascA: "Deadeye",
        ascB: "Pathfinder",
      },
      {
        label: "stormweaver-ci-orb-of-storms vs chronomancer-spark-weapon-swap",
        fileA: join(POBS_DIR, "stormweaver-ci-orb-of-storms.pob"),
        fileB: join(POBS_DIR, "chronomancer-spark-weapon-swap.pob"),
        ascA: "Stormweaver",
        ascB: "Chronomancer",
      },
    ];

    for (const pair of comparePairs) {
      it(`compares real local PoBs (${pair.label}) with real DPS/EHP/resist/gear/Gold deltas`, async () => {
        const handle = createExileMcpMcpHandler();
        const { data } = await callMcpTool<{
          build_a: { ascendancy: string; level: number; mainSkill: string | null; dps: number; ehp: number; life: number; es: number };
          build_b: { ascendancy: string; level: number; mainSkill: string | null; dps: number; ehp: number; life: number; es: number };
          deltas: Record<string, unknown> & {
            dps_pct: number | null;
            ehp_pct: number | null;
            life_diff: number;
            es_diff: number;
            passive_diff_count: number;
            estimated_gold_respec: number;
          };
          slot_diffs: Array<{ slot: string; build_a: string; build_b: string }>;
          summary: string;
        }>(handle, "poe2_pob_compare", {
          code_a: pair.fileA,
          code_b: pair.fileB,
        });

        expect(data.build_a.ascendancy).toBe(pair.ascA);
        expect(data.build_b.ascendancy).toBe(pair.ascB);
        expect(data.build_a.dps).toBeGreaterThan(0);
        expect(data.build_b.dps).toBeGreaterThan(0);
        expect(data.build_a.ehp).toBeGreaterThan(0);
        expect(data.build_b.ehp).toBeGreaterThan(0);

        expect(data.deltas.dps_pct).not.toBeNull();
        expect(data.deltas.dps_pct).not.toBe(0);
        expect(data.deltas.ehp_pct).not.toBeNull();
        expect(data.deltas.ehp_pct).not.toBe(0);

        // Resist diffs must be surfaced alongside DPS/EHP/Life/ES diffs
        const hasResistDiffs =
          "fire_res_diff" in data.deltas ||
          "cold_res_diff" in data.deltas ||
          "lightning_res_diff" in data.deltas ||
          "chaos_res_diff" in data.deltas ||
          "resist_diffs" in data.deltas ||
          "resist_diffs" in (data as Record<string, unknown>);
        expect(hasResistDiffs, `poe2_pob_compare missing resistance diffs for ${pair.label}`).toBe(true);

        expect(data.slot_diffs.length).toBeGreaterThan(0);
        expect(data.deltas.passive_diff_count).toBeGreaterThan(0);
        expect(Number.isFinite(data.deltas.estimated_gold_respec)).toBe(true);
        expect(data.deltas.estimated_gold_respec).toBeGreaterThan(0);
        expect(data.summary.length).toBeGreaterThan(15);
        assertGlossaryClean(data.summary, `pob_compare:${pair.label}`);
      });
    }
  });

  describe("2. Official PoE2 1.0 .build & .zip Importer (poe2_import_build_file)", () => {
    const stageLeveling = JSON.stringify({
      author: "Fubgun",
      link: "https://mobalytics.gg/poe-2/builds/lightning-arrow-deadeye-1-0",
      ascendancy: "Ranger1",
      name: "1-25 - [1.0] Lightning Arrow Deadeye Leveling",
      inventory_slots: [
        { additional_text: "Shortbow", inventory_id: "Weapon1", level_interval: [1, 25] },
        { additional_text: "Broadhead Quiver", inventory_id: "Weapon2", level_interval: [1, 25] },
      ],
      passives: [
        { id: "projectile_damage1" },
        { id: "projectile_damage2" },
        { id: "attack_speed1" },
        { id: "attack_speed2" },
      ],
      skills: [
        {
          id: "Metadata/Items/Gem/SkillGemLightningArrow",
          level_interval: [1, 25],
          support_skills: [
            { id: "Metadata/Items/Gems/SupportGemMartialTempo" },
            { id: "Metadata/Items/Gems/SupportGemPierce" },
          ],
        },
      ],
    });

    const stageEndgame = JSON.stringify({
      author: "Fubgun",
      link: "https://mobalytics.gg/poe-2/builds/lightning-arrow-deadeye-1-0",
      ascendancy: "Ranger1",
      name: "75+ (Endgame Mapping) - [1.0] Lightning Arrow Deadeye",
      inventory_slots: [
        { additional_text: "Gemini Bow", inventory_id: "Weapon1", level_interval: [75, 100] },
        { additional_text: "Primed Quiver", inventory_id: "Weapon2", level_interval: [75, 100] },
        { additional_text: "Kamasan Tiara", inventory_id: "Helm", level_interval: [75, 100] },
      ],
      passives: [
        { id: "projectile_damage1" },
        { id: "projectile_damage2" },
        { id: "attack_speed1" },
        { id: "attack_speed2" },
        { id: "evasion_mastery1" },
        { id: "evasion_mastery2" },
        { id: "crit_chance1" },
        { id: "crit_chance2" },
        { id: "jewel_slot1201" },
      ],
      skills: [
        {
          id: "Metadata/Items/Gem/SkillGemLightningArrow",
          level_interval: [1, 100],
          support_skills: [
            { id: "Metadata/Items/Gems/SupportGemMartialTempoTwo" },
            { id: "Metadata/Items/Gems/SupportGemPrimalArmamentTwo" },
            { id: "Metadata/Items/Gems/SupportGemLightningInfusion" },
            { id: "Metadata/Items/Gems/SupportGemDeliberation" },
          ],
        },
        {
          id: "Metadata/Items/Gem/SkillGemHeraldOfThunder",
          level_interval: [20, 100],
          support_skills: [{ id: "Metadata/Items/Gems/SupportGemMagnifiedEffect" }],
        },
      ],
    });

    it("imports a temporary .build JSON file from disk with save: false", async () => {
      const dir = makeTempDir("exile-build-file-");
      const buildFile = join(dir, "75+-endgame.build");
      writeFileSync(buildFile, stageEndgame, "utf8");

      const handle = createExileMcpMcpHandler();
      const { data } = await callMcpTool<{
        bundle: {
          className: string;
          ascendancy: string;
          mainSkill: string;
          stageCount: number;
          keyBases: string[];
          allSkills: string[];
          allSupports: string[];
          passiveThemes: string[];
          stages: Array<{
            stageLabel: string;
            jewelSockets: number;
            skills: Array<{ name: string; supports: Array<{ name: string }> }>;
            gear: Array<{ slot: string; item: string }>;
            passiveThemes: string[];
          }>;
        };
        saved?: unknown;
      }>(handle, "poe2_import_build_file", {
        path: buildFile,
        save: false,
      });

      expect(data.saved).toBeUndefined();
      expect(data.bundle.className).toBe("Ranger");
      expect(data.bundle.ascendancy).toBe("Deadeye");
      expect(data.bundle.mainSkill).toBe("Lightning Arrow");
      expect(data.bundle.stageCount).toBe(1);
      expect(data.bundle.keyBases).toEqual(expect.arrayContaining(["Gemini Bow", "Primed Quiver", "Kamasan Tiara"]));
      expect(data.bundle.allSupports).toEqual(
        expect.arrayContaining(["Martial Tempo II", "Primal Armament II", "Lightning Infusion", "Deliberation"]),
      );
      expect(data.bundle.passiveThemes.length).toBeGreaterThanOrEqual(2);
      expect(data.bundle.stages[0]?.jewelSockets).toBe(1);
      assertGlossaryClean(data, "import_build_file:single");
    });

    it("imports a temporary multi-stage .zip archive from disk with save: false and natural stage ordering", async () => {
      const dir = makeTempDir("exile-build-zip-");
      const zipPath = join(dir, "deadeye-1.0.zip");
      const zipBuf = makeTestZip([
        { name: "75+ (Endgame Mapping) - [1.0].build", content: stageEndgame },
        { name: "1-25 - [1.0] Leveling.build", content: stageLeveling },
      ]);
      writeFileSync(zipPath, zipBuf);

      const handle = createExileMcpMcpHandler();
      const { data } = await callMcpTool<{
        bundle: {
          title: string;
          source: string;
          className: string;
          ascendancy: string;
          mainSkill: string;
          stageCount: number;
          keyBases: string[];
          allSupports: string[];
          passiveThemes: string[];
          stages: Array<{
            stageLabel: string;
            minLevel: number | null;
            maxLevel: number | null;
            skills: Array<{ name: string; supports: Array<{ name: string }> }>;
            gear: Array<{ slot: string; item: string }>;
          }>;
        };
      }>(handle, "poe2_import_build_file", {
        path: zipPath,
        bundle_name: "Fubgun Lightning Arrow Deadeye",
        save: false,
      });

      expect(data.bundle.title).toBe("Fubgun Lightning Arrow Deadeye");
      expect(data.bundle.source).toBe("mobalytics");
      expect(data.bundle.className).toBe("Ranger");
      expect(data.bundle.ascendancy).toBe("Deadeye");
      expect(data.bundle.mainSkill).toBe("Lightning Arrow");
      expect(data.bundle.stageCount).toBe(2);
      expect(data.bundle.stages[0]?.stageLabel).toBe("1-25");
      expect(data.bundle.stages[0]?.minLevel).toBe(1);
      expect(data.bundle.stages[1]?.stageLabel).toBe("75+ (Endgame Mapping)");
      expect(data.bundle.stages[1]?.minLevel).toBe(75);
      expect(data.bundle.keyBases).toEqual(expect.arrayContaining(["Shortbow", "Gemini Bow", "Kamasan Tiara"]));
      expect(data.bundle.allSupports).toEqual(expect.arrayContaining(["Pierce", "Martial Tempo II"]));
      expect(data.bundle.passiveThemes.length).toBeGreaterThanOrEqual(2);
      assertGlossaryClean(data, "import_build_file:zip");
    });
  });

  describe("3. PoB Attribute + Resistance Gap Solving (poe2_pob_fix_gaps)", () => {
    it("respects tight vs generous socket budgets on negative campaign resists (-32/-50/-60/8)", async () => {
      const handle = createExileMcpMcpHandler();

      const tight = await callMcpTool<{
        initial_deficits: { fire: number; cold: number; lightning: number; chaos: number };
        recommended_sockets: Array<{ rune: string; count: number }>;
        sockets_used: number;
        sockets_available: number;
        remaining_deficits: { fire: number; cold: number; lightning: number; chaos: number };
        all_capped: boolean;
      }>(handle, "poe2_pob_fix_gaps", {
        fire_res: -32,
        cold_res: -50,
        lightning_res: -60,
        chaos_res: 8,
        available_sockets: 2,
      });

      expect(tight.data.initial_deficits).toEqual({
        fire: 107,
        cold: 125,
        lightning: 135,
        chaos: 67,
        str: 0,
        dex: 0,
        int: 0,
      });
      expect(tight.data.sockets_used).toBeLessThanOrEqual(2);
      expect(tight.data.sockets_available).toBe(2);
      expect(tight.data.all_capped).toBe(false);
      // 2 All-Ele cores (+6% each in PoE2 1.0 = +12% total) leave 95/113/123/67
      expect(tight.data.remaining_deficits.fire).toBe(95);
      expect(tight.data.remaining_deficits.cold).toBe(113);
      expect(tight.data.remaining_deficits.lightning).toBe(123);
      expect(tight.data.remaining_deficits.chaos).toBe(67);

      const wide = await callMcpTool<typeof tight.data>(handle, "poe2_pob_fix_gaps", {
        fire_res: -32,
        cold_res: -50,
        lightning_res: -60,
        chaos_res: 8,
        available_sockets: 8,
      });
      expect(wide.data.sockets_used).toBeLessThanOrEqual(8);
      expect(wide.data.remaining_deficits.fire).toBeLessThan(tight.data.remaining_deficits.fire);
      expect(wide.data.remaining_deficits.cold).toBeLessThan(tight.data.remaining_deficits.cold);
      expect(wide.data.remaining_deficits.lightning).toBeLessThan(tight.data.remaining_deficits.lightning);
      expect(wide.data.all_capped).toBe(false);
    });

    it("solves attribute deficits alongside resistances via MCP arguments", async () => {
      const handle = createExileMcpMcpHandler();
      const { data } = await callMcpTool<{
        initial_deficits: { str: number; dex: number; int: number };
        recommended_sockets: Array<{ rune: string; count: number }>;
        sockets_used: number;
        remaining_deficits: { str: number; dex: number; int: number };
      }>(handle, "poe2_pob_fix_gaps", {
        fire_res: 75,
        cold_res: 75,
        lightning_res: 75,
        chaos_res: 75,
        str_deficit: 30,
        dex_deficit: 15,
        int_deficit: 0,
        available_sockets: 8,
      });

      expect(data.initial_deficits.str).toBe(30);
      expect(data.initial_deficits.dex).toBe(15);
      expect(data.sockets_used).toBeGreaterThan(0);
      expect(data.remaining_deficits.str).toBe(0);
      expect(data.remaining_deficits.dex).toBe(0);
    });
  });

  describe("4. Complex Trade2 Search & Currency Exchange (poe2_trade_url, poe2_trade_exchange)", () => {
    const getFirstStatId = async (category: string, text: string) => {
      const handle = createExileMcpMcpHandler();
      const { data } = await callMcpTool<{
        resolved_stats?: Array<{ id: string }>;
        unresolved_stats?: string[];
      }>(handle, "poe2_trade_url", {
        category,
        stats: [{ text, min: 10 }],
      });
      expect(data.unresolved_stats ?? []).toEqual([]);
      expect(data.resolved_stats?.length).toBe(1);
      return data.resolved_stats![0]!.id;
    };

    it("disambiguates local vs global Attack Speed and flat Energy Shield by item category", async () => {
      // Attack Speed: local on bow/spear vs global on ring/gloves
      const bowAspd = await getFirstStatId("weapon.bow", "#% increased Attack Speed");
      const spearAspd = await getFirstStatId("weapon.spear", "#% increased Attack Speed");
      const ringAspd = await getFirstStatId("accessory.ring", "#% increased Attack Speed");
      const glovesAspd = await getFirstStatId("armour.gloves", "#% increased Attack Speed");
      expect(bowAspd).toBe("explicit.stat_210067635");
      expect(spearAspd).toBe("explicit.stat_210067635");
      expect(ringAspd).toBe("explicit.stat_681332047");
      expect(glovesAspd).toBe("explicit.stat_681332047");
      expect(bowAspd).not.toBe(ringAspd);

      // Flat Energy Shield: local on armour.chest vs global on accessory.amulet
      const chestFlatEs = await getFirstStatId("armour.chest", "# to maximum Energy Shield");
      const amuletFlatEs = await getFirstStatId("accessory.amulet", "# to maximum Energy Shield");
      expect(chestFlatEs).toBe("explicit.stat_4052037485");
      expect(amuletFlatEs).toBe("explicit.stat_3489782002");
      expect(chestFlatEs).not.toBe(amuletFlatEs);
    });

    it("disambiguates local vs global #% increased Physical Damage (weapon vs ring/gloves)", async () => {
      const bowPhys = await getFirstStatId("weapon.bow", "#% increased Physical Damage");
      const spearPhys = await getFirstStatId("weapon.spear", "#% increased Physical Damage");
      const ringPhys = await getFirstStatId("accessory.ring", "#% increased Physical Damage");
      const glovesPhys = await getFirstStatId("armour.gloves", "#% increased Physical Damage");
      expect(bowPhys).toBe(spearPhys);
      expect(bowPhys).not.toBe(ringPhys);
      expect(bowPhys).not.toBe(glovesPhys);
    });

    it("disambiguates local vs global #% increased Energy Shield (armour.chest vs accessory.amulet)", async () => {
      const chestPctEs = await getFirstStatId("armour.chest", "#% increased Energy Shield");
      const amuletPctEs = await getFirstStatId("accessory.amulet", "#% increased Energy Shield");
      expect(chestPctEs).toBe("explicit.stat_4015621042");
      expect(amuletPctEs).toBe("explicit.stat_2482852589");
      expect(chestPctEs).not.toBe(amuletPctEs);
    });

    it("supports weighted_stats, any_stats, exclude_stats, equipment/misc filters, and jewel mods", async () => {
      const handle = createExileMcpMcpHandler();

      const complex = await callMcpTool<{
        url: string;
        league: string;
        unresolved_stats?: string[];
        query: {
          query: {
            stats: Array<{ type: string; value?: { min?: number }; filters: Array<{ id: string; value?: Record<string, number> }> }>;
            filters: {
              equipment_filters?: { filters: Record<string, { min?: number }> };
              misc_filters?: { filters: Record<string, { option?: string }> };
            };
          };
        };
      }>(handle, "poe2_trade_url", {
        category: "armour.chest",
        min_es: 500,
        min_spirit: 40,
        corrupted: false,
        fractured: true,
        weighted_stats: [
          { text: "+#% to Fire Resistance", weight: 1 },
          { text: "+#% to Cold Resistance", weight: 1 },
          { text: "+#% to Lightning Resistance", weight: 1 },
        ],
        min_weighted_sum: 85,
        any_stats: [
          { text: "+# to maximum Life", min: 80 },
          { text: "+# to maximum Energy Shield", min: 80 },
        ],
        min_any_match: 1,
        exclude_stats: [{ text: "#% increased Stun Threshold" }],
        max_price: "15 div",
      });

      expect(complex.data.unresolved_stats ?? []).toEqual([]);
      expect(complex.data.url).toContain("https://www.pathofexile.com/trade2/search/poe2/");
      const statGroups = complex.data.query.query.stats;
      const countGrp = statGroups.find((g) => g.type === "count");
      const weightGrp = statGroups.find((g) => g.type === "weight");
      const notGrp = statGroups.find((g) => g.type === "not");
      expect(countGrp?.value?.min).toBe(1);
      expect(countGrp?.filters).toHaveLength(2);
      expect(weightGrp?.value?.min).toBe(85);
      expect(weightGrp?.filters).toHaveLength(3);
      expect(notGrp?.filters).toHaveLength(1);
      expect(complex.data.query.query.filters.equipment_filters?.filters.es?.min).toBe(500);
      expect(complex.data.query.query.filters.equipment_filters?.filters.spirit?.min).toBe(40);
      expect(complex.data.query.query.filters.misc_filters?.filters.corrupted?.option).toBe("false");
      expect(complex.data.query.query.filters.misc_filters?.filters.fractured_item?.option).toBe("true");

      // min_pdps weapon check
      const weapon = await callMcpTool<typeof complex.data>(handle, "poe2_trade_url", {
        category: "weapon.bow",
        min_pdps: 420,
        corrupted: false,
        stats: [{ text: "#% increased Attack Speed", min: 15 }],
      });
      expect(weapon.data.query.query.filters.equipment_filters?.filters.pdps?.min).toBe(420);
      expect(weapon.data.query.query.stats[0]?.filters[0]?.id).toBe("explicit.stat_210067635");

      // Jewel mod searches
      const jewel = await callMcpTool<{
        resolved_stats?: Array<{ id: string }>;
        unresolved_stats?: string[];
      }>(handle, "poe2_trade_url", {
        category: "jewel",
        stats: [
          { text: "Damaging Ailments deal damage faster", min: 6 },
          { text: "Magnitude of Bleeding", min: 10 },
          { text: "increased Attack Speed", min: 4 },
        ],
      });
      expect(jewel.data.unresolved_stats ?? []).toEqual([]);
      expect(jewel.data.resolved_stats?.map((s) => s.id)).toEqual([
        "explicit.stat_538241406",
        "explicit.stat_3166958180",
        "explicit.stat_681332047",
      ]);
    });

    it("builds Currency Exchange bulk URLs across div/ex/chaos/annul/perfect exalt and honors league precedence", async () => {
      delete process.env.POE_LEAGUE;
      delete process.env.POE2_LEAGUE;

      const defaultHandler = createExileMcpMcpHandler({ defaultLeague: "Forbidden Rites" });
      const basic = await callMcpTool<{
        url: string;
        league: string;
        query: { exchange: { want: string[]; have: string[]; minimum?: number } };
      }>(defaultHandler, "poe2_trade_exchange", {
        want: ["div", "divine"],
        have: ["ex", "exalted", "chaos", "annul"],
        min_stock: 50,
      });

      expect(basic.data.league).toBe("Forbidden Rites");
      expect(basic.data.url).toContain("/trade2/exchange/poe2/Forbidden%20Rites?");
      expect(basic.data.query.exchange.want).toEqual(["divine", "divine"]);
      expect(basic.data.query.exchange.have).toEqual(["exalted", "exalted", "chaos", "annul"]);
      expect(basic.data.query.exchange.minimum).toBe(50);

      // Explicit league overrides defaultLeague and env vars
      process.env.POE2_LEAGUE = "Runes of Aldur";
      const override = await callMcpTool<typeof basic.data>(defaultHandler, "poe2_trade_exchange", {
        league: "conquerors",
        want: ["perfect exalt"],
        have: ["div"],
      });
      expect(override.data.league).toBe("Conquerors of Wraeclast");
      expect(override.data.url).toContain("/trade2/exchange/poe2/Conquerors%20of%20Wraeclast?");
      // Currency slug must not contain raw un-normalized whitespace
      expect(override.data.query.exchange.want[0]).not.toContain(" ");
    });
  });

  describe("5. Waystone & Vendor Regex Matrix (poe2_regex)", () => {
    const matrix: Array<{
      label: string;
      args: Record<string, unknown>;
      expectNonEmptyNegation?: boolean;
    }> = [
      {
        label: "es/ci 50-char",
        args: { domain: "waystone", avoid_hazards: true, archetypes: ["es", "ci"], max_chars: 50 },
        expectNonEmptyNegation: true,
      },
      {
        label: "es/ci 250-char",
        args: { domain: "waystone", avoid_hazards: true, archetypes: ["es", "ci"], max_chars: 250 },
        expectNonEmptyNegation: true,
      },
      {
        label: "es_ci 50-char",
        args: { domain: "waystone", avoid_hazards: true, archetypes: ["es_ci"], max_chars: 50 },
        expectNonEmptyNegation: true,
      },
      {
        label: "es_ci 250-char with pack/rarity",
        args: { domain: "waystone", avoid_hazards: true, archetypes: ["es_ci"], max_chars: 250, min_pack_size: 25, min_item_rarity: 60 },
        expectNonEmptyNegation: true,
      },
      {
        label: "bleed/melee/leech 50-char",
        args: { domain: "waystone", avoid_hazards: true, archetypes: ["bleed", "melee", "leech"], max_chars: 50 },
        expectNonEmptyNegation: true,
      },
      {
        label: "bleed/melee/leech 250-char",
        args: { domain: "waystone", avoid_hazards: true, archetypes: ["bleed", "melee", "leech"], max_chars: 250 },
        expectNonEmptyNegation: true,
      },
      {
        label: "minion 50-char",
        args: { domain: "waystone", avoid_hazards: true, archetypes: ["minion"], max_chars: 50 },
        expectNonEmptyNegation: true,
      },
      {
        label: "minion 250-char",
        args: { domain: "waystone", avoid_hazards: true, archetypes: ["minion"], max_chars: 250 },
        expectNonEmptyNegation: true,
      },
      {
        label: "vendor 50-char",
        args: { domain: "vendor", must_match: ["movement speed"], any_match: ["+1 to Level", "Spirit"], max_chars: 50 },
      },
      {
        label: "stash 250-char",
        args: { domain: "stash", any_match: ["Spirit", "Projectile Skills"], exclude: ["Burning Ground"], max_chars: 250 },
      },
    ];

    for (const tc of matrix) {
      it(`compiles ${tc.label} within cap with 0 false positives and balanced PoE2 syntax`, async () => {
        const handle = createExileMcpMcpHandler();
        const maxChars = Number(tc.args.max_chars);
        const { data } = await callMcpTool<{
          domain: string;
          regex: string;
          char_length: number;
          max_chars: number;
          within_client_limit: boolean;
          false_positives: number;
          clauses: Array<{ negated: boolean }>;
        }>(handle, "poe2_regex", tc.args);

        expect(data.char_length).toBe(data.regex.length);
        expect(data.char_length).toBeLessThanOrEqual(maxChars);
        expect(data.within_client_limit).toBe(true);
        expect(data.false_positives).toBe(0);
        assertValidPoe2RegexSyntax(data.regex);

        if (tc.expectNonEmptyNegation) {
          expect(data.regex.length, `${tc.label} returned empty regex`).toBeGreaterThan(0);
          expect(data.clauses.some((c) => c.negated), `${tc.label} produced no negation clause`).toBe(true);
        }
      });
    }
  });

  describe("6. All 6 Built-In MCP Prompts (prompts/get)", () => {
    const validToolNames = new Set<string>(EXILE_MCP_TOOLS.map((t) => t.name));

    const promptCases: Array<{
      name: string;
      args: Record<string, string>;
      expectedTools: string[];
    }> = [
      {
        name: "plan-craft",
        args: { base: "Breach Ring", targets: "T1 maximum Life, T1 Fire Resistance", ilvl: "82", buy_exalted: "800" },
        expectedTools: ["poe2_craft_sweetspot", "poe2_craft_plan", "poe2_trade_url", "poe2_check_copy"],
      },
      {
        name: "mid-craft-coach",
        args: {
          item_text: "Item Class: Rings\nRarity: Rare\nTempest Coil\nBreach Ring\n--------\nItem Level: 82\n--------\n+114 to maximum Life",
          targets: "T1 Chaos Resistance",
          buy_exalted: "1600",
        },
        expectedTools: ["poe2_parse_item", "poe2_craft_next"],
      },
      {
        name: "audit-build",
        args: { code_or_xml: join(POBS_DIR, "rakurimosa-blood-mage-bleed.pob") },
        expectedTools: ["poe2_pob_audit", "poe2_pob_supports", "poe2_pob_fix_gaps", "poe2_pob_spirit"],
      },
      {
        name: "waystone-regex",
        args: { archetypes: "es_ci", max_chars: "50" },
        expectedTools: ["poe2_regex"],
      },
      {
        name: "league-start-plan",
        args: { stage: "league_start", budget: "low" },
        expectedTools: ["poe2_farming_strategy", "poe2_boss_ev", "poe2_prices_live", "poe2_check_copy"],
      },
      {
        name: "hype-breakout-scan",
        args: { query: "Deadeye", transcript_dir: "/tmp/transcripts" },
        expectedTools: ["poe2_hype_scan", "poe2_meta_live", "poe2_prices_live", "poe2_trade_url"],
      },
    ];

    it("covers all 6 registered prompts in EXILE_MCP_PROMPTS", () => {
      expect(promptCases.map((p) => p.name)).toEqual(EXILE_MCP_PROMPTS.map((p) => p.name));
    });

    for (const pc of promptCases) {
      it(`renders prompt "${pc.name}" with glossary-clean copy and accurate tool names`, async () => {
        const handle = createExileMcpMcpHandler();
        const res = await handle({
          jsonrpc: "2.0",
          id: rpcId++,
          method: "prompts/get",
          params: { name: pc.name, arguments: pc.args },
        });
        expect(res?.error).toBeUndefined();
        const result = res?.result as {
          description: string;
          messages: Array<{ role: string; content: { type: string; text: string } }>;
        };
        expect(result.description.length).toBeGreaterThan(10);
        expect(result.messages).toHaveLength(1);
        expect(result.messages[0]?.role).toBe("user");
        expect(result.messages[0]?.content.type).toBe("text");

        const text = result.messages[0]!.content.text;
        expect(checkPoe2Copy(text).ok, `Prompt ${pc.name} failed glossary check`).toBe(true);
        for (const toolName of pc.expectedTools) {
          expect(validToolNames.has(toolName)).toBe(true);
          expect(text).toContain(toolName);
        }
        // Verify every backticked `poe2_*` identifier mentioned in prompt exists in EXILE_MCP_TOOLS
        const referencedTools = [...text.matchAll(/`(poe2_[a-z0-9_]+)`/g)].map((m) => m[1]!);
        for (const ref of referencedTools) {
          expect(validToolNames.has(ref), `Prompt ${pc.name} referenced unknown tool ${ref}`).toBe(true);
        }
      });
    }
  });

  describe("7. Host Compatibility — <48 KB Payload Ceiling & Error Ergonomics", () => {
    // The long timeout is for machines with PoB installed, where poe2_pob_tree_next runs real calculations.
    it("keeps structuredContent strictly under 48 KB across all offline-capable MCP tools and real inputs", { timeout: 300_000 }, async () => {
      const handle = createExileMcpMcpHandler();
      const txDir = makeTempDir("exile-tx-");
      mkdirSync(txDir, { recursive: true });
      writeFileSync(
        join(txDir, "sample.txt"),
        "Deadeye Lightning Arrow on Gemini Bow with Kamasan Tiara is strong in Conquerors of Wraeclast.",
        "utf8",
      );

      const amuletStart = loadNamedItem("Doom Clasp");
      const tempestCoil = loadNamedItem("Tempest Coil");
      const damnationPendant = loadNamedItem("Damnation Pendant");

      const pobInputs = [
        { label: "rakurimosa", path: join(POBS_DIR, "rakurimosa-blood-mage-bleed.pob") },
        { label: "smith-inflated", path: join(POBS_DIR, "smith-shield-wall-inflated.pob") },
        { label: "witchhunter-swap", path: join(POBS_DIR, "witchhunter-galvanic-crossbow.pob") },
        { label: "infernalist-ci", path: join(POBS_DIR, "infernalist-raging-spirits-ci.pob") },
      ];

      const calls: Array<{ label: string; tool: string; args: Record<string, unknown> }> = [
        { label: "status", tool: "exile-mcp_status", args: {} },
        { label: "regex", tool: "poe2_regex", args: { domain: "waystone", avoid_hazards: true, archetypes: ["es_ci"], max_chars: 250, min_pack_size: 25 } },
        { label: "explain_mechanic", tool: "poe2_explain_mechanic", args: { topic: "Omen of Whittling; Fracturing Orb; Chaos Inoculation" } },
        { label: "search_knowledge", tool: "poe2_search_knowledge", args: { query: "block cap chaos energy shield" } },
        { label: "parse_item(amulet_start)", tool: "poe2_parse_item", args: { text: amuletStart } },
        { label: "parse_item(Tempest Coil)", tool: "poe2_parse_item", args: { text: tempestCoil } },
        { label: "parse_item(Damnation Pendant)", tool: "poe2_parse_item", args: { text: damnationPendant } },
        { label: "craft_odds", tool: "poe2_craft_odds", args: { base: "Gold Amulet", ilvl: 81, target: "T1 all elemental resistances", lever: "Perfect Exalted Orb" } },
        { label: "craft_sweetspot", tool: "poe2_craft_sweetspot", args: { base: "Gold Amulet", targets: ["T1 maximum Life", "T1 all elemental resistances"] } },
        { label: "craft_plan", tool: "poe2_craft_plan", args: { base: "Breach Ring", ilvl: 82, targets: ["T1 Chaos Resistance", "T1 Cold Resistance"], buy_div: 8, sims: 250 } },
        { label: "craft_next(amulet_start)", tool: "poe2_craft_next", args: { item_text: amuletStart, targets: ["T1 all elemental resistances", "T1 maximum Life"], catalyst: "xoph", quality: 20 } },
        { label: "craft_coach(Tempest Coil)", tool: "poe2_craft_coach", args: { item_text: tempestCoil, targets: ["T1 Chaos Resistance", "T1 Cold Resistance"] } },
      { label: "craft_next(Tempest Coil)", tool: "poe2_craft_next", args: { item_text: tempestCoil, targets: ["T1 Chaos Resistance", "T1 Cold Resistance"], buy_div: 8 } },
        { label: "craft_next(Damnation Pendant)", tool: "poe2_craft_next", args: { item_text: damnationPendant, targets: ["maximum Energy Shield"], keep: ["Projectile Skills", "to Spirit"] } },
        { label: "craft_validate(Crimson Copper on rare ring)", tool: "poe2_craft_validate", args: { item_text: tempestCoil, steps: ["Crimson Copper Forgemark"] } },
        { label: "pob_fix_gaps", tool: "poe2_pob_fix_gaps", args: { fire_res: -32, cold_res: -50, lightning_res: -60, chaos_res: 8, available_sockets: 8 } },
        { label: "pob_tree_build", tool: "poe2_pob_tree_build", args: { class_name: "Duelist", ascendancy: "Master at Arms", targets: ["Giant's Blood", "Iron Reflexes", "Prolonged Assault", 20785], weapon_set_2_targets: ["Bolstering Presence", "Inspiring Leader"] } },
        {
          label: "pob_peer_diff",
          tool: "poe2_pob_peer_diff",
          args: {
            code_or_xml: join(POBS_DIR, "deadeye-ice-shot-lvl92.xml"),
            peers: [join(POBS_DIR, "deadeye-ice-shot-cold-lvl92.xml")],
          },
        },
        { label: "pob_compare", tool: "poe2_pob_compare", args: { code_a: pobInputs[0]!.path, code_b: pobInputs[3]!.path } },
        { label: "boss_ev", tool: "poe2_boss_ev", args: {} },
        { label: "boss_readiness", tool: "poe2_boss_readiness", args: { boss: "Arbiter of Divinity", character: { sheet_dps: 148000 } } },
        { label: "farming_strategy", tool: "poe2_farming_strategy", args: { stage: "endgame", budget: "high" } },
        { label: "trade_url", tool: "poe2_trade_url", args: { category: "accessory.amulet", min_spirit: 45, stats: [{ text: "+# to Level of all Projectile Skills", min: 3 }] } },
        { label: "trade_bases(offline)", tool: "poe2_trade_bases", args: { base_type: "Breach Ring", target_mods: ["T1 maximum Life"], execute: false } },
        { label: "trade_craft_snipe(offline)", tool: "poe2_trade_craft_snipe", args: { category: "accessory.ring", keeper_mods: [{ text: "+# to maximum Life", min: 90 }], open_suffixes: 1, execute: false } },
        { label: "trade_craft_fix_snipe(offline)", tool: "poe2_trade_craft_fix_snipe", args: { category: "weapon.bow", keeper_mods: [{ text: "+# to Level of all Projectile Skills", min: 4 }], execute: false } },
        { label: "trade_upgrade_search(dry_run)", tool: "poe2_trade_upgrade_search", args: { slot: "boots", budget_div: 5, character: { resists: { fire: 60 }, defence_profile: "evasion" }, preferences: { dry_run: true } } },
        { label: "meta_snapshot(list)", tool: "poe2_meta_snapshot", args: { action: "list", cache_dir: "./.nonexistent-snapshot-cache" } },
        { label: "bulk_craft(offline)", tool: "poe2_bulk_craft", args: { base_type: "Warmonger Bow", target_mods: ["% increased Physical Damage", "+# to Level of all Projectile Skills"], execute: false } },
        { label: "anoint_plan(offline)", tool: "poe2_anoint_plan", args: { code_or_xml: pobInputs[0]!.path, execute: false } },
        { label: "jewel_recommend(offline)", tool: "poe2_jewel_recommend", args: { ascendancy: "Deadeye", skill: "Ice Shot", budget_div: 5, execute: false, live_prices: false } },
        { label: "rune_compare(offline)", tool: "poe2_rune_compare", args: { code_or_xml: pobInputs[0]!.path, slot: "bow", execute: false } },
        { label: "trade_upgrade(offline)", tool: "poe2_trade_upgrade", args: { code_or_xml: pobInputs[0]!.path, slot: "Helmet", budget_div: 5, execute: false } },
        { label: "upgrade_efficiency(offline)", tool: "poe2_upgrade_efficiency", args: { code_or_xml: pobInputs[0]!.path, slots: ["Weapon 1", "Amulet"], execute: false } },
        { label: "trade_exchange", tool: "poe2_trade_exchange", args: { want: ["div"], have: ["ex"] } },
        {
          label: "econ_arbitrage",
          tool: "poe2_econ_arbitrage",
          args: { quotes: [{ pair: "Divine/Exalt", base: "Divine Orb", quote: "Exalted Orb", bidEx: 280, askEx: 295, volume24h: 400, goldFeePerUnit: 300 }] },
        },
        { label: "price_item(Tempest Coil)", tool: "poe2_price_item", args: { item_text: tempestCoil } },
        { label: "price_item(Damnation Pendant)", tool: "poe2_price_item", args: { item_text: damnationPendant } },
        { label: "commander_plan", tool: "poe2_commander_plan", args: { waystone_tier: 15, input_cost_ex: 12, commander_power: 85, offline_hours: 8 } },
        { label: "hype_scan(offline)", tool: "poe2_hype_scan", args: { transcript_dir: txDir, include_reddit: false, include_creators: false } },
        { label: "build_guides(offline)", tool: "poe2_build_guides", args: { offline: true } },
        { label: "creators_manage(list)", tool: "poe2_creators_manage", args: { action: "list" } },
        { label: "check_copy", tool: "poe2_check_copy", args: { text: "Craft for 800 ex or buy for 4 div (200 ex per div)." } },
        { label: "report_outcome(dry_run)", tool: "poe2_report_outcome", args: { item_text: tempestCoil, sold_price: "8 div", dry_run: true } },
        { label: "filter_audit", tool: "poe2_filter_audit", args: { filter_text: "Show\n\tBaseType == \"Divine Orb\"\nHide\n\tBaseType == \"Scroll of Wisdom\"", strictness: "juiced" } },
        { label: "price_batch(offline)", tool: "poe2_price_batch", args: { items: [tempestCoil, damnationPendant], live_comps: false } },
        { label: "submit_feedback(dry_run)", tool: "poe2_submit_feedback", args: { kind: "feature", title: "Test feedback", description: "Payload ceiling test", dry_run: true } },
        { label: "memory(get)", tool: "poe2_memory", args: { action: "get" } },
        { label: "profit_craft(offline)", tool: "poe2_profit_craft", args: { execute: false, archetypes: ["es_helmet", "breach_ring"], sims: 200 } },
        {
          label: "import_build_file",
          tool: "poe2_import_build_file",
          args: {
            build_json: JSON.stringify({
              author: "Test",
              ascendancy: "Witch1",
              name: "80+ Endgame Infernalist",
              skills: [{ id: "Metadata/Items/Gem/SkillGemRagingSpirits", support_skills: [] }],
              inventory_slots: [{ additional_text: "Rattling Sceptre", inventory_id: "Weapon1" }],
              passives: [{ id: "minion1" }, { id: "minion2" }],
            }),
            save: false,
          },
        },
        { label: "ninja_builds(offline)", tool: "poe2_ninja_builds", args: { db_path: "./.nonexistent-builds.sqlite", limit: 5 } },
        { label: "pob_patch_impact", tool: "poe2_pob_patch_impact", args: { code_or_xml: pobInputs[0]!.path } },
        { label: "map_clear", tool: "poe2_map_clear", args: { code_or_xml: pobInputs[0]!.path, tier: 15, mods: ["Monsters deal 100% of Physical Damage as Extra Cold"] } },
        { label: "explain_calc", tool: "poe2_explain_calc", args: { code_or_xml: pobInputs[0]!.path, stat: "dps" } },
        {
          label: "trade_joint_cart",
          tool: "poe2_trade_joint_cart",
          args: {
            code_or_xml: pobInputs[0]!.path,
            budget_div: 5,
            candidates_by_slot: {
              Helmet: [{ id: "h1", label: "Res Helm", slot: "Helmet", priceDiv: 2, deltaDpsPct: 8, deltaFireRes: 30 }],
            },
          },
        },
        {
          label: "trade_semi_finished",
          tool: "poe2_trade_semi_finished",
          args: {
            finished_listings: [{ id: "fin-1", label: "Finished Ring", priceEx: 400 }],
            semi_finished_listings: [{ id: "semi-1", label: "Semi Ring", priceEx: 100, rawText: tempestCoil }],
            targets: ["T1 maximum Life", "T1 Chaos Resistance"],
          },
        },
        { label: "filter_generate", tool: "poe2_filter_generate", args: { strictness: "strict", theme: "obsidian_gold" } },
        {
          label: "filter_restyle",
          tool: "poe2_filter_restyle",
          args: {
            filter_text: "Show\n\tBaseType == \"Crimson Copper\" \"Divine Orb\"\nHide\n\tBaseType == \"Scroll of Wisdom\"",
            theme: "arcane_violet",
          },
        },
        {
          label: "mod_pool",
          tool: "poe2_mod_pool",
          args: { base_type: "Warmonger Bow", side: "suffix", ilvl: 82, limit: 25 },
        },
        {
          label: "filter_patch",
          tool: "poe2_filter_patch",
          args: {
            filter_text: "Hide\n\tBaseType == \"Armourer's Scrap\" \"Scroll of Wisdom\"",
            unhide_basetypes: ["Armourer's Scrap"],
          },
        },
        {
          label: "farming_kit",
          tool: "poe2_farming_kit",
          args: { strategy: "abyss_low" },
        },
        {
          label: "client_log",
          tool: "poe2_client_log",
          args: {
            text: "2026/12/22 21:00:01 You have entered The Coastwatch.\n2026/12/22 21:00:04 Exile has been slain.\n2026/12/22 21:00:05 @From Brandy: watch the socket",
            max_recent: 10,
          },
        },
        {
          label: "pob_mutate",
          tool: "poe2_pob_mutate",
          args: {
            code_or_xml: pobInputs[0]!.path,
            mutations: [{ type: "set_config_input", name: "enemyIsBoss", value: "Pinnacle" }],
          },
        },
        {
          label: "pob_diff",
          tool: "poe2_pob_diff",
          args: {
            build_a: pobInputs[0]!.path,
            build_b: pobInputs[1]?.path ?? pobInputs[0]!.path,
          },
        },
        {
          label: "entity_base",
          tool: "poe2_entity",
          args: { kind: "base", query: "bow", limit: 10 },
        },
      ];

      for (const pob of pobInputs) {
        calls.push({ label: `pob_audit(${pob.label})`, tool: "poe2_pob_audit", args: { code_or_xml: pob.path } });
        calls.push({ label: `whatif(${pob.label})`, tool: "poe2_whatif", args: { code_or_xml: pob.path } });
        calls.push({ label: `pob_tree(${pob.label})`, tool: "poe2_pob_tree", args: { code_or_xml: pob.path } });
        calls.push({ label: `pob_tree_next(${pob.label})`, tool: "poe2_pob_tree_next", args: { code_or_xml: pob.path } });
        calls.push({ label: `pob_roadmap(${pob.label})`, tool: "poe2_pob_roadmap", args: { code_or_xml: pob.path } });
        calls.push({ label: `pob_supports(${pob.label})`, tool: "poe2_pob_supports", args: { code_or_xml: pob.path } });
        calls.push({ label: `pob_spirit(${pob.label})`, tool: "poe2_pob_spirit", args: { code_or_xml: pob.path } });
        calls.push({ label: `pob_weights(${pob.label})`, tool: "poe2_pob_weights", args: { code_or_xml: pob.path } });
      }

      // Ensure every offline-capable tool (43 of 47; remaining 4 are live-only network tools) was exercised
      const coveredTools = new Set(calls.map((c) => c.tool));
      const networkOnlyTools = new Set([
        "poe2_meta_live",
        "poe2_prices_live",
        "poe2_creator_pulse",
        "poe2_trade_search",
        "poe2_guide_import",
      ]);
      for (const tool of EXILE_MCP_TOOLS) {
        if (!networkOnlyTools.has(tool.name)) {
          expect(coveredTools.has(tool.name), `Offline tool ${tool.name} not covered in payload ceiling matrix`).toBe(true);
        }
      }

      for (const c of calls) {
        const { byteLength } = await callMcpTool(handle, c.tool, c.args);
        expect(byteLength, `${c.label} payload (${byteLength} bytes) >= 48 KB`).toBeLessThan(HOST_PAYLOAD_CAP_BYTES);
      }
    });

    it("handles bad inputs cleanly without unhandled exceptions or NaN/Infinity", async () => {
      const handle = createExileMcpMcpHandler();

      const badErrorCases: Array<{ tool: string; args: Record<string, unknown> }> = [
        { tool: "poe2_pob_audit", args: { code_or_xml: "not-a-valid-pob-$$$" } },
        { tool: "poe2_pob_tree", args: { code_or_xml: "not-a-valid-pob-$$$" } },
        { tool: "poe2_pob_supports", args: { code_or_xml: "not-a-valid-pob-$$$" } },
        { tool: "poe2_pob_compare", args: { code_a: "not-a-valid-pob-$$$", code_b: "not-a-valid-pob-$$$" } },
        { tool: "poe2_pob_roadmap", args: { code_or_xml: "not-a-valid-pob-$$$" } },
        { tool: "poe2_pob_spirit", args: { code_or_xml: "not-a-valid-pob-$$$" } },
        { tool: "poe2_craft_odds", args: { base: "NotARealBase123", ilvl: 82, target: "T1 maximum Life" } },
        { tool: "poe2_craft_sweetspot", args: { base: "NotARealBase123", targets: ["T1 maximum Life"] } },
        { tool: "poe2_craft_plan", args: { base: "NotARealBase123", ilvl: 82, targets: ["T1 maximum Life"], sims: 50 } },
        { tool: "poe2_craft_next", args: { item_text: "", targets: ["T1 maximum Life"] } },
      ];

      for (const tc of badErrorCases) {
        const res = await callMcpToolRaw(handle, tc.tool, tc.args);
        const env = res.result as McpToolCallEnvelope | undefined;
        const hasCleanError = Boolean(res.error) || env?.isError === true;
        expect(hasCleanError, `${tc.tool} should return clean error for invalid input`).toBe(true);
        const msg = res.error?.message ?? env?.content?.[0]?.text ?? "";
        expect(msg.length).toBeGreaterThan(0);
        if (env?.structuredContent) assertNoNonFiniteNumbers(env.structuredContent, tc.tool);
      }

      // Structured-graceful bad inputs (empty item text / ilvl: 0) must never emit NaN or Infinity
      const gracefulCases: Array<{ tool: string; args: Record<string, unknown> }> = [
        { tool: "poe2_parse_item", args: { text: "" } },
        { tool: "poe2_price_item", args: { item_text: "" } },
        { tool: "poe2_craft_odds", args: { base: "Rings", ilvl: 0, target: "T1 maximum Life" } },
        { tool: "poe2_craft_plan", args: { base: "Rings", ilvl: 0, targets: ["T1 maximum Life"], sims: 50 } },
      ];
      for (const tc of gracefulCases) {
        const res = await callMcpToolRaw(handle, tc.tool, tc.args);
        expect(res.error).toBeUndefined();
        const env = res.result as McpToolCallEnvelope;
        expect(env.content?.[0]?.type).toBe("text");
        if (env.structuredContent) {
          assertNoNonFiniteNumbers(env.structuredContent, `${tc.tool}(graceful)`);
        }
      }
    });
  });

  describe("8. New Scenario Fixture Integrity (scenarios-pob-trade-regex.json)", () => {
    const scenariosPath = join(FIXTURES_DIR, "scenarios-pob-trade-regex.json");
    const parsed = JSON.parse(readFileSync(scenariosPath, "utf8")) as {
      version: number;
      scenarios: Array<{
        id: string;
        title?: string;
        category?: string;
        prompt: string;
        files?: string[];
        expectedTools?: string[];
      }>;
    };
    const validTools = new Set<string>(EXILE_MCP_TOOLS.map((t) => t.name));

    it("contains 8-10 valid scenarios with existing fixture files, valid expectedTools, and glossary-clean copy", () => {
      expect(parsed.version).toBe(1);
      expect(parsed.scenarios.length).toBeGreaterThanOrEqual(8);
      expect(parsed.scenarios.length).toBeLessThanOrEqual(10);

      const ids = new Set<string>();
      for (const sc of parsed.scenarios) {
        expect(ids.has(sc.id), `Duplicate scenario id: ${sc.id}`).toBe(false);
        ids.add(sc.id);
        expect(sc.prompt.trim().length).toBeGreaterThan(20);
        expect(checkPoe2Copy(sc.prompt).ok, `Scenario ${sc.id} prompt failed glossary check`).toBe(true);
        for (const t of sc.expectedTools ?? []) {
          expect(validTools.has(t), `Scenario ${sc.id} references unknown tool ${t}`).toBe(true);
        }
        for (const rel of sc.files ?? []) {
          const resolved = isAbsolute(rel)
            ? rel
            : [join(FIXTURES_DIR, rel), join(POBS_DIR, rel), join(PKG_ROOT, rel)].find((p) => existsSync(p)) ??
              join(FIXTURES_DIR, rel);
          expect(existsSync(resolved), `Missing fixture file ${rel} for scenario ${sc.id}`).toBe(true);
        }
      }
    });
  });
});
