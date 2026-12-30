import { extractBuildDps, pickPositiveStat, type ParsedPobBuild } from "./parser.js";

export type SpiritArchetype = "minion" | "caster" | "attack" | "bleed" | "es" | "balanced";

export interface SpiritSkillOption {
  name: string;
  cost: number;
  dpsValue: number;
  ehpValue: number;
  category?: "herald" | "aura" | "meta" | "minion" | "utility";
  archetypes?: readonly SpiritArchetype[];
  ascendancies?: readonly string[];
  aliases?: readonly string[];
  notes?: string;
}

export interface SpiritWeaponSetSummary {
  reserved_spirit: number;
  free_spirit: number;
  /** Set when this weapon set's reservations exceed max_spirit (over-reserved). */
  spirit_deficit?: number;
  equipped_spirit_gems: string[];
}

export interface SpiritKnapsackResult {
  build_aware: boolean;
  archetype: SpiritArchetype;
  max_spirit: number;
  currently_reserved_spirit: number;
  currently_free_spirit: number;
  /** Set when current reservations exceed max_spirit (over-reserved build). */
  spirit_deficit?: number;
  equipped_spirit_gems: string[];
  used_spirit: number;
  free_spirit: number;
  objective: "balanced" | "dps" | "ehp";
  selected: SpiritSkillOption[];
  total_value: number;
  /** Assumptions behind max_spirit or per-weapon-set Spirit accounting. */
  notes?: string[];
  /** Concise warnings (e.g. Spirit skills enabled across all weapon sets alongside WS-specific reservations). */
  warnings?: string[];
  /** Per-weapon-set Spirit breakdown when the build has multi-weapon-set Spirit splits or active weapon-set data. */
  per_weapon_set?: {
    active_weapon_set: 1 | 2 | 3;
    weapon_sets: Record<string, SpiritWeaponSetSummary>;
  };
  next_breakpoint: {
    skill: string;
    spirit_needed_total: number;
    additional_spirit_needed: number;
    value_gain: number;
  } | null;
}

