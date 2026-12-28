import { existsSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { gunzipSync } from "node:zlib";
import { getUserDataDir } from "../data/pools.js";
import { lruGet, lruSet } from "../net/httpLimits.js";
import { list, pctChange as pct, runOp } from "./engine.js";
import { decodePobCodeToXml, parsePobBuild, type ParsedPobBuild, type PobJewelSlot } from "./parser.js";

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
  warnings: string[];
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
    fileURLToPath(new URL("../../data/tree-1.0.json.gz", import.meta.url)),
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
}

/** Looks up one node of the bundled tree by passive id (small, notable, keystone, socket, ascendancy, quest). */
export function lookupTreeNode(id: number, opts: { dataPath?: string } = {}): TreeNodeLookup | undefined {
  const { raw } = resolveTreePack(opts);
  const node = raw.nodes[String(id)];
  if (!node) return undefined;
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
  };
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
      if (node.nb || node.js) {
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

  regular_points_spent += Math.max(...weaponSets.map((s) => s.size));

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
    warnings,
  };
}

export interface PlanNextTreeNodesInput {
  code_or_xml?: string;
  build?: ParsedPobBuild;
  max_distance?: number;
  focus?: "balanced" | "dps" | "ehp" | "jewel";
  limit?: number;
  weapon_set?: 0 | 1 | 2;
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
  max_distance: number;
  focus: "balanced" | "dps" | "ehp" | "jewel";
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

function planSettings(params: PlanNextTreeNodesInput) {
  const build = params.build ?? (params.code_or_xml ? parsePobBuild(params.code_or_xml) : null);
  if (!build) {
    throw new Error("poe2_pob_tree_next requires either `code_or_xml` or a parsed `build`.");
  }
  // Weapon Set passives are allocated too, even when a source lists them only per set.
  const ws1 = build.weaponSet1NodeIds ?? [];
  const ws2 = build.weaponSet2NodeIds ?? [];
  const ws3 = build.weaponSet3NodeIds ?? [];
  return {
    build,
    maxDistance: Math.max(1, Math.min(10, params.max_distance ?? 4)),
    focus: (params.focus ?? "balanced") as Focus,
    limit: Math.max(1, Math.min(40, params.limit ?? 12)),
    ws: params.weapon_set === 1 || params.weapon_set === 2 ? params.weapon_set : undefined,
    allocatedIds: [...new Set([...build.passiveNodeIds, ...ws1, ...ws2, ...ws3])],
    ws1Count: new Set(ws1).size,
    ws2Count: new Set(ws2).size,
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
  return {
    ...node,
    points_needed: points,
    estimated_dps_pct: gain ? round2(gain.dps) : null,
    estimated_ehp_pct: gain ? round2(gain.ehp) : null,
    dps_per_point_pct: gain ? round2(dpsPt) : null,
    ehp_per_point_pct: gain ? round2(ehpPt) : null,
    value_per_point: gain ? round2(value) : null,
    ...extra,
    blocked_by_weapon_set: isBlocked,
    ...(isBlocked
      ? {
          block_reason: cfg.ws !== undefined
            ? `PoE2 forbids allocating ${node.kind === "jewel" ? "Jewel Sockets" : "Keystones"} with Weapon Set ${cfg.ws} points — use global passive points.`
            : `Nearest path crosses Weapon Set 1/2 passives; PoE2 requires an unbroken global passive path to allocate this ${node.kind === "jewel" ? "Jewel Socket" : "Keystone"}.`,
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
  candidates.sort(
    (a, b) => jewelFirst(b) - jewelFirst(a) || (b.value_per_point ?? 0) - (a.value_per_point ?? 0) || a.points_needed - b.points_needed,
  );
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
    max_distance: cfg.maxDistance,
    focus: cfg.focus,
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
  const fullBfs = bfsReachable(allocatedIds, allocatedSet, new Set<number>(), pack, build, maxDistance, false);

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
  return {
    ...plan,
    ...(raw.main_skill ? { main_skill: raw.main_skill } : {}),
    ...(typeof raw.main_socket_group === "number" ? { main_socket_group: raw.main_socket_group } : {}),
    ...(params.config && Object.keys(params.config).length ? { config: params.config } : {}),
    base_dps: Math.round(raw.base.dps),
    base_ehp: Math.round(raw.base.ehp),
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
