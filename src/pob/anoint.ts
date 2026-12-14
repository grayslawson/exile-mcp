import { loadEmotionsPack10, type NotableRecipeEntry10 } from "../data/gamedata.js";
import { fetchPoe2ScoutPrices, type FetcherOptions } from "../meta/fetchers.js";
import { buildTrade2SearchUrl, registerTrade2AllocateStats } from "../trade/url.js";
import { parsePobBuild, type ParsedPobBuild } from "./parser.js";
import { analyzePobTree, scorePassiveStatsForBuild } from "./tree.js";

export interface AnointPlanParams {
  code_or_xml?: string;
  build?: ParsedPobBuild;
  league?: string;
  focus?: "balanced" | "dps" | "ehp";
  budget_ex?: number;
  ex_per_div?: number;
  emotion_prices_override?: Record<string, number>;
  execute?: boolean;
  limit?: number;
  dataPath?: string;
}

export interface AnointCandidate {
  node_id: number;
  name: string;
  stats: string[];
  recipe: string[];
  recipe_short: string[];
  recipe_provenance: NotableRecipeEntry10["recipe_provenance"];
  estimated_dps_pct: number;
  estimated_ehp_pct: number;
  combined_score: number;
  total_cost_ex: number;
  total_cost_div: number;
  efficiency_per_100_ex: number;
  trade_url: string;
  emotion_cost_breakdown: Array<{ name: string; price_ex: number }>;
}

export interface AnointPlanResult {
  build: {
    className: string;
    ascendancy: string;
    level: number;
    mainSkill: string | null;
    current_anoint: string | null;
  } | null;
  league: string;
  focus: "balanced" | "dps" | "ehp";
  price_source: "poe2scout" | "override" | "offline_tier_fallback";
  recipe_provenance_note: string;
  ex_per_div: number;
  recommendations: AnointCandidate[];
  warnings: string[];
}

const OFFLINE_EMOTION_EX_FALLBACK: Readonly<Record<string, number>> = {
  "diluted liquid ire": 1,
  "diluted liquid guilt": 1.5,
  "diluted liquid greed": 2,
  "liquid paranoia": 5,
  "liquid envy": 8,
  "liquid disgust": 14,
  "liquid despair": 24,
  "concentrated liquid fear": 55,
  "concentrated liquid suffering": 120,
  "concentrated liquid isolation": 280,
  "potent liquid melancholy": 90,
  "potent liquid ferocity": 140,
  "potent liquid contempt": 220,
};

function defaultEmotionPriceEx(name: string, tierLevel: number): number {
  const lower = name.toLowerCase();
  if (lower in OFFLINE_EMOTION_EX_FALLBACK) return OFFLINE_EMOTION_EX_FALLBACK[lower]!;
  if (tierLevel >= 77) return 260;
  if (tierLevel >= 73) return 110;
  if (tierLevel >= 65) return 55;
  return 10;
}

/**
 * Amulet Anoint & Liquid Emotion optimizer using bundled `emotions-1.0.json` recipes
 * (tagged `inherited_from_0_5_verify_in_game` where PoB2 1.0 tree data lacks recipes),
 * live `poe2scout` Liquid Emotion prices, build-aware scoring, and `Allocates <Notable>` Trade2 URLs.
 */
