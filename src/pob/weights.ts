import { loadSkillScalingPack10 } from "../data/gamedata.js";
import {
  list,
  pctChange,
  resolveEngine,
  runBatchedItemPerturbations,
  runWhatIf,
} from "./engine.js";
import { decodePobCodeToXml, parsePobBuild, pickStat, type ParsedPobBuild, type PobItemSlot } from "./parser.js";

export interface StatPerturbationSpec {
  id: string;
  label: string;
  category: "offence" | "defence" | "attribute" | "skill_level";
  modLine: string;
  unitAmount: number;
  unitLabel: string;
  trade2StatId?: string;
  trade2Label?: string;
}

export interface PerturbationStats {
  dps: number;
  ehp: number;
  physMaxHit?: number;
  eleMaxHit?: number;
  chaosMaxHit?: number;
  averageDamage?: number;
  totalDotDps?: number;
}

export type StatWeightObjective = "combined_dps" | "average_hit" | "dot_dps";

export interface StatWeightEntry {
  id: string;
  label: string;
  category: "offence" | "defence" | "attribute" | "skill_level";
  probe_mod: string;
  unit_amount: number;
  unit_label: string;
  delta_dps: number;
  delta_dps_pct: number;
  delta_avg_hit?: number;
  delta_avg_hit_pct?: number;
  delta_ehp: number;
  delta_ehp_pct: number;
  delta_phys_max_hit_pct?: number;
  dps_pct_per_unit: number;
  ehp_pct_per_unit: number;
  normalized_dps_weight: number;
  normalized_ehp_weight: number;
  combined_score: number;
  trade2_stat?: string;
}

export interface Trade2WeightedStat {
  stat: string;
  weight: number;
  label: string;
}

export type StatWeightsResult =
  | {
      method: "pob_engine";
      main_skill: string | null;
      primary_metric: StatWeightObjective;
      cadence_note: string;
      baseline: {
        dps: number;
        ehp: number;
        physMaxHit: number;
        eleMaxHit: number;
        chaosMaxHit: number;
        averageDamage?: number;
        totalDotDps?: number;
      };
      weights: StatWeightEntry[];
      top_dps_vectors: StatWeightEntry[];
      top_avg_hit_vectors: StatWeightEntry[];
      top_ehp_vectors: StatWeightEntry[];
      trade2_weighted_stats: Trade2WeightedStat[];
      elapsed_ms: number;
    }
  | {
      method: "unavailable";
      error: string;
    };

export interface ComputeStatWeightsOptions {
  /** Engine environment override (tests). */
  env?: Record<string, string | undefined>;
  /** Default true: treat unticked endgame campaign quest rewards as completed. */
  assumeQuestRewards?: boolean;
  /** Optional fetch implementation for HTTP engine mode. */
  fetchImpl?: typeof fetch;
  /** Relative EHP vs DPS weight for combined ranking and Trade2 weighted stats (default 0.5). */
  ehpWeight?: number;
  /** Optimization objective (default "auto", which selects average_hit for burst/retaliation/cooldown skills). */
  objective?: "auto" | StatWeightObjective;
  /** Optional path to bundled data directory. */
  dataPath?: string;
  /** Optional perturbation runner callback (used by unit tests without LuaJIT). */
  runPerturbation?: (
    perturbations: readonly StatPerturbationSpec[],
    baselineXml: string,
  ) => Promise<{ baseline: PerturbationStats; results: Record<string, PerturbationStats> }>;
}

const BURST_SKILL_RE =
  /\b(?:eviscerate|hammer of the gods|perfect strike|seismic cry|infernal cry|ancestral cry|rallying cry|fortifying cry|plasma blast|supercharged slam|furious slam|rolling slam|sunder|crushing fist|vengeful cry|retaliation|counterattack|snipe|guillotine|greentusk|parry)\b/i;
const SPEED_PERTURBATION_IDS = new Set(["inc_attack_speed", "inc_cast_speed"]);
const SPEED_BURST_DISCOUNT = 0.25;

const TRAILING_ITEM_FLAGS = /^(?:corrupted|twice corrupted|mirrored|sanctified|split|unidentified|note:)/i;
const EMPTY_PROBE_BASES: Record<string, string> = {
  Amulet: "Gold Amulet",
  Belt: "Heavy Belt",
  "Ring 1": "Gold Ring",
  "Ring 2": "Gold Ring",
};

