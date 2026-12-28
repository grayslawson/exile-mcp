import { isBurstOrNonAsScalingSkill } from "./jewels.js";
import {
  extractBuildDps,
  isUnsetRing,
  pickPositiveStat,
  pickStat,
  type ParsedPobBuild,
  type PobDamageBreakdown,
  type PobItemSlot,
} from "./parser.js";
import { POE2_RUNES_AND_CORES } from "./runes.js";
import { analyzePobTree, type PobTreeAnalysis } from "./tree.js";

export type DamageCadence =
  | "per_hit_burst"
  | "aps_sustained"
  | "dot_single_instance"
  | "cooldown_trigger"
  | "minion";

export type PrimaryDamageMetric = "AverageDamage" | "CombinedDPS" | "TotalDotDPS";

export type AttackSpeedValue = "low_or_trap" | "moderate" | "high";

export interface BuildScalingProfile {
  cadence: DamageCadence;
  primary_damage_metric: PrimaryDamageMetric;
  attack_speed_value: AttackSpeedValue;
  reasons: string[];
  scaling_guardrails: string[];
}

export interface BuildInteraction {
  id: string;
  label: string;
  pieces: string[];
  explanation: string;
}

export type SlotLockStatus = "build_defining" | "combo_enabler" | "replaceable";

export interface SlotLock {
  status: SlotLockStatus;
  reason: string;
}

export interface BuildInteractionSummary {
  interactions: BuildInteraction[];
  slot_locks: Record<string, SlotLock>;
}

export interface SlotStatContribution {
  fire_res: number;
  cold_res: number;
  light_res: number;
  chaos_res: number;
  str: number;
  dex: number;
  int: number;
  spirit: number;
  life: number;
  es: number;
}

export interface SlotReplacementFloors {
  fire_res: number;
  cold_res: number;
  light_res: number;
  chaos_res: number;
  spirit: number;
}

export interface SlotAttributeFloors {
  str: number;
  dex: number;
  int: number;
}

export interface SlotConstraint {
  slot: string;
  item_name: string;
  rarity: string;
  lock_status: SlotLockStatus;
  contributed: SlotStatContribution;
  replacement_floors: SlotReplacementFloors;
  /** Minimum Str/Dex/Int a replacement must provide to keep attribute requirements met. */
  attribute_floors?: SlotAttributeFloors;
  /** Functional base lock reason when the base itself grants a critical slot (e.g. Unset Ring +1 Skill Slot). */
  functional_base_lock?: string;
  warnings: string[];
}

export interface SlotConstraintLedger {
  current_caps: {
    fire_overcap: number;
    cold_overcap: number;
    lightning_overcap: number;
    chaos_overcap: number;
    unreserved_spirit: number | null;
    str: number;
    dex: number;
    int: number;
  };
  /** Str/Dex/Int headroom (`current - required`) and active requirements. */
  attribute_headroom?: {
    str: number;
    dex: number;
    int: number;
    req_str: number;
    req_dex: number;
    req_int: number;
  };
  /** Warning when Intelligence headroom is tight and swapping to high-Int ES bases risks bricking gear. */
  es_int_risk_warning?: string;
  by_slot: Record<string, SlotConstraint>;
}

/**
 * Structured stat input accepted by `classifyDamageCadence` and `computeSlotConstraints`.
 * Callers may pass either this audit-shaped summary or raw PoB `Record<string, number>` stats.
 */
export interface BuildIntelStatsInput {
  fire_res?: number;
  cold_res?: number;
  lightning_res?: number;
  chaos_res?: number;
  fire_res_overcap?: number;
  cold_res_overcap?: number;
  lightning_res_overcap?: number;
  chaos_res_overcap?: number;
  fire_res_uncapped?: number;
  cold_res_uncapped?: number;
  lightning_res_uncapped?: number;
  chaos_res_uncapped?: number;
  spirit?: number;
  spirit_unreserved?: number;
  str?: number;
  dex?: number;
  int?: number;
  is_ci?: boolean;
  damage_breakdown?: PobDamageBreakdown;
  raw_stats?: Record<string, number>;
}

export type StatsInput = BuildIntelStatsInput | Record<string, number>;

const GIANTS_BLOOD_NODE_ID = 32349;
const RES_CAP_TARGET = 75;

const MINION_SKILL_RE =
  /\b(?:skeleton|skeletal|zombie|spectre|raging spirit|summon|minion|raise|wolf pack|werewolf pack|arsonist|sniper|cleric|reaver|frost mage|storm mage|pain offering)\b/i;
const TRIGGER_GEM_RE =
  /\b(?:cast on critical|cast on shock|cast on freeze|cast on ignite|cast on block|cast on minion death|cast on elemental ailment|cast when stunned|triggered)\b/i;
const RETALIATION_OR_PARRY_RE =
  /\b(?:eviscerate|retaliation|counterattack|disengage|parry|fangs of frost|crushing fist)\b/i;
const SLAM_OR_WARCRY_RE =
  /\b(?:slam|hammer of the gods|perfect strike|seismic cry|infernal cry|ancestral cry|rallying cry|fortifying cry|sunder|plasma blast|snipe|guillotine|blood hunt)\b/i;
const BURST_SUPPORT_RE = /\b(?:fist of war|retaliation|hourglass)\b/i;

const KNOWN_ARMOUR_RUNE_BY_NAME = new Map(
  POE2_RUNES_AND_CORES.filter((r) => r.slot === "armour").map((r) => [r.name.toLowerCase(), r] as const),
);
const KNOWN_WEAPON_RUNE_BY_NAME = new Map(
  POE2_RUNES_AND_CORES.filter((r) => r.slot === "weapon").map((r) => [r.name.toLowerCase(), r] as const),
);

function isRawStatMap(stats: StatsInput | undefined): stats is Record<string, number> {
  if (!stats) return false;
  const knownStructuredKeys = new Set([
    "fire_res",
    "cold_res",
    "lightning_res",
    "chaos_res",
    "fire_res_overcap",
    "cold_res_overcap",
    "lightning_res_overcap",
    "chaos_res_overcap",
    "fire_res_uncapped",
    "cold_res_uncapped",
    "lightning_res_uncapped",
    "chaos_res_uncapped",
    "spirit",
    "spirit_unreserved",
    "str",
    "dex",
    "int",
    "is_ci",
    "damage_breakdown",
    "raw_stats",
  ]);
  const keys = Object.keys(stats);
  return keys.length > 0 && keys.every((k) => !knownStructuredKeys.has(k));
}

function getRawStats(build: ParsedPobBuild, stats?: StatsInput): Record<string, number> {
  if (!stats) return build.stats;
  if (isRawStatMap(stats)) return { ...build.stats, ...stats };
  return stats.raw_stats ? { ...build.stats, ...stats.raw_stats } : build.stats;
}

function getMainSkillGroup(build: ParsedPobBuild) {
  if (build.mainSkillGroup != null && build.skillGroups[build.mainSkillGroup]) {
    return build.skillGroups[build.mainSkillGroup]!;
  }
  return build.skillGroups.find(
    (g) => g.enabled && g.gems.some((gm) => gm.enabled && gm.name === build.mainSkill),
  );
}

function collectEnabledGems(build: ParsedPobBuild) {
  return build.skillGroups.flatMap((g) => (g.enabled ? g.gems.filter((gm) => gm.enabled) : []));
}

function collectAllItemText(item: PobItemSlot): string {
  return [...(item.implicits ?? []), ...(item.explicits ?? []), item.raw ?? ""].join("\n");
}

function hasItemNamed(build: ParsedPobBuild, pattern: RegExp): PobItemSlot | undefined {
  return build.items.find((i) => pattern.test(`${i.name} ${i.base}`));
}

function getItemLockPriority(status: SlotLockStatus): number {
  if (status === "build_defining") return 3;
  if (status === "combo_enabler") return 2;
  return 1;
}

