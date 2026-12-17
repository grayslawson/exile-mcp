import {
  loadBasesPack10,
  loadSkillScalingPack10,
  type BaseItemEntry10,
  type SkillScalingEntry10,
} from "../data/gamedata.js";
import { getTrade2SessionCookie, type Trade2SearchItem, type Trade2SearchOptions } from "../trade/search.js";
import { baseDefenceProfile, type DefenceOverride } from "../trade/defence.js";
import { findPobUpgrades } from "../trade/toolkit.js";
import type { CraftPrices } from "../types.js";
import { auditPobBuild } from "./audit.js";
import { list, pctChange, runOp } from "./engine.js";
import { decodePobCodeToXml, parsePobBuild, type ParsedPobBuild, type PobItemSlot } from "./parser.js";
import {
  buildCraftAndFinishCandidates,
  computeObjectiveScore,
  resolveObjectiveWeights,
  UPGRADE_GOAL_PRESETS,
  type CraftVarianceBadge,
  type UpgradeGoalPreset,
  type UpgradeObjectiveWeights,
} from "./roadmap.js";
import { tradeItemText, type TradeItem } from "./tradeItem.js";

export {
  buildCraftAndFinishCandidates,
  resolveObjectiveWeights,
  UPGRADE_GOAL_PRESETS,
  type CraftVarianceBadge,
  type UpgradeGoalPreset,
  type UpgradeObjectiveWeights,
};

export interface SlotCraftComparison {
  buy_div: number | null;
  craft_ev_div: number | null;
  craft_p50_div: number | null;
  craft_p80_div: number | null;
  finish_current_step?: string;
  finish_current_ev_div?: number | null;
  craft_beats_buy: boolean;
  recommendation: "buy" | "craft" | "finish_current" | "unknown";
  variance_badge?: CraftVarianceBadge;
}

export interface UpgradeEfficiencyParams {
  code_or_xml: string;
  slots?: string[];
  budget_div?: number;
  league?: string;
  ex_per_div?: number;
  existing_extra_ele_pct?: number;
  existing_inc_as_pct?: number;
  candidate_items_override?: Record<string, Trade2SearchItem[]>;
  execute?: boolean;
  limit_per_slot?: number;
  /** Restricts candidates to one defence profile; "any" disables it. Defaults to each slot's equipped base. */
  defence_profile?: DefenceOverride;
  dataPath?: string;
  /** Default true: an endgame character's unticked PoB quest rewards are treated as done. */
  assume_quest_rewards?: boolean;
  /** Engine environment override (tests). */
  env?: Record<string, string | undefined>;
  /** Goal preset for objective ranking ("balanced" | "bossing" | "mapping" | "mf_rarity"). */
  goal?: UpgradeGoalPreset;
  /** Optional objective weight overrides for ranking feasible candidates. */
  objective_weights?: UpgradeObjectiveWeights;
  /** When true (or when craft_targets is provided), attaches head-to-head buy vs. craft vs. finish-current comparison per slot. */
  include_craft_comparison?: boolean;
  /** Optional per-slot (or shared) crafting target mods for craft_comparison. */
  craft_targets?: Record<string, string[]> | string[];
  /** Optional craft currency price overrides (in ex). */
  craft_prices?: CraftPrices | Record<string, number>;
}

export interface EvaluatedUpgradeCandidate {
  slot: string;
  item_id: string;
  name: string;
  base_type: string;
  ilvl: number | null;
  price_formatted: string;
  price_div: number | null;
  unpriced?: boolean;
  clean_q20_pdps?: number;
  clean_q20_dps?: number;
  raw_dps?: number | null;
  base_item_ref?: string;
  estimated_dps_delta_pct: number;
  estimated_ehp_delta_pct: number;
  delta_rarity?: number;
  delta_move_speed?: number;
  delta_chaos_res?: number;
  objective_score?: number;
  dps_pct_per_div: number | null;
  ehp_pct_per_div: number | null;
  combined_efficiency_per_div: number | null;
  /** `pob_engine`: the item was equipped in PoB. Otherwise the DPS/EHP deltas are a scaling estimate. */
  method: "pob_engine" | "heuristic_estimate";
  resists_after?: { fire: number; cold: number; lightning: number };
  /** Elemental resists this swap leaves below cap and lower than now. */
  resist_violations?: string[];
  /** Attribute requirements (Str/Dex/Int) broken or worsened by this swap. */
  attribute_violations?: string[];
  notes: string[];
}

export interface SlotUpgradeEfficiencyReport {
  slot: string;
  equipped_name: string;
  equipped_base: string;
  trade_url: string;
  candidates_evaluated: number;
  violating_count?: number;
  unpriced_count?: number;
  best_candidate: EvaluatedUpgradeCandidate | null;
  candidates: EvaluatedUpgradeCandidate[];
  craft_comparison?: SlotCraftComparison;
  warnings: string[];
}

export interface UpgradeEfficiencyResult {
  build: {
    className: string;
    ascendancy: string;
    level: number;
    mainSkill: string | null;
    is_ci: boolean;
    raw_dps: number;
    dewatered_dps: number;
    ehp: number;
  };
  skill_scaling_model: {
    skill_name: string | null;
    gem_level: number;
    is_attack: boolean;
    is_spell: boolean;
    phys_conversion: Record<string, number>;
    existing_extra_ele_pct: number;
    existing_inc_as_pct: number;
    ex_per_div: number;
  };
  executed: boolean;
  calculation: "pob_engine" | "heuristic_estimate";
  ranked_upgrades: EvaluatedUpgradeCandidate[];
  violating_count?: number;
  slot_reports: SlotUpgradeEfficiencyReport[];
  warnings: string[];
  provenance: {
    engine: "exile-mcp";
    skill_data: "skill-scaling-1.0.json";
    base_data: "bases-1.0.json";
  };
}

function priceToDivines(price: Trade2SearchItem["price"], exPerDiv: number): number | null {
  if (!price || price.amount <= 0) return null;
  const cur = price.currency.toLowerCase();
  if (cur === "divine" || cur === "div") return price.amount;
  if (cur === "exalted" || cur === "ex") return price.amount / Math.max(1, exPerDiv);
  if (cur === "chaos") return (price.amount * 11.79) / Math.max(1, exPerDiv);
  if (cur === "mirror") return price.amount * 1500;
  return price.amount / Math.max(1, exPerDiv);
}

function sumModNumbers(mods: string[], pattern: RegExp): number {
  let total = 0;
  for (const mod of mods) {
    const m = mod.match(pattern);
    if (m) {
      const val = Number(m[1]);
      if (Number.isFinite(val)) total += val;
    }
  }
  return total;
}

