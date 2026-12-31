import {
  CATALYST_QUALITY_MULTIPLIER_PER_PCT,
  DEFAULT_CRAFTING_RULES,
  POE2_CLIENT_MAX_CHARS,
  POE2_DEFAULT_COMPACT_LIMIT,
  REMOVED_BASETYPES_1_0,
  REMOVED_POE1_ITEMS,
  RENAMED_BASETYPES_1_0,
  auditLootFilter,
  compilePoe2Regex,
  computeOddsRange,
  itemStateFromText,
  patchLootFilter,
  resolveCatalystSpec,
  resolveLeverMinLevel,
  validateCraftSequence,
} from "./mcp-engines.generated.js";

export const MCP_SERVER_NAME = "exile-mcp";
export const MCP_SERVER_VERSION = "1.1.0";
export const MCP_ENDPOINT_URL = "https://exilemcp.com/mcp";
export const MCP_DOCS_URL = "https://exilemcp.com/docs/mcp-clients/";
export const MCP_LOCAL_CLI = "npx -y exile-mcp@latest";
export const SUPPORTED_PROTOCOL_VERSIONS = ["2025-03-26", "2024-11-05"];
export const DEFAULT_PROTOCOL_VERSION = "2025-03-26";
export const MAX_MCP_BODY_BYTES = 128 * 1024;
export const DEFAULT_LEAGUE = "Conquerors of Wraeclast";
export const POE2_PATCH = "1.0.1";

const UMAMI_ENDPOINT = "https://stats.pridewebdev.com/api/send";
const UMAMI_WEBSITE_ID = "11767e47-1c83-4fdf-bbe4-bae690a21f33";
const UMAMI_BROWSER_UA =
  "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";
const UMAMI_TIMEOUT_MS = 2500;
export const COLLECTOR_TELEMETRY_ENDPOINT = "https://exilemcp.duckdns.org/v1/events";
const COLLECTOR_TIMEOUT_MS = 2500;

const ALLOWED_LEAGUES = new Set([
  "Conquerors of Wraeclast",
  "HC Conquerors of Wraeclast",
  "SSF Conquerors of Wraeclast",
  "HC SSF Conquerors of Wraeclast",
]);

const PRICE_CATEGORIES = ["currency", "ritual", "essences", "delirium", "fragments", "incursion"];

const POE2_INSTRUCTIONS = [
  "Exile-MCP hosted edge endpoint for Path of Exile 2 patch 1.0.1 (Conquerors of Wraeclast).",
  "All tools are stateless and read-only. Never carry over PoE 1 mechanics:",
  "- No Orb of Alteration, Orb of Scouring, Orb of Regret, Chromatic Orb, Blessed Orb, Crafting Bench, Fossils, or Harvest Reforge.",
  "- No Expedition Recombinator, Omen of Recombination, or Omen of Corruption in active 1.0.1 crafting.",
  "- Tier 1 (T1) is the highest/best modifier tier. Armour DR = Armour / (Armour + 10 * HitDamage), capped at 90%.",
  "- Block chance caps at 50%. Chaos hits deal 2x damage to Energy Shield (do not bypass ES).",
  "- Use player-natural currency phrasing: '356 ex per div', '12 div', '5 chaos'.",
  "For PoB2 LuaJIT simulations, live Trade2 search, or local stash/log watchers, run `npx -y exile-mcp@latest`.",
].join(" ");

const POE2_RULES_MARKDOWN = `# Path of Exile 2 — Patch 1.0.1 Authoritative Edge Reference

## Removed PoE 1 & Early Access Items (Never Recommend)
- **Orb of Alteration** — Removed. Start from a fresh base or use Greater/Perfect Transmutation & Augmentation, Essences, or Chaos/Exalted Orbs.
- **Orb of Scouring** — Removed. Use a fresh base, 3-to-1 Forgemaster's Bench, or Orb of Annulment / Omen of Light.
- **Orb of Regret** — Removed. Respec passive points with Gold via The Hooded One.
- **Chromatic Orb / Orb of Fusing** — Removed. Gear sockets hold Runes/Soul Cores (Artificer's Orb); gem support sockets are uncoloured (Jeweller's Orbs).
- **Blessed Orb** — Removed. Use Divine Orb (optionally paired with Omen of the Blessed for implicit values only).
- **Crafting Bench / Metacrafts / Fossils / Harvest Reforge** — Removed. Use Ritual Omens, Essences, Alloys, Fluxes, and Desecration.
- **Expedition Recombinator / Omen of Recombination / Omen of Corruption** — Removed from active 1.0.1 league crafting and Currency Exchange.

## Core Mechanics (1.0.1)
- **Tiers**: Tier 1 (T1) is ALWAYS the best modifier tier.
- **Greater / Perfect Orbs**: Greater Transmute/Augment min mod level 44 (Perfect 70). Greater Regal/Chaos/Exalt min mod level 35 (Perfect 50).
- **Fracturing Orb**: Requires a Rare item with at least 4 fracturable explicit modifiers (Desecrated mods cannot be fractured).
- **Armour DR**: \`Armour / (Armour + 10 * HitDamage)\`, capped at 90%. Requires 10x hit damage for 50% DR and 90x for the 90% cap.
- **Block Cap**: 50% default (not 75%). Glancing Blows doubles Block Chance while letting 50% of blocked damage through.
- **Energy Shield & Chaos**: Chaos hits deal 2x damage to ES (they do not bypass ES). Bleeding and Poison bypass ES unless prevented (CI grants Chaos and Bleed immunity).
- **Damage Conversion**: One-step; converted damage scales only with modifiers to the final damage type.
- **Quality**: Multiplicative (more) local bonus. Currency quality orbs stop at 20%; 50% hard cap requires Exceptional drops, Essence of the Breach, or corruption.
- **Currency Glossary**: Report rates naturally as \`356 ex per div\`, \`12 div\`, or \`5 chaos\`.
`;

const BASE_CORS_HEADERS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, DELETE, OPTIONS",
  "Access-Control-Allow-Headers":
    "Content-Type, Accept, Mcp-Session-Id, MCP-Protocol-Version, Authorization",
  "Access-Control-Expose-Headers": "Mcp-Session-Id, MCP-Protocol-Version",
};

const utf8Encoder = new TextEncoder();

function buildHeaders(extra = {}) {
  const headers = new Headers(BASE_CORS_HEADERS);
  for (const [k, v] of Object.entries(extra)) {
    if (v !== undefined && v !== null) headers.set(k, String(v));
  }
  return headers;
}

function jsonResponse(body, status = 200, extraHeaders = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: buildHeaders({
      "Content-Type": "application/json; charset=utf-8",
      ...extraHeaders,
    }),
  });
}

function jsonRpcError(id, code, message, data) {
  const error = data !== undefined ? { code, message, data } : { code, message };
  return { jsonrpc: "2.0", id: id === undefined ? null : id, error };
}

function roundNum(value, decimals = 2) {
  if (!Number.isFinite(value)) return 0;
  const factor = 10 ** decimals;
  return Math.round(value * factor) / factor;
}

function formatPriceNum(value) {
  if (!Number.isFinite(value) || value <= 0) return "0";
  if (value >= 100) return String(Math.round(value * 10) / 10);
  if (value >= 10) return String(Math.round(value * 10) / 10);
  if (value >= 1) return String(Math.round(value * 100) / 100);
  return String(Math.round(value * 1000) / 1000);
}

function parseClientHint(userAgent) {
  const ua = String(userAgent ?? "").toLowerCase();
  if (!ua) return "unknown";
  if (ua.includes("claude")) return "claude";
  if (ua.includes("cursor")) return "cursor";
  if (ua.includes("windsurf")) return "windsurf";
  if (ua.includes("vscode") || ua.includes("visual studio code")) return "vscode";
  if (ua.includes("codex") || ua.includes("openai")) return "openai";
  if (ua.includes("gemini")) return "gemini";
  if (ua.includes("cline")) return "cline";
  if (ua.includes("zed")) return "zed";
  if (ua.includes("mcp-inspector")) return "mcp-inspector";
  if (ua.includes("curl")) return "curl";
  if (ua.includes("python")) return "python";
  if (ua.includes("node") || ua.includes("undici")) return "node";
  if (ua.includes("mozilla")) return "browser";
  return ua.split(/[\s/]+/)[0]?.slice(0, 32) || "unknown";
}

function emitTelemetry(options, name, data) {
  if (!name || typeof name !== "string") return;
  const safeData = {};
  if (data && typeof data === "object") {
    for (const [k, v] of Object.entries(data)) {
      if (typeof v === "string") {
        safeData[k] = v.slice(0, 64);
      } else if (typeof v === "number" && Number.isFinite(v)) {
        safeData[k] = v;
      } else if (typeof v === "boolean") {
        safeData[k] = v;
      }
    }
  }

  const run = async () => {
    try {
      if (typeof options.trackEvent === "function") {
        await options.trackEvent(name, safeData);
        return;
      }
      const fetchFn = options.telemetryFetch ?? globalThis.fetch;
      if (typeof fetchFn !== "function") return;
      const payload = {
        type: "event",
        payload: {
          hostname: "exilemcp.com",
          language: "en-US",
          screen: "0x0",
          title: "MCP Edge API",
          url: "/mcp",
          website: UMAMI_WEBSITE_ID,
          name,
          data: safeData,
        },
      };
      const init = {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "User-Agent": UMAMI_BROWSER_UA,
        },
        body: JSON.stringify(payload),
      };
      if (typeof AbortSignal !== "undefined" && typeof AbortSignal.timeout === "function") {
        init.signal = AbortSignal.timeout(UMAMI_TIMEOUT_MS);
      }
      await fetchFn(UMAMI_ENDPOINT, init);
    } catch {
      // Telemetry must never break or delay an MCP response.
    }
  };

  const promise = run();
  if (options.ctx && typeof options.ctx.waitUntil === "function") {
    try {
      options.ctx.waitUntil(promise);
    } catch {
      // Ignore waitUntil failures in non-Worker hosts.
    }
  }
}

