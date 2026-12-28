import { beforeEach, describe, expect, it, vi } from "vitest";
import { EXILE_MCP_USER_AGENT } from "../net/userAgent.js";
import {
  cleanCargoHtml,
  clearPoe2WikiCache,
  escapeCargo,
  fetchPoe2WikiPage,
  fetchPoe2WikiSummary,
  htmlToWikiMarkdown,
  queryPoe2WikiCargo,
  selectMarkdownSections,
} from "./wiki.js";

function mockFetch(pages?: Record<string, unknown>) {
  return vi.fn(async (_url: string | URL | Request) => {
    const body = {
      query: {
        pages: pages ?? {
          "42": { pageid: 42, index: 1, title: "Spark", extract: "Spark fires projectiles." },
        },
      },
    };
    return { ok: true, status: 200, json: async () => body } as Response;
  });
}

describe("fetchPoe2WikiSummary", () => {
  beforeEach(() => clearPoe2WikiCache());

  it("uses one generator=search request with prop=extracts and sends the User-Agent", async () => {
    const f = mockFetch();
    const r = await fetchPoe2WikiSummary("Spark", { fetchImpl: f as unknown as typeof fetch });
    expect(r?.title).toBe("Spark");
    expect(r?.extract).toContain("projectiles");
    expect(r?.url).toBe("https://www.poe2wiki.net/wiki/Spark");
    expect(f).toHaveBeenCalledTimes(1);
    const url = String(f.mock.calls[0]![0]);
    expect(url).toContain("action=query");
    expect(url).toContain("generator=search");
    expect(url).toContain("gsrsearch=Spark");
    expect(url).toContain("prop=extracts");
    expect(url).not.toContain("list=search");
    const init = f.mock.calls[0]![1] as unknown as RequestInit;
    expect((init.headers as Record<string, string>)["User-Agent"]).toBe(EXILE_MCP_USER_AGENT);
  });

  it("picks the lowest-index page with an extract when generator returns several", async () => {
    const f = mockFetch({
      "2": { index: 2, title: "Spark (support)", extract: "Support gem." },
      "1": { index: 1, title: "Spark", extract: "Spark fires projectiles." },
      "3": { index: 3, title: "Empty", extract: "   " },
    });
    const r = await fetchPoe2WikiSummary("Spark", { fetchImpl: f as unknown as typeof fetch });
    expect(f).toHaveBeenCalledTimes(1);
    expect(r?.title).toBe("Spark");
  });

  it("serves repeat queries from cache without another request", async () => {
    const f = mockFetch();
    await fetchPoe2WikiSummary("Spark", { fetchImpl: f as unknown as typeof fetch });
    await fetchPoe2WikiSummary("spark", { fetchImpl: f as unknown as typeof fetch });
    expect(f).toHaveBeenCalledTimes(1);
  });

  it("returns null on empty query, missing pages, HTTP 500, and timeout, never throws", async () => {
    const f = mockFetch();
    expect(await fetchPoe2WikiSummary("   ", { fetchImpl: f as unknown as typeof fetch })).toBeNull();
    expect(f).not.toHaveBeenCalled();

    const noPages = mockFetch({});
    expect(await fetchPoe2WikiSummary("nopages", { fetchImpl: noPages as unknown as typeof fetch })).toBeNull();

    const f500 = vi.fn(async () => ({ ok: false, status: 500, json: async () => ({}) }) as Response);
    expect(await fetchPoe2WikiSummary("x500", { fetchImpl: f500 as unknown as typeof fetch })).toBeNull();
    const slow = vi.fn(
      (_u: unknown, init?: RequestInit) =>
        new Promise<Response>((_res, rej) => init?.signal?.addEventListener("abort", () => rej(new Error("aborted")))),
    );
    expect(await fetchPoe2WikiSummary("slow", { fetchImpl: slow as unknown as typeof fetch, timeoutMs: 20 })).toBeNull();
  });

  it("enriches the top hit with full-page markdown when fullPage: true is passed", async () => {
    const f = vi.fn(async (url: string | URL | Request) => {
      const s = String(url);
      if (s.includes("action=query")) {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            query: { pages: { "42": { index: 1, title: "Spark", extract: "Intro extract." } } },
          }),
        } as Response;
      }
      return {
        ok: true,
        status: 200,
        json: async () => ({
          parse: {
            title: "Spark",
            text: "<h2>Stats</h2><table><tr><th>Level</th><th>Mana</th></tr><tr><td>1</td><td>10</td></tr></table>",
          },
        }),
      } as Response;
    });

    const r = await fetchPoe2WikiSummary("Spark", {
      fetchImpl: f as unknown as typeof fetch,
      fullPage: true,
    });
    expect(r?.title).toBe("Spark");
    expect(r?.extract).toBe("Intro extract.");
    expect(r?.markdown).toContain("| Level | Mana |");
    expect(r?.markdown).toContain("| 1 | 10 |");
    expect(r?.truncated).toBe(false);
    expect(f).toHaveBeenCalledTimes(2);
  });
});

