import { existsSync, mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { assessBossReadiness } from "../boss/readiness.js";
import { priceItemWithComps, type CompPriceResult } from "../economy/compPricing.js";
import { searchKnowledge } from "../knowledge/search.js";
import { baseSuitabilityReasons } from "../trade/defence.js";
import { clearExchangeRateCache } from "../trade/exchange.js";
import { clearTrade2SearchCache, resetTrade2RateLimitState } from "../trade/search.js";
import { searchUpgrades } from "../trade/upgradeSearch.js";

export interface RealCase {
  id: string;
  kind: string;
  status: "active" | "pending";
  question: string;
  pendingReason?: string;
  input: Record<string, any>;
  expect: Record<string, any>;
}

export interface RealQuestionPack {
  fixtures: {
    goldRing: string;
    trade2: { search: unknown; fetch: unknown; exchange: Record<string, unknown> };
  };
  cases: RealCase[];
}

export interface RealEvalCheck {
  id: string;
  question: string;
  status: "pass" | "fail" | "pending";
  detail: string;
}

export interface RealEvalResult {
  passed: number;
  failed: number;
  pending: number;
  total: number;
  results: RealEvalCheck[];
}

export function loadRealQuestionPack(dataPath?: string): RealQuestionPack {
  const candidates = [
    dataPath?.trim(),
    fileURLToPath(new URL("../../data/real-questions-1.0.json", import.meta.url)),
    resolve(process.cwd(), "data/real-questions-1.0.json"),
  ].filter((p): p is string => Boolean(p));
  const file = candidates.find((p) => existsSync(p));
  if (!file) throw new Error(`Real-question pack not found. Checked: ${candidates.join(", ")}.`);
  return JSON.parse(readFileSync(file, "utf8")) as RealQuestionPack;
}

/** Offline stand-in for Trade2 built from the recorded payloads in the pack. */
export function recordedTrade2Fetch(pack: RealQuestionPack): typeof fetch {
  const json = (body: unknown) =>
    new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } });
  return (async (input: string | URL | Request, init?: RequestInit) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
    const t = pack.fixtures.trade2;
    if (url.includes("/api/trade2/exchange/")) {
      const q = JSON.parse(String(init?.body)).query as { have: string[]; want: string[] };
      return json(t.exchange[`${q.have[0]}>${q.want[0]}`] ?? { result: {} });
    }
    if (url.includes("/api/trade2/search/")) return json(t.search);
    if (url.includes("/api/trade2/fetch/")) return json(t.fetch);
    return new Response("not found", { status: 404 });
  }) as typeof fetch;
}

/** True when every "N chaos (~Y ex, ~Z div at 1 div = R chaos = E ex)" figure agrees with the printed rate. */
export function conversionConsistent(text: string): boolean {
  const eq = text.match(/(\d+(?:\.\d+)?) chaos \(~(\d+(?:\.\d+)?) ex, ~(\d+(?:\.\d+)?) div at 1 div = (\d+(?:\.\d+)?) chaos = (\d+(?:\.\d+)?) ex\)/);
  if (!eq) return !/\bequivalent\b/i.test(text);
  const [chaos, ex, div, rate, exPerDiv] = eq.slice(1).map(Number) as [number, number, number, number, number];
  const close = (a: number, b: number) => Math.abs(a - b) <= Math.max(1, 0.1 * Math.max(a, b));
  return close(div * rate, chaos) && close((ex / exPerDiv) * rate, chaos);
}

function checkPrice(c: RealCase, p: CompPriceResult): string[] {
  const e = c.expect;
  const bad: string[] = [];
  if (e.pricingMethods && !e.pricingMethods.includes(p.pricingMethod)) bad.push(`pricingMethod=${p.pricingMethod}`);
  if (p.pricingMethod === "heuristic_fallback" && p.confidence !== "low") bad.push(`fallback confidence=${p.confidence}`);
  if (e.minTotalResistance != null && !(p.totalResistance >= e.minTotalResistance)) bad.push(`totalResistance=${p.totalResistance}`);
  if (p.pricingMethod === "live_comps") {
    const m = p.comps.chaos?.median ?? NaN;
    if (!(m >= e.minMedianChaos && m <= e.maxMedianChaos)) bad.push(`median chaos=${m}`);
    if (e.compLinkWhenLive && !p.compSearchUrl) bad.push("missing comp link");
  }
  if (e.conversionConsistentWithRate && !conversionConsistent(p.recommendedStartPrice)) bad.push(`inconsistent conversion: ${p.recommendedStartPrice}`);
  return bad;
}

