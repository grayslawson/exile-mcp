import { LIQUID_EMOTION_JEWEL_NOTE, normalizeEssenceItemClass } from "../data/essences-1.0.js";
import { loadEmotionsPack10, type EmotionEntry10 } from "../data/gamedata.js";

export type ChanceProvenance = "community_estimate" | "exact";

export interface ComputeChanceOrbEvInput {
  baseCostEx: number;
  chanceOrbEx: number;
  omenOfChanceEx?: number;
  /** Probability (0..1) that a single Orb of Chance upgrades the Normal base to the target Unique. */
  hitProb: number;
  /**
   * Probability (0..1) that a failed Orb of Chance destroys the Normal base.
   * Defaults to `1 - hitProb` (standard PoE 2 behavior: Orb of Chance either upgrades to Unique or destroys the item).
   */
  destroyProb?: number;
  /** Defaults to true because GGG does not publish exact Orb of Chance Unique hit rates. */
  isCommunityEstimate?: boolean;
  uniqueName?: string;
  uniqueMarketEx?: number;
}

export interface ChanceModeBreakdown {
  mode: "plain" | "omen";
  hitProb: number;
  expectedAttempts: number | null;
  expectedBasesConsumed: number | null;
  currencyPerAttemptEx: number;
  totalEvEx: number | null;
}

export interface ChanceOrbEvResult {
  uniqueName: string | null;
  hitProb: number;
  destroyProb: number;
  isCommunityEstimate: boolean;
  provenance: ChanceProvenance;
  plain: ChanceModeBreakdown;
  withOmen: ChanceModeBreakdown | null;
  omenBeatsPlain: boolean;
  /** Maximum Omen of Chance price (in ex) where using the omen reduces total EV. */
  omenBreakEvenMaxEx: number;
  recommendedMode: "plain" | "omen" | "impossible";
  bestEvEx: number | null;
  uniqueMarketEx: number | null;
  beatsMarket: boolean | null;
  savingsVsMarketEx: number | null;
  craftVsBuy: "CRAFT" | "BUY" | "BORDERLINE" | "UNPRICED";
  mechanicsNote: string;
  warnings: string[];
}

export interface AuxiliaryFinisherInput {
  itemClass: string;
  currentSockets?: number;
  maxSockets?: number;
  currentQuality?: number;
  targetQuality?: number;
  artificerOrbEx?: number;
  qualityOrbEx?: number;
  isJewel?: boolean;
  liquidEmotionName?: string;
  liquidEmotionEx?: number;
}

export interface AuxiliaryFinisherStep {
  order: number;
  kind: "quality" | "sockets" | "liquid_emotion";
  currency: string;
  count: number;
  unitCostEx: number;
  totalCostEx: number;
  detail: string;
}

export interface LiquidEmotionMatch {
  id: string;
  name: string;
  shortName: string;
  tierLevel: number;
  radiusJewel: boolean;
  jewelType: "Ruby" | "Sapphire" | "Emerald" | "Diamond" | null;
  forcedSides: Array<{ side: "Prefix" | "Suffix"; modKey: string }>;
  isFracturedMod100: boolean;
}

export interface AuxiliaryFinisherResult {
  canonicalClass: string;
  isJewel: boolean;
  sockets: {
    standardMaxSockets: number;
    effectiveMaxSockets: number;
    currentSockets: number;
    artificerOrbsNeeded: number;
    costEx: number;
    requiresExceptionalOrCorruption: boolean;
  };
  quality: {
    currencyName: string | null;
    qualityPerOrb: number;
    standardMaxQuality: number;
    hardMaxQuality: number;
    currentQuality: number;
    targetQuality: number;
    achievableWithOrbsQuality: number;
    orbsNeeded: number;
    costEx: number;
    exceedsStandardCap: boolean;
  };
  liquidEmotion: LiquidEmotionMatch | null;
  steps: AuxiliaryFinisherStep[];
  totalCostEx: number;
  provenance: "confirmed_gamedata";
  warnings: string[];
  notes: string[];
}

