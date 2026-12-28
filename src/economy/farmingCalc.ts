import {
  POE2_DEFAULT_COMPACT_LIMIT,
  compilePoe2Regex,
} from "../regex/compiler.js";
import {
  DEFAULT_CRAFT_CURRENCY_EX,
  DEFAULT_EX_PER_CHAOS,
  DEFAULT_EX_PER_DIV,
} from "./defaultPrices.js";
import { resolveExPerDiv, type ExPerDivSource } from "./divineRate.js";
import { POE2_FARMING_STRATEGIES, type FarmingStrategy } from "./strategies.js";

export type FarmingClearSpeed = "slow" | "medium" | "fast";
export type FarmingSingleTargetTier = "low" | "medium" | "high";
export type FarmingBuildFit = "ideal" | "good" | "risky" | "incompatible";
export type FarmingPriceFreshness = "live" | "partial_live" | "baseline_estimate";
export type FarmingVariance = "low" | "medium" | "high";

export interface FarmingBuildProfile {
  /** Effective HP pool (Life + ES + mitigation). */
  ehp?: number;
  /** Maximum single physical hit survived before one-shot. */
  maxPhysHit?: number;
  /** True for Chaos Inoculation (ES-based) builds. */
  ci?: boolean;
  /** True when sustain depends primarily on leech. */
  leechDependent?: boolean;
  /** True when sustain depends primarily on Life/ES recovery or regeneration. */
  regenDependent?: boolean;
  /** Map clear-speed bucket. */
  clearSpeed?: FarmingClearSpeed;
  /** Single-target / pinnacle boss DPS bucket. */
  singleTargetTier?: FarmingSingleTargetTier;
  /** Additional explicit Waystone mod terms that brick this build. */
  brickMods?: string[];
}

export interface FarmingLineItem {
  name: string;
  qtyPerMap: number;
  unitPriceDiv: number;
  totalDiv: number;
  priceSource: "live" | "baseline";
}

export interface FarmingExecutionKit {
  atlasPriorities: string[];
  tabletModsToBuy: string[];
  waystoneRegex: string;
  waystoneRegexChars: number;
  liquidationChecklist: string[];
}

export interface RankedFarmingStrategy {
  id: string;
  name: string;
  stage: FarmingStrategy["stage"];
  budget: FarmingStrategy["budget"];
  atlasPointsNeeded: number;
  mechanics: string[];
  summary: string;
  fit: FarmingBuildFit;
  fitReasons: string[];
  withinBudget: boolean;
  inputs: FarmingLineItem[];
  outputs: FarmingLineItem[];
  inputCostPerMapDiv: number;
  grossDropEvPerMapDiv: number;
  netDivPerMap: number;
  baseMapsPerHour: number;
  effectiveMapsPerHour: number;
  netDivPerHour: number;
  roiPct: number;
  minBankrollDiv: number;
  variance: FarmingVariance;
  priceFreshness: FarmingPriceFreshness;
  executionKit: FarmingExecutionKit;
}

export interface LiveFarmingPlanInput {
  /**
   * Case-insensitive map of item name -> unit price in div (or in ex when
   * `liveRatesUnit` is `"ex"`).
   */
  liveRates?: Record<string, number>;
  /** Unit for values in `liveRates` (defaults to `"div"`). */
  liveRatesUnit?: "div" | "ex";
  /** Exalted-per-div conversion rate (defaults to shared 266 fallback). */
  divineInEx?: number;
  /** Optional supplementary map of item name -> unit price always in ex. */
  liveRatesEx?: Record<string, number>;
  /** Build survivability, recovery, speed, and brick-mod constraints. */
  buildProfile?: FarmingBuildProfile;
  /** Player liquid bankroll in div for buy-in variance gating. */
  budgetDiv?: number;
  /** Player's current Core Atlas Passive Points (0..75). */
  atlasPoints?: number;
  /** Optional minimum Waystone tier to include in the regex if space allows. */
  minWaystoneTier?: number;
  /** Optional corrupted filter for the execution Waystone regex. */
  corruptedWaystones?: boolean;
  /** Optional subset of strategy IDs to evaluate. */
  strategyIds?: string[];
}

export interface LiveFarmingPlanResult {
  patch: string;
  divineInEx: number;
  divineInExSource: ExPerDivSource;
  priceFreshness: FarmingPriceFreshness;
  liveRateKeysMatched: string[];
  waystoneRegex: string;
  waystoneRegexChars: number;
  recommended: RankedFarmingStrategy[];
  demoted: RankedFarmingStrategy[];
  strategies: RankedFarmingStrategy[];
}

interface LineItemSpec {
  name: string;
  qtyPerMap: number;
  baselineDiv: number;
}

interface StrategyCalcSpec {
  id: string;
  name: string;
  stage: FarmingStrategy["stage"];
  budget: FarmingStrategy["budget"];
  atlasPointsNeeded: number;
  mechanics: readonly string[];
  summary: string;
  baseMapsPerHour: number;
  variance: FarmingVariance;
  minBankrollMultiplier: number;
  riskProfile: {
    rippy: boolean;
    speedSensitive: boolean;
    bossHeavy: boolean;
    minEhp: number;
    minMaxPhysHit: number;
    recommendedSingleTarget: FarmingSingleTargetTier;
    ciFriendly?: boolean;
  };
  inputs: readonly LineItemSpec[];
  outputs: readonly LineItemSpec[];
  atlasPriorities: readonly string[];
  tabletModsToBuy: readonly string[];
  liquidationChecklist: readonly string[];
}

