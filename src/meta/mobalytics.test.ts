import { describe, expect, it, vi } from "vitest";
import { EXILE_MCP_USER_AGENT } from "../net/userAgent.js";
import {
  fetchMobalyticsBuildGuide,
  normalizeMobalyticsBuildUrl,
  parseMobalyticsPreloadedState,
} from "./mobalytics.js";

function buildSanitizedApolloState(overrides?: {
  variantPlacementIndex?: number;
  queriesAsMap?: boolean;
}) {
  const buildDocQuery = {
    queryKey: ["UserGeneratedDocumentBySlugifiedName", "fubgun-sandblast-master-at-arms"],
    state: {
      data: [
        {
          game: {
            documents: {
              userGeneratedDocumentBySlugifiedName: {
                name: "Fubgun Sandblast Master-at-Arms",
                slugifiedName: "fubgun-sandblast-master-at-arms",
                author: { displayName: "Fubgun", slug: "fubgun" },
                patch: "1.0.1",
                data: {
                  data: {
                    className: "Mercenary",
                    ascendancy: "Master-at-Arms",
                    buildVariants: [
                      {
                        name: "Endgame / Non-Temporalis",
                        slug: "endgame-non-temporalis",
                        pobCode: "eNrEndgameNonTempMockPoBCode12345",
                        solvedExileLink: "https://solvedexile.com/builds/sandblast-non-temp",
                        passiveTree: {
                          mainNodeIds: [101, 102, "103", 102, 0, -5],
                          weaponSet1NodeIds: [201, 202, 201],
                          weaponSet2NodeIds: [301, 302],
                          weaponSet3NodeIds: [401],
                        },
                        skillGems: [
                          {
                            activeSkill: { name: "Sandblast" },
                            supports: [{ name: "Fork" }, { name: "Scattershot" }, "Martial Tempo"],
                            weaponSets: [1],
                            notes: "<p>Primary <strong>clear</strong> setup.</p>",
                          },
                          {
                            gems: [
                              { name: "Eviscerate", isSupport: false },
                              { name: "Concentrated Effect", isSupport: true },
                              { name: "Elemental Focus", isSupport: true },
                            ],
                            weaponSet: 2,
                          },
                        ],
                        equipment: [
                          {
                            slot: "Weapon 1",
                            name: "Stormspine",
                            rarity: "Rare",
                            baseType: "Gemini Crossbow",
                            implicitMods: ["Loads an additional Bolt"],
                            explicitMods: ["+142% increased Physical Damage", "+3 to Level of all Projectile Skills"],
                            runes: [{ name: "Greater Iron Rune" }, { name: "Empty Socket" }, null],
                          },
                          {
                            slot: "Body Armour",
                            name: "Keth Raider Mail",
                            rarity: "Rare",
                            baseType: "Brigandine Mail",
                            mods: ["+125 to maximum Life", "+42% to Lightning Resistance"],
                            soulCores: ["Soul Core of Azcapa"],
                          },
                          {
                            slot: "Ring 2",
                            name: "",
                            baseType: "",
                            mods: [],
                            runes: [],
                          },
                        ],
                      },
                      {
                        name: "Temporalis",
                        slug: "temporalis",
                        pobCode: "eNrTemporalisMockPoBCode67890",
                        solvedExileLink: "https://solvedexile.com/builds/sandblast-temporalis",
                        passiveTree: {
                          nodes: [
                            { id: 101 },
                            { nodeId: 105, weaponSet: 0 },
                            { id: 210, weaponSet: 1 },
                            { id: 310, weaponSet: 2 },
                            { id: 410, weaponSet: 3 },
                          ],
                          weaponSetNodes: {
                            "1": [211],
                            "2": [311],
                            "3": [411],
                          },
                        },
                        skillGroups: [
                          {
                            active: "Blink",
                            supportGems: ["Second Wind", "Ingenuity"],
                            weaponSets: ["WS2", "ws3"],
                            description: "Zero-cooldown mobility loop with Temporalis.",
                          },
                        ],
                        equipment: {
                          bodyArmour: {
                            name: "Temporalis",
                            rarity: "Unique",
                            baseType: "Silk Robe",
                            explicitMods: ["Skills have -3.2 seconds to Cooldown"],
                            runes: ["Greater Soul Core of Tacati"],
                          },
                          helmet: {
                            item: {
                              name: "Crown of the Pale King",
                              rarity: "Unique",
                              baseType: "Cultist Crown",
                              affixes: [{ text: "+35% to Chaos Resistance" }],
                            },
                          },
                        },
                      },
                    ],
                  },
                },
              },
            },
          },
        },
      ],
    },
  };

  const unrelatedQueries = [
    { queryKey: ["CurrentUser"], state: { data: [{ viewer: null }] } },
    { queryKey: ["GameConfig"], state: { data: [{ game: { slug: "poe-2", patch: "1.0.1" } }] } },
    { queryKey: ["RecommendedBuilds"], state: { data: [{ builds: [] }] } },
  ];

  const placementIdx = overrides?.variantPlacementIndex ?? 2;
  const queriesArray = [...unrelatedQueries];
  queriesArray.splice(placementIdx, 0, buildDocQuery);

  const queries = overrides?.queriesAsMap
    ? Object.fromEntries(queriesArray.map((q, i) => [`query_${i}`, q]))
    : queriesArray;

  return {
    poe2State: {
      apollo: {
        graphqlV2: {
          queries,
        },
      },
    },
  };
}

