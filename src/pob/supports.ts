import { list, pctChange, pobSetupCommand, runOp } from "./engine.js";
import { decodePobCodeToXml, parsePobBuild, type ParsedPobBuild, type PobSkillGroup } from "./parser.js";

export interface SupportGemCandidate {
  name: string;
  tier: 1 | 2 | 3 | 4 | 5 | "Lineage";
  tags: string[];
  moreDpsPct: number;
  manaCostMult: number;
  notes: string;
}

const ENGINE_REQUIRED_WARNING_PREFIX =
  "PoB2 engine required for simulated support DPS/EHP deltas";

export const OFFLINE_HEURISTIC_CAVEAT =
  "Unsimulated offline catalog fallback: no PoB2 LuaJIT calculation ran, so DPS/EHP/cost deltas are null. Pass build XML (via rankSupportGemsWithEngine) for real [PoB calc] simulation.";

export type SupportDpsSource = "pob_luajit" | "unverified_heuristic";

export interface SupportEngineRunner {
  runOp: <T>(
    op: string,
    xml: string,
    args?: object,
    opts?: { env?: Record<string, string | undefined> },
  ) => Promise<T>;
}

const AUTO_SCALED_GRANTED_SKILL_RE =
  /^(?:Mirage Deadeye|Bow Shot|Crossbow Shot|Spear Stab|Quarterstaff Strike|Unarmed Strike|Shattering Spite|Life Remnants|Elemental Storm)$/i;

/**
 * Returns true if the skill group is Ascendancy-granted (`source="Tree:..."`), item/weapon-granted
 * (`source="Item:..."` or `"Default Attack"`), or a known auto-scaled granted skill whose support
 * sockets scale automatically with character level and CANNOT take Jeweller's Orbs.
 */
export function isAutoScaledGrantedSkill(group: PobSkillGroup, skillName?: string | null): boolean {
  if (/^(?:Tree:|Item:|Default Attack$)/i.test((group.source ?? "").trim())) return true;
  const resolvedName = skillName ?? group.gems.find((g) => !g.isSupport)?.name ?? group.label ?? "";
  return AUTO_SCALED_GRANTED_SKILL_RE.test(resolvedName.trim());
}

export const POE2_REMOVED_SUPPORTS_1_0: readonly string[] = [
  "Volatility",
  "Catharsis",
  "Armour Break",
  "Armour Break I",
  "Armour Break II",
  "Armour Break III",
  "Bleed I",
  "Bleed II",
  "Bleed III",
  "Bleed IV",
  "Poison I",
  "Poison II",
  "Poison III",
  "Cold Penetration",
  "Fire Penetration",
  "Fire Penetration II",
  "Lightning Penetration",
  "Glaciation",
  "Inexorable Critical",
  "Inexorable Critical I",
  "Inexorable Critical II",
  "Pinpoint Critical",
  "Alignment I",
  "Alignment II",
  "Alignment III",
  "Admixture",
  "Brutus' Brain",
  "Catha's Brilliance",
  "Syzygy",
  "Blindside",
  "Branching Fissures",
  "Bounty II",
  "Barbs III",
  "Commiserate",
  "Crackling Barrier",
  "Excise",
  "Execrate",
  "Incision",
  "Overreach",
  "Persistent Ground III",
  "Pin II",
  "Pin III",
  "Practical Magic II",
  "Projectile Acceleration III",
  "Ballistics",
  "Reinforced Totems I",
  "Reinforced Totems II",
  "Remnant Potency III",
  "Rending Apex",
  "Upwelling I",
  "Upwelling II",
  "Urgent Totems III",
  "Rapid Attacks III",
];

const REMOVED_SUPPORT_SET_1_0 = new Set(POE2_REMOVED_SUPPORTS_1_0.map((n) => n.toLowerCase()));

