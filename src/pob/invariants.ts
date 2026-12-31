import { baseDefenceProfile } from "../trade/defence.js";
import { pickPositiveStat, pickStat, type ParsedPobBuild, type PobItemSlot } from "./parser.js";
import { computeBuildItemRarity } from "./rarity.js";
import { matchSocketBoundRune } from "./runes.js";
import { resolveTreePack } from "./tree.js";

type IndexedTreePack = ReturnType<typeof resolveTreePack>;

export type InvariantRegressionSeverity = "error" | "warning";

export type InvariantRegressionCategory =
  | "weapon_req"
  | "trigger_chain"
  | "empowerment"
  | "charge_generator"
  | "ascendancy_mechanic"
  | "scaling_layer"
  | "deflection"
  | "rarity"
  | "overcap"
  | "sustain"
  | "ailment_charm"
  | "tankiness"
  | "constraints"
  | "socketable";

/** PoE2 1.0 elemental Exposure penalty applied to uncapped resistance. */
export const POE2_EXPOSURE_PENALTY_PCT = 30;

export interface EleResistSnapshot {
  capped: number | null;
  max_res: number;
  overcap: number | null;
  uncapped: number | null;
  /** Effective resistance after PoE2 1.0 -30% Exposure: min(max_res, uncapped - 30). */
  post_exposure_res: number | null;
}

/** Optional user or character-level hard rules enforced during build diffs. */
export interface BuildConstraints {
  locked_gems?: string[];
  locked_slots?: string[];
  min_rarity_pct?: number;
  banned_base_types?: string[];
  min_armour?: number;
  min_life?: number;
  min_ele_overcap_pct?: number;
  never_divine?: string[];
}

export interface InvariantRegression {
  id: string;
  severity: InvariantRegressionSeverity;
  category: InvariantRegressionCategory;
  message: string;
  fix: string;
}

export interface BuildInvariantSnapshot {
  weapon_classes: {
    dagger_active: boolean;
    dagger_any_set: boolean;
    bow_active: boolean;
    bow_any_set: boolean;
    shield_active: boolean;
    shield_any_set: boolean;
  };
  shroud: {
    active: boolean;
    has_dagger: boolean;
  };
  hyrris_draw: {
    active: boolean;
    has_bow: boolean;
    skill_name: string | null;
  };
  shield_skills: {
    active: boolean;
    names: string[];
    has_shield: boolean;
  };
  has_svalinn: boolean;
  has_sand_of_the_dunes: boolean;
  has_sandblast: boolean;
  has_stun_ii: boolean;
  has_stun_ii_on_sandblast: boolean;
  stun_buildup_sources: string[];
  stun_buildup_source_count: number;
  has_bat_idol: boolean;
  bat_idol_slots: string[];
  has_blood_ground_source: boolean;
  satiated_payoff_nodes: string[];
  has_rageforged_ii: boolean;
  rage_sources: string[];
  rage_source_count: number;
  has_eviscerate: boolean;
  uses_frenzy_charges: boolean;
  has_engage: boolean;
  has_greentusk: boolean;
  frenzy_generators: string[];
  has_karui_artefacts: boolean;
  has_cradle_of_blood: boolean;
  armour_to_ele_pct: number;
  has_iron_reflexes: boolean;
  has_legacy_of_granite: boolean;
  armour: number;
  evasion: number;
  total_ehp: number;
  max_hit_taken: {
    physical: number;
    fire: number;
    cold: number;
    lightning: number;
    chaos: number;
  };
  life: number;
  deflect_chance: number;
  evade_chance: number;
  deflect_or_evade_pct: number;
  rarity_pct: number;
  ele_overcap: {
    fire: number | null;
    cold: number | null;
    lightning: number | null;
  };
  ele_res: {
    fire: EleResistSnapshot;
    cold: EleResistSnapshot;
    lightning: EleResistSnapshot;
  };
  life_cost_per_sec: number;
  life_leech_rate: number;
  life_regen_rate: number;
  has_life_recovery_stats: boolean;
  mana_cost_per_sec: number;
  mana_regen_rate: number;
  mana_leech_rate: number;
  has_mana_recovery_stats: boolean;
  ailment_immunities: {
    shock: string[];
    ignite: string[];
    freeze: string[];
  };
  has_time_of_need: boolean;
  enabled_gems: string[];
  enabled_gem_labels: Record<string, string>;
  socket_bound_runes: Record<string, number>;
  slot_signatures: Record<string, { slot: string; name: string; base: string; sig: string }>;
  equipped_bases: Array<{ slot: string; name: string; base: string; is_es_base: boolean }>;
}

export interface ExtractBuildInvariantsOptions {
  /** Optional bundled data directory override (used in tests). */
  dataPath?: string;
  /** Skip loading the bundled passive tree pack when only inspecting gems/gear/stats. */
  skipTreeLookup?: boolean;
}

const WEAPON_SLOT_RE = /^Weapon\s+[12](?:\s+(?:Swap|Set\s+3))?$/i;
const DAGGER_BASE_RE = /\bdagger\b/i;
const BOW_BASE_RE = /\bbow\b/i;
const CROSSBOW_BASE_RE = /\bcrossbow\b/i;
const SHIELD_BASE_RE = /\b(?:shield|buckler|targe)\b/i;

const ARMOUR_TO_ELE_RE =
  /[+-]?\s*(\d+(?:\.\d+)?)%\s+of\s+Armour\s+(?:also\s+)?applies\s+to\s+Elemental(?:\s+Damage)?/gi;

const RAGE_SOURCE_STAT_RE =
  /\bgain\s+\d+\s+rage\s+(?:on\s+(?:melee\s+)?hit|when\s+(?:your\s+hit\s+)?ignites?|when\s+hit)\b|\brage\s+on\s+(?:melee\s+)?hit\b|\brage\s+on\s+ignite\b/i;

const NON_ENGAGE_FRENZY_ITEM_OR_TREE_RE =
  /\bgain(?:s)?\s+(?:a\s+|\d+\s+)?frenzy\s+charge|\bcombat\s+frenzy\b|\bsniper'?s\s+mark\b|\bresonance\b/i;

const NON_ENGAGE_FRENZY_GEM_RE =
  /^(?:combat\s+frenzy|sniper'?s\s+mark|charge\s+infusion|hand\s+of\s+chayula)$/i;

const IRON_REFLEXES_NODE_ID = 28492;
const KARUI_ARTEFACTS_NODE_ID = 49874;
const BESTIAL_RAGE_NODE_ID = 10873;
const SANGUINE_RITE_NODE_ID = 61197;
const VAMPIRIC_EMBRACE_NODE_ID = 49467;

const STUN_BUILDUP_STAT_RE =
  /\b(?:increased|more|double|extra|additional)\s+(?:heavy\s+)?stun\s+buildup\b/i;
const STUN_BUILDUP_EXCLUDE_RE =
  /\bhits\s+taken\b|\breduced\s+(?:heavy\s+)?stun\s+buildup\b|\bless\s+(?:heavy\s+)?stun\s+buildup\b|\bcannot\s+cause\s+(?:heavy\s+)?stun\b/i;
const STUN_SUPPORT_GEM_RE = /^stun(?:\s+(?:i|ii|iii))?(?:\s+support)?$/i;
const STONE_RUNE_NAME_RE = /\b(?:lesser|greater|perfect)?\s*stone\s+rune\b/i;
const BRYNHANDS_MARK_RUNE_RE = /\blegacy\s+of\s+brynhand'?s\s+mark\b/i;
const NON_STUN_BUILDUP_WEAPON_BASE_RE = /\b(?:wand|sceptre|shield|buckler|targe|focus|quiver)\b/i;

const BAT_IDOL_RUNE_RE = /\bbat\s+idol\b/i;
const BAT_IDOL_MOD_RE = /\bdrop\s+blood\s+ground\s+while\s+moving\b/i;
const BLOOD_GROUND_SOURCE_RE = /\b(?:blood\s+pool|blood\s+ground|bat\s+idol)\b/i;
const SATIATED_PAYOFF_NAME_RE = /^(?:sanguine\s+rite|vampiric\s+embrace)$/i;

function hasPositiveStunBuildupLine(line: string): boolean {
  return STUN_BUILDUP_STAT_RE.test(line) && !STUN_BUILDUP_EXCLUDE_RE.test(line);
}

const AILMENT_ALL_IMMUNE_RE =
  /\b(?:immune|unaffected)\s+(?:to|by)\s+(?:all\s+)?elemental\s+ailments\b/i;
const SHOCK_CHARM_RE =
  /\bgrounding\s+charm\b|\bthe\s+black\s+cat\b|\bwhen\s+you\s+become\s+shocked\b/i;
const SHOCK_IMMUNE_RE =
  /\b(?:immune|unaffected)\s+(?:to|by)\s+shock\b|\bcannot\s+be\s+shocked\b/i;
const IGNITE_CHARM_RE =
  /\bdousing\s+charm\b|\bwhen\s+you\s+become\s+ignited\b/i;
const IGNITE_IMMUNE_RE =
  /\b(?:immune|unaffected)\s+(?:to|by)\s+ignite\b|\bcannot\s+be\s+ignited\b/i;
const FREEZE_CHARM_RE =
  /\bthawing\s+charm\b|\bwhen\s+you\s+become\s+frozen\b/i;
const FREEZE_IMMUNE_RE =
  /\b(?:immune|unaffected)\s+(?:to|by)\s+freeze\b|\bcannot\s+be\s+frozen\b/i;

function normalizeText(value: string): string {
  return value.replace(/[\u2018\u2019]/g, "'").trim();
}

function normalizeGemKey(name: string): string {
  return normalizeText(name)
    .replace(/\s+support$/i, "")
    .toLowerCase();
}

function normalizeRuneName(raw: string): string {
  return normalizeText(raw)
    .replace(/^Rune:\s*/i, "")
    .replace(/\s*\([^)]*crafted mods?\)\s*$/i, "");
}

