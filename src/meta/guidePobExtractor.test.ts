import { describe, expect, it, vi } from "vitest";
import { EXILE_MCP_USER_AGENT } from "../net/userAgent.js";
import {
  extractGuideBuildSources,
  extractPobLinksFromText,
  extractPobLinksFromYoutubeHtml,
  fetchYoutubeGuidePobLinks,
  NINJA_BROWSER_EXPORT_HINT,
  normalizeYoutubeWatchUrl,
} from "./guidePobExtractor.js";

function buildYoutubeWatchHtml(opts: {
  videoId?: string;
  title?: string;
  author?: string;
  shortDescription?: string;
  attributedDescription?: {
    content: string;
    commandRuns?: Array<{
      startIndex?: number;
      length?: number;
      onTap?: { innertubeCommand?: { urlEndpoint?: { url: string } } };
    }>;
  };
  extraBodyHtml?: string;
  escapeSlashes?: boolean;
}): string {
  const playerObj =
    opts.shortDescription !== undefined || opts.title !== undefined || opts.author !== undefined
      ? {
          videoDetails: {
            ...(opts.videoId ? { videoId: opts.videoId } : {}),
            ...(opts.title ? { title: opts.title } : {}),
            ...(opts.author ? { author: opts.author } : {}),
            ...(opts.shortDescription !== undefined ? { shortDescription: opts.shortDescription } : {}),
          },
        }
      : null;

  let playerScript = "";
  if (playerObj) {
    let serialized = JSON.stringify(playerObj);
    if (opts.escapeSlashes) {
      serialized = serialized.replace(/\//g, "\\/").replace(/&/g, "\\u0026");
    }
    playerScript = `<script>var ytInitialPlayerResponse = ${serialized};</script>`;
  }

  let initialDataScript = "";
  if (opts.attributedDescription) {
    const initialData = {
      contents: {
        twoColumnWatchNextResults: {
          results: {
            results: {
              contents: [
                {
                  videoSecondaryInfoRenderer: {
                    attributedDescription: opts.attributedDescription,
                  },
                },
              ],
            },
          },
        },
      },
    };
    let serialized = JSON.stringify(initialData);
    if (opts.escapeSlashes) {
      serialized = serialized.replace(/\//g, "\\/").replace(/&/g, "\\u0026");
    }
    initialDataScript = `<script>var ytInitialData = ${serialized};</script>`;
  }

  return `<!doctype html>
<html>
<head>
  <title>${opts.title ? `${opts.title} - YouTube` : "YouTube"}</title>
</head>
<body>
  ${playerScript}
  ${initialDataScript}
  ${opts.extraBodyHtml ?? ""}
</body>
</html>`;
}

describe("extractPobLinksFromText", () => {
  it("extracts and classifies direct PoB, guide/planner, and Cloudflare-gated poe.ninja character URLs", () => {
    const text = [
      "Endgame Crit PoB (1.0.1): https://pobb.in/AbCd1234Ef",
      "Mirror Backup: https://pobbin.com/XyZ98765",
      "Party Share: https://pob.party/share/PartyId42",
      "Direct Codes: https://pob.codes/b/CodeSlot77",
      "Old Paste: https://pastebin.com/raw/PaStE999",
      "Ninja PoB Export: https://poe.ninja/poe2/pob/7a8b9c0d",
      "Maxroll PoB: https://maxroll.gg/poe2/pob/sand99",
      "Mobalytics Export: https://mobalytics.gg/poe2/profile/fubgun/builds/sandblast/pob",
      "Written Guide: https://mobalytics.gg/poe-2/builds/sandblast-deadeye",
      "Maxroll Written Guide: https://maxroll.gg/poe2/build-guides/sandblast-deadeye",
      "Skill DB: https://poe2db.tw/us/Sandblast",
      "Level 98 Autobomber - https://poe.ninja/poe2/profile/dooliss-1234/character/dooliss",
      "Ladder Character: https://poe.ninja/poe2/builds/conquerors/character/dooliss-1234/SandblastKing",
      "Discord: https://discord.gg/poe2",
      "Wrong Game: https://maxroll.gg/d4/build-guides/barbarian",
      "Static Pobb: https://pobb.in/about",
    ].join("\n");

    const res = extractPobLinksFromText(text);

    expect(res.pob_links).toEqual([
      {
        url: "https://pobb.in/AbCd1234Ef",
        provider: "pobb.in",
        direct_fetchable: true,
        requires_browser_export: false,
        label: "Endgame Crit PoB (1.0.1)",
      },
      {
        url: "https://pobbin.com/XyZ98765",
        provider: "pobbin.com",
        direct_fetchable: true,
        requires_browser_export: false,
        label: "Mirror Backup",
      },
      {
        url: "https://pob.party/share/PartyId42",
        provider: "pob.party",
        direct_fetchable: true,
        requires_browser_export: false,
        label: "Party Share",
      },
      {
        url: "https://pob.codes/b/CodeSlot77",
        provider: "pob.codes",
        direct_fetchable: true,
        requires_browser_export: false,
        label: "Direct Codes",
      },
      {
        url: "https://pastebin.com/PaStE999",
        provider: "pastebin.com",
        direct_fetchable: true,
        requires_browser_export: false,
        label: "Old Paste",
      },
      {
        url: "https://poe.ninja/poe2/pob/7a8b9c0d",
        provider: "poe.ninja",
        direct_fetchable: true,
        requires_browser_export: false,
        label: "Ninja PoB Export",
      },
      {
        url: "https://maxroll.gg/poe2/pob/sand99",
        provider: "maxroll.gg",
        direct_fetchable: true,
        requires_browser_export: false,
        label: "Maxroll PoB",
      },
      {
        url: "https://mobalytics.gg/poe2/profile/fubgun/builds/sandblast/pob",
        provider: "mobalytics.gg",
        direct_fetchable: true,
        requires_browser_export: false,
        label: "Mobalytics Export",
      },
    ]);

    expect(res.guide_links).toEqual([
      {
        url: "https://mobalytics.gg/poe-2/builds/sandblast-deadeye",
        provider: "mobalytics.gg",
        direct_fetchable: false,
        requires_browser_export: false,
        label: "Written Guide",
      },
      {
        url: "https://maxroll.gg/poe2/build-guides/sandblast-deadeye",
        provider: "maxroll.gg",
        direct_fetchable: false,
        requires_browser_export: false,
        label: "Maxroll Written Guide",
      },
      {
        url: "https://poe2db.tw/us/Sandblast",
        provider: "poe2db.tw",
        direct_fetchable: false,
        requires_browser_export: false,
        label: "Skill DB",
      },
    ]);

    expect(res.ninja_character_links).toEqual([
      {
        url: "https://poe.ninja/poe2/profile/dooliss-1234/character/dooliss",
        provider: "poe.ninja",
        direct_fetchable: false,
        requires_browser_export: true,
        browser_export_hint: NINJA_BROWSER_EXPORT_HINT,
        character_name: "dooliss",
        label: "Level 98 Autobomber",
      },
      {
        url: "https://poe.ninja/poe2/builds/conquerors/character/dooliss-1234/SandblastKing",
        provider: "poe.ninja",
        direct_fetchable: false,
        requires_browser_export: true,
        browser_export_hint: NINJA_BROWSER_EXPORT_HINT,
        character_name: "SandblastKing",
        label: "Ladder Character",
      },
    ]);

    expect(NINJA_BROWSER_EXPORT_HINT).toContain("Export to PoB");
    expect(NINJA_BROWSER_EXPORT_HINT).toContain("poe2_pob_peer_diff");
  });

  it("decodes JSON escapes, HTML entities, and YouTube /redirect wrappers while deduplicating", () => {
    const rawSnippet = [
      `{"url":"https:\\/\\/www.youtube.com\\/redirect?event=video_description\\u0026redir_token=abc\\u0026q=https%3A%2F%2Fpobb.in%2FExactCase12"}`,
      `<a href="/redirect?event=video_description&amp;redir_token=xyz&amp;q=https%3A%2F%2Fpobb.in%2FExactCase12%2Fraw">Endgame Crit PoB</a>`,
      `http://www.pobb.in/ExactCase12/`,
      `<a href="/redirect?q=https%3A%2F%2Fpoe.ninja%2Fpoe2%2Fprofile%2Fdooliss-1234%2Fcharacter%2Fdooliss">Dooliss Profile</a>`,
      `[Budget Planner](https://maxroll.gg/poe2/planner/sandblast-budget?utm_source=yt)`,
      `https://pobb.in/SuffixCase99 (Level 98 Autobomber)`,
      `PoB: https://pobb.in/FirstOne1 | Guide: https://mobalytics.gg/poe2/builds/second-one`,
    ].join("\n");

    const res = extractPobLinksFromText(rawSnippet);

    expect(res.pob_links).toEqual([
      {
        url: "https://pobb.in/ExactCase12",
        provider: "pobb.in",
        direct_fetchable: true,
        requires_browser_export: false,
        label: "Endgame Crit PoB",
      },
      {
        url: "https://pobb.in/SuffixCase99",
        provider: "pobb.in",
        direct_fetchable: true,
        requires_browser_export: false,
        label: "Level 98 Autobomber",
      },
      {
        url: "https://pobb.in/FirstOne1",
        provider: "pobb.in",
        direct_fetchable: true,
        requires_browser_export: false,
        label: "PoB",
      },
    ]);

    expect(res.guide_links).toEqual([
      {
        url: "https://maxroll.gg/poe2/planner/sandblast-budget",
        provider: "maxroll.gg",
        direct_fetchable: false,
        requires_browser_export: false,
        label: "Budget Planner",
      },
      {
        url: "https://mobalytics.gg/poe2/builds/second-one",
        provider: "mobalytics.gg",
        direct_fetchable: false,
        requires_browser_export: false,
        label: "Guide",
      },
    ]);

    expect(res.ninja_character_links).toHaveLength(1);
    expect(res.ninja_character_links[0]).toMatchObject({
      url: "https://poe.ninja/poe2/profile/dooliss-1234/character/dooliss",
      character_name: "dooliss",
      label: "Dooliss Profile",
      requires_browser_export: true,
      direct_fetchable: false,
    });
  });

  it("does not leak HTML/JSON attribute fragments as labels", () => {
    const rawJson = `{"shortDescription":"https:\\/\\/pobb.in\\/CleanNoLabel1"}`;
    const res = extractPobLinksFromText(rawJson);
    expect(res.pob_links).toHaveLength(1);
    expect(res.pob_links[0]!.url).toBe("https://pobb.in/CleanNoLabel1");
    expect(res.pob_links[0]!.label).toBeUndefined();
  });

  it("distinguishes Mobalytics profile guides vs PoB exports, poe2.ninja aliases, and non-character poe.ninja ladders", () => {
    const text = [
      "Profile Guide: https://mobalytics.gg/poe-2/profile/fubgun/builds/sandblast-deadeye",
      "Profile Export: https://mobalytics.gg/poe2/profile/fubgun/builds/sandblast-deadeye?export=pob",
      "Poe2Ninja PoB: https://poe2.ninja/poe2/pob/AliasPob88",
      "Poe2Ninja Char: https://poe2.ninja/poe2/profile/dooliss-1234/character/dooliss",
      "Ladder Filter: https://poe.ninja/poe2/builds/conquerors?skills=Sandblast",
    ].join("\n");

    const res = extractPobLinksFromText(text);

    expect(res.pob_links.map((l) => l.url)).toEqual([
      "https://mobalytics.gg/poe2/profile/fubgun/builds/sandblast-deadeye?export=pob",
      "https://poe.ninja/poe2/pob/AliasPob88",
    ]);
    expect(res.guide_links.map((l) => l.url)).toEqual([
      "https://mobalytics.gg/poe-2/profile/fubgun/builds/sandblast-deadeye",
      "https://poe.ninja/poe2/builds/conquerors?skills=Sandblast",
    ]);
    expect(res.ninja_character_links.map((l) => l.url)).toEqual([
      "https://poe.ninja/poe2/profile/dooliss-1234/character/dooliss",
    ]);
  });

  it("returns empty arrays for empty text", () => {
    expect(extractPobLinksFromText("")).toEqual({
      pob_links: [],
      guide_links: [],
      ninja_character_links: [],
    });
  });
});

describe("extractPobLinksFromYoutubeHtml", () => {
  it("parses ytInitialPlayerResponse shortDescription with escaped slashes and YouTube redirect links", () => {
    const html = buildYoutubeWatchHtml({
      videoId: "SandVid0001",
      title: "PoE 2 1.0 Crit Sandblast Endgame Guide",
      author: "DoolissGaming",
      escapeSlashes: true,
      shortDescription: [
        "Full 1.0 Sandblast breakdown!",
        "Endgame Crit PoB: https://pobb.in/SandCrit10",
        "Alt PoB: https://www.youtube.com/redirect?event=video_description&redir_token=tok1&q=https%3A%2F%2Fpoe.ninja%2Fpoe2%2Fpob%2FninjaPob42",
        "My Live Character: https://poe.ninja/poe2/profile/dooliss-1234/character/dooliss",
        "Written Guide: https://mobalytics.gg/poe-2/builds/dooliss-sandblast",
        "Maxroll Notes: https://maxroll.gg/poe2/build-guides/sandblast-endgame",
      ].join("\n"),
    });

    const res = extractPobLinksFromYoutubeHtml(html);

    expect(res.video_url).toBe("https://www.youtube.com/watch?v=SandVid0001");
    expect(res.title).toBe("PoE 2 1.0 Crit Sandblast Endgame Guide");
    expect(res.channel).toBe("DoolissGaming");
    expect(res.pob_links.map((l) => ({ url: l.url, label: l.label, direct: l.direct_fetchable }))).toEqual([
      { url: "https://pobb.in/SandCrit10", label: "Endgame Crit PoB", direct: true },
      { url: "https://poe.ninja/poe2/pob/ninjaPob42", label: "Alt PoB", direct: true },
    ]);
    expect(res.guide_links.map((l) => ({ url: l.url, direct: l.direct_fetchable }))).toEqual([
      { url: "https://mobalytics.gg/poe-2/builds/dooliss-sandblast", direct: false },
      { url: "https://maxroll.gg/poe2/build-guides/sandblast-endgame", direct: false },
    ]);
    expect(res.ninja_character_links).toHaveLength(1);
    expect(res.ninja_character_links[0]).toMatchObject({
      url: "https://poe.ninja/poe2/profile/dooliss-1234/character/dooliss",
      character_name: "dooliss",
      label: "My Live Character",
      requires_browser_export: true,
      direct_fetchable: false,
    });
  });

  it("reconstructs truncated URLs from attributedDescription.commandRuns in ytInitialData", () => {
    const content =
      "Level 98 Autobomber: poe.ninja/poe2/profile/dooliss-1234/character/doo...\n" +
      "Budget PoB: pobb.in/Auto98...";
    const ninjaSlice = "poe.ninja/poe2/profile/dooliss-1234/character/doo...";
    const pobSlice = "pobb.in/Auto98...";

    const html = buildYoutubeWatchHtml({
      videoId: "SandVid0002",
      title: "Level 98 Sandblast Autobomber",
      author: "AutobombCreator",
      attributedDescription: {
        content,
        commandRuns: [
          {
            startIndex: content.indexOf(ninjaSlice),
            length: ninjaSlice.length,
            onTap: {
              innertubeCommand: {
                urlEndpoint: {
                  url: "/redirect?event=video_description&q=https%3A%2F%2Fpoe.ninja%2Fpoe2%2Fprofile%2Fdooliss-1234%2Fcharacter%2Fdooliss",
                },
              },
            },
          },
          {
            startIndex: content.indexOf(pobSlice),
            length: pobSlice.length,
            onTap: {
              innertubeCommand: {
                urlEndpoint: {
                  url: "/redirect?event=video_description&q=https%3A%2F%2Fpobb.in%2FAuto98FullId",
                },
              },
            },
          },
        ],
      },
    });

    const res = extractPobLinksFromYoutubeHtml(html, "https://youtu.be/SandVid0002");

    expect(res.video_url).toBe("https://www.youtube.com/watch?v=SandVid0002");
    expect(res.pob_links).toEqual([
      {
        url: "https://pobb.in/Auto98FullId",
        provider: "pobb.in",
        direct_fetchable: true,
        requires_browser_export: false,
        label: "Budget PoB",
      },
    ]);
    expect(res.ninja_character_links).toHaveLength(1);
    expect(res.ninja_character_links[0]).toMatchObject({
      url: "https://poe.ninja/poe2/profile/dooliss-1234/character/dooliss",
      character_name: "dooliss",
      label: "Level 98 Autobomber",
      requires_browser_export: true,
    });
  });

  it("falls back to og:description, og:title, and itemprop channel metadata when JSON blocks are absent", () => {
    const html = `<!doctype html>
<html>
<head>
  <meta property="og:title" content="Budget Sandblast Starter - YouTube" />
  <meta content="Starter PoB: https://pobb.in/Fallback101 &amp; Guide: https://maxroll.gg/poe2/build-guides/budget-sandblast" property="og:description" />
  <link itemprop="name" content="FallbackChannel" />
</head>
<body></body>
</html>`;

    const res = extractPobLinksFromYoutubeHtml(html, "https://www.youtube.com/shorts/ShortVid123");

    expect(res.video_url).toBe("https://www.youtube.com/watch?v=ShortVid123");
    expect(res.title).toBe("Budget Sandblast Starter");
    expect(res.channel).toBe("FallbackChannel");
    expect(res.pob_links).toEqual([
      {
        url: "https://pobb.in/Fallback101",
        provider: "pobb.in",
        direct_fetchable: true,
        requires_browser_export: false,
        label: "Starter PoB",
      },
    ]);
    expect(res.guide_links).toEqual([
      {
        url: "https://maxroll.gg/poe2/build-guides/budget-sandblast",
        provider: "maxroll.gg",
        direct_fetchable: false,
        requires_browser_export: false,
        label: "Guide",
      },
    ]);
  });
});

describe("normalizeYoutubeWatchUrl", () => {
  it("normalizes watch, youtu.be, shorts, live, embed, and bare 11-char IDs", () => {
    expect(normalizeYoutubeWatchUrl("https://www.youtube.com/watch?v=AbCdEfGhI12&t=42s")).toEqual({
      videoId: "AbCdEfGhI12",
      watchUrl: "https://www.youtube.com/watch?v=AbCdEfGhI12",
    });
    expect(normalizeYoutubeWatchUrl("https://youtu.be/AbCdEfGhI12?si=xyz")).toEqual({
      videoId: "AbCdEfGhI12",
      watchUrl: "https://www.youtube.com/watch?v=AbCdEfGhI12",
    });
    expect(normalizeYoutubeWatchUrl("https://m.youtube.com/shorts/AbCdEfGhI12")).toEqual({
      videoId: "AbCdEfGhI12",
      watchUrl: "https://www.youtube.com/watch?v=AbCdEfGhI12",
    });
    expect(normalizeYoutubeWatchUrl("https://youtube.com/live/AbCdEfGhI12")).toEqual({
      videoId: "AbCdEfGhI12",
      watchUrl: "https://www.youtube.com/watch?v=AbCdEfGhI12",
    });
    expect(normalizeYoutubeWatchUrl("AbCdEfGhI12")).toEqual({
      videoId: "AbCdEfGhI12",
      watchUrl: "https://www.youtube.com/watch?v=AbCdEfGhI12",
    });
  });

  it("rejects non-YouTube hosts and malformed video IDs", () => {
    expect(normalizeYoutubeWatchUrl("https://evil.example/watch?v=AbCdEfGhI12")).toBeNull();
    expect(normalizeYoutubeWatchUrl("http://127.0.0.1:8080/watch?v=AbCdEfGhI12")).toBeNull();
    expect(normalizeYoutubeWatchUrl("https://www.youtube.com/watch?v=short")).toBeNull();
    expect(normalizeYoutubeWatchUrl("not-a-valid-id")).toBeNull();
    expect(normalizeYoutubeWatchUrl("")).toBeNull();
  });
});

describe("fetchYoutubeGuidePobLinks", () => {
  it("batch-fetches normalized URLs, deduplicates links across videos, and collects failed_urls gracefully", async () => {
    const htmlByVideoId: Record<string, string> = {
      SandVid0001: buildYoutubeWatchHtml({
        videoId: "SandVid0001",
        title: "Sandblast Video 1",
        author: "CreatorOne",
        shortDescription: [
          "Endgame Crit PoB: https://pobb.in/SharedPoB10",
          "Character: https://poe.ninja/poe2/profile/dooliss-1234/character/dooliss",
        ].join("\n"),
      }),
      SandVid0002: buildYoutubeWatchHtml({
        videoId: "SandVid0002",
        title: "Sandblast Video 2",
        author: "CreatorTwo",
        shortDescription: [
          "https://pobb.in/SharedPoB10",
          "Maxroll PoB: https://maxroll.gg/poe2/pob/sandMax2",
          "Written Guide: https://mobalytics.gg/poe-2/builds/sandblast-two",
        ].join("\n"),
      }),
      SandVid0003: buildYoutubeWatchHtml({
        videoId: "SandVid0003",
        title: "Sandblast Short 3",
        author: "CreatorThree",
        shortDescription: "Quick PoB: https://poe.ninja/poe2/pob/shortNinja3",
      }),
    };

    const seenHeaders: Array<HeadersInit | undefined> = [];
    const seenUrls: string[] = [];

    const mockFetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
      const url = typeof input === "string" ? input : input.toString();
      seenUrls.push(url);
      seenHeaders.push(init?.headers);
      expect(init?.signal).toBeInstanceOf(AbortSignal);

      const id = new URL(url).searchParams.get("v") ?? "";
      if (id === "FailHttp429") {
        return new Response("Too Many Requests", { status: 429 });
      }
      if (id === "FailNet0001") {
        throw new Error("ECONNRESET");
      }
      if (id === "FailHuge001") {
        return new Response("x".repeat(4096), {
          status: 200,
          headers: { "content-length": "4096" },
        });
      }
      const html = htmlByVideoId[id];
      if (!html) return new Response("Not Found", { status: 404 });
      return new Response(html, { status: 200, headers: { "content-type": "text/html; charset=utf-8" } });
    });

    const result = await fetchYoutubeGuidePobLinks(
      [
        "https://www.youtube.com/watch?v=SandVid0001",
        "https://youtu.be/SandVid0001", // duplicate video ID -> skipped
        "https://youtu.be/SandVid0002",
        "https://www.youtube.com/shorts/SandVid0003",
        "FailHttp429",
        "FailNet0001",
        "FailHuge001",
        "https://127.0.0.1/not-youtube",
      ],
      {
        fetchFn: mockFetch,
        maxBytes: 2048,
        timeoutMs: 5000,
      },
    );

    // Non-YouTube URL and duplicate video ID must never trigger fetches.
    expect(seenUrls).toHaveLength(6);
    expect(seenUrls).not.toContain("https://127.0.0.1/not-youtube");

    // Default User-Agent resolves via resolveUserAgent.
    for (const h of seenHeaders) {
      const ua = (h as Record<string, string>)["user-agent"];
      expect(ua).toBe(EXILE_MCP_USER_AGENT);
    }

    expect(result.videos.map((v) => v.title)).toEqual([
      "Sandblast Video 1",
      "Sandblast Video 2",
      "Sandblast Short 3",
    ]);

    // Deduplicated across videos with source attribution.
    expect(result.pob_links).toEqual([
      {
        url: "https://pobb.in/SharedPoB10",
        provider: "pobb.in",
        direct_fetchable: true,
        requires_browser_export: false,
        label: "Endgame Crit PoB",
        source_video_url: "https://www.youtube.com/watch?v=SandVid0001",
        source_video_title: "Sandblast Video 1",
      },
      {
        url: "https://maxroll.gg/poe2/pob/sandMax2",
        provider: "maxroll.gg",
        direct_fetchable: true,
        requires_browser_export: false,
        label: "Maxroll PoB",
        source_video_url: "https://www.youtube.com/watch?v=SandVid0002",
        source_video_title: "Sandblast Video 2",
      },
      {
        url: "https://poe.ninja/poe2/pob/shortNinja3",
        provider: "poe.ninja",
        direct_fetchable: true,
        requires_browser_export: false,
        label: "Quick PoB",
        source_video_url: "https://www.youtube.com/watch?v=SandVid0003",
        source_video_title: "Sandblast Short 3",
      },
    ]);

    expect(result.guide_links).toHaveLength(1);
    expect(result.guide_links[0]).toMatchObject({
      url: "https://mobalytics.gg/poe-2/builds/sandblast-two",
      direct_fetchable: false,
      source_video_title: "Sandblast Video 2",
    });

    expect(result.ninja_character_links).toHaveLength(1);
    expect(result.ninja_character_links[0]).toMatchObject({
      url: "https://poe.ninja/poe2/profile/dooliss-1234/character/dooliss",
      requires_browser_export: true,
      character_name: "dooliss",
      source_video_title: "Sandblast Video 1",
    });

    expect(result.failed_urls).toHaveLength(4);
    expect(result.failed_urls[0]).toMatchObject({
      url: "FailHttp429",
      normalized_url: "https://www.youtube.com/watch?v=FailHttp429",
    });
    expect(result.failed_urls[0]!.error).toContain("429");
    expect(result.failed_urls[1]!.error).toContain("ECONNRESET");
    expect(result.failed_urls[2]!.error).toContain("safety limit");
    expect(result.failed_urls[3]).toEqual({
      url: "https://127.0.0.1/not-youtube",
      error: "Invalid or unsupported YouTube video URL/ID",
    });
  });

  it("enforces concurrency cap <= 3 and respects custom userAgent override", async () => {
    let inFlight = 0;
    let peakInFlight = 0;

    const mockFetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
      expect((init?.headers as Record<string, string>)["user-agent"]).toBe("custom-agent/1.0");
      inFlight++;
      peakInFlight = Math.max(peakInFlight, inFlight);
      await new Promise((resolve) => setTimeout(resolve, 15));
      inFlight--;
      const id = new URL(input.toString()).searchParams.get("v")!;
      return new Response(
        buildYoutubeWatchHtml({
          videoId: id,
          title: `Video ${id}`,
          shortDescription: `PoB: https://pobb.in/${id}`,
        }),
        { status: 200 },
      );
    });

    const ids = [
      "VideoId0001",
      "VideoId0002",
      "VideoId0003",
      "VideoId0004",
      "VideoId0005",
      "VideoId0006",
    ];
    // Passing concurrency: 99 must still clamp to <= 3.
    const res = await fetchYoutubeGuidePobLinks(ids, {
      fetchFn: mockFetch,
      userAgent: "custom-agent/1.0",
      concurrency: 99,
    });

    expect(peakInFlight).toBeLessThanOrEqual(3);
    expect(res.videos).toHaveLength(6);
    expect(res.pob_links).toHaveLength(6);
    expect(res.failed_urls).toEqual([]);
  });

  it("handles an empty URL list without invoking fetch", async () => {
    const mockFetch = vi.fn();
    const res = await fetchYoutubeGuidePobLinks([], { fetchFn: mockFetch });
    expect(mockFetch).not.toHaveBeenCalled();
    expect(res).toEqual({
      videos: [],
      failed_urls: [],
      pob_links: [],
      guide_links: [],
      ninja_character_links: [],
    });
  });
});