export const POE2_SUPPORT_CATALOG: readonly SupportGemCandidate[] = [
  { name: "Concentrated Area", tier: 1, tags: ["aoe"], moreDpsPct: 30, manaCostMult: 1.0, notes: "1.0.0 (renamed from Concentrated Effect): +30% more Area Damage, -30% Area of Effect" },
  { name: "Elemental Focus", tier: 2, tags: ["elemental", "spell", "attack"], moreDpsPct: 25, manaCostMult: 1.2, notes: "+25% more Elemental damage; cannot inflict elemental ailments (optimal on Herald of Ice unless using Polcirkeln or Herald of Thunder shock-chaining)" },
  { name: "Rapid Attacks I", tier: 1, tags: ["attack"], moreDpsPct: 15, manaCostMult: 1.0, notes: "1.0.0: +15% more Attack Speed (0 mana mult)" },
  { name: "Rapid Attacks II", tier: 2, tags: ["attack"], moreDpsPct: 25, manaCostMult: 1.0, notes: "1.0.0 (replaces Martial Tempo): +25% more Attack Speed (0 mana mult)" },
  { name: "Rapid Casting II", tier: 2, tags: ["spell"], moreDpsPct: 25, manaCostMult: 1.0, notes: "1.0.0 (replaces Arcane Tempo): +25% more Cast Speed (0 mana mult)" },
  { name: "Elemental Armament I", tier: 1, tags: ["attack", "elemental"], moreDpsPct: 20, manaCostMult: 1.2, notes: "1.0.0: +20% more Elemental Damage with Attacks" },
  { name: "Elemental Armament II", tier: 2, tags: ["attack", "elemental"], moreDpsPct: 25, manaCostMult: 1.2, notes: "1.0.0 (replaces Primal Armament): +25% more Elemental Damage with Attacks" },
  { name: "Window of Opportunity I", tier: 1, tags: ["channelling", "perfect_timing"], moreDpsPct: 35, manaCostMult: 1.0, notes: "1.0.0: +35% more Damage when released during Perfect Timing window (Channelled skills such as Snipe)" },
  { name: "Window of Opportunity II", tier: 2, tags: ["channelling", "perfect_timing"], moreDpsPct: 35, manaCostMult: 1.0, notes: "1.0.0: +35% more Damage and +15% Evasion Rating as Deflection Rating on Perfect Timing" },
  { name: "Cold Attunement", tier: 1, tags: ["cold"], moreDpsPct: 25, manaCostMult: 1.0, notes: "1.0.0: Gain 25% of Damage as Extra Cold Damage, 50% less Fire and Lightning Damage" },
  { name: "Ice Bite I", tier: 1, tags: ["cold"], moreDpsPct: 25, manaCostMult: 1.0, notes: "1.0.0: Gain 25% of Damage as Extra Cold Damage for 5s on Freezing an enemy" },
  { name: "Ice Bite II", tier: 2, tags: ["cold"], moreDpsPct: 30, manaCostMult: 1.0, notes: "1.0.0: Gain 30% of Damage as Extra Cold Damage for 6s on Freezing an enemy" },
  { name: "Freeze", tier: 1, tags: ["cold"], moreDpsPct: 0, manaCostMult: 1.2, notes: "1.0.0 (replaces removed Glaciation): +50% more Freeze buildup" },
  { name: "Magnified Area I", tier: 1, tags: ["aoe"], moreDpsPct: 0, manaCostMult: 1.3, notes: "1.0.0: +35% increased Area of Effect" },
  { name: "Magnified Area II", tier: 2, tags: ["aoe"], moreDpsPct: 0, manaCostMult: 1.3, notes: "1.0.0: +45% increased Area of Effect" },
  { name: "Fork", tier: 1, tags: ["projectile"], moreDpsPct: 10, manaCostMult: 1.1, notes: "1.0.0: Projectiles Fork (-30% forked hit damage); strong clear multiplier for projectile skills" },
  { name: "Controlled Destruction", tier: 2, tags: ["spell"], moreDpsPct: 30, manaCostMult: 1.2, notes: "+30% more Spell Hit Damage (1.0.0; buffed from 25%, non-crit)" },
  { name: "Supercritical", tier: 3, tags: ["crit", "spell", "attack"], moreDpsPct: 24, manaCostMult: 1.2, notes: "+75% increased Critical Damage Bonus (1.0.0; previously +100%), -20% Crit Chance" },
  { name: "Deadly Poison", tier: 2, tags: ["chaos", "poison", "attack", "spell"], moreDpsPct: 28, manaCostMult: 1.2, notes: "+75% more Poison magnitude, -25% hit damage" },
  { name: "Swift Affliction", tier: 2, tags: ["dot", "chaos", "poison", "bleed"], moreDpsPct: 30, manaCostMult: 1.2, notes: "+30% more Damage over Time & +30% more Damaging Ailment magnitude (1.0.0; Tier III renamed Acute Affliction)" },
  { name: "Brutality", tier: 1, tags: ["physical", "attack", "spell"], moreDpsPct: 25, manaCostMult: 1.2, notes: "Gain 25–30% of Damage as Extra Physical Damage, 50% less Elemental Damage (1.0.0; Tier III renamed Pure Brutality)" },
  { name: "Heft", tier: 2, tags: ["physical", "attack"], moreDpsPct: 22, manaCostMult: 1.2, notes: "+30% more Maximum Physical Damage" },
  { name: "Elemental Penetration", tier: 2, tags: ["elemental", "spell", "attack"], moreDpsPct: 22, manaCostMult: 1.2, notes: "New 1.0.0 Support — unified Elemental Penetration (replaces Fire/Cold/Lightning Penetration)" },
  { name: "Searing Flame", tier: 2, tags: ["elemental", "fire", "ignite", "spell", "attack"], moreDpsPct: 30, manaCostMult: 1.2, notes: "1.0.0: +50–75% more Ignite Magnitude, only -10% to -20% less Hit Damage" },
  { name: "Elemental Conflux", tier: 3, tags: ["elemental", "attack"], moreDpsPct: 25, manaCostMult: 1.2, notes: "1.0.0 (renamed from Elemental Armament III): +20% more Elemental Attack damage + 5% more per Elemental Ailment on hit" },
  { name: "Rising Tempest", tier: 2, tags: ["elemental", "spell", "attack"], moreDpsPct: 24, manaCostMult: 1.2, notes: "1.0.0: +12% more Elemental Damage per Elemental Skill type used in past 8 seconds" },
  { name: "Derange", tier: 3, tags: ["dot", "chaos", "spell"], moreDpsPct: 30, manaCostMult: 1.0, notes: "1.0.0: +30% more non-Ailment DoT, +100% Mana Cost as Extra Energy Shield Cost (supports Channelled Skills)" },
  { name: "Acrimony", tier: 2, tags: ["dot", "chaos", "spell"], moreDpsPct: 20, manaCostMult: 1.2, notes: "1.0.0: +20% more non-Ailment DoT, 100% reduced enemy Life regen" },
  { name: "Chaos Attunement", tier: 2, tags: ["chaos", "spell", "attack"], moreDpsPct: 20, manaCostMult: 1.2, notes: "1.0.0: Gain 20% of Damage as Extra Chaos Damage (removed 50% less non-Chaos penalty)" },
  { name: "Combo Finisher I", tier: 1, tags: ["attack"], moreDpsPct: 40, manaCostMult: 1.0, notes: "1.0.0: +40% more Damage (up from 25%), requires 6 Combo, 6s Combo window" },
  { name: "Combo Finisher II", tier: 2, tags: ["attack"], moreDpsPct: 50, manaCostMult: 1.0, notes: "1.0.0: +50% more Damage (up from 40%), requires 8 Combo" },
  { name: "Heavy Projectiles I", tier: 1, tags: ["attack", "spell"], moreDpsPct: 10, manaCostMult: 1.0, notes: "1.0.0 (renamed from Projectile Deceleration I): Projectiles deal +10% more Damage" },
  { name: "Heavy Projectiles II", tier: 2, tags: ["attack", "spell"], moreDpsPct: 15, manaCostMult: 1.0, notes: "1.0.0 (renamed from Projectile Deceleration II): Projectiles deal +15% more Damage" },
  { name: "Find Weakness", tier: 2, tags: ["attack", "spell", "crit"], moreDpsPct: 22, manaCostMult: 1.1, notes: "1.0.0 (renamed from Ambush): Inflicts 5 Critical Weakness on Hit against Full Life enemies" },
  { name: "Feeding Frenzy II", tier: 2, tags: ["minion"], moreDpsPct: 35, manaCostMult: 1.2, notes: "1.0.0: Minions deal +35% more Damage (up from 30%) and take 30% more Damage (up from 15%)" },
  { name: "Withering Touch", tier: 2, tags: ["chaos", "dot", "attack", "spell"], moreDpsPct: 25, manaCostMult: 1.2, notes: "1.0.0: Removed 25% less Damage penalty; applies Withered on Hit" },
  { name: "Chain I", tier: 1, tags: ["attack", "spell"], moreDpsPct: 15, manaCostMult: 1.1, notes: "1.0.0: Chain damage penalty no longer applies to the first hit, only chains" },
  { name: "Chain II", tier: 2, tags: ["attack", "spell"], moreDpsPct: 18, manaCostMult: 1.15, notes: "1.0.0: Chain damage penalty no longer applies to the first hit, only chains" },
  { name: "Chain III", tier: 3, tags: ["attack", "spell"], moreDpsPct: 20, manaCostMult: 1.2, notes: "1.0.0: Chain damage penalty no longer applies to the first hit, only chains" },
  { name: "Combustion", tier: 3, tags: ["elemental", "fire", "ignite", "spell", "attack"], moreDpsPct: 22, manaCostMult: 1.2, notes: "1.0.0 game data: Supports Attacks; killing an Ignited enemy imbues your Attacks with Fire damage" },
  { name: "Decay", tier: 2, tags: ["chaos", "dot", "spell", "attack"], moreDpsPct: 22, manaCostMult: 1.2, notes: "1.0.0 game data: Supports Skills that Hit, inflicting Decay Chaos DoT" },
  { name: "Decaying Hex", tier: 3, tags: ["chaos", "dot", "spell"], moreDpsPct: 20, manaCostMult: 1.3, notes: "1.0.0 game data & PoB v0.25.0: Supports Curse Skills; triggers Profane Decay debuff inflicting Chaos DoT (1.30x cost)" },
  { name: "Sand and Death", tier: 3, tags: ["physical", "bleed", "attack", "dagger", "sword"], moreDpsPct: 26, manaCostMult: 1.2, notes: "1.0.0 game data: Supports Melee Skills that Hit; grants Sand-Ingrained on killing a Blinded enemy" },
  { name: "Blood Reave", tier: 4, tags: ["physical", "bleed", "attack", "sword"], moreDpsPct: 24, manaCostMult: 1.2, notes: "1.0.0 game data: Supports Melee Attacks; grants Blood-Soaked on killing a Bleeding target, cannot inflict Bleeding" },
  { name: "Gouge", tier: 2, tags: ["physical", "bleed", "attack", "dagger", "sword"], moreDpsPct: 22, manaCostMult: 1.2, notes: "1.0.0 game data: Supports Attacks you use yourself that Hit; carves Flesh Chunks when inflicting Bleeding" },
  { name: "Open Wound", tier: 1, tags: ["physical", "bleed", "attack"], moreDpsPct: 22, manaCostMult: 1.2, notes: "1.0.0 game data: Supports Attacks that Hit; targets take increased Physical damage while Bleeding from supported skills" },
  { name: "Open Wound II", tier: 5, tags: ["physical", "bleed", "attack"], moreDpsPct: 28, manaCostMult: 1.2, notes: "1.0.0 game data: Increases Bleeding duration and Physical damage taken while Bleeding lasts" },
  { name: "First Blood", tier: 1, tags: ["physical", "bleed", "attack"], moreDpsPct: 20, manaCostMult: 1.1, notes: "1.0.0 game data: Supports Attacks that Hit; far more likely to inflict Bleeding on hitting full Life targets" },
  { name: "Impaling Blade", tier: 1, tags: ["physical", "attack", "sword", "dagger"], moreDpsPct: 22, manaCostMult: 1.2, notes: "1.0.0 game data: Impaling Blade I–III; periodically erupts a sword on hitting in front of you (II/III also Impale)" },
  { name: "Rearm I", tier: 1, tags: ["trap", "hazard", "attack", "spell"], moreDpsPct: 18, manaCostMult: 1.1, notes: "1.0.0 game data & PoB v0.25.0: Supports Hazard skills (including Traps); 20% chance to rearm Hazards after triggering (1.10x cost)" },
  { name: "Rearm II", tier: 2, tags: ["trap", "hazard", "attack", "spell"], moreDpsPct: 26, manaCostMult: 1.1, notes: "1.0.0 game data & PoB v0.25.0: Supports Hazard skills (including Traps); 30% chance to rearm Hazards after triggering (1.10x cost)" },
  { name: "Calculated Traps", tier: 4, tags: ["trap", "attack", "spell"], moreDpsPct: 27, manaCostMult: 1.2, notes: "1.0.0 game data: Prevents proximity trigger and makes Traps detonatable by Detonators, dealing more Damage" },
  { name: "Multitrap", tier: 4, tags: ["trap", "attack", "spell"], moreDpsPct: 22, manaCostMult: 1.2, notes: "1.0.0 game data: Throws an additional Trap per cast for less per-trap damage, spending a Cooldown use per trap" },
  { name: "Planned Fuse", tier: 5, tags: ["trap", "aoe"], moreDpsPct: 20, manaCostMult: 1.1, notes: "1.0.0 game data: Supports Grenade Skills; makes grenades Detonatable with more damage and limits active grenades" },
  { name: "Conceal", tier: 1, tags: ["chaos", "poison", "trap", "dagger"], moreDpsPct: 20, manaCostMult: 1.1, notes: "1.0.0 game data: Supports Skills that grant Stealth, causing them to grant Darkness when they do" },
  { name: "Rakiata's Flow", tier: "Lineage", tags: ["elemental", "spell", "attack", "endgame"], moreDpsPct: 34, manaCostMult: 1.35, notes: "1.0.0 Lineage Support — supports Empowered Spells or Attacks only (inverts target elemental resistances)" },
  { name: "Tasalio's Rhythm", tier: "Lineage", tags: ["spell", "attack", "endgame"], moreDpsPct: 30, manaCostMult: 1.3, notes: "1.0.0 Lineage Support — +15% more Damage per stack up to 3 stacks (+45% max), -50% Perfect Timing window per stack" },
  { name: "Vorana's Siege", tier: "Lineage", tags: ["spell", "attack", "endgame"], moreDpsPct: 25, manaCostMult: 1.25, notes: "1.0.0 Lineage Support — +25% more Damage with Hits against Isolated targets (up from 20%)" },
  { name: "Sin's Lament", tier: "Lineage", tags: ["support", "lineage", "projectile", "cold"], moreDpsPct: 32, manaCostMult: 1.3, notes: "1.0.0 game data Lineage Support: Projectiles always Fork when hitting a Frozen target, cannot build up Freeze themselves" },
  { name: "Solerai's Spite", tier: "Lineage", tags: ["elemental", "fire", "spell", "attack", "endgame"], moreDpsPct: 30, manaCostMult: 1.3, notes: "1.0.0 game data Lineage Support: Self-cast Hit Spells consume Ignite to create Solerai's Sun spreading Ignite" },
  { name: "Greatwolf's Bane", tier: "Lineage", tags: ["physical", "bleed", "attack", "endgame"], moreDpsPct: 30, manaCostMult: 1.3, notes: "1.0.0 game data Lineage Support: Generating an Endurance Charge buffs next Attacks to trigger Bloodmoon Beams" },
  { name: "Hyrri's Draw", tier: "Lineage", tags: ["attack", "bow", "elemental", "endgame"], moreDpsPct: 29, manaCostMult: 1.3, notes: "1.0.0 game data Bow-only Lineage Support: Bow Attacks fire extra Projectiles at lower Attack & Projectile Speed" },
  { name: "Innocence's Ambition", tier: "Lineage", tags: ["elemental", "fire", "spell", "attack", "endgame"], moreDpsPct: 29, manaCostMult: 1.3, notes: "1.0.0 game data Lineage Support: Initial Projectiles always Pierce Ignited targets, cannot inflict Ignite themselves" },
  { name: "Ngamahu's Fire", tier: "Lineage", tags: ["elemental", "fire", "attack", "endgame"], moreDpsPct: 28, manaCostMult: 1.3, notes: "1.0.0 game data Lineage Support: Self-cast Fire Spells consume an Endurance Charge for a powerful Ancestral Boost" },
  { name: "Meginord's Pride", tier: "Lineage", tags: ["physical", "attack", "endgame"], moreDpsPct: 28, manaCostMult: 1.3, notes: "1.0.0 game data Lineage Support: Self-used Melee Attacks gain a Glory requirement, deal more Damage, and inflict Sundered Armour on Fully Broken Armour" },
];

