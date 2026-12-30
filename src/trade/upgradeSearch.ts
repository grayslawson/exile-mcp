import { NoEngineError, runWhatIf } from "../character/whatif.js";
import { parsePoe2Item } from "../crafting/parser.js";
import {
  evaluateSwapConstraints,
  extractItemModLinesFromText,
  footprintToModLines,
  type BuildConstraintLedger,
  type ResistElement,
  type SwapConstraintEvaluation,
} from "../pob/constraints.js";
import { POE2_EXPOSURE_PENALTY_PCT } from "../pob/invariants.js";
import { tradeItemText } from "../pob/tradeItem.js";
import {
  baseDefenceProfile,
  baseDefenceValues,
  baseSuitabilityReasons,
  baseTierWarning,
  defenceExclusionFilters,
  defenceRequiredFilters,
  defenceWarning,
  describeDefenceProfile,
  ENDGAME_ARMOUR_BASE_LEVEL,
  resolveDefenceProfile,
  type BaseDefence,
  type DefenceOverride,
  type ItemDefenceProfile,
} from "./defence.js";
import { buildDirectItemTradeUrl } from "./itemUrl.js";
import { searchTrade2, type Trade2SearchItem, type Trade2SearchOptions } from "./search.js";
import {
  buildTrade2SearchUrl,
  DEFAULT_POE2_LEAGUE,
  resolveTradeLeague,
  type Trade2SearchParams,
} from "./url.js";

export type UpgradeSlot =
  | "ring"
  | "belt"
  | "boots"
  | "gloves"
  | "helmet"
  | "body_armour"
  | "amulet"
  | "shield"
  | "buckler"
  | "focus"
  | "quiver"
  | "jewel"
  | "bow"
  | "crossbow"
  | "wand"
  | "staff"
  | "quarterstaff"
  | "sceptre"
  | "spear"
  | "dagger"
  | "claw"
  | "flail"
  | "one_hand_sword"
  | "two_hand_sword"
  | "one_hand_axe"
  | "two_hand_axe"
  | "one_hand_mace"
  | "two_hand_mace"
  | "trap"
  | "talisman";
export type Element = "fire" | "cold" | "lightning";
export type DefenceProfile = DefenceOverride;

/** Gear-derived numbers for one item (candidate or currently equipped). Missing fields count as 0. */
export interface ItemStats {
  fire_res?: number;
  cold_res?: number;
  light_res?: number;
  chaos_res?: number;
  str?: number;
  dex?: number;
  int?: number;
  life?: number;
  es?: number;
  evasion?: number;
  armour?: number;
  block?: number;
  spirit?: number;
  charm_slots?: number;
  flat_phys?: number;
  flat_cold?: number;
  flat_light?: number;
  flat_fire?: number;
  inc_cold_pct?: number;
  attack_speed_pct?: number;
  cast_speed_pct?: number;
  spell_dmg_pct?: number;
  crit_chance_pct?: number;
  crit_bonus_pct?: number;
  plus_skill_levels?: number;
  ailment_magnitude_pct?: number;
  rarity?: number;
  move_speed?: number;
}

export interface DamageProfile {
  base_phys?: number;
  base_cold?: number;
  base_light?: number;
  base_fire?: number;
  extra_cold_pct?: number;
  extra_ele_pct?: number;
  inc_generic_pct?: number;
  inc_cold_pct?: number;
  cold_pen_mult?: number;
  inc_as_pct?: number;
}

export interface PobCandidateVerification {
  passed: boolean;
  dps_delta_pct?: number;
  projected_dps?: number;
  regressions?: string[];
}

export type UpgradeVerificationStatus =
  | "pob_verified"
  | "pob_failed_invariants"
  | "unverified_heuristic";

export interface UpgradeCharacter {
  level?: number;
  resists?: { fire?: number; cold?: number; lightning?: number; chaos?: number };
  /** Optional max elemental resistances (default 75% each) used for PoE2 1.0 +30% Exposure overcap checks. */
  max_resists?: { fire?: number; cold?: number; lightning?: number };
  resist_overcap?: { fire?: number; cold?: number; lightning?: number; chaos?: number };
  poe_ninja_source?: boolean;
  attributes?: { str?: number; dex?: number; int?: number };
  min_attributes?: { str?: number; dex?: number; int?: number };
  spirit?: { total: number; used: number };
  swappable_rune_sockets?: number;
  swappable_weapon_sockets?: number;
  ignored_resists?: string[];
  is_ci?: boolean;
  defence_profile?: DefenceProfile;
  /** Allocated passive notable names, used for tree-dependent item constraints (e.g. "Subterfuge Mask" requires an ES helmet). */
  notables?: string[];
  baseline_dps?: number;
  skill?: string;
  damage_profile?: DamageProfile;
  /** Optional pre-swap net Life sustain/sec (leech + regen - cost); flags candidates that introduce self-drain. */
  net_life_sustain_per_sec?: number;
  /** Optional pre-swap net Mana sustain/sec (leech + regen - cost); flags candidates that introduce self-drain. */
  net_mana_sustain_per_sec?: number;
  /** Optional pre-computed PoB2 LuaJIT verification results keyed by candidate listing id or item name. */
  pob_verification?: Record<string, PobCandidateVerification>;
}

export interface UpgradePreferences {
  exclude_flat_elements?: string[];
  preserve_charm_slots?: boolean;
  min_chaos_res?: number;
  min_life?: number;
  min_armour?: number;
  min_evasion?: number;
  min_es?: number;
  min_base_level?: number;
  min_rarity?: number;
  min_move_speed?: number;
  want_attributes?: Array<"str" | "dex" | "int">;
  min_attribute_bonus?: number;
  /** Explicit upper cap on item required level (overrides character.level when set). */
  max_req_level?: number;
  /** Case-insensitive base type names to exclude from candidates. */
  exclude_bases?: string[];
  /** Mod line patterns to exclude (`#` wildcard matches `\d+(?:\.\d+)?`, case-insensitive). */
  exclude_mods?: string[];
  /** When true, reject candidates that carry any detected off-archetype dead mod. */
  zero_dead_mods?: boolean;
  /** When true, execute a second pass sorted by slot-appropriate public power under the same max_price. Defaults to false. */
  dual_pass?: boolean;
  /** When true, hard-reject candidates whose constraint check returns BREAKS_CONSTRAINTS. */
  strict_constraints?: boolean;
  max_results?: number;
  dry_run?: boolean;
}

export interface SlotConstraints {
  slot: UpgradeSlot;
  max_req_level: number;
  min_res: { fire: number; cold: number; lightning: number; chaos: number };
  min_attributes: { str: number; dex: number; int: number };
  min_spirit: number;
  str_req_max: 0 | null;
  min_charm_slots: number | null;
  excluded_flat_elements: string[];
  min_life: number;
  min_armour: number;
  min_es: number;
  min_evasion: number;
  min_base_level: number;
  min_rarity: number;
  min_move_speed: number;
  notes: string[];
}

export interface SlotConstraintFloors {
  fire_res?: number;
  cold_res?: number;
  light_res?: number;
  chaos_res?: number;
  str?: number;
  dex?: number;
  int?: number;
  spirit?: number;
}

export interface CapViolation {
  stat: string;
  required: number;
  actual: number;
  deficit: number;
}

export interface CandidateConstraintCheck {
  passes_all_caps: boolean;
  cap_violations: CapViolation[];
  rune_recovery_suggestions: string[];
  rune_recoverable?: boolean;
}

export interface UpgradeSearchOptions extends Trade2SearchOptions {
  /** Optional post-swap floor constraints attached to each ranked candidate with rune recovery analysis. */
  slot_constraints?: SlotConstraintFloors;
  /** Optional PoB2 build code/XML used to verify shortlisted candidates in LuaJIT via runWhatIf. */
  pob_build?: string;
  /** Optional PoB2 slot name override (e.g. "Ring 2", "Weapon 1 Swap") when running LuaJIT verification. */
  pob_slot?: string;
  /** Optional env override passed to runWhatIf (e.g. POB_ENGINE_URL). */
  env?: Record<string, string | undefined>;
  /** Optional fetch implementation for HTTP PoB engine calls (separate from Trade2 fetchImpl). */
  pobFetchImpl?: typeof fetch;
}

