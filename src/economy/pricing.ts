import { matchModLineToTier, parsePoe2Item } from "../crafting/parser.js";
import { findBuildsWantingItem } from "../data/builds.js";
import { resolveBundledModPool } from "../data/pools.js";
import { buildTrade2SearchUrl } from "../trade/url.js";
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

export interface ZeroCompPriceEstimate {
  item: ParsedPoe2Item;
  resolvedPool: string | null;
  leagueStage: LeaguePricingStage;
  pricingMethod: "zero_comp_fundamental_heuristic";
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
  synergyScore: number;
  metaDemandMultiplier: number;
  metaDemandBuilds: string[];
  metaDemandReasons: string[];
  modBreakdown: PricedModAssessment[];
  sellingTips: string[];
  tradeSearchUrl: string;
  caveat: string;
}

const DEFENCE_CEILINGS: Record<string, { es: number; ev: number; ar: number }> = {
  body: { es: 1100, ev: 2700, ar: 3400 },
  helmet: { es: 620, ev: 1700, ar: 1900 },
  boots: { es: 480, ev: 1400, ar: 1400 },
  gloves: { es: 380, ev: 1100, ar: 1100 },
  focus: { es: 500, ev: 0, ar: 0 },
};

function slotKeyForDefences(cls: string): keyof typeof DEFENCE_CEILINGS | null {
  const l = cls.toLowerCase();
  if (l.includes("body")) return "body";
  if (l.includes("helmet")) return "helmet";
  if (l.includes("boot")) return "boots";
  if (l.includes("glove")) return "gloves";
  if (l.includes("foc")) return "focus";
  return null;
}

function isWeaponClass(cls: string): boolean {
  return /wand|bow|staves|staff|sceptre|crossbow|dagger|claw|spear|flail|mace|sword|axe/i.test(cls);
}

function classifySynergyBucket(line: string): string {
  const l = line.toLowerCase();
  if (/level of all .* skills/.test(l)) return "skill_levels";
  if (/movement speed/.test(l)) return "movement_speed";
  if (/\bto spirit\b|increased spirit\b/.test(l)) return "spirit";
  if (/allies in your presence|minions (?:have|deal)/.test(l)) return "minion_support";
  if (/resistance/.test(l)) return "resistance";
  if (/energy shield|evasion|armour|deflection|maximum life/.test(l)) return "defence";
  if (/cast speed|spell damage|spell skill|critical.*spell|gain \d+% of damage as extra/.test(l)) return "caster_damage";
  if (/attack speed|physical damage|elemental damage with attacks|adds \d+ to \d+ .* damage|critical hit chance|critical damage/.test(l)) {
    return "attack_damage";
  }
  if (/rarity of items/.test(l)) return "rarity";
  if (/strength|dexterity|intelligence|all attributes/.test(l)) return "attributes";
  return "utility";
}

function sumResistance(lines: string[]): number {
  let total = 0;
  for (const line of lines) {
    const allM = line.match(/\+(\d+)%\s+to\s+all\s+Elemental\s+Resistances/i);
    if (allM) {
      total += Number(allM[1]) * 3;
      continue;
    }
    const singleM = line.match(/\+(\d+)%\s+to\s+(?:Fire|Cold|Lightning|Chaos)\s+Resistance/i);
    if (singleM) {
      const val = Number(singleM[1]);
      // Chaos resistance carries ~1.5x value weight on PoE2 gear
      total += /chaos/i.test(line) ? Math.round(val * 1.4) : val;
    }
  }
  return total;
}

function extractMovementSpeed(lines: string[]): number {
  for (const line of lines) {
    const m = line.match(/(\d+)%\s+increased\s+Movement\s+Speed/i);
    if (m) return Number(m[1]);
  }
  return 0;
}

