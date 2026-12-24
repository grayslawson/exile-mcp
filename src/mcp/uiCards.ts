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

type PriceStatus = "live_verified" | "thin_market" | "no_live_comps";

const asRecord = (v: unknown): Record<string, unknown> | null =>
  v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : null;
const asString = (v: unknown, fallback = ""): string => (typeof v === "string" ? v.trim() : fallback);
const asNumber = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);
const asBoolean = (v: unknown): boolean | null => (typeof v === "boolean" ? v : null);
const asStringArray = (v: unknown): string[] =>
  Array.isArray(v) ? v.filter((x): x is string => typeof x === "string" && x.trim().length > 0).map((x) => x.trim()) : [];
const asRecordArray = (v: unknown): Record<string, unknown>[] =>
  Array.isArray(v) ? v.map(asRecord).filter((x): x is Record<string, unknown> => x !== null) : [];
const capitalize = (s: string): string => (s ? s.charAt(0).toUpperCase() + s.slice(1) : s);

function normalizePriceStatus(raw: unknown): PriceStatus | undefined {
  const s = asString(raw);
  return s === "live_verified" || s === "thin_market" || s === "no_live_comps" ? s : undefined;
}

function formatNum(n: number | null, digits = 1): string {
  if (n === null) return "n/a";
  const rounded = Math.round(n * 10 ** digits) / 10 ** digits;
  return Number.isInteger(rounded)
    ? rounded.toLocaleString("en-US")
    : rounded.toLocaleString("en-US", { maximumFractionDigits: digits });
}

const formatEx = (n: number | null): string => (n === null ? "n/a" : `${formatNum(n, 1)} ex`);
const formatSignedEx = (n: number | null): string => (n === null ? "n/a" : `${n > 0 ? "+" : ""}${formatNum(n, 1)} ex`);
const formatDiv = (n: number | null): string => (n === null ? "n/a" : `${formatNum(n, 2)} div`);

function formatCompact(n: number | null): string {
  if (n === null) return "n/a";
  const abs = Math.abs(n);
  if (abs >= 1_000_000) return `${(n / 1_000_000).toFixed(2)}M`;
  if (abs >= 10_000) return `${(n / 1_000).toFixed(1)}k`;
  return Math.round(n).toLocaleString("en-US");
}

function parseAdoptionList(raw: unknown, extraKey?: "slot" | "rarity" | "kind", nameFallback?: string): PeerAdoptionItem[] {
  return asRecordArray(raw)
    .map((item): PeerAdoptionItem | null => {
      const name = (nameFallback ? asString(item[nameFallback]) : "") || asString(item.name);
      if (!name) return null;
      const out: PeerAdoptionItem = {
        name,
        count: asNumber(item.count) ?? 0,
        adoptionPct: asNumber(item.adoption_pct) ?? 0,
      };
      if (extraKey) {
        const extra = asString(item[extraKey]);
        if (extra) out[extraKey] = extra;
      }
      const nodeId = asNumber(item.nodeId);
      if (extraKey === "kind" && nodeId !== null) out.nodeId = nodeId;
      return out;
    })
    .filter((x): x is PeerAdoptionItem => x !== null);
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
    { label: solver === "ssp_mdp" ? "SSP MDP" : solver === "heuristic" ? "Heuristic" : "MDP Solver", tone: solver === "ssp_mdp" ? "gold" : "info" },
  ];
  if (sims !== null && sims > 0) badges.push({ label: `${sims.toLocaleString("en-US")} sims`, tone: "info" });

  const quantileParts = [
    p50 !== null ? `p50 ${formatEx(p50)}` : "",
    p80 !== null ? `p80 ${formatEx(p80)}` : "",
    p95 !== null ? `p95 ${formatEx(p95)}` : "",
  ].filter(Boolean);

  const verdictHint =
    verdict === "CRAFT"
      ? "Crafting EV beats trade buy price"
      : verdict === "BUY"
        ? "Buying on trade is cheaper than crafting EV"
        : verdict === "BORDERLINE"
          ? "Close to trade price — watch variance"
          : "Add a trade comp price to compare";

  const stats: UiCardStat[] = [
    { label: "Expected Cost", value: formatEx(expected), hint: buyEx !== null ? `Trade buy comp: ${formatEx(buyEx)}` : "Supply buy_exalted for buy-vs-craft verdict", tone: "gold" },
    { label: "Quantiles (p50 / p80 / p95)", value: quantileParts.length > 0 ? quantileParts.join(" · ") : "n/a", hint: p10 !== null ? `Lucky p10: ${formatEx(p10)}` : "Monte Carlo cost spread" },
    { label: "Bailout Threshold", value: formatEx(bailout), hint: restartEx !== null ? `Fresh base restart: ${formatEx(restartEx)}` : "Stop and reassess if spend crosses this line", tone: "warning" },
    { label: "Buy vs Craft", value: verdict, hint: verdictHint, tone: craftVerdictTone(verdict) },
  ];

  const steps: UiCardStep[] = asRecordArray(payload.steps).map((s, idx) => {
    const recovery = asRecord(s.recovery);
    const hitProb = asNumber(s.hit_prob);
    const costEx = asNumber(s.cost_exalted);
    const detail = [asString(s.notes), hitProb !== null ? `Hit odds: ${(hitProb * 100).toFixed(1)}%` : ""].filter(Boolean).join(" · ") || "Execute crafting step";
    const onHit = asString(recovery?.onHit) || asString(s.onHit) || undefined;
    const onMiss = [asString(recovery?.onMiss) || asString(s.onMiss), asString(recovery?.bailoutNote)].filter(Boolean).join(" — ") || undefined;
    return {
      index: asNumber(s.step) ?? idx + 1,
      title: asString(s.action, `Step ${idx + 1}`),
      detail,
      ...(costEx !== null ? { cost: formatEx(costEx) } : {}),
      ...(onHit ? { onHit } : {}),
      ...(onMiss ? { onMiss } : {}),
    };
  });

  const warnings: string[] = [...asStringArray(payload.warnings), ...asStringArray(payload.provisional_notes)];
  if (/community|provisional|estimate/i.test(provenanceText)) warnings.push(`Provisional weights note: ${provenanceText}`);
  if (verdict === "BUY" && buyEx !== null && expected !== null) {
    warnings.push(`Expected craft cost (${formatEx(expected)}) exceeds market buy (${formatEx(buyEx)}); buying is lower risk.`);
  }

  const actions: UiCardAction[] = [];
  const tradeUrl = sanitizeHttpsUrl(payload.tradeSearchUrl ?? payload.trade_url);
  if (tradeUrl) actions.push({ label: "Check Base Comps on Trade2", kind: "url", value: tradeUrl });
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

function tierBandInfo(band: string): UiCardBadge {
  switch (band.toLowerCase()) {
    case "gg_premium": return { label: "GG Premium", tone: "gold" };
    case "great": return { label: "Great", tone: "positive" };
    case "good": return { label: "Good", tone: "positive" };
    case "above_average": return { label: "Above Average", tone: "info" };
    case "average": return { label: "Average", tone: "info" };
    case "below_average": return { label: "Below Average", tone: "warning" };
    case "vendor": return { label: "Vendor", tone: "critical" };
    default: return { label: band || "Unranked", tone: "info" };
  }
}

export function buildPriceItemCard(payload: Record<string, unknown>): ExileMcpUiCard {
  const item = asRecord(payload.item);
  const itemName = asString(item?.name);
  const baseType = asString(item?.baseType) || asString(payload.resolvedPool);
  const ilvl = asNumber(item?.ilvl);
  const leagueStage = asString(payload.leagueStage);
  const priceStatus = normalizePriceStatus(payload.priceStatus) ?? null;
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
  const subtitleParts = [
    ilvl !== null && ilvl > 0 ? `ilvl ${ilvl}` : "",
    leagueStage ? `stage: ${leagueStage}` : "",
    totalRes !== null && totalRes > 0 ? `${totalRes}% total res` : "",
  ].filter(Boolean);

  const badges: UiCardBadge[] = [];
  if (priceStatus === "no_live_comps") badges.push({ label: "No live comps", tone: "warning" });
  else if (priceStatus === "thin_market") badges.push({ label: "Thin market", tone: "warning" });
  else if (tierBand) badges.push(tierBandInfo(tierBand));
  badges.push({ label: `Confidence: ${confidence}`, tone: confidence === "medium" || confidence === "high" ? "info" : "warning" });

  const pricingMethod = asString(payload.pricingMethod);
  if (priceStatus === "live_verified") badges.push({ label: "Live comps", tone: "positive" });
  else if (pricingMethod && !priceStatus) {
    badges.push({ label: pricingMethod === "live_comps" ? "Live comps" : "Heuristic fallback", tone: pricingMethod === "live_comps" ? "positive" : "warning" });
  }
  if (metaMult !== null && minDiv !== null) {
    badges.push({
      label: `Meta ${metaMult.toFixed(2)}x`,
      tone: metaMult >= 1.2 ? "gold" : metaMult > 1.0 ? "positive" : metaMult < 1.0 ? "warning" : "info",
    });
  }

  const unpricedLabel = priceStatus === "thin_market" ? "Thin market" : priceStatus === "no_live_comps" ? "No live comps" : "n/a";
  const stats: UiCardStat[] = [
    { label: "Estimated Range (ex)", value: minEx !== null && maxEx !== null ? `${formatNum(minEx, 0)}–${formatNum(maxEx, 0)} ex` : unpricedLabel, hint: divRate !== null ? `Rate: ${formatNum(divRate, 0)} ex per div` : undefined, tone: minEx !== null ? "info" : "warning" },
    { label: "Estimated Range (div)", value: minDiv !== null && maxDiv !== null ? `${formatNum(minDiv, 2)}–${formatNum(maxDiv, 2)} div` : unpricedLabel, hint: synergyScore !== null && minDiv !== null ? `Composite score: ${formatNum(synergyScore, 1)}` : undefined, tone: minDiv !== null ? "gold" : "warning" },
    { label: "Recommended Start Price", value: startPrice || unpricedLabel, hint: startPrice ? "List high and walk down gradually if zero comps exist" : "Check Trade2 link directly instead of guessing", tone: startPrice ? "positive" : "warning" },
    { label: "Meta Demand", value: metaMult !== null ? `${metaMult.toFixed(2)}x` : "1.00x", hint: metaBuilds.length > 0 ? metaBuilds.slice(0, 2).join(" · ") : "General market demand", tone: metaMult !== null && metaMult >= 1.2 ? "gold" : "info" },
  ];

  const steps: UiCardStep[] = sellingTips.map((tip, idx) => ({ index: idx + 1, title: `Pricing Tip ${idx + 1}`, detail: tip }));
  const warnings: string[] = [];
  if (caveat) warnings.push(caveat);
  for (const r of metaReasons) if (/niche|slower/i.test(r)) warnings.push(r);
  if (asBoolean(item?.corrupted) === true) warnings.push("Corrupted item cannot be further modified with crafting currency.");

  const actions: UiCardAction[] = [];
  if (tradeUrl) actions.push({ label: "Verify Comps on Trade2", kind: "url", value: tradeUrl });
  if (startPrice) actions.push({ label: "Copy Start Price", kind: "copy", value: startPrice });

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
  const realisticPct = rawDps !== null && rawDps > 0 && dewateredDps !== null ? Math.round((dewateredDps / rawDps) * 100) : null;
  const hasHighFlag = flags.some((f) => asString(f.severity).toLowerCase() === "high");

  const badges: UiCardBadge[] = [
    flags.length === 0
      ? { label: "Clean PoB Config", tone: "positive" }
      : { label: `${flags.length} Inflation Flag${flags.length === 1 ? "" : "s"}`, tone: hasHighFlag ? "critical" : "warning" },
    { label: `${bottlenecks.length} Bottleneck${bottlenecks.length === 1 ? "" : "s"}`, tone: bottlenecks.length === 0 ? "positive" : bottlenecks.length >= 3 ? "warning" : "info" },
  ];

  const stats: UiCardStat[] = [
    { label: "Heuristic Boss Est. DPS", value: formatCompact(dewateredDps), hint: rawDps !== null ? `Raw PoB DPS: ${formatCompact(rawDps)} (config heuristic, not simulated)` : undefined, tone: "gold" },
    { label: "Raw DPS", value: formatCompact(rawDps), hint: mainSkill ? `Main skill: ${mainSkill}` : undefined },
    { label: "Inflation Ratio", value: inflationRatio !== null ? `${inflationRatio.toFixed(2)}x` : "n/a", hint: realisticPct !== null ? `~${realisticPct}% heuristic retention (not PoB-simulated)` : undefined, tone: inflationRatio !== null && inflationRatio > 1.25 ? "critical" : inflationRatio !== null && inflationRatio > 1.05 ? "warning" : "positive" },
    { label: "Effective HP (EHP)", value: formatCompact(ehp), hint: life !== null || es !== null ? `Life ${formatCompact(life)} · ES ${formatCompact(es)}` : undefined, tone: "info" },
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
    const issue = asString(b.issue, "Upgrade bottleneck");
    return {
      index: asNumber(b.rank) ?? idx + 1,
      title: `[${asString(b.category, "upgrade").toUpperCase()}] ${issue}`,
      detail: [asString(b.fix), asString(b.impact)].filter(Boolean).join(" — ") || issue,
    };
  });

  const warnings: string[] = flags.map((f) => {
    const discount = asNumber(f.dps_discount_pct);
    return `${asString(f.flag, "config_flag")}${discount !== null ? ` (-${discount}% DPS)` : ""}: ${asString(f.reason)}`;
  });
  const seenFlags = new Set(flags.map((f) => asString(f.flag)).filter(Boolean));
  for (const note of migrationNotes) {
    const flag = asString(note.flag, "migration_1_0");
    const reason = asString(note.reason);
    if (!reason || seenFlags.has(flag)) continue;
    seenFlags.add(flag);
    warnings.push(`${flag}: ${reason}`);
  }
  if (warnings.length === 0 && verdict && bottlenecks.length > 0) warnings.push(verdict);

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
  return rec === "DISPATCH_OFFLINE" ? "positive" : rec === "RUN_MANUALLY" ? "warning" : rec === "SELL_WAYSTONE" ? "gold" : "info";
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
  const caveat = asString(payload.caveat);
  const provenance = asString(payload.provenance);
  const riskTone: UiBadgeTone = riskTier === "low" ? "positive" : riskTier === "high" ? "critical" : "warning";
  const successPct = successRate !== null ? Math.round(successRate * 100) : null;

  const badges: UiCardBadge[] = [
    { label: rec, tone: commanderRecTone(rec) },
    { label: `Risk: ${riskTier.toUpperCase()}`, tone: riskTone },
  ];
  if (/provisional/i.test(provenance)) badges.push({ label: "Provisional Heuristic", tone: "info" });

  const stats: UiCardStat[] = [
    { label: "Net EV / Map", value: formatSignedEx(netPerMap), hint: returnPerMap !== null ? `Gross return: ${formatEx(returnPerMap)}/map` : undefined, tone: netPerMap !== null && netPerMap > 0 ? "positive" : "critical" },
    { label: "Offline Session EV", value: formatSignedEx(offlineProfit), hint: totalMaps !== null ? `${totalMaps} maps queued${mapsPerCommander !== null ? ` (${mapsPerCommander}/commander)` : ""}` : undefined, tone: offlineProfit !== null && offlineProfit > 0 ? "gold" : "warning" },
    { label: "Offline Success %", value: successPct !== null ? `${successPct}%` : "n/a", hint: riskTier === "high" ? "High wipeout danger on offline run" : "Estimated Commander clear probability", tone: successPct !== null && successPct >= 82 ? "positive" : successPct !== null && successPct >= 62 ? "warning" : "critical" },
  ];

  const steps: UiCardStep[] = tips.map((tip, idx) => ({ index: idx + 1, title: `Commander Tip ${idx + 1}`, detail: tip }));
  const warnings: string[] = [...asStringArray(payload.warnings)];
  if (rec === "RUN_MANUALLY" || riskTier === "high" || (successPct !== null && successPct < 65)) {
    for (const r of rationale) if (!warnings.includes(r)) warnings.push(r);
    if (warnings.length === 0) warnings.push("Lethal Waystone hazards or low Commander readiness detected — pilot manually instead of dispatching offline.");
  } else if (rec === "SELL_WAYSTONE" && rationale.length > 0) {
    warnings.push(rationale[0]!);
  }
  if (caveat && !warnings.includes(caveat)) warnings.push(caveat);
  else if (!caveat && /provisional/i.test(provenance)) {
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
  if (omitted.length > 0) warnings.push(`Omitted ${omitted.length} clause(s) to fit ${maxChars}-char budget: ${omitted.join(", ")}`);

  const steps: UiCardStep[] = clauses.map((c, idx) => {
    const matched = asStringArray(c.matched_mods);
    return {
      index: idx + 1,
      title: `[${asString(c.kind, "clause").toUpperCase()}] ${asString(c.label, `Clause ${idx + 1}`)}`,
      detail: `${asString(c.formatted) || asString(c.pattern)}${matched.length > 0 ? ` (${matched.length} mod${matched.length === 1 ? "" : "s"} matched)` : ""}`,
    };
  });

  return {
    schemaVersion: "1.0",
    kind: "waystone_regex",
    title: `PoE2 ${capitalize(domain)} Regex`,
    subtitle: "Deterministic zero-false-positive search filter",
    badges: [
      fp === 0 ? { label: "0 False Positives Verified", tone: "positive" } : { label: `${fp} False Positives`, tone: "critical" },
      withinLimit ? { label: `${charLen}/${maxChars} chars`, tone: "info" } : { label: `Over Limit (${charLen}/${maxChars})`, tone: "critical" },
    ],
    stats: [
      { label: "Compiled Regex", value: regex || "(empty)", hint: "Paste directly into PoE2 search bar without hand-editing", tone: "gold" },
      { label: "Character Budget", value: `${charLen} / ${maxChars}`, hint: withinLimit ? "Within PoE2 client limit" : "Exceeds client search bar limit", tone: withinLimit ? "positive" : "critical" },
      { label: "Verification", value: `${fp} FP · ${fn} FN`, hint: fp === 0 ? "Zero false positives against mod pool" : "Review matched mods before using", tone: fp === 0 ? "positive" : "critical" },
      { label: "Active Clauses", value: String(clauses.length), hint: omitted.length > 0 ? `${omitted.length} omitted for length` : "All requested clauses included" },
    ],
    ...(steps.length > 0 ? { steps } : {}),
    ...(warnings.length > 0 ? { warnings } : {}),
    actions: regex ? [{ label: "Copy Regex", kind: "copy", value: regex }] : [],
  };
}