export interface UpgradeSearchParams {
  slot: UpgradeSlot;
  league?: string;
  budget_div: number;
  character?: UpgradeCharacter;
  current_item?: string | ItemStats;
  /** Base type of the equipped item (used when current_item is structured stats). */
  base_type?: string;
  /** Restricts candidates to one defence profile; "any" disables the restriction. Defaults to the current item's base. */
  defence_profile?: DefenceOverride;
  /** Optional per-slot floor constraints for ranking penalties and rune-recovery annotations. */
  slot_constraints?: SlotConstraintFloors;
  /** Optional PoB2 build code or XML; when an engine is available, top candidates are verified in LuaJIT. */
  pob_build?: string;
  /** Optional PoB2 slot name override (e.g. "Ring 2", "Weapon 1 Swap") for LuaJIT verification. */
  pob_slot?: string;
  /** Queue priority lane for live Trade2 calls (defaults to "P0" for single-slot interactive lookups). */
  priority?: Trade2SearchOptions["priority"];
  /** Max ms to block on rate-limit cooldowns before returning a rate_limited error. */
  maxWaitMs?: number;
  /** Alias for maxWaitMs (matches Trade2LiveSearchParams.max_wait_ms). */
  max_wait_ms?: number;
  preferences?: UpgradePreferences;
}

export interface UpgradeCandidate {
  name: string;
  baseType: string;
  price: string | null;
  seller: string | null;
  dps_delta_pct: number | null;
  projected_dps: number | null;
  dps_calculation?: "heuristic_cold_attack_estimate" | "pob_luajit";
  verification_status: UpgradeVerificationStatus;
  /** Populated when a candidate fails Exposure overcap, self-drain, or PoB2 LuaJIT invariants. */
  verification_issues?: string[];
  stats: ItemStats;
  direct_url: string;
  base_defence: BaseDefence | null;
  defence_profile: ItemDefenceProfile | null;
  /** Set when this base's defence type differs from the current item's. */
  defence_warning: string | null;
  /** Set when this base is low-tier for an endgame character (level >= 80). */
  tier_warning: string | null;
  /**
   * Deterministic constraint-ledger check (resist/attribute/Spirit headroom & rune compensation)
   * and/or optional slot_constraints floor evaluation.
   */
  constraint_check?: Partial<SwapConstraintEvaluation> & Partial<CandidateConstraintCheck>;
  /** Off-archetype mod lines detected against character.damage_profile / defence_profile / CI. */
  dead_mods?: string[];
  /** Which discovery pass(es) returned this listing. */
  found_by_pass?: "price_asc" | "power_desc" | "both";
}

export interface UpgradeSearchResult {
  slot: UpgradeSlot;
  league: string;
  constraints: SlotConstraints;
  query: Record<string, unknown>;
  trade_url: string;
  executed: boolean;
  passes_executed?: 1 | 2;
  total: number;
  dps_calculation?: "heuristic_cold_attack_estimate";
  candidates: UpgradeCandidate[];
  rejected: Array<{ name: string; reasons: string[] }>;
  warnings: string[];
  defence: {
    /** Profile candidates were restricted to (null = unrestricted). */
    applied_profile: ItemDefenceProfile | null;
    applied_from: "override" | "current_item" | "notable" | "character" | "none";
    current_base: string | null;
    current_profile: ItemDefenceProfile | null;
  };
}

const SLOT_CATEGORY: Record<UpgradeSlot, string> = {
  ring: "accessory.ring",
  belt: "accessory.belt",
  amulet: "accessory.amulet",
  boots: "armour.boots",
  gloves: "armour.gloves",
  helmet: "armour.helmet",
  body_armour: "armour.chest",
  shield: "armour.shield",
  buckler: "armour.buckler",
  focus: "armour.focus",
  quiver: "armour.quiver",
  jewel: "jewel",
  bow: "weapon.bow",
  crossbow: "weapon.crossbow",
  wand: "weapon.wand",
  staff: "weapon.staff",
  quarterstaff: "weapon.warstaff",
  sceptre: "weapon.sceptre",
  spear: "weapon.spear",
  dagger: "weapon.dagger",
  claw: "weapon.claw",
  flail: "weapon.flail",
  one_hand_sword: "weapon.onesword",
  two_hand_sword: "weapon.twosword",
  one_hand_axe: "weapon.oneaxe",
  two_hand_axe: "weapon.twoaxe",
  one_hand_mace: "weapon.onemace",
  two_hand_mace: "weapon.twomace",
  trap: "weapon.trap",
  talisman: "weapon.talisman",
};

const ELEMENTS: Element[] = ["fire", "cold", "lightning"];
/** Slots whose bases carry armour, evasion or energy shield (defence type matters). */
const DEFENCE_SLOTS = new Set<UpgradeSlot>(["gloves", "boots", "helmet", "body_armour", "shield", "buckler", "focus"]);
/** Armour slots that span multiple defence archetypes (focus is ES-only, buckler is Evasion-only). */
const MULTI_DEFENCE_SLOTS = new Set<UpgradeSlot>(["gloves", "boots", "helmet", "body_armour", "shield"]);
const RES_KEY = { fire: "fire_res", cold: "cold_res", lightning: "light_res" } as const;
const RES_CAP = 75;
// poe.ninja omits campaign resist bonuses (+10% to each elemental res in PoE2 1.0).
const POE_NINJA_CAMPAIGN_RES = 10;
const PSEUDO_RES = {
  fire: "pseudo.pseudo_total_fire_resistance",
  cold: "pseudo.pseudo_total_cold_resistance",
  lightning: "pseudo.pseudo_total_lightning_resistance",
  chaos: "pseudo.pseudo_total_chaos_resistance",
} as const;
const PSEUDO_ATTR = {
  str: "pseudo.pseudo_total_strength",
  dex: "pseudo.pseudo_total_dexterity",
  int: "pseudo.pseudo_total_intelligence",
} as const;
const PSEUDO_LIFE = "pseudo.pseudo_total_life";
const RARITY_STAT = "explicit.stat_3917489142";
const PSEUDO_MOVE_SPEED = "pseudo.pseudo_increased_movement_speed";
const SPIRIT_STAT = "explicit.stat_3981240776";
/** Flat-damage stat ids per element: global weapon-style and "to Attacks" variants. */
const FLAT_ELEMENT_STATS: Record<string, string[]> = {
  fire: ["explicit.stat_709508406", "explicit.stat_1573130764"],
  cold: ["explicit.stat_1037193709", "explicit.stat_4067062424"],
  lightning: ["explicit.stat_3336890334", "explicit.stat_1754445556"],
};

const num = (n: number | undefined): number => (Number.isFinite(n) ? (n as number) : 0);
const round1 = (n: number): number => Math.round(n * 10) / 10;

const UNCOUNTED_MOD_PREFIXES = [
  "Bonded:",
  "Minions ",
  "Allies ",
  "Companions ",
  "Totems ",
  "Raised Zombies ",
  "Enemies ",
] as const;