export const DEFAULT_POE2_SPIRIT_SKILLS: readonly SpiritSkillOption[] = [
  {
    name: "Raging Spirits",
    cost: 30,
    dpsValue: 38,
    ehpValue: 4,
    category: "minion",
    archetypes: ["minion"],
    notes: "1.0.0: Witch Spirit gemcutting page; Undead Minion tag",
  },
  { name: "Skeletal Warriors", cost: 30, dpsValue: 22, ehpValue: 16, category: "minion", archetypes: ["minion"], aliases: ["Skeletal Warrior", "Summon Skeleton Warrior"] },
  { name: "Skeletal Arsonists", cost: 39, dpsValue: 36, ehpValue: 4, category: "minion", archetypes: ["minion"], aliases: ["Skeletal Arsonist", "Summon Skeleton Arsonist"] },
  { name: "Skeletal Cleric", cost: 28, dpsValue: 8, ehpValue: 28, category: "minion", archetypes: ["minion"], aliases: ["Summon Skeleton Cleric"] },
  {
    name: "Spirits of Solerai",
    cost: 30,
    dpsValue: 25,
    ehpValue: 6,
    category: "minion",
    archetypes: ["caster", "minion", "es", "balanced"],
    notes: "1.0.0: New Sorceress Persistent Skill",
  },
  {
    name: "Ravenous Swarm",
    cost: 30,
    dpsValue: 22,
    ehpValue: 0,
    category: "minion",
    archetypes: ["attack", "minion", "balanced"],
    notes: "1.0.0: Swarms have no duration and attack 40% faster; summons 3–5 Swarms at gem levels 4–20",
  },
  { name: "Cast on Minion Death", cost: 60, dpsValue: 30, ehpValue: 4, category: "meta", archetypes: ["minion"] },
  {
    name: "Grim Feast",
    cost: 30,
    dpsValue: 18,
    ehpValue: 10,
    category: "minion",
    archetypes: ["minion"],
    notes: "Reworked in 0.3.0+: collects remnants from dead Reviving Minions to re-summon minions (no longer grants Energy Shield)",
  },
  { name: "Ghost Dance", cost: 30, dpsValue: 0, ehpValue: 26, category: "aura", archetypes: ["attack", "bleed", "es", "balanced"] },
  {
    name: "Wind Dancer",
    cost: 30,
    dpsValue: 4,
    ehpValue: 24,
    category: "aura",
    archetypes: ["attack", "bleed", "balanced"],
    notes: "1.0.0: Gale Force triggered attack no longer deals melee damage",
  },
  {
    name: "Arctic Armour",
    cost: 30,
    dpsValue: 6,
    ehpValue: 24,
    category: "aura",
    archetypes: ["caster", "es", "balanced"],
    notes: "1.0.0: Flat Cold damage hit + 300% more Chill magnitude + 200% more Freeze buildup",
  },
  { name: "Scavenged Plating", cost: 30, dpsValue: 0, ehpValue: 22, category: "aura", archetypes: ["attack", "bleed"] },
  {
    name: "Overwhelming Presence",
    cost: 30,
    dpsValue: 18,
    ehpValue: 10,
    category: "aura",
    archetypes: ["attack", "bleed", "caster", "minion", "balanced"],
    notes: "1.0.0: 18–24% less Elemental Ailment Threshold and 19–25% less Stun Threshold in Presence",
  },
  { name: "Time of Need", cost: 30, dpsValue: 0, ehpValue: 24, category: "aura", archetypes: ["minion", "caster", "attack", "bleed", "es", "balanced"] },
  { name: "Lingering Illusion", cost: 30, dpsValue: 4, ehpValue: 20, category: "utility", archetypes: ["attack", "caster", "es"] },
  {
    name: "Alchemist's Boon",
    cost: 30,
    dpsValue: 8,
    ehpValue: 18,
    category: "utility",
    archetypes: ["attack", "bleed", "caster", "balanced"],
    notes: "1.0.0: Tier 4 Persistent Buff (0.40–0.67 Flask Charges/sec at levels 4–20)",
  },
  { name: "Combat Frenzy", cost: 30, dpsValue: 22, ehpValue: 4, category: "aura", archetypes: ["attack", "bleed"] },
  { name: "Berserk", cost: 30, dpsValue: 26, ehpValue: 0, category: "aura", archetypes: ["attack", "bleed"] },
  { name: "Herald of Thunder", cost: 30, dpsValue: 24, ehpValue: 2, category: "herald", archetypes: ["attack", "balanced"] },
  { name: "Herald of Ice", cost: 30, dpsValue: 22, ehpValue: 8, category: "herald", archetypes: ["attack", "balanced"] },
  {
    name: "Herald of Ash",
    cost: 30,
    dpsValue: 18,
    ehpValue: 0,
    category: "herald",
    archetypes: ["attack", "bleed", "balanced"],
    notes: "1.0.0: Ignites as though dealing 30–49% of overkill damage as Fire damage",
  },
  {
    name: "Herald of Plague",
    cost: 30,
    dpsValue: 19,
    ehpValue: 0,
    category: "herald",
    archetypes: ["attack", "bleed", "balanced"],
    notes: "1.0.0: Spreads all regular poisons on kill, prioritising different targets",
  },
  {
    name: "Herald of Blood",
    cost: 30,
    dpsValue: 25,
    ehpValue: 0,
    category: "herald",
    archetypes: ["bleed"],
    notes: "1.0.0: No longer destroys corpses; +10–29% increased Bleeding Magnitude",
  },
  {
    name: "Herald of Chayula",
    cost: 30,
    dpsValue: 24,
    ehpValue: 0,
    category: "herald",
    archetypes: ["attack", "balanced"],
    ascendancies: ["Acolyte of Chayula"],
    aliases: ["Herald of the Dreamer"],
    notes: "1.0.0 Acolyte of Chayula (Herald of the Dreamer): non-Herald Attack Hits inflict Decay and explode on kill",
  },
  { name: "Blink", cost: 60, dpsValue: 8, ehpValue: 22, category: "utility", archetypes: ["minion", "caster", "attack", "bleed", "es", "balanced"] },
  {
    name: "Projected Mirage",
    cost: 60,
    dpsValue: 26,
    ehpValue: 6,
    category: "utility",
    archetypes: ["attack", "balanced"],
    aliases: ["Mirage Archer"],
    notes: "1.0.0: Renamed from Mirage Archer; 20% increased Reservation Efficiency quality",
  },
  {
    name: "Cast on Elemental Ailment",
    cost: 60,
    dpsValue: 34,
    ehpValue: 0,
    category: "meta",
    archetypes: ["caster", "attack", "minion", "balanced"],
    aliases: ["Cast on Ignite", "Cast on Shock", "Cast on Freeze"],
    notes: "1.0.0: Unified elemental trigger (aliases legacy Cast on Ignite/Shock/Freeze); Ignite energy scales with % of enemy Ailment Threshold",
  },
  {
    name: "Cast on Critical",
    cost: 60,
    dpsValue: 36,
    ehpValue: 0,
    category: "meta",
    archetypes: ["caster", "attack", "balanced"],
    notes: "1.0.0: Removed hidden extra energy-generation multiplier (generates less energy than pre-1.0)",
  },
  { name: "Blasphemy (Temporal Chains)", cost: 60, dpsValue: 6, ehpValue: 32, category: "aura", archetypes: ["minion", "caster", "bleed", "es", "balanced"], aliases: ["Blasphemy"] },
  { name: "Archmage", cost: 100, dpsValue: 55, ehpValue: 0, category: "aura", archetypes: ["caster", "es", "balanced"] },
];