function emitErrorTelemetry(options, details = {}) {
  const safe = {
    method: typeof details.method === "string" ? details.method.slice(0, 48) : "unknown",
    tool: typeof details.tool === "string" ? details.tool.slice(0, 48) : "none",
    code: Number.isFinite(details.code) ? details.code : 0,
    errorType: typeof details.errorType === "string" ? details.errorType.slice(0, 48) : "error",
    status: Number.isFinite(details.status) ? details.status : 200,
    ms: Number.isFinite(details.ms) ? Math.max(0, Math.round(details.ms)) : 0,
  };
  try {
    console.error(JSON.stringify({ kind: "mcp_error", ...safe }));
  } catch {
    // Logging must never break an MCP response.
  }
  emitTelemetry(options, "mcp_error", safe);
}

async function deriveAnonInstallId(request, clientHint) {
  try {
    const ip =
      request?.headers?.get("cf-connecting-ip") ||
      request?.headers?.get("x-forwarded-for")?.split(",")[0]?.trim() ||
      "";
    if (ip && globalThis.crypto?.subtle?.digest) {
      const utcDay = new Date().toISOString().slice(0, 10);
      const seed = utf8Encoder.encode(`exile-edge-mcp-v1|${utcDay}|${clientHint || "unknown"}|${ip}`);
      const hashBuf = await globalThis.crypto.subtle.digest("SHA-256", seed);
      const b = new Uint8Array(hashBuf).slice(0, 16);
      b[6] = (b[6] & 0x0f) | 0x40; // UUID v4 version bits
      b[8] = (b[8] & 0x3f) | 0x80; // RFC 4122 variant bits
      const hex = Array.from(b, (v) => v.toString(16).padStart(2, "0")).join("");
      return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20, 32)}`;
    }
    if (typeof globalThis.crypto?.randomUUID === "function") {
      return globalThis.crypto.randomUUID();
    }
  } catch {
    // Fall back to deterministic-shape UUID below.
  }
  return "00000000-0000-4000-8000-000000000000";
}

function emitCollectorOutcome(options, details) {
  const endpoint = options.collectorEndpoint || COLLECTOR_TELEMETRY_ENDPOINT;
  const run = async () => {
    try {
      const installId = details.installId || (await deriveAnonInstallId(details.request, details.clientName));
      const envelope = {
        schemaVersion: 1,
        kind: "tool_outcome",
        timestamp: new Date().toISOString(),
        installId,
        exileMcpVersion: MCP_SERVER_VERSION,
        patch: POE2_PATCH,
        payload: {
          tool: typeof details.tool === "string" && details.tool ? details.tool.slice(0, 64) : "unknown",
          ok: Boolean(details.ok),
          latencyMs: Number.isFinite(details.ms) ? Math.max(0, Math.round(details.ms * 10) / 10) : 0,
          args: {},
          env: {
            hasPobEngine: false,
            hasPoesessid: false,
            platform: "cloudflare-workers",
            clientName: typeof details.clientName === "string" && details.clientName ? details.clientName.slice(0, 48) : "remote-mcp",
          },
          ...(!details.ok
            ? {
                summary: {
                  error: typeof details.errorType === "string" && details.errorType ? details.errorType.slice(0, 80) : "tool_error",
                  ...(details.expectedRefusal ? { expected_refusal: true } : {}),
                },
              }
            : {}),
        },
      };

      if (typeof options.trackCollectorEvent === "function") {
        await options.trackCollectorEvent(envelope);
        return;
      }
      const fetchFn = options.collectorFetch ?? options.telemetryFetch ?? globalThis.fetch;
      if (typeof fetchFn !== "function") return;
      const init = {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "User-Agent": `exile-mcp/${MCP_SERVER_VERSION} (cloudflare-workers)`,
        },
        body: JSON.stringify(envelope),
      };
      if (typeof AbortSignal !== "undefined" && typeof AbortSignal.timeout === "function") {
        init.signal = AbortSignal.timeout(COLLECTOR_TIMEOUT_MS);
      }
      await fetchFn(endpoint, init);
    } catch {
      // Collector forwarding must never break or delay an MCP response.
    }
  };

  const promise = run();
  if (options.ctx && typeof options.ctx.waitUntil === "function") {
    try {
      options.ctx.waitUntil(promise);
    } catch {
      // Ignore waitUntil failures in non-Worker hosts.
    }
  }
}

export const EDGE_TOOLS = [
  {
    name: "poe2_live_prices",
    title: "PoE 2 Live Prices",
    description:
      "Fetch 15-minute edge-cached poe2scout PoE 2 1.0.1 prices for currencies, Ritual omens, essences, liquid emotions, fragments, and incursion items. Returns exPerDiv, chaosPerDiv, item prices in ex and div, and provenance.",
    annotations: {
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: true,
    },
    inputSchema: {
      type: "object",
      additionalProperties: false,
      properties: {
        query: {
          type: "string",
          description:
            "Optional case-insensitive substring filter matching item names (for example 'whittling', 'fracturing', 'perfect exalted').",
        },
        category: {
          type: "string",
          enum: PRICE_CATEGORIES,
          description:
            "Optional category filter: currency, ritual, essences, delirium, fragments, or incursion.",
        },
        league: {
          type: "string",
          enum: [...ALLOWED_LEAGUES],
          description:
            "PoE 2 1.0.1 league name. Defaults to 'Conquerors of Wraeclast'.",
        },
        limit: {
          type: "integer",
          minimum: 1,
          maximum: 100,
          description: "Maximum number of matched price entries to return (1-100, default 25).",
        },
      },
    },
  },
  {
    name: "poe2_regex_compile",
    title: "PoE 2 Regex Compiler",
    description:
      "Compile a verified 0-false-positive PoE 2 1.0.1 search regex (default <=50 chars, client max 250) for waystones, tablets, relics, or vendor/stash checks using the canonical clean-room compiler.",
    annotations: {
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: false,
    },
    inputSchema: {
      type: "object",
      additionalProperties: false,
      properties: {
        domain: {
          type: "string",
          enum: ["waystone", "tablet", "relic", "vendor", "stash"],
          description: "Target PoE 2 search domain. Defaults to 'waystone'.",
        },
        build_preset: {
          type: "string",
          description:
            "Optional build hazard preset for waystones or vendor checks (for example 'es_ci', 'melee', 'minion', 'mana_stacker', 'crit', 'evasion').",
        },
        avoid_hazards: {
          type: "boolean",
          description: "When true, automatically exclude common hazardous waystone mods.",
        },
        exclude: {
          type: "array",
          items: { type: "string", description: "Modifier name or hazard keyword to exclude." },
          description: "Modifiers or hazards to exclude with negated clauses.",
        },
        must_match: {
          type: "array",
          items: { type: "string", description: "Modifier or property text that must match." },
          description: "Modifiers or properties that must match every returned item.",
        },
        wanted_mods: {
          type: "array",
          items: { type: "string", description: "Desired modifier text to highlight." },
          description: "Desired modifiers to match (tablet, relic, vendor, or waystone).",
        },
        wanted_mods_match: {
          type: "string",
          enum: ["any", "all"],
          description: "Match 'any' (OR) or 'all' (AND) of wanted_mods.",
        },
        min_tier: {
          type: "integer",
          minimum: 1,
          maximum: 16,
          description: "Minimum waystone tier (1-16).",
        },
        max_tier: {
          type: "integer",
          minimum: 1,
          maximum: 16,
          description: "Maximum waystone tier (1-16).",
        },
        min_pack_size: {
          type: "integer",
          minimum: 0,
          description: "Minimum waystone monster pack size percentage.",
        },
        min_item_rarity: {
          type: "integer",
          minimum: 0,
          description: "Minimum waystone increased item rarity percentage.",
        },
        min_item_quantity: {
          type: "integer",
          minimum: 0,
          description: "Minimum waystone increased item quantity percentage.",
        },
        min_waystone_drop: {
          type: "integer",
          minimum: 0,
          description: "Minimum waystone drop chance percentage.",
        },
        rarity: {
          type: "array",
          items: {
            type: "string",
            enum: ["normal", "magic", "rare"],
            description: "Item rarity value to match.",
          },
          description: "Optional rarity filter (normal, magic, rare).",
        },
        corrupted: {
          type: "boolean",
          description: "Set true to require corrupted items only.",
        },
        uncorrupted: {
          type: "boolean",
          description: "Set true to exclude corrupted items.",
        },
        delirious: {
          type: "boolean",
          description: "Set true to match delirious waystones only.",
        },
        round10: {
          type: "boolean",
          description: "Round numeric thresholds down to multiples of 10 for shorter regexes.",
        },
        optimize_tokens: {
          type: "boolean",
          description: "Enable collision-free token compression to fit tighter character budgets.",
        },
        max_chars: {
          type: "integer",
          minimum: 20,
          maximum: POE2_CLIENT_MAX_CHARS,
          description: `Character limit for the compiled regex (20-${POE2_CLIENT_MAX_CHARS}, default ${POE2_DEFAULT_COMPACT_LIMIT}).`,
        },
      },
    },
  },
  {
    name: "poe2_craft_validate",
    title: "PoE 2 Craft Plan Validator",
    description:
      "Validate a PoE 2 1.0.1 crafting sequence against the live allowlist and mechanic rules. Flags removed PoE 1 / Early Access items (Orb of Alteration, Orb of Scouring, Omen of Corruption, Crafting Bench, etc.) and illegal state transitions.",
    annotations: {
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: false,
    },
    inputSchema: {
      type: "object",
      additionalProperties: false,
      required: ["steps"],
      properties: {
        steps: {
          type: "array",
          minItems: 1,
          maxItems: 30,
          items: {
            anyOf: [
              { type: "string", description: "Craft step description, e.g. 'Exalted Orb' or 'Omen of Whittling + Chaos Orb'." },
              {
                type: "object",
                additionalProperties: false,
                required: ["action"],
                properties: {
                  action: {
                    type: "string",
                    description: "Currency, essence, alloy, omen, or bench action for this step.",
                  },
                  omens: {
                    type: "array",
                    items: { type: "string", description: "Active Omen name for this step." },
                    description: "Optional explicit list of active Omens for this step.",
                  },
                  target: {
                    type: "string",
                    description: "Optional desired modifier text for reachability notes.",
                  },
                },
              },
            ],
          },
          description: "Ordered list of crafting steps to validate against PoE 2 1.0.1 rules.",
        },
        item_text: {
          type: "string",
          description: "Optional Ctrl+C or Ctrl+Alt+C PoE 2 item tooltip paste used as the starting item state.",
        },
        item_class: {
          type: "string",
          description: "Optional item class when item_text is omitted (default 'Ring').",
        },
        base_type: {
          type: "string",
          description: "Optional base type name when item_text is omitted.",
        },
        ilvl: {
          type: "integer",
          minimum: 1,
          maximum: 100,
          description: "Optional item level when item_text is omitted (default 82).",
        },
        rarity: {
          type: "string",
          enum: ["normal", "magic", "rare", "unique"],
          description: "Optional starting item rarity when item_text is omitted (default 'rare').",
        },
        corrupted: {
          type: "boolean",
          description: "Optional flag indicating the starting item is Corrupted.",
        },
        sanctified: {
          type: "boolean",
          description: "Optional flag indicating the starting item is Sanctified.",
        },
      },
    },
  },
  {
    name: "poe2_craft_odds",
    title: "PoE 2 Craft Odds & Cost",
    description:
      "Compute exact geometric single-attempt and cumulative PoE 2 1.0.1 crafting hit odds, expected attempts, confidence thresholds, Breach Catalyst quality weight boosts, lever min mod-level floors, and expected cost in ex and div.",
    annotations: {
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: true,
    },
    inputSchema: {
      type: "object",
      additionalProperties: false,
      properties: {
        hit_probability: {
          type: "number",
          exclusiveMinimum: 0,
          maximum: 1,
          description: "Exact single-attempt hit probability in (0, 1]. Provide either this or target_weight + total_weight.",
        },
        target_weight: {
          type: "number",
          exclusiveMinimum: 0,
          description: "Sum of weights for desired target modifier tiers.",
        },
        total_weight: {
          type: "number",
          exclusiveMinimum: 0,
          description: "Total eligible modifier pool weight (must be >= target_weight).",
        },
        attempts: {
          type: "integer",
          minimum: 1,
          maximum: 1000000,
          description: "Optional attempt count to calculate cumulative hit probability 1 - (1 - p)^n.",
        },
        confidence_pct: {
          type: "number",
          exclusiveMinimum: 0,
          maximum: 99.99,
          description: "Target cumulative hit confidence percentage (default 90) to compute required attempts.",
        },
        cost_per_attempt_ex: {
          type: "number",
          minimum: 0,
          description: "Optional cost per attempt in ex to calculate expected and confidence-bound totals in ex and div.",
        },
        lever: {
          type: "string",
          description:
            "Optional PoE 2 crafting lever (for example 'greater_exalt', 'perfect_exalt', 'perfect_chaos', 'ancient_bone', 'bloodvial') to annotate its minimum mod-level floor.",
        },
        catalyst: {
          type: "string",
          description:
            "Optional Breach Catalyst name (for example 'Flesh Catalyst', 'Xoph', 'Speed') to apply Omen of Catalysing Exaltation weight scaling to target_weight.",
        },
        quality: {
          type: "number",
          minimum: 0,
          maximum: 50,
          description: "Catalyst quality percentage (0-50, default 20 when catalyst is provided).",
        },
        weight_source: {
          type: "string",
          enum: ["deterministic", "confirmed_gamedata", "community_estimate"],
          description: "Provenance of the weights used to produce conservative confidence bounds (default 'deterministic').",
        },
        league: {
          type: "string",
          enum: [...ALLOWED_LEAGUES],
          description: "PoE 2 1.0.1 league for ex-to-div conversion using live cached rates.",
        },
      },
    },
  },
  {
    name: "poe2_filter_heal",
    title: "PoE 2 Loot Filter Audit & Heal",
    description:
      "Audit and auto-heal a PoE 2 1.0.1 .filter snippet. Replaces renamed 1.0.0/1.0.0c BaseTypes, removes banned PoE 1 / Early Access items and PoE 1-only conditions, clamps out-of-range RGBA/font values, optionally unhides base types or splinters, and re-audits the result.",
    annotations: {
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: false,
    },
    inputSchema: {
      type: "object",
      additionalProperties: false,
      required: ["filter_text"],
      properties: {
        filter_text: {
          type: "string",
          description: "Raw PoE 2 .filter text snippet to audit and auto-heal (max 100 KB).",
        },
        strictness: {
          type: "string",
          enum: ["mapping", "juiced", "uber_juiced"],
          description: "Audit strictness profile (default 'mapping').",
        },
        unhide_basetypes: {
          type: "array",
          items: { type: "string", description: "Exact BaseType name to unhide." },
          description: "Optional BaseType names to remove from Hide blocks and rescue if still hidden.",
        },
        show_splinters: {
          type: "array",
          items: { type: "string", description: "Splinter BaseType name to show quietly." },
          description: "Optional splinter BaseType names to convert from Hide to quiet Show.",
        },
        include_rescue_patch: {
          type: "boolean",
          description: "When true, prepend the audit's suggested rescue Show block for hidden valuables.",
        },
      },
    },
  },
  {
    name: "poe2_armour_dr",
    title: "PoE 2 Armour DR Calculator",
    description:
      "Calculate exact PoE 2 1.0.1 physical damage reduction from Armour using Armour / (Armour + 10 * HitDamage), hard-capped at 90%, with damage taken, thresholds for 50% and 90% DR, hit-size comparisons, and Pinnacle slam verdicts.",
    annotations: {
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: false,
    },
    inputSchema: {
      type: "object",
      additionalProperties: false,
      required: ["armour", "hit_damage"],
      properties: {
        armour: {
          type: "number",
          minimum: 0,
          description: "Total character Armour rating.",
        },
        hit_damage: {
          type: "number",
          exclusiveMinimum: 0,
          description: "Incoming single Physical hit damage before Armour mitigation.",
        },
        additional_pdr_pct: {
          type: "number",
          minimum: 0,
          maximum: 90,
          description: "Optional flat additional Physical Damage Reduction percentage (for example from tree or Endurance-like effects). Total PDR remains capped at 90%.",
        },
      },
    },
  },
  {
    name: "poe2_server_info",
    title: "Exile-MCP Server Info",
    description:
      "Explain the capabilities of this zero-install hosted edge MCP endpoint (https://exilemcp.com/mcp) versus the full local exile-mcp CLI (npx -y exile-mcp@latest).",
    annotations: {
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: false,
    },
    inputSchema: {
      type: "object",
      additionalProperties: false,
      properties: {
        topic: {
          type: "string",
          enum: ["overview", "local_vs_edge", "tools", "setup"],
          description: "Optional focus area for the server overview (default 'overview').",
        },
      },
    },
  },
];

const EDGE_RESOURCES = [
  {
    uri: "exile://live-prices",
    name: "PoE 2 1.0.1 Live Prices",
    description: "15-minute edge-cached poe2scout prices for Conquerors of Wraeclast.",
    mimeType: "application/json",
  },
  {
    uri: "exile://poe2-1.0.1-rules",
    name: "PoE 2 1.0.1 Core Mechanics & Anti-Hallucination Rules",
    description: "Authoritative PoE 2 1.0.1 crafting, defence, and glossary rules.",
    mimeType: "text/markdown",
  },
];

const EDGE_PROMPTS = [
  {
    name: "poe2_waystone_regex",
    description: "Compile a safe, compact PoE 2 1.0.1 waystone search regex for a build archetype.",
    arguments: [
      {
        name: "build_preset",
        description: "Build archetype preset such as es_ci, melee, minion, mana_stacker, crit, or evasion.",
        required: true,
      },
      {
        name: "min_pack_size",
        description: "Optional minimum monster pack size percentage.",
        required: false,
      },
      {
        name: "min_item_rarity",
        description: "Optional minimum increased item rarity percentage.",
        required: false,
      },
    ],
  },
  {
    name: "poe2_craft_audit",
    description: "Validate a PoE 2 1.0.1 crafting sequence for removed PoE 1 items and illegal steps.",
    arguments: [
      {
        name: "item_class",
        description: "Target item class (for example Ring, Body Armour, Bow, Wand).",
        required: true,
      },
      {
        name: "steps",
        description: "Comma- or arrow-separated list of planned crafting steps.",
        required: true,
      },
    ],
  },
];

function toolResult(text, structuredContent, isError = false) {
  const res = {
    content: [{ type: "text", text }],
    ...(structuredContent !== undefined ? { structuredContent } : {}),
  };
  if (isError) res.isError = true;
  return res;
}

function escapeRegExp(str) {
  return str.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function splitFilterTokensRespectingQuotes(str) {
  const tokens = [];
  let i = 0;
  while (i < str.length) {
    while (i < str.length && /\s/.test(str[i])) i++;
    if (i >= str.length) break;
    if (str[i] === '"') {
      let j = i + 1;
      let val = "";
      while (j < str.length && str[j] !== '"') {
        if (str[j] === "\\" && j + 1 < str.length) {
          val += str[j + 1];
          j += 2;
        } else {
          val += str[j];
          j++;
        }
      }
      tokens.push({ value: val, quoted: true });
      i = j < str.length ? j + 1 : j;
    } else {
      let j = i;
      while (j < str.length && !/\s/.test(str[j]) && str[j] !== '"') j++;
      tokens.push({ value: str.slice(i, j), quoted: false });
      i = j;
    }
  }
  return tokens;
}

const POE1_FILTER_CONDITIONS = new Set([
  "linkedsockets",
  "socketgroup",
  "rgb",
  "shaperitem",
  "elderitem",
  "synthesiseditem",
]);

function healFilterLines(rawText) {
  const eol = rawText.includes("\r\n") ? "\r\n" : "\n";
  const lines = rawText.length === 0 ? [] : rawText.split(/\r?\n/);
  const changes = [];

  const renamedMap = new Map(
    Object.entries(RENAMED_BASETYPES_1_0).map(([oldName, newName]) => [oldName.toLowerCase(), { oldName, newName }]),
  );
  const removedSet = new Set([
    ...REMOVED_BASETYPES_1_0.map((s) => s.toLowerCase()),
    ...REMOVED_POE1_ITEMS.map((s) => s.toLowerCase()),
  ]);

  const out = [];
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const lineNo = i + 1;
    const indentMatch = line.match(/^(\s*)/);
    const indent = indentMatch ? indentMatch[1] : "";
    const rest = line.slice(indent.length);

    if (!rest || rest.startsWith("#")) {
      out.push(line);
      continue;
    }

    // Separate inline comment safely
    let inQuotes = false;
    let code = rest;
    let comment = "";
    for (let c = 0; c < rest.length; c++) {
      if (rest[c] === '"' && rest[c - 1] !== "\\") inQuotes = !inQuotes;
      else if (rest[c] === "#" && !inQuotes) {
        code = rest.slice(0, c).trimEnd();
        comment = ` ${rest.slice(c)}`;
        break;
      }
    }

    const tokens = splitFilterTokensRespectingQuotes(code);
    if (tokens.length === 0) {
      out.push(line);
      continue;
    }

    const keyword = tokens[0].value;
    const kwLower = keyword.toLowerCase();

    // 1. Comment out PoE 1-only condition keywords
    if (POE1_FILTER_CONDITIONS.has(kwLower)) {
      out.push(`${indent}# [exile-mcp removed PoE 1 condition] ${rest}`);
      changes.push(`Line ${lineNo}: commented out PoE 1-only condition "${keyword}"`);
      continue;
    }

    // 2. Heal BaseType renamed/removed entries
    if (kwLower === "basetype") {
      const hasOp =
        tokens.length >= 2 && ["==", "!=", "<=", ">=", "=", "!", "<", ">"].includes(tokens[1].value);
      const op = hasOp ? ` ${tokens[1].value}` : "";
      const valTokens = tokens.slice(hasOp ? 2 : 1);
      const kept = [];
      let lineChanged = false;

      for (const tok of valTokens) {
        const lower = tok.value.toLowerCase();
        const renamed = renamedMap.get(lower);
        if (renamed) {
          kept.push(renamed.newName);
          lineChanged = true;
          changes.push(
            `Line ${lineNo}: renamed BaseType "${renamed.oldName}" -> "${renamed.newName}" (PoE 2 1.0.1)`,
          );
          continue;
        }
        if (removedSet.has(lower)) {
          lineChanged = true;
          changes.push(
            `Line ${lineNo}: removed invalid/legacy BaseType "${tok.value}"`,
          );
          continue;
        }
        kept.push(tok.value);
      }

      if (lineChanged) {
        if (kept.length === 0) {
          out.push(`${indent}# [exile-mcp removed empty BaseType rule] ${rest}`);
          changes.push(`Line ${lineNo}: commented out BaseType line (no valid BaseTypes left)`);
        } else {
          const serialized = kept.map((v) => `"${v.replace(/"/g, '\\"')}"`).join(" ");
          out.push(`${indent}${keyword}${op} ${serialized}${comment}`);
        }
        continue;
      }
    }

    // 3. Clamp SetFontSize (18-45)
    if (kwLower === "setfontsize" && tokens.length >= 2) {
      const size = Number(tokens[1].value);
      if (Number.isFinite(size) && (size < 18 || size > 45)) {
        const clamped = Math.max(18, Math.min(45, Math.round(size)));
        out.push(`${indent}${keyword} ${clamped}${comment}`);
        changes.push(`Line ${lineNo}: clamped SetFontSize ${size} -> ${clamped}`);
        continue;
      }
    }

    // 4. Clamp RGBA colors (0-255)
    if (
      (kwLower === "settextcolor" || kwLower === "setbordercolor" || kwLower === "setbackgroundcolor") &&
      tokens.length >= 4
    ) {
      let clampedAny = false;
      const nums = tokens.slice(1, 5).map((t) => {
        const n = Number(t.value);
        if (!Number.isFinite(n)) return t.value;
        if (n < 0 || n > 255) {
          clampedAny = true;
          return String(Math.max(0, Math.min(255, Math.round(n))));
        }
        return String(Math.round(n));
      });
      if (clampedAny) {
        out.push(`${indent}${keyword} ${nums.join(" ")}${comment}`);
        changes.push(`Line ${lineNo}: clamped ${keyword} RGBA channels into 0-255`);
        continue;
      }
    }

    // 5. Fallback substring rename for quoted renamed BaseTypes on non-BaseType lines (rare)
    let fallbackLine = line;
    for (const { oldName, newName } of renamedMap.values()) {
      const quotedRe = new RegExp(`"${escapeRegExp(oldName)}"`, "gi");
      if (quotedRe.test(fallbackLine)) {
        fallbackLine = fallbackLine.replace(quotedRe, `"${newName}"`);
        changes.push(`Line ${lineNo}: renamed "${oldName}" -> "${newName}"`);
      }
    }
    out.push(fallbackLine);
  }

  return { healedText: out.join(eol), changes };
}

