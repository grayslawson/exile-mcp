import { beforeEach, describe, expect, it, vi } from "vitest";
import { EXILE_MCP_USER_AGENT } from "../net/userAgent.js";
import { clearPoe2WikiCache, fetchPoe2WikiSummary } from "./wiki.js";

function mockFetch() {
  return vi.fn(async (url: string | URL | Request) => {
    const u = String(url);
    const body = u.includes("list=search")
      ? { query: { search: [{ title: "Spark" }] } }
      : { query: { pages: { "1": { title: "Spark", extract: "Spark fires projectiles." } } } };
    return { ok: true, status: 200, json: async () => body } as Response;
  });
}

describe("fetchPoe2WikiSummary", () => {
  beforeEach(() => clearPoe2WikiCache());

  it("returns a summary from mocked API and sends the User-Agent", async () => {
    const f = mockFetch();
    const r = await fetchPoe2WikiSummary("Spark", { fetchImpl: f as unknown as typeof fetch });
    expect(r?.title).toBe("Spark");
    expect(r?.extract).toContain("projectiles");
    expect(f).toHaveBeenCalledTimes(2);
    const init = f.mock.calls[0]![1] as unknown as RequestInit;
    expect((init.headers as Record<string, string>)["User-Agent"]).toBe(EXILE_MCP_USER_AGENT);
  });

  it("serves repeat queries from cache", async () => {
    const f = mockFetch();
    await fetchPoe2WikiSummary("Spark", { fetchImpl: f as unknown as typeof fetch });
    await fetchPoe2WikiSummary("spark", { fetchImpl: f as unknown as typeof fetch });
    expect(f).toHaveBeenCalledTimes(2);
  });

  it("returns null on HTTP 500 and on timeout, never throws", async () => {
    const f500 = vi.fn(async () => ({ ok: false, status: 500, json: async () => ({}) }) as Response);
    expect(await fetchPoe2WikiSummary("x500", { fetchImpl: f500 as unknown as typeof fetch })).toBeNull();
    const slow = vi.fn(
      (_u: unknown, init?: RequestInit) =>
        new Promise<Response>((_res, rej) => init?.signal?.addEventListener("abort", () => rej(new Error("aborted")))),
    );
    expect(await fetchPoe2WikiSummary("slow", { fetchImpl: slow as unknown as typeof fetch, timeoutMs: 20 })).toBeNull();
  });
});