const EXTRA_KNOWN_SPIRIT_GEMS = [
  "Summon Infernal Hound",
  "Loyal Pack",
  "Summon Demon Magus",
  "Purity of Fire",
  "Purity of Ice",
  "Purity of Lightning",
  "Elemental Conflux",
  "Charge Regulation",
  "Convalescence",
  "Mana Remnants",
  "Siphon Elements",
  "Life Remnants",
  "Trinity",
  "Sorcery Ward",
  "Eternal Rage",
  "Wolf Pack",
  "Skeletal Sniper",
  "Skeletal Snipers",
  "Summon Skeleton Sniper",
  "Skeletal Reaver",
  "Summon Skeleton Reaver",
  "Skeletal Frost Mage",
  "Summon Skeleton Frost Mage",
  "Skeletal Storm Mage",
  "Summon Skeleton Storm Mage",
  "Skeletal Brute",
  "Summon Skeleton Brute",
  "Withering Presence",
  "Magma Barrier",
  "Plague Bearer",
  "Trail of Caltrops",
  "Barkskin",
  "Into the Breach",
  "Cast on Dodge",
  "Feral Invocation",
  "Covenant of Beidat",
  "Covenant of Ghorr",
  "Covenant of K'Tash",
];

function collectEnabledGemNames(build: ParsedPobBuild): string[] {
  const names: string[] = [];
  for (const g of build.skillGroups) {
    if (!g.enabled) continue;
    for (const gm of g.gems) {
      if (gm.enabled && !gm.isSupport) names.push(gm.name);
    }
  }
  return names;
}

export function inferSpiritArchetype(build: ParsedPobBuild): SpiritArchetype {
  const gemText = [build.mainSkill ?? "", ...collectEnabledGemNames(build)].join(" ").toLowerCase();
  const mainLower = (build.mainSkill ?? "").toLowerCase();
  const asc = build.ascendancy.toLowerCase();

  if (
    asc.includes("infernalist") ||
    asc.includes("lich") ||
    /\b(?:raging spirits|skeletal\s+\w+|summon\s+skeleton\s+\w+|summon infernal hound|summon spectre|bind spectre|raise zombie|unearth|pain offering|minion)\b/i.test(mainLower)
  ) {
    return "minion";
  }

  const dmg = extractBuildDps(build.stats);
  if (dmg.dominant_profile === "bleed_dot" || /\bherald of blood\b/i.test(gemText)) {
    return "bleed";
  }

  if (
    /\b(?:galvanic shards|galvanic rounds|shockburst|shockburst shards|lightning arrow|poisonburst|shield wall|perfect strike|hollow form|spearfield|spear throw|explosive spear|lightning spear|rake|twister|shattering spite|molten forge|blood rage|mirage archer|herald of thunder|herald of ice|herald of ash|herald of plague|herald of chayula|herald of the dreamer|wind dancer|combat frenzy|projected mirage|ravenous swarm|cyclone|perforate|eviscerate|charged slash|worldcutter|viper strike|cobra lash|whirling blades|null trap|poison trap|freezing trap|fire trap|cluster trap|concussive trap|electrocution trap|weaver's trap)\b/i.test(
      gemText,
    )
  ) {
    return "attack";
  }

  if (
    asc.includes("stormweaver") ||
    asc.includes("chronomancer") ||
    /\b(?:spark|arc|orb of storms|fireball|comet|lightning conduit|archmage|mana tempest|frost bomb|elemental storm|spirits of solerai|blade vortex|ethereal knives|exsanguinate|soul extraction)\b/i.test(
      mainLower,
    )
  ) {
    return "caster";
  }

  if (/\b(?:raging spirits|skeletal\s+\w+|summon\s+skeleton\s+\w+|summon infernal hound|summon spectre|bind spectre|raise zombie|unearth|pain offering|minion)\b/i.test(gemText)) {
    return "minion";
  }

  if (
    /\b(?:spark|arc|orb of storms|fireball|comet|lightning conduit|archmage|mana tempest|frost bomb|elemental storm|spirits of solerai|blade vortex|ethereal knives|exsanguinate|soul extraction)\b/i.test(
      gemText,
    )
  ) {
    return "caster";
  }

  const life = pickPositiveStat(build.stats, "Life");
  const es = pickPositiveStat(build.stats, "EnergyShield", "Spec:EnergyShield");
  const chaosRes = build.stats.ChaosResist ?? 0;
  if ((life === 1 && es >= 500) || chaosRes >= 100 || es > life * 1.5) {
    return "es";
  }

  return "balanced";
}

