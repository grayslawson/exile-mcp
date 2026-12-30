import { loadEmotionsPack10, type NotableRecipeEntry10 } from "../data/gamedata.js";
import { DEFAULT_EX_PER_DIV } from "../economy/divineRate.js";
import { fetchPoe2ScoutPrices, type FetcherOptions } from "../meta/fetchers.js";
import { buildTrade2SearchUrl, DEFAULT_POE2_LEAGUE, registerTrade2AllocateStats } from "../trade/url.js";
import { list, pctChange, runOp } from "./engine.js";
import { decodePobCodeToXml, parsePobBuild, type ParsedPobBuild } from "./parser.js";
import { analyzePobTree } from "./tree.js";

export interface AnointPlanParams {
  code_or_xml?: string;
  build?: ParsedPobBuild;
  league?: string;
  focus?: "balanced" | "dps" | "ehp";
  target_slot?: "auto" | "Amulet" | "Helmet";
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
  /** Net change from swapping the current anoint for this one, per Path of Building; null without a calculation. */
  estimated_dps_pct: number | null;
  estimated_ehp_pct: number | null;
  combined_score: number | null;
  total_cost_ex: number;
  total_cost_div: number;
  efficiency_per_100_ex: number | null;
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
    helmet_anoint?: string | null;
    raven_touched_helmet?: boolean;
  } | null;
  anoint_mode?: "amulet" | "helmet_second_anoint";
  target_slot?: "Amulet" | "Helmet";
  league: string;
  focus: "balanced" | "dps" | "ehp";
  price_source: "poe2scout" | "override" | "offline_tier_fallback";
  recipe_provenance_note: string;
  ex_per_div: number;
  calculation: "pob" | "candidates_only";
  main_skill?: string;
  base_dps?: number;
  base_ehp?: number;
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

interface EngineAnoints {
  base: { dps: number; ehp: number };
  main_skill?: string;
  nodes: unknown;
}

interface EngineItems {
  base: { dps: number; ehp: number };
  main_skill?: string;
  items: Array<{ stats?: { dps: number; ehp: number }; unread?: string[]; error?: string }>;
}

const MANA_FLASK_DEPENDENT_RE = /\bif you'?ve used a mana flask\b|\bwhen you use a mana flask\b/i;

function isManaFlaskDependentNotable(notable: Pick<NotableRecipeEntry10, "name" | "stats">): boolean {
  if (/^fortified flask$/i.test(notable.name.trim())) return true;
  return MANA_FLASK_DEPENDENT_RE.test(notable.stats.join(" "));
}

function stripModTags(line: string): string {
  return line.replace(/\{[^}]*\}/g, "").trim();
}

function findItemAnoint(item: { implicits?: string[]; explicits?: string[] } | undefined): string | null {
  if (!item) return null;
  const line = [...(item.implicits ?? []), ...(item.explicits ?? [])].find((l) =>
    /^Allocates\s+/i.test(stripModTags(l)),
  );
  return line ? stripModTags(line).replace(/^Allocates\s+/i, "").trim() : null;
}

function hasRavenTouchedMod(item: { runes?: string[]; implicits?: string[]; explicits?: string[] } | undefined): boolean {
  if (!item) return false;
  if ((item.runes ?? []).some((r) => /raven[- ]touched/i.test(r))) return true;
  return [...(item.implicits ?? []), ...(item.explicits ?? [])].some((l) =>
    /\braven[- ]touched\b/i.test(stripModTags(l)),
  );
}

function decodeXmlEntitiesSimple(text: string): string {
  return text
    .replace(/&apos;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&amp;/g, "&");
}

