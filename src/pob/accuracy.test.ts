/** Regressions from a real level 92 cold Ice Shot Deadeye whose PoB file has every quest reward unticked. */
import { readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { resolve } from "node:path";
import { afterAll, afterEach, describe, expect, it, vi } from "vitest";
import { clearTrade2SearchCache, resetTrade2RateLimitState, searchTrade2, type Trade2SearchItem } from "../trade/search.js";
import { resolveEngine, runWhatIf, shutdownEngine } from "./engine.js";
import { parsePobBuild } from "./parser.js";
import { withCampaignQuestRewards } from "./quests.js";
import { pobItemText, simulateUpgradeEfficiency } from "./simulator.js";
import { solveSpiritKnapsack } from "./spirit.js";
import { rankSupportGems, rankSupportGemsWithEngine } from "./supports.js";

const XML = readFileSync(resolve(process.cwd(), "src/eval/fixtures/pobs/deadeye-ice-shot-cold-lvl92.xml"), "utf8");
const NO_ENGINE = { EXILE_MCP_POB_SRC: resolve(tmpdir(), "no-pob-here") };
const HAS_ENGINE = resolveEngine().mode !== "none";
const MISFITS = /combo|searing flame|combustion|immolate|scouring flame|sin's lament|elemental focus|ngamahu|solerai|innocence/i;

afterAll(() => shutdownEngine());

describe("campaign quest rewards", () => {
  it("counts the unticked Spirit and resist rewards for an endgame character", () => {
    const build = parsePobBuild(XML);
    expect(build.stats).toMatchObject({ Spirit: 151, SpiritUnreserved: 6, FireResist: 75, ColdResist: 34, LightningResist: 74 });
    expect(build.questRewardNote).toContain("+100 Spirit");
    expect(parsePobBuild(XML, { assumeQuestRewards: false }).stats).toMatchObject({ Spirit: 51, ColdResist: 24 });
    expect(parsePobBuild(XML.replace('level="92"', 'level="30"')).stats.Spirit).toBe(51);
    expect(withCampaignQuestRewards(XML)).not.toMatch(/name="quest/);
  });

  // PoB 0.27+ moved these rewards onto the tree; older PoB reads the Config ticks. Either way an endgame build gets them.
  it.skipIf(!HAS_ENGINE)("gives the engine the campaign Spirit rewards", { timeout: 120_000 }, async () => {
    const on = (await runWhatIf(XML, [])).before.stats;
    const off = (await runWhatIf(XML, [], { assumeQuestRewards: false })).before.stats;
    expect(on.Spirit).toBeGreaterThanOrEqual((off.Spirit ?? 0) + 100);
  });

  it("reports the real Spirit total and lets the caller override it", () => {
    const build = parsePobBuild(XML);
    const out = solveSpiritKnapsack({ build });
    expect(out).toMatchObject({ max_spirit: 151, currently_reserved_spirit: 145, currently_free_spirit: 6 });
    expect(out.notes?.[0]).toContain("quest rewards");
    expect(solveSpiritKnapsack({ build, maxSpirit: 181 })).toMatchObject({ max_spirit: 181, currently_free_spirit: 36 });
  });
});

describe("support ranking", () => {
  const assertFits = (r: { skill_group_index: number; recommendations: Array<{ name: string; legal: boolean; tags: string[] }> }) => {
    expect(r.skill_group_index).toBe(3); // the 5-support main group, not the Mirage Deadeye copy
    const top = r.recommendations.filter((x) => x.legal);
    expect(top.length).toBeGreaterThan(0);
    for (const x of top) {
      expect(x.name).not.toMatch(MISFITS);
      expect(x.tags.map((t) => t.toLowerCase())).not.toContain("fire");
    }
  };

  it("picks the main Ice Shot group and keeps misfits out of the catalog estimate", () => {
    const r = rankSupportGems(parsePobBuild(XML), { skill_name: "Ice Shot" });
    assertFits(r);
    expect(r.skill_group_choice).toContain("main socket group");
    expect(r.calculation).toBe("pob_engine_required");
    expect(r.setup_hint).toBeTruthy();
  });

  it.skipIf(!HAS_ENGINE)("ranks by PoB DPS", { timeout: 120_000 }, async () => {
    const r = await rankSupportGemsWithEngine(XML, { skill_name: "Ice Shot" });
    expect(r.calculation).toBe("pob_engine");
    assertFits(r);
    expect(r.current_supports?.find((s) => s.name === "Elemental Armament II")?.dps_share_pct).toBeGreaterThan(5);
    for (const x of r.recommendations) expect(x.dps_delta_pct).toBeGreaterThan(0);
  });
});

const helmet: Trade2SearchItem = {
  id: "helm",
  price: { amount: 2, currency: "divine", type: "~price", formatted: "2 div" },
  name: "Bare Crown",
  baseType: "Twilight Tiara",
  ilvl: 82,
  levelReq: 70,
  dps: null,
  pdps: null,
  edps: null,
  es: 90,
  evasion: null,
  armour: null,
  sockets: 0,
  quality: 20,
  corrupted: false,
  implicits: [],
  fracturedMods: [],
  explicitMods: ["+40 to maximum Energy Shield"],
  desecratedMods: [],
  indexed: null,
  account: null,
};

describe("upgrade efficiency", () => {
  const run = (extra: object) =>
    simulateUpgradeEfficiency({ code_or_xml: XML, execute: false, env: NO_ENGINE, budget_div: 100, ...extra });

  it("never swaps a unique quiver unless asked for that slot", async () => {
    const res = await run({});
    expect(res.slot_reports.map((r) => r.slot)).not.toContain("Weapon 2");
    expect(res.warnings.join(" ")).toContain("Cadiro's Gambit is a unique quiver");
    expect(res.slot_reports.flatMap((r) => r.warnings).join(" ")).not.toContain("quest rewards");
    expect((await run({ slots: ["Weapon 2"] })).slot_reports[0]!.slot).toBe("Weapon 2");
  });

  it("flags lost resists and labels pob_engine_required without an engine", async () => {
    const res = await run({ slots: ["Helmet"], candidate_items_override: { Helmet: [helmet] } });
    expect(res.calculation).toBe("pob_engine_required");
    expect(res.ranked_upgrades[0]!.method).toBe("pob_engine_required");
    expect(res.ranked_upgrades[0]!.estimated_dps_delta_pct).toBeNull();
    expect(res.ranked_upgrades[0]!.estimated_ehp_delta_pct).toBeNull();
    expect(res.ranked_upgrades[0]!.resist_violations).toEqual(["cold resist drops below cap: 34% -> 1%"]);
  });

  it.skipIf(!HAS_ENGINE)("equips candidates in PoB", { timeout: 60_000 }, async () => {
    const res = await run({ env: undefined, slots: ["Helmet"], candidate_items_override: { Helmet: [helmet] } });
    const top = res.ranked_upgrades[0]!;
    expect(res.calculation).toBe("pob_engine");
    expect(top.method).toBe("pob_engine");
    expect(top.estimated_ehp_delta_pct).toBeLessThan(0);
    expect(top.resists_after?.cold).toBe(1);
    expect(top.resist_violations?.join()).toContain("cold resist drops below cap");
  });
});

describe("signed-in Trade2", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    clearTrade2SearchCache();
    resetTrade2RateLimitState();
  });

  const SESSION = "0123456789abcdef0123456789abcdef";
  const search = async (status = 200) => {
    const calls: Array<{ cookie: string | undefined; body: string }> = [];
    const fetchImpl = (async (_url: unknown, init?: RequestInit) => {
      const cookie = (init?.headers as Record<string, string> | undefined)?.cookie;
      calls.push({ cookie, body: String(init?.body ?? "") });
      if (cookie && status !== 200) return new Response("{}", { status });
      return Response.json({ id: "q", total: 0, result: [] });
    }) as typeof fetch;
    const res = await searchTrade2(
      { category: "armour.helmet", weighted_stats: [{ id: "explicit.stat_4052037485", weight: 2 }], max_price: "100 div" },
      { fetchImpl, bypassCache: true },
    );
    return { calls, res };
  };

  it("sends weighted queries with the session cookie and never returns it", async () => {
    vi.stubEnv("EXILE_MCP_POESESSID", SESSION);
    const { calls, res } = await search();
    expect(calls).toHaveLength(1);
    expect(calls[0]!.cookie).toBe(`POESESSID=${SESSION}`);
    expect(calls[0]!.body).toContain('"type":"weight"');
    expect(JSON.stringify(res)).not.toContain(SESSION);
    expect(res.warnings.join(" ")).not.toContain("Unauthenticated");
  });

  it("falls back to an anonymous search when the session is rejected", async () => {
    vi.stubEnv("EXILE_MCP_POESESSID", SESSION);
    const { calls, res } = await search(401);
    expect(calls.map((c) => Boolean(c.cookie))).toEqual([true, false]);
    expect(calls[1]!.body).not.toContain('"type":"weight"');
    expect(res.warnings.join(" ")).toContain("rejected");
    expect(JSON.stringify(res)).not.toContain(SESSION);
  });

  it("stays anonymous without a cookie", async () => {
    vi.stubEnv("EXILE_MCP_POESESSID", "");
    const { calls } = await search();
    expect(calls[0]!.cookie).toBeUndefined();
    expect(calls[0]!.body).not.toContain('"type":"weight"');
  });

  it("samples both by stat and across the price range", async () => {
    vi.stubEnv("EXILE_MCP_POESESSID", "");
    const sorts: string[] = [];
    const fetched: string[] = [];
    const ids = Array.from({ length: 100 }, (_, i) => `i${i}`);
    const fetchImpl = (async (url: unknown, init?: RequestInit) => {
      if (init?.method === "POST") {
        sorts.push(Object.keys(JSON.parse(String(init.body)).sort)[0]!);
        return Response.json({ id: "q", total: 100, result: ids });
      }
      fetched.push(String(url));
      return Response.json({ result: [] });
    }) as typeof fetch;
    await simulateUpgradeEfficiency({ code_or_xml: XML, slots: ["Helmet"], budget_div: 100, env: NO_ENGINE }, { fetchImpl, bypassCache: true });
    expect(sorts).toEqual(["es", "price"]); // the equipped Twilight Tiara is an ES base
    expect(fetched[1]).toContain("i0,i11,");
    expect(fetched[1]).toContain(",i99?");
  });
});

it("leaves a rune's per-item-type description out of the candidate item text", () => {
  const item = { baseType: "Warbow", implicits: [], fracturedMods: [], explicitMods: [], desecratedMods: [], runeMods: ["18% increased Physical Damage", "Martial Weapon: 18% increased Physical Damage"] };
  const text = pobItemText(item as unknown as Trade2SearchItem);
  expect(text).toContain("{rune}18% increased Physical Damage");
  expect(text).not.toContain("Martial Weapon");
});
