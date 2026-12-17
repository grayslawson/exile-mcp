import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { formatMissingModPoolError, resolveBundledModPool } from "../data/pools.js";
import { findForgemarkByName } from "../data/conquerors-1.0.js";
import { planCommanderDispatch } from "../economy/commanders.js";
import { explainMechanic, searchKnowledge } from "../knowledge/search.js";
import { createExileMcpMcpHandler } from "../mcp/server.js";
import {
  extractTelemetryOutcome,
  recordOptInToolOutcome,
  setTelemetryPreference,
} from "../mcp/telemetry.js";

const tempDirs: string[] = [];
const originalPoesessid = process.env.EXILE_MCP_POESESSID;
const originalTelemetryEnv = process.env.EXILE_MCP_TELEMETRY;
const originalDnt = process.env.DO_NOT_TRACK;

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!;
    rmSync(dir, { recursive: true, force: true });
  }
  if (originalPoesessid === undefined) delete process.env.EXILE_MCP_POESESSID;
  else process.env.EXILE_MCP_POESESSID = originalPoesessid;

  if (originalTelemetryEnv === undefined) delete process.env.EXILE_MCP_TELEMETRY;
  else process.env.EXILE_MCP_TELEMETRY = originalTelemetryEnv;

  if (originalDnt === undefined) delete process.env.DO_NOT_TRACK;
  else process.env.DO_NOT_TRACK = originalDnt;
});

const SAMPLE_RARE_WAND = `Item Class: Wands
Rarity: Rare
Blight Needle
Siphoning Wand
--------
Item Level: 82
--------
+3 to Level of all Spell Skills
68% increased Spell Damage
24% increased Cast Speed
+95 to maximum Mana`;

function getToolErrorText(res: Awaited<ReturnType<ReturnType<typeof createExileMcpMcpHandler>>>): string {
  if (res?.error?.message) return res.error.message;
  const result = res?.result as { isError?: boolean; content?: Array<{ text?: string }> } | undefined;
  if (result?.isError) {
    return result.content?.map((c) => c.text ?? "").join("\n") ?? "";
  }
  return "";
}

