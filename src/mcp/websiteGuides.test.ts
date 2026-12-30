import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { checkPoe2Copy } from "../knowledge/glossary.js";
import { generateFarmingKit } from "../economy/farmingKit.js";
import { createExileMcpMcpHandler } from "./server.js";
import {
  BUILD_WEBSITE_GUIDES,
  BUILDS_HUB_URL,
  CRAFTING_HUB_URL,
  CRAFTING_WEBSITE_GUIDES,
  EXILEMCP_SITE_URL,
  FARMING_HUB_URL,
  FARMING_WEBSITE_GUIDES,
  matchBuildWebsiteGuides,
  matchCraftingWebsiteGuides,
  matchFarmingWebsiteGuides,
} from "./websiteGuides.js";

function extractWebsiteGuideSlugs(): {
  farming: Set<string>;
  crafting: Set<string>;
  builds: Set<string>;
} {
  const src = readFileSync(resolve(process.cwd(), "website/src/data/guides.ts"), "utf8");
  const sectionSlugs = (constName: string, nextConstName?: string): Set<string> => {
    const startIdx = src.indexOf(`export const ${constName}`);
    expect(startIdx, `missing ${constName} in website/src/data/guides.ts`).toBeGreaterThanOrEqual(0);
    const endIdx = nextConstName ? src.indexOf(`export const ${nextConstName}`, startIdx) : src.length;
    expect(endIdx).toBeGreaterThan(startIdx);
    const slice = src.slice(startIdx, endIdx);
    const slugs = new Set<string>();
    for (const m of slice.matchAll(/slug:\s*['"]([^'"]+)['"]/g)) {
      slugs.add(m[1]!);
    }
    return slugs;
  };

  return {
    farming: sectionSlugs("FARMING_GUIDES", "CRAFTING_GUIDES"),
    crafting: sectionSlugs("CRAFTING_GUIDES", "BUILD_GUIDES"),
    builds: sectionSlugs("BUILD_GUIDES", "VIDEO_DEMOS"),
  };
}

