import { computeCraftPlan } from "../crafting/mdp.js";
import { DEFAULT_EX_PER_DIV } from "../economy/divineRate.js";
import { adviseMidCraft } from "../crafting/midcraft.js";
import { computeCraftOdds } from "../crafting/odds.js";
import { resolveBundledModPool } from "../data/pools.js";
import type { CraftPrices, ModPoolSpec } from "../types.js";
import {
  auditPobBuild,
  hasGiantsBloodKeystone,
  isGiantsBloodOneHandableBase,
  isOneHandedWeaponBase,
  isValidOffHandBase,
} from "./audit.js";
import {
  buildConstraintLedger,
  evaluateSwapConstraints,
  footprintToModLines,
  type BuildConstraintLedger,
  type SwapConstraintVerdict,
} from "./constraints.js";
import { pobSetupCommand } from "./engine.js";
import { extractBuildDps, isUnsetRing, pickPositiveStat, pickStat, type ParsedPobBuild, type PobItemSlot } from "./parser.js";
import { isAutoScaledGrantedSkill } from "./supports.js";

export interface BuildBaseline {
  fireRes: number;
  coldRes: number;
  lightningRes: number;
  chaosRes: number;
  fireResOvercap?: number;
  coldResOvercap?: number;
  lightningResOvercap?: number;
  dps: number;
  ehp: number;
  spirit?: number;
  str?: number;
  dex?: number;
  int?: number;
  rarity?: number;
  moveSpeed?: number;
  bleedDps?: number;
  hitDps?: number;
  igniteDps?: number;
  poisonDps?: number;
  dotSharePct?: number;
  life?: number;
  es?: number;
  physMaxHit?: number;
  eleMaxHit?: number;
  chaosMaxHit?: number;
  armour?: number;
  evasion?: number;
  blockChance?: number;
  level?: number;
  ascendancy?: string;
  mainSkill?: string | null;
  isCi?: boolean;
}

export interface SlotCandidate {
  id: string;
  slot: string;
  label: string;
  source: "trade" | "craft" | "rune" | "passive";
  costDiv: number | null;
  deltaDpsPct: number | null;
  deltaEhpPct: number | null;
  deltaFireRes?: number;
  deltaColdRes?: number;
  deltaLightningRes?: number;
  deltaChaosRes?: number;
  deltaSpirit?: number;
  deltaStr?: number;
  deltaDex?: number;
  deltaInt?: number;
  deltaRarity?: number;
  deltaMoveSpeed?: number;
  notes?: string;
  tradeUrl?: string;
  craftHref?: string;
  estimationMethod?: "pob_engine_required" | "pob_simulated" | "user_supplied" | "heuristic_estimate";
  /** Optional median craft cost in div for log-normal budget-fit simulation. */
  p50Div?: number;
  /** Optional 80th-percentile craft cost in div for log-normal budget-fit simulation. */
  p80Div?: number;
  /** Optional 90th-percentile craft cost in div for log-normal budget-fit simulation. */
  p90Div?: number;
  /** Optional craft variance badge ("low" | "medium" | "high"). */
  varianceBadge?: CraftVarianceBadge;
  /** Optional deterministic constraint-ledger verdict for this swap. */
  constraintVerdict?: SwapConstraintVerdict;
  /** Optional rune compensation summary when constraints are broken or fixed via runes. */
  runeCompensation?: string;
}

export interface BudgetCostItem {
  source?: SlotCandidate["source"];
  costDiv: number | null;
  p50Div?: number;
  p80Div?: number;
  p90Div?: number;
  varianceBadge?: CraftVarianceBadge;
}

export interface JointUpgradeBundle {
  candidates: SlotCandidate[];
  totalCostDiv: number;
  totalDpsGainPct: number | null;
  totalEhpGainPct: number | null;
  gainPerDiv: number | null;
  resultingRes: {
    fire: number;
    cold: number;
    lightning: number;
    chaos: number;
  };
  resultingStats?: {
    str?: number;
    dex?: number;
    int?: number;
    rarity?: number;
    moveSpeed?: number;
  };
  capsFixed: boolean;
  paretoOptimal: boolean;
  /** Seeded Monte Carlo probability (0..1) that the bundle fits within the target budget. */
  budgetFitProb?: number;
  /** Conservative 90th-percentile total cost in div (equals totalCostDiv for pure buys). */
  conservativeCostDiv?: number;
  /** Optional cumulative constraint-ledger verdict across all swaps in this bundle. */
  constraintVerdict?: SwapConstraintVerdict;
  /** Optional rune compensation summary for any remaining cumulative deficits. */
  runeCompensation?: string;
}

export type BudgetTierId = "quick" | "early" | "pinnacle" | "endgame";

export interface BudgetTierPlan {
  id: BudgetTierId;
  label: string;
  maxBudgetDiv: number;
  bestBundle: JointUpgradeBundle | null;
  paretoFrontier: JointUpgradeBundle[];
  /** Seeded Monte Carlo probability (0..1) that `bestBundle` fits within `maxBudgetDiv`. */
  budgetFitProb?: number;
  /** Conservative 90th-percentile total cost in div for `bestBundle`. */
  conservativeCostDiv?: number;
}

export type UpgradeGoalPreset = "balanced" | "bossing" | "mapping" | "mf_rarity";

export interface UpgradeObjectiveWeights {
  dps?: number;
  ehp?: number;
  rarity?: number;
  move_speed?: number;
  chaos_res?: number;
}

export const UPGRADE_GOAL_PRESETS: Readonly<Record<UpgradeGoalPreset, Required<UpgradeObjectiveWeights>>> = {
  balanced: { dps: 1, ehp: 0.6, rarity: 0.1, move_speed: 0.2, chaos_res: 0.2 },
  bossing: { dps: 1.2, ehp: 1.2, rarity: 0, move_speed: 0.05, chaos_res: 0.4 },
  mapping: { dps: 0.9, ehp: 0.5, rarity: 0.25, move_speed: 0.8, chaos_res: 0.15 },
  mf_rarity: { dps: 0.6, ehp: 0.5, rarity: 1.5, move_speed: 0.5, chaos_res: 0.15 },
};

export function resolveObjectiveWeights(
  goal?: UpgradeGoalPreset,
  overrides?: UpgradeObjectiveWeights,
): Required<UpgradeObjectiveWeights> {
  const key = goal ?? "balanced";
  const base = UPGRADE_GOAL_PRESETS[key];
  if (!base) {
    throw new Error(
      `Unknown upgrade goal "${String(goal)}". Expected one of: ${Object.keys(UPGRADE_GOAL_PRESETS).join(", ")}.`,
    );
  }
  return {
    dps: overrides?.dps ?? base.dps,
    ehp: overrides?.ehp ?? base.ehp,
    rarity: overrides?.rarity ?? base.rarity,
    move_speed: overrides?.move_speed ?? base.move_speed,
    chaos_res: overrides?.chaos_res ?? base.chaos_res,
  };
}

export function computeObjectiveScore(
  deltas: { dpsPct: number; ehpPct: number; rarityPct?: number; moveSpeedPct?: number; chaosResPct?: number },
  weights: Required<UpgradeObjectiveWeights>,
): number {
  return (
    weights.dps * deltas.dpsPct +
    weights.ehp * deltas.ehpPct +
    weights.rarity * (deltas.rarityPct ?? 0) +
    weights.move_speed * (deltas.moveSpeedPct ?? 0) +
    weights.chaos_res * (deltas.chaosResPct ?? 0)
  );
}

export type CraftVarianceBadge = "low" | "medium" | "high";

export interface BuildCraftCandidatesOptions {
  exPerDiv?: number;
  ilvl?: number;
  baseName?: string;
  dataPath?: string;
  prices?: CraftPrices | Record<string, number>;
  buyDiv?: number | null;
  sims?: number;
  seed?: number;
  pool?: ModPoolSpec;
  isCi?: boolean;
  isDot?: boolean;
  baseline?: BuildBaseline;
  estimatedDpsDeltaPct?: number;
  estimatedEhpDeltaPct?: number;
  deltaChaosRes?: number;
  deltaSpirit?: number;
  craftCandidateId?: string;
  finishCandidateId?: string;
  craftLabel?: string;
  finishLabel?: string;
  skipFinishCurrent?: boolean;
}

export interface CraftFromScratchEstimate {
  slot: string;
  base: string;
  ilvl: number;
  targets: string[];
  expected_cost_div: number;
  p50_div: number;
  p80_div: number;
  variance_badge: CraftVarianceBadge;
  recommended_strategy: string;
  candidate: SlotCandidate;
}

export interface FinishCurrentEstimate {
  slot: string;
  base: string;
  ilvl: number;
  targets: string[];
  expected_cost_div: number;
  step: string;
  open_prefixes: number;
  open_suffixes: number;
  has_wrong_element_res: boolean;
  candidate: SlotCandidate;
}

export interface CraftAndFinishResult {
  slot: string;
  targets: string[];
  craft_from_scratch: CraftFromScratchEstimate | null;
  finish_current: FinishCurrentEstimate | null;
  candidates: SlotCandidate[];
}

export interface SolveJointOptions {
  maxBudgetDiv: number;
  beamWidth?: number;
  eleCap?: number;
  ehpWeight?: number;
  minRarity?: number;
  minStr?: number;
  minDex?: number;
  minInt?: number;
  goal?: UpgradeGoalPreset;
  objectiveWeights?: UpgradeObjectiveWeights;
  /** Optional BuildConstraintLedger for evaluating candidate and cumulative bundle constraints. */
  ledger?: BuildConstraintLedger;
}

export interface PlanBudgetTiersOptions {
  beamWidth?: number;
  eleCap?: number;
  ehpWeight?: number;
  minRarity?: number;
  minStr?: number;
  minDex?: number;
  minInt?: number;
  goal?: UpgradeGoalPreset;
  objectiveWeights?: UpgradeObjectiveWeights;
  exPerDiv?: number;
  craftPrices?: CraftPrices | Record<string, number>;
  /** Optional custom target budget in div to solve alongside the 4 standard tiers. */
  budgetDiv?: number;
  /** Optional BuildConstraintLedger for evaluating candidate and cumulative bundle constraints. */
  ledger?: BuildConstraintLedger;
}

export interface BuildRoadmapResult {
  baseline: BuildBaseline;
  candidates: SlotCandidate[];
  tiers: BudgetTierPlan[];
  customBudgetPlan: {
    label: string;
    maxBudgetDiv: number;
    bestBundle: JointUpgradeBundle | null;
    paretoFrontier: JointUpgradeBundle[];
    budgetFitProb?: number;
    conservativeCostDiv?: number;
  } | null;
  estimationSummary: string;
  setup_hint?: string;
  notes: string[];
}

export const DEFAULT_BUDGET_TIERS: ReadonlyArray<{
  id: BudgetTierId;
  label: string;
  maxBudgetDiv: number;
}> = [
  { id: "quick", label: "0.5 div Quick Wins", maxBudgetDiv: 0.5 },
  { id: "early", label: "2 div Early Maps", maxBudgetDiv: 2 },
  { id: "pinnacle", label: "10 div Pinnacle Push", maxBudgetDiv: 10 },
  { id: "endgame", label: "50+ div Endgame", maxBudgetDiv: 200 },
];

const PRICE_FLOOR_DIV = 0.05;
const COST_EPS = 1e-9;
const Z_80 = 0.8416212335729143;
const Z_90 = 1.2815515655446004;
const BUDGET_FIT_DEFAULT_SEED = 0x5f3759df;

