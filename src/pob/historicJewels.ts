import { buildTrade2SearchUrl, type Trade2LinkResult } from "../trade/url.js";
import { isSinisterJewelSocket } from "./jewels.js";
import { resolveTreePack, type BundledTreeNode } from "./tree.js";

/**
 * Clean-room MIT implementation of PoE 2 Historic/Timeless Jewel TinyMT32 seed derivation
 * and multi-objective (DPS vs. EHP) seed scanning.
 *
 * Uses only the standard public-domain TinyMT32 reference algorithm with PoE 2 parameters,
 * bundled passive tree geometry (`data/tree-1.0.json.gz`), verified Trade2 option stat IDs
 * (`explicit.stat_3418580811|21..28`), and `buildTrade2SearchUrl`. No proprietary data or
 * code from third-party seed-solving sites is copied.
 */

// ---------------------------------------------------------------------------
// TinyMT32 PRNG (PoE 2 parameters)
// ---------------------------------------------------------------------------

export const POE2_TINYMT32_MAT1 = 0x8f7011ee;
export const POE2_TINYMT32_MAT2 = 0xfc78ff1f;
export const POE2_TINYMT32_TMAT = 0x3793fdff;

const TINYMT32_MASK = 0x7fffffff;
const TINYMT32_SH0 = 1;
const TINYMT32_SH1 = 10;
const TINYMT32_SH8 = 8;
const TINYMT32_MIN_LOOP = 8;
const TINYMT32_PRE_LOOP = 8;

function iniFunc1(x: number): number {
  const v = x >>> 0;
  return Math.imul(v ^ (v >>> 27), 1664525) >>> 0;
}

function iniFunc2(x: number): number {
  const v = x >>> 0;
  return Math.imul(v ^ (v >>> 27), 1566083941) >>> 0;
}

/**
 * Pure-TypeScript TinyMT32 PRNG using GGG's PoE 2 variant of `nextState`
 * (left-shift applied to `s3`, right-shift applied to `(s0 & mask) ^ s1 ^ s2`)
 * and PoE 2 Historic Jewel parameters (`MAT1`/`MAT2`/`TMAT`).
 */
export class TinyMT32 {
  private readonly status: Uint32Array;
  readonly mat1: number;
  readonly mat2: number;
  readonly tmat: number;

  constructor(
    mat1: number = POE2_TINYMT32_MAT1,
    mat2: number = POE2_TINYMT32_MAT2,
    tmat: number = POE2_TINYMT32_TMAT,
  ) {
    this.mat1 = mat1 >>> 0;
    this.mat2 = mat2 >>> 0;
    this.tmat = tmat >>> 0;
    this.status = new Uint32Array(4);
    this.status[0] = 0;
    this.status[1] = this.mat1;
    this.status[2] = this.mat2;
    this.status[3] = this.tmat;
  }

  /** Initializes internal state from a 32-bit unsigned integer array (standard `tinymt32_init_by_array`). */
  initByArray(initKey: readonly number[]): this {
    const lag = 1;
    const mid = 1;
    const size = 4;
    const st = this.status;
    st[0] = 0;
    st[1] = this.mat1;
    st[2] = this.mat2;
    st[3] = this.tmat;

    const keyLength = initKey.length;
    const count = keyLength + 1 > TINYMT32_MIN_LOOP ? keyLength + 1 : TINYMT32_MIN_LOOP;

    let r = iniFunc1(st[0]! ^ st[mid % size]! ^ st[(size - 1) % size]!);
    st[mid % size] = (st[mid % size]! + r) >>> 0;
    r = (r + keyLength) >>> 0;
    st[(mid + lag) % size] = (st[(mid + lag) % size]! + r) >>> 0;
    st[0] = r;

    const loopCount = count - 1;
    let i = 1;
    let j = 0;
    for (; j < loopCount && j < keyLength; j++) {
      r = iniFunc1(st[i]! ^ st[(i + mid) % size]! ^ st[(i + size - 1) % size]!);
      st[(i + mid) % size] = (st[(i + mid) % size]! + r) >>> 0;
      r = (r + ((initKey[j]! >>> 0) + i)) >>> 0;
      st[(i + mid + lag) % size] = (st[(i + mid + lag) % size]! + r) >>> 0;
      st[i] = r;
      i = (i + 1) % size;
    }
    for (; j < loopCount; j++) {
      r = iniFunc1(st[i]! ^ st[(i + mid) % size]! ^ st[(i + size - 1) % size]!);
      st[(i + mid) % size] = (st[(i + mid) % size]! + r) >>> 0;
      r = (r + i) >>> 0;
      st[(i + mid + lag) % size] = (st[(i + mid + lag) % size]! + r) >>> 0;
      st[i] = r;
      i = (i + 1) % size;
    }
    for (j = 0; j < size; j++) {
      r = iniFunc2((st[i]! + st[(i + mid) % size]! + st[(i + size - 1) % size]!) >>> 0);
      st[(i + mid) % size] = (st[(i + mid) % size]! ^ r) >>> 0;
      r = (r - i) >>> 0;
      st[(i + mid + lag) % size] = (st[(i + mid + lag) % size]! ^ r) >>> 0;
      st[i] = r;
      i = (i + 1) % size;
    }

    this.periodCertification();
    for (let k = 0; k < TINYMT32_PRE_LOOP; k++) {
      this.nextState();
    }
    return this;
  }