const STANDARD_MAX_QUALITY = 20;
const HARD_MAX_QUALITY_1_0 = 50;

const TWO_HAND_OR_BODY_CLASSES = new Set<string>([
  "Body Armours",
  "Bows",
  "Crossbows",
  "Staves",
  "Quarterstaves",
  "Two Hand Swords",
  "Two Hand Axes",
  "Two Hand Maces",
  "Talismans",
  "Traps",
]);

const ONE_SOCKET_CLASSES = new Set<string>([
  "Helmets",
  "Gloves",
  "Boots",
  "Shields",
  "Tower Shields",
  "Crest Shields",
  "Targes",
  "Bucklers",
  "Foci",
  "One Hand Swords",
  "One Hand Axes",
  "One Hand Maces",
  "Spears",
  "Daggers",
  "Claws",
  "Flails",
  "Wands",
  "Sceptres",
]);

const ZERO_SOCKET_CLASSES = new Set<string>([
  "Amulets",
  "Rings",
  "Belts",
  "Quivers",
  "Jewels",
  "Ruby",
  "Emerald",
  "Sapphire",
  "Diamond",
  "Time-Lost Ruby",
  "Time-Lost Emerald",
  "Time-Lost Sapphire",
  "Time-Lost Diamond",
  "Flasks",
  "Charms",
]);

const ARMOUR_QUALITY_CLASSES = new Set<string>([
  "Body Armours",
  "Helmets",
  "Gloves",
  "Boots",
  "Shields",
  "Tower Shields",
  "Crest Shields",
  "Targes",
  "Bucklers",
]);

const CASTER_QUALITY_CLASSES = new Set<string>(["Wands", "Staves", "Sceptres", "Foci"]);

const WEAPON_QUALITY_CLASSES = new Set<string>([
  "Bows",
  "Crossbows",
  "Quarterstaves",
  "One Hand Swords",
  "Two Hand Swords",
  "One Hand Axes",
  "Two Hand Axes",
  "One Hand Maces",
  "Two Hand Maces",
  "Spears",
  "Daggers",
  "Claws",
  "Flails",
  "Talismans",
  "Traps",
]);

function clamp(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min;
  return Math.max(min, Math.min(max, value));
}

function nonNegativeFinite(value: number | undefined, fallback = 0): number {
  if (value === undefined || !Number.isFinite(value) || value < 0) return fallback;
  return value;
}

/**
 * Computes expected attempts, expected bases consumed, and craft-vs-buy EV for
 * `Orb of Chance` (with optional `Omen of Chance` comparison) in PoE 2.
 *
 * In PoE 2, `Orb of Chance` either upgrades a Normal base to a Unique item or destroys it
 * (no Orb of Scouring exists). `Omen of Chance` is consumed per attempt to prevent
 * destruction on failure, reducing expected bases consumed to 1 when all misses destroy.
 */
