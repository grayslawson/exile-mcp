import type { ParsedPobBuild, PobSkillGroup } from "./parser.js";

export interface SupportGemCandidate {
  name: string;
  tier: 1 | 2 | 3 | 4 | 5 | "Lineage";
  tags: string[];
  moreDpsPct: number;
  manaCostMult: number;
  notes: string;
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
  "Lighting Penetration",
  "Lightning Penetration",
  "Glaciation",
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
  { name: "Arcane Tempo", tier: 1, tags: ["spell"], moreDpsPct: 25, manaCostMult: 1.0, notes: "+25% more Cast Speed (0 mana mult)" },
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
  { name: "Elemental Penetration", tier: 2, tags: ["elemental", "spell", "attack"], moreDpsPct: 22, manaCostMult: 1.2, notes: "New 1.0.0 Support — unified Elemental Penetration (replaces Fire/Cold/Lightning Penetration; DPS estimate is provisional)" },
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
  { name: "Find Weakness", tier: 2, tags: ["attack", "spell", "crit"], moreDpsPct: 22, manaCostMult: 1.1, notes: "1.0.0 (renamed from Ambush): Inflicts 5 Critical Weakness on Hit against Full Life enemies (provisional DPS estimate)" },
  { name: "Feeding Frenzy II", tier: 2, tags: ["minion"], moreDpsPct: 35, manaCostMult: 1.2, notes: "1.0.0: Minions deal +35% more Damage (up from 30%) and take 30% more Damage (up from 15%)" },
  { name: "Withering Touch", tier: 2, tags: ["chaos", "dot", "attack", "spell"], moreDpsPct: 25, manaCostMult: 1.2, notes: "1.0.0: Removed 25% less Damage penalty; applies Withered on Hit (provisional DPS estimate)" },
  { name: "Chain I", tier: 1, tags: ["attack", "spell"], moreDpsPct: 15, manaCostMult: 1.1, notes: "1.0.0: Chain damage penalty no longer applies to the first hit, only chains (provisional DPS estimate)" },
  { name: "Chain II", tier: 2, tags: ["attack", "spell"], moreDpsPct: 18, manaCostMult: 1.15, notes: "1.0.0: Chain damage penalty no longer applies to the first hit, only chains (provisional DPS estimate)" },
  { name: "Chain III", tier: 3, tags: ["attack", "spell"], moreDpsPct: 20, manaCostMult: 1.2, notes: "1.0.0: Chain damage penalty no longer applies to the first hit, only chains (provisional DPS estimate)" },
  { name: "Combustion", tier: 3, tags: ["elemental", "fire", "ignite", "spell", "attack"], moreDpsPct: 22, manaCostMult: 1.2, notes: "1.0.0 game data: Supports Attacks; killing an Ignited enemy imbues your Attacks with Fire damage (provisional DPS estimate)" },
  { name: "Decay", tier: 2, tags: ["chaos", "dot", "spell", "attack"], moreDpsPct: 22, manaCostMult: 1.2, notes: "1.0.0 game data: Supports Skills that Hit, inflicting Decay Chaos DoT (provisional DPS estimate)" },
  { name: "Decaying Hex", tier: 3, tags: ["chaos", "dot", "spell"], moreDpsPct: 20, manaCostMult: 1.3, notes: "1.0.0 game data & PoB v0.25.0: Supports Curse Skills; triggers Profane Decay debuff inflicting Chaos DoT (1.30x cost; provisional DPS estimate)" },
  { name: "Sand and Death", tier: 3, tags: ["physical", "bleed", "attack", "dagger", "sword"], moreDpsPct: 26, manaCostMult: 1.2, notes: "1.0.0 game data: Supports Melee Skills that Hit; grants Sand-Ingrained on killing a Blinded enemy (provisional DPS estimate)" },
  { name: "Blood Reave", tier: 4, tags: ["physical", "bleed", "attack", "sword"], moreDpsPct: 24, manaCostMult: 1.2, notes: "1.0.0 game data: Supports Melee Attacks; grants Blood-Soaked on killing a Bleeding target, cannot inflict Bleeding (provisional DPS estimate)" },
  { name: "Gouge", tier: 2, tags: ["physical", "bleed", "attack", "dagger", "sword"], moreDpsPct: 22, manaCostMult: 1.2, notes: "1.0.0 game data: Supports Attacks you use yourself that Hit; carves Flesh Chunks when inflicting Bleeding (provisional DPS estimate)" },
  { name: "Open Wound", tier: 1, tags: ["physical", "bleed", "attack"], moreDpsPct: 22, manaCostMult: 1.2, notes: "1.0.0 game data: Supports Attacks that Hit; targets take increased Physical damage while Bleeding from supported skills (provisional DPS estimate)" },
  { name: "Open Wound II", tier: 5, tags: ["physical", "bleed", "attack"], moreDpsPct: 28, manaCostMult: 1.2, notes: "1.0.0 game data: Increases Bleeding duration and Physical damage taken while Bleeding lasts (provisional DPS estimate)" },
  { name: "First Blood", tier: 1, tags: ["physical", "bleed", "attack"], moreDpsPct: 20, manaCostMult: 1.1, notes: "1.0.0 game data: Supports Attacks that Hit; far more likely to inflict Bleeding on hitting full Life targets (provisional DPS estimate)" },
  { name: "Impaling Blade", tier: 1, tags: ["physical", "attack", "sword", "dagger"], moreDpsPct: 22, manaCostMult: 1.2, notes: "1.0.0 game data: Impaling Blade I–III; periodically erupts a sword on hitting in front of you (II/III also Impale; provisional DPS estimate)" },
  { name: "Rearm I", tier: 1, tags: ["trap", "hazard", "attack", "spell"], moreDpsPct: 18, manaCostMult: 1.1, notes: "1.0.0 game data & PoB v0.25.0: Supports Hazard skills (including Traps); 20% chance to rearm Hazards after triggering (1.10x cost)" },
  { name: "Rearm II", tier: 2, tags: ["trap", "hazard", "attack", "spell"], moreDpsPct: 26, manaCostMult: 1.1, notes: "1.0.0 game data & PoB v0.25.0: Supports Hazard skills (including Traps); 30% chance to rearm Hazards after triggering (1.10x cost)" },
  { name: "Calculated Traps", tier: 4, tags: ["trap", "attack", "spell"], moreDpsPct: 27, manaCostMult: 1.2, notes: "1.0.0 game data: Prevents proximity trigger and makes Traps detonatable by Detonators, dealing more Damage (provisional DPS estimate)" },
  { name: "Multitrap", tier: 4, tags: ["trap", "attack", "spell"], moreDpsPct: 22, manaCostMult: 1.2, notes: "1.0.0 game data: Throws an additional Trap per cast for less per-trap damage, spending a Cooldown use per trap (provisional DPS estimate)" },
  { name: "Planned Fuse", tier: 5, tags: ["trap", "aoe"], moreDpsPct: 20, manaCostMult: 1.1, notes: "1.0.0 game data: Supports Grenade Skills; makes grenades Detonatable with more damage and limits active grenades (provisional DPS estimate)" },
  { name: "Conceal", tier: 1, tags: ["chaos", "poison", "trap", "dagger"], moreDpsPct: 20, manaCostMult: 1.1, notes: "1.0.0 game data: Supports Skills that grant Stealth, causing them to grant Darkness when they do (provisional DPS estimate)" },
  { name: "Rakiata's Flow", tier: "Lineage", tags: ["elemental", "spell", "attack", "endgame"], moreDpsPct: 34, manaCostMult: 1.35, notes: "1.0.0 Lineage Support — supports Empowered Spells or Attacks only (inverts target elemental resistances; DPS estimate is provisional)" },
  { name: "Tasalio's Rhythm", tier: "Lineage", tags: ["spell", "attack", "endgame"], moreDpsPct: 30, manaCostMult: 1.3, notes: "1.0.0 Lineage Support — +15% more Damage per stack up to 3 stacks (+45% max), -50% Perfect Timing window per stack" },
  { name: "Vorana's Siege", tier: "Lineage", tags: ["spell", "attack", "endgame"], moreDpsPct: 25, manaCostMult: 1.25, notes: "1.0.0 Lineage Support — +25% more Damage with Hits against Isolated targets (up from 20%)" },
  { name: "Sin's Lament", tier: "Lineage", tags: ["chaos", "dot", "poison", "attack", "spell", "endgame"], moreDpsPct: 32, manaCostMult: 1.3, notes: "1.0.0 game data Lineage Support: Projectiles always Fork when hitting a Frozen target, cannot build up Freeze themselves (provisional DPS estimate)" },
  { name: "Solerai's Spite", tier: "Lineage", tags: ["elemental", "fire", "spell", "attack", "endgame"], moreDpsPct: 30, manaCostMult: 1.3, notes: "1.0.0 game data Lineage Support: Self-cast Hit Spells consume Ignite to create Solerai's Sun spreading Ignite (provisional DPS estimate)" },
  { name: "Greatwolf's Bane", tier: "Lineage", tags: ["physical", "bleed", "attack", "endgame"], moreDpsPct: 30, manaCostMult: 1.3, notes: "1.0.0 game data Lineage Support: Generating an Endurance Charge buffs next Attacks to trigger Bloodmoon Beams (provisional DPS estimate)" },
  { name: "Hyrri's Draw", tier: "Lineage", tags: ["attack", "elemental", "endgame"], moreDpsPct: 29, manaCostMult: 1.3, notes: "1.0.0 game data Lineage Support: Bow Attacks fire extra Projectiles at lower Attack & Projectile Speed (provisional DPS estimate)" },
  { name: "Innocence's Ambition", tier: "Lineage", tags: ["elemental", "fire", "spell", "attack", "endgame"], moreDpsPct: 29, manaCostMult: 1.3, notes: "1.0.0 game data Lineage Support: Initial Projectiles always Pierce Ignited targets, cannot inflict Ignite themselves (provisional DPS estimate)" },
  { name: "Ngamahu's Fire", tier: "Lineage", tags: ["elemental", "fire", "attack", "endgame"], moreDpsPct: 28, manaCostMult: 1.3, notes: "1.0.0 game data Lineage Support: Self-cast Fire Spells consume an Endurance Charge for a powerful Ancestral Boost (provisional DPS estimate)" },
  { name: "Meginord's Pride", tier: "Lineage", tags: ["physical", "attack", "endgame"], moreDpsPct: 28, manaCostMult: 1.3, notes: "1.0.0 game data Lineage Support: Self-used Melee Attacks gain a Glory requirement, deal more Damage, and inflict Sundered Armour on Fully Broken Armour (provisional DPS estimate)" },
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
  recommendations: Array<SupportGemCandidate & { legal: boolean; blocked_reason?: string }>;
}