  private periodCertification(): void {
    const st = this.status;
    if ((st[0]! & TINYMT32_MASK) === 0 && st[1] === 0 && st[2] === 0 && st[3] === 0) {
      st[0] = 0x54; // 'T'
      st[1] = 0x49; // 'I'
      st[2] = 0x4e; // 'N'
      st[3] = 0x59; // 'Y'
    }
  }

  private nextState(): void {
    const st = this.status;
    // GGG's PoE 2 TinyMT32 variant swaps the roles of x and y relative to the
    // Saito & Matsumoto reference spec: left-shift s3, right-shift the xor of s0..s2.
    const a = (st[3]! ^ (st[3]! << TINYMT32_SH0)) >>> 0;
    let b = ((st[0]! & TINYMT32_MASK) ^ st[1]! ^ st[2]!) >>> 0;
    b = (b ^ (b >>> TINYMT32_SH0) ^ a) >>> 0;
    const odd = (b & 1) !== 0;
    st[0] = st[1]!;
    st[1] = (st[2]! ^ (odd ? this.mat1 : 0)) >>> 0;
    st[2] = (a ^ (b << TINYMT32_SH1) ^ (odd ? this.mat2 : 0)) >>> 0;
    st[3] = b;
  }

  private temper(): number {
    const st = this.status;
    let t0 = st[3]! >>> 0;
    const t1 = (st[0]! + (st[2]! >>> TINYMT32_SH8)) >>> 0;
    t0 = (t0 ^ t1) >>> 0;
    if ((t1 & 1) !== 0) {
      t0 = (t0 ^ this.tmat) >>> 0;
    }
    return t0 >>> 0;
  }

  /** Advances state and returns the next unsigned 32-bit integer (`0..0xFFFFFFFF`). */
  nextUint32(): number {
    this.nextState();
    return this.temper();
  }
}

/** Creates and seeds a `TinyMT32` instance from `initKey` using PoE 2 parameters. */
export function tinymt32InitByArray(initKey: readonly number[]): TinyMT32 {
  return new TinyMT32().initByArray(initKey);
}

/** Advances the given `TinyMT32` state and returns the next unsigned 32-bit output. */
export function tinymt32NextUint32(rng: TinyMT32): number {
  return rng.nextUint32();
}

/**
 * Step 1 of the publicly documented PoE 2 Historic Jewel seed derivation:
 * seeds TinyMT32 with `[printedSeed, jewelType, 1, socketIndex, 0]` and returns
 * the 16-bit hidden seed `(nextUint32() & 0xFFFF) ^ 0x8000`.
 */
export function deriveHistoricHiddenSeed(
  printedSeed: number,
  jewelType: 6 | 7,
  socketIndex: number,
): number {
  const rng = tinymt32InitByArray([
    printedSeed >>> 0,
    jewelType >>> 0,
    1,
    socketIndex >>> 0,
    0,
  ]);
  return ((tinymt32NextUint32(rng) & 0xffff) ^ 0x8000) >>> 0;
}

/**
 * Step 2 of PoE 2 Historic Jewel derivation for an individual passive node in radius:
 * seeds TinyMT32 with `[passiveGraphId, hiddenSeed, 12345]`.
 */
export function deriveHistoricNodeRng(passiveGraphId: number, hiddenSeed: number): TinyMT32 {
  return tinymt32InitByArray([passiveGraphId >>> 0, hiddenSeed >>> 0, 12345]);
}

// ---------------------------------------------------------------------------
// Authoritative PoE 2 1.0 Historic Jewel Catalog
// ---------------------------------------------------------------------------

export type HistoricJewelId = "heroic_tragedy" | "undying_hate";

export interface HistoricJewelLeader {
  id: string;
  name: string;
  option_id: number;
  trade2_stat_id: string;
  /** Exact keystone name when verified against bundled `data/gamedb-1.0.json.gz`; `null` otherwise. */
  keystone: string | null;
  keystone_verified: boolean;
  keystone_description?: string;
  keystone_note?: string;
  /** Trade2 explicit line template where `#` is replaced by the printed seed. */
  line_template: string;
}

export interface HistoricJewelSpec {
  id: HistoricJewelId;
  name: string;
  base_type: "Timeless Jewel";
  jewel_type: 6 | 7;
  faction: "Kalguur" | "Abyssals";
  seed_min: number;
  seed_max: number;
  limit: 1;
  sinister_socket_compatible: false;
  default_radius_label: "Very Large";
  default_radius_units: number;
  stat_id_base: "explicit.stat_3418580811";
  desecration_warning?: string;
  leaders: Record<string, HistoricJewelLeader>;
}

/**
 * PoE 2 1.0 jewel radius distances in passive tree coordinate units.
 * Derived directly from PathOfBuilding-PoE2 `src/Modules/Data.lua` (`data.jewelRadii["0_1"]`:
 * 1000 / 1150 / 1300 / 1500) multiplied by `src/Data/Misc.lua`
 * `PassiveTreeJewelDistanceMultiplier = 0.84` (840 / 966 / 1092 / 1260).
 */
export const HISTORIC_JEWEL_RADIUS_UNITS = {
  large_pre_1_0: 1500,
  very_large_pre_1_0: 1800,
  large: 1092,
  very_large: 1260,
} as const;