describe("extractGuideBuildSources", () => {
  const mobalyticsUrl = "https://mobalytics.gg/poe-2/profile/fubgun/builds/fubgun-sandblast-master-at-arms";
  const youtubeShortUrl = "https://youtu.be/WHYBQtFY4Uw";

  function buildMobalyticsHtml(): string {
    const state = {
      poe2State: {
        apollo: {
          graphqlV2: {
            queries: [
              { queryKey: ["Session"], state: { data: [{ viewer: null }] } },
              { queryKey: ["Nav"], state: { data: [{ links: [] }] } },
              {
                queryKey: ["UserGeneratedDocumentBySlugifiedName"],
                state: {
                  data: [
                    {
                      game: {
                        documents: {
                          userGeneratedDocumentBySlugifiedName: {
                            name: "Fubgun Sandblast Master-at-Arms",
                            author: { displayName: "Fubgun" },
                            patch: "1.0.1",
                            data: {
                              data: {
                                className: "Mercenary",
                                ascendancy: "Master-at-Arms",
                                buildVariants: [
                                  {
                                    name: "Endgame / Non-Temporalis",
                                    slug: "endgame-non-temporalis",
                                    pobCode: "eNrNonTempCode111",
                                    solvedExileLink: "https://solvedexile.com/b/non-temp",
                                    passiveTree: {
                                      mainNodeIds: [10, 20],
                                      weaponSet1NodeIds: [30],
                                      weaponSet2NodeIds: [40],
                                      weaponSet3NodeIds: [50],
                                    },
                                    skillGroups: [
                                      { activeSkill: "Sandblast", supports: ["Fork", "Scattershot"], weaponSets: [1] },
                                    ],
                                    equipment: [
                                      { slot: "Weapon 1", name: "Stormspine", rarity: "Rare", baseType: "Gemini Crossbow" },
                                    ],
                                  },
                                  {
                                    name: "Temporalis",
                                    slug: "temporalis",
                                    pobCode: "eNrTempCode222",
                                    solvedExileLink: "https://solvedexile.com/b/temp",
                                    passiveTree: {
                                      mainNodeIds: [10, 21],
                                      weaponSet1NodeIds: [31],
                                      weaponSet2NodeIds: [41],
                                      weaponSet3NodeIds: [51],
                                    },
                                    skillGroups: [
                                      { activeSkill: "Blink", supports: ["Second Wind"], weaponSets: [2] },
                                    ],
                                    equipment: [
                                      { slot: "Body Armour", name: "Temporalis", rarity: "Unique", baseType: "Silk Robe" },
                                    ],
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
              },
            ],
          },
        },
      },
    };
    return `<!doctype html><html><body><script>window.__PRELOADED_STATE__ = ${JSON.stringify(state)};</script></body></html>`;
  }

  it("extracts YouTube guide/PoB/ninja links and fetches linked Mobalytics variants in a single call", async () => {
    const ytHtml = buildYoutubeWatchHtml({
      videoId: "WHYBQtFY4Uw",
      title: "Sandblast Master-at-Arms Guide",
      author: "Fubgun",
      shortDescription: [
        `Mobalytics Build: ${mobalyticsUrl}`,
        "Maxroll Notes: https://maxroll.gg/poe2/build-guides/sandblast-notes",
        "Direct PoB: https://pobb.in/SandblastPoB1",
        "Live Ladder: https://poe.ninja/poe2/profile/fubgun-1234/character/fubgun",
      ].join("\n"),
    });

    const requestedUrls: string[] = [];
    const mockFetch = vi.fn(async (input: RequestInfo | URL): Promise<Response> => {
      const url = typeof input === "string" ? input : input.toString();
      requestedUrls.push(url);
      if (url.includes("youtube.com/watch?v=WHYBQtFY4Uw")) {
        return new Response(ytHtml, { status: 200, headers: { "content-type": "text/html" } });
      }
      if (url === mobalyticsUrl) {
        return new Response(buildMobalyticsHtml(), { status: 200, headers: { "content-type": "text/html" } });
      }
      return new Response("Not Found", { status: 404 });
    });

    const res = await extractGuideBuildSources(youtubeShortUrl, { fetchFn: mockFetch });

    expect(requestedUrls).toEqual([
      "https://www.youtube.com/watch?v=WHYBQtFY4Uw",
      mobalyticsUrl,
    ]);
    expect(res.videos).toHaveLength(1);
    expect(res.pob_links.map((l) => l.url)).toEqual(["https://pobb.in/SandblastPoB1"]);
    expect(res.guide_links.map((l) => l.url)).toEqual([
      mobalyticsUrl,
      "https://maxroll.gg/poe2/build-guides/sandblast-notes",
    ]);
    expect(res.ninja_character_links).toHaveLength(1);
    expect(res.failed_mobalytics_guides).toEqual([]);
    expect(res.mobalytics_guides).toHaveLength(1);
    expect(res.mobalytics_variants.map((v) => v.variant_name)).toEqual([
      "Endgame / Non-Temporalis",
      "Temporalis",
    ]);
    expect(res.mobalytics_variants[0]).toMatchObject({
      guide_title: "Fubgun Sandblast Master-at-Arms",
      guide_author: "Fubgun",
      variant_slug: "endgame-non-temporalis",
      pob_code: "eNrNonTempCode111",
      solved_exile_link: "https://solvedexile.com/b/non-temp",
      passive_tree: {
        mainNodeIds: [10, 20],
        weaponSet1NodeIds: [30],
        weaponSet2NodeIds: [40],
        weaponSet3NodeIds: [50],
      },
    });
    expect(res.mobalytics_variants[1]).toMatchObject({
      variant_name: "Temporalis",
      pob_code: "eNrTempCode222",
      solved_exile_link: "https://solvedexile.com/b/temp",
    });
  });

  it("preserves YouTube links when Mobalytics guide is Cloudflare-gated", async () => {
    const ytHtml = buildYoutubeWatchHtml({
      videoId: "WHYBQtFY4Uw",
      title: "Sandblast Guide",
      author: "Fubgun",
      shortDescription: [
        `Guide: ${mobalyticsUrl}`,
        "PoB: https://pobb.in/SandblastPoB1",
      ].join("\n"),
    });

    const mockFetch = vi.fn(async (input: RequestInfo | URL): Promise<Response> => {
      const url = typeof input === "string" ? input : input.toString();
      if (url.includes("youtube.com")) {
        return new Response(ytHtml, { status: 200 });
      }
      return new Response("<html><title>Just a moment...</title></html>", {
        status: 403,
        headers: { "cf-mitigated": "challenge", server: "cloudflare", "content-type": "text/html" },
      });
    });

    const res = await extractGuideBuildSources(youtubeShortUrl, { fetchFn: mockFetch });
    expect(res.pob_links.map((l) => l.url)).toEqual(["https://pobb.in/SandblastPoB1"]);
    expect(res.mobalytics_guides).toEqual([]);
    expect(res.mobalytics_variants).toEqual([]);
    expect(res.failed_mobalytics_guides).toHaveLength(1);
    expect(res.failed_mobalytics_guides[0]!.url).toBe(mobalyticsUrl);
    expect(res.failed_mobalytics_guides[0]!.error).toMatch(/Cloudflare\/anti-bot gated/i);
  });

  it("deduplicates direct Mobalytics URLs against YouTube-discovered links and supports fetchMobalyticsGuides: false", async () => {
    const ytHtml = buildYoutubeWatchHtml({
      videoId: "WHYBQtFY4Uw",
      title: "Sandblast Guide",
      shortDescription: `Guide: ${mobalyticsUrl}`,
    });

    const mockFetch = vi.fn(async (input: RequestInfo | URL): Promise<Response> => {
      const url = typeof input === "string" ? input : input.toString();
      if (url.includes("youtube.com")) return new Response(ytHtml, { status: 200 });
      return new Response(buildMobalyticsHtml(), { status: 200 });
    });

    const resDedup = await extractGuideBuildSources(
      [youtubeShortUrl, `${mobalyticsUrl}?utm_source=paste`, "https://evil.example/nope"],
      { fetchFn: mockFetch },
    );
    expect(mockFetch).toHaveBeenCalledTimes(2);
    expect(resDedup.mobalytics_guides).toHaveLength(1);
    expect(resDedup.failed_urls).toEqual([
      {
        url: "https://evil.example/nope",
        error: "Invalid or unsupported YouTube or Mobalytics PoE 2 URL",
      },
    ]);

    const mockFetchNoMoba = vi.fn(async () => new Response(ytHtml, { status: 200 }));
    const resSkipped = await extractGuideBuildSources(youtubeShortUrl, {
      fetchFn: mockFetchNoMoba,
      fetchMobalyticsGuides: false,
    });
    expect(mockFetchNoMoba).toHaveBeenCalledTimes(1);
    expect(resSkipped.guide_links.map((l) => l.url)).toEqual([mobalyticsUrl]);
    expect(resSkipped.mobalytics_guides).toEqual([]);
  });
});