export async function planAmuletAnoint(
  params: AnointPlanParams,
  opts: FetcherOptions = {},
): Promise<AnointPlanResult> {
  const pack = loadEmotionsPack10(params.dataPath);
  const build =
    params.build ??
    (params.code_or_xml ? parsePobBuild(params.code_or_xml) : null);

  const focus = params.focus ?? "balanced";
  const limit = Math.max(1, Math.min(25, params.limit ?? 10));
  const league = params.league?.trim() || "Conquerors of Wraeclast";
  const warnings: string[] = [];

  // Build lookup maps for Liquid Emotions
  const priceMap = new Map<string, number>();
  for (const em of pack.emotions) {
    priceMap.set(em.name.toLowerCase(), defaultEmotionPriceEx(em.name, em.tierLevel));
  }

  let priceSource: AnointPlanResult["price_source"] = "offline_tier_fallback";
  let exPerDiv = Math.max(1, params.ex_per_div ?? 120);

  if (params.emotion_prices_override) {
    priceSource = "override";
    for (const [k, v] of Object.entries(params.emotion_prices_override)) {
      if (typeof v === "number" && Number.isFinite(v) && v >= 0) {
        priceMap.set(k.trim().toLowerCase(), v);
      }
    }
  } else if (params.execute !== false) {
    try {
      const [scoutDelirium, scoutCurrency] = await Promise.all([
        fetchPoe2ScoutPrices({ league, category: "delirium", fetchImpl: opts.fetchImpl, userAgent: opts.userAgent }).catch(() => null),
        fetchPoe2ScoutPrices({ league, category: "currency", fetchImpl: opts.fetchImpl, userAgent: opts.userAgent }).catch(() => null),
      ]);
      const matchedItems = [...(scoutDelirium?.items ?? []), ...(scoutCurrency?.items ?? [])];
      let matchedCount = 0;
      for (const item of matchedItems) {
        if (item.priceEx == null) continue;
        const lower = item.name.toLowerCase();
        if (lower === "divine orb" && !params.ex_per_div) {
          exPerDiv = Math.max(1, item.priceEx);
        }
        if (/liquid|distilled/i.test(lower)) {
          priceMap.set(lower, item.priceEx);
          matchedCount++;
        }
      }
      if (matchedCount > 0) {
        priceSource = "poe2scout";
      } else {
        warnings.push("No Liquid Emotion prices matched from poe2scout; used offline tier-based ex fallback estimates.");
      }
    } catch {
      warnings.push("Could not reach poe2scout for live Liquid Emotion prices; used offline tier-based ex fallback estimates.");
    }
  }

  const allocatedIds = new Set<number>(build?.passiveNodeIds ?? []);
  let currentAnoint: string | null = null;
  if (build) {
    const amulet = build.items.find((i) => !i.isSwap && /^amulet$/i.test(i.slot));
    const anointLine = [...(amulet?.implicits ?? []), ...(amulet?.explicits ?? [])].find((l) =>
      /^Allocates\s+/i.test(l.trim()),
    );
    if (anointLine) {
      currentAnoint = anointLine.trim().replace(/^Allocates\s+/i, "").trim();
    }
    const tree = analyzePobTree(build, { dataPath: params.dataPath });
    for (const n of tree.notables) allocatedIds.add(n.id);
  }

  // Filter out already allocated notables & rank remaining anointables
  const scored: AnointCandidate[] = [];
  for (const notable of pack.notables) {
    if (allocatedIds.has(notable.nodeId)) continue;

    const score = build
      ? scorePassiveStatsForBuild(notable.stats, "notable", build)
      : scorePassiveStatsForBuild(notable.stats, "notable", {
          className: "Unknown",
          ascendancy: "None",
          level: 90,
          mainSkill: null,
          stats: {},
          config: {},
          items: [],
          skillGroups: [],
          passiveNodeIds: [],
        });

    const combined =
      focus === "dps"
        ? score.dps_pct + score.ehp_pct * 0.25
        : focus === "ehp"
          ? score.ehp_pct + score.dps_pct * 0.25
          : score.dps_pct + score.ehp_pct * 0.7;

    if (combined <= 0) continue;

    const breakdown = notable.recipe.map((emName) => ({
      name: emName,
      price_ex: Math.round((priceMap.get(emName.toLowerCase()) ?? 10) * 100) / 100,
    }));
    const totalCostEx = Math.round(breakdown.reduce((sum, e) => sum + e.price_ex, 0) * 100) / 100;
    if (params.budget_ex != null && totalCostEx > params.budget_ex) continue;

    const totalCostDiv = Math.round((totalCostEx / exPerDiv) * 1000) / 1000;
    const effPer100Ex = Math.round((combined / Math.max(1, totalCostEx)) * 100 * 10) / 10;

    registerTrade2AllocateStats([{ notable: notable.name, hash: String(notable.nodeId) }]);
    const tradeUrl = buildTrade2SearchUrl({
      league,
      category: "accessory.amulet",
      stats: [`Allocates ${notable.name}`],
    }).url;

    scored.push({
      node_id: notable.nodeId,
      name: notable.name,
      stats: notable.stats,
      recipe: notable.recipe,
      recipe_short: notable.recipeShort,
      recipe_provenance: notable.recipe_provenance,
      estimated_dps_pct: score.dps_pct,
      estimated_ehp_pct: score.ehp_pct,
      combined_score: Math.round(combined * 10) / 10,
      total_cost_ex: totalCostEx,
      total_cost_div: totalCostDiv,
      efficiency_per_100_ex: effPer100Ex,
      trade_url: tradeUrl,
      emotion_cost_breakdown: breakdown,
    });
  }

  scored.sort((a, b) => b.combined_score - a.combined_score || a.total_cost_ex - b.total_cost_ex);

  return {
    build: build
      ? {
          className: build.className,
          ascendancy: build.ascendancy,
          level: build.level,
          mainSkill: build.mainSkill,
          current_anoint: currentAnoint,
        }
      : null,
    league,
    focus,
    price_source: priceSource,
    recipe_provenance_note:
      "PoB2 TreeData/1_0 omits anoint recipes; recipes are loaded from 0_5/tree.lua (`inherited_from_0_5_verify_in_game`) with 1.0 Liquid Emotion tiers from LiquidEmotions.lua.",
    ex_per_div: exPerDiv,
    recommendations: scored.slice(0, limit),
    warnings,
  };
}