function sumFlatRangeAverage(mods: string[], pattern: RegExp): number {
  let total = 0;
  for (const mod of mods) {
    const m = mod.match(pattern);
    if (m) {
      const a = Number(m[1]);
      const b = Number(m[2]);
      if (Number.isFinite(a) && Number.isFinite(b)) {
        total += (a + b) / 2;
      }
    }
  }
  return total;
}

function extractModSummary(mods: string[]): {
  extraElePct: number;
  incAsPct: number;
  incCastPct: number;
  plusGemLevels: number;
  critChancePct: number;
  critBonusPct: number;
  incDmgPct: number;
  flatPhys: number;
  flatFire: number;
  flatCold: number;
  flatLight: number;
  flatLife: number;
  flatEs: number;
  incEsPct: number;
  incLifePct: number;
  totalRes: number;
  chaosRes: number;
  spirit: number;
  rarityPct: number;
  moveSpeedPct: number;
} {
  return {
    extraElePct: sumModNumbers(
      mods,
      /Gain (\d+(?:\.\d+)?)% of .*Damage as Extra (?:Fire|Cold|Lightning|Elemental|Physical|Chaos) Damage/i,
    ),
    incAsPct: sumModNumbers(mods, /(\d+(?:\.\d+)?)% increased Attack Speed/i),
    incCastPct: sumModNumbers(mods, /(\d+(?:\.\d+)?)% increased Cast Speed/i),
    plusGemLevels: sumModNumbers(
      mods,
      /\+(\d+) to Level of all (?:Skill Gems|.*Skills|.*Skill Gems)/i,
    ),
    critChancePct: sumModNumbers(mods, /\+?(\d+(?:\.\d+)?)% (?:to Critical Hit Chance|increased Critical Hit Chance)/i),
    critBonusPct: sumModNumbers(mods, /\+?(\d+(?:\.\d+)?)% (?:to Critical Damage Bonus|increased Critical Damage Bonus)/i),
    incDmgPct: sumModNumbers(
      mods,
      /(\d+(?:\.\d+)?)% increased (?:Damage|Elemental Damage|Physical Damage|Attack Damage|Spell Damage|Projectile Damage|Fire Damage|Cold Damage|Lightning Damage|Chaos Damage)/i,
    ),
    flatPhys: sumFlatRangeAverage(mods, /Adds (\d+) to (\d+) Physical Damage/i),
    flatFire: sumFlatRangeAverage(mods, /Adds (\d+) to (\d+) Fire Damage/i),
    flatCold: sumFlatRangeAverage(mods, /Adds (\d+) to (\d+) Cold Damage/i),
    flatLight: sumFlatRangeAverage(mods, /Adds (\d+) to (\d+) Lightning Damage/i),
    flatLife: sumModNumbers(mods, /\+(\d+) to maximum Life/i),
    flatEs: sumModNumbers(mods, /\+(\d+) to maximum Energy Shield/i),
    incEsPct: sumModNumbers(mods, /(\d+)% increased maximum Energy Shield/i),
    incLifePct: sumModNumbers(mods, /(\d+)% increased maximum Life/i),
    totalRes:
      sumModNumbers(mods, /\+(\d+)% to (?:Fire|Cold|Lightning|Chaos) Resistance/i) +
      3 * sumModNumbers(mods, /\+(\d+)% to all Elemental Resistances/i),
    chaosRes: sumModNumbers(mods, /\+(\d+)% to Chaos Resistance/i),
    spirit: sumModNumbers(mods, /\+(\d+) to Spirit/i),
    rarityPct: sumModNumbers(mods, /(-?\d+(?:\.\d+)?)% increased Rarity of Items found/i),
    moveSpeedPct:
      sumModNumbers(mods, /(-?\d+(?:\.\d+)?)% increased Movement Speed/i) -
      sumModNumbers(mods, /(\d+(?:\.\d+)?)% reduced Movement Speed/i),
  };
}

function estimateWeaponRawCleanQ20Dps(item: PobItemSlot): { pdps: number; dps: number } {
  const physLine = item.raw.match(/Physical Dmg:\s*(\d+)-(\d+)/i);
  const eleLine = item.raw.match(/Elemental Dmg:\s*(\d+)-(\d+)/i);
  const apsLine = item.raw.match(/Attacks per Second:\s*(\d+(?:\.\d+)?)/i);
  const aps = apsLine ? Number(apsLine[1]) : 1.3;
  const quality = item.quality ?? 0;

  let pdps = physLine ? ((Number(physLine[1]) + Number(physLine[2])) / 2) * aps : 0;
  const edps = eleLine ? ((Number(eleLine[1]) + Number(eleLine[2])) / 2) * aps : 0;

  if (pdps > 0) {
    // Strip any Iron Runes before normalizing to 20% quality
    const mods = [...(item.implicits ?? []), ...(item.explicits ?? [])];
    const localPhysPct = sumModNumbers(mods, /^(\d+(?:\.\d+)?)% increased Physical Damage$/i);
    let runePhysPct = 0;
    for (const r of item.runes ?? []) {
      const m = r.match(/(\d+(?:\.\d+)?)% increased Physical Damage/i);
      if (m) runePhysPct += Number(m[1]);
      else if (/perfect iron rune/i.test(r)) runePhysPct += 20;
      else if (/greater iron rune/i.test(r)) runePhysPct += 18;
      else if (/lesser iron rune/i.test(r)) runePhysPct += 14;
      else if (/iron rune/i.test(r)) runePhysPct += 16;
    }
    if (runePhysPct > 0) {
      pdps = pdps * ((1 + localPhysPct / 100) / (1 + (localPhysPct + runePhysPct) / 100));
    }
    if (quality < 20) {
      pdps = pdps * (1.2 / (1 + quality / 100));
    }
  }
  return {
    pdps: Math.round(pdps * 10) / 10,
    dps: Math.round((pdps + edps) * 10) / 10,
  };
}

function resolveMainSkillScaling(
  build: ParsedPobBuild,
  skills: Record<string, SkillScalingEntry10>,
): { entry: SkillScalingEntry10 | null; gemLevel: number } {
  const mainGroup =
    (build.mainSkillGroup != null ? build.skillGroups[build.mainSkillGroup] : undefined) ??
    build.skillGroups.find((g) => g.enabled && g.gems.some((gm) => gm.name === build.mainSkill));
  const activeGem =
    mainGroup?.gems.find((g) => g.enabled && !g.isSupport && g.name === build.mainSkill) ??
    mainGroup?.gems.find((g) => g.enabled && !g.isSupport);
  const gemLevel = activeGem?.level ?? 20;
  const skillName = activeGem?.name ?? build.mainSkill ?? "";

  if (!skillName) return { entry: null, gemLevel };
  if (skills[skillName]) return { entry: skills[skillName]!, gemLevel };
  const lower = skillName.toLowerCase();
  const matched = Object.values(skills).find((s) => s.name.toLowerCase() === lower);
  return { entry: matched ?? null, gemLevel };
}

