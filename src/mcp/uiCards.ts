export type UiBadgeTone = "info" | "positive" | "warning" | "critical" | "gold";

export interface UiCardBadge {
  label: string;
  tone: UiBadgeTone;
}

export interface UiCardStat {
  label: string;
  value: string;
  hint?: string;
  tone?: UiBadgeTone;
}

export interface UiCardStep {
  index: number;
  title: string;
  detail: string;
  cost?: string;
  onHit?: string;
  onMiss?: string;
}

export interface UiCardAction {
  label: string;
  kind: "url" | "copy" | "tool";
  value: string;
}

export interface BatchPriceCardRow {
  index: number;
  name: string;
  baseType: string;
  rarity: string;
  pricingMethod: "live_comps" | "heuristic_fallback";
  priceStatus?: "live_verified" | "thin_market" | "no_live_comps";
  confidence: string;
  tierBand: string | null;
  estimatedMinEx: number | null;
  estimatedMaxEx: number | null;
  estimatedMinDiv: number | null;
  estimatedMaxDiv: number | null;
  recommendedStartPrice: string | null;
  compUrl: string | null;
  isHighlight: boolean;
  rateLimitedSkipped: boolean;
  note?: string;
}

export interface BatchPriceCardData {
  league: string;
  highlightMinDiv: number;
  totalItems: number;
  pricedLive: number;
  heuristicCount: number;
  rateLimitedCount: number;
  truncatedCount: number;
  exaltedPerDivine: number | null;
  rows: BatchPriceCardRow[];
}

export interface PeerStatPercentileBar {
  scope: string;
  stat: string;
  label: string;
  value: number;
  peerMedian: number;
  delta: number;
  percentile: number;
  sampleSize: number;
}

export interface PeerAdoptionItem {
  name: string;
  count: number;
  adoptionPct: number;
  slot?: string;
  rarity?: string;
  kind?: string;
  nodeId?: number;
}

export interface PeerRuneSlotSummary {
  slot: string;
  mineRunes: string[];
  topRunes: PeerAdoptionItem[];
}

export interface PeerDiffCardData {
  slug: string | null;
  peers: number;
  fresh: boolean | null;
  ageHours: number | null;
  characterLabel: string;
  dpsSourceMine: string | null;
  statPercentiles: PeerStatPercentileBar[];
  uniqueGaps: PeerAdoptionItem[];
  mineAnoint: string | null;
  topAnoints: PeerAdoptionItem[];
  runeConsensus: PeerRuneSlotSummary[];
  mineJewels: string[];
  topJewels: PeerAdoptionItem[];
  sampledPassivePeers: number;
  highAdoptionSkipped: PeerAdoptionItem[];
  lowAdoptionSpent: PeerAdoptionItem[];
}

export interface FilterHiddenValuableRow {
  item: string;
  category: string;
  matchedRuleLine: number | null;
  reason: string;
}

export interface FilterClutterWarningRow {
  item: string;
  matchedRuleLine: number | null;
  suggestion: string;
}

export interface FilterDiffCardData {
  verdict: "safe" | "hiding_valuables" | "cluttered";
  strictness: string;
  league: string | null;
  buildLabel: string | null;
  totalBlocks: number;
  showBlocks: number;
  hideBlocks: number;
  minimalBlocks: number;
  hiddenValuables: FilterHiddenValuableRow[];
  clutterWarnings: FilterClutterWarningRow[];
  suggestedPatch: string;
}

export interface ExileMcpUiCard {
  schemaVersion: "1.0";
  kind:
    | "craft_plan"
    | "price_item"
    | "pob_audit"
    | "commander_plan"
    | "waystone_regex"
    | "batch_price"
    | "peer_diff"
    | "filter_diff";
  title: string;
  subtitle?: string;
  badges: UiCardBadge[];
  stats: UiCardStat[];
  steps?: UiCardStep[];
  warnings?: string[];
  actions?: UiCardAction[];
  resourceUri?: string;
  batchPrice?: BatchPriceCardData;
  peerDiff?: PeerDiffCardData;
  filterDiff?: FilterDiffCardData;
}

export const MCP_APP_MIME_TYPE = "text/html;profile=mcp-app" as const;

export const MCP_UI_RESOURCES = [
  {
    uri: "exile-mcp://ui/craft-card",
    name: "ExileMcp Craft Plan Card",
    description: "Interactive dark-theme MCP App card for PoE2 MDP crafting plans, cost quantiles, bailout thresholds, and step recovery.",
    mimeType: MCP_APP_MIME_TYPE,
  },
  {
    uri: "exile-mcp://ui/price-card",
    name: "ExileMcp Price Appraisal Card",
    description: "Interactive dark-theme MCP App card for PoE2 zero-comp item price checks, meta demand multipliers, and Trade2 comp links.",
    mimeType: MCP_APP_MIME_TYPE,
  },
  {
    uri: "exile-mcp://ui/batch-price-card",
    name: "ExileMcp Batch Dump-Tab Price Table",
    description: "Interactive dark-theme MCP App table for PoE2 dump-tab batch pricing with highlight thresholds, sortable value rows, live_comps vs heuristic_fallback badges, and clickable Trade2 comp links.",
    mimeType: MCP_APP_MIME_TYPE,
  },
  {
    uri: "exile-mcp://ui/peer-diff-card",
    name: "ExileMcp PoB2 vs poe.ninja Peer Diff Card",
    description: "Interactive dark-theme MCP App card comparing PoB2 characters against poe.ninja peers with stat percentile bars, unique adoption gaps, top peer anoints/runes/jewels, and passive tree heatmap gaps.",
    mimeType: MCP_APP_MIME_TYPE,
  },
  {
    uri: "exile-mcp://ui/filter-diff-card",
    name: "ExileMcp Loot Filter Audit Card",
    description: "Interactive dark-theme MCP App card for PoE2 loot filter audits showing verdict badge, hidden valuables alert table, juiced-map clutter warnings, and one-click copyable .filter override patch.",
    mimeType: MCP_APP_MIME_TYPE,
  },
] as const;

function asRecord(v: unknown): Record<string, unknown> | null {
  return v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : null;
}

function asString(v: unknown, fallback = ""): string {
  return typeof v === "string" ? v.trim() : fallback;
}

function asNumber(v: unknown): number | null {
  return typeof v === "number" && Number.isFinite(v) ? v : null;
}

function asBoolean(v: unknown): boolean | null {
  return typeof v === "boolean" ? v : null;
}

function asStringArray(v: unknown): string[] {
  if (!Array.isArray(v)) return [];
  return v.filter((x): x is string => typeof x === "string" && x.trim().length > 0).map((x) => x.trim());
}

function asRecordArray(v: unknown): Record<string, unknown>[] {
  if (!Array.isArray(v)) return [];
  return v.map(asRecord).filter((x): x is Record<string, unknown> => x !== null);
}

function formatNum(n: number | null, digits = 1): string {
  if (n === null) return "n/a";
  const rounded = Math.round(n * 10 ** digits) / 10 ** digits;
  return Number.isInteger(rounded) ? rounded.toLocaleString("en-US") : rounded.toLocaleString("en-US", { maximumFractionDigits: digits });
}

function formatEx(n: number | null): string {
  return n === null ? "n/a" : `${formatNum(n, 1)} ex`;
}

function formatSignedEx(n: number | null): string {
  if (n === null) return "n/a";
  const prefix = n > 0 ? "+" : "";
  return `${prefix}${formatNum(n, 1)} ex`;
}

function formatDiv(n: number | null): string {
  return n === null ? "n/a" : `${formatNum(n, 2)} div`;
}

function formatCompact(n: number | null): string {
  if (n === null) return "n/a";
  const abs = Math.abs(n);
  if (abs >= 1_000_000) return `${(n / 1_000_000).toFixed(2)}M`;
  if (abs >= 10_000) return `${(n / 1_000).toFixed(1)}k`;
  return Math.round(n).toLocaleString("en-US");
}

function capitalize(s: string): string {
  if (!s) return s;
  return s.charAt(0).toUpperCase() + s.slice(1);
}

/** Validates that a URL is strictly `https://` before rendering or opening it. */
export function sanitizeHttpsUrl(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === "https:" ? parsed.toString() : null;
  } catch {
    return null;
  }
}

