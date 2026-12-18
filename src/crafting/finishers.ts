import { normalizeEssenceItemClass } from "../data/essences-1.0.js";

export interface DivineModTarget {
  label: string;
  min: number;
  max: number;
  targetMin: number;
}

export interface DivineModRollBreakdown extends DivineModTarget {
  totalOutcomes: number;
  favorableOutcomes: number;
  hitProb: number;
  reachable: boolean;
}

export interface DivineRollOptions {
  /** Optional implicit modifier targets on the item. */
  implicits?: DivineModTarget[];
  /**
   * When true, models Omen of the Blessed + Divine Orb: only implicit modifiers
   * are rerolled while explicit modifiers remain untouched.
   */
  useOmenOfTheBlessed?: boolean;
  /** Market cost of 1 Omen of the Blessed in ex. */
  omenOfTheBlessedEx?: number;
}

export interface DivineRollEvResult {
  mods: DivineModRollBreakdown[];
  implicits: DivineModRollBreakdown[];
  singleRollProb: number;
  expectedDivines: number | null;
  p50Attempts: number | null;
  p90Attempts: number | null;
  costPerAttemptEx: number;
  expectedCostEx: number | null;
  reachable: boolean;
  omenOfTheBlessed: {
    used: boolean;
    omenCostEx: number;
    implicitsOnly: boolean;
    poe2Rule: string;
  };
  warnings: string[];
  isCommunityEstimate: false;
}

function evaluateModRoll(target: DivineModTarget, warnings: string[]): DivineModRollBreakdown {
  const lo = Math.min(target.min, target.max);
  const hi = Math.max(target.min, target.max);
  if (target.min > target.max) {
    warnings.push(`Normalized inverted roll bounds for "${target.label}" (${target.min}..${target.max} -> ${lo}..${hi}).`);
  }
  const totalOutcomes = Math.max(1, hi - lo + 1);
  let favorableOutcomes: number;
  let hitProb: number;
  if (target.targetMin <= lo) {
    favorableOutcomes = totalOutcomes;
    hitProb = 1;
  } else if (target.targetMin > hi) {
    favorableOutcomes = 0;
    hitProb = 0;
  } else {
    favorableOutcomes = hi - target.targetMin + 1;
    hitProb = Math.min(1, Math.max(0, favorableOutcomes / totalOutcomes));
  }
  return {
    label: target.label,
    min: lo,
    max: hi,
    targetMin: target.targetMin,
    totalOutcomes,
    favorableOutcomes,
    hitProb,
    reachable: hitProb > 0,
  };
}

function geometricQuantile(p: number, quantile: number): number | null {
  if (!Number.isFinite(p) || p <= 0) return null;
  if (p >= 1) return 1;
  return Math.max(1, Math.ceil(Math.log(1 - quantile) / Math.log(1 - p)));
}

/**
 * Computes exact uniform-discrete probability and EV for hitting all listed mod roll floors
 * with a Divine Orb (and optionally Omen of the Blessed for implicits in PoE 2).
 */
