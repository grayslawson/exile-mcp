import { matchModLineToTier, normalisePropertyNumber, parsePoe2Item } from "../crafting/parser.js";
import { DEFAULT_EX_PER_DIV } from "./divineRate.js";
import { DEFAULT_LEAGUE_STAGE_EX_PER_DIV } from "./defaultPrices.js";
import { isTabletItem, isWaystoneItem, priceTablet, priceWaystone } from "./endgamePricing.js";
import { findBuildsWantingItem } from "../data/builds.js";
import { loadBasesPack10 } from "../data/gamedata.js";
import { resolveBundledModPool } from "../data/pools.js";
import { buildTrade2SearchUrl, resolveTrade2StatId } from "../trade/url.js";
import type { ModPoolSpec, ParsedPoe2Item } from "../types.js";

export type LeaguePricingStage = "day1_3" | "week1_2" | "mid_late";

export interface MetaPricingContext {
  /** Top active ascendancies & ladder share percentages (e.g. from poe.ninja). */
  topAscendancies?: Array<{ name: string; sharePct: number }>;
  /** Currently trending skills / archetypes (e.g. ["Freezing Trap", "Spark", "Ice Shot"]). */
  hotSkills?: string[];
  /** Currently trending item bases (e.g. ["Breach Ring", "Siphoning Wand", "Warmonger Bow"]). */
  hotBases?: string[];
}

export interface PricingCalibrationProfile {
  /** Global multiplier applied to non-vendor estimates (default 1.0). */
  globalMultiplier?: number;
  /** Optional per-league-stage multiplier overrides (e.g. from backtest calibration). */
  stageMultipliers?: Partial<Record<LeaguePricingStage, number>>;
  /** Optional per-tier-band multiplier overrides. */
  tierBandMultipliers?: Partial<Record<ZeroCompPriceEstimate["tierBand"], number>>;
  /**
   * Optional per-(base-type/ilvl-band) multiplier overrides learned from live-vs-heuristic
   * calibration observations (keys from `pricingCalibrationBucketKey`).
   */
  bucketMultipliers?: Record<string, number>;
}

/** Canonical pricing method enum emitted by every pricer. */
export type PricingMethod = "live_comps" | "heuristic_fallback";
/** Explicit provenance of the returned numbers: live trade comps, the zero-comp model, or nothing usable. */
export type PriceSource = "live_comps" | "heuristic" | "none";
/** Historical string older clients/telemetry emitted for the zero-comp heuristic; still parsed, never emitted. */
export const LEGACY_ZERO_COMP_PRICING_METHOD = "zero_comp_fundamental_heuristic";
export const PRICING_METHODS: readonly PricingMethod[] = ["live_comps", "heuristic_fallback"];
export const PRICE_SOURCES: readonly PriceSource[] = ["live_comps", "heuristic", "none"];
export const PRICING_ILVL_BANDS = ["<65", "65-74", "75-80", "81-82", "83+"] as const;

export function pricingIlvlBand(ilvl: number | null | undefined): string {
  if (typeof ilvl !== "number" || !Number.isFinite(ilvl)) return "unknown";
  if (ilvl < 65) return "<65";
  if (ilvl < 75) return "65-74";
  if (ilvl < 81) return "75-80";
  if (ilvl < 83) return "81-82";
  return "83+";
}

/** Stable feedback key for a base-type/ilvl bucket (used by calibration observations and profile multipliers). */
export function pricingCalibrationBucketKey(input: {
  itemClass?: string | null;
  baseType?: string | null;
  ilvl?: number | null;
}): string {
  const base = (input.baseType || input.itemClass || "unknown").trim().toLowerCase();
  return `${base}::${pricingIlvlBand(input.ilvl)}`;
}

/** Normalizes any historical or current pricingMethod value into the canonical enum (null when unrecognized). */
export function normalizePricingMethod(raw: unknown): PricingMethod | null {
  if (typeof raw !== "string") return null;
  const v = raw.trim().toLowerCase();
  if (v === "live_comps") return "live_comps";
  if (v === "heuristic_fallback" || v === LEGACY_ZERO_COMP_PRICING_METHOD) return "heuristic_fallback";
  return null;
}

export function normalizePriceSource(raw: unknown): PriceSource | null {
  if (typeof raw !== "string") return null;
  const v = raw.trim().toLowerCase();
  return v === "live_comps" || v === "heuristic" || v === "none" ? v : null;
}

export function priceSourceForMethod(method: PricingMethod | null): PriceSource | null {
  if (method === "live_comps") return "live_comps";
  if (method === "heuristic_fallback") return "heuristic";
  return null;
}

export interface PricedModAssessment {
  line: string;
  tier: number | null;
  side: "prefix" | "suffix" | null;
  synergyBucket: string;
  weightScore: number;
  fractured: boolean;
  desecrated: boolean;
}

export interface CleanCraftingBaseAssessment {
  isCleanCraftingBase: boolean;
  totalExplicitMods: number;
  openAffixes: number;
  hasT1: boolean;
  hasT2: boolean;
  hasFracturedHighTier: boolean;
  highIlvl: boolean;
  endgameBase: boolean;
  minCompIlvl?: number;
}

const JEWELRY_SLOT_RE = /\b(?:ring|rings|amulet|amulets|belt|belts)\b/i;

function isEndgameCraftingBase(
  item: Pick<ParsedPoe2Item, "itemClass" | "baseType">,
  dataPath?: string,
): boolean {
  const clsLower = (item.itemClass ?? "").toLowerCase();
  const baseName = (item.baseType ?? "").trim();
  if (!baseName) return false;
  if (JEWELRY_SLOT_RE.test(`${clsLower} ${baseName}`)) return true;
  try {
    const pack = loadBasesPack10(dataPath);
    const entry = pack.bases[baseName];
    if (!entry) return false;
    const reqLvl = entry.req?.level ?? 0;
    return reqLvl >= 55;
  } catch {
    return false;
  }
}

export function assessCleanCraftingBase(
  item: Pick<ParsedPoe2Item, "itemClass" | "baseType" | "name" | "rarity" | "ilvl" | "corrupted" | "mirrored" | "sanctified" | "fractured" | "tabletMeta" | "waystoneMeta">,
  modBreakdown: readonly PricedModAssessment[],
  dataPath?: string,
): CleanCraftingBaseAssessment {
  const totalExplicitMods = modBreakdown.length;
  const openAffixes = Math.max(0, 6 - totalExplicitMods);
  const clsLower = (item.itemClass ?? "").toLowerCase();
  const baseLower = (item.baseType ?? "").toLowerCase();
  const isEndgameConsumable = isTabletItem(item) || isWaystoneItem(item);
  const isJewel =
    !JEWELRY_SLOT_RE.test(`${clsLower} ${baseLower}`) &&
    (/\bjewel(?:s)?\b/.test(clsLower) || /\b(?:jewel|emerald|sapphire|ruby|diamond)\b/.test(baseLower));

  const hasT1 = modBreakdown.some(
    (m) => (m.tier === 1 || (m.tier == null && m.weightScore >= 2.4)) && m.synergyBucket !== "utility",
  );
  const hasT2 = modBreakdown.some((m) => m.tier === 2 && m.synergyBucket !== "utility");
  const hasFracturedHighTier = modBreakdown.some(
    (m) => m.fractured && (m.tier != null ? m.tier <= 2 : m.weightScore >= 2.4) && m.synergyBucket !== "utility",
  );
  const highIlvl = item.ilvl >= 81;
  const endgameBase = isEndgameCraftingBase(item, dataPath);
  const minCompIlvl = item.ilvl >= 82 ? 82 : item.ilvl === 81 ? 81 : undefined;

  const isCleanCraftingBase =
    !isEndgameConsumable &&
    !isJewel &&
    (item.rarity === "magic" || item.rarity === "rare") &&
    !item.corrupted &&
    !item.mirrored &&
    !item.sanctified &&
    totalExplicitMods >= 1 &&
    totalExplicitMods <= 2 &&
    (hasT1 || hasT2 || hasFracturedHighTier);

  return {
    isCleanCraftingBase,
    totalExplicitMods,
    openAffixes,
    hasT1,
    hasT2,
    hasFracturedHighTier,
    highIlvl,
    endgameBase,
    minCompIlvl,
  };
}

export interface ZeroCompPriceEstimate {
  item: ParsedPoe2Item;
  league: string;
  resolvedPool: string | null;
  leagueStage: LeaguePricingStage;
  pricingMethod: PricingMethod;
  /** Explicit source for the numbers in this estimate. */
  priceSource: PriceSource;
  /** True when zero usable live comps backed the estimate (heuristic fallback). */
  zeroCompFallback: boolean;
  confidence: "low" | "medium";
  tierBand: "vendor" | "below_average" | "average" | "above_average" | "good" | "great" | "gg_premium";
  estimatedMinEx: number;
  estimatedMaxEx: number;
  estimatedMinDiv: number;
  estimatedMaxDiv: number;
  divineInExalted: number;
  recommendedListCurrency: "chaos" | "divine" | "exalted";
  recommendedStartPrice: string;
  defenseCeilingRatio: number | null;
  totalResistance: number;
  resistances: ResistanceSummary;
  /** Where divineInExalted / chaosPerDivine came from. Chaos figures are only printed when a chaos rate is known. */
  rateSource: "input" | "live_exchange" | "stage_default";
  chaosPerDivine: number | null;
  estimatedMinChaos: number | null;
  estimatedMaxChaos: number | null;
  synergyScore: number;
  metaDemandMultiplier: number;
  metaDemandBuilds: string[];
  metaDemandReasons: string[];
  modBreakdown: PricedModAssessment[];
  sellingTips: string[];
  tradeSearchUrl: string;
  caveat: string;
  legacyWarnings?: string[];
}