const exToDiv = (ex: number): number => Math.round((ex / DEFAULT_EX_PER_DIV) * 10000) / 10000;
const round4 = (n: number): number => Math.round(n * 10000) / 10000;
const round2 = (n: number): number => Math.round(n * 100) / 100;
const round1 = (n: number): number => Math.round(n * 10) / 10;

const STRATEGY_BY_ID = new Map<string, FarmingStrategy>(
  POE2_FARMING_STRATEGIES.map((s) => [s.id, s]),
);

function stratMeta(id: string, fallbackName: string, fallbackSummary: string) {
  const ref = STRATEGY_BY_ID.get(id);
  return {
    name: ref?.name ?? fallbackName,
    summary: ref?.summary ?? fallbackSummary,
  };
}

/**
 * Baseline PoE 2 1.0.1 unit prices (in div) derived from the shared 1.0.0c snapshot
 * (`DEFAULT_EX_PER_DIV = 266`, `DEFAULT_CRAFT_CURRENCY_EX`) and dated pinnacle data
 * in `src/economy/strategies.ts`. Always pass `liveRates` for current market EV.
 */
const BASELINE_UNIT_DIV = {
  waystoneT16: 0.04,
  waystoneT11: 0.015,
  precursorTablet: 0.18,
  ritualTablet: 0.2,
  breachTablet: 0.22,
  deliriumTablet: 0.22,
  expeditionTablet: 0.12,
  liquidParanoia: 0.06,
  dilutedLiquidGreed: 0.03,
  liquidEnvy: 0.05,
  simulacrumSplinter: 0.008,
  breachSplinter: 0.007,
  breachstone: exToDiv(140),
  xophCatalyst: 0.025,
  eshCatalyst: 0.025,
  omenWhittling: exToDiv(DEFAULT_CRAFT_CURRENCY_EX.whittlingEx),
  omenSinistralExalt: exToDiv(DEFAULT_CRAFT_CURRENCY_EX.sinistralExaltEx),
  omenDextralExalt: exToDiv(DEFAULT_CRAFT_CURRENCY_EX.dextralExaltEx),
  audienceWithTheKing: exToDiv(650),
  ancientCrisisFragment: 0.55,
  fadedCrisisFragment: 0.52,
  weatheredCrisisFragment: 0.51,
  originCradle: 0.65,
  originSpark: 0.65,
  crisisFragmentSet: exToDiv(420),
  expeditionLogbook: 0.18,
  fracturingOrb: exToDiv(DEFAULT_CRAFT_CURRENCY_EX.fracturingOrbEx),
  essenceOfTheBreach: 0.14,
  greaterEssenceHaste: exToDiv(DEFAULT_CRAFT_CURRENCY_EX.greaterEssenceEx),
  greaterEssenceElectricity: exToDiv(DEFAULT_CRAFT_CURRENCY_EX.greaterEssenceEx),
  vaalOrb: exToDiv(DEFAULT_CRAFT_CURRENCY_EX.vaalEx),
  chaosOrb: exToDiv(DEFAULT_EX_PER_CHAOS),
  annulOrb: exToDiv(DEFAULT_CRAFT_CURRENCY_EX.annulEx),
  exaltedOrb: exToDiv(DEFAULT_CRAFT_CURRENCY_EX.exaltEx),
  divineOrb: 1,
  djinnBarya: 0.08,
  soulCoreAzcapa: 0.85,
  soulCoreZalatl: 0.25,
  soulCoreTacati: 0.18,
  moriorInvictus: exToDiv(950),
  sineAequo: exToDiv(180),
  abAeterno: exToDiv(90),
  solusIpse: exToDiv(240),
} as const;