/** Sums numeric tooltip mod lines into ItemStats. shortcut: regex-per-stat, only the stats this tool constrains; upgrade to the tier-aware mod parser if more stats are needed. */
export function sumModLines(lines: readonly string[]): ItemStats {
  const s: Required<ItemStats> = {
    fire_res: 0, cold_res: 0, light_res: 0, chaos_res: 0, str: 0, dex: 0, int: 0, life: 0, es: 0, evasion: 0,
    armour: 0, block: 0, spirit: 0, charm_slots: 0, flat_phys: 0, flat_cold: 0, flat_light: 0, flat_fire: 0,
    inc_cold_pct: 0, attack_speed_pct: 0, cast_speed_pct: 0, spell_dmg_pct: 0, crit_chance_pct: 0, crit_bonus_pct: 0,
    plus_skill_levels: 0, ailment_magnitude_pct: 0, rarity: 0, move_speed: 0,
  };
  for (const raw of lines) {
    const line = raw.replace(/\(.*?\)/g, " ").replace(/\[(?:[^\]|]*\|)?([^\]]*)\]/g, "$1");
    const trimmed = line.trim();
    const trimmedLower = trimmed.toLowerCase();
    if (UNCOUNTED_MOD_PREFIXES.some((prefix) => trimmedLower.startsWith(prefix.toLowerCase()))) continue;
    const first = Number(line.match(/-?\d+(?:\.\d+)?/)?.[0] ?? NaN);
    if (!Number.isFinite(first)) continue;
    const range = line.match(/Adds (\d+(?:\.\d+)?) to (\d+(?:\.\d+)?) (Physical|Cold|Lightning|Fire)/i);
    if (range) {
      const key = `flat_${range[3]!.toLowerCase() === "lightning" ? "light" : range[3]!.toLowerCase()}` as keyof ItemStats;
      s[key] += (Number(range[1]) + Number(range[2])) / 2;
      continue;
    }
    const resMatch = trimmed.match(/(\+\d+(?:\.\d+)?|^-\d+(?:\.\d+)?)%\s+to\s+(.+?)\s+Resistances?\b/i);
    if (resMatch) {
      const resVal = Number(resMatch[1]);
      if (Number.isFinite(resVal)) {
        const what = resMatch[2]!.toLowerCase();
        if (/\ball elemental\b/.test(what)) {
          s.fire_res += resVal;
          s.cold_res += resVal;
          s.light_res += resVal;
        } else {
          if (/\bfire\b/.test(what)) s.fire_res += resVal;
          if (/\bcold\b/.test(what)) s.cold_res += resVal;
          if (/\blightning\b/.test(what)) s.light_res += resVal;
          if (/\bchaos\b/.test(what)) s.chaos_res += resVal;
        }
      }
      continue;
    }
    if (/to all Attributes/i.test(line)) {
      s.str += first;
      s.dex += first;
      s.int += first;
      continue;
    }
    if (/\bto\b/i.test(line) && /\b(?:Strength|Dexterity|Intelligence)\b/i.test(line)) {
      if (/\bstrength\b/i.test(line)) s.str += first;
      if (/\bdexterity\b/i.test(line)) s.dex += first;
      if (/\bintelligence\b/i.test(line)) s.int += first;
      continue;
    }
    if (/to maximum Life/i.test(line)) s.life += first;
    else if (/to maximum Energy Shield/i.test(line)) s.es += first;
    else if (/to Armour\b/i.test(line) && !/increased|reduced|break|shred/i.test(line)) s.armour += first;
    else if (/to Block Chance|increased Block Chance/i.test(line)) s.block += first;
    else if (/to Spirit/i.test(line)) s.spirit += first;
    else if (/Charm Slots?/i.test(line)) s.charm_slots += first;
    else if (/increased Cold Damage/i.test(line)) s.inc_cold_pct += first;
    else if (/increased Spell Damage/i.test(line)) s.spell_dmg_pct += first;
    else if (/increased Attack Speed/i.test(line)) s.attack_speed_pct += first;
    else if (/increased Cast Speed/i.test(line)) s.cast_speed_pct += first;
    else if (/to Critical Hit Chance|increased Critical Hit Chance/i.test(line)) s.crit_chance_pct += first;
    else if (/to Critical Damage Bonus|increased Critical Damage Bonus/i.test(line)) s.crit_bonus_pct += first;
    else if (/to Level of all .*Skills|to Level of all Skill Gems/i.test(line)) s.plus_skill_levels += first;
    else if (/increased Magnitude of (?:Damaging )?Ailments|increased (?:Bleed|Ignite|Poison) Magnitude/i.test(line)) s.ailment_magnitude_pct += first;
    else if (/increased Rarity of Items found/i.test(line)) s.rarity += first;
    else if (/increased Movement Speed/i.test(line)) s.move_speed += first;
    else if (/reduced Movement Speed/i.test(line)) s.move_speed -= first;
  }
  return s;
}

/** Normalizes `current_item` (raw Ctrl+C text or structured stats) into ItemStats. */
export function resolveCurrentItem(current?: string | ItemStats): ItemStats {
  if (!current) return {};
  if (typeof current !== "string") return current;
  const p = parsePoe2Item(current);
  const stats = sumModLines([
    ...p.implicits,
    ...(p.enchants ?? []),
    ...(p.runes ?? []),
    ...p.explicits,
    ...(p.craftedMods ?? []),
    ...(p.fracturedMods ?? []),
    ...p.desecrated,
  ]);
  const headerEs = num(p.defences?.energyShield);
  stats.es = headerEs > 0 ? headerEs : num(stats.es);
  stats.evasion = num(p.defences?.evasion);
  const headerArmour = num(p.defences?.armour);
  if (headerArmour > 0) stats.armour = headerArmour;
  const blockLine = current.match(/^Block Chance:\s*(\d+(?:\.\d+)?)%?/im);
  if (blockLine) stats.block = Number(blockLine[1]);
  return stats;
}

/** Stats of a live Trade2 listing. item.es / item.evasion / item.armour already include local explicit defences. */
export function candidateStats(item: Trade2SearchItem): ItemStats {
  const s = sumModLines([
    ...item.implicits,
    ...(item.enchantMods ?? []),
    ...(item.runeMods ?? []),
    ...item.explicitMods,
    ...(item.craftedMods ?? []),
    ...item.fracturedMods,
    ...item.desecratedMods,
  ]);
  const itemEs = num(item.es ?? undefined);
  s.es = itemEs > 0 ? itemEs : num(s.es);
  s.evasion = num(item.evasion ?? undefined);
  const itemArmour = num(item.armour ?? undefined);
  if (itemArmour > 0) s.armour = itemArmour;
  if (item.spirit) s.spirit = item.spirit;
  return s;
}

/** Effective resist the build actually has (includes overcap; poe.ninja exports omit campaign bonuses). */
function effectiveRes(c: UpgradeCharacter, el: Element | "chaos"): number {
  const base = num(c.resists?.[el]);
  const overcap = Math.max(0, num(c.resist_overcap?.[el]));
  return base + overcap + (el !== "chaos" && c.poe_ninja_source ? POE_NINJA_CAMPAIGN_RES : 0);
}

function buildLedgerFromCharacter(
  character: UpgradeCharacter,
  prefs: UpgradePreferences,
): BuildConstraintLedger | null {
  const hasResists = Boolean(character.resists);
  const hasAttrs = Boolean(character.min_attributes && character.attributes);
  const hasSpirit = Boolean(character.spirit);
  if (!hasResists && !hasAttrs && !hasSpirit) return null;

  const isCi = Boolean(character.is_ci) || num(character.resists?.chaos) >= 100;
  const ignoredSet = new Set<ResistElement>();
  if (isCi) ignoredSet.add("chaos");
  for (const raw of character.ignored_resists ?? []) {
    const clean = raw.trim().toLowerCase().replace(/resist$/, "");
    if (clean === "fire" || clean === "cold" || clean === "lightning" || clean === "chaos") {
      ignoredSet.add(clean);
    }
  }

  const chaosTarget = prefs.min_chaos_res;
  return {
    resistCap: RES_CAP,
    isCi,
    ignoredResists: [...ignoredSet],
    resistHeadroom: {
      fire: effectiveRes(character, "fire") - RES_CAP,
      cold: effectiveRes(character, "cold") - RES_CAP,
      lightning: effectiveRes(character, "lightning") - RES_CAP,
      chaos:
        chaosTarget !== undefined
          ? effectiveRes(character, "chaos") - chaosTarget
          : effectiveRes(character, "chaos") - RES_CAP,
    },
    attributeHeadroom: {
      str:
        character.min_attributes?.str !== undefined
          ? num(character.attributes?.str) - character.min_attributes.str
          : 0,
      dex:
        character.min_attributes?.dex !== undefined
          ? num(character.attributes?.dex) - character.min_attributes.dex
          : 0,
      int:
        character.min_attributes?.int !== undefined
          ? num(character.attributes?.int) - character.min_attributes.int
          : 0,
    },
    spiritHeadroom: character.spirit ? character.spirit.total - character.spirit.used : 0,
    swappableRuneSockets: Math.max(0, character.swappable_rune_sockets ?? 0),
    ...(character.swappable_weapon_sockets !== undefined
      ? { swappableWeaponSockets: Math.max(0, character.swappable_weapon_sockets) }
      : {}),
    trackedStats: {
      fireRes: character.resists?.fire !== undefined,
      coldRes: character.resists?.cold !== undefined,
      lightningRes: character.resists?.lightning !== undefined,
      chaosRes: chaosTarget !== undefined && character.resists?.chaos !== undefined,
      str: character.min_attributes?.str !== undefined && character.attributes?.str !== undefined,
      dex: character.min_attributes?.dex !== undefined && character.attributes?.dex !== undefined,
      int: character.min_attributes?.int !== undefined && character.attributes?.int !== undefined,
      spirit: Boolean(character.spirit),
    },
  };
}

function itemStatsToModLines(s: ItemStats): string[] {
  return footprintToModLines({
    fireRes: s.fire_res,
    coldRes: s.cold_res,
    lightningRes: s.light_res,
    chaosRes: s.chaos_res,
    str: s.str,
    dex: s.dex,
    int: s.int,
    spirit: s.spirit,
  });
}

const CONSTRAINT_COVERED_REASON_RE = /^(?:fire|cold|lightning|chaos) resist |^(?:str|dex|int) \d+ < required |^spirit \d+ < required /i;

const ATTACK_WEAPON_SLOTS = new Set<UpgradeSlot>([
  "bow",
  "crossbow",
  "spear",
  "dagger",
  "claw",
  "flail",
  "one_hand_sword",
  "two_hand_sword",
  "one_hand_axe",
  "two_hand_axe",
  "one_hand_mace",
  "two_hand_mace",
  "quarterstaff",
  "talisman",
]);