export function computeDivineRollEv(
  mods: DivineModTarget[],
  divineEx: number,
  options: DivineRollOptions = {},
): DivineRollEvResult {
  const warnings: string[] = [];
  const safeDivineEx = Number.isFinite(divineEx) ? Math.max(0, divineEx) : 0;
  const useBlessed = Boolean(options.useOmenOfTheBlessed);
  const omenCostEx = useBlessed && Number.isFinite(options.omenOfTheBlessedEx) ? Math.max(0, options.omenOfTheBlessedEx!) : 0;

  const hasExplicitImplicits = Boolean(options.implicits && options.implicits.length > 0);
  const rolledExplicits: DivineModRollBreakdown[] = [];
  const rolledImplicits: DivineModRollBreakdown[] = [];

  if (useBlessed) {
    // Omen of the Blessed restricts the next Divine Orb to implicit modifiers only.
    const implicitTargets = hasExplicitImplicits ? options.implicits! : mods;
    if (!hasExplicitImplicits && mods.length > 0) {
      warnings.push("Omen of the Blessed only rerolls implicit modifiers; treating provided targets as implicits while leaving explicits untouched.");
    } else if (hasExplicitImplicits && mods.length > 0) {
      warnings.push("Omen of the Blessed is active: explicit modifiers are preserved and only implicit modifiers are rerolled.");
    }
    for (const imp of implicitTargets) {
      rolledImplicits.push(evaluateModRoll(imp, warnings));
    }
  } else {
    for (const mod of mods) {
      rolledExplicits.push(evaluateModRoll(mod, warnings));
    }
    if (hasExplicitImplicits) {
      // In PoE 2, a plain Divine Orb rerolls both explicit and implicit modifier values.
      for (const imp of options.implicits!) {
        rolledImplicits.push(evaluateModRoll(imp, warnings));
      }
      warnings.push("In PoE 2, a plain Divine Orb rerolls both explicit and implicit modifiers; use Omen of the Blessed to reroll implicits without touching explicits.");
    }
  }

  const activeTargets = [...rolledExplicits, ...rolledImplicits];
  if (activeTargets.length === 0) {
    warnings.push("No target modifier bounds were provided.");
  }

  const singleRollProb =
    activeTargets.length === 0
      ? 1
      : activeTargets.reduce((acc, m) => acc * m.hitProb, 1);

  const reachable = activeTargets.every((m) => m.reachable);
  const expectedDivines = activeTargets.length === 0 ? 0 : reachable && singleRollProb > 0 ? 1 / singleRollProb : null;
  const p50Attempts = activeTargets.length === 0 ? 0 : geometricQuantile(singleRollProb, 0.5);
  const p90Attempts = activeTargets.length === 0 ? 0 : geometricQuantile(singleRollProb, 0.9);
  const costPerAttemptEx = safeDivineEx + (useBlessed ? omenCostEx : 0);
  const expectedCostEx = expectedDivines !== null ? expectedDivines * costPerAttemptEx : null;

  return {
    mods: rolledExplicits,
    implicits: rolledImplicits,
    singleRollProb,
    expectedDivines,
    p50Attempts,
    p90Attempts,
    costPerAttemptEx,
    expectedCostEx,
    reachable,
    omenOfTheBlessed: {
      used: useBlessed,
      omenCostEx,
      implicitsOnly: useBlessed,
      poe2Rule:
        "PoE 2 has no standalone Blessed Orb; a Divine Orb rerolls both explicit and implicit modifiers, whereas Omen of the Blessed restricts the next Divine Orb to implicit modifiers only.",
    },
    warnings,
    isCommunityEstimate: false,
  };
}

export interface HinekoraLockEvInput {
  itemValueEx: number;
  lockCostEx: number;
  actionCostEx: number;
  resetCostEx: number;
  successProb: number;
  failLossEx: number;
  hitValueEx: number;
}

export interface HinekoraLockEvResult {
  itemValueEx: number;
  successProb: number;
  blindSlamExpectedValueEx: number;
  blindSlamNetEvEx: number;
  lockLoopExpectedValueEx: number | null;
  lockLoopNetEvEx: number | null;
  expectedLocks: number | null;
  expectedResets: number | null;
  expectedLoopCostEx: number | null;
  evAdvantageEx: number | null;
  shouldUseLock: boolean;
  recommendedStrategy: "hinekora_lock" | "blind_slam";
  /**
   * Exact breakeven itemValueEx under proportional outcome scaling (keeping hitValueEx/itemValueEx
   * and failLossEx/itemValueEx fixed) above which the Hinekora's Lock loop beats a blind slam.
   */
  breakevenItemValueEx: number | null;
  /** Minimum value spread (hitValueEx - salvageValueEx) needed for locking to beat blind slamming. */
  minSpreadForLockEx: number | null;
  /** Breakeven failLossEx in a repeated slam-until-hit loop where replacing misses costs failLossEx + actionCostEx. */
  breakevenRepeatedSlamFailLossEx: number | null;
  poe2Rule: string;
  warnings: string[];
  isCommunityEstimate: false;
}

/**
 * Compares a blind currency slam against a Hinekora's Lock peek-and-reset loop,
 * returning exact expected values and the breakeven itemValueEx where locking wins.
 */
