import { loadSkillScalingPack10, type SkillScalingEntry10 } from "../data/gamedata.js";
import { DEFAULT_EX_PER_DIV } from "../economy/divineRate.js";
import { fetchPoe2ScoutPrices, type FetcherOptions } from "../meta/fetchers.js";
import { buildTrade2SearchUrl, DEFAULT_POE2_LEAGUE } from "../trade/url.js";
import { list, pctChange, resolveEngine, runOp } from "./engine.js";
import {
  decodePobCodeToXml,
  extractBuildDps,
  parsePobBuild,
  type ParsedPobBuild,
  type PobJewelSlot,
} from "./parser.js";
import { analyzePobTree, lookupTreeNode, type PobTreeAnalysis } from "./tree.js";
import {
  solveHistoricJewelSeeds,
  type HistoricJewelSolveParams,
  type HistoricJewelSolveResult,
} from "./historicJewels.js";

export type JewelDamageFocus =
  | "cold"
  | "fire"
  | "lightning"
  | "physical"
  | "chaos"
  | "dot"
  | "minion"
  | "spell"
  | "attack";

export interface JewelRecommendParams {
  /** PoB share code, pobb.in/raw XML, or XML string. Optional when ascendancy/skill are provided. */
  code_or_xml?: string;
  /** Pre-parsed PoB build (alternative to code_or_xml). */
  build?: ParsedPobBuild;
  /** Ascendancy name (e.g. "Deadeye", "Stormweaver", "Blood Mage"). */
  ascendancy?: string;
  /** Main skill name (e.g. "Ice Shot", "Lightning Arrow", "Spark"). */
  skill?: string;
  /** Explicit damage focus override (e.g. "cold", "fire", "lightning", "physical", "chaos", "dot"). */
  damage_focus?: "cold" | "fire" | "lightning" | "physical" | "chaos" | "dot";
  /** Optimization focus: "balanced" (default), "dps", or "ehp". */
  focus?: "balanced" | "dps" | "ehp";
  /** Optional budget cap in Divine Orbs. */
  budget_div?: number;
  /** PoE2 trade league. */
  league?: string;
  /** Exalted-to-Divine ratio used when converting prices. */
  ex_per_div?: number;
  /** Optional passive tree jewel socket nodeId to simulate in PoB what-if. */
  target_node_id?: number;
  /** Max passive points to consider when evaluating nearby unallocated jewel sockets (default 8). */
  max_socket_points?: number;
  /** Max recommendations to return (default 6, max 15). */
  limit?: number;
  /** Run PoB engine what-if calculations when an engine is configured and XML is available (default true). */
  execute?: boolean;
  /** Fetch live poe2scout prices when available (default false for offline determinism). */
  live_prices?: boolean;
  /** Price overrides in divines keyed by jewel id or lowercase name. */
  price_overrides?: Record<string, number>;
  /** Optional clean-room Heroic Tragedy / Undying Hate seed solver request. */
  historic_jewel?: Omit<HistoricJewelSolveParams, "dataPath">;
  /** Custom data directory path. */
  dataPath?: string;
  /** Engine environment override (tests). */
  env?: Record<string, string | undefined>;
}

export interface EvaluatedTimelessJewel {
  kind: "heroic_tragedy" | "undying_hate";
  leader: string | null;
  seed: number | null;
  trade_stat_id: string | null;
  desecrated: boolean;
}

export interface EvaluatedEquippedJewel {
  node_id: number;
  socket_name: string;
  name: string;
  base: string;
  rarity: string;
  ilvl: number;
  mods: string[];
  score: number;
  flags: string[];
  status: "strong" | "ok" | "weak" | "empty";
  sinister_socket?: boolean;
  timeless_jewel?: EvaluatedTimelessJewel;
}

export interface TimelessJewelLeaderGuidance {
  leader: string;
  stat_id: string;
  archetype_hint: string;
  recommended_for_build: boolean;
  trade_url: string;
  unresolved_trade_stats: string[];
}

export interface TimelessJewelEntryGuidance {
  name: "Heroic Tragedy" | "Undying Hate";
  faction: "Kalguur" | "Abyssals";
  sinister_socket_compatible: false;
  deterministic_seeds: true;
  desecration_warning?: string;
  recommended_leaders: string[];
  trade_url: string;
  unresolved_trade_stats: string[];
  leaders: TimelessJewelLeaderGuidance[];
  notes: string[];
}

export interface TimelessJewelGuidance {
  seed_browser_url: string;
  trade2_chunking_note: string;
  jewels: TimelessJewelEntryGuidance[];
}

export interface JewelRecommendation {
  id: string;
  name: string;
  rarity: "unique" | "rare";
  base_type: string;
  limited_to_1: boolean;
  already_equipped: boolean;
  fit_score: number;
  estimated_dps_delta_pct: number | null;
  estimated_ehp_delta_pct: number | null;
  calculation_method: "pob_engine" | "archetype_scored";
  estimated_cost_div: number;
  price_source: "poe2scout" | "override" | "offline_tier_estimate";
  within_budget: boolean;
  target_mods: string[];
  why: string;
  poe2_1_0_notes: string[];
  trade_url: string;
  unresolved_trade_stats: string[];
}

export interface UnallocatedJewelSocketEvaluation {
  node_id: number;
  socket_name: string;
  points: number;
  path_ids: number[];
  path_names: string[];
  sinister_socket?: boolean;
  jewel_probed?: string;
  path_dps_delta_pct: number;
  total_dps_delta_pct: number;
  total_ehp_delta_pct: number;
  dps_per_point: number;
  best_elsewhere?: Array<{
    points: number;
    node_id: number;
    name: string;
    dps_delta_pct: number;
    ehp_delta_pct: number;
    dps_per_point: number;
  }>;
}

export interface JewelRecommendResult {
  build: {
    className: string;
    ascendancy: string;
    level: number;
    mainSkill: string | null;
    is_ci: boolean;
    is_burst_or_non_as: boolean;
    damage_focus: JewelDamageFocus[];
    empty_sockets: number;
    occupied_sockets: number;
  };
  budget_div: number | null;
  league: string;
  calculation: "pob_engine" | "archetype_scored";
  equipped_jewels: EvaluatedEquippedJewel[];
  /** Engine only: opportunity cost of nearby global-reachable unallocated jewel sockets. */
  unallocated_sockets?: UnallocatedJewelSocketEvaluation[];
  recommendations: JewelRecommendation[];
  over_budget_alternatives: JewelRecommendation[];
  timeless_jewel_guidance: TimelessJewelGuidance;
  historic_jewel_solution?: HistoricJewelSolveResult;
  poe2_1_0_rules: string[];
  warnings: string[];
}

interface BuildProfile {
  className: string;
  ascendancy: string;
  level: number;
  mainSkill: string | null;
  isCi: boolean;
  damageFocus: Set<JewelDamageFocus>;
  isBowOrProj: boolean;
  isSpell: boolean;
  isAttack: boolean;
  isBurstOrNonAs: boolean;
  needsSpirit: boolean;
}

interface CandidateTemplate {
  id: string;
  name: string;
  rarity: "unique" | "rare";
  base_type: string;
  limited_to_1: boolean;
  unique_key?: string;
  /** Offline baseline price in divines. */
  default_cost_div: number;
  /** Base fit score before build-specific bonuses. */
  base_score: number;
  build_mods: (p: BuildProfile, budgetDiv: number | null) => {
    target_mods: string[];
    trade_stats: string[];
    pob_item_text: string;
    score_bonus: number;
    why: string;
    notes: string[];
  };
}

interface EngineItemsBatchResult {
  base?: { dps?: number; ehp?: number; spirit?: number };
  items?: unknown;
}

interface EngineUnallocatedPassivesResult {
  base?: { dps?: number; ehp?: number };
  unallocated_sockets?: unknown;
  best_elsewhere?: unknown;
}

export const POE2_1_0_JEWEL_RULES: readonly string[] = [
  "Jewels can no longer roll Critical Hit Chance, weapon-specific Attack Speed (only global Attack Speed), weapon/skill-specific Critical Damage Bonus, Bleeding on Hit, Blind on Hit, Daze on Hit, Incision on Hit, or Poison Chance.",
  "All Radius Jewel radii (including Against the Darkness and Controlled Metamorphosis) were reduced by 30% in PoE2 1.0.0; Against the Darkness grants +6-8 Spirit on Notables in radius (down from +8-12).",
  "Ancient Liquid Despair grants Ailment Magnitude on Emeralds and Skill Effect Duration on Sapphires; Concentrated Liquid Fear grants global Critical Hit Damage on all Jewels.",
  "Sinister Jewel Sockets (such as Zarokh's Gift, node #11184) have no radius and reject Unique jewels — socket a Rare jewel there and place Unique jewels in a normal Jewel Socket.",
  "PoE2 1.0.0 places 63 Jewel Sockets behind Notables/connectors rather than main stat highways.",
  "Timeless Jewels — Heroic Tragedy (Kalguur: Vorana, Medved, Olroth) and Undying Hate (Abyss: Amanamu, Kulemak, Kurgal, Tecrod, Ulaman) — use deterministic seeds that rewrite passives in radius; never place them in Sinister Jewel Sockets (unique radius jewels), and beware that desecrating Undying Hate makes it unstable (can brick or destroy the jewel).",
];

