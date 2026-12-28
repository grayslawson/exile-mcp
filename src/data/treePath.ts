import { resolveTreePack, type BundledTreeNode, type BundledTreePack } from "../pob/tree.js";

export interface PassivePathNode {
  id: number;
  name: string;
  kind: string;
}

export interface FindShortestPassivePathInput {
  from: string;
  to: string;
  maxDepth?: number;
  dataPath?: string;
}

export interface ShortestPassivePathResult {
  from: PassivePathNode;
  to: PassivePathNode;
  point_count: number;
  hop_count: number;
  path: PassivePathNode[];
}

export interface FindMultiTargetPassivePathInput {
  from: string;
  targets: string[];
  allocated?: number[];
  maxDepth?: number;
  dataPath?: string;
}

export interface MultiTargetPassivePathLeg {
  to: PassivePathNode;
  added_points: number;
  branch_from: PassivePathNode;
  path: PassivePathNode[];
}

export interface MultiTargetPassivePathResult {
  from: PassivePathNode;
  targets: PassivePathNode[];
  point_count: number;
  total_nodes: number;
  legs: MultiTargetPassivePathLeg[];
  path: PassivePathNode[];
}

export interface FindBranchPathFromBuildInput {
  allocated: number[];
  to: string;
  maxDepth?: number;
  dataPath?: string;
}

export interface BranchPathFromBuildResult {
  to: PassivePathNode;
  already_allocated: boolean;
  added_points: number;
  branch_from: PassivePathNode;
  path: PassivePathNode[];
}

/**
 * PoE 2 1.0 jewel socket radii in passive-tree world units.
 * Patch 1.0.0 reduced all radius jewel radii by 30% from the pre-1.0 tiers (800 / 1200 / 1500 / 1800).
 */
export const JEWEL_RADIUS_UNITS_1_0 = {
  small: 560,
  medium: 840,
  large: 1050,
  very_large: 1260,
} as const;

export type JewelRadiusTier = keyof typeof JEWEL_RADIUS_UNITS_1_0;

export interface InspectJewelSocketRadiusInput {
  socket: string | number;
  radius?: JewelRadiusTier | number | string;
  dataPath?: string;
}

export interface JewelSocketCoords {
  id: number;
  name: string;
  x: number;
  y: number;
}

export interface JewelRadiusNode {
  id: number;
  name: string;
  kind: "keystone" | "notable";
  distance: number;
  x: number;
  y: number;
  stats: string[];
}

export interface JewelSocketRadiusResult {
  socket: JewelSocketCoords;
  radius: string;
  radius_units: number;
  counts: {
    keystones: number;
    notables: number;
    small: number;
  };
  keystones: JewelRadiusNode[];
  notables: JewelRadiusNode[];
  total_in_radius: number;
  sinister?: boolean;
  sockets?: JewelSocketRadiusResult[];
}

type TreeNodeWithCoords = BundledTreeNode & { x?: number; y?: number };

const KIND_SMALL = 0;
const KIND_NOTABLE = 1;
const KIND_KEYSTONE = 2;
const KIND_JEWEL = 3;
const KIND_CLASS_START = 4;

/**
 * Class start node IDs verified directly against `data/tree-1.0.json.gz` adjacency:
 *   44683 (SIX)      -> Monk, Shadow (Invoker, Acolyte of Chayula, Martial Artist, Assassin, Infiltrator)
 *   47175 (MARAUDER) -> Warrior (Titan, Warbringer, Smith of Kitava)
 *   50459 (RANGER)   -> Ranger, Huntress (Deadeye, Pathfinder, Amazon, Ritualist, Spirit Walker)
 *   50986 (DUELIST)  -> Mercenary, Duelist (Witchhunter, Tactician, Gemling Legionnaire, Knight, Master at Arms)
 *   54447 (WITCH)    -> Witch, Sorceress (Infernalist, Blood Mage, Lich, Stormweaver, Chronomancer, Disciple of Varashta)
 *   61525 (TEMPLAR)  -> Druid, Templar (Shaman, Oracle)
 */