/** Strict HTML entity escaper for `& < > " '` to prevent XSS in MCP App HTML output. */
export function escapeHtml(s: string): string {
  return String(s)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function craftVerdictTone(verdict: string): UiBadgeTone {
  switch (verdict.toUpperCase()) {
    case "CRAFT":
      return "positive";
    case "BUY":
      return "warning";
    case "BORDERLINE":
      return "gold";
    default:
      return "info";
  }
}

export function buildCraftPlanCard(payload: Record<string, unknown>): ExileMcpUiCard {
  const base = asString(payload.base, "Item Base");
  const ilvl = asNumber(payload.ilvl);
  const targets = asStringArray(payload.targets);
  const strategy = asString(payload.recommended_strategy);
  const expected = asNumber(payload.expected_cost_exalted);
  const p10 = asNumber(payload.p10_exalted);
  const p50 = asNumber(payload.p50_exalted);
  const p80 = asNumber(payload.p80_exalted);
  const p95 = asNumber(payload.p95_exalted);
  const buyEx = asNumber(payload.buy_exalted);
  const bailout = asNumber(payload.bailout_exalted);
  const restartEx = asNumber(payload.sunk_cost_restart_ex);
  const verdict = asString(payload.trade_vs_craft, "UNPRICED").toUpperCase();
  const solver = asString(payload.solver);
  const sims = asNumber(payload.sims);
  const provenanceText = asString(payload.pool_provenance) || asString(payload.provenance);

  const badges: UiCardBadge[] = [
    { label: verdict, tone: craftVerdictTone(verdict) },
    {
      label: solver === "ssp_mdp" ? "SSP MDP" : solver === "heuristic" ? "Heuristic" : "MDP Solver",
      tone: solver === "ssp_mdp" ? "gold" : "info",
    },
  ];
  if (sims !== null && sims > 0) {
    badges.push({ label: `${sims.toLocaleString("en-US")} sims`, tone: "info" });
  }

  const quantileParts: string[] = [];
  if (p50 !== null) quantileParts.push(`p50 ${formatEx(p50)}`);
  if (p80 !== null) quantileParts.push(`p80 ${formatEx(p80)}`);
  if (p95 !== null) quantileParts.push(`p95 ${formatEx(p95)}`);

  const stats: UiCardStat[] = [
    {
      label: "Expected Cost",
      value: formatEx(expected),
      hint: buyEx !== null ? `Trade buy comp: ${formatEx(buyEx)}` : "Supply buy_exalted for buy-vs-craft verdict",
      tone: "gold",
    },
    {
      label: "Quantiles (p50 / p80 / p95)",
      value: quantileParts.length > 0 ? quantileParts.join(" · ") : "n/a",
      hint: p10 !== null ? `Lucky p10: ${formatEx(p10)}` : "Monte Carlo cost spread",
    },
    {
      label: "Bailout Threshold",
      value: formatEx(bailout),
      hint: restartEx !== null ? `Fresh base restart: ${formatEx(restartEx)}` : "Stop and reassess if spend crosses this line",
      tone: "warning",
    },
    {
      label: "Buy vs Craft",
      value: verdict,
      hint:
        verdict === "CRAFT"
          ? "Crafting EV beats trade buy price"
          : verdict === "BUY"
            ? "Buying on trade is cheaper than crafting EV"
            : verdict === "BORDERLINE"
              ? "Close to trade price — watch variance"
              : "Add a trade comp price to compare",
      tone: craftVerdictTone(verdict),
    },
  ];

  const rawSteps = asRecordArray(payload.steps);
  const steps: UiCardStep[] = rawSteps.map((s, idx) => {
    const recovery = asRecord(s.recovery);
    const hitProb = asNumber(s.hit_prob);
    const costEx = asNumber(s.cost_exalted);
    const notes = asString(s.notes);
    const probText = hitProb !== null ? `Hit odds: ${(hitProb * 100).toFixed(1)}%` : "";
    const detail = [notes, probText].filter(Boolean).join(" · ") || "Execute crafting step";
    const onHit = asString(recovery?.onHit) || asString(s.onHit) || undefined;
    const rawOnMiss = asString(recovery?.onMiss) || asString(s.onMiss);
    const bailoutNote = asString(recovery?.bailoutNote);
    const onMiss = [rawOnMiss, bailoutNote].filter(Boolean).join(" — ") || undefined;
    return {
      index: asNumber(s.step) ?? idx + 1,
      title: asString(s.action, `Step ${idx + 1}`),
      detail,
      ...(costEx !== null ? { cost: formatEx(costEx) } : {}),
      ...(onHit ? { onHit } : {}),
      ...(onMiss ? { onMiss } : {}),
    };
  });

  const warnings: string[] = [
    ...asStringArray(payload.warnings),
    ...asStringArray(payload.provisional_notes),
  ];
  if (/community|provisional|estimate/i.test(provenanceText)) {
    warnings.push(`Provisional weights note: ${provenanceText}`);
  }
  if (verdict === "BUY" && buyEx !== null && expected !== null) {
    warnings.push(`Expected craft cost (${formatEx(expected)}) exceeds market buy (${formatEx(buyEx)}); buying is lower risk.`);
  }

  const actions: UiCardAction[] = [];
  const tradeUrl = sanitizeHttpsUrl(payload.tradeSearchUrl ?? payload.trade_url);
  if (tradeUrl) {
    actions.push({ label: "Check Base Comps on Trade2", kind: "url", value: tradeUrl });
  }
  if (expected !== null) {
    actions.push({
      label: "Copy Craft Summary",
      kind: "copy",
      value: `${base}${ilvl !== null ? ` ilvl ${ilvl}` : ""} [${targets.join(", ")}] — EV ${formatEx(expected)}, bailout ${formatEx(bailout)}, verdict ${verdict}`,
    });
  }
  actions.push({ label: "Mid-Craft Advisor", kind: "tool", value: "poe2_craft_next" });

  return {
    schemaVersion: "1.0",
    kind: "craft_plan",
    title: ilvl !== null ? `Craft Plan: ${base} (ilvl ${ilvl})` : `Craft Plan: ${base}`,
    subtitle: targets.length > 0 ? targets.join(" + ") : strategy || undefined,
    badges,
    stats,
    steps,
    ...(warnings.length > 0 ? { warnings } : {}),
    actions,
    resourceUri: "exile-mcp://ui/craft-card",
  };
}

function tierBandInfo(band: string): { label: string; tone: UiBadgeTone } {
  switch (band.toLowerCase()) {
    case "gg_premium":
      return { label: "GG Premium", tone: "gold" };
    case "great":
      return { label: "Great", tone: "positive" };
    case "good":
      return { label: "Good", tone: "positive" };
    case "above_average":
      return { label: "Above Average", tone: "info" };
    case "average":
      return { label: "Average", tone: "info" };
    case "below_average":
      return { label: "Below Average", tone: "warning" };
    case "vendor":
      return { label: "Vendor", tone: "critical" };
    default:
      return { label: band || "Unranked", tone: "info" };
  }
}

export function buildPriceItemCard(payload: Record<string, unknown>): ExileMcpUiCard {
  const item = asRecord(payload.item);
  const itemName = asString(item?.name);
  const baseType = asString(item?.baseType) || asString(payload.resolvedPool);
  const ilvl = asNumber(item?.ilvl);
  const leagueStage = asString(payload.leagueStage);
  const priceStatusRaw = asString(payload.priceStatus);
  const priceStatus: "live_verified" | "thin_market" | "no_live_comps" | null =
    priceStatusRaw === "live_verified" || priceStatusRaw === "thin_market" || priceStatusRaw === "no_live_comps"
      ? priceStatusRaw
      : null;
  const tierBand = asString(payload.tierBand);
  const confidence = asString(payload.confidence, "low");
  const minEx = asNumber(payload.estimatedMinEx);
  const maxEx = asNumber(payload.estimatedMaxEx);
  const minDiv = asNumber(payload.estimatedMinDiv);
  const maxDiv = asNumber(payload.estimatedMaxDiv);
  const divRate = asNumber(payload.divineInExalted);
  const startPrice = asString(payload.recommendedStartPrice);
  const metaMult = asNumber(payload.metaDemandMultiplier);
  const metaBuilds = asStringArray(payload.metaDemandBuilds);
  const metaReasons = asStringArray(payload.metaDemandReasons);
  const sellingTips = asStringArray(payload.sellingTips);
  const caveat = asString(payload.caveat);
  const totalRes = asNumber(payload.totalResistance);
  const synergyScore = asNumber(payload.synergyScore);
  const tradeUrl = sanitizeHttpsUrl(payload.compSearchUrl) ?? sanitizeHttpsUrl(payload.tradeSearchUrl);

  const title =
    itemName && baseType && itemName.toLowerCase() !== baseType.toLowerCase()
      ? `${itemName} — ${baseType}`
      : itemName || baseType || "PoE2 Price Check";

  const subtitleParts: string[] = [];
  if (ilvl !== null && ilvl > 0) subtitleParts.push(`ilvl ${ilvl}`);
  if (leagueStage) subtitleParts.push(`stage: ${leagueStage}`);
  if (totalRes !== null && totalRes > 0) subtitleParts.push(`${totalRes}% total res`);

  const badges: UiCardBadge[] = [];
  if (priceStatus === "no_live_comps") {
    badges.push({ label: "No live comps", tone: "warning" });
  } else if (priceStatus === "thin_market") {
    badges.push({ label: "Thin market", tone: "warning" });
  } else if (tierBand) {
    badges.push(tierBandInfo(tierBand));
  }
  badges.push({ label: `Confidence: ${confidence}`, tone: confidence === "medium" || confidence === "high" ? "info" : "warning" });
  const pricingMethod = asString(payload.pricingMethod);
  if (priceStatus === "live_verified") {
    badges.push({ label: "Live comps", tone: "positive" });
  } else if (pricingMethod && !priceStatus) {
    badges.push({ label: pricingMethod === "live_comps" ? "Live comps" : "Heuristic fallback", tone: pricingMethod === "live_comps" ? "positive" : "warning" });
  }
  if (metaMult !== null && minDiv !== null) {
    badges.push({
      label: `Meta ${metaMult.toFixed(2)}x`,
      tone: metaMult >= 1.2 ? "gold" : metaMult > 1.0 ? "positive" : metaMult < 1.0 ? "warning" : "info",
    });
  }

  const unpricedLabel =
    priceStatus === "thin_market" ? "Thin market" : priceStatus === "no_live_comps" ? "No live comps" : "n/a";
  const exRange = minEx !== null && maxEx !== null ? `${formatNum(minEx, 0)}–${formatNum(maxEx, 0)} ex` : unpricedLabel;
  const divRange = minDiv !== null && maxDiv !== null ? `${formatNum(minDiv, 2)}–${formatNum(maxDiv, 2)} div` : unpricedLabel;

  const stats: UiCardStat[] = [
    {
      label: "Estimated Range (ex)",
      value: exRange,
      hint: divRate !== null ? `Rate: ${formatNum(divRate, 0)} ex per div` : undefined,
      tone: minEx !== null ? "info" : "warning",
    },
    {
      label: "Estimated Range (div)",
      value: divRange,
      hint: synergyScore !== null && minDiv !== null ? `Composite score: ${formatNum(synergyScore, 1)}` : undefined,
      tone: minDiv !== null ? "gold" : "warning",
    },
    {
      label: "Recommended Start Price",
      value: startPrice || unpricedLabel,
      hint: startPrice
        ? "List high and walk down gradually if zero comps exist"
        : "Check Trade2 link directly instead of guessing",
      tone: startPrice ? "positive" : "warning",
    },
    {
      label: "Meta Demand",
      value: metaMult !== null ? `${metaMult.toFixed(2)}x` : "1.00x",
      hint: metaBuilds.length > 0 ? metaBuilds.slice(0, 2).join(" · ") : "General market demand",
      tone: metaMult !== null && metaMult >= 1.2 ? "gold" : "info",
    },
  ];

  const steps: UiCardStep[] = sellingTips.map((tip, idx) => ({
    index: idx + 1,
    title: `Pricing Tip ${idx + 1}`,
    detail: tip,
  }));

  const warnings: string[] = [];
  if (caveat) warnings.push(caveat);
  for (const r of metaReasons) {
    if (/niche|slower/i.test(r)) warnings.push(r);
  }
  if (asBoolean(item?.corrupted) === true) {
    warnings.push("Corrupted item cannot be further modified with crafting currency.");
  }

  const actions: UiCardAction[] = [];
  if (tradeUrl) {
    actions.push({ label: "Verify Comps on Trade2", kind: "url", value: tradeUrl });
  }
  if (startPrice) {
    actions.push({ label: "Copy Start Price", kind: "copy", value: startPrice });
  }

  return {
    schemaVersion: "1.0",
    kind: "price_item",
    title,
    subtitle: subtitleParts.length > 0 ? subtitleParts.join(" · ") : undefined,
    badges,
    stats,
    ...(steps.length > 0 ? { steps } : {}),
    ...(warnings.length > 0 ? { warnings } : {}),
    actions,
    resourceUri: "exile-mcp://ui/price-card",
  };
}

export function buildPobAuditCard(payload: Record<string, unknown>): ExileMcpUiCard {
  const build = asRecord(payload.build);
  const rawStats = asRecord(payload.stats);
  const flags = asRecordArray(payload.inflation_flags);
  const migrationNotes = asRecordArray(payload.migration_notes);
  const bottlenecks = asRecordArray(payload.bottlenecks);
  const verdict = asString(payload.verdict);

  const ascendancy = asString(build?.ascendancy) || asString(build?.className, "PoB2 Build");
  const level = asNumber(build?.level);
  const mainSkill = asString(build?.mainSkill);

  const rawDps = asNumber(rawStats?.dps);
  const dewateredDps = asNumber(rawStats?.dewatered_dps);
  const ehp = asNumber(rawStats?.ehp);
  const life = asNumber(rawStats?.life);
  const es = asNumber(rawStats?.es);
  const fireRes = asNumber(rawStats?.fire_res);
  const coldRes = asNumber(rawStats?.cold_res);
  const lightRes = asNumber(rawStats?.lightning_res);
  const chaosRes = asNumber(rawStats?.chaos_res);

  const inflationRatio =
    rawDps !== null && rawDps > 0 && dewateredDps !== null && dewateredDps > 0
      ? rawDps / dewateredDps
      : rawDps !== null && dewateredDps !== null && rawDps === 0
        ? 1
        : null;
  const realisticPct =
    rawDps !== null && rawDps > 0 && dewateredDps !== null ? Math.round((dewateredDps / rawDps) * 100) : null;

  const hasHighFlag = flags.some((f) => asString(f.severity).toLowerCase() === "high");
  const badges: UiCardBadge[] = [
    flags.length === 0
      ? { label: "Clean PoB Config", tone: "positive" }
      : { label: `${flags.length} Inflation Flag${flags.length === 1 ? "" : "s"}`, tone: hasHighFlag ? "critical" : "warning" },
    {
      label: `${bottlenecks.length} Bottleneck${bottlenecks.length === 1 ? "" : "s"}`,
      tone: bottlenecks.length === 0 ? "positive" : bottlenecks.length >= 3 ? "warning" : "info",
    },
  ];

  const stats: UiCardStat[] = [
    {
      label: "Heuristic Boss Est. DPS",
      value: formatCompact(dewateredDps),
      hint: rawDps !== null ? `Raw PoB DPS: ${formatCompact(rawDps)} (config heuristic, not simulated)` : undefined,
      tone: "gold",
    },
    {
      label: "Raw DPS",
      value: formatCompact(rawDps),
      hint: mainSkill ? `Main skill: ${mainSkill}` : undefined,
    },
    {
      label: "Inflation Ratio",
      value: inflationRatio !== null ? `${inflationRatio.toFixed(2)}x` : "n/a",
      hint: realisticPct !== null ? `~${realisticPct}% heuristic retention (not PoB-simulated)` : undefined,
      tone: inflationRatio !== null && inflationRatio > 1.25 ? "critical" : inflationRatio !== null && inflationRatio > 1.05 ? "warning" : "positive",
    },
    {
      label: "Effective HP (EHP)",
      value: formatCompact(ehp),
      hint: life !== null || es !== null ? `Life ${formatCompact(life)} · ES ${formatCompact(es)}` : undefined,
      tone: "info",
    },
  ];

  const maxHits = asRecord(rawStats?.max_hits);
  const physMaxHit = maxHits ? asNumber(maxHits.physical) : null;
  const eleMaxHit = maxHits ? asNumber(maxHits.fire ?? maxHits.cold ?? maxHits.lightning) : null;
  if (physMaxHit !== null && physMaxHit > 0) {
    stats.push({
      label: "Phys / Ele Max Hit",
      value: eleMaxHit !== null && eleMaxHit > 0 ? `${formatCompact(physMaxHit)} / ${formatCompact(eleMaxHit)}` : formatCompact(physMaxHit),
      tone: physMaxHit < 10_000 ? "warning" : "positive",
    });
  }

  if (fireRes !== null && coldRes !== null && lightRes !== null && chaosRes !== null) {
    const uncappedEle = fireRes < 75 || coldRes < 75 || lightRes < 75;
    stats.push({
      label: "Resistances (F/C/L/Ch)",
      value: `${fireRes}% / ${coldRes}% / ${lightRes}% / ${chaosRes}%`,
      tone: uncappedEle ? "critical" : chaosRes < 50 ? "warning" : "positive",
    });
  }

  const steps: UiCardStep[] = bottlenecks.map((b, idx) => {
    const cat = asString(b.category, "upgrade").toUpperCase();
    const issue = asString(b.issue, "Upgrade bottleneck");
    const fix = asString(b.fix);
    const impact = asString(b.impact);
    return {
      index: asNumber(b.rank) ?? idx + 1,
      title: `[${cat}] ${issue}`,
      detail: [fix, impact].filter(Boolean).join(" — ") || issue,
    };
  });

  const warnings: string[] = flags.map((f) => {
    const flag = asString(f.flag, "config_flag");
    const discount = asNumber(f.dps_discount_pct);
    const reason = asString(f.reason);
    return `${flag}${discount !== null ? ` (-${discount}% DPS)` : ""}: ${reason}`;
  });
  const seenWarningFlags = new Set(flags.map((f) => asString(f.flag)).filter(Boolean));
  for (const note of migrationNotes) {
    const flag = asString(note.flag, "migration_1_0");
    if (seenWarningFlags.has(flag)) continue;
    const reason = asString(note.reason);
    if (!reason) continue;
    seenWarningFlags.add(flag);
    warnings.push(`${flag}: ${reason}`);
  }
  if (warnings.length === 0 && verdict && bottlenecks.length > 0) {
    warnings.push(verdict);
  }

  return {
    schemaVersion: "1.0",
    kind: "pob_audit",
    title: level !== null && level > 0 ? `PoB2 Audit: ${ascendancy} (Lv ${level})` : `PoB2 Audit: ${ascendancy}`,
    subtitle: mainSkill ? `${mainSkill}${verdict ? ` — ${verdict}` : ""}` : verdict || undefined,
    badges,
    stats,
    ...(steps.length > 0 ? { steps } : {}),
    ...(warnings.length > 0 ? { warnings } : {}),
    actions: [{ label: "Fix Resistance & Attribute Gaps", kind: "tool", value: "poe2_pob_fix_gaps" }],
  };
}

function commanderRecTone(rec: string): UiBadgeTone {
  switch (rec) {
    case "DISPATCH_OFFLINE":
      return "positive";
    case "RUN_MANUALLY":
      return "warning";
    case "SELL_WAYSTONE":
      return "gold";
    default:
      return "info";
  }
}

export function buildCommanderPlanCard(payload: Record<string, unknown>): ExileMcpUiCard {
  const rec = asString(payload.recommendation, "DISPATCH_OFFLINE").toUpperCase();
  const successRate = asNumber(payload.estimatedSuccessRate);
  const returnPerMap = asNumber(payload.expectedReturnExPerMap);
  const netPerMap = asNumber(payload.expectedNetProfitExPerMap);
  const offlineProfit = asNumber(payload.expectedOfflineProfitEx);
  const mapsPerCommander = asNumber(payload.mapsPerCommander);
  const totalMaps = asNumber(payload.totalMapsQueued);
  const riskTier = asString(payload.riskTier, "medium").toLowerCase();
  const rationale = asStringArray(payload.rationale);
  const tips = asStringArray(payload.tips);
  const extraWarnings = asStringArray(payload.warnings);
  const caveat = asString(payload.caveat);
  const provenance = asString(payload.provenance);

  const riskTone: UiBadgeTone = riskTier === "low" ? "positive" : riskTier === "high" ? "critical" : "warning";
  const badges: UiCardBadge[] = [
    { label: rec, tone: commanderRecTone(rec) },
    { label: `Risk: ${riskTier.toUpperCase()}`, tone: riskTone },
  ];
  if (/provisional/i.test(provenance)) {
    badges.push({ label: "Provisional Heuristic", tone: "info" });
  }

  const successPct = successRate !== null ? Math.round(successRate * 100) : null;
  const stats: UiCardStat[] = [
    {
      label: "Net EV / Map",
      value: formatSignedEx(netPerMap),
      hint: returnPerMap !== null ? `Gross return: ${formatEx(returnPerMap)}/map` : undefined,
      tone: netPerMap !== null && netPerMap > 0 ? "positive" : "critical",
    },
    {
      label: "Offline Session EV",
      value: formatSignedEx(offlineProfit),
      hint:
        totalMaps !== null
          ? `${totalMaps} maps queued${mapsPerCommander !== null ? ` (${mapsPerCommander}/commander)` : ""}`
          : undefined,
      tone: offlineProfit !== null && offlineProfit > 0 ? "gold" : "warning",
    },
    {
      label: "Offline Success %",
      value: successPct !== null ? `${successPct}%` : "n/a",
      hint: riskTier === "high" ? "High wipeout danger on offline run" : "Estimated Commander clear probability",
      tone: successPct !== null && successPct >= 82 ? "positive" : successPct !== null && successPct >= 62 ? "warning" : "critical",
    },
  ];

  const steps: UiCardStep[] = tips.map((tip, idx) => ({
    index: idx + 1,
    title: `Commander Tip ${idx + 1}`,
    detail: tip,
  }));

  const warnings: string[] = [...extraWarnings];
  if (rec === "RUN_MANUALLY" || riskTier === "high" || (successPct !== null && successPct < 65)) {
    for (const r of rationale) {
      if (!warnings.includes(r)) warnings.push(r);
    }
    if (warnings.length === 0) {
      warnings.push("Lethal Waystone hazards or low Commander readiness detected — pilot manually instead of dispatching offline.");
    }
  } else if (rec === "SELL_WAYSTONE" && rationale.length > 0) {
    warnings.push(rationale[0]!);
  }
  if (caveat && !warnings.includes(caveat)) {
    warnings.push(caveat);
  } else if (!caveat && /provisional/i.test(provenance)) {
    warnings.push("Provisional pre-launch heuristic: Commander loot multipliers and success rates await live 1.0.0 telemetry.");
  }

  return {
    schemaVersion: "1.0",
    kind: "commander_plan",
    title: "Offline Commander Dispatch Plan",
    subtitle: rationale[0] || "Conquerors of Wraeclast 1.0 Waystone & Tablet ROI",
    badges,
    stats,
    ...(steps.length > 0 ? { steps } : {}),
    ...(warnings.length > 0 ? { warnings } : {}),
  };
}

export function buildWaystoneRegexCard(payload: Record<string, unknown>): ExileMcpUiCard {
  const domain = asString(payload.domain, "waystone");
  const regex = asString(payload.regex);
  const charLen = asNumber(payload.char_length) ?? regex.length;
  const maxChars = asNumber(payload.max_chars) ?? 50;
  const withinLimit = asBoolean(payload.within_client_limit) ?? charLen <= maxChars;
  const fp = asNumber(payload.false_positives) ?? 0;
  const fn = asNumber(payload.false_negatives) ?? 0;
  const clauses = asRecordArray(payload.clauses);
  const omitted = asStringArray(payload.omitted_clauses);
  const warnings = [...asStringArray(payload.warnings)];

  if (omitted.length > 0) {
    warnings.push(`Omitted ${omitted.length} clause(s) to fit ${maxChars}-char budget: ${omitted.join(", ")}`);
  }

  const badges: UiCardBadge[] = [
    fp === 0
      ? { label: "0 False Positives Verified", tone: "positive" }
      : { label: `${fp} False Positives`, tone: "critical" },
    withinLimit
      ? { label: `${charLen}/${maxChars} chars`, tone: "info" }
      : { label: `Over Limit (${charLen}/${maxChars})`, tone: "critical" },
  ];

  const stats: UiCardStat[] = [
    {
      label: "Compiled Regex",
      value: regex || "(empty)",
      hint: "Paste directly into PoE2 search bar without hand-editing",
      tone: "gold",
    },
    {
      label: "Character Budget",
      value: `${charLen} / ${maxChars}`,
      hint: withinLimit ? "Within PoE2 client limit" : "Exceeds client search bar limit",
      tone: withinLimit ? "positive" : "critical",
    },
    {
      label: "Verification",
      value: `${fp} FP · ${fn} FN`,
      hint: fp === 0 ? "Zero false positives against mod pool" : "Review matched mods before using",
      tone: fp === 0 ? "positive" : "critical",
    },
    {
      label: "Active Clauses",
      value: String(clauses.length),
      hint: omitted.length > 0 ? `${omitted.length} omitted for length` : "All requested clauses included",
    },
  ];

  const steps: UiCardStep[] = clauses.map((c, idx) => {
    const kind = asString(c.kind, "clause");
    const label = asString(c.label, `Clause ${idx + 1}`);
    const formatted = asString(c.formatted) || asString(c.pattern);
    const matched = asStringArray(c.matched_mods);
    return {
      index: idx + 1,
      title: `[${kind.toUpperCase()}] ${label}`,
      detail: `${formatted}${matched.length > 0 ? ` (${matched.length} mod${matched.length === 1 ? "" : "s"} matched)` : ""}`,
    };
  });

  const actions: UiCardAction[] = [];
  if (regex) {
    actions.push({ label: "Copy Regex", kind: "copy", value: regex });
  }

  return {
    schemaVersion: "1.0",
    kind: "waystone_regex",
    title: `PoE2 ${capitalize(domain)} Regex`,
    subtitle: "Deterministic zero-false-positive search filter",
    badges,
    stats,
    ...(steps.length > 0 ? { steps } : {}),
    ...(warnings.length > 0 ? { warnings } : {}),
    actions,
  };
}

export function buildBatchPriceCard(payload: Record<string, unknown>): ExileMcpUiCard {
  const league = asString(payload.league, "Standard");
  const highlightMinDiv = asNumber(payload.highlight_min_div) ?? 1;
  const rawItems = asRecordArray(payload.items);
  const rawHighlights = asRecordArray(payload.highlights);
  const rates = asRecord(payload.rates);
  const exPerDiv = asNumber(rates?.exaltedPerDivine);
  const truncatedCount = asNumber(payload.truncated_count) ?? 0;
  const rateLimitedCount = asNumber(payload.rate_limited_count) ?? 0;

  const sourceList = rawItems.length > 0 ? rawItems : rawHighlights;
  const rows: BatchPriceCardRow[] = sourceList.map((row, idx) => {
    const name = asString(row.name);
    const baseType = asString(row.baseType, "Unknown Base");
    const rarity = asString(row.rarity, "Rare");
    const methodRaw = asString(row.pricingMethod, "heuristic_fallback");
    const pricingMethod: "live_comps" | "heuristic_fallback" =
      methodRaw === "live_comps" ? "live_comps" : "heuristic_fallback";
    const statusRaw = asString(row.priceStatus);
    const priceStatus: "live_verified" | "thin_market" | "no_live_comps" | undefined =
      statusRaw === "live_verified" || statusRaw === "thin_market" || statusRaw === "no_live_comps"
        ? statusRaw
        : undefined;
    const confidence = asString(row.confidence, "low");
    const tierBand = asString(row.tierBand) || null;
    const estimatedMinEx = asNumber(row.estimatedMinEx);
    const estimatedMaxEx = asNumber(row.estimatedMaxEx);
    const estimatedMinDiv = asNumber(row.estimatedMinDiv);
    const estimatedMaxDiv = asNumber(row.estimatedMaxDiv);
    const recommendedStartPrice = asString(row.recommendedStartPrice) || null;
    const compUrl = sanitizeHttpsUrl(row.compSearchUrl) ?? sanitizeHttpsUrl(row.tradeSearchUrl);
    const rateLimitedSkipped = asBoolean(row.rate_limited_skipped) ?? false;
    const note = asString(row.note) || undefined;
    const isHighlight =
      (priceStatus === undefined || priceStatus === "live_verified") &&
      estimatedMaxDiv !== null &&
      estimatedMaxDiv >= highlightMinDiv;

    return {
      index: asNumber(row.index) ?? idx,
      name: name || baseType,
      baseType,
      rarity,
      pricingMethod,
      ...(priceStatus ? { priceStatus } : {}),
      confidence,
      tierBand,
      estimatedMinEx,
      estimatedMaxEx,
      estimatedMinDiv,
      estimatedMaxDiv,
      recommendedStartPrice,
      compUrl,
      isHighlight,
      rateLimitedSkipped,
      ...(note ? { note } : {}),
    };
  });

  const rowRank = (r: BatchPriceCardRow): number => {
    if (r.rateLimitedSkipped) return 3;
    if (r.priceStatus === "live_verified" || (r.priceStatus === undefined && r.pricingMethod === "live_comps")) return 0;
    if (r.priceStatus === "thin_market") return 1;
    return 2;
  };
  rows.sort(
    (a, b) =>
      rowRank(a) - rowRank(b) ||
      (b.estimatedMaxDiv ?? -1) - (a.estimatedMaxDiv ?? -1) ||
      (b.estimatedMaxEx ?? -1) - (a.estimatedMaxEx ?? -1),
  );

  const totalItems = asNumber(payload.total_items) ?? rows.length;
  const pricedLive = asNumber(payload.priced_live) ?? rows.filter((r) => r.pricingMethod === "live_comps").length;
  const heuristicCount = Math.max(0, rows.length - pricedLive);
  const highlightRows = rows.filter((r) => r.isHighlight);
  const highlightCount = rawHighlights.length > 0 ? Math.max(rawHighlights.length, highlightRows.length) : highlightRows.length;
  const topRow = rows[0] ?? null;

  const badges: UiCardBadge[] = [
    {
      label: `${highlightCount} Highlight${highlightCount === 1 ? "" : "s"} (>= ${formatNum(highlightMinDiv, 2)} div)`,
      tone: highlightCount > 0 ? "gold" : "info",
    },
    { label: `${pricedLive} live_comps`, tone: pricedLive > 0 ? "positive" : "info" },
  ];
  if (heuristicCount > 0) {
    badges.push({ label: `${heuristicCount} heuristic_fallback`, tone: "warning" });
  }
  if (rateLimitedCount > 0) {
    badges.push({ label: `${rateLimitedCount} Rate Limited`, tone: "critical" });
  }

  const stats: UiCardStat[] = [
    {
      label: "Items Priced",
      value: String(totalItems),
      hint: truncatedCount > 0 ? `${truncatedCount} truncated by batch cap` : `League: ${league}`,
      tone: "info",
    },
    {
      label: `Highlights (>= ${formatNum(highlightMinDiv, 2)} div)`,
      value: String(highlightCount),
      hint: highlightCount > 0 ? "Priority dump-tab hits to list first" : "No items above highlight threshold",
      tone: highlightCount > 0 ? "gold" : "info",
    },
    {
      label: "Pricing Coverage",
      value: `${pricedLive} live · ${heuristicCount} fallback`,
      hint: exPerDiv !== null ? `Rate: ${formatNum(exPerDiv, 0)} ex per div` : "Live Trade2 comps + heuristic fallback",
      tone: pricedLive > 0 ? "positive" : "warning",
    },
    {
      label: "Top Dump-Tab Hit",
      value: topRow
        ? topRow.estimatedMaxDiv !== null && topRow.estimatedMaxDiv >= 1
          ? formatDiv(topRow.estimatedMaxDiv)
          : topRow.estimatedMaxEx !== null
            ? formatEx(topRow.estimatedMaxEx)
            : topRow.priceStatus === "thin_market"
              ? "Thin market"
              : "No live comps"
        : "n/a",
      hint: topRow ? `${topRow.name}${topRow.baseType !== topRow.name ? ` (${topRow.baseType})` : ""}` : "Submit Ctrl+C items to price",
      tone: topRow?.isHighlight ? "gold" : "info",
    },
  ];

  const steps: UiCardStep[] = highlightRows.slice(0, 5).map((r, idx) => ({
    index: idx + 1,
    title: `${r.name}${r.baseType && r.baseType !== r.name ? ` — ${r.baseType}` : ""}`,
    detail: `${r.pricingMethod} · confidence: ${r.confidence} · start: ${r.recommendedStartPrice ?? "No live comps"}`,
    cost: r.estimatedMaxDiv !== null ? formatDiv(r.estimatedMaxDiv) : formatEx(r.estimatedMaxEx),
  }));

  const warnings: string[] = [...asStringArray(payload.warnings)];
  if (rateLimitedCount > 0 && !warnings.some((w) => /rate|429/i.test(w))) {
    warnings.push(`${rateLimitedCount} item(s) skipped live Trade2 comps due to rate-limit cooldown and used heuristic fallback.`);
  }

  const actions: UiCardAction[] = [];
  if (topRow?.compUrl) {
    actions.push({ label: "Open Top Comp on Trade2", kind: "url", value: topRow.compUrl });
  }
  if (highlightRows.length > 0) {
    const summaryText = highlightRows
      .slice(0, 10)
      .map((r) => `${r.name} (${r.baseType}): ${r.recommendedStartPrice ?? "No live comps"}`)
      .join("\n");
    actions.push({ label: "Copy Highlight Prices", kind: "copy", value: summaryText });
  }

  return {
    schemaVersion: "1.0",
    kind: "batch_price",
    title: `Dump-Tab Batch Price Table (${league})`,
    subtitle: `${totalItems} item${totalItems === 1 ? "" : "s"} evaluated · highlight threshold >= ${formatNum(highlightMinDiv, 2)} div`,
    badges,
    stats,
    ...(steps.length > 0 ? { steps } : {}),
    ...(warnings.length > 0 ? { warnings } : {}),
    ...(actions.length > 0 ? { actions } : {}),
    resourceUri: "exile-mcp://ui/batch-price-card",
    batchPrice: {
      league,
      highlightMinDiv,
      totalItems,
      pricedLive,
      heuristicCount,
      rateLimitedCount,
      truncatedCount,
      exaltedPerDivine: exPerDiv,
      rows,
    },
  };
}

export function buildPeerDiffCard(payload: Record<string, unknown>): ExileMcpUiCard {
  const comparison = asRecord(payload.comparison) ?? payload;
  const imported = asRecord(payload.imported_character);
  const slug = asString(payload.slug) || null;
  const peers = asNumber(payload.peers) ?? 0;
  const fresh = asBoolean(payload.fresh);
  const ageHours = asNumber(payload.age_hours);
  const provenance = asRecord(payload.provenance);
  const dpsSource = asRecord(comparison.dps_source);
  const dpsSourceMine = asString(dpsSource?.mine) || null;

  const ascendancy = asString(imported?.ascendancy) || asString(imported?.className);
  const mainSkill = asString(imported?.mainSkill);
  const level = asNumber(imported?.level);
  const characterLabel =
    ascendancy || mainSkill
      ? `${ascendancy || "Character"}${level !== null ? ` (Lv ${level})` : ""}${mainSkill ? ` · ${mainSkill}` : ""}`
      : slug
        ? `Snapshot: ${slug}`
        : "PoB2 vs poe.ninja Peers";

  const statPercentiles: PeerStatPercentileBar[] = asRecordArray(comparison.stat_percentiles)
    .map((s) => {
      const value = asNumber(s.value);
      const peerMedian = asNumber(s.peer_median);
      const delta = asNumber(s.delta);
      const percentile = asNumber(s.percentile);
      if (value === null || peerMedian === null || percentile === null) return null;
      return {
        scope: asString(s.scope, "build"),
        stat: asString(s.stat, "stat"),
        label: asString(s.label) || asString(s.stat, "Stat"),
        value,
        peerMedian,
        delta: delta ?? value - peerMedian,
        percentile: Math.max(0, Math.min(100, percentile)),
        sampleSize: asNumber(s.sample_size) ?? peers,
      };
    })
    .filter((x): x is PeerStatPercentileBar => x !== null);

  const uniqueGaps: PeerAdoptionItem[] = asRecordArray(comparison.unique_gaps)
    .map((u) => {
      const name = asString(u.name);
      if (!name) return null;
      const slot = asString(u.slot) || undefined;
      return {
        name,
        count: asNumber(u.count) ?? 0,
        adoptionPct: asNumber(u.adoption_pct) ?? 0,
        ...(slot ? { slot } : {}),
      };
    })
    .filter((x): x is PeerAdoptionItem => x !== null);

  const anointObj = asRecord(comparison.anoint_consensus);
  const mineAnoint = asString(anointObj?.mine_anoint) || null;
  const topAnoints: PeerAdoptionItem[] = asRecordArray(anointObj?.top_anoints)
    .map((a) => {
      const name = asString(a.anoint) || asString(a.name);
      if (!name) return null;
      return {
        name,
        count: asNumber(a.count) ?? 0,
        adoptionPct: asNumber(a.adoption_pct) ?? 0,
      };
    })
    .filter((x): x is PeerAdoptionItem => x !== null);

  const runeRec = asRecord(comparison.rune_consensus) ?? {};
  const runeConsensus: PeerRuneSlotSummary[] = Object.entries(runeRec)
    .map(([slot, val]) => {
      const rec = asRecord(val);
      if (!rec) return null;
      const topRunes = asRecordArray(rec.top_runes)
        .map((r) => {
          const name = asString(r.rune) || asString(r.name);
          if (!name) return null;
          return {
            name,
            count: asNumber(r.count) ?? 0,
            adoptionPct: asNumber(r.adoption_pct) ?? 0,
          };
        })
        .filter((x): x is PeerAdoptionItem => x !== null);
      if (topRunes.length === 0) return null;
      return {
        slot,
        mineRunes: asStringArray(rec.mine_runes),
        topRunes,
      };
    })
    .filter((x): x is PeerRuneSlotSummary => x !== null);

  const jewelObj = asRecord(comparison.jewel_adoption);
  const mineJewels = asStringArray(jewelObj?.mine_jewels);
  const topJewels: PeerAdoptionItem[] = asRecordArray(jewelObj?.top_jewels)
    .map((j) => {
      const name = asString(j.name);
      if (!name) return null;
      const rarity = asString(j.rarity) || undefined;
      return {
        name,
        count: asNumber(j.count) ?? 0,
        adoptionPct: asNumber(j.adoption_pct) ?? 0,
        ...(rarity ? { rarity } : {}),
      };
    })
    .filter((x): x is PeerAdoptionItem => x !== null);

  const heatmapObj = asRecord(comparison.passive_heatmap);
  const sampledPassivePeers = asNumber(heatmapObj?.sampled_peers) ?? 0;
  const parsePassiveList = (arr: unknown): PeerAdoptionItem[] =>
    asRecordArray(arr)
      .map((n) => {
        const name = asString(n.name);
        if (!name) return null;
        const kind = asString(n.kind) || undefined;
        const nodeId = asNumber(n.nodeId) ?? undefined;
        return {
          name,
          count: asNumber(n.count) ?? 0,
          adoptionPct: asNumber(n.adoption_pct) ?? 0,
          ...(kind ? { kind } : {}),
          ...(nodeId !== undefined ? { nodeId } : {}),
        };
      })
      .filter((x): x is PeerAdoptionItem => x !== null);

  const highAdoptionSkipped = parsePassiveList(heatmapObj?.high_adoption_skipped);
  const lowAdoptionSpent = parsePassiveList(heatmapObj?.low_adoption_spent);

  const avgPct =
    statPercentiles.length > 0
      ? Math.round(statPercentiles.reduce((acc, s) => acc + s.percentile, 0) / statPercentiles.length)
      : null;

  const badges: UiCardBadge[] = [
    { label: `${peers} Peer${peers === 1 ? "" : "s"}`, tone: peers >= 5 ? "positive" : peers > 0 ? "info" : "warning" },
    {
      label: fresh === false ? "Stale Snapshot" : "poe.ninja Peer Diff",
      tone: fresh === false ? "warning" : "gold",
    },
  ];
  if (dpsSourceMine) {
    badges.push({ label: `DPS: ${dpsSourceMine}`, tone: "info" });
  }

  const stats: UiCardStat[] = [
    {
      label: "Peers Sampled",
      value: String(peers),
      hint: ageHours !== null ? `Snapshot age: ${formatNum(ageHours, 1)}h` : "poe.ninja ladder cohort",
      tone: peers >= 5 ? "positive" : "info",
    },
    {
      label: "Avg Stat Percentile",
      value: avgPct !== null ? `P${avgPct}` : "n/a",
      hint: `${statPercentiles.length} tracked stat${statPercentiles.length === 1 ? "" : "s"}`,
      tone: avgPct === null ? "info" : avgPct >= 65 ? "positive" : avgPct >= 40 ? "gold" : "warning",
    },
    {
      label: "Unique Adoption Gaps",
      value: String(uniqueGaps.length),
      hint: uniqueGaps[0] ? `Top gap: ${uniqueGaps[0].name} (${formatNum(uniqueGaps[0].adoptionPct, 0)}%)` : "No missing high-adoption uniques",
      tone: uniqueGaps.length > 0 ? "gold" : "positive",
    },
    {
      label: "Passive Heatmap Gaps",
      value: `${highAdoptionSkipped.length} skipped · ${lowAdoptionSpent.length} off-meta`,
      hint: sampledPassivePeers > 0 ? `${sampledPassivePeers} peers with passive trees` : "Run compare with PoB2 tree",
      tone: highAdoptionSkipped.length > 3 ? "warning" : "info",
    },
  ];

  const steps: UiCardStep[] = [];
  for (const gap of uniqueGaps.slice(0, 3)) {
    steps.push({
      index: steps.length + 1,
      title: `Unique Gap: ${gap.name}${gap.slot ? ` (${gap.slot})` : ""}`,
      detail: `Equipped by ${formatNum(gap.adoptionPct, 1)}% of peers (${gap.count}/${peers || gap.count}).`,
    });
  }
  for (const node of highAdoptionSkipped.slice(0, 3)) {
    steps.push({
      index: steps.length + 1,
      title: `Skipped Passive: ${node.name}`,
      detail: `${node.kind ? `${capitalize(node.kind)} · ` : ""}Taken by ${formatNum(node.adoptionPct, 1)}% of peers.`,
    });
  }

  const warnings: string[] = [];
  const provWarn = asString(provenance?.warning);
  if (provWarn) warnings.push(provWarn);
  if (fresh === false) {
    warnings.push("Meta snapshot is older than its TTL; re-run with refresh: true for latest ladder peers.");
  }

  const actions: UiCardAction[] = [
    { label: "Audit Build Bottlenecks", kind: "tool", value: "poe2_pob_audit" },
    { label: "Next Passive Nodes", kind: "tool", value: "poe2_pob_tree_next" },
  ];

  return {
    schemaVersion: "1.0",
    kind: "peer_diff",
    title: `Peer Diff: ${characterLabel}`,
    subtitle: `PoB2 vs poe.ninja (${peers} peer${peers === 1 ? "" : "s"})${slug ? ` · ${slug}` : ""}`,
    badges,
    stats,
    ...(steps.length > 0 ? { steps } : {}),
    ...(warnings.length > 0 ? { warnings } : {}),
    actions,
    resourceUri: "exile-mcp://ui/peer-diff-card",
    peerDiff: {
      slug,
      peers,
      fresh,
      ageHours,
      characterLabel,
      dpsSourceMine,
      statPercentiles,
      uniqueGaps,
      mineAnoint,
      topAnoints,
      runeConsensus,
      mineJewels,
      topJewels,
      sampledPassivePeers,
      highAdoptionSkipped,
      lowAdoptionSpent,
    },
  };
}

function filterVerdictInfo(verdict: string): { label: string; tone: UiBadgeTone; normalized: "safe" | "hiding_valuables" | "cluttered" } {
  switch (verdict.toLowerCase()) {
    case "hiding_valuables":
      return { label: "HIDING VALUABLES", tone: "critical", normalized: "hiding_valuables" };
    case "cluttered":
      return { label: "CLUTTERED", tone: "warning", normalized: "cluttered" };
    default:
      return { label: "SAFE", tone: "positive", normalized: "safe" };
  }
}

export function buildFilterDiffCard(payload: Record<string, unknown>): ExileMcpUiCard {
  const verdictMeta = filterVerdictInfo(asString(payload.verdict, "safe"));
  const strictness = asString(payload.strictness, "mapping");
  const league = asString(payload.league) || null;
  const buildCtx = asRecord(payload.build_context);
  const rawStats = asRecord(payload.stats);

  const totalBlocks = asNumber(rawStats?.totalBlocks) ?? 0;
  const showBlocks = asNumber(rawStats?.showBlocks) ?? 0;
  const hideBlocks = asNumber(rawStats?.hideBlocks) ?? 0;
  const minimalBlocks = asNumber(rawStats?.minimalBlocks) ?? 0;

  const hiddenValuables: FilterHiddenValuableRow[] = asRecordArray(payload.hidden_valuables).map((h) => ({
    item: asString(h.item, "Valuable Item"),
    category: asString(h.category, "valuable"),
    matchedRuleLine: asNumber(h.matchedRuleLine),
    reason: asString(h.reason, "Hidden by loot filter rule"),
  }));

  const clutterWarnings: FilterClutterWarningRow[] = asRecordArray(payload.clutter_warnings).map((c) => ({
    item: asString(c.item, "Clutter Item"),
    matchedRuleLine: asNumber(c.matchedRuleLine),
    suggestion: asString(c.suggestion, "Tighten rule for juiced maps"),
  }));

  const suggestedPatch = typeof payload.suggested_patch === "string" ? payload.suggested_patch.trim() : "";

  const buildAsc = asString(buildCtx?.ascendancy) || asString(buildCtx?.className);
  const buildLvl = asNumber(buildCtx?.level);
  const buildLabel = buildAsc ? `${buildAsc}${buildLvl !== null ? ` (Lv ${buildLvl})` : ""}` : null;

  const badges: UiCardBadge[] = [
    { label: verdictMeta.label, tone: verdictMeta.tone },
    { label: `Strictness: ${strictness}`, tone: "info" },
  ];
  if (hiddenValuables.length > 0) {
    badges.push({
      label: `${hiddenValuables.length} Hidden Valuable${hiddenValuables.length === 1 ? "" : "s"}`,
      tone: "critical",
    });
  }
  if (clutterWarnings.length > 0) {
    badges.push({
      label: `${clutterWarnings.length} Clutter Warning${clutterWarnings.length === 1 ? "" : "s"}`,
      tone: "warning",
    });
  }

  const stats: UiCardStat[] = [
    {
      label: "Audit Verdict",
      value: verdictMeta.label,
      hint:
        verdictMeta.normalized === "hiding_valuables"
          ? "Apply override patch at top of .filter before mapping"
          : verdictMeta.normalized === "cluttered"
            ? "Filter shows low-value clutter in juiced maps"
            : "All checked PoE2 valuables remain visible",
      tone: verdictMeta.tone,
    },
    {
      label: "Hidden Valuables",
      value: String(hiddenValuables.length),
      hint: hiddenValuables.length > 0 ? "High-value drops currently hidden" : "Zero valuables hidden",
      tone: hiddenValuables.length > 0 ? "critical" : "positive",
    },
    {
      label: "Clutter Warnings",
      value: String(clutterWarnings.length),
      hint: `Evaluated for ${strictness} strictness`,
      tone: clutterWarnings.length > 0 ? "warning" : "positive",
    },
    {
      label: "Filter Blocks",
      value: String(totalBlocks),
      hint: `Show ${showBlocks} · Hide ${hideBlocks} · Minimal ${minimalBlocks}`,
      tone: "info",
    },
  ];

  const steps: UiCardStep[] = hiddenValuables.slice(0, 6).map((h, idx) => ({
    index: idx + 1,
    title: `Hidden [${h.category}]: ${h.item}`,
    detail: `${h.reason}${h.matchedRuleLine !== null ? ` (matched rule line ${h.matchedRuleLine})` : ""}`,
  }));

  const warnings: string[] = clutterWarnings.map(
    (c) => `${c.item}${c.matchedRuleLine !== null ? ` (line ${c.matchedRuleLine})` : ""}: ${c.suggestion}`,
  );

  const actions: UiCardAction[] = [];
  if (suggestedPatch) {
    actions.push({ label: "Copy .filter Override Patch", kind: "copy", value: suggestedPatch });
  }

  const subtitleParts: string[] = [`strictness: ${strictness}`];
  if (league) subtitleParts.push(league);
  if (buildLabel) subtitleParts.push(buildLabel);

  return {
    schemaVersion: "1.0",
    kind: "filter_diff",
    title: "PoE2 Loot Filter Audit",
    subtitle: subtitleParts.join(" · "),
    badges,
    stats,
    ...(steps.length > 0 ? { steps } : {}),
    ...(warnings.length > 0 ? { warnings } : {}),
    ...(actions.length > 0 ? { actions } : {}),
    resourceUri: "exile-mcp://ui/filter-diff-card",
    filterDiff: {
      verdict: verdictMeta.normalized,
      strictness,
      league,
      buildLabel,
      totalBlocks,
      showBlocks,
      hideBlocks,
      minimalBlocks,
      hiddenValuables,
      clutterWarnings,
      suggestedPatch,
    },
  };
}

export function buildToolUiMeta(
  toolName: string,
  payload: Record<string, unknown>,
): { card: ExileMcpUiCard; meta: Record<string, unknown> } | null {
  let card: ExileMcpUiCard | null = null;
  switch (toolName) {
    case "poe2_craft_plan":
      card = buildCraftPlanCard(payload);
      break;
    case "poe2_price_item":
      card = buildPriceItemCard(payload);
      break;
    case "poe2_price_batch":
      card = buildBatchPriceCard(payload);
      break;
    case "poe2_meta_snapshot":
      card = buildPeerDiffCard(payload);
      break;
    case "poe2_filter_audit":
      card = buildFilterDiffCard(payload);
      break;
    case "poe2_pob_audit":
      card = buildPobAuditCard(payload);
      break;
    case "poe2_commander_plan":
      card = buildCommanderPlanCard(payload);
      break;
    case "poe2_regex":
      card = buildWaystoneRegexCard(payload);
      break;
    default:
      return null;
  }
  return {
    card,
    meta: {
      ui: {
        resourceUri: card.resourceUri,
        cardKind: card.kind,
      },
    },
  };
}

const SHARED_APP_CSS = `
:root {
  color-scheme: dark;
  --bg: #0d0f14;
  --surface: #151923;
  --surface-2: #1c2230;
  --border: #2a3142;
  --text: #eef1f7;
  --muted: #9aa4b8;
  --gold: #c9a255;
  --positive: #4ade80;
  --warning: #fbbf24;
  --critical: #f87171;
  --info: #60a5fa;
}
* { box-sizing: border-box; }
body {
  margin: 0;
  padding: 16px;
  background: var(--bg);
  color: var(--text);
  font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
  line-height: 1.45;
}
.card {
  max-width: 760px;
  margin: 0 auto;
  background: var(--surface);
  border: 1px solid var(--border);
  border-top: 3px solid var(--gold);
  border-radius: 12px;
  padding: 18px 20px;
  box-shadow: 0 12px 32px rgba(0, 0, 0, 0.45);
}
.header {
  display: flex;
  flex-wrap: wrap;
  justify-content: space-between;
  align-items: flex-start;
  gap: 10px;
  margin-bottom: 14px;
}
.title {
  margin: 0;
  font-size: 1.15rem;
  font-weight: 700;
  color: var(--gold);
}
.subtitle {
  margin: 4px 0 0;
  font-size: 0.88rem;
  color: var(--muted);
}
.badges {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}
.badge {
  display: inline-block;
  padding: 3px 9px;
  border-radius: 999px;
  font-size: 0.74rem;
  font-weight: 600;
  letter-spacing: 0.02em;
  border: 1px solid var(--border);
  background: var(--surface-2);
}
.tone-gold { color: var(--gold); border-color: rgba(201, 162, 85, 0.45); }
.tone-positive { color: var(--positive); border-color: rgba(74, 222, 128, 0.4); }
.tone-warning { color: var(--warning); border-color: rgba(251, 191, 36, 0.4); }
.tone-critical { color: var(--critical); border-color: rgba(248, 113, 113, 0.45); }
.tone-info { color: var(--info); border-color: rgba(96, 165, 250, 0.4); }
.stats {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(160px, 1fr));
  gap: 10px;
  margin-bottom: 14px;
}
.stat {
  background: var(--surface-2);
  border: 1px solid var(--border);
  border-radius: 8px;
  padding: 10px 12px;
}
.stat-label {
  font-size: 0.72rem;
  text-transform: uppercase;
  letter-spacing: 0.05em;
  color: var(--muted);
}
.stat-value {
  font-size: 1rem;
  font-weight: 700;
  margin-top: 4px;
  word-break: break-word;
}
.stat-hint {
  font-size: 0.76rem;
  color: var(--muted);
  margin-top: 3px;
}
.section-title {
  font-size: 0.78rem;
  text-transform: uppercase;
  letter-spacing: 0.06em;
  color: var(--gold);
  margin: 14px 0 8px;
}
.steps {
  list-style: none;
  padding: 0;
  margin: 0;
  display: flex;
  flex-direction: column;
  gap: 8px;
}
.step {
  background: var(--surface-2);
  border: 1px solid var(--border);
  border-radius: 8px;
  padding: 10px 12px;
}
.step-head {
  display: flex;
  justify-content: space-between;
  align-items: baseline;
  gap: 8px;
  font-weight: 600;
  font-size: 0.9rem;
}
.step-cost {
  color: var(--gold);
  font-size: 0.8rem;
  white-space: nowrap;
}
.step-detail {
  font-size: 0.84rem;
  color: var(--muted);
  margin-top: 4px;
}
.recovery {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  margin-top: 6px;
  font-size: 0.78rem;
}
.on-hit { color: var(--positive); }
.on-miss { color: var(--critical); }
.warnings {
  margin: 12px 0 0;
  padding: 10px 12px;
  border-radius: 8px;
  background: rgba(248, 113, 113, 0.09);
  border: 1px solid rgba(248, 113, 113, 0.35);
  color: #fecaca;
  font-size: 0.82rem;
}
.warnings ul {
  margin: 0;
  padding-left: 18px;
}
.actions {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  margin-top: 14px;
}
.btn {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 7px 12px;
  border-radius: 7px;
  border: 1px solid rgba(201, 162, 85, 0.5);
  background: rgba(201, 162, 85, 0.14);
  color: var(--gold);
  font-size: 0.82rem;
  font-weight: 600;
  text-decoration: none;
  cursor: pointer;
}
.btn:hover {
  background: rgba(201, 162, 85, 0.24);
}
.footer {
  margin-top: 12px;
  font-size: 0.72rem;
  color: var(--muted);
  display: flex;
  justify-content: space-between;
}
.toolbar {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  margin: 12px 0 8px;
}
.pill-group {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}
.pill-btn {
  padding: 5px 10px;
  border-radius: 999px;
  border: 1px solid var(--border);
  background: var(--surface-2);
  color: var(--muted);
  font-size: 0.76rem;
  font-weight: 600;
  cursor: pointer;
}
.pill-btn:hover {
  color: var(--text);
  border-color: rgba(201, 162, 85, 0.55);
}
.pill-btn.active {
  color: var(--gold);
  border-color: rgba(201, 162, 85, 0.7);
  background: rgba(201, 162, 85, 0.14);
}
.table-wrap {
  width: 100%;
  overflow-x: auto;
  border: 1px solid var(--border);
  border-radius: 8px;
  background: var(--surface-2);
}
table.data-table {
  width: 100%;
  border-collapse: collapse;
  font-size: 0.82rem;
}
table.data-table th,
table.data-table td {
  padding: 8px 10px;
  text-align: left;
  border-bottom: 1px solid var(--border);
  vertical-align: middle;
}
table.data-table th {
  font-size: 0.72rem;
  text-transform: uppercase;
  letter-spacing: 0.04em;
  color: var(--muted);
  background: rgba(13, 15, 20, 0.55);
  white-space: nowrap;
}
table.data-table th.sortable {
  cursor: pointer;
  user-select: none;
}
table.data-table th.sortable:hover {
  color: var(--gold);
}
table.data-table tr:last-child td {
  border-bottom: none;
}
table.data-table tr.highlight-row {
  background: rgba(201, 162, 85, 0.09);
}
table.data-table tr.alert-row {
  background: rgba(248, 113, 113, 0.09);
}
.item-title {
  font-weight: 600;
  color: var(--text);
}
.item-sub {
  font-size: 0.74rem;
  color: var(--muted);
}
.link-inline {
  color: var(--gold);
  font-weight: 600;
  text-decoration: none;
  font-size: 0.78rem;
}
.link-inline:hover {
  text-decoration: underline;
}
.bar-list {
  display: flex;
  flex-direction: column;
  gap: 8px;
}
.bar-row {
  background: var(--surface-2);
  border: 1px solid var(--border);
  border-radius: 8px;
  padding: 8px 11px;
}
.bar-head {
  display: flex;
  justify-content: space-between;
  align-items: baseline;
  gap: 8px;
  font-size: 0.82rem;
  margin-bottom: 5px;
}
.bar-track {
  height: 7px;
  width: 100%;
  border-radius: 999px;
  background: rgba(13, 15, 20, 0.85);
  overflow: hidden;
}
.bar-fill {
  height: 100%;
  border-radius: 999px;
}
.fill-gold { background: var(--gold); }
.fill-positive { background: var(--positive); }
.fill-warning { background: var(--warning); }
.fill-critical { background: var(--critical); }
.fill-info { background: var(--info); }
.split-grid {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(260px, 1fr));
  gap: 10px;
}
.panel {
  background: var(--surface-2);
  border: 1px solid var(--border);
  border-radius: 8px;
  padding: 10px 12px;
}
.panel-title {
  font-size: 0.76rem;
  text-transform: uppercase;
  letter-spacing: 0.05em;
  color: var(--gold);
  margin: 0 0 8px;
}
.compact-list {
  list-style: none;
  margin: 0;
  padding: 0;
  display: flex;
  flex-direction: column;
  gap: 6px;
  font-size: 0.81rem;
}
.compact-item {
  display: flex;
  justify-content: space-between;
  align-items: baseline;
  gap: 8px;
}
.patch-box {
  margin-top: 12px;
  background: #0b0d12;
  border: 1px solid var(--border);
  border-radius: 8px;
  overflow: hidden;
}
.patch-head {
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: 8px;
  padding: 8px 12px;
  background: var(--surface-2);
  border-bottom: 1px solid var(--border);
  font-size: 0.78rem;
  font-weight: 600;
  color: var(--gold);
}
pre.code-patch {
  margin: 0;
  padding: 12px;
  overflow-x: auto;
  font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
  font-size: 0.78rem;
  line-height: 1.45;
  color: #dbe4f3;
  white-space: pre;
}
.empty-note {
  padding: 10px 12px;
  border-radius: 8px;
  border: 1px solid var(--border);
  background: var(--surface-2);
  color: var(--muted);
  font-size: 0.82rem;
}
.hidden-panel {
  display: none;
}
`;

function safeJsonForScript(value: unknown): string {
  return JSON.stringify(value)
    .replace(/</g, "\\u003c")
    .replace(/>/g, "\\u003e")
    .replace(/&/g, "\\u0026")
    .replace(/\u2028/g, "\\u2028")
    .replace(/\u2029/g, "\\u2029");
}

function toneClass(tone?: UiBadgeTone): string {
  switch (tone) {
    case "gold":
      return "tone-gold";
    case "positive":
      return "tone-positive";
    case "warning":
      return "tone-warning";
    case "critical":
      return "tone-critical";
    default:
      return "tone-info";
  }
}

function renderCardBodyHtml(card: ExileMcpUiCard, stepHeading: string): string {
  const badgesHtml = card.badges
    .map((b) => `<span class="badge ${toneClass(b.tone)}">${escapeHtml(b.label)}</span>`)
    .join("");

  const statsHtml = card.stats
    .map(
      (st) => `<div class="stat">
  <div class="stat-label">${escapeHtml(st.label)}</div>
  <div class="stat-value ${st.tone ? toneClass(st.tone) : ""}">${escapeHtml(st.value)}</div>
  ${st.hint ? `<div class="stat-hint">${escapeHtml(st.hint)}</div>` : ""}
</div>`,
    )
    .join("");

  const stepsHtml =
    card.steps && card.steps.length > 0
      ? `<div class="section-title">${escapeHtml(stepHeading)}</div>
<ol class="steps">
${card.steps
  .map(
    (s) => `<li class="step">
  <div class="step-head">
    <span>${escapeHtml(String(s.index))}. ${escapeHtml(s.title)}</span>
    ${s.cost ? `<span class="step-cost">${escapeHtml(s.cost)}</span>` : ""}
  </div>
  <div class="step-detail">${escapeHtml(s.detail)}</div>
  ${
    s.onHit || s.onMiss
      ? `<div class="recovery">${s.onHit ? `<span class="on-hit">On hit: ${escapeHtml(s.onHit)}</span>` : ""}${
          s.onMiss ? `<span class="on-miss">On miss: ${escapeHtml(s.onMiss)}</span>` : ""
        }</div>`
      : ""
  }
</li>`,
  )
  .join("\n")}
</ol>`
      : "";

  const warningsHtml =
    card.warnings && card.warnings.length > 0
      ? `<div class="warnings"><ul>${card.warnings.map((w) => `<li>${escapeHtml(w)}</li>`).join("")}</ul></div>`
      : "";

  const actionsHtml =
    card.actions && card.actions.length > 0
      ? `<div class="actions">${card.actions
          .map((a) => {
            if (a.kind === "url") {
              const safe = sanitizeHttpsUrl(a.value);
              if (!safe) return "";
              return `<a class="btn" href="${escapeHtml(safe)}" target="_blank" rel="noopener noreferrer">${escapeHtml(a.label)}</a>`;
            }
            if (a.kind === "copy") {
              return `<button type="button" class="btn" data-copy="${escapeHtml(a.value)}">${escapeHtml(a.label)}</button>`;
            }
            return `<span class="badge tone-info">${escapeHtml(a.label)}: ${escapeHtml(a.value)}</span>`;
          })
          .filter(Boolean)
          .join("")}</div>`
      : "";

  return `<div class="header">
  <div>
    <h1 class="title">${escapeHtml(card.title)}</h1>
    ${card.subtitle ? `<p class="subtitle">${escapeHtml(card.subtitle)}</p>` : ""}
  </div>
  <div class="badges">${badgesHtml}</div>
</div>
<div class="stats">${statsHtml}</div>
${stepsHtml}
${warningsHtml}
${actionsHtml}`;
}

function buildMcpAppDocument(opts: {
  pageTitle: string;
  cardKind: "craft_plan" | "price_item";
  stepHeading: string;
  initialCard: ExileMcpUiCard;
}): string {
  const bodyHtml = renderCardBodyHtml(opts.initialCard, opts.stepHeading);
  const safeKind = opts.cardKind;
  const safeStepHeading = escapeHtml(opts.stepHeading);

  // Client hydration script uses strict DOM APIs (textContent only, never innerHTML)
  // and validates https:// URLs before rendering any external link.
  const hydrationScript = `
(function () {
  var STEP_HEADING = ${JSON.stringify(opts.stepHeading)};
  var EXPECTED_KIND = ${JSON.stringify(safeKind)};

  function isSafeHttps(url) {
    if (typeof url !== "string") return null;
    try {
      var u = new URL(url.trim());
      return u.protocol === "https:" ? u.toString() : null;
    } catch (_) {
      return null;
    }
  }

  function toneCls(tone) {
    if (tone === "gold" || tone === "positive" || tone === "warning" || tone === "critical") {
      return "tone-" + tone;
    }
    return "tone-info";
  }

  function wireCopyButtons(root) {
    var btns = root.querySelectorAll("button[data-copy]");
    for (var i = 0; i < btns.length; i++) {
      btns[i].addEventListener("click", function (ev) {
        var btn = ev.currentTarget;
        var val = btn.getAttribute("data-copy") || "";
        if (navigator.clipboard && navigator.clipboard.writeText) {
          navigator.clipboard.writeText(val).then(function () {
            var prev = btn.textContent;
            btn.textContent = "Copied";
            setTimeout(function () { btn.textContent = prev; }, 1200);
          }).catch(function () {});
        }
      });
    }
  }

  function renderCard(card) {
    var root = document.getElementById("card-root");
    if (!root || !card || typeof card !== "object") return;
    while (root.firstChild) root.removeChild(root.firstChild);

    var header = document.createElement("div");
    header.className = "header";
    var titleWrap = document.createElement("div");
    var h1 = document.createElement("h1");
    h1.className = "title";
    h1.textContent = String(card.title || "ExileMcp");
    titleWrap.appendChild(h1);
    if (card.subtitle) {
      var sub = document.createElement("p");
      sub.className = "subtitle";
      sub.textContent = String(card.subtitle);
      titleWrap.appendChild(sub);
    }
    header.appendChild(titleWrap);

    var badgesEl = document.createElement("div");
    badgesEl.className = "badges";
    var badges = Array.isArray(card.badges) ? card.badges : [];
    for (var i = 0; i < badges.length; i++) {
      var b = badges[i];
      if (!b || typeof b !== "object") continue;
      var span = document.createElement("span");
      span.className = "badge " + toneCls(b.tone);
      span.textContent = String(b.label || "");
      badgesEl.appendChild(span);
    }
    header.appendChild(badgesEl);
    root.appendChild(header);

    var statsEl = document.createElement("div");
    statsEl.className = "stats";
    var stats = Array.isArray(card.stats) ? card.stats : [];
    for (var j = 0; j < stats.length; j++) {
      var st = stats[j];
      if (!st || typeof st !== "object") continue;
      var box = document.createElement("div");
      box.className = "stat";
      var lbl = document.createElement("div");
      lbl.className = "stat-label";
      lbl.textContent = String(st.label || "");
      var val = document.createElement("div");
      val.className = "stat-value " + (st.tone ? toneCls(st.tone) : "");
      val.textContent = String(st.value || "");
      box.appendChild(lbl);
      box.appendChild(val);
      if (st.hint) {
        var hint = document.createElement("div");
        hint.className = "stat-hint";
        hint.textContent = String(st.hint);
        box.appendChild(hint);
      }
      statsEl.appendChild(box);
    }
    root.appendChild(statsEl);

    var steps = Array.isArray(card.steps) ? card.steps : [];
    if (steps.length > 0) {
      var sec = document.createElement("div");
      sec.className = "section-title";
      sec.textContent = STEP_HEADING;
      root.appendChild(sec);
      var ol = document.createElement("ol");
      ol.className = "steps";
      for (var k = 0; k < steps.length; k++) {
        var s = steps[k];
        if (!s || typeof s !== "object") continue;
        var li = document.createElement("li");
        li.className = "step";
        var head = document.createElement("div");
        head.className = "step-head";
        var sTitle = document.createElement("span");
        sTitle.textContent = String(s.index != null ? s.index : k + 1) + ". " + String(s.title || "");
        head.appendChild(sTitle);
        if (s.cost) {
          var sCost = document.createElement("span");
          sCost.className = "step-cost";
          sCost.textContent = String(s.cost);
          head.appendChild(sCost);
        }
        li.appendChild(head);
        var det = document.createElement("div");
        det.className = "step-detail";
        det.textContent = String(s.detail || "");
        li.appendChild(det);
        if (s.onHit || s.onMiss) {
          var rec = document.createElement("div");
          rec.className = "recovery";
          if (s.onHit) {
            var hitEl = document.createElement("span");
            hitEl.className = "on-hit";
            hitEl.textContent = "On hit: " + String(s.onHit);
            rec.appendChild(hitEl);
          }
          if (s.onMiss) {
            var missEl = document.createElement("span");
            missEl.className = "on-miss";
            missEl.textContent = "On miss: " + String(s.onMiss);
            rec.appendChild(missEl);
          }
          li.appendChild(rec);
        }
        ol.appendChild(li);
      }
      root.appendChild(ol);
    }

    var warnings = Array.isArray(card.warnings) ? card.warnings : [];
    if (warnings.length > 0) {
      var wBox = document.createElement("div");
      wBox.className = "warnings";
      var ul = document.createElement("ul");
      for (var w = 0; w < warnings.length; w++) {
        var wLi = document.createElement("li");
        wLi.textContent = String(warnings[w]);
        ul.appendChild(wLi);
      }
      wBox.appendChild(ul);
      root.appendChild(wBox);
    }

    var actions = Array.isArray(card.actions) ? card.actions : [];
    if (actions.length > 0) {
      var aRow = document.createElement("div");
      aRow.className = "actions";
      for (var a = 0; a < actions.length; a++) {
        var act = actions[a];
        if (!act || typeof act !== "object") continue;
        if (act.kind === "url") {
          var safe = isSafeHttps(act.value);
          if (!safe) continue;
          var link = document.createElement("a");
          link.className = "btn";
          link.href = safe;
          link.target = "_blank";
          link.rel = "noopener noreferrer";
          link.textContent = String(act.label || "Open Link");
          aRow.appendChild(link);
        } else if (act.kind === "copy") {
          var btn = document.createElement("button");
          btn.type = "button";
          btn.className = "btn";
          btn.setAttribute("data-copy", String(act.value || ""));
          btn.textContent = String(act.label || "Copy");
          aRow.appendChild(btn);
        } else {
          var tag = document.createElement("span");
          tag.className = "badge tone-info";
          tag.textContent = String(act.label || "Tool") + ": " + String(act.value || "");
          aRow.appendChild(tag);
        }
      }
      if (aRow.childNodes.length > 0) root.appendChild(aRow);
    }

    wireCopyButtons(root);
  }

  function extractCard(msg) {
    if (!msg || typeof msg !== "object") return null;
    if (msg.method !== "ui/notifications/tool-result") return null;
    var p = msg.params && typeof msg.params === "object" ? msg.params : null;
    if (!p) return null;
    var sc = p.structuredContent && typeof p.structuredContent === "object" ? p.structuredContent : null;
    var candidate = (sc && sc.uiCard) || p.uiCard || p.card || sc || null;
    if (candidate && candidate.schemaVersion === "1.0" && Array.isArray(candidate.stats)) {
      if (!candidate.kind || candidate.kind === EXPECTED_KIND) return candidate;
    }
    return null;
  }

  window.addEventListener("message", function (event) {
    var data = event && event.data;
    if (typeof data === "string") {
      try { data = JSON.parse(data); } catch (_) { return; }
    }
    var card = extractCard(data);
    if (card) renderCard(card);
  });

  wireCopyButtons(document);
})();
`;

  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeHtml(opts.pageTitle)}</title>
<style>${SHARED_APP_CSS}</style>
</head>
<body>
<main class="card" data-card-kind="${safeKind}" data-step-heading="${safeStepHeading}">
  <div id="card-root">${bodyHtml}</div>
  <div class="footer">
    <span>ExileMcp MCP App</span>
    <span>PoE2 1.0 · Zero External Assets</span>
  </div>
</main>
<script>${hydrationScript}</script>
</body>
</html>`;
}

export function renderCraftCardAppHtml(card?: ExileMcpUiCard): string {
  const initialCard: ExileMcpUiCard = card ?? {
    schemaVersion: "1.0",
    kind: "craft_plan",
    title: "ExileMcp Craft Plan",
    subtitle: "Waiting for poe2_craft_plan tool result…",
    badges: [{ label: "SSP MDP", tone: "gold" }],
    stats: [
      { label: "Expected Cost", value: "—", tone: "gold" },
      { label: "Quantiles (p50 / p80 / p95)", value: "—" },
      { label: "Bailout Threshold", value: "—", tone: "warning" },
      { label: "Buy vs Craft", value: "UNPRICED", tone: "info" },
    ],
    resourceUri: "exile-mcp://ui/craft-card",
  };
  return buildMcpAppDocument({
    pageTitle: initialCard.title || "ExileMcp Craft Plan",
    cardKind: "craft_plan",
    stepHeading: "Crafting Steps & Recovery",
    initialCard,
  });
}

export function renderPriceCardAppHtml(card?: ExileMcpUiCard): string {
  const initialCard: ExileMcpUiCard = card ?? {
    schemaVersion: "1.0",
    kind: "price_item",
    title: "ExileMcp Price Check",
    subtitle: "Waiting for poe2_price_item tool result…",
    badges: [{ label: "Zero-Comp Pricer", tone: "gold" }],
    stats: [
      { label: "Estimated Range (ex)", value: "—" },
      { label: "Estimated Range (div)", value: "—", tone: "gold" },
      { label: "Recommended Start Price", value: "—", tone: "positive" },
      { label: "Meta Demand", value: "1.00x", tone: "info" },
    ],
    resourceUri: "exile-mcp://ui/price-card",
  };
  return buildMcpAppDocument({
    pageTitle: initialCard.title || "ExileMcp Price Check",
    cardKind: "price_item",
    stepHeading: "Selling Tips",
    initialCard,
  });
}

function renderCardHeaderAndStatsHtml(card: ExileMcpUiCard): string {
  const badgesHtml = card.badges
    .map((b) => `<span class="badge ${toneClass(b.tone)}">${escapeHtml(b.label)}</span>`)
    .join("");
  const statsHtml = card.stats
    .map(
      (st) => `<div class="stat">
  <div class="stat-label">${escapeHtml(st.label)}</div>
  <div class="stat-value ${st.tone ? toneClass(st.tone) : ""}">${escapeHtml(st.value)}</div>
  ${st.hint ? `<div class="stat-hint">${escapeHtml(st.hint)}</div>` : ""}
</div>`,
    )
    .join("");
  return `<div class="header">
  <div>
    <h1 class="title">${escapeHtml(card.title)}</h1>
    ${card.subtitle ? `<p class="subtitle">${escapeHtml(card.subtitle)}</p>` : ""}
  </div>
  <div class="badges">${badgesHtml}</div>
</div>
<div class="stats">${statsHtml}</div>`;
}

function renderWarningsAndActionsHtml(card: ExileMcpUiCard): string {
  const warningsHtml =
    card.warnings && card.warnings.length > 0
      ? `<div class="warnings"><ul>${card.warnings.map((w) => `<li>${escapeHtml(w)}</li>`).join("")}</ul></div>`
      : "";
  const actionsHtml =
    card.actions && card.actions.length > 0
      ? `<div class="actions">${card.actions
          .map((a) => {
            if (a.kind === "url") {
              const safe = sanitizeHttpsUrl(a.value);
              if (!safe) return "";
              return `<a class="btn" href="${escapeHtml(safe)}" target="_blank" rel="noopener noreferrer">${escapeHtml(a.label)}</a>`;
            }
            if (a.kind === "copy") {
              return `<button type="button" class="btn" data-copy="${escapeHtml(a.value)}">${escapeHtml(a.label)}</button>`;
            }
            return `<span class="badge tone-info">${escapeHtml(a.label)}: ${escapeHtml(a.value)}</span>`;
          })
          .filter(Boolean)
          .join("")}</div>`
      : "";
  return `${warningsHtml}${actionsHtml}`;
}

function renderBatchPriceTableRowsHtml(data: BatchPriceCardData | undefined): string {
  if (!data || data.rows.length === 0) {
    return `<div class="empty-note">No batch items loaded yet. Run <code>poe2_price_batch</code> to populate sortable dump-tab prices.</div>`;
  }
  const rowsHtml = data.rows
    .map((r) => {
      const safeUrl = sanitizeHttpsUrl(r.compUrl);
      const methodBadge =
        r.priceStatus === "live_verified" || (r.priceStatus === undefined && r.pricingMethod === "live_comps")
          ? `<span class="badge tone-positive">live_comps</span>`
          : r.priceStatus === "thin_market"
            ? `<span class="badge tone-warning">thin_market</span>`
            : r.priceStatus === "no_live_comps"
              ? `<span class="badge tone-warning">no_live_comps</span>`
              : `<span class="badge tone-warning">heuristic_fallback</span>`;
      const hlBadge = r.isHighlight ? ` <span class="badge tone-gold">HIGHLIGHT</span>` : "";
      const emptyLabel =
        r.priceStatus === "thin_market" ? "Thin market" : r.priceStatus === "no_live_comps" ? "No live comps" : "n/a";
      const divRange =
        r.estimatedMinDiv !== null && r.estimatedMaxDiv !== null
          ? `${formatNum(r.estimatedMinDiv, 2)}–${formatNum(r.estimatedMaxDiv, 2)} div`
          : emptyLabel;
      const exRange =
        r.estimatedMinEx !== null && r.estimatedMaxEx !== null
          ? `${formatNum(r.estimatedMinEx, 0)}–${formatNum(r.estimatedMaxEx, 0)} ex`
          : emptyLabel;
      const compCell = safeUrl
        ? `<a class="link-inline" href="${escapeHtml(safeUrl)}" target="_blank" rel="noopener noreferrer">Trade2 Comps</a>`
        : `<span class="item-sub">—</span>`;
      return `<tr class="${r.isHighlight ? "highlight-row" : ""}" data-highlight="${r.isHighlight ? "1" : "0"}">
  <td>
    <div class="item-title">${escapeHtml(r.name)}${hlBadge}</div>
    <div class="item-sub">${escapeHtml(r.baseType)} · ${escapeHtml(r.rarity)}</div>
  </td>
  <td>${escapeHtml(divRange)}</td>
  <td>${escapeHtml(exRange)}</td>
  <td>${methodBadge}</td>
  <td>${escapeHtml(r.confidence)}</td>
  <td>${escapeHtml(r.recommendedStartPrice ?? emptyLabel)}</td>
  <td>${compCell}</td>
</tr>`;
    })
    .join("\n");

  return `<div class="toolbar">
  <div class="section-title" style="margin:0;">Dump-Tab Price Table (Click Column Headers to Sort)</div>
  <div class="pill-group">
    <button type="button" class="pill-btn active" data-filter="all">All Items (${data.rows.length})</button>
    <button type="button" class="pill-btn" data-filter="highlights">Highlights &gt;= ${escapeHtml(formatNum(data.highlightMinDiv, 2))} div</button>
  </div>
</div>
<div class="table-wrap">
  <table class="data-table">
    <thead>
      <tr>
        <th class="sortable" data-sort="name">Item</th>
        <th class="sortable" data-sort="div">Value (div)</th>
        <th class="sortable" data-sort="ex">Value (ex)</th>
        <th class="sortable" data-sort="method">Method</th>
        <th class="sortable" data-sort="confidence">Confidence</th>
        <th>Start Price</th>
        <th>Trade2</th>
      </tr>
    </thead>
    <tbody id="batch-tbody">
${rowsHtml}
    </tbody>
  </table>
</div>`;
}

export function renderBatchPriceCardAppHtml(card?: ExileMcpUiCard): string {
  const initialCard: ExileMcpUiCard = card ?? {
    schemaVersion: "1.0",
    kind: "batch_price",
    title: "ExileMcp Batch Price Table",
    subtitle: "Waiting for poe2_price_batch tool result…",
    badges: [{ label: "Dump-Tab Pricer", tone: "gold" }],
    stats: [
      { label: "Items Priced", value: "—", tone: "info" },
      { label: "Highlights (>= 1 div)", value: "—", tone: "gold" },
      { label: "Pricing Coverage", value: "—", tone: "positive" },
      { label: "Top Dump-Tab Hit", value: "—", tone: "gold" },
    ],
    resourceUri: "exile-mcp://ui/batch-price-card",
  };

  const bodyHtml = `${renderCardHeaderAndStatsHtml(initialCard)}${renderBatchPriceTableRowsHtml(initialCard.batchPrice)}${renderWarningsAndActionsHtml(initialCard)}`;
  const initialDataJson = safeJsonForScript(initialCard);

  const script = `
(function () {
  var state = {
    card: ${initialDataJson},
    sortKey: "div",
    sortDir: "desc",
    highlightsOnly: false
  };

  function isSafeHttps(url) {
    if (typeof url !== "string") return null;
    try {
      var u = new URL(url.trim());
      return u.protocol === "https:" ? u.toString() : null;
    } catch (_) {
      return null;
    }
  }

  function toneCls(tone) {
    if (tone === "gold" || tone === "positive" || tone === "warning" || tone === "critical") {
      return "tone-" + tone;
    }
    return "tone-info";
  }

  function wireCopyButtons(root) {
    var btns = root.querySelectorAll("button[data-copy]");
    for (var i = 0; i < btns.length; i++) {
      btns[i].addEventListener("click", function (ev) {
        var btn = ev.currentTarget;
        var val = btn.getAttribute("data-copy") || "";
        if (navigator.clipboard && navigator.clipboard.writeText) {
          navigator.clipboard.writeText(val).then(function () {
            var prev = btn.textContent;
            btn.textContent = "Copied";
            setTimeout(function () { btn.textContent = prev; }, 1200);
          }).catch(function () {});
        }
      });
    }
  }

  function fmtRange(minVal, maxVal, unit, digits) {
    if (typeof minVal !== "number" || typeof maxVal !== "number") return "n/a";
    var f = function (n) {
      return digits > 0 ? Number(n.toFixed(digits)).toLocaleString("en-US") : Math.round(n).toLocaleString("en-US");
    };
    return f(minVal) + "–" + f(maxVal) + " " + unit;
  }

  function sortRows(rows) {
    var list = rows.slice();
    var key = state.sortKey;
    var dir = state.sortDir === "asc" ? 1 : -1;
    list.sort(function (a, b) {
      if (key === "name") return String(a.name || "").localeCompare(String(b.name || "")) * dir;
      if (key === "method") return String(a.pricingMethod || "").localeCompare(String(b.pricingMethod || "")) * dir;
      if (key === "confidence") return String(a.confidence || "").localeCompare(String(b.confidence || "")) * dir;
      if (key === "ex") return (((a.estimatedMaxEx != null ? a.estimatedMaxEx : -1) - (b.estimatedMaxEx != null ? b.estimatedMaxEx : -1)) * dir);
      return (((a.estimatedMaxDiv != null ? a.estimatedMaxDiv : -1) - (b.estimatedMaxDiv != null ? b.estimatedMaxDiv : -1)) * dir);
    });
    return list;
  }

  function render() {
    var root = document.getElementById("card-root");
    var card = state.card;
    if (!root || !card || typeof card !== "object") return;
    while (root.firstChild) root.removeChild(root.firstChild);

    var header = document.createElement("div");
    header.className = "header";
    var tWrap = document.createElement("div");
    var h1 = document.createElement("h1");
    h1.className = "title";
    h1.textContent = String(card.title || "ExileMcp Batch Price Table");
    tWrap.appendChild(h1);
    if (card.subtitle) {
      var sub = document.createElement("p");
      sub.className = "subtitle";
      sub.textContent = String(card.subtitle);
      tWrap.appendChild(sub);
    }
    header.appendChild(tWrap);

    var badgesEl = document.createElement("div");
    badgesEl.className = "badges";
    var badges = Array.isArray(card.badges) ? card.badges : [];
    for (var i = 0; i < badges.length; i++) {
      var b = badges[i];
      if (!b || typeof b !== "object") continue;
      var sp = document.createElement("span");
      sp.className = "badge " + toneCls(b.tone);
      sp.textContent = String(b.label || "");
      badgesEl.appendChild(sp);
    }
    header.appendChild(badgesEl);
    root.appendChild(header);

    var statsEl = document.createElement("div");
    statsEl.className = "stats";
    var stats = Array.isArray(card.stats) ? card.stats : [];
    for (var sIdx = 0; sIdx < stats.length; sIdx++) {
      var st = stats[sIdx];
      if (!st || typeof st !== "object") continue;
      var box = document.createElement("div");
      box.className = "stat";
      var lbl = document.createElement("div");
      lbl.className = "stat-label";
      lbl.textContent = String(st.label || "");
      var val = document.createElement("div");
      val.className = "stat-value " + (st.tone ? toneCls(st.tone) : "");
      val.textContent = String(st.value || "");
      box.appendChild(lbl);
      box.appendChild(val);
      if (st.hint) {
        var hint = document.createElement("div");
        hint.className = "stat-hint";
        hint.textContent = String(st.hint);
        box.appendChild(hint);
      }
      statsEl.appendChild(box);
    }
    root.appendChild(statsEl);

    var bp = card.batchPrice && typeof card.batchPrice === "object" ? card.batchPrice : null;
    var allRows = bp && Array.isArray(bp.rows) ? bp.rows : [];
    if (allRows.length === 0) {
      var empty = document.createElement("div");
      empty.className = "empty-note";
      empty.textContent = "No batch items loaded yet. Run poe2_price_batch to populate sortable dump-tab prices.";
      root.appendChild(empty);
    } else {
      var toolbar = document.createElement("div");
      toolbar.className = "toolbar";
      var secTitle = document.createElement("div");
      secTitle.className = "section-title";
      secTitle.style.margin = "0";
      secTitle.textContent = "Dump-Tab Price Table (Click Column Headers to Sort)";
      toolbar.appendChild(secTitle);

      var pills = document.createElement("div");
      pills.className = "pill-group";
      var allBtn = document.createElement("button");
      allBtn.type = "button";
      allBtn.className = "pill-btn" + (!state.highlightsOnly ? " active" : "");
      allBtn.textContent = "All Items (" + allRows.length + ")";
      allBtn.addEventListener("click", function () { state.highlightsOnly = false; render(); });
      pills.appendChild(allBtn);

      var hlRows = allRows.filter(function (r) { return Boolean(r && r.isHighlight); });
      var hlBtn = document.createElement("button");
      hlBtn.type = "button";
      hlBtn.className = "pill-btn" + (state.highlightsOnly ? " active" : "");
      var minDiv = bp && typeof bp.highlightMinDiv === "number" ? bp.highlightMinDiv : 1;
      hlBtn.textContent = "Highlights >= " + minDiv + " div (" + hlRows.length + ")";
      hlBtn.addEventListener("click", function () { state.highlightsOnly = true; render(); });
      pills.appendChild(hlBtn);
      toolbar.appendChild(pills);
      root.appendChild(toolbar);

      var visibleRows = sortRows(state.highlightsOnly ? hlRows : allRows);
      var wrap = document.createElement("div");
      wrap.className = "table-wrap";
      var table = document.createElement("table");
      table.className = "data-table";
      var thead = document.createElement("thead");
      var htr = document.createElement("tr");
      var cols = [
        { key: "name", label: "Item", sortable: true },
        { key: "div", label: "Value (div)", sortable: true },
        { key: "ex", label: "Value (ex)", sortable: true },
        { key: "method", label: "Method", sortable: true },
        { key: "confidence", label: "Confidence", sortable: true },
        { key: "start", label: "Start Price", sortable: false },
        { key: "trade", label: "Trade2", sortable: false }
      ];
      for (var c = 0; c < cols.length; c++) {
        (function (col) {
          var th = document.createElement("th");
          if (col.sortable) {
            th.className = "sortable";
            var arrow = state.sortKey === col.key ? (state.sortDir === "asc" ? " ▲" : " ▼") : "";
            th.textContent = col.label + arrow;
            th.addEventListener("click", function () {
              if (state.sortKey === col.key) {
                state.sortDir = state.sortDir === "asc" ? "desc" : "asc";
              } else {
                state.sortKey = col.key;
                state.sortDir = col.key === "name" ? "asc" : "desc";
              }
              render();
            });
          } else {
            th.textContent = col.label;
          }
          htr.appendChild(th);
        })(cols[c]);
      }
      thead.appendChild(htr);
      table.appendChild(thead);

      var tbody = document.createElement("tbody");
      for (var rIdx = 0; rIdx < visibleRows.length; rIdx++) {
        var r = visibleRows[rIdx];
        if (!r || typeof r !== "object") continue;
        var tr = document.createElement("tr");
        if (r.isHighlight) tr.className = "highlight-row";

        var tdItem = document.createElement("td");
        var iTitle = document.createElement("div");
        iTitle.className = "item-title";
        iTitle.textContent = String(r.name || r.baseType || "Item");
        if (r.isHighlight) {
          var hBadge = document.createElement("span");
          hBadge.className = "badge tone-gold";
          hBadge.style.marginLeft = "6px";
          hBadge.textContent = "HIGHLIGHT";
          iTitle.appendChild(hBadge);
        }
        var iSub = document.createElement("div");
        iSub.className = "item-sub";
        iSub.textContent = String(r.baseType || "") + (r.rarity ? " · " + String(r.rarity) : "");
        tdItem.appendChild(iTitle);
        tdItem.appendChild(iSub);
        tr.appendChild(tdItem);

        var emptyLbl = r.priceStatus === "thin_market" ? "Thin market" : (r.priceStatus === "no_live_comps" ? "No live comps" : "n/a");
        var tdDiv = document.createElement("td");
        tdDiv.textContent = (r.estimatedMinDiv != null && r.estimatedMaxDiv != null) ? fmtRange(r.estimatedMinDiv, r.estimatedMaxDiv, "div", 2) : emptyLbl;
        tr.appendChild(tdDiv);

        var tdEx = document.createElement("td");
        tdEx.textContent = (r.estimatedMinEx != null && r.estimatedMaxEx != null) ? fmtRange(r.estimatedMinEx, r.estimatedMaxEx, "ex", 0) : emptyLbl;
        tr.appendChild(tdEx);

        var tdMethod = document.createElement("td");
        var mBadge = document.createElement("span");
        var isLive = r.priceStatus === "live_verified" || (!r.priceStatus && r.pricingMethod === "live_comps");
        mBadge.className = "badge " + (isLive ? "tone-positive" : "tone-warning");
        mBadge.textContent = isLive ? "live_comps" : (r.priceStatus === "thin_market" ? "thin_market" : (r.priceStatus === "no_live_comps" ? "no_live_comps" : "heuristic_fallback"));
        tdMethod.appendChild(mBadge);
        tr.appendChild(tdMethod);

        var tdConf = document.createElement("td");
        tdConf.textContent = String(r.confidence || "low");
        tr.appendChild(tdConf);

        var tdStart = document.createElement("td");
        tdStart.textContent = String(r.recommendedStartPrice || emptyLbl);
        tr.appendChild(tdStart);

        var tdLink = document.createElement("td");
        var safeUrl = isSafeHttps(r.compUrl || r.compSearchUrl || r.tradeSearchUrl);
        if (safeUrl) {
          var a = document.createElement("a");
          a.className = "link-inline";
          a.href = safeUrl;
          a.target = "_blank";
          a.rel = "noopener noreferrer";
          a.textContent = "Trade2 Comps";
          tdLink.appendChild(a);
        } else {
          var dash = document.createElement("span");
          dash.className = "item-sub";
          dash.textContent = "—";
          tdLink.appendChild(dash);
        }
        tr.appendChild(tdLink);
        tbody.appendChild(tr);
      }
      table.appendChild(tbody);
      wrap.appendChild(table);
      root.appendChild(wrap);
    }

    var warnings = Array.isArray(card.warnings) ? card.warnings : [];
    if (warnings.length > 0) {
      var wBox = document.createElement("div");
      wBox.className = "warnings";
      var ul = document.createElement("ul");
      for (var w = 0; w < warnings.length; w++) {
        var wLi = document.createElement("li");
        wLi.textContent = String(warnings[w]);
        ul.appendChild(wLi);
      }
      wBox.appendChild(ul);
      root.appendChild(wBox);
    }

    var actions = Array.isArray(card.actions) ? card.actions : [];
    if (actions.length > 0) {
      var aRow = document.createElement("div");
      aRow.className = "actions";
      for (var aIdx = 0; aIdx < actions.length; aIdx++) {
        var act = actions[aIdx];
        if (!act || typeof act !== "object") continue;
        if (act.kind === "url") {
          var safeActUrl = isSafeHttps(act.value);
          if (!safeActUrl) continue;
          var link = document.createElement("a");
          link.className = "btn";
          link.href = safeActUrl;
          link.target = "_blank";
          link.rel = "noopener noreferrer";
          link.textContent = String(act.label || "Open Link");
          aRow.appendChild(link);
        } else if (act.kind === "copy") {
          var cBtn = document.createElement("button");
          cBtn.type = "button";
          cBtn.className = "btn";
          cBtn.setAttribute("data-copy", String(act.value || ""));
          cBtn.textContent = String(act.label || "Copy");
          aRow.appendChild(cBtn);
        }
      }
      if (aRow.childNodes.length > 0) root.appendChild(aRow);
    }

    wireCopyButtons(root);
  }

  function normalizeIncoming(msg) {
    if (!msg || typeof msg !== "object" || msg.method !== "ui/notifications/tool-result") return null;
    var p = msg.params && typeof msg.params === "object" ? msg.params : null;
    if (!p) return null;
    var sc = p.structuredContent && typeof p.structuredContent === "object" ? p.structuredContent : null;
    var candidate = (sc && (sc.ui_card || sc.uiCard)) || p.uiCard || p.card || sc || null;
    if (!candidate || typeof candidate !== "object") return null;
    if (candidate.schemaVersion === "1.0" && candidate.kind === "batch_price") return candidate;
    if (Array.isArray(candidate.items)) {
      var minDiv = typeof candidate.highlight_min_div === "number" ? candidate.highlight_min_div : 1;
      var rows = candidate.items.map(function (r, idx) {
        var ps = (r.priceStatus === "live_verified" || r.priceStatus === "thin_market" || r.priceStatus === "no_live_comps") ? r.priceStatus : undefined;
        return {
          index: typeof r.index === "number" ? r.index : idx,
          name: String(r.name || r.baseType || "Item"),
          baseType: String(r.baseType || ""),
          rarity: String(r.rarity || "Rare"),
          pricingMethod: r.pricingMethod === "live_comps" ? "live_comps" : "heuristic_fallback",
          priceStatus: ps,
          confidence: String(r.confidence || "low"),
          tierBand: typeof r.tierBand === "string" ? r.tierBand : null,
          estimatedMinEx: typeof r.estimatedMinEx === "number" ? r.estimatedMinEx : null,
          estimatedMaxEx: typeof r.estimatedMaxEx === "number" ? r.estimatedMaxEx : null,
          estimatedMinDiv: typeof r.estimatedMinDiv === "number" ? r.estimatedMinDiv : null,
          estimatedMaxDiv: typeof r.estimatedMaxDiv === "number" ? r.estimatedMaxDiv : null,
          recommendedStartPrice: typeof r.recommendedStartPrice === "string" ? r.recommendedStartPrice : null,
          compUrl: isSafeHttps(r.compSearchUrl) || isSafeHttps(r.tradeSearchUrl),
          isHighlight: (!ps || ps === "live_verified") && typeof r.estimatedMaxDiv === "number" && r.estimatedMaxDiv >= minDiv
        };
      });
      return {
        schemaVersion: "1.0",
        kind: "batch_price",
        title: "Dump-Tab Batch Price Table (" + String(candidate.league || "Standard") + ")",
        subtitle: rows.length + " items evaluated",
        badges: [{ label: "Dump-Tab Pricer", tone: "gold" }],
        stats: [{ label: "Items Priced", value: String(rows.length), tone: "info" }],
        warnings: Array.isArray(candidate.warnings) ? candidate.warnings : [],
        batchPrice: { league: String(candidate.league || "Standard"), highlightMinDiv: minDiv, rows: rows }
      };
    }
    return null;
  }

  window.addEventListener("message", function (event) {
    var data = event && event.data;
    if (typeof data === "string") {
      try { data = JSON.parse(data); } catch (_) { return; }
    }
    var nextCard = normalizeIncoming(data);
    if (nextCard) {
      state.card = nextCard;
      render();
    }
  });

  render();
})();
`;

  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeHtml(initialCard.title || "ExileMcp Batch Price Table")}</title>
<style>${SHARED_APP_CSS}</style>
</head>
<body>
<main class="card" data-card-kind="batch_price">
  <div id="card-root">${bodyHtml}</div>
  <div class="footer">
    <span>ExileMcp MCP App</span>
    <span>PoE2 1.0 · Dump-Tab Batch Pricer</span>
  </div>
</main>
<script>${script}</script>
</body>
</html>`;
}