const round = (n: number, decimals = 2): number => {
  const f = 10 ** decimals;
  return Math.round(n * f) / f;
};

function resolveSkillOrientation(
  build: ParsedPobBuild,
  dataPath?: string,
): { isAttack: boolean; isSpell: boolean } {
  try {
    const pack = loadSkillScalingPack10(dataPath);
    const mainGroup =
      (build.mainSkillGroup != null ? build.skillGroups[build.mainSkillGroup] : undefined) ??
      build.skillGroups.find((g) => g.enabled && g.gems.some((gm) => gm.name === build.mainSkill));
    const activeGem =
      mainGroup?.gems.find((g) => g.enabled && !g.isSupport && g.name === build.mainSkill) ??
      mainGroup?.gems.find((g) => g.enabled && !g.isSupport);
    const skillName = activeGem?.name ?? build.mainSkill ?? "";
    const lower = skillName.toLowerCase();
    const entry =
      pack.skills[skillName] ??
      Object.values(pack.skills).find((s) => s.name.toLowerCase() === lower);
    if (entry) {
      return {
        isAttack: Boolean(entry.isAttack),
        isSpell: Boolean(entry.isSpell),
      };
    }
  } catch {
    // Fall back to neutral orientation if skill scaling pack is unavailable.
  }
  return { isAttack: true, isSpell: true };
}