export interface SupportSweepResult {
  main_skill: string;
  target_skill: string;
  skill_group_index: number;
  skill_source?: string;
  is_granted_skill?: boolean;
  socketed_supports?: string[];
  ascendancy: string;
  duplicate_supports_allowed: boolean;
  already_used_elsewhere: string[];
  removed_supports_detected?: string[];
  mechanics_notes?: string[];
  warnings?: string[];
  /** Which socket group was analysed and why, when `skill_name` was given. */
  skill_group_choice?: string;
  calculation: "pob_engine" | "pob_engine_required";
  /** Origin of DPS deltas: live PoB2 LuaJIT simulation (`pob_luajit`) or unsimulated offline fallback (`unverified_heuristic`). */
  dps_source: SupportDpsSource;
  /** True when recommendations are unsimulated offline entries rather than verified `[PoB calc]` numbers. */
  provisional: boolean;
  /** Caveat emitted on unsimulated offline results instructing the caller to pass build XML for real `[PoB calc]` simulation. */
  caveat?: string;
  setup_hint?: string;
  /** Engine only: what each socketed support adds, per PoB. */
  current_supports?: Array<{
    name: string;
    dps_share_pct: number;
    not_calculated?: string[];
    nothing_calculated?: true;
    condition_off?: string[];
    dps_percent_if_met?: number;
    utility?: true;
  }>;
  /** Engine only: sequential greedy multi-swap plan across unlocked sockets. */
  swaps?: Array<{
    from: string;
    to: string;
    dps_before?: number;
    dps_after?: number;
    dps_delta_pct: number;
    ehp_delta_pct?: number;
  }>;
  /** Engine only: resulting stats after applying all sequential swaps. */
  after_all_swaps?: {
    dps: number;
    ehp: number;
    dps_delta_pct: number;
    ehp_delta_pct: number;
  };
  /** Engine only: supports whose DPS gain depends on a condition. */
  only_under_a_condition?: Array<{
    name: string;
    dps_delta_pct: number;
    replaces?: string;
    conditions?: string[];
    notes?: string;
  }>;
  /** Engine only: supports PoB would rank as a DPS gain that do not fit this build. */
  excluded?: Array<{ name: string; dps_delta_pct: number; reason: string }>;
  recommendations: SupportRecommendation[];
}