function percentileFillClass(pctVal: number): string {
  if (pctVal >= 75) return "fill-positive";
  if (pctVal >= 50) return "fill-info";
  if (pctVal >= 25) return "fill-warning";
  return "fill-critical";
}

function renderPeerDiffSectionsHtml(data: PeerDiffCardData | undefined): string {
  if (!data) {
    return `<div class="empty-note">No peer comparison loaded yet. Run <code>poe2_meta_snapshot</code> with <code>action: "compare"</code> to inspect stat percentiles, unique gaps, anoints/runes/jewels, and passive heatmap gaps.</div>`;
  }

  const pctBarsHtml =
    data.statPercentiles.length > 0
      ? `<div class="bar-list">${data.statPercentiles
          .map((s) => {
            const width = Math.max(0, Math.min(100, Math.round(s.percentile)));
            const deltaStr = `${s.delta >= 0 ? "+" : ""}${formatCompact(s.delta)}`;
            return `<div class="bar-row">
  <div class="bar-head">
    <span><strong>${escapeHtml(s.label)}</strong> <span class="item-sub">(${escapeHtml(formatCompact(s.value))} vs median ${escapeHtml(formatCompact(s.peerMedian))}, ${escapeHtml(deltaStr)})</span></span>
    <span class="badge ${s.percentile >= 75 ? "tone-positive" : s.percentile >= 50 ? "tone-info" : s.percentile >= 25 ? "tone-warning" : "tone-critical"}">P${width}</span>
  </div>
  <div class="bar-track"><div class="bar-fill ${percentileFillClass(width)}" style="width:${width}%"></div></div>
</div>`;
          })
          .join("")}</div>`
      : `<div class="empty-note">No comparable numeric stat percentiles found.</div>`;

  const uniqueGapsHtml =
    data.uniqueGaps.length > 0
      ? `<div class="bar-list">${data.uniqueGaps
          .map((u) => {
            const width = Math.max(0, Math.min(100, Math.round(u.adoptionPct)));
            return `<div class="bar-row">
  <div class="bar-head">
    <span><strong>${escapeHtml(u.name)}</strong>${u.slot ? ` <span class="item-sub">(${escapeHtml(u.slot)})</span>` : ""}</span>
    <span class="badge tone-gold">${escapeHtml(formatNum(u.adoptionPct, 1))}% (${u.count} peers)</span>
  </div>
  <div class="bar-track"><div class="bar-fill fill-gold" style="width:${width}%"></div></div>
</div>`;
          })
          .join("")}</div>`
      : `<div class="empty-note">No high-adoption unique item gaps detected.</div>`;

  const anointsList =
    data.topAnoints.length > 0
      ? `<ul class="compact-list">${data.topAnoints
          .map(
            (a) => `<li class="compact-item"><span>${escapeHtml(a.name)}</span><span class="badge tone-gold">${escapeHtml(formatNum(a.adoptionPct, 1))}%</span></li>`,
          )
          .join("")}</ul>`
      : `<div class="item-sub">No peer anoint data</div>`;

  const runesList =
    data.runeConsensus.length > 0
      ? `<ul class="compact-list">${data.runeConsensus
          .slice(0, 6)
          .map((slot) => {
            const top = slot.topRunes
              .slice(0, 2)
              .map((r) => `${r.name} (${formatNum(r.adoptionPct, 0)}%)`)
              .join(", ");
            return `<li class="compact-item"><span><strong>${escapeHtml(slot.slot)}</strong>: ${escapeHtml(top)}</span></li>`;
          })
          .join("")}</ul>`
      : `<div class="item-sub">No peer rune / soul core consensus</div>`;

  const jewelsList =
    data.topJewels.length > 0
      ? `<ul class="compact-list">${data.topJewels
          .slice(0, 6)
          .map(
            (j) => `<li class="compact-item"><span>${escapeHtml(j.name)}${j.rarity ? ` (${escapeHtml(j.rarity)})` : ""}</span><span class="badge tone-info">${escapeHtml(formatNum(j.adoptionPct, 1))}%</span></li>`,
          )
          .join("")}</ul>`
      : `<div class="item-sub">No peer jewel consensus</div>`;

  const skippedHtml =
    data.highAdoptionSkipped.length > 0
      ? `<ul class="compact-list">${data.highAdoptionSkipped
          .map(
            (n) => `<li class="compact-item"><span>${escapeHtml(n.name)}${n.kind ? ` <span class="item-sub">(${escapeHtml(n.kind)})</span>` : ""}</span><span class="badge tone-warning">${escapeHtml(formatNum(n.adoptionPct, 1))}%</span></li>`,
          )
          .join("")}</ul>`
      : `<div class="item-sub">None skipped above 30% peer adoption</div>`;

  const spentHtml =
    data.lowAdoptionSpent.length > 0
      ? `<ul class="compact-list">${data.lowAdoptionSpent
          .map(
            (n) => `<li class="compact-item"><span>${escapeHtml(n.name)}${n.kind ? ` <span class="item-sub">(${escapeHtml(n.kind)})</span>` : ""}</span><span class="badge tone-info">${escapeHtml(formatNum(n.adoptionPct, 1))}%</span></li>`,
          )
          .join("")}</ul>`
      : `<div class="item-sub">No off-meta passive nodes below 15% peer adoption</div>`;

  return `<div class="toolbar">
  <div class="pill-group">
    <button type="button" class="pill-btn active" data-tab="all">All Sections</button>
    <button type="button" class="pill-btn" data-tab="percentiles">Stat Percentiles</button>
    <button type="button" class="pill-btn" data-tab="uniques">Unique Gaps</button>
    <button type="button" class="pill-btn" data-tab="gear">Anoints / Runes / Jewels</button>
    <button type="button" class="pill-btn" data-tab="passives">Passive Heatmap</button>
  </div>
</div>
<section data-section="percentiles">
  <div class="section-title">Stat Percentile Bars (PoB2 vs poe.ninja Peers)</div>
  ${pctBarsHtml}
</section>
<section data-section="uniques">
  <div class="section-title">Unique Adoption Gaps</div>
  ${uniqueGapsHtml}
</section>
<section data-section="gear">
  <div class="section-title">Top Peer Anoints, Runes &amp; Jewels</div>
  <div class="split-grid">
    <div class="panel">
      <h3 class="panel-title">Amulet Anoints${data.mineAnoint ? ` (Yours: ${escapeHtml(data.mineAnoint)})` : ""}</h3>
      ${anointsList}
    </div>
    <div class="panel">
      <h3 class="panel-title">Socketed Runes &amp; Soul Cores</h3>
      ${runesList}
    </div>
    <div class="panel">
      <h3 class="panel-title">Top Peer Jewels</h3>
      ${jewelsList}
    </div>
  </div>
</section>
<section data-section="passives">
  <div class="section-title">Passive Tree Heatmap Gaps (${data.sampledPassivePeers} peers sampled)</div>
  <div class="split-grid">
    <div class="panel">
      <h3 class="panel-title">High-Adoption Skipped</h3>
      ${skippedHtml}
    </div>
    <div class="panel">
      <h3 class="panel-title">Low-Adoption Spent</h3>
      ${spentHtml}
    </div>
  </div>
</section>`;
}

