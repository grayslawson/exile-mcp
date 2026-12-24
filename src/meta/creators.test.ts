import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  addCustomCreator,
  clearCreatorFeedCache,
  discoverNewCreators,
  extractGuideLinks,
  fetchBuildGuides,
  fetchCreatorPulse,
  isCompatibleBuildPair,
  isCurrentPoe2Entry,
  loadCreatorsRegistry,
  parseYoutubeAtomFeed,
  removeCustomCreator,
} from "./creators.js";

const tempDirs: string[] = [];

afterEach(() => {
  clearCreatorFeedCache();
  while (tempDirs.length) {
    rmSync(tempDirs.pop()!, { recursive: true, force: true });
  }
});

const SAMPLE_ATOM_XML = `<?xml version="1.0" encoding="UTF-8"?>
<feed xmlns:yt="http://www.youtube.com/xml/schemas/2015" xmlns:media="http://search.yahoo.com/mrss/" xmlns="http://www.w3.org/2005/Atom">
  <entry>
    <yt:videoId>vid10Shadow</yt:videoId>
    <title>PoE 2 1.0 League Starter: Freezing Trap Shadow Infiltrator Full Build Guide</title>
    <link rel="alternate" href="https://www.youtube.com/watch?v=vid10Shadow"/>
    <published>2026-12-09T12:00:00+00:00</published>
    <media:group>
      <media:description>Conquerors of Wraeclast 1.0 starter! PoB: https://pobb.in/AbCd1234Ef and written guide https://mobalytics.gg/poe-2/builds/shadow-freezing-trap</media:description>
      <media:community>
        <media:statistics views="48000"/>
      </media:community>
    </media:group>
  </entry>
  <entry>
    <yt:videoId>vidStale02</yt:videoId>
    <title>PoE 2 0.2 Dawn of the Hunt Spark Stormweaver Build Guide</title>
    <link rel="alternate" href="https://www.youtube.com/watch?v=vidStale02"/>
    <published>2026-12-09T10:00:00+00:00</published>
    <media:group>
      <media:description>Old 0.2 guide https://pobb.in/Old02Build</media:description>
      <media:community>
        <media:statistics views="90000"/>
      </media:community>
    </media:group>
  </entry>
  <entry>
    <yt:videoId>vidBait</yt:videoId>
    <title>PoE 2 1.0 Warning: Do Not League Start This Bait Build (Massive Nerf)</title>
    <link rel="alternate" href="https://www.youtube.com/watch?v=vidBait"/>
    <published>2026-12-09T18:00:00+00:00</published>
    <media:group>
      <media:description>Quick 1.0 Conquerors PSA on Stormweaver Spark bait build and PoB warrior inflated DPS.</media:description>
      <media:community>
        <media:statistics views="32000"/>
      </media:community>
    </media:group>
  </entry>
</feed>`;

