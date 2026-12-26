import { describe, expect, it } from "vitest";
import { classifyCloudflareBlock, isCloudflareBlock } from "./cloudflare.js";

describe("cloudflare edge-block classification", () => {
  it("detects cf-mitigated: challenge header", () => {
    const res = new Response("", {
      status: 403,
      headers: { "cf-mitigated": "challenge", server: "cloudflare", "cf-ray": "abc123-IAD" },
    });
    expect(classifyCloudflareBlock(res, "")).toEqual({
      blocked: true,
      reason: "cf_mitigated",
      server: "cloudflare",
      cfRay: "abc123-IAD",
      cfMitigated: "challenge",
      contentType: "text/plain;charset=UTF-8",
    });
  });

  it("detects Cloudflare HTML challenge body even without headers", () => {
    const res = new Response("<html><title>Just a moment...</title></html>", {
      status: 403,
      headers: { "content-type": "text/html" },
    });
    expect(isCloudflareBlock(res, "<html><title>Just a moment...</title></html>")).toBe(true);
    expect(classifyCloudflareBlock(res, "<html><title>Just a moment...</title></html>").reason).toBe("challenge_body");
  });

  it("detects Cloudflare HTML 403 and 503 responses via server/cf-ray headers", () => {
    const res403 = new Response("<!doctype html><html><body>Forbidden</body></html>", {
      status: 403,
      headers: { server: "cloudflare", "cf-ray": "xyz-EWR", "content-type": "text/html; charset=utf-8" },
    });
    expect(classifyCloudflareBlock(res403, "<!doctype html><html><body>Forbidden</body></html>")).toMatchObject({
      blocked: true,
      reason: "cloudflare_html",
    });

    const res503 = new Response("<html><body>Service Unavailable</body></html>", {
      status: 503,
      headers: { server: "cloudflare", "content-type": "text/html" },
    });
    expect(classifyCloudflareBlock(res503, "<html><body>Service Unavailable</body></html>")).toMatchObject({
      blocked: true,
      reason: "cloudflare_html",
    });
  });

  it("detects plain-text and empty Cloudflare WAF 403 blocks (e.g. datacenter IP error 1020)", () => {
    const res1020 = new Response("error code: 1020", {
      status: 403,
      headers: { server: "cloudflare", "cf-ray": "111-IAD", "content-type": "text/plain" },
    });
    expect(classifyCloudflareBlock(res1020, "error code: 1020")).toMatchObject({
      blocked: true,
      reason: "cloudflare_waf_403",
    });

    const emptyCf403 = new Response("", {
      status: 403,
      headers: { "cf-ray": "222-IAD" },
    });
    expect(classifyCloudflareBlock(emptyCf403, "")).toMatchObject({
      blocked: true,
      reason: "cloudflare_waf_403",
    });
  });

  it("does NOT misclassify JSON API 403 errors, 429 rate limits, or 503 gateway JSON", () => {
    const api403 = new Response(JSON.stringify({ error: { code: 3, message: "Forbidden" } }), {
      status: 403,
      headers: { server: "cloudflare", "cf-ray": "333-IAD", "content-type": "application/json" },
    });
    expect(isCloudflareBlock(api403, JSON.stringify({ error: { code: 3, message: "Forbidden" } }))).toBe(false);

    const plainNonCf403 = new Response("Forbidden", {
      status: 403,
      headers: { "content-type": "text/plain" },
    });
    expect(isCloudflareBlock(plainNonCf403, "Forbidden")).toBe(false);

    const cf429 = new Response(JSON.stringify({ error: { message: "Rate limit exceeded" } }), {
      status: 429,
      headers: { server: "cloudflare", "cf-ray": "444-IAD", "content-type": "application/json" },
    });
    expect(isCloudflareBlock(cf429, JSON.stringify({ error: { message: "Rate limit exceeded" } }))).toBe(false);

    const cf503Json = new Response(JSON.stringify({ error: { message: "Maintenance" } }), {
      status: 503,
      headers: { server: "cloudflare", "cf-ray": "555-IAD", "content-type": "application/json" },
    });
    expect(isCloudflareBlock(cf503Json, JSON.stringify({ error: { message: "Maintenance" } }))).toBe(false);
  });
});