function compileExcludeModPatterns(patterns?: string[]): Array<{ pattern: string; re: RegExp }> {
  const out: Array<{ pattern: string; re: RegExp }> = [];
  for (const raw of patterns ?? []) {
    const pattern = raw.trim();
    if (!pattern) continue;
    const escaped = pattern.replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/#/g, "\\d+(?:\\.\\d+)?");
    out.push({ pattern, re: new RegExp(escaped, "i") });
  }
  return out;
}

function detectDeadMods(
  candidateLines: readonly string[],
  character: UpgradeCharacter,
  defenceProfile: ItemDefenceProfile | null,
): string[] {
  const isCi = Boolean(character.is_ci) || num(character.resists?.chaos) >= 100;
  const hasAttackDamageProfile = Boolean(character.damage_profile);
  const effectiveDef =
    defenceProfile ?? (character.defence_profile && character.defence_profile !== "any" ? character.defence_profile : null);
  const dead: string[] = [];
  const seen = new Set<string>();

  for (const rawLine of candidateLines) {
    const trimmed = rawLine.trim();
    if (!trimmed) continue;
    const cleaned = trimmed.replace(/\(.*?\)/g, " ").replace(/\[(?:[^\]|]*\|)?([^\]]*)\]/g, "$1").replace(/\s+/g, " ").trim();
    if (!cleaned) continue;
    const lower = cleaned.toLowerCase();
    if (UNCOUNTED_MOD_PREFIXES.some((prefix) => lower.startsWith(prefix.toLowerCase()))) continue;

    let isDead = false;
    if (isCi) {
      if (
        /\b(?:to|increased)\s+maximum\s+Life\b/i.test(cleaned) ||
        /\bLife\s+Regeneration\s+per\s+second\b|\bRegenerate\b.*\bLife\s+per\s+second\b/i.test(cleaned) ||
        /\bGain\b.*\bLife\s+per\s+(?:enemy\s+killed|Enemy\s+Hit)\b/i.test(cleaned) ||
        /\bLeeched\s+as\s+Life\b|\bRecover\b.*\bmaximum\s+Life\b/i.test(cleaned) ||
        /\bLife\s+Recovery\s+from\s+Flasks\b/i.test(cleaned) ||
        /\+\d+(?:\.\d+)?%\s+to\s+Chaos\s+Resistance\b/i.test(cleaned)
      ) {
        isDead = true;
      }
    }

    if (!isDead && effectiveDef && effectiveDef !== "armour_evasion_es") {
      const isDirectDefMod =
        /^[+-]?\d+(?:\.\d+)?%?\s+(?:to|increased)\s+(?:maximum\s+)?(?:Armour|Evasion|Energy Shield)\b/i.test(cleaned) &&
        !/\b(?:Recharge|Recovery|from Equipped Focus|also applies|Deflection)\b/i.test(cleaned);
      if (isDirectDefMod) {
        const mentionsArmour = /\barmour\b/i.test(cleaned);
        const mentionsEv = /\bevasion\b/i.test(cleaned);
        const mentionsEs = /\benergy\s+shield\b/i.test(cleaned);
        const wantsArmour = effectiveDef === "armour" || effectiveDef === "armour_evasion" || effectiveDef === "armour_es";
        const wantsEv = effectiveDef === "evasion" || effectiveDef === "armour_evasion" || effectiveDef === "evasion_es";
        const wantsEs = effectiveDef === "es" || effectiveDef === "armour_es" || effectiveDef === "evasion_es";
        if (
          (mentionsArmour && !wantsArmour && !((mentionsEv && wantsEv) || (mentionsEs && wantsEs))) ||
          (mentionsEv && !wantsEv && !((mentionsArmour && wantsArmour) || (mentionsEs && wantsEs))) ||
          (mentionsEs && !wantsEs && !((mentionsArmour && wantsArmour) || (mentionsEv && wantsEv)))
        ) {
          isDead = true;
        }
      }
    }

    if (!isDead && hasAttackDamageProfile) {
      if (
        /\b(?:increased|more)\s+Spell\s+Damage\b/i.test(cleaned) ||
        /\bincreased\s+Cast\s+Speed\b/i.test(cleaned) ||
        /\bto\s+Level\s+of\s+all\s+Spell\s+Skills\b/i.test(cleaned) ||
        /\bCritical\s+Spell\s+Damage\s+Bonus\b|\bCritical\s+Hit\s+Chance\s+for\s+Spells\b/i.test(cleaned) ||
        /\bTriggered\s+Spells\s+deal\b/i.test(cleaned)
      ) {
        isDead = true;
      }
    }

    if (isDead && !seen.has(trimmed)) {
      seen.add(trimmed);
      dead.push(trimmed);
    }
  }
  return dead;
}

function selectPowerSortForSlot(
  slot: UpgradeSlot,
  defenceProfile: ItemDefenceProfile | null,
  hasWeightedStats: boolean,
): NonNullable<Trade2SearchParams["sort"]> {
  if (ATTACK_WEAPON_SLOTS.has(slot)) return "pdps_desc";
  if (DEFENCE_SLOTS.has(slot)) {
    if (slot === "focus") return "es_desc";
    if (slot === "buckler") return "evasion_desc";
    if (defenceProfile === "es" || defenceProfile === "evasion_es" || defenceProfile === "armour_es") return "es_desc";
    if (defenceProfile === "evasion" || defenceProfile === "armour_evasion") return "evasion_desc";
    if (defenceProfile === "armour") return "armour_desc";
    return "es_desc";
  }
  return hasWeightedStats ? "weight_desc" : "dps_desc";
}

/** Deterministic per-slot hard constraints for a swap that must not break the character. */
export function computeSlotConstraints(
  character: UpgradeCharacter,
  currentItem: ItemStats,
  slot: UpgradeSlot,
  prefs: UpgradePreferences = {},
): SlotConstraints {
  const notes: string[] = [];
  const level = character.level ?? 85;
  const maxReqLevel =
    prefs.max_req_level !== undefined && Number.isFinite(prefs.max_req_level)
      ? Math.max(0, prefs.max_req_level)
      : level;
  if (prefs.max_req_level !== undefined && Number.isFinite(prefs.max_req_level) && maxReqLevel !== level) {
    notes.push(`Explicit max_req_level cap applied: <= ${maxReqLevel}`);
  }
  const res = {} as SlotConstraints["min_res"];
  for (const el of ELEMENTS) {
    const eff = effectiveRes(character, el);
    res[el] = Math.max(0, RES_CAP - (eff - num(currentItem[RES_KEY[el]])));
  }
  const chaosTarget = prefs.min_chaos_res;
  res.chaos =
    chaosTarget === undefined
      ? 0
      : Math.max(0, chaosTarget - (effectiveRes(character, "chaos") - num(currentItem.chaos_res)));
  if (character.poe_ninja_source) notes.push(`poe.ninja source: +${POE_NINJA_CAMPAIGN_RES}% added to fire/cold/lightning resist`);

  const attrs = { str: 0, dex: 0, int: 0 };
  for (const a of ["str", "dex", "int"] as const) {
    const target = character.min_attributes?.[a];
    if (target !== undefined) attrs[a] = Math.max(0, target - (num(character.attributes?.[a]) - num(currentItem[a])));
    if (prefs.want_attributes?.includes(a) && prefs.min_attribute_bonus !== undefined) {
      attrs[a] = Math.max(attrs[a], prefs.min_attribute_bonus);
    }
  }

  const minSpirit = character.spirit
    ? Math.max(0, character.spirit.used - (character.spirit.total - num(currentItem.spirit)))
    : 0;

  const dp = character.defence_profile;
  const hasStr = num(character.attributes?.str) > 0;
  const strZero = !hasStr && (dp === "evasion" || dp === "evasion_es" || dp === "es");
  if (strZero) notes.push("defence_profile excludes Strength requirements (req str max 0)");

  const preserveCharms = (prefs.preserve_charm_slots ?? slot === "belt") && slot === "belt";
  const charms = preserveCharms ? num(currentItem.charm_slots) : null;
  if (charms) notes.push(`Belt must keep >= ${charms} charm slot(s)`);

  const minBaseLevel =
    prefs.min_base_level !== undefined
      ? Math.max(0, prefs.min_base_level)
      : level >= 90 && MULTI_DEFENCE_SLOTS.has(slot)
        ? ENDGAME_ARMOUR_BASE_LEVEL
        : 0;
  if (minBaseLevel > 0 && prefs.min_base_level === undefined) {
    notes.push(`Lv ${level} endgame ${slot} search enforces base req level >= ${minBaseLevel} (pass preferences.min_base_level: 0 to allow lower tiers)`);
  }

  return {
    slot,
    max_req_level: maxReqLevel,
    min_res: res,
    min_attributes: attrs,
    min_spirit: minSpirit,
    str_req_max: strZero ? 0 : null,
    min_charm_slots: charms,
    excluded_flat_elements: (prefs.exclude_flat_elements ?? []).map((e) => e.toLowerCase()),
    min_life: num(prefs.min_life),
    min_armour: num(prefs.min_armour),
    min_es: num(prefs.min_es),
    min_evasion: num(prefs.min_evasion),
    min_base_level: minBaseLevel,
    min_rarity: num(prefs.min_rarity),
    min_move_speed: num(prefs.min_move_speed),
    notes,
  };
}

