import type { ParsedPobBuild } from "./parser.js";

export interface PobAuditResult {
  build: { className: string; ascendancy: string; level: number; mainSkill: string | null };
  stats: {
    dps: number;
    dewatered_dps: number;
    ehp: number;
    life: number;
    es: number;
    spirit: number;
    fire_res: number;
    cold_res: number;
    lightning_res: number;
    chaos_res: number;
    block_chance: number;
  };
  inflation_flags: Array<{ flag: string; severity: "high" | "medium"; reason: string; dps_discount_pct: number }>;
  bottlenecks: Array<{ rank: number; category: "defence" | "offence" | "sustain" | "utility"; issue: string; fix: string; impact: string }>;
  verdict: string;
}

export interface PobCompareResult {
  build_a: { ascendancy: string; level: number; mainSkill: string | null; dps: number; ehp: number; life: number; es: number };
  build_b: { ascendancy: string; level: number; mainSkill: string | null; dps: number; ehp: number; life: number; es: number };
  deltas: {
    dps_pct: number | null;
    ehp_pct: number | null;
    life_diff: number;
    es_diff: number;
    passive_diff_count: number;
    estimated_gold_respec: number;
  };
  slot_diffs: Array<{ slot: string; build_a: string; build_b: string }>;
  summary: string;
}

const stat = (s: Record<string, number>, ...keys: string[]): number => {
  for (const k of keys) {
    if (typeof s[k] === "number" && Number.isFinite(s[k])) return s[k]!;
  }
  return 0;
};

/** Picks the first strictly positive stat value (so FullDPS="0" never masks real CombinedDPS/TotalDPS). */
const posStat = (s: Record<string, number>, ...keys: string[]): number => {
  for (const k of keys) {
    if (typeof s[k] === "number" && Number.isFinite(s[k]) && s[k]! > 0) return s[k]!;
  }
  return stat(s, ...keys);
};

/**
 * Pinnacle Boss Dewatering Audit: identifies inflated PoB-warrior config checkboxes,
 * discounts unrealistic DPS, checks PoE2 1.0 defensive thresholds (75% ele, 50% block cap,
 * Chaos 2x ES damage), and surfaces top-5 actionable upgrade bottlenecks.
 */