export function renderPeerDiffCardAppHtml(card?: ExileMcpUiCard): string {
  const initialCard: ExileMcpUiCard = card ?? {
    schemaVersion: "1.0",
    kind: "peer_diff",
    title: "ExileMcp Peer Diff",
    subtitle: "Waiting for poe2_meta_snapshot compare tool result…",
    badges: [{ label: "poe.ninja Peer Diff", tone: "gold" }],
    stats: [
      { label: "Peers Sampled", value: "—", tone: "info" },
      { label: "Avg Stat Percentile", value: "—", tone: "gold" },
      { label: "Unique Adoption Gaps", value: "—", tone: "gold" },
      { label: "Passive Heatmap Gaps", value: "—", tone: "info" },
    ],
    resourceUri: "exile-mcp://ui/peer-diff-card",
  };

  const bodyHtml = `${renderCardHeaderAndStatsHtml(initialCard)}${renderPeerDiffSectionsHtml(initialCard.peerDiff)}${renderWarningsAndActionsHtml(initialCard)}`;
  const initialDataJson = safeJsonForScript(initialCard);

  const script = `
(function () {
  var state = {
    card: ${initialDataJson},
    activeTab: "all"
  };

  function toneCls(tone) {
    if (tone === "gold" || tone === "positive" || tone === "warning" || tone === "critical") return "tone-" + tone;
    return "tone-info";
  }

  function pctFill(p) {
    if (p >= 75) return "fill-positive";
    if (p >= 50) return "fill-info";
    if (p >= 25) return "fill-warning";
    return "fill-critical";
  }

  function pctTone(p) {
    if (p >= 75) return "tone-positive";
    if (p >= 50) return "tone-info";
    if (p >= 25) return "tone-warning";
    return "tone-critical";
  }

  function fmtCompact(n) {
    if (typeof n !== "number" || !isFinite(n)) return "n/a";
    var abs = Math.abs(n);
    if (abs >= 1000000) return (n / 1000000).toFixed(2) + "M";
    if (abs >= 10000) return (n / 1000).toFixed(1) + "k";
    return Math.round(n).toLocaleString("en-US");
  }

  function mkSection(name, titleText) {
    var sec = document.createElement("section");
    sec.setAttribute("data-section", name);
    if (state.activeTab !== "all" && state.activeTab !== name) {
      sec.className = "hidden-panel";
    }
    var h = document.createElement("div");
    h.className = "section-title";
    h.textContent = titleText;
    sec.appendChild(h);
    return sec;
  }

  function mkBarRow(label, subText, badgeText, badgeTone, pctVal, fillCls) {
    var row = document.createElement("div");
    row.className = "bar-row";
    var head = document.createElement("div");
    head.className = "bar-head";
    var left = document.createElement("span");
    var strong = document.createElement("strong");
    strong.textContent = label;
    left.appendChild(strong);
    if (subText) {
      var sub = document.createElement("span");
      sub.className = "item-sub";
      sub.textContent = " " + subText;
      left.appendChild(sub);
    }
    var bdg = document.createElement("span");
    bdg.className = "badge " + badgeTone;
    bdg.textContent = badgeText;
    head.appendChild(left);
    head.appendChild(bdg);
    row.appendChild(head);

    var track = document.createElement("div");
    track.className = "bar-track";
    var fill = document.createElement("div");
    fill.className = "bar-fill " + fillCls;
    fill.style.width = Math.max(0, Math.min(100, Math.round(pctVal))) + "%";
    track.appendChild(fill);
    row.appendChild(track);
    return row;
  }

  function render() {
    var root = document.getElementById("card-root");
    var card = state.card;
    if (!root || !card || typeof card !== "object") return;
    while (root.firstChild) root.removeChild(root.firstChild);

    var header = document.createElement("div");
    header.className = "header";
    var tWrap = document.createElement("div");
    var h1 = document.createElement("h1");
    h1.className = "title";
    h1.textContent = String(card.title || "ExileMcp Peer Diff");
    tWrap.appendChild(h1);
    if (card.subtitle) {
      var sub = document.createElement("p");
      sub.className = "subtitle";
      sub.textContent = String(card.subtitle);
      tWrap.appendChild(sub);
    }
    header.appendChild(tWrap);

    var badgesEl = document.createElement("div");
    badgesEl.className = "badges";
    var badges = Array.isArray(card.badges) ? card.badges : [];
    for (var i = 0; i < badges.length; i++) {
      var b = badges[i];
      if (!b || typeof b !== "object") continue;
      var sp = document.createElement("span");
      sp.className = "badge " + toneCls(b.tone);
      sp.textContent = String(b.label || "");
      badgesEl.appendChild(sp);
    }
    header.appendChild(badgesEl);
    root.appendChild(header);

    var statsEl = document.createElement("div");
    statsEl.className = "stats";
    var stats = Array.isArray(card.stats) ? card.stats : [];
    for (var sIdx = 0; sIdx < stats.length; sIdx++) {
      var st = stats[sIdx];
      if (!st || typeof st !== "object") continue;
      var box = document.createElement("div");
      box.className = "stat";
      var lbl = document.createElement("div");
      lbl.className = "stat-label";
      lbl.textContent = String(st.label || "");
      var val = document.createElement("div");
      val.className = "stat-value " + (st.tone ? toneCls(st.tone) : "");
      val.textContent = String(st.value || "");
      box.appendChild(lbl);
      box.appendChild(val);
      if (st.hint) {
        var hint = document.createElement("div");
        hint.className = "stat-hint";
        hint.textContent = String(st.hint);
        box.appendChild(hint);
      }
      statsEl.appendChild(box);
    }
    root.appendChild(statsEl);

    var pd = card.peerDiff && typeof card.peerDiff === "object" ? card.peerDiff : null;
    if (!pd) {
      var empty = document.createElement("div");
      empty.className = "empty-note";
      empty.textContent = "No peer comparison loaded yet. Run poe2_meta_snapshot with action: compare.";
      root.appendChild(empty);
      return;
    }

    var toolbar = document.createElement("div");
    toolbar.className = "toolbar";
    var pills = document.createElement("div");
    pills.className = "pill-group";
    var tabs = [
      { id: "all", label: "All Sections" },
      { id: "percentiles", label: "Stat Percentiles" },
      { id: "uniques", label: "Unique Gaps" },
      { id: "gear", label: "Anoints / Runes / Jewels" },
      { id: "passives", label: "Passive Heatmap" }
    ];
    for (var t = 0; t < tabs.length; t++) {
      (function (tab) {
        var btn = document.createElement("button");
        btn.type = "button";
        btn.className = "pill-btn" + (state.activeTab === tab.id ? " active" : "");
        btn.textContent = tab.label;
        btn.addEventListener("click", function () { state.activeTab = tab.id; render(); });
        pills.appendChild(btn);
      })(tabs[t]);
    }
    toolbar.appendChild(pills);
    root.appendChild(toolbar);

    var secPct = mkSection("percentiles", "Stat Percentile Bars (PoB2 vs poe.ninja Peers)");
    var pctList = Array.isArray(pd.statPercentiles) ? pd.statPercentiles : [];
    if (pctList.length > 0) {
      var bList = document.createElement("div");
      bList.className = "bar-list";
      for (var pIdx = 0; pIdx < pctList.length; pIdx++) {
        var spItem = pctList[pIdx];
        var pVal = Math.max(0, Math.min(100, Math.round(spItem.percentile || 0)));
        var dPrefix = (spItem.delta || 0) >= 0 ? "+" : "";
        var subT = "(" + fmtCompact(spItem.value) + " vs median " + fmtCompact(spItem.peerMedian) + ", " + dPrefix + fmtCompact(spItem.delta) + ")";
        bList.appendChild(mkBarRow(String(spItem.label || spItem.stat || "Stat"), subT, "P" + pVal, pctTone(pVal), pVal, pctFill(pVal)));
      }
      secPct.appendChild(bList);
    } else {
      var ePct = document.createElement("div");
      ePct.className = "empty-note";
      ePct.textContent = "No comparable numeric stat percentiles found.";
      secPct.appendChild(ePct);
    }
    root.appendChild(secPct);

    var secUniq = mkSection("uniques", "Unique Adoption Gaps");
    var uniqs = Array.isArray(pd.uniqueGaps) ? pd.uniqueGaps : [];
    if (uniqs.length > 0) {
      var uList = document.createElement("div");
      uList.className = "bar-list";
      for (var uIdx = 0; uIdx < uniqs.length; uIdx++) {
        var u = uniqs[uIdx];
        var ap = Number(u.adoptionPct || 0);
        uList.appendChild(mkBarRow(String(u.name || "Unique"), u.slot ? "(" + String(u.slot) + ")" : "", ap.toFixed(1) + "% (" + String(u.count || 0) + " peers)", "tone-gold", ap, "fill-gold"));
      }
      secUniq.appendChild(uList);
    } else {
      var eUniq = document.createElement("div");
      eUniq.className = "empty-note";
      eUniq.textContent = "No high-adoption unique item gaps detected.";
      secUniq.appendChild(eUniq);
    }
    root.appendChild(secUniq);

    var secGear = mkSection("gear", "Top Peer Anoints, Runes & Jewels");
    var gearGrid = document.createElement("div");
    gearGrid.className = "split-grid";

    var anointPanel = document.createElement("div");
    anointPanel.className = "panel";
    var aTitle = document.createElement("h3");
    aTitle.className = "panel-title";
    aTitle.textContent = "Amulet Anoints" + (pd.mineAnoint ? " (Yours: " + String(pd.mineAnoint) + ")" : "");
    anointPanel.appendChild(aTitle);
    var anoints = Array.isArray(pd.topAnoints) ? pd.topAnoints : [];
    if (anoints.length > 0) {
      var aUl = document.createElement("ul");
      aUl.className = "compact-list";
      for (var aI = 0; aI < anoints.length; aI++) {
        var aLi = document.createElement("li");
        aLi.className = "compact-item";
        var aName = document.createElement("span");
        aName.textContent = String(anoints[aI].name || "");
        var aPct = document.createElement("span");
        aPct.className = "badge tone-gold";
        aPct.textContent = Number(anoints[aI].adoptionPct || 0).toFixed(1) + "%";
        aLi.appendChild(aName);
        aLi.appendChild(aPct);
        aUl.appendChild(aLi);
      }
      anointPanel.appendChild(aUl);
    } else {
      var aNone = document.createElement("div");
      aNone.className = "item-sub";
      aNone.textContent = "No peer anoint data";
      anointPanel.appendChild(aNone);
    }
    gearGrid.appendChild(anointPanel);

    var runePanel = document.createElement("div");
    runePanel.className = "panel";
    var rTitle = document.createElement("h3");
    rTitle.className = "panel-title";
    rTitle.textContent = "Socketed Runes & Soul Cores";
    runePanel.appendChild(rTitle);
    var runes = Array.isArray(pd.runeConsensus) ? pd.runeConsensus : [];
    if (runes.length > 0) {
      var rUl = document.createElement("ul");
      rUl.className = "compact-list";
      for (var rI = 0; rI < Math.min(6, runes.length); rI++) {
        var rs = runes[rI];
        var rLi = document.createElement("li");
        rLi.className = "compact-item";
        var topStr = (Array.isArray(rs.topRunes) ? rs.topRunes.slice(0, 2) : []).map(function (x) {
          return String(x.name || "") + " (" + Math.round(Number(x.adoptionPct || 0)) + "%)";
        }).join(", ");
        var rSpan = document.createElement("span");
        var rSlot = document.createElement("strong");
        rSlot.textContent = String(rs.slot || "") + ": ";
        rSpan.appendChild(rSlot);
        rSpan.appendChild(document.createTextNode(topStr));
        rLi.appendChild(rSpan);
        rUl.appendChild(rLi);
      }
      runePanel.appendChild(rUl);
    } else {
      var rNone = document.createElement("div");
      rNone.className = "item-sub";
      rNone.textContent = "No peer rune / soul core consensus";
      runePanel.appendChild(rNone);
    }
    gearGrid.appendChild(runePanel);

    var jewelPanel = document.createElement("div");
    jewelPanel.className = "panel";
    var jTitle = document.createElement("h3");
    jTitle.className = "panel-title";
    jTitle.textContent = "Top Peer Jewels";
    jewelPanel.appendChild(jTitle);
    var jewels = Array.isArray(pd.topJewels) ? pd.topJewels : [];
    if (jewels.length > 0) {
      var jUl = document.createElement("ul");
      jUl.className = "compact-list";
      for (var jI = 0; jI < Math.min(6, jewels.length); jI++) {
        var jw = jewels[jI];
        var jLi = document.createElement("li");
        jLi.className = "compact-item";
        var jName = document.createElement("span");
        jName.textContent = String(jw.name || "") + (jw.rarity ? " (" + String(jw.rarity) + ")" : "");
        var jPct = document.createElement("span");
        jPct.className = "badge tone-info";
        jPct.textContent = Number(jw.adoptionPct || 0).toFixed(1) + "%";
        jLi.appendChild(jName);
        jLi.appendChild(jPct);
        jUl.appendChild(jLi);
      }
      jewelPanel.appendChild(jUl);
    } else {
      var jNone = document.createElement("div");
      jNone.className = "item-sub";
      jNone.textContent = "No peer jewel consensus";
      jewelPanel.appendChild(jNone);
    }
    gearGrid.appendChild(jewelPanel);
    secGear.appendChild(gearGrid);
    root.appendChild(secGear);

    var secPass = mkSection("passives", "Passive Tree Heatmap Gaps (" + String(pd.sampledPassivePeers || 0) + " peers sampled)");
    var pGrid = document.createElement("div");
    pGrid.className = "split-grid";

    function mkPassivePanel(title, items, badgeTone, emptyMsg) {
      var panel = document.createElement("div");
      panel.className = "panel";
      var h3 = document.createElement("h3");
      h3.className = "panel-title";
      h3.textContent = title;
      panel.appendChild(h3);
      if (items.length > 0) {
        var ul = document.createElement("ul");
        ul.className = "compact-list";
        for (var idx = 0; idx < items.length; idx++) {
          var it = items[idx];
          var li = document.createElement("li");
          li.className = "compact-item";
          var left = document.createElement("span");
          left.textContent = String(it.name || "") + (it.kind ? " (" + String(it.kind) + ")" : "");
          var right = document.createElement("span");
          right.className = "badge " + badgeTone;
          right.textContent = Number(it.adoptionPct || 0).toFixed(1) + "%";
          li.appendChild(left);
          li.appendChild(right);
          ul.appendChild(li);
        }
        panel.appendChild(ul);
      } else {
        var emp = document.createElement("div");
        emp.className = "item-sub";
        emp.textContent = emptyMsg;
        panel.appendChild(emp);
      }
      return panel;
    }

    pGrid.appendChild(mkPassivePanel("High-Adoption Skipped", Array.isArray(pd.highAdoptionSkipped) ? pd.highAdoptionSkipped : [], "tone-warning", "None skipped above 30% peer adoption"));
    pGrid.appendChild(mkPassivePanel("Low-Adoption Spent", Array.isArray(pd.lowAdoptionSpent) ? pd.lowAdoptionSpent : [], "tone-info", "No off-meta passive nodes below 15% peer adoption"));
    secPass.appendChild(pGrid);
    root.appendChild(secPass);

    var warnings = Array.isArray(card.warnings) ? card.warnings : [];
    if (warnings.length > 0) {
      var wBox = document.createElement("div");
      wBox.className = "warnings";
      var wUl = document.createElement("ul");
      for (var wI = 0; wI < warnings.length; wI++) {
        var wLi = document.createElement("li");
        wLi.textContent = String(warnings[wI]);
        wUl.appendChild(wLi);
      }
      wBox.appendChild(wUl);
      root.appendChild(wBox);
    }
  }

  function extractCard(msg) {
    if (!msg || typeof msg !== "object" || msg.method !== "ui/notifications/tool-result") return null;
    var p = msg.params && typeof msg.params === "object" ? msg.params : null;
    if (!p) return null;
    var sc = p.structuredContent && typeof p.structuredContent === "object" ? p.structuredContent : null;
    var candidate = (sc && (sc.ui_card || sc.uiCard)) || p.uiCard || p.card || null;
    if (candidate && candidate.schemaVersion === "1.0" && candidate.kind === "peer_diff") return candidate;
    return null;
  }

  window.addEventListener("message", function (event) {
    var data = event && event.data;
    if (typeof data === "string") {
      try { data = JSON.parse(data); } catch (_) { return; }
    }
    var nextCard = extractCard(data);
    if (nextCard) {
      state.card = nextCard;
      render();
    }
  });

  render();
})();
`;

  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeHtml(initialCard.title || "ExileMcp Peer Diff")}</title>
