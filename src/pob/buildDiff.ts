import { lookupGemScaling } from "../data/gamedb.js";
import {
  parsePobBuild,
  type ParsedPobBuild,
  type PobItemSlot,
  type PobJewelSlot,
  type PobSkillGroup,
} from "./parser.js";
import {
  DEFAULT_WS_REGULAR_BUDGET,
  MANIFOLD_MASTER_BONUS_WS_POINTS,
  MANIFOLD_MASTER_NODE_ID,
  resolveTreePack,
  type BundledTreeNode,
  type BundledTreePack,
} from "./tree.js";

// ---------------------------------------------------------------------------
// Public Types
// ---------------------------------------------------------------------------

export interface BuildDiffOptions {
  /** Optional path override for bundled `tree-1.0.json.gz` / `gamedb-1.0.json.gz`. */
  dataPath?: string;
  /** Skip loading bundled passive tree pack for node names/kinds. */
  skipTreeLookup?: boolean;
  /** Skip loading bundled gamedb for support attribute requirements. */
  skipGameDb?: boolean;
}

export interface DiffNodeInfo {
  id: number;
  name: string;
  kind: BundledTreeNode["k"] | "unknown";
  stats: string[];
}

export interface PassiveAccountingSummary {
  level: number;
  raw_total_nodes: number;
  base_count: number;
  ascendancy_count: number;
  quest_reward_count: number;
  class_start_count: number;
  ws1_count: number;
  ws2_count: number;
  ws3_count: number;
  effective_total: number;
  regular_points_cap: number;
  points_remaining: number;
  has_manifold_master: boolean;
  ws_budget_per_set: number;
  unspent_ws_points: {
    ws1: number;
    ws2: number;
    ws3: number;
  };
}

export interface NodeSetDiff {
  added_ids: number[];
  removed_ids: number[];
  added_notables: DiffNodeInfo[];
  removed_notables: DiffNodeInfo[];
  added_keystones: DiffNodeInfo[];
  removed_keystones: DiffNodeInfo[];
  added_jewel_sockets: DiffNodeInfo[];
  removed_jewel_sockets: DiffNodeInfo[];
  added_ascendancy: DiffNodeInfo[];
  removed_ascendancy: DiffNodeInfo[];
  added_small_count: number;
  removed_small_count: number;
}

export interface SkillGroupSummary {
  key: string;
  label: string;
  active_skill: string | null;
  enabled: boolean;
  source?: string;
  weapon_sets: Array<1 | 2 | 3> | null;
  supports: string[];
}

export interface SkillGroupDiff {
  key: string;
  label: string;
  active_skill: string | null;
  enabled_changed?: { a: boolean; b: boolean };
  weapon_sets_changed?: { a: Array<1 | 2 | 3> | null; b: Array<1 | 2 | 3> | null };
  added_supports: string[];
  removed_supports: string[];
}

export interface DeadSupportEntry {
  skill_group: string;
  support: string;
  str_cost: number;
  dex_cost: number;
  int_cost: number;
}

export interface SupportAttributeBudget {
  str: number;
  dex: number;
  int: number;
  str_count: number;
  dex_count: number;
  int_count: number;
  neutral_count: number;
  unknown_count: number;
  total_enabled_supports: number;
  dead_default_attack_supports: DeadSupportEntry[];
}

export interface GearItemSnapshot {
  name: string;
  base: string;
  rarity: string;
  ilvl: number;
  runes: string[];
}

export interface GearSlotDiff {
  slot: string;
  status: "added" | "removed" | "changed" | "unchanged";
  a: GearItemSnapshot | null;
  b: GearItemSnapshot | null;
  changes: string[];
  added_runes: string[];
  removed_runes: string[];
}

export interface JewelSnapshot {
  name: string;
  base: string;
  rarity: string;
  ilvl: number;
}

export interface JewelSlotDiff {
  nodeId: number;
  socket_name?: string;
  status: "added" | "removed" | "changed" | "unchanged";
  a: JewelSnapshot | null;
  b: JewelSnapshot | null;
  changes: string[];
}