export function buildStatPerturbationSpecs(
  orientation: { isAttack: boolean; isSpell: boolean } = { isAttack: true, isSpell: true },
): StatPerturbationSpec[] {
  const specs: StatPerturbationSpec[] = [];
  const includeAttack = orientation.isAttack || !orientation.isSpell;
  const includeSpell = orientation.isSpell || !orientation.isAttack;

  if (includeAttack) {
    specs.push(
      {
        id: "flat_phys_attack",
        label: "+10 Physical Damage to Attacks",
        category: "offence",
        modLine: "Adds 10 to 10 Physical Damage to Attacks",
        unitAmount: 10,
        unitLabel: "flat Phys (Attacks)",
        trade2StatId: "explicit.stat_3032590688",
        trade2Label: "Adds # to # Physical Damage to Attacks",
      },
      {
        id: "flat_fire_attack",
        label: "+10 Fire Damage to Attacks",
        category: "offence",
        modLine: "Adds 10 to 10 Fire damage to Attacks",
        unitAmount: 10,
        unitLabel: "flat Fire (Attacks)",
        trade2StatId: "explicit.stat_1573130764",
        trade2Label: "Adds # to # Fire damage to Attacks",
      },
      {
        id: "flat_cold_attack",
        label: "+10 Cold Damage to Attacks",
        category: "offence",
        modLine: "Adds 10 to 10 Cold damage to Attacks",
        unitAmount: 10,
        unitLabel: "flat Cold (Attacks)",
        trade2StatId: "explicit.stat_4067062424",
        trade2Label: "Adds # to # Cold damage to Attacks",
      },
      {
        id: "flat_lightning_attack",
        label: "+10 Lightning Damage to Attacks",
        category: "offence",
        modLine: "Adds 10 to 10 Lightning damage to Attacks",
        unitAmount: 10,
        unitLabel: "flat Lightning (Attacks)",
        trade2StatId: "explicit.stat_1754445556",
        trade2Label: "Adds # to # Lightning damage to Attacks",
      },
      {
        id: "flat_chaos_attack",
        label: "+10 Chaos Damage to Attacks",
        category: "offence",
        modLine: "Adds 10 to 10 Chaos Damage to Attacks",
        unitAmount: 10,
        unitLabel: "flat Chaos (Attacks)",
        trade2StatId: "explicit.stat_674553446",
        trade2Label: "Adds # to # Chaos Damage to Attacks",
      },
    );
  }

  if (includeSpell) {
    specs.push(
      {
        id: "flat_phys_spell",
        label: "+10 Physical Damage to Spells",
        category: "offence",
        modLine: "Adds 10 to 10 Physical Damage to Spells",
        unitAmount: 10,
        unitLabel: "flat Phys (Spells)",
      },
      {
        id: "flat_fire_spell",
        label: "+10 Fire Damage to Spells",
        category: "offence",
        modLine: "Adds 10 to 10 Fire Damage to Spells",
        unitAmount: 10,
        unitLabel: "flat Fire (Spells)",
      },
      {
        id: "flat_cold_spell",
        label: "+10 Cold Damage to Spells",
        category: "offence",
        modLine: "Adds 10 to 10 Cold Damage to Spells",
        unitAmount: 10,
        unitLabel: "flat Cold (Spells)",
      },
      {
        id: "flat_lightning_spell",
        label: "+10 Lightning Damage to Spells",
        category: "offence",
        modLine: "Adds 10 to 10 Lightning Damage to Spells",
        unitAmount: 10,
        unitLabel: "flat Lightning (Spells)",
      },
      {
        id: "flat_chaos_spell",
        label: "+10 Chaos Damage to Spells",
        category: "offence",
        modLine: "Adds 10 to 10 Chaos Damage to Spells",
        unitAmount: 10,
        unitLabel: "flat Chaos (Spells)",
      },
    );
  }

  specs.push(
    {
      id: "inc_damage",
      label: "+10% increased Damage",
      category: "offence",
      modLine: "10% increased Damage",
      unitAmount: 10,
      unitLabel: "% increased Damage",
      trade2StatId: orientation.isSpell && !orientation.isAttack ? "explicit.stat_2974417149" : "explicit.stat_2843214518",
      trade2Label: orientation.isSpell && !orientation.isAttack ? "#% increased Spell Damage" : "#% increased Attack Damage",
    },
    {
      id: "inc_attack_speed",
      label: "+10% increased Attack Speed",
      category: "offence",
      modLine: "10% increased Attack Speed",
      unitAmount: 10,
      unitLabel: "% Attack Speed",
      trade2StatId: "explicit.stat_681332047",
      trade2Label: "#% increased Attack Speed",
    },
    {
      id: "inc_cast_speed",
      label: "+10% increased Cast Speed",
      category: "offence",
      modLine: "10% increased Cast Speed",
      unitAmount: 10,
      unitLabel: "% Cast Speed",
      trade2StatId: "explicit.stat_2891184298",
      trade2Label: "#% increased Cast Speed",
    },
    {
      id: "inc_crit_chance",
      label: "+20% increased Critical Hit Chance",
      category: "offence",
      modLine: "20% increased Critical Hit Chance",
      unitAmount: 20,
      unitLabel: "% Critical Hit Chance",
      trade2StatId: "explicit.stat_587431675",
      trade2Label: "#% increased Critical Hit Chance",
    },
    {
      id: "crit_damage_bonus",
      label: "+20% Critical Damage Bonus",
      category: "offence",
      modLine: "20% increased Critical Damage Bonus",
      unitAmount: 20,
      unitLabel: "% Critical Damage Bonus",
      trade2StatId: "explicit.stat_3556824919",
      trade2Label: "#% increased Critical Damage Bonus",
    },
    {
      id: "lvl_all_skills",
      label: "+1 to Level of all Skill Gems",
      category: "skill_level",
      modLine: "+1 to Level of all Skills",
      unitAmount: 1,
      unitLabel: "All Skill Level",
      trade2StatId: "explicit.stat_4283407333",
      trade2Label: "# to Level of all Skills",
    },
    {
      id: "lvl_spell_skills",
      label: "+1 to Level of all Spell Skills",
      category: "skill_level",
      modLine: "+1 to Level of all Spell Skills",
      unitAmount: 1,
      unitLabel: "Spell Skill Level",
      trade2StatId: "explicit.stat_124131830",
      trade2Label: "# to Level of all Spell Skills",
    },
    {
      id: "lvl_attack_skills",
      label: "+1 to Level of all Attack Skills",
      category: "skill_level",
      modLine: "+1 to Level of all Attack Skills",
      unitAmount: 1,
      unitLabel: "Attack Skill Level",
      trade2StatId: "explicit.stat_3035140377",
      trade2Label: "# to Level of all Attack Skills",
    },
    {
      id: "lvl_melee_skills",
      label: "+1 to Level of all Melee Skills",
      category: "skill_level",
      modLine: "+1 to Level of all Melee Skills",
      unitAmount: 1,
      unitLabel: "Melee Skill Level",
      trade2StatId: "explicit.stat_9187492",
      trade2Label: "# to Level of all Melee Skills",
    },
    {
      id: "lvl_projectile_skills",
      label: "+1 to Level of all Projectile Skills",
      category: "skill_level",
      modLine: "+1 to Level of all Projectile Skills",
      unitAmount: 1,
      unitLabel: "Projectile Skill Level",
      trade2StatId: "explicit.stat_1202301673",
      trade2Label: "# to Level of all Projectile Skills",
    },
    {
      id: "lvl_minion_skills",
      label: "+1 to Level of all Minion Skills",
      category: "skill_level",
      modLine: "+1 to Level of all Minion Skills",
      unitAmount: 1,
      unitLabel: "Minion Skill Level",
      trade2StatId: "explicit.stat_2162097452",
      trade2Label: "# to Level of all Minion Skills",
    },
    {
      id: "max_life",
      label: "+50 to maximum Life",
      category: "defence",
      modLine: "+50 to maximum Life",
      unitAmount: 50,
      unitLabel: "flat Life",
      trade2StatId: "explicit.stat_3299347043",
      trade2Label: "# to maximum Life",
    },
    {
      id: "max_es",
      label: "+50 to maximum Energy Shield",
      category: "defence",
      modLine: "+50 to maximum Energy Shield",
      unitAmount: 50,
      unitLabel: "flat Energy Shield",
      trade2StatId: "explicit.stat_3489782002",
      trade2Label: "# to maximum Energy Shield",
    },
    {
      id: "armour",
      label: "+100 to Armour",
      category: "defence",
      modLine: "+100 to Armour",
      unitAmount: 100,
      unitLabel: "flat Armour",
      trade2StatId: "explicit.stat_809229260",
      trade2Label: "# to Armour",
    },
    {
      id: "evasion",
      label: "+100 to Evasion Rating",
      category: "defence",
      modLine: "+100 to Evasion Rating",
      unitAmount: 100,
      unitLabel: "flat Evasion Rating",
      trade2StatId: "explicit.stat_2144192055",
      trade2Label: "# to Evasion Rating",
    },
    {
      id: "spirit",
      label: "+10 to Spirit",
      category: "attribute",
      modLine: "+10 to Spirit",
      unitAmount: 10,
      unitLabel: "Spirit",
      trade2StatId: "explicit.stat_3981240776",
      trade2Label: "# to Spirit",
    },
    {
      id: "strength",
      label: "+10 to Strength",
      category: "attribute",
      modLine: "+10 to Strength",
      unitAmount: 10,
      unitLabel: "Strength",
      trade2StatId: "explicit.stat_4080418644",
      trade2Label: "# to Strength",
    },
    {
      id: "dexterity",
      label: "+10 to Dexterity",
      category: "attribute",
      modLine: "+10 to Dexterity",
      unitAmount: 10,
      unitLabel: "Dexterity",
      trade2StatId: "explicit.stat_3261801346",
      trade2Label: "# to Dexterity",
    },
    {
      id: "intelligence",
      label: "+10 to Intelligence",
      category: "attribute",
      modLine: "+10 to Intelligence",
      unitAmount: 10,
      unitLabel: "Intelligence",
      trade2StatId: "explicit.stat_328541901",
      trade2Label: "# to Intelligence",
    },
  );

  return specs;
}