export function computeHinekoraLockEv(input: HinekoraLockEvInput): HinekoraLockEvResult {
  const warnings: string[] = [];
  const itemValueEx = Math.max(0, input.itemValueEx);
  const lockCostEx = Math.max(0, input.lockCostEx);
  const actionCostEx = Math.max(0, input.actionCostEx);
  const resetCostEx = Math.max(0, input.resetCostEx);
  const failLossEx = Math.max(0, input.failLossEx);
  const hitValueEx = Math.max(0, input.hitValueEx);
  const p = Math.min(1, Math.max(0, input.successProb));

  if (input.successProb < 0 || input.successProb > 1) {
    warnings.push(`Clamped successProb ${input.successProb} into [0, 1].`);
  }

  const salvageValueEx = itemValueEx - failLossEx;
  const blindSlamExpectedValueEx = p * hitValueEx + (1 - p) * salvageValueEx - actionCostEx;
  const blindSlamNetEvEx = blindSlamExpectedValueEx - itemValueEx;

  const poe2Rule =
    "Hinekora's Lock previews the outcome of the next currency without changing the item; if undesirable, reset foresight with a cheap currency (e.g., Armourer's Scrap, Blacksmith's Whetstone, Catalyst, Artificer's Orb, or Divine Orb) and re-lock. Cannot be used on Corrupted or Sanctified items.";

  if (p <= 0) {
    warnings.push("successProb is 0: target outcome is unreachable with either blind slam or Hinekora's Lock.");
    return {
      itemValueEx,
      successProb: p,
      blindSlamExpectedValueEx,
      blindSlamNetEvEx,
      lockLoopExpectedValueEx: null,
      lockLoopNetEvEx: null,
      expectedLocks: null,
      expectedResets: null,
      expectedLoopCostEx: null,
      evAdvantageEx: null,
      shouldUseLock: false,
      recommendedStrategy: "blind_slam",
      breakevenItemValueEx: null,
      minSpreadForLockEx: null,
      breakevenRepeatedSlamFailLossEx: null,
      poe2Rule,
      warnings,
      isCommunityEstimate: false,
    };
  }

  if (p >= 1) {
    const lockLoopExpectedValueEx = hitValueEx - lockCostEx - actionCostEx;
    const lockLoopNetEvEx = lockLoopExpectedValueEx - itemValueEx;
    warnings.push("successProb is 1: Hinekora's Lock adds lock cost with zero risk avoided; blind slam directly.");
    return {
      itemValueEx,
      successProb: p,
      blindSlamExpectedValueEx,
      blindSlamNetEvEx,
      lockLoopExpectedValueEx,
      lockLoopNetEvEx,
      expectedLocks: 1,
      expectedResets: 0,
      expectedLoopCostEx: lockCostEx + actionCostEx,
      evAdvantageEx: lockLoopNetEvEx - blindSlamNetEvEx,
      shouldUseLock: false,
      recommendedStrategy: "blind_slam",
      breakevenItemValueEx: null,
      minSpreadForLockEx: null,
      breakevenRepeatedSlamFailLossEx: null,
      poe2Rule,
      warnings,
      isCommunityEstimate: false,
    };
  }

  const expectedLocks = 1 / p;
  const expectedResets = (1 - p) / p;
  const loopOverheadEx = expectedLocks * lockCostEx + expectedResets * resetCostEx;
  const expectedLoopCostEx = loopOverheadEx + actionCostEx;
  const lockLoopExpectedValueEx = hitValueEx - expectedLoopCostEx;
  const lockLoopNetEvEx = lockLoopExpectedValueEx - itemValueEx;
  const evAdvantageEx = lockLoopNetEvEx - blindSlamNetEvEx;
  const shouldUseLock = evAdvantageEx > 0;

  const spreadEx = hitValueEx - salvageValueEx;
  const minSpreadForLockEx = loopOverheadEx / (1 - p);
  const breakevenItemValueEx =
    itemValueEx > 0 && spreadEx > 0 ? (minSpreadForLockEx * itemValueEx) / spreadEx : null;
  const breakevenRepeatedSlamFailLossEx = lockCostEx / (1 - p) + resetCostEx - actionCostEx;

  if (spreadEx <= 0) {
    warnings.push("Hit value does not exceed miss salvage value; Hinekora's Lock cannot outperform a blind slam.");
  }

  return {
    itemValueEx,
    successProb: p,
    blindSlamExpectedValueEx,
    blindSlamNetEvEx,
    lockLoopExpectedValueEx,
    lockLoopNetEvEx,
    expectedLocks,
    expectedResets,
    expectedLoopCostEx,
    evAdvantageEx,
    shouldUseLock,
    recommendedStrategy: shouldUseLock ? "hinekora_lock" : "blind_slam",
    breakevenItemValueEx,
    minSpreadForLockEx,
    breakevenRepeatedSlamFailLossEx,
    poe2Rule,
    warnings,
    isCommunityEstimate: false,
  };
}

export interface VaalCorruptionInput {
  itemValueEx: number;
  vaalEx: number;
  /** @deprecated Removed from active PoE 2 1.0 drop pools & Currency Exchange (legacy Standard-only); ignored. */
  omenOfCorruptionEx?: number;
  /** @deprecated Removed from active PoE 2 1.0 drop pools & Currency Exchange (legacy Standard-only); ignored. */
  useOmen?: boolean;
  isUnique?: boolean;
  isCultivation?: boolean;
  itemClass?: string;
}