<style>${SHARED_APP_CSS}</style>
</head>
<body>
<main class="card" data-card-kind="peer_diff">
  <div id="card-root">${bodyHtml}</div>
  <div class="footer">
    <span>ExileMcp MCP App</span>
    <span>PoE2 1.0 · poe.ninja Peer Diff</span>
  </div>
</main>
<script>${script}</script>
</body>
</html>`;
}

function renderFilterDiffSectionsHtml(data: FilterDiffCardData | undefined): string {
  if (!data) {
    return `<div class="empty-note">No loot filter audit loaded yet. Run <code>poe2_filter_audit</code> to check hidden valuables, juiced-map clutter, and generate a copyable <code>.filter</code> override patch.</div>`;
  }

  const hiddenTableHtml =
    data.hiddenValuables.length > 0
      ? `<div class="table-wrap">
  <table class="data-table">
    <thead>
      <tr>
        <th>Hidden Valuable</th>
        <th>Category</th>
        <th>Rule Line</th>
        <th>Why It Matters</th>
      </tr>
    </thead>
    <tbody>
${data.hiddenValuables
  .map(
    (h) => `<tr class="alert-row">
  <td class="item-title">${escapeHtml(h.item)}</td>
  <td><span class="badge tone-critical">${escapeHtml(h.category)}</span></td>
  <td>${h.matchedRuleLine !== null ? `Line ${escapeHtml(String(h.matchedRuleLine))}` : "—"}</td>
  <td>${escapeHtml(h.reason)}</td>
</tr>`,
  )
  .join("\n")}
    </tbody>
  </table>
