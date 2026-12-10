import type { AffixSide, CraftOddsResult, ModPoolSpec, ModTierSpec } from "../types.js";

export const LEVER_MIN_LEVEL: Record<string, number> = {
  transmute: 0,
  orb_of_transmutation: 0,
  transmutation: 0,
  transmutation_orb: 0,
  transmute_greater: 44,
  greater_transmute: 44,
  greater_transmutation: 44,
  greater_transmutation_orb: 44,
  greater_orb_of_transmutation: 44,
  transmute_perfect: 70,
  perfect_transmute: 70,
  perfect_transmutation: 70,
  perfect_transmutation_orb: 70,
  perfect_orb_of_transmutation: 70,
  augment: 0,
  orb_of_augmentation: 0,
  augmentation: 0,
  augmentation_orb: 0,
  augment_greater: 44,
  greater_augment: 44,
  greater_augmentation: 44,
  greater_augmentation_orb: 44,
  greater_orb_of_augmentation: 44,
  augment_perfect: 70,
  perfect_augment: 70,
  perfect_augmentation: 70,
  perfect_augmentation_orb: 70,
  perfect_orb_of_augmentation: 70,
  regal: 0,
  regal_orb: 0,
  regal_greater: 35,
  greater_regal: 35,
  greater_regal_orb: 35,
  regal_perfect: 50,
  perfect_regal: 50,
  perfect_regal_orb: 50,
  alchemy: 0,
  alchemy_orb: 0,
  orb_of_alchemy: 0,
  chaos: 0,
  chaos_orb: 0,
  chaos_greater: 35,
  greater_chaos: 35,
  greater_chaos_orb: 35,
  chaos_perfect: 50,
  perfect_chaos: 50,
  perfect_chaos_orb: 50,
  exalt: 0,
  exalted: 0,
  exalt_orb: 0,
  exalted_orb: 0,
  exalt_greater: 35,
  greater_exalt: 35,
  greater_exalted: 35,
  greater_exalt_orb: 35,
  greater_exalted_orb: 35,
  exalt_perfect: 50,
  perfect_exalt: 50,
  perfect_exalted: 50,
  perfect_exalt_orb: 50,
  perfect_exalted_orb: 50,
  desecrate: 0,
  preserved_bone: 0,
  ancient_bone: 40,
};

/**
 * Community-estimate weight multiplier scaling per 1% Catalyst quality consumed by
 * Omen of Catalysing Exaltation: `1 + 0.2 * quality` (5x at 20% quality, 9x at 40% Breach Ring quality,
 * up to 11x at the PoE2 1.0.0 50% hard quality cap with Essence of the Breach).
 */
export const CATALYST_QUALITY_MULTIPLIER_PER_PCT = 0.2;

export interface CatalystSpec {
  id: string;
  name: string;
  modifierLabel: string;
  tags: readonly string[];
  /** Whether this corresponds to a real Breach Catalyst item in PoE2 (vs generic tag filter). */
  isRealCatalyst: boolean;
  aliases: readonly string[];
}

export const CATALYST_SPECS: readonly CatalystSpec[] = [
  {
    id: "flesh",
    name: "Flesh Catalyst",
    modifierLabel: "Life Modifiers",
    tags: ["life"],
    isRealCatalyst: true,
    aliases: ["flesh", "flesh_catalyst", "life", "life_modifiers", "life_modifier"],
  },
  {
    id: "neural",
    name: "Neural Catalyst",
    modifierLabel: "Mana Modifiers",
    tags: ["mana"],
    isRealCatalyst: true,
    aliases: ["neural", "neural_catalyst", "mana", "mana_modifiers", "mana_modifier"],
  },
  {
    id: "carapace",
    name: "Carapace Catalyst",
    modifierLabel: "Defence Modifiers",
    tags: ["armour", "evasion", "energy_shield"],
    isRealCatalyst: true,
    aliases: [
      "carapace",
      "carapace_catalyst",
      "defence",
      "defense",
      "defences",
      "defenses",
      "defence_modifiers",
      "defense_modifiers",
      "armour",
      "evasion",
      "energy_shield",
      "es",
    ],
  },
  {
    id: "uul_netol",
    name: "Uul-Netol's Catalyst",
    modifierLabel: "Physical Modifiers",
    tags: ["physical"],
    isRealCatalyst: true,
    aliases: [
      "uul_netol",
      "uulnetol",
      "uul_netols",
      "uul_netol_s",
      "uul_netol_catalyst",
      "uul_netols_catalyst",
      "uul_netol_s_catalyst",
      "physical",
      "phys",
      "physical_modifiers",
    ],
  },
  {
    id: "xoph",
    name: "Xoph's Catalyst",
    modifierLabel: "Fire Modifiers",
    tags: ["fire"],
    isRealCatalyst: true,
    aliases: ["xoph", "xophs", "xoph_s", "xoph_catalyst", "xophs_catalyst", "xoph_s_catalyst", "fire", "fire_modifiers"],
  },
  {
    id: "tul",
    name: "Tul's Catalyst",
    modifierLabel: "Cold Modifiers",
    tags: ["cold"],
    isRealCatalyst: true,
    aliases: ["tul", "tuls", "tul_s", "tul_catalyst", "tuls_catalyst", "tul_s_catalyst", "cold", "cold_modifiers"],
  },
  {
    id: "esh",
    name: "Esh's Catalyst",
    modifierLabel: "Lightning Modifiers",
    tags: ["lightning"],
    isRealCatalyst: true,
    aliases: [
      "esh",
      "eshs",
      "esh_s",
      "esh_catalyst",
      "eshs_catalyst",
      "esh_s_catalyst",
      "lightning",
      "lightning_modifiers",
    ],
  },
  {
    id: "chayula",
    name: "Chayula's Catalyst",
    modifierLabel: "Chaos Modifiers",
    tags: ["chaos"],
    isRealCatalyst: true,
    aliases: [
      "chayula",
      "chayulas",
      "chayula_s",
      "chayula_catalyst",
      "chayulas_catalyst",
      "chayula_s_catalyst",
      "chaos",
      "chaos_modifiers",
    ],
  },
  {
    id: "reaver",
    name: "Reaver Catalyst",
    modifierLabel: "Attack Modifiers",
    tags: ["attack"],
    isRealCatalyst: true,
    aliases: ["reaver", "reaver_catalyst", "attack", "attack_modifiers"],
  },
  {
    id: "sibilant",
    name: "Sibilant Catalyst",
    modifierLabel: "Caster Modifiers",
    tags: ["caster"],
    isRealCatalyst: true,
    aliases: ["sibilant", "sibilant_catalyst", "caster", "spell", "caster_modifiers"],
  },
  {
    id: "skittering",
    name: "Skittering Catalyst",
    modifierLabel: "Speed Modifiers",
    tags: ["speed"],
    isRealCatalyst: true,
    aliases: ["skittering", "skittering_catalyst", "speed", "speed_modifiers"],
  },
  {
    id: "adaptive",
    name: "Adaptive Catalyst",
    modifierLabel: "Attribute Modifiers",
    tags: ["attribute"],
    isRealCatalyst: true,
    aliases: ["adaptive", "adaptive_catalyst", "attribute", "attributes", "attribute_modifiers"],
  },
  {
    id: "resistance",
    name: "Resistance Catalyst",
    modifierLabel: "Resistance Modifiers",
    tags: ["resistance"],
    isRealCatalyst: false,
    aliases: ["resistance", "resistances", "res", "prismatic", "resistance_modifiers", "resistances_modifiers"],
  },
  {
    id: "elemental",
    name: "Elemental Catalyst",
    modifierLabel: "Elemental Modifiers",
    tags: ["elemental"],
    isRealCatalyst: false,
    aliases: ["elemental", "ele", "elemental_modifiers"],
  },
  {
    id: "critical",
    name: "Critical Catalyst",
    modifierLabel: "Critical Modifiers",
    tags: ["critical"],
    isRealCatalyst: false,
    aliases: ["critical", "crit", "critical_modifiers"],
  },
];

