import { describe, expect, it } from "vitest";
import { checkPoe2Copy, checkTrade2Urls } from "./glossary.js";
import { POE2_GUARDRAIL_MECHANICS_1_0 } from "./guardrails.js";

function tradeUrl(payload: unknown): string {
  return `https://www.pathofexile.com/trade2/search/poe2/Standard?q=${encodeURIComponent(JSON.stringify(payload))}`;
}

describe("checkTrade2Urls", () => {
  it("accepts valid percent-encoded Trade2 query URLs, saved search URLs, and non-trade URLs", () => {
    const validPrice = tradeUrl({ query: { status: { option: "online" } }, sort: { price: "asc" } });
    const validWeighted = tradeUrl({ query: { stats: [] }, sort: { "statgroup.0": "desc" } });
    const savedSearch = "https://www.pathofexile.com/trade2/search/poe2/Standard/abc123XYZ";
    const bareHost = "https://pathofexile.com/trade2";
    const wikiUrl = "https://www.poe2wiki.net/wiki/Spark?q=notjson";

    const text = `Buy here: ${validPrice} or ${validWeighted} or [saved](${savedSearch}) (${bareHost}). Ref: ${wikiUrl}`;
    expect(checkTrade2Urls(text)).toEqual([]);
    expect(checkPoe2Copy(text)).toEqual({ ok: true, issues: [] });
  });

  it("flags malformed, truncated, retyped, or wrong-shape Trade2 ?q= URLs", () => {
    const truncated = "https://www.pathofexile.com/trade2/search/poe2/Standard?q=%7B%22query%22%3A";
    const extraKey = tradeUrl({ query: {}, sort: { price: "asc" }, extra: 1 });
    const emptySort = tradeUrl({ query: {}, sort: {} });
    const badQuery = tradeUrl({ query: [], sort: { price: "asc" } });
    const arrayPayload = tradeUrl([{ query: {}, sort: { price: "asc" } }]);
    const unencoded = 'https://pathofexile.com/trade2/search/poe2/Standard?q={"query":{},"sort":{"price":"asc"}}';

    for (const url of [truncated, extraKey, emptySort, badQuery, arrayPayload, unencoded]) {
      const issues = checkTrade2Urls(`Link: ${url}.`);
      expect(issues, `Expected malformed-trade-url for ${url}`).toHaveLength(1);
      expect(issues[0]?.rule).toBe("malformed-trade-url");
    }
  });

  it("surfaces malformed-trade-url issues inside checkPoe2Copy alongside glossary issues", () => {
    const badUrl = "https://www.pathofexile.com/trade2/search/poe2/Standard?q=broken";
    const res = checkPoe2Copy(`Costs 5 Divine Orbs — open ${badUrl} now.`);
    expect(res.ok).toBe(false);
    expect(res.issues.map((i) => i.rule)).toEqual(["full-name-amount", "malformed-trade-url"]);
  });

  it("keeps all POE2_GUARDRAIL_MECHANICS_1_0 entries free of glossary and URL issues", () => {
    for (const entry of POE2_GUARDRAIL_MECHANICS_1_0) {
      const text = [entry.topic, entry.summary, ...entry.rules, ...entry.poe1Traps].join("\n");
      const check = checkPoe2Copy(text);
      expect(check.issues, `Copy issue in ${entry.id}: ${JSON.stringify(check.issues)}`).toEqual([]);
    }
  });
});
