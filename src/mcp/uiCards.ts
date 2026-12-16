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

export interface ExileMcpUiCard {
  schemaVersion: "1.0";
  kind: "craft_plan" | "price_item" | "pob_audit" | "commander_plan" | "waystone_regex";
  title: string;
  subtitle?: string;
  badges: UiCardBadge[];
  stats: UiCardStat[];
  steps?: UiCardStep[];
  warnings?: string[];
  actions?: UiCardAction[];
  resourceUri?: string;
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
  const tierBand = asString(payload.tierBand, "average");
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
  const tradeUrl = sanitizeHttpsUrl(payload.tradeSearchUrl);

  const title =
    itemName && baseType && itemName.toLowerCase() !== baseType.toLowerCase()
      ? `${itemName} — ${baseType}`
      : itemName || baseType || "PoE2 Price Check";

  const subtitleParts: string[] = [];
  if (ilvl !== null && ilvl > 0) subtitleParts.push(`ilvl ${ilvl}`);
  if (leagueStage) subtitleParts.push(`stage: ${leagueStage}`);
  if (totalRes !== null && totalRes > 0) subtitleParts.push(`${totalRes}% total res`);

  const bandMeta = tierBandInfo(tierBand);
  const badges: UiCardBadge[] = [
    bandMeta,
    { label: `Confidence: ${confidence}`, tone: confidence === "medium" || confidence === "high" ? "info" : "warning" },
  ];
  const pricingMethod = asString(payload.pricingMethod);
  if (pricingMethod) badges.push({ label: pricingMethod === "live_comps" ? "Live comps" : "Heuristic fallback", tone: pricingMethod === "live_comps" ? "positive" : "warning" });
  if (metaMult !== null) {
    badges.push({
      label: `Meta ${metaMult.toFixed(2)}x`,
      tone: metaMult >= 1.2 ? "gold" : metaMult > 1.0 ? "positive" : metaMult < 1.0 ? "warning" : "info",
    });
  }

  const exRange = minEx !== null && maxEx !== null ? `${formatNum(minEx, 0)}–${formatNum(maxEx, 0)} ex` : "n/a";
  const divRange = minDiv !== null && maxDiv !== null ? `${formatNum(minDiv, 2)}–${formatNum(maxDiv, 2)} div` : "n/a";

  const stats: UiCardStat[] = [
    {
      label: "Estimated Range (ex)",
      value: exRange,
      hint: divRate !== null ? `Rate: ${formatNum(divRate, 0)} ex per div` : undefined,
      tone: "info",
    },
    {
      label: "Estimated Range (div)",
      value: divRange,
      hint: synergyScore !== null ? `Composite score: ${formatNum(synergyScore, 1)}` : undefined,
      tone: "gold",
    },
    {
      label: "Recommended Start Price",
      value: startPrice || "n/a",
      hint: "List high and walk down gradually if zero comps exist",
      tone: "positive",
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
`;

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
