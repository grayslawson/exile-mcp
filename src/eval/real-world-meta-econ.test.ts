import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";
import { checkPoe2Copy } from "../knowledge/glossary.js";
import { createExileMcpMcpHandler, EXILE_MCP_TOOLS, type JsonRpcResponse } from "../mcp/server.js";
import {
  clearCreatorFeedCache,
  fetchCreatorPulse,
  type CreatorPulseResult,
} from "../meta/creators.js";
import {
  fetchPoe2ScoutPrices,
  fetchPoeNinjaMeta,
  fetchRedditPoe2Signals,
} from "../meta/fetchers.js";
import { DEFAULT_POE2_LEAGUE } from "../trade/url.js";

const HERE = dirname(fileURLToPath(import.meta.url));
const SCENARIOS_META_ECON_PATH = join(HERE, "fixtures", "scenarios-meta-econ.json");

const origPoeLeague = process.env.POE_LEAGUE;
const origPoe2League = process.env.POE2_LEAGUE;
const origCreatorsPath = process.env.EXILE_MCP_CREATORS_PATH;
const origConfigPath = process.env.EXILE_MCP_CONFIG_PATH;
const tempDirs: string[] = [];

afterEach(() => {
  clearCreatorFeedCache();
  if (origPoeLeague === undefined) delete process.env.POE_LEAGUE;
  else process.env.POE_LEAGUE = origPoeLeague;
  if (origPoe2League === undefined) delete process.env.POE2_LEAGUE;
  else process.env.POE2_LEAGUE = origPoe2League;
  if (origCreatorsPath === undefined) delete process.env.EXILE_MCP_CREATORS_PATH;
  else process.env.EXILE_MCP_CREATORS_PATH = origCreatorsPath;
  if (origConfigPath === undefined) delete process.env.EXILE_MCP_CONFIG_PATH;
  else process.env.EXILE_MCP_CONFIG_PATH = origConfigPath;
  while (tempDirs.length) {
    rmSync(tempDirs.pop()!, { recursive: true, force: true });
  }
});

let rpcId = 1;

async function callMcpTool<T = Record<string, unknown>>(
  handle: ReturnType<typeof createExileMcpMcpHandler>,
  name: string,
  args: Record<string, unknown>,
): Promise<T> {
  const res: JsonRpcResponse | null = await handle({
    jsonrpc: "2.0",
    id: rpcId++,
    method: "tools/call",
    params: { name, arguments: args },
  });
  expect(res, `${name} returned null JSON-RPC response`).not.toBeNull();
  expect(res?.error, `${name} returned JSON-RPC error: ${JSON.stringify(res?.error)}`).toBeUndefined();
  const result = res?.result as
    | {
        isError?: boolean;
        content?: Array<{ type: string; text: string }>;
        structuredContent?: T;
      }
    | undefined;
  expect(result, `${name} missing result`).toBeDefined();
  expect(result?.isError, `${name} returned isError=true: ${result?.content?.[0]?.text ?? ""}`).not.toBe(true);
  expect(result?.content?.[0]?.type).toBe("text");
  const parsedText = JSON.parse(result!.content![0]!.text) as Record<string, unknown>;
  expect(parsedText.provenance).toMatchObject({
    engine: "exile-mcp",
  });
  expect(typeof (parsedText.provenance as Record<string, unknown>).verifiedByRulesEngine).toBe("boolean");
  return (result?.structuredContent ?? parsedText) as T;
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
  expect(violations, `Glossary copy violations in ${contextLabel}:\n${violations.join("\n")}`).toEqual([]);
}

interface BuildGuideIndexItem {
  id: string;
  title: string;
  creator: string | null;
  source: string;
  url: string | null;
  pobUrl: string | null;
  videoUrl: string | null;
  patch: string;
  provenance: "confirmed_1_0" | "provisional_pre_launch";
  className: string | null;
  ascendancy: string | null;
  mainSkill: string | null;
  tags: string[];
  keyBases: string[];
  desiredMods: string[];
  why: string | null;
}

interface BuildGuidesToolResult {
  source: string;
  fetchedAt: string;
  query: string | null;
  ascendancy: string | null;
  indexedBuildCount: number;
  indexedBuilds: BuildGuideIndexItem[];
  guideCount: number;
  guides: unknown[];
}

const ALLOWED_GUIDE_DOMAINS = new Set([
  "maxroll.gg",
  "www.maxroll.gg",
  "mobalytics.gg",
  "www.mobalytics.gg",
  "pobb.in",
  "poe.ninja",
  "www.youtube.com",
  "youtube.com",
  "youtu.be",
]);

function assertSafeGuideUrl(url: string | null, label: string): void {
  if (url === null) return;
  const parsed = new URL(url);
  expect(parsed.protocol, `${label} must use https://`).toBe("https:");
  expect(ALLOWED_GUIDE_DOMAINS.has(parsed.hostname.toLowerCase()), `${label} unexpected domain: ${parsed.hostname}`).toBe(
    true,
  );
  expect(url).not.toMatch(/example\.com|localhost|placeholder|fake|todo/i);
}

