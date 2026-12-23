#!/usr/bin/env node
/**
 * Reproducible 30-case Direct TypeScript vs In-Process JSON-RPC MCP Parity & Latency benchmark,
 * plus deterministic offline benchmarks for 0.2.0-alpha.4 features (plain Chaos/Annul SSP MDP,
 * clean crafting-base Trade2 pricing, and dynamic /api/trade2/data/stats resolution).
 *
 * Runs strictly offline against the built dist/ bundle with fixtured Trade2 payloads where needed.
 */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { performance } from "node:perf_hooks";
import { fileURLToPath, pathToFileURL } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = resolve(HERE, "..");
const DIST_INDEX = pathToFileURL(resolve(REPO_ROOT, "dist", "index.js")).href;
const DIST_SERVER = pathToFileURL(resolve(REPO_ROOT, "dist", "mcp", "server.js")).href;
const DIST_EXCHANGE = pathToFileURL(resolve(REPO_ROOT, "dist", "trade", "exchange.js")).href;
const POB_XML_PATH = resolve(REPO_ROOT, "src", "eval", "fixtures", "pobs", "deadeye-ice-shot-lvl92.xml");
const OUT_PATH = resolve(HERE, "results", "parity-latency.json");

const PKG_VERSION = JSON.parse(readFileSync(resolve(REPO_ROOT, "package.json"), "utf8")).version;
const api = await import(DIST_INDEX);
const mcpMod = await import(DIST_SERVER);
const exchangeMod = await import(DIST_EXCHANGE);

const pobXml = readFileSync(POB_XML_PATH, "utf8");
const handler = mcpMod.createExileMcpMcpHandler({ profile: "full" });

await handler({ jsonrpc: "2.0", id: 0, method: "initialize", params: { protocolVersion: "2026-07-28" } });

const MCP_ENVELOPE_KEYS = [
  "pool_provenance",
  "ui_card",
  "elicitation",
  "elicitation_hint",
  "feedback_hint",
  "next_tools",
];

function stripMcpEnvelope(payload, directObj) {
  if (payload && typeof payload === "object" && !Array.isArray(payload)) {
    const clone = { ...payload };
    for (const k of MCP_ENVELOPE_KEYS) {
      if (!Object.prototype.hasOwnProperty.call(directObj ?? {}, k)) {
        delete clone[k];
      }
    }
    // MCP textResult wraps/enriches provenance metadata on responses
    if (Object.prototype.hasOwnProperty.call(directObj ?? {}, "provenance")) {
      clone.provenance = directObj.provenance;
    } else {
      delete clone.provenance;
    }
    return clone;
  }
  return payload;
}

async function callMcp(name, args) {
  const res = await handler({
    jsonrpc: "2.0",
    id: 1,
    method: "tools/call",
    params: { name, arguments: args },
  });
  if (res?.error) {
    throw new Error(`MCP error for ${name}: ${JSON.stringify(res.error)}`);
  }
  const text = res?.result?.content?.[0]?.text ?? "{}";
  return JSON.parse(text);
}

function median(values) {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 0 ? (sorted[mid - 1] + sorted[mid]) / 2 : sorted[mid];
}

function canonicalJson(val) {
  return JSON.stringify(JSON.parse(JSON.stringify(val)));
}

const ROADMAP_BASELINE = { fireRes: 65, coldRes: 75, lightningRes: 65, chaosRes: 0, dps: 100_000, ehp: 20_000 };
const ROADMAP_CANDIDATES = [
  { id: "ring-dps", slot: "Ring 1", label: "Crit DPS Ring (-15 Fire)", source: "trade", costDiv: 1.5, deltaDpsPct: 18, deltaEhpPct: 0, deltaFireRes: -15 },
  { id: "boots-res", slot: "Boots", label: "Tri-Res Boots (+30 Fire, +20 Lightning)", source: "trade", costDiv: 1.0, deltaDpsPct: 2, deltaEhpPct: 8, deltaFireRes: 30, deltaLightningRes: 20 },
];
const GG_BOOTS_TEXT =
  "Item Class: Boots\nRarity: Rare\nMirror Walkers\nSekhema Sandals\n--------\nQuality: +24% (augmented)\nSockets: S S\nEnergy Shield: 472 (augmented)\n--------\nItem Level: 82\n--------\n35% increased Movement Speed\n+85 to maximum Energy Shield\n98% increased Energy Shield\n+44% to Fire Resistance\n+43% to Lightning Resistance\n+34% to Chaos Resistance";

