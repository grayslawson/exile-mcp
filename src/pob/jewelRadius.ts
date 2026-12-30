import { HISTORIC_JEWEL_RADIUS_UNITS } from "./historicJewels.js";
import { isSinisterJewelSocket } from "./jewels.js";
import type { ParsedPobBuild } from "./parser.js";
import { resolveTreePack, type BundledTreeNode, type BundledTreePack, type PobTreeAnalysis } from "./tree.js";

/**
 * PoE2 1.0 jewel radius distances in passive tree coordinate units.
 * Derived directly from PathOfBuilding-PoE2 `src/Modules/Data.lua` (`data.jewelRadii["0_1"]`:
 * 1000 / 1150 / 1300 / 1500) multiplied by `src/Data/Misc.lua`
 * `PassiveTreeJewelDistanceMultiplier = 0.84`.
 */
export const POE2_1_0_JEWEL_RADIUS_UNITS = {
  small: 840, // 1000 * 0.84
  medium: 966, // 1150 * 0.84 (e.g. Against the Darkness, Time-Lost jewels)
  large: HISTORIC_JEWEL_RADIUS_UNITS.large, // 1092 (1300 * 0.84)
  very_large: HISTORIC_JEWEL_RADIUS_UNITS.very_large, // 1260 (1500 * 0.84)
} as const;

export type JewelRadiusKey = keyof typeof POE2_1_0_JEWEL_RADIUS_UNITS;
export type RadiusJewelFocus = "notables" | "small" | "both";

type TreeNodeWithPosition = BundledTreeNode & {
  x?: number;
  y?: number;
  g?: number;
  orb?: number;
  oidx?: number;
  orbitIndex?: number;
};

type TreePackWithGeometry = BundledTreePack & {
  groups?: Record<string, [number, number]>;
  orbitRadii?: number[];
  skillsPerOrbit?: number[];
  orbitAnglesByOrbit?: number[][];
};

export interface DetectedRadiusJewel {
  radius_key: JewelRadiusKey;
  radius_label: "Small" | "Medium" | "Large" | "Very Large";
  radius_units: number;
  focus: RadiusJewelFocus;
}

export interface RadiusCoverageCounts {
  supported: boolean;
  allocated_small: number;
  allocated_notables: number;
  allocated_total: number;
  small_node_ids: number[];
  notable_node_ids: number[];
}

export interface JewelRadiusCoverage {
  node_id: number;
  socket_name: string;
  nearby_notables: string[];
  allocated_small: number;
  allocated_notables: number;
  allocated_total: number;
  occupied: boolean;
  jewel_name?: string;
  sinister: boolean;
}

export interface RadiusJewelAuditHint {
  jewel_name: string;
  jewel_base: string;
  node_id: number;
  socket_label: string;
  radius_label: "Small" | "Medium" | "Large" | "Very Large";
  radius_units: number;
  resolution_mode: "coordinates" | "hint_only";
  focus: RadiusJewelFocus;
  current_coverage: JewelRadiusCoverage;
  better_socket?: JewelRadiusCoverage;
  suboptimal: boolean;
  message: string;
}

const RADIUS_LABEL_MAP: Readonly<Record<JewelRadiusKey, "Small" | "Medium" | "Large" | "Very Large">> = {
  small: "Small",
  medium: "Medium",
  large: "Large",
  very_large: "Very Large",
};