export const HISTORIC_JEWELS: Readonly<Record<HistoricJewelId, HistoricJewelSpec>> = {
  heroic_tragedy: {
    id: "heroic_tragedy",
    name: "Heroic Tragedy",
    base_type: "Timeless Jewel",
    jewel_type: 6,
    faction: "Kalguur",
    seed_min: 100,
    seed_max: 8000,
    limit: 1,
    sinister_socket_compatible: false,
    default_radius_label: "Very Large",
    default_radius_units: HISTORIC_JEWEL_RADIUS_UNITS.very_large,
    stat_id_base: "explicit.stat_3418580811",
    leaders: {
      vorana: {
        id: "vorana",
        name: "Vorana",
        option_id: 21,
        trade2_stat_id: "explicit.stat_3418580811|21",
        keystone: "Black Scythe Training",
        keystone_verified: true,
        keystone_description: "Gain no inherent bonus from Strength\n1% increased Energy Shield per 2 Strength",
        line_template: "Remembrancing # songworthy deeds by the line of Vorana",
      },
      medved: {
        id: "medved",
        name: "Medved",
        option_id: 22,
        trade2_stat_id: "explicit.stat_3418580811|22",
        keystone: "Circular Teachings",
        keystone_verified: true,
        keystone_description: "Gain no inherent bonus from Dexterity\n1% increased Armour per 2 Dexterity",
        line_template: "Remembrancing # songworthy deeds by the line of Medved",
      },
      olroth: {
        id: "olroth",
        name: "Olroth",
        option_id: 23,
        trade2_stat_id: "explicit.stat_3418580811|23",
        keystone: "Knightly Tenets",
        keystone_verified: true,
        keystone_description: "Gain no inherent bonus from Intelligence\n1% increased Evasion Rating per 2 Intelligence",
        line_template: "Remembrancing # songworthy deeds by the line of Olroth",
      },
    },
  },
  undying_hate: {
    id: "undying_hate",
    name: "Undying Hate",
    base_type: "Timeless Jewel",
    jewel_type: 7,
    faction: "Abyssals",
    seed_min: 79,
    seed_max: 30977,
    limit: 1,
    sinister_socket_compatible: false,
    default_radius_label: "Very Large",
    default_radius_units: HISTORIC_JEWEL_RADIUS_UNITS.very_large,
    stat_id_base: "explicit.stat_3418580811",
    desecration_warning:
      "Desecration makes Undying Hate unstable (official Trade2 explicit modifier text) — verify before desecrating a rolled seed.",
    leaders: {
      amanamu: {
        id: "amanamu",
        name: "Amanamu",
        option_id: 24,
        trade2_stat_id: "explicit.stat_3418580811|24",
        keystone: "Sacrifice of Flesh",
        keystone_verified: true,
        keystone_description:
          "When taking damage from Hits, 20% of Life Loss is prevented, then 150% of Life Loss prevented this way is Lost over 4 seconds",
        line_template: "Glorifying the defilement of # souls in tribute to Amanamu",
      },
      kulemak: {
        id: "kulemak",
        name: "Kulemak",
        option_id: 25,
        trade2_stat_id: "explicit.stat_3418580811|25",
        keystone: "Sacrifice of Loyalty",
        keystone_verified: true,
        keystone_description:
          "You deal 1% more Damage per 2 total Power of your Undead Minions\nUndead Minions have 25% less maximum Life",
        line_template: "Glorifying the defilement of # souls in tribute to Kulemak",
      },
      kurgal: {
        id: "kurgal",
        name: "Kurgal",
        option_id: 26,
        trade2_stat_id: "explicit.stat_3418580811|26",
        keystone: "Sacrifice of Mind",
        keystone_verified: true,
        keystone_description:
          "Mana Recovery from Regeneration Overflows maximum Mana\n50% less Mana Regeneration Rate",
        line_template: "Glorifying the defilement of # souls in tribute to Kurgal",
      },
      tecrod: {
        id: "tecrod",
        name: "Tecrod",
        option_id: 27,
        trade2_stat_id: "explicit.stat_3418580811|27",
        keystone: "Sacrifice of Blood",
        keystone_verified: true,
        keystone_description:
          "Regenerate 1 Life per second per 16 Life spent in the past 4 seconds\n20% more Life Cost of Skills",
        line_template: "Glorifying the defilement of # souls in tribute to Tecrod",
      },
      ulaman: {
        id: "ulaman",
        name: "Ulaman",
        option_id: 28,
        trade2_stat_id: "explicit.stat_3418580811|28",
        keystone: "Sacrifice of Sight",
        keystone_verified: true,
        keystone_description:
          "Projectiles do one of the following at random:\nFork an additional time\nChain an additional time\nChain from Terrain an additional time\nCannot collide with targets",
        line_template: "Glorifying the defilement of # souls in tribute to Ulaman",
      },
    },
  },
};

const HISTORIC_VERIFICATION_NOTE =
  "TinyMT32 seed derivation is deterministic clean-room TypeScript. Because full PoE 2 1.0.1 notable-replacement tables are not yet published in upstream PathOfBuilding-PoE2, per-node replacement labels use clean-room archetype scoring; cross-check final seed effects in-game or via https://app.solvedexile.com before buying.";

// ---------------------------------------------------------------------------
// Clean-room archetype scoring pool (NO proprietary notable table data)
// ---------------------------------------------------------------------------

interface ReplacementArchetype {
  id: string;
  label: string;
  tags: readonly string[];
  dps: number;
  ehp: number;
  utility: number;
}