export interface SupportRecommendation {
  name: string;
  tier?: SupportGemCandidate["tier"];
  tags: string[];
  notes: string;
  legal: boolean;
  blocked_reason?: string;
  /** Mana cost multiplier (metadata from catalog). */
  manaCostMult?: number;
  /** Whether `dps_delta_pct` comes from live PoB2 LuaJIT simulation or an unsimulated offline heuristic. */
  dps_source?: SupportDpsSource;
  /** True when this entry is an unsimulated offline fallback rather than a verified `[PoB calc]` result. */
  provisional?: boolean;
  /** PoB calculation: change from swapping this support in for `replaces`; null when engine unavailable. */
  dps_delta_pct?: number | null;
  ehp_delta_pct?: number | null;
  /** PoB calculation: change in per-use Mana cost from swapping this support in; null when omitted or offline. */
  mana_cost_delta?: number | null;
  /** PoB calculation: change in per-use Life cost from swapping this support in; null when omitted or offline. */
  life_cost_delta?: number | null;
  /** Caveat attached to unsimulated offline entries. */
  caveat?: string;
  replaces?: string;
  /** The DPS gain depends on something PoB assumes is always true. */
  conditional?: true;
  /** Effect lines PoB2 has no calculation for (missing from set.statMap). */
  not_calculated?: string[];
  /** True when none of the support's described effects are calculated by PoB2. */
  nothing_calculated?: true;
}

/** Spends a resource or depends on position: PoB counts the bonus as always on. */
const CONDITIONAL_SUPPORT_RE = /consum\w+[^.]*\b(?:charges?|rage)\b|mana flask|runic ward|how close|\bif you\b/i;

/** Why a support that would raise DPS on paper does not work for this skill, or null. */
export function supportMisfit(
  text: string,
  tags: readonly string[],
  skill: { fire: boolean; freezes: boolean; combo: boolean; bow?: boolean },
): string | null {
  if (
    skill.bow === false &&
    (tags.some((t) => /^bow$/i.test(t)) || /\bbow[- ]only\b|\bbow\s+attacks?\b/i.test(text))
  ) {
    return "Bow-only support on a non-Bow skill (verify in-game if socketed on melee/non-Bow weapons)";
  }
  if (!skill.combo && /\bCombo\b/i.test(text)) return "Needs Combo, which this skill does not build";
  if (!skill.fire && (tags.some((t) => /^(?:fire|ignite)$/i.test(t)) || /\bignit/i.test(text))) {
    return "Fire/Ignite support on a skill that deals no Fire damage";
  }
  if (skill.freezes && /cannot (?:build up |inflict )?freeze|(?:unable to|cannot) inflict elemental ailments/i.test(text)) {
    return "Stops the skill from Freezing";
  }
  if (/cannot be used until|can only be used after/i.test(text)) return "Adds a usage condition";
  return null;
}

const RENAMED_SUPPORTS_1_0: Readonly<Record<string, string>> = {
  ambush: "find weakness",
  "arcane tempo": "rapid casting",
  "concentrated effect": "concentrated area",
  "elemental armament iii": "elemental conflux",
  glaciation: "freeze",
  "martial tempo": "rapid attacks",
  "primal armament": "elemental armament",
  "projectile deceleration": "heavy projectiles",
  "projectile deceleration i": "heavy projectiles i",
  "projectile deceleration ii": "heavy projectiles ii",
};

const stripSupportSuffix = (name: string): string =>
  name
    .trim()
    .toLowerCase()
    .replace(/\s+support$/i, "")
    .trim();

const normalizeSupportName = (name: string): string => {
  const stripped = stripSupportSuffix(name);
  const exactRenamed = RENAMED_SUPPORTS_1_0[stripped];
  if (exactRenamed) {
    return exactRenamed.replace(/\s+(?:i|ii|iii|iv|v)$/i, "").trim();
  }
  const baseWithoutTier = stripped.replace(/\s+(?:i|ii|iii|iv|v)$/i, "").trim();
  const baseRenamed = RENAMED_SUPPORTS_1_0[baseWithoutTier] ?? baseWithoutTier;
  return baseRenamed.replace(/\s+(?:i|ii|iii|iv|v)$/i, "").trim();
};