const cases = [
  // --- Regex Compiler (10 cases) ---
  ...[
    { id: "regex-waystone-es-ci-50", args: { domain: "waystone", avoid_hazards: true, archetypes: ["es_ci"], max_chars: 50 } },
    { id: "regex-waystone-crit-50", args: { domain: "waystone", avoid_hazards: true, archetypes: ["crit"], max_chars: 50 } },
    { id: "regex-waystone-leech-50", args: { domain: "waystone", avoid_hazards: true, archetypes: ["leech"], max_chars: 50 } },
    { id: "regex-waystone-250", args: { domain: "waystone", avoid_hazards: true, archetypes: ["es_ci", "crit"], max_chars: 250 } },
    { id: "regex-waystone-preset", args: { domain: "waystone", build_preset: "cold_freeze", max_chars: 50 } },
    { id: "regex-waystone-tier15", args: { domain: "waystone", min_tier: 15, min_item_rarity: 80, max_chars: 50 } },
    { id: "regex-vendor-ms-es", args: { domain: "vendor", wanted_mods: ["Movement Speed", "Energy Shield"], wanted_mods_match: "all", max_chars: 50 } },
    { id: "regex-vendor-spell", args: { domain: "vendor", wanted_mods: ["Spell Skills", "Cast Speed"], wanted_mods_match: "any", max_chars: 50 } },
    { id: "regex-tablet-breach", args: { domain: "tablet", tablet_types: ["Breach"], min_uses: 5, max_chars: 50 } },
    { id: "regex-relic-honour", args: { domain: "relic", wanted_mods: ["Honour Resistance", "Merchant"], max_chars: 50 } },
  ].map((c) => ({
    id: c.id,
    pillar: "regex",
    tool: "poe2_regex",
    args: c.args,
    direct: () => api.compilePoe2Regex(c.args),
  })),

  // --- PoE2 1.0 Mechanics & Anti-Hallucination (6 cases) ---
  ...[
    { id: "mech-block-deflection", tool: "poe2_explain_mechanic", args: { topic: "block cap glancing blows deflection" }, direct: () => api.explainMechanic("block cap glancing blows deflection") },
    { id: "mech-bleed-exposure", tool: "poe2_explain_mechanic", args: { topic: "bleed 30% 8s exposure -30%" }, direct: () => api.explainMechanic("bleed 30% 8s exposure -30%") },
    { id: "mech-spell-prefix", tool: "poe2_explain_mechanic", args: { topic: "spell gem prefix flip wand staff focus" }, direct: () => api.explainMechanic("spell gem prefix flip wand staff focus") },
    { id: "mech-fracture-4mod", tool: "poe2_explain_mechanic", args: { topic: "desecrate fracture 4 fracturable" }, direct: () => api.explainMechanic("desecrate fracture 4 fracturable") },
    { id: "mech-removed-levers", tool: "poe2_search_knowledge", args: { query: "scouring alteration crafting bench" }, direct: () => api.searchKnowledge("scouring alteration crafting bench") },
    { id: "mech-origin-cradle", tool: "poe2_search_knowledge", args: { query: "Origin Cradle boss" }, direct: () => api.searchKnowledge("Origin Cradle boss") },
  ].map((c) => ({ ...c, pillar: "mechanics" })),

  // --- Crafting Odds & Solvers (4 cases) ---
  {
    id: "craft-odds-breach-life",
    pillar: "crafting",
    tool: "poe2_craft_odds",
    args: { base: "Breach Ring", ilvl: 82, target: "maximum Life", lever: "exalt" },
    direct: () => api.computeCraftOdds({ pool: api.resolveBundledModPool("Breach Ring"), ilvl: 82, target: "maximum Life", lever: "exalt" }),
  },
  {
    id: "craft-odds-wand-spell-prefix",
    pillar: "crafting",
    tool: "poe2_craft_odds",
    args: { base: "Siphoning Wand", ilvl: 82, target: "+3 spell skills", lever: "exalt", omen: "sinistral_exaltation" },
    direct: () => api.computeCraftOdds({ pool: api.resolveBundledModPool("Siphoning Wand"), ilvl: 82, target: "+3 spell skills", lever: "exalt", omen: "sinistral_exaltation" }),
  },
  {
    id: "craft-odds-bow-perfect",
    pillar: "crafting",
    tool: "poe2_craft_odds",
    args: { base: "Warmonger Bow", ilvl: 82, target: "Attack Speed", lever: "exalt_perfect" },
    direct: () => api.computeCraftOdds({ pool: api.resolveBundledModPool("Warmonger Bow"), ilvl: 82, target: "Attack Speed", lever: "exalt_perfect" }),
  },
  {
    id: "craft-sweetspot-ring",
    pillar: "crafting",
    tool: "poe2_craft_sweetspot",
    args: { base: "Breach Ring", targets: ["T1 maximum Life", "T1 Fire Resistance"], lever: "exalt" },
    direct: () => api.computeIlvlSweetspot({ pool: api.resolveBundledModPool("Breach Ring"), targets: ["T1 maximum Life", "T1 Fire Resistance"], lever: "exalt" }),
  },

  // --- PoB2 Tree, Next Nodes, Spirit Knapsack, Runes, Roadmap, Diff (6 cases) ---
  {
    id: "pob-tree-deadeye",
    pillar: "pob",
    tool: "poe2_pob_tree",
    args: { code_or_xml: pobXml },
    direct: () => api.analyzePobTree(api.parsePobBuild(pobXml)),
  },
  {
    id: "pob-spirit-build-deadeye",
    pillar: "pob",
    tool: "poe2_pob_spirit",
    args: { code_or_xml: pobXml, objective: "balanced" },
    direct: () => api.solveSpiritKnapsack({ build: api.parsePobBuild(pobXml, { assumeQuestRewards: true }), objective: "balanced" }),
  },
  {
    id: "pob-spirit-120",
    pillar: "pob",
    tool: "poe2_pob_spirit",
    args: { max_spirit: 120, objective: "balanced" },
    direct: () => api.solveSpiritKnapsack({ maxSpirit: 120, objective: "balanced" }),
  },
  {
    id: "pob-runes-gap",
    pillar: "pob",
    tool: "poe2_pob_fix_gaps",
    args: { fire_res: 62, cold_res: 75, lightning_res: 68, chaos_res: 15, available_sockets: 8 },
    direct: () => api.solveResistAndAttrGaps({ fireRes: 62, coldRes: 75, lightningRes: 68, chaosRes: 15, availableSockets: 8 }),
  },
  {
    id: "pob-compare-self",
    pillar: "pob",
    tool: "poe2_pob_compare",
    args: { code_a: pobXml, code_b: pobXml },
    direct: () => api.comparePobBuilds(api.parsePobBuild(pobXml), api.parsePobBuild(pobXml)),
  },
  {
    id: "pob-roadmap-joint",
    pillar: "pob",
    tool: "poe2_pob_roadmap",
    args: { code_or_xml: pobXml, candidates: ROADMAP_CANDIDATES, budget_div: 4, ele_cap: 75 },
    direct: () => api.planBuildRoadmap(api.parsePobBuild(pobXml), { candidates: ROADMAP_CANDIDATES, budgetDiv: 4, eleCap: 75 }),
  },

  // --- Economy (4 cases) ---
  {
    id: "econ-boss-ev",
    pillar: "economy",
    tool: "poe2_boss_ev",
    args: {},
    direct: () => api.computeBossEv(),
  },
  {
    id: "econ-farming-endgame",
    pillar: "economy",
    tool: "poe2_farming_strategy",
    args: { stage: "endgame", budget: "high" },
    direct: () => api.rankFarmingStrategies({ stage: "endgame", budget: "high" }),
  },
  {
    id: "econ-arbitrage",
    pillar: "economy",
    tool: "poe2_econ_arbitrage",
    args: {
      quotes: [
        { pair: "Divine/Exalt", base: "Divine Orb", quote: "Exalted Orb", bidEx: 280, askEx: 295, volume24h: 400, goldFeePerUnit: 300 },
      ],
    },
    direct: () => api.scanCurrencyArbitrage([
      { pair: "Divine/Exalt", base: "Divine Orb", quote: "Exalted Orb", bidEx: 280, askEx: 295, volume24h: 400, goldFeePerUnit: 300 },
    ]),
  },
  {
    id: "econ-price-gg-boots",
    pillar: "economy",
    tool: "poe2_price_item",
    args: {
      item_text: GG_BOOTS_TEXT,
      league_stage: "week1_2",
      divine_in_exalted: 120,
      live_comps: false,
    },
    direct: () => api.priceItemWithComps({
      item_text: GG_BOOTS_TEXT,
      league_stage: "week1_2",
      divine_in_exalted: 120,
      liveComps: false,
    }),
  },
];