const STRATEGY_SPECS: readonly StrategyCalcSpec[] = [
  {
    id: "expedition-logbooks",
    ...stratMeta(
      "expedition-logbooks",
      "Expedition & Tujen/Rog Currency Rush",
      "Steady low-investment currency, crafting bases, and Logbooks with liquid Currency Exchange exits.",
    ),
    stage: "league_start",
    budget: "low",
    atlasPointsNeeded: 30,
    mechanics: ["Expedition", "Essence"],
    baseMapsPerHour: 14,
    variance: "low",
    minBankrollMultiplier: 10,
    riskProfile: {
      rippy: false,
      speedSensitive: false,
      bossHeavy: false,
      minEhp: 4000,
      minMaxPhysHit: 1800,
      recommendedSingleTarget: "low",
    },
    inputs: [
      { name: "Waystone", qtyPerMap: 1, baselineDiv: BASELINE_UNIT_DIV.waystoneT11 },
      { name: "Expedition Tablet", qtyPerMap: 0.25, baselineDiv: BASELINE_UNIT_DIV.expeditionTablet },
    ],
    outputs: [
      { name: "Expedition Logbook", qtyPerMap: 0.55, baselineDiv: BASELINE_UNIT_DIV.expeditionLogbook },
      { name: "Chaos Orb", qtyPerMap: 1.6, baselineDiv: BASELINE_UNIT_DIV.chaosOrb },
      { name: "Orb of Annulment", qtyPerMap: 0.08, baselineDiv: BASELINE_UNIT_DIV.annulOrb },
      { name: "Exalted Orb", qtyPerMap: 18, baselineDiv: BASELINE_UNIT_DIV.exaltedOrb },
      { name: "Divine Orb", qtyPerMap: 0.04, baselineDiv: BASELINE_UNIT_DIV.divineOrb },
    ],
    atlasPriorities: [
      "30 Core Atlas points toward Expedition chance, Logbook drops, and Runic Monster count.",
      "Expedition Atlas progression is unaffected by the 1.0.0 3-point League Pinnacle reduction.",
      "Skip dangerous Expedition remnants that brick your damage type or recovery.",
    ],
    tabletModsToBuy: [
      "Expedition Precursor Tablet: increased quantity of Logbooks dropped in Map.",
      "Expedition Precursor Tablet: increased number of Runic Monster Markers.",
      "Secondary mod: increased Monster Rarity or Pack Size.",
    ],
    liquidationChecklist: [
      "Batch-sell Expedition Logbooks on trade for div when stock reaches 10+.",
      "Dump Chaos Orb and Orb of Annulment drops on the Currency Exchange in div.",
      "Convert spare ex into div once you hit a round trade size to protect buying power.",
    ],
  },
  {
    id: "essence-strongbox-alch-go",
    ...stratMeta(
      "essence-strongbox-alch-go",
      "Essence + Strongbox Alch-and-Go Waystones",
      "Fast early-Atlas Essence and Ornate Strongbox loop powered by Doryani's Archaic Corruption.",
    ),
    stage: "league_start",
    budget: "low",
    atlasPointsNeeded: 25,
    mechanics: ["Essence", "Strongboxes", "Doryani's Archaic Corruption"],
    baseMapsPerHour: 18,
    variance: "low",
    minBankrollMultiplier: 10,
    riskProfile: {
      rippy: false,
      speedSensitive: false,
      bossHeavy: false,
      minEhp: 3500,
      minMaxPhysHit: 1500,
      recommendedSingleTarget: "low",
    },
    inputs: [
      { name: "Waystone", qtyPerMap: 1, baselineDiv: BASELINE_UNIT_DIV.waystoneT11 },
      { name: "Vaal Orb", qtyPerMap: 2, baselineDiv: BASELINE_UNIT_DIV.vaalOrb },
    ],
    outputs: [
      { name: "Essence of the Breach", qtyPerMap: 0.4, baselineDiv: BASELINE_UNIT_DIV.essenceOfTheBreach },
      { name: "Greater Essence of Haste", qtyPerMap: 3.2, baselineDiv: BASELINE_UNIT_DIV.greaterEssenceHaste },
      { name: "Greater Essence of Electricity", qtyPerMap: 2.8, baselineDiv: BASELINE_UNIT_DIV.greaterEssenceElectricity },
      { name: "Chaos Orb", qtyPerMap: 1.0, baselineDiv: BASELINE_UNIT_DIV.chaosOrb },
      { name: "Exalted Orb", qtyPerMap: 12, baselineDiv: BASELINE_UNIT_DIV.exaltedOrb },
    ],
    atlasPriorities: [
      "Take Doryani's Archaic Corruption for +13% chance to double-corrupt Essences.",
      "Path into Ornate Strongbox nodes (Jado's Stolen Relics now spawns Ornate Strongboxes).",
      "Prioritise Waystone sustain nodes until you comfortably chain T15/T16.",
    ],
    tabletModsToBuy: [
      "Precursor Tablet with additional Essence encounters or Strongboxes.",
      "Secondary mod: increased Pack Size or Monster Rarity.",
    ],
    liquidationChecklist: [
      "List Essence of the Breach in bulk for div (+20% max quality fractured demand).",
      "Sell Greater Essences on the Currency Exchange in stacks for ex or div.",
      "Keep a small Vaal Orb float to corrupt high-tier Essences without stalling maps.",
    ],
  },
  {
    id: "trial-sekhemas-chaos-rush",
    ...stratMeta(
      "trial-sekhemas-chaos-rush",
      "Trial of the Sekhemas / Chaos Soul Core & Jewel Rush",
      "Zero-Atlas-point runs targeting Soul Cores, Time-Lost Jewels, and Sanctum relics.",
    ),
    stage: "league_start",
    budget: "low",
    atlasPointsNeeded: 0,
    mechanics: ["Trial of the Sekhemas", "Trial of Chaos", "Soul Cores"],
    baseMapsPerHour: 7,
    variance: "medium",
    minBankrollMultiplier: 10,
    riskProfile: {
      rippy: false,
      speedSensitive: true,
      bossHeavy: false,
      minEhp: 5500,
      minMaxPhysHit: 2200,
      recommendedSingleTarget: "medium",
    },
    inputs: [
      { name: "Djinn Barya", qtyPerMap: 1, baselineDiv: BASELINE_UNIT_DIV.djinnBarya },
    ],
    outputs: [
      { name: "Soul Core of Azcapa", qtyPerMap: 0.3, baselineDiv: BASELINE_UNIT_DIV.soulCoreAzcapa },
      { name: "Soul Core of Zalatl", qtyPerMap: 0.8, baselineDiv: BASELINE_UNIT_DIV.soulCoreZalatl },
      { name: "Soul Core of Tacati", qtyPerMap: 0.7, baselineDiv: BASELINE_UNIT_DIV.soulCoreTacati },
      { name: "Exalted Orb", qtyPerMap: 15, baselineDiv: BASELINE_UNIT_DIV.exaltedOrb },
    ],
    atlasPriorities: [
      "0 Core Atlas points required — run immediately while finishing your 75-point Core Atlas.",
      "Cap Honour Resistance relics before speeding up floor clears.",
      "Prioritise merchant boons and Sacred Water routes that add boss drops.",
    ],
    tabletModsToBuy: [
      "Relic focus: Honour Resistance and Maximum Honour first.",
      "Secondary relic stats: increased Quantity of Relics dropped by monsters and Movement Speed.",
    ],
    liquidationChecklist: [
      "Price Soul Core of Azcapa and rare Soul Cores in div on the Currency Exchange.",
      "Dump common Soul Cores in bulk stacks for ex.",
      "Roll profits back into movement-speed relics or Atlas Waystone stock.",
    ],
  },
  {
    id: "breach-delirium-packsize",
    ...stratMeta(
      "breach-delirium-packsize",
      "Breach + Delirium High Pack-Size T15/T16",
      "Dense Breach + Delirium mapping for Simulacrum Splinters, Breach Splinters, Catalysts, and Liquid Emotions.",
    ),
    stage: "mid",
    budget: "mid",
    atlasPointsNeeded: 55,
    mechanics: ["Breach", "Delirium", "Simulacrum Splinters"],
    baseMapsPerHour: 13,
    variance: "medium",
    minBankrollMultiplier: 10,
    riskProfile: {
      rippy: true,
      speedSensitive: true,
      bossHeavy: false,
      minEhp: 8000,
      minMaxPhysHit: 3200,
      recommendedSingleTarget: "medium",
    },
    inputs: [
      { name: "Waystone", qtyPerMap: 1, baselineDiv: BASELINE_UNIT_DIV.waystoneT16 },
      { name: "Breach Tablet", qtyPerMap: 0.3, baselineDiv: BASELINE_UNIT_DIV.breachTablet },
      { name: "Delirium Tablet", qtyPerMap: 0.3, baselineDiv: BASELINE_UNIT_DIV.deliriumTablet },
      { name: "Liquid Paranoia", qtyPerMap: 2, baselineDiv: BASELINE_UNIT_DIV.liquidParanoia },
      { name: "Diluted Liquid Greed", qtyPerMap: 1, baselineDiv: BASELINE_UNIT_DIV.dilutedLiquidGreed },
    ],
    outputs: [
      { name: "Simulacrum Splinter", qtyPerMap: 26, baselineDiv: BASELINE_UNIT_DIV.simulacrumSplinter },
      { name: "Breach Splinter", qtyPerMap: 24, baselineDiv: BASELINE_UNIT_DIV.breachSplinter },
      { name: "Liquid Envy", qtyPerMap: 2.2, baselineDiv: BASELINE_UNIT_DIV.liquidEnvy },
      { name: "Xoph's Catalyst", qtyPerMap: 2.4, baselineDiv: BASELINE_UNIT_DIV.xophCatalyst },
      { name: "Esh's Catalyst", qtyPerMap: 2.0, baselineDiv: BASELINE_UNIT_DIV.eshCatalyst },
      { name: "Breachstone", qtyPerMap: 0.14, baselineDiv: BASELINE_UNIT_DIV.breachstone },
      { name: "Divine Orb", qtyPerMap: 0.12, baselineDiv: BASELINE_UNIT_DIV.divineOrb },
    ],
    atlasPriorities: [
      "Invest 55 Core Atlas points into Breach pack size, additional Breaches, and Delirium density.",
      "Do NOT waste Tablet slots on Waystone-chance mods — Boss Fragments ignore Tablet Waystone-chance.",
      "Loot Simulacrum Splinters mid-encounter (1.0.0 no longer holds them until fog ends).",
    ],
    tabletModsToBuy: [
      "Breach Precursor Tablet: additional Breaches and increased Pack Size in Breaches.",
      "Delirium Precursor Tablet: slower Delirium Fog dissipation and extra Monster Density.",
      "Pair with Item Rarity or Monster Effectiveness on open layouts.",
    ],
    liquidationChecklist: [
      "Batch-sell Simulacrum Splinters and Breach Splinters on the Currency Exchange for div.",
      "Sell Liquid Envy and spare Catalysts in bulk stacks once you hit 20+ units.",
      "List Breachstones in div directly whenever Splinter price lags Breachstone price.",
    ],
  },
  {
    id: "ritual-omen-hunting",
    ...stratMeta(
      "ritual-omen-hunting",
      "Ritual Omen & Audience with the King",
      "High-variance jackpot loop hunting Omen of Whittling, Exaltation Omens, and An Audience with the King.",
    ),
    stage: "mid",
    budget: "mid",
    atlasPointsNeeded: 60,
    mechanics: ["Ritual", "Deferred Omens", "Abyssal Omens"],
    baseMapsPerHour: 11,
    variance: "high",
    minBankrollMultiplier: 12,
    riskProfile: {
      rippy: true,
      speedSensitive: false,
      bossHeavy: false,
      minEhp: 7500,
      minMaxPhysHit: 3000,
      recommendedSingleTarget: "medium",
      ciFriendly: true,
    },
    inputs: [
      { name: "Waystone", qtyPerMap: 1, baselineDiv: BASELINE_UNIT_DIV.waystoneT16 },
      { name: "Ritual Tablet", qtyPerMap: 0.4, baselineDiv: BASELINE_UNIT_DIV.ritualTablet },
    ],
    outputs: [
      { name: "Omen of Whittling", qtyPerMap: 0.08, baselineDiv: BASELINE_UNIT_DIV.omenWhittling },
      { name: "Omen of Sinistral Exaltation", qtyPerMap: 0.55, baselineDiv: BASELINE_UNIT_DIV.omenSinistralExalt },
      { name: "Omen of Dextral Exaltation", qtyPerMap: 0.55, baselineDiv: BASELINE_UNIT_DIV.omenDextralExalt },
      { name: "An Audience with the King", qtyPerMap: 0.1, baselineDiv: BASELINE_UNIT_DIV.audienceWithTheKing },
      { name: "Fracturing Orb", qtyPerMap: 0.04, baselineDiv: BASELINE_UNIT_DIV.fracturingOrb },
      { name: "Divine Orb", qtyPerMap: 0.12, baselineDiv: BASELINE_UNIT_DIV.divineOrb },
    ],
    atlasPriorities: [
      "Invest 60 Core Atlas points into Ritual Omen favour chance, extra rerolls, and cheaper deferrals.",
      "Defeating The King in the Mists grants 3 Ritual Atlas Passive Points in 1.0.0.",
      "Remember Abyssal Omens are no longer 100% guaranteed and scale with quantity modifiers.",
    ],
    tabletModsToBuy: [
      "Ritual Precursor Tablet: increased chance for Ritual Favours to be Omens.",
      "Ritual Precursor Tablet: reduced Tribute cost for Deferring Favours.",
      "Secondary mod: free Favour reroll chance or increased Pack Size.",
    ],
    liquidationChecklist: [
      "Always defer Omen of Whittling and An Audience with the King immediately on sight.",
      "Price high-tier Omens and An Audience with the King in div on the Currency Exchange.",
      "Do not hold spare ex between sessions; rotate profits into your next Tablet set.",
    ],
  },
  {
    id: "conquerors-fortress-pinnacle",
    ...stratMeta(
      "conquerors-fortress-pinnacle",
      "1.0 Conquerors Fortress Siege & Pinnacle Boss Rush",
      "Full 75-point Core Atlas loop combining Castle sieges, Treasury reforging, and Boss Fragment farming.",
    ),
    stage: "endgame",
    budget: "high",
    atlasPointsNeeded: 75,
    mechanics: ["Conquerors of Wraeclast", "Castle Sieges", "Pinnacle Bosses"],
    baseMapsPerHour: 10,
    variance: "high",
    minBankrollMultiplier: 12,
    riskProfile: {
      rippy: true,
      speedSensitive: false,
      bossHeavy: true,
      minEhp: 10000,
      minMaxPhysHit: 4000,
      recommendedSingleTarget: "high",
    },
    inputs: [
      { name: "Waystone", qtyPerMap: 1, baselineDiv: BASELINE_UNIT_DIV.waystoneT16 },
      { name: "Precursor Tablet", qtyPerMap: 0.4, baselineDiv: BASELINE_UNIT_DIV.precursorTablet },
      { name: "Ancient Crisis Fragment", qtyPerMap: 0.2, baselineDiv: BASELINE_UNIT_DIV.ancientCrisisFragment },
    ],
    outputs: [
      { name: "Faded Crisis Fragment", qtyPerMap: 0.45, baselineDiv: BASELINE_UNIT_DIV.fadedCrisisFragment },
      { name: "Weathered Crisis Fragment", qtyPerMap: 0.45, baselineDiv: BASELINE_UNIT_DIV.weatheredCrisisFragment },
      { name: "Origin Cradle", qtyPerMap: 0.35, baselineDiv: BASELINE_UNIT_DIV.originCradle },
      { name: "Origin Spark", qtyPerMap: 0.35, baselineDiv: BASELINE_UNIT_DIV.originSpark },
      { name: "Fracturing Orb", qtyPerMap: 0.14, baselineDiv: BASELINE_UNIT_DIV.fracturingOrb },
      { name: "Divine Orb", qtyPerMap: 0.18, baselineDiv: BASELINE_UNIT_DIV.divineOrb },
    ],
    atlasPriorities: [
      "Full 75-point Core Atlas targeting Citadel/Fortress nodes and boss drop scaling.",
      "Roll high Waystone-chance mods on the Waystone itself — NOT on Precursor Tablets — for Boss Fragments.",
      "Keep real-time Atlas Commanders clearing safe Waystones while you push sieges.",
    ],
    tabletModsToBuy: [
      "Precursor Tablet: increased Monster Rarity and Item Rarity for Castle sieges.",
      "Precursor Tablet: increased Effectiveness of Monsters for denser endgame drops.",
      "Avoid burning Tablet suffixes on Waystone-chance when farming Boss Fragments.",
    ],
    liquidationChecklist: [
      "Sell Crisis Fragments, Origin Cradle, and Origin Spark in full sets for div.",
      "Price Fracturing Orbs on the Currency Exchange in div before crafting sessions.",
      "Track the 6 fail-on-death maps so you never risk an unrepeatable siege on a rippy mod roll.",
    ],
  },
  {
    id: "pinnacle-boss-rush",
    name: "Pinnacle Boss Rush (The Arbiter of Ash)",
    stage: "endgame",
    budget: "high",
    atlasPointsNeeded: 75,
    mechanics: ["Pinnacle Bosses", "Crisis Fragments"],
    summary:
      "Fast boss-to-boss cycle buying Crisis Fragment sets and flipping high-roll Arbiter uniques for div.",
    baseMapsPerHour: 12,
    variance: "high",
    minBankrollMultiplier: 10,
    riskProfile: {
      rippy: true,
      speedSensitive: false,
      bossHeavy: true,
      minEhp: 12000,
      minMaxPhysHit: 4500,
      recommendedSingleTarget: "high",
    },
    inputs: [
      { name: "Crisis Fragment Set (3x)", qtyPerMap: 1, baselineDiv: BASELINE_UNIT_DIV.crisisFragmentSet },
    ],
    outputs: [
      { name: "Morior Invictus", qtyPerMap: 0.25, baselineDiv: BASELINE_UNIT_DIV.moriorInvictus },
      { name: "Sine Aequo", qtyPerMap: 0.35, baselineDiv: BASELINE_UNIT_DIV.sineAequo },
      { name: "Ab Aeterno", qtyPerMap: 0.35, baselineDiv: BASELINE_UNIT_DIV.abAeterno },
      { name: "Solus Ipse", qtyPerMap: 0.25, baselineDiv: BASELINE_UNIT_DIV.solusIpse },
      { name: "Divine Orb", qtyPerMap: 0.65, baselineDiv: BASELINE_UNIT_DIV.divineOrb },
    ],
    atlasPriorities: [
      "Complete your 75-point Core Atlas and boss difficulty scaling before buying sets in bulk.",
      "Verify live Crisis Fragment Set cost against Morior Invictus value before every buy-in batch.",
    ],
    tabletModsToBuy: [
      "No Precursor Tablets required for direct Pinnacle invitations.",
      "Keep boss-ready flasks, charm charges, and elemental max-res swaps prepared.",
    ],
    liquidationChecklist: [
      "Check corrupt/socket rolls on Morior Invictus before listing — top combos sell far above floor div.",
      "Move Sine Aequo, Ab Aeterno, and Solus Ipse promptly to keep capital cycling.",
      "Re-price Crisis Fragment Set costs after every 10 runs to avoid buying into negative EV.",
    ],
  },
];