const CLASS_START_NODE_BY_NAME: Record<string, number> = {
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

interface CachedPathIndex {
  classStartSet: Set<number>;
  nameToIds: Map<string, number[]>;
  ascToStartId: Map<string, number>;
  /** Dense integer-indexed graph for sub-millisecond BFS traversal. */
  denseCount: number;
  nodeIdToIdx: Map<number, number>;
  idxToNodeId: Int32Array;
  denseAdj: Int32Array[];
  /** Dense coordinates & kind codes for fast jewel-socket radius queries. */
  nodeX: Float32Array;
  nodeY: Float32Array;
  hasCoords: Uint8Array;
  nodeKindCode: Uint8Array;
  jewelSocketIdxs: Int32Array;
}

const indexCache = new WeakMap<BundledTreePack, CachedPathIndex>();

function isMainTreeTraversable(node: BundledTreeNode | undefined): boolean {
  if (!node) return false;
  if (node.k === "ascendancy" || node.a) return false;
  if (node.q === 1) return false;
  const kindStr = node.k as string;
  if (kindStr === "mastery" || kindStr === "cluster") return false;
  return true;
}

function kindPriority(node: BundledTreeNode | undefined): number {
  if (!node) return 0;
  if (node.k === "keystone") return 4;
  if (node.k === "notable") return 3;
  if (node.k === "jewel" || node.js === 1) return 2;
  return 1;
}

function getPathIndex(raw: BundledTreePack): CachedPathIndex {
  const cached = indexCache.get(raw);
  if (cached) return cached;

  const classStartSet = new Set<number>(raw.classStartIds ?? Object.values(CLASS_START_NODE_BY_NAME));
  const nameToIds = new Map<string, number[]>();
  const ascToStartId = new Map<string, number>();

  // Map each ascendancy name to its adjacent main-tree class start node
  for (const startId of classStartSet) {
    for (const neighborId of raw.adj?.[String(startId)] ?? []) {
      const nb = raw.nodes[String(neighborId)];
      if (nb?.a) ascToStartId.set(nb.a.toLowerCase(), startId);
    }
  }

  const traversableIds: number[] = [];
  const nodeIdToIdx = new Map<number, number>();

  for (const [idStr, node] of Object.entries(raw.nodes)) {
    if (!isMainTreeTraversable(node)) continue;
    const id = Number(idStr);
    nodeIdToIdx.set(id, traversableIds.length);
    traversableIds.push(id);
    const key = node.n.trim().toLowerCase();
    if (!key) continue;
    const list = nameToIds.get(key);
    if (list) list.push(id);
    else nameToIds.set(key, [id]);
  }

  for (const list of nameToIds.values()) {
    list.sort((a, b) => kindPriority(raw.nodes[String(b)]) - kindPriority(raw.nodes[String(a)]) || a - b);
  }

  const denseCount = traversableIds.length;
  const idxToNodeId = Int32Array.from(traversableIds);
  const denseAdj: Int32Array[] = new Array(denseCount);
  const nodeX = new Float32Array(denseCount);
  const nodeY = new Float32Array(denseCount);
  const hasCoords = new Uint8Array(denseCount);
  const nodeKindCode = new Uint8Array(denseCount);
  const jewelSockets: number[] = [];
  const adj = raw.adj ?? {};
  for (let i = 0; i < denseCount; i++) {
    const id = idxToNodeId[i]!;
    const node = raw.nodes[String(id)] as TreeNodeWithCoords | undefined;
    if (node && typeof node.x === "number" && typeof node.y === "number") {
      nodeX[i] = node.x;
      nodeY[i] = node.y;
      hasCoords[i] = 1;
    }
    if (classStartSet.has(id)) {
      nodeKindCode[i] = KIND_CLASS_START;
    } else if (node?.k === "keystone") {
      nodeKindCode[i] = KIND_KEYSTONE;
    } else if (node?.k === "notable") {
      nodeKindCode[i] = KIND_NOTABLE;
    } else if (node?.k === "jewel" || node?.js === 1) {
      nodeKindCode[i] = KIND_JEWEL;
      jewelSockets.push(i);
    } else {
      nodeKindCode[i] = KIND_SMALL;
    }

    const rawNbs = adj[String(id)];
    if (!rawNbs || rawNbs.length === 0) {
      denseAdj[i] = new Int32Array(0);
      continue;
    }
    const mapped: number[] = [];
    for (let j = 0; j < rawNbs.length; j++) {
      const nbIdx = nodeIdToIdx.get(rawNbs[j]!);
      if (nbIdx !== undefined) mapped.push(nbIdx);
    }
    denseAdj[i] = Int32Array.from(mapped);
  }

  const jewelSocketIdxs = Int32Array.from(jewelSockets);
  const built: CachedPathIndex = {
    classStartSet,
    nameToIds,
    ascToStartId,
    denseCount,
    nodeIdToIdx,
    idxToNodeId,
    denseAdj,
    nodeX,
    nodeY,
    hasCoords,
    nodeKindCode,
    jewelSocketIdxs,
  };
  indexCache.set(raw, built);
  return built;
}

function resolveEndpointIds(
  query: string,
  raw: BundledTreePack,
  idx: CachedPathIndex,
): { ids: number[]; isClassStart: boolean } {
  const trimmed = query.trim();
  if (!trimmed) {
    throw new Error("Passive tree endpoint query cannot be empty.");
  }

  // Numeric node ID
  if (/^\d+$/.test(trimmed)) {
    const id = Number(trimmed);
    const node = raw.nodes[String(id)];
    if (!isMainTreeTraversable(node)) {
      throw new Error(`Passive node ID ${id} is missing or not on the main passive tree.`);
    }
    return { ids: [id], isClassStart: idx.classStartSet.has(id) };
  }

  const lower = trimmed.toLowerCase();

  // Class start alias (e.g. "Ranger", "Witch", "Monk", "Warrior", "Mercenary", "Sorceress", "Huntress", "Druid")
  const classStart = CLASS_START_NODE_BY_NAME[lower];
  if (classStart !== undefined && raw.nodes[String(classStart)]) {
    return { ids: [classStart], isClassStart: true };
  }

  // Ascendancy name mapped to its base class start node on the main tree
  const ascStart = idx.ascToStartId.get(lower);
  if (ascStart !== undefined && raw.nodes[String(ascStart)]) {
    return { ids: [ascStart], isClassStart: true };
  }

  // Exact node name match
  const exact = idx.nameToIds.get(lower);
  if (exact && exact.length > 0) {
    return { ids: exact, isClassStart: exact.some((id) => idx.classStartSet.has(id)) };
  }

  // Fallback substring match (preferring keystones/notables)
  const candidates: number[] = [];
  for (const [nameLower, ids] of idx.nameToIds.entries()) {
    if (nameLower.includes(lower)) {
      for (const id of ids) candidates.push(id);
    }
  }
  if (candidates.length > 0) {
    candidates.sort((a, b) => kindPriority(raw.nodes[String(b)]) - kindPriority(raw.nodes[String(a)]) || a - b);
    return { ids: [candidates[0]!], isClassStart: idx.classStartSet.has(candidates[0]!) };
  }

  throw new Error(`Could not resolve passive tree node or class start "${trimmed}".`);
}

function toPathNode(id: number, raw: BundledTreePack, classStartSet: Set<number>): PassivePathNode {
  const node = raw.nodes[String(id)];
  return {
    id,
    name: node?.n ?? `Node #${id}`,
    kind: classStartSet.has(id) ? "class_start" : (node?.k ?? "small"),
  };
}

function normalizeMaxDepth(maxDepth?: number): number {
  return typeof maxDepth === "number" && Number.isFinite(maxDepth) && maxDepth >= 0
    ? Math.trunc(maxDepth)
    : 150;
}

function runMultiSourceBfs(
  idx: CachedPathIndex,
  startIdxs: number[],
  goalMask: Uint8Array,
  maxDepth: number,
): { foundIdx: number; pathIdxs: number[] } | null {
  for (let i = 0; i < startIdxs.length; i++) {
    const sIdx = startIdxs[i]!;
    if (goalMask[sIdx] === 1) {
      return { foundIdx: sIdx, pathIdxs: [sIdx] };
    }
  }

  const visited = new Uint8Array(idx.denseCount);
  const parent = new Int32Array(idx.denseCount);
  parent.fill(-1);
  const depth = new Int32Array(idx.denseCount);
  const queue = new Int32Array(idx.denseCount);

  let tail = 0;
  for (let i = 0; i < startIdxs.length; i++) {
    const sIdx = startIdxs[i]!;
    if (visited[sIdx] === 1) continue;
    visited[sIdx] = 1;
    depth[sIdx] = 0;
    queue[tail++] = sIdx;
  }

  let head = 0;
  let foundIdx = -1;
  const denseAdj = idx.denseAdj;

  while (head < tail) {
    const cur = queue[head++]!;
    const curDepth = depth[cur]!;
    if (curDepth >= maxDepth) continue;

    const neighbors = denseAdj[cur]!;
    for (let i = 0; i < neighbors.length; i++) {
      const nxt = neighbors[i]!;
      if (visited[nxt] === 1) continue;
      visited[nxt] = 1;
      parent[nxt] = cur;
      depth[nxt] = curDepth + 1;
      if (goalMask[nxt] === 1) {
        foundIdx = nxt;
        break;
      }
      queue[tail++] = nxt;
    }
    if (foundIdx !== -1) break;
  }

  if (foundIdx === -1) return null;

  const pathIdxs: number[] = [];
  let cur = foundIdx;
  while (cur !== -1) {
    pathIdxs.push(cur);
    cur = parent[cur]!;
  }
  pathIdxs.reverse();
  return { foundIdx, pathIdxs };
}

function getValidatedPack(dataPath?: string): { raw: BundledTreePack; idx: CachedPathIndex } {
  const pack = resolveTreePack({ dataPath });
  const raw = pack.raw;
  if (!raw.adj) {
    throw new Error("Bundled tree-1.0.json.gz does not contain graph adjacency (`adj`).");
  }
  return { raw, idx: getPathIndex(raw) };
}

function collectValidDenseIdxs(ids: number[] | undefined, idx: CachedPathIndex): number[] {
  if (!ids || ids.length === 0) return [];
  const out: number[] = [];
  const seen = new Uint8Array(idx.denseCount);
  for (let i = 0; i < ids.length; i++) {
    const dIdx = idx.nodeIdToIdx.get(ids[i]!);
    if (dIdx !== undefined && seen[dIdx] === 0) {
      seen[dIdx] = 1;
      out.push(dIdx);
    }
  }
  return out;
}

/**
 * Pure-TS BFS shortest main-tree passive pathfinder over `data/tree-1.0.json.gz`.
 * Excludes ascendancy-only, mastery, cluster-only, and quest-reward nodes from traversal.
 */
export function findShortestPassivePath(input: FindShortestPassivePathInput): ShortestPassivePathResult {
  const { raw, idx } = getValidatedPack(input.dataPath);
  const start = resolveEndpointIds(input.from, raw, idx);
  const goal = resolveEndpointIds(input.to, raw, idx);
  const maxDepth = normalizeMaxDepth(input.maxDepth);

  const startIdxs = collectValidDenseIdxs(start.ids, idx);
  const goalMask = new Uint8Array(idx.denseCount);
  for (const gid of goal.ids) {
    const gIdx = idx.nodeIdToIdx.get(gid);
    if (gIdx !== undefined) goalMask[gIdx] = 1;
  }

  const res = runMultiSourceBfs(idx, startIdxs, goalMask, maxDepth);
  if (!res) {
    throw new Error(
      `No main-tree passive path found from "${input.from}" to "${input.to}" within maxDepth=${maxDepth}.`,
    );
  }

  const path = res.pathIdxs.map((dIdx) => toPathNode(idx.idxToNodeId[dIdx]!, raw, idx.classStartSet));
  const hopCount = path.length - 1;
  // Class start nodes are free (0 points); every hop away allocates 1 passive point.
  const pointCount = hopCount;

  return {
    from: path[0]!,
    to: path[path.length - 1]!,
    point_count: pointCount,
    hop_count: hopCount,
    path,
  };
}

/**
 * Multi-target Steiner-tree approximation over the main passive tree.
 * Seeds from `from` (plus any valid main-tree `allocated` node IDs) and iteratively connects
 * the nearest unvisited target via multi-source BFS, merging each shortest leg into the tree.
 */
export function findMultiTargetPassivePath(
  input: FindMultiTargetPassivePathInput,
): MultiTargetPassivePathResult {
  const { raw, idx } = getValidatedPack(input.dataPath);
  const start = resolveEndpointIds(input.from, raw, idx);
  const maxDepth = normalizeMaxDepth(input.maxDepth);

  const startIdxs = collectValidDenseIdxs(start.ids, idx);
  if (startIdxs.length === 0) {
    throw new Error(`Could not resolve starting main-tree node "${input.from}".`);
  }

  const rootNode = toPathNode(idx.idxToNodeId[startIdxs[0]!]!, raw, idx.classStartSet);
  const inComponent = new Uint8Array(idx.denseCount);
  const componentIdxs: number[] = [];
  const seedNode = (dIdx: number): void => {
    if (inComponent[dIdx] === 0) {
      inComponent[dIdx] = 1;
      componentIdxs.push(dIdx);
    }
  };

  for (const sIdx of startIdxs) seedNode(sIdx);
  for (const aIdx of collectValidDenseIdxs(input.allocated, idx)) seedNode(aIdx);

  if (!input.targets || input.targets.length === 0) {
    return {
      from: rootNode,
      targets: [],
      point_count: 0,
      total_nodes: 1,
      legs: [],
      path: [rootNode],
    };
  }

  interface PendingTarget {
    query: string;
    goalIdxs: number[];
    reached: boolean;
  }

  const pending: PendingTarget[] = [];
  const seenTargetKeys = new Set<string>();
  for (const targetQuery of input.targets) {
    const resolved = resolveEndpointIds(targetQuery, raw, idx);
    const goalIdxs = collectValidDenseIdxs(resolved.ids, idx);
    if (goalIdxs.length === 0) {
      throw new Error(`Could not resolve main-tree target "${targetQuery}".`);
    }
    const key = goalIdxs.slice().sort((a, b) => a - b).join(",");
    if (seenTargetKeys.has(key)) continue;
    seenTargetKeys.add(key);
    pending.push({ query: targetQuery, goalIdxs, reached: false });
  }

  const legs: MultiTargetPassivePathLeg[] = [];
  const reachedTargetNodes: PassivePathNode[] = [];
  const combinedPath: PassivePathNode[] = [rootNode];
  const inCombinedPath = new Uint8Array(idx.denseCount);
  inCombinedPath[startIdxs[0]!] = 1;
  let totalAddedPoints = 0;

  // Record 0-point legs for targets already inside the initial seed component.
  for (const t of pending) {
    const hit = t.goalIdxs.find((gIdx) => inComponent[gIdx] === 1);
    if (hit !== undefined) {
      t.reached = true;
      const node = toPathNode(idx.idxToNodeId[hit]!, raw, idx.classStartSet);
      reachedTargetNodes.push(node);
      legs.push({ to: node, added_points: 0, branch_from: node, path: [node] });
    }
  }

  const goalMask = new Uint8Array(idx.denseCount);
  while (true) {
    goalMask.fill(0);
    let remainingCount = 0;
    for (const t of pending) {
      if (t.reached) continue;
      remainingCount++;
      for (const gIdx of t.goalIdxs) goalMask[gIdx] = 1;
    }
    if (remainingCount === 0) break;

    const res = runMultiSourceBfs(idx, componentIdxs, goalMask, maxDepth);
    if (!res) {
      const unreachable = pending
        .filter((t) => !t.reached)
        .map((t) => `"${t.query}"`)
        .join(", ");
      throw new Error(
        `No main-tree passive path found from "${input.from}" to target(s) ${unreachable} within maxDepth=${maxDepth}.`,
      );
    }

    const legPathNodes = res.pathIdxs.map((dIdx) => toPathNode(idx.idxToNodeId[dIdx]!, raw, idx.classStartSet));
    const branchFrom = legPathNodes[0]!;
    const targetNode = legPathNodes[legPathNodes.length - 1]!;
    const addedIdxs = res.pathIdxs.slice(1);
    const addedPoints = addedIdxs.length;

    for (const dIdx of addedIdxs) {
      seedNode(dIdx);
      if (inCombinedPath[dIdx] === 0) {
        inCombinedPath[dIdx] = 1;
        combinedPath.push(toPathNode(idx.idxToNodeId[dIdx]!, raw, idx.classStartSet));
      }
    }
    totalAddedPoints += addedPoints;

    legs.push({
      to: targetNode,
      added_points: addedPoints,
      branch_from: branchFrom,
      path: legPathNodes,
    });
    reachedTargetNodes.push(targetNode);

    // Mark the reached target (and any other pending target lying directly on this leg).
    const addedSet = new Set<number>(addedIdxs);
    for (const t of pending) {
      if (t.reached) continue;
      const hitIdx = t.goalIdxs.find((gIdx) => addedSet.has(gIdx));
      if (hitIdx === undefined) continue;
      t.reached = true;
      if (hitIdx !== res.foundIdx) {
        const passThrough = toPathNode(idx.idxToNodeId[hitIdx]!, raw, idx.classStartSet);
        reachedTargetNodes.push(passThrough);
        legs.push({ to: passThrough, added_points: 0, branch_from: passThrough, path: [passThrough] });
      }
    }
  }

  return {
    from: rootNode,
    targets: reachedTargetNodes,
    point_count: totalAddedPoints,
    total_nodes: combinedPath.length,
    legs,
    path: combinedPath,
  };
}

/**
 * Multi-source BFS from a player's currently allocated main-tree passive node IDs
 * to a target node/keystone name or ID. Ignores ascendancy, quest, and unknown IDs in `allocated`.
 */
export function findBranchPathFromBuild(input: FindBranchPathFromBuildInput): BranchPathFromBuildResult {
  const { raw, idx } = getValidatedPack(input.dataPath);
  const startIdxs = collectValidDenseIdxs(input.allocated, idx);
  if (startIdxs.length === 0) {
    throw new Error("`allocated` contains no valid main-tree passive node IDs.");
  }

  const goal = resolveEndpointIds(input.to, raw, idx);
  const goalMask = new Uint8Array(idx.denseCount);
  for (const gid of goal.ids) {
    const gIdx = idx.nodeIdToIdx.get(gid);
    if (gIdx !== undefined) goalMask[gIdx] = 1;
  }

  const maxDepth = normalizeMaxDepth(input.maxDepth);
  const res = runMultiSourceBfs(idx, startIdxs, goalMask, maxDepth);
  if (!res) {
    throw new Error(
      `No main-tree passive path found from allocated build nodes to "${input.to}" within maxDepth=${maxDepth}.`,
    );
  }

  const path = res.pathIdxs.map((dIdx) => toPathNode(idx.idxToNodeId[dIdx]!, raw, idx.classStartSet));
  const alreadyAllocated = path.length === 1;
  const branchFrom = path[0]!;
  const targetNode = path[path.length - 1]!;

  return {
    to: targetNode,
    already_allocated: alreadyAllocated,
    added_points: path.length - 1,
    branch_from: branchFrom,
    path,
  };
}

function resolveJewelRadius(radius: InspectJewelSocketRadiusInput["radius"]): { label: string; units: number } {
  if (radius === undefined) {
    return { label: "medium", units: JEWEL_RADIUS_UNITS_1_0.medium };
  }
  if (typeof radius === "number") {
    if (!Number.isFinite(radius) || radius <= 0) {
      throw new Error(`Invalid jewel radius: ${String(radius)}. Expected a positive number or small/medium/large/very_large.`);
    }
    return { label: String(radius), units: radius };
  }
  const normalized = radius.trim().toLowerCase().replace(/[\s-]+/g, "_");
  if (normalized in JEWEL_RADIUS_UNITS_1_0) {
    const key = normalized as JewelRadiusTier;
    return { label: key, units: JEWEL_RADIUS_UNITS_1_0[key] };
  }
  const asNum = Number(normalized);
  if (Number.isFinite(asNum) && asNum > 0) {
    return { label: String(asNum), units: asNum };
  }
  throw new Error(
    `Unknown jewel radius "${radius}". Expected one of: small, medium, large, very_large, or a positive numeric value.`,
  );
}

function isSinisterSocketName(name: string): boolean {
  const lower = name.toLowerCase();
  return lower.includes("sinister") || lower.includes("zarokh");
}

function inspectSingleSocketIdx(
  socketIdx: number,
  radiusLabel: string,
  radiusUnits: number,
  raw: BundledTreePack,
  idx: CachedPathIndex,
  seenKeystones?: Set<number>,
  seenNotables?: Set<number>,
  seenSmall?: Set<number>,
): JewelSocketRadiusResult {
  const socketId = idx.idxToNodeId[socketIdx]!;
  const socketNode = raw.nodes[String(socketId)] as TreeNodeWithCoords;
  const sx = idx.nodeX[socketIdx]!;
  const sy = idx.nodeY[socketIdx]!;
  const rSq = radiusUnits * radiusUnits;

  const keystones: JewelRadiusNode[] = [];
  const notables: JewelRadiusNode[] = [];
  let smallCount = 0;

  for (let i = 0; i < idx.denseCount; i++) {
    if (i === socketIdx || idx.hasCoords[i] === 0) continue;
    const dx = idx.nodeX[i]! - sx;
    const dy = idx.nodeY[i]! - sy;
    const dSq = dx * dx + dy * dy;
    if (dSq > rSq) continue;

    const kindCode = idx.nodeKindCode[i]!;
    if (kindCode === KIND_SMALL) {
      smallCount++;
      seenSmall?.add(i);
      continue;
    }
    if (kindCode !== KIND_KEYSTONE && kindCode !== KIND_NOTABLE) continue;

    const id = idx.idxToNodeId[i]!;
    const node = raw.nodes[String(id)] as TreeNodeWithCoords;
    const entry: JewelRadiusNode = {
      id,
      name: node.n,
      kind: kindCode === KIND_KEYSTONE ? "keystone" : "notable",
      distance: Math.round(Math.sqrt(dSq) * 10) / 10,
      x: node.x ?? idx.nodeX[i]!,
      y: node.y ?? idx.nodeY[i]!,
      stats: node.s ?? [],
    };
    if (kindCode === KIND_KEYSTONE) {
      keystones.push(entry);
      seenKeystones?.add(id);
    } else {
      notables.push(entry);
      seenNotables?.add(id);
    }
  }

  keystones.sort((a, b) => a.distance - b.distance || a.name.localeCompare(b.name));
  notables.sort((a, b) => a.distance - b.distance || a.name.localeCompare(b.name));

  const sinister = isSinisterSocketName(socketNode.n);
  return {
    socket: { id: socketId, name: socketNode.n, x: socketNode.x ?? sx, y: socketNode.y ?? sy },
    radius: radiusLabel,
    radius_units: radiusUnits,
    counts: {
      keystones: keystones.length,
      notables: notables.length,
      small: smallCount,
    },
    keystones,
    notables,
    total_in_radius: keystones.length + notables.length + smallCount,
    ...(sinister ? { sinister: true } : {}),
  };
}

/**
 * Inspects passive nodes falling inside a PoE 2 jewel socket's Euclidean radius
 * using exact `(x, y)` world coordinates from `data/tree-1.0.json.gz`.
 * `socket` accepts a jewel socket node ID, a class start / ascendancy / node name
 * (resolving to the nearest main-tree jewel socket), or `"all"` to inspect every socket.
 */
export function inspectJewelSocketRadius(input: InspectJewelSocketRadiusInput): JewelSocketRadiusResult {
  const { raw, idx } = getValidatedPack(input.dataPath);
  const { label: radiusLabel, units: radiusUnits } = resolveJewelRadius(input.radius);
  const socketStr = String(input.socket).trim();
  if (!socketStr) {
    throw new Error("Jewel socket query cannot be empty.");
  }

  if (socketStr.toLowerCase() === "all") {
    const seenKeystones = new Set<number>();
    const seenNotables = new Set<number>();
    const seenSmall = new Set<number>();
    const sockets: JewelSocketRadiusResult[] = [];
    const keystoneMap = new Map<number, JewelRadiusNode>();
    const notableMap = new Map<number, JewelRadiusNode>();

    for (let i = 0; i < idx.jewelSocketIdxs.length; i++) {
      const sIdx = idx.jewelSocketIdxs[i]!;
      if (idx.hasCoords[sIdx] === 0) continue;
      const res = inspectSingleSocketIdx(
        sIdx,
        radiusLabel,
        radiusUnits,
        raw,
        idx,
        seenKeystones,
        seenNotables,
        seenSmall,
      );
      sockets.push(res);
      for (const k of res.keystones) {
        const prev = keystoneMap.get(k.id);
        if (!prev || k.distance < prev.distance) keystoneMap.set(k.id, k);
      }
      for (const n of res.notables) {
        const prev = notableMap.get(n.id);
        if (!prev || n.distance < prev.distance) notableMap.set(n.id, n);
      }
    }

    sockets.sort(
      (a, b) =>
        b.counts.keystones - a.counts.keystones ||
        b.counts.notables - a.counts.notables ||
        b.total_in_radius - a.total_in_radius ||
        a.socket.id - b.socket.id,
    );

    const keystones = [...keystoneMap.values()].sort((a, b) => a.name.localeCompare(b.name));
    const notables = [...notableMap.values()].sort((a, b) => a.name.localeCompare(b.name));
    const small = seenSmall.size;
    return {
      socket: { id: 0, name: "all", x: 0, y: 0 },
      radius: radiusLabel,
      radius_units: radiusUnits,
      counts: {
        keystones: keystones.length,
        notables: notables.length,
        small,
      },
      keystones,
      notables,
      total_in_radius: keystones.length + notables.length + small,
      sockets,
    };
  }

  let resolvedSocketIdx = -1;
  if (/^\d+$/.test(socketStr)) {
    const id = Number(socketStr);
    const dIdx = idx.nodeIdToIdx.get(id);
    if (dIdx === undefined || idx.nodeKindCode[dIdx] !== KIND_JEWEL) {
      throw new Error(`Passive node ID ${id} is not a main-tree jewel socket.`);
    }
    if (idx.hasCoords[dIdx] === 0) {
      throw new Error(`Jewel socket ID ${id} is missing (x, y) coordinates.`);
    }
    resolvedSocketIdx = dIdx;
  } else {
    const anchor = resolveEndpointIds(socketStr, raw, idx);
    const anchorIdxs = collectValidDenseIdxs(anchor.ids, idx);
    const anchorIdx = anchorIdxs.find((i) => idx.hasCoords[i] === 1);
    if (anchorIdx === undefined) {
      throw new Error(`Could not resolve coordinates for "${socketStr}".`);
    }
    // If the resolved node is itself a jewel socket, inspect it directly.
    if (idx.nodeKindCode[anchorIdx] === KIND_JEWEL) {
      resolvedSocketIdx = anchorIdx;
    } else {
      const ax = idx.nodeX[anchorIdx]!;
      const ay = idx.nodeY[anchorIdx]!;
      let bestNormalIdx = -1;
      let bestNormalDistSq = Infinity;
      let bestAnyIdx = -1;
      let bestAnyDistSq = Infinity;
      for (let i = 0; i < idx.jewelSocketIdxs.length; i++) {
        const sIdx = idx.jewelSocketIdxs[i]!;
        if (idx.hasCoords[sIdx] === 0) continue;
        const dx = idx.nodeX[sIdx]! - ax;
        const dy = idx.nodeY[sIdx]! - ay;
        const dSq = dx * dx + dy * dy;
        if (dSq < bestAnyDistSq) {
          bestAnyDistSq = dSq;
          bestAnyIdx = sIdx;
        }
        const sNode = raw.nodes[String(idx.idxToNodeId[sIdx]!)];
        if (sNode && !isSinisterSocketName(sNode.n) && dSq < bestNormalDistSq) {
          bestNormalDistSq = dSq;
          bestNormalIdx = sIdx;
        }
      }
      resolvedSocketIdx = bestNormalIdx !== -1 ? bestNormalIdx : bestAnyIdx;
      if (resolvedSocketIdx === -1) {
        throw new Error(`No main-tree jewel socket found near "${socketStr}".`);
      }
    }
  }

  return inspectSingleSocketIdx(resolvedSocketIdx, radiusLabel, radiusUnits, raw, idx);
}