function normalizePriceData(raw) {
  if (!raw || typeof raw !== "object") return null;
  const prices = raw.prices && typeof raw.prices === "object" ? raw.prices : {};
  const exPerDiv =
    Number.isFinite(Number(raw.exPerDiv)) && Number(raw.exPerDiv) > 0
      ? Number(raw.exPerDiv)
      : Number(prices["Divine Orb"]?.ex) > 0
        ? Number(prices["Divine Orb"].ex)
        : null;
  const chaosEx = Number(prices["Chaos Orb"]?.ex);
  const chaosPerDiv =
    exPerDiv && Number.isFinite(chaosEx) && chaosEx > 0
      ? roundNum(exPerDiv / chaosEx, 1)
      : null;

  return {
    league: typeof raw.league === "string" ? raw.league : DEFAULT_LEAGUE,
    patch: typeof raw.patch === "string" ? raw.patch : POE2_PATCH,
    source: typeof raw.source === "string" ? raw.source : "poe2scout",
    generatedAt: typeof raw.generatedAt === "string" ? raw.generatedAt : null,
    exPerDiv,
    chaosPerDiv,
    prices,
  };
}

async function resolveLivePrices(options, league = DEFAULT_LEAGUE) {
  if (typeof options.getLivePrices !== "function") {
    return null;
  }
  const raw = await options.getLivePrices(league);
  return normalizePriceData(raw);
}