interface BuildSpiritWeaponSetAnalysis {
  trackedSets: Array<1 | 2 | 3>;
  hasWsSpiritSplit: boolean;
  allEquippedGems: string[];
  sharedAllSetGems: string[];
  uncatalogedCostGems: string[];
  bySet: Record<
    1 | 2 | 3,
    {
      rawReserved: number;
      reserved_spirit: number;
      free_spirit: number;
      spirit_deficit?: number;
      equipped_spirit_gems: string[];
    }
  >;
}

function analyzeBuildSpiritByWeaponSet(
  build: ParsedPobBuild,
  pool: readonly SpiritSkillOption[],
  maxSpirit: number,
): BuildSpiritWeaponSetAnalysis {
  const gemLookup = new Map<string, { name: string; cost: number | null }>();
  for (const sk of DEFAULT_POE2_SPIRIT_SKILLS) {
    gemLookup.set(sk.name.toLowerCase(), { name: sk.name, cost: sk.cost });
    for (const al of sk.aliases ?? []) {
      gemLookup.set(al.toLowerCase(), { name: sk.name, cost: sk.cost });
    }
  }
  for (const sk of pool) {
    gemLookup.set(sk.name.toLowerCase(), { name: sk.name, cost: sk.cost });
    for (const al of sk.aliases ?? []) {
      gemLookup.set(al.toLowerCase(), { name: sk.name, cost: sk.cost });
    }
  }
  for (const extra of EXTRA_KNOWN_SPIRIT_GEMS) {
    const key = extra.toLowerCase();
    if (!gemLookup.has(key)) {
      gemLookup.set(key, { name: extra, cost: null });
    }
  }

  // PoB2 0.25+ exports default set1="true" set2="true" set3="true" on un-split skills,
  // so only include WS3 when explicitly active, allocated, or targeted by a subset binding.
  const hasWs3 =
    build.activeWeaponSet === 3 ||
    Boolean(build.weaponSet3NodeIds?.length) ||
    build.skillGroups.some((g) => g.weaponSets?.includes(3) && g.weaponSets.length < 3);
  const trackedSets: Array<1 | 2 | 3> = hasWs3 ? [1, 2, 3] : [1, 2];

  const wsGemsMap: Record<1 | 2 | 3, Map<string, number | null>> = {
    1: new Map(),
    2: new Map(),
    3: new Map(),
  };
  const allEquippedSet = new Set<string>();
  const gemSetCoverage = new Map<string, Set<1 | 2 | 3>>();
  const gemHasAllSetGroup = new Set<string>();
  const uncatalogedSet = new Set<string>();

  for (const g of build.skillGroups) {
    if (!g.enabled) continue;
    const appliesTo = !g.weaponSets?.length
      ? trackedSets
      : trackedSets.filter((ws) => g.weaponSets!.includes(ws));
    if (appliesTo.length === 0) continue;
    const coversAllSets = appliesTo.length === trackedSets.length;

    for (const gm of g.gems) {
      if (!gm.enabled || gm.isSupport) continue;
      const hit = gemLookup.get(gm.name.trim().toLowerCase());
      if (!hit) continue;

      allEquippedSet.add(hit.name);
      if (hit.cost === null) uncatalogedSet.add(hit.name);

      let cov = gemSetCoverage.get(hit.name);
      if (!cov) {
        cov = new Set();
        gemSetCoverage.set(hit.name, cov);
      }
      for (const ws of appliesTo) {
        cov.add(ws);
        if (!wsGemsMap[ws].has(hit.name)) {
          wsGemsMap[ws].set(hit.name, hit.cost);
        }
      }
      if (coversAllSets) {
        gemHasAllSetGroup.add(hit.name);
      }
    }
  }

  let hasWsSpiritSplit = false;
  for (const cov of gemSetCoverage.values()) {
    if (cov.size < trackedSets.length) {
      hasWsSpiritSplit = true;
      break;
    }
  }

  const sharedAllSetGems = hasWsSpiritSplit
    ? [...allEquippedSet].filter((name) => gemHasAllSetGroup.has(name))
    : [];

  const summarize = (ws: 1 | 2 | 3) => {
    const entries = [...wsGemsMap[ws].entries()];
    const rawReserved = entries.reduce((sum, [, cost]) => sum + (cost ?? 0), 0);
    const deficit = rawReserved > maxSpirit ? rawReserved - maxSpirit : undefined;
    const reserved_spirit = Math.min(maxSpirit, rawReserved);
    const free_spirit = Math.max(0, maxSpirit - reserved_spirit);
    return {
      rawReserved,
      reserved_spirit,
      free_spirit,
      ...(deficit !== undefined ? { spirit_deficit: deficit } : {}),
      equipped_spirit_gems: entries.map(([name]) => name),
    };
  };

  return {
    trackedSets,
    hasWsSpiritSplit,
    allEquippedGems: [...allEquippedSet],
    sharedAllSetGems,
    uncatalogedCostGems: [...uncatalogedSet],
    bySet: {
      1: summarize(1),
      2: summarize(2),
      3: summarize(3),
    },
  };
}

