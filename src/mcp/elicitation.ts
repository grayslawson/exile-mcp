import { randomUUID } from "node:crypto";

export const TRADE2_SIGNED_IN_SETUP_URL =
  "https://github.com/grayslawson/exile-mcp/blob/main/docs/MCP-CLIENTS.md#signed-in-trade2";

export const POB2_LUAJIT_SETUP_URL =
  "https://github.com/grayslawson/exile-mcp/blob/main/docs/MCP-CLIENTS.md#headless-pob2-luajit-calculation-engine";

export const SIGNED_IN_TRADE2_TOOLS: readonly string[] = [
  "poe2_trade_search",
  "poe2_trade_upgrade",
  "poe2_trade_upgrade_search",
  "poe2_price_item",
  "poe2_price_batch",
];

export const POB2_ENGINE_TOOLS: readonly string[] = [
  "poe2_whatif",
  "poe2_jewel_recommend",
  "poe2_rune_compare",
  "poe2_pob_tree_next",
  "poe2_anoint_plan",
  "poe2_pob_supports",
  "poe2_upgrade_efficiency",
  "poe2_pob_audit",
  "poe2_pob_roadmap",
];

const SIGNED_IN_TRADE2_TOOL_SET = new Set<string>(SIGNED_IN_TRADE2_TOOLS);
const POB2_ENGINE_TOOL_SET = new Set<string>(POB2_ENGINE_TOOLS);

export interface ClientElicitationCapabilities {
  form?: boolean;
  url?: boolean;
}

export interface ElicitationFormRequest {
  method: "elicitation/create";
  params: {
    mode: "form";
    message: string;
    requestedSchema: {
      type: "object";
      properties: Record<string, unknown>;
      required?: string[];
    };
  };
}

export interface ElicitationUrlRequest {
  method: "elicitation/create";
  params: {
    mode: "url";
    elicitationId: string;
    url: string;
    message: string;
  };
}

export type ElicitationRequest = ElicitationFormRequest | ElicitationUrlRequest;

export interface ElicitationHint {
  supported: boolean;
  request: ElicitationRequest | null;
  url_request?: ElicitationUrlRequest;
  url_supported?: boolean;
}

export interface ElicitationContext {
  /** Override environment map (defaults to `process.env`) for deterministic testing. */
  env?: Record<string, string | undefined>;
  /** Optional deterministic elicitationId override (defaults to a fresh unique ID). */
  elicitationId?: string;
  /** True when a PoB tool ran in heuristic/fallback mode without headless PoB2 LuaJIT detected. */
  pobHeuristicMode?: boolean;
}

function createElicitationId(prefix: string): string {
  return `${prefix}-${randomUUID()}`;
}

export function isPoesessidConfigured(env: Record<string, string | undefined> = process.env): boolean {
  const raw = env.EXILE_MCP_POESESSID;
  return typeof raw === "string" && raw.trim().length > 0;
}

function isPlainObject(v: unknown): v is Record<string, unknown> {
  return Boolean(v) && typeof v === "object" && !Array.isArray(v);
}

function isProvided(args: Record<string, unknown>, key: string): boolean {
  const v = args[key];
  if (v === undefined || v === null) return false;
  if (typeof v === "string") return v.trim().length > 0;
  if (typeof v === "number") return Number.isFinite(v);
  return true;
}

/**
 * Parses `params.capabilities.elicitation` from an MCP `initialize` request.
 * Follows MCP `2026-07-28` capability semantics:
 * - missing / non-object -> `{ form: false, url: false }`
 * - `{}` (legacy empty object) -> `{ form: true, url: false }`
 * - `{ form: {} }` -> `{ form: true, url: false }`
 * - `{ form: {}, url: {} }` -> `{ form: true, url: true }`
 */
export function parseClientElicitationCapabilities(
  initParams?: Record<string, unknown>,
): ClientElicitationCapabilities {
  if (!isPlainObject(initParams)) {
    return { form: false, url: false };
  }
  const caps = initParams.capabilities;
  if (!isPlainObject(caps)) {
    return { form: false, url: false };
  }
  const elicitation = caps.elicitation;
  if (!isPlainObject(elicitation)) {
    return { form: false, url: false };
  }

  const keys = Object.keys(elicitation);
  if (keys.length === 0) {
    return { form: true, url: false };
  }

  const formVal = elicitation.form;
  const urlVal = elicitation.url;

  const form = formVal === true || isPlainObject(formVal);
  const url = urlVal === true || isPlainObject(urlVal);

  return { form, url };
}

