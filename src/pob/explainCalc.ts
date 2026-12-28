import { loadQuestsPack10 } from "../data/gamedata.js";
import { hasGiantsBloodKeystone } from "./audit.js";
import { extractSlotStatFootprint } from "./constraints.js";
import { extractBuildDps, pickPositiveStat, pickStat, type ParsedPobBuild, type PobItemSlot } from "./parser.js";

export type CalcBreakdownKind =
  | "base"
  | "flat"
  | "increased"
  | "more"
  | "multiplier"
  | "penalty"
  | "final";

export interface CalcBreakdownStep {
  label: string;
  value: number | string;
  kind: CalcBreakdownKind;
  note?: string;
}

export interface ExplainCalcEngineSnapshot {
  stats?: Record<string, number | undefined>;
  mainSkill?: string | null;
  config?: Array<{ key: string; value: unknown; label?: string }>;
  warnings?: string[];
}

export interface ExplainBuildCalcOptions {
  engine?: ExplainCalcEngineSnapshot | null;
}

export interface ExplainCalcResult {
  stat: string;
  resolved_value: number;
  unit: string;
  source: "pob_engine" | "pob_xml_stats";
  breakdown: CalcBreakdownStep[];
  formula_summary: string;
  warnings: string[];
}

type CanonicalStat =
  | "dps"
  | "life"
  | "energy_shield"
  | "evasion"
  | "armour"
  | "ehp"
  | "fire_res"
  | "cold_res"
  | "lightning_res"
  | "chaos_res"
  | "spirit"
  | "crit_chance"
  | "move_speed";

const STAT_ALIASES: Readonly<Record<string, CanonicalStat>> = {
  dps: "dps",
  total_dps: "dps",
  combined_dps: "dps",
  full_dps: "dps",
  damage: "dps",
  life: "life",
  hp: "life",
  max_life: "life",
  energy_shield: "energy_shield",
  es: "energy_shield",
  energyshield: "energy_shield",
  evasion: "evasion",
  ev: "evasion",
  evasion_rating: "evasion",
  armour: "armour",
  armor: "armour",
  ar: "armour",
  ehp: "ehp",
  total_ehp: "ehp",
  effective_hp: "ehp",
  fire_res: "fire_res",
  fire: "fire_res",
  fireresist: "fire_res",
  fire_resistance: "fire_res",
  cold_res: "cold_res",
  cold: "cold_res",
  coldresist: "cold_res",
  cold_resistance: "cold_res",
  lightning_res: "lightning_res",
  lightning: "lightning_res",
  light_res: "lightning_res",
  lightningresist: "lightning_res",
  lightning_resistance: "lightning_res",
  chaos_res: "chaos_res",
  chaos: "chaos_res",
  chaosresist: "chaos_res",
  chaos_resistance: "chaos_res",
  spirit: "spirit",
  max_spirit: "spirit",
  spirit_unreserved: "spirit",
  crit_chance: "crit_chance",
  crit: "crit_chance",
  critical_chance: "crit_chance",
  effective_crit: "crit_chance",
  move_speed: "move_speed",
  movement_speed: "move_speed",
  ms: "move_speed",
  movespeed: "move_speed",
};

function normalizeStatName(raw: string): CanonicalStat | null {
  const key = raw.trim().toLowerCase().replace(/[\s-]+/g, "_");
  return STAT_ALIASES[key] ?? null;
}

function getActiveItems(build: ParsedPobBuild): PobItemSlot[] {
  return build.items.filter((i) => !i.isSwap);
}

function getEffectiveItemMods(item: PobItemSlot, activeItems: readonly PobItemSlot[]): string[] {
  if (/kalandra'?s\s+touch/i.test(item.name)) {
    const oppositeSlot = item.slot === "Ring 1" ? "Ring 2" : item.slot === "Ring 2" ? "Ring 1" : null;
    const mirror = oppositeSlot ? activeItems.find((i) => i.slot === oppositeSlot) : undefined;
    if (mirror && !/kalandra'?s\s+touch/i.test(mirror.name)) {
      return [...(mirror.implicits ?? []), ...(mirror.explicits ?? [])];
    }
  }
  return [...(item.implicits ?? []), ...(item.explicits ?? [])];
}