const WARMUP = 3;
const ITERS = 15;

const caseResults = [];
for (const c of cases) {
  for (let i = 0; i < WARMUP; i++) {
    await c.direct();
    await callMcp(c.tool, c.args);
  }

  const directTimes = [];
  const mcpTimes = [];
  let directOut;
  let mcpOut;

  for (let i = 0; i < ITERS; i++) {
    const t0 = performance.now();
    directOut = await c.direct();
    directTimes.push(performance.now() - t0);

    const t1 = performance.now();
    mcpOut = await callMcp(c.tool, c.args);
    mcpTimes.push(performance.now() - t1);
  }

  const strippedMcp = stripMcpEnvelope(mcpOut, directOut);
  const parity = canonicalJson(directOut) === canonicalJson(strippedMcp);
  caseResults.push({
    id: c.id,
    pillar: c.pillar,
    tool: c.tool,
    parity,
    directMedianMs: Number(median(directTimes).toFixed(3)),
    mcpMedianMs: Number(median(mcpTimes).toFixed(3)),
  });
}

// Live PoB2 LuaJIT parity check (separate from pure-TS sub-ms suite)
let luajitCheck = null;
if (api.resolveEngine().mode !== "none") {
  const t0 = performance.now();
  const directSup = await api.rankSupportGemsWithEngine(pobXml, { top: 8 });
  const directMs = Number((performance.now() - t0).toFixed(1));
  const t1 = performance.now();
  const mcpSup = stripMcpEnvelope(await callMcp("poe2_pob_supports", { code_or_xml: pobXml, top: 8 }), directSup);
  const mcpMs = Number((performance.now() - t1).toFixed(1));
  luajitCheck = {
    tool: "poe2_pob_supports",
    engineMode: api.resolveEngine().mode,
    parity: canonicalJson(directSup) === canonicalJson(mcpSup),
    directMs,
    mcpMs,
  };
}