</div>`
      : `<div class="empty-note" style="color: var(--positive); border-color: rgba(74, 222, 128, 0.35);">Zero high-value items are hidden by this filter.</div>`;

  const clutterHtml =
    data.clutterWarnings.length > 0
      ? `<div class="table-wrap">
  <table class="data-table">
    <thead>
      <tr>
        <th>Clutter Item</th>
        <th>Rule Line</th>
        <th>Suggested Tightening</th>
      </tr>
    </thead>
    <tbody>
${data.clutterWarnings
  .map(
    (c) => `<tr>
  <td class="item-title">${escapeHtml(c.item)}</td>
  <td>${c.matchedRuleLine !== null ? `Line ${escapeHtml(String(c.matchedRuleLine))}` : "Fallback"}</td>
  <td>${escapeHtml(c.suggestion)}</td>
</tr>`,
  )
  .join("\n")}
    </tbody>
  </table>
</div>`
      : `<div class="empty-note">No juiced-map clutter warnings for ${escapeHtml(data.strictness)} strictness.</div>`;

  const patchHtml = data.suggestedPatch
    ? `<div class="patch-box">
  <div class="patch-head">
    <span>Recommended .filter Override Patch (Paste at Top of Filter)</span>
    <button type="button" class="btn" data-copy="${escapeHtml(data.suggestedPatch)}">Copy .filter Patch</button>
  </div>
  <pre class="code-patch">${escapeHtml(data.suggestedPatch)}</pre>