function sumGearRegex(
  build: ParsedPobBuild,
  pattern: RegExp,
  includeJewels = true,
): { total: number; contributors: string[] } {
  const activeItems = getActiveItems(build);
  let total = 0;
  const contributors: string[] = [];

  for (const item of activeItems) {
    const mods = getEffectiveItemMods(item, activeItems);
    let itemSum = 0;
    for (const mod of mods) {
      const m = mod.match(pattern);
      if (m) {
        const val = Number(m[1]);
        if (Number.isFinite(val)) itemSum += val;
      }
    }
    if (itemSum !== 0) {
      total += itemSum;
      contributors.push(`${item.slot} (${item.name}): ${itemSum >= 0 ? "+" : ""}${itemSum}`);
    }
  }

  if (includeJewels) {
    for (const j of build.jewels ?? []) {
      let jSum = 0;
      for (const mod of [...j.implicits, ...j.explicits]) {
        const m = mod.match(pattern);
        if (m) {
          const val = Number(m[1]);
          if (Number.isFinite(val)) jSum += val;
        }
      }
      if (jSum !== 0) {
        total += jSum;
        contributors.push(`Jewel #${j.nodeId} (${j.name}): ${jSum >= 0 ? "+" : ""}${jSum}`);
      }
    }
  }

  return { total, contributors };
}

function sumLocalItemHeaderDefence(build: ParsedPobBuild, headerLabel: "Energy Shield" | "Evasion" | "Armour"): {
  total: number;
  contributors: string[];
} {
  const re = new RegExp(`^${headerLabel}:\\s*(\\d+(?:\\.\\d+)?)`, "im");
  let total = 0;
  const contributors: string[] = [];
  for (const item of getActiveItems(build)) {
    const m = item.raw.match(re);
    if (m) {
      const val = Number(m[1]);
      if (Number.isFinite(val) && val > 0) {
        total += val;
        contributors.push(`${item.slot} (${item.name}): ${Math.round(val)}`);
      }
    }
  }
  return { total: Math.round(total), contributors };
}

function mergeStats(
  buildStats: Record<string, number>,
  engine?: ExplainCalcEngineSnapshot | null,
): { stats: Record<string, number>; source: "pob_engine" | "pob_xml_stats" } {
  if (engine?.stats) {
    const merged: Record<string, number> = { ...buildStats };
    for (const [k, v] of Object.entries(engine.stats)) {
      if (typeof v === "number" && Number.isFinite(v)) {
        merged[k] = v;
      }
    }
    return { stats: merged, source: "pob_engine" };
  }
  return { stats: buildStats, source: "pob_xml_stats" };
}

function explainDps(
  build: ParsedPobBuild,
  stats: Record<string, number>,
  warnings: string[],
): Omit<ExplainCalcResult, "source" | "warnings"> {
  const dpsInfo = extractBuildDps(stats);
  const breakdown: CalcBreakdownStep[] = [];

  const avgHit = pickPositiveStat(stats, "AverageHit", "AverageDamage");
  const speed = pickStat(stats, "Speed");
  const hitChance = pickStat(stats, "HitChance");
  const critChance = pickStat(stats, "CritChance", "PreEffectiveCritChance");
  const critMult = pickStat(stats, "CritMultiplier");

  if (avgHit > 0) {
    breakdown.push({
      label: "Average Hit / Damage",
      value: Math.round(avgHit),
      kind: "base",
      note: `Main skill: ${build.mainSkill ?? "unknown"}`,
    });
  }
  if (speed > 0) {
    breakdown.push({
      label: "Attack / Cast Rate",
      value: `${Math.round(speed * 100) / 100}/s`,
      kind: "multiplier",
    });
  }
  if (hitChance > 0) {
    breakdown.push({
      label: "Hit Chance",
      value: `${Math.round(hitChance * 10) / 10}%`,
      kind: "multiplier",
    });
  }
  if (critChance > 0) {
    breakdown.push({
      label: "Effective Crit Chance / Multiplier",
      value: `${Math.round(critChance * 10) / 10}% / ${Math.round(critMult * 100)}%`,
      kind: "multiplier",
    });
  }
  if (dpsInfo.hit_dps > 0) {
    breakdown.push({
      label: "Hit DPS (TotalDPS)",
      value: dpsInfo.hit_dps,
      kind: "flat",
    });
  }
  if (dpsInfo.total_dot_dps > 0) {
    breakdown.push({
      label: "DoT DPS (Bleed / Ignite / Poison)",
      value: dpsInfo.total_dot_dps,
      kind: "flat",
      note: `Bleed ${dpsInfo.bleed_dps}, Ignite ${dpsInfo.ignite_dps}, Poison ${dpsInfo.poison_dps}`,
    });
  }

  const enemyIsBoss = typeof build.config.enemyIsBoss === "string" ? build.config.enemyIsBoss : "Pinnacle"; // PoB's default; omitted from XML
  if (enemyIsBoss === "None" || !enemyIsBoss) {
    warnings.push("PoB Config enemyIsBoss is None; DPS is calculated against standard trash/non-Pinnacle defences.");
  }
  if (dpsInfo.primary_dps <= 0) {
    warnings.push("No positive DPS stat was found in PoB <PlayerStat> exports.");
  }

  breakdown.push({
    label: `Final ${dpsInfo.source_stat}`,
    value: dpsInfo.primary_dps,
    kind: "final",
    note: `Dominant damage profile: ${dpsInfo.dominant_profile}`,
  });

  return {
    stat: "dps",
    resolved_value: dpsInfo.primary_dps,
    unit: "DPS",
    breakdown,
    formula_summary:
      dpsInfo.primary_dps > 0
        ? `Authoritative PoB ${dpsInfo.source_stat} = ${dpsInfo.primary_dps.toLocaleString()} DPS (Hit ${dpsInfo.hit_dps.toLocaleString()} + DoT ${dpsInfo.total_dot_dps.toLocaleString()}; enemyIsBoss=${enemyIsBoss}).`
        : "No positive DPS stat exported in PoB XML.",
  };
}