export function computeChanceOrbEv(input: ComputeChanceOrbEvInput): ChanceOrbEvResult {
  const warnings: string[] = [];
  const baseCostEx = nonNegativeFinite(input.baseCostEx);
  const chanceOrbEx = nonNegativeFinite(input.chanceOrbEx);
  const hasOmenPrice = input.omenOfChanceEx !== undefined && Number.isFinite(input.omenOfChanceEx);
  const omenOfChanceEx = nonNegativeFinite(input.omenOfChanceEx);

  if (!Number.isFinite(input.hitProb) || input.hitProb < 0 || input.hitProb > 1) {
    warnings.push("hitProb was outside [0, 1] and was clamped.");
  }
  const hitProb = clamp(input.hitProb, 0, 1);

  const rawDestroyProb = input.destroyProb ?? Math.max(0, 1 - hitProb);
  if (input.destroyProb !== undefined && (!Number.isFinite(rawDestroyProb) || rawDestroyProb < 0)) {
    warnings.push("destroyProb was negative or non-finite and was clamped.");
  }
  let destroyProb = clamp(rawDestroyProb, 0, 1);
  if (hitProb + destroyProb > 1 + 1e-9) {
    warnings.push("hitProb + destroyProb exceeded 1; destroyProb was clamped to 1 - hitProb.");
    destroyProb = Math.max(0, 1 - hitProb);
  }
  const nonDestroyMissProb = Math.max(0, 1 - hitProb - destroyProb);

  const expectedAttempts = hitProb > 0 ? 1 / hitProb : null;
  const expectedBasesConsumedPlain =
    expectedAttempts !== null ? 1 + (destroyProb + nonDestroyMissProb) / hitProb : null;
  const plainTotalEvEx =
    expectedAttempts !== null && expectedBasesConsumedPlain !== null
      ? expectedAttempts * chanceOrbEx + expectedBasesConsumedPlain * baseCostEx
      : null;

  const plain: ChanceModeBreakdown = {
    mode: "plain",
    hitProb,
    expectedAttempts,
    expectedBasesConsumed: expectedBasesConsumedPlain,
    currencyPerAttemptEx: chanceOrbEx,
    totalEvEx: plainTotalEvEx,
  };

  let withOmen: ChanceModeBreakdown | null = null;
  if (hasOmenPrice) {
    const expectedBasesWithOmen =
      expectedAttempts !== null ? 1 + nonDestroyMissProb / hitProb : null;
    const currencyPerAttemptWithOmen = chanceOrbEx + omenOfChanceEx;
    const totalEvWithOmen =
      expectedAttempts !== null && expectedBasesWithOmen !== null
        ? expectedAttempts * currencyPerAttemptWithOmen + expectedBasesWithOmen * baseCostEx
        : null;

    withOmen = {
      mode: "omen",
      hitProb,
      expectedAttempts,
      expectedBasesConsumed: expectedBasesWithOmen,
      currencyPerAttemptEx: currencyPerAttemptWithOmen,
      totalEvEx: totalEvWithOmen,
    };
  }

  const omenBreakEvenMaxEx = destroyProb * baseCostEx;
  const omenBeatsPlain = Boolean(
    withOmen &&
      withOmen.totalEvEx !== null &&
      plain.totalEvEx !== null &&
      withOmen.totalEvEx < plain.totalEvEx,
  );

  let recommendedMode: ChanceOrbEvResult["recommendedMode"];
  if (hitProb <= 0) {
    recommendedMode = "impossible";
  } else if (omenBeatsPlain) {
    recommendedMode = "omen";
  } else {
    recommendedMode = "plain";
  }

  const bestEvEx =
    recommendedMode === "impossible"
      ? null
      : recommendedMode === "omen" && withOmen?.totalEvEx !== null
        ? withOmen!.totalEvEx!
        : plain.totalEvEx;

  const uniqueMarketEx =
    input.uniqueMarketEx !== undefined && Number.isFinite(input.uniqueMarketEx) && input.uniqueMarketEx >= 0
      ? input.uniqueMarketEx
      : null;

  let beatsMarket: boolean | null = null;
  let savingsVsMarketEx: number | null = null;
  let craftVsBuy: ChanceOrbEvResult["craftVsBuy"] = "UNPRICED";

  if (uniqueMarketEx !== null) {
    if (bestEvEx === null) {
      beatsMarket = false;
      savingsVsMarketEx = null;
      craftVsBuy = "BUY";
    } else {
      beatsMarket = bestEvEx < uniqueMarketEx;
      savingsVsMarketEx = uniqueMarketEx - bestEvEx;
      if (uniqueMarketEx === 0) {
        craftVsBuy = bestEvEx === 0 ? "BORDERLINE" : "BUY";
      } else {
        const ratio = bestEvEx / uniqueMarketEx;
        if (ratio < 0.95) craftVsBuy = "CRAFT";
        else if (ratio > 1.05) craftVsBuy = "BUY";
        else craftVsBuy = "BORDERLINE";
      }
    }
  }

  const isCommunityEstimate = input.isCommunityEstimate ?? true;
  const provenance: ChanceProvenance = isCommunityEstimate ? "community_estimate" : "exact";

  const omenSummary = hasOmenPrice
    ? omenBeatsPlain
      ? `Omen of Chance (${omenOfChanceEx.toFixed(1)} ex) saves currency vs plain chancing because omen cost < destroyProb * baseCost (${omenBreakEvenMaxEx.toFixed(1)} ex).`
      : `Plain Orb of Chance beats Omen of Chance here because omen cost (${omenOfChanceEx.toFixed(1)} ex) >= break-even threshold (${omenBreakEvenMaxEx.toFixed(1)} ex).`
    : `Omen of Chance prevents base destruction on failure (break-even when omen price < ${omenBreakEvenMaxEx.toFixed(1)} ex).`;

  const mechanicsNote =
    `PoE 2 Orb of Chance either upgrades a Normal base to a Unique or destroys it on failure. ` +
    `${omenSummary} ` +
    (isCommunityEstimate
      ? "Hit probability is a community estimate (GGG does not publish exact Unique chance weights)."
      : "Using caller-supplied exact hit probability.");

  return {
    uniqueName: input.uniqueName?.trim() || null,
    hitProb,
    destroyProb,
    isCommunityEstimate,
    provenance,
    plain,
    withOmen,
    omenBeatsPlain,
    omenBreakEvenMaxEx,
    recommendedMode,
    bestEvEx,
    uniqueMarketEx,
    beatsMarket,
    savingsVsMarketEx,
    craftVsBuy,
    mechanicsNote,
    warnings,
  };
}