const DEFENCE_CEILINGS: Record<string, { es: number; ev: number; ar: number }> = {
  body: { es: 1100, ev: 2700, ar: 3400 },
  helmet: { es: 620, ev: 1700, ar: 1900 },
  boots: { es: 480, ev: 1400, ar: 1400 },
  gloves: { es: 380, ev: 1100, ar: 1100 },
  focus: { es: 500, ev: 0, ar: 0 },
  shield: { es: 360, ev: 750, ar: 1200 },
};

function slotKeyForDefences(cls: string): keyof typeof DEFENCE_CEILINGS | null {
  const l = cls.toLowerCase();
  if (l.includes("body")) return "body";
  if (l.includes("helmet")) return "helmet";
  if (l.includes("boot")) return "boots";
  if (l.includes("glove")) return "gloves";
  if (l.includes("foc")) return "focus";
  if (l.includes("shield") || l.includes("targe") || l.includes("buckler")) return "shield";
  return null;
}

export interface ParsedItemHeaderMetrics {
  pdps: number | null;
  edps: number | null;
  chaosDps: number | null;
  dps: number | null;
  aps: number | null;
  critChance: number | null;
  spirit: number | null;
  charmSlots: number | null;
  physAvg: number;
  eleAvg: number;
  fireAvg: number;
  coldAvg: number;
  lightningAvg: number;
  chaosAvg: number;
}

const DAMAGE_RANGE_RE = /(\d+(?:\.\d+)?)\s*[-–]\s*(\d+(?:\.\d+)?)/g;

function sumDamageRanges(text: string): number {
  let total = 0;
  for (const m of text.matchAll(DAMAGE_RANGE_RE)) {
    const lo = Number(m[1]);
    const hi = Number(m[2]);
    if (Number.isFinite(lo) && Number.isFinite(hi)) {
      total += (lo + hi) / 2;
    }
  }
  return total;
}

/** Normalizes a defence or physical DPS value to its 20% Quality equivalent (values already at >= 20% Q are unchanged). */
export function normalizeValueAt20Quality(value: number, quality: number): number {
  if (!Number.isFinite(value) || value <= 0) return value;
  const q = Number.isFinite(quality) && quality > 0 ? quality : 0;
  return q >= 20 ? value : Math.floor(Math.ceil(value / (1 + q / 100)) * 1.2);
}

/**
 * Parses weapon damage ranges (Physical, Elemental, Fire, Cold, Lightning, Chaos),
 * Attacks per Second, Critical Hit Chance, base Spirit, and Charm Slots directly from PoE2 item text.
 */
export function extractItemHeaderMetrics(itemText: string): ParsedItemHeaderMetrics {
  let physAvg = 0;
  let eleAvg = 0;
  let fireAvg = 0;
  let coldAvg = 0;
  let lightningAvg = 0;
  let chaosAvg = 0;
  let aps: number | null = null;
  let critChance: number | null = null;
  let spirit: number | null = null;
  let charmSlots: number | null = null;

  for (const rawLine of itemText.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line) continue;

    if (/^Physical\s+(?:Damage|Dmg):/i.test(line)) {
      physAvg += sumDamageRanges(normalisePropertyNumber(line));
      continue;
    }
    if (/^Elemental\s+(?:Damage|Dmg):/i.test(line)) {
      eleAvg += sumDamageRanges(normalisePropertyNumber(line));
      continue;
    }
    if (/^Fire\s+(?:Damage|Dmg):/i.test(line)) {
      fireAvg += sumDamageRanges(normalisePropertyNumber(line));
      continue;
    }
    if (/^Cold\s+(?:Damage|Dmg):/i.test(line)) {
      coldAvg += sumDamageRanges(normalisePropertyNumber(line));
      continue;
    }
    if (/^Lightning\s+(?:Damage|Dmg):/i.test(line)) {
      lightningAvg += sumDamageRanges(normalisePropertyNumber(line));
      continue;
    }
    if (/^Chaos\s+(?:Damage|Dmg):/i.test(line)) {
      chaosAvg += sumDamageRanges(normalisePropertyNumber(line));
      continue;
    }

    const apsM = line.match(/^Attacks\s+per\s+Second:\s*([\d,.]+)/i);
    if (apsM) {
      const v = Number(normalisePropertyNumber(apsM[1]!));
      if (Number.isFinite(v) && v > 0) aps = v;
      continue;
    }

    const critM = line.match(/^Critical\s+(?:Hit|Strike)\s+Chance:\s*([\d,.]+)%?/i);
    if (critM) {
      const v = Number(normalisePropertyNumber(critM[1]!));
      if (Number.isFinite(v) && v > 0) critChance = v;
      continue;
    }

    const spiritM = line.match(/^Spirit:\s*([\d,.]+)/i);
    if (spiritM) {
      const v = Number(normalisePropertyNumber(spiritM[1]!));
      if (Number.isFinite(v) && v > 0) spirit = Math.max(spirit ?? 0, v);
      continue;
    }

    const charmHeaderM = line.match(/^Charm\s+Slots:\s*([\d,.]+)/i);
    if (charmHeaderM) {
      const v = Number(normalisePropertyNumber(charmHeaderM[1]!));
      if (Number.isFinite(v) && v > 0) charmSlots = Math.max(charmSlots ?? 0, v);
      continue;
    }

    const charmModM = line.match(/^(?:Has\s+|\+?)(\d+)\s+(?:to\s+)?Charm\s+Slots?\b/i);
    if (charmModM) {
      const v = Number(charmModM[1]);
      if (Number.isFinite(v) && v > 0) charmSlots = Math.max(charmSlots ?? 0, v);
    }
  }

  const totalEleAvg = eleAvg + fireAvg + coldAvg + lightningAvg;
  const round1 = (v: number) => Math.round(v * 10) / 10;
  const pdps = aps && physAvg > 0 ? round1(physAvg * aps) : null;
  const edps = aps && totalEleAvg > 0 ? round1(totalEleAvg * aps) : null;
  const chaosDps = aps && chaosAvg > 0 ? round1(chaosAvg * aps) : null;
  const totalAvg = physAvg + totalEleAvg + chaosAvg;
  const dps = aps && totalAvg > 0 ? round1(totalAvg * aps) : null;

  return {
    pdps,
    edps,
    chaosDps,
    dps,
    aps,
    critChance,
    spirit,
    charmSlots,
    physAvg,
    eleAvg: totalEleAvg,
    fireAvg,
    coldAvg,
    lightningAvg,
    chaosAvg,
  };
}

export function isExceptionalSocketsForClass(itemClass: string, sockets: number): boolean {
  if (!(sockets > 0)) return false;
  const l = itemClass.toLowerCase();
  if (/\bbody\b|\bchest\b/.test(l)) return sockets >= 3;
  if (
    /\btwo[\s-]?hand|\b2h\b|\bbows?\b|\bcrossbows?\b|\btrarthan\s+cannons?\b|\bstaff\b|\bstaves\b|\bquarterstaff|\bquarterstaves|\bwarstaff\b|\btraps?\b/.test(
      l,
    )
  ) {
    return sockets >= 3;
  }
  if (/\bfoc(?:us|i)\b|\brings?\b|\bamulets?\b|\bbelts?\b|\bquivers?\b|\bjewels?\b/.test(l)) {
    return false;
  }
  if (
    /\bhelmets?\b|\bgloves?\b|\bboots?\b|\bshields?\b|\btarges?\b|\bbucklers?\b|\bone[\s-]?hand|\b1h\b|\bwands?\b|\bsceptres?\b|\bdaggers?\b|\bclaws?\b|\bspears?\b|\bflails?\b|\bmaces?\b|\bswords?\b|\baxes?\b/.test(
      l,
    )
  ) {
    return sockets >= 2;
  }
  return false;
}

function isWeaponClass(cls: string): boolean {
  return /wand|bow|staves|staff|sceptre|crossbow|dagger|claw|spear|flail|mace|sword|axe|trap|trarthan\s+cannon/i.test(cls);
}

function resolveExactOrAliasPool(candidates: readonly string[], dataPath?: string): ModPoolSpec | null {
  for (const name of candidates) {
    const pool = resolveBundledModPool(name, dataPath);
    if (pool && candidates.some((c) => c.toLowerCase() === pool.itemClass.toLowerCase())) {
      return pool;
    }
  }
  for (const name of candidates) {
    const pool = resolveBundledModPool(name, dataPath);
    if (pool) return pool;
  }
  return null;
}