function explainLife(
  build: ParsedPobBuild,
  stats: Record<string, number>,
): Omit<ExplainCalcResult, "source" | "warnings"> {
  const life = Math.round(pickPositiveStat(stats, "Life"));
  const lifeUnreserved = Math.round(pickStat(stats, "LifeUnreserved"));
  const treeInc = pickStat(stats, "Spec:LifeInc");
  const str = pickStat(stats, "Str");
  const regen = pickStat(stats, "LifeRegenRecovery");
  const gearFlat = sumGearRegex(build, /\+(\d+)\s+to\s+maximum\s+Life/i);
  const gearInc = sumGearRegex(build, /(\d+)%\s+increased\s+maximum\s+Life/i);
  const isCi = life === 1 && pickPositiveStat(stats, "EnergyShield", "Spec:EnergyShield") > 0;

  const breakdown: CalcBreakdownStep[] = [];
  if (isCi) {
    breakdown.push({
      label: "Chaos Inoculation",
      value: 1,
      kind: "penalty",
      note: "Sets Maximum Life to 1 in exchange for Chaos and Bleeding immunity.",
    });
  } else {
    const giantsBlood = hasGiantsBloodKeystone(build);
    const lifePerStr = giantsBlood ? 1 : 2;
    breakdown.push({
      label: "Character Level & Strength",
      value: `Lv${build.level} / ${Math.round(str)} Str`,
      kind: "base",
      note: `Strength grants +${lifePerStr} Life per point (${Math.round(str * lifePerStr)} flat Life before % scaling${giantsBlood ? "; Giant's Blood halves Life gained from Strength" : ""}).`,
    });
    if (gearFlat.total > 0) {
      breakdown.push({
        label: "Equipped Gear Flat Life",
        value: `+${gearFlat.total}`,
        kind: "flat",
        note: gearFlat.contributors.join("; "),
      });
    }
    if (treeInc > 0 || gearInc.total > 0) {
      breakdown.push({
        label: "% Increased Maximum Life",
        value: `+${Math.round(treeInc + gearInc.total)}%`,
        kind: "increased",
        note: `Tree Spec:LifeInc=${treeInc}%, Gear/Jewels=+${gearInc.total}%`,
      });
    }
    if (lifeUnreserved > 0 && lifeUnreserved !== life) {
      breakdown.push({
        label: "Life Reservation",
        value: lifeUnreserved - life,
        kind: "penalty",
        note: `Unreserved Life: ${lifeUnreserved}`,
      });
    }
    if (regen > 0) {
      breakdown.push({
        label: "Life Regeneration",
        value: `${Math.round(regen * 10) / 10}/s`,
        kind: "more",
      });
    }
  }
  breakdown.push({ label: "Final Maximum Life", value: life, kind: "final" });

  return {
    stat: "life",
    resolved_value: life,
    unit: "Life",
    breakdown,
    formula_summary: isCi
      ? "Chaos Inoculation overrides Maximum Life to 1."
      : `Maximum Life = ${life.toLocaleString()} (Level ${build.level}, ${Math.round(str)} Str, +${gearFlat.total} flat gear Life, +${Math.round(treeInc + gearInc.total)}% increased Life).`,
  };
}