export interface ConfigFlagDiff {
  name: string;
  status: "added" | "removed" | "changed";
  a: string | boolean | number | null;
  b: string | boolean | number | null;
}

export interface PobBuildDiff {
  meta: {
    a: {
      className: string;
      ascendancy: string;
      level: number;
      mainSkill: string | null;
      activeWeaponSet: 1 | 2 | 3;
      treeVersion: string | null;
    };
    b: {
      className: string;
      ascendancy: string;
      level: number;
      mainSkill: string | null;
      activeWeaponSet: 1 | 2 | 3;
      treeVersion: string | null;
    };
    level_delta: number;
    class_changed: boolean;
    ascendancy_changed: boolean;
    main_skill_changed: boolean;
  };
  passives: {
    a: PassiveAccountingSummary;
    b: PassiveAccountingSummary;
    deltas: {
      base_count: number;
      ws1_count: number;
      ws2_count: number;
      ws3_count: number;
      effective_total: number;
      ascendancy_count: number;
    };
    sets: {
      main: NodeSetDiff;
      ws1: NodeSetDiff;
      ws2: NodeSetDiff;
      ws3: NodeSetDiff;
    };
  };
  skills: {
    added_skills: SkillGroupSummary[];
    removed_skills: SkillGroupSummary[];
    changed_groups: SkillGroupDiff[];
    support_attribute_budget: {
      a: SupportAttributeBudget;
      b: SupportAttributeBudget;
      delta: {
        str: number;
        dex: number;
        int: number;
        total_enabled_supports: number;
      };
    };
  };
  gear: {
    slot_diffs: GearSlotDiff[];
    jewel_diffs: JewelSlotDiff[];
    changed_slots_count: number;
    changed_jewels_count: number;
  };
  config: {
    changed: ConfigFlagDiff[];
    unchanged_count: number;
  };
  summary: string[];
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

const DEFAULT_ATTACK_RE =
  /^(?:Default Attack|Bow Shot|Crossbow Shot|Spear Stab|Quarterstaff Strike|Unarmed Strike|Mace Strike|Wand Shot|Staff Strike|Dagger Strike|Flail Strike|Claw Strike|Sword Strike|Axe Strike)$/i;

function coerceBuild(input: string | ParsedPobBuild): ParsedPobBuild {
  return typeof input === "string" ? parsePobBuild(input) : input;
}

function tryLoadTreePack(opts: BuildDiffOptions): BundledTreePack | null {
  if (opts.skipTreeLookup) return null;
  try {
    return resolveTreePack(opts.dataPath ? { dataPath: opts.dataPath } : undefined).raw;
  } catch {
    return null;
  }
}

function uniqueSorted(ids: ReadonlyArray<number> | undefined): number[] {
  if (!ids) return [];
  return [...new Set(ids.filter((n) => Number.isInteger(n) && n > 0))].sort((x, y) => x - y);
}

function isWeaponMasteryNode(node: BundledTreeNode | undefined): boolean {
  return Boolean(node && /^Weapon Mastery:/i.test(node.n));
}

function extractPartitionedTreeSets(build: ParsedPobBuild): {
  all: Set<number>;
  main: Set<number>;
  ws1: Set<number>;
  ws2: Set<number>;
  ws3: Set<number>;
} {
  const ws1 = new Set(uniqueSorted(build.weaponSet1NodeIds));
  const ws2 = new Set(uniqueSorted(build.weaponSet2NodeIds));
  const ws3 = new Set(uniqueSorted(build.weaponSet3NodeIds));
  const all = new Set([...uniqueSorted(build.passiveNodeIds), ...ws1, ...ws2, ...ws3]);
  const main = new Set<number>();
  for (const id of all) {
    if (!ws1.has(id) && !ws2.has(id) && !ws3.has(id)) {
      main.add(id);
    }
  }
  return { all, main, ws1, ws2, ws3 };
}

function computePassiveAccounting(
  build: ParsedPobBuild,
  sets: ReturnType<typeof extractPartitionedTreeSets>,
  pack: BundledTreePack | null,
): PassiveAccountingSummary {
  const classStarts = new Set(pack?.classStartIds ?? []);
  let base_count = 0;
  let ascendancy_count = 0;
  let quest_reward_count = 0;
  let class_start_count = 0;

  for (const id of sets.main) {
    if (classStarts.has(id)) {
      class_start_count++;
      continue;
    }
    const node = pack?.nodes[String(id)];
    if (node?.q === 1) {
      quest_reward_count++;
      continue;
    }
    if (node && (node.k === "ascendancy" || node.as === 1 || Boolean(node.a))) {
      ascendancy_count++;
      continue;
    }
    base_count++;
  }

  const countRegularWs = (wsSet: ReadonlySet<number>): number => {
    let regular = 0;
    for (const id of wsSet) {
      if (isWeaponMasteryNode(pack?.nodes[String(id)])) continue;
      regular++;
    }
    return regular;
  };

  const ws1_count = sets.ws1.size;
  const ws2_count = sets.ws2.size;
  const ws3_count = sets.ws3.size;
  const ws1_regular = countRegularWs(sets.ws1);
  const ws2_regular = countRegularWs(sets.ws2);
  const ws3_regular = countRegularWs(sets.ws3);

  const has_manifold_master = sets.all.has(MANIFOLD_MASTER_NODE_ID);
  const ws_budget_per_set = has_manifold_master
    ? DEFAULT_WS_REGULAR_BUDGET + MANIFOLD_MASTER_BONUS_WS_POINTS
    : DEFAULT_WS_REGULAR_BUDGET;

  const effective_total = base_count + Math.max(ws1_count, ws2_count, ws3_count);
  const regular_points_cap = Math.max(0, build.level - 1) + DEFAULT_WS_REGULAR_BUDGET;
  const points_remaining = regular_points_cap - effective_total;

  return {
    level: build.level,
    raw_total_nodes: sets.all.size,
    base_count,
    ascendancy_count,
    quest_reward_count,
    class_start_count,
    ws1_count,
    ws2_count,
    ws3_count,
    effective_total,
    regular_points_cap,
    points_remaining,
    has_manifold_master,
    ws_budget_per_set,
    unspent_ws_points: {
      ws1: Math.max(0, ws_budget_per_set - ws1_regular),
      ws2: Math.max(0, ws_budget_per_set - ws2_regular),
      ws3: has_manifold_master ? Math.max(0, ws_budget_per_set - ws3_regular) : 0,
    },
  };
}

function toNodeInfo(id: number, pack: BundledTreePack | null): DiffNodeInfo {
  const node = pack?.nodes[String(id)];
  if (!node) return { id, name: `Node #${id}`, kind: "unknown", stats: [] };
  return {
    id,
    name: node.n || `Node #${id}`,
    kind: node.k,
    stats: node.s ? [...node.s] : [],
  };
}

function diffNodeSet(
  setA: ReadonlySet<number>,
  setB: ReadonlySet<number>,
  pack: BundledTreePack | null,
): NodeSetDiff {
  const added_ids = [...setB].filter((id) => !setA.has(id)).sort((x, y) => x - y);
  const removed_ids = [...setA].filter((id) => !setB.has(id)).sort((x, y) => x - y);

  const classify = (ids: number[]) => {
    const notables: DiffNodeInfo[] = [];
    const keystones: DiffNodeInfo[] = [];
    const jewel_sockets: DiffNodeInfo[] = [];
    const ascendancy: DiffNodeInfo[] = [];
    let small_count = 0;

    for (const id of ids) {
      const info = toNodeInfo(id, pack);
      const rawNode = pack?.nodes[String(id)];
      if (info.kind === "keystone") keystones.push(info);
      else if (info.kind === "jewel" || rawNode?.js === 1) jewel_sockets.push(info);
      else if (info.kind === "ascendancy" || rawNode?.as === 1 || Boolean(rawNode?.a)) ascendancy.push(info);
      else if (info.kind === "notable") notables.push(info);
      else small_count++;
    }
    return { notables, keystones, jewel_sockets, ascendancy, small_count };
  };

  const added = classify(added_ids);
  const removed = classify(removed_ids);

  return {
    added_ids,
    removed_ids,
    added_notables: added.notables,
    removed_notables: removed.notables,
    added_keystones: added.keystones,
    removed_keystones: removed.keystones,
    added_jewel_sockets: added.jewel_sockets,
    removed_jewel_sockets: removed.jewel_sockets,
    added_ascendancy: added.ascendancy,
    removed_ascendancy: removed.ascendancy,
    added_small_count: added.small_count,
    removed_small_count: removed.small_count,
  };
}

// ---------------------------------------------------------------------------
// Skill & Support Attribute Budget Diff
// ---------------------------------------------------------------------------

function stripSupportSuffix(name: string): string {
  return name.trim().replace(/\s+support$/i, "").trim();
}

function activeSkillOfGroup(g: PobSkillGroup): string | null {
  return g.gems.find((gm) => !gm.isSupport)?.name ?? null;
}

function skillGroupKey(g: PobSkillGroup): string {
  const active = activeSkillOfGroup(g) ?? g.label;
  const src = (g.source ?? "").trim();
  return `${active.toLowerCase()}|${src.toLowerCase()}`;
}

function summarizeSkillGroup(g: PobSkillGroup): SkillGroupSummary {
  const active = activeSkillOfGroup(g);
  return {
    key: skillGroupKey(g),
    label: g.label || active || "Unnamed Skill",
    active_skill: active,
    enabled: g.enabled,
    ...(g.source ? { source: g.source } : {}),
    weapon_sets: g.weaponSets ? [...g.weaponSets].sort((a, b) => a - b) : null,
    supports: g.gems.filter((gm) => gm.enabled && gm.isSupport).map((gm) => gm.name),
  };
}

function sameNumberArray(a: Array<1 | 2 | 3> | null, b: Array<1 | 2 | 3> | null): boolean {
  if (a === null && b === null) return true;
  if (a === null || b === null) return false;
  if (a.length !== b.length) return false;
  return a.every((v, i) => v === b[i]);
}

function isUnusedDefaultAttackGroup(g: PobSkillGroup, mainSkill: string | null): boolean {
  const active = activeSkillOfGroup(g) ?? g.label;
  const isDefault =
    /^default attack$/i.test((g.source ?? "").trim()) ||
    DEFAULT_ATTACK_RE.test(active.trim());
  if (!isDefault) return false;
  if (mainSkill && active.trim().toLowerCase() === mainSkill.trim().toLowerCase()) {
    return false;
  }
  return true;
}

function lookupSupportAttrCost(
  supportName: string,
  opts: BuildDiffOptions,
): { str: number; dex: number; int: number; found: boolean } {
  if (opts.skipGameDb) return { str: 0, dex: 0, int: 0, found: false };
  try {
    const { gem } = lookupGemScaling(stripSupportSuffix(supportName), opts.dataPath);
    if (!gem) return { str: 0, dex: 0, int: 0, found: false };
    // PoE2 gamedb stores support attribute requirements as 0/50/100 weights where 100 = +5 attribute requirement.
    return {
      str: Math.round(((gem.req.str || 0) / 20) * 10) / 10,
      dex: Math.round(((gem.req.dex || 0) / 20) * 10) / 10,
      int: Math.round(((gem.req.int || 0) / 20) * 10) / 10,
      found: true,
    };
  } catch {
    return { str: 0, dex: 0, int: 0, found: false };
  }
}

function computeSupportAttributeBudget(build: ParsedPobBuild, opts: BuildDiffOptions): SupportAttributeBudget {
  let str = 0;
  let dex = 0;
  let int = 0;
  let str_count = 0;
  let dex_count = 0;
  let int_count = 0;
  let neutral_count = 0;
  let unknown_count = 0;
  let total_enabled_supports = 0;
  const dead_default_attack_supports: DeadSupportEntry[] = [];

  for (const g of build.skillGroups) {
    if (!g.enabled) continue;
    const isDeadGroup = isUnusedDefaultAttackGroup(g, build.mainSkill);
    const groupLabel = g.label || activeSkillOfGroup(g) || "Default Attack";
    for (const gm of g.gems) {
      if (!gm.enabled || !gm.isSupport) continue;
      total_enabled_supports++;
      const cost = lookupSupportAttrCost(gm.name, opts);
      if (!cost.found) {
        unknown_count++;
      } else if (cost.str === 0 && cost.dex === 0 && cost.int === 0) {
        neutral_count++;
      } else {
        str += cost.str;
        dex += cost.dex;
        int += cost.int;
        if (cost.str > 0) str_count++;
        if (cost.dex > 0) dex_count++;
        if (cost.int > 0) int_count++;
      }
      if (isDeadGroup) {
        dead_default_attack_supports.push({
          skill_group: groupLabel,
          support: gm.name,
          str_cost: cost.str,
          dex_cost: cost.dex,
          int_cost: cost.int,
        });
      }
    }
  }

  return {
    str: Math.round(str * 10) / 10,
    dex: Math.round(dex * 10) / 10,
    int: Math.round(int * 10) / 10,
    str_count,
    dex_count,
    int_count,
    neutral_count,
    unknown_count,
    total_enabled_supports,
    dead_default_attack_supports,
  };
}

function diffSkills(a: ParsedPobBuild, b: ParsedPobBuild, opts: BuildDiffOptions): PobBuildDiff["skills"] {
  const mapA = new Map<string, SkillGroupSummary>();
  const mapB = new Map<string, SkillGroupSummary>();

  const insertUnique = (map: Map<string, SkillGroupSummary>, groups: PobSkillGroup[]) => {
    const counts = new Map<string, number>();
    for (const g of groups) {
      const summary = summarizeSkillGroup(g);
      const baseKey = summary.key;
      const n = (counts.get(baseKey) ?? 0) + 1;
      counts.set(baseKey, n);
      const uniqueKey = n === 1 ? baseKey : `${baseKey}#${n}`;
      summary.key = uniqueKey;
      map.set(uniqueKey, summary);
    }
  };
  insertUnique(mapA, a.skillGroups);
  insertUnique(mapB, b.skillGroups);

  const added_skills: SkillGroupSummary[] = [];
  const removed_skills: SkillGroupSummary[] = [];
  const changed_groups: SkillGroupDiff[] = [];

  for (const [key, sb] of mapB) {
    const sa = mapA.get(key);
    if (!sa) {
      added_skills.push(sb);
      continue;
    }
    const supA = new Set(sa.supports.map((s) => s.toLowerCase()));
    const supB = new Set(sb.supports.map((s) => s.toLowerCase()));
    const added_supports = sb.supports.filter((s) => !supA.has(s.toLowerCase()));
    const removed_supports = sa.supports.filter((s) => !supB.has(s.toLowerCase()));
    const enabledDiff = sa.enabled !== sb.enabled;
    const wsDiff = !sameNumberArray(sa.weapon_sets, sb.weapon_sets);
    if (enabledDiff || wsDiff || added_supports.length > 0 || removed_supports.length > 0) {
      changed_groups.push({
        key,
        label: sb.label || sa.label,
        active_skill: sb.active_skill ?? sa.active_skill,
        ...(enabledDiff ? { enabled_changed: { a: sa.enabled, b: sb.enabled } } : {}),
        ...(wsDiff ? { weapon_sets_changed: { a: sa.weapon_sets, b: sb.weapon_sets } } : {}),
        added_supports,
        removed_supports,
      });
    }
  }
  for (const [key, sa] of mapA) {
    if (!mapB.has(key)) removed_skills.push(sa);
  }

  const budgetA = computeSupportAttributeBudget(a, opts);
  const budgetB = computeSupportAttributeBudget(b, opts);

  return {
    added_skills,
    removed_skills,
    changed_groups,
    support_attribute_budget: {
      a: budgetA,
      b: budgetB,
      delta: {
        str: Math.round((budgetB.str - budgetA.str) * 10) / 10,
        dex: Math.round((budgetB.dex - budgetA.dex) * 10) / 10,
        int: Math.round((budgetB.int - budgetA.int) * 10) / 10,
        total_enabled_supports: budgetB.total_enabled_supports - budgetA.total_enabled_supports,
      },
    },
  };
}

// ---------------------------------------------------------------------------
// Gear & Jewel Diff
// ---------------------------------------------------------------------------

function snapshotItem(item: PobItemSlot): GearItemSnapshot {
  return {
    name: item.name,
    base: item.base,
    rarity: item.rarity,
    ilvl: item.ilvl ?? 0,
    runes: [...(item.runes ?? [])],
  };
}

function diffMultiset(a: string[], b: string[]): { added: string[]; removed: string[] } {
  const pool = new Map<string, number>();
  for (const x of a) {
    const k = x.toLowerCase();
    pool.set(k, (pool.get(k) ?? 0) + 1);
  }
  const added: string[] = [];
  for (const x of b) {
    const k = x.toLowerCase();
    const cur = pool.get(k) ?? 0;
    if (cur > 0) pool.set(k, cur - 1);
    else added.push(x);
  }
  const poolB = new Map<string, number>();
  for (const x of b) {
    const k = x.toLowerCase();
    poolB.set(k, (poolB.get(k) ?? 0) + 1);
  }
  const removed: string[] = [];
  for (const x of a) {
    const k = x.toLowerCase();
    const cur = poolB.get(k) ?? 0;
    if (cur > 0) poolB.set(k, cur - 1);
    else removed.push(x);
  }
  return { added, removed };
}

function diffGear(a: ParsedPobBuild, b: ParsedPobBuild, pack: BundledTreePack | null): PobBuildDiff["gear"] {
  const itemA = new Map<string, PobItemSlot>();
  const itemB = new Map<string, PobItemSlot>();
  for (const it of a.items) itemA.set(it.slot, it);
  for (const it of b.items) itemB.set(it.slot, it);

  const allSlots = [...new Set([...itemA.keys(), ...itemB.keys()])].sort((x, y) => x.localeCompare(y));
  const slot_diffs: GearSlotDiff[] = [];
  let changed_slots_count = 0;

  for (const slot of allSlots) {
    const ia = itemA.get(slot);
    const ib = itemB.get(slot);
    if (!ia && ib) {
      changed_slots_count++;
      slot_diffs.push({
        slot,
        status: "added",
        a: null,
        b: snapshotItem(ib),
        changes: [`Equipped ${ib.name} (${ib.base})`],
        added_runes: [...(ib.runes ?? [])],
        removed_runes: [],
      });
      continue;
    }
    if (ia && !ib) {
      changed_slots_count++;
      slot_diffs.push({
        slot,
        status: "removed",
        a: snapshotItem(ia),
        b: null,
        changes: [`Unequipped ${ia.name} (${ia.base})`],
        added_runes: [],
        removed_runes: [...(ia.runes ?? [])],
      });
      continue;
    }
    if (!ia || !ib) continue;

    const sa = snapshotItem(ia);
    const sb = snapshotItem(ib);
    const changes: string[] = [];
    if (sa.name !== sb.name) changes.push(`name: ${sa.name} -> ${sb.name}`);
    if (sa.base !== sb.base) changes.push(`base: ${sa.base} -> ${sb.base}`);
    if (sa.rarity !== sb.rarity) changes.push(`rarity: ${sa.rarity} -> ${sb.rarity}`);
    if (sa.ilvl !== sb.ilvl) changes.push(`ilvl: ${sa.ilvl} -> ${sb.ilvl}`);
    const runeDiff = diffMultiset(sa.runes, sb.runes);
    if (runeDiff.added.length > 0 || runeDiff.removed.length > 0) {
      changes.push(`runes: [${sa.runes.join(", ")}] -> [${sb.runes.join(", ")}]`);
    }
    const status = changes.length > 0 ? "changed" : "unchanged";
    if (status === "changed") changed_slots_count++;
    slot_diffs.push({
      slot,
      status,
      a: sa,
      b: sb,
      changes,
      added_runes: runeDiff.added,
      removed_runes: runeDiff.removed,
    });
  }

  const jewA = new Map<number, PobJewelSlot>();
  const jewB = new Map<number, PobJewelSlot>();
  for (const j of a.jewels ?? []) jewA.set(j.nodeId, j);
  for (const j of b.jewels ?? []) jewB.set(j.nodeId, j);

  const allNodes = [...new Set([...jewA.keys(), ...jewB.keys()])].sort((x, y) => x - y);
  const jewel_diffs: JewelSlotDiff[] = [];
  let changed_jewels_count = 0;

  for (const nodeId of allNodes) {
    const ja = jewA.get(nodeId);
    const jb = jewB.get(nodeId);
    const socketName = pack?.nodes[String(nodeId)]?.n;
    const snap = (j: PobJewelSlot): JewelSnapshot => ({
      name: j.name,
      base: j.base,
      rarity: j.rarity,
      ilvl: j.ilvl,
    });
    if (!ja && jb) {
      changed_jewels_count++;
      jewel_diffs.push({
        nodeId,
        ...(socketName ? { socket_name: socketName } : {}),
        status: "added",
        a: null,
        b: snap(jb),
        changes: [`Socketed ${jb.name} (${jb.base})`],
      });
    } else if (ja && !jb) {
      changed_jewels_count++;
      jewel_diffs.push({
        nodeId,
        ...(socketName ? { socket_name: socketName } : {}),
        status: "removed",
        a: snap(ja),
        b: null,
        changes: [`Unsocketed ${ja.name} (${ja.base})`],
      });
    } else if (ja && jb) {
      const changes: string[] = [];
      if (ja.name !== jb.name) changes.push(`name: ${ja.name} -> ${jb.name}`);
      if (ja.base !== jb.base) changes.push(`base: ${ja.base} -> ${jb.base}`);
      if (ja.rarity !== jb.rarity) changes.push(`rarity: ${ja.rarity} -> ${jb.rarity}`);
      if (ja.ilvl !== jb.ilvl) changes.push(`ilvl: ${ja.ilvl} -> ${jb.ilvl}`);
      const status = changes.length > 0 ? "changed" : "unchanged";
      if (status === "changed") changed_jewels_count++;
      jewel_diffs.push({
        nodeId,
        ...(socketName ? { socket_name: socketName } : {}),
        status,
        a: snap(ja),
        b: snap(jb),
        changes,
      });
    }
  }

  return { slot_diffs, jewel_diffs, changed_slots_count, changed_jewels_count };
}

// ---------------------------------------------------------------------------
// Config Diff
// ---------------------------------------------------------------------------

function diffConfig(a: ParsedPobBuild, b: ParsedPobBuild): PobBuildDiff["config"] {
  const keys = [...new Set([...Object.keys(a.config), ...Object.keys(b.config)])].sort((x, y) => x.localeCompare(y));
  const changed: ConfigFlagDiff[] = [];
  let unchanged_count = 0;

  for (const name of keys) {
    const hasA = Object.prototype.hasOwnProperty.call(a.config, name);
    const hasB = Object.prototype.hasOwnProperty.call(b.config, name);
    const va = hasA ? a.config[name]! : null;
    const vb = hasB ? b.config[name]! : null;
    if (!hasA && hasB) {
      changed.push({ name, status: "added", a: null, b: vb });
    } else if (hasA && !hasB) {
      changed.push({ name, status: "removed", a: va, b: null });
    } else if (va !== vb) {
      changed.push({ name, status: "changed", a: va, b: vb });
    } else {
      unchanged_count++;
    }
  }
  return { changed, unchanged_count };
}

// ---------------------------------------------------------------------------
// Public API
// ---------------------------------------------------------------------------

/**
 * Produces a structured diff between two PoB2 builds (raw XML, PoB2 export code,
 * or pre-parsed `ParsedPobBuild` objects):
 * - Exact passive point accounting (`base + max(ws1, ws2, ws3)`) and per-set node diffs
 * - Skill group, support gem, weapon-set assignment, and Str/Dex/Int attribute budget diffs
 * - Gear slot, rune, and socketed jewel diffs
 * - Config flag diffs
 */
export function diffPobBuilds(
  buildA: string | ParsedPobBuild,
  buildB: string | ParsedPobBuild,
  opts: BuildDiffOptions = {},
): PobBuildDiff {
  const a = coerceBuild(buildA);
  const b = coerceBuild(buildB);
  const pack = tryLoadTreePack(opts);

  const setsA = extractPartitionedTreeSets(a);
  const setsB = extractPartitionedTreeSets(b);
  const passivesA = computePassiveAccounting(a, setsA, pack);
  const passivesB = computePassiveAccounting(b, setsB, pack);

  const nodeSets = {
    main: diffNodeSet(setsA.main, setsB.main, pack),
    ws1: diffNodeSet(setsA.ws1, setsB.ws1, pack),
    ws2: diffNodeSet(setsA.ws2, setsB.ws2, pack),
    ws3: diffNodeSet(setsA.ws3, setsB.ws3, pack),
  };

  const skills = diffSkills(a, b, opts);
  const gear = diffGear(a, b, pack);
  const config = diffConfig(a, b);

  const summary: string[] = [];
  if (a.level !== b.level) summary.push(`Level ${a.level} -> ${b.level}`);
  const effDelta = passivesB.effective_total - passivesA.effective_total;
  if (effDelta !== 0 || nodeSets.main.added_ids.length > 0 || nodeSets.main.removed_ids.length > 0) {
    summary.push(
      `Passives: ${passivesA.effective_total} -> ${passivesB.effective_total} effective (${effDelta >= 0 ? `+${effDelta}` : effDelta}); base ${passivesA.base_count}->${passivesB.base_count}, ws1 ${passivesA.ws1_count}->${passivesB.ws1_count}, ws2 ${passivesA.ws2_count}->${passivesB.ws2_count}, ws3 ${passivesA.ws3_count}->${passivesB.ws3_count}`,
    );
  }
  if (skills.added_skills.length > 0 || skills.removed_skills.length > 0 || skills.changed_groups.length > 0) {
    summary.push(
      `Skills: +${skills.added_skills.length} / -${skills.removed_skills.length} groups, ${skills.changed_groups.length} modified group(s)`,
    );
  }
  const deadB = skills.support_attribute_budget.b.dead_default_attack_supports;
  if (deadB.length > 0) {
    summary.push(
      `Dead supports on unused default attack in Build B: ${deadB.map((d) => d.support).join(", ")}`,
    );
  }
  if (gear.changed_slots_count > 0 || gear.changed_jewels_count > 0) {
    summary.push(`Gear: ${gear.changed_slots_count} slot(s) changed, ${gear.changed_jewels_count} jewel socket(s) changed`);
  }
  if (config.changed.length > 0) {
    summary.push(`Config: ${config.changed.length} flag(s) changed`);
  }

  return {
    meta: {
      a: {
        className: a.className,
        ascendancy: a.ascendancy,
        level: a.level,
        mainSkill: a.mainSkill,
        activeWeaponSet: a.activeWeaponSet ?? 1,
        treeVersion: a.treeVersion ?? null,
      },
      b: {
        className: b.className,
        ascendancy: b.ascendancy,
        level: b.level,
        mainSkill: b.mainSkill,
        activeWeaponSet: b.activeWeaponSet ?? 1,
        treeVersion: b.treeVersion ?? null,
      },
      level_delta: b.level - a.level,
      class_changed: a.className !== b.className,
      ascendancy_changed: a.ascendancy !== b.ascendancy,
      main_skill_changed: a.mainSkill !== b.mainSkill,
    },
    passives: {
      a: passivesA,
      b: passivesB,
      deltas: {
        base_count: passivesB.base_count - passivesA.base_count,
        ws1_count: passivesB.ws1_count - passivesA.ws1_count,
        ws2_count: passivesB.ws2_count - passivesA.ws2_count,
        ws3_count: passivesB.ws3_count - passivesA.ws3_count,
        effective_total: effDelta,
        ascendancy_count: passivesB.ascendancy_count - passivesA.ascendancy_count,
      },
      sets: nodeSets,
    },
    skills,
    gear,
    config,
    summary,
  };
}
