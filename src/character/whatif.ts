/** "What if" on a character: apply changes in Path of Building's own calculator and report before/after/delta. */
import { existsSync, readFileSync } from "node:fs";
import { gunzipSync } from "node:zlib";
import { resolveDataPath } from "../paths.js";
import { EngineError, runOp, resolveEngine, NoEngineError } from "../pob/engine.js";
import { saveLocalPobBuild, validateLocalPobSaveName } from "../pob/localDiscovery.js";
import {
  encodeXmlToPobCode,
  itemExtraSkillSlots,
  parsePobBuild,
  POE2_BASE_SKILL_SLOTS,
  type ParsedPobBuild,
  type PobItemSlot,
} from "../pob/parser.js";
import { verifyPobBuildInvariants } from "../pob/buildVerifier.js";
import {
  diffBuildInvariants,
  extractBuildInvariants,
  POE2_EXPOSURE_PENALTY_PCT,
  type BuildConstraints,
  type InvariantRegression,
} from "../pob/invariants.js";
import { tradeItemText, type SearchListingItem, type TradeItem } from "../pob/tradeItem.js";
import type { Character, CharacterStats, SkillDps } from "./model.js";
import { characterFromXml } from "./model.js";
import { importBuild, type ImportOptions } from "./import.js";

export type WhatIfChange =
  | { type: "equip_item"; slot: string; item_text?: string; trade_item?: TradeItem | SearchListingItem }
  | { type: "allocate"; nodes: Array<string | number>; weapon_set?: 0 | 1 | 2 | 3 }
  | { type: "unallocate"; nodes: Array<string | number> }
  | { type: "gem"; action: "add" | "remove" | "swap" | "set"; group?: string | number; gem?: string; with?: string; level?: number; quality?: number; enabled?: boolean }
  | { type: "socket_jewel"; node_id: number; item_text?: string; trade_item?: TradeItem | SearchListingItem }
  | { type: "config"; key: string; value: string | number | boolean };

type EngineChange = Record<string, unknown>;

export interface WhatIfCandidate { slot: string; item_text?: string; trade_item?: TradeItem | SearchListingItem }

function itemText(c: { item_text?: string; trade_item?: TradeItem | SearchListingItem }, what: string): string {
  const t = c.item_text?.trim() || (c.trade_item ? tradeItemText(c.trade_item) : "");
  if (!t) throw new Error(`${what}: give item_text (pasted Ctrl+C / PoB item text) or trade_item (a Trade2 item object)`);
  return t;
}

/** Our change vocabulary -> the engine ops' (ops.lua mutate) vocabulary. */
export function toEngineChanges(changes: WhatIfChange[]): EngineChange[] {
  return changes.map((c, i): EngineChange => {
    const at = `change ${i + 1} (${(c as { type?: string }).type})`;
    switch (c.type) {
      case "equip_item": if (!c.slot) throw new Error(`${at}: slot required (e.g. "Weapon 1", "Helmet", "Ring 1")`); return { kind: "item", slot: c.slot, text: itemText(c, at) };
      case "socket_jewel": if (!Number.isInteger(c.node_id)) throw new Error(`${at}: node_id (the jewel socket's passive node id) required`); return { kind: "item", slot: `Jewel ${c.node_id}`, text: itemText(c, at) };
      case "allocate": {
        if (!Array.isArray(c.nodes) || !c.nodes.length) throw new Error(`${at}: nodes required`);
        if (c.weapon_set !== undefined) {
          if (
            typeof c.weapon_set !== "number" ||
            !Number.isInteger(c.weapon_set) ||
            (c.weapon_set !== 0 && c.weapon_set !== 1 && c.weapon_set !== 2 && c.weapon_set !== 3)
          ) {
            throw new Error(`${at}: weapon_set must be 0 (global), 1 (Weapon Set 1), 2 (Weapon Set 2), or 3 (Weapon Set 3)`);
          }
          return { kind: "nodes", add: c.nodes, weaponSet: c.weapon_set };
        }
        return { kind: "nodes", add: c.nodes };
      }
      case "unallocate": if (!Array.isArray(c.nodes) || !c.nodes.length) throw new Error(`${at}: nodes required`); return { kind: "nodes", remove: c.nodes };
      case "config": if (!c.key) throw new Error(`${at}: key required`); return { kind: "config", key: c.key, value: c.value };
      case "gem": {
        const op = c.action === "swap" ? "replace" : c.action;
        if (!["add", "remove", "replace", "set"].includes(op)) throw new Error(`${at}: action must be add, remove, swap or set`);
        if (op === "replace" && !c.with) throw new Error(`${at}: swap needs "with" (the new gem)`);
        if (op === "add" && !(c.with ?? c.gem)) throw new Error(`${at}: add needs "gem"`);
        if (op !== "add" && !c.gem) throw new Error(`${at}: "gem" (the existing gem's name) required`);
        return { kind: "gem", op, group: c.group, gem: c.gem, with: c.with ?? c.gem, level: c.level, quality: c.quality, enabled: c.enabled };
      }
      default: throw new Error(`${at}: unknown change type`);
    }
  });
}

interface Snap { stats: CharacterStats; skills: SkillDps[] }
interface RawWhatIf {
  before: Snap;
  after: Snap;
  compared?: Array<{ stats?: CharacterStats; error?: string }>;
  warnings?: string[];
  active_weapon_set?: number;
  main_skill?: string;
  main_socket_group?: number;
  xml?: string;
}

const MAX_COMPARE = 100;
const MAX_MULTI_WS_SKILLS = 4;