const EXPLICIT_RADIUS_RE = /\bRadius:\s*(Very\s+Large|Large|Medium|Small)\b/i;
const CONTROLLED_METAMORPHOSIS_RING_RE = /\b(Very\s+Large|Large|Medium|Small)\s+Ring\b/i;
const NOTABLE_IN_RADIUS_RE = /\bNotable\s+Passive\s+Skills?\s+in\s+Radius\b/i;
const SMALL_IN_RADIUS_RE = /\bSmall\s+Passive\s+Skills?\s+in\s+Radius\b/i;
const GENERIC_IN_RADIUS_RE = /\bin\s+Radius\b/i;
const KNOWN_TIMELESS_RE = /\b(?:Heroic\s+Tragedy|Undying\s+Hate|Timeless\s+Jewel)\b/i;
const KNOWN_AGAINST_DARKNESS_RE = /\bAgainst\s+the\s+Darkness\b/i;
const KNOWN_TIME_LOST_RE = /\bTime-Lost\b/i;
const KNOWN_CONTROLLED_METAMORPHOSIS_RE = /\bControlled\s+Metamorphosis\b/i;

function normalizeRadiusKey(raw: string): JewelRadiusKey {
  const norm = raw.trim().toLowerCase().replace(/\s+/g, "_");
  if (norm === "small" || norm === "medium" || norm === "large" || norm === "very_large") {
    return norm;
  }
  return "medium";
}

function getNodeCoords(node: TreeNodeWithPosition | undefined, pack: TreePackWithGeometry): { x: number; y: number } | null {
  if (!node) return null;
  if (typeof node.x === "number" && Number.isFinite(node.x) && typeof node.y === "number" && Number.isFinite(node.y)) {
    return { x: node.x, y: node.y };
  }
  if (typeof node.g === "number" && pack.groups) {
    const grp = pack.groups[String(node.g)];
    if (!Array.isArray(grp) || grp.length < 2 || !Number.isFinite(grp[0]) || !Number.isFinite(grp[1])) {
      return null;
    }
    const orbit = node.orb ?? 0;
    if (orbit === 0) {
      return { x: grp[0], y: grp[1] };
    }
    const orbitIndex = node.oidx ?? node.orbitIndex;
    const radius = pack.orbitRadii?.[orbit];
    if (typeof orbitIndex !== "number" || !Number.isFinite(orbitIndex) || typeof radius !== "number" || !Number.isFinite(radius)) {
      // Avoid collapsing non-zero orbit nodes onto the raw group center.
      return null;
    }
    const anglesRow = pack.orbitAnglesByOrbit?.[orbit];
    let angle: number;
    if (anglesRow && typeof anglesRow[orbitIndex] === "number" && Number.isFinite(anglesRow[orbitIndex])) {
      angle = anglesRow[orbitIndex];
    } else {
      const perOrbit = pack.skillsPerOrbit?.[orbit];
      if (typeof perOrbit !== "number" || !Number.isFinite(perOrbit) || perOrbit <= 0) {
        return null;
      }
      angle = (2 * Math.PI * orbitIndex) / perOrbit;
    }
    return {
      x: Math.round(grp[0] + Math.sin(angle) * radius),
      y: Math.round(grp[1] - Math.cos(angle) * radius),
    };
  }
  return null;
}

/**
 * Finds the nearest 2–3 landmark Notables to a Jewel Socket by BFS hop distance on the passive tree graph.
 * Returns `[]` for unknown nodes, off-graph sockets (e.g. Sinister sockets with no `adj` entries),
 * or graphs without reachable Notables.
 */