const CLEAR_SPEED_MULTIPLIER: Record<FarmingClearSpeed, number> = {
  slow: 0.65,
  medium: 1.0,
  fast: 1.25,
};

const FIT_ORDER: Record<FarmingBuildFit, number> = {
  ideal: 0,
  good: 1,
  risky: 2,
  incompatible: 3,
};

function demoteFit(current: FarmingBuildFit, cap: FarmingBuildFit): FarmingBuildFit {
  return FIT_ORDER[cap] > FIT_ORDER[current] ? cap : current;
}

function normalizeRateKey(raw: string): string {
  return raw.trim().toLowerCase();
}

function buildRateLookup(input: LiveFarmingPlanInput, divineInEx: number): Map<string, number> {
  const map = new Map<string, number>();
  const unit = input.liveRatesUnit ?? "div";

  if (input.liveRates) {
    for (const [key, val] of Object.entries(input.liveRates)) {
      if (typeof val === "number" && Number.isFinite(val) && val > 0) {
        map.set(normalizeRateKey(key), unit === "ex" ? val / divineInEx : val);
      }
    }
  }
  if (input.liveRatesEx) {
    for (const [key, val] of Object.entries(input.liveRatesEx)) {
      if (typeof val === "number" && Number.isFinite(val) && val > 0) {
        map.set(normalizeRateKey(key), val / divineInEx);
      }
    }
  }
  return map;
}