describe("htmlToWikiMarkdown", () => {
  it("skips script/style/noscript/sup, mw-editsection, navbox, and #toc while preserving GFM tables", () => {
    const html = `
      <div id="toc"><h2>Contents</h2><ul><li>1 Intro</li></ul></div>
      <style>.x { color: red; }</style>
      <script>if (a < b) { console.log(1); }</script>
      <noscript>Enable JS</noscript>
      <h2>Overview<span class="mw-editsection">[edit | edit source]</span></h2>
      <p>Spark fires projectiles<sup>[1]</sup> and costs Spirit&nbsp;&amp; Mana.</p>
      <ul><li>First item [edit]</li><li>Second item</li></ul>
      <table class="wikitable">
        <tr><th>Level</th><th>Damage | Type</th></tr>
        <tr><td>1</td><td>10-20 | Lightning</td></tr>
        <tr><td>2</td></tr>
      </table>
      <div class="navbox"><table><tr><td>Ignored Nav</td></tr></table></div>
    `;

    const md = htmlToWikiMarkdown(html);
    expect(md).not.toContain("Contents");
    expect(md).not.toContain("color: red");
    expect(md).not.toContain("console.log");
    expect(md).not.toContain("Enable JS");
    expect(md).not.toContain("[1]");
    expect(md).not.toContain("[edit");
    expect(md).not.toContain("Ignored Nav");
    expect(md).toContain("## Overview");
    expect(md).toContain("Spirit & Mana.");
    expect(md).toContain("- First item");
    expect(md).toContain("| Level | Damage / Type |");
    expect(md).toContain("| --- | --- |");
    expect(md).toContain("| 1 | 10-20 / Lightning |");
    expect(md).toContain("| 2 |  |");
    expect(md).not.toMatch(/\n{3,}/);
  });
});

describe("selectMarkdownSections", () => {
  it("strips image-only lines, prioritizes keyword/focus sections, and restores document order", () => {
    const md = [
      "Intro paragraph about the build.",
      "![Icon](https://example.com/icon.png)",
      "",
      "## Lore and History",
      "A".repeat(400),
      "",
      "## Gear Priorities",
      "Bow and quiver stats.",
      "",
      "## Endgame Notes",
      "Bossing and defence notes.",
      "",
      "## Trivia",
      "C".repeat(400),
      "",
      "## Ascendancy Path",
      "Take Deadeye Tailwind for frenzy scaling.",
    ].join("\n");

    const selected = selectMarkdownSections(md, 260, "frenzy tailwind");
    expect(selected.truncated).toBe(true);
    expect(selected.markdown).not.toContain("![Icon]");
    expect(selected.markdown).toContain("Intro paragraph about the build.");
    expect(selected.markdown).toContain("## Gear Priorities");
    expect(selected.markdown).toContain("## Ascendancy Path");
    expect(selected.markdown.indexOf("## Gear Priorities")).toBeLessThan(selected.markdown.indexOf("## Ascendancy Path"));
    expect(selected.markdown).not.toContain("## Lore and History");
    expect(selected.markdown).toContain("[...section-filtered for token budget]");
    expect(selected.markdown).not.toMatch(/\n{3,}/);
  });

  it("returns cleaned markdown untouched with truncated: false when within budget", () => {
    const md = "Intro\n![Banner](https://example.com/banner.png)\n\n\n\nBody";
    expect(selectMarkdownSections(md, 500)).toEqual({ markdown: "Intro\n\nBody", truncated: false });
  });

  it("reports truncated: true even when the appended marker pushes length past original near maxChars", () => {
    const md = "Intro text.\n\n## Details\n" + "X".repeat(20);
    const res = selectMarkdownSections(md, md.length - 5);
    expect(res.truncated).toBe(true);
    expect(res.markdown.length).toBeGreaterThan(md.length);
  });

  it("handles non-finite maxChars safely in selectMarkdownSections", () => {
    const md = "Short intro";
    expect(selectMarkdownSections(md, Number.NaN)).toEqual({ markdown: "Short intro", truncated: false });
  });
});