function setSlotLock(
  locks: Record<string, SlotLock>,
  slot: string,
  status: SlotLockStatus,
  reason: string,
): void {
  const existing = locks[slot];
  if (!existing || getItemLockPriority(status) > getItemLockPriority(existing.status)) {
    locks[slot] = { status, reason };
  }
}

function safeAnalyzeTree(build: ParsedPobBuild, tree?: PobTreeAnalysis): PobTreeAnalysis | null {
  if (tree) return tree;
  try {
    return analyzePobTree(build);
  } catch {
    return null;
  }
}

function isFlaskOrCharmSlot(slot: string): boolean {
  return /^(?:Flask|Charm)\s+\d+$/i.test(slot);
}

function isInactiveSwapSlot(slot: string, item: PobItemSlot, build: ParsedPobBuild): boolean {
  if (item.isSwap) return true;
  const activeSet = build.activeWeaponSet ?? (build.useSecondWeaponSet ? 2 : 1);
  if (activeSet === 1 && /\b(?:Swap|Set 3)$/i.test(slot)) return true;
  if (activeSet === 2 && /\bSet 3$/i.test(slot)) return true;
  return false;
}

function parseNumericToken(raw: string): number {
  const trimmed = raw.trim();
  const rangeMatch = trimmed.match(/^([+-]?)\(\s*(-?\d+(?:\.\d+)?)\s*(?:-|to|–)\s*(-?\d+(?:\.\d+)?)\s*\)$/);
  if (rangeMatch) {
    const sign = rangeMatch[1] === "-" ? -1 : 1;
    return sign * ((Number(rangeMatch[2]) + Number(rangeMatch[3])) / 2);
  }
  const numMatch = trimmed.match(/^[+]?(-?\d+(?:\.\d+)?)$/);
  return numMatch ? Number(numMatch[1]) : 0;
}

/** Only Shaman characters (`CanUseBonded = true`) activate `Bonded:` rune modifiers in PoE 2 1.0.1. */
export function canUseBondedRunes(build: Pick<ParsedPobBuild, "ascendancy">): boolean {
  return /\bshaman\b/i.test(build.ascendancy ?? "");
}

/** Extracts deduplicated tag-stripped `Bonded:` rune modifier lines from an item. */
export function extractBondedModLines(item: PobItemSlot): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  const raw = item.raw ?? "";
  const candidates: string[] = [...(item.implicits ?? []), ...(item.explicits ?? [])];
  if (raw) {
    const impMatch = raw.match(/^Implicits:\s*\d+\s*\r?\n([\s\S]*)$/im);
    if (impMatch?.[1]) candidates.push(...impMatch[1].split(/\r?\n/));
  }
  for (const line of candidates) {
    const stripped = line
      .replace(/<ModRange\b[^>]*\/?>/gi, "")
      .replace(/\{[^}]*\}/g, "")
      .trim();
    if (!/^\s*Bonded:\s*/i.test(stripped)) continue;
    const key = stripped.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(stripped);
  }
  return out;
}

const TIGHT_INT_HEADROOM_THRESHOLD = 25;
const ARMOUR_OR_ES_SLOT_RE = /^(?:Body Armour|Helmet|Gloves|Boots|Weapon 2)$/i;

function cleanModForParsing(line: string, allowBonded = true): string | null {
  const stripped = line
    .replace(/<ModRange\b[^>]*\/?>/gi, "")
    .replace(/\{[^}]*\}/g, "")
    .trim();
  if (/^\s*Bonded:\s*/i.test(stripped)) {
    if (!allowBonded) return null;
    return stripped.replace(/^\s*Bonded:\s*/i, "").trim();
  }
  return stripped;
}

const SIGNED_VALUE_PATTERN = "([+-]?(?:\\(\\s*-?\\d+(?:\\.\\d+)?\\s*(?:-|to|–)\\s*-?\\d+(?:\\.\\d+)?\\s*\\)|\\d+(?:\\.\\d+)?))";

function parseSingleModContribution(
  rawLine: string,
  item: PobItemSlot,
  out: SlotStatContribution,
  allowBonded = true,
): void {
  const line = cleanModForParsing(rawLine, allowBonded);
  if (!line) return;

  // Ignore enemy/minion/conditional-offense lines that do not grant player defensive stats or attributes
  if (/^(?:Grants Skill:|Enemies|Minions|Allies|Hits against|Nearby Enemies|Allocates )/i.test(line)) return;
  if (/\b(?:maximum\s+(?:fire|cold|lightning|chaos|all\s+elemental)\s+resistance|resistance\s+penetration|ignores?\s+.*resistance|attribute\s+requirements?)\b/i.test(line)) {
    return;
  }

  // Handle "per Socketed Rune" / "per Soul Core" / "per filled Socket" scaling (e.g. Morior Invictus)
  let multiplier = 1;
  if (/\bper\s+(?:socketed\s+(?:rune|soul\s+core|idol)|filled\s+socket)\b/i.test(line)) {
    const filledRunes = (item.runes ?? []).filter((r) => r && r.trim() && r.trim().toLowerCase() !== "none").length;
    multiplier = filledRunes > 0 ? filledRunes : (item.sockets ?? 0);
    if (multiplier <= 0) return;
  }

  // All Elemental Resistances
  const allEleRe = new RegExp(`^${SIGNED_VALUE_PATTERN}%\\s+to\\s+all\\s+Elemental\\s+Resistances?`, "i");
  const allEleMatch = line.match(allEleRe);
  if (allEleMatch) {
    const v = parseNumericToken(allEleMatch[1]!) * multiplier;
    out.fire_res += v;
    out.cold_res += v;
    out.light_res += v;
    return;
  }

  // Combo elemental/chaos resistances (e.g. "+14% to Fire and Cold Resistances")
  const comboResRe = new RegExp(
    `^${SIGNED_VALUE_PATTERN}%\\s+to\\s+(Fire|Cold|Lightning|Chaos)\\s+and\\s+(Fire|Cold|Lightning|Chaos)\\s+Resistances?`,
    "i",
  );
  const comboResMatch = line.match(comboResRe);
  if (comboResMatch) {
    const v = parseNumericToken(comboResMatch[1]!) * multiplier;
    for (const el of [comboResMatch[2]!.toLowerCase(), comboResMatch[3]!.toLowerCase()]) {
      if (el === "fire") out.fire_res += v;
      else if (el === "cold") out.cold_res += v;
      else if (el === "lightning") out.light_res += v;
      else if (el === "chaos") out.chaos_res += v;
    }
    return;
  }

  // Single resistance
  const singleResRe = new RegExp(`^${SIGNED_VALUE_PATTERN}%\\s+to\\s+(Fire|Cold|Lightning|Chaos)\\s+Resistance`, "i");
  const singleResMatch = line.match(singleResRe);
  if (singleResMatch) {
    const v = parseNumericToken(singleResMatch[1]!) * multiplier;
    const el = singleResMatch[2]!.toLowerCase();
    if (el === "fire") out.fire_res += v;
    else if (el === "cold") out.cold_res += v;
    else if (el === "lightning") out.light_res += v;
    else if (el === "chaos") out.chaos_res += v;
    return;
  }

  // All Attributes
  const allAttrRe = new RegExp(`^${SIGNED_VALUE_PATTERN}\\s+to\\s+all\\s+Attributes`, "i");
  const allAttrMatch = line.match(allAttrRe);
  if (allAttrMatch) {
    const v = parseNumericToken(allAttrMatch[1]!) * multiplier;
    out.str += v;
    out.dex += v;
    out.int += v;
    return;
  }

  // Combo attributes (e.g. "+14 to Strength and Dexterity")
  const comboAttrRe = new RegExp(
    `^${SIGNED_VALUE_PATTERN}\\s+to\\s+(Strength|Dexterity|Intelligence)\\s+and\\s+(Strength|Dexterity|Intelligence)`,
    "i",
  );
  const comboAttrMatch = line.match(comboAttrRe);
  if (comboAttrMatch) {
    const v = parseNumericToken(comboAttrMatch[1]!) * multiplier;
    for (const attr of [comboAttrMatch[2]!.toLowerCase(), comboAttrMatch[3]!.toLowerCase()]) {
      if (attr === "strength") out.str += v;
      else if (attr === "dexterity") out.dex += v;
      else if (attr === "intelligence") out.int += v;
    }
    return;
  }

  // Single attribute
  const singleAttrRe = new RegExp(`^${SIGNED_VALUE_PATTERN}\\s+to\\s+(Strength|Dexterity|Intelligence)(?:\\b|$)`, "i");
  const singleAttrMatch = line.match(singleAttrRe);
  if (singleAttrMatch) {
    const v = parseNumericToken(singleAttrMatch[1]!) * multiplier;
    const attr = singleAttrMatch[2]!.toLowerCase();
    if (attr === "strength") out.str += v;
    else if (attr === "dexterity") out.dex += v;
    else if (attr === "intelligence") out.int += v;
    return;
  }

  // Spirit
  const spiritRe = new RegExp(`^${SIGNED_VALUE_PATTERN}\\s+to\\s+(?:maximum\\s+)?Spirit(?:\\b|$)`, "i");
  const spiritMatch = line.match(spiritRe);
  if (spiritMatch) {
    out.spirit += parseNumericToken(spiritMatch[1]!) * multiplier;
    return;
  }

  // Flat maximum Life
  const lifeRe = new RegExp(`^${SIGNED_VALUE_PATTERN}\\s+to\\s+maximum\\s+Life(?:\\b|$)`, "i");
  const lifeMatch = line.match(lifeRe);
  if (lifeMatch) {
    out.life += parseNumericToken(lifeMatch[1]!) * multiplier;
    return;
  }

  // Flat maximum Energy Shield
  const esRe = new RegExp(`^${SIGNED_VALUE_PATTERN}\\s+to\\s+maximum\\s+Energy\\s+Shield(?:\\b|$)`, "i");
  const esMatch = line.match(esRe);
  if (esMatch) {
    out.es += parseNumericToken(esMatch[1]!) * multiplier;
  }
}