function normalizeToken(raw: string): string {
  return raw
    .trim()
    .toLowerCase()
    .replace(/['’`]/g, "")
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "");
}

export function resolveCatalystSpec(raw?: string | null): CatalystSpec | null {
  if (!raw || !raw.trim()) return null;
  let cleaned = raw.trim();
  // Support tooltip labels like "Quality (Fire Modifiers)" -> "Fire Modifiers"
  const qWrap = cleaned.match(/^Quality\s*\(([^)]+)\)/i);
  if (qWrap) cleaned = qWrap[1]!.trim();

  const norm = normalizeToken(cleaned);
  if (!norm) return null;

  for (const spec of CATALYST_SPECS) {
    if (spec.id === norm || normalizeToken(spec.name) === norm || normalizeToken(spec.modifierLabel) === norm) {
      return spec;
    }
    if (spec.aliases.includes(norm)) return spec;
  }

  // Substring token fallback for phrases like "xophs fire catalyst"
  for (const spec of CATALYST_SPECS) {
    for (const alias of spec.aliases) {
      if (alias.length >= 3 && new RegExp(`(?:^|_)${escapeRe(alias)}(?:$|_)`).test(norm)) {
        return spec;
      }
    }
  }
  return null;
}

export function resolveLeverMinLevel(rawLever?: string): { lever: string; minModLevel: number; isDesecrate: boolean } {
  const lever = normalizeToken(rawLever || "exalt") || "exalt";
  const isDesecrate = lever.includes("desecrat") || lever.includes("bone");

  if (lever in LEVER_MIN_LEVEL) {
    return { lever, minModLevel: LEVER_MIN_LEVEL[lever]!, isDesecrate };
  }

  const isPerfect = /(?:^|_)perfect(?:$|_)/.test(lever);
  const isGreater = /(?:^|_)greater(?:$|_)/.test(lever);

  if (lever.includes("transmut") || lever.includes("augment")) {
    return { lever, minModLevel: isPerfect ? 70 : isGreater ? 44 : 0, isDesecrate };
  }
  if (lever.includes("regal") || lever.includes("chaos") || lever.includes("exalt")) {
    return { lever, minModLevel: isPerfect ? 50 : isGreater ? 35 : 0, isDesecrate };
  }
  if (isDesecrate && lever.includes("ancient")) {
    return { lever, minModLevel: 40, isDesecrate: true };
  }
  return { lever, minModLevel: 0, isDesecrate };
}

export interface ComputeOddsInput {
  pool: ModPoolSpec;
  ilvl: number;
  target: string;
  lever?: string;
  omen?: string | null;
  omens?: string[];
  catalyst?: string | null;
  quality?: number;
  existingGroups?: string[];
  openPrefixes?: number;
  openSuffixes?: number;
  minTier?: number; // e.g. 1 means T1 only; 2 means T1 or T2
  provenance?: string;
}

export interface CraftOddsResultWithDetails extends CraftOddsResult {
  omens?: string[];
  catalyst?: string | null;
  catalystQuality?: number;
  catalystMultiplier?: number;
  warnings?: string[];
}