/**
 * Heuristic cold attack estimate (`heuristic_cold_attack_estimate`, NOT exact PoB DPS):
 * Ice Shot style 80% phys->cold conversion, gain-as-extra, % increased cold, cold penetration, attack speed.
 * The profile already includes `current`; the swap removes its contribution and adds `candidate`'s.
 */
export function simulateDps(
  profile: DamageProfile,
  current: ItemStats,
  candidate: ItemStats,
  baselineDps?: number,
): {
  baseline: number;
  projected: number;
  delta_pct: number;
  projected_dps: number | null;
  calculation: "heuristic_cold_attack_estimate";
} {
  const calc = (it: ItemStats, base: DamageProfile): number => {
    const phys = num(base.base_phys) + num(it.flat_phys);
    const converted = phys * 0.8;
    const extraEle = (phys * num(base.extra_ele_pct)) / 100 / 3;
    const cold = num(base.base_cold) + num(it.flat_cold) + converted + (phys * num(base.extra_cold_pct)) / 100 + extraEle;
    const light = num(base.base_light) + num(it.flat_light) + extraEle;
    const fire = num(base.base_fire) + num(it.flat_fire) + extraEle;
    const generic = 1 + num(base.inc_generic_pct) / 100;
    const coldMult = (1 + (num(base.inc_cold_pct) + num(it.inc_cold_pct)) / 100) * (base.cold_pen_mult ?? 1);
    const speed = 1 + (num(base.inc_as_pct) + num(it.attack_speed_pct)) / 100;
    return (phys * 0.2 + cold * coldMult + light + fire) * generic * speed;
  };
  // Remove the equipped item's flat/inc contributions from the profile, then evaluate each item on that stripped base.
  const stripped: DamageProfile = {
    ...profile,
    base_phys: num(profile.base_phys) - num(current.flat_phys),
    base_cold: num(profile.base_cold) - num(current.flat_cold),
    base_light: num(profile.base_light) - num(current.flat_light),
    base_fire: num(profile.base_fire) - num(current.flat_fire),
    inc_cold_pct: num(profile.inc_cold_pct) - num(current.inc_cold_pct),
    inc_as_pct: num(profile.inc_as_pct) - num(current.attack_speed_pct),
  };
  const baseline = calc(current, stripped);
  const projected = calc(candidate, stripped);
  const delta = baseline > 0 ? ((projected - baseline) / baseline) * 100 : 0;
  return {
    baseline,
    projected,
    delta_pct: round1(delta),
    projected_dps: baselineDps !== undefined ? Math.round(baselineDps * (1 + delta / 100)) : null,
    calculation: "heuristic_cold_attack_estimate",
  };
}

const RUNE_RECOVERY_RULES: ReadonlyArray<{
  stat: keyof SlotConstraintFloors;
  maxDeficit: number;
  suggestion: string;
}> = [
  { stat: "chaos_res", maxDeficit: 13, suggestion: "1x Soul Core of Tacati (+13% Chaos Res)" },
  { stat: "fire_res", maxDeficit: 14, suggestion: "1x Desert Rune (+14% Fire Res)" },
  { stat: "cold_res", maxDeficit: 14, suggestion: "1x Glacial Rune (+14% Cold Res)" },
  { stat: "light_res", maxDeficit: 14, suggestion: "1x Storm Rune (+14% Lightning Res)" },
];

const FLOOR_STATS: ReadonlyArray<keyof SlotConstraintFloors> = [
  "fire_res",
  "cold_res",
  "light_res",
  "chaos_res",
  "str",
  "dex",
  "int",
  "spirit",
];

/**
 * Checks a candidate item's stats against optional SlotConstraintFloors and identifies
 * violations recoverable with verified PoE 2 1.0 runes/soul cores.
 */
export function evaluateCandidateConstraints(
  stats: ItemStats,
  floors: SlotConstraintFloors = {},
): CandidateConstraintCheck {
  const cap_violations: CapViolation[] = [];
  const rune_recovery_suggestions: string[] = [];
  let recoverableCount = 0;

  for (const stat of FLOOR_STATS) {
    const required = floors[stat];
    if (required === undefined || !Number.isFinite(required) || required <= 0) continue;
    const actual = num(stats[stat]);
    if (actual < required) {
      const deficit = round1(required - actual);
      cap_violations.push({ stat, required, actual, deficit });
      const rule = RUNE_RECOVERY_RULES.find((r) => r.stat === stat && deficit <= r.maxDeficit);
      if (rule) {
        rune_recovery_suggestions.push(rule.suggestion);
        recoverableCount += 1;
      }
    }
  }

  const passes_all_caps = cap_violations.length === 0;
  return {
    passes_all_caps,
    cap_violations,
    rune_recovery_suggestions,
    ...(passes_all_caps ? {} : { rune_recoverable: recoverableCount === cap_violations.length }),
  };
}

const MAX_POB_VERIFY = 5;

const SELF_DRAIN_MOD_RE =
  /\b(?:no\s+life\s+regeneration|no\s+mana\s+recovery|no\s+mana\s+regeneration|cannot\s+regenerate\s+(?:life|mana)|skills\s+cost\s+life\s+instead\s+of\s+mana)\b/i;

function verificationTierOffset(status: UpgradeVerificationStatus): number {
  if (status === "pob_verified") return 100_000;
  if (status === "pob_failed_invariants") return -100_000;
  return 0;
}

function pobSlotNameForUpgradeSlot(slot: UpgradeSlot): string {
  switch (slot) {
    case "ring": return "Ring 1";
    case "amulet": return "Amulet";
    case "belt": return "Belt";
    case "boots": return "Boots";
    case "gloves": return "Gloves";
    case "helmet": return "Helmet";
    case "body_armour": return "Body Armour";
    case "shield":
    case "buckler":
    case "focus":
    case "quiver":
      return "Weapon 2";
    default:
      return "Weapon 1";
  }
}

function detectHeuristicInvariantIssues(
  character: UpgradeCharacter,
  currentItem: ItemStats,
  candidate: ItemStats,
  candidateLines: readonly string[],
  constraintCheck?: SwapConstraintEvaluation,
): string[] {
  const issues: string[] = [];

  if (character.resists) {
    const ignored = new Set(
      (character.ignored_resists ?? []).map((r) => r.trim().toLowerCase().replace(/resist$/, "")),
    );
    for (const el of ELEMENTS) {
      if (ignored.has(el)) continue;
      if (character.resists[el] === undefined) continue;
      const maxRes = Math.max(RES_CAP, num(character.max_resists?.[el]) || num(character.resists[el]));
      const threshold = maxRes + POE2_EXPOSURE_PENALTY_PCT;
      const beforeUncapped = effectiveRes(character, el);
      const delta = num(candidate[RES_KEY[el]]) - num(currentItem[RES_KEY[el]]);
      const afterUncapped = beforeUncapped + delta;
      if (afterUncapped < threshold && afterUncapped < beforeUncapped) {
        const label = el[0]!.toUpperCase() + el.slice(1);
        issues.push(
          `${label} res ${afterUncapped}% uncapped breaks +${POE2_EXPOSURE_PENALTY_PCT}% Exposure overcap (< ${threshold}% for ${maxRes}% cap)`,
        );
      }
    }
  }

  for (const line of candidateLines) {
    if (SELF_DRAIN_MOD_RE.test(line)) {
      issues.push(`Potential self-drain mod: "${line.trim()}"`);
    }
  }

  const addsCostOrNoRec = candidateLines.some(
    (line) =>
      SELF_DRAIN_MOD_RE.test(line) ||
      /\bincreased\s+(?:life|mana)\s+cost\s+of\s+skills\b/i.test(line),
  );
  const restoresLifeRec = candidateLines.some((line) =>
    /\b(?:regenerat\w*\s+[\d.]+%?\s+life\s+per\s+second|life\s+regeneration|leeched\s+as\s+life|reduced\s+life\s+cost)\b/i.test(line),
  );
  const restoresManaRec = candidateLines.some((line) =>
    /\b(?:regenerat\w*\s+[\d.]+%?\s+mana\s+per\s+second|mana\s+regeneration|leeched\s+as\s+mana|reduced\s+mana\s+cost)\b/i.test(line),
  );
  if (
    character.net_life_sustain_per_sec !== undefined &&
    character.net_life_sustain_per_sec < 0 &&
    addsCostOrNoRec &&
    !restoresLifeRec
  ) {
    issues.push(
      `Net Life self-drain (${round1(character.net_life_sustain_per_sec)}/s) worsened by cost/recovery mod`,
    );
  }
  if (
    character.net_mana_sustain_per_sec !== undefined &&
    character.net_mana_sustain_per_sec < 0 &&
    addsCostOrNoRec &&
    !restoresManaRec
  ) {
    issues.push(
      `Net Mana self-drain (${round1(character.net_mana_sustain_per_sec)}/s) worsened by cost/recovery mod`,
    );
  }

  if (constraintCheck?.verdict === "BREAKS_CONSTRAINTS" && constraintCheck.warning) {
    if (!issues.includes(constraintCheck.warning)) {
      issues.push(constraintCheck.warning);
    }
  }

  return issues;
}