describe("websiteGuides catalog & MCP integration", () => {
  it("exports canonical https://exilemcp.com hub URLs", () => {
    expect(EXILEMCP_SITE_URL).toBe("https://exilemcp.com");
    expect(FARMING_HUB_URL).toBe("https://exilemcp.com/farming/");
    expect(BUILDS_HUB_URL).toBe("https://exilemcp.com/builds/");
    expect(CRAFTING_HUB_URL).toBe("https://exilemcp.com/crafting/");
  });

  it("matches every catalog slug against website/src/data/guides.ts (zero dead links) and stays glossary-clean", () => {
    const site = extractWebsiteGuideSlugs();

    expect(FARMING_WEBSITE_GUIDES.length).toBeGreaterThanOrEqual(21);
    for (const entry of FARMING_WEBSITE_GUIDES) {
      expect(site.farming.has(entry.slug), `missing farming slug on site: ${entry.slug}`).toBe(true);
      expect(checkPoe2Copy(entry.title).ok, `glossary issue in farming title "${entry.title}"`).toBe(true);
    }

    expect(CRAFTING_WEBSITE_GUIDES.length).toBeGreaterThanOrEqual(12);
    for (const entry of CRAFTING_WEBSITE_GUIDES) {
      expect(site.crafting.has(entry.slug), `missing crafting slug on site: ${entry.slug}`).toBe(true);
      expect(checkPoe2Copy(entry.title).ok, `glossary issue in crafting title "${entry.title}"`).toBe(true);
    }

    expect(BUILD_WEBSITE_GUIDES.length).toBeGreaterThanOrEqual(14);
    for (const entry of BUILD_WEBSITE_GUIDES) {
      expect(site.builds.has(entry.slug), `missing build slug on site: ${entry.slug}`).toBe(true);
      expect(checkPoe2Copy(entry.title).ok, `glossary issue in build title "${entry.title}"`).toBe(true);
    }
  });

  it("matches farming guides by slug, strategy id, mechanic, and keywords", () => {
    expect(matchFarmingWebsiteGuides("juiced-breach")[0]?.url).toBe("https://exilemcp.com/farming/juiced-breach/");
    expect(matchFarmingWebsiteGuides("expedition-tablet-farming-irradiated")[0]?.url).toBe("https://exilemcp.com/farming/expedition-tablet-farming/");
    expect(matchFarmingWebsiteGuides("expedition tablet farming")[0]?.url).toBe("https://exilemcp.com/farming/expedition-tablet-farming/");
    expect(matchFarmingWebsiteGuides("city-expedition-uncoveringexile")[0]?.slug).toBe("city-expedition");
    expect(matchFarmingWebsiteGuides("nuke-zone-expedition-fubgun")[0]?.url).toBe("https://exilemcp.com/farming/nuke-zone-expedition/");
    expect(matchFarmingWebsiteGuides("nuke zone expedition")[0]?.slug).toBe("nuke-zone-expedition");
    expect(matchFarmingWebsiteGuides("nuke-zone-abyss-fubgun")[0]?.url).toBe("https://exilemcp.com/farming/nuke-zone-abyss/");
    expect(matchFarmingWebsiteGuides("nuke zone abyss ulaman agitation")[0]?.slug).toBe("nuke-zone-abyss");
    expect(matchFarmingWebsiteGuides("sanguar-hunting-grounds-bat-idol")[0]?.url).toBe("https://exilemcp.com/farming/sanguar-hunting-grounds/");
    expect(matchFarmingWebsiteGuides("sanguar hunting grounds bat idol")[0]?.slug).toBe("sanguar-hunting-grounds");
    expect(matchFarmingWebsiteGuides("corrupted-nexus-cleansed-fracturing")[0]?.url).toBe("https://exilemcp.com/farming/corrupted-nexus-cleansed/");
    expect(matchFarmingWebsiteGuides("corrupted nexus fracturing orb")[0]?.slug).toBe("corrupted-nexus-cleansed");
    expect(matchFarmingWebsiteGuides(["Ritual", "Deferred Omens"])[0]?.slug).toBe("ritual-farming");
    expect(matchFarmingWebsiteGuides("abyss_high")[0]?.slug).toBe("abyss-farming");
    expect(matchFarmingWebsiteGuides("sekhemas zarokh")[0]?.slug).toBe("sekhemas-farming");
    expect(matchFarmingWebsiteGuides("kulemak")[0]?.slug).toBe("empowered-kulemak");
    expect(matchFarmingWebsiteGuides("completely_unknown_xyz")).toEqual([]);
  });

  it("matches build guides by ascendancy, class, skill, and query", () => {
    expect(matchBuildWebsiteGuides({ ascendancy: "Deadeye" })[0]?.slug).toBe("meta-mapper");
    expect(matchBuildWebsiteGuides({ skill: "Falling Thunder" })[0]?.slug).toBe("falling-thunder-martial-artist");
    expect(matchBuildWebsiteGuides({ ascendancy: "Infernalist", skill: "Spectre" })[0]?.slug).toBe("pinnacle-bosser");
    expect(matchBuildWebsiteGuides({ className: "Druid" })[0]?.slug).toBe("plant-oracle-druid");
    expect(matchBuildWebsiteGuides({ query: "eviscerate duelist" })[0]?.slug).toBe("eviscerate-duelist");
    expect(matchBuildWebsiteGuides({ query: "crit sandblast manifold master ws3" })[0]?.slug).toBe("eviscerate-duelist");
    expect(matchBuildWebsiteGuides({ ascendancy: "Shaman", query: "radiance" })[0]?.url).toBe("https://exilemcp.com/builds/radiance-shaman/");
    expect(matchBuildWebsiteGuides({ ascendancy: "Blood Mage", skill: "Doedre's Undoing" })[0]?.url).toBe("https://exilemcp.com/builds/doom-toads-bloodmage/");
    expect(matchBuildWebsiteGuides({ ascendancy: "Pathfinder", skill: "Poisonburst Arrow" })[0]?.url).toBe("https://exilemcp.com/builds/poisonburst-pathfinder/");
    expect(matchBuildWebsiteGuides({ ascendancy: "Stormweaver" })[0]?.url).toBe("https://exilemcp.com/builds/arc-stormweaver/");
    expect(matchBuildWebsiteGuides({})).toEqual([]);
  });

  it("maps every crafting item class/base to the exact manual with profit-crafting-scan fallback", () => {
    expect(matchCraftingWebsiteGuides("Two Hand Swords")[0]?.slug).toBe("2h-sword-profit-craft");
    expect(matchCraftingWebsiteGuides("Sekhema Sandals")[0]?.slug).toBe("boots-body-armour");
    expect(matchCraftingWebsiteGuides("Body Armour")[0]?.slug).toBe("boots-body-armour");
    expect(matchCraftingWebsiteGuides("Gloves")[0]?.slug).toBe("proj-crit-gloves");
    expect(matchCraftingWebsiteGuides("Breach Ring")[0]?.slug).toBe("jewellery-profit-craft");
    expect(matchCraftingWebsiteGuides("Solar Amulet")[0]?.slug).toBe("jewellery-profit-craft");
    expect(matchCraftingWebsiteGuides("Dueling Wand")[0]?.slug).toBe("caster-wands-staves");
    expect(matchCraftingWebsiteGuides("Gemini Bow")[0]?.slug).toBe("bows-crossbows-quivers");
    expect(matchCraftingWebsiteGuides("Crossbows")[0]?.slug).toBe("bows-crossbows-quivers");
    expect(matchCraftingWebsiteGuides("Quivers")[0]?.slug).toBe("bows-crossbows-quivers");
    expect(matchCraftingWebsiteGuides("Sceptres")[0]?.slug).toBe("minion-sceptres-helms");
    expect(matchCraftingWebsiteGuides("Helmets")[0]?.slug).toBe("minion-sceptres-helms");
    expect(matchCraftingWebsiteGuides("Foci")[0]?.slug).toBe("minion-sceptres-helms");
    expect(matchCraftingWebsiteGuides("Bucklers")[0]?.slug).toBe("block-shields-targes");
    expect(matchCraftingWebsiteGuides("Tower Shield")[0]?.slug).toBe("block-shields-targes");
    expect(matchCraftingWebsiteGuides("Time-Lost Ruby")[0]?.slug).toBe("timelost-jewels");
    expect(matchCraftingWebsiteGuides("Precursor Tablet")[0]?.slug).toBe("precursor-tablets");
    expect(matchCraftingWebsiteGuides("Uhtred's Sidereus")[0]?.url).toBe("https://exilemcp.com/crafting/runeforged-crafting-runes/");
    expect(matchCraftingWebsiteGuides("Aldur's Legacy")[0]?.slug).toBe("runeforged-crafting-runes");
    expect(matchCraftingWebsiteGuides("Kolr's Hunt")[0]?.slug).toBe("runeforged-crafting-runes");
    expect(matchCraftingWebsiteGuides("Katla's Gloom")[0]?.slug).toBe("runeforged-crafting-runes");
    expect(matchCraftingWebsiteGuides("runeforged crafting runes")[0]?.slug).toBe("runeforged-crafting-runes");
    expect(matchCraftingWebsiteGuides("Masterwork Rune")[0]?.slug).toBe("runeforged-crafting-runes");
    // Quarterstaff without spell targets must not falsely jump to caster-wands-staves
    expect(matchCraftingWebsiteGuides("Quarterstaff")[0]?.slug).toBe("profit-crafting-scan");
    // Unknown/empty falls back cleanly
    expect(matchCraftingWebsiteGuides("Unknown Base")[0]?.slug).toBe("profit-crafting-scan");
    expect(matchCraftingWebsiteGuides("")[0]?.slug).toBe("profit-crafting-scan");
  });

  it("attaches website_guide to generateFarmingKit outputs", () => {
    const breach = generateFarmingKit({ strategy: "breach" });
    expect(breach.website_guide).toMatchObject({
      url: "https://exilemcp.com/farming/juiced-breach/",
      hub: FARMING_HUB_URL,
    });
    const abyss = generateFarmingKit({ strategy: "abyss_low" });
    expect(abyss.website_guide).toMatchObject({
      url: "https://exilemcp.com/farming/abyss-farming/",
      hub: FARMING_HUB_URL,
    });
  });

  it("emits exilemcp.com links on poe2_farming_strategy, poe2_build_guides, and poe2_craft_plan MCP responses", async () => {
    const handle = createExileMcpMcpHandler({ profile: "full" });

    const farmingRes = await handle({
      jsonrpc: "2.0",
      id: "farm",
      method: "tools/call",
      params: { name: "poe2_farming_strategy", arguments: { stage: "mid" } },
    });
    const farmingSc = (farmingRes?.result as {
      structuredContent: {
        strategies: Array<{ exilemcp_guide_url?: string }>;
        website_guides: { hub: string; guides: Array<{ url: string }> };
      };
    }).structuredContent;
    expect(farmingSc.website_guides.hub).toBe(FARMING_HUB_URL);
    expect(farmingSc.website_guides.guides.length).toBeGreaterThan(0);
    expect(farmingSc.strategies.some((s) => s.exilemcp_guide_url?.startsWith(FARMING_HUB_URL))).toBe(true);

    const buildRes = await handle({
      jsonrpc: "2.0",
      id: "build",
      method: "tools/call",
      params: { name: "poe2_build_guides", arguments: { ascendancy: "Deadeye", offline: true } },
    });
    const buildSc = (buildRes?.result as {
      structuredContent: {
        website_guides: { hub: string; guides: Array<{ url: string; slug: string }> };
      };
    }).structuredContent;
    expect(buildSc.website_guides.hub).toBe(BUILDS_HUB_URL);
    expect(buildSc.website_guides.guides[0]?.url).toBe("https://exilemcp.com/builds/meta-mapper/");

    const craftRes = await handle({
      jsonrpc: "2.0",
      id: "craft",
      method: "tools/call",
      params: {
        name: "poe2_craft_plan",
        arguments: { base: "Rings", ilvl: 82, targets: ["T1 maximum Life"], sims: 200 },
      },
    });
    const craftSc = (craftRes?.result as {
      structuredContent: {
        website_guide: { url: string; title: string; hub: string };
      };
    }).structuredContent;
    expect(craftSc.website_guide).toMatchObject({
      url: "https://exilemcp.com/crafting/jewellery-profit-craft/",
      hub: CRAFTING_HUB_URL,
    });
  });
});