function escapeRe(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function hasWordToken(hay: string, tok: string): boolean {
  if (tok.length <= 4) {
    return new RegExp(`(?:^|[^a-z0-9])${escapeRe(tok)}(?:$|[^a-z0-9])`, "i").test(hay);
  }
  return hay.includes(tok);
}

/**
 * Expands common PoE2 player shorthand into canonical mod-text tokens so queries like
 * `"T1 MS"`, `"T1 ES"`, `"T1 flat phys"`, `"T1 % phys"`, `"T1 Chaos Res"`, or `"+3 spell skills"`
 * resolve to the exact mod group instead of false-positive substrings.
 */
interface NormalizedTargetQuery {
  query: string;
  minNumericValue?: number;
  isSkillLevel?: boolean;
  mustExclude?: RegExp[];
}

/**
 * Expands common PoE2 player shorthand into canonical mod-text tokens so queries like
 * `"T1 MS"`, `"T1 ES"`, `"T1 flat phys"`, `"T1 % phys"`, `"T1 Chaos Res"`, `"+3 spell skills"`,
 * or concrete rolled explicit lines like `"+114 to maximum Life"` and `"140% increased Physical Damage"`
 * resolve to the exact mod group & qualifying tiers instead of false-positive substrings or 0-hit misses.
 */
function normalizeTargetQuery(raw: string): NormalizedTargetQuery {
  let q = raw.trim().toLowerCase();
  const mustExclude: RegExp[] = [];
  let minNumericValue: number | undefined;
  let isSkillLevel = false;

  // "+3 spell skills", "+5 cold skills", "+2 melee skills", "+3 to Level of all Projectile Skills"
  const skillPlus = q.match(/^\+(\d+)\s+(?:to\s+)?(?:level\s+of\s+)?(?:all\s+)?(.+?)\s+skills?$/i);
  if (skillPlus) {
    minNumericValue = Number(skillPlus[1]);
    isSkillLevel = true;
    const kind = skillPlus[2]!.trim();
    q = `level ${kind} skills`;
  }

  // "Adds 25 to 50 Physical Damage to Attacks", "Adds 35 to 62 Physical Damage"
  const addsRange = !skillPlus ? q.match(/^adds\s+(\d+(?:\.\d+)?)\s+to\s+(\d+(?:\.\d+)?)\s+(.+)$/i) : null;
  if (addsRange) {
    minNumericValue = Math.max(Number(addsRange[1]), Number(addsRange[2]));
    q = `adds ${addsRange[3]!.trim()}`;
  }

  // Leading rolled explicit numbers: "+114 to maximum Life", "+44% to Fire Resistance",
  // "140% increased Physical Damage", "38% increased Critical Hit Chance", "+48 to Spirit", "12% increased Attack Speed"
  const leadingNum = !skillPlus && !addsRange ? q.match(/^[+-]?(\d+(?:\.\d+)?)(%?)\s+(.+)$/i) : null;
  if (leadingNum) {
    minNumericValue = Number(leadingNum[1]);
    q = leadingNum[3]!.trim();
  }

  // Strip template numeric placeholders like "#%" or "+#" (e.g. "#% increased Critical Hit Chance", "+# to maximum Life")
  q = q.replace(/^[+-]?#%?\s+/i, "").trim();

  // Inline percentage rolls after verbs: "Leeches 9.5% of Physical Damage as Life", "Recover 3% of maximum Life on Kill"
  const inlinePct =
    !skillPlus && !addsRange && !leadingNum
      ? q.match(/\b(leeches|recover|gain|grants?|deals?|regenerates?)\s+(\d+(?:\.\d+)?)%\b(.*)$/i)
      : null;
  if (inlinePct) {
    minNumericValue = Number(inlinePct[2]);
    q = q.replace(inlinePct[0], `${inlinePct[1]}${inlinePct[3] ?? ""}`);
  }

  // Flat vs % Physical Damage disambiguation
  if (/\bflat\s+phys(?:ical)?(?:\s+damage)?\b/i.test(q)) {
    q = q.replace(/\bflat\s+phys(?:ical)?(?:\s+damage)?\b/gi, "adds physical damage");
    mustExclude.push(/%.*increased.*physical/i);
  } else if (/(?:%|increased|inc)\s*phys(?:ical)?(?:\s+damage)?\b/i.test(q)) {
    q = q.replace(/(?:%|increased|inc)\s*phys(?:ical)?(?:\s+damage)?\b/gi, "increased physical damage");
    mustExclude.push(/\badds\b.*\bphysical\s+damage\b/i);
  }

  // Single elemental resistance ("Fire Resistance" / "Cold Res") should not accidentally match "all Elemental Resistances" via tags
  if (/\b(?:fire|cold|lightning)\s+res(?:istance)?\b/i.test(q) && !/\ball\s+elemental\b/i.test(q)) {
    mustExclude.push(/\ball\s+elemental\s+resistances?\b/i);
  }

  // Shorthand expansions
  q = q
    .replace(/\b(?:movespeed|move\s+speed|ms)\b/gi, "movement speed")
    .replace(/\bes\b/gi, "energy shield")
    .replace(/\b(?:ias|as)\b/gi, "attack speed")
    .replace(/\bcs\b/gi, "cast speed")
    .replace(/\bcrit(?:ical)?\s+(?:hit\s+)?chance\b/gi, "critical hit chance")
    .replace(/\bcrit(?:ical)?\s+(?:dmg|damage|multi|bonus)\b/gi, "critical damage bonus")
    .replace(/\b(fire|cold|lightning|chaos|all|elemental)\s+res\b/gi, "$1 resistance")
    .replace(/\bele\s+res\b/gi, "elemental resistance")
    .replace(/\bphys\b/gi, "physical")
    .replace(/\bmax\s+life\b/gi, "maximum life")
    .replace(/\bmax\s+mana\b/gi, "maximum mana")
    .replace(/\bmax\s+energy\s+shield\b/gi, "maximum energy shield");

  // PoE2 1.0.0 converted Martial Weapon local Crit Chance from flat `+#%` to `#% increased Critical Hit Chance`.
  // Allow "increased Critical Hit Chance" to match pre-1.0 `+#% to Critical Hit Chance` weapon tiers without false-matching
  // spell/minion/ally/projectile-conditional crit mods.
  if (
    /\b(?:increased|inc)\s+critical\s+hit\s+chance\b/i.test(q) &&
    !/\b(?:spell|spells|minion|minions|allies|presence|projectiles?|enem(?:y|ies))\b/i.test(q)
  ) {
    q = q.replace(/\b(?:increased|inc)\s+critical\s+hit\s+chance\b/gi, "critical hit chance");
    mustExclude.push(/for\s+spells/i, /against\s+enemies/i, /minions\s+have/i, /allies\s+in\s+your\s+presence/i);
  }

  // Unqualified "life" -> "maximum life" (avoid matching "life regeneration" or "life on kill")
  if (/^(?:to\s+)?life$/i.test(q)) {
    q = "maximum life";
  }

  return { query: q.replace(/\s+/g, " ").trim(), minNumericValue, isSkillLevel, mustExclude };
}

function stripTierQualifier(target: string): { rest: string; minTier?: number; maxTier?: number } {
  const q = target.trim().toLowerCase().replace(/_/g, " ").replace(/\s+/g, " ").trim();
  const leadingTier = q.match(/^(?:tier\s*|t)(\d+)(?:\s*[-–to]+\s*(?:tier\s*|t)?(\d+))?\s+(.+)$/i);
  const trailingTier = !leadingTier
    ? q.match(/^(.+?)\s*\(?\b(?:tier\s*|t)(\d+)(?:\s*[-–to]+\s*(?:tier\s*|t)?(\d+))?\)?$/i)
    : null;
  if (leadingTier || trailingTier) {
    const a = Number(leadingTier ? leadingTier[1] : trailingTier![2]);
    const bRaw = leadingTier ? leadingTier[2] : trailingTier![3];
    const b = bRaw ? Number(bRaw) : null;
    return {
      rest: (leadingTier ? leadingTier[3]! : trailingTier![1]!).trim(),
      minTier: b != null ? Math.min(a, b) : 1,
      maxTier: b != null ? Math.max(a, b) : a,
    };
  }
  return { rest: q };
}

export interface MatchTargetOptions {
  clampMaxRoll?: number;
  ignoreMinNumeric?: boolean;
}

function getQueryTokens(query: string): string[] {
  return query
    .split(/\s+/)
    .filter((t) => t.length >= 2 && !/^(to|of|all|the|and|with|any|for)$/.test(t));
}

function getTierMaxRollForTokens(tier: ModTierSpec, tokens: string[]): number {
  if (!tier.ranges?.length) return 0;
  const relevantRanges =
    tokens.length > 0
      ? tier.ranges.filter((r) => {
          if (!r.text) return false;
          const rt = r.text.toLowerCase();
          return tokens.every((tok) => hasWordToken(rt, tok));
        })
      : [];
  const targetRanges = relevantRanges.length > 0 ? relevantRanges : tier.ranges;
  return Math.max(...targetRanges.map((r) => r.max ?? r.min ?? 0));
}

function matchesCasterMorePrefixKind(tier: ModTierSpec, kind: string): boolean {
  if (tier.side !== "prefix") return false;
  switch (kind) {
    case "spell":
      return /^SpellDamageOn(?:TwoHand)?Weapon\d/i.test(tier.id) || tier.group === "721";
    case "fire":
      return /^FireDamagePrefixOn(?:TwoHand)?Weapon\d/i.test(tier.id) || tier.group === "762";
    case "cold":
      return /^ColdDamagePrefixOn(?:TwoHand)?Weapon\d/i.test(tier.id) || tier.group === "763";
    case "lightning":
      return /^LightningDamagePrefixOn(?:TwoHand)?Weapon\d/i.test(tier.id) || tier.group === "764";
    case "chaos":
      return /^ChaosDamagePrefixOn(?:TwoHand)?Weapon\d/i.test(tier.id) || tier.group === "723";
    case "physical":
    case "spell physical":
      return /^PhysicalDamagePrefixOn(?:TwoHand)?Weapon\d/i.test(tier.id) || tier.group === "760";
    default:
      return false;
  }
}

export function matchesTargetMod(tier: ModTierSpec, target: string, options?: MatchTargetOptions): boolean {
  const qRaw = target.trim().toLowerCase();
  if (!qRaw) return false;
  if (tier.group.toLowerCase() === qRaw || tier.id.toLowerCase() === qRaw) return true;

  const { rest, minTier, maxTier } = stripTierQualifier(qRaw);
  if (minTier != null && maxTier != null) {
    if (tier.tier < minTier || tier.tier > maxTier) return false;
    return matchesTargetMod(tier, rest, options);
  }

  const { query, minNumericValue, mustExclude } = normalizeTargetQuery(rest);
  const textLower = tier.text.toLowerCase();
  if (mustExclude?.some((re) => re.test(textLower))) return false;

  const hay = `${tier.text} ${tier.name} ${(tier.tags ?? []).join(" ")}`.toLowerCase();
  let tokens = getQueryTokens(query);
  let textMatches = !tokens.length ? hay.includes(query) : tokens.every((tok) => hasWordToken(hay, tok));

  // PoE2 1.0.0 converted Wand/Staff/Focus Spell & Elemental/Chaos/Physical Damage prefixes from `increased` to `more`.
  const moreCasterM = !textMatches
    ? query.match(/\bmore\s+(spell|fire|cold|lightning|chaos|(?:spell\s+)?physical)\s+damage\b/i)
    : null;
  if (moreCasterM && matchesCasterMorePrefixKind(tier, moreCasterM[1]!.toLowerCase().replace(/\s+/g, " "))) {
    const pre10Query = query.replace(/\bmore\b/gi, "increased");
    tokens = getQueryTokens(pre10Query);
    textMatches = !tokens.length ? hay.includes(pre10Query) : tokens.every((tok) => hasWordToken(hay, tok));
  }

  if (!textMatches) return false;

  if (!options?.ignoreMinNumeric && minNumericValue != null && tier.ranges?.length) {
    const maxRoll = getTierMaxRollForTokens(tier, tokens);
    const requiredMin = options?.clampMaxRoll != null ? Math.min(minNumericValue, options.clampMaxRoll) : minNumericValue;
    if (maxRoll < requiredMin) return false;
  }

  return true;
}

function parseOmensInput(
  omen?: string | null,
  omens?: string[],
): { normalized: string[]; display: string | null; embeddedCatalystHint: string | null } {
  const rawParts: string[] = [];
  if (omen && omen.trim()) {
    rawParts.push(...omen.split(/\s*(?:\+|,|&|;|\band\b)\s*/i));
  }
  if (omens && omens.length > 0) {
    for (const item of omens) {
      if (item && item.trim()) {
        rawParts.push(...item.split(/\s*(?:\+|,|&|;|\band\b)\s*/i));
      }
    }
  }

  let embeddedCatalystHint: string | null = null;
  const normalized: string[] = [];
  const seen = new Set<string>();

  for (const part of rawParts) {
    let trimmed = part.trim();
    if (!trimmed) continue;
    // Extract optional embedded catalyst hint e.g. "Omen of Catalysing Exaltation (Xoph)"
    const paren = trimmed.match(/\(([^)]+)\)/);
    if (paren && /catalys|catalyz/i.test(trimmed)) {
      if (!embeddedCatalystHint) embeddedCatalystHint = paren[1]!.trim();
      trimmed = trimmed.replace(/\s*\([^)]+\)/g, "").trim();
    }
    const norm = normalizeToken(trimmed);
    if (norm && !seen.has(norm)) {
      seen.add(norm);
      normalized.push(norm);
    }
  }

  return {
    normalized,
    display: normalized.length > 0 ? normalized.join(" + ") : null,
    embeddedCatalystHint,
  };
}