function resolveTargetSkillGroup(
  build: ParsedPobBuild,
  requestedSkillName?: string,
): { targetIndex: number; targetSkill: string; targetGroup?: PobSkillGroup; choice?: string } {
  const query = requestedSkillName?.trim();
  if (!query) {
    const mainSkill = build.mainSkill ?? build.skillGroups[0]?.label ?? "Main Skill";
    const idx =
      build.mainSkillGroup != null && build.skillGroups[build.mainSkillGroup]
        ? build.mainSkillGroup
        : build.skillGroups.findIndex((g) => g.gems.some((gm) => gm.name === mainSkill));
    const resolvedIdx = idx >= 0 ? idx : 0;
    return {
      targetIndex: resolvedIdx,
      targetSkill: mainSkill,
      targetGroup: build.skillGroups[resolvedIdx],
    };
  }

  const qLower = query.toLowerCase();
  const activeMatches = (g: PobSkillGroup, matchFn: (name: string) => boolean) =>
    matchFn(g.label) || g.gems.some((gm) => !gm.isSupport && matchFn(gm.name));
  const all = build.skillGroups.map((_, i) => i);
  const matching = (matchFn: (name: string) => boolean) => all.filter((i) => activeMatches(build.skillGroups[i]!, matchFn));
  // Exact names first, then substrings; enabled groups before disabled ones.
  let found = matching((n) => n.trim().toLowerCase() === qLower);
  if (!found.length) found = matching((n) => n.trim().toLowerCase().includes(qLower));
  const enabled = found.filter((i) => build.skillGroups[i]!.enabled);
  if (enabled.length) found = enabled;

  if (!found.length) {
    const available = build.skillGroups
      .map((g) => g.gems.find((gm) => !gm.isSupport)?.name ?? g.label)
      .filter(Boolean);
    throw new Error(
      `Skill "${query}" not found in PoB skill groups. Available active skills: ${available.length ? available.join(", ") : "none"}.`,
    );
  }

  // Several groups can hold the skill (granted copies, triggers): the main group, else the most supported one.
  const supportCount = (i: number) => build.skillGroups[i]!.gems.filter((gm) => gm.isSupport && gm.enabled).length;
  const isMain = build.mainSkillGroup != null && found.includes(build.mainSkillGroup);
  const idx = isMain ? build.mainSkillGroup! : found.reduce((best, i) => (supportCount(i) > supportCount(best) ? i : best));
  const choice = `Group ${idx + 1} of ${build.skillGroups.length} (${isMain ? "main socket group" : "most supports"}, ${supportCount(idx)} supports)${found.length > 1 ? `; ${found.length} groups contain "${query}"` : ""}`;

  const group = build.skillGroups[idx]!;
  const matchedGem =
    group.gems.find((gm) => !gm.isSupport && gm.name.trim().toLowerCase() === qLower) ??
    group.gems.find((gm) => !gm.isSupport && gm.name.trim().toLowerCase().includes(qLower)) ??
    group.gems.find((gm) => gm.enabled && !gm.isSupport) ??
    group.gems.find((gm) => !gm.isSupport);

  return {
    targetIndex: idx,
    targetSkill: matchedGem?.name ?? group.label,
    targetGroup: group,
    choice,
  };
}

/**
 * Ranks legal PoE2 support gems (Tiers 1–5 + Lineage) for a build's main skill or any specified `skill_name`.
 *
 * PoE2 1.0 rules (since 0.3):
 * - Standard tiered supports (Tiers 1–5) may be socketed across multiple different skills
 *   on any class/ascendancy (subject to same-skill / same-family uniqueness and +5 Str/Dex/Int
 *   attribute requirement per socketed support of that colour).
 * - Lineage Supports remain limited to 1 copy per character across all skills.
 */