export function findNearestLandmarkNotables(
  socketNodeId: number,
  pack: BundledTreePack,
  opts: { limit?: number; maxHops?: number } = {},
): string[] {
  if (!Number.isInteger(socketNodeId) || socketNodeId <= 0) return [];
  const adj = pack.adj ?? {};
  const startNeighbors = adj[String(socketNodeId)];
  if (!startNeighbors || startNeighbors.length === 0) return [];

  const limit = Math.max(1, Math.min(5, Math.floor(opts.limit ?? 3)));
  const maxHops = Math.max(1, Math.min(16, Math.floor(opts.maxHops ?? 10)));

  const dist = new Map<number, number>([[socketNodeId, 0]]);
  const queue: number[] = [socketNodeId];
  const found: Array<{ id: number; name: string; hops: number }> = [];
  let head = 0;
  let foundDepthLimit: number | null = null;

  while (head < queue.length) {
    const cur = queue[head++]!;
    const d = dist.get(cur)!;
    if (foundDepthLimit !== null && d >= foundDepthLimit) continue;
    if (d >= maxHops) continue;

    for (const nbr of adj[String(cur)] ?? []) {
      if (dist.has(nbr)) continue;
      const nextDist = d + 1;
      dist.set(nbr, nextDist);
      queue.push(nbr);

      const node = pack.nodes[String(nbr)];
      if (!node || node.k !== "notable" || node.q === 1 || node.a) continue;
      const name = node.n?.trim();
      if (!name) continue;

      found.push({ id: nbr, name, hops: nextDist });
      if (foundDepthLimit === null && found.length >= limit) {
        foundDepthLimit = nextDist;
      }
    }
  }

  found.sort((a, b) => a.hops - b.hops || a.id - b.id);

  const uniqueNames: string[] = [];
  const seen = new Set<string>();
  for (const entry of found) {
    const key = entry.name.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    uniqueNames.push(entry.name);
    if (uniqueNames.length >= limit) break;
  }
  return uniqueNames;
}

/**
 * Computes nearest landmark Notable names for a set of Jewel Socket node IDs,
 * using an already-loaded `pack` or resolving `data/tree-1.0.json.gz`.
 */
export function getJewelSocketLandmarkMap(
  socketNodeIds: readonly number[],
  opts: { pack?: BundledTreePack; dataPath?: string; limit?: number; maxHops?: number } = {},
): Map<number, string[]> {
  const out = new Map<number, string[]>();
  const uniqueIds = [...new Set(socketNodeIds.filter((id) => Number.isInteger(id) && id > 0))];
  if (uniqueIds.length === 0) return out;

  const pack = opts.pack ?? resolveTreePack({ dataPath: opts.dataPath }).raw;
  for (const id of uniqueIds) {
    out.set(id, findNearestLandmarkNotables(id, pack, { limit: opts.limit, maxHops: opts.maxHops }));
  }
  return out;
}

/**
 * Formats a Jewel Socket label with human-readable landmark Notables so users never get bare IDs like `#20785`.
 * Example: `#20785 (Jewel Socket, near Inspiring Leader, Symbol of Defiance)`
 */
export function formatJewelSocketLabel(
  socketNodeId: number,
  socketName: string,
  nearbyNotables?: readonly string[],
): string {
  const baseName = socketName?.trim() || "Jewel Socket";
  if (nearbyNotables && nearbyNotables.length > 0) {
    return `#${socketNodeId} (${baseName}, near ${nearbyNotables.join(", ")})`;
  }
  return `#${socketNodeId} (${baseName})`;
}

/**
 * Detects whether a socketed jewel is a radius jewel (e.g. Against the Darkness, Time-Lost jewels,
 * Controlled Metamorphosis, Timeless Jewels, or any jewel with explicit `Radius:` / `in Radius` mods).
 */
