import { existsSync, readFileSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { RE2JS } from "re2js";
import {
  decodePobCodeToXml,
  findAllXmlElements,
  findXmlElement,
  getXmlAttr,
  parsePobXml,
  unwrapBuildInput,
} from "./parser.js";
import {
  DEFAULT_WS_REGULAR_BUDGET,
  MANIFOLD_MASTER_BONUS_WS_POINTS,
  MANIFOLD_MASTER_NODE_ID,
  resolveTreePack,
  type BundledTreeNode,
  type BundledTreePack,
} from "./tree.js";

const MAX_BASE_XML_BYTES = 10 * 1024 * 1024;

export type TreeBuilderWsScope = "ws1" | "ws2" | "ws3";
export type TreeBuilderScope = "global" | TreeBuilderWsScope;

export interface FreshPassiveTreeInput {
  /** Class name (e.g. "Duelist"). Optional when `base_code_or_xml` provides it. */
  class_name?: string;
  /** Ascendancy name (e.g. "Master at Arms"). Optional when `base_code_or_xml` provides it. */
  ascendancy?: string;
  /** Character level (1–100) used for exact PoE2 1.0 passive point cap calculation. Inferred from `base_code_or_xml` when omitted. */
  level?: number;
  targets: Array<string | number>;
  weapon_set_1_targets?: Array<string | number>;
  weapon_set_2_targets?: Array<string | number>;
  weapon_set_3_targets?: Array<string | number>;
  max_global_points?: number;
  max_weapon_set_points?: number;
  exclude_nodes?: Array<string | number>;
  preferred_attribute?: "str" | "dex" | "int";
  search_stat?: string;
  /** Optional raw PoB2 XML, PoB2 export code, or local `.xml` path (when `allowLocalFiles` is true) to splice the active `<Spec>` into. */
  base_code_or_xml?: string;
  /** Allow reading `base_code_or_xml` from the local filesystem. Defaults to `false`. */
  allowLocalFiles?: boolean;
  dataPath?: string;
}

export interface ResolvedTargetEntry {
  input: string;
  node_id: number;
  name: string;
  kind: BundledTreeNode["k"] | "class_start";
  scope: TreeBuilderScope;
  points_added: number;
  promoted_from?: TreeBuilderWsScope;
}

export interface PointBudgetBreakdown {
  level?: number;
  /** Default 24, or 30 for Master at Arms / Manifold Master (#50042). */
  max_weapon_set_points: number;
  /** Regular passive points spent in the Global tree (excludes class start, quest, ascendancy, and free nodes). */
  global_regular_points: number;
  ws1_points: number;
  ws2_points: number;
  ws3_points: number;
  /** `global_regular_points + Math.max(ws1_points, ws2_points, ws3_points)` (weapon sets reuse the same regular point pool). */
  total_regular_points_used: number;
  /** PoE2 1.0 formula: `(level - 1) + 24` (assumes all 24 campaign/endgame passive skill book quest points). */
  regular_points_cap?: number;
  /** `regular_points_cap - total_regular_points_used` (negative means over cap). */
  points_remaining?: number;
  /** True when all WS budgets are respected, WS3 has Manifold Master / Master at Arms, and total points fit within `regular_points_cap` (when known). */
  legal: boolean;
}

export interface NearbyStatMatch {
  node_id: number;
  name: string;
  kind: BundledTreeNode["k"];
  stats: string[];
  distance_from_global: number;
  already_allocated: boolean;
}

export interface FreshPassiveTreeResult {
  class_name: string;
  start_node_id: number;
  ascendancy?: string;
  preferred_attribute?: "str" | "dex" | "int";
  global_nodes: number[];
  global_point_count: number;
  attribute_travel_nodes: number[];
  weapon_set_1_nodes: number[];
  ws1_point_count: number;
  weapon_set_2_nodes: number[];
  ws2_point_count: number;
  weapon_set_3_nodes: number[];
  ws3_point_count: number;
  max_weapon_set_points: number;
  point_budget: PointBudgetBreakdown;
  preserved_ascendancy_nodes?: number[];
  preserved_quest_nodes?: number[];
  resolved_targets: ResolvedTargetEntry[];
  unresolved_targets: string[];
  dropped_targets: string[];
  over_budget_by: number;
  warnings: string[];
  stat_matches?: NearbyStatMatch[];
  connectivity_verified: boolean;
  pob_spec_xml: string;
  /** Full PoB2 XML with the active `<Spec>` replaced when `base_code_or_xml` is provided. */
  patched_xml?: string;
}

/**
 * Class start node IDs verified against `data/tree-1.0.json.gz` adjacency.
 */
const CLASS_START_FALLBACK_BY_NAME: Readonly<Record<string, number>> = {
  monk: 44683,
  shadow: 44683,
  six: 44683,
  warrior: 47175,
  marauder: 47175,
  ranger: 50459,
  huntress: 50459,
  mercenary: 50986,
  duelist: 50986,
  witch: 54447,
  sorceress: 54447,
  druid: 61525,
  templar: 61525,
};

interface ClassMeta {
  className: string;
  integerId: number;
  ascendancies: string[];
  startNodeId: number;
}

interface AscendancyMeta {
  ascendancy: string;
  className: string;
  integerId: number;
  ascendClassId: number;
  startNodeId: number;
}

interface BuilderGraphCache {
  denseCount: number;
  nodeIdToIdx: Map<number, number>;
  idxToNodeId: Int32Array;
  denseAdj: Int32Array[];
  isKeystone: Uint8Array;
  isJewelSocket: Uint8Array;
  isNotable: Uint8Array;
  isAttrTravel: Uint8Array;
  classStartSet: Set<number>;
  classStartIdxs: Int32Array;
  nameToIds: Map<string, number[]>;
  lowerNames: Array<{ id: number; nameLower: string }>;
  classByLower: Map<string, ClassMeta>;
  ascByLower: Map<string, AscendancyMeta>;
}

const builderCache = new WeakMap<BundledTreePack, BuilderGraphCache>();

function isMasteryOrCluster(node: BundledTreeNode): boolean {
  const rec = node as BundledTreeNode & { m?: unknown };
  if (rec.m) return true;
  const k = node.k as string;
  return k === "mastery" || k === "cluster";
}

function isLegalMainTreeNode(node: BundledTreeNode | undefined): boolean {
  if (!node) return false;
  if (node.k === "ascendancy" || node.a || node.as === 1) return false;
  if (node.q === 1) return false;
  if (isMasteryOrCluster(node)) return false;
  return true;
}

function isJewelSocketNode(node: BundledTreeNode | undefined): boolean {
  return Boolean(node && (node.k === "jewel" || node.js === 1));
}

function isKeystoneNode(node: BundledTreeNode | undefined): boolean {
  return Boolean(node && node.k === "keystone");
}

function isAttributeTravelNode(node: BundledTreeNode | undefined): boolean {
  if (!node || node.k !== "small") return false;
  const nameLower = (node.n ?? "").trim().toLowerCase();
  if (nameLower === "attribute") return true;
  return (node.s ?? []).some((line) => /\+?\d+\s+to\s+any\s+attribute/i.test(line));
}

function kindPriority(node: BundledTreeNode | undefined): number {
  if (!node) return 0;
  if (node.k === "keystone") return 4;
  if (node.k === "notable") return 3;
  if (isJewelSocketNode(node)) return 2;
  return 1;
}

function getBuilderCache(pack: BundledTreePack): BuilderGraphCache {
  const cached = builderCache.get(pack);
  if (cached) return cached;

  const classStartSet = new Set<number>(pack.classStartIds ?? Object.values(CLASS_START_FALLBACK_BY_NAME));
  const ascStartByLower = new Map<string, number>();

  for (const startId of classStartSet) {
    for (const nbrId of pack.adj?.[String(startId)] ?? []) {
      const nb = pack.nodes[String(nbrId)];
      if (nb?.a) ascStartByLower.set(nb.a.trim().toLowerCase(), startId);
    }
  }

  const classByLower = new Map<string, ClassMeta>();
  const ascByLower = new Map<string, AscendancyMeta>();

  for (const [className, info] of Object.entries(pack.classes ?? {})) {
    let startNodeId: number | undefined;
    for (const asc of info.ascendancies ?? []) {
      const found = ascStartByLower.get(asc.trim().toLowerCase());
      if (found !== undefined) {
        startNodeId = found;
        break;
      }
    }
    if (startNodeId === undefined) {
      startNodeId = CLASS_START_FALLBACK_BY_NAME[className.trim().toLowerCase()];
    }
    if (startNodeId === undefined) continue;

    const meta: ClassMeta = {
      className,
      integerId: info.integerId,
      ascendancies: info.ascendancies ?? [],
      startNodeId,
    };
    classByLower.set(className.trim().toLowerCase(), meta);

    (info.ascendancies ?? []).forEach((asc, idx) => {
      ascByLower.set(asc.trim().toLowerCase(), {
        ascendancy: asc,
        className,
        integerId: info.integerId,
        ascendClassId: idx + 1,
        startNodeId: startNodeId!,
      });
    });
  }

  const traversableIds: number[] = [];
  const nameToIds = new Map<string, number[]>();
  const lowerNames: Array<{ id: number; nameLower: string }> = [];

  for (const [idStr, node] of Object.entries(pack.nodes ?? {})) {
    if (!isLegalMainTreeNode(node)) continue;
    const id = Number(idStr);
    if (!Number.isInteger(id) || id <= 0) continue;
    traversableIds.push(id);
  }
  traversableIds.sort((a, b) => a - b);

  const nodeIdToIdx = new Map<number, number>();
  const denseCount = traversableIds.length;
  const idxToNodeId = Int32Array.from(traversableIds);
  const isKeystone = new Uint8Array(denseCount);
  const isJewelSocket = new Uint8Array(denseCount);
  const isNotable = new Uint8Array(denseCount);
  const isAttrTravel = new Uint8Array(denseCount);
  const classStartIdxsList: number[] = [];

  for (let i = 0; i < denseCount; i++) {
    const id = idxToNodeId[i]!;
    nodeIdToIdx.set(id, i);
    const node = pack.nodes[String(id)]!;
    if (classStartSet.has(id)) classStartIdxsList.push(i);
    if (isKeystoneNode(node)) isKeystone[i] = 1;
    if (isJewelSocketNode(node)) isJewelSocket[i] = 1;
    if (node.k === "notable") isNotable[i] = 1;
    if (isAttributeTravelNode(node)) isAttrTravel[i] = 1;

    const nameLower = (node.n ?? "").trim().toLowerCase();
    if (nameLower) {
      lowerNames.push({ id, nameLower });
      const list = nameToIds.get(nameLower);
      if (list) list.push(id);
      else nameToIds.set(nameLower, [id]);
    }
  }

  for (const list of nameToIds.values()) {
    list.sort((a, b) => kindPriority(pack.nodes[String(b)]) - kindPriority(pack.nodes[String(a)]) || a - b);
  }

  // Symmetrize undirected adjacency list and sort neighbor indices by ascending node ID for deterministic BFS.
  const adjSets: Array<Set<number>> = Array.from({ length: denseCount }, () => new Set<number>());
  const rawAdj = pack.adj ?? {};
  for (let i = 0; i < denseCount; i++) {
    const id = idxToNodeId[i]!;
    for (const nbrId of rawAdj[String(id)] ?? []) {
      const nbrIdx = nodeIdToIdx.get(nbrId);
      if (nbrIdx === undefined || nbrIdx === i) continue;
      adjSets[i]!.add(nbrIdx);
      adjSets[nbrIdx]!.add(i);
    }
  }
  const denseAdj: Int32Array[] = adjSets.map((set) => {
    const sorted = [...set].sort((a, b) => idxToNodeId[a]! - idxToNodeId[b]!);
    return Int32Array.from(sorted);
  });

  const built: BuilderGraphCache = {
    denseCount,
    nodeIdToIdx,
    idxToNodeId,
    denseAdj,
    isKeystone,
    isJewelSocket,
    isNotable,
    isAttrTravel,
    classStartSet,
    classStartIdxs: Int32Array.from(classStartIdxsList),
    nameToIds,
    lowerNames,
    classByLower,
    ascByLower,
  };
  builderCache.set(pack, built);
  return built;
}

function resolveClassStart(
  classNameInput: string,
  ascendancyInput: string | undefined,
  cache: BuilderGraphCache,
  warnings: string[],
): { className: string; integerId: number; ascendClassId: number; ascendancy?: string; startNodeId: number } {
  const rawClass = (classNameInput ?? "").trim();
  const classLower = rawClass.toLowerCase();
  const rawAsc = ascendancyInput?.trim();
  const ascLower = rawAsc?.toLowerCase();

  let classMeta = cache.classByLower.get(classLower);
  if (!classMeta && classLower === "marauder") classMeta = cache.classByLower.get("warrior");
  if (!classMeta && classLower === "templar") classMeta = cache.classByLower.get("druid");
  if (!classMeta && classLower === "six") classMeta = cache.classByLower.get("monk");

  const ascMeta = ascLower ? cache.ascByLower.get(ascLower) : undefined;

  if (!classMeta && ascMeta) {
    classMeta = cache.classByLower.get(ascMeta.className.toLowerCase());
  }

  if (!classMeta) {
    const fallbackStart = CLASS_START_FALLBACK_BY_NAME[classLower];
    if (fallbackStart !== undefined && cache.nodeIdToIdx.has(fallbackStart)) {
      return {
        className: rawClass || "Unknown",
        integerId: 0,
        ascendClassId: 0,
        ...(rawAsc ? { ascendancy: rawAsc } : {}),
        startNodeId: fallbackStart,
      };
    }
    const valid = [...cache.classByLower.values()].map((c) => c.className).sort().join(", ");
    throw new Error(`Unknown PoE2 class "${rawClass}". Valid classes: ${valid}.`);
  }

  let ascendClassId = 0;
  let resolvedAsc: string | undefined;
  if (rawAsc) {
    if (ascMeta && ascMeta.className.toLowerCase() === classMeta.className.toLowerCase()) {
      ascendClassId = ascMeta.ascendClassId;
      resolvedAsc = ascMeta.ascendancy;
    } else if (ascMeta) {
      warnings.push(
        `Ascendancy "${rawAsc}" belongs to ${ascMeta.className}, not ${classMeta.className}; using ${classMeta.className} start node (#${classMeta.startNodeId}) with ascendClassId=0.`,
      );
      resolvedAsc = rawAsc;
    } else {
      warnings.push(
        `Ascendancy "${rawAsc}" was not found for ${classMeta.className}; emitting ascendClassId=0 in PoB <Spec>.`,
      );
      resolvedAsc = rawAsc;
    }
  }

  return {
    className: classMeta.className,
    integerId: classMeta.integerId,
    ascendClassId,
    ...(resolvedAsc ? { ascendancy: resolvedAsc } : {}),
    startNodeId: classMeta.startNodeId,
  };
}

interface ResolvedRef {
  input: string;
  id: number;
  idx: number;
  name: string;
  kind: BundledTreeNode["k"] | "class_start";
}

function resolveNodeRef(
  raw: string | number,
  pack: BundledTreePack,
  cache: BuilderGraphCache,
  startNodeId: number,
  opts: { allowWarning?: boolean; warnings?: string[] } = {},
): { resolved: ResolvedRef | null; reason?: string } {
  const inputStr = String(raw).trim();
  if (!inputStr) return { resolved: null, reason: "Empty target." };

  const finalize = (id: number): { resolved: ResolvedRef | null; reason?: string } => {
    const node = pack.nodes[String(id)];
    if (!node) return { resolved: null, reason: `Node #${id} does not exist in tree-1.0.` };
    if (!isLegalMainTreeNode(node)) {
      if (node.k === "ascendancy" || node.a || node.as === 1) {
        return { resolved: null, reason: `Node "${node.n}" (#${id}) is an Ascendancy node and cannot be routed on the main tree.` };
      }
      if (node.q === 1) {
        return { resolved: null, reason: `Node "${node.n}" (#${id}) is a quest reward passive and is not on the tree graph.` };
      }
      return { resolved: null, reason: `Node "${node.n}" (#${id}) is not traversable on the main passive tree.` };
    }
    if (cache.classStartSet.has(id) && id !== startNodeId) {
      return { resolved: null, reason: `Node "${node.n}" (#${id}) is another class's start node.` };
    }
    const idx = cache.nodeIdToIdx.get(id);
    if (idx === undefined) return { resolved: null, reason: `Node #${id} is not indexed on the main tree.` };
    return {
      resolved: {
        input: inputStr,
        id,
        idx,
        name: node.n || `Node #${id}`,
        kind: cache.classStartSet.has(id) ? "class_start" : node.k,
      },
    };
  };

  // Numeric node ID (number or all-digit string)
  if (typeof raw === "number" || /^\d+$/.test(inputStr)) {
    const id = typeof raw === "number" ? raw : Number(inputStr);
    if (!Number.isInteger(id) || id <= 0) {
      return { resolved: null, reason: `Invalid numeric node ID "${inputStr}".` };
    }
    return finalize(id);
  }

  const lower = inputStr.toLowerCase();

  // Case-insensitive exact match first
  const exact = cache.nameToIds.get(lower);
  if (exact && exact.length > 0) {
    const nonOtherStarts = exact.filter((id) => !cache.classStartSet.has(id) || id === startNodeId);
    if (nonOtherStarts.length === 1) {
      return finalize(nonOtherStarts[0]!);
    }
    if (nonOtherStarts.length > 1) {
      const chosen = nonOtherStarts[0]!;
      if (opts.allowWarning && opts.warnings) {
        opts.warnings.push(
          `Target "${inputStr}" matched ${nonOtherStarts.length} nodes (${nonOtherStarts.slice(0, 5).map((id) => `#${id}`).join(", ")}); selected #${chosen} (${pack.nodes[String(chosen)]?.k}).`,
        );
      }
      return finalize(chosen);
    }
  }

  // Unique substring match fallback (preferring unique keystone/notable if multiple small nodes share the substring)
  const subMatches = cache.lowerNames.filter(
    (entry) =>
      entry.nameLower.includes(lower) &&
      (!cache.classStartSet.has(entry.id) || entry.id === startNodeId),
  );
  if (subMatches.length === 1) {
    return finalize(subMatches[0]!.id);
  }
  if (subMatches.length > 1) {
    const highPriority = subMatches.filter((m) => {
      const k = pack.nodes[String(m.id)]?.k;
      return k === "keystone" || k === "notable";
    });
    if (highPriority.length === 1) {
      return finalize(highPriority[0]!.id);
    }
    const sample = subMatches
      .slice(0, 5)
      .map((m) => `${pack.nodes[String(m.id)]?.n} (#${m.id})`)
      .join(", ");
    return {
      resolved: null,
      reason: `Target "${inputStr}" is ambiguous (${subMatches.length} substring matches: ${sample}). Use exact name or numeric ID.`,
    };
  }

  // Check whether it exists as an ascendancy/quest node to give a clearer error
  for (const [idStr, node] of Object.entries(pack.nodes ?? {})) {
    if ((node.n ?? "").trim().toLowerCase() === lower && !isLegalMainTreeNode(node)) {
      return finalize(Number(idStr));
    }
  }

  return { resolved: null, reason: `Could not resolve passive tree target "${inputStr}".` };
}

function bfsShortestPathToAny(
  cache: BuilderGraphCache,
  sourceMask: Uint8Array,
  goalMask: Uint8Array,
  blockedMask: Uint8Array,
): { targetIdx: number; path: number[] } | null {
  const n = cache.denseCount;
  const visited = new Uint8Array(n);
  const parent = new Int32Array(n);
  parent.fill(-1);
  const queue = new Int32Array(n);
  let tail = 0;

  for (let i = 0; i < n; i++) {
    if (sourceMask[i] === 1) {
      if (goalMask[i] === 1) {
        return { targetIdx: i, path: [i] };
      }
      visited[i] = 1;
      queue[tail++] = i;
    }
  }

  let head = 0;
  let foundIdx = -1;
  const denseAdj = cache.denseAdj;

  while (head < tail) {
    const cur = queue[head++]!;
    const nbrs = denseAdj[cur]!;
    for (let i = 0; i < nbrs.length; i++) {
      const nxt = nbrs[i]!;
      if (visited[nxt] === 1) continue;
      if (goalMask[nxt] === 1) {
        visited[nxt] = 1;
        parent[nxt] = cur;
        foundIdx = nxt;
        break;
      }
      if (blockedMask[nxt] === 1) continue;
      visited[nxt] = 1;
      parent[nxt] = cur;
      queue[tail++] = nxt;
    }
    if (foundIdx !== -1) break;
  }

  if (foundIdx === -1) return null;

  const path: number[] = [];
  let cursor = foundIdx;
  while (cursor !== -1) {
    path.push(cursor);
    if (sourceMask[cursor] === 1) break;
    cursor = parent[cursor]!;
  }
  path.reverse();
  return { targetIdx: foundIdx, path };
}

function pruneNonTargetLeaves(
  cache: BuilderGraphCache,
  allocatedMask: Uint8Array,
  protectedMask: Uint8Array,
  baseCountMask?: Uint8Array,
): void {
  const n = cache.denseCount;
  const queue: number[] = [];
  const inQueue = new Uint8Array(n);

  const countAllocatedNeighbors = (idx: number): number => {
    const nbrs = cache.denseAdj[idx]!;
    let deg = 0;
    for (let i = 0; i < nbrs.length; i++) {
      const nxt = nbrs[i]!;
      if (allocatedMask[nxt] === 1 || (baseCountMask && baseCountMask[nxt] === 1)) deg++;
    }
    return deg;
  };

  for (let i = 0; i < n; i++) {
    if (allocatedMask[i] !== 1 || protectedMask[i] === 1) continue;
    if (countAllocatedNeighbors(i) <= 1) {
      queue.push(i);
      inQueue[i] = 1;
    }
  }

  let head = 0;
  while (head < queue.length) {
    const cur = queue[head++]!;
    if (allocatedMask[cur] !== 1 || protectedMask[cur] === 1) continue;
    if (countAllocatedNeighbors(cur) > 1) continue;
    allocatedMask[cur] = 0;
    const nbrs = cache.denseAdj[cur]!;
    for (let i = 0; i < nbrs.length; i++) {
      const nxt = nbrs[i]!;
      if (allocatedMask[nxt] === 1 && protectedMask[nxt] !== 1 && inQueue[nxt] !== 1) {
        if (countAllocatedNeighbors(nxt) <= 1) {
          queue.push(nxt);
          inQueue[nxt] = 1;
        }
      }
    }
  }
}

function verifyConnectivityFromStart(
  cache: BuilderGraphCache,
  startIdx: number,
  allowedMask: Uint8Array,
  checkMask: Uint8Array,
): boolean {
  if (allowedMask[startIdx] !== 1) return false;
  const n = cache.denseCount;
  const visited = new Uint8Array(n);
  const queue = new Int32Array(n);
  let tail = 0;
  visited[startIdx] = 1;
  queue[tail++] = startIdx;

  let head = 0;
  while (head < tail) {
    const cur = queue[head++]!;
    const nbrs = cache.denseAdj[cur]!;
    for (let i = 0; i < nbrs.length; i++) {
      const nxt = nbrs[i]!;
      if (visited[nxt] === 1 || allowedMask[nxt] !== 1) continue;
      visited[nxt] = 1;
      queue[tail++] = nxt;
    }
  }

  for (let i = 0; i < n; i++) {
    if (checkMask[i] === 1 && visited[i] !== 1) return false;
  }
  return true;
}

interface BuildScopeResult {
  allocatedMask: Uint8Array;
  pointCount: number;
  connected: Array<{ ref: ResolvedRef; pointsAdded: number }>;
  dropped: ResolvedRef[];
  unreachable: ResolvedRef[];
}

function runSteinerNearest(
  cache: BuilderGraphCache,
  baseMask: Uint8Array,
  targets: ResolvedRef[],
  blockedMask: Uint8Array,
  isOwnedSubset: boolean,
): BuildScopeResult {
  const n = cache.denseCount;
  const sourceMask = new Uint8Array(baseMask);
  const ownedOrNew = new Uint8Array(n);
  if (!isOwnedSubset) ownedOrNew.set(baseMask);

  const remaining = new Map<number, ResolvedRef>();
  for (const ref of targets) {
    if (!remaining.has(ref.idx)) remaining.set(ref.idx, ref);
  }

  const connected: Array<{ ref: ResolvedRef; pointsAdded: number }> = [];
  const unreachable: ResolvedRef[] = [];

  while (remaining.size > 0) {
    const goalMask = new Uint8Array(n);
    for (const idx of remaining.keys()) goalMask[idx] = 1;

    const found = bfsShortestPathToAny(cache, sourceMask, goalMask, blockedMask);
    if (!found) {
      for (const ref of remaining.values()) unreachable.push(ref);
      break;
    }

    const ref = remaining.get(found.targetIdx)!;
    remaining.delete(found.targetIdx);

    let added = 0;
    for (const idx of found.path) {
      if (sourceMask[idx] !== 1) {
        sourceMask[idx] = 1;
        ownedOrNew[idx] = 1;
        added++;
      }
    }
    connected.push({ ref, pointsAdded: added });
  }

  const protectedMask = new Uint8Array(n);
  if (!isOwnedSubset) {
    for (let i = 0; i < n; i++) {
      if (baseMask[i] === 1) protectedMask[i] = 1;
    }
  }
  for (const item of connected) protectedMask[item.ref.idx] = 1;
  pruneNonTargetLeaves(cache, ownedOrNew, protectedMask, isOwnedSubset ? baseMask : undefined);

  let pointCount = 0;
  for (let i = 0; i < n; i++) {
    if (ownedOrNew[i] === 1 && (!isOwnedSubset || baseMask[i] !== 1)) pointCount++;
  }

  return { allocatedMask: ownedOrNew, pointCount, connected, dropped: [], unreachable };
}

function runSteinerPriorityBudget(
  cache: BuilderGraphCache,
  baseMask: Uint8Array,
  targets: ResolvedRef[],
  blockedMask: Uint8Array,
  maxPoints: number,
  isOwnedSubset: boolean,
): BuildScopeResult {
  const n = cache.denseCount;
  const sourceMask = new Uint8Array(baseMask);
  const ownedOrNew = new Uint8Array(n);
  if (!isOwnedSubset) ownedOrNew.set(baseMask);

  const connected: Array<{ ref: ResolvedRef; pointsAdded: number }> = [];
  const dropped: ResolvedRef[] = [];
  const unreachable: ResolvedRef[] = [];

  let spent = 0;
  for (const ref of targets) {
    if (sourceMask[ref.idx] === 1) {
      connected.push({ ref, pointsAdded: 0 });
      continue;
    }
    const goalMask = new Uint8Array(n);
    goalMask[ref.idx] = 1;
    const found = bfsShortestPathToAny(cache, sourceMask, goalMask, blockedMask);
    if (!found) {
      unreachable.push(ref);
      continue;
    }
    const newNodes = found.path.filter((idx) => sourceMask[idx] !== 1);
    if (spent + newNodes.length > maxPoints) {
      dropped.push(ref);
      continue;
    }
    for (const idx of newNodes) {
      sourceMask[idx] = 1;
      ownedOrNew[idx] = 1;
    }
    spent += newNodes.length;
    connected.push({ ref, pointsAdded: newNodes.length });
  }

  const protectedMask = new Uint8Array(n);
  if (!isOwnedSubset) {
    for (let i = 0; i < n; i++) {
      if (baseMask[i] === 1) protectedMask[i] = 1;
    }
  }
  for (const item of connected) protectedMask[item.ref.idx] = 1;
  pruneNonTargetLeaves(cache, ownedOrNew, protectedMask, isOwnedSubset ? baseMask : undefined);

  let pointCount = 0;
  for (let i = 0; i < n; i++) {
    if (ownedOrNew[i] === 1) pointCount++;
  }

  return { allocatedMask: ownedOrNew, pointCount, connected, dropped, unreachable };
}

function maskToSortedNodeIds(cache: BuilderGraphCache, mask: Uint8Array, excludeIdx?: number): number[] {
  const out: number[] = [];
  for (let i = 0; i < cache.denseCount; i++) {
    if (mask[i] === 1 && i !== excludeIdx) out.push(cache.idxToNodeId[i]!);
  }
  return out;
}

function escapeRegExpLiteral(str: string): string {
  return str.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function findNearbyStatMatches(
  query: string,
  pack: BundledTreePack,
  cache: BuilderGraphCache,
  globalMask: Uint8Array,
  blockedMask: Uint8Array,
  warnings: string[],
  limit = 15,
): NearbyStatMatch[] {
  const trimmed = query.trim();
  if (!trimmed) return [];

  let matcher: (text: string) => boolean;
  try {
    const re2 = RE2JS.compile(trimmed, RE2JS.CASE_INSENSITIVE);
    matcher = (text: string) => re2.matcher(text).find();
  } catch {
    warnings.push(`search_stat "${trimmed}" is not a valid RE2 regex; falling back to literal case-insensitive match.`);
    const escaped = RE2JS.compile(escapeRegExpLiteral(trimmed), RE2JS.CASE_INSENSITIVE);
    matcher = (text: string) => escaped.matcher(text).find();
  }

  // Single multi-source BFS from globalMask to get exact graph distance to every reachable notable.
  const n = cache.denseCount;
  const dist = new Int32Array(n);
  dist.fill(-1);
  const queue = new Int32Array(n);
  let tail = 0;

  for (let i = 0; i < n; i++) {
    if (globalMask[i] === 1) {
      dist[i] = 0;
      queue[tail++] = i;
    }
  }

  let head = 0;
  const denseAdj = cache.denseAdj;
  while (head < tail) {
    const cur = queue[head++]!;
    const curDist = dist[cur]!;
    const nbrs = denseAdj[cur]!;
    for (let i = 0; i < nbrs.length; i++) {
      const nxt = nbrs[i]!;
      if (dist[nxt] !== -1) continue;
      if (blockedMask[nxt] === 1) continue;
      dist[nxt] = curDist + 1;
      queue[tail++] = nxt;
    }
  }

  const matches: NearbyStatMatch[] = [];
  for (let i = 0; i < n; i++) {
    if (cache.isNotable[i] !== 1) continue;
    const d = dist[i]!;
    if (d < 0) continue;
    const id = cache.idxToNodeId[i]!;
    const node = pack.nodes[String(id)];
    if (!node) continue;
    const stats = node.s ?? [];
    const haystack = [node.n ?? "", ...stats].join("\n");
    if (!matcher(haystack)) continue;
    matches.push({
      node_id: id,
      name: node.n || `Node #${id}`,
      kind: node.k,
      stats,
      distance_from_global: d,
      already_allocated: globalMask[i] === 1,
    });
  }

  matches.sort(
    (a, b) =>
      Number(a.already_allocated) - Number(b.already_allocated) ||
      a.distance_from_global - b.distance_from_global ||
      a.name.localeCompare(b.name),
  );

  return matches.slice(0, limit);
}

function isWeaponMasteryNode(node: BundledTreeNode | undefined): boolean {
  return Boolean(node && /^Weapon Mastery:/i.test(node.n));
}

function normalizeLocalPathCandidate(raw: string): string {
  let candidate = unwrapBuildInput(raw);
  if (candidate.startsWith("@")) {
    candidate = unwrapBuildInput(candidate.slice(1));
  }
  if (/^file:\/\//i.test(candidate)) {
    try {
      return fileURLToPath(candidate);
    } catch {
      return candidate;
    }
  }
  if (candidate === "~") return homedir();
  if (candidate.startsWith("~/") || candidate.startsWith("~\\")) {
    return join(homedir(), candidate.slice(2));
  }
  return candidate;
}

function isLocalPathLike(raw: string): boolean {
  const s = unwrapBuildInput(raw);
  if (!s || s.includes("\n") || s.length > 512) return false;
  if (s.startsWith("<") || s.startsWith("{") || s.startsWith("[")) return false;
  if (/^https?:\/\//i.test(s)) return false;
  const candidate = normalizeLocalPathCandidate(s);
  return (
    s.startsWith("@") ||
    /^file:\/\//i.test(s) ||
    /^[a-zA-Z]:[\\/]/.test(candidate) ||
    /^\\\\/.test(candidate) ||
    /^\.{0,2}[\\/]/.test(candidate) ||
    /^~(?:[\\/]|$)/.test(s.startsWith("@") ? unwrapBuildInput(s.slice(1)) : s) ||
    /\.(?:xml|pob|txt)$/i.test(candidate)
  );
}

function loadBaseXmlString(rawInput: string, allowLocalFiles: boolean): string {
  const s = unwrapBuildInput(rawInput);
  if (!s) {
    throw new Error("base_code_or_xml cannot be empty.");
  }
  if (s.startsWith("<")) return s;

  const candidate = normalizeLocalPathCandidate(s);
  const looksLikePath = isLocalPathLike(s);
  const existsOnDisk = !looksLikePath && allowLocalFiles && s.length <= 512 && !s.includes("\n") && existsSync(candidate);

  if (looksLikePath || (!allowLocalFiles && s.length <= 512 && !s.includes("\n") && existsSync(candidate))) {
    if (!allowLocalFiles) {
      throw new Error(
        "Local file access is disabled (allowLocalFiles is false). Pass raw PoB2 XML or a PoB2 export code instead.",
      );
    }
    if (!existsSync(candidate)) {
      throw new Error(`base_code_or_xml file not found: "${candidate}".`);
    }
    const stat = statSync(candidate);
    if (!stat.isFile()) {
      throw new Error(`base_code_or_xml path is not a file: "${candidate}".`);
    }
    if (stat.size > MAX_BASE_XML_BYTES) {
      throw new Error(`base_code_or_xml file exceeds ${MAX_BASE_XML_BYTES} bytes limit.`);
    }
    const content = readFileSync(candidate, "utf8");
    return decodePobCodeToXml(content);
  }

  if (existsOnDisk) {
    const stat = statSync(candidate);
    if (stat.isFile()) {
      if (stat.size > MAX_BASE_XML_BYTES) {
        throw new Error(`base_code_or_xml file exceeds ${MAX_BASE_XML_BYTES} bytes limit.`);
      }
      return decodePobCodeToXml(readFileSync(candidate, "utf8"));
    }
  }

  return decodePobCodeToXml(s);
}

interface XmlElementSpan {
  tagName: string;
  start: number;
  end: number;
  openTag: string;
  openEnd: number;
  closeStart: number;
  selfClosing: boolean;
}

function findTagClose(xml: string, start: number): number {
  let quote: string | null = null;
  for (let i = start; i < xml.length; i++) {
    const ch = xml[i]!;
    if (quote) {
      if (ch === quote) quote = null;
    } else if (ch === '"' || ch === "'") {
      quote = ch;
    } else if (ch === ">") {
      return i;
    }
  }
  return -1;
}

function readAttrFromOpenTag(openTag: string, attrName: string): string | null {
  const re = new RegExp(`\\b${attrName}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`, "i");
  const m = re.exec(openTag);
  if (!m) return null;
  return m[1] ?? m[2] ?? null;
}

function scanElementsByName(xml: string, targetTagLower: string): XmlElementSpan[] {
  const results: XmlElementSpan[] = [];
  const len = xml.length;
  let i = 0;

  while (i < len) {
    const lt = xml.indexOf("<", i);
    if (lt === -1) break;

    if (xml.startsWith("<!--", lt)) {
      const end = xml.indexOf("-->", lt + 4);
      i = end === -1 ? len : end + 3;
      continue;
    }
    if (xml.startsWith("<![CDATA[", lt)) {
      const end = xml.indexOf("]]>", lt + 9);
      i = end === -1 ? len : end + 3;
      continue;
    }
    if (xml.startsWith("<?", lt) || xml.startsWith("<!", lt)) {
      const end = findTagClose(xml, lt + 2);
      i = end === -1 ? len : end + 1;
      continue;
    }
    if (xml[lt + 1] === "/") {
      const end = findTagClose(xml, lt + 2);
      i = end === -1 ? len : end + 1;
      continue;
    }

    const nameMatch = /^<([A-Za-z_][\w:.-]*)/.exec(xml.slice(lt, lt + 64));
    if (!nameMatch) {
      i = lt + 1;
      continue;
    }
    const tagName = nameMatch[1]!;
    const tagLower = tagName.toLowerCase();
    const gt = findTagClose(xml, lt + 1 + tagName.length);
    if (gt === -1) break;

    // Skip <Notes>...</Notes> content verbatim so example XML inside notes is ignored.
    const openTag = xml.slice(lt, gt + 1);
    const selfClosing = /\/\s*>$/.test(openTag);
    if (tagLower === "notes" && !selfClosing) {
      const notesEnd = xml.toLowerCase().indexOf("</notes>", gt + 1);
      i = notesEnd === -1 ? len : notesEnd + "</notes>".length;
      continue;
    }

    if (tagLower !== targetTagLower) {
      i = gt + 1;
      continue;
    }

    if (selfClosing) {
      results.push({
        tagName,
        start: lt,
        end: gt + 1,
        openTag,
        openEnd: gt + 1,
        closeStart: gt + 1,
        selfClosing: true,
      });
      i = gt + 1;
      continue;
    }

    // Track nesting depth for paired elements of the same tagName.
    let depth = 1;
    let cursor = gt + 1;
    let closeStart = -1;
    let closeEnd = -1;
    while (cursor < len && depth > 0) {
      const nlt = xml.indexOf("<", cursor);
      if (nlt === -1) break;
      if (xml.startsWith("<!--", nlt)) {
        const end = xml.indexOf("-->", nlt + 4);
        cursor = end === -1 ? len : end + 3;
        continue;
      }
      if (xml.startsWith("<![CDATA[", nlt)) {
        const end = xml.indexOf("]]>", nlt + 9);
        cursor = end === -1 ? len : end + 3;
        continue;
      }
      const closeRe = /^<\/([A-Za-z_][\w:.-]*)\s*>/;
      const openRe = /^<([A-Za-z_][\w:.-]*)/;
      const cMatch = closeRe.exec(xml.slice(nlt, nlt + 64));
      if (cMatch) {
        const end = findTagClose(xml, nlt + 2);
        if (end === -1) break;
        if (cMatch[1]!.toLowerCase() === tagLower) {
          depth--;
          if (depth === 0) {
            closeStart = nlt;
            closeEnd = end + 1;
            break;
          }
        }
        cursor = end + 1;
        continue;
      }
      const oMatch = openRe.exec(xml.slice(nlt, nlt + 64));
      if (oMatch) {
        const end = findTagClose(xml, nlt + 1 + oMatch[1]!.length);
        if (end === -1) break;
        const innerOpen = xml.slice(nlt, end + 1);
        if (oMatch[1]!.toLowerCase() === tagLower && !/\/\s*>$/.test(innerOpen)) {
          depth++;
        }
        cursor = end + 1;
        continue;
      }
      cursor = nlt + 1;
    }

    if (closeEnd === -1) {
      results.push({
        tagName,
        start: lt,
        end: gt + 1,
        openTag,
        openEnd: gt + 1,
        closeStart: gt + 1,
        selfClosing: true,
      });
      i = gt + 1;
    } else {
      results.push({
        tagName,
        start: lt,
        end: closeEnd,
        openTag,
        openEnd: gt + 1,
        closeStart,
        selfClosing: false,
      });
      i = closeEnd;
    }
  }

  return results;
}

function findActiveSpecSpan(xml: string): { treeSpan: XmlElementSpan; specSpan: XmlElementSpan | null } | null {
  const treeSpans = scanElementsByName(xml, "tree");
  const treeSpan = treeSpans[0];
  if (!treeSpan || treeSpan.selfClosing) return null;
  const activeSpecRaw = readAttrFromOpenTag(treeSpan.openTag, "activeSpec");
  const activeSpecIdx = Math.max(1, Number(activeSpecRaw ?? 1) || 1);
  const treeInner = xml.slice(treeSpan.openEnd, treeSpan.closeStart);
  const specSpans = scanElementsByName(treeInner, "spec");
  const chosen = specSpans[activeSpecIdx - 1] ?? specSpans[0] ?? null;
  if (!chosen) return { treeSpan, specSpan: null };
  return {
    treeSpan,
    specSpan: {
      ...chosen,
      start: treeSpan.openEnd + chosen.start,
      end: treeSpan.openEnd + chosen.end,
      openEnd: treeSpan.openEnd + chosen.openEnd,
      closeStart: treeSpan.openEnd + chosen.closeStart,
    },
  };
}

function parseNodeIdCsv(raw: string | null): number[] {
  if (!raw) return [];
  const out: number[] = [];
  for (const part of raw.split(",")) {
    const n = Number(part.trim());
    if (Number.isInteger(n) && n > 0) out.push(n);
  }
  return out;
}

function indentXmlBlock(block: string, spaces: number): string {
  const pad = " ".repeat(spaces);
  return block
    .split(/\r?\n/)
    .map((line) => (line.trim().length > 0 ? `${pad}${line.trimStart()}` : ""))
    .filter(Boolean)
    .join("\n");
}

function extractPreservedOverridesXml(specInnerXml: string): string | null {
  const overrideSpans = scanElementsByName(specInnerXml, "overrides");
  if (overrideSpans.length > 0) {
    const sp = overrideSpans[0]!;
    return specInnerXml.slice(sp.start, sp.end).trim();
  }
  const voSpans = scanElementsByName(specInnerXml, "variantoverride");
  if (voSpans.length > 0) {
    const lines = voSpans.map((sp) => `  ${specInnerXml.slice(sp.start, sp.end).trim()}`);
    return `<Overrides>\n${lines.join("\n")}\n</Overrides>`;
  }
  return null;
}

function extractPreservedSockets(specInnerXml: string): {
  rawSocketsXml: string | null;
  socketEntries: Array<{ nodeId: number; itemId: string }>;
} {
  const socketBlockSpans = scanElementsByName(specInnerXml, "sockets");
  if (socketBlockSpans.length === 0) return { rawSocketsXml: null, socketEntries: [] };
  const sp = socketBlockSpans[0]!;
  const rawSocketsXml = specInnerXml.slice(sp.start, sp.end).trim();
  const socketEntries: Array<{ nodeId: number; itemId: string }> = [];
  const inner = sp.selfClosing ? "" : specInnerXml.slice(sp.openEnd, sp.closeStart);
  for (const sk of scanElementsByName(inner, "socket")) {
    const nodeId = Number(readAttrFromOpenTag(sk.openTag, "nodeId") ?? 0);
    const itemId = (readAttrFromOpenTag(sk.openTag, "itemId") ?? "").trim();
    if (Number.isInteger(nodeId) && nodeId > 0 && itemId && itemId !== "0") {
      socketEntries.push({ nodeId, itemId });
    }
  }
  return { rawSocketsXml, socketEntries };
}

function escapeXmlAttr(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/"/g, "&quot;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

interface ParsedBaseSpecContext {
  baseXml: string;
  className?: string;
  ascendancy?: string;
  level?: number;
  title?: string;
  secondaryAscendClassId?: string;
  activeSpecSpan: { treeSpan: XmlElementSpan; specSpan: XmlElementSpan | null } | null;
  baseSpecNodeIds: number[];
  baseWsMasteryByNodeId: Map<number, 1 | 2 | 3>;
  overridesXml: string | null;
  socketsXml: string | null;
  socketEntries: Array<{ nodeId: number; itemId: string }>;
}

function parseBaseSpecContext(rawInput: string, allowLocalFiles: boolean): ParsedBaseSpecContext {
  const baseXml = loadBaseXmlString(rawInput, allowLocalFiles);
  const ast = parsePobXml(baseXml);
  const buildEl = findXmlElement(ast, "Build");
  const rawClass = getXmlAttr(buildEl, "className")?.trim();
  const rawAsc = getXmlAttr(buildEl, "ascendClassName")?.trim();
  const rawLevel = Number(getXmlAttr(buildEl, "level") ?? NaN);
  const className = rawClass && rawClass.toLowerCase() !== "none" ? rawClass : undefined;
  const ascendancy = rawAsc && rawAsc.toLowerCase() !== "none" ? rawAsc : undefined;
  const level = Number.isFinite(rawLevel) && rawLevel >= 1 ? Math.trunc(rawLevel) : undefined;

  const treeEl = findXmlElement(ast, "Tree");
  const activeSpecIdx = Math.max(1, Number(getXmlAttr(treeEl, "activeSpec") ?? 1) || 1);
  const specs = findAllXmlElements(treeEl ?? ast, "Spec");
  const chosenSpec = specs[activeSpecIdx - 1] ?? specs[0];

  const baseSpecNodeIds = parseNodeIdCsv(getXmlAttr(chosenSpec, "nodes"));
  const baseWsMasteryByNodeId = new Map<number, 1 | 2 | 3>();
  if (chosenSpec) {
    for (const [setNum, tag] of [
      [1, "WeaponSet1"],
      [2, "WeaponSet2"],
      [3, "WeaponSet3"],
    ] as const) {
      for (const wsEl of findAllXmlElements(chosenSpec, tag)) {
        for (const id of parseNodeIdCsv(getXmlAttr(wsEl, "nodes"))) {
          if (!baseWsMasteryByNodeId.has(id)) baseWsMasteryByNodeId.set(id, setNum);
        }
      }
    }
  }

  const activeSpecSpan = findActiveSpecSpan(baseXml);
  const specInner =
    activeSpecSpan?.specSpan && !activeSpecSpan.specSpan.selfClosing
      ? baseXml.slice(activeSpecSpan.specSpan.openEnd, activeSpecSpan.specSpan.closeStart)
      : "";
  const title = activeSpecSpan?.specSpan
    ? readAttrFromOpenTag(activeSpecSpan.specSpan.openTag, "title") ?? undefined
    : undefined;
  const secondaryAscendClassId = activeSpecSpan?.specSpan
    ? readAttrFromOpenTag(activeSpecSpan.specSpan.openTag, "secondaryAscendClassId") ?? undefined
    : undefined;

  const overridesXml = specInner ? extractPreservedOverridesXml(specInner) : null;
  const { rawSocketsXml: socketsXml, socketEntries } = specInner
    ? extractPreservedSockets(specInner)
    : { rawSocketsXml: null, socketEntries: [] };

  return {
    baseXml,
    className,
    ascendancy,
    level,
    title,
    secondaryAscendClassId,
    activeSpecSpan,
    baseSpecNodeIds,
    baseWsMasteryByNodeId,
    overridesXml,
    socketsXml,
    socketEntries,
  };
}

/**
 * Builds a deterministic, 100% legal PoE2 1.0 passive tree from scratch using a
 * multi-source BFS Steiner-tree approximation over `data/tree-1.0.json.gz`.
 *
 * Guarantees:
 * - Excludes Ascendancy, Mastery, quest-reward, and other-class start nodes from traversal.
 * - Never routes through unrequested Keystones or caller-excluded nodes.
 * - Automatically promotes Keystones and Jewel Sockets from Weapon Set target lists to Global.
 * - Keeps Weapon Set 1, Weapon Set 2, and Weapon Set 3 strictly disjoint and free of Keystones/Jewel Sockets.
 * - Computes exact PoE2 1.0 `point_budget` math (`regular_points_cap = (level - 1) + 24`,
 *   `total_regular_points_used = global_regular_points + Math.max(ws1_points, ws2_points, ws3_points)`).
 * - When `base_code_or_xml` is provided, preserves Ascendancy nodes, quest/tradition nodes,
 *   `<Overrides>`/`<VariantOverride>`, and `<Sockets>` jewels and splices the active `<Spec>` into `patched_xml`.
 * - Verifies connectivity of Global, Global+WS1, Global+WS2, and Global+WS3 from the class start node.
 */
export function buildFreshPassiveTree(input: FreshPassiveTreeInput): FreshPassiveTreeResult {
  const { raw: pack } = resolveTreePack({ dataPath: input.dataPath });
  const cache = getBuilderCache(pack);
  const warnings: string[] = [];
  const unresolved_targets: string[] = [];
  const dropped_targets: string[] = [];

  const allowLocalFiles = input.allowLocalFiles ?? false;
  const baseCtx = input.base_code_or_xml?.trim()
    ? parseBaseSpecContext(input.base_code_or_xml, allowLocalFiles)
    : null;

  const effectiveClassName = input.class_name?.trim() || baseCtx?.className || "";
  if (!effectiveClassName) {
    throw new Error("class_name is required when base_code_or_xml is not provided or has no className.");
  }
  const effectiveAscendancy = input.ascendancy?.trim() || baseCtx?.ascendancy || undefined;

  let effectiveLevel: number | undefined;
  if (typeof input.level === "number" && Number.isFinite(input.level)) {
    if (input.level >= 1) {
      effectiveLevel = Math.min(100, Math.trunc(input.level));
    } else {
      warnings.push(`Ignoring invalid level (${input.level}); expected 1-100.`);
    }
  } else if (baseCtx?.level !== undefined) {
    effectiveLevel = Math.min(100, Math.max(1, baseCtx.level));
  }

  const classInfo = resolveClassStart(effectiveClassName, effectiveAscendancy, cache, warnings);
  const startNodeId = classInfo.startNodeId;
  const startIdx = cache.nodeIdToIdx.get(startNodeId);
  if (startIdx === undefined) {
    throw new Error(`Class start node #${startNodeId} for "${classInfo.className}" is missing from tree graph.`);
  }

  // Preserve Ascendancy and quest/tradition nodes from base_code_or_xml.
  const preservedAscSet = new Set<number>();
  const preservedQuestSet = new Set<number>();
  const preservedWsMastery: Record<1 | 2 | 3, number[]> = { 1: [], 2: [], 3: [] };
  const seenPreservedMastery = new Set<number>();

  if (baseCtx) {
    const resolvedAscLower = classInfo.ascendancy?.toLowerCase();
    const switchedAscendancy = Boolean(
      input.ascendancy?.trim() &&
        baseCtx.ascendancy &&
        input.ascendancy.trim().toLowerCase() !== baseCtx.ascendancy.toLowerCase(),
    );
    for (const id of baseCtx.baseSpecNodeIds) {
      const node = pack.nodes[String(id)];
      if (!node) continue;
      if (node.q === 1) {
        preservedQuestSet.add(id);
        continue;
      }
      if (node.k === "ascendancy" || node.a || node.as === 1) {
        if (
          switchedAscendancy &&
          node.a &&
          resolvedAscLower &&
          node.a.trim().toLowerCase() !== resolvedAscLower
        ) {
          warnings.push(
            `Skipped base Ascendancy node "${node.n}" (#${id}, ${node.a}) because ascendancy changed to ${classInfo.ascendancy}.`,
          );
          continue;
        }
        preservedAscSet.add(id);
        if (isWeaponMasteryNode(node) && !seenPreservedMastery.has(id)) {
          const origSet = baseCtx.baseWsMasteryByNodeId.get(id);
          if (origSet) {
            seenPreservedMastery.add(id);
            preservedWsMastery[origSet].push(id);
          }
        }
      }
    }
  }

  const preservedAscendancyNodes = [...preservedAscSet].sort((a, b) => a - b);
  const preservedQuestNodes = [...preservedQuestSet].sort((a, b) => a - b);
  const hasManifoldMasterNode = preservedAscSet.has(MANIFOLD_MASTER_NODE_ID);
  const isMasterAtArms = (classInfo.ascendancy ?? "").toLowerCase() === "master at arms";
  const hasManifoldMasterAccess = hasManifoldMasterNode || isMasterAtArms;

  if (baseCtx && isMasterAtArms && preservedAscendancyNodes.length > 0 && !hasManifoldMasterNode) {
    warnings.push(
      `Base XML is Master at Arms with ${preservedAscendancyNodes.length} Ascendancy node(s), but Manifold Master (#${MANIFOLD_MASTER_NODE_ID}) is not allocated.`,
    );
  }

  const defaultWsBudget = hasManifoldMasterAccess
    ? DEFAULT_WS_REGULAR_BUDGET + MANIFOLD_MASTER_BONUS_WS_POINTS
    : DEFAULT_WS_REGULAR_BUDGET;
  const maxWeaponSetPoints =
    typeof input.max_weapon_set_points === "number" && Number.isFinite(input.max_weapon_set_points)
      ? Math.max(0, Math.trunc(input.max_weapon_set_points))
      : defaultWsBudget;

  const maxGlobalPoints =
    typeof input.max_global_points === "number" && Number.isFinite(input.max_global_points)
      ? Math.max(0, Math.trunc(input.max_global_points))
      : undefined;

  // Resolve excluded nodes
  const excludedMask = new Uint8Array(cache.denseCount);
  for (const rawEx of input.exclude_nodes ?? []) {
    const { resolved, reason } = resolveNodeRef(rawEx, pack, cache, startNodeId);
    if (!resolved) {
      warnings.push(`Could not resolve excluded node "${String(rawEx)}": ${reason ?? "unknown"}.`);
      continue;
    }
    if (resolved.idx === startIdx) {
      warnings.push(`Ignoring exclude_nodes entry "${resolved.name}" (#${resolved.id}) because it is the class start node.`);
      continue;
    }
    excludedMask[resolved.idx] = 1;
  }

  // Block other class start nodes
  const otherStartMask = new Uint8Array(cache.denseCount);
  for (let i = 0; i < cache.classStartIdxs.length; i++) {
    const idx = cache.classStartIdxs[i]!;
    if (idx !== startIdx) otherStartMask[idx] = 1;
  }

  // Resolve targets for global, ws1, ws2, ws3 and promote illegal WS Keystones / Jewel Sockets to global.
  const globalTargets: ResolvedRef[] = [];
  const ws1Targets: ResolvedRef[] = [];
  const ws2Targets: ResolvedRef[] = [];
  const ws3Targets: ResolvedRef[] = [];
  const promotedFrom = new Map<number, TreeBuilderWsScope>();
  const seenGlobal = new Set<number>();
  const seenWs1 = new Set<number>();
  const seenWs2 = new Set<number>();
  const seenWs3 = new Set<number>();

  const pushGlobal = (ref: ResolvedRef, fromWs?: TreeBuilderWsScope) => {
    if (ref.idx === startIdx) return;
    if (excludedMask[ref.idx] === 1) {
      warnings.push(`Target "${ref.name}" (#${ref.id}) is listed in exclude_nodes; skipping it.`);
      dropped_targets.push(ref.input);
      return;
    }
    if (seenGlobal.has(ref.idx)) return;
    seenGlobal.add(ref.idx);
    if (fromWs) promotedFrom.set(ref.idx, fromWs);
    globalTargets.push(ref);
  };

  for (const raw of input.targets ?? []) {
    const { resolved, reason } = resolveNodeRef(raw, pack, cache, startNodeId, { allowWarning: true, warnings });
    if (!resolved) {
      unresolved_targets.push(String(raw).trim());
      if (reason) warnings.push(reason);
      continue;
    }
    pushGlobal(resolved);
  }

  const handleWsTargets = (rawList: Array<string | number> | undefined, wsScope: TreeBuilderWsScope) => {
    const dest = wsScope === "ws1" ? ws1Targets : wsScope === "ws2" ? ws2Targets : ws3Targets;
    const seen = wsScope === "ws1" ? seenWs1 : wsScope === "ws2" ? seenWs2 : seenWs3;
    const priorSets: Array<{ scope: TreeBuilderWsScope; seen: Set<number> }> =
      wsScope === "ws1"
        ? []
        : wsScope === "ws2"
          ? [{ scope: "ws1", seen: seenWs1 }]
          : [
              { scope: "ws1", seen: seenWs1 },
              { scope: "ws2", seen: seenWs2 },
            ];

    for (const raw of rawList ?? []) {
      const { resolved, reason } = resolveNodeRef(raw, pack, cache, startNodeId, { allowWarning: true, warnings });
      if (!resolved) {
        unresolved_targets.push(String(raw).trim());
        if (reason) warnings.push(reason);
        continue;
      }
      if (resolved.idx === startIdx) continue;
      if (excludedMask[resolved.idx] === 1) {
        warnings.push(`Target "${resolved.name}" (#${resolved.id}) in ${wsScope} is listed in exclude_nodes; skipping it.`);
        dropped_targets.push(resolved.input);
        continue;
      }
      if (cache.isKeystone[resolved.idx] === 1 || cache.isJewelSocket[resolved.idx] === 1) {
        const label = cache.isKeystone[resolved.idx] === 1 ? "Keystone" : "Jewel Socket";
        warnings.push(
          `Promoted ${label} "${resolved.name}" (#${resolved.id}) from ${wsScope} to global; PoE2 requires Keystones and Jewel Sockets to use Global passive points.`,
        );
        pushGlobal(resolved, wsScope);
        continue;
      }
      if (seenGlobal.has(resolved.idx)) {
        warnings.push(
          `Target "${resolved.name}" (#${resolved.id}) in ${wsScope} is already a global target; keeping it global.`,
        );
        continue;
      }
      const priorMatch = priorSets.find((p) => p.seen.has(resolved.idx));
      if (priorMatch) {
        warnings.push(
          `Target "${resolved.name}" (#${resolved.id}) appears in both ${priorMatch.scope} and ${wsScope}; keeping it in ${priorMatch.scope} to preserve disjointness.`,
        );
        continue;
      }
      if (seen.has(resolved.idx)) continue;
      seen.add(resolved.idx);
      dest.push(resolved);
    }
  };

  handleWsTargets(input.weapon_set_1_targets, "ws1");
  handleWsTargets(input.weapon_set_2_targets, "ws2");
  handleWsTargets(input.weapon_set_3_targets, "ws3");

  // Build global blocked mask: excluded nodes + other class starts + unrequested keystones.
  const globalBlockedMask = new Uint8Array(cache.denseCount);
  for (let i = 0; i < cache.denseCount; i++) {
    if (excludedMask[i] === 1 || otherStartMask[i] === 1) {
      globalBlockedMask[i] = 1;
    } else if (cache.isKeystone[i] === 1 && !seenGlobal.has(i)) {
      globalBlockedMask[i] = 1;
    }
  }

  const startMask = new Uint8Array(cache.denseCount);
  startMask[startIdx] = 1;

  // Build Global Steiner tree
  const unconstrainedGlobal = runSteinerNearest(cache, startMask, globalTargets, globalBlockedMask, false);
  const unconstrainedGlobalPoints = Math.max(0, unconstrainedGlobal.pointCount - 1);

  let globalBuild: BuildScopeResult;
  let over_budget_by = 0;

  if (maxGlobalPoints !== undefined && unconstrainedGlobalPoints > maxGlobalPoints) {
    over_budget_by = unconstrainedGlobalPoints - maxGlobalPoints;
    globalBuild = runSteinerPriorityBudget(cache, startMask, globalTargets, globalBlockedMask, maxGlobalPoints, false);
    for (const d of globalBuild.dropped) {
      dropped_targets.push(d.input);
    }
    if (globalBuild.dropped.length > 0) {
      warnings.push(
        `Global point budget (${maxGlobalPoints}) exceeded by ${over_budget_by} point(s) for all targets; dropped ${globalBuild.dropped.length} lower-priority target(s): ${globalBuild.dropped.map((d) => `${d.name} (#${d.id})`).join(", ")}.`,
      );
    }
  } else {
    globalBuild = unconstrainedGlobal;
  }

  for (const u of globalBuild.unreachable) {
    warnings.push(
      `Global target "${u.name}" (#${u.id}) is unreachable from ${classInfo.className} start (#${startNodeId}) without crossing excluded nodes or unrequested Keystones.`,
    );
    dropped_targets.push(u.input);
  }

  const globalMask = globalBuild.allocatedMask;
  const global_nodes = maskToSortedNodeIds(cache, globalMask, startIdx);
  const global_point_count = global_nodes.length;

  // Build WS1 blocked mask: excluded + other starts + ALL keystones + ALL jewel sockets.
  const ws1BlockedMask = new Uint8Array(cache.denseCount);
  for (let i = 0; i < cache.denseCount; i++) {
    if (
      excludedMask[i] === 1 ||
      otherStartMask[i] === 1 ||
      cache.isKeystone[i] === 1 ||
      cache.isJewelSocket[i] === 1
    ) {
      ws1BlockedMask[i] = 1;
    }
  }

  const buildWeaponSet = (targets: ResolvedRef[], scope: TreeBuilderWsScope, blockedMask: Uint8Array): BuildScopeResult => {
    const filteredTargets = targets.filter((t) => globalMask[t.idx] !== 1);
    const alreadyInGlobal = targets.filter((t) => globalMask[t.idx] === 1);

    let res = runSteinerNearest(cache, globalMask, filteredTargets, blockedMask, true);
    if (res.pointCount > maxWeaponSetPoints) {
      const overBy = res.pointCount - maxWeaponSetPoints;
      res = runSteinerPriorityBudget(cache, globalMask, filteredTargets, blockedMask, maxWeaponSetPoints, true);
      for (const d of res.dropped) dropped_targets.push(d.input);
      if (res.dropped.length > 0) {
        warnings.push(
          `${scope.toUpperCase()} budget (${maxWeaponSetPoints}) exceeded by ${overBy} point(s); dropped: ${res.dropped.map((d) => `${d.name} (#${d.id})`).join(", ")}.`,
        );
      }
    }
    for (const g of alreadyInGlobal) {
      res.connected.push({ ref: g, pointsAdded: 0 });
    }
    for (const u of res.unreachable) {
      warnings.push(
        `${scope.toUpperCase()} target "${u.name}" (#${u.id}) is unreachable without crossing Keystones, Jewel Sockets, excluded nodes, or another weapon set.`,
      );
      dropped_targets.push(u.input);
    }
    return res;
  };

  const ws1Build = buildWeaponSet(ws1Targets, "ws1", ws1BlockedMask);
  const ws1Mask = ws1Build.allocatedMask;
  const weapon_set_1_nodes = maskToSortedNodeIds(cache, ws1Mask);
  const ws1_point_count = weapon_set_1_nodes.length;

  // WS2 cannot traverse or reuse WS1-only nodes.
  const ws2BlockedMask = new Uint8Array(ws1BlockedMask);
  for (let i = 0; i < cache.denseCount; i++) {
    if (ws1Mask[i] === 1) ws2BlockedMask[i] = 1;
  }

  const ws2Build = buildWeaponSet(ws2Targets, "ws2", ws2BlockedMask);
  const ws2Mask = ws2Build.allocatedMask;
  const weapon_set_2_nodes = maskToSortedNodeIds(cache, ws2Mask);
  const ws2_point_count = weapon_set_2_nodes.length;

  // WS3 cannot traverse or reuse WS1-only or WS2-only nodes.
  const ws3BlockedMask = new Uint8Array(ws2BlockedMask);
  for (let i = 0; i < cache.denseCount; i++) {
    if (ws2Mask[i] === 1) ws3BlockedMask[i] = 1;
  }

  const ws3Build = buildWeaponSet(ws3Targets, "ws3", ws3BlockedMask);
  const ws3Mask = ws3Build.allocatedMask;
  const weapon_set_3_nodes = maskToSortedNodeIds(cache, ws3Mask);
  const ws3_point_count = weapon_set_3_nodes.length;

  if (ws3_point_count > 0 && !hasManifoldMasterAccess) {
    warnings.push(
      `Weapon Set 3 allocates ${ws3_point_count} node(s), which requires Manifold Master (#${MANIFOLD_MASTER_NODE_ID}, Master at Arms ascendancy).`,
    );
  }

  // Exact PoE2 1.0 passive point budget breakdown.
  // Formula: regular_points_cap = (level - 1) + 24 (24 campaign/endgame passive skill book quest points);
  // weapon sets share the same regular pool so total_regular_points_used = global + max(ws1, ws2, ws3).
  const total_regular_points_used = global_point_count + Math.max(ws1_point_count, ws2_point_count, ws3_point_count);
  const regular_points_cap =
    effectiveLevel !== undefined ? Math.max(0, effectiveLevel - 1) + DEFAULT_WS_REGULAR_BUDGET : undefined;
  const points_remaining =
    regular_points_cap !== undefined ? regular_points_cap - total_regular_points_used : undefined;
  const budgetLegal =
    ws1_point_count <= maxWeaponSetPoints &&
    ws2_point_count <= maxWeaponSetPoints &&
    ws3_point_count <= maxWeaponSetPoints &&
    (ws3_point_count === 0 || hasManifoldMasterAccess) &&
    (regular_points_cap === undefined || total_regular_points_used <= regular_points_cap);

  if (points_remaining !== undefined && points_remaining < 0) {
    warnings.push(
      `Tree exceeds level ${effectiveLevel} passive point cap by ${-points_remaining} point(s) (${total_regular_points_used}/${regular_points_cap}; formula: (level - 1) + ${DEFAULT_WS_REGULAR_BUDGET}).`,
    );
  }

  const point_budget: PointBudgetBreakdown = {
    ...(effectiveLevel !== undefined ? { level: effectiveLevel } : {}),
    max_weapon_set_points: maxWeaponSetPoints,
    global_regular_points: global_point_count,
    ws1_points: ws1_point_count,
    ws2_points: ws2_point_count,
    ws3_points: ws3_point_count,
    total_regular_points_used,
    ...(regular_points_cap !== undefined ? { regular_points_cap } : {}),
    ...(points_remaining !== undefined ? { points_remaining } : {}),
    legal: budgetLegal,
  };

  // Collect resolved_targets summary
  const resolved_targets: ResolvedTargetEntry[] = [];
  for (const item of globalBuild.connected) {
    const promoted = promotedFrom.get(item.ref.idx);
    resolved_targets.push({
      input: item.ref.input,
      node_id: item.ref.id,
      name: item.ref.name,
      kind: item.ref.kind,
      scope: "global",
      points_added: item.pointsAdded,
      ...(promoted ? { promoted_from: promoted } : {}),
    });
  }
  for (const [scope, build] of [
    ["ws1", ws1Build],
    ["ws2", ws2Build],
    ["ws3", ws3Build],
  ] as const) {
    for (const item of build.connected) {
      resolved_targets.push({
        input: item.ref.input,
        node_id: item.ref.id,
        name: item.ref.name,
        kind: item.ref.kind,
        scope,
        points_added: item.pointsAdded,
      });
    }
  }

  // Verify connectivity of Global, Global + WS1, Global + WS2, and Global + WS3 from class start node.
  const globalPlusWs1 = new Uint8Array(cache.denseCount);
  const globalPlusWs2 = new Uint8Array(cache.denseCount);
  const globalPlusWs3 = new Uint8Array(cache.denseCount);
  for (let i = 0; i < cache.denseCount; i++) {
    const inGlobal = globalMask[i] === 1;
    globalPlusWs1[i] = inGlobal || ws1Mask[i] === 1 ? 1 : 0;
    globalPlusWs2[i] = inGlobal || ws2Mask[i] === 1 ? 1 : 0;
    globalPlusWs3[i] = inGlobal || ws3Mask[i] === 1 ? 1 : 0;
  }

  const globalOk = verifyConnectivityFromStart(cache, startIdx, globalMask, globalMask);
  const ws1Ok = verifyConnectivityFromStart(cache, startIdx, globalPlusWs1, ws1Mask);
  const ws2Ok = verifyConnectivityFromStart(cache, startIdx, globalPlusWs2, ws2Mask);
  const ws3Ok = verifyConnectivityFromStart(cache, startIdx, globalPlusWs3, ws3Mask);
  const connectivity_verified = globalOk && ws1Ok && ws2Ok && ws3Ok;

  if (!connectivity_verified) {
    warnings.push(
      `Connectivity verification failed (global=${globalOk}, ws1=${ws1Ok}, ws2=${ws2Ok}, ws3=${ws3Ok}).`,
    );
  }

  // Collect attribute travel nodes across the built tree.
  const attribute_travel_nodes: number[] = [];
  for (let i = 0; i < cache.denseCount; i++) {
    if (
      cache.isAttrTravel[i] === 1 &&
      (globalMask[i] === 1 || ws1Mask[i] === 1 || ws2Mask[i] === 1 || ws3Mask[i] === 1)
    ) {
      attribute_travel_nodes.push(cache.idxToNodeId[i]!);
    }
  }

  // Optional search_stat helper (notables matching regex ranked by graph distance from global tree).
  let stat_matches: NearbyStatMatch[] | undefined;
  if (input.search_stat && input.search_stat.trim()) {
    stat_matches = findNearbyStatMatches(
      input.search_stat,
      pack,
      cache,
      globalMask,
      globalBlockedMask,
      warnings,
    );
  }

  // Build PoB2-compatible <Spec> XML snippet.
  // In PoB2 XML, <Spec nodes="..."> lists ALL allocated node IDs (class start + global + WS1/WS2/WS3 + preserved Ascendancy/quest nodes),
  // while <WeaponSet1>, <WeaponSet2>, and <WeaponSet3> list the nodes exclusive to each weapon set.
  const allSpecNodes = Array.from(
    new Set([
      startNodeId,
      ...global_nodes,
      ...weapon_set_1_nodes,
      ...weapon_set_2_nodes,
      ...weapon_set_3_nodes,
      ...preservedAscendancyNodes,
      ...preservedQuestNodes,
    ]),
  ).sort((a, b) => a - b);

  // Warn if any previously socketed jewel from base_code_or_xml points to a socket no longer allocated.
  if (baseCtx && baseCtx.socketEntries.length > 0) {
    const allocatedSet = new Set(allSpecNodes);
    const occupiedSockets = new Set(baseCtx.socketEntries.map((s) => s.nodeId));
    const emptyNewSockets = global_nodes.filter((id) => {
      const n = pack.nodes[String(id)];
      return (n?.k === "jewel" || n?.js === 1) && !occupiedSockets.has(id);
    });
    for (const sk of baseCtx.socketEntries) {
      if (allocatedSet.has(sk.nodeId)) continue;
      const hint =
        emptyNewSockets.length > 0
          ? ` Empty allocated jewel socket(s) available: ${emptyNewSockets.slice(0, 5).map((id) => `#${id}`).join(", ")}.`
          : "";
      warnings.push(
        `Previously socketed jewel (itemId="${sk.itemId}") at Jewel Socket #${sk.nodeId} is no longer allocated in the new tree; preserved <Socket> entry for manual remapping.${hint}`,
      );
    }
  }

  const ws1XmlNodes = Array.from(new Set([...weapon_set_1_nodes, ...preservedWsMastery[1]])).sort((a, b) => a - b);
  const ws2XmlNodes = Array.from(new Set([...weapon_set_2_nodes, ...preservedWsMastery[2]])).sort((a, b) => a - b);
  const ws3XmlNodes = Array.from(new Set([...weapon_set_3_nodes, ...preservedWsMastery[3]])).sort((a, b) => a - b);

  const specAttrs = [
    `treeVersion="1_0"`,
    `classId="${classInfo.integerId}"`,
    `ascendClassId="${classInfo.ascendClassId}"`,
    ...(baseCtx?.secondaryAscendClassId
      ? [`secondaryAscendClassId="${escapeXmlAttr(baseCtx.secondaryAscendClassId)}"`]
      : []),
    ...(baseCtx?.title ? [`title="${escapeXmlAttr(baseCtx.title)}"`] : []),
    `nodes="${allSpecNodes.join(",")}"`,
  ];

  const specChildren: string[] = [
    `  <WeaponSet1 nodes="${ws1XmlNodes.join(",")}"/>`,
    `  <WeaponSet2 nodes="${ws2XmlNodes.join(",")}"/>`,
  ];
  if (ws3XmlNodes.length > 0) {
    specChildren.push(`  <WeaponSet3 nodes="${ws3XmlNodes.join(",")}"/>`);
  }
  if (baseCtx?.overridesXml) {
    specChildren.push(indentXmlBlock(baseCtx.overridesXml, 2));
  }
  if (baseCtx?.socketsXml) {
    specChildren.push(indentXmlBlock(baseCtx.socketsXml, 2));
  }

  const pob_spec_xml = [
    `<Spec ${specAttrs.join(" ")}>`,
    ...specChildren,
    `</Spec>`,
  ].join("\n");

  // Splice active <Spec> into base_code_or_xml while keeping <Build>, <Items>, <Skills>, <Config> untouched.
  let patched_xml: string | undefined;
  if (baseCtx) {
    const spanInfo = baseCtx.activeSpecSpan;
    if (spanInfo?.specSpan) {
      patched_xml =
        baseCtx.baseXml.slice(0, spanInfo.specSpan.start) +
        pob_spec_xml +
        baseCtx.baseXml.slice(spanInfo.specSpan.end);
    } else if (spanInfo?.treeSpan && !spanInfo.treeSpan.selfClosing) {
      patched_xml =
        baseCtx.baseXml.slice(0, spanInfo.treeSpan.closeStart) +
        `${pob_spec_xml}\n` +
        baseCtx.baseXml.slice(spanInfo.treeSpan.closeStart);
    } else {
      warnings.push("Could not locate <Tree>/<Spec> in base_code_or_xml; patched_xml was not emitted.");
    }
  }

  return {
    class_name: classInfo.className,
    start_node_id: startNodeId,
    ...(classInfo.ascendancy ? { ascendancy: classInfo.ascendancy } : {}),
    ...(input.preferred_attribute ? { preferred_attribute: input.preferred_attribute } : {}),
    global_nodes,
    global_point_count,
    attribute_travel_nodes,
    weapon_set_1_nodes,
    ws1_point_count,
    weapon_set_2_nodes,
    ws2_point_count,
    weapon_set_3_nodes,
    ws3_point_count,
    max_weapon_set_points: maxWeaponSetPoints,
    point_budget,
    ...(baseCtx ? { preserved_ascendancy_nodes: preservedAscendancyNodes } : {}),
    ...(baseCtx ? { preserved_quest_nodes: preservedQuestNodes } : {}),
    resolved_targets,
    unresolved_targets,
    dropped_targets,
    over_budget_by,
    warnings,
    ...(stat_matches ? { stat_matches } : {}),
    connectivity_verified,
    pob_spec_xml,
    ...(patched_xml !== undefined ? { patched_xml } : {}),
  };
}