</div>`
    : `<div class="empty-note">No .filter override patch needed.</div>`;

  return `<div class="section-title">Hidden Valuables Alert Table</div>
${hiddenTableHtml}
<div class="section-title">Juiced-Map Clutter Warnings</div>
${clutterHtml}
<div class="section-title">.filter Override Patch</div>
${patchHtml}`;
}

export function renderFilterDiffCardAppHtml(card?: ExileMcpUiCard): string {
  const initialCard: ExileMcpUiCard = card ?? {
    schemaVersion: "1.0",
    kind: "filter_diff",
    title: "ExileMcp Loot Filter Audit",
    subtitle: "Waiting for poe2_filter_audit tool result…",
    badges: [{ label: "Filter Audit", tone: "gold" }],
    stats: [
      { label: "Audit Verdict", value: "—", tone: "info" },
      { label: "Hidden Valuables", value: "—", tone: "critical" },
      { label: "Clutter Warnings", value: "—", tone: "warning" },
      { label: "Filter Blocks", value: "—", tone: "info" },
    ],
    resourceUri: "exile-mcp://ui/filter-diff-card",
  };

  const bodyHtml = `${renderCardHeaderAndStatsHtml(initialCard)}${renderFilterDiffSectionsHtml(initialCard.filterDiff)}`;
  const initialDataJson = safeJsonForScript(initialCard);

  const script = `