function scoreOf(s: SpiritSkillOption, objective: "balanced" | "dps" | "ehp"): number {
  if (objective === "dps") return s.dpsValue * 1.0 + s.ehpValue * 0.15;
  if (objective === "ehp") return s.ehpValue * 1.0 + s.dpsValue * 0.15;
  return s.dpsValue * 0.55 + s.ehpValue * 0.45;
}

/**
 * Exact 0/1 Knapsack dynamic programming solver for PoE2 Spirit reservations,
 * plus exact calculation of the next Spirit breakpoint (+N Spirit needed for the next upgrade).
 * When `build` is provided, reads actual Spirit, SpiritUnreserved, equipped persistent skills,
 * and inferred archetype, solving only for the remaining unreserved Spirit.
 */
export function solveSpiritKnapsack(input: {
  maxSpirit?: number;
  reservedSpirit?: number;
  build?: ParsedPobBuild;
  archetype?: SpiritArchetype;
  skills?: readonly SpiritSkillOption[];
  objective?: "balanced" | "dps" | "ehp";
}): SpiritKnapsackResult {
  const build = input.build;
  const build_aware = Boolean(build);
  const savedSpirit = build ? pickPositiveStat(build.stats, "Spirit", "MaximumSpirit") : 0;
  // An explicit maxSpirit wins over the number saved in the build.
  const rawMaxSpirit = input.maxSpirit ?? (savedSpirit || 100);
  const max_spirit = Math.min(2000, Math.max(0, Number.isFinite(rawMaxSpirit) ? Math.floor(rawMaxSpirit) : 0));

  // Negative when the build reserves more than PoB thinks it has, so reserved stays right under an override.
  const buildUnreserved =
    build && typeof build.stats.SpiritUnreserved === "number" && Number.isFinite(build.stats.SpiritUnreserved)
      ? Math.floor(build.stats.SpiritUnreserved)
      : undefined;
  const buildReportedReserved =
    buildUnreserved !== undefined ? Math.max(0, (savedSpirit || max_spirit) - buildUnreserved) : undefined;

  const archetype: SpiritArchetype =
    input.archetype ?? (build ? inferSpiritArchetype(build) : "balanced");
  const objective = input.objective ?? "balanced";

  const hasCustomSkills = Boolean(input.skills?.length);
  const basePool = [...(hasCustomSkills ? input.skills! : DEFAULT_POE2_SPIRIT_SKILLS)].filter((s) => s.cost > 0);
  const wsAnalysis = build ? analyzeBuildSpiritByWeaponSet(build, basePool, max_spirit) : undefined;
  const activeWs: 1 | 2 | 3 = build?.activeWeaponSet ?? 1;
  const hasExplicitReserved = typeof input.reservedSpirit === "number" && Number.isFinite(input.reservedSpirit);

  const rawReserved = hasExplicitReserved
    ? Math.max(0, Math.floor(input.reservedSpirit!))
    : wsAnalysis?.hasWsSpiritSplit
      ? wsAnalysis.bySet[activeWs].rawReserved
      : buildReportedReserved !== undefined
        ? buildReportedReserved
        : 0;
  const spirit_deficit = rawReserved > max_spirit ? rawReserved - max_spirit : undefined;
  const currently_reserved_spirit = Math.min(max_spirit, rawReserved);
  const currently_free_spirit = Math.max(0, max_spirit - currently_reserved_spirit);

  const equipped_spirit_gems = wsAnalysis
    ? wsAnalysis.hasWsSpiritSplit
      ? wsAnalysis.bySet[activeWs].equipped_spirit_gems
      : wsAnalysis.allEquippedGems
    : [];
  const equippedLower = new Set(equipped_spirit_gems.map((n) => n.toLowerCase()));

  const pool = basePool.filter((s) => {
    if (!hasCustomSkills && s.archetypes && !s.archetypes.includes(archetype)) {
      return false;
    }
    if (build && !hasCustomSkills) {
      if (s.ascendancies?.length) {
        const asc = build.ascendancy.trim().toLowerCase();
        if (!s.ascendancies.some((a) => a.toLowerCase() === asc)) {
          return false;
        }
      }
      if (equippedLower.has(s.name.toLowerCase())) return false;
      if (s.aliases?.some((a) => equippedLower.has(a.toLowerCase()))) return false;
    }
    return true;
  });

  const cap = currently_free_spirit;
  const n = pool.length;

  // DP table: dp[i][w] = max value using first i skills with budget w; ties break toward lower Spirit cost.
  const dp: number[][] = Array.from({ length: n + 1 }, () => new Array(cap + 1).fill(0));
  const dpCost: number[][] = Array.from({ length: n + 1 }, () => new Array(cap + 1).fill(0));
  for (let i = 1; i <= n; i++) {
    const sk = pool[i - 1]!;
    const val = scoreOf(sk, objective);
    for (let w = 0; w <= cap; w++) {
      dp[i]![w] = dp[i - 1]![w]!;
      dpCost[i]![w] = dpCost[i - 1]![w]!;
      if (sk.cost <= w) {
        const take = dp[i - 1]![w - sk.cost]! + val;
        const takeCost = dpCost[i - 1]![w - sk.cost]! + sk.cost;
        if (
          take > dp[i]![w]! + 1e-9 ||
          (Math.abs(take - dp[i]![w]!) <= 1e-9 && takeCost < dpCost[i]![w]!)
        ) {
          dp[i]![w] = take;
          dpCost[i]![w] = takeCost;
        }
      }
    }
  }

  // Reconstruct selected items
  const selected: SpiritSkillOption[] = [];
  let rem = cap;
  for (let i = n; i >= 1; i--) {
    const sk = pool[i - 1]!;
    if (
      sk.cost <= rem &&
      Math.abs(dp[i]![rem]! - (dp[i - 1]![rem - sk.cost]! + scoreOf(sk, objective))) <= 1e-9 &&
      dpCost[i]![rem]! === dpCost[i - 1]![rem - sk.cost]! + sk.cost &&
      (dp[i]![rem]! > dp[i - 1]![rem]! + 1e-9 || dpCost[i]![rem]! < dpCost[i - 1]![rem]!)
    ) {
      selected.push({
        name: sk.name,
        cost: sk.cost,
        dpsValue: sk.dpsValue,
        ehpValue: sk.ehpValue,
        ...(sk.category ? { category: sk.category } : {}),
      });
      rem -= sk.cost;
    }
  }
  selected.reverse();

  const recommendedCost = selected.reduce((s, x) => s + x.cost, 0);
  const used_spirit = currently_reserved_spirit + recommendedCost;
  const free_spirit = Math.max(0, max_spirit - used_spirit);
  const total_value = Math.round(dp[n]![cap]! * 10) / 10;

  // Compute exact next breakpoint: positive-value unselected skill needing the fewest additional Spirit points
  const chosenNames = new Set(selected.map((s) => s.name));
  const actualUsed = rawReserved + recommendedCost;
  const deficit = spirit_deficit ?? 0;
  const unselected = pool
    .filter((s) => !chosenNames.has(s.name) && scoreOf(s, objective) > 0)
    .map((s) => ({
      skill: s.name,
      spirit_needed_total: actualUsed + s.cost,
      additional_spirit_needed: Math.max(1, s.cost + deficit - free_spirit),
      value_gain: Math.round(scoreOf(s, objective) * 10) / 10,
    }))
    .sort((a, b) => a.additional_spirit_needed - b.additional_spirit_needed || b.value_gain - a.value_gain);

  const notes: string[] = [];
  if (build?.questRewardNote && input.maxSpirit === undefined) {
    notes.push(build.questRewardNote);
  }
  if (wsAnalysis?.hasWsSpiritSplit && !hasExplicitReserved) {
    if (buildReportedReserved !== undefined && buildReportedReserved !== rawReserved) {
      const summary = wsAnalysis.trackedSets
        .map((ws) => `WS${ws}: ${wsAnalysis.bySet[ws].rawReserved}`)
        .join(", ");
      notes.push(
        `Weapon-set Spirit split detected (${summary} reserved); using active Weapon Set ${activeWs} instead of PoB2's combined SpiritUnreserved (${buildReportedReserved} reserved across sets/supports).`,
      );
    }
    if (wsAnalysis.uncatalogedCostGems.length > 0) {
      notes.push(
        `Base Spirit cost not cataloged for: ${wsAnalysis.uncatalogedCostGems.join(", ")}; per-weapon-set reservation excludes uncataloged gem costs.`,
      );
    }
  }

  const warnings: string[] = [];
  if (wsAnalysis?.hasWsSpiritSplit && wsAnalysis.sharedAllSetGems.length > 0) {
    const setsLabel = wsAnalysis.trackedSets.map((ws) => `WS${ws}`).join(" + ");
    warnings.push(
      `Spirit skill(s) enabled across all weapon sets (${setsLabel}) alongside weapon-set-specific Spirit reservations: ${wsAnalysis.sharedAllSetGems.join(", ")}. Verify this is intentional and not accidental drain on another weapon set.`,
    );
  }

  const per_weapon_set =
    wsAnalysis && (wsAnalysis.hasWsSpiritSplit || build?.activeWeaponSet !== undefined)
      ? {
          active_weapon_set: activeWs,
          weapon_sets: Object.fromEntries(
            wsAnalysis.trackedSets.map((ws) => {
              if (wsAnalysis.hasWsSpiritSplit) {
                const entry = wsAnalysis.bySet[ws];
                return [
                  String(ws),
                  {
                    reserved_spirit: entry.reserved_spirit,
                    free_spirit: entry.free_spirit,
                    ...(entry.spirit_deficit !== undefined ? { spirit_deficit: entry.spirit_deficit } : {}),
                    equipped_spirit_gems: entry.equipped_spirit_gems,
                  },
                ];
              }
              return [
                String(ws),
                {
                  reserved_spirit: currently_reserved_spirit,
                  free_spirit: currently_free_spirit,
                  ...(spirit_deficit !== undefined ? { spirit_deficit } : {}),
                  equipped_spirit_gems,
                },
              ];
            }),
          ),
        }
      : undefined;

  return {
    build_aware,
    archetype,
    max_spirit,
    currently_reserved_spirit,
    currently_free_spirit,
    ...(spirit_deficit !== undefined ? { spirit_deficit } : {}),
    equipped_spirit_gems,
    used_spirit,
    free_spirit,
    objective,
    selected,
    total_value,
    ...(notes.length ? { notes } : {}),
    ...(warnings.length ? { warnings } : {}),
    ...(per_weapon_set ? { per_weapon_set } : {}),
    next_breakpoint: unselected[0] ?? null,
  };
}

/**
 * Convenience wrapper for build-aware Spirit optimization directly from a parsed PoB2 build.
 */
export function solveBuildSpirit(
  build: ParsedPobBuild,
  opts: {
    objective?: "balanced" | "dps" | "ehp";
    archetype?: SpiritArchetype;
    reservedSpirit?: number;
    skills?: readonly SpiritSkillOption[];
  } = {},
): SpiritKnapsackResult {
  return solveSpiritKnapsack({
    build,
    objective: opts.objective,
    archetype: opts.archetype,
    reservedSpirit: opts.reservedSpirit,
    skills: opts.skills,
  });
}