function chooseProbeSlot(build: ParsedPobBuild): { slot: string; equipped: PobItemSlot | null } {
  const bySlot = new Map<string, PobItemSlot>();
  for (const item of build.items) {
    if (!item.isSwap) bySlot.set(item.slot, item);
  }
  const hasKalandraOnRing1 = /kalandra'?s touch/i.test(bySlot.get("Ring 1")?.name ?? "");
  const hasKalandraOnRing2 = /kalandra'?s touch/i.test(bySlot.get("Ring 2")?.name ?? "");

  const candidates = ["Amulet", "Belt", "Ring 2", "Ring 1"].filter((slot) => {
    if (slot === "Ring 1" && hasKalandraOnRing2) return false;
    if (slot === "Ring 2" && hasKalandraOnRing1) return false;
    return true;
  });

  for (const slot of candidates) {
    if (!bySlot.has(slot)) return { slot, equipped: null };
  }
  for (const slot of candidates) {
    const item = bySlot.get(slot);
    if (item && /^rare$/i.test(item.rarity)) return { slot, equipped: item };
  }
  const fallback = candidates[0] ?? "Amulet";
  return { slot: fallback, equipped: bySlot.get(fallback) ?? null };
}

function buildProbeItemRaw(slot: string, equipped: PobItemSlot | null, modLine: string): string {
  if (!equipped || !equipped.raw.trim()) {
    const base = EMPTY_PROBE_BASES[slot] ?? "Gold Ring";
    return [`Rarity: RARE`, `Stat Probe`, base, `Implicits: 0`, modLine].join("\n");
  }
  const lines = equipped.raw.replace(/\r\n/g, "\n").split("\n").map((l) => l.trimEnd());
  let insertAt = lines.length;
  for (let i = 0; i < lines.length; i++) {
    if (TRAILING_ITEM_FLAGS.test(lines[i]!.trim())) {
      insertAt = i;
      break;
    }
  }
  const out = [...lines.slice(0, insertAt), modLine, ...lines.slice(insertAt)];
  return out.join("\n");
}