describe("Real-World General Advice, Live Meta, Economy, Boss EV & Commander Dispatch E2E", () => {
  describe("General Build Advice (poe2_build_guides with offline: true)", () => {
    it("preserves build provenance, avoids fabricated URLs, and keeps copy glossary-clean", async () => {
      const handle = createExileMcpMcpHandler();
      const allRes = await callMcpTool<BuildGuidesToolResult>(handle, "poe2_build_guides", {
        offline: true,
        limit: 40,
      });

      expect(allRes.source).toBe("bundled_build_index");
      expect(allRes.guideCount).toBe(0);
      expect(allRes.guides).toEqual([]);
      expect(allRes.indexedBuildCount).toBeGreaterThanOrEqual(8);

      const seenProvenance = new Set<string>();
      for (const b of allRes.indexedBuilds) {
        expect(["confirmed_1_0", "provisional_pre_launch"]).toContain(b.provenance);
        seenProvenance.add(b.provenance);
        assertSafeGuideUrl(b.url, `${b.id}.url`);
        assertSafeGuideUrl(b.pobUrl, `${b.id}.pobUrl`);
        assertSafeGuideUrl(b.videoUrl, `${b.id}.videoUrl`);
      }

      // Both provenance tiers should exist in the bundled 1.0 index
      expect(seenProvenance.has("provisional_pre_launch")).toBe(true);
      expect(seenProvenance.has("confirmed_1_0")).toBe(true);

      assertGlossaryClean(allRes, "poe2_build_guides:all_offline", new Set(["url", "pobUrl", "videoUrl", "fetchedAt"]));
    });

    it("handles hyphenated vs natural-spaced league starter queries equivalently", async () => {
      const handle = createExileMcpMcpHandler();
      const hyphenated = await callMcpTool<BuildGuidesToolResult>(handle, "poe2_build_guides", {
        offline: true,
        query: "league-starter",
        limit: 40,
      });
      const spaced = await callMcpTool<BuildGuidesToolResult>(handle, "poe2_build_guides", {
        offline: true,
        query: "league starter",
        limit: 40,
      });

      expect(hyphenated.indexedBuildCount).toBeGreaterThanOrEqual(8);
      expect(spaced.indexedBuildCount).toBe(hyphenated.indexedBuildCount);
    });

    const naturalQueries = [
      "league starter",
      "league-starter",
      "fast mapper",
      "tanky bosser",
      "minion",
      "bow",
      "deadeye",
      "blood mage",
      "shadow",
      "duelist",
      "knight",
      "master at arms",
      "assassin",
      "infiltrator",
      "dagger",
      "trap",
      "sword",
      "ritualist bleed",
      "herald of the dreamer",
      "ssf",
    ] as const;

    for (const q of naturalQueries) {
      it(`returns >= 1 relevant indexed build for natural player query "${q}"`, async () => {
        const handle = createExileMcpMcpHandler();
        const res = await callMcpTool<BuildGuidesToolResult>(handle, "poe2_build_guides", {
          offline: true,
          query: q,
        });

        expect(res.source).toBe("bundled_build_index");
        expect(res.indexedBuildCount, `Expected indexedBuildCount > 0 for query "${q}"`).toBeGreaterThan(0);
        for (const b of res.indexedBuilds) {
          expect(["confirmed_1_0", "provisional_pre_launch"]).toContain(b.provenance);
          assertSafeGuideUrl(b.url, `${q}:${b.id}.url`);
          assertSafeGuideUrl(b.pobUrl, `${q}:${b.id}.pobUrl`);
          assertSafeGuideUrl(b.videoUrl, `${q}:${b.id}.videoUrl`);
        }
        assertGlossaryClean(res, `poe2_build_guides:${q}`, new Set(["url", "pobUrl", "videoUrl", "fetchedAt"]));
      });
    }

    it("returns provisional_pre_launch 1.0.0 curated entries for headline 1.0 classes and skills", async () => {
      const handle = createExileMcpMcpHandler();
      const headlineQueries = ["duelist", "shadow", "assassin", "knight", "dagger", "sword"] as const;
      for (const q of headlineQueries) {
        const res = await callMcpTool<BuildGuidesToolResult>(handle, "poe2_build_guides", {
          offline: true,
          query: q,
        });
        expect(res.indexedBuildCount, `${q} count`).toBeGreaterThan(0);
        expect(res.indexedBuilds.some((b) => b.provenance === "provisional_pre_launch")).toBe(true);
        assertGlossaryClean(res, `poe2_build_guides:headline:${q}`, new Set(["url", "pobUrl", "videoUrl", "fetchedAt"]));
      }

      const chayu = await callMcpTool<BuildGuidesToolResult>(handle, "poe2_build_guides", {
        offline: true,
        query: "chayula",
      });
      expect(chayu.indexedBuilds.some((b) => /Herald of the Dreamer/i.test(b.why ?? ""))).toBe(true);
      assertGlossaryClean(chayu, "poe2_build_guides:chayula", new Set(["url", "pobUrl", "videoUrl", "fetchedAt"]));
    });
  });

  describe("PoE2 1.0.0 Trade2 Categories, Weapon Crit & Currency Exchange Aliases", () => {
    it("resolves 1.0.0 item classes (Tower Shield, Crest Shield, Targe, 1H/2H Sword, Dagger, Trap, Bladed Spear) and weapon crit chance", async () => {
      const handle = createExileMcpMcpHandler();
      const cases: Array<{ category: string; expectedCategory: string; withWeaponCrit?: boolean }> = [
        { category: "Tower Shield", expectedCategory: "armour.shield" },
        { category: "Crest Shield", expectedCategory: "armour.shield" },
        { category: "Targe", expectedCategory: "armour.shield" },
        { category: "One Hand Sword", expectedCategory: "weapon.onesword", withWeaponCrit: true },
        { category: "Two Hand Sword", expectedCategory: "weapon.twosword", withWeaponCrit: true },
        { category: "Dagger", expectedCategory: "weapon.dagger", withWeaponCrit: true },
        { category: "Trap", expectedCategory: "weapon.trap", withWeaponCrit: true },
        { category: "Bladed Spear", expectedCategory: "weapon.spear", withWeaponCrit: true },
      ];

      for (const tc of cases) {
        const res = await callMcpTool<{
          url: string;
          query: {
            query: {
              filters?: { type_filters?: { filters?: { category?: { option?: string } } } };
              stats?: Array<{ filters: Array<{ id: string; value?: { min?: number } }> }>;
            };
          };
          resolved_stats?: Array<{ id: string; scope?: "local" | "global" }>;
          unresolved_stats?: string[];
          warnings?: string[];
        }>(handle, "poe2_trade_url", {
          category: tc.category,
          ...(tc.withWeaponCrit ? { stats: [{ text: "#% increased Critical Hit Chance", min: 57 }] } : {}),
        });

        expect(res.query.query.filters?.type_filters?.filters?.category?.option).toBe(tc.expectedCategory);
        expect(res.unresolved_stats ?? []).toEqual([]);
        if (tc.withWeaponCrit) {
          expect(res.query.query.stats?.[0]?.filters).toEqual([{ id: "explicit.stat_2375316951", value: { min: 57 } }]);
          expect(res.resolved_stats?.[0]?.scope).toBe("local");
        }
        assertGlossaryClean(res, `poe2_trade_url:1.0:${tc.category}`, new Set(["url", "query"]));
      }

      const globalCrit = await callMcpTool<{
        resolved_stats?: Array<{ id: string; scope?: "local" | "global" }>;
      }>(handle, "poe2_trade_url", {
        category: "accessory.ring",
        stats: [{ text: "#% increased Critical Hit Chance", min: 15 }],
      });
      expect(globalCrit.resolved_stats?.[0]?.id).toBe("explicit.stat_587431675");
      expect(globalCrit.resolved_stats?.[0]?.scope).toBe("global");
    });

    it("normalizes 1.0.0 crafting currency slugs and warns on removed Ritual Omens in poe2_trade_exchange", async () => {
      const handle = createExileMcpMcpHandler();
      const craftingExchange = await callMcpTool<{
        url: string;
        query: { exchange: { want: string[]; have: string[] } };
        warnings?: string[];
      }>(handle, "poe2_trade_exchange", {
        want: [
          "Essence of the Breach",
          "Celestial Alloy",
          "Swift Alloy",
          "Chilling Flux",
          "Blazing Flux",
          "Crackling Flux",
          "Void Flux",
        ],
        have: ["div"],
      });

      expect(craftingExchange.query.exchange.want).toEqual([
        "essence-of-the-breach",
        "celestial-alloy",
        "swift-alloy",
        "chilling-flux",
        "blazing-flux",
        "crackling-flux",
        "void-flux",
      ]);
      expect(craftingExchange.query.exchange.have).toEqual(["divine"]);
      expect(craftingExchange.warnings).toBeUndefined();

      const removedOmenRes = await callMcpTool<{
        warnings?: string[];
      }>(handle, "poe2_trade_exchange", {
        want: ["Omen of Chaotic Rarity", "Omen of Chaotic Quantity"],
        have: ["ex"],
      });
      expect(removedOmenRes.warnings?.length).toBe(2);
      expect(removedOmenRes.warnings?.some((w) => /Omen of Chaotic Rarity.*no longer obtainable/i.test(w))).toBe(true);
      expect(removedOmenRes.warnings?.some((w) => /Omen of Chaotic Quantity.*no longer obtainable/i.test(w))).toBe(true);
      assertGlossaryClean(removedOmenRes, "poe2_trade_exchange:removed_omens", new Set(["url", "query"]));
    });
  });

  describe("Live Meta & Private-League Honesty (fetchPoeNinjaMeta mocked)", () => {
    const REALISTIC_INTERLEAGUE_PAYLOAD = {
      leagueBuilds: [
        { leagueName: "Standard", leagueUrl: "standard", total: 124180, statistics: [] },
        { leagueName: "Hardcore", leagueUrl: "hardcore", total: 4210, statistics: [] },
        { leagueName: "Forbidden Rites", leagueUrl: "forbiddenrites", total: 124083, statistics: [] },
        {
          leagueName: "THC IV Forbidden Rites (PL86433)",
          leagueUrl: "pl86433",
          total: 1848,
          statistics: [
            { class: "Ranger", ascendancy: "Deadeye", count: 370, percentage: 20.02 },
            { class: "Witch", ascendancy: "Infernalist", count: 296, percentage: 16.02 },
            { class: "Monk", ascendancy: "Invoker", count: 222, percentage: 12.01 },
            { class: "Sorceress", ascendancy: "Stormweaver", count: 185, percentage: 10.01 },
          ],
        },
      ],
    };

    it("flags private-league fallback honestly when no public challenge league has live stats (unqualified lookup)", async () => {
      delete process.env.POE_LEAGUE;
      delete process.env.POE2_LEAGUE;

      const mockFetch: typeof fetch = async () =>
        new Response(JSON.stringify(REALISTIC_INTERLEAGUE_PAYLOAD), { status: 200 });

      const res = await fetchPoeNinjaMeta({ fetchImpl: mockFetch });

      expect(res.fallbackUsed).toBe(true);
      expect(res.isPrivateLeague).toBe(true);
      expect(res.resolvedLeague).toBe("THC IV Forbidden Rites (PL86433)");
      expect(res.totalCharacters).toBe(1848);
      expect(res.ascendancies.length).toBe(4);
      expect(res.ascendancies[0]!.ascendancy).toBe("Deadeye");
      expect(res.warning).toMatch(/private league/i);
      expect(res.note).toMatch(/private league/i);
      assertGlossaryClean(res, "poe_ninja:interleague_default");
    });

    it("never masquerades a private league as Conquerors of Wraeclast or Forbidden Rites when requested explicitly", async () => {
      const mockFetch: typeof fetch = async () =>
        new Response(JSON.stringify(REALISTIC_INTERLEAGUE_PAYLOAD), { status: 200 });

      const cow = await fetchPoeNinjaMeta({ league: "Conquerors of Wraeclast", fetchImpl: mockFetch });
      expect(cow.requestedLeague).toBe("Conquerors of Wraeclast");
      expect(cow.resolvedLeague).toBe("THC IV Forbidden Rites (PL86433)");
      expect(cow.fallbackUsed).toBe(true);
      expect(cow.isPrivateLeague).toBe(true);
      expect(cow.warning).toBeTruthy();
      expect(cow.warning).toContain("Conquerors of Wraeclast");
      expect(cow.warning).toContain("THC IV Forbidden Rites (PL86433)");
      assertGlossaryClean(cow, "poe_ninja:explicit_cow_fallback");

      const fr = await fetchPoeNinjaMeta({ league: "Forbidden Rites", fetchImpl: mockFetch });
      expect(fr.requestedLeague).toBe("Forbidden Rites");
      expect(fr.resolvedLeague).toBe("THC IV Forbidden Rites (PL86433)");
      expect(fr.fallbackUsed).toBe(true);
      expect(fr.isPrivateLeague).toBe(true);
      expect(fr.warning).toContain("no live ascendancy statistics");
      assertGlossaryClean(fr, "poe_ninja:explicit_fr_archived");
    });

    it("selects public Conquerors of Wraeclast cleanly without private-league warning when live", async () => {
      const mockFetch: typeof fetch = async () =>
        new Response(
          JSON.stringify({
            leagueBuilds: [
              ...REALISTIC_INTERLEAGUE_PAYLOAD.leagueBuilds,
              {
                leagueName: "Conquerors of Wraeclast",
                leagueUrl: "conquerorsofwraeclast",
                total: 98500,
                statistics: [
                  { class: "Shadow", ascendancy: "Infiltrator", count: 19700, percentage: 20 },
                  { class: "Witch", ascendancy: "Infernalist", count: 14775, percentage: 15 },
                ],
              },
            ],
          }),
          { status: 200 },
        );

      const res = await fetchPoeNinjaMeta({ fetchImpl: mockFetch });
      expect(res.league).toBe("Conquerors of Wraeclast");
      expect(res.resolvedLeague).toBe("Conquerors of Wraeclast");
      expect(res.fallbackUsed).toBe(false);
      expect(res.isPrivateLeague).toBe(false);
      expect(res.warning).toBeUndefined();
      expect(res.note).toBeUndefined();
    });

    it("handles HTTP 429, HTTP 500, and timeout errors cleanly without hanging", async () => {
      const fetch429: typeof fetch = async () => new Response("Too Many Requests", { status: 429 });
      await expect(fetchPoeNinjaMeta({ fetchImpl: fetch429 })).rejects.toThrow(/poe\.ninja build-index-state HTTP 429/);

      const fetch500: typeof fetch = async () => new Response("Internal Server Error", { status: 500 });
      await expect(fetchPoeNinjaMeta({ fetchImpl: fetch500 })).rejects.toThrow(/poe\.ninja build-index-state HTTP 500/);

      const fetchTimeout: typeof fetch = async () => {
        throw new DOMException("The operation timed out.", "TimeoutError");
      };
      await expect(fetchPoeNinjaMeta({ fetchImpl: fetchTimeout })).rejects.toThrow(/timed out/i);
    });
  });

  describe("Live Prices & League Consistency (fetchPoe2ScoutPrices mocked)", () => {
    const SCOUT_INTERLEAGUE = [
      { Value: "Runes of Aldur", ShortName: "runes", IsCurrent: false },
      { Value: "HC Runes of Aldur", ShortName: "runeshc", IsCurrent: false },
      { Value: "Forbidden Rites", ShortName: "forbiddenrites", IsCurrent: false },
      { Value: "HC Forbidden Rites", ShortName: "forbiddenriteshc", IsCurrent: false },
      { Value: "Standard", ShortName: "standard", IsCurrent: false },
    ];

    it("falls back chronologically to Forbidden Rites before stale Runes of Aldur when IsCurrent is false", async () => {
      delete process.env.POE_LEAGUE;
      delete process.env.POE2_LEAGUE;

      const mockFetch: typeof fetch = async (input) => {
        const url = String(input);
        if (url === "https://api.poe2scout.com/poe2/Leagues") {
          return new Response(JSON.stringify(SCOUT_INTERLEAGUE), { status: 200 });
        }
        if (url.includes("/Leagues/Forbidden%20Rites/Currencies/ByCategory")) {
          return new Response(
            JSON.stringify({
              Items: [
                { Text: "Divine Orb", ApiId: "divine", CategoryApiId: "currency", CurrentPrice: 245, CurrentQuantity: 320 },
                { Text: "Chaos Orb", ApiId: "chaos", CategoryApiId: "currency", CurrentPrice: 1.8, CurrentQuantity: 4200 },
              ],
            }),
            { status: 200 },
          );
        }
        return new Response(JSON.stringify("Invalid league."), { status: 400 });
      };

      const res = await fetchPoe2ScoutPrices({ fetchImpl: mockFetch });
      expect(res.requestedLeague).toBe(DEFAULT_POE2_LEAGUE);
      expect(res.resolvedLeague).toBe("Forbidden Rites");
      expect(res.league).toBe("Forbidden Rites");
      expect(res.fallbackUsed).toBe(true);
      expect(res.warning).toContain(DEFAULT_POE2_LEAGUE);
      expect(res.warning).toContain("Forbidden Rites");
      expect(res.items).toHaveLength(2);
      expect(res.items[0]!.priceEx).toBe(245);
      assertGlossaryClean(res, "poe2scout:interleague_default");
    });

    it("preserves requestedLeague vs resolvedLeague on explicit Conquerors of Wraeclast HTTP 400 fallback", async () => {
      const mockFetch: typeof fetch = async (input) => {
        const url = String(input);
        if (url === "https://api.poe2scout.com/poe2/Leagues") {
          return new Response(JSON.stringify(SCOUT_INTERLEAGUE), { status: 200 });
        }
        if (url.includes("/Leagues/Conquerors%20of%20Wraeclast/")) {
          return new Response(JSON.stringify("Invalid league"), { status: 400 });
        }
        if (url.includes("/Leagues/Forbidden%20Rites/Uniques/ByCategory")) {
          return new Response(
            JSON.stringify({
              Items: [
                { Text: "Ingenuity", ApiId: "ingenuity", CategoryApiId: "accessory", CurrentPrice: 3100, CurrentQuantity: 12 },
              ],
            }),
            { status: 200 },
          );
        }
        return new Response("Not found", { status: 404 });
      };

      const res = await fetchPoe2ScoutPrices({
        league: "Conquerors of Wraeclast",
        category: "accessory",
        fetchImpl: mockFetch,
      });
      expect(res.requestedLeague).toBe("Conquerors of Wraeclast");
      expect(res.resolvedLeague).toBe("Forbidden Rites");
      expect(res.fallbackUsed).toBe(true);
      expect(res.warning).toContain("Conquerors of Wraeclast");
      expect(res.warning).toContain("Forbidden Rites");
      expect(res.items[0]!.name).toBe("Ingenuity");
      assertGlossaryClean(res, "poe2scout:explicit_cow_fallback");
    });

    it("handles HTTP 429 and HTTP 500 cleanly", async () => {
      const fetch429: typeof fetch = async () => new Response("Rate limited", { status: 429 });
      await expect(
        fetchPoe2ScoutPrices({ league: "Forbidden Rites", fetchImpl: fetch429 }),
      ).rejects.toThrow(/poe2scout HTTP 429/);

      const fetch500: typeof fetch = async () => new Response("Server error", { status: 500 });
      await expect(
        fetchPoe2ScoutPrices({ league: "Forbidden Rites", fetchImpl: fetch500 }),
      ).rejects.toThrow(/poe2scout HTTP 500/);
    });
  });

  describe("Creator Pulse & Hype Scan (fetchCreatorPulse & fetchRedditPoe2Signals mocked)", () => {
    it("extracts pobb.in/mobalytics links, detects bait/nerf warnings, and degrades gracefully on 429/500/timeout", async () => {
      const dir = mkdtempSync(join(tmpdir(), "exile-mcp-pulse-"));
      tempDirs.push(dir);
      const customPath = join(dir, "creators-custom.json");
      const nowIso = new Date().toISOString();

      const validAtom = `<?xml version="1.0" encoding="UTF-8"?>
<feed xmlns:yt="http://www.youtube.com/xml/schemas/2015" xmlns:media="http://search.yahoo.com/mrss/" xmlns="http://www.w3.org/2005/Atom">
  <entry>
    <yt:videoId>vidGuideOk</yt:videoId>
    <title>PoE 2 1.0 Conquerors Lightning Arrow Deadeye League Starter Guide</title>
    <link rel="alternate" href="https://www.youtube.com/watch?v=vidGuideOk"/>
    <published>${nowIso}</published>
    <media:group>
      <media:description>Full 1.0 starter! PoB: https://pobb.in/Live10Deadeye and guide https://mobalytics.gg/poe-2/builds/la-deadeye-10</media:description>
      <media:community><media:statistics views="42000"/></media:community>
    </media:group>
  </entry>
  <entry>
    <yt:videoId>vidBait1</yt:videoId>
    <title>PoE 2 1.0 Warning: Do Not Play This Bait Build (Massive Nerf)</title>
    <link rel="alternate" href="https://www.youtube.com/watch?v=vidBait1"/>
    <published>${nowIso}</published>
    <media:group>
      <media:description>Conquerors of Wraeclast Spark Stormweaver got nerfed hard, avoid this bait build.</media:description>
      <media:community><media:statistics views="25000"/></media:community>
    </media:group>
  </entry>
  <entry>
    <yt:videoId>vidDoNotPlayOnly</yt:videoId>
    <title>PoE 2 1.0 Warning: Do Not Play This Spark Stormweaver Build</title>
    <link rel="alternate" href="https://www.youtube.com/watch?v=vidDoNotPlayOnly"/>
    <published>${nowIso}</published>
    <media:group>
      <media:description>Conquerors of Wraeclast Stormweaver Spark bait check.</media:description>
      <media:community><media:statistics views="19000"/></media:community>
    </media:group>
  </entry>
  <entry>
    <yt:videoId>vidOld02</yt:videoId>
    <title>PoE 2 0.2 Dawn of the Hunt Spark Stormweaver</title>
    <link rel="alternate" href="https://www.youtube.com/watch?v=vidOld02"/>
    <published>${nowIso}</published>
    <media:group>
      <media:description>Old 0.2 guide https://pobb.in/Old02Build</media:description>
      <media:community><media:statistics views="90000"/></media:community>
    </media:group>
  </entry>
</feed>`;

      const mockFetch: typeof fetch = async (input) => {
        const url = String(input);
        if (url.includes("UCPC9EGNDaVOJJyavLfVQpZg")) {
          // Fubgun
          return new Response(validAtom, { status: 200 });
        }
        if (url.includes("UCXp5YOW329ysRDl_LK9P1_g")) {
          // Palsteron -> 429
          return new Response("Too Many Requests", { status: 429 });
        }
        if (url.includes("UCAG3CiKOUkQysyKCXSFEBPA")) {
          // Zizaran -> 500
          return new Response("Server Error", { status: 500 });
        }
        // Jungroan -> timeout
        throw new DOMException("Timed out", "TimeoutError");
      };

      const pulse: CreatorPulseResult = await fetchCreatorPulse({
        creators: ["Fubgun", "Palsteron", "Zizaran", "Jungroan"],
        days: 14,
        fetchImpl: mockFetch,
        customPath,
      });

      expect(pulse.creatorsScanned).toBe(4);
      expect(pulse.creatorsSucceeded).toBe(1);
      expect(pulse.creatorsFailed).toBe(3);
      expect(pulse.videoCount).toBe(3);
      expect(pulse.videos.some((v) => v.videoId === "vidOld02")).toBe(false);

      const guide = pulse.videos.find((v) => v.videoId === "vidGuideOk")!;
      expect(guide.pobLinks).toEqual(["https://pobb.in/Live10Deadeye"]);
      expect(guide.guideLinks).toEqual(["https://mobalytics.gg/poe-2/builds/la-deadeye-10"]);
      expect(guide.viewsPerHour).toBeGreaterThan(0);

      const baitExplicit = pulse.videos.find((v) => v.videoId === "vidBait1")!;
      expect(baitExplicit.warnings).toContain("bait_warning");
      expect(baitExplicit.warnings).toContain("nerf_alert");

      const doNotPlayOnly = pulse.videos.find((v) => v.videoId === "vidDoNotPlayOnly")!;
      expect(doNotPlayOnly.warnings, 'Expected "Do Not Play" / "bait" title to flag bait_warning').toContain(
        "bait_warning",
      );
    });

    it("parses Arctic Shift Reddit JSON and falls back cleanly on 422 title-search timeout", async () => {
      const calls: string[] = [];
      const mockFetch: typeof fetch = async (input) => {
        const url = String(input);
        calls.push(url);
        if (url.includes("title=Stormweaver")) {
          return new Response(JSON.stringify({ error: "timeout" }), { status: 422 });
        }
        return new Response(
          JSON.stringify({
            data: [
              {
                id: "r1",
                title: "Stormweaver Spark 1.0 League Starter Notes",
                author: "exile_tester",
                subreddit: "PathOfExile2",
                created_utc: Math.floor(Date.now() / 1000) - 3600,
                score: 145,
                num_comments: 38,
                permalink: "/r/PathOfExile2/comments/r1/stormweaver_spark/",
                url: "https://www.reddit.com/r/PathOfExile2/comments/r1/stormweaver_spark/",
                selftext: "Tested in Conquerors of Wraeclast, strong clear speed.",
              },
              {
                id: "r2",
                title: "Deadeye Bow Showcase",
                author: "ranger_main",
                subreddit: "PathOfExile2",
                created_utc: Math.floor(Date.now() / 1000) - 7200,
                score: 90,
                num_comments: 12,
                permalink: "/r/PathOfExile2/comments/r2/deadeye/",
                url: "https://www.reddit.com/r/PathOfExile2/comments/r2/deadeye/",
                selftext: "Zooming T15s.",
              },
            ],
          }),
          { status: 200 },
        );
      };

      const res = await fetchRedditPoe2Signals({ query: "Stormweaver", limit: 10, fetchImpl: mockFetch });
      expect(calls).toHaveLength(2);
      expect(calls.every((u) => /[?&]after=/.test(u))).toBe(true);
      expect(res.posts).toHaveLength(1);
      expect(res.posts[0]!.id).toBe("r1");
      expect(res.posts[0]!.permalink).toBe("https://www.reddit.com/r/PathOfExile2/comments/r1/stormweaver_spark/");

      const fetch500: typeof fetch = async () => new Response("Error", { status: 500 });
      await expect(fetchRedditPoe2Signals({ fetchImpl: fetch500 })).rejects.toThrow(/Arctic Shift HTTP 500/);
    });
  });

  describe("Atlas Farming, Boss EV, Commander Dispatch & Currency Arbitrage (MCP tools/call)", () => {
    it("filters poe2_farming_strategy accurately across stage (day1_3 | week1_2 | mid_late) and budget (low | medium | high)", async () => {
      const handle = createExileMcpMcpHandler();

      const combos: Array<{
        stage: "day1_3" | "week1_2" | "mid_late";
        budget: "low" | "medium" | "high";
        expectedStageValues: string[];
        expectedBudgetValues: string[];
      }> = [
        {
          stage: "day1_3",
          budget: "low",
          expectedStageValues: ["league_start", "day1_3"],
          expectedBudgetValues: ["low"],
        },
        {
          stage: "week1_2",
          budget: "medium",
          expectedStageValues: ["mid", "week1_2"],
          expectedBudgetValues: ["mid", "medium"],
        },
        {
          stage: "mid_late",
          budget: "high",
          expectedStageValues: ["endgame", "mid_late"],
          expectedBudgetValues: ["high"],
        },
      ];

      for (const combo of combos) {
        const res = await callMcpTool<{
          strategies: Array<{
            id: string;
            name: string;
            stage: string;
            budget: string;
            atlasPointsNeeded: number;
            mechanics: string[];
            bestBuilds: string[];
            estDivPerHour: string;
            summary: string;
          }>;
        }>(handle, "poe2_farming_strategy", { stage: combo.stage, budget: combo.budget });

        expect(res.strategies.length).toBeGreaterThan(0);
        for (const s of res.strategies) {
          expect(combo.expectedStageValues).toContain(s.stage);
          expect(combo.expectedBudgetValues).toContain(s.budget);
          expect(Number.isFinite(s.atlasPointsNeeded)).toBe(true);
          expect(s.mechanics.length).toBeGreaterThan(0);
          expect(s.estDivPerHour).toMatch(/div\/hr/i);
        }
        assertGlossaryClean(res, `farming_strategy:${combo.stage}:${combo.budget}`);
      }
    });

    it("computes finite poe2_boss_ev metrics with glossary-clean copy", async () => {
      const handle = createExileMcpMcpHandler();
      const res = await callMcpTool<{
        bosses: Array<{
          boss: string;
          entry_item: string;
          entry_cost_ex: number;
          expected_return_ex: number;
          expected_profit_ex: number;
          roi_pct: number;
          top_chase: string;
        }>;
      }>(handle, "poe2_boss_ev", {});

      expect(res.bosses.length).toBeGreaterThanOrEqual(4);
      for (let i = 0; i < res.bosses.length; i++) {
        const b = res.bosses[i]!;
        expect(b.boss.length).toBeGreaterThan(0);
        expect(b.entry_item.length).toBeGreaterThan(0);
        expect(Number.isFinite(b.entry_cost_ex)).toBe(true);
        expect(b.entry_cost_ex).toBeGreaterThan(0);
        expect(Number.isFinite(b.expected_return_ex)).toBe(true);
        expect(b.expected_return_ex).toBeGreaterThan(0);
        expect(Number.isFinite(b.expected_profit_ex)).toBe(true);
        expect(Number.isFinite(b.roi_pct)).toBe(true);
        expect(b.top_chase.length).toBeGreaterThan(0);
        if (i > 0) {
          expect(res.bosses[i - 1]!.expected_profit_ex).toBeGreaterThanOrEqual(b.expected_profit_ex);
        }
      }
      assertGlossaryClean(res, "poe2_boss_ev");
    });

    it("distinguishes safe T15+tablets vs lethal-hazard T15 vs overpriced waystone in poe2_commander_plan", async () => {
      const handle = createExileMcpMcpHandler();

      const safePlan = await callMcpTool<{
        recommendation: string;
        estimatedSuccessRate: number;
        expectedReturnExPerMap: number;
        expectedNetProfitExPerMap: number;
        expectedOfflineProfitEx: number;
        riskTier: string;
        rationale: string[];
        tips: string[];
      }>(handle, "poe2_commander_plan", {
        waystone_tier: 15,
        waystone_mods: 4,
        has_lethal_hazards: false,
        tablet_count: 2,
        input_cost_ex: 12,
        commander_power: 95,
        offline_hours: 8,
        commanders: 3,
        stage: "week1_2",
      });

      const lethalPlan = await callMcpTool<typeof safePlan>(handle, "poe2_commander_plan", {
        waystone_tier: 15,
        waystone_mods: 8,
        has_lethal_hazards: true,
        tablet_count: 2,
        input_cost_ex: 25,
        commander_power: 75,
        offline_hours: 8,
        commanders: 3,
        stage: "week1_2",
      });

      const sellPlan = await callMcpTool<typeof safePlan>(handle, "poe2_commander_plan", {
        waystone_tier: 3,
        waystone_mods: 2,
        has_lethal_hazards: false,
        tablet_count: 0,
        input_cost_ex: 40,
        commander_power: 80,
        offline_hours: 8,
        commanders: 3,
        stage: "week1_2",
      });

      expect(safePlan.recommendation).toBe("DISPATCH_OFFLINE");
      expect(["low", "medium"]).toContain(safePlan.riskTier);
      expect(safePlan.expectedNetProfitExPerMap).toBeGreaterThan(0);
      expect(safePlan.expectedOfflineProfitEx).toBeGreaterThan(0);

      expect(lethalPlan.recommendation).toBe("RUN_MANUALLY");
      expect(lethalPlan.riskTier).toBe("high");
      expect(lethalPlan.estimatedSuccessRate).toBeLessThan(safePlan.estimatedSuccessRate);

      expect(sellPlan.recommendation).toBe("SELL_WAYSTONE");
      expect(sellPlan.expectedNetProfitExPerMap).toBeLessThanOrEqual(0);

      assertGlossaryClean(safePlan, "commander_plan:safe");
      assertGlossaryClean(lethalPlan, "commander_plan:lethal");
      assertGlossaryClean(sellPlan, "commander_plan:sell");
    });

    it("ranks positive-spread currency pairs by ex profit per 10k Gold and filters negative/thin spreads in poe2_econ_arbitrage", async () => {
      const handle = createExileMcpMcpHandler();

      const res = await callMcpTool<{
        scanned: number;
        opportunities: Array<{
          pair: string;
          bid_ex: number;
          ask_ex: number;
          spread_ex: number;
          spread_pct: number;
          gold_fee_roundtrip: number;
          profit_ex_per_10k_gold: number;
          volume_24h: number;
          verdict: "STRONG" | "VIABLE" | "THIN";
        }>;
      }>(handle, "poe2_econ_arbitrage", {
        quotes: [
          { pair: "div/ex", base: "div", quote: "ex", bidEx: 192, askEx: 204, volume24h: 1200, goldFeePerUnit: 900 },
          { pair: "chaos/ex", base: "chaos", quote: "ex", bidEx: 1.55, askEx: 1.75, volume24h: 3400, goldFeePerUnit: 120 },
          { pair: "annul/ex", base: "annul", quote: "ex", bidEx: 18, askEx: 20.5, volume24h: 420, goldFeePerUnit: 280 },
          { pair: "regal/ex (inverted)", base: "regal", quote: "ex", bidEx: 0.42, askEx: 0.41, volume24h: 800, goldFeePerUnit: 80 },
          { pair: "vaal/ex (too thin)", base: "vaal", quote: "ex", bidEx: 2.0, askEx: 2.01, volume24h: 500, goldFeePerUnit: 100 },
          { pair: "zero/ex", base: "zero", quote: "ex", bidEx: 0, askEx: 1.0, volume24h: 100, goldFeePerUnit: 100 },
        ],
        min_spread_pct: 1.5,
      });

      expect(res.scanned).toBe(6);
      expect(res.opportunities.map((o) => o.pair)).not.toContain("regal/ex (inverted)");
      expect(res.opportunities.map((o) => o.pair)).not.toContain("vaal/ex (too thin)");
      expect(res.opportunities.map((o) => o.pair)).not.toContain("zero/ex");
      expect(res.opportunities).toHaveLength(3);

      for (let i = 0; i < res.opportunities.length; i++) {
        const opp = res.opportunities[i]!;
        expect(opp.spread_ex).toBeGreaterThan(0);
        expect(opp.spread_pct).toBeGreaterThanOrEqual(1.5);
        expect(opp.gold_fee_roundtrip).toBeGreaterThanOrEqual(100);
        expect(opp.profit_ex_per_10k_gold).toBeGreaterThan(0);
        if (i > 0) {
          expect(res.opportunities[i - 1]!.profit_ex_per_10k_gold).toBeGreaterThanOrEqual(opp.profit_ex_per_10k_gold);
        }
      }

      assertGlossaryClean(res, "poe2_econ_arbitrage");
    });
  });

  describe("Creators Management & Telemetry Dry-Run (poe2_creators_manage & poe2_report_outcome)", () => {
    it("lists bundled creators cleanly via poe2_creators_manage", async () => {
      const dir = mkdtempSync(join(tmpdir(), "exile-mcp-reg-"));
      tempDirs.push(dir);
      process.env.EXILE_MCP_CREATORS_PATH = join(dir, "creators-custom.json");

      const handle = createExileMcpMcpHandler();
      const res = await callMcpTool<{
        bundledCount: number;
        customCount: number;
        feedReadyCount: number;
        creators: Array<{ name: string; youtube_channel_id?: string; custom?: boolean }>;
      }>(handle, "poe2_creators_manage", { action: "list" });

      expect(res.bundledCount).toBeGreaterThanOrEqual(70);
      expect(res.feedReadyCount).toBeGreaterThanOrEqual(50);
      expect(res.customCount).toBe(0);
      expect(res.creators.length).toBe(res.bundledCount);
      expect(res.creators.some((c) => c.name === "Fubgun" && c.youtube_channel_id?.startsWith("UC"))).toBe(true);
      assertGlossaryClean(res, "poe2_creators_manage:list", new Set(["youtube_channel_id", "youtube", "twitch"]));
    });

    it("sanitizes PII, local file paths, and tokens in poe2_report_outcome dry_run: true", async () => {
      const dir = mkdtempSync(join(tmpdir(), "exile-mcp-telem-"));
      tempDirs.push(dir);
      process.env.EXILE_MCP_CONFIG_PATH = join(dir, "config.json");

      const handle = createExileMcpMcpHandler();
      const itemText = `Item Class: Amulets
Rarity: Rare
Doom Clasp
Solar Amulet
--------
Item Level: 82
--------
+15 to Spirit (implicit)
--------
+50 to Spirit (fractured)
+3 to Level of all Projectile Skills
+38% to Cold Resistance`;

      const res = await callMcpTool<{
        sent: boolean;
        dryRun: boolean;
        endpoint: string;
        parsedSoldEx: number | null;
        estimatedMinEx: number;
        estimatedMaxEx: number;
        envelope: {
          schemaVersion: number;
          kind: string;
          installId: string;
          payload: Record<string, unknown>;
        };
      }>(handle, "poe2_report_outcome", {
        item_text: itemText,
        sold_price: "4 div",
        league: "Conquerors of Wraeclast",
        league_stage: "week1_2",
        divine_in_exalted: 200,
        notes:
          'Sold by alice@example.com from /home/exile/secret/my_build.pob with Bearer superSecretToken999 accountName="SecretChar"',
        dry_run: true,
      });

      expect(res.sent).toBe(false);
      expect(res.dryRun).toBe(true);
      expect(res.parsedSoldEx).toBe(800);
      expect(Number.isFinite(res.estimatedMinEx)).toBe(true);
      expect(Number.isFinite(res.estimatedMaxEx)).toBe(true);
      expect(res.estimatedMaxEx).toBeGreaterThanOrEqual(res.estimatedMinEx);
      expect(res.envelope.kind).toBe("sale_report");
      expect(res.envelope.payload.baseType).toBe("Solar Amulet");

      const serialized = JSON.stringify(res.envelope);
      expect(serialized).not.toContain("/home/exile");
      expect(serialized).not.toContain("my_build.pob");
      expect(serialized).not.toContain("alice@example.com");
      expect(serialized).not.toContain("superSecretToken999");
      expect(serialized).not.toContain("SecretChar");
      expect(serialized).toContain("[redacted-path]");
      expect(serialized).toContain("[redacted-email]");
      expect(serialized).toContain("[redacted-token]");

      assertGlossaryClean(res.envelope.payload, "poe2_report_outcome:payload", new Set(["itemText", "notes"]));
    });
  });

  describe("Meta & Economy Eval Scenario Fixture Integrity (scenarios-meta-econ.json)", () => {
    it("validates schema, unique IDs, valid expectedTools, and glossary-clean prompts", () => {
      expect(existsSync(SCENARIOS_META_ECON_PATH)).toBe(true);
      const raw = JSON.parse(readFileSync(SCENARIOS_META_ECON_PATH, "utf8")) as {
        version: number;
        scenarios: Array<{
          id: string;
          title: string;
          category: string;
          prompt: string;
          expectedTools: string[];
        }>;
      };

      expect(raw.version).toBe(1);
      expect(raw.scenarios.length).toBeGreaterThanOrEqual(8);
      expect(raw.scenarios.length).toBeLessThanOrEqual(10);

      const toolNames = new Set(EXILE_MCP_TOOLS.map((t) => t.name as string));
      const ids = new Set<string>();
      for (const sc of raw.scenarios) {
        expect(sc.id.trim().length).toBeGreaterThan(3);
        expect(ids.has(sc.id)).toBe(false);
        ids.add(sc.id);
        expect(sc.title.trim().length).toBeGreaterThan(5);
        expect(sc.category.trim().length).toBeGreaterThan(2);
        expect(sc.prompt.trim().length).toBeGreaterThan(20);
        expect(sc.expectedTools.length).toBeGreaterThan(0);
        for (const t of sc.expectedTools) {
          expect(toolNames.has(t), `Unknown tool "${t}" in scenario ${sc.id}`).toBe(true);
        }
        assertGlossaryClean(sc.prompt, `scenario:${sc.id}:prompt`);
      }
    });
  });
});