function constraintRankingPenalty(check: CandidateConstraintCheck): number {
  if (check.passes_all_caps) return 0;
  if (check.rune_recoverable) return -5;
  const totalDeficit = check.cap_violations.reduce((sum, v) => sum + v.deficit, 0);
  return -1000 - totalDeficit;
}

/** Recomputes post-swap totals and returns every hard-constraint violation (empty = ok). */
export function verifySwap(
  character: UpgradeCharacter,
  currentItem: ItemStats,
  candidate: ItemStats,
  constraints: SlotConstraints,
  reqLevel: number | null,
): string[] {
  const reasons: string[] = [];
  if (reqLevel !== null && reqLevel > constraints.max_req_level) {
    reasons.push(`requires level ${reqLevel} > character level ${constraints.max_req_level}`);
  }
  for (const el of [...ELEMENTS, "chaos"] as const) {
    const key = el === "chaos" ? "chaos_res" : RES_KEY[el];
    const delta = num(candidate[key]) - num(currentItem[key]);
    const need = constraints.min_res[el];
    if (num(candidate[key]) < need) {
      const after = effectiveRes(character, el) + delta;
      reasons.push(`${el} resist ${after}% after swap (item gives ${num(candidate[key])}, needs ${need})`);
    }
  }
  for (const a of ["str", "dex", "int"] as const) {
    if (num(candidate[a]) < constraints.min_attributes[a]) {
      reasons.push(`${a} ${num(candidate[a])} < required ${constraints.min_attributes[a]}`);
    }
  }
  if (num(candidate.spirit) < constraints.min_spirit) {
    reasons.push(`spirit ${num(candidate.spirit)} < required ${constraints.min_spirit} (would drop below used spirit)`);
  }
  if (constraints.min_charm_slots !== null && num(candidate.charm_slots) < constraints.min_charm_slots) {
    reasons.push(`charm slots ${num(candidate.charm_slots)} < current ${constraints.min_charm_slots}`);
  }
  for (const el of constraints.excluded_flat_elements) {
    if (num(candidate[`flat_${el === "lightning" ? "light" : el}` as keyof ItemStats]) > 0) {
      reasons.push(`has excluded flat ${el} damage`);
    }
  }
  if (num(candidate.life) < constraints.min_life) reasons.push(`life ${num(candidate.life)} < ${constraints.min_life}`);
  if (num(candidate.armour) < constraints.min_armour) reasons.push(`armour ${num(candidate.armour)} < ${constraints.min_armour}`);
  if (num(candidate.es) < constraints.min_es) reasons.push(`ES ${num(candidate.es)} < ${constraints.min_es}`);
  if (num(candidate.evasion) < constraints.min_evasion) reasons.push(`evasion ${num(candidate.evasion)} < ${constraints.min_evasion}`);
  if (num(candidate.rarity) < constraints.min_rarity) reasons.push(`rarity ${num(candidate.rarity)}% < ${constraints.min_rarity}%`);
  if (num(candidate.move_speed) < constraints.min_move_speed) reasons.push(`movement speed ${num(candidate.move_speed)}% < ${constraints.min_move_speed}%`);
  return reasons;
}

/** Trade2 search params implementing the constraints (server-side prefilter; verifySwap re-checks results). */
function buildUpgradeQuery(
  params: UpgradeSearchParams,
  c: SlotConstraints,
  defenceProfile: ItemDefenceProfile | null,
): Trade2SearchParams {
  const stats: Array<{ id: string; min: number }> = [];
  for (const el of [...ELEMENTS, "chaos"] as const) {
    if (c.min_res[el] > 0) stats.push({ id: PSEUDO_RES[el], min: c.min_res[el] });
  }
  for (const a of ["str", "dex", "int"] as const) {
    if (c.min_attributes[a] > 0) stats.push({ id: PSEUDO_ATTR[a], min: c.min_attributes[a] });
  }
  if (c.min_life > 0) stats.push({ id: PSEUDO_LIFE, min: c.min_life });
  if (c.min_spirit > 0) stats.push({ id: SPIRIT_STAT, min: c.min_spirit });
  if (c.min_rarity > 0) stats.push({ id: RARITY_STAT, min: c.min_rarity });
  if (c.min_move_speed > 0) stats.push({ id: PSEUDO_MOVE_SPEED, min: c.min_move_speed });
  const excluded = c.excluded_flat_elements.flatMap((e) => FLAT_ELEMENT_STATS[e] ?? []).map((id) => ({ id }));
  const required = defenceRequiredFilters(defenceProfile);
  const minArmour = Math.max(c.min_armour, required.min_armour ?? 0);
  const minEvasion = Math.max(c.min_evasion, required.min_evasion ?? 0);
  const minEs = Math.max(c.min_es, required.min_es ?? 0);
  return {
    league: params.league,
    category: SLOT_CATEGORY[params.slot],
    rarity: "rare",
    max_level_req: c.max_req_level,
    ...(c.str_req_max !== null ? { max_req_str: c.str_req_max } : {}),
    stats,
    ...(excluded.length ? { exclude_stats: excluded } : {}),
    ...(c.min_charm_slots ? { min_charm_slots: c.min_charm_slots } : {}),
    ...(minArmour > 0 ? { min_armour: minArmour } : {}),
    ...(minEs > 0 ? { min_es: minEs } : {}),
    ...(minEvasion > 0 ? { min_evasion: minEvasion } : {}),
    ...defenceExclusionFilters(defenceProfile),
    max_price: `${params.budget_div} div`,
    // Sort ascending within max_price (paired with spread_sample on multi-divine budgets) so cheap upgrades are never hidden.
    sort: "price_asc",
  };
}

/** Trade2 URL that returns exactly one listing: seller account + base type + 1-2 exact stat discriminators. */
export { buildDirectItemTradeUrl } from "./itemUrl.js";