export function buildBatchPriceCard(payload: Record<string, unknown>): ExileMcpUiCard {
  const league = asString(payload.league, "Standard");
  const highlightMinDiv = asNumber(payload.highlight_min_div) ?? 1;
  const rawItems = asRecordArray(payload.items);
  const rawHighlights = asRecordArray(payload.highlights);
  const exPerDiv = asNumber(asRecord(payload.rates)?.exaltedPerDivine);
  const truncatedCount = asNumber(payload.truncated_count) ?? 0;
  const rateLimitedCount = asNumber(payload.rate_limited_count) ?? 0;

  const rows: BatchPriceCardRow[] = (rawItems.length > 0 ? rawItems : rawHighlights).map((row, idx) => {
    const baseType = asString(row.baseType, "Unknown Base");
    const pricingMethod: "live_comps" | "heuristic_fallback" =
      asString(row.pricingMethod, "heuristic_fallback") === "live_comps" ? "live_comps" : "heuristic_fallback";
    const priceStatus = normalizePriceStatus(row.priceStatus);
    const estimatedMaxDiv = asNumber(row.estimatedMaxDiv);
    const note = asString(row.note) || undefined;
    return {
      index: asNumber(row.index) ?? idx,
      name: asString(row.name) || baseType,
      baseType,
      rarity: asString(row.rarity, "Rare"),
      pricingMethod,
      ...(priceStatus ? { priceStatus } : {}),
      confidence: asString(row.confidence, "low"),
      tierBand: asString(row.tierBand) || null,
      estimatedMinEx: asNumber(row.estimatedMinEx),
      estimatedMaxEx: asNumber(row.estimatedMaxEx),
      estimatedMinDiv: asNumber(row.estimatedMinDiv),
      estimatedMaxDiv,
      recommendedStartPrice: asString(row.recommendedStartPrice) || null,
      compUrl: sanitizeHttpsUrl(row.compSearchUrl) ?? sanitizeHttpsUrl(row.tradeSearchUrl),
      isHighlight: (priceStatus === undefined || priceStatus === "live_verified") && estimatedMaxDiv !== null && estimatedMaxDiv >= highlightMinDiv,
      rateLimitedSkipped: asBoolean(row.rate_limited_skipped) ?? false,
      ...(note ? { note } : {}),
    };
  });

  const rowRank = (r: BatchPriceCardRow): number =>
    r.rateLimitedSkipped ? 3 : r.priceStatus === "live_verified" || (r.priceStatus === undefined && r.pricingMethod === "live_comps") ? 0 : r.priceStatus === "thin_market" ? 1 : 2;
  rows.sort((a, b) => rowRank(a) - rowRank(b) || (b.estimatedMaxDiv ?? -1) - (a.estimatedMaxDiv ?? -1) || (b.estimatedMaxEx ?? -1) - (a.estimatedMaxEx ?? -1));

  const totalItems = asNumber(payload.total_items) ?? rows.length;
  const pricedLive = asNumber(payload.priced_live) ?? rows.filter((r) => r.pricingMethod === "live_comps").length;
  const heuristicCount = Math.max(0, rows.length - pricedLive);
  const highlightRows = rows.filter((r) => r.isHighlight);
  const highlightCount = rawHighlights.length > 0 ? Math.max(rawHighlights.length, highlightRows.length) : highlightRows.length;
  const topRow = rows[0] ?? null;

  const badges: UiCardBadge[] = [
    { label: `${highlightCount} Highlight${highlightCount === 1 ? "" : "s"} (>= ${formatNum(highlightMinDiv, 2)} div)`, tone: highlightCount > 0 ? "gold" : "info" },
    { label: `${pricedLive} live_comps`, tone: pricedLive > 0 ? "positive" : "info" },
  ];
  if (heuristicCount > 0) badges.push({ label: `${heuristicCount} heuristic_fallback`, tone: "warning" });
  if (rateLimitedCount > 0) badges.push({ label: `${rateLimitedCount} Rate Limited`, tone: "critical" });

  const stats: UiCardStat[] = [
    { label: "Items Priced", value: String(totalItems), hint: truncatedCount > 0 ? `${truncatedCount} truncated by batch cap` : `League: ${league}`, tone: "info" },
    { label: `Highlights (>= ${formatNum(highlightMinDiv, 2)} div)`, value: String(highlightCount), hint: highlightCount > 0 ? "Priority dump-tab hits to list first" : "No items above highlight threshold", tone: highlightCount > 0 ? "gold" : "info" },
    { label: "Pricing Coverage", value: `${pricedLive} live · ${heuristicCount} fallback`, hint: exPerDiv !== null ? `Rate: ${formatNum(exPerDiv, 0)} ex per div` : "Live Trade2 comps + heuristic fallback", tone: pricedLive > 0 ? "positive" : "warning" },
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

  const warnings = [...asStringArray(payload.warnings)];
  if (rateLimitedCount > 0 && !warnings.some((w) => /rate|429/i.test(w))) {
    warnings.push(`${rateLimitedCount} item(s) skipped live Trade2 comps due to rate-limit cooldown and used heuristic fallback.`);
  }

  const actions: UiCardAction[] = [];
  if (topRow?.compUrl) actions.push({ label: "Open Top Comp on Trade2", kind: "url", value: topRow.compUrl });
  if (highlightRows.length > 0) {
    actions.push({
      label: "Copy Highlight Prices",
      kind: "copy",
      value: highlightRows.slice(0, 10).map((r) => `${r.name} (${r.baseType}): ${r.recommendedStartPrice ?? "No live comps"}`).join("\n"),
    });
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
    batchPrice: { league, highlightMinDiv, totalItems, pricedLive, heuristicCount, rateLimitedCount, truncatedCount, exaltedPerDivine: exPerDiv, rows },
  };
}

export function buildPeerDiffCard(payload: Record<string, unknown>): ExileMcpUiCard {
  const comparison = asRecord(payload.comparison) ?? payload;
  const imported = asRecord(payload.imported_character);
  const slug = asString(payload.slug) || null;
  const peers = asNumber(payload.peers) ?? 0;
  const fresh = asBoolean(payload.fresh);
  const ageHours = asNumber(payload.age_hours);
  const dpsSourceMine = asString(asRecord(comparison.dps_source)?.mine) || null;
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
      const percentile = asNumber(s.percentile);
      if (value === null || peerMedian === null || percentile === null) return null;
      return {
        scope: asString(s.scope, "build"),
        stat: asString(s.stat, "stat"),
        label: asString(s.label) || asString(s.stat, "Stat"),
        value,
        peerMedian,
        delta: asNumber(s.delta) ?? value - peerMedian,
        percentile: Math.max(0, Math.min(100, percentile)),
        sampleSize: asNumber(s.sample_size) ?? peers,
      };
    })
    .filter((x): x is PeerStatPercentileBar => x !== null);

  const uniqueGaps = parseAdoptionList(comparison.unique_gaps, "slot");
  const anointObj = asRecord(comparison.anoint_consensus);
  const mineAnoint = asString(anointObj?.mine_anoint) || null;
  const topAnoints = parseAdoptionList(anointObj?.top_anoints, undefined, "anoint");
  const runeConsensus: PeerRuneSlotSummary[] = Object.entries(asRecord(comparison.rune_consensus) ?? {})
    .map(([slot, val]) => {
      const rec = asRecord(val);
      if (!rec) return null;
      const topRunes = parseAdoptionList(rec.top_runes, undefined, "rune");
      return topRunes.length > 0 ? { slot, mineRunes: asStringArray(rec.mine_runes), topRunes } : null;
    })
    .filter((x): x is PeerRuneSlotSummary => x !== null);
  const jewelObj = asRecord(comparison.jewel_adoption);
  const mineJewels = asStringArray(jewelObj?.mine_jewels);
  const topJewels = parseAdoptionList(jewelObj?.top_jewels, "rarity");
  const heatmapObj = asRecord(comparison.passive_heatmap);
  const sampledPassivePeers = asNumber(heatmapObj?.sampled_peers) ?? 0;
  const highAdoptionSkipped = parseAdoptionList(heatmapObj?.high_adoption_skipped, "kind");
  const lowAdoptionSpent = parseAdoptionList(heatmapObj?.low_adoption_spent, "kind");

  const avgPct =
    statPercentiles.length > 0
      ? Math.round(statPercentiles.reduce((acc, s) => acc + s.percentile, 0) / statPercentiles.length)
      : null;

  const badges: UiCardBadge[] = [
    { label: `${peers} Peer${peers === 1 ? "" : "s"}`, tone: peers >= 5 ? "positive" : peers > 0 ? "info" : "warning" },
    { label: fresh === false ? "Stale Snapshot" : "poe.ninja Peer Diff", tone: fresh === false ? "warning" : "gold" },
  ];
  if (dpsSourceMine) badges.push({ label: `DPS: ${dpsSourceMine}`, tone: "info" });

  const stats: UiCardStat[] = [
    { label: "Peers Sampled", value: String(peers), hint: ageHours !== null ? `Snapshot age: ${formatNum(ageHours, 1)}h` : "poe.ninja ladder cohort", tone: peers >= 5 ? "positive" : "info" },
    { label: "Avg Stat Percentile", value: avgPct !== null ? `P${avgPct}` : "n/a", hint: `${statPercentiles.length} tracked stat${statPercentiles.length === 1 ? "" : "s"}`, tone: avgPct === null ? "info" : avgPct >= 65 ? "positive" : avgPct >= 40 ? "gold" : "warning" },
    { label: "Unique Adoption Gaps", value: String(uniqueGaps.length), hint: uniqueGaps[0] ? `Top gap: ${uniqueGaps[0].name} (${formatNum(uniqueGaps[0].adoptionPct, 0)}%)` : "No missing high-adoption uniques", tone: uniqueGaps.length > 0 ? "gold" : "positive" },
    { label: "Passive Heatmap Gaps", value: `${highAdoptionSkipped.length} skipped · ${lowAdoptionSpent.length} off-meta`, hint: sampledPassivePeers > 0 ? `${sampledPassivePeers} peers with passive trees` : "Run compare with PoB2 tree", tone: highAdoptionSkipped.length > 3 ? "warning" : "info" },
  ];

  const steps: UiCardStep[] = [
    ...uniqueGaps.slice(0, 3).map((gap, i) => ({
      index: i + 1,
      title: `Unique Gap: ${gap.name}${gap.slot ? ` (${gap.slot})` : ""}`,
      detail: `Equipped by ${formatNum(gap.adoptionPct, 1)}% of peers (${gap.count}/${peers || gap.count}).`,
    })),
    ...highAdoptionSkipped.slice(0, 3).map((node, i) => ({
      index: Math.min(uniqueGaps.length, 3) + i + 1,
      title: `Skipped Passive: ${node.name}`,
      detail: `${node.kind ? `${capitalize(node.kind)} · ` : ""}Taken by ${formatNum(node.adoptionPct, 1)}% of peers.`,
    })),
  ];

  const warnings: string[] = [];
  const provWarn = asString(asRecord(payload.provenance)?.warning);
  if (provWarn) warnings.push(provWarn);
  if (fresh === false) warnings.push("Meta snapshot is older than its TTL; re-run with refresh: true for latest ladder peers.");

  return {
    schemaVersion: "1.0",
    kind: "peer_diff",
    title: `Peer Diff: ${characterLabel}`,
    subtitle: `PoB2 vs poe.ninja (${peers} peer${peers === 1 ? "" : "s"})${slug ? ` · ${slug}` : ""}`,
    badges,
    stats,
    ...(steps.length > 0 ? { steps } : {}),
    ...(warnings.length > 0 ? { warnings } : {}),
    actions: [
      { label: "Audit Build Bottlenecks", kind: "tool", value: "poe2_pob_audit" },
      { label: "Next Passive Nodes", kind: "tool", value: "poe2_pob_tree_next" },
    ],
    resourceUri: "exile-mcp://ui/peer-diff-card",
    peerDiff: { slug, peers, fresh, ageHours, characterLabel, dpsSourceMine, statPercentiles, uniqueGaps, mineAnoint, topAnoints, runeConsensus, mineJewels, topJewels, sampledPassivePeers, highAdoptionSkipped, lowAdoptionSpent },
  };
}