function computeGemLevelMultiplierRatio(
  entry: SkillScalingEntry10 | null,
  baseGemLevel: number,
  levelDelta: number,
): number {
  if (levelDelta === 0) return 1;
  if (entry?.levels) {
    const baseLv = Math.max(1, Math.min(30, baseGemLevel));
    const newLv = Math.max(1, Math.min(30, baseGemLevel + levelDelta));
    const baseMult = entry.levels[String(baseLv)]?.baseMultiplier;
    const newMult = entry.levels[String(newLv)]?.baseMultiplier;
    if (baseMult && newMult && baseMult > 0) {
      return newMult / baseMult;
    }
  }
  // Fallback when a skill's table is custom or missing levels: ~9.5% per gem level
  return Math.pow(1.095, levelDelta);
}

/** A unique quiver is a deliberate choice (often one per content type): never swap it out unasked. */
function uniqueQuiver(build: ParsedPobBuild): PobItemSlot | undefined {
  return build.items.find((i) => !i.isSwap && i.slot === "Weapon 2" && i.rarity === "unique" && /quiver/i.test(i.base));
}

const SLOT_NAMES = ["Weapon 1", "Weapon 2", "Helmet", "Body Armour", "Gloves", "Boots", "Amulet", "Ring 1", "Ring 2", "Belt"];
const ELEMENTS = ["fire", "cold", "lightning"] as const;
type Resists = Record<(typeof ELEMENTS)[number], number>;

/** A Trade2 listing as PoB item text, so the engine can equip it (delegating to tradeItemText to preserve rarity, sockets, runes, Spirit, defences, and tags). */
export function pobItemText(item: Trade2SearchItem): string {
  const extra = item as Trade2SearchItem & { rarity?: string; frameType?: number };
  const rarity =
    extra.rarity ??
    (extra.frameType === 3 ? "Unique" : extra.frameType === 1 ? "Magic" : extra.frameType === 0 ? "Normal" : "Rare");
  const properties: NonNullable<TradeItem["properties"]> = [];
  if (item.spirit != null) properties.push({ name: "Spirit", values: [[String(item.spirit), 0]] });
  if (item.armour != null) properties.push({ name: "Armour", values: [[String(item.armour), 0]] });
  if (item.evasion != null) properties.push({ name: "Evasion Rating", values: [[String(item.evasion), 0]] });
  if (item.es != null) properties.push({ name: "Energy Shield", values: [[String(item.es), 0]] });
  if (item.quality != null) properties.push({ name: "Quality", values: [[`+${item.quality}%`, 1]] });

  const requirements: NonNullable<TradeItem["requirements"]> = [];
  if (item.levelReq != null) requirements.push({ name: "Level", values: [[String(item.levelReq), 0]] });

  const socketedRunes = item.socketedRunes?.length ? item.socketedRunes : item.lockedRuneNames;
  const socketCount = Math.max(item.sockets ?? 0, socketedRunes?.length ?? 0);

  return tradeItemText({
    rarity,
    name: item.name || undefined,
    typeLine: item.baseType,
    baseType: item.baseType,
    ilvl: item.ilvl ?? undefined,
    properties: properties.length ? properties : undefined,
    requirements: requirements.length ? requirements : undefined,
    sockets: socketCount > 0 ? Array.from({ length: socketCount }, () => ({})) : undefined,
    socketedRunes: socketedRunes?.length ? socketedRunes : undefined,
    enchantMods: item.enchantMods,
    runeMods: item.runeMods,
    implicitMods: item.implicits,
    fracturedMods: item.fracturedMods,
    explicitMods: item.explicitMods,
    craftedMods: item.craftedMods,
    desecratedMods: item.desecratedMods,
    corrupted: item.corrupted,
    mirrored: item.mirrored,
    sanctified: item.sanctified,
  });
}

function resistViolations(before: Resists, after: Resists): string[] {
  return ELEMENTS.filter((el) => after[el] < 75 && after[el] < before[el]).map(
    (el) => `${el} resist drops below cap: ${before[el]}% -> ${after[el]}%`,
  );
}

type AttrStats = { Str?: number; ReqStr?: number; Dex?: number; ReqDex?: number; Int?: number; ReqInt?: number };

function attributeViolations(before: AttrStats, after: AttrStats): string[] {
  const checks: Array<[keyof AttrStats, keyof AttrStats, string]> = [
    ["Str", "ReqStr", "Strength"],
    ["Dex", "ReqDex", "Dexterity"],
    ["Int", "ReqInt", "Intelligence"],
  ];
  const out: string[] = [];
  for (const [statKey, reqKey, label] of checks) {
    const aStat = after[statKey] ?? 0;
    const aReq = after[reqKey] ?? 0;
    if (aReq <= 0 || aStat >= aReq) continue;
    const afterShort = aReq - aStat;
    const beforeShort = Math.max(0, (before[reqKey] ?? 0) - (before[statKey] ?? 0));
    if (afterShort > beforeShort) {
      out.push(`${label} requirement broken: ${Math.round(aStat)}/${Math.round(aReq)} (short ${Math.round(afterShort)})`);
    }
  }
  return out;
}

function isFeasibleCandidate(c: EvaluatedUpgradeCandidate): boolean {
  return (!c.resist_violations || c.resist_violations.length === 0) && (!c.attribute_violations || c.attribute_violations.length === 0);
}

function efficiency(c: { estimated_dps_delta_pct: number; estimated_ehp_delta_pct: number; price_div: number | null }) {
  if (c.price_div === null || c.price_div <= 0) {
    return {
      dps_pct_per_div: null,
      ehp_pct_per_div: null,
      combined_efficiency_per_div: null,
    };
  }
  const round1 = (n: number) => Math.round(n * 10) / 10;
  return {
    dps_pct_per_div: round1(c.estimated_dps_delta_pct / c.price_div),
    ehp_pct_per_div: round1(c.estimated_ehp_delta_pct / c.price_div),
    combined_efficiency_per_div: round1(
      (Math.max(0, c.estimated_dps_delta_pct) + Math.max(0, c.estimated_ehp_delta_pct) * 0.75) / c.price_div,
    ),
  };
}

