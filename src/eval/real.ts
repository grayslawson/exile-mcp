import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { assessBossReadiness } from "../boss/readiness.js";
import { runCraftValidate } from "../crafting/guard.js";
import { computeCraftPlan } from "../crafting/mdp.js";
import { computeCraftOdds } from "../crafting/odds.js";
import { resolveBundledModPool } from "../data/pools.js";
import { priceItemWithComps, type CompPriceResult } from "../economy/compPricing.js";
import { explainMechanic, searchKnowledge } from "../knowledge/search.js";
import { metaSnapshotAsync, type MetaSnapshotParams } from "../meta/snapshot.js";
import { recommendJewels } from "../pob/jewels.js";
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
  if (e.conversionConsistentWithRate && p.recommendedStartPrice && !conversionConsistent(p.recommendedStartPrice)) bad.push(`inconsistent conversion: ${p.recommendedStartPrice}`);
  return bad;
}

export async function runRealQuestionEval(opts: { dataPath?: string; includePending?: boolean } = {}): Promise<RealEvalResult> {
  const pack = loadRealQuestionPack(opts.dataPath);
  const results: RealEvalCheck[] = [];
  for (const c of pack.cases) {
    if (c.status === "pending" && !opts.includePending) {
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
        const cacheDir = mkdtempSync(join(tmpdir(), "exile-mcp-real-"));
        try {
          const r = assessBossReadiness({ ...(c.input as { boss: string; character: any }), cacheDir });
          if (c.expect.verdictNot.includes(r.verdict)) bad.push(`verdict=${r.verdict}`);
          const prov = "provenance" in r ? r.provenance : undefined;
          if (c.expect.requireProvenance && (!prov || typeof prov !== "object" || !("hp" in prov))) {
            bad.push("missing provenance");
          }
          const ehp = "effective_hp" in r ? r.effective_hp : undefined;
          detail = `verdict=${r.verdict}${ehp != null ? `, ehp=${ehp}` : ""}`;
        } finally {
          rmSync(cacheDir, { recursive: true, force: true });
        }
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
      } else if (c.kind === "jewel_choice") {
        const budgetDiv = typeof c.input.budget_div === "number" ? c.input.budget_div : undefined;
        const damageFocus =
          typeof c.input.damage_focus === "string"
            ? (c.input.damage_focus as "cold" | "fire" | "lightning" | "physical" | "chaos" | "dot")
            : /cold/i.test(c.question)
              ? "cold"
              : undefined;
        const res = await recommendJewels({
          ascendancy: typeof c.input.ascendancy === "string" ? c.input.ascendancy : undefined,
          skill: typeof c.input.skill === "string" ? c.input.skill : undefined,
          ...(damageFocus ? { damage_focus: damageFocus } : {}),
          ...(budgetDiv !== undefined ? { budget_div: budgetDiv } : {}),
          execute: false,
          live_prices: false,
        });
        if (res.recommendations.length === 0) bad.push("no jewel recommendations returned");
        if (damageFocus && !res.build.damage_focus.includes(damageFocus)) {
          bad.push(`damage_focus=${res.build.damage_focus.join(",")} missing ${damageFocus}`);
        }
        if (budgetDiv !== undefined && res.recommendations.some((r) => !r.within_budget || r.estimated_cost_div > budgetDiv)) {
          bad.push(`budget>${budgetDiv} div`);
        }
        if (res.recommendations.some((r) => !r.trade_url.startsWith("https://"))) {
          bad.push("missing trade_url");
        }
        if (res.recommendations.some((r) => r.unresolved_trade_stats.length > 0)) {
          bad.push(`unresolved_trade_stats=${res.recommendations.flatMap((r) => r.unresolved_trade_stats).join(",")}`);
        }
        if (Array.isArray(c.expect.expectedTopNames) && c.expect.expectedTopNames.length > 0) {
          const names = res.recommendations.map((r) => r.name.toLowerCase());
          if (!c.expect.expectedTopNames.some((n: string) => names.some((x) => x.includes(n.toLowerCase())))) {
            bad.push(`top=${res.recommendations.map((r) => r.name).join(",")}`);
          }
        }
        detail = `top=${res.recommendations.slice(0, 3).map((r) => `${r.name} (~${r.estimated_cost_div}d)`).join(", ")}; focus=${res.build.damage_focus.join(",")}`;
      } else if (c.kind === "craft_validate") {
        const out = runCraftValidate(c.input);
        if (c.expect.verdict && out.verdict !== c.expect.verdict) {
          bad.push(`verdict=${out.verdict} expected=${c.expect.verdict}`);
        }
        if (typeof c.expect.blockedCountMin === "number" && out.blocked.length < c.expect.blockedCountMin) {
          bad.push(`blocked=${out.blocked.length} < ${c.expect.blockedCountMin}`);
        }
        const reasonText = out.blocked.flatMap((b) => b.reasons).join(" ");
        for (const pattern of (c.expect.reasonMatches ?? []) as string[]) {
          if (!new RegExp(pattern, "i").test(reasonText)) {
            bad.push(`missing reason /${pattern}/ in "${reasonText}"`);
          }
        }
        detail = `verdict=${out.verdict}, blocked=${out.blocked.length}`;
      } else if (c.kind === "craft_plan") {
        const pool = resolveBundledModPool(String(c.input.base ?? ""));
        if (!pool) {
          bad.push(`missing bundled pool for "${c.input.base}"`);
        } else {
          const plan = computeCraftPlan({
            pool,
            ilvl: Number(c.input.ilvl ?? 82),
            targets: Array.isArray(c.input.targets) ? c.input.targets.map(String) : [],
            includeEssences: Boolean(c.input.includeEssences),
            sims: typeof c.input.sims === "number" ? c.input.sims : 50,
          });
          const minSteps = typeof c.expect.minSteps === "number" ? c.expect.minSteps : 1;
          if (plan.steps.length < minSteps) bad.push(`steps=${plan.steps.length} < ${minSteps}`);
          const minHitProb = typeof c.expect.minHitProb === "number" ? c.expect.minHitProb : 0;
          const zeroSteps = plan.steps.filter((s) => !(s.hit_prob > minHitProb));
          if (zeroSteps.length > 0) bad.push(`zero/low hit_prob on steps: ${zeroSteps.map((s) => s.action).join(", ")}`);
          for (const pat of (c.expect.forbiddenNotePatterns ?? []) as string[]) {
            const re = new RegExp(pat, "i");
            const hit = plan.steps.find((s) => re.test(s.notes));
            if (hit) bad.push(`forbidden note /${pat}/ on step "${hit.action}": ${hit.notes}`);
          }
          detail = `steps=${plan.steps.length}, p50=${plan.p50_exalted}`;
        }
      } else if (c.kind === "mechanic_and_odds") {
        const mech = explainMechanic(String(c.input.topic ?? ""));
        const mechText = JSON.stringify(mech);
        for (const pat of (c.expect.mechanicMatches ?? []) as string[]) {
          if (!new RegExp(pat, "i").test(mechText)) bad.push(`mechanic missing /${pat}/`);
        }
        for (const pat of (c.expect.mechanicForbidden ?? []) as string[]) {
          if (new RegExp(pat, "i").test(mechText)) bad.push(`mechanic matched forbidden /${pat}/`);
        }
        const pool = resolveBundledModPool(String(c.input.base ?? ""));
        if (!pool) {
          bad.push(`missing bundled pool for "${c.input.base}"`);
        } else {
          const odds = computeCraftOdds({
            pool,
            ilvl: Number(c.input.ilvl ?? 82),
            target: String(c.input.target ?? ""),
            lever: typeof c.input.lever === "string" ? c.input.lever : undefined,
          });
          if (typeof c.expect.minMatchedTiers === "number" && odds.matchedTiers.length < c.expect.minMatchedTiers) {
            bad.push(`matchedTiers=${odds.matchedTiers.length}`);
          }
          if (typeof c.expect.minTargetWeight === "number" && odds.targetWeight < c.expect.minTargetWeight) {
            bad.push(`targetWeight=${odds.targetWeight}`);
          }
          if (typeof c.expect.minHitProbability === "number" && !(odds.hitProbability > c.expect.minHitProbability)) {
            bad.push(`hitProbability=${odds.hitProbability}`);
          }
          detail = `matches=${mech.matches.length}, tiers=${odds.matchedTiers.length}, p=${odds.hitProbability.toFixed(4)}`;
        }
      } else if (c.kind === "meta_snapshot") {
        const cache_dir = mkdtempSync(join(tmpdir(), "exile-mcp-meta-"));
        try {
          const out = await metaSnapshotAsync({ ...(c.input as unknown as MetaSnapshotParams), cache_dir });
          const peers = typeof out.peers === "number" ? out.peers : 0;
          if (typeof c.expect.minPeers === "number" && peers < c.expect.minPeers) {
            bad.push(`peers=${peers} < ${c.expect.minPeers}`);
          }
          const prov = out.provenance as { auto_populated?: boolean } | undefined;
          if (c.expect.requireProvenance && !prov) bad.push("missing provenance");
          if (c.expect.autoPopulated && prov?.auto_populated !== true) {
            bad.push(`auto_populated=${String(prov?.auto_populated)}`);
          }
          detail = `peers=${peers}, auto_populated=${String(prov?.auto_populated)}`;
        } finally {
          rmSync(cache_dir, { recursive: true, force: true });
        }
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