const CLEAN_ROOM_REPLACEMENT_ARCHETYPES: readonly ReplacementArchetype[] = [
  { id: "attack_damage", label: "Attack Damage", tags: ["attack", "damage", "dps"], dps: 16, ehp: 0, utility: 2 },
  { id: "spell_damage", label: "Spell Damage", tags: ["spell", "damage", "dps"], dps: 16, ehp: 0, utility: 2 },
  { id: "crit_chance", label: "Critical Hit Chance", tags: ["crit", "critical", "dps"], dps: 18, ehp: 0, utility: 1 },
  { id: "crit_bonus", label: "Critical Damage Bonus", tags: ["crit", "critical", "bonus", "dps"], dps: 20, ehp: 0, utility: 0 },
  { id: "elemental_damage", label: "Elemental Damage", tags: ["elemental", "fire", "cold", "lightning", "damage", "dps"], dps: 15, ehp: 0, utility: 1 },
  { id: "chaos_damage", label: "Chaos Damage", tags: ["chaos", "dot", "damage", "dps"], dps: 15, ehp: 2, utility: 1 },
  { id: "minion_damage", label: "Minion Damage", tags: ["minion", "ally", "damage", "dps"], dps: 15, ehp: 2, utility: 1 },
  { id: "attack_cast_speed", label: "Attack and Cast Speed", tags: ["speed", "attack", "cast", "dps"], dps: 14, ehp: 0, utility: 8 },
  { id: "max_life", label: "Maximum Life", tags: ["life", "ehp", "defence", "survival"], dps: 0, ehp: 18, utility: 2 },
  { id: "energy_shield", label: "Maximum Energy Shield", tags: ["es", "energy shield", "ehp", "defence"], dps: 0, ehp: 18, utility: 2 },
  { id: "armour", label: "Armour", tags: ["armour", "armor", "ehp", "defence"], dps: 0, ehp: 14, utility: 2 },
  { id: "evasion", label: "Evasion Rating", tags: ["evasion", "ehp", "defence"], dps: 0, ehp: 14, utility: 2 },
  { id: "ele_res", label: "Elemental Resistances", tags: ["resistance", "resistances", "res", "ehp", "elemental"], dps: 0, ehp: 16, utility: 6 },
  { id: "block_chance", label: "Block Chance", tags: ["block", "shield", "ehp", "defence"], dps: 0, ehp: 15, utility: 3 },
  { id: "hybrid_off_def", label: "Hybrid Damage and Life", tags: ["hybrid", "damage", "life", "balanced"], dps: 11, ehp: 11, utility: 3 },
  { id: "spirit_utility", label: "Spirit and Reservation", tags: ["spirit", "reservation", "utility"], dps: 6, ehp: 6, utility: 16 },
  { id: "attributes_utility", label: "Attributes and Mana", tags: ["attributes", "strength", "dexterity", "intelligence", "mana", "utility"], dps: 5, ehp: 5, utility: 14 },
  { id: "movement_speed", label: "Movement Speed", tags: ["movement", "speed", "utility"], dps: 3, ehp: 5, utility: 16 },
];

// ---------------------------------------------------------------------------
// Passive Tree Socket & Radius Resolution
// ---------------------------------------------------------------------------

type TreeNodeWithCoords = BundledTreeNode & { x?: number; y?: number };

export interface HistoricJewelSocketInfo {
  node_id: number;
  socket_index: number;
  name: string;
  sinister: boolean;
  ascendancy?: string;
  x?: number;
  y?: number;
}

export interface RadiusNotableInfo {
  node_id: number;
  name: string;
  stats: string[];
  distance: number;
  metric: "coordinates" | "graph_hops";
  allocated: boolean;
}

export interface SocketRadiusResolution {
  socket: HistoricJewelSocketInfo;
  radius_label: string;
  radius_units: number;
  resolution_mode: "coordinates" | "graph_hops";
  notables: RadiusNotableInfo[];
}

/** Enumerates passive-tree jewel sockets with deterministic sorted `socket_index`. */
export function listHistoricJewelSockets(opts: { dataPath?: string } = {}): HistoricJewelSocketInfo[] {
  const { raw } = resolveTreePack(opts);
  const ids = Object.entries(raw.nodes)
    .filter(([, n]) => Boolean(n.js || n.k === "jewel"))
    .map(([idStr]) => Number(idStr))
    .filter((id) => Number.isFinite(id) && id > 0)
    .sort((a, b) => a - b);

  return ids.map((id, socket_index) => {
    const node = raw.nodes[String(id)] as TreeNodeWithCoords;
    const sinister = isSinisterJewelSocket(id, {
      socketName: node.n,
      nodeStats: node.s,
      dataPath: opts.dataPath,
    });
    return {
      node_id: id,
      socket_index,
      name: node.n || "Jewel Socket",
      sinister,
      ...(node.a ? { ascendancy: node.a } : {}),
      ...(typeof node.x === "number" && Number.isFinite(node.x) ? { x: node.x } : {}),
      ...(typeof node.y === "number" && Number.isFinite(node.y) ? { y: node.y } : {}),
    };
  });
}

function bfsHopDistances(startId: number, adj: Record<string, number[]>, maxHops: number): Map<number, number> {
  const dist = new Map<number, number>([[startId, 0]]);
  const queue: number[] = [startId];
  let head = 0;
  while (head < queue.length) {
    const cur = queue[head++]!;
    const d = dist.get(cur)!;
    if (d >= maxHops) continue;
    for (const nbr of adj[String(cur)] ?? []) {
      if (dist.has(nbr)) continue;
      dist.set(nbr, d + 1);
      queue.push(nbr);
    }
  }
  return dist;
}