export function rankSupportGems(
  build: ParsedPobBuild,
  opts: { skill_name?: string; tags?: string[]; top?: number } = {},
): SupportSweepResult {
  const { targetIndex, targetSkill, targetGroup, choice } = resolveTargetSkillGroup(build, opts.skill_name);

  const usedInTarget = new Set<string>();
  const usedElsewhere = new Set<string>();
  const usedElsewhereRaw = new Set<string>();
  const removedDetected = new Set<string>();
  const socketedSupports: string[] = [];

  build.skillGroups.forEach((g, idx) => {
    const isTarget = targetGroup ? idx === targetIndex : g.gems.some((gm) => gm.name === targetSkill);
    if (!isTarget && !g.enabled) return;
    for (const gm of g.gems) {
      if (!gm.isSupport || !gm.enabled) continue;
      const lower = stripSupportSuffix(gm.name);
      if (REMOVED_SUPPORT_SET_1_0.has(lower)) {
        removedDetected.add(gm.name);
      }
      const norm = normalizeSupportName(gm.name);
      if (isTarget) {
        usedInTarget.add(lower);
        usedInTarget.add(norm);
        socketedSupports.push(gm.name);
      } else {
        usedElsewhere.add(lower);
        usedElsewhere.add(norm);
        usedElsewhereRaw.add(lower);
      }
    }
  });

  const isHeraldOfIce = /\bherald\s+of\s+ice\b/i.test(targetSkill);
  const isSnipe = /\bsnipe\b/i.test(targetSkill);
  const hintText = `${targetSkill} ${build.className} ${build.ascendancy} ${(opts.tags ?? []).join(" ")}`.toLowerCase();
  const attackHintText = hintText.replace(/\b(?:blade vortex|ethereal knives|blade plunge|herald of ice)\b/gi, "");
  const inferredTags = new Set<string>(opts.tags ?? []);
  if (
    !isHeraldOfIce &&
    /bow|arrow|snipe|spear|dagger|sword|blade|parry|slam|cyclone|strike|shot|slash|skewer|worldcutter|eviscerate|perforate|lash|duelist|knight|master at arms|infiltrator|trap|shattering spite|molten forge|blood rage|grenade|bolt|rounds|shards|ballista|sunder|fissure|flurry|assault|twister/i.test(
      attackHintText,
    )
  ) {
    inferredTags.add("attack");
  }
  if (
    /spark|arc|frost|fireball|essence drain|contagion|comet|spell|totem|blade vortex|ethereal knives|blade plunge|exsanguinate|dominate|grim pillars|skyfall|spirits of solerai|soul extraction/i.test(
      hintText,
    )
  ) {
    inferredTags.add("spell");
  }
  if (/poison|chaos|assassin|chayula|lich|viper|cobra|pestilent|decay|infiltrator|shadow|soul extraction/i.test(hintText)) {
    inferredTags.add("chaos");
  }
  if (/lightning|fire|cold|ice|frost|elemental|storm|deadeye|shattering spite|molten forge/i.test(hintText)) {
    inferredTags.add("elemental");
  }
  if (/cold|ice|frost|freeze|chill|glacial|shatter|herald of ice/i.test(hintText)) {
    inferredTags.add("cold");
  }
  if (/fire|ignite|combustion|molten forge|infernal/i.test(hintText)) {
    inferredTags.add("fire");
  }
  if (/phys|bleed|haemorrhage|skewer|eviscerate|perforate|titan|warbringer|duelist|knight|master at arms|ritualist|blood rage|blade vortex|ethereal knives|blade plunge/i.test(hintText)) {
    inferredTags.add("physical");
  }
  if (/bleed|haemorrhage|blood rage|blood reave|gouge/i.test(hintText)) {
    inferredTags.add("bleed");
  }
  if (/raging spirits|skeletal|summon|zombie|spectre|unearth|hound|minion|infernalist|lich/i.test(hintText)) {
    inferredTags.add("minion");
  }
  if (/\btrap\b/i.test(hintText)) inferredTags.add("trap");
  if (/\b(?:sword|blade)\b/i.test(attackHintText)) inferredTags.add("sword");
  if (/\bdagger\b/i.test(hintText)) inferredTags.add("dagger");
  if (/\b(?:assassin|crit)\b/i.test(hintText)) inferredTags.add("crit");
  if (isSnipe || /channell?ing/i.test(hintText)) {
    inferredTags.add("channelling");
    inferredTags.add("perfect_timing");
  }
  if (/arrow|shot|bow|snipe|barrage|spear|lance|spark|fireball|projectile/i.test(hintText)) {
    inferredTags.add("projectile");
  }
  if (/herald of|ice shot|nova|explosion|blast|aoe|area|slam|rain|cascade|storm/i.test(hintText)) {
    inferredTags.add("aoe");
  }
  if (isHeraldOfIce) {
    inferredTags.add("herald");
  }

  const mechanics_notes: string[] = [];
  const warnings: string[] = [];
  const isGranted = targetGroup ? isAutoScaledGrantedSkill(targetGroup, targetSkill) : false;
  if (isGranted) {
    mechanics_notes.push(
      `${targetSkill} is an Ascendancy- or item-granted skill (${targetGroup?.source ?? "granted"}): its support sockets scale automatically with character level and CANNOT take Jeweller's Orbs.`,
    );
  }

  if (isHeraldOfIce) {
    const hasPolcirkeln = build.items.some((i) => /polcirkeln/i.test(`${i.name} ${i.base}`));
    const hasHeraldOfThunder = build.skillGroups.some(
      (g) => g.enabled && g.gems.some((gm) => gm.enabled && !gm.isSupport && /herald of thunder/i.test(gm.name)),
    );
    if (hasPolcirkeln || hasHeraldOfThunder) {
      const reasons = [
        hasPolcirkeln ? "Polcirkeln (shatters Chilled enemies)" : null,
        hasHeraldOfThunder ? "Herald of Thunder shock-chaining" : null,
      ]
        .filter(Boolean)
        .join(" and ");
      warnings.push(
        `Elemental Focus blocks Chill and Shock on Herald of Ice, which breaks ${reasons} — avoid Elemental Focus on Herald of Ice in this setup.`,
      );
    } else {
      mechanics_notes.push(
        "Herald of Ice's explosion is hard-coded to never freeze in PoE2 1.0.0, so Elemental Focus (+25% more Elemental Damage) is optimal with no freeze downside (unless Polcirkeln or Herald of Thunder shock-chaining is used).",
      );
    }
  }

  const hasBowEquipped = build.items.some((i) => /\bbow\b/i.test(i.base) && !/\bcrossbow\b/i.test(i.base));
  const isBowSkill =
    /\b(?:bow|arrow|snipe|barrage|quiver|rain of arrows|tornado shot|spiral volley|toxic domain|freezing salvo)\b/i.test(
      hintText.replace(/\bcrossbow\b/gi, ""),
    ) ||
    (hasBowEquipped && !/\b(?:sword|dagger|axe|mace|slam|strike|eviscerate|sandblast|shock and awe)\b/i.test(targetSkill));
  const profile = {
    fire: inferredTags.has("fire"),
    freezes: inferredTags.has("cold") && !isHeraldOfIce,
    combo: !inferredTags.has("projectile"),
    bow: isBowSkill,
  };
  const filtered = POE2_SUPPORT_CATALOG.map((cand) => {
    const lc = cand.name.toLowerCase();
    if (REMOVED_SUPPORT_SET_1_0.has(lc)) {
      return { ...cand, legal: false, blocked_reason: "Removed from PoE2 1.0" };
    }
    const norm = normalizeSupportName(cand.name);
    const inTarget = usedInTarget.has(lc) || usedInTarget.has(norm);
    const isLineage = cand.tier === "Lineage";
    const elsewhere = isLineage && (usedElsewhere.has(lc) || usedElsewhere.has(norm));
    const tagFit = inferredTags.size === 0 || cand.tags.some((t) => inferredTags.has(t));
    const misfit = supportMisfit(cand.notes, cand.tags, profile);
    const legal = !inTarget && !elsewhere && tagFit && !misfit;
    return {
      ...cand,
      legal,
      ...(inTarget
        ? { blocked_reason: `Already socketed in ${targetSkill} (or same support family)` }
        : elsewhere
          ? { blocked_reason: "PoE2 Lineage Support limit: already used in another skill group (1 copy per character)" }
          : !tagFit
            ? { blocked_reason: "Tag mismatch" }
            : misfit
              ? { blocked_reason: misfit }
              : {}),
    };
  })
    .filter((r) => r.legal || r.blocked_reason?.startsWith("PoE2"))
    .sort((a, b) => (a.legal === b.legal ? b.moreDpsPct - a.moreDpsPct : a.legal ? -1 : 1));

  const topLimit = opts.top ?? 10;
  const legalRecs = filtered.filter((r) => r.legal);
  const blockedRecs = filtered.filter((r) => !r.legal);
  const legalSlots = Math.max(0, topLimit - blockedRecs.length);
  const setupHint = pobSetupCommand();
  warnings.push(`${ENGINE_REQUIRED_WARNING_PREFIX} — listing legal candidates without guessed % multipliers. Setup: ${setupHint}`);
  const ranked: SupportRecommendation[] = [...legalRecs.slice(0, legalSlots), ...blockedRecs.slice(0, topLimit)].map(
    ({ moreDpsPct: _moreDpsPct, ...rest }) => ({
      ...rest,
      dps_source: "unverified_heuristic" as const,
      provisional: true,
      dps_delta_pct: null,
      ehp_delta_pct: null,
      mana_cost_delta: null,
      life_cost_delta: null,
      caveat: OFFLINE_HEURISTIC_CAVEAT,
    }),
  );

  return {
    main_skill: targetSkill,
    target_skill: targetSkill,
    skill_group_index: targetIndex,
    ...(choice ? { skill_group_choice: choice } : {}),
    calculation: "pob_engine_required",
    dps_source: "unverified_heuristic",
    provisional: true,
    caveat: OFFLINE_HEURISTIC_CAVEAT,
    setup_hint: setupHint,
    ...(targetGroup?.source ? { skill_source: targetGroup.source } : {}),
    ...(isGranted ? { is_granted_skill: true } : {}),
    ...(socketedSupports.length > 0 ? { socketed_supports: socketedSupports } : {}),
    ascendancy: build.ascendancy,
    duplicate_supports_allowed: true,
    already_used_elsewhere: [...usedElsewhereRaw],
    ...(removedDetected.size > 0 ? { removed_supports_detected: [...removedDetected] } : {}),
    ...(mechanics_notes.length > 0 ? { mechanics_notes } : {}),
    ...(warnings.length > 0 ? { warnings } : {}),
    recommendations: ranked,
  };
}

export interface EngineCostFields {
  mana_cost?: number;
  life_cost?: number;
  ManaCost?: number;
  LifeCost?: number;
}

export interface EngineSupports {
  base: { dps: number; ehp: number } & EngineCostFields;
  skill?: string;
  skill_tags?: string;
  current?: unknown;
  candidates?: unknown;
  swaps?: unknown;
  after_all_swaps?: { dps: number; ehp: number };
  only_under_a_condition?: unknown;
}

export interface EngineSupportCandidate {
  name: string;
  replaces?: string;
  stats: { dps: number; ehp: number } & EngineCostFields;
  lineage: boolean;
  description?: string;
  tags?: string;
  not_calculated?: string[];
  nothing_calculated?: boolean;
  mana_cost_delta?: number;
  life_cost_delta?: number;
}

const pickCost = (obj: EngineCostFields | undefined, kind: "mana" | "life"): number | undefined => {
  if (!obj) return undefined;
  const val = kind === "mana" ? (obj.mana_cost ?? obj.ManaCost) : (obj.life_cost ?? obj.LifeCost);
  return typeof val === "number" && Number.isFinite(val) ? val : undefined;
};