/** Feasible candidates strictly first, priced before unpriced, then best value per divine (raw gain breaks ties). */
function byEfficiency(a: EvaluatedUpgradeCandidate, b: EvaluatedUpgradeCandidate): number {
  const aFeasible = isFeasibleCandidate(a);
  const bFeasible = isFeasibleCandidate(b);
  if (aFeasible !== bFeasible) return aFeasible ? -1 : 1;
  const aPriced = a.price_div !== null && !a.unpriced;
  const bPriced = b.price_div !== null && !b.unpriced;
  if (aPriced !== bPriced) return aPriced ? -1 : 1;
  return (
    (b.combined_efficiency_per_div ?? 0) - (a.combined_efficiency_per_div ?? 0) ||
    b.estimated_dps_delta_pct + b.estimated_ehp_delta_pct - (a.estimated_dps_delta_pct + a.estimated_ehp_delta_pct)
  );
}

/** Comparator ranking feasible priced candidates by goal-weighted objective score per divine. */
export function byObjective(a: EvaluatedUpgradeCandidate, b: EvaluatedUpgradeCandidate): number {
  const aFeasible = isFeasibleCandidate(a);
  const bFeasible = isFeasibleCandidate(b);
  if (aFeasible !== bFeasible) return aFeasible ? -1 : 1;
  const aPriced = a.price_div !== null && !a.unpriced;
  const bPriced = b.price_div !== null && !b.unpriced;
  if (aPriced !== bPriced) return aPriced ? -1 : 1;
  return (
    (b.combined_efficiency_per_div ?? 0) - (a.combined_efficiency_per_div ?? 0) ||
    (b.objective_score ?? b.estimated_dps_delta_pct + b.estimated_ehp_delta_pct) -
      (a.objective_score ?? a.estimated_dps_delta_pct + a.estimated_ehp_delta_pct)
  );
}

function applyObjectiveScore(
  cand: EvaluatedUpgradeCandidate,
  objectiveWeights: Required<UpgradeObjectiveWeights> | undefined,
  isCi: boolean,
  baselineChaosRes: number,
): EvaluatedUpgradeCandidate {
  if (!objectiveWeights) return cand;
  const round1 = (n: number) => Math.round(n * 10) / 10;
  const rawChaos = cand.delta_chaos_res ?? 0;
  const chaosDelta = isCi
    ? 0
    : rawChaos >= 0
      ? Math.max(0, Math.min(Math.max(0, 75 - baselineChaosRes), rawChaos))
      : rawChaos;
  const objScore = round1(
    computeObjectiveScore(
      {
        dpsPct: cand.estimated_dps_delta_pct,
        ehpPct: cand.estimated_ehp_delta_pct,
        rarityPct: cand.delta_rarity ?? 0,
        moveSpeedPct: cand.delta_move_speed ?? 0,
        chaosResPct: chaosDelta,
      },
      objectiveWeights,
    ),
  );
  const effPerDiv =
    cand.price_div !== null && cand.price_div > 0 ? round1(objScore / cand.price_div) : null;
  return {
    ...cand,
    objective_score: objScore,
    combined_efficiency_per_div: effPerDiv,
  };
}

interface EngineItems {
  base: Resists & AttrStats & { dps: number; ehp: number; chaos?: number };
  main_skill?: string;
  items?: unknown;
}

function defaultSlotsForBuild(build: ParsedPobBuild): string[] {
  const hasSlot = new Set(build.items.filter((i) => !i.isSwap).map((i) => i.slot.toLowerCase()));
  const out = ["Weapon 1"];
  if (hasSlot.has("weapon 2") && !uniqueQuiver(build)) out.push("Weapon 2");
  out.push("Body Armour", "Amulet", "Ring 1", "Gloves", "Helmet", "Boots", "Belt");
  return out;
}

function computeWeightedWeaponDps(
  item: Trade2SearchItem,
  physConv: Record<string, number>,
): number {
  const cleanPdps = item.clean_q20_pdps ?? item.pdps ?? 0;
  const cleanTotal = item.clean_q20_dps ?? item.dps ?? cleanPdps + (item.edps ?? 0);
  const eleRaw = Math.max(0, cleanTotal - cleanPdps);
  const convSum = Object.values(physConv).reduce((a, b) => a + b, 0);
  if (convSum <= 0) return cleanTotal;

  // Compute physical conversion alignment (converted ele + pure phys scales better than unmatched off-element flat rolls)
  const fireShare = physConv.fire ?? 0;
  const coldShare = physConv.cold ?? 0;
  const lightShare = physConv.lightning ?? 0;
  const hasBreakdown =
    item.fire_dps !== undefined || item.cold_dps !== undefined || item.lightning_dps !== undefined;
  if (!hasBreakdown) {
    // Unbroken elemental DPS is discounted 15% relative to matching converted Physical DPS
    return cleanPdps + eleRaw * 0.85;
  }
  const f = (item.fire_dps ?? 0) * (fireShare > 0 ? 1.0 : 0.72);
  const c = (item.cold_dps ?? 0) * (coldShare > 0 ? 1.0 : 0.72);
  const l = (item.lightning_dps ?? 0) * (lightShare > 0 ? 1.0 : 0.72);
  const chaos = (item.chaos_dps ?? 0) * ((physConv.chaos ?? 0) > 0 ? 1.0 : 0.75);
  return cleanPdps + f + c + l + chaos;
}