const RENAMED_SUPPORTS_1_0: Readonly<Record<string, string>> = {
  ambush: "find weakness",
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
): { targetIndex: number; targetSkill: string; targetGroup?: PobSkillGroup } {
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

  // 1. Exact case-insensitive match (preferring enabled groups)
  let idx = build.skillGroups.findIndex((g) => g.enabled && activeMatches(g, (n) => n.trim().toLowerCase() === qLower));
  if (idx < 0) {
    idx = build.skillGroups.findIndex((g) => activeMatches(g, (n) => n.trim().toLowerCase() === qLower));
  }
  // 2. Substring match (preferring enabled groups)
  if (idx < 0) {
    idx = build.skillGroups.findIndex((g) => g.enabled && activeMatches(g, (n) => n.trim().toLowerCase().includes(qLower)));
  }
  if (idx < 0) {
    idx = build.skillGroups.findIndex((g) => activeMatches(g, (n) => n.trim().toLowerCase().includes(qLower)));
  }

  if (idx < 0) {
    const available = build.skillGroups
      .map((g) => g.gems.find((gm) => !gm.isSupport)?.name ?? g.label)
      .filter(Boolean);
    throw new Error(
      `Skill "${query}" not found in PoB skill groups. Available active skills: ${available.length ? available.join(", ") : "none"}.`,
    );
  }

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
  const { targetIndex, targetSkill, targetGroup } = resolveTargetSkillGroup(build, opts.skill_name);

  const usedInTarget = new Set<string>();
  const usedElsewhere = new Set<string>();
  const usedElsewhereRaw = new Set<string>();
  const removedDetected = new Set<string>();
  const socketedSupports: string[] = [];

  build.skillGroups.forEach((g, idx) => {
    const isTarget = targetGroup ? idx === targetIndex : g.gems.some((gm) => gm.name === targetSkill);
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

  const filtered = POE2_SUPPORT_CATALOG.map((cand) => {
    const lc = cand.name.toLowerCase();
    const norm = normalizeSupportName(cand.name);
    const inTarget = usedInTarget.has(lc) || usedInTarget.has(norm);
    const isLineage = cand.tier === "Lineage";
    const elsewhere = isLineage && (usedElsewhere.has(lc) || usedElsewhere.has(norm));
    const tagFit = inferredTags.size === 0 || cand.tags.some((t) => inferredTags.has(t));
    const legal = !inTarget && !elsewhere && tagFit;
    return {
      ...cand,
      legal,
      ...(inTarget
        ? { blocked_reason: `Already socketed in ${targetSkill} (or same support family)` }
        : elsewhere
          ? { blocked_reason: "PoE2 Lineage Support limit: already used in another skill group (1 copy per character)" }
          : !tagFit
            ? { blocked_reason: "Tag mismatch" }
            : {}),
    };
  })
    .filter((r) => r.legal || r.blocked_reason?.startsWith("PoE2"))
    .sort((a, b) => (a.legal === b.legal ? b.moreDpsPct - a.moreDpsPct : a.legal ? -1 : 1));

  const topLimit = opts.top ?? 10;
  const legalRecs = filtered.filter((r) => r.legal);
  const blockedRecs = filtered.filter((r) => !r.legal);
  const legalSlots = Math.max(0, topLimit - blockedRecs.length);
  const ranked = [...legalRecs.slice(0, legalSlots), ...blockedRecs.slice(0, topLimit)];

  return {
    main_skill: targetSkill,
    target_skill: targetSkill,
    skill_group_index: targetIndex,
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