const pillars = ["regex", "mechanics", "crafting", "pob", "economy"];
const byPillar = {};
for (const p of pillars) {
  const rows = caseResults.filter((r) => r.pillar === p);
  byPillar[p] = {
    cases: rows.length,
    passed: rows.filter((r) => r.parity).length,
    directMedianMs: Number(median(rows.map((r) => r.directMedianMs)).toFixed(2)),
    mcpMedianMs: Number(median(rows.map((r) => r.mcpMedianMs)).toFixed(2)),
  };
}

// --- New 0.2.0-alpha.4 feature benchmarks (offline/fixtured) ---

// 1. Plain (no-omen) Chaos / Greater Chaos / Perfect Chaos spam on expensive base (baseEx: 1500)
const bowPool = api.resolveBundledModPool("Warmonger Bow");
const bowPlainChaosSsp = api.solveCraftSspMdp({
  pool: bowPool,
  ilvl: 82,
  targets: ["T1 increased Physical Damage"],
  prices: { baseEx: 1500 },
});
const ringPool = api.resolveBundledModPool("Breach Ring");
const ringSsp = api.solveCraftSspMdp({
  pool: ringPool,
  ilvl: 82,
  targets: ["T1 maximum Life", "T1 Fire Resistance"],
});

// 2. Clean crafting-base valuation (Pandemonium Bane 1-mod ilvl 82 Merciless Warmonger Bow)
const PANDEMONIUM_BANE = [
  "Item Class: Bows",
  "Rarity: Rare",
  "Pandemonium Bane",
  "Warmonger Bow",
  "--------",
  "Item Level: 82",
  "--------",
  '{ Prefix Modifier "Merciless" (Tier: 1) — Damage, Physical, Attack }',
  "177(170-179)% increased Physical Damage",
].join("\n");

