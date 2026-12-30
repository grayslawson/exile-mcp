import { existsSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { gunzipSync } from "node:zlib";
import { resolveDataPath } from "../paths.js";
import { getUserDataDir } from "../data/pools.js";
import { lruGet, lruSet } from "../net/httpLimits.js";
import { list, pctChange as pct, runOp } from "./engine.js";
import {
  decodePobCodeToXml,
  escapeQuotedGtInXmlTags,
  findAllXmlElements,
  findXmlElement,
  getXmlAttr,
  parsePobBuild,
  parsePobXml,
  stripXmlCommentsAndNotes,
  type ParsedPobBuild,
  type PobJewelSlot,
} from "./parser.js";

export interface BundledTreeNode {
  n: string;
  k: "notable" | "keystone" | "jewel" | "ascendancy" | "small";
  a?: string;
  nb?: 1;
  as?: 1;
  fa?: 1;
  mc?: 1;
  mv?: 1;
  js?: 1;
  /** Quest-reward passive (free, not on the drawn graph). */
  q?: 1;
  s?: string[];
  o?: Record<string, { n: string; a?: string; s?: string[] }>;
  v?: Array<{ eid?: number; n: string; s?: string[] }>;
}

export interface BundledTreePack {
  version: "1_0";
  sourceVersion?: string;
  fetchedAt?: string;
  /** Provenance: PoB tree version, pinned repoe commit for quest nodes, generation date. */
  source?: { pob: string; quest_nodes?: { url: string; commit: string; file: string }; generated: string };
  nodeCount: number;
  classes: Record<string, { integerId: number; ascendancies: string[] }>;
  classStartIds?: number[];
  nodes: Record<string, BundledTreeNode>;
  smallNodeIds: number[];
  adj?: Record<string, number[]>;
}

export interface DecodedTreeNode {
  id: number;
  name: string;
  stats: string[];
  ascendancy_name?: string;
  switched_for?: string;
  is_free?: boolean;
}

export interface DecodedJewelSocket {
  node_id: number;
  socket_name: string;
  allocated: boolean;
  occupied: boolean;
  jewel?: {
    item_id: string;
    name: string;
    base: string;
    rarity: string;
    ilvl: number;
    corrupted: boolean;
    mods: string[];
  };
}

export interface PobTreeAnalysis {
  tree_version_bundled: "1_0";
  pob_tree_version: string | null;
  class_name: string;
  ascendancy: string;
  total_nodes_allocated: number;
  regular_points_spent: number;
  ascendancy_points_spent: number;
  small_passives_count: number;
  keystones: DecodedTreeNode[];
  notables: DecodedTreeNode[];
  ascendancy_notables: DecodedTreeNode[];
  ascendancy_small_count: number;
  /** Allocated free quest-reward passives (not counted as small passives or points). */
  quest_rewards: DecodedTreeNode[];
  jewel_sockets: DecodedJewelSocket[];
  empty_jewel_sockets: number;
  unknown_node_ids: number[];
  /** Passive tree legality audit (disjointness, Global-only connectivity, WS bridges, keystones/sockets in WS, WS budgets). */
  legality: TreeLegalityReport;
  /** Σ folded numeric passive stat summary across all allocated passive nodes, grouped by family. */
  stat_summary: PassiveStatSummary;
  warnings: string[];
}

export const MANIFOLD_MASTER_NODE_ID = 50042;
export const DEFAULT_WS_REGULAR_BUDGET = 24;
export const MANIFOLD_MASTER_BONUS_WS_POINTS = 6;
export const MANIFOLD_MASTER_FREE_MASTERY_PER_SET = 1;

export type TreeLegalitySetName = "global" | "ws1" | "ws2" | "ws3";

export interface TreeLegalityViolation {
  code:
    | "ws_overlap"
    | "global_ws_overlap"
    | "ws_bridge"
    | "global_disconnected"
    | "ws_disconnected"
    | "keystone_in_weapon_set"
    | "jewel_socket_in_weapon_set"
    | "ws_budget_exceeded"
    | "ws_weapon_mastery_exceeded"
    | "ws3_without_manifold_master";
  severity: "error" | "warning";
  node_ids: number[];
  sets?: TreeLegalitySetName[];
  message: string;
}

export interface WeaponSetBudgetStatus {
  set: 1 | 2 | 3;
  total_nodes: number;
  regular_nodes: number;
  regular_budget: number;
  weapon_mastery_nodes: number;
  weapon_mastery_budget: number;
  max_total_nodes: number;
  within_budget: boolean;
}

export interface TreeLegalityInput {
  /** Full allocated node list (PoB2 `<Spec nodes="...">`). Used when `globalNodeIds` is omitted. */
  passiveNodeIds?: number[];
  /** Explicit Global-only node IDs. When provided, pairwise disjointness is also checked against WS1/WS2/WS3. */
  globalNodeIds?: number[];
  weaponSet1NodeIds?: number[];
  weaponSet2NodeIds?: number[];
  weaponSet3NodeIds?: number[];
  className?: string;
  ascendancy?: string;
  dataPath?: string;
}

export interface TreeLegalityReport {
  legal: boolean;
  has_manifold_master: boolean;
  class_start_node_ids: number[];
  global_count: number;
  ws1_count: number;
  ws2_count: number;
  ws3_count: number;
  overlaps: {
    global_ws1: number[];
    global_ws2: number[];
    global_ws3: number[];
    ws1_ws2: number[];
    ws1_ws3: number[];
    ws2_ws3: number[];
  };
  global_disconnected_node_ids: number[];
  ws_bridge_node_ids: number[];
  ws_disconnected_node_ids: {
    ws1: number[];
    ws2: number[];
    ws3: number[];
  };
  illegal_weapon_set_nodes: Array<{
    node_id: number;
    name: string;
    set: 1 | 2 | 3;
    reason: "keystone" | "jewel_socket";
  }>;
  weapon_set_budgets: {
    ws1: WeaponSetBudgetStatus;
    ws2: WeaponSetBudgetStatus;
    ws3: WeaponSetBudgetStatus;
  };
  violations: TreeLegalityViolation[];
}

function isWeaponMasteryNode(node: BundledTreeNode | undefined): boolean {
  return Boolean(node && /^Weapon Mastery:/i.test(node.n));
}

function toPositiveIntSet(ids: ReadonlyArray<number> | undefined): Set<number> {
  const out = new Set<number>();
  if (!ids) return out;
  for (const id of ids) {
    if (Number.isInteger(id) && id > 0) out.add(id);
  }
  return out;
}

function setIntersectionSorted(a: ReadonlySet<number>, b: ReadonlySet<number>): number[] {
  const out: number[] = [];
  for (const id of a) {
    if (b.has(id)) out.push(id);
  }
  return out.sort((x, y) => x - y);
}

/**
 * Validates PoE2 1.0 passive tree legality against the bundled tree graph:
 * - Strict pairwise disjointness across WS1, WS2, WS3 (and Global when `globalNodeIds` is provided)
 * - Global-only connectivity from class start (detects Weapon Set nodes acting as illegal bridges)
 * - Per-Weapon-Set connectivity (`Global + WS_i`)
 * - No Keystones or Jewel Sockets allocated in any Weapon Set
 * - Exact Weapon Set point budget accounting for `Manifold Master` (`50042`: 30 regular + 1 free Weapon Mastery per set vs 24 default)
 */
export function validateTreeLegality(
  buildOrInput: ParsedPobBuild | TreeLegalityInput,
  opts: { dataPath?: string } = {},
): TreeLegalityReport {
  const dataPath = opts.dataPath ?? ("dataPath" in buildOrInput ? buildOrInput.dataPath : undefined);
  const { raw: pack } = resolveTreePack({ dataPath });
  const graphAdj = pack.adj ?? {};
  const nodes = pack.nodes ?? {};
  const classStartSet = new Set(pack.classStartIds ?? []);

  const ws1 = toPositiveIntSet(buildOrInput.weaponSet1NodeIds);
  const ws2 = toPositiveIntSet(buildOrInput.weaponSet2NodeIds);
  const ws3 = toPositiveIntSet(buildOrInput.weaponSet3NodeIds);
  const wsUnion = new Set<number>([...ws1, ...ws2, ...ws3]);

  const hasExplicitGlobal = "globalNodeIds" in buildOrInput && Array.isArray(buildOrInput.globalNodeIds);
  const explicitGlobal = hasExplicitGlobal ? toPositiveIntSet(buildOrInput.globalNodeIds) : null;
  const globalSet = explicitGlobal
    ? explicitGlobal
    : new Set<number>([...toPositiveIntSet(buildOrInput.passiveNodeIds)].filter((id) => !wsUnion.has(id)));
  const allAllocated = new Set<number>([...globalSet, ...wsUnion]);

  const violations: TreeLegalityViolation[] = [];
  const labelNode = (id: number): string => nodes[String(id)]?.n?.trim() || `#${id}`;

  // 1. Pairwise disjointness across WS1, WS2, WS3 (and Global when explicitly passed)
  const overlaps = {
    global_ws1: explicitGlobal ? setIntersectionSorted(explicitGlobal, ws1) : [],
    global_ws2: explicitGlobal ? setIntersectionSorted(explicitGlobal, ws2) : [],
    global_ws3: explicitGlobal ? setIntersectionSorted(explicitGlobal, ws3) : [],
    ws1_ws2: setIntersectionSorted(ws1, ws2),
    ws1_ws3: setIntersectionSorted(ws1, ws3),
    ws2_ws3: setIntersectionSorted(ws2, ws3),
  };

  const overlapChecks: Array<{
    ids: number[];
    sets: [TreeLegalitySetName, TreeLegalitySetName];
    label: string;
    code: "ws_overlap" | "global_ws_overlap";
  }> = [
    { ids: overlaps.global_ws1, sets: ["global", "ws1"], label: "Global and Weapon Set 1", code: "global_ws_overlap" },
    { ids: overlaps.global_ws2, sets: ["global", "ws2"], label: "Global and Weapon Set 2", code: "global_ws_overlap" },
    { ids: overlaps.global_ws3, sets: ["global", "ws3"], label: "Global and Weapon Set 3", code: "global_ws_overlap" },
    { ids: overlaps.ws1_ws2, sets: ["ws1", "ws2"], label: "Weapon Set 1 and Weapon Set 2", code: "ws_overlap" },
    { ids: overlaps.ws1_ws3, sets: ["ws1", "ws3"], label: "Weapon Set 1 and Weapon Set 3", code: "ws_overlap" },
    { ids: overlaps.ws2_ws3, sets: ["ws2", "ws3"], label: "Weapon Set 2 and Weapon Set 3", code: "ws_overlap" },
  ];
  for (const check of overlapChecks) {
    if (check.ids.length === 0) continue;
    violations.push({
      code: check.code,
      severity: "error",
      node_ids: check.ids,
      sets: check.sets,
      message: `${check.label} overlap on ${check.ids.length} node(s): ${check.ids.slice(0, 8).map((id) => `${labelNode(id)} (#${id})`).join(", ")}.`,
    });
  }

  // Helper: is this node expected to sit on the passive tree graph? (quest rewards are off-graph)
  const isGraphNode = (id: number): boolean => {
    const node = nodes[String(id)];
    if (node?.q === 1) return false;
    return Boolean(graphAdj[String(id)]);
  };

  const globalGraphNodes = [...globalSet].filter(isGraphNode).sort((a, b) => a - b);

  // Resolve class start root(s) in Global
  let startRoots = globalGraphNodes.filter((id) => classStartSet.has(id));
  if (startRoots.length === 0 && buildOrInput.className) {
    const wantedClass = buildOrInput.className.trim().toUpperCase();
    startRoots = globalGraphNodes.filter((id) => nodes[String(id)]?.n?.trim().toUpperCase() === wantedClass);
  }
  if (startRoots.length === 0 && classStartSet.size === 0 && globalGraphNodes.length > 0) {
    startRoots = [globalGraphNodes[0]!];
  }

  const bfsReach = (allowed: ReadonlySet<number>): { visited: Set<number>; parent: Map<number, number | null> } => {
    const visited = new Set<number>();
    const parent = new Map<number, number | null>();
    const queue: number[] = [];
    for (const r of startRoots) {
      if (!allowed.has(r) || visited.has(r)) continue;
      visited.add(r);
      parent.set(r, null);
      queue.push(r);
    }
    let head = 0;
    while (head < queue.length) {
      const cur = queue[head++]!;
      for (const nbr of graphAdj[String(cur)] ?? []) {
        if (!allowed.has(nbr) || visited.has(nbr)) continue;
        visited.add(nbr);
        parent.set(nbr, cur);
        queue.push(nbr);
      }
    }
    return { visited, parent };
  };

  // 2. Global-only connectivity from class start + Weapon Set bridge detection
  const globalBfs = bfsReach(globalSet);
  const global_disconnected_node_ids = globalGraphNodes.filter((id) => !globalBfs.visited.has(id));
  const bridgeSet = new Set<number>();

  if (global_disconnected_node_ids.length > 0 && wsUnion.size > 0 && startRoots.length > 0) {
    const combinedBfs = bfsReach(allAllocated);
    const bridgedGlobalIds: number[] = [];
    for (const gId of global_disconnected_node_ids) {
      if (!combinedBfs.visited.has(gId)) continue;
      bridgedGlobalIds.push(gId);
      let cursor: number | null = gId;
      while (cursor !== null) {
        if (wsUnion.has(cursor) && !globalSet.has(cursor)) {
          bridgeSet.add(cursor);
        }
        cursor = combinedBfs.parent.get(cursor) ?? null;
      }
    }
    if (bridgeSet.size > 0) {
      const bridgeIds = [...bridgeSet].sort((a, b) => a - b);
      violations.push({
        code: "ws_bridge",
        severity: "error",
        node_ids: bridgeIds,
        sets: ["global"],
        message: `Weapon Set node(s) illegally bridge ${bridgedGlobalIds.length} Global node(s) back to class start: bridge=${bridgeIds.slice(0, 8).map((id) => `${labelNode(id)} (#${id})`).join(", ")}; bridged Global=${bridgedGlobalIds.slice(0, 8).map((id) => `${labelNode(id)} (#${id})`).join(", ")}.`,
      });
    }
    const unbridgedGlobalIds = global_disconnected_node_ids.filter((id) => !combinedBfs.visited.has(id));
    if (unbridgedGlobalIds.length > 0) {
      violations.push({
        code: "global_disconnected",
        severity: "error",
        node_ids: unbridgedGlobalIds,
        sets: ["global"],
        message: `${unbridgedGlobalIds.length} Global passive node(s) are disconnected from class start: ${unbridgedGlobalIds.slice(0, 8).map((id) => `${labelNode(id)} (#${id})`).join(", ")}.`,
      });
    }
  } else if (global_disconnected_node_ids.length > 0) {
    violations.push({
      code: "global_disconnected",
      severity: "error",
      node_ids: global_disconnected_node_ids,
      sets: ["global"],
      message:
        startRoots.length === 0
          ? `No class start node allocated in Global; ${global_disconnected_node_ids.length} Global passive node(s) are disconnected.`
          : `${global_disconnected_node_ids.length} Global passive node(s) are disconnected from class start: ${global_disconnected_node_ids.slice(0, 8).map((id) => `${labelNode(id)} (#${id})`).join(", ")}.`,
    });
  }

  // 3. Per-WS connectivity (Global + WS_i)
  const checkWsConnectivity = (setNum: 1 | 2 | 3, wsSet: ReadonlySet<number>): number[] => {
    const wsGraphNodes = [...wsSet].filter(isGraphNode).sort((a, b) => a - b);
    if (wsGraphNodes.length === 0) return [];
    const allowed = new Set<number>([...globalSet, ...wsSet]);
    const reach = bfsReach(allowed);
    const disconnected = wsGraphNodes.filter((id) => !reach.visited.has(id));
    if (disconnected.length > 0) {
      const setName: TreeLegalitySetName = `ws${setNum}`;
      violations.push({
        code: "ws_disconnected",
        severity: "error",
        node_ids: disconnected,
        sets: [setName],
        message: `Weapon Set ${setNum} has ${disconnected.length} node(s) disconnected from Global + WS${setNum}: ${disconnected.slice(0, 8).map((id) => `${labelNode(id)} (#${id})`).join(", ")}.`,
      });
    }
    return disconnected;
  };

  const ws_disconnected_node_ids = {
    ws1: checkWsConnectivity(1, ws1),
    ws2: checkWsConnectivity(2, ws2),
    ws3: checkWsConnectivity(3, ws3),
  };

  // 4. No Keystones or Jewel Sockets in any Weapon Set
  const illegal_weapon_set_nodes: TreeLegalityReport["illegal_weapon_set_nodes"] = [];
  const wsEntries: ReadonlyArray<[1 | 2 | 3, ReadonlySet<number>]> = [
    [1, ws1],
    [2, ws2],
    [3, ws3],
  ];
  for (const [setNum, wsSet] of wsEntries) {
    for (const id of [...wsSet].sort((a, b) => a - b)) {
      const node = nodes[String(id)];
      if (!node) continue;
      if (node.k === "keystone") {
        const name = node.n || `Node #${id}`;
        illegal_weapon_set_nodes.push({ node_id: id, name, set: setNum, reason: "keystone" });
        violations.push({
          code: "keystone_in_weapon_set",
          severity: "error",
          node_ids: [id],
          sets: [`ws${setNum}`],
          message: `Keystone "${name}" (#${id}) is allocated in Weapon Set ${setNum}; PoE2 requires Keystones to use Global passive points.`,
        });
      } else if (node.k === "jewel" || node.js === 1) {
        const name = node.n || "Jewel Socket";
        illegal_weapon_set_nodes.push({ node_id: id, name, set: setNum, reason: "jewel_socket" });
        violations.push({
          code: "jewel_socket_in_weapon_set",
          severity: "error",
          node_ids: [id],
          sets: [`ws${setNum}`],
          message: `Jewel Socket "${name}" (#${id}) is allocated in Weapon Set ${setNum}; PoE2 requires Jewel Sockets to use Global passive points.`,
        });
      }
    }
  }

  // 5. Exact Weapon Set point budget accounting (Manifold Master 50042: 30 regular + 1 free Weapon Mastery per set vs 24 default)
  const has_manifold_master = allAllocated.has(MANIFOLD_MASTER_NODE_ID);
  const regular_budget = has_manifold_master
    ? DEFAULT_WS_REGULAR_BUDGET + MANIFOLD_MASTER_BONUS_WS_POINTS
    : DEFAULT_WS_REGULAR_BUDGET;
  const weapon_mastery_budget = has_manifold_master ? MANIFOLD_MASTER_FREE_MASTERY_PER_SET : 0;
  const max_total_nodes = regular_budget + weapon_mastery_budget;

  const evaluateWsBudget = (setNum: 1 | 2 | 3, wsSet: ReadonlySet<number>): WeaponSetBudgetStatus => {
    const masteryIds: number[] = [];
    let regularNodes = 0;
    for (const id of wsSet) {
      if (isWeaponMasteryNode(nodes[String(id)])) {
        masteryIds.push(id);
      } else {
        regularNodes++;
      }
    }
    masteryIds.sort((a, b) => a - b);
    const total_nodes = wsSet.size;
    const within_budget = regularNodes <= regular_budget && masteryIds.length <= weapon_mastery_budget;

    if (setNum === 3 && total_nodes > 0 && !has_manifold_master) {
      violations.push({
        code: "ws3_without_manifold_master",
        severity: "error",
        node_ids: [...wsSet].sort((a, b) => a - b),
        sets: ["ws3"],
        message: `Weapon Set 3 has ${total_nodes} allocated node(s), but Manifold Master (#${MANIFOLD_MASTER_NODE_ID}) is not allocated.`,
      });
    }
    if (regularNodes > regular_budget) {
      violations.push({
        code: "ws_budget_exceeded",
        severity: "error",
        node_ids: [...wsSet].filter((id) => !isWeaponMasteryNode(nodes[String(id)])).sort((a, b) => a - b),
        sets: [`ws${setNum}`],
        message: `Weapon Set ${setNum} spends ${regularNodes}/${regular_budget} regular Weapon Set points${has_manifold_master ? " (Manifold Master: 24 + 6)" : ""}.`,
      });
    }
    if (masteryIds.length > weapon_mastery_budget) {
      violations.push({
        code: "ws_weapon_mastery_exceeded",
        severity: "error",
        node_ids: masteryIds,
        sets: [`ws${setNum}`],
        message: has_manifold_master
          ? `Weapon Set ${setNum} allocates ${masteryIds.length} Weapon Mastery nodes (Manifold Master allows ${weapon_mastery_budget} free Weapon Mastery per set).`
          : `Weapon Set ${setNum} allocates ${masteryIds.length} Weapon Mastery node(s) without Manifold Master (#${MANIFOLD_MASTER_NODE_ID}).`,
      });
    }

    return {
      set: setNum,
      total_nodes,
      regular_nodes: regularNodes,
      regular_budget,
      weapon_mastery_nodes: masteryIds.length,
      weapon_mastery_budget,
      max_total_nodes,
      within_budget,
    };
  };

  const weapon_set_budgets = {
    ws1: evaluateWsBudget(1, ws1),
    ws2: evaluateWsBudget(2, ws2),
    ws3: evaluateWsBudget(3, ws3),
  };

  return {
    legal: violations.every((v) => v.severity !== "error"),
    has_manifold_master,
    class_start_node_ids: startRoots,
    global_count: globalSet.size,
    ws1_count: ws1.size,
    ws2_count: ws2.size,
    ws3_count: ws3.size,
    overlaps,
    global_disconnected_node_ids,
    ws_bridge_node_ids: [...bridgeSet].sort((a, b) => a - b),
    ws_disconnected_node_ids,
    illegal_weapon_set_nodes,
    weapon_set_budgets,
    violations,
  };
}

export type PassiveStatFamily =
  | "attributes"
  | "life_mana_es"
  | "resistances"
  | "defence"
  | "damage"
  | "utility"
  | "other";

export interface FoldedPassiveStat {
  stat: string;
  family: PassiveStatFamily;
  values: number[];
  count: number;
}

export interface PassiveStatSummary {
  total_lines: number;
  folded_lines: number;
  by_family: Record<PassiveStatFamily, FoldedPassiveStat[]>;
  flat: FoldedPassiveStat[];
}

const PASSIVE_STAT_FAMILIES: readonly PassiveStatFamily[] = [
  "attributes",
  "life_mana_es",
  "resistances",
  "defence",
  "damage",
  "utility",
  "other",
];

const STAT_NUM_RE = /(^|[\s(])([+-]?\d+(?:\.\d+)?)(?=$|[\s%),./:;])/g;

function roundStatNum(n: number): number {
  const r = Math.round(n * 100) / 100;
  return Object.is(r, -0) ? 0 : r;
}

function classifyPassiveStatFamily(line: string): PassiveStatFamily {
  const s = line.toLowerCase();
  if (/\bresistances?\b/.test(s) && !/\b(enemy|penetrat|reduces?\s+enemy|lower\s+enemy)\b/.test(s)) {
    return "resistances";
  }
  if (
    /\b(strength|dexterity|intelligence|all attributes)\b/.test(s) &&
    !/\b(damage|attack|spell|critical|crit|accuracy|evasion|armour|energy shield|mana|life|spirit|minion|requirement)\b/.test(s)
  ) {
    return "attributes";
  }
  if (
    /\b(flask|charm|reservation|movement speed|move speed|light radius|item rarity|gold|pickup|attribute requirement|requirements|skill speed|charge duration|maximum.*charges)\b/.test(
      s,
    )
  ) {
    return "utility";
  }
  if (/\b(life|mana|energy shield|es recharge|recharge|recoup)\b/.test(s) && !/\b(minion|damage|attack|spell)\b/.test(s)) {
    return "life_mana_es";
  }
  if (
    /\b(armour|evasion|evade|block|deflect|stun threshold|ailment threshold|damage reduction|damage taken|hits? against you|avoid)\b/.test(
      s,
    )
  ) {
    return "defence";
  }
  if (
    /\b(damage|attack|spell|cast speed|attack speed|critical|crit|accuracy|pierce|chain|fork|projectile|bleed|bleeding|ignite|poison|shock|freeze|chill|ailment|flammability|penetrat|enemy.*resist|minion|totem|rage|impale|cull|exposure|stun buildup|freeze buildup|electrocute|blind)\b/.test(
      s,
    )
  ) {
    return "damage";
  }
  if (/\b(spirit|cooldown|duration|area of effect|curse|mark|warcry|aura|herald|banner|presence|charge|range|socket|companion|skill effect)\b/.test(s)) {
    return "utility";
  }
  return "other";
}

interface ParsedStatTemplate {
  key: string;
  template: string;
  values: number[];
  hasPlus: boolean[];
  family: PassiveStatFamily;
}

function parseStatTemplate(rawLine: string): ParsedStatTemplate | null {
  const cleaned = rawLine.replace(/\s+/g, " ").trim();
  if (!cleaned) return null;
  const values: number[] = [];
  const hasPlus: boolean[] = [];
  const template = cleaned.replace(STAT_NUM_RE, (_m, prefix: string, numStr: string) => {
    const idx = values.length;
    values.push(Number(numStr));
    hasPlus.push(numStr.startsWith("+"));
    return `${prefix}\u0000${idx}\u0000`;
  });
  return {
    key: template.toLowerCase(),
    template,
    values,
    hasPlus,
    family: classifyPassiveStatFamily(cleaned),
  };
}

function formatFoldedStat(template: string, values: number[], hasPlus: boolean[]): string {
  return template.replace(/\u0000(\d+)\u0000/g, (_m, idxStr: string) => {
    const idx = Number(idxStr);
    const val = roundStatNum(values[idx] ?? 0);
    if (val < 0) return String(val);
    return hasPlus[idx] ? `+${val}` : String(val);
  });
}

function foldStatEntries(nodes: ReadonlyArray<{ stats?: ReadonlyArray<string> } | string>): {
  summary: PassiveStatSummary;
  byKey: Map<string, { template: string; values: number[]; hasPlus: boolean[]; count: number; family: PassiveStatFamily }>;
} {
  const byKey = new Map<
    string,
    { template: string; values: number[]; hasPlus: boolean[]; count: number; family: PassiveStatFamily }
  >();
  let total_lines = 0;

  for (const entry of nodes) {
    const lines = typeof entry === "string" ? [entry] : (entry.stats ?? []);
    for (const rawLine of lines) {
      const parsed = parseStatTemplate(rawLine);
      if (!parsed) continue;
      total_lines++;
      const existing = byKey.get(parsed.key);
      if (existing) {
        existing.count++;
        for (let i = 0; i < parsed.values.length; i++) {
          existing.values[i] = roundStatNum((existing.values[i] ?? 0) + (parsed.values[i] ?? 0));
          existing.hasPlus[i] = Boolean(existing.hasPlus[i] || parsed.hasPlus[i]);
        }
      } else {
        byKey.set(parsed.key, {
          template: parsed.template,
          values: [...parsed.values],
          hasPlus: [...parsed.hasPlus],
          count: 1,
          family: parsed.family,
        });
      }
    }
  }

  const by_family: Record<PassiveStatFamily, FoldedPassiveStat[]> = {
    attributes: [],
    life_mana_es: [],
    resistances: [],
    defence: [],
    damage: [],
    utility: [],
    other: [],
  };
  const flat: FoldedPassiveStat[] = [];

  for (const item of byKey.values()) {
    const folded: FoldedPassiveStat = {
      stat: formatFoldedStat(item.template, item.values, item.hasPlus),
      family: item.family,
      values: item.values.map(roundStatNum),
      count: item.count,
    };
    by_family[item.family].push(folded);
    flat.push(folded);
  }

  const cmp = (a: FoldedPassiveStat, b: FoldedPassiveStat) =>
    b.count - a.count || Math.abs(b.values[0] ?? 0) - Math.abs(a.values[0] ?? 0) || a.stat.localeCompare(b.stat);
  for (const fam of PASSIVE_STAT_FAMILIES) {
    by_family[fam].sort(cmp);
  }
  flat.sort(cmp);

  return {
    summary: {
      total_lines,
      folded_lines: flat.length,
      by_family,
      flat,
    },
    byKey,
  };
}

/**
 * Folds identical numeric passive stat lines across allocated nodes by summing their numbers
 * and grouping entries into clean stat families (`attributes`, `life_mana_es`, `resistances`,
 * `defence`, `damage`, `utility`, `other`).
 */
export function summarizePassiveStats(nodes: ReadonlyArray<{ stats?: ReadonlyArray<string> } | string>): PassiveStatSummary {
  return foldStatEntries(nodes).summary;
}

interface IndexedTreePack {
  raw: BundledTreePack;
  smallIdSet: Set<number>;
}

const MAX_TREE_CACHE_ENTRIES = 4;
const treeCache = new Map<string, IndexedTreePack>();

/** Clears the in-memory bundled PoE2 passive tree cache. */
export function clearTreeCache(): void {
  treeCache.clear();
}

function resolveTreeFile(dataPath?: string): string {
  const userPack = join(getUserDataDir(), "tree-1.0.json.gz");
  const candidates = [
    dataPath?.trim(),
    process.env.EXILE_MCP_TREE_PATH?.trim(),
    existsSync(userPack) ? userPack : undefined,
    resolveDataPath("tree-1.0.json.gz"),
    resolve(process.cwd(), "data/tree-1.0.json.gz"),
    resolve(process.cwd(), "packages/exile-mcp/data/tree-1.0.json.gz"),
  ].filter((p): p is string => Boolean(p));

  for (const p of candidates) {
    if (existsSync(p)) return p;
  }
  throw new Error(
    `Bundled PoE2 passive tree pack not found. Checked: ${candidates.join(", ")}. Set EXILE_MCP_TREE_PATH or pass dataPath.`,
  );
}

/**
 * Loads and caches the bundled PoE2 1.0 passive tree index (`data/tree-1.0.json.gz`).
 */
export function resolveTreePack(opts: { dataPath?: string } = {}): IndexedTreePack {
  const filePath = resolveTreeFile(opts.dataPath);
  const cached = lruGet(treeCache, filePath);
  if (cached) return cached;

  const gz = readFileSync(filePath);
  const raw = JSON.parse(gunzipSync(gz).toString("utf8")) as BundledTreePack;
  const indexed: IndexedTreePack = {
    raw,
    smallIdSet: new Set(raw.smallNodeIds ?? []),
  };
  lruSet(treeCache, filePath, indexed, MAX_TREE_CACHE_ENTRIES);
  return indexed;
}

export interface DecodedTreeNodeVariant {
  effect_id?: number;
  name: string;
  stats: string[];
}

export interface TreeNodeLookup {
  id: number;
  name: string;
  kind: BundledTreeNode["k"];
  stats: string[];
  ascendancy?: string;
  connections: number[];
  free: boolean;
  quest_reward: boolean;
  jewel_socket: boolean;
  multi_variant?: boolean;
  variants?: DecodedTreeNodeVariant[];
}

export interface LookupTreeNodesByIdOptions {
  dataPath?: string;
  /** Optional build context to resolve class/ascendancy option switching and `<VariantOverride>` selections. */
  build?: Pick<ParsedPobBuild, "className" | "ascendancy" | "variantOverrides">;
  /** Optional explicit `<VariantOverride>` map (`nodeId -> effectId`); overrides `build.variantOverrides`. */
  variantOverrides?: Record<number, number>;
}

export interface ResolvedTreeNodeLookup extends TreeNodeLookup {
  switched_for?: string;
  selected_effect_id?: number;
}

export interface DecodedVariantOverride {
  node_id: number;
  node_name: string;
  effect_id: number;
  selected_name: string | null;
  selected_stats: string[];
  matched: boolean;
  ascendancy?: string;
  available_variants: DecodedTreeNodeVariant[];
}

function toDecodedVariants(node: BundledTreeNode): DecodedTreeNodeVariant[] {
  return (node.v ?? []).map((v) => ({
    ...(v.eid !== undefined ? { effect_id: v.eid } : {}),
    name: v.n,
    stats: v.s ?? [],
  }));
}

/** Looks up one node of the bundled tree by passive id (small, notable, keystone, socket, ascendancy, quest). */
export function lookupTreeNode(id: number, opts: { dataPath?: string } = {}): TreeNodeLookup | undefined {
  const { raw } = resolveTreePack(opts);
  const node = raw.nodes[String(id)];
  if (!node) return undefined;
  const variants = toDecodedVariants(node);
  return {
    id,
    name: node.n,
    kind: node.k,
    stats: node.s ?? [],
    ...(node.a ? { ascendancy: node.a } : {}),
    connections: raw.adj?.[String(id)] ?? [],
    free: Boolean(node.as || node.fa || node.mc),
    quest_reward: Boolean(node.q),
    jewel_socket: Boolean(node.js),
    ...(node.mv ? { multi_variant: true } : {}),
    ...(variants.length > 0 ? { variants } : {}),
  };
}

/**
 * Batch-resolves passive node IDs from the bundled PoE2 1.0 tree (`data/tree-1.0.json.gz`),
 * optionally applying class/ascendancy option switching and `<VariantOverride>` selections.
 */
export function lookupTreeNodesById(
  ids: ReadonlyArray<number>,
  opts: LookupTreeNodesByIdOptions = {},
): { nodes: Record<number, ResolvedTreeNodeLookup>; list: ResolvedTreeNodeLookup[]; missing_ids: number[] } {
  const { raw, smallIdSet } = resolveTreePack({ dataPath: opts.dataPath });
  const mergedOverrides: Record<number, number> | undefined =
    opts.variantOverrides || opts.build?.variantOverrides
      ? { ...(opts.build?.variantOverrides ?? {}), ...(opts.variantOverrides ?? {}) }
      : undefined;
  const buildCtx =
    opts.build || mergedOverrides
      ? ({
          className: opts.build?.className ?? "",
          ascendancy: opts.build?.ascendancy ?? "",
          variantOverrides: mergedOverrides,
        } as ParsedPobBuild)
      : null;

  const nodes: Record<number, ResolvedTreeNodeLookup> = {};
  const list: ResolvedTreeNodeLookup[] = [];
  const missing_ids: number[] = [];
  const seen = new Set<number>();

  for (const id of ids) {
    if (!Number.isInteger(id) || id <= 0) {
      if (!seen.has(id)) {
        seen.add(id);
        missing_ids.push(id);
      }
      continue;
    }
    if (seen.has(id)) continue;
    seen.add(id);

    const node = raw.nodes[String(id)];
    if (!node) {
      if (smallIdSet.has(id)) {
        const entry: ResolvedTreeNodeLookup = {
          id,
          name: "Small Passive",
          kind: "small",
          stats: [],
          connections: raw.adj?.[String(id)] ?? [],
          free: false,
          quest_reward: false,
          jewel_socket: false,
        };
        nodes[id] = entry;
        list.push(entry);
      } else {
        missing_ids.push(id);
      }
      continue;
    }

    const variants = toDecodedVariants(node);
    const resolved = buildCtx
      ? resolveNodeForBuild(id, node, buildCtx)
      : { name: node.n, stats: node.s ?? [], ascendancyName: node.a, switchedFor: undefined };
    const overrideEffectId = mergedOverrides?.[id];
    const matchedVariant =
      node.mv && overrideEffectId !== undefined ? node.v?.find((v) => v.eid === overrideEffectId) : undefined;

    const entry: ResolvedTreeNodeLookup = {
      id,
      name: resolved.name,
      kind: node.k,
      stats: resolved.stats,
      ...(resolved.ascendancyName ? { ascendancy: resolved.ascendancyName } : {}),
      connections: raw.adj?.[String(id)] ?? [],
      free: Boolean(node.as || node.fa || node.mc),
      quest_reward: Boolean(node.q),
      jewel_socket: Boolean(node.js),
      ...(node.mv ? { multi_variant: true } : {}),
      ...(variants.length > 0 ? { variants } : {}),
      ...(resolved.switchedFor ? { switched_for: resolved.switchedFor } : {}),
      ...(matchedVariant?.eid !== undefined ? { selected_effect_id: matchedVariant.eid } : {}),
    };
    nodes[id] = entry;
    list.push(entry);
  }

  return { nodes, list, missing_ids };
}

/**
 * Decodes PoB2 `<Spec><Overrides><VariantOverride nodeId="..." effectId="..."/></Overrides>`
 * entries directly against the bundled PoE2 1.0 tree (`data/tree-1.0.json.gz`).
 */
export function decodeVariantOverrides(
  overridesOrBuild: Record<number, number> | Pick<ParsedPobBuild, "variantOverrides"> | undefined,
  opts: { dataPath?: string } = {},
): DecodedVariantOverride[] {
  const overrides =
    overridesOrBuild && "variantOverrides" in overridesOrBuild
      ? (overridesOrBuild.variantOverrides as Record<number, number> | undefined)
      : (overridesOrBuild as Record<number, number> | undefined);
  if (!overrides) return [];

  const entries = Object.entries(overrides)
    .map(([k, v]) => [Number(k), Number(v)] as const)
    .filter(([nodeId, effectId]) => Number.isInteger(nodeId) && nodeId > 0 && Number.isFinite(effectId))
    .sort((a, b) => a[0] - b[0]);
  if (entries.length === 0) return [];

  const { raw } = resolveTreePack(opts);
  return entries.map(([nodeId, effectId]) => {
    const node = raw.nodes[String(nodeId)];
    if (!node) {
      return {
        node_id: nodeId,
        node_name: `Unknown Node #${nodeId}`,
        effect_id: effectId,
        selected_name: null,
        selected_stats: [],
        matched: false,
        available_variants: [],
      };
    }
    const available_variants = toDecodedVariants(node);
    const hit = node.v?.find((v) => v.eid === effectId);
    return {
      node_id: nodeId,
      node_name: node.n,
      effect_id: effectId,
      selected_name: hit?.n ?? null,
      selected_stats: hit?.s ?? [],
      matched: Boolean(hit),
      ...(node.a ? { ascendancy: node.a } : {}),
      available_variants,
    };
  });
}

function resolveNodeForBuild(
  id: number,
  node: BundledTreeNode,
  build: ParsedPobBuild,
): { name: string; stats: string[]; ascendancyName?: string; switchedFor?: string } {
  // Exact PoB2 PassiveSpec.lua precedence:
  // 1. node.options[className] ?? node.options[ascendancyName]
  if (node.o) {
    if (build.className && node.o[build.className]) {
      const opt = node.o[build.className]!;
      return {
        name: opt.n,
        stats: opt.s ?? node.s ?? [],
        ascendancyName: opt.a ?? node.a,
        switchedFor: build.className,
      };
    }
    if (build.ascendancy && build.ascendancy !== "None" && node.o[build.ascendancy]) {
      const opt = node.o[build.ascendancy]!;
      return {
        name: opt.n,
        stats: opt.s ?? node.s ?? [],
        ascendancyName: opt.a ?? node.a,
        switchedFor: build.ascendancy,
      };
    }
  }

  // 2. Multiple-choice variant override from <Spec><Overrides><VariantOverride/>
  const overrideEffectId = build.variantOverrides?.[id];
  if (node.mv && overrideEffectId !== undefined && node.v?.length) {
    const matched = node.v.find((v) => v.eid === overrideEffectId);
    if (matched) {
      return {
        name: matched.n,
        stats: matched.s ?? node.s ?? [],
        ascendancyName: node.a,
        switchedFor: matched.n,
      };
    }
  }

  // 3. Default node definition
  return {
    name: node.n,
    stats: node.s ?? [],
    ascendancyName: node.a,
  };
}

function toDecodedJewel(j: PobJewelSlot): DecodedJewelSocket["jewel"] {
  return {
    item_id: j.itemId,
    name: j.name,
    base: j.base,
    rarity: j.rarity,
    ilvl: j.ilvl,
    corrupted: j.corrupted,
    mods: [...j.implicits, ...j.explicits],
  };
}

/**
 * Decodes a parsed PoB2 build's allocated passive nodes, class/ascendancy-switchable notables,
 * keystones, ascendancy points, and jewel socket item links against the bundled PoE2 1.0 tree.
 */
export function analyzePobTree(build: ParsedPobBuild, opts: { dataPath?: string } = {}): PobTreeAnalysis {
  const { raw: pack, smallIdSet } = resolveTreePack(opts);

  const uniqueNodeIds: number[] = [];
  const seenIds = new Set<number>();
  for (const id of build.passiveNodeIds) {
    if (!Number.isFinite(id) || id <= 0 || seenIds.has(id)) continue;
    seenIds.add(id);
    uniqueNodeIds.push(id);
  }

  const jewelByNodeId = new Map<number, PobJewelSlot>();
  for (const j of build.jewels ?? []) {
    jewelByNodeId.set(j.nodeId, j);
  }

  const keystones: DecodedTreeNode[] = [];
  const notables: DecodedTreeNode[] = [];
  const ascendancy_notables: DecodedTreeNode[] = [];
  const quest_rewards: DecodedTreeNode[] = [];
  const jewel_sockets: DecodedJewelSocket[] = [];
  const statNodes: Array<{ stats: string[] }> = [];
  const unknown_node_ids: number[] = [];
  const seenSocketNodeIds = new Set<number>();

  let regular_points_spent = 0;
  let ascendancy_points_spent = 0;
  let small_passives_count = 0;
  let ascendancy_small_count = 0;

  // Path of Building's rule: weapon sets are separate pools that reuse the same points, so only the largest set costs any.
  const weaponSets = [build.weaponSet1NodeIds, build.weaponSet2NodeIds, build.weaponSet3NodeIds].map((ids) => new Set(ids));
  const inWeaponSet = new Set(weaponSets.flatMap((s) => [...s]));

  for (const id of uniqueNodeIds) {
    const node = pack.nodes[String(id)];
    if (!node) {
      if (smallIdSet.has(id)) {
        small_passives_count++;
        if (!inWeaponSet.has(id)) regular_points_spent++;
      } else {
        unknown_node_ids.push(id);
      }
      continue;
    }

    const resolved = resolveNodeForBuild(id, node, build);
    if (resolved.stats.length > 0) {
      statNodes.push({ stats: resolved.stats });
    }
    if (node.q) {
      quest_rewards.push({ id, name: resolved.name, stats: resolved.stats, is_free: true });
      continue;
    }
    const isFree = Boolean(node.as || node.fa || node.mc);
    const isAsc = Boolean(resolved.ascendancyName || node.k === "ascendancy");

    if (node.js) {
      seenSocketNodeIds.add(id);
      const jewel = jewelByNodeId.get(id);
      jewel_sockets.push({
        node_id: id,
        socket_name: resolved.name || "Jewel Socket",
        allocated: true,
        occupied: Boolean(jewel),
        ...(jewel ? { jewel: toDecodedJewel(jewel) } : {}),
      });
    }

    if (node.as) {
      // Ascendancy start nodes cost 0 points and are excluded from spent totals.
      continue;
    }

    if (isAsc) {
      if (!isFree) ascendancy_points_spent++;
      if (node.nb || node.js || node.mc) {
        ascendancy_notables.push({
          id,
          name: resolved.name,
          stats: resolved.stats,
          ...(resolved.ascendancyName ? { ascendancy_name: resolved.ascendancyName } : {}),
          ...(resolved.switchedFor ? { switched_for: resolved.switchedFor } : {}),
          ...(isFree ? { is_free: true } : {}),
        });
      } else {
        ascendancy_small_count++;
      }
      continue;
    }

    if (!isFree && !inWeaponSet.has(id)) regular_points_spent++;

    if (node.k === "keystone") {
      keystones.push({
        id,
        name: resolved.name,
        stats: resolved.stats,
        ...(resolved.switchedFor ? { switched_for: resolved.switchedFor } : {}),
        ...(isFree ? { is_free: true } : {}),
      });
    } else if (node.k === "notable") {
      notables.push({
        id,
        name: resolved.name,
        stats: resolved.stats,
        ...(resolved.switchedFor ? { switched_for: resolved.switchedFor } : {}),
        ...(isFree ? { is_free: true } : {}),
      });
    } else if (node.k !== "jewel") {
      small_passives_count++;
    }
  }

  regular_points_spent += Math.max(
    ...weaponSets.map((s) => {
      let count = 0;
      for (const id of s) {
        const node = pack.nodes[String(id)];
        if (node && (node.q || node.as || node.fa || node.mc || node.k === "ascendancy" || isWeaponMasteryNode(node))) {
          continue;
        }
        count++;
      }
      return count;
    }),
  );

  // Include any <Socket> jewel entries whose nodeId wasn't listed in passiveNodeIds (unallocated socket).
  for (const [nodeId, j] of jewelByNodeId.entries()) {
    if (seenSocketNodeIds.has(nodeId)) continue;
    const node = pack.nodes[String(nodeId)];
    const socketName = node ? resolveNodeForBuild(nodeId, node, build).name : "Jewel Socket";
    jewel_sockets.push({
      node_id: nodeId,
      socket_name: socketName || "Jewel Socket",
      allocated: false,
      occupied: true,
      jewel: toDecodedJewel(j),
    });
  }

  const empty_jewel_sockets = jewel_sockets.filter((s) => s.allocated && !s.occupied).length;

  const warnings: string[] = [];
  const pobTreeVersion = build.treeVersion ?? null;
  if (pobTreeVersion && !/^1_/i.test(pobTreeVersion)) {
    warnings.push(
      `PoB treeVersion is "${pobTreeVersion}" (pre-1.0); node IDs or layouts may differ from PoE2 1.0.0.`,
    );
  }
  if (unknown_node_ids.length > 0) {
    warnings.push(
      `${unknown_node_ids.length} allocated passive node ID(s) were not found in the PoE2 1.0 passive tree (possibly stale pre-1.0 IDs).`,
    );
  }
  if (empty_jewel_sockets > 0) {
    const emptyIds = jewel_sockets
      .filter((s) => s.allocated && !s.occupied)
      .map((s) => `#${s.node_id} (${s.socket_name})`)
      .join(", ");
    warnings.push(`${empty_jewel_sockets} allocated Jewel Socket(s) have no jewel socketed: ${emptyIds}.`);
  }
  if (build.level >= 75 && ascendancy_points_spent > 0 && ascendancy_points_spent < 8) {
    warnings.push(
      `Only ${ascendancy_points_spent}/8 Ascendancy points allocated at level ${build.level}.`,
    );
  }

  const legality = validateTreeLegality(build, opts);
  for (const v of legality.violations) {
    if (v.severity === "error") {
      warnings.push(`[Legality: ${v.code}] ${v.message}`);
    }
  }

  const stat_summary = summarizePassiveStats(statNodes);

  return {
    tree_version_bundled: "1_0",
    pob_tree_version: pobTreeVersion,
    class_name: build.className,
    ascendancy: build.ascendancy,
    total_nodes_allocated: uniqueNodeIds.length,
    regular_points_spent,
    ascendancy_points_spent,
    small_passives_count,
    keystones,
    notables,
    ascendancy_notables,
    ascendancy_small_count,
    quest_rewards,
    jewel_sockets,
    empty_jewel_sockets,
    unknown_node_ids,
    legality,
    stat_summary,
    warnings,
  };
}

function parseLocalNodeIdList(raw: string | null): number[] {
  if (!raw) return [];
  const ids: number[] = [];
  for (const part of raw.split(",")) {
    const n = Number(part.trim());
    if (Number.isFinite(n) && n > 0) ids.push(n);
  }
  return ids;
}

export interface TreeSpecSummary {
  index: number;
  title: string;
  tree_version: string | null;
  is_active: boolean;
  node_count: number;
  regular_points_spent: number;
  ascendancy_points_spent: number;
  keystones: string[];
  notables: string[];
  stat_summary: PassiveStatSummary;
}

export interface PassiveStatDelta {
  stat: string;
  family: PassiveStatFamily;
  before: number[];
  after: number[];
  delta: number[];
  change: "added" | "removed" | "increased" | "decreased" | "changed";
}

export interface TreeSpecStepDiff {
  from_index: number;
  from_title: string;
  to_index: number;
  to_title: string;
  added_node_ids: number[];
  removed_node_ids: number[];
  added_nodes: Array<{ id: number; name: string; kind: BundledTreeNode["k"]; stats: string[] }>;
  removed_nodes: Array<{ id: number; name: string; kind: BundledTreeNode["k"]; stats: string[] }>;
  points_delta: number;
  stat_deltas: PassiveStatDelta[];
}

export interface CompareTreeSpecsResult {
  class_name: string;
  ascendancy: string;
  active_spec_index: number;
  spec_count: number;
  specs: TreeSpecSummary[];
  diffs: TreeSpecStepDiff[];
}

/**
 * Pure offline comparison of multiple `<Spec>` entries inside a PoB2 XML/export code.
 * Produces step-to-step node additions/removals and folded `stat_summary` diffs across
 * progression stages (e.g. Leveling → Maps → Endgame).
 */
export function compareTreeSpecs(codeOrXml: string, opts: { dataPath?: string } = {}): CompareTreeSpecsResult {
  const xml = stripXmlCommentsAndNotes(escapeQuotedGtInXmlTags(decodePobCodeToXml(codeOrXml)));
  const baseBuild = parsePobBuild(xml);
  const { raw: pack } = resolveTreePack(opts);

  const ast = parsePobXml(xml);
  const treeEl = findXmlElement(ast, "Tree");
  const activeSpecIdx = Math.max(1, Number(getXmlAttr(treeEl, "activeSpec") ?? 1) || 1);
  const specElements = findAllXmlElements(treeEl ?? ast, "Spec");

  const specs: TreeSpecSummary[] = [];
  const specNodeSets: Array<Set<number>> = [];
  const specBuilds: ParsedPobBuild[] = [];
  const specStatMaps: Array<ReturnType<typeof foldStatEntries>["byKey"]> = [];

  for (let i = 0; i < specElements.length; i++) {
    const specEl = specElements[i]!;
    const index = i + 1;
    const title = getXmlAttr(specEl, "title")?.trim() || `Spec ${index}`;
    const treeVersion = getXmlAttr(specEl, "treeVersion") ?? undefined;
    const passiveNodeIds = parseLocalNodeIdList(getXmlAttr(specEl, "nodes"));
    const variantOverrides: Record<number, number> = {};
    const weaponSet1NodeIds: number[] = [];
    const weaponSet2NodeIds: number[] = [];
    const weaponSet3NodeIds: number[] = [];

    for (const overrideEl of findAllXmlElements(specEl, "VariantOverride")) {
      const nodeId = Number(getXmlAttr(overrideEl, "nodeId"));
      const effectId = Number(getXmlAttr(overrideEl, "effectId"));
      if (Number.isFinite(nodeId) && Number.isFinite(effectId)) {
        variantOverrides[nodeId] = effectId;
      }
    }
    for (const ws1 of findAllXmlElements(specEl, "WeaponSet1")) {
      weaponSet1NodeIds.push(...parseLocalNodeIdList(getXmlAttr(ws1, "nodes")));
    }
    for (const ws2 of findAllXmlElements(specEl, "WeaponSet2")) {
      weaponSet2NodeIds.push(...parseLocalNodeIdList(getXmlAttr(ws2, "nodes")));
    }
    for (const ws3 of findAllXmlElements(specEl, "WeaponSet3")) {
      weaponSet3NodeIds.push(...parseLocalNodeIdList(getXmlAttr(ws3, "nodes")));
    }

    const specBuild: ParsedPobBuild = {
      ...baseBuild,
      treeVersion,
      passiveNodeIds,
      variantOverrides,
      weaponSet1NodeIds,
      weaponSet2NodeIds,
      weaponSet3NodeIds,
    };

    const analysis = analyzePobTree(specBuild, opts);
    const uniqueIds = new Set<number>();
    const resolvedStatNodes: Array<{ stats: string[] }> = [];
    for (const id of [...passiveNodeIds, ...weaponSet1NodeIds, ...weaponSet2NodeIds, ...weaponSet3NodeIds]) {
      if (!Number.isFinite(id) || id <= 0 || uniqueIds.has(id)) continue;
      uniqueIds.add(id);
      const node = pack.nodes[String(id)];
      if (node) {
        const resolved = resolveNodeForBuild(id, node, specBuild);
        if (resolved.stats.length > 0) resolvedStatNodes.push({ stats: resolved.stats });
      }
    }

    const folded = foldStatEntries(resolvedStatNodes);
    specs.push({
      index,
      title,
      tree_version: treeVersion ?? null,
      is_active: index === activeSpecIdx,
      node_count: uniqueIds.size,
      regular_points_spent: analysis.regular_points_spent,
      ascendancy_points_spent: analysis.ascendancy_points_spent,
      keystones: analysis.keystones.map((n) => n.name),
      notables: analysis.notables.map((n) => n.name),
      stat_summary: folded.summary,
    });
    specNodeSets.push(uniqueIds);
    specBuilds.push(specBuild);
    specStatMaps.push(folded.byKey);
  }

  const describeNode = (id: number, build: ParsedPobBuild) => {
    const node = pack.nodes[String(id)];
    if (!node) return { id, name: `Small Passive #${id}`, kind: "small" as BundledTreeNode["k"], stats: [] as string[] };
    const resolved = resolveNodeForBuild(id, node, build);
    return {
      id,
      name: resolved.name || `Node #${id}`,
      kind: node.k,
      stats: resolved.stats,
    };
  };

  const diffs: TreeSpecStepDiff[] = [];
  for (let i = 1; i < specs.length; i++) {
    const prevSpec = specs[i - 1]!;
    const nextSpec = specs[i]!;
    const prevSet = specNodeSets[i - 1]!;
    const nextSet = specNodeSets[i]!;
    const prevBuild = specBuilds[i - 1]!;
    const nextBuild = specBuilds[i]!;
    const prevStats = specStatMaps[i - 1]!;
    const nextStats = specStatMaps[i]!;

    const added_node_ids = [...nextSet].filter((id) => !prevSet.has(id)).sort((a, b) => a - b);
    const removed_node_ids = [...prevSet].filter((id) => !nextSet.has(id)).sort((a, b) => a - b);

    const allStatKeys = new Set([...prevStats.keys(), ...nextStats.keys()]);
    const stat_deltas: PassiveStatDelta[] = [];
    for (const key of allStatKeys) {
      const a = prevStats.get(key);
      const b = nextStats.get(key);
      if (!a && b) {
        stat_deltas.push({
          stat: formatFoldedStat(b.template, b.values, b.hasPlus),
          family: b.family,
          before: b.values.map(() => 0),
          after: b.values.map(roundStatNum),
          delta: b.values.map(roundStatNum),
          change: "added",
        });
      } else if (a && !b) {
        stat_deltas.push({
          stat: formatFoldedStat(a.template, a.values, a.hasPlus),
          family: a.family,
          before: a.values.map(roundStatNum),
          after: a.values.map(() => 0),
          delta: a.values.map((v) => roundStatNum(-v)),
          change: "removed",
        });
      } else if (a && b) {
        if (b.values.length === 0) {
          if (a.count === b.count) continue;
          stat_deltas.push({
            stat: formatFoldedStat(b.template, [], []),
            family: b.family,
            before: [],
            after: [],
            delta: [],
            change: b.count > a.count ? "increased" : "decreased",
          });
          continue;
        }
        const delta = b.values.map((v, idx) => roundStatNum(v - (a.values[idx] ?? 0)));
        if (delta.every((d) => d === 0)) continue;
        const allPos = delta.every((d) => d >= 0);
        const allNeg = delta.every((d) => d <= 0);
        stat_deltas.push({
          stat: formatFoldedStat(b.template, delta, b.hasPlus),
          family: b.family,
          before: a.values.map(roundStatNum),
          after: b.values.map(roundStatNum),
          delta,
          change: allPos ? "increased" : allNeg ? "decreased" : "changed",
        });
      }
    }

    stat_deltas.sort(
      (a, b) =>
        Math.abs(b.delta[0] ?? 0) - Math.abs(a.delta[0] ?? 0) ||
        a.family.localeCompare(b.family) ||
        a.stat.localeCompare(b.stat),
    );

    diffs.push({
      from_index: prevSpec.index,
      from_title: prevSpec.title,
      to_index: nextSpec.index,
      to_title: nextSpec.title,
      added_node_ids,
      removed_node_ids,
      added_nodes: added_node_ids.map((id) => describeNode(id, nextBuild)),
      removed_nodes: removed_node_ids.map((id) => describeNode(id, prevBuild)),
      points_delta: nextSpec.regular_points_spent - prevSpec.regular_points_spent,
      stat_deltas,
    });
  }

  return {
    class_name: baseBuild.className,
    ascendancy: baseBuild.ascendancy,
    active_spec_index: activeSpecIdx,
    spec_count: specs.length,
    specs,
    diffs,
  };
}

export type TreeRankingMode = "allocate" | "respec" | "both";

export type TreeRankingMetric =
  | "dps"
  | "ehp"
  | "life"
  | "es"
  | "phys_max_hit"
  | "ele_max_hit"
  | "dot_dps"
  | "bleed_dps"
  | "ignite_dps"
  | "poison_dps"
  | "crit"
  | "block"
  | "move_speed";

export interface RespecCandidate {
  node_id: number;
  name: string;
  kind: BundledTreeNode["k"];
  stats: string[];
  dps_delta_pct: number | null;
  ehp_delta_pct: number | null;
  metric_score: number;
  reason: string;
}

export interface PlanNextTreeNodesInput {
  code_or_xml?: string;
  build?: ParsedPobBuild;
  max_distance?: number;
  focus?: "balanced" | "dps" | "ehp" | "jewel";
  /** "allocate" (default), "respec" (removable leaf nodes), or "both". */
  mode?: TreeRankingMode;
  /** Optional granular ranking metric (respects `focus` when omitted). */
  metric?: TreeRankingMetric;
  limit?: number;
  /** Target weapon set (`0` = global only, `1`/`2`/`3` = Weapon Set 1/2/3; WS3 uses bundled graph/pathing for Master at Arms builds). */
  weapon_set?: 0 | 1 | 2 | 3;
  /** Skill group to rank DPS against: 1-based socket group index, or a group label / gem name substring. Default: the build's main group. */
  main_skill?: string | number;
  /** Path of Building Configuration-tab overrides (e.g. { enemyIsBoss: "Pinnacle", usePowerCharges: true }). */
  config?: Record<string, string | number | boolean>;
  dataPath?: string;
}

export interface NextTreeNodeCandidate {
  node_id: number;
  name: string;
  kind: "notable" | "keystone" | "jewel";
  stats: string[];
  points_needed: number;
  path_node_ids: number[];
  path_names: string[];
  /** PoB-calculated change from allocating the whole path; null when no calc engine ran. */
  estimated_dps_pct: number | null;
  estimated_ehp_pct: number | null;
  dps_per_point_pct: number | null;
  ehp_per_point_pct: number | null;
  value_per_point: number | null;
  /** Per-point score for the requested granular `metric` when `metric` is set. */
  metric_score?: number;
  /** True when the node contains conditional-padding stats gated behind an inactive build condition (e.g. Low Life on a non-Low-Life build). */
  conditional_padding?: boolean;
  /** Explains which conditional-padding line(s) are inactive/excluded on this build. */
  conditional_note?: string;
  /** Set when the shortest path starts on a Weapon Set passive. */
  attaches_to_weapon_set?: number;
  /** Points needed using global passive points only, when the path above starts on a Weapon Set passive. */
  global_points_needed?: number;
  blocked_by_weapon_set: boolean;
  block_reason?: string;
}

export interface PlanNextTreeNodesResult {
  class_name: string;
  ascendancy: string;
  allocated_count: number;
  weapon_set_1_count: number;
  weapon_set_2_count: number;
  weapon_set_3_count: number;
  max_distance: number;
  focus: "balanced" | "dps" | "ehp" | "jewel";
  mode?: TreeRankingMode;
  metric?: TreeRankingMetric;
  /** "pob": DPS/EHP come from Path of Building. "pathing_only": no engine ran, so there are no DPS/EHP numbers. */
  calculation: "pob" | "pathing_only";
  main_skill?: string;
  /** 1-based socket group Path of Building ranked DPS against. */
  main_socket_group?: number;
  /** Configuration overrides applied for the ranking, echoed back. */
  config?: Record<string, string | number | boolean>;
  base_dps?: number;
  base_ehp?: number;
  candidates: NextTreeNodeCandidate[];
  blocked_jewel_or_keystone_paths: NextTreeNodeCandidate[];
  /** Weakest removable allocated leaf nodes when `mode` is "respec" or "both". */
  respec_candidates?: RespecCandidate[];
  warnings: string[];
}

function bfsReachable(
  startIds: number[],
  allocatedSet: Set<number>,
  forbiddenNodes: Set<number>,
  pack: IndexedTreePack,
  build: ParsedPobBuild,
  maxDistance: number,
  skipForbiddenTargets: boolean,
): Map<number, { distance: number; path: number[] }> {
  const adj = pack.raw.adj ?? {};
  const classStartSet = new Set(pack.raw.classStartIds ?? []);
  const visited = new Map<number, { distance: number; path: number[] }>();
  const queue: number[] = [];

  for (const id of startIds) {
    if (forbiddenNodes.has(id)) continue;
    visited.set(id, { distance: 0, path: [] });
    queue.push(id);
  }

  let head = 0;
  while (head < queue.length) {
    const cur = queue[head++]!;
    const curInfo = visited.get(cur)!;
    if (curInfo.distance >= maxDistance) continue;

    const neighbors = adj[String(cur)] ?? [];
    for (const nbr of neighbors) {
      if (visited.has(nbr)) continue;
      if (classStartSet.has(nbr) && !allocatedSet.has(nbr)) continue;
      if (forbiddenNodes.has(nbr)) continue;

      // Small passives have no entry in `nodes`, only an id: they are still part of every path.
      const nbrNode: BundledTreeNode | undefined =
        pack.raw.nodes[String(nbr)] ?? (pack.smallIdSet.has(nbr) ? { n: "Small Passive", k: "small" } : undefined);
      if (!nbrNode) continue;
      // Do not path through another ascendancy unless already allocated
      if (nbrNode.a && build.ascendancy && build.ascendancy !== "None" && nbrNode.a !== build.ascendancy && !allocatedSet.has(nbr)) {
        continue;
      }
      if (nbrNode.a && (!build.ascendancy || build.ascendancy === "None") && !allocatedSet.has(nbr)) {
        continue;
      }

      const nextDist = curInfo.distance + (allocatedSet.has(nbr) ? 0 : 1);
      if (nextDist > maxDistance) continue;
      const nextPath = allocatedSet.has(nbr) ? curInfo.path : [...curInfo.path, nbr];
      if (skipForbiddenTargets && (nbrNode.k === "jewel" || nbrNode.js === 1 || nbrNode.k === "keystone") && !allocatedSet.has(nbr)) {
        // Still record discovery distance, but do not allow Weapon-Set-only traversal past unallocated sockets/keystones
        visited.set(nbr, { distance: nextDist, path: nextPath });
        continue;
      }
      visited.set(nbr, { distance: nextDist, path: nextPath });
      queue.push(nbr);
    }
  }

  return visited;
}

type Focus = PlanNextTreeNodesResult["focus"];

const round2 = (n: number) => Math.round(n * 100) / 100;

interface MetricRule {
  re: RegExp;
  weight: number;
  /** Exclude matches when this regex hits (e.g. enemy resistance for player resist metrics). */
  exclude?: RegExp;
  /** Do not negate weight when the line uses "reduced"/"less" (e.g. "reduced Damage taken"). */
  reductionIsPositive?: boolean;
}

const METRIC_RULES: Record<TreeRankingMetric, readonly MetricRule[]> = {
  dps: [
    { re: /\bpenetrat\w*\b.*\bresist/i, weight: 2.5 },
    { re: /\b(attack speed|cast speed)\b/i, weight: 1.8 },
    { re: /\b(critical hit chance|critical strike chance|critical chance|critical damage bonus|critical strike multiplier)\b/i, weight: 1.6 },
    { re: /\b(damage|ailment\w*.*faster|double damage)\b/i, weight: 1.0, exclude: /\b(damage taken|damage reduction|critical damage bonus.*against you)\b/i },
    { re: /\baccuracy\b/i, weight: 0.5 },
    { re: /\b(strength|dexterity|intelligence|all attributes)\b/i, weight: 0.2 },
  ],
  ehp: [
    { re: /\b(damage reduction|damage taken)\b/i, weight: 2.5, reductionIsPositive: true },
    { re: /\bblock chance\b/i, weight: 2.2 },
    { re: /\bresistances?\b/i, weight: 2.0, exclude: /\b(enemy|penetrat)\b/i },
    { re: /\b(maximum life|maximum energy shield)\b/i, weight: 1.5 },
    { re: /\b(armour|evasion)\b/i, weight: 0.8 },
    { re: /\b(life regeneration|energy shield recharge|energy shield regeneration|recoup)\b/i, weight: 0.7 },
    { re: /\b(strength|dexterity|intelligence|all attributes)\b/i, weight: 0.1 },
  ],
  life: [
    { re: /\bmaximum life\b/i, weight: 3.0 },
    { re: /\b(life regeneration|life recovery|life on kill|life on hit|life leech|recoup)\b/i, weight: 1.0 },
    { re: /\b(strength|all attributes)\b/i, weight: 0.4 },
    { re: /\blife flask\b/i, weight: 0.3 },
  ],
  es: [
    { re: /\bmaximum energy shield\b/i, weight: 3.0 },
    { re: /\b(energy shield recharge|faster start of energy shield recharge|energy shield regeneration|energy shield recovery|delay before energy shield recharge)\b/i, weight: 1.4, reductionIsPositive: true },
    { re: /\b(chaos inoculation|energy shield)\b/i, weight: 1.0, exclude: /\bdoes not recharge\b/i },
    { re: /\b(intelligence|all attributes)\b/i, weight: 0.25 },
  ],
  phys_max_hit: [
    { re: /\bphysical damage (reduction|taken)\b/i, weight: 3.5, reductionIsPositive: true },
    { re: /\barmour\b/i, weight: 2.0 },
    { re: /\b(maximum life|maximum energy shield)\b/i, weight: 1.5 },
    { re: /\bblock chance\b/i, weight: 1.0 },
    { re: /\bstun threshold\b/i, weight: 0.3 },
  ],
  ele_max_hit: [
    { re: /\bmaximum (fire|cold|lightning|elemental) resistance/i, weight: 5.0 },
    { re: /\belemental damage (reduction|taken)\b/i, weight: 3.5, reductionIsPositive: true },
    { re: /\b(fire|cold|lightning|elemental) resistances?\b/i, weight: 2.2, exclude: /\b(enemy|penetrat)\b/i },
    { re: /\b(maximum life|maximum energy shield)\b/i, weight: 1.5 },
  ],
  dot_dps: [
    { re: /\bdamage over time\b/i, weight: 3.0 },
    { re: /\b(damaging ailments?|ailment magnitude|ailments? deal damage.*faster)\b/i, weight: 2.2 },
    { re: /\b(bleed|bleeding|ignite|poison|flammability)\b/i, weight: 2.0 },
    { re: /\b(physical|fire|chaos|elemental) damage\b/i, weight: 0.6 },
    { re: /\bskill effect duration\b/i, weight: 0.5 },
  ],
  bleed_dps: [
    { re: /\b(bleed|bleeding|aggravat\w*.*bleed)\b/i, weight: 3.5 },
    { re: /\b(damaging ailments?|ailment magnitude|ailments? deal damage.*faster)\b/i, weight: 2.0 },
    { re: /\bdamage over time\b/i, weight: 2.0 },
    { re: /\bphysical damage\b/i, weight: 0.9 },
    { re: /\battack damage\b/i, weight: 0.6 },
  ],
  ignite_dps: [
    { re: /\b(ignite|flammability|ignited)\b/i, weight: 3.5 },
    { re: /\b(damaging ailments?|ailment magnitude|ailments? deal damage.*faster)\b/i, weight: 2.0 },
    { re: /\bdamage over time\b/i, weight: 2.0 },
    { re: /\bfire damage\b/i, weight: 0.9 },
    { re: /\belemental damage\b/i, weight: 0.7 },
  ],
  poison_dps: [
    { re: /\b(poison|poisons|poisoned)\b/i, weight: 3.5 },
    { re: /\b(damaging ailments?|ailment magnitude|ailments? deal damage.*faster)\b/i, weight: 2.0 },
    { re: /\bdamage over time\b/i, weight: 2.0 },
    { re: /\bchaos damage\b/i, weight: 0.9 },
    { re: /\bskill effect duration\b/i, weight: 0.6 },
  ],
  crit: [
    { re: /\b(critical hit chance|critical strike chance|critical chance)\b/i, weight: 3.0 },
    { re: /\b(critical damage bonus|critical strike multiplier)\b/i, weight: 3.0, exclude: /\bagainst you\b/i },
    { re: /\bcritical\b/i, weight: 1.5, exclude: /\bagainst you\b/i },
    { re: /\b(accuracy|attack speed|cast speed)\b/i, weight: 0.4 },
  ],
  block: [
    { re: /\b(block chance|spell block)\b/i, weight: 3.5 },
    { re: /\b(block|defences from equipped shield)\b/i, weight: 1.8 },
    { re: /\b(armour|evasion)\b/i, weight: 0.3 },
  ],
  move_speed: [
    { re: /\b(movement speed|move speed)\b/i, weight: 4.0 },
    { re: /\b(tailwind|onslaught|action speed|skill speed)\b/i, weight: 1.8 },
    { re: /\bslow\w*\b/i, weight: 1.5, reductionIsPositive: true },
    { re: /\b(attack speed|cast speed)\b/i, weight: 0.3 },
  ],
};

function lineNumericMagnitude(line: string): { mag: number; signedNegative: boolean } {
  const nums: number[] = [];
  for (const m of line.matchAll(STAT_NUM_RE)) {
    const v = Number(m[2]);
    if (Number.isFinite(v)) nums.push(v);
  }
  if (nums.length === 0) return { mag: 1, signedNegative: false };
  const first = nums[0]!;
  return { mag: Math.max(1, Math.abs(first)), signedNegative: first < 0 };
}

export type ConditionalPaddingKind =
  | "low_life"
  | "full_life"
  | "blocked_recently"
  | "stationary"
  | "been_hit_recently"
  | "not_been_hit_recently"
  | "surrounded"
  | "low_mana"
  | "full_energy_shield"
  | "low_energy_shield"
  | "stunned_recently";

export interface BuildConditionState {
  is_ci: boolean;
  low_life_active: boolean;
  /** True when PoB config ticks `conditionLowLife` without a verified Low-Life enabler. */
  low_life_config_unverified: boolean;
  full_life_active: boolean;
  block_active: boolean;
  stationary_active: boolean;
  been_hit_recently_active: boolean;
  not_been_hit_recently_active: boolean;
  surrounded_active: boolean;
  low_mana_active: boolean;
  full_energy_shield_active: boolean;
  low_energy_shield_active: boolean;
  stunned_recently_active: boolean;
}

export interface ConditionalStatMatch {
  kind: ConditionalPaddingKind;
  label: string;
  line: string;
}

const LOW_LIFE_ENABLER_MOD_RE = /\b(?:counts?\s+as\s+on\s+low\s+life|always\s+(?:on\s+)?low\s+life)\b/i;
const SHIELD_BASE_RE = /\b(?:shield|buckler|targe|crest)\b/i;
const BLOCK_MOD_RE = /\bchance\s+to\s+block\b/i;
const ENEMY_CONDITION_RE = /\benemies?\s+(?:that\s+are\s+)?(?:on\s+)?(?:low|full)\s+life\b/i;

const CONDITIONAL_PATTERNS: ReadonlyArray<{
  kind: ConditionalPaddingKind;
  label: string;
  re: RegExp;
  exclude?: RegExp;
  isActive: (s: BuildConditionState) => boolean;
}> = [
  {
    kind: "low_life",
    label: "Low Life",
    re: /\b(?:when|while|if)\s+(?:you(?:'re|\s+are)\s+)?on\s+low\s+life\b/i,
    exclude: ENEMY_CONDITION_RE,
    isActive: (s) => s.low_life_active,
  },
  {
    kind: "full_life",
    label: "Full Life",
    re: /\b(?:when|while|if)\s+(?:you(?:'re|\s+are)\s+)?on\s+full\s+life\b/i,
    exclude: /\bnot\s+on\s+full\s+life\b/i,
    isActive: (s) => s.full_life_active,
  },
  {
    kind: "blocked_recently",
    label: "Blocked Recently",
    re: /\bif\s+you(?:'ve|\s+have)\s+blocked\s+recently\b/i,
    isActive: (s) => s.block_active,
  },
  {
    kind: "stationary",
    label: "Stationary",
    re: /\bwhile\s+stationary\b/i,
    isActive: (s) => s.stationary_active,
  },
  {
    kind: "been_hit_recently",
    label: "Hit Recently",
    re: /\bif\s+you(?:'ve|\s+have)\s+been\s+hit\s+recently\b/i,
    isActive: (s) => s.been_hit_recently_active,
  },
  {
    kind: "not_been_hit_recently",
    label: "not Hit Recently",
    re: /\bif\s+you\s+haven'?t\s+been\s+hit\s+recently\b/i,
    isActive: (s) => s.not_been_hit_recently_active,
  },
  {
    kind: "surrounded",
    label: "Surrounded",
    re: /\bwhile\s+surrounded\b/i,
    isActive: (s) => s.surrounded_active,
  },
  {
    kind: "low_mana",
    label: "Low Mana",
    re: /\b(?:when|while|if)\s+(?:you(?:'re|\s+are)\s+)?on\s+low\s+mana\b/i,
    exclude: /\bnot\s+on\s+low\s+mana\b/i,
    isActive: (s) => s.low_mana_active,
  },
  {
    kind: "full_energy_shield",
    label: "Full Energy Shield",
    re: /\b(?:when|while|if)\s+(?:you(?:'re|\s+are)\s+)?on\s+full\s+energy\s+shield\b/i,
    exclude: /\bnot\s+on\s+full\s+energy\s+shield\b/i,
    isActive: (s) => s.full_energy_shield_active,
  },
  {
    kind: "low_energy_shield",
    label: "Low Energy Shield",
    re: /\b(?:when|while|if)\s+(?:you(?:'re|\s+are)\s+)?on\s+low\s+energy\s+shield\b/i,
    exclude: /\bnot\s+on\s+low\s+energy\s+shield\b/i,
    isActive: (s) => s.low_energy_shield_active,
  },
  {
    kind: "stunned_recently",
    label: "Stunned Recently",
    re: /\bif\s+you(?:'ve|\s+have)\s+been\s+(?:heavy\s+)?stunned\s+recently\b/i,
    isActive: (s) => s.stunned_recently_active,
  },
];

function configBool(cfg: Record<string, string | number | boolean>, key: string): boolean {
  const v = cfg[key];
  return v === true || v === "true" || v === 1;
}

/**
 * Infers which conditional passive states are genuinely active on a build so conditional-padding
 * bonuses (e.g. `Defiance`'s 80% Armour/Evasion when on Low Life) are not ranked ahead of
 * unconditional nodes when the build is not built/configured for that condition.
 */
export function resolveBuildConditionState(
  build: ParsedPobBuild,
  configOverrides: Record<string, string | number | boolean> = {},
  pack?: IndexedTreePack,
): BuildConditionState {
  const stats = build.stats ?? {};
  const cfg = { ...(build.config ?? {}), ...configOverrides };
  const activeGear = (build.items ?? []).filter((i) => !i.isSwap);
  const customMods = build.customMods ?? [];
  const itemText = (i: (typeof activeGear)[number]) => [...(i.implicits ?? []), ...(i.explicits ?? [])].join("\n");

  const hasCiNode = pack
    ? (build.passiveNodeIds ?? []).some((id) => pack.raw.nodes[String(id)]?.n === "Chaos Inoculation")
    : false;
  const is_ci =
    (stats.Life === 1 && (stats.EnergyShield ?? 0) > 0) || stats.ChaosInoculation === 1 || hasCiNode;

  const life = stats.Life ?? 0;
  const lifeUnreservedPct = stats.LifeUnreservedPercent ?? 0;
  const lifeReservedPct = stats.LifeReservedPercent ?? 0;
  const lifeUnreserved = stats.LifeUnreserved ?? 0;
  const hasReservedToLowLife =
    (lifeUnreservedPct > 0 && lifeUnreservedPct <= 35) ||
    lifeReservedPct >= 65 ||
    (life > 0 && lifeUnreserved > 0 && lifeUnreserved / life <= 0.35);
  const hasCowardsLegacy = activeGear.some((i) => /coward'?s\s+legacy/i.test(i.name));
  const hasExplicitLowLifeMod =
    activeGear.some((i) => LOW_LIFE_ENABLER_MOD_RE.test(itemText(i))) ||
    customMods.some((line) => LOW_LIFE_ENABLER_MOD_RE.test(line));
  const low_life_active = !is_ci && (hasReservedToLowLife || hasCowardsLegacy || hasExplicitLowLifeMod);
  const low_life_config_unverified = configBool(cfg, "conditionLowLife") && !low_life_active;

  const full_life_active = is_ci || (!low_life_active && configBool(cfg, "conditionFullLife"));

  const blockChance = stats.BlockChance ?? 0;
  const hasShieldOrBlock = activeGear.some(
    (i) => SHIELD_BASE_RE.test(i.base) || BLOCK_MOD_RE.test(itemText(i)),
  );
  const block_active = blockChance > 0 || hasShieldOrBlock;

  const manaUnreservedPct = stats.ManaUnreservedPercent ?? 0;
  const manaReservedPct = stats.ManaReservedPercent ?? 0;
  const low_mana_active =
    (manaUnreservedPct > 0 && manaUnreservedPct <= 35) ||
    manaReservedPct >= 65 ||
    configBool(cfg, "conditionLowMana");

  return {
    is_ci,
    low_life_active,
    low_life_config_unverified,
    full_life_active,
    block_active,
    stationary_active: configBool(cfg, "conditionStationary"),
    been_hit_recently_active: configBool(cfg, "conditionBeenHitRecently"),
    not_been_hit_recently_active: configBool(cfg, "conditionNotBeenHitRecently"),
    surrounded_active: configBool(cfg, "conditionSurrounded"),
    low_mana_active,
    full_energy_shield_active: configBool(cfg, "conditionFullEnergyShield"),
    low_energy_shield_active: configBool(cfg, "conditionLowEnergyShield"),
    stunned_recently_active:
      configBool(cfg, "conditionBeenStunnedRecently") || configBool(cfg, "conditionHeavyStunnedRecently"),
  };
}

/** Returns inactive conditional-padding metadata for a single stat line, or null if unconditional/active. */
export function detectConditionalStatLine(
  rawLine: string,
  conditionState: BuildConditionState,
): ConditionalStatMatch | null {
  const line = rawLine.replace(/\s+/g, " ").trim();
  if (!line) return null;
  for (const pat of CONDITIONAL_PATTERNS) {
    if (pat.exclude && pat.exclude.test(line)) continue;
    if (!pat.re.test(line)) continue;
    if (pat.isActive(conditionState)) return null;
    return { kind: pat.kind, label: pat.label, line };
  }
  return null;
}

function lineMatchesMetricRules(line: string, metric: TreeRankingMetric): boolean {
  for (const rule of METRIC_RULES[metric]) {
    if (rule.exclude && rule.exclude.test(line)) continue;
    if (rule.re.test(line)) return true;
  }
  return false;
}

function assessNodeConditionalPadding(
  stats: ReadonlyArray<string>,
  metrics: ReadonlyArray<TreeRankingMetric>,
  conditionState: BuildConditionState | undefined,
): { conditional_padding: true; conditional_note: string } | null {
  if (!conditionState || stats.length === 0) return null;
  const flagged: ConditionalStatMatch[] = [];
  for (const raw of stats) {
    const cond = detectConditionalStatLine(raw, conditionState);
    if (!cond) continue;
    if (metrics.some((m) => lineMatchesMetricRules(cond.line, m))) {
      flagged.push(cond);
    }
  }
  if (flagged.length === 0) return null;

  const hasUnverifiedLowLife =
    conditionState.low_life_config_unverified && flagged.some((f) => f.kind === "low_life");
  const labels = [...new Set(flagged.map((f) => f.label))];
  const quotes = flagged.slice(0, 2).map((f) => `"${f.line}"`).join("; ");
  const extra = flagged.length > 2 ? ` (+${flagged.length - 2} more)` : "";
  const note = `Conditional bonus excluded (${labels.join(", ")} not active on this build${hasUnverifiedLowLife ? "; PoB config ticks conditionLowLife without a verified Low-Life enabler" : ""}): ${quotes}${extra}`;
  return { conditional_padding: true, conditional_note: note };
}

/** Scores passive stat lines offline against a granular target metric. */
export function scoreStatsForMetric(
  stats: ReadonlyArray<string>,
  metric: TreeRankingMetric,
  conditionState?: BuildConditionState,
): { score: number; matched: string[]; skipped_conditional: ConditionalStatMatch[] } {
  const rules = METRIC_RULES[metric];
  let total = 0;
  const matched: string[] = [];
  const skipped_conditional: ConditionalStatMatch[] = [];

  for (const raw of stats) {
    const line = raw.replace(/\s+/g, " ").trim();
    if (!line) continue;
    const { mag, signedNegative } = lineNumericMagnitude(line);
    const hasReductionWord = /\b(reduced|less)\b/i.test(line);

    let bestRule: MetricRule | null = null;
    for (const rule of rules) {
      if (rule.exclude && rule.exclude.test(line)) continue;
      if (rule.re.test(line)) {
        bestRule = rule;
        break;
      }
    }
    if (!bestRule) continue;

    if (conditionState) {
      const cond = detectConditionalStatLine(line, conditionState);
      if (cond) {
        skipped_conditional.push(cond);
        continue;
      }
    }

    // A "reduced X" line is negative unless that rule marks reduction as beneficial (e.g. reduced damage taken).
    let sign = signedNegative ? -1 : 1;
    if (hasReductionWord) {
      sign = bestRule.reductionIsPositive ? (signedNegative ? -1 : 1) : -1;
    }
    // Cap raw flat magnitudes (e.g. "+60 to maximum Life") smoothly so % and flat stats stay comparable.
    const effectiveMag = Math.min(mag, 60);
    total += effectiveMag * bestRule.weight * sign;
    matched.push(line);
  }

  return { score: round2(total), matched, skipped_conditional };
}

/**
 * Finds allocated regular passive node IDs whose removal does NOT disconnect the remaining
 * allocated passive tree from the class start node (iterative O(V + E) Tarjan articulation points).
 * Class start nodes, quest rewards, ascendancy nodes, and occupied jewel sockets are pinned.
 */
export function findRemovableLeafNodes(
  allocatedIds: ReadonlyArray<number>,
  pack: IndexedTreePack,
  opts: { build?: ParsedPobBuild; occupiedSocketIds?: ReadonlySet<number> } = {},
): number[] {
  const adj = pack.raw.adj;
  if (!adj || Object.keys(adj).length === 0) return [];

  const classStartSet = new Set(pack.raw.classStartIds ?? []);
  const graphAllocated = new Set<number>();
  for (const id of allocatedIds) {
    if (!Number.isFinite(id) || id <= 0) continue;
    const node = pack.raw.nodes[String(id)];
    if (node?.q === 1) continue;
    if (node?.as === 1) continue;
    if (node && (node.k === "ascendancy" || Boolean(node.a))) continue;
    if (!adj[String(id)]) continue;
    graphAllocated.add(id);
  }
  if (graphAllocated.size === 0) return [];

  // Anchor connectivity at the class start node(s) in the allocated tree.
  let startRoots = [...graphAllocated].filter((id) => classStartSet.has(id));
  if (startRoots.length === 0 && opts.build?.className) {
    const wantedClass = opts.build.className.trim().toUpperCase();
    const byName = [...graphAllocated].filter((id) => pack.raw.nodes[String(id)]?.n?.trim().toUpperCase() === wantedClass);
    if (byName.length > 0) startRoots = byName;
  }
  if (startRoots.length === 0) {
    startRoots = [[...graphAllocated][0]!];
  }
  const rootSet = new Set(startRoots);

  // Compute the connected component containing startRoots.
  const inRootComp = new Set<number>();
  const initQueue: number[] = [];
  for (const r of startRoots) {
    if (!inRootComp.has(r)) {
      inRootComp.add(r);
      initQueue.push(r);
    }
  }
  let initHead = 0;
  while (initHead < initQueue.length) {
    const cur = initQueue[initHead++]!;
    for (const nbr of adj[String(cur)] ?? []) {
      if (graphAllocated.has(nbr) && !inRootComp.has(nbr)) {
        inRootComp.add(nbr);
        initQueue.push(nbr);
      }
    }
  }

  // Iterative Tarjan articulation-point pass in O(V + E) over `inRootComp` augmented with
  // a virtual super-root (-1) connected to every node in `startRoots`. A non-root node `id`
  // is removable iff deleting it keeps every remaining node in `inRootComp` reachable from
  // at least one node in `startRoots` (i.e. `id` is not an articulation point).
  const VIRTUAL_ROOT = -1;
  const getNeighbors = (u: number): ReadonlyArray<number> =>
    u === VIRTUAL_ROOT ? startRoots : (adj[String(u)] ?? []);

  const disc = new Map<number, number>();
  const low = new Map<number, number>();
  const parent = new Map<number, number>();
  const articulation = new Set<number>();
  let timer = 0;

  disc.set(VIRTUAL_ROOT, timer);
  low.set(VIRTUAL_ROOT, timer);
  timer++;
  parent.set(VIRTUAL_ROOT, VIRTUAL_ROOT);

  const stack: Array<{ u: number; nbrs: ReadonlyArray<number>; idx: number }> = [
    { u: VIRTUAL_ROOT, nbrs: getNeighbors(VIRTUAL_ROOT), idx: 0 },
  ];
  while (stack.length > 0) {
    const frame = stack[stack.length - 1]!;
    const u = frame.u;

    if (frame.idx < frame.nbrs.length) {
      const v = frame.nbrs[frame.idx++]!;
      if (v === u) continue;
      if (u !== VIRTUAL_ROOT && !inRootComp.has(v)) continue;
      if (!disc.has(v)) {
        parent.set(v, u);
        disc.set(v, timer);
        // Back-edge to VIRTUAL_ROOT for roots discovered via another root.
        low.set(v, u !== VIRTUAL_ROOT && rootSet.has(v) ? 0 : timer);
        timer++;
        stack.push({ u: v, nbrs: getNeighbors(v), idx: 0 });
      } else if (v !== parent.get(u)) {
        const curLow = low.get(u)!;
        const vDisc = disc.get(v)!;
        if (vDisc < curLow) low.set(u, vDisc);
      }
    } else {
      stack.pop();
      if (u !== VIRTUAL_ROOT) {
        const p = parent.get(u)!;
        const uLow = low.get(u)!;
        const pLow = low.get(p)!;
        if (uLow < pLow) low.set(p, uLow);
        if (p !== VIRTUAL_ROOT && uLow >= disc.get(p)!) {
          articulation.add(p);
        }
      }
    }
  }

  const removable: number[] = [];
  for (const id of inRootComp) {
    if (rootSet.has(id) || classStartSet.has(id)) continue;
    if (opts.occupiedSocketIds?.has(id)) continue;
    if (!articulation.has(id)) {
      removable.push(id);
    }
  }

  return removable.sort((a, b) => a - b);
}

function extractEngineMetric(stats: Record<string, number | undefined>, metric: TreeRankingMetric): number | null {
  switch (metric) {
    case "dps":
      return stats.FullDPS ?? stats.CombinedDPS ?? stats.TotalDPS ?? null;
    case "ehp":
      return stats.TotalEHP ?? null;
    case "life":
      return stats.Life ?? null;
    case "es":
      return stats.EnergyShield ?? null;
    case "phys_max_hit":
      return stats.PhysicalMaximumHitTaken ?? null;
    case "ele_max_hit": {
      const vals = [stats.FireMaximumHitTaken, stats.ColdMaximumHitTaken, stats.LightningMaximumHitTaken].filter(
        (v): v is number => typeof v === "number" && Number.isFinite(v),
      );
      return vals.length ? Math.min(...vals) : null;
    }
    case "dot_dps":
    case "bleed_dps":
    case "ignite_dps":
    case "poison_dps":
      return stats.TotalDotDPS ?? stats.CombinedDPS ?? null;
    case "crit": {
      const cc = stats.CritChance ?? 0;
      const cm = stats.CritMultiplier ?? 100;
      return cc * (cm / 100);
    }
    case "block":
      return stats.BlockChance ?? null;
    case "move_speed":
      return stats.MovementSpeedMod ?? null;
  }
}

function resolveEffectiveMetric(params: PlanNextTreeNodesInput): TreeRankingMetric {
  if (params.metric) return params.metric;
  if (params.focus === "ehp") return "ehp";
  return "dps";
}

function buildOfflineRespecCandidates(
  removableIds: number[],
  pack: IndexedTreePack,
  build: ParsedPobBuild,
  metric: TreeRankingMetric,
  limit: number,
): RespecCandidate[] {
  const candidates: RespecCandidate[] = removableIds.map((nodeId) => {
    const node = pack.raw.nodes[String(nodeId)];
    const resolved = node ? resolveNodeForBuild(nodeId, node, build) : { name: `Small Passive #${nodeId}`, stats: [] };
    const kind: BundledTreeNode["k"] = node?.k ?? "small";
    const { score, matched } = scoreStatsForMetric(resolved.stats, metric);
    const reason =
      score < 0
        ? `Negative ${metric} contribution (${score}) on removable ${kind} leaf node`
        : score === 0
          ? matched.length === 0
            ? `Off-metric removable ${kind} leaf node with no ${metric} stats`
            : `Zero net ${metric} stat score on removable ${kind} leaf node`
          : `Lowest ${metric} stat score (${score}) among removable leaf nodes`;
    return {
      node_id: nodeId,
      name: resolved.name || (kind === "jewel" ? "Jewel Socket" : `Node #${nodeId}`),
      kind,
      stats: resolved.stats,
      dps_delta_pct: null,
      ehp_delta_pct: null,
      metric_score: score,
      reason,
    };
  });

  // Sort weakest-first (lowest score first; small passives before notables/keystones on ties).
  const kindOrder: Record<BundledTreeNode["k"], number> = { small: 0, notable: 1, jewel: 2, keystone: 3, ascendancy: 4 };
  candidates.sort(
    (a, b) => a.metric_score - b.metric_score || kindOrder[a.kind] - kindOrder[b.kind] || a.node_id - b.node_id,
  );
  return candidates.slice(0, limit);
}

interface EngineWhatifResult {
  before: Record<string, number | undefined>;
  after: Record<string, number | undefined>;
}

async function computeRespecCandidates(
  cfg: ReturnType<typeof planSettings>,
  params: PlanNextTreeNodesInput,
  metric: TreeRankingMetric,
  opts: { env?: Record<string, string | undefined> },
): Promise<{ candidates: RespecCandidate[]; usedEngine: boolean }> {
  const pack = resolveTreePack({ dataPath: params.dataPath });
  const occupiedSocketIds = new Set<number>((cfg.build.jewels ?? []).map((j) => j.nodeId));
  const removableIds = findRemovableLeafNodes(cfg.allocatedIds, pack, { build: cfg.build, occupiedSocketIds });
  if (removableIds.length === 0) return { candidates: [], usedEngine: false };

  const offlinePool = buildOfflineRespecCandidates(removableIds, pack, cfg.build, metric, Math.max(cfg.limit, 12));
  if (!params.code_or_xml) return { candidates: offlinePool.slice(0, cfg.limit), usedEngine: false };

  const xml = decodePobCodeToXml(params.code_or_xml);
  const baseChanges = [
    ...(params.main_skill !== undefined && params.main_skill !== "" ? [{ kind: "mainSkill", group: params.main_skill }] : []),
    ...Object.entries(params.config ?? {}).map(([key, value]) => ({ kind: "config", key, value })),
  ];

  const evaluated: RespecCandidate[] = [];
  let usedEngine = false;
  for (const cand of offlinePool) {
    try {
      const res = await runOp<EngineWhatifResult>(
        "whatif",
        xml,
        { changes: [...baseChanges, { kind: "nodes", remove: [cand.node_id] }] },
        opts,
      );
      usedEngine = true;
      const beforeDps = res.before.FullDPS ?? res.before.CombinedDPS ?? res.before.TotalDPS ?? 0;
      const afterDps = res.after.FullDPS ?? res.after.CombinedDPS ?? res.after.TotalDPS ?? 0;
      const beforeEhp = res.before.TotalEHP ?? 0;
      const afterEhp = res.after.TotalEHP ?? 0;
      const dpsDeltaPct = round2(pct(afterDps, beforeDps));
      const ehpDeltaPct = round2(pct(afterEhp, beforeEhp));
      const beforeM = extractEngineMetric(res.before, metric);
      const afterM = extractEngineMetric(res.after, metric);
      // Higher loss on refund = larger positive value kept = worse respec candidate.
      // So metric_score = value lost by refunding (positive = hurts to remove; 0 or negative = safe/gain to remove).
      const lossPct = beforeM !== null && afterM !== null ? round2(-pct(afterM, beforeM)) : cand.metric_score;
      const reason =
        lossPct <= 0
          ? `Refunding causes zero or negative ${metric} loss (${dpsDeltaPct}% DPS, ${ehpDeltaPct}% EHP)`
          : `Low marginal ${metric} loss (${lossPct}% ${metric} lost; ${dpsDeltaPct}% DPS, ${ehpDeltaPct}% EHP on refund)`;
      evaluated.push({
        ...cand,
        dps_delta_pct: dpsDeltaPct,
        ehp_delta_pct: ehpDeltaPct,
        metric_score: lossPct,
        reason,
      });
    } catch {
      if (!usedEngine) {
        return { candidates: offlinePool.slice(0, cfg.limit), usedEngine: false };
      }
      evaluated.push(cand);
    }
  }

  evaluated.sort((a, b) => a.metric_score - b.metric_score || a.node_id - b.node_id);
  return { candidates: evaluated.slice(0, cfg.limit), usedEngine };
}

function planSettings(params: PlanNextTreeNodesInput) {
  const build = params.build ?? (params.code_or_xml ? parsePobBuild(params.code_or_xml) : null);
  if (!build) {
    throw new Error("poe2_pob_tree_next requires either `code_or_xml` or a parsed `build`.");
  }
  // Weapon Set passives are allocated too, even when a source lists them only per set.
  const ws1 = build.weaponSet1NodeIds ?? [];
  const ws2 = build.weaponSet2NodeIds ?? [];
  const ws3 = build.weaponSet3NodeIds ?? [];
  let packForState: IndexedTreePack | undefined;
  try {
    packForState = resolveTreePack({ dataPath: params.dataPath });
  } catch {
    packForState = undefined;
  }
  const conditionState = resolveBuildConditionState(build, params.config, packForState);
  return {
    build,
    conditionState,
    maxDistance: Math.max(1, Math.min(10, params.max_distance ?? 4)),
    focus: (params.focus ?? "balanced") as Focus,
    mode: (params.mode ?? "allocate") as TreeRankingMode,
    metric: params.metric,
    limit: Math.max(1, Math.min(40, params.limit ?? 12)),
    ws: params.weapon_set === 1 || params.weapon_set === 2 || params.weapon_set === 3 ? params.weapon_set : undefined,
    allocatedIds: [...new Set([...build.passiveNodeIds, ...ws1, ...ws2, ...ws3])],
    ws1Count: new Set(ws1).size,
    ws2Count: new Set(ws2).size,
    ws3Count: new Set(ws3).size,
    wsSets: {
      1: new Set(ws1),
      2: new Set(ws2),
      3: new Set(ws3),
    } as Record<1 | 2 | 3, Set<number>>,
    wsAllSet: new Set([...ws1, ...ws2, ...ws3]),
  };
}

function makeCandidate(
  cfg: ReturnType<typeof planSettings>,
  node: Pick<NextTreeNodeCandidate, "node_id" | "name" | "kind" | "stats" | "path_node_ids" | "path_names">,
  blocked: boolean,
  gain: { dps: number; ehp: number } | null,
  extra: Pick<NextTreeNodeCandidate, "attaches_to_weapon_set" | "global_points_needed"> = {},
): NextTreeNodeCandidate {
  const points = Math.max(1, node.path_node_ids.length);
  const globalOnly = node.kind !== "notable";
  const isBlocked = globalOnly && (blocked || cfg.ws !== undefined);
  const dpsPt = gain ? gain.dps / points : 0;
  const ehpPt = gain ? gain.ehp / points : 0;
  const value =
    cfg.focus === "dps"
      ? dpsPt + ehpPt * 0.25
      : cfg.focus === "ehp"
        ? ehpPt + dpsPt * 0.25
        : cfg.focus === "jewel"
          ? (node.kind === "jewel" ? 50 : 0) + dpsPt + ehpPt * 0.6
          : dpsPt + ehpPt * 0.7;
  const targetMetrics: TreeRankingMetric[] =
    cfg.metric !== undefined
      ? [cfg.metric]
      : cfg.focus === "ehp"
        ? ["ehp"]
        : cfg.focus === "dps"
          ? ["dps"]
          : ["dps", "ehp"];
  const conditional = assessNodeConditionalPadding(node.stats, targetMetrics, cfg.conditionState);
  const metricScore =
    cfg.metric !== undefined
      ? round2(
          gain && cfg.metric === "dps"
            ? dpsPt
            : gain && cfg.metric === "ehp"
              ? ehpPt
              : scoreStatsForMetric(node.stats, cfg.metric, cfg.conditionState).score / points,
        )
      : undefined;
  return {
    ...node,
    points_needed: points,
    estimated_dps_pct: gain ? round2(gain.dps) : null,
    estimated_ehp_pct: gain ? round2(gain.ehp) : null,
    dps_per_point_pct: gain ? round2(dpsPt) : null,
    ehp_per_point_pct: gain ? round2(ehpPt) : null,
    value_per_point: gain ? round2(value) : null,
    ...(metricScore !== undefined ? { metric_score: metricScore } : {}),
    ...(conditional ?? {}),
    ...extra,
    blocked_by_weapon_set: isBlocked,
    ...(isBlocked
      ? {
          block_reason: cfg.ws !== undefined
            ? `PoE2 forbids allocating ${node.kind === "jewel" ? "Jewel Sockets" : "Keystones"} with Weapon Set ${cfg.ws} points — use global passive points.`
            : `Nearest path crosses Weapon Set 1/2/3 passives; PoE2 requires an unbroken global passive path to allocate this ${node.kind === "jewel" ? "Jewel Socket" : "Keystone"}.`,
        }
      : {}),
  };
}

function finishPlan(
  cfg: ReturnType<typeof planSettings>,
  all: NextTreeNodeCandidate[],
  calculation: PlanNextTreeNodesResult["calculation"],
  warnings: string[] = [],
): PlanNextTreeNodesResult {
  const jewelFirst = (c: NextTreeNodeCandidate) => (cfg.focus === "jewel" && c.kind === "jewel" ? 1 : 0);
  const candidates = all.filter((c) => !c.blocked_by_weapon_set);
  const blocked = all.filter((c) => c.blocked_by_weapon_set);
  const rankTier = (c: NextTreeNodeCandidate): number => {
    const hasPositive =
      cfg.metric !== undefined
        ? (c.metric_score ?? 0) > 0 || (c.value_per_point ?? 0) > 0
        : calculation === "pob"
          ? (c.value_per_point ?? 0) > 0
          : cfg.focus === "ehp"
            ? scoreStatsForMetric(c.stats, "ehp", cfg.conditionState).score > 0
            : cfg.focus === "dps"
              ? scoreStatsForMetric(c.stats, "dps", cfg.conditionState).score > 0
              : scoreStatsForMetric(c.stats, "dps", cfg.conditionState).score > 0 ||
                scoreStatsForMetric(c.stats, "ehp", cfg.conditionState).score > 0;
    if (!hasPositive) return 0;
    return c.conditional_padding ? 1 : 2;
  };
  if (cfg.metric !== undefined) {
    candidates.sort(
      (a, b) =>
        jewelFirst(b) - jewelFirst(a) ||
        rankTier(b) - rankTier(a) ||
        (b.metric_score ?? 0) - (a.metric_score ?? 0) ||
        (b.value_per_point ?? 0) - (a.value_per_point ?? 0) ||
        a.points_needed - b.points_needed,
    );
  } else {
    candidates.sort(
      (a, b) =>
        jewelFirst(b) - jewelFirst(a) ||
        rankTier(b) - rankTier(a) ||
        (b.value_per_point ?? 0) - (a.value_per_point ?? 0) ||
        a.points_needed - b.points_needed,
    );
  }
  const conditionalFlagged = candidates.filter((c) => c.conditional_padding);
  if (conditionalFlagged.length > 0) {
    const sampleNames = conditionalFlagged.slice(0, 3).map((c) => c.name).join(", ");
    warnings.push(
      `${conditionalFlagged.length} candidate(s) with inactive conditional bonuses (${sampleNames}) were flagged \`conditional_padding: true\` and demoted below unconditional nodes.`,
    );
  }
  blocked.sort((a, b) => a.points_needed - b.points_needed || (b.value_per_point ?? 0) - (a.value_per_point ?? 0));
  if (blocked.length > 0) {
    warnings.push(
      `${blocked.length} nearby Jewel Socket / Keystone path(s) were flagged \`blocked_by_weapon_set: true\` because PoE2 requires global passive points for Jewel Sockets and Keystones.`,
    );
  }
  if (cfg.allocatedIds.length === 0) {
    warnings.push("Build contains 0 allocated passive node IDs; cannot compute reachable nodes.");
  }
  return {
    class_name: cfg.build.className,
    ascendancy: cfg.build.ascendancy,
    allocated_count: cfg.allocatedIds.length,
    weapon_set_1_count: cfg.ws1Count,
    weapon_set_2_count: cfg.ws2Count,
    weapon_set_3_count: cfg.ws3Count,
    max_distance: cfg.maxDistance,
    focus: cfg.focus,
    ...(cfg.mode !== "allocate" ? { mode: cfg.mode } : {}),
    ...(cfg.metric !== undefined ? { metric: cfg.metric } : {}),
    calculation,
    candidates: candidates.slice(0, cfg.limit),
    blocked_jewel_or_keystone_paths: blocked.slice(0, 10),
    warnings,
  };
}

/**
 * Pathing only (bundled `tree-1.0.json.gz`), no DPS/EHP: BFS shortest paths from allocated passives, enforcing PoE2's
 * rule that Jewel Sockets and Keystones require global passive points. `rankNextTreeNodes` adds real PoB numbers.
 */
export function planNextTreeNodes(params: PlanNextTreeNodesInput): PlanNextTreeNodesResult {
  const cfg = planSettings(params);
  const { build, maxDistance, allocatedIds, wsAllSet } = cfg;
  const pack = resolveTreePack({ dataPath: params.dataPath });
  if (!pack.raw.adj || Object.keys(pack.raw.adj).length === 0) {
    throw new Error("Bundled tree-1.0.json.gz does not contain passive graph adjacency (`adj`). Run `npm run extract:tree`.");
  }

  const allocatedSet = new Set(allocatedIds);
  const globalAllocated = allocatedIds.filter((id) => !wsAllSet.has(id));
  // If user didn't specify a tree at all, seed from class start node if known
  const effectiveGlobalStarts = globalAllocated.length > 0 ? globalAllocated : allocatedIds;
  const globalBfs = bfsReachable(effectiveGlobalStarts, allocatedSet, wsAllSet, pack, build, maxDistance, false);
  const fullStarts = cfg.ws !== undefined ? [...globalAllocated, ...cfg.wsSets[cfg.ws]] : allocatedIds;
  const forbiddenOtherWs =
    cfg.ws !== undefined
      ? new Set<number>([...wsAllSet].filter((id) => !cfg.wsSets[cfg.ws!].has(id)))
      : new Set<number>();
  const fullBfs = bfsReachable(fullStarts, allocatedSet, forbiddenOtherWs, pack, build, maxDistance, false);

  const all: NextTreeNodeCandidate[] = [];
  for (const [nodeId, rawReach] of fullBfs.entries()) {
    if (allocatedSet.has(nodeId)) continue;
    const node = pack.raw.nodes[String(nodeId)];
    if (!node) continue;
    if (node.k !== "notable" && node.k !== "keystone" && node.k !== "jewel" && node.js !== 1) continue;

    const kind: NextTreeNodeCandidate["kind"] =
      node.k === "jewel" || node.js === 1 ? "jewel" : node.k === "keystone" ? "keystone" : "notable";
    const resolved = resolveNodeForBuild(nodeId, node, build);
    const globalReach = globalBfs.get(nodeId);
    const reach = kind !== "notable" && globalReach ? globalReach : rawReach;

    all.push(
      makeCandidate(
        cfg,
        {
          node_id: nodeId,
          name: resolved.name || (kind === "jewel" ? "Jewel Socket" : `Node #${nodeId}`),
          kind,
          stats: resolved.stats,
          path_node_ids: reach.path,
          path_names: reach.path.map((pid) => {
            const pn = pack.raw.nodes[String(pid)];
            return pn ? resolveNodeForBuild(pid, pn, build).name : `Small Passive #${pid}`;
          }),
        },
        !globalReach && rawReach.distance > 0,
        null,
      ),
    );
  }

  return finishPlan(cfg, all, "pathing_only");
}

interface EnginePassives {
  base: { dps: number; ehp: number };
  main_skill?: string;
  main_socket_group?: number;
  active_weapon_set: number;
  inactive_only: number;
  nodes: Array<{
    id: number;
    name: string;
    kind: NextTreeNodeCandidate["kind"];
    lines?: string[] | Record<string, never>;
    path_ids: number[];
    path_names: string[];
    weapon_set?: number;
    global_points?: number;
    blocked: boolean;
    stats: { dps: number; ehp: number };
  }>;
}

const engineCache = new Map<string, EnginePassives>();

/**
 * Nearby Notables, Keystones and Jewel Sockets ranked by what Path of Building calculates for each one plus its
 * shortest path. Without a working engine it falls back to `planNextTreeNodes` and says so; it never estimates.
 */
export async function rankNextTreeNodes(
  params: PlanNextTreeNodesInput,
  opts: { env?: Record<string, string | undefined> } = {},
): Promise<PlanNextTreeNodesResult> {
  const cfg = planSettings(params);
  const effectiveMetric = resolveEffectiveMetric(params);

  if (cfg.mode === "respec") {
    const respec = await computeRespecCandidates(cfg, params, effectiveMetric, opts);
    const warnings: string[] = [];
    if (!respec.usedEngine) {
      warnings.push(
        `Respec candidates ranked offline by ${effectiveMetric} stat relevance (Path of Building engine not run; DPS/EHP deltas are null).`,
      );
    }
    return {
      class_name: cfg.build.className,
      ascendancy: cfg.build.ascendancy,
      allocated_count: cfg.allocatedIds.length,
      weapon_set_1_count: cfg.ws1Count,
      weapon_set_2_count: cfg.ws2Count,
      weapon_set_3_count: cfg.ws3Count,
      max_distance: cfg.maxDistance,
      focus: cfg.focus,
      mode: "respec",
      metric: effectiveMetric,
      calculation: respec.usedEngine ? "pob" : "pathing_only",
      ...(params.config && Object.keys(params.config).length ? { config: params.config } : {}),
      candidates: [],
      blocked_jewel_or_keystone_paths: [],
      respec_candidates: respec.candidates,
      warnings,
    };
  }

  // Headless PoB2 `passives` op only simulates Weapon Sets 1 and 2; fall back cleanly to graph/pathing for WS3.
  if (cfg.ws === 3) {
    const plan = planNextTreeNodes(params);
    plan.warnings.unshift(
      'Weapon Set 3 (Master at Arms / Manifold Master) is not simulated by headless PoB2 passives op (supports Weapon Sets 1 and 2 only); fell back to bundled graph/pathing for WS3 (calculation: "pathing_only", DPS/EHP deltas are null).',
    );
    if (cfg.mode === "both") {
      const respec = await computeRespecCandidates(cfg, params, effectiveMetric, opts);
      return {
        ...plan,
        mode: "both",
        metric: effectiveMetric,
        respec_candidates: respec.candidates,
      };
    }
    return plan;
  }

  let raw: EnginePassives;
  try {
    if (!params.code_or_xml) throw new Error("no build XML to calculate");
    const xml = decodePobCodeToXml(params.code_or_xml);
    const config = Object.entries(params.config ?? {});
    const changes = [
      ...(params.main_skill !== undefined && params.main_skill !== "" ? [{ kind: "mainSkill", group: params.main_skill }] : []),
      ...config.map(([key, value]) => ({ kind: "config", key, value })),
    ];
    const args = { maxDistance: cfg.maxDistance, weaponSet: cfg.ws, ...(changes.length ? { changes } : {}) };
    const key = `${JSON.stringify(args)}\n${xml}`;
    raw = engineCache.get(key) ?? (await runOp<EnginePassives>("passives", xml, args, opts));
    engineCache.set(key, raw);
    if (engineCache.size > 8) engineCache.delete(engineCache.keys().next().value!);
  } catch (e) {
    const plan = planNextTreeNodes(params);
    plan.warnings.unshift(
      `No DPS/EHP numbers: Path of Building did not run (${e instanceof Error ? e.message : String(e)}). Candidates are listed by path length only.`,
    );
    if (cfg.mode === "both") {
      const respec = await computeRespecCandidates(cfg, params, effectiveMetric, opts);
      return {
        ...plan,
        mode: "both",
        metric: effectiveMetric,
        respec_candidates: respec.candidates,
      };
    }
    return plan;
  }

  const all = list<EnginePassives["nodes"][number]>(raw.nodes).map((n) =>
    makeCandidate(
      cfg,
      { node_id: n.id, name: n.name, kind: n.kind, stats: list<string>(n.lines), path_node_ids: n.path_ids, path_names: n.path_names },
      n.blocked,
      { dps: pct(n.stats.dps, raw.base.dps), ehp: pct(n.stats.ehp, raw.base.ehp) },
      {
        ...(n.weapon_set ? { attaches_to_weapon_set: n.weapon_set } : {}),
        ...(n.global_points ? { global_points_needed: n.global_points } : {}),
      },
    ),
  );
  const warnings: string[] = [];
  if (raw.base.dps <= 0) warnings.push("The build's main skill deals no DPS in Path of Building, so every DPS change reads 0.");
  if (cfg.ws !== undefined && cfg.ws !== raw.active_weapon_set) {
    warnings.push(`DPS/EHP are calculated as if each passive applied to the main skill; Weapon Set ${cfg.ws} points apply only while set ${cfg.ws} is in use.`);
  }
  if (raw.inactive_only > 0) {
    const other = (cfg.ws ?? raw.active_weapon_set) === 1 ? 2 : 1;
    warnings.push(
      `${raw.inactive_only} Notable(s) are only close via Weapon Set ${other} passives, which add nothing while the other set is in use, so they are not listed. Pass weapon_set: ${other} to see them.`,
    );
  }
  if (all.some((c) => c.attaches_to_weapon_set && !c.blocked_by_weapon_set)) {
    warnings.push(
      "Candidates with `attaches_to_weapon_set` continue from that set's passives: take them with that set's points, or see `global_points_needed` for global points.",
    );
  }
  const plan = finishPlan(cfg, all, "pob", warnings);
  const respec = cfg.mode === "both" ? await computeRespecCandidates(cfg, params, effectiveMetric, opts) : undefined;
  return {
    ...plan,
    ...(cfg.mode !== "allocate" ? { mode: cfg.mode } : {}),
    ...(cfg.metric !== undefined ? { metric: cfg.metric } : {}),
    ...(raw.main_skill ? { main_skill: raw.main_skill } : {}),
    ...(typeof raw.main_socket_group === "number" ? { main_socket_group: raw.main_socket_group } : {}),
    ...(params.config && Object.keys(params.config).length ? { config: params.config } : {}),
    base_dps: Math.round(raw.base.dps),
    base_ehp: Math.round(raw.base.ehp),
    ...(respec ? { respec_candidates: respec.candidates } : {}),
  };
}

export interface FindShortestPassivePathInput {
  start: string | number;
  targets: Array<string | number>;
  dataPath?: string;
}

export interface PassivePathLeg {
  target_node_id: number;
  target_name: string;
  points_added: number;
  path_node_ids: number[];
  path_names: string[];
}

export interface FindShortestPassivePathResult {
  start_node_id: number;
  total_points_required: number;
  allocated_node_ids: number[];
  notables_and_keystones_passed: Array<{ id: number; name: string; kind: "notable" | "keystone" }>;
  legs: PassivePathLeg[];
}

function resolveTreeNodeIdByRef(ref: string | number, pack: IndexedTreePack, role: "start" | "target"): number {
  const { raw, smallIdSet } = pack;
  if (typeof ref === "number" || /^\d+$/.test(String(ref).trim())) {
    const id = typeof ref === "number" ? ref : Number(String(ref).trim());
    if (Number.isInteger(id) && id > 0 && (raw.nodes[String(id)] || smallIdSet.has(id) || raw.adj?.[String(id)])) {
      return id;
    }
    throw new Error(`Unresolved passive tree ${role} node ID: ${String(ref)}`);
  }

  const wanted = String(ref).trim().toLowerCase();
  if (!wanted) {
    throw new Error(`Unresolved passive tree ${role} node name: empty string`);
  }

  const classStartSet = new Set(raw.classStartIds ?? []);
  let bestId: number | null = null;
  let bestScore = -1;

  for (const [idStr, node] of Object.entries(raw.nodes)) {
    if (!node.n || node.n.trim().toLowerCase() !== wanted) continue;
    const id = Number(idStr);
    let score = 0;
    if (role === "start" && classStartSet.has(id)) score += 100;
    if (node.k !== "ascendancy" && !node.a) score += 20;
    if (node.q !== 1) score += 10;
    if (node.k === "keystone") score += 4;
    else if (node.k === "notable") score += 3;
    else if (node.k === "jewel") score += 2;
    if (score > bestScore || (score === bestScore && (bestId === null || id < bestId))) {
      bestId = id;
      bestScore = score;
    }
  }

  if (bestId === null) {
    throw new Error(`Unresolved passive tree ${role} node name: "${String(ref)}"`);
  }
  return bestId;
}

/**
 * Multi-target passive tree Steiner-approximation pathing via greedy multi-source BFS over
 * `resolveTreePack()`'s `adj` graph. Blocks traversal through non-goal ascendancy nodes
 * (`k === "ascendancy"` / `a`), quest nodes (`q === 1`), and other classes' start nodes.
 */
export function findShortestPassivePath(params: FindShortestPassivePathInput): FindShortestPassivePathResult {
  const pack = resolveTreePack({ dataPath: params.dataPath });
  const adj = pack.raw.adj;
  if (!adj || Object.keys(adj).length === 0) {
    throw new Error("Bundled tree-1.0.json.gz does not contain passive graph adjacency (`adj`). Run `npm run extract:tree`.");
  }

  const startId = resolveTreeNodeIdByRef(params.start, pack, "start");
  const targetIds = params.targets.map((t) => resolveTreeNodeIdByRef(t, pack, "target"));
  const uniqueTargetIds = [...new Set(targetIds)];
  const classStartSet = new Set(pack.raw.classStartIds ?? []);

  const nodeName = (id: number): string => {
    const n = pack.raw.nodes[String(id)];
    return n?.n?.trim() || `Small Passive #${id}`;
  };
  const isBlockedTransitNode = (id: number, node: BundledTreeNode | undefined): boolean => {
    if (id === startId) return false;
    if (classStartSet.has(id)) return true;
    if (!node) return false;
    return node.k === "ascendancy" || Boolean(node.a) || node.q === 1;
  };

  const treeSet = new Set<number>([startId]);
  const remaining = new Set<number>(uniqueTargetIds.filter((id) => id !== startId));
  const allocatedIds: number[] = [];
  const legs: PassivePathLeg[] = [];

  // Record a 0-point leg if the caller explicitly included the start node as a target.
  if (uniqueTargetIds.includes(startId)) {
    legs.push({
      target_node_id: startId,
      target_name: nodeName(startId),
      points_added: 0,
      path_node_ids: [],
      path_names: [],
    });
  }

  while (remaining.size > 0) {
    const parent = new Map<number, number | null>();
    const queue: number[] = [];
    for (const id of treeSet) {
      // Do not expand out of non-start ascendancy / quest / other-class-start nodes
      if (id !== startId && isBlockedTransitNode(id, pack.raw.nodes[String(id)])) continue;
      parent.set(id, null);
      queue.push(id);
    }

    let head = 0;
    let foundTarget: number | null = null;
    while (head < queue.length && foundTarget === null) {
      const cur = queue[head++]!;
      const neighbors = adj[String(cur)] ?? [];
      for (const nbr of neighbors) {
        if (parent.has(nbr)) continue;
        const nbrNode =
          pack.raw.nodes[String(nbr)] ?? (pack.smallIdSet.has(nbr) ? ({ n: "Small Passive", k: "small" } as BundledTreeNode) : undefined);
        if (!nbrNode) continue;

        const isGoal = remaining.has(nbr);
        if (!isGoal && isBlockedTransitNode(nbr, nbrNode)) continue;
        // Other classes' start nodes can never be traversed even if something odd happens
        if (classStartSet.has(nbr) && nbr !== startId && !isGoal) continue;

        parent.set(nbr, cur);
        if (isGoal) {
          foundTarget = nbr;
          break;
        }
        queue.push(nbr);
      }
    }

    if (foundTarget === null) {
      const unreachable = [...remaining].map((id) => `${nodeName(id)} (#${id})`).join(", ");
      throw new Error(`No valid passive tree path from ${nodeName(startId)} (#${startId}) to target(s): ${unreachable}`);
    }

    // Reconstruct path from tree boundary (exclusive) to foundTarget (inclusive)
    const revPath: number[] = [];
    let cursor: number | null = foundTarget;
    while (cursor !== null && !treeSet.has(cursor)) {
      revPath.push(cursor);
      cursor = parent.get(cursor) ?? null;
    }
    revPath.reverse();

    for (const id of revPath) {
      treeSet.add(id);
      allocatedIds.push(id);
    }
    remaining.delete(foundTarget);

    legs.push({
      target_node_id: foundTarget,
      target_name: nodeName(foundTarget),
      points_added: revPath.length,
      path_node_ids: revPath,
      path_names: revPath.map(nodeName),
    });

    // If any other remaining target lay directly on this leg, mark it reached with 0 additional points.
    for (const id of revPath) {
      if (id !== foundTarget && remaining.has(id)) {
        remaining.delete(id);
        legs.push({
          target_node_id: id,
          target_name: nodeName(id),
          points_added: 0,
          path_node_ids: [],
          path_names: [],
        });
      }
    }
  }

  const notables_and_keystones_passed: FindShortestPassivePathResult["notables_and_keystones_passed"] = [];
  for (const id of allocatedIds) {
    const node = pack.raw.nodes[String(id)];
    if (node && (node.k === "notable" || node.k === "keystone")) {
      notables_and_keystones_passed.push({
        id,
        name: node.n,
        kind: node.k,
      });
    }
  }

  return {
    start_node_id: startId,
    total_points_required: allocatedIds.length,
    allocated_node_ids: allocatedIds,
    notables_and_keystones_passed,
    legs,
  };
}