export function detectRadiusJewel(jewel: {
  name?: string;
  base?: string;
  implicits?: readonly string[];
  explicits?: readonly string[];
  mods?: readonly string[];
  raw?: string;
}): DetectedRadiusJewel | null {
  const name = jewel.name?.trim() ?? "";
  const base = jewel.base?.trim() ?? "";
  const titleText = `${name} ${base}`.trim();
  const modLines = [
    ...(jewel.implicits ?? []),
    ...(jewel.explicits ?? []),
    ...(jewel.mods ?? []),
    ...(jewel.raw ? [jewel.raw] : []),
  ];
  const fullModText = modLines.join("\n");

  const hasNotableMod = NOTABLE_IN_RADIUS_RE.test(fullModText);
  const hasSmallMod = SMALL_IN_RADIUS_RE.test(fullModText);
  const explicitRadiusMatch = fullModText.match(EXPLICIT_RADIUS_RE);
  const ringMatch = KNOWN_CONTROLLED_METAMORPHOSIS_RE.test(titleText)
    ? fullModText.match(CONTROLLED_METAMORPHOSIS_RING_RE)
    : null;

  let radiusKey: JewelRadiusKey | null = null;
  if (explicitRadiusMatch?.[1]) {
    radiusKey = normalizeRadiusKey(explicitRadiusMatch[1]);
  } else if (ringMatch?.[1]) {
    radiusKey = normalizeRadiusKey(ringMatch[1]);
  } else if (KNOWN_TIMELESS_RE.test(titleText)) {
    radiusKey = "very_large";
  } else if (KNOWN_AGAINST_DARKNESS_RE.test(titleText) || KNOWN_TIME_LOST_RE.test(titleText)) {
    radiusKey = "medium";
  } else if (KNOWN_CONTROLLED_METAMORPHOSIS_RE.test(titleText)) {
    radiusKey = "large";
  } else if (hasNotableMod || hasSmallMod || GENERIC_IN_RADIUS_RE.test(fullModText)) {
    radiusKey = "medium";
  }

  if (!radiusKey) return null;

  const focus: RadiusJewelFocus =
    hasNotableMod && hasSmallMod
      ? "both"
      : hasNotableMod
        ? "notables"
        : hasSmallMod
          ? "small"
          : "both";

  return {
    radius_key: radiusKey,
    radius_label: RADIUS_LABEL_MAP[radiusKey],
    radius_units: POE2_1_0_JEWEL_RADIUS_UNITS[radiusKey],
    focus,
  };
}

/**
 * Counts allocated Small Passives and Notables strictly within `radiusUnits` of `socketNodeId`.
 * Returns `supported: false` when coordinate/group geometry is absent on the provided tree pack.
 */
export function countAllocatedNodesInRadius(
  socketNodeId: number,
  radiusUnits: number,
  allocatedNodeIds: readonly number[],
  pack: BundledTreePack,
  opts: { socketName?: string; dataPath?: string } = {},
): RadiusCoverageCounts {
  const geomPack = pack as TreePackWithGeometry;
  const socketNode = geomPack.nodes[String(socketNodeId)] as TreeNodeWithPosition | undefined;
  const sinister = isSinisterJewelSocket(socketNodeId, {
    socketName: opts.socketName ?? socketNode?.n,
    nodeStats: socketNode?.s,
    dataPath: opts.dataPath,
  });

  if (sinister) {
    return {
      supported: true,
      allocated_small: 0,
      allocated_notables: 0,
      allocated_total: 0,
      small_node_ids: [],
      notable_node_ids: [],
    };
  }

  const socketCoords = getNodeCoords(socketNode, geomPack);
  if (!socketCoords) {
    return {
      supported: false,
      allocated_small: 0,
      allocated_notables: 0,
      allocated_total: 0,
      small_node_ids: [],
      notable_node_ids: [],
    };
  }

  const smallIds: number[] = [];
  const notableIds: number[] = [];
  const seen = new Set<number>();

  for (const rawId of allocatedNodeIds) {
    if (!Number.isInteger(rawId) || rawId <= 0 || rawId === socketNodeId || seen.has(rawId)) continue;
    seen.add(rawId);

    const node = geomPack.nodes[String(rawId)] as TreeNodeWithPosition | undefined;
    if (!node || node.q === 1 || node.a) continue;
    if (node.k !== "small" && node.k !== "notable") continue;

    const coords = getNodeCoords(node, geomPack);
    if (!coords) continue;

    const distance = Math.hypot(coords.x - socketCoords.x, coords.y - socketCoords.y);
    if (distance > radiusUnits) continue;

    if (node.k === "small") {
      smallIds.push(rawId);
    } else {
      notableIds.push(rawId);
    }
  }

  smallIds.sort((a, b) => a - b);
  notableIds.sort((a, b) => a - b);

  return {
    supported: true,
    allocated_small: smallIds.length,
    allocated_notables: notableIds.length,
    allocated_total: smallIds.length + notableIds.length,
    small_node_ids: smallIds,
    notable_node_ids: notableIds,
  };
}

