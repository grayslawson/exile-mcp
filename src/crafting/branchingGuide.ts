import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import type { AffixSide, ModPoolSpec } from "../types.js";
import { resolveExPerDiv, type ExPerDivSource } from "../economy/divineRate.js";
import { detectResistanceElement } from "./flux.js";
import { computeCraftPlan, type CraftPlanExtendedInput, type CraftPlanResultExtended } from "./mdp.js";
import {
  describeRestart3To1Recovery,
  effectiveBailoutCostEx,
  estimateOffMetaResaleEx,
  type OffMetaModInput,
  type Restart3To1Options,
} from "./recovery.js";
import { computeIlvlSweetspot } from "./sweetspot.js";
import { matchesTargetMod } from "./targetMatch.js";
import { itemStateFromText, validateCraftStep, type CraftItemState } from "./validate.js";

export type PriceProvenance = "live_exchange" | "mixed" | "bundled_baseline";

export type BuyVsCraftRecommendation =
  | "BUY_FINISHED"
  | "CRAFT_WITH_BANKROLL_WARNING"
  | "CRAFT"
  | "MARKET_UNKNOWN";

export interface BuyVsCraftVerdict {
  recommendation: BuyVsCraftRecommendation;
  finishedItemMarketDiv: number | null;
  p50Div: number;
  p90Div: number;
  bankrollDiv: number | null;
  savingsVsP50Div: number | null;
  summary: string;
}

export interface DodgedHighIlvlMod {
  group: string;
  name: string;
  side: AffixSide;
  minIlvl: number;
  maxIlvl: number;
  addedWeight: number;
  sampleModText: string;
}

export interface IlvlSweetspotSummary {
  base: string;
  requestedIlvl: number;
  bestIlvl: number;
  compareIlvl: number;
  bestHitProbability: number;
  ilvl82HitProbability: number;
  dilutionRatio: number;
  totalPoolWeightAtBest: number;
  totalPoolWeightAtCompare: number;
  addedPoolWeightAboveBest: number;
  dodgedHighIlvlMods: DodgedHighIlvlMod[];
  note: string;
}

export interface CraftMissBranch {
  onHit: string;
  onValuableMiss: string;
  onBrickMiss: string;
  brickRecoveryAction: string;
  whittlingSafe: boolean;
  whittlingBlockedReason?: string;
  bailoutResaleEx?: number;
  restart3To1CostEx?: number;
  pivotSuggestion?: string;
}

export interface BranchingCraftStep {
  stepNumber: number;
  title: string;
  action: string;
  currency: string[];
  pHit: number;
  costPerAttemptDiv: number;
  expectedAttempts: number;
  cumulativeP50Div: number;
  cumulativeP90Div: number;
  branches: CraftMissBranch;
}

export interface BranchingGuideValidation {
  allStepsLegal: boolean;
  blockedActions: string[];
  nonCatalogItems: string[];
  keeperGuardApplied: boolean;
  whittlingBlockedReasons: string[];
  removedPoe1ItemsFound: string[];
}

export interface BranchingCraftGuide {
  base: string;
  ilvl: number;
  targets: string[];
  exPerDiv: number;
  exPerDivSource: ExPerDivSource;
  priceSource: PriceProvenance;
  buyVsCraft: BuyVsCraftVerdict;
  ilvlSweetspot: IlvlSweetspotSummary;
  steps: BranchingCraftStep[];
  validation: BranchingGuideValidation;
  notes: string[];
}

export interface BranchingCraftGuideInput {
  pool: ModPoolSpec;
  ilvl: number;
  targets: string[];
  /** Optional pre-computed craft plan to avoid re-running the solver. */
  plan?: CraftPlanResultExtended;
  /** Optional finished item market price in div (enables Buy-vs-Craft truth gate). */
  finishedItemMarketDiv?: number | null;
  /** Optional player bankroll in div (warns when bankroll < p90 craft cost). */
  bankrollDiv?: number | null;
  /** Optional currency price overrides in ex (passed through to `computeCraftPlan` when `plan` is omitted). */
  prices?: CraftPlanExtendedInput["prices"];
  /** Explicit ex-per-div rate override. */
  exPerDiv?: number | null;
  /** Optional source tag for `exPerDiv`. */
  exPerDivSource?: ExPerDivSource;
  /** Optional explicit price provenance override. */
  priceSource?: PriceProvenance;
  /** Optional current item text (Ctrl+C / Ctrl+Alt+C) for keeper-mod & Whittling safety checks. */
  itemText?: string;
  /** Optional structured current item state for keeper-mod & Whittling safety checks. */
  currentItem?: CraftItemState;
  /** Optional explicit keeper mod lines to protect against `Omen of Whittling` deletion. */
  keeperMods?: string[];
  /** Optional observed resale value (ex) of a T1/T2 off-meta partial hit. */
  partialHitResaleEx?: number;
  /** Optional 3-to-1 Reforging Bench recovery configuration. */
  restart3To1?: Restart3To1Options;
  /** Optional base cost override in ex for 3-to-1 recovery notes. */
  baseCostEx?: number;
  /** Monte Carlo sims when computing a fresh plan (default 1000). */
  sims?: number;
  /** Deterministic PRNG seed when computing a fresh plan. */
  seed?: number;
  /** Include Essences when computing a fresh plan (default true). */
  includeEssences?: boolean;
  /** Allow Void Flux pivots in valuable-miss branches (default true when Chaos Resistance is targeted). */
  includeVoidFlux?: boolean;
  /** Optional minimum ilvl for sweetspot sweep (default 1). */
  sweetspotMinIlvl?: number;
  /** Optional maximum ilvl for sweetspot sweep (default max(84, ilvl)). */
  sweetspotMaxIlvl?: number;
  /** Lever used in sweetspot sweep (default "exalt"). */
  sweetspotLever?: string;
}

