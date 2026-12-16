import { describe, expect, it } from "vitest";
import { checkPoe2Copy } from "../knowledge/glossary.js";
import {
  buildElicitationHint,
  buildMissingParamElicitation,
  buildPob2SetupUrlElicitation,
  buildTrade2AuthUrlElicitation,
  buildUrlModeElicitation,
  isPoesessidConfigured,
  parseClientElicitationCapabilities,
  POB2_ENGINE_TOOLS,
  POB2_LUAJIT_SETUP_URL,
  SIGNED_IN_TRADE2_TOOLS,
  TRADE2_SIGNED_IN_SETUP_URL,
} from "./elicitation.js";

describe("MCP 2026-07-28 Elicitation (form & url modes)", () => {
  describe("parseClientElicitationCapabilities", () => {
    it("returns false for both modes when capabilities or elicitation are missing/invalid", () => {
      expect(parseClientElicitationCapabilities(undefined)).toEqual({ form: false, url: false });
      expect(parseClientElicitationCapabilities({})).toEqual({ form: false, url: false });
      expect(parseClientElicitationCapabilities({ capabilities: null })).toEqual({ form: false, url: false });
      expect(parseClientElicitationCapabilities({ capabilities: {} })).toEqual({ form: false, url: false });
      expect(parseClientElicitationCapabilities({ capabilities: { elicitation: [] } })).toEqual({
        form: false,
        url: false,
      });
      expect(parseClientElicitationCapabilities({ capabilities: { elicitation: "yes" } })).toEqual({
        form: false,
        url: false,
      });
    });

    it("handles legacy empty elicitation object as form-only", () => {
      expect(parseClientElicitationCapabilities({ capabilities: { elicitation: {} } })).toEqual({
        form: true,
        url: false,
      });
    });

    it("negotiates form, url, and combined capabilities from object or boolean flags", () => {
      expect(parseClientElicitationCapabilities({ capabilities: { elicitation: { form: {} } } })).toEqual({
        form: true,
        url: false,
      });
      expect(parseClientElicitationCapabilities({ capabilities: { elicitation: { url: {} } } })).toEqual({
        form: false,
        url: true,
      });
      expect(parseClientElicitationCapabilities({ capabilities: { elicitation: { form: {}, url: {} } } })).toEqual({
        form: true,
        url: true,
      });
      expect(parseClientElicitationCapabilities({ capabilities: { elicitation: { form: false, url: true } } })).toEqual({
        form: false,
        url: true,
      });
    });
  });

  describe("form-mode elicitation (buildMissingParamElicitation)", () => {
    it("emits form-mode elicitation for poe2_craft_plan when buy prices are omitted", () => {
      const req = buildMissingParamElicitation("poe2_craft_plan", { base: "Rings", ilvl: 82 });
      expect(req?.method).toBe("elicitation/create");
      expect(req?.params.mode).toBe("form");
      expect(Object.keys(req?.params.requestedSchema.properties ?? {})).toEqual(
        expect.arrayContaining(["buy_exalted", "buy_div", "include_essences"]),
      );
      expect(buildMissingParamElicitation("poe2_craft_plan", { buy_exalted: 100 })).toBeNull();
      expect(buildMissingParamElicitation("poe2_craft_plan", { buy_div: 1.5 })).toBeNull();
    });

    it("emits form-mode elicitation for poe2_commander_plan, poe2_price_item, and poe2_pob_roadmap", () => {
      const commander = buildMissingParamElicitation("poe2_commander_plan", {});
      expect(commander?.params.mode).toBe("form");
      expect(Object.keys(commander?.params.requestedSchema.properties ?? {})).toEqual([
        "waystone_tier",
        "input_cost_ex",
      ]);
      expect(
        buildMissingParamElicitation("poe2_commander_plan", { waystone_tier: 15, input_cost_ex: 10 }),
      ).toBeNull();

      const price = buildMissingParamElicitation("poe2_price_item", { league_stage: "week1_2" });
      expect(price?.params.mode).toBe("form");
      expect(Object.keys(price?.params.requestedSchema.properties ?? {})).toEqual(["divine_in_exalted"]);
      expect(
        buildMissingParamElicitation("poe2_price_item", { league_stage: "week1_2", divine_in_exalted: 180 }),
      ).toBeNull();

      const roadmap = buildMissingParamElicitation("poe2_pob_roadmap", {});
      expect(roadmap?.params.mode).toBe("form");
      expect(Object.keys(roadmap?.params.requestedSchema.properties ?? {})).toEqual(["budget_div", "ele_cap"]);
      expect(buildMissingParamElicitation("poe2_pob_roadmap", { budget_div: 20 })).toBeNull();
    });
  });

  describe("URL-mode elicitation for signed-in Trade2 (buildTrade2AuthUrlElicitation)", () => {
    it("detects EXILE_MCP_POESESSID presence cleanly", () => {
      expect(isPoesessidConfigured({})).toBe(false);
      expect(isPoesessidConfigured({ EXILE_MCP_POESESSID: "" })).toBe(false);
      expect(isPoesessidConfigured({ EXILE_MCP_POESESSID: "   " })).toBe(false);
      expect(isPoesessidConfigured({ EXILE_MCP_POESESSID: "abc123session" })).toBe(true);
    });

    it("emits MCP 2026-07-28 URL-mode elicitation for all 5 signed-in Trade2 tools when EXILE_MCP_POESESSID is unset", () => {
      expect(SIGNED_IN_TRADE2_TOOLS).toEqual([
        "poe2_trade_search",
        "poe2_trade_upgrade",
        "poe2_trade_upgrade_search",
        "poe2_price_item",
        "poe2_price_batch",
      ]);

      const ids = new Set<string>();
      for (const tool of SIGNED_IN_TRADE2_TOOLS) {
        const req = buildTrade2AuthUrlElicitation(tool, { env: {} });
        expect(req).not.toBeNull();
        expect(req?.method).toBe("elicitation/create");
        expect(req?.params.mode).toBe("url");
        expect(req?.params.url).toBe(TRADE2_SIGNED_IN_SETUP_URL);
        expect(req?.params.elicitationId).toMatch(/^trade2-poesessid-/);
        ids.add(req!.params.elicitationId);

        // Secret-safety messaging: must explicitly warn NEVER to paste POESESSID into chat
        expect(req?.params.message).toMatch(/NEVER paste POESESSID into chat/i);
        expect(req?.params.message).toContain("EXILE_MCP_POESESSID");
        expect(req?.params.message).toMatch(/env config/i);
        expect("requestedSchema" in (req?.params ?? {})).toBe(false);
      }
      // Each call produces a distinct elicitationId
      expect(ids.size).toBe(SIGNED_IN_TRADE2_TOOLS.length);
    });

    it("returns null when EXILE_MCP_POESESSID is configured or for non-Trade2 tools", () => {
      for (const tool of SIGNED_IN_TRADE2_TOOLS) {
        expect(buildTrade2AuthUrlElicitation(tool, { env: { EXILE_MCP_POESESSID: "valid-cookie" } })).toBeNull();
      }
      expect(buildTrade2AuthUrlElicitation("poe2_craft_plan", { env: {} })).toBeNull();
      expect(buildTrade2AuthUrlElicitation("exile-mcp_status", { env: {} })).toBeNull();
    });
  });

  describe("URL-mode elicitation for PoB2 LuaJIT setup (buildPob2SetupUrlElicitation)", () => {
    it("emits URL-mode elicitation for PoB2 tools running in heuristic mode", () => {
      for (const tool of POB2_ENGINE_TOOLS) {
        const req = buildPob2SetupUrlElicitation(tool, { heuristicMode: true });
        expect(req).not.toBeNull();
        expect(req?.method).toBe("elicitation/create");
        expect(req?.params.mode).toBe("url");
        expect(req?.params.url).toBe(POB2_LUAJIT_SETUP_URL);
        expect(req?.params.elicitationId).toMatch(/^pob2-luajit-setup-/);
        expect(req?.params.message).toMatch(/LuaJIT/i);
        expect(req?.params.message).toContain("EXILE_MCP_POB_SRC");
        expect(req?.params.message).toMatch(/heuristic mode/i);
      }
    });

    it("returns null when heuristicMode is false or for non-PoB tools", () => {
      expect(buildPob2SetupUrlElicitation("poe2_upgrade_efficiency", { heuristicMode: false })).toBeNull();
      expect(buildPob2SetupUrlElicitation("poe2_craft_plan", { heuristicMode: true })).toBeNull();
      expect(buildUrlModeElicitation("poe2_upgrade_efficiency", { env: {}, pobHeuristicMode: false })).toBeNull();
    });
  });

  describe("buildElicitationHint capability negotiation & mode selection", () => {
    it("emits URL-mode hint for signed-in Trade2 tools when client supports url mode and as advisory fallback when unsupported", () => {
      const supported = buildElicitationHint(
        "poe2_trade_search",
        { base_type: "Breach Ring" },
        { form: false, url: true },
        { env: {}, elicitationId: "test-trade2-1" },
      );
      expect(supported.supported).toBe(true);
      expect(supported.request).toEqual({
        method: "elicitation/create",
        params: {
          mode: "url",
          elicitationId: "test-trade2-1",
          url: TRADE2_SIGNED_IN_SETUP_URL,
          message: expect.stringMatching(/NEVER paste POESESSID into chat/i),
        },
      });

      const advisoryFallback = buildElicitationHint(
        "poe2_trade_upgrade",
        {},
        { form: true, url: false },
        { env: {}, elicitationId: "test-trade2-2" },
      );
      expect(advisoryFallback.supported).toBe(false);
      expect(advisoryFallback.request?.params.mode).toBe("url");

      const configured = buildElicitationHint(
        "poe2_trade_search",
        {},
        { form: true, url: true },
        { env: { EXILE_MCP_POESESSID: "configured-session" } },
      );
      expect(configured.supported).toBe(true);
      expect(configured.request).toBeNull();
    });

    it("handles dual form + url eligibility on poe2_price_item cleanly", () => {
      // Both form params missing + POESESSID missing + client supports both -> form primary, url_request secondary
      const bothCaps = buildElicitationHint(
        "poe2_price_item",
        { item_text: "Rarity: Rare\nBreach Ring" },
        { form: true, url: true },
        { env: {} },
      );
      expect(bothCaps.supported).toBe(true);
      expect(bothCaps.request?.params.mode).toBe("form");
      expect(bothCaps.url_request?.params.mode).toBe("url");
      expect(bothCaps.url_request?.params.url).toBe(TRADE2_SIGNED_IN_SETUP_URL);
      expect(bothCaps.url_supported).toBe(true);

      // Client supports ONLY url mode -> promotes URL-mode elicitation to primary request
      const urlOnly = buildElicitationHint(
        "poe2_price_item",
        { item_text: "Rarity: Rare\nBreach Ring" },
        { form: false, url: true },
        { env: {} },
      );
      expect(urlOnly.supported).toBe(true);
      expect(urlOnly.request?.params.mode).toBe("url");

      // Form params supplied, POESESSID missing -> URL-mode becomes primary request
      const formComplete = buildElicitationHint(
        "poe2_price_item",
        { item_text: "Rarity: Rare\nBreach Ring", league_stage: "week1_2", divine_in_exalted: 180 },
        { form: true, url: true },
        { env: {} },
      );
      expect(formComplete.supported).toBe(true);
      expect(formComplete.request?.params.mode).toBe("url");

      // Both form params and POESESSID supplied -> no elicitation needed
      const allComplete = buildElicitationHint(
        "poe2_price_item",
        { item_text: "Rarity: Rare\nBreach Ring", league_stage: "week1_2", divine_in_exalted: 180 },
        { form: true, url: true },
        { env: { EXILE_MCP_POESESSID: "session-ok" } },
      );
      expect(allComplete.supported).toBe(true);
      expect(allComplete.request).toBeNull();
    });

    it("emits PoB2 LuaJIT URL-mode hint when pobHeuristicMode is true", () => {
      const hint = buildElicitationHint(
        "poe2_whatif",
        { code_or_xml: "<PathOfBuilding2/>" },
        { form: false, url: true },
        { pobHeuristicMode: true, elicitationId: "pob-setup-1" },
      );
      expect(hint.supported).toBe(true);
      expect(hint.request).toEqual({
        method: "elicitation/create",
        params: {
          mode: "url",
          elicitationId: "pob-setup-1",
          url: POB2_LUAJIT_SETUP_URL,
          message: expect.stringMatching(/LuaJIT/i),
        },
      });
    });
  });

  describe("PoE2 glossary copy compliance", () => {
    it("all form-mode and URL-mode elicitation messages pass checkPoe2Copy()", () => {
      const payloads = [
        buildMissingParamElicitation("poe2_craft_plan", {}),
        buildMissingParamElicitation("poe2_price_item", {}),
        buildMissingParamElicitation("poe2_commander_plan", {}),
        buildMissingParamElicitation("poe2_pob_roadmap", {}),
        buildTrade2AuthUrlElicitation("poe2_trade_search", { env: {} }),
        buildPob2SetupUrlElicitation("poe2_whatif", { heuristicMode: true }),
      ];

      for (const payload of payloads) {
        const serialized = JSON.stringify(payload);
        const check = checkPoe2Copy(serialized);
        expect(check.ok, `Glossary violation in ${serialized}: ${JSON.stringify(check.issues)}`).toBe(true);
      }
    });
  });
});
