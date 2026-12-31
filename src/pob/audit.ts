import { createHash } from "node:crypto";
import { importBuild } from "../character/import.js";
import { loadBasesPack10, loadQuestsPack10 } from "../data/gamedata.js";
import { POE2_CLASSES_AND_ASCENDANCIES } from "../data/metaEntities.js";
import { lruGet, lruSet } from "../net/httpLimits.js";
import { EngineError, NoEngineError, pobSetupCommand, resolveEngine, runOp } from "./engine.js";
import {
  computeSkillSlotCapacity,
  decodePobCodeToXml,
  extractBuildDps,
  findAllXmlElements,
  findXmlElement,
  getXmlAttr,
  getXmlChildren,
  isUnsetRing,
  parsePobBuild,
  parsePobXml,
  pickPositiveStat,
  pickStat,
  type ParsedPobBuild,
  type PobDamageBreakdown,
  type PobItemSlot,
  type SkillSlotCapacityInfo,
} from "./parser.js";
import { isBurstOrNonAsScalingSkill } from "./jewels.js";
import {
  classifyDamageCadence,
  computeSlotConstraints,
  detectBuildInteractions,
  extractBondedModLines,
  type BuildInteractionSummary,
  type BuildScalingProfile,
  type SlotConstraintLedger,
} from "./buildIntelligence.js";
import { isAutoScaledGrantedSkill, POE2_REMOVED_SUPPORTS_1_0 } from "./supports.js";
import {
  auditRadiusJewelPlacements,
  formatCoverageDelta,
  formatJewelSocketLabel,
  getJewelSocketLandmarkMap,
  type RadiusJewelAuditHint,
} from "./jewelRadius.js";
import {
  detectSocketBoundRunesOnItem,
  isBondedActiveForBuild,
  isBondedModLine,
  isRemovedRune,
} from "./runes.js";
import { computeBuildItemRarity, type BuildItemRarityResult } from "./rarity.js";
import { extractEquippedMechanicFacts, type MechanicFactCard } from "./mechanicFacts.js";
import { extractBuildInvariants } from "./invariants.js";
import { solveBuildSpirit } from "./spirit.js";
import { analyzePobTree, decodeVariantOverrides, lookupTreeNode, resolveTreePack } from "./tree.js";
import {
  analyzeDeadPassives,
  type DeadPassiveEntry,
  type RadiusJewelPassiveEntry,
} from "./deadPassives.js";

export interface PobAuditGearEntry {
  slot: string;
  name: string;
  base: string;
  rarity: string;
  ilvl?: number;
  corrupted?: boolean;
  is_swap: boolean;
  runes?: string[];
  socket_bound_runes?: string[];
  build_enabling_runes?: string[];
  replaceable_sockets?: number;
  key_mods: string[];
}

export interface BuildEnablingRuneEntry {
  slot: string;
  rune: string;
  mechanic: string;
}

export interface PobAuditJewelEntry {
  node_id: number;
  socket_name?: string;
  name: string;
  base: string;
  rarity: string;
  ilvl: number;
  corrupted: boolean;
  mods: string[];
  flags: string[];
}

export interface PobAuditSummaryTable {
  raw: {
    dps: number; ehp: number; life: number; es: number; evasion: number;
    deflect_pct: number | null; armour: number; block_pct: number | null;
    phys_max_hit: number; ele_max_hit: number;
    resists: { fire: number; cold: number; lightning: number; chaos: number };
  };
  sustainable: { dps: number | null; ehp: number; inflation_discount_pct: number | null };
}

export interface PobAuditSpiritWeaponSetEntry {
  reserved: number;
  free: number;
  deficit?: number;
  skills: string[];
}

export interface PobPassiveAccounting {
  level: number;
  base_nodes: number;
  ws1_points: number;
  ws2_points: number;
  ws3_points: number;
  max_ws_points: number;
  effective_total_points: number;
  expected_points_at_level: number;
  unspent_ws_points: {
    ws1: number;
    ws2: number;
    ws3: number;
  };
  missing_campaign_points: number;
}

export interface PobAuditResult {
  summary_table?: PobAuditSummaryTable;
  build: {
    className: string;
    ascendancy: string;
    level: number;
    mainSkill: string | null;
    main_skill_gems: Array<{
      name: string;
      level: number;
      quality: number;
      enabled: boolean;
      isSupport: boolean;
    }>;
  };
  stats: {
    dps: number;
    raw_pob_dps: number;
    dewatered_dps: number | null;
    dps_without_barrage?: number | null;
    ignored_resists?: string[];
    dps_source_stat: string;
    dps_adjustment_method:
      | "pob_engine_pinnacle_boss"
      | "pob_engine_required"
      | "none";
    estimation_method?: "pob_engine" | "pob_engine_required" | "static_xml_baseline" | "none";
    /** Actionable setup command when PoB2 engine calculation is required but unavailable. */
    setup_hint?: string;
    /** Set when a PoB engine call failed and the audit could not simulate boss/charge adjustments. */
    engine_failure_stage?: "config" | "spawn" | "startup" | "syntax" | "timeout" | "protocol" | "http" | "engine" | "unknown";
    pinnacle_boss_dps?: number | null;
    dps_adjustment_note: string;
    damage_breakdown: PobDamageBreakdown;
    ehp: number;
    life: number;
    es: number;
    is_ci: boolean;
    spirit: number;
    spirit_unreserved?: number;
    spirit_by_weapon_set?: Record<string, PobAuditSpiritWeaponSetEntry>;
    armour: number;
    evasion: number;
    phys_damage_reduction: number;
    fire_res: number;
    cold_res: number;
    lightning_res: number;
    chaos_res: number;
    fire_res_overcap?: number;
    cold_res_overcap?: number;
    lightning_res_overcap?: number;
    chaos_res_overcap?: number;
    fire_res_uncapped?: number;
    cold_res_uncapped?: number;
    lightning_res_uncapped?: number;
    chaos_res_uncapped?: number;
    block_chance: number;
    max_hits: {
      physical: number;
      fire: number;
      cold: number;
      lightning: number;
      chaos: number;
    };
  };
  config_summary: {
    enemy_is_boss: string;
    enemy_level: number | null;
    enemy_resistances: {
      fire: number | null;
      cold: number | null;
      lightning: number | null;
      chaos: number | null;
    };
    enemy_armour: number | null;
    active_conditions: string[];
    custom_mods: string[];
    numeric_overrides: Record<string, number>;
  };
  gear_summary: {
    active_weapon_set: 1 | 2 | 3;
    bonded_active: boolean;
    equipped: PobAuditGearEntry[];
    empty_main_slots: string[];
    weapon_swap_items: Array<{ slot: string; name: string; base: string; rarity: string }>;
    build_enabling_runes?: BuildEnablingRuneEntry[];
    notable_interactions: string[];
  };
  skill_slot_summary?: SkillSlotCapacityInfo;
  jewel_summary: PobAuditJewelEntry[];
  tree_summary: {
    pob_tree_version: string | null;
    regular_points_spent: number;
    ascendancy_points_spent: number;
    keystones: string[];
    notables: Array<{ id: number; name: string }>;
    ascendancy_notables: string[];
    jewel_sockets: Array<{
      node_id: number;
      socket_name: string;
      occupied: boolean;
      jewel_name?: string;
      nearby_notables?: string[];
    }>;
    empty_jewel_sockets: number;
    unknown_node_count: number;
    dead_passives?: DeadPassiveEntry[];
    dead_passive_count?: number;
    radius_jewel_passives?: RadiusJewelPassiveEntry[];
    variant_overrides?: Array<{
      node_id: number;
      node_name: string;
      effect_id: number;
      variant_name?: string;
      effects?: string[];
    }>;
    visual_hint?: string;
  };
  sustain_summary?: {
    life_cost_per_sec?: number;
    life_leech_rate?: number;
    life_regen_rate?: number;
    mana_cost_per_sec?: number;
    mana_regen_rate?: number;
    mana_leech_rate?: number;
    secondary_skill_sustain?: Array<{
      skill: string;
      links: number;
      weapon_sets?: Array<1 | 2 | 3>;
      life_cost_sources: string[];
      note: string;
    }>;
  };
  inflation_flags: Array<{ flag: string; severity: "high" | "medium"; reason: string; dps_discount_pct: number | null }>;
  sheet_dps_unreliable?: boolean;
  unmodeled_combo_factors?: string[];
  config_warnings?: string[];
  migration_notes?: Array<{ flag: string; severity: "low" | "medium"; reason: string }>;
  campaign_checklist: {
    spirit_total: number;
    spirit_granted: number;
    ele_res_total: number;
    ele_res_granted: number;
    life_flat_granted: number;
    passive_points_expected_at_level: number;
    passive_points_spent: number;
    passive_points_missing: number;
    missing_or_disabled: Array<{
      quest: string;
      act: string;
      reward: string;
      status: "disabled" | "unselected" | "missing_points";
    }>;
    configured_choices: Array<{ quest: string; act: string; choice: string }>;
  };
  passive_accounting: PobPassiveAccounting;
  bottlenecks: Array<{ rank: number; category: "defence" | "offence" | "sustain" | "utility" | "passive"; issue: string; fix: string; impact: string }>;
  total_bottlenecks_found: number;
  omitted_count: number;
  verdict: string;
  scaling_profile?: BuildScalingProfile;
  build_interactions?: BuildInteractionSummary;
  slot_constraints?: SlotConstraintLedger;
  item_rarity?: BuildItemRarityResult;
  mechanic_facts?: MechanicFactCard[];
  not_counted?: PobNotCountedLedger;
  slot_impacts?: SlotImpactEntry[];
}

export interface PobNotCountedLedger {
  dropped_items: Array<{ slot: string; item_id: number }>;
  unmapped_passives: number[];
  unparsed_mod_lines: Array<{ slot: string; line: string }>;
}

export interface SlotImpactEntry {
  slot: string;
  item_name: string;
  dps_delta_pct: number;
  ehp_delta_pct: number;
  life_delta: number;
  es_delta: number;
  fire_res_delta: number;
  cold_res_delta: number;
  lightning_res_delta: number;
  chaos_res_delta: number;
  spirit_delta: number;
  calculation_method: "pob_engine" | "offline_heuristic";
}

export type PobCompareGoal = "dps" | "ehp" | "life" | "balanced";

export interface RankedSwapUpgrade {
  slot: string;
  from_item: string;
  to_item: string;
  score: number;
  dps_delta_pct: number | null;
  ehp_delta_pct: number | null;
  life_delta: number;
  es_delta: number;
  fire_res_delta: number;
  cold_res_delta: number;
  lightning_res_delta: number;
  chaos_res_delta: number;
  calculation_method: "pob_engine" | "offline_heuristic";
}

export interface PobCompareWithEngineOptions {
  goal?: PobCompareGoal;
  rank_swaps?: boolean;
  max_swaps?: number;
  env?: Record<string, string | undefined>;
}

export interface PobCompareWithEngineResult extends PobCompareResult {
  goal?: PobCompareGoal;
  calculation_method?: "pob_engine" | "offline_heuristic";
  ranked_upgrades?: RankedSwapUpgrade[];
}

export interface PobCompareResult {
  build_a: { ascendancy: string; level: number; mainSkill: string | null; dps: number; ehp: number; life: number; es: number };
  build_b: { ascendancy: string; level: number; mainSkill: string | null; dps: number; ehp: number; life: number; es: number };
  deltas: {
    dps_pct: number | null;
    ehp_pct: number | null;
    life_diff: number;
    es_diff: number;
    fire_res_diff: number;
    cold_res_diff: number;
    lightning_res_diff: number;
    chaos_res_diff: number;
    passive_diff_count: number;
    estimated_gold_respec: number;
  };
  slot_diffs: Array<{ slot: string; build_a: string; build_b: string }>;
  weapon_set_diffs?: {
    active_weapon_set_a: 1 | 2 | 3;
    active_weapon_set_b: 1 | 2 | 3;
    set1_passive_diff_count: number;
    set2_passive_diff_count: number;
    set3_passive_diff_count: number;
    skill_binding_diffs: Array<{ skill: string; build_a: string; build_b: string }>;
  };
  notes?: string[];
  summary: string;
}

export const POE2_MAX_CHARM_SLOTS = 6;
export const POE2_SORCERY_WARD_MAX = 5000;
/** Passive tree node ID for the Giant's Blood keystone (verified in data/tree-1.0.json.gz). */
export const GIANTS_BLOOD_NODE_ID = 32349;

const GIANTS_BLOOD_TYPES = new Set(["Two Hand Axe", "Two Hand Mace", "Two Hand Sword"]);
const GIANTS_BLOOD_BASE_FALLBACK_RE =
  /\b(?:two[- ]?hand(?:ed)?\s+(?:axe|mace|sword)|maul|great(?:maul|hammer|blade|sword|axe)|warhammer|sledgehammer|claymore|zweihander)\b/i;

/** Returns true when Giant's Blood (node 32349) is actually allocated on the build's passive tree. */
export function hasGiantsBloodKeystone(build: ParsedPobBuild): boolean {
  return build.passiveNodeIds.includes(GIANTS_BLOOD_NODE_ID);
}

/** Returns true for Two-Handed Axes, Maces, and Swords eligible to be wielded in one hand with Giant's Blood. */
export function isGiantsBloodOneHandableBase(base: string, dataPath?: string): boolean {
  const clean = base.trim();
  if (!clean) return false;
  try {
    const bases = loadBasesPack10(dataPath).bases;
    const entry = bases[clean];
    if (entry) return Boolean(entry.weapon && GIANTS_BLOOD_TYPES.has(entry.type));
  } catch {
    // Fall back to base-name heuristic when bases pack is unavailable.
  }
  return GIANTS_BLOOD_BASE_FALLBACK_RE.test(clean);
}

export { POE2_CLASSES_AND_ASCENDANCIES };

export function isRecognizedPoe2Class(className: string, ascendancy?: string): boolean {
  const clsNorm = className.trim().toLowerCase();
  const matchedClassEntry = Object.entries(POE2_CLASSES_AND_ASCENDANCIES).find(
    ([cls]) => cls.toLowerCase() === clsNorm,
  );
  if (!matchedClassEntry) return false;
  if (!ascendancy || !ascendancy.trim() || ascendancy.trim().toLowerCase() === "none") {
    return true;
  }
  const ascNorm = ascendancy.trim().toLowerCase();
  return matchedClassEntry[1].some((a) => a.toLowerCase() === ascNorm);
}

const TWO_HAND_WEAPON_RE =
  /\b(?:bow|crossbow|quarterstaff|staff|warstaff|trap|two[- ]?hand|maul|greathammer|greatblade|greatsword|greataxe)\b/i;
const ONE_HAND_WEAPON_RE =
  /\b(?:spear|wand|sceptre|dagger|claw|flail|one[- ]?hand|sword|axe|mace|club|hammer|rapier|sabre|cutlass|hatchet|cleaver|kris|dirk|knife|foil|estoc|gladius|broadblade|katana|falchion|scimitar|stiletto|poignard|tanto|sai)\b/i;
const VALID_OFF_HAND_RE =
  /\b(?:tower\s+shield|crest\s+shield|targe|shield|buckler|focus|quiver|sceptre)\b/i;

export function isOneHandedWeaponBase(base: string): boolean {
  if (!base) return false;
  if (TWO_HAND_WEAPON_RE.test(base)) return false;
  return ONE_HAND_WEAPON_RE.test(base);
}

export function isValidOffHandBase(base: string): boolean {
  if (!base) return false;
  return VALID_OFF_HAND_RE.test(base) || isOneHandedWeaponBase(base);
}

const CORE_MAIN_SLOTS = new Set([
  "Weapon 1",
  "Weapon 2",
  "Helmet",
  "Body Armour",
  "Gloves",
  "Boots",
  "Amulet",
  "Ring 1",
  "Ring 2",
  "Belt",
]);

const CUSTOM_MOD_MULTIPLIER_RE =
  /\b(?:more|increased|less|reduced|added|extra|gain|critical|crit|level|maximum|energy shield|life|armour|evasion|resistance|damage|speed|penetration|impale|bleed|ignite|poison|shock|rage)\b|[+-]\s*\d+%?/i;

const EXTREME_CUSTOM_MOD_RE = /(?:[+-]\s*\d{3,}%?|\b\d{3,}%\s*(?:more|increased|extra|gain)\b)/i;

const NUMERIC_CONFIG_MAX_BOUNDS: Record<string, number> = {
  multiplierRage: 100,
  multiplierWitheredStackCount: 10,
  multiplierWitheredStackCountSelf: 10,
  powerCharges: 10,
  frenzyCharges: 10,
  enduranceCharges: 10,
  multiplierPowerCharges: 10,
  multiplierFrenzyCharges: 10,
  multiplierEnduranceCharges: 10,
  overridePowerCharges: 10,
  overrideFrenzyCharges: 10,
  overrideEnduranceCharges: 10,
  conditionShockEffect: 100,
  ShockStacks: 10,
  ChillStacks: 10,
  ScorchStacks: 10,
  sigilOfPowerStages: 5,
  windDancerStacks: 5,
  scavengedPlatingStacks: 20,
  demonFormStacks: 300,
  multiplierNearbyEnemies: 30,
  multiplierNearbyRareOrUniqueEnemies: 10,
};

const NUMERIC_CONFIG_UNBOUNDED_KEYS = new Set([
  "multiplierCurrentEnergyShield",
  "multiplierCurrentLife",
  "multiplierCurrentMana",
  "enemyArmour",
  "enemyLevel",
  "enemyDistance",
  "enemyPhysicalDamage",
  "enemyFireDamage",
  "enemyColdDamage",
  "enemyLightningDamage",
  "enemyChaosDamage",
]);

const REMOVED_SUPPORT_LOOKUP_1_0 = new Map(
  POE2_REMOVED_SUPPORTS_1_0.map((name) => [name.toLowerCase(), name] as const),
);

const RENAMED_GEMS_1_0: ReadonlyArray<{ match: RegExp; from: string; to: string; note: string }> = [
  {
    match: /^mirage archer$/i,
    from: "Mirage Archer",
    to: "Projected Mirage",
    note: "20% increased Reservation Efficiency quality in 1.0.0",
  },
  {
    match: /^galvanic shards$/i,
    from: "Galvanic Shards",
    to: "Shockburst Shards",
    note: "pulses on shocked enemies and can no longer Shock or Chain in 1.0.0",
  },
  {
    match: /^shockburst rounds$/i,
    from: "Shockburst Rounds",
    to: "Galvanic Rounds",
    note: "emits chaining Lightning beams and has 400% more chance to Shock in 1.0.0",
  },
  {
    match: /^ruzhan'?s trap$/i,
    from: "Ruzhan's Trap",
    to: "Ruzhan's Gambit",
    note: "renamed Ascendancy passive and skill in 1.0.0",
  },
  {
    match: /^ambush$/i,
    from: "Ambush",
    to: "Find Weakness",
    note: "inflicts 5 Critical Weakness on Hit against Full Life enemies instead of +100% more Crit in 1.0.0",
  },
  {
    match: /^elemental armament iii$/i,
    from: "Elemental Armament III",
    to: "Elemental Conflux",
    note: "reworked to +20% more Elemental Attack damage + 5% more per Elemental Ailment in 1.0.0",
  },
  {
    match: /^projectile deceleration(?:\s+(i|ii))?$/i,
    from: "Projectile Deceleration",
    to: "Heavy Projectiles I/II",
    note: "grants +10% (I) / +15% (II) more Projectile Damage in 1.0.0",
  },
];

const RENAMED_UNIQUES_1_0: ReadonlyArray<{ match: RegExp; from: string; to: string; note: string }> = [
  {
    match: /aerisvane'?s wings/i,
    from: "Aerisvane's Wings",
    to: "Pledge of Absolution",
    note: "lost Decimating Strike and +20–30 Intelligence; reworked around Armour Break and Deflection Rating",
  },
  {
    match: /infernoclasp/i,
    from: "Infernoclasp",
    to: "Molten Tenet",
    note: "reworked and re-enabled in 1.0.0 (Fire Resistance, Armour applies to Fire, 10% Physical as Extra Fire)",
  },
  {
    match: /kingsguard/i,
    from: "Kingsguard",
    to: "The Biting Gale",
    note: "reworked in 1.0.0 (Deflect all Hits while you have Endurance Charges, lose 1 Endurance Charge per deflected hit)",
  },
  {
    match: /the dancing mirage/i,
    from: "The Dancing Mirage",
    to: "Vow of Noama",
    note: "reworked in 1.0.0 (grants Dancing Mirages skill and 10 Tailwind stacks)",
  },
];

const CONDITIONAL_PADDING_SUPPORT_RULES: ReadonlyArray<{
  match: RegExp;
  label: string;
  reason: string;
}> = [
  {
    match: /^rageforged(?:\s+(?:i|ii|iii|iv|v))?$/i,
    label: "Rageforged",
    reason: "assumes Rage pool/spending uptime on every hit",
  },
  {
    match: /^minion\s+pact(?:\s+(?:i|ii|iii|iv|v))?$/i,
    label: "Minion Pact",
    reason: "requires live sacrificeable minions and drains their life on cast",
  },
  {
    match: /^find\s+weakness(?:\s+(?:i|ii|iii|iv|v))?$/i,
    label: "Find Weakness",
    reason: "only triggers Critical Weakness against Full Life targets",
  },
  {
    match: /^execute(?:\s+(?:i|ii|iii|iv|v))?$/i,
    label: "Execute",
    reason: "only applies its bonus against Low Life enemies",
  },
  {
    match: /^hourglass(?:\s+(?:i|ii|iii|iv|v))?$/i,
    label: "Hourglass",
    reason: "adds a long cooldown that PoB sheet hit DPS ignores in sustained rotations",
  },
  {
    match: /^exploit\s+weakness(?:\s+(?:i|ii|iii|iv|v))?$/i,
    label: "Exploit Weakness",
    reason: "consumes Fully Broken Armour rather than staying active on every hit",
  },
  {
    match: /^close\s+combat(?:\s+(?:i|ii|iii|iv|v))?$/i,
    label: "Close Combat",
    reason: "assumes point-blank melee range at all times",
  },
];

const DARKNESS_NODE_RE = /\b(?:embrace\s+(?:the\s+)?darkness|inner\s+darkness|grasp\s+of\s+the\s+void)\b/i;
const DARKNESS_MOD_RE = /\bembrace\s+(?:the\s+)?darkness\b|\bmaximum\s+darkness\b|\bdarkness\s+replaces\s+spirit\b/i;
const RAGE_GAIN_MOD_RE = /\b(?:gain|grants?)\s+\d+\s+rage\b|\brage\s+on\s+(?:hit|melee\s+hit|kill|block)\b|\bmaximum\s+rage\b/i;
const RAGE_SKILL_OR_SUPPORT_RE = /^(?:rageforged|berserk)(?:\s+(?:i|ii|iii|iv|v))?$|\brage\b/i;
const STR_GATE_RE = /(?:if|while)\s+you\s+have\s+at\s+least\s+(\d+)\s+strength/i;
const RESIST_INVERT_OR_IGNORE_MOD_RE =
  /\binverts?\s+(?:target(?:'s)?\s+|enemy\s+)?(?:elemental|fire|cold|lightning)\s+resist|\bignores?\s+(?:target(?:'s)?\s+|enemy\s+|monster\s+)?(?:elemental|fire|cold|lightning)\s+resist/i;
const ELE_PEN_EXPOSURE_CURSE_GEM_RE =
  /\b(?:elemental|fire|cold|lightning)\s+penetration\b|\bexposure\b|\bflammability\b|\bfrostbite\b|\bconductivity\b|\belemental\s+weakness\b|\bhypothermia\b/i;
const ELE_PEN_EXPOSURE_MOD_RE =
  /\bpenetrates?\s+\d+%\s+(?:of\s+)?(?:enemy\s+)?(?:elemental|fire|cold|lightning)\s+resistance|\binflicts?\s+(?:fire|cold|lightning|elemental)\s+exposure|\b(?:fire|cold|lightning|elemental)\s+exposure\b/i;
const LOW_LIFE_ENABLER_MOD_RE = /\b(?:counts?\s+as\s+on\s+low\s+life|always\s+(?:on\s+)?low\s+life)\b/i;

function stripSupportSuffix(name: string): string {
  return name.trim().replace(/\s+support$/i, "").trim();
}

const ARMOUR_MISMATCH_SLOTS = new Set(["Helmet", "Body Armour", "Gloves", "Boots"]);

const BUILD_ENABLING_RUNE_RULES: ReadonlyArray<{
  rune: string;
  nameRe: RegExp;
  modRe?: RegExp;
  mechanic: string;
}> = [
  {
    rune: "Bat Idol",
    nameRe: /\bbat\s+idol\b/i,
    modRe: /\bdrop\s+blood\s+ground\s+while\s+moving\b/i,
    mechanic: "Drops Blood Ground while moving (enables Blood Ground / Satiated synergies such as Sanguine Rite and Vampiric Embrace)",
  },
  {
    rune: "Uhtred's Sidereus",
    nameRe: /\buhtred'?s\s+sidereus\b/i,
    modRe: /\bcan\s+roll\s+chronomancy\s+modifiers\b/i,
    mechanic: "Unlocks Chronomancy modifiers on Boots (permanently socket-bound)",
  },
  {
    rune: "Medved's Tending",
    nameRe: /\bmedved'?s\s+tending\b/i,
    modRe: /\bcan\s+roll\s+soul\s+modifiers\b/i,
    mechanic: "Unlocks Soul modifiers on Body Armour (permanently socket-bound)",
  },
  {
    rune: "Vorana's Carnage",
    nameRe: /\bvorana'?s\s+carnage\b/i,
    modRe: /\bcan\s+roll\s+berserking\s+modifiers\b/i,
    mechanic: "Unlocks Berserking modifiers on Helmet (permanently socket-bound)",
  },
  {
    rune: "Kolr's Hunt",
    nameRe: /\bkolr'?s\s+hunt\b/i,
    modRe: /\bcan\s+roll\s+marksman\s+modifiers\b/i,
    mechanic: "Unlocks Marksman modifiers on Gloves (permanently socket-bound)",
  },
  {
    rune: "Katla's Gloom",
    nameRe: /\bkatla'?s\s+gloom\b/i,
    modRe: /\bcan\s+roll\s+decay\s+modifiers\b/i,
    mechanic: "Unlocks Decay modifiers on Gloves (permanently socket-bound)",
  },
  {
    rune: "Thrud's Might",
    nameRe: /\bthrud'?s\s+might\b/i,
    modRe: /\bcan\s+roll\s+destruction\s+modifiers\b/i,
    mechanic: "Unlocks Destruction modifiers on Weapon/Caster (permanently socket-bound)",
  },
  {
    rune: "Astrid's Creativity",
    nameRe: /\bastrid'?s\s+creativity\b/i,
    modRe: /\bcan\s+have\s+1\s+additional\s+crafted\s+modifier\b/i,
    mechanic: "Raises crafted modifier cap by +1 (permanently socket-bound)",
  },
  {
    rune: "Serle's Triumph",
    nameRe: /\bserle'?s\s+triumph\b/i,
    modRe: /\+1\s+suffix\s+modifier\s+allowed\b/i,
    mechanic: "Raises suffix modifier cap by +1 (permanently socket-bound)",
  },
  {
    rune: "Fox Idol",
    nameRe: /\bfox\s+idol\b/i,
    modRe: /\bother\s+idols\s+socketed\s+in\s+this\s+item\s+gain\s+the\s+benefits\s+of\s+their\s+bonded\b/i,
    mechanic: "Enables Bonded modifiers on other Idols socketed in this item",
  },
  {
    rune: "Idol of Thruldana",
    nameRe: /\bidol\s+of\s+thruldana\b/i,
    modRe: /\btargets\s+can\s+be\s+affected\s+by\s+\+1\s+of\s+your\s+poisons\b/i,
    mechanic: "Grants +1 maximum concurrent Poison stack on targets",
  },
  {
    rune: "Idol of Maxarius",
    nameRe: /\bidol\s+of\s+maxarius\b/i,
    mechanic: "Grants +1 Charm Slot (Body Armour) or passive Flask Charge generation (Sceptre)",
  },
  {
    rune: "Idol of Eramir",
    nameRe: /\bidol\s+of\s+eramir\b/i,
    modRe: /\b10%\s+chance\s+to\s+not\s+remove\s+charges\s+but\s+still\s+count\s+as\s+consuming\b/i,
    mechanic: "Enables charge retention when skills consume charges",
  },
  {
    rune: "Idol of Oak",
    nameRe: /\bidol\s+of\s+oak\b/i,
    mechanic: "Grants 15% chance for an additional Endurance Charge (or shares with Allies in Sceptre)",
  },
  {
    rune: "Idol of Alira",
    nameRe: /\bidol\s+of\s+alira\b/i,
    mechanic: "Grants 15% chance for an additional Power Charge (or shares with Allies in Sceptre)",
  },
  {
    rune: "Idol of Kraityn",
    nameRe: /\bidol\s+of\s+kraityn\b/i,
    mechanic: "Grants 15% chance for an additional Frenzy Charge (or shares with Allies in Sceptre)",
  },
  {
    rune: "Carved Cunning",
    nameRe: /\bcarved\s+cunning\b/i,
    mechanic: "Ancient Augment Idol with build-defining conditional mechanic",
  },
  {
    rune: "Carved Majesty",
    nameRe: /\bcarved\s+majesty\b/i,
    mechanic: "Ancient Augment Idol scaling Spirit/Onslaught/Sprint with Idols or Minions",
  },
  {
    rune: "Carved Mischief",
    nameRe: /\bcarved\s+mischief\b/i,
    mechanic: "Ancient Augment Idol granting Guard / max Block / Stun Threshold mechanics",
  },
  {
    rune: "Carved Tenacity",
    nameRe: /\bcarved\s+tenacity\b/i,
    mechanic: "Ancient Augment Idol stripping enemy Crit Damage Bonus / Life Regen / Slows",
  },
  {
    rune: "Raven-Touched Shard",
    nameRe: /\braven-touched\s+shard\b/i,
    modRe: /\braven-touched\b/i,
    mechanic: "Grants a valid 2nd Anoint slot on Helmet (permanently socket-bound)",
  },
  {
    rune: "The Greatwolf's Rune of Willpower",
    nameRe: /\bgreatwolf'?s\s+rune\s+of\s+willpower\b/i,
    mechanic: "Grants Mind over Matter scaling (15% of Damage taken from Mana before Life)",
  },
];