function explainEnergyShield(
  build: ParsedPobBuild,
  stats: Record<string, number>,
  warnings: string[],
): Omit<ExplainCalcResult, "source" | "warnings"> {
  const es = Math.round(pickPositiveStat(stats, "EnergyShield", "Spec:EnergyShield"));
  const treeInc = pickStat(stats, "Spec:EnergyShieldInc");
  const esRegen = pickStat(stats, "EnergyShieldRegenRecovery");
  const localArmourEs = sumLocalItemHeaderDefence(build, "Energy Shield");
  const globalFlatEs = sumGearRegex(build, /\+(\d+)\s+to\s+maximum\s+Energy\s+Shield/i, true);
  const globalIncEs = sumGearRegex(build, /(\d+)%\s+increased\s+(?:maximum\s+)?Energy\s+Shield/i, true);

  const hasGrimFeast = build.skillGroups.some(
    (g) => g.enabled && g.gems.some((gm) => gm.enabled && /^grim\s+feast$/i.test(gm.name.trim())),
  );
  if (hasGrimFeast) {
    warnings.push("Grim Feast is equipped, but in PoE2 1.0 it is minion-only and grants 0 Energy Shield.");
  }

  const breakdown: CalcBreakdownStep[] = [];
  if (localArmourEs.total > 0) {
    breakdown.push({
      label: "Local Armour Base ES Sum",
      value: localArmourEs.total,
      kind: "base",
      note: localArmourEs.contributors.join("; "),
    });
  }
  if (globalFlatEs.total > 0) {
    breakdown.push({
      label: "Global / Accessory / Jewel Flat ES Mods",
      value: `+${globalFlatEs.total}`,
      kind: "flat",
      note: globalFlatEs.contributors.join("; "),
    });
  }
  if (treeInc > 0) {
    breakdown.push({
      label: "Passive Tree % Increased ES (Spec:EnergyShieldInc)",
      value: `+${Math.round(treeInc)}%`,
      kind: "increased",
    });
  }
  if (globalIncEs.total > 0) {
    breakdown.push({
      label: "Item / Amulet / Jewel % Increased ES (incl. local lines)",
      value: `+${globalIncEs.total}%`,
      kind: "increased",
      note: globalIncEs.contributors.join("; "),
    });
  }
  if (esRegen > 0) {
    breakdown.push({
      label: "Energy Shield Regen Recovery",
      value: `${Math.round(esRegen * 10) / 10}/s`,
      kind: "more",
      note: "PoE2 base ES recharge is 12.5%/s after a 4s delay.",
    });
  }
  breakdown.push({
    label: "Final Maximum Energy Shield",
    value: es,
    kind: "final",
    note: "In PoE2, Intelligence grants +2 Mana per point (not % ES), and Chaos hits deal 2x damage to ES.",
  });

  return {
    stat: "energy_shield",
    resolved_value: es,
    unit: "ES",
    breakdown,
    formula_summary: `Maximum Energy Shield = ${es.toLocaleString()} (local armour ES sum ${localArmourEs.total.toLocaleString()}, tree Spec:EnergyShieldInc +${Math.round(treeInc)}%).`,
  };
}

function explainEvasion(
  build: ParsedPobBuild,
  stats: Record<string, number>,
): Omit<ExplainCalcResult, "source" | "warnings"> {
  const evasion = Math.round(pickStat(stats, "Evasion"));
  const treeInc = pickStat(stats, "Spec:EvasionInc");
  const evadeChance = pickStat(stats, "EvadeChance");
  const deflection = pickStat(stats, "DeflectionRating");
  const deflectChance = pickStat(stats, "DeflectChance");
  const localEv = sumLocalItemHeaderDefence(build, "Evasion");

  const breakdown: CalcBreakdownStep[] = [];
  if (localEv.total > 0) {
    breakdown.push({
      label: "Local Armour Base Evasion Sum",
      value: localEv.total,
      kind: "base",
      note: localEv.contributors.join("; "),
    });
  }
  if (treeInc > 0) {
    breakdown.push({
      label: "Passive Tree % Increased Evasion (Spec:EvasionInc)",
      value: `+${Math.round(treeInc)}%`,
      kind: "increased",
    });
  }
  if (evadeChance > 0) {
    breakdown.push({
      label: "Estimated Evade Chance",
      value: `${Math.round(evadeChance)}%`,
      kind: "multiplier",
    });
  }
  if (deflection > 0 || deflectChance > 0) {
    breakdown.push({
      label: "Deflection Rating / Chance",
      value: `${Math.round(deflection).toLocaleString()} (${Math.round(deflectChance)}%)`,
      kind: "more",
      note: "PoE2 Deflection rolls independently of Evasion and cuts hit damage by 40%.",
    });
  }
  breakdown.push({ label: "Final Evasion Rating", value: evasion, kind: "final" });

  return {
    stat: "evasion",
    resolved_value: evasion,
    unit: "Evasion Rating",
    breakdown,
    formula_summary: `Evasion = ${evasion.toLocaleString()} (${Math.round(evadeChance)}% Evade Chance; local gear Evasion sum ${localEv.total.toLocaleString()}, tree Spec:EvasionInc +${Math.round(treeInc)}%).`,
  };
}