export async function runRealQuestionEval(opts: { dataPath?: string } = {}): Promise<RealEvalResult> {
  const pack = loadRealQuestionPack(opts.dataPath);
  const results: RealEvalCheck[] = [];
  for (const c of pack.cases) {
    if (c.status === "pending") {
      results.push({ id: c.id, question: c.question, status: "pending", detail: c.pendingReason ?? "pending" });
      continue;
    }
    try {
      let bad: string[] = [];
      let detail = "";
      if (c.kind === "price_item") {
        clearTrade2SearchCache();
        clearExchangeRateCache();
        resetTrade2RateLimitState();
        const p = await priceItemWithComps({
          item_text: pack.fixtures.goldRing,
          liveComps: true,
          trade: { fetchImpl: recordedTrade2Fetch(pack), bypassCache: true, sleepImpl: async () => {} },
        });
        bad = checkPrice(c, p);
        detail = `${p.pricingMethod}/${p.confidence}, totalRes=${p.totalResistance}, ${p.recommendedStartPrice}`;
      } else if (c.kind === "knowledge_top") {
        const ids = searchKnowledge(c.input.query).results.slice(0, c.input.top ?? 3).map((r) => r.id);
        if (!c.expect.topResultIds.every((id: string) => ids.includes(id))) bad.push(`top=${ids.join(",")}`);
        detail = `top=${ids.join(",")}`;
      } else if (c.kind === "boss_readiness") {
        const r = assessBossReadiness({ ...(c.input as { boss: string; character: any }), cacheDir: mkdtempSync(join(tmpdir(), "exile-mcp-real-")) });
        if (c.expect.verdictNot.includes(r.verdict)) bad.push(`verdict=${r.verdict}`);
        detail = `verdict=${r.verdict}`;
      } else if (c.kind === "helmet_upgrade") {
        const notables: string[] = Array.isArray(c.input.tree_notables) ? c.input.tree_notables.map(String) : [];
        const res = await searchUpgrades({
          slot: "helmet",
          budget_div: 5,
          character: { level: 90, notables },
          current_item: { es: typeof c.input.current_es === "number" ? c.input.current_es : 400 },
          preferences: { dry_run: true },
        });
        const profile = res.defence.applied_profile;
        const rejectsEvasion = baseSuitabilityReasons("Corsair Cap", profile).length > 0;
        const acceptsEs = baseSuitabilityReasons("Vermeil Circlet", profile).length === 0;
        if (c.expect.noPureEvasionHelmets && !(profile === "es" && rejectsEvasion)) {
          bad.push(`profile=${profile} rejectsEvasion=${rejectsEvasion}`);
        }
        if (c.expect.prefersHighEs && !(profile === "es" && acceptsEs)) {
          bad.push(`ES preference profile=${profile} acceptsES=${acceptsEs}`);
        }
        detail = `profile=${profile}, rejectsEvasion=${rejectsEvasion}, acceptsES=${acceptsEs}, from=${res.defence.applied_from}`;
      } else {
        bad.push(`unknown case kind "${c.kind}"`);
      }
      results.push({ id: c.id, question: c.question, status: bad.length ? "fail" : "pass", detail: bad.length ? bad.join("; ") : detail });
    } catch (err) {
      results.push({ id: c.id, question: c.question, status: "fail", detail: err instanceof Error ? err.message : String(err) });
    }
  }
  const count = (s: RealEvalCheck["status"]) => results.filter((r) => r.status === s).length;
  return { passed: count("pass"), failed: count("fail"), pending: count("pending"), total: results.length, results };
}