function resolveLineItem(
  spec: LineItemSpec,
  rateMap: Map<string, number>,
  matchedKeys: Set<string>,
): FarmingLineItem {
  const norm = normalizeRateKey(spec.name);
  const live = rateMap.get(norm);
  const isLive = live !== undefined;
  if (isLive) matchedKeys.add(spec.name);
  const unitPriceDiv = round4(isLive ? live : spec.baselineDiv);
  const totalDiv = round4(unitPriceDiv * spec.qtyPerMap);
  return {
    name: spec.name,
    qtyPerMap: spec.qtyPerMap,
    unitPriceDiv,
    totalDiv,
    priceSource: isLive ? "live" : "baseline",
  };
}

function freshnessFromItems(items: readonly FarmingLineItem[]): FarmingPriceFreshness {
  const liveCount = items.filter((i) => i.priceSource === "live").length;
  if (liveCount === 0) return "baseline_estimate";
  if (liveCount === items.length) return "live";
  return "partial_live";
}

function buildWaystoneExclusions(profile?: FarmingBuildProfile): string[] {
  const excludes: string[] = [];
  if (profile?.ci) {
    excludes.push("ele pen", "extra chaos", "less recovery");
  }
  if (profile?.regenDependent) {
    excludes.push("less recovery");
  }
  if (profile?.leechDependent) {
    excludes.push("less recovery");
  }
  if (profile?.brickMods?.length) {
    for (const raw of profile.brickMods) {
      const cleaned = raw.trim();
      if (cleaned) excludes.push(cleaned);
    }
  }
  return [...new Set(excludes.map((s) => s.toLowerCase()))];
}