function createMulberry32(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function logNormalParamsForCraft(item: BudgetCostItem): { mu: number; sigma: number } | null {
  const cost = item.costDiv !== null && Number.isFinite(item.costDiv) ? Math.max(0, item.costDiv) : 0;
  const p50 = typeof item.p50Div === "number" && Number.isFinite(item.p50Div) && item.p50Div > 0 ? item.p50Div : null;
  const p90 = typeof item.p90Div === "number" && Number.isFinite(item.p90Div) && item.p90Div > 0 ? item.p90Div : null;
  const p80 = typeof item.p80Div === "number" && Number.isFinite(item.p80Div) && item.p80Div > 0 ? item.p80Div : null;

  if (p50 !== null && p90 !== null && p90 > p50) {
    return { mu: Math.log(p50), sigma: Math.log(p90 / p50) / Z_90 };
  }
  if (p50 !== null && p80 !== null && p80 > p50) {
    return { mu: Math.log(p50), sigma: Math.log(p80 / p50) / Z_80 };
  }
  if (cost <= 0) return null;

  const sigma = item.varianceBadge === "low" ? 0.25 : item.varianceBadge === "high" ? 0.85 : 0.5;
  return { mu: Math.log(cost) - 0.5 * sigma * sigma, sigma };
}

function simulateBundleBudgetStats(
  items: readonly BudgetCostItem[],
  budgetDiv: number,
  samples = 10_000,
  seed = BUDGET_FIT_DEFAULT_SEED,
): { budgetFitProb: number; conservativeCostDiv: number } {
  const nSamples = Math.max(1, Math.trunc(samples));
  let fixedCost = 0;
  const craftDists: Array<{ mu: number; sigma: number }> = [];

  for (const item of items) {
    const cost = item.costDiv !== null && Number.isFinite(item.costDiv) ? Math.max(0, item.costDiv) : 0;
    if (item.source === "craft") {
      const params = logNormalParamsForCraft(item);
      if (params) craftDists.push(params);
      else fixedCost += cost;
    } else {
      fixedCost += cost;
    }
  }

  if (craftDists.length === 0) {
    const rounded = round(fixedCost, 3);
    return {
      budgetFitProb: fixedCost <= budgetDiv + COST_EPS ? 1 : 0,
      conservativeCostDiv: rounded,
    };
  }

  const rand = createMulberry32(seed);
  let spareNormal: number | null = null;
  const nextStandardNormal = (): number => {
    if (spareNormal !== null) {
      const z = spareNormal;
      spareNormal = null;
      return z;
    }
    const u1 = Math.max(rand(), 1e-12);
    const u2 = rand();
    const mag = Math.sqrt(-2 * Math.log(u1));
    const theta = 2 * Math.PI * u2;
    spareNormal = mag * Math.sin(theta);
    return mag * Math.cos(theta);
  };

  const totals = new Float64Array(nSamples);
  let fits = 0;
  for (let i = 0; i < nSamples; i++) {
    let total = fixedCost;
    for (let j = 0; j < craftDists.length; j++) {
      const d = craftDists[j]!;
      total += Math.exp(d.mu + d.sigma * nextStandardNormal());
    }
    totals[i] = total;
    if (total <= budgetDiv + COST_EPS) fits++;
  }

  totals.sort();
  const p90Idx = Math.min(nSamples - 1, Math.max(0, Math.floor(0.9 * nSamples)));
  return {
    budgetFitProb: round(fits / nSamples, 4),
    conservativeCostDiv: round(totals[p90Idx]!, 2),
  };
}

/**
 * Pure deterministic Monte Carlo probability (0..1) that a bundle of buys and crafts fits within
 * `budgetDiv`. Uses a seeded Mulberry32 PRNG and Box-Muller log-normal draws for crafts
 * (parameterized from p50/p90, p50/p80, or mean + varianceBadge) and deterministic point costs
 * for non-craft buys.
 */
export function estimateBudgetFitProb(
  items: readonly BudgetCostItem[],
  budgetDiv: number,
  samples = 10_000,
): number {
  return simulateBundleBudgetStats(items, budgetDiv, samples).budgetFitProb;
}

interface BeamState {
  chosen: SlotCandidate[];
  totalCostDiv: number;
  totalDpsGainPct: number;
  totalEhpGainPct: number;
  hasUnverifiedDelta: boolean;
  fire: number;
  cold: number;
  lightning: number;
  chaos: number;
  str: number;
  dex: number;
  int: number;
  rarity: number;
  moveSpeed: number;
}

const round = (x: number, decimals = 2): number => {
  const f = 10 ** decimals;
  return Math.round(x * f) / f;
};

function hasKeystoneMention(build: ParsedPobBuild, pattern: RegExp): boolean {
  const maybeNotes = (build as { notes?: unknown }).notes;
  if (typeof maybeNotes === "string" && pattern.test(maybeNotes)) return true;
  if (build.customMods?.some((line) => pattern.test(line))) return true;
  for (const [k, v] of Object.entries(build.config ?? {})) {
    if (v !== false && pattern.test(k)) return true;
    if (typeof v === "string" && pattern.test(v)) return true;
  }
  for (const g of build.skillGroups ?? []) {
    if (pattern.test(g.label) || (g.slot && pattern.test(g.slot)) || (g.source && pattern.test(g.source))) {
      return true;
    }
    if (g.gems.some((gm) => pattern.test(gm.name))) return true;
  }
  for (const item of build.items ?? []) {
    if (
      pattern.test(item.name) ||
      pattern.test(item.base) ||
      item.implicits?.some((m) => pattern.test(m)) ||
      item.explicits?.some((m) => pattern.test(m))
    ) {
      return true;
    }
  }
  return false;
}

const isWandBase = (base: string): boolean => /\bwand\b/i.test(base);
const isSpellStaffBase = (base: string): boolean =>
  /\bstaff\b/i.test(base) && !/\b(?:quarterstaff|warstaff)\b/i.test(base);
const isFocusBase = (base: string): boolean => /\bfocus\b/i.test(base);
const isBowBase = (base: string): boolean => /\bbow\b/i.test(base) && !/\bcrossbow\b/i.test(base);

/**
 * Extracts a complete roadmap baseline from a parsed PoB2 build, using positive-first DPS
 * resolution so `FullDPS="0"` never masks real `CombinedDPS`/`BleedDPS`/`TotalDPS`.
 */
export function extractRoadmapBaseline(build: ParsedPobBuild): BuildBaseline {
  const s = build.stats;
  const dmg = extractBuildDps(s);
  const fireMax = Math.round(pickStat(s, "FireMaximumHitTaken"));
  const coldMax = Math.round(pickStat(s, "ColdMaximumHitTaken"));
  const lightMax = Math.round(pickStat(s, "LightningMaximumHitTaken"));
  const positiveEleMax = [fireMax, coldMax, lightMax].filter((v) => v > 0);
  const eleMaxHit = positiveEleMax.length > 0 ? Math.min(...positiveEleMax) : 0;

  const life = Math.round(pickPositiveStat(s, "Life"));
  const es = Math.round(pickPositiveStat(s, "EnergyShield", "Spec:EnergyShield"));
  const chaosRes = Math.round(pickStat(s, "ChaosResist"));
  const isCi = (life === 1 && es >= 500) || chaosRes >= 100;
  const embraceTheNight = hasKeystoneMention(build, /\b(?:embrace[\s_]+the[\s_]+night|nightguard)\b/i);

  const fireRes = Math.round(pickStat(s, "FireResist"));
  const coldRes = Math.round(pickStat(s, "ColdResist"));
  const lightningRes = Math.round(pickStat(s, "LightningResist"));
  const resolveOvercap = (base: number, overKey: string, totalKey: string): number => {
    if (typeof s[overKey] === "number" && Number.isFinite(s[overKey])) {
      return Math.max(0, Math.round(s[overKey]!));
    }
    if (typeof s[totalKey] === "number" && Number.isFinite(s[totalKey])) {
      return Math.max(0, Math.round(s[totalKey]! - base));
    }
    return 0;
  };
  const fireResOvercap = resolveOvercap(fireRes, "FireResistOverCap", "FireResistTotal");
  const coldResOvercap = resolveOvercap(coldRes, "ColdResistOverCap", "ColdResistTotal");
  const lightningResOvercap = resolveOvercap(lightningRes, "LightningResistOverCap", "LightningResistTotal");
  const rarityStat = Math.round(pickStat(s, "ItemRarity", "Rarity"));
  const rawMoveSpeed = pickStat(s, "EffectiveMovementSpeedMod");
  const moveSpeedStat =
    rawMoveSpeed > 0
      ? Math.round(rawMoveSpeed < 10 ? rawMoveSpeed * 100 : rawMoveSpeed)
      : Math.round(pickStat(s, "MovementSpeed"));

  return {
    fireRes,
    coldRes,
    lightningRes,
    chaosRes,
    ...(fireResOvercap > 0 ? { fireResOvercap } : {}),
    ...(coldResOvercap > 0 ? { coldResOvercap } : {}),
    ...(lightningResOvercap > 0 ? { lightningResOvercap } : {}),
    dps: dmg.primary_dps,
    ehp: Math.round(pickPositiveStat(s, "TotalEHP", "EHP")),
    spirit: embraceTheNight ? 0 : Math.round(pickPositiveStat(s, "Spirit", "MaximumSpirit")),
    str: Math.round(pickStat(s, "Str")),
    dex: Math.round(pickStat(s, "Dex")),
    int: Math.round(pickStat(s, "Int")),
    ...(rarityStat !== 0 ? { rarity: rarityStat } : {}),
    ...(moveSpeedStat !== 0 ? { moveSpeed: moveSpeedStat } : {}),
    bleedDps: dmg.bleed_dps,
    hitDps: dmg.hit_dps,
    igniteDps: dmg.ignite_dps,
    poisonDps: dmg.poison_dps,
    dotSharePct: dmg.dot_share_pct,
    life,
    es,
    isCi,
    physMaxHit: Math.round(pickStat(s, "PhysicalMaximumHitTaken")),
    eleMaxHit,
    chaosMaxHit: Math.round(pickStat(s, "ChaosMaximumHitTaken")),
    armour: Math.round(pickStat(s, "Armour")),
    evasion: Math.round(pickStat(s, "Evasion")),
    blockChance: Math.round(pickPositiveStat(s, "EffectiveBlockChance", "BlockChance")),
    level: build.level,
    ascendancy: build.ascendancy,
    mainSkill: build.mainSkill,
  };
}

function cleanPobModTag(line: string): string {
  return line
    .replace(/\{(?:tags|range|crafted|fractured|desecrated|enchant|rune|scourge|crucible):?[^}]*\}/gi, "")
    .trim();
}

function pobItemToCtrlCText(item: PobItemSlot, fallbackIlvl = 82): string {
  const rarity = item.rarity ? item.rarity[0]!.toUpperCase() + item.rarity.slice(1).toLowerCase() : "Rare";
  const lines: string[] = [`Rarity: ${rarity}`, item.name || item.base, item.base, "--------"];
  lines.push(`Item Level: ${item.ilvl && item.ilvl > 0 ? item.ilvl : fallbackIlvl}`);
  const implicits = (item.implicits ?? []).map(cleanPobModTag).filter(Boolean);
  if (implicits.length) {
    lines.push("--------");
    for (const imp of implicits) lines.push(`${imp} (implicit)`);
  }
  const explicits = (item.explicits ?? []).map(cleanPobModTag).filter(Boolean);
  if (explicits.length) {
    lines.push("--------");
    for (const exp of explicits) lines.push(exp);
  }
  if (item.corrupted) {
    lines.push("--------");
    lines.push("Corrupted");
  }
  return lines.join("\n");
}

function slotPoolFallback(slot: string, currentItem?: PobItemSlot | null, opts?: BuildCraftCandidatesOptions): string {
  if (currentItem?.base) return currentItem.base;
  if (opts?.baseName) return opts.baseName;
  const s = slot.toLowerCase();
  if (s.startsWith("ring")) return "Rings";
  if (s.startsWith("amulet")) return "Amulets";
  if (s.startsWith("belt")) return "Belts";
  if (s.startsWith("gloves")) return "Gloves (EV)";
  if (s.startsWith("boots")) return "Boots (EV)";
  if (s.startsWith("helmet")) return "Helmets (EV)";
  if (s.startsWith("body armour")) return "Body Armours (EV)";
  if (s.startsWith("weapon 2")) return "Quivers";
  return "Bows";
}

function computeVarianceBadge(expectedDiv: number, p50Div: number, p80Div: number): CraftVarianceBadge {
  if (expectedDiv <= 0 || p50Div <= 0) return "low";
  const spread = p80Div / Math.max(0.01, p50Div);
  if (spread <= 1.35) return "low";
  if (spread <= 2.2) return "medium";
  return "high";
}

function pickReachableTargets(pool: ModPoolSpec, ilvl: number, candidates: readonly string[], maxCount = 2): string[] {
  const picked: string[] = [];
  for (const t of candidates) {
    if (picked.length >= maxCount) break;
    try {
      const exaltOdds = computeCraftOdds({ pool, ilvl, target: t, lever: "exalt" });
      if (exaltOdds.hitProbability > 0) {
        picked.push(t);
        continue;
      }
      const essOdds = computeCraftOdds({ pool, ilvl, target: t, lever: "essence" });
      if (essOdds.hitProbability > 0) picked.push(t);
    } catch {
      // skip unknown target
    }
  }
  return picked;
}

function inferDefaultCraftTargets(
  slot: string,
  pool: ModPoolSpec,
  ilvl: number,
  opts?: BuildCraftCandidatesOptions,
): string[] {
  const s = slot.toLowerCase();
  const isCi = Boolean(opts?.isCi);
  const poolCls = pool.itemClass.toLowerCase();
  const chaosNeeded = !isCi && (opts?.baseline?.chaosRes ?? 75) < 75;
  const defMod = isCi ? "maximum Energy Shield" : "maximum Life";
  const resMod = chaosNeeded ? "Chaos Resistance" : "Fire Resistance";

  let desired: string[];
  if (/\bwand\b/.test(poolCls)) {
    desired = ["+3 spell skills", "Spell Damage"];
  } else if (/\bstaff|staves\b/.test(poolCls) && !/quarterstaff|warstaff/.test(poolCls)) {
    desired = ["+4 spell skills", "Spell Damage"];
  } else if (/\bfoci|focus\b/.test(poolCls)) {
    desired = ["Spell Damage", "maximum Energy Shield"];
  } else if (s.startsWith("weapon 1")) {
    desired = ["% phys", "Attack Speed"];
  } else if (s.startsWith("boots")) {
    desired = ["Movement Speed", defMod];
  } else if (s.startsWith("amulet")) {
    desired = ["Spirit", defMod];
  } else if (s.startsWith("gloves")) {
    desired = opts?.isDot ? ["Attack Speed", defMod] : ["Critical Hit Chance", defMod];
  } else if (s.startsWith("ring") || s.startsWith("belt")) {
    desired = [defMod, resMod];
  } else {
    desired = [defMod, resMod];
  }

  const reachable = pickReachableTargets(pool, ilvl, desired, 2);
  if (reachable.length > 0) return reachable;
  return pickReachableTargets(pool, ilvl, [defMod, "Fire Resistance", "Cold Resistance", "Lightning Resistance", "Attack Speed", "Spell Damage"], 2);
}

function detectWrongElementRes(
  item: PobItemSlot,
  targets: readonly string[],
  baseline?: BuildBaseline,
): boolean {
  const explicits = (item.explicits ?? []).join("\n");
  if (!explicits) return false;
  const hasFire = /\+\d+% to Fire Resistance/i.test(explicits);
  const hasCold = /\+\d+% to Cold Resistance/i.test(explicits);
  const hasLight = /\+\d+% to Lightning Resistance/i.test(explicits);
  if (!hasFire && !hasCold && !hasLight) return false;

  if (baseline) {
    const fireOvercap = baseline.fireResOvercap ?? 0;
    const coldOvercap = baseline.coldResOvercap ?? 0;
    const lightOvercap = baseline.lightningResOvercap ?? 0;
    const needFire = baseline.fireRes < 75;
    const needCold = baseline.coldRes < 75;
    const needLight = baseline.lightningRes < 75;
    if ((hasFire && fireOvercap >= 10 && (needCold || needLight)) ||
        (hasCold && coldOvercap >= 10 && (needFire || needLight)) ||
        (hasLight && lightOvercap >= 10 && (needFire || needCold))) {
      return true;
    }
  }

  const targetText = targets.join(" ").toLowerCase();
  if (/fire resistance/i.test(targetText) && !hasFire && (hasCold || hasLight)) return true;
  if (/cold resistance/i.test(targetText) && !hasCold && (hasFire || hasLight)) return true;
  if (/lightning resistance/i.test(targetText) && !hasLight && (hasFire || hasCold)) return true;
  return false;
}

const CRAFT_PLAN_CACHE_MAX = 128;
const craftPlanCache = new Map<string, ReturnType<typeof computeCraftPlan>>();

function getCachedCraftPlan(
  pool: ModPoolSpec,
  ilvl: number,
  targets: readonly string[],
  buyEx: number | null,
  prices: CraftPrices | Record<string, number> | undefined,
  sims: number,
  seed: number,
  baseName: string,
): ReturnType<typeof computeCraftPlan> {
  const pricesKey = prices
    ? Object.entries(prices)
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([k, v]) => `${k}=${v}`)
        .join(",")
    : "";
  const baseKey = /breach\s+ring/i.test(baseName) ? baseName.toLowerCase() : "";
  const key = `${pool.itemClass}|${ilvl}|${baseKey}|${targets.join(",")}|${buyEx ?? "null"}|${sims}|${seed}|${pricesKey}`;
  const cached = craftPlanCache.get(key);
  if (cached) return cached;
  const computed = computeCraftPlan({
    pool,
    ilvl,
    targets: [...targets],
    buy_exalted: buyEx,
    prices,
    sims,
    seed,
    includeEssences: true,
    baseName,
  });
  if (craftPlanCache.size >= CRAFT_PLAN_CACHE_MAX) {
    const firstKey = craftPlanCache.keys().next().value;
    if (firstKey !== undefined) craftPlanCache.delete(firstKey);
  }
  craftPlanCache.set(key, computed);
  return computed;
}

/**
 * Computes real crafting EV ("Craft from scratch" via `computeCraftPlan`) and mid-craft
 * completion advice ("Finish/Upgrade current" via `adviseMidCraft`) for a gear slot.
 */
