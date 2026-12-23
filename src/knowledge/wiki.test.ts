import { beforeEach, describe, expect, it, vi } from "vitest";
import { EXILE_MCP_USER_AGENT } from "../net/userAgent.js";
import { clearPoe2WikiCache, fetchPoe2WikiSummary } from "./wiki.js";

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
});