function tierPoints(tier: number | null, bucket: string): number {
  const bucketMult =
    bucket === "skill_levels" || bucket === "spirit" || bucket === "movement_speed"
      ? 1.35
      : bucket === "utility"
        ? 0.2
        : bucket === "attributes"
          ? 0.55
          : 1.0;
  if (tier == null) {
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
    archetype: "Shadow Dagger / Trap / Crit (Infiltrator / Assassin / Saboteur)",
    ascendancies: ["Infiltrator", "Assassin", "Saboteur", "Trickster", "Shadow"],
    test: (_item, cls, text) =>
      /dagger|trap|boots.*dex\/int|body.*dex\/int|helmet.*dex\/int/i.test(cls) ||
      (/critical|trap|chaos/i.test(text) && /dagger|ring|amulet/i.test(cls)),
  },
  {
    archetype: "Monk Quarterstaff / EV-ES (Invoker / Acolyte of Chayula)",
    ascendancies: ["Invoker", "Acolyte of Chayula", "Martial Artist"],
    test: (_item, cls, text) =>
      /quarterstaves|dex\/int/i.test(cls) && /physical damage|critical|attack speed|evasion|energy shield/i.test(text),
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

export function pricePoe2Item(input: {
  item_text: string;
  pool?: ModPoolSpec | null;
  league?: string;
  league_stage?: LeaguePricingStage;
  divine_in_exalted?: number;
  meta_context?: MetaPricingContext;
  calibration?: PricingCalibrationProfile;
  dataPath?: string;
}): ZeroCompPriceEstimate {
  const item = parsePoe2Item(input.item_text);
  const stage: LeaguePricingStage = input.league_stage ?? "week1_2";
  const divRate =
    typeof input.divine_in_exalted === "number" && input.divine_in_exalted > 0
      ? input.divine_in_exalted
      : stage === "day1_3"
        ? 45
        : stage === "week1_2"
          ? 120
          : 250;

  const pool =
    input.pool ??
    (item.baseType ? resolveBundledModPool(item.baseType, input.dataPath) : null) ??
    (item.itemClass ? resolveBundledModPool(item.itemClass, input.dataPath) : null);

  const fracturedSet = new Set((item.fracturedMods ?? []).map((m) => m.toLowerCase()));
  const desecratedSet = new Set(item.desecrated.map((m) => m.toLowerCase()));
  const allLines = [...item.explicits, ...item.desecrated];

  const modBreakdown: PricedModAssessment[] = [];
  const bucketCounts = new Map<string, number>();

  for (const line of allLines) {
    const matched = pool ? matchModLineToTier(line, pool.tiers) : undefined;
    const hint = item.affixHints?.[line];
    const tier = hint?.tier ?? matched?.tier ?? null;
    const side = hint?.side ?? matched?.side ?? null;
    const bucket = classifySynergyBucket(line);
    const weightScore = Math.round(tierPoints(tier, bucket) * 100) / 100;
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

  const totalResistance = sumResistance(allLines);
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
    const hasHighSkill = modBreakdown.some((m) => m.synergyBucket === "skill_levels" && m.tier != null && m.tier <= 2);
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
  const isExceptionalSockets = Boolean(slotKey && slotKey !== "focus" && item.sockets >= 2);
  const isOverQuality = item.quality > 20;
  if (isExceptionalSockets) score += 16;
  if (isOverQuality) score += 12;
  if (item.fractured && t1Count >= 1) score += 12;
  if (t1Count >= 6) score += 12;
  if (item.ilvl >= 82 && strongModCount >= 2) score += 4;
  if (item.corrupted && strongModCount < 4) score *= 0.75; // Corrupted mid-tier items cannot be finished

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

    const anchors: ReadonlyArray<readonly [number, number]> = [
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
      const g = typeof cal.globalMultiplier === "number" && cal.globalMultiplier > 0 ? cal.globalMultiplier : 1;
      const s = cal.stageMultipliers?.[stage];
      const b = cal.tierBandMultipliers?.[tierBand];
      const calMult = g * (typeof s === "number" && s > 0 ? s : 1) * (typeof b === "number" && b > 0 ? b : 1);
      minDiv *= calMult;
      maxDiv *= calMult;
    }
  }

  const estimatedMinDiv = Math.round(minDiv * 100) / 100;
  const estimatedMaxDiv = Math.round(maxDiv * 100) / 100;
  const estimatedMinEx = Math.round(estimatedMinDiv * divRate);
  const estimatedMaxEx = Math.round(estimatedMaxDiv * divRate);

  const recommendedListCurrency: ZeroCompPriceEstimate["recommendedListCurrency"] =
    estimatedMinDiv >= 1
      ? "divine"
      : stage === "day1_3" || stage === "week1_2"
        ? "chaos"
        : "exalted";

  const recommendedStartPrice =
    recommendedListCurrency === "divine"
      ? `${estimatedMaxDiv} div (walk down toward ${estimatedMinDiv} div if unsold)`
      : recommendedListCurrency === "chaos"
        ? `~${Math.max(1, Math.round(estimatedMaxEx / 1.6))} chaos (equivalent to ~${estimatedMaxEx} ex; chaos holds value better early league)`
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
  if (!item.corrupted && allLines.length <= 4 && strongModCount >= 2) {
    sellingTips.push(
      `Open affix slots (${6 - allLines.length} open): crafters pay extra for clean finishable bases; check poe2_craft_next before selling raw.`,
    );
  }
  if (isExceptionalSockets || isOverQuality) {
    sellingTips.push("Exceptional base (extra sockets or >20% quality): verify exceptional-base floor before listing.");
  }

  const tradeSearchUrl = buildTrade2SearchUrl({
    league: input.league,
    base_type: item.rarity === "unique" ? undefined : item.baseType || undefined,
    unique_name: item.rarity === "unique" ? item.name || undefined : undefined,
    min_ilvl: item.ilvl >= 75 ? Math.min(82, item.ilvl) : undefined,
    min_quality: item.quality > 20 ? item.quality : undefined,
    min_sockets: item.sockets >= 2 ? item.sockets : undefined,
    min_es: item.defences?.energyShield ? Math.floor(item.defences.energyShield * 0.85) : undefined,
    min_evasion: item.defences?.evasion ? Math.floor(item.defences.evasion * 0.85) : undefined,
    min_armour: item.defences?.armour ? Math.floor(item.defences.armour * 0.85) : undefined,
    corrupted: item.corrupted ? true : undefined,
    fractured: item.fractured ? true : undefined,
  }).url;

  return {
    item,
    resolvedPool: pool?.itemClass ?? null,
    leagueStage: stage,
    pricingMethod: "zero_comp_fundamental_heuristic",
    confidence: pool && modBreakdown.some((m) => m.tier != null) ? "medium" : "low",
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
    synergyScore,
    metaDemandMultiplier: metaDemand.multiplier,
    metaDemandBuilds: metaDemand.builds,
    metaDemandReasons: metaDemand.reasons,
    modBreakdown,
    sellingTips,
    tradeSearchUrl,
    caveat:
      "Fundamental zero-comp valuation estimate (not a live Trade2 comp average). Always cross-check live listings via tradeSearchUrl when comparable items exist, and expect high variance on niche meta-build combinations.",
  };
}