const searchBodies = [];
const listingsByQuery = new Map();
const cleanBaseFetch = async (input, init) => {
  const url = typeof input === "string" ? input : input.url;
  if (url.includes("/api/trade2/exchange/")) {
    const body = JSON.parse(String(init?.body ?? "{}"));
    const have = body?.query?.have?.[0];
    const want = body?.query?.want?.[0];
    if (have === "chaos" && want === "divine") {
      return new Response(
        JSON.stringify({ result: { o1: { listing: { offers: [{ exchange: { currency: "chaos", amount: 30 }, item: { currency: "divine", amount: 1 } }] } } } }),
        { status: 200 },
      );
    }
    if (have === "chaos" && want === "exalted") {
      return new Response(
        JSON.stringify({ result: { o1: { listing: { offers: [{ exchange: { currency: "chaos", amount: 0.12 }, item: { currency: "exalted", amount: 1 } }] } } } }),
        { status: 200 },
      );
    }
    if (have === "exalted" && want === "divine") {
      return new Response(
        JSON.stringify({ result: { o1: { listing: { offers: [{ exchange: { currency: "exalted", amount: 250 }, item: { currency: "divine", amount: 1 } }] } } } }),
        { status: 200 },
      );
    }
  }
  if (url.includes("/api/trade2/search/")) {
    const body = JSON.parse(String(init?.body ?? "{}"));
    const idx = searchBodies.length;
    searchBodies.push(body);
    const rarity = body?.query?.filters?.type_filters?.filters?.rarity?.option;
    const qid = `QCLEAN_${idx}`;
    if (rarity === "rare") {
      listingsByQuery.set(qid, []);
      return new Response(JSON.stringify({ id: qid, total: 0, result: [] }), { status: 200 });
    }
    if (rarity === "magic") {
      const listings = [27, 29, 30, 35, 40, 40].map((amount) => ({ amount, currency: "divine" }));
      listingsByQuery.set(qid, listings);
      return new Response(
        JSON.stringify({ id: qid, total: 21, result: listings.map((_, k) => `${qid}_item_${k}`) }),
        { status: 200 },
      );
    }
    return new Response(JSON.stringify({ id: qid, total: 1059, result: [] }), { status: 200 });
  }
  if (url.includes("/api/trade2/fetch/")) {
    const rawIds = url.split("/fetch/")[1].split("?")[0].split(",");
    const qid = rawIds[0].split("_item_")[0];
    const listings = listingsByQuery.get(qid) ?? [];
    const result = rawIds.map((id) => {
      const k = Number(id.split("_item_")[1]);
      const price = listings[k];
      return {
        id,
        listing: { price: { amount: price.amount, currency: price.currency, type: "~price" }, indexed: "2026-01-01T00:00:00Z", account: { name: `acc_${k}` } },
        item: { name: "Warmonger Bow", typeLine: "Warmonger Bow", ilvl: 82, properties: [], explicitMods: ["177% increased Physical Damage"] },
      };
    });
    return new Response(JSON.stringify({ result }), { status: 200 });
  }
  return new Response("not found", { status: 404 });
};

api.clearTrade2SearchCache();
api.clearTrade2StatsCache();
exchangeMod.clearExchangeRateCache();
api.resetTrade2RateLimitState();
const cleanBaseResult = await api.priceItemWithComps({
  item_text: PANDEMONIUM_BANE,
  liveComps: true,
  trade: { fetchImpl: cleanBaseFetch, bypassCache: true, noCache: true, sleepImpl: async () => {} },
});