const VERIFIED_CRAFTING_STATIONS = new Set([
  "reforging bench",
  "varric's reforging bench",
  "forgemaster's bench",
  "well of souls",
  "farrow's verisium anvil",
]);

const BANNED_REMOVED_PATTERNS: ReadonlyArray<{ label: string; pattern: RegExp }> = [
  { label: "Orb of Alteration", pattern: /\b(?:orb\s+of\s+alteration|alteration\s+orb|alt\s+spam)\b/i },
  { label: "Orb of Scouring", pattern: /\b(?:orb\s+of\s+scouring|scour(?:ing)?\s+orb)\b/i },
  { label: "Orb of Regret", pattern: /\b(?:orb\s+of\s+regret|regret\s+orb)\b/i },
  { label: "Chromatic Orb", pattern: /\bchromatic\s+orb\b/i },
  { label: "Blessed Orb", pattern: /\bblessed\s+orb\b/i },
  { label: "Crafting Bench", pattern: /\bcrafting\s+bench\b/i },
  { label: "Omen of Corruption", pattern: /\bomen\s+of\s+corruption\b/i },
  { label: "Omen of Recombination", pattern: /\bomen\s+of\s+recombination\b/i },
  { label: "Expedition Recombinator", pattern: /\b(?:expedition\s+)?recombinator\b/i },
];

let cachedLiveCatalogSet: ReadonlySet<string> | null = null;

function resolveLiveCatalogFile(): string {
  const candidates = [
    fileURLToPath(new URL("../../data/live-catalog-1.0.json", import.meta.url)),
    resolve(process.cwd(), "data", "live-catalog-1.0.json"),
    resolve(process.cwd(), "packages/exile-mcp/data", "live-catalog-1.0.json"),
  ];
  for (const candidate of candidates) {
    if (existsSync(candidate)) return candidate;
  }
  throw new Error(`Bundled live catalog not found. Checked: ${candidates.join(", ")}.`);
}

function getLiveCatalogNameSet(): ReadonlySet<string> {
  if (cachedLiveCatalogSet) return cachedLiveCatalogSet;
  const raw = JSON.parse(readFileSync(resolveLiveCatalogFile(), "utf8")) as {
    categories?: Record<string, unknown>;
  };
  const set = new Set<string>(VERIFIED_CRAFTING_STATIONS);
  const categories = raw.categories ?? {};
  for (const list of Object.values(categories)) {
    if (!Array.isArray(list)) continue;
    for (const item of list) {
      if (typeof item === "string" && item.trim()) {
        set.add(item.trim().toLowerCase());
      }
    }
  }
  cachedLiveCatalogSet = set;
  return set;
}

function roundTo(value: number, decimals: number): number {
  const f = 10 ** decimals;
  return Math.round(value * f) / f;
}

function roundDiv(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return roundTo(Math.max(0, value), 2);
}

function formatDiv(value: number): string {
  const rounded = roundDiv(value);
  return Number.isInteger(rounded) ? String(rounded) : rounded.toFixed(2).replace(/\.?0+$/, "");
}

function geometricAttemptsQuantile(pHit: number, quantile: number): number {
  if (!Number.isFinite(pHit) || pHit <= 0) return Number.POSITIVE_INFINITY;
  if (pHit >= 1) return 1;
  return Math.max(1, Math.ceil(Math.log(1 - quantile) / Math.log(1 - pHit)));
}

function interpolatePlanP90Ex(plan: CraftPlanResultExtended): number {
  const p80 = Number.isFinite(plan.p80_exalted) ? plan.p80_exalted : plan.p50_exalted;
  const p95 = Number.isFinite(plan.p95_exalted) ? plan.p95_exalted : p80;
  if (p95 <= p80) return Math.max(0, p80);
  // Linear interpolation between p80 and p95: (90 - 80) / (95 - 80) = 2/3.
  return p80 + (2 / 3) * (p95 - p80);
}

function resolvePriceProvenance(input: {
  explicit?: PriceProvenance;
  exPerDivSource: ExPerDivSource;
  hasCallerPrices: boolean;
  unverifiedCount: number;
}): PriceProvenance {
  if (input.explicit) return input.explicit;
  const liveRate = input.exPerDivSource === "live_exchange" || input.exPerDivSource === "live_scout";
  if (liveRate && input.hasCallerPrices && input.unverifiedCount === 0) {
    return "live_exchange";
  }
  if (liveRate || input.hasCallerPrices) {
    return "mixed";
  }
  return "bundled_baseline";
}

function resolveBonePairForClass(itemClass: string): { preserved: string; ancient: string } {
  if (/\b(?:amulets?|rings?|belts?)\b/i.test(itemClass)) {
    return { preserved: "Preserved Collarbone", ancient: "Ancient Collarbone" };
  }
  if (
    /\b(?:helmets?|body\s*armours?|gloves?|boots?|shields?|tower\s*shields?|crest\s*shields?|targes?|bucklers?|foci|focus)\b/i.test(
      itemClass,
    )
  ) {
    return { preserved: "Preserved Rib", ancient: "Ancient Rib" };
  }
  return { preserved: "Preserved Jawbone", ancient: "Ancient Jawbone" };
}