function resolvePricingModPool(item: ParsedPoe2Item, dataPath?: string): ModPoolSpec | null {
  const combined = `${item.itemClass ?? ""} ${item.baseType ?? ""}`.toLowerCase();
  const direct =
    (item.baseType ? resolveBundledModPool(item.baseType, dataPath) : null) ??
    (item.itemClass ? resolveBundledModPool(item.itemClass, dataPath) : null);
  if (direct) {
    const clsLower = item.itemClass?.trim().toLowerCase() ?? "";
    const isSplitShieldQuery = /^shields?\s*\(\s*str(?:\s*\/\s*(?:dex|int))?\s*\)$/.test(clsLower);
    if (!isSplitShieldQuery || direct.itemClass.toLowerCase() === clsLower) {
      return direct;
    }
  }

  if (/\btarge(?:s)?\b/.test(combined)) {
    return resolveExactOrAliasPool(["Targes", "Shields (STR/DEX)"], dataPath);
  }
  if (/\bcrest\s+shield(?:s)?\b/.test(combined)) {
    return resolveExactOrAliasPool(["Crest Shields", "Shields (STR/INT)"], dataPath);
  }
  if (/\btower\s+shield(?:s)?\b/.test(combined)) {
    return resolveExactOrAliasPool(["Tower Shields", "Shields (STR)"], dataPath);
  }
  if (/\bshields?\s*\(\s*str\s*\/\s*dex\s*\)/i.test(combined)) {
    return resolveExactOrAliasPool(["Shields (STR/DEX)", "Targes"], dataPath);
  }
  if (/\bshields?\s*\(\s*str\s*\/\s*int\s*\)/i.test(combined)) {
    return resolveExactOrAliasPool(["Shields (STR/INT)", "Crest Shields"], dataPath);
  }
  if (/\bshields?\s*\(\s*str\s*\)/i.test(combined)) {
    return resolveExactOrAliasPool(["Shields (STR)", "Tower Shields"], dataPath);
  }
  if (/\bbladed\s+spear\b/.test(combined)) return resolveBundledModPool("Spears", dataPath);
  if (/\bone[\s-]+hand(?:ed)?\s+sword(?:s)?\b/.test(combined)) return resolveBundledModPool("One Hand Swords", dataPath);
  if (/\btwo[\s-]+hand(?:ed)?\s+sword(?:s)?\b/.test(combined)) return resolveBundledModPool("Two Hand Swords", dataPath);
  if (/\bdagger(?:s)?\b/.test(combined)) return resolveBundledModPool("Daggers", dataPath);
  return null;
}