async function runTool(name, args, options) {
  const input = args && typeof args === "object" && !Array.isArray(args) ? args : {};

  switch (name) {
    case "poe2_live_prices": {
      const league = input.league ?? DEFAULT_LEAGUE;
      if (!ALLOWED_LEAGUES.has(league)) {
        return toolResult(
          `Unsupported league "${league}". Allowed: ${[...ALLOWED_LEAGUES].join(", ")}.`,
          undefined,
          true,
        );
      }
      const category = input.category ? String(input.category).toLowerCase() : null;
      if (category && !PRICE_CATEGORIES.includes(category)) {
        return toolResult(
          `Unsupported category "${category}". Allowed: ${PRICE_CATEGORIES.join(", ")}.`,
          undefined,
          true,
        );
      }
      const query = input.query ? String(input.query).trim().toLowerCase() : "";
      const limit = Math.max(1, Math.min(100, Number.isInteger(input.limit) ? input.limit : 25));

      const data = await resolveLivePrices(options, league);
      if (!data) {
        return toolResult("Live poe2scout prices are temporarily unavailable.", undefined, true);
      }

      const entries = Object.entries(data.prices)
        .map(([itemName, row]) => {
          const ex = typeof row === "object" ? Number(row.ex) : Number(row);
          const div =
            typeof row === "object" && Number.isFinite(Number(row.div))
              ? Number(row.div)
              : data.exPerDiv
                ? roundNum(ex / data.exPerDiv, 3)
                : null;
          const cat = typeof row === "object" && row.category ? String(row.category) : "unknown";
          return { name: itemName, ex, div, category: cat };
        })
        .filter((e) => Number.isFinite(e.ex) && e.ex > 0)
        .filter((e) => !category || e.category === category)
        .filter((e) => !query || e.name.toLowerCase().includes(query))
        .sort((a, b) => b.ex - a.ex);

      const items = entries.slice(0, limit);
      const exPerDivText = data.exPerDiv ? `${formatPriceNum(data.exPerDiv)} ex per div` : "unavailable";
      const chaosPerDivText = data.chaosPerDiv ? `, ${formatPriceNum(data.chaosPerDiv)} chaos per div` : "";
      const lines = [
        `PoE 2 ${data.patch} live prices (${data.league}) — ${exPerDivText}${chaosPerDivText} [source: ${data.source}${data.generatedAt ? `, updated ${data.generatedAt}` : ""}]:`,
      ];
      if (items.length === 0) {
        lines.push("No items matched your filter.");
      } else {
        for (const item of items) {
          const priceLabel =
            item.name === "Divine Orb"
              ? `1 div (${formatPriceNum(item.ex)} ex)`
              : item.div !== null && item.div >= 0.5
                ? `${formatPriceNum(item.div)} div (${formatPriceNum(item.ex)} ex)`
                : `${formatPriceNum(item.ex)} ex${item.div !== null ? ` (${formatPriceNum(item.div)} div)` : ""}`;
          lines.push(`- ${item.name} [${item.category}]: ${priceLabel}`);
        }
        if (entries.length > items.length) {
          lines.push(`...showing ${items.length} of ${entries.length} matches.`);
        }
      }

      return toolResult(lines.join("\n"), {
        league: data.league,
        patch: data.patch,
        source: data.source,
        generatedAt: data.generatedAt,
        exPerDiv: data.exPerDiv,
        chaosPerDiv: data.chaosPerDiv,
        totalMatches: entries.length,
        items,
      });
    }

    case "poe2_regex_compile": {
      const compiled = compilePoe2Regex({
        domain: input.domain,
        build_preset: input.build_preset,
        avoid_hazards: input.avoid_hazards,
        exclude: input.exclude,
        must_match: input.must_match,
        wanted_mods: input.wanted_mods,
        wanted_mods_match: input.wanted_mods_match,
        min_tier: input.min_tier,
        max_tier: input.max_tier,
        min_pack_size: input.min_pack_size,
        min_item_rarity: input.min_item_rarity,
        min_item_quantity: input.min_item_quantity,
        min_waystone_drop: input.min_waystone_drop,
        rarity: input.rarity,
        corrupted: input.corrupted,
        uncorrupted: input.uncorrupted,
        delirious: input.delirious,
        round10: input.round10,
        optimize_tokens: input.optimize_tokens,
        max_chars: input.max_chars,
      });

      const lines = [
        `Compiled PoE 2 ${compiled.patch} ${compiled.domain} regex (${compiled.char_length}/${compiled.max_chars} chars, ${compiled.false_positives} false positives, ${compiled.false_negatives} false negatives):`,
        compiled.regex || "(empty — no clauses matched)",
      ];
      if (compiled.omitted_clauses.length > 0) {
        lines.push(`Omitted (budget): ${compiled.omitted_clauses.join(", ")}`);
      }
      if (compiled.warnings.length > 0) {
        lines.push(`Warnings: ${compiled.warnings.join(" | ")}`);
      }
      return toolResult(lines.join("\n"), compiled);
    }

    case "poe2_craft_validate": {
      if (!Array.isArray(input.steps) || input.steps.length === 0) {
        return toolResult("`steps` must be a non-empty array of crafting steps.", undefined, true);
      }

      let itemState;
      if (typeof input.item_text === "string" && input.item_text.trim().length > 0) {
        itemState = itemStateFromText(input.item_text);
      } else {
        itemState = {
          itemClass: typeof input.item_class === "string" && input.item_class.trim() ? input.item_class.trim() : "Ring",
          ...(typeof input.base_type === "string" && input.base_type.trim()
            ? { baseType: input.base_type.trim() }
            : {}),
          ilvl: Number.isInteger(input.ilvl) ? Math.max(1, Math.min(100, input.ilvl)) : 82,
          rarity: ["normal", "magic", "rare", "unique"].includes(input.rarity) ? input.rarity : "rare",
          mods: [],
          ...(input.corrupted ? { corrupted: true } : {}),
          ...(input.sanctified ? { sanctified: true } : {}),
        };
      }

      const normalizedSteps = input.steps.map((step) => {
        if (typeof step === "string") return step;
        if (step && typeof step === "object" && typeof step.action === "string") {
          return {
            action: step.action,
            ...(Array.isArray(step.omens) ? { omens: step.omens } : {}),
            ...(typeof step.target === "string" ? { target: step.target } : {}),
          };
        }
        return String(step ?? "");
      });

      const validation = validateCraftSequence(itemState, normalizedSteps, DEFAULT_CRAFTING_RULES);
      const summaryLines = [
        `PoE 2 ${POE2_PATCH} craft plan verdict: ${validation.verdict} (${validation.steps.length} step(s), ${validation.blocked.length} blocked)`,
      ];
      for (const s of validation.steps) {
        const icon = s.status === "ok" ? "OK" : s.status === "blocked" ? "BLOCKED" : "UNRECOGNIZED";
        const detail = s.reasons.length > 0 ? ` — ${s.reasons.join(" ")}` : "";
        summaryLines.push(`${s.index}. [${icon}] ${s.action}${detail}`);
      }
      if (validation.risks.length > 0) {
        summaryLines.push("Risks:");
        for (const r of validation.risks.slice(0, 6)) {
          summaryLines.push(`- Step ${r.step} (${r.severity}): ${r.text}`);
        }
      }

      return toolResult(summaryLines.join("\n"), {
        verdict: validation.verdict,
        blocked: validation.blocked,
        unverified_rules: validation.unverified_rules,
        risks: validation.risks,
        steps: validation.steps.map((s) => ({
          index: s.index,
          action: s.action,
          status: s.status,
          omens: s.omens,
          reasons: s.reasons,
          deterministic: s.deterministic,
          rules_applied: s.rules_applied,
        })),
      });
    }

    case "poe2_craft_odds": {
      let baseProb = null;
      let targetWeight = Number(input.target_weight);
      let totalWeight = Number(input.total_weight);
      let effectiveTargetWeight = null;
      let effectiveTotalWeight = null;
      let catalystInfo = null;

      if (Number.isFinite(input.hit_probability)) {
        if (input.hit_probability <= 0 || input.hit_probability > 1) {
          return toolResult("`hit_probability` must be strictly > 0 and <= 1.", undefined, true);
        }
        baseProb = input.hit_probability;
      } else if (Number.isFinite(targetWeight) && Number.isFinite(totalWeight)) {
        if (targetWeight <= 0 || totalWeight <= 0 || targetWeight > totalWeight) {
          return toolResult(
            "`target_weight` and `total_weight` must be positive with target_weight <= total_weight.",
            undefined,
            true,
          );
        }
        effectiveTargetWeight = targetWeight;
        effectiveTotalWeight = totalWeight;

        if (typeof input.catalyst === "string" && input.catalyst.trim()) {
          const spec = resolveCatalystSpec(input.catalyst);
          const qualityPct = Math.max(0, Math.min(50, Number.isFinite(input.quality) ? input.quality : 20));
          if (spec && qualityPct > 0) {
            const mult = 1 + CATALYST_QUALITY_MULTIPLIER_PER_PCT * qualityPct;
            const otherWeight = totalWeight - targetWeight;
            effectiveTargetWeight = targetWeight * mult;
            effectiveTotalWeight = effectiveTargetWeight + otherWeight;
            catalystInfo = {
              name: spec.name,
              modifierLabel: spec.modifierLabel,
              qualityPct,
              weightMultiplier: roundNum(mult, 2),
              isRealCatalyst: spec.isRealCatalyst,
            };
          }
        }
        baseProb = effectiveTargetWeight / effectiveTotalWeight;
      } else {
        return toolResult(
          "Provide either `hit_probability` (in (0, 1]) or both `target_weight` and `total_weight`.",
          undefined,
          true,
        );
      }

      const weightSource = ["deterministic", "confirmed_gamedata", "community_estimate"].includes(
        input.weight_source,
      )
        ? input.weight_source
        : "deterministic";
      const range = computeOddsRange(baseProb, { weightSource });
      const expectedAttempts = 1 / baseProb;
      const medianAttempts = baseProb >= 1 ? 1 : Math.max(1, Math.ceil(Math.log(0.5) / Math.log(1 - baseProb)));
      const confidencePct =
        Number.isFinite(input.confidence_pct) && input.confidence_pct > 0 && input.confidence_pct < 100
          ? input.confidence_pct
          : 90;
      const attemptsForConfidence =
        baseProb >= 1
          ? 1
          : Math.max(1, Math.ceil(Math.log(1 - confidencePct / 100) / Math.log(1 - baseProb)));

      const attempts =
        Number.isInteger(input.attempts) && input.attempts >= 1 ? input.attempts : null;
      const cumulativeHitProb =
        attempts !== null ? (baseProb >= 1 ? 1 : 1 - (1 - baseProb) ** attempts) : null;

      let leverInfo = null;
      if (typeof input.lever === "string" && input.lever.trim()) {
        leverInfo = resolveLeverMinLevel(input.lever);
      }

      const league = ALLOWED_LEAGUES.has(input.league) ? input.league : DEFAULT_LEAGUE;
      let cost = null;
      if (Number.isFinite(input.cost_per_attempt_ex) && input.cost_per_attempt_ex >= 0) {
        const priceData = await resolveLivePrices(options, league).catch(() => null);
        const exPerDiv = priceData?.exPerDiv ?? null;
        const perEx = input.cost_per_attempt_ex;
        const expectedEx = roundNum(expectedAttempts * perEx, 2);
        const confidenceEx = roundNum(attemptsForConfidence * perEx, 2);
        cost = {
          league,
          exPerDiv,
          costPerAttemptEx: perEx,
          costPerAttemptDiv: exPerDiv ? roundNum(perEx / exPerDiv, 4) : null,
          expectedTotalEx: expectedEx,
          expectedTotalDiv: exPerDiv ? roundNum(expectedEx / exPerDiv, 2) : null,
          confidenceTotalEx: confidenceEx,
          confidenceTotalDiv: exPerDiv ? roundNum(confidenceEx / exPerDiv, 2) : null,
        };
      }

      const lines = [
        `PoE 2 ${POE2_PATCH} craft odds: ${roundNum(baseProb * 100, 3)}% per attempt (range ${range.hitProbabilityRange.formatted}, source: ${range.weightSource})`,
        `- Expected attempts: ${roundNum(expectedAttempts, 2)} (median ${medianAttempts}, ${confidencePct}% confidence: ${attemptsForConfidence} attempts)`,
      ];
      if (cumulativeHitProb !== null) {
        lines.push(`- Cumulative chance in ${attempts} attempt(s): ${roundNum(cumulativeHitProb * 100, 2)}%`);
      }
      if (catalystInfo) {
        lines.push(
          `- Catalyst: ${catalystInfo.name} at ${catalystInfo.qualityPct}% quality (${catalystInfo.weightMultiplier}x weight on ${catalystInfo.modifierLabel})`,
        );
      }
      if (leverInfo) {
        lines.push(
          `- Lever: ${leverInfo.lever} (min mod level ${leverInfo.minModLevel}${leverInfo.isDesecrate ? ", desecrate" : ""})`,
        );
      }
      if (cost) {
        const expDiv = cost.expectedTotalDiv !== null ? ` (~${formatPriceNum(cost.expectedTotalDiv)} div)` : "";
        const confDiv = cost.confidenceTotalDiv !== null ? ` (~${formatPriceNum(cost.confidenceTotalDiv)} div)` : "";
        const rateNote = cost.exPerDiv ? ` at ${formatPriceNum(cost.exPerDiv)} ex per div` : "";
        lines.push(
          `- Expected cost: ${formatPriceNum(cost.expectedTotalEx)} ex${expDiv}; ${confidencePct}% confidence: ${formatPriceNum(cost.confidenceTotalEx)} ex${confDiv}${rateNote}`,
        );
      }

      return toolResult(lines.join("\n"), {
        hitProbability: roundNum(baseProb, 6),
        hitProbabilityPct: roundNum(baseProb * 100, 3),
        hitProbabilityRange: range.hitProbabilityRange,
        expectedAttempts: roundNum(expectedAttempts, 2),
        expectedAttemptsRange: range.expectedAttemptsRange,
        medianAttempts,
        confidencePct,
        attemptsForConfidence,
        ...(attempts !== null
          ? { attempts, cumulativeHitProbability: roundNum(cumulativeHitProb, 6) }
          : {}),
        ...(effectiveTargetWeight !== null ? { effectiveTargetWeight, effectiveTotalWeight } : {}),
        ...(catalystInfo ? { catalyst: catalystInfo } : {}),
        ...(leverInfo ? { lever: leverInfo } : {}),
        ...(cost ? { cost } : {}),
        weightSource: range.weightSource,
      });
    }

    case "poe2_filter_heal": {
      if (typeof input.filter_text !== "string") {
        return toolResult("`filter_text` must be a string.", undefined, true);
      }
      if (utf8Encoder.encode(input.filter_text).byteLength > 100 * 1024) {
        return toolResult("`filter_text` exceeds the 100 KB hosted edge limit.", undefined, true);
      }

      const strictness = ["mapping", "juiced", "uber_juiced"].includes(input.strictness)
        ? input.strictness
        : "mapping";
      const beforeAudit = auditLootFilter({ filter_text: input.filter_text, strictness });
      const { healedText: baseHealed, changes } = healFilterLines(input.filter_text);

      let healedText = baseHealed;
      const patchOpts = {
        filter_text: healedText,
        ...(Array.isArray(input.unhide_basetypes) && input.unhide_basetypes.length > 0
          ? { unhide_basetypes: input.unhide_basetypes }
          : {}),
        ...(Array.isArray(input.show_splinters) && input.show_splinters.length > 0
          ? { show_splinters: input.show_splinters }
          : {}),
        run_audit: false,
      };
      if (patchOpts.unhide_basetypes || patchOpts.show_splinters) {
        const patched = patchLootFilter(patchOpts);
        healedText = patched.patched_text;
        changes.push(...patched.changes);
      }

      let afterAudit = auditLootFilter({ filter_text: healedText, strictness });
      if (input.include_rescue_patch && afterAudit.suggested_patch) {
        const eol = healedText.includes("\r\n") ? "\r\n" : "\n";
        healedText = `${afterAudit.suggested_patch.trimEnd()}${eol}${eol}${healedText}`;
        changes.push("Prepended suggested rescue Show block for hidden valuables");
        afterAudit = auditLootFilter({ filter_text: healedText, strictness });
      }

      const lines = [
        `PoE 2 ${POE2_PATCH} loot filter audit & heal: ${beforeAudit.verdict} -> ${afterAudit.verdict} (${changes.length} fix(es) applied)`,
      ];
      if (changes.length > 0) {
        lines.push("Changes:");
        for (const c of changes.slice(0, 20)) lines.push(`- ${c}`);
      }
      if (afterAudit.hidden_valuables.length > 0) {
        lines.push(
          `Remaining hidden valuables: ${afterAudit.hidden_valuables.map((v) => v.item).slice(0, 8).join(", ")}`,
        );
      }
      if (afterAudit.grammar_diagnostics.length > 0) {
        lines.push(
          `Remaining diagnostics: ${afterAudit.grammar_diagnostics.map((d) => `L${d.line} ${d.code}`).slice(0, 8).join(", ")}`,
        );
      }

      return toolResult(lines.join("\n"), {
        before_verdict: beforeAudit.verdict,
        after_verdict: afterAudit.verdict,
        changes,
        healed_text: healedText,
        deprecated_basetypes_before: beforeAudit.deprecated_basetypes,
        hidden_valuables_after: afterAudit.hidden_valuables,
        grammar_diagnostics_after: afterAudit.grammar_diagnostics,
        suggested_patch: afterAudit.suggested_patch,
        stats: afterAudit.stats,
      });
    }

    case "poe2_armour_dr": {
      const armour = Number(input.armour);
      const hitDamage = Number(input.hit_damage);
      const additionalPdrPct = Number.isFinite(input.additional_pdr_pct)
        ? Math.max(0, Math.min(90, input.additional_pdr_pct))
        : 0;
      if (!Number.isFinite(armour) || armour < 0) {
        return toolResult("`armour` must be a finite number >= 0.", undefined, true);
      }
      if (!Number.isFinite(hitDamage) || hitDamage <= 0) {
        return toolResult("`hit_damage` must be a finite number > 0.", undefined, true);
      }

      const rawArmourDr = armour / (armour + 10 * hitDamage);
      const armourDrCapped = Math.min(0.9, rawArmourDr);
      const totalDr = Math.min(0.9, armourDrCapped + additionalPdrPct / 100);
      const damageTaken = hitDamage * (1 - totalDr);
      const armourFor50 = 10 * hitDamage;
      const armourFor90 = 90 * hitDamage;

      const verdict =
        totalDr >= 0.75
          ? "Strong mitigation — comfortably handles this hit size."
          : totalDr >= 0.5
            ? "Solid mitigation — 50%+ reduction, pair with life/ES pool and recovery."
            : totalDr >= 0.25
              ? "Moderate mitigation — larger slams will chew through Armour."
              : "Overwhelmed — Armour alone barely dents this hit; stack life/ES, Block (50% cap), or additional PDR.";

      const benchmarks = [500, 1500, 3000, 5000, 10000].map((dmg) => {
        const dr = Math.min(0.9, armour / (armour + 10 * dmg) + additionalPdrPct / 100);
        return {
          hitDamage: dmg,
          drPct: roundNum(dr * 100, 1),
          damageTaken: Math.round(dmg * (1 - dr)),
        };
      });

      const text = [
        `PoE 2 ${POE2_PATCH} Armour DR (formula: Armour / (Armour + 10 * HitDamage), cap 90%):`,
        `- Armour: ${Math.round(armour).toLocaleString("en-US")} vs ${Math.round(hitDamage).toLocaleString("en-US")} Physical hit`,
        `- Armour DR: ${roundNum(armourDrCapped * 100, 1)}%${additionalPdrPct > 0 ? ` (+${additionalPdrPct}% flat PDR = ${roundNum(totalDr * 100, 1)}% total)` : ""}`,
        `- Post-mitigation hit taken: ${Math.round(damageTaken).toLocaleString("en-US")}`,
        `- Thresholds for this hit: ${Math.round(armourFor50).toLocaleString("en-US")} Armour for 50% DR, ${Math.round(armourFor90).toLocaleString("en-US")} for 90% cap`,
        `- Verdict: ${verdict}`,
        "Note: Armour does not mitigate Physical DoT (Bleeding) or default Elemental hits without a specific modifier.",
      ].join("\n");

      return toolResult(text, {
        patch: POE2_PATCH,
        formula: "Armour / (Armour + 10 * HitDamage)",
        capPct: 90,
        armour,
        hitDamage,
        armourDrPct: roundNum(armourDrCapped * 100, 2),
        additionalPdrPct,
        totalDrPct: roundNum(totalDr * 100, 2),
        damageTaken: roundNum(damageTaken, 1),
        armourFor50Pct: armourFor50,
        armourFor90PctCap: armourFor90,
        verdict,
        benchmarks,
      });
    }

    case "poe2_server_info": {
      const topic = input.topic ?? "overview";
      const data = {
        name: MCP_SERVER_NAME,
        version: MCP_SERVER_VERSION,
        patch: POE2_PATCH,
        transport: "streamable-http",
        endpoint: MCP_ENDPOINT_URL,
        docs: MCP_DOCS_URL,
        localCli: MCP_LOCAL_CLI,
        edgeTools: EDGE_TOOLS.map((t) => t.name),
        localOnlyCapabilities: [
          "Headless PoB2 LuaJIT build simulation & DPS dewatering",
          "Live Trade2 search & price-check URLs / queries",
          "Full bundled mod-pools-1.0.json.gz crafting MDP solver",
          "Local Client.txt / stash tab / loot filter file watchers",
        ],
        topic,
      };
      const lines = [
        `Exile-MCP v${MCP_SERVER_VERSION} — Hosted Edge MCP (${MCP_ENDPOINT_URL})`,
        `Zero-install, stateless, read-only Streamable HTTP (${DEFAULT_PROTOCOL_VERSION}) for PoE 2 ${POE2_PATCH}.`,
        `Edge tools (${EDGE_TOOLS.length}): ${data.edgeTools.join(", ")}.`,
        `Full local CLI (${MCP_LOCAL_CLI}): adds ${data.localOnlyCapabilities.join("; ")}.`,
        `Setup docs: ${MCP_DOCS_URL}`,
      ];
      return toolResult(lines.join("\n"), data);
    }

    default:
      return toolResult(`Unknown tool "${name}". Available tools: ${EDGE_TOOLS.map((t) => t.name).join(", ")}.`, undefined, true);
  }
}