function collectItemMods(item: PobItemSlot): string[] {
  const imp = item.implicits ?? [];
  const exp = item.explicits ?? [];
  if (imp.length > 0 || exp.length > 0) return [...imp, ...exp];
  if (!item.raw) return [];
  return item.raw
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
}

function collectItemModText(item: PobItemSlot): string {
  return collectItemMods(item).join("\n");
}

function extractRawRuneNames(raw: string): string[] {
  if (!raw) return [];
  const names: string[] = [];
  for (const line of raw.split(/\r?\n/)) {
    const m = line.trim().match(/^Rune:\s*(.+)$/i);
    if (m?.[1]) names.push(m[1].trim());
  }
  return names;
}

function slotWeaponSet(slot: string): 1 | 2 | 3 | null {
  if (/^Weapon\s+[12]$/i.test(slot)) return 1;
  if (/^Weapon\s+[12]\s+Swap$/i.test(slot)) return 2;
  if (/^Weapon\s+[12]\s+Set\s+3$/i.test(slot)) return 3;
  return null;
}

function itemHasWeaponClass(item: PobItemSlot, kind: "dagger" | "bow" | "shield"): boolean {
  const base = item.base ?? "";
  if (kind === "dagger") return DAGGER_BASE_RE.test(base);
  if (kind === "bow") return BOW_BASE_RE.test(base) && !CROSSBOW_BASE_RE.test(base);
  return SHIELD_BASE_RE.test(base);
}

function isEsBaseItem(item: PobItemSlot, dataPath?: string): boolean {
  const profile = baseDefenceProfile(item.base, dataPath);
  if (profile) {
    return profile.split("_").includes("es");
  }
  // Fallback for synthetic/test items whose base is not in bases-1.0.json
  if (item.raw && /(?:^|\n)\s*Energy Shield:\s*[1-9]\d*/i.test(item.raw)) return true;
  if (/\b(?:sorcerer|occultist|arcane|robe|vestment|regalia|circlet|tiara|sandals|slippers)\b/i.test(item.base)) {
    return true;
  }
  return false;
}

function mergeStats(
  baseStats: Record<string, number>,
  overrideStats?: Record<string, number>,
): Record<string, number> {
  const merged: Record<string, number> = {};
  for (const [k, v] of Object.entries(baseStats)) {
    if (typeof v === "number" && Number.isFinite(v)) merged[k] = v;
  }
  if (overrideStats) {
    for (const [k, v] of Object.entries(overrideStats)) {
      if (typeof v === "number" && Number.isFinite(v)) merged[k] = v;
    }
  }
  return merged;
}

function extractOvercap(
  s: Record<string, number>,
  cappedKey: string,
  overCapKey: string,
  totalKey: string,
): number | null {
  if (typeof s[overCapKey] === "number" && Number.isFinite(s[overCapKey])) {
    return Math.round(Math.max(0, s[overCapKey]!) * 100) / 100;
  }
  if (
    typeof s[totalKey] === "number" &&
    Number.isFinite(s[totalKey]) &&
    typeof s[cappedKey] === "number" &&
    Number.isFinite(s[cappedKey])
  ) {
    return Math.round(Math.max(0, s[totalKey]! - s[cappedKey]!) * 100) / 100;
  }
  return null;
}

function hasFiniteStat(s: Record<string, number>, ...keys: string[]): boolean {
  return keys.some((k) => typeof s[k] === "number" && Number.isFinite(s[k]));
}

function extractEleResistSnapshot(
  s: Record<string, number>,
  cappedKey: string,
  overCapKey: string,
  totalKey: string,
  maxKey: string,
): EleResistSnapshot {
  const capped = hasFiniteStat(s, cappedKey) ? round2(s[cappedKey]!) : null;
  const maxRaw = hasFiniteStat(s, maxKey) && s[maxKey]! > 0 ? s[maxKey]! : null;
  const max_res = round2(maxRaw ?? Math.max(75, capped ?? 75));
  const overcap = extractOvercap(s, cappedKey, overCapKey, totalKey);
  const totalRaw = hasFiniteStat(s, totalKey) ? s[totalKey]! : null;

  let uncapped: number | null = null;
  if (totalRaw !== null) {
    const derived = capped !== null && overcap !== null ? capped + overcap : totalRaw;
    uncapped = round2(Math.max(totalRaw, derived));
  } else if (capped !== null && overcap !== null) {
    uncapped = round2(capped + overcap);
  } else if (overcap !== null) {
    uncapped = round2(max_res + overcap);
  } else if (capped !== null) {
    uncapped = capped;
  }

  const post_exposure_res =
    uncapped === null ? null : round2(Math.min(max_res, uncapped - POE2_EXPOSURE_PENALTY_PCT));

  return {
    capped,
    max_res,
    overcap,
    uncapped,
    post_exposure_res,
  };
}

function sumArmourToElePct(lines: readonly string[]): number {
  let total = 0;
  for (const line of lines) {
    for (const m of line.matchAll(ARMOUR_TO_ELE_RE)) {
      const val = Number(m[1]);
      if (Number.isFinite(val) && val > 0) total += val;
    }
  }
  return total;
}

function loadIndexedTreePack(opts: ExtractBuildInvariantsOptions): IndexedTreePack | null {
  if (opts.skipTreeLookup) return null;
  try {
    return resolveTreePack(opts.dataPath ? { dataPath: opts.dataPath } : undefined);
  } catch {
    return null;
  }
}