function isStrictlyBetterCoverage(
  candidate: JewelRadiusCoverage,
  current: JewelRadiusCoverage,
  focus: RadiusJewelFocus,
): boolean {
  if (candidate.sinister || candidate.node_id === current.node_id) return false;
  if (current.sinister) {
    return candidate.allocated_total > 0 || candidate.allocated_small > 0 || candidate.allocated_notables > 0;
  }
  if (focus === "notables") {
    return (
      candidate.allocated_notables > current.allocated_notables ||
      (candidate.allocated_notables === current.allocated_notables &&
        candidate.allocated_small > current.allocated_small)
    );
  }
  if (focus === "small") {
    return (
      candidate.allocated_small > current.allocated_small ||
      (candidate.allocated_small === current.allocated_small &&
        candidate.allocated_notables > current.allocated_notables)
    );
  }
  return (
    candidate.allocated_total > current.allocated_total ||
    (candidate.allocated_notables > current.allocated_notables &&
      candidate.allocated_small >= current.allocated_small) ||
    (candidate.allocated_small > current.allocated_small &&
      candidate.allocated_notables >= current.allocated_notables)
  );
}

function compareCoverageScore(a: JewelRadiusCoverage, b: JewelRadiusCoverage, focus: RadiusJewelFocus): number {
  if (focus === "notables") {
    return (
      a.allocated_notables - b.allocated_notables ||
      a.allocated_small - b.allocated_small ||
      b.node_id - a.node_id
    );
  }
  if (focus === "small") {
    return (
      a.allocated_small - b.allocated_small ||
      a.allocated_notables - b.allocated_notables ||
      b.node_id - a.node_id
    );
  }
  return (
    a.allocated_total - b.allocated_total ||
    a.allocated_notables - b.allocated_notables ||
    a.allocated_small - b.allocated_small ||
    b.node_id - a.node_id
  );
}

function formatCoverageCounts(cov: JewelRadiusCoverage): string {
  return `${cov.allocated_notables} allocated Notable${cov.allocated_notables === 1 ? "" : "s"} and ${cov.allocated_small} allocated Small Passive${cov.allocated_small === 1 ? "" : "s"}`;
}

/**
 * Formats a concise signed delta summary between two coverage entries for bottleneck impact text.
 */
export function formatCoverageDelta(current: JewelRadiusCoverage, target: JewelRadiusCoverage): string {
  const parts: string[] = [];
  const dNotables = target.allocated_notables - current.allocated_notables;
  const dSmall = target.allocated_small - current.allocated_small;
  if (dNotables !== 0) {
    parts.push(`${dNotables > 0 ? "+" : ""}${dNotables} Notable${Math.abs(dNotables) === 1 ? "" : "s"}`);
  }
  if (dSmall !== 0) {
    parts.push(`${dSmall > 0 ? "+" : ""}${dSmall} Small Passive${Math.abs(dSmall) === 1 ? "" : "s"}`);
  }
  const deltaSummary = parts.length > 0 ? `${parts.join(", ")} ` : "";
  return `${deltaSummary}(total ${current.allocated_total} → ${target.allocated_total} allocated nodes in radius).`;
}

interface CandidateJewelEntry {
  node_id: number;
  name: string;
  base: string;
  implicits: string[];
  explicits: string[];
  mods: string[];
  raw?: string;
}