/**
 * Builds an MCP `2026-07-28` Form-Mode `elicitation/create` request schema when helpful
 * optional parameters were omitted on interactive ExileMcp tools.
 * Returns `null` when refinements are already supplied or the tool does not use elicitation.
 */
export function buildMissingParamElicitation(
  toolName: string,
  args: Record<string, unknown>,
): ElicitationFormRequest | null {
  switch (toolName) {
    case "poe2_craft_plan": {
      if (isProvided(args, "buy_exalted") || isProvided(args, "buy_div")) {
        return null;
      }
      return {
        method: "elicitation/create",
        params: {
          mode: "form",
          message:
            "Optional crafting refinements: provide a comparable trade buy price in ex or div for a buy-vs-craft verdict, or toggle Essences.",
          requestedSchema: {
            type: "object",
            properties: {
              buy_exalted: {
                type: "number",
                title: "Comparable Buy Price (ex)",
                description: "Current trade buy price in ex to compute buy-vs-craft verdict and bailout cap.",
                minimum: 0,
              },
              buy_div: {
                type: "number",
                title: "Comparable Buy Price (div)",
                description: "Current trade buy price in div to compute buy-vs-craft verdict and bailout cap.",
                minimum: 0,
              },
              include_essences: {
                type: "boolean",
                title: "Include Essences",
                description: "Allow Greater or Perfect Essence steps in the crafting plan.",
                default: false,
              },
            },
          },
        },
      };
    }

    case "poe2_price_item": {
      const missingStage = !isProvided(args, "league_stage");
      const missingRate = !isProvided(args, "divine_in_exalted");
      if (!missingStage && !missingRate) {
        return null;
      }
      const properties: Record<string, unknown> = {};
      if (missingStage) {
        properties.league_stage = {
          type: "string",
          title: "League Stage",
          description: "League economy phase used to calibrate chaos, ex, and div bands.",
          enum: ["day1_3", "week1_2", "mid_late"],
          default: "week1_2",
        };
      }
      if (missingRate) {
        properties.divine_in_exalted = {
          type: "number",
          title: "Exchange Rate (ex per div)",
          description: "Current ex per div rate on the Currency Exchange (e.g. 120).",
          minimum: 1,
        };
      }
      return {
        method: "elicitation/create",
        params: {
          mode: "form",
          message:
            "Refine this price check with the current league stage and ex per div rate for tighter ex and div bands.",
          requestedSchema: {
            type: "object",
            properties,
          },
        },
      };
    }

    case "poe2_commander_plan": {
      const missingTier = !isProvided(args, "waystone_tier");
      const missingInputCost = !isProvided(args, "input_cost_ex");
      if (!missingTier && !missingInputCost) {
        return null;
      }
      const properties: Record<string, unknown> = {};
      if (missingTier) {
        properties.waystone_tier = {
          type: "integer",
          title: "Waystone Tier",
          description: "Waystone tier from 1 to 16 for Offline Commander difficulty and loot scaling.",
          minimum: 1,
          maximum: 16,
          default: 11,
        };
      }
      if (missingInputCost) {
        properties.input_cost_ex = {
          type: "number",
          title: "Input Cost (ex)",
          description: "Combined market cost of the Waystone and attached Tablets in ex for net ROI calculation.",
          minimum: 0,
        };
      }
      return {
        method: "elicitation/create",
        params: {
          mode: "form",
          message:
            "Supply the Waystone tier and total Waystone + Tablet input cost in ex to refine Offline Commander dispatch ROI.",
          requestedSchema: {
            type: "object",
            properties,
          },
        },
      };
    }

    case "poe2_pob_roadmap": {
      if (isProvided(args, "budget_div")) {
        return null;
      }
      return {
        method: "elicitation/create",
        params: {
          mode: "form",
          message:
            "Refine your PoB2 upgrade roadmap with a target budget in div and your desired elemental resistance cap.",
          requestedSchema: {
            type: "object",
            properties: {
              budget_div: {
                type: "number",
                title: "Target Budget (div)",
                description: "Total upgrade budget in div for the joint gear and rune solver.",
                minimum: 0.1,
              },
              ele_cap: {
                type: "number",
                title: "Elemental Resistance Cap (%)",
                description: "Target elemental resistance cap percentage (default 75%).",
                minimum: 50,
                maximum: 90,
                default: 75,
              },
            },
          },
        },
      };
    }

    default:
      return null;
  }
}

