import { existsSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { gunzipSync } from "node:zlib";
import { getUserDataDir } from "../data/pools.js";
import type { ParsedPobBuild, PobJewelSlot } from "./parser.js";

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
  nodes: Record<string, BundledTreeNode>;
  smallNodeIds: number[];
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