function injectAnointIntoItemRaw(raw: string, notableName: string): string {
  const cleaned = decodeXmlEntitiesSimple(raw.replace(/<ModRange\b[^>]*\/?>/gi, "")).trim();
  const lines = cleaned.split(/\r?\n/);
  const existingAllocIdx = lines.findIndex((l) => /^Allocates\s+/i.test(stripModTags(l)));
  if (existingAllocIdx >= 0) {
    lines[existingAllocIdx] = `{enchant}Allocates ${notableName}`;
    return lines.join("\n");
  }
  const impIdx = lines.findIndex((l) => /^Implicits:\s*\d+/i.test(l.trim()));
  if (impIdx >= 0) {
    const match = lines[impIdx]!.match(/Implicits:\s*(\d+)/i);
    const count = match ? Number(match[1]) : 0;
    lines[impIdx] = `Implicits: ${count + 1}`;
    lines.splice(impIdx + 1, 0, `{enchant}Allocates ${notableName}`);
    return lines.join("\n");
  }
  lines.push("Implicits: 1", `{enchant}Allocates ${notableName}`);
  return lines.join("\n");
}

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
 * (checking PoB2 `TreeData/1_0/tree.lua` first and falling back to `0_5/tree.lua` tagged
 * `inherited_from_0_5_verify_in_game` where 1.0 tree data lacks recipes),
 * live `poe2scout` Liquid Emotion prices, DPS/EHP changes calculated by Path of Building, and `Allocates <Notable>`
 * Trade2 URLs. Without a calc engine it lists candidates by cost with no numbers.
 */