function filterVerdictInfo(verdict: string): { label: string; tone: UiBadgeTone; normalized: "safe" | "hiding_valuables" | "cluttered" } {
  switch (verdict.toLowerCase()) {
    case "hiding_valuables": return { label: "HIDING VALUABLES", tone: "critical", normalized: "hiding_valuables" };
    case "cluttered": return { label: "CLUTTERED", tone: "warning", normalized: "cluttered" };
    default: return { label: "SAFE", tone: "positive", normalized: "safe" };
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
  if (hiddenValuables.length > 0) badges.push({ label: `${hiddenValuables.length} Hidden Valuable${hiddenValuables.length === 1 ? "" : "s"}`, tone: "critical" });
  if (clutterWarnings.length > 0) badges.push({ label: `${clutterWarnings.length} Clutter Warning${clutterWarnings.length === 1 ? "" : "s"}`, tone: "warning" });

  const stats: UiCardStat[] = [
    {
      label: "Audit Verdict",
      value: verdictMeta.label,
      hint: verdictMeta.normalized === "hiding_valuables" ? "Apply override patch at top of .filter before mapping" : verdictMeta.normalized === "cluttered" ? "Filter shows low-value clutter in juiced maps" : "All checked PoE2 valuables remain visible",
      tone: verdictMeta.tone,
    },
    { label: "Hidden Valuables", value: String(hiddenValuables.length), hint: hiddenValuables.length > 0 ? "High-value drops currently hidden" : "Zero valuables hidden", tone: hiddenValuables.length > 0 ? "critical" : "positive" },
    { label: "Clutter Warnings", value: String(clutterWarnings.length), hint: `Evaluated for ${strictness} strictness`, tone: clutterWarnings.length > 0 ? "warning" : "positive" },
    { label: "Filter Blocks", value: String(totalBlocks), hint: `Show ${showBlocks} · Hide ${hideBlocks} · Minimal ${minimalBlocks}`, tone: "info" },
  ];

  const steps: UiCardStep[] = hiddenValuables.slice(0, 6).map((h, idx) => ({
    index: idx + 1,
    title: `Hidden [${h.category}]: ${h.item}`,
    detail: `${h.reason}${h.matchedRuleLine !== null ? ` (matched rule line ${h.matchedRuleLine})` : ""}`,
  }));
  const warnings = clutterWarnings.map((c) => `${c.item}${c.matchedRuleLine !== null ? ` (line ${c.matchedRuleLine})` : ""}: ${c.suggestion}`);
  const actions: UiCardAction[] = suggestedPatch ? [{ label: "Copy .filter Override Patch", kind: "copy", value: suggestedPatch }] : [];
  const subtitleParts = [`strictness: ${strictness}`, league ?? "", buildLabel ?? ""].filter(Boolean);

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
    filterDiff: { verdict: verdictMeta.normalized, strictness, league, buildLabel, totalBlocks, showBlocks, hideBlocks, minimalBlocks, hiddenValuables, clutterWarnings, suggestedPatch },
  };
}

const TOOL_CARD_BUILDERS: Record<string, (payload: Record<string, unknown>) => ExileMcpUiCard> = {
  poe2_craft_plan: buildCraftPlanCard,
  poe2_price_item: buildPriceItemCard,
  poe2_price_batch: buildBatchPriceCard,
  poe2_meta_snapshot: buildPeerDiffCard,
  poe2_filter_audit: buildFilterDiffCard,
  poe2_pob_audit: buildPobAuditCard,
  poe2_commander_plan: buildCommanderPlanCard,
  poe2_regex: buildWaystoneRegexCard,
};

export function buildToolUiMeta(
  toolName: string,
  payload: Record<string, unknown>,
): { card: ExileMcpUiCard; meta: Record<string, unknown> } | null {
  const builder = TOOL_CARD_BUILDERS[toolName];
  if (!builder) return null;
  const card = builder(payload);
  return { card, meta: { ui: { resourceUri: card.resourceUri, cardKind: card.kind } } };
}

const SHARED_APP_CSS = `
:root{color-scheme:dark;--bg:#0d0f14;--surface:#151923;--surface-2:#1c2230;--border:#2a3142;--text:#eef1f7;--muted:#9aa4b8;--gold:#c9a255;--positive:#4ade80;--warning:#fbbf24;--critical:#f87171;--info:#60a5fa}
*{box-sizing:border-box}
body{margin:0;padding:16px;background:var(--bg);color:var(--text);font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,sans-serif;line-height:1.45}
.card{max-width:760px;margin:0 auto;background:var(--surface);border:1px solid var(--border);border-top:3px solid var(--gold);border-radius:12px;padding:18px 20px;box-shadow:0 12px 32px rgba(0,0,0,.45)}
.header{display:flex;flex-wrap:wrap;justify-content:space-between;align-items:flex-start;gap:10px;margin-bottom:14px}
.title{margin:0;font-size:1.15rem;font-weight:700;color:var(--gold)}
.subtitle{margin:4px 0 0;font-size:.88rem;color:var(--muted)}
.badges{display:flex;flex-wrap:wrap;gap:6px}
.badge{display:inline-block;padding:3px 9px;border-radius:999px;font-size:.74rem;font-weight:600;letter-spacing:.02em;border:1px solid var(--border);background:var(--surface-2)}
.tone-gold{color:var(--gold);border-color:rgba(201,162,85,.45)}
.tone-positive{color:var(--positive);border-color:rgba(74,222,128,.4)}
.tone-warning{color:var(--warning);border-color:rgba(251,191,36,.4)}
.tone-critical{color:var(--critical);border-color:rgba(248,113,113,.45)}
.tone-info{color:var(--info);border-color:rgba(96,165,250,.4)}
.stats{display:grid;grid-template-columns:repeat(auto-fit,minmax(160px,1fr));gap:10px;margin-bottom:14px}
.stat,.step,.bar-row,.panel{background:var(--surface-2);border:1px solid var(--border);border-radius:8px;padding:10px 12px}
.bar-row{padding:8px 11px}
.stat-label{font-size:.72rem;text-transform:uppercase;letter-spacing:.05em;color:var(--muted)}
.stat-value{font-size:1rem;font-weight:700;margin-top:4px;word-break:break-word}
.stat-hint{font-size:.76rem;color:var(--muted);margin-top:3px}
.section-title{font-size:.78rem;text-transform:uppercase;letter-spacing:.06em;color:var(--gold);margin:14px 0 8px}
.steps,.bar-list,.compact-list{list-style:none;padding:0;margin:0;display:flex;flex-direction:column;gap:8px}
.compact-list{gap:6px;font-size:.81rem}
.step-head,.bar-head,.compact-item{display:flex;justify-content:space-between;align-items:baseline;gap:8px}
.step-head{font-weight:600;font-size:.9rem}
.step-cost{color:var(--gold);font-size:.8rem;white-space:nowrap}
.step-detail{font-size:.84rem;color:var(--muted);margin-top:4px}
.recovery{display:flex;flex-wrap:wrap;gap:8px;margin-top:6px;font-size:.78rem}
.on-hit{color:var(--positive)}.on-miss{color:var(--critical)}
.warnings{margin:12px 0 0;padding:10px 12px;border-radius:8px;background:rgba(248,113,113,.09);border:1px solid rgba(248,113,113,.35);color:#fecaca;font-size:.82rem}
.warnings ul{margin:0;padding-left:18px}
.actions,.pill-group{display:flex;flex-wrap:wrap;gap:8px}
.actions{margin-top:14px}.pill-group{gap:6px}
.btn{display:inline-flex;align-items:center;gap:6px;padding:7px 12px;border-radius:7px;border:1px solid rgba(201,162,85,.5);background:rgba(201,162,85,.14);color:var(--gold);font-size:.82rem;font-weight:600;text-decoration:none;cursor:pointer}
.btn:hover{background:rgba(201,162,85,.24)}
.footer{margin-top:12px;font-size:.72rem;color:var(--muted);display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:8px}
.receipt-actions{display:flex;flex-wrap:wrap;gap:6px}
.btn-subtle{padding:4px 9px;border-radius:6px;border:1px solid var(--border);background:var(--surface-2);color:var(--muted);font-size:.73rem;font-weight:600;cursor:pointer}
.btn-subtle:hover{color:var(--gold);border-color:rgba(201,162,85,.5)}
.toolbar{display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:8px;margin:12px 0 8px}
.pill-btn{padding:5px 10px;border-radius:999px;border:1px solid var(--border);background:var(--surface-2);color:var(--muted);font-size:.76rem;font-weight:600;cursor:pointer}
.pill-btn:hover{color:var(--text);border-color:rgba(201,162,85,.55)}
.pill-btn.active{color:var(--gold);border-color:rgba(201,162,85,.7);background:rgba(201,162,85,.14)}
.table-wrap{width:100%;overflow-x:auto;border:1px solid var(--border);border-radius:8px;background:var(--surface-2)}
table.data-table{width:100%;border-collapse:collapse;font-size:.82rem}
table.data-table th,table.data-table td{padding:8px 10px;text-align:left;border-bottom:1px solid var(--border);vertical-align:middle}
table.data-table th{font-size:.72rem;text-transform:uppercase;letter-spacing:.04em;color:var(--muted);background:rgba(13,15,20,.55);white-space:nowrap}
table.data-table th.sortable{cursor:pointer;user-select:none}
table.data-table th.sortable:hover{color:var(--gold)}
table.data-table tr:last-child td{border-bottom:none}
table.data-table tr.highlight-row{background:rgba(201,162,85,.09)}
table.data-table tr.alert-row{background:rgba(248,113,113,.09)}
.item-title{font-weight:600;color:var(--text)}
.item-sub{font-size:.74rem;color:var(--muted)}
.link-inline{color:var(--gold);font-weight:600;text-decoration:none;font-size:.78rem}
.link-inline:hover{text-decoration:underline}
.bar-head{font-size:.82rem;margin-bottom:5px}
.bar-track{height:7px;width:100%;border-radius:999px;background:rgba(13,15,20,.85);overflow:hidden}
.bar-fill{height:100%;border-radius:999px}
.fill-gold{background:var(--gold)}.fill-positive{background:var(--positive)}.fill-warning{background:var(--warning)}.fill-critical{background:var(--critical)}.fill-info{background:var(--info)}
.split-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(260px,1fr));gap:10px}
.panel-title{font-size:.76rem;text-transform:uppercase;letter-spacing:.05em;color:var(--gold);margin:0 0 8px}
.patch-box{margin-top:12px;background:#0b0d12;border:1px solid var(--border);border-radius:8px;overflow:hidden}
.patch-head{display:flex;justify-content:space-between;align-items:center;gap:8px;padding:8px 12px;background:var(--surface-2);border-bottom:1px solid var(--border);font-size:.78rem;font-weight:600;color:var(--gold)}
pre.code-patch{margin:0;padding:12px;overflow-x:auto;font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;font-size:.78rem;line-height:1.45;color:#dbe4f3;white-space:pre}
.empty-note{padding:10px 12px;border-radius:8px;border:1px solid var(--border);background:var(--surface-2);color:var(--muted);font-size:.82rem}
.hidden-panel{display:none}
`;