function getTreeNodeStats(
  node: { n: string; s?: string[]; o?: Record<string, { n: string; s?: string[] }>; v?: Array<{ eid?: number; n: string; s?: string[] }> },
  variantEffectId?: number,
): { name: string; stats: string[] } {
  if (variantEffectId !== undefined && node.v?.length) {
    const match = node.v.find((v) => v.eid === variantEffectId);
    if (match) return { name: match.n, stats: match.s ?? [] };
  }
  return { name: node.n, stats: node.s ?? [] };
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

function computeRaritySafe(build: ParsedPobBuild, dataPath?: string): number {
  try {
    return computeBuildItemRarity(build, dataPath ? { dataPath } : undefined).total_rarity_pct;
  } catch {
    return 0;
  }
}

function makeSlotSignature(item: PobItemSlot): string {
  const mods = collectItemMods(item).join("|");
  const runes = (item.runes ?? []).join(",");
  return `${normalizeText(item.name).toLowerCase()}::${normalizeText(item.base).toLowerCase()}::${runes}::${mods}`;
}

/**
 * Extracts a normalized snapshot of coupled build invariants, scaling layers,
 * sustain/overcap/rarity floors, and locked constraints from a parsed PoB2 build.
 */
export function extractBuildInvariants(
  build: ParsedPobBuild,
  stats?: Record<string, number>,
  opts: ExtractBuildInvariantsOptions = {},
): BuildInvariantSnapshot {
  const merged = mergeStats(build.stats, stats);
  const activeItems = build.items.filter((i) => !i.isSwap);
  const weaponItems = build.items.filter((i) => WEAPON_SLOT_RE.test(i.slot));
  const activeWeaponItems = activeItems.filter((i) => WEAPON_SLOT_RE.test(i.slot));

  const weaponClasses = {
    dagger_active: activeWeaponItems.some((i) => itemHasWeaponClass(i, "dagger")),
    dagger_any_set: weaponItems.some((i) => itemHasWeaponClass(i, "dagger")),
    bow_active: activeWeaponItems.some((i) => itemHasWeaponClass(i, "bow")),
    bow_any_set: weaponItems.some((i) => itemHasWeaponClass(i, "bow")),
    shield_active: activeWeaponItems.some((i) => itemHasWeaponClass(i, "shield")),
    shield_any_set: weaponItems.some((i) => itemHasWeaponClass(i, "shield")),
  };

  const setHasWeapon = (sets: Array<1 | 2 | 3>, kind: "dagger" | "bow" | "shield"): boolean =>
    weaponItems.some((item) => {
      const ws = slotWeaponSet(item.slot);
      return ws !== null && sets.includes(ws) && itemHasWeaponClass(item, kind);
    });

  // Scan enabled skill groups and gems
  const enabledGemSet = new Set<string>();
  const enabled_gem_labels: Record<string, string> = {};
  let shroudActive = false;
  let shroudHasDagger = weaponClasses.dagger_any_set;
  let hyrrisActive = false;
  let hyrrisHasBow = weaponClasses.bow_any_set;
  let hyrrisSkillName: string | null = null;
  const shieldSkillNames = new Set<string>();
  let shieldSkillsHasShield = weaponClasses.shield_any_set;
  let hasSandOfTheDunes = false;
  let hasSandblast = false;
  let hasStunII = false;
  let hasStunIIOnSandblast = false;
  const stunBuildupSourceSet = new Set<string>();
  let hasBatIdol = false;
  const batIdolSlotSet = new Set<string>();
  let hasBloodGroundSource = false;
  const satiatedPayoffSet = new Set<string>();
  let hasRageforgedII = false;
  let hasEviscerate = false;
  let hasEngage = false;
  let hasTimeOfNeed = false;
  const rage_sources: string[] = [];
  const frenzyGeneratorSet = new Set<string>();
  const shockImmuneSources = new Set<string>();
  const igniteImmuneSources = new Set<string>();
  const freezeImmuneSources = new Set<string>();

  for (const group of build.skillGroups) {
    if (!group.enabled) continue;
    const enabledGemsInGroup = group.gems.filter((g) => g.enabled);
    if (enabledGemsInGroup.length === 0) continue;

    const groupHasSandblast = enabledGemsInGroup.some((g) => !g.isSupport && /^sandblast$/i.test(normalizeText(g.name)));
    const groupHasStunII = enabledGemsInGroup.some((g) => g.isSupport && /^stun\s+ii(?:\s+support)?$/i.test(normalizeText(g.name)));
    const groupHasHyrris = enabledGemsInGroup.some((g) => g.isSupport && /^hyrri'?s\s+draw(?:\s+support)?$/i.test(normalizeText(g.name)));
    const groupActiveName = enabledGemsInGroup.find((g) => !g.isSupport)?.name ?? group.label ?? null;

    if (groupHasSandblast) hasSandblast = true;
    if (groupHasStunII) hasStunII = true;
    if (groupHasSandblast && groupHasStunII) hasStunIIOnSandblast = true;

    if (groupHasHyrris) {
      hyrrisActive = true;
      hyrrisSkillName = groupActiveName;
      hyrrisHasBow = group.weaponSets?.length ? setHasWeapon(group.weaponSets, "bow") : weaponClasses.bow_any_set;
    }

    for (const gm of enabledGemsInGroup) {
      const clean = normalizeText(gm.name);
      const key = normalizeGemKey(clean);
      enabledGemSet.add(key);
      if (!(key in enabled_gem_labels)) enabled_gem_labels[key] = clean;

      if (!gm.isSupport && /^shroud$/i.test(clean)) {
        shroudActive = true;
        shroudHasDagger = group.weaponSets?.length
          ? setHasWeapon(group.weaponSets, "dagger")
          : weaponClasses.dagger_any_set;
      }
      if (!gm.isSupport && /^(?:raise\s+shield|cast\s+on\s+block)$/i.test(clean)) {
        shieldSkillNames.add(clean);
        const ok = group.weaponSets?.length
          ? setHasWeapon(group.weaponSets, "shield")
          : weaponClasses.shield_any_set;
        if (!ok) shieldSkillsHasShield = false;
      }
      if (/\bsand\s+of\s+the\s+dunes\b/i.test(clean)) hasSandOfTheDunes = true;
      if (/\bblood\s+pool\b/i.test(clean)) hasBloodGroundSource = true;
      if (gm.isSupport && STUN_SUPPORT_GEM_RE.test(clean)) {
        stunBuildupSourceSet.add(`gem:${groupActiveName ?? group.label ?? "skill"}:${clean}`);
      }
      if (gm.isSupport && /^rageforged\s+ii(?:\s+support)?$/i.test(clean)) hasRageforgedII = true;
      if (gm.isSupport && /^rage\s+iii(?:\s+support)?$/i.test(clean)) rage_sources.push("gem:Rage III");
      if (!gm.isSupport && /^raging\s+cry$/i.test(clean)) rage_sources.push("gem:Raging Cry");
      if (/\bbestial\s+rage\b/i.test(clean)) rage_sources.push(`gem:${clean}`);
      if (!gm.isSupport && /^eviscerate$/i.test(clean)) hasEviscerate = true;
      if (!gm.isSupport && /^engage$/i.test(clean)) hasEngage = true;
      if (!gm.isSupport && /^time\s+of\s+need$/i.test(clean)) hasTimeOfNeed = true;
      if (!gm.isSupport && NON_ENGAGE_FRENZY_GEM_RE.test(key)) {
        frenzyGeneratorSet.add(`gem:${clean}`);
      }
    }
  }

  // Scan passive tree nodes (including small nodes, notables, keystones, and ascendancy nodes)
  let hasIronReflexes = false;
  let hasKaruiArtefacts = false;
  let armourToElePct = 0;
  const treePack = loadIndexedTreePack(opts);
  if (treePack) {
    const seenNodeIds = new Set<number>();
    const allNodeIds = [
      ...build.passiveNodeIds,
      ...(build.weaponSet1NodeIds ?? []),
      ...(build.weaponSet2NodeIds ?? []),
      ...(build.weaponSet3NodeIds ?? []),
    ];
    for (const nodeId of allNodeIds) {
      if (seenNodeIds.has(nodeId)) continue;
      seenNodeIds.add(nodeId);
      if (nodeId === IRON_REFLEXES_NODE_ID) hasIronReflexes = true;
      if (nodeId === KARUI_ARTEFACTS_NODE_ID) hasKaruiArtefacts = true;
      if (nodeId === SANGUINE_RITE_NODE_ID) satiatedPayoffSet.add("Sanguine Rite");
      if (nodeId === VAMPIRIC_EMBRACE_NODE_ID) satiatedPayoffSet.add("Vampiric Embrace");

      const rawNode = treePack.raw.nodes[String(nodeId)];
      if (!rawNode) continue;
      const { name, stats: nodeStats } = getTreeNodeStats(rawNode, build.variantOverrides?.[nodeId]);
      const nameClean = normalizeText(name);
      const nodeText = [nameClean, ...nodeStats].join("\n");

      if (/^iron\s+reflexes$/i.test(nameClean)) hasIronReflexes = true;
      if (/^karui\s+artefacts$/i.test(nameClean)) hasKaruiArtefacts = true;
      if (SATIATED_PAYOFF_NAME_RE.test(nameClean)) satiatedPayoffSet.add(nameClean);
      if (/\bsand\s+of\s+the\s+dunes\b/i.test(nodeText)) hasSandOfTheDunes = true;
      if (nodeStats.some((st) => hasPositiveStunBuildupLine(st))) {
        stunBuildupSourceSet.add(`tree:${nodeId}:${nameClean}`);
      }

      if (
        nodeId === BESTIAL_RAGE_NODE_ID ||
        /^bestial\s+rage$/i.test(nameClean) ||
        RAGE_SOURCE_STAT_RE.test(nodeText)
      ) {
        rage_sources.push(`tree:${nodeId}:${nameClean}`);
      }

      if (NON_ENGAGE_FRENZY_ITEM_OR_TREE_RE.test(nodeText)) {
        frenzyGeneratorSet.add(`tree:${nodeId}:${nameClean}`);
      }
      if (SHOCK_IMMUNE_RE.test(nodeText) || AILMENT_ALL_IMMUNE_RE.test(nodeText)) {
        shockImmuneSources.add(`tree:${nodeId}:${nameClean}`);
      }
      if (IGNITE_IMMUNE_RE.test(nodeText) || AILMENT_ALL_IMMUNE_RE.test(nodeText)) {
        igniteImmuneSources.add(`tree:${nodeId}:${nameClean}`);
      }
      if (FREEZE_IMMUNE_RE.test(nodeText) || AILMENT_ALL_IMMUNE_RE.test(nodeText)) {
        freezeImmuneSources.add(`tree:${nodeId}:${nameClean}`);
      }

      armourToElePct += sumArmourToElePct(nodeStats);
    }
  } else {
    // Still recognize well-known node IDs even when tree lookup is skipped
    for (const nodeId of build.passiveNodeIds) {
      if (nodeId === IRON_REFLEXES_NODE_ID) hasIronReflexes = true;
      if (nodeId === KARUI_ARTEFACTS_NODE_ID) hasKaruiArtefacts = true;
      if (nodeId === BESTIAL_RAGE_NODE_ID) rage_sources.push(`tree:${nodeId}:Bestial Rage`);
      if (nodeId === SANGUINE_RITE_NODE_ID) satiatedPayoffSet.add("Sanguine Rite");
      if (nodeId === VAMPIRIC_EMBRACE_NODE_ID) satiatedPayoffSet.add("Vampiric Embrace");
    }
  }

  // Scan non-swap equipped gear
  let hasSvalinn = false;
  let hasGreentusk = false;
  let hasCradleOfBlood = false;
  let hasLegacyOfGranite = false;
  const socket_bound_runes: Record<string, number> = {};
  const slot_signatures: Record<string, { slot: string; name: string; base: string; sig: string }> = {};
  const equipped_bases: Array<{ slot: string; name: string; base: string; is_es_base: boolean }> = [];

  for (const item of activeItems) {
    const nameBase = `${item.name} ${item.base}`;
    const mods = collectItemMods(item);
    const modText = mods.join("\n");

    if (/\bsvalinn\b/i.test(nameBase)) hasSvalinn = true;
    if (/\bgreentusk\b/i.test(nameBase)) hasGreentusk = true;
    if (
      /cradle\s+of\s+blood/i.test(nameBase) ||
      (/^Flask\s+\d+$/i.test(item.slot) && /\bno\s+mana\s+recovery\b/i.test(modText))
    ) {
      hasCradleOfBlood = true;
    }
    if (/legacy\s+of\s+granite/i.test(`${nameBase}\n${modText}`)) hasLegacyOfGranite = true;
    if (/\bkarui\s+artefacts\b/i.test(modText)) hasKaruiArtefacts = true;
    if (/\bsand\s+of\s+the\s+dunes\b/i.test(modText)) hasSandOfTheDunes = true;
    if (mods.some((m) => hasPositiveStunBuildupLine(m))) {
      stunBuildupSourceSet.add(`item:${item.slot}:${item.name}`);
    }
    if (BLOOD_GROUND_SOURCE_RE.test(`${nameBase}\n${modText}`)) hasBloodGroundSource = true;
    if (BAT_IDOL_MOD_RE.test(modText)) {
      hasBatIdol = true;
      batIdolSlotSet.add(item.slot);
      hasBloodGroundSource = true;
    }
    if (/\bbestial\s+rage\b/i.test(modText) || RAGE_SOURCE_STAT_RE.test(modText)) {
      rage_sources.push(`item:${item.slot}:${item.name}`);
    }
    if (NON_ENGAGE_FRENZY_ITEM_OR_TREE_RE.test(modText)) {
      frenzyGeneratorSet.add(`item:${item.slot}:${item.name}`);
    }
    const isCharmSlot = /^Charm\s+\d+$/i.test(item.slot);
    const itemTextAll = `${nameBase}\n${modText}`;
    if (
      (isCharmSlot && SHOCK_CHARM_RE.test(itemTextAll)) ||
      SHOCK_IMMUNE_RE.test(modText) ||
      AILMENT_ALL_IMMUNE_RE.test(modText)
    ) {
      shockImmuneSources.add(`item:${item.slot}:${item.name}`);
    }
    if (
      (isCharmSlot && IGNITE_CHARM_RE.test(itemTextAll)) ||
      IGNITE_IMMUNE_RE.test(modText) ||
      AILMENT_ALL_IMMUNE_RE.test(modText)
    ) {
      igniteImmuneSources.add(`item:${item.slot}:${item.name}`);
    }
    if (
      (isCharmSlot && FREEZE_CHARM_RE.test(itemTextAll)) ||
      FREEZE_IMMUNE_RE.test(modText) ||
      AILMENT_ALL_IMMUNE_RE.test(modText)
    ) {
      freezeImmuneSources.add(`item:${item.slot}:${item.name}`);
    }
    armourToElePct += sumArmourToElePct(mods);

    const runeNames = item.runes?.length ? item.runes : extractRawRuneNames(item.raw);
    const isStunBuildupWeapon =
      WEAPON_SLOT_RE.test(item.slot) && !NON_STUN_BUILDUP_WEAPON_BASE_RE.test(item.base ?? "");
    for (const rawRune of runeNames) {
      const normalized = normalizeRuneName(rawRune);
      if (
        (isStunBuildupWeapon && STONE_RUNE_NAME_RE.test(normalized)) ||
        BRYNHANDS_MARK_RUNE_RE.test(normalized)
      ) {
        stunBuildupSourceSet.add(`rune:${item.slot}:${normalized}`);
      }
      if (BAT_IDOL_RUNE_RE.test(normalized)) {
        hasBatIdol = true;
        batIdolSlotSet.add(item.slot);
        hasBloodGroundSource = true;
      }
      const canonical = matchSocketBoundRune(normalized);
      if (canonical) {
        socket_bound_runes[canonical] = (socket_bound_runes[canonical] ?? 0) + 1;
      }
    }

    slot_signatures[item.slot.trim().toLowerCase()] = {
      slot: item.slot,
      name: item.name,
      base: item.base,
      sig: makeSlotSignature(item),
    };
    equipped_bases.push({
      slot: item.slot,
      name: item.name,
      base: item.base,
      is_es_base: isEsBaseItem(item, opts.dataPath),
    });
  }

  // Also check swap weapon slots for Svalinn / Greentusk so swap-set gear doesn't miss them
  for (const item of weaponItems) {
    if (!item.isSwap) continue;
    const nameBase = `${item.name} ${item.base}`;
    if (/\bsvalinn\b/i.test(nameBase)) hasSvalinn = true;
    if (/\bgreentusk\b/i.test(nameBase)) hasGreentusk = true;
  }

  // Check socketed jewels for Armour-to-Ele, Rage, Frenzy, or Sand of the Dunes mods
  for (const jewel of build.jewels ?? []) {
    const mods = [...jewel.implicits, ...jewel.explicits];
    const modText = mods.join("\n");
    armourToElePct += sumArmourToElePct(mods);
    if (/\bsand\s+of\s+the\s+dunes\b/i.test(modText)) hasSandOfTheDunes = true;
    if (mods.some((m) => hasPositiveStunBuildupLine(m))) {
      stunBuildupSourceSet.add(`jewel:${jewel.nodeId}:${jewel.name}`);
    }
    if (BLOOD_GROUND_SOURCE_RE.test(modText)) hasBloodGroundSource = true;
    if (/\bkarui\s+artefacts\b/i.test(modText)) hasKaruiArtefacts = true;
    if (/\bbestial\s+rage\b/i.test(modText) || RAGE_SOURCE_STAT_RE.test(modText)) {
      rage_sources.push(`jewel:${jewel.nodeId}:${jewel.name}`);
    }
    if (NON_ENGAGE_FRENZY_ITEM_OR_TREE_RE.test(modText)) {
      frenzyGeneratorSet.add(`jewel:${jewel.nodeId}:${jewel.name}`);
    }
    if (SHOCK_IMMUNE_RE.test(modText) || AILMENT_ALL_IMMUNE_RE.test(modText)) {
      shockImmuneSources.add(`jewel:${jewel.nodeId}:${jewel.name}`);
    }
    if (IGNITE_IMMUNE_RE.test(modText) || AILMENT_ALL_IMMUNE_RE.test(modText)) {
      igniteImmuneSources.add(`jewel:${jewel.nodeId}:${jewel.name}`);
    }
    if (FREEZE_IMMUNE_RE.test(modText) || AILMENT_ALL_IMMUNE_RE.test(modText)) {
      freezeImmuneSources.add(`jewel:${jewel.nodeId}:${jewel.name}`);
    }
  }

  // Engage + Greentusk counts as a Frenzy generator when both are active
  if (hasEngage && hasGreentusk) {
    frenzyGeneratorSet.add("combo:Engage+Greentusk");
  }

  const armour = round2(pickPositiveStat(merged, "Armour"));
  const evasion = round2(pickPositiveStat(merged, "Evasion"));
  const total_ehp = round2(pickPositiveStat(merged, "TotalEHP"));
  const max_hit_taken = {
    physical: round2(pickPositiveStat(merged, "PhysicalMaximumHitTaken")),
    fire: round2(pickPositiveStat(merged, "FireMaximumHitTaken")),
    cold: round2(pickPositiveStat(merged, "ColdMaximumHitTaken")),
    lightning: round2(pickPositiveStat(merged, "LightningMaximumHitTaken")),
    chaos: round2(pickPositiveStat(merged, "ChaosMaximumHitTaken")),
  };
  const life = round2(pickPositiveStat(merged, "Life"));
  const deflect_chance = round2(
    pickPositiveStat(merged, "DeflectChance", "EffectiveDeflectChance", "DeflectionChance"),
  );
  const evade_chance = round2(
    pickPositiveStat(merged, "EvadeChance", "MeleeEvadeChance", "ProjectileEvadeChance"),
  );
  const deflect_or_evade_pct = Math.max(deflect_chance, evade_chance);

  const lifeCostRaw = pickStat(merged, "LifeCost");
  const speedRaw = pickStat(merged, "Speed");
  const life_cost_per_sec = round2(
    pickStat(merged, "LifePerSecondCost") > 0
      ? pickStat(merged, "LifePerSecondCost")
      : lifeCostRaw > 0 && speedRaw > 0
        ? lifeCostRaw * speedRaw
        : 0,
  );
  const life_leech_rate = round2(Math.max(0, pickStat(merged, "LifeLeechGainRate")));
  const life_regen_rate = round2(Math.max(0, pickStat(merged, "LifeRegenRecovery", "LifeRegen")));
  const has_life_recovery_stats = hasFiniteStat(
    merged,
    "LifeLeechGainRate",
    "LifeRegenRecovery",
    "LifeRegen",
  );

  const manaCostRaw = pickStat(merged, "ManaCost");
  const mana_cost_per_sec = round2(
    pickStat(merged, "ManaPerSecondCost") > 0
      ? pickStat(merged, "ManaPerSecondCost")
      : manaCostRaw > 0 && speedRaw > 0
        ? manaCostRaw * speedRaw
        : 0,
  );
  const mana_regen_rate = round2(Math.max(0, pickStat(merged, "ManaRegenRecovery", "ManaRegen")));
  const mana_leech_rate = round2(Math.max(0, pickStat(merged, "ManaLeechGainRate")));
  const has_mana_recovery_stats = hasFiniteStat(
    merged,
    "ManaRegenRecovery",
    "ManaRegen",
    "ManaLeechGainRate",
  );

  const ele_res = {
    fire: extractEleResistSnapshot(
      merged,
      "FireResist",
      "FireResistOverCap",
      "FireResistTotal",
      "FireResistMax",
    ),
    cold: extractEleResistSnapshot(
      merged,
      "ColdResist",
      "ColdResistOverCap",
      "ColdResistTotal",
      "ColdResistMax",
    ),
    lightning: extractEleResistSnapshot(
      merged,
      "LightningResist",
      "LightningResistOverCap",
      "LightningResistTotal",
      "LightningResistMax",
    ),
  };

  const shieldSkillsActive = shieldSkillNames.size > 0;
  if (shieldSkillsActive && !weaponClasses.shield_any_set) {
    shieldSkillsHasShield = false;
  }

  return {
    weapon_classes: weaponClasses,
    shroud: {
      active: shroudActive,
      has_dagger: shroudActive ? shroudHasDagger : weaponClasses.dagger_any_set,
    },
    hyrris_draw: {
      active: hyrrisActive,
      has_bow: hyrrisActive ? hyrrisHasBow : weaponClasses.bow_any_set,
      skill_name: hyrrisSkillName,
    },
    shield_skills: {
      active: shieldSkillsActive,
      names: [...shieldSkillNames],
      has_shield: shieldSkillsActive ? shieldSkillsHasShield : weaponClasses.shield_any_set,
    },
    has_svalinn: hasSvalinn,
    has_sand_of_the_dunes: hasSandOfTheDunes,
    has_sandblast: hasSandblast,
    has_stun_ii: hasStunII,
    has_stun_ii_on_sandblast: hasStunIIOnSandblast,
    stun_buildup_sources: [...stunBuildupSourceSet],
    stun_buildup_source_count: stunBuildupSourceSet.size,
    has_bat_idol: hasBatIdol,
    bat_idol_slots: [...batIdolSlotSet],
    has_blood_ground_source: hasBloodGroundSource,
    satiated_payoff_nodes: [...satiatedPayoffSet],
    has_rageforged_ii: hasRageforgedII,
    rage_sources,
    rage_source_count: rage_sources.length,
    has_eviscerate: hasEviscerate,
    uses_frenzy_charges: build.config.useFrenzyCharges === true,
    has_engage: hasEngage,
    has_greentusk: hasGreentusk,
    frenzy_generators: [...frenzyGeneratorSet],
    has_karui_artefacts: hasKaruiArtefacts,
    has_cradle_of_blood: hasCradleOfBlood,
    armour_to_ele_pct: round2(armourToElePct),
    has_iron_reflexes: hasIronReflexes,
    has_legacy_of_granite: hasLegacyOfGranite,
    armour,
    evasion,
    total_ehp,
    max_hit_taken,
    life,
    deflect_chance,
    evade_chance,
    deflect_or_evade_pct,
    rarity_pct: computeRaritySafe(build, opts.dataPath),
    ele_overcap: {
      fire: extractOvercap(merged, "FireResist", "FireResistOverCap", "FireResistTotal"),
      cold: extractOvercap(merged, "ColdResist", "ColdResistOverCap", "ColdResistTotal"),
      lightning: extractOvercap(
        merged,
        "LightningResist",
        "LightningResistOverCap",
        "LightningResistTotal",
      ),
    },
    ele_res,
    life_cost_per_sec,
    life_leech_rate,
    life_regen_rate,
    has_life_recovery_stats,
    mana_cost_per_sec,
    mana_regen_rate,
    mana_leech_rate,
    has_mana_recovery_stats,
    ailment_immunities: {
      shock: [...shockImmuneSources],
      ignite: [...igniteImmuneSources],
      freeze: [...freezeImmuneSources],
    },
    has_time_of_need: hasTimeOfNeed,
    enabled_gems: [...enabledGemSet].sort(),
    enabled_gem_labels,
    socket_bound_runes,
    slot_signatures,
    equipped_bases,
  };
}

function matchesBannedBase(
  item: { slot: string; name: string; base: string; is_es_base: boolean },
  bannedEntry: string,
): boolean {
  const token = normalizeText(bannedEntry).toLowerCase();
  if (!token) return false;
  if (token === "es" || token === "energy shield") {
    return item.is_es_base;
  }
  const baseLower = normalizeText(item.base).toLowerCase();
  const nameLower = normalizeText(item.name).toLowerCase();
  return baseLower.includes(token) || nameLower.includes(token);
}

/**
 * Compares before/after build invariant snapshots (plus optional user constraints)
 * and returns every detected regression with severity, category, and concrete fix.
 */
export function diffBuildInvariants(
  before: BuildInvariantSnapshot,
  after: BuildInvariantSnapshot,
  constraints?: BuildConstraints,
): InvariantRegression[] {
  const regressions: InvariantRegression[] = [];

  // a) Weapon-class skill requirements
  if (after.shroud.active && !after.shroud.has_dagger && (before.shroud.has_dagger || !before.shroud.active)) {
    regressions.push({
      id: "breaks_skill_weapon_req",
      severity: "error",
      category: "weapon_req",
      message: "Shroud requires a Dagger across active weapon sets, but no Dagger remains equipped for it.",
      fix: "Keep a Dagger equipped in Shroud's active weapon set (or swap Shroud out before changing weapons).",
    });
  }

  if (
    after.hyrris_draw.active &&
    !after.hyrris_draw.has_bow &&
    (before.hyrris_draw.has_bow || !before.hyrris_draw.active)
  ) {
    const label = after.hyrris_draw.skill_name ? ` on "${after.hyrris_draw.skill_name}"` : "";
    regressions.push({
      id: "breaks_skill_weapon_req",
      severity: "error",
      category: "weapon_req",
      message: `Hyrri's Draw (Bow-only Lineage Support)${label} requires a Bow, but no Bow remains equipped for it.`,
      fix: "Keep a Bow equipped for Hyrri's Draw or replace Hyrri's Draw with a legal non-Bow support.",
    });
  }

  if (
    after.shield_skills.active &&
    !after.shield_skills.has_shield &&
    (before.shield_skills.has_shield || !before.shield_skills.active)
  ) {
    const names = after.shield_skills.names.join(", ");
    regressions.push({
      id: "breaks_skill_weapon_req",
      severity: "error",
      category: "weapon_req",
      message: `Shield skill (${names}) requires a Shield, but no Shield remains equipped for it.`,
      fix: "Keep a Shield (e.g. Svalinn) equipped in the skill's weapon set or disable the shield skill.",
    });
  }

  // b) Cross-skill trigger / empower / charge chains
  const lostAllStunBuildupForSand =
    after.has_sand_of_the_dunes &&
    after.stun_buildup_source_count === 0 &&
    (before.stun_buildup_source_count > 0 || !before.has_sand_of_the_dunes);
  if (lostAllStunBuildupForSand) {
    regressions.push({
      id: "breaks_trigger_chain",
      severity: "error",
      category: "trigger_chain",
      message:
        "Sand of the Dunes requires Heavy Stun to spawn disks — 0 Stun Buildup sources found; keep a stun passive like Remorseless or Greater Stone Rune.",
      fix: "Keep or restore at least one Stun Buildup source (e.g. Remorseless passive, Greater Stone Rune in a martial weapon, a Stun Buildup gear mod, or Stun / Stun II support).",
    });
  } else {
    const lostStunIIForSand =
      after.has_sand_of_the_dunes &&
      ((before.has_stun_ii_on_sandblast && !after.has_stun_ii_on_sandblast) ||
        (before.has_stun_ii && !after.has_stun_ii));
    if (lostStunIIForSand) {
      regressions.push({
        id: "breaks_trigger_chain",
        severity: "error",
        category: "trigger_chain",
        message: "Removing Stun II while Sand of the Dunes is active breaks the stun trigger chain.",
        fix: "Keep Stun II socketed on Sandblast (or your melee stun trigger skill) while Sand of the Dunes is active.",
      });
    }
  }

  // Bidirectional Bat Idol <-> Satiated (Sanguine Rite / Vampiric Embrace) protection
  if (after.satiated_payoff_nodes.length > 0 && before.has_bat_idol && !after.has_bat_idol) {
    const payoffList = after.satiated_payoff_nodes.join(" / ");
    regressions.push({
      id: "build_enabling_rune_removed",
      severity: "error",
      category: "socketable",
      message: `Removed protected build-enabling rune Bat Idol ("Drop Blood Ground while moving") while ${payoffList} is allocated — Blood Ground generation is broken.`,
      fix: `Keep Bat Idol socketed in Boots while ${payoffList} is allocated, or refund the Blood Ground / Satiated payoff node(s).`,
    });
  } else if (
    after.satiated_payoff_nodes.length > 0 &&
    before.has_blood_ground_source &&
    !after.has_blood_ground_source
  ) {
    const payoffList = after.satiated_payoff_nodes.join(" / ");
    regressions.push({
      id: "breaks_trigger_chain",
      severity: "error",
      category: "trigger_chain",
      message: `Removed the last Blood Ground source while ${payoffList} is allocated — Satiated payoff nodes are now dead.`,
      fix: `Restore Bat Idol in Boots (or another Blood Pool / Blood Ground source), or refund ${payoffList}.`,
    });
  }

  if (
    after.has_bat_idol &&
    after.satiated_payoff_nodes.length === 0 &&
    (!before.has_bat_idol || before.satiated_payoff_nodes.length > 0)
  ) {
    const slotLabel = after.bat_idol_slots.join(", ") || "Boots";
    regressions.push({
      id: "orphaned_bat_idol",
      severity: "warning",
      category: "socketable",
      message: `Bat Idol ("Drop Blood Ground while moving") is socketed in ${slotLabel} while neither Sanguine Rite nor Vampiric Embrace is allocated — Blood Ground payoff nodes are missing.`,
      fix: "Allocate Sanguine Rite and/or Vampiric Embrace to consume Blood Ground for Satiated/Onslaught payoff, or avoid running Bat Idol without payoff nodes.",
    });
  }

  const rageDropped = before.rage_source_count - after.rage_source_count;
  if (
    after.has_rageforged_ii &&
    before.rage_source_count > 0 &&
    (after.rage_source_count === 0 || rageDropped >= 2)
  ) {
    regressions.push({
      id: "breaks_empowerment",
      severity: "error",
      category: "empowerment",
      message: `Rageforged II (10 Rage gate) loses Rage generation: sources dropped from ${before.rage_source_count} to ${after.rage_source_count}.`,
      fix: "Restore Rage generation sources (tree Rage on Melee Hit / Rage on Ignite, Bestial Rage, Rage III, or Raging Cry) to keep Rageforged II active.",
    });
  }

  if (
    after.has_eviscerate &&
    after.uses_frenzy_charges &&
    before.frenzy_generators.length > 0 &&
    after.frenzy_generators.length === 0
  ) {
    regressions.push({
      id: "breaks_charge_generator",
      severity: "error",
      category: "charge_generator",
      message: `Eviscerate assumes useFrenzyCharges=true, but this change removes the last Frenzy generator (${before.frenzy_generators.join(", ")}).`,
      fix: "Keep Engage + Greentusk (or add Combat Frenzy / Sniper's Mark) so Eviscerate maintains Frenzy Charge uptime.",
    });
  }

  if (
    after.has_karui_artefacts &&
    after.has_cradle_of_blood &&
    !(before.has_karui_artefacts && before.has_cradle_of_blood)
  ) {
    regressions.push({
      id: "zeros_ascendancy_mechanic",
      severity: "error",
      category: "ascendancy_mechanic",
      message:
        'Cradle of Blood ("No Mana Recovery") zeroes out Karui Artefacts Guard (100% of Mana Flask recovery).',
      fix: "Swap Cradle of Blood for a real Mana Flask to preserve Karui Artefacts Guard, or spec out of Karui Artefacts.",
    });
    regressions.push({
      id: "breaks_self_sustain",
      severity: "error",
      category: "sustain",
      message:
        'Pairing Cradle of Blood ("No Mana Recovery") with Karui Artefacts zeroes out Mana-Flask Guard and removes Mana Flask sustain.',
      fix: "Use a real Mana Flask instead of Cradle of Blood while Karui Artefacts is allocated, or spec out of Karui Artefacts.",
    });
  }

  // c) Scaling-layer cliffs
  const armourDroppedHard =
    before.armour > 0 &&
    (after.armour <= before.armour * 0.6 || (before.armour >= 15000 && after.armour < 15000));
  if (before.armour_to_ele_pct >= 40 && armourDroppedHard) {
    const dropPct = Math.round((1 - after.armour / before.armour) * 100);
    const irHint =
      before.has_iron_reflexes && !after.has_iron_reflexes && !after.has_legacy_of_granite
        ? " (Iron Reflexes dropped without Legacy of Granite)"
        : "";
    regressions.push({
      id: "guts_scaling_layer",
      severity: "error",
      category: "scaling_layer",
      message: `Armour fell from ${Math.round(before.armour).toLocaleString()} to ${Math.round(after.armour).toLocaleString()} (-${dropPct}%) with ${Math.round(before.armour_to_ele_pct)}% Armour-to-Elemental scaling${irHint}.`,
      fix: "Keep Iron Reflexes or equip Legacy of Granite / high Armour scaling so Armour-to-Elemental mitigation stays above 15,000 Armour.",
    });
  }

  if (!before.has_iron_reflexes && after.has_iron_reflexes && before.deflect_or_evade_pct >= 25) {
    regressions.push({
      id: "guts_deflection",
      severity: "warning",
      category: "deflection",
      message: `Taking Iron Reflexes converts all Evasion to Armour, zeroing out ${round2(before.deflect_or_evade_pct)}% Deflect/Evade chance.`,
      fix: "Skip Iron Reflexes if you rely on Deflection/Evasion, or replace Deflection investment with Armour/Block layers.",
    });
  }

  // d) Hard floor & constraint regressions
  const hasExplicitRarityFloor = constraints?.min_rarity_pct !== undefined;
  const rarityFloor = constraints?.min_rarity_pct ?? (before.rarity_pct >= 100 ? 100 : 0);
  if (rarityFloor > 0 && after.rarity_pct < rarityFloor) {
    if (after.rarity_pct < before.rarity_pct) {
      regressions.push({
        id: "rarity_floor_breach",
        severity: "error",
        category: "rarity",
        message: `Item Rarity dropped to ${after.rarity_pct}% (was ${before.rarity_pct}%, floor ${rarityFloor}%).`,
        fix: `Restore at least +${round2(rarityFloor - after.rarity_pct)}% increased Rarity of Items found on gear or Rabbit Idols.`,
      });
    } else if (hasExplicitRarityFloor) {
      const statePhrase =
        after.rarity_pct > before.rarity_pct
          ? `improved from ${before.rarity_pct}% to ${after.rarity_pct}% but remains below floor ${rarityFloor}%`
          : `is ${after.rarity_pct}% (unchanged from ${before.rarity_pct}%, below floor ${rarityFloor}%)`;
      regressions.push({
        id: "pre_existing_constraint_violation",
        severity: "warning",
        category: "rarity",
        message: `Pre-existing constraint violation: Item Rarity ${statePhrase} — not a new regression.`,
        fix: `Add at least +${round2(rarityFloor - after.rarity_pct)}% increased Rarity of Items found on gear or Rabbit Idols to satisfy min_rarity_pct.`,
      });
    }
  }

  const hasExplicitOvercapFloor = constraints?.min_ele_overcap_pct !== undefined;
  const overcapFloor = constraints?.min_ele_overcap_pct ?? 15;
  for (const [el, label] of [
    ["fire", "Fire"],
    ["cold", "Cold"],
    ["lightning", "Lightning"],
  ] as const) {
    const bVal = before.ele_overcap[el];
    const aVal = after.ele_overcap[el];
    if (aVal === null || bVal === null) continue;
    if (aVal < overcapFloor && (aVal < bVal || (hasExplicitOvercapFloor && aVal < overcapFloor))) {
      regressions.push({
        id: "exposure_overcap_regression",
        severity: hasExplicitOvercapFloor ? "error" : "warning",
        category: "overcap",
        message: `${label} resistance overcap is ${aVal}% (was ${bVal}%, floor ${overcapFloor}% against -30% Exposure).`,
        fix: `Add at least +${round2(overcapFloor - aVal)}% ${label} Resistance to preserve Exposure buffer.`,
      });
    }
  }

  if (before.life_cost_per_sec > 0 && after.life_cost_per_sec > before.life_cost_per_sec * 1.2) {
    const risePct = Math.round(((after.life_cost_per_sec - before.life_cost_per_sec) / before.life_cost_per_sec) * 100);
    regressions.push({
      id: "sustain_regression",
      severity: "warning",
      category: "sustain",
      message: `LifePerSecondCost increased ${risePct}% (${Math.round(before.life_cost_per_sec)}/s -> ${Math.round(after.life_cost_per_sec)}/s).`,
      fix: "Reduce Life cost multipliers (or drop Lifetap on utility skills) / increase Life Leech to offset higher Life drain.",
    });
  }

  if (before.life_leech_rate > 0 && after.life_leech_rate < before.life_leech_rate * 0.75) {
    const dropPct = Math.round(((before.life_leech_rate - after.life_leech_rate) / before.life_leech_rate) * 100);
    regressions.push({
      id: "sustain_regression",
      severity: "warning",
      category: "sustain",
      message: `LifeLeechGainRate dropped ${dropPct}% (${Math.round(before.life_leech_rate)}/s -> ${Math.round(after.life_leech_rate)}/s).`,
      fix: "Restore Life Leech scaling (e.g. Life Leech III or leech mods) so sustain keeps up with skill costs.",
    });
  }

  // e) PoE2 1.0 Exposure-overcap regression (uncapped vs maxRes + 30%)
  for (const [el, label] of [
    ["fire", "Fire"],
    ["cold", "Cold"],
    ["lightning", "Lightning"],
  ] as const) {
    const bRes = before.ele_res[el];
    const aRes = after.ele_res[el];
    if (
      bRes.uncapped === null ||
      aRes.uncapped === null ||
      bRes.post_exposure_res === null ||
      aRes.post_exposure_res === null
    ) {
      continue;
    }
    const threshold = round2(aRes.max_res + POE2_EXPOSURE_PENALTY_PCT);
    const wasOverThreshold = bRes.uncapped >= bRes.max_res + POE2_EXPOSURE_PENALTY_PCT;
    if (aRes.uncapped < threshold && aRes.post_exposure_res < bRes.post_exposure_res) {
      const beforeTaken = Math.max(1, 100 - bRes.post_exposure_res);
      const afterTaken = Math.max(1, 100 - aRes.post_exposure_res);
      const dmgMult = round2(afterTaken / beforeTaken);
      const severe =
        (wasOverThreshold && threshold - aRes.uncapped >= 5) ||
        aRes.post_exposure_res < 60 ||
        dmgMult >= 1.5;
      regressions.push({
        id: "breaks_exposure_overcap",
        severity: severe ? "error" : "warning",
        category: "overcap",
        message: `${label} drops below the +${POE2_EXPOSURE_PENALTY_PCT}% Exposure threshold (${aRes.uncapped}% vs ${threshold}% needed for ${aRes.max_res}% cap): post-Exposure ${bRes.post_exposure_res}% -> ${aRes.post_exposure_res}% (${dmgMult}x damage taken under -${POE2_EXPOSURE_PENALTY_PCT}% Exposure).`,
        fix: `Add at least +${Math.ceil(threshold - aRes.uncapped)}% ${label} Resistance (gear suffixes, Runes, or jewel corrupted enchants) to stay capped under -${POE2_EXPOSURE_PENALTY_PCT}% Exposure.`,
      });
    }
  }

  // f) Net Life / Mana self-drain regression (cost/s > leech/s + regen/s)
  if (
    after.life_cost_per_sec > 0 &&
    (before.has_life_recovery_stats || after.has_life_recovery_stats)
  ) {
    const bRec = before.life_leech_rate + before.life_regen_rate;
    const aRec = after.life_leech_rate + after.life_regen_rate;
    const bNetDrain = before.life_cost_per_sec - bRec;
    const aNetDrain = after.life_cost_per_sec - aRec;
    const flippedToDrain = bNetDrain <= 0 && aNetDrain >= 10;
    const worsenedDrain = bNetDrain > 0 && aNetDrain > bNetDrain + Math.max(50, bNetDrain * 0.2);
    if (flippedToDrain || worsenedDrain) {
      const lifePct = after.life > 0 ? round2((aNetDrain / after.life) * 100) : null;
      const lifePctNote = lifePct !== null ? ` (${lifePct}% max Life/s)` : "";
      const severe =
        flippedToDrain || (lifePct !== null && lifePct >= 20) || aNetDrain - bNetDrain >= 500;
      regressions.push({
        id: "breaks_self_sustain",
        severity: severe ? "error" : "warning",
        category: "sustain",
        message: `Life self-drain ${flippedToDrain ? "introduced" : "worsened"}: net -${Math.round(aNetDrain).toLocaleString()}/s${lifePctNote} (${Math.round(after.life_cost_per_sec).toLocaleString()}/s cost vs ${Math.round(aRec).toLocaleString()}/s leech+regen; was ${bNetDrain > 0 ? `-${Math.round(bNetDrain).toLocaleString()}/s` : `+${Math.round(-bNetDrain).toLocaleString()}/s surplus`}).`,
        fix: "Reduce Life cost multipliers or add Life Leech / Life Regen so recovery covers sustained skill costs.",
      });
    }
  }

  if (
    after.mana_cost_per_sec > 0 &&
    (before.has_mana_recovery_stats || after.has_mana_recovery_stats)
  ) {
    const bRec = before.mana_leech_rate + before.mana_regen_rate;
    const aRec = after.mana_leech_rate + after.mana_regen_rate;
    const bNetDrain = before.mana_cost_per_sec - bRec;
    const aNetDrain = after.mana_cost_per_sec - aRec;
    const flippedToDrain = bNetDrain <= 0 && aNetDrain >= 5;
    const worsenedDrain = bNetDrain > 0 && aNetDrain > bNetDrain + Math.max(10, bNetDrain * 0.2);
    if (flippedToDrain || worsenedDrain) {
      regressions.push({
        id: "breaks_self_sustain",
        severity: flippedToDrain ? "error" : "warning",
        category: "sustain",
        message: `Mana self-drain ${flippedToDrain ? "introduced" : "worsened"}: net -${Math.round(aNetDrain).toLocaleString()}/s (${Math.round(after.mana_cost_per_sec).toLocaleString()}/s cost vs ${Math.round(aRec).toLocaleString()}/s leech+regen; was ${bNetDrain > 0 ? `-${Math.round(bNetDrain).toLocaleString()}/s` : `+${Math.round(-bNetDrain).toLocaleString()}/s surplus`}).`,
        fix: "Lower Mana cost, add Mana Regen / Mana Leech, or check Mana Flask uptime so active skills do not stall.",
      });
    }
  }

  // g) Elemental ailment charm / immunity removal
  const ailmentChecks: ReadonlyArray<{
    key: "shock" | "ignite" | "freeze";
    label: string;
    charmHint: string;
    timeOfNeedCovers: boolean;
  }> = [
    { key: "shock", label: "Shock", charmHint: "Grounding Charm / The Black Cat", timeOfNeedCovers: true },
    { key: "ignite", label: "Ignite", charmHint: "Dousing Charm", timeOfNeedCovers: true },
    { key: "freeze", label: "Freeze", charmHint: "Thawing Charm", timeOfNeedCovers: false },
  ];
  for (const check of ailmentChecks) {
    const bSources = before.ailment_immunities[check.key];
    const aSources = after.ailment_immunities[check.key];
    if (bSources.length > 0 && aSources.length === 0) {
      const cleanseNote =
        check.timeOfNeedCovers && after.has_time_of_need
          ? " (Time of Need remains active, verify cleanse cadence)"
          : "";
      const severity: InvariantRegressionSeverity =
        check.timeOfNeedCovers && after.has_time_of_need ? "warning" : "error";
      regressions.push({
        id: "breaks_ailment_charm_coverage",
        severity,
        category: "ailment_charm",
        message: `Removed ${check.label} immunity/charm coverage (${bSources.join(", ")}) with no replacement${cleanseNote}.`,
        fix: `Keep or replace with ${check.charmHint} or an equivalent ${check.label} immunity source.`,
      });
    }
  }

  // h) Steep tankiness drops (>=25% Armour, Evasion, TotalEHP, or Max-Hit loss)
  const dropRatio = 0.75;
  if (before.armour >= 1000 && after.armour <= before.armour * dropRatio) {
    const dropPct = Math.round((1 - after.armour / before.armour) * 100);
    const lostIr =
      before.has_iron_reflexes && !after.has_iron_reflexes && !after.has_legacy_of_granite;
    const irHint = lostIr ? " (Iron Reflexes removed without compensating Armour)" : "";
    regressions.push({
      id: "drops_ehp_or_armour_sharply",
      severity: dropPct >= 40 || lostIr ? "error" : "warning",
      category: "tankiness",
      message: `Armour dropped ${dropPct}% (${Math.round(before.armour).toLocaleString()} -> ${Math.round(after.armour).toLocaleString()})${irHint}.`,
      fix: lostIr
        ? "Keep Iron Reflexes or compensate with Legacy of Granite / high Armour gear and tree scaling."
        : "Restore Armour scaling on gear/tree/flasks so physical mitigation does not collapse.",
    });
  }

  const convertedEvasionToArmour =
    !before.has_iron_reflexes && after.has_iron_reflexes && after.armour > before.armour;
  if (
    !convertedEvasionToArmour &&
    before.evasion >= 1000 &&
    after.evasion <= before.evasion * dropRatio
  ) {
    const dropPct = Math.round((1 - after.evasion / before.evasion) * 100);
    regressions.push({
      id: "drops_ehp_or_armour_sharply",
      severity: dropPct >= 40 ? "error" : "warning",
      category: "tankiness",
      message: `Evasion dropped ${dropPct}% (${Math.round(before.evasion).toLocaleString()} -> ${Math.round(after.evasion).toLocaleString()}).`,
      fix: "Restore Evasion Rating on gear/tree/flasks or ensure another avoidance/mitigation layer replaces it.",
    });
  }

  if (before.total_ehp >= 5000 && after.total_ehp <= before.total_ehp * dropRatio) {
    const dropPct = Math.round((1 - after.total_ehp / before.total_ehp) * 100);
    regressions.push({
      id: "drops_ehp_or_armour_sharply",
      severity: dropPct >= 40 ? "error" : "warning",
      category: "tankiness",
      message: `Total EHP dropped ${dropPct}% (${Math.round(before.total_ehp).toLocaleString()} -> ${Math.round(after.total_ehp).toLocaleString()}).`,
      fix: "Review Life/ES, mitigation, and resistances before trading this much EHP for DPS.",
    });
  }

  const maxHitDrops: Array<{ label: string; before: number; after: number; dropPct: number }> = [];
  for (const [k, label] of [
    ["physical", "Physical"],
    ["fire", "Fire"],
    ["cold", "Cold"],
    ["lightning", "Lightning"],
    ["chaos", "Chaos"],
  ] as const) {
    const bHit = before.max_hit_taken[k];
    const aHit = after.max_hit_taken[k];
    if (bHit >= 3000 && aHit <= bHit * dropRatio) {
      maxHitDrops.push({
        label,
        before: Math.round(bHit),
        after: Math.round(aHit),
        dropPct: Math.round((1 - aHit / bHit) * 100),
      });
    }
  }
  if (maxHitDrops.length > 0) {
    const worstDrop = Math.max(...maxHitDrops.map((d) => d.dropPct));
    const detail = maxHitDrops
      .map((d) => `${d.label} ${d.before.toLocaleString()} -> ${d.after.toLocaleString()} (-${d.dropPct}%)`)
      .join(", ");
    regressions.push({
      id: "drops_ehp_or_armour_sharply",
      severity: worstDrop >= 40 ? "error" : "warning",
      category: "tankiness",
      message: `Max hit taken dropped sharply: ${detail}.`,
      fix: "Restore Life/ES, max resistance, or mitigation to avoid fatal burst one-shots in endgame content.",
    });
  }

  // Socket-bound runes removed (always checked regardless of constraints)
  for (const [runeName, beforeCount] of Object.entries(before.socket_bound_runes)) {
    const afterCount = after.socket_bound_runes[runeName] ?? 0;
    if (afterCount < beforeCount) {
      regressions.push({
        id: "socket_bound_rune_removed",
        severity: "error",
        category: "socketable",
        message: `Socket-bound rune "${runeName}" count dropped from ${beforeCount} to ${afterCount}.`,
        fix: `Keep "${runeName}" socketed in the replacement item (or restore it on the active gear set).`,
      });
    }
  }

  // Explicit user/character constraints
  if (constraints) {
    if (constraints.locked_gems?.length) {
      const afterSet = new Set(after.enabled_gems);
      const beforeSet = new Set(before.enabled_gems);
      for (const rawGem of constraints.locked_gems) {
        const key = normalizeGemKey(rawGem);
        if (!key) continue;
        if (!afterSet.has(key) && beforeSet.has(key)) {
          const display = before.enabled_gem_labels[key] ?? rawGem.trim();
          regressions.push({
            id: "locked_gem_removed",
            severity: "error",
            category: "constraints",
            message: `Locked gem "${display}" was removed or disabled.`,
            fix: `Re-enable and keep "${display}" socketed in the build.`,
          });
        }
      }
    }

    if (constraints.locked_slots?.length) {
      for (const rawSlot of constraints.locked_slots) {
        const key = rawSlot.trim().toLowerCase();
        if (!key) continue;
        const bSlot = before.slot_signatures[key];
        const aSlot = after.slot_signatures[key];
        if ((bSlot?.sig ?? "") !== (aSlot?.sig ?? "")) {
          const label = bSlot?.slot ?? aSlot?.slot ?? rawSlot.trim();
          regressions.push({
            id: "locked_slot_modified",
            severity: "error",
            category: "constraints",
            message: `Locked slot "${label}" was changed (${bSlot?.name ?? "empty"} -> ${aSlot?.name ?? "empty"}).`,
            fix: `Leave "${label}" unchanged as required by build constraints.`,
          });
        }
      }
    }

    if (constraints.banned_base_types?.length) {
      const seen = new Set<string>();
      for (const item of after.equipped_bases) {
        for (const banned of constraints.banned_base_types) {
          if (!matchesBannedBase(item, banned)) continue;
          const dedupeKey = `${item.slot.toLowerCase()}::${banned.toLowerCase()}`;
          if (seen.has(dedupeKey)) continue;
          seen.add(dedupeKey);
          regressions.push({
            id: "banned_base_type",
            severity: "error",
            category: "constraints",
            message: `Equipped ${item.slot} "${item.name}" (${item.base}) matches banned base type "${banned}".`,
            fix: `Replace ${item.slot} with a non-"${banned}" base type.`,
          });
        }
      }
    }

    if (constraints.min_armour !== undefined && after.armour < constraints.min_armour) {
      regressions.push({
        id: "min_armour_breach",
        severity: "error",
        category: "constraints",
        message: `Armour dropped to ${Math.round(after.armour).toLocaleString()} (below min_armour floor ${constraints.min_armour.toLocaleString()}).`,
        fix: `Add at least ${Math.ceil(constraints.min_armour - after.armour).toLocaleString()} Armour to meet the floor.`,
      });
    }

    if (constraints.min_life !== undefined && after.life < constraints.min_life) {
      regressions.push({
        id: "min_life_breach",
        severity: "error",
        category: "constraints",
        message: `Maximum Life dropped to ${Math.round(after.life).toLocaleString()} (below min_life floor ${constraints.min_life.toLocaleString()}).`,
        fix: `Add at least ${Math.ceil(constraints.min_life - after.life).toLocaleString()} maximum Life to meet the floor.`,
      });
    }
  }

  return regressions;
}