export async function planAmuletAnoint(
  params: AnointPlanParams,
  opts: FetcherOptions & { env?: Record<string, string | undefined> } = {},
): Promise<AnointPlanResult> {
  const pack = loadEmotionsPack10(params.dataPath);
  const build =
    params.build ??
    (params.code_or_xml ? parsePobBuild(params.code_or_xml) : null);

  const focus = params.focus ?? "balanced";
  const limit = Math.max(1, Math.min(25, params.limit ?? 10));
  const league = params.league?.trim() || DEFAULT_POE2_LEAGUE;
  const warnings: string[] = [];

  // Build lookup maps for Liquid Emotions
  const priceMap = new Map<string, number>();
  for (const em of pack.emotions) {
    priceMap.set(em.name.toLowerCase(), defaultEmotionPriceEx(em.name, em.tierLevel));
  }

  let priceSource: AnointPlanResult["price_source"] = "offline_tier_fallback";
  let exPerDiv = Math.max(1, params.ex_per_div ?? DEFAULT_EX_PER_DIV);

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
  let helmetAnoint: string | null = null;
  let ravenTouchedHelmet = false;
  let hasCradleOfBlood = false;
  let hasManaFlask = false;
  let helmetItem: ParsedPobBuild["items"][number] | undefined;

  if (build) {
    const amulet = build.items.find((i) => !i.isSwap && /^amulet$/i.test(i.slot));
    currentAnoint = findItemAnoint(amulet);

    helmetItem = build.items.find((i) => !i.isSwap && /^helmet$/i.test(i.slot));
    helmetAnoint = findItemAnoint(helmetItem);
    ravenTouchedHelmet = hasRavenTouchedMod(helmetItem);

    hasCradleOfBlood = build.items.some(
      (i) =>
        !i.isSwap &&
        (/cradle of blood/i.test(i.name) ||
          /cradle of blood/i.test(i.base) ||
          (/anemic/i.test(i.base) &&
            [...(i.implicits ?? []), ...(i.explicits ?? [])].some((l) => /no mana recovery/i.test(stripModTags(l))))),
    );
    const equippedFlasks = build.items.filter((i) => !i.isSwap && /^flask\s+\d+$/i.test(i.slot));
    hasManaFlask = equippedFlasks.some(
      (i) =>
        (/mana\s+flask/i.test(i.base) || /mana\s+flask/i.test(i.name)) &&
        !/cradle of blood/i.test(i.name) &&
        !/cradle of blood/i.test(i.base) &&
        ![...(i.implicits ?? []), ...(i.explicits ?? [])].some((l) => /no mana recovery/i.test(stripModTags(l))),
    );

    const tree = analyzePobTree(build, { dataPath: params.dataPath });
    for (const n of tree.notables) allocatedIds.add(n.id);
  }

  const manaFlaskUnavailable = build ? hasCradleOfBlood || !hasManaFlask : false;
  const requestedSlot = params.target_slot ?? "auto";
  const isHelmetSecondAnoint =
    requestedSlot === "Helmet"
      ? Boolean(helmetItem)
      : requestedSlot === "Amulet"
        ? false
        : Boolean(ravenTouchedHelmet && !helmetAnoint && currentAnoint);
  const targetSlot: "Amulet" | "Helmet" = isHelmetSecondAnoint ? "Helmet" : "Amulet";
  const anointMode: "amulet" | "helmet_second_anoint" = isHelmetSecondAnoint ? "helmet_second_anoint" : "amulet";

  if (requestedSlot === "Helmet" && !helmetItem) {
    warnings.push("target_slot was set to Helmet, but no equipped Helmet was found in the build; falling back to Amulet.");
  } else if (requestedSlot === "Helmet" && !ravenTouchedHelmet) {
    warnings.push(
      "target_slot is Helmet, but the equipped Helmet does not currently have a Raven-Touched Shard socketed (required in PoE2 1.0 to anoint a Helmet).",
    );
  } else if (isHelmetSecondAnoint && helmetAnoint) {
    warnings.push(
      `Evaluating replacement anoints for your Raven-Touched Helmet (replacing "${helmetAnoint}" while preserving Amulet anoint${currentAnoint ? ` "${currentAnoint}"` : ""}).`,
    );
  } else if (isHelmetSecondAnoint) {
    warnings.push(
      `Raven-Touched Helmet detected with no Helmet anoint yet while Amulet has "${currentAnoint}". Evaluating candidates as an additive 2nd Helmet anoint (preserving "${currentAnoint}" and excluding it from recommendations).`,
    );
  } else if (ravenTouchedHelmet && helmetAnoint && currentAnoint && requestedSlot === "auto") {
    warnings.push(
      `Raven-Touched Helmet already allocates "${helmetAnoint}" alongside Amulet "${currentAnoint}". Evaluating Amulet swaps by default; pass target_slot: "Helmet" to evaluate replacing the Helmet's "${helmetAnoint}" anoint instead.`,
    );
  } else if (ravenTouchedHelmet && !helmetAnoint && !currentAnoint) {
    warnings.push(
      "Raven-Touched Helmet detected with no Helmet anoint yet; once the Amulet is anointed, the Helmet can hold an additional additive 2nd anoint.",
    );
  }

  if (manaFlaskUnavailable && currentAnoint) {
    const currentEntry = pack.notables.find((n) => n.name.toLowerCase() === currentAnoint!.toLowerCase());
    if (currentEntry && isManaFlaskDependentNotable(currentEntry)) {
      warnings.push(
        `Current anoint "${currentAnoint}" depends on using a Mana Flask, which cannot trigger because ${
          hasCradleOfBlood
            ? "the build equips Cradle of Blood (No Mana Recovery Anemic Flask)"
            : "no Mana Flask is equipped"
        }.`,
      );
    }
  }

  const excludedNames = new Set<string>();
  if (currentAnoint) excludedNames.add(currentAnoint.toLowerCase());
  if (helmetAnoint) excludedNames.add(helmetAnoint.toLowerCase());

  const filteredManaFlaskNotables: string[] = [];
  const affordable = pack.notables.flatMap((notable) => {
    if (allocatedIds.has(notable.nodeId) || excludedNames.has(notable.name.toLowerCase())) return [];
    if (manaFlaskUnavailable && isManaFlaskDependentNotable(notable)) {
      filteredManaFlaskNotables.push(notable.name);
      return [];
    }
    const breakdown = notable.recipe.map((emName) => ({
      name: emName,
      price_ex: Math.round((priceMap.get(emName.toLowerCase()) ?? 10) * 100) / 100,
    }));
    const totalCostEx = Math.round(breakdown.reduce((sum, e) => sum + e.price_ex, 0) * 100) / 100;
    if (params.budget_ex != null && totalCostEx > params.budget_ex) return [];
    return [{ notable, breakdown, totalCostEx }];
  });

  if (manaFlaskUnavailable && filteredManaFlaskNotables.length > 0) {
    const sample = filteredManaFlaskNotables.includes("Fortified Flask")
      ? "Fortified Flask"
      : filteredManaFlaskNotables[0]!;
    warnings.push(
      `Filtered out ${filteredManaFlaskNotables.length} Mana-Flask-dependent anoint(s) (including ${sample}) because ${
        hasCradleOfBlood
          ? "the build equips Cradle of Blood (No Mana Recovery Anemic Flask)"
          : "no Mana Flask is equipped"
      }.`,
    );
  }

  // Net DPS/EHP change per Notable name, from Path of Building. Null means no numbers: nothing is estimated.
  let gains: Map<string, { dps: number; ehp: number }> | null = null;
  let calculated: { main_skill?: string; base_dps: number; base_ehp: number } | null = null;
  try {
    if (!params.code_or_xml) throw new Error("no build XML to calculate");
    const xml = decodePobCodeToXml(params.code_or_xml);
    const round2 = (n: number) => Math.round(n * 100) / 100;
    if (isHelmetSecondAnoint && helmetItem?.raw) {
      // Evaluate as an additive Helmet anoint via `items` so the Amulet's existing anoint stays untouched.
      const candidates = affordable.map((c) => ({
        slot: "Helmet",
        raw: injectAnointIntoItemRaw(helmetItem!.raw, c.notable.name),
      }));
      const raw = await runOp<EngineItems>("items", xml, { candidates }, { env: opts.env });
      const itemsRes = list<EngineItems["items"][number]>(raw.items);
      gains = new Map();
      for (let i = 0; i < affordable.length; i++) {
        const res = itemsRes[i];
        if (!res || res.error || !res.stats) continue;
        gains.set(affordable[i]!.notable.name, {
          dps: round2(pctChange(res.stats.dps, raw.base.dps)),
          ehp: round2(pctChange(res.stats.ehp, raw.base.ehp)),
        });
      }
      calculated = {
        ...(raw.main_skill ? { main_skill: raw.main_skill } : {}),
        base_dps: Math.round(raw.base.dps),
        base_ehp: Math.round(raw.base.ehp),
      };
      if (raw.base.dps <= 0) warnings.push("The build's main skill deals no DPS in Path of Building, so every DPS change reads 0.");
    } else {
      const raw = await runOp<EngineAnoints>(
        "anoints",
        xml,
        { names: affordable.map((c) => c.notable.name) },
        { env: opts.env },
      );
      gains = new Map(
        list<{ name: string; stats: { dps: number; ehp: number } }>(raw.nodes).map((n) => [
          n.name,
          { dps: round2(pctChange(n.stats.dps, raw.base.dps)), ehp: round2(pctChange(n.stats.ehp, raw.base.ehp)) },
        ]),
      );
      calculated = {
        ...(raw.main_skill ? { main_skill: raw.main_skill } : {}),
        base_dps: Math.round(raw.base.dps),
        base_ehp: Math.round(raw.base.ehp),
      };
      if (raw.base.dps <= 0) warnings.push("The build's main skill deals no DPS in Path of Building, so every DPS change reads 0.");
    }
  } catch (e) {
    warnings.push(
      `No DPS/EHP numbers: Path of Building did not run (${e instanceof Error ? e.message : String(e)}). Candidates are listed by Liquid Emotion cost only, not by how good they are for the build.`,
    );
  }

  const scored: AnointCandidate[] = [];
  for (const { notable, breakdown, totalCostEx } of affordable) {
    const gain = gains?.get(notable.name);
    const combined = !gain
      ? null
      : focus === "dps"
        ? gain.dps + gain.ehp * 0.25
        : focus === "ehp"
          ? gain.ehp + gain.dps * 0.25
          : gain.dps + gain.ehp * 0.7;
    // With numbers, only Notables that improve on the current build are recommendations.
    if (gains && (combined === null || combined < 0.05)) continue;

    scored.push({
      node_id: notable.nodeId,
      name: notable.name,
      stats: notable.stats,
      recipe: notable.recipe,
      recipe_short: notable.recipeShort,
      recipe_provenance: notable.recipe_provenance,
      estimated_dps_pct: gain?.dps ?? null,
      estimated_ehp_pct: gain?.ehp ?? null,
      combined_score: combined === null ? null : Math.round(combined * 10) / 10,
      total_cost_ex: totalCostEx,
      total_cost_div: Math.round((totalCostEx / exPerDiv) * 1000) / 1000,
      efficiency_per_100_ex: combined === null ? null : Math.round((combined / Math.max(1, totalCostEx)) * 100 * 10) / 10,
      trade_url: "",
      emotion_cost_breakdown: breakdown,
    });
  }

  scored.sort(
    (a, b) => (b.combined_score ?? 0) - (a.combined_score ?? 0) || a.total_cost_ex - b.total_cost_ex || a.name.localeCompare(b.name),
  );
  const recommendations = scored.slice(0, limit);
  for (const c of recommendations) {
    registerTrade2AllocateStats([{ notable: c.name, hash: String(c.node_id) }]);
    const tradeCategory = isHelmetSecondAnoint ? "armour.helmet" : "accessory.amulet";
    c.trade_url = buildTrade2SearchUrl({ league, category: tradeCategory, stats: [`Allocates ${c.name}`] }).url;
  }
  if (gains && recommendations.length === 0) {
    warnings.push(
      isHelmetSecondAnoint
        ? `No ${params.budget_ex != null ? "affordable " : ""}2nd Helmet anoint improves DPS or EHP alongside "${currentAnoint}".`
        : `No ${params.budget_ex != null ? "affordable " : ""}anoint improves DPS or EHP${currentAnoint ? ` over the current one (${currentAnoint})` : ""}.`,
    );
  }

  const confirmed10Count = pack.notables.filter((n) => n.recipe_provenance === "confirmed_1_0").length;
  const inherited05Count = pack.notables.length - confirmed10Count;
  const recipeProvenanceNote =
    confirmed10Count === pack.notables.length && pack.notables.length > 0
      ? "Anoint recipes loaded from PoB2 TreeData/1_0/tree.lua (`confirmed_1_0`) with 1.0 Liquid Emotion tiers from LiquidEmotions.lua."
      : confirmed10Count > 0
        ? `Anoint recipes check PoB2 TreeData/1_0/tree.lua first (${confirmed10Count} confirmed_1_0) and fall back to 0_5/tree.lua where 1_0 lacks them (${inherited05Count} inherited_from_0_5_verify_in_game), with 1.0 Liquid Emotion tiers from LiquidEmotions.lua.`
        : `Anoint recipes check PoB2 TreeData/1_0/tree.lua first; 1_0 currently omits recipes, so all ${inherited05Count} recipes fall back to 0_5/tree.lua (\`inherited_from_0_5_verify_in_game\` — verify in-game) with 1.0 Liquid Emotion tiers from LiquidEmotions.lua.`;

  return {
    build: build
      ? {
          className: build.className,
          ascendancy: build.ascendancy,
          level: build.level,
          mainSkill: build.mainSkill,
          current_anoint: currentAnoint,
          helmet_anoint: helmetAnoint,
          raven_touched_helmet: ravenTouchedHelmet,
        }
      : null,
    anoint_mode: anointMode,
    target_slot: targetSlot,
    league,
    focus,
    price_source: priceSource,
    recipe_provenance_note: recipeProvenanceNote,
    ex_per_div: exPerDiv,
    calculation: gains ? "pob" : "candidates_only",
    ...calculated,
    recommendations,
    warnings,
  };
}