function zeroContribution(): SlotStatContribution {
  return {
    fire_res: 0,
    cold_res: 0,
    light_res: 0,
    chaos_res: 0,
    str: 0,
    dex: 0,
    int: 0,
    spirit: 0,
    life: 0,
    es: 0,
  };
}

function roundContribution(c: SlotStatContribution): SlotStatContribution {
  return {
    fire_res: Math.round(c.fire_res),
    cold_res: Math.round(c.cold_res),
    light_res: Math.round(c.light_res),
    chaos_res: Math.round(c.chaos_res),
    str: Math.round(c.str),
    dex: Math.round(c.dex),
    int: Math.round(c.int),
    spirit: Math.round(c.spirit),
    life: Math.round(c.life),
    es: Math.round(c.es),
  };
}

function parseItemContribution(item: PobItemSlot, allowBonded = true): SlotStatContribution {
  const out = zeroContribution();
  const raw = item.raw ?? "";

  // Base item property headers (e.g. Sceptre "Spirit: 42" or Armour "Energy Shield: 443")
  const headerSpiritMatch = raw.match(/^Spirit:\s*(\d+)/im);
  const headerSpirit = headerSpiritMatch ? Number(headerSpiritMatch[1]) : 0;
  const headerEsMatch = raw.match(/^Energy Shield:\s*(\d+)/im);
  const headerEs = headerEsMatch ? Number(headerEsMatch[1]) : 0;

  // Prefer structured implicit/explicit lines from parser; fall back to raw lines after Implicits: header.
  const modLines: string[] = [];
  if ((item.implicits?.length ?? 0) > 0 || (item.explicits?.length ?? 0) > 0) {
    modLines.push(...(item.implicits ?? []), ...(item.explicits ?? []));
  } else if (raw) {
    const impMatch = raw.match(/^Implicits:\s*\d+\s*\r?\n([\s\S]*)$/im);
    if (impMatch?.[1]) {
      modLines.push(...impMatch[1].split(/\r?\n/));
    }
  }

  for (const line of modLines) {
    parseSingleModContribution(line, item, out, allowBonded);
  }

  // If raw does NOT already contain {rune} expanded lines, supplement known socketed rune bonuses
  const hasExpandedRuneMods = /\{rune\}/i.test(raw);
  const isWeaponSlot = /^Weapon\s+1\b/i.test(item.slot) || (
    /^Weapon\s+2\b/i.test(item.slot) && !/\b(?:shield|targe|buckler|focus|quiver)\b/i.test(item.base)
  );
  if (!hasExpandedRuneMods && item.runes && item.runes.length > 0) {
    for (const rawRune of item.runes) {
      const normalized = rawRune
        .replace(/^Rune:\s*/i, "")
        .replace(/\s*\([^)]*crafted mods?\)\s*$/i, "")
        .trim()
        .toLowerCase();
      const def = isWeaponSlot
        ? (KNOWN_WEAPON_RUNE_BY_NAME.get(normalized) ?? KNOWN_ARMOUR_RUNE_BY_NAME.get(normalized))
        : KNOWN_ARMOUR_RUNE_BY_NAME.get(normalized);
      if (!def) continue;
      if (def.fireRes) out.fire_res += def.fireRes;
      if (def.coldRes) out.cold_res += def.coldRes;
      if (def.lightningRes) out.light_res += def.lightningRes;
      if (def.chaosRes) out.chaos_res += def.chaosRes;
      if (def.allEleRes) {
        out.fire_res += def.allEleRes;
        out.cold_res += def.allEleRes;
        out.light_res += def.allEleRes;
      }
      if (def.str) out.str += def.str;
      if (def.dex) out.dex += def.dex;
      if (def.int) out.int += def.int;
      if (def.life) out.life += def.life;
      if (def.es) out.es += def.es;
    }
  }

  // Add base Spirit property on sceptres/unique body armours unless it's already clearly a flat mod line only
  if (headerSpirit > 0) {
    out.spirit += headerSpirit;
  }

  // Use local Energy Shield header when present on armour/shields/foci so flat ES mods aren't double-counted
  if (headerEs > 0) {
    out.es = Math.max(headerEs, out.es);
  }

  return roundContribution(out);
}

/**
 * Classifies how a PoE2 build actually scales damage so agents never over-value
 * Attack Speed on burst, retaliation, parry-consume, cooldown, slam, minion, or
 * single-instance Bleed/Ignite builds.
 */
