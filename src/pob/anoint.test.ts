import { describe, expect, it } from "vitest";
import { planAmuletAnoint } from "./anoint.js";

describe("poe2_anoint_plan Amulet Anoint & Liquid Emotion optimizer", () => {
  it("evaluates emotions-1.0.json recipes, tags inherited_from_0_5_verify_in_game, builds Trade2 URLs, and uses live poe2scout prices", async () => {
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
    expect(res.recommendations[0]!.recipe_provenance).toBe("inherited_from_0_5_verify_in_game");
    expect(res.recommendations[0]!.trade_url).toContain("pathofexile.com/trade2/search/poe2/");
    expect(res.recommendations[0]!.total_cost_ex).toBeGreaterThan(0);

    // Offline fallback mode
    const offline = await planAmuletAnoint({ focus: "dps", execute: false, limit: 5 });
    expect(offline.price_source).toBe("offline_tier_fallback");
    expect(offline.recommendations).toHaveLength(5);
  });
});
