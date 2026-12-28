import { createVerify, generateKeyPairSync } from "node:crypto";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import {
  DEFAULT_INDEXNOW_KEY,
  buildIndexNowPayload,
  createGoogleServiceAccountJwt,
  parseSitemapUrls,
  runSeoConsole,
} from "./seo-console.mjs";

const { privateKey, publicKey } = generateKeyPairSync("rsa", {
  modulusLength: 2048,
  publicKeyEncoding: { type: "spki", format: "pem" },
  privateKeyEncoding: { type: "pkcs8", format: "pem" },
});

const fakeServiceAccount = {
  client_email: "seo-bot@exilemcp.iam.gserviceaccount.com",
  private_key: privateKey,
  token_uri: "https://oauth2.googleapis.com/token",
};

const urlOf = (input: RequestInfo | URL): string =>
  typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;

const fromBase64Url = (segment: string): Buffer => {
  const normalized = segment.replace(/-/g, "+").replace(/_/g, "/");
  const pad = normalized.length % 4 === 0 ? "" : "=".repeat(4 - (normalized.length % 4));
  return Buffer.from(normalized + pad, "base64");
};

describe("seo-console", () => {
  it("keeps the IndexNow key file exact and matching DEFAULT_INDEXNOW_KEY", () => {
    const keyPath = resolve(`website/public/${DEFAULT_INDEXNOW_KEY}.txt`);
    expect(DEFAULT_INDEXNOW_KEY).toMatch(/^[a-f0-9]{32}$/);
    expect(readFileSync(keyPath, "utf8")).toBe(DEFAULT_INDEXNOW_KEY);
  });

  it("parseSitemapUrls extracts deduplicated, entity-decoded <loc> URLs", () => {
    const xml = `<?xml version="1.0" encoding="UTF-8"?>
      <urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
        <url><loc>https://exilemcp.com/</loc></url>
        <url><loc> https://exilemcp.com/war/?a=1&amp;b=2 </loc></url>
        <url><loc>https://exilemcp.com/</loc></url>
      </urlset>`;
    expect(parseSitemapUrls(xml)).toEqual([
      "https://exilemcp.com/",
      "https://exilemcp.com/war/?a=1&b=2",
    ]);
    expect(parseSitemapUrls("")).toEqual([]);
  });

  it("buildIndexNowPayload validates key and constructs expected payload", () => {
    const payload = buildIndexNowPayload(
      ["https://exilemcp.com/", "https://exilemcp.com/war/", "https://exilemcp.com/"],
      { host: "exilemcp.com", key: DEFAULT_INDEXNOW_KEY },
    );
    expect(payload).toEqual({
      host: "exilemcp.com",
      key: DEFAULT_INDEXNOW_KEY,
      keyLocation: `https://exilemcp.com/${DEFAULT_INDEXNOW_KEY}.txt`,
      urlList: ["https://exilemcp.com/", "https://exilemcp.com/war/"],
    });
    expect(() => buildIndexNowPayload(["https://exilemcp.com/"], { key: "bad" })).toThrow();
    expect(() => buildIndexNowPayload([])).toThrow();
  });

  it("createGoogleServiceAccountJwt mints a valid RS256 JWT verifiable with the public key", () => {
    const jwt = createGoogleServiceAccountJwt(fakeServiceAccount, { nowSeconds: 1_700_000_000 });
    const parts = jwt.split(".");
    expect(parts).toHaveLength(3);

    const header = JSON.parse(fromBase64Url(parts[0]).toString("utf8"));
    const claims = JSON.parse(fromBase64Url(parts[1]).toString("utf8"));
    expect(header).toEqual({ alg: "RS256", typ: "JWT" });
    expect(claims).toEqual({
      iss: fakeServiceAccount.client_email,
      scope: "https://www.googleapis.com/auth/webmasters",
      aud: "https://oauth2.googleapis.com/token",
      iat: 1_700_000_000,
      exp: 1_700_003_600,
    });

    const verifier = createVerify("RSA-SHA256");
    verifier.update(`${parts[0]}.${parts[1]}`);
    verifier.end();
    expect(verifier.verify(publicKey, fromBase64Url(parts[2]))).toBe(true);
  });

  it("runs indexnow against mocked fetch and treats HTTP 202 as success", async () => {
    const calls: Array<{ url: string; method: string; body: unknown }> = [];
    const mockFetch: typeof fetch = async (input, init) => {
      calls.push({
        url: urlOf(input),
        method: init?.method ?? "GET",
        body: init?.body ? JSON.parse(String(init.body)) : null,
      });
      return new Response("", { status: 202 });
    };

    const result = await runSeoConsole(["indexnow", "--sitemap", "fake.xml"], {
      env: {},
      fetchImpl: mockFetch,
      readFileImpl: () =>
        `<urlset><url><loc>https://exilemcp.com/</loc></url><url><loc>https://exilemcp.com/war/</loc></url></urlset>`,
      log: () => {},
      error: () => {},
    });

    expect(result.ok).toBe(true);
    expect(calls).toHaveLength(1);
    expect(calls[0]).toEqual({
      url: "https://api.indexnow.org/indexnow",
      method: "POST",
      body: {
        host: "exilemcp.com",
        key: DEFAULT_INDEXNOW_KEY,
        keyLocation: `https://exilemcp.com/${DEFAULT_INDEXNOW_KEY}.txt`,
        urlList: ["https://exilemcp.com/", "https://exilemcp.com/war/"],
      },
    });
  });

  it("runs sitemap, inspect, and stats against mocked GSC and Bing endpoints", async () => {
    const requests: Array<{ url: string; method: string; auth: string | null; body: string | null }> = [];
    const mockFetch: typeof fetch = async (input, init) => {
      const url = urlOf(input);
      const headers = new Headers(init?.headers);
      requests.push({
        url,
        method: init?.method ?? "GET",
        auth: headers.get("authorization"),
        body: init?.body ? String(init.body) : null,
      });

      if (url === "https://oauth2.googleapis.com/token") {
        return new Response(JSON.stringify({ access_token: "tok-123" }), { status: 200 });
      }
      if (url.includes("/webmasters/v3/sites/") && url.includes("/sitemaps/")) {
        return new Response(null, { status: 204 });
      }
      if (url.includes("/SubmitFeed")) {
        return new Response(JSON.stringify({ d: null }), { status: 200 });
      }
      if (url.includes("urlInspection/index:inspect")) {
        return new Response(
          JSON.stringify({
            inspectionResult: {
              indexStatusResult: {
                verdict: "PASS",
                coverageState: "Submitted and indexed",
                googleCanonical: "https://exilemcp.com/war/",
                userCanonical: "https://exilemcp.com/war/",
                lastCrawlTime: "2026-12-28T05:00:00Z",
              },
            },
          }),
          { status: 200 },
        );
      }
      if (url.includes("/GetUrlInfo")) {
        return new Response(
          JSON.stringify({
            d: {
              HttpStatus: 200,
              LastCrawledDate: "/Date(1798434000000)/",
              IsPage: true,
            },
          }),
          { status: 200 },
        );
      }
      if (url.includes("/searchAnalytics/query")) {
        return new Response(
          JSON.stringify({
            rows: [{ keys: ["poe2 crafting calculator"], clicks: 42, impressions: 500, ctr: 0.084, position: 3.2 }],
          }),
          { status: 200 },
        );
      }
      if (url.includes("/GetQueryStats")) {
        return new Response(
          JSON.stringify({
            d: [{ Query: "exilemcp", Clicks: 12, Impressions: 100, AvgImpressionPosition: 1.5, Date: "/Date(1798434000000)/" }],
          }),
          { status: 200 },
        );
      }
      if (url.includes("/GetCrawlStats")) {
        return new Response(
          JSON.stringify({
            d: [{ Date: "/Date(1798434000000)/", CrawledPages: 58, InIndex: 55, CrawlErrors: 0 }],
          }),
          { status: 200 },
        );
      }
      return new Response("unexpected", { status: 404 });
    };

    const env = {
      GSC_SERVICE_ACCOUNT_JSON: JSON.stringify(fakeServiceAccount),
      GSC_SITE_URL: "sc-domain:exilemcp.com",
      BING_WEBMASTER_API_KEY: "bing-secret",
    };

    const sitemapRes = await runSeoConsole(["sitemap"], {
      env,
      fetchImpl: mockFetch,
      nowImpl: () => new Date("2026-12-28T11:00:00Z"),
      log: () => {},
      error: () => {},
    });
    expect(sitemapRes.ok).toBe(true);
    expect(sitemapRes.gsc?.status).toBe(204);
    expect(sitemapRes.bing?.status).toBe(200);

    const inspectRes = await runSeoConsole(["inspect", "https://exilemcp.com/war/"], {
      env,
      fetchImpl: mockFetch,
      nowImpl: () => new Date("2026-12-28T11:00:00Z"),
      log: () => {},
      error: () => {},
    });
    expect(inspectRes.ok).toBe(true);
    expect(inspectRes.gsc?.verdict).toBe("PASS");
    expect(inspectRes.bing?.httpStatus).toBe(200);

    const statsRes = await runSeoConsole(["stats", "--days", "14", "--limit", "5"], {
      env,
      fetchImpl: mockFetch,
      nowImpl: () => new Date("2026-12-28T11:00:00Z"),
      log: () => {},
      error: () => {},
    });
    expect(statsRes.ok).toBe(true);
    expect(statsRes.gsc?.rows?.[0]?.query).toBe("poe2 crafting calculator");
    expect(statsRes.bing?.queries?.[0]?.query).toBe("exilemcp");
    expect(statsRes.bing?.crawlStats?.[0]?.inIndex).toBe(55);

    const gscAnalyticsCall = requests.find((r) => r.url.includes("/searchAnalytics/query"));
    expect(gscAnalyticsCall?.auth).toBe("Bearer tok-123");
    expect(JSON.parse(gscAnalyticsCall?.body ?? "{}")).toEqual({
      startDate: "2026-12-14",
      endDate: "2026-12-28",
      dimensions: ["query"],
      rowLimit: 5,
    });
  });

  it("chunks submit-bing batches at 500 URLs max per request", async () => {
    const batchSizes: number[] = [];
    const mockFetch: typeof fetch = async (input, init) => {
      const url = urlOf(input);
      expect(url).toContain("SubmitUrlBatch?apikey=bing-key");
      const body = JSON.parse(String(init?.body));
      expect(body.siteUrl).toBe("https://exilemcp.com/");
      batchSizes.push(body.urlList.length);
      return new Response(JSON.stringify({ d: null }), { status: 200 });
    };

    const xml = `<urlset>${Array.from({ length: 1205 }, (_, i) => `<url><loc>https://exilemcp.com/p/${i}</loc></url>`).join("")}</urlset>`;
    const res = await runSeoConsole(["submit-bing", "--sitemap", "many.xml"], {
      env: { BING_WEBMASTER_API_KEY: "bing-key" },
      fetchImpl: mockFetch,
      readFileImpl: () => xml,
      log: () => {},
      error: () => {},
    });

    expect(res.ok).toBe(true);
    expect(batchSizes).toEqual([500, 500, 205]);
  });

  it("supports --dry-run on all subcommands without issuing network requests", async () => {
    const failFetch: typeof fetch = async () => {
      throw new Error("fetch must not be called in dry-run mode");
    };
    const readFileImpl = () => `<urlset><url><loc>https://exilemcp.com/</loc></url></urlset>`;
    const opts = { env: {}, fetchImpl: failFetch, readFileImpl, log: () => {}, error: () => {} };

    expect((await runSeoConsole(["indexnow", "--dry-run"], opts)).ok).toBe(true);
    expect((await runSeoConsole(["sitemap", "--dry-run"], opts)).ok).toBe(true);
    expect((await runSeoConsole(["inspect", "https://exilemcp.com/", "--dry-run"], opts)).ok).toBe(true);
    expect((await runSeoConsole(["stats", "--dry-run"], opts)).ok).toBe(true);
    expect((await runSeoConsole(["submit-bing", "--dry-run"], opts)).ok).toBe(true);
  });
});