function extractMaxHitSummary(stats: Record<string, number | undefined>): {
  physMaxHit: number;
  eleMaxHit: number;
  chaosMaxHit: number;
} {
  const physMaxHit = Math.round(stats.PhysicalMaximumHitTaken ?? 0);
  const fire = stats.FireMaximumHitTaken ?? 0;
  const cold = stats.ColdMaximumHitTaken ?? 0;
  const light = stats.LightningMaximumHitTaken ?? 0;
  const positives = [fire, cold, light].filter((v) => v > 0);
  const eleMaxHit = positives.length > 0 ? Math.round(Math.min(...positives)) : 0;
  const chaosMaxHit = Math.round(stats.ChaosMaximumHitTaken ?? 0);
  return { physMaxHit, eleMaxHit, chaosMaxHit };
}

function detectBurstSkill(build: ParsedPobBuild, mainSkill: string | null): string | null {
  for (const name of [mainSkill ?? "", build.mainSkill ?? ""]) {
    if (name && BURST_SKILL_RE.test(name)) return name.trim();
  }
  const activeGroup =
    (build.mainSkillGroup != null ? build.skillGroups[build.mainSkillGroup] : undefined) ??
    build.skillGroups.find((g) => g.enabled && g.gems.some((gm) => gm.name === (mainSkill ?? build.mainSkill)));
  if (activeGroup) {
    for (const gm of activeGroup.gems) {
      if (gm.enabled && BURST_SKILL_RE.test(gm.name)) return gm.name;
    }
  }
  for (const item of build.items) {
    if (item.isSwap) continue;
    if (/\bgreentusk\b/i.test(`${item.name} ${item.base} ${item.raw}`)) {
      return "Greentusk parry-consume";
    }
  }
  return null;
}

function resolvePrimaryMetric(
  requested: "auto" | StatWeightObjective,
  build: ParsedPobBuild,
  mainSkill: string | null,
  baselineDps: number,
  baselineTotalDotDps: number,
): { metric: StatWeightObjective; burstReason: string | null } {
  if (requested === "combined_dps") return { metric: "combined_dps", burstReason: null };
  const burstReason = detectBurstSkill(build, mainSkill);
  if (requested === "average_hit") return { metric: "average_hit", burstReason };
  if (requested === "dot_dps") return { metric: "dot_dps", burstReason: null };
  if (burstReason) return { metric: "average_hit", burstReason };
  if (baselineTotalDotDps > 0 && baselineDps > 0 && baselineTotalDotDps / baselineDps >= 0.55) {
    return { metric: "dot_dps", burstReason: null };
  }
  return { metric: "combined_dps", burstReason: null };
}

/**
 * Computes exact build-specific stat weights via a single batched PoB2 LuaJIT perturbation pass.
 * Refuses cleanly with `{ method: "unavailable", error }` when no headless PoB2 engine is configured
 * (unless a `runPerturbation` test callback is supplied).
 */