export function auditPobBuild(build: ParsedPobBuild): PobAuditResult {
  const s = build.stats;
  const c = build.config;

  const dps = posStat(
    s,
    "FullDPS",
    "CombinedDPS",
    "TotalDPS",
    "WithIgniteDPS",
    "WithPoisonDPS",
    "WithBleedDPS",
    "TotalDotDPS",
    "FullDotDPS",
    "MinionTotalDPS",
    "MinionCombinedDPS",
    "AverageDamage",
  );
  const ehp = posStat(s, "TotalEHP", "EHP");
  const life = posStat(s, "Life");
  const es = posStat(s, "EnergyShield", "Spec:EnergyShield");
  const spirit = posStat(s, "Spirit", "MaximumSpirit");
  const fireRes = stat(s, "FireResist");
  const coldRes = stat(s, "ColdResist");
  const lightRes = stat(s, "LightningResist");
  const chaosRes = stat(s, "ChaosResist");
  const block = posStat(s, "EffectiveBlockChance", "BlockChance");

  const inflation_flags: PobAuditResult["inflation_flags"] = [];
  let mult = 1;

  if (!c.enemyIsBoss || c.enemyIsBoss === "None") {
    inflation_flags.push({ flag: "boss_not_set", severity: "high", reason: "Target enemy is not set to Pinnacle Boss (missing boss resistances & higher armour/ailment thresholds).", dps_discount_pct: 25 });
    mult *= 0.75;
  }
  if (c.conditionEnemyShocked === true && (Number(c.conditionShockEffect ?? 20) > 25)) {
    inflation_flags.push({ flag: "inflated_shock", severity: "medium", reason: `Shock effect set to ${c.conditionShockEffect}% (PoE2 base Shock is 20%).`, dps_discount_pct: 12 });
    mult *= 0.88;
  }
  if (c.usePowerCharges === true && c.useFrenzyCharges === true && c.useEnduranceCharges === true) {
    inflation_flags.push({ flag: "all_charges_up", severity: "medium", reason: "All 3 charge types enabled simultaneously — verify single-target boss generation.", dps_discount_pct: 10 });
    mult *= 0.9;
  }
  if (c.conditionFullLife === true && c.conditionLowLife === true) {
    inflation_flags.push({ flag: "contradictory_life_state", severity: "high", reason: "Both Full Life and Low Life checked at once.", dps_discount_pct: 15 });
    mult *= 0.85;
  }

  const dewatered_dps = Math.round(dps * mult);
  const bottlenecks: PobAuditResult["bottlenecks"] = [];

  const eleGaps: string[] = [];
  if (fireRes < 75) eleGaps.push(`Fire ${fireRes}% (-${75 - fireRes}%)`);
  if (coldRes < 75) eleGaps.push(`Cold ${coldRes}% (-${75 - coldRes}%)`);
  if (lightRes < 75) eleGaps.push(`Lightning ${lightRes}% (-${75 - lightRes}%)`);
  if (eleGaps.length) {
    bottlenecks.push({
      rank: bottlenecks.length + 1,
      category: "defence",
      issue: `Uncapped Elemental Resistances: ${eleGaps.join(", ")}`,
      fix: "Socket Desert/Glacial/Storm Runes or upgrade Ring/Boots suffixes to hit 75% cap immediately.",
      impact: "Every 1% missing below 75% increases elemental damage taken by ~4%.",
    });
  }

  const isCI = life === 1 && es > 500;
  if (!isCI && chaosRes < 50) {
    bottlenecks.push({
      rank: bottlenecks.length + 1,
      category: "defence",
      issue: `Low Chaos Resistance (${chaosRes}%)${es > 500 ? " with Energy Shield (Chaos deals 2x damage to ES in PoE2!)" : ""}`,
      fix: "Add Amethyst Ring / Chaos Res suffixes or Soul Core of Tacati to push Chaos Res toward 75%.",
      impact: "Prevents one-shots from Pinnacle Chaos hits and double-ES shred.",
    });
  }

  if (!isCI && life + es < 3500 && build.level >= 75) {
    bottlenecks.push({
      rank: bottlenecks.length + 1,
      category: "defence",
      issue: `Thin effective hit pool (Life ${Math.round(life)} + ES ${Math.round(es)} = ${Math.round(life + es)})`,
      fix: "Upgrade Body Armour / Helmet flat Life or ES bases (+20% multiplicative Quality!) and check Iron/Body Runes.",
      impact: "Raises one-shot threshold in T15+ Waystones and Pinnacle encounters.",
    });
  }

  if (block >= 50 && block < 52) {
    bottlenecks.push({
      rank: bottlenecks.length + 1,
      category: "defence",
      issue: `Block Chance (${block}%) is at PoE2's 50% default cap`,
      fix: "Trim excess over-capped Block passives unless investing in +max Block modifiers.",
      impact: "Frees passive points for DPS or EHP.",
    });
  }

  const mainGroup = build.skillGroups.find((g) => g.enabled && g.gems.some((gm) => gm.name === build.mainSkill));
  const supportCount = mainGroup ? mainGroup.gems.filter((g) => g.enabled && g.isSupport).length : 0;
  if (mainGroup && supportCount < 5 && build.level >= 80) {
    bottlenecks.push({
      rank: bottlenecks.length + 1,
      category: "offence",
      issue: `Main skill (${build.mainSkill}) only has ${supportCount} active support gems`,
      fix: "Upgrade to a 5-support (6-link) setup with Greater/Perfect Jeweller's Orb and sweep Tier 1–5 + Lineage supports.",
      impact: "+25% to +40% More DPS from a 5th optimal support gem.",
    });
  }

  if (spirit > 0 && spirit < 100 && build.level >= 70) {
    bottlenecks.push({
      rank: bottlenecks.length + 1,
      category: "utility",
      issue: `Low Spirit pool (${spirit}) limiting persistent buffs/auras`,
      fix: "Roll +Spirit on Amulet or Body Armour (or Sceptre) to hit the next 30/60 Spirit reservation breakpoint.",
      impact: "Unlocks an extra Herald, Blink, or Cast-on-Crit/Shock trigger.",
    });
  }

  const verdict = bottlenecks.length === 0
    ? `Solid Pinnacle-ready baseline (${dewatered_dps.toLocaleString()} realistic DPS, ${Math.round(ehp).toLocaleString()} EHP).`
    : `Found ${bottlenecks.length} priority bottleneck(s) and ${inflation_flags.length} config inflation flag(s); realistic Pinnacle DPS is ~${dewatered_dps.toLocaleString()}.`;

  return {
    build: { className: build.className, ascendancy: build.ascendancy, level: build.level, mainSkill: build.mainSkill },
    stats: {
      dps: Math.round(dps),
      dewatered_dps,
      ehp: Math.round(ehp),
      life: Math.round(life),
      es: Math.round(es),
      spirit: Math.round(spirit),
      fire_res: Math.round(fireRes),
      cold_res: Math.round(coldRes),
      lightning_res: Math.round(lightRes),
      chaos_res: Math.round(chaosRes),
      block_chance: Math.round(block),
    },
    inflation_flags,
    bottlenecks: bottlenecks.slice(0, 5),
    verdict,
  };
}