export function buildCraftAndFinishCandidates(
  slot: string,
  currentItem: PobItemSlot | null | undefined,
  targets: readonly string[] = [],
  opts: BuildCraftCandidatesOptions = {},
): CraftAndFinishResult {
  const exPerDiv = Math.max(1, opts.exPerDiv ?? DEFAULT_EX_PER_DIV);
  const ilvl = opts.ilvl ?? (currentItem?.ilvl && currentItem.ilvl >= 70 ? currentItem.ilvl : 82);
  const baseName = opts.baseName ?? (currentItem?.base || slotPoolFallback(slot, currentItem, opts));
  const pool =
    opts.pool ??
    (currentItem?.base ? resolveBundledModPool(currentItem.base, opts.dataPath) : null) ??
    (opts.baseName ? resolveBundledModPool(opts.baseName, opts.dataPath) : null) ??
    resolveBundledModPool(slotPoolFallback(slot, currentItem, opts), opts.dataPath);

  if (!pool) {
    return { slot, targets: [...targets], craft_from_scratch: null, finish_current: null, candidates: [] };
  }

  const effectiveTargets =
    targets.length > 0 ? [...targets] : inferDefaultCraftTargets(slot, pool, ilvl, opts);
  if (effectiveTargets.length === 0) {
    return { slot, targets: [], craft_from_scratch: null, finish_current: null, candidates: [] };
  }

  const buyEx = opts.buyDiv !== undefined && opts.buyDiv !== null ? opts.buyDiv * exPerDiv : null;
  const est: SlotCandidate["estimationMethod"] =
    opts.estimatedDpsDeltaPct !== undefined || opts.estimatedEhpDeltaPct !== undefined
      ? "user_supplied"
      : "pob_engine_required";
  const candidates: SlotCandidate[] = [];
  let craftFromScratch: CraftFromScratchEstimate | null = null;
  let finishCurrent: FinishCurrentEstimate | null = null;

  try {
    const plan = getCachedCraftPlan(
      pool,
      ilvl,
      effectiveTargets,
      buyEx,
      opts.prices,
      opts.sims ?? 400,
      opts.seed ?? 1337,
      baseName,
    );
    if (plan.reachable !== false && Number.isFinite(plan.expected_cost_exalted) && plan.expected_cost_exalted >= 0) {
      const expectedDiv = Math.max(0.05, round(plan.expected_cost_exalted / exPerDiv, 2));
      const p50Div = Math.max(0.05, round(plan.p50_exalted / exPerDiv, 2));
      const p80Div = Math.max(0.05, round(plan.p80_exalted / exPerDiv, 2));
      const varianceBadge = computeVarianceBadge(expectedDiv, p50Div, p80Div);
      const slug = slot.toLowerCase().replace(/[^a-z0-9]+/g, "-");
      const label =
        opts.craftLabel ??
        `Craft ${baseName} (${effectiveTargets.slice(0, 2).join(" + ")}, ~${expectedDiv} div EV)`;
      const candidate: SlotCandidate = {
        id: opts.craftCandidateId ?? `craft-${slug}`,
        slot,
        label,
        source: "craft",
        costDiv: expectedDiv,
        deltaDpsPct: opts.estimatedDpsDeltaPct ?? null,
        deltaEhpPct: opts.estimatedEhpDeltaPct ?? null,
        ...(opts.deltaChaosRes ? { deltaChaosRes: opts.deltaChaosRes } : {}),
        ...(opts.deltaSpirit ? { deltaSpirit: opts.deltaSpirit } : {}),
        estimationMethod: est,
        p50Div,
        p80Div,
        varianceBadge,
        notes: `Craft EV ${expectedDiv} div (p50 ${p50Div} div, p80 ${p80Div} div, ${varianceBadge} variance).${est === "pob_engine_required" ? " PoB2 engine required for DPS/EHP deltas." : ""}`,
      };
      craftFromScratch = {
        slot,
        base: baseName,
        ilvl,
        targets: effectiveTargets,
        expected_cost_div: expectedDiv,
        p50_div: p50Div,
        p80_div: p80Div,
        variance_badge: varianceBadge,
        recommended_strategy: plan.recommended_strategy,
        candidate,
      };
      candidates.push(candidate);
    }
  } catch {
    // Gracefully skip if mod pool / targets cannot be planned.
  }

  if (
    !opts.skipFinishCurrent &&
    currentItem &&
    /^rare$/i.test(currentItem.rarity) &&
    !currentItem.corrupted &&
    currentItem.raw.trim()
  ) {
    const hasWrongEle = detectWrongElementRes(currentItem, effectiveTargets, opts.baseline);
    const explicitCount = (currentItem.explicits ?? []).length;
    if (explicitCount < 6 || hasWrongEle) {
      try {
        const itemText = pobItemToCtrlCText(currentItem, ilvl);
        const mid = adviseMidCraft({
          item_text: itemText,
          pool,
          targets: effectiveTargets,
          buy_exalted: buyEx,
          prices: opts.prices,
        });
        const hasOpenSlots = mid.open_prefixes > 0 || mid.open_suffixes > 0;
        if ((hasOpenSlots || hasWrongEle) && Number.isFinite(mid.expected_remaining_exalted)) {
          const expectedDiv = Math.max(0.02, round(mid.expected_remaining_exalted / exPerDiv, 2));
          const slug = slot.toLowerCase().replace(/[^a-z0-9]+/g, "-");
          const stepSummary = mid.recommended_action.replace(/\s+/g, " ").trim();
          const openTag = hasOpenSlots ? `${mid.open_prefixes}P/${mid.open_suffixes}S open` : "wrong-element res";
          const label =
            opts.finishLabel ??
            `Finish current ${currentItem.name || baseName} (${openTag}: ${stepSummary.slice(0, 48)})`;
          const candidate: SlotCandidate = {
            id: opts.finishCandidateId ?? `finish-${slug}`,
            slot,
            label,
            source: "craft",
            costDiv: expectedDiv,
            deltaDpsPct: opts.estimatedDpsDeltaPct !== undefined ? Math.max(3, Math.round(opts.estimatedDpsDeltaPct * 0.65)) : null,
            deltaEhpPct: opts.estimatedEhpDeltaPct !== undefined ? Math.max(2, Math.round(opts.estimatedEhpDeltaPct * 0.65)) : null,
            ...(opts.deltaChaosRes ? { deltaChaosRes: Math.round(opts.deltaChaosRes * 0.65) } : {}),
            estimationMethod: est,
            notes: `Mid-craft finish EV ${expectedDiv} div (${Math.round(mid.expected_remaining_exalted)} ex): ${truncateLabelAtWord(stepSummary, 64)}`,
          };
          finishCurrent = {
            slot,
            base: baseName,
            ilvl,
            targets: effectiveTargets,
            expected_cost_div: expectedDiv,
            step: stepSummary,
            open_prefixes: mid.open_prefixes,
            open_suffixes: mid.open_suffixes,
            has_wrong_element_res: hasWrongEle,
            candidate,
          };
          candidates.push(candidate);
        }
      } catch {
        // Gracefully skip mid-craft if item text cannot be mapped cleanly to mod pool.
      }
    }
  }

  return {
    slot,
    targets: effectiveTargets,
    craft_from_scratch: craftFromScratch,
    finish_current: finishCurrent,
    candidates,
  };
}

/**
 * Synthesizes budget-spanning fallback candidates from baseline numbers alone when no full
 * PoB build or caller-supplied candidate list is available.
 */
export function synthesizeBaselineCandidates(
  baseline: BuildBaseline,
  _opts: { exPerDiv?: number; craftPrices?: CraftPrices | Record<string, number> } = {},
): SlotCandidate[] {
  const out: SlotCandidate[] = [];
  const est = "pob_engine_required" as const;
  const setupNote = "PoB2 engine required for simulated DPS/EHP deltas and live pricing for div cost.";

  if (baseline.fireRes < 75) {
    out.push({
      id: "rune-fire",
      slot: "Socket: Fire",
      label: "Desert Rune (+14% Fire Res)",
      source: "rune",
      costDiv: null,
      deltaDpsPct: null,
      deltaEhpPct: null,
      deltaFireRes: 14,
      estimationMethod: est,
      notes: `Closes Fire Resistance gap (${Math.round(baseline.fireRes)}% -> ${Math.min(75, Math.round(baseline.fireRes) + 14)}%). ${setupNote}`,
    });
  }
  if (baseline.coldRes < 75) {
    out.push({
      id: "rune-cold",
      slot: "Socket: Cold",
      label: "Glacial Rune (+14% Cold Res)",
      source: "rune",
      costDiv: null,
      deltaDpsPct: null,
      deltaEhpPct: null,
      deltaColdRes: 14,
      estimationMethod: est,
      notes: `Closes Cold Resistance gap (${Math.round(baseline.coldRes)}% -> ${Math.min(75, Math.round(baseline.coldRes) + 14)}%). ${setupNote}`,
    });
  }
  if (baseline.lightningRes < 75) {
    out.push({
      id: "rune-light",
      slot: "Socket: Lightning",
      label: "Storm Rune (+14% Lightning Res)",
      source: "rune",
      costDiv: null,
      deltaDpsPct: null,
      deltaEhpPct: null,
      deltaLightningRes: 14,
      estimationMethod: est,
      notes: `Closes Lightning Resistance gap (${Math.round(baseline.lightningRes)}% -> ${Math.min(75, Math.round(baseline.lightningRes) + 14)}%). ${setupNote}`,
    });
  }

  const isCI =
    Boolean(baseline.isCi) || (baseline.life === 1 && (baseline.es ?? 0) >= 500) || baseline.chaosRes >= 100;
  if (!isCI && baseline.chaosRes < 75) {
    const gap = Math.max(1, 75 - Math.round(baseline.chaosRes));
    out.push({
      id: "core-chaos-quick",
      slot: "Socket: Chaos",
      label: `Soul Core of Tacati (+13% Chaos Res, closes ${Math.min(13, gap)}% of ${gap}% gap)`,
      source: "rune",
      costDiv: null,
      deltaDpsPct: null,
      deltaEhpPct: null,
      deltaChaosRes: 13,
      estimationMethod: est,
      notes: `Reduces incoming Chaos damage via armour socket. ${setupNote}`,
    });
    if (gap > 7) {
      out.push({
        id: "ring-chaos-early",
        slot: "Ring 2",
        label: "Chaos-Res + Defence/Damage Rare Ring",
        source: "trade",
        costDiv: null,
        deltaDpsPct: null,
        deltaEhpPct: null,
        deltaChaosRes: Math.min(gap, 25),
        estimationMethod: est,
        notes: `Closes remaining Chaos Resistance deficit on suffixes. ${setupNote}`,
      });
    }
  }

  const physGap =
    (baseline.physMaxHit ?? 0) > 0 &&
    (baseline.eleMaxHit ?? 0) > 0 &&
    baseline.physMaxHit! < baseline.eleMaxHit! * 0.5;
  if (physGap) {
    out.push(
      {
        id: "phys-mit-quick",
        slot: "Defence Mitigation",
        label: "Physical Mitigation Tuning (Armour/Block passives or Iron/Body Runes)",
        source: "passive",
        costDiv: null,
        deltaDpsPct: null,
        deltaEhpPct: null,
        estimationMethod: est,
        notes: `Addresses ${baseline.physMaxHit} Phys max hit vs ${baseline.eleMaxHit} Ele max hit. ${setupNote}`,
      },
      {
        id: "phys-mit-pinnacle",
        slot: "Defence Mitigation",
        label: "High-Armour / Phys-taken-as-Elemental Base Upgrade",
        source: "trade",
        costDiv: null,
        deltaDpsPct: null,
        deltaEhpPct: null,
        estimationMethod: est,
        notes: `Raises Physical one-shot threshold for Pinnacle boss slams. ${setupNote}`,
      },
    );
  }

  if (baseline.spirit !== undefined && baseline.spirit > 0 && baseline.spirit < 100) {
    out.push({
      id: "spirit-amulet-early",
      slot: "Amulet",
      label: "+40–50 Spirit Amulet Upgrade (hits next reservation breakpoint)",
      source: "trade",
      costDiv: null,
      deltaDpsPct: null,
      deltaEhpPct: null,
      deltaSpirit: 45,
      estimationMethod: est,
      notes: `Unlocks an extra 30-Spirit aura or Herald. ${setupNote}`,
    });
  }

  out.push(
    {
      id: "gem-qual-quick",
      slot: "Skill Gems",
      label: "20% Gem Quality & Optimal Support/Anoint Tune-up",
      source: "trade",
      costDiv: null,
      deltaDpsPct: null,
      deltaEhpPct: null,
      estimationMethod: est,
      notes: `In 1.0.0 the Hooded One can reshape Skill and Support Gems into uncut gems of matching type and level for Gold. ${setupNote}`,
    },
    {
      id: "jewel-early",
      slot: "Jewel Slot",
      label: isCI
        ? "4-Mod ilvl 80+ Rare Jewel (build-matched scaling + Max ES)"
        : "4-Mod ilvl 80+ Rare Jewel (build-matched scaling + Res)",
      source: "trade",
      costDiv: null,
      deltaDpsPct: null,
      deltaEhpPct: null,
      estimationMethod: est,
      notes: `Verify exact jewel value against your passive tree. ${setupNote}`,
    },
    {
      id: "weapon-pinnacle",
      slot: "Weapon 1",
      label: "Higher-Tier Endgame Weapon Upgrade (matched to build weapon class)",
      source: "trade",
      costDiv: null,
      deltaDpsPct: null,
      deltaEhpPct: null,
      estimationMethod: est,
      notes: `Provide a full PoB2 build to derive the exact weapon base and mod targets. ${setupNote}`,
    },
    {
      id: "jewelry-endgame",
      slot: "Amulet / Ring",
      label: isCI
        ? "Endgame Jewelry Upgrade (T1 Damage + Energy Shield + Res)"
        : "Endgame Jewelry Upgrade (T1 Damage + Life + Res)",
      source: "trade",
      costDiv: null,
      deltaDpsPct: null,
      deltaEhpPct: null,
      estimationMethod: est,
      notes: `Check live Trade2 pricing for your league. ${setupNote}`,
    },
  );

  return out;
}

/**
 * Generates realistic, slot-specific upgrade candidates across all 4 budget tiers directly from
 * a parsed PoB2 build's actual gear, empty slots, Kalandra's Touch interaction, socketed jewels,
 * resistances, physical max hit, and damage profile.
 */