describe("exile-mcp live creator feeds, build guides & creator discovery", () => {
  it("loads bundled creators-1.0.json with >=50 verified YouTube channel IDs", () => {
    const reg = loadCreatorsRegistry({ customPath: join(tmpdir(), "nonexistent-creators.json") });
    expect(reg.bundledCount).toBeGreaterThanOrEqual(70);
    expect(reg.feedReadyCount).toBeGreaterThanOrEqual(50);
    expect(reg.creators.some((c) => c.name === "Fubgun" && c.youtube_channel_id?.startsWith("UC"))).toBe(true);
    expect(reg.creators.some((c) => c.name === "Mirror Tier" && c.youtube_channel_id === "UCWdsqkebde59h8_EGinZ5zw")).toBe(true);
  });

  it("parses YouTube Atom XML, extracts pobb.in/Mobalytics links, and rejects stale pre-1.0 videos", () => {
    expect(isCurrentPoe2Entry("PoE 2 0.2 Dawn of the Hunt Spark", "0.2")).toBe(false);
    expect(isCurrentPoe2Entry("PoE 2 1.0 Freezing Trap Shadow", "Conquerors")).toBe(true);

    const links = extractGuideLinks("Check https://pobb.in/AbCd1234Ef and https://mobalytics.gg/poe-2/builds/test.");
    expect(links.pobLinks).toEqual(["https://pobb.in/AbCd1234Ef"]);
    expect(links.guideLinks).toEqual(["https://mobalytics.gg/poe-2/builds/test"]);

    const entries = parseYoutubeAtomFeed(
      SAMPLE_ATOM_XML,
      { name: "Palsteron", youtube_channel_id: "UCXp5YOW329ysRDl_LK9P1_g", build_rank: 3 },
      { nowMs: Date.parse("2026-12-10T12:00:00Z"), days: 14 },
    );
    expect(entries).toHaveLength(2);
    expect(entries.some((e) => e.videoId === "vidStale02")).toBe(false);

    const trapGuide = entries.find((e) => e.videoId === "vid10Shadow")!;
    expect(trapGuide.views).toBe(48000);
    expect(trapGuide.viewsPerHour).toBe(2000);
    expect(trapGuide.ascendancies).toEqual(expect.arrayContaining(["Shadow", "Infiltrator"]));
    expect(trapGuide.skills).toContain("Freezing Trap");
    expect(trapGuide.pobLinks).toEqual(["https://pobb.in/AbCd1234Ef"]);
    expect(trapGuide.guideLinks).toEqual(["https://mobalytics.gg/poe-2/builds/shadow-freezing-trap"]);
    expect(trapGuide.isGuide).toBe(true);

    const baitVid = entries.find((e) => e.videoId === "vidBait")!;
    expect(baitVid.warnings).toEqual(expect.arrayContaining(["bait_warning", "nerf_alert", "pob_inflation"]));
  });

  it("adds, persists, lists, and removes custom creators & RSS feeds without mutating bundled data", async () => {
    const dir = mkdtempSync(join(tmpdir(), "exile-mcp-creators-"));
    tempDirs.push(dir);
    const customPath = join(dir, "creators-custom.json");

    const fakeFetch: typeof fetch = (async (url: string | URL | Request) => {
      const s = String(url);
      if (s.includes("@newpoe2creator")) {
        return new Response(
          `<html><head><meta property="og:title" content="NewPoE2Creator - YouTube"/></head><body>{"externalId":"UC1234567890abcdefghij"}</body></html>`,
          { status: 200 },
        );
      }
      return new Response("not found", { status: 404 });
    }) as unknown as typeof fetch;

    const added = await addCustomCreator(
      { youtube: "https://youtube.com/@newpoe2creator", focus: "SSF bossing" },
      { customPath, fetchImpl: fakeFetch },
    );
    expect(added.added).toBe(true);
    expect(added.creator.name).toBe("NewPoE2Creator");
    expect(added.creator.youtube_channel_id).toBe("UC1234567890abcdefghij");

    const rssAdded = await addCustomCreator(
      { name: "PoE2 Blog", feed_url: "https://example.com/poe2/feed.xml" },
      { customPath },
    );
    expect(rssAdded.added).toBe(true);

    const reg = loadCreatorsRegistry({ customPath });
    expect(reg.customCount).toBe(2);
    expect(reg.creators.some((c) => c.name === "NewPoE2Creator" && c.custom)).toBe(true);

    const removed = removeCustomCreator("NewPoE2Creator", { customPath });
    expect(removed.removed).toBe(true);
    expect(loadCreatorsRegistry({ customPath }).customCount).toBe(1);
  });

  it("aggregates live creator pulse and build guides via mocked Atom feeds", async () => {
    const fakeFetch: typeof fetch = (async () =>
      new Response(SAMPLE_ATOM_XML, {
        status: 200,
        headers: { "content-type": "application/atom+xml" },
      })) as unknown as typeof fetch;

    const pulse = await fetchCreatorPulse({
      creators: ["Palsteron"],
      days: 30,
      fetchImpl: fakeFetch,
      customPath: join(tmpdir(), "no-custom.json"),
    });
    expect(pulse.creatorsScanned).toBe(1);
    expect(pulse.creatorsSucceeded).toBe(1);
    expect(pulse.videoCount).toBe(2);
    expect(pulse.breakoutBuilds.some((b) => b.skill === "Freezing Trap" && b.ascendancy === "Infiltrator")).toBe(true);
    expect(pulse.warnings.length).toBeGreaterThanOrEqual(1);

    const guides = await fetchBuildGuides({
      creators: ["Palsteron"],
      ascendancy: "Infiltrator",
      requirePob: true,
      days: 30,
      fetchImpl: fakeFetch,
      customPath: join(tmpdir(), "no-custom.json"),
    });
    expect(guides.guideCount).toBe(1);
    expect(guides.guides[0]!.pobLinks).toEqual(["https://pobb.in/AbCd1234Ef"]);
  });

  it("discovers new untracked YouTube creators from Reddit chatter via YouTube oEmbed", async () => {
    const fakeFetch: typeof fetch = (async (url: string | URL | Request) => {
      const s = String(url);
      if (s.includes("arctic-shift.photon-reddit.com")) {
        return new Response(
          JSON.stringify({
            data: [
              { title: "Insane 1.0 Duelist guide!", url: "https://youtu.be/AbCdEfGhIj1", selftext: "" },
              { title: "Another great video from him", url: "https://www.youtube.com/watch?v=AbCdEfGhIj2", selftext: "" },
              { title: "Fubgun new video", url: "https://youtu.be/FuBgUn12345", selftext: "" },
            ],
          }),
          { status: 200 },
        );
      }
      if (s.includes("FuBgUn12345")) {
        return new Response(
          JSON.stringify({ title: "Fubgun 1.0", author_name: "Fubgun", author_url: "https://www.youtube.com/@fubgun" }),
          { status: 200 },
        );
      }
      return new Response(
        JSON.stringify({
          title: "Duelist 1.0 Master-at-Arms Guide",
          author_name: "HiddenGemPoE2",
          author_url: "https://www.youtube.com/@hiddengempoe2",
        }),
        { status: 200 },
      );
    }) as unknown as typeof fetch;

    const res = await discoverNewCreators({
      fetchImpl: fakeFetch,
      customPath: join(tmpdir(), "no-custom.json"),
    });
    expect(res.alreadyTrackedSkipped).toBe(1);
    expect(res.discovered).toHaveLength(1);
    expect(res.discovered[0]!.name).toBe("HiddenGemPoE2");
    expect(res.discovered[0]!.youtube).toBe("@hiddengempoe2");
    expect(res.discovered[0]!.mentions).toBe(2);
  });

  it("filters pre-1.0 leagues without version numbers and recognizes 1.0 Duelist/Shadow ascendancies and skills", () => {
    expect(isCurrentPoe2Entry("Forbidden Rites Lightning Arrow Deadeye Guide", "PoE 2 build")).toBe(false);
    expect(isCurrentPoe2Entry("Runes of Aldur Spark Stormweaver Starter", "PoE 2 guide")).toBe(false);
    expect(isCurrentPoe2Entry("Fate of the Vaal Blood Mage Boss Killer", "PoE 2 guide")).toBe(false);
    expect(isCurrentPoe2Entry("Rise of the Abyssal Minion Infernalist", "PoE 2 guide")).toBe(false);

    expect(isCurrentPoe2Entry("Master at Arms Sword Starter", "Duelist build")).toBe(true);
    expect(isCurrentPoe2Entry("Knight Parry Tank Guide", "Duelist Sword")).toBe(true);
    expect(isCurrentPoe2Entry("Assassin Dagger Poison Guide", "Shadow")).toBe(true);

    const xml = `<?xml version="1.0" encoding="UTF-8"?>
<feed xmlns:yt="http://www.youtube.com/xml/schemas/2015" xmlns:media="http://search.yahoo.com/mrss/" xmlns="http://www.w3.org/2005/Atom">
  <entry>
    <yt:videoId>vidDuelist</yt:videoId>
    <title>PoE 2 1.0 Duelist Master-at-Arms and Knight Guide</title>
    <link rel="alternate" href="https://www.youtube.com/watch?v=vidDuelist"/>
    <published>2026-12-09T12:00:00+00:00</published>
    <media:group>
      <media:description>Master at Arms and Knight testing Galvanic Rounds and Shockburst Shards.</media:description>
      <media:community><media:statistics views="12000"/></media:community>
    </media:group>
  </entry>
  <entry>
    <yt:videoId>vidTrap10</yt:videoId>
    <title>PoE 2 1.0 Infiltrator Electrocution Trap Starter</title>
    <link rel="alternate" href="https://www.youtube.com/watch?v=vidTrap10"/>
    <published>2026-12-09T12:00:00+00:00</published>
    <media:group>
      <media:description>Electrocution Trap replaces Shrapnel Trap and Dart Trap speculation.</media:description>
      <media:community><media:statistics views="10000"/></media:community>
    </media:group>
  </entry>
</feed>`;

    const entries = parseYoutubeAtomFeed(
      xml,
      { name: "TestCreator", youtube_channel_id: "UCTest123456789012345678", build_rank: 1 },
      { nowMs: Date.parse("2026-12-10T12:00:00Z"), days: 14 },
    );
    expect(entries).toHaveLength(2);

    const duelist = entries.find((e) => e.videoId === "vidDuelist")!;
    expect(duelist.ascendancies).toEqual(expect.arrayContaining(["Duelist", "Master at Arms", "Knight"]));
    expect(duelist.skills).toEqual(expect.arrayContaining(["Galvanic Rounds", "Shockburst Shards"]));

    const trap = entries.find((e) => e.videoId === "vidTrap10")!;
    expect(trap.skills).toContain("Electrocution Trap");
    expect(trap.skills).not.toContain("Shrapnel Trap");
    expect(trap.skills).not.toContain("Dart Trap");
    expect(isCompatibleBuildPair("Infiltrator", "Electrocution Trap")).toBe(true);
  });

  it("matches Eviscerate and Master at Arms in both indexedBuilds and Atom feeds (including description & hyphenated queries)", async () => {
    const xml = `<?xml version="1.0" encoding="UTF-8"?>
<feed xmlns:yt="http://www.youtube.com/xml/schemas/2015" xmlns:media="http://search.yahoo.com/mrss/" xmlns="http://www.w3.org/2005/Atom">
  <entry>
    <yt:videoId>vidEvisc10</yt:videoId>
    <title>PoE 2 1.0 Dual Greentusk Duelist Endgame Guide</title>
    <link rel="alternate" href="https://www.youtube.com/watch?v=vidEvisc10"/>
    <published>2026-12-20T12:00:00+00:00</published>
    <media:group>
      <media:description>Pure Eviscerate Master-at-Arms with Engage, Sandblast, Berserk, Wind Dancer, Herald of Blood, Scavenged Plating, and War Banner. PoB: https://pobb.in/EviscTest10</media:description>
      <media:community><media:statistics views="24000"/></media:community>
    </media:group>
  </entry>
</feed>`;

    const entries = parseYoutubeAtomFeed(
      xml,
      { name: "Palsteron", youtube_channel_id: "UCXp5YOW329ysRDl_LK9P1_g", build_rank: 3 },
      { nowMs: Date.parse("2026-12-21T12:00:00Z"), days: 14 },
    );
    expect(entries).toHaveLength(1);
    expect(entries[0]!.ascendancies).toContain("Master at Arms");
    expect(entries[0]!.skills).toEqual(
      expect.arrayContaining(["Eviscerate", "Engage", "Sandblast", "Berserk", "Wind Dancer", "Herald of Blood", "Scavenged Plating", "War Banner"]),
    );

    const fakeFetch: typeof fetch = (async () =>
      new Response(xml, {
        status: 200,
        headers: { "content-type": "application/atom+xml" },
      })) as unknown as typeof fetch;

    const guides = await fetchBuildGuides({
      creators: ["Palsteron"],
      query: "Eviscerate",
      ascendancy: "Master at Arms",
      days: 30,
      fetchImpl: fakeFetch,
      customPath: join(tmpdir(), "no-custom.json"),
    });
    expect(guides.indexedBuildCount).toBeGreaterThanOrEqual(1);
    expect(guides.indexedBuilds[0]!.id).toBe("pure-eviscerate-master-at-arms-duelist");
    expect(guides.guideCount).toBe(1);
    expect(guides.guides[0]!.pobLinks).toEqual(["https://pobb.in/EviscTest10"]);

    const multiWord = await fetchCreatorPulse({
      creators: ["Palsteron"],
      query: "Eviscerate Master-at-Arms",
      days: 30,
      fetchImpl: fakeFetch,
      customPath: join(tmpdir(), "no-custom.json"),
    });
    expect(multiWord.videoCount).toBe(1);
  });
});