export function classifyDamageCadence(
  build: ParsedPobBuild,
  stats?: StatsInput,
): BuildScalingProfile {
  const rawStats = getRawStats(build, stats);
  const breakdown: PobDamageBreakdown =
    stats && !isRawStatMap(stats) && stats.damage_breakdown
      ? stats.damage_breakdown
      : extractBuildDps(rawStats);

  const mainSkill = (build.mainSkill ?? "").trim();
  const mainGroup = getMainSkillGroup(build);
  const mainGems = mainGroup?.gems.filter((g) => g.enabled) ?? [];
  const enabledGems = collectEnabledGems(build);

  const hasGreentusk = Boolean(hasItemNamed(build, /greentusk/i));
  const hasFistOfWarOrBurstSupport = mainGems.some((g) => BURST_SUPPORT_RE.test(g.name));
  const hasTriggerSupport =
    mainGems.some((g) => TRIGGER_GEM_RE.test(g.name)) ||
    TRIGGER_GEM_RE.test(mainSkill);
  const hasRetaliationOrParry =
    RETALIATION_OR_PARRY_RE.test(mainSkill) || hasGreentusk;
  const hasSlamOrWarcry = SLAM_OR_WARCRY_RE.test(mainSkill);
  const hasCooldownStat =
    typeof (rawStats.Cooldown ?? rawStats.CooldownTime) === "number" &&
    Number.isFinite(rawStats.Cooldown ?? rawStats.CooldownTime) &&
    (rawStats.Cooldown ?? rawStats.CooldownTime)! >= 1.5;

  const minionDps = pickPositiveStat(rawStats, "MinionTotalDPS", "MinionCombinedDPS");
  const totalHitDps = Math.max(0, pickStat(rawStats, "TotalDPS"));
  const isMinionBuild =
    (minionDps > 0 && minionDps >= totalHitDps && minionDps >= breakdown.total_dot_dps) ||
    (MINION_SKILL_RE.test(mainSkill) && minionDps >= totalHitDps * 0.5);

  const reasons: string[] = [];
  const scaling_guardrails: string[] = [];

  if (isMinionBuild) {
    reasons.push(
      `Main skill (${mainSkill || "minion"}) and/or Minion DPS (${Math.round(minionDps).toLocaleString()}) indicate a minion-scaling build.`,
    );
    scaling_guardrails.push(
      "Do NOT value player Attack Speed or weapon flat damage unless explicitly shared with minions (e.g. Generosity/Rallying Cry).",
      "Prioritize +Level of all Minion Skills, Spirit capacity, Minion Damage, and Minion Critical/Speed stats.",
    );
    return {
      cadence: "minion",
      primary_damage_metric: "CombinedDPS",
      attack_speed_value: "low_or_trap",
      reasons,
      scaling_guardrails,
    };
  }

  // Single-instance DoT dominance (Bleed or Ignite do not stack infinitely in PoE2 1.0)
  const isSingleInstanceDot =
    breakdown.dominant_profile === "bleed_dot" ||
    breakdown.dominant_profile === "ignite_dot";
  if (isSingleInstanceDot) {
    const ailmentLabel = breakdown.dominant_profile === "bleed_dot" ? "Bleed" : "Ignite";
    const sharePct =
      breakdown.dominant_profile === "bleed_dot"
        ? breakdown.bleed_share_pct
        : breakdown.dot_share_pct;
    reasons.push(
      `${ailmentLabel} DoT accounts for ${sharePct}% of primary DPS (${breakdown.total_dot_dps.toLocaleString()} TotalDotDPS).`,
    );
    if (hasRetaliationOrParry) {
      reasons.push(
        hasGreentusk
          ? `Greentusk parry-consume swap loop pairs with single-instance ${ailmentLabel} scaling.`
          : `Retaliation/parry-consume skill (${mainSkill}) gates cadence independently of Attack Speed.`,
      );
    }
    if (hasFistOfWarOrBurstSupport) {
      reasons.push("Burst support gem (Fist of War / Retaliation / Hourglass) rewards large infrequent hits.");
    }
    scaling_guardrails.push(
      `Do NOT overvalue Attack Speed on jewels, rings, or weapons — ${ailmentLabel} is capped as a highest-hit DoT rather than ramping linearly with APS.`,
      `Evaluate upgrades by TotalDotDPS / AverageDamage (single-hit magnitude), NOT inflated Attack Speed DPS.`,
      "Prioritize per-hit base damage (flat & increased Physical/Elemental), +gem levels, Critical Hit scaling (if crit-ailment), and Magnitude of Ailments.",
    );
    return {
      cadence: "dot_single_instance",
      primary_damage_metric: "TotalDotDPS",
      attack_speed_value: "low_or_trap",
      reasons,
      scaling_guardrails,
    };
  }

  // Trigger / meta-skill / cooldown spell builds
  if (hasTriggerSupport || (hasCooldownStat && !hasRetaliationOrParry && !hasSlamOrWarcry)) {
    const triggerGemNames = mainGems.filter((g) => TRIGGER_GEM_RE.test(g.name)).map((g) => g.name);
    if (triggerGemNames.length > 0) {
      reasons.push(`Main skill group is trigger-gated (${triggerGemNames.join(", ")}).`);
    } else if (TRIGGER_GEM_RE.test(mainSkill)) {
      reasons.push(`Main skill (${mainSkill}) is a trigger/meta skill.`);
    }
    if (hasCooldownStat) {
      reasons.push(`Skill cooldown is ${Math.round((rawStats.Cooldown ?? rawStats.CooldownTime)! * 100) / 100}s.`);
    }
    const isCoC = [...triggerGemNames, mainSkill].some((n) => /cast on critical|cast on shock/i.test(n));
    scaling_guardrails.push(
      "Do NOT treat tooltip CombinedDPS as sustained boss DPS when cooldowns, Energy generation, or Block/Crit triggers gate real cadence.",
      isCoC
        ? "Balance trigger consistency (Crit Chance / Shock chance / Energy gain) with per-hit AverageDamage, +gem levels, and Cooldown Recovery Rate."
        : "Prioritize AverageDamage, +Level of Skills, Cooldown Recovery Rate, and Energy/trigger reliability over raw Attack Speed.",
    );
    return {
      cadence: "cooldown_trigger",
      primary_damage_metric: "AverageDamage",
      attack_speed_value: isCoC ? "moderate" : "low_or_trap",
      reasons,
      scaling_guardrails,
    };
  }

  // Per-hit burst: Eviscerate, Greentusk parry-consume, retaliation, slams, Fist of War, etc.
  const isBurstSkill =
    hasRetaliationOrParry ||
    hasSlamOrWarcry ||
    hasFistOfWarOrBurstSupport ||
    isBurstOrNonAsScalingSkill(mainSkill, {
      dominantProfile: breakdown.dominant_profile,
      mainSkillGroupGems: mainGroup?.gems,
      stats: rawStats,
    });
  if (isBurstSkill) {
    if (hasGreentusk) {
      reasons.push("Greentusk weapon-swap parry-consume loop scales off single massive hits, not sustained swinging.");
    }
    if (RETALIATION_OR_PARRY_RE.test(mainSkill)) {
      reasons.push(`Main skill (${mainSkill}) is a retaliation/parry-consume burst skill.`);
    } else if (hasSlamOrWarcry) {
      reasons.push(`Main skill (${mainSkill}) is a slow slam/warcry/charge-gated burst attack.`);
    } else if (mainSkill) {
      reasons.push(`Main skill (${mainSkill}) is classified as a burst/cooldown/non-AS-scaling skill.`);
    }
    if (hasFistOfWarOrBurstSupport) {
      const burstSups = mainGems.filter((g) => BURST_SUPPORT_RE.test(g.name)).map((g) => g.name);
      reasons.push(`Uses burst/cooldown support(s): ${burstSups.join(", ")}.`);
    }
    if (hasCooldownStat) {
      reasons.push(`Skill has a ${Math.round((rawStats.Cooldown ?? rawStats.CooldownTime)! * 100) / 100}s cooldown.`);
    }
    if (enabledGems.some((g) => /eviscerate/i.test(g.name)) && !/eviscerate/i.test(mainSkill)) {
      reasons.push("Build enables Eviscerate (parry/retaliation burst skill).");
    }
    scaling_guardrails.push(
      "Do NOT overvalue Attack Speed on rings, jewels, gloves, or weapon mods — burst/retaliation/parry-consume/cooldown skills are NOT bottlenecked by APS.",
      "Compare gear and passive upgrades using AverageDamage (per-hit damage), NOT raw CombinedDPS inflated by Attack Speed.",
      "Prioritize flat & increased Physical/Elemental damage, +Level of Melee/Skill gems, Critical Hit Chance & Critical Damage Bonus, extra damage gain, and Ailment Magnitude.",
    );
    return {
      cadence: "per_hit_burst",
      primary_damage_metric: "AverageDamage",
      attack_speed_value: "low_or_trap",
      reasons,
      scaling_guardrails,
    };
  }

  // Standard sustained attack / spell / stacking poison build
  const isPoisonDot = breakdown.dominant_profile === "poison_dot" || breakdown.dominant_profile === "dot";
  reasons.push(
    isPoisonDot
      ? `${mainSkill || "Main skill"} scales stacking DoT (${breakdown.dot_share_pct}% DoT share) with sustained hit/cast cadence.`
      : `${mainSkill || "Main skill"} scales continuously with hit/cast cadence (${breakdown.dominant_profile}).`,
  );
  scaling_guardrails.push(
    isPoisonDot
      ? "Stacking Poison/DoT builds benefit from sustained hit/cast rate alongside flat damage, +gem levels, and Ailment Magnitude."
      : "Sustained hit builds scale directly with Attack/Cast Speed alongside flat damage, +gem levels, Penetration, and Critical stats.",
  );
  const aps = pickStat(rawStats, "Speed");
  return {
    cadence: "aps_sustained",
    primary_damage_metric: isPoisonDot ? "TotalDotDPS" : "CombinedDPS",
    attack_speed_value: aps >= 2.5 || !isPoisonDot ? "high" : "moderate",
    reasons,
    scaling_guardrails,
  };
}