export function synthesizeBuildUpgradeCandidates(
  build: ParsedPobBuild,
  baselineInput?: BuildBaseline,
  opts: { exPerDiv?: number; craftPrices?: CraftPrices | Record<string, number> } = {},
): SlotCandidate[] {
  const baseline = baselineInput ?? extractRoadmapBaseline(build);
  const exPerDiv = Math.max(1, opts.exPerDiv ?? DEFAULT_EX_PER_DIV);
  const audit = auditPobBuild(build);
  const out: SlotCandidate[] = [];
  const est = "pob_engine_required" as const;

  const isBleed = audit.stats.damage_breakdown.dominant_profile === "bleed_dot";
  const isDotProfile =
    isBleed ||
    audit.stats.damage_breakdown.dominant_profile === "ignite_dot" ||
    audit.stats.damage_breakdown.dominant_profile === "poison_dot" ||
    audit.stats.damage_breakdown.dominant_profile === "dot";
  const isCI = audit.stats.is_ci;
  const embraceTheNight = hasKeystoneMention(build, /\b(?:embrace[\s_]+the[\s_]+night|nightguard)\b/i);
  const arcaneArchery = hasKeystoneMention(build, /\barcane[\s_]+archery\b/i);

  // 1. Elemental resistance fixes
  if (baseline.fireRes < 75) {
    out.push({
      id: "rune-fire",
      slot: "Socket: Fire",
      label: "Desert Rune (+14% Fire Res)",
      source: "rune",
      costDiv: 0.05,
      deltaDpsPct: 0,
      deltaEhpPct: 6,
      deltaFireRes: 14,
      estimationMethod: est,
      notes: "Heuristic estimate (not PoB-simulated): immediate Fire Res cap fix.",
    });
  }
  if (baseline.coldRes < 75) {
    out.push({
      id: "rune-cold",
      slot: "Socket: Cold",
      label: "Glacial Rune (+14% Cold Res)",
      source: "rune",
      costDiv: 0.05,
      deltaDpsPct: 0,
      deltaEhpPct: 6,
      deltaColdRes: 14,
      estimationMethod: est,
      notes: "Heuristic estimate (not PoB-simulated): immediate Cold Res cap fix.",
    });
  }
  if (baseline.lightningRes < 75) {
    out.push({
      id: "rune-light",
      slot: "Socket: Lightning",
      label: "Storm Rune (+14% Lightning Res)",
      source: "rune",
      costDiv: 0.05,
      deltaDpsPct: 0,
      deltaEhpPct: 6,
      deltaLightningRes: 14,
      estimationMethod: est,
      notes: "Heuristic estimate (not PoB-simulated): immediate Lightning Res cap fix.",
    });
  }
  out.push(...buildFluxSwapCandidates(baseline, out, 75));

  // 2. Chaos resistance gap (including 69% -> 75% endgame cap)
  if (!isCI && baseline.chaosRes < 75) {
    const gap = Math.max(1, 75 - Math.round(baseline.chaosRes));
    out.push({
      id: "core-chaos-cap",
      slot: "Socket: Chaos",
      label: `Soul Core of Tacati (+13% Chaos Res, closes ${Math.round(baseline.chaosRes)}% -> ${Math.min(75, Math.round(baseline.chaosRes) + 13)}%)`,
      source: "rune",
      costDiv: 0.15,
      deltaDpsPct: 0,
      deltaEhpPct: gap <= 10 ? 5 : 8,
      deltaChaosRes: 13,
      estimationMethod: est,
      notes: "Heuristic estimate (not PoB-simulated): swaps 1 armour socket for +13% Chaos Res (note: if all sockets are occupied by high-value runes/idols, cap Chaos Res via Ring 2 or Weapon 2 instead).",
    });
  }

  // 3. Empty main-set off-hand with 1H main-hand (respecting active Weapon Set 2/3 when Set 1 is empty)
  const activeWeaponSet = build.activeWeaponSet ?? (build.useSecondWeaponSet ? 2 : 1);
  const weapon1 = build.items.find((i) => i.slot === "Weapon 1");
  const weapon2 = build.items.find((i) => i.slot === "Weapon 2");
  const activeAltSuffix = activeWeaponSet === 3 ? " Set 3" : activeWeaponSet === 2 ? " Swap" : null;
  const activeAltW1Slot = activeAltSuffix ? `Weapon 1${activeAltSuffix}` : null;
  const activeAltW2Slot = activeAltSuffix ? `Weapon 2${activeAltSuffix}` : null;
  const weapon1Alt = activeAltW1Slot ? build.items.find((i) => i.slot === activeAltW1Slot) : undefined;
  const weapon2Alt = activeAltW2Slot ? build.items.find((i) => i.slot === activeAltW2Slot) : undefined;
  const swapSetIsPrimary =
    activeWeaponSet !== 1 && !weapon1 && !weapon2 && Boolean(weapon1Alt || weapon2Alt);
  const activeWeapon1 = swapSetIsPrimary ? weapon1Alt : weapon1;
  const activeWeapon2 = swapSetIsPrimary ? weapon2Alt : weapon2;
  const activeWeapon1Slot = swapSetIsPrimary && activeAltW1Slot ? activeAltW1Slot : "Weapon 1";
  const activeWeapon2Slot = swapSetIsPrimary && activeAltW2Slot ? activeAltW2Slot : "Weapon 2";
  const inactiveWeapon2Swap = swapSetIsPrimary ? weapon2 : (weapon2Alt ?? build.items.find((i) => i.slot === "Weapon 2 Swap"));

  const hasRecognizedOffHand = Boolean(activeWeapon2 && (isValidOffHandBase(activeWeapon2.base) || activeWeapon2.base.length > 0));
  const weapon1IsWand = Boolean(activeWeapon1 && isWandBase(activeWeapon1.base));
  const giantsBlood = hasGiantsBloodKeystone(build);
  const weapon1IsGiantsBlood2H = Boolean(
    giantsBlood && activeWeapon1 && isGiantsBloodOneHandableBase(activeWeapon1.base),
  );
  const weapon2EmptyWith1H = Boolean(
    activeWeapon1 &&
      (isOneHandedWeaponBase(activeWeapon1.base) || weapon1IsGiantsBlood2H) &&
      !hasRecognizedOffHand &&
      (build.emptySlots?.includes(activeWeapon2Slot) || build.items.length >= 4),
  );
  if (weapon2EmptyWith1H) {
    const swapNote = inactiveWeapon2Swap ? ` (${inactiveWeapon2Swap.slot} currently holds ${inactiveWeapon2Swap.name})` : "";
    const defStatsQuick = isCI ? "+25% Block, +160 Energy Shield" : "+25% Block, +80 Life, +15% Chaos Res";
    const defStatsEarly = isCI ? "+38% Block toward 50% cap, +300 Energy Shield" : "+38% Block toward 50% cap, +140 Life, +22% Chaos Res";
    const defStatsPinnacle = isCI ? "Energy Shield + Block + Phys mitigation" : "Life + Chaos Res + Phys mitigation";
    if (weapon1IsWand) {
      out.push(
        {
          id: "offhand-focus-quick",
          slot: activeWeapon2Slot,
          label: `Budget Caster Focus / Crest Shield in empty ${activeWeapon2Slot} (${isCI ? "+160 Energy Shield" : "+80 Life, +15% Chaos Res"}, Cast Speed)`,
          source: "trade",
          costDiv: 0.35,
          deltaDpsPct: 8,
          deltaEhpPct: 14,
          deltaChaosRes: isCI ? 0 : 15,
          estimationMethod: est,
          notes: `Heuristic estimate (not PoB-simulated): fills empty main-set off-hand next to 1H ${activeWeapon1!.name}${swapNote}; Focus rolls +1 all Spell Skills (Prefix) and more Spell/Ele Damage Prefixes, or Crest Shield adds Block.`,
        },
        {
          id: "offhand-focus-early",
          slot: activeWeapon2Slot,
          label: `Endgame Focus (+1 Spell Prefix + more Spell/Ele Prefixes) or Crest Shield in ${activeWeapon2Slot}`,
          source: "trade",
          costDiv: 1.8,
          deltaDpsPct: 14,
          deltaEhpPct: 22,
          deltaChaosRes: isCI ? 0 : 20,
          estimationMethod: est,
          notes: `Heuristic estimate (not PoB-simulated): 1.0.0 Focus caps at +1 all Spell Skill levels (Prefix — use Omen of Sinistral Exaltation) with more Spell/Elemental Damage Prefixes and Energy Shield.`,
        },
        {
          id: "offhand-pinnacle",
          slot: activeWeapon2Slot,
          label: `Pinnacle Focus (+1 Spell Prefix + High ES + Cast Speed) or Crest Shield in ${activeWeapon2Slot}`,
          source: "trade",
          costDiv: 9,
          deltaDpsPct: 20,
          deltaEhpPct: 30,
          deltaChaosRes: isCI ? 0 : 22,
          estimationMethod: est,
          notes: `Heuristic estimate (not PoB-simulated): Pinnacle-grade Focus or Crest Shield for empty ${activeWeapon2Slot}${swapNote}; verify in PoB whether main skill uses Weapon Set 1 or Set 2.`,
        },
      );
    } else {
      out.push(
        {
          id: "offhand-shield-quick",
          slot: activeWeapon2Slot,
          label: `Budget Tower Shield / Crest Shield / Targe in empty ${activeWeapon2Slot} (${defStatsQuick})`,
          source: "trade",
          costDiv: 0.35,
          deltaDpsPct: 0,
          deltaEhpPct: 18,
          deltaChaosRes: isCI ? 0 : 15,
          estimationMethod: est,
          notes: `Heuristic estimate (not PoB-simulated): fills empty main-set off-hand next to ${weapon1IsGiantsBlood2H ? "Giant's Blood 1-handed 2H" : "1H"} ${activeWeapon1!.name}${swapNote}; PoE2 1.0.0 Shields split into Tower Shields, Crest Shields, and Targes (Parry) alongside Bucklers${weapon1IsGiantsBlood2H ? " (note Giant's Blood triples Martial Weapon attribute requirements)" : ""}.`,
        },
        {
          id: "offhand-shield-early",
          slot: activeWeapon2Slot,
          label: `Endgame ${isCI ? "Crest Shield / Focus" : "Tower Shield / Targe"}/Block in ${activeWeapon2Slot} (${defStatsEarly})`,
          source: "trade",
          costDiv: 1.8,
          deltaDpsPct: 0,
          deltaEhpPct: 32,
          deltaChaosRes: isCI ? 0 : 22,
          estimationMethod: est,
          notes: `Heuristic estimate (not PoB-simulated): fills empty ${activeWeapon2Slot}${swapNote} for major Physical max-hit protection and Block mitigation.`,
        },
        {
          id: "offhand-pinnacle",
          slot: activeWeapon2Slot,
          label: `High-Armour Tower/Crest Shield or Targe (${defStatsPinnacle}) / Sceptre in ${activeWeapon2Slot}`,
          source: "trade",
          costDiv: 9,
          deltaDpsPct: 5,
          deltaEhpPct: 44,
          deltaChaosRes: isCI ? 0 : 24,
          estimationMethod: est,
          notes: `Heuristic estimate (not PoB-simulated): Pinnacle-grade off-hand for empty ${activeWeapon2Slot}${swapNote}; verify in PoB whether main skill uses Weapon Set 1 or Set 2.`,
        },
        {
          id: "offhand-endgame",
          slot: activeWeapon2Slot,
          label: `Chase Double-Corrupted Shield / Targe / Off-Hand ${isCI ? "Focus" : "Sceptre"} in ${activeWeapon2Slot}`,
          source: "trade",
          costDiv: 45,
          deltaDpsPct: 10,
          deltaEhpPct: 58,
          deltaChaosRes: isCI ? 0 : 25,
          estimationMethod: est,
          notes: `Heuristic estimate (not PoB-simulated): Endgame ceiling off-hand in ${activeWeapon2Slot}${swapNote}; verify exact DPS/EHP gain in PoB.`,
        },
      );
    }
  } else if (activeWeapon1 && isBowBase(activeWeapon1.base) && arcaneArchery && !hasRecognizedOffHand) {
    out.push({
      id: "offhand-arcane-archery-wand",
      slot: activeWeapon2Slot,
      label: `Arcane Archery Wand (+3/+4 Spell Prefix, 50% reduced Wand bonuses) or Quiver in ${activeWeapon2Slot}`,
      source: "trade",
      costDiv: 4.5,
      deltaDpsPct: 12,
      deltaEhpPct: 4,
      estimationMethod: est,
      notes: "Heuristic estimate (not PoB-simulated): Arcane Archery lets you equip a Wand alongside a Bow (with 50% reduced bonuses from the Wand).",
    });
  } else if (activeWeapon2 && activeWeapon2.rarity === "rare" && isFocusBase(activeWeapon2.base) && build.level >= 75) {
    out.push({
      id: "offhand-focus-pinnacle",
      slot: activeWeapon2Slot,
      label: `Upgrade ${activeWeapon2.name} (${activeWeapon2.base}): +1 Spell Prefix + more Spell/Ele Prefixes + ES`,
      source: "trade",
      costDiv: 6.5,
      deltaDpsPct: 11,
      deltaEhpPct: 8,
      estimationMethod: est,
      notes: "Heuristic estimate (not PoB-simulated): in 1.0.0 Focus +1 all Spell Skill levels is a Prefix (use Omen of Sinistral Exaltation) and spell/elemental damage prefixes grant more damage.",
    });
  }

  // 4. Physical max-hit weakness (independent of off-hand slot so even 2H builds get Phys mitigation options)
  const physMax = audit.stats.max_hits.physical;
  const eleMax = Math.min(
    ...[audit.stats.max_hits.fire, audit.stats.max_hits.cold, audit.stats.max_hits.lightning].filter((v) => v > 0),
  );
  if (physMax > 0 && Number.isFinite(eleMax) && eleMax > 0 && (physMax < eleMax * 0.45 || (build.level >= 85 && physMax < 10_000))) {
    out.push(
      {
        id: "phys-mit-quick",
        slot: "Defence Mitigation",
        label: `Physical Mitigation Adjustment (Armour/Phys-DR passives or Charm/Flask tuning for ${physMax.toLocaleString()} Phys max hit)`,
        source: "passive",
        costDiv: 0.35,
        deltaDpsPct: 0,
        deltaEhpPct: 10,
        estimationMethod: est,
        notes: `Heuristic estimate (not PoB-simulated): closes ${physMax.toLocaleString()} Phys vs ${eleMax.toLocaleString()} Ele max-hit gap.`,
      },
      {
        id: "phys-mit-pinnacle",
        slot: "Defence Mitigation",
        label: `Physical-Taken-as-Elemental / High-Armour Defensive Upgrade`,
        source: "trade",
        costDiv: 8.5,
        deltaDpsPct: 0,
        deltaEhpPct: 22,
        estimationMethod: est,
        notes: `Heuristic estimate (not PoB-simulated): converts/mitigates Physical boss slams on a ${audit.stats.armour.toLocaleString()} Armour, ${audit.stats.block_chance}% Block character.`,
      },
    );
  }

  // 5. Kalandra's Touch mirrored ring (2x leverage!)
  const ring1 = build.items.find((i) => i.slot === "Ring 1");
  const ring2 = build.items.find((i) => i.slot === "Ring 2");
  const kalandraMirrored =
    ring1 && /kalandra'?s touch/i.test(ring1.name)
      ? ring2
      : ring2 && /kalandra'?s touch/i.test(ring2.name)
        ? ring1
        : null;

  if (kalandraMirrored) {
    const rSlot = kalandraMirrored.slot;
    const rLabel = `${kalandraMirrored.name} (${kalandraMirrored.base})`;
    const lockedUnset = isUnsetRing(kalandraMirrored);
    const unsetNote = lockedUnset ? " Unset Ring base locked (+1 Skill Slot) — keep Unset Ring base." : "";
    const chaosNeedPerRing = !isCI && baseline.chaosRes < 75 ? Math.ceil((75 - baseline.chaosRes) / 2) : 0;
    const chaosNote = chaosNeedPerRing > 0 ? ` +${chaosNeedPerRing}% Chaos Res on ring = +${chaosNeedPerRing * 2}% total (caps 75%)` : "";
    const defAffix = isCI ? "Energy Shield" : "Life";
    const pinnacleCraftTargets = isCI
      ? ["maximum Energy Shield", "Attack Speed"]
      : ["T1 maximum Life", "T1 Chaos Resistance"];
    const endgameCraftTargets = isCI
      ? ["T1 maximum Energy Shield", "T1 Attack Speed", "T1 Fire Resistance"]
      : ["T1 maximum Life", "T1 Attack Speed", "T1 Chaos Resistance"];
    const kalandraPinnacle = buildCraftAndFinishCandidates(rSlot, kalandraMirrored, pinnacleCraftTargets, {
      baseName: lockedUnset ? "Unset Ring" : (kalandraMirrored.base || "Prismatic Ring"),
      ilvl: 82,
      exPerDiv,
      prices: opts.craftPrices,
      isCi: isCI,
      isDot: isDotProfile,
      baseline,
      deltaChaosRes: isCI ? 0 : chaosNeedPerRing > 0 ? Math.max(12, chaosNeedPerRing * 2 + 4) : 10,
      craftCandidateId: "kalandra-ring-pinnacle",
      craftLabel: `Craft Pinnacle ${rSlot}${lockedUnset ? " (Unset Ring base locked)" : ""} (2x via Kalandra's Touch): ${pinnacleCraftTargets.join(" + ")}`,
    });
    const kalandraEndgame = buildCraftAndFinishCandidates(rSlot, null, endgameCraftTargets, {
      baseName: lockedUnset ? "Unset Ring" : (kalandraMirrored.base || "Breach Ring"),
      ilvl: 82,
      exPerDiv,
      prices: opts.craftPrices,
      isCi: isCI,
      isDot: isDotProfile,
      baseline,
      deltaChaosRes: isCI ? 0 : 16,
      craftCandidateId: "kalandra-ring-endgame",
      craftLabel: `Craft Endgame ${rSlot}${lockedUnset ? " (Unset Ring base locked)" : ""} (2x via Kalandra's Touch): ${endgameCraftTargets.join(" + ")}`,
    });
    out.push(
      {
        id: "kalandra-ring-early",
        slot: rSlot,
        label: `Upgrade mirrored ${rSlot}${lockedUnset ? " (keep Unset Ring base)" : ""} (2x via Kalandra's Touch): ${isCI ? "Energy Shield + flat Phys + Attack Speed" : "higher Chaos Res + flat Phys + Life"}`,
        source: "trade",
        costDiv: 2,
        deltaDpsPct: 4.5,
        deltaEhpPct: 7,
        deltaChaosRes: isCI ? 0 : chaosNeedPerRing > 0 ? chaosNeedPerRing * 2 + 2 : 6,
        estimationMethod: est,
        notes: `Heuristic estimate (not PoB-simulated): Kalandra's Touch doubles every mod on ${rLabel}.${chaosNote}${unsetNote}`,
      },
      kalandraPinnacle.craft_from_scratch?.candidate ?? {
        id: "kalandra-ring-pinnacle",
        slot: rSlot,
        label: `Pinnacle ${rSlot}${lockedUnset ? " (keep Unset Ring base)" : ""} (2x via Kalandra's Touch): T1 flat Phys + Attack Speed + ${defAffix}${isCI ? "" : " + T1 Chaos Res"}`,
        source: "craft",
        costDiv: 10,
        deltaDpsPct: 12,
        deltaEhpPct: 12,
        deltaChaosRes: isCI ? 0 : chaosNeedPerRing > 0 ? Math.max(12, chaosNeedPerRing * 2 + 4) : 10,
        estimationMethod: est,
        notes: `Heuristic estimate (not PoB-simulated): replaces ${rLabel} with clean 6-mod ${lockedUnset ? "Unset Ring" : "ring"} doubled by Kalandra's Touch; verify exact Bleed/Hit scaling in PoB.${unsetNote}`,
      },
      kalandraEndgame.craft_from_scratch?.candidate ?? {
        id: "kalandra-ring-endgame",
        slot: rSlot,
        label: `Chase Endgame ${rSlot}${lockedUnset ? " (keep Unset Ring base)" : ""} (2x via Kalandra's Touch): T1 flat Phys + T1 Attack Speed + T1 ${defAffix}${isCI ? "" : " + T1 Chaos Res"} + Catalyst`,
        source: "craft",
        costDiv: 65,
        deltaDpsPct: 24,
        deltaEhpPct: 18,
        deltaChaosRes: isCI ? 0 : 16,
        estimationMethod: est,
        notes: `Heuristic estimate (not PoB-simulated): highest-leverage 50+ div upgrade because Kalandra's Touch mirrors all mods onto Ring 1.${unsetNote}`,
      },
    );
    if (kalandraPinnacle.finish_current) {
      const fin = kalandraPinnacle.finish_current.candidate;
      out.push(
        lockedUnset
          ? {
              ...fin,
              label: /unset\s+ring/i.test(fin.label)
                ? fin.label
                : `[Keep Unset Ring base] ${fin.label}`,
              notes: fin.notes ? `${unsetNote.trim()} ${fin.notes}` : unsetNote.trim(),
            }
          : fin,
      );
    }
  }

  // 6. Weak / low-ilvl socketed jewels (e.g. Eagle Hope ilvl 53 with 10% increased Elemental Damage on a 96.5% bleed build)
  const flaggedJewels = audit.jewel_summary.filter((j) => j.flags.length > 0);
  if (flaggedJewels.length > 0) {
    const worst = flaggedJewels[0]!;
    const jSlot = `Jewel: ${worst.name}`;
    const modContext = isBleed
      ? "Faster Damaging Ailments + Ailment Magnitude + Spear/Attack Damage"
      : isDotProfile
        ? `Ailment Magnitude + Faster Damaging Ailments + Increased Damage + ${isCI ? "Maximum Energy Shield" : "Resistances"}`
        : `Critical Damage Bonus + Increased Damage + Attack/Cast Speed + ${isCI ? "Maximum Energy Shield" : "Resistances"}`;
    const pinnacleNote = isDotProfile
      ? "Heuristic estimate (not PoB-simulated): matches endgame 1.0.0 jewel tier (16-18% Ailment Magnitude + Faster Damaging Ailments + 55%+ Prefix Effect); verify in PoB."
      : `Heuristic estimate (not PoB-simulated): matches endgame 1.0.0 jewel tier (Critical Damage Bonus + Increased Damage + Attack/Cast Speed + ${isCI ? "Maximum Energy Shield" : "Resistances"}); verify in PoB.`;
    out.push(
      {
        id: "jewel-replace-quick",
        slot: jSlot,
        label: `Replace ${worst.name} (${worst.base}, ilvl ${worst.ilvl}) with clean ilvl 78+ 3-mod ${worst.base}`,
        source: "trade",
        costDiv: 0.45,
        deltaDpsPct: 3.5,
        deltaEhpPct: 0,
        estimationMethod: est,
        notes: `Heuristic estimate (not PoB-simulated): replaces flagged jewel (${worst.flags.join("; ")}) with ${modContext}.`,
      },
      {
        id: "jewel-replace-early",
        slot: jSlot,
        label: `Replace ${worst.name} (ilvl ${worst.ilvl}) with ilvl 80+ 4-mod ${worst.base} (${modContext})`,
        source: "trade",
        costDiv: 1.8,
        deltaDpsPct: 7,
        deltaEhpPct: 1,
        estimationMethod: est,
        notes: `Heuristic estimate (not PoB-simulated): eliminates low-ilvl/dead jewel affixes (${worst.flags.join("; ")}).`,
      },
      {
        id: "jewel-replace-pinnacle",
        slot: jSlot,
        label: `Replace ${worst.name} with High-Roll 4-Mod + Prefix Effect ${worst.base}`,
        source: "trade",
        costDiv: 8,
        deltaDpsPct: 11.5,
        deltaEhpPct: 1,
        estimationMethod: est,
        notes: pinnacleNote,
      },
      {
        id: "jewel-replace-endgame",
        slot: jSlot,
        label: `Replace ${worst.name} with Chase Corrupted 4-Mod / Time-Lost ${worst.base}`,
        source: "trade",
        costDiv: 35,
        deltaDpsPct: 16.5,
        deltaEhpPct: 2,
        estimationMethod: est,
        notes: "Heuristic estimate (not PoB-simulated): 50+ div jewel ceiling upgrade; verify exact gain in PoB.",
      },
    );
  }

  // 7. Active weapon upgrade (detect Level 19 vs Level 20 granted skill on unique weapons like Atziri's Contempt, or rare weapon upgrades)
  if (activeWeapon1) {
    const grantedSkillMatch = [...(activeWeapon1.implicits ?? []), ...(activeWeapon1.explicits ?? [])]
      .join("\n")
      .match(/Grants Skill:\s*Level\s+(\d+)\s+([^\n]+)/i);
    const grantedLv = grantedSkillMatch ? Number(grantedSkillMatch[1]) : null;
    const grantedSkillName = grantedSkillMatch ? grantedSkillMatch[2]!.trim() : null;

    if (grantedLv !== null && grantedLv < 20 && grantedSkillName) {
      out.push(
        {
          id: "weapon1-lv20-pinnacle",
          slot: activeWeapon1Slot,
          label: `Upgrade ${activeWeapon1.name} from Level ${grantedLv} -> Level 20 ${grantedSkillName}`,
          source: "trade",
          costDiv: 9.5,
          deltaDpsPct: 8.5,
          deltaEhpPct: 0,
          estimationMethod: est,
          notes: `Heuristic estimate (not PoB-simulated): current ${activeWeapon1Slot} grants Level ${grantedLv} ${grantedSkillName} (+1 skill level scales base damage & ailment magnitude).`,
        },
        {
          id: "weapon1-lv20-endgame",
          slot: activeWeapon1Slot,
          label: `Chase 2-Socket Double-Corrupted Level 20 ${activeWeapon1.name} (high Phys/AS rolls)`,
          source: "trade",
          costDiv: 55,
          deltaDpsPct: 16,
          deltaEhpPct: 0,
          estimationMethod: est,
          notes: `Heuristic estimate (not PoB-simulated): combines Level 20 ${grantedSkillName} with 2 rune sockets & top explicit rolls; verify in PoB.`,
        },
      );
    } else if (isWandBase(activeWeapon1.base)) {
      const wandCraft = buildCraftAndFinishCandidates(
        activeWeapon1Slot,
        activeWeapon1,
        ["+3 spell skills", "T1 Spell Damage", "T1 Cast Speed"],
        {
          baseName: activeWeapon1.base,
          ilvl: 82,
          exPerDiv,
          prices: opts.craftPrices,
          isCi: isCI,
          isDot: isDotProfile,
          baseline,
          estimatedDpsDeltaPct: 26,
          estimatedEhpDeltaPct: 0,
          craftCandidateId: "weapon1-endgame",
          craftLabel: `Craft Endgame ${activeWeapon1.base}: +3/+4 Spell Prefix + Spell Damage + Cast Speed`,
        },
      );
      out.push(
        {
          id: "weapon1-pinnacle",
          slot: activeWeapon1Slot,
          label: `Upgrade ${activeWeapon1.name} (${activeWeapon1.base}): +3/+4 Spell Prefix + more Spell/Ele Prefixes + Cast Speed`,
          source: "trade",
          costDiv: 9,
          deltaDpsPct: 14,
          deltaEhpPct: 0,
          estimationMethod: est,
          notes: "Heuristic estimate (not PoB-simulated): 1.0.0 Wand +Spell Gem levels (+3 all / +4 specific) are Prefixes (use Omen of Sinistral Exaltation), and spell/elemental damage prefixes grant more damage.",
        },
        wandCraft.craft_from_scratch?.candidate ?? {
          id: "weapon1-endgame",
          slot: activeWeapon1Slot,
          label: `Chase Endgame ${activeWeapon1.base}: +3 all / +4 specific Spell Prefix + more Spell/Ele Prefixes`,
          source: "craft",
          costDiv: 55,
          deltaDpsPct: 26,
          deltaEhpPct: 0,
          estimationMethod: est,
          notes: "Heuristic estimate (not PoB-simulated): 50+ div 1.0.0 Wand ceiling (+3/+4 Spell Prefix via Omen of Sinistral Exaltation + more Spell/Ele damage prefixes); verify in PoB.",
        },
      );
      if (wandCraft.finish_current) out.push(wandCraft.finish_current.candidate);
    } else if (isSpellStaffBase(activeWeapon1.base)) {
      const staffCraft = buildCraftAndFinishCandidates(
        activeWeapon1Slot,
        activeWeapon1,
        ["+4 spell skills", "T1 Spell Damage", "T1 Cast Speed"],
        {
          baseName: activeWeapon1.base,
          ilvl: 82,
          exPerDiv,
          prices: opts.craftPrices,
          isCi: isCI,
          isDot: isDotProfile,
          baseline,
          estimatedDpsDeltaPct: 26,
          estimatedEhpDeltaPct: 0,
          craftCandidateId: "weapon1-endgame",
          craftLabel: `Craft Endgame ${activeWeapon1.base}: +4/+5 Spell Prefix + Spell Damage + Cast Speed`,
        },
      );
      out.push(
        {
          id: "weapon1-pinnacle",
          slot: activeWeapon1Slot,
          label: `Upgrade ${activeWeapon1.name} (${activeWeapon1.base}): +4/+5 Spell Prefix + more Spell/Ele Prefixes + Cast Speed`,
          source: "trade",
          costDiv: 9,
          deltaDpsPct: 14,
          deltaEhpPct: 0,
          estimationMethod: est,
          notes: "Heuristic estimate (not PoB-simulated): 1.0.0 Staff +Spell Gem levels (+4 all / +5 specific) are Prefixes (use Omen of Sinistral Exaltation), and spell/elemental damage prefixes grant more damage.",
        },
        staffCraft.craft_from_scratch?.candidate ?? {
          id: "weapon1-endgame",
          slot: activeWeapon1Slot,
          label: `Chase Endgame ${activeWeapon1.base}: +4 all / +5 specific Spell Prefix + more Spell/Ele Prefixes`,
          source: "craft",
          costDiv: 55,
          deltaDpsPct: 26,
          deltaEhpPct: 0,
          estimationMethod: est,
          notes: "Heuristic estimate (not PoB-simulated): 50+ div 1.0.0 Staff ceiling (+4/+5 Spell Prefix via Omen of Sinistral Exaltation + more Spell/Ele damage prefixes); verify in PoB.",
        },
      );
      if (staffCraft.finish_current) out.push(staffCraft.finish_current.candidate);
    } else {
      const wpnCraft = buildCraftAndFinishCandidates(
        activeWeapon1Slot,
        activeWeapon1,
        ["T1 % phys", "T1 flat phys", "T1 Attack Speed"],
        {
          baseName: activeWeapon1.base,
          ilvl: 82,
          exPerDiv,
          prices: opts.craftPrices,
          isCi: isCI,
          isDot: isDotProfile,
          baseline,
          estimatedDpsDeltaPct: 26,
          estimatedEhpDeltaPct: 0,
          craftCandidateId: "weapon1-endgame",
          craftLabel: `Craft Endgame ${activeWeapon1.base} (T1 % Phys + Flat Phys + Attack Speed)`,
        },
      );
      out.push(
        {
          id: "weapon1-pinnacle",
          slot: activeWeapon1Slot,
          label: `Upgrade ${activeWeapon1.name} (${activeWeapon1.base}) — higher DPS / roll quality`,
          source: "trade",
          costDiv: 9,
          deltaDpsPct: 14,
          deltaEhpPct: 0,
          estimationMethod: est,
          notes: "Heuristic estimate (not PoB-simulated): 10 div tier primary weapon upgrade; verify exact gain in PoB.",
        },
        wpnCraft.craft_from_scratch?.candidate ?? {
          id: "weapon1-endgame",
          slot: activeWeapon1Slot,
          label: `Chase Endgame ${activeWeapon1.base} Upgrade (50+ div tier)`,
          source: "craft",
          costDiv: 55,
          deltaDpsPct: 26,
          deltaEhpPct: 0,
          estimationMethod: est,
          notes: "Heuristic estimate (not PoB-simulated): 50+ div weapon ceiling upgrade; verify in PoB.",
        },
      );
      if (wpnCraft.finish_current) out.push(wpnCraft.finish_current.candidate);
    }
  }

  // 8. Main skill support link gap (< 5 supports on lv80+; skip Ascendancy/item-granted skills)
  const mainGroup =
    (build.mainSkillGroup != null ? build.skillGroups[build.mainSkillGroup] : undefined) ??
    build.skillGroups.find((g) => g.enabled && g.gems.some((gm) => gm.name === build.mainSkill));
  const supportCount = mainGroup ? mainGroup.gems.filter((g) => g.enabled && g.isSupport).length : 0;
  if (mainGroup && supportCount < 5 && build.level >= 80 && !isAutoScaledGrantedSkill(mainGroup, build.mainSkill)) {
    out.push({
      id: "main-skill-6link",
      slot: "Main Skill Links",
      label: `Upgrade ${build.mainSkill ?? "Main Skill"} to 5 Supports (Perfect Jeweller's Orb)`,
      source: "trade",
      costDiv: 1.5,
      deltaDpsPct: 30,
      deltaEhpPct: 0,
      estimationMethod: est,
      notes: "Heuristic estimate (not PoB-simulated): adding a 5th optimal support gem is typically +25% to +35% more DPS; in 1.0.0 the Hooded One can reshape Skill and Support Gems into uncut gems of matching type and level for Gold.",
    });
  }

  // 9. Low Spirit gap (suppressed when Embrace the Night sets Spirit to 0 for Nightguard)
  if (!embraceTheNight && baseline.spirit !== undefined && baseline.spirit > 0 && baseline.spirit < 100 && build.level >= 70) {
    out.push({
      id: "spirit-amulet",
      slot: "Amulet",
      label: "+45 Spirit Amulet / Body Armour Upgrade (next 30/60 Spirit breakpoint)",
      source: "trade",
      costDiv: 1.6,
      deltaDpsPct: 10,
      deltaEhpPct: 6,
      deltaSpirit: 45,
      estimationMethod: est,
      notes: "Heuristic estimate (not PoB-simulated): unlocks an extra persistent aura/Herald.",
    });
  }

  // 10. Gloves & Body Armour 1.0.0 scaling (Gloves roll Critical Hit Chance; Body Armour T1 Life buffed to +225-250)
  const gloves = build.items.find((i) => i.slot === "Gloves");
  if (gloves && gloves.rarity === "rare" && build.level >= 75) {
    const hasGloveCrit = (gloves.explicits ?? []).some((m) => /\bcritical\s+(?:hit\s+)?chance\b/i.test(m));
    const lowIlvlGloves = gloves.ilvl !== undefined && gloves.ilvl > 0 && gloves.ilvl < 78;
    if ((!isDotProfile && !hasGloveCrit) || lowIlvlGloves) {
      out.push({
        id: "gloves-pinnacle",
        slot: "Gloves",
        label: isDotProfile
          ? isCI
            ? "Upgrade Gloves: Attack/Cast Speed + Maximum Energy Shield + Res"
            : "Upgrade Gloves: Attack Speed + Flat Phys + Max Life + Resistances"
          : isCI
            ? "Upgrade Gloves: Critical Hit Chance + Attack/Cast Speed + Maximum Energy Shield + Res"
            : "Upgrade Gloves: Critical Hit Chance + Attack/Cast Speed + Max Life + Resistances",
        source: "trade",
        costDiv: 4.5,
        deltaDpsPct: isDotProfile ? 6 : 8,
        deltaEhpPct: 6,
        estimationMethod: est,
        notes: isDotProfile
          ? "Heuristic estimate (not PoB-simulated): upgrades Gloves speed, flat damage, and defences."
          : "Heuristic estimate (not PoB-simulated): PoE2 1.0.0 Gloves roll Critical Hit Chance alongside Attack/Cast Speed and defences; verify gain in PoB.",
      });
    }
  }

  // 11. CI Energy Shield base scaling vs Non-CI Body Armour T1 Life (+225-250)
  const reqInt = pickStat(build.stats, "ReqInt");
  const haveInt = pickStat(build.stats, "Int");
  const tightIntEsNote =
    reqInt > 0 && haveInt - reqInt <= 25
      ? `Tight Int headroom (${Math.round(haveInt - reqInt)} vs ${Math.round(reqInt)} req): check Int before higher-Int ES base. `
      : "";
  if (isCI && build.level >= 80) {
    out.push(
      {
        id: "ci-es-body-early",
        slot: "Body Armour",
        label: "High-ES Body Armour + 20% Quality (scales CI Energy Shield pool)",
        source: "trade",
        costDiv: 1.8,
        deltaDpsPct: 0,
        deltaEhpPct: 16,
        estimationMethod: est,
        notes: `Heuristic estimate (not PoB-simulated): ${tightIntEsNote}CI builds scale total EHP directly through high flat Energy Shield and Armour/Block.`,
      },
      {
        id: "ci-es-helmet-pinnacle",
        slot: "Helmet",
        label: "Endgame High-ES Helmet + ES/Ev/Armour Roll (CI EHP push)",
        source: "trade",
        costDiv: 8,
        deltaDpsPct: 2,
        deltaEhpPct: 20,
        estimationMethod: est,
        notes: `Heuristic estimate (not PoB-simulated): ${tightIntEsNote}upgrades Energy Shield base and suffix defenses for CI Pinnacle encounters.`,
      },
    );
  } else if (!isCI && build.level >= 70) {
    const bodyArmour = build.items.find((i) => i.slot === "Body Armour");
    if (bodyArmour && bodyArmour.rarity === "rare") {
      const bodyLifeMatch = (bodyArmour.explicits ?? [])
        .join("\n")
        .match(/\+(\d+)\s+to\s+maximum\s+Life/i);
      const currentBodyLife = bodyLifeMatch ? Number(bodyLifeMatch[1]) : 0;
      if (currentBodyLife < 190) {
        out.push({
          id: "body-life-early",
          slot: "Body Armour",
          label: "High-Life Body Armour (+225–250 T1 Max Life in 1.0.0 + Armour/Evasion + Res)",
          source: "trade",
          costDiv: 2.5,
          deltaDpsPct: 0,
          deltaEhpPct: 14,
          estimationMethod: est,
          notes: "Heuristic estimate (not PoB-simulated): PoE2 1.0.0 buffed Body Armour T1 Maximum Life to +225–250 (up from +200–214).",
        });
      }
    }
  }

  // Fallback for minimal XML builds (no items/jewels/gaps detected)
  if (out.length === 0) {
    const existingIds = new Set(out.map((c) => c.id));
    const existingSlots = new Set(out.map((c) => c.slot));
    for (const fb of synthesizeBaselineCandidates(baseline, { exPerDiv, craftPrices: opts.craftPrices })) {
      if (fb.slot === "Weapon 1" && activeWeapon1Slot !== "Weapon 1") continue;
      if (embraceTheNight && (fb.id === "spirit-amulet-early" || (fb.deltaSpirit ?? 0) > 0)) continue;
      if (!existingIds.has(fb.id) && !existingSlots.has(fb.slot)) {
        out.push(fb);
      }
    }
  }

  // Strict no-bluff normalization: synthesized build candidates carry null DPS/EHP deltas
  // until simulated in PoB2, and non-craft/non-flux slots carry null costDiv until priced via Trade2.
  return out.map((c) => {
    const isCraftEv = c.source === "craft" && /^craft-|^finish-|^kalandra-ring-(pinnacle|endgame)$|^weapon1-endgame$/.test(c.id);
    const isFluxSwap = c.id.startsWith("flux-");
    const keepCost = isCraftEv || isFluxSwap;
    const rawNote = (c.notes ?? "").replace(/^Heuristic estimate \(not PoB-simulated\):\s*/i, "").trim();
    return {
      ...c,
      costDiv: keepCost ? c.costDiv : null,
      deltaDpsPct: null,
      deltaEhpPct: null,
      estimationMethod: est,
      ...(rawNote ? { notes: rawNote } : {}),
    };
  });
}