interface TimelessLeaderMeta {
  kind: "heroic_tragedy" | "undying_hate";
  leader: string;
  stat_id: string;
  archetype_hint: string;
}

const TIMELESS_LEADERS: readonly TimelessLeaderMeta[] = [
  {
    kind: "heroic_tragedy",
    leader: "Vorana",
    stat_id: "explicit.stat_3418580811|21",
    archetype_hint: "Kalguur line — Energy Shield, caster, and STR/INT hybrid defences",
  },
  {
    kind: "heroic_tragedy",
    leader: "Medved",
    stat_id: "explicit.stat_3418580811|22",
    archetype_hint: "Kalguur line — Armour, melee/attack, and Physical archetypes",
  },
  {
    kind: "heroic_tragedy",
    leader: "Olroth",
    stat_id: "explicit.stat_3418580811|23",
    archetype_hint: "Kalguur line — INT, Evasion, and elemental/crit scaling",
  },
  {
    kind: "undying_hate",
    leader: "Amanamu",
    stat_id: "explicit.stat_3418580811|24",
    archetype_hint: "Abyssal tribute — minion, DoT, Chaos, and ailment archetypes",
  },
  {
    kind: "undying_hate",
    leader: "Kulemak",
    stat_id: "explicit.stat_3418580811|25",
    archetype_hint: "Abyssal tribute — empowered Abyss, caster, curse, and Chaos-hybrid builds",
  },
  {
    kind: "undying_hate",
    leader: "Kurgal",
    stat_id: "explicit.stat_3418580811|26",
    archetype_hint: "Abyssal tribute — spell, mana, Energy Shield, and elemental caster builds",
  },
  {
    kind: "undying_hate",
    leader: "Tecrod",
    stat_id: "explicit.stat_3418580811|27",
    archetype_hint: "Abyssal tribute — Life, melee/attack, and Physical bruiser archetypes",
  },
  {
    kind: "undying_hate",
    leader: "Ulaman",
    stat_id: "explicit.stat_3418580811|28",
    archetype_hint: "Abyssal tribute — Evasion, projectile, crit, and attack archetypes",
  },
];

const TIMELESS_LEADER_BY_NAME = new Map<string, TimelessLeaderMeta>(
  TIMELESS_LEADERS.map((entry) => [entry.leader.toLowerCase(), entry]),
);

const TIMELESS_SEED_BROWSER_URL = "https://app.solvedexile.com";
const UNDYING_HATE_DESECRATION_WARNING =
  "Undying Hate is unstable under desecration — desecrating it can brick or destroy the jewel, and already-desecrated rolls carry high mod variance. Verify exact rolled modifiers before buying or crafting.";

function parseEquippedTimelessJewel(
  jewel: PobJewelSlot,
  mods: string[],
): EvaluatedTimelessJewel | null {
  const nameLower = jewel.name.toLowerCase();
  const modsText = mods.join("\n");

  let kind: EvaluatedTimelessJewel["kind"] | null = null;
  if (
    nameLower.includes("heroic tragedy") ||
    /conquered by the kalguur|songworthy deeds by the line of/i.test(modsText)
  ) {
    kind = "heroic_tragedy";
  } else if (
    nameLower.includes("undying hate") ||
    /conquered by the abyssals|defilement of .* souls? in tribute to/i.test(modsText)
  ) {
    kind = "undying_hate";
  }
  if (!kind) return null;

  let leader: string | null = null;
  let seed: number | null = null;

  if (kind === "heroic_tragedy") {
    const full = modsText.match(
      /remembrancing\s+(\d[\d,]*)\s+songworthy\s+deeds\s+by\s+the\s+line\s+of\s+(vorana|medved|olroth)/i,
    );
    if (full) {
      const parsedSeed = Number(full[1]!.replace(/,/g, ""));
      seed = Number.isFinite(parsedSeed) ? parsedSeed : null;
      leader = TIMELESS_LEADER_BY_NAME.get(full[2]!.toLowerCase())?.leader ?? null;
    } else {
      const leaderOnly = modsText.match(/\bline\s+of\s+(vorana|medved|olroth)\b/i);
      if (leaderOnly) {
        leader = TIMELESS_LEADER_BY_NAME.get(leaderOnly[1]!.toLowerCase())?.leader ?? null;
      }
    }
  } else {
    const full = modsText.match(
      /glorifying\s+the\s+defilement\s+of\s+(\d[\d,]*)\s+souls?\s+in\s+tribute\s+to\s+(amanamu|kulemak|kurgal|tecrod|ulaman)/i,
    );
    if (full) {
      const parsedSeed = Number(full[1]!.replace(/,/g, ""));
      seed = Number.isFinite(parsedSeed) ? parsedSeed : null;
      leader = TIMELESS_LEADER_BY_NAME.get(full[2]!.toLowerCase())?.leader ?? null;
    } else {
      const leaderOnly = modsText.match(/\btribute\s+to\s+(amanamu|kulemak|kurgal|tecrod|ulaman)\b/i);
      if (leaderOnly) {
        leader = TIMELESS_LEADER_BY_NAME.get(leaderOnly[1]!.toLowerCase())?.leader ?? null;
      }
    }
  }

  const statId = leader ? (TIMELESS_LEADER_BY_NAME.get(leader.toLowerCase())?.stat_id ?? null) : null;
  const desecrated = mods.some((m) => {
    if (/desecration\s+makes\s+this\s+item\s+unstable/i.test(m)) return false;
    return /\{desecrated\}|\bdesecrated\b/i.test(m);
  });

  return {
    kind,
    leader,
    seed,
    trade_stat_id: statId,
    desecrated,
  };
}

function recommendedTimelessLeaders(
  kind: "heroic_tragedy" | "undying_hate",
  profile: BuildProfile,
): string[] {
  const ascClass = `${profile.ascendancy} ${profile.className}`.toLowerCase();
  const picks: string[] = [];

  if (kind === "heroic_tragedy") {
    if (
      profile.isBowOrProj ||
      profile.damageFocus.has("cold") ||
      profile.damageFocus.has("lightning") ||
      /deadeye|pathfinder|invoker|acolyte|monk|ranger|huntress|amazon|infiltrator|shadow/.test(ascClass)
    ) {
      picks.push("Olroth");
    }
    if (profile.isCi || (profile.isSpell && !profile.isAttack) || /stormweaver|chronomancer|sorceress|witch|oracle|druid/.test(ascClass)) {
      picks.push("Vorana");
    }
    if (
      profile.damageFocus.has("physical") ||
      profile.damageFocus.has("fire") ||
      (profile.isAttack && !profile.isBowOrProj && !profile.isCi) ||
      /titan|warbringer|smith|warrior|duelist|mercenary|witchhunter/.test(ascClass)
    ) {
      picks.push("Medved");
    }
    return picks.length > 0 ? [...new Set(picks)] : ["Olroth", "Vorana"];
  }

  if (
    profile.damageFocus.has("minion") ||
    profile.damageFocus.has("chaos") ||
    profile.damageFocus.has("dot") ||
    /infernalist|lich|acolyte|chayula|pathfinder/.test(ascClass)
  ) {
    picks.push("Amanamu");
  }
  if (
    profile.isSpell ||
    profile.isCi ||
    /stormweaver|chronomancer|sorceress|witch|oracle|druid/.test(ascClass)
  ) {
    picks.push("Kurgal");
    if (profile.damageFocus.has("chaos") || profile.damageFocus.has("dot") || /lich|blood mage|infernalist|witch/.test(ascClass)) {
      picks.push("Kulemak");
    }
  }
  if (profile.isAttack && profile.isBowOrProj) {
    picks.push("Ulaman");
  }
  if (
    profile.isAttack &&
    !profile.isBowOrProj &&
    !profile.isCi &&
    (profile.damageFocus.has("physical") || profile.damageFocus.has("fire") || /titan|warbringer|smith|warrior|duelist/.test(ascClass))
  ) {
    picks.push("Tecrod");
  }
  return picks.length > 0 ? [...new Set(picks)] : ["Kulemak", "Amanamu"];
}

function safeTimelessTradeUrl(
  uniqueName: "Heroic Tragedy" | "Undying Hate",
  statIds: string[],
  league: string,
  budgetDiv: number | null,
  mode: "all" | "any",
): { url: string; unresolved: string[] } {
  const filterEntries = statIds.map((id) => ({ id }));
  try {
    const res = buildTrade2SearchUrl(
      {
        category: "jewel",
        league,
        rarity: "unique",
        unique_name: uniqueName,
        ...(mode === "any" && filterEntries.length > 1
          ? { any_stats: filterEntries, min_any_match: 1 }
          : filterEntries.length > 0
            ? { stats: filterEntries }
            : {}),
        ...(budgetDiv !== null ? { max_price: { amount: budgetDiv, currency: "divine" } } : {}),
      },
      league,
    );
    return { url: res.url, unresolved: res.unresolved_stats ?? [] };
  } catch {
    const fallback = buildTrade2SearchUrl(
      {
        category: "jewel",
        league,
        rarity: "unique",
        unique_name: uniqueName,
        ...(budgetDiv !== null ? { max_price: { amount: budgetDiv, currency: "divine" } } : {}),
      },
      league,
    );
    return { url: fallback.url, unresolved: statIds };
  }
}