function explainArmour(
  build: ParsedPobBuild,
  stats: Record<string, number>,
): Omit<ExplainCalcResult, "source" | "warnings"> {
  const armour = Math.round(pickStat(stats, "Armour"));
  const treeInc = pickStat(stats, "Spec:ArmourInc");
  const pdr = pickStat(stats, "PhysicalDamageReduction");
  const block = pickPositiveStat(stats, "EffectiveBlockChance", "BlockChance");
  const localAr = sumLocalItemHeaderDefence(build, "Armour");

  const breakdown: CalcBreakdownStep[] = [];
  if (localAr.total > 0) {
    breakdown.push({
      label: "Local Gear Base Armour Sum",
      value: localAr.total,
      kind: "base",
      note: localAr.contributors.join("; "),
    });
  }
  if (treeInc > 0) {
    breakdown.push({
      label: "Passive Tree % Increased Armour (Spec:ArmourInc)",
      value: `+${Math.round(treeInc)}%`,
      kind: "increased",
    });
  }
  if (pdr > 0) {
    breakdown.push({
      label: "Estimated Physical Damage Reduction",
      value: `${Math.round(pdr)}%`,
      kind: "multiplier",
    });
  }
  if (block > 0) {
    breakdown.push({
      label: "Effective Block Chance",
      value: `${Math.round(block)}%`,
      kind: "multiplier",
      note: "PoE2 default Block cap is 50%.",
    });
  }
  breakdown.push({ label: "Final Armour", value: armour, kind: "final" });

  return {
    stat: "armour",
    resolved_value: armour,
    unit: "Armour",
    breakdown,
    formula_summary: `Armour = ${armour.toLocaleString()} (${Math.round(pdr)}% estimated PDR; local gear Armour sum ${localAr.total.toLocaleString()}, tree Spec:ArmourInc +${Math.round(treeInc)}%).`,
  };
}

function explainEhp(
  build: ParsedPobBuild,
  stats: Record<string, number>,
): Omit<ExplainCalcResult, "source" | "warnings"> {
  const ehp = Math.round(pickPositiveStat(stats, "TotalEHP", "EHP"));
  const life = Math.round(pickPositiveStat(stats, "Life"));
  const es = Math.round(pickPositiveStat(stats, "EnergyShield", "Spec:EnergyShield"));
  const evade = pickStat(stats, "EvadeChance");
  const deflect = pickStat(stats, "DeflectChance");
  const block = pickPositiveStat(stats, "EffectiveBlockChance", "BlockChance");
  const physMax = Math.round(pickStat(stats, "PhysicalMaximumHitTaken"));

  const breakdown: CalcBreakdownStep[] = [
    { label: "Life + Energy Shield Pool", value: life + es, kind: "base", note: `Life ${life} + ES ${es}` },
  ];
  if (physMax > 0) {
    breakdown.push({ label: "Physical Maximum Hit Taken", value: physMax, kind: "multiplier" });
  }
  if (evade > 0) {
    breakdown.push({ label: "Evade Chance", value: `${Math.round(evade)}%`, kind: "multiplier" });
  }
  if (deflect > 0) {
    breakdown.push({ label: "Deflect Chance", value: `${Math.round(deflect)}%`, kind: "multiplier" });
  }
  if (block > 0) {
    breakdown.push({ label: "Block Chance", value: `${Math.round(block)}%`, kind: "multiplier" });
  }
  if (build.config.DisableEHPGainOnBlock === true) {
    breakdown.push({
      label: "Config: DisableEHPGainOnBlock",
      value: "true",
      kind: "multiplier",
      note: "PoB excludes Block avoidance from TotalEHP.",
    });
  }
  breakdown.push({ label: "Final TotalEHP", value: ehp, kind: "final" });

  return {
    stat: "ehp",
    resolved_value: ehp,
    unit: "EHP",
    breakdown,
    formula_summary: `TotalEHP = ${ehp.toLocaleString()} (Life ${life.toLocaleString()} + ES ${es.toLocaleString()}, Phys max hit ${physMax.toLocaleString()}, Evade ${Math.round(evade)}%, Deflect ${Math.round(deflect)}%).`,
  };
}