function eleDeficit(res: { fire: number; cold: number; lightning: number }, eleCap: number): number {
  return (
    Math.max(0, eleCap - res.fire) +
    Math.max(0, eleCap - res.cold) +
    Math.max(0, eleCap - res.lightning)
  );
}

interface MinStatConstraints {
  minRarity?: number;
  minStr?: number;
  minDex?: number;
  minInt?: number;
}

function statConstraintDeficit(
  stats: { str: number; dex: number; int: number; rarity: number },
  mins: MinStatConstraints,
): number {
  return (
    (mins.minStr !== undefined ? Math.max(0, mins.minStr - stats.str) : 0) +
    (mins.minDex !== undefined ? Math.max(0, mins.minDex - stats.dex) : 0) +
    (mins.minInt !== undefined ? Math.max(0, mins.minInt - stats.int) : 0) +
    (mins.minRarity !== undefined ? Math.max(0, mins.minRarity - stats.rarity) : 0)
  );
}

function bundleConstraintDeficit(b: JointUpgradeBundle, eleCap: number, mins: MinStatConstraints = {}): number {
  return (
    eleDeficit(b.resultingRes, eleCap) +
    statConstraintDeficit(
      {
        str: b.resultingStats?.str ?? 0,
        dex: b.resultingStats?.dex ?? 0,
        int: b.resultingStats?.int ?? 0,
        rarity: b.resultingStats?.rarity ?? 0,
      },
      mins,
    )
  );
}