function buildTimelessJewelGuidance(
  profile: BuildProfile,
  league: string,
  budgetDiv: number | null,
): TimelessJewelGuidance {
  const specs: Array<{
    kind: "heroic_tragedy" | "undying_hate";
    name: "Heroic Tragedy" | "Undying Hate";
    faction: "Kalguur" | "Abyssals";
    desecration_warning?: string;
    notes: string[];
  }> = [
    {
      kind: "heroic_tragedy",
      name: "Heroic Tragedy",
      faction: "Kalguur",
      notes: [
        "Deterministic seed rewrites passives in radius; never buy blind without checking the exact socket + seed.",
        "Unique radius jewel — incompatible with Sinister Jewel Sockets (such as Zarokh's Gift, #11184).",
      ],
    },
    {
      kind: "undying_hate",
      name: "Undying Hate",
      faction: "Abyssals",
      desecration_warning: UNDYING_HATE_DESECRATION_WARNING,
      notes: [
        "Deterministic seed/Tribute count rewrites passives in radius; check the exact leader line and Tribute count before buying.",
        "Unique radius jewel — incompatible with Sinister Jewel Sockets (such as Zarokh's Gift, #11184).",
      ],
    },
  ];

  const jewels: TimelessJewelEntryGuidance[] = specs.map((spec) => {
    const recLeaders = recommendedTimelessLeaders(spec.kind, profile);
    const recSet = new Set(recLeaders.map((l) => l.toLowerCase()));
    const leaderMetas = TIMELESS_LEADERS.filter((m) => m.kind === spec.kind);
    const leaders: TimelessJewelLeaderGuidance[] = leaderMetas.map((m) => {
      const link = safeTimelessTradeUrl(spec.name, [m.stat_id], league, budgetDiv, "all");
      return {
        leader: m.leader,
        stat_id: m.stat_id,
        archetype_hint: m.archetype_hint,
        recommended_for_build: recSet.has(m.leader.toLowerCase()),
        trade_url: link.url,
        unresolved_trade_stats: link.unresolved,
      };
    });
    const recommendedStatIds = leaderMetas
      .filter((m) => recSet.has(m.leader.toLowerCase()))
      .map((m) => m.stat_id);
    const combinedLink = safeTimelessTradeUrl(
      spec.name,
      recommendedStatIds.length > 0 ? recommendedStatIds : leaderMetas.map((m) => m.stat_id),
      league,
      budgetDiv,
      "any",
    );

    return {
      name: spec.name,
      faction: spec.faction,
      sinister_socket_compatible: false,
      deterministic_seeds: true,
      ...(spec.desecration_warning ? { desecration_warning: spec.desecration_warning } : {}),
      recommended_leaders: recLeaders,
      trade_url: combinedLink.url,
      unresolved_trade_stats: combinedLink.unresolved,
      leaders,
      notes: spec.notes,
    };
  });

  return {
    seed_browser_url: TIMELESS_SEED_BROWSER_URL,
    trade2_chunking_note:
      "Trade2 caps stat filters per query — after browsing exact seeds in https://app.solvedexile.com, chunk seed lists into any_stats batches with min_any_match: 1 (or K for at-least-K-of-N matching).",
    jewels,
  };
}

export const SINISTER_JEWEL_SOCKET_IDS: ReadonlySet<number> = new Set([
  11184, // Zarokh's Gift
  3367,
  23960,
  26178,
  39087,
  62152,
]);

const NON_AS_SCALING_SKILL_RE =
  /\b(?:eviscerate|hammer of the gods|perfect strike|seismic cry|infernal cry|ancestral cry|rallying cry|fortifying cry|plasma blast|supercharged slam|furious slam|rolling slam|leap slam|sunder|crushing fist|vengeful cry|retaliation|counterattack|flicker strike|falling thunder|snipe|guillotine|blood hunt|warcry|bleed)\b/i;

const NON_AS_SCALING_SUPPORT_RE =
  /\b(?:fist of war|retaliation|cast on |triggered|trigger|hourglass)\b/i;

/**
 * Returns true when a passive-tree jewel socket is a Sinister Jewel Socket
 * (such as Zarokh's Gift, node #11184, which has no radius and rejects Unique jewels).
 */