(function () {
  var state = {
    card: ${initialDataJson}
  };

  function toneCls(tone) {
    if (tone === "gold" || tone === "positive" || tone === "warning" || tone === "critical") return "tone-" + tone;
    return "tone-info";
  }

  function wireCopyButtons(root) {
    var btns = root.querySelectorAll("button[data-copy]");
    for (var i = 0; i < btns.length; i++) {
      btns[i].addEventListener("click", function (ev) {
        var btn = ev.currentTarget;
        var val = btn.getAttribute("data-copy") || "";
        if (navigator.clipboard && navigator.clipboard.writeText) {
          navigator.clipboard.writeText(val).then(function () {
            var prev = btn.textContent;
            btn.textContent = "Copied";
            setTimeout(function () { btn.textContent = prev; }, 1200);
          }).catch(function () {});
        }
      });
    }
  }

  function render() {
    var root = document.getElementById("card-root");
    var card = state.card;
    if (!root || !card || typeof card !== "object") return;
    while (root.firstChild) root.removeChild(root.firstChild);

    var header = document.createElement("div");
    header.className = "header";
    var tWrap = document.createElement("div");
    var h1 = document.createElement("h1");
    h1.className = "title";
    h1.textContent = String(card.title || "ExileMcp Loot Filter Audit");
    tWrap.appendChild(h1);
    if (card.subtitle) {
      var sub = document.createElement("p");
      sub.className = "subtitle";
      sub.textContent = String(card.subtitle);
      tWrap.appendChild(sub);
    }
    header.appendChild(tWrap);

    var badgesEl = document.createElement("div");
    badgesEl.className = "badges";
    var badges = Array.isArray(card.badges) ? card.badges : [];
    for (var i = 0; i < badges.length; i++) {
      var b = badges[i];
      if (!b || typeof b !== "object") continue;
      var sp = document.createElement("span");
      sp.className = "badge " + toneCls(b.tone);
      sp.textContent = String(b.label || "");
      badgesEl.appendChild(sp);
    }
    header.appendChild(badgesEl);
    root.appendChild(header);

    var statsEl = document.createElement("div");
    statsEl.className = "stats";
    var stats = Array.isArray(card.stats) ? card.stats : [];
    for (var sIdx = 0; sIdx < stats.length; sIdx++) {
      var st = stats[sIdx];
      if (!st || typeof st !== "object") continue;
      var box = document.createElement("div");
      box.className = "stat";
      var lbl = document.createElement("div");
      lbl.className = "stat-label";
      lbl.textContent = String(st.label || "");
      var val = document.createElement("div");
      val.className = "stat-value " + (st.tone ? toneCls(st.tone) : "");
      val.textContent = String(st.value || "");
      box.appendChild(lbl);
      box.appendChild(val);
      if (st.hint) {
        var hint = document.createElement("div");
        hint.className = "stat-hint";
        hint.textContent = String(st.hint);
        box.appendChild(hint);
      }
      statsEl.appendChild(box);
    }
    root.appendChild(statsEl);

    var fd = card.filterDiff && typeof card.filterDiff === "object" ? card.filterDiff : null;
    if (!fd) {
      var empty = document.createElement("div");
      empty.className = "empty-note";
      empty.textContent = "No loot filter audit loaded yet. Run poe2_filter_audit to inspect hidden valuables and copy the .filter override patch.";
      root.appendChild(empty);
      return;
    }

    var hTitle = document.createElement("div");
    hTitle.className = "section-title";
    hTitle.textContent = "Hidden Valuables Alert Table";
    root.appendChild(hTitle);

    var hidden = Array.isArray(fd.hiddenValuables) ? fd.hiddenValuables : [];
    if (hidden.length > 0) {
      var hWrap = document.createElement("div");
      hWrap.className = "table-wrap";
      var hTable = document.createElement("table");
      hTable.className = "data-table";
      var hHead = document.createElement("thead");
      var hTr = document.createElement("tr");
      var hCols = ["Hidden Valuable", "Category", "Rule Line", "Why It Matters"];
      for (var hc = 0; hc < hCols.length; hc++) {
        var th = document.createElement("th");
        th.textContent = hCols[hc];
        hTr.appendChild(th);
      }
      hHead.appendChild(hTr);
      hTable.appendChild(hHead);
      var hBody = document.createElement("tbody");
      for (var hi = 0; hi < hidden.length; hi++) {
        var row = hidden[hi];
        var tr = document.createElement("tr");
        tr.className = "alert-row";
        var td1 = document.createElement("td");
        td1.className = "item-title";
        td1.textContent = String(row.item || "");
        var td2 = document.createElement("td");
        var catB = document.createElement("span");
        catB.className = "badge tone-critical";
        catB.textContent = String(row.category || "valuable");
        td2.appendChild(catB);
        var td3 = document.createElement("td");
        td3.textContent = row.matchedRuleLine != null ? "Line " + String(row.matchedRuleLine) : "—";
        var td4 = document.createElement("td");
        td4.textContent = String(row.reason || "");
        tr.appendChild(td1);
        tr.appendChild(td2);
        tr.appendChild(td3);
        tr.appendChild(td4);
        hBody.appendChild(tr);
      }
      hTable.appendChild(hBody);
      hWrap.appendChild(hTable);
      root.appendChild(hWrap);
    } else {
      var hOk = document.createElement("div");
      hOk.className = "empty-note";
      hOk.style.color = "var(--positive)";
      hOk.textContent = "Zero high-value items are hidden by this filter.";
      root.appendChild(hOk);
    }

    var cTitle = document.createElement("div");
    cTitle.className = "section-title";
    cTitle.textContent = "Juiced-Map Clutter Warnings";
    root.appendChild(cTitle);

    var clutter = Array.isArray(fd.clutterWarnings) ? fd.clutterWarnings : [];
    if (clutter.length > 0) {
      var cWrap = document.createElement("div");
      cWrap.className = "table-wrap";
      var cTable = document.createElement("table");
      cTable.className = "data-table";
      var cHead = document.createElement("thead");
      var cTr = document.createElement("tr");
      var cCols = ["Clutter Item", "Rule Line", "Suggested Tightening"];
      for (var cc = 0; cc < cCols.length; cc++) {
        var cth = document.createElement("th");
        cth.textContent = cCols[cc];
        cTr.appendChild(cth);
      }
      cHead.appendChild(cTr);
      cTable.appendChild(cHead);
      var cBody = document.createElement("tbody");
      for (var ci = 0; ci < clutter.length; ci++) {
        var cw = clutter[ci];
        var ctr = document.createElement("tr");
        var ctd1 = document.createElement("td");
        ctd1.className = "item-title";
        ctd1.textContent = String(cw.item || "");
        var ctd2 = document.createElement("td");
        ctd2.textContent = cw.matchedRuleLine != null ? "Line " + String(cw.matchedRuleLine) : "Fallback";
        var ctd3 = document.createElement("td");
        ctd3.textContent = String(cw.suggestion || "");
        ctr.appendChild(ctd1);
        ctr.appendChild(ctd2);
        ctr.appendChild(ctd3);
        cBody.appendChild(ctr);
      }
      cTable.appendChild(cBody);
      cWrap.appendChild(cTable);
      root.appendChild(cWrap);
    } else {
      var cOk = document.createElement("div");
      cOk.className = "empty-note";
      cOk.textContent = "No juiced-map clutter warnings for " + String(fd.strictness || "mapping") + " strictness.";
      root.appendChild(cOk);
    }

    var pTitle = document.createElement("div");
    pTitle.className = "section-title";
    pTitle.textContent = ".filter Override Patch";
    root.appendChild(pTitle);

    if (fd.suggestedPatch) {
      var pBox = document.createElement("div");
      pBox.className = "patch-box";
      var pHead = document.createElement("div");
      pHead.className = "patch-head";
      var pSpan = document.createElement("span");
      pSpan.textContent = "Recommended .filter Override Patch (Paste at Top of Filter)";
      var pBtn = document.createElement("button");
      pBtn.type = "button";
      pBtn.className = "btn";
      pBtn.setAttribute("data-copy", String(fd.suggestedPatch));
      pBtn.textContent = "Copy .filter Patch";
      pHead.appendChild(pSpan);
      pHead.appendChild(pBtn);
      var pre = document.createElement("pre");
      pre.className = "code-patch";
      pre.textContent = String(fd.suggestedPatch);
      pBox.appendChild(pHead);
      pBox.appendChild(pre);
      root.appendChild(pBox);
    } else {
      var pNone = document.createElement("div");
      pNone.className = "empty-note";
      pNone.textContent = "No .filter override patch needed.";
      root.appendChild(pNone);
    }

    wireCopyButtons(root);
  }

  function extractCard(msg) {
    if (!msg || typeof msg !== "object" || msg.method !== "ui/notifications/tool-result") return null;
    var p = msg.params && typeof msg.params === "object" ? msg.params : null;
    if (!p) return null;
    var sc = p.structuredContent && typeof p.structuredContent === "object" ? p.structuredContent : null;
    var candidate = (sc && (sc.ui_card || sc.uiCard)) || p.uiCard || p.card || null;
    if (candidate && candidate.schemaVersion === "1.0" && candidate.kind === "filter_diff") return candidate;
    return null;
  }

  window.addEventListener("message", function (event) {
    var data = event && event.data;
    if (typeof data === "string") {
      try { data = JSON.parse(data); } catch (_) { return; }
    }
    var nextCard = extractCard(data);
    if (nextCard) {
      state.card = nextCard;
      render();
    }
  });

  render();
})();
`;

  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeHtml(initialCard.title || "ExileMcp Loot Filter Audit")}</title>
<style>${SHARED_APP_CSS}</style>
</head>
<body>
<main class="card" data-card-kind="filter_diff">
  <div id="card-root">${bodyHtml}</div>
  <div class="footer">
    <span>ExileMcp MCP App</span>
    <span>PoE2 1.0 · Loot Filter Audit</span>
  </div>
</main>
<script>${script}</script>
</body>
</html>`;
}