// Shared strict DOM-only client helpers (textContent only, never innerHTML; https:// URL check only).
const SHARED_CLIENT_JS = `
function isSafeHttps(url){if(typeof url!=="string")return null;try{var u=new URL(url.trim());return u.protocol==="https:"?u.toString():null}catch(_){return null}}
function toneCls(tone){return tone==="gold"||tone==="positive"||tone==="warning"||tone==="critical"?"tone-"+tone:"tone-info"}
function toneHex(tone){return tone==="gold"?"#c9a255":tone==="positive"?"#4ade80":tone==="warning"?"#fbbf24":tone==="critical"?"#f87171":"#60a5fa"}
function xmlEsc(s){return String(s==null?"":s).replace(/&/g,"&amp;").replace(/</g,"&lt;").replace(/>/g,"&gt;").replace(/"/g,"&quot;").replace(/'/g,"&#39;")}
function wrapLines(text,maxChars,maxLines){
  var words=String(text||"").replace(/\\s+/g," ").trim().split(" ");
  var lines=[],cur="";
  for(var i=0;i<words.length;i++){
    var w=words[i];if(!w)continue;
    if(!cur){cur=w.length>maxChars?w.slice(0,maxChars-1)+"…":w;continue}
    if(cur.length+1+w.length<=maxChars){cur+=" "+w}
    else{lines.push(cur);if(lines.length>=maxLines){lines[maxLines-1]=lines[maxLines-1].slice(0,maxChars-1)+"…";return lines}cur=w.length>maxChars?w.slice(0,maxChars-1)+"…":w}
  }
  if(cur&&lines.length<maxLines)lines.push(cur);
  return lines.length?lines:[""];
}
function cardToMarkdown(card){
  if(!card||typeof card!=="object")return "";
  var out=["**"+String(card.title||"exile-mcp")+"**"];
  if(card.subtitle)out.push(String(card.subtitle));
  var badges=Array.isArray(card.badges)?card.badges:[];
  if(badges.length)out.push(badges.map(function(b){return "\`["+String(b.label||"")+"]\`"}).join(" "));
  var stats=Array.isArray(card.stats)?card.stats:[];
  if(stats.length){
    out.push("");
    for(var i=0;i<stats.length;i++){
      var st=stats[i];if(!st)continue;
      out.push("- **"+String(st.label||"")+":** "+String(st.value||"")+(st.hint?" _("+String(st.hint)+")_":""));
    }
  }
  var steps=Array.isArray(card.steps)?card.steps.slice(0,5):[];
  if(steps.length){
    out.push("");
    for(var j=0;j<steps.length;j++){
      var sp=steps[j];if(!sp)continue;
      out.push(String(sp.index!=null?sp.index:j+1)+". **"+String(sp.title||"")+"**"+(sp.cost?" ("+String(sp.cost)+")":"")+" — "+String(sp.detail||""));
    }
  }
  var warnings=Array.isArray(card.warnings)?card.warnings.slice(0,4):[];
  if(warnings.length){
    out.push("");
    for(var k=0;k<warnings.length;k++)out.push("> Note: "+String(warnings[k]));
  }
  out.push("");
  out.push("*exile-mcp · https://grayslawson.github.io/exile-mcp*");
  return out.join("\\n");
}
function cardToSvg(card){
  if(!card||typeof card!=="object")return "";
  var W=800,P=28,innerW=W-P*2,y=28;
  var parts=[];
  var titleLines=wrapLines(card.title||"exile-mcp",52,2);
  y+=titleLines.length*28;
  var subLines=card.subtitle?wrapLines(card.subtitle,76,2):[];
  if(subLines.length)y+=subLines.length*18+6;
  var badges=Array.isArray(card.badges)?card.badges.slice(0,5):[];
  var badgesY=y+10;
  if(badges.length)y+=36;
  var stats=Array.isArray(card.stats)?card.stats.slice(0,6):[];
  var statRows=Math.ceil(stats.length/2);
  var statsY=y+18;
  if(statRows>0)y+=18+statRows*84;
  var steps=Array.isArray(card.steps)?card.steps.slice(0,4):[];
  var stepsY=y+16;
  if(steps.length)y+=24+steps.length*38+8;
  var warnings=Array.isArray(card.warnings)?card.warnings.slice(0,3):[];
  var warnY=y+12;
  if(warnings.length)y+=22+warnings.length*22+12;
  var H=Math.max(260,y+44);
  parts.push('<svg xmlns="http://www.w3.org/2000/svg" width="'+W+'" height="'+H+'" viewBox="0 0 '+W+' '+H+'">');
  parts.push('<rect width="'+W+'" height="'+H+'" rx="14" fill="#0d0f14"/>');
  parts.push('<rect x="1" y="1" width="'+(W-2)+'" height="'+(H-2)+'" rx="13" fill="#151923" stroke="#2a3142" stroke-width="1.5"/>');
  parts.push('<rect x="1" y="1" width="'+(W-2)+'" height="4" rx="2" fill="#c9a255"/>');
  var ty=P+24;
  for(var ti=0;ti<titleLines.length;ti++){
    parts.push('<text x="'+P+'" y="'+ty+'" fill="#c9a255" font-family="-apple-system,Segoe UI,Roboto,sans-serif" font-size="22" font-weight="700">'+xmlEsc(titleLines[ti])+'</text>');
    ty+=28;
  }
  for(var si=0;si<subLines.length;si++){
    parts.push('<text x="'+P+'" y="'+(ty-4)+'" fill="#9aa4b8" font-family="-apple-system,Segoe UI,Roboto,sans-serif" font-size="13">'+xmlEsc(subLines[si])+'</text>');
    ty+=18;
  }
  var bx=P;
  for(var bi=0;bi<badges.length;bi++){
    var b=badges[bi],lbl=String(b&&b.label||"");
    var bw=Math.min(220,Math.max(60,lbl.length*7.2+22));
    if(bx+bw>W-P)break;
    var col=toneHex(b&&b.tone);
    parts.push('<rect x="'+bx+'" y="'+badgesY+'" width="'+bw+'" height="24" rx="12" fill="#1c2230" stroke="'+col+'" stroke-opacity="0.55" stroke-width="1"/>');
    parts.push('<text x="'+(bx+bw/2)+'" y="'+(badgesY+16)+'" text-anchor="middle" fill="'+col+'" font-family="-apple-system,Segoe UI,Roboto,sans-serif" font-size="11" font-weight="600">'+xmlEsc(lbl.slice(0,28))+'</text>');
    bx+=bw+8;
  }
  var gap=12,tileW=(innerW-gap)/2,tileH=72;
  for(var st=0;st<stats.length;st++){
    var item=stats[st];if(!item)continue;
    var r=Math.floor(st/2),c=st%2;
    var tx=P+c*(tileW+gap),tty=statsY+r*(tileH+gap);
    parts.push('<rect x="'+tx+'" y="'+tty+'" width="'+tileW+'" height="'+tileH+'" rx="8" fill="#1c2230" stroke="#2a3142" stroke-width="1"/>');
    parts.push('<text x="'+(tx+14)+'" y="'+(tty+22)+'" fill="#9aa4b8" font-family="-apple-system,Segoe UI,Roboto,sans-serif" font-size="10.5" font-weight="600">'+xmlEsc(String(item.label||"").toUpperCase().slice(0,38))+'</text>');
    parts.push('<text x="'+(tx+14)+'" y="'+(tty+46)+'" fill="'+(item.tone?toneHex(item.tone):"#eef1f7")+'" font-family="-apple-system,Segoe UI,Roboto,sans-serif" font-size="17" font-weight="700">'+xmlEsc(String(item.value||"").slice(0,34))+'</text>');
    if(item.hint)parts.push('<text x="'+(tx+14)+'" y="'+(tty+62)+'" fill="#9aa4b8" font-family="-apple-system,Segoe UI,Roboto,sans-serif" font-size="10.5">'+xmlEsc(String(item.hint).slice(0,52))+'</text>');
  }
  if(steps.length){
    parts.push('<text x="'+P+'" y="'+(stepsY+14)+'" fill="#c9a255" font-family="-apple-system,Segoe UI,Roboto,sans-serif" font-size="11" font-weight="700">KEY DETAILS</text>');
    var sy=stepsY+24;
    for(var j=0;j<steps.length;j++){
      var sp=steps[j];if(!sp)continue;
      parts.push('<rect x="'+P+'" y="'+sy+'" width="'+innerW+'" height="32" rx="6" fill="#1c2230" stroke="#2a3142" stroke-width="1"/>');
      parts.push('<text x="'+(P+12)+'" y="'+(sy+20)+'" fill="#eef1f7" font-family="-apple-system,Segoe UI,Roboto,sans-serif" font-size="11.5">'+xmlEsc((String(sp.index!=null?sp.index:j+1)+". "+String(sp.title||"")+" — "+String(sp.detail||"")).slice(0,96))+'</text>');
      sy+=38;
    }
  }
  if(warnings.length){
    parts.push('<rect x="'+P+'" y="'+warnY+'" width="'+innerW+'" height="'+(warnings.length*22+16)+'" rx="8" fill="#2a161b" stroke="#f87171" stroke-opacity="0.45" stroke-width="1"/>');
    var wy=warnY+24;
    for(var k=0;k<warnings.length;k++){
      parts.push('<text x="'+(P+14)+'" y="'+wy+'" fill="#fecaca" font-family="-apple-system,Segoe UI,Roboto,sans-serif" font-size="11.5">'+xmlEsc(String(warnings[k]).slice(0,98))+'</text>');
      wy+=22;
    }
  }
  parts.push('<line x1="'+P+'" y1="'+(H-34)+'" x2="'+(W-P)+'" y2="'+(H-34)+'" stroke="#2a3142" stroke-width="1"/>');
  parts.push('<text x="'+P+'" y="'+(H-14)+'" fill="#9aa4b8" font-family="ui-monospace,SFMono-Regular,Consolas,monospace" font-size="11">exile-mcp · grayslawson.github.io/exile-mcp</text>');
  parts.push('<text x="'+(W-P)+'" y="'+(H-14)+'" text-anchor="end" fill="#c9a255" font-family="ui-monospace,SFMono-Regular,Consolas,monospace" font-size="10.5">PoE2 1.0 Proof Receipt</text>');
  parts.push('</svg>');
  return parts.join("");
}
function triggerBlobDownload(blob,filename){
  var url=URL.createObjectURL(blob),a=document.createElement("a");
  a.href=url;a.download=filename;document.body.appendChild(a);a.click();
  setTimeout(function(){document.body.removeChild(a);URL.revokeObjectURL(url)},250);
}
function downloadReceiptCard(card){
  var svg=cardToSvg(card);if(!svg)return;
  var baseName="exile-mcp-"+String(card&&card.kind||"card").replace(/[^a-z0-9_-]/gi,"-");
  var svgBlob=new Blob([svg],{type:"image/svg+xml;charset=utf-8"});
  try{
    var url=URL.createObjectURL(svgBlob),img=new Image();
    img.onload=function(){
      try{
        var scale=2,w=img.naturalWidth||800,h=img.naturalHeight||420;
        var canvas=document.createElement("canvas");
        canvas.width=w*scale;canvas.height=h*scale;
        var ctx=canvas.getContext("2d");
        if(!ctx)throw new Error("no ctx");
        ctx.scale(scale,scale);ctx.drawImage(img,0,0,w,h);
        URL.revokeObjectURL(url);
        if(canvas.toBlob){
          canvas.toBlob(function(png){
            if(png)triggerBlobDownload(png,baseName+".png");
            else triggerBlobDownload(svgBlob,baseName+".svg");
          },"image/png");
        }else{
          triggerBlobDownload(svgBlob,baseName+".svg");
        }
      }catch(_){
        URL.revokeObjectURL(url);
        triggerBlobDownload(svgBlob,baseName+".svg");
      }
    };
    img.onerror=function(){URL.revokeObjectURL(url);triggerBlobDownload(svgBlob,baseName+".svg")};
    img.src=url;
  }catch(_){triggerBlobDownload(svgBlob,baseName+".svg")}
}
var CURRENT_RECEIPT_CARD=null;
function setReceiptCard(card){if(card&&typeof card==="object")CURRENT_RECEIPT_CARD=card}
function wireReceiptButtons(){
  var sumBtn=document.getElementById("btn-copy-summary"),dlBtn=document.getElementById("btn-download-card");
  if(sumBtn&&!sumBtn.getAttribute("data-wired")){
    sumBtn.setAttribute("data-wired","1");
    sumBtn.addEventListener("click",function(){
      if(!CURRENT_RECEIPT_CARD)return;
      var md=cardToMarkdown(CURRENT_RECEIPT_CARD);
      if(navigator.clipboard&&navigator.clipboard.writeText){
        navigator.clipboard.writeText(md).then(function(){var prev=sumBtn.textContent;sumBtn.textContent="Copied";setTimeout(function(){sumBtn.textContent=prev},1200)}).catch(function(){});
      }
    });
  }
  if(dlBtn&&!dlBtn.getAttribute("data-wired")){
    dlBtn.setAttribute("data-wired","1");
    dlBtn.addEventListener("click",function(){if(CURRENT_RECEIPT_CARD)downloadReceiptCard(CURRENT_RECEIPT_CARD)});
  }
}
function el(tag,cls,text){var n=document.createElement(tag);if(cls)n.className=cls;if(text!==undefined)n.textContent=text;return n}
function wireCopyButtons(root){
  var btns=root.querySelectorAll("button[data-copy]");
  for(var i=0;i<btns.length;i++){
    btns[i].addEventListener("click",function(ev){
      var btn=ev.currentTarget,val=btn.getAttribute("data-copy")||"";
      if(navigator.clipboard&&navigator.clipboard.writeText){
        navigator.clipboard.writeText(val).then(function(){var prev=btn.textContent;btn.textContent="Copied";setTimeout(function(){btn.textContent=prev},1200)}).catch(function(){});
      }
    });
  }
}
function renderHeaderAndStats(root,card,fallbackTitle){
  setReceiptCard(card);
  var header=el("div","header"),tWrap=el("div");
  tWrap.appendChild(el("h1","title",String(card.title||fallbackTitle)));
  if(card.subtitle)tWrap.appendChild(el("p","subtitle",String(card.subtitle)));
  header.appendChild(tWrap);
  var badgesEl=el("div","badges"),badges=Array.isArray(card.badges)?card.badges:[];
  for(var i=0;i<badges.length;i++){
    var b=badges[i];if(!b||typeof b!=="object")continue;
    badgesEl.appendChild(el("span","badge "+toneCls(b.tone),String(b.label||"")));
  }
  header.appendChild(badgesEl);root.appendChild(header);
  var statsEl=el("div","stats"),stats=Array.isArray(card.stats)?card.stats:[];
  for(var s=0;s<stats.length;s++){
    var st=stats[s];if(!st||typeof st!=="object")continue;
    var box=el("div","stat");
    box.appendChild(el("div","stat-label",String(st.label||"")));
    box.appendChild(el("div","stat-value "+(st.tone?toneCls(st.tone):""),String(st.value||"")));
    if(st.hint)box.appendChild(el("div","stat-hint",String(st.hint)));
    statsEl.appendChild(box);
  }
  root.appendChild(statsEl);
}
function renderWarnings(root,card){
  var warnings=Array.isArray(card.warnings)?card.warnings:[];
  if(!warnings.length)return;
  var wBox=el("div","warnings"),ul=el("ul");
  for(var i=0;i<warnings.length;i++)ul.appendChild(el("li","",String(warnings[i])));
  wBox.appendChild(ul);root.appendChild(wBox);
}
function renderActions(root,card,allowToolBadge){
  var actions=Array.isArray(card.actions)?card.actions:[];
  if(!actions.length)return;
  var row=el("div","actions");
  for(var i=0;i<actions.length;i++){
    var act=actions[i];if(!act||typeof act!=="object")continue;
    if(act.kind==="url"){
      var safe=isSafeHttps(act.value);if(!safe)continue;
      var a=el("a","btn",String(act.label||"Open Link"));
      a.href=safe;a.target="_blank";a.rel="noopener noreferrer";row.appendChild(a);
    }else if(act.kind==="copy"){
      var btn=el("button","btn",String(act.label||"Copy"));
      btn.type="button";btn.setAttribute("data-copy",String(act.value||""));row.appendChild(btn);
    }else if(allowToolBadge){
      row.appendChild(el("span","badge tone-info",String(act.label||"Tool")+": "+String(act.value||"")));
    }
  }
  if(row.childNodes.length>0)root.appendChild(row);
}
function listenToolResult(extract){
  window.addEventListener("message",function(event){
    var data=event&&event.data;
    if(typeof data==="string"){try{data=JSON.parse(data)}catch(_){return}}
    if(!data||typeof data!=="object"||data.method!=="ui/notifications/tool-result")return;
    var p=data.params&&typeof data.params==="object"?data.params:null;if(!p)return;
    var sc=p.structuredContent&&typeof p.structuredContent==="object"?p.structuredContent:null;
    extract(p,sc);
  });
}
function renderSimpleTable(headers,rows){
  var wrap=el("div","table-wrap"),table=el("table","data-table"),thead=el("thead"),htr=el("tr");
  for(var i=0;i<headers.length;i++)htr.appendChild(el("th","",headers[i]));
  thead.appendChild(htr);table.appendChild(thead);
  var tbody=el("tbody");
  for(var r=0;r<rows.length;r++)tbody.appendChild(rows[r]);
  table.appendChild(tbody);wrap.appendChild(table);return wrap;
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
  return tone === "gold" || tone === "positive" || tone === "warning" || tone === "critical" ? `tone-${tone}` : "tone-info";
}

function renderBadge(label: string, tone: UiBadgeTone = "info"): string {
  return `<span class="badge ${toneClass(tone)}">${escapeHtml(label)}</span>`;
}

function renderStatTile(st: UiCardStat): string {
  return `<div class="stat">
  <div class="stat-label">${escapeHtml(st.label)}</div>
  <div class="stat-value ${st.tone ? toneClass(st.tone) : ""}">${escapeHtml(st.value)}</div>
  ${st.hint ? `<div class="stat-hint">${escapeHtml(st.hint)}</div>` : ""}