export async function searchUpgrades(
  params: UpgradeSearchParams,
  opts: UpgradeSearchOptions = {},
): Promise<UpgradeSearchResult> {
  if (typeof params.budget_div !== "number" || !Number.isFinite(params.budget_div) || params.budget_div <= 0) {
    throw new RangeError(
      `Invalid budget_div (${String(params.budget_div)}): budget_div must be a positive finite number.`,
    );
  }
  const character = params.character ?? {};
  const prefs = params.preferences ?? {};
  const slotConstraints = params.slot_constraints ?? opts.slot_constraints;
  const league = resolveTradeLeague(params.league, opts.defaultLeague ?? DEFAULT_POE2_LEAGUE);
  const current = resolveCurrentItem(params.current_item);
  const currentBase =
    params.base_type?.trim() || (typeof params.current_item === "string" ? parsePoe2Item(params.current_item).baseType : "") || undefined;
  const currentProfile = baseDefenceProfile(currentBase);
  const hasSubterfugeMask = (character.notables ?? []).some((n) => /^subterfuge mask$/i.test(String(n).trim()));
  const subterfugeHelmet = params.slot === "helmet" && hasSubterfugeMask && params.defence_profile === undefined;
  const resolvedBase = resolveDefenceProfile(params.defence_profile, currentBase);
  const characterProfile =
    character.defence_profile && character.defence_profile !== "any" ? character.defence_profile : null;
  const defence: {
    profile: ItemDefenceProfile | null;
    source: "override" | "current_item" | "notable" | "character" | "none";
  } = subterfugeHelmet
    ? { profile: "es", source: "notable" }
    : resolvedBase.source === "none" && characterProfile && MULTI_DEFENCE_SLOTS.has(params.slot)
      ? { profile: characterProfile, source: "character" }
      : resolvedBase;
  const effectiveCharacter =
    params.slot === "helmet" && hasSubterfugeMask && !character.defence_profile
      ? { ...character, defence_profile: "es" as DefenceProfile }
      : character;
  const constraints = computeSlotConstraints(effectiveCharacter, current, params.slot, prefs);
  const queryParams = buildUpgradeQuery({ ...params, league }, constraints, defence.profile);
  const built = buildTrade2SearchUrl(queryParams, league);
  const base = {
    slot: params.slot,
    league,
    constraints,
    query: built.query,
    trade_url: built.url,
    warnings: built.warnings ?? [],
    defence: {
      applied_profile: defence.profile,
      applied_from: defence.source,
      current_base: currentBase ?? null,
      current_profile: currentProfile,
    },
  };
  if (subterfugeHelmet) {
    base.warnings.push(
      "Subterfuge Mask allocated: helmet search restricted to Energy Shield bases. Pass defence_profile: \"any\" or an explicit profile to override.",
    );
  }
  if (defence.source === "none" && DEFENCE_SLOTS.has(params.slot) && params.defence_profile === undefined) {
    base.warnings.push("No current item base given: defence type is not restricted. Pass base_type or defence_profile to keep gear on the same defence type.");
  }
  if (
    defence.source === "current_item" &&
    characterProfile &&
    currentProfile &&
    currentProfile !== characterProfile &&
    MULTI_DEFENCE_SLOTS.has(params.slot)
  ) {
    base.warnings.push(
      `Current base "${currentBase}" is ${describeDefenceProfile(currentProfile)}, which conflicts with character.defence_profile (${describeDefenceProfile(characterProfile)}). Pass defence_profile: "${characterProfile}" to enforce the build archetype.`,
    );
  }
  const currentBaseTierWarn = baseTierWarning(currentBase, character.level, defence.profile);
  if (currentBaseTierWarn) {
    base.warnings.push(currentBaseTierWarn);
  }
  const isIceShot = Boolean(character.skill && /\bice\s*shot\b/i.test(character.skill));
  const usesHeuristicDps = Boolean(character.damage_profile && isIceShot);
  if (character.damage_profile && !isIceShot) {
    base.warnings.push(
      `Skipped Ice Shot 80% phys->cold DPS estimate for non-Ice-Shot skill "${character.skill ?? "unspecified"}" — PoB2 engine required for accurate DPS deltas.`,
    );
  } else if (usesHeuristicDps) {
    base.warnings.push(
      "DPS deltas use heuristic_cold_attack_estimate (approx 80% phys-to-cold Ice Shot model, not exact PoB DPS).",
    );
  }
  if (prefs.dry_run) {
    return {
      ...base,
      ...(usesHeuristicDps ? { dps_calculation: "heuristic_cold_attack_estimate" as const } : {}),
      executed: false,
      total: 0,
      candidates: [],
      rejected: [],
    };
  }

  const resolvedPriority = opts.priority ?? params.priority ?? "P0";
  const resolvedMaxWaitMs = opts.maxWaitMs ?? params.maxWaitMs ?? params.max_wait_ms;
  const live = await searchTrade2(
    {
      ...queryParams,
      limit: 10,
      ...(params.budget_div >= 2 ? { spread_sample: true } : {}),
      ...(resolvedMaxWaitMs !== undefined ? { max_wait_ms: resolvedMaxWaitMs } : {}),
    },
    {
      ...opts,
      defaultLeague: league,
      priority: resolvedPriority,
      ...(resolvedMaxWaitMs !== undefined ? { maxWaitMs: resolvedMaxWaitMs } : {}),
    },
  );

  const itemKeyOf = (item: Trade2SearchItem): string =>
    item.id || `${item.account ?? ""}:${item.name}:${item.baseType}:${item.price?.formatted ?? ""}`;
  const mergedItems = new Map<string, Trade2SearchItem>();
  const passByKey = new Map<string, "price_asc" | "power_desc" | "both">();
  for (const item of live.items) {
    const key = itemKeyOf(item);
    if (!mergedItems.has(key)) {
      mergedItems.set(key, item);
      passByKey.set(key, "price_asc");
    }
  }
  let passesExecuted: 1 | 2 = 1;
  let total = live.total;
  const liveWarnings: string[] = [...live.warnings];
  if (prefs.dual_pass) {
    const hasWeightedStats = Boolean(
      Array.isArray(queryParams.weighted_stats)
        ? queryParams.weighted_stats.length > 0
        : queryParams.weighted_stats && Object.keys(queryParams.weighted_stats).length > 0,
    );
    const powerSort = selectPowerSortForSlot(params.slot, defence.profile, hasWeightedStats);
    try {
      const powerLive = await searchTrade2(
        {
          ...queryParams,
          sort: powerSort,
          limit: 10,
          ...(resolvedMaxWaitMs !== undefined ? { max_wait_ms: resolvedMaxWaitMs } : {}),
        },
        {
          ...opts,
          defaultLeague: league,
          priority: resolvedPriority,
          ...(resolvedMaxWaitMs !== undefined ? { maxWaitMs: resolvedMaxWaitMs } : {}),
        },
      );
      passesExecuted = 2;
      total = Math.max(total, powerLive.total);
      liveWarnings.push(...powerLive.warnings);
      for (const item of powerLive.items) {
        const key = itemKeyOf(item);
        const prevPass = passByKey.get(key);
        if (prevPass === "price_asc") {
          passByKey.set(key, "both");
        } else if (!prevPass) {
          mergedItems.set(key, item);
          passByKey.set(key, "power_desc");
        }
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      liveWarnings.push(`Dual-pass Pass 2 (${powerSort}) skipped; preserved Pass 1 (price_asc) results: ${msg}`);
    }
  }

  const excludedBaseSet = new Set(
    (prefs.exclude_bases ?? []).map((b) => b.trim().toLowerCase()).filter(Boolean),
  );
  const excludedModPatterns = compileExcludeModPatterns(prefs.exclude_mods);
  const rejected: UpgradeSearchResult["rejected"] = [];
  const ranked: Array<UpgradeCandidate & { _score: number; _item: Trade2SearchItem }> = [];
  const ledger = buildLedgerFromCharacter(character, prefs);
  const removedItemLines =
    typeof params.current_item === "string"
      ? extractItemModLinesFromText(params.current_item)
      : itemStatsToModLines(current);
  const allowRuneFixable =
    !prefs.strict_constraints &&
    character.swappable_rune_sockets !== undefined &&
    character.swappable_rune_sockets > 0;
  for (const [key, item] of mergedItems.entries()) {
    const stats = candidateStats(item);
    const candidateLines = [
      ...item.implicits,
      ...(item.enchantMods ?? []),
      ...(item.runeMods ?? []),
      ...item.explicitMods,
      ...(item.craftedMods ?? []),
      ...item.fracturedMods,
      ...item.desecratedMods,
    ];
    const deadMods = detectDeadMods(candidateLines, effectiveCharacter, defence.profile);
    const constraintCheck = ledger
      ? evaluateSwapConstraints(ledger, {
          slot: params.slot,
          removedItemLines,
          candidateItemLines: candidateLines,
        })
      : undefined;
    const minBaseLevel =
      constraints.min_base_level > 0 && params.defence_profile !== "any" ? constraints.min_base_level : undefined;
    const baseReasons = baseSuitabilityReasons(item.baseType, defence.profile, character.attributes, undefined, {
      minBaseLevel,
    });
    const rawSwapReasons = verifySwap(character, current, stats, constraints, item.levelReq);
    const swapReasons =
      constraintCheck?.verdict === "SAFE" ||
      (allowRuneFixable && constraintCheck?.verdict === "FIXABLE_WITH_RUNES")
        ? rawSwapReasons.filter((r) => !CONSTRAINT_COVERED_REASON_RE.test(r))
        : rawSwapReasons;
    const reasons = [...baseReasons, ...swapReasons];
    if (excludedBaseSet.has(item.baseType.trim().toLowerCase())) {
      reasons.push(`excluded base type "${item.baseType}"`);
    }
    for (const { pattern, re } of excludedModPatterns) {
      if (candidateLines.some((line) => re.test(line))) {
        reasons.push(`excluded mod matching "${pattern}"`);
      }
    }
    if (prefs.zero_dead_mods && deadMods.length > 0) {
      reasons.push(`dead mod(s) detected: ${deadMods.join("; ")}`);
    }
    if (
      prefs.strict_constraints &&
      constraintCheck?.verdict === "BREAKS_CONSTRAINTS" &&
      constraintCheck.warning &&
      !reasons.includes(constraintCheck.warning)
    ) {
      reasons.push(constraintCheck.warning);
    }
    if (reasons.length) {
      rejected.push({ name: item.name || item.baseType, reasons });
      continue;
    }
    const sim = usesHeuristicDps && character.damage_profile
      ? simulateDps(character.damage_profile, current, stats, character.baseline_dps)
      : null;
    const floorCheck = slotConstraints ? evaluateCandidateConstraints(stats, slotConstraints) : undefined;
    const floorPenalty = floorCheck ? constraintRankingPenalty(floorCheck) : 0;
    const mergedConstraintCheck =
      constraintCheck && floorCheck
        ? { ...constraintCheck, ...floorCheck }
        : constraintCheck ?? floorCheck;
    const tierWarn = baseTierWarning(item.baseType, character.level, defence.profile);
    const constraintPenalty =
      constraintCheck?.verdict === "BREAKS_CONSTRAINTS"
        ? -10_000
        : constraintCheck?.verdict === "FIXABLE_WITH_RUNES"
          ? -10
          : 0;
    const candName = item.name || item.baseType;
    const heuristicIssues = detectHeuristicInvariantIssues(
      character,
      current,
      stats,
      candidateLines,
      constraintCheck,
    );
    const preVerified =
      character.pob_verification?.[item.id] ?? character.pob_verification?.[candName];
    let verification_status: UpgradeVerificationStatus = "unverified_heuristic";
    const verification_issues: string[] = [...heuristicIssues];
    let dpsDeltaPct: number | null = sim?.delta_pct ?? null;
    let projectedDps: number | null = sim?.projected_dps ?? null;
    let dpsCalc: UpgradeCandidate["dps_calculation"] = sim?.calculation;

    if (preVerified) {
      if (preVerified.dps_delta_pct !== undefined) {
        dpsDeltaPct = round1(preVerified.dps_delta_pct);
        dpsCalc = "pob_luajit";
      }
      if (preVerified.projected_dps !== undefined) {
        projectedDps = Math.round(preVerified.projected_dps);
      }
      if (preVerified.regressions?.length) {
        for (const r of preVerified.regressions) {
          if (!verification_issues.includes(r)) verification_issues.push(r);
        }
      }
      verification_status =
        preVerified.passed && verification_issues.length === 0
          ? "pob_verified"
          : "pob_failed_invariants";
    } else if (verification_issues.length > 0) {
      verification_status = "pob_failed_invariants";
    }

    ranked.push({
      name: candName,
      baseType: item.baseType,
      price: item.price?.formatted ?? null,
      seller: item.account,
      dps_delta_pct: dpsDeltaPct,
      projected_dps: projectedDps,
      ...(dpsCalc ? { dps_calculation: dpsCalc } : {}),
      verification_status,
      ...(verification_issues.length ? { verification_issues } : {}),
      stats,
      direct_url: buildDirectItemTradeUrl(item, league),
      base_defence: baseDefenceValues(item.baseType),
      defence_profile: baseDefenceProfile(item.baseType),
      defence_warning: defenceWarning(item.baseType, currentProfile),
      tier_warning: tierWarn,
      ...(mergedConstraintCheck ? { constraint_check: mergedConstraintCheck } : {}),
      dead_mods: deadMods,
      found_by_pass: passByKey.get(key) ?? "price_asc",
      _item: item,
      _score:
        verificationTierOffset(verification_status) +
        (dpsDeltaPct ?? 0) +
        constraintPenalty +
        floorPenalty,
    });
  }

  // Optional live PoB2 LuaJIT verification gate when pob_build is supplied.
  const pobBuild = params.pob_build ?? opts.pob_build;
  if (pobBuild && ranked.length > 0) {
    const pobSlot = params.pob_slot ?? opts.pob_slot ?? pobSlotNameForUpgradeSlot(params.slot);
    ranked.sort((a, b) => b._score - a._score);
    const maxToVerify = Math.min(ranked.length, prefs.max_results ?? 5, MAX_POB_VERIFY);
    let engineUnavailable = false;
    for (let i = 0; i < maxToVerify; i++) {
      const entry = ranked[i]!;
      if (character.pob_verification?.[entry._item.id] || character.pob_verification?.[entry.name]) {
        continue;
      }
      if (engineUnavailable) break;
      try {
        const res = await runWhatIf(
          pobBuild,
          [{ type: "equip_item", slot: pobSlot, item_text: tradeItemText(entry._item) }],
          { env: opts.env, ...(opts.pobFetchImpl ? { fetchImpl: opts.pobFetchImpl } : {}) },
        );
        if (typeof res.dps.main_skill.pct === "number") {
          entry.dps_delta_pct = round1(res.dps.main_skill.pct);
          entry.dps_calculation = "pob_luajit";
        }
        if (typeof res.dps.main_skill.after === "number") {
          entry.projected_dps = Math.round(res.dps.main_skill.after);
        }
        const issues = [...(entry.verification_issues ?? [])];
        for (const reg of res.invariant_regressions) {
          if (reg.severity === "error" || reg.id === "breaks_exposure_overcap" || reg.id === "breaks_self_sustain") {
            if (!issues.includes(reg.message)) issues.push(reg.message);
          }
        }
        for (const m of res.multi_ws_summary ?? []) {
          if (m.self_drain_alert || m.exposure_alert) {
            const label = `[WS${m.weapon_set} · ${m.skill}] ${(m.alerts ?? []).join("; ") || "invariant alert"}`;
            if (!issues.includes(label)) issues.push(label);
          }
        }
        if (issues.length > 0) entry.verification_issues = issues;
        const multiWsFailed = Boolean(
          res.multi_ws_summary?.some((m) => m.self_drain_alert || m.exposure_alert),
        );
        entry.verification_status =
          res.invariants_passed && !multiWsFailed && issues.length === 0
            ? "pob_verified"
            : "pob_failed_invariants";
        const floorPen =
          entry.constraint_check && "passes_all_caps" in entry.constraint_check
            ? constraintRankingPenalty(entry.constraint_check as CandidateConstraintCheck)
            : 0;
        const constraintPen =
          entry.constraint_check?.verdict === "BREAKS_CONSTRAINTS"
            ? -10_000
            : entry.constraint_check?.verdict === "FIXABLE_WITH_RUNES"
              ? -10
              : 0;
        entry._score =
          verificationTierOffset(entry.verification_status) +
          (entry.dps_delta_pct ?? 0) +
          constraintPen +
          floorPen;
      } catch (err) {
        if (err instanceof NoEngineError) {
          engineUnavailable = true;
          liveWarnings.push(
            "PoB2 LuaJIT engine unavailable; candidates are marked unverified_heuristic.",
          );
        } else {
          const msg = err instanceof Error ? err.message : String(err);
          liveWarnings.push(`PoB2 verification skipped for "${entry.name}": ${msg.slice(0, 160)}`);
        }
      }
    }
  }

  ranked.sort((a, b) => b._score - a._score);
  const candidates = ranked.slice(0, prefs.max_results ?? 5).map(({ _score, _item, ...rest }) => rest);
  const tierWarnings = [...new Set(candidates.map((c) => c.tier_warning).filter((w): w is string => Boolean(w)))];
  const constraintWarnings = [
    ...new Set(
      candidates
        .map((c) =>
          c.constraint_check?.verdict && c.constraint_check.verdict !== "SAFE"
            ? c.constraint_check.warning
            : null,
        )
        .filter((w): w is string => Boolean(w)),
    ),
  ];
  const verificationWarnings: string[] = [];
  const failedCount = candidates.filter((c) => c.verification_status === "pob_failed_invariants").length;
  if (failedCount > 0) {
    verificationWarnings.push(
      `${failedCount} candidate(s) flagged pob_failed_invariants (Exposure overcap, self-drain, or invariant failure) and demoted below safe upgrades.`,
    );
  }
  const hasAnyPobVerified = candidates.some((c) => c.verification_status === "pob_verified");
  if (candidates.length > 0 && !hasAnyPobVerified) {
    verificationWarnings.push(
      "Candidates are not verified by PoB2 LuaJIT (verification_status: unverified_heuristic/pob_failed_invariants); verify in PoB2 before buying.",
    );
  }
  return {
    ...base,
    ...(usesHeuristicDps ? { dps_calculation: "heuristic_cold_attack_estimate" as const } : {}),
    executed: true,
    passes_executed: passesExecuted,
    total,
    candidates,
    rejected,
    warnings: [...base.warnings, ...tierWarnings, ...constraintWarnings, ...verificationWarnings, ...liveWarnings],
  };
}