/**
 * Side-by-side PoB2 build comparison across DPS, EHP, Life/ES, gear slots, and passive respec Gold cost.
 */
export function comparePobBuilds(a: ParsedPobBuild, b: ParsedPobBuild): PobCompareResult {
  const dpsA = stat(a.stats, "FullDPS", "CombinedDPS", "TotalDPS");
  const dpsB = stat(b.stats, "FullDPS", "CombinedDPS", "TotalDPS");
  const ehpA = stat(a.stats, "TotalEHP", "EHP");
  const ehpB = stat(b.stats, "TotalEHP", "EHP");
  const lifeA = stat(a.stats, "Life");
  const lifeB = stat(b.stats, "Life");
  const esA = stat(a.stats, "EnergyShield");
  const esB = stat(b.stats, "EnergyShield");

  const setA = new Set(a.passiveNodeIds);
  const setB = new Set(b.passiveNodeIds);
  let diffNodes = 0;
  for (const n of setA) if (!setB.has(n)) diffNodes++;
  for (const n of setB) if (!setA.has(n)) diffNodes++;
  const respecNodes = Math.ceil(diffNodes / 2);
  // PoE2 Gold respec scales steeply with character level (~4,000–6,000 gold/node at lv90)
  const goldPerNode = Math.max(150, Math.round(Math.pow(Math.max(1, a.level), 1.85) * 1.1));
  const estimated_gold_respec = respecNodes * goldPerNode;

  const slotMapA = new Map(a.items.map((i) => [i.slot, `${i.name} (${i.base})`]));
  const slotMapB = new Map(b.items.map((i) => [i.slot, `${i.name} (${i.base})`]));
  const allSlots = [...new Set([...slotMapA.keys(), ...slotMapB.keys()])];
  const slot_diffs = allSlots
    .filter((slot) => slotMapA.get(slot) !== slotMapB.get(slot))
    .map((slot) => ({ slot, build_a: slotMapA.get(slot) ?? "—", build_b: slotMapB.get(slot) ?? "—" }));

  const pct = (from: number, to: number) => (from > 0 ? Math.round(((to - from) / from) * 1000) / 10 : null);
  const dps_pct = pct(dpsA, dpsB);
  const ehp_pct = pct(ehpA, ehpB);

  return {
    build_a: { ascendancy: a.ascendancy, level: a.level, mainSkill: a.mainSkill, dps: Math.round(dpsA), ehp: Math.round(ehpA), life: Math.round(lifeA), es: Math.round(esA) },
    build_b: { ascendancy: b.ascendancy, level: b.level, mainSkill: b.mainSkill, dps: Math.round(dpsB), ehp: Math.round(ehpB), life: Math.round(lifeB), es: Math.round(esB) },
    deltas: {
      dps_pct,
      ehp_pct,
      life_diff: Math.round(lifeB - lifeA),
      es_diff: Math.round(esB - esA),
      passive_diff_count: respecNodes,
      estimated_gold_respec,
    },
    slot_diffs,
    summary: `Build B vs A: DPS ${dps_pct !== null ? `${dps_pct >= 0 ? "+" : ""}${dps_pct}%` : "n/a"}, EHP ${ehp_pct !== null ? `${ehp_pct >= 0 ? "+" : ""}${ehp_pct}%` : "n/a"}, ${slot_diffs.length} gear diff(s), ~${respecNodes} passive swaps (~${estimated_gold_respec.toLocaleString()} Gold).`,
  };
}