describe("fetchPoe2WikiPage", () => {
  beforeEach(() => clearPoe2WikiCache());

  it("calls action=parse with expected flags, caches full markdown, and applies truncation per call", async () => {
    const longHtml = `
      <p>Intro text.</p>
      <h2>Lore</h2><p>${"L".repeat(300)}</p>
      <h2>Weapon Stats</h2><p>${"W".repeat(80)}</p>
    `;
    const f = vi.fn(async () => ({
      ok: true,
      status: 200,
      json: async () => ({ parse: { title: "Widowhail", text: longHtml } }),
    })) as unknown as typeof fetch;

    const full = await fetchPoe2WikiPage("Widowhail", { fetchImpl: f });
    const short = await fetchPoe2WikiPage("widowhail", { fetchImpl: f, maxChars: 220, focusHint: "weapon" });

    expect(f).toHaveBeenCalledTimes(1);
    const calledUrl = String((f as unknown as ReturnType<typeof vi.fn>).mock.calls[0]![0]);
    expect(calledUrl).toContain("action=parse");
    expect(calledUrl).toContain("prop=text|displaytitle");
    expect(calledUrl).toContain("redirects=1");
    expect(calledUrl).toContain("disableeditsection=1");
    expect(calledUrl).toContain("disabletoc=1");
    expect(calledUrl).toContain("formatversion=2");

    expect(full?.title).toBe("Widowhail");
    expect(full?.truncated).toBe(false);
    expect(short?.truncated).toBe(true);
    expect(short?.markdown).toContain("## Weapon Stats");
  });

  it("returns null on API error or empty title", async () => {
    const f = vi.fn(async () => ({
      ok: true,
      status: 200,
      json: async () => ({ error: { code: "missingtitle" } }),
    })) as unknown as typeof fetch;
    expect(await fetchPoe2WikiPage("", { fetchImpl: f })).toBeNull();
    expect(await fetchPoe2WikiPage("DoesNotExist", { fetchImpl: f })).toBeNull();
  });
});

describe("Cargo helpers", () => {
  beforeEach(() => clearPoe2WikiCache());

  it("escapes backslashes and single quotes for Cargo WHERE clauses", () => {
    expect(escapeCargo("  Atziri's \\ Disdain  ")).toBe("Atziri\\'s \\\\ Disdain");
  });

  it("decodes HTML entities before handling <br> and stripping tags", () => {
    const raw = "Atziri&#039;s Disdain&lt;br/&gt;&lt;span class=&quot;mod&quot;&gt;+50 to &amp; Life&lt;/span&gt;";
    expect(cleanCargoHtml(raw)).toBe("Atziri's Disdain\n+50 to & Life");
    expect(cleanCargoHtml(null)).toBe("");
    expect(cleanCargoHtml("")).toBe("");
  });

  it("queries action=cargoquery and caches results", async () => {
    const f = vi.fn(async () => ({
      ok: true,
      status: 200,
      json: async () => ({
        cargoquery: [{ title: { name: "Widowhail", rarity: "Unique" } }],
      }),
    })) as unknown as typeof fetch;

    const rows1 = await queryPoe2WikiCargo(
      { tables: "items", fields: "name,rarity", where: `name='${escapeCargo("Widowhail")}'`, limit: 5 },
      { fetchImpl: f },
    );
    const rows2 = await queryPoe2WikiCargo(
      { tables: "items", fields: "name,rarity", where: `name='${escapeCargo("Widowhail")}'`, limit: 5 },
      { fetchImpl: f },
    );

    expect(rows1).toEqual([{ name: "Widowhail", rarity: "Unique" }]);
    expect(rows2).toEqual(rows1);
    expect(f).toHaveBeenCalledTimes(1);
    const calledUrl = String((f as unknown as ReturnType<typeof vi.fn>).mock.calls[0]![0]);
    expect(calledUrl).toContain("action=cargoquery");
    expect(calledUrl).toContain("tables=items");
    expect(calledUrl).toContain("limit=5");
  });

  it("guards non-finite limit in queryPoe2WikiCargo and falls back to 8", async () => {
    const f = vi.fn(async () => ({
      ok: true,
      status: 200,
      json: async () => ({ cargoquery: [] }),
    })) as unknown as typeof fetch;

    await queryPoe2WikiCargo(
      { tables: "items", fields: "name", limit: Number.NaN },
      { fetchImpl: f },
    );
    const calledUrl = String((f as unknown as ReturnType<typeof vi.fn>).mock.calls[0]![0]);
    expect(calledUrl).toContain("limit=8");
  });
});