</div>`;
}

function renderKeyValueRow(label: string, opts?: { badge?: string; badgeTone?: UiBadgeTone; sub?: string; strongPrefix?: string }): string {
  const prefix = opts?.strongPrefix ? `<strong>${escapeHtml(opts.strongPrefix)}</strong>: ` : "";
  const sub = opts?.sub ? ` <span class="item-sub">${escapeHtml(opts.sub)}</span>` : "";
  const badge = opts?.badge ? renderBadge(opts.badge, opts.badgeTone) : "";
  return `<li class="compact-item"><span>${prefix}${escapeHtml(label)}${sub}</span>${badge}</li>`;
}

function renderNoticeBox(text: string, opts?: { kind?: "empty" | "positive" | "warnings"; items?: string[]; htmlContent?: string }): string {
  if (opts?.kind === "warnings") {
    const items = opts.items ?? [text];
    if (items.length === 0) return "";
    return `<div class="warnings"><ul>${items.map((w) => `<li>${escapeHtml(w)}</li>`).join("")}</ul></div>`;
  }
  const style = opts?.kind === "positive" ? ` style="color: var(--positive); border-color: rgba(74, 222, 128, 0.35);"` : "";
  return `<div class="empty-note"${style}>${opts?.htmlContent ?? escapeHtml(text)}</div>`;
}

function renderTable(opts: {
  headers: ReadonlyArray<string | { label: string; sortKey: string }>;
  rows: ReadonlyArray<{ cells: ReadonlyArray<string>; className?: string; attrs?: string }>;
  tbodyId?: string;
}): string {
  const headHtml = opts.headers
    .map((h) => (typeof h === "string" ? `<th>${escapeHtml(h)}</th>` : `<th class="sortable" data-sort="${escapeHtml(h.sortKey)}">${escapeHtml(h.label)}</th>`))
    .join("\n        ");
  const bodyHtml = opts.rows
    .map((r) => {
      const cls = r.className ? ` class="${escapeHtml(r.className)}"` : "";
      const attrs = r.attrs ? ` ${r.attrs}` : "";
      return `<tr${cls}${attrs}>\n  ${r.cells.map((c) => `<td>${c}</td>`).join("\n  ")}\n</tr>`;
    })
    .join("\n");
  return `<div class="table-wrap">
  <table class="data-table">
    <thead>
      <tr>
        ${headHtml}
      </tr>
    </thead>
    <tbody${opts.tbodyId ? ` id="${escapeHtml(opts.tbodyId)}"` : ""}>
${bodyHtml}
    </tbody>
  </table>
</div>`;
}

function renderCardHeaderAndStatsHtml(card: ExileMcpUiCard): string {
  const badgesHtml = card.badges.map((b) => renderBadge(b.label, b.tone)).join("");
  const statsHtml = card.stats.map(renderStatTile).join("");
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
  const warningsHtml = card.warnings?.length ? renderNoticeBox("", { kind: "warnings", items: card.warnings }) : "";
  const actionsHtml = card.actions?.length
    ? `<div class="actions">${card.actions
        .map((a) => {
          if (a.kind === "url") {
            const safe = sanitizeHttpsUrl(a.value);
            return safe ? `<a class="btn" href="${escapeHtml(safe)}" target="_blank" rel="noopener noreferrer">${escapeHtml(a.label)}</a>` : "";
          }
          if (a.kind === "copy") {
            return `<button type="button" class="btn" data-copy="${escapeHtml(a.value)}">${escapeHtml(a.label)}</button>`;
          }
          return renderBadge(`${a.label}: ${a.value}`, "info");
        })
        .filter(Boolean)
        .join("")}</div>`
    : "";
  return `${warningsHtml}${actionsHtml}`;
}

function toneHex(tone?: UiBadgeTone): string {
  switch (tone) {
    case "gold":
      return "#c9a255";
    case "positive":
      return "#4ade80";
    case "warning":
      return "#fbbf24";
    case "critical":
      return "#f87171";
    default:
      return "#60a5fa";
  }
}

function wrapSvgText(text: string, maxChars: number, maxLines: number): string[] {
  const words = String(text || "").replace(/\s+/g, " ").trim().split(" ");
  const lines: string[] = [];
  let cur = "";
  for (const w of words) {
    if (!w) continue;
    if (!cur) {
      cur = w.length > maxChars ? `${w.slice(0, maxChars - 1)}…` : w;
      continue;
    }
    if (cur.length + 1 + w.length <= maxChars) {
      cur += ` ${w}`;
    } else {
      lines.push(cur);
      if (lines.length >= maxLines) {
        lines[maxLines - 1] = `${lines[maxLines - 1]!.slice(0, maxChars - 1)}…`;
        return lines;
      }
      cur = w.length > maxChars ? `${w.slice(0, maxChars - 1)}…` : w;
    }
  }
  if (cur && lines.length < maxLines) lines.push(cur);
  return lines.length > 0 ? lines : [""];
}

/**
 * Formats an ExileMcpUiCard into a clean, shareable Reddit/Discord Markdown summary.
 */
export function formatUiCardMarkdown(card: ExileMcpUiCard): string {
  const out: string[] = [`**${card.title}**`];
  if (card.subtitle) out.push(card.subtitle);
  if (card.badges.length > 0) {
    out.push(card.badges.map((b) => `\`[${b.label}]\``).join(" "));
  }
  if (card.stats.length > 0) {
    out.push("");
    for (const st of card.stats) {
      out.push(`- **${st.label}:** ${st.value}${st.hint ? ` _(${st.hint})_` : ""}`);
    }
  }
  if (card.steps && card.steps.length > 0) {
    out.push("");
    for (const s of card.steps.slice(0, 5)) {
      const recovery = [s.onHit ? `hit: ${s.onHit}` : "", s.onMiss ? `miss: ${s.onMiss}` : ""].filter(Boolean).join(" · ");
      out.push(`${s.index}. **${s.title}**${s.cost ? ` (${s.cost})` : ""} — ${s.detail}${recovery ? ` [${recovery}]` : ""}`);
    }
  }
  if (card.warnings && card.warnings.length > 0) {
    out.push("");
    for (const w of card.warnings.slice(0, 4)) {
      out.push(`> Note: ${w}`);
    }
  }
  out.push("");
  out.push("*exile-mcp · https://grayslawson.github.io/exile-mcp*");
  return out.join("\n");
}

/**
 * Renders a pure-TS, zero-dependency dark-gold SVG proof receipt card.
 * All dynamic text and attributes are strictly XML-escaped via `escapeHtml`.
 */
