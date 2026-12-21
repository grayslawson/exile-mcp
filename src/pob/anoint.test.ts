import { readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { resolve } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { loadEmotionsPack10 } from "../data/gamedata.js";
import { planAmuletAnoint } from "./anoint.js";
import { resolveEngine, runOp, shutdownEngine } from "./engine.js";

/** A real level 92 Ice Shot Deadeye whose amulet is anointed with Honed Blade. */
const ICE_SHOT = readFileSync(resolve(process.cwd(), "src/eval/fixtures/pobs/deadeye-ice-shot-lvl92.xml"), "utf8");

describe("poe2_anoint_plan Amulet Anoint & Liquid Emotion optimizer", () => {
  it("evaluates emotions-1.0.json recipes, tags recipe provenance, builds Trade2 URLs, and uses live poe2scout prices", async () => {
    const mockFetch: typeof fetch = async (input) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
      if (url.includes("/api/poe2") || url.includes("poe2scout")) {
        return new Response(
          JSON.stringify({
            Items: [
              { Text: "Divine Orb", CurrentPrice: 150 },
              { Text: "Diluted Liquid Ire", CurrentPrice: 2 },
              { Text: "Liquid Paranoia", CurrentPrice: 10 },
              { Text: "Concentrated Liquid Fear", CurrentPrice: 80 },
            ],
          }),
          { status: 200 },
        );
      }
      return new Response("[]", { status: 404 });
    };

    const res = await planAmuletAnoint(
      {
        focus: "balanced",
        limit: 8,
      },
      { fetchImpl: mockFetch },
    );

    expect(res.price_source).toBe("poe2scout");
    expect(res.ex_per_div).toBe(150);
    expect(res.recommendations).toHaveLength(8);
    expect(res.recommendations[0]!.recipe).toHaveLength(3);
    expect(res.recommendations[0]!.recipe_provenance).toMatch(/^(confirmed_1_0|inherited_from_0_5_verify_in_game)$/);
    expect(res.recommendations[0]!.trade_url).toContain("pathofexile.com/trade2/search/poe2/");
    expect(res.recommendations[0]!.total_cost_ex).toBeGreaterThan(0);

    // Offline fallback mode
    const offline = await planAmuletAnoint({ focus: "dps", execute: false, limit: 5 });
    expect(offline.price_source).toBe("offline_tier_fallback");
    expect(offline.recommendations).toHaveLength(5);
  });
});

describe("anoint candidates without a calc engine", () => {
  it("lists unallocated Notables by cost with no DPS or EHP numbers", async () => {
    const res = await planAmuletAnoint(
      { code_or_xml: ICE_SHOT, execute: false, limit: 25 },
      { env: { EXILE_MCP_POB_SRC: resolve(tmpdir(), "no-pob-here") } },
    );
    expect(res.calculation).toBe("candidates_only");
    expect(res.warnings.join(" ")).toMatch(/No DPS\/EHP numbers/);
    expect(res.recommendations).toHaveLength(25);
    expect(res.recommendations.map((c) => c.name)).not.toContain("Honed Blade");
    for (const c of res.recommendations) {
      expect([c.estimated_dps_pct, c.estimated_ehp_pct, c.combined_score, c.efficiency_per_100_ex]).toEqual([null, null, null, null]);
    }
    const costs = res.recommendations.map((c) => c.total_cost_ex);
    expect(costs).toEqual([...costs].sort((a, b) => a - b));
  });
});

// Needs LuaJIT and Path of Building (EXILE_MCP_POB_SRC, or the Windows install); CI has neither, so it is skipped there.
describe.runIf(resolveEngine().mode === "local")("anoint ranking with Path of Building", () => {
  afterAll(() => shutdownEngine());
  // Every stat on these is about minions, maces, totems, warcries or spells: nothing an Ice Shot bow build uses.
  const irrelevant = loadEmotionsPack10()
    .notables.filter((n) => n.stats.every((s) => /Minion|Mace|Totem|Warcr|Spell/i.test(s)))
    .map((n) => n.name);

  it("shows no gain for Notables the build cannot use", { timeout: 180_000 }, async () => {
    expect(irrelevant.length).toBeGreaterThan(30);
    const raw = await runOp<{ base: { dps: number; ehp: number }; nodes: Array<{ name: string; stats: { dps: number; ehp: number } }> }>(
      "anoints",
      ICE_SHOT,
      { names: irrelevant },
    );
    // A recipe can name a Notable PoB's tree lacks, so allow a couple to be missing.
    expect(raw.nodes.length).toBeGreaterThan(irrelevant.length - 3);
    for (const n of raw.nodes) {
      expect(n.stats.dps, n.name).toBeLessThanOrEqual(raw.base.dps);
      expect(n.stats.ehp, n.name).toBeLessThanOrEqual(raw.base.ehp * 1.001);
    }
  });

  it("recommends only Notables that beat the current anoint", { timeout: 180_000 }, async () => {
    const res = await planAmuletAnoint({ code_or_xml: ICE_SHOT, execute: false, focus: "ehp", limit: 25 });
    expect(res.calculation).toBe("pob");
    expect(res.main_skill).toBe("Ice Shot");
    expect(res.build!.current_anoint).toBe("Honed Blade");
    expect(res.recommendations[0]!.name).toBe("Careful Consideration");
    expect(res.recommendations[0]!.estimated_ehp_pct).toBeGreaterThan(10);
    // Net of giving up Honed Blade, so it costs damage.
    expect(res.recommendations[0]!.estimated_dps_pct).toBeLessThan(0);
    for (const c of res.recommendations) {
      expect(c.combined_score, c.name).toBeGreaterThan(0);
      expect(irrelevant).not.toContain(c.name);
    }
  });
});