const computeCostDelta = (
  explicitDelta: number | undefined,
  candStats: EngineCostFields | undefined,
  baseStats: EngineCostFields | undefined,
  kind: "mana" | "life",
  round: (n: number) => number,
): number | null => {
  if (typeof explicitDelta === "number" && Number.isFinite(explicitDelta)) return round(explicitDelta);
  const candCost = pickCost(candStats, kind);
  const baseCost = pickCost(baseStats, kind);
  if (candCost !== undefined && baseCost !== undefined) return round(candCost - baseCost);
  return null;
};

const tierOf = (name: string, lineage: boolean): SupportGemCandidate["tier"] | undefined => {
  if (lineage) return "Lineage";
  const roman = ["I", "II", "III", "IV", "V"].indexOf(name.match(/ (I|II|III|IV|V)$/)?.[1] ?? "");
  return roman >= 0 ? ((roman + 1) as 1 | 2 | 3 | 4 | 5) : undefined;
};

/**
 * `rankSupportGems` with real `[PoB calc]` numbers: PoB2 LuaJIT swaps every support that can legally support the
 * skill into its socket group, in place of the weakest one. Without the engine an unsimulated offline fallback is
 * returned, explicitly tagged `dps_source: "unverified_heuristic"` and `provisional: true`.
 */