export function renderUiCardSvg(card: ExileMcpUiCard): string {
  const width = 800;
  const pad = 28;
  const innerW = width - pad * 2;
  let y = pad;

  const titleLines = wrapSvgText(card.title, 52, 2);
  y += titleLines.length * 28;
  const subLines = card.subtitle ? wrapSvgText(card.subtitle, 76, 2) : [];
  if (subLines.length > 0) y += subLines.length * 18 + 6;

  const badges = card.badges.slice(0, 5);
  const badgesY = y + 10;
  if (badges.length > 0) y += 36;

  const stats = card.stats.slice(0, 6);
  const statRows = Math.ceil(stats.length / 2);
  const statsY = y + 18;
  if (statRows > 0) y += 18 + statRows * 84;

  const steps = (card.steps ?? []).slice(0, 4);
  const stepsY = y + 16;
  if (steps.length > 0) y += 24 + steps.length * 38 + 8;

  const warnings = (card.warnings ?? []).slice(0, 3);
  const warnY = y + 12;
  if (warnings.length > 0) y += 22 + warnings.length * 22 + 12;

  const height = Math.max(260, y + 44);
  const parts: string[] = [
    `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">`,
    `<rect width="${width}" height="${height}" rx="14" fill="#0d0f14"/>`,
    `<rect x="1" y="1" width="${width - 2}" height="${height - 2}" rx="13" fill="#151923" stroke="#2a3142" stroke-width="1.5"/>`,
    `<rect x="1" y="1" width="${width - 2}" height="4" rx="2" fill="#c9a255"/>`,
  ];

  let ty = pad + 24;
  for (const line of titleLines) {
    parts.push(`<text x="${pad}" y="${ty}" fill="#c9a255" font-family="-apple-system,Segoe UI,Roboto,sans-serif" font-size="22" font-weight="700">${escapeHtml(line)}</text>`);
    ty += 28;
  }
  for (const line of subLines) {
    parts.push(`<text x="${pad}" y="${ty - 4}" fill="#9aa4b8" font-family="-apple-system,Segoe UI,Roboto,sans-serif" font-size="13">${escapeHtml(line)}</text>`);
    ty += 18;
  }

  let bx = pad;
  for (const b of badges) {
    const label = b.label.slice(0, 28);
    const bw = Math.min(220, Math.max(60, Math.round(label.length * 7.2 + 22)));
    if (bx + bw > width - pad) break;
    const col = toneHex(b.tone);
    parts.push(`<rect x="${bx}" y="${badgesY}" width="${bw}" height="24" rx="12" fill="#1c2230" stroke="${col}" stroke-opacity="0.55" stroke-width="1"/>`);
    parts.push(`<text x="${bx + bw / 2}" y="${badgesY + 16}" text-anchor="middle" fill="${col}" font-family="-apple-system,Segoe UI,Roboto,sans-serif" font-size="11" font-weight="600">${escapeHtml(label)}</text>`);
    bx += bw + 8;
  }

  const gap = 12;
  const tileW = (innerW - gap) / 2;
  const tileH = 72;
  stats.forEach((st, idx) => {
    const row = Math.floor(idx / 2);
    const col = idx % 2;
    const tx = pad + col * (tileW + gap);
    const tty = statsY + row * (tileH + gap);
    parts.push(`<rect x="${tx}" y="${tty}" width="${tileW}" height="${tileH}" rx="8" fill="#1c2230" stroke="#2a3142" stroke-width="1"/>`);
    parts.push(`<text x="${tx + 14}" y="${tty + 22}" fill="#9aa4b8" font-family="-apple-system,Segoe UI,Roboto,sans-serif" font-size="10.5" font-weight="600">${escapeHtml(st.label.toUpperCase().slice(0, 38))}</text>`);
    parts.push(`<text x="${tx + 14}" y="${tty + 46}" fill="${st.tone ? toneHex(st.tone) : "#eef1f7"}" font-family="-apple-system,Segoe UI,Roboto,sans-serif" font-size="17" font-weight="700">${escapeHtml(st.value.slice(0, 34))}</text>`);
    if (st.hint) {
      parts.push(`<text x="${tx + 14}" y="${tty + 62}" fill="#9aa4b8" font-family="-apple-system,Segoe UI,Roboto,sans-serif" font-size="10.5">${escapeHtml(st.hint.slice(0, 52))}</text>`);
    }
  });

  if (steps.length > 0) {
    parts.push(`<text x="${pad}" y="${stepsY + 14}" fill="#c9a255" font-family="-apple-system,Segoe UI,Roboto,sans-serif" font-size="11" font-weight="700">KEY DETAILS</text>`);
    let sy = stepsY + 24;
    for (const s of steps) {
      const text = `${s.index}. ${s.title}${s.cost ? ` (${s.cost})` : ""} — ${s.detail}`.slice(0, 96);
      parts.push(`<rect x="${pad}" y="${sy}" width="${innerW}" height="32" rx="6" fill="#1c2230" stroke="#2a3142" stroke-width="1"/>`);
      parts.push(`<text x="${pad + 12}" y="${sy + 20}" fill="#eef1f7" font-family="-apple-system,Segoe UI,Roboto,sans-serif" font-size="11.5">${escapeHtml(text)}</text>`);
      sy += 38;
    }
  }

  if (warnings.length > 0) {
    parts.push(`<rect x="${pad}" y="${warnY}" width="${innerW}" height="${warnings.length * 22 + 16}" rx="8" fill="#2a161b" stroke="#f87171" stroke-opacity="0.45" stroke-width="1"/>`);
    let wy = warnY + 24;
    for (const w of warnings) {
      parts.push(`<text x="${pad + 14}" y="${wy}" fill="#fecaca" font-family="-apple-system,Segoe UI,Roboto,sans-serif" font-size="11.5">${escapeHtml(w.slice(0, 98))}</text>`);
      wy += 22;
    }
  }

  parts.push(`<line x1="${pad}" y1="${height - 34}" x2="${width - pad}" y2="${height - 34}" stroke="#2a3142" stroke-width="1"/>`);
  parts.push(`<text x="${pad}" y="${height - 14}" fill="#9aa4b8" font-family="ui-monospace,SFMono-Regular,Consolas,monospace" font-size="11">exile-mcp · grayslawson.github.io/exile-mcp</text>`);
  parts.push(`<text x="${width - pad}" y="${height - 14}" text-anchor="end" fill="#c9a255" font-family="ui-monospace,SFMono-Regular,Consolas,monospace" font-size="10.5">PoE2 1.0 Proof Receipt</text>`);
  parts.push("</svg>");
  return parts.join("");
}

function sanitizeReceiptCard(card: ExileMcpUiCard): Pick<ExileMcpUiCard, "schemaVersion" | "kind" | "title" | "subtitle" | "badges" | "stats" | "steps" | "warnings"> {
  return {
    schemaVersion: card.schemaVersion,
    kind: card.kind,
    title: card.title,
    ...(card.subtitle ? { subtitle: card.subtitle } : {}),
    badges: card.badges,
    stats: card.stats,
    ...(card.steps ? { steps: card.steps } : {}),
    ...(card.warnings ? { warnings: card.warnings } : {}),
  };
}

function renderCardShell(opts: {
  pageTitle: string;
  cardKind: string;
  footerLabel: string;
  bodyHtml: string;
  script: string;
  initialCard: ExileMcpUiCard;
  extraMainAttrs?: string;
}): string {
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeHtml(opts.pageTitle)}</title>
<style>${SHARED_APP_CSS}</style>
</head>
<body>
<main class="card" data-card-kind="${escapeHtml(opts.cardKind)}"${opts.extraMainAttrs ? ` ${opts.extraMainAttrs}` : ""}>
  <div id="card-root">${opts.bodyHtml}</div>
  <div class="footer">
    <span>exile-mcp · grayslawson.github.io/exile-mcp</span>
    <div class="receipt-actions">
      <button type="button" class="btn-subtle" id="btn-copy-summary">Copy Summary</button>
      <button type="button" class="btn-subtle" id="btn-download-card">Download Card</button>
    </div>
    <span>${escapeHtml(opts.footerLabel)}</span>
  </div>
</main>
<script>(function(){${SHARED_CLIENT_JS}setReceiptCard(${safeJsonForScript(sanitizeReceiptCard(opts.initialCard))});wireReceiptButtons();${opts.script}})();</script>
</body>
</html>`;
}

function renderStepsHtml(card: ExileMcpUiCard, stepHeading: string): string {
  if (!card.steps?.length) return "";
  return `<div class="section-title">${escapeHtml(stepHeading)}</div>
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
</ol>`;
}

function buildMcpAppDocument(opts: {
  pageTitle: string;
  cardKind: "craft_plan" | "price_item";
  stepHeading: string;
  initialCard: ExileMcpUiCard;
}): string {
  const bodyHtml = `${renderCardHeaderAndStatsHtml(opts.initialCard)}${renderStepsHtml(opts.initialCard, opts.stepHeading)}${renderWarningsAndActionsHtml(opts.initialCard)}`;
  const script = `
var STEP_HEADING=${JSON.stringify(opts.stepHeading)},EXPECTED_KIND=${JSON.stringify(opts.cardKind)};
function renderCard(card){
  var root=document.getElementById("card-root");if(!root||!card||typeof card!=="object")return;
  while(root.firstChild)root.removeChild(root.firstChild);
  renderHeaderAndStats(root,card,"ExileMcp");
  var steps=Array.isArray(card.steps)?card.steps:[];
  if(steps.length>0){
    root.appendChild(el("div","section-title",STEP_HEADING));
    var ol=el("ol","steps");
    for(var k=0;k<steps.length;k++){
      var s=steps[k];if(!s||typeof s!=="object")continue;
      var li=el("li","step"),head=el("div","step-head");
      head.appendChild(el("span","",String(s.index!=null?s.index:k+1)+". "+String(s.title||"")));
      if(s.cost)head.appendChild(el("span","step-cost",String(s.cost)));
      li.appendChild(head);li.appendChild(el("div","step-detail",String(s.detail||"")));
      if(s.onHit||s.onMiss){
        var rec=el("div","recovery");
        if(s.onHit)rec.appendChild(el("span","on-hit","On hit: "+String(s.onHit)));
        if(s.onMiss)rec.appendChild(el("span","on-miss","On miss: "+String(s.onMiss)));
        li.appendChild(rec);
      }
      ol.appendChild(li);
    }
    root.appendChild(ol);
  }
  renderWarnings(root,card);renderActions(root,card,true);wireCopyButtons(root);
}
listenToolResult(function(p,sc){
  var c=(sc&&sc.uiCard)||p.uiCard||p.card||sc||null;
  if(c&&c.schemaVersion==="1.0"&&Array.isArray(c.stats)&&(!c.kind||c.kind===EXPECTED_KIND))renderCard(c);
});
wireCopyButtons(document);`;

  return renderCardShell({
    pageTitle: opts.pageTitle,
    cardKind: opts.cardKind,
    footerLabel: "PoE2 1.0 · Zero External Assets",
    bodyHtml,
    script,
    initialCard: opts.initialCard,
    extraMainAttrs: `data-step-heading="${escapeHtml(opts.stepHeading)}"`,
  });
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

function renderBatchPriceTableRowsHtml(data: BatchPriceCardData | undefined): string {
  if (!data || data.rows.length === 0) {
    return renderNoticeBox("", {
      htmlContent: "No batch items loaded yet. Run <code>poe2_price_batch</code> to populate sortable dump-tab prices.",
    });
  }
  const rows = data.rows.map((r) => {
    const safeUrl = sanitizeHttpsUrl(r.compUrl);
    const isLive = r.priceStatus === "live_verified" || (r.priceStatus === undefined && r.pricingMethod === "live_comps");
    const methodBadge = isLive
      ? renderBadge("live_comps", "positive")
      : renderBadge(r.priceStatus === "thin_market" ? "thin_market" : r.priceStatus === "no_live_comps" ? "no_live_comps" : "heuristic_fallback", "warning");
    const hlBadge = r.isHighlight ? ` ${renderBadge("HIGHLIGHT", "gold")}` : "";
    const emptyLabel = r.priceStatus === "thin_market" ? "Thin market" : r.priceStatus === "no_live_comps" ? "No live comps" : "n/a";
    const divRange = r.estimatedMinDiv !== null && r.estimatedMaxDiv !== null ? `${formatNum(r.estimatedMinDiv, 2)}–${formatNum(r.estimatedMaxDiv, 2)} div` : emptyLabel;
    const exRange = r.estimatedMinEx !== null && r.estimatedMaxEx !== null ? `${formatNum(r.estimatedMinEx, 0)}–${formatNum(r.estimatedMaxEx, 0)} ex` : emptyLabel;
    const compCell = safeUrl
      ? `<a class="link-inline" href="${escapeHtml(safeUrl)}" target="_blank" rel="noopener noreferrer">Trade2 Comps</a>`
      : `<span class="item-sub">—</span>`;
    return {
      className: r.isHighlight ? "highlight-row" : undefined,
      attrs: `data-highlight="${r.isHighlight ? "1" : "0"}"`,
      cells: [
        `<div class="item-title">${escapeHtml(r.name)}${hlBadge}</div><div class="item-sub">${escapeHtml(r.baseType)} · ${escapeHtml(r.rarity)}</div>`,
        escapeHtml(divRange),
        escapeHtml(exRange),
        methodBadge,
        escapeHtml(r.confidence),
        escapeHtml(r.recommendedStartPrice ?? emptyLabel),
        compCell,
      ],
    };
  });

  return `<div class="toolbar">
  <div class="section-title" style="margin:0;">Dump-Tab Price Table (Click Column Headers to Sort)</div>
  <div class="pill-group">
    <button type="button" class="pill-btn active" data-filter="all">All Items (${data.rows.length})</button>
    <button type="button" class="pill-btn" data-filter="highlights">Highlights &gt;= ${escapeHtml(formatNum(data.highlightMinDiv, 2))} div</button>
  </div>
</div>
${renderTable({
  tbodyId: "batch-tbody",
  headers: [
    { label: "Item", sortKey: "name" },
    { label: "Value (div)", sortKey: "div" },
    { label: "Value (ex)", sortKey: "ex" },
    { label: "Method", sortKey: "method" },
    { label: "Confidence", sortKey: "confidence" },
    "Start Price",
    "Trade2",
  ],
  rows,
})}`;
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

  const script = `