function explainResistance(
  build: ParsedPobBuild,
  stats: Record<string, number>,
  statKey: "fire_res" | "cold_res" | "lightning_res" | "chaos_res",
  warnings: string[],
): Omit<ExplainCalcResult, "source" | "warnings"> {
  const elemMap = {
    fire_res: { label: "Fire", stat: "FireResist", over: "FireResistOverCap", total: "FireResistTotal", maxHit: "FireMaximumHitTaken" },
    cold_res: { label: "Cold", stat: "ColdResist", over: "ColdResistOverCap", total: "ColdResistTotal", maxHit: "ColdMaximumHitTaken" },
    lightning_res: { label: "Lightning", stat: "LightningResist", over: "LightningResistOverCap", total: "LightningResistTotal", maxHit: "LightningMaximumHitTaken" },
    chaos_res: { label: "Chaos", stat: "ChaosResist", over: "ChaosResistOverCap", total: "ChaosResistTotal", maxHit: "ChaosMaximumHitTaken" },
  }[statKey];

  const capped = Math.round(pickStat(stats, elemMap.stat));
  const overcap = Math.round(Math.max(0, pickStat(stats, elemMap.over)));
  const totalRaw = stats[elemMap.total];
  const uncapped = totalRaw !== undefined && Number.isFinite(totalRaw) ? Math.round(totalRaw) : capped + overcap;
  const maxHit = Math.round(pickStat(stats, elemMap.maxHit));

  const specificResistRe = new RegExp(`\\+(\\d+)%\\s+to\\s+${elemMap.label}\\s+Resistance`, "i");
  const specificGear = { total: 0, contributors: [] as string[] };
  const allEleGear = { total: 0, contributors: [] as string[] };
  const activeItems = getActiveItems(build);
  const pickElemSpecific = (fp: ReturnType<typeof extractSlotStatFootprint>): number => {
    if (statKey === "fire_res") return fp.fireRes - fp.allEleRes;
    if (statKey === "cold_res") return fp.coldRes - fp.allEleRes;
    if (statKey === "lightning_res") return fp.lightningRes - fp.allEleRes;
    return fp.chaosRes;
  };
  for (const item of activeItems) {
    const fp = extractSlotStatFootprint(getEffectiveItemMods(item, activeItems));
    const spec = pickElemSpecific(fp);
    if (spec !== 0) {
      specificGear.total += spec;
      specificGear.contributors.push(`${item.slot} (${item.name}): ${spec > 0 ? "+" : ""}${spec}`);
    }
    if (statKey !== "chaos_res" && fp.allEleRes !== 0) {
      allEleGear.total += fp.allEleRes;
      allEleGear.contributors.push(`${item.slot} (${item.name}): ${fp.allEleRes > 0 ? "+" : ""}${fp.allEleRes}`);
    }
  }
  for (const j of build.jewels ?? []) {
    const fp = extractSlotStatFootprint([...j.implicits, ...j.explicits]);
    const spec = pickElemSpecific(fp);
    if (spec !== 0) {
      specificGear.total += spec;
      specificGear.contributors.push(`Jewel #${j.nodeId} (${j.name}): ${spec > 0 ? "+" : ""}${spec}`);
    }
    if (statKey !== "chaos_res" && fp.allEleRes !== 0) {
      allEleGear.total += fp.allEleRes;
      allEleGear.contributors.push(`Jewel #${j.nodeId} (${j.name}): ${fp.allEleRes > 0 ? "+" : ""}${fp.allEleRes}`);
    }
  }

  let questBonus = 0;
  const questNotes: string[] = [];
  const questsAssumedCompleted = Boolean(
    build.questRewardNote && /assumed completed/i.test(build.questRewardNote),
  );
  if (statKey !== "chaos_res") {
    const questsPack = loadQuestsPack10();
    for (const q of questsPack.quests) {
      if (!q.configKey || !q.stat) continue;
      const m = q.stat.match(specificResistRe);
      if (m) {
        const val = Number(m[1]);
        const cfgVal = build.questConfig?.[q.configKey];
        if (cfgVal !== false || questsAssumedCompleted) {
          questBonus += val;
          questNotes.push(`${q.description} (+${val}%)`);
        }
      }
    }
  }

  const breakdown: CalcBreakdownStep[] = [];
  if (specificGear.total !== 0) {
    breakdown.push({
      label: `Gear & Jewel ${specificGear.total > 0 ? "+" : ""}${elemMap.label} Resistance`,
      value: `${specificGear.total > 0 ? "+" : ""}${specificGear.total}%`,
      kind: specificGear.total < 0 ? "penalty" : "flat",
      note: specificGear.contributors.join("; "),
    });
  }
  if (allEleGear.total !== 0) {
    breakdown.push({
      label: "Gear & Jewel +All Elemental Resistances",
      value: `${allEleGear.total > 0 ? "+" : ""}${allEleGear.total}%`,
      kind: allEleGear.total < 0 ? "penalty" : "flat",
      note: allEleGear.contributors.join("; "),
    });
  }
  if (questBonus > 0) {
    breakdown.push({
      label: "Campaign Quest Rewards",
      value: `+${questBonus}%`,
      kind: "flat",
      note: questNotes.join(", "),
    });
  }
  if (overcap > 0) {
    breakdown.push({
      label: "Resistance Overcap",
      value: `+${overcap}%`,
      kind: "more",
      note: `Uncapped total ~${uncapped}%`,
    });
  }
  if (statKey === "chaos_res" && capped >= 100) {
    breakdown.push({
      label: "Chaos Inoculation Immunity",
      value: "100%",
      kind: "more",
      note: "Grants full immunity to Chaos damage and Bleeding.",
    });
  }
  if (maxHit > 0) {
    breakdown.push({
      label: `${elemMap.label} Maximum Hit Taken`,
      value: maxHit,
      kind: "multiplier",
    });
  }
  breakdown.push({
    label: `Final ${elemMap.label} Resistance`,
    value: `${capped}%`,
    kind: "final",
  });

  if (build.questRewardNote) {
    warnings.push(build.questRewardNote);
  }
  if (capped < 75 && statKey !== "chaos_res") {
    warnings.push(`${elemMap.label} Resistance is ${capped}% (${75 - capped}% below the 75% cap).`);
  }

  return {
    stat: statKey,
    resolved_value: capped,
    unit: "%",
    breakdown,
    formula_summary: `${elemMap.label} Resistance = ${capped}% (uncapped ${uncapped}%, gear specific ${specificGear.total >= 0 ? "+" : ""}${specificGear.total}%${allEleGear.total ? `, all-ele ${allEleGear.total >= 0 ? "+" : ""}${allEleGear.total}%` : ""}${questBonus ? `, quests +${questBonus}%` : ""}).`,
  };
}