function detectJewelInfo(itemClass: string, explicitIsJewel?: boolean): {
  isJewel: boolean;
  isTimeLost: boolean;
  jewelType: "Ruby" | "Sapphire" | "Emerald" | "Diamond" | null;
} {
  const lower = itemClass.toLowerCase();
  const isTimeLost = /time[\s-]?lost|radius/.test(lower);
  let jewelType: "Ruby" | "Sapphire" | "Emerald" | "Diamond" | null = null;
  if (/\bruby\b/.test(lower)) jewelType = "Ruby";
  else if (/\bsapphire\b/.test(lower)) jewelType = "Sapphire";
  else if (/\bemerald\b/.test(lower)) jewelType = "Emerald";
  else if (/\bdiamond\b/.test(lower)) jewelType = "Diamond";

  const isJewel = Boolean(explicitIsJewel) || jewelType !== null || /\bjewels?\b/.test(lower);
  return { isJewel, isTimeLost, jewelType };
}

function resolveStandardMaxSockets(canonicalClass: string, isJewel: boolean): number {
  if (isJewel || ZERO_SOCKET_CLASSES.has(canonicalClass)) return 0;
  if (TWO_HAND_OR_BODY_CLASSES.has(canonicalClass)) return 2;
  if (ONE_SOCKET_CLASSES.has(canonicalClass)) return 1;
  return 0;
}

function resolveQualitySpec(
  canonicalClass: string,
  isJewel: boolean,
): { currencyName: string | null; qualityPerOrb: number; standardMaxQuality: number } {
  if (isJewel) {
    return { currencyName: null, qualityPerOrb: 0, standardMaxQuality: 0 };
  }
  if (ARMOUR_QUALITY_CLASSES.has(canonicalClass)) {
    return {
      currencyName: "Armourer's Scrap",
      qualityPerOrb: 1,
      standardMaxQuality: STANDARD_MAX_QUALITY,
    };
  }
  if (WEAPON_QUALITY_CLASSES.has(canonicalClass)) {
    return {
      currencyName: "Blacksmith's Whetstone",
      qualityPerOrb: 1,
      standardMaxQuality: STANDARD_MAX_QUALITY,
    };
  }
  if (CASTER_QUALITY_CLASSES.has(canonicalClass)) {
    return {
      currencyName: "Arcanist's Etcher",
      qualityPerOrb: 1,
      standardMaxQuality: STANDARD_MAX_QUALITY,
    };
  }
  if (canonicalClass === "Flasks") {
    return {
      currencyName: "Glassblower's Bauble",
      qualityPerOrb: 1,
      standardMaxQuality: STANDARD_MAX_QUALITY,
    };
  }
  if (canonicalClass === "Rings" || canonicalClass === "Amulets") {
    return {
      currencyName: "Breach Catalyst",
      qualityPerOrb: 2,
      standardMaxQuality: STANDARD_MAX_QUALITY,
    };
  }
  return { currencyName: null, qualityPerOrb: 0, standardMaxQuality: 0 };
}

