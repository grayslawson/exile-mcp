import { describe, expect, it } from "vitest";
import { fetchPoeNinjaMeta } from "./fetchers.js";

describe("poe2_meta_live ascendancy/skill/level filtering and 403 fallback to builds-1.0.json", () => {
  it("filters ascendancies and falls back gracefully to builds-1.0.json when character overview returns 403", async () => {
    const mockFetch: typeof fetch = async (input) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
      if (url.includes("build-index-state")) {
        return new Response(
          JSON.stringify({
            leagueBuilds: [
              {
                leagueName: "Conquerors of Wraeclast",
                leagueUrl: "conquerors",
                total: 1000,
                statistics: [
                  { class: "Ranger", ascendancy: "Deadeye", count: 420, percentage: 42 },
                  { class: "Witch", ascendancy: "Infernalist", count: 310, percentage: 31 },
                ],
              },
            ],
          }),
          { status: 200 },
        );
      }
      return new Response("Forbidden", { status: 403 });
    };

    const res = await fetchPoeNinjaMeta({
      league: "Conquerors of Wraeclast",
      ascendancy: "Deadeye",
      include_top_builds: true,
      fetchImpl: mockFetch,
    });

    expect(res.ascendancies).toHaveLength(1);
    expect(res.ascendancies[0]!.ascendancy).toBe("Deadeye");
    expect(res.buildsSource).toBe("bundled_builds_1_0_fallback");
    expect(Array.isArray(res.topBuilds)).toBe(true);
    expect(res.warning).toMatch(/403|bundled/i);
  });
});