function evaluateCandidateItem(params: {
  slot: string;
  candidate: Trade2SearchItem;
  equippedItem: PobItemSlot | null;
  build: ParsedPobBuild;
  skill: SkillScalingEntry10 | null;
  gemLevel: number;
  existingExtraElePct: number;
  existingIncAsPct: number;
  exPerDiv: number;
  bases: Record<string, BaseItemEntry10>;
  lifeEhpWeight: number;
  esEhpWeight: number;
}): EvaluatedUpgradeCandidate {
  const {
    slot,
    candidate,
    equippedItem,
    build,
    skill,
    gemLevel,
    existingExtraElePct,
    existingIncAsPct,
    exPerDiv,
    bases,
    lifeEhpWeight,
    esEhpWeight,
  } = params;

  const isWeapon1 = /^weapon 1$/i.test(slot);
  const isWeapon2 = /^weapon 2$/i.test(slot);
  const isAttack = skill ? Boolean(skill.isAttack) : true;
  const isSpell = skill ? Boolean(skill.isSpell) : false;
  const physConv = skill?.physConversion ?? {};
  const baseInfo = candidate.baseType ? bases[candidate.baseType] : undefined;

  const equippedMods = extractModSummary([
    ...(equippedItem?.implicits ?? []),
    ...(equippedItem?.explicits ?? []),
    ...(equippedItem?.runes ?? []),
  ]);
  const candMods = extractModSummary([
    ...(candidate.implicits ?? []),
    ...(candidate.fracturedMods ?? []),
    ...(candidate.explicitMods ?? []),
    ...(candidate.craftedMods ?? []),
    ...(candidate.desecratedMods ?? []),
  ]);

  let dpsPct = 0;
  let ehpPct = 0;
  const notes: string[] = [];

  if (isWeapon1 || (isWeapon2 && (candidate.dps ?? 0) > 0)) {
    const eqWpn = equippedItem ? estimateWeaponRawCleanQ20Dps(equippedItem) : { pdps: 0, dps: 0 };
    const candEffectiveDps = computeWeightedWeaponDps(candidate, physConv);
    const eqEffectiveDps = Math.max(100, eqWpn.dps);
    if (candidate.clean_q20_dps && candidate.dps && Math.abs(candidate.clean_q20_dps - candidate.dps) >= 5) {
      notes.push(
        `Iron-Rune/Quality normalized: ${candidate.clean_q20_dps} clean Q20 DPS (raw Trade2 ${candidate.dps}).`,
      );
    }
    if (candEffectiveDps > 0 && eqWpn.dps > 0) {
      dpsPct += ((candEffectiveDps / eqEffectiveDps) - 1) * 100;
    }
  }

  // Gem level scaling via skill-scaling-1.0.json
  const lvlDelta = candMods.plusGemLevels - equippedMods.plusGemLevels;
  if (lvlDelta !== 0) {
    const ratio = computeGemLevelMultiplierRatio(skill, gemLevel, lvlDelta);
    const pct = (ratio - 1) * 100;
    dpsPct += pct;
    notes.push(`${lvlDelta > 0 ? "+" : ""}${lvlDelta} skill level(s) -> ${pct >= 0 ? "+" : ""}${pct.toFixed(1)}% DPS via PoB2 gem scaling.`);
  }

  // Gain % Damage as Extra Ele (with diminishing returns against existing Extra Ele pool)
  const extraDelta = candMods.extraElePct - equippedMods.extraElePct;
  if (extraDelta !== 0) {
    const extraPct = (extraDelta / (100 + existingExtraElePct)) * 100;
    dpsPct += extraPct;
    notes.push(`Extra Ele delta ${extraDelta > 0 ? "+" : ""}${extraDelta}% (${extraPct.toFixed(1)}% real DPS after ${existingExtraElePct}% DR).`);
  }

  // Attack / Cast speed (diminishing returns against existing AS/CS pool)
  if (!isWeapon1 && (isAttack || !isSpell)) {
    const asDelta = candMods.incAsPct - equippedMods.incAsPct;
    if (asDelta !== 0) {
      dpsPct += (asDelta / (100 + existingIncAsPct)) * 100;
    }
  }
  if (isSpell || !isAttack) {
    const csDelta = candMods.incCastPct - equippedMods.incCastPct;
    if (csDelta !== 0) {
      dpsPct += (csDelta / (100 + existingIncAsPct)) * 100;
    }
  }

  // Flat attack damage on rings / gloves / quiver / offhand
  if (!isWeapon1 && (isAttack || !isSpell)) {
    const eqFlat =
      equippedMods.flatPhys +
      0.85 * (equippedMods.flatFire + equippedMods.flatCold + equippedMods.flatLight);
    const candFlat =
      candMods.flatPhys +
      0.85 * (candMods.flatFire + candMods.flatCold + candMods.flatLight);
    const flatDelta = candFlat - eqFlat;
    if (flatDelta !== 0) {
      // Approx +0.18% DPS per weighted flat attack damage point at endgame weapon average (~250)
      dpsPct += flatDelta * 0.18;
    }
  }

  // Generic increased damage (diminished against ~260% baseline increased pool)
  if (!isWeapon1) {
    const incDelta = candMods.incDmgPct - equippedMods.incDmgPct;
    if (incDelta !== 0) {
      dpsPct += (incDelta / 360) * 100;
    }
  }

  // Crit chance / bonus
  dpsPct += (candMods.critBonusPct - equippedMods.critBonusPct) * 0.14;
  if (!isWeapon1) {
    dpsPct += (candMods.critChancePct - equippedMods.critChancePct) * 0.08;
  }

  // Defensive EHP delta
  const isCi = (build.stats.EnergyShield ?? 0) > 500 && (build.stats.Life ?? 0) <= 50;
  const totalLife = Math.max(1000, build.stats.Life ?? 2000);
  const totalEs = Math.max(200, build.stats.EnergyShield ?? 1000);

  if (!isCi) {
    const lifeDelta = candMods.flatLife - equippedMods.flatLife;
    ehpPct += (lifeDelta / totalLife) * 100 * lifeEhpWeight;
  }
  if (candidate.es != null) {
    const eqEsMatch = equippedItem?.raw.match(/Energy Shield:\s*(\d+)/i);
    const eqEs = eqEsMatch ? Number(eqEsMatch[1]) : equippedMods.flatEs;
    const esDelta = candidate.es - eqEs;
    ehpPct += (esDelta / totalEs) * 28 * esEhpWeight;
  } else {
    ehpPct += ((candMods.flatEs - equippedMods.flatEs) / totalEs) * 100 * esEhpWeight;
  }
  if (candidate.evasion != null) {
    const eqEvMatch = equippedItem?.raw.match(/Evasion:\s*(\d+)/i);
    const eqEv = eqEvMatch ? Number(eqEvMatch[1]) : 0;
    ehpPct += ((candidate.evasion - eqEv) / Math.max(1000, build.stats.Evasion ?? 4000)) * 18;
  }
  if (candidate.armour != null) {
    const eqArMatch = equippedItem?.raw.match(/Armour:\s*(\d+)/i);
    const eqAr = eqArMatch ? Number(eqArMatch[1]) : 0;
    ehpPct += ((candidate.armour - eqAr) / Math.max(1000, build.stats.Armour ?? 4000)) * 18;
  }

  // Resistance headroom
  ehpPct += (candMods.totalRes - equippedMods.totalRes) * 0.12;

  const rawPriceDiv = priceToDivines(candidate.price, exPerDiv);
  const unpriced = rawPriceDiv === null;
  const priceDiv = unpriced ? null : Math.round(Math.max(0.05, rawPriceDiv) * 100) / 100;
  if (unpriced) {
    notes.push("Listing has no price; marked unpriced (excluded from DPS/div efficiency ranking).");
  }
  const dpsRounded = Math.round(dpsPct * 10) / 10;
  const ehpRounded = Math.round(ehpPct * 10) / 10;

  // Without the engine: the saved resists, moved by the difference in the two items' resist mods.
  const itemRes = (mods: string[], el: string) =>
    sumModNumbers(mods, new RegExp(`\\+(\\d+)% to ${el} Resistance`, "i")) +
    sumModNumbers(mods, /\+(\d+)% to all Elemental Resistances/i);
  const equippedLines = [...(equippedItem?.implicits ?? []), ...(equippedItem?.explicits ?? []), ...(equippedItem?.runes ?? [])];
  const candidateLines = [
    ...(candidate.enchantMods ?? []),
    ...(candidate.runeMods ?? []),
    ...candidate.implicits,
    ...candidate.fracturedMods,
    ...candidate.explicitMods,
    ...(candidate.craftedMods ?? []),
    ...candidate.desecratedMods,
  ];
  const eqExtraMods = extractModSummary(equippedLines);
  const candExtraMods = extractModSummary(candidateLines);
  const deltaRarity = Math.round((candExtraMods.rarityPct - eqExtraMods.rarityPct) * 10) / 10;
  const deltaMoveSpeed = Math.round((candExtraMods.moveSpeedPct - eqExtraMods.moveSpeedPct) * 10) / 10;
  const deltaChaosRes = Math.round((candExtraMods.chaosRes - eqExtraMods.chaosRes) * 10) / 10;
  const hasRarity = candExtraMods.rarityPct !== 0 || eqExtraMods.rarityPct !== 0;
  const hasMoveSpeed = candExtraMods.moveSpeedPct !== 0 || eqExtraMods.moveSpeedPct !== 0;
  const hasChaosRes = candExtraMods.chaosRes !== 0 || eqExtraMods.chaosRes !== 0;

  let resists: Pick<EvaluatedUpgradeCandidate, "resists_after" | "resist_violations"> = {};
  if (ELEMENTS.every((el) => build.stats[`${el[0]!.toUpperCase()}${el.slice(1)}Resist`] !== undefined)) {
    const before = {} as Resists;
    const after = {} as Resists;
    for (const el of ELEMENTS) {
      const key = el[0]!.toUpperCase() + el.slice(1);
      before[el] = build.stats[`${key}Resist`]!;
      after[el] = Math.min(
        Math.max(75, before[el]),
        before[el] + (build.stats[`${key}ResistOverCap`] ?? 0) + itemRes(candidateLines, el) - itemRes(equippedLines, el),
      );
    }
    const resViolations = resistViolations(before, after);
    if (resViolations.length) notes.push(...resViolations);
    resists = { resists_after: after, resist_violations: resViolations };
  }

  return {
    slot,
    item_id: candidate.id,
    name: candidate.name || candidate.baseType,
    base_type: candidate.baseType,
    ilvl: candidate.ilvl,
    price_formatted: candidate.price?.formatted ?? (unpriced ? "Unpriced" : `${priceDiv} div`),
    price_div: priceDiv,
    ...(unpriced ? { unpriced: true } : {}),
    ...(candidate.clean_q20_pdps !== undefined ? { clean_q20_pdps: candidate.clean_q20_pdps } : {}),
    ...(candidate.clean_q20_dps !== undefined ? { clean_q20_dps: candidate.clean_q20_dps } : {}),
    raw_dps: candidate.dps,
    ...(baseInfo ? { base_item_ref: `${baseInfo.name} (${baseInfo.type})` } : {}),
    estimated_dps_delta_pct: dpsRounded,
    estimated_ehp_delta_pct: ehpRounded,
    ...(hasRarity ? { delta_rarity: deltaRarity } : {}),
    ...(hasMoveSpeed ? { delta_move_speed: deltaMoveSpeed } : {}),
    ...(hasChaosRes ? { delta_chaos_res: deltaChaosRes } : {}),
    ...efficiency({ estimated_dps_delta_pct: dpsRounded, estimated_ehp_delta_pct: ehpRounded, price_div: priceDiv }),
    method: "heuristic_estimate",
    ...resists,
    notes,
  };
}

