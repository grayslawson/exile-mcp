import { afterEach, describe, expect, it } from "vitest";
import { checkPoe2Copy } from "../knowledge/glossary.js";
import { fetchPoe2ScoutPrices, fetchPoeNinjaMeta } from "../meta/fetchers.js";
import { buildTrade2SearchUrl, DEFAULT_POE2_LEAGUE } from "../trade/url.js";
import { DEFAULT_EX_PER_CHAOS } from "./divineRate.js";
import { planCommanderDispatch } from "./commanders.js";
import { pricePoe2Item } from "./pricing.js";
import {
  computeBossEv,
  POE2_FARMING_STRATEGIES,
  POE2_PINNACLE_BOSSES,
  rankFarmingStrategies,
} from "./strategies.js";

const origPoeLeague = process.env.POE_LEAGUE;
const origPoe2League = process.env.POE2_LEAGUE;

afterEach(() => {
  if (origPoeLeague === undefined) delete process.env.POE_LEAGUE;
  else process.env.POE_LEAGUE = origPoeLeague;
  if (origPoe2League === undefined) delete process.env.POE2_LEAGUE;
  else process.env.POE2_LEAGUE = origPoe2League;
});

const SCOUT_PRELAUNCH_LEAGUES = [
  { Value: "Runes of Aldur", ShortName: "runes", IsCurrent: false },
  { Value: "HC Runes of Aldur", ShortName: "runeshc", IsCurrent: false },
  { Value: "Forbidden Rites", ShortName: "forbiddenrites", IsCurrent: false },
  { Value: "HC Forbidden Rites", ShortName: "forbiddenriteshc", IsCurrent: false },
  { Value: "Dawn of the Hunt", ShortName: "hunt", IsCurrent: false },
  { Value: "Standard", ShortName: "standard", IsCurrent: false },
  { Value: "Hardcore", ShortName: "hardcore", IsCurrent: false },
];

function makeScoutMockFetch(leaguesPayload: Array<{ Value: string; ShortName?: string; IsCurrent?: boolean }>) {
  const validLeagues = new Set(leaguesPayload.map((l) => l.Value));
  const seenUrls: string[] = [];

  const mockFetch: typeof fetch = async (input) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
    seenUrls.push(url);

    if (url === "https://api.poe2scout.com/poe2/Leagues") {
      return new Response(JSON.stringify(leaguesPayload), { status: 200 });
    }
    const m = url.match(/\/poe2\/Leagues\/([^/]+)\/(Currencies|Uniques)\/ByCategory/);
    if (m) {
      const league = decodeURIComponent(m[1]!);
      if (!validLeagues.has(league)) {
        return new Response(JSON.stringify("Invalid league."), { status: 400 });
      }
      const price = league === "Forbidden Rites" ? 292.7 : league === "HC Forbidden Rites" ? 222 : 352.7;
      return new Response(
        JSON.stringify({
          Items: [{ Text: "Divine Orb", ApiId: "divine", CategoryApiId: "currency", CurrentPrice: price, CurrentQuantity: 150 }],
        }),
        { status: 200 },
      );
    }
    return new Response("Not found", { status: 404 });
  };

  return { mockFetch, seenUrls };
}