function detectBuildEnablingRunesOnItem(
  item: Pick<PobItemSlot, "runes" | "implicits" | "explicits" | "raw">,
): Array<{ rune: string; mechanic: string }> {
  const runesText = (item.runes ?? []).join("\n");
  const modText = collectItemModText(item);
  const found: Array<{ rune: string; mechanic: string }> = [];
  const seen = new Set<string>();
  for (const rule of BUILD_ENABLING_RUNE_RULES) {
    if (seen.has(rule.rune)) continue;
    const matchedName = runesText.length > 0 && rule.nameRe.test(runesText);
    const matchedMod = rule.modRe ? rule.modRe.test(modText) : false;
    if (matchedName || matchedMod) {
      seen.add(rule.rune);
      found.push({ rune: rule.rune, mechanic: rule.mechanic });
    }
  }
  return found;
}

function resolveArmourBaseDefences(
  item: Pick<PobItemSlot, "base" | "raw">,
): { armour: number; evasion: number; es: number } | null {
  const baseName = item.base?.trim() ?? "";
  if (baseName) {
    try {
      const entry = loadBasesPack10().bases[baseName];
      if (entry?.armour) {
        const armour = entry.armour.Armour ?? 0;
        const evasion = entry.armour.Evasion ?? 0;
        const es = entry.armour.EnergyShield ?? 0;
        if (armour > 0 || evasion > 0 || es > 0) {
          return { armour, evasion, es };
        }
      }
    } catch {
      // Fall back to raw header lines when bases pack is unavailable.
    }
  }
  const raw = item.raw ?? "";
  if (raw) {
    const armour = Number(raw.match(/^Armour:\s*(\d+)/im)?.[1] ?? 0);
    const evasion = Number(raw.match(/^Evasion(?:\s+Rating)?:\s*(\d+)/im)?.[1] ?? 0);
    const es = Number(raw.match(/^Energy Shield:\s*(\d+)/im)?.[1] ?? 0);
    if (armour > 0 || evasion > 0 || es > 0) {
      return { armour, evasion, es };
    }
  }
  return null;
}

function collectItemModText(item: { implicits?: string[]; explicits?: string[]; raw?: string }): string {
  return [...(item.implicits ?? []), ...(item.explicits ?? []), item.raw ?? ""].join("\n");
}

function readConfigNum(
  config: Record<string, string | boolean | number>,
  placeholders: Record<string, string | boolean | number> | undefined,
  key: string,
): number | null {
  const v = config[key] ?? placeholders?.[key];
  return typeof v === "number" && Number.isFinite(v) ? v : null;
}

const MAX_KEY_MODS = 8;

const DEFAULT_BASIC_WEAPON_SKILL_RE =
  /^(?:dagger\s+stab|parry|mace\s+strike|sword\s+strike|axe\s+strike|claw\s+strike|flail\s+strike|bow\s+shot|crossbow\s+shot|quarterstaff\s+strike|spear\s+stab|raise\s+shield|shield\s+block|unarmed\s+strike|wand\s+attack|chaos\s+bolt|firebolt|freezing\s+shard|lightning\s+bolt|basic\s+attack|default\s+attack)$/i;

const SELF_DRAIN_BUFF_RE = /^(?:berserk|righteous\s+fire|blood\s+rage)$/i;

const SECONDARY_LIFE_COST_SUPPORT_RE =
  /^(?:atalui'?s\s+bloodletting|lifetap|blood\s+magic)(?:\s+(?:i|ii|iii|iv|v))?$/i;

function compactKeyModLine(mod: string): string {
  return mod
    .replace(/\{(?:prefix|suffix|tags:[^}]*|range:[^}]*|variant:[^}]*)\}/gi, "")
    .replace(/\s+/g, " ")
    .trim();
}

function keyModPriority(mod: string, isExplicit: boolean): number {
  const text = mod.replace(/\{[^}]*\}/g, "").trim();
  const explicitBonus = isExplicit ? 1 : 0;
  if (/\+\d+\s+to\s+level\s+of\b.*\bskills?\b/i.test(text) || /\+\d+\s+to\s+level\s+of\s+all\b/i.test(text)) {
    return 100 + explicitBonus;
  }
  if (/\bspirit\b/i.test(text)) return 95 + explicitBonus;
  if (/^allocates\b/i.test(text)) return 92;
  if (/\b(?:movement|attack|cast|skill)\s+speed\b/i.test(text)) return 90 + explicitBonus;
  if (/\bcritical\s+(?:hit\s+chance|damage\s+bonus|strike)\b/i.test(text)) return 88 + explicitBonus;
  if (
    /\b(?:physical|fire|cold|lightning|chaos|elemental|spell)\s+damage\b/i.test(text) ||
    /\bgain\b.*\bas\s+extra\b/i.test(text) ||
    /\bdamage\s+with\b/i.test(text)
  ) {
    return 82 + explicitBonus;
  }
  if (/\brarity\s+of\s+items\s+found\b/i.test(text)) return 80 + explicitBonus;
  if (/\bto\s+maximum\s+(?:life|energy\s+shield|mana)\b/i.test(text)) return 75 + explicitBonus;
  if (/\bresistance\b/i.test(text)) return 70 + explicitBonus;
  if (/\bto\s+(?:all\s+)?(?:attributes|strength|dexterity|intelligence)\b/i.test(text)) return 60 + explicitBonus;
  if (/\b(?:armour|evasion(?:\s+rating)?|energy\s+shield|deflect(?:ion)?|block\s+chance)\b/i.test(text)) {
    return 55 + explicitBonus;
  }
  return isExplicit ? 50 : 40;
}

function summarizeItemKeyMods(item: PobItemSlot, allowBonded = true): string[] {
  const entries = [
    ...(item.implicits ?? []).map((mod, idx) => ({ mod: compactKeyModLine(mod), isExplicit: false, idx })),
    ...(item.explicits ?? []).map((mod, idx) => ({
      mod: compactKeyModLine(mod),
      isExplicit: true,
      idx: (item.implicits?.length ?? 0) + idx,
    })),
  ].filter((e) => e.mod.length > 0 && (allowBonded || !isBondedModLine(e.mod)));
  if (entries.length <= MAX_KEY_MODS) return entries.map((e) => e.mod);
  return entries
    .map((e) => ({ ...e, score: keyModPriority(e.mod, e.isExplicit) }))
    .sort((a, b) => b.score - a.score || a.idx - b.idx)
    .slice(0, MAX_KEY_MODS)
    .sort((a, b) => a.idx - b.idx)
    .map((e) => e.mod);
}

function detectKalandrasTouch(items: readonly PobItemSlot[]): {
  kalandraSlot: PobItemSlot;
  mirroredRing: PobItemSlot | null;
} | null {
  const ring1 = items.find((i) => i.slot === "Ring 1");
  const ring2 = items.find((i) => i.slot === "Ring 2");
  if (ring1 && /kalandra'?s touch/i.test(ring1.name)) {
    return { kalandraSlot: ring1, mirroredRing: ring2 ?? null };
  }
  if (ring2 && /kalandra'?s touch/i.test(ring2.name)) {
    return { kalandraSlot: ring2, mirroredRing: ring1 ?? null };
  }
  return null;
}

function findJewelIssues(
  jewel: { name: string; base: string; rarity: string; ilvl: number; explicits: string[] },
  buildLevel: number,
  damageBreakdown: PobDamageBreakdown,
  ascendancy = "",
  isBurstOrNonAs = false,
): string[] {
  const flags: string[] = [];
  if (jewel.rarity === "rare" && jewel.ilvl > 0 && jewel.ilvl < 70 && buildLevel >= 85) {
    flags.push(`low_ilvl (ilvl ${jewel.ilvl} on lv${buildLevel} build)`);
  }

  if (jewel.rarity === "rare" && isBurstOrNonAs) {
    for (const mod of jewel.explicits) {
      if (/\b\d+%\s+increased\s+Attack\s+Speed\b/i.test(mod)) {
        flags.push(`low_value_attack_speed_for_burst_skill (${mod})`);
      }
    }
  }

  const isRitualistBleed = /\britualist\b/i.test(ascendancy);
  if (jewel.rarity === "rare" && damageBreakdown.dominant_profile === "bleed_dot" && damageBreakdown.bleed_share_pct >= 75) {
    for (const mod of jewel.explicits) {
      if (
        /\b\d+%\s+increased\s+(?:Elemental|Fire|Cold|Lightning|Spell|Chaos)\s+Damage\b/i.test(mod) &&
        !/ailment|bleed|spear|attack/i.test(mod) &&
        !(isRitualistBleed && /\b(?:Elemental|Fire|Cold|Lightning)\b/i.test(mod))
      ) {
        flags.push(`weak_or_dead_mod_for_bleed (${mod})`);
      }
    }
  } else if (jewel.rarity === "rare" && damageBreakdown.dominant_profile === "ignite_dot") {
    for (const mod of jewel.explicits) {
      if (/\b\d+%\s+increased\s+(?:Physical|Chaos)\s+Damage\b/i.test(mod)) {
        flags.push(`weak_or_dead_mod_for_ignite (${mod})`);
      }
    }
  } else if (jewel.rarity === "rare" && damageBreakdown.dominant_profile === "poison_dot") {
    for (const mod of jewel.explicits) {
      if (/\b\d+%\s+increased\s+(?:Elemental|Fire|Cold|Lightning)\s+Damage\b/i.test(mod)) {
        flags.push(`weak_or_dead_mod_for_poison (${mod})`);
      }
    }
  }

  return flags;
}

function resolveResistanceStat(
  s: Record<string, number>,
  baseKey: string,
  overCapKey: string,
  totalKey: string,
): { capped: number; overcap: number; uncapped: number; hasOvercapData: boolean } {
  const capped = pickStat(s, baseKey);
  const hasOver = typeof s[overCapKey] === "number" && Number.isFinite(s[overCapKey]);
  const hasTotal = typeof s[totalKey] === "number" && Number.isFinite(s[totalKey]);
  if (hasOver) {
    const overcap = Math.max(0, s[overCapKey]!);
    const uncapped = hasTotal ? Math.max(capped + overcap, s[totalKey]!) : capped + overcap;
    return { capped, overcap, uncapped, hasOvercapData: true };
  }
  if (hasTotal) {
    const uncapped = s[totalKey]!;
    const overcap = Math.max(0, uncapped - capped);
    return { capped, overcap, uncapped, hasOvercapData: true };
  }
  return { capped, overcap: 0, uncapped: capped, hasOvercapData: false };
}

const CHARGE_CONFIG_KEYS = ["usePowerCharges", "useFrenzyCharges", "useEnduranceCharges"] as const;

function chargeNames(keys: readonly string[]): string {
  return keys.map((k) => k.replace(/^use|Charges$/g, "")).join("/");
}

export interface AuditPobBuildOptions {
  ignoredResists?: readonly string[];
  dpsWithoutBarrage?: number | null;
  include_slot_impact?: boolean;
  notCounted?: PobNotCountedLedger;
  slotImpacts?: SlotImpactEntry[];
}

function normalizeIgnoredResistSet(
  ignored: readonly string[] | undefined,
  isCi: boolean,
): Set<"fire" | "cold" | "lightning" | "chaos"> {
  const out = new Set<"fire" | "cold" | "lightning" | "chaos">();
  if (isCi) out.add("chaos");
  for (const entry of ignored ?? []) {
    const clean = entry.trim().toLowerCase().replace(/resist$/, "");
    if (clean === "fire" || clean === "cold" || clean === "lightning" || clean === "chaos") {
      out.add(clean);
    }
  }
  return out;
}

const FLAT_LIFE_MOD_RE = /\+\s*(\d+)\s+to\s+maximum\s+Life\b/i;
const FLAT_ES_MOD_RE = /\+\s*(\d+)\s+to\s+maximum\s+Energy\s+Shield\b/i;
const FLAT_STR_MOD_RE = /\+\s*(\d+)\s+to\s+Strength\b/i;
const FLAT_INT_MOD_RE = /\+\s*(\d+)\s+to\s+Intelligence\b/i;
const FLAT_ALL_ATTR_MOD_RE = /\+\s*(\d+)\s+to\s+all\s+Attributes\b/i;
const HEADER_ES_LINE_RE = /^Energy Shield:\s*(\d+)/im;

interface StaticXmlBaseline {
  baseLife: number;
  flatLife: number;
  flatEs: number;
  flatStr: number;
  flatInt: number;
  life: number;
  es: number;
  ehp: number;
}

/**
 * Computes a conservative static Life/ES/EHP baseline when a valid PoB2 XML omits pre-baked
 * `<PlayerStat>` defensive pool tags (`Life`, `EnergyShield`, `TotalEHP`, `EHP`).
 * Uses PoE2 level base Life (`28 + 12 * level`) plus flat Life/ES/Str/Int from active items
 * and allocated passive tree nodes. Never fabricates DPS.
 */
function estimateStaticXmlBaseline(build: ParsedPobBuild): StaticXmlBaseline {
  const level = Math.max(1, build.level || 1);
  const baseLife = 28 + 12 * level;
  let flatLife = 0;
  let flatEs = 0;
  let flatStr = 0;
  let flatInt = 0;

  const addModLine = (line: string, skipEs: boolean) => {
    const clean = line.replace(/\{[^}]*\}/g, "");
    const lm = clean.match(FLAT_LIFE_MOD_RE);
    if (lm) flatLife += Number(lm[1]);
    if (!skipEs) {
      const em = clean.match(FLAT_ES_MOD_RE);
      if (em) flatEs += Number(em[1]);
    }
    const sm = clean.match(FLAT_STR_MOD_RE);
    if (sm) flatStr += Number(sm[1]);
    const im = clean.match(FLAT_INT_MOD_RE);
    if (im) flatInt += Number(im[1]);
    const am = clean.match(FLAT_ALL_ATTR_MOD_RE);
    if (am) {
      const v = Number(am[1]);
      flatStr += v;
      flatInt += v;
    }
  };

  for (const item of build.items) {
    if (item.isSwap) continue;
    const headerEsMatch = item.raw.match(HEADER_ES_LINE_RE);
    const hasHeaderEs = Boolean(headerEsMatch);
    if (headerEsMatch) flatEs += Number(headerEsMatch[1]);
    for (const mod of [...(item.implicits ?? []), ...(item.explicits ?? [])]) {
      addModLine(mod, hasHeaderEs);
    }
  }

  const seenNodes = new Set<number>();
  for (const nodeId of build.passiveNodeIds) {
    if (seenNodes.has(nodeId)) continue;
    seenNodes.add(nodeId);
    const looked = lookupTreeNode(nodeId);
    if (!looked?.stats?.length) continue;
    for (const st of looked.stats) {
      addModLine(st, false);
    }
  }

  const lifeFromStr = hasGiantsBloodKeystone(build) ? flatStr : flatStr * 2;
  const life = Math.round(baseLife + flatLife + lifeFromStr);
  const es = Math.round(flatEs);
  const ehp = Math.round(life + es);
  return { baseLife, flatLife, flatEs, flatStr, flatInt, life, es, ehp };
}

const OFFLINE_EXPLICIT_UNPARSED_RE =
  /\{custom\}|\b(?:unrecogni[sz]ed|unsupported|unknown\s+mod|unparsed)\b|^custom:/i;

const RAVEN_TOUCHED_RE = /\braven[- ]touched\b/i;

const OFFLINE_KNOWN_MOD_WORD_RE =
  /\b(?:increased|reduced|more|less|added|adds?|gain|gains|grants?|allocates?|cannot|never|always|your|you|enemies|enemy|allies|nearby|converted|counts?|immune|unaffected|lucky|unlucky|culled|culling|onslaught|phasing|tailwind|adrenaline|rage|fortif|corrupted|sanctified|mirrored|fractured|synthesised|split|double|triple|halved|ignore|ignores?|invert|inverts?|recover|regenerate|regeneration|leech|block|evade|evasion|armour|deflect|resistance|resist|life|mana|energy|shield|spirit|strength|dexterity|intelligence|attribute|damage|attack|cast|speed|critical|crit|level|skill|gem|socket|projectile|chain|fork|pierce|area|duration|cooldown|reservation|mana\s+cost|charge|bleed|ignite|poison|shock|chill|freeze|electrocute|impale|expose|exposure|curse|aura|herald|minion|totem|trap|mine|flask|charm|rarity|quantity|movement|stun|freeze|slow|blind|maim|hinder|wither|intimidate|unnerve|shatter|burn|hit|hits|kill|kills|weapon|shield|quiver|ring|amulet|belt|helm|gloves|boots|body|armour|staff|bow|crossbow|wand|sceptre|spear|mace|axe|sword|dagger|claw|flail)\b/i;

const HEADER_ARMOUR_LINE_RE = /^Armour:\s*(\d+)/im;
const HEADER_EVASION_LINE_RE = /^Evasion(?: Rating)?:\s*(\d+)/im;
const HEADER_SPIRIT_LINE_RE = /^Spirit:\s*(\d+)/im;
const HEADER_PHYS_DMG_RE = /^Physical Dmg:\s*(\d+)-(\d+)/im;
const HEADER_ELE_DMG_RE = /^Elemental Dmg:\s*(\d+)-(\d+)/im;
const HEADER_CHAOS_DMG_RE = /^Chaos Dmg:\s*(\d+)-(\d+)/im;
const HEADER_APS_RE = /^Attacks per Second:\s*(\d+(?:\.\d+)?)/im;

const FLAT_DEX_MOD_RE = /([+-]\s*\d+)\s+to\s+Dexterity\b/i;
const FLAT_SPIRIT_MOD_RE = /([+-]\s*\d+)\s+to\s+Spirit\b/i;
const SIGNED_LIFE_MOD_RE = /([+-]\s*\d+)\s+to\s+maximum\s+Life\b/i;
const SIGNED_ES_MOD_RE = /([+-]\s*\d+)\s+to\s+maximum\s+Energy\s+Shield\b/i;
const SIGNED_STR_MOD_RE = /([+-]\s*\d+)\s+to\s+Strength\b/i;
const SIGNED_INT_MOD_RE = /([+-]\s*\d+)\s+to\s+Intelligence\b/i;
const SIGNED_ALL_ATTR_MOD_RE = /([+-]\s*\d+)\s+to\s+all\s+Attributes\b/i;
const SINGLE_RES_MOD_RE = /([+-]\s*\d+)%\s+to\s+(Fire|Cold|Lightning|Chaos)\s+Resistance\b/i;
const DUAL_RES_MOD_RE = /([+-]\s*\d+)%\s+to\s+(Fire|Cold|Lightning|Chaos)\s+and\s+(Fire|Cold|Lightning|Chaos)\s+Resistances?\b/i;
const ALL_ELE_RES_MOD_RE = /([+-]\s*\d+)%\s+to\s+all\s+Elemental\s+Resistances\b/i;
const GEM_LEVEL_MOD_RE = /\+\s*(\d+)\s+to\s+(?:the\s+)?Level\s+of\s+.*Skills?\b/i;
const INC_DMG_MOD_RE = /(\d+)%\s+(?:increased|more)\s+(?:.*?\s+)?(?:Damage|Spell Damage|Attack Damage|Elemental Damage|Physical Damage|Chaos Damage|Fire Damage|Cold Damage|Lightning Damage)\b/i;
const INC_SPEED_MOD_RE = /(\d+)%\s+increased\s+(?:Attack|Cast|Skill)\s+Speed\b/i;
const CRIT_MOD_RE = /(\d+)%\s+increased\s+Critical\s+(?:Hit\s+Chance|Strike\s+Chance|Damage\s+Bonus)\b/i;
const FLAT_ADDED_DMG_RE = /Adds\s+(\d+)\s+to\s+(\d+)\s+(?:Physical|Fire|Cold|Lightning|Chaos)\s+Damage\b/i;

function parseSignedInt(raw: string): number {
  const cleaned = raw.replace(/\s+/g, "");
  const n = Number(cleaned);
  return Number.isFinite(n) ? n : 0;
}

function round1(n: number): number {
  return Math.round(n * 10) / 10;
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

/**
 * Compares `<Slot name="..." itemId="N">` in the active `<ItemSet>` (or `<Items>`)
 * against `<Item id="N">` definitions in raw PoB2 XML to surface silently dropped items offline.
 */
function findDroppedItemsInXml(xml: string): Array<{ slot: string; item_id: number }> {
  const dropped: Array<{ slot: string; item_id: number }> = [];
  if (!xml) return dropped;
  const ast = parsePobXml(xml);
  const itemsEl = findXmlElement(ast, "Items");
  if (!itemsEl) return dropped;

  const definedIds = new Set<number>();
  for (const itemEl of findAllXmlElements(itemsEl, "Item")) {
    const idRaw = getXmlAttr(itemEl, "id");
    const id = idRaw ? Number(idRaw) : 0;
    if (Number.isFinite(id) && id > 0) definedIds.add(id);
  }

  const activeSetId = getXmlAttr(itemsEl, "activeItemSet");
  const itemSets = getXmlChildren(itemsEl, "ItemSet");
  const chosenSet = itemSets.length
    ? (itemSets.find((s) => activeSetId && getXmlAttr(s, "id") === activeSetId) ?? itemSets[0]!)
    : itemsEl;

  for (const slotEl of findAllXmlElements(chosenSet, "Slot")) {
    const slotName = getXmlAttr(slotEl, "name");
    const idRaw = getXmlAttr(slotEl, "itemId");
    const id = idRaw ? Number(idRaw) : 0;
    if (slotName && id > 0 && !definedIds.has(id)) {
      dropped.push({ slot: slotName, item_id: id });
    }
  }
  return dropped;
}

function buildOfflineNotCounted(
  build: ParsedPobBuild,
  droppedItems: Array<{ slot: string; item_id: number }> = [],
): PobNotCountedLedger {
  const unmapped_passives: number[] = [];
  const seenNodes = new Set<number>();
  for (const nodeId of build.passiveNodeIds) {
    if (seenNodes.has(nodeId)) continue;
    seenNodes.add(nodeId);
    try {
      if (!lookupTreeNode(nodeId)) {
        unmapped_passives.push(nodeId);
      }
    } catch {
      // Tree pack unavailable; skip offline unmapped node lookup safely.
      break;
    }
  }
  unmapped_passives.sort((a, b) => a - b);

  const unparsed_mod_lines: Array<{ slot: string; line: string }> = [];
  const seenLines = new Set<string>();
  for (const item of build.items) {
    if (item.isSwap) continue;
    for (const rawLine of [...(item.implicits ?? []), ...(item.explicits ?? [])]) {
      const trimmed = rawLine.trim();
      if (!trimmed) continue;
      const stripped = trimmed.replace(/\{[^}]*\}/g, "").trim();
      // Raven-Touched (from Raven-Touched Shard socket-bound Helmet augment) is a recognized 2nd Anoint keyword.
      if (RAVEN_TOUCHED_RE.test(stripped)) continue;
      const explicitUnparsed = OFFLINE_EXPLICIT_UNPARSED_RE.test(trimmed);
      const looksUnrecognized =
        !explicitUnparsed &&
        stripped.length >= 8 &&
        !/\d/.test(stripped) &&
        !OFFLINE_KNOWN_MOD_WORD_RE.test(stripped);
      if (explicitUnparsed || looksUnrecognized) {
        const display = stripped || trimmed;
        const key = `${item.slot}\0${display}`;
        if (!seenLines.has(key)) {
          seenLines.add(key);
          unparsed_mod_lines.push({ slot: item.slot, line: display });
        }
      }
    }
  }

  return {
    dropped_items: droppedItems.map((d) => ({ slot: d.slot, item_id: d.item_id })),
    unmapped_passives,
    unparsed_mod_lines,
  };
}

interface ItemStatProfile {
  life: number;
  es: number;
  armour: number;
  evasion: number;
  spirit: number;
  fireRes: number;
  coldRes: number;
  lightningRes: number;
  chaosRes: number;
  str: number;
  dex: number;
  int: number;
  gemLevels: number;
  dpsScore: number;
}

function emptyItemStatProfile(): ItemStatProfile {
  return {
    life: 0,
    es: 0,
    armour: 0,
    evasion: 0,
    spirit: 0,
    fireRes: 0,
    coldRes: 0,
    lightningRes: 0,
    chaosRes: 0,
    str: 0,
    dex: 0,
    int: 0,
    gemLevels: 0,
    dpsScore: 0,
  };
}

function extractItemStatProfile(item: PobItemSlot): ItemStatProfile {
  const p = emptyItemStatProfile();
  const raw = item.raw ?? "";

  const headerEs = raw.match(HEADER_ES_LINE_RE);
  const hasHeaderEs = Boolean(headerEs);
  if (headerEs) p.es += Number(headerEs[1]);

  const headerArmour = raw.match(HEADER_ARMOUR_LINE_RE);
  if (headerArmour) p.armour += Number(headerArmour[1]);

  const headerEvasion = raw.match(HEADER_EVASION_LINE_RE);
  if (headerEvasion) p.evasion += Number(headerEvasion[1]);

  const headerSpirit = raw.match(HEADER_SPIRIT_LINE_RE);
  if (headerSpirit) p.spirit += Number(headerSpirit[1]);

  const aps = Number(raw.match(HEADER_APS_RE)?.[1] ?? 1) || 1;
  const physDmg = raw.match(HEADER_PHYS_DMG_RE);
  if (physDmg) p.dpsScore += ((Number(physDmg[1]) + Number(physDmg[2])) / 2) * aps;
  const eleDmg = raw.match(HEADER_ELE_DMG_RE);
  if (eleDmg) p.dpsScore += ((Number(eleDmg[1]) + Number(eleDmg[2])) / 2) * aps;
  const chaosDmg = raw.match(HEADER_CHAOS_DMG_RE);
  if (chaosDmg) p.dpsScore += ((Number(chaosDmg[1]) + Number(chaosDmg[2])) / 2) * aps;

  for (const mod of [...(item.implicits ?? []), ...(item.explicits ?? [])]) {
    const clean = mod.replace(/\{[^}]*\}/g, "").trim();
    if (!clean) continue;

    const lm = clean.match(SIGNED_LIFE_MOD_RE);
    if (lm) p.life += parseSignedInt(lm[1]!);

    if (!hasHeaderEs) {
      const em = clean.match(SIGNED_ES_MOD_RE);
      if (em) p.es += parseSignedInt(em[1]!);
    }

    const sm = clean.match(SIGNED_STR_MOD_RE);
    if (sm) p.str += parseSignedInt(sm[1]!);

    const dm = clean.match(FLAT_DEX_MOD_RE);
    if (dm) p.dex += parseSignedInt(dm[1]!);

    const im = clean.match(SIGNED_INT_MOD_RE);
    if (im) p.int += parseSignedInt(im[1]!);

    const am = clean.match(SIGNED_ALL_ATTR_MOD_RE);
    if (am) {
      const v = parseSignedInt(am[1]!);
      p.str += v;
      p.dex += v;
      p.int += v;
    }

    const spm = clean.match(FLAT_SPIRIT_MOD_RE);
    if (spm) p.spirit += parseSignedInt(spm[1]!);

    const allRes = clean.match(ALL_ELE_RES_MOD_RE);
    if (allRes) {
      const v = parseSignedInt(allRes[1]!);
      p.fireRes += v;
      p.coldRes += v;
      p.lightningRes += v;
    } else {
      const dualRes = clean.match(DUAL_RES_MOD_RE);
      if (dualRes) {
        const v = parseSignedInt(dualRes[1]!);
        for (const el of [dualRes[2]!.toLowerCase(), dualRes[3]!.toLowerCase()]) {
          if (el === "fire") p.fireRes += v;
          else if (el === "cold") p.coldRes += v;
          else if (el === "lightning") p.lightningRes += v;
          else if (el === "chaos") p.chaosRes += v;
        }
      } else {
        const sRes = clean.match(SINGLE_RES_MOD_RE);
        if (sRes) {
          const v = parseSignedInt(sRes[1]!);
          const el = sRes[2]!.toLowerCase();
          if (el === "fire") p.fireRes += v;
          else if (el === "cold") p.coldRes += v;
          else if (el === "lightning") p.lightningRes += v;
          else if (el === "chaos") p.chaosRes += v;
        }
      }
    }

    const gemLvl = clean.match(GEM_LEVEL_MOD_RE);
    if (gemLvl) {
      const lvl = Number(gemLvl[1]);
      p.gemLevels += lvl;
      p.dpsScore += lvl * 45;
    }

    const addedDmg = clean.match(FLAT_ADDED_DMG_RE);
    if (addedDmg) {
      p.dpsScore += (Number(addedDmg[1]) + Number(addedDmg[2])) / 2;
    }

    const incDmg = clean.match(INC_DMG_MOD_RE);
    if (incDmg) p.dpsScore += Number(incDmg[1]) * 1.2;

    const incSpd = clean.match(INC_SPEED_MOD_RE);
    if (incSpd) p.dpsScore += Number(incSpd[1]) * 2.5;

    const crit = clean.match(CRIT_MOD_RE);
    if (crit) p.dpsScore += Number(crit[1]) * 0.8;
  }

  return p;
}

