import { resolveTreePack, type BundledTreeNode } from "../pob/tree.js";

// ---------------------------------------------------------------------------
// Authentic PoE 2 Visual Design System (v3)
// ---------------------------------------------------------------------------

const THEME = {
  // Deep obsidian / aged bronze surfaces
  bgVoid: "#06070a",
  bgCanvas: "#0a0c11",
  bgWarmHeart: "#171412",
  borderStone: "#2b2722",
  borderBronze: "#6e5630",
  borderGold: "#9c7b40",

  // Metals & accents
  ironFill: "#1b1f29",
  ironRim: "#524d45",
  gold: "#d6ad60",
  goldBright: "#f2c977",
  goldAllocated: "#e8bc68",
  goldDark: "#2a2114",
  goldSubtle: "#7d6334",

  emerald: "#4ade80",
  emeraldDeep: "#142a22",
  emeraldCore: "#86efac",
  crimson: "#ef4444",
  crimsonSoft: "#2d1216",
  cyan: "#4fd1c5",
  cyanDeep: "#10282a",

  // Subtle travel/attribute node tints
  attrAnyFill: "#2a241b",
  attrAnyRim: "#967d52",
  attrAnyCore: "#d0b379",
  attrStrFill: "#2c1917",
  attrStrRim: "#a65b4e",
  attrStrCore: "#d97a6a",
  attrDexFill: "#162a20",
  attrDexRim: "#4c946b",
  attrDexCore: "#73c995",
  attrIntFill: "#162336",
  attrIntRim: "#5178ae",
  attrIntCore: "#7ba7e2",

  // Typography
  textPrimary: "#ece6d8",
  textSecondary: "#aba496",
  textMuted: "#736c60",
  textStatLabel: "#888076",

  // Edges
  edgeWeb: "#232938",
  edgeUnalloc: "#4a4339",
  edgeRing: "#3a332a",

  // Exact PoE 2 item rarity / mod colors
  rarities: {
    normal: {
      top: "#2a2a2a",
      bottom: "#151515",
      border: "#9a9a9a",
      borderOuter: "#484848",
      title: "#c8c8c8",
      accent: "#b0b0b0",
    },
    magic: {
      top: "#1b2b4d",
      bottom: "#0d1526",
      border: "#6f7eff",
      borderOuter: "#2d3b70",
      title: "#8888ff",
      accent: "#7a8aff",
    },
    rare: {
      top: "#4e3c1b",
      bottom: "#241b0c",
      border: "#c8a15a",
      borderOuter: "#614c24",
      title: "#ffff77",
      accent: "#d4b06a",
    },
    unique: {
      top: "#4a2511",
      bottom: "#1e0f07",
      border: "#af6025",
      borderOuter: "#572c10",
      title: "#af6025",
      accent: "#d17a36",
    },
  },
  modColors: {
    implicit: "#8888ff",
    fractured: "#a29162",
    explicit: "#8888ff",
    desecrated: "#56d364",
    rune: "#4fd1c5",
    crafted: "#b4b4ff",
    corrupted: "#d20000",
  },
} as const;

const FONT_SERIF = "'Cinzel', 'Trajan Pro', Georgia, 'Times New Roman', serif";
const FONT_SANS = "'Inter', 'Segoe UI', system-ui, -apple-system, sans-serif";
const FONT_MONO = "'JetBrains Mono', ui-monospace, SFMono-Regular, Consolas, monospace";