function buildFluxSwapCandidates(
  baseline: BuildBaseline,
  candidates: readonly SlotCandidate[],
  eleCap: number,
): SlotCandidate[] {
  const start = {
    fire: baseline.fireRes + Math.max(0, baseline.fireResOvercap ?? 0),
    cold: baseline.coldRes + Math.max(0, baseline.coldResOvercap ?? 0),
    lightning: baseline.lightningRes + Math.max(0, baseline.lightningResOvercap ?? 0),
  };
  const overcap = {
    fire: Math.max(0, start.fire - eleCap),
    cold: Math.max(0, start.cold - eleCap),
    lightning: Math.max(0, start.lightning - eleCap),
  };
  const needs = {
    fire: start.fire < eleCap || candidates.some((c) => (c.deltaFireRes ?? 0) < 0),
    cold: start.cold < eleCap || candidates.some((c) => (c.deltaColdRes ?? 0) < 0),
    lightning: start.lightning < eleCap || candidates.some((c) => (c.deltaLightningRes ?? 0) < 0),
  };
  const existingIds = new Set(candidates.map((c) => c.id));
  const out: SlotCandidate[] = [];
  const specs = [
    { target: "fire", flux: "Blazing Flux", label: "Fire" },
    { target: "cold", flux: "Chilling Flux", label: "Cold" },
    { target: "lightning", flux: "Crackling Flux", label: "Lightning" },
  ] as const;

  for (const { target, flux, label } of specs) {
    if (!needs[target]) continue;
    for (const source of ["fire", "cold", "lightning"] as const) {
      if (source === target) continue;
      if (overcap[source] < 10) continue;
      const id = `flux-${target}-from-${source}`;
      if (existingIds.has(id)) continue;
      const swap = Math.min(40, Math.floor(overcap[source]));
      const srcLabel = source[0]!.toUpperCase() + source.slice(1);
      out.push({
        id,
        slot: `Flux: ${flux} (Boots/Gloves/Ring)`,
        label: `${flux} (${srcLabel} -> ${label} Res ~${swap}% on Boots/Gloves/Ring)`,
        source: "craft",
        costDiv: 0.02,
        deltaDpsPct: 0,
        deltaEhpPct: 0,
        ...(target === "fire" ? { deltaFireRes: swap } : {}),
        ...(target === "cold" ? { deltaColdRes: swap } : {}),
        ...(target === "lightning" ? { deltaLightningRes: swap } : {}),
        ...(source === "fire" ? { deltaFireRes: -swap } : {}),
        ...(source === "cold" ? { deltaColdRes: -swap } : {}),
        ...(source === "lightning" ? { deltaLightningRes: -swap } : {}),
        estimationMethod: "pob_engine_required",
        notes: `Cheap ~2-5 ex ${flux} swap on Boots/Gloves/Ring using ${Math.round(overcap[source])}% ${srcLabel} overcap (preserves hybrid Chaos Res if present).`,
      });
    }
  }
  return out;
}

function combinedScore(dpsPct: number, ehpPct: number, ehpWeight: number): number {
  return dpsPct + ehpWeight * ehpPct;
}

function stateObjectiveScore(
  state: Pick<BeamState, "totalDpsGainPct" | "totalEhpGainPct" | "rarity" | "moveSpeed" | "chaos">,
  baseline: BuildBaseline,
  ehpWeight: number,
  objectiveWeights?: Required<UpgradeObjectiveWeights>,
): number {
  if (!objectiveWeights) {
    return combinedScore(state.totalDpsGainPct, state.totalEhpGainPct, ehpWeight);
  }
  const rarityPct = state.rarity - (baseline.rarity ?? 0);
  const moveSpeedPct = state.moveSpeed - (baseline.moveSpeed ?? 0);
  const isCi =
    Boolean(baseline.isCi) || (baseline.life === 1 && (baseline.es ?? 0) >= 500) || baseline.chaosRes >= 100;
  const chaosResPct = isCi
    ? 0
    : Math.min(75, state.chaos) - Math.min(75, baseline.chaosRes);
  return computeObjectiveScore(
    {
      dpsPct: state.totalDpsGainPct,
      ehpPct: state.totalEhpGainPct,
      rarityPct,
      moveSpeedPct,
      chaosResPct,
    },
    objectiveWeights,
  );
}

function bundleObjectiveScore(
  bundle: JointUpgradeBundle,
  baseline: BuildBaseline,
  ehpWeight: number,
  objectiveWeights?: Required<UpgradeObjectiveWeights>,
): number {
  const dps = bundle.totalDpsGainPct ?? 0;
  const ehp = bundle.totalEhpGainPct ?? 0;
  if (!objectiveWeights) {
    return combinedScore(dps, ehp, ehpWeight);
  }
  const rarityPct = bundle.candidates.reduce((acc, c) => acc + (c.deltaRarity ?? 0), 0);
  const moveSpeedPct = bundle.candidates.reduce((acc, c) => acc + (c.deltaMoveSpeed ?? 0), 0);
  const isCi =
    Boolean(baseline.isCi) || (baseline.life === 1 && (baseline.es ?? 0) >= 500) || baseline.chaosRes >= 100;
  const chaosResPct = isCi
    ? 0
    : Math.min(75, bundle.resultingRes.chaos) - Math.min(75, baseline.chaosRes);
  return computeObjectiveScore(
    {
      dpsPct: dps,
      ehpPct: ehp,
      rarityPct,
      moveSpeedPct,
      chaosResPct,
    },
    objectiveWeights,
  );
}

function isWorthConsidering(c: SlotCandidate): boolean {
  return (
    (c.deltaDpsPct ?? 0) > 0 ||
    (c.deltaEhpPct ?? 0) > 0 ||
    (c.deltaFireRes ?? 0) > 0 ||
    (c.deltaColdRes ?? 0) > 0 ||
    (c.deltaLightningRes ?? 0) > 0 ||
    (c.deltaChaosRes ?? 0) > 0 ||
    (c.deltaSpirit ?? 0) > 0 ||
    (c.deltaStr ?? 0) > 0 ||
    (c.deltaDex ?? 0) > 0 ||
    (c.deltaInt ?? 0) > 0 ||
    (c.deltaRarity ?? 0) > 0 ||
    (c.deltaMoveSpeed ?? 0) > 0
  );
}

function evaluateNetDeltasAgainstLedger(
  slot: string,
  deltas: {
    fireRes?: number;
    coldRes?: number;
    lightningRes?: number;
    chaosRes?: number;
    str?: number;
    dex?: number;
    int?: number;
    spirit?: number;
  },
  ledger: BuildConstraintLedger,
): { constraintVerdict: SwapConstraintVerdict; runeCompensation?: string } {
  const ev = evaluateSwapConstraints(ledger, {
    slot,
    removedItemLines: [],
    candidateItemLines: footprintToModLines(deltas),
  });
  return {
    constraintVerdict: ev.verdict,
    ...(ev.verdict !== "SAFE" ? { runeCompensation: ev.warning ?? ev.runeCompensation.summary } : {}),
  };
}