function wrapInPreloadedStateHtml(state: unknown, opts?: { title?: string; jsonParseWrapper?: boolean }): string {
  const serialized = JSON.stringify(state);
  const assignment = opts?.jsonParseWrapper
    ? `window.__PRELOADED_STATE__ = JSON.parse(${JSON.stringify(serialized)});`
    : `window.__PRELOADED_STATE__ = ${serialized};`;

  return `<!doctype html>
<html>
<head>
  <title>${opts?.title ?? "Fubgun Sandblast Master-at-Arms - Mobalytics"}</title>
</head>
<body>
  <div id="root"></div>
  <script>${assignment}</script>
</body>
</html>`;
}

describe("normalizeMobalyticsBuildUrl", () => {
  it("normalizes profile and direct PoE 2 build URLs and strips tracking params", () => {
    expect(
      normalizeMobalyticsBuildUrl(
        "http://www.mobalytics.gg/poe-2/profile/fubgun/builds/fubgun-sandblast-master-at-arms/?utm_source=yt&si=abc",
      ),
    ).toEqual({
      url: "https://mobalytics.gg/poe-2/profile/fubgun/builds/fubgun-sandblast-master-at-arms",
      authorFromUrl: "fubgun",
      slugFromUrl: "fubgun-sandblast-master-at-arms",
    });

    expect(
      normalizeMobalyticsBuildUrl("https://mobalytics.gg/poe2/builds/sandblast-deadeye?fbclid=123"),
    ).toEqual({
      url: "https://mobalytics.gg/poe2/builds/sandblast-deadeye",
      slugFromUrl: "sandblast-deadeye",
    });
  });

  it("rejects non-Mobalytics hosts, non-PoE2 paths, guides, and PoB export links", () => {
    expect(normalizeMobalyticsBuildUrl("https://evil.example/poe-2/builds/sandblast")).toBeNull();
    expect(normalizeMobalyticsBuildUrl("https://mobalytics.gg.evil.com/poe-2/builds/sandblast")).toBeNull();
    expect(normalizeMobalyticsBuildUrl("http://127.0.0.1/poe-2/builds/sandblast")).toBeNull();
    expect(normalizeMobalyticsBuildUrl("https://mobalytics.gg/d4/builds/barbarian")).toBeNull();
    expect(normalizeMobalyticsBuildUrl("https://mobalytics.gg/poe-2/guides/crafting")).toBeNull();
    expect(normalizeMobalyticsBuildUrl("https://mobalytics.gg/poe-2/profile/fubgun/builds/sandblast/pob")).toBeNull();
    expect(normalizeMobalyticsBuildUrl("https://mobalytics.gg/poe-2/profile/fubgun")).toBeNull();
    expect(normalizeMobalyticsBuildUrl("")).toBeNull();
  });
});