function explainSpirit(
  build: ParsedPobBuild,
  stats: Record<string, number>,
  warnings: string[],
): Omit<ExplainCalcResult, "source" | "warnings"> {
  const spirit = Math.round(pickPositiveStat(stats, "Spirit", "MaximumSpirit"));
  const unreserved =
    typeof stats.SpiritUnreserved === "number" && Number.isFinite(stats.SpiritUnreserved)
      ? Math.round(stats.SpiritUnreserved)
      : undefined;
  const gearSpirit = sumGearRegex(build, /\+(\d+)\s+to\s+Spirit/i, true);

  let questSpirit = 0;
  const questsAssumedCompleted = Boolean(
    build.questRewardNote && /assumed completed/i.test(build.questRewardNote),
  );
  for (const q of loadQuestsPack10().quests) {
    if (!q.configKey || !q.stat) continue;
    const m = q.stat.match(/\+(\d+)\s+to\s+Spirit/i);
    if (m && (build.questConfig?.[q.configKey] !== false || questsAssumedCompleted)) {
      questSpirit += Number(m[1]);
    }
  }

  const breakdown: CalcBreakdownStep[] = [];
  if (questSpirit > 0) {
    breakdown.push({
      label: "Campaign Spirit Quests (King In The Mists, Ignagduk, Lythara)",
      value: `+${questSpirit}`,
      kind: "base",
    });
  }
  if (gearSpirit.total > 0) {
    breakdown.push({
      label: "Equipped Gear / Jewel Spirit",
      value: `+${gearSpirit.total}`,
      kind: "flat",
      note: gearSpirit.contributors.join("; "),
    });
  }
  if (unreserved !== undefined) {
    const reserved = spirit - unreserved;
    breakdown.push({
      label: "Reserved by Persistent Buffs / Minions",
      value: -reserved,
      kind: unreserved < 0 ? "penalty" : "multiplier",
      note: `Unreserved Spirit: ${unreserved}`,
    });
    if (unreserved < 0) {
      warnings.push(`Spirit is over-reserved (SpiritUnreserved = ${unreserved}).`);
    }
  }
  if (build.questRewardNote) warnings.push(build.questRewardNote);

  breakdown.push({ label: "Final Maximum Spirit", value: spirit, kind: "final" });

  return {
    stat: "spirit",
    resolved_value: spirit,
    unit: "Spirit",
    breakdown,
    formula_summary: `Maximum Spirit = ${spirit} (quests +${questSpirit}, gear +${gearSpirit.total}${unreserved !== undefined ? `, unreserved ${unreserved}` : ""}).`,
  };
}

function explainCritChance(
  build: ParsedPobBuild,
  stats: Record<string, number>,
): Omit<ExplainCalcResult, "source" | "warnings"> {
  const crit = Math.round(pickStat(stats, "CritChance", "PreEffectiveCritChance") * 100) / 100;
  const preEff = Math.round(pickStat(stats, "PreEffectiveCritChance") * 100) / 100;
  const hitChance = Math.round(pickStat(stats, "HitChance") * 10) / 10;
  const critMult = Math.round(pickStat(stats, "CritMultiplier") * 100);
  const gearCrit = sumGearRegex(build, /(\d+(?:\.\d+)?)%\s+increased\s+Critical\s+Hit\s+Chance/i, true);

  const breakdown: CalcBreakdownStep[] = [];
  if (preEff > 0) {
    breakdown.push({ label: "Pre-Accuracy Crit Chance", value: `${preEff}%`, kind: "base" });
  }
  if (gearCrit.total > 0) {
    breakdown.push({
      label: "Gear Increased Crit Chance Lines",
      value: `+${gearCrit.total}%`,
      kind: "increased",
      note: gearCrit.contributors.join("; "),
    });
  }
  if (hitChance > 0 && hitChance < 100) {
    breakdown.push({
      label: "Accuracy / Hit Chance Scaling",
      value: `${hitChance}%`,
      kind: "multiplier",
    });
  }
  if (critMult > 0) {
    breakdown.push({
      label: "Critical Damage Multiplier",
      value: `${critMult}%`,
      kind: "more",
    });
  }
  breakdown.push({ label: "Final Effective Crit Chance", value: `${crit}%`, kind: "final" });

  return {
    stat: "crit_chance",
    resolved_value: crit,
    unit: "%",
    breakdown,
    formula_summary: `Effective Critical Hit Chance = ${crit}% (Crit Multiplier ${critMult}%, Hit Chance ${hitChance}%).`,
  };
}