function detectLegacy100Mods(item: ParsedPoe2Item, resolvedClass: string, allLines: string[]): string[] {
  const warnings: string[] = [];
  const slotText = `${resolvedClass} ${item.itemClass ?? ""} ${item.baseType ?? ""}`.toLowerCase();
  const nameAndBase = `${item.name ?? ""} ${item.baseType ?? ""}`;

  const isWand = /\bwand(?:s)?\b/.test(slotText);
  const isFocus = /\bfoc(?:us|i)\b/.test(slotText);
  const isStaff = /\bstaff\b|\bstaves\b/.test(slotText) && !/quarterstaff|quarterstaves/.test(slotText);
  const isJewel =
    !/\b(?:ring|rings|amulet|amulets|belt|belts)\b/i.test(slotText) &&
    /\bjewel(?:s)?\b|\bemerald\b|\bsapphire\b|\bruby\b|\bdiamond\b/.test(slotText);
  const isGloves = /\bglove(?:s)?\b|\bgauntlet|\bbracer|\bwrap|\bmitt/.test(slotText);
  const isBelt = /\bbelt(?:s)?\b|\bsash\b/.test(slotText);
  const isQuiver = /\bquiver(?:s)?\b/.test(slotText);
  const isHelmet = /\bhelmet(?:s)?\b|\bhelm\b|\bcirclet\b|\bcrown\b|\btiara\b|\bhood\b|\bmask\b/.test(slotText);
  const isAmulet = /\bamulet(?:s)?\b|\bpendant\b/.test(slotText);
  const isMartialWeapon =
    /\b(?:bow|crossbow|trarthan\s+cannon|spear|quarterstaff|quarterstaves|mace|sword|axe|dagger|claw|flail|trap)\b/.test(
      slotText,
    );

  if (/\bsword\s+spear\b/i.test(item.baseType)) {
    warnings.push('Legacy base name: "Sword Spear" was renamed to "Bladed Spear" in PoE2 1.0.0.');
  }
  if (/aerisvane['’]?s\s+wings/i.test(nameAndBase)) {
    warnings.push('Legacy Unique name: "Aerisvane\'s Wings" was renamed to "Pledge of Absolution" in PoE2 1.0.0.');
  }
  if (/\binfernoclasp\b/i.test(nameAndBase)) {
    warnings.push('Legacy Unique name: "Infernoclasp" was reworked and renamed to "Molten Tenet" in PoE2 1.0.0.');
  }
  if (/\bkingsguard\b/i.test(nameAndBase)) {
    warnings.push('Legacy Unique name: "Kingsguard" was reworked and renamed to "The Biting Gale" in PoE2 1.0.0.');
  }
  if (/\bthe\s+dancing\s+mirage\b/i.test(nameAndBase)) {
    warnings.push('Legacy Unique name: "The Dancing Mirage" was reworked and renamed to "Vow of Noama" in PoE2 1.0.0.');
  }
  if (/\bruneforged\b/i.test(nameAndBase) && (item.rarity === "unique" || /radiant grief|lace hood/i.test(nameAndBase))) {
    warnings.push(
      'Legacy base label: "Runeforged" on Radiant Grief (Lace Hood) was renamed to "Runemastered" in PoE2 1.0.0 (verify whether this base uses the Runemastered tier).',
    );
  }

  for (const line of [...item.implicits, ...allLines]) {
    const spellM = line.match(
      /^\+?(\d+)\s+to\s+Level\s+of\s+all\s+(?:(Fire|Cold|Lightning|Chaos|Physical)\s+)?Spell\s+(?:Skills|Gems)\b/i,
    );
    if (spellM) {
      const level = Number(spellM[1]);
      const tag = spellM[2];
      if (isWand && ((!tag && level > 3) || (tag && level > 4))) {
        warnings.push(
          `Legacy pre-1.0 roll: "${line}" exceeds PoE2 1.0.0 Spell gem level caps (Wand +3 all / +4 specific; Focus +1; Staff +4/+5), and Spell level mods flipped from suffixes to prefixes in 1.0.0.`,
        );
      } else if (isFocus && level > 1) {
        warnings.push(
          `Legacy pre-1.0 roll: "${line}" exceeds PoE2 1.0.0 Spell gem level caps (Focus +1 all; Wand +3/+4; Staff +4/+5), and Spell level mods flipped from suffixes to prefixes in 1.0.0.`,
        );
      } else if (isStaff && ((!tag && level > 4) || (tag && level > 5))) {
        warnings.push(
          `Legacy pre-1.0 roll: "${line}" exceeds PoE2 1.0.0 Spell gem level caps (Staff +4 all / +5 specific; Wand +3/+4; Focus +1), and Spell level mods flipped from suffixes to prefixes in 1.0.0.`,
        );
      }
    }

    const skillM = line.match(
      /^\+?(\d+)\s+to\s+Level\s+of\s+all\s+(Projectile|Melee|Minion)\s+(?:Skills|Gems)\b/i,
    );
    if (skillM) {
      const level = Number(skillM[1]);
      const kind = skillM[2]!.toLowerCase();
      if (isQuiver && kind === "projectile" && level > 1) {
        warnings.push(
          `Legacy pre-1.0 roll: "${line}" exceeds PoE2 1.0.0 Quiver Projectile Skills cap (+1 maximum on Quivers in 1.0.0).`,
        );
      } else if (isHelmet && kind === "minion" && level > 2) {
        warnings.push(
          `Legacy pre-1.0 roll: "${line}" exceeds PoE2 1.0.0 Helmet Minion Skills cap (+2 maximum on Helmets).`,
        );
      } else if (isGloves && kind === "melee" && level > 2) {
        warnings.push(
          `Legacy pre-1.0 roll: "${line}" exceeds PoE2 1.0.0 Gloves Melee Skills cap (+2 maximum on Gloves).`,
        );
      } else if (isFocus && kind === "minion" && level > 2) {
        warnings.push(
          `Legacy pre-1.0 roll: "${line}" exceeds PoE2 1.0.0 Focus Minion Skills cap (+2 maximum on Foci).`,
        );
      } else if (isAmulet && level > 3) {
        warnings.push(
          `Legacy pre-1.0 roll: "${line}" exceeds PoE2 1.0.0 Amulet skill level cap (+3 maximum on Amulets).`,
        );
      }
    }

    const castSpeedM = line.match(/^(\d+)%\s+increased\s+Cast\s+Speed\b/i);
    if (castSpeedM) {
      const castSpeed = Number(castSpeedM[1]);
      if ((isWand || isFocus) && castSpeed > 30) {
        warnings.push(
          `Legacy pre-1.0 roll: "${line}" exceeds the PoE2 1.0.0 Cast Speed T1 cap on Wands and Foci (28–30%, previously 33–35%).`,
        );
      } else if (isStaff && castSpeed > 48) {
        warnings.push(
          `Legacy pre-1.0 roll: "${line}" exceeds the PoE2 1.0.0 Cast Speed T1 cap on Staves (43–48%, previously 50–52%).`,
        );
      }
    }

    if (isBelt) {
      const charmM = line.match(/^\+?(\d+)\s+(?:to\s+)?Charm\s+Slots?\b/i);
      if (charmM && Number(charmM[1]) > 2) {
        warnings.push(
          `Legacy pre-1.0 implicit: "${line}" — Belt Charm Slot implicits cap at +1–2 in PoE2 1.0.0 (previously +1–3).`,
        );
      }
    }

    if (isWand && /\bmagnitude\s+of\s+bleeding\b/i.test(line)) {
      warnings.push(
        `Legacy pre-1.0 roll: "${line}" — the Desecrated Wand prefix granting Magnitude of Bleeding you inflict was replaced with 74–89% increased Damage Over Time in PoE2 1.0.0.`,
      );
    }

    if (isJewel && /\bcritical\s+hit\s+chance\b/i.test(line)) {
      warnings.push(
        `Legacy pre-1.0 roll: "${line}" — Critical Hit Chance modifiers were removed from Jewels in PoE2 1.0.0.`,
      );
    }

    if (isJewel && /\bincreased\s+attack\s+speed\s+with\b/i.test(line)) {
      warnings.push(
        `Legacy pre-1.0 roll: "${line}" — weapon-specific Attack Speed modifiers were removed from Jewels in PoE2 1.0.0 (only generic #% increased Attack Speed can roll).`,
      );
    }

    if (
      isJewel &&
      /\bincreased\s+critical\s+(?:spell\s+damage\s+bonus|damage\s+bonus\s+(?:with|for))\b/i.test(line)
    ) {
      warnings.push(
        `Legacy pre-1.0 roll: "${line}" — weapon- and skill-type-specific Critical Damage Bonus modifiers are no longer obtainable on Jewels in PoE2 1.0.0.`,
      );
    }

    if (isGloves && /\bcritical\s+(?:spell\s+|attack\s+)?damage\s+bonus\b/i.test(line)) {
      warnings.push(
        `Legacy pre-1.0 roll: "${line}" — Critical Damage Bonus modifiers were removed from Gloves in PoE2 1.0.0 (replaced by Critical Hit Chance on Gloves).`,
      );
    }

    if (isGloves && /(?:\bdaze\s+on\s+hit\b|\bchance\s+to\s+daze\b)/i.test(line)) {
      warnings.push(
        `Legacy pre-1.0 roll: "${line}" — the "of Amanamu" chance to Daze on Hit modifier can no longer roll on Gloves in PoE2 1.0.0.`,
      );
    }

    if ((isGloves || isJewel) && /\bincision\b/i.test(line)) {
      warnings.push(
        `Legacy pre-1.0 roll: "${line}" — chance to inflict Incision on Hit modifiers can no longer roll in PoE2 1.0.0.`,
      );
    }

    if (isMartialWeapon && /^\+?\d+(?:\.\d+)?%\s+to\s+Critical\s+Hit\s+Chance\b/i.test(line)) {
      warnings.push(
        `Legacy pre-1.0 roll: "${line}" — 1.0.0 Martial Weapons roll local #% increased Critical Hit Chance (57–66% at T1) instead of flat +#% to Critical Hit Chance (+4.41–5% at T1).`,
      );
    }
  }

  return [...new Set(warnings)];
}

function classifySynergyBucket(line: string): string {
  const l = line.toLowerCase();
  if (/level of all .* skills/.test(l)) return "skill_levels";
  if (/movement speed/.test(l)) return "movement_speed";
  if (/\bto spirit\b|increased spirit\b/.test(l)) return "spirit";
  if (/allies in your presence|minions (?:have|deal)/.test(l)) return "minion_support";
  if (/resistance/.test(l)) return "resistance";
  if (/energy shield|evasion|armour|deflection|maximum life|\bblock\s+chance\b/.test(l)) return "defence";
  if (
    /cast speed|spell damage|spell skill|critical.*spell|gain \d+% of damage as extra|(?:increased|more)\s+(?:fire|cold|lightning|chaos|elemental|spell)\s+damage(?!\s+with\s+attack)/.test(
      l,
    )
  ) {
    return "caster_damage";
  }
  if (
    /attack speed|physical damage|elemental damage with attacks|adds \d+ to \d+ .* damage|critical hit chance|critical damage|trap\s+(?:throwing\s+speed|damage)|magnitude\s+of\s+(?:bleeding|poison|ailments|ignite|shock)/.test(
      l,
    )
  ) {
    return "attack_damage";
  }
  if (/rarity of items/.test(l)) return "rarity";
  if (/strength|dexterity|intelligence|all attributes/.test(l)) return "attributes";
  return "utility";
}

export interface ResistanceSummary {
  fire: number;
  cold: number;
  lightning: number;
  chaos: number;
  /** fire + cold + lightning, with "all Elemental Resistances" counted into each of the three. */
  elemental: number;
  /** elemental + chaos (chaos counted once, not weighted). */
  total: number;
}

const RES_RANGE_STRIP_RE = /\(\d+(?:\.\d+)?-\d+(?:\.\d+)?\)/g;
const RES_LINE_RE = /([+-]?\d+(?:\.\d+)?)%\s+to\s+(.+?)\s+Resistances?\b/i;
const ALL_ELE_RES_RE = /\ball elemental\b/;
const FIRE_RES_RE = /\bfire\b/;
const COLD_RES_RE = /\bcold\b/;
const LIGHTNING_RES_RE = /\blightning\b/;
const CHAOS_RES_RE = /\bchaos\b/;
const MOVEMENT_SPEED_RE = /(\d+)%\s+increased\s+Movement\s+Speed/i;

/** Sums resistances from mod lines; tolerates `+36(36-40)%` roll ranges and "Fire and Cold" dual mods. */
export function summarizeResistances(lines: readonly string[]): ResistanceSummary {
  const r = { fire: 0, cold: 0, lightning: 0, chaos: 0 };
  for (const raw of lines) {
    const line = raw.replace(RES_RANGE_STRIP_RE, "");
    const m = line.match(RES_LINE_RE);
    if (!m) continue;
    const val = Number(m[1]);
    const what = m[2]!.toLowerCase();
    if (ALL_ELE_RES_RE.test(what)) {
      r.fire += val;
      r.cold += val;
      r.lightning += val;
      continue;
    }
    if (FIRE_RES_RE.test(what)) r.fire += val;
    if (COLD_RES_RE.test(what)) r.cold += val;
    if (LIGHTNING_RES_RE.test(what)) r.lightning += val;
    if (CHAOS_RES_RE.test(what)) r.chaos += val;
  }
  const elemental = r.fire + r.cold + r.lightning;
  return { ...r, elemental, total: elemental + r.chaos };
}

function sumResistance(lines: string[]): number {
  return summarizeResistances(lines).total;
}

function extractMovementSpeed(lines: string[]): number {
  for (const line of lines) {
    const m = line.match(MOVEMENT_SPEED_RE);
    if (m) return Number(m[1]);
  }
  return 0;
}

function tierPoints(tier: number | null, bucket: string, line?: string): number {
  const bucketMult =
    bucket === "skill_levels" || bucket === "spirit" || bucket === "movement_speed"
      ? 1.35
      : bucket === "utility"
        ? 0.2
        : bucket === "attributes"
          ? 0.55
          : 1.0;
  if (tier == null) {
    // Essence/Desecrated/unmatched +N to Level of all ... Skills (e.g. Perfect Essence of Battle +4 Attack Skills on Bow)
    if (bucket === "skill_levels" && line) {
      const m = line.match(/\+(\d+)\s+to\s+level\s+of\s+all\b/i);
      const lvl = m ? Number(m[1]) : 0;
      if (lvl >= 4) return 2.4 * bucketMult;
      if (lvl === 3) return 2.0 * bucketMult;
      if (lvl === 2) return 1.5 * bucketMult;
      if (lvl === 1) return 1.1 * bucketMult;
    }
    // Unknown tier (e.g. Desecrated or unmatched line): conservative mid score if useful bucket
    return bucket === "utility" ? 0.15 : 0.7 * bucketMult;
  }
  if (tier === 1) return 2.4 * bucketMult;
  if (tier === 2) return 1.8 * bucketMult;
  if (tier === 3) return 1.25 * bucketMult;
  if (tier === 4) return 0.75 * bucketMult;
  if (tier === 5) return 0.4 * bucketMult;
  return 0.15 * bucketMult;
}

/** Smooth piecewise log-linear interpolation across (score -> div) anchors. */
function interpolateLogLinear(score: number, anchors: ReadonlyArray<readonly [number, number]>): number {
  if (score <= anchors[0]![0]) return anchors[0]![1];
  for (let i = 1; i < anchors.length; i++) {
    const [x0, y0] = anchors[i - 1]!;
    const [x1, y1] = anchors[i]!;
    if (score <= x1) {
      const t = (score - x0) / Math.max(1e-9, x1 - x0);
      return Math.exp(Math.log(Math.max(1e-6, y0)) * (1 - t) + Math.log(Math.max(1e-6, y1)) * t);
    }
  }
  const [xPrev, yPrev] = anchors[anchors.length - 2]!;
  const [xLast, yLast] = anchors[anchors.length - 1]!;
  const slope = (Math.log(yLast) - Math.log(yPrev)) / Math.max(1e-9, xLast - xPrev);
  const cappedExtra = Math.min(45, score - xLast);
  return yLast * Math.exp(slope * cappedExtra);
}

/**
 * Zero-comp fundamental item pricer for Path of Exile 2.
 * Estimates an item's price band when Trade2 has few or zero comparable listings by combining:
 * 1. Exact mod-tier scoring against the bundled PoE2 1.0 mod pool (or Ctrl+Alt+C tier hints),
 * 2. Multiplicative synergy weighting for mutual damage/defence/resistance/skill mods,
 * 3. Armour/Evasion/ES defense ceiling ratio + total Resistance (135% benchmark) + Movement Speed,
 * 4. Exceptional base bonuses (2-socket, >20% quality, fractured T1, open finishable affix slots),
 * 5. Exponential top-end scaling (90% -> 95% -> 98% -> 99-100% of ceiling) & league-stage calibration.
 *
 * Always includes a clickable Trade2 search link so the player can verify live comps whenever available.
 */
interface ArchetypeMatcher {
  archetype: string;
  ascendancies: string[];
  test: (item: ParsedPoe2Item, poolClass: string, linesText: string) => boolean;
}

const META_ARCHETYPE_MATCHERS: readonly ArchetypeMatcher[] = [
  {
    archetype: "Spell / ES Caster (Stormweaver / Chronomancer / Blood Mage)",
    ascendancies: ["Stormweaver", "Chronomancer", "Blood Mage", "Disciple of Varashta"],
    test: (item, cls, text) =>
      (/wand|staves|foci|amulet|helmet.*int|body.*int|boots.*int/i.test(cls) &&
        (/spell skills|cast speed|spell damage|energy shield/i.test(text) || (item.defences?.energyShield ?? 0) >= 220)),
  },
  {
    archetype: "Minion / Spirit (Infernalist / Lich)",
    ascendancies: ["Infernalist", "Lich"],
    test: (_item, cls, text) =>
      /minion skills|\bspirit\b/i.test(text) && /sceptre|amulet|helmet|body/i.test(cls),
  },
  {
    archetype: "Bow / Projectile Crit (Deadeye / Pathfinder / Amazon)",
    ascendancies: ["Deadeye", "Pathfinder", "Amazon"],
    test: (_item, cls, text) =>
      /bow|quiver|gloves|ring/i.test(cls) && /physical damage|attack speed|projectile|critical hit chance/i.test(text),
  },
  {
    archetype: "Duelist Sword / Parry / Bleed (Knight / Master at Arms)",
    ascendancies: ["Knight", "Master at Arms", "Duelist"],
    test: (_item, cls, text) =>
      /sword|targe|shield/i.test(cls) && /physical damage|attack speed|critical|bleed|block/i.test(text),
  },
  {
    archetype: "Shadow Dagger / Trap / Crit (Assassin / Infiltrator)",
    ascendancies: ["Assassin", "Infiltrator", "Shadow"],
    test: (_item, cls, text) =>
      /dagger|trap|boots.*dex\/int|body.*dex\/int|helmet.*dex\/int/i.test(cls) ||
      (/critical|trap|poison|chaos/i.test(text) && /dagger|trap|ring|amulet/i.test(cls)),
  },
  {
    archetype: "Elemental Bleed (Ritualist / Blood Mage)",
    ascendancies: ["Ritualist", "Blood Mage"],
    test: (_item, cls, text) =>
      /bleeding/i.test(text) && /spear|sword|bow|ring|amulet|gloves|wand/i.test(cls),
  },
  {
    archetype: "Monk Quarterstaff / EV-ES (Invoker / Acolyte of Chayula)",
    ascendancies: ["Invoker", "Acolyte of Chayula", "Martial Artist"],
    test: (_item, cls, text) =>
      /quarterstaves|dex\/int/i.test(cls) && /physical damage|critical|attack speed|evasion|energy shield|chaos/i.test(text),
  },
  {
    archetype: "Crossbow / Grenade (Gemling Legionnaire / Witchhunter / Tactician)",
    ascendancies: ["Gemling Legionnaire", "Witchhunter", "Tactician"],
    test: (_item, cls, text) =>
      /crossbow/i.test(cls) || (/projectile|attack speed|all attributes/i.test(text) && /amulet|ring|gloves/i.test(cls)),
  },
];

function evaluateMetaDemand(
  item: ParsedPoe2Item,
  poolClass: string,
  allLines: string[],
  metaContext?: MetaPricingContext,
  dataPath?: string,
): { multiplier: number; builds: string[]; reasons: string[] } {
  const text = `${item.baseType} ${item.implicits.join(" ")} ${allLines.join(" ")}`;
  const matched = META_ARCHETYPE_MATCHERS.filter((m) => m.test(item, poolClass, text));
  const indexedMatches = findBuildsWantingItem({
    baseType: item.baseType,
    itemClass: poolClass,
    lines: allLines,
    dataPath,
  });
  const builds = [
    ...matched.map((m) => m.archetype),
    ...indexedMatches.map((m) => `${m.build.title}${m.build.creator ? ` (${m.build.creator})` : ""}`),
  ];
  const reasons: string[] = [];
  if (indexedMatches.length > 0) {
    const names = indexedMatches.slice(0, 3).map((m) => m.build.title).join(", ");
    const modHits = [...new Set(indexedMatches.flatMap((m) => m.matchedMods))].slice(0, 4).join(", ");
    reasons.push(`Matches ${indexedMatches.length} indexed 1.0 build(s) (${names}) wanting ${modHits}.`);
  }

  let mult = 1.0;

  // Universal demand slots (30%+ MS boots, double/tri-res + life/ES jewelry) stay liquid in every meta
  const isUniversalSlot =
    (/boots/i.test(poolClass) && extractMovementSpeed(allLines) >= 30) ||
    (/ring|amulet|belt/i.test(poolClass) && sumResistance(allLines) >= 70);
  if (isUniversalSlot) {
    mult += 0.12;
    reasons.push("Universal slot demand (30%+ MS boots or high-resistance jewelry stays liquid across all builds).");
  }

  if (metaContext?.topAscendancies && metaContext.topAscendancies.length > 0 && matched.length > 0) {
    const shareByAsc = new Map(
      metaContext.topAscendancies.map((a) => [a.name.trim().toLowerCase(), a.sharePct]),
    );
    let coveredShare = 0;
    const hitAscs: string[] = [];
    for (const m of matched) {
      for (const asc of m.ascendancies) {
        const share = shareByAsc.get(asc.toLowerCase());
        if (share != null && share > 0) {
          coveredShare += share;
          hitAscs.push(`${asc} (${share.toFixed(1)}%)`);
        }
      }
    }
    if (coveredShare >= 25) {
      mult += 0.35;
      reasons.push(`High live meta overlap (${coveredShare.toFixed(1)}% ladder share: ${hitAscs.slice(0, 3).join(", ")}) -> +35% demand premium.`);
    } else if (coveredShare >= 12) {
      mult += 0.18;
      reasons.push(`Solid live meta overlap (${coveredShare.toFixed(1)}% ladder share: ${hitAscs.slice(0, 3).join(", ")}) -> +18% demand premium.`);
    } else if (coveredShare > 0 && coveredShare < 4 && !isUniversalSlot) {
      mult -= 0.12;
      reasons.push(`Niche live meta share (${coveredShare.toFixed(1)}% ladder share) -> slower liquidity; price patiently or craft for a broader slot.`);
    }
  } else if (matched.length >= 2) {
    mult += 0.12;
    reasons.push(`Cross-archetype appeal (${matched.length} meta build families want these stats).`);
  }

  if (metaContext?.hotBases?.length) {
    const baseLower = (item.baseType || poolClass).toLowerCase();
    const hitBase = metaContext.hotBases.find((b) => baseLower.includes(b.toLowerCase()));
    if (hitBase) {
      mult += 0.15;
      reasons.push(`Hot creator/meta base ("${hitBase}") -> +15% base demand premium.`);
    }
  }

  return {
    multiplier: Math.round(Math.max(0.8, Math.min(1.8, mult)) * 100) / 100,
    builds,
    reasons,
  };
}

export interface WholeDivineOrChaosPrice {
  currency: "divine" | "chaos";
  amount: number;
  label: string;
}

/**
 * Formats a player-facing listing price in **whole divines** (`>= 1` div -> rounded integer `N div`)
 * or **integer chaos** (`< 1` div -> `M chaos`), never fractional divines.
 */
export function formatWholeDivineOrChaosPrice(input: {
  chaos: number;
  chaosPerDivine: number;
}): WholeDivineOrChaosPrice | null {
  const { chaos, chaosPerDivine } = input;
  if (!Number.isFinite(chaos) || chaos <= 0 || !Number.isFinite(chaosPerDivine) || chaosPerDivine <= 0) {
    return null;
  }
  if (chaos >= chaosPerDivine) {
    const amount = Math.max(1, Math.round(chaos / chaosPerDivine));
    return { currency: "divine", amount, label: `${amount} div` };
  }
  const amount = Math.max(1, Math.round(chaos));
  return { currency: "chaos", amount, label: `${amount} chaos` };
}

export interface HighTierCraftableRefusal {
  refused: boolean;
  reason?: string;
  highTierModCount: number;
  t1Count: number;
  openAffixes: number;
  dominantSynergyCount: number;
}

const CHASE_CRAFTABLE_BASE_RE = /\b(?:prismatic|breach|amethyst|ruby|sapphire|topaz)\s+ring\b|\bsolar\s+amulet\b/i;

/**
 * Identifies multi-T1/T2 synergistic craftable rares with open affix(es) (e.g. an open-affix
 * Prismatic Ring with Life + Fire/Cold/Chaos Resistances) whose real market value is driven by
 * finishing upside that zero-comp affix-tier scoring severely underprices without live comps.
 */
export function assessHighTierCraftableHeuristicRefusal(
  estimate: Pick<ZeroCompPriceEstimate, "item" | "modBreakdown" | "estimatedMaxDiv">,
): HighTierCraftableRefusal {
  const { item, modBreakdown } = estimate;
  const openAffixes = Math.max(0, 6 - modBreakdown.length);
  const nonUtility = modBreakdown.filter((m) => m.synergyBucket !== "utility");
  const t1Count = nonUtility.filter(
    (m) => m.tier === 1 || (m.tier == null && m.weightScore >= 2.4),
  ).length;
  const highTierModCount = nonUtility.filter(
    (m) => (m.tier != null && m.tier <= 2) || (m.tier == null && m.weightScore >= 2.4),
  ).length;

  const bucketCounts = new Map<string, number>();
  for (const m of nonUtility) {
    if (m.weightScore >= 0.7) {
      bucketCounts.set(m.synergyBucket, (bucketCounts.get(m.synergyBucket) ?? 0) + 1);
    }
  }
  const universalChase = (bucketCounts.get("skill_levels") ?? 0) + (bucketCounts.get("spirit") ?? 0);
  const attackMods = (bucketCounts.get("attack_damage") ?? 0) + universalChase;
  const casterMods = (bucketCounts.get("caster_damage") ?? 0) + universalChase;
  const minionMods = (bucketCounts.get("minion_support") ?? 0) + universalChase;
  const defResMods =
    (bucketCounts.get("defence") ?? 0) +
    (bucketCounts.get("resistance") ?? 0) +
    (bucketCounts.get("movement_speed") ?? 0) +
    universalChase;
  const dominantSynergyCount = Math.max(attackMods, casterMods, minionMods, defResMods);

  const isCraftableRare =
    !isTabletItem(item) &&
    !isWaystoneItem(item) &&
    item.rarity === "rare" &&
    !item.corrupted &&
    !item.mirrored &&
    !item.sanctified;

  const isChaseBase = CHASE_CRAFTABLE_BASE_RE.test(item.baseType ?? "");
  const isSuspiciousLowballQuote = estimate.estimatedMaxDiv < 2;
  const refused =
    isCraftableRare &&
    isSuspiciousLowballQuote &&
    openAffixes >= 1 &&
    highTierModCount >= 3 &&
    dominantSynergyCount >= 3 &&
    (t1Count >= 1 || highTierModCount >= 4 || isChaseBase);

  if (!refused) {
    return { refused: false, highTierModCount, t1Count, openAffixes, dominantSynergyCount };
  }

  const baseLabel = item.baseType || item.itemClass || "rare base";
  const t1Note = t1Count > 0 ? ` including ${t1Count} T1` : "";
  const reason = `Heuristic pricing cannot reliably price multi-T1/T2 synergistic craftable bases without live Trade2 comps (${highTierModCount} T1/T2 non-utility mods${t1Note}, ${openAffixes} open affix${openAffixes === 1 ? "" : "es"} on ${baseLabel}). Check compSearchUrl for live listings instead of trusting a zero-comp guess.`;

  return { refused: true, reason, highTierModCount, t1Count, openAffixes, dominantSynergyCount };
}

export function pricePoe2Item(input: {
  item_text: string;
  pool?: ModPoolSpec | null;
  league?: string;
  league_stage?: LeaguePricingStage;
  divine_in_exalted?: number;
  /** Live chaos per 1 divine (Currency Exchange). Enables chaos figures consistent with the same rate. */
  chaos_per_divine?: number;
  meta_context?: MetaPricingContext;
  calibration?: PricingCalibrationProfile;
  dataPath?: string;
}): ZeroCompPriceEstimate {
  const item = parsePoe2Item(input.item_text);
  if (isTabletItem(item)) {
    return priceTablet({
      item,
      pool: input.pool,
      league: input.league,
      league_stage: input.league_stage,
      divine_in_exalted: input.divine_in_exalted,
      chaos_per_divine: input.chaos_per_divine,
      meta_context: input.meta_context,
      calibration: input.calibration,
      dataPath: input.dataPath,
    });
  }
  if (isWaystoneItem(item)) {
    return priceWaystone({
      item,
      pool: input.pool,
      league: input.league,
      league_stage: input.league_stage,
      divine_in_exalted: input.divine_in_exalted,
      chaos_per_divine: input.chaos_per_divine,
      meta_context: input.meta_context,
      calibration: input.calibration,
      dataPath: input.dataPath,
    });
  }
  const stage: LeaguePricingStage = input.league_stage ?? "week1_2";
  const hasValidInputDivRate =
    typeof input.divine_in_exalted === "number" &&
    Number.isFinite(input.divine_in_exalted) &&
    input.divine_in_exalted > 0;
  const divRate = hasValidInputDivRate
    ? input.divine_in_exalted!
    : DEFAULT_LEAGUE_STAGE_EX_PER_DIV[stage] ?? DEFAULT_EX_PER_DIV;
  const chaosPerDivine =
    typeof input.chaos_per_divine === "number" &&
    Number.isFinite(input.chaos_per_divine) &&
    input.chaos_per_divine > 0
      ? input.chaos_per_divine
      : null;

  const pool = input.pool ?? resolvePricingModPool(item, input.dataPath);

  const fracturedSet = new Set((item.fracturedMods ?? []).map((m) => m.toLowerCase()));
  const desecratedSet = new Set(item.desecrated.map((m) => m.toLowerCase()));
  const allLines = [...new Set([...item.explicits, ...item.desecrated, ...(item.fracturedMods ?? [])])];

  // Refuse rare-mod scoring for Uniques: Unique value depends strictly on live Trade2 listings.
  if (item.rarity === "unique") {
    const resolvedClass = pool?.itemClass ?? item.itemClass ?? "";
    const legacyWarnings = detectLegacy100Mods(item, resolvedClass, allLines);
    const resistances = summarizeResistances(allLines);
    const enchantStats = (item.enchants ?? [])
      .map((ench) => resolveTrade2StatId(ench, { category: "accessory.amulet", domain: "enchant" }))
      .filter((r): r is NonNullable<typeof r> => r !== null)
      .map((r) => ({ id: r.id }));
    const tradeLink = buildTrade2SearchUrl({
      league: input.league,
      unique_name: item.name || undefined,
      category: !item.name && item.itemClass ? item.itemClass : undefined,
      min_quality: item.quality > 20 ? item.quality : undefined,
      min_sockets: item.sockets >= 2 ? item.sockets : undefined,
      ...(enchantStats.length > 0 ? { stats: enchantStats } : {}),
      corrupted: item.corrupted ? true : undefined,
    });
    const baseCaveat =
      "Unique items cannot be priced using rare affix-tier scoring. Check live Trade2 listings via tradeSearchUrl for accurate pricing.";
    const sellingTips = [
      "Unique item value is driven by live Trade2 supply, roll ranges, sockets, and corruption — rare-mod heuristic scoring is disabled for Uniques.",
      ...legacyWarnings,
    ];
    return {
      item,
      league: tradeLink.league,
      resolvedPool: pool?.itemClass ?? null,
      leagueStage: stage,
      pricingMethod: "heuristic_fallback",
      priceSource: "heuristic",
      zeroCompFallback: true,
      confidence: "low",
      tierBand: "average",
      estimatedMinEx: 0,
      estimatedMaxEx: 0,
      estimatedMinDiv: 0,
      estimatedMaxDiv: 0,
      divineInExalted: divRate,
      recommendedListCurrency: chaosPerDivine ? "chaos" : "exalted",
      recommendedStartPrice: "Check live Trade2 unique listings (rare-mod scoring disabled for Uniques)",
      defenseCeilingRatio: null,
      totalResistance: resistances.total,
      resistances,
      rateSource: hasValidInputDivRate ? "input" : "stage_default",
      chaosPerDivine,
      estimatedMinChaos: null,
      estimatedMaxChaos: null,
      synergyScore: 0,
      metaDemandMultiplier: 1,
      metaDemandBuilds: [],
      metaDemandReasons: [],
      modBreakdown: [],
      sellingTips,
      tradeSearchUrl: tradeLink.url,
      caveat: legacyWarnings.length > 0 ? `${legacyWarnings.join(" ")} ${baseCaveat}` : baseCaveat,
      ...(legacyWarnings.length > 0 ? { legacyWarnings } : {}),
    };
  }

  const modBreakdown: PricedModAssessment[] = [];
  const bucketCounts = new Map<string, number>();

  for (const line of allLines) {
    const matched = pool ? matchModLineToTier(line, pool.tiers) : undefined;
    const hint = item.affixHints?.[line];
    const tier = hint?.tier ?? matched?.tier ?? null;
    const side = hint?.side ?? matched?.side ?? null;
    const bucket = classifySynergyBucket(line);
    const weightScore = Math.round(tierPoints(tier, bucket, line) * 100) / 100;
    if (weightScore >= 0.7) {
      bucketCounts.set(bucket, (bucketCounts.get(bucket) ?? 0) + 1);
    }
    modBreakdown.push({
      line,
      tier,
      side,
      synergyBucket: bucket,
      weightScore,
      fractured: fracturedSet.has(line.toLowerCase()),
      desecrated: desecratedSet.has(line.toLowerCase()),
    });
  }

  const rawModScore = modBreakdown.reduce((s, m) => s + m.weightScore, 0);
  const t1Count = modBreakdown.filter((m) => m.tier === 1 && m.synergyBucket !== "utility").length;
  const t1t2Count = modBreakdown.filter((m) => m.tier != null && m.tier <= 2 && m.synergyBucket !== "utility").length;
  const strongModCount = modBreakdown.filter((m) => m.weightScore >= 1.1).length;

  // Defense ceiling ratio for armour & focus slots
  const resolvedClass = pool?.itemClass ?? item.itemClass ?? "";
  const slotKey = slotKeyForDefences(resolvedClass);
  const isWeapon = isWeaponClass(resolvedClass);

  // Mutual modifier synergy multiplier (mutual damage or defence+res mods scale multiplicatively)
  let synergyMult = 1.0;
  const attackMods = (bucketCounts.get("attack_damage") ?? 0) + (bucketCounts.get("skill_levels") ?? 0);
  const casterMods = (bucketCounts.get("caster_damage") ?? 0) + (bucketCounts.get("skill_levels") ?? 0) + (bucketCounts.get("spirit") ?? 0);
  const minionMods = (bucketCounts.get("minion_support") ?? 0) + (bucketCounts.get("skill_levels") ?? 0) + (bucketCounts.get("spirit") ?? 0);
  const defResMods = (bucketCounts.get("defence") ?? 0) + (bucketCounts.get("resistance") ?? 0) + (bucketCounts.get("movement_speed") ?? 0);
  // Foci are hybrid ES + caster offhands: ES prefixes directly synergize with caster affixes
  const focusMods = slotKey === "focus" ? casterMods + (bucketCounts.get("defence") ?? 0) : 0;
  const dominantSynergy = Math.max(attackMods, casterMods, minionMods, defResMods, focusMods);
  if (dominantSynergy >= 6) synergyMult = 1.65;
  else if (dominantSynergy >= 5) synergyMult = 1.52;
  else if (dominantSynergy >= 4) synergyMult = 1.35;
  else if (dominantSynergy >= 3) synergyMult = 1.2;
  else if (dominantSynergy >= 2) synergyMult = 1.08;
  let defenseCeilingRatio: number | null = null;
  if (slotKey && item.defences) {
    const ceil = DEFENCE_CEILINGS[slotKey]!;
    const ratios = [
      item.defences.energyShield && ceil.es > 0 ? item.defences.energyShield / ceil.es : 0,
      item.defences.evasion && ceil.ev > 0 ? item.defences.evasion / ceil.ev : 0,
      item.defences.armour && ceil.ar > 0 ? item.defences.armour / ceil.ar : 0,
    ].filter((r) => r > 0);
    if (ratios.length > 0) {
      defenseCeilingRatio = Math.round(Math.min(1.25, Math.max(...ratios)) * 1000) / 1000;
    }
  }

  const resistances = summarizeResistances(allLines);
  const totalResistance = resistances.total;
  const ms = extractMovementSpeed(allLines);

  // Combine into a 0..180+ composite score balanced across weapons, armour, foci, and jewelry
  let score = rawModScore * 4.5 * synergyMult;
  if (defenseCeilingRatio != null) {
    if (defenseCeilingRatio >= 0.95) score += 16;
    else if (defenseCeilingRatio >= 0.85) score += 7;
    else if (defenseCeilingRatio >= 0.7) score += 3;
  }
  if (totalResistance >= 110) score += 10;
  else if (totalResistance >= 75) score += 5;
  else if (totalResistance >= 50) score += 2;

  // Offensive weapon parity bonus (balances armour defence-ceiling + resistance bonuses)
  if (isWeapon) {
    const offensiveSynergy = Math.max(attackMods, casterMods);
    const hasHighSkill = modBreakdown.some((m) => m.synergyBucket === "skill_levels" && ((m.tier != null && m.tier <= 2) || m.weightScore >= 2.4));
    if (offensiveSynergy >= 5 && t1Count >= 1) score += 14;
    else if (offensiveSynergy >= 4 && t1t2Count >= 3) score += 8;
    else if (hasHighSkill && strongModCount >= 2) score += 5;
  }

  if (slotKey === "boots") {
    if (ms >= 35) score += 12;
    else if (ms >= 30) score += 5;
    else if (ms === 0) score *= 0.55; // Boots without Movement Speed lose major value
  }

  // Exceptional base & crafting state bonuses
  const cleanCraftingBase = assessCleanCraftingBase(item, modBreakdown, input.dataPath);
  const isExceptionalSockets = isExceptionalSocketsForClass(resolvedClass, item.sockets);
  const isOverQuality = item.quality > 20;
  if (isExceptionalSockets) score += 16;
  if (isOverQuality) score += 12;
  if (item.fractured && t1Count >= 1) score += 12;
  if (t1Count >= 6) score += 12;
  if (item.ilvl >= 82 && strongModCount >= 2) score += 4;
  if (item.corrupted && strongModCount < 4) score *= 0.75; // Corrupted mid-tier items cannot be finished
  if (cleanCraftingBase.isCleanCraftingBase && cleanCraftingBase.endgameBase) {
    if (cleanCraftingBase.hasT1 && cleanCraftingBase.highIlvl) {
      score += item.ilvl >= 82 ? 58 : 46;
    } else if (cleanCraftingBase.hasT1) {
      score += 22;
    } else if (cleanCraftingBase.hasT2 && cleanCraftingBase.highIlvl) {
      score += 26;
    } else {
      score += 12;
    }
  } else if (cleanCraftingBase.isCleanCraftingBase && cleanCraftingBase.hasFracturedHighTier && cleanCraftingBase.highIlvl) {
    score += 6;
  }

  const synergyScore = Math.round(score * 10) / 10;

  // Calibrated log-linear price band curve (eliminates cliff jumps between tier bands)
  let tierBand: ZeroCompPriceEstimate["tierBand"];
  let minDiv: number;
  let maxDiv: number;

  if (score < 12) {
    tierBand = "vendor";
    minDiv = 0;
    maxDiv = 2 / divRate;
  } else {
    if (score < 24) tierBand = "below_average";
    else if (score < 36) tierBand = "average";
    else if (score < 58) tierBand = "above_average";
    else if (score < 88) tierBand = "good";
    else if (score < 130) tierBand = "great";
    else tierBand = "gg_premium";

    const rawAnchors: ReadonlyArray<readonly [number, number]> = [
      [12, 4 / divRate],
      [24, 18 / divRate],
      [36, 48 / divRate],
      [54, Math.max(85 / divRate, 0.85)],
      [78, 3.2],
      [96, 9.2],
      [115, 20],
      [135, 46],
      [165, 74],
    ];
    // Enforce monotonically non-decreasing anchor prices at low Day 1-3 divine rates (divRate < 26.56)
    const anchors: Array<readonly [number, number]> = [];
    for (const [x, y] of rawAnchors) {
      const prevY = anchors.length > 0 ? anchors[anchors.length - 1]![1] : 0;
      anchors.push([x, Math.max(prevY, y)]);
    }
    let midDiv = interpolateLogLinear(score, anchors);

    // Day 1-3 liquidity compression: mid-to-top gear trades closer to early-league div budgets
    if (stage === "day1_3") {
      if (tierBand === "great" || tierBand === "gg_premium") {
        midDiv *= 0.5;
      } else if (tierBand === "above_average" || tierBand === "good") {
        midDiv *= 0.72;
      }
    }

    minDiv = midDiv * 0.58;
    maxDiv = midDiv * 1.75;

    // Guarantee GG zero-comp floor for genuinely exceptional 6x T1 / double-socket items
    if (tierBand === "gg_premium" && stage !== "day1_3") {
      const floorDiv = isExceptionalSockets || isOverQuality || t1Count >= 6 ? 45 : 35;
      minDiv = Math.max(minDiv, floorDiv);
      maxDiv = Math.max(maxDiv, minDiv * 2.8);
    }
  }

  // Context-aware meta demand adjustment (scales price band by live ladder & creator hype overlap)
  const metaDemand = evaluateMetaDemand(item, resolvedClass, allLines, input.meta_context, input.dataPath);
  if (tierBand !== "vendor") {
    minDiv *= metaDemand.multiplier;
    maxDiv *= metaDemand.multiplier;

    // Optional empirical calibration profile override (from backtest or live Trade2 DB calibration)
    const cal = input.calibration;
    if (cal) {
      const finitePos = (v: unknown): number =>
        typeof v === "number" && Number.isFinite(v) && v > 0 ? v : 1;
      const g = finitePos(cal.globalMultiplier);
      const s = finitePos(cal.stageMultipliers?.[stage]);
      const b = finitePos(cal.tierBandMultipliers?.[tierBand]);
      const bucketKey = pricingCalibrationBucketKey({ itemClass: resolvedClass, baseType: item.baseType, ilvl: item.ilvl });
      const k = finitePos(cal.bucketMultipliers?.[bucketKey]);
      const calMult = g * s * b * k;
      minDiv *= calMult;
      maxDiv *= calMult;
    }
  }

  const safeMinDiv = Math.max(0, minDiv);
  const safeMaxDiv = Math.max(safeMinDiv, maxDiv);
  const estimatedMinDiv = Math.round(safeMinDiv * 100) / 100;
  const estimatedMaxDiv = Math.round(safeMaxDiv * 100) / 100;
  // Derive ex and chaos amounts from unrounded div values so tiny/vendor prices
  // do not suffer ±(0.005 * divRate) quantization distortion (e.g. 2 ex -> 4 ex at 350 ex/div).
  const estimatedMinEx = Math.round(safeMinDiv * divRate);
  const estimatedMaxEx = Math.round(safeMaxDiv * divRate);

  const estimatedMinChaos = chaosPerDivine ? Math.round(safeMinDiv * chaosPerDivine * 10) / 10 : null;
  const estimatedMaxChaos = chaosPerDivine ? Math.round(safeMaxDiv * chaosPerDivine * 10) / 10 : null;

  const canListInChaos =
    tierBand !== "vendor" &&
    chaosPerDivine !== null &&
    estimatedMaxChaos !== null &&
    estimatedMaxChaos >= 1;
  const recommendedListCurrency: ZeroCompPriceEstimate["recommendedListCurrency"] =
    estimatedMinDiv >= 1 ? "divine" : canListInChaos ? "chaos" : "exalted";

  // Every converted figure derives from the same rates, so an "equivalent" can never contradict them.
  const recommendedStartPrice =
    recommendedListCurrency === "divine"
      ? `${estimatedMaxDiv} div (walk down toward ${estimatedMinDiv} div if unsold)`
      : recommendedListCurrency === "chaos"
        ? `~${Math.max(1, Math.round(estimatedMaxChaos!))} chaos (~${estimatedMaxEx} ex, ~${estimatedMaxDiv} div at 1 div = ${chaosPerDivine} chaos = ${divRate} ex)`
        : `${estimatedMaxEx} ex (walk down toward ${estimatedMinEx} ex)`;

  const sellingTips: string[] = [];
  if (tierBand === "gg_premium" || tierBand === "great") {
    sellingTips.push(
      "Unique-factor premium: if zero comparable listings exist on Trade2, list at the top of the range (+50–100% over baseline) and walk down gradually instead of undercutting.",
    );
    if (!item.corrupted && item.quality < 20) {
      sellingTips.push("Finish quality (+20%), sockets, and Runes before listing — finished items command higher margins.");
    }
    if (!item.corrupted && t1t2Count >= 3) {
      sellingTips.push("Check roll ranges within each T1/T2 tier: divining low rolls closer to max scales price exponentially (95% -> 98% -> 100% of ceiling).");
    }
  } else if (tierBand !== "vendor") {
    sellingTips.push(
      stage === "day1_3"
        ? "Early-league velocity rule: price in Chaos Orbs (they appreciate as crafting ramps up) and lower price 5–10% every 30–60 minutes until sold."
        : "Mid-tier gear depreciates daily: list aggressively to convert into liquid currency rather than letting it rot in stash.",
    );
  }
  if (cleanCraftingBase.isCleanCraftingBase) {
    sellingTips.push(
      `Clean ${cleanCraftingBase.totalExplicitMods}-mod crafting base (${cleanCraftingBase.openAffixes} open affixes${cleanCraftingBase.highIlvl ? `, ilvl ${item.ilvl}` : ""}): crafters pay a major premium for clean T1/T2 bases — compare against clean Magic or open-affix Rare crafting bases, not 6-mod bricked Rares.`,
    );
  } else if (!item.corrupted && allLines.length <= 4 && strongModCount >= 2) {
    sellingTips.push(
      `Open affix slots (${6 - allLines.length} open): crafters pay extra for clean finishable bases; check poe2_craft_next before selling raw.`,
    );
  }
  if (isExceptionalSockets || isOverQuality) {
    sellingTips.push("Exceptional base (extra sockets or >20% quality): verify exceptional-base floor before listing.");
  }

  const legacyWarnings = detectLegacy100Mods(item, resolvedClass, allLines);
  for (const w of legacyWarnings) {
    sellingTips.push(w);
  }

  const enchantStats = (item.enchants ?? [])
    .map((ench) => resolveTrade2StatId(ench, { category: "accessory.amulet", domain: "enchant" }))
    .filter((r): r is NonNullable<typeof r> => r !== null)
    .map((r) => ({ id: r.id }));

  const tradeLink = buildTrade2SearchUrl({
    league: input.league,
    base_type: item.baseType || undefined,
    category: !item.baseType && item.itemClass ? item.itemClass : undefined,
    rarity: cleanCraftingBase.isCleanCraftingBase && item.rarity === "magic" ? "magic" : undefined,
    open_affixes:
      cleanCraftingBase.isCleanCraftingBase && item.rarity === "rare"
        ? Math.min(4, cleanCraftingBase.openAffixes)
        : undefined,
    min_ilvl: item.ilvl >= 75 ? Math.min(82, item.ilvl) : undefined,
    min_quality: item.quality > 20 ? item.quality : undefined,
    min_sockets: item.sockets >= 2 ? item.sockets : undefined,
    min_es: item.defences?.energyShield ? Math.floor(item.defences.energyShield * 0.85) : undefined,
    min_evasion: item.defences?.evasion ? Math.floor(item.defences.evasion * 0.85) : undefined,
    min_armour: item.defences?.armour ? Math.floor(item.defences.armour * 0.85) : undefined,
    ...(enchantStats.length > 0 ? { stats: enchantStats } : {}),
    corrupted: item.corrupted ? true : cleanCraftingBase.isCleanCraftingBase ? false : undefined,
    fractured: item.fractured ? true : cleanCraftingBase.isCleanCraftingBase ? false : undefined,
  });

  const baseCaveat =
    "Fundamental zero-comp valuation estimate (not a live Trade2 comp average). Always cross-check live listings via tradeSearchUrl when comparable items exist, and expect high variance on niche meta-build combinations.";

  return {
    item,
    league: tradeLink.league,
    resolvedPool: pool?.itemClass ?? null,
    leagueStage: stage,
    pricingMethod: "heuristic_fallback",
    priceSource: "heuristic",
    zeroCompFallback: true,
    confidence: "low",
    tierBand,
    estimatedMinEx,
    estimatedMaxEx,
    estimatedMinDiv,
    estimatedMaxDiv,
    divineInExalted: divRate,
    recommendedListCurrency,
    recommendedStartPrice,
    defenseCeilingRatio,
    totalResistance,
    resistances,
    rateSource: hasValidInputDivRate ? "input" : "stage_default",
    chaosPerDivine,
    estimatedMinChaos,
    estimatedMaxChaos,
    synergyScore,
    metaDemandMultiplier: metaDemand.multiplier,
    metaDemandBuilds: metaDemand.builds,
    metaDemandReasons: metaDemand.reasons,
    modBreakdown,
    sellingTips,
    tradeSearchUrl: tradeLink.url,
    caveat: legacyWarnings.length > 0 ? `${legacyWarnings.join(" ")} ${baseCaveat}` : baseCaveat,
    ...(legacyWarnings.length > 0 ? { legacyWarnings } : {}),
  };
}
