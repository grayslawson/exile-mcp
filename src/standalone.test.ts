import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  adviseMidCraft,
  buildTrade2ExchangeUrl,
  buildTrade2SearchUrl,
  checkPoe2Copy,
  compilePoe2Regex,
  computeAscendancyTrend,
  computeCraftOdds,
  computeDistribution,
  computeMetaOverview,
  computeModComboLift,
  computeParetoFrontier,
  computePassiveHeatmap,
  DEFAULT_BUDGET_TIERS,
  diffCharacters,
  fetchPobImportCode,
  fetchPobbinCode,
  fetchPoe2ScoutPrices,
  fetchPoeNinjaMeta,
  fetchRedditPoe2Signals,
  filterCharacters,
  listBundledModPoolClasses,
  planBudgetTiers,
  POE2_GLOSSARY_RULES,
  resolveBundledModPool,
  runExileMcpEval,
  scanTranscriptDir,
  solveJointUpgrades,
  type LadderChar,
} from "./index.js";
import { parseCliArgs } from "./mcp/cli.js";

describe("exile-mcp standalone suite", () => {
  it("resolves bundled PoE2 1.0 mod pools for bases, classes, and singular fallbacks", () => {
    const classes = listBundledModPoolClasses();
    expect(classes.length).toBeGreaterThan(80);
    expect(classes).toContain("Rings");
    expect(classes).toContain("Wands");
    expect(classes).toContain("Bows");

    const ring = resolveBundledModPool("Breach Ring");
    expect(ring?.itemClass).toBe("Rings");
    expect(ring?.tiers.length).toBeGreaterThan(100);

    const wand = resolveBundledModPool("Siphoning Wand");
    expect(wand?.itemClass).toBe("Wands");

    const bow = resolveBundledModPool("Warmonger Bow");
    expect(bow?.itemClass).toBe("Bows");

    const boots = resolveBundledModPool("Boots");
    expect(boots?.itemClass).toBe("Boots (BASE)");

    const amulets = resolveBundledModPool("Amulets");
    expect(amulets?.itemClass).toBe("Amulets");

    const crossbow = resolveBundledModPool("Crossbow");
    expect(crossbow?.itemClass).toBe("Crossbows");

    // Works directly with crafting odds and mid-craft advisor
    const lifeOdds = computeCraftOdds({ pool: ring!, ilvl: 82, target: "maximum Life", lever: "exalt" });
    expect(lifeOdds.hitProbability).toBeGreaterThan(0);

    const mid = adviseMidCraft({
      item_text: "Item Class: Rings\nRarity: Rare\nStorm Loop\nBreach Ring\n--------\nItem Level: 82\n--------\n+87 to maximum Life",
      pool: ring!,
      targets: ["maximum Life", "Fire Resistance"],
    });
    expect(mid.matched_targets).toEqual(["maximum Life"]);
    expect(mid.open_prefixes).toBe(2);
  });

  it("computes pure meta analytics (filtering, trends, overview, distributions, heatmaps, mod lift, diffs)", () => {
    const chars: LadderChar[] = [
      {
        league: "Conquerors of Wraeclast",
        account: "acc1",
        name: "SparkOne",
        className: "Sorceress",
        ascendancy: "Stormweaver",
        level: 95,
        mainSkill: "Spark",
        supports: ["Spell Echo", "Arcane Tempo"],
        keystones: ["Eldritch Battery"],
        dps: 1_200_000,
        ehp: 45_000,
        life: 1600,
        es: 4500,
        moveSpeed: 30,
        spirit: 120,
        uniques: ["Dream Fragments"],
        rareBases: [{ slot: "Wand", base: "Siphoning Wand" }],
        modsBySlot: { Wand: ["+4 to Level of all Spell Skills", "+# increased Spell Damage", "+# increased Cast Speed"] },
        passiveNodes: [101, 202, 303],
      },
      {
        league: "Conquerors of Wraeclast",
        account: "acc2",
        name: "SparkTwo",
        className: "Sorceress",
        ascendancy: "Stormweaver",
        level: 97,
        mainSkill: "Spark",
        supports: ["Spell Echo", "Controlled Destruction"],
        keystones: ["Eldritch Battery", "Mind Over Matter"],
        dps: 2_100_000,
        ehp: 58_000,
        life: 1400,
        es: 6200,
        moveSpeed: 35,
        spirit: 150,
        uniques: ["Dream Fragments", "Ingenuity"],
        rareBases: [{ slot: "Wand", base: "Siphoning Wand" }],
        modsBySlot: { Wand: ["+4 to Level of all Spell Skills", "+# increased Spell Damage"] },
        passiveNodes: [101, 202, 404],
      },
      {
        league: "Conquerors of Wraeclast",
        account: "acc3",
        name: "DeadeyeLA",
        className: "Ranger",
        ascendancy: "Deadeye",
        level: 94,
        mainSkill: "Lightning Arrow",
        supports: ["Martial Tempo"],
        keystones: ["Acrobatics"],
        dps: 950_000,
        ehp: 32_000,
        life: 2400,
        es: 0,
        moveSpeed: 40,
        spirit: 120,
        uniques: ["Headhunter"],
        rareBases: [{ slot: "Weapon", base: "Warmonger Bow" }],
        modsBySlot: { Weapon: ["+#% increased Physical Damage"] },
        passiveNodes: [505, 606],
      },
    ];

    const filtered = filterCharacters(chars, { ascendancy: "Stormweaver, !Deadeye", minLevel: 95 });
    expect(filtered).toHaveLength(2);

    const overview = computeMetaOverview(chars, [
      { ascendancy: "Stormweaver", className: "Sorceress", characterCount: 200, totalCharacters: 500, share: 0.4 },
      { ascendancy: "Deadeye", className: "Ranger", characterCount: 150, totalCharacters: 500, share: 0.3 },
    ]);
    expect(overview.ascendancies[0]?.name).toBe("Stormweaver");
    expect(overview.skills[0]?.name).toBe("Spark");

    const trend = computeAscendancyTrend(
      [{ ascendancy: "Stormweaver", characterCount: 200, totalCharacters: 500, share: 0.4 }],
      [{ ascendancy: "Stormweaver", characterCount: 125, totalCharacters: 500, share: 0.25 }],
    );
    expect(trend.risers[0]?.deltaPct).toBe(15);

    const dist = computeDistribution(chars, "dps", { playerValue: 1_500_000 });
    expect(dist.sampleSize).toBe(3);
    expect(dist.playerPercentile).toBeCloseTo(66.7, 1);

    const heatmap = computePassiveHeatmap(chars);
    expect(heatmap.nodes[0]?.nodeId).toBe(101);
    expect(heatmap.nodes[0]?.count).toBe(2);

    const combos = computeModComboLift(chars, "Wand", { minCount: 2 });
    expect(combos.combos[0]?.modA).toContain("Spell");

    const diff = diffCharacters(chars[0]!, chars[1]!);
    expect(diff.deltas.dps).toBe(900_000);
    expect(diff.uniquesOnlyInB).toEqual(["Ingenuity"]);
    expect(diff.passiveNodesAdded).toBe(1);
    expect(diff.passiveNodesRemoved).toBe(1);
  });

  it("fetches poe.ninja, poe2scout, pobb.in (never /raw), and Arctic Shift with honest User-Agent", async () => {
    const seenUrls: string[] = [];
    const seenAgents: string[] = [];

    const mockFetch: typeof fetch = async (input, init) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
      seenUrls.push(url);
      const headers = new Headers(init?.headers);
      seenAgents.push(headers.get("user-agent") ?? "");

      if (url.includes("build-index-state")) {
        return new Response(
          JSON.stringify({
            leagueBuilds: [
              {
                leagueName: "Conquerors of Wraeclast",
                total: 1000,
                statistics: [
                  { class: "Sorceress", ascendancy: "Stormweaver", count: 350 },
                  { class: "Ranger", ascendancy: "Deadeye", count: 250 },
                  { class: "Monk", ascendancy: "Invoker", count: 200 },
                  { class: "Warrior", ascendancy: "Titan", count: 200 },
                ],
              },
            ],
          }),
          { status: 200 },
        );
      }
      if (url.includes("api.poe2scout.com/poe2/Leagues/") && url.includes("/Currencies/ByCategory")) {
        return new Response(
          JSON.stringify({
            Items: [
              { Text: "Divine Orb", ApiId: "divine", CategoryApiId: "currency", CurrentPrice: 185.5, CurrentQuantity: 420 },
              { Text: "Orb of Annulment", ApiId: "annul", CategoryApiId: "currency", CurrentPrice: 34, CurrentQuantity: 90 },
            ],
          }),
          { status: 200 },
        );
      }
      if (url === "https://pobb.in/AbC123") {
        return new Response(
          '<html><body><textarea readonly>eNrtW1tv2zYU_isE</textarea></body></html>',
          { status: 200 },
        );
      }
      if (url === "https://api.pob.codes/9PHaM1zxukl/raw") {
        return new Response("eNrtW1tv2zYU_pobcodesRawCode", { status: 200 });
      }
      if (url.includes("arctic-shift.photon-reddit.com")) {
        return new Response(
          JSON.stringify({
            data: [
              {
                id: "p1",
                title: "Siphoning Wand crafting guide",
                author: "exile_dev",
                subreddit: "PathOfExile2",
                created_utc: 1765000000,
                score: 142,
                num_comments: 28,
                permalink: "/r/PathOfExile2/comments/p1/siphoning_wand/",
                url: "https://reddit.com/r/PathOfExile2/comments/p1/",
                selftext: "Step 1: grab an ilvl 82 Siphoning Wand.",
              },
            ],
          }),
          { status: 200 },
        );
      }
      return new Response("Not found", { status: 404 });
    };

    const ninja = await fetchPoeNinjaMeta({ fetchImpl: mockFetch });
    expect(ninja.league).toBe("Conquerors of Wraeclast");
    expect(ninja.ascendancies[0]?.ascendancy).toBe("Stormweaver");
    expect(ninja.ascendancies[0]?.share).toBeCloseTo(0.35, 3);

    const scout = await fetchPoe2ScoutPrices({ league: "Conquerors of Wraeclast", fetchImpl: mockFetch });
    expect(scout.items[0]).toMatchObject({ name: "Divine Orb", priceEx: 185.5 });

    const pob = await fetchPobbinCode("https://pobb.in/AbC123/raw", { fetchImpl: mockFetch });
    expect(pob.url).toBe("https://pobb.in/AbC123");
    expect(pob.code).toBe("eNrtW1tv2zYU_isE");
    expect(seenUrls.some((u) => u.endsWith("/raw"))).toBe(false);

    const pobCodes = await fetchPobImportCode("https://pob.codes/b/9PHaM1zxukl?source=random-list", {
      fetchImpl: mockFetch,
    });
    expect(pobCodes.url).toBe("https://pob.codes/b/9PHaM1zxukl");
    expect(pobCodes.code).toBe("eNrtW1tv2zYU_pobcodesRawCode");

    const reddit = await fetchRedditPoe2Signals({ query: "Siphoning Wand", fetchImpl: mockFetch });
    expect(reddit.posts).toHaveLength(1);
    expect(reddit.posts[0]?.title).toContain("Siphoning Wand");
    expect(seenUrls.some((u) => u.includes("arctic-shift") && u.includes("title="))).toBe(true);
    expect(seenUrls.some((u) => u.includes("arctic-shift") && /[?&]q=/.test(u))).toBe(false);

    expect(seenAgents.every((ua) => ua.includes("exile-mcp/"))).toBe(true);
  });

  it("scans local transcripts for co-occurrence while excluding Shadow/skill traps from bait warnings", () => {
    const dir = mkdtempSync(join(tmpdir(), "exile-mcp-transcripts-"));
    try {
      writeFileSync(
        join(dir, "2026-12-08-shadow-trap.txt"),
        [
          "Title: Infiltrator Freezing Trap League Starter Guide 1.0",
          "Channel: Fubgun",
          "Date: 2026-12-08",
          "URL: https://youtube.com/watch?v=shadow1",
          "",
          "Freezing Trap on Infiltrator feels amazing on a Siphoning Wand or Dagger with Dream Fragments.",
        ].join("\n"),
      );
      writeFileSync(
        join(dir, "2026-12-08-bait-warning.txt"),
        [
          "Title: Avoid This Bait Build — Do Not Play Comet Chronomancer",
          "Channel: Zizaran",
          "Date: 2026-12-08",
          "URL: https://youtube.com/watch?v=warn1",
          "",
          "Comet Chronomancer is a noob trap right now.",
        ].join("\n"),
      );

      const summary = scanTranscriptDir(dir, { now: Date.parse("2026-12-10T00:00:00Z"), days: 14 });
      expect(summary.transcriptCount).toBe(2);

      const shadowFile = summary.recentTranscripts.find((t) => t.filename === "2026-12-08-shadow-trap.txt");
      expect(shadowFile?.isWarning).toBe(false);
      expect(shadowFile?.ascendancies).toContain("Infiltrator");
      expect(shadowFile?.skills).toContain("Freezing Trap");

      const warnFile = summary.recentTranscripts.find((t) => t.filename === "2026-12-08-bait-warning.txt");
      expect(warnFile?.isWarning).toBe(true);

      const co = summary.cooccurrences.find((c) => c.ascendancy === "Infiltrator" && c.skill === "Freezing Trap");
      expect(co?.creators).toEqual(["Fubgun"]);
      expect(co?.warnings).toBe(0);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("builds deterministic Trade2 search and exchange URLs", () => {
    const search = buildTrade2SearchUrl(
      {
        base_type: "Warmonger Bow",
        min_ilvl: 82,
        min_dps: 500,
        min_sockets: 2,
        stats: [{ id: "pseudo.pseudo_total_elemental_resistance", min: 60 }],
        any_stats: ["explicit.stat_life", "explicit.stat_es"],
        min_any_match: 1,
        weighted_stats: { "explicit.stat_crit": 2 },
        min_weighted_sum: 30,
        exclude_stats: ["explicit.stat_thorns"],
        max_price: "3 div",
      },
      "Conquerors",
    );
    expect(search.league).toBe("Conquerors of Wraeclast");
    expect(search.url).toContain("Conquerors%20of%20Wraeclast");
    expect(search.url).toContain("gem_sockets");
    expect(search.filters).toContain("<= 3 div");

    const exch = buildTrade2ExchangeUrl({ want: ["div"], have: ["ex"], min_stock: 15 }, "Conquerors");
    expect(exch.league).toBe("Conquerors of Wraeclast");
    expect(exch.url).toContain("/trade2/exchange/poe2/");
    expect(exch.filters).toContain("Min stock: 15");
  });

  it("solves multi-slot joint upgrades, Pareto frontier, and 4-tier budget roadmaps", () => {
    expect(DEFAULT_BUDGET_TIERS).toHaveLength(4);
    const baseline = { fireRes: 65, coldRes: 70, lightningRes: 60, chaosRes: 0, dps: 200_000, ehp: 25_000 };
    const candidates = [
      { id: "r1", slot: "Ring 1", label: "DPS Ring (-10 Fire)", source: "trade" as const, costDiv: 1.2, deltaDpsPct: 22, deltaEhpPct: 0, deltaFireRes: -10 },
      { id: "b1", slot: "Boots", label: "Tri-Res Boots", source: "trade" as const, costDiv: 0.8, deltaDpsPct: 3, deltaEhpPct: 12, deltaFireRes: 25, deltaColdRes: 15, deltaLightningRes: 25 },
      { id: "g1", slot: "Gloves", label: "Cheap Life Gloves", source: "trade" as const, costDiv: 0.3, deltaDpsPct: 4, deltaEhpPct: 6, deltaFireRes: 10, deltaColdRes: 5, deltaLightningRes: 15 },
    ];

    const solved = solveJointUpgrades(baseline, candidates, { maxBudgetDiv: 3, eleCap: 75 });
    expect(solved[0]?.capsFixed).toBe(true);
    expect(solved[0]?.candidates.map((c) => c.id)).toContain("r1");
    expect(solved[0]?.candidates.map((c) => c.id)).toContain("b1");

    const frontier = computeParetoFrontier(solved, 75);
    expect(frontier.length).toBeGreaterThanOrEqual(1);
    expect(frontier.every((b) => b.paretoOptimal)).toBe(true);

    const tiers = planBudgetTiers(baseline, candidates);
    expect(tiers).toHaveLength(4);
    expect(tiers.map((t) => t.id)).toEqual(["quick", "early", "pinnacle", "endgame"]);
  });

  it("enforces PoE2 player-natural glossary copy rules", () => {
    expect(POE2_GLOSSARY_RULES.length).toBeGreaterThanOrEqual(6);

    const bad = checkPoe2Copy(
      "The item fell against the Divine while Divine prices spiked; paid 5 Exalted and used exaltation on it.",
    );
    expect(bad.ok).toBe(false);
    expect(bad.issues.map((i) => i.rule)).toEqual(
      expect.arrayContaining(["against-the-currency", "currency-price", "unit-divine", "bare-exaltation"]),
    );

    const good = checkPoe2Copy(
      "Fell 30% in div terms; the div price is 180 ex. Use an Exalted Orb or Omen of Sinistral Exaltation to slam the prefix.",
    );
    expect(good.ok).toBe(true);
    expect(good.issues).toEqual([]);
  });

  it("passes all 31 built-in conformance checks in runExileMcpEval()", () => {
    const report = runExileMcpEval();
    expect(report.total).toBe(31);
    expect(report.failed).toBe(0);
    expect(report.passed).toBe(31);
    expect(report.results.every((r) => r.pass)).toBe(true);
  });

  it("does not swallow positional args after boolean CLI flags in parseCliArgs", () => {
    const craft = parseCliArgs(["craft", "next", "--ssf", "@item.txt"]);
    expect(craft.flags.get("ssf")).toBe(true);
    expect(craft.positionals).toEqual(["craft", "next", "@item.txt"]);

    const guides = parseCliArgs(["guides", "search", "--offline", "--pob-only", "Spark"]);
    expect(guides.flags.get("offline")).toBe(true);
    expect(guides.flags.get("pob-only")).toBe(true);
    expect(guides.positionals).toEqual(["guides", "search", "Spark"]);

    const builds = parseCliArgs(["builds", "import", "--no-save", "--dry-run", "build.zip"]);
    expect(builds.flags.get("no-save")).toBe(true);
    expect(builds.flags.get("dry-run")).toBe(true);
    expect(builds.positionals).toEqual(["builds", "import", "build.zip"]);

    const valueFlag = parseCliArgs(["craft", "odds", "--base", "Breach Ring", "--essences", "Rings"]);
    expect(valueFlag.flags.get("base")).toBe("Breach Ring");
    expect(valueFlag.flags.get("essences")).toBe(true);
    expect(valueFlag.positionals).toEqual(["craft", "odds", "Rings"]);
  });

  it("compiles exact Waystone numeric threshold regexes matching explicit mods and headers", () => {
    const res = compilePoe2Regex({
      domain: "waystone",
      avoid_hazards: true,
      archetypes: ["es_ci"],
      max_chars: 250,
      min_pack_size: 25,
      min_item_rarity: 60,
    });
    expect(res.omitted_clauses).toEqual([]);
    const packClause = res.clauses.find((c) => c.label === "Pack Size >= 25%");
    const rarityClause = res.clauses.find((c) => c.label === "Item Rarity >= 60%");
    expect(packClause).toBeDefined();
    expect(rarityClause).toBeDefined();

    const packRe = new RegExp(packClause!.formatted.slice(1, -1), "i");
    expect(packRe.test("25% increased Monster Pack Size")).toBe(true);
    expect(packRe.test("210% increased Monster Pack Size")).toBe(true);
    expect(packRe.test("Monster Pack Size: +25%")).toBe(true);
    expect(packRe.test("24% increased Monster Pack Size")).toBe(false);
    expect(packRe.test("20% increased Monster Pack Size")).toBe(false);

    const rarityRe = new RegExp(rarityClause!.formatted.slice(1, -1), "i");
    expect(rarityRe.test("60% increased Rarity of Items found in this Area")).toBe(true);
    expect(rarityRe.test("120% increased Rarity of Items found in this Area")).toBe(true);
    expect(rarityRe.test("Item Rarity: +60%")).toBe(true);
    expect(rarityRe.test("59% increased Rarity of Items found in this Area")).toBe(false);

    const waystoneRes = compilePoe2Regex({
      domain: "waystone",
      avoid_hazards: false,
      max_chars: 250,
      min_waystone_drop: 150,
    });
    const dropClause = waystoneRes.clauses.find((c) => c.label === "Waystone Drop >= 150%");
    expect(dropClause).toBeDefined();
    const dropRe = new RegExp(dropClause!.formatted.slice(1, -1), "i");
    expect(dropRe.test("150% increased Waystones found in this Area")).toBe(true);
    expect(dropRe.test("250% increased Waystones found in this Area")).toBe(true);
    expect(dropRe.test("1050% increased Waystones found in this Area")).toBe(true);
    expect(dropRe.test("Waystone Drop Chance: +150%")).toBe(true);
    expect(dropRe.test("149% increased Waystones found in this Area")).toBe(false);
    expect(dropRe.test("100% increased Waystones found in this Area")).toBe(false);
  });
});