var state={card:${safeJsonForScript(initialCard)},sortKey:"div",sortDir:"desc",highlightsOnly:false};
function fmtRange(minVal,maxVal,unit,digits){
  if(typeof minVal!=="number"||typeof maxVal!=="number")return "n/a";
  var f=function(n){return digits>0?Number(n.toFixed(digits)).toLocaleString("en-US"):Math.round(n).toLocaleString("en-US")};
  return f(minVal)+"–"+f(maxVal)+" "+unit;
}
function sortRows(rows){
  var key=state.sortKey,dir=state.sortDir==="asc"?1:-1;
  return rows.slice().sort(function(a,b){
    if(key==="name"||key==="method"||key==="confidence"){
      var prop=key==="method"?"pricingMethod":key;
      return String(a[prop]||"").localeCompare(String(b[prop]||""))*dir;
    }
    var numProp=key==="ex"?"estimatedMaxEx":"estimatedMaxDiv";
    return (((a[numProp]!=null?a[numProp]:-1)-(b[numProp]!=null?b[numProp]:-1))*dir);
  });
}
function render(){
  var root=document.getElementById("card-root"),card=state.card;
  if(!root||!card||typeof card!=="object")return;
  while(root.firstChild)root.removeChild(root.firstChild);
  renderHeaderAndStats(root,card,"ExileMcp Batch Price Table");
  var bp=card.batchPrice&&typeof card.batchPrice==="object"?card.batchPrice:null;
  var allRows=bp&&Array.isArray(bp.rows)?bp.rows:[];
  if(!allRows.length){
    root.appendChild(el("div","empty-note","No batch items loaded yet. Run poe2_price_batch to populate sortable dump-tab prices."));
  }else{
    var toolbar=el("div","toolbar"),secTitle=el("div","section-title","Dump-Tab Price Table (Click Column Headers to Sort)");
    secTitle.style.margin="0";toolbar.appendChild(secTitle);
    var pills=el("div","pill-group"),hlRows=allRows.filter(function(r){return Boolean(r&&r.isHighlight)});
    var allBtn=el("button","pill-btn"+(!state.highlightsOnly?" active":""),"All Items ("+allRows.length+")");
    allBtn.type="button";allBtn.addEventListener("click",function(){state.highlightsOnly=false;render()});pills.appendChild(allBtn);
    var minDiv=bp&&typeof bp.highlightMinDiv==="number"?bp.highlightMinDiv:1;
    var hlBtn=el("button","pill-btn"+(state.highlightsOnly?" active":""),"Highlights >= "+minDiv+" div ("+hlRows.length+")");
    hlBtn.type="button";hlBtn.addEventListener("click",function(){state.highlightsOnly=true;render()});pills.appendChild(hlBtn);
    toolbar.appendChild(pills);root.appendChild(toolbar);
    var wrap=el("div","table-wrap"),table=el("table","data-table"),thead=el("thead"),htr=el("tr");
    var cols=[{key:"name",label:"Item",s:1},{key:"div",label:"Value (div)",s:1},{key:"ex",label:"Value (ex)",s:1},{key:"method",label:"Method",s:1},{key:"confidence",label:"Confidence",s:1},{key:"start",label:"Start Price",s:0},{key:"trade",label:"Trade2",s:0}];
    cols.forEach(function(col){
      var th=el("th",col.s?"sortable":"");
      if(col.s){
        th.setAttribute("data-sort",col.key);
        th.textContent=col.label+(state.sortKey===col.key?(state.sortDir==="asc"?" ▲":" ▼"):"");
        th.addEventListener("click",function(){
          if(state.sortKey===col.key)state.sortDir=state.sortDir==="asc"?"desc":"asc";
          else{state.sortKey=col.key;state.sortDir=col.key==="name"?"asc":"desc"}
          render();
        });
      }else th.textContent=col.label;
      htr.appendChild(th);
    });
    thead.appendChild(htr);table.appendChild(thead);
    var tbody=el("tbody"),visible=sortRows(state.highlightsOnly?hlRows:allRows);
    visible.forEach(function(r){
      if(!r||typeof r!=="object")return;
      var tr=el("tr",r.isHighlight?"highlight-row":"");
      var tdItem=el("td"),iTitle=el("div","item-title",String(r.name||r.baseType||"Item"));
      if(r.isHighlight){var hb=el("span","badge tone-gold","HIGHLIGHT");hb.style.marginLeft="6px";iTitle.appendChild(hb)}
      tdItem.appendChild(iTitle);tdItem.appendChild(el("div","item-sub",String(r.baseType||"")+(r.rarity?" · "+String(r.rarity):"")));tr.appendChild(tdItem);
      var emptyLbl=r.priceStatus==="thin_market"?"Thin market":(r.priceStatus==="no_live_comps"?"No live comps":"n/a");
      tr.appendChild(el("td","",(r.estimatedMinDiv!=null&&r.estimatedMaxDiv!=null)?fmtRange(r.estimatedMinDiv,r.estimatedMaxDiv,"div",2):emptyLbl));
      tr.appendChild(el("td","",(r.estimatedMinEx!=null&&r.estimatedMaxEx!=null)?fmtRange(r.estimatedMinEx,r.estimatedMaxEx,"ex",0):emptyLbl));
      var tdM=el("td"),isLive=r.priceStatus==="live_verified"||(!r.priceStatus&&r.pricingMethod==="live_comps");
      tdM.appendChild(el("span","badge "+(isLive?"tone-positive":"tone-warning"),isLive?"live_comps":(r.priceStatus==="thin_market"?"thin_market":(r.priceStatus==="no_live_comps"?"no_live_comps":"heuristic_fallback"))));tr.appendChild(tdM);
      tr.appendChild(el("td","",String(r.confidence||"low")));
      tr.appendChild(el("td","",String(r.recommendedStartPrice||emptyLbl)));
      var tdL=el("td"),safeUrl=isSafeHttps(r.compUrl||r.compSearchUrl||r.tradeSearchUrl);
      if(safeUrl){var a=el("a","link-inline","Trade2 Comps");a.href=safeUrl;a.target="_blank";a.rel="noopener noreferrer";tdL.appendChild(a)}
      else tdL.appendChild(el("span","item-sub","—"));
      tr.appendChild(tdL);tbody.appendChild(tr);
    });
    table.appendChild(tbody);wrap.appendChild(table);root.appendChild(wrap);
  }
  renderWarnings(root,card);renderActions(root,card,false);wireCopyButtons(root);
}
listenToolResult(function(p,sc){
  var c=(sc&&(sc.ui_card||sc.uiCard))||p.uiCard||p.card||sc||null;
  if(!c||typeof c!=="object")return;
  if(c.schemaVersion==="1.0"&&c.kind==="batch_price"){state.card=c;render();return}
  if(Array.isArray(c.items)){
    var minDiv=typeof c.highlight_min_div==="number"?c.highlight_min_div:1;
    var rows=c.items.map(function(r,idx){
      var ps=(r.priceStatus==="live_verified"||r.priceStatus==="thin_market"||r.priceStatus==="no_live_comps")?r.priceStatus:undefined;
      return{index:typeof r.index==="number"?r.index:idx,name:String(r.name||r.baseType||"Item"),baseType:String(r.baseType||""),rarity:String(r.rarity||"Rare"),pricingMethod:r.pricingMethod==="live_comps"?"live_comps":"heuristic_fallback",priceStatus:ps,confidence:String(r.confidence||"low"),tierBand:typeof r.tierBand==="string"?r.tierBand:null,estimatedMinEx:typeof r.estimatedMinEx==="number"?r.estimatedMinEx:null,estimatedMaxEx:typeof r.estimatedMaxEx==="number"?r.estimatedMaxEx:null,estimatedMinDiv:typeof r.estimatedMinDiv==="number"?r.estimatedMinDiv:null,estimatedMaxDiv:typeof r.estimatedMaxDiv==="number"?r.estimatedMaxDiv:null,recommendedStartPrice:typeof r.recommendedStartPrice==="string"?r.recommendedStartPrice:null,compUrl:isSafeHttps(r.compSearchUrl)||isSafeHttps(r.tradeSearchUrl),isHighlight:(!ps||ps==="live_verified")&&typeof r.estimatedMaxDiv==="number"&&r.estimatedMaxDiv>=minDiv};
    });
    state.card={schemaVersion:"1.0",kind:"batch_price",title:"Dump-Tab Batch Price Table ("+String(c.league||"Standard")+")",subtitle:rows.length+" items evaluated",badges:[{label:"Dump-Tab Pricer",tone:"gold"}],stats:[{label:"Items Priced",value:String(rows.length),tone:"info"}],warnings:Array.isArray(c.warnings)?c.warnings:[],batchPrice:{league:String(c.league||"Standard"),highlightMinDiv:minDiv,rows:rows}};
    render();
  }
});
render();`;

  return renderCardShell({
    pageTitle: initialCard.title || "ExileMcp Batch Price Table",
    cardKind: "batch_price",
    footerLabel: "PoE2 1.0 · Dump-Tab Batch Pricer",
    bodyHtml: `${renderCardHeaderAndStatsHtml(initialCard)}${renderBatchPriceTableRowsHtml(initialCard.batchPrice)}${renderWarningsAndActionsHtml(initialCard)}`,
    script,
    initialCard,
  });
}

const pctTone = (p: number): UiBadgeTone => (p >= 75 ? "positive" : p >= 50 ? "info" : p >= 25 ? "warning" : "critical");

function renderBarRow(label: string, subText: string, badgeLabel: string, tone: UiBadgeTone, pctVal: number): string {
  const width = Math.max(0, Math.min(100, Math.round(pctVal)));
  return `<div class="bar-row">
  <div class="bar-head">
    <span><strong>${escapeHtml(label)}</strong>${subText ? ` <span class="item-sub">${escapeHtml(subText)}</span>` : ""}</span>
    ${renderBadge(badgeLabel, tone)}
  </div>
  <div class="bar-track"><div class="bar-fill fill-${tone}" style="width:${width}%"></div></div>
</div>`;
}

function renderPeerDiffSectionsHtml(data: PeerDiffCardData | undefined): string {
  if (!data) {
    return renderNoticeBox("", {
      htmlContent: 'No peer comparison loaded yet. Run <code>poe2_meta_snapshot</code> with <code>action: "compare"</code> to inspect stat percentiles, unique gaps, anoints/runes/jewels, and passive heatmap gaps.',
    });
  }

  const pctBarsHtml = data.statPercentiles.length
    ? `<div class="bar-list">${data.statPercentiles
        .map((s) => {
          const width = Math.max(0, Math.min(100, Math.round(s.percentile)));
          return renderBarRow(
            s.label,
            `(${formatCompact(s.value)} vs median ${formatCompact(s.peerMedian)}, ${s.delta >= 0 ? "+" : ""}${formatCompact(s.delta)})`,
            `P${width}`,
            pctTone(width),
            width,
          );
        })
        .join("")}</div>`
    : renderNoticeBox("No comparable numeric stat percentiles found.");

  const uniqueGapsHtml = data.uniqueGaps.length
    ? `<div class="bar-list">${data.uniqueGaps
        .map((u) => renderBarRow(u.name, u.slot ? `(${u.slot})` : "", `${formatNum(u.adoptionPct, 1)}% (${u.count} peers)`, "gold", u.adoptionPct))
        .join("")}</div>`
    : renderNoticeBox("No high-adoption unique item gaps detected.");

  const listOrEmpty = (items: string[], empty: string) =>
    items.length ? `<ul class="compact-list">${items.join("")}</ul>` : `<div class="item-sub">${escapeHtml(empty)}</div>`;

  const anointsList = listOrEmpty(
    data.topAnoints.map((a) => renderKeyValueRow(a.name, { badge: `${formatNum(a.adoptionPct, 1)}%`, badgeTone: "gold" })),
    "No peer anoint data",
  );
  const runesList = listOrEmpty(
    data.runeConsensus.slice(0, 6).map((slot) =>
      renderKeyValueRow(
        slot.topRunes.slice(0, 2).map((r) => `${r.name} (${formatNum(r.adoptionPct, 0)}%)`).join(", "),
        { strongPrefix: slot.slot },
      ),
    ),
    "No peer rune / soul core consensus",
  );
  const jewelsList = listOrEmpty(
    data.topJewels.slice(0, 6).map((j) =>
      renderKeyValueRow(`${j.name}${j.rarity ? ` (${j.rarity})` : ""}`, { badge: `${formatNum(j.adoptionPct, 1)}%`, badgeTone: "info" }),
    ),
    "No peer jewel consensus",
  );
  const skippedHtml = listOrEmpty(
    data.highAdoptionSkipped.map((n) => renderKeyValueRow(n.name, { sub: n.kind ? `(${n.kind})` : undefined, badge: `${formatNum(n.adoptionPct, 1)}%`, badgeTone: "warning" })),
    "None skipped above 30% peer adoption",
  );
  const spentHtml = listOrEmpty(
    data.lowAdoptionSpent.map((n) => renderKeyValueRow(n.name, { sub: n.kind ? `(${n.kind})` : undefined, badge: `${formatNum(n.adoptionPct, 1)}%`, badgeTone: "info" })),
    "No off-meta passive nodes below 15% peer adoption",
  );

  return `<div class="toolbar">
  <div class="pill-group">
    <button type="button" class="pill-btn active" data-tab="all">All Sections</button>
    <button type="button" class="pill-btn" data-tab="percentiles">Stat Percentiles</button>
    <button type="button" class="pill-btn" data-tab="uniques">Unique Gaps</button>
    <button type="button" class="pill-btn" data-tab="gear">Anoints / Runes / Jewels</button>
    <button type="button" class="pill-btn" data-tab="passives">Passive Heatmap</button>
  </div>
</div>
<section data-section="percentiles"><div class="section-title">Stat Percentile Bars (PoB2 vs poe.ninja Peers)</div>${pctBarsHtml}</section>
<section data-section="uniques"><div class="section-title">Unique Adoption Gaps</div>${uniqueGapsHtml}</section>
<section data-section="gear"><div class="section-title">Top Peer Anoints, Runes &amp; Jewels</div><div class="split-grid">
  <div class="panel"><h3 class="panel-title">Amulet Anoints${data.mineAnoint ? ` (Yours: ${escapeHtml(data.mineAnoint)})` : ""}</h3>${anointsList}</div>
  <div class="panel"><h3 class="panel-title">Socketed Runes &amp; Soul Cores</h3>${runesList}</div>
  <div class="panel"><h3 class="panel-title">Top Peer Jewels</h3>${jewelsList}</div>
</div></section>
<section data-section="passives"><div class="section-title">Passive Tree Heatmap Gaps (${data.sampledPassivePeers} peers sampled)</div><div class="split-grid">
  <div class="panel"><h3 class="panel-title">High-Adoption Skipped</h3>${skippedHtml}</div>
  <div class="panel"><h3 class="panel-title">Low-Adoption Spent</h3>${spentHtml}</div>