export async function rankSupportGemsWithEngine(
  codeOrXml: string,
  opts: {
    skill_name?: string;
    tags?: string[];
    top?: number;
    variants?: boolean;
    env?: Record<string, string | undefined>;
    engine?: SupportEngineRunner;
  } = {},
): Promise<SupportSweepResult> {
  const xml = decodePobCodeToXml(codeOrXml);
  const build = parsePobBuild(xml);
  const estimate = rankSupportGems(build, opts);
  const group = build.skillGroups[estimate.skill_group_index];
  let raw: EngineSupports;
  try {
    if (!group) throw new Error("no skill group to analyse");
    const opArgs = {
      gems: group.gems.map((g) => g.name),
      source: group.source,
      skill: estimate.target_skill,
      ...(opts.variants !== undefined ? { variants: opts.variants } : {}),
    };
    raw = opts.engine
      ? await opts.engine.runOp<EngineSupports>("supports", xml, opArgs, { env: opts.env })
      : await runOp<EngineSupports>("supports", xml, opArgs, { env: opts.env });
  } catch (e) {
    const why = `PoB2 engine required — could not calculate support DPS/EHP deltas (${e instanceof Error ? e.message : String(e)}). Setup: ${pobSetupCommand()}`;
    return {
      ...estimate,
      calculation: "pob_engine_required",
      dps_source: "unverified_heuristic",
      provisional: true,
      caveat: OFFLINE_HEURISTIC_CAVEAT,
      setup_hint: pobSetupCommand(),
      warnings: [...(estimate.warnings ?? []), why],
    };
  }

  const tags = (raw.skill_tags ?? "").split(",").map((t) => t.trim()).filter(Boolean);
  const current = list<{
    name: string;
    dps_without: number;
    not_calculated?: string[];
    nothing_calculated?: boolean;
    condition_off?: string[];
    dps_percent_if_met?: number;
    utility?: boolean;
  }>(raw.current);
  const candidates = list<EngineSupportCandidate>(raw.candidates);
  const socketedText = current.map((c) => `${c.name} ${candidates.find((x) => x.name === c.name)?.description ?? ""}`).join(" ");
  const hasBowEquippedEngine = build.items.some((i) => /\bbow\b/i.test(i.base) && !/\bcrossbow\b/i.test(i.base));
  const engineIsBow =
    tags.some((t) => /^bow$/i.test(t)) ||
    /\b(?:bow|arrow|snipe|barrage|rain of arrows|tornado shot|spiral volley|toxic domain|freezing salvo)\b/i.test(
      estimate.target_skill.replace(/\bcrossbow\b/gi, ""),
    ) ||
    (tags.length === 0 && hasBowEquippedEngine);
  const profile = {
    fire: tags.includes("Fire"),
    // Ice Bite and Freeze pay off only while the skill can still Freeze.
    freezes: (tags.includes("Cold") && !/herald of ice/i.test(estimate.target_skill)) || /\bfreez|ice bite/i.test(socketedText),
    combo: /combo/i.test(socketedText),
    bow: engineIsBow,
  };

  const round1 = (n: number) => Math.round(n * 10) / 10;
  const measured = candidates
    .map((c) => ({ ...c, dps_delta_pct: round1(pctChange(c.stats.dps, raw.base.dps)), ehp_delta_pct: round1(pctChange(c.stats.ehp, raw.base.ehp)) }))
    .sort((a, b) => b.dps_delta_pct - a.dps_delta_pct || b.ehp_delta_pct - a.ehp_delta_pct || a.name.localeCompare(b.name));

  const elsewhereNorm = new Set(estimate.already_used_elsewhere.map((n) => normalizeSupportName(n)));
  const elsewhereRaw = new Set(estimate.already_used_elsewhere.map((n) => stripSupportSuffix(n)));
  const inTargetRaw = new Set((estimate.socketed_supports ?? []).map((n) => stripSupportSuffix(n)));
  const recommendations: SupportRecommendation[] = [];
  const excluded: NonNullable<SupportSweepResult["excluded"]> = [];
  const families = new Set<string>();
  for (const c of measured) {
    if (c.dps_delta_pct <= 0) break;
    const stripped = stripSupportSuffix(c.name);
    const normName = normalizeSupportName(c.name);
    const family = c.name.replace(/ (?:I|II|III|IV|V)$/, "");
    if (families.has(family)) continue;
    const gemTags = (c.tags ?? "").split(",").map((t) => t.trim()).filter(Boolean);
    const reason = REMOVED_SUPPORT_SET_1_0.has(stripped)
      ? "Removed from PoE2 1.0"
      : inTargetRaw.has(stripped)
        ? `Already socketed in ${estimate.target_skill} (or same support family)`
        : c.lineage && (elsewhereRaw.has(stripped) || elsewhereNorm.has(normName))
          ? "PoE2 Lineage Support limit: already used in another skill group (1 copy per character)"
          : supportMisfit(c.description ?? "", gemTags, profile);
    if (reason) {
      excluded.push({ name: c.name, dps_delta_pct: c.dps_delta_pct, reason });
      continue;
    }
    families.add(family);
    recommendations.push({
      name: c.name,
      ...(tierOf(c.name, c.lineage) !== undefined ? { tier: tierOf(c.name, c.lineage) } : {}),
      tags: gemTags,
      notes: c.description ?? "",
      legal: true,
      dps_source: "pob_luajit",
      provisional: false,
      dps_delta_pct: c.dps_delta_pct,
      ehp_delta_pct: c.ehp_delta_pct,
      mana_cost_delta: computeCostDelta(c.mana_cost_delta, c.stats, raw.base, "mana", round1),
      life_cost_delta: computeCostDelta(c.life_cost_delta, c.stats, raw.base, "life", round1),
      ...(c.replaces ? { replaces: c.replaces } : {}),
      ...(CONDITIONAL_SUPPORT_RE.test(c.description ?? "") ? { conditional: true as const } : {}),
      ...(c.not_calculated?.length ? { not_calculated: c.not_calculated } : {}),
      ...(c.nothing_calculated ? { nothing_calculated: true as const } : {}),
    });
  }
  // Gains that hold without upkeep come first (the sort is stable, so each half stays in DPS order).
  recommendations.sort((a, b) => Number(a.conditional ?? false) - Number(b.conditional ?? false));

  const shares = current.map((c) => ({
    name: c.name,
    dps_share_pct: round1(-pctChange(c.dps_without, raw.base.dps)) || 0,
    ...(c.not_calculated?.length ? { not_calculated: c.not_calculated } : {}),
    ...(c.nothing_calculated ? { nothing_calculated: true as const } : {}),
    ...(c.condition_off?.length ? { condition_off: c.condition_off } : {}),
    ...(typeof c.dps_percent_if_met === "number" ? { dps_percent_if_met: round1(c.dps_percent_if_met) } : {}),
    ...(c.utility ? { utility: true as const } : {}),
  }));
  const uncalculatedAll = shares.filter((c) => c.nothing_calculated).map((c) => c.name);
  const uncalculatedPartial = shares.filter((c) => !c.nothing_calculated && c.not_calculated?.length).map((c) => c.name);
  const condOffSupports = shares.filter((c) => c.condition_off?.length);
  const utilitySupports = shares
    .filter((c) => c.utility && !c.condition_off?.length && !c.nothing_calculated)
    .map((c) => c.name);
  const unmeasured = shares
    .filter(
      (c) =>
        c.dps_share_pct === 0 &&
        !c.nothing_calculated &&
        !c.not_calculated?.length &&
        !c.condition_off?.length &&
        !c.utility,
    )
    .map((c) => c.name);

  const excludedNames = new Set(excluded.map((e) => e.name.toLowerCase()));
  const rawSwaps = list<{
    from: string;
    to: string;
    dps_before?: number;
    dps_after?: number;
    dps_delta_pct: number;
    ehp_delta_pct?: number;
  }>(raw.swaps);
  const swaps = rawSwaps
    .filter(
      (s) =>
        s.from &&
        s.to &&
        !REMOVED_SUPPORT_SET_1_0.has(stripSupportSuffix(s.to)) &&
        !excludedNames.has(s.to.toLowerCase()),
    )
    .map((s) => ({
      from: s.from,
      to: s.to,
      ...(typeof s.dps_before === "number" ? { dps_before: s.dps_before } : {}),
      ...(typeof s.dps_after === "number" ? { dps_after: s.dps_after } : {}),
      dps_delta_pct: round1(s.dps_delta_pct),
      ...(typeof s.ehp_delta_pct === "number" ? { ehp_delta_pct: round1(s.ehp_delta_pct) } : {}),
    }));
  const afterAllSwaps =
    swaps.length > 0 && raw.after_all_swaps && swaps.length === rawSwaps.length
      ? {
          dps: raw.after_all_swaps.dps,
          ehp: raw.after_all_swaps.ehp,
          dps_delta_pct: round1(pctChange(raw.after_all_swaps.dps, raw.base.dps)),
          ehp_delta_pct: round1(pctChange(raw.after_all_swaps.ehp, raw.base.ehp)),
        }
      : swaps.length > 0 && typeof swaps[swaps.length - 1]!.dps_after === "number"
        ? {
            dps: swaps[swaps.length - 1]!.dps_after!,
            ehp: raw.base.ehp,
            dps_delta_pct: round1(pctChange(swaps[swaps.length - 1]!.dps_after!, raw.base.dps)),
            ehp_delta_pct: 0,
          }
        : undefined;

  const rawOnlyCond = list<{
    name: string;
    dps_delta_pct: number;
    replaces?: string;
    conditions?: string[];
    notes?: string;
  }>(raw.only_under_a_condition);
  const onlyUnderACondition = rawOnlyCond
    .filter((c) => c.name && !REMOVED_SUPPORT_SET_1_0.has(stripSupportSuffix(c.name)))
    .map((c) => ({
      name: c.name,
      dps_delta_pct: round1(c.dps_delta_pct),
      ...(c.replaces ? { replaces: c.replaces } : {}),
      ...(c.conditions?.length ? { conditions: c.conditions } : {}),
      ...(c.notes ? { notes: c.notes } : {}),
    }));

  const notes = [
    ...(raw.skill && raw.skill !== estimate.target_skill ? [`Path of Building calculated this group's ${raw.skill}.`] : []),
    "Ranked by PoB: each support is swapped in for the weakest socketed one (or the one of its family). PoB assumes a support's own condition (charges, range) is always met: those are marked conditional and listed last.",
    ...(uncalculatedAll.length
      ? [`PoB2 has no calculation for ${uncalculatedAll.join(", ")} (nothing_calculated: true): its true value is unknown — do NOT treat it as 0% DPS or safe to drop.`]
      : []),
    ...(uncalculatedPartial.length
      ? [`PoB2 cannot calculate some effect(s) on ${uncalculatedPartial.join(", ")} (see not_calculated): its measured DPS share understates its full value.`]
      : []),
    ...(condOffSupports.length
      ? [
          `Unticked Config condition(s) affect ${condOffSupports
            .map((c) => {
              const ifMet = c.dps_percent_if_met !== undefined ? ` (up to ${c.dps_percent_if_met > 0 ? "+" : ""}${c.dps_percent_if_met}% DPS if met)` : "";
              return `${c.name} [${c.condition_off!.join(", ")}]${ifMet}`;
            })
            .join("; ")} — locked from automatic replacement.`,
        ]
      : []),
    ...(utilitySupports.length
      ? [`${utilitySupports.join(", ")} flagged as utility (< 0.5% DPS share) — locked from automatic replacement.`]
      : []),
    ...(unmeasured.length
      ? [`PoB counts no DPS for ${unmeasured.join(", ")} (utility, or a condition not ticked in Config), so it is not picked for replacement. Judge that slot yourself.`]
      : []),
    ...(recommendations.length ? [] : ["No legal support that fits raises DPS over the current setup."]),
  ];
  const { setup_hint: _setupHint, caveat: _caveat, warnings: estimateWarnings, ...baseEstimate } = estimate;
  const warnings = (estimateWarnings ?? []).filter(
    (w) => !w.startsWith(ENGINE_REQUIRED_WARNING_PREFIX),
  );
  return {
    ...baseEstimate,
    calculation: "pob_engine",
    dps_source: "pob_luajit",
    provisional: false,
    mechanics_notes: [...(baseEstimate.mechanics_notes ?? []), ...notes],
    ...(warnings.length > 0 ? { warnings } : {}),
    current_supports: shares,
    ...(swaps.length > 0 ? { swaps } : {}),
    ...(afterAllSwaps ? { after_all_swaps: afterAllSwaps } : {}),
    ...(onlyUnderACondition.length > 0 ? { only_under_a_condition: onlyUnderACondition } : {}),
    ...(excluded.length ? { excluded: excluded.slice(0, 8) } : {}),
    recommendations: recommendations.slice(0, opts.top ?? 10),
  };
}