export function isSinisterJewelSocket(
  nodeId: number,
  opts?: {
    socketName?: string;
    nodeStats?: string[];
    noRadius?: boolean;
    dataPath?: string;
  },
): boolean {
  if (opts?.noRadius === true) return true;
  if (SINISTER_JEWEL_SOCKET_IDS.has(nodeId)) return true;
  if (opts?.socketName && /\b(?:sinister|zarokh'?s\s+gift)\b/i.test(opts.socketName)) return true;
  if (opts?.nodeStats?.some((st) => /\bsinister\s+jewel\s+socket\b/i.test(st))) return true;
  try {
    const node = lookupTreeNode(nodeId, { dataPath: opts?.dataPath });
    if (node) {
      if ((node as { noRadius?: boolean }).noRadius === true) return true;
      if (/\b(?:sinister|zarokh'?s\s+gift)\b/i.test(node.name)) return true;
      if (node.stats.some((st) => /\bsinister\s+jewel\s+socket\b/i.test(st))) return true;
    }
  } catch {
    // Tree pack unavailable in isolated tests; fall back to ID/name/flag checks above.
  }
  return false;
}

/**
 * Detects burst, cooldown, charge-gated, retaliation, warcry, slam, or bleed-dominant
 * skills where Attack Speed is over-valued compared to per-hit damage, +gem levels,
 * Crit/Ailment magnitude, Rarity, Survivability, and Movement Speed.
 */
export function isBurstOrNonAsScalingSkill(
  skillName: string | null | undefined,
  opts?: {
    dominantProfile?: string;
    mainSkillGroupGems?: Array<{ name: string; enabled: boolean; isSupport?: boolean }>;
    stats?: Record<string, number>;
  },
): boolean {
  const s = (skillName ?? "").trim();
  if (s && (NON_AS_SCALING_SKILL_RE.test(s) || /\bslam\b/i.test(s))) return true;
  if (opts?.dominantProfile === "bleed_dot") return true;
  if (opts?.mainSkillGroupGems?.some((g) => g.enabled && NON_AS_SCALING_SUPPORT_RE.test(g.name))) return true;
  if (opts?.stats) {
    const cd = opts.stats.Cooldown ?? opts.stats.CooldownTime;
    if (typeof cd === "number" && Number.isFinite(cd) && cd >= 1.5) return true;
  }
  return false;
}

const REMOVED_JEWEL_MOD_PATTERNS: Array<{ re: RegExp; label: string }> = [
  { re: /critical hit chance/i, label: "legacy_crit_chance_removed_in_1_0" },
  { re: /bleeding on hit|chance to bleed/i, label: "legacy_bleed_on_hit_removed_in_1_0" },
  { re: /poison on hit|chance to poison/i, label: "legacy_poison_on_hit_removed_in_1_0" },
  { re: /attack speed with (bows|spears|maces|crossbows|quarterstaves|axes|swords)/i, label: "legacy_weapon_specific_as_removed_in_1_0" },
];

const AFFINITY_BY_ELEMENT: Record<"cold" | "fire" | "lightning" | "physical" | "chaos", string[]> = {
  cold: ["Grants Greater Glacial Affinity", "Grants Moderate Glacial Affinity", "Grants Lesser Glacial Affinity"],
  fire: ["Grants Greater Volcanic Affinity", "Grants Moderate Volcanic Affinity", "Grants Lesser Volcanic Affinity"],
  lightning: ["Grants Greater Storm Affinity", "Grants Moderate Storm Affinity", "Grants Lesser Storm Affinity"],
  physical: ["Grants Greater Brutal Affinity", "Grants Moderate Brutal Affinity", "Grants Lesser Brutal Affinity"],
  chaos: ["Grants Greater Decay Affinity", "Grants Moderate Decay Affinity", "Grants Lesser Decay Affinity"],
};

function primaryElement(focus: Set<JewelDamageFocus>): "cold" | "fire" | "lightning" | "physical" | "chaos" {
  for (const el of ["cold", "fire", "lightning", "chaos", "physical"] as const) {
    if (focus.has(el)) return el;
  }
  return "cold";
}

function inferSkillScaling(skillName: string | null, dataPath?: string): SkillScalingEntry10 | null {
  if (!skillName) return null;
  const pack = loadSkillScalingPack10(dataPath);
  const needle = skillName.trim().toLowerCase();
  return Object.values(pack.skills).find((s) => s.name.toLowerCase() === needle) ?? null;
}

function buildProfileFromInputs(
  params: JewelRecommendParams,
  build: ParsedPobBuild | null,
  tree: PobTreeAnalysis | null,
): BuildProfile {
  const ascendancy = params.ascendancy?.trim() || build?.ascendancy || "Unknown";
  const className = build?.className || inferClassFromAscendancy(ascendancy);
  const level = build?.level || 90;
  const mainSkill = params.skill?.trim() || build?.mainSkill || null;
  const isCi = Boolean(
    tree?.keystones.some((k) => /chaos inoculation/i.test(k.name)) ||
      (build?.stats.Life === 1 && (build?.stats.EnergyShield ?? 0) > 0),
  );

  const damageFocus = new Set<JewelDamageFocus>();
  if (params.damage_focus) damageFocus.add(params.damage_focus);

  const scaling = inferSkillScaling(mainSkill, params.dataPath);
  let isAttack = Boolean(scaling?.isAttack);
  let isSpell = Boolean(scaling?.isSpell);
  let isBowOrProj = false;

  if (scaling) {
    const conv = scaling.physConversion ?? {};
    if ((conv.cold ?? 0) >= 25) damageFocus.add("cold");
    if ((conv.fire ?? 0) >= 25) damageFocus.add("fire");
    if ((conv.lightning ?? 0) >= 25) damageFocus.add("lightning");
    if ((conv.chaos ?? 0) >= 25) damageFocus.add("chaos");
    for (const dt of scaling.damageTypes ?? []) {
      const t = dt.toLowerCase();
      if (t === "cold") damageFocus.add("cold");
      if (t === "fire") damageFocus.add("fire");
      if (t === "lightning") damageFocus.add("lightning");
      if (t === "chaos") damageFocus.add("chaos");
      if (t === "physical") damageFocus.add("physical");
    }
    for (const wt of scaling.weaponTypes ?? []) {
      if (/bow|crossbow/i.test(wt)) isBowOrProj = true;
    }
  }

  const skillLower = (mainSkill ?? "").toLowerCase();
  const ascLower = ascendancy.toLowerCase();
  if (/ice|glacial|frost|freeze|cold|comet|hypothermia/.test(skillLower)) damageFocus.add("cold");
  if (/fire|ignite|flame|ember|incinerate|detonate/.test(skillLower)) damageFocus.add("fire");
  if (/lightning|shock|spark|arc|galvanic|tempest|storm|plasma blast/.test(skillLower)) damageFocus.add("lightning");
  if (/poison|chaos|contagion|essence drain|hexblast/.test(skillLower)) damageFocus.add("chaos");
  if (/bleed|rake|spear|lacerate|bone|shield wall|slam|eviscerate|hammer of the gods|seismic cry|sunder|guillotine|crushing fist/.test(skillLower)) {
    damageFocus.add("physical");
  }
  if (/eviscerate|hammer of the gods|perfect strike|seismic cry|plasma blast|sunder|guillotine|crushing fist/.test(skillLower)) {
    isAttack = true;
  }
  if (/raging spirit|minion|skeleton|zombie|spectre/.test(skillLower)) damageFocus.add("minion");
  if (/shot|arrow|bow|crossbow|galvanic|projectile|spear/.test(skillLower) || /deadeye|pathfinder/.test(ascLower)) {
    isAttack = true;
    isBowOrProj = true;
  }
  if (/stormweaver|chronomancer|infernalist|blood mage/.test(ascLower) && !isAttack) {
    isSpell = true;
  }
  if (/bleed|poison|ignite/.test(skillLower)) damageFocus.add("dot");
  if (isAttack) damageFocus.add("attack");
  if (isSpell) damageFocus.add("spell");

  const dpsInfo = build ? extractBuildDps(build.stats) : null;
  if (dpsInfo?.dominant_profile === "bleed_dot") {
    damageFocus.add("physical");
    damageFocus.add("dot");
  }
  const mainGroup = build
    ? ((build.mainSkillGroup != null ? build.skillGroups[build.mainSkillGroup] : undefined) ??
        build.skillGroups.find((g) => g.enabled && g.gems.some((gm) => gm.name === mainSkill)))
    : undefined;
  const useMainGroupGems = Boolean(mainGroup && (!params.skill?.trim() || params.skill.trim().toLowerCase() === (build?.mainSkill ?? "").toLowerCase()));
  const isBurstOrNonAs = isBurstOrNonAsScalingSkill(mainSkill, {
    dominantProfile: dpsInfo?.dominant_profile,
    mainSkillGroupGems: useMainGroupGems ? mainGroup?.gems : undefined,
    stats: build?.stats,
  });

  if (!damageFocus.has("cold") && !damageFocus.has("fire") && !damageFocus.has("lightning") && !damageFocus.has("chaos") && !damageFocus.has("physical")) {
    damageFocus.add(isBowOrProj ? "cold" : "physical");
  }

  const needsSpirit = Boolean(
    (build?.stats.SpiritUnreserved !== undefined && build.stats.SpiritUnreserved < 30) ||
      damageFocus.has("minion") ||
      isAttack,
  );

  return {
    className,
    ascendancy,
    level,
    mainSkill,
    isCi,
    damageFocus,
    isBowOrProj,
    isSpell,
    isAttack,
    isBurstOrNonAs,
    needsSpirit,
  };
}

function inferClassFromAscendancy(ascendancy: string): string {
  const a = ascendancy.toLowerCase();
  if (/deadeye|pathfinder/.test(a)) return "Ranger";
  if (/stormweaver|chronomancer/.test(a)) return "Sorceress";
  if (/infernalist|blood mage|lich/.test(a)) return "Witch";
  if (/invoker|acolyte/.test(a)) return "Monk";
  if (/witchhunter|gemling|tactician/.test(a)) return "Mercenary";
  if (/titan|warbringer|smith/.test(a)) return "Warrior";
  if (/amazon|ritualist/.test(a)) return "Huntress";
  return "Unknown";
}

function evaluateEquippedJewel(
  jewel: PobJewelSlot,
  socketName: string,
  profile: BuildProfile,
  opts?: { isSinisterSocket?: boolean },
): EvaluatedEquippedJewel {
  const mods = [...jewel.implicits, ...jewel.explicits];
  const flags: string[] = [];
  let score = 50;
  const timeless = parseEquippedTimelessJewel(jewel, mods);

  if (opts?.isSinisterSocket && (jewel.rarity.toLowerCase() === "unique" || timeless !== null)) {
    flags.push("sinister_socket_rejects_unique");
    if (timeless !== null) {
      flags.push("timeless_jewel_sinister_socket_incompatible");
    }
    score -= 40;
  }

  if (timeless?.kind === "undying_hate" && timeless.desecrated) {
    flags.push("undying_hate_desecrated_unstable_variance");
  }

  if (jewel.rarity.toLowerCase() === "rare" && jewel.ilvl > 0 && jewel.ilvl < 70 && profile.level >= 85) {
    flags.push(`low_ilvl (ilvl ${jewel.ilvl} on lv${profile.level} build)`);
    score -= 15;
  }
  for (const mod of mods) {
    for (const removed of REMOVED_JEWEL_MOD_PATTERNS) {
      if (removed.re.test(mod)) {
        flags.push(removed.label);
        score -= 15;
      }
    }
    if (/spell/i.test(mod) && profile.isAttack && !profile.isSpell) {
      flags.push(`off_profile_spell_mod: ${mod}`);
      score -= 12;
    }
    if (/(maximum life|life regeneration)/i.test(mod) && profile.isCi) {
      flags.push(`dead_life_mod_on_ci: ${mod}`);
      score -= 15;
    }
    const isAttackSpeedMod = /attack speed/i.test(mod);
    if (isAttackSpeedMod && profile.isBurstOrNonAs) {
      flags.push(`low_value_attack_speed_for_burst_skill: ${mod}`);
      score -= 8;
    } else if (
      /(extra cold|cold damage|elemental damage|physical damage|critical damage|movement speed|spirit|level of all .* skills|affinity|magnitude of ailments|rarity of items)/i.test(mod) ||
      (isAttackSpeedMod && !profile.isBurstOrNonAs)
    ) {
      score += 12;
    }
  }
  if (/prism of belief|against the darkness|controlled metamorphosis|pale sovereign|heart of the well/i.test(jewel.name)) {
    score += 18;
  }
  if (mods.length <= 2 && jewel.rarity.toLowerCase() === "rare") {
    flags.push(`only_${mods.length}_mods`);
    score -= 10;
  }

  score = Math.max(0, Math.min(100, score));
  const hasRemovedLegacyMod = flags.some((f) => f.endsWith("_removed_in_1_0"));
  const status: EvaluatedEquippedJewel["status"] =
    flags.includes("sinister_socket_rejects_unique") || flags.length >= 2 || score < 40
      ? "weak"
      : score >= 72 && !hasRemovedLegacyMod
        ? "strong"
        : "ok";

  return {
    node_id: jewel.nodeId,
    socket_name: socketName,
    name: jewel.name,
    base: jewel.base,
    rarity: jewel.rarity,
    ilvl: jewel.ilvl,
    mods,
    score,
    flags,
    status,
    ...(opts?.isSinisterSocket ? { sinister_socket: true } : {}),
    ...(timeless ? { timeless_jewel: timeless } : {}),
  };
}

function buildUniqueTemplates(): CandidateTemplate[] {
  return [
    {
      id: "prism-of-belief",
      name: "Prism of Belief",
      rarity: "unique",
      base_type: "Diamond",
      limited_to_1: true,
      unique_key: "prism of belief",
      default_cost_div: 2.5,
      base_score: 88,
      build_mods: (p, budgetDiv) => {
        const skill = p.mainSkill || "Ice Shot";
        const tier = budgetDiv !== null && budgetDiv < 8 ? 1 : 2;
        const stat = `+${tier} to Level of all ${skill} Skills`;
        return {
          target_mods: [stat],
          trade_stats: [stat],
          pob_item_text: `Rarity: UNIQUE\nPrism of Belief\nDiamond\nLimited to: 1\nImplicits: 0\n${stat}`,
          score_bonus: p.mainSkill ? 10 : 4,
          why: `+${tier} gem level on ${skill} scales base damage and skill scaling multiplicatively in a single socket${tier === 1 ? " (+1 tier keeps cost within budget)" : ""}.`,
          notes: [`Uses Trade2 option-expanded stat "${stat}". Limited to 1.`],
        };
      },
    },
    {
      id: "heart-of-the-well",
      name: "Heart of the Well",
      rarity: "unique",
      base_type: "Diamond",
      limited_to_1: true,
      unique_key: "heart of the well",
      default_cost_div: 3.5,
      base_score: 85,
      build_mods: (p) => {
        const el = primaryElement(p.damageFocus);
        const capEl = el[0]!.toUpperCase() + el.slice(1);
        const extraMod =
          el === "physical" || el === "chaos"
            ? "Gain 12% of Damage as Extra Cold Damage"
            : `Gain 12% of Damage as Extra ${capEl} Damage`;
        const secondMod = p.isBurstOrNonAs
          ? p.damageFocus.has("dot")
            ? "15% increased Magnitude of Ailments you inflict"
            : "12% increased Critical Damage Bonus"
          : p.isAttack
            ? "4% increased Attack Speed"
            : "4% increased Cast Speed";
        const fourthMod = p.isBurstOrNonAs
          ? "Rarity of Items found / +gem/per-hit scaling"
          : "Critical Damage Bonus / Penetration";
        return {
          target_mods: [extraMod, secondMod, "1% increased Movement Speed", fourthMod],
          trade_stats: [extraMod],
          pob_item_text: `Rarity: UNIQUE\nHeart of the Well\nDiamond\nLimited to: 1\nImplicits: 0\n{desecrated}${extraMod}\n{desecrated}${secondMod}\n{desecrated}1% increased Movement Speed`,
          score_bonus: p.damageFocus.has("cold") || p.damageFocus.has("fire") || p.damageFocus.has("lightning") ? 8 : 3,
          why: p.isBurstOrNonAs
            ? `Desecrated Diamond granting ${extraMod}, per-hit/burst scaling (${secondMod}), and Movement Speed — skipping Attack Speed for cooldown/burst skills.`
            : `Desecrated Diamond granting ${extraMod} plus speed/utility in one jewel socket.`,
          notes: [
            "Limited to 1. 2-mod rolls are affordable (~3-4 div); 3-4 perfect desecrated rolls scale much higher.",
            ...(p.isBurstOrNonAs
              ? ["Burst/cooldown/bleed skills over-value Attack Speed; prioritize per-hit damage, Crit/Ailment magnitude, Movement Speed, and Rarity."]
              : []),
          ],
        };
      },
    },
    {
      id: "pale-sovereigns-demand",
      name: "Pale Sovereign's Demand",
      rarity: "unique",
      base_type: "Diamond",
      limited_to_1: true,
      unique_key: "pale sovereign's demand",
      default_cost_div: 2.5,
      base_score: 80,
      build_mods: (p) => {
        const el = primaryElement(p.damageFocus);
        const affinities = AFFINITY_BY_ELEMENT[el];
        return {
          target_mods: affinities,
          trade_stats: [affinities[0]!],
          pob_item_text: `Rarity: UNIQUE\nPale Sovereign's Demand\nDiamond\nLimited to: 1\nImplicits: 0\n${affinities.join("\n")}`,
          score_bonus: el === "cold" || el === "fire" || el === "lightning" ? 7 : 2,
          why: `Stacks ${el} Affinity bonuses (${affinities[0]}) for high elemental scaling at a modest price.`,
          notes: ["Uses Trade2 option-stat filter for Affinity rolls. Limited to 1."],
        };
      },
    },
    {
      id: "against-the-darkness",
      name: "Against the Darkness",
      rarity: "unique",
      base_type: "Time-Lost Diamond",
      limited_to_1: true,
      unique_key: "against the darkness",
      default_cost_div: 12,
      base_score: 84,
      build_mods: (p, budgetDiv) => {
        const el = primaryElement(p.damageFocus);
        const capEl = el[0]!.toUpperCase() + el.slice(1);
        const extraLine =
          el === "physical"
            ? "Small Passive Skills in Radius also grant Gain 4% of Damage as Extra Cold Damage"
            : `Small Passive Skills in Radius also grant Gain 4% of Damage as Extra ${capEl} Damage`;
        const isBudget = budgetDiv !== null && budgetDiv < 8;
        const targetMods = isBudget
          ? ["Notable Passive Skills in Radius also grant +6 to Spirit"]
          : [extraLine, "Notable Passive Skills in Radius also grant +6 to Spirit"];
        return {
          target_mods: targetMods,
          trade_stats: [],
          pob_item_text: `Rarity: UNIQUE\nAgainst the Darkness\nTime-Lost Diamond\nLimited to: 1\nRadius: Medium\nImplicits: 0\nNotable Passive Skills in Radius also grant +7 to Spirit\n${extraLine}`,
          score_bonus: p.needsSpirit ? 8 : 4,
          why: isBudget
            ? "Grants +6-8 Spirit per Notable in radius (check 1.0 reduced radius around your socket)."
            : `Adds +6-8 Spirit on Notables plus Extra ${capEl} Damage on every Small Passive in radius.`,
          notes: ["PoE2 1.0.0 reduced radius by 30% and lowered Spirit roll to +6-8 (was +8-12). Limited to 1."],
        };
      },
    },
    {
      id: "controlled-metamorphosis",
      name: "Controlled Metamorphosis",
      rarity: "unique",
      base_type: "Diamond",
      limited_to_1: true,
      unique_key: "controlled metamorphosis",
      default_cost_div: 8,
      base_score: 78,
      build_mods: () => ({
        target_mods: [
          "Only affects Passives in Medium/Large Ring",
          "Allocates high-value Notables in ring without pathing",
          "-5% to -15% Elemental & Chaos Resistances",
        ],
        trade_stats: [],
        pob_item_text: "Rarity: UNIQUE\nControlled Metamorphosis\nDiamond\nLimited to: 1\nImplicits: 0\n-10% to all Elemental Resistances\n-10% to Chaos Resistance",
        score_bonus: 3,
        why: "Saves 4-8 travel points by allocating disconnected Notables in ring radius, provided your build covers the resistance penalty.",
        notes: ["PoE2 1.0.0 reduced ring radii by 30%; verify exact ring coverage in PoB before buying. Limited to 1."],
      }),
    },
  ];
}

function buildRareTemplates(): CandidateTemplate[] {
  return [
    {
      id: "rare-emerald",
      name: "Rare Emerald (Attack / Cold / Projectile)",
      rarity: "rare",
      base_type: "Emerald",
      limited_to_1: false,
      default_cost_div: 1.5,
      base_score: 76,
      build_mods: (p) => {
        const el = primaryElement(p.damageFocus);
        const capEl = el[0]!.toUpperCase() + el.slice(1);
        const dmgMod = p.isBowOrProj
          ? `#% increased Bow Damage / #% increased ${capEl} Damage`
          : `#% increased ${capEl} Damage`;
        if (p.isBurstOrNonAs) {
          const dotFocused = p.damageFocus.has("dot");
          const mods = [
            dmgMod,
            dotFocused ? "#% increased Magnitude of Ailments you inflict" : "#% increased Critical Damage Bonus (global)",
            dotFocused ? "#% increased Critical Damage Bonus (global)" : "#% increased Rarity of Items found",
            p.isCi ? "#% increased Movement Speed" : "#% increased maximum Life / Movement Speed",
          ];
          const tradeStats = p.damageFocus.has("cold")
            ? ["#% increased Cold Damage", "#% increased Critical Damage Bonus"]
            : dotFocused
              ? ["#% increased Magnitude of Ailments you inflict", "#% increased Critical Damage Bonus"]
              : ["#% increased Critical Damage Bonus"];
          return {
            target_mods: mods,
            trade_stats: tradeStats,
            pob_item_text: `Rarity: RARE\nRecommended Emerald\nEmerald\nImplicits: 0\n15% increased ${capEl} Damage\n18% increased Critical Damage Bonus\n${dotFocused ? "15% increased Magnitude of Ailments you inflict" : "10% increased Rarity of Items found"}`,
            score_bonus: p.isAttack || p.isBowOrProj ? 8 : -8,
            why: `Flexible, budget-friendly burst/per-hit jewel (${capEl} Damage + global Critical Damage Bonus + ${dotFocused ? "Ailment Magnitude" : "Rarity / Movement Speed"} — skips Attack Speed for cooldown/burst skills).`,
            notes: [
              "PoE2 1.0.0: Emeralds cannot roll Critical Hit Chance or weapon-specific Attack Speed.",
              "Burst/cooldown/bleed skills scale poorly with Attack Speed; prioritize per-hit damage, +gem levels, Crit/Ailment magnitude, Rarity, survivability, and Movement Speed.",
            ],
          };
        }
        const speedMod = "#% increased Attack Speed";
        const mods = [
          dmgMod,
          speedMod,
          "#% increased Critical Damage Bonus (global)",
          p.damageFocus.has("dot") ? "#% increased Magnitude of Ailments you inflict" : "#% increased Evasion Rating / Movement Speed",
        ];
        const tradeStats = p.damageFocus.has("cold")
          ? ["#% increased Cold Damage", "#% increased Attack Speed"]
          : ["#% increased Attack Speed"];
        return {
          target_mods: mods,
          trade_stats: tradeStats,
          pob_item_text: `Rarity: RARE\nRecommended Emerald\nEmerald\nImplicits: 0\n15% increased ${capEl} Damage\n5% increased Attack Speed\n18% increased Critical Damage Bonus`,
          score_bonus: p.isAttack || p.isBowOrProj ? 10 : -8,
          why: `Flexible, budget-friendly DPS + speed jewel (${capEl} Damage + global Attack Speed + Critical Damage Bonus).`,
          notes: [
            "PoE2 1.0.0: Emeralds cannot roll Critical Hit Chance or Bow/Spear-specific Attack Speed; roll global Attack Speed and global Critical Damage Bonus instead.",
          ],
        };
      },
    },
    {
      id: "rare-sapphire",
      name: "Rare Sapphire (ES / Elemental / Spell)",
      rarity: "rare",
      base_type: "Sapphire",
      limited_to_1: false,
      default_cost_div: 1.5,
      base_score: 72,
      build_mods: (p) => {
        const el = primaryElement(p.damageFocus);
        const capEl = el[0]!.toUpperCase() + el.slice(1);
        const mods = [
          "#% increased maximum Energy Shield",
          `#% increased ${capEl} Damage`,
          p.isSpell ? "#% increased Cast Speed" : "#% increased Critical Damage Bonus (global)",
          "#% increased Magnitude of Freeze / Shock",
        ];
        const tradeStats = p.isCi
          ? ["#% increased maximum Energy Shield", `#% increased ${capEl} Damage`]
          : [`#% increased ${capEl} Damage`];
        return {
          target_mods: mods,
          trade_stats: tradeStats,
          pob_item_text: `Rarity: RARE\nRecommended Sapphire\nSapphire\nImplicits: 0\n15% increased maximum Energy Shield\n15% increased ${capEl} Damage\n15% increased Critical Damage Bonus`,
          score_bonus: p.isCi || p.isSpell ? 12 : p.damageFocus.has("cold") || p.damageFocus.has("lightning") ? 4 : -5,
          why: p.isCi
            ? `Pairs % maximum Energy Shield with ${capEl} Damage for CI/ES builds.`
            : `Strong ${capEl} Damage and ES/ailment scaling jewel.`,
          notes: ["PoE2 1.0.0: Sapphires cannot roll Critical Hit Chance; Ancient Liquid Despair grants Skill Effect Duration."],
        };
      },
    },
    {
      id: "rare-ruby",
      name: "Rare Ruby (Life / Armour / Fire / Physical)",
      rarity: "rare",
      base_type: "Ruby",
      limited_to_1: false,
      default_cost_div: 1.5,
      base_score: 68,
      build_mods: (p) => {
        const el = primaryElement(p.damageFocus);
        const dmgMod =
          el === "fire"
            ? "#% increased Fire Damage"
            : el === "physical"
              ? "#% increased Physical Damage"
              : "#% increased Attack Damage";
        return {
          target_mods: [
            "#% increased maximum Life",
            dmgMod,
            "#% increased Magnitude of Ailments you inflict",
            "#% increased Armour",
          ],
          trade_stats: [dmgMod],
          pob_item_text: `Rarity: RARE\nRecommended Ruby\nRuby\nImplicits: 0\n5% increased maximum Life\n15% increased Physical Damage\n15% increased Magnitude of Ailments you inflict`,
          score_bonus: !p.isCi && (el === "fire" || el === "physical" || p.damageFocus.has("dot")) ? 12 : -10,
          why: "Provides % maximum Life alongside Fire/Physical/Ailment scaling for Life-based builds.",
          notes: ["Skip Ruby jewels on Chaos Inoculation (CI) builds where % maximum Life is dead."],
        };
      },
    },
  ];
}

function resolvePrice(
  template: CandidateTemplate,
  budgetDiv: number | null,
  overrides?: Record<string, number>,
  scoutPrices?: Map<string, number>,
): { cost_div: number; source: JewelRecommendation["price_source"] } {
  const lowerName = template.name.toLowerCase();
  if (overrides) {
    if (typeof overrides[template.id] === "number") return { cost_div: overrides[template.id]!, source: "override" };
    if (typeof overrides[lowerName] === "number") return { cost_div: overrides[lowerName]!, source: "override" };
  }
  if (scoutPrices && template.rarity === "unique") {
    const live = scoutPrices.get(lowerName);
    if (typeof live === "number" && live > 0) return { cost_div: Math.round(live * 100) / 100, source: "poe2scout" };
  }
  // Adjust tiered uniques (e.g. Against the Darkness single-mod vs double-mod) when budget is constrained
  if (template.id === "against-the-darkness" && budgetDiv !== null && budgetDiv < 8) {
    return { cost_div: 4, source: "offline_tier_estimate" };
  }
  return { cost_div: template.default_cost_div, source: "offline_tier_estimate" };
}

function safeTradeUrl(
  template: CandidateTemplate,
  tradeStats: string[],
  league: string,
  budgetDiv: number | null,
): { url: string; unresolved: string[] } {
  try {
    const res = buildTrade2SearchUrl(
      {
        category: "jewel",
        league,
        rarity: template.rarity,
        ...(template.rarity === "unique" ? { unique_name: template.name } : { base_type: template.base_type }),
        ...(tradeStats.length > 0 ? { stats: tradeStats } : {}),
        ...(budgetDiv !== null ? { max_price: { amount: budgetDiv, currency: "divine" } } : {}),
      },
      league,
    );
    return { url: res.url, unresolved: res.unresolved_stats ?? [] };
  } catch {
    const fallback = buildTrade2SearchUrl(
      {
        category: "jewel",
        league,
        rarity: template.rarity,
        ...(template.rarity === "unique" ? { unique_name: template.name } : { base_type: template.base_type }),
        ...(budgetDiv !== null ? { max_price: { amount: budgetDiv, currency: "divine" } } : {}),
      },
      league,
    );
    return { url: fallback.url, unresolved: tradeStats };
  }
}

/**
 * Evaluate equipped jewels in a PoB build and recommend unique & rare jewels
 * (Prism of Belief, Heart of the Well, Pale Sovereign's Demand, Against the Darkness,
 * Controlled Metamorphosis, Rare Emerald/Sapphire/Ruby) with PoE2 1.0 rules, budget filtering,
 * Trade2 search links, and optional Path of Building what-if calculations.
 */
export async function recommendJewels(
  params: JewelRecommendParams,
  opts: FetcherOptions = {},
): Promise<JewelRecommendResult> {
  const league = params.league?.trim() || DEFAULT_POE2_LEAGUE;
  let exPerDiv = Math.max(
    1,
    typeof params.ex_per_div === "number" && Number.isFinite(params.ex_per_div) && params.ex_per_div > 0
      ? params.ex_per_div
      : DEFAULT_EX_PER_DIV,
  );
  const budgetDiv =
    typeof params.budget_div === "number" && Number.isFinite(params.budget_div) && params.budget_div > 0
      ? params.budget_div
      : null;
  const limit = Math.max(1, Math.min(15, params.limit ?? 6));
  const focus = params.focus ?? "balanced";
  const warnings: string[] = [];

  let xml: string | null = null;
  let build: ParsedPobBuild | null = params.build ?? null;
  if (!build && params.code_or_xml?.trim()) {
    xml = decodePobCodeToXml(params.code_or_xml.trim());
    build = parsePobBuild(xml);
  }
  const tree = build ? analyzePobTree(build, { dataPath: params.dataPath }) : null;
  const profile = buildProfileFromInputs(params, build, tree);

  // Inspect equipped jewels & sockets
  const socketNameById = new Map<number, string>(
    (tree?.jewel_sockets ?? []).map((s) => [s.node_id, s.socket_name]),
  );
  const sinisterSocketIds = new Set<number>();
  for (const s of tree?.jewel_sockets ?? []) {
    if (
      isSinisterJewelSocket(s.node_id, {
        socketName: s.socket_name,
        noRadius: (s as { noRadius?: boolean }).noRadius,
        dataPath: params.dataPath,
      })
    ) {
      sinisterSocketIds.add(s.node_id);
    }
  }
  for (const j of build?.jewels ?? []) {
    if (
      isSinisterJewelSocket(j.nodeId, {
        socketName: socketNameById.get(j.nodeId),
        dataPath: params.dataPath,
      })
    ) {
      sinisterSocketIds.add(j.nodeId);
    }
  }
  if (
    params.target_node_id !== undefined &&
    isSinisterJewelSocket(params.target_node_id, {
      socketName: socketNameById.get(params.target_node_id),
      dataPath: params.dataPath,
    })
  ) {
    sinisterSocketIds.add(params.target_node_id);
  }
  const targetIsSinister =
    params.target_node_id !== undefined && sinisterSocketIds.has(params.target_node_id);

  const equippedJewels: EvaluatedEquippedJewel[] = (build?.jewels ?? []).map((j) =>
    evaluateEquippedJewel(j, socketNameById.get(j.nodeId) ?? `Jewel ${j.nodeId}`, profile, {
      isSinisterSocket: sinisterSocketIds.has(j.nodeId),
    }),
  );
  for (const ej of equippedJewels) {
    if (ej.sinister_socket && (ej.rarity.toLowerCase() === "unique" || ej.timeless_jewel)) {
      warnings.push(
        `Unique jewel "${ej.name}" is socketed in Sinister Jewel Socket #${ej.node_id} (${ej.socket_name}). Sinister Jewel Sockets (such as Zarokh's Gift, #11184) have no radius and reject Unique jewels — socket a Rare jewel there and move "${ej.name}" to a normal Jewel Socket.`,
      );
    }
    if (ej.timeless_jewel?.kind === "undying_hate" && ej.timeless_jewel.desecrated) {
      warnings.push(
        `Equipped Undying Hate in socket #${ej.node_id} (${ej.socket_name}) carries desecrated modifiers. ${UNDYING_HATE_DESECRATION_WARNING}`,
      );
    }
  }
  if (targetIsSinister && params.target_node_id !== undefined) {
    const tName = socketNameById.get(params.target_node_id) ?? lookupTreeNode(params.target_node_id, { dataPath: params.dataPath })?.name ?? "Sinister Jewel Socket";
    warnings.push(
      `Target socket #${params.target_node_id} (${tName}) is a Sinister Jewel Socket (no radius; rejects Unique jewels). Recommendations prioritize Rare jewels for this socket — place Unique jewels (e.g. Prism of Belief, Heart of the Well, Against the Darkness) in a normal Jewel Socket.`,
    );
  } else {
    for (const s of tree?.jewel_sockets ?? []) {
      if (s.allocated && !s.occupied && sinisterSocketIds.has(s.node_id)) {
        warnings.push(
          `Allocated Jewel Socket #${s.node_id} (${s.socket_name}) is a Sinister Jewel Socket (no radius; rejects Unique jewels). Place a Rare jewel there and reserve normal Jewel Sockets for Unique jewels.`,
        );
      }
    }
  }

  const equippedNamesLower = new Set(equippedJewels.map((j) => j.name.toLowerCase()));
  const emptySockets = tree?.empty_jewel_sockets ?? 0;
  if (emptySockets > 0) {
    warnings.push(`${emptySockets} allocated Jewel Socket(s) are currently empty.`);
  }

  // Optional live poe2scout pricing
  let scoutPrices: Map<string, number> | undefined;
  if (params.live_prices) {
    try {
      const [scout, scoutCurrency] = await Promise.all([
        fetchPoe2ScoutPrices({ ...opts, category: "jewel", league }),
        !params.ex_per_div
          ? fetchPoe2ScoutPrices({ ...opts, category: "currency", league }).catch(() => null)
          : Promise.resolve(null),
      ]);
      const divineRow = (scoutCurrency?.items ?? []).find(
        (r) => r.name.toLowerCase() === "divine orb" && r.priceEx !== null && r.priceEx > 0,
      );
      if (divineRow?.priceEx && Number.isFinite(divineRow.priceEx)) {
        exPerDiv = Math.max(1, divineRow.priceEx);
      }
      scoutPrices = new Map<string, number>();
      for (const item of scout.items ?? []) {
        const div = item.priceEx !== null && item.priceEx > 0 ? item.priceEx / exPerDiv : 0;
        if (div > 0) scoutPrices.set(item.name.toLowerCase(), div);
      }
    } catch (err) {
      warnings.push(`Live poe2scout jewel pricing unavailable (${err instanceof Error ? err.message : String(err)}); using offline tier estimates.`);
    }
  }

  // Check if PoB engine is available for batched items calculation
  const canRunEngine =
    Boolean(xml) &&
    params.execute !== false &&
    resolveEngine(params.env).mode !== "none";
  const allocatedSocketIds = [
    ...new Set([
      ...(tree?.jewel_sockets.filter((s) => s.allocated).map((s) => s.node_id) ?? []),
      ...(build?.jewels?.map((j) => j.nodeId) ?? []),
    ]),
  ];
  const normalAllocatedSocketIds = allocatedSocketIds.filter((id) => !sinisterSocketIds.has(id));
  const defaultNormalTargetSocketId =
    tree?.jewel_sockets.find((s) => s.allocated && !s.occupied && !sinisterSocketIds.has(s.node_id))?.node_id ??
    build?.jewels?.find((j) => !sinisterSocketIds.has(j.nodeId))?.nodeId ??
    normalAllocatedSocketIds[0] ??
    null;
  const targetSocketId =
    params.target_node_id ??
    defaultNormalTargetSocketId ??
    tree?.jewel_sockets.find((s) => s.allocated && !s.occupied)?.node_id ??
    build?.jewels?.[0]?.nodeId ??
    allocatedSocketIds[0] ??
    null;

  const templates = [...buildUniqueTemplates(), ...buildRareTemplates()];
  const prepared = templates.map((tpl) => {
    const built = tpl.build_mods(profile, budgetDiv);
    const alreadyEquipped = Boolean(tpl.limited_to_1 && equippedNamesLower.has(tpl.unique_key ?? tpl.name.toLowerCase()));
    return { tpl, built, alreadyEquipped };
  });

  // Single batched PoB engine `items` call across all eligible jewel candidates
  // (skipping Unique jewels on Sinister Jewel Sockets, and evaluating Against the Darkness across normal sockets).
  const batchCandidates: Array<{ slot: string; raw: string }> = [];
  const batchIndexMap: Array<{ tplId: string; nodeId: number }> = [];
  if (canRunEngine && xml) {
    for (const { tpl, built, alreadyEquipped } of prepared) {
      if (alreadyEquipped) continue;
      if (tpl.rarity === "unique" && targetIsSinister) continue;
      const uniqueSocketId =
        params.target_node_id !== undefined ? params.target_node_id : defaultNormalTargetSocketId;
      const socketIds =
        tpl.id === "against-the-darkness" && params.target_node_id === undefined && normalAllocatedSocketIds.length > 0
          ? normalAllocatedSocketIds
          : tpl.rarity === "unique"
            ? uniqueSocketId !== null
              ? [uniqueSocketId]
              : []
            : targetSocketId !== null
              ? [targetSocketId]
              : [];
      for (const nodeId of socketIds) {
        if (tpl.rarity === "unique" && sinisterSocketIds.has(nodeId)) continue;
        batchIndexMap.push({ tplId: tpl.id, nodeId });
        batchCandidates.push({ slot: `Jewel ${nodeId}`, raw: built.pob_item_text });
      }
    }
  }

  const engineBestByTpl = new Map<
    string,
    { dpsDelta: number | null; ehpDelta: number | null; bestNodeId: number; socketsTested: number }
  >();
  if (canRunEngine && xml && batchCandidates.length > 0) {
    try {
      const raw = await runOp<EngineItemsBatchResult>(
        "items",
        xml,
        { candidates: batchCandidates },
        { env: params.env },
      );
      const bDps = raw.base?.dps ?? 0;
      const bEhp = raw.base?.ehp ?? 0;
      const rows = list<{ stats?: { dps?: number; ehp?: number; spirit?: number }; error?: string }>(raw.items);
      const countByTpl = new Map<string, number>();
      for (const meta of batchIndexMap) {
        countByTpl.set(meta.tplId, (countByTpl.get(meta.tplId) ?? 0) + 1);
      }
      rows.forEach((row, i) => {
        const meta = batchIndexMap[i];
        if (!meta) return;
        if (!row.stats) {
          if (row.error) warnings.push(`PoB simulation failed for ${meta.tplId} (Jewel ${meta.nodeId}): ${row.error}`);
          return;
        }
        const dpsDelta = bDps > 0 && row.stats.dps !== undefined ? Math.round(pctChange(row.stats.dps, bDps) * 100) / 100 : null;
        const ehpDelta = bEhp > 0 && row.stats.ehp !== undefined ? Math.round(pctChange(row.stats.ehp, bEhp) * 100) / 100 : null;
        const prev = engineBestByTpl.get(meta.tplId);
        const curMetric = focus === "ehp" ? (ehpDelta ?? -Infinity) : (dpsDelta ?? -Infinity);
        const prevMetric = prev ? (focus === "ehp" ? (prev.ehpDelta ?? -Infinity) : (prev.dpsDelta ?? -Infinity)) : -Infinity;
        if (!prev || curMetric > prevMetric) {
          engineBestByTpl.set(meta.tplId, {
            dpsDelta,
            ehpDelta,
            bestNodeId: meta.nodeId,
            socketsTested: countByTpl.get(meta.tplId) ?? 1,
          });
        }
      });
    } catch (err) {
      warnings.push(`PoB batched jewel simulation failed: ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  const scored: JewelRecommendation[] = [];

  for (const { tpl, built, alreadyEquipped } of prepared) {
    const { cost_div, source } = resolvePrice(tpl, budgetDiv, params.price_overrides, scoutPrices);
    const withinBudget = budgetDiv === null || cost_div <= budgetDiv;

    let fitScore = tpl.base_score + built.score_bonus;
    if (alreadyEquipped) fitScore -= 25;
    if (focus === "ehp" && (tpl.id === "rare-sapphire" || tpl.id === "rare-ruby")) fitScore += 8;
    if (focus === "dps" && (tpl.id === "prism-of-belief" || tpl.id === "heart-of-the-well")) fitScore += 6;
    if (targetIsSinister) {
      if (tpl.rarity === "unique") fitScore -= 35;
      else fitScore += 12;
    }

    let dpsDelta: number | null = null;
    let ehpDelta: number | null = null;
    let calcMethod: JewelRecommendation["calculation_method"] = "archetype_scored";
    const notes = [...built.notes];
    if (targetIsSinister && params.target_node_id !== undefined) {
      const tName = socketNameById.get(params.target_node_id) ?? "Sinister Jewel Socket";
      if (tpl.rarity === "unique") {
        notes.push(
          `Cannot be socketed in Sinister Jewel Socket #${params.target_node_id} (${tName}) — it has no radius and rejects Unique jewels. Use a normal Jewel Socket instead.`,
        );
      } else {
        notes.push(
          `Compatible with Sinister Jewel Socket #${params.target_node_id} (${tName}) — socket a Rare jewel here and save normal sockets for Unique jewels.`,
        );
      }
    } else if (sinisterSocketIds.size > 0 && tpl.rarity === "unique") {
      notes.push(
        "Do not place in a Sinister Jewel Socket (e.g. Zarokh's Gift, #11184) — it has no radius and rejects Unique jewels.",
      );
    }

    const sim = engineBestByTpl.get(tpl.id);
    if (sim) {
      dpsDelta = sim.dpsDelta;
      ehpDelta = sim.ehpDelta;
      calcMethod = "pob_engine";
      if (dpsDelta !== null) fitScore += Math.min(20, Math.max(-10, dpsDelta));
      if (sim.socketsTested > 1) {
        const sockName = socketNameById.get(sim.bestNodeId) ?? `Jewel ${sim.bestNodeId}`;
        notes.push(`Evaluated across ${sim.socketsTested} allocated jewel sockets; best placement is #${sim.bestNodeId} (${sockName}).`);
      }
    }

    const { url, unresolved } = safeTradeUrl(tpl, built.trade_stats, league, budgetDiv);

    scored.push({
      id: tpl.id,
      name: tpl.name,
      rarity: tpl.rarity,
      base_type: tpl.base_type,
      limited_to_1: tpl.limited_to_1,
      already_equipped: alreadyEquipped,
      fit_score: Math.round(fitScore * 10) / 10,
      estimated_dps_delta_pct: dpsDelta,
      estimated_ehp_delta_pct: ehpDelta,
      calculation_method: calcMethod,
      estimated_cost_div: cost_div,
      price_source: source,
      within_budget: withinBudget,
      target_mods: built.target_mods,
      why: alreadyEquipped ? `Already equipped in your build (Limited to 1). ${built.why}` : built.why,
      poe2_1_0_notes: notes,
      trade_url: url,
      unresolved_trade_stats: unresolved,
    });
  }

  // Optional: evaluate nearby global-reachable unallocated jewel sockets for opportunity cost.
  let unallocatedSockets: UnallocatedJewelSocketEvaluation[] | undefined;
  if (canRunEngine && xml) {
    const rareProbe =
      prepared.find((p) => p.tpl.rarity === "rare" && !p.alreadyEquipped) ??
      prepared.find((p) => p.tpl.rarity === "rare");
    const normalProbe =
      prepared.find((p) => !p.alreadyEquipped && (!p.tpl.limited_to_1 || !equippedNamesLower.has(p.tpl.unique_key ?? p.tpl.name.toLowerCase()))) ??
      rareProbe;
    const maxSocketPoints = Math.max(1, Math.min(20, params.max_socket_points ?? 8));
    const allSinisterIds = [...new Set([...sinisterSocketIds, ...SINISTER_JEWEL_SOCKET_IDS])];
    if (rareProbe || normalProbe) {
      try {
        const rawSockets = await runOp<EngineUnallocatedPassivesResult>(
          "passives",
          xml,
          {
            maxDistance: maxSocketPoints,
            evalUnallocatedSockets: true,
            maxPoints: maxSocketPoints,
            probeJewelRaw: normalProbe?.built.pob_item_text,
            rareJewelRaw: rareProbe?.built.pob_item_text,
            sinisterIds: allSinisterIds,
          },
          { env: params.env },
        );
        const sBaseDps = rawSockets.base?.dps ?? 0;
        const sBaseEhp = rawSockets.base?.ehp ?? 0;
        const round2 = (n: number) => Math.round(n * 100) / 100;
        const bestElsewhereRows = list<{
          id: number;
          name?: string;
          points: number;
          stats?: { dps?: number; ehp?: number };
        }>(rawSockets.best_elsewhere).map((b) => {
          const dpsDelta = sBaseDps > 0 && b.stats?.dps !== undefined ? round2(pctChange(b.stats.dps, sBaseDps)) : 0;
          const ehpDelta = sBaseEhp > 0 && b.stats?.ehp !== undefined ? round2(pctChange(b.stats.ehp, sBaseEhp)) : 0;
          const pts = Math.max(1, b.points);
          return {
            points: pts,
            node_id: b.id,
            name: b.name ?? `Node ${b.id}`,
            dps_delta_pct: dpsDelta,
            ehp_delta_pct: ehpDelta,
            dps_per_point: round2(dpsDelta / pts),
          };
        });
        const sockRows = list<{
          id: number;
          name?: string;
          points: number;
          path_ids?: number[];
          path_names?: string[];
          sinister_socket?: boolean;
          jewel_probed?: string;
          path_stats?: { dps?: number; ehp?: number };
          stats?: { dps?: number; ehp?: number };
        }>(rawSockets.unallocated_sockets);
        if (sockRows.length > 0) {
          unallocatedSockets = sockRows
            .map((s) => {
              const pts = Math.max(1, s.points);
              const sinister = Boolean(
                s.sinister_socket ||
                  isSinisterJewelSocket(s.id, { socketName: s.name, dataPath: params.dataPath }),
              );
              const pathDps = sBaseDps > 0 && s.path_stats?.dps !== undefined ? round2(pctChange(s.path_stats.dps, sBaseDps)) : 0;
              const totalDps = sBaseDps > 0 && s.stats?.dps !== undefined ? round2(pctChange(s.stats.dps, sBaseDps)) : 0;
              const totalEhp = sBaseEhp > 0 && s.stats?.ehp !== undefined ? round2(pctChange(s.stats.ehp, sBaseEhp)) : 0;
              return {
                node_id: s.id,
                socket_name: s.name ?? `Jewel Socket ${s.id}`,
                points: pts,
                path_ids: s.path_ids ?? [],
                path_names: s.path_names ?? [],
                ...(sinister ? { sinister_socket: true } : {}),
                ...(s.jewel_probed ? { jewel_probed: s.jewel_probed } : {}),
                path_dps_delta_pct: pathDps,
                total_dps_delta_pct: totalDps,
                total_ehp_delta_pct: totalEhp,
                dps_per_point: round2(totalDps / pts),
                ...(bestElsewhereRows.length > 0 ? { best_elsewhere: bestElsewhereRows } : {}),
              };
            })
            .sort((a, b) => b.dps_per_point - a.dps_per_point || a.points - b.points);
        }
      } catch (err) {
        warnings.push(`Unallocated jewel socket evaluation skipped: ${err instanceof Error ? err.message : String(err)}`);
      }
    }
  }

  scored.sort((a, b) => Number(b.within_budget) - Number(a.within_budget) || b.fit_score - a.fit_score);

  const inBudget = scored.filter((r) => r.within_budget).slice(0, limit);
  const overBudget = budgetDiv !== null ? scored.filter((r) => !r.within_budget) : [];
  const overallCalc = scored.some((r) => r.calculation_method === "pob_engine")
    ? "pob_engine"
    : "archetype_scored";

  const timelessJewelGuidance = buildTimelessJewelGuidance(profile, league, budgetDiv);
  const historicJewelSolution = params.historic_jewel
    ? solveHistoricJewelSeeds({
        ...params.historic_jewel,
        allocated_node_ids: params.historic_jewel.allocated_node_ids ?? build?.passiveNodeIds,
        league: params.historic_jewel.league ?? league,
        dataPath: params.dataPath,
      })
    : undefined;

  return {
    build: {
      className: profile.className,
      ascendancy: profile.ascendancy,
      level: profile.level,
      mainSkill: profile.mainSkill,
      is_ci: profile.isCi,
      is_burst_or_non_as: profile.isBurstOrNonAs,
      damage_focus: [...profile.damageFocus],
      empty_sockets: emptySockets,
      occupied_sockets: equippedJewels.length,
    },
    budget_div: budgetDiv,
    league,
    calculation: overallCalc,
    equipped_jewels: equippedJewels,
    ...(unallocatedSockets ? { unallocated_sockets: unallocatedSockets } : {}),
    recommendations: inBudget,
    over_budget_alternatives: overBudget,
    timeless_jewel_guidance: timelessJewelGuidance,
    ...(historicJewelSolution ? { historic_jewel_solution: historicJewelSolution } : {}),
    poe2_1_0_rules: [...POE2_1_0_JEWEL_RULES],
    warnings,
  };
}