</div></section>`;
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

  const script = `
var state={card:${safeJsonForScript(initialCard)},activeTab:"all"};
function pctKey(p){return p>=75?"positive":p>=50?"info":p>=25?"warning":"critical"}
function fmtCompact(n){if(typeof n!=="number"||!isFinite(n))return "n/a";var a=Math.abs(n);return a>=1e6?(n/1e6).toFixed(2)+"M":a>=1e4?(n/1e3).toFixed(1)+"k":Math.round(n).toLocaleString("en-US")}
function mkSection(name,title){
  var sec=el("section",state.activeTab!=="all"&&state.activeTab!==name?"hidden-panel":"");
  sec.setAttribute("data-section",name);sec.appendChild(el("div","section-title",title));return sec;
}
function mkBarRow(label,sub,badgeText,tone,pct){
  var row=el("div","bar-row"),head=el("div","bar-head"),left=el("span");
  left.appendChild(el("strong","",label));if(sub)left.appendChild(el("span","item-sub"," "+sub));
  head.appendChild(left);head.appendChild(el("span","badge tone-"+tone,badgeText));row.appendChild(head);
  var track=el("div","bar-track"),fill=el("div","bar-fill fill-"+tone);
  fill.style.width=Math.max(0,Math.min(100,Math.round(pct)))+"%";track.appendChild(fill);row.appendChild(track);return row;
}
function mkListPanel(title,items,emptyMsg,renderLi){
  var panel=el("div","panel");panel.appendChild(el("h3","panel-title",title));
  if(items.length){var ul=el("ul","compact-list");items.forEach(function(it){ul.appendChild(renderLi(it))});panel.appendChild(ul)}
  else panel.appendChild(el("div","item-sub",emptyMsg));
  return panel;
}
function render(){
  var root=document.getElementById("card-root"),card=state.card;
  if(!root||!card||typeof card!=="object")return;
  while(root.firstChild)root.removeChild(root.firstChild);
  renderHeaderAndStats(root,card,"ExileMcp Peer Diff");
  var pd=card.peerDiff&&typeof card.peerDiff==="object"?card.peerDiff:null;
  if(!pd){root.appendChild(el("div","empty-note","No peer comparison loaded yet. Run poe2_meta_snapshot with action: compare."));return}
  var toolbar=el("div","toolbar"),pills=el("div","pill-group");
  [["all","All Sections"],["percentiles","Stat Percentiles"],["uniques","Unique Gaps"],["gear","Anoints / Runes / Jewels"],["passives","Passive Heatmap"]].forEach(function(t){
    var btn=el("button","pill-btn"+(state.activeTab===t[0]?" active":""),t[1]);
    btn.type="button";btn.addEventListener("click",function(){state.activeTab=t[0];render()});pills.appendChild(btn);
  });
  toolbar.appendChild(pills);root.appendChild(toolbar);
  var secPct=mkSection("percentiles","Stat Percentile Bars (PoB2 vs poe.ninja Peers)"),pcts=Array.isArray(pd.statPercentiles)?pd.statPercentiles:[];
  if(pcts.length){var bl=el("div","bar-list");pcts.forEach(function(s){var p=Math.max(0,Math.min(100,Math.round(s.percentile||0)));bl.appendChild(mkBarRow(String(s.label||s.stat||"Stat"),"("+fmtCompact(s.value)+" vs median "+fmtCompact(s.peerMedian)+", "+((s.delta||0)>=0?"+":"")+fmtCompact(s.delta)+")","P"+p,pctKey(p),p))});secPct.appendChild(bl)}
  else secPct.appendChild(el("div","empty-note","No comparable numeric stat percentiles found."));
  root.appendChild(secPct);
  var secUniq=mkSection("uniques","Unique Adoption Gaps"),uniqs=Array.isArray(pd.uniqueGaps)?pd.uniqueGaps:[];
  if(uniqs.length){var ul=el("div","bar-list");uniqs.forEach(function(u){var ap=Number(u.adoptionPct||0);ul.appendChild(mkBarRow(String(u.name||"Unique"),u.slot?"("+String(u.slot)+")":"",ap.toFixed(1)+"% ("+String(u.count||0)+" peers)","gold",ap))});secUniq.appendChild(ul)}
  else secUniq.appendChild(el("div","empty-note","No high-adoption unique item gaps detected."));
  root.appendChild(secUniq);
  var secGear=mkSection("gear","Top Peer Anoints, Runes & Jewels"),gg=el("div","split-grid");
  gg.appendChild(mkListPanel("Amulet Anoints"+(pd.mineAnoint?" (Yours: "+String(pd.mineAnoint)+")":""),Array.isArray(pd.topAnoints)?pd.topAnoints:[],"No peer anoint data",function(a){var li=el("li","compact-item");li.appendChild(el("span","",String(a.name||"")));li.appendChild(el("span","badge tone-gold",Number(a.adoptionPct||0).toFixed(1)+"%"));return li}));
  gg.appendChild(mkListPanel("Socketed Runes & Soul Cores",(Array.isArray(pd.runeConsensus)?pd.runeConsensus:[]).slice(0,6),"No peer rune / soul core consensus",function(rs){var li=el("li","compact-item"),sp=el("span");sp.appendChild(el("strong","",String(rs.slot||"")+": "));sp.appendChild(document.createTextNode((Array.isArray(rs.topRunes)?rs.topRunes.slice(0,2):[]).map(function(x){return String(x.name||"")+" ("+Math.round(Number(x.adoptionPct||0))+"%)"}).join(", ")));li.appendChild(sp);return li}));
  gg.appendChild(mkListPanel("Top Peer Jewels",(Array.isArray(pd.topJewels)?pd.topJewels:[]).slice(0,6),"No peer jewel consensus",function(j){var li=el("li","compact-item");li.appendChild(el("span","",String(j.name||"")+(j.rarity?" ("+String(j.rarity)+")":"")));li.appendChild(el("span","badge tone-info",Number(j.adoptionPct||0).toFixed(1)+"%"));return li}));
  secGear.appendChild(gg);root.appendChild(secGear);
  var secPass=mkSection("passives","Passive Tree Heatmap Gaps ("+String(pd.sampledPassivePeers||0)+" peers sampled)"),pg=el("div","split-grid");
  var mkNodeLi=function(tone){return function(it){var li=el("li","compact-item");li.appendChild(el("span","",String(it.name||"")+(it.kind?" ("+String(it.kind)+")":"")));li.appendChild(el("span","badge tone-"+tone,Number(it.adoptionPct||0).toFixed(1)+"%"));return li}};
  pg.appendChild(mkListPanel("High-Adoption Skipped",Array.isArray(pd.highAdoptionSkipped)?pd.highAdoptionSkipped:[],"None skipped above 30% peer adoption",mkNodeLi("warning")));
  pg.appendChild(mkListPanel("Low-Adoption Spent",Array.isArray(pd.lowAdoptionSpent)?pd.lowAdoptionSpent:[],"No off-meta passive nodes below 15% peer adoption",mkNodeLi("info")));
  secPass.appendChild(pg);root.appendChild(secPass);
  renderWarnings(root,card);
}
listenToolResult(function(p,sc){
  var c=(sc&&(sc.ui_card||sc.uiCard))||p.uiCard||p.card||null;
  if(c&&c.schemaVersion==="1.0"&&c.kind==="peer_diff"){state.card=c;render()}
});
render();`;

  return renderCardShell({
    pageTitle: initialCard.title || "ExileMcp Peer Diff",
    cardKind: "peer_diff",
    footerLabel: "PoE2 1.0 · poe.ninja Peer Diff",
    bodyHtml: `${renderCardHeaderAndStatsHtml(initialCard)}${renderPeerDiffSectionsHtml(initialCard.peerDiff)}${renderWarningsAndActionsHtml(initialCard)}`,
    script,
    initialCard,
  });
}

function renderFilterDiffSectionsHtml(data: FilterDiffCardData | undefined): string {
  if (!data) {
    return renderNoticeBox("", {
      htmlContent: "No loot filter audit loaded yet. Run <code>poe2_filter_audit</code> to check hidden valuables, juiced-map clutter, and generate a copyable <code>.filter</code> override patch.",
    });
  }

  const hiddenTableHtml = data.hiddenValuables.length
    ? renderTable({
        headers: ["Hidden Valuable", "Category", "Rule Line", "Why It Matters"],
        rows: data.hiddenValuables.map((h) => ({
          className: "alert-row",
          cells: [
            `<span class="item-title">${escapeHtml(h.item)}</span>`,
            renderBadge(h.category, "critical"),
            h.matchedRuleLine !== null ? `Line ${escapeHtml(String(h.matchedRuleLine))}` : "—",
            escapeHtml(h.reason),
          ],
        })),
      })
    : renderNoticeBox("Zero high-value items are hidden by this filter.", { kind: "positive" });

  const clutterHtml = data.clutterWarnings.length
    ? renderTable({
        headers: ["Clutter Item", "Rule Line", "Suggested Tightening"],
        rows: data.clutterWarnings.map((c) => ({
          cells: [
            `<span class="item-title">${escapeHtml(c.item)}</span>`,
            c.matchedRuleLine !== null ? `Line ${escapeHtml(String(c.matchedRuleLine))}` : "Fallback",
            escapeHtml(c.suggestion),
          ],
        })),
      })
    : renderNoticeBox(`No juiced-map clutter warnings for ${data.strictness} strictness.`);

  const patchHtml = data.suggestedPatch
    ? `<div class="patch-box">
  <div class="patch-head">
    <span>Recommended .filter Override Patch (Paste at Top of Filter)</span>
    <button type="button" class="btn" data-copy="${escapeHtml(data.suggestedPatch)}">Copy .filter Patch</button>
  </div>
  <pre class="code-patch">${escapeHtml(data.suggestedPatch)}</pre>
</div>`
    : renderNoticeBox("No .filter override patch needed.");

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

  const script = `
var state={card:${safeJsonForScript(initialCard)}};
function render(){
  var root=document.getElementById("card-root"),card=state.card;
  if(!root||!card||typeof card!=="object")return;
  while(root.firstChild)root.removeChild(root.firstChild);
  renderHeaderAndStats(root,card,"ExileMcp Loot Filter Audit");
  var fd=card.filterDiff&&typeof card.filterDiff==="object"?card.filterDiff:null;
  if(!fd){root.appendChild(el("div","empty-note","No loot filter audit loaded yet. Run poe2_filter_audit to inspect hidden valuables and copy the .filter override patch."));return}
  root.appendChild(el("div","section-title","Hidden Valuables Alert Table"));
  var hidden=Array.isArray(fd.hiddenValuables)?fd.hiddenValuables:[];
  if(hidden.length){
    root.appendChild(renderSimpleTable(["Hidden Valuable","Category","Rule Line","Why It Matters"],hidden.map(function(row){
      var tr=el("tr","alert-row");
      tr.appendChild(el("td","item-title",String(row.item||"")));
      var td2=el("td");td2.appendChild(el("span","badge tone-critical",String(row.category||"valuable")));tr.appendChild(td2);
      tr.appendChild(el("td","",row.matchedRuleLine!=null?"Line "+String(row.matchedRuleLine):"—"));
      tr.appendChild(el("td","",String(row.reason||"")));return tr;
    })));
  }else{var ok=el("div","empty-note","Zero high-value items are hidden by this filter.");ok.style.color="var(--positive)";root.appendChild(ok)}
  root.appendChild(el("div","section-title","Juiced-Map Clutter Warnings"));
  var clutter=Array.isArray(fd.clutterWarnings)?fd.clutterWarnings:[];
  if(clutter.length){
    root.appendChild(renderSimpleTable(["Clutter Item","Rule Line","Suggested Tightening"],clutter.map(function(cw){
      var tr=el("tr");
      tr.appendChild(el("td","item-title",String(cw.item||"")));
      tr.appendChild(el("td","",cw.matchedRuleLine!=null?"Line "+String(cw.matchedRuleLine):"Fallback"));
      tr.appendChild(el("td","",String(cw.suggestion||"")));return tr;
    })));
  }else root.appendChild(el("div","empty-note","No juiced-map clutter warnings for "+String(fd.strictness||"mapping")+" strictness."));
  root.appendChild(el("div","section-title",".filter Override Patch"));
  if(fd.suggestedPatch){
    var pBox=el("div","patch-box"),pHead=el("div","patch-head");
    pHead.appendChild(el("span","","Recommended .filter Override Patch (Paste at Top of Filter)"));
    var pBtn=el("button","btn","Copy .filter Patch");pBtn.type="button";pBtn.setAttribute("data-copy",String(fd.suggestedPatch));
    pHead.appendChild(pBtn);pBox.appendChild(pHead);pBox.appendChild(el("pre","code-patch",String(fd.suggestedPatch)));root.appendChild(pBox);
  }else root.appendChild(el("div","empty-note","No .filter override patch needed."));
  wireCopyButtons(root);
}
listenToolResult(function(p,sc){
  var c=(sc&&(sc.ui_card||sc.uiCard))||p.uiCard||p.card||null;
  if(c&&c.schemaVersion==="1.0"&&c.kind==="filter_diff"){state.card=c;render()}
});
render();`;

  return renderCardShell({
    pageTitle: initialCard.title || "ExileMcp Loot Filter Audit",
    cardKind: "filter_diff",
    footerLabel: "PoE2 1.0 · Loot Filter Audit",
    bodyHtml: `${renderCardHeaderAndStatsHtml(initialCard)}${renderFilterDiffSectionsHtml(initialCard.filterDiff)}`,
    script,
    initialCard,
  });
}