function collectSocketedJewels(
  build: ParsedPobBuild,
  tree: Pick<PobTreeAnalysis, "jewel_sockets">,
): CandidateJewelEntry[] {
  const byNode = new Map<number, CandidateJewelEntry>();
  for (const j of build.jewels ?? []) {
    if (!Number.isInteger(j.nodeId) || j.nodeId <= 0) continue;
    byNode.set(j.nodeId, {
      node_id: j.nodeId,
      name: j.name,
      base: j.base,
      implicits: [...(j.implicits ?? [])],
      explicits: [...(j.explicits ?? [])],
      mods: [],
      raw: (j as { raw?: string }).raw,
    });
  }
  for (const s of tree.jewel_sockets) {
    if (!s.occupied || !s.jewel || byNode.has(s.node_id)) continue;
    byNode.set(s.node_id, {
      node_id: s.node_id,
      name: s.jewel.name,
      base: s.jewel.base,
      implicits: [],
      explicits: [],
      mods: [...(s.jewel.mods ?? [])],
    });
  }
  return [...byNode.values()].sort((a, b) => a.node_id - b.node_id);
}

/**
 * Audits all socketed radius jewels (e.g. Against the Darkness, Time-Lost jewels, Timeless Jewels)
 * against every allocated non-Sinister Jewel Socket on the passive tree.
 * Flags any jewel where another allocated socket covers strictly more allocated Small Passives / Notables
 * in radius when coordinate/group geometry is available, or emits a clean placement hint otherwise.
 */