function normalizeEmotionText(raw: string): string {
  return raw
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function findLiquidEmotionEntry(rawName: string): EmotionEntry10 | null {
  const norm = normalizeEmotionText(rawName);
  if (!norm) return null;
  const pack = loadEmotionsPack10();
  return (
    pack.emotions.find(
      (e) =>
        normalizeEmotionText(e.name) === norm ||
        normalizeEmotionText(e.shortName) === norm ||
        e.id.toLowerCase() === rawName.trim().toLowerCase(),
    ) ??
    pack.emotions.find((e) => normalizeEmotionText(e.name).includes(norm)) ??
    null
  );
}

/**
 * Computes deterministic PoE 2 auxiliary finishing steps for:
 * - Quality currency (`Armourer's Scrap`, `Blacksmith's Whetstone`, `Arcanist's Etcher` up to 20% standard; noting >20% up to 50% hard cap requires Exceptional drops, `Essence of the Breach`, or corruption)
 * - Gear rune/soul-core sockets via `Artificer's Orb` (1 max on 1H/Helm/Gloves/Boots/Shield/Focus; 2 max on Body/2H)
 * - Jewel `Liquid Emotions` resolved from bundled `emotions-1.0.json`
 */
export function computeAuxiliaryFinisherSteps(
  input: AuxiliaryFinisherInput,
): AuxiliaryFinisherResult {
  const warnings: string[] = [];
  const notes: string[] = [];
  const steps: AuxiliaryFinisherStep[] = [];

  const canonicalClass = normalizeEssenceItemClass(input.itemClass) || input.itemClass.trim();
  const jewelInfo = detectJewelInfo(input.itemClass, input.isJewel);
  const isJewel = jewelInfo.isJewel;

  // 1. Quality resolution (always finish quality before Vaal Orb / Sanctification / Omen of Putrefaction)
  const qSpec = resolveQualitySpec(canonicalClass, isJewel);
  const currentQuality = Math.max(0, Math.floor(nonNegativeFinite(input.currentQuality, 0)));
  const requestedTargetQuality =
    input.targetQuality !== undefined
      ? Math.max(currentQuality, Math.floor(nonNegativeFinite(input.targetQuality, qSpec.standardMaxQuality)))
      : qSpec.standardMaxQuality;

  let clampedTargetQuality = requestedTargetQuality;
  if (requestedTargetQuality > HARD_MAX_QUALITY_1_0) {
    warnings.push(
      `Requested targetQuality (${requestedTargetQuality}%) exceeds the PoE 2 1.0.0 hard Quality cap of ${HARD_MAX_QUALITY_1_0}%; clamped to ${HARD_MAX_QUALITY_1_0}%.`,
    );
    clampedTargetQuality = HARD_MAX_QUALITY_1_0;
  }

  const exceedStandardCap = clampedTargetQuality > qSpec.standardMaxQuality && qSpec.standardMaxQuality > 0;
  if (exceedStandardCap) {
    warnings.push(
      `${qSpec.currencyName} stops at ${qSpec.standardMaxQuality}% Quality in PoE 2. Quality >20% (up to the 50% hard cap in 1.0.0) can only come from Exceptional base drops, Essence of the Breach (+20% to Maximum Quality as a Fractured Modifier), or Vaal Orb corruption.`,
    );
  }

  const achievableWithOrbsQuality =
    qSpec.standardMaxQuality > 0
      ? Math.min(clampedTargetQuality, qSpec.standardMaxQuality)
      : currentQuality;

  const qualityDelta = Math.max(0, achievableWithOrbsQuality - currentQuality);
  const qualityOrbsNeeded =
    qSpec.qualityPerOrb > 0 ? Math.ceil(qualityDelta / qSpec.qualityPerOrb) : 0;
  const qualityUnitCost = nonNegativeFinite(input.qualityOrbEx, 0);
  const qualityCostEx = qualityOrbsNeeded * qualityUnitCost;

  if (qualityOrbsNeeded > 0 && qSpec.currencyName) {
    steps.push({
      order: steps.length + 1,
      kind: "quality",
      currency: qSpec.currencyName,
      count: qualityOrbsNeeded,
      unitCostEx: qualityUnitCost,
      totalCostEx: qualityCostEx,
      detail: `Raise quality from ${currentQuality}% to ${achievableWithOrbsQuality}% (+${qSpec.qualityPerOrb}% per ${qSpec.currencyName}).`,
    });
  } else if (isJewel && input.targetQuality && input.targetQuality > 0) {
    warnings.push("Jewels do not accept Armour/Weapon/Caster Quality orbs.");
  }

  // 2. Artificer's Orb socket finishing
  const standardMaxSockets = resolveStandardMaxSockets(canonicalClass, isJewel);
  const currentSockets = Math.max(0, Math.floor(nonNegativeFinite(input.currentSockets, 0)));
  const effectiveMaxSockets =
    input.maxSockets !== undefined
      ? Math.max(currentSockets, Math.floor(nonNegativeFinite(input.maxSockets, standardMaxSockets)))
      : standardMaxSockets;

  const requiresExceptionalOrCorruption =
    !isJewel && effectiveMaxSockets > standardMaxSockets && currentSockets < effectiveMaxSockets;

  if (isJewel && ((input.maxSockets ?? 0) > 0 || currentSockets > 0)) {
    warnings.push("Jewels have 0 Rune/Soul Core sockets and cannot take Artificer's Orbs.");
  } else if (standardMaxSockets === 0 && (input.maxSockets ?? 0) > 0) {
    warnings.push(`${canonicalClass || "This item class"} cannot take Artificer's Orb Rune/Soul Core sockets.`);
  }

  if (requiresExceptionalOrCorruption) {
    warnings.push(
      `Artificer's Orb caps ${canonicalClass} at ${standardMaxSockets} socket(s); reaching ${effectiveMaxSockets} socket(s) requires an Exceptional base drop or Vaal Orb corruption.`,
    );
  }

  const artificerTarget = Math.min(effectiveMaxSockets, standardMaxSockets);
  const artificerOrbsNeeded = Math.max(0, artificerTarget - currentSockets);
  const artificerUnitCost = nonNegativeFinite(input.artificerOrbEx, 0);
  const artificerCostEx = artificerOrbsNeeded * artificerUnitCost;

  if (artificerOrbsNeeded > 0) {
    steps.push({
      order: steps.length + 1,
      kind: "sockets",
      currency: "Artificer's Orb",
      count: artificerOrbsNeeded,
      unitCostEx: artificerUnitCost,
      totalCostEx: artificerCostEx,
      detail: `Add ${artificerOrbsNeeded} Rune/Soul Core socket(s) from ${currentSockets} to ${artificerTarget} (standard Artificer's Orb cap for ${canonicalClass}: ${standardMaxSockets}).`,
    });
  }

  if (steps.length > 0) {
    notes.push(
      "Finish Quality and Artificer's Orb sockets BEFORE using Vaal Orb corruption, Sanctification, or Omen of Putrefaction.",
    );
  }

  // 3. Jewel Liquid Emotions (loaded from bundled data/emotions-1.0.json)
  let liquidEmotion: LiquidEmotionMatch | null = null;
  if (input.liquidEmotionName && input.liquidEmotionName.trim()) {
    const matched = findLiquidEmotionEntry(input.liquidEmotionName);
    if (!matched) {
      warnings.push(
        `Liquid Emotion "${input.liquidEmotionName}" was not found in bundled emotions-1.0.json.`,
      );
    } else {
      if (!isJewel) {
        warnings.push(
          `Liquid Emotion "${matched.name}" is being evaluated on non-Jewel class "${canonicalClass}"; single Liquid Emotions target Rare Jewels (Amulets use 3-emotion Anoint recipes).`,
        );
      }
      if (isJewel) {
        if (jewelInfo.isTimeLost && !matched.radiusJewel) {
          warnings.push(
            `"${matched.name}" targets standard Jewels; Time-Lost / Radius Jewels require an Ancient Liquid Emotion.`,
          );
        } else if (!jewelInfo.isTimeLost && matched.radiusJewel) {
          notes.push(
            `"${matched.name}" is an Ancient Liquid Emotion designed for Time-Lost / Radius Jewels.`,
          );
        }
      }

      const targetJewelKey = jewelInfo.jewelType ?? "Ruby";
      const modMap = matched.mods[targetJewelKey] ?? {};
      const forcedSides: Array<{ side: "Prefix" | "Suffix"; modKey: string }> = [];
      for (const [side, modKey] of Object.entries(modMap)) {
        if ((side === "Prefix" || side === "Suffix") && typeof modKey === "string") {
          forcedSides.push({ side, modKey });
        }
      }

      if (jewelInfo.jewelType && forcedSides.length === 0) {
        warnings.push(
          `"${matched.name}" has no deterministic mod mapping for ${jewelInfo.jewelType} in emotions-1.0.json.`,
        );
      }

      const isFracturedMod100 = /Contempt$/i.test(matched.name) && matched.radiusJewel;
      if (isFracturedMod100) {
        notes.push(
          `${matched.name} grants a Fractured +1 Prefix / +1 Suffix Jewel modifier in PoE 2 1.0.0.`,
        );
      }
      notes.push(LIQUID_EMOTION_JEWEL_NOTE);

      liquidEmotion = {
        id: matched.id,
        name: matched.name,
        shortName: matched.shortName,
        tierLevel: matched.tierLevel,
        radiusJewel: matched.radiusJewel,
        jewelType: jewelInfo.jewelType,
        forcedSides,
        isFracturedMod100,
      };

      const emoUnitCost = nonNegativeFinite(input.liquidEmotionEx, 0);
      const sideText =
        forcedSides.length > 0
          ? forcedSides.map((s) => `${s.side}: ${s.modKey}`).join(", ")
          : "see Jewel pool";
      steps.push({
        order: steps.length + 1,
        kind: "liquid_emotion",
        currency: matched.name,
        count: 1,
        unitCostEx: emoUnitCost,
        totalCostEx: emoUnitCost,
        detail: `Apply ${matched.name} (rare_replace on Rare 2P/2S Jewel; ${sideText}).`,
      });
    }
  }

  const totalCostEx = steps.reduce((sum, s) => sum + s.totalCostEx, 0);

  return {
    canonicalClass,
    isJewel,
    sockets: {
      standardMaxSockets,
      effectiveMaxSockets,
      currentSockets,
      artificerOrbsNeeded,
      costEx: artificerCostEx,
      requiresExceptionalOrCorruption,
    },
    quality: {
      currencyName: qSpec.currencyName,
      qualityPerOrb: qSpec.qualityPerOrb,
      standardMaxQuality: qSpec.standardMaxQuality,
      hardMaxQuality: qSpec.standardMaxQuality > 0 ? HARD_MAX_QUALITY_1_0 : 0,
      currentQuality,
      targetQuality: clampedTargetQuality,
      achievableWithOrbsQuality,
      orbsNeeded: qualityOrbsNeeded,
      costEx: qualityCostEx,
      exceedsStandardCap: exceedStandardCap,
    },
    liquidEmotion,
    steps,
    totalCostEx,
    provenance: "confirmed_gamedata",
    warnings,
    notes,
  };
}