function toBundle(
  state: BeamState,
  baseline: BuildBaseline,
  eleCap: number,
  ehpWeight: number,
  mins: MinStatConstraints = {},
  includeExtendedStats = false,
  objectiveWeights?: Required<UpgradeObjectiveWeights>,
  ledger?: BuildConstraintLedger,
): JointUpgradeBundle {
  const totalCostDiv = round(state.totalCostDiv, 3);
  const totalDpsGainPct = state.hasUnverifiedDelta ? null : round(state.totalDpsGainPct, 2);
  const totalEhpGainPct = state.hasUnverifiedDelta ? null : round(state.totalEhpGainPct, 2);
  const resultingRes = {
    fire: round(state.fire, 1),
    cold: round(state.cold, 1),
    lightning: round(state.lightning, 1),
    chaos: round(state.chaos, 1),
  };
  const extraDef = statConstraintDeficit(state, mins);
  const capsFixed =
    resultingRes.fire >= eleCap &&
    resultingRes.cold >= eleCap &&
    resultingRes.lightning >= eleCap &&
    extraDef === 0;
  const score = stateObjectiveScore(state, baseline, ehpWeight, objectiveWeights);
  const gainPerDiv = state.hasUnverifiedDelta ? null : round(score / Math.max(totalCostDiv, PRICE_FLOOR_DIV), 2);
  const hasExtended =
    includeExtendedStats ||
    Boolean(objectiveWeights) ||
    mins.minStr !== undefined ||
    mins.minDex !== undefined ||
    mins.minInt !== undefined ||
    mins.minRarity !== undefined;

  const constraintFields = ledger
    ? evaluateNetDeltasAgainstLedger(
        "Bundle",
        state.chosen.reduce(
          (acc, c) => ({
            fireRes: acc.fireRes + (c.deltaFireRes ?? 0),
            coldRes: acc.coldRes + (c.deltaColdRes ?? 0),
            lightningRes: acc.lightningRes + (c.deltaLightningRes ?? 0),
            chaosRes: acc.chaosRes + (c.deltaChaosRes ?? 0),
            str: acc.str + (c.deltaStr ?? 0),
            dex: acc.dex + (c.deltaDex ?? 0),
            int: acc.int + (c.deltaInt ?? 0),
            spirit: acc.spirit + (c.deltaSpirit ?? 0),
          }),
          { fireRes: 0, coldRes: 0, lightningRes: 0, chaosRes: 0, str: 0, dex: 0, int: 0, spirit: 0 },
        ),
        ledger,
      )
    : null;

  return {
    candidates: state.chosen,
    totalCostDiv,
    totalDpsGainPct,
    totalEhpGainPct,
    gainPerDiv,
    resultingRes,
    ...(hasExtended
      ? {
          resultingStats: {
            str: round(state.str, 0),
            dex: round(state.dex, 0),
            int: round(state.int, 0),
            rarity: round(state.rarity, 0),
            moveSpeed: round(state.moveSpeed, 0),
          },
        }
      : {}),
    capsFixed,
    paretoOptimal: false,
    ...(constraintFields ?? {}),
  };
}

function selectBeam(
  states: BeamState[],
  baseline: BuildBaseline,
  beamWidth: number,
  eleCap: number,
  ehpWeight: number,
  remMaxFire: number,
  remMaxCold: number,
  remMaxLightning: number,
  remMaxStr: number,
  remMaxDex: number,
  remMaxInt: number,
  remMaxRarity: number,
  mins: MinStatConstraints,
  objectiveWeights?: Required<UpgradeObjectiveWeights>,
): BeamState[] {
  if (states.length <= beamWidth) return states;

  const scored = states.map((s) => {
    const unrecoverable =
      Math.max(0, eleCap - (s.fire + remMaxFire)) +
      Math.max(0, eleCap - (s.cold + remMaxCold)) +
      Math.max(0, eleCap - (s.lightning + remMaxLightning)) +
      statConstraintDeficit(
        {
          str: s.str + remMaxStr,
          dex: s.dex + remMaxDex,
          int: s.int + remMaxInt,
          rarity: s.rarity + remMaxRarity,
        },
        mins,
      );
    const currentDeficit = eleDeficit(s, eleCap) + statConstraintDeficit(s, mins);
    const gain = stateObjectiveScore(s, baseline, ehpWeight, objectiveWeights);
    return {
      s,
      feasibleScore: gain - unrecoverable * 100 - currentDeficit * 0.25,
      dpsScore: s.totalDpsGainPct - unrecoverable * 100,
      ehpScore: s.totalEhpGainPct - unrecoverable * 100,
      valueScore: (gain - unrecoverable * 50) / Math.max(s.totalCostDiv, PRICE_FLOOR_DIV),
    };
  });

  const selected = new Set<BeamState>();
  const addTop = (
    sorted: typeof scored,
    quota: number,
  ) => {
    let added = 0;
    for (const entry of sorted) {
      if (selected.size >= beamWidth || added >= quota) break;
      if (selected.has(entry.s)) continue;
      selected.add(entry.s);
      added++;
    }
  };

  const byFeasible = [...scored].sort((a, b) => b.feasibleScore - a.feasibleScore || a.s.totalCostDiv - b.s.totalCostDiv);
  const byDps = [...scored].sort((a, b) => b.dpsScore - a.dpsScore || a.s.totalCostDiv - b.s.totalCostDiv);
  const byEhp = [...scored].sort((a, b) => b.ehpScore - a.ehpScore || a.s.totalCostDiv - b.s.totalCostDiv);
  const byValue = [...scored].sort((a, b) => b.valueScore - a.valueScore || b.feasibleScore - a.feasibleScore);

  addTop(byFeasible, Math.ceil(beamWidth * 0.45));
  addTop(byDps, Math.ceil(beamWidth * 0.2));
  addTop(byEhp, Math.ceil(beamWidth * 0.2));
  addTop(byValue, beamWidth);
  addTop(byFeasible, beamWidth);

  return [...selected];
}

function bundleKey(b: JointUpgradeBundle): string {
  return `${b.capsFixed ? 1 : 0}|${b.totalDpsGainPct}|${b.totalEhpGainPct}|${b.totalCostDiv}`;
}

function dominates(b: JointUpgradeBundle, a: JointUpgradeBundle): boolean {
  if (!b.capsFixed && a.capsFixed) return false;
  const betterCap = b.capsFixed && !a.capsFixed;
  if (b.totalDpsGainPct === null || a.totalDpsGainPct === null || b.totalEhpGainPct === null || a.totalEhpGainPct === null) {
    return false;
  }
  const geDps = b.totalDpsGainPct >= a.totalDpsGainPct;
  const geEhp = b.totalEhpGainPct >= a.totalEhpGainPct;
  const leCost = b.totalCostDiv <= a.totalCostDiv;
  if (!geDps || !geEhp || !leCost) return false;

  return (
    betterCap ||
    b.totalDpsGainPct > a.totalDpsGainPct ||
    b.totalEhpGainPct > a.totalEhpGainPct ||
    b.totalCostDiv < a.totalCostDiv
  );
}

/**
 * Prunes strictly dominated bundles while respecting resistance cap compliance:
 * an uncapped bundle cannot dominate a cap-compliant bundle.
 */
export function computeParetoFrontier(
  bundles: readonly JointUpgradeBundle[],
  eleCap = 75,
): JointUpgradeBundle[] {
  const deduped = new Map<string, JointUpgradeBundle>();
  for (const b of bundles) {
    const key = bundleKey(b);
    const existing = deduped.get(key);
    if (!existing) {
      deduped.set(key, b);
      continue;
    }
    const bDef = eleDeficit(b.resultingRes, eleCap);
    const eDef = eleDeficit(existing.resultingRes, eleCap);
    if (bDef < eDef || (bDef === eDef && b.candidates.length < existing.candidates.length)) {
      deduped.set(key, b);
    }
  }

  const unique = [...deduped.values()];
  const frontier: JointUpgradeBundle[] = [];
  for (const a of unique) {
    const dominated = unique.some((b) => b !== a && dominates(b, a));
    if (!dominated) {
      frontier.push({ ...a, paretoOptimal: true });
    }
  }

  return frontier.sort((a, b) => {
    if (a.capsFixed !== b.capsFixed) return a.capsFixed ? -1 : 1;
    return (b.gainPerDiv ?? -Infinity) - (a.gainPerDiv ?? -Infinity) || (b.totalDpsGainPct ?? -Infinity) - (a.totalDpsGainPct ?? -Infinity) || a.totalCostDiv - b.totalCostDiv;
  });
}

function compareBundles(
  a: JointUpgradeBundle,
  b: JointUpgradeBundle,
  baseline: BuildBaseline,
  eleCap: number,
  ehpWeight: number,
  mins: MinStatConstraints = {},
  objectiveWeights?: Required<UpgradeObjectiveWeights>,
): number {
  if (a.capsFixed !== b.capsFixed) return a.capsFixed ? -1 : 1;
  const defA = bundleConstraintDeficit(a, eleCap, mins);
  const defB = bundleConstraintDeficit(b, eleCap, mins);
  if (defA !== defB) return defA - defB;

  const scoreA = bundleObjectiveScore(a, baseline, ehpWeight, objectiveWeights);
  const scoreB = bundleObjectiveScore(b, baseline, ehpWeight, objectiveWeights);
  if (Math.abs(scoreB - scoreA) > 0.05) return scoreB - scoreA;

  const gB = b.gainPerDiv ?? -Infinity;
  const gA = a.gainPerDiv ?? -Infinity;
  if (gB !== gA) return gB - gA;
  return a.totalCostDiv - b.totalCostDiv;
}

/**
 * Phase 1: Beam-search joint multi-slot constraint solver.
 * Groups candidates by slot (with a 0-cost keep-current option per slot), explores cross-slot combinations
 * up to `maxBudgetDiv`, and jointly tracks elemental/chaos resistances, attributes, rarity, and movement speed
 * so DPS pieces that drop resists can be paired with resist-fixing pieces, runes, or Flux swaps to satisfy `>= eleCap`.
 */
export function solveJointUpgrades(
  baseline: BuildBaseline,
  candidates: readonly SlotCandidate[],
  opts: SolveJointOptions,
): JointUpgradeBundle[] {
  const maxBudgetDiv = Math.max(0, opts.maxBudgetDiv);
  const beamWidth = Math.max(1, opts.beamWidth ?? 40);
  const eleCap = opts.eleCap ?? 75;
  const ehpWeight = opts.ehpWeight ?? 0.5;
  const objectiveWeights =
    opts.goal !== undefined || opts.objectiveWeights !== undefined
      ? resolveObjectiveWeights(opts.goal, opts.objectiveWeights)
      : undefined;
  const mins: MinStatConstraints = {
    minRarity: opts.minRarity,
    minStr: opts.minStr,
    minDex: opts.minDex,
    minInt: opts.minInt,
  };

  const augmentedCandidates =
    candidates.length > 0 ? [...candidates, ...buildFluxSwapCandidates(baseline, candidates, eleCap)] : [...candidates];

  const hasExtendedStats = augmentedCandidates.some(
    (c) =>
      c.deltaStr !== undefined ||
      c.deltaDex !== undefined ||
      c.deltaInt !== undefined ||
      c.deltaRarity !== undefined ||
      c.deltaMoveSpeed !== undefined,
  );

  const bySlot = new Map<string, SlotCandidate[]>();
  for (const c of augmentedCandidates) {
    if (c.costDiv === null || !Number.isFinite(c.costDiv) || c.costDiv < 0 || c.costDiv > maxBudgetDiv + COST_EPS) continue;
    if (!isWorthConsidering(c)) continue;
    const list = bySlot.get(c.slot) ?? [];
    list.push(c);
    bySlot.set(c.slot, list);
  }

  const slotNames = [...bySlot.keys()].sort();
  if (slotNames.length === 0) return [];

  const slots = slotNames.map((slot) => bySlot.get(slot)!);
  const n = slots.length;
  const remMaxFire = new Array<number>(n).fill(0);
  const remMaxCold = new Array<number>(n).fill(0);
  const remMaxLightning = new Array<number>(n).fill(0);
  const remMaxStr = new Array<number>(n).fill(0);
  const remMaxDex = new Array<number>(n).fill(0);
  const remMaxInt = new Array<number>(n).fill(0);
  const remMaxRarity = new Array<number>(n).fill(0);

  for (let i = n - 2; i >= 0; i--) {
    const next = slots[i + 1]!;
    remMaxFire[i] = remMaxFire[i + 1]! + Math.max(0, ...next.map((c) => c.deltaFireRes ?? 0));
    remMaxCold[i] = remMaxCold[i + 1]! + Math.max(0, ...next.map((c) => c.deltaColdRes ?? 0));
    remMaxLightning[i] = remMaxLightning[i + 1]! + Math.max(0, ...next.map((c) => c.deltaLightningRes ?? 0));
    remMaxStr[i] = remMaxStr[i + 1]! + Math.max(0, ...next.map((c) => c.deltaStr ?? 0));
    remMaxDex[i] = remMaxDex[i + 1]! + Math.max(0, ...next.map((c) => c.deltaDex ?? 0));
    remMaxInt[i] = remMaxInt[i + 1]! + Math.max(0, ...next.map((c) => c.deltaInt ?? 0));
    remMaxRarity[i] = remMaxRarity[i + 1]! + Math.max(0, ...next.map((c) => c.deltaRarity ?? 0));
  }

  let beam: BeamState[] = [
    {
      chosen: [],
      totalCostDiv: 0,
      totalDpsGainPct: 0,
      totalEhpGainPct: 0,
      hasUnverifiedDelta: false,
      fire: baseline.fireRes + Math.max(0, baseline.fireResOvercap ?? 0),
      cold: baseline.coldRes + Math.max(0, baseline.coldResOvercap ?? 0),
      lightning: baseline.lightningRes + Math.max(0, baseline.lightningResOvercap ?? 0),
      chaos: baseline.chaosRes,
      str: baseline.str ?? 0,
      dex: baseline.dex ?? 0,
      int: baseline.int ?? 0,
      rarity: baseline.rarity ?? 0,
      moveSpeed: baseline.moveSpeed ?? 0,
    },
  ];

  for (let i = 0; i < n; i++) {
    const options = slots[i]!;
    const nextBeam: BeamState[] = [];
    for (const state of beam) {
      nextBeam.push(state);
      for (const c of options) {
        const nextCost = state.totalCostDiv + (c.costDiv ?? 0);
        if (nextCost > maxBudgetDiv + COST_EPS) continue;
        nextBeam.push({
          chosen: [...state.chosen, c],
          totalCostDiv: nextCost,
          totalDpsGainPct: state.totalDpsGainPct + (c.deltaDpsPct ?? 0),
          totalEhpGainPct: state.totalEhpGainPct + (c.deltaEhpPct ?? 0),
          hasUnverifiedDelta: state.hasUnverifiedDelta || c.deltaDpsPct === null || c.deltaEhpPct === null,
          fire: state.fire + (c.deltaFireRes ?? 0),
          cold: state.cold + (c.deltaColdRes ?? 0),
          lightning: state.lightning + (c.deltaLightningRes ?? 0),
          chaos: state.chaos + (c.deltaChaosRes ?? 0),
          str: state.str + (c.deltaStr ?? 0),
          dex: state.dex + (c.deltaDex ?? 0),
          int: state.int + (c.deltaInt ?? 0),
          rarity: state.rarity + (c.deltaRarity ?? 0),
          moveSpeed: state.moveSpeed + (c.deltaMoveSpeed ?? 0),
        });
      }
    }

    beam = selectBeam(
      nextBeam,
      baseline,
      beamWidth,
      eleCap,
      ehpWeight,
      remMaxFire[i]!,
      remMaxCold[i]!,
      remMaxLightning[i]!,
      remMaxStr[i]!,
      remMaxDex[i]!,
      remMaxInt[i]!,
      remMaxRarity[i]!,
      mins,
      objectiveWeights,
    );
  }

  const bundles = beam
    .filter((s) => s.chosen.length > 0)
    .map((s) => toBundle(s, baseline, eleCap, ehpWeight, mins, hasExtendedStats, objectiveWeights, opts.ledger));

  const frontier = computeParetoFrontier(bundles, eleCap);
  const frontierKeys = new Set(frontier.map(bundleKey));

  return bundles
    .map((b) => ({ ...b, paretoOptimal: frontierKeys.has(bundleKey(b)) }))
    .sort((a, b) => compareBundles(a, b, baseline, eleCap, ehpWeight, mins, objectiveWeights));
}

const MAX_PARETO_FRONTIER_PER_TIER = 3;