/**
 * Multi-slot `% DPS per Divine` & `% EHP per Divine` upgrade efficiency simulator.
 * Uses `skill-scaling-1.0.json`, `bases-1.0.json`, Iron-Rune-stripped `clean_q20_dps`,
 * elemental conversion weighting, Extra-Ele/Attack-Speed diminishing returns,
 * offline URL mode (`execute: false`), and `candidate_items_override` for browser-fetched items.
 */
export async function simulateUpgradeEfficiency(
  params: UpgradeEfficiencyParams,
  opts: Trade2SearchOptions = {},
): Promise<UpgradeEfficiencyResult> {
  const xml = decodePobCodeToXml(params.code_or_xml);
  const build = parsePobBuild(xml, { assumeQuestRewards: params.assume_quest_rewards !== false });
  const audit = auditPobBuild(build);
  const skillPack = loadSkillScalingPack10(params.dataPath);
  const basesPack = loadBasesPack10(params.dataPath);

  const { entry: skillEntry, gemLevel } = resolveMainSkillScaling(build, skillPack.skills);
  const exPerDiv = Math.max(1, params.ex_per_div ?? 266);

  // Estimate existing Extra Ele & Attack/Cast Speed pools from equipped gear
  const allEquippedMods = build.items
    .filter((i) => !i.isSwap)
    .flatMap((i) => [...(i.implicits ?? []), ...(i.explicits ?? []), ...(i.runes ?? [])]);
  const agg = extractModSummary(allEquippedMods);
  const existingExtraElePct = params.existing_extra_ele_pct ?? Math.max(0, agg.extraElePct);
  const existingIncAsPct =
    params.existing_inc_as_pct ??
    Math.max(20, skillEntry?.isSpell ? agg.incCastPct + 25 : agg.incAsPct + 25);

  const isCi = audit.stats.is_ci;
  const lifeEhpWeight = isCi ? 0 : 0.75;
  const esEhpWeight = isCi ? 1.0 : 0.45;

  const targetSlots = params.slots?.length ? params.slots : defaultSlotsForBuild(build);
  const budgetDiv = params.budget_div ?? 10;
  const limitPerSlot = Math.max(1, Math.min(10, params.limit_per_slot ?? 5));
  const warnings: string[] = build.questRewardNote ? [build.questRewardNote] : [];
  const quiver = uniqueQuiver(build);
  if (quiver && !params.slots?.length) {
    warnings.push(`Weapon 2 skipped: ${quiver.name} is a unique quiver. Pass slots: ["Weapon 2"] to compare replacements.`);
  }
  const signedIn = getTrade2SessionCookie() !== null;
  // Waiting out a short rate-limit window beats losing a slot.
  const tradeOpts = { maxWaitMs: 65_000, ...opts };

  const slotData: Array<{
    slot: string;
    equipped: PobItemSlot | null;
    tradeUrl: string;
    warnings: string[];
    found: Trade2SearchItem[];
  }> = [];

  for (const requested of targetSlots) {
    const slot = SLOT_NAMES.find((n) => n.toLowerCase() === requested.toLowerCase()) ?? requested;
    const equipped =
      build.items.find((i) => !i.isSwap && i.slot.toLowerCase() === slot.toLowerCase()) ?? null;
    const overrideItems =
      params.candidate_items_override?.[slot] ??
      params.candidate_items_override?.[requested] ??
      params.candidate_items_override?.[slot.toLowerCase()];

    const shouldExecuteTrade = params.execute !== false && !overrideItems;
    const search = (sort: string | undefined, spread: boolean) =>
      findPobUpgrades(
        {
          code_or_xml: xml,
          slot,
          league: params.league,
          budget_div: budgetDiv,
          limit: 10,
          execute: shouldExecuteTrade,
          defence_profile: params.defence_profile,
          assume_quest_rewards: params.assume_quest_rewards,
          sort,
          spread_sample: spread,
        },
        tradeOpts,
      );

    // Two samples of the budget: the strongest by stat, and a spread across price so cheap strong items show up.
    // Signed in, the stat sample is the real weighted search. Anonymous, Trade2 only sorts by item properties.
    const defence = baseDefenceProfile(equipped?.base);
    const statSort = signedIn
      ? "weight_desc"
      : /^weapon 1$/i.test(slot)
        ? "dps_desc"
        : defence?.includes("evasion")
          ? "evasion_desc"
          : defence?.includes("es")
            ? "es_desc"
            : defence
              ? "armour_desc"
              : "price_desc";

    const found = new Map<string, Trade2SearchItem>();
    const slotWarnings: string[] = [];
    let tradeUrl = "";
    for (const [sort, spread] of shouldExecuteTrade ? [[statSort, false], ["price_asc", true]] as const : [[undefined, false]] as const) {
      try {
        const res = await search(sort, spread);
        tradeUrl ||= res.trade_url;
        slotWarnings.push(...res.warnings.filter((w) => w !== build.questRewardNote)); // said once, at the top
        for (const item of res.items) found.set(item.id, item);
      } catch (e) {
        slotWarnings.push(`${sort} search failed: ${e instanceof Error ? e.message : String(e)}`);
      }
    }
    slotData.push({
      slot,
      equipped,
      tradeUrl,
      warnings: [...new Set(slotWarnings)],
      found: overrideItems ?? [...found.values()],
    });
  }

  // Equip every candidate in PoB in one pass; the scaling estimate stays for whatever the engine cannot do.
  const pending = slotData.flatMap((d) => d.found.map((item) => ({ slot: d.slot, item })));
  const measured = new Map<Trade2SearchItem, { stats: EngineItems["base"]; unread: string[] }>();
  let engineBase: EngineItems["base"] | null = null;
  if (pending.length) {
    try {
      const raw = await runOp<EngineItems>(
        "items",
        xml,
        { candidates: pending.map((p) => ({ slot: p.slot, raw: pobItemText(p.item) })) },
        { env: params.env, assumeQuestRewards: params.assume_quest_rewards },
      );
      engineBase = raw.base;
      list<{ stats?: EngineItems["base"]; unread?: unknown; error?: string }>(raw.items).forEach((r, i) => {
        if (r.stats) measured.set(pending[i]!.item, { stats: r.stats, unread: list<string>(r.unread) });
      });
    } catch (e) {
      warnings.push(`DPS/EHP deltas are heuristic estimates, not PoB calculations: ${e instanceof Error ? e.message : String(e)}`);
    }
  }
  if (engineBase) {
    warnings.push("Listings are compared as listed (no extra runes or quality added) against your equipped item as saved in PoB.");
  }

  const incomplete = slotData.filter((d) => d.warnings.some((w) => w.includes(" search failed: "))).map((d) => d.slot);
  if (incomplete.length) {
    warnings.push(`Trade2 searches failed for ${incomplete.join(", ")}; results there are missing or partial (see slot_reports). Retry later.`);
  }

  const slotReports: SlotUpgradeEfficiencyReport[] = [];
  const allCandidates: EvaluatedUpgradeCandidate[] = [];
  const round1 = (n: number) => Math.round(n * 10) / 10;
  const objectiveWeights =
    params.goal !== undefined || params.objective_weights !== undefined
      ? resolveObjectiveWeights(params.goal, params.objective_weights)
      : undefined;
  const comparator = objectiveWeights ? byObjective : byEfficiency;
  const baselineChaosRes = engineBase?.chaos ?? build.stats.ChaosResist ?? 0;
  const includeCraftComparison = Boolean(params.include_craft_comparison || params.craft_targets);

  const resolveSlotCraftTargets = (slot: string): string[] => {
    if (!params.craft_targets) return [];
    if (Array.isArray(params.craft_targets)) return params.craft_targets;
    const direct = params.craft_targets[slot];
    if (direct) return direct;
    const lower = slot.toLowerCase();
    for (const [k, v] of Object.entries(params.craft_targets)) {
      if (k.toLowerCase() === lower) return v;
    }
    return [];
  };

  for (const data of slotData) {
    const evaluatedAll = data.found
      .map((cand) => {
        const estimate = evaluateCandidateItem({
          slot: data.slot,
          candidate: cand,
          equippedItem: data.equipped,
          build,
          skill: skillEntry,
          gemLevel,
          existingExtraElePct,
          existingIncAsPct,
          exPerDiv,
          bases: basesPack.bases,
          lifeEhpWeight,
          esEhpWeight,
        });
        const real = measured.get(cand);
        if (!real || !engineBase) {
          return applyObjectiveScore(estimate, objectiveWeights, isCi, baselineChaosRes);
        }
        const deltas = {
          estimated_dps_delta_pct: round1(pctChange(real.stats.dps, engineBase.dps)),
          estimated_ehp_delta_pct: round1(pctChange(real.stats.ehp, engineBase.ehp)),
          price_div: estimate.price_div,
        };
        const resViolations = resistViolations(engineBase, real.stats);
        const attrViolations = attributeViolations(engineBase, real.stats);
        const engineNotes = [
          ...(estimate.unpriced ? ["Listing has no price; marked unpriced (excluded from DPS/div efficiency ranking)."] : []),
          ...(real.unread.length ? [`PoB could not read: ${real.unread.join("; ")}`] : []),
          ...resViolations,
          ...attrViolations,
        ];
        const engineChaosDelta =
          real.stats.chaos !== undefined && engineBase.chaos !== undefined
            ? round1(real.stats.chaos - engineBase.chaos)
            : estimate.delta_chaos_res;
        return applyObjectiveScore(
          {
            ...estimate,
            ...deltas,
            ...(engineChaosDelta !== undefined ? { delta_chaos_res: engineChaosDelta } : {}),
            ...efficiency(deltas),
            method: "pob_engine" as const,
            resists_after: { fire: real.stats.fire, cold: real.stats.cold, lightning: real.stats.lightning },
            resist_violations: resViolations,
            ...(attrViolations.length ? { attribute_violations: attrViolations } : {}),
            notes: engineNotes,
          },
          objectiveWeights,
          isCi,
          baselineChaosRes,
        );
      })
      .sort(comparator);

    const violatingCount = evaluatedAll.filter((c) => !isFeasibleCandidate(c)).length;
    const unpricedCount = evaluatedAll.filter((c) => c.unpriced).length;
    const bestFeasible = evaluatedAll.find(isFeasibleCandidate) ?? null;
    const slotWarnings = [...data.warnings];
    if (violatingCount > 0) {
      const topRawDps = [...evaluatedAll].sort((a, b) => b.estimated_dps_delta_pct - a.estimated_dps_delta_pct)[0];
      if (topRawDps && !isFeasibleCandidate(topRawDps)) {
        const reasons = [...(topRawDps.resist_violations ?? []), ...(topRawDps.attribute_violations ?? [])].join("; ");
        slotWarnings.push(
          `Demoted ${violatingCount} cap-violating candidate(s) (highest raw DPS "${topRawDps.name}" at ${topRawDps.estimated_dps_delta_pct >= 0 ? "+" : ""}${topRawDps.estimated_dps_delta_pct}% DPS: ${reasons}) below feasible upgrades.`,
        );
      }
      if (!bestFeasible) {
        slotWarnings.push(`All ${violatingCount} evaluated candidate(s) in ${data.slot} break resist or attribute requirements; best_candidate set to null.`);
      }
    }
    if (unpricedCount > 0) {
      slotWarnings.push(`${unpricedCount} unpriced listing(s) marked price_div: null and ranked after priced listings.`);
    }

    let craftComparison: SlotCraftComparison | undefined;
    if (includeCraftComparison) {
      const buyDiv = bestFeasible?.price_div ?? null;
      const slotTargets = resolveSlotCraftTargets(data.slot);
      const craftRes = buildCraftAndFinishCandidates(data.slot, data.equipped, slotTargets, {
        exPerDiv,
        buyDiv,
        prices: params.craft_prices,
        dataPath: params.dataPath,
        isCi,
        seed: 1337,
      });
      const craftEvDiv = craftRes.craft_from_scratch?.expected_cost_div ?? null;
      const craftP50Div = craftRes.craft_from_scratch?.p50_div ?? null;
      const craftP80Div = craftRes.craft_from_scratch?.p80_div ?? null;
      const finishEvDiv = craftRes.finish_current?.expected_cost_div ?? null;
      const craftBeatsBuy = buyDiv !== null && craftEvDiv !== null ? craftEvDiv < buyDiv : false;

      const options: Array<{ kind: "buy" | "craft" | "finish_current"; cost: number }> = [];
      if (buyDiv !== null) options.push({ kind: "buy", cost: buyDiv });
      if (craftEvDiv !== null) options.push({ kind: "craft", cost: craftEvDiv });
      if (finishEvDiv !== null) options.push({ kind: "finish_current", cost: finishEvDiv });
      options.sort((a, b) => a.cost - b.cost);
      const recommendation = options[0]?.kind ?? "unknown";

      craftComparison = {
        buy_div: buyDiv,
        craft_ev_div: craftEvDiv,
        craft_p50_div: craftP50Div,
        craft_p80_div: craftP80Div,
        ...(craftRes.finish_current
          ? {
              finish_current_step: craftRes.finish_current.step,
              finish_current_ev_div: finishEvDiv,
            }
          : {}),
        craft_beats_buy: craftBeatsBuy,
        recommendation,
        ...(craftRes.craft_from_scratch ? { variance_badge: craftRes.craft_from_scratch.variance_badge } : {}),
      };
    }

    const evaluated = evaluatedAll.slice(0, limitPerSlot);
    allCandidates.push(...evaluated);
    slotReports.push({
      slot: data.slot,
      equipped_name: data.equipped?.name || "Empty",
      equipped_base: data.equipped?.base || "None",
      trade_url: data.tradeUrl,
      candidates_evaluated: data.found.length,
      violating_count: violatingCount,
      ...(unpricedCount > 0 ? { unpriced_count: unpricedCount } : {}),
      best_candidate: bestFeasible,
      candidates: evaluated,
      ...(craftComparison ? { craft_comparison: craftComparison } : {}),
      warnings: slotWarnings,
    });
  }

  allCandidates.sort(comparator);
  const totalViolatingCount = slotReports.reduce((acc, r) => acc + (r.violating_count ?? 0), 0);
  if (totalViolatingCount > 0) {
    const topRawDpsOverall = [...allCandidates].sort((a, b) => b.estimated_dps_delta_pct - a.estimated_dps_delta_pct)[0];
    if (topRawDpsOverall && !isFeasibleCandidate(topRawDpsOverall)) {
      warnings.push(
        `Demoted ${totalViolatingCount} resist/attribute-violating candidate(s) below feasible upgrades (top raw-DPS "${topRawDpsOverall.name}" in ${topRawDpsOverall.slot} broke constraints).`,
      );
    }
  }

  return {
    build: {
      className: audit.build.className,
      ascendancy: audit.build.ascendancy,
      level: audit.build.level,
      mainSkill: audit.build.mainSkill,
      is_ci: isCi,
      raw_dps: audit.stats.raw_pob_dps,
      dewatered_dps: audit.stats.dewatered_dps,
      ehp: audit.stats.ehp,
    },
    skill_scaling_model: {
      skill_name: skillEntry?.name ?? audit.build.mainSkill,
      gem_level: gemLevel,
      is_attack: skillEntry ? Boolean(skillEntry.isAttack) : true,
      is_spell: skillEntry ? Boolean(skillEntry.isSpell) : false,
      phys_conversion: skillEntry?.physConversion ?? {},
      existing_extra_ele_pct: existingExtraElePct,
      existing_inc_as_pct: existingIncAsPct,
      ex_per_div: exPerDiv,
    },
    executed: params.execute !== false || Boolean(params.candidate_items_override),
    calculation: allCandidates.some((c) => c.method === "pob_engine") ? "pob_engine" : "heuristic_estimate",
    ranked_upgrades: allCandidates.slice(0, 15),
    violating_count: totalViolatingCount,
    slot_reports: slotReports,
    warnings,
    provenance: {
      engine: "exile-mcp",
      skill_data: "skill-scaling-1.0.json",
      base_data: "bases-1.0.json",
    },
  };
}