function explainMoveSpeed(
  build: ParsedPobBuild,
  stats: Record<string, number>,
): Omit<ExplainCalcResult, "source" | "warnings"> {
  const rawMod = pickPositiveStat(stats, "EffectiveMovementSpeedMod", "MovementSpeedMod") || 1;
  const pct = Math.round(rawMod * 1000) / 10;
  const whileUsing = pickStat(stats, "MovementSpeedWhileUsingSkill");
  const gearMs = sumGearRegex(build, /(\d+(?:\.\d+)?)%\s+increased\s+Movement\s+Speed/i, true);

  const breakdown: CalcBreakdownStep[] = [
    { label: "Base Character Movement Speed", value: "100%", kind: "base" },
  ];
  if (gearMs.total > 0) {
    breakdown.push({
      label: "Gear / Rune / Jewel Increased Movement Speed",
      value: `+${gearMs.total}%`,
      kind: "increased",
      note: gearMs.contributors.join("; "),
    });
  }
  if (whileUsing > 0) {
    breakdown.push({
      label: "Movement Speed While Using Main Skill",
      value: `${Math.round(whileUsing * 1000) / 10}%`,
      kind: "multiplier",
    });
  }
  breakdown.push({ label: "Final Effective Movement Speed", value: `${pct}%`, kind: "final" });

  return {
    stat: "move_speed",
    resolved_value: pct,
    unit: "%",
    breakdown,
    formula_summary: `Effective Movement Speed = ${pct}% (${pct >= 100 ? `+${Math.round((pct - 100) * 10) / 10}%` : `${Math.round((pct - 100) * 10) / 10}%`} net; parsed gear/rune MS +${gearMs.total}%).`,
  };
}

/**
 * Explains how a core PoB2 stat is composed using authoritative `<PlayerStat>` values (or an
 * attached LuaJIT `pob_engine` snapshot) plus parsed gear, rune, jewel, and quest contributions.
 */
export function explainBuildCalc(
  build: ParsedPobBuild,
  stat: string,
  opts: ExplainBuildCalcOptions = {},
): ExplainCalcResult {
  const { stats, source } = mergeStats(build.stats, opts.engine);
  const warnings: string[] = [...(opts.engine?.warnings ?? [])];

  if (source === "pob_xml_stats") {
    warnings.push(
      "No active LuaJIT PoB calculation engine attached; values come from exported PoB XML <PlayerStat> totals. Set EXILE_MCP_POB_SRC and LUAJIT (or POB_ENGINE_URL) and pass an engine snapshot for full per-mod provenance.",
    );
  }

  const canonical = normalizeStatName(stat);
  if (!canonical) {
    const rawVal = stats[stat];
    if (typeof rawVal === "number" && Number.isFinite(rawVal)) {
      return {
        stat,
        resolved_value: rawVal,
        unit: "raw",
        source,
        breakdown: [{ label: `PoB Stat (${stat})`, value: rawVal, kind: "final" }],
        formula_summary: `Direct PoB stat ${stat} = ${rawVal}.`,
        warnings,
      };
    }
    warnings.push(
      `Unsupported stat "${stat}". Supported stats: dps, life, energy_shield (es), evasion, armour, ehp, fire_res, cold_res, lightning_res, chaos_res, spirit, crit_chance, move_speed.`,
    );
    return {
      stat,
      resolved_value: 0,
      unit: "unknown",
      source,
      breakdown: [],
      formula_summary: `No PoB stat found for "${stat}".`,
      warnings,
    };
  }

  let body: Omit<ExplainCalcResult, "source" | "warnings">;
  switch (canonical) {
    case "dps":
      body = explainDps(build, stats, warnings);
      break;
    case "life":
      body = explainLife(build, stats);
      break;
    case "energy_shield":
      body = explainEnergyShield(build, stats, warnings);
      break;
    case "evasion":
      body = explainEvasion(build, stats);
      break;
    case "armour":
      body = explainArmour(build, stats);
      break;
    case "ehp":
      body = explainEhp(build, stats);
      break;
    case "fire_res":
    case "cold_res":
    case "lightning_res":
    case "chaos_res":
      body = explainResistance(build, stats, canonical, warnings);
      break;
    case "spirit":
      body = explainSpirit(build, stats, warnings);
      break;
    case "crit_chance":
      body = explainCritChance(build, stats);
      break;
    case "move_speed":
      body = explainMoveSpeed(build, stats);
      break;
  }

  return {
    ...body,
    source,
    warnings,
  };
}