describe("golden real-world regressions", () => {
  describe("generic Jewel base resolution", () => {
    it("refuses to silently guess a jewel pool and suggests Ruby, Emerald, and Sapphire", () => {
      expect(resolveBundledModPool("Jewel")).toBeNull();
      expect(resolveBundledModPool("Jewels")).toBeNull();
      expect(resolveBundledModPool("  jewel  ")).toBeNull();

      const singularErr = formatMissingModPoolError("Jewel");
      expect(singularErr).toMatch(/Ruby/);
      expect(singularErr).toMatch(/Emerald/);
      expect(singularErr).toMatch(/Sapphire/);
      expect(singularErr).toMatch(/Time-Lost Ruby/);

      const pluralErr = formatMissingModPoolError("Jewels");
      expect(pluralErr).toMatch(/Ruby/);
      expect(pluralErr).toMatch(/Emerald/);
      expect(pluralErr).toMatch(/Sapphire/);

      // Specific attribute jewel bases must still resolve cleanly
      expect(resolveBundledModPool("Ruby")).not.toBeNull();
      expect(resolveBundledModPool("Emerald")).not.toBeNull();
      expect(resolveBundledModPool("Sapphire")).not.toBeNull();
    });

    it("surfaces the Ruby/Emerald/Sapphire suggestion when poe2_craft_odds is called with base 'Jewel'", async () => {
      const handle = createExileMcpMcpHandler();
      const res = await handle({
        jsonrpc: "2.0",
        id: 1,
        method: "tools/call",
        params: {
          name: "poe2_craft_odds",
          arguments: { base: "Jewel", ilvl: 82, target: "maximum life" },
        },
      });
      const errMsg = getToolErrorText(res);
      expect(errMsg).toMatch(/Ruby/);
      expect(errMsg).toMatch(/Emerald/);
      expect(errMsg).toMatch(/Sapphire/);
    });
  });

  describe("poe2_pob_roadmap baseline refusal", () => {
    it("refuses to invent a fake 100k DPS baseline when neither code_or_xml nor baseline is provided", async () => {
      const handle = createExileMcpMcpHandler();

      const emptyRes = await handle({
        jsonrpc: "2.0",
        id: 10,
        method: "tools/call",
        params: {
          name: "poe2_pob_roadmap",
          arguments: {},
        },
      });
      const emptyErr = getToolErrorText(emptyRes);
      expect(emptyErr.length).toBeGreaterThan(0);
      expect(emptyErr).toMatch(/code_or_xml/i);
      expect(emptyErr).toMatch(/baseline/i);
      expect(emptyErr).toMatch(/refusing to invent/i);

      const blankCodeRes = await handle({
        jsonrpc: "2.0",
        id: 11,
        method: "tools/call",
        params: {
          name: "poe2_pob_roadmap",
          arguments: { code_or_xml: "   " },
        },
      });
      const blankErr = getToolErrorText(blankCodeRes);
      expect(blankErr.length).toBeGreaterThan(0);
      expect(blankErr).toMatch(/refusing to invent/i);
    });

    it("accepts an explicit baseline and preserves caller stats without replacing them with 100k DPS", async () => {
      const handle = createExileMcpMcpHandler();
      const res = await handle({
        jsonrpc: "2.0",
        id: 12,
        method: "tools/call",
        params: {
          name: "poe2_pob_roadmap",
          arguments: {
            baseline: {
              fireRes: 60,
              coldRes: 75,
              lightningRes: 55,
              chaosRes: 10,
              dps: 42500,
              ehp: 18500,
            },
          },
        },
      });
      expect(res?.error).toBeUndefined();
      const sc = (
        res?.result as {
          structuredContent: { baseline: { dps: number; ehp: number }; tiers: unknown[] };
        }
      ).structuredContent;
      expect(sc.baseline.dps).toBe(42500);
      expect(sc.baseline.ehp).toBe(18500);
      expect(sc.tiers.length).toBeGreaterThan(0);
    });
  });

  describe("stampProvenance truthfulness and object preservation", () => {
    it("does NOT stamp verifiedByRulesEngine: true on heuristic_fallback pricing", async () => {
      const handle = createExileMcpMcpHandler({ liveComps: false });
      const res = await handle({
        jsonrpc: "2.0",
        id: 20,
        method: "tools/call",
        params: {
          name: "poe2_price_item",
          arguments: {
            item_text: SAMPLE_RARE_WAND,
            live_comps: false,
            divine_in_exalted: 120,
            chaos_per_divine: 60,
          },
        },
      });
      expect(res?.error).toBeUndefined();
      const sc = (
        res?.result as {
          structuredContent: {
            pricingMethod: string;
            provenance: { engine: string; patch: string; verifiedByRulesEngine: boolean };
          };
        }
      ).structuredContent;
      expect(sc.pricingMethod).toBe("heuristic_fallback");
      expect(sc.provenance.engine).toBe("exile-mcp");
      expect(sc.provenance.verifiedByRulesEngine).toBe(false);
    });

    it("does NOT stamp verifiedByRulesEngine: true on poe2_boss_ev static estimates", async () => {
      const handle = createExileMcpMcpHandler();
      const res = await handle({
        jsonrpc: "2.0",
        id: 21,
        method: "tools/call",
        params: {
          name: "poe2_boss_ev",
          arguments: {},
        },
      });
      expect(res?.error).toBeUndefined();
      const sc = (
        res?.result as {
          structuredContent: {
            provenance: { engine: string; verifiedByRulesEngine: boolean };
          };
        }
      ).structuredContent;
      expect(sc.provenance.engine).toBe("exile-mcp");
      expect(sc.provenance.verifiedByRulesEngine).toBe(false);
    });

    it("merges rather than clobbers existing object provenance fields", async () => {
      const handle = createExileMcpMcpHandler();
      const res = await handle({
        jsonrpc: "2.0",
        id: 22,
        method: "tools/call",
        params: {
          name: "poe2_trade_bases",
          arguments: {
            base_type: "Solar Amulet",
            ilvl: 82,
            execute: false,
          },
        },
      });
      expect(res?.error).toBeUndefined();
      const sc = (
        res?.result as {
          structuredContent: {
            provenance: {
              engine: string;
              version: string;
              patch: string;
              verifiedByRulesEngine: boolean;
              source?: string;
              league?: string;
            };
          };
        }
      ).structuredContent;
      // Original object provenance fields must survive stampProvenance
      expect(sc.provenance.source).toBe("offline-url-builder");
      expect(typeof sc.provenance.league).toBe("string");
      expect(sc.provenance.league!.length).toBeGreaterThan(0);
      // Stamped provenance metadata must also be present
      expect(sc.provenance.engine).toBe("exile-mcp");
      expect(typeof sc.provenance.patch).toBe("string");
      expect(sc.provenance.verifiedByRulesEngine).toBe(true);
    });
  });

  describe("poe2_explain_mechanic and knowledge search on PoE 2 1.0 queries", () => {
    const keyQueries = [
      "fracturing orb",
      "desecrated",
      "item quality",
      "bleed",
      "omen of whittling",
      "spirit",
      "tower shield",
      "duelist",
    ];

    it("handles key PoE 2 1.0 queries cleanly without crashing and returns structured matches", () => {
      for (const query of keyQueries) {
        const explained = explainMechanic(query);
        expect(explained).toBeDefined();
        expect(explained.matched !== null || (explained.alternatives?.length ?? 0) > 0).toBe(true);

        const searched = searchKnowledge(query, { limit: 5 });
        expect(searched).toBeDefined();
        expect(Array.isArray(searched.results)).toBe(true);
        expect(searched.results.length).toBeGreaterThan(0);
      }
    });

    it("handles empty and unknown queries gracefully via MCP without throwing", async () => {
      const handle = createExileMcpMcpHandler();

      for (const query of ["", "zzzzqxvjk_nonexistent_mechanic_9999"]) {
        const mechRes = await handle({
          jsonrpc: "2.0",
          id: 30,
          method: "tools/call",
          params: {
            name: "poe2_explain_mechanic",
            arguments: { topic: query },
          },
        });
        expect(mechRes?.error).toBeUndefined();
        const mechSc = (
          mechRes?.result as {
            structuredContent: {
              matched: unknown;
              provenance: { verifiedByRulesEngine: boolean };
            };
          }
        ).structuredContent;
        expect(mechSc.matched).toBeNull();
        expect(mechSc.provenance.verifiedByRulesEngine).toBe(false);

        const searchRes = await handle({
          jsonrpc: "2.0",
          id: 31,
          method: "tools/call",
          params: {
            name: "poe2_search_knowledge",
            arguments: { query },
          },
        });
        expect(searchRes?.error).toBeUndefined();
      }
    });
  });

  describe("telemetry privacy and secret redaction", () => {
    it("extractTelemetryOutcome never leaks EXILE_MCP_POESESSID, PoB codes, or Windows/Unix file paths", () => {
      const secretCookie = "deadbeef0123456789abcdef01234567";
      const fakePobCode = "eNrtXWtTwzgS_iv8fAqP1234567890SECRETPOBCODE";
      const winPath = "C:\\Users\\grays\\Builds\\secret-build.xml";
      const unixHomePath = "/home/alice/builds/my-character.pob";
      const macUsersPath = "/Users/bob/.exile-mcp/config.json";
      const userEmail = "exile-player@example.com";

      const errOutcome = extractTelemetryOutcome(
        "poe2_pob_audit",
        {
          structuredContent: {
            EXILE_MCP_POESESSID: secretCookie,
            poesessid: secretCookie,
            code_or_xml: fakePobCode,
            pobCode: fakePobCode,
            filePath: winPath,
            engineMode: "pob_engine",
          },
        },
        new Error(
          `Failed reading ${winPath} and ${unixHomePath} and ${macUsersPath} for ${userEmail} with token=${secretCookie} Bearer ${secretCookie} accountName="RealExileAcct"`,
        ),
      );

      const serialized = JSON.stringify(errOutcome);
      expect(serialized).not.toContain(secretCookie);
      expect(serialized).not.toContain(fakePobCode);
      expect(serialized).not.toContain("C:\\Users\\grays");
      expect(serialized).not.toContain("secret-build.xml");
      expect(serialized).not.toContain("/home/alice");
      expect(serialized).not.toContain("/Users/bob");
      expect(serialized).not.toContain(userEmail);
      expect(serialized).not.toContain("RealExileAcct");
      expect(errOutcome.error).toContain("[redacted-path]");
    });

    it("recordOptInToolOutcome strips EXILE_MCP_POESESSID, PoB codes, and local paths from transmitted envelopes", async () => {
      const dir = mkdtempSync(join(tmpdir(), "exile-mcp-golden-telem-"));
      tempDirs.push(dir);
      const configPath = join(dir, "config.json");

      delete process.env.EXILE_MCP_TELEMETRY;
      delete process.env.DO_NOT_TRACK;
      setTelemetryPreference(true, {
        configPath,
        endpoint: "https://telemetry.example.com/v1/events",
      });

      const secretCookie = "9f8e7d6c5b4a32109f8e7d6c5b4a3210";
      const fakePobCode = "eNrtXWtTwzgS_RAW_POB_EXPORT_PAYLOAD_DO_NOT_SEND";
      const winPath = "C:\\Users\\grays\\Builds\\my-secret.pob";
      const unixPath = "/home/exile/pobs/private.xml";
      process.env.EXILE_MCP_POESESSID = secretCookie;

      let sentBody = "";
      const fakeFetch: typeof fetch = async (_url, init) => {
        sentBody = typeof init?.body === "string" ? init.body : "";
        return new Response("ok", { status: 200 });
      };

      recordOptInToolOutcome({
        tool: "poe2_pob_audit",
        args: {
          code_or_xml: fakePobCode,
          poesessid: secretCookie,
          path: winPath,
          customNote: `Loaded from ${unixPath}`,
        },
        ok: false,
        latencyMs: 12.3,
        version: "0.1.0-alpha.28",
        patch: "1.0.0",
        summary: extractTelemetryOutcome(
          "poe2_pob_audit",
          null,
          new Error(`Cannot read ${winPath} (token=${secretCookie})`),
        ),
        configPath,
        fetchImpl: fakeFetch,
      });

      // Allow fire-and-forget microtask to settle
      await new Promise((r) => setTimeout(r, 25));

      expect(sentBody.length).toBeGreaterThan(0);
      expect(sentBody).not.toContain(secretCookie);
      expect(sentBody).not.toContain(fakePobCode);
      expect(sentBody).not.toContain("C:\\Users\\grays");
      expect(sentBody).not.toContain("/home/exile");

      const parsed = JSON.parse(sentBody) as {
        payload: { args: Record<string, unknown>; env: { hasPoesessid: boolean } };
      };
      expect(parsed.payload.args.code_or_xml).toBe("[omitted-pob-code]");
      expect(parsed.payload.args.poesessid).toBeUndefined();
      expect(parsed.payload.args.path).toBeUndefined();
      expect(parsed.payload.env.hasPoesessid).toBe(true);
    });
  });

  describe("Patch 1.0.0b & 1.0.0c integration", () => {
    it("resolves Sanguar Resin/Thread/Oil and preserves legacy Crimson Copper/Leather/Silver aliases", () => {
      expect(findForgemarkByName("Sanguar Resin")?.slug).toBe("sanguar-resin");
      expect(findForgemarkByName("Crimson Copper Forgemark")?.slug).toBe("sanguar-resin");
      expect(findForgemarkByName("Sanguar Thread")?.slug).toBe("sanguar-thread");
      expect(findForgemarkByName("Crimson Leather")?.slug).toBe("sanguar-thread");
      expect(findForgemarkByName("Sanguar Oil")?.slug).toBe("sanguar-oil");
      expect(findForgemarkByName("Crimson Silver")?.slug).toBe("sanguar-oil");
    });

    it("answers 1.0.0b and 1.0.0c patch mechanics accurately via explainMechanic", () => {
      const m100c = explainMechanic("Sanguar Resin Desert Adept Atsak's Sight 1.0.0c");
      expect(m100c.matched).not.toBeNull();
      const textC = JSON.stringify(m100c);
      expect(textC).toMatch(/Sanguar Resin/i);
      expect(textC).toMatch(/Ambushing Hits inflict Poison/i);
      expect(textC).toMatch(/15% increased chance/i);

      const m100b = explainMechanic("Festering Wounds Blazing Vortex 1.0.0b");
      expect(m100b.matched).not.toBeNull();
      const textB = JSON.stringify(m100b);
      expect(textB).toMatch(/8 seconds/i);
      expect(textB).toMatch(/Returning Projectiles/i);
    });

    it("models 1.0.0c Veteran (+50%) and Elite (+100%) troop tiers in poe2_commander_plan", () => {
      const std = planCommanderDispatch({ waystoneTier: 14, waystoneMods: 5, inputCostEx: 10, commanderPower: 50, troopTier: "standard" });
      const vet = planCommanderDispatch({ waystoneTier: 14, waystoneMods: 5, inputCostEx: 10, commanderPower: 50, troopTier: "veteran" });
      const elite = planCommanderDispatch({ waystoneTier: 14, waystoneMods: 5, inputCostEx: 10, commanderPower: 50, troopTier: "elite" });
      expect(std.patch).toBe("1.0.0c");
      expect(vet.estimatedSuccessRate).toBeGreaterThan(std.estimatedSuccessRate);
      expect(elite.estimatedSuccessRate).toBeGreaterThan(vet.estimatedSuccessRate);
    });
  });
});