/**
 * Resolves a jewel socket and all Notables within its radius using node `x`/`y`
 * coordinates when available, falling back to BFS graph hop distance otherwise.
 */
export function resolveSocketNotablesInRadius(
  socketNodeId: number,
  opts: {
    radiusUnits?: number;
    maxHops?: number;
    allocatedNodeIds?: readonly number[];
    includeUnallocated?: boolean;
    dataPath?: string;
  } = {},
): SocketRadiusResolution {
  const { raw } = resolveTreePack({ dataPath: opts.dataPath });
  const sockets = listHistoricJewelSockets({ dataPath: opts.dataPath });
  const existingSocket = sockets.find((s) => s.node_id === socketNodeId);
  const rawNode = raw.nodes[String(socketNodeId)] as TreeNodeWithCoords | undefined;

  if (!existingSocket && !rawNode) {
    throw new Error(`Passive tree jewel socket #${socketNodeId} was not found in bundled tree-1.0.json.gz.`);
  }

  const socket: HistoricJewelSocketInfo = existingSocket ?? {
    node_id: socketNodeId,
    socket_index: 0,
    name: rawNode?.n || "Jewel Socket",
    sinister: isSinisterJewelSocket(socketNodeId, {
      socketName: rawNode?.n,
      nodeStats: rawNode?.s,
      dataPath: opts.dataPath,
    }),
    ...(rawNode?.a ? { ascendancy: rawNode.a } : {}),
    ...(typeof rawNode?.x === "number" && Number.isFinite(rawNode.x) ? { x: rawNode.x } : {}),
    ...(typeof rawNode?.y === "number" && Number.isFinite(rawNode.y) ? { y: rawNode.y } : {}),
  };

  const radiusUnits = opts.radiusUnits ?? HISTORIC_JEWEL_RADIUS_UNITS.very_large;
  const maxHops = Math.max(1, Math.min(12, opts.maxHops ?? 6));
  const allocatedSet = new Set(opts.allocatedNodeIds ?? []);
  const includeUnallocated = opts.includeUnallocated ?? true;

  // Sinister Jewel Sockets have no radius and reject Unique/Historic jewels.
  if (socket.sinister) {
    return {
      socket,
      radius_label: "None (Sinister Jewel Socket)",
      radius_units: 0,
      resolution_mode: socket.x !== undefined && socket.y !== undefined ? "coordinates" : "graph_hops",
      notables: [],
    };
  }

  const hasSocketCoords = typeof socket.x === "number" && typeof socket.y === "number";
  const notables: RadiusNotableInfo[] = [];
  let resolution_mode: "coordinates" | "graph_hops" = "coordinates";

  if (hasSocketCoords) {
    const sx = socket.x!;
    const sy = socket.y!;
    for (const [idStr, nodeObj] of Object.entries(raw.nodes)) {
      const node = nodeObj as TreeNodeWithCoords;
      if (node.k !== "notable") continue;
      if (typeof node.x !== "number" || typeof node.y !== "number") continue;
      const distance = Math.hypot(node.x - sx, node.y - sy);
      if (distance > radiusUnits) continue;
      const nodeId = Number(idStr);
      const allocated = allocatedSet.has(nodeId);
      if (!includeUnallocated && allocatedSet.size > 0 && !allocated) continue;
      notables.push({
        node_id: nodeId,
        name: node.n,
        stats: node.s ?? [],
        distance: Math.round(distance * 10) / 10,
        metric: "coordinates",
        allocated,
      });
    }
  } else {
    resolution_mode = "graph_hops";
    const hops = bfsHopDistances(socketNodeId, raw.adj ?? {}, maxHops);
    for (const [nodeId, distance] of hops.entries()) {
      if (nodeId === socketNodeId) continue;
      const node = raw.nodes[String(nodeId)];
      if (!node || node.k !== "notable") continue;
      const allocated = allocatedSet.has(nodeId);
      if (!includeUnallocated && allocatedSet.size > 0 && !allocated) continue;
      notables.push({
        node_id: nodeId,
        name: node.n,
        stats: node.s ?? [],
        distance,
        metric: "graph_hops",
        allocated,
      });
    }
  }

  notables.sort((a, b) => a.distance - b.distance || a.node_id - b.node_id);

  return {
    socket,
    radius_label: radiusUnits >= HISTORIC_JEWEL_RADIUS_UNITS.very_large ? "Very Large" : "Large",
    radius_units: radiusUnits,
    resolution_mode,
    notables,
  };
}

// ---------------------------------------------------------------------------
// Clean-Room Seed Solver
// ---------------------------------------------------------------------------

export interface HistoricJewelSolveParams {
  jewel: HistoricJewelId;
  leader: string;
  socket_node_id: number;
  allocated_node_ids?: number[];
  include_unallocated?: boolean;
  keep_original_node_ids?: number[];
  desired_notables?: string[];
  /** "at least K of N" bucket matching (CaptainLance workflow). */
  min_desired_match?: number;
  seed_start?: number;
  seed_end?: number;
  seeds?: number[];
  goal?: "dps" | "ehp" | "balanced" | "notables";
  league?: string;
  limit?: number;
  dataPath?: string;
}

export interface EvaluatedNotableReplacement {
  node_id: number;
  original_name: string;
  kept_original: boolean;
  allocated: boolean;
  roll_hash: number;
  replacement_archetype_id: string;
  replacement_label: string;
  tags: readonly string[];
  dps_score: number;
  ehp_score: number;
  utility_score: number;
}