export async function computePobStatWeights(
  codeOrXml: string,
  opts: ComputeStatWeightsOptions = {},
): Promise<StatWeightsResult> {
  const startedAt = Date.now();
  if (!opts.runPerturbation && resolveEngine(opts.env).mode === "none") {
    return {
      method: "unavailable",
      error:
        "Headless PoB2 engine required to compute build-specific stat weights. Set EXILE_MCP_POB_SRC and LUAJIT, or POB_ENGINE_URL.",
    };
  }

  const assumeQuestRewards = opts.assumeQuestRewards !== false;
  const ehpWeight = opts.ehpWeight ?? 0.5;
  const requestedObjective = opts.objective ?? "auto";
  const xml = decodePobCodeToXml(codeOrXml);
  const build = parsePobBuild(xml, { assumeQuestRewards });
  const orientation = resolveSkillOrientation(build, opts.dataPath);
  const specs = buildStatPerturbationSpecs(orientation);

  let baselineDps = 0;
  let baselineEhp = 0;
  let baselineAvgHit = 0;
  let baselineTotalDotDps = 0;
  let physMaxHit = 0;
  let eleMaxHit = 0;
  let chaosMaxHit = 0;
  let mainSkill: string | null = build.mainSkill;
  const perSpecStats = new Map<string, PerturbationStats>();

  if (opts.runPerturbation) {
    const mocked = await opts.runPerturbation(specs, xml);
    baselineDps = mocked.baseline.dps;
    baselineEhp = mocked.baseline.ehp;
    baselineAvgHit = mocked.baseline.averageDamage ?? 0;
    baselineTotalDotDps = mocked.baseline.totalDotDps ?? 0;
    const xmlMaxHits = extractMaxHitSummary(build.stats);
    physMaxHit = mocked.baseline.physMaxHit ?? xmlMaxHits.physMaxHit;
    eleMaxHit = mocked.baseline.eleMaxHit ?? xmlMaxHits.eleMaxHit;
    chaosMaxHit = mocked.baseline.chaosMaxHit ?? xmlMaxHits.chaosMaxHit;
    for (const spec of specs) {
      const s = mocked.results[spec.id];
      if (s) perSpecStats.set(spec.id, s);
    }
  } else {
    const probe = chooseProbeSlot(build);
    const candidates = specs.map((spec) => ({
      slot: probe.slot,
      raw: buildProbeItemRaw(probe.slot, probe.equipped, spec.modLine),
    }));

    const batchRes = await runBatchedItemPerturbations(xml, candidates, {
      env: opts.env,
      assumeQuestRewards,
      fetchImpl: opts.fetchImpl,
    });
    baselineDps = batchRes.base.dps;
    baselineEhp = batchRes.base.ehp;
    mainSkill = batchRes.main_skill ?? build.mainSkill;
    const xmlAvgHit = pickStat(build.stats, "AverageDamage", "AverageHit");
    const xmlDotDps = pickStat(build.stats, "TotalDotDPS", "FullDotDPS", "TotalDot");
    if (xmlAvgHit > 0) baselineAvgHit = xmlAvgHit;
    if (xmlDotDps > 0) baselineTotalDotDps = xmlDotDps;

    const itemResults = list<{ stats?: PerturbationStats }>(batchRes.items);
    specs.forEach((spec, idx) => {
      const r = itemResults[idx];
      if (r?.stats) {
        perSpecStats.set(spec.id, {
          dps: r.stats.dps,
          ehp: r.stats.ehp,
          ...(r.stats.physMaxHit !== undefined ? { physMaxHit: r.stats.physMaxHit } : {}),
          ...(r.stats.averageDamage !== undefined ? { averageDamage: r.stats.averageDamage } : {}),
          ...(r.stats.totalDotDps !== undefined ? { totalDotDps: r.stats.totalDotDps } : {}),
        });
      }
    });

    // Read full max-hit stats from the already-loaded build if XML lacked fresh PlayerStats or always via fast skipSkillDps whatif.
    const xmlPhys = pickStat(build.stats, "PhysicalMaximumHitTaken");
    const xmlChaos = pickStat(build.stats, "ChaosMaximumHitTaken");
    const xmlDps = pickStat(build.stats, "CombinedDPS", "FullDPS", "TotalDPS");
    const xmlMatchesEngine =
      xmlPhys > 0 &&
      xmlDps > 0 &&
      Math.abs(xmlDps - baselineDps) / Math.max(1, baselineDps) < 0.02;

    if (xmlMatchesEngine) {
      const xmlMaxHits = extractMaxHitSummary(build.stats);
      physMaxHit = xmlMaxHits.physMaxHit;
      eleMaxHit = xmlMaxHits.eleMaxHit;
      chaosMaxHit = xmlMaxHits.chaosMaxHit;
      if (chaosMaxHit === 0 && xmlChaos === 0) chaosMaxHit = 0;
    } else {
      const snap = await runWhatIf(xml, [], {
        env: opts.env,
        assumeQuestRewards,
        fetchImpl: opts.fetchImpl,
        skipSkillDps: true,
      });
      const maxHits = extractMaxHitSummary(snap.after.stats);
      physMaxHit = maxHits.physMaxHit;
      eleMaxHit = maxHits.eleMaxHit;
      chaosMaxHit = maxHits.chaosMaxHit;
    }
  }

  const { metric: primary_metric, burstReason } = resolvePrimaryMetric(
    requestedObjective,
    build,
    mainSkill,
    baselineDps,
    baselineTotalDotDps,
  );
  const hasAvgHitData =
    baselineAvgHit > 0 && specs.some((s) => perSpecStats.get(s.id)?.averageDamage !== undefined);
  const hasDotData =
    baselineTotalDotDps > 0 && specs.some((s) => perSpecStats.get(s.id)?.totalDotDps !== undefined);

  const rawEntries = specs.map((spec) => {
    const measured = perSpecStats.get(spec.id);
    const nextDps = measured?.dps ?? baselineDps;
    const nextEhp = measured?.ehp ?? baselineEhp;
    const deltaDps = nextDps - baselineDps;
    const deltaEhp = nextEhp - baselineEhp;
    const deltaDpsPct = pctChange(nextDps, baselineDps);
    const deltaEhpPct = pctChange(nextEhp, baselineEhp);

    const hasSpecAvgHit = hasAvgHitData && measured?.averageDamage !== undefined;
    const deltaAvgHit = hasSpecAvgHit ? measured!.averageDamage! - baselineAvgHit : undefined;
    const deltaAvgHitPct = hasSpecAvgHit ? pctChange(measured!.averageDamage!, baselineAvgHit) : undefined;

    const hasSpecDot = hasDotData && measured?.totalDotDps !== undefined;
    const deltaDotDpsPct = hasSpecDot ? pctChange(measured!.totalDotDps!, baselineTotalDotDps) : undefined;

    const deltaPhysMaxHitPct =
      measured?.physMaxHit !== undefined && physMaxHit > 0
        ? pctChange(measured.physMaxHit, physMaxHit)
        : undefined;

    let baseOffencePct = deltaDpsPct;
    if (primary_metric === "average_hit") {
      baseOffencePct = deltaAvgHitPct !== undefined ? deltaAvgHitPct : deltaDpsPct;
      if (SPEED_PERTURBATION_IDS.has(spec.id)) {
        baseOffencePct *= SPEED_BURST_DISCOUNT;
      }
    } else if (primary_metric === "dot_dps" && deltaDotDpsPct !== undefined) {
      baseOffencePct = deltaDotDpsPct;
    }

    const dpsPctPerUnit = deltaDpsPct / Math.max(1, spec.unitAmount);
    const primaryPctPerUnit = baseOffencePct / Math.max(1, spec.unitAmount);
    const ehpPctPerUnit = deltaEhpPct / Math.max(1, spec.unitAmount);
    const combinedScore = Math.max(0, baseOffencePct) + ehpWeight * Math.max(0, deltaEhpPct);
    return {
      spec,
      deltaDps,
      deltaDpsPct,
      deltaAvgHit,
      deltaAvgHitPct,
      deltaEhp,
      deltaEhpPct,
      deltaPhysMaxHitPct,
      baseOffencePct,
      dpsPctPerUnit,
      primaryPctPerUnit,
      ehpPctPerUnit,
      combinedScore,
    };
  });

  const maxPosOffencePct = Math.max(0, ...rawEntries.map((e) => e.baseOffencePct));
  const maxPosEhpPct = Math.max(0, ...rawEntries.map((e) => e.deltaEhpPct));

  const weights: StatWeightEntry[] = rawEntries
    .map((e) => ({
      id: e.spec.id,
      label: e.spec.label,
      category: e.spec.category,
      probe_mod: e.spec.modLine,
      unit_amount: e.spec.unitAmount,
      unit_label: e.spec.unitLabel,
      delta_dps: round(e.deltaDps, 1),
      delta_dps_pct: round(e.deltaDpsPct, 3),
      ...(e.deltaAvgHit !== undefined ? { delta_avg_hit: round(e.deltaAvgHit, 1) } : {}),
      ...(e.deltaAvgHitPct !== undefined ? { delta_avg_hit_pct: round(e.deltaAvgHitPct, 3) } : {}),
      delta_ehp: round(e.deltaEhp, 1),
      delta_ehp_pct: round(e.deltaEhpPct, 3),
      ...(e.deltaPhysMaxHitPct !== undefined ? { delta_phys_max_hit_pct: round(e.deltaPhysMaxHitPct, 3) } : {}),
      dps_pct_per_unit: round(e.dpsPctPerUnit, 4),
      ehp_pct_per_unit: round(e.ehpPctPerUnit, 4),
      normalized_dps_weight:
        maxPosOffencePct > 0 && e.baseOffencePct > 0 ? round((e.baseOffencePct / maxPosOffencePct) * 100, 2) : 0,
      normalized_ehp_weight:
        maxPosEhpPct > 0 && e.deltaEhpPct > 0 ? round((e.deltaEhpPct / maxPosEhpPct) * 100, 2) : 0,
      combined_score: round(e.combinedScore, 3),
      ...(e.spec.trade2StatId ? { trade2_stat: e.spec.trade2StatId } : {}),
    }))
    .sort((a, b) => b.combined_score - a.combined_score || b.delta_dps_pct - a.delta_dps_pct);

  const top_dps_vectors = [...weights]
    .filter((w) => w.delta_dps_pct > 0)
    .sort((a, b) => b.delta_dps_pct - a.delta_dps_pct)
    .slice(0, 8);

  const top_avg_hit_vectors = [...weights]
    .filter((w) => (w.delta_avg_hit_pct ?? 0) > 0)
    .sort((a, b) => (b.delta_avg_hit_pct ?? 0) - (a.delta_avg_hit_pct ?? 0))
    .slice(0, 8);

  const top_ehp_vectors = [...weights]
    .filter((w) => w.delta_ehp_pct > 0)
    .sort((a, b) => b.delta_ehp_pct - a.delta_ehp_pct)
    .slice(0, 8);

  const trade2Raw = new Map<string, { stat: string; label: string; unitScore: number }>();
  for (const e of rawEntries) {
    if (!e.spec.trade2StatId) continue;
    const unitScore = Math.max(0, e.primaryPctPerUnit) + ehpWeight * Math.max(0, e.ehpPctPerUnit);
    if (unitScore <= 0) continue;
    const existing = trade2Raw.get(e.spec.trade2StatId);
    if (!existing || unitScore > existing.unitScore) {
      trade2Raw.set(e.spec.trade2StatId, {
        stat: e.spec.trade2StatId,
        label: e.spec.trade2Label ?? e.spec.label,
        unitScore,
      });
    }
  }
  const maxUnitScore = Math.max(0, ...[...trade2Raw.values()].map((v) => v.unitScore));
  const trade2_weighted_stats: Trade2WeightedStat[] =
    maxUnitScore > 0
      ? [...trade2Raw.values()]
          .map((v) => ({
            stat: v.stat,
            weight: round((v.unitScore / maxUnitScore) * 100, 2),
            label: v.label,
          }))
          .filter((v) => v.weight > 0)
          .sort((a, b) => b.weight - a.weight)
      : [];

  let cadence_note: string;
  if (primary_metric === "average_hit") {
    const trigger = burstReason ? ` (${burstReason})` : "";
    cadence_note = hasAvgHitData
      ? `Burst/per-hit objective active${trigger}: ranked by Average Hit delta instead of sustained DPS, with Attack/Cast Speed discounted so Trade2 weights do not overvalue speed.`
      : `Burst/per-hit objective active${trigger}, but perturbations lacked averageDamage; Attack/Cast Speed perturbations are discounted so Trade2 weights do not overvalue speed.`;
  } else if (primary_metric === "dot_dps") {
    cadence_note = hasDotData
      ? "DoT objective active: ranked by total DoT DPS delta instead of combined hit DPS."
      : "DoT objective active, but perturbations lacked totalDotDps; falling back to combined DPS delta.";
  } else {
    cadence_note = "Standard sustained Combined DPS ranking.";
  }

  return {
    method: "pob_engine",
    main_skill: mainSkill,
    primary_metric,
    cadence_note,
    baseline: {
      dps: Math.round(baselineDps),
      ehp: Math.round(baselineEhp),
      physMaxHit,
      eleMaxHit,
      chaosMaxHit,
      ...(baselineAvgHit > 0 ? { averageDamage: Math.round(baselineAvgHit) } : {}),
      ...(baselineTotalDotDps > 0 ? { totalDotDps: Math.round(baselineTotalDotDps) } : {}),
    },
    weights,
    top_dps_vectors,
    top_avg_hit_vectors,
    top_ehp_vectors,
    trade2_weighted_stats,
    elapsed_ms: Math.max(0, Date.now() - startedAt),
  };
}