// 3. Full dynamic /api/trade2/data/stats resolution
let statsFetchCount = 0;
const dynamicStatsFetch = async (input) => {
  const url = typeof input === "string" ? input : input.url;
  if (url.includes("/api/trade2/data/stats")) {
    statsFetchCount++;
    return new Response(
      JSON.stringify({
        result: [
          {
            id: "desecrated",
            label: "Desecrated",
            entries: [
              { id: "desecrated.stat_999000111", text: "#% chance for Lightning Damage with Hits to be Lucky" },
              { id: "desecrated.stat_999000222", text: "Gain # Rage when Hit by an Enemy" },
            ],
          },
          {
            id: "explicit",
            label: "Explicit",
            entries: [{ id: "explicit.stat_999000222", text: "Gain # Rage when Hit by an Enemy" }],
          },
        ],
      }),
      { status: 200 },
    );
  }
  if (url.includes("/api/trade2/search/")) {
    return new Response(JSON.stringify({ id: "HOTW1", total: 0, result: [] }), { status: 200 });
  }
  return new Response(JSON.stringify({ result: [] }), { status: 200 });
};

api.clearTrade2SearchCache();
api.clearTrade2StatsCache();
api.resetTrade2RateLimitState();
const dynRes1 = await api.searchTrade2(
  {
    unique_name: "Heart of the Well",
    stats: [
      { text: "#% chance for Lightning Damage with Hits to be Lucky", min: 15, desecrated: true },
      { text: "Gain # Rage when Hit by an Enemy", min: 2, desecrated: true },
    ],
  },
  { fetchImpl: dynamicStatsFetch, bypassCache: true, noCache: true },
);
const dynRes2 = await api.searchTrade2(
  {
    unique_name: "Heart of the Well",
    stats: [{ text: "Gain # Rage when Hit by an Enemy", min: 1 }],
  },
  { fetchImpl: dynamicStatsFetch, bypassCache: true, noCache: true },
);

const report = {
  generatedAt: new Date().toISOString(),
  version: PKG_VERSION,
  nodeVersion: process.version,
  patch: "1.0.0c",
  toolCount: mcpMod.EXILE_MCP_TOOLS.length,
  parityLatency: {
    warmupIterations: WARMUP,
    measuredIterations: ITERS,
    totalCases: caseResults.length,
    passedCases: caseResults.filter((r) => r.parity).length,
    byPillar,
    overallDirectMedianMs: Number(median(caseResults.map((r) => r.directMedianMs)).toFixed(2)),
    overallMcpMedianMs: Number(median(caseResults.map((r) => r.mcpMedianMs)).toFixed(2)),
    luajitCheck,
    cases: caseResults,
  },
  featuresAlpha4: {
    plainChaosSolver: {
      warmongerBowT1PhysEvEx: Number((bowPlainChaosSsp?.optimalEvEx ?? 0).toFixed(2)),
      warmongerBowRestartStates: bowPlainChaosSsp?.restartStatesCount ?? null,
      warmongerBowJunk3PrefixPolicy: bowPlainChaosSsp?.policy?.[api.sspStateKey(0, 3, 0)]?.actionId ?? null,
      warmongerBowMechanics: bowPlainChaosSsp?.mechanicsUsed ?? [],
      breachRingOptimalEvEx: Number((ringSsp?.optimalEvEx ?? 0).toFixed(2)),
      breachRingMechanics: ringSsp?.mechanicsUsed ?? [],
    },
    cleanBasePricing: {
      pricingMethod: cleanBaseResult.pricingMethod,
      tierBand: cleanBaseResult.tierBand,
      estimatedMinDiv: cleanBaseResult.estimatedMinDiv,
      estimatedMaxDiv: cleanBaseResult.estimatedMaxDiv,
      recommendedListCurrency: cleanBaseResult.recommendedListCurrency,
      recommendedStartPrice: cleanBaseResult.recommendedStartPrice,
      searchQueryCount: searchBodies.length,
      caveat: cleanBaseResult.caveat,
    },
    dynamicStatsResolution: {
      statsFetchCount,
      resolvedIdsCall1: dynRes1.resolved_stats?.map((s) => s.id) ?? [],
      unresolvedCall1: dynRes1.unresolved_stats ?? [],
      resolvedIdsCall2Cached: dynRes2.resolved_stats?.map((s) => s.id) ?? [],
    },
  },
};

mkdirSync(dirname(OUT_PATH), { recursive: true });
writeFileSync(OUT_PATH, JSON.stringify(report, null, 2) + "\n", "utf8");
console.log(JSON.stringify(report, null, 2));