export interface VaalCorruptionOutcome {
  id: "no_change" | "corruption_enchant" | "extra_socket" | "modify_mods" | "cultivated_mod_replace" | "unique_transform";
  label: string;
  weight: number;
  probability: number;
  isCommunityEstimate: true;
}

export interface VaalCorruptionSummary {
  currency: "Vaal Orb" | "Vaal Cultivation Orb";
  corrupted: true;
  irreversible: true;
  useOmenOfCorruption: boolean;
  actionCostEx: number;
  itemValueEx: number;
  socketable: boolean;
  outcomes: VaalCorruptionOutcome[];
  noChangeEliminated: boolean;
  warnings: string[];
  isCommunityEstimate: true;
}

const NON_SOCKETABLE_CLASSES = new Set([
  "Rings",
  "Amulets",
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
]);

function isClassSocketable(itemClass?: string): boolean {
  if (!itemClass?.trim()) return true;
  const canon = normalizeEssenceItemClass(itemClass);
  if (NON_SOCKETABLE_CLASSES.has(canon) || NON_SOCKETABLE_CLASSES.has(itemClass.trim())) return false;
  if (/\b(?:ring|amulet|belt|quiver|jewel|ruby|emerald|sapphire|diamond)\b/i.test(itemClass)) return false;
  return true;
}

/**
 * Summarizes PoE 2 Vaal Orb or Vaal Cultivation Orb
 * outcomes, irreversible corruption state, and community-estimated outcome weights.
 */
export function computeVaalCorruptionSummary(input: VaalCorruptionInput): VaalCorruptionSummary {
  const warnings: string[] = [];
  const itemValueEx = Math.max(0, input.itemValueEx);
  const vaalEx = Math.max(0, input.vaalEx);
  const isCultivation = Boolean(input.isCultivation);
  const useOmenRequested = Boolean(input.useOmen);
  const socketable = isClassSocketable(input.itemClass);

  if (isCultivation) {
    if (useOmenRequested) {
      // legacy-guard: explicit removal disclaimer for deprecated caller flag
      warnings.push("Omen of Corruption was removed from active drop pools and the Currency Exchange in PoE 2 (legacy Standard-only) and never applied to Vaal Cultivation Orb; ignoring.");
    }
    if (input.isUnique === false) {
      warnings.push("Vaal Cultivation Orb requires a Unique item (cannot be used on Normal, Magic, or Rare items).");
    }
    warnings.push(
      "Irreversible (corrupted: true): Vaal Cultivation Orb replaces up to 2 modifiers on a Corrupted Vaal Unique with exclusive Cultivated mods, or transforms a non-Vaal Unique into a Corrupted Unique of the same item class. In PoE 2 1.0.0, Doryani's Prototype cannot gain cultivated Lightning Resistance.",
    );
    warnings.push("Outcome weights are community estimates (isCommunityEstimate: true) and not datamined drop/roll weights.");

    const outcomes: VaalCorruptionOutcome[] = [
      {
        id: "cultivated_mod_replace",
        label: "On a Corrupted Vaal Unique: replaces up to 2 existing modifiers with exclusive Cultivated modifiers",
        weight: 0.5,
        probability: 0.5,
        isCommunityEstimate: true,
      },
      {
        id: "unique_transform",
        label: "On a non-Vaal Unique: transforms into a Corrupted Unique of the same item class",
        weight: 0.5,
        probability: 0.5,
        isCommunityEstimate: true,
      },
    ];

    return {
      currency: "Vaal Cultivation Orb",
      corrupted: true,
      irreversible: true,
      useOmenOfCorruption: false,
      actionCostEx: vaalEx,
      itemValueEx,
      socketable,
      outcomes,
      noChangeEliminated: false,
      warnings,
      isCommunityEstimate: true,
    };
  }

  const actionCostEx = vaalEx;
  const modifyLabel = input.isUnique
    ? "Modifies/rerolls unique modifier roll values (can roll above or below normal bounds)"
    : "Randomly rerolls/replaces 1 to 3 explicit modifiers (can brick key affixes)";

  const rawOutcomes: Array<{ id: VaalCorruptionOutcome["id"]; label: string; weight: number }> = [
    {
      id: "no_change",
      label: "No change (item becomes Corrupted only)",
      weight: 1,
    },
  ];
  rawOutcomes.push({
    id: "corruption_enchant",
    label: "Adds a Vaal Corruption enchantment/implicit above the modifier line",
    weight: 1,
  });
  if (socketable) {
    rawOutcomes.push({
      id: "extra_socket",
      label: "Adds +1 bonus Rune/Soul Core socket (can exceed standard Artificer's Orb cap)",
      weight: 1,
    });
  } else {
    warnings.push(`${input.itemClass} cannot hold Rune/Soul Core sockets; extra-socket corruption outcome is excluded.`);
  }
  rawOutcomes.push({
    id: "modify_mods",
    label: modifyLabel,
    weight: 1,
  });

  const totalWeight = rawOutcomes.reduce((s, o) => s + o.weight, 0);
  const outcomes: VaalCorruptionOutcome[] = rawOutcomes.map((o) => ({
    ...o,
    probability: o.weight / totalWeight,
    isCommunityEstimate: true,
  }));

  warnings.push(
    "Irreversible (corrupted: true): Vaal Orb permanently Corrupts the item; finish all crafting, Quality, Rune Sockets, and Catalysts beforehand.",
  );
  if (useOmenRequested) {
    // legacy-guard: explicit removal disclaimer when deprecated useOmen flag is passed
    warnings.push("Omen of Corruption was removed from active drop pools and the Currency Exchange in PoE 2 (legacy Standard-only); modeling plain Vaal Orb outcomes instead.");
  }
  warnings.push("Outcome weights are community estimates (isCommunityEstimate: true) assuming uniform buckets.");

  return {
    currency: "Vaal Orb",
    corrupted: true,
    irreversible: true,
    useOmenOfCorruption: false,
    actionCostEx,
    itemValueEx,
    socketable,
    outcomes,
    noChangeEliminated: false,
    warnings,
    isCommunityEstimate: true,
  };
}