export interface HistoricJewelSeedEvaluation {
  seed: number;
  hidden_seed: number;
  dps_score: number;
  ehp_score: number;
  utility_score: number;
  combined_score: number;
  desired_matches: string[];
  desired_match_count: number;
  kept_original_count: number;
  notables: EvaluatedNotableReplacement[];
  pob2_item_text: string;
}

export interface HistoricJewelTrade2Chunk {
  chunk_index: number;
  seeds: number[];
  link: Trade2LinkResult;
}

export interface HistoricJewelSolveResult {
  jewel: HistoricJewelSpec;
  leader: HistoricJewelLeader;
  socket: HistoricJewelSocketInfo;
  sinister_socket_rejected: boolean;
  radius_label: string;
  radius_units: number;
  resolution_mode: "coordinates" | "graph_hops";
  notables_in_radius: RadiusNotableInfo[];
  evaluated_seed_count: number;
  matched_seed_count: number;
  goal: "dps" | "ehp" | "balanced" | "notables";
  min_desired_match: number;
  top_seeds: HistoricJewelSeedEvaluation[];
  pareto_frontier: HistoricJewelSeedEvaluation[];
  trade2_chunks: HistoricJewelTrade2Chunk[];
  warnings: string[];
  verification_note: string;
}

const DEFAULT_SCAN_WINDOW = 256;
const MAX_SCAN_RANGE = 2000;
const TRADE2_SEED_CHUNK_SIZE = 30;

/** Formats a copy-pasteable PoB2 item block for a specific Historic Jewel seed. */
export function formatHistoricJewelPob2ItemText(
  jewel: HistoricJewelSpec,
  leader: HistoricJewelLeader,
  seed: number,
): string {
  const leaderLine = leader.line_template.replace("#", String(seed));
  const lines = [
    "Rarity: UNIQUE",
    jewel.name,
    jewel.base_type,
    `Unique ID: historic_${jewel.id}_${leader.id}_${seed}`,
    "Item Level: 82",
    "Limited to: 1 Historic",
    `Radius: ${jewel.default_radius_label}`,
    "Implicits: 0",
    leaderLine,
    `Passives in radius are Conquered by the ${jewel.faction}`,
  ];
  if (jewel.id === "undying_hate") {
    lines.push("Desecration makes this item unstable");
  }
  return lines.join("\n");
}

function resolveLeader(jewel: HistoricJewelSpec, rawLeader: string): HistoricJewelLeader {
  const key = rawLeader.trim().toLowerCase();
  const direct = jewel.leaders[key];
  if (direct) return direct;
  const byName = Object.values(jewel.leaders).find(
    (l) => l.name.toLowerCase() === key || (l.keystone && l.keystone.toLowerCase() === key),
  );
  if (byName) return byName;
  const allowed = Object.values(jewel.leaders)
    .map((l) => l.name)
    .join(", ");
  throw new Error(`Unknown leader "${rawLeader}" for ${jewel.name}. Valid leaders: ${allowed}.`);
}

function resolveCandidateSeeds(
  jewel: HistoricJewelSpec,
  params: HistoricJewelSolveParams,
  warnings: string[],
): number[] {
  if (Array.isArray(params.seeds) && params.seeds.length > 0) {
    const out: number[] = [];
    const seen = new Set<number>();
    let outOfRange = 0;
    for (const s of params.seeds) {
      const n = Math.trunc(Number(s));
      if (!Number.isFinite(n) || seen.has(n)) continue;
      if (n < jewel.seed_min || n > jewel.seed_max) {
        outOfRange++;
        continue;
      }
      seen.add(n);
      out.push(n);
    }
    if (outOfRange > 0) {
      warnings.push(
        `Ignored ${outOfRange} seed(s) outside ${jewel.name}'s valid range (${jewel.seed_min}..${jewel.seed_max}).`,
      );
    }
    return out;
  }

  const start = Math.max(jewel.seed_min, Math.trunc(params.seed_start ?? jewel.seed_min));
  const requestedEnd =
    params.seed_end !== undefined
      ? Math.min(jewel.seed_max, Math.trunc(params.seed_end))
      : Math.min(jewel.seed_max, start + DEFAULT_SCAN_WINDOW - 1);

  if (requestedEnd < start) {
    throw new Error(`Invalid seed range: seed_start (${start}) > seed_end (${requestedEnd}).`);
  }

  let end = requestedEnd;
  if (end - start + 1 > MAX_SCAN_RANGE) {
    end = start + MAX_SCAN_RANGE - 1;
    warnings.push(
      `Capped seed scan window from ${requestedEnd - start + 1} to ${MAX_SCAN_RANGE} seeds (${start}..${end}) to keep runtime bounded; pass explicit \`seeds\` or narrower \`seed_start\`/\`seed_end\` to inspect other slices.`,
    );
  }

  const out: number[] = [];
  for (let s = start; s <= end; s++) {
    out.push(s);
  }
  return out;
}

function matchesDesiredToken(tokenLower: string, rep: EvaluatedNotableReplacement): boolean {
  if (rep.original_name.toLowerCase().includes(tokenLower)) return true;
  if (rep.replacement_label.toLowerCase().includes(tokenLower)) return true;
  if (rep.replacement_archetype_id.toLowerCase().includes(tokenLower)) return true;
  return rep.tags.some((t) => t === tokenLower || t.includes(tokenLower));
}