function compileBuildWaystoneRegex(
  profile: FarmingBuildProfile | undefined,
  minWaystoneTier?: number,
  corruptedWaystones?: boolean,
): { regex: string; chars: number } {
  const exclude = buildWaystoneExclusions(profile);
  const maxChars = POE2_DEFAULT_COMPACT_LIMIT; // 50 chars

  // Keep build-specific exclusions as the primary payload so `!` hazards are never evicted
  // by optional tier/state clauses when compiling under the 50-char PoE 2 search cap.
  const baseExcludeOnly = compilePoe2Regex({
    domain: "waystone",
    exclude: exclude.length > 0 ? exclude : ["less recovery"],
    poe2_re_compatible: true,
    optimize_tokens: true,
    max_chars: maxChars,
  });

  if (minWaystoneTier !== undefined || corruptedWaystones !== undefined) {
    const withFilters = compilePoe2Regex({
      domain: "waystone",
      exclude: exclude.length > 0 ? exclude : ["less recovery"],
      min_tier: minWaystoneTier,
      corrupted: corruptedWaystones === true ? true : undefined,
      uncorrupted: corruptedWaystones === false ? true : undefined,
      poe2_re_compatible: true,
      optimize_tokens: true,
      max_chars: maxChars,
    });
    if (
      withFilters.regex.length <= maxChars &&
      withFilters.false_positives === 0 &&
      withFilters.omitted_clauses.length === 0
    ) {
      return { regex: withFilters.regex, chars: withFilters.regex.length };
    }
  }

  return {
    regex: baseExcludeOnly.regex,
    chars: baseExcludeOnly.regex.length,
  };
}