function computeOfflineSlotImpacts(
  build: ParsedPobBuild,
  baseLife: number,
  baseEs: number,
  baseEhp: number,
): SlotImpactEntry[] {
  const worn = build.items.filter((i) => !i.isSwap && !/^Jewel\s/i.test(i.slot));
  if (worn.length === 0) return [];
  const giantsBlood = hasGiantsBloodKeystone(build);
  const profiles = worn.map((item) => ({ item, prof: extractItemStatProfile(item) }));
  const totalDpsScore = profiles.reduce((acc, x) => acc + Math.max(0, x.prof.dpsScore), 0);
  const poolDenom = Math.max(1, baseEhp > 0 ? baseEhp : baseLife + baseEs);

  return profiles.map(({ item, prof }) => {
    const lifeDelta = -Math.round(prof.life + prof.str * (giantsBlood ? 1 : 2));
    const esDelta = -Math.round(prof.es);
    const ehpLost = Math.max(0, -lifeDelta) + Math.max(0, -esDelta) + (prof.armour + prof.evasion) * 0.05;
    const ehpDeltaPct =
      prof.life === 0 && prof.es === 0 && prof.str === 0 && prof.armour === 0 && prof.evasion === 0
        ? 0
        : -Math.min(100, round1((ehpLost / poolDenom) * 100));
    const dpsDeltaPct =
      totalDpsScore > 0 && prof.dpsScore > 0
        ? -Math.min(100, round1((prof.dpsScore / totalDpsScore) * 100))
        : 0;
    return {
      slot: item.slot,
      item_name: stripPobColorCodes(item.name || item.base || ""),
      dps_delta_pct: dpsDeltaPct === 0 ? 0 : dpsDeltaPct,
      ehp_delta_pct: ehpDeltaPct === 0 ? 0 : ehpDeltaPct,
      life_delta: lifeDelta === 0 ? 0 : lifeDelta,
      es_delta: esDelta === 0 ? 0 : esDelta,
      fire_res_delta: -Math.round(prof.fireRes) || 0,
      cold_res_delta: -Math.round(prof.coldRes) || 0,
      lightning_res_delta: -Math.round(prof.lightningRes) || 0,
      chaos_res_delta: -Math.round(prof.chaosRes) || 0,
      spirit_delta: -Math.round(prof.spirit) || 0,
      calculation_method: "offline_heuristic",
    };
  });
}