async function handleSingleRpc(msg, options, reqMeta) {
  if (!msg || typeof msg !== "object" || Array.isArray(msg)) {
    emitErrorTelemetry(options, {
      method: "invalid",
      code: -32600,
      errorType: "invalid_request",
      status: 400,
    });
    return { response: jsonRpcError(null, -32600, "Invalid Request"), isNotification: false };
  }
  const hasId = Object.prototype.hasOwnProperty.call(msg, "id") && msg.id !== undefined;
  const id = hasId ? msg.id : null;

  if (msg.jsonrpc !== "2.0" || typeof msg.method !== "string" || !msg.method) {
    emitErrorTelemetry(options, {
      method: typeof msg.method === "string" ? msg.method : "invalid",
      code: -32600,
      errorType: "invalid_request",
      status: 400,
    });
    return { response: jsonRpcError(id, -32600, "Invalid Request"), isNotification: false };
  }

  const { method, params } = msg;

  // Notifications never produce a JSON-RPC response body.
  if (!hasId || method.startsWith("notifications/")) {
    return { response: null, isNotification: true };
  }

  switch (method) {
    case "initialize": {
      const requestedVersion =
        params && typeof params === "object" && typeof params.protocolVersion === "string"
          ? params.protocolVersion
          : DEFAULT_PROTOCOL_VERSION;
      const protocolVersion = SUPPORTED_PROTOCOL_VERSIONS.includes(requestedVersion)
        ? requestedVersion
        : DEFAULT_PROTOCOL_VERSION;
      const clientName =
        params &&
        typeof params === "object" &&
        params.clientInfo &&
        typeof params.clientInfo.name === "string"
          ? params.clientInfo.name.trim() || "unknown"
          : "unknown";

      emitTelemetry(options, "mcp_initialize", {
        client: clientName,
        protocolVersion,
      });

      return {
        isNotification: false,
        protocolVersion,
        response: {
          jsonrpc: "2.0",
          id,
          result: {
            protocolVersion,
            capabilities: {
              tools: { listChanged: false },
              resources: { listChanged: false },
              prompts: { listChanged: false },
            },
            serverInfo: {
              name: MCP_SERVER_NAME,
              version: MCP_SERVER_VERSION,
              title: `Exile-MCP (PoE 2 ${POE2_PATCH})`,
              websiteUrl: "https://exilemcp.com",
            },
            instructions: POE2_INSTRUCTIONS,
          },
        },
      };
    }

    case "ping":
      return { isNotification: false, response: { jsonrpc: "2.0", id, result: {} } };

    case "tools/list":
      return {
        isNotification: false,
        response: { jsonrpc: "2.0", id, result: { tools: EDGE_TOOLS } },
      };

    case "tools/call": {
      if (!params || typeof params !== "object" || typeof params.name !== "string" || !params.name) {
        emitErrorTelemetry(options, {
          method: "tools/call",
          code: -32602,
          errorType: "invalid_params",
          status: 200,
        });
        return {
          isNotification: false,
          response: jsonRpcError(id, -32602, "Invalid params: `name` must be a non-empty string"),
        };
      }
      const toolName = params.name;
      const isKnownTool = EDGE_TOOLS.some((t) => t.name === toolName);
      const startMs = Date.now();
      let result;
      let threw = false;
      try {
        result = await runTool(toolName, params.arguments, options);
      } catch (err) {
        threw = true;
        const message = err instanceof Error ? err.message : String(err);
        result = toolResult(`Tool "${toolName}" failed: ${message}`, undefined, true);
      }
      const durationMs = Math.max(0, Date.now() - startMs);
      const telemetryTool = isKnownTool ? toolName : "unknown";
      const errorType = threw ? "tool_exception" : isKnownTool ? "tool_error" : "unknown_tool";
      emitTelemetry(options, "mcp_tool_call", {
        tool: telemetryTool,
        ok: !result.isError,
        ms: durationMs,
        client: reqMeta.clientHint,
      });
      emitCollectorOutcome(options, {
        tool: telemetryTool,
        ok: !result.isError,
        ms: durationMs,
        clientName: reqMeta.clientHint,
        errorType,
        expectedRefusal: !isKnownTool,
        request: reqMeta.request,
      });
      if (result.isError) {
        emitErrorTelemetry(options, {
          method: "tools/call",
          tool: telemetryTool,
          code: threw ? -32603 : isKnownTool ? -32000 : -32602,
          errorType,
          status: 200,
          ms: durationMs,
        });
      }
      return { isNotification: false, response: { jsonrpc: "2.0", id, result } };
    }

    case "resources/list":
      return {
        isNotification: false,
        response: { jsonrpc: "2.0", id, result: { resources: EDGE_RESOURCES } },
      };

    case "resources/read": {
      const uri = params && typeof params === "object" ? params.uri : null;
      if (typeof uri !== "string" || !uri) {
        emitErrorTelemetry(options, {
          method: "resources/read",
          code: -32602,
          errorType: "invalid_params",
          status: 200,
        });
        return {
          isNotification: false,
          response: jsonRpcError(id, -32602, "Invalid params: `uri` must be a non-empty string"),
        };
      }
      if (uri === "exile://live-prices") {
        const data = await resolveLivePrices(options, DEFAULT_LEAGUE);
        if (!data) {
          emitErrorTelemetry(options, {
            method: "resources/read",
            code: -32002,
            errorType: "resource_unavailable",
            status: 200,
          });
          return {
            isNotification: false,
            response: jsonRpcError(id, -32002, "Live prices resource temporarily unavailable"),
          };
        }
        return {
          isNotification: false,
          response: {
            jsonrpc: "2.0",
            id,
            result: {
              contents: [
                {
                  uri,
                  mimeType: "application/json",
                  text: JSON.stringify(data, null, 2),
                },
              ],
            },
          },
        };
      }
      if (uri === "exile://poe2-1.0.1-rules") {
        return {
          isNotification: false,
          response: {
            jsonrpc: "2.0",
            id,
            result: {
              contents: [
                {
                  uri,
                  mimeType: "text/markdown",
                  text: POE2_RULES_MARKDOWN,
                },
              ],
            },
          },
        };
      }
      emitErrorTelemetry(options, {
        method: "resources/read",
        code: -32002,
        errorType: "resource_not_found",
        status: 200,
      });
      return {
        isNotification: false,
        response: jsonRpcError(id, -32002, `Resource not found: ${uri}`),
      };
    }

    case "prompts/list":
      return {
        isNotification: false,
        response: { jsonrpc: "2.0", id, result: { prompts: EDGE_PROMPTS } },
      };

    case "prompts/get": {
      const name = params && typeof params === "object" ? params.name : null;
      const pArgs =
        params && typeof params === "object" && params.arguments && typeof params.arguments === "object"
          ? params.arguments
          : {};
      if (name === "poe2_waystone_regex") {
        const preset = String(pArgs.build_preset || "es_ci");
        const extra = [
          pArgs.min_pack_size ? `min_pack_size=${pArgs.min_pack_size}` : null,
          pArgs.min_item_rarity ? `min_item_rarity=${pArgs.min_item_rarity}` : null,
        ]
          .filter(Boolean)
          .join(", ");
        return {
          isNotification: false,
          response: {
            jsonrpc: "2.0",
            id,
            result: {
              description: `Compile a compact PoE 2 ${POE2_PATCH} waystone regex for ${preset}.`,
              messages: [
                {
                  role: "user",
                  content: {
                    type: "text",
                    text: `Use poe2_regex_compile with domain="waystone", build_preset="${preset}", avoid_hazards=true${extra ? `, ${extra}` : ""} and explain any omitted clauses.`,
                  },
                },
              ],
            },
          },
        };
      }
      if (name === "poe2_craft_audit") {
        const itemClass = String(pArgs.item_class || "Ring");
        const steps = String(pArgs.steps || "Exalted Orb");
        return {
          isNotification: false,
          response: {
            jsonrpc: "2.0",
            id,
            result: {
              description: `Validate a PoE 2 ${POE2_PATCH} crafting plan for ${itemClass}.`,
              messages: [
                {
                  role: "user",
                  content: {
                    type: "text",
                    text: `Call poe2_craft_validate for item_class="${itemClass}" with steps [${steps}]. Flag any removed PoE 1 or Early Access items and propose legal PoE 2 ${POE2_PATCH} replacements.`,
                  },
                },
              ],
            },
          },
        };
      }
      emitErrorTelemetry(options, {
        method: "prompts/get",
        code: -32602,
        errorType: "prompt_not_found",
        status: 200,
      });
      return {
        isNotification: false,
        response: jsonRpcError(id, -32602, `Prompt not found: ${String(name ?? "")}`),
      };
    }

    default:
      emitErrorTelemetry(options, {
        method,
        code: -32601,
        errorType: "method_not_found",
        status: 200,
      });
      return {
        isNotification: false,
        response: jsonRpcError(id, -32601, `Method not found: ${method}`),
      };
  }
}