describe("cross-tool league consistency (poe2scout, poe.ninja, trade2, pricing)", () => {
  it("picks newest challenge league (Forbidden Rites, NOT stale Runes of Aldur) and warns when poe2scout has no IsCurrent league", async () => {
    delete process.env.POE_LEAGUE;
    delete process.env.POE2_LEAGUE;

    const { mockFetch } = makeScoutMockFetch(SCOUT_PRELAUNCH_LEAGUES);
    const res = await fetchPoe2ScoutPrices({ fetchImpl: mockFetch });

    expect(res.league).toBe("Forbidden Rites");
    expect(res.resolvedLeague).toBe("Forbidden Rites");
    expect(res.requestedLeague).toBe(DEFAULT_POE2_LEAGUE);
    expect(res.fallbackUsed).toBe(true);
    expect(res.warning).toContain(DEFAULT_POE2_LEAGUE);
    expect(res.warning).toContain("Forbidden Rites");
    expect(res.availableLeagues).toContain("Forbidden Rites");
    expect(res.items[0]?.priceEx).toBe(292.7);
    expect(checkPoe2Copy(res.warning!).ok).toBe(true);
  });

  it("gracefully falls back with requestedLeague vs resolvedLeague + warning when requested league returns HTTP 400 on poe2scout", async () => {
    const { mockFetch } = makeScoutMockFetch(SCOUT_PRELAUNCH_LEAGUES);

    const scRes = await fetchPoe2ScoutPrices({ league: "Conquerors of Wraeclast", fetchImpl: mockFetch });
    expect(scRes.requestedLeague).toBe("Conquerors of Wraeclast");
    expect(scRes.resolvedLeague).toBe("Forbidden Rites");
    expect(scRes.league).toBe("Forbidden Rites");
    expect(scRes.fallbackUsed).toBe(true);
    expect(scRes.warning).toContain("Conquerors of Wraeclast");
    expect(scRes.warning).toContain("Forbidden Rites");
    expect(checkPoe2Copy(scRes.warning!).ok).toBe(true);

    // Preserves HC mode on fallback
    const hcRes = await fetchPoe2ScoutPrices({ league: "HC Conquerors", fetchImpl: mockFetch });
    expect(hcRes.requestedLeague).toBe("HC Conquerors of Wraeclast");
    expect(hcRes.resolvedLeague).toBe("HC Forbidden Rites");
    expect(hcRes.fallbackUsed).toBe(true);
  });

  it("honors explicit league & fuzzy slug matching on poe2scout without fallback warning", async () => {
    const { mockFetch } = makeScoutMockFetch(SCOUT_PRELAUNCH_LEAGUES);

    const direct = await fetchPoe2ScoutPrices({ league: "forbiddenrites", fetchImpl: mockFetch });
    expect(direct.requestedLeague).toBe("Forbidden Rites");
    expect(direct.resolvedLeague).toBe("Forbidden Rites");
    expect(direct.fallbackUsed).toBe(false);
    expect(direct.warning).toBeUndefined();

    // When upstream marks Conquerors of Wraeclast as IsCurrent=true, auto-selects it cleanly
    const liveMock = makeScoutMockFetch([
      { Value: "Conquerors of Wraeclast", ShortName: "conquerors", IsCurrent: true },
      ...SCOUT_PRELAUNCH_LEAGUES,
    ]);
    const liveRes = await fetchPoe2ScoutPrices({ fetchImpl: liveMock.mockFetch });
    expect(liveRes.league).toBe("Conquerors of Wraeclast");
    expect(liveRes.fallbackUsed).toBe(false);
    expect(liveRes.warning).toBeUndefined();
  });

  it("does not silently match a private league as exact on poe.ninja and reports fallback warning clearly", async () => {
    const mockFetch: typeof fetch = async () =>
      new Response(
        JSON.stringify({
          leagueBuilds: [
            { leagueName: "Forbidden Rites", leagueUrl: "forbiddenrites", total: 124083, statistics: [] },
            {
              leagueName: "THC IV Forbidden Rites (PL86433)",
              leagueUrl: "pl86433",
              total: 1848,
              statistics: [{ class: "Ranger", ascendancy: "Deadeye", percentage: 20 }],
            },
          ],
        }),
        { status: 200 },
      );

    const res = await fetchPoeNinjaMeta({ league: "Forbidden Rites", fetchImpl: mockFetch });
    expect(res.requestedLeague).toBe("Forbidden Rites");
    expect(res.resolvedLeague).toBe("THC IV Forbidden Rites (PL86433)");
    expect(res.fallbackUsed).toBe(true);
    expect(res.warning).toContain("Forbidden Rites");
    expect(res.warning).toContain("no live ascendancy statistics");
    expect(checkPoe2Copy(res.warning!).ok).toBe(true);
  });

  it("keeps trade URL, item pricer, and env overrides aligned on the exact same resolved league", () => {
    process.env.POE2_LEAGUE = "Forbidden Rites";
    const sampleRing = `Item Class: Rings
Rarity: Rare
Doom Coil
Vitalic Ring
--------
Item Level: 82
--------
+82 to maximum Life
+38% to Fire Resistance
+22% to Chaos Resistance`;

    const pricedEnv = pricePoe2Item({ item_text: sampleRing });
    const tradeEnv = buildTrade2SearchUrl({ base_type: "Vitalic Ring" });
    expect(pricedEnv.league).toBe("Forbidden Rites");
    expect(tradeEnv.league).toBe("Forbidden Rites");
    expect(pricedEnv.tradeSearchUrl).toContain("Forbidden%20Rites");

    // Explicit league overrides env everywhere
    const pricedExplicit = pricePoe2Item({ item_text: sampleRing, league: "conquerors" });
    const tradeExplicit = buildTrade2SearchUrl({ base_type: "Vitalic Ring", league: "conquerors" });
    expect(pricedExplicit.league).toBe("Conquerors of Wraeclast");
    expect(tradeExplicit.league).toBe("Conquerors of Wraeclast");
    expect(pricedExplicit.tradeSearchUrl).toContain("Conquerors%20of%20Wraeclast");
  });

  it("returns provisional pre-launch provenance, caveat, 1.0.0 endgame tips, and glossary-clean copy from planCommanderDispatch", () => {
    const plan = planCommanderDispatch({
      waystoneTier: 15,
      waystoneMods: 4,
      hasLethalHazards: false,
      tabletCount: 0,
      inputCostEx: 10,
      commanderPower: 92,
      offlineHours: 8,
      commanders: 3,
      stage: "week1_2",
    });

    expect(plan.patch).toBe("1.0.0c");
    expect(plan.provenance).toBe("provisional_pre_launch_heuristic");
    expect(plan.caveat.length).toBeGreaterThan(20);
    expect(plan.caveat).toMatch(/provisional/i);
    expect(plan.caveat).toMatch(/1\.0(\.0)?/);

    const joinedTips = plan.tips.join(" ");
    expect(joinedTips).toContain("The Jade Isles");
    expect(joinedTips).toContain("The Matriarch Halls");
    expect(joinedTips).toMatch(/Castle/i);
    expect(joinedTips).toMatch(/Boss Fragments/i);
    expect(joinedTips).toMatch(/Waystone-chance/i);

    for (const text of [plan.caveat, ...plan.rationale, ...plan.tips]) {
      const check = checkPoe2Copy(text);
      expect(check.issues, `Glossary violation in: ${text}`).toEqual([]);
      expect(check.ok).toBe(true);
    }
  });

  it("reflects official PoE2 1.0.0 Endgame & League facts across rankFarmingStrategies with glossary-clean copy", () => {
    const all = rankFarmingStrategies();
    expect(all.strategies.length).toBeGreaterThanOrEqual(POE2_FARMING_STRATEGIES.length);

    // Stage and budget aliases remain backwards-compatible
    expect(rankFarmingStrategies({ stage: "day1_3", budget: "low" }).strategies.length).toBeGreaterThan(0);
    expect(rankFarmingStrategies({ stage: "week1_2", budget: "medium" }).strategies.length).toBeGreaterThan(0);
    expect(rankFarmingStrategies({ stage: "mid_late", budget: "high" }).strategies.length).toBeGreaterThan(0);

    const corpus = all.strategies
      .map((s) => [s.name, s.summary, ...s.mechanics, ...s.bestBuilds, ...s.requirements, ...s.tips].join(" "))
      .join("\n");

    expect(corpus).toContain("75");
    expect(corpus).toMatch(/3 Atlas Passive Points/i);
    expect(corpus).toMatch(/Expedition.*unaffected/i);
    expect(corpus).toContain("Ancient Crisis Fragment");
    expect(corpus).toMatch(/NOT Tablet Waystone-chance/i);
    expect(corpus).toContain("Doryani's Archaic Corruption");
    expect(corpus).toContain("13%");
    expect(corpus).toContain("Essence of the Breach");
    expect(corpus).toContain("Simulacrum Splinter");
    expect(corpus).toContain("Amanamu's Void");
    expect(corpus).toContain("Omen of Chaotic Rarity");
    expect(corpus).toContain("Omen of Chaotic Effectiveness");
    expect(corpus).toContain("3 Factions");
    expect(corpus).toContain("100+ Castles");
    expect(corpus).toContain("The Jade Isles");

    for (const s of all.strategies) {
      expect(s.requirements.length).toBeGreaterThan(0);
      expect(s.tips.length).toBeGreaterThan(0);
      for (const text of [s.name, s.summary, s.estDivPerHour, ...s.mechanics, ...s.bestBuilds, ...s.requirements, ...s.tips]) {
        const check = checkPoe2Copy(text);
        expect(check.issues, `Glossary violation in ${s.id}: ${text}`).toEqual([]);
        expect(check.ok).toBe(true);
      }
    }
  });

  it("removes Beetlebite from King in the Mists, uses The Adorned, and returns Boss EV provenance & caveat", () => {
    const king = POE2_PINNACLE_BOSSES.find((b) => b.id === "king_in_the_mists")!;
    expect(king).toBeDefined();
    expect(king.drops.some((d) => /beetlebite/i.test(d.item))).toBe(false);

    const trialmaster = POE2_PINNACLE_BOSSES.find((b) => b.id === "trialmaster")!;
    expect(trialmaster.drops.some((d) => d.item === "The Adorned")).toBe(true);
    expect(trialmaster.drops.some((d) => d.item === "Adorned")).toBe(false);

    // Regression: Vessel of Kulemak drops come from a 100-run community sample, not provisional estimates.
    const kulemak = POE2_PINNACLE_BOSSES.find((b) => b.id === "kulemak")!;
    expect(kulemak.entryItem).toBe("Kulemak's Invitation");
    expect(kulemak.provenance).toBe("community_sample_100_runs");
    expect(kulemak.sourceUrl).toBe("https://farmofexile.com/poe2/article/vessel-of-kulemak-empowered");
    const kulemakRates = Object.fromEntries(kulemak.drops.map((d) => [d.item, d.dropRate]));
    expect(kulemakRates).toMatchObject({
      "Ancient Jawbone": 0.36,
      "Ancient Rib": 0.35,
      "Ancient Collarbone": 0.29,
      "Divine Orb": 0.16,
      "Darkness Enthroned": 0.59,
      "The Unborn Lich": 0.38,
      "Undying Hate": 0.03,
      "Tecrod's Revenge": 0.07,
    });
    expect(kulemak.drops.some((d) => /Grip of Kulemak/i.test(d.item))).toBe(false);

    const ev = computeBossEv();
    const kulemakRow = ev.bosses.find((b) => b.boss === kulemak.name);
    expect(kulemakRow?.provenance).toBe("community_sample_100_runs");
    expect(kulemakRow?.source_url).toBe(kulemak.sourceUrl);
    expect(ev.bosses.find((b) => b.boss === "The Trialmaster (Trial of Chaos)")?.provenance).toBe(
      "provisional_pre_launch_estimates",
    );
    expect(ev.patch).toBe("1.0.0");
    expect(ev.provenance).toBe("mixed_community_sample_and_provisional");
    expect(ev.provenance_by_boss.kulemak).toBe("community_sample_100_runs");
    expect(
      Object.entries(ev.provenance_by_boss).filter(([, p]) => p === "provisional_pre_launch_estimates").length,
    ).toBeGreaterThan(0);
    expect(kulemakRow?.prices_as_of).toBe("2026-12-22");
    // Chaos-only Kulemak drops and entry item are priced from the dated snapshot instead of staying at 0 ex.
    expect(kulemak.defaultEntryEx).toBeGreaterThan(132);
    expect(kulemak.pricesAsOf).toBe("2026-12-22");
    for (const d of kulemak.drops) {
      expect(d.defaultPriceEx, `${d.item} default price`).toBeGreaterThan(0);
    }
    const chaosDrop = kulemak.drops.find((d) => d.item === "Tecrod's Revenge")!;
    expect(chaosDrop.chaosPrice).toBe(3.07);
    expect(chaosDrop.defaultPriceEx).toBeCloseTo(3.07 * DEFAULT_EX_PER_CHAOS, 1);
    expect(ev.caveat.length).toBeGreaterThan(20);
    expect(ev.caveat).toMatch(/provisional/i);
    expect(ev.bosses.some((b) => b.top_chase.includes("The Adorned"))).toBe(true);

    expect(checkPoe2Copy(ev.caveat).issues).toEqual([]);
    for (const b of ev.bosses) {
      for (const text of [b.boss, b.entry_item, b.top_chase]) {
        expect(checkPoe2Copy(text).issues, `Glossary violation in boss EV: ${text}`).toEqual([]);
      }
    }
  });

  it("warns on Conquerors of Wraeclast fallback and treats standalone SSF/HC SSF as permanent leagues on poe.ninja", async () => {
    delete process.env.POE_LEAGUE;
    delete process.env.POE2_LEAGUE;

    const mockFetch: typeof fetch = async () =>
      new Response(
        JSON.stringify({
          leagueBuilds: [
            {
              leagueName: "SSF",
              leagueUrl: "ssf",
              total: 50000,
              statistics: [{ class: "Witch", ascendancy: "Infernalist", count: 10000, percentage: 20 }],
            },
            {
              leagueName: "Hardcore SSF",
              leagueUrl: "hcssf",
              total: 40000,
              statistics: [{ class: "Warrior", ascendancy: "Titan", count: 8000, percentage: 20 }],
            },
            {
              leagueName: "HC SSF",
              leagueUrl: "hcssf2",
              total: 30000,
              statistics: [{ class: "Monk", ascendancy: "Invoker", count: 6000, percentage: 20 }],
            },
            {
              leagueName: "Forbidden Rites",
              leagueUrl: "forbiddenrites",
              total: 12000,
              statistics: [{ class: "Ranger", ascendancy: "Deadeye", count: 3000, percentage: 25 }],
            },
          ],
        }),
        { status: 200 },
      );

    const res = await fetchPoeNinjaMeta({ fetchImpl: mockFetch });
    expect(res.resolvedLeague).toBe("Forbidden Rites");
    expect(res.fallbackUsed).toBe(true);
    expect(res.warning).toContain(DEFAULT_POE2_LEAGUE);
    expect(res.warning).toMatch(/does not yet have live ladder stats/i);
    expect(checkPoe2Copy(res.warning!).issues).toEqual([]);
  });
});