describe("parseMobalyticsPreloadedState", () => {
  it("parses multi-variant Apollo __PRELOADED_STATE__ regardless of query array index", () => {
    for (const idx of [0, 2, 3]) {
      const html = wrapInPreloadedStateHtml(buildSanitizedApolloState({ variantPlacementIndex: idx }));
      const guide = parseMobalyticsPreloadedState(
        html,
        "https://mobalytics.gg/poe-2/profile/fubgun/builds/fubgun-sandblast-master-at-arms",
      );

      expect(guide.title).toBe("Fubgun Sandblast Master-at-Arms");
      expect(guide.author).toBe("Fubgun");
      expect(guide.url).toBe("https://mobalytics.gg/poe-2/profile/fubgun/builds/fubgun-sandblast-master-at-arms");
      expect(guide.patch).toBe("1.0.1");
      expect(guide.className).toBe("Mercenary");
      expect(guide.ascendancy).toBe("Master-at-Arms");
      expect(guide.pobCode).toBe("eNrEndgameNonTempMockPoBCode12345");
      expect(guide.solvedExileLink).toBe("https://solvedexile.com/builds/sandblast-non-temp");
      expect(guide.variants).toHaveLength(2);

      const nonTemp = guide.variants[0]!;
      expect(nonTemp.name).toBe("Endgame / Non-Temporalis");
      expect(nonTemp.slug).toBe("endgame-non-temporalis");
      expect(nonTemp.pobCode).toBe("eNrEndgameNonTempMockPoBCode12345");
      expect(nonTemp.solvedExileLink).toBe("https://solvedexile.com/builds/sandblast-non-temp");
      expect(nonTemp.passiveTree).toEqual({
        mainNodeIds: [101, 102, 103],
        weaponSet1NodeIds: [201, 202],
        weaponSet2NodeIds: [301, 302],
        weaponSet3NodeIds: [401],
      });
      expect(nonTemp.skillGroups).toEqual([
        {
          activeSkill: "Sandblast",
          supports: ["Fork", "Scattershot", "Martial Tempo"],
          weaponSets: [1],
          notes: "Primary clear setup.",
        },
        {
          activeSkill: "Eviscerate",
          supports: ["Concentrated Effect", "Elemental Focus"],
          weaponSets: [2],
        },
      ]);
      expect(nonTemp.equipment).toEqual([
        {
          slot: "Weapon 1",
          name: "Stormspine",
          rarity: "Rare",
          baseType: "Gemini Crossbow",
          mods: [
            "Loads an additional Bolt",
            "+142% increased Physical Damage",
            "+3 to Level of all Projectile Skills",
          ],
          runes: ["Greater Iron Rune"],
        },
        {
          slot: "Body Armour",
          name: "Keth Raider Mail",
          rarity: "Rare",
          baseType: "Brigandine Mail",
          mods: ["+125 to maximum Life", "+42% to Lightning Resistance"],
          runes: ["Soul Core of Azcapa"],
        },
      ]);

      const temporalis = guide.variants[1]!;
      expect(temporalis.name).toBe("Temporalis");
      expect(temporalis.passiveTree).toEqual({
        mainNodeIds: [101, 105],
        weaponSet1NodeIds: [210, 211],
        weaponSet2NodeIds: [310, 311],
        weaponSet3NodeIds: [410, 411],
      });
      expect(temporalis.skillGroups).toEqual([
        {
          activeSkill: "Blink",
          supports: ["Second Wind", "Ingenuity"],
          weaponSets: [2, 3],
          notes: "Zero-cooldown mobility loop with Temporalis.",
        },
      ]);
      expect(temporalis.equipment).toEqual([
        {
          slot: "bodyArmour",
          name: "Temporalis",
          rarity: "Unique",
          baseType: "Silk Robe",
          mods: ["Skills have -3.2 seconds to Cooldown"],
          runes: ["Greater Soul Core of Tacati"],
        },
        {
          slot: "helmet",
          name: "Crown of the Pale King",
          rarity: "Unique",
          baseType: "Cultist Crown",
          mods: ["+35% to Chaos Resistance"],
        },
      ]);
    }
  });

  it("handles Apollo queries stored as an object map and JSON.parse-wrapped preloaded state", () => {
    const state = buildSanitizedApolloState({ queriesAsMap: true });
    const html = wrapInPreloadedStateHtml(state, { jsonParseWrapper: true });
    const guide = parseMobalyticsPreloadedState(html);
    expect(guide.variants).toHaveLength(2);
    expect(guide.variants[0]!.name).toBe("Endgame / Non-Temporalis");
    expect(guide.variants[1]!.name).toBe("Temporalis");
  });

  it("handles JS undefined tokens and trailing commas without eval", () => {
    const html = `<html><script>
      window.__PRELOADED_STATE__ = {
        poe2State: {
          apollo: {
            graphqlV2: {
              queries: [
                {
                  state: {
                    data: [{
                      game: {
                        documents: {
                          userGeneratedDocumentBySlugifiedName: {
                            "name": "Undefined Resilient Build",
                            "author": "Tester",
                            "extra": undefined,
                            "data": {
                              "data": {
                                "buildVariants": [
                                  {
                                    "name": "Starter",
                                    "passiveTree": { "mainNodeIds": [1, 2,], },
                                    "skillGems": [],
                                    "equipment": [],
                                  },
                                ],
                              },
                            },
                          },
                        },
                      },
                    }],
                  },
                },
              ],
            },
          },
        },
      };
    </script></html>`;
    // Quote unquoted keys? No — keep valid JSON keys with JS `undefined` & trailing commas (common SSR quirk).
    const validKeyHtml = html
      .replace(/poe2State:/g, '"poe2State":')
      .replace(/apollo:/g, '"apollo":')
      .replace(/graphqlV2:/g, '"graphqlV2":')
      .replace(/queries:/g, '"queries":')
      .replace(/state:/g, '"state":')
      .replace(/data:/g, '"data":')
      .replace(/game:/g, '"game":')
      .replace(/documents:/g, '"documents":')
      .replace(/userGeneratedDocumentBySlugifiedName:/g, '"userGeneratedDocumentBySlugifiedName":');

    const guide = parseMobalyticsPreloadedState(validKeyHtml);
    expect(guide.title).toBe("Undefined Resilient Build");
    expect(guide.author).toBe("Tester");
    expect(guide.variants).toHaveLength(1);
    expect(guide.variants[0]!.passiveTree.mainNodeIds).toEqual([1, 2]);
  });

  it("falls back to __NEXT_DATA__ script tag when __PRELOADED_STATE__ is absent", () => {
    const nextData = {
      props: {
        pageProps: {
          build: {
            userGeneratedDocumentBySlugifiedName: {
              name: "NextData Sandblast",
              author: "NextCreator",
              data: {
                data: {
                  buildVariants: [
                    {
                      name: "League Start",
                      passiveTree: { mainNodeIds: [55, 56], weaponSet1NodeIds: [57] },
                      skillGroups: [{ activeSkill: "Spark", supports: ["Pierce"] }],
                      equipment: [{ slot: "Weapon 1", name: "Lifesprig", rarity: "Unique" }],
                    },
                  ],
                },
              },
            },
          },
        },
      },
    };

    const html = `<!doctype html>
<html>
<head><title>Ignored Title</title></head>
<body>
  <script type="application/json" id="__NEXT_DATA__">${JSON.stringify(nextData)}</script>
</body>
</html>`;

    const guide = parseMobalyticsPreloadedState(html, "https://mobalytics.gg/poe-2/builds/nextdata-sandblast");
    expect(guide.title).toBe("NextData Sandblast");
    expect(guide.author).toBe("NextCreator");
    expect(guide.variants).toHaveLength(1);
    expect(guide.variants[0]!.name).toBe("League Start");
    expect(guide.variants[0]!.passiveTree.weaponSet1NodeIds).toEqual([57]);
  });

  it("accepts a direct state object and synthesizes a default variant when buildVariants is absent", () => {
    const guide = parseMobalyticsPreloadedState(
      {
        name: "Single Variant Guide",
        passiveTree: { mainNodeIds: [11, 22], weaponSet3NodeIds: [33] },
        skillGems: [{ activeSkill: "Ice Strike", supports: ["Martial Tempo"] }],
        equipment: [{ slot: "Gloves", name: "Frostburn", rarity: "Unique" }],
      },
      "https://mobalytics.gg/poe-2/profile/creator1/builds/single-variant-guide",
    );

    expect(guide.title).toBe("Single Variant Guide");
    expect(guide.author).toBe("creator1");
    expect(guide.variants).toHaveLength(1);
    expect(guide.variants[0]!.passiveTree.weaponSet3NodeIds).toEqual([33]);
    expect(guide.variants[0]!.skillGroups[0]!.activeSkill).toBe("Ice Strike");
    expect(guide.variants[0]!.equipment[0]!.name).toBe("Frostburn");
  });

  it("throws a clear error on JS-only SPA shells lacking preloaded SSR state", () => {
    const spaHtml = `<!doctype html><html><head><title>Mobalytics</title></head><body><div id="root"></div><script src="/bundle.js"></script></body></html>`;
    expect(() => parseMobalyticsPreloadedState(spaHtml)).toThrow(/__PRELOADED_STATE__|__NEXT_DATA__/i);
  });

  it("throws a clear error when preloaded state has no PoE 2 build document", () => {
    const html = wrapInPreloadedStateHtml({ poe2State: { apollo: { graphqlV2: { queries: [] } } } });
    expect(() => parseMobalyticsPreloadedState(html)).toThrow(/userGeneratedDocumentBySlugifiedName|buildVariants/i);
  });
});