export function auditRadiusJewelPlacements(
  build: ParsedPobBuild,
  tree: Pick<PobTreeAnalysis, "jewel_sockets">,
  opts: { pack?: BundledTreePack; dataPath?: string; landmarkLimit?: number } = {},
): RadiusJewelAuditHint[] {
  const jewels = collectSocketedJewels(build, tree);
  if (jewels.length === 0) return [];

  const pack = opts.pack ?? resolveTreePack({ dataPath: opts.dataPath }).raw;
  const allocatedSockets = tree.jewel_sockets.filter((s) => s.allocated);
  const allSocketIds = [
    ...allocatedSockets.map((s) => s.node_id),
    ...jewels.map((j) => j.node_id),
  ];
  const landmarkMap = getJewelSocketLandmarkMap(allSocketIds, {
    pack,
    limit: opts.landmarkLimit ?? 3,
  });
  const socketInfoById = new Map(tree.jewel_sockets.map((s) => [s.node_id, s]));
  const allocatedNodeIds = build.passiveNodeIds ?? [];

  const hints: RadiusJewelAuditHint[] = [];

  for (const jewel of jewels) {
    const detected = detectRadiusJewel(jewel);
    if (!detected) continue;

    const currentSocketInfo = socketInfoById.get(jewel.node_id);
    const currentNode = pack.nodes[String(jewel.node_id)];
    const currentSocketName = currentSocketInfo?.socket_name ?? currentNode?.n ?? "Jewel Socket";
    const currentLandmarks = landmarkMap.get(jewel.node_id) ?? [];
    const socketLabel = formatJewelSocketLabel(jewel.node_id, currentSocketName, currentLandmarks);
    const currentSinister = isSinisterJewelSocket(jewel.node_id, {
      socketName: currentSocketName,
      nodeStats: currentNode?.s,
      dataPath: opts.dataPath,
    });

    const curCounts = countAllocatedNodesInRadius(
      jewel.node_id,
      detected.radius_units,
      allocatedNodeIds,
      pack,
      { socketName: currentSocketName, dataPath: opts.dataPath },
    );

    const current_coverage: JewelRadiusCoverage = {
      node_id: jewel.node_id,
      socket_name: currentSocketName,
      nearby_notables: currentLandmarks,
      allocated_small: curCounts.allocated_small,
      allocated_notables: curCounts.allocated_notables,
      allocated_total: curCounts.allocated_total,
      occupied: true,
      jewel_name: jewel.name,
      sinister: currentSinister,
    };

    if (!curCounts.supported) {
      hints.push({
        jewel_name: jewel.name,
        jewel_base: jewel.base,
        node_id: jewel.node_id,
        socket_label: socketLabel,
        radius_label: detected.radius_label,
        radius_units: detected.radius_units,
        resolution_mode: "hint_only",
        focus: detected.focus,
        current_coverage,
        suboptimal: false,
        message: `${jewel.name} in ${socketLabel} is a ${detected.radius_label} radius jewel — verify allocated Small Passive and Notable coverage in-game (PoE2 1.0 reduced radius by 30%; tree coordinates unavailable).`,
      });
      continue;
    }

    const candidates: JewelRadiusCoverage[] = [];
    for (const sock of allocatedSockets) {
      if (sock.node_id === jewel.node_id) continue;
      const sockNode = pack.nodes[String(sock.node_id)];
      const sockSinister = isSinisterJewelSocket(sock.node_id, {
        socketName: sock.socket_name,
        nodeStats: sockNode?.s,
        dataPath: opts.dataPath,
      });
      if (sockSinister) continue;

      const counts = countAllocatedNodesInRadius(
        sock.node_id,
        detected.radius_units,
        allocatedNodeIds,
        pack,
        { socketName: sock.socket_name, dataPath: opts.dataPath },
      );
      if (!counts.supported) continue;

      candidates.push({
        node_id: sock.node_id,
        socket_name: sock.socket_name,
        nearby_notables: landmarkMap.get(sock.node_id) ?? [],
        allocated_small: counts.allocated_small,
        allocated_notables: counts.allocated_notables,
        allocated_total: counts.allocated_total,
        occupied: sock.occupied,
        ...(sock.jewel?.name ? { jewel_name: sock.jewel.name } : {}),
        sinister: false,
      });
    }

    const betterCandidates = candidates
      .filter((c) => isStrictlyBetterCoverage(c, current_coverage, detected.focus))
      .sort((a, b) => compareCoverageScore(b, a, detected.focus));

    const best = betterCandidates[0];
    if (best) {
      const targetLabel = formatJewelSocketLabel(best.node_id, best.socket_name, best.nearby_notables);
      const occupancyNote = best.occupied
        ? `currently holds ${best.jewel_name ?? "another jewel"}`
        : "currently empty";
      const message = currentSinister
        ? `${jewel.name} is socketed in Sinister ${socketLabel}, which has no radius and rejects radius jewels — move it to allocated ${targetLabel} (${occupancyNote}, covers ${formatCoverageCounts(best)} in ${detected.radius_label} radius).`
        : `${jewel.name} in ${socketLabel} covers ${formatCoverageCounts(current_coverage)} in ${detected.radius_label} radius (${detected.radius_units} units); allocated ${targetLabel} (${occupancyNote}) covers ${formatCoverageCounts(best)} — consider moving it there.`;

      hints.push({
        jewel_name: jewel.name,
        jewel_base: jewel.base,
        node_id: jewel.node_id,
        socket_label: socketLabel,
        radius_label: detected.radius_label,
        radius_units: detected.radius_units,
        resolution_mode: "coordinates",
        focus: detected.focus,
        current_coverage,
        better_socket: best,
        suboptimal: true,
        message,
      });
    } else {
      const message = currentSinister
        ? `${jewel.name} is socketed in Sinister ${socketLabel}, which has no radius — allocate a normal Jewel Socket for full ${detected.radius_label} radius coverage.`
        : `${jewel.name} in ${socketLabel} covers ${formatCoverageCounts(current_coverage)} in ${detected.radius_label} radius (${detected.radius_units} units) — best among allocated non-Sinister Jewel Sockets (PoE2 1.0 reduced radius by 30%).`;
      hints.push({
        jewel_name: jewel.name,
        jewel_base: jewel.base,
        node_id: jewel.node_id,
        socket_label: socketLabel,
        radius_label: detected.radius_label,
        radius_units: detected.radius_units,
        resolution_mode: "coordinates",
        focus: detected.focus,
        current_coverage,
        suboptimal: false,
        message,
      });
    }
  }

  return hints;
}