export function escapeXml(value: unknown): string {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

function isFiniteNumber(raw: unknown): raw is number {
  return typeof raw === "number" && Number.isFinite(raw);
}

function finiteDim(raw: number | undefined, fallback: number, min: number): number {
  return isFiniteNumber(raw) ? Math.max(min, Math.round(raw)) : fallback;
}

function approxTextWidth(text: string, fontSize: number, factor = 0.56): number {
  return text.length * fontSize * factor;
}

function truncateText(text: string, maxChars: number): string {
  const clean = text.replace(/\s+/g, " ").trim();
  if (clean.length <= maxChars) return clean;
  if (maxChars <= 1) return clean.slice(0, maxChars);
  return `${clean.slice(0, maxChars - 1).trimEnd()}…`;
}

function wrapText(text: string, maxChars: number): string[] {
  const clean = text.replace(/\s+/g, " ").trim();
  if (!clean) return [];
  if (clean.length <= maxChars) return [clean];
  const words = clean.split(" ");
  const lines: string[] = [];
  let cur = "";
  for (const word of words) {
    if (!cur) {
      if (word.length > maxChars) {
        for (let i = 0; i < word.length; i += maxChars) {
          const chunk = word.slice(i, i + maxChars);
          if (i + maxChars >= word.length) cur = chunk;
          else lines.push(chunk);
        }
      } else {
        cur = word;
      }
      continue;
    }
    if (cur.length + 1 + word.length <= maxChars) {
      cur += ` ${word}`;
    } else {
      lines.push(cur);
      if (word.length > maxChars) {
        for (let i = 0; i < word.length; i += maxChars) {
          const chunk = word.slice(i, i + maxChars);
          if (i + maxChars >= word.length) cur = chunk;
          else lines.push(chunk);
        }
      } else {
        cur = word;
      }
    }
  }
  if (cur) lines.push(cur);
  return lines;
}

function polygonPoints(cx: number, cy: number, r: number, sides: number, rotationRad = 0): string {
  const pts: string[] = [];
  for (let i = 0; i < sides; i++) {
    const a = rotationRad + (i * 2 * Math.PI) / sides;
    pts.push(`${(cx + r * Math.cos(a)).toFixed(1)},${(cy + r * Math.sin(a)).toFixed(1)}`);
  }
  return pts.join(" ");
}

function starburstPoints(cx: number, cy: number, outerR: number, innerR: number, points = 8, rotationRad = -Math.PI / 2): string {
  const pts: string[] = [];
  for (let i = 0; i < points * 2; i++) {
    const r = i % 2 === 0 ? outerR : innerR;
    const a = rotationRad + (i * Math.PI) / points;
    pts.push(`${(cx + r * Math.cos(a)).toFixed(1)},${(cy + r * Math.sin(a)).toFixed(1)}`);
  }
  return pts.join(" ");
}

function svgShell(width: number, height: number, defs: string, body: string, title?: string): string {
  const titleEl = title ? `<title>${escapeXml(title)}</title>` : "";
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" width="${width}" height="${height}" role="img">${titleEl}<defs>${defs}</defs>${body}</svg>`;
}

function cornerFiligree(x: number, y: number, w: number, h: number, size = 10, color: string = THEME.borderGold): string {
  const d = size;
  return [
    `<path d="M ${x} ${y + d} L ${x} ${y} L ${x + d} ${y}" fill="none" stroke="${color}" stroke-width="1.35" opacity="0.9"/>`,
    `<path d="M ${x + w - d} ${y} L ${x + w} ${y} L ${x + w} ${y + d}" fill="none" stroke="${color}" stroke-width="1.35" opacity="0.9"/>`,
    `<path d="M ${x} ${y + h - d} L ${x} ${y + h} L ${x + d} ${y + h}" fill="none" stroke="${color}" stroke-width="1.35" opacity="0.9"/>`,
    `<path d="M ${x + w - d} ${y + h} L ${x + w} ${y + h} L ${x + w} ${y + h - d}" fill="none" stroke="${color}" stroke-width="1.35" opacity="0.9"/>`,
    `<polygon points="${x},${y - 2.6} ${x + 2.6},${y} ${x},${y + 2.6} ${x - 2.6},${y}" fill="${THEME.goldBright}" opacity="0.88"/>`,
    `<polygon points="${x + w},${y - 2.6} ${x + w + 2.6},${y} ${x + w},${y + 2.6} ${x + w - 2.6},${y}" fill="${THEME.goldBright}" opacity="0.88"/>`,
    `<polygon points="${x},${y + h - 2.6} ${x + 2.6},${y + h} ${x},${y + h + 2.6} ${x - 2.6},${y + h}" fill="${THEME.goldBright}" opacity="0.88"/>`,
    `<polygon points="${x + w},${y + h - 2.6} ${x + w + 2.6},${y + h} ${x + w},${y + h + 2.6} ${x + w - 2.6},${y + h}" fill="${THEME.goldBright}" opacity="0.88"/>`,
  ].join("");
}

function taperingDivider(x1: number, x2: number, y: number, gradId: string, diamondColor?: string, diamondSize = 3.2): string {
  const mid = (x1 + x2) / 2;
  const w = Math.max(1, x2 - x1);
  const base = `<rect x="${x1.toFixed(1)}" y="${(y - 0.55).toFixed(1)}" width="${w.toFixed(1)}" height="1.1" fill="url(#${gradId})"/>`;
  if (!diamondColor) return base;
  return (
    base +
    `<polygon points="${mid.toFixed(1)},${(y - diamondSize).toFixed(1)} ${(mid + diamondSize * 1.45).toFixed(1)},${y.toFixed(1)} ${mid.toFixed(1)},${(y + diamondSize).toFixed(1)} ${(mid - diamondSize * 1.45).toFixed(1)},${y.toFixed(1)}" fill="${diamondColor}" opacity="0.92"/>`
  );
}

// ---------------------------------------------------------------------------
// Extended Tree Pack Geometry Types (populated by scripts/extract-tree.mjs)
// ---------------------------------------------------------------------------

interface TreeNodeWithGeo extends BundledTreeNode {
  x?: number;
  y?: number;
  /** Group ID for orbital arc & ring geometry. */
  g?: number;
  /** Orbit index (0 = center, >0 = index into orbitRadii). */
  orb?: number;
}

interface TreePackWithGeo {
  orbitRadii?: number[];
  groups?: Record<string, [number, number]>;
  /** Exact curved connector map from PoB2 tree.lua: key "loId:hiId" -> signed orbit for loId -> hiId. */
  curvedEdges?: Record<string, number>;
  classes?: Record<string, { integerId: number; ascendancies: string[] }>;
  classStartIds?: number[];
  nodes: Record<string, TreeNodeWithGeo>;
  adj?: Record<string, number[]>;
}

interface Rect {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
}

function rectsOverlap(a: Rect, b: Rect, pad = 4): boolean {
  return !(a.x2 + pad <= b.x1 || a.x1 >= b.x2 + pad || a.y2 + pad <= b.y1 || a.y1 >= b.y2 + pad);
}

function segmentsIntersect(
  ax: number, ay: number, bx: number, by: number,
  cx: number, cy: number, dx: number, dy: number,
): boolean {
  const cross = (ux: number, uy: number, vx: number, vy: number) => ux * vy - uy * vx;
  const d1 = cross(dx - cx, dy - cy, ax - cx, ay - cy);
  const d2 = cross(dx - cx, dy - cy, bx - cx, by - cy);
  const d3 = cross(bx - ax, by - ay, cx - ax, cy - ay);
  const d4 = cross(bx - ax, by - ay, dx - ax, dy - ay);
  return ((d1 > 0 && d2 < 0) || (d1 < 0 && d2 > 0)) && ((d3 > 0 && d4 < 0) || (d3 < 0 && d4 > 0));
}

function edgeKey(a: number, b: number): string {
  return a < b ? `${a}:${b}` : `${b}:${a}`;
}

/**
 * Exact PoB2 `PassiveTree:BuildConnector` SVG edge path builder:
 * 1. If `curvedEdges["lo:hi"]` defines a non-zero signed `connection.orbit` whose radius
 *    is valid and satisfies `dist < 2 * r`, emits the exact SVG circular arc (`A r r 0 0 sweep x2 y2`).
 *    (In Y-down SVG coordinates, PoB2's `connection.orbit > 0` places the arc center CCW of a->b,
 *    so the shorter arc <= 180° sweeps CCW => `sweep = 0`; negative orbit => `sweep = 1`.)
 * 2. Otherwise, if both nodes share the same group and same positive orbit index (with valid radius),
 *    emits the true circular SVG arc around the group center taking the shorter arc (<= 180°).
 * 3. Otherwise emits a straight line segment (`M x1 y1 L x2 y2`).
 */
function buildEdgePath(
  a: { id: number; x: number; y: number; g?: number; orb?: number },
  b: { id: number; x: number; y: number; g?: number; orb?: number },
  toScreen: (wx: number, wy: number) => { sx: number; sy: number },
  scale: number,
  groups: Record<string, [number, number]>,
  orbitRadii: number[],
  curvedEdges: Record<string, number>,
): string {
  const p1 = toScreen(a.x, a.y);
  const p2 = toScreen(b.x, b.y);

  // 1. Exact connection.orbit arc (handles inter-group curves & mismatched radii within a group)
  const rawOrb = curvedEdges[edgeKey(a.id, b.id)];
  if (typeof rawOrb === "number" && rawOrb !== 0) {
    const signedOrb = a.id < b.id ? rawOrb : -rawOrb;
    const rWorld = orbitRadii[Math.abs(signedOrb)] ?? 0;
    const distWorld = Math.hypot(b.x - a.x, b.y - a.y);
    if (rWorld > 0 && distWorld > 0 && distWorld < rWorld * 2) {
      const sweep = signedOrb > 0 ? 0 : 1;
      const rScaled = rWorld * scale;
      return `M ${p1.sx.toFixed(1)} ${p1.sy.toFixed(1)} A ${rScaled.toFixed(2)} ${rScaled.toFixed(2)} 0 0 ${sweep} ${p2.sx.toFixed(1)} ${p2.sy.toFixed(1)}`;
    }
  }

  // 2. Same-group same-orbit fallback (when connection.orbit == 0 in PoB2)
  if (
    a.g !== undefined &&
    b.g !== undefined &&
    a.g === b.g &&
    a.orb !== undefined &&
    b.orb !== undefined &&
    a.orb === b.orb &&
    a.orb > 0
  ) {
    const grp = groups[String(a.g)];
    const rWorld = orbitRadii[a.orb] ?? 0;
    if (grp && rWorld > 0) {
      const [gx, gy] = grp;
      const d1 = Math.hypot(a.x - gx, a.y - gy);
      const d2 = Math.hypot(b.x - gx, b.y - gy);
      if (Math.abs(d1 - rWorld) < 12 && Math.abs(d2 - rWorld) < 12) {
        const gScreen = toScreen(gx, gy);
        const v1x = p1.sx - gScreen.sx;
        const v1y = p1.sy - gScreen.sy;
        const v2x = p2.sx - gScreen.sx;
        const v2y = p2.sy - gScreen.sy;
        const cross = v1x * v2y - v1y * v2x;
        if (Math.abs(cross) > 1e-3) {
          const sweep = cross > 0 ? 1 : 0;
          const rScaled = rWorld * scale;
          return `M ${p1.sx.toFixed(1)} ${p1.sy.toFixed(1)} A ${rScaled.toFixed(2)} ${rScaled.toFixed(2)} 0 0 ${sweep} ${p2.sx.toFixed(1)} ${p2.sy.toFixed(1)}`;
        }
      }
    }
  }

  // 3. Straight line
  return `M ${p1.sx.toFixed(1)} ${p1.sy.toFixed(1)} L ${p2.sx.toFixed(1)} ${p2.sy.toFixed(1)}`;
}

// Authoritative PoE 2 1.0 class hub labels matched to node.n / node.id in tree.classStartIds
const CLASS_HUB_LABELS: Record<string, string> = {
  WITCH: "Witch / Sorceress",
  SORCERESS: "Witch / Sorceress",
  SIX: "Monk / Shadow",
  SHADOW: "Monk / Shadow",
  MONK: "Monk / Shadow",
  RANGER: "Ranger / Huntress",
  HUNTRESS: "Ranger / Huntress",
  DUELIST: "Mercenary / Duelist",
  MERCENARY: "Mercenary / Duelist",
  MARAUDER: "Warrior / Marauder",
  WARRIOR: "Warrior / Marauder",
  TEMPLAR: "Druid / Templar",
  DRUID: "Druid / Templar",
};

const CLASS_HUB_BY_START_ID: Record<number, string> = {
  54447: "Witch / Sorceress",
  44683: "Monk / Shadow",
  50459: "Ranger / Huntress",
  50986: "Mercenary / Duelist",
  47175: "Warrior / Marauder",
  61525: "Druid / Templar",
};

function classHubLabelForNode(id: number, nodeName: string): string {
  return CLASS_HUB_BY_START_ID[id] ?? CLASS_HUB_LABELS[(nodeName || "").toUpperCase()] ?? nodeName;
}

function compassAndSector(
  wx: number,
  wy: number,
  classStarts: Array<{ id: number; name: string; x: number; y: number }>,
): string {
  const deg = (Math.atan2(wy, wx) * 180) / Math.PI; // -180..180, -90 = N, 0 = E, +90 = S
  let dir = "CENTER";
  if (Math.hypot(wx, wy) > 800) {
    if (deg >= -112.5 && deg < -67.5) dir = "N";
    else if (deg >= -67.5 && deg < -22.5) dir = "NE";
    else if (deg >= -22.5 && deg < 22.5) dir = "E";
    else if (deg >= 22.5 && deg < 67.5) dir = "SE";
    else if (deg >= 67.5 && deg < 112.5) dir = "S";
    else if (deg >= 112.5 && deg < 157.5) dir = "SW";
    else if (deg >= -157.5 && deg < -112.5) dir = "NW";
    else dir = "W";
  }

  // Pick nearest class start hub by angle
  let bestHub = "";
  let bestAngleDiff = Infinity;
  const targetRad = Math.atan2(wy, wx);
  for (const cs of classStarts) {
    const a = Math.atan2(cs.y, cs.x);
    let diff = Math.abs(targetRad - a);
    if (diff > Math.PI) diff = 2 * Math.PI - diff;
    if (diff < bestAngleDiff) {
      bestAngleDiff = diff;
      bestHub = classHubLabelForNode(cs.id, cs.name).split(" / ")[0] ?? cs.name;
    }
  }
  return bestHub ? `${dir} · ${bestHub}` : dir;
}

type SmallAttrKind = "any" | "str" | "dex" | "int" | null;

function detectSmallAttrKind(name: string, stats?: string[]): SmallAttrKind {
  const n = name.trim().toLowerCase();
  const s0 = (stats?.[0] ?? "").toLowerCase();
  if (n === "attribute" || n === "all attributes" || s0.includes("any attribute") || s0.includes("all attributes")) {
    return "any";
  }
  if (n === "strength" || /^\+\d+\s+to\s+strength$/.test(s0)) return "str";
  if (n === "dexterity" || /^\+\d+\s+to\s+dexterity$/.test(s0)) return "dex";
  if (n === "intelligence" || /^\+\d+\s+to\s+intelligence$/.test(s0)) return "int";
  return null;
}

function buildBfsFallbackCoords(
  ids: Set<number>,
  adj: Record<string, number[]>,
  seeds: number[],
): Map<number, { x: number; y: number }> {
  const coords = new Map<number, { x: number; y: number }>();
  const startSeeds = seeds.filter((id) => ids.has(id));
  if (startSeeds.length === 0) {
    const first = ids.values().next().value;
    if (first !== undefined) startSeeds.push(first);
  }
  const depth = new Map<number, number>();
  const layerMap = new Map<number, number[]>();
  const queue: number[] = [];

  for (const s of startSeeds) {
    if (!depth.has(s)) {
      depth.set(s, 0);
      queue.push(s);
    }
  }
  const flush = (q: number[]) => {
    for (let i = 0; i < q.length; i++) {
      const cur = q[i]!;
      const d = depth.get(cur)!;
      const arr = layerMap.get(d) ?? [];
      arr.push(cur);
      layerMap.set(d, arr);
      for (const nb of adj[String(cur)] ?? []) {
        if (ids.has(nb) && !depth.has(nb)) {
          depth.set(nb, d + 1);
          q.push(nb);
        }
      }
    }
  };
  flush(queue);
  for (const id of ids) {
    if (!depth.has(id)) {
      depth.set(id, 0);
      flush([id]);
    }
  }

  for (const [d, layer] of layerMap.entries()) {
    const r = d === 0 ? (layer.length === 1 ? 0 : 120) : d * 240;
    layer.forEach((id, idx) => {
      const angle = (2 * Math.PI * idx) / layer.length - Math.PI / 2;
      coords.set(id, { x: r * Math.cos(angle), y: r * Math.sin(angle) });
    });
  }
  return coords;
}

function getTreePackGeo(dataPath?: string): TreePackWithGeo {
  const { raw } = resolveTreePack({ dataPath });
  return raw as unknown as TreePackWithGeo;
}

// ---------------------------------------------------------------------------
// 1. Passive Tree Cluster / Path Zoom Renderer (v3)
// ---------------------------------------------------------------------------

export interface PassiveTreeJewelSocketOption {
  id: number;
  label?: string;
  /** Radius in PoE 2 tree coordinates (e.g., 1000-1500). */
  radius?: number;
}

export interface PassiveTreeClusterOptions {
  title?: string;
  subtitle?: string;
  allocatedIds: number[];
  highlightPathIds?: number[];
  removeIds?: number[];
  jewelSockets?: PassiveTreeJewelSocketOption[];
  contextHops?: number;
  width?: number;
  height?: number;
  /** Optional override path to a tree-1.0.json.gz pack (useful for tests). */
  dataPath?: string;
}

interface PositionedClusterNode {
  id: number;
  name: string;
  kind: BundledTreeNode["k"];
  stats: string[];
  x: number;
  y: number;
  g?: number;
  orb?: number;
  isAsc: boolean;
  isJewel: boolean;
  attrKind: SmallAttrKind;
}

export function renderPassiveTreeClusterSvg(opts: PassiveTreeClusterOptions): string {
  const width = finiteDim(opts.width, 700, 480);
  const contextHops = Math.max(0, Math.min(3, opts.contextHops ?? 2));
  const title = opts.title ?? "Passive Tree Cluster";

  const pack = getTreePackGeo(opts.dataPath);
  const rawNodes = pack.nodes;
  const adj = pack.adj ?? {};
  const groups = pack.groups ?? {};
  const orbitRadii = pack.orbitRadii ?? [];
  const curvedEdges = pack.curvedEdges ?? {};
  const classStartIds = (pack.classStartIds ?? []).map(Number);

  const allocSet = new Set(opts.allocatedIds);
  const pathList = (opts.highlightPathIds ?? []).filter((id, idx, arr) => arr.indexOf(id) === idx);
  const pathSet = new Set(pathList);
  const pathStep = new Map<number, number>();
  pathList.forEach((id, idx) => pathStep.set(id, idx + 1));
  const removeSet = new Set(opts.removeIds ?? []);
  const socketMap = new Map<number, PassiveTreeJewelSocketOption>();
  for (const js of opts.jewelSockets ?? []) {
    socketMap.set(js.id, js);
  }

  // Tight Cluster Framing: anchor on highlightPathIds + removeIds + jewelSockets
  const rawFocus = new Set<number>([...pathSet, ...removeSet, ...socketMap.keys()]);
  const seedCandidates = rawFocus.size > 0 ? rawFocus : allocSet;
  const hasMainSeed = [...seedCandidates].some((id) => {
    const n = rawNodes[String(id)];
    return n && !n.a && !n.q;
  });

  const focusSet = new Set<number>();
  for (const id of seedCandidates) {
    const n = rawNodes[String(id)];
    if (!n || n.q) continue;
    if (hasMainSeed && n.a) continue;
    focusSet.add(id);
  }

  // Detect the anchor node on the player's existing allocated tree where pathList[0] branches off
  let anchorNodeId: number | undefined;
  if (pathList.length > 0) {
    const first = pathList[0]!;
    for (const nb of adj[String(first)] ?? []) {
      if (allocSet.has(nb) && !pathSet.has(nb) && !removeSet.has(nb)) {
        const nbNode = rawNodes[String(nb)];
        if (nbNode && !nbNode.q && !(hasMainSeed && nbNode.a)) {
          anchorNodeId = nb;
          break;
        }
      }
    }
  }

  // Track BFS distance from focusSet so camera frames focus + immediate 1-hop neighbors tightly
  const visibleIds = new Set<number>(focusSet);
  const hopDist = new Map<number, number>();
  for (const id of focusSet) hopDist.set(id, 0);
  if (contextHops > 0 && focusSet.size > 0) {
    const queue: number[] = [...focusSet];
    for (let i = 0; i < queue.length; i++) {
      const cur = queue[i]!;
      const d = hopDist.get(cur)!;
      if (d >= contextHops) continue;
      for (const nb of adj[String(cur)] ?? []) {
        if (hopDist.has(nb)) continue;
        const nbNode = rawNodes[String(nb)];
        if (!nbNode || nbNode.q) continue;
        if (hasMainSeed && nbNode.a) continue;
        hopDist.set(nb, d + 1);
        visibleIds.add(nb);
        queue.push(nb);
      }
    }
  }
  if (anchorNodeId !== undefined) visibleIds.add(anchorNodeId);

  const hasRealCoords = [...visibleIds].some((id) => {
    const n = rawNodes[String(id)];
    return isFiniteNumber(n?.x) && isFiniteNumber(n?.y);
  });
  const fallback = hasRealCoords ? null : buildBfsFallbackCoords(visibleIds, adj, [...pathList, ...allocSet]);

  const posMap = new Map<number, PositionedClusterNode>();
  for (const id of visibleIds) {
    const n = rawNodes[String(id)];
    if (!n) continue;
    const x = hasRealCoords && isFiniteNumber(n.x) ? n.x : fallback?.get(id)?.x ?? 0;
    const y = hasRealCoords && isFiniteNumber(n.y) ? n.y : fallback?.get(id)?.y ?? 0;
    const stats = Array.isArray(n.s) ? n.s.filter((s) => typeof s === "string" && s.trim().length > 0) : [];
    const name = n.n || (n.js ? "Jewel Socket" : `Node #${id}`);
    posMap.set(id, {
      id,
      name,
      kind: n.k,
      stats,
      x,
      y,
      g: typeof n.g === "number" ? n.g : undefined,
      orb: typeof n.orb === "number" ? n.orb : undefined,
      isAsc: Boolean(n.a || n.k === "ascendancy"),
      isJewel: Boolean(n.js || n.k === "jewel" || socketMap.has(id)),
      attrKind: n.k === "small" && !n.js ? detectSmallAttrKind(name, stats) : null,
    });
  }

  // Click-order key panel rows (only rendered when highlightPathIds has valid nodes)
  const keyEntries = pathList
    .map((id) => {
      const pn = posMap.get(id);
      if (!pn) return null;
      return {
        step: pathStep.get(id)!,
        pn,
        primaryStat: pn.stats[0] ?? (pn.isJewel ? "Socket Jewel" : ""),
        isDestination: pn.kind === "notable" || pn.kind === "keystone" || pn.isJewel,
      };
    })
    .filter((e): e is NonNullable<typeof e> => e !== null);

  // Determine in-game search tip name (prefer destination notable/keystone/jewel, else jewel socket label)
  let searchTip: string | undefined;
  const destEntry = [...keyEntries].reverse().find((e) => e.isDestination);
  if (destEntry) {
    searchTip = destEntry.pn.name;
  } else if (socketMap.size > 0) {
    const firstSocket = socketMap.entries().next().value;
    if (firstSocket) {
      const pn = posMap.get(firstSocket[0]);
      searchTip = firstSocket[1].label || pn?.name;
    }
  } else if (removeSet.size > 0) {
    const firstRem = [...removeSet].map((id) => posMap.get(id)).find(Boolean);
    if (firstRem) searchTip = firstRem.name;
  }

  const keyCols = keyEntries.length >= 2 ? 2 : 1;
  const keyRows = keyEntries.length > 0 ? Math.ceil(keyEntries.length / keyCols) : 0;
  const keyRowH = 30;
  const keyPanelH = keyRows > 0 ? 28 + keyRows * keyRowH + 8 : 0;
  const headerH = opts.subtitle ? 60 : 48;
  const footerH = 34;

  // Dynamic default height keeps tree canvas spacious even with click-order key panel
  const defaultTotalH = keyPanelH > 0 ? headerH + 390 + keyPanelH + footerH : 480;
  const height = finiteDim(opts.height, defaultTotalH, 320);

  const plotX = 18;
  const plotY = headerH;
  const plotW = width - 36;
  const plotH = Math.max(200, height - headerH - keyPanelH - footerH);

  const commonDefs = `
    <radialGradient id="cl-bg" cx="50%" cy="48%" r="68%">
      <stop offset="0%" stop-color="${THEME.bgWarmHeart}"/>
      <stop offset="56%" stop-color="${THEME.bgCanvas}"/>
      <stop offset="100%" stop-color="${THEME.bgVoid}"/>
    </radialGradient>
    <radialGradient id="cl-vignette" cx="50%" cy="50%" r="72%">
      <stop offset="68%" stop-color="#000000" stop-opacity="0"/>
      <stop offset="100%" stop-color="#000000" stop-opacity="0.58"/>
    </radialGradient>
    <linearGradient id="cl-div" x1="0" y1="0" x2="1" y2="0">
      <stop offset="0%" stop-color="${THEME.gold}" stop-opacity="0"/>
      <stop offset="50%" stop-color="${THEME.gold}" stop-opacity="0.88"/>
      <stop offset="100%" stop-color="${THEME.gold}" stop-opacity="0"/>
    </linearGradient>
    <radialGradient id="cl-glow-gold" cx="50%" cy="50%" r="50%">
      <stop offset="0%" stop-color="${THEME.goldAllocated}" stop-opacity="0.48"/>
      <stop offset="100%" stop-color="${THEME.goldAllocated}" stop-opacity="0"/>
    </radialGradient>
    <radialGradient id="cl-glow-emerald" cx="50%" cy="50%" r="50%">
      <stop offset="0%" stop-color="${THEME.emerald}" stop-opacity="0.52"/>
      <stop offset="100%" stop-color="${THEME.emerald}" stop-opacity="0"/>
    </radialGradient>
    <radialGradient id="cl-glow-crimson" cx="50%" cy="50%" r="50%">
      <stop offset="0%" stop-color="${THEME.crimson}" stop-opacity="0.45"/>
      <stop offset="100%" stop-color="${THEME.crimson}" stop-opacity="0"/>
    </radialGradient>
    <filter id="cl-edge-glow-green" x="-30%" y="-30%" width="160%" height="160%">
      <feGaussianBlur stdDeviation="2.4" result="blur"/>
      <feMerge><feMergeNode in="blur"/><feMergeNode in="SourceGraphic"/></feMerge>
    </filter>
    <filter id="cl-edge-glow-gold" x="-30%" y="-30%" width="160%" height="160%">
      <feGaussianBlur stdDeviation="2.0" result="blur"/>
      <feMerge><feMergeNode in="blur"/><feMergeNode in="SourceGraphic"/></feMerge>
    </filter>
    <clipPath id="cl-plot-clip">
      <rect x="${plotX}" y="${plotY}" width="${plotW}" height="${plotH}" rx="4"/>
    </clipPath>`;

  if (posMap.size === 0) {
    const body = `
      <rect width="${width}" height="${height}" rx="10" fill="url(#cl-bg)" stroke="${THEME.borderBronze}" stroke-width="1.5"/>
      ${cornerFiligree(10, 10, width - 20, height - 20, 10, THEME.borderGold)}
      <text x="${width / 2}" y="28" text-anchor="middle" fill="${THEME.goldBright}" font-family="${FONT_SERIF}" font-size="16" font-weight="700" letter-spacing="1.4">${escapeXml(title.toUpperCase())}</text>
      ${taperingDivider(64, width - 64, 38, "cl-div", THEME.gold, 2.8)}
      <text x="${width / 2}" y="${height / 2}" text-anchor="middle" fill="${THEME.textMuted}" font-family="${FONT_SANS}" font-size="13">No matching passive tree nodes to display.</text>`;
    return svgShell(width, height, commonDefs, body, title);
  }

  // Camera framing: frame tightly around focusSet + anchor + immediate 1-hop neighbors so
  // numbered path nodes have generous breathing room while 2-hop context gracefully frames the edges.
  const camNodes: PositionedClusterNode[] = [];
  for (const pn of posMap.values()) {
    const d = hopDist.get(pn.id) ?? 99;
    if (d <= 1 || pn.id === anchorNodeId || focusSet.has(pn.id)) {
      camNodes.push(pn);
    }
  }
  const framingSet = camNodes.length >= 2 ? camNodes : [...posMap.values()];

  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  for (const pn of framingSet) {
    minX = Math.min(minX, pn.x);
    maxX = Math.max(maxX, pn.x);
    minY = Math.min(minY, pn.y);
    maxY = Math.max(maxY, pn.y);
  }
  const spanX = Math.max(420, maxX - minX);
  const spanY = Math.max(320, maxY - minY);

  // Reserve clean outer margin space inside the canvas for leader-line callouts and mini-map
  const innerPadX = 76;
  const innerPadY = 48;
  const usableW = Math.max(120, plotW - innerPadX * 2);
  const usableH = Math.max(120, plotH - innerPadY * 2);
  const scale = Math.min(usableW / spanX, usableH / spanY);

  const worldCx = (minX + maxX) / 2;
  const worldCy = (minY + maxY) / 2;
  const screenCx = plotX + plotW / 2;
  const screenCy = plotY + plotH / 2;

  const toScreen = (wx: number, wy: number) => ({
    sx: screenCx + (wx - worldCx) * scale,
    sy: screenCy + (wy - worldCy) * scale,
  });

  // World viewport bounds currently shown in plot canvas (used by mini-map locator inset)
  const viewHalfW = plotW / (2 * scale);
  const viewHalfH = plotH / (2 * scale);
  const viewWorldX1 = worldCx - viewHalfW;
  const viewWorldX2 = worldCx + viewHalfW;
  const viewWorldY1 = worldCy - viewHalfH;
  const viewWorldY2 = worldCy + viewHalfH;

  // 1. Subtle Constellation Group Orbit Rings (for groups with >= 2 visible nodes on orbit > 0)
  const orbitCounts = new Map<string, { g: number; orb: number; count: number }>();
  for (const pn of posMap.values()) {
    if (pn.g === undefined || pn.orb === undefined || pn.orb <= 0) continue;
    const key = `${pn.g}:${pn.orb}`;
    const entry = orbitCounts.get(key) ?? { g: pn.g, orb: pn.orb, count: 0 };
    entry.count += 1;
    orbitCounts.set(key, entry);
  }
  const ringEls: string[] = [];
  for (const entry of orbitCounts.values()) {
    if (entry.count < 2) continue;
    const grp = groups[String(entry.g)];
    const rWorld = orbitRadii[entry.orb] ?? 0;
    if (!grp || rWorld <= 0) continue;
    const gs = toScreen(grp[0], grp[1]);
    const sr = rWorld * scale;
    if (sr < 6 || sr > Math.max(width, height) * 1.1) continue;
    ringEls.push(
      `<circle cx="${gs.sx.toFixed(1)}" cy="${gs.sy.toFixed(1)}" r="${sr.toFixed(1)}" fill="none" stroke="${THEME.edgeRing}" stroke-width="1.2" stroke-dasharray="4 5" opacity="0.7"/>`,
    );
  }

  // Jewel socket optional radius halos
  const socketHalos: string[] = [];
  for (const [id, jsOpt] of socketMap.entries()) {
    const pn = posMap.get(id);
    if (!pn) continue;
    const sp = toScreen(pn.x, pn.y);
    if (isFiniteNumber(jsOpt.radius) && jsOpt.radius > 0) {
      const sr = jsOpt.radius * scale;
      socketHalos.push(
        `<circle cx="${sp.sx.toFixed(1)}" cy="${sp.sy.toFixed(1)}" r="${sr.toFixed(1)}" fill="${THEME.cyan}" fill-opacity="0.05" stroke="${THEME.cyan}" stroke-width="1.2" stroke-dasharray="5 4" opacity="0.75"/>`,
      );
    } else {
      socketHalos.push(
        `<circle cx="${sp.sx.toFixed(1)}" cy="${sp.sy.toFixed(1)}" r="28" fill="${THEME.cyan}" fill-opacity="0.07" stroke="${THEME.cyan}" stroke-width="0.9" stroke-dasharray="3 3" opacity="0.62"/>`,
      );
    }
  }

  // 2. Exact PoE 2 Curved Arcs & Straight Spokes
  const pathEdgeSet = new Set<string>();
  for (let i = 0; i < pathList.length - 1; i++) {
    pathEdgeSet.add(edgeKey(pathList[i]!, pathList[i + 1]!));
  }
  if (pathList.length > 0 && anchorNodeId !== undefined) {
    pathEdgeSet.add(edgeKey(pathList[0]!, anchorNodeId));
  }

  const unallocEdges: string[] = [];
  const allocEdges: string[] = [];
  const removeEdges: string[] = [];
  const pathEdges: string[] = [];
  const seenEdges = new Set<string>();

  for (const pn of posMap.values()) {
    for (const nb of adj[String(pn.id)] ?? []) {
      const target = posMap.get(nb);
      if (!target) continue;
      const key = edgeKey(pn.id, nb);
      if (seenEdges.has(key)) continue;
      seenEdges.add(key);

      if (hasMainSeed && Math.hypot(target.x - pn.x, target.y - pn.y) > 4500) continue;

      const d = buildEdgePath(pn, target, toScreen, scale, groups, orbitRadii, curvedEdges);

      if (pathEdgeSet.has(key)) {
        pathEdges.push(
          `<path d="${d}" fill="none" stroke="${THEME.emerald}" stroke-width="7.8" stroke-linecap="round" opacity="0.22"/>`,
          `<path d="${d}" fill="none" stroke="${THEME.goldBright}" stroke-width="4.4" stroke-linecap="round" opacity="0.45"/>`,
          `<path d="${d}" fill="none" stroke="${THEME.emeraldCore}" stroke-width="2.6" stroke-linecap="round" filter="url(#cl-edge-glow-green)"/>`,
        );
      } else if (removeSet.has(pn.id) || removeSet.has(nb)) {
        removeEdges.push(
          `<path d="${d}" fill="none" stroke="${THEME.crimson}" stroke-width="2.6" stroke-dasharray="6 4" stroke-linecap="round" opacity="0.9"/>`,
        );
      } else if (allocSet.has(pn.id) && allocSet.has(nb)) {
        allocEdges.push(
          `<path d="${d}" fill="none" stroke="${THEME.goldAllocated}" stroke-width="6.2" stroke-linecap="round" opacity="0.2"/>`,
          `<path d="${d}" fill="none" stroke="${THEME.goldAllocated}" stroke-width="2.9" stroke-linecap="round" filter="url(#cl-edge-glow-gold)"/>`,
        );
      } else {
        unallocEdges.push(
          `<path d="${d}" fill="none" stroke="${THEME.edgeUnalloc}" stroke-width="2.1" stroke-linecap="round"/>`,
          `<path d="${d}" fill="none" stroke="#5f5649" stroke-width="0.68" stroke-linecap="round" opacity="0.5"/>`,
        );
      }
    }
  }

  // 3. Large Metallic PoE 2 Node Medallions (with Attribute Travel Tints & Anchor Ring)
  const screenPos = new Map<number, { sx: number; sy: number }>();
  const nodeRadii = new Map<number, number>();
  const nodesDim: string[] = [];
  const nodesAlloc: string[] = [];
  const nodesTop: string[] = [];
  const stepBadges: string[] = [];

  for (const pn of posMap.values()) {
    const sp = toScreen(pn.x, pn.y);
    screenPos.set(pn.id, sp);
    const sx = sp.sx;
    const sy = sp.sy;
    const cx = sx.toFixed(1);
    const cy = sy.toFixed(1);

    const isAlloc = allocSet.has(pn.id);
    const isPath = pathSet.has(pn.id);
    const isRemove = removeSet.has(pn.id);
    const isAnchor = pn.id === anchorNodeId;
    const stepNum = pathStep.get(pn.id);
    const isKeystone = pn.kind === "keystone";
    const isNotable = pn.kind === "notable";
    const isJewel = pn.isJewel;

    const rimColor = isRemove
      ? THEME.crimson
      : isPath
        ? THEME.emerald
        : isAlloc
          ? THEME.goldAllocated
          : THEME.ironRim;
    const innerFill = isRemove
      ? THEME.crimsonSoft
      : isPath
        ? THEME.emeraldDeep
        : isAlloc
          ? THEME.goldDark
          : THEME.ironFill;
    const glowGrad = isRemove
      ? "cl-glow-crimson"
      : isPath
        ? "cl-glow-emerald"
        : isAlloc
          ? "cl-glow-gold"
          : null;

    const parts: string[] = [];
    let visualR = 10;

    if (isKeystone) {
      visualR = 20.5;
      if (glowGrad) {
        parts.push(`<circle cx="${cx}" cy="${cy}" r="35" fill="url(#${glowGrad})"/>`);
      }
      const crownRim = isPath || isAlloc || isRemove ? rimColor : "#6e614e";
      parts.push(
        `<polygon points="${polygonPoints(sx, sy, 22.4, 8, Math.PI / 8)}" fill="#0a0c10" stroke="#000000" stroke-width="2" opacity="0.65"/>`,
        `<polygon points="${polygonPoints(sx, sy, 20.5, 8, Math.PI / 8)}" fill="${innerFill}" stroke="${crownRim}" stroke-width="${isPath || isAlloc || isRemove ? 2.6 : 2.0}"/>`,
        `<polygon points="${polygonPoints(sx, sy, 16.0, 8, Math.PI / 8)}" fill="none" stroke="${isPath ? THEME.goldBright : crownRim}" stroke-width="1.2" opacity="0.88"/>`,
        `<polygon points="${polygonPoints(sx, sy, 11.4, 4, Math.PI / 4)}" fill="none" stroke="${crownRim}" stroke-width="0.9" opacity="0.55"/>`,
        `<polygon points="${polygonPoints(sx, sy, 6.4, 4, 0)}" fill="${crownRim}" opacity="${isPath || isAlloc || isRemove ? 0.95 : 0.42}"/>`,
      );
      for (let i = 0; i < 4; i++) {
        const a = (i * Math.PI) / 2 - Math.PI / 2;
        const px = sx + Math.cos(a) * 21.0;
        const py = sy + Math.sin(a) * 21.0;
        parts.push(`<circle cx="${px.toFixed(1)}" cy="${py.toFixed(1)}" r="2.2" fill="${isPath ? THEME.goldBright : crownRim}"/>`);
      }
    } else if (isJewel) {
      visualR = 16;
      const jc = isRemove ? THEME.crimson : isPath ? THEME.emerald : THEME.cyan;
      parts.push(
        `<circle cx="${cx}" cy="${cy}" r="27" fill="${jc}" opacity="0.14"/>`,
        `<polygon points="${polygonPoints(sx, sy, 16, 4, 0)}" fill="${THEME.cyanDeep}" stroke="${THEME.gold}" stroke-width="2.1"/>`,
        `<polygon points="${polygonPoints(sx, sy, 12.1, 4, 0)}" fill="none" stroke="${jc}" stroke-width="1.5"/>`,
        `<polygon points="${polygonPoints(sx, sy, 6.4, 4, 0)}" fill="${jc}" opacity="0.92"/>`,
      );
    } else if (isNotable) {
      visualR = 15.5;
      if (glowGrad) {
        parts.push(`<circle cx="${cx}" cy="${cy}" r="30" fill="url(#${glowGrad})"/>`);
      }
      const starRim = isRemove ? THEME.crimson : isPath ? THEME.goldBright : isAlloc ? THEME.goldAllocated : "#6c5d47";
      const socketRim = isRemove ? THEME.crimson : isPath ? THEME.emerald : isAlloc ? THEME.goldBright : "#5a544b";
      parts.push(
        `<polygon points="${starburstPoints(sx, sy, 19.2, 12.8, 8)}" fill="${innerFill}" stroke="${starRim}" stroke-width="${isPath || isAlloc || isRemove ? 1.8 : 1.3}"/>`,
        `<circle cx="${cx}" cy="${cy}" r="11.8" fill="#0d0f14" stroke="${socketRim}" stroke-width="1.8"/>`,
        `<circle cx="${cx}" cy="${cy}" r="8.4" fill="${innerFill}" stroke="${starRim}" stroke-width="0.9" opacity="0.78"/>`,
        `<circle cx="${cx}" cy="${cy}" r="3.5" fill="${socketRim}" opacity="${isPath || isAlloc || isRemove ? 0.96 : 0.45}"/>`,
      );
    } else {
      // Small travel node with subtle Attribute highway color-tinting
      visualR = isPath ? 11.2 : isAnchor ? 10.6 : isAlloc ? 9.6 : isRemove ? 10.2 : pn.attrKind ? 8.6 : 7.8;
      if (glowGrad) {
        parts.push(`<circle cx="${cx}" cy="${cy}" r="${(visualR + 11).toFixed(1)}" fill="url(#${glowGrad})"/>`);
      }
      let sFill: string = innerFill;
      let sRim: string = isPath ? THEME.goldBright : rimColor;
      let sCore = "#3a3d46";
      if (pn.attrKind && !isPath && !isAlloc && !isRemove) {
        if (pn.attrKind === "str") {
          sFill = THEME.attrStrFill;
          sRim = THEME.attrStrRim;
          sCore = THEME.attrStrCore;
        } else if (pn.attrKind === "dex") {
          sFill = THEME.attrDexFill;
          sRim = THEME.attrDexRim;
          sCore = THEME.attrDexCore;
        } else if (pn.attrKind === "int") {
          sFill = THEME.attrIntFill;
          sRim = THEME.attrIntRim;
          sCore = THEME.attrIntCore;
        } else {
          sFill = THEME.attrAnyFill;
          sRim = THEME.attrAnyRim;
          sCore = THEME.attrAnyCore;
        }
      }
      parts.push(
        `<circle cx="${cx}" cy="${cy}" r="${visualR.toFixed(1)}" fill="${sFill}" stroke="${sRim}" stroke-width="${isPath ? 2.5 : isAnchor ? 2.4 : isAlloc ? 2.0 : isRemove ? 2.1 : pn.attrKind ? 1.7 : 1.4}"/>`,
      );
      if (isPath) {
        parts.push(
          `<circle cx="${cx}" cy="${cy}" r="${(visualR - 2.4).toFixed(1)}" fill="none" stroke="${THEME.emerald}" stroke-width="1.25" opacity="0.92"/>`,
        );
      } else if (isAnchor) {
        // Distinct double bright gold anchor ring showing where the new path branches off
        parts.push(
          `<circle cx="${cx}" cy="${cy}" r="${(visualR + 4.4).toFixed(1)}" fill="none" stroke="#fff4d6" stroke-width="1.4" stroke-dasharray="3 2.5" opacity="0.95"/>`,
          `<circle cx="${cx}" cy="${cy}" r="3.6" fill="#fff4d6"/>`,
        );
      } else if (isAlloc && !isRemove) {
        parts.push(`<circle cx="${cx}" cy="${cy}" r="3.3" fill="${THEME.goldBright}" opacity="0.92"/>`);
      } else if (!isRemove) {
        parts.push(`<circle cx="${cx}" cy="${cy}" r="${pn.attrKind ? 2.5 : 2.1}" fill="${sCore}" opacity="${pn.attrKind ? 0.88 : 0.72}"/>`);
      }
    }

    // Also add bright gold anchor ring if the anchor node happens to be a Notable/Keystone/Jewel
    if (isAnchor && (isNotable || isKeystone || isJewel)) {
      parts.unshift(
        `<circle cx="${cx}" cy="${cy}" r="${(visualR + 5.2).toFixed(1)}" fill="none" stroke="#fff4d6" stroke-width="1.45" stroke-dasharray="3.5 2.5" opacity="0.94"/>`,
      );
    }

    // Step numbers: centered inside small travel nodes; crisp rim badge for Notable/Keystone/Jewel
    if (stepNum !== undefined) {
      if (!isNotable && !isKeystone && !isJewel) {
        stepBadges.push(
          `<text x="${cx}" y="${(sy + 3.7).toFixed(1)}" text-anchor="middle" fill="${THEME.emeraldCore}" font-family="${FONT_MONO}" font-size="10.6" font-weight="700">${stepNum}</text>`,
        );
      } else {
        const bx = sx + visualR * 0.86;
        const by = sy - visualR * 0.82;
        stepBadges.push(
          `<circle cx="${bx.toFixed(1)}" cy="${by.toFixed(1)}" r="8.6" fill="#0d261c" stroke="${THEME.emerald}" stroke-width="1.6"/>`,
          `<text x="${bx.toFixed(1)}" y="${(by + 3.5).toFixed(1)}" text-anchor="middle" fill="${THEME.emeraldCore}" font-family="${FONT_MONO}" font-size="9.8" font-weight="700">${stepNum}</text>`,
        );
      }
    }

    // Remove/Respec crimson ×
    if (isRemove) {
      const k = isNotable || isKeystone || isJewel ? 5.5 : 4.2;
      stepBadges.push(
        `<path d="M ${(sx - k).toFixed(1)} ${(sy - k).toFixed(1)} L ${(sx + k).toFixed(1)} ${(sy + k).toFixed(1)} M ${(sx + k).toFixed(1)} ${(sy - k).toFixed(1)} L ${(sx - k).toFixed(1)} ${(sy + k).toFixed(1)}" stroke="#ff9595" stroke-width="2.1" stroke-linecap="round"/>`,
      );
    }

    nodeRadii.set(pn.id, visualR);
    const markup = parts.join("");
    if (isPath || isRemove || isAnchor || isKeystone || isJewel) nodesTop.push(markup);
    else if (isAlloc || isNotable) nodesAlloc.push(markup);
    else nodesDim.push(markup);
  }

  // 4. Mini-Map Locator Inset (auto-placed in least crowded corner inside plot canvas, ~118×118px)
  let miniMapMarkup = "";
  let miniMapRect: Rect | null = null;
  if (hasRealCoords) {
    const mainTreeDots: string[] = [];
    const mainAllocDots: string[] = [];
    const mainPathDots: string[] = [];
    const classStartCoords: Array<{ id: number; name: string; x: number; y: number }> = [];
    let mMinX = Infinity;
    let mMaxX = -Infinity;
    let mMinY = Infinity;
    let mMaxY = -Infinity;

    for (const n of Object.values(rawNodes)) {
      if (!n || n.a || n.q || !isFiniteNumber(n.x) || !isFiniteNumber(n.y)) continue;
      mMinX = Math.min(mMinX, n.x);
      mMaxX = Math.max(mMaxX, n.x);
      mMinY = Math.min(mMinY, n.y);
      mMaxY = Math.max(mMaxY, n.y);
    }

    if (Number.isFinite(mMinX) && mMaxX > mMinX + 500) {
      const mmW = 118;
      const mmH = 118;
      const cornerMargin = 10;
      const cornerCandidates: Array<{ x: number; y: number; tieBias: number }> = [
        { x: plotX + cornerMargin, y: plotY + plotH - mmH - cornerMargin, tieBias: 0 }, // bottom-left (preferred)
        { x: plotX + plotW - mmW - cornerMargin, y: plotY + plotH - mmH - cornerMargin, tieBias: 1 }, // bottom-right
        { x: plotX + cornerMargin, y: plotY + cornerMargin, tieBias: 2 }, // top-left
        { x: plotX + plotW - mmW - cornerMargin, y: plotY + cornerMargin, tieBias: 3 }, // top-right
      ];

      let bestCorner = cornerCandidates[0]!;
      let bestScore = Infinity;
      for (const cc of cornerCandidates) {
        const cr: Rect = { x1: cc.x, y1: cc.y, x2: cc.x + mmW, y2: cc.y + mmH };
        let penalty = cc.tieBias * 0.5;
        for (const pn of posMap.values()) {
          const sp = screenPos.get(pn.id);
          if (!sp) continue;
          const r = (nodeRadii.get(pn.id) ?? 10) + 12;
          const nr: Rect = { x1: sp.sx - r, y1: sp.sy - r, x2: sp.sx + r, y2: sp.sy + r };
          if (!rectsOverlap(cr, nr, 10)) continue;
          if (pn.id === anchorNodeId || pathSet.has(pn.id) || removeSet.has(pn.id) || socketMap.has(pn.id)) {
            penalty += 100;
          } else if (pn.kind === "keystone" || pn.kind === "notable") {
            penalty += 25;
          } else {
            penalty += 5;
          }
        }
        if (penalty < bestScore) {
          bestScore = penalty;
          bestCorner = cc;
        }
      }

      const mmX = bestCorner.x;
      const mmY = bestCorner.y;
      miniMapRect = { x1: mmX, y1: mmY, x2: mmX + mmW, y2: mmY + mmH };

      const mmStripH = 18;
      const mmPad = 8;
      const mmUsableW = mmW - mmPad * 2;
      const mmUsableH = mmH - mmStripH - mmPad * 2;
      const mmScale = Math.min(mmUsableW / (mMaxX - mMinX), mmUsableH / (mMaxY - mMinY));
      const mmWorldCx = (mMinX + mMaxX) / 2;
      const mmWorldCy = (mMinY + mMaxY) / 2;
      const mmCx = mmX + mmW / 2;
      const mmCy = mmY + mmPad + mmUsableH / 2;
      const toMm = (wx: number, wy: number) => ({
        mx: mmCx + (wx - mmWorldCx) * mmScale,
        my: mmCy + (wy - mmWorldCy) * mmScale,
      });

      const csSet = new Set(classStartIds);
      let idx = 0;
      for (const [idStr, n] of Object.entries(rawNodes)) {
        const id = Number(idStr);
        if (!n || n.a || n.q || !isFiniteNumber(n.x) || !isFiniteNumber(n.y)) continue;
        if (csSet.has(id)) classStartCoords.push({ id, name: n.n || "", x: n.x, y: n.y });
        const { mx, my } = toMm(n.x, n.y);
        if (pathSet.has(id)) {
          mainPathDots.push(`<circle cx="${mx.toFixed(1)}" cy="${my.toFixed(1)}" r="1.4" fill="${THEME.emeraldCore}"/>`);
        } else if (allocSet.has(id)) {
          mainAllocDots.push(`<circle cx="${mx.toFixed(1)}" cy="${my.toFixed(1)}" r="1.05" fill="${THEME.goldAllocated}"/>`);
        } else if (idx % 3 === 0 || n.k === "keystone" || n.k === "notable") {
          mainTreeDots.push(`<rect x="${(mx - 0.45).toFixed(1)}" y="${(my - 0.45).toFixed(1)}" width="0.9" height="0.9" fill="#3a455c"/>`);
        }
        idx += 1;
      }

      // Bright gold viewport rectangle marking the zoomed region
      const vp1 = toMm(viewWorldX1, viewWorldY1);
      const vp2 = toMm(viewWorldX2, viewWorldY2);
      const rx1 = Math.max(mmX + 2, Math.min(mmX + mmW - 10, vp1.mx));
      const ry1 = Math.max(mmY + 2, Math.min(mmY + mmH - mmStripH - 10, vp1.my));
      const rw = Math.max(9, Math.min(mmX + mmW - 2 - rx1, vp2.mx - rx1));
      const rh = Math.max(9, Math.min(mmY + mmH - mmStripH - 2 - ry1, vp2.my - ry1));

      const sectorLabel = compassAndSector(worldCx, worldCy, classStartCoords);
      miniMapMarkup = [
        `<g>`,
        `<rect x="${mmX}" y="${mmY}" width="${mmW}" height="${mmH}" rx="5" fill="#090b10" fill-opacity="0.9" stroke="${THEME.borderBronze}" stroke-width="1.15"/>`,
        `<rect x="${mmX}" y="${mmY + mmH - mmStripH}" width="${mmW}" height="${mmStripH}" rx="0" fill="#12100d" fill-opacity="0.94"/>`,
        `<line x1="${mmX + 1}" y1="${mmY + mmH - mmStripH}" x2="${mmX + mmW - 1}" y2="${mmY + mmH - mmStripH}" stroke="${THEME.borderStone}" stroke-width="0.9"/>`,
        `<g opacity="0.88">${mainTreeDots.join("")}</g>`,
        `<g>${mainAllocDots.join("")}</g>`,
        `<g>${mainPathDots.join("")}</g>`,
        `<rect x="${rx1.toFixed(1)}" y="${ry1.toFixed(1)}" width="${rw.toFixed(1)}" height="${rh.toFixed(1)}" fill="${THEME.goldBright}" fill-opacity="0.16" stroke="${THEME.goldBright}" stroke-width="1.35" rx="1"/>`,
        `<text x="${(mmX + mmW / 2).toFixed(1)}" y="${(mmY + mmH - 5.5).toFixed(1)}" text-anchor="middle" fill="${THEME.goldBright}" font-family="${FONT_MONO}" font-size="8.0" font-weight="600" letter-spacing="0.4">${escapeXml(sectorLabel)}</text>`,
        `</g>`,
      ].join("");
    }
  }

  // 5. STRICT ZERO-COLLISION CALLOUT LABELS (MAX 5 TOTAL on tree canvas)
  interface CalloutCand {
    node: PositionedClusterNode;
    title: string;
    tag?: string;
    priority: number;
    accent: string;
    textCol: string;
  }

  const callouts: CalloutCand[] = [];
  const usedIds = new Set<number>();
  const addCallout = (cand: CalloutCand) => {
    if (usedIds.has(cand.node.id) || callouts.length >= 5) return;
    usedIds.add(cand.node.id);
    callouts.push(cand);
  };

  // (a) Destination target Notable/Keystone/Jewel in highlightPathIds
  const pathSpecials = pathList
    .slice()
    .reverse()
    .map((id) => posMap.get(id))
    .filter((n): n is PositionedClusterNode => Boolean(n && (n.kind === "notable" || n.kind === "keystone" || n.isJewel)));
  for (let i = 0; i < pathSpecials.length; i++) {
    const pn = pathSpecials[i]!;
    addCallout({
      node: pn,
      title: pn.name,
      tag: i === 0 ? `${pn.kind.toUpperCase()} · ${pathList.length} PT${pathList.length === 1 ? "" : "S"}` : pn.kind.toUpperCase(),
      priority: i === 0 ? 100 : 92,
      accent: THEME.emerald,
      textCol: THEME.emeraldCore,
    });
  }

  // (b) Anchor node where new path branches off allocated tree
  if (anchorNodeId !== undefined) {
    const anchorPn = posMap.get(anchorNodeId);
    if (anchorPn) {
      addCallout({
        node: anchorPn,
        title: "Start here",
        tag: truncateText(anchorPn.name.toUpperCase(), 18),
        priority: 96,
        accent: THEME.goldBright,
        textCol: "#fff4d6",
      });
    }
  }

  // (c) Jewel sockets explicitly passed
  for (const [id, jsOpt] of socketMap.entries()) {
    const pn = posMap.get(id);
    if (!pn) continue;
    addCallout({
      node: pn,
      title: jsOpt.label || pn.name,
      tag: isFiniteNumber(jsOpt.radius) && jsOpt.radius > 0 ? `JEWEL · R ${jsOpt.radius}` : "JEWEL SOCKET",
      priority: 95,
      accent: THEME.cyan,
      textCol: THEME.cyan,
    });
  }

  // (d) Removed nodes
  const removeNodes = [...removeSet]
    .map((id) => posMap.get(id))
    .filter((n): n is PositionedClusterNode => Boolean(n))
    .sort((a, b) => {
      const score = (x: PositionedClusterNode) => (x.kind === "keystone" ? 3 : x.kind === "notable" || x.isJewel ? 2 : 1);
      return score(b) - score(a);
    });
  for (const pn of removeNodes) {
    if (callouts.length >= 5) break;
    addCallout({
      node: pn,
      title: pn.name,
      tag: "RESPEC / DROP",
      priority: 90,
      accent: THEME.crimson,
      textCol: "#fca5a5",
    });
  }

  // (e) Up to 2 nearby landmark Notables/Keystones (never small travel nodes)
  const anchors = [...posMap.values()]
    .filter((pn) => {
      if (usedIds.has(pn.id)) return false;
      if (pn.kind !== "notable" && pn.kind !== "keystone") return false;
      const sp = screenPos.get(pn.id);
      if (!sp) return false;
      // Only consider landmarks comfortably inside the visible plot
      return sp.sx >= plotX + 20 && sp.sx <= plotX + plotW - 20 && sp.sy >= plotY + 20 && sp.sy <= plotY + plotH - 20;
    })
    .sort((a, b) => {
      const aAlloc = allocSet.has(a.id) ? 1 : 0;
      const bAlloc = allocSet.has(b.id) ? 1 : 0;
      if (aAlloc !== bAlloc) return bAlloc - aAlloc;
      const aKey = a.kind === "keystone" ? 1 : 0;
      const bKey = b.kind === "keystone" ? 1 : 0;
      if (aKey !== bKey) return bKey - aKey;
      return a.id - b.id;
    });
  let landmarkCount = 0;
  for (const pn of anchors) {
    if (landmarkCount >= 2 || callouts.length >= 5) break;
    const isAlloc = allocSet.has(pn.id);
    addCallout({
      node: pn,
      title: pn.name,
      tag: isAlloc ? `${pn.kind.toUpperCase()} · ALLOC` : pn.kind.toUpperCase(),
      priority: isAlloc ? 80 : 65,
      accent: isAlloc ? THEME.goldAllocated : THEME.borderBronze,
      textCol: isAlloc ? THEME.goldBright : THEME.textSecondary,
    });
    landmarkCount += 1;
  }

  // Collision boxes for ALL visible nodes + mini-map inset
  const nodeObstacles: Rect[] = [];
  for (const pn of posMap.values()) {
    const sp = screenPos.get(pn.id)!;
    const r = (nodeRadii.get(pn.id) ?? 10) + 6;
    nodeObstacles.push({ x1: sp.sx - r, y1: sp.sy - r, x2: sp.sx + r, y2: sp.sy + r });
  }
  const placedLabelRects: Rect[] = miniMapRect ? [miniMapRect] : [];
  const placedLeaders: Array<{ x1: number; y1: number; x2: number; y2: number }> = [];
  const labelMarkup: string[] = [];

  let avgSx = 0;
  let avgSy = 0;
  for (const sp of screenPos.values()) {
    avgSx += sp.sx;
    avgSy += sp.sy;
  }
  avgSx /= screenPos.size;
  avgSy /= screenPos.size;

  const bounds: Rect = { x1: plotX + 6, y1: plotY + 6, x2: plotX + plotW - 6, y2: plotY + plotH - 6 };

  for (const c of callouts) {
    const sp = screenPos.get(c.node.id)!;
    const nr = nodeRadii.get(c.node.id) ?? 12;
    const displayTitle = truncateText(c.title, 24);
    const titleW = approxTextWidth(displayTitle, 11.2, 0.62);
    const tagW = c.tag ? approxTextWidth(c.tag, 7.8, 0.66) : 0;
    const boxW = Math.max(titleW, tagW) + 20;
    const boxH = c.tag ? 32 : 22;

    let rx = sp.sx - avgSx;
    let ry = sp.sy - avgSy;
    const rLen = Math.hypot(rx, ry);
    if (rLen < 1) {
      rx = 0;
      ry = -1;
    } else {
      rx /= rLen;
      ry /= rLen;
    }

    const candidateCenters: Array<{ cx: number; cy: number }> = [];
    const distances = [nr + 42, nr + 68, nr + 96, nr + 126, nr + 160];
    const baseAngle = Math.atan2(ry, rx);
    const angleOffsets = [0, 0.42, -0.42, 0.85, -0.85, 1.35, -1.35, 1.9, -1.9, 2.5, -2.5, Math.PI];
    for (const dist of distances) {
      for (const ao of angleOffsets) {
        const a = baseAngle + ao;
        candidateCenters.push({
          cx: sp.sx + Math.cos(a) * (dist + Math.abs(Math.cos(a)) * boxW * 0.46),
          cy: sp.sy + Math.sin(a) * (dist + Math.abs(Math.sin(a)) * boxH * 0.48),
        });
      }
    }
    for (const px of [bounds.x1 + boxW / 2 + 6, bounds.x2 - boxW / 2 - 6]) {
      for (const py of [sp.sy, sp.sy - 46, sp.sy + 46, bounds.y1 + boxH / 2 + 10, bounds.y2 - boxH / 2 - 10]) {
        candidateCenters.push({ cx: px, cy: py });
      }
    }

    let best: { rect: Rect; cx: number; cy: number; ax: number; ay: number; score: number } | null = null;
    for (const cand of candidateCenters) {
      const rect: Rect = {
        x1: cand.cx - boxW / 2,
        y1: cand.cy - boxH / 2,
        x2: cand.cx + boxW / 2,
        y2: cand.cy + boxH / 2,
      };
      if (rect.x1 < bounds.x1 + 4 || rect.x2 > bounds.x2 - 4 || rect.y1 < bounds.y1 + 8 || rect.y2 > bounds.y2 - 8) continue;
      if (placedLabelRects.some((r) => rectsOverlap(r, rect, 10))) continue;
      if (nodeObstacles.some((r) => rectsOverlap(r, rect, 8))) continue;

      const ax = Math.max(rect.x1, Math.min(rect.x2, sp.sx));
      const ay = Math.max(rect.y1, Math.min(rect.y2, sp.sy));
      const lDist = Math.hypot(ax - sp.sx, ay - sp.sy);
      const tooClosePenalty = lDist < 22 ? (22 - lDist) * 4 : 0;
      const crosses = placedLeaders.filter((pl) =>
        segmentsIntersect(sp.sx, sp.sy, ax, ay, pl.x1, pl.y1, pl.x2, pl.y2),
      ).length;
      const crossesMiniMap = miniMapRect
        ? (
            segmentsIntersect(sp.sx, sp.sy, ax, ay, miniMapRect.x1, miniMapRect.y1, miniMapRect.x2, miniMapRect.y1) ||
            segmentsIntersect(sp.sx, sp.sy, ax, ay, miniMapRect.x2, miniMapRect.y1, miniMapRect.x2, miniMapRect.y2) ||
            segmentsIntersect(sp.sx, sp.sy, ax, ay, miniMapRect.x2, miniMapRect.y2, miniMapRect.x1, miniMapRect.y2) ||
            segmentsIntersect(sp.sx, sp.sy, ax, ay, miniMapRect.x1, miniMapRect.y2, miniMapRect.x1, miniMapRect.y1)
          ) ? 1 : 0
        : 0;
      const radialBonus = ((cand.cx - sp.sx) * rx + (cand.cy - sp.sy) * ry) * 0.25;
      const score = lDist + tooClosePenalty + crosses * 160 + crossesMiniMap * 500 - radialBonus;
      if (!best || score < best.score) {
        best = { rect, cx: cand.cx, cy: cand.cy, ax, ay, score };
      }
    }

    if (!best) continue;
    placedLabelRects.push(best.rect);
    placedLeaders.push({ x1: sp.sx, y1: sp.sy, x2: best.ax, y2: best.ay });

    const lvx = best.ax - sp.sx;
    const lvy = best.ay - sp.sy;
    const lvLen = Math.hypot(lvx, lvy) || 1;
    const sxEdge = sp.sx + (lvx / lvLen) * (nr + 3);
    const syEdge = sp.sy + (lvy / lvLen) * (nr + 3);

    labelMarkup.push(
      `<line x1="${sxEdge.toFixed(1)}" y1="${syEdge.toFixed(1)}" x2="${best.ax.toFixed(1)}" y2="${best.ay.toFixed(1)}" stroke="${c.accent}" stroke-width="1.15" opacity="0.82"/>`,
      `<circle cx="${sxEdge.toFixed(1)}" cy="${syEdge.toFixed(1)}" r="2" fill="${c.accent}"/>`,
      `<rect x="${best.rect.x1.toFixed(1)}" y="${best.rect.y1.toFixed(1)}" width="${boxW.toFixed(1)}" height="${boxH.toFixed(1)}" rx="3" fill="#0b0d12" fill-opacity="0.94" stroke="${c.accent}" stroke-width="1"/>`,
      `<text x="${best.cx.toFixed(1)}" y="${(c.tag ? best.rect.y1 + 14.5 : best.cy + 4).toFixed(1)}" text-anchor="middle" fill="${c.textCol}" font-family="${FONT_SERIF}" font-size="11.2" font-weight="700" letter-spacing="0.4">${escapeXml(displayTitle)}</text>`,
    );
    if (c.tag) {
      labelMarkup.push(
        `<text x="${best.cx.toFixed(1)}" y="${(best.rect.y1 + 26).toFixed(1)}" text-anchor="middle" fill="${THEME.textSecondary}" font-family="${FONT_MONO}" font-size="7.8" letter-spacing="0.6">${escapeXml(c.tag)}</text>`,
      );
    }
  }

  // 6. Integrated Numbered Click-Order Key Panel (2-column grid below tree canvas)
  let keyPanelMarkup = "";
  if (keyEntries.length > 0) {
    const panelX = 20;
    const panelY = plotY + plotH + 4;
    const panelW = width - 40;
    const colGap = 14;
    const colW = keyCols === 2 ? (panelW - colGap) / 2 : panelW;
    const rowsMarkup: string[] = [];

    keyEntries.forEach((entry, idx) => {
      const col = keyCols === 2 ? idx % 2 : 0;
      const row = keyCols === 2 ? Math.floor(idx / 2) : idx;
      const rx = panelX + col * (colW + colGap);
      const ry = panelY + 24 + row * keyRowH;
      const isDest = entry.isDestination;
      const rowFill = isDest ? "#11241c" : "#11141c";
      const rowStroke = isDest ? THEME.emerald : "#252935";
      const nameMaxChars = keyCols === 2 ? 32 : 56;
      const statMaxChars = keyCols === 2 ? 72 : 112;
      const nodeLabel = truncateText(entry.pn.name, nameMaxChars);
      const statLabel = entry.primaryStat ? truncateText(entry.primaryStat, statMaxChars) : "";

      rowsMarkup.push(
        `<rect x="${rx.toFixed(1)}" y="${ry.toFixed(1)}" width="${colW.toFixed(1)}" height="${(keyRowH - 4).toFixed(1)}" rx="3.5" fill="${rowFill}" stroke="${rowStroke}" stroke-width="${isDest ? 1.1 : 0.8}"/>`,
        `<circle cx="${(rx + 14).toFixed(1)}" cy="${(ry + (keyRowH - 4) / 2).toFixed(1)}" r="8.2" fill="#0d261c" stroke="${isDest ? THEME.goldBright : THEME.emerald}" stroke-width="1.3"/>`,
        `<text x="${(rx + 14).toFixed(1)}" y="${(ry + (keyRowH - 4) / 2 + 3.4).toFixed(1)}" text-anchor="middle" fill="${THEME.emeraldCore}" font-family="${FONT_MONO}" font-size="9.5" font-weight="700">${entry.step}</text>`,
        `<text x="${(rx + 28).toFixed(1)}" y="${(ry + (statLabel ? 10.8 : 16.5)).toFixed(1)}" fill="${isDest ? THEME.emeraldCore : THEME.textPrimary}" font-family="${FONT_SANS}" font-size="9.6" font-weight="${isDest ? 700 : 600}">${escapeXml(nodeLabel)}</text>`,
      );
      if (statLabel) {
        rowsMarkup.push(
          `<text x="${(rx + 28).toFixed(1)}" y="${(ry + 21.4).toFixed(1)}" fill="${THEME.textSecondary}" font-family="${FONT_SANS}" font-size="7.4">${escapeXml(statLabel)}</text>`,
        );
      }
    });

    keyPanelMarkup = [
      taperingDivider(24, width - 24, panelY, "cl-div"),
      `<text x="${panelX + 2}" y="${panelY + 15.5}" fill="${THEME.gold}" font-family="${FONT_MONO}" font-size="8.6" font-weight="700" letter-spacing="0.9">CLICK ORDER (${keyEntries.length} PTS)</text>`,
      `<text x="${panelX + panelW - 2}" y="${panelY + 15.5}" text-anchor="end" fill="${THEME.textMuted}" font-family="${FONT_SANS}" font-size="8.4">Start at bright gold anchor ring</text>`,
      rowsMarkup.join(""),
    ].join("");
  }

  // Subtle legend strip
  const legendY = height - 13;
  const legendItems = [
    { label: "Allocated", glyph: `<circle cx="0" cy="-3.5" r="3.8" fill="${THEME.goldDark}" stroke="${THEME.goldAllocated}" stroke-width="1.4"/>` },
    { label: "New Path", glyph: `<circle cx="0" cy="-3.5" r="3.8" fill="${THEME.emeraldDeep}" stroke="${THEME.emerald}" stroke-width="1.4"/>` },
    { label: "Notable", glyph: `<polygon points="${starburstPoints(0, -3.5, 5.2, 3.5, 8)}" fill="${THEME.goldDark}" stroke="${THEME.goldBright}" stroke-width="0.9"/>` },
    { label: "Keystone", glyph: `<polygon points="${polygonPoints(0, -3.5, 4.8, 8, Math.PI / 8)}" fill="${THEME.goldDark}" stroke="${THEME.goldBright}" stroke-width="1.1"/>` },
    { label: "Attr", glyph: `<circle cx="0" cy="-3.5" r="3.5" fill="${THEME.attrAnyFill}" stroke="${THEME.attrAnyRim}" stroke-width="1.3"/>` },
    { label: "Jewel", glyph: `<polygon points="${polygonPoints(0, -3.5, 4.4, 4, 0)}" fill="${THEME.cyanDeep}" stroke="${THEME.cyan}" stroke-width="1.1"/>` },
    { label: "Respec", glyph: `<circle cx="0" cy="-3.5" r="3.8" fill="${THEME.crimsonSoft}" stroke="${THEME.crimson}" stroke-width="1.4"/>` },
  ];
  let lx = 24;
  const legendMarkup = legendItems
    .map((item) => {
      const el = `<g transform="translate(${lx.toFixed(1)}, ${legendY})">${item.glyph}<text x="9.5" y="0" fill="${THEME.textSecondary}" font-family="${FONT_SANS}" font-size="9.4">${escapeXml(item.label)}</text></g>`;
      lx += 14 + approxTextWidth(item.label, 9.4, 0.56) + 18;
      return el;
    })
    .join("");

  const ptsChip = pathList.length > 0 ? `+${pathList.length} pt${pathList.length === 1 ? "" : "s"}` : `${posMap.size} nodes`;
  let searchPillMarkup = "";
  if (searchTip) {
    const pillText = `In-game search: "${truncateText(searchTip, 28)}"`;
    const pillW = Math.min(300, approxTextWidth(pillText, 9.0, 0.58) + 18);
    const pillX = width - 26 - pillW;
    const pillY = opts.subtitle ? 31 : 27;
    searchPillMarkup = [
      `<rect x="${pillX.toFixed(1)}" y="${pillY}" width="${pillW.toFixed(1)}" height="18" rx="9" fill="#131922" stroke="${THEME.borderBronze}" stroke-width="0.95"/>`,
      `<text x="${(pillX + pillW / 2).toFixed(1)}" y="${pillY + 12.2}" text-anchor="middle" fill="${THEME.goldBright}" font-family="${FONT_MONO}" font-size="8.6" font-weight="600">${escapeXml(pillText)}</text>`,
    ].join("");
  }

  const body = `
    <rect width="${width}" height="${height}" rx="10" fill="url(#cl-bg)" stroke="${THEME.borderBronze}" stroke-width="1.6"/>
    <rect x="6" y="6" width="${width - 12}" height="${height - 12}" rx="7" fill="none" stroke="${THEME.borderStone}" stroke-width="1"/>
    ${cornerFiligree(10, 10, width - 20, height - 20, 10, THEME.borderGold)}

    <text x="26" y="${opts.subtitle ? 25 : 27}" fill="${THEME.goldBright}" font-family="${FONT_SERIF}" font-size="15.2" font-weight="700" letter-spacing="1.05">${escapeXml(title.toUpperCase())}</text>
    ${opts.subtitle ? `<text x="26" y="42" fill="${THEME.textSecondary}" font-family="${FONT_SANS}" font-size="10.2">${escapeXml(opts.subtitle)}</text>` : ""}
    <text x="${width - 26}" y="23" text-anchor="end" fill="${THEME.gold}" font-family="${FONT_MONO}" font-size="10.2" font-weight="700" letter-spacing="0.5">${escapeXml(ptsChip)}</text>
    ${searchPillMarkup}
    ${taperingDivider(24, width - 24, headerH - 4, "cl-div", THEME.gold, 2.8)}

    <g clip-path="url(#cl-plot-clip)">
      ${ringEls.join("")}
      ${socketHalos.join("")}
      ${unallocEdges.join("")}
      ${allocEdges.join("")}
      ${removeEdges.join("")}
      ${pathEdges.join("")}
      ${nodesDim.join("")}
      ${nodesAlloc.join("")}
      ${nodesTop.join("")}
      ${stepBadges.join("")}
      <rect x="${plotX}" y="${plotY}" width="${plotW}" height="${plotH}" fill="url(#cl-vignette)" pointer-events="none"/>
      ${miniMapMarkup}
      ${labelMarkup.join("")}
    </g>

    ${keyPanelMarkup}
    ${taperingDivider(24, width - 24, height - footerH, "cl-div")}
    ${legendMarkup}
    <text x="${width - 24}" y="${legendY}" text-anchor="end" fill="${THEME.textMuted}" font-family="${FONT_MONO}" font-size="8.6">${posMap.size} visible · exact PoE 2 arcs</text>`;

  return svgShell(width, height, commonDefs, body, title);
}

// ---------------------------------------------------------------------------
// 2. Full-Build Passive Tree Constellation Overview Renderer (v3)
// ---------------------------------------------------------------------------

export interface PassiveTreeOverviewOptions {
  title?: string;
  subtitle?: string;
  className?: string;
  ascendancy?: string;
  allocatedIds: number[];
  highlightPathIds?: number[];
  width?: number;
  height?: number;
  /** Optional override path to a tree-1.0.json.gz pack (useful for tests). */
  dataPath?: string;
}

export function renderPassiveTreeOverviewSvg(opts: PassiveTreeOverviewOptions): string {
  const width = finiteDim(opts.width, 700, 480);
  const height = finiteDim(opts.height, 520, 360);
  const title = opts.title ?? "Passive Tree Constellation";

  const pack = getTreePackGeo(opts.dataPath);
  const rawNodes = pack.nodes;
  const adj = pack.adj ?? {};
  const groups = pack.groups ?? {};
  const orbitRadii = pack.orbitRadii ?? [];
  const curvedEdges = pack.curvedEdges ?? {};
  const classStartIds = (pack.classStartIds ?? []).map(Number);

  const allocSet = new Set(opts.allocatedIds);
  const pathList = (opts.highlightPathIds ?? []).filter((id, idx, arr) => arr.indexOf(id) === idx);
  const pathSet = new Set(pathList);

  const mainNodes = new Map<number, TreeNodeWithGeo & { id: number; x: number; y: number }>();
  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;

  for (const [idStr, n] of Object.entries(rawNodes)) {
    const id = Number(idStr);
    if (!n || n.a || n.q || !isFiniteNumber(n.x) || !isFiniteNumber(n.y)) continue;
    mainNodes.set(id, { ...n, id, x: n.x, y: n.y });
    minX = Math.min(minX, n.x);
    maxX = Math.max(maxX, n.x);
    minY = Math.min(minY, n.y);
    maxY = Math.max(maxY, n.y);
  }

  const headerH = opts.subtitle ? 54 : 44;
  const footerH = 38;
  const plotX = 18;
  const plotY = headerH;
  const plotW = width - 36;
  const plotH = height - headerH - footerH;

  const defs = `
    <radialGradient id="ov-bg" cx="50%" cy="50%" r="65%">
      <stop offset="0%" stop-color="#141312"/>
      <stop offset="52%" stop-color="#0a0c12"/>
      <stop offset="100%" stop-color="${THEME.bgVoid}"/>
    </radialGradient>
    <radialGradient id="ov-core-glow" cx="50%" cy="50%" r="48%">
      <stop offset="0%" stop-color="${THEME.gold}" stop-opacity="0.07"/>
      <stop offset="100%" stop-color="${THEME.gold}" stop-opacity="0"/>
    </radialGradient>
    <linearGradient id="ov-div" x1="0" y1="0" x2="1" y2="0">
      <stop offset="0%" stop-color="${THEME.gold}" stop-opacity="0"/>
      <stop offset="50%" stop-color="${THEME.gold}" stop-opacity="0.88"/>
      <stop offset="100%" stop-color="${THEME.gold}" stop-opacity="0"/>
    </linearGradient>
    <filter id="ov-gold-bloom" x="-30%" y="-30%" width="160%" height="160%">
      <feGaussianBlur stdDeviation="2.4" result="blur"/>
      <feMerge><feMergeNode in="blur"/><feMergeNode in="SourceGraphic"/></feMerge>
    </filter>
    <filter id="ov-green-bloom" x="-40%" y="-40%" width="180%" height="180%">
      <feGaussianBlur stdDeviation="2.6" result="blur"/>
      <feMerge><feMergeNode in="blur"/><feMergeNode in="SourceGraphic"/></feMerge>
    </filter>`;

  if (mainNodes.size === 0 || !Number.isFinite(minX)) {
    const body = `
      <rect width="${width}" height="${height}" rx="10" fill="url(#ov-bg)" stroke="${THEME.borderBronze}" stroke-width="1.6"/>
      <text x="${width / 2}" y="${height / 2}" text-anchor="middle" fill="${THEME.textMuted}" font-family="${FONT_SANS}" font-size="13">Passive tree geometry unavailable.</text>`;
    return svgShell(width, height, defs, body, title);
  }

  const worldW = Math.max(1000, maxX - minX);
  const worldH = Math.max(1000, maxY - minY);
  const padX = 96;
  const padY = 44;
  const scale = Math.min((plotW - padX * 2) / worldW, (plotH - padY * 2) / worldH);
  const worldCx = (minX + maxX) / 2;
  const worldCy = (minY + maxY) / 2;
  const screenCx = plotX + plotW / 2;
  const screenCy = plotY + plotH / 2;

  const toScreen = (wx: number, wy: number) => ({
    sx: screenCx + (wx - worldCx) * scale,
    sy: screenCy + (wy - worldCy) * scale,
  });

  // Subtle radial astrolabe wheel rings behind the full constellation
  const origin = toScreen(0, 0);
  const wheelR = Math.min(plotW - padX * 2, plotH - padY * 2) * 0.5;
  const astrolabe = [
    `<circle cx="${origin.sx.toFixed(1)}" cy="${origin.sy.toFixed(1)}" r="${(wheelR * 1.04).toFixed(1)}" fill="none" stroke="#222633" stroke-width="1" stroke-dasharray="2 7"/>`,
    `<circle cx="${origin.sx.toFixed(1)}" cy="${origin.sy.toFixed(1)}" r="${(wheelR * 0.68).toFixed(1)}" fill="none" stroke="#1b1f29" stroke-width="0.9"/>`,
    `<circle cx="${origin.sx.toFixed(1)}" cy="${origin.sy.toFixed(1)}" r="${(wheelR * 0.34).toFixed(1)}" fill="none" stroke="#191d27" stroke-width="0.8"/>`,
  ].join("");

  // Highlight path edge lookup
  const pathEdgeSet = new Set<string>();
  for (let i = 0; i < pathList.length - 1; i++) {
    pathEdgeSet.add(edgeKey(pathList[i]!, pathList[i + 1]!));
  }
  if (pathList.length > 0) {
    const first = pathList[0]!;
    for (const nb of adj[String(first)] ?? []) {
      if (allocSet.has(nb)) pathEdgeSet.add(edgeKey(first, nb));
    }
  }

  // Combine all edges into layered SVG <path> strings using exact PoE 2 curved connectors
  const webPathParts: string[] = [];
  const allocPathParts: string[] = [];
  const highlightPathParts: string[] = [];
  const seenEdges = new Set<string>();

  for (const node of mainNodes.values()) {
    for (const nb of adj[String(node.id)] ?? []) {
      const target = mainNodes.get(nb);
      if (!target) continue;
      const key = edgeKey(node.id, nb);
      if (seenEdges.has(key)) continue;
      seenEdges.add(key);

      if (Math.hypot(target.x - node.x, target.y - node.y) > 4800) continue;

      const d = buildEdgePath(node, target, toScreen, scale, groups, orbitRadii, curvedEdges);
      if (pathEdgeSet.has(key)) {
        highlightPathParts.push(d);
      } else if (allocSet.has(node.id) && allocSet.has(target.id)) {
        allocPathParts.push(d);
      } else {
        webPathParts.push(d);
      }
    }
  }

  // Nodes (background star-web + glowing gold build with prominent Notables & crowned Keystones)
  const webDotsSmall: string[] = [];
  const webDotsNotable: string[] = [];
  const allocSmallMarkup: string[] = [];
  const allocNotableMarkup: string[] = [];
  const allocKeystoneMarkup: string[] = [];
  const pathNodesMarkup: string[] = [];
  const allocatedKeystones: Array<TreeNodeWithGeo & { id: number; x: number; y: number }> = [];
  let allocatedMainCount = 0;

  for (const node of mainNodes.values()) {
    const sp = toScreen(node.x, node.y);
    const cx = sp.sx.toFixed(1);
    const cy = sp.sy.toFixed(1);
    const isAlloc = allocSet.has(node.id);
    const isPath = pathSet.has(node.id);

    if (isPath) {
      const r = node.k === "keystone" ? 6.4 : node.k === "notable" ? 4.9 : 2.9;
      pathNodesMarkup.push(
        `<circle cx="${cx}" cy="${cy}" r="${(r + 4.4).toFixed(1)}" fill="${THEME.emerald}" opacity="0.3"/>`,
        node.k === "keystone"
          ? `<polygon points="${polygonPoints(sp.sx, sp.sy, r, 8, Math.PI / 8)}" fill="${THEME.emeraldDeep}" stroke="${THEME.emeraldCore}" stroke-width="1.5"/>`
          : `<circle cx="${cx}" cy="${cy}" r="${r.toFixed(1)}" fill="${THEME.emeraldCore}" stroke="${THEME.emeraldDeep}" stroke-width="0.7"/>`,
      );
      continue;
    }

    if (isAlloc) {
      allocatedMainCount += 1;
      if (node.k === "keystone") {
        allocatedKeystones.push(node);
        // Unmistakable crowned octagonal beacon
        allocKeystoneMarkup.push(
          `<circle cx="${cx}" cy="${cy}" r="14.5" fill="${THEME.goldAllocated}" opacity="0.28"/>`,
          `<polygon points="${polygonPoints(sp.sx, sp.sy, 7.6, 8, Math.PI / 8)}" fill="${THEME.goldDark}" stroke="${THEME.goldBright}" stroke-width="1.8"/>`,
          `<polygon points="${polygonPoints(sp.sx, sp.sy, 5.1, 8, Math.PI / 8)}" fill="none" stroke="#fff4d6" stroke-width="0.75" opacity="0.8"/>`,
          `<circle cx="${cx}" cy="${cy}" r="2.2" fill="#fff4d6"/>`,
          `<circle cx="${cx}" cy="${(sp.sy - 7.8).toFixed(1)}" r="1.2" fill="${THEME.goldBright}"/>`,
          `<circle cx="${cx}" cy="${(sp.sy + 7.8).toFixed(1)}" r="1.2" fill="${THEME.goldBright}"/>`,
          `<circle cx="${(sp.sx - 7.8).toFixed(1)}" cy="${cy}" r="1.2" fill="${THEME.goldBright}"/>`,
          `<circle cx="${(sp.sx + 7.8).toFixed(1)}" cy="${cy}" r="1.2" fill="${THEME.goldBright}"/>`,
        );
      } else if (node.k === "jewel" || node.js) {
        allocNotableMarkup.push(
          `<circle cx="${cx}" cy="${cy}" r="9.5" fill="${THEME.cyan}" opacity="0.22"/>`,
          `<polygon points="${polygonPoints(sp.sx, sp.sy, 5.0, 4, 0)}" fill="${THEME.cyanDeep}" stroke="${THEME.cyan}" stroke-width="1.5"/>`,
        );
      } else if (node.k === "notable") {
        // Visibly distinct bright gold medallion (larger than small travel nodes)
        allocNotableMarkup.push(
          `<circle cx="${cx}" cy="${cy}" r="9.2" fill="${THEME.goldAllocated}" opacity="0.25"/>`,
          `<polygon points="${starburstPoints(sp.sx, sp.sy, 5.6, 3.9, 8)}" fill="${THEME.goldDark}" stroke="${THEME.goldBright}" stroke-width="0.95"/>`,
          `<circle cx="${cx}" cy="${cy}" r="3.1" fill="${THEME.goldBright}" stroke="#4e3914" stroke-width="0.6"/>`,
          `<circle cx="${cx}" cy="${cy}" r="1.15" fill="#fff4d6"/>`,
        );
      } else {
        allocSmallMarkup.push(
          `<circle cx="${cx}" cy="${cy}" r="1.9" fill="${THEME.goldAllocated}" opacity="0.94"/>`,
        );
      }
      continue;
    }

    if (node.k === "keystone") {
      webDotsNotable.push(`<polygon points="${polygonPoints(sp.sx, sp.sy, 3.0, 8, Math.PI / 8)}" fill="#232a39" stroke="#455068" stroke-width="0.8"/>`);
    } else if (node.k === "notable") {
      webDotsNotable.push(`<circle cx="${cx}" cy="${cy}" r="1.65" fill="#374157"/>`);
    } else {
      webDotsSmall.push(`<circle cx="${cx}" cy="${cy}" r="0.92" fill="#2a3245"/>`);
    }
  }

  // Detect Class Start node (match className case-insensitively, else nearest allocated neighbor)
  let classStartNode: (TreeNodeWithGeo & { id: number; x: number; y: number }) | undefined;
  const classKey = (opts.className ?? "").trim().toUpperCase();
  const classAliases: Record<string, string[]> = {
    RANGER: ["RANGER"],
    HUNTRESS: ["RANGER"],
    WARRIOR: ["MARAUDER"],
    MARAUDER: ["MARAUDER"],
    WITCH: ["WITCH"],
    SORCERESS: ["WITCH"],
    MERCENARY: ["DUELIST"],
    DUELIST: ["DUELIST"],
    MONK: ["SIX"],
    SHADOW: ["SIX"],
    DRUID: ["TEMPLAR"],
    TEMPLAR: ["TEMPLAR"],
  };
  const matchNames = classAliases[classKey] ?? (classKey ? [classKey] : []);
  if (matchNames.length > 0) {
    for (const sid of classStartIds) {
      const sn = mainNodes.get(sid);
      if (sn && matchNames.includes((sn.n || "").toUpperCase())) {
        classStartNode = sn;
        break;
      }
    }
  }
  if (!classStartNode) {
    for (const sid of classStartIds) {
      const sn = mainNodes.get(sid);
      if (!sn) continue;
      if (allocSet.has(sid) || (adj[String(sid)] ?? []).some((nb) => allocSet.has(nb))) {
        classStartNode = sn;
        break;
      }
    }
  }

  // 6-class directional labels placed at exact real angles from tree.classStartIds
  const placedOvRects: Rect[] = [];
  const hubLabelsMarkup: string[] = [];
  const hubBeaconsMarkup: string[] = [];
  const hubLabelRadius = wheelR * 1.15;

  for (const sid of classStartIds) {
    const sn = mainNodes.get(sid);
    if (!sn) continue;
    const sp = toScreen(sn.x, sn.y);
    const isPlayerClass = classStartNode?.id === sid;
    const ang = Math.atan2(sp.sy - origin.sy, sp.sx - origin.sx);
    const cosA = Math.cos(ang);
    const sinA = Math.sin(ang);

    // Subtle marker on the central hub ring for each of the 6 class starts
    if (!isPlayerClass) {
      hubBeaconsMarkup.push(
        `<circle cx="${sp.sx.toFixed(1)}" cy="${sp.sy.toFixed(1)}" r="3.1" fill="#252c3b" stroke="#626b7f" stroke-width="0.9"/>`,
      );
    }

    // Orient label cleanly outside the outer web rim at its true angle from center
    const labelText = classHubLabelForNode(sid, sn.n || "");
    const labelW = approxTextWidth(labelText, 9.0, 0.58) + 8;
    const labelH = 14;
    const radialOffset = Math.abs(sinA) > 0.75 ? wheelR * 1.12 : hubLabelRadius;
    const lxRaw = origin.sx + cosA * radialOffset + cosA * (labelW * 0.34);
    const lyRaw = origin.sy + sinA * radialOffset + sinA * 6;
    const lx = Math.max(plotX + labelW / 2 + 4, Math.min(plotX + plotW - labelW / 2 - 4, lxRaw));
    const ly = Math.max(plotY + labelH / 2 + 4, Math.min(plotY + plotH - labelH / 2 - 4, lyRaw));

    placedOvRects.push({
      x1: lx - labelW / 2,
      y1: ly - labelH / 2,
      x2: lx + labelW / 2,
      y2: ly + labelH / 2,
    });

    hubLabelsMarkup.push(
      `<text x="${lx.toFixed(1)}" y="${(ly + 3.1).toFixed(1)}" text-anchor="middle" fill="${isPlayerClass ? THEME.goldBright : "#7f8799"}" font-family="${FONT_SERIF}" font-size="${isPlayerClass ? 9.4 : 8.6}" font-weight="${isPlayerClass ? 700 : 600}" letter-spacing="0.5">${escapeXml(labelText.toUpperCase())}</text>`,
    );
  }

  let startBeacon = "";
  if (classStartNode) {
    const sp = toScreen(classStartNode.x, classStartNode.y);
    startBeacon = [
      `<circle cx="${sp.sx.toFixed(1)}" cy="${sp.sy.toFixed(1)}" r="13" fill="#fff4d6" opacity="0.18"/>`,
      `<circle cx="${sp.sx.toFixed(1)}" cy="${sp.sy.toFixed(1)}" r="7.2" fill="none" stroke="#fff4d6" stroke-width="1.4" stroke-dasharray="2.5 2"/>`,
      `<circle cx="${sp.sx.toFixed(1)}" cy="${sp.sy.toFixed(1)}" r="3.3" fill="#fff4d6"/>`,
    ].join("");
  }

  // Perimeter callouts ONLY for Class Start + up to 4 allocated Keystones (+ highlight target if present)
  interface OvCallout {
    x: number;
    y: number;
    label: string;
    sub?: string;
    accent: string;
    textCol: string;
  }
  const ovCallouts: OvCallout[] = [];
  if (classStartNode) {
    const labelBase = opts.className ? `${opts.className} Start` : `${classStartNode.n} Start`;
    ovCallouts.push({
      x: classStartNode.x,
      y: classStartNode.y,
      label: labelBase,
      sub: opts.ascendancy || undefined,
      accent: THEME.goldBright,
      textCol: "#fff4d6",
    });
  }
  for (const ks of allocatedKeystones.slice(0, 4)) {
    ovCallouts.push({
      x: ks.x,
      y: ks.y,
      label: ks.n,
      sub: "Keystone",
      accent: THEME.goldAllocated,
      textCol: THEME.goldBright,
    });
  }
  if (pathList.length > 0) {
    const targetNode = mainNodes.get(pathList[pathList.length - 1]!);
    if (targetNode) {
      ovCallouts.push({
        x: targetNode.x,
        y: targetNode.y,
        label: targetNode.n,
        sub: `+${pathList.length} pts path`,
        accent: THEME.emerald,
        textCol: THEME.emeraldCore,
      });
    }
  }

  const calloutMarkup: string[] = [];
  for (const oc of ovCallouts) {
    const sp = toScreen(oc.x, oc.y);
    const dx = sp.sx - origin.sx;
    const isRight = dx >= 0;
    const boxW = Math.max(approxTextWidth(oc.label, 10.0, 0.6), approxTextWidth(oc.sub ?? "", 7.8, 0.62)) + 16;
    const boxH = oc.sub ? 27 : 18;

    const targetCx = isRight ? width - 22 - boxW / 2 : 22 + boxW / 2;
    const yCandidates = [
      sp.sy,
      sp.sy - 36,
      sp.sy + 36,
      sp.sy - 72,
      sp.sy + 72,
      plotY + 24,
      plotY + plotH - 24,
    ];

    let chosenRect: Rect | null = null;
    let chosenCy = sp.sy;
    for (const cyRaw of yCandidates) {
      const cy = Math.max(plotY + boxH / 2 + 8, Math.min(plotY + plotH - boxH / 2 - 8, cyRaw));
      const rect: Rect = {
        x1: targetCx - boxW / 2,
        y1: cy - boxH / 2,
        x2: targetCx + boxW / 2,
        y2: cy + boxH / 2,
      };
      if (placedOvRects.some((r) => rectsOverlap(r, rect, 8))) continue;
      chosenRect = rect;
      chosenCy = cy;
      break;
    }
    if (!chosenRect) continue;
    placedOvRects.push(chosenRect);

    const anchorX = isRight ? chosenRect.x1 : chosenRect.x2;
    const elbowX = isRight ? Math.min(anchorX - 10, sp.sx + 28) : Math.max(anchorX + 10, sp.sx - 28);
    calloutMarkup.push(
      `<polyline points="${sp.sx.toFixed(1)},${sp.sy.toFixed(1)} ${elbowX.toFixed(1)},${chosenCy.toFixed(1)} ${anchorX.toFixed(1)},${chosenCy.toFixed(1)}" fill="none" stroke="${oc.accent}" stroke-width="0.95" opacity="0.72"/>`,
      `<circle cx="${sp.sx.toFixed(1)}" cy="${sp.sy.toFixed(1)}" r="2.2" fill="${oc.accent}" opacity="0.9"/>`,
      `<circle cx="${anchorX.toFixed(1)}" cy="${chosenCy.toFixed(1)}" r="1.9" fill="${oc.accent}"/>`,
      `<rect x="${chosenRect.x1.toFixed(1)}" y="${chosenRect.y1.toFixed(1)}" width="${boxW.toFixed(1)}" height="${boxH.toFixed(1)}" rx="3" fill="#0b0d12" fill-opacity="0.92" stroke="${oc.accent}" stroke-width="0.9" stroke-opacity="0.8"/>`,
      `<text x="${targetCx.toFixed(1)}" y="${(oc.sub ? chosenRect.y1 + 12.2 : chosenCy + 3.6).toFixed(1)}" text-anchor="middle" fill="${oc.textCol}" font-family="${FONT_SERIF}" font-size="9.6" font-weight="700">${escapeXml(oc.label)}</text>`,
    );
    if (oc.sub) {
      calloutMarkup.push(
        `<text x="${targetCx.toFixed(1)}" y="${(chosenRect.y1 + 22.4).toFixed(1)}" text-anchor="middle" fill="${THEME.textSecondary}" font-family="${FONT_MONO}" font-size="7.6">${escapeXml(oc.sub)}</text>`,
      );
    }
  }

  const classSummary = opts.ascendancy && opts.className
    ? `${opts.ascendancy} (${opts.className})`
    : opts.ascendancy || opts.className || (classStartNode ? classStartNode.n : "Build");
  const keystoneSummary =
    allocatedKeystones.length > 0
      ? `Keystones: ${allocatedKeystones.map((k) => k.n).join(", ")}`
      : "Keystones: 0";
  const footerSummary = `${classSummary}  ·  ${allocatedMainCount} allocated pts  ·  ${keystoneSummary}`;

  const body = `
    <rect width="${width}" height="${height}" rx="10" fill="url(#ov-bg)" stroke="${THEME.borderBronze}" stroke-width="1.6"/>
    <rect x="6" y="6" width="${width - 12}" height="${height - 12}" rx="7" fill="none" stroke="${THEME.borderStone}" stroke-width="1"/>
    ${cornerFiligree(10, 10, width - 20, height - 20, 10, THEME.borderGold)}

    <text x="26" y="${opts.subtitle ? 25 : 28}" fill="${THEME.goldBright}" font-family="${FONT_SERIF}" font-size="15.5" font-weight="700" letter-spacing="1.1">${escapeXml(title.toUpperCase())}</text>
    ${opts.subtitle ? `<text x="26" y="40" fill="${THEME.textSecondary}" font-family="${FONT_SANS}" font-size="10.2">${escapeXml(opts.subtitle)}</text>` : ""}
    <text x="${width - 26}" y="27" text-anchor="end" fill="${THEME.gold}" font-family="${FONT_MONO}" font-size="10" font-weight="600">${mainNodes.size} nodes</text>
    ${taperingDivider(24, width - 24, headerH - 4, "ov-div", THEME.gold, 2.8)}

    <circle cx="${origin.sx.toFixed(1)}" cy="${origin.sy.toFixed(1)}" r="${(wheelR * 1.15).toFixed(1)}" fill="url(#ov-core-glow)"/>
    ${astrolabe}

    <path d="${webPathParts.join(" ")}" fill="none" stroke="${THEME.edgeWeb}" stroke-width="0.78" opacity="0.96"/>
    ${webDotsSmall.join("")}
    ${webDotsNotable.join("")}

    ${allocPathParts.length > 0 ? `<path d="${allocPathParts.join(" ")}" fill="none" stroke="${THEME.goldAllocated}" stroke-width="3.2" stroke-linecap="round" opacity="0.22"/><path d="${allocPathParts.join(" ")}" fill="none" stroke="${THEME.goldAllocated}" stroke-width="1.35" stroke-linecap="round" filter="url(#ov-gold-bloom)"/>` : ""}
    ${highlightPathParts.length > 0 ? `<path d="${highlightPathParts.join(" ")}" fill="none" stroke="${THEME.emerald}" stroke-width="3.6" stroke-linecap="round" opacity="0.28"/><path d="${highlightPathParts.join(" ")}" fill="none" stroke="${THEME.emeraldCore}" stroke-width="1.6" stroke-linecap="round" filter="url(#ov-green-bloom)"/>` : ""}

    ${allocSmallMarkup.join("")}
    ${allocNotableMarkup.join("")}
    ${allocKeystoneMarkup.join("")}
    ${pathNodesMarkup.join("")}
    ${hubBeaconsMarkup.join("")}
    ${startBeacon}
    ${hubLabelsMarkup.join("")}
    ${calloutMarkup.join("")}

    ${taperingDivider(24, width - 24, height - footerH, "ov-div")}
    <text x="${width / 2}" y="${height - 14}" text-anchor="middle" fill="${THEME.textSecondary}" font-family="${FONT_SANS}" font-size="10.4" letter-spacing="0.3">${escapeXml(footerSummary)}</text>`;

  return svgShell(width, height, defs, body, title);
}

// ---------------------------------------------------------------------------
// 3. Authentic In-Game PoE 2 Item Tooltip Renderer (440px narrow proportions)
// ---------------------------------------------------------------------------

export type ItemRarity = "normal" | "magic" | "rare" | "unique";
export type ItemModKind =
  | "implicit"
  | "fractured"
  | "explicit"
  | "desecrated"
  | "rune"
  | "crafted"
  | "corrupted";

export interface ItemTooltipMod {
  text: string;
  kind: ItemModKind;
  /** Subtle right-aligned micro-tag (e.g. "T1") shown only when provided. */
  tier?: string;
  /** Subtle right-aligned "KEEP" micro-tag shown only when explicitly true. */
  keep?: boolean;
  /** Optional item level metadata for tooltips/warnings. */
  ilvl?: number;
}

export interface ItemTooltipOptions {
  name: string;
  baseType?: string;
  rarity: ItemRarity;
  itemLevel?: number;
  quality?: string;
  requirements?: string;
  properties?: Array<{ label: string; value: string }>;
  mods: ItemTooltipMod[];
  corrupted?: boolean;
  mirrored?: boolean;
  /** 0-based index into `mods` to highlight with a soft crimson wash + left bar. */
  dangerModIndex?: number;
  /** Single crisp warning footer bar rendered cleanly beneath the tooltip frame. */
  dangerLabel?: string;
  /** Optional right-aligned subtle price text in header/footer. */
  price?: string;
  /** Narrow PoE 2 proportions default to 440px. */
  width?: number;
}

function tierTagColor(tier?: string): string {
  return tier === "T1" ? "#d6ad60" : "#9e9689";
}

export function renderItemTooltipSvg(opts: ItemTooltipOptions): string {
  const width = finiteDim(opts.width, 440, 340);
  const pal = THEME.rarities[opts.rarity] ?? THEME.rarities.normal;
  const frameX = 2;
  const frameY = 2;
  const frameW = width - 4;
  const isTwoLineHeader = Boolean(opts.baseType && (opts.rarity === "rare" || opts.rarity === "unique"));
  const headerH = isTwoLineHeader ? 58 : 40;
  const padX = 20;
  const innerW = frameW - padX * 2;

  const statLines: Array<{ label?: string; value: string }> = [];
  if (opts.itemLevel !== undefined) {
    statLines.push({ label: "Item Level:", value: String(opts.itemLevel) });
  }
  if (opts.quality) {
    statLines.push({ label: "Quality:", value: opts.quality });
  }
  for (const p of opts.properties ?? []) {
    statLines.push({ label: p.label.endsWith(":") ? p.label : `${p.label}:`, value: p.value });
  }
  if (opts.requirements) {
    statLines.push({ value: opts.requirements });
  }

  const indexedMods = opts.mods.map((m, idx) => ({ m, idx }));
  const sections: Array<{ kind: ItemModKind; items: Array<{ m: ItemTooltipMod; idx: number }> }> = [];
  const order: ItemModKind[] = ["implicit", "fractured", "explicit", "crafted", "desecrated", "rune", "corrupted"];
  for (const kind of order) {
    const items = indexedMods.filter((entry) => entry.m.kind === kind);
    if (items.length > 0) sections.push({ kind, items });
  }

  const statLineH = 19;
  const modLineH = 20;
  const dividerGap = 16;

  const wrappedSections = sections.map((sec) => ({
    kind: sec.kind,
    items: sec.items.map(({ m, idx }) => {
      const hasRightTag = Boolean(m.tier || m.keep);
      const maxChars = hasRightTag ? Math.floor((innerW - 118) / 6.7) : Math.floor((innerW - 18) / 6.7);
      const lines = wrapText(m.text, Math.max(22, maxChars));
      return { m, idx, lines, rowH: lines.length * modLineH + 4 };
    }),
  }));

  let tooltipH = headerH + 6;
  if (statLines.length > 0) {
    tooltipH += 10 + statLines.length * statLineH + dividerGap;
  }
  wrappedSections.forEach((sec, sIdx) => {
    if (sIdx > 0) tooltipH += dividerGap;
    else if (statLines.length === 0) tooltipH += 10;
    for (const item of sec.items) tooltipH += item.rowH;
  });
  if (opts.corrupted || opts.mirrored) {
    tooltipH += dividerGap + 20;
  }
  if (opts.price) {
    tooltipH += dividerGap + 18;
  }
  tooltipH += 16;

  // Normalize any em-dashes in the warning footer bar for clean readability
  const cleanDangerLabel = opts.dangerLabel ? opts.dangerLabel.replace(/\s*—\s*/g, " - ") : undefined;
  const dangerLines = cleanDangerLabel ? wrapText(cleanDangerLabel, Math.floor((frameW - 38) / 6.4)) : [];
  const dangerBarH = dangerLines.length > 0 ? 18 + dangerLines.length * 16 : 0;
  const totalH = frameY + tooltipH + (dangerBarH > 0 ? 8 + dangerBarH : 0) + 2;

  const defs = `
    <linearGradient id="tt-hdr" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0%" stop-color="${pal.top}"/>
      <stop offset="100%" stop-color="${pal.bottom}"/>
    </linearGradient>
    <linearGradient id="tt-div" x1="0" y1="0" x2="1" y2="0">
      <stop offset="0%" stop-color="${pal.border}" stop-opacity="0"/>
      <stop offset="18%" stop-color="${pal.border}" stop-opacity="0.72"/>
      <stop offset="50%" stop-color="${pal.border}" stop-opacity="0.95"/>
      <stop offset="82%" stop-color="${pal.border}" stop-opacity="0.72"/>
      <stop offset="100%" stop-color="${pal.border}" stop-opacity="0"/>
    </linearGradient>
    <linearGradient id="tt-bg" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0%" stop-color="#0b0b0e"/>
      <stop offset="100%" stop-color="#050507"/>
    </linearGradient>`;

  const capMarks =
    opts.rarity === "rare" || opts.rarity === "unique"
      ? [
          `<path d="M ${frameX + 8} ${frameY + 10} L ${frameX + 8} ${frameY + headerH - 10}" stroke="${pal.border}" stroke-width="1" opacity="0.55"/>`,
          `<path d="M ${frameX + frameW - 8} ${frameY + 10} L ${frameX + frameW - 8} ${frameY + headerH - 10}" stroke="${pal.border}" stroke-width="1" opacity="0.55"/>`,
          `<polygon points="${frameX + 8},${frameY + headerH / 2 - 4} ${frameX + 12.5},${frameY + headerH / 2} ${frameX + 8},${frameY + headerH / 2 + 4} ${frameX + 3.5},${frameY + headerH / 2}" fill="${pal.border}" opacity="0.9"/>`,
          `<polygon points="${frameX + frameW - 8},${frameY + headerH / 2 - 4} ${frameX + frameW - 3.5},${frameY + headerH / 2} ${frameX + frameW - 8},${frameY + headerH / 2 + 4} ${frameX + frameW - 12.5},${frameY + headerH / 2}" fill="${pal.border}" opacity="0.9"/>`,
        ].join("")
      : "";

  const centerX = width / 2;
  const parts: string[] = [
    `<rect x="${frameX}" y="${frameY}" width="${frameW}" height="${tooltipH}" rx="2" fill="url(#tt-bg)" fill-opacity="0.97" stroke="${pal.borderOuter}" stroke-width="2"/>`,
    `<rect x="${frameX + 1.5}" y="${frameY + 1.5}" width="${frameW - 3}" height="${tooltipH - 3}" rx="1" fill="none" stroke="${pal.border}" stroke-width="1" opacity="0.88"/>`,
    `<rect x="${frameX + 2}" y="${frameY + 2}" width="${frameW - 4}" height="${headerH}" fill="url(#tt-hdr)"/>`,
    `<rect x="${frameX + 2}" y="${frameY + headerH + 1}" width="${frameW - 4}" height="1.2" fill="${pal.border}" opacity="0.88"/>`,
    capMarks,
  ];

  if (isTwoLineHeader) {
    parts.push(
      `<text x="${centerX}" y="${frameY + 25}" text-anchor="middle" fill="${pal.title}" font-family="${FONT_SERIF}" font-size="17" font-weight="700" letter-spacing="1">${escapeXml(opts.name.toUpperCase())}</text>`,
      `<text x="${centerX}" y="${frameY + 46}" text-anchor="middle" fill="${pal.title}" font-family="${FONT_SERIF}" font-size="14" font-weight="600" letter-spacing="0.8" opacity="0.92">${escapeXml(opts.baseType!.toUpperCase())}</text>`,
    );
  } else {
    parts.push(
      `<text x="${centerX}" y="${frameY + 26}" text-anchor="middle" fill="${pal.title}" font-family="${FONT_SERIF}" font-size="15.5" font-weight="700" letter-spacing="0.7">${escapeXml(opts.name.toUpperCase())}</text>`,
    );
  }

  let cursorY = frameY + headerH + 12;

  if (statLines.length > 0) {
    for (const s of statLines) {
      cursorY += statLineH - 5;
      if (s.label) {
        parts.push(
          `<text x="${centerX}" y="${cursorY.toFixed(1)}" text-anchor="middle" font-family="${FONT_SANS}" font-size="12.5"><tspan fill="${THEME.textStatLabel}">${escapeXml(s.label)} </tspan><tspan fill="#ffffff" font-weight="500">${escapeXml(s.value)}</tspan></text>`,
        );
      } else {
        parts.push(
          `<text x="${centerX}" y="${cursorY.toFixed(1)}" text-anchor="middle" fill="${THEME.textStatLabel}" font-family="${FONT_SANS}" font-size="12.5">${escapeXml(s.value)}</text>`,
        );
      }
      cursorY += 5;
    }
    cursorY += dividerGap / 2;
    parts.push(taperingDivider(frameX + 24, frameX + frameW - 24, cursorY, "tt-div"));
    cursorY += dividerGap / 2;
  }

  wrappedSections.forEach((sec, sIdx) => {
    if (sIdx > 0) {
      cursorY += dividerGap / 2;
      parts.push(taperingDivider(frameX + 24, frameX + frameW - 24, cursorY, "tt-div"));
      cursorY += dividerGap / 2;
    }
    const baseColor = THEME.modColors[sec.kind];

    for (const item of sec.items) {
      const isDanger = opts.dangerModIndex === item.idx;
      const rowTop = cursorY - 2;
      const rowBottom = rowTop + item.rowH;

      if (isDanger) {
        parts.push(
          `<rect x="${frameX + 4}" y="${rowTop.toFixed(1)}" width="${frameW - 8}" height="${item.rowH.toFixed(1)}" fill="#dc2626" fill-opacity="0.18"/>`,
          `<rect x="${frameX + 4}" y="${rowTop.toFixed(1)}" width="3.5" height="${item.rowH.toFixed(1)}" fill="${THEME.crimson}"/>`,
        );
      }

      const textCol = isDanger ? "#fca5a5" : baseColor;
      const hasRightTag = Boolean(item.m.tier || item.m.keep);
      item.lines.forEach((line, lIdx) => {
        const ly = rowTop + 15.5 + lIdx * modLineH;
        parts.push(
          `<text x="${centerX}" y="${ly.toFixed(1)}" text-anchor="middle" fill="${textCol}" font-family="${FONT_SANS}" font-size="12.8" font-weight="${isDanger ? 600 : 500}">${escapeXml(line)}</text>`,
        );
      });

      if (hasRightTag) {
        const tagY = rowTop + 15.5;
        const tagText = [item.m.tier, item.m.keep ? "KEEP" : undefined].filter(Boolean).join(" ");
        const tagCol = isDanger
          ? "#f87171"
          : item.m.keep
            ? "#86efac"
            : tierTagColor(item.m.tier);
        parts.push(
          `<text x="${frameX + frameW - 14}" y="${tagY.toFixed(1)}" text-anchor="end" fill="${tagCol}" font-family="${FONT_MONO}" font-size="8.6" font-weight="600" letter-spacing="0.4" opacity="0.88">${escapeXml(tagText)}</text>`,
        );
      }

      cursorY = rowBottom;
    }
  });

  if (opts.corrupted || opts.mirrored) {
    cursorY += dividerGap / 2;
    parts.push(taperingDivider(frameX + 24, frameX + frameW - 24, cursorY, "tt-div"));
    cursorY += dividerGap / 2 + 13;
    const statusText = opts.corrupted ? "Corrupted" : "Mirrored";
    const statusCol = opts.corrupted ? THEME.modColors.corrupted : "#93c5fd";
    parts.push(
      `<text x="${centerX}" y="${cursorY.toFixed(1)}" text-anchor="middle" fill="${statusCol}" font-family="${FONT_SANS}" font-size="12.8" font-weight="700">${statusText}</text>`,
    );
    cursorY += 6;
  }

  if (opts.price) {
    cursorY += dividerGap / 2;
    parts.push(taperingDivider(frameX + 24, frameX + frameW - 24, cursorY, "tt-div"));
    cursorY += dividerGap / 2 + 12;
    parts.push(
      `<text x="${centerX}" y="${cursorY.toFixed(1)}" text-anchor="middle" fill="${THEME.goldBright}" font-family="${FONT_MONO}" font-size="11.5" font-weight="600" letter-spacing="0.4">${escapeXml(opts.price)}</text>`,
    );
    cursorY += 4;
  }

  if (dangerLines.length > 0) {
    const barY = frameY + tooltipH + 8;
    parts.push(
      `<rect x="${frameX}" y="${barY.toFixed(1)}" width="${frameW}" height="${dangerBarH.toFixed(1)}" rx="3" fill="#1a0d10" stroke="#7f1d1d" stroke-width="1.2"/>`,
      `<rect x="${frameX}" y="${barY.toFixed(1)}" width="3.5" height="${dangerBarH.toFixed(1)}" rx="1" fill="${THEME.crimson}"/>`,
    );
    dangerLines.forEach((line, i) => {
      const ly = barY + 21 + i * 16;
      parts.push(
        `<text x="${frameX + 16}" y="${ly.toFixed(1)}" fill="#fca5a5" font-family="${FONT_SANS}" font-size="11" font-weight="500">${escapeXml(line)}</text>`,
      );
    });
  }

  return svgShell(width, Math.ceil(totalH), defs, parts.join(""), `${opts.name}${opts.baseType ? ` ${opts.baseType}` : ""}`);
}
