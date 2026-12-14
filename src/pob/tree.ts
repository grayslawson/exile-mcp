import { existsSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { gunzipSync } from "node:zlib";
import { getUserDataDir } from "../data/pools.js";
import { parsePobBuild, type ParsedPobBuild, type PobJewelSlot } from "./parser.js";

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
  s?: string[];
  o?: Record<string, { n: string; a?: string; s?: string[] }>;
  v?: Array<{ eid?: number; n: string; s?: string[] }>;
}

export interface BundledTreePack {
  version: "1_0";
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
  jewel_sockets: DecodedJewelSocket[];
  empty_jewel_sockets: number;
  unknown_node_ids: number[];
  warnings: string[];
}

interface IndexedTreePack {
  raw: BundledTreePack;
  smallIdSet: Set<number>;
}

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
  const cached = treeCache.get(filePath);
  if (cached) return cached;

  const gz = readFileSync(filePath);
  const raw = JSON.parse(gunzipSync(gz).toString("utf8")) as BundledTreePack;
  const indexed: IndexedTreePack = {
    raw,
    smallIdSet: new Set(raw.smallNodeIds ?? []),
  };
  treeCache.set(filePath, indexed);
  return indexed;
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
  const jewel_sockets: DecodedJewelSocket[] = [];
  const unknown_node_ids: number[] = [];
  const seenSocketNodeIds = new Set<number>();

  let regular_points_spent = 0;
  let ascendancy_points_spent = 0;
  let small_passives_count = 0;
  let ascendancy_small_count = 0;

  for (const id of uniqueNodeIds) {
    const node = pack.nodes[String(id)];
    if (!node) {
      if (smallIdSet.has(id)) {
        small_passives_count++;
        regular_points_spent++;
      } else {
        unknown_node_ids.push(id);
      }
      continue;
    }

    const resolved = resolveNodeForBuild(id, node, build);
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

    if (!isFree) regular_points_spent++;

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
  estimated_dps_pct: number;
  estimated_ehp_pct: number;
  dps_per_point_pct: number;
  ehp_per_point_pct: number;
  value_per_point: number;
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
  candidates: NextTreeNodeCandidate[];
  blocked_jewel_or_keystone_paths: NextTreeNodeCandidate[];
  warnings: string[];
}