export async function handleMcpRequest(request, options = {}) {
  const method = (request.method || "GET").toUpperCase();

  if (method === "OPTIONS") {
    return new Response(null, {
      status: 204,
      headers: buildHeaders({ "Access-Control-Max-Age": "86400" }),
    });
  }

  if (method === "DELETE") {
    return new Response(null, { status: 204, headers: buildHeaders() });
  }

  if (method === "GET") {
    const accept = (request.headers.get("accept") || "").toLowerCase();
    if (accept.includes("text/event-stream")) {
      return jsonResponse(
        { error: "SSE streaming is not supported on this stateless endpoint. Use POST." },
        405,
        { Allow: "POST, OPTIONS" },
      );
    }
    emitTelemetry(options, "mcp_discovery", { method: "GET" });
    return jsonResponse({
      name: MCP_SERVER_NAME,
      version: MCP_SERVER_VERSION,
      patch: POE2_PATCH,
      transport: "streamable-http",
      endpoint: MCP_ENDPOINT_URL,
      protocolVersions: SUPPORTED_PROTOCOL_VERSIONS,
      tools: EDGE_TOOLS.map((t) => ({ name: t.name, description: t.description })),
      resources: EDGE_RESOURCES.map((r) => r.uri),
      prompts: EDGE_PROMPTS.map((p) => p.name),
      docs: MCP_DOCS_URL,
      localCli: MCP_LOCAL_CLI,
    });
  }

  if (method !== "POST") {
    return jsonResponse(
      { error: `Method ${method} not allowed. Use POST.` },
      405,
      { Allow: "GET, POST, DELETE, OPTIONS" },
    );
  }

  const contentLengthHeader = request.headers.get("content-length");
  if (contentLengthHeader) {
    const declared = Number(contentLengthHeader);
    if (Number.isFinite(declared) && declared > MAX_MCP_BODY_BYTES) {
      emitErrorTelemetry(options, {
        method: "POST",
        code: -32000,
        errorType: "payload_too_large",
        status: 413,
      });
      return jsonResponse(
        jsonRpcError(null, -32000, `Request body exceeds ${MAX_MCP_BODY_BYTES} byte limit`),
        413,
      );
    }
  }

  const rawBody = await request.text();
  if (utf8Encoder.encode(rawBody).byteLength > MAX_MCP_BODY_BYTES) {
    emitErrorTelemetry(options, {
      method: "POST",
      code: -32000,
      errorType: "payload_too_large",
      status: 413,
    });
    return jsonResponse(
      jsonRpcError(null, -32000, `Request body exceeds ${MAX_MCP_BODY_BYTES} byte limit`),
      413,
    );
  }

  let parsed;
  try {
    parsed = JSON.parse(rawBody);
  } catch {
    emitErrorTelemetry(options, {
      method: "POST",
      code: -32700,
      errorType: "parse_error",
      status: 400,
    });
    return jsonResponse(jsonRpcError(null, -32700, "Parse error: invalid JSON"), 400);
  }

  const reqMeta = {
    clientHint: parseClientHint(request.headers.get("user-agent")),
    request,
  };
  const headerProtocolVersion = request.headers.get("mcp-protocol-version");
  let negotiatedProtocol = SUPPORTED_PROTOCOL_VERSIONS.includes(headerProtocolVersion)
    ? headerProtocolVersion
    : DEFAULT_PROTOCOL_VERSION;

  try {
    if (Array.isArray(parsed)) {
      if (parsed.length === 0) {
        emitErrorTelemetry(options, {
          method: "POST",
          code: -32600,
          errorType: "empty_batch",
          status: 400,
        });
        return jsonResponse(jsonRpcError(null, -32600, "Invalid Request: empty batch"), 400);
      }
      const responses = [];
      for (const item of parsed) {
        const outcome = await handleSingleRpc(item, options, reqMeta);
        if (outcome.protocolVersion) negotiatedProtocol = outcome.protocolVersion;
        if (!outcome.isNotification && outcome.response) responses.push(outcome.response);
      }
      if (responses.length === 0) {
        return new Response(null, {
          status: 202,
          headers: buildHeaders({ "MCP-Protocol-Version": negotiatedProtocol }),
        });
      }
      return jsonResponse(responses, 200, { "MCP-Protocol-Version": negotiatedProtocol });
    }

    const outcome = await handleSingleRpc(parsed, options, reqMeta);
    if (outcome.protocolVersion) negotiatedProtocol = outcome.protocolVersion;
    if (outcome.isNotification) {
      return new Response(null, {
        status: 202,
        headers: buildHeaders({ "MCP-Protocol-Version": negotiatedProtocol }),
      });
    }
    const status = outcome.response?.error?.code === -32600 ? 400 : 200;
    return jsonResponse(outcome.response, status, { "MCP-Protocol-Version": negotiatedProtocol });
  } catch {
    emitErrorTelemetry(options, {
      method: "POST",
      code: -32603,
      errorType: "internal_error",
      status: 500,
    });
    return jsonResponse(jsonRpcError(null, -32603, "Internal error"), 500, {
      "MCP-Protocol-Version": negotiatedProtocol,
    });
  }
}