function mergeDroppedItems(
  a: ReadonlyArray<{ slot: string; item_id: number }>,
  b: ReadonlyArray<{ slot: string; item_id: number }>,
): Array<{ slot: string; item_id: number }> {
  const out: Array<{ slot: string; item_id: number }> = [];
  const seen = new Set<string>();
  for (const d of [...a, ...b]) {
    if (!d || typeof d.slot !== "string" || typeof d.item_id !== "number") continue;
    const key = `${d.slot}\0${d.item_id}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ slot: d.slot, item_id: d.item_id });
  }
  return out;
}

function normalizeEngineNotCounted(
  raw: unknown,
  fallback: PobNotCountedLedger,
): PobNotCountedLedger {
  if (!raw || typeof raw !== "object") return fallback;
  const obj = raw as Record<string, unknown>;
  const droppedRaw = Array.isArray(obj.dropped_items)
    ? (obj.dropped_items as Array<{ slot?: unknown; item_id?: unknown }>)
        .filter((d): d is { slot: string; item_id: number } => typeof d?.slot === "string" && typeof d?.item_id === "number")
    : [];
  const unmappedRaw = Array.isArray(obj.unmapped_passives)
    ? (obj.unmapped_passives as unknown[]).filter((n): n is number => typeof n === "number" && Number.isFinite(n))
    : [];
  const unparsedRaw = Array.isArray(obj.unparsed_mod_lines)
    ? (obj.unparsed_mod_lines as Array<{ slot?: unknown; line?: unknown }>)
        .filter((l): l is { slot: string; line: string } => typeof l?.slot === "string" && typeof l?.line === "string")
    : [];

  const mergedUnmapped = [...new Set([...unmappedRaw, ...fallback.unmapped_passives])].sort((x, y) => x - y);
  const mergedUnparsed: Array<{ slot: string; line: string }> = [];
  const seenLines = new Set<string>();
  for (const l of [...unparsedRaw, ...fallback.unparsed_mod_lines]) {
    if (RAVEN_TOUCHED_RE.test(l.line)) continue;
    const key = `${l.slot}\0${l.line}`;
    if (seenLines.has(key)) continue;
    seenLines.add(key);
    mergedUnparsed.push({ slot: l.slot, line: l.line });
  }
  return {
    dropped_items: mergeDroppedItems(droppedRaw, fallback.dropped_items),
    unmapped_passives: mergedUnmapped,
    unparsed_mod_lines: mergedUnparsed,
  };
}

function normalizeEngineSlotImpacts(raw: unknown): SlotImpactEntry[] | null {
  if (!Array.isArray(raw)) return null;
  const out: SlotImpactEntry[] = [];
  for (const entry of raw) {
    if (!entry || typeof entry !== "object") continue;
    const o = entry as Record<string, unknown>;
    if (typeof o.slot !== "string") continue;
    const n = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : 0);
    out.push({
      slot: o.slot,
      item_name: typeof o.item_name === "string" ? o.item_name : "",
      dps_delta_pct: round1(n(o.dps_delta_pct)),
      ehp_delta_pct: round1(n(o.ehp_delta_pct)),
      life_delta: Math.round(n(o.life_delta)),
      es_delta: Math.round(n(o.es_delta)),
      fire_res_delta: Math.round(n(o.fire_res_delta)),
      cold_res_delta: Math.round(n(o.cold_res_delta)),
      lightning_res_delta: Math.round(n(o.lightning_res_delta)),
      chaos_res_delta: Math.round(n(o.chaos_res_delta)),
      spirit_delta: Math.round(n(o.spirit_delta)),
      calculation_method: "pob_engine",
    });
  }
  return out;
}

function scoreSwapForGoal(
  goal: PobCompareGoal,
  deltas: {
    dps_delta_pct: number | null;
    ehp_delta_pct: number | null;
    life_delta: number;
    es_delta: number;
  },
): number {
  const dps = deltas.dps_delta_pct ?? 0;
  const ehp = deltas.ehp_delta_pct ?? 0;
  switch (goal) {
    case "dps":
      return round2(dps);
    case "ehp":
      return round2(ehp);
    case "life":
      return Math.round(deltas.life_delta);
    case "balanced":
      return round2(dps * 0.5 + ehp * 0.5);
  }
}

/**
 * Pinnacle Boss Dewatering & Telemetry Audit:
 * - Extracts full DPS breakdown (hit vs Bleed/Ignite/Poison DoT) and max-hit defensive profile
 * - Inspects PoB config checkboxes honestly (distinguishing heuristic discounts from simulated Pinnacle Boss DPS)
 * - Surfaces equipped gear, weapon swap, empty main slots, special item interactions, socketed jewels, and actionable bottlenecks.
 */
export function auditPobBuild(build: ParsedPobBuild, opts: AuditPobBuildOptions = {}): PobAuditResult {
  const s = build.stats;
  const c = build.config;
  const ph = build.configPlaceholders;

  const damage_breakdown = extractBuildDps(s);
  const dps = damage_breakdown.primary_dps;

  const hasPrebakedPoolStats =
    s.TotalEHP !== undefined ||
    s.EHP !== undefined ||
    s.Life !== undefined ||
    s.EnergyShield !== undefined ||
    s["Spec:EnergyShield"] !== undefined;
  const staticBaseline = !hasPrebakedPoolStats && build.level >= 1 ? estimateStaticXmlBaseline(build) : null;

  const ehp = staticBaseline ? staticBaseline.ehp : pickPositiveStat(s, "TotalEHP", "EHP");
  const life = staticBaseline ? staticBaseline.life : pickPositiveStat(s, "Life");
  const es = staticBaseline ? staticBaseline.es : pickPositiveStat(s, "EnergyShield", "Spec:EnergyShield");
  const spirit = pickPositiveStat(s, "Spirit", "MaximumSpirit");
  const spiritUnreserved = typeof s.SpiritUnreserved === "number" && Number.isFinite(s.SpiritUnreserved)
    ? Math.round(s.SpiritUnreserved)
    : undefined;
  const armour = pickStat(s, "Armour");
  const evasion = pickStat(s, "Evasion");
  const physDr = pickStat(s, "PhysicalDamageReduction");
  const fireResInfo = resolveResistanceStat(s, "FireResist", "FireResistOverCap", "FireResistTotal");
  const coldResInfo = resolveResistanceStat(s, "ColdResist", "ColdResistOverCap", "ColdResistTotal");
  const lightResInfo = resolveResistanceStat(s, "LightningResist", "LightningResistOverCap", "LightningResistTotal");
  const chaosResInfo = resolveResistanceStat(s, "ChaosResist", "ChaosResistOverCap", "ChaosResistTotal");
  const fireRes = fireResInfo.capped;
  const coldRes = coldResInfo.capped;
  const lightRes = lightResInfo.capped;
  const chaosRes = chaosResInfo.capped;
  const is_ci = (life === 1 && es >= 500) || chaosRes >= 100;
  const ignoredResSet = normalizeIgnoredResistSet(opts.ignoredResists, is_ci);
  const ignored_resists = [...ignoredResSet].map((el) => `${el[0]!.toUpperCase()}${el.slice(1)}Resist`);
  const dpsWithoutBarrage =
    typeof opts.dpsWithoutBarrage === "number" && Number.isFinite(opts.dpsWithoutBarrage) && opts.dpsWithoutBarrage > 0
      ? Math.round(opts.dpsWithoutBarrage)
      : null;
  const barrageInflated = dpsWithoutBarrage !== null && dps > 0 && dpsWithoutBarrage < dps * 0.98;
  const block = pickPositiveStat(s, "EffectiveBlockChance", "BlockChance");

  const max_hits = {
    physical: Math.round(pickStat(s, "PhysicalMaximumHitTaken")),
    fire: Math.round(pickStat(s, "FireMaximumHitTaken")),
    cold: Math.round(pickStat(s, "ColdMaximumHitTaken")),
    lightning: Math.round(pickStat(s, "LightningMaximumHitTaken")),
    chaos: Math.round(pickStat(s, "ChaosMaximumHitTaken")),
  };

  // Config visibility
  // PoB omits inputs left at their default, and the default for enemyIsBoss is "Pinnacle".
  const enemyIsBoss = typeof c.enemyIsBoss === "string" && c.enemyIsBoss.trim() ? c.enemyIsBoss.trim() : "Pinnacle";
  const activeConditions = Object.entries(c)
    .filter(([k, v]) => v === true && /^(?:condition|use|config|enemy)/i.test(k))
    .map(([k]) => k)
    .sort();

  const customMods =
    build.customMods ??
    (typeof c.customMods === "string"
      ? c.customMods
          .split(/\r?\n/)
          .map((line) => line.trim())
          .filter((line) => line.length > 0 && !line.startsWith("#") && !line.startsWith("//") && !/^-+$/.test(line))
      : []);

  const numericOverrides: Record<string, number> = build.configNumbers
    ? { ...build.configNumbers }
    : Object.fromEntries(
        Object.entries(c).filter((entry): entry is [string, number] => typeof entry[1] === "number" && Number.isFinite(entry[1])),
      );

  const config_summary: PobAuditResult["config_summary"] = {
    enemy_is_boss: enemyIsBoss,
    enemy_level: readConfigNum(c, ph, "enemyLevel"),
    enemy_resistances: {
      fire: readConfigNum(c, ph, "enemyFireResist"),
      cold: readConfigNum(c, ph, "enemyColdResist"),
      lightning: readConfigNum(c, ph, "enemyLightningResist"),
      chaos: readConfigNum(c, ph, "enemyChaosResist"),
    },
    enemy_armour: readConfigNum(c, ph, "enemyArmour"),
    active_conditions: activeConditions,
    custom_mods: customMods,
    numeric_overrides: numericOverrides,
  };

  // Config inflation flags — detected honestly without fabricated % discounts (PoB2 engine required for real deltas)
  const inflation_flags: PobAuditResult["inflation_flags"] = [];
  const unmodeled_combo_factors: string[] = [];
  const noteUnmodeled = (factor: string) => {
    if (!unmodeled_combo_factors.includes(factor)) unmodeled_combo_factors.push(factor);
  };
  let sheet_dps_unreliable = false;

  if (barrageInflated && dpsWithoutBarrage !== null) {
    const discPct = Math.max(0, Math.round(((dps - dpsWithoutBarrage) / dps) * 1000) / 10);
    inflation_flags.push({
      flag: "barrage_cooldown_inflation",
      severity: discPct >= 25 ? "high" : "medium",
      reason: `PoB2 counts Barrage's repeats on every shot and ignores its cooldown, so ${Math.round(dps).toLocaleString()} DPS is an upper bound. DPS without Barrage is ${dpsWithoutBarrage.toLocaleString()} (-${discPct}%); sustained DPS lies between the two.`,
      dps_discount_pct: discPct,
    });
    sheet_dps_unreliable = true;
    noteUnmodeled("barrage_cooldown_repeats");
  }

  if (enemyIsBoss === "None") {
    if (damage_breakdown.dominant_profile === "bleed_dot") {
      inflation_flags.push({
        flag: "boss_not_set",
        severity: "high",
        reason: `Target enemy is not set to Pinnacle Boss. ${damage_breakdown.bleed_share_pct}% of DPS is Bleed (Physical DoT, affected by Pinnacle ailment thresholds & Blood Barbs mitigation). PoB2 engine required to simulate exact Pinnacle Boss DPS.`,
        dps_discount_pct: null,
      });
    } else if (damage_breakdown.dominant_profile === "poison_dot") {
      inflation_flags.push({
        flag: "boss_not_set",
        severity: "high",
        reason: "Target enemy is not set to Pinnacle Boss (Pinnacle bosses carry higher Chaos resistance and ailment thresholds). PoB2 engine required to simulate exact Pinnacle Boss DPS.",
        dps_discount_pct: null,
      });
    } else {
      inflation_flags.push({
        flag: "boss_not_set",
        severity: "high",
        reason: "Target enemy is not set to Pinnacle Boss (missing Pinnacle boss resistances, higher Armour, and higher ailment thresholds). PoB2 engine required to simulate exact Pinnacle Boss DPS.",
        dps_discount_pct: null,
      });
    }
  }

  if (c.conditionEnemyShocked === true && Number(c.conditionShockEffect ?? 20) > 25) {
    inflation_flags.push({
      flag: "inflated_shock",
      severity: "medium",
      reason: `Shock effect set to ${c.conditionShockEffect}% (PoE2 base Shock is 20%).`,
      dps_discount_pct: null,
    });
  }

  const chargeKeys = CHARGE_CONFIG_KEYS.filter((k) => c[k] === true);
  if (chargeKeys.length > 0) {
    inflation_flags.push({
      flag: "charges_assumed",
      severity: "medium",
      reason: `PoB assumes ${chargeNames(chargeKeys)} charges are always up (${chargeKeys.join(", ")}). Skills that consume charges (e.g. Eviscerate) can report several times their sustained DPS this way — run with PoB2 engine or untick in PoB Config to measure the floor.`,
      dps_discount_pct: null,
    });
  }

  if (c.conditionFullLife === true && c.conditionLowLife === true) {
    inflation_flags.push({
      flag: "contradictory_life_state",
      severity: "high",
      reason: "Both Full Life and Low Life checked at once.",
      dps_discount_pct: null,
    });
  }

  const onKillFlags = ["conditionKilledRecently", "conditionKilledAffectedByDoT", "conditionKilledWithHitsRecently"].filter(
    (k) => c[k] === true,
  );
  if (onKillFlags.length > 0) {
    inflation_flags.push({
      flag: "on_kill_conditions_enabled",
      severity: "high",
      reason: `On-kill PoB conditions ticked (${onKillFlags.join(", ")}) — inactive in pure single-target Pinnacle boss fights.`,
      dps_discount_pct: null,
    });
  }

  if (c.conditionCritRecently === true) {
    const critChance = pickStat(s, "CritChance", "PreEffectiveCritChance");
    const aps = pickStat(s, "Speed");
    const lowCrit = critChance > 0 && critChance < 35;
    const detail = lowCrit
      ? `despite only ${Math.round(critChance * 10) / 10}% Crit Chance${aps > 0 ? ` at ${Math.round(aps * 100) / 100} APS` : ""} — unreliable single-target uptime`
      : "verify sustained single-target uptime";
    inflation_flags.push({
      flag: "assumed_crit_recently",
      severity: "medium",
      reason: `conditionCritRecently is manually ticked (${detail}).`,
      dps_discount_pct: null,
    });
  }

  const conditionalEnemyDebuffs = [
    "conditionEnemyChilled",
    "conditionEnemyDazed",
    "conditionEnemyIgnited",
    "conditionEnemyFrozen",
    "conditionEnemyScorched",
    "conditionEnemyBrittle",
    "conditionEnemySapped",
    "conditionEnemyElectrocute",
    "conditionEnemyCoveredInAsh",
    "conditionEnemyIntimidated",
    "conditionEnemyUnnerved",
    "conditionEnemyMaimed",
    "conditionEnemyHindered",
  ].filter((k) => {
    if (c[k] !== true) return false;
    // Don't penalize Ignite condition on a primary Ignite build
    if (k === "conditionEnemyIgnited" && damage_breakdown.dominant_profile === "ignite_dot") return false;
    return true;
  });

  if (conditionalEnemyDebuffs.length >= 2 || conditionalEnemyDebuffs.includes("conditionEnemyFrozen")) {
    inflation_flags.push({
      flag: "assumed_conditional_ailments",
      severity: "medium",
      reason: `Multiple conditional enemy ailments/debuffs manually ticked (${conditionalEnemyDebuffs.join(", ")}) — verify reliable single-target boss uptime.`,
      dps_discount_pct: null,
    });
  }

  if (c.conditionBeenHitRecently === true) {
    inflation_flags.push({
      flag: "assumed_been_hit_recently",
      severity: "medium",
      reason: "conditionBeenHitRecently is manually ticked — buffs requiring you to take a hit recently are not permanently active.",
      dps_discount_pct: null,
    });
  }

  const offendingCustomMods = customMods.filter((line) => CUSTOM_MOD_MULTIPLIER_RE.test(line));
  if (offendingCustomMods.length > 0) {
    const quotedLines = offendingCustomMods.slice(0, 6).map((line) => `"${line}"`).join(", ");
    const extraCount = offendingCustomMods.length > 6 ? ` (+${offendingCustomMods.length - 6} more)` : "";
    inflation_flags.push({
      flag: "custom_mods_present",
      severity: "high",
      reason: `PoB Custom Modifiers inject unverified stat/damage multipliers (${offendingCustomMods.length} line(s)): ${quotedLines}${extraCount}.`,
      dps_discount_pct: null,
    });
  }

  const numericViolations: string[] = [];
  for (const [key, val] of Object.entries(numericOverrides)) {
    if (!Number.isFinite(val)) continue;
    const explicitMax = NUMERIC_CONFIG_MAX_BOUNDS[key];
    if (explicitMax !== undefined) {
      if (val > explicitMax || val < 0) {
        numericViolations.push(`${key}=${val} (sane PoE2 bound 0..${explicitMax})`);
      }
      continue;
    }
    if (
      !NUMERIC_CONFIG_UNBOUNDED_KEYS.has(key) &&
      /^(?:multiplier|override)|(?:Stacks|Charges|Stages)$/i.test(key) &&
      (val > 1000 || val < 0)
    ) {
      numericViolations.push(`${key}=${val} (exceeds sane bound <= 1000)`);
    }
  }
  if (numericViolations.length > 0) {
    inflation_flags.push({
      flag: "unrealistic_numeric_config",
      severity: "high",
      reason: `Unrealistic numeric PoB config input(s) exceed PoE2 bounds: ${numericViolations.join("; ")}.`,
      dps_discount_pct: null,
    });
  }

  // Passive tree analysis (computed once and shared by anti-synergy checks & tree_summary)
  const tree = analyzePobTree(build);
  const mainGroup =
    (build.mainSkillGroup != null ? build.skillGroups[build.mainSkillGroup] : undefined) ??
    build.skillGroups.find((g) => g.enabled && g.gems.some((gm) => gm.name === build.mainSkill));

  // PoE2 1.0.0 migration notes (removed Volatility, Catharsis, Vision Rune, Charm slot limit)
  const migration_notes: NonNullable<PobAuditResult["migration_notes"]> = [];
  const enabledGems = build.skillGroups.flatMap((g) => (g.enabled ? g.gems.filter((gm) => gm.enabled) : []));
  const activeGear = build.items.filter((i) => !i.isSwap);

  // Validate Low-Life enabler before trusting conditionLowLife
  if (c.conditionLowLife === true) {
    const lifeUnreservedPct = pickStat(s, "LifeUnreservedPercent");
    const lifeReservedPct = pickStat(s, "LifeReservedPercent");
    const lifeUnreserved = pickStat(s, "LifeUnreserved");
    const hasReservedToLowLife =
      (lifeUnreservedPct > 0 && lifeUnreservedPct <= 35) ||
      lifeReservedPct >= 65 ||
      (life > 0 && lifeUnreserved > 0 && lifeUnreserved / life <= 0.35);
    const hasCowardsLegacy = activeGear.some((i) => /coward'?s\s+legacy/i.test(i.name));
    const hasExplicitLowLifeMod =
      activeGear.some((i) => LOW_LIFE_ENABLER_MOD_RE.test(collectItemModText(i))) ||
      customMods.some((line) => LOW_LIFE_ENABLER_MOD_RE.test(line));
    const hasLowLifeEnabler = !is_ci && (hasReservedToLowLife || hasCowardsLegacy || hasExplicitLowLifeMod);
    if (!hasLowLifeEnabler) {
      inflation_flags.push({
        flag: "unverified_low_life",
        severity: "high",
        reason: is_ci
          ? "conditionLowLife is ticked on a Chaos Inoculation build (1/1 Life counts as Full Life, not Low Life)."
          : "conditionLowLife is ticked without a verified Low-Life enabler (unreserved Life is not <=35% and no Coward's Legacy / always-Low-Life modifier was found).",
        dps_discount_pct: null,
      });
      sheet_dps_unreliable = true;
      noteUnmodeled("unverified_low_life_condition");
    }
  }

  // Fast-path Darkness-vs-Rage mutual-exclusion check (runs only on Darkness builds)
  const isDarknessBuild =
    pickStat(s, "Darkness", "MaxDarkness", "MaximumDarkness") > 0 ||
    c.hasDarkness === true ||
    c.useDarkness === true ||
    tree.ascendancy_notables.some((n) => DARKNESS_NODE_RE.test(n.name)) ||
    tree.notables.some((n) => DARKNESS_NODE_RE.test(n.name)) ||
    tree.keystones.some((k) => DARKNESS_NODE_RE.test(k.name)) ||
    customMods.some((line) => DARKNESS_MOD_RE.test(line)) ||
    activeGear.some((i) => DARKNESS_MOD_RE.test(collectItemModText(i)));
  if (isDarknessBuild) {
    const activeRageSources: string[] = [];
    const dormantRageSources: string[] = [];
    const playerStr = typeof s.Str === "number" && Number.isFinite(s.Str) ? s.Str : null;

    if ((numericOverrides.multiplierRage ?? 0) > 0) {
      activeRageSources.push(`multiplierRage=${numericOverrides.multiplierRage}`);
    }
    for (const gm of enabledGems) {
      const clean = gm.isSupport ? stripSupportSuffix(gm.name) : gm.name.trim();
      if (RAGE_SKILL_OR_SUPPORT_RE.test(clean)) {
        activeRageSources.push(gm.name.trim());
      }
    }
    for (const item of activeGear) {
      const modText = collectItemModText(item);
      if (!RAGE_GAIN_MOD_RE.test(modText)) continue;
      const isMeginords = /meginord'?s\s+girdle/i.test(item.name);
      const gateMatch = modText.match(STR_GATE_RE);
      const strThreshold = gateMatch ? Number(gateMatch[1]) : isMeginords ? 200 : null;
      if (strThreshold !== null && playerStr !== null && playerStr < strThreshold) {
        dormantRageSources.push(`${item.name} (dormant: requires ${strThreshold} Str, have ${Math.round(playerStr)})`);
      } else {
        activeRageSources.push(`${item.name} (${item.slot})`);
      }
    }
    if (activeRageSources.length > 0) {
      inflation_flags.push({
        flag: "darkness_rage_conflict",
        severity: "high",
        reason: `Darkness build has active Rage source(s) (${activeRageSources.join(", ")}). Darkness and Rage are mutually exclusive — PoB DPS may include invalid Rage uptime${dormantRageSources.length > 0 ? ` (also dormant: ${dormantRageSources.join("; ")})` : ""}.`,
        dps_discount_pct: null,
      });
      sheet_dps_unreliable = true;
      noteUnmodeled("darkness_vs_rage_mutual_exclusion");
    } else if (dormantRageSources.length > 0) {
      inflation_flags.push({
        flag: "darkness_rage_dormant_trigger",
        severity: "medium",
        reason: `Darkness build equips Str-gated Rage trigger (${dormantRageSources.join("; ")}). Currently dormant below the Strength threshold, but investing past that threshold will conflict with Darkness.`,
        dps_discount_pct: null,
      });
    }
  }

  // Conditional-padding support gems on the main skill group (honest null discount)
  const mainSupports = mainGroup
    ? mainGroup.gems.filter((g) => g.enabled && g.isSupport)
    : enabledGems.filter((g) => g.isSupport);
  const flaggedConditionalSupports: Array<{ label: string; reason: string }> = [];
  const seenCondLabels = new Set<string>();
  for (const sup of mainSupports) {
    const clean = stripSupportSuffix(sup.name);
    const rule = CONDITIONAL_PADDING_SUPPORT_RULES.find((r) => r.match.test(clean));
    if (rule && !seenCondLabels.has(rule.label)) {
      seenCondLabels.add(rule.label);
      flaggedConditionalSupports.push({ label: rule.label, reason: rule.reason });
    }
  }
  if (flaggedConditionalSupports.length > 0) {
    inflation_flags.push({
      flag: "conditional_padding_support",
      severity: "medium",
      reason: `Main skill uses conditional-padding support(s) that inflate sheet/boss DPS: ${flaggedConditionalSupports.map((f) => `${f.label} (${f.reason})`).join("; ")}. PoB2 engine simulation is required for real sustained uptime (no fabricated % discount applied).`,
      dps_discount_pct: null,
    });
    sheet_dps_unreliable = true;
    for (const f of flaggedConditionalSupports) {
      noteUnmodeled(`conditional_support:${f.label.toLowerCase().replace(/\s+/g, "_")}`);
    }
  }

  // Resist-inversion / ignore-resist anti-synergy paired with penetration / exposure / curses
  const invertOrIgnoreSources: string[] = [];
  for (const gm of enabledGems) {
    if (/rakiata'?s\s+flow/i.test(gm.name)) {
      invertOrIgnoreSources.push(gm.name.trim());
    }
  }
  for (const item of activeGear) {
    if (RESIST_INVERT_OR_IGNORE_MOD_RE.test(collectItemModText(item))) {
      invertOrIgnoreSources.push(`${item.name} (${item.slot})`);
    }
  }
  for (const node of [...tree.keystones, ...tree.notables, ...tree.ascendancy_notables]) {
    if (node.stats.some((st) => RESIST_INVERT_OR_IGNORE_MOD_RE.test(st))) {
      invertOrIgnoreSources.push(node.name);
    }
  }
  if (customMods.some((line) => RESIST_INVERT_OR_IGNORE_MOD_RE.test(line))) {
    invertOrIgnoreSources.push("customMods resist invert/ignore");
  }
  if (invertOrIgnoreSources.length > 0) {
    const antiSynergyTargets: string[] = [];
    for (const gm of enabledGems) {
      if (ELE_PEN_EXPOSURE_CURSE_GEM_RE.test(gm.name)) {
        antiSynergyTargets.push(gm.name.trim());
      }
    }
    for (const key of [
      "conditionEnemyFireExposure",
      "conditionEnemyColdExposure",
      "conditionEnemyLightningExposure",
      "conditionEnemyElementalExposure",
    ]) {
      if (c[key] === true) antiSynergyTargets.push(key);
    }
    for (const item of activeGear) {
      if (ELE_PEN_EXPOSURE_MOD_RE.test(collectItemModText(item))) {
        antiSynergyTargets.push(`${item.name} (${item.slot})`);
      }
    }
    if (customMods.some((line) => ELE_PEN_EXPOSURE_MOD_RE.test(line))) {
      antiSynergyTargets.push("customMods pen/exposure");
    }
    const uniqueInvert = [...new Set(invertOrIgnoreSources)];
    const uniqueTargets = [...new Set(antiSynergyTargets)];
    if (uniqueTargets.length > 0) {
      inflation_flags.push({
        flag: "resist_inversion_anti_synergy",
        severity: "high",
        reason: `Resist inversion/ignore (${uniqueInvert.join(", ")}) paired with penetration/exposure/curse (${uniqueTargets.join(", ")}). Lowering resistances before inverting pushes inverted resistance toward 0% or positive (wasted or negative DPS), and penetration is wasted against ignored resistances.`,
        dps_discount_pct: null,
      });
      sheet_dps_unreliable = true;
      noteUnmodeled("resist_inversion_or_ignore_anti_synergy");
    }
  }
  const hasVolatilityGem = enabledGems.some((gm) => /\bvolatility\b/i.test(gm.name));
  const hasVolatilityConfig =
    c.conditionVolatility === true ||
    Object.keys(numericOverrides).some((k) => /volatility/i.test(k) && numericOverrides[k]! > 0) ||
    customMods.some((line) => /\bvolatility\b/i.test(line));
  if (hasVolatilityGem || hasVolatilityConfig) {
    const reason =
      "PoE2 1.0.0 migration: Volatility was removed in 1.0.0 (all sources removed and Volatility support gems deleted upon logging in); replace with a legal 1.0.0 support or scaling setup.";
    migration_notes.push({
      flag: "removed_volatility_1_0",
      severity: "medium",
      reason,
    });
    inflation_flags.push({
      flag: "removed_volatility_1_0",
      severity: "medium",
      reason,
      dps_discount_pct: null,
    });
  }

  if (enabledGems.some((gm) => /\bcatharsis\b/i.test(gm.name))) {
    migration_notes.push({
      flag: "removed_catharsis_1_0",
      severity: "low",
      reason:
        "PoE2 1.0.0 migration: Catharsis support can no longer be obtained and existing versions are deleted upon logging in.",
    });
  }

  const flaggedRemovedSupports = new Set<string>();
  const flaggedRenamedGems = new Set<string>();
  let flaggedRefutation = false;
  for (const gm of enabledGems) {
    const rawName = gm.name.trim();
    const cleanName = gm.isSupport ? rawName.replace(/\s+support$/i, "").trim() : rawName;
    const cleanLower = cleanName.toLowerCase();

    if (gm.isSupport && cleanLower !== "volatility" && cleanLower !== "catharsis") {
      const removedCanonical = REMOVED_SUPPORT_LOOKUP_1_0.get(cleanLower);
      if (removedCanonical && !flaggedRemovedSupports.has(cleanLower)) {
        flaggedRemovedSupports.add(cleanLower);
        const penHint = /penetration/i.test(removedCanonical)
          ? " (existing Fire/Cold/Lightning Penetration gems convert to Elemental Penetration)"
          : "";
        migration_notes.push({
          flag: "removed_support_1_0",
          severity: "low",
          reason: `PoE2 1.0.0 migration: ${removedCanonical} support can no longer be obtained in 1.0.0${penHint}.`,
        });
      }
    }

    if (!flaggedRefutation && /^refutation$/i.test(cleanName)) {
      flaggedRefutation = true;
      migration_notes.push({
        flag: "removed_refutation_1_0",
        severity: "low",
        reason: "PoE2 1.0.0 migration: Refutation can no longer be obtained in 1.0.0.",
      });
    }

    const renameHit = RENAMED_GEMS_1_0.find((r) => r.match.test(cleanName));
    if (renameHit && !flaggedRenamedGems.has(cleanLower)) {
      flaggedRenamedGems.add(cleanLower);
      migration_notes.push({
        flag: "renamed_gem_1_0",
        severity: "low",
        reason: `PoE2 1.0.0 migration: "${cleanName}" was renamed to ${renameHit.to} (${renameHit.note}).`,
      });
    }
  }

  // Unique item renames and legacy pre-1.0 Unique roll checks
  for (const item of build.items) {
    const modText = collectItemModText(item);
    const renameUnique = RENAMED_UNIQUES_1_0.find((u) => u.match.test(item.name));
    if (renameUnique) {
      migration_notes.push({
        flag: "renamed_unique_1_0",
        severity: "medium",
        reason: `PoE2 1.0.0 migration (${item.slot}): ${renameUnique.from} was renamed to ${renameUnique.to} (${renameUnique.note}).`,
      });
    }
    if (item.rarity === "unique" && /\bruneforged\b/i.test(`${item.name} ${item.base}`)) {
      migration_notes.push({
        flag: "renamed_unique_base_1_0",
        severity: "low",
        reason: `PoE2 1.0.0 migration (${item.slot}): Runeforged Unique upgrade bases were renamed to Runemastered in 1.0.0 (e.g. Runemastered Lace Hood).`,
      });
    }
    if (/sacred flame/i.test(item.name) && !/50%\s+reduced\s+spirit/i.test(modText)) {
      migration_notes.push({
        flag: "legacy_sacred_flame_1_0",
        severity: "medium",
        reason: `PoE2 1.0.0 migration (${item.slot}): Sacred Flame lacks "50% reduced Spirit" — newly dropped 1.0.0 copies roll 50% reduced Spirit (legacy pre-1.0 copies retain full Spirit).`,
      });
    }
    if (/alpha'?s howl/i.test(item.name) && /\+(?:6[1-9]|[7-9]\d|1\d\d)\s+(?:to\s+)?spirit/i.test(modText)) {
      migration_notes.push({
        flag: "legacy_alphas_howl_1_0",
        severity: "low",
        reason: `PoE2 1.0.0 migration (${item.slot}): Alpha's Howl lists legacy >60 Spirit (1.0.0 rolls +60 Spirit and adds Werewolf Pack; a Divine Orb lowers existing rolls).`,
      });
    }
    if (
      /olroth'?s resolve/i.test(item.name) &&
      (/regenerate\s+[\d.]+(?:-[\d.]+)?%\s+of\s+maximum\s+runic\s+ward/i.test(modText) ||
        /gain\s+guard\s+equal\s+to\s+current\s+runic\s+ward/i.test(modText) ||
        (!/lose\s+50%\s+of\s+current\s+runic\s+ward/i.test(modText) && /runic\s+ward|guard/i.test(modText)))
    ) {
      migration_notes.push({
        flag: "legacy_olroths_resolve_1_0",
        severity: "medium",
        reason: `PoE2 1.0.0 migration (${item.slot}): Olroth's Resolve uses pre-1.0 Ward/Guard wording (1.0.0 loses 50% of Current Runic Ward on end to gain 200% as Guard for 10 seconds).`,
      });
    }
    if (
      /brass dome/i.test(item.name) &&
      /(?:-5\s+to\s+-1%|(?:^|[^\d-])-[1-4]%\s+to\s+all\s+maximum\s+elemental\s+res)/im.test(modText)
    ) {
      migration_notes.push({
        flag: "legacy_brass_dome_1_0",
        severity: "medium",
        reason: `PoE2 1.0.0 migration (${item.slot}): The Brass Dome shows pre-1.0 Maximum Elemental Resistances (-5 to -1%); 1.0.0 rolls -10 to -5% (a Divine Orb updates existing copies).`,
      });
    }
    if (/icefang'?s?\s+orbit/i.test(item.name) && /chance\s+to\s+poison\s+on\s+hit/i.test(modText)) {
      migration_notes.push({
        flag: "legacy_icefangs_orbit_1_0",
        severity: "low",
        reason: `PoE2 1.0.0 migration (${item.slot}): Icefang's Orbit lists legacy Poison chance on Hit (1.0.0 grants 25–35% increased Poison Magnitude; a Divine Orb updates existing copies).`,
      });
    }
    if (/xoph'?s blood/i.test(item.name) && !/avatar\s+of\s+fire/i.test(modText)) {
      migration_notes.push({
        flag: "legacy_xophs_blood_1_0",
        severity: "low",
        reason: `PoE2 1.0.0 migration (${item.slot}): Xoph's Blood lacks Avatar of Fire (1.0.0 versions grant Avatar of Fire and 10–20% of Non-Fire Damage taken as Fire).`,
      });
    }
    if (/nebuloch/i.test(item.name) && /if\s+able\s+to\s+critically\s+hit/i.test(modText)) {
      migration_notes.push({
        flag: "legacy_nebuloch_1_0",
        severity: "low",
        reason: `PoE2 1.0.0 migration (${item.slot}): Nebuloch uses pre-1.0 Endurance crit wording (1.0.0 consumes an Endurance Charge for 150% of damage as extra Chaos Damage + 40–75% increased Crit Chance).`,
      });
    }
    if (
      /quiver/i.test(`${item.slot} ${item.base}`) &&
      /\+\s*([2-9])\s+to\s+Level\s+of\s+all\s+Projectile\s+Skills/i.test(modText)
    ) {
      migration_notes.push({
        flag: "legacy_quiver_proj_level_1_0",
        severity: "medium",
        reason: `PoE2 1.0.0 migration (${item.slot}): Quivers cap at +1 to Level of all Projectile Skills in 1.0.0 (+2 is no longer obtainable on Quivers).`,
      });
    }
  }

  for (const jewel of [...(build.jewels ?? []), ...build.items.filter((i) => /against the darkness/i.test(i.name))]) {
    if (!/against the darkness/i.test(jewel.name)) continue;
    const modText = collectItemModText(jewel);
    if (/\+(?:9|10|11|12)\s+(?:to\s+)?spirit/i.test(modText)) {
      migration_notes.push({
        flag: "legacy_against_the_darkness_1_0",
        severity: "medium",
        reason:
          "PoE2 1.0.0 migration: Against the Darkness lists legacy +9–12 Spirit on Notables (1.0.0 caps Notable Spirit at +6–8 and reduces all Radius Jewel radii by 30%).",
      });
      break;
    }
  }

  const seenRemovedRunes = new Set<string>();
  for (const item of build.items) {
    for (const rawRune of item.runes ?? []) {
      const cleanRune = rawRune.trim();
      const key = cleanRune.toLowerCase();
      if (!cleanRune || seenRemovedRunes.has(key) || !isRemovedRune(cleanRune)) continue;
      seenRemovedRunes.add(key);
      if (key === "vision rune") {
        migration_notes.push({
          flag: "removed_vision_rune_1_0",
          severity: "low",
          reason: "PoE2 1.0.0 migration: Vision Runes can no longer be obtained.",
        });
      } else {
        migration_notes.push({
          flag: "removed_rune_1_0",
          severity: "low",
          reason: `PoE2 1.0.0 migration: ${cleanRune} is removed/disabled and can no longer be obtained.`,
        });
      }
    }
  }

  const charmItemsCount = build.items.filter((i) => /^Charm\s+\d+$/i.test(i.slot)).length;
  if (charmItemsCount > POE2_MAX_CHARM_SLOTS) {
    migration_notes.push({
      flag: "charm_slot_cap_1_0",
      severity: "low",
      reason: `PoB lists ${charmItemsCount} Charm slots; PoE2 1.0.0 raises the maximum to ${POE2_MAX_CHARM_SLOTS} Charm slots.`,
    });
  }

  const setup_hint = pobSetupCommand();
  const dewatered_dps: number | null = null;
  const pinnacle_boss_dps: number | null = null;
  const dps_adjustment_method: PobAuditResult["stats"]["dps_adjustment_method"] = "pob_engine_required";

  const dps_adjustment_note = staticBaseline
    ? `Static XML baseline (no pre-baked <PlayerStat> tags): estimated conservative Life ${staticBaseline.life.toLocaleString()} (base ${staticBaseline.baseLife.toLocaleString()} at lv${build.level} + ${staticBaseline.flatLife} flat Life + ${staticBaseline.flatStr} Str), ES ${staticBaseline.es.toLocaleString()} (${staticBaseline.flatInt} flat Int noted), and EHP ${staticBaseline.ehp.toLocaleString()}. Full DPS, mitigation, and Pinnacle Boss numbers require PoB2 LuaJIT. Setup: ${setup_hint}`
    : inflation_flags.length === 0
      ? `PoB2 engine required for simulated Pinnacle Boss / sustained DPS; raw XML snapshot DPS (${dps.toLocaleString()}) is shown unadjusted. Setup: ${setup_hint}`
      : `PoB2 engine required — ${inflation_flags.length} config flag(s) detected, but no fabricated % discount is applied. Raw XML snapshot DPS (${dps.toLocaleString()}) is shown unadjusted. Setup: ${setup_hint}`;

  // Gear summary & special interactions
  const active_weapon_set: 1 | 2 | 3 = build.activeWeaponSet ?? (build.useSecondWeaponSet ? 2 : 1);
  const weapon1 = build.items.find((i) => i.slot === "Weapon 1");
  const weapon2 = build.items.find((i) => i.slot === "Weapon 2");
  const activeAltSuffix = active_weapon_set === 3 ? " Set 3" : active_weapon_set === 2 ? " Swap" : null;
  const activeAltW1Slot = activeAltSuffix ? `Weapon 1${activeAltSuffix}` : null;
  const activeAltW2Slot = activeAltSuffix ? `Weapon 2${activeAltSuffix}` : null;
  const weapon1Alt = activeAltW1Slot ? build.items.find((i) => i.slot === activeAltW1Slot) : undefined;
  const weapon2Alt = activeAltW2Slot ? build.items.find((i) => i.slot === activeAltW2Slot) : undefined;
  // When Weapon Set 2 or 3 is active and Weapon Set 1 has no equipped weapons (e.g., crossbow in Weapon 1 Swap),
  // that active set's weapon slots are the primary active weapon slots rather than swap slots.
  const swapSetIsPrimary =
    active_weapon_set !== 1 && !weapon1 && !weapon2 && Boolean(weapon1Alt || weapon2Alt);

  const isSwapItem = (item: PobItemSlot): boolean => {
    if (swapSetIsPrimary) {
      return (
        item.slot === "Weapon 1" ||
        item.slot === "Weapon 2" ||
        (/\b(?:Swap|Set 3)$/i.test(item.slot) && item.slot !== activeAltW1Slot && item.slot !== activeAltW2Slot)
      );
    }
    return Boolean(item.isSwap || /\b(?:Swap|Set 3)$/i.test(item.slot));
  };

  // Bonded: rune modifiers are strictly Shaman-only (or Wisdom of the Maji / explicit enabler)
  const bonded_active = isBondedActiveForBuild(build);
  const buildEnablingRunesList: BuildEnablingRuneEntry[] = [];
  const equipped: PobAuditGearEntry[] = build.items.map((item) => {
    const boundInfo = detectSocketBoundRunesOnItem(item);
    const enablingRunes = detectBuildEnablingRunesOnItem(item);
    const swap = isSwapItem(item);
    if (!swap) {
      for (const er of enablingRunes) {
        buildEnablingRunesList.push({ slot: item.slot, rune: er.rune, mechanic: er.mechanic });
      }
    }
    return {
      slot: item.slot,
      name: item.name,
      base: item.base,
      rarity: item.rarity,
      ...(item.ilvl ? { ilvl: item.ilvl } : {}),
      ...(item.corrupted ? { corrupted: true } : {}),
      is_swap: swap,
      ...(item.runes && item.runes.length > 0 ? { runes: item.runes } : {}),
      ...(boundInfo.locked_socket_count > 0
        ? {
            socket_bound_runes: boundInfo.locked_runes,
            replaceable_sockets: boundInfo.replaceable_sockets,
          }
        : {}),
      ...(enablingRunes.length > 0
        ? { build_enabling_runes: enablingRunes.map((e) => e.rune) }
        : {}),
      key_mods: summarizeItemKeyMods(item, bonded_active),
    };
  });

  const weapon_swap_items = build.items
    .filter((i) => isSwapItem(i))
    .map((i) => ({ slot: i.slot, name: i.name, base: i.base, rarity: i.rarity }));

  const activeCoreSlots =
    swapSetIsPrimary && activeAltW1Slot && activeAltW2Slot
      ? new Set([...CORE_MAIN_SLOTS].filter((s) => s !== "Weapon 1" && s !== "Weapon 2").concat([activeAltW1Slot, activeAltW2Slot]))
      : CORE_MAIN_SLOTS;

  const empty_main_slots = (build.emptySlots ?? []).filter((slot) => activeCoreSlots.has(slot));
  const activeWeapon1 = swapSetIsPrimary ? weapon1Alt : weapon1;
  const activeWeapon2 = swapSetIsPrimary ? weapon2Alt : weapon2;
  const activeWeapon2Slot = swapSetIsPrimary && activeAltW2Slot ? activeAltW2Slot : "Weapon 2";
  const inactiveWeapon2Swap = swapSetIsPrimary ? weapon2 : (weapon2Alt ?? build.items.find((i) => i.slot === "Weapon 2 Swap"));
  const giantsBlood = hasGiantsBloodKeystone(build);
  const weapon1IsGiantsBlood2H = Boolean(
    giantsBlood && activeWeapon1 && isGiantsBloodOneHandableBase(activeWeapon1.base),
  );
  const weapon1Is1H = activeWeapon1
    ? isOneHandedWeaponBase(activeWeapon1.base) || weapon1IsGiantsBlood2H
    : false;
  const weapon2MissingWith1H = Boolean(
    activeWeapon1 &&
      weapon1Is1H &&
      !activeWeapon2 &&
      (empty_main_slots.includes(activeWeapon2Slot) || build.items.length >= 4),
  );

  // If the active main-hand weapon is a 2H weapon, its paired off-hand being empty is normal
  const actionableEmptySlots = empty_main_slots.filter((slot) => {
    if (slot === activeWeapon2Slot && activeWeapon1 && !weapon1Is1H) return false;
    return true;
  });

  const notable_interactions: string[] = [];
  const kalandra = detectKalandrasTouch(build.items);
  if (kalandra) {
    if (kalandra.mirroredRing) {
      notable_interactions.push(
        `Kalandra's Touch in ${kalandra.kalandraSlot.slot} mirrors ${kalandra.mirroredRing.slot} (${kalandra.mirroredRing.name}, ${kalandra.mirroredRing.base}) — every modifier on ${kalandra.mirroredRing.slot} counts twice (2x upgrade leverage).`,
      );
    } else {
      notable_interactions.push(
        `Kalandra's Touch in ${kalandra.kalandraSlot.slot} has no opposite ring equipped to mirror.`,
      );
    }
  }
  if (giantsBlood) {
    notable_interactions.push(
      `Giant's Blood allocated (node ${GIANTS_BLOOD_NODE_ID}) — Two-Handed Axes, Maces, and Swords can be wielded in one hand (triple Martial Weapon attribute requirements; inherent Life granted by Strength is halved).`,
    );
  }
  if (weapon2MissingWith1H) {
    notable_interactions.push(
      `Main-set ${activeWeapon2Slot} is empty while wielding ${weapon1IsGiantsBlood2H ? "Giant's Blood 1-handed 2H" : "1H"} ${activeWeapon1!.name} (${activeWeapon1!.base})${
        inactiveWeapon2Swap ? `; ${inactiveWeapon2Swap.slot} holds ${inactiveWeapon2Swap.name} (${inactiveWeapon2Swap.base})` : ""
      }.`,
    );
  }
  const belt = build.items.find((i) => i.slot === "Belt");
  if (belt && /headhunter/i.test(belt.name)) {
    notable_interactions.push(
      "Headhunter equipped in Belt — stolen Rare monster mods accelerate mapping but provide zero power in pure single-target Pinnacle boss arenas (1.0.0: +10–20 Str/Dex; Corrupting can roll a special Corruption Enchantment replacing one stolen modifier with another).",
    );
  }
  for (const item of build.items) {
    if (/sacred flame/i.test(item.name)) {
      notable_interactions.push(
        `Sacred Flame equipped in ${item.slot} — 1.0.0 drops carry 50% reduced Spirit (legacy pre-1.0 copies retain full Spirit); swap-set Spirit and extra Fire only apply while that weapon set is active.`,
      );
    }
    if (/melting maelstrom/i.test(item.name)) {
      notable_interactions.push(
        `Melting Maelstrom equipped in ${item.slot} — PoE2 1.0.0 caps Melting Maelstrom at 1 active Flask Effect instance at a time (previously unlimited), and deals unblockable Chaos self-damage (cannot be avoided by Block or Evasion; mitigate with Chaos Resistance or Chaos Inoculation).`,
      );
    }
    if (/olroth'?s resolve/i.test(item.name)) {
      notable_interactions.push(
        `Olroth's Resolve equipped in ${item.slot} — PoE2 1.0.0 loses 50% of Current Runic Ward when the effect ends to gain 200% of that amount as Guard for 10 seconds.`,
      );
    }
  }
  const body = build.items.find((i) => i.slot === "Body Armour");
  if (body && /morior invictus/i.test(body.name)) {
    notable_interactions.push(
      `Morior Invictus in Body Armour scales per filled socket (${body.sockets ?? 0} sockets, ${body.runes?.length ?? 0} runes/cores socketed).`,
    );
  }
  if (activeWeapon2 && /\btarge\b/i.test(activeWeapon2.base)) {
    notable_interactions.push(
      `${activeWeapon2.name} (${activeWeapon2.base}) is a Targe off-hand (grants Parry in PoE2 1.0.0).`,
    );
  }
  if (/witch\s*hunter/i.test(build.ascendancy) && enabledGems.some((gm) => /sorcery ward/i.test(gm.name))) {
    notable_interactions.push(
      `Witch Hunter Sorcery Ward barrier is capped at ${POE2_SORCERY_WARD_MAX.toLocaleString()} in PoE2 1.0.0 (30% of Armour and Evasion Rating).`,
    );
  }

  const skill_slot_summary = computeSkillSlotCapacity(build);
  if (skill_slot_summary.unset_rings.length > 0) {
    notable_interactions.push(
      `Unset Ring equipped (${skill_slot_summary.unset_rings.join("; ")}) granting +${skill_slot_summary.extra_slots} extra Skill Slot(s) (${skill_slot_summary.used}/${skill_slot_summary.capacity} non-granted skill slots used) — do not swap out for a non-Unset ring without freeing a skill slot.`,
    );
  }
  const hasWeaponSetPassives =
    (build.weaponSet1NodeIds?.length ?? 0) > 0 ||
    (build.weaponSet2NodeIds?.length ?? 0) > 0 ||
    (build.weaponSet3NodeIds?.length ?? 0) > 0;
  if (hasWeaponSetPassives || weapon_swap_items.length > 0) {
    const wsCounts = [
      build.weaponSet1NodeIds?.length ? `Set 1: ${build.weaponSet1NodeIds.length} nodes` : null,
      build.weaponSet2NodeIds?.length ? `Set 2: ${build.weaponSet2NodeIds.length} nodes` : null,
      build.weaponSet3NodeIds?.length ? `Set 3: ${build.weaponSet3NodeIds.length} nodes` : null,
    ].filter(Boolean);
    notable_interactions.push(
      `Multi-weapon-set build detected (active Set ${active_weapon_set}${wsCounts.length ? `; ${wsCounts.join(", ")}` : ""}${weapon_swap_items.length ? `; ${weapon_swap_items.length} swap weapon item(s)` : ""}). Do not restrict 0-Spirit triggered or granted skills (e.g. Sand of the Dunes) to Set 1 only if they need to trigger while swapping or running on Set 2/3.`,
    );
  }

  // Bonded: rune modifiers are strictly Shaman-only (CanUseBonded = false on all other ascendancies)
  if (!bonded_active) {
    const bondedSlots: string[] = [];
    const activeBondedSlots: string[] = [];
    for (const item of build.items) {
      const bondedLines = extractBondedModLines(item);
      if (bondedLines.length === 0) continue;
      const swapTag = isSwapItem(item) ? " (swap)" : "";
      const label = `${item.slot}${swapTag} (${item.name}: ${bondedLines[0]})`;
      bondedSlots.push(label);
      if (!isSwapItem(item)) activeBondedSlots.push(label);
    }
    if (bondedSlots.length > 0) {
      notable_interactions.push(
        `INACTIVE Bonded: rune modifier(s) on ${bondedSlots.join("; ")} — ascendancy is ${build.ascendancy || "None"} (not Shaman; CanUseBonded = false). Exclude from DPS/stat calculations.`,
      );
    }
    if (activeBondedSlots.length > 0) {
      inflation_flags.push({
        flag: "inactive_bonded_rune",
        severity: "medium",
        reason: `INACTIVE Bonded: rune modifier(s) on ${activeBondedSlots.join("; ")} require Shaman ascendancy (CanUseBonded = false on ${build.ascendancy || "None"}).`,
        dps_discount_pct: null,
      });
    }
  }

  // Socket-bound runes (e.g. Uhtred's Sidereus, Astrid's Creativity, Serle's Triumph, Legacy of ...) permanently lock their socket and can NEVER be replaced
  const socketBoundSlots: string[] = [];
  for (const item of build.items) {
    const boundInfo = detectSocketBoundRunesOnItem(item);
    if (boundInfo.locked_socket_count === 0) continue;
    const swapTag = isSwapItem(item) ? " (swap)" : "";
    socketBoundSlots.push(
      `${item.slot}${swapTag} (${item.name}: ${boundInfo.locked_runes.join(", ")}; ${boundInfo.replaceable_sockets} replaceable socket(s))`,
    );
  }
  if (socketBoundSlots.length > 0) {
    notable_interactions.push(
      `SOCKET-BOUND rune(s) permanently locked on ${socketBoundSlots.join("; ")} — socket-bound runes can NEVER be replaced or overwritten once socketed, even with 0 crafted modifiers (never suggest swapping them out).`,
    );
  }

  for (const er of buildEnablingRunesList) {
    notable_interactions.push(
      `BUILD-ENABLING RUNE/IDOL (${er.slot}): ${er.rune} — ${er.mechanic}; do NOT blindly replace with a generic resistance or stat rune.`,
    );
  }

  // Raven-Touched (from Raven-Touched Shard socket-bound Helmet augment) acts as a valid 2nd Anoint slot
  for (const item of build.items) {
    if (!/^helmet$/i.test(item.slot)) continue;
    const hasRavenTouchedMod =
      RAVEN_TOUCHED_RE.test(collectItemModText(item)) ||
      (item.runes ?? []).some((r) => RAVEN_TOUCHED_RE.test(r));
    if (!hasRavenTouchedMod) continue;
    const swapTag = isSwapItem(item) ? " (swap)" : "";
    notable_interactions.push(
      `Raven-Touched on ${item.slot}${swapTag} (${item.name}) — recognized as a valid 2nd Anoint slot (Raven-Touched Shard, socket-bound CongealedMist Helmet augment, Limited to 1, requires level 60; never suggest replacing or overwriting it).`,
    );
  }

  // Mageblood in PoE2 1.0: Divine Orbs reroll all 4 Legacy of ... modifiers (never suggest Divining Mageblood)
  const magebloodItem = build.items.find((i) => /\bmageblood\b/i.test(i.name));
  if (magebloodItem) {
    notable_interactions.push(
      "Mageblood equipped — NEVER suggest using a Divine Orb on Mageblood to roll its duplicate-effect %; in PoE2 1.0 a Divine Orb rerolls all 4 Legacy of ... modifiers.",
    );
    const mbLines = [...(magebloodItem.explicits ?? []), ...(magebloodItem.implicits ?? [])];
    if (mbLines.some((l) => /legacy of silver/i.test(l))) {
      notable_interactions.push(
        "Mageblood Legacy of Silver grants 30% increased Skill Speed (NOT Onslaught — do NOT treat Silver Charm as redundant/dead; Silver Charm's Onslaught stacks with Legacy of Silver).",
      );
    }
  }

  const staleOverlapSkills: string[] = [];
  for (const g of build.skillGroups) {
    if (!g.enabled) continue;
    const activeGem = g.gems.find((gm) => gm.enabled && !gm.isSupport);
    const activeName = activeGem?.name ?? g.label;
    if (isAutoScaledGrantedSkill(g, activeName)) {
      const sandTagNote = /^sand\s+of\s+the\s+dunes$/i.test(activeName.trim())
        ? " Carries Attack tag (NOT Melee): +Level of all Attack Skills scales it, NOT +Level of all Melee Skills."
        : "";
      notable_interactions.push(
        `${activeName} is an Ascendancy- or item-granted skill (${g.source ?? "granted"}): sockets auto-scale with level and cannot take Jeweller's Orbs or Gemcutter's Prisms (never suggest gem quality).${sandTagNote}`,
      );
    }
    if (g.staleSetFlagOverlap) {
      staleOverlapSkills.push(activeName);
    }
  }
  if (staleOverlapSkills.length > 0) {
    notable_interactions.push(
      `Skill(s) with overlapping PoB2 XML weapon-set flags (set1="true" set2="true"): ${staleOverlapSkills.join(", ")} — verify weapon-set bindings in-game (PoB2 XML imports can be stale).`,
    );
  }

  const removedSkillGroups = build.removedSkillGroups ?? [];
  let removedSkillsWarning: string | null = null;
  if (removedSkillGroups.length > 0) {
    const details = removedSkillGroups.map((g) => {
      const meta = [g.source, g.slot].filter(Boolean).join(", ");
      return meta ? `${g.label} (${meta})` : g.label;
    });
    removedSkillsWarning = `${removedSkillGroups.length} stale removed="true" skill group(s) — delete in PoB2 to avoid false skill-slot overflow: ${details.join("; ")}.`;
    notable_interactions.push(removedSkillsWarning);
  }

  const hoiGroup = build.skillGroups.find(
    (g) => g.enabled && g.gems.some((gm) => gm.enabled && !gm.isSupport && /\bherald\s+of\s+ice\b/i.test(gm.name)),
  );
  const hoiHasEleFocus = Boolean(
    hoiGroup?.gems.some((gm) => gm.enabled && gm.isSupport && /\belemental\s+focus\b/i.test(gm.name)),
  );
  const hasPolcirkeln = build.items.some((i) => /polcirkeln/i.test(`${i.name} ${i.base}`));
  const hasHeraldOfThunder = build.skillGroups.some(
    (g) => g.enabled && g.gems.some((gm) => gm.enabled && !gm.isSupport && /\bherald\s+of\s+thunder\b/i.test(gm.name)),
  );
  if (hoiHasEleFocus && !hasPolcirkeln && !hasHeraldOfThunder) {
    notable_interactions.push(
      "Herald of Ice uses Elemental Focus (+25% more Elemental Damage) — optimal in PoE2 1.0.0 because Herald of Ice's explosion cannot freeze (unless using Polcirkeln or Herald of Thunder shock-chaining).",
    );
  }

  // Jewel summary & tree summary (tree & mainGroup computed above)
  const socketNameByNode = new Map(tree.jewel_sockets.map((s) => [s.node_id, s.socket_name]));

  let landmarkMap = new Map<number, string[]>();
  let radiusHints: RadiusJewelAuditHint[] = [];
  let deadPassivesResult: ReturnType<typeof analyzeDeadPassives> = {
    dead_passives: [],
    dead_passive_count: 0,
    radius_jewel_passives: [],
    connector_node_ids: [],
  };
  try {
    landmarkMap = getJewelSocketLandmarkMap(tree.jewel_sockets.map((s) => s.node_id));
    radiusHints = auditRadiusJewelPlacements(build, tree);
    deadPassivesResult = analyzeDeadPassives(build);
  } catch {
    // Bundled tree pack unavailable; skip landmark and radius geometry analysis safely.
  }

  const isBurstOrNonAs = isBurstOrNonAsScalingSkill(build.mainSkill, {
    dominantProfile: damage_breakdown.dominant_profile,
    mainSkillGroupGems: mainGroup?.gems,
    stats: s,
  });

  const jewel_summary: PobAuditJewelEntry[] = (build.jewels ?? []).map((j) => ({
    node_id: j.nodeId,
    ...(socketNameByNode.get(j.nodeId) ? { socket_name: socketNameByNode.get(j.nodeId) } : {}),
    name: j.name,
    base: j.base,
    rarity: j.rarity,
    ilvl: j.ilvl,
    corrupted: j.corrupted,
    mods: [...j.implicits, ...j.explicits],
    flags: findJewelIssues(j, build.level, damage_breakdown, build.ascendancy, isBurstOrNonAs),
  }));

  let variant_overrides: PobAuditResult["tree_summary"]["variant_overrides"];
  if (build.variantOverrides && Object.keys(build.variantOverrides).length > 0) {
    try {
      const decoded = decodeVariantOverrides(build);
      if (decoded.length > 0) {
        variant_overrides = decoded.map((ov) => ({
          node_id: ov.node_id,
          node_name: ov.node_name,
          effect_id: ov.effect_id,
          ...(ov.selected_name ? { variant_name: ov.selected_name } : {}),
          ...(ov.selected_stats.length > 0 ? { effects: ov.selected_stats } : {}),
        }));
      }
    } catch {
      variant_overrides = Object.entries(build.variantOverrides)
        .map(([nid, eid]) => [Number(nid), Number(eid)] as const)
        .filter(([nid, eid]) => Number.isFinite(nid) && nid > 0 && Number.isFinite(eid))
        .sort((a, b) => a[0] - b[0])
        .map(([node_id, effect_id]) => ({
          node_id,
          node_name: `Node #${node_id}`,
          effect_id,
        }));
    }
  }

  const tree_summary: PobAuditResult["tree_summary"] = {
    pob_tree_version: tree.pob_tree_version,
    regular_points_spent: tree.regular_points_spent,
    ascendancy_points_spent: tree.ascendancy_points_spent,
    keystones: tree.keystones.map((k) => k.name),
    notables: tree.notables.map((n) => ({ id: n.id, name: n.name })),
    ascendancy_notables: tree.ascendancy_notables.map((a) => a.name),
    jewel_sockets: tree.jewel_sockets.map((s) => {
      const nearby = landmarkMap.get(s.node_id);
      return {
        node_id: s.node_id,
        socket_name: s.socket_name,
        occupied: s.occupied,
        ...(s.jewel?.name ? { jewel_name: s.jewel.name } : {}),
        ...(nearby && nearby.length > 0 ? { nearby_notables: nearby } : {}),
      };
    }),
    empty_jewel_sockets: tree.empty_jewel_sockets,
    unknown_node_count: tree.unknown_node_ids.length,
    ...(deadPassivesResult.dead_passives.length > 0
      ? {
          dead_passives: deadPassivesResult.dead_passives.slice(0, 12),
          dead_passive_count: deadPassivesResult.dead_passive_count,
        }
      : {}),
    ...(deadPassivesResult.radius_jewel_passives.length > 0
      ? {
          radius_jewel_passives: deadPassivesResult.radius_jewel_passives.slice(0, 8),
        }
      : {}),
    ...(variant_overrides && variant_overrides.length > 0 ? { variant_overrides } : {}),
    ...(tree.jewel_sockets.length > 0
      ? {
          visual_hint:
            "Pass render_svg: true (and svg_out_path) to poe2_jewel_recommend or poe2_pob_tree to render a passive tree diagram highlighting jewel sockets and radius rings.",
        }
      : {}),
  };

  // Bottleneck detection
  const bottlenecks: PobAuditResult["bottlenecks"] = [];
  const extraConfigWarnings: string[] = [];
  const invariants = extractBuildInvariants(build, s);
  const pushBottleneck = (
    category: "defence" | "offence" | "sustain" | "utility" | "passive",
    issue: string,
    fix: string,
    impact: string,
  ) => {
    bottlenecks.push({ rank: bottlenecks.length + 1, category, issue, fix, impact });
  };

  // 0a. Unmet attribute requirements (Str/Dex/Int < Req*)
  const unmetAttrs: string[] = [];
  for (const [statKey, reqKey, label] of [
    ["Str", "ReqStr", "Strength"],
    ["Dex", "ReqDex", "Dexterity"],
    ["Int", "ReqInt", "Intelligence"],
  ] as const) {
    const have = pickStat(s, statKey);
    const need = pickStat(s, reqKey);
    if (need > 0 && have < need) {
      unmetAttrs.push(`${label} ${Math.round(have)}/${Math.round(need)} (short ${Math.round(need - have)})`);
    }
  }
  if (unmetAttrs.length > 0) {
    pushBottleneck(
      "utility",
      `Unmet attribute requirement(s): ${unmetAttrs.join(", ")}`,
      "Add missing attributes on Ring/Amulet suffixes, Robust/Adept/Resolve Runes, or passive tree travel nodes.",
      "Items or gems requiring unmet attributes are disabled in game.",
    );
  }

  // 0b. Weapon-set-scoped Spirit reservation & negative SpiritUnreserved check
  const hasWs3InBuild =
    active_weapon_set === 3 ||
    (build.weaponSet3NodeIds?.length ?? 0) > 0 ||
    build.skillGroups.some((g) => g.enabled && g.weaponSets?.includes(3));
  const trackedSpiritSets: Array<1 | 2 | 3> = hasWs3InBuild ? [1, 2, 3] : [1, 2];
  const isMultiWsBuild =
    hasWeaponSetPassives ||
    weapon_swap_items.length > 0 ||
    build.skillGroups.some(
      (g) => g.enabled && g.weaponSets && g.weaponSets.length > 0 && g.weaponSets.length < trackedSpiritSets.length,
    );

  let spirit_by_weapon_set: Record<string, PobAuditSpiritWeaponSetEntry> | undefined;
  let hasWsSpiritSplit = false;
  if (spirit > 0) {
    const spiritSolve = solveBuildSpirit(build);
    if (spiritSolve.per_weapon_set?.weapon_sets) {
      const entries = Object.entries(spiritSolve.per_weapon_set.weapon_sets).map(([wsKey, entry]) => {
        const rawReserved = entry.reserved_spirit + (entry.spirit_deficit ?? 0);
        const mapped: PobAuditSpiritWeaponSetEntry = {
          reserved: rawReserved,
          free: entry.free_spirit,
          ...(entry.spirit_deficit !== undefined && entry.spirit_deficit > 0 ? { deficit: entry.spirit_deficit } : {}),
          skills: entry.equipped_spirit_gems,
        };
        return [wsKey, mapped] as const;
      });
      if (entries.length > 1) {
        const sigs = new Set(entries.map(([, e]) => `${e.reserved}:${e.skills.join(",")}`));
        hasWsSpiritSplit = sigs.size > 1;
      }
      if (hasWsSpiritSplit || isMultiWsBuild) {
        spirit_by_weapon_set = Object.fromEntries(entries);
      }
    }
  }

  if (hasWsSpiritSplit && spirit_by_weapon_set && spirit > 0) {
    const overflowSets = Object.entries(spirit_by_weapon_set).filter(([, e]) => (e.deficit ?? 0) > 0);
    if (overflowSets.length > 0) {
      const desc = overflowSets
        .map(([wsKey, e]) => `WS${wsKey} (${e.reserved}/${Math.round(spirit)}, -${e.deficit} Spirit)`)
        .join(", ");
      pushBottleneck(
        "utility",
        `Negative unreserved Spirit on ${desc} — verify in-game (PoB2 XML imports can be stale)`,
        "Verify reserved Spirit skills/auras per weapon set in-game. Add Spirit on Amulet/Body Armour/Sceptre or untick a persistent buff on the overflowing weapon set.",
        "If confirmed in-game, one or more reserved Spirit skills/auras on that weapon set may be disabled.",
      );
    } else if (spiritUnreserved !== undefined && spiritUnreserved < 0) {
      const summary = Object.entries(spirit_by_weapon_set)
        .map(([wsKey, e]) => `WS${wsKey}: ${e.reserved}/${Math.round(spirit)}`)
        .join(", ");
      notable_interactions.push(
        `Weapon-set Spirit reservations fit within ${Math.round(spirit)} Spirit (${summary}); PoB2 XML combined SpiritUnreserved (${spiritUnreserved}) reflects cross-set reservations and is not a true overflow.`,
      );
    }
  } else if (spiritUnreserved !== undefined && spiritUnreserved < 0) {
    pushBottleneck(
      "utility",
      `Negative unreserved Spirit (${spiritUnreserved} Spirit over-reserved) — verify in-game (PoB2 XML imports can be stale)`,
      `Verify reserved Spirit skills/auras in-game first (PoB2 XML imports can be stale). If genuinely over-reserved, add +${Math.abs(spiritUnreserved)} Spirit on Amulet/Body Armour/Sceptre or disable/trim a persistent aura/buff.`,
      "If confirmed in-game, one or more reserved Spirit skills/auras may be disabled.",
    );
  }

  // 0b-bis. Self-drain persistent buffs (e.g. Berserk) enabled across ALL weapon sets on multi-WS builds
  if (isMultiWsBuild) {
    const setsLabel = trackedSpiritSets.map((ws) => `WS${ws}`).join(" + ");
    const seenDrainBuffs = new Set<string>();
    for (const g of build.skillGroups) {
      if (!g.enabled) continue;
      const appliesToAll =
        !g.weaponSets?.length || trackedSpiritSets.every((ws) => g.weaponSets!.includes(ws));
      if (!appliesToAll) continue;
      for (const gm of g.gems) {
        if (!gm.enabled || gm.isSupport) continue;
        const cleanName = gm.name.trim();
        if (!SELF_DRAIN_BUFF_RE.test(cleanName)) continue;
        const key = cleanName.toLowerCase();
        if (seenDrainBuffs.has(key)) continue;
        seenDrainBuffs.add(key);
        const msg = `Self-drain buff ${cleanName} is enabled across all weapon sets (${setsLabel}) on a multi-weapon-set build — verify non-leech/swap sets do not drain Life.`;
        extraConfigWarnings.push(msg);
        notable_interactions.push(msg);
        pushBottleneck(
          "sustain",
          msg,
          `Restrict ${cleanName} to your primary attack/leech weapon set (untick it on swap/utility sets) so self-drain does not kill you while weapon-swapped.`,
          "Prevents unintended Life drain deaths during weapon swaps or movement.",
        );
      }
    }
  }

  // 0b-ter. Sand of the Dunes requires Heavy Stun (at least 1 Stun Buildup source)
  if (invariants.has_sand_of_the_dunes && invariants.stun_buildup_source_count === 0) {
    const msg =
      "Sand of the Dunes requires Heavy Stun to spawn disks — 0 Stun Buildup sources found; keep a stun passive like Remorseless or Greater Stone Rune.";
    extraConfigWarnings.push(msg);
    notable_interactions.push(msg);
    pushBottleneck(
      "offence",
      msg,
      "Keep or allocate a Stun Buildup passive (e.g. Remorseless), socket Greater Stone Rune into a martial weapon, add a Stun Buildup gear mod, or link Stun / Stun II support.",
      "Without Stun Buildup, Sand of the Dunes stops spawning disks reliably in maps.",
    );
  }

  // 0b-quater. Under-linked non-default active skills (0 supports) & dead default-attack support attribute drain
  const zeroSupportActiveSkills: string[] = [];
  const deadDefaultAttackDetails: string[] = [];
  const deadDefaultAttackNames: string[] = [];
  let totalDeadDefaultSupports = 0;
  for (let idx = 0; idx < build.skillGroups.length; idx++) {
    const g = build.skillGroups[idx]!;
    if (!g.enabled) continue;
    const activeGem = g.gems.find((gm) => gm.enabled && !gm.isSupport);
    const activeName = (activeGem?.name ?? g.label ?? "").trim();
    if (!activeName) continue;
    const isMainGroup = g === mainGroup || idx === build.mainSkillGroup;
    const enabledSupports = g.gems.filter((gm) => gm.enabled && gm.isSupport);
    const isDefaultAttack =
      /^default\s+attack$/i.test((g.source ?? "").trim()) ||
      DEFAULT_BASIC_WEAPON_SKILL_RE.test(activeName);

    if (isDefaultAttack) {
      if (!isMainGroup && enabledSupports.length > 0) {
        totalDeadDefaultSupports += enabledSupports.length;
        deadDefaultAttackNames.push(activeName);
        const attrAdded = enabledSupports.length * 5;
        deadDefaultAttackDetails.push(
          `${activeName} (${enabledSupports.map((sup) => sup.name).join(", ")}; +${attrAdded} attr req)`,
        );
      }
      continue;
    }

    if (
      !isMainGroup &&
      !isAutoScaledGrantedSkill(g, activeName) &&
      enabledSupports.length === 0 &&
      build.level >= 65
    ) {
      zeroSupportActiveSkills.push(activeName);
    }
  }
  if (totalDeadDefaultSupports > 0) {
    const totalAttrAdded = totalDeadDefaultSupports * 5;
    const msg = `Dead support gem(s) in unused default-attack group(s) inflating attribute requirements (+${totalAttrAdded} total Str/Dex/Int req): ${deadDefaultAttackDetails.join("; ")}`;
    notable_interactions.push(msg);
    pushBottleneck(
      "utility",
      msg,
      `Remove unused support gem(s) from ${deadDefaultAttackNames.join(", ")} to immediately cut +5 Str/Dex/Int requirement per support.`,
      "Relieves attribute pressure on gear suffixes, Runes, and passive travel nodes with zero DPS loss.",
    );
  }
  if (zeroSupportActiveSkills.length > 0) {
    pushBottleneck(
      "offence",
      `Under-linked active skill(s) with 0 supports: ${zeroSupportActiveSkills.join(", ")}`,
      `Socket free damage/utility support gems into ${zeroSupportActiveSkills.join(", ")} (e.g. Cooldown Recovery II, Persistence, Enraged Warcry, or Raging Cry for warcries) — check +5 Str/Dex/Int requirement per support.`,
      "Unlocks free uptime, utility, or damage scaling on already-equipped active skills.",
    );
  }

  // 0c. Skill-slot capacity exceeded (needs Unset Ring(s))
  if (skill_slot_summary.over_capacity) {
    const shortBy = skill_slot_summary.used - skill_slot_summary.capacity;
    pushBottleneck(
      "utility",
      `Skill slots exceed capacity (${skill_slot_summary.used}/${skill_slot_summary.capacity} non-granted skill slots used; short ${shortBy})`,
      `Equip ${shortBy} Unset Ring(s) (+1 Skill Slot implicit each) without breaking your 75% Elemental Resistances, or remove ${shortBy} non-granted active skill gem(s).`,
      "Without enough skill slots, extra active gems cannot be equipped in game.",
    );
  }

  // 1. Uncapped Elemental Resistances (skip any resistance ignored by PoB2, e.g. Doryani's Prototype Lightning)
  const eleGaps: string[] = [];
  if (!ignoredResSet.has("fire") && fireRes < 75) eleGaps.push(`Fire ${fireRes}% (-${75 - fireRes}%)`);
  if (!ignoredResSet.has("cold") && coldRes < 75) eleGaps.push(`Cold ${coldRes}% (-${75 - coldRes}%)`);
  if (!ignoredResSet.has("lightning") && lightRes < 75) eleGaps.push(`Lightning ${lightRes}% (-${75 - lightRes}%)`);
  if (eleGaps.length) {
    pushBottleneck(
      "defence",
      `Uncapped Elemental Resistances: ${eleGaps.join(", ")}`,
      "Socket Desert/Glacial/Storm Runes or upgrade Ring/Boots suffixes to hit 75% cap immediately.",
      "Every 1% missing below 75% increases elemental damage taken by ~4%.",
    );
  }

  // 2. Severe Physical Max-Hit Gap
  const eleMaxHit = Math.min(
    ...[max_hits.fire, max_hits.cold, max_hits.lightning].filter((v) => v > 0),
  );
  if (
    max_hits.physical > 0 &&
    Number.isFinite(eleMaxHit) &&
    eleMaxHit > 0 &&
    (max_hits.physical < eleMaxHit * 0.45 || (build.level >= 85 && max_hits.physical < 10_000))
  ) {
    const ratio = Math.round((eleMaxHit / max_hits.physical) * 10) / 10;
    pushBottleneck(
      "defence",
      `Severe Physical max-hit weakness (${max_hits.physical.toLocaleString()} Phys max hit vs ${eleMaxHit.toLocaleString()} Ele max hit; Armour ${Math.round(armour).toLocaleString()}, ${Math.round(physDr)}% PDR, ${Math.round(block)}% Block)`,
      weapon2MissingWith1H
        ? `Fill empty main-set ${activeWeapon2Slot} with a high-Armour/Block Tower Shield, Crest Shield, or Targe (up to 50% PoE2 Block cap + ${is_ci ? "Energy Shield/" : "Life/"}Phys mitigation) or add Physical-taken-as-Elemental and Armour.`
        : `Add Armour, Block (up to PoE2's 50% cap), Physical-taken-as-Elemental mitigation, or higher ${is_ci ? "Energy Shield" : "flat Life/ES"} to close the Phys one-shot gap.`,
      `Physical boss slams hit ${ratio}x harder relative to your hit pool than elemental hits.`,
    );
  }

  // 3. Empty Main-Set Off-Hand (1H Weapon or Giant's Blood 2H + empty Weapon 2) or empty core slot
  if (weapon2MissingWith1H) {
    pushBottleneck(
      "defence",
      `Empty main-set off-hand (${activeWeapon2Slot}) while wielding ${weapon1IsGiantsBlood2H ? "Giant's Blood 1-handed 2H" : "1H"} ${activeWeapon1!.name} (${activeWeapon1!.base})${
        inactiveWeapon2Swap ? `; ${inactiveWeapon2Swap.slot} has ${inactiveWeapon2Swap.name} (${inactiveWeapon2Swap.base})` : ""
      }`,
      weapon1IsGiantsBlood2H
        ? `Equip a Shield/Targe (up to 50% Block) or a second Two-Handed Axe/Mace/Sword in main-set ${activeWeapon2Slot} (note Giant's Blood triples Martial Weapon attribute requirements).`
        : `Equip a Tower Shield, Crest Shield, Targe, or Buckler (Armour/Evasion/ES, ${is_ci ? "Energy Shield" : "Life, Chaos Res"}, up to 50% Block) or Focus/Sceptre/Trap in main-set ${activeWeapon2Slot}, or confirm main skill is intentionally locked to Weapon Set 2 with Sacred Flame.`,
      "Reclaims an entire open equipment slot for major Physical EHP (Block/Armour) or offensive aura/extra-damage scaling.",
    );
  } else if (actionableEmptySlots.length > 0 && build.items.length >= 3) {
    pushBottleneck(
      "defence",
      `Empty main-set equipment slot(s): ${actionableEmptySlots.join(", ")}`,
      `Fill ${actionableEmptySlots.join(", ")} with rare or build-enabling unique gear for ${is_ci ? "Energy Shield" : "Life/ES"}, resistances, and scaling.`,
      "Eliminates zero-stat dead slots across your core gear.",
    );
  }

  // 4. Chaos Resistance (skipped for Chaos Inoculation / ignored Chaos builds)
  if (!ignoredResSet.has("chaos") && chaosRes < 50) {
    pushBottleneck(
      "defence",
      `Low Chaos Resistance (${chaosRes}%)${es > 500 ? " with Energy Shield (Chaos deals 2x damage to ES in PoE2!)" : ""}`,
      "Add Amethyst Ring / Chaos Res suffixes or Soul Core of Tacati to push Chaos Res toward 75%.",
      "Prevents one-shots from Pinnacle Chaos hits and double-ES shred.",
    );
  } else if (!ignoredResSet.has("chaos") && chaosRes < 75 && build.level >= 80) {
    const gap = 75 - Math.round(chaosRes);
    const extraDmgPct = Math.round(((100 - chaosRes) / 25 - 1) * 100);
    const kalandraTip = kalandra?.mirroredRing
      ? ` Because Kalandra's Touch mirrors ${kalandra.mirroredRing.slot} (${kalandra.mirroredRing.name}), adding just +${Math.ceil(gap / 2)}% Chaos Res on ${kalandra.mirroredRing.slot} closes the full ${gap}% gap.`
      : "";
    pushBottleneck(
      "defence",
      `Chaos Resistance below 75% cap (${Math.round(chaosRes)}%, missing ${gap}%)`,
      `Socket 1x Soul Core of Tacati (+13% Chaos Res) or gain +${gap}% Chaos Res on ring/boots/shield suffixes.${kalandraTip}`,
      `At ${Math.round(chaosRes)}% Chaos Res you take ${extraDmgPct}% more Chaos damage than at the 75% cap.`,
    );
  }

  // 5. Thin effective hit pool (and Low CI ES < 4,000 at lv80+)
  if (is_ci && build.level >= 80 && es < 4000) {
    pushBottleneck(
      "defence",
      `Low CI Energy Shield (${Math.round(es).toLocaleString()} ES at level ${build.level})`,
      "Upgrade Body Armour/Helmet/Shield/Focus to high-ES bases with 20% Quality, flat + % ES prefixes, and ES passives.",
      "Chaos Inoculation has 1 Life, so ES below 4,000 is vulnerable to T15+/Pinnacle one-shots.",
    );
  } else if (!is_ci && life + es < 3500 && build.level >= 75) {
    pushBottleneck(
      "defence",
      `Thin effective hit pool (Life ${Math.round(life)} + ES ${Math.round(es)} = ${Math.round(life + es)})`,
      "Upgrade Body Armour / Helmet flat Life or ES bases (+20% multiplicative Quality!) and check Iron/Body Runes.",
      "Raises one-shot threshold in T15+ Waystones and Pinnacle encounters.",
    );
  }

  // 6. Weak / low-ilvl socketed jewels or mismatched dead mods
  const flaggedJewels = jewel_summary.filter((j) => j.flags.length > 0);
  if (flaggedJewels.length > 0) {
    const sample = flaggedJewels[0]!;
    const flagDesc = sample.flags.join("; ");
    pushBottleneck(
      "offence",
      `Weak or off-focus socketed jewel: ${sample.name} (${sample.base}, ilvl ${sample.ilvl}) — ${flagDesc}`,
      `Replace ${sample.name} with an ilvl 78+ 4-mod ${sample.base} whose prefixes and suffixes all scale your dominant damage profile (${damage_breakdown.dominant_profile.replace("_", " ")}).`,
      `Recovers wasted jewel affixes${flaggedJewels.length > 1 ? ` across ${flaggedJewels.length} flagged jewels` : ""} for clean multiplicative DPS or ${is_ci ? "ES/Res" : "Life/Res"} value.`,
    );
  }

  // 7. Kalandra's Touch high-leverage opposite ring
  if (kalandra?.mirroredRing && kalandra.mirroredRing.rarity === "rare") {
    const r = kalandra.mirroredRing;
    const modList = r.explicits ?? [];
    const hasDeadOrLowEleOnBleed =
      damage_breakdown.dominant_profile === "bleed_dot" &&
      modList.some((m) => /Adds \d+ to \d+ (?:Cold|Lightning) damage/i.test(m));
    const needsChaosRes = !is_ci && chaosRes < 75;
    if (needsChaosRes || hasDeadOrLowEleOnBleed) {
      const mirrorStatPriority = isBurstOrNonAs
        ? `T1 flat Physical/Rarity/${is_ci ? "Energy Shield" : "Life"}${damage_breakdown.dominant_profile === "bleed_dot" ? "/Resistances" : ""}`
        : `T1 flat Physical/Attack Speed/${is_ci ? "Energy Shield" : "Life"}`;
      const mirrorBurstNote = isBurstOrNonAs
        ? ` (prioritize per-hit/DoT magnitude, +gem levels, Rarity, and survivability over Attack Speed for ${build.mainSkill || "this burst/bleed skill"})`
        : "";
      pushBottleneck(
        "offence",
        `High-leverage Kalandra's Touch mirror slot: ${r.slot} (${r.name}, ${r.base}) counts 2x for every mod`,
        `Prioritize upgrading ${r.slot} with ${mirrorStatPriority}${needsChaosRes ? ` and +${Math.ceil((75 - chaosRes) / 2)}% more Chaos Res` : ""}${mirrorBurstNote} — every upgrade is doubled by Kalandra's Touch.`,
        "Highest per-slot stat leverage in the build because Ring 2 affixes are mirrored onto Ring 1.",
      );
    }
  }

  // 8. Block cap (only flag when actually over-capped, NOT cleanly sitting at 50% cap)
  const rawBlock = pickStat(s, "BlockChance");
  const effBlock = pickStat(s, "EffectiveBlockChance");
  const maxBlock = pickPositiveStat(s, "BlockChanceMax") || 50;
  const blockOvercap = pickStat(s, "BlockChanceOverCap");
  const blockIsOvercapped =
    blockOvercap > 0 ||
    rawBlock > maxBlock + 0.5 ||
    (effBlock > 0 && rawBlock > effBlock + 0.5);
  if (blockIsOvercapped) {
    const excessPct = Math.round(
      blockOvercap > 0 ? blockOvercap : Math.max(rawBlock - maxBlock, effBlock > 0 ? rawBlock - effBlock : 0),
    );
    pushBottleneck(
      "defence",
      `Block Chance is over-capped by ~${excessPct}% (${Math.round(rawBlock)}% raw vs ${Math.round(effBlock || maxBlock)}% cap)`,
      "Trim excess over-capped Block passives/mods unless investing in +max Block modifiers.",
      "Frees passive points or affix slots for DPS or EHP.",
    );
  }

  // 8b. Attack HitChance < 95%
  if (
    typeof s.HitChance === "number" &&
    Number.isFinite(s.HitChance) &&
    s.HitChance > 0 &&
    s.HitChance < 95
  ) {
    pushBottleneck(
      "offence",
      `Low Hit Chance (${Math.round(s.HitChance * 10) / 10}% vs 95%+ target)`,
      "Add Accuracy Rating on Gloves/Rings/Quiver/Weapon, Dexterity, or Accuracy passives/Precision aura.",
      "Every 1% missing Hit Chance directly cuts hit DPS and ailment application consistency.",
    );
  }

  // 8c. Mana sustain deficit
  const manaCostPerSec = pickStat(s, "ManaPerSecondCost");
  const manaRegen = pickStat(s, "ManaRegenRecovery");
  const manaPool = pickPositiveStat(s, "ManaUnreserved", "Mana");
  if (manaPool > 0 && manaCostPerSec > 0 && manaRegen > 0 && manaCostPerSec > manaRegen * 1.15) {
    pushBottleneck(
      "sustain",
      `Mana sustain deficit (${Math.round(manaCostPerSec * 10) / 10}/s cost vs ${Math.round(manaRegen * 10) / 10}/s regen)`,
      "Add Mana Leech, Mana Regeneration Rate, reduced Skill Cost, Mana on Kill, or a stronger Mana Flask.",
      "Prevents dry spells and dropped DPS uptime on sustained boss fights.",
    );
  }

  // 8d. Missing Amulet Anoint (`Allocates ...`)
  const activeAmulet = build.items.find((i) => !i.isSwap && i.slot === "Amulet");
  if (activeAmulet && build.level >= 65) {
    const amuletText = collectItemModText(activeAmulet);
    if (!/\bAllocates\s+\S/i.test(amuletText)) {
      pushBottleneck(
        "offence",
        `Missing Amulet Anoint on ${activeAmulet.name} (${activeAmulet.base})`,
        "Instill a Liquid Emotion recipe to Allocate a high-value Notable on your Amulet (run poe2_anoint_plan).",
        "Free notable passive without spending skill points or pathing travel nodes.",
      );
    }
  }

  // 8e. Missing / empty Flask or Charm slots
  const emptyFlaskSlots = (build.emptySlots ?? []).filter((slot) => /^Flask\s+[12]$/i.test(slot));
  if (emptyFlaskSlots.length > 0 && build.items.length >= 4) {
    pushBottleneck(
      "utility",
      `Empty Flask slot(s): ${emptyFlaskSlots.join(", ")}`,
      "Equip upgraded Life/Mana Flasks (or build-enabling Unique Flasks) in all empty flask slots.",
      "Missing recovery and defensive utility during mapping and boss fights.",
    );
  }
  const activeBelt = build.items.find((i) => !i.isSwap && i.slot === "Belt");
  if (activeBelt && build.items.length >= 4) {
    const beltText = collectItemModText(activeBelt);
    const beltCharmsMatch = beltText.match(/Has\s+(\d+)\s+Charm\s+Slots?/i) ?? beltText.match(/Charm\s+Slots:\s*(\d+)/i);
    const charmCapacity = beltCharmsMatch ? Number(beltCharmsMatch[1]) : 0;
    const equippedCharms = build.items.filter((i) => !i.isSwap && /^Charm\s+\d+$/i.test(i.slot)).length;
    if (charmCapacity > 0 && equippedCharms < charmCapacity) {
      pushBottleneck(
        "utility",
        `Empty Charm slot(s): ${equippedCharms}/${charmCapacity} Charm slots filled`,
        "Equip Freeze, Shock, Bleed, or Stun immunity Charms in the remaining Belt Charm slots.",
        "Protects against deadly ailments and crowd-control spikes.",
      );
    }
  }

  // 8f. <20% weapon/armour quality & empty rune sockets
  const lowQualWeapons = build.items.filter(
    (i) =>
      !i.isSwap &&
      (i.slot === activeWeapon1?.slot || (activeWeapon2 && i.slot === activeWeapon2.slot)) &&
      !i.corrupted &&
      i.quality !== undefined &&
      i.quality < 20 &&
      !/\b(?:wand|sceptre|quiver|focus|shield|targe|buckler)\b/i.test(i.base),
  );
  if (lowQualWeapons.length > 0 && build.level >= 65) {
    pushBottleneck(
      "offence",
      `Weapon quality below 20%: ${lowQualWeapons.map((w) => `${w.name} (${w.quality}%)`).join(", ")}`,
      "Apply Blacksmith's Whetstones to reach 20% quality (multiplicative base physical damage scaling in PoE2).",
      "Cheap guaranteed DPS upgrade on martial weapons.",
    );
  }
  const zeroQualArmour = build.items.filter((i) => {
    if (i.corrupted || i.quality !== 0) return false;
    if (/\b(?:shield|targe|buckler)\b/i.test(i.base)) return true;
    return !i.isSwap && /^(?:Body Armour|Helmet|Gloves|Boots)$/i.test(i.slot);
  });
  if (zeroQualArmour.length > 0 && build.level >= 65) {
    pushBottleneck(
      "defence",
      `0% quality on ${zeroQualArmour.length} defensive gear piece(s): ${zeroQualArmour.map((a) => `${a.name} (${a.slot}${isSwapItem(a) ? ", swap" : ""})`).join(", ")}`,
      "Apply Armourer's Scraps to reach 20% quality (multiplicative local Armour/Evasion/ES/Runic Ward scaling in PoE2).",
      "Cheap guaranteed defence upgrade on shields and armour pieces.",
    );
  }

  // 8g. Exposure (-30% in PoE2 1.0) thin elemental overcap (< +15% Fire/Cold/Light overcap)
  const thinOvercaps: Array<{ label: string; overcap: number; capped: number; postExp: number; dmgMult: number }> = [];
  const excessOvercapRunes: string[] = [];
  const eleResCheckList: ReadonlyArray<{
    key: "fire" | "cold" | "lightning";
    label: string;
    info: { capped: number; overcap: number; uncapped: number; hasOvercapData: boolean };
    runeRe: RegExp;
  }> = [
    { key: "fire", label: "Fire", info: fireResInfo, runeRe: /desert\s+rune/i },
    { key: "cold", label: "Cold", info: coldResInfo, runeRe: /glacial\s+rune/i },
    { key: "lightning", label: "Lightning", info: lightResInfo, runeRe: /storm\s+rune/i },
  ];
  for (const el of eleResCheckList) {
    if (ignoredResSet.has(el.key) || !el.info.hasOvercapData || el.info.capped < 75) continue;
    if (el.info.overcap < 15) {
      const postExp = Math.max(0, Math.round(el.info.capped + el.info.overcap - 30));
      const baseTaken = Math.max(1, 100 - el.info.capped);
      const dmgMult = Math.round(((100 - postExp) / baseTaken) * 100) / 100;
      thinOvercaps.push({
        label: el.label,
        overcap: Math.round(el.info.overcap),
        capped: Math.round(el.info.capped),
        postExp,
        dmgMult,
      });
    } else if (el.info.overcap >= 15) {
      const wastedOn = activeGear.find((i) => (i.runes ?? []).some((r) => el.runeRe.test(r)));
      if (wastedOn) {
        const matchedRune = (wastedOn.runes ?? []).find((r) => el.runeRe.test(r))!;
        excessOvercapRunes.push(`${matchedRune} in ${wastedOn.name} (${el.label} already +${Math.round(el.info.overcap)}% overcapped)`);
      }
    }
  }
  if (thinOvercaps.length > 0 && build.level >= 75) {
    const desc = thinOvercaps
      .map((t) => `${t.label} +${t.overcap}% overcap -> ${t.postExp}% under -30% Exposure (${t.dmgMult}x damage taken)`)
      .join("; ");
    const runeSwapHint =
      excessOvercapRunes.length > 0
        ? ` Reallocate wasted overcap rune(s): ${excessOvercapRunes.join("; ")}.`
        : "";
    pushBottleneck(
      "defence",
      `Thin elemental overcap vs PoE2 1.0 -30% Exposure: ${desc}`,
      `Target at least +15% to +30% elemental overcap on Fire/Cold/Lightning (via gear suffixes, Runes, or corrupted jewel enchants).${runeSwapHint}`,
      "PoE2 1.0 Exposure applies -30% resistance, doubling elemental damage taken when overcap is thin.",
    );
  }

  // 8h. Missing Ignite / Shock ailment Charm check (and Time of Need cleanse context)
  const equippedCharmItems = build.items.filter((i) => !i.isSwap && /^Charm\s+\d+$/i.test(i.slot));
  const activeBeltForCharms = build.items.find((i) => !i.isSwap && i.slot === "Belt");
  const beltCharmMatch = activeBeltForCharms
    ? collectItemModText(activeBeltForCharms).match(/Has\s+(\d+)\s+Charm\s+Slots?/i) ??
      collectItemModText(activeBeltForCharms).match(/Charm\s+Slots:\s*(\d+)/i)
    : null;
  const knownCharmCap = beltCharmMatch ? Number(beltCharmMatch[1]) : 0;
  const hasTimeOfNeed = build.skillGroups.some(
    (g) => g.enabled && g.gems.some((gm) => gm.enabled && !gm.isSupport && /^time\s+of\s+need$/i.test(gm.name.trim())),
  );
  if (build.level >= 75 && (equippedCharmItems.length > 0 || knownCharmCap > 0)) {
    const hasIgniteCharm = equippedCharmItems.some((ch) =>
      /\bdousing\s+charm\b|\bwhen\s+you\s+become\s+ignited\b/i.test(`${ch.name} ${ch.base} ${collectItemModText(ch)}`),
    );
    const hasShockCharm = equippedCharmItems.some((ch) =>
      /\bgrounding\s+charm\b|\bthe\s+black\s+cat\b|\bwhen\s+you\s+become\s+shocked\b/i.test(
        `${ch.name} ${ch.base} ${collectItemModText(ch)}`,
      ),
    );
    const missingAilmentCharms: string[] = [];
    if (!hasIgniteCharm) missingAilmentCharms.push("Ignite (Dousing Charm)");
    if (!hasShockCharm) missingAilmentCharms.push("Shock (Grounding Charm / The Black Cat)");
    if (missingAilmentCharms.length > 0 && (missingAilmentCharms.length === 2 || !hasTimeOfNeed)) {
      pushBottleneck(
        "defence",
        `Missing elemental ailment charm coverage: ${missingAilmentCharms.join(", ")}${hasTimeOfNeed ? " (Time of Need active, verify cleanse cadence)" : " (no Time of Need cleanse active)"}`,
        `Equip ${missingAilmentCharms.join(" and ")}${hasTimeOfNeed ? "" : ", and consider Time of Need + Cooldown Recovery II for periodic Ignite/Shock/Curse cleansing"}.`,
        "Ignite DoTs and Shock damage amplification are primary causes of rapid T15+ deaths.",
      );
    }
  }

  // 8i. Cradle of Blood (No Mana Recovery) zeroing out Karui Artefacts Mana-Flask Guard
  const cradleOfBloodItem = activeGear.find(
    (i) =>
      /cradle\s+of\s+blood/i.test(`${i.name} ${i.base}`) ||
      (/^Flask\s+\d+$/i.test(i.slot) && /\bno\s+mana\s+recovery\b/i.test(collectItemModText(i))),
  );
  const allTreeNodes = [...tree.ascendancy_notables, ...tree.notables, ...tree.keystones];
  const hasKaruiArtefacts =
    allTreeNodes.some((n) => n.id === 49874 || /^karui\s+artefacts$/i.test(n.name.trim())) ||
    activeGear.some((i) => /\bkarui\s+artefacts\b/i.test(collectItemModText(i)));
  if (cradleOfBloodItem && hasKaruiArtefacts) {
    const msg =
      "Cradle of Blood (\"No Mana Recovery\") zeroes out Karui Artefacts' Mana-Flask Guard — Karui Artefacts grants Guard equal to 100% of Mana Flask recovery for 4s, so you receive 0 Guard.";
    notable_interactions.push(msg);
    pushBottleneck(
      "sustain",
      msg,
      "Swap Cradle of Blood for a real Mana Flask (e.g. Uhtred's Chalice if you have Runic Ward) to restore Karui Artefacts Guard, or spec out of Karui Artefacts.",
      "Reclaims up to 1,000+ temporary Guard buffer against elemental and physical bursts.",
    );
  }
  const hasGreatwolfWillpower = activeGear.some((i) =>
    (i.runes ?? []).some((r) => /greatwolf'?s\s+rune\s+of\s+willpower/i.test(r)),
  );
  if (cradleOfBloodItem && hasGreatwolfWillpower) {
    notable_interactions.push(
      "Cradle of Blood disables Mana Recovery while The Greatwolf's Rune of Willpower (15% Mind over Matter) drains Mana on hits — confirm Mana Leech covers sustained MoM drain in maps.",
    );
  }

  // 8j. High Life-cost/sec (Eviscerate / Atalui's Bloodletting / Lifetap) vs LifeLeechGainRate + Abundance warning
  const lifeCostRaw = pickStat(s, "LifeCost");
  const speedRaw = pickStat(s, "Speed");
  const lifeCostPerSec =
    pickStat(s, "LifePerSecondCost") > 0
      ? pickStat(s, "LifePerSecondCost")
      : lifeCostRaw > 0 && speedRaw > 0
        ? lifeCostRaw * speedRaw
        : 0;
  const lifeLeechRate = pickStat(s, "LifeLeechGainRate");
  const lifeRegenRate = Math.max(0, pickStat(s, "LifeRegenRecovery"));
  const hasAtaluisBloodletting = enabledGems.some((gm) => /atalui'?s\s+bloodletting/i.test(gm.name));
  const hasAbundance =
    allTreeNodes.some((n) => /^abundance$/i.test(n.name.trim())) ||
    activeGear.some((i) => /\babundance\b/i.test(collectItemModText(i))) ||
    customMods.some((line) => /\babundance\b/i.test(line));
  if (hasAbundance) {
    const swapNote =
      hasWeaponSetPassives || weapon_swap_items.length > 0
        ? " Known PoE2 1.0 issue: weapon swaps (WS1/WS2/WS3) reset Abundance overflow Life."
        : "";
    notable_interactions.push(
      `Abundance applies -80% less Life Leech at Full Life.${swapNote} Consider Restraint (prevents up to 50% of hit damage based on Rage) if overflow Life drops during swaps.`,
    );
  }
  if (!is_ci && lifeCostPerSec > 0) {
    const roundedCost = Math.round(lifeCostPerSec);
    const roundedLeech = Math.round(lifeLeechRate);
    const roundedRegen = Math.round(lifeRegenRate);
    const lifeSharePct = life > 0 ? Math.round((lifeCostPerSec / life) * 100) : 0;
    const ataluisTag = hasAtaluisBloodletting ? " (Atalui's Bloodletting)" : "";
    const abundanceTag = hasAbundance
      ? ` Abundance slashes Full-Life leech by -80% (to ~${Math.round(lifeLeechRate * 0.2)}/s) and resets overflow on weapon swap.`
      : "";
    if (lifeLeechRate <= 0 && (hasAtaluisBloodletting || (life > 0 && lifeCostPerSec >= life * 0.25)) && lifeCostPerSec > lifeRegenRate * 1.15) {
      pushBottleneck(
        "sustain",
        `High Life cost/sec (${roundedCost}/s${lifeSharePct > 0 ? `, ${lifeSharePct}% of max Life/s` : ""})${ataluisTag} with 0 Life Leech (LifeLeechGainRate: 0, regen ${roundedRegen}/s)`,
        `Socket Life Leech III (Overleech) on your main/clearing skill or equip a Vampiric Sand Disks weapon so Life cost is actively sustained.${abundanceTag}`,
        "Prevents self-draining into one-shot range during sustained casts.",
      );
    } else if (lifeLeechRate > 0 && roundedCost >= 300 && lifeCostPerSec > (lifeLeechRate + lifeRegenRate) * 1.5) {
      pushBottleneck(
        "sustain",
        `Life-cost/sec outpaces recovery: ${roundedCost}/s cost${ataluisTag} vs ${roundedLeech}/s Life Leech + ${roundedRegen}/s regen${hasAbundance ? " (Abundance -80% at Full Life)" : ""}`,
        `Add Life Leech III (Overleech), drop Lifetap from utility/movement skills, or raise max Life to reduce % Life cost.${abundanceTag}`,
        "Closes the self-damage sustain deficit on extended boss and pack fights.",
      );
    }
  }

  // 8k. Lifetap on movement/setup skills (e.g. Engage) without Life Leech III on build
  const hasLifeLeechIII = enabledGems.some((gm) => gm.isSupport && /^life\s+leech\s+iii$/i.test(stripSupportSuffix(gm.name)));
  const lifetapUtilityGroups = build.skillGroups.filter(
    (g) =>
      g.enabled &&
      g.gems.some((gm) => gm.enabled && !gm.isSupport && /^(?:engage|shield\s+charge|leap\s+slam|shroud|blink|whirling\s+blade)$/i.test(gm.name.trim())) &&
      g.gems.some((gm) => gm.enabled && gm.isSupport && /^lifetap$/i.test(stripSupportSuffix(gm.name))),
  );
  if (lifetapUtilityGroups.length > 0 && !hasLifeLeechIII) {
    notable_interactions.push(
      `Lifetap is linked to movement/setup skill(s) (${lifetapUtilityGroups.map((g) => g.gems.find((gm) => !gm.isSupport)?.name ?? g.label).join(", ")}) with no Life Leech III on the build — swap to Reprieve or utility to stop extra Life drain.`,
    );
  }

  // 8k-bis. Non-active / secondary 5–6L damage skills with Life-cost drain (Atalui's Bloodletting / Lifetap / Blood Magic)
  const hasBloodMagicKeystone = tree.keystones.some((k) => /^blood\s+magic$/i.test(k.name.trim()));
  const secondary_skill_sustain: NonNullable<NonNullable<PobAuditResult["sustain_summary"]>["secondary_skill_sustain"]> = [];
  if (!is_ci) {
    for (let idx = 0; idx < build.skillGroups.length; idx++) {
      const g = build.skillGroups[idx]!;
      if (!g.enabled || g === mainGroup || idx === build.mainSkillGroup) continue;
      const activeGem = g.gems.find((gm) => gm.enabled && !gm.isSupport);
      if (!activeGem) continue;
      const enabledSupports = g.gems.filter((gm) => gm.enabled && gm.isSupport);
      if (enabledSupports.length < 4) continue;
      const lifeCostSources: string[] = [];
      for (const sup of enabledSupports) {
        const cleanSup = stripSupportSuffix(sup.name);
        if (SECONDARY_LIFE_COST_SUPPORT_RE.test(cleanSup)) {
          const trimmed = sup.name.trim();
          if (!lifeCostSources.includes(trimmed)) lifeCostSources.push(trimmed);
        }
      }
      if (hasBloodMagicKeystone && lifeCostPerSec <= 0 && !lifeCostSources.some((src) => /blood\s+magic/i.test(src))) {
        lifeCostSources.push("Blood Magic (keystone)");
      }
      if (lifeCostSources.length === 0) continue;
      const links = 1 + enabledSupports.length;
      const wsLabel = g.weaponSets?.length ? ` on WS${g.weaponSets.join("/")}` : "";
      const sourceLabel = lifeCostSources.join(" + ");
      const activeNote =
        lifeCostPerSec <= 0
          ? `Active main skill (${build.mainSkill ?? "current"}) reports 0 Life cost/sec, masking ${activeGem.name}'s ${sourceLabel} drain.`
          : `Not included in active main skill (${build.mainSkill ?? "current"}) Life cost/sec (${Math.round(lifeCostPerSec)}/s).`;
      const recoveryNote =
        lifeLeechRate <= 0
          ? " Build reports 0 Life Leech (LifeLeechGainRate: 0)."
          : hasAbundance
            ? ` Abundance cuts Full-Life leech by -80% (~${Math.round(lifeLeechRate * 0.2)}/s).`
            : "";
      secondary_skill_sustain.push({
        skill: activeGem.name,
        links,
        ...(g.weaponSets?.length ? { weapon_sets: g.weaponSets } : {}),
        life_cost_sources: lifeCostSources,
        note: `${activeGem.name} (${links}L${wsLabel}) uses ${sourceLabel}. ${activeNote}${recoveryNote}`,
      });
    }
    if (secondary_skill_sustain.length > 0) {
      const top = secondary_skill_sustain[0]!;
      const wsDiffers = Boolean(top.weapon_sets?.length && !top.weapon_sets.includes(active_weapon_set));
      if (lifeCostPerSec <= 0 || wsDiffers) {
        const more = secondary_skill_sustain.length > 1 ? ` (+${secondary_skill_sustain.length - 1} more)` : "";
        pushBottleneck(
          "sustain",
          `Hidden secondary-skill Life cost: ${top.skill} (${top.links}L${top.weapon_sets?.length ? `, WS${top.weapon_sets.join("/")}` : ""}) uses ${top.life_cost_sources.join(" + ")}${more} — not reflected in active ${build.mainSkill ?? "main skill"}'s sustain_summary`,
          `Inspect ${top.skill} directly (e.g. poe2_whatif with main_skill="${top.skill}") and verify Life Leech / Life Leech III (Overleech) covers its Life drain${hasAbundance ? " (Abundance cuts Full-Life leech by -80% and resets overflow on weapon swap)" : ""}.`,
          "Prevents unmeasured self-drain deaths when swapping to or casting your secondary 5–6L skill.",
        );
      }
    }
  }

  // 8l. Hyrri's Draw (Bow-only Lineage support) socketed on non-Bow skills
  const hasAnyBowEquipped = build.items.some((i) => /\bbow\b/i.test(i.base) && !/\bcrossbow\b/i.test(i.base));
  const BOW_SKILL_RE =
    /\b(?:bow|arrow|shot|snipe|barrage|spiral volley|toxic domain|rain of arrows|tornado shot|gas arrow|escape shot|freezing salvo)\b/i;
  for (const g of build.skillGroups) {
    if (!g.enabled) continue;
    const hasHyrrisDraw = g.gems.some((gm) => gm.enabled && gm.isSupport && /^hyrri'?s\s+draw$/i.test(stripSupportSuffix(gm.name)));
    if (!hasHyrrisDraw) continue;
    const activeName = g.gems.find((gm) => gm.enabled && !gm.isSupport)?.name ?? g.label;
    if (!BOW_SKILL_RE.test(activeName) && (!hasAnyBowEquipped || /\b(?:shock\s+and\s+awe|eviscerate|sandblast|cleave|slam|strike|engage|whirlwind|cyclone)\b/i.test(activeName))) {
      const msg = `Hyrri's Draw (Bow-only Lineage Support) is socketed on non-Bow skill "${activeName}" — verify in-game whether it applies.`;
      notable_interactions.push(msg);
      pushBottleneck(
        "offence",
        msg,
        `Replace Hyrri's Draw in "${activeName}" with a legal non-Bow support (it only supports Bow Attacks in PoE2 1.0).`,
        "Reclaims a wasted Lineage support slot (1 copy per character cap).",
      );
    }
  }

  // 8m. Low Armour while scaling "Armour also applies to Elemental Damage" (e.g. Iron Reflexes dropped without Legacy of Granite)
  const hasArmourToEle =
    allTreeNodes.some((n) => n.stats.some((st) => /armour\s+(?:also\s+)?applies\s+to\s+elemental/i.test(st))) ||
    activeGear.some((i) => /armour\s+(?:also\s+)?applies\s+to\s+elemental/i.test(collectItemModText(i)));
  const hasIronReflexes = allTreeNodes.some((n) => n.id === 28492 || /^iron\s+reflexes$/i.test(n.name.trim()));
  const mbItem = activeGear.find((i) => /\bmageblood\b/i.test(i.name));
  const mbHasGranite = Boolean(mbItem && /legacy\s+of\s+granite/i.test(collectItemModText(mbItem)));
  if (build.level >= 80 && hasArmourToEle && armour > 0 && armour < 12000 && !hasIronReflexes) {
    const mbNote = mbItem && !mbHasGranite ? " (your Mageblood lacks Legacy of Granite — never Divine a Mageblood)" : "";
    pushBottleneck(
      "defence",
      `Low Armour (${Math.round(armour).toLocaleString()}) while scaling "Armour also applies to Elemental Damage"${mbNote}`,
      "Re-allocate Iron Reflexes (or reach 20k–30k+ Armour via Granite/Armour scaling) so Armour-to-Elemental mitigation protects against Fire/Cold/Lightning bursts.",
      "Dropping below 12k Armour cuts both Physical and Elemental hit mitigation sharply.",
    );
  }

  // 8m-2. Base Defence Mismatch: pure Energy Shield rare armour on Iron Reflexes or high-Armour non-ES build
  const isHighArmourNonEs = armour >= 10_000 && es < 800;
  const baseDefenceMismatchWarnings: string[] = [];
  if (hasIronReflexes || isHighArmourNonEs) {
    for (const item of activeGear) {
      if (!ARMOUR_MISMATCH_SLOTS.has(item.slot)) continue;
      if (item.rarity.toLowerCase() !== "rare") continue;
      const defs = resolveArmourBaseDefences(item);
      if (!defs || defs.es <= 0 || defs.armour !== 0 || defs.evasion !== 0) continue;
      const msg = hasIronReflexes
        ? `Pure Energy Shield base ${item.base} in ${item.slot} wastes Iron Reflexes Armour/Evasion conversion and adds Intelligence requirement pressure`
        : `Pure Energy Shield base ${item.base} in ${item.slot} wastes Armour/Evasion base scaling on a high-Armour non-ES build and adds Intelligence requirement pressure`;
      baseDefenceMismatchWarnings.push(`base_defence_mismatch (${item.slot}): ${msg}`);
      notable_interactions.push(`[base_defence_mismatch] ${msg}.`);
      pushBottleneck(
        "defence",
        msg,
        `Replace ${item.base} (${item.name}) in ${item.slot} with an Armour, Evasion, or Armour/Evasion rare base.`,
        "Avoids wasted Armour/Evasion conversion and relieves Intelligence requirement pressure.",
      );
    }
  }

  // 8n. Bidirectional Bat Idol <-> Satiated / Blood Ground notables (Sanguine Rite, Vampiric Embrace)
  const deadSatiatedNodes = allTreeNodes
    .filter((n) => n.id === 61197 || n.id === 49467 || /^(?:sanguine\s+rite|vampiric\s+embrace)$/i.test(n.name.trim()))
    .map((n) => n.name);
  if (deadSatiatedNodes.length > 0) {
    const hasBloodGroundSource =
      build.skillGroups.some(
        (g) => g.enabled && g.gems.some((gm) => gm.enabled && /\bblood\s+pool\b/i.test(gm.name)),
      ) ||
      build.items.some((i) =>
        /\b(?:blood\s+pool|blood\s+ground|bat\s+idol)\b/i.test(`${i.name} ${i.base} ${(i.runes ?? []).join(" ")} ${collectItemModText(i)}`),
      );
    if (!hasBloodGroundSource) {
      pushBottleneck(
        "utility",
        `Dead Satiated / Blood Ground passive(s) without a Blood Ground source: ${deadSatiatedNodes.join(", ")}`,
        `Refund ${deadSatiatedNodes.join(" and ")} (or equip a Blood Pool weapon / Bat Idol source) — Satiated grants zero benefit without Blood Ground.`,
        "Reclaims passive points for Life, attributes, or active mitigation.",
      );
    }
  } else if (invariants.has_bat_idol) {
    const batSlotLabel = invariants.bat_idol_slots.join(", ") || "Boots";
    const msg = `Bat Idol ("Drop Blood Ground while moving") is socketed in ${batSlotLabel} while neither Sanguine Rite nor Vampiric Embrace is allocated — Blood Ground payoff nodes are missing.`;
    extraConfigWarnings.push(msg);
    notable_interactions.push(msg);
    pushBottleneck(
      "utility",
      msg,
      "Allocate Sanguine Rite and/or Vampiric Embrace to turn Blood Ground into Satiated/Onslaught payoff (or do not keep Bat Idol solely for Blood Ground without payoff nodes).",
      "Unlocks the Satiated/Onslaught payoff from your socketed Bat Idol (which is socket-bound / build-enabling).",
    );
  }

  // 8o. Time of Need + Second Wind cooldown penalty note
  const timeOfNeedSecondWind = build.skillGroups.find(
    (g) =>
      g.enabled &&
      g.gems.some((gm) => gm.enabled && !gm.isSupport && /^time\s+of\s+need$/i.test(gm.name.trim())) &&
      g.gems.some((gm) => gm.enabled && gm.isSupport && /^second\s+wind(?:\s+(?:i|ii|iii))?$/i.test(stripSupportSuffix(gm.name))) &&
      !g.gems.some((gm) => gm.enabled && gm.isSupport && /^cooldown\s+recovery(?:\s+(?:i|ii|iii))?$/i.test(stripSupportSuffix(gm.name))),
  );
  if (timeOfNeedSecondWind) {
    notable_interactions.push(
      "Time of Need has Second Wind socketed without Cooldown Recovery II — Second Wind reduces cooldown recovery speed and slows Time of Need's periodic heal and Ignite/Shock/Curse cleanse.",
    );
  }
  const emptyRuneSocketItems = build.items.filter((i) => {
    if (i.isSwap || i.corrupted) return false;
    const totalSockets = i.sockets ?? 0;
    const filledRunes = (i.runes ?? []).filter((r) => r && r.trim() !== "" && r.trim().toLowerCase() !== "none").length;
    return totalSockets > filledRunes;
  });
  if (emptyRuneSocketItems.length > 0 && build.level >= 50) {
    const totalEmpty = emptyRuneSocketItems.reduce(
      (acc, i) => acc + Math.max(0, (i.sockets ?? 0) - (i.runes ?? []).filter((r) => r && r.trim().toLowerCase() !== "none").length),
      0,
    );
    pushBottleneck(
      "utility",
      `${totalEmpty} empty rune socket(s) across: ${emptyRuneSocketItems.map((i) => i.slot).join(", ")}`,
      "Socket Runes or Soul Cores into open sockets (use poe2_rune_compare to optimize damage or resist gaps).",
      "Reclaims free unallocated stats from open gear sockets.",
    );
  }

  // 9. Main skill support links (skip Ascendancy/item-granted skills whose sockets auto-scale with level)
  const supportCount = mainGroup ? mainGroup.gems.filter((g) => g.enabled && g.isSupport).length : 0;
  if (mainGroup && supportCount < 5 && build.level >= 80 && !isAutoScaledGrantedSkill(mainGroup, build.mainSkill)) {
    pushBottleneck(
      "offence",
      `Main skill (${build.mainSkill}) only has ${supportCount} active support gems`,
      "Upgrade to a 5-support (6-link) setup with Greater/Perfect Jeweller's Orb and sweep Tier 1–5 + Lineage supports.",
      "+25% to +40% More DPS from a 5th optimal support gem.",
    );
  }

  // 9a. 0% quality / under-leveled main skill gems
  if (mainGroup && build.level >= 80) {
    const isGrantedMain = isAutoScaledGrantedSkill(mainGroup, build.mainSkill);
    const activeMainGem = mainGroup.gems.find((g) => g.enabled && !g.isSupport);
    if (activeMainGem && !isGrantedMain && activeMainGem.level < 18) {
      pushBottleneck(
        "offence",
        `Under-leveled main skill gem: ${activeMainGem.name} is level ${activeMainGem.level} (at char lv${build.level})`,
        "Upgrade your main skill gem to level 19–20 using a higher-level Uncut Skill Gem.",
        "Skill gem levels provide large multiplicative base damage scaling.",
      );
    }
    // In PoE 2, Support Gems do not take Gemcutter's Prisms (only active Skill Gems have quality).
    const zeroQualGems = mainGroup.gems.filter((g) => g.enabled && !g.isSupport && g.quality === 0);
    if (zeroQualGems.length > 0 && !isGrantedMain) {
      pushBottleneck(
        "offence",
        `0% quality on ${zeroQualGems.length} active main skill gem(s): ${zeroQualGems.slice(0, 4).map((g) => g.name).join(", ")}${zeroQualGems.length > 4 ? "…" : ""}`,
        "Apply Gemcutter's Prisms to push active main skill gem(s) toward 20% quality (Support Gems in PoE 2 do not take quality).",
        "Recovers missing quality scaling on your primary active skill gem(s).",
      );
    }
  }

  // 9a-extra. Empty support sockets on enabled auto-scaled Ascendancy/item-granted skills
  if (build.level >= 80) {
    for (let idx = 0; idx < build.skillGroups.length; idx++) {
      const g = build.skillGroups[idx]!;
      if (!g.enabled) continue;
      const activeGem = g.gems.find((gm) => gm.enabled && !gm.isSupport);
      const activeName = activeGem?.name ?? g.label;
      if (!isAutoScaledGrantedSkill(g, activeName)) continue;
      const isMainGroup = g === mainGroup || idx === build.mainSkillGroup;
      if (
        !isMainGroup &&
        (/^default\s+attack$/i.test((g.source ?? "").trim()) ||
          DEFAULT_BASIC_WEAPON_SKILL_RE.test(activeName.trim()))
      ) {
        continue;
      }
      const gSupports = g.gems.filter((gm) => gm.enabled && gm.isSupport).length;
      if (gSupports < 5) {
        const emptyCount = 5 - gSupports;
        pushBottleneck(
          "offence",
          `${activeName} (auto-scaled granted skill) has ${emptyCount} empty support socket(s) (${gSupports}/5 filled)`,
          `Fill the remaining ${emptyCount} free support socket(s) on ${activeName} (sockets unlock automatically with character level — just socket supports directly; standard tiered supports can be reused across skills).`,
          "Instant free DPS/utility upgrade from already-unlocked support sockets.",
        );
      }
    }
  }

  // 9a-other. 0% quality on other enabled non-granted active skill gems
  if (build.level >= 80) {
    const otherZeroQual = build.skillGroups.flatMap((g, idx) => {
      if (!g.enabled || g === mainGroup || idx === build.mainSkillGroup) return [];
      const activeGem = g.gems.find((gm) => gm.enabled && !gm.isSupport);
      if (!activeGem || isAutoScaledGrantedSkill(g, activeGem.name)) return [];
      return activeGem.quality === 0 ? [activeGem.name] : [];
    });
    if (otherZeroQual.length > 0) {
      pushBottleneck(
        "utility",
        `0% quality on ${otherZeroQual.length} secondary active skill gem(s): ${otherZeroQual.slice(0, 4).join(", ")}${otherZeroQual.length > 4 ? "…" : ""}`,
        "Apply Gemcutter's Prisms to push secondary active skill gems toward 20% quality (Support Gems in PoE 2 do not take quality).",
        "Cheap quality-of-life/scaling gain on buffs, warcries, and utility skills.",
      );
    }
  }

  // 9b. Herald of Ice + Elemental Focus conflict with Polcirkeln / Herald of Thunder
  if (hoiHasEleFocus && (hasPolcirkeln || hasHeraldOfThunder)) {
    const conflictParts = [
      hasPolcirkeln ? "Polcirkeln" : null,
      hasHeraldOfThunder ? "Herald of Thunder" : null,
    ].filter(Boolean);
    pushBottleneck(
      "offence",
      `Herald of Ice has Elemental Focus socketed alongside ${conflictParts.join(" and ")}`,
      "Replace Elemental Focus on Herald of Ice with Concentrated Area, Cold Attunement, or Magnified Area I/II so Chill/Shock chaining stays active.",
      "Restores Polcirkeln Shatter / Herald of Thunder Shock chains.",
    );
  }

  // 9c. Empty allocated passive-tree Jewel Sockets
  if (tree.empty_jewel_sockets > 0) {
    const emptySockets = tree.jewel_sockets
      .filter((s) => s.allocated && !s.occupied)
      .map((s) => formatJewelSocketLabel(s.node_id, s.socket_name, landmarkMap.get(s.node_id)))
      .join(", ");
    pushBottleneck(
      "offence",
      `${tree.empty_jewel_sockets} empty allocated Jewel Socket(s): ${emptySockets}`,
      "Socket a 4-mod ilvl 78+ Jewel (or Unique Jewel) into each empty allocated socket.",
      "Reclaims up to 4 free passive-scale modifiers per empty socket.",
    );
  }

  // 9c-bis. Radius jewel placement audit (e.g. Against the Darkness / Time-Lost jewels)
  for (const hint of radiusHints) {
    if (hint.suboptimal) {
      const targetLabel = hint.better_socket
        ? formatJewelSocketLabel(
            hint.better_socket.node_id,
            hint.better_socket.socket_name,
            hint.better_socket.nearby_notables,
          )
        : "another allocated non-Sinister Jewel Socket";
      pushBottleneck(
        "offence",
        `Suboptimal radius jewel placement: ${hint.message}`,
        `Move ${hint.jewel_name} to ${targetLabel}${hint.better_socket?.occupied ? ` (swap with ${hint.better_socket.jewel_name ?? "socketed jewel"})` : ""}.`,
        hint.better_socket
          ? formatCoverageDelta(hint.current_coverage, hint.better_socket)
          : "Improves allocated Small Passive and Notable coverage inside jewel radius.",
      );
      notable_interactions.push(hint.message);
    } else if (hint.resolution_mode === "hint_only") {
      notable_interactions.push(hint.message);
    }
  }

  // 9c-ter. Dead passives allocated with no matching skill, weapon, or jewel radius benefit
  if (deadPassivesResult.dead_passives.length > 0) {
    const shown = deadPassivesResult.dead_passives
      .slice(0, 5)
      .map((p) => `${p.name} (#${p.node_id})`)
      .join(", ");
    const extra = deadPassivesResult.dead_passive_count > 5
      ? `, +${deadPassivesResult.dead_passive_count - 5} more`
      : "";
    pushBottleneck(
      "passive",
      `${deadPassivesResult.dead_passive_count} dead passive(s) allocated with no matching skill/weapon: ${shown}${extra}`,
      "Refund these unused passives for gold and reallocate into active scaling or defense nodes.",
      `Reclaims ${deadPassivesResult.dead_passive_count} wasted passive point(s) outside all active jewel radii and not required for pathing.`,
    );
  }

  // 9d. Incomplete Ascendancy points on endgame characters
  if (build.level >= 75 && tree.ascendancy_points_spent > 0 && tree.ascendancy_points_spent < 8) {
    pushBottleneck(
      "utility",
      `Incomplete Ascendancy (${tree.ascendancy_points_spent}/8 Ascendancy points allocated at level ${build.level})`,
      "Complete your remaining Trial of the Sekhemas / Trial of Chaos runs to allocate all 8 Ascendancy points.",
      "Unlocks major Ascendancy-defining multipliers and defenses.",
    );
  }

  // 10. Low Spirit
  if (spirit > 0 && spirit < 100 && build.level >= 70) {
    pushBottleneck(
      "utility",
      `Low Spirit pool (${spirit}) limiting persistent buffs/auras`,
      "Roll +Spirit on Amulet or Body Armour (or Sceptre) to hit the next 30/60 Spirit reservation breakpoint.",
      "Unlocks an extra Herald, Blink, or Cast-on-Crit/Shock trigger.",
    );
  }

  const total_bottlenecks_found = bottlenecks.length;
  const topBottlenecks = bottlenecks.slice(0, 10).map((b, i) => ({ ...b, rank: i + 1 }));
  const omitted_count = Math.max(0, total_bottlenecks_found - topBottlenecks.length);

  const profileSummary =
    damage_breakdown.dominant_profile === "bleed_dot"
      ? `${damage_breakdown.bleed_share_pct}% Bleed DoT`
      : damage_breakdown.dot_share_pct >= 55
        ? `${damage_breakdown.dot_share_pct}% DoT`
        : "hit-focused";

  const verdict = staticBaseline
    ? `No pre-baked <PlayerStat> tags found — computed conservative static_xml_baseline (${staticBaseline.life.toLocaleString()} Life, ${staticBaseline.es.toLocaleString()} ES, ${staticBaseline.ehp.toLocaleString()} EHP from level ${build.level} + parsed flat gear/tree stats). Full DPS requires PoB2 LuaJIT (no fake DPS fabricated).${total_bottlenecks_found > 0 ? ` Found ${total_bottlenecks_found} bottleneck(s).` : ""}`
    : inflation_flags.length > 0
      ? `Found ${total_bottlenecks_found} bottleneck(s)${omitted_count > 0 ? ` (showing top ${topBottlenecks.length}, ${omitted_count} omitted)` : ""} and ${inflation_flags.length} config flag(s). Raw XML snapshot DPS is ${dps.toLocaleString()} (${profileSummary}); PoB2 engine required for simulated Pinnacle Boss / sustained DPS (no fabricated % discount applied).`
      : total_bottlenecks_found === 0
        ? `Clean PoB config (${dps.toLocaleString()} raw XML snapshot DPS, ${Math.round(ehp).toLocaleString()} EHP; no major bottlenecks flagged; PoB2 engine required for simulated Pinnacle Boss DPS).`
        : `Found ${total_bottlenecks_found} bottleneck(s)${omitted_count > 0 ? ` (showing top ${topBottlenecks.length}, ${omitted_count} omitted)` : ""} with clean PoB config (${dps.toLocaleString()} raw XML snapshot DPS, ${Math.round(ehp).toLocaleString()} EHP; PoB2 engine required for simulated Pinnacle Boss DPS).`;

  const main_skill_gems = mainGroup
    ? mainGroup.gems.map((g) => ({
        name: g.name,
        level: g.level,
        quality: g.quality,
        enabled: g.enabled,
        isSupport: g.isSupport,
      }))
    : [];

  // Campaign quest checklist (PoB2 1.0 QuestRewards.lua: +100 Spirit, +30% Ele Res, +20 Life, +24 Weapon Set pts)
  const questsPack = loadQuestsPack10();
  const qConf = { ...c, ...(build.questConfig ?? {}) };
  let spiritGranted = 0;
  let eleResGranted = 0;
  let lifeFlatGranted = 0;
  const missingOrDisabled: PobAuditResult["campaign_checklist"]["missing_or_disabled"] = [];
  const configuredChoices: PobAuditResult["campaign_checklist"]["configured_choices"] = [];

  for (const q of questsPack.quests) {
    if (!q.useConfig || !q.configKey) continue;
    const rawVal = qConf[q.configKey];
    const questLabel = `${q.area} (${q.info})`;
    if (q.options && q.options.length > 0) {
      if (typeof rawVal === "string" && rawVal.trim() && rawVal.trim().toLowerCase() !== "none") {
        configuredChoices.push({ quest: questLabel, act: q.description, choice: rawVal.trim() });
      } else if (!/interlude/i.test(q.description) && !/interlude/i.test(q.configKey)) {
        // PoE2 1.0 removed Early Access Interludes in favor of Acts 5–6 — never recommend Interlude quests.
        missingOrDisabled.push({
          quest: questLabel,
          act: q.description,
          reward: q.options.map((o) => o.replace(/\s+/g, " ").trim()).join(" OR "),
          status: "unselected",
        });
      }
      continue;
    }

    // PoB boolean quest inputs default to enabled unless explicitly set boolean="false".
    const enabled = rawVal !== false && rawVal !== "false";
    const statText = q.stat ?? "";
    if (!enabled) {
      if (!/interlude/i.test(q.description) && !/interlude/i.test(q.configKey)) {
        missingOrDisabled.push({
          quest: questLabel,
          act: q.description,
          reward: statText,
          status: "disabled",
        });
      }
      continue;
    }

    const spiritMatch = statText.match(/\+(\d+)\s+to Spirit/i);
    if (spiritMatch) spiritGranted += Number(spiritMatch[1]);
    const resMatch = statText.match(/\+(\d+)%\s+to (?:Fire|Cold|Lightning) Resistance/i);
    if (resMatch) eleResGranted += Number(resMatch[1]);
    const lifeMatch = statText.match(/\+(\d+)\s+to maximum Life/i);
    if (lifeMatch) lifeFlatGranted += Number(lifeMatch[1]);
  }

  const wsPointCap = build.level >= 65 ? questsPack.totals.weaponSetPoints : 0;
  const expectedRegularAtLevel = Math.max(0, build.level - 1 + wsPointCap);
  const countBillableWsNodes = (ids: readonly number[] | undefined): number => {
    if (!ids?.length) return 0;
    let rawNodes: Record<string, { n: string; k?: string; q?: boolean | number; as?: boolean | number; fa?: boolean | number; mc?: boolean | number }> | null = null;
    try {
      rawNodes = resolveTreePack().raw.nodes;
    } catch {
      rawNodes = null;
    }
    let count = 0;
    for (const id of new Set(ids)) {
      const node = rawNodes?.[String(id)];
      if (
        node &&
        (node.q ||
          node.as ||
          node.fa ||
          node.mc ||
          node.k === "ascendancy" ||
          /^Weapon Mastery:/i.test(node.n))
      ) {
        continue;
      }
      count++;
    }
    return count;
  };
  const ws1_points = countBillableWsNodes(build.weaponSet1NodeIds);
  const ws2_points = countBillableWsNodes(build.weaponSet2NodeIds);
  const ws3_points = countBillableWsNodes(build.weaponSet3NodeIds);
  const max_ws_points = Math.max(ws1_points, ws2_points, ws3_points);
  const spentRegular = tree.regular_points_spent;
  const base_nodes = Math.max(0, spentRegular - max_ws_points);
  const effective_total_points = base_nodes + max_ws_points;
  const availableWsBudget = Math.min(wsPointCap, Math.max(0, expectedRegularAtLevel - base_nodes));
  const unspent_ws_points = {
    ws1: Math.max(0, availableWsBudget - ws1_points),
    ws2: Math.max(0, availableWsBudget - ws2_points),
    ws3: Math.max(0, availableWsBudget - ws3_points),
  };
  const missingRegular =
    build.level >= 65 && effective_total_points > 0 && effective_total_points < expectedRegularAtLevel
      ? expectedRegularAtLevel - effective_total_points
      : 0;
  if (missingRegular >= 2) {
    missingOrDisabled.push({
      quest: `Passive / Weapon Set Quest Points (${effective_total_points}/${expectedRegularAtLevel})`,
      act: "Campaign (Acts 1–6)",
      reward: `Missing ${missingRegular} passive skill point(s) out of level ${build.level} + ${questsPack.totals.weaponSetPoints} quest points`,
      status: "missing_points",
    });
  }

  const passive_accounting: PobPassiveAccounting = {
    level: build.level,
    base_nodes,
    ws1_points,
    ws2_points,
    ws3_points,
    max_ws_points,
    effective_total_points,
    expected_points_at_level: expectedRegularAtLevel,
    unspent_ws_points,
    missing_campaign_points: missingRegular,
  };

  const campaign_checklist: PobAuditResult["campaign_checklist"] = {
    spirit_total: questsPack.totals.spirit,
    spirit_granted: spiritGranted,
    ele_res_total: questsPack.totals.eleResFixedSum,
    ele_res_granted: eleResGranted,
    life_flat_granted: lifeFlatGranted,
    passive_points_expected_at_level: expectedRegularAtLevel,
    passive_points_spent: effective_total_points,
    passive_points_missing: missingRegular,
    missing_or_disabled: missingOrDisabled,
    configured_choices: configuredChoices,
  };

  const config_warnings: string[] = [
    ...(build.questRewardNote ? [build.questRewardNote] : []),
    ...extraConfigWarnings,
  ];
  if (baseDefenceMismatchWarnings.length > 0) {
    config_warnings.push(...baseDefenceMismatchWarnings);
  }
  if (removedSkillsWarning) {
    config_warnings.push(removedSkillsWarning);
  }
  if (staticBaseline) {
    config_warnings.push(
      `Static XML baseline (estimation_method: "static_xml_baseline"): XML omitted <PlayerStat> pool tags, so Life/ES/EHP are conservatively estimated from level ${build.level} + parsed flat gear/tree mods (full DPS and defensive mitigation require PoB2 LuaJIT).`,
    );
  }
  if (barrageInflated && dpsWithoutBarrage !== null) {
    config_warnings.push(
      `Barrage cooldown upper bound: headline DPS (${Math.round(dps).toLocaleString()}) counts Barrage repeats on every shot. DPS without Barrage is ${dpsWithoutBarrage.toLocaleString()}; sustained DPS lies between the two.`,
    );
  }
  if (enemyIsBoss === "None") {
    config_warnings.push(
      "Uncalibrated boss config: `enemyIsBoss` is \"None\" — DPS is inflated against Pinnacle Bosses (set `enemyIsBoss` to \"Pinnacle\" in PoB Config).",
    );
  } else if (enemyIsBoss === "Boss") {
    config_warnings.push(
      "Boss config is set to Map \"Boss\" rather than \"Pinnacle\"; Pinnacle Bosses have higher resistances and ailment thresholds.",
    );
  }
  if (spiritGranted < questsPack.totals.spirit) {
    config_warnings.push(
      `Campaign Spirit quests missing/disabled in PoB Config (${spiritGranted}/${questsPack.totals.spirit} Spirit granted: King In The Mists +30, Ignagduk +30, Lythara +40).`,
    );
  }
  if (eleResGranted < questsPack.totals.eleResFixedSum) {
    config_warnings.push(
      `Campaign Resistance quests missing/disabled in PoB Config (${eleResGranted}%/${questsPack.totals.eleResFixedSum}% Ele Res granted: Beira +10% Cold, Sisters of Garukhan +10% Lightning, Blackjaw +10% Fire).`,
    );
  }

  const scaling_profile = classifyDamageCadence(build, {
    damage_breakdown,
    raw_stats: s,
  });
  const build_interactions = detectBuildInteractions(build, tree);
  const slot_constraints = computeSlotConstraints(
    build,
    {
      fire_res: fireRes,
      cold_res: coldRes,
      lightning_res: lightRes,
      chaos_res: chaosRes,
      fire_res_overcap: fireResInfo.overcap,
      cold_res_overcap: coldResInfo.overcap,
      lightning_res_overcap: lightResInfo.overcap,
      chaos_res_overcap: chaosResInfo.overcap,
      fire_res_uncapped: fireResInfo.uncapped,
      cold_res_uncapped: coldResInfo.uncapped,
      lightning_res_uncapped: lightResInfo.uncapped,
      chaos_res_uncapped: chaosResInfo.uncapped,
      spirit,
      spirit_unreserved: spiritUnreserved,
      is_ci,
      raw_stats: s,
    },
    build_interactions,
  );
  if (slot_constraints.es_int_risk_warning) {
    notable_interactions.push(slot_constraints.es_int_risk_warning);
  }

  const not_counted = opts.notCounted ?? buildOfflineNotCounted(build);
  const slot_impacts = opts.include_slot_impact
    ? opts.slotImpacts ?? computeOfflineSlotImpacts(build, life, es, ehp)
    : undefined;
  const item_rarity = computeBuildItemRarity(build);
  const mechanic_facts = extractEquippedMechanicFacts(build, tree);

  const manaCostPerSecSummary = pickStat(s, "ManaPerSecondCost");
  const manaRegenSummary = Math.max(0, pickStat(s, "ManaRegenRecovery"));
  const manaLeechSummary = Math.max(0, pickStat(s, "ManaLeechGainRate"));
  const sustain_summary: PobAuditResult["sustain_summary"] =
    lifeCostPerSec > 0 ||
    lifeLeechRate > 0 ||
    lifeRegenRate > 0 ||
    manaCostPerSecSummary > 0 ||
    manaRegenSummary > 0 ||
    manaLeechSummary > 0 ||
    secondary_skill_sustain.length > 0
      ? {
          ...(lifeCostPerSec > 0 ? { life_cost_per_sec: Math.round(lifeCostPerSec * 10) / 10 } : {}),
          ...(lifeLeechRate > 0 ? { life_leech_rate: Math.round(lifeLeechRate * 10) / 10 } : {}),
          ...(lifeRegenRate > 0 ? { life_regen_rate: Math.round(lifeRegenRate * 10) / 10 } : {}),
          ...(manaCostPerSecSummary > 0 ? { mana_cost_per_sec: Math.round(manaCostPerSecSummary * 10) / 10 } : {}),
          ...(manaRegenSummary > 0 ? { mana_regen_rate: Math.round(manaRegenSummary * 10) / 10 } : {}),
          ...(manaLeechSummary > 0 ? { mana_leech_rate: Math.round(manaLeechSummary * 10) / 10 } : {}),
          ...(secondary_skill_sustain.length > 0 ? { secondary_skill_sustain } : {}),
        }
      : undefined;

  return {
    build: {
      className: build.className,
      ascendancy: build.ascendancy,
      level: build.level,
      mainSkill: build.mainSkill,
      main_skill_gems,
    },
    stats: {
      dps,
      raw_pob_dps: dps,
      dewatered_dps,
      ...(dpsWithoutBarrage !== null ? { dps_without_barrage: dpsWithoutBarrage } : {}),
      ...(ignored_resists.length > 0 ? { ignored_resists } : {}),
      pinnacle_boss_dps,
      dps_source_stat: damage_breakdown.source_stat,
      dps_adjustment_method,
      estimation_method: staticBaseline ? "static_xml_baseline" : "pob_engine_required",
      setup_hint,
      dps_adjustment_note,
      damage_breakdown,
      ehp: Math.round(ehp),
      life: Math.round(life),
      es: Math.round(es),
      is_ci,
      spirit: Math.round(spirit),
      ...(spiritUnreserved !== undefined ? { spirit_unreserved: spiritUnreserved } : {}),
      ...(spirit_by_weapon_set ? { spirit_by_weapon_set } : {}),
      armour: Math.round(armour),
      evasion: Math.round(evasion),
      phys_damage_reduction: Math.round(physDr),
      fire_res: Math.round(fireRes),
      cold_res: Math.round(coldRes),
      lightning_res: Math.round(lightRes),
      chaos_res: Math.round(chaosRes),
      fire_res_overcap: Math.round(fireResInfo.overcap),
      cold_res_overcap: Math.round(coldResInfo.overcap),
      lightning_res_overcap: Math.round(lightResInfo.overcap),
      chaos_res_overcap: Math.round(chaosResInfo.overcap),
      fire_res_uncapped: Math.round(fireResInfo.uncapped),
      cold_res_uncapped: Math.round(coldResInfo.uncapped),
      lightning_res_uncapped: Math.round(lightResInfo.uncapped),
      chaos_res_uncapped: Math.round(chaosResInfo.uncapped),
      block_chance: Math.round(block),
      max_hits,
    },
    summary_table: {
      raw: {
        dps,
        ehp: Math.round(ehp),
        life: Math.round(life),
        es: Math.round(es),
        evasion: Math.round(evasion),
        deflect_pct: (() => { const d = pickPositiveStat(s, "DeflectChance", "EffectiveDeflectChance", "DeflectionChance"); return d > 0 ? Math.round(d * 10) / 10 : null; })(),
        armour: Math.round(armour),
        block_pct: block > 0 ? Math.round(block) : null,
        phys_max_hit: max_hits.physical,
        ele_max_hit: (() => { const v = [max_hits.fire, max_hits.cold, max_hits.lightning].filter((x) => x > 0); return v.length ? Math.min(...v) : 0; })(),
        resists: { fire: Math.round(fireRes), cold: Math.round(coldRes), lightning: Math.round(lightRes), chaos: Math.round(chaosRes) },
      },
      sustainable: {
        dps: null,
        ehp: Math.round(ehp),
        inflation_discount_pct: null,
      },
    },
    config_summary,
    gear_summary: {
      active_weapon_set,
      bonded_active,
      equipped,
      empty_main_slots: actionableEmptySlots,
      weapon_swap_items,
      ...(buildEnablingRunesList.length > 0 ? { build_enabling_runes: buildEnablingRunesList } : {}),
      notable_interactions,
    },
    skill_slot_summary,
    jewel_summary,
    tree_summary,
    ...(sustain_summary ? { sustain_summary } : {}),
    inflation_flags,
    ...(sheet_dps_unreliable ? { sheet_dps_unreliable: true } : {}),
    ...(unmodeled_combo_factors.length > 0 ? { unmodeled_combo_factors } : {}),
    ...(config_warnings.length > 0 ? { config_warnings } : {}),
    ...(migration_notes.length > 0 ? { migration_notes } : {}),
    campaign_checklist,
    passive_accounting,
    bottlenecks: topBottlenecks,
    total_bottlenecks_found,
    omitted_count,
    verdict,
    scaling_profile,
    build_interactions,
    slot_constraints,
    item_rarity,
    ...(mechanic_facts.length > 0 ? { mechanic_facts } : {}),
    not_counted,
    ...(slot_impacts !== undefined ? { slot_impacts } : {}),
  };
}

function stripPobColorCodes(text: string): string {
  return text.replace(/\^x[0-9A-Fa-f]{6}|\^[0-9]/g, "").trim();
}

/**
 * Side-by-side PoB2 build comparison across DPS, EHP, Life/ES, resistances, gear slots, and passive respec Gold cost.
 */
export function comparePobBuilds(a: ParsedPobBuild, b: ParsedPobBuild): PobCompareResult {
  const questNotes = [...new Set([a.questRewardNote, b.questRewardNote].filter((n): n is string => Boolean(n)))];
  const dpsA = extractBuildDps(a.stats).primary_dps;
  const dpsB = extractBuildDps(b.stats).primary_dps;
  const ehpA = pickPositiveStat(a.stats, "TotalEHP", "EHP");
  const ehpB = pickPositiveStat(b.stats, "TotalEHP", "EHP");
  const lifeA = pickPositiveStat(a.stats, "Life");
  const lifeB = pickPositiveStat(b.stats, "Life");
  const esA = pickPositiveStat(a.stats, "EnergyShield", "Spec:EnergyShield");
  const esB = pickPositiveStat(b.stats, "EnergyShield", "Spec:EnergyShield");
  const fireResA = pickStat(a.stats, "FireResist");
  const fireResB = pickStat(b.stats, "FireResist");
  const coldResA = pickStat(a.stats, "ColdResist");
  const coldResB = pickStat(b.stats, "ColdResist");
  const lightResA = pickStat(a.stats, "LightningResist");
  const lightResB = pickStat(b.stats, "LightningResist");
  const chaosResA = pickStat(a.stats, "ChaosResist");
  const chaosResB = pickStat(b.stats, "ChaosResist");

  const setA = new Set(a.passiveNodeIds);
  const setB = new Set(b.passiveNodeIds);
  let diffNodes = 0;
  for (const n of setA) if (!setB.has(n)) diffNodes++;
  for (const n of setB) if (!setA.has(n)) diffNodes++;
  const respecNodes = Math.ceil(diffNodes / 2);
  // PoE2 Gold respec scales steeply with character level (~4,000–6,000 gold/node at lv90)
  const goldPerNode = Math.max(150, Math.round(Math.pow(Math.max(1, a.level), 1.85) * 1.1));
  const estimated_gold_respec = respecNodes * goldPerNode;

  const formatSlotItem = (item: PobItemSlot) => {
    const cleanName = stripPobColorCodes(item.name);
    const cleanBase = stripPobColorCodes(item.base);
    return cleanBase ? `${cleanName} (${cleanBase})` : cleanName;
  };
  const slotMapA = new Map(a.items.map((i) => [i.slot, formatSlotItem(i)]));
  const slotMapB = new Map(b.items.map((i) => [i.slot, formatSlotItem(i)]));
  const allSlots = [...new Set([...slotMapA.keys(), ...slotMapB.keys()])];
  const slot_diffs = allSlots
    .filter((slot) => slotMapA.get(slot) !== slotMapB.get(slot))
    .map((slot) => ({ slot, build_a: slotMapA.get(slot) ?? "—", build_b: slotMapB.get(slot) ?? "—" }));

  // Weapon swap set & skill-slot capacity diffs
  const symDiffCount = (xs: readonly number[] = [], ys: readonly number[] = []): number => {
    const sx = new Set(xs);
    const sy = new Set(ys);
    let diff = 0;
    for (const n of sx) if (!sy.has(n)) diff++;
    for (const n of sy) if (!sx.has(n)) diff++;
    return diff;
  };
  const set1Diff = symDiffCount(a.weaponSet1NodeIds, b.weaponSet1NodeIds);
  const set2Diff = symDiffCount(a.weaponSet2NodeIds, b.weaponSet2NodeIds);
  const set3Diff = symDiffCount(a.weaponSet3NodeIds, b.weaponSet3NodeIds);
  const activeSetA: 1 | 2 | 3 = a.activeWeaponSet ?? (a.useSecondWeaponSet ? 2 : 1);
  const activeSetB: 1 | 2 | 3 = b.activeWeaponSet ?? (b.useSecondWeaponSet ? 2 : 1);

  const skillBindingMap = (build: ParsedPobBuild) => {
    const m = new Map<string, string>();
    for (const g of build.skillGroups) {
      if (!g.enabled) continue;
      const active = g.gems.find((gm) => gm.enabled && !gm.isSupport);
      const name = active?.name ?? g.label;
      if (!name) continue;
      m.set(name, g.weaponSets ? `Set ${g.weaponSets.join("+")}` : "all/default");
    }
    return m;
  };
  const bindA = skillBindingMap(a);
  const bindB = skillBindingMap(b);
  const skill_binding_diffs: Array<{ skill: string; build_a: string; build_b: string }> = [];
  for (const sk of new Set([...bindA.keys(), ...bindB.keys()])) {
    const va = bindA.get(sk);
    const vb = bindB.get(sk);
    if (va && vb && va !== vb) {
      skill_binding_diffs.push({ skill: sk, build_a: va, build_b: vb });
    }
  }
  const hasWeaponSetDiffs =
    activeSetA !== activeSetB ||
    set1Diff > 0 ||
    set2Diff > 0 ||
    set3Diff > 0 ||
    skill_binding_diffs.length > 0;
  const weapon_set_diffs = hasWeaponSetDiffs
    ? {
        active_weapon_set_a: activeSetA,
        active_weapon_set_b: activeSetB,
        set1_passive_diff_count: set1Diff,
        set2_passive_diff_count: set2Diff,
        set3_passive_diff_count: set3Diff,
        skill_binding_diffs,
      }
    : undefined;

  const extraNotes: string[] = [...questNotes];
  const slotsA = computeSkillSlotCapacity(a);
  const slotsB = computeSkillSlotCapacity(b);
  const unsetCountA = a.items.filter((i) => !i.isSwap && isUnsetRing(i)).length;
  const unsetCountB = b.items.filter((i) => !i.isSwap && isUnsetRing(i)).length;
  if (unsetCountB < unsetCountA && slotsB.over_capacity) {
    extraNotes.push(
      `Skill-slot regression: Build B drops Unset Ring(s) (${unsetCountA} -> ${unsetCountB}) while using ${slotsB.used}/${slotsB.capacity} non-granted skill slots.`,
    );
  }
  if (skill_binding_diffs.length > 0) {
    extraNotes.push(
      `Weapon-set skill binding mismatch on ${skill_binding_diffs.map((d) => `${d.skill} (${d.build_a} -> ${d.build_b})`).join(", ")}.`,
    );
  }
  if (activeSetA !== activeSetB) {
    extraNotes.push(`Active weapon set differs: Build A is on Set ${activeSetA}, Build B is on Set ${activeSetB}.`);
  }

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
      fire_res_diff: Math.round(fireResB - fireResA),
      cold_res_diff: Math.round(coldResB - coldResA),
      lightning_res_diff: Math.round(lightResB - lightResA),
      chaos_res_diff: Math.round(chaosResB - chaosResA),
      passive_diff_count: respecNodes,
      estimated_gold_respec,
    },
    slot_diffs,
    ...(weapon_set_diffs ? { weapon_set_diffs } : {}),
    ...(extraNotes.length ? { notes: extraNotes } : {}),
    summary: `Build B vs A: DPS ${dps_pct !== null ? `${dps_pct >= 0 ? "+" : ""}${dps_pct}%` : "n/a"}, EHP ${ehp_pct !== null ? `${ehp_pct >= 0 ? "+" : ""}${ehp_pct}%` : "n/a"}, ${slot_diffs.length} gear diff(s), ~${respecNodes} passive swaps (~${estimated_gold_respec.toLocaleString()} Gold).`,
  };
}

type EngineStatMap = Record<string, number | string[] | undefined>;

interface EngineBossWhatIf {
  before?: { stats?: EngineStatMap };
  after?: { stats?: EngineStatMap };
  dropped_items?: Array<{ slot: string; item_id: number }>;
}

interface EngineCharacterResult {
  not_counted?: unknown;
  slot_impacts?: unknown;
  dropped_items?: Array<{ slot: string; item_id: number }>;
}

const AUDIT_ENGINE_CACHE_MAX = 16;
const auditEngineCache = new Map<string, PobAuditResult>();

/** Clears the in-memory engine-backed PoB audit LRU cache. */
export function clearAuditEngineCache(): void {
  auditEngineCache.clear();
}

const LIVE_RESIST_GROUPS = [
  ["FireResist", "FireResistOverCap", "FireResistTotal"],
  ["ColdResist", "ColdResistOverCap", "ColdResistTotal"],
  ["LightningResist", "LightningResistOverCap", "LightningResistTotal"],
  ["ChaosResist", "ChaosResistOverCap", "ChaosResistTotal"],
] as const;

/**
 * Merges live PoB2 engine stats over stale XML `<PlayerStat>` values so downstream
 * `auditPobBuild` calculations (`stats`, `summary_table`, `bottlenecks`) reflect the
 * live engine output instead of cached XML snapshots.
 */
function mergeLiveEngineStats(xmlStats: Record<string, number>, liveStats: EngineStatMap | undefined): Record<string, number> {
  if (!liveStats) return { ...xmlStats };
  const merged: Record<string, number> = { ...xmlStats };
  for (const [k, v] of Object.entries(liveStats)) {
    if (typeof v === "number" && Number.isFinite(v)) {
      merged[k] = v;
    }
  }
  // Drop stale XML `*ResistTotal` keys when the engine returns live capped/overcap resists,
  // so `resolveResistanceStat` computes uncapped resist strictly from live engine output.
  for (const [baseKey, overKey, totalKey] of LIVE_RESIST_GROUPS) {
    const hasLiveBase = typeof liveStats[baseKey] === "number" && Number.isFinite(liveStats[baseKey]);
    const hasLiveOver = typeof liveStats[overKey] === "number" && Number.isFinite(liveStats[overKey]);
    const hasLiveTotal = typeof liveStats[totalKey] === "number" && Number.isFinite(liveStats[totalKey]);
    if ((hasLiveBase || hasLiveOver) && !hasLiveTotal) {
      delete merged[totalKey];
    }
  }
  // Drop stale XML `EffectiveBlockChance` when the engine supplies live `BlockChance` alone.
  if (
    typeof liveStats.BlockChance === "number" &&
    Number.isFinite(liveStats.BlockChance) &&
    !(typeof liveStats.EffectiveBlockChance === "number" && Number.isFinite(liveStats.EffectiveBlockChance))
  ) {
    delete merged.EffectiveBlockChance;
  }
  return merged;
}

/**
 * Engine-backed audit: when a PoB2 calculation engine is available, runs a SINGLE combined `whatif`
 * RPC (`skipSkillDps: true`) to refresh live PoB2 stats (life, ES, Spirit, SpiritUnreserved, armour,
 * evasion, resists, max hits, attributes, EHP, and Pinnacle Boss / sustained DPS) — never relying on
 * stale `<PlayerStat>` XML caches or multiplying real PoB DPS by fake config `%` discounts. When no
 * engine is configured or the engine fails, returns the strict no-bluff `pob_engine_required` result
 * (`dewatered_dps: null`, `pinnacle_boss_dps: null`).
 */
export async function auditPobBuildWithEngine(
  codeOrXml: string,
  opts: {
    env?: Record<string, string | undefined>;
    assumeQuestRewards?: boolean;
    include_slot_impact?: boolean;
  } = {},
): Promise<PobAuditResult> {
  const xml = decodePobCodeToXml(codeOrXml);
  const assumeQuestRewards = opts.assumeQuestRewards !== false;
  const includeSlotImpact = opts.include_slot_impact === true;
  const build = parsePobBuild(xml, { assumeQuestRewards });
  const xmlDroppedItems = findDroppedItemsInXml(xml);
  const offlineNotCounted = buildOfflineNotCounted(build, xmlDroppedItems);
  const base = auditPobBuild(build, {
    notCounted: offlineNotCounted,
    include_slot_impact: includeSlotImpact,
  });
  const engineCfg = resolveEngine(opts.env);
  if (engineCfg.mode === "none") {
    return base;
  }

  const enemyIsBoss = base.config_summary.enemy_is_boss;
  const chargeKeys = CHARGE_CONFIG_KEYS.filter((k) => build.config[k] === true);
  const needsBoss = enemyIsBoss !== "Pinnacle";

  const engineKey = engineCfg.mode === "http" ? `http:${engineCfg.url}` : `local:${engineCfg.luajit}:${engineCfg.src}`;
  const cacheKey = `${engineKey}|q=${assumeQuestRewards ? 1 : 0}|si=${includeSlotImpact ? 1 : 0}|${createHash("sha1").update(xml).digest("hex")}`;
  const cached = lruGet(auditEngineCache, cacheKey);
  if (cached) return cached;

  const changes: object[] = [];
  if (needsBoss) {
    changes.push({ kind: "config", key: "enemyIsBoss", value: "Pinnacle" });
  }
  if (chargeKeys.length > 0) {
    changes.push(...chargeKeys.map((key) => ({ kind: "config", key, value: false })));
  }

  const dpsOf = (side: EngineBossWhatIf["before"]) => {
    const s = side?.stats;
    if (!s) return 0;
    for (const k of ["FullDPS", "CombinedDPS", "TotalDPS"] as const) {
      const v = s[k];
      if (typeof v === "number" && Number.isFinite(v) && v > 0) return v;
    }
    return 0;
  };
  const pctDrop = (from: number, to: number) =>
    from > 0 ? Math.max(0, Math.round(((from - to) / from) * 1000) / 10) : 0;
  const fmt = (n: number) => Math.round(n).toLocaleString();

  try {
    const res = await runOp<EngineBossWhatIf>(
      "whatif",
      xml,
      { changes, skipSkillDps: true },
      { env: opts.env, assumeQuestRewards: opts.assumeQuestRewards },
    );
    const beforeDps = dpsOf(res.before);
    const afterDps = dpsOf(res.after);
    if (!(afterDps > 0)) return base;

    let mergedNotCounted = normalizeEngineNotCounted(
      res.dropped_items ? { dropped_items: res.dropped_items } : undefined,
      offlineNotCounted,
    );
    let engineSlotImpacts: SlotImpactEntry[] | null = null;
    if (includeSlotImpact) {
      try {
        const charRes = await runOp<EngineCharacterResult>(
          "character",
          xml,
          { include_slot_impact: true },
          { env: opts.env, assumeQuestRewards: opts.assumeQuestRewards },
        );
        if (charRes?.not_counted) {
          mergedNotCounted = normalizeEngineNotCounted(charRes.not_counted, mergedNotCounted);
        } else if (Array.isArray(charRes?.dropped_items)) {
          mergedNotCounted = normalizeEngineNotCounted({ dropped_items: charRes.dropped_items }, mergedNotCounted);
        }
        engineSlotImpacts = normalizeEngineSlotImpacts(charRes?.slot_impacts);
      } catch {
        // Older engines or mock servers may not support character/slot_impacts; fall back to offline heuristic.
      }
    }

    const rawAfterStats = res.after?.stats ?? res.before?.stats;
    const ignoredResists = Array.isArray(rawAfterStats?.ignored_resists)
      ? rawAfterStats.ignored_resists.filter((x): x is string => typeof x === "string")
      : undefined;
    const rawNoBarrage = rawAfterStats?.dps_without_barrage;
    const dpsWithoutBarrage =
      typeof rawNoBarrage === "number" && Number.isFinite(rawNoBarrage) && rawNoBarrage > 0
        ? Math.round(rawNoBarrage)
        : null;
    const liveBuild: ParsedPobBuild = {
      ...build,
      stats: mergeLiveEngineStats(build.stats, rawAfterStats),
    };
    const liveAudit = auditPobBuild(liveBuild, {
      ignoredResists,
      dpsWithoutBarrage,
      notCounted: mergedNotCounted,
      include_slot_impact: includeSlotImpact,
      slotImpacts: engineSlotImpacts ?? undefined,
    });

    const disc = pctDrop(beforeDps, afterDps);
    const simulatedDps = Math.round(afterDps);
    const pinnacleDps = !needsBoss && chargeKeys.length > 0 ? Math.round(beforeDps) : simulatedDps;
    const liveBarrageFlag = liveAudit.inflation_flags.filter((f) => f.flag === "barrage_cooldown_inflation");
    let flags = base.inflation_flags;
    if (liveBarrageFlag.length > 0 && !flags.some((f) => f.flag === "barrage_cooldown_inflation")) {
      flags = [...liveBarrageFlag, ...flags];
    }
    let note = "";

    if (needsBoss && chargeKeys.length > 0) {
      flags = flags.map((f) => {
        if (f.flag === "boss_not_set") {
          return {
            ...f,
            dps_discount_pct: disc,
            reason: `Simulated in PoB (single combined pass: enemyIsBoss="Pinnacle" with ${chargeNames(chargeKeys)} charges off): ${fmt(beforeDps)} -> ${fmt(afterDps)} DPS (-${disc}%).`,
          };
        }
        if (f.flag === "charges_assumed") {
          return {
            ...f,
            severity: disc >= 25 ? "high" : "medium",
            dps_discount_pct: null,
            reason: `Included in combined PoB simulation (enemyIsBoss="Pinnacle", ${chargeNames(chargeKeys)} charges off): ${fmt(beforeDps)} -> ${fmt(afterDps)} DPS (-${disc}% combined).`,
          };
        }
        return f;
      });
      note = `Simulated in PoB (single combined pass: enemyIsBoss="Pinnacle", ${chargeNames(chargeKeys)} charges off): ${simulatedDps.toLocaleString()} DPS (-${disc}% vs uncalibrated config). Other config flags are listed without fabricated % discounts.`;
    } else if (needsBoss) {
      flags = flags.map((f) =>
        f.flag === "boss_not_set"
          ? {
              ...f,
              dps_discount_pct: disc,
              reason: `Target enemy was not set to Pinnacle Boss. Simulated in PoB with enemyIsBoss="Pinnacle": ${fmt(beforeDps)} -> ${fmt(afterDps)} DPS (-${disc}%).`,
            }
          : f,
      );
      note = `Simulated in PoB with enemyIsBoss="Pinnacle": ${simulatedDps.toLocaleString()} DPS (-${disc}% vs uncalibrated config). Other config flags are listed without fabricated % discounts.`;
    } else if (chargeKeys.length > 0) {
      flags = flags.filter((f) => f.flag !== "charges_assumed");
      if (disc >= 5) {
        flags = [
          ...flags,
          {
            flag: "charges_assumed",
            severity: disc >= 25 ? "high" : "medium",
            reason: `PoB assumes ${chargeNames(chargeKeys)} charges are always up. Simulated without them: ${fmt(beforeDps)} -> ${fmt(afterDps)} DPS (-${disc}%). Unless you regenerate charges as fast as your skills consume them, expect sustained DPS near the lower figure.`,
            dps_discount_pct: disc,
          },
        ];
      }
      note = `Simulated in PoB with ${chargeNames(chargeKeys)} charges off on Pinnacle Boss config: ${simulatedDps.toLocaleString()} DPS (with charges: ${pinnacleDps.toLocaleString()}, -${disc}%). Other config flags are listed without fabricated % discounts.`;
    } else {
      note = `Live PoB2 engine calculation on Pinnacle Boss config: ${simulatedDps.toLocaleString()} DPS (stats, summary_table, and bottlenecks refreshed from live engine).`;
    }

    if (dpsWithoutBarrage !== null && simulatedDps > 0 && dpsWithoutBarrage < simulatedDps * 0.98) {
      note = `${note} Barrage cooldown upper bound: DPS without Barrage is ${dpsWithoutBarrage.toLocaleString()}.`;
    }

    const otherFlagsCount = flags.filter((f) => f.flag !== "boss_not_set" && f.flag !== "charges_assumed").length;
    const rawDps = base.stats.raw_pob_dps;
    const result: PobAuditResult = {
      ...liveAudit,
      stats: {
        ...liveAudit.stats,
        dps: base.stats.dps,
        raw_pob_dps: rawDps,
        dps_source_stat: base.stats.dps_source_stat,
        damage_breakdown: base.stats.damage_breakdown,
        dewatered_dps: simulatedDps,
        pinnacle_boss_dps: pinnacleDps,
        dps_adjustment_method: "pob_engine_pinnacle_boss",
        estimation_method: "pob_engine",
        setup_hint: undefined,
        dps_adjustment_note: note,
      },
      inflation_flags: flags,
      ...(liveAudit.summary_table
        ? {
            summary_table: {
              raw: {
                ...liveAudit.summary_table.raw,
                dps: base.summary_table?.raw.dps ?? rawDps,
              },
              sustainable: {
                ...liveAudit.summary_table.sustainable,
                dps: simulatedDps,
                inflation_discount_pct: pctDrop(base.summary_table?.raw.dps ?? rawDps, simulatedDps),
              },
            },
          }
        : {}),
      verdict: `Found ${liveAudit.total_bottlenecks_found} bottleneck(s)${liveAudit.omitted_count > 0 ? ` (showing top ${liveAudit.bottlenecks.length}, ${liveAudit.omitted_count} omitted)` : ""} and ${flags.length} config flag(s). Raw XML snapshot DPS is ${rawDps.toLocaleString()}; PoB-simulated DPS is ${simulatedDps.toLocaleString()}${otherFlagsCount ? ` (${otherFlagsCount} other flag(s) noted without fake % discounts)` : ""}.`,
    };
    lruSet(auditEngineCache, cacheKey, result, AUDIT_ENGINE_CACHE_MAX);
    return result;
  } catch (e) {
    const stage = e instanceof EngineError || e instanceof NoEngineError ? e.failureStage : "unknown";
    return { ...base, stats: { ...base.stats, engine_failure_stage: stage } };
  }
}

function readEngineStat(stats: EngineStatMap | undefined, ...keys: string[]): number {
  if (!stats) return 0;
  for (const k of keys) {
    const v = stats[k];
    if (typeof v === "number" && Number.isFinite(v)) return v;
  }
  return 0;
}

function rankSlotSwapsOffline(
  a: ParsedPobBuild,
  b: ParsedPobBuild,
  goal: PobCompareGoal,
): RankedSwapUpgrade[] {
  const giantsBloodA = hasGiantsBloodKeystone(a);
  const itemsA = new Map(a.items.filter((i) => !i.isSwap).map((i) => [i.slot, i]));
  const itemsB = new Map(b.items.filter((i) => !i.isSwap).map((i) => [i.slot, i]));
  const allSlots = [...new Set([...itemsA.keys(), ...itemsB.keys()])];

  const baseLifeA = pickPositiveStat(a.stats, "Life") || estimateStaticXmlBaseline(a).life;
  const baseEsA = pickPositiveStat(a.stats, "EnergyShield", "Spec:EnergyShield") || estimateStaticXmlBaseline(a).es;
  const baseEhpA = pickPositiveStat(a.stats, "TotalEHP", "EHP") || baseLifeA + baseEsA;
  const totalOffenseA = Math.max(
    1,
    [...itemsA.values()].reduce((acc, it) => acc + Math.max(0, extractItemStatProfile(it).dpsScore), 0),
  );

  const upgrades: RankedSwapUpgrade[] = [];
  for (const slot of allSlots) {
    const itemA = itemsA.get(slot);
    const itemB = itemsB.get(slot);
    if (!itemB) continue;
    const labelA = itemA ? `${stripPobColorCodes(itemA.name)}${itemA.base ? ` (${stripPobColorCodes(itemA.base)})` : ""}` : "—";
    const labelB = `${stripPobColorCodes(itemB.name)}${itemB.base ? ` (${stripPobColorCodes(itemB.base)})` : ""}`;
    if (itemA && itemA.raw.trim() === itemB.raw.trim() && labelA === labelB) continue;

    const profA = itemA ? extractItemStatProfile(itemA) : emptyItemStatProfile();
    const profB = extractItemStatProfile(itemB);
    const lifeDelta = Math.round(profB.life - profA.life + (profB.str - profA.str) * (giantsBloodA ? 1 : 2));
    const esDelta = Math.round(profB.es - profA.es);
    const ehpDiff = lifeDelta + esDelta + (profB.armour - profA.armour) * 0.05 + (profB.evasion - profA.evasion) * 0.05;
    const dpsDeltaPct = round1(((profB.dpsScore - profA.dpsScore) / totalOffenseA) * 100);
    const ehpDeltaPct = baseEhpA > 0 ? round1((ehpDiff / baseEhpA) * 100) : null;
    const score = scoreSwapForGoal(goal, {
      dps_delta_pct: dpsDeltaPct,
      ehp_delta_pct: ehpDeltaPct,
      life_delta: lifeDelta,
      es_delta: esDelta,
    });
    upgrades.push({
      slot,
      from_item: labelA,
      to_item: labelB,
      score,
      dps_delta_pct: dpsDeltaPct === 0 ? 0 : dpsDeltaPct,
      ehp_delta_pct: ehpDeltaPct === 0 ? 0 : ehpDeltaPct,
      life_delta: lifeDelta || 0,
      es_delta: esDelta || 0,
      fire_res_delta: Math.round(profB.fireRes - profA.fireRes) || 0,
      cold_res_delta: Math.round(profB.coldRes - profA.coldRes) || 0,
      lightning_res_delta: Math.round(profB.lightningRes - profA.lightningRes) || 0,
      chaos_res_delta: Math.round(profB.chaosRes - profA.chaosRes) || 0,
      calculation_method: "offline_heuristic",
    });
  }
  upgrades.sort((x, y) => y.score - x.score || x.slot.localeCompare(y.slot));
  return upgrades;
}

/**
 * Engine-enhanced PoB2 build comparison. Keeps `comparePobBuilds(a, b)` 100% backwards-compatible.
 * When `rank_swaps` is true, evaluates swapping each differing worn slot from Build B into Build A
 * (via PoB2 `whatif` when an engine is configured, or clean offline stat-diff scoring otherwise),
 * sorted biggest gain first for the requested `goal` (`dps`, `ehp`, `life`, or `balanced`).
 */
export async function comparePobBuildsWithEngine(
  aCodeOrXml: string,
  bCodeOrXml: string,
  opts: PobCompareWithEngineOptions = {},
): Promise<PobCompareWithEngineResult> {
  const [{ xml: aXml }, { xml: bXml }] = await Promise.all([
    importBuild(aCodeOrXml),
    importBuild(bCodeOrXml),
  ]);
  const buildA = parsePobBuild(aXml);
  const buildB = parsePobBuild(bXml);
  const base = comparePobBuilds(buildA, buildB);

  if (!opts.rank_swaps) {
    return base;
  }

  const goal: PobCompareGoal = opts.goal ?? "balanced";
  const maxSwaps =
    typeof opts.max_swaps === "number" && Number.isFinite(opts.max_swaps) && opts.max_swaps > 0
      ? Math.trunc(opts.max_swaps)
      : undefined;

  const engineCfg = resolveEngine(opts.env);
  if (engineCfg.mode === "none") {
    const offline = rankSlotSwapsOffline(buildA, buildB, goal);
    return {
      ...base,
      goal,
      calculation_method: "offline_heuristic",
      ranked_upgrades: maxSwaps ? offline.slice(0, maxSwaps) : offline,
    };
  }

  const itemsA = new Map(buildA.items.filter((i) => !i.isSwap).map((i) => [i.slot, i]));
  const itemsB = new Map(buildB.items.filter((i) => !i.isSwap).map((i) => [i.slot, i]));
  const allSlots = [...new Set([...itemsA.keys(), ...itemsB.keys()])];
  const engineUpgrades: RankedSwapUpgrade[] = [];
  let sawEngineFailure = false;

  for (const slot of allSlots) {
    const itemA = itemsA.get(slot);
    const itemB = itemsB.get(slot);
    if (!itemB || !itemB.raw?.trim()) continue;
    const labelA = itemA ? `${stripPobColorCodes(itemA.name)}${itemA.base ? ` (${stripPobColorCodes(itemA.base)})` : ""}` : "—";
    const labelB = `${stripPobColorCodes(itemB.name)}${itemB.base ? ` (${stripPobColorCodes(itemB.base)})` : ""}`;
    if (itemA && itemA.raw.trim() === itemB.raw.trim() && labelA === labelB) continue;

    try {
      const res = await runOp<EngineBossWhatIf>(
        "whatif",
        aXml,
        { changes: [{ kind: "item", slot, text: itemB.raw }], skipSkillDps: true },
        { env: opts.env },
      );
      const before = res.before?.stats;
      const after = res.after?.stats;
      if (!before || !after) continue;
      const dpsBefore = readEngineStat(before, "FullDPS", "CombinedDPS", "TotalDPS");
      const dpsAfter = readEngineStat(after, "FullDPS", "CombinedDPS", "TotalDPS");
      const ehpBefore = readEngineStat(before, "TotalEHP", "EHP");
      const ehpAfter = readEngineStat(after, "TotalEHP", "EHP");
      const dpsDeltaPct = dpsBefore > 0 ? round1(((dpsAfter - dpsBefore) / dpsBefore) * 100) : null;
      const ehpDeltaPct = ehpBefore > 0 ? round1(((ehpAfter - ehpBefore) / ehpBefore) * 100) : null;
      const lifeDelta = Math.round(readEngineStat(after, "Life") - readEngineStat(before, "Life"));
      const esDelta = Math.round(readEngineStat(after, "EnergyShield") - readEngineStat(before, "EnergyShield"));
      const score = scoreSwapForGoal(goal, {
        dps_delta_pct: dpsDeltaPct,
        ehp_delta_pct: ehpDeltaPct,
        life_delta: lifeDelta,
        es_delta: esDelta,
      });
      engineUpgrades.push({
        slot,
        from_item: labelA,
        to_item: labelB,
        score,
        dps_delta_pct: dpsDeltaPct,
        ehp_delta_pct: ehpDeltaPct,
        life_delta: lifeDelta || 0,
        es_delta: esDelta || 0,
        fire_res_delta: Math.round(readEngineStat(after, "FireResist") - readEngineStat(before, "FireResist")) || 0,
        cold_res_delta: Math.round(readEngineStat(after, "ColdResist") - readEngineStat(before, "ColdResist")) || 0,
        lightning_res_delta: Math.round(readEngineStat(after, "LightningResist") - readEngineStat(before, "LightningResist")) || 0,
        chaos_res_delta: Math.round(readEngineStat(after, "ChaosResist") - readEngineStat(before, "ChaosResist")) || 0,
        calculation_method: "pob_engine",
      });
    } catch {
      sawEngineFailure = true;
      break;
    }
  }

  if (sawEngineFailure && engineUpgrades.length === 0) {
    const offline = rankSlotSwapsOffline(buildA, buildB, goal);
    return {
      ...base,
      goal,
      calculation_method: "offline_heuristic",
      ranked_upgrades: maxSwaps ? offline.slice(0, maxSwaps) : offline,
    };
  }

  engineUpgrades.sort((x, y) => y.score - x.score || x.slot.localeCompare(y.slot));
  return {
    ...base,
    goal,
    calculation_method: "pob_engine",
    ranked_upgrades: maxSwaps ? engineUpgrades.slice(0, maxSwaps) : engineUpgrades,
  };
}
