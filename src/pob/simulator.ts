import {
  loadBasesPack10,
  loadSkillScalingPack10,
  type BaseItemEntry10,
  type SkillScalingEntry10,
} from "../data/gamedata.js";
import type { Trade2SearchItem, Trade2SearchOptions } from "../trade/search.js";
import type { DefenceOverride } from "../trade/defence.js";
import { findPobUpgrades } from "../trade/toolkit.js";
import { auditPobBuild } from "./audit.js";
import { parsePobBuild, type ParsedPobBuild, type PobItemSlot } from "./parser.js";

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
}

export interface EvaluatedUpgradeCandidate {
  slot: string;
  item_id: string;
  name: string;
  base_type: string;
  ilvl: number | null;
  price_formatted: string;
  price_div: number;
  clean_q20_pdps?: number;
  clean_q20_dps?: number;
  raw_dps?: number | null;
  base_item_ref?: string;
  estimated_dps_delta_pct: number;
  estimated_ehp_delta_pct: number;
  dps_pct_per_div: number;
  ehp_pct_per_div: number;
  combined_efficiency_per_div: number;
  notes: string[];
}

export interface SlotUpgradeEfficiencyReport {
  slot: string;
  equipped_name: string;
  equipped_base: string;
  trade_url: string;
  candidates_evaluated: number;
  best_candidate: EvaluatedUpgradeCandidate | null;
  candidates: EvaluatedUpgradeCandidate[];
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
  ranked_upgrades: EvaluatedUpgradeCandidate[];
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
  if (cur === "chaos") return (price.amount * 2) / Math.max(1, exPerDiv);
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
  spirit: number;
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
    spirit: sumModNumbers(mods, /\+(\d+) to Spirit/i),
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

function defaultSlotsForBuild(build: ParsedPobBuild): string[] {
  const hasSlot = new Set(build.items.filter((i) => !i.isSwap).map((i) => i.slot.toLowerCase()));
  const out = ["Weapon 1"];
  if (hasSlot.has("weapon 2")) out.push("Weapon 2");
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

  const priceDiv = Math.max(0.05, priceToDivines(candidate.price, exPerDiv) ?? 1);
  const dpsRounded = Math.round(dpsPct * 10) / 10;
  const ehpRounded = Math.round(ehpPct * 10) / 10;
  const dpsPerDiv = Math.round((dpsRounded / priceDiv) * 10) / 10;
  const ehpPerDiv = Math.round((ehpRounded / priceDiv) * 10) / 10;
  const combinedPerDiv =
    Math.round(((Math.max(0, dpsRounded) + Math.max(0, ehpRounded) * 0.75) / priceDiv) * 10) / 10;

  return {
    slot,
    item_id: candidate.id,
    name: candidate.name || candidate.baseType,
    base_type: candidate.baseType,
    ilvl: candidate.ilvl,
    price_formatted: candidate.price?.formatted ?? `${priceDiv} div`,
    price_div: Math.round(priceDiv * 100) / 100,
    ...(candidate.clean_q20_pdps !== undefined ? { clean_q20_pdps: candidate.clean_q20_pdps } : {}),
    ...(candidate.clean_q20_dps !== undefined ? { clean_q20_dps: candidate.clean_q20_dps } : {}),
    raw_dps: candidate.dps,
    ...(baseInfo ? { base_item_ref: `${baseInfo.name} (${baseInfo.type})` } : {}),
    estimated_dps_delta_pct: dpsRounded,
    estimated_ehp_delta_pct: ehpRounded,
    dps_pct_per_div: dpsPerDiv,
    ehp_pct_per_div: ehpPerDiv,
    combined_efficiency_per_div: combinedPerDiv,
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
  const build = parsePobBuild(params.code_or_xml);
  const audit = auditPobBuild(build);
  const skillPack = loadSkillScalingPack10(params.dataPath);
  const basesPack = loadBasesPack10(params.dataPath);

  const { entry: skillEntry, gemLevel } = resolveMainSkillScaling(build, skillPack.skills);
  const exPerDiv = Math.max(1, params.ex_per_div ?? 120);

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
  const warnings: string[] = [];

  const slotReports: SlotUpgradeEfficiencyReport[] = [];
  const allCandidates: EvaluatedUpgradeCandidate[] = [];

  for (const slot of targetSlots) {
    const equipped =
      build.items.find((i) => !i.isSwap && i.slot.toLowerCase() === slot.toLowerCase()) ?? null;
    const overrideItems =
      params.candidate_items_override?.[slot] ??
      params.candidate_items_override?.[slot.toLowerCase()];

    const shouldExecuteTrade = params.execute !== false && !overrideItems;
    const searchRes = await findPobUpgrades(
      {
        code_or_xml: params.code_or_xml,
        slot,
        league: params.league,
        budget_div: budgetDiv,
        limit: limitPerSlot,
        execute: shouldExecuteTrade,
        defence_profile: params.defence_profile,
      },
      opts,
    );

    const rawCandidates = overrideItems ?? searchRes.items;
    const evaluated = rawCandidates
      .slice(0, limitPerSlot)
      .map((cand) =>
        evaluateCandidateItem({
          slot,
          candidate: cand,
          equippedItem: equipped,
          build,
          skill: skillEntry,
          gemLevel,
          existingExtraElePct,
          existingIncAsPct,
          exPerDiv,
          bases: basesPack.bases,
          lifeEhpWeight,
          esEhpWeight,
        }),
      )
      .sort((a, b) => b.combined_efficiency_per_div - a.combined_efficiency_per_div);

    allCandidates.push(...evaluated);
    slotReports.push({
      slot,
      equipped_name: equipped?.name || "Empty",
      equipped_base: equipped?.base || "None",
      trade_url: searchRes.trade_url,
      candidates_evaluated: evaluated.length,
      best_candidate: evaluated[0] ?? null,
      candidates: evaluated,
      warnings: searchRes.warnings,
    });
  }

  allCandidates.sort((a, b) => b.combined_efficiency_per_div - a.combined_efficiency_per_div);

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
    ranked_upgrades: allCandidates.slice(0, 15),
    slot_reports: slotReports,
    warnings,
    provenance: {
      engine: "exile-mcp",
      skill_data: "skill-scaling-1.0.json",
      base_data: "bases-1.0.json",
    },
  };
}