/**
 * Detects core PoE2 1.0 item/gem/keystone interaction loops and computes slot locks
 * so downstream optimizers never suggest replacing build-defining uniques or swaps.
 */
export function detectBuildInteractions(
  build: ParsedPobBuild,
  tree?: PobTreeAnalysis,
): BuildInteractionSummary {
  const analyzedTree = safeAnalyzeTree(build, tree);
  const interactions: BuildInteraction[] = [];
  const slot_locks: Record<string, SlotLock> = {};
  const enabledGems = collectEnabledGems(build);

  const keystoneNames = new Set((analyzedTree?.keystones ?? []).map((k) => k.name.toLowerCase()));
  const notableAndAscNames = [
    ...(analyzedTree?.notables ?? []).map((n) => ({ name: n.name, stats: n.stats.join(" ") })),
    ...(analyzedTree?.ascendancy_notables ?? []).map((n) => ({ name: n.name, stats: n.stats.join(" ") })),
  ];
  const hasKeystone = (re: RegExp) => [...keystoneNames].some((k) => re.test(k));

  // 1. Viper Cap + Surrounded tree nodes
  const viperCap = hasItemNamed(build, /viper\s+cap/i);
  if (viperCap) {
    const surroundedNodes = notableAndAscNames.filter((n) =>
      /\bsurrounded\b/i.test(`${n.name} ${n.stats}`),
    );
    const hasSurroundedTree = surroundedNodes.length > 0;
    const pieces = [
      `${viperCap.name} (${viperCap.slot})`,
      ...surroundedNodes.slice(0, 4).map((n) => n.name),
    ];
    interactions.push({
      id: "viper_cap_surrounded",
      label: hasSurroundedTree ? "Viper Cap + Surrounded Loop" : "Viper Cap (Surrounded Enabler)",
      pieces,
      explanation: hasSurroundedTree
        ? `Viper Cap forces enemies/state to keep Surrounded bonuses active for ${surroundedNodes.map((n) => n.name).join(", ")} even against single-target bosses.`
        : "Viper Cap lowers the enemy count required to count as Surrounded — enables Surrounded passive tree scaling against bosses.",
    });
    setSlotLock(
      slot_locks,
      viperCap.slot,
      hasSurroundedTree ? "build_defining" : "combo_enabler",
      hasSurroundedTree
        ? `Viper Cap enables Surrounded tree nodes (${surroundedNodes.map((n) => n.name).join(", ")}).`
        : "Viper Cap enables Surrounded mechanics; replacing breaks Surrounded uptime.",
    );
  }

  // 2. Greentusk weapon-swap Parried consumption loop
  const greentusk = hasItemNamed(build, /greentusk/i);
  if (greentusk) {
    const parryPieces = [`${greentusk.name} (${greentusk.slot})`];
    const hasEviscerate = enabledGems.some((g) => /eviscerate/i.test(g.name));
    const hasParry = enabledGems.some((g) => /\bparry\b/i.test(g.name));
    if (hasEviscerate) parryPieces.push("Eviscerate");
    if (hasParry) parryPieces.push("Parry");
    const targe = build.items.find((i) => /\b(?:targe|buckler)\b/i.test(i.base));
    if (targe && targe.slot !== greentusk.slot) parryPieces.push(`${targe.name} (${targe.slot})`);

    interactions.push({
      id: "greentusk_parry_swap",
      label: "Greentusk Parry-Consume Swap Loop",
      pieces: parryPieces,
      explanation:
        "Greentusk operates on weapon swap to apply/exploit the Parried debuff for high-leverage burst consumption (scales per-hit damage, NOT Attack Speed).",
    });
    setSlotLock(
      slot_locks,
      greentusk.slot,
      "build_defining",
      "Greentusk drives the weapon-swap Parried consumption loop; replacing breaks the core burst rotation.",
    );
    if (targe && targe.slot !== greentusk.slot) {
      setSlotLock(
        slot_locks,
        targe.slot,
        "combo_enabler",
        "Buckler/Targe enables Parry in the Greentusk burst loop.",
      );
    }
  }

  // 3. Morior Invictus per-socket scaling
  const morior = hasItemNamed(build, /morior\s+invictus/i);
  if (morior) {
    const runeCount = (morior.runes ?? []).filter((r) => r && r.trim() && r.trim().toLowerCase() !== "none").length;
    interactions.push({
      id: "morior_invictus_sockets",
      label: "Morior Invictus Per-Socket Scaling",
      pieces: [`${morior.name} (${morior.slot})`, `${morior.sockets ?? 0} sockets (${runeCount} filled)`],
      explanation:
        "Morior Invictus multiplies its rolled global modifiers (resistances, attributes, Spirit, or defences) for every filled Rune/Soul Core socket.",
    });
    setSlotLock(
      slot_locks,
      morior.slot,
      "build_defining",
      "Morior Invictus provides massive per-socket global scaling across resists/attributes/defences.",
    );
  }

  // 4. Cradle of Blood + Atalui's Bloodletting life-cost loop
  const cradleOfBlood = hasItemNamed(build, /cradle\s+of\s+blood/i);
  const ataluisGem = enabledGems.find((g) => /atalui'?s\s+bloodletting/i.test(g.name));
  const ataluisInItem = build.items.find((i) => /atalui'?s\s+bloodletting/i.test(collectAllItemText(i)));
  if (cradleOfBlood && (ataluisGem || ataluisInItem)) {
    interactions.push({
      id: "cradle_atalui_life_cost",
      label: "Cradle of Blood + Atalui's Bloodletting Loop",
      pieces: [
        `${cradleOfBlood.name} (${cradleOfBlood.slot})`,
        ataluisGem?.name ?? `${ataluisInItem!.name} (Atalui's Bloodletting)`,
      ],
      explanation:
        "Atalui's Bloodletting converts skill cost into Life cost scaled into extra Physical/damage while Cradle of Blood feeds the Life-cost recovery/scaling loop.",
    });
    setSlotLock(
      slot_locks,
      cradleOfBlood.slot,
      "build_defining",
      "Cradle of Blood is paired with Atalui's Bloodletting to sustain and scale the Life-cost loop.",
    );
  } else if (cradleOfBlood) {
    interactions.push({
      id: "cradle_of_blood",
      label: "Cradle of Blood Life-Cost Unique",
      pieces: [`${cradleOfBlood.name} (${cradleOfBlood.slot})`],
      explanation: "Cradle of Blood enables Life-cost scaling and recovery synergies.",
    });
    setSlotLock(
      slot_locks,
      cradleOfBlood.slot,
      "combo_enabler",
      "Cradle of Blood enables Life-cost synergies.",
    );
  } else if (ataluisGem) {
    interactions.push({
      id: "ataluis_bloodletting",
      label: "Atalui's Bloodletting Life-Cost Scaling",
      pieces: [ataluisGem.name],
      explanation:
        "Atalui's Bloodletting (Lineage support, max 1 copy equipped) converts mana cost to Life cost and grants Physical damage scaling based on Life spent.",
    });
  }

  // 5. Svalinn Cast on Block
  const svalinn = hasItemNamed(build, /svalinn/i);
  if (svalinn) {
    const cobGem = enabledGems.find((g) => /cast on block/i.test(g.name));
    interactions.push({
      id: "svalinn_cast_on_block",
      label: cobGem ? "Svalinn + Cast on Block Loop" : "Svalinn Lucky Block",
      pieces: [
        `${svalinn.name} (${svalinn.slot})`,
        ...(cobGem ? [cobGem.name] : []),
      ],
      explanation: cobGem
        ? "Svalinn grants Lucky Block Chance (PoE2 1.0 Block cap is 50%, so Lucky gives up to 75% effective avoid) and rapidly triggers Cast on Block."
        : "Svalinn grants Lucky Block Chance (effective avoidance significantly exceeds PoE2's 50% Block cap).",
    });
    setSlotLock(
      slot_locks,
      svalinn.slot,
      cobGem ? "build_defining" : "combo_enabler",
      cobGem
        ? "Svalinn powers Lucky Block + Cast on Block trigger consistency."
        : "Svalinn provides Lucky Block Chance beyond PoE2's 50% raw Block cap.",
    );
  }

  // 6. Giant's Blood dual-wield 2H
  const hasGiantsBlood =
    build.passiveNodeIds.includes(GIANTS_BLOOD_NODE_ID) || hasKeystone(/giant'?s\s+blood/i);
  if (hasGiantsBlood) {
    const w1 = build.items.find((i) => i.slot === "Weapon 1");
    const w2 = build.items.find((i) => i.slot === "Weapon 2");
    const pieces = ["Giant's Blood"];
    if (w1) pieces.push(`${w1.name} (${w1.slot})`);
    if (w2) pieces.push(`${w2.name} (${w2.slot})`);
    interactions.push({
      id: "giants_blood",
      label: "Giant's Blood (One-Handed 2H Weapons)",
      pieces,
      explanation:
        "Giant's Blood allows Two-Handed Axes, Maces, and Swords to be wielded in one hand (dual-wield 2H or 2H + Shield) at the cost of 3x Martial Weapon attribute requirements and halved inherent Life from Strength.",
    });
    if (w1 && /\b(?:two[- ]?hand|maul|greathammer|greatblade|greatsword|greataxe)\b/i.test(w1.base)) {
      setSlotLock(
        slot_locks,
        w1.slot,
        "combo_enabler",
        "2H weapon wielded in one hand via Giant's Blood (3x attribute requirements apply).",
      );
    }
  }

  // 7. Chaos Inoculation
  const life = pickPositiveStat(build.stats, "Life");
  const es = pickPositiveStat(build.stats, "EnergyShield", "Spec:EnergyShield");
  const hasCi = hasKeystone(/chaos\s+inoculation/i) || (life === 1 && es >= 500);
  if (hasCi) {
    interactions.push({
      id: "chaos_inoculation",
      label: "Chaos Inoculation (CI)",
      pieces: ["Chaos Inoculation"],
      explanation:
        "Sets maximum Life to 1 and grants immunity to Chaos damage and Bleed in PoE2 1.0 (avoid Life/Chaos Res mods; scale Energy Shield and Stun/Freeze thresholds).",
    });
  }

  // 8. Mind over Matter & Eldritch Battery
  const hasMom = hasKeystone(/mind\s+over\s+matter/i);
  const hasEb = hasKeystone(/eldritch\s+battery/i);
  if (hasMom) {
    interactions.push({
      id: "mind_over_matter",
      label: "Mind over Matter",
      pieces: ["Mind over Matter", ...(hasEb ? ["Eldritch Battery"] : [])],
      explanation: hasEb
        ? "Eldritch Battery converts Energy Shield into Mana, turning Mana into your primary damage-absorbing pool via Mind over Matter."
        : "Damage is taken from Mana before Life — prioritize maximum Mana and Mana regeneration/recovery alongside defensive layers.",
    });
  }
  if (hasEb) {
    interactions.push({
      id: "eldritch_battery",
      label: "Eldritch Battery",
      pieces: ["Eldritch Battery"],
      explanation: "Converts all Energy Shield into maximum Mana (note: Chaos still deals 2x to any remaining ES if any).",
    });
  }

  // 9. Cadiro's Gambit
  const cadiro = hasItemNamed(build, /cadiro'?s\s+gambit/i);
  if (cadiro) {
    interactions.push({
      id: "cadiros_gambit",
      label: "Cadiro's Gambit (Unique Quiver)",
      pieces: [`${cadiro.name} (${cadiro.slot})`],
      explanation:
        "Cadiro's Gambit modifies arrow/projectile behavior (note PoE2 1.0 removed +60% increased Damage per Chain — verify effective crit/chain scaling).",
    });
    setSlotLock(
      slot_locks,
      cadiro.slot,
      "combo_enabler",
      "Cadiro's Gambit modifies projectile/chain mechanics.",
    );
  }

  // 10. Heart of the Well
  const heartJewel = (build.jewels ?? []).find((j) => /heart\s+of\s+the\s+well/i.test(j.name));
  const heartItem = heartJewel ? undefined : hasItemNamed(build, /heart\s+of\s+the\s+well/i);
  if (heartJewel || heartItem) {
    const name = heartJewel?.name ?? heartItem!.name;
    interactions.push({
      id: "heart_of_the_well",
      label: "Heart of the Well (Desecrated Diamond)",
      pieces: [name],
      explanation:
        "Heart of the Well (Limited to 1) stacks multiple desecrated modifiers in a single jewel socket (e.g. Gain % as Extra elemental damage, Crit/Ailment scaling, Movement Speed).",
    });
  }

  // 11. Kalandra's Touch mirror ring
  const ring1 = build.items.find((i) => i.slot === "Ring 1");
  const ring2 = build.items.find((i) => i.slot === "Ring 2");
  if (ring1 && /kalandra'?s\s+touch/i.test(ring1.name)) {
    interactions.push({
      id: "kalandras_touch_mirror",
      label: "Kalandra's Touch Ring Mirror",
      pieces: [
        `${ring1.name} (Ring 1)`,
        ...(ring2 ? [`${ring2.name} (Ring 2)`] : []),
      ],
      explanation: ring2
        ? `Kalandra's Touch in Ring 1 mirrors ${ring2.name} in Ring 2 — every affix on Ring 2 counts twice.`
        : "Kalandra's Touch in Ring 1 has no opposite ring equipped to mirror.",
    });
    setSlotLock(slot_locks, "Ring 1", "build_defining", "Kalandra's Touch mirrors Ring 2 (2x stat leverage).");
    if (ring2) {
      setSlotLock(
        slot_locks,
        "Ring 2",
        "combo_enabler",
        "Ring 2 is mirrored onto Ring 1 by Kalandra's Touch — changes affect both ring slots.",
      );
    }
  } else if (ring2 && /kalandra'?s\s+touch/i.test(ring2.name)) {
    interactions.push({
      id: "kalandras_touch_mirror",
      label: "Kalandra's Touch Ring Mirror",
      pieces: [
        `${ring2.name} (Ring 2)`,
        ...(ring1 ? [`${ring1.name} (Ring 1)`] : []),
      ],
      explanation: ring1
        ? `Kalandra's Touch in Ring 2 mirrors ${ring1.name} in Ring 1 — every affix on Ring 1 counts twice.`
        : "Kalandra's Touch in Ring 2 has no opposite ring equipped to mirror.",
    });
    setSlotLock(slot_locks, "Ring 2", "build_defining", "Kalandra's Touch mirrors Ring 1 (2x stat leverage).");
    if (ring1) {
      setSlotLock(
        slot_locks,
        "Ring 1",
        "combo_enabler",
        "Ring 1 is mirrored onto Ring 2 by Kalandra's Touch — changes affect both ring slots.",
      );
    }
  }

  // 12. Sacred Flame sceptre
  const sacredFlame = hasItemNamed(build, /sacred\s+flame/i);
  if (sacredFlame) {
    interactions.push({
      id: "sacred_flame_aura",
      label: "Sacred Flame (Purity of Fire + Extra Fire)",
      pieces: [`${sacredFlame.name} (${sacredFlame.slot})`],
      explanation:
        "Sacred Flame grants Purity of Fire and % of Damage as Extra Fire (1.0 drops carry 50% reduced Spirit; legacy copies retain full Spirit).",
    });
    setSlotLock(
      slot_locks,
      sacredFlame.slot,
      "combo_enabler",
      "Sacred Flame provides Purity of Fire aura and extra Fire damage scaling.",
    );
  }

  // 13. Headhunter mapping belt
  const headhunter = hasItemNamed(build, /headhunter/i);
  if (headhunter) {
    interactions.push({
      id: "headhunter_mapping",
      label: "Headhunter (Mapping Only)",
      pieces: [`${headhunter.name} (${headhunter.slot})`],
      explanation:
        "Steals Rare monster modifiers during mapping but contributes zero stolen buffs in pure single-target Pinnacle boss arenas.",
    });
    setSlotLock(
      slot_locks,
      headhunter.slot,
      "combo_enabler",
      "Headhunter accelerates mapping (replaceable with a rare/bossing belt for Pinnacle fights).",
    );
  }

  // 14. Eviscerate + Targe/Buckler parry synergy (without Greentusk)
  const hasEviscerate = enabledGems.some((g) => /eviscerate/i.test(g.name));
  const shieldOffhand = build.items.find((i) => /\b(?:targe|buckler)\b/i.test(i.base));
  if (hasEviscerate && shieldOffhand && !greentusk) {
    interactions.push({
      id: "eviscerate_parry_shield",
      label: "Eviscerate + Parry Shield Loop",
      pieces: ["Eviscerate", `${shieldOffhand.name} (${shieldOffhand.slot})`],
      explanation:
        "Eviscerate consumes Parry/retaliation windows opened by Targe/Buckler for burst damage (scale per-hit damage, NOT Attack Speed).",
    });
    setSlotLock(
      slot_locks,
      shieldOffhand.slot,
      "combo_enabler",
      "Targe/Buckler enables Parry for Eviscerate burst windows.",
    );
  }

  // 15. Unset Ring functional base lock (+1 additional Skill Slot)
  for (const item of build.items) {
    if (isFlaskOrCharmSlot(item.slot) || isInactiveSwapSlot(item.slot, item, build)) continue;
    if (!isUnsetRing(item)) continue;
    setSlotLock(
      slot_locks,
      item.slot,
      "build_defining",
      `Unset Ring (${item.base}) grants 1 additional Skill Slot — do not swap to a non-Unset base without freeing a skill slot.`,
    );
  }

  // Populate default locks for all non-flask/non-charm active main gear slots
  for (const item of build.items) {
    if (isFlaskOrCharmSlot(item.slot)) continue;
    if (isInactiveSwapSlot(item.slot, item, build) && !slot_locks[item.slot]) continue;
    if (slot_locks[item.slot]) continue;
    if (item.rarity.toLowerCase() === "unique") {
      setSlotLock(
        slot_locks,
        item.slot,
        "combo_enabler",
        `${item.name} is a unique item — verify its unique mechanic before replacing.`,
      );
    } else {
      setSlotLock(
        slot_locks,
        item.slot,
        "replaceable",
        "Rare/magic slot with no detected build-defining lock; safe to upgrade while respecting replacement_floors.",
      );
    }
  }

  return { interactions, slot_locks };
}

function resolveCurrentUncapped(
  rawStats: Record<string, number>,
  structured: BuildIntelStatsInput | undefined,
  baseKey: string,
  overKey: string,
  totalKey: string,
  structCappedKey: "fire_res" | "cold_res" | "lightning_res" | "chaos_res",
  structOverKey: "fire_res_overcap" | "cold_res_overcap" | "lightning_res_overcap" | "chaos_res_overcap",
  structUncappedKey: "fire_res_uncapped" | "cold_res_uncapped" | "lightning_res_uncapped" | "chaos_res_uncapped",
): number {
  const sUncapped = structured?.[structUncappedKey];
  if (typeof sUncapped === "number" && Number.isFinite(sUncapped)) return sUncapped;
  if (typeof rawStats[totalKey] === "number" && Number.isFinite(rawStats[totalKey])) return rawStats[totalKey]!;

  const sCapped = structured?.[structCappedKey];
  const sOver = structured?.[structOverKey];
  if (typeof sCapped === "number" && Number.isFinite(sCapped)) {
    return sCapped + (typeof sOver === "number" && Number.isFinite(sOver) ? Math.max(0, sOver) : 0);
  }

  const capped = pickStat(rawStats, baseKey);
  const over = typeof rawStats[overKey] === "number" && Number.isFinite(rawStats[overKey])
    ? Math.max(0, rawStats[overKey]!)
    : 0;
  return capped + over;
}

/**
 * Computes the per-slot constraint ledger showing what breaks if each non-flask main
 * gear slot is unequipped, plus the exact minimum resistance/Spirit replacement floors
 * needed to remain at >= 75% resistance and >= 0 unreserved Spirit.
 */
export function computeSlotConstraints(
  build: ParsedPobBuild,
  stats?: StatsInput,
  interactions?: BuildInteractionSummary,
): SlotConstraintLedger {
  const rawStats = getRawStats(build, stats);
  const structured = stats && !isRawStatMap(stats) ? stats : undefined;
  const resolvedInteractions = interactions ?? detectBuildInteractions(build);

  const fireUncapped = resolveCurrentUncapped(
    rawStats,
    structured,
    "FireResist",
    "FireResistOverCap",
    "FireResistTotal",
    "fire_res",
    "fire_res_overcap",
    "fire_res_uncapped",
  );
  const coldUncapped = resolveCurrentUncapped(
    rawStats,
    structured,
    "ColdResist",
    "ColdResistOverCap",
    "ColdResistTotal",
    "cold_res",
    "cold_res_overcap",
    "cold_res_uncapped",
  );
  const lightUncapped = resolveCurrentUncapped(
    rawStats,
    structured,
    "LightningResist",
    "LightningResistOverCap",
    "LightningResistTotal",
    "lightning_res",
    "lightning_res_overcap",
    "lightning_res_uncapped",
  );
  const chaosUncapped = resolveCurrentUncapped(
    rawStats,
    structured,
    "ChaosResist",
    "ChaosResistOverCap",
    "ChaosResistTotal",
    "chaos_res",
    "chaos_res_overcap",
    "chaos_res_uncapped",
  );

  const life = pickPositiveStat(rawStats, "Life");
  const es = pickPositiveStat(rawStats, "EnergyShield", "Spec:EnergyShield");
  const isCi =
    structured?.is_ci ??
    ((life === 1 && es >= 500) || chaosUncapped >= 100);

  const unreservedSpirit: number | null =
    typeof structured?.spirit_unreserved === "number" && Number.isFinite(structured.spirit_unreserved)
      ? Math.round(structured.spirit_unreserved)
      : typeof rawStats.SpiritUnreserved === "number" && Number.isFinite(rawStats.SpiritUnreserved)
        ? Math.round(rawStats.SpiritUnreserved)
        : null;

  const currentStr = Math.round(structured?.str ?? pickStat(rawStats, "Str"));
  const currentDex = Math.round(structured?.dex ?? pickStat(rawStats, "Dex"));
  const currentInt = Math.round(structured?.int ?? pickStat(rawStats, "Int"));
  const allowBonded = canUseBondedRunes(build);
  const reqStr = Math.round(pickStat(rawStats, "ReqStr"));
  const reqDex = Math.round(pickStat(rawStats, "ReqDex"));
  const reqInt = Math.round(pickStat(rawStats, "ReqInt"));

  const attribute_headroom: NonNullable<SlotConstraintLedger["attribute_headroom"]> = {
    str: currentStr - reqStr,
    dex: currentDex - reqDex,
    int: currentInt - reqInt,
    req_str: reqStr,
    req_dex: reqDex,
    req_int: reqInt,
  };
  const intHeadroomTight = reqInt > 0 && attribute_headroom.int <= TIGHT_INT_HEADROOM_THRESHOLD;
  const es_int_risk_warning = intHeadroomTight
    ? `Tight Intelligence headroom (${attribute_headroom.int >= 0 ? `+${attribute_headroom.int}` : attribute_headroom.int} above ${reqInt} Int req) — avoid swapping to high-Int pure Energy Shield bases without adding Intelligence.`
    : undefined;

  const current_caps: SlotConstraintLedger["current_caps"] = {
    fire_overcap: Math.round(fireUncapped - RES_CAP_TARGET),
    cold_overcap: Math.round(coldUncapped - RES_CAP_TARGET),
    lightning_overcap: Math.round(lightUncapped - RES_CAP_TARGET),
    chaos_overcap: isCi ? 0 : Math.round(chaosUncapped - RES_CAP_TARGET),
    unreserved_spirit: unreservedSpirit,
    str: currentStr,
    dex: currentDex,
    int: currentInt,
  };

  const ring1 = build.items.find((i) => i.slot === "Ring 1");
  const ring2 = build.items.find((i) => i.slot === "Ring 2");
  const kalandraSlot =
    ring1 && /kalandra'?s\s+touch/i.test(ring1.name)
      ? "Ring 1"
      : ring2 && /kalandra'?s\s+touch/i.test(ring2.name)
        ? "Ring 2"
        : null;

  const by_slot: Record<string, SlotConstraint> = {};

  for (const item of build.items) {
    if (isFlaskOrCharmSlot(item.slot)) continue;
    if (isInactiveSwapSlot(item.slot, item, build)) continue;

    let contributed = parseItemContribution(item, allowBonded);
    const warnings: string[] = [];

    // Kalandra's Touch mirrors the opposite ring
    if (kalandraSlot && item.slot === kalandraSlot) {
      const mirroredRing = item.slot === "Ring 1" ? ring2 : ring1;
      if (mirroredRing) {
        contributed = parseItemContribution(mirroredRing, allowBonded);
        warnings.push(
          `Kalandra's Touch mirrors ${mirroredRing.slot} (${mirroredRing.name}) — unequipping loses a full mirrored copy of ${mirroredRing.slot}'s stats.`,
        );
      }
    } else if (kalandraSlot && (item.slot === "Ring 1" || item.slot === "Ring 2")) {
      warnings.push(
        `Mirrored by Kalandra's Touch in ${kalandraSlot} — every resistance/attribute/life change on ${item.slot} counts 2x.`,
      );
    }

    // Bonded: rune modifiers are strictly Shaman-only (CanUseBonded = false for all other ascendancies)
    if (!allowBonded) {
      const bondedLines = extractBondedModLines(item);
      if (bondedLines.length > 0) {
        warnings.push(
          `INACTIVE Bonded: ${bondedLines[0]} (CanUseBonded = false on ${build.ascendancy || "None"}).`,
        );
      }
    }

    const functional_base_lock = isUnsetRing(item)
      ? `Functional base lock: ${item.base} grants 1 additional Skill Slot — do not swap to a non-Unset ring base without freeing a skill slot.`
      : undefined;
    if (functional_base_lock) {
      warnings.push(functional_base_lock);
    }

    const afterFire = Math.round(fireUncapped - contributed.fire_res);
    const afterCold = Math.round(coldUncapped - contributed.cold_res);
    const afterLight = Math.round(lightUncapped - contributed.light_res);
    const afterChaos = Math.round(chaosUncapped - contributed.chaos_res);

    const replacement_floors: SlotReplacementFloors = {
      fire_res: Math.max(0, RES_CAP_TARGET - afterFire),
      cold_res: Math.max(0, RES_CAP_TARGET - afterCold),
      light_res: Math.max(0, RES_CAP_TARGET - afterLight),
      chaos_res: isCi ? 0 : Math.max(0, RES_CAP_TARGET - afterChaos),
      spirit:
        unreservedSpirit !== null
          ? Math.max(0, -(unreservedSpirit - contributed.spirit))
          : 0,
    };

    const attribute_floors: SlotAttributeFloors = {
      str: reqStr > 0 ? Math.max(0, reqStr - (currentStr - contributed.str)) : 0,
      dex: reqDex > 0 ? Math.max(0, reqDex - (currentDex - contributed.dex)) : 0,
      int: reqInt > 0 ? Math.max(0, reqInt - (currentInt - contributed.int)) : 0,
    };

    const resDrops: string[] = [];
    if (contributed.fire_res > 0 && afterFire < RES_CAP_TARGET) {
      resDrops.push(`Fire Res to ${afterFire}% (-${RES_CAP_TARGET - afterFire}% below cap)`);
    }
    if (contributed.cold_res > 0 && afterCold < RES_CAP_TARGET) {
      resDrops.push(`Cold Res to ${afterCold}% (-${RES_CAP_TARGET - afterCold}% below cap)`);
    }
    if (contributed.light_res > 0 && afterLight < RES_CAP_TARGET) {
      resDrops.push(`Lightning Res to ${afterLight}% (-${RES_CAP_TARGET - afterLight}% below cap)`);
    }
    if (!isCi && contributed.chaos_res > 0 && afterChaos < RES_CAP_TARGET) {
      resDrops.push(`Chaos Res to ${afterChaos}% (-${RES_CAP_TARGET - afterChaos}% below cap)`);
    }
    if (resDrops.length > 0) {
      warnings.push(`Unequipping ${item.slot} drops ${resDrops.join(" and ")}`);
    }

    if (unreservedSpirit !== null && contributed.spirit > 0) {
      const afterSpirit = unreservedSpirit - contributed.spirit;
      if (afterSpirit < 0) {
        warnings.push(
          `Unequipping ${item.slot} drops unreserved Spirit to ${afterSpirit} (${Math.abs(afterSpirit)} over-reserved — reserved skills/auras will disable)`,
        );
      }
    }

    if (reqStr > 0 && contributed.str > 0 && currentStr - contributed.str < reqStr) {
      const afterStr = currentStr - contributed.str;
      warnings.push(
        `Unequipping ${item.slot} drops Strength to ${afterStr} (${reqStr - afterStr} below ${reqStr} requirement)`,
      );
    }
    if (reqDex > 0 && contributed.dex > 0 && currentDex - contributed.dex < reqDex) {
      const afterDex = currentDex - contributed.dex;
      warnings.push(
        `Unequipping ${item.slot} drops Dexterity to ${afterDex} (${reqDex - afterDex} below ${reqDex} requirement)`,
      );
    }
    if (reqInt > 0 && contributed.int > 0 && currentInt - contributed.int < reqInt) {
      const afterInt = currentInt - contributed.int;
      warnings.push(
        `Unequipping ${item.slot} drops Intelligence to ${afterInt} (${reqInt - afterInt} below ${reqInt} requirement)`,
      );
    }

    if (intHeadroomTight && ARMOUR_OR_ES_SLOT_RE.test(item.slot)) {
      warnings.push(
        `Tight Int headroom (${attribute_headroom.int >= 0 ? `+${attribute_headroom.int}` : attribute_headroom.int} vs ${reqInt} req) — avoid high-Int ES bases.`,
      );
    }

    const lock = resolvedInteractions.slot_locks[item.slot];
    const lock_status: SlotLockStatus = lock?.status ?? "replaceable";
    if (lock_status === "build_defining" && lock && !functional_base_lock) {
      warnings.push(`Locked slot (${item.name}): ${lock.reason}`);
    }

    by_slot[item.slot] = {
      slot: item.slot,
      item_name: item.name,
      rarity: item.rarity,
      lock_status,
      contributed,
      replacement_floors,
      attribute_floors,
      ...(functional_base_lock ? { functional_base_lock } : {}),
      warnings,
    };
  }

  return {
    current_caps,
    attribute_headroom,
    ...(es_int_risk_warning ? { es_int_risk_warning } : {}),
    by_slot,
  };
}
