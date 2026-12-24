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

  it("returns non-empty topBuilds with Pure Eviscerate Master at Arms on 403 fallback", async () => {
    const mockFetch: typeof fetch = async (input) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
      if (url.includes("build-index-state")) {
        return new Response(
          JSON.stringify({
            leagueBuilds: [
              {
                leagueName: "Conquerors of Wraeclast",
                leagueUrl: "conquerors",
                total: 124030,
                statistics: [
                  { class: "Duelist", ascendancy: "Master at Arms", count: 28704, percentage: 23.1 },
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
      ascendancy: "Master at Arms",
      skill: "Eviscerate",
      include_top_builds: true,
      fetchImpl: mockFetch,
    });

    expect(res.ascendancies).toHaveLength(1);
    expect(res.ascendancies[0]!.ascendancy).toBe("Master at Arms");
    expect(res.buildsSource).toBe("bundled_builds_1_0_fallback");
    expect(res.topBuilds!.length).toBeGreaterThanOrEqual(1);
    expect(res.topBuilds![0]!.id).toBe("pure-eviscerate-master-at-arms-duelist");
    expect(res.topBuilds![0]!.mainSkill).toBe("Eviscerate");
    expect(res.warning).toMatch(/bundled `builds-1\.0\.json` top builds/i);

    const hyphenated = await fetchPoeNinjaMeta({
      league: "Conquerors of Wraeclast",
      ascendancy: "Master-at-Arms",
      skill: "Eviscerate",
      include_top_builds: true,
      fetchImpl: mockFetch,
    });
    expect(hyphenated.ascendancies).toHaveLength(1);
    expect(hyphenated.topBuilds!.some((b) => b.id === "pure-eviscerate-master-at-arms-duelist")).toBe(true);
  });

  it("widens to ascendancy builds with an explicit warning when skill is unindexed, and stays honest on empty matches", async () => {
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
                  { class: "Duelist", ascendancy: "Master at Arms", count: 231, percentage: 23.1 },
                ],
              },
            ],
          }),
          { status: 200 },
        );
      }
      return new Response("Forbidden", { status: 403 });
    };

    const widened = await fetchPoeNinjaMeta({
      league: "Conquerors of Wraeclast",
      ascendancy: "Master at Arms",
      skill: "UnindexedTestSkillXYZ",
      include_top_builds: true,
      fetchImpl: mockFetch,
    });
    expect(widened.buildsSource).toBe("bundled_builds_1_0_fallback");
    expect(widened.topBuilds!.length).toBeGreaterThanOrEqual(1);
    expect(widened.topBuilds!.every((b) => b.ascendancy === "Master at Arms")).toBe(true);
    expect(widened.warning).toMatch(/no bundled.*matched skill/i);

    const empty = await fetchPoeNinjaMeta({
      league: "Conquerors of Wraeclast",
      ascendancy: "NonexistentAscendancyXYZ",
      skill: "NonexistentSkillXYZ",
      include_top_builds: true,
      fetchImpl: mockFetch,
    });
    expect(empty.topBuilds).toEqual([]);
    expect(empty.warning).toMatch(/no bundled.*matched the requested filters/i);
  });
});