const LIFE_COST_SUPPORT_RE =
  /^(?:atalui['’]?s\s+bloodletting|lifetap|blood\s+magic)(?:\s+(?:i|ii|iii|iv|v))?$/i;

const ZERO_DPS_UTILITY_SKILL_RE =
  /^(?:herald\s+of\s+|cast\s+on\s+|cast\s+when\s+|(?:elemental|barrier|reaper'?s)\s+invocation\b|spellslinger\b|blasphemy\b|ghost\s+dance\b|wind\s+dancer\b|grim\s+feast\b|arctic\s+armour\b|purity\s+of\s+|(?:defiance|war|dread)\s+banner\b|(?:temporal\s+chains|flammability|conductivity|hypothermia|despair|enfeeble|elemental\s+weakness|vulnerability)\b|(?:assassin|sniper|voltaic|freezing)'?s?\s+mark\b|(?:molten\s+shell|steelskin|immortal\s+call|bone\s+armour|time\s+of\s+need)\b|(?:determination|grace|discipline|clarity|vitality|precision|anger|hatred|wrath|malevolence|haste|zealotry)\b|.*?\b(?:banner|aura)\b$)/i;

function isLifeCostSupportName(name: string): boolean {
  const cleaned = name
    .trim()
    .replace(/\s+support$/i, "")
    .trim();
  return LIFE_COST_SUPPORT_RE.test(cleaned);
}

function skillDpsValue(entry: SkillDps): number | null {
  const vals = [entry.CombinedDPS, entry.TotalDPS, entry.TotalDotDPS].filter(
    (v): v is number => typeof v === "number" && Number.isFinite(v),
  );
  if (vals.length === 0) return null;
  return Math.max(...vals);
}

function lookupReportedSkillDps(
  raw: RawWhatIf,
  groupIndex: number,
  skillLower: string,
  nameCount: number,
): number | null {
  for (const list of [raw.after?.skills, raw.before?.skills]) {
    if (!Array.isArray(list) || list.length === 0) continue;
    const byIdx = list.find(
      (s) =>
        s &&
        s.index === groupIndex &&
        (!s.skill || s.skill.trim().toLowerCase() === skillLower),
    );
    if (byIdx) {
      const val = skillDpsValue(byIdx);
      if (val !== null) return val;
    }
    const nameMatches = list.filter(
      (s) => s && typeof s.skill === "string" && s.skill.trim().toLowerCase() === skillLower,
    );
    if (nameMatches.length === 1 && (nameCount === 1 || !byIdx)) {
      const val = skillDpsValue(nameMatches[0]!);
      if (val !== null) return val;
    }
  }
  return null;
}

type ExtendedStats = CharacterStats & Record<string, number | undefined>;

export interface MultiWsSkillSummary {
  skill: string;
  weapon_set: 1 | 2 | 3;
  dps: number | null;
  ehp: number | null;
  armour: number | null;
  worst_exposed_res_pct: number | null;
  net_life_sustain_per_sec: number | null;
  net_mana_sustain_per_sec: number | null;
  /** True when this change *newly introduced or worsened* a Life/Mana self-drain deficit (delta regression). */
  self_drain_alert: boolean;
  /** True when the resulting build actively drains Life (<-25/s with active Life cost) or Mana (<-5/s with active Mana cost), even if pre-existing. */
  self_drain_active: boolean;
  /** True when this change *newly dropped* uncapped elemental res further below maxRes + 30% Exposure (delta regression). */
  exposure_alert: boolean;
  /** True when post-Exposure elemental res is currently below its max elemental res cap (e.g. <75%), even if pre-existing. */
  exposure_under_cap: boolean;
  alerts?: string[];
  error?: string;
}

interface MultiWsTarget {
  group_index: number;
  skill: string;
  skillRef: string | number;
  weapon_set: 1 | 2 | 3;
  declared_weapon_set?: 1 | 2 | 3;
  isPrimary: boolean;
  priority: number;
}

function finiteNum(s: ExtendedStats, key: string): number | null {
  const v = s[key];
  return typeof v === "number" && Number.isFinite(v) ? v : null;
}

function eleExposedRes(
  s: ExtendedStats,
  el: "Fire" | "Cold" | "Lightning",
): { uncapped: number; maxRes: number; exposed: number } | null {
  const capped = finiteNum(s, `${el}Resist`);
  const overCapRaw = finiteNum(s, `${el}ResistOverCap`);
  const overCap = overCapRaw !== null ? Math.max(0, overCapRaw) : null;
  const totalRaw = finiteNum(s, `${el}ResistTotal`);
  const maxRaw = finiteNum(s, `${el}ResistMax`);
  const maxRes = maxRaw !== null && maxRaw > 0 ? maxRaw : Math.max(75, capped ?? 75);

  let uncapped: number | null = null;
  if (totalRaw !== null) {
    const derived = capped !== null && overCap !== null ? capped + overCap : totalRaw;
    uncapped = Math.max(totalRaw, derived);
  } else if (capped !== null && overCap !== null) {
    uncapped = capped + overCap;
  } else if (overCap !== null) {
    uncapped = maxRes + overCap;
  } else if (capped !== null) {
    uncapped = capped;
  }
  if (uncapped === null) return null;
  return {
    uncapped: round(uncapped),
    maxRes: round(maxRes),
    exposed: round(Math.min(maxRes, uncapped - POE2_EXPOSURE_PENALTY_PCT)),
  };
}

function worstExposedResPct(s: ExtendedStats): number | null {
  let worst: number | null = null;
  for (const el of ["Fire", "Cold", "Lightning"] as const) {
    const r = eleExposedRes(s, el);
    if (!r) continue;
    if (worst === null || r.exposed < worst) worst = r.exposed;
  }
  return worst;
}

function sustainMetrics(s: ExtendedStats, kind: "Life" | "Mana"): {
  cost: number;
  recovery: number;
  net: number | null;
  hasRecovery: boolean;
} {
  const perSecCost = finiteNum(s, `${kind}PerSecondCost`);
  const rawCost = finiteNum(s, `${kind}Cost`);
  const speed = finiteNum(s, "Speed");
  const cost =
    perSecCost !== null && perSecCost >= 0
      ? perSecCost
      : rawCost !== null && rawCost >= 0 && speed !== null && speed > 0
        ? rawCost * speed
        : 0;
  const leech = finiteNum(s, `${kind}LeechGainRate`);
  const regen = finiteNum(s, `${kind}RegenRecovery`) ?? finiteNum(s, `${kind}Regen`);
  const hasRecovery = leech !== null || regen !== null;
  const recovery = Math.max(0, leech ?? 0) + Math.max(0, regen ?? 0);
  const hasAny = perSecCost !== null || rawCost !== null || hasRecovery;
  return {
    cost: round(cost),
    recovery: round(recovery),
    net: hasAny ? round(recovery - cost) : null,
    hasRecovery,
  };
}

function summarizeMultiWsPair(
  target: MultiWsTarget,
  beforeRaw: ExtendedStats,
  afterRaw: ExtendedStats,
): MultiWsSkillSummary {
  const alerts: string[] = [];

  // Exposure regression check (delta) + absolute post-Exposure under-cap check (PoE2 1.0 -30% Exposure vs maxRes).
  let exposure_alert = false;
  let exposure_under_cap = false;
  const underCapDetails: string[] = [];
  for (const el of ["Fire", "Cold", "Lightning"] as const) {
    const b = eleExposedRes(beforeRaw, el);
    const a = eleExposedRes(afterRaw, el);
    if (!a) continue;
    if (a.exposed < a.maxRes) {
      exposure_under_cap = true;
      underCapDetails.push(`${el} ${a.exposed}% < ${a.maxRes}% cap`);
    }
    if (!b) continue;
    const threshold = round(a.maxRes + POE2_EXPOSURE_PENALTY_PCT);
    if (a.uncapped < threshold && a.exposed < b.exposed) {
      exposure_alert = true;
      alerts.push(
        `${el} res ${a.uncapped}% < ${threshold}% Exposure threshold (post-Exposure ${b.exposed}% -> ${a.exposed}%)`,
      );
    }
  }
  if (!exposure_alert && exposure_under_cap) {
    alerts.push(
      `Pre-existing Exposure vulnerability: post-Exposure ${underCapDetails.join(", ")}`,
    );
  }

  // Net Life & Mana sustain regression check (delta) + absolute active self-drain check.
  const bLife = sustainMetrics(beforeRaw, "Life");
  const aLife = sustainMetrics(afterRaw, "Life");
  const bMana = sustainMetrics(beforeRaw, "Mana");
  const aMana = sustainMetrics(afterRaw, "Mana");

  const activeLifeDrain = aLife.cost > 0 && aLife.net !== null && aLife.net < -25;
  const activeManaDrain = aMana.cost > 0 && aMana.net !== null && aMana.net < -5;
  const self_drain_active = activeLifeDrain || activeManaDrain;

  let self_drain_alert = false;
  let lifeDrainRegressed = false;
  let manaDrainRegressed = false;
  if (
    aLife.cost > 0 &&
    (bLife.hasRecovery || aLife.hasRecovery) &&
    aLife.net !== null &&
    aLife.net < 0 &&
    bLife.net !== null &&
    (bLife.net >= 0 || aLife.net < bLife.net - Math.max(10, Math.abs(bLife.net) * 0.1))
  ) {
    self_drain_alert = true;
    lifeDrainRegressed = true;
    alerts.push(
      `Life self-drain ${aLife.net}/s (cost ${aLife.cost}/s vs rec ${aLife.recovery}/s; was ${bLife.net >= 0 ? "+" : ""}${bLife.net}/s)`,
    );
  }
  if (
    aMana.cost > 0 &&
    (bMana.hasRecovery || aMana.hasRecovery) &&
    aMana.net !== null &&
    aMana.net < 0 &&
    bMana.net !== null &&
    (bMana.net >= 0 || aMana.net < bMana.net - Math.max(5, Math.abs(bMana.net) * 0.1))
  ) {
    self_drain_alert = true;
    manaDrainRegressed = true;
    alerts.push(
      `Mana self-drain ${aMana.net}/s (cost ${aMana.cost}/s vs rec ${aMana.recovery}/s; was ${bMana.net >= 0 ? "+" : ""}${bMana.net}/s)`,
    );
  }
  if (!lifeDrainRegressed && activeLifeDrain) {
    alerts.push(
      `Active Life self-drain ${aLife.net}/s (cost ${aLife.cost}/s vs rec ${aLife.recovery}/s; pre-existing)`,
    );
  }
  if (!manaDrainRegressed && activeManaDrain) {
    alerts.push(
      `Active Mana self-drain ${aMana.net}/s (cost ${aMana.cost}/s vs rec ${aMana.recovery}/s; pre-existing)`,
    );
  }

  const dpsVal = finiteNum(afterRaw, "CombinedDPS") ?? finiteNum(afterRaw, "FullDPS");
  const ehpVal = finiteNum(afterRaw, "TotalEHP");
  const armourVal = finiteNum(afterRaw, "Armour");

  return {
    skill: target.skill,
    weapon_set: target.weapon_set,
    dps: dpsVal !== null ? round(dpsVal) : null,
    ehp: ehpVal !== null ? round(ehpVal) : null,
    armour: armourVal !== null ? round(armourVal) : null,
    worst_exposed_res_pct: worstExposedResPct(afterRaw),
    net_life_sustain_per_sec: aLife.net,
    net_mana_sustain_per_sec: aMana.net,
    self_drain_alert,
    self_drain_active,
    exposure_alert,
    exposure_under_cap,
    ...(alerts.length ? { alerts } : {}),
  };
}

interface MultiWsCandidate extends MultiWsTarget {
  reportedDps: number | null;
  isLifeCostRisk: boolean;
  isMetaUtility: boolean;
  isDefault: boolean;
  isGranted: boolean;
  supportCount: number;
  hasSingleDeclaredWs: boolean;
}

function selectMultiWsTargets(
  postBuild: ParsedPobBuild,
  raw: RawWhatIf,
  character: Character,
  opts: RunWhatIfOptions,
): MultiWsTarget[] {
  const primaryWs: 1 | 2 | 3 =
    raw.active_weapon_set === 3 || opts.activeWeaponSet === 3
      ? 3
      : raw.active_weapon_set === 2 || opts.activeWeaponSet === 2
        ? 2
        : 1;
  const primarySkillName = (
    raw.main_skill ??
    raw.after.skills.find((s) => s.main)?.skill ??
    character.mainSkill ??
    ""
  )
    .trim()
    .toLowerCase();
  const primaryGroupIdx =
    typeof raw.main_socket_group === "number"
      ? raw.main_socket_group
      : postBuild.mainSkillGroup != null
        ? postBuild.mainSkillGroup + 1
        : undefined;

  const activeNameCounts = new Map<string, number>();
  const candidates: MultiWsCandidate[] = [];

  for (let i = 0; i < postBuild.skillGroups.length; i++) {
    const g = postBuild.skillGroups[i]!;
    if (!g.enabled) continue;
    const enabledActive = g.gems.find((gm) => gm.enabled && !gm.isSupport);
    if (!enabledActive) continue;
    const skill = enabledActive.name.trim();
    if (!skill) continue;
    const lower = skill.toLowerCase();
    activeNameCounts.set(lower, (activeNameCounts.get(lower) ?? 0) + 1);

    const groupIndex = i + 1;
    const source = (g.source ?? "").trim();
    const isDefault = /^Default Attack$/i.test(source) || /^default attack$/i.test(skill);
    const isGranted = /^(?:Tree:|Item:)/i.test(source);
    const enabledSupports = g.gems.filter((gm) => gm.enabled && gm.isSupport);
    const supportCount = enabledSupports.length;
    const isLifeCostRisk =
      supportCount >= 3 && enabledSupports.some((gm) => isLifeCostSupportName(gm.name));
    const isMetaUtility = ZERO_DPS_UTILITY_SKILL_RE.test(skill);
    const validSets = (g.weaponSets ?? []).filter((ws): ws is 1 | 2 | 3 => ws === 1 || ws === 2 || ws === 3);
    const weaponSet: 1 | 2 | 3 =
      validSets.length === 1
        ? validSets[0]!
        : groupIndex === primaryGroupIdx || (primarySkillName && lower === primarySkillName)
          ? primaryWs
          : validSets.includes(1)
            ? 1
            : validSets.includes(2)
              ? 2
              : validSets.includes(3)
                ? 3
                : postBuild.activeWeaponSet === 3
                  ? 3
                  : postBuild.activeWeaponSet === 2
                    ? 2
                    : 1;

    const isPrimary =
      weaponSet === primaryWs &&
      ((raw.main_socket_group !== undefined && groupIndex === raw.main_socket_group) ||
        (Boolean(primarySkillName) && lower === primarySkillName));

    candidates.push({
      group_index: groupIndex,
      skill,
      skillRef: skill,
      weapon_set: weaponSet,
      ...(validSets.length === 1 ? { declared_weapon_set: validSets[0]! } : {}),
      isPrimary,
      priority: 0,
      reportedDps: null,
      isLifeCostRisk,
      isMetaUtility,
      isDefault,
      isGranted,
      supportCount,
      hasSingleDeclaredWs: validSets.length === 1,
    });
  }

  const wsHasDamageSkill = new Map<1 | 2 | 3, boolean>([
    [1, false],
    [2, false],
    [3, false],
  ]);
  const wsHasPositiveDps = new Map<1 | 2 | 3, boolean>([
    [1, false],
    [2, false],
    [3, false],
  ]);

  for (const c of candidates) {
    const lower = c.skill.toLowerCase();
    const nameCount = activeNameCounts.get(lower) ?? 0;
    if (nameCount > 1) {
      c.skillRef = c.group_index;
    }
    c.reportedDps = lookupReportedSkillDps(raw, c.group_index, lower, nameCount);
    const hasPosDps = c.reportedDps !== null && c.reportedDps > 0;
    if (hasPosDps) {
      wsHasPositiveDps.set(c.weapon_set, true);
      wsHasDamageSkill.set(c.weapon_set, true);
    } else if (!c.isDefault && !c.isMetaUtility && c.reportedDps !== 0) {
      wsHasDamageSkill.set(c.weapon_set, true);
    }
  }

  for (const c of candidates) {
    let priority = c.supportCount * 10;
    if (c.isPrimary) priority += 1000;
    if (c.hasSingleDeclaredWs) priority += 200;
    if (c.isDefault) priority -= 500;
    else if (c.isGranted) priority -= 50;

    if (c.reportedDps !== null && c.reportedDps > 0) {
      priority += 300 + Math.min(90, Math.round(Math.log10(c.reportedDps + 1) * 10));
    } else if (c.reportedDps === 0) {
      priority -= 300;
    }

    if (
      c.isMetaUtility &&
      !(c.reportedDps !== null && c.reportedDps > 0) &&
      wsHasDamageSkill.get(c.weapon_set)
    ) {
      priority -= 250;
    }

    if (c.isLifeCostRisk) {
      priority += 150;
    }

    c.priority = priority;
  }

  candidates.sort((a, b) => b.priority - a.priority || a.group_index - b.group_index);

  const seen = new Set<string>();
  const picked: MultiWsCandidate[] = [];
  const tryPick = (c: MultiWsCandidate | undefined): boolean => {
    if (!c || picked.length >= MAX_MULTI_WS_SKILLS) return false;
    const key = `${c.skill.toLowerCase()}::ws${c.weapon_set}`;
    if (seen.has(key)) return false;
    seen.add(key);
    picked.push(c);
    return true;
  };

  // 1. Always keep the primary evaluated skill (reuses the main whatif result).
  const primary = candidates.find((c) => c.isPrimary);
  tryPick(primary);

  const otherWsSets: Array<1 | 2 | 3> = ([1, 2, 3] as const).filter((ws) => ws !== primaryWs);

  // 2a. Reserve the best non-Life-cost damage skill on each non-primary weapon set
  // (falling back to any viable damage skill, then any skill on that weapon set).
  for (const otherWs of otherWsSets) {
    const otherCandidates = candidates.filter((c) => c.weapon_set === otherWs);
    if (otherCandidates.length > 0) {
      const isViable = (c: MultiWsCandidate) =>
        !c.isDefault &&
        c.reportedDps !== 0 &&
        (!c.isMetaUtility || (c.reportedDps !== null && c.reportedDps > 0));
      const otherPrimaryDps =
        otherCandidates.find((c) => isViable(c) && !c.isLifeCostRisk) ??
        otherCandidates.find(isViable) ??
        otherCandidates[0];
      tryPick(otherPrimaryDps);
    }
  }

  // 2b. Ensure distinct high-risk Life-cost sustain skills (4-6L with Atalui's Bloodletting,
  // Lifetap, or Blood Magic) are preserved alongside the clear/DPS skill on each weapon set.
  for (const ws of [...otherWsSets, primaryWs] as const) {
    const lifeCostCandidate = candidates.find(
      (c) =>
        c.weapon_set === ws &&
        c.isLifeCostRisk &&
        !seen.has(`${c.skill.toLowerCase()}::ws${c.weapon_set}`),
    );
    tryPick(lifeCostCandidate);
  }

  // 3. Fill any remaining budget by priority, skipping explicitly 0-DPS non-primary,
  // non-Life-cost skills when that weapon set already has positive-DPS skills.
  for (const c of candidates) {
    if (picked.length >= MAX_MULTI_WS_SKILLS) break;
    if (
      c.reportedDps === 0 &&
      !c.isPrimary &&
      !c.isLifeCostRisk &&
      wsHasPositiveDps.get(c.weapon_set)
    ) {
      continue;
    }
    tryPick(c);
  }

  picked.sort((a, b) => b.priority - a.priority || a.group_index - b.group_index);
  return picked.map(({ group_index, skill, skillRef, weapon_set, declared_weapon_set, isPrimary, priority }) => ({
    group_index,
    skill,
    skillRef,
    weapon_set,
    ...(declared_weapon_set !== undefined ? { declared_weapon_set } : {}),
    isPrimary,
    priority,
  }));
}

/** Each candidate against the changed build, best DPS first; `index` is its position in the request. */
function compareReport(after: CharacterStats, names: Array<{ slot: string; name: string }>, compared: NonNullable<RawWhatIf["compared"]>) {
  return compared
    .map(({ stats, error }, index) => {
      const head = { index, slot: names[index]!.slot, item: names[index]!.name };
      if (!stats) return { ...head, error };
      return { ...head, dps: diff(after.CombinedDPS, stats.CombinedDPS), ehp: diff(after.TotalEHP, stats.TotalEHP), phys_max_hit: diff(after.PhysicalMaximumHitTaken, stats.PhysicalMaximumHitTaken), warnings: whatIfWarnings(after, stats) };
    })
    .sort((x, y) => ("dps" in y ? (y.dps.after ?? 0) : -1) - ("dps" in x ? (x.dps.after ?? 0) : -1));
}

const diff = (a?: number, b?: number) => (typeof a === "number" && typeof b === "number" ? { before: a, after: b, delta: round(b - a), pct: a !== 0 ? round(((b - a) / Math.abs(a)) * 100) : null } : { before: a ?? null, after: b ?? null, delta: null, pct: null });
const round = (n: number) => Math.round(n * 100) / 100;

const DEFENCE_KEYS = ["Life", "EnergyShield", "Mana", "Spirit", "SpiritUnreserved", "Armour", "Evasion", "EvadeChance", "BlockChance", "TotalEHP"] as const;
const RES = ["Fire", "Cold", "Lightning", "Chaos"] as const;
const HITS = ["Physical", "Fire", "Cold", "Lightning", "Chaos"] as const;

/** Warnings a human would want: things that got worse in a way the headline numbers hide. */
export function whatIfWarnings(b: CharacterStats, a: CharacterStats): string[] {
  const w: string[] = [];
  for (const [attr, req, name] of [["Str", "ReqStr", "Strength"], ["Dex", "ReqDex", "Dexterity"], ["Int", "ReqInt", "Intelligence"]] as const) {
    const have = a[attr], need = a[req];
    if (typeof have === "number" && typeof need === "number" && have < need) {
      const was = (b[attr] ?? 0) >= (b[req] ?? 0);
      w.push(`${name} requirement not met: ${have} of ${need} needed (short by ${need - have})${was ? " - this change breaks it" : " - already short before"}.`);
    }
  }
  for (const r of RES) {
    const k = `${r}Resist` as keyof CharacterStats;
    if (typeof a[k] === "number" && typeof b[k] === "number" && (a[k] as number) < 75 && (a[k] as number) < (b[k] as number)) w.push(`${r} resistance drops to ${a[k]}% (was ${b[k]}%); the cap is 75%.`);
  }
  if (typeof a.SpiritUnreserved === "number" && a.SpiritUnreserved < 0) w.push(`Spirit over-reserved by ${-a.SpiritUnreserved}: some skills would turn off.`);
  if (typeof a.Life === "number" && typeof b.Life === "number" && a.Life < b.Life * 0.9) w.push(`Maximum life falls ${Math.round((1 - a.Life / b.Life) * 100)}%.`);
  return w;
}

const KNOWN_SOCKET_BOUND_RUNES: readonly string[] = [
  "Astrid's Creativity",
  "Serle's Triumph",
  "Aldur's Legacy",
  "Legacy of Lifesprig Rune",
  "Legacy of Eyes of the Runefather",
  "Legacy of Greymake",
  "Raven-Touched Shard",
  "Cadigan's Epiphany",
  "Uhtred's Sidereus",
  "Kolr's Hunt",
  "Vorana's Carnage",
  "Thrud's Might",
  "Medved's Tending",
  "Katla's Gloom",
];

const CAN_ROLL_MOD_RE = /^Can roll .+ modifiers$/i;
const BONDED_MOD_LINE_RE = /^\s*(?:\{[^}]*\}\s*)*Bonded:\s*/i;
const META_GEM_NAME_RE =
  /\b(?:cast\s+on\s+|cast\s+when\s+|(?:elemental|barrier|reaper'?s)\s+invocation\b|spellslinger\b|blasphemy\b)/i;

let canRollRuneMapCache: Map<string, string> | null = null;
let knownSocketBoundMapCache: Map<string, string> | null = null;

function normalizeRuneKey(raw: string): string {
  return raw
    .replace(/<ModRange\b[^>]*\/?>/gi, "")
    .replace(/\{[^}]*\}/g, "")
    .replace(/^Rune:\s*/i, "")
    .replace(/\s*\([^)]*(?:crafted mods?|rune|implicit|enchant|fractured|desecrated)\)\s*$/i, "")
    .toLowerCase()
    .replace(/['’]/g, "'")
    .replace(/[\s-]+/g, " ")
    .trim();
}

function getCanRollSocketBoundRuneMap(): Map<string, string> {
  if (canRollRuneMapCache) return canRollRuneMapCache;
  const map = new Map<string, string>();
  try {
    const filePath = resolveDataPath("gamedb-1.0.json.gz");
    if (existsSync(filePath)) {
      const parsed = JSON.parse(gunzipSync(readFileSync(filePath)).toString("utf8")) as {
        mods_extended?: Array<{ source?: string; name?: string; text?: string }>;
      };
      for (const entry of parsed.mods_extended ?? []) {
        if (entry?.source !== "rune") continue;
        const text = typeof entry.text === "string" ? entry.text.trim() : "";
        const name = typeof entry.name === "string" ? entry.name.trim() : "";
        if (!text || !name || !CAN_ROLL_MOD_RE.test(text)) continue;
        map.set(normalizeRuneKey(text), name);
      }
    }
  } catch {
    // Graceful fallback when gamedb pack is unavailable.
  }
  canRollRuneMapCache = map;
  return map;
}

function getKnownSocketBoundMap(): Map<string, string> {
  if (knownSocketBoundMapCache) return knownSocketBoundMapCache;
  const map = new Map<string, string>();
  for (const name of KNOWN_SOCKET_BOUND_RUNES) {
    map.set(normalizeRuneKey(name), name);
  }
  for (const name of getCanRollSocketBoundRuneMap().values()) {
    map.set(normalizeRuneKey(name), name);
  }
  knownSocketBoundMapCache = map;
  return map;
}

function matchLocalSocketBoundRune(rawName: string): string | null {
  const display = rawName
    .replace(/<ModRange\b[^>]*\/?>/gi, "")
    .replace(/\{[^}]*\}/g, "")
    .replace(/^Rune:\s*/i, "")
    .replace(/\s*\([^)]*(?:crafted mods?|rune)\)\s*$/i, "")
    .trim();
  const key = normalizeRuneKey(display);
  if (!key) return null;
  const map = getKnownSocketBoundMap();
  const direct = map.get(key);
  if (direct) return direct;
  const noApos = key.replace(/'/g, "");
  for (const [k, canonical] of map.entries()) {
    if (k.replace(/'/g, "") === noApos) return canonical;
  }
  if (/^legacy of\s+/i.test(display) || /\bof aldur$/i.test(display)) {
    return display;
  }
  return null;
}

function stripModTagsForScan(line: string): string {
  return line
    .replace(/<ModRange\b[^>]*\/?>/gi, "")
    .replace(/\{[^}]*\}/g, "")
    .replace(/\s*\((?:rune|implicit|enchant|fractured|desecrated|crafted)\)\s*$/i, "")
    .trim();
}

/** Detect socket-bound runes and socket-count discrepancies on simulated `equip_item` gear. */
export function whatIfSocketBoundWarnings(changes: WhatIfChange[]): string[] {
  const warnings: string[] = [];
  const canRollMap = getCanRollSocketBoundRuneMap();

  for (const ch of changes) {
    if (ch.type !== "equip_item") continue;
    const text = ch.item_text?.trim() || (ch.trade_item ? tradeItemText(ch.trade_item) : "");
    if (!text) continue;

    const lines = text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
    let declaredSockets: number | null = null;
    const runeLines: string[] = [];
    const boundByKey = new Map<string, { name: string; evidence: string; viaModLine: boolean }>();

    for (const line of lines) {
      const sockMatch = line.match(/^Sockets:\s*(.+)$/i);
      if (sockMatch) {
        const tokens = sockMatch[1]!.match(/[SRGBWA]/gi);
        declaredSockets = tokens ? tokens.length : 0;
        continue;
      }
      const runeMatch = line.match(/^Rune:\s*(.+)$/i);
      if (runeMatch) {
        const r = runeMatch[1]!.trim();
        if (r) runeLines.push(r);
        continue;
      }
      const cleaned = stripModTagsForScan(line);
      if (!CAN_ROLL_MOD_RE.test(cleaned)) continue;
      // Grasping Mail base implicit "Can roll Ring Modifiers" is NOT a socket-bound rune.
      if (/^can roll ring modifiers$/i.test(cleaned)) continue;
      const mapped = canRollMap.get(normalizeRuneKey(cleaned));
      if (mapped) {
        const key = normalizeRuneKey(mapped);
        boundByKey.set(key, { name: mapped, evidence: cleaned, viaModLine: true });
      } else if (/\{rune\}|\(rune\)/i.test(line)) {
        const key = `mod:${normalizeRuneKey(cleaned)}`;
        boundByKey.set(key, { name: "socket-bound rune", evidence: cleaned, viaModLine: true });
      }
    }

    let otherRuneCount = 0;
    for (const r of runeLines) {
      const boundName = matchLocalSocketBoundRune(r);
      if (boundName) {
        const key = normalizeRuneKey(boundName);
        if (!boundByKey.has(key)) {
          boundByKey.set(key, { name: boundName, evidence: r, viaModLine: false });
        }
      } else {
        otherRuneCount += 1;
      }
    }

    const boundList = [...boundByKey.values()];
    for (const b of boundList) {
      if (b.viaModLine) {
        warnings.push(
          `Socket-bound rune on ${ch.slot} (${b.name} — "${b.evidence}"): permanently locks 1 socket and cannot be replaced.`,
        );
      } else {
        warnings.push(
          `Socket-bound rune on ${ch.slot} (${b.name}): permanently locks 1 socket and cannot be replaced.`,
        );
      }
    }

    if (declaredSockets !== null && boundList.length > 0 && otherRuneCount > declaredSockets - boundList.length) {
      const requiredTotal = otherRuneCount + boundList.length;
      const names = boundList.map((b) => b.name).join(", ");
      warnings.push(
        `Socket-count discrepancy on ${ch.slot}: lists ${declaredSockets} socket(s) with ${otherRuneCount} other rune(s) alongside socket-bound ${names} (requires ${requiredTotal} total sockets).`,
      );
    }
  }

  return warnings;
}

function isBondedActiveForAscendancy(ascendancy: string | undefined): boolean {
  return /\bshaman\b/i.test(ascendancy ?? "");
}

function stripBondedModLinesFromText(text: string): string {
  const lines = text.split(/\r?\n/);
  const out: string[] = [];
  let implicitsIdx = -1;
  let implicitsCount = -1;
  let seenAfterImplicits = 0;
  let removedFromImplicits = 0;

  for (const line of lines) {
    const impMatch = line.trim().match(/^Implicits:\s*(\d+)$/i);
    if (impMatch) {
      implicitsIdx = out.length;
      implicitsCount = Number(impMatch[1]);
      seenAfterImplicits = 0;
      removedFromImplicits = 0;
      out.push(line);
      continue;
    }
    const inImplicitBlock = implicitsIdx >= 0 && seenAfterImplicits < implicitsCount;
    if (implicitsIdx >= 0) seenAfterImplicits += 1;
    if (BONDED_MOD_LINE_RE.test(line)) {
      if (inImplicitBlock) removedFromImplicits += 1;
      continue;
    }
    out.push(line);
  }

  if (implicitsIdx >= 0 && removedFromImplicits > 0) {
    out[implicitsIdx] = `Implicits: ${Math.max(0, implicitsCount - removedFromImplicits)}`;
  }
  return out.join("\n");
}

function filterBondedFromModArray<T extends string | { description?: string }>(
  mods: T[] | undefined,
): T[] | undefined {
  if (!mods) return mods;
  return mods.filter((m) => {
    const text = typeof m === "string" ? m : (m?.description ?? "");
    return !BONDED_MOD_LINE_RE.test(text);
  });
}

function sanitizeChangesForBonded(changes: WhatIfChange[], bondedActive: boolean): WhatIfChange[] {
  if (bondedActive) return changes;
  return changes.map((ch) => {
    if (ch.type !== "equip_item") return ch;
    let next: WhatIfChange = ch;
    if (ch.item_text && ch.item_text.split(/\r?\n/).some((l) => BONDED_MOD_LINE_RE.test(l))) {
      next = { ...next, item_text: stripBondedModLinesFromText(ch.item_text) };
    }
    if (ch.trade_item) {
      const ti = ch.trade_item as Record<string, unknown>;
      const modKeys = ["runeMods", "enchantMods", "implicitMods", "implicits", "explicitMods"] as const;
      let changed = false;
      const copy: Record<string, unknown> = { ...ti };
      for (const k of modKeys) {
        const arr = copy[k];
        if (!Array.isArray(arr)) continue;
        const filtered = filterBondedFromModArray(arr as Array<string | { description?: string }>);
        if (filtered && filtered.length !== arr.length) {
          copy[k] = filtered;
          changed = true;
        }
      }
      if (changed) {
        next = { ...next, trade_item: copy as TradeItem | SearchListingItem };
      }
    }
    return next;
  });
}

function sanitizeRawWarningsForBonded(warnings: readonly string[], bondedActive: boolean): string[] {
  if (bondedActive) return [...warnings];
  return warnings.filter((w) => {
    if (!/\bBonded:/i.test(w)) return true;
    return /\b(?:inactive|not active|shaman|canusebonded\s*=\s*false)\b/i.test(w);
  });
}

function normalizeGemMatchName(name: string): string {
  return name
    .trim()
    .replace(/\s+support$/i, "")
    .toLowerCase();
}

function isMalformedGemId(name: string): boolean {
  const trimmed = name.trim();
  return /[/\\]/.test(trimmed) || /^(?:SkillGem|SupportGem)[A-Z]/.test(trimmed);
}

function matchBuildSkillGroups(build: ParsedPobBuild, groupRef?: string | number) {
  if (groupRef === undefined) return build.skillGroups;
  if (typeof groupRef === "number") {
    const g = build.skillGroups[groupRef - 1];
    return g ? [g] : [];
  }
  const lower = groupRef.trim().toLowerCase();
  return build.skillGroups.filter(
    (g) =>
      g.label.trim().toLowerCase() === lower ||
      g.gems.some((gm) => !gm.isSupport && gm.name.trim().toLowerCase() === lower),
  );
}

/** Guard against silently dropped gem add/swap mutations (e.g. malformed gemId or unmatched gem name). */
function whatIfGemMutationWarnings(
  changes: WhatIfChange[],
  preBuild: ParsedPobBuild,
  raw: RawWhatIf,
  hasRealPostXml: boolean,
  postBuild: ParsedPobBuild,
): string[] {
  const warnings: string[] = [];
  const hasRealAfterSkills = Array.isArray(raw.after?.skills) && raw.after.skills.length > 0;

  for (const ch of changes) {
    if (ch.type !== "gem" || (ch.action !== "add" && ch.action !== "swap")) continue;
    const target = (ch.with ?? ch.gem ?? "").trim();
    if (!target) continue;

    if (isMalformedGemId(target)) {
      warnings.push(
        `Gem ${ch.action} "${target}" looks like an internal gemId path rather than a display gem name; Path of Building may silently drop it. Use the exact display gem name (e.g. "Comet", "Martial Tempo Support").`,
      );
    }

    if (ch.group !== undefined && matchBuildSkillGroups(preBuild, ch.group).length === 0) {
      warnings.push(
        `Gem ${ch.action} "${target}": skill group "${String(ch.group)}" was not found in the build.`,
      );
      continue;
    }

    if (ch.action === "swap" && ch.gem) {
      const oldNorm = normalizeGemMatchName(ch.gem);
      const scopedPre = matchBuildSkillGroups(preBuild, ch.group);
      const existed = scopedPre.some((g) => g.gems.some((gm) => normalizeGemMatchName(gm.name) === oldNorm));
      if (!existed) {
        warnings.push(
          `Gem swap: existing gem "${ch.gem}" was not found in ${ch.group !== undefined ? `skill group "${String(ch.group)}"` : "the build"}; the swap may have been ignored.`,
        );
        continue;
      }
    }

    const normTarget = normalizeGemMatchName(target);
    if (hasRealPostXml) {
      const scopedPost = matchBuildSkillGroups(postBuild, ch.group);
      const present = scopedPost.some((g) =>
        g.gems.some((gm) => normalizeGemMatchName(gm.name) === normTarget),
      );
      if (!present) {
        warnings.push(
          `Gem ${ch.action} "${target}" did not appear in post-simulation skill groups (the engine may have failed to match or load it and dropped it silently). Verify exact gem name spelling.`,
        );
      }
    } else if (hasRealAfterSkills && !/\bsupport$/i.test(target)) {
      const present = raw.after.skills.some(
        (s) =>
          normalizeGemMatchName(s.skill ?? "") === normTarget ||
          normalizeGemMatchName(s.label ?? "") === normTarget,
      );
      if (!present) {
        warnings.push(
          `Gem ${ch.action} "${target}" did not appear in post-simulation active skills (the engine may have failed to match or load it and dropped it silently). Verify exact gem name spelling.`,
        );
      }
    }
  }

  return warnings;
}

/** Context-aware warnings for gear swaps that headline DPS/EHP deltas hide (Unset Ring skill slots, Herald of Thunder flat Lightning). */
export function whatIfGearChangeWarnings(character: Character, changes: WhatIfChange[]): string[] {
  const warnings: string[] = [];
  const hasHeraldOfThunder = character.skills.some(
    (s) => s.enabled && s.gems.some((g) => g.enabled && !g.support && /\bherald of thunder\b/i.test(g.name)),
  );
  const usedNonGrantedSkills = character.skills.filter(
    (s) =>
      s.enabled &&
      !/^(?:Tree:|Item:|Default Attack$)/i.test((s.source ?? "").trim()) &&
      s.gems.some((g) => g.enabled && !g.support),
  ).length;
  const ringItems = new Map(
    character.items.filter((i) => /^Ring\s+[12]$/i.test(i.slot)).map((i) => [i.slot, i]),
  );

  for (const ch of changes) {
    if (ch.type !== "equip_item" || !/^Ring\s+[12]$/i.test(ch.slot)) continue;
    const prev = ringItems.get(ch.slot);
    if (!prev) continue;
    const newText = ch.item_text?.trim() || (ch.trade_item ? tradeItemText(ch.trade_item) : "");
    const prevExtra = itemExtraSkillSlots({
      base: prev.base,
      implicits: prev.mods.implicit,
      explicits: prev.mods.explicit,
    });
    const newIsUnset =
      /\bunset\s+ring\b/i.test(newText) ||
      /\+\s*\d+\s+to\s+Skill\s+Slots?\b|\bGrants\s+\d+\s+(?:additional|extra)\s+Skill\s+Slots?\b|\bHas\s+\d+\s+extra\s+Skill\s+Slots?\b/i.test(newText);

    if (prevExtra > 0 && !newIsUnset) {
      let remainingExtra = 0;
      for (const [slot, item] of ringItems) {
        if (slot === ch.slot) continue;
        remainingExtra += itemExtraSkillSlots({
          base: item.base,
          implicits: item.mods.implicit,
          explicits: item.mods.explicit,
        });
      }
      const remainingCap = POE2_BASE_SKILL_SLOTS + remainingExtra;
      if (usedNonGrantedSkills > remainingCap) {
        warnings.push(
          `Replacing ${ch.slot} (${prev.name}, ${prev.base}) drops the +${prevExtra} Skill Slot implicit while ~${usedNonGrantedSkills} active skill groups are enabled (remaining capacity ~${remainingCap}). Keep an Unset Ring base or drop a skill gem.`,
        );
      }
    }

    if (hasHeraldOfThunder) {
      const prevMods = [...prev.mods.implicit, ...prev.mods.explicit, ...prev.mods.fractured, ...prev.mods.desecrated].join("\n");
      const prevHasFlatLight = /Adds\s+\d+\s+to\s+\d+\s+Lightning\s+damage\s+to\s+Attacks/i.test(prevMods);
      const newHasFlatLight = /Adds\s+\d+\s+to\s+\d+\s+Lightning\s+damage\s+to\s+Attacks/i.test(newText);
      if (prevHasFlatLight && !newHasFlatLight) {
        warnings.push(
          `Replacing ${ch.slot} (${prev.name}) removes flat Lightning damage to Attacks while Herald of Thunder is enabled; verify you still have a Shock source.`,
        );
      }
    }
  }
  return warnings;
}

export function buildWhatIfReport(raw: RawWhatIf, character: Character, changes: WhatIfChange[]) {
  const b = raw.before.stats, a = raw.after.stats;
  const mainBefore = raw.before.skills.find((s) => s.main), mainAfter = raw.after.skills.find((s) => s.main);
  const afterByIdx = new Map(raw.after.skills.map((s) => [s.index, s]));
  const bonded_active = isBondedActiveForAscendancy(character.ascendancy);
  const sanitizedChanges = sanitizeChangesForBonded(changes, bonded_active);
  const warnings = [
    ...whatIfWarnings(b, a),
    ...whatIfGearChangeWarnings(character, sanitizedChanges),
    ...whatIfSocketBoundWarnings(sanitizedChanges),
    ...sanitizeRawWarningsForBonded(raw.warnings ?? [], bonded_active),
  ];
  return {
    character: { className: character.className, ascendancy: character.ascendancy, level: character.level, mainSkill: character.mainSkill, source: character.source },
    bonded_active,
    changes_applied: sanitizedChanges,
    dps: {
      main_skill: { skill: mainAfter?.skill ?? mainBefore?.skill ?? raw.main_skill ?? character.mainSkill, ...diff(b.CombinedDPS, a.CombinedDPS) },
      full_dps: diff(b.FullDPS, a.FullDPS),
      per_skill: raw.before.skills.map((s) => ({ skill: s.skill, group: s.label, main: s.main, ...diff(s.CombinedDPS, afterByIdx.get(s.index)?.CombinedDPS) })),
      speed: diff(b.Speed, a.Speed), crit_chance: diff(b.CritChance, a.CritChance),
    },
    defence: Object.fromEntries(DEFENCE_KEYS.map((k) => [k, diff(b[k], a[k])])),
    resistances: Object.fromEntries(RES.map((r) => [r.toLowerCase(), diff(b[`${r}Resist` as keyof CharacterStats], a[`${r}Resist` as keyof CharacterStats])])),
    attributes: Object.fromEntries((["Str", "Dex", "Int"] as const).map((k) => [k.toLowerCase(), { have: diff(b[k], a[k]), required: diff(b[`Req${k}` as keyof CharacterStats], a[`Req${k}` as keyof CharacterStats]), met_after: typeof a[k] === "number" && typeof a[`Req${k}` as keyof CharacterStats] === "number" ? (a[k] as number) >= (a[`Req${k}` as keyof CharacterStats] as number) : null }])),
    max_hit_taken: Object.fromEntries(HITS.map((t) => [t.toLowerCase(), diff(b[`${t}MaximumHitTaken` as keyof CharacterStats], a[`${t}MaximumHitTaken` as keyof CharacterStats])])),
    warnings,
  };
}

export interface RunWhatIfOptions extends ImportOptions {
  env?: Record<string, string | undefined>;
  compare?: WhatIfCandidate[];
  skillDps?: boolean;
  includeSkillDps?: boolean;
  activeWeaponSet?: 1 | 2 | 3;
  mainSkill?: string | number;
  exportCode?: boolean;
  saveAs?: string;
  allowLocalFiles?: boolean;
  homeDir?: string;
  platform?: NodeJS.Platform;
  /** Optional user/character constraints checked by diffBuildInvariants on every what-if result. */
  constraints?: BuildConstraints;
  /**
   * Evaluate up to 4 enabled active skill groups across weapon sets and attach `multi_ws_summary`.
   * Defaults to auto: enabled automatically when enabled active skills span multiple weapon sets.
   */
  evaluateAllActiveSkills?: boolean;
}

function parseProjectedItemText(slot: string, text: string): PobItemSlot {
  const lines = text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  let rarity = "rare";
  const runes: string[] = [];
  const titleLines: string[] = [];
  let implicitsCount = -1;
  let implicitsLineIdx = -1;
  let seenMeta = false;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!;
    if (/^Item Class:/i.test(line)) continue;
    if (/^Rarity:/i.test(line)) {
      rarity = line.replace(/^Rarity:\s*/i, "").trim().toLowerCase() || "rare";
      continue;
    }
    if (/^Rune:/i.test(line)) {
      const r = line.replace(/^Rune:\s*/i, "").trim();
      if (r) runes.push(r);
      seenMeta = true;
      continue;
    }
    if (/^(?:Item Level|Quality|Sockets|Armour|Evasion|Energy Shield|Block|Ward|Physical Damage|Elemental Damage|Critical|Attacks per Second|LevelReq|Requirements|Str|Dex|Int):/i.test(line)) {
      seenMeta = true;
      continue;
    }
    if (/^Implicits:/i.test(line)) {
      implicitsCount = Number(line.replace(/^Implicits:\s*/i, "").trim());
      if (!Number.isFinite(implicitsCount) || implicitsCount < 0) implicitsCount = 0;
      implicitsLineIdx = i;
      seenMeta = true;
      continue;
    }
    if (!seenMeta && titleLines.length < 2) titleLines.push(line);
  }
  const name = titleLines[0] ?? slot;
  const base = titleLines[1] ?? titleLines[0] ?? "";
  const modLines = implicitsLineIdx >= 0 ? lines.slice(implicitsLineIdx + 1) : [];
  const implicits = implicitsCount > 0 ? modLines.slice(0, implicitsCount) : [];
  const explicits = implicitsCount >= 0 ? modLines.slice(Math.max(0, implicitsCount)) : [];
  return { slot, name, base, rarity, raw: text, runes, implicits, explicits, isSwap: false };
}

function projectChangesForInvariants(preBuild: ParsedPobBuild, changes: WhatIfChange[]): ParsedPobBuild {
  const next: ParsedPobBuild = {
    ...preBuild,
    config: { ...preBuild.config },
    items: preBuild.items.map((i) => ({
      ...i,
      runes: i.runes ? [...i.runes] : undefined,
      implicits: i.implicits ? [...i.implicits] : undefined,
      explicits: i.explicits ? [...i.explicits] : undefined,
    })),
    skillGroups: preBuild.skillGroups.map((g) => ({
      ...g,
      weaponSets: g.weaponSets ? [...g.weaponSets] : undefined,
      gems: g.gems.map((gm) => ({ ...gm })),
    })),
    passiveNodeIds: [...preBuild.passiveNodeIds],
    weaponSet1NodeIds: preBuild.weaponSet1NodeIds ? [...preBuild.weaponSet1NodeIds] : undefined,
    weaponSet2NodeIds: preBuild.weaponSet2NodeIds ? [...preBuild.weaponSet2NodeIds] : undefined,
    weaponSet3NodeIds: preBuild.weaponSet3NodeIds ? [...preBuild.weaponSet3NodeIds] : undefined,
    jewels: preBuild.jewels
      ? preBuild.jewels.map((j) => ({
          ...j,
          implicits: [...j.implicits],
          explicits: [...j.explicits],
        }))
      : undefined,
  };

  const matchGroup = (groupRef?: string | number) => {
    if (groupRef === undefined) return next.skillGroups;
    if (typeof groupRef === "number") {
      const g = next.skillGroups[groupRef - 1];
      return g ? [g] : [];
    }
    const lower = groupRef.trim().toLowerCase();
    return next.skillGroups.filter((g) => g.label.trim().toLowerCase() === lower);
  };

  const gemMatches = (a: string, b: string) =>
    a.trim().replace(/\s+support$/i, "").toLowerCase() === b.trim().replace(/\s+support$/i, "").toLowerCase();

  for (const ch of changes) {
    switch (ch.type) {
      case "equip_item": {
        const text = ch.item_text?.trim() || (ch.trade_item ? tradeItemText(ch.trade_item) : "");
        if (!text) break;
        const parsedItem = parseProjectedItemText(ch.slot, text);
        const idx = next.items.findIndex((i) => i.slot.trim().toLowerCase() === ch.slot.trim().toLowerCase());
        if (idx >= 0) {
          parsedItem.isSwap = next.items[idx]!.isSwap;
          next.items[idx] = parsedItem;
        } else {
          next.items.push(parsedItem);
        }
        break;
      }
      case "socket_jewel": {
        const text = ch.item_text?.trim() || (ch.trade_item ? tradeItemText(ch.trade_item) : "");
        if (!text) break;
        const parsedItem = parseProjectedItemText(`Jewel ${ch.node_id}`, text);
        const jewelEntry = {
          nodeId: ch.node_id,
          itemId: `projected-${ch.node_id}`,
          name: parsedItem.name,
          base: parsedItem.base,
          rarity: parsedItem.rarity,
          ilvl: 0,
          corrupted: /\bcorrupted\b/i.test(text),
          implicits: parsedItem.implicits ?? [],
          explicits: parsedItem.explicits ?? [],
          raw: text,
        };
        const jewels = next.jewels ?? [];
        const jIdx = jewels.findIndex((j) => j.nodeId === ch.node_id);
        if (jIdx >= 0) {
          jewels[jIdx] = jewelEntry;
        } else {
          jewels.push(jewelEntry);
        }
        next.jewels = jewels;
        break;
      }
      case "gem": {
        const groups = matchGroup(ch.group);
        if (ch.action === "remove" && ch.gem) {
          for (const g of groups) {
            for (const gm of g.gems) {
              if (gemMatches(gm.name, ch.gem)) gm.enabled = false;
            }
          }
        } else if (ch.action === "swap" && ch.gem && ch.with) {
          for (const g of groups) {
            for (const gm of g.gems) {
              if (gemMatches(gm.name, ch.gem)) gm.name = ch.with;
            }
          }
        } else if (ch.action === "set" && ch.gem) {
          for (const g of groups) {
            for (const gm of g.gems) {
              if (gemMatches(gm.name, ch.gem)) {
                if (typeof ch.enabled === "boolean") gm.enabled = ch.enabled;
                if (typeof ch.level === "number") gm.level = ch.level;
                if (typeof ch.quality === "number") gm.quality = ch.quality;
              }
            }
          }
        } else if (ch.action === "add") {
          const name = ch.with ?? ch.gem;
          if (name && groups.length > 0) {
            groups[0]!.gems.push({
              name,
              level: ch.level ?? 20,
              quality: ch.quality ?? 0,
              enabled: ch.enabled ?? true,
              isSupport: /\bsupport\b/i.test(name),
            });
          }
        }
        break;
      }
      case "config":
        next.config[ch.key] = ch.value;
        break;
      case "allocate": {
        const numeric = ch.nodes.filter((n): n is number => typeof n === "number" && Number.isInteger(n));
        for (const id of numeric) {
          if (!next.passiveNodeIds.includes(id)) next.passiveNodeIds.push(id);
        }
        break;
      }
      case "unallocate": {
        const removeSet = new Set(ch.nodes.filter((n): n is number => typeof n === "number" && Number.isInteger(n)));
        if (removeSet.size > 0) {
          next.passiveNodeIds = next.passiveNodeIds.filter((id) => !removeSet.has(id));
          if (next.weaponSet1NodeIds) next.weaponSet1NodeIds = next.weaponSet1NodeIds.filter((id) => !removeSet.has(id));
          if (next.weaponSet2NodeIds) next.weaponSet2NodeIds = next.weaponSet2NodeIds.filter((id) => !removeSet.has(id));
          if (next.weaponSet3NodeIds) next.weaponSet3NodeIds = next.weaponSet3NodeIds.filter((id) => !removeSet.has(id));
        }
        break;
      }
      default:
        break;
    }
  }
  return next;
}

/** Full what-if: import any build input, run the changes in PoB, and shape the report. Throws NoEngineError with no engine. */
export async function runWhatIf(input: string, changes: WhatIfChange[], opts: RunWhatIfOptions = {}) {
  if (opts.activeWeaponSet !== undefined) {
    if (
      typeof opts.activeWeaponSet !== "number" ||
      !Number.isInteger(opts.activeWeaponSet) ||
      (opts.activeWeaponSet !== 1 && opts.activeWeaponSet !== 2 && opts.activeWeaponSet !== 3)
    ) {
      throw new Error("active_weapon_set must be 1 (Weapon Set 1), 2 (Weapon Set 2), or 3 (Weapon Set 3)");
    }
  }
  let normalizedMainSkill: string | number | undefined;
  if (opts.mainSkill !== undefined) {
    if (typeof opts.mainSkill === "number") {
      if (!Number.isInteger(opts.mainSkill) || opts.mainSkill < 1) {
        throw new Error("main_skill must be a 1-based socket group integer or non-empty skill name string");
      }
      normalizedMainSkill = opts.mainSkill;
    } else if (typeof opts.mainSkill === "string") {
      const trimmed = opts.mainSkill.trim();
      if (!trimmed) {
        throw new Error("main_skill must be a 1-based socket group integer or non-empty skill name string");
      }
      normalizedMainSkill = trimmed;
    } else {
      throw new Error("main_skill must be a 1-based socket group integer or non-empty skill name string");
    }
  }
  const wantExportCode = opts.exportCode === true;
  const hasSaveAs = opts.saveAs !== undefined;
  if (hasSaveAs) {
    if (opts.allowLocalFiles === false) {
      throw new Error(
        "Local file access (`save_as`) is disabled in HTTP mode. Pass `export_code: true` instead, or start the server with --allow-local-files.",
      );
    }
    validateLocalPobSaveName(opts.saveAs!);
  }
  const hasGemAddOrSwap = changes.some((c) => c.type === "gem" && (c.action === "add" || c.action === "swap"));
  const exportXml = wantExportCode || hasSaveAs;
  const requestXml = exportXml || hasGemAddOrSwap;
  const engineChanges = toEngineChanges(changes);
  if ((opts.compare?.length ?? 0) > MAX_COMPARE) throw new Error(`compare: at most ${MAX_COMPARE} items per call`);
  const compare = opts.compare?.map((c, i) => {
    if (!c.slot) throw new Error(`compare ${i + 1}: slot required (e.g. "Weapon 1", "Ring 1")`);
    return { slot: c.slot, text: itemText(c, `compare ${i + 1}`) };
  });
  // Default skipSkillDps: true (avoids ~18x OnFrame passes per call); opt in via includeSkillDps/skillDps when per-group breakdown is requested.
  const skipSkillDps = !(opts.includeSkillDps ?? opts.skillDps ?? false);
  const build = await importBuild(input, opts);
  const hasClassIds = !build.generated || /<Spec\b[^>]*\bclassId="\d+"/i.test(build.xml);
  if (!hasClassIds) {
    throw new Error("This build came from poe.ninja character JSON, which has no PoB class ids, so Path of Building cannot calculate it. Use the poe.ninja \"Export to PoB\" code (or any PoB code/pobb.in link) for what-if calculations.");
  }
  const character = characterFromXml(build.xml, build.source);
  const raw = await runOp<RawWhatIf>(
    "whatif",
    build.xml,
    {
      changes: engineChanges,
      compare,
      skipSkillDps,
      ...(opts.activeWeaponSet !== undefined ? { activeWeaponSet: opts.activeWeaponSet } : {}),
      ...(normalizedMainSkill !== undefined ? { mainSkill: normalizedMainSkill } : {}),
      ...(requestXml ? { exportXml: true } : {}),
    },
    { env: opts.env, fetchImpl: opts.fetchImpl },
  );
  // Lua encodes an empty skill list as {}.
  if (skipSkillDps) raw.before.skills = raw.after.skills = [];
  let exportedCode: string | undefined;
  let savedPath: string | undefined;
  if (exportXml) {
    if (typeof raw.xml !== "string" || !raw.xml.trim()) {
      throw new EngineError(
        "protocol",
        "PoB engine did not return exported build XML (`xml`); update the configured PoB HTTP engine or use a local LuaJIT engine.",
      );
    }
    if (wantExportCode) {
      exportedCode = encodeXmlToPobCode(raw.xml);
    }
    if (hasSaveAs) {
      const saved = saveLocalPobBuild(opts.saveAs!, raw.xml, {
        env: opts.env as NodeJS.ProcessEnv | undefined,
        homeDir: opts.homeDir,
        platform: opts.platform,
      });
      savedPath = saved.path;
    }
  }
  const report: ReturnType<typeof buildWhatIfReport> & { compare?: ReturnType<typeof compareReport> } = buildWhatIfReport(raw, character, changes);
  if (compare && raw.compared) report.compare = compareReport(raw.after.stats, compare.map((c) => ({ slot: c.slot, name: c.text.split("\n")[1] ?? "" })), raw.compared);
  const charges = (["Power", "Frenzy", "Endurance"] as const).filter((c) => {
    const key = `use${c}Charges`;
    const override = engineChanges.find((e) => e.kind === "config" && e.key === key);
    return override ? "value" in override && override.value === true : new RegExp(`name="${key}" boolean="true"`).test(build.xml);
  });
  if (charges.length) report.warnings.push(`DPS assumes ${charges.join("/")} charges are always up. Skills that consume charges can show several times their sustained DPS; rerun with a config change use${charges[0]}Charges=false to see the floor.`);
  if (build.generated) {
    report.warnings.push("Built from poe.ninja character JSON (synthesized PoB XML without PoB config or gem variant IDs); treat absolute numbers as approximate.");
  }
  // A baseline far from the numbers saved in the export means the engine's PoB version or tree differs from the exporter's.
  // Skip this check when active_weapon_set or main_skill switched evaluation away from the export's saved baseline.
  const switchedWeaponSet =
    opts.activeWeaponSet !== undefined &&
    (raw.active_weapon_set ?? opts.activeWeaponSet) !== (parsePobBuild(build.xml).activeWeaponSet ?? 1);
  const switchedMainSkill =
    normalizedMainSkill !== undefined ||
    (typeof raw.main_skill === "string" &&
      Boolean(character.mainSkill) &&
      raw.main_skill.toLowerCase() !== character.mainSkill!.toLowerCase());
  const saved = character.computed?.stats.CombinedDPS, now = raw.before.stats.CombinedDPS;
  if (!switchedWeaponSet && !switchedMainSkill && saved && now !== undefined && Math.abs(now - saved) / saved > 0.05) report.warnings.push(`Engine baseline DPS (${Math.round(now)}) differs ${Math.round((Math.abs(now - saved) / saved) * 100)}% from the DPS saved in the PoB export (${Math.round(saved)}): the engine's PoB version/tree differs from the exporter's, or config differs. Trust deltas more than absolutes.`);
  const preBuild = parsePobBuild(build.xml);
  const hasRealPostXml = typeof raw.xml === "string" && raw.xml.trim().length > 0;
  const postBuild =
    hasRealPostXml
      ? parsePobBuild(raw.xml!)
      : changes.length > 0
        ? projectChangesForInvariants(preBuild, changes)
        : preBuild;
  const gemMutationWarnings = whatIfGemMutationWarnings(changes, preBuild, raw, hasRealPostXml, postBuild);
  if (gemMutationWarnings.length > 0) {
    report.warnings.push(...gemMutationWarnings);
  }
  const hasSlotCapWarning = report.warnings.some((w) => /skill\s*slots?|9[- ]?(?:group|skill|gem)/i.test(w));
  const hasItemGrantedOrMetaGem = character.skills.some(
    (s) =>
      s.enabled &&
      (/^Item:/i.test((s.source ?? "").trim()) ||
        META_GEM_NAME_RE.test(s.label ?? "") ||
        s.gems.some((g) => g.enabled && !g.support && META_GEM_NAME_RE.test(g.name))),
  );
  if (hasSlotCapWarning && hasItemGrantedOrMetaGem) {
    report.warnings.push(
      'Note: Item-granted skills (source "Item:...") and Tree-granted skills do not consume the 9 base gem skill slots, and meta-gems (e.g. Cast on ..., Invocation, Blasphemy) share one skill group with their socketed triggered skills.',
    );
  }
  const beforeInvariants = extractBuildInvariants(preBuild, raw.before.stats as Record<string, number>);
  const afterInvariants = extractBuildInvariants(postBuild, raw.after.stats as Record<string, number>);
  const invariant_regressions: InvariantRegression[] = diffBuildInvariants(
    beforeInvariants,
    afterInvariants,
    opts.constraints,
  );
  // Multi-weapon-set / multi-skill full-build simulation gate (reuses the single LuaJIT session).
  const multiTargets =
    opts.evaluateAllActiveSkills === false
      ? []
      : selectMultiWsTargets(postBuild, raw, character, opts);
  const declaredWeaponSets = new Set(
    multiTargets
      .map((t) => t.declared_weapon_set)
      .filter((ws): ws is 1 | 2 | 3 => ws === 1 || ws === 2 || ws === 3),
  );
  const shouldRunMultiWs =
    opts.evaluateAllActiveSkills === true
      ? multiTargets.length >= 1
      : opts.evaluateAllActiveSkills === undefined && declaredWeaponSets.size >= 2;
  let multi_ws_summary: MultiWsSkillSummary[] | undefined;
  if (shouldRunMultiWs) {
    multi_ws_summary = [];
    for (const target of multiTargets) {
      if (target.isPrimary) {
        multi_ws_summary.push(
          summarizeMultiWsPair(
            target,
            raw.before.stats as ExtendedStats,
            raw.after.stats as ExtendedStats,
          ),
        );
        continue;
      }
      try {
        const subRaw = await runOp<RawWhatIf>(
          "whatif",
          build.xml,
          {
            changes: engineChanges,
            skipSkillDps: true,
            activeWeaponSet: target.weapon_set,
            mainSkill: target.skillRef,
          },
          { env: opts.env, fetchImpl: opts.fetchImpl },
        );
        const summary = summarizeMultiWsPair(
          target,
          subRaw.before.stats as ExtendedStats,
          subRaw.after.stats as ExtendedStats,
        );
        multi_ws_summary.push(summary);
        if (summary.self_drain_alert) {
          const detail = summary.alerts?.find((m) => /self-drain/i.test(m)) ?? "net sustain turned negative";
          invariant_regressions.push({
            id: "breaks_self_sustain",
            severity: "error",
            category: "sustain",
            message: `[WS${summary.weapon_set} · ${summary.skill}] ${detail}.`,
            fix: `Reduce Life/Mana cost multipliers or add Leech/Regen covering ${summary.skill} on Weapon Set ${summary.weapon_set}.`,
          });
        }
        if (summary.exposure_alert) {
          const detail = summary.alerts?.find((m) => /Exposure/i.test(m)) ?? "uncapped resistance dropped below Exposure threshold";
          invariant_regressions.push({
            id: "breaks_exposure_overcap",
            severity: "error",
            category: "overcap",
            message: `[WS${summary.weapon_set} · ${summary.skill}] ${detail}.`,
            fix: `Restore elemental resistance overcap (+${POE2_EXPOSURE_PENALTY_PCT}% above cap) on Weapon Set ${summary.weapon_set} for ${summary.skill}.`,
          });
        }
      } catch (err) {
        if (err instanceof NoEngineError) throw err;
        const msg = err instanceof Error ? err.message : String(err);
        multi_ws_summary.push({
          skill: target.skill,
          weapon_set: target.weapon_set,
          dps: null,
          ehp: null,
          armour: null,
          worst_exposed_res_pct: null,
          net_life_sustain_per_sec: null,
          net_mana_sustain_per_sec: null,
          self_drain_alert: false,
          self_drain_active: false,
          exposure_alert: false,
          exposure_under_cap: false,
          error: msg.slice(0, 200),
        });
      }
    }
  }
  const invariants_passed = !invariant_regressions.some((r) => r.severity === "error");
  const build_health = verifyPobBuildInvariants(postBuild, raw.after.stats as Record<string, number>);
  return {
    ...report,
    build_health,
    invariants_passed,
    invariant_regressions,
    ...(multi_ws_summary ? { multi_ws_summary } : {}),
    ...(typeof raw.active_weapon_set === "number" ? { active_weapon_set: raw.active_weapon_set } : {}),
    ...(typeof raw.main_socket_group === "number" ? { main_socket_group: raw.main_socket_group } : {}),
    ...(exportedCode !== undefined ? { export_code: exportedCode } : {}),
    ...(savedPath !== undefined ? { saved_path: savedPath } : {}),
    engine: resolveEngine(opts.env).mode,
  };
}

export { NoEngineError };

/** The canonical character with PoB-computed stats from the engine (per-skill DPS included). With no engine the export's saved stats stay and `engine` says so. */
export async function computeCharacter(input: string, opts: ImportOptions & { env?: Record<string, string | undefined> } = {}) {
  const build = await importBuild(input, opts);
  const character = characterFromXml(build.xml, build.source);
  const hasClassIds = !build.generated || /<Spec\b[^>]*\bclassId="\d+"/i.test(build.xml);
  if (!hasClassIds) return { character, engine: "skipped: poe.ninja JSON has no PoB class ids, so it cannot be calculated; use the Export to PoB code" };
  try {
    const r = await runOp<{ stats: CharacterStats; skillDps: SkillDps[] }>("character", build.xml, {}, { env: opts.env, fetchImpl: opts.fetchImpl });
    character.computed = { source: "engine", stats: r.stats, skills: r.skillDps };
    return { character, engine: resolveEngine(opts.env).mode };
  } catch (e) {
    if (e instanceof NoEngineError) return { character, engine: e.message };
    throw e;
  }
}