export interface SanctificationModInput {
  label: string;
  min: number;
  max: number;
}

export interface SanctificationModProjection extends SanctificationModInput {
  sanctifiedMin: number;
  sanctifiedMax: number;
  expectedMidpoint: number;
}

export interface SanctificationInput {
  itemValueEx: number;
  omenEx: number;
  divineEx?: number;
  currentMods?: SanctificationModInput[];
}

export interface SanctificationSummary {
  sanctified: true;
  corrupted: true;
  irreversible: true;
  itemValueEx: number;
  actionCostEx: number;
  multiplierRange: { min: 0.8; max: 1.2 };
  mods: SanctificationModProjection[];
  poe2Rule: string;
  warnings: string[];
  isCommunityEstimate: false;
}

/**
 * Models Omen of Sanctification (paired with Divine Orb in PoE 2): applies a 0.8x-1.2x
 * roll multiplier range and permanently marks the item Sanctified (Corrupted/locked).
 */
export function computeSanctificationSummary(input: SanctificationInput): SanctificationSummary {
  const itemValueEx = Math.max(0, input.itemValueEx);
  const omenEx = Math.max(0, input.omenEx);
  const divineEx = Math.max(0, input.divineEx ?? 0);
  const actionCostEx = omenEx + divineEx;

  const mods: SanctificationModProjection[] = (input.currentMods ?? []).map((m) => {
    const lo = Math.min(m.min, m.max);
    const hi = Math.max(m.min, m.max);
    return {
      label: m.label,
      min: lo,
      max: hi,
      sanctifiedMin: Number((lo * 0.8).toFixed(2)),
      sanctifiedMax: Number((hi * 1.2).toFixed(2)),
      expectedMidpoint: Number(((lo + hi) / 2).toFixed(2)),
    };
  });

  const warnings: string[] = [
    "Irreversible (sanctified: true, corrupted: true): Omen of Sanctification permanently Sanctifies and locks the item; no further crafting, Quality, Rune Sockets, or divines are possible afterward.",
    "Toggle off any active Omen of Sanctification in your inventory before applying a normal Divine Orb so you do not accidentally blind-sanctify the item.",
  ];

  return {
    sanctified: true,
    corrupted: true,
    irreversible: true,
    itemValueEx,
    actionCostEx,
    multiplierRange: { min: 0.8, max: 1.2 },
    mods,
    poe2Rule:
      "Omen of Sanctification (used with Divine Orb) scales modifier values within a 0.8x-1.2x range and permanently marks the item Sanctified (locked like Corruption).",
    warnings,
    isCommunityEstimate: false,
  };
}