export interface Poe2100WarningInput {
  itemClass: string;
  poolItemClass?: string;
  baseType?: string;
  lever?: string;
  targets?: readonly string[];
  existingLines?: readonly string[];
  omens?: readonly string[];
  quality?: number;
  matchedTiers?: readonly Pick<ModTierSpec, "id" | "side" | "text">[];
  poolTiersCount?: number;
}

const MARTIAL_WEAPON_CLASS_RE =
  /\b(?:bows?|crossbows?|quarterstaves|quarterstaff|spears?|one hand swords?|two hand swords?|one hand axes?|two hand axes?|one hand maces?|two hand maces?|daggers?|claws?|flails?|talismans?|trarthan\s+cannons?)\b/i;

/**
 * Emits PoE2 1.0.0 ("Conquerors of Wraeclast") crafting guardrails, pool-removal warnings,
 * prefix-flip notices, and provisional pre-cutover provenance notes.
 */
export function collectPoe2100CraftWarnings(input: Poe2100WarningInput): string[] {
  const warnings: string[] = [];
  const seen = new Set<string>();
  const add = (msg: string) => {
    if (!seen.has(msg)) {
      seen.add(msg);
      warnings.push(msg);
    }
  };

  const cls = input.itemClass || "";
  const poolCls = input.poolItemClass || cls;
  const combinedCls = `${cls} ${poolCls}`.trim();
  const targets = input.targets ?? [];
  const lines = input.existingLines ?? [];
  const allQueries = [...targets, ...lines];
  const matched = input.matchedTiers ?? [];
  const omens = input.omens ?? [];

  if (input.quality != null && Number.isFinite(input.quality)) {
    if (input.quality > 50) {
      add(
        "PoE2 1.0.0 Quality Cap (50%): Quality clamped to the 50% hard cap (Essence of the Breach applies +20% to Maximum Quality as a Fractured Modifier).",
      );
    } else if (input.quality > 40) {
      add(
        "PoE2 1.0.0 Quality Cap (50%): Quality above 40% reaches up to the 50% hard cap via Essence of the Breach (+20% to Maximum Quality as a Fractured Modifier).",
      );
    }
  }

  if (/\b(?:tower\s+shields?|crest\s+shields?|targes?|shields?\s*\()/i.test(combinedCls)) {
    add(
      `PoE2 1.0.0 Shield Split: Shields split into Tower Shields, Crest Shields, and Targes (Targes grant Parry instead of Raise Shield); mapped to pre-1.0 bundled ${poolCls} pool until patch-day cutover.`,
    );
  }

  if (/\btraps?\b/i.test(combinedCls) && (input.poolTiersCount ?? 1) === 0) {
    add(
      "PoE2 1.0.0 Provisional Class (Traps): Traps are a new Shadow base class in 1.0.0; bundled mod-pool data is pre-1.0 datamine and does not yet include Trap affix weights or tiers until patch-day cutover.",
    );
  } else if (/\b(?:one hand swords?|two hand swords?|daggers?)\b/i.test(combinedCls)) {
    const label = /two hand sword/i.test(combinedCls)
      ? "Two Hand Swords"
      : /one hand sword/i.test(combinedCls)
        ? "One Hand Swords"
        : "Daggers";
    add(
      `PoE2 1.0.0 Provisional Class (${label}): Duelist Swords and Shadow Daggers use pre-1.0 datamined weapon pools (including 1.0.0 weapon local Critical Hit Chance and new suffix additions) until patch-day cutover.`,
    );
  }

  if (input.baseType && /\bbladed\s+spear\b/i.test(input.baseType)) {
    add("PoE2 1.0.0 Base Rename: Sword Spear was renamed to Bladed Spear in 1.0.0 (uses the Spears mod pool).");
  }

  if (/\b(?:wand|wands|staff|staves|focus|foci)\b/i.test(combinedCls)) {
    const wantsSpellGem =
      allQueries.some(
        (q) =>
          (/\b(?:spell|fire|cold|lightning|chaos|physical)\b/i.test(q) && /\b(?:skills?|gems?|level)\b/i.test(q)) ||
          /^\+\d+\s+(?:all\s+)?(?:spell|fire|cold|lightning|chaos|physical)\b/i.test(q.trim()),
      ) || matched.some((t) => /SpellGemsLevel/i.test(t.id) || /level of all .*spell skills/i.test(t.text));
    if (wantsSpellGem) {
      add(
        "PoE2 1.0.0 Spell Gem Level Prefix Flip & Caps: On Staves, Wands, and Foci, +Level to Spell Skills flipped from Suffix to Prefix in 1.0.0 and was capped (Staff: +4 all / +5 specific; Wand: +3 all / +4 specific; Focus: +1 all). Once 1.0.0 is live, use Omen of Sinistral Exaltation (NOT Omen of Dextral Exaltation) to target spell gem levels; bundled mod pool data is pre-1.0 datamine (still tagged suffix with pre-1.0 caps) until patch-day cutover.",
      );
    }

    const wantsCasterDmg = targets.some(
      (q) => /\b(?:spell|fire|cold|lightning|chaos|elemental|physical)\s+damage\b/i.test(q) && !/critical/i.test(q),
    );
    if (wantsCasterDmg) {
      add(
        "PoE2 1.0.0 Caster Prefix Rework: Spell and specific-elemental damage prefixes on Staves, Wands, and Foci changed from increased to more damage in 1.0.0 (final values and new 1.0.0 suffixes await patch-day datamine).",
      );
    }

    if (/\bwands?\b/i.test(combinedCls) && allQueries.some((q) => /\bbleed(?:ing)?\b/i.test(q))) {
      add(
        "PoE2 1.0.0 Wand Desecrated Rework: The Desecrated Wand prefix granting 27–38% increased Magnitude of Bleeding you inflict was replaced in PoE2 1.0.0 with 74–89% increased Damage Over Time.",
      );
    }
  }

  if (/\bquivers?\b/i.test(combinedCls)) {
    const wantsRemovedQuiverEle = allQueries.some(
      (q) =>
        /\b(?:cremating|entombing|electrocuting)\b/i.test(q) ||
        (/\b(?:adds?|flat)\b/i.test(q) && /\b(?:fire|cold|lightning|ele(?:mental)?)\b/i.test(q)) ||
        /\b(?:fire|cold|lightning)\s+damage\s+to\s+attacks\b/i.test(q),
    );
    if (wantsRemovedQuiverEle) {
      add(
        "PoE2 1.0.0 Quiver Pool Removal: Cremating (Fire), Entombing (Cold), and Electrocuting (Lightning) added elemental damage to Attacks modifiers can no longer roll on Quivers in PoE2 1.0.0.",
      );
    }
  }

  if (/\b(?:emerald|sapphire|ruby|diamond|jewels?)\b/i.test(combinedCls)) {
    const removedMods: string[] = [];
    const hasCritChance =
      allQueries.some((q) => /\bcrit(?:ical)?\s*(?:hit\s*)?chance\b/i.test(q)) ||
      matched.some((t) => /CriticalChance/i.test(t.id));
    const hasWeaponAttackSpeed =
      allQueries.some(
        (q) =>
          /\b(?:bow|crossbow|quarterstaff|quarterstaves|spear)s?\b.*\b(?:attack\s*speed|speed)\b|\b(?:attack\s*speed|speed)\b.*\b(?:bow|crossbow|quarterstaff|quarterstaves|spear)s?\b/i.test(
            q,
          ),
      ) || matched.some((t) => /(?:BowSpeed|CrossbowSpeed|QuarterstaffSpeed|SpearAttackSpeed)/i.test(t.id));
    const hasSpecificCritDmg =
      allQueries.some(
        (q) =>
          /\bcrit(?:ical)?\b/i.test(q) &&
          /\b(?:damage|dmg|multi(?:plier)?|bonus)\b/i.test(q) &&
          /\b(?:attack|spell|spear|bow|crossbow|quarterstaff|quarterstaves)s?\b/i.test(q),
      ) || matched.some((t) => /(?:AttackCriticalDamage|SpellCriticalDamage|SpearCriticalDamage)/i.test(t.id));
    const hasBleedOnHit =
      allQueries.some(
        (q) =>
          /\bbleed(?:ing)?(?:\s+on\s+hit|\s+chance)?\b/i.test(q) &&
          !/\b(?:duration|magnitude)\b/i.test(q),
      ) || matched.some((t) => /BleedingChance|BleedChance/i.test(t.id));
    const hasPoisonChance =
      allQueries.some(
        (q) =>
          /\bpoison(?:\s+chance|\s+on\s+hit)?\b/i.test(q) &&
          !/\b(?:duration|magnitude)\b/i.test(q),
      ) || matched.some((t) => /PoisonChance/i.test(t.id));
    const hasBlind =
      allQueries.some((q) => /\bblind\b/i.test(q) && !/\bblind\s+effect\b/i.test(q)) ||
      matched.some((t) => /BlindonHit/i.test(t.id));
    const hasDaze = allQueries.some((q) => /\bdaze\b/i.test(q)) || matched.some((t) => /Daze/i.test(t.id));
    const hasIncision = allQueries.some((q) => /\bincision\b/i.test(q)) || matched.some((t) => /Incision/i.test(t.id));

    if (hasCritChance) removedMods.push("Critical Hit Chance");
    if (hasWeaponAttackSpeed) removedMods.push("weapon-specific Attack Speed");
    if (hasSpecificCritDmg) removedMods.push("weapon-/skill-specific Critical Damage Bonus");
    if (hasBleedOnHit) removedMods.push("Bleeding on Hit");
    if (hasPoisonChance) removedMods.push("Poison chance");
    if (hasBlind) removedMods.push("Blind on Hit");
    if (hasDaze) removedMods.push("Daze on Hit");
    if (hasIncision) removedMods.push("Incision on Hit");

    if (removedMods.length > 0) {
      add(
        `PoE2 1.0.0 Jewel Pool Removal: ${removedMods.join(", ")} can no longer roll on Jewels in PoE2 1.0.0 (removed from Jewel modifier pools along with weapon/skill-specific Critical Damage Bonus and weapon-specific Attack Speed; generic Attack Speed, generic Critical Damage Bonus, and increased effect of Ailments from Critical Hits now roll on Ruby/Emerald/Sapphire/Diamond Jewels, and Liquid Contempt +1 Prefix / +1 Suffix mods are Fractured). Bundled mod pool data is pre-1.0 datamine until patch-day cutover.`,
      );
    } else if (
      /\b(?:ruby|emerald|sapphire)\b/i.test(combinedCls) &&
      allQueries.some((q) => /\bcrit(?:ical)?\s*(?:damage\s*bonus|dmg|damage|multi(?:plier)?|ailment)\b/i.test(q))
    ) {
      add(
        "PoE2 1.0.0 Jewel Pool Update: Generic Critical Damage Bonus and increased effect of Ailments from Critical Hits can now roll on all Jewel types (Ruby, Emerald, Sapphire, Diamond); weapon/skill-specific Critical Damage Bonus and weapon-specific Attack Speed were removed.",
      );
    }
  }

  if (/\bgloves?\b/i.test(combinedCls)) {
    const wantsCritBonus =
      allQueries.some((q) => /\bcrit(?:ical)?\s*(?:damage\s*bonus|dmg|damage|multi(?:plier)?)\b/i.test(q)) ||
      matched.some((t) => /CriticalMultiplier/i.test(t.id));
    const wantsCritChance = allQueries.some((q) => /\bcrit(?:ical)?\s*(?:hit\s*)?chance\b/i.test(q));
    const wantsRemovedGlovesDesecrated =
      allQueries.some((q) => /\b(?:daze|incision)\b/i.test(q)) ||
      matched.some((t) => /(?:DazeChance|IncisionChance)/i.test(t.id));

    if (wantsCritBonus) {
      add(
        "PoE2 1.0.0 Gloves Crit Swap: Critical Damage Bonus can no longer roll on Gloves in PoE2 1.0.0 (Critical Hit Chance now rolls on Gloves instead). Bundled mod pool data is pre-1.0 datamine until patch-day cutover.",
      );
    } else if (wantsCritChance) {
      add(
        "PoE2 1.0.0 Gloves Crit Swap: Critical Hit Chance can now roll on Gloves in PoE2 1.0.0 (replacing Critical Damage Bonus); bundled pre-1.0 datamine does not yet include Gloves Critical Hit Chance tiers until patch-day cutover.",
      );
    }
    if (wantsRemovedGlovesDesecrated) {
      add(
        "PoE2 1.0.0 Gloves Desecrated Removal: of Amanamu (chance to Daze on Hit) and Desecrated chance to inflict Incision on Hit with Attacks can no longer roll on Gloves in PoE2 1.0.0.",
      );
    }
  }

  if (MARTIAL_WEAPON_CLASS_RE.test(combinedCls)) {
    const wantsWeaponCrit =
      allQueries.some(
        (q) =>
          /\bcrit(?:ical)?\s*(?:hit\s*)?chance\b/i.test(q) &&
          !/\b(?:damage\s*bonus|dmg|damage|multi(?:plier)?)\b/i.test(q),
      ) || matched.some((t) => /^LocalCriticalStrikeChance/i.test(t.id));
    if (wantsWeaponCrit) {
      add(
        "PoE2 1.0.0 Weapon Local Crit Chance: Critical Hit Chance modifiers on Martial Weapons converted from flat +#% to local #% increased Critical Hit Chance (57–66% at Tier 1); Celestial Alloy also grants 5–8% increased Critical Hit Chance on Martial Weapons. Bundled weights and tier ranges reflect pre-1.0 datamine until patch-day cutover.",
      );
    }
    add(
      "PoE2 1.0.0 Martial Weapon Update: 18 new suffix modifiers were added to Weapons in 1.0.0 (diluting pre-1.0 suffix odds until patch-day datamine), and Two-Handed Martial Weapons received ~9% lower Physical/Elemental added-damage explicit ranges.",
    );
  }

  const normLever = input.lever ? normalizeToken(input.lever) : "";
  if (normLever.includes("celestial_alloy")) {
    add(
      "PoE2 1.0.0 Celestial Alloy: Celestial Alloy now grants 5–8% increased Critical Hit Chance on Martial Weapons (previously 5–8% increased Attack Speed).",
    );
  }
  if (normLever.includes("swift_alloy")) {
    add(
      "PoE2 1.0.0 Swift Alloy: Swift Alloy no longer grants Flasks Gain 0.75–1 Charges per Second when used on a Belt.",
    );
  }
  if (/(?:chilling|blazing|crackling|void)_flux/.test(normLever)) {
    add(
      "PoE2 1.0.0 Elemental/Void Flux: Chilling, Blazing, Crackling, and Void Fluxes now transform a single random modifier to their corresponding type and can no longer create multiple modifiers of the same type.",
    );
  }

  if (omens.some((o) => /crystallis|crystalliz/i.test(o))) {
    add(
      "PoE2 1.0.0 Crystallisation & Alloys: Omen of Sinistral Crystallisation and Omen of Dextral Crystallisation now also apply to Alloys (Celestial Alloy grants 5–8% increased Critical Hit Chance on Martial Weapons; Swift Alloy no longer grants Flask Charges per second on Belts).",
    );
  }

  if (omens.some((o) => /chaotic[_\s]+(?:rarity|quantity|monsters|effectiveness)/i.test(o))) {
    add(
      "PoE2 1.0.0 Removed Ritual Omen: Omen of Chaotic Rarity, Omen of Chaotic Quantity, Omen of Chaotic Monsters, and Omen of Chaotic Effectiveness are no longer obtainable in PoE2 1.0.0.",
    );
  }

  return warnings;
}

/**
 * Exact conditional mod-pool hit odds for a single PoE2 orb/omen draw.
 * Enforces ilvl caps, Greater/Perfect minimum mod level floors, existing mod-group blocking,
 * Sinistral/Dextral side restrictions, multi-omen combinations, and Omen of Catalysing Exaltation
 * jewelry catalyst tag weight multipliers.
 */
export function computeCraftOdds(input: ComputeOddsInput): CraftOddsResultWithDetails {
  const { lever, minModLevel, isDesecrate } = resolveLeverMinLevel(input.lever);
  const { normalized: omens, display: omen, embeddedCatalystHint } = parseOmensInput(input.omen, input.omens);
  const blocked = new Set((input.existingGroups ?? []).map((g) => g.toLowerCase()));

  const openP = input.openPrefixes ?? (input.pool.maxPrefixes ?? 3);
  const openS = input.openSuffixes ?? (input.pool.maxSuffixes ?? 3);

  const hasSinistral = omens.some((o) => o.includes("sinistral"));
  const hasDextral = omens.some((o) => o.includes("dextral"));
  const hasGreaterExaltation = omens.some((o) => /(?:^|_)greater_exalt(?:ation)?(?:$|_)/.test(o));
  const hasCatalysing = omens.some((o) => o.includes("catalys") || o.includes("catalyz"));

  const allowedSides = new Set<AffixSide>();
  if (hasSinistral && !hasDextral) {
    if (openP > 0) allowedSides.add("prefix");
  } else if (hasDextral && !hasSinistral) {
    if (openS > 0) allowedSides.add("suffix");
  } else {
    if (openP > 0) allowedSides.add("prefix");
    if (openS > 0) allowedSides.add("suffix");
  }

  const wantInfluence = isDesecrate ? "Desecrated" : "Base";
  const eligible = input.pool.tiers.filter((t) =>
    allowedSides.has(t.side) &&
    (!t.influence || t.influence === wantInfluence) &&
    t.weight > 0 &&
    t.ilvl <= input.ilvl &&
    t.ilvl >= minModLevel &&
    !blocked.has(t.group.toLowerCase()),
  );

  const warnings: string[] = [];
  const rawCatalyst = input.catalyst ?? embeddedCatalystHint ?? null;
  const catalystSpec = resolveCatalystSpec(rawCatalyst);
  let catalystQuality: number | undefined;
  let catalystMultiplier = 1;

  if (hasCatalysing) {
    if (!catalystSpec) {
      warnings.push(
        rawCatalyst
          ? `Unknown catalyst "${rawCatalyst}" for Omen of Catalysing Exaltation — returning unboosted odds. Use a PoE2 catalyst such as xoph/fire, tul/cold, esh/lightning, chayula/chaos, flesh/life, neural/mana, carapace/defence, uul-netol/physical, reaver/attack, sibilant/caster, skittering/speed, or adaptive/attribute.`
          : "Omen of Catalysing Exaltation requires a catalyst type (e.g. catalyst: 'xoph'/'fire', 'flesh'/'life', 'carapace'/'defence', 'skittering'/'speed', 'sibilant'/'caster', 'reaver'/'attack') to apply the tag weight boost; returning unboosted odds.",
      );
    } else {
      const q = input.quality != null && Number.isFinite(input.quality) ? Math.max(0, Math.min(50, input.quality)) : 20;
      catalystQuality = q;
      catalystMultiplier = 1 + CATALYST_QUALITY_MULTIPLIER_PER_PCT * q;
      if (q <= 0) {
        warnings.push("Catalyst quality is 0% — Omen of Catalysing Exaltation provides no tag weight boost at 0% quality.");
      }
    }
  }

  const catalystTagSet = catalystSpec ? new Set(catalystSpec.tags.map((t) => t.toLowerCase())) : null;
  const effectiveWeight = (t: ModTierSpec): number => {
    if (!hasCatalysing || !catalystTagSet || catalystMultiplier <= 1) return t.weight;
    const matchesTag = (t.tags ?? []).some((tag) => catalystTagSet.has(tag.toLowerCase()));
    return matchesTag ? Math.round(t.weight * catalystMultiplier * 100) / 100 : t.weight;
  };

  const totalPoolWeight = eligible.reduce((s, t) => s + effectiveWeight(t), 0);
  let matched = eligible.filter((t) =>
    matchesTargetMod(t, input.target) && (input.minTier == null || t.tier <= input.minTier),
  );
  if (matched.length === 0) {
    const { rest } = stripTierQualifier(input.target);
    const norm = normalizeTargetQuery(rest);
    if (norm.minNumericValue != null && !norm.isSkillLevel) {
      const tokens = getQueryTokens(norm.query);
      const poolTextMatches = input.pool.tiers.filter(
        (t) =>
          (!t.influence || t.influence === wantInfluence) &&
          matchesTargetMod(t, input.target, { ignoreMinNumeric: true }),
      );
      const poolMax = poolTextMatches.reduce((mx, t) => Math.max(mx, getTierMaxRollForTokens(t, tokens)), 0);
      if (poolMax > 0 && norm.minNumericValue > poolMax) {
        matched = eligible.filter(
          (t) =>
            matchesTargetMod(t, input.target, { clampMaxRoll: poolMax }) &&
            (input.minTier == null || t.tier <= input.minTier),
        );
      }
    }
  }
  const targetWeight = matched.reduce((s, t) => s + effectiveWeight(t), 0);

  if (hasCatalysing && catalystSpec && catalystTagSet && catalystMultiplier > 1 && matched.length > 0) {
    const anyTargetBoosted = matched.some((t) => (t.tags ?? []).some((tag) => catalystTagSet.has(tag.toLowerCase())));
    if (!anyTargetBoosted) {
      warnings.push(
        `${catalystSpec.name} (${catalystSpec.modifierLabel}) does NOT match any tag on "${input.target}" — Omen of Catalysing Exaltation boosts other mods and dilutes your target odds.`,
      );
    }
  }

  let hitProb = totalPoolWeight > 0 ? targetWeight / totalPoolWeight : 0;

  // Omen of Greater Exaltation performs 2 sequential draws without replacement on the same group
  const effectiveOpenSlots =
    hasSinistral && !hasDextral ? openP : hasDextral && !hasSinistral ? openS : openP + openS;
  if (hasGreaterExaltation && hitProb > 0 && hitProb < 1 && effectiveOpenSlots >= 2) {
    const matchedIds = new Set(matched.map((t) => t.id));
    const groupTotals = new Map<string, { side: AffixSide; total: number; target: number }>();
    let prefixPoolW = 0;
    let suffixPoolW = 0;
    let prefixTargetW = 0;
    let suffixTargetW = 0;
    for (const t of eligible) {
      const w = effectiveWeight(t);
      const gk = t.group.toLowerCase();
      const entry = groupTotals.get(gk) ?? { side: t.side, total: 0, target: 0 };
      entry.total += w;
      if (matchedIds.has(t.id)) entry.target += w;
      groupTotals.set(gk, entry);
      if (t.side === "prefix") {
        prefixPoolW += w;
        if (matchedIds.has(t.id)) prefixTargetW += w;
      } else {
        suffixPoolW += w;
        if (matchedIds.has(t.id)) suffixTargetW += w;
      }
    }

    let pMiss1Hit2 = 0;
    for (const g of groupTotals.values()) {
      const nonTargetW = g.total - g.target;
      if (nonTargetW <= 0) continue;
      const pPickG = nonTargetW / totalPoolWeight;
      const sideFilled = (g.side === "prefix" && openP <= 1) || (g.side === "suffix" && openS <= 1);
      const remPool = sideFilled
        ? totalPoolWeight - (g.side === "prefix" ? prefixPoolW : suffixPoolW)
        : totalPoolWeight - g.total;
      const remTarget = sideFilled
        ? targetWeight - (g.side === "prefix" ? prefixTargetW : suffixTargetW)
        : targetWeight - g.target;
      if (remPool > 0 && remTarget > 0) {
        pMiss1Hit2 += pPickG * Math.min(1, remTarget / remPool);
      }
    }
    hitProb = Math.min(1, hitProb + pMiss1Hit2);
  }

  const defaultProvenance =
    hasCatalysing && catalystSpec && catalystMultiplier > 1
      ? `exile-mcp exact mod-pool odds (community-estimate weights & ${catalystMultiplier.toFixed(1)}x Catalysing Exaltation multiplier at ${catalystQuality}% ${catalystSpec.name} quality)`
      : "exile-mcp exact mod-pool odds (community-estimate weights)";

  for (const w of collectPoe2100CraftWarnings({
    itemClass: input.pool.itemClass,
    lever,
    targets: [input.target],
    omens,
    quality: input.quality,
    matchedTiers: matched,
    poolTiersCount: input.pool.tiers.length,
  })) {
    warnings.push(w);
  }

  return {
    base: input.pool.itemClass,
    ilvl: input.ilvl,
    lever,
    minModLevel,
    omen,
    ...(omens.length > 0 ? { omens } : {}),
    ...(catalystSpec ? { catalyst: catalystSpec.name, catalystQuality, catalystMultiplier } : {}),
    ...(warnings.length > 0 ? { warnings } : {}),
    hitProbability: hitProb,
    expectedAttempts: hitProb > 0 ? Math.round((1 / hitProb) * 100) / 100 : null,
    targetWeight,
    totalPoolWeight,
    eligibleTierCount: eligible.length,
    matchedTiers: matched.map((t) => ({
      id: t.id,
      group: t.group,
      text: t.text,
      tier: t.tier,
      ilvl: t.ilvl,
      weight: effectiveWeight(t),
      side: t.side,
    })),
    provenance: input.provenance ?? defaultProvenance,
  };
}

/**
 * Evaluates all real PoE2 Breach Catalysts matching a target mod's tags on jewelry
 * and returns the highest-lift catalyst (if any improves hit probability over unboosted odds).
 */
export function findBestCatalystForTarget(input: {
  pool: ModPoolSpec;
  ilvl: number;
  target: string;
  lever?: string;
  sideOmen?: "sinistral_exaltation" | "dextral_exaltation" | null;
  quality?: number;
  existingGroups?: string[];
  openPrefixes?: number;
  openSuffixes?: number;
  minTier?: number;
}): {
  catalyst: CatalystSpec;
  quality: number;
  baselineProb: number;
  boostedProb: number;
  lift: number;
  odds: CraftOddsResultWithDetails;
} | null {
  const quality = input.quality != null && Number.isFinite(input.quality) ? Math.max(0, Math.min(50, input.quality)) : 20;
  if (quality <= 0) return null;

  const base = computeCraftOdds({
    pool: input.pool,
    ilvl: input.ilvl,
    target: input.target,
    lever: input.lever,
    omen: input.sideOmen ?? null,
    existingGroups: input.existingGroups,
    openPrefixes: input.openPrefixes,
    openSuffixes: input.openSuffixes,
    minTier: input.minTier,
  });
  if (base.hitProbability <= 0 || base.matchedTiers.length === 0) return null;

  // Collect tags present on matched target tiers
  const matchedIds = new Set(base.matchedTiers.map((t) => t.id));
  const targetTags = new Set<string>();
  for (const t of input.pool.tiers) {
    if (matchedIds.has(t.id) && t.tags?.length) {
      for (const tag of t.tags) targetTags.add(tag.toLowerCase());
    }
  }
  if (targetTags.size === 0) return null;

  const omens = input.sideOmen ? [input.sideOmen, "catalysing_exaltation"] : ["catalysing_exaltation"];
  let best: {
    catalyst: CatalystSpec;
    quality: number;
    baselineProb: number;
    boostedProb: number;
    lift: number;
    odds: CraftOddsResultWithDetails;
  } | null = null;

  for (const spec of CATALYST_SPECS) {
    if (!spec.isRealCatalyst) continue;
    if (!spec.tags.some((tag) => targetTags.has(tag))) continue;
    const res = computeCraftOdds({
      pool: input.pool,
      ilvl: input.ilvl,
      target: input.target,
      lever: input.lever,
      omens,
      catalyst: spec.id,
      quality,
      existingGroups: input.existingGroups,
      openPrefixes: input.openPrefixes,
      openSuffixes: input.openSuffixes,
      minTier: input.minTier,
    });
    if (res.hitProbability > base.hitProbability * 1.02 && (!best || res.hitProbability > best.boostedProb)) {
      best = {
        catalyst: spec,
        quality,
        baselineProb: base.hitProbability,
        boostedProb: res.hitProbability,
        lift: res.hitProbability / base.hitProbability,
        odds: res,
      };
    }
  }

  return best;
}