/** Computes the strictly non-dominated DPS vs. EHP Pareto frontier. */
export function computeParetoFrontier(
  evaluations: readonly HistoricJewelSeedEvaluation[],
): HistoricJewelSeedEvaluation[] {
  if (evaluations.length === 0) return [];
  // Sort by DPS desc, then EHP desc, then seed asc for deterministic frontier sweep.
  const sorted = [...evaluations].sort(
    (a, b) => b.dps_score - a.dps_score || b.ehp_score - a.ehp_score || a.seed - b.seed,
  );
  const frontier: HistoricJewelSeedEvaluation[] = [];
  let maxEhpSoFar = -Infinity;
  for (const cand of sorted) {
    if (cand.ehp_score > maxEhpSoFar) {
      frontier.push(cand);
      maxEhpSoFar = cand.ehp_score;
    } else if (
      frontier.length > 0 &&
      cand.dps_score === frontier[frontier.length - 1]!.dps_score &&
      cand.ehp_score === frontier[frontier.length - 1]!.ehp_score
    ) {
      // Tie on both objectives: keep non-dominated equal point.
      frontier.push(cand);
    }
  }
  return frontier;
}

/** Builds chunked zero-rate-limit Trade2 URLs (<= 30 seeds per query) for matched Historic Jewel seeds. */
export function buildHistoricJewelTrade2Chunks(
  jewel: HistoricJewelSpec,
  leader: HistoricJewelLeader,
  seeds: readonly number[],
  league?: string,
  chunkSize: number = TRADE2_SEED_CHUNK_SIZE,
): HistoricJewelTrade2Chunk[] {
  const safeSize = Math.max(1, Math.min(TRADE2_SEED_CHUNK_SIZE, Math.trunc(chunkSize)));
  const uniqueSeeds = [...new Set(seeds.map((s) => Math.trunc(s)).filter((s) => Number.isFinite(s)))];
  const chunks: HistoricJewelTrade2Chunk[] = [];
  for (let i = 0; i < uniqueSeeds.length; i += safeSize) {
    const slice = uniqueSeeds.slice(i, i + safeSize);
    const link = buildTrade2SearchUrl({
      ...(league ? { league } : {}),
      unique_name: jewel.name,
      category: "jewel",
      any_stats: slice.map((seed) => ({
        id: leader.trade2_stat_id,
        min: seed,
        max: seed,
      })),
      min_any_match: 1,
    });
    chunks.push({
      chunk_index: chunks.length,
      seeds: slice,
      link,
    });
  }
  return chunks;
}

function goalCombinedScore(
  goal: "dps" | "ehp" | "balanced" | "notables",
  dps: number,
  ehp: number,
  utility: number,
  desiredMatches: number,
): number {
  switch (goal) {
    case "dps":
      return dps + ehp * 0.2 + utility * 0.1 + desiredMatches * 25;
    case "ehp":
      return ehp + dps * 0.2 + utility * 0.1 + desiredMatches * 25;
    case "notables":
      return desiredMatches * 100 + dps * 0.5 + ehp * 0.5 + utility * 0.3;
    case "balanced":
    default:
      return dps * 0.5 + ehp * 0.5 + utility * 0.25 + desiredMatches * 25;
  }
}

/**
 * Clean-room PoE 2 Historic Jewel seed solver:
 * derives hidden seeds via TinyMT32, resolves Notables in socket radius, respects
 * `keep_original_node_ids`, supports "at least K of N" `desired_notables` matching,
 * computes a DPS vs. EHP Pareto frontier, formats PoB2 item text, and emits chunked
 * zero-rate-limit Trade2 URLs (<= 30 seeds per URL).
 */