function evaluateBuildFit(
  spec: StrategyCalcSpec,
  profile: FarmingBuildProfile | undefined,
  minBankrollDiv: number,
  budgetDiv: number | undefined,
  atlasPoints: number | undefined,
): { fit: FarmingBuildFit; fitReasons: string[]; withinBudget: boolean } {
  let fit: FarmingBuildFit = "good";
  const fitReasons: string[] = [];
  const validBudgetDiv =
    typeof budgetDiv === "number" && Number.isFinite(budgetDiv) ? budgetDiv : undefined;
  const withinBudget = validBudgetDiv === undefined || validBudgetDiv >= minBankrollDiv;
  const rp = spec.riskProfile;

  if (profile?.ehp !== undefined && Number.isFinite(profile.ehp) && profile.ehp < rp.minEhp) {
    if (rp.rippy && profile.ehp < rp.minEhp * 0.65) {
      fit = demoteFit(fit, "incompatible");
      fitReasons.push(
        `Low EHP (${Math.round(profile.ehp)} vs ${rp.minEhp} safe threshold) risks frequent deaths in ${spec.name}.`,
      );
    } else {
      fit = demoteFit(fit, "risky");
      fitReasons.push(
        `EHP (${Math.round(profile.ehp)}) is below the ${rp.minEhp} comfort threshold for ${spec.name}.`,
      );
    }
  }

  if (
    profile?.maxPhysHit !== undefined &&
    Number.isFinite(profile.maxPhysHit) &&
    profile.maxPhysHit < rp.minMaxPhysHit
  ) {
    if (rp.rippy && profile.maxPhysHit < rp.minMaxPhysHit * 0.65) {
      fit = demoteFit(fit, "incompatible");
      fitReasons.push(
        `Low max phys hit (${Math.round(profile.maxPhysHit)} vs ${rp.minMaxPhysHit} safe threshold) exposes you to one-shots.`,
      );
    } else {
      fit = demoteFit(fit, "risky");
      fitReasons.push(
        `Max phys hit (${Math.round(profile.maxPhysHit)}) is below the ${rp.minMaxPhysHit} target for ${spec.name}.`,
      );
    }
  }

  if (rp.speedSensitive && profile?.clearSpeed === "slow") {
    fit = demoteFit(fit, "risky");
    fitReasons.push(
      `Slow clear speed under-utilises ${spec.name} timer/density payouts.`,
    );
  }

  if (rp.bossHeavy && profile?.singleTargetTier === "low") {
    fit = demoteFit(fit, spec.id === "pinnacle-boss-rush" ? "incompatible" : "risky");
    fitReasons.push(
      `Low single-target DPS bottlenecks boss clears in ${spec.name}.`,
    );
  }

  if (!withinBudget && validBudgetDiv !== undefined) {
    fit = demoteFit(fit, "risky");
    fitReasons.push(
      `Bankroll (${round2(validBudgetDiv)} div) is below the recommended ${minBankrollDiv} div buy-in buffer (10x+ input cost).`,
    );
  }

  if (atlasPoints !== undefined && Number.isFinite(atlasPoints) && atlasPoints < spec.atlasPointsNeeded) {
    fitReasons.push(
      `Requires ${spec.atlasPointsNeeded} Core Atlas points (you have ${Math.floor(atlasPoints)}); expect reduced payouts until filled.`,
    );
  }

  // Promote to ideal when there are no safety/speed/budget warnings and the build excels here
  const hasDemotion = FIT_ORDER[fit] > FIT_ORDER.good;
  if (!hasDemotion) {
    const idealReasons: string[] = [];
    if (rp.speedSensitive && profile?.clearSpeed === "fast") {
      idealReasons.push("Fast clear speed maximises dense encounter returns per hour.");
    }
    if (rp.bossHeavy && profile?.singleTargetTier === "high") {
      idealReasons.push("High single-target DPS handles boss mechanics comfortably.");
    }
    if (rp.ciFriendly && profile?.ci) {
      idealReasons.push("Chaos Inoculation negates chaos hits inside Ritual encounters.");
    }
    if (
      profile?.ehp !== undefined &&
      profile.ehp >= rp.minEhp * 1.4 &&
      !rp.speedSensitive &&
      !rp.bossHeavy
    ) {
      idealReasons.push("High EHP pool cruises through this strategy with low death risk.");
    }
    if (idealReasons.length > 0) {
      fit = "ideal";
      fitReasons.unshift(...idealReasons);
    } else if (fitReasons.length === 0) {
      fitReasons.push("Meets survivability, speed, and bankroll baselines.");
    }
  }

  return { fit, fitReasons, withinBudget };
}