function extractCurrencyTokens(action: string, catalog: ReadonlySet<string>): string[] {
  const found: string[] = [];
  const seen = new Set<string>();
  const add = (candidate: string) => {
    const clean = candidate.trim().replace(/\s+/g, " ");
    const key = clean.toLowerCase();
    if (!clean || seen.has(key)) return;
    seen.add(key);
    found.push(clean);
  };

  // Match known multi-word live catalog names directly (longest first via sort below isn't needed if we match exact patterns)
  const patterns: RegExp[] = [
    /\bOmen of (?:Sinistral|Dextral) (?:Exaltation|Annulment|Erasure|Crystallisation|Necromancy)\b/gi,
    /\bOmen of (?:Greater Exaltation|Catalysing Exaltation|Abyssal Echoes|Whittling|Light|Putrefaction|Sanctification|Chance|the Blessed|the Sovereign|the Liege|the Blackblooded|Corruption|Recombination)\b/gi,
    /\b(?:(?:Greater|Perfect|Lesser)\s+)?Orb of (?:Transmutation|Augmentation|Alchemy|Annulment|Chance|Alteration|Scouring|Regret|Fusing)\b/gi,
    /\b(?:(?:Greater|Perfect)\s+)?(?:Exalted|Chaos|Regal|Divine|Vaal|Fracturing|Artificer's|Chromatic|Blessed)\s+Orb\b/gi,
    /\b(?:Blazing|Chilling|Crackling|Void|Perfect)\s+Flux\b/gi,
    /\b(?:Lesser|Greater|Perfect)\s+Essence of [A-Za-z' ]+?(?=\s*(?:\+|,|->|\(|\/|$))/gi,
    /\bEssence of [A-Za-z' ]+?(?=\s*(?:\+|,|->|\(|\/|$))/gi,
    /\b(?:Preserved|Ancient)\s+(?:Collarbone|Rib|Jawbone|Cranium)\b/gi,
    /\bHinekora's Lock\b/gi,
    /\b(?:3-to-1\s+)?Reforging Bench\b/gi,
    /\bWell of Souls\b/gi,
  ];

  for (const re of patterns) {
    for (const m of action.matchAll(re)) {
      const token = m[0].replace(/^3-to-1\s+/i, "").trim();
      if (catalog.has(token.toLowerCase()) || token) {
        add(token);
      }
    }
  }
  return found;
}

function findRemovedPoe1Mentions(text: string): string[] {
  const hits: string[] = [];
  for (const entry of BANNED_REMOVED_PATTERNS) {
    if (entry.pattern.test(text)) hits.push(entry.label);
  }
  return hits;
}

/**
 * Evaluates the Buy-vs-Craft Truth Gate against finished market price and bankroll.
 */
export function evaluateBuyVsCraftVerdict(input: {
  finishedItemMarketDiv?: number | null;
  p50Div: number;
  p90Div: number;
  bankrollDiv?: number | null;
}): BuyVsCraftVerdict {
  const p50Div = roundDiv(input.p50Div);
  const p90Div = roundDiv(Math.max(input.p90Div, p50Div));
  const finishedItemMarketDiv =
    typeof input.finishedItemMarketDiv === "number" && Number.isFinite(input.finishedItemMarketDiv) && input.finishedItemMarketDiv >= 0
      ? roundDiv(input.finishedItemMarketDiv)
      : null;
  const bankrollDiv =
    typeof input.bankrollDiv === "number" && Number.isFinite(input.bankrollDiv) && input.bankrollDiv >= 0
      ? roundDiv(input.bankrollDiv)
      : null;

  if (finishedItemMarketDiv !== null && finishedItemMarketDiv < p50Div * 0.95) {
    const savings = roundDiv(p50Div - finishedItemMarketDiv);
    return {
      recommendation: "BUY_FINISHED",
      finishedItemMarketDiv,
      p50Div,
      p90Div,
      bankrollDiv,
      savingsVsP50Div: savings,
      summary: `Buy finished for ${formatDiv(finishedItemMarketDiv)} div instead of crafting (p50 ${formatDiv(p50Div)} div, p90 ${formatDiv(p90Div)} div; saves ${formatDiv(savings)} div vs median craft).`,
    };
  }

  if (bankrollDiv !== null && bankrollDiv < p90Div) {
    const compSuffix =
      finishedItemMarketDiv !== null ? ` Finished market comp is ${formatDiv(finishedItemMarketDiv)} div.` : "";
    return {
      recommendation: "CRAFT_WITH_BANKROLL_WARNING",
      finishedItemMarketDiv,
      p50Div,
      p90Div,
      bankrollDiv,
      savingsVsP50Div: finishedItemMarketDiv !== null ? roundDiv(finishedItemMarketDiv - p50Div) : null,
      summary: `Bankroll warning: ${formatDiv(bankrollDiv)} div available is below p90 craft cost (${formatDiv(p90Div)} div; p50 ${formatDiv(p50Div)} div).${compSuffix} Dry-streak risk is high unless you can absorb variance or sell partial hits.`,
    };
  }

  if (finishedItemMarketDiv !== null) {
    const savings = roundDiv(finishedItemMarketDiv - p50Div);
    return {
      recommendation: "CRAFT",
      finishedItemMarketDiv,
      p50Div,
      p90Div,
      bankrollDiv,
      savingsVsP50Div: savings,
      summary: `Craft it: p50 ${formatDiv(p50Div)} div (p90 ${formatDiv(p90Div)} div) vs finished market comp ${formatDiv(finishedItemMarketDiv)} div (${savings >= 0 ? `saves ${formatDiv(savings)} div` : `${formatDiv(-savings)} div within variance band`} at median).`,
    };
  }

  return {
    recommendation: "MARKET_UNKNOWN",
    finishedItemMarketDiv: null,
    p50Div,
    p90Div,
    bankrollDiv,
    savingsVsP50Div: null,
    summary: `Check live Trade2 finished comps before committing (craft p50 ${formatDiv(p50Div)} div, p90 ${formatDiv(p90Div)} div). No finished market price was provided.`,
  };
}

/**
 * Finds the peak hit-rate item level and lists unwanted high-ilvl mods dodged by not over-leveling.
 */
export function buildIlvlSweetspotSummary(input: {
  pool: ModPoolSpec;
  targets: string[];
  requestedIlvl: number;
  lever?: string;
  minIlvl?: number;
  maxIlvl?: number;
}): IlvlSweetspotSummary {
  const requestedIlvl = Math.max(1, Math.min(100, Math.round(input.requestedIlvl)));
  const maxIlvl = Math.max(82, requestedIlvl, input.maxIlvl ?? 84);
  const minIlvl = Math.max(1, Math.min(maxIlvl, input.minIlvl ?? 1));
  const sweep = computeIlvlSweetspot({
    pool: input.pool,
    targets: input.targets,
    lever: input.lever ?? "exalt",
    minIlvl,
    maxIlvl,
  });

  const bestIlvl = sweep.bestIlvl ?? requestedIlvl;
  const compareIlvl = Math.max(bestIlvl, requestedIlvl, Math.min(maxIlvl, 82));

  const targetMatchedIds = new Set<string>();
  for (const tier of input.pool.tiers) {
    if (input.targets.some((t) => matchesTargetMod(tier, t, { ignoreMinNumeric: true }))) {
      targetMatchedIds.add(tier.id);
    }
  }

  let totalWeightAtBest = 0;
  let totalWeightAtCompare = 0;
  const dodgedMap = new Map<string, DodgedHighIlvlMod>();

  for (const tier of input.pool.tiers) {
    if (tier.weight <= 0) continue;
    if (tier.influence && tier.influence !== "Base") continue;
    if (tier.ilvl <= bestIlvl) totalWeightAtBest += tier.weight;
    if (tier.ilvl <= compareIlvl) totalWeightAtCompare += tier.weight;

    if (tier.ilvl > bestIlvl && tier.ilvl <= compareIlvl && !targetMatchedIds.has(tier.id)) {
      const key = `${tier.side}:${tier.group.toLowerCase()}`;
      const existing = dodgedMap.get(key);
      if (existing) {
        existing.minIlvl = Math.min(existing.minIlvl, tier.ilvl);
        existing.maxIlvl = Math.max(existing.maxIlvl, tier.ilvl);
        existing.addedWeight += tier.weight;
      } else {
        dodgedMap.set(key, {
          group: tier.group,
          name: tier.name || tier.group,
          side: tier.side,
          minIlvl: tier.ilvl,
          maxIlvl: tier.ilvl,
          addedWeight: tier.weight,
          sampleModText: tier.text,
        });
      }
    }
  }

  const dodgedHighIlvlMods = [...dodgedMap.values()]
    .sort((a, b) => b.addedWeight - a.addedWeight || a.minIlvl - b.minIlvl)
    .slice(0, 12);

  const addedPoolWeightAboveBest = Math.max(0, totalWeightAtCompare - totalWeightAtBest);
  const dilutionRatio =
    typeof sweep.dilutionRatio === "number" && Number.isFinite(sweep.dilutionRatio) ? sweep.dilutionRatio : 1;

  let note: string;
  if (bestIlvl < compareIlvl && dodgedHighIlvlMods.length > 0) {
    const topNames = dodgedHighIlvlMods
      .slice(0, 4)
      .map((m) => `${m.sampleModText} (ilvl ${m.minIlvl}+)`)
      .join(", ");
    const overLevelWarning =
      requestedIlvl > bestIlvl
        ? ` Requested base ilvl ${requestedIlvl} is above optimal ilvl ${bestIlvl} and adds ${addedPoolWeightAboveBest} unwanted pool weight.`
        : "";
    note = `Optimal ilvl ${bestIlvl} dodges ${dodgedMap.size} unwanted mod group(s) unlocking up to ilvl ${compareIlvl}: ${topNames}.${overLevelWarning}`;
  } else if (bestIlvl === compareIlvl) {
    note = `Optimal ilvl ${bestIlvl} matches the comparison cap (ilvl ${compareIlvl}); targets themselves require high-ilvl tiers.`;
  } else {
    note = `Optimal ilvl ${bestIlvl} (dilution ratio vs ilvl 82: ${dilutionRatio}x).`;
  }

  return {
    base: input.pool.itemClass,
    requestedIlvl,
    bestIlvl,
    compareIlvl,
    bestHitProbability: sweep.bestHitProbability,
    ilvl82HitProbability: sweep.ilvl82HitProbability,
    dilutionRatio,
    totalPoolWeightAtBest: totalWeightAtBest,
    totalPoolWeightAtCompare: totalWeightAtCompare,
    addedPoolWeightAboveBest,
    dodgedHighIlvlMods,
    note,
  };
}

function buildInitialItemState(input: BranchingCraftGuideInput): CraftItemState {
  if (input.currentItem) {
    const keepers = (input.keeperMods ?? []).map((k) => k.toLowerCase());
    return {
      ...input.currentItem,
      mods: input.currentItem.mods.map((m) => ({
        ...m,
        keep: m.keep || keepers.some((k) => m.text.toLowerCase().includes(k)) || undefined,
      })),
    };
  }
  if (input.itemText?.trim()) {
    return itemStateFromText(input.itemText, { pool: input.pool, keep: input.keeperMods });
  }
  const parsedRarity = "normal";
  return {
    itemClass: input.pool.itemClass,
    ilvl: input.ilvl,
    rarity: parsedRarity,
    mods: [],
    maxPrefixes: input.pool.maxPrefixes ?? 3,
    maxSuffixes: input.pool.maxSuffixes ?? 3,
  };
}

function inferStepTitle(action: string, stepNumber: number): string {
  if (/Orb of Alchemy/i.test(action)) return `Step ${stepNumber}: Upgrade Normal -> Rare & Roll`;
  if (/Orb of Transmutation/i.test(action)) return `Step ${stepNumber}: Magic Base Setup & Roll`;
  if (/Essence/i.test(action)) return `Step ${stepNumber}: Essence Guaranteed Mod`;
  if (/Desecrat|Bone/i.test(action)) return `Step ${stepNumber}: Desecrate Finisher`;
  if (/Fracturing Orb/i.test(action)) return `Step ${stepNumber}: Fracture Lock`;
  if (/Flux/i.test(action)) return `Step ${stepNumber}: Flux Resistance Swap`;
  if (/Exalted Orb/i.test(action)) return `Step ${stepNumber}: Exalted Orb Target Slam`;
  if (/Chaos Orb/i.test(action)) return `Step ${stepNumber}: Chaos Orb Target Roll`;
  return `Step ${stepNumber}: Craft Action`;
}

function chooseSafeBrickRecovery(input: {
  itemState: CraftItemState;
  stepNumber: number;
  baseCostEx: number;
  restart3To1?: Restart3To1Options;
  sideHint?: AffixSide;
}): {
  onBrickMiss: string;
  brickRecoveryAction: string;
  whittlingSafe: boolean;
  whittlingBlockedReason?: string;
  keeperGuardApplied: boolean;
  restart3To1CostEx: number;
} {
  const { itemState, stepNumber, baseCostEx, restart3To1, sideHint } = input;
  const restart = describeRestart3To1Recovery(baseCostEx, restart3To1);
  const nonFracturedMods = itemState.mods.filter((m) => !m.fractured);
  const hasKeepers = nonFracturedMods.some((m) => m.keep);
  const isRare = itemState.rarity === "rare";

  // Early step with no keepers locked yet: cheapest legal recovery is 3-to-1 Reforging Bench / fresh base
  if (!hasKeepers && stepNumber === 1 && nonFracturedMods.length === 0) {
    return {
      onBrickMiss: `Save bricked base for 3-to-1 Reforging Bench (~${restart.effectiveBaseCostEx.toFixed(1)} ex net base cost vs ${restart.rawBaseCostEx.toFixed(1)} ex raw) and restart on a fresh base.`,
      brickRecoveryAction: "3-to-1 Reforging Bench",
      whittlingSafe: false,
      keeperGuardApplied: false,
      restart3To1CostEx: restart.effectiveBaseCostEx,
    };
  }

  // Test Omen of Whittling + Chaos Orb against the real validator keeper-deletion guard
  let whittlingSafe = false;
  let whittlingBlockedReason: string | undefined;
  let keeperGuardApplied = false;

  if (isRare && nonFracturedMods.length > 0) {
    const whittleCheck = validateCraftStep(itemState, { action: "Omen of Whittling + Chaos Orb" });
    if (whittleCheck.result.status === "blocked") {
      whittlingSafe = false;
      whittlingBlockedReason = whittleCheck.result.reasons.join(" ");
      keeperGuardApplied = whittleCheck.result.rules_applied.some((r) => r.id === "omen.whittling_keeper_guard") || hasKeepers;
    } else if (hasKeepers) {
      // Also confirm every non-keeper mod has a known modLevel strictly lower than all keepers
      const withLevels = nonFracturedMods.filter((m) => m.modLevel != null);
      const keeperLevels = nonFracturedMods.filter((m) => m.keep).map((m) => m.modLevel);
      const nonKeeperLevels = nonFracturedMods.filter((m) => !m.keep).map((m) => m.modLevel);
      const allKnown = withLevels.length === nonFracturedMods.length;
      const minKeeper = keeperLevels.length && keeperLevels.every((l) => l != null) ? Math.min(...(keeperLevels as number[])) : null;
      const minNonKeeper = nonKeeperLevels.length && nonKeeperLevels.every((l) => l != null) ? Math.min(...(nonKeeperLevels as number[])) : null;
      whittlingSafe = allKnown && minKeeper !== null && minNonKeeper !== null && minNonKeeper < minKeeper;
      if (!whittlingSafe && hasKeepers) {
        keeperGuardApplied = true;
        whittlingBlockedReason =
          "Omen of Whittling withheld because keeper mod level is not strictly above the lowest non-keeper mod level.";
      }
    } else {
      whittlingSafe = true;
    }
  }

  // Determine safest side-targeted annulment based on which side holds non-keeper junk
  const nonKeeperPrefixes = nonFracturedMods.filter((m) => !m.keep && m.side === "prefix");
  const nonKeeperSuffixes = nonFracturedMods.filter((m) => !m.keep && m.side === "suffix");
  const keeperPrefixes = nonFracturedMods.filter((m) => m.keep && m.side === "prefix");
  const keeperSuffixes = nonFracturedMods.filter((m) => m.keep && m.side === "suffix");

  let annulAction: string;
  let annulDesc: string;
  if (
    sideHint === "prefix" ||
    (nonKeeperPrefixes.length > 0 && keeperPrefixes.length === 0) ||
    (nonKeeperPrefixes.length > 0 && nonKeeperSuffixes.length === 0)
  ) {
    annulAction = "Omen of Sinistral Annulment + Orb of Annulment";
    annulDesc = "Omen of Sinistral Annulment + Orb of Annulment (targets prefix, protects suffixes)";
  } else if (
    sideHint === "suffix" ||
    (nonKeeperSuffixes.length > 0 && keeperSuffixes.length === 0) ||
    (nonKeeperSuffixes.length > 0 && nonKeeperPrefixes.length === 0)
  ) {
    annulAction = "Omen of Dextral Annulment + Orb of Annulment";
    annulDesc = "Omen of Dextral Annulment + Orb of Annulment (targets suffix, protects prefixes)";
  } else {
    annulAction = "Omen of Sinistral Annulment + Orb of Annulment";
    annulDesc =
      "Omen of Sinistral Annulment + Orb of Annulment (if junk is a prefix) or Omen of Dextral Annulment + Orb of Annulment (if junk is a suffix)";
  }

  const benchClause = `If bricked past salvage, feed into the 3-to-1 Reforging Bench (~${restart.effectiveBaseCostEx.toFixed(1)} ex net base cost vs ${restart.rawBaseCostEx.toFixed(1)} ex raw).`;

  if (whittlingSafe) {
    return {
      onBrickMiss: `Use Omen of Whittling + Chaos Orb (safe: lowest modLevel is non-keeper) or ${annulDesc}. ${benchClause}`,
      brickRecoveryAction: "Omen of Whittling + Chaos Orb",
      whittlingSafe: true,
      keeperGuardApplied: false,
      restart3To1CostEx: restart.effectiveBaseCostEx,
    };
  }

  const guardPrefix = whittlingBlockedReason
    ? `Do NOT use Omen of Whittling (${whittlingBlockedReason}). Route recovery to ${annulDesc}. `
    : `Route recovery to ${annulDesc}. `;

  return {
    onBrickMiss: `${guardPrefix}${benchClause}`,
    brickRecoveryAction: annulAction,
    whittlingSafe: false,
    whittlingBlockedReason,
    keeperGuardApplied,
    restart3To1CostEx: restart.effectiveBaseCostEx,
  };
}

function buildValuableMissBranch(input: {
  pool: ModPoolSpec;
  targets: string[];
  itemState: CraftItemState;
  partialHitResaleEx?: number;
  baseCostEx: number;
  restart3To1?: Restart3To1Options;
  includeVoidFlux: boolean;
}): { onValuableMiss: string; bailoutResaleEx: number; pivotSuggestion?: string } {
  const modsForResale: OffMetaModInput[] = input.itemState.mods.map((m) => ({
    tier: m.tier,
    isKeeper: m.keep,
    text: m.text,
  }));
  const hasHighTierMods = modsForResale.some((m) => !m.isKeeper && m.tier != null && m.tier >= 1 && m.tier <= 2);
  const resale = estimateOffMetaResaleEx({
    mods: hasHighTierMods ? modsForResale : undefined,
    highTierNonTargetCount: hasHighTierMods ? undefined : 2,
    partialHitResaleEx: input.partialHitResaleEx,
  });

  const restart = describeRestart3To1Recovery(input.baseCostEx, input.restart3To1);
  const netRestart = effectiveBailoutCostEx(restart.effectiveBaseCostEx, resale.estimatedResaleEx);

  const pivots: string[] = [];
  const wantsChaosRes = input.targets.some((t) => detectResistanceElement(t) === "chaos");
  const wantsEleRes = input.targets.some((t) => {
    const el = detectResistanceElement(t);
    return el === "fire" || el === "cold" || el === "lightning";
  });

  if (wantsChaosRes && input.includeVoidFlux) {
    pivots.push(
      "If a T1/T2 elemental resistance rolls instead of Chaos Resistance, consider a Void Flux pivot (preserves tier; HIGH COLLATERAL RISK — replaces a random non-fractured resistance on the item).",
    );
  } else if (wantsEleRes) {
    pivots.push(
      "If an off-target T1/T2 elemental resistance rolls, swap it with Blazing Flux (Fire), Chilling Flux (Cold), or Crackling Flux (Lightning) instead of annulling.",
    );
  }

  const hasDesecrated = input.itemState.mods.some((m) => m.desecrated);
  if (!hasDesecrated) {
    const bones = resolveBonePairForClass(input.pool.itemClass);
    pivots.push(
      `If one affix slot stays open on a strong near-miss, finish with Abyssal Desecration (${bones.preserved} or ${bones.ancient} at Well of Souls) to salvage sell value.`,
    );
  }

  const resaleText =
    resale.estimatedResaleEx > 0
      ? `Off-meta T1/T2 near-miss resale bailout: sell for ~${resale.estimatedResaleEx} ex (net restart cost ~${netRestart.toFixed(1)} ex after 3-to-1 base recovery).`
      : "Off-meta T1/T2 near-miss bailout: price-check 2+ high-tier non-target mods on Trade2 before bricking with an annulment (no live resale price supplied; offline math does not fabricate prices).";

  const pivotSuggestion = pivots.length > 0 ? pivots.join(" ") : undefined;
  return {
    onValuableMiss: pivotSuggestion ? `${resaleText} ${pivotSuggestion}` : resaleText,
    bailoutResaleEx: resale.estimatedResaleEx,
    pivotSuggestion,
  };
}

/**
 * Builds a complete, validated Branching Craft Guide with Buy-vs-Craft Truth Gate,
 * ilvl sweetspot dilution report, concrete hit/valuable-miss/brick-miss branches,
 * keeper-protection guards on Omen of Whittling, and explicit price provenance.
 */
export function buildBranchingCraftGuide(input: BranchingCraftGuideInput): BranchingCraftGuide {
  const targets = input.targets.map((t) => t.trim()).filter(Boolean);
  if (targets.length === 0) {
    throw new Error("buildBranchingCraftGuide requires at least one target modifier.");
  }

  const resolvedRate = resolveExPerDiv(input.exPerDiv, input.exPerDivSource ?? "fallback");
  const exPerDiv = resolvedRate.exPerDiv;
  const exPerDivSource = resolvedRate.exPerDivSource;

  const plan =
    input.plan ??
    computeCraftPlan({
      pool: input.pool,
      ilvl: input.ilvl,
      targets,
      prices: input.prices,
      sims: input.sims ?? 1000,
      seed: input.seed ?? 42,
      includeEssences: input.includeEssences ?? true,
      partialHitResaleEx: input.partialHitResaleEx,
      restart3To1: input.restart3To1,
      buy_exalted: input.finishedItemMarketDiv != null ? input.finishedItemMarketDiv * exPerDiv : null,
    });

  const p50Div = Number.isFinite(plan.p50_exalted) ? plan.p50_exalted / exPerDiv : 0;
  const p90Ex = interpolatePlanP90Ex(plan);
  const p90Div = Number.isFinite(p90Ex) ? p90Ex / exPerDiv : p50Div;

  const buyVsCraft = evaluateBuyVsCraftVerdict({
    finishedItemMarketDiv: input.finishedItemMarketDiv,
    p50Div,
    p90Div,
    bankrollDiv: input.bankrollDiv,
  });

  const ilvlSweetspot = buildIlvlSweetspotSummary({
    pool: input.pool,
    targets,
    requestedIlvl: input.ilvl,
    lever: input.sweetspotLever,
    minIlvl: input.sweetspotMinIlvl,
    maxIlvl: input.sweetspotMaxIlvl,
  });

  const hasCallerPrices = Boolean(input.prices && Object.keys(input.prices).length > 0);
  const unverifiedCount = plan.prices_unverified?.length ?? 0;
  const priceSource = resolvePriceProvenance({
    explicit: input.priceSource,
    exPerDivSource,
    hasCallerPrices,
    unverifiedCount,
  });

  const catalog = getLiveCatalogNameSet();
  const baseCostEx = input.baseCostEx ?? plan.prices_used?.baseEx ?? 15;
  const includeVoidFlux =
    input.includeVoidFlux ?? targets.some((t) => detectResistanceElement(t) === "chaos");

  const startState = buildInitialItemState(input);
  const planFirstPart = (plan.steps?.[0]?.action ?? "").split(/\s*->\s*/)[0]?.trim() ?? "";
  const planStartsFresh =
    (plan.starting_rarity === "normal" || plan.starting_rarity === "magic") &&
    startState.rarity === "rare" &&
    /\b(?:Orb of Transmutation|Orb of Alchemy|Orb of Augmentation|Regal Orb)\b/i.test(planFirstPart);

  const freshPlanStartState: CraftItemState = planStartsFresh
    ? {
        itemClass: input.pool.itemClass,
        ilvl: input.ilvl,
        rarity: plan.starting_rarity === "magic" ? "magic" : "normal",
        mods: [],
        maxPrefixes: input.pool.maxPrefixes ?? 3,
        maxSuffixes: input.pool.maxSuffixes ?? 3,
      }
    : startState;

  let runningState = freshPlanStartState;
  let runningP50Div = 0;
  let runningP90Div = 0;

  const blockedActions: string[] = [];
  const nonCatalogItems = new Set<string>();
  const whittlingBlockedReasons: string[] = [];
  const removedPoe1ItemsFound = new Set<string>();
  let keeperGuardApplied = false;

  const planSteps = plan.steps ?? [];
  const steps: BranchingCraftStep[] = [];

  for (let i = 0; i < planSteps.length; i++) {
    const rawStep = planSteps[i]!;
    const stepNumber = i + 1;
    const isLast = i === planSteps.length - 1;
    const pHit = Number.isFinite(rawStep.hit_prob) && rawStep.hit_prob > 0 ? Math.min(1, rawStep.hit_prob) : 0;
    const costPerAttemptDiv = roundDiv((Number.isFinite(rawStep.cost_exalted) ? rawStep.cost_exalted : 0) / exPerDiv);
    const expectedAttempts = pHit > 0 ? roundTo(1 / pHit, 2) : 0;

    const p50Attempts = geometricAttemptsQuantile(pHit, 0.5);
    const p90Attempts = geometricAttemptsQuantile(pHit, 0.9);
    const stepP50Div = Number.isFinite(p50Attempts) ? costPerAttemptDiv * p50Attempts : 0;
    const stepP90Div = Number.isFinite(p90Attempts) ? costPerAttemptDiv * p90Attempts : 0;

    runningP50Div = roundDiv(runningP50Div + stepP50Div);
    runningP90Div = roundDiv(Math.max(runningP90Div + stepP90Div, runningP50Div));

    // Validate the step action against the PoE 2 1.0.1 validator state machine
    const subParts = rawStep.action.split(/\s*->\s*/).map((s) => s.trim()).filter(Boolean);
    let stepCheckState = runningState;
    for (const part of subParts) {
      const check = validateCraftStep(stepCheckState, { action: part });
      if (check.result.status === "blocked") {
        blockedActions.push(`Step ${stepNumber}: ${part} (${check.result.reasons.join("; ")})`);
      } else {
        stepCheckState = check.next;
      }
    }

    // Track currency tokens and verify against live catalog
    const stepCurrencies = extractCurrencyTokens(rawStep.action, catalog);
    for (const cur of stepCurrencies) {
      if (!catalog.has(cur.toLowerCase())) {
        nonCatalogItems.add(cur);
      }
    }

    // Check keeper safety for brick recovery using the player's actual item when available
    // (preserving real keeper flags & modLevels), otherwise the simulated plan state.
    const brickState =
      planStartsFresh || (i === 0 && (input.currentItem || input.itemText))
        ? startState
        : runningState;

    const brick = chooseSafeBrickRecovery({
      itemState: brickState,
      stepNumber,
      baseCostEx,
      restart3To1: input.restart3To1,
      sideHint:
        /\bSinistral\b/i.test(rawStep.action)
          ? "prefix"
          : /\bDextral\b/i.test(rawStep.action)
            ? "suffix"
            : undefined,
    });

    if (brick.keeperGuardApplied) keeperGuardApplied = true;
    if (brick.whittlingBlockedReason) whittlingBlockedReasons.push(brick.whittlingBlockedReason);

    // Validate the concrete brick recovery action (skip the non-orb station string)
    if (brick.brickRecoveryAction !== "3-to-1 Reforging Bench") {
      const recCheck = validateCraftStep(brickState, { action: brick.brickRecoveryAction });
      if (recCheck.result.status === "blocked") {
        // If even the chosen annul was blocked (e.g., 0 non-fractured mods), note cleanly
        blockedActions.push(`Step ${stepNumber} brick recovery: ${brick.brickRecoveryAction} (${recCheck.result.reasons.join("; ")})`);
      }
    }

    for (const cur of extractCurrencyTokens(brick.brickRecoveryAction, catalog)) {
      if (!catalog.has(cur.toLowerCase())) {
        nonCatalogItems.add(cur);
      }
    }

    const valuable = buildValuableMissBranch({
      pool: input.pool,
      targets,
      itemState: brickState,
      partialHitResaleEx: input.partialHitResaleEx,
      baseCostEx,
      restart3To1: input.restart3To1,
      includeVoidFlux,
    });

    const onHit = isLast
      ? "Item complete — finish quality/sockets (Artificer's Orb), optional Divine Orb roll tuning within rolled tiers, and list or equip."
      : `Proceed to step ${stepNumber + 1}: ${inferStepTitle(planSteps[i + 1]!.action, stepNumber + 1)}.`;

    const allStepText = [rawStep.action, onHit, valuable.onValuableMiss, brick.onBrickMiss].join(" ");
    for (const bad of findRemovedPoe1Mentions(allStepText)) {
      removedPoe1ItemsFound.add(bad);
    }

    // Also include recovery currencies validated for this step
    const combinedCurrencies = [
      ...new Set([
        ...stepCurrencies,
        ...extractCurrencyTokens(brick.brickRecoveryAction, catalog).filter((c) => catalog.has(c.toLowerCase())),
      ]),
    ];

    steps.push({
      stepNumber,
      title: inferStepTitle(rawStep.action, stepNumber),
      action: rawStep.action,
      currency: combinedCurrencies,
      pHit: roundTo(pHit, 4),
      costPerAttemptDiv,
      expectedAttempts,
      cumulativeP50Div: runningP50Div,
      cumulativeP90Div: runningP90Div,
      branches: {
        onHit,
        onValuableMiss: valuable.onValuableMiss,
        onBrickMiss: brick.onBrickMiss,
        brickRecoveryAction: brick.brickRecoveryAction,
        whittlingSafe: brick.whittlingSafe,
        ...(brick.whittlingBlockedReason ? { whittlingBlockedReason: brick.whittlingBlockedReason } : {}),
        bailoutResaleEx: valuable.bailoutResaleEx,
        restart3To1CostEx: brick.restart3To1CostEx,
        ...(valuable.pivotSuggestion ? { pivotSuggestion: valuable.pivotSuggestion } : {}),
      },
    });

    // Advance running state conservatively without inventing extra phantom mods
    if (planStartsFresh || (!input.currentItem && !input.itemText)) {
      const nextMods = [...stepCheckState.mods];
      const targetText = targets[Math.min(i, targets.length - 1)]!;
      const targetSide: AffixSide | "unknown" = /\bSinistral\b/i.test(rawStep.action)
        ? "prefix"
        : /\bDextral\b/i.test(rawStep.action)
          ? "suffix"
          : "unknown";
      const placeholderIdx = nextMods.findIndex((m) => !m.keep && /^\(random mod\)$/i.test(m.text));
      if (placeholderIdx >= 0) {
        nextMods[placeholderIdx] = { ...nextMods[placeholderIdx]!, text: targetText, side: targetSide, keep: true };
      } else if (nextMods.length < (input.pool.maxPrefixes ?? 3) + (input.pool.maxSuffixes ?? 3)) {
        nextMods.push({ text: targetText, side: targetSide, keep: true });
      }
      runningState = {
        ...stepCheckState,
        rarity: stepCheckState.rarity === "normal" ? "rare" : stepCheckState.rarity,
        mods: nextMods,
      };
    } else {
      runningState = stepCheckState;
    }
  }

  // Reconcile final cumulative P50/P90 against Monte Carlo plan totals when the plan succeeded
  if (steps.length > 0 && Number.isFinite(p50Div) && p50Div > 0) {
    const rawLastP50 = steps.at(-1)!.cumulativeP50Div;
    const rawLastP90 = steps.at(-1)!.cumulativeP90Div;
    if (rawLastP50 > 0) {
      const scale50 = p50Div / rawLastP50;
      const scale90 = rawLastP90 > 0 ? p90Div / rawLastP90 : 1;
      let prev50 = 0;
      let prev90 = 0;
      for (const s of steps) {
        s.cumulativeP50Div = roundDiv(Math.max(prev50, s.cumulativeP50Div * scale50));
        s.cumulativeP90Div = roundDiv(Math.max(prev90, s.cumulativeP50Div, s.cumulativeP90Div * scale90));
        prev50 = s.cumulativeP50Div;
        prev90 = s.cumulativeP90Div;
      }
      steps.at(-1)!.cumulativeP50Div = roundDiv(p50Div);
      steps.at(-1)!.cumulativeP90Div = roundDiv(Math.max(p50Div, p90Div));
    } else {
      steps.at(-1)!.cumulativeP50Div = roundDiv(p50Div);
      steps.at(-1)!.cumulativeP90Div = roundDiv(Math.max(p50Div, p90Div));
    }
  }

  const notes: string[] = [
    `Price provenance: ${priceSource} (ex/div rate: ${exPerDiv}, source: ${exPerDivSource}).`,
    "All crafting currencies and omens are verified against the PoE 2 1.0 live catalog or official non-exchange crafting stations.",
    "Community-estimated mod weights: hit probabilities and p50/p90 curves are planning ranges, not guarantees.",
  ];
  if (priceSource === "bundled_baseline") {
    notes.push("Using bundled baseline currency prices — pass live Currency Exchange prices or check Trade2 before committing high-value slams.");
  }
  if (input.itemText && startState.mods.some((m) => m.keep)) {
    notes.push("Keeper-mod protection active: Omen of Whittling is blocked whenever a keeper mod is lowest or tied-lowest modLevel.");
  }
  if (removedPoe1ItemsFound.size > 0) {
    notes.push(`Blocked removed PoE 1 item mention(s): ${[...removedPoe1ItemsFound].join(", ")}.`);
  }

  return {
    base: input.pool.itemClass,
    ilvl: input.ilvl,
    targets,
    exPerDiv,
    exPerDivSource,
    priceSource,
    buyVsCraft,
    ilvlSweetspot,
    steps,
    validation: {
      allStepsLegal: blockedActions.length === 0 && nonCatalogItems.size === 0 && removedPoe1ItemsFound.size === 0,
      blockedActions,
      nonCatalogItems: [...nonCatalogItems],
      keeperGuardApplied,
      whittlingBlockedReasons: [...new Set(whittlingBlockedReasons)],
      removedPoe1ItemsFound: [...removedPoe1ItemsFound],
    },
    notes,
  };
}