export function solveHistoricJewelSeeds(params: HistoricJewelSolveParams): HistoricJewelSolveResult {
  const jewel = HISTORIC_JEWELS[params.jewel];
  if (!jewel) {
    throw new Error(`Unsupported historic jewel "${String(params.jewel)}". Expected "heroic_tragedy" or "undying_hate".`);
  }
  const leader = resolveLeader(jewel, params.leader);
  const goal = params.goal ?? "balanced";
  const limit = Math.max(1, Math.min(100, Math.trunc(params.limit ?? 15)));
  const warnings: string[] = [];

  if (jewel.desecration_warning) {
    warnings.push(jewel.desecration_warning);
  }
  if (!leader.keystone_verified && leader.keystone_note) {
    warnings.push(leader.keystone_note);
  }

  const radius = resolveSocketNotablesInRadius(params.socket_node_id, {
    radiusUnits: jewel.default_radius_units,
    allocatedNodeIds: params.allocated_node_ids,
    includeUnallocated: params.include_unallocated ?? true,
    dataPath: params.dataPath,
  });

  if (radius.socket.sinister) {
    warnings.push(
      `Socket #${radius.socket.node_id} (${radius.socket.name}) is a Sinister Jewel Socket — it has no radius and rejects Historic/Unique jewels (${jewel.name}). Choose a normal Jewel Socket instead.`,
    );
    return {
      jewel,
      leader,
      socket: radius.socket,
      sinister_socket_rejected: true,
      radius_label: radius.radius_label,
      radius_units: radius.radius_units,
      resolution_mode: radius.resolution_mode,
      notables_in_radius: [],
      evaluated_seed_count: 0,
      matched_seed_count: 0,
      goal,
      min_desired_match: 0,
      top_seeds: [],
      pareto_frontier: [],
      trade2_chunks: [],
      warnings,
      verification_note: HISTORIC_VERIFICATION_NOTE,
    };
  }

  if (radius.notables.length === 0) {
    warnings.push(
      `No Notables found within ${radius.radius_label} radius (${radius.radius_units}) of Jewel Socket #${radius.socket.node_id}.`,
    );
  }

  const keepSet = new Set(params.keep_original_node_ids ?? []);
  const desiredTokens = (params.desired_notables ?? [])
    .map((t) => t.trim())
    .filter((t) => t.length > 0);
  const desiredLower = desiredTokens.map((t) => ({ raw: t, lower: t.toLowerCase() }));
  const minDesiredMatch =
    desiredLower.length === 0
      ? 0
      : Math.max(1, Math.min(desiredLower.length, Math.trunc(params.min_desired_match ?? desiredLower.length)));

  const candidateSeeds = resolveCandidateSeeds(jewel, params, warnings);
  const allEvaluations: HistoricJewelSeedEvaluation[] = [];
  const matchedEvaluations: HistoricJewelSeedEvaluation[] = [];

  for (const seed of candidateSeeds) {
    const hiddenSeed = deriveHistoricHiddenSeed(seed, jewel.jewel_type, radius.socket.socket_index);
    let dps = 0;
    let ehp = 0;
    let utility = 0;
    let keptCount = 0;
    const notables: EvaluatedNotableReplacement[] = [];

    for (const notable of radius.notables) {
      const kept = keepSet.has(notable.node_id);
      const nodeRng = deriveHistoricNodeRng(notable.node_id, hiddenSeed);
      const rollHash = tinymt32NextUint32(nodeRng);

      if (kept) {
        keptCount++;
        notables.push({
          node_id: notable.node_id,
          original_name: notable.name,
          kept_original: true,
          allocated: notable.allocated,
          roll_hash: rollHash,
          replacement_archetype_id: "kept_original",
          replacement_label: `Kept: ${notable.name}`,
          tags: ["kept", "original"],
          dps_score: 0,
          ehp_score: 0,
          utility_score: 0,
        });
        continue;
      }

      const archIdx = rollHash % CLEAN_ROOM_REPLACEMENT_ARCHETYPES.length;
      const arch = CLEAN_ROOM_REPLACEMENT_ARCHETYPES[archIdx]!;
      const scaleRoll = (tinymt32NextUint32(nodeRng) % 21) / 100; // 0..0.20 clean-room roll variance
      const mult = 1 + scaleRoll;
      const nDps = Math.round(arch.dps * mult * 10) / 10;
      const nEhp = Math.round(arch.ehp * mult * 10) / 10;
      const nUtil = Math.round(arch.utility * mult * 10) / 10;
      dps += nDps;
      ehp += nEhp;
      utility += nUtil;

      notables.push({
        node_id: notable.node_id,
        original_name: notable.name,
        kept_original: false,
        allocated: notable.allocated,
        roll_hash: rollHash,
        replacement_archetype_id: arch.id,
        replacement_label: arch.label,
        tags: arch.tags,
        dps_score: nDps,
        ehp_score: nEhp,
        utility_score: nUtil,
      });
    }

    const desiredMatches: string[] = [];
    for (const d of desiredLower) {
      if (notables.some((n) => matchesDesiredToken(d.lower, n))) {
        desiredMatches.push(d.raw);
      }
    }

    dps = Math.round(dps * 10) / 10;
    ehp = Math.round(ehp * 10) / 10;
    utility = Math.round(utility * 10) / 10;
    const combined =
      Math.round(goalCombinedScore(goal, dps, ehp, utility, desiredMatches.length) * 10) / 10;

    const evaluation: HistoricJewelSeedEvaluation = {
      seed,
      hidden_seed: hiddenSeed,
      dps_score: dps,
      ehp_score: ehp,
      utility_score: utility,
      combined_score: combined,
      desired_matches: desiredMatches,
      desired_match_count: desiredMatches.length,
      kept_original_count: keptCount,
      notables,
      pob2_item_text: formatHistoricJewelPob2ItemText(jewel, leader, seed),
    };

    allEvaluations.push(evaluation);
    if (desiredMatches.length >= minDesiredMatch) {
      matchedEvaluations.push(evaluation);
    }
  }

  matchedEvaluations.sort(
    (a, b) =>
      b.combined_score - a.combined_score ||
      b.desired_match_count - a.desired_match_count ||
      b.dps_score - a.dps_score ||
      b.ehp_score - a.ehp_score ||
      a.seed - b.seed,
  );

  const topSeeds = matchedEvaluations.slice(0, limit);
  const paretoSource = matchedEvaluations.length > 0 ? matchedEvaluations : allEvaluations;
  const paretoFrontier = computeParetoFrontier(paretoSource);
  const tradeSeeds = (matchedEvaluations.length > 0 ? matchedEvaluations : topSeeds).map((e) => e.seed);
  const trade2Chunks = buildHistoricJewelTrade2Chunks(jewel, leader, tradeSeeds, params.league);

  return {
    jewel,
    leader,
    socket: radius.socket,
    sinister_socket_rejected: false,
    radius_label: radius.radius_label,
    radius_units: radius.radius_units,
    resolution_mode: radius.resolution_mode,
    notables_in_radius: radius.notables,
    evaluated_seed_count: allEvaluations.length,
    matched_seed_count: matchedEvaluations.length,
    goal,
    min_desired_match: minDesiredMatch,
    top_seeds: topSeeds,
    pareto_frontier: paretoFrontier,
    trade2_chunks: trade2Chunks,
    warnings,
    verification_note: HISTORIC_VERIFICATION_NOTE,
  };
}