/**
 * Builds an MCP `2026-07-28` URL-Mode `elicitation/create` descriptor for signed-in Trade2
 * setup when `EXILE_MCP_POESESSID` is not configured.
 * Sensitive credentials must NEVER cross the MCP chat boundary; this directs users to
 * configure `EXILE_MCP_POESESSID` out-of-band via their MCP client `env` block.
 */
export function buildTrade2AuthUrlElicitation(
  toolName: string,
  opts?: { env?: Record<string, string | undefined>; elicitationId?: string },
): ElicitationUrlRequest | null {
  if (!SIGNED_IN_TRADE2_TOOL_SET.has(toolName)) {
    return null;
  }
  if (isPoesessidConfigured(opts?.env)) {
    return null;
  }
  return {
    method: "elicitation/create",
    params: {
      mode: "url",
      elicitationId: opts?.elicitationId ?? createElicitationId("trade2-poesessid"),
      url: TRADE2_SIGNED_IN_SETUP_URL,
      message:
        "Signed-in Trade2 searches require EXILE_MCP_POESESSID in your MCP client env config. NEVER paste POESESSID into chat or prompts; open the setup guide to configure it out-of-band.",
    },
  };
}

/**
 * Builds an MCP `2026-07-28` URL-Mode `elicitation/create` descriptor for headless PoB2 LuaJIT
 * setup when a PoB tool runs in heuristic mode without PoB2 detected.
 */
export function buildPob2SetupUrlElicitation(
  toolName: string,
  opts?: { heuristicMode?: boolean; elicitationId?: string },
): ElicitationUrlRequest | null {
  if (!POB2_ENGINE_TOOL_SET.has(toolName)) {
    return null;
  }
  if (opts?.heuristicMode === false) {
    return null;
  }
  return {
    method: "elicitation/create",
    params: {
      mode: "url",
      elicitationId: opts?.elicitationId ?? createElicitationId("pob2-luajit-setup"),
      url: POB2_LUAJIT_SETUP_URL,
      message:
        "Headless PoB2 LuaJIT engine was not detected, so this result ran in heuristic mode. Open the setup guide to configure LuaJIT and EXILE_MCP_POB_SRC in your MCP client env config out-of-band.",
    },
  };
}

/**
 * Resolves any applicable MCP `2026-07-28` URL-Mode elicitation for out-of-band setup
 * (signed-in Trade2 `EXILE_MCP_POESESSID` or headless PoB2 LuaJIT heuristic fallback).
 */
export function buildUrlModeElicitation(
  toolName: string,
  context?: ElicitationContext,
): ElicitationUrlRequest | null {
  const tradeAuth = buildTrade2AuthUrlElicitation(toolName, {
    env: context?.env,
    elicitationId: context?.elicitationId,
  });
  if (tradeAuth) {
    return tradeAuth;
  }
  if (context?.pobHeuristicMode) {
    return buildPob2SetupUrlElicitation(toolName, {
      heuristicMode: true,
      elicitationId: context?.elicitationId,
    });
  }
  return null;
}

/**
 * Combines negotiated client elicitation capabilities with non-blocking form-mode and
 * URL-mode follow-up request schemas so MCP tool responses never stall non-interactive clients.
 */
export function buildElicitationHint(
  toolName: string,
  args: Record<string, unknown>,
  clientCaps: ClientElicitationCapabilities,
  context?: ElicitationContext,
): ElicitationHint {
  const formRequest = buildMissingParamElicitation(toolName, args);
  const urlRequest = buildUrlModeElicitation(toolName, context);

  if (formRequest && urlRequest) {
    if (!clientCaps.form && clientCaps.url) {
      return {
        supported: true,
        request: urlRequest,
        url_supported: true,
      };
    }
    return {
      supported: Boolean(clientCaps.form),
      request: formRequest,
      url_request: urlRequest,
      url_supported: Boolean(clientCaps.url),
    };
  }

  if (formRequest) {
    return {
      supported: Boolean(clientCaps.form),
      request: formRequest,
    };
  }

  if (urlRequest) {
    return {
      supported: Boolean(clientCaps.url),
      request: urlRequest,
    };
  }

  return {
    supported: Boolean(clientCaps.form || clientCaps.url),
    request: null,
  };
}