describe("fetchMobalyticsBuildGuide", () => {
  it("fetches and parses a Mobalytics guide with canonical UA and timeout signal", async () => {
    const html = wrapInPreloadedStateHtml(buildSanitizedApolloState());
    let seenUrl = "";
    let seenUa = "";
    let seenSignal: AbortSignal | undefined;

    const mockFetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
      seenUrl = typeof input === "string" ? input : input.toString();
      seenUa = (init?.headers as Record<string, string>)["user-agent"] ?? "";
      seenSignal = init?.signal as AbortSignal | undefined;
      return new Response(html, {
        status: 200,
        headers: { "content-type": "text/html; charset=utf-8" },
      });
    });

    const guide = await fetchMobalyticsBuildGuide(
      "https://www.mobalytics.gg/poe-2/profile/fubgun/builds/fubgun-sandblast-master-at-arms?utm_source=youtube",
      { fetchFn: mockFetch, timeoutMs: 5000 },
    );

    expect(seenUrl).toBe("https://mobalytics.gg/poe-2/profile/fubgun/builds/fubgun-sandblast-master-at-arms");
    expect(seenUa).toBe(EXILE_MCP_USER_AGENT);
    expect(seenSignal).toBeInstanceOf(AbortSignal);
    expect(guide.title).toBe("Fubgun Sandblast Master-at-Arms");
    expect(guide.variants.map((v) => v.name)).toEqual(["Endgame / Non-Temporalis", "Temporalis"]);
  });

  it("reports Cloudflare challenge gating clearly on both 403 and 200 challenge bodies", async () => {
    const challengeHtml = `<!doctype html><html><head><title>Just a moment...</title></head><body><div class="cf-turnstile"></div></body></html>`;

    const mockFetch403 = vi.fn(async () =>
      new Response(challengeHtml, {
        status: 403,
        headers: { "content-type": "text/html", "cf-mitigated": "challenge", server: "cloudflare" },
      }),
    );
    await expect(
      fetchMobalyticsBuildGuide("https://mobalytics.gg/poe-2/builds/sandblast", { fetchFn: mockFetch403 }),
    ).rejects.toThrow(/Cloudflare\/anti-bot gated/i);

    const mockFetch200 = vi.fn(async () =>
      new Response(challengeHtml, {
        status: 200,
        headers: { "content-type": "text/html" },
      }),
    );
    await expect(
      fetchMobalyticsBuildGuide("https://mobalytics.gg/poe-2/builds/sandblast", { fetchFn: mockFetch200 }),
    ).rejects.toThrow(/Cloudflare\/anti-bot gated/i);
  });

  it("reports HTTP errors, oversized responses, and invalid URLs cleanly", async () => {
    const mockFetch404 = vi.fn(async () => new Response("Not Found", { status: 404 }));
    await expect(
      fetchMobalyticsBuildGuide("https://mobalytics.gg/poe-2/builds/missing", { fetchFn: mockFetch404 }),
    ).rejects.toThrow(/HTTP 404/);

    const mockFetchHuge = vi.fn(
      async () =>
        new Response("x".repeat(4096), {
          status: 200,
          headers: { "content-length": "4096" },
        }),
    );
    await expect(
      fetchMobalyticsBuildGuide("https://mobalytics.gg/poe-2/builds/huge", {
        fetchFn: mockFetchHuge,
        maxBytes: 2048,
      }),
    ).rejects.toThrow(/safety limit/);

    const mockFetchUnused = vi.fn();
    await expect(
      fetchMobalyticsBuildGuide("https://evil.example/poe-2/builds/bad", { fetchFn: mockFetchUnused }),
    ).rejects.toThrow(/Invalid or unsupported Mobalytics/i);
    expect(mockFetchUnused).not.toHaveBeenCalled();
  });
});