export function scorePassiveStatsForBuild(
  stats: string[],
  kind: "notable" | "keystone" | "jewel" | "small",
  build: ParsedPobBuild,
): { dps_pct: number; ehp_pct: number } {
  if (kind === "jewel") {
    // A 4-mod endgame jewel socket typically yields ~6-8% more DPS plus ~4% EHP/utility.
    return { dps_pct: 7.0, ehp_pct: 4.0 };
  }
  const s = build.stats;
  const isCi = (s.EnergyShield ?? 0) > 500 && (s.Life ?? 0) <= 50;
  const totalEle = (s.FireDPS ?? 0) + (s.ColdDPS ?? 0) + (s.LightningDPS ?? 0);
  const isSpell = (build.skillGroups ?? []).some(
    (g) => g.enabled && g.gems.some((gm) => /spark|arc|orb|frostbolt|fireball|essence drain|contagion/i.test(gm.name)),
  );
  const isCritHeavy = (s.CritChance ?? 0) >= 25 || (s.CritMultiplier ?? 0) >= 250;

  let dps = 0;
  let ehp = 0;

  for (const line of stats) {
    const numM = line.match(/(\d+(?:\.\d+)?)/);
    const val = numM ? Number(numM[1]) : 0;

    if (/\bGain (\d+(?:\.\d+)?)% of .*Damage as Extra\b/i.test(line)) {
      dps += val * 0.85;
    } else if (/%\s*more\s+(?:Attack|Spell|Elemental|Physical|Chaos)?\s*Damage/i.test(line)) {
      dps += val;
    } else if (/%\s*increased\s+(?:Attack Speed|Cast Speed|Skill Speed)\b/i.test(line)) {
      dps += val * 0.55;
    } else if (/%\s*increased\s+(?:Critical Hit Chance|Critical Damage Bonus|Critical Strike)/i.test(line)) {
      dps += val * (isCritHeavy ? 0.16 : 0.11);
    } else if (/%\s*increased\s+Spell Damage\b/i.test(line)) {
      dps += isSpell || totalEle > 0 ? val * 0.22 : val * 0.05;
    } else if (/%\s*increased\s+(?:Attack Damage|Projectile Damage|Melee Damage|Physical Damage|Damage with Bow)\b/i.test(line)) {
      dps += !isSpell ? val * 0.24 : val * 0.04;
    } else if (/%\s*increased\s+(?:Elemental Damage|Fire Damage|Cold Damage|Lightning Damage|Chaos Damage|Damage)\b/i.test(line)) {
      dps += val * 0.2;
    } else if (/Penetrates?\s+(\d+(?:\.\d+)?)%\s+(?:Fire|Cold|Lightning|Elemental)/i.test(line)) {
      dps += val * 0.5;
    } else if (/\+\d+\s+to Level of/i.test(line)) {
      dps += val * 6.5;
    }

    if (/%\s*increased\s+maximum\s+Energy Shield\b/i.test(line)) {
      ehp += isCi || (s.EnergyShield ?? 0) > 1000 ? val * 0.45 : val * 0.18;
    } else if (/%\s*increased\s+maximum\s+Life\b/i.test(line)) {
      ehp += !isCi ? val * 0.65 : 0;
    } else if (/\+\d+\s+to\s+(?:all\s+)?(?:Elemental\s+)?Resistances?|Chaos Resistance/i.test(line)) {
      ehp += val * 0.22;
    } else if (/\+?\d+%\s+to\s+Maximum\s+(?:Fire|Cold|Lightning|Chaos)\s+Resistance/i.test(line)) {
      ehp += val * 2.5;
    } else if (/%\s*increased\s+(?:Armour|Evasion Rating|Block Chance|Deflection)/i.test(line)) {
      ehp += val * 0.12;
    }
  }

  return {
    dps_pct: Math.round(dps * 10) / 10,
    ehp_pct: Math.round(ehp * 10) / 10,
  };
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

      const nbrNode = pack.raw.nodes[String(nbr)];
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

/**
 * Exact BFS passive tree pathing planner from allocated nodes (`tree-1.0.json.gz`),
 * enforcing PoE2's rule that Jewel Sockets and Keystones require global passive points
 * and cannot be connected solely through Weapon Set 1 or Weapon Set 2 allocations.
 */
export function planNextTreeNodes(params: PlanNextTreeNodesInput): PlanNextTreeNodesResult {
  const build =
    params.build ??
    (params.code_or_xml ? parsePobBuild(params.code_or_xml) : null);
  if (!build) {
    throw new Error("poe2_pob_tree_next requires either `code_or_xml` or a parsed `build`.");
  }

  const pack = resolveTreePack({ dataPath: params.dataPath });
  if (!pack.raw.adj || Object.keys(pack.raw.adj).length === 0) {
    throw new Error("Bundled tree-1.0.json.gz does not contain passive graph adjacency (`adj`). Run `npm run extract:tree`.");
  }

  const maxDistance = Math.max(1, Math.min(10, params.max_distance ?? 4));
  const focus = params.focus ?? "balanced";
  const limit = Math.max(1, Math.min(40, params.limit ?? 12));

  const allocatedIds = [...new Set(build.passiveNodeIds)];
  const allocatedSet = new Set(allocatedIds);
  const ws1Set = new Set(build.weaponSet1NodeIds ?? []);
  const ws2Set = new Set(build.weaponSet2NodeIds ?? []);
  const wsAllSet = new Set([...ws1Set, ...ws2Set]);
  const globalAllocated = allocatedIds.filter((id) => !wsAllSet.has(id));

  // If user didn't specify a tree at all, seed from class start node if known
  const effectiveGlobalStarts = globalAllocated.length > 0 ? globalAllocated : allocatedIds;
  const globalBfs = bfsReachable(effectiveGlobalStarts, allocatedSet, wsAllSet, pack, build, maxDistance, false);
  const fullBfs = bfsReachable(allocatedIds, allocatedSet, new Set<number>(), pack, build, maxDistance, false);

  const candidates: NextTreeNodeCandidate[] = [];
  const blocked: NextTreeNodeCandidate[] = [];

  for (const [nodeId, rawReach] of fullBfs.entries()) {
    if (allocatedSet.has(nodeId)) continue;
    const node = pack.raw.nodes[String(nodeId)];
    if (!node) continue;
    if (node.k !== "notable" && node.k !== "keystone" && node.k !== "jewel" && node.js !== 1) {
      continue;
    }

    const kind: NextTreeNodeCandidate["kind"] =
      node.k === "jewel" || node.js === 1
        ? "jewel"
        : node.k === "keystone"
          ? "keystone"
          : "notable";

    const resolved = resolveNodeForBuild(nodeId, node, build);
    const score = scorePassiveStatsForBuild(resolved.stats, kind, build);

    const isGlobalOnlyKind = kind === "jewel" || kind === "keystone";
    const globalReach = globalBfs.get(nodeId);
    const explicitlyRequestedWs = params.weapon_set === 1 || params.weapon_set === 2;
    const onlyViaWeaponSet = !globalReach && rawReach.distance > 0;
    const blockedByWs =
      isGlobalOnlyKind &&
      (onlyViaWeaponSet || (explicitlyRequestedWs && wsAllSet.size >= 0));

    const effectiveReach = isGlobalOnlyKind && globalReach ? globalReach : rawReach;
    const pointsNeeded = Math.max(1, effectiveReach.distance);
    const dpsPerPt = Math.round((score.dps_pct / pointsNeeded) * 100) / 100;
    const ehpPerPt = Math.round((score.ehp_pct / pointsNeeded) * 100) / 100;
    const valuePerPoint =
      focus === "dps"
        ? dpsPerPt + ehpPerPt * 0.25
        : focus === "ehp"
          ? ehpPerPt + dpsPerPt * 0.25
          : focus === "jewel"
            ? (kind === "jewel" ? 50 : 0) + dpsPerPt + ehpPerPt * 0.6
            : dpsPerPt + ehpPerPt * 0.7;

    const candidate: NextTreeNodeCandidate = {
      node_id: nodeId,
      name: resolved.name || (kind === "jewel" ? "Jewel Socket" : `Node #${nodeId}`),
      kind,
      stats: resolved.stats,
      points_needed: pointsNeeded,
      path_node_ids: effectiveReach.path,
      path_names: effectiveReach.path.map((pid) => {
        const pn = pack.raw.nodes[String(pid)];
        return pn ? resolveNodeForBuild(pid, pn, build).name : `#${pid}`;
      }),
      estimated_dps_pct: score.dps_pct,
      estimated_ehp_pct: score.ehp_pct,
      dps_per_point_pct: dpsPerPt,
      ehp_per_point_pct: ehpPerPt,
      value_per_point: Math.round(valuePerPoint * 100) / 100,
      blocked_by_weapon_set: blockedByWs,
      ...(blockedByWs
        ? {
            block_reason:
              explicitlyRequestedWs
                ? `PoE2 forbids allocating ${kind === "jewel" ? "Jewel Sockets" : "Keystones"} with Weapon Set ${params.weapon_set} points — use global passive points.`
                : `Nearest path crosses Weapon Set 1/2 passives; PoE2 requires an unbroken global passive path to allocate this ${kind === "jewel" ? "Jewel Socket" : "Keystone"}.`,
          }
        : {}),
    };

    if (blockedByWs) {
      blocked.push(candidate);
    } else {
      candidates.push(candidate);
    }
  }

  candidates.sort((a, b) => b.value_per_point - a.value_per_point || a.points_needed - b.points_needed);
  blocked.sort((a, b) => a.points_needed - b.points_needed || b.value_per_point - a.value_per_point);

  const warnings: string[] = [];
  if (blocked.length > 0) {
    warnings.push(
      `${blocked.length} nearby Jewel Socket / Keystone path(s) were flagged \`blocked_by_weapon_set: true\` because PoE2 requires global passive points for Jewel Sockets and Keystones.`,
    );
  }
  if (allocatedIds.length === 0) {
    warnings.push("Build contains 0 allocated passive node IDs; cannot compute reachable nodes.");
  }

  return {
    class_name: build.className,
    ascendancy: build.ascendancy,
    allocated_count: allocatedIds.length,
    weapon_set_1_count: ws1Set.size,
    weapon_set_2_count: ws2Set.size,
    max_distance: maxDistance,
    focus,
    candidates: candidates.slice(0, limit),
    blocked_jewel_or_keystone_paths: blocked.slice(0, 10),
    warnings,
  };
}