function truncateLabelAtWord(label: string, maxLen = 44): string {
  if (label.length <= maxLen) return label;
  const sliced = label.slice(0, maxLen - 3);
  const lastSpace = sliced.lastIndexOf(" ");
  return `${(lastSpace > 20 ? sliced.slice(0, lastSpace) : sliced).trimEnd()}...`;
}

function compactCandidate(c: SlotCandidate, conciseLabel = false): SlotCandidate {
  return {
    id: c.id,
    slot: conciseLabel ? truncateLabelAtWord(c.slot, 22) : c.slot,
    label: conciseLabel ? truncateLabelAtWord(c.label, 28) : truncateLabelAtWord(c.label, 60),
    source: c.source,
    costDiv: c.costDiv,
    deltaDpsPct: c.deltaDpsPct,
    deltaEhpPct: c.deltaEhpPct,
    ...(c.deltaStr !== undefined ? { deltaStr: c.deltaStr } : {}),
    ...(c.deltaDex !== undefined ? { deltaDex: c.deltaDex } : {}),
    ...(c.deltaInt !== undefined ? { deltaInt: c.deltaInt } : {}),
    ...(c.deltaRarity !== undefined ? { deltaRarity: c.deltaRarity } : {}),
    ...(c.deltaMoveSpeed !== undefined ? { deltaMoveSpeed: c.deltaMoveSpeed } : {}),
    ...(!conciseLabel && c.notes !== undefined ? { notes: truncateLabelAtWord(c.notes, 72) } : {}),
    ...(!conciseLabel && c.tradeUrl !== undefined ? { tradeUrl: c.tradeUrl } : {}),
    ...(!conciseLabel && c.craftHref !== undefined ? { craftHref: c.craftHref } : {}),
    ...(!conciseLabel && c.estimationMethod !== undefined ? { estimationMethod: c.estimationMethod } : {}),
    ...(!conciseLabel && c.p50Div !== undefined ? { p50Div: c.p50Div } : {}),
    ...(!conciseLabel && c.p80Div !== undefined ? { p80Div: c.p80Div } : {}),
    ...(!conciseLabel && c.p90Div !== undefined ? { p90Div: c.p90Div } : {}),
    ...(!conciseLabel && c.varianceBadge !== undefined ? { varianceBadge: c.varianceBadge } : {}),
    ...(c.constraintVerdict !== undefined && c.constraintVerdict !== "SAFE"
      ? { constraintVerdict: c.constraintVerdict }
      : {}),
    ...(c.runeCompensation !== undefined
      ? { runeCompensation: conciseLabel ? truncateLabelAtWord(c.runeCompensation, 64) : c.runeCompensation }
      : {}),
  };
}

function compactBundle(b: JointUpgradeBundle, conciseLabel = false): JointUpgradeBundle {
  const { constraintVerdict, resultingStats, ...rest } = b;
  return {
    ...rest,
    ...(!conciseLabel && resultingStats !== undefined ? { resultingStats } : {}),
    ...(constraintVerdict !== undefined && (!conciseLabel || constraintVerdict !== "SAFE")
      ? { constraintVerdict }
      : {}),
    candidates: b.candidates.map((c) => compactCandidate(c, true)),
  };
}

function selectRepresentativeFrontier(
  frontier: readonly JointUpgradeBundle[],
  bestBundle: JointUpgradeBundle | null,
  maxCount = MAX_PARETO_FRONTIER_PER_TIER,
): JointUpgradeBundle[] {
  if (frontier.length === 0) {
    return bestBundle ? [compactBundle(bestBundle, true)] : [];
  }
  const picked = new Map<string, JointUpgradeBundle>();
  const add = (b: JointUpgradeBundle | null | undefined) => {
    if (!b || picked.size >= maxCount) return;
    const key = bundleKey(b);
    if (!picked.has(key)) picked.set(key, b);
  };

  if (bestBundle) {
    const bestMatch = frontier.find((b) => bundleKey(b) === bundleKey(bestBundle));
    add(bestMatch ?? bestBundle);
  }

  const byCostAsc = [...frontier].sort((a, b) => a.totalCostDiv - b.totalCostDiv || (b.gainPerDiv ?? -Infinity) - (a.gainPerDiv ?? -Infinity));
  const byDpsDesc = [...frontier].sort((a, b) => (b.totalDpsGainPct ?? -Infinity) - (a.totalDpsGainPct ?? -Infinity) || a.totalCostDiv - b.totalCostDiv);
  const byEhpDesc = [...frontier].sort((a, b) => (b.totalEhpGainPct ?? -Infinity) - (a.totalEhpGainPct ?? -Infinity) || a.totalCostDiv - b.totalCostDiv);
  const byGainPerDivDesc = [...frontier].sort((a, b) => (b.gainPerDiv ?? -Infinity) - (a.gainPerDiv ?? -Infinity) || a.totalCostDiv - b.totalCostDiv);

  add(byCostAsc[0]);
  add(byDpsDesc[0]);
  add(byEhpDesc[0]);
  add(byGainPerDivDesc[0]);

  if (picked.size < maxCount && byCostAsc.length > 2) {
    const step = byCostAsc.length / (maxCount - picked.size + 1);
    for (let k = 1; picked.size < maxCount && k < byCostAsc.length; k++) {
      const idx = Math.min(byCostAsc.length - 1, Math.floor(k * step));
      add(byCostAsc[idx]);
    }
    for (const b of byCostAsc) {
      if (picked.size >= maxCount) break;
      add(b);
    }
  }

  return [...picked.values()]
    .sort((a, b) => {
      if (a.capsFixed !== b.capsFixed) return a.capsFixed ? -1 : 1;
      return a.totalCostDiv - b.totalCostDiv || (b.gainPerDiv ?? -Infinity) - (a.gainPerDiv ?? -Infinity);
    })
    .map((b) => compactBundle(b, true));
}

function attachBudgetStats(bundle: JointUpgradeBundle, maxBudgetDiv: number): JointUpgradeBundle {
  const stats = simulateBundleBudgetStats(bundle.candidates, maxBudgetDiv);
  return {
    ...bundle,
    budgetFitProb: stats.budgetFitProb,
    conservativeCostDiv: stats.conservativeCostDiv,
  };
}

function solveTierPlan(
  baseline: BuildBaseline,
  candidates: readonly SlotCandidate[],
  maxBudgetDiv: number,
  opts: {
    beamWidth?: number;
    eleCap: number;
    ehpWeight: number;
    minRarity?: number;
    minStr?: number;
    minDex?: number;
    minInt?: number;
    goal?: UpgradeGoalPreset;
    objectiveWeights?: UpgradeObjectiveWeights;
    ledger?: BuildConstraintLedger;
  },
): {
  bestBundle: JointUpgradeBundle | null;
  paretoFrontier: JointUpgradeBundle[];
  budgetFitProb?: number;
  conservativeCostDiv?: number;
} {
  const solved = solveJointUpgrades(baseline, candidates, {
    maxBudgetDiv,
    beamWidth: opts.beamWidth,
    eleCap: opts.eleCap,
    ehpWeight: opts.ehpWeight,
    minRarity: opts.minRarity,
    minStr: opts.minStr,
    minDex: opts.minDex,
    minInt: opts.minInt,
    goal: opts.goal,
    objectiveWeights: opts.objectiveWeights,
    ledger: opts.ledger,
  });
  const fullFrontier = computeParetoFrontier(solved, opts.eleCap);
  const cappedFrontier = fullFrontier.filter((b) => b.capsFixed);
  const rawFrontier = cappedFrontier.length > 0 ? cappedFrontier : fullFrontier;
  const bestBundle = solved[0] ? compactBundle(attachBudgetStats(solved[0], maxBudgetDiv), false) : null;
  const paretoFrontier = selectRepresentativeFrontier(
    rawFrontier,
    bestBundle,
    MAX_PARETO_FRONTIER_PER_TIER,
  );
  return {
    bestBundle,
    paretoFrontier,
    ...(bestBundle?.budgetFitProb !== undefined ? { budgetFitProb: bestBundle.budgetFitProb } : {}),
    ...(bestBundle?.conservativeCostDiv !== undefined ? { conservativeCostDiv: bestBundle.conservativeCostDiv } : {}),
  };
}

/**
 * Emits 4 concrete budget-tiered roadmaps (`quick`, `early`, `pinnacle`, `endgame`),
 * each containing the optimal joint bundle and its non-dominated Pareto frontier.
 * When `candidates` is empty, synthesizes baseline-appropriate fallback candidates across all 4 tiers.
 */
export function planBudgetTiers(
  baseline: BuildBaseline,
  candidates: readonly SlotCandidate[],
  opts: PlanBudgetTiersOptions = {},
): BudgetTierPlan[] {
  if (!baseline || typeof baseline !== "object") {
    throw new Error("planBudgetTiers requires a real BuildBaseline (refusing to invent synthetic character stats).");
  }
  const eleCap = opts.eleCap ?? 75;
  const ehpWeight = opts.ehpWeight ?? 0.5;
  const effectiveCandidates =
    candidates.length > 0
      ? candidates
      : synthesizeBaselineCandidates(baseline, { exPerDiv: opts.exPerDiv, craftPrices: opts.craftPrices });

  return DEFAULT_BUDGET_TIERS.map((tier) => {
    const { bestBundle, paretoFrontier, budgetFitProb, conservativeCostDiv } = solveTierPlan(baseline, effectiveCandidates, tier.maxBudgetDiv, {
      beamWidth: opts.beamWidth,
      eleCap,
      ehpWeight,
      minRarity: opts.minRarity,
      minStr: opts.minStr,
      minDex: opts.minDex,
      minInt: opts.minInt,
      goal: opts.goal,
      objectiveWeights: opts.objectiveWeights,
      ledger: opts.ledger,
    });
    return {
      id: tier.id,
      label: tier.label,
      maxBudgetDiv: tier.maxBudgetDiv,
      bestBundle,
      paretoFrontier,
      ...(budgetFitProb !== undefined ? { budgetFitProb } : {}),
      ...(conservativeCostDiv !== undefined ? { conservativeCostDiv } : {}),
    };
  });
}

/**
 * High-level PoB2 upgrade roadmap planner: extracts real baseline stats (never masked by `FullDPS="0"`),
 * synthesizes gear/jewel/interaction-aware candidates when none are supplied, and solves all 4 standard
 * budget tiers plus an optional custom `budgetDiv` target.
 */
export function planBuildRoadmap(
  build: ParsedPobBuild,
  opts: PlanBudgetTiersOptions & { candidates?: readonly SlotCandidate[] } = {},
): BuildRoadmapResult {
  if (!build || typeof build !== "object") {
    throw new Error("planBuildRoadmap requires a parsed PoB2 build (refusing to invent synthetic baseline stats).");
  }
  const eleCap = opts.eleCap ?? 75;
  const ehpWeight = opts.ehpWeight ?? 0.5;
  const baseline = extractRoadmapBaseline(build);
  const ledger = opts.ledger ?? buildConstraintLedger(build, { resistCap: eleCap });
  const userSupplied = Array.isArray(opts.candidates) && opts.candidates.length > 0;
  const rawCandidates = userSupplied
    ? opts.candidates!.map((c) => ({ ...c, estimationMethod: c.estimationMethod ?? ("user_supplied" as const) }))
    : synthesizeBuildUpgradeCandidates(build, baseline, { exPerDiv: opts.exPerDiv, craftPrices: opts.craftPrices });
  const candidates = rawCandidates.map((c) => ({
    ...c,
    ...evaluateNetDeltasAgainstLedger(
      c.slot,
      {
        fireRes: c.deltaFireRes,
        coldRes: c.deltaColdRes,
        lightningRes: c.deltaLightningRes,
        chaosRes: c.deltaChaosRes,
        str: c.deltaStr,
        dex: c.deltaDex,
        int: c.deltaInt,
        spirit: c.deltaSpirit,
      },
      ledger,
    ),
  }));

  const tiers = planBudgetTiers(baseline, candidates, {
    beamWidth: opts.beamWidth,
    eleCap,
    ehpWeight,
    minRarity: opts.minRarity,
    minStr: opts.minStr,
    minDex: opts.minDex,
    minInt: opts.minInt,
    goal: opts.goal,
    objectiveWeights: opts.objectiveWeights,
    exPerDiv: opts.exPerDiv,
    craftPrices: opts.craftPrices,
    ledger,
  });

  let customBudgetPlan: BuildRoadmapResult["customBudgetPlan"] = null;
  if (typeof opts.budgetDiv === "number" && Number.isFinite(opts.budgetDiv) && opts.budgetDiv > 0) {
    const solved = solveTierPlan(baseline, candidates, opts.budgetDiv, {
      beamWidth: opts.beamWidth,
      eleCap,
      ehpWeight,
      minRarity: opts.minRarity,
      minStr: opts.minStr,
      minDex: opts.minDex,
      minInt: opts.minInt,
      goal: opts.goal,
      objectiveWeights: opts.objectiveWeights,
      ledger,
    });
    customBudgetPlan = {
      label: `${opts.budgetDiv} div Target Budget`,
      maxBudgetDiv: opts.budgetDiv,
      bestBundle: solved.bestBundle,
      paretoFrontier: solved.paretoFrontier,
      ...(solved.budgetFitProb !== undefined ? { budgetFitProb: solved.budgetFitProb } : {}),
      ...(solved.conservativeCostDiv !== undefined ? { conservativeCostDiv: solved.conservativeCostDiv } : {}),
    };
  }

  const setupHint = pobSetupCommand();
  const notes: string[] = build.questRewardNote ? [build.questRewardNote] : [];
  for (const plan of [...tiers, ...(customBudgetPlan ? [customBudgetPlan] : [])]) {
    if (plan.budgetFitProb !== undefined && plan.budgetFitProb < 0.5) {
      const p90 = plan.conservativeCostDiv !== undefined ? ` (p90 cost ~${plan.conservativeCostDiv} div vs ${plan.maxBudgetDiv} div budget)` : "";
      notes.push(
        `Low budget fit probability for "${plan.label}": ${Math.round(plan.budgetFitProb * 100)}% chance to finish within budget${p90} due to craft variance — keep a buffer or buy finished items.`,
      );
    }
  }
  if (!userSupplied) {
    notes.push(
      `PoB2 engine required for simulated DPS/EHP deltas — synthesized candidates mark DPS/EHP deltas null and unpriced non-craft slots costDiv: null instead of guessed numbers. Setup: ${setupHint}`,
    );
  } else {
    notes.push(
      "Using caller-supplied upgrade candidates; verify exact DPS/EHP interactions in PoB2.",
    );
  }
  if ((baseline.dotSharePct ?? 0) >= 55) {
    notes.push(
      `Damage profile is ${baseline.dotSharePct}% DoT${(baseline.bleedDps ?? 0) > 0 ? ` (Bleed DPS: ${(baseline.bleedDps ?? 0).toLocaleString()})` : ""} — prioritize ailment magnitude, faster damaging ailments, and base weapon/flat physical scaling.`,
    );
  }
  if (hasKeystoneMention(build, /\b(?:embrace[\s_]+the[\s_]+night|nightguard)\b/i)) {
    notes.push(
      "Embrace the Night active: Spirit is set to 0 in exchange for Nightguard — Spirit upgrade recommendations are suppressed.",
    );
  }
  if (hasKeystoneMention(build, /\barcane[\s_]+archery\b/i)) {
    notes.push(
      "Arcane Archery active: allows equipping a Wand alongside a Bow (with 50% reduced bonuses from the equipped Wand).",
    );
  }

  return {
    baseline,
    candidates: candidates.map((c) => compactCandidate(c, false)),
    tiers,
    customBudgetPlan,
    estimationSummary: userSupplied ? "user_supplied_candidates" : "pob_engine_required",
    ...(!userSupplied ? { setup_hint: setupHint } : {}),
    notes,
  };
}