/**
 * Computes a live-priced, build-matched PoE 2 1.0.1 farming plan with per-map input/output EV,
 * variance-safe bankroll sizing, build-fit compatibility gating, and a <=50-char Waystone regex.
 */
export function computeLiveFarmingPlan(
  input: LiveFarmingPlanInput = {},
): LiveFarmingPlanResult {
  const { exPerDiv, exPerDivSource } = resolveExPerDiv(input.divineInEx);
  const rateMap = buildRateLookup(input, exPerDiv);
  const matchedKeys = new Set<string>();
  const clearMult = CLEAR_SPEED_MULTIPLIER[input.buildProfile?.clearSpeed ?? "medium"];

  const safeBudgetDiv =
    typeof input.budgetDiv === "number" && Number.isFinite(input.budgetDiv)
      ? input.budgetDiv
      : undefined;
  const safeAtlasPoints =
    typeof input.atlasPoints === "number" && Number.isFinite(input.atlasPoints)
      ? Math.max(0, Math.floor(input.atlasPoints))
      : undefined;

  const { regex: waystoneRegex, chars: waystoneRegexChars } = compileBuildWaystoneRegex(
    input.buildProfile,
    input.minWaystoneTier,
    input.corruptedWaystones,
  );

  const selectedIds = input.strategyIds?.length
    ? new Set(input.strategyIds.map((s) => s.trim().toLowerCase()))
    : null;
  const specs = selectedIds
    ? STRATEGY_SPECS.filter((s) => selectedIds.has(s.id.toLowerCase()))
    : STRATEGY_SPECS;

  const allLineItems: FarmingLineItem[] = [];

  const strategies: RankedFarmingStrategy[] = specs.map((spec) => {
    const inputs = spec.inputs.map((item) => resolveLineItem(item, rateMap, matchedKeys));
    const outputs = spec.outputs.map((item) => resolveLineItem(item, rateMap, matchedKeys));
    const strategyItems = [...inputs, ...outputs];
    allLineItems.push(...strategyItems);

    const inputCostPerMapDiv = round4(inputs.reduce((sum, i) => sum + i.totalDiv, 0));
    const grossDropEvPerMapDiv = round4(outputs.reduce((sum, o) => sum + o.totalDiv, 0));
    const netDivPerMap = round4(grossDropEvPerMapDiv - inputCostPerMapDiv);
    const effectiveMapsPerHour = round1(spec.baseMapsPerHour * clearMult);
    const netDivPerHour = round2(netDivPerMap * effectiveMapsPerHour);
    const roiPct =
      inputCostPerMapDiv > 0
        ? round1((netDivPerMap / inputCostPerMapDiv) * 100)
        : 0;
    const minBankrollDiv = round2(Math.max(0.5, inputCostPerMapDiv * Math.max(10, spec.minBankrollMultiplier)));
    const priceFreshness = freshnessFromItems(strategyItems);

    const { fit, fitReasons, withinBudget } = evaluateBuildFit(
      spec,
      input.buildProfile,
      minBankrollDiv,
      safeBudgetDiv,
      safeAtlasPoints,
    );

    const executionKit: FarmingExecutionKit = {
      atlasPriorities: [...spec.atlasPriorities],
      tabletModsToBuy: [...spec.tabletModsToBuy],
      waystoneRegex,
      waystoneRegexChars,
      liquidationChecklist: [...spec.liquidationChecklist],
    };

    return {
      id: spec.id,
      name: spec.name,
      stage: spec.stage,
      budget: spec.budget,
      atlasPointsNeeded: spec.atlasPointsNeeded,
      mechanics: [...spec.mechanics],
      summary: spec.summary,
      fit,
      fitReasons,
      withinBudget,
      inputs,
      outputs,
      inputCostPerMapDiv,
      grossDropEvPerMapDiv,
      netDivPerMap,
      baseMapsPerHour: spec.baseMapsPerHour,
      effectiveMapsPerHour,
      netDivPerHour,
      roiPct,
      minBankrollDiv,
      variance: spec.variance,
      priceFreshness,
      executionKit,
    };
  });

  strategies.sort((a, b) => {
    const fitDiff = FIT_ORDER[a.fit] - FIT_ORDER[b.fit];
    if (fitDiff !== 0) return fitDiff;
    const hourlyDiff = b.netDivPerHour - a.netDivPerHour;
    if (Math.abs(hourlyDiff) > 1e-6) return hourlyDiff;
    return b.roiPct - a.roiPct;
  });

  const recommended = strategies.filter((s) => s.fit === "ideal" || s.fit === "good");
  const demoted = strategies.filter((s) => s.fit === "risky" || s.fit === "incompatible");

  return {
    patch: "1.0.1",
    divineInEx: exPerDiv,
    divineInExSource: exPerDivSource,
    priceFreshness: freshnessFromItems(allLineItems),
    liveRateKeysMatched: [...matchedKeys].sort((a, b) => a.localeCompare(b)),
    waystoneRegex,
    waystoneRegexChars,
    recommended,
    demoted,
    strategies,
  };
}
